/**
 * Text the image commands reply with, in pt-BR: guard and fallback lines, the
 * content line and the alt text (docs/14-pago-images-plan.md sections 4.6, 5.5
 * and 6.5). Pure, so the tests assert final strings. Names and totals appear
 * here only in replies, never in logs (contract section 3).
 */
import type { BotConfig } from './config.generated.js';
import type { Achievement, DayState, RankingModel, StatsModel } from './profile.js';
import { pluralWord } from './render/format.js';
import type { Tier } from './render/tokens.js';
import { pointsLabel, type LabelSettings } from './ranking.js';
import { relativeTimestamp } from './cooldown.js';

export type ImageKind = 'stats' | 'ranking';

/** Discord counts an alt text in UTF-16 units as far as the plan knows, so the stricter count is used. */
export const ALT_LIMIT = 1024;

export const GUILD_ONLY_TEXT = 'Use este comando dentro de um servidor.';
export const UNAVAILABLE_TEXT = 'O ranking está indisponível no momento.';
export const FALLBACK_RENDER = 'Não consegui gerar a imagem agora. Segue o ranking em texto.';
export const FALLBACK_SEND = 'Não consegui enviar a imagem aqui. Segue o ranking em texto.';

/** The design system's accessible names: StreakWeek days and states, AchievementBadge kinds. */
const DAY_NAMES = ['segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado', 'domingo'] as const;
const STATE_NAMES: Record<DayState, string> = {
  paid: 'pago',
  missed: 'sem treino',
  pending: 'pendente',
};
/** The weekday name for a 0-based index from segunda; the index is always in range here. */
function dayName(index: number): string {
  return DAY_NAMES[index % 7] ?? '';
}

const KIND_NAMES: Record<Achievement['kind'], string> = {
  checkins: 'treinos na temporada',
  streak: 'dias seguidos',
  season: 'pódio da temporada',
};
const TIER_NAMES: Record<Tier, string> = {
  bronze: 'bronze',
  silver: 'prata',
  gold: 'ouro',
  pago: 'pago',
};

export type AltSettings = LabelSettings & Pick<BotConfig, 'emptyRankingText'>;

/** The guard reply's cooldown line; `untilMs` is the instant the wait ends. */
export function cooldownText(kind: ImageKind, untilMs: number): string {
  return `Você pode usar /${kind} de novo ${relativeTimestamp(untilMs)}.`;
}

/**
 * Truncates to `ALT_LIMIT` UTF-16 units, ending in `…`. A surrogate pair is never
 * split: if the last kept unit is a high surrogate, it goes too.
 */
export function clipAlt(text: string): string {
  if (text.length <= ALT_LIMIT) return text;
  // One unit is kept for the ellipsis.
  let end = ALT_LIMIT - 1;
  const last = text.charCodeAt(end - 1);
  if (last >= 0xd800 && last <= 0xdbff) end -= 1;
  return `${text.slice(0, end)}…`;
}

/** The `/stats` content line: ranked gets position and total, unranked a sentence. */
export function statsContent(
  userId: string,
  season: number,
  standing: { position: number; total: number } | undefined,
  labels: LabelSettings,
): string {
  if (standing === undefined) {
    return `<@${userId}> ainda não está no ranking da temporada ${String(season)}.`;
  }
  return `<@${userId}> · ${String(standing.position)}º no ranking da temporada ${String(season)} · ${pointsLabel(standing.total, labels)}`;
}

/**
 * The `/stats` alt text (plan 4.6). A clause with nothing to say is left out: the
 * position when unranked, the streak at zero, the achievements when none.
 */
export function statsAlt(model: StatsModel, labels: LabelSettings): string {
  const clauses = [`Cartão de ${model.name} na temporada ${String(model.season)}.`];
  if (model.position !== undefined) {
    const checkins = `${String(model.checkins)} ${pluralWord(model.checkins, 'treino', 'treinos')}`;
    clauses.push(
      `${String(model.position)}º no ranking, ${pointsLabel(model.total, labels)}, ${checkins}.`,
    );
  }
  if (model.streak > 0) {
    // The run counts check-ins; the points are those of the run's latest check-in (pago invariant 5).
    const treinos = `${String(model.streak)} ${pluralWord(model.streak, 'treino', 'treinos')}`;
    clauses.push(
      `Sequência atual: ${treinos}, ${pointsLabel(model.streakPoints, labels)} por treino.`,
    );
  }
  const week = model.week
    .map((state, index) => `${dayName(model.weekStart + index)} ${STATE_NAMES[state]}`)
    .join(', ');
  clauses.push(`Semana: ${week}.`);
  if (model.achievements.length > 0) {
    const earned = model.achievements.map(
      (achievement) =>
        `${String(achievement.value)} ${KIND_NAMES[achievement.kind]}, ${TIER_NAMES[achievement.tier]}`,
    );
    clauses.push(`Conquistas: ${earned.join('; ')}.`);
  }
  return clipAlt(clauses.join(' '));
}

/** The `/ranking` content line. `callerPosition` is set only when the caller is ranked but not drawn. */
export function rankingContent(season: number, callerPosition?: number): string {
  const head = `Ranking da temporada ${String(season)}.`;
  return callerPosition === undefined
    ? head
    : `${head} Você está em ${String(callerPosition)}º lugar.`;
}

/**
 * The `/ranking` alt text (plan 5.5): one entry per drawn row, with its points
 * and its check-ins, then the count of members not drawn.
 */
export function rankingAlt(model: RankingModel, labels: AltSettings): string {
  const head = `Ranking da temporada ${String(model.season)}.`;
  if (model.rows.length === 0) return clipAlt(`${head} ${labels.emptyRankingText}`);
  const entries = model.rows.map((row) => {
    const points = pointsLabel(row.total, labels);
    const checkins = `, ${String(row.checkins)} ${pluralWord(row.checkins, 'treino', 'treinos')}`;
    return `${String(row.position)}º ${row.name}, ${points}${checkins}.`;
  });
  if (model.more > 0) {
    const members = pluralWord(model.more, 'participante', 'participantes');
    entries.push(`… E mais ${String(model.more)} ${members}.`);
  }
  return clipAlt([head, ...entries].join(' '));
}
