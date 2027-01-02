import { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder } from 'discord.js';

export class EventInputError extends Error {}

export type InterestedMember = { id: string; priority: boolean; reactions: string[] };
export type EventPanel = {
  guild_id: string;
  channel_id: string;
  message_id: string;
  host_id: string;
  name: string;
  description: string | null;
  schedule: string;
  priority_role_ids: string[];
  interested: InterestedMember[];
};

export type EventReaction =
  | { action: 'add'; userId: string; emoji: string; priority: boolean }
  | { action: 'remove'; userId: string; emoji: string }
  | { action: 'clearEmoji'; emoji: string }
  | { action: 'clear' };

export function parsePriorityRoles(input: string | null, roles: Iterable<{ id: string; name: string }>, guildId: string) {
  if (!input?.trim()) return [];
  const available = [...roles].filter(({ id }) => id !== guildId);
  const ids = new Set<string>();
  for (const group of input.split(',')) {
    const trimmed = group.trim();
    if (!trimmed) continue;
    // Role names can contain spaces. Mentions and IDs can also be space-separated.
    const parts = trimmed.replace(/><@&/g, '> <@&').split(/\s+/);
    const tokens = parts.every((part) => /^(?:<@&\d+>|\d{17,20})$/.test(part)) ? parts : [trimmed];
    for (const token of tokens) {
      const id = token.match(/^(?:<@&(\d+)>|(\d{17,20}))$/);
      const matches = id
        ? available.filter((role) => role.id === (id[1] ?? id[2]))
        : available.filter((role) => role.name.toLowerCase() === token.replace(/^@/, '').toLowerCase());
      if (matches.length !== 1) {
        throw new EventInputError('Choose existing server roles. Use role mentions or IDs for duplicate names and commas between names.');
      }
      ids.add(matches[0].id);
    }
  }
  if (!ids.size || ids.size > 40) throw new EventInputError('Choose between 1 and 40 priority roles, or omit the option.');
  return [...ids];
}

// Preserve arrival order until the member's last reaction is removed. Adding
// another emoji never grants another place or resets the original position.
export function changeInterest(current: InterestedMember[], event: EventReaction): InterestedMember[] {
  if (event.action === 'clear') return current.length ? [] : current;
  if (event.action === 'add') {
    const member = current.find(({ id }) => id === event.userId);
    if (!member) return [...current, { id: event.userId, priority: event.priority, reactions: [event.emoji] }];
    if (member.reactions.includes(event.emoji)) return current;
    return current.map((row) => row === member ? { ...row, reactions: [...row.reactions, event.emoji] } : row);
  }

  let changed = false;
  const result: InterestedMember[] = [];
  for (const member of current) {
    if (event.action === 'remove' && member.id !== event.userId) {
      result.push(member);
      continue;
    }
    const reactions = member.reactions.filter((key) => event.action === 'clearEmoji'
      ? key !== event.emoji && key !== 'burst:' + event.emoji
      : key !== event.emoji);
    if (reactions.length !== member.reactions.length) changed = true;
    if (reactions.length) result.push({ ...member, reactions });
  }
  return changed ? result : current;
}

// The command accepts 1,500 characters, while each embed field holds 1,024.
function descriptionFields(description: string) {
  const fields = [];
  let remaining = description.trim();
  while (remaining.length > 1_024) {
    const space = Math.max(remaining.lastIndexOf('\n', 1_024), remaining.lastIndexOf(' ', 1_024));
    let split = space >= 512 ? space : 1_024;
    if (/[\uD800-\uDBFF]/.test(remaining[split - 1])) split--;
    fields.push({ name: fields.length ? '\u200B' : 'Description', value: remaining.slice(0, split) });
    remaining = remaining.slice(split).trimStart();
  }
  if (remaining) fields.push({ name: fields.length ? '\u200B' : 'Description', value: remaining });
  return fields;
}

export const EVENT_PAGE_SIZE = 25;
export function eventPanelView(event: EventPanel, requestedPage = 0) {
  const members = [
    ...event.interested.filter((member) => member.priority),
    ...event.interested.filter((member) => !member.priority),
  ];
  const pages = Math.max(1, Math.ceil(members.length / EVENT_PAGE_SIZE));
  const page = Math.max(0, Math.min(requestedPage, pages - 1));
  const start = page * EVENT_PAGE_SIZE;
  const lines = members.slice(start, start + EVENT_PAGE_SIZE)
    .map((member, index) => `**${start + index + 1}.** <@${member.id}>`);
  const heading = event.schedule ? `${event.name} - ${event.schedule}` : event.name;
  const panel = new EmbedBuilder().setColor(0xF59E0B);
  // The two inputs together can exceed Discord's 256-character title limit.
  if (heading.length <= 256) panel.setTitle(heading);
  else panel.setDescription(`**${heading}**`);

  panel.addFields({ name: 'Host', value: `<@${event.host_id}>`, inline: true });
  if (event.priority_role_ids.length) {
    panel.addFields({
      name: 'Priority roles',
      value: event.priority_role_ids.map((id) => `<@&${id}>`).join(' '),
      inline: true,
    });
  }
  if (event.description) panel.addFields(...descriptionFields(event.description));
  panel.addFields({
    name: `Interested (${members.length})`,
    value: lines.join('\n') || 'No one has signed up yet.',
  }).setFooter({
    text: (pages > 1 ? `Page ${page + 1} of ${pages} · ` : '') + 'React to join. Remove your reactions to leave.',
  });

  const controls = new ActionRowBuilder<ButtonBuilder>();
  if (pages > 1) {
    controls.addComponents(
      new ButtonBuilder().setCustomId(`event-page:${page - 1}`).setLabel('Previous')
        .setDisabled(page === 0).setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId(`event-page:${page + 1}`).setLabel('Next')
        .setDisabled(page === pages - 1).setStyle(ButtonStyle.Secondary),
    );
  }
  return { allowedMentions: { parse: [] }, embeds: [panel], components: pages > 1 ? [controls] : [] };
}
