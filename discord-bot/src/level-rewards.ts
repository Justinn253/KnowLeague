import type { Guild, GuildMember } from 'discord.js';
import type { DiscordBotConfig } from './config.js';
import { listHumanMembers } from './guild-members.js';
import { createBotServiceClient } from './supabase.js';

// Skill keys match discord_game_skill_progress.skill_id.
const rewardTables = {
  chat: 'discord_leveling_role_rewards',
  fishing: 'discord_fishing_level_role_rewards',
  mining: 'discord_mining_level_role_rewards',
} as const;

type Track = keyof typeof rewardTables;
type Reward = { discord_role_id: string; level: number };
type RewardGroup = { track: Track; rewards: Reward[] };
type Levels = Partial<Record<Track, number>>;

let cached: { guildId: string; expiresAt: number; groups: Promise<RewardGroup[]> } | undefined;

async function loadGroups(config: DiscordBotConfig, refresh = false) {
  if (!refresh && cached?.guildId === config.guildId && cached.expiresAt > Date.now()) return cached.groups;
  const db = createBotServiceClient(config);
  const groups = Promise.all((Object.keys(rewardTables) as Track[]).map(async (track) => {
    const { data, error } = await db.from(rewardTables[track])
      .select('discord_role_id, level')
      .eq('guild_id', config.guildId)
      .returns<Reward[]>();
    if (error) throw new Error(`Unable to read ${track} rewards: ${error.message}`);
    return { track, rewards: data ?? [] };
  }));
  cached = { guildId: config.guildId, expiresAt: Date.now() + 30_000, groups };
  try {
    return await groups;
  } catch (error) {
    if (cached?.groups === groups) cached = undefined;
    throw error;
  }
}

export function highestRewardRoles(rewards: Reward[], level: number) {
  let tier = -1;
  for (const reward of rewards) {
    if (reward.level <= level) tier = Math.max(tier, reward.level);
  }
  return new Set(rewards.filter((reward) => reward.level === tier).map((reward) => reward.discord_role_id));
}

async function loadLevels(config: DiscordBotConfig, memberIds: string[]) {
  const db = createBotServiceClient(config);
  const levels = new Map(memberIds.map((id) => [id, {} as Levels]));
  const [chat, skills] = await Promise.all([
    db.from('discord_leveling_members').select('discord_user_id, level')
      .eq('guild_id', config.guildId).in('discord_user_id', memberIds)
      .returns<Array<{ discord_user_id: string; level: number }>>(),
    db.from('discord_game_skill_progress').select('discord_user_id, skill_id, level')
      .eq('guild_id', config.guildId).in('discord_user_id', memberIds)
      .in('skill_id', Object.keys(rewardTables).filter((key) => key !== 'chat'))
      .returns<Array<{ discord_user_id: string; skill_id: Exclude<Track, 'chat'>; level: number }>>(),
  ]);
  if (chat.error || skills.error) throw new Error(`Unable to load reward levels: ${chat.error?.message ?? skills.error?.message}`);
  for (const row of chat.data) levels.get(row.discord_user_id)!.chat = row.level;
  for (const row of skills.data) levels.get(row.discord_user_id)![row.skill_id] = row.level;
  return levels;
}

async function applyRoles(member: GuildMember, managed: Set<string>, wanted: Set<string>) {
  const editable = (id: string) => member.guild.roles.cache.get(id)?.editable;
  // Single-role endpoints preserve unrelated roles even before gateway cache updates arrive.
  for (const id of wanted) {
    if (managed.has(id) && !member.roles.cache.has(id) && editable(id)) {
      await member.roles.add(id, 'KnowLeague highest unlocked reward tier');
    }
  }
  for (const id of managed) {
    if (!wanted.has(id) && member.roles.cache.has(id) && editable(id)) {
      await member.roles.remove(id, 'KnowLeague reward tier replaced');
    }
  }
}

function earnedRoles(groups: RewardGroup[], levels: Levels) {
  return new Set(groups.flatMap(({ track, rewards }) => [...highestRewardRoles(rewards, levels[track] ?? 0)]));
}

export async function syncLevelRewardRoles(
  config: DiscordBotConfig, member: GuildMember, track: Track, level: number, refresh = false,
) {
  if (member.guild.id !== config.guildId || member.user.bot) return;
  const groups = await loadGroups(config, refresh);
  const rewards = groups.find((group) => group.track === track)!.rewards;
  const managed = new Set(rewards.map((reward) => reward.discord_role_id));
  const wanted = highestRewardRoles(rewards, level);
  // Only read other levels if a removal could affect a second reward track.
  const sharedRemoval = groups.some((group) => group.track !== track && group.rewards.some(({ discord_role_id: id }) =>
    managed.has(id) && !wanted.has(id) && member.roles.cache.has(id)));
  if (sharedRemoval) {
    const levels = (await loadLevels(config, [member.id])).get(member.id)!;
    levels[track] = level;
    await applyRoles(member, managed, earnedRoles(groups, levels));
  } else {
    await applyRoles(member, managed, wanted);
  }
}

// Repair stacked tiers from previous bot versions without touching members who have no rewards.
export async function reconcileStackedRewards(config: DiscordBotConfig, guild: Guild) {
  if (guild.id !== config.guildId) return;
  const groups = await loadGroups(config);
  const multiTier = groups.filter(({ rewards }) => new Set(rewards.map((reward) => reward.level)).size > 1);
  if (!multiTier.length) return;
  for await (const page of listHumanMembers(guild)) {
    const candidates = page.map((member) => {
      const stacked = multiTier.filter(({ rewards }) => {
        const held = rewards.filter((reward) => member.roles.cache.has(reward.discord_role_id));
        return new Set(held.map((reward) => reward.level)).size > 1;
      });
      return { member, stacked };
    }).filter(({ stacked }) => stacked.length > 0);
    for (let i = 0; i < candidates.length; i += 50) {
      const batch = candidates.slice(i, i + 50);
      const levels = await loadLevels(config, batch.map(({ member }) => member.id));
      for (const { member, stacked } of batch) {
        const progress = levels.get(member.id)!;
        const managed = new Set(stacked.flatMap(({ track, rewards }) => progress[track] === undefined ? []
          : rewards.map((reward) => reward.discord_role_id)));
        await applyRoles(member, managed, earnedRoles(groups, progress))
          .catch((error: unknown) => console.warn('Unable to reconcile stacked level rewards.', error));
      }
    }
  }
}
