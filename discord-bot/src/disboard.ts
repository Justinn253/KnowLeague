import type { Guild, Message, SendableChannels } from 'discord.js';
import type { DiscordBotConfig } from './config.js';
import { createBotServiceClient } from './supabase.js';

const DISBOARD_BOT_ID = '302050872383242240';
export const DISBOARD_BUMP_REMINDER_DELAY_MS = 90 * 60 * 1_000;
const DISBOARD_RECONCILIATION_INTERVAL_MS = 30_000;
const DISBOARD_RECONCILIATION_WINDOW_MS = 3 * 60 * 60 * 1_000;
const DISBOARD_RECONCILIATION_MESSAGE_LIMIT = 25;
const DISBOARD_MESSAGE_SETTLE_DELAY_MS = 3_000;

let bumpReminderTimer: NodeJS.Timeout | null = null;
let bumpReconciliationTimer: NodeJS.Timeout | null = null;
let scheduledBumpMessageId: string | null = null;

type DisboardBumpSettings = {
  channelId: string | null;
  confirmationMessageId: string | null;
  reminderDueAt: Date | null;
  reminderSourceMessageId: string | null;
  lastBumperId: string | null;
  reminderRoleId: string | null;
};

type StoredDisboardBumpSettingsRow = {
  disboard_bump_channel_id: string | null;
  disboard_bump_confirmation_message_id: string | null;
  disboard_bump_reminder_due_at: string | null;
  disboard_bump_reminder_source_message_id: string | null;
  disboard_bump_last_user_id: string | null;
  disboard_bump_reminder_role_id: string | null;
};

function isDisboardMessage(message: Message) {
  return message.author.id === DISBOARD_BOT_ID
    || message.applicationId === DISBOARD_BOT_ID;
}

export function isDisboardBumpSuccessText(value: string) {
  const normalized = value.toLocaleLowerCase();
  return normalized.includes('bump done') || /\bbumped\b/.test(normalized);
}

function messageText(message: Message) {
  return [
    message.content,
    ...message.embeds.flatMap((embed) => [
      embed.author?.name ?? '',
      embed.description ?? '',
      embed.footer?.text ?? '',
      embed.title ?? '',
      ...(embed.fields ?? []).flatMap((field) => [field.name, field.value]),
    ]),
  ].join('\n');
}

export function isSuccessfulDisboardBump(config: DiscordBotConfig, message: Message, bumpChannelId: string | null) {
  return Boolean(
    bumpChannelId
    && message.inGuild()
    && message.guildId === config.guildId
    && message.channelId === bumpChannelId
    && isDisboardBumpSuccessText(messageText(message)),
  );
}

export function getDisboardBumperId(message: Message) {
  const user = message.interactionMetadata?.user ?? message.interaction?.user;
  if (user) return user.bot ? null : user.id;
  const mention = messageText(message).match(/<@!?(\d{17,20})>/)?.[1];
  return mention && mention !== DISBOARD_BOT_ID ? mention : null;
}

export function buildDisboardReminder(roleId: string | null, bumperId: string | null) {
  const mentions = [roleId && `<@&${roleId}>`, bumperId && `<@${bumperId}>`].filter(Boolean);
  return {
    allowedMentions: { parse: [], roles: roleId ? [roleId] : [], users: bumperId ? [bumperId] : [] },
    content: `${mentions.length ? mentions.join(', ') + ' ' : ''}You are now able to use another DISBOARD bump.`,
  };
}

function delay(milliseconds: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, milliseconds));
}

async function settleDisboardMessage(message: Message) {
  const elapsed = Date.now() - message.createdTimestamp;
  if (elapsed < DISBOARD_MESSAGE_SETTLE_DELAY_MS) {
    await delay(DISBOARD_MESSAGE_SETTLE_DELAY_MS - elapsed);
  }
  return message.fetch().catch(() => message);
}

