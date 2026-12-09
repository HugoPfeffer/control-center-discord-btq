/** What one /pago does, without Discord: record the attempt, then describe the ranking. */
import type { BotConfig } from './config.generated.js';
import {
  buildRanking,
  buildRankingEmbed,
  buildReplyContent,
  dayKey,
  type RankingEmbed,
} from './ranking.js';
import type { CheckinStore } from './store.js';

export interface PagoRequest {
  store: CheckinStore;
  guildId: string;
  userId: string;
  /** When the member sent the command. */
  now: Date;
  /** The guild's effective configuration, read for this interaction. */
  settings: BotConfig;
}

export interface PagoResult {
  /** False when the member had already checked in today. */
  counted: boolean;
  day: string;
  season: number;
  content: string;
  embed: RankingEmbed;
}

export async function runPago(request: PagoRequest): Promise<PagoResult> {
  const { store, guildId, userId, settings } = request;
  const { season } = settings;
  const day = dayKey(request.now, settings.timezone, settings.dayStartHour);
  const counted = await store.recordCheckin(
    guildId,
    season,
    userId,
    day,
    settings.pointsPerCheckin,
  );
  const rows = buildRanking(await store.loadTotals(guildId, season), settings.adjustments, season);
  const total = rows.find((row) => row.userId === userId)?.total ?? 0;
  return {
    counted,
    day,
    season,
    content: buildReplyContent({ userId, counted, total, season }, settings),
    embed: buildRankingEmbed(rows, season, settings, request.now),
  };
}
