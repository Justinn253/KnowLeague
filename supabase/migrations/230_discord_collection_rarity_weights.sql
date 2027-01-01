begin;

-- Tier 2 remains a valid source tier for historical items and sub-runes.
-- Both reservation RPCs still emit Rare for it. Normalize at the write
-- boundary so sales, theft costs, claims and transfers agree on Common.
create function public.normalize_discord_collection_rarity()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.rarity := 'Common';
  return new;
end;
$$;

revoke all on function public.normalize_discord_collection_rarity() from public, anon, authenticated;
create trigger discord_collection_rare_to_common
before insert or update of rarity on public.discord_skin_claim_drops
for each row when (new.rarity = 'Rare')
execute function public.normalize_discord_collection_rarity();

-- Update only the rarity. Keep all IDs, catalogue locks, owners, order,
-- favorite status and acquisition information intact.
update public.discord_skin_claim_drops set rarity = 'Common' where rarity = 'Rare';

alter table public.discord_skin_claim_rarity_weights
  alter column weight type numeric(6,2) using weight::numeric(6,2);

-- Apply the new balance to configured guilds without touching custom prices
-- for any surviving rarity. Future administrator changes remain configurable.
delete from public.discord_skin_claim_rarity_weights where rarity = 'Rare';
delete from public.discord_skin_claim_sell_values where rarity = 'Rare';

insert into public.discord_skin_claim_rarity_weights (guild_id, rarity, weight, updated_at)
select settings.guild_id, defaults.rarity, defaults.weight, now()
from public.discord_skin_claim_settings as settings
cross join (values
  ('Common', 100), ('Epic', 35), ('Legendary', 10), ('Mythic', 2),
  ('Ultimate', 1), ('Exalted', 0.10), ('Transcendent', 0.01)
) as defaults(rarity, weight)
on conflict (guild_id, rarity) do update
set weight = excluded.weight, updated_at = excluded.updated_at;

