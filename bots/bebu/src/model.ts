/**
 * Ranking maths and the view models the images draw (docs/17-bebu-plan.md,
 * Commands and Design Handoff). Pure: no Discord, no database, no clock.
 * Names come in as a map; a missing name is MEMBRO, the renderer uppercases it.
 */
import { MAX_ROWS } from './render/components/Leaderboard.js';
import {
  CRITERIA,
  formatCount,
  formatHours,
  formatHoursMinutes,
  formatOrdinal,
  formatPosition,
  leaderboardFooter,
  periodCaption,
  podiumSubline,
} from './render/format.js';
import { clipAlt, clipTo, DESCRIPTION_LIMIT, type EmbedData, BRAND_COLOR } from './replies.js';
import { escapeMarkdown } from './markdown.js';
import {
  STAT_ORDER,
  type ActivityTotals,
  type LeaderboardModel,
  type LeaderboardRowModel,
  type PeriodWindow,
  type PodiumPlace,
  type ProfileModel,
  type RankKey,
  type RankedMember,
} from './types.js';

/** Name used when a position has no entry in the names map. */
const FALLBACK_NAME = 'MEMBRO';

/** Orders the members for `key`, highest first; positions are 1..n. */
export function rankMembers(totals: readonly ActivityTotals[], key: RankKey): RankedMember[] {
  const others = STAT_ORDER.filter((stat) => stat !== key);
  const sorted = [...totals].sort((a, b) => {
    if (a[key] !== b[key]) return b[key] - a[key];
    for (const stat of others) {
      if (a[stat] !== b[stat]) return b[stat] - a[stat];
    }
    return a.userId < b.userId ? -1 : a.userId > b.userId ? 1 : 0;
  });
  return sorted.map((member, index) => ({ ...member, position: index + 1 }));
}

/** The user ids the leaderboard draws: the top rows, and the caller when the caller is pushed out of them. */
export function drawnUserIds(ranked: readonly RankedMember[], callerId: string): string[] {
  const ids = ranked.slice(0, MAX_ROWS).map((member) => member.userId);
  const caller = ranked.find((member) => member.userId === callerId);
  if (caller !== undefined && caller.position > MAX_ROWS) ids.push(callerId);
  return ids;
}

function nameOf(names: ReadonlyMap<string, string>, userId: string): string {
  return names.get(userId) ?? FALLBACK_NAME;
}

function rowOf(
  member: RankedMember,
  names: ReadonlyMap<string, string>,
  callerId: string,
): LeaderboardRowModel {
  return {
    position: member.position,
    name: nameOf(names, member.userId),
    voiceTotal: member.voiceTotal,
    messagesTotal: member.messagesTotal,
    voiceMonth: member.voiceMonth,
    messagesMonth: member.messagesMonth,
    you: member.userId === callerId,
  };
}

function placeOf(
  member: RankedMember | undefined,
  position: 1 | 2 | 3,
  key: RankKey,
  names: ReadonlyMap<string, string>,
): PodiumPlace | null {
  if (member === undefined) return null;
  return {
    position,
    name: nameOf(names, member.userId),
    subline: podiumSubline(key, member[key]),
  };
}

/**
 * The Leaderboard view: the podium (top three, an empty place stays null), the
 * top eight rows with the caller's row in place of the eighth when the caller
 * is outside them, and the footer.
 */
export function buildLeaderboard(
  ranked: readonly RankedMember[],
  key: RankKey,
  callerId: string,
  names: ReadonlyMap<string, string>,
  window: PeriodWindow,
): LeaderboardModel {
  const rows = ranked.slice(0, MAX_ROWS).map((member) => rowOf(member, names, callerId));
  const caller = ranked.find((member) => member.userId === callerId);
  if (caller !== undefined && caller.position > MAX_ROWS) {
    rows[MAX_ROWS - 1] = rowOf(caller, names, callerId);
  }
  return {
    podium: [
      placeOf(ranked[0], 1, key, names),
      placeOf(ranked[1], 2, key, names),
      placeOf(ranked[2], 3, key, names),
    ],
    rows,
    key,
    totalMembers: ranked.length,
    footer: leaderboardFooter(key, window.monthFrom, window.monthTo, window.today),
  };
}

/**
 * The profile card of one member, or null when they have no row or all four
 * of their numbers are zero (the caller then sends the "no activity" text).
 */
export function buildProfile(
  ranked: readonly RankedMember[],
  key: RankKey,
  userId: string,
  name: string,
  window: PeriodWindow,
): ProfileModel | null {
  const member = ranked.find((candidate) => candidate.userId === userId);
  if (member === undefined) return null;
  if (
    member.voiceTotal === 0 &&
    member.messagesTotal === 0 &&
    member.voiceMonth === 0 &&
    member.messagesMonth === 0
  ) {
    return null;
  }
  return {
    position: member.position,
    name,
    voiceTotal: member.voiceTotal,
    messagesTotal: member.messagesTotal,
    voiceMonth: member.voiceMonth,
    messagesMonth: member.messagesMonth,
    key,
    note: periodCaption(window.monthFrom, window.monthTo, window.today),
  };
}

