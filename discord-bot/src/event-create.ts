import { MessageFlags, PermissionFlagsBits, type ChatInputCommandInteraction } from 'discord.js';
import type { DiscordBotConfig } from './config.js';
import { EventInputError, eventPanelView, parsePriorityRoles, type EventPanel } from './event-panel.js';
import { saveNewEvent } from './event-signups.js';

export async function handleEventCreate(interaction: ChatInputCommandInteraction, config: DiscordBotConfig) {
  const guild = interaction.guild;
  if (!guild || guild.id !== config.guildId) return;
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  try {
    const channel = interaction.channel;
    const sendPermission = channel?.isThread() ? PermissionFlagsBits.SendMessagesInThreads : PermissionFlagsBits.SendMessages;
    if (!channel?.isSendable() || !interaction.appPermissions.has([
      PermissionFlagsBits.ViewChannel, sendPermission, PermissionFlagsBits.EmbedLinks,
      PermissionFlagsBits.ReadMessageHistory, PermissionFlagsBits.AddReactions,
    ])) {
      throw new EventInputError('I need permission to view this channel, send messages, embed links, read message history and add reactions.');
    }

    const options = interaction.options;
    const name = options.getString('event-name', true).trim();
    if (!name) throw new EventInputError('Enter an event name.');
    const roles = parsePriorityRoles(options.getString('priority-roles'), guild.roles.cache.values(), guild.id);

    const event: EventPanel = {
      guild_id: guild.id,
      channel_id: channel.id,
      message_id: '',
      host_id: interaction.user.id,
      name,
      description: options.getString('event-description')?.trim() || null,
      schedule: options.getString('event-date')?.trim() ?? '',
      priority_role_ids: roles,
      interested: [],
    };

    const message = await channel.send(eventPanelView(event));
    event.message_id = message.id;
    try {
      await saveNewEvent(config, event);
    } catch (error) {
      await message.delete().catch(() => undefined);
      throw error;
    }
    // Other emojis also count, even when Discord cannot seed the check mark.
    await message.react('✅').catch((error) => console.warn('Could not add the initial event reaction.', error));
    await interaction.editReply({ content: `[View your event](${message.url})` });
  } catch (error) {
    if (!(error instanceof EventInputError)) {
      console.error('Unable to create a Discord event.', error);
    }
    await interaction.editReply({
      content: error instanceof EventInputError ? error.message : 'I could not create the event. Please try again shortly.',
    });
  }
}
