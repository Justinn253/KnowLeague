import { describe, expect, it, vi } from 'vitest';
import type { Guild, Message } from 'discord.js';
import type { DiscordBotConfig } from '../discord-bot/src/config';
import { extractCustomEmojiReferences } from '../discord-bot/src/emoji-import';
import { isDisboardBumpSuccessText } from '../discord-bot/src/disboard';
import { isMessageLotteryWinner, messageLotteryRewardForRoll } from '../discord-bot/src/message-rewards';
import { formatSnipedMessage, getSnipeImageAttachments, getSnipedMessage, trackDeletedSnipeMessage, trackSnipeMessage } from '../discord-bot/src/snipe';
import {
  buildDiscordDeletedMessagePanel, buildDiscordEditedMessagePanel, logDiscordMessageEdit,
  logDiscordMessageDeletion, logDiscordBulkMessageDeletion,
} from '../discord-bot/src/message-logs';

describe('Discord message-linked KnowBucks rewards', () => {
  it('uses the requested one-in-one-thousand trigger and weighted reward tiers', () => {
    expect(isMessageLotteryWinner(0)).toBe(true);
    expect(isMessageLotteryWinner(1)).toBe(false);

    expect(messageLotteryRewardForRoll(0).amount).toBe(10_000);
    expect(messageLotteryRewardForRoll(99).amount).toBe(10_000);
    expect(messageLotteryRewardForRoll(100).amount).toBe(25_000);
    expect(messageLotteryRewardForRoll(149).amount).toBe(25_000);
    expect(messageLotteryRewardForRoll(150).amount).toBe(50_000);
    expect(messageLotteryRewardForRoll(169).amount).toBe(50_000);
    expect(messageLotteryRewardForRoll(170).amount).toBe(250_000);
    expect(messageLotteryRewardForRoll(174).amount).toBe(250_000);
    expect(messageLotteryRewardForRoll(175).amount).toBe(1_000_000);
    expect(() => messageLotteryRewardForRoll(176)).toThrow('0 through 175');
  });
});

describe('Discord external emoji import parsing', () => {
  it('finds unique static and animated custom emoji while ignoring unicode emoji', () => {
    expect(extractCustomEmojiReferences('âœ¨ <:static_name:123456789012345678> <a:animated_name:234567890123456789> <:static_name:123456789012345678>')).toEqual([
      { animated: false, id: '123456789012345678', name: 'static_name' },
      { animated: true, id: '234567890123456789', name: 'animated_name' },
    ]);
  });
});

describe('DISBOARD confirmation detection', () => {
  it('requires the explicit successful confirmation rather than a generic bump mention', () => {
    expect(isDisboardBumpSuccessText('Bump done! Check it out on DISBOARD.')).toBe(true);
    expect(isDisboardBumpSuccessText('Please wait before your next bump.')).toBe(false);
  });
});

describe('Snipe attachment presentation', () => {
  it('captures uploaded and linked GIFs plus image previews under the same three-attachment cap', () => {
    const config = { guildId: 'guild' } as DiscordBotConfig;
    const message = {
      id: 'message', guildId: config.guildId, inGuild: () => true, channelId: 'media',
      author: { displayAvatarURL: () => '', username: 'Member' },
      content: 'Linked media', createdTimestamp: Date.now(),
      attachments: new Map([['1', { name: 'upload.gif', contentType: 'image/gif', url: 'https://cdn.example/upload.gif' }]]),
      embeds: [
        { data: { type: 'image' }, thumbnail: { url: 'https://media.example/picture.png' } },
        { data: { type: 'gifv' }, video: { url: 'https://media.example/animated.gif' } },
        { data: { type: 'image' }, url: 'https://media.example/excess.jpg' },
      ],
    } as unknown as Message;
    const clock = vi.spyOn(Date, 'now').mockReturnValue(0);
    try {
      trackSnipeMessage(config, message);
      clock.mockReturnValue(6 * 3_600_000 - 1);
      trackDeletedSnipeMessage(config, message.id);
      expect(getSnipeImageAttachments(getSnipedMessage('media')!).map((entry) => entry.url)).toEqual([
        'https://cdn.example/upload.gif', 'https://media.example/picture.png', 'https://media.example/animated.gif',
      ]);
      clock.mockReturnValue(7 * 3_600_000);
      expect(getSnipedMessage('media')).toBeNull();
      trackSnipeMessage(config, message);
      clock.mockReturnValue(13 * 3_600_000);
      trackDeletedSnipeMessage(config, message.id);
      expect(getSnipedMessage('media')).toBeNull();
    } finally {
      clock.mockRestore();
    }
  });

  it('previews image attachments and retains non-image attachments as named links', () => {
    const sniped = {
      attachments: [
        { isImage: true, name: 'deleted-image.png', url: 'https://cdn.discordapp.com/attachments/image.png' },
        { isImage: false, name: 'notes.pdf', url: 'https://cdn.discordapp.com/attachments/notes.pdf' },
      ],
      authorDisplayName: 'Member',
      content: 'Deleted content',
      deletedAt: 1,
      sentAt: 1,
    };

    expect(getSnipeImageAttachments(sniped)).toEqual([sniped.attachments[0]]);
    expect(formatSnipedMessage(sniped)).not.toContain('deleted-image.png');
    expect(formatSnipedMessage(sniped)).toContain('[notes.pdf](https://cdn.discordapp.com/attachments/notes.pdf)');
  });
});

