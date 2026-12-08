/** What one /pago does, without Discord: record the attempt, then describe the ranking. */
import {
  buildRankingEmbed,
  buildReplyContent,
  dayKey,
  type RankingEmbed,
  type RankingRow,
} from './ranking.js';
import type { CheckinStore } from './store.js';

export interface PagoRequest {
  store: CheckinStore;
  guildId: string;
  userId: string;
  now: Date;
  timeZone: string;
}

export interface PagoResult {
  /** False when the member had already checked in today. */
  counted: boolean;
  day: string;
  content: string;
  embed: RankingEmbed;
}

export async function runPago(request: PagoRequest): Promise<PagoResult> {
  const { store, guildId, userId } = request;
  const day = dayKey(request.now, request.timeZone);
  const counted = await store.recordCheckin(guildId, userId, day);
  const rows: RankingRow[] = await store.loadRanking(guildId);
  const total = rows.find((row) => row.userId === userId)?.total ?? 0;
  return {
    counted,
    day,
    content: buildReplyContent(userId, counted, total),
    embed: buildRankingEmbed(rows),
  };
}
