begin;

alter table public.discord_leveling_settings
  add column voice_xp_per_minute integer not null default 1 check (voice_xp_per_minute between 0 and 1000),
  add column voice_xp_daily_hours integer not null default 24 check (voice_xp_daily_hours between 0 and 24),
  add column disboard_bump_reminder_role_id text check (
    disboard_bump_reminder_role_id ~ '^[0-9]{17,20}$' and disboard_bump_reminder_role_id <> guild_id
  ),
  add column disboard_bump_last_user_id text check (disboard_bump_last_user_id ~ '^[0-9]{17,20}$');

alter table public.discord_leveling_members
  add column voice_xp_day date,
  add column voice_xp_minutes integer not null default 0 check (voice_xp_minutes between 0 and 1440);

-- Keep the bumper and pending timer in one transaction, including on replay.
create function public.record_disboard_bump_reminder_v3(
  p_guild_id text,
  p_source_message_id text,
  p_bumped_at timestamptz,
  p_reminder_due_at timestamptz,
  p_bumper_id text
)
returns table (recorded boolean, previous_confirmation_message_id text)
language plpgsql security definer set search_path = public
as $$
declare
  v_result record;
begin
  perform 1 from public.discord_leveling_settings where guild_id = p_guild_id for update;
  if not found or exists (
    select 1 from public.discord_disboard_bump_events
    where guild_id = p_guild_id and bumped_at > p_bumped_at
  ) then
    return query select false, null::text;
    return;
  end if;

  select * into v_result from public.record_disboard_bump_reminder_v2(
    p_guild_id, p_source_message_id, p_bumped_at, p_reminder_due_at
  );
  if v_result.recorded then
    update public.discord_leveling_settings set disboard_bump_last_user_id = p_bumper_id
    where guild_id = p_guild_id;
  end if;
  return query select v_result.recorded, v_result.previous_confirmation_message_id;
end;
$$;

revoke all on function public.record_disboard_bump_reminder_v3(text, text, timestamptz, timestamptz, text) from public, anon, authenticated;
grant execute on function public.record_disboard_bump_reminder_v3(text, text, timestamptz, timestamptz, text) to service_role;

create or replace function public.award_discord_voice_xp(
  p_guild_id text,
  p_discord_user_id text
)
returns table (
  awarded boolean,
  xp_awarded integer,
  previous_level integer,
  current_level integer,
  total_xp bigint,
  knowbucks_awarded bigint
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_joined_at timestamptz;
  v_minutes integer;
  v_day date;
  v_used integer;
  v_completed integer;
  v_previous_completed integer := 0;
  v_credit integer;
  v_xp integer := 0;
  v_settings public.discord_leveling_settings%rowtype;
  v_member public.discord_leveling_members%rowtype;
  v_total_xp bigint;
  v_current_level integer;
  v_knowbucks_awarded bigint := 0;
begin
  if p_guild_id !~ '^[0-9]{17,20}$' or p_discord_user_id !~ '^[0-9]{17,20}$' then
    raise exception 'Discord guild and user identifiers must be valid snowflakes.';
  end if;

  select joined_at into v_joined_at
  from public.discord_leveling_voice_sessions
  where guild_id = p_guild_id
    and discord_user_id = p_discord_user_id
  for update;
  if not found then
    return query select false, 0, 0, 0, 0::bigint, 0::bigint;
    return;
  end if;

  delete from public.discord_leveling_voice_sessions
  where guild_id = p_guild_id
    and discord_user_id = p_discord_user_id;

  v_minutes := floor(greatest(0, extract(epoch from now() - v_joined_at)) / 60)::integer;
  if v_minutes < 1 then
    return query select false, 0, 0, 0, 0::bigint, 0::bigint;
    return;
  end if;

  select * into v_settings
  from public.discord_leveling_settings
  where guild_id = p_guild_id
  for share;
  if not found or not v_settings.enabled
    or v_settings.voice_xp_per_minute = 0 or v_settings.voice_xp_daily_hours = 0 then
    return query select false, 0, 0, 0, 0::bigint, 0::bigint;
    return;
  end if;

  insert into public.discord_leveling_members (guild_id, discord_user_id)
  values (p_guild_id, p_discord_user_id)
  on conflict (guild_id, discord_user_id) do nothing;

  select * into v_member
  from public.discord_leveling_members
  where guild_id = p_guild_id
    and discord_user_id = p_discord_user_id
  for update;

  -- Sessions are serialized per member. Count full minutes cumulatively so
  -- crossing midnight never discards a minute or counts the same minute twice.
  v_day := (v_joined_at at time zone 'UTC')::date;
  while v_previous_completed < v_minutes loop
    v_completed := least(v_minutes, floor(extract(epoch from (
      ((v_day + 1)::timestamp at time zone 'UTC') - v_joined_at
    )) / 60)::integer);
    v_used := case when v_member.voice_xp_day = v_day then v_member.voice_xp_minutes else 0 end;
    v_credit := least(v_completed - v_previous_completed,
      greatest(0, v_settings.voice_xp_daily_hours * 60 - v_used));
    v_used := v_used + v_credit;
    v_xp := v_xp + v_credit * v_settings.voice_xp_per_minute;
    v_previous_completed := v_completed;
    v_day := v_day + 1;
  end loop;

  if v_xp = 0 then
    return query select false, 0, v_member.level, v_member.level, v_member.total_xp, 0::bigint;
    return;
  end if;

  v_total_xp := v_member.total_xp + v_xp;
  v_current_level := public.discord_level_for_total_xp(v_total_xp);
  update public.discord_leveling_members
  set total_xp = v_total_xp,
      level = v_current_level,
      voice_xp_day = v_day - 1,
      voice_xp_minutes = v_used,
      updated_at = now()
  where guild_id = p_guild_id
    and discord_user_id = p_discord_user_id;

  v_knowbucks_awarded := public.award_discord_level_knowbucks(
    p_guild_id, p_discord_user_id, v_member.level, v_current_level
  );
  return query select true, v_xp, v_member.level, v_current_level, v_total_xp, v_knowbucks_awarded;
end;
$$;

commit;
