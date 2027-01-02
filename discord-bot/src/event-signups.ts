import {
  DiscordAPIError, MessageFlags, ReactionType, type ButtonInteraction, type Guild, type Message,
  type MessageReaction, type PartialMessageReaction, type PartialUser, type User,
} from 'discord.js';
import type { DiscordBotConfig } from './config.js';
import { changeInterest, EVENT_PAGE_SIZE, eventPanelView, type EventPanel, type InterestedMember } from './event-panel.js';
import { createBotServiceClient } from './supabase.js';

type ActiveEvent = { event: EventPanel; page: number; tail: Promise<void> };
const active = new Map<string, ActiveEvent>();
let ready = Promise.resolve();

function register(event: EventPanel) {
  const state = { event, page: 0, tail: Promise.resolve() };
  active.set(event.message_id, state);
  return state;
}

// Queue before resolving member roles or performing I/O. Otherwise two rapid
// reactions can finish in reverse order, or a stale edit can overwrite a new one.
function enqueue(state: ActiveEvent, work: () => Promise<void>) {
  const task = state.tail.then(async () => {
    if (active.get(state.event.message_id) === state) await work();
  });
  state.tail = task.catch(() => undefined);
  return task;
}

async function removeEvent(config: DiscordBotConfig, state: ActiveEvent) {
  const { error } = await createBotServiceClient(config).from('discord_event_panels')
    .delete().eq('guild_id', config.guildId).eq('message_id', state.event.message_id);
  if (error) throw new Error(`Unable to delete event: ${error.message}`);
  active.delete(state.event.message_id);
}

export async function forgetEventMessages(config: DiscordBotConfig, guildId: string | null, ids: string[]) {
  if (guildId !== config.guildId) return;
  await ready;
  await Promise.all(ids.map((id) => {
    const state = active.get(id);
    if (state) return enqueue(state, () => removeEvent(config, state));
  }));
}

export async function forgetEventChannel(config: DiscordBotConfig, guildId: string, channelId: string) {
  if (guildId !== config.guildId) return;
  await ready;
  const ids = [...active.values()].filter(({ event }) => event.channel_id === channelId).map(({ event }) => event.message_id);
  await forgetEventMessages(config, guildId, ids);
}

export async function saveNewEvent(config: DiscordBotConfig, event: EventPanel) {
  const state = register(event);
  await enqueue(state, async () => {
    const { error } = await createBotServiceClient(config).from('discord_event_panels').insert(event);
    if (error) {
      active.delete(event.message_id);
      throw new Error(`Unable to save event: ${error.message}`);
    }
  });
}

async function isPriority(guild: Guild, id: string, roles: string[]) {
  if (!roles.length) return false;
  const member = await guild.members.fetch(id);
  return roles.some((roleId) => member.roles.cache.has(roleId));
}

function lastPage(interested: InterestedMember[]) {
  return Math.max(0, Math.ceil(interested.length / EVENT_PAGE_SIZE) - 1);
}

async function updateRoster(
  config: DiscordBotConfig, state: ActiveEvent, message: Pick<Message, 'edit'>, interested: InterestedMember[],
) {
  const event = state.event;
  if (interested !== event.interested) {
    const { error } = await createBotServiceClient(config).from('discord_event_panels')
      .update({ interested }).eq('guild_id', config.guildId).eq('message_id', event.message_id);
    if (error) throw new Error(`Unable to update event signups: ${error.message}`);
    event.interested = interested;
  }
  state.page = Math.min(state.page, lastPage(interested));
  await message.edit(eventPanelView(event, state.page));
}

type Reaction = MessageReaction | PartialMessageReaction;
type ReactionChange =
  | { action: 'add' | 'remove'; reaction: Reaction; user: User | PartialUser; burst: boolean }
  | { action: 'clearEmoji'; reaction: Reaction }
  | { action: 'clear'; message: Reaction['message'] };

function emojiKey(reaction: Reaction, burst = false) {
  return (burst ? 'burst:' : '') + (reaction.emoji.id ?? reaction.emoji.name);
}

export async function handleEventReaction(config: DiscordBotConfig, change: ReactionChange) {
  const message = change.action === 'clear' ? change.message : change.reaction.message;
  if (message.guildId !== config.guildId || !message.guild) return false;
  const guild = message.guild;
  await ready;
  const state = active.get(message.id);
  if (!state || state.event.channel_id !== message.channelId) return false;
  if ('user' in change && (change.user.bot || change.user.id === guild.client.user.id)) return true;
  await enqueue(state, async () => {
    const { interested, priority_role_ids: roles } = state.event;
    let next: InterestedMember[];
    if (change.action === 'clear') {
      next = changeInterest(interested, { action: 'clear' });
    } else if (change.action === 'clearEmoji') {
      next = changeInterest(interested, { action: 'clearEmoji', emoji: emojiKey(change.reaction) });
    } else {
      const userId = change.user.id;
      const emoji = emojiKey(change.reaction, change.burst);
      if (change.action === 'remove') {
        next = changeInterest(interested, { action: 'remove', userId, emoji });
      } else {
        if (change.user.partial && (await change.user.fetch()).bot) return;
        const existing = interested.find((entry) => entry.id === userId);
        const priority = existing?.priority ?? await isPriority(guild, userId, roles);
        next = changeInterest(interested, { action: 'add', userId, emoji, priority });
      }
    }
    const reset = change.action === 'clear' || (change.action === 'clearEmoji' && emojiKey(change.reaction) === '✅');
    if (next !== interested || reset) {
      const panel = message.partial ? await message.fetch() : message;
      if (next !== interested) await updateRoster(config, state, panel, next);
      if (reset) await panel.react('✅');
    }
  });
  return true;
}

