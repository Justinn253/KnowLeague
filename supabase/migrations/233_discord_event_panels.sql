begin;

-- Only slash-command event details, Discord IDs and ordered reaction state
-- belong here. The single-guild bot serializes updates per panel.
create table public.discord_event_panels (
  guild_id text not null check (guild_id ~ '^[0-9]{17,20}$'),
  channel_id text not null check (channel_id ~ '^[0-9]{17,20}$'),
  message_id text not null check (message_id ~ '^[0-9]{17,20}$'),
  host_id text not null check (host_id ~ '^[0-9]{17,20}$'),
  name text not null check (char_length(name) between 1 and 100),
  description text check (char_length(description) between 1 and 1500),
  schedule text not null default '' check (char_length(schedule) <= 160),
  priority_role_ids text[] not null default '{}' check (cardinality(priority_role_ids) <= 40),
  interested jsonb not null default '[]'::jsonb check (jsonb_typeof(interested) = 'array'),
  primary key (guild_id, message_id)
);

alter table public.discord_event_panels enable row level security;
revoke all on table public.discord_event_panels from public, anon, authenticated;
grant select, insert, update, delete on table public.discord_event_panels to service_role;

commit;
