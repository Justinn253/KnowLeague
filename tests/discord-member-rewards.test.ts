// @vitest-environment node
import { Collection, type Guild, type GuildMember } from 'discord.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { serializedCommandDefinitions } from '../discord-bot/src/commands';
import type { DiscordBotConfig } from '../discord-bot/src/config';
import { getJoinPlacement, ordinal } from '../discord-bot/src/guild-members';
import { highestRewardRoles, reconcileStackedRewards, syncLevelRewardRoles } from '../discord-bot/src/level-rewards';

afterEach(() => vi.unstubAllGlobals());

describe('join placement', () => {
  it('uses current human members across multiple pages, breaking join ties by user ID', async () => {
    expect(serializedCommandDefinitions().some(({ name }) => name === 'my-join-placement')).toBe(true);
    const page = new Collection<string, object>();
    for (let i = 1; i <= 1000; i++) {
      page.set(String(i), { id: String(i), joinedTimestamp: i, user: { bot: i === 2 } });
    }
    const caller = { id: '1001', joinedTimestamp: 34, user: { bot: false } };
    const list = vi.fn().mockResolvedValueOnce(page).mockResolvedValueOnce(new Collection([[caller.id, caller]]));
    expect(await getJoinPlacement({ members: { list } } as unknown as Guild, caller.id)).toEqual({ position: 34, total: 1000 });
    expect(list).toHaveBeenLastCalledWith({ limit: 1000, after: '1000', cache: false });
    expect([1, 2, 3, 11, 12, 13, 21, 34, 112].map(ordinal))
      .toEqual(['1st', '2nd', '3rd', '11th', '12th', '13th', '21st', '34th', '112th']);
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