async function getDisboardBumpSettings(config: DiscordBotConfig): Promise<DisboardBumpSettings> {
  const { data, error } = await createBotServiceClient(config)
    .from('discord_leveling_settings')
    .select('disboard_bump_channel_id, disboard_bump_confirmation_message_id, disboard_bump_reminder_due_at, disboard_bump_reminder_source_message_id, disboard_bump_reminder_role_id, disboard_bump_last_user_id')
    .eq('guild_id', config.guildId)
    .maybeSingle<StoredDisboardBumpSettingsRow>();
  if (error) throw new Error(`Unable to load DISBOARD bump settings: ${error.message}`);
  return {
    channelId: data?.disboard_bump_channel_id ?? null,
    confirmationMessageId: data?.disboard_bump_confirmation_message_id ?? null,
    reminderDueAt: data?.disboard_bump_reminder_due_at ? new Date(data.disboard_bump_reminder_due_at) : null,
    reminderSourceMessageId: data?.disboard_bump_reminder_source_message_id ?? null,
    lastBumperId: data?.disboard_bump_last_user_id ?? null,
    reminderRoleId: data?.disboard_bump_reminder_role_id ?? null,
  };
}

function armDisboardBumpReminder(config: DiscordBotConfig, channel: SendableChannels, sourceMessageId: string, dueAt: Date) {
  if (bumpReminderTimer) clearTimeout(bumpReminderTimer);
  scheduledBumpMessageId = sourceMessageId;

  const reminderDelay = Math.max(0, dueAt.getTime() - Date.now());
  bumpReminderTimer = setTimeout(() => {
    if (scheduledBumpMessageId !== sourceMessageId) return;
    bumpReminderTimer = null;
    scheduledBumpMessageId = null;

    void getDisboardBumpSettings(config)
      .then(async (settings) => {
        if (settings.channelId !== channel.id || !settings.reminderDueAt || settings.reminderSourceMessageId !== sourceMessageId) return;
        const { data: claimed, error } = await createBotServiceClient(config).rpc('claim_disboard_bump_reminder', {
          p_due_at: dueAt.toISOString(),
          p_guild_id: config.guildId,
          p_source_message_id: sourceMessageId,
        });
        if (error) throw new Error(`Unable to claim DISBOARD bump reminder: ${error.message}`);
        if (claimed !== true) return;
        await channel.send(buildDisboardReminder(settings.reminderRoleId, settings.lastBumperId));
      })
      .catch((error: unknown) => console.error('DISBOARD bump reminder failed.', error));
  }, reminderDelay);
  bumpReminderTimer.unref();
}

async function deletePreviousDisboardConfirmation(channel: SendableChannels, messageId: string | null) {
  if (!messageId) return;
  const message = await channel.messages.fetch(messageId).catch(() => null);
  if (!message?.deletable) return;
  await message.delete().catch((error: unknown) => console.warn(`Unable to delete prior DISBOARD confirmation ${messageId}.`, error));
}

export async function scheduleDisboardBumpReminder(
  config: DiscordBotConfig,
  channel: SendableChannels,
  bumpMessage: Message,
  announce = true,
) {
  const dueAt = new Date(bumpMessage.createdTimestamp + DISBOARD_BUMP_REMINDER_DELAY_MS);
  const { data, error } = await createBotServiceClient(config).rpc('record_disboard_bump_reminder_v3', {
    p_bumper_id: getDisboardBumperId(bumpMessage),
    p_bumped_at: new Date(bumpMessage.createdTimestamp).toISOString(),
    p_guild_id: config.guildId,
    p_reminder_due_at: dueAt.toISOString(),
    p_source_message_id: bumpMessage.id,
  });
  if (error) throw new Error(`Unable to persist DISBOARD bump reminder: ${error.message}`);
  const result = (Array.isArray(data) ? data[0] : data) as { previous_confirmation_message_id?: string | null; recorded?: boolean } | null;
  if (result?.recorded !== true) return false;

  armDisboardBumpReminder(config, channel, bumpMessage.id, dueAt);
  if (!announce) return true;
  await deletePreviousDisboardConfirmation(channel, result.previous_confirmation_message_id ?? null);
  const confirmation = await channel.send({
    allowedMentions: { parse: [] },
    content: `DISBOARD bump confirmed as a reminder is set for <t:${Math.floor(dueAt.getTime() / 1_000)}:F>`,
  });
  const { data: attached, error: attachError } = await createBotServiceClient(config).rpc('attach_disboard_bump_confirmation', {
    p_confirmation_message_id: confirmation.id,
    p_guild_id: config.guildId,
    p_source_message_id: bumpMessage.id,
  });
  if (attachError) throw new Error(`Unable to store DISBOARD confirmation message: ${attachError.message}`);
  if (attached !== true) {
    await confirmation.delete().catch((deleteError: unknown) => console.warn('Unable to delete superseded DISBOARD confirmation.', deleteError));
  }
  return true;
}

