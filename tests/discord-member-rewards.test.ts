// @vitest-environment node
import { ChannelType, Collection, type Guild, type GuildMember } from 'discord.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { serializedCommandDefinitions } from '../discord-bot/src/commands';
import type { DiscordBotConfig } from '../discord-bot/src/config';
import { getMemberSnapshot, invalidateMemberSnapshot, ordinal, pacificDay } from '../discord-bot/src/guild-members';
import { memberCounterName, startMemberCounter } from '../discord-bot/src/member-counter';
import { buildJoinPlacementPage, handleJoinPlacementCommand } from '../discord-bot/src/join-placement';
import { createBotServiceClient } from '../discord-bot/src/supabase';
import { highestRewardRoles, reconcileStackedRewards, syncLevelRewardRoles } from '../discord-bot/src/level-rewards';

afterEach(() => vi.unstubAllGlobals());

describe('join placement', () => {
  it('uses current human members across multiple pages, breaking join ties by user ID', async () => {
    const commands = serializedCommandDefinitions();
    expect(commands.some(({ name }) => name === 'my-join-placement')).toBe(false);
    expect(commands.some(({ name }) => name === 'join-placement-list')).toBe(true);
    const lookup = commands.find(({ name }) => name === 'join-placement');
    expect(lookup?.options?.map(({ name }) => name)).toEqual(['member', 'position']);
    const page = new Collection<string, object>();
    for (let i = 1; i <= 1000; i++) {
      page.set(String(i), { id: String(i), joinedTimestamp: i, premiumSinceTimestamp: i < 4 ? 123 : null, user: { bot: i === 2 } });
    }
    const caller = { id: '1001', joinedTimestamp: 34, user: { bot: false } };
    const list = vi.fn().mockResolvedValueOnce(page).mockResolvedValueOnce(new Collection([[caller.id, caller]]));
    const guild = { members: { list } } as unknown as Guild;
    const snapshot = await getMemberSnapshot(guild);
    expect(snapshot.placements?.[33].id).toBe(caller.id);
    expect(snapshot.members).toBe(1000);
    expect(snapshot.boosters).toBe(2);
    expect(await getMemberSnapshot(guild)).toBe(snapshot);
    expect(list).toHaveBeenCalledTimes(2);
    expect(list).toHaveBeenLastCalledWith({ limit: 1000, after: '1000', cache: false });
    expect([1, 2, 3, 11, 12, 13, 21, 34, 112].map(ordinal))
      .toEqual(['1st', '2nd', '3rd', '11th', '12th', '13th', '21st', '34th', '112th']);
  });

  it('refreshes the snapshot after member changes and handles midnight in winter and summer', async () => {
    const list = vi.fn().mockResolvedValue(new Collection());
    const guild = { members: { list } } as unknown as Guild;
    await Promise.all([getMemberSnapshot(guild), getMemberSnapshot(guild)]);
    invalidateMemberSnapshot(guild);
    await getMemberSnapshot(guild);
    expect(list).toHaveBeenCalledTimes(2);
    for (const midnight of ['2027-01-02T08:00:00Z', '2027-07-02T07:00:00Z']) {
      const ms = Date.parse(midnight);
      expect(pacificDay(ms - 1)).not.toEqual(pacificDay(ms));
    }
    expect(memberCounterName(500, 20)).toBe('〔Members - 500 | Boosters - 20〕');
  });

  it('looks up the caller, another member or a specific join number without pinging them', async () => {
    const people = ['10', '11'].map((id) => ({ id, joinedTimestamp: Number(id) * 1000, user: { bot: false } }));
    const list = vi.fn().mockResolvedValue(new Collection(people.map((member) => [member.id, member])));
    const config = { guildId: '123' } as DiscordBotConfig;
    const guild = { id: config.guildId, members: { list } };
    const run = async (id: string | null, position: number | null) => {
      const interaction = {
        guild, user: { id: '10' }, commandName: 'join-placement',
        options: { getUser: () => id && { id }, getInteger: () => position },
        deferReply: vi.fn(), reply: vi.fn(), editReply: vi.fn(),
      };
      await handleJoinPlacementCommand(interaction as unknown as Parameters<typeof handleJoinPlacementCommand>[0], config);
      return interaction;
    };
    for (const [id, position, expected] of [[null, null, '<@10> joined **1st**'], ['11', null, '<@11> joined **2nd**'], [null, 2, '<@11> joined **2nd**']] as const) {
      const result = (await run(id, position)).editReply.mock.calls[0][0];
      expect(result.embeds[0].toJSON().description).toContain(expected);
      expect(result.embeds[0].toJSON().footer).toBeUndefined();
      expect(result.allowedMentions.parse).toEqual([]);
    }
    expect((await run(null, 3)).editReply).toHaveBeenCalledWith('Choose a join position between 1 and 2.');
    expect((await run('11', 2)).reply).toHaveBeenCalledOnce();
    expect(list).toHaveBeenCalledOnce();
  });

  it('paginates join positions with live levels and missing-level defaults', () => {
    const placements = Array.from({ length: 12 }, (_, i) => ({ id: String(101 + i), joinedTimestamp: 1000 * i }));
    const page = buildJoinPlacementPage(placements, new Map([['111', 32]]), '123', 1);
    expect(page.embeds[0].toJSON().fields).toEqual([
      { name: 'Position', value: '11\n12', inline: true },
      { name: 'Member', value: '<@111>\n<@112>', inline: true },
      { name: 'Level · Join date', value: '` 32`  <t:10:d>\n`  0`  <t:11:d>', inline: true },
    ]);
    expect(page.components[0].components.map((button) => button.toJSON().disabled)).toEqual([false, false, true, true]);
  });
});

