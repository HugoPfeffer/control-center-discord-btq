/**
 * Shared shapes between bebu's modules (docs/17-bebu-plan.md). The tracker and
 * store produce ActivityTotals; model.ts turns them into the view models the
 * renderer draws. Durations are whole seconds, counts are whole messages.
 */
import type { BotConfig } from './config.generated.js';

export type RankKey = BotConfig['rankBy'];
export type TimeZone = BotConfig['timezone'];

/** Fixed order of the four numbers everywhere (Botequeiros). */
export const STAT_ORDER: readonly RankKey[] = [
  'voiceTotal',
  'messagesTotal',
  'voiceMonth',
  'messagesMonth',
];

/** One member's four numbers in one guild. */
export interface ActivityTotals {
  userId: string;
  voiceTotal: number;
  messagesTotal: number;
  voiceMonth: number;
  messagesMonth: number;
}

/** Days as YYYY-MM-DD in the guild's timezone. The month window is inclusive. */
export interface PeriodWindow {
  today: string;
  monthFrom: string;
  monthTo: string;
}

/** What the image commands read. Implemented by the Postgres store and the memory store. */
export interface ActivityReader {
  loadGuildActivity(guildId: string, window: PeriodWindow): Promise<ActivityTotals[]>;
}

/** A member placed in the ranking. position starts at 1. */
export interface RankedMember extends ActivityTotals {
  position: number;
}

/** A filled podium place. Names are raw display names; the renderer uppercases and filters them. */
export interface PodiumPlace {
  position: 1 | 2 | 3;
  name: string;
  /** With its unit, e.g. "1.284h no canal de voz". */
  subline: string;
}

export interface LeaderboardRowModel {
  position: number;
  name: string;
  voiceTotal: number;
  messagesTotal: number;
  voiceMonth: number;
  messagesMonth: number;
  you: boolean;
}

export interface LeaderboardModel {
  /** Index 0 is 1st place, 1 is 2nd, 2 is 3rd; null leaves the slot empty. */
  podium: [PodiumPlace | null, PodiumPlace | null, PodiumPlace | null];
  /** At most 8, in position order; the caller's row may replace the 8th. */
  rows: LeaderboardRowModel[];
  key: RankKey;
  /** Members in the ranking, drawn or not. When it exceeds the rows drawn, the alt text is cut. */
  totalMembers?: number;
  /** "Ranking por … · Último mês = dd/mm a dd/mm · Atualizado em dd/mm". */
  footer: string;
}

export interface ProfileModel {
  position: number;
  name: string;
  voiceTotal: number;
  messagesTotal: number;
  voiceMonth: number;
  messagesMonth: number;
  key: RankKey;
  /** "Último mês = dd/mm a dd/mm · Atualizado em dd/mm". */
  note: string;
}

/** How a Fechando Bar run ended. Stored in fechando_bar_runs.last_outcome and in the run's log line. */
export type FechandoOutcome =
  | 'played'
  | 'stopped_empty_channel'
  | 'stopped_cap'
  | 'stopped_shutdown'
  | 'failed_voice'
  | 'failed_clip_missing'
  | 'skipped_busy'
  | 'skipped_no_watched_configured'
  | 'skipped_bot_in_voice'
  | 'skipped_no_watched_in_voice'
  | 'skipped_no_audio';

/** The last Fechando Bar state of one guild, as the store keeps it. Dates are YYYY-MM-DD. */
export interface FechandoRun {
  lastScheduledDate: string | null;
  lastRunAt: Date | null;
  lastOutcome: FechandoOutcome | null;
  lastClip: string | null;
}