export async function handleEventPage(interaction: ButtonInteraction, config: DiscordBotConfig) {
  if (interaction.guildId !== config.guildId || !interaction.customId.startsWith('event-page:')) return false;
  await interaction.deferUpdate();
  await ready;
  const state = active.get(interaction.message.id);
  if (!state || state.event.channel_id !== interaction.channelId) {
    await interaction.followUp({ content: 'This event is no longer available.', flags: MessageFlags.Ephemeral });
    return true;
  }
  const page = Number(interaction.customId.split(':')[1]);
  if (!Number.isSafeInteger(page) || page < 0) return true;
  await enqueue(state, async () => {
    await interaction.editReply(eventPanelView(state.event, page));
    state.page = Math.min(page, lastPage(state.event.interested));
  });
  return true;
}

async function readReactions(message: Message) {
  const current = new Map<string, string[]>();
  for (const reaction of message.reactions.cache.values()) {
    for (const type of [ReactionType.Normal, ReactionType.Burst]) {
      if (type === ReactionType.Burst && !reaction.countDetails.burst) continue;
      let after: string | undefined;
      for (;;) {
        const users = await reaction.users.fetch({ after, type, limit: 100 });
        const key = emojiKey(reaction, type === ReactionType.Burst);
        for (const user of users.values()) {
          if (!user.bot) current.set(user.id, [...(current.get(user.id) ?? []), key]);
        }
        if (users.size < 100) break;
        after = users.lastKey();
      }
    }
  }
  return current;
}

async function reconcileEvent(config: DiscordBotConfig, guild: Guild, state: ActiveEvent) {
  const event = state.event;
  try {
    const channel = await guild.channels.fetch(event.channel_id);
    if (!channel?.isTextBased()) return;
    const message = await channel.messages.fetch({ message: event.message_id, force: true });
    const current = await readReactions(message);
    const next: InterestedMember[] = [];
    // Discord doesn't report timestamps for signups missed during downtime.
    // Preserve all known positions, then append newly discovered members.
    for (const member of event.interested) {
      const reactions = current.get(member.id);
      if (reactions) next.push({ ...member, reactions });
      current.delete(member.id);
    }
    for (const [id, reactions] of current) {
      next.push({ id, priority: await isPriority(guild, id, event.priority_role_ids), reactions });
    }
    if (JSON.stringify(next) !== JSON.stringify(event.interested)) {
      await updateRoster(config, state, message, next);
    } else {
      // Refresh older layouts as well as missed roster edits after a restart.
      const currentPanel = message.embeds[0];
      const expected = eventPanelView(event).embeds[0].toJSON();
      const fields = expected.fields ?? [];
      if (!currentPanel || currentPanel.title !== (expected.title ?? null)
        || currentPanel.description !== (expected.description ?? null)
        || currentPanel.fields.length !== fields.length
        || fields.some((field, i) => {
          const actual = currentPanel.fields[i];
          return actual.name !== field.name || actual.value !== field.value || Boolean(actual.inline) !== Boolean(field.inline);
        })) {
        await updateRoster(config, state, message, event.interested);
      }
    }
  } catch (error) {
    if (error instanceof DiscordAPIError && (error.code === 10008 || error.code === 10003)) {
      await removeEvent(config, state);
      return;
    }
    throw error;
  }
}

async function loadEvents(config: DiscordBotConfig) {
  let after: string | undefined;
  for (;;) {
    let query = createBotServiceClient(config).from('discord_event_panels')
      .select('*').eq('guild_id', config.guildId).order('message_id').limit(250);
    if (after) query = query.gt('message_id', after);
    const { data, error } = await query.returns<EventPanel[]>();
    if (error) throw new Error(`Unable to restore event panels: ${error.message}`);
    if (!data.length) return;
    for (const event of data) {
      if (!active.has(event.message_id)) register(event);
    }
    after = data[data.length - 1].message_id;
    if (data.length < 250) return;
  }
}

export function startEventPanels(config: DiscordBotConfig, guild: Guild) {
  if (guild.id !== config.guildId) return;
  ready = loadEvents(config).catch((error) => console.error('Event panel restoration failed.', error));
  void ready.then(async () => {
    for (const state of active.values()) {
      await enqueue(state, () => reconcileEvent(config, guild, state))
        .catch((error) => console.warn('Could not reconcile event signups.', error));
    }
  });
}