describe('Discord message activity logs', () => {
  const snapshot = {
    attachments: [],
    authorAvatarUrl: 'https://cdn.discordapp.com/avatars/123/avatar.png',
    authorDisplayName: 'Member',
    authorId: '12345678901234567',
    authorIsBot: false,
    authorUsername: 'justin',
    channelId: '12345678901234568',
    content: 'Original message',
    deletedAt: 0,
    guildId: '12345678901234569',
    messageId: '12345678901234570',
    sentAt: Date.now(),
  };

  it('previews cached media in deletion, bulk deletion and attachment-only edit logs', async () => {
    const config = {
      guildId: snapshot.guildId, supabaseUrl: 'https://logs.test', supabaseServiceRoleKey: 'test',
    } as DiscordBotConfig;
    const send = vi.fn();
    const guild = {
      id: config.guildId,
      members: { me: { permissions: { has: () => false } } },
      channels: { fetch: async () => ({ isTextBased: () => true, isSendable: () => true, send }) },
    } as unknown as Guild;
    const attachments = ['cat.gif', 'picture.png', 'notes.pdf'].map((name) => ({
      id: name, name, url: 'https://cdn.example/' + name, contentType: null,
    }));
    const message = {
      id: 'media-log', guild, guildId: config.guildId, inGuild: () => true, channelId: 'source',
      author: { id: snapshot.authorId, bot: false, displayAvatarURL: () => snapshot.authorAvatarUrl, username: 'Member' },
      member: { displayName: 'Nickname' },
      content: '', createdTimestamp: Date.now(), embeds: [],
      attachments: new Map(attachments.map((entry) => [entry.id, entry])),
    } as unknown as Message;
    vi.stubGlobal('fetch', async () => Response.json({
      message_delete_log_channel_id: 'deletions', message_edit_log_channel_id: 'edits',
    }));
    vi.useFakeTimers();
    try {
      trackSnipeMessage(config, message);
      await logDiscordMessageEdit(config, message);
      expect(send).not.toHaveBeenCalled();
      const edited = { ...message, attachments: new Map([['picture.png', attachments[1]]]) } as unknown as Message;
      await logDiscordMessageEdit(config, edited);
      const deletion = logDiscordMessageDeletion(config, guild, message.id);
      await vi.advanceTimersByTimeAsync(1_000);
      await deletion;
      const bulk = logDiscordBulkMessageDeletion(config, guild, [message.id]);
      await vi.advanceTimersByTimeAsync(1_000);
      await bulk;
      expect(send).toHaveBeenCalledTimes(4);
      for (const index of [0, 1, 3]) {
        const payload = send.mock.calls[index][0];
        expect(payload.allowedMentions).toEqual({ parse: [] });
        expect(payload.embeds).toHaveLength(2);
        expect(payload.embeds[0].toJSON().fields[0].value).toBe(`<@${snapshot.authorId}> (Member)`);
        expect(payload.embeds[0].toJSON().image.url).toBe(attachments[0].url);
        expect(payload.embeds[1].toJSON().image.url).toBe(attachments[1].url);
        expect(payload.embeds[0].toJSON().fields).toContainEqual(expect.objectContaining({
          value: '[notes.pdf](https://cdn.example/notes.pdf)',
        }));
      }
      const summary = send.mock.calls[2][0].embeds[0].toJSON();
      expect(summary.image).toBeUndefined();
      expect(summary.fields[0].value).toContain(`<@${snapshot.authorId}> (Member)`);
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });

  it('shows the deletion cause and only cached message text', () => {
    const panel = buildDiscordDeletedMessagePanel(snapshot, {
      label: 'Self-deleted',
      detail: 'No matching moderator-deletion audit record was found.',
    }).toJSON();
    expect(panel.author?.name).toBe('Message deleted');
    expect(panel.description).toBe('Original message');
    expect(panel.fields).toEqual([
      { name: 'Author', value: `<@${snapshot.authorId}> (justin)`, inline: true },
      { name: 'Channel', value: `<#${snapshot.channelId}>`, inline: true },
      { name: 'Self-deleted', value: '\u200B', inline: false },
    ]);
  });

  it('preserves moderator attribution and audit details for other deletions', () => {
    const reason = { label: 'Deleted by a moderator', detail: 'Action by a moderator. Audit reason: Spam.' };
    const panel = buildDiscordDeletedMessagePanel(snapshot, reason).toJSON();
    expect(panel.fields).toContainEqual({ name: reason.label, value: reason.detail, inline: false });
  });

  it('shows the before and after text for a member edit', () => {
    const panel = buildDiscordEditedMessagePanel(snapshot, 'Updated message').toJSON();
    expect(panel.author?.name).toBe('Message edited');
    expect(panel.fields?.slice(0, 2)).toEqual([
      { name: 'Author', value: `<@${snapshot.authorId}> (justin)`, inline: true },
      { name: 'Channel', value: `<#${snapshot.channelId}> · [Open message](https://discord.com/channels/${snapshot.guildId}/${snapshot.channelId}/${snapshot.messageId})`, inline: true },
    ]);
    expect(panel.fields).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: 'Before', value: 'Original message' }),
      expect.objectContaining({ name: 'After', value: 'Updated message' }),
    ]));
  });
});
