// @vitest-environment node
import { Collection, type ChatInputCommandInteraction, type Guild, type MessageReaction, type User } from 'discord.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { serializedCommandDefinitions } from '../discord-bot/src/commands';
import type { DiscordBotConfig } from '../discord-bot/src/config';
import { handleEventCreate } from '../discord-bot/src/event-create';
import { changeInterest, eventPanelView, parsePriorityRoles, type EventPanel } from '../discord-bot/src/event-panel';
import { forgetEventMessages, handleEventReaction, startEventPanels } from '../discord-bot/src/event-signups';

const config = {
  guildId: '100000000000000000', supabaseUrl: 'https://events.test', supabaseServiceRoleKey: 'test',
} as DiscordBotConfig;
const host = '200000000000000000';
const priority = '300000000000000000';
const channelId = '400000000000000000';
const messageId = '500000000000000000';

function example(): EventPanel {
  return {
    guild_id: config.guildId, channel_id: channelId, message_id: messageId, host_id: host,
    name: 'Friday games', description: null, schedule: '', priority_role_ids: [priority], interested: [],
  };
}

afterEach(() => vi.unstubAllGlobals());

describe('event creation', () => {
  it('registers the four event options in order with only a required name', () => {
    const command = serializedCommandDefinitions().find((entry) => entry.name === 'event-create');
    expect(command?.options?.map((option) => option.name)).toEqual([
      'event-name', 'event-description', 'event-date', 'priority-roles',
    ]);
    expect(command?.options?.filter((option) => 'required' in option && option.required).map((option) => option.name))
      .toEqual(['event-name']);
  });

  it('parses roles by mention, ID and unique name and rejects ambiguous or unavailable roles', () => {
    const second = '300000000000000001';
    const roles = [{ id: priority, name: 'Team Captain' }, { id: second, name: 'VIP' }, { id: config.guildId, name: '@everyone' }];
    expect(parsePriorityRoles(`<@&${priority}> ${second}, team captain, VIP`, roles, config.guildId)).toEqual([priority, second]);
    expect(parsePriorityRoles(null, roles, config.guildId)).toEqual([]);
    expect(() => parsePriorityRoles('VIP', [...roles, { id: host, name: 'VIP' }], config.guildId)).toThrow();
    expect(() => parsePriorityRoles(config.guildId, roles, config.guildId)).toThrow();
    expect(() => parsePriorityRoles('Unknown', roles, config.guildId)).toThrow();
  });

  it('hides configured priority roles while showing the host above the description and signup list', () => {
    const event = { ...example(), schedule: 'Friday at 8 PM', description: 'Bring a friend.' };
    const panel = eventPanelView(event).embeds[0].toJSON();
    expect(panel.title).toBe('Friday games - Friday at 8 PM');
    expect(panel.description).toBeFalsy();
    expect(panel.fields).toEqual([
      { name: 'Host', value: `<@${host}>`, inline: true },
      { name: 'Description', value: event.description },
      { name: 'Interested (0)', value: 'No one has signed up yet.' },
    ]);
  });

  it('omits unused fields and the separator while preserving older schedule text', () => {
    const event = { ...example(), priority_role_ids: [] };
    const panel = eventPanelView(event).embeds[0].toJSON();
    expect(panel.title).toBe(event.name);
    expect(panel.fields?.map(({ name }) => name)).toEqual(['Host', 'Interested (0)']);
    event.schedule = '<t:1800000000:F> · <t:1800000000:R>';
    expect(eventPanelView(event).embeds[0].toJSON().title).toBe(`${event.name} - ${event.schedule}`);
  });

  it('keeps the full heading and description at the command length limits', () => {
    const event = { ...example(), name: 'a'.repeat(100), schedule: 'b'.repeat(160),
      description: 'c'.repeat(1023) + '🎉' + 'd'.repeat(475) };
    const panel = eventPanelView(event).embeds[0].toJSON();
    expect(panel.description).toBe(`**${event.name} - ${event.schedule}**`);
    const chunks = panel.fields!.slice(1, -1).map(({ value }) => value);
    expect(chunks.join('')).toBe(event.description);
    expect(chunks[1]).toMatch(/^🎉/);
  });
});

