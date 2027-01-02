import { ChannelType, PermissionFlagsBits, type Guild } from 'discord.js';
import type { DiscordBotConfig } from './config.js';
import { getMemberSnapshot, invalidateMemberSnapshot, pacificDay } from './guild-members.js';
import { createBotServiceClient } from './supabase.js';

const SETTINGS_INTERVAL_MS = 5 * 60_000;

export function memberCounterName(members: number, boosters: number) {
  return `〔Members - ${members} | Boosters - ${boosters}〕`;
}

async function updateMemberCounter(guild: Guild, channelId: string) {
  const channel = await guild.channels.fetch(channelId);
  if (channel?.type !== ChannelType.GuildVoice || channel.guild.id !== guild.id) {
    throw new Error('The member counter must be a voice channel in this server.');
  }
  const bot = guild.members.me ?? await guild.members.fetchMe();
  if (!channel.permissionsFor(bot).has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ManageChannels])) {
    throw new Error('The member counter requires View Channel and Manage Channels.');
  }
  // A channel assignment can happen after the join list was cached.
  invalidateMemberSnapshot(guild);
  const { members, boosters } = await getMemberSnapshot(guild);
  const name = memberCounterName(members, boosters);
  if (channel.name !== name) await channel.setName(name, 'KnowLeague daily member and booster counts');
}

export function startMemberCounter(config: DiscordBotConfig, guild: Guild) {
  if (guild.id !== config.guildId) return;
  const supabase = createBotServiceClient(config);
  let running = false;
  let pending = false;
  let lastUpdate: string | null = null;
  let timer: NodeJS.Timeout | undefined;
  let stopped = false;

  async function tick() {
    if (stopped) return;
    if (running) {
      pending = true;
      return;
    }
    clearTimeout(timer);
    running = true;
    try {
      const { data, error } = await supabase
        .from('discord_leveling_settings')
        .select('member_count_channel_id')
        .eq('guild_id', guild.id)
        .maybeSingle<{ member_count_channel_id: string | null }>();
      if (error) throw new Error(error.message);
      if (stopped) return;
      const channelId = data?.member_count_channel_id;
      if (!channelId) {
        lastUpdate = null;
      } else {
        const key = `${pacificDay()}:${channelId}`;
        if (lastUpdate !== key) {
          await updateMemberCounter(guild, channelId);
          lastUpdate = key;
        }
      }
    } catch (error) {
      console.error('Unable to refresh the Discord member counter.', error);
    } finally {
      running = false;
      if (pending) {
        pending = false;
        void tick();
      } else if (!stopped) {
        // Midnight Pacific and a recovery path if a configuration notification is missed.
        timer = setTimeout(tick, SETTINGS_INTERVAL_MS - Date.now() % SETTINGS_INTERVAL_MS).unref();
      }
    }
  }

  // Only the saved guild setting can select a channel. A notification just
  // prompts an immediate read, including when reconnecting after an outage.
  const updates = supabase.channel(`member-counter:${guild.id}`, { config: { private: true } })
    .on('broadcast', { event: 'refresh' }, () => void tick())
    .subscribe((status) => {
      if (status === 'SUBSCRIBED') void tick();
    });
  void tick();
  return () => {
    stopped = true;
    clearTimeout(timer);
    void supabase.removeChannel(updates).catch(() => console.warn('Could not close the member counter subscription.'));
  };
}
