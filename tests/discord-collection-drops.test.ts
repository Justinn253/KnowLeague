// @vitest-environment node
import { MessagePayload, type Guild, type Message, type MessageReaction, type User } from 'discord.js';
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_DISCORD_SKIN_CLAIM_RARITY_WEIGHTS } from '@/lib/discord-skin-claims';
import type { DiscordBotConfig } from '../discord-bot/src/config';
import {
  attemptSkinClaimDropFromMessage,
  collectionRarityPools,
  drawCollectionEntry,
  forceSkinClaimDrop,
  gambleSkinClaim,
  getCollectionCatalogueEmbed,
  getCollectionEntryCatalog,
  handleSkinClaimReaction,
  summonSkinClaimDrop,
} from '../discord-bot/src/skin-claims';

const config: DiscordBotConfig = {
  applicationId: '100000000000000000',
  guildId: '200000000000000000',
  leagueAccountViewerBrowserWsEndpoint: null,
  leagueAccountViewerChromeExecutablePath: null,
  siteUrl: 'https://site.example',
  supabaseServiceRoleKey: 'test-only',
  supabaseUrl: 'https://db.example',
  token: 'test-only',
};
const channelId = '300000000000000000';
const member = { id: '400000000000000000', username: 'Owner' };
const claimedAt = '2026-10-30T22:30:00.000Z';

function mockCollectionApi(imageType?: 'skin' | 'item' | 'rune') {
  const requests: string[] = [];
  let imageUrl = 'https://source.example/art.jpg';
  vi.stubGlobal('fetch', async (input: string | URL | Request) => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (imageType && ['ddragon.leagueoflegends.com', 'raw.communitydragon.org'].includes(url.hostname)) {
      requests.push('image');
      imageUrl = url.href;
      return new Response('drop image bytes', { headers: { 'Content-Type': url.pathname.endsWith('.png') ? 'image/png' : 'image/jpeg' } });
    }
    if (url.hostname !== 'db.example') return new Response(null, { status: 404 });
    const endpoint = url.pathname.split('/').at(-1)!;
    requests.push(endpoint);
    switch (endpoint) {
      case 'discord_skin_claim_settings':
        return Response.json({
          enabled: true, all_channels: true, minimum_interval_minutes: 1, schedule_started_at: new Date(0).toISOString(),
        });
      case 'discord_skin_claim_channels':
        return Response.json([]);
      case 'discord_skin_claim_catalog_locks':
        if (requests.filter((name) => name === endpoint).length > 12) throw new Error('Unexpected lock page');
        return url.searchParams.get('skin_catalog_id') === 'gt.1001'
          ? Response.json([{ skin_catalog_id: '1002' }], { headers: { 'Content-Range': '0-0/1' } })
          : Response.json([{ skin_catalog_id: '1001' }], { headers: { 'Content-Range': '0-0/2' } });
      case 'discord_guild_text_channels':
        return Response.json([{ channel_id: channelId }]);
      case 'discord_skin_claim_rarity_weights':
        return Response.json([{ rarity: imageType ? 'Common' : 'Legendary', weight: 1 }]);
      case 'discord_skin_claim_sell_values':
        return Response.json({ amount: 10000 });
      case 'get_discord_collection_fishing_skill_levels':
        return Response.json([{ money_mouser_level: 1, lucky_level: 4 }]);
      case 'reserve_discord_collection_drop':
      case 'reserve_discord_skin_claim_drop':
      case 'force_reserve_discord_collection_drop':
      case 'force_reserve_discord_skin_claim_drop':
      case 'summon_discord_skin_claim_drop':
        return Response.json([{ outcome: 'spawned', drop_id: 1, skin_code: 1234, expires_at: claimedAt }]);
      case 'attach_discord_skin_claim_message':
        return new Response(null, { status: 204 });
      case 'claim_discord_skin_drop':
        return Response.json([{
          claimed: true, claimed_at: claimedAt, skin_code: 1234, rarity: 'Rare',
          skin_name: 'Collection entry', collection_type: imageType ?? 'skin', image_url: imageUrl,
        }]);
      case 'gamble_and_claim_discord_skin':
        return Response.json([{
          outcome: 'claimed', claimed_at: claimedAt, skin_name: 'Conqueror Nautilus',
          success_chance_percent: 35, new_skin_code: 5678,
        }]);
      default:
        throw new Error(`Unexpected request to ${endpoint}`);
    }
  });
  return requests;
}

afterEach(() => vi.unstubAllGlobals());

