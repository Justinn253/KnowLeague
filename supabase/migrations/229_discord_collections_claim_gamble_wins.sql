begin;

-- A new RPC name prevents a newer bot from consuming a wager against the
-- previous grace-period implementation before this migration is installed.
drop function public.gamble_discord_skin_claim(text, text, integer, text, text, text, text, text, date, text, text);

create function public.gamble_and_claim_discord_skin(
  p_guild_id text,
  p_discord_user_id text,
  p_skin_code integer,
  p_channel_id text,
  p_skin_catalog_id text,
  p_skin_name text,
  p_champion_name text,
  p_rarity text,
  p_release_date date,
  p_skin_line text,
  p_image_url text
)
returns table (
  outcome text,
  skin_name text,
  new_skin_code integer,
  claimed_at timestamptz,
  success_chance_percent integer
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_owned public.discord_skin_claim_drops%rowtype;
  v_new record;
  v_chance integer;
  v_claimed_at timestamptz;
begin
  -- Use the same guild lock as automatic and manual reservations. A live
  -- drop still blocks wagering, including a wager that would otherwise lose.
  perform 1 from public.discord_skin_claim_settings
  where guild_id = p_guild_id and enabled for update;
  if not found then
    return;
  end if;

  select d.* into v_owned from public.discord_skin_claim_drops as d
  where d.guild_id = p_guild_id and d.owner_discord_user_id = p_discord_user_id
    and d.skin_code = p_skin_code and d.status = 'claimed'
  for update;
  if not found then
    raise exception 'You do not own a claimed skin with that four-digit ID.';
  end if;

  if exists (
    select 1 from public.discord_skin_claim_drops as d
    where d.guild_id = p_guild_id and d.status = 'pending' and d.expires_at > now()
  ) or exists (
    select 1 from public.discord_skin_claim_catalog_locks as l
    where l.guild_id = p_guild_id and l.skin_catalog_id = p_skin_catalog_id
  ) then
    return query select 'blocked'::text, v_owned.skin_name, null::integer, null::timestamptz, null::integer;
    return;
  end if;

  select least(65, 25 + skills.lucky_level * 10) into strict v_chance
  from public.get_discord_collection_fishing_skill_levels(p_guild_id, p_discord_user_id) as skills;
  if random() * 100 >= v_chance then
    delete from public.discord_skin_claim_drops where id = v_owned.id;
    return query select 'lost'::text, v_owned.skin_name, null::integer, null::timestamptz, v_chance;
    return;
  end if;

  -- Reserve while the original code is still occupied. Both operations
  -- commit together, so the replacement is never publicly claimable.
  select * into v_new from public.force_reserve_discord_skin_claim_drop(
    p_guild_id, p_channel_id, p_skin_catalog_id, p_skin_name, p_champion_name,
    p_rarity, p_release_date, p_skin_line, p_image_url
  );
  if not found then
    return query select 'blocked'::text, v_owned.skin_name, null::integer, null::timestamptz, v_chance;
    return;
  end if;

  delete from public.discord_skin_claim_drops where id = v_owned.id;
  update public.discord_skin_claim_drops as d
  set status = 'claimed',
      claimed_by_discord_user_id = p_discord_user_id,
      owner_discord_user_id = p_discord_user_id,
      claimed_at = now(),
      owner_acquired_at = now(),
      ownership_method = 'claimed',
      collection_order = v_owned.collection_order,
      is_favorite = false,
      claim_grace_discord_user_id = null,
      claim_grace_expires_at = null
  where d.id = v_new.drop_id and d.status = 'pending'
  returning d.claimed_at into strict v_claimed_at;

  return query select 'claimed'::text, v_owned.skin_name, v_new.skin_code, v_claimed_at, v_chance;
end;
$$;

revoke all on function public.gamble_and_claim_discord_skin(text, text, integer, text, text, text, text, text, date, text, text) from public, anon, authenticated;
grant execute on function public.gamble_and_claim_discord_skin(text, text, integer, text, text, text, text, text, date, text, text) to service_role;

notify pgrst, 'reload schema';
commit;
