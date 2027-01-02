import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, MessageFlags,
  type ButtonInteraction, type ChatInputCommandInteraction, type Guild,
} from 'discord.js';
import type { DiscordBotConfig } from './config.js';
import { isDefaultCommandChannel } from './general-settings.js';
import { getMemberSnapshot, ordinal, type JoinRecord } from './guild-members.js';
import { createBotServiceClient } from './supabase.js';

const PAGE_SIZE = 10;
const BUTTON_PREFIX = 'join-page';
const UNAVAILABLE = 'Discord could not provide complete join dates. Please try again later.';

function joinDate(member: JoinRecord) {
  return `<t:${Math.floor(member.joinedTimestamp / 1_000)}:d>`;
}

export function buildJoinPlacementPage(
  placements: readonly JoinRecord[], levels: ReadonlyMap<string, number>, ownerId: string, page: number,
) {
  const pageCount = Math.ceil(placements.length / PAGE_SIZE);
  const start = page * PAGE_SIZE;
  const rows = placements.slice(start, start + PAGE_SIZE);
  // Discord fits three inline fields per row. Pad the level so dates line up.
  const levelWidth = Math.max(3, ...rows.map(({ id }) => String(levels.get(id) ?? 0).length));
  const embed = new EmbedBuilder()
    .setTitle('Server join placements')
    .setColor(0xF59E0B)
    .addFields(
      { name: 'Position', value: rows.map((_, i) => start + i + 1).join('\n'), inline: true },
      { name: 'Member', value: rows.map(({ id }) => `<@${id}>`).join('\n'), inline: true },
      {
        name: 'Level · Join date',
        value: rows.map((member) => {
          const level = String(levels.get(member.id) ?? 0).padStart(levelWidth);
          return `\`${level}\`  ${joinDate(member)}`;
        }).join('\n'),
        inline: true,
      },
    )
    .setFooter({ text: `Page ${page + 1} of ${pageCount} · ${placements.length.toLocaleString('en-US')} current members` });

  const button = (label: string, target: number) => new ButtonBuilder()
    .setStyle(ButtonStyle.Secondary)
    .setLabel(label)
    .setDisabled(target === page)
    .setCustomId(`${BUTTON_PREFIX}:${ownerId}:${target}:${label}`);
  const navigation = new ActionRowBuilder<ButtonBuilder>().addComponents(
    button('First', 0),
    button('Previous', Math.max(0, page - 1)),
    button('Next', Math.min(pageCount - 1, page + 1)),
    button('Last', pageCount - 1),
  );
  return { allowedMentions: { parse: [] }, embeds: [embed], components: pageCount > 1 ? [navigation] : [] };
}

async function getPage(config: DiscordBotConfig, guild: Guild, ownerId: string, requested: number) {
  const { placements } = await getMemberSnapshot(guild);
  if (!placements?.length) return { content: UNAVAILABLE, embeds: [], components: [] };
  const page = Math.min(requested, Math.ceil(placements.length / PAGE_SIZE) - 1);
  const ids = placements.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE).map(({ id }) => id);
  const { data, error } = await createBotServiceClient(config)
    .from('discord_leveling_members')
    .select('discord_user_id, level')
    .eq('guild_id', config.guildId)
    .in('discord_user_id', ids)
    .returns<Array<{ discord_user_id: string; level: number }>>();
  if (error) throw new Error(`Unable to load member levels: ${error.message}`);
  const levels = new Map(data.map((row) => [row.discord_user_id, row.level]));
  return buildJoinPlacementPage(placements, levels, ownerId, page);
}

export async function handleJoinPlacementCommand(interaction: ChatInputCommandInteraction, config: DiscordBotConfig) {
  const guild = interaction.guild;
  if (!guild || guild.id !== config.guildId) return;
  if (interaction.commandName === 'join-placement-list') {
    await interaction.deferReply();
    await interaction.editReply(await getPage(config, guild, interaction.user.id, 0));
    return;
  }

  const member = interaction.options.getUser('member');
  const position = interaction.options.getInteger('position');
  if (member && position !== null) {
    await interaction.reply({ content: 'Choose either a member or a join position.', flags: MessageFlags.Ephemeral });
    return;
  }

  await interaction.deferReply();
  const { placements } = await getMemberSnapshot(guild);
  if (!placements) {
    await interaction.editReply(UNAVAILABLE);
    return;
  }
  const index = position === null
    ? placements.findIndex(({ id }) => id === (member ?? interaction.user).id)
    : position - 1;
  const target = placements[index];
  if (!target) {
    await interaction.editReply(position === null
      ? 'Only current human members have a join placement.'
      : `Choose a join position between 1 and ${placements.length.toLocaleString('en-US')}.`);
    return;
  }
  await interaction.editReply({
    allowedMentions: { parse: [] },
    embeds: [new EmbedBuilder()
      .setColor(0xF59E0B)
      .setTitle('Join placement')
      .setDescription(`<@${target.id}> joined **${ordinal(index + 1)}** out of **${placements.length.toLocaleString('en-US')}** current members on ${joinDate(target)}.`)],
  });
}

export async function handleJoinPlacementButton(interaction: ButtonInteraction, config: DiscordBotConfig) {
  const [prefix, owner, page] = interaction.customId.split(':');
  if (prefix !== BUTTON_PREFIX || !interaction.guild || interaction.guild.id !== config.guildId) return false;
  if (interaction.user.id !== owner || !/^\d{1,9}$/.test(page)) {
    await interaction.reply({ content: 'Use /join-placement-list to open your own list.', flags: MessageFlags.Ephemeral });
    return true;
  }
  if (!(await isDefaultCommandChannel(config, interaction.channelId))) {
    await interaction.reply({ content: 'This channel no longer allows General commands.', flags: MessageFlags.Ephemeral });
    return true;
  }
  await interaction.deferUpdate();
  await interaction.editReply(await getPage(config, interaction.guild, owner, Number(page)));
  return true;
}
