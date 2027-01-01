import type { Guild } from 'discord.js';

// The gateway cache can omit members who have been inactive since startup.
export async function* listHumanMembers(guild: Guild) {
  const limit = 1000;
  let after: string | undefined;
  for (;;) {
    const page = await guild.members.list({ after, limit, cache: false });
    yield [...page.values()].filter((member) => !member.user.bot);
    if (page.size < limit) return;
    after = page.lastKey();
  }
}

export function ordinal(position: number) {
  const lastTwo = position % 100;
  const suffix = lastTwo >= 11 && lastTwo <= 13 ? 'th'
    : ({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[position % 10] ?? 'th';
  return position.toLocaleString('en-US') + suffix;
}

type JoinRecord = { id: string; joinedTimestamp: number };

export async function getJoinPlacement(guild: Guild, userId: string) {
  const current: JoinRecord[] = [];
  for await (const page of listHumanMembers(guild)) {
    for (const { id, joinedTimestamp } of page) {
      if (joinedTimestamp === null) return null;
      current.push({ id, joinedTimestamp });
    }
  }
  const caller = current.find((member) => member.id === userId);
  if (!caller) return null;
  let position = 1;
  for (const member of current) {
    if (member.joinedTimestamp < caller.joinedTimestamp
      || (member.joinedTimestamp === caller.joinedTimestamp && BigInt(member.id) < BigInt(caller.id))) {
      position++;
    }
  }
  return { position, total: current.length };
}