/** The family a key ranks by: voice or messages. */
function familyIsMessages(key: RankKey): boolean {
  return key === 'messagesTotal' || key === 'messagesMonth';
}

function msgWord(n: number): string {
  return n === 1 ? 'mensagem' : 'mensagens';
}

/** "Ranking de voz", "Ranking de mensagens no último mês". */
function rankingHead(key: RankKey): string {
  const family = familyIsMessages(key) ? 'mensagens' : 'voz';
  const period = key === 'voiceMonth' || key === 'messagesMonth' ? ' no último mês' : '';
  return `Ranking de ${family}${period}`;
}

/** A row's number in the key's terms: hours and minutes for voice, counts for messages. */
function valueOf(row: LeaderboardRowModel, key: RankKey): string {
  return familyIsMessages(key) ? formatCount(row[key]) : formatHours(row[key]);
}

/**
 * The Leaderboard alt text (docs/17, Alt text): "Ranking de voz: 1º Ana 1.284h, 2º …".
 * When there are more members than the rows drawn, the list is cut and ends with an ellipsis.
 */
export function leaderboardAlt(model: LeaderboardModel): string {
  const entries = model.rows.map(
    (row) => `${formatOrdinal(row.position)} ${row.name} ${valueOf(row, model.key)}`,
  );
  const head = `${rankingHead(model.key)}:`;
  const cut = model.totalMembers !== undefined && model.totalMembers > model.rows.length;
  const body = entries.join(', ');
  return clipAlt(cut ? `${head} ${body}, …` : `${head} ${body}.`);
}

/**
 * The profile alt text (docs/17, Alt text): "Perfil de Ana: 1º lugar, 1.284h
 * 32min de voz, 18.432 mensagens; último mês 96h 10min e 1.204 mensagens."
 * The key's family comes first.
 */
export function profileAlt(model: ProfileModel): string {
  const voice = `${formatHoursMinutes(model.voiceTotal)} de voz`;
  const messages = `${formatCount(model.messagesTotal)} ${msgWord(model.messagesTotal)}`;
  const monthVoice = formatHoursMinutes(model.voiceMonth);
  const monthMessages = `${formatCount(model.messagesMonth)} ${msgWord(model.messagesMonth)}`;
  const messagesFirst = familyIsMessages(model.key);
  const total = messagesFirst ? [messages, voice] : [voice, messages];
  const month = messagesFirst ? [monthMessages, monthVoice] : [monthVoice, monthMessages];
  return clipAlt(
    `Perfil de ${model.name}: ${formatOrdinal(model.position)} lugar, ${total.join(', ')}; ` +
      `último mês ${month.join(' e ')}.`,
  );
}

/** The text fallback of the leaderboard: the same rows, one line each (embed description). */
export function leaderboardFallback(model: LeaderboardModel): EmbedData {
  const lines = model.rows.map((row) => {
    const tag = row.you ? ' **VOCÊ**' : '';
    return `\`${formatPosition(row.position)}\` ${escapeMarkdown(row.name)} · ${valueOf(row, model.key)}${tag}`;
  });
  lines.push('', model.footer);
  return {
    title: rankingHead(model.key),
    description: clipTo(lines.join('\n'), DESCRIPTION_LIMIT),
    color: BRAND_COLOR,
  };
}

/** The text fallback of the profile: the same numbers as the card, as fields. */
export function profileFallback(model: ProfileModel): EmbedData {
  const messagesFirst = familyIsMessages(model.key);
  const totals = [
    `${formatHoursMinutes(model.voiceTotal)} de voz`,
    `${formatCount(model.messagesTotal)} ${msgWord(model.messagesTotal)}`,
  ];
  const months = [
    formatHoursMinutes(model.voiceMonth),
    `${formatCount(model.messagesMonth)} ${msgWord(model.messagesMonth)}`,
  ];
  const ordered = (pair: string[]): string =>
    (messagesFirst ? [...pair].reverse() : pair).join(' · ');
  return {
    title: `Perfil de ${escapeMarkdown(model.name)}`,
    description: `${formatOrdinal(model.position)} lugar no ranking por ${CRITERIA[model.key]}.`,
    color: BRAND_COLOR,
    fields: [
      { name: 'Total', value: ordered(totals), inline: false },
      { name: 'Último mês', value: ordered(months), inline: false },
      { name: 'Período', value: model.note, inline: false },
    ],
  };
}
