/**
 * Pure voice and message decisions (docs/17-bebu-plan.md, "Voice tracking").
 * No discord.js and no database here: callers map Discord objects to plain
 * data and execute the returned decisions with the store.
 */

/** One member's voice state, reduced to what the decision needs. */
export interface VoiceSnapshot {
  guildId: string;
  userId: string;
  /** Null when the member is not in a voice or stage channel. */
  channelId: string | null;
  /** The guild's AFK channel; time there does not count (A5). */
  afkChannelId: string | null;
  /** True for bot accounts, which never count (A5). */
  isBot: boolean;
}

/**
 * A member counts when they are in a channel that is not the AFK channel and
 * they are not a bot. Mute, deafen and being alone do not matter (A5).
 */
export function counting(state: VoiceSnapshot): boolean {
  if (state.isBot) return false;
  if (state.channelId === null || state.channelId === '') return false;
  return state.channelId !== state.afkChannelId;
}

export type VoiceTransition = 'open' | 'close' | 'none';

/** What a voice state change does to the member's session. */
export function voiceTransition(before: VoiceSnapshot, after: VoiceSnapshot): VoiceTransition {
  const was = counting(before);
  const now = counting(after);
  if (!was && now) return 'open';
  if (was && !now) return 'close';
  return 'none';
}

export interface ReconcileInput {
  /** Members with an open session in the store for one guild. */
  openSessions: { userId: string }[];
  /** Members counting right now according to the Discord cache. */
  counting: Set<string>;
}

export interface ReconcilePlan {
  /** Open sessions whose member no longer counts: fold and delete. */
  close: string[];
  /** Counting members with no open session: open one at now. */
  open: string[];
  /** Open sessions whose member still counts: fold up to now, keep open. */
  keep: string[];
}

/** Compares the stored sessions of one guild with who counts now. */
export function reconcilePlan(input: ReconcileInput): ReconcilePlan {
  const plan: ReconcilePlan = { close: [], open: [], keep: [] };
  const seen = new Set<string>();
  for (const { userId } of input.openSessions) {
    if (seen.has(userId)) continue;
    seen.add(userId);
    if (input.counting.has(userId)) plan.keep.push(userId);
    else plan.close.push(userId);
  }
  for (const userId of input.counting) {
    if (!seen.has(userId)) plan.open.push(userId);
  }
  return plan;
}

export interface MessageFacts {
  /** The message was sent in a guild (not a DM). */
  inGuild: boolean;
  authorIsBot: boolean;
  /** Webhook id, or null/undefined for a normal user message. */
  webhookId?: string | null;
  system: boolean;
  authorId: string;
  /** bebu's own user id; its own replies never count. */
  selfId: string;
}

/** Filter of A6: one count per member message in a guild channel or thread. */
export function isCountedMessage(facts: MessageFacts): boolean {
  if (!facts.inGuild) return false;
  if (facts.authorIsBot) return false;
  if (facts.webhookId) return false;
  if (facts.system) return false;
  if (facts.authorId === '') return false;
  return facts.authorId !== facts.selfId;
}
