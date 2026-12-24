/**
 * Botequeiros number and text formats (docs/17-bebu-plan.md, Design Handoff).
 * Pure functions; the renderer, the alt text and the text fallback share them.
 */
import type { RankKey } from '../types.js';

/** Dot for thousands, no decimals, truncated: 18432 -> "18.432". */
export function formatCount(n: number): string {
  const whole = Math.trunc(Math.max(0, n));
  return String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

/** Table duration: whole hours truncated ("1.284h"); under an hour, minutes ("45min"); zero "0min". */
export function formatHours(seconds: number): string {
  const s = Math.max(0, Math.trunc(seconds));
  if (s < 3600) return `${String(Math.floor(s / 60))}min`;
  return `${formatCount(Math.floor(s / 3600))}h`;
}

/** Card duration: "1.284h 32min", minutes always two digits ("512h 05min"); under an hour "45min". */
export function formatHoursMinutes(seconds: number): string {
  const s = Math.max(0, Math.trunc(seconds));
  if (s < 3600) return `${String(Math.floor(s / 60))}min`;
  const minutes = Math.floor((s % 3600) / 60);
  return `${formatCount(Math.floor(s / 3600))}h ${String(minutes).padStart(2, '0')}min`;
}

/** Table position: two digits up to 99 ("01"), in full from 100. */
export function formatPosition(position: number): string {
  return String(position).padStart(2, '0');
}

/** Ordinal: "1º". */
export function formatOrdinal(position: number): string {
  return `${String(position)}º`;
}

/** YYYY-MM-DD -> "dd/mm". */
export function formatDayMonth(day: string): string {
  const [, m, d] = day.split('-');
  return `${d ?? ''}/${m ?? ''}`;
}

/** pt-BR uppercase. */
export function upper(text: string): string {
  return text.toLocaleUpperCase('pt-BR');
}

export const CRITERIA: Record<RankKey, string> = {
  voiceTotal: 'tempo total de voz',
  messagesTotal: 'total de mensagens',
  voiceMonth: 'tempo de voz no último mês',
  messagesMonth: 'mensagens no último mês',
};

/** Podium subline with its unit, in the key's terms. */
export function podiumSubline(key: RankKey, value: number): string {
  switch (key) {
    case 'voiceTotal':
      return `${formatHours(value)} no canal de voz`;
    case 'messagesTotal':
      return `${formatCount(value)} ${value === 1 ? 'mensagem' : 'mensagens'}`;
    case 'voiceMonth':
      return `${formatHours(value)} de voz no último mês`;
    case 'messagesMonth':
      return `${formatCount(value)} ${value === 1 ? 'mensagem' : 'mensagens'} no último mês`;
  }
}

/**
 * "Último mês = 18/11 a 17/12 · Atualizado em 18/12". While the guild has been counted for less
 * than the whole window, `since` is its first day and the caption is "Contando desde 24/12 · …".
 */
export function periodCaption(
  monthFrom: string,
  monthTo: string,
  today: string,
  since: string | null = null,
): string {
  const period =
    since === null
      ? `Último mês = ${formatDayMonth(monthFrom)} a ${formatDayMonth(monthTo)}`
      : `Contando desde ${formatDayMonth(since)}`;
  return `${period} · Atualizado em ${formatDayMonth(today)}`;
}

/** "Ranking por tempo total de voz · Último mês = … · Atualizado em …". */
export function leaderboardFooter(
  key: RankKey,
  monthFrom: string,
  monthTo: string,
  today: string,
  since: string | null = null,
): string {
  return `Ranking por ${CRITERIA[key]} · ${periodCaption(monthFrom, monthTo, today, since)}`;
}
