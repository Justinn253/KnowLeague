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

export type JoinRecord = { id: string; joinedTimestamp: number };
type MemberSnapshot = {
  members: number;
  boosters: number;
  placements: readonly JoinRecord[] | null;
};

const pacificCalendar = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit',
});

export function pacificDay(now = Date.now()) {
  return pacificCalendar.format(now);
}

const snapshots = new WeakMap<Guild, { day: string; promise: Promise<MemberSnapshot> }>();

export function invalidateMemberSnapshot(guild: Guild) {
  snapshots.delete(guild);
}

async function loadMemberSnapshot(guild: Guild): Promise<MemberSnapshot> {
  const placements: JoinRecord[] = [];
  let members = 0;
  let boosters = 0;
  for await (const page of listHumanMembers(guild)) {
    for (const member of page) {
      members++;
      if (member.premiumSinceTimestamp != null) boosters++;
      if (member.joinedTimestamp !== null) {
        placements.push({ id: member.id, joinedTimestamp: member.joinedTimestamp });
      }
    }
  }
  placements.sort((a, b) => a.joinedTimestamp - b.joinedTimestamp
    || a.id.length - b.id.length || a.id.localeCompare(b.id));
  // A missing join date must not silently shift everyone else's placement.
  return { members, boosters, placements: placements.length === members ? placements : null };
}

export function getMemberSnapshot(guild: Guild) {
  const day = pacificDay();
  const cached = snapshots.get(guild);
  if (cached?.day === day) return cached.promise;
  const promise = loadMemberSnapshot(guild).catch((error) => {
    if (snapshots.get(guild)?.promise === promise) invalidateMemberSnapshot(guild);
    throw error;
  });
  snapshots.set(guild, { day, promise });
  return promise;
}
