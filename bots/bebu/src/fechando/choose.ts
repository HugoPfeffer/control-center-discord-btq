/**
 * Which voice channel the clip goes to (docs/18-bebu-fechando-bar-plan.md, R10 and
 * R11). Pure: the snapshot is plain data, built from the gateway cache by snapshot.ts.
 */

export interface MemberFacts {
  userId: string;
  isBot: boolean;
}

/** What bebu may do in one channel, from its permissions there. */
export interface BotPermissions {
  view: boolean;
  connect: boolean;
  speak: boolean;
  moveMembers: boolean;
}

export interface ChannelFacts {
  id: string;
  /** Only `voice` qualifies: stage channels never do (R10). */
  kind: 'voice' | 'stage';
  /** The guild's AFK channel. Never chosen. */
  isAfk: boolean;
  /** The parent category's position, or null when the channel has none. */
  categoryPosition: number | null;
  position: number;
  /** The member limit; 0 means no limit. */
  userLimit: number;
  bot: BotPermissions;
  /** Everyone connected to the channel right now, bots included. */
  members: MemberFacts[];
}

export interface GuildSnapshot {
  channels: ChannelFacts[];
  /** The voice channel bebu itself is in, if any. */
  botVoiceChannelId: string | null;
}

export type ChannelChoice =
  { channelId: string; watchedCount: number; humanCount: number } | { skip: 'no_watched_in_voice' };

/** Humans (non-bots) connected to the channel. Bots never count (R15). */
export function humansIn(snapshot: GuildSnapshot, channelId: string): number {
  const channel = snapshot.channels.find((c) => c.id === channelId);
  return channel ? channel.members.filter((m) => !m.isBot).length : 0;
}

/**
 * A channel is eligible when it is a voice channel that is not the AFK channel, bebu can
 * view, connect to and speak in, and is not full (bots count toward the limit, as in Discord). A full channel is eligible only when bebu
 * can move members (the limit does not stop a move). R10.
 */
export function isEligible(channel: ChannelFacts): boolean {
  if (channel.kind !== 'voice' || channel.isAfk) return false;
  if (!(channel.bot.view && channel.bot.connect && channel.bot.speak)) return false;
  // Discord's user limit counts every connected user, bots included.
  const full = channel.userLimit > 0 && channel.members.length >= channel.userLimit;
  return !full || channel.bot.moveMembers;
}

/** Compares two snowflakes: shorter first, then by digits, so the lowest id sorts first. */
function compareIds(a: string, b: string): number {
  if (a.length !== b.length) return a.length - b.length;
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * The order the channel list shows: the category position (no category first), then the
 * channel position, then the lowest id. Used as the last tie-break (R11).
 */
function compareListOrder(a: ChannelFacts, b: ChannelFacts): number {
  const categoryA = a.categoryPosition ?? -1;
  const categoryB = b.categoryPosition ?? -1;
  if (categoryA !== categoryB) return categoryA - categoryB;
  if (a.position !== b.position) return a.position - b.position;
  return compareIds(a.id, b.id);
}

/**
 * Picks the channel with the most watched members. A channel qualifies with at least one
 * watched human, and ties go to the channel with more humans, then to the earlier channel
 * in the list. Bots and unwatched members do not count toward the watched number.
 */
export function chooseChannel(
  snapshot: GuildSnapshot,
  watched: ReadonlySet<string>,
): ChannelChoice {
  const scored: { channel: ChannelFacts; watchedCount: number; humanCount: number }[] = [];
  for (const channel of snapshot.channels) {
    if (!isEligible(channel)) continue;
    const humans = channel.members.filter((m) => !m.isBot);
    const watchedCount = humans.filter((m) => watched.has(m.userId)).length;
    if (watchedCount === 0) continue;
    scored.push({ channel, watchedCount, humanCount: humans.length });
  }
  scored.sort(
    (a, b) =>
      b.watchedCount - a.watchedCount ||
      b.humanCount - a.humanCount ||
      compareListOrder(a.channel, b.channel),
  );
  const best = scored[0];
  if (!best) return { skip: 'no_watched_in_voice' };
  return {
    channelId: best.channel.id,
    watchedCount: best.watchedCount,
    humanCount: best.humanCount,
  };
}