describe('event signups', () => {
  it('starts empty, keeps FIFO within each group and only removes the last reaction', () => {
    const event = example();
    const panel = () => eventPanelView(event).embeds[0].toJSON().fields!.at(-1)!.value;
    expect(panel()).toBe('No one has signed up yet.');
    const add = (userId: string, isPriority = false, emoji = '✅') => {
      event.interested = changeInterest(event.interested, { action: 'add', userId, priority: isPriority, emoji });
    };
    add('1');
    add('2', true);
    add(host);
    add('4', true);
    add('1', false, '⭐');
    add('2', true);
    expect(panel().split('\n')).toEqual(['**1.** <@2>', '**2.** <@4>', '**3.** <@1>', `**4.** <@${host}>`]);
    event.interested = changeInterest(event.interested, { action: 'remove', userId: '1', emoji: '✅' });
    expect(panel()).toContain('**3.** <@1>');
    event.interested = changeInterest(event.interested, { action: 'clearEmoji', emoji: '⭐' });
    add('1');
    expect(panel()).toContain('**4.** <@1>');
    event.interested = changeInterest(event.interested, { action: 'clear' });
    expect(event.interested).toHaveLength(0);
  });

  it('paginates without restarting the numbers and suppresses all pings', () => {
    const event = example();
    event.interested = Array.from({ length: 27 }, (_, i) => ({ id: String(i), reactions: ['✅'], priority: false }));
    const panel = eventPanelView(event, 1);
    expect(panel.embeds[0].toJSON().fields?.at(-1)?.value).toBe('**26.** <@25>\n**27.** <@26>');
    expect(panel.components[0].components.map((entry) => entry.toJSON().disabled)).toEqual([false, true]);
    expect(panel.allowedMentions.parse).toEqual([]);
  });

  it('posts free-form event text, serializes rapid reactions, and forgets deleted panels', async () => {
    const requests: Array<{ method: string; body: EventPanel }> = [];
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
      requests.push({ method: init.method!, body: init.body ? JSON.parse(String(init.body)) : null });
      return new Response(null, { status: 204 });
    });
    const guild = {
      id: config.guildId, client: { user: { id: 'bot' } },
      roles: { cache: new Map([[priority, { id: priority, name: 'VIP' }]]) },
      members: { fetch: vi.fn(async (id: string) => ({ roles: { cache: new Set(id === 'special' ? [priority] : []) } })) },
    };
    const message = {
      guild, guildId: guild.id, id: messageId, channelId, url: 'https://discord.com/event',
      react: vi.fn().mockResolvedValue(null), edit: vi.fn().mockResolvedValue(null),
    };
    const options = { 'event-name': 'Custom games', 'event-date': 'Friday after Clash, time TBD!', 'priority-roles': 'VIP' };
    const channel = { id: channelId, isThread: () => false, isSendable: () => true, send: vi.fn().mockResolvedValue(message) };
    const interaction = {
      guild, channel, user: { id: host }, appPermissions: { has: () => true },
      options: { getString: (key: keyof typeof options) => options[key] ?? null },
      deferReply: vi.fn(), editReply: vi.fn(),
    };
    await handleEventCreate(interaction as unknown as ChatInputCommandInteraction, config);
    expect(interaction.editReply).toHaveBeenCalledOnce();
    expect(channel.send).toHaveBeenCalledOnce();
    expect(message.react).toHaveBeenCalledWith('✅');
    expect(requests[0].body.interested).toEqual([]);
    expect(requests[0].body.priority_role_ids).toEqual([priority]);
    expect(requests[0].body.schedule).toBe(options['event-date']);
    expect(channel.send.mock.calls[0][0].embeds[0].toJSON().title).toBe('Custom games - Friday after Clash, time TBD!');
    const reaction = { message, emoji: { name: '✅' } } as unknown as MessageReaction;
    const react = (id: string, action: 'add' | 'remove' = 'add') => handleEventReaction(config, {
      action, user: { id, bot: id === 'bot' } as User, reaction, burst: false,
    });
    await Promise.all([react('bot'), react('one'), react('two'), react('special'), react('one', 'remove'), react('one')]);
    expect(message.edit).toHaveBeenCalledTimes(5);
    expect(JSON.stringify(message.edit.mock.calls)).not.toContain(`<@&${priority}>`);
    expect(message.edit.mock.calls.at(-1)?.[0].embeds[0].toJSON().fields.at(-1).value)
      .toBe('**1.** <@special>\n**2.** <@two>\n**3.** <@one>');
    expect(requests.at(-1)?.body.interested.map((member) => member.id)).toEqual(['two', 'special', 'one']);
    await forgetEventMessages(config, guild.id, [messageId]);
    expect(requests.at(-1)?.method).toBe('DELETE');
    expect(await react('two')).toBe(false);
  });

  it('refreshes an older layout on startup even when the roster is unchanged', async () => {
    const event = { ...example(), schedule: 'Tonight', description: 'Bring a friend.' };
    const request = vi.fn(async () => Response.json([event]));
    vi.stubGlobal('fetch', request);
    const message = {
      edit: vi.fn(), reactions: { cache: new Map() },
      embeds: [{ title: event.name, description: event.description, fields: [
        { name: 'When', value: event.schedule }, { name: 'Interested (0)', value: 'No one has signed up yet.' },
      ] }],
    };
    const channel = { isTextBased: () => true, messages: { fetch: async () => message } };
    const guild = { id: event.guild_id, channels: { fetch: async () => channel } };
    startEventPanels(config, guild as unknown as Guild);
    await vi.waitFor(() => expect(message.edit).toHaveBeenCalledOnce());
    expect(message.edit.mock.calls[0][0].embeds[0].toJSON().title).toBe('Friday games - Tonight');
    expect(request).toHaveBeenCalledOnce();
    await forgetEventMessages(config, guild.id, [messageId]);
  });

  it('keeps existing reaction order across a restart while reconciling changed membership', async () => {
    const event = example();
    event.priority_role_ids = [];
    event.interested = ['3', '2', '1'].map((id) => ({ id, reactions: ['✅'], priority: false }));
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => init.method === 'GET'
      ? Response.json([event]) : new Response(null, { status: 204 }));
    const viewers = new Collection(['1', '3', '4'].map((id) => [id, { id, bot: false }]));
    const reaction = { users: { fetch: async () => viewers }, emoji: { name: '✅' }, countDetails: { burst: 0 } };
    const message = { edit: vi.fn(), reactions: { cache: new Map([['✅', reaction]]) } };
    const channel = { isTextBased: () => true, messages: { fetch: async () => message } };
    const guild = { id: event.guild_id, channels: { fetch: async () => channel } };
    startEventPanels(config, guild as unknown as Guild);
    await vi.waitFor(() => expect(message.edit).toHaveBeenCalledOnce());
    expect(message.edit.mock.calls[0][0].embeds[0].toJSON().fields.at(-1).value)
      .toBe('**1.** <@3>\n**2.** <@1>\n**3.** <@4>');
    await forgetEventMessages(config, guild.id, [messageId]);
  });
});
