begin;

-- Voice metadata is replaced during each guild sync. Store the selected ID
-- on the persistent settings row so refreshing the list keeps the selection.
alter table public.discord_leveling_settings
  add column member_count_channel_id text
    check (member_count_channel_id ~ '^[0-9]{17,20}$');

-- Renaming the counter needs fewer permissions than Join to Create.
alter table public.discord_guild_voice_channels
  add column can_rename boolean not null default false;

commit;