describe('voice channel counter', () => {
  it('updates immediately on assignment and at midnight Pacific, skipping unrelated saves', async () => {
    const config = { guildId: '123456789012345678', supabaseUrl: 'https://counter.test', supabaseServiceRoleKey: 'test' } as DiscordBotConfig;
    const channel = {
      guild: { id: config.guildId }, name: 'Stats', type: ChannelType.GuildVoice,
      permissionsFor: () => ({ has: () => true }), setName: vi.fn(),
    };
    const people = new Collection([['1', { id: '1', joinedTimestamp: 1, user: { bot: false }, premiumSinceTimestamp: 123 }]]);
    const list = vi.fn().mockResolvedValue(people);
    const guild = { id: config.guildId, channels: { fetch: vi.fn().mockResolvedValue(channel) }, members: { me: {}, list } };
    let channelId = '200000000000000000';
    vi.stubGlobal('fetch', async () => Response.json({ member_count_channel_id: channelId }));
    const db = createBotServiceClient(config);
    const subscription = { on: vi.fn().mockReturnThis(), subscribe: vi.fn().mockReturnThis() };
    const listen = vi.spyOn(db, 'channel').mockReturnValue(subscription as unknown as ReturnType<typeof db.channel>);
    const remove = vi.spyOn(db, 'removeChannel').mockResolvedValue('ok');
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2027-01-02T07:53:00Z'));
    const stop = startMemberCounter(config, guild as unknown as Guild);
    try {
      await vi.advanceTimersByTimeAsync(0);
      expect(channel.setName.mock.calls[0]?.[0]).toBe('〔Members - 1 | Boosters - 1〕');
      people.set('2', { id: '2', joinedTimestamp: 2, user: { bot: false }, premiumSinceTimestamp: 456 });
      expect(listen).toHaveBeenCalledWith('member-counter:' + config.guildId, { config: { private: true } });
      expect(subscription.on).toHaveBeenCalledWith('broadcast', { event: 'refresh' }, expect.any(Function));
      const refresh = subscription.on.mock.calls[0][2];
      channelId = '300000000000000000';
      refresh();
      await vi.advanceTimersByTimeAsync(0);
      expect(guild.channels.fetch).toHaveBeenLastCalledWith(channelId);
      expect(channel.setName.mock.calls[1]?.[0]).toBe('〔Members - 2 | Boosters - 2〕');
      refresh();
      await vi.advanceTimersByTimeAsync(7 * 60_000 - 1);
      expect(list).toHaveBeenCalledTimes(2);
      people.delete('2');
      await vi.advanceTimersByTimeAsync(1);
      expect(channel.setName.mock.calls[2]?.[0]).toBe('〔Members - 1 | Boosters - 1〕');
    } finally {
      stop?.();
      expect(remove).toHaveBeenCalledWith(subscription);
      vi.restoreAllMocks();
      vi.useRealTimers();
    }
  });
});

describe('level reward tiers', () => {
  const rewards = [
    { level: 20, discord_role_id: 'gold' },
    { level: 10, discord_role_id: 'silver' },
    { level: 20, discord_role_id: 'bonus' },
  ];
  it('keeps all and only the highest unlocked tier regardless of input order', () => {
    expect([...highestRewardRoles(rewards, 9)]).toEqual([]);
    expect([...highestRewardRoles(rewards, 19)]).toEqual(['silver']);
    expect([...highestRewardRoles(rewards, 20)]).toEqual(['gold', 'bonus']);
    expect([...highestRewardRoles(rewards, 50)]).toEqual(['gold', 'bonus']);
  });

  it('reconciles existing roles and protects roles still earned on another track', async () => {
    const config = { guildId: '123456789012345678', supabaseUrl: 'https://example.test', supabaseServiceRoleKey: 'test' } as DiscordBotConfig;
    const id = '234567890123456789';
    const cache = new Set(['silver', 'gold', 'unrelated']);
    const add = vi.fn((role: string) => cache.add(role));
    const remove = vi.fn((role: string) => cache.delete(role));
    const guild = { id: config.guildId, roles: { cache: { get: () => ({ editable: true }) } }, members: { list: vi.fn() } };
    const member = { id, guild, user: { bot: false }, roles: { cache, add, remove } } as unknown as GuildMember;
    guild.members.list.mockResolvedValue(new Collection([[id, member]]));
    let fishing = 0;
    vi.stubGlobal('fetch', async (input: string) => {
      const table = new URL(input).pathname.split('/').pop();
      switch (table) {
        case 'discord_leveling_role_rewards': return Response.json(rewards);
        case 'discord_fishing_level_role_rewards': return Response.json([{ level: 10, discord_role_id: 'silver' }]);
        case 'discord_mining_level_role_rewards': return Response.json([]);
        case 'discord_leveling_members': return Response.json([{ discord_user_id: id, level: 20 }]);
        case 'discord_game_skill_progress': return Response.json([{ discord_user_id: id, level: fishing, skill_id: 'fishing' }]);
        default: throw new Error('Unexpected table ' + table);
      }
    });
    await reconcileStackedRewards(config, guild as unknown as Guild);
    expect(cache).toEqual(new Set(['gold', 'bonus', 'unrelated']));
    await syncLevelRewardRoles(config, member, 'chat', 10);
    expect(cache).toEqual(new Set(['unrelated', 'silver']));
    fishing = 15;
    await syncLevelRewardRoles(config, member, 'chat', 20);
    expect(cache).toEqual(new Set(['unrelated', 'silver', 'gold', 'bonus']));
    await syncLevelRewardRoles(config, member, 'fishing', 0);
    expect(cache).toEqual(new Set(['unrelated', 'gold', 'bonus']));
  });
});
