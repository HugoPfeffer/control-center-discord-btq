/**
 * Pure logic behind /pago: which calendar day an instant falls on, how totals
 * become ranking positions, and the Portuguese text shown to members. Kept
 * apart from Discord and Postgres so it has unit tests without either.
 */

/** One member's total as the store returns it, already ordered best first. */
export interface RankingRow {
  userId: string;
  total: number;
}

export interface RankedRow extends RankingRow {
  /** 1-based. Members with the same total share a position (1, 1, 3). */
  position: number;
}

export interface RankingEmbed {
  title: string;
  description: string;
  footer: string;
}

/** Lines shown before the embed says "and N more". Keeps the description far below Discord's 4096 characters. */
export const MAX_RANKING_LINES = 25;

const MEDALS = ['🥇', '🥈', '🥉'];

/** The calendar day of `now` in `timeZone`, as `YYYY-MM-DD`. */
export function dayKey(now: Date, timeZone: string): string {
  // en-CA formats dates as YYYY-MM-DD.
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

/** Assigns positions to rows that are already ordered by total, descending. */
export function rank(rows: readonly RankingRow[]): RankedRow[] {
  const ranked: RankedRow[] = [];
  for (const [index, row] of rows.entries()) {
    const previous = ranked[index - 1];
    const position = previous?.total === row.total ? previous.position : index + 1;
    ranked.push({ ...row, position });
  }
  return ranked;
}

function countLabel(total: number): string {
  return total === 1 ? '1 treino' : `${String(total)} treinos`;
}

function positionLabel(position: number): string {
  return MEDALS[position - 1] ?? `**${String(position)}.**`;
}

export function buildRankingEmbed(rows: readonly RankingRow[]): RankingEmbed {
  const title = '🏆 Ranking de treinos';
  const footer = 'Só um /pago por dia conta para o ranking.';
  if (rows.length === 0) {
    return { title, description: 'Ninguém pagou o treino ainda.', footer };
  }
  const lines = rank(rows)
    .slice(0, MAX_RANKING_LINES)
    .map((row) => `${positionLabel(row.position)} <@${row.userId}> — **${countLabel(row.total)}**`);
  const hidden = rows.length - lines.length;
  if (hidden > 0) {
    lines.push(
      hidden === 1 ? '… e mais 1 participante' : `… e mais ${String(hidden)} participantes`,
    );
  }
  return { title, description: lines.join('\n'), footer };
}

/** The message above the embed. `total` is the caller's total after this attempt. */
export function buildReplyContent(userId: string, counted: boolean, total: number): string {
  if (counted) {
    return `✅ Treino pago, <@${userId}>! Você agora tem **${countLabel(total)}** no ranking.`;
  }
  return `⚠️ <@${userId}>, você já usou \`/pago\` hoje. Esta tentativa não conta pontos para o ranking.`;
}