-- The composite configuration RPC delegates to these two functions. Keep
-- the existing signatures, permissions, channel checks and schedule rules.
create or replace function public.replace_discord_skin_claim_settings(
  p_guild_id text,
  p_enabled boolean,
  p_minimum_interval_minutes integer,
  p_maximum_interval_minutes integer,
  p_claim_window_minutes integer,
  p_all_channels boolean,
  p_eligible_channel_ids text[],
  p_rarity_weights jsonb,
  p_updated_by uuid
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_channel_id text;
  v_rarity text;
  v_weight numeric;
begin
  if p_guild_id !~ '^[0-9]{17,20}$' then
    raise exception 'Discord guild identifier must be valid.';
  end if;
  if p_minimum_interval_minutes not between 1 and 10080
    or p_maximum_interval_minutes not between p_minimum_interval_minutes and 10080 then
    raise exception 'Skin-claim intervals must be whole minutes with the maximum at or above the minimum.';
  end if;
  if p_claim_window_minutes not between 1 and 1440 then
    raise exception 'Skin-claim windows must be between 1 and 1,440 minutes.';
  end if;
  if p_all_channels is null then
    raise exception 'Skin-claim channel scope must be all channels or selected channels.';
  end if;
  if coalesce(array_length(p_eligible_channel_ids, 1), 0) > 25 then
    raise exception 'Provide up to twenty-five eligible skin-claim channels.';
  end if;
  if cardinality(p_eligible_channel_ids) <> cardinality(array(select distinct unnest(p_eligible_channel_ids))) then
    raise exception 'Each eligible skin-claim channel can only be selected once.';
  end if;
  foreach v_channel_id in array coalesce(p_eligible_channel_ids, '{}'::text[])
  loop
    if v_channel_id !~ '^[0-9]{17,20}$' or not exists (
      select 1 from public.discord_guild_text_channels
      where guild_id = p_guild_id and channel_id = v_channel_id and sendable
    ) then
      raise exception 'Every eligible skin-claim channel must be a currently sendable Discord text channel.';
    end if;
  end loop;
  if p_enabled and (
    not exists (
      select 1 from public.discord_guild_text_channels
      where guild_id = p_guild_id and sendable
    )
    or (not p_all_channels and coalesce(cardinality(p_eligible_channel_ids), 0) = 0)
  ) then
    raise exception 'Enable skin claims only after Discord has synced a sendable channel or you select at least one eligible channel.';
  end if;
  if jsonb_typeof(p_rarity_weights) <> 'array' or jsonb_array_length(p_rarity_weights) <> 7 then
    raise exception 'Provide one rarity weight for every supported skin rarity.';
  end if;
  for v_rarity, v_weight in
    select value->>'rarity', (value->>'weight')::numeric
    from jsonb_array_elements(p_rarity_weights)
  loop
    if v_rarity not in ('Common', 'Epic', 'Legendary', 'Mythic', 'Ultimate', 'Exalted', 'Transcendent')
      or v_weight is null or v_weight <> round(v_weight, 2)
      or v_weight not between 0 and 1000 then
      raise exception 'Skin rarity weights must use a supported rarity and a value from zero to 1,000 with at most two decimal places.';
    end if;
  end loop;
  if (select count(distinct value->>'rarity') from jsonb_array_elements(p_rarity_weights)) <> 7 then
    raise exception 'Provide each supported skin rarity exactly once.';
  end if;
  if not exists (select 1 from jsonb_array_elements(p_rarity_weights) where (value->>'weight')::numeric > 0) then
    raise exception 'At least one skin rarity must have a positive weight.';
  end if;

  insert into public.discord_skin_claim_settings as current (
    guild_id, enabled, minimum_interval_minutes, maximum_interval_minutes, claim_window_minutes,
    all_channels, schedule_started_at, last_drop_at, updated_by, updated_at
  ) values (
    p_guild_id, p_enabled, p_minimum_interval_minutes, p_maximum_interval_minutes, p_claim_window_minutes,
    p_all_channels, now(), null, p_updated_by, now()
  ) on conflict (guild_id) do update
  set enabled = excluded.enabled,
      minimum_interval_minutes = excluded.minimum_interval_minutes,
      maximum_interval_minutes = excluded.maximum_interval_minutes,
      claim_window_minutes = excluded.claim_window_minutes,
      all_channels = excluded.all_channels,
      schedule_started_at = case
        when not current.enabled and excluded.enabled then now()
        else current.schedule_started_at
      end,
      last_drop_at = case
        when not current.enabled and excluded.enabled then null
        else current.last_drop_at
      end,
      updated_by = excluded.updated_by,
      updated_at = now();

  delete from public.discord_skin_claim_channels where guild_id = p_guild_id;
  insert into public.discord_skin_claim_channels (guild_id, channel_id, updated_at)
  select p_guild_id, channel_id, now()
  from unnest(coalesce(p_eligible_channel_ids, '{}'::text[])) as channel_id;

  delete from public.discord_skin_claim_rarity_weights where guild_id = p_guild_id;
  insert into public.discord_skin_claim_rarity_weights (guild_id, rarity, weight, updated_at)
  select p_guild_id, value->>'rarity', (value->>'weight')::numeric, now()
  from jsonb_array_elements(p_rarity_weights);
end;
$$;

create or replace function public.replace_discord_skin_claim_economy_settings(
  p_guild_id text,
  p_summon_base_cost bigint,
  p_default_collection_capacity integer,
  p_collection_capacity_upgrade_cost bigint,
  p_collection_steal_chance_percent integer,
  p_claim_grace_period_seconds integer,
  p_sell_values jsonb,
  p_updated_by uuid
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_rarity text;
  v_amount bigint;
begin
  if p_guild_id !~ '^[0-9]{17,20}$' then
    raise exception 'Discord guild identifier must be valid.';
  end if;
  if p_summon_base_cost not between 1 and 1000000000
    or p_default_collection_capacity not between 1 and 10000
    or p_collection_capacity_upgrade_cost not between 1 and 1000000000
    or p_collection_steal_chance_percent not between 0 and 100
    or p_claim_grace_period_seconds not between 0 and 600 then
    raise exception 'Collection economy settings are outside their supported ranges.';
  end if;
  if jsonb_typeof(p_sell_values) <> 'array' or jsonb_array_length(p_sell_values) <> 7 then
    raise exception 'Provide one sell value for every supported skin rarity.';
  end if;
  for v_rarity, v_amount in
    select value->>'rarity', (value->>'amount')::bigint
    from jsonb_array_elements(p_sell_values)
  loop
    if v_rarity not in ('Common', 'Epic', 'Legendary', 'Mythic', 'Ultimate', 'Exalted', 'Transcendent')
      or v_amount is null or v_amount not between 1 and 1000000000 then
      raise exception 'Skin sell values must use a supported rarity and an amount from 1 to 1,000,000,000.';
    end if;
  end loop;
  if (select count(distinct value->>'rarity') from jsonb_array_elements(p_sell_values)) <> 7 then
    raise exception 'Provide each supported skin rarity exactly once.';
  end if;

  insert into public.discord_skin_claim_economy_settings as current (
    guild_id, summon_base_cost, default_collection_capacity, collection_capacity_upgrade_cost,
    collection_steal_chance_percent, claim_grace_period_seconds, updated_by, updated_at
  ) values (
    p_guild_id, p_summon_base_cost, p_default_collection_capacity, p_collection_capacity_upgrade_cost,
    p_collection_steal_chance_percent, p_claim_grace_period_seconds, p_updated_by, now()
  ) on conflict (guild_id) do update
  set summon_base_cost = excluded.summon_base_cost,
      default_collection_capacity = excluded.default_collection_capacity,
      collection_capacity_upgrade_cost = excluded.collection_capacity_upgrade_cost,
      collection_steal_chance_percent = excluded.collection_steal_chance_percent,
      claim_grace_period_seconds = excluded.claim_grace_period_seconds,
      updated_by = excluded.updated_by,
      updated_at = now();

  delete from public.discord_skin_claim_sell_values where guild_id = p_guild_id;
  insert into public.discord_skin_claim_sell_values (guild_id, rarity, amount, updated_at)
  select p_guild_id, value->>'rarity', (value->>'amount')::bigint, now()
  from jsonb_array_elements(p_sell_values);
end;
$$;

notify pgrst, 'reload schema';
commit;
