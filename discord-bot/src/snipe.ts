import { EmbedBuilder, escapeMarkdown, type Message } from 'discord.js';
import type { DiscordBotConfig } from './config.js';

export type SnipedAttachment = {
  id?: string;
  isImage: boolean;
  name: string;
  url: string;
};

export type SnipedMessage = {
  attachments: readonly SnipedAttachment[];
  authorDisplayName: string;
  content: string;
  deletedAt: number;
  sentAt: number;
};

type TrackedMessage = SnipedMessage & {
  authorAvatarUrl: string;
  authorId: string;
  authorIsBot: boolean;
  authorUsername: string;
  channelId: string;
  guildId: string;
  expiresAt: number;
  messageId: string;
};

export type TrackedSnipeMessage = Omit<TrackedMessage, 'expiresAt'>;

const TRACKED_MESSAGE_RETENTION_MS = 6 * 60 * 60 * 1_000;
const SNIPED_MESSAGE_RETENTION_MS = 60 * 60 * 1_000;
const MAX_TRACKED_MESSAGES = 5_000;
const trackedMessagesById = new Map<string, TrackedMessage>();
const lastDeletedMessageByChannelId = new Map<string, SnipedMessage & { expiresAt: number }>();

function isImageAttachment(contentType: string | null, name: string | null) {
  return contentType?.startsWith('image/')
    || /\.(avif|gif|jpe?g|png|webp)$/i.test(name ?? '');
}

export function snapshotAttachments(message: Message): SnipedAttachment[] {
  const attachments: SnipedAttachment[] = [...message.attachments.values()].slice(0, 3).map((attachment) => ({
    id: attachment.id,
    isImage: isImageAttachment(attachment.contentType, attachment.name),
    name: attachment.name ?? 'Attachment',
    url: attachment.url,
  }));

  // Discord adds link previews in a later message update. Keep only the
  // supplied image URLs, without fetching links or storing media files.
  for (const embed of message.embeds) {
    if (attachments.length >= 3) break;
    const kind = embed.data.type;
    if (kind !== 'image' && kind !== 'gifv') continue;
    const video = embed.video?.url;
    const url = video && /\.gif(?:[?#]|$)/i.test(video)
      ? video
      : embed.image?.url ?? embed.thumbnail?.url ?? (kind === 'image' ? embed.url : null);
    if (!url || url.length > 2048 || !/^https:\/\//i.test(url) || attachments.some((entry) => entry.url === url)) continue;
    attachments.push({ isImage: true, name: 'Linked image', url });
  }
  return attachments;
}

function pruneExpiredMessages(now: number) {
  for (const [messageId, tracked] of trackedMessagesById) {
    if (tracked.expiresAt <= now) trackedMessagesById.delete(messageId);
  }
  for (const [channelId, sniped] of lastDeletedMessageByChannelId) {
    if (sniped.expiresAt <= now) lastDeletedMessageByChannelId.delete(channelId);
  }
}

export function trackSnipeMessage(config: DiscordBotConfig, message: Message) {
  if (!message.inGuild() || message.guildId !== config.guildId || message.system || message.partial) {
    return;
  }

  const now = Date.now();
  pruneExpiredMessages(now);
  trackedMessagesById.set(message.id, {
    attachments: snapshotAttachments(message),
    authorAvatarUrl: message.author.displayAvatarURL({ extension: 'png', size: 128 }),
    authorDisplayName: message.member?.displayName ?? message.author.globalName ?? message.author.username,
    authorId: message.author.id,
    authorIsBot: message.author.bot,
    authorUsername: message.author.username,
    channelId: message.channelId,
    content: message.content,
    deletedAt: 0,
    expiresAt: now + TRACKED_MESSAGE_RETENTION_MS,
    guildId: config.guildId,
    messageId: message.id,
    sentAt: message.createdTimestamp,
  });

  while (trackedMessagesById.size > MAX_TRACKED_MESSAGES) {
    const oldestMessageId = trackedMessagesById.keys().next().value;
    if (!oldestMessageId) break;
    trackedMessagesById.delete(oldestMessageId);
  }
}

/**
 * Returns the current bounded in-memory message snapshot without consuming it.
 * Message activity logs use this to compare an edit or show a deletion; general
 * message content is never written to Supabase.
 */
export function getTrackedSnipeMessage(messageId: string): TrackedSnipeMessage | null {
  pruneExpiredMessages(Date.now());
  const tracked = trackedMessagesById.get(messageId);
  if (!tracked) return null;
  const { expiresAt: _, ...snapshot } = tracked;
  return snapshot;
}

export function trackDeletedSnipeMessage(config: DiscordBotConfig, messageId: string) {
  const now = Date.now();
  pruneExpiredMessages(now);
  const tracked = trackedMessagesById.get(messageId);
  if (!tracked || tracked.guildId !== config.guildId) {
    return;
  }

  trackedMessagesById.delete(messageId);
  lastDeletedMessageByChannelId.set(tracked.channelId, {
    attachments: tracked.attachments,
    authorDisplayName: tracked.authorDisplayName,
    content: tracked.content,
    deletedAt: now,
    expiresAt: now + SNIPED_MESSAGE_RETENTION_MS,
    sentAt: tracked.sentAt,
  });
}

export function getSnipedMessage(channelId: string): SnipedMessage | null {
  const now = Date.now();
  pruneExpiredMessages(now);
  const sniped = lastDeletedMessageByChannelId.get(channelId);
  if (!sniped) return null;

  return {
    attachments: sniped.attachments,
    authorDisplayName: sniped.authorDisplayName,
    content: sniped.content,
    deletedAt: sniped.deletedAt,
    sentAt: sniped.sentAt,
  };
}

function truncate(value: string, maximumLength: number) {
  return value.length <= maximumLength ? value : `${value.slice(0, maximumLength - 3)}...`;
}

export function formatAttachmentLinks(attachments: readonly SnipedAttachment[]) {
  return attachments.filter((attachment) => !attachment.isImage)
    .map(({ name, url }) => `[${escapeMarkdown(truncate(name, 80))}](${url})`)
    .join('\n');
}

export function withMessageImages(panel: EmbedBuilder, attachments: readonly SnipedAttachment[]) {
  const images = getSnipeImageAttachments({ attachments });
  if (images[0]) panel.setImage(images[0].url);
  return [
    panel,
    ...images.slice(1).map((attachment, index) => new EmbedBuilder()
      .setColor(panel.data.color ?? 0x64748B)
      .setTitle(`Image attachment ${index + 2}`)
      .setImage(attachment.url)),
  ];
}

export function formatSnipedMessage(sniped: SnipedMessage) {
  const content = sniped.content.trim() ? truncate(sniped.content, 2_200) : '_No text content._';
  const links = formatAttachmentLinks(sniped.attachments);
  const attachmentLines = links ? `\n\n**Attachments**\n${links}` : '';
  return truncate(`**${truncate(sniped.authorDisplayName, 120)}**\n${content}${attachmentLines}`, 4_000);
}

export function getSnipeImageAttachments(sniped: Pick<SnipedMessage, 'attachments'>) {
  return sniped.attachments.filter((attachment) => attachment.isImage);
}