describe('Discord collection drop lifecycle', () => {
  it('counts current claims across the guild, normalizing legacy rarities and paging by catalogue ID', async () => {
    const item = getCollectionEntryCatalog('item').find((entry) => entry.type === 'item' && entry.rarity === 'Common')!;
    const rune = getCollectionEntryCatalog('rune').find((entry) => entry.type === 'rune' && entry.rarity === 'Epic')!;
    if (item.type !== 'item' || rune.type !== 'rune') throw new Error('Missing catalogue fixtures');
    const requests: URL[] = [];
    vi.stubGlobal('fetch', async (input: string) => {
      const url = new URL(input);
      requests.push(url);
      const ids = requests.length === 1 ? ['36006', item.catalogId] : [rune.catalogId, 'unlisted'];
      return Response.json(ids.map((skin_catalog_id) => ({ skin_catalog_id })), {
        headers: { 'Content-Range': requests.length === 1 ? '0-1/4' : '0-1/2' },
      });
    });
    const panel = (await getCollectionCatalogueEmbed(config)).toJSON();
    expect(requests).toHaveLength(2);
    for (const url of requests) {
      expect(url.pathname).toMatch(/discord_skin_claim_drops$/);
      expect(url.searchParams.get('status')).toBe('eq.claimed');
      expect(url.searchParams.get('guild_id')).toBe('eq.' + config.guildId);
      expect(url.searchParams.has('owner_discord_user_id')).toBe(false);
    }
    expect(requests[1].searchParams.get('skin_catalog_id')).toBe('gt.' + item.catalogId);
    expect(panel.fields?.map(({ name }) => name)).toEqual(['Rarity', 'Total', 'Claimed']);
    expect(panel.fields?.[0].value.split('\n')).toEqual(['Common', 'Epic', 'Legendary', 'Mythic', 'Ultimate', 'Exalted', 'Transcendent', '**All**']);
    expect(panel.fields?.[1].value.split('\n')).toEqual(['935', '1,167', '325', '176', '7', '5', '6', '**2,621**']);
    expect(panel.fields?.[2].value.split('\n')).toEqual(['2', '1', '0', '0', '0', '0', '0', '**3**']);
  });

  it('preserves the existing claimable skin IDs and gives all six Legend skins independent IDs', () => {
    const shared = JSON.parse(readFileSync('data/catalogs/skin-items.json', 'utf8')) as Array<{
      id: string; answer: string; releaseDate: string | null;
    }>;
    const skins = getCollectionEntryCatalog('skin').filter((entry) => entry.type === 'skin');
    const byId = new Map(skins.map((skin) => [skin.id, skin]));
    expect(byId.size).toBe(skins.length);
    for (const skin of shared.filter((entry) => entry.releaseDate)) {
      expect(byId.get(skin.id)?.answer).toBe(skin.answer);
    }
    for (const id of ['36006', '111006']) expect(byId.get(id)?.rarity).toBe('Common');
    expect(byId.get('96065')?.releaseDate).toBe('2026-11-04');
    for (const [risen, immortalized] of [['103085', '103086'], ['145070', '145071'], ['18079', '18080']]) {
      const original = byId.get(risen)!;
      const variant = byId.get(immortalized)!;
      expect(variant.answer).toBe(original.answer.replace('Risen', 'Immortalized'));
      expect(variant.rarity).toBe('Transcendent');
      expect(original.rarity).toBe('Transcendent');
      expect(variant.centeredImageUrl).not.toBe(original.centeredImageUrl);
    }
  });

  it('uses all seven weights and keeps the smallest fractional weights drawable', () => {
    const weights = new Map(DEFAULT_DISCORD_SKIN_CLAIM_RARITY_WEIGHTS.map(({ rarity, weight }) => [rarity, weight]));
    expect(Object.fromEntries(weights)).toEqual({
      Common: 100, Epic: 35, Legendary: 10, Mythic: 2, Ultimate: 1, Exalted: 0.1, Transcendent: 0.01,
    });
    for (const type of ['skin', 'item', 'rune'] as const) {
      const entries = getCollectionEntryCatalog(type);
      const pools = collectionRarityPools(entries, weights);
      expect(pools.flatMap((pool) => pool.entries)).toHaveLength(entries.length);
      expect(entries.some((entry) => entry.rarity === 'Rare')).toBe(false);
      if (type === 'skin') {
        const total = pools.reduce((sum, pool) => sum + pool.weight, 0);
        const transcendent = pools.find((pool) => pool.entries[0].rarity === 'Transcendent')!;
        expect(transcendent.entries).toHaveLength(6);
        expect(total / transcendent.weight).toBe(14811);
      }
      for (const pool of pools) {
        expect(Number.isSafeInteger(pool.weight)).toBe(true);
        expect(drawCollectionEntry([pool]).entry.rarity).toBe(pool.entries[0].rarity);
      }
    }
  });

  it('uses available weights for automatic and staff drops, summons and force summons', async () => {
    const requests = mockCollectionApi();
    const send = vi.fn().mockResolvedValue({ id: '500000000000000000' });
    const guild = { channels: { fetch: async () => ({ isSendable: () => true, send }) } } as unknown as Guild;
    const message = {
      guild, guildId: config.guildId, channelId, inGuild: () => true, author: { bot: false },
    } as unknown as Message;
    await attemptSkinClaimDropFromMessage(config, message);
    for (const type of ['skin', 'item', 'rune'] as const) {
      await forceSkinClaimDrop(config, guild, channelId, type);
    }
    for (const force of [false, true]) {
      await summonSkinClaimDrop(config, guild, channelId, member.id, force);
    }
    expect(send).toHaveBeenCalledTimes(6);
    expect(requests.filter((name) => name === 'discord_skin_claim_catalog_locks')).toHaveLength(12);
    for (const [payload] of send.mock.calls) {
      const card = payload.embeds[0].toJSON();
      expect(card.title).toMatch(/^(Skin|Item|Rune) Drop ID: 1234 - React to claim$/);
      expect(card.fields[1].value).toBe('**Legendary**\n\n**Spawn Chance**\n100%');
      expect(payload.content).toMatch(/^Expires /);
    }
  });

  it.each(['skin', 'item', 'rune'] as const)('replaces the %s upload in one edit without a second image fetch', async (type) => {
    const requests = mockCollectionApi(type);
    const send = vi.fn().mockResolvedValue({ id: '500000000000000000' });
    const guild = { channels: { fetch: async () => ({ isSendable: () => true, send }) } } as unknown as Guild;
    await forceSkinClaimDrop(config, guild, channelId, type);
    const name = send.mock.calls[0][0].files[0].name;
    const edit = vi.fn();
    const image = { url: `https://cdn.discordapp.com/attachments/123/456/${name}?ex=123` };
    const fields = [{ name: 'Rarity', value: '**Rare**\n\n**Spawn Chance**\n3.2%', inline: true }];
    const message = {
      client: { options: { jsonTransformer: (value: unknown) => JSON.parse(JSON.stringify(value)) } },
      guildId: config.guildId, id: '500000000000000000', inGuild: () => true,
      attachments: [{ id: '456', name, url: image.url }],
      embeds: [{ image, fields }], edit,
    };
    await handleSkinClaimReaction(config, { message } as unknown as MessageReaction, member as User);
    expect(requests.filter((request) => request === 'image')).toHaveLength(1);
    expect(edit).toHaveBeenCalledTimes(1);
    const panel = edit.mock.calls[0][0];
    expect(panel.attachments).toEqual([]);
    const payload = await new MessagePayload(message as unknown as Message, panel).resolveBody().resolveFiles();
    expect(payload.files).toEqual([expect.objectContaining({ name, data: Buffer.from('drop image bytes') })]);
    expect(payload.body).toMatchObject({
      attachments: [{ id: '0' }],
      embeds: [{
        image: { url: `attachment://${name}` },
        fields: [{ ...fields[0], value: '**Common**\n\n**Spawn Chance**\n3.2%' }],
        title: `Claimed ${type} · #1234`,
        footer: { text: 'Use /collections collection to browse your claims.' },
      }],
    });
    expect(panel.components[0].components[2].toJSON().label).toBe('Sell (+15000)');
  });

  it('clears the old attachment and uses only the source image if no file is available', async () => {
    mockCollectionApi();
    const edit = vi.fn();
    const message = {
      guildId: config.guildId, id: '500000000000000000', inGuild: () => true,
      attachments: [{ id: '456', name: 'collection-drop-1234.jpg' }], embeds: [], edit,
    };
    await handleSkinClaimReaction(config, { message } as unknown as MessageReaction, member as User);
    expect(edit).toHaveBeenCalledTimes(1);
    const panel = edit.mock.calls[0][0];
    expect(panel.attachments).toEqual([]);
    expect(panel.files).toEqual([]);
    expect(panel.embeds[0].toJSON().image.url).toBe('https://source.example/art.jpg');
  });

  it('returns an owned gamble reward with fresh action IDs even if the image download fails', async () => {
    const requests = mockCollectionApi();
    const result = await gambleSkinClaim(config, channelId, member, 1234);
    expect(result.status).toBe('claimed');
    if (result.status !== 'claimed') throw new Error('Missing reward');
    expect(result.panel.files).toEqual([]);
    expect(result.panel.embeds[0].toJSON()).toMatchObject({
      title: 'Claimed skin · #5678',
      footer: { text: 'Use /collections collection to browse your claims.' },
      description: expect.stringContaining(`<@${member.id}> claimed this skin`),
    });
    expect(result.panel.components[0].components[2].toJSON()).toMatchObject({
      custom_id: `skin-claim-action:${member.id}:5678:sell`, label: 'Sell (+15000)',
    });
    expect(requests).toContain('gamble_and_claim_discord_skin');
    expect(requests).not.toContain('attach_discord_skin_claim_message');
    expect(requests).not.toContain('abandon_discord_skin_claim_drop');
  });
});