export async function handleDisboardBump(config: DiscordBotConfig, message: Message) {
  if (message.guildId !== config.guildId || !isDisboardMessage(message)) return false;
  const settledMessage = await settleDisboardMessage(message);
  if (!settledMessage.inGuild() || settledMessage.guildId !== config.guildId || !isDisboardMessage(settledMessage)) return false;
  if (settledMessage.interaction?.commandName && settledMessage.interaction.commandName !== 'bump') return false;
  // Preserve support for localized confirmations but ignore explicit cooldown replies.
  const text = messageText(settledMessage);
  if (!isDisboardBumpSuccessText(text) && /\b(?:cooldown|please wait|can bump again in|try again in)\b/i.test(text)) return false;
  const settings = await getDisboardBumpSettings(config);
  if (!settings.channelId || settledMessage.channelId !== settings.channelId) return false;
  if (!settledMessage.channel.isSendable()) {
    return false;
  }
  const scheduled = await scheduleDisboardBumpReminder(config, settledMessage.channel, settledMessage);
  return scheduled;
}

export async function reconcileDisboardBumpHistory(config: DiscordBotConfig, guild: Guild) {
  if (guild.id !== config.guildId) return 0;
  const settings = await getDisboardBumpSettings(config);
  if (!settings.channelId) return 0;
  const channel = await guild.channels.fetch(settings.channelId).catch(() => null);
  if (!channel?.isTextBased() || !channel.isSendable()) {
    console.warn(`DISBOARD bump reminder channel ${settings.channelId} is unavailable, not text-based, or not sendable.`);
    return 0;
  }

  const cutoff = Date.now() - DISBOARD_RECONCILIATION_WINDOW_MS;
  const messages = [...(await channel.messages.fetch({ limit: DISBOARD_RECONCILIATION_MESSAGE_LIMIT })).values()]
    .filter((message) => isDisboardMessage(message)
      && message.createdTimestamp >= cutoff
      && message.createdTimestamp + DISBOARD_BUMP_REMINDER_DELAY_MS > Date.now())
    .sort((left, right) => left.createdTimestamp - right.createdTimestamp);
  let scheduled = 0;
  for (const message of messages) {
    if (await handleDisboardBump(config, message)) scheduled += 1;
  }
  return scheduled;
}

export async function restoreDisboardBumpReminder(config: DiscordBotConfig, guild: Guild) {
  if (guild.id !== config.guildId) return;
  const settings = await getDisboardBumpSettings(config);
  if (!settings.channelId) return;

  const channel = await guild.channels.fetch(settings.channelId).catch(() => null);
  if (!channel?.isTextBased() || !channel.isSendable()) {
    console.warn(`DISBOARD bump reminder channel ${settings.channelId} is unavailable, not text-based, or not sendable.`);
    return;
  }
  if (settings.reminderDueAt && settings.reminderSourceMessageId) {
    armDisboardBumpReminder(config, channel, settings.reminderSourceMessageId, settings.reminderDueAt);
    return;
  }
  await reconcileDisboardBumpHistory(config, guild);
}

export function startDisboardBumpReconciliation(config: DiscordBotConfig, guild: Guild) {
  if (guild.id !== config.guildId) return;
  if (bumpReconciliationTimer) clearInterval(bumpReconciliationTimer);
  bumpReconciliationTimer = setInterval(() => {
    void reconcileDisboardBumpHistory(config, guild)
      .catch((error: unknown) => console.error('DISBOARD bump history reconciliation failed.', error));
  }, DISBOARD_RECONCILIATION_INTERVAL_MS);
  bumpReconciliationTimer.unref();
}

export function stopDisboardBumpReminder() {
  if (bumpReminderTimer) clearTimeout(bumpReminderTimer);
  if (bumpReconciliationTimer) clearInterval(bumpReconciliationTimer);
  bumpReminderTimer = null;
  bumpReconciliationTimer = null;
  scheduledBumpMessageId = null;
}
