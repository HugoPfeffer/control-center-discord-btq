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
  /** Muted or deafened, by the member or by a moderator (D-61). */
  muted: boolean;
}

/** The four mute flags of a Discord voice state. Null or missing means Discord did not say. */
export interface MuteFlags {
  selfMute?: boolean | null;
  selfDeaf?: boolean | null;
  serverMute?: boolean | null;
  serverDeaf?: boolean | null;
}

/**
 * Whether a voice state is muted: any of the four flags, whoever set it. Camera and screen share
 * make no exception, and a stage listener (`suppress`) is not muted (D-61). Unknown is not muted.
 */
export function isMuted(flags: MuteFlags): boolean {
  return (
    flags.selfMute === true ||
    flags.selfDeaf === true ||
    flags.serverMute === true ||
    flags.serverDeaf === true
  );
}

/** Where a member's time goes: nowhere, to the voice ranking, or to the muted time. */
export type VoiceClass = 'none' | 'active' | 'muted';

/**
 * A member's time counts when they are in a channel that is not the AFK channel and they are not a
 * bot. Muted time is kept apart from the rest (D-61). Being alone does not matter (A5).
 */
export function classify(state: VoiceSnapshot): VoiceClass {
  if (state.isBot) return 'none';
  if (state.channelId === null || state.channelId === '') return 'none';
  if (state.channelId === state.afkChannelId) return 'none';
  return state.muted ? 'muted' : 'active';
}

/** Whether a voice state change moves the member's time somewhere else; a move between channels does not. */
export function classChanged(before: VoiceSnapshot, after: VoiceSnapshot): boolean {
  return classify(before) !== classify(after);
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
