/**
 * Ranking maths and the view models the images draw (docs/17-bebu-plan.md,
 * Commands and Design Handoff). Pure: no Discord, no database, no clock.
 * Names come in as a map; a missing name is MEMBRO, the renderer uppercases it.
 */
import { MAX_MUTED_ROWS, MAX_ROWS } from './render/components/Leaderboard.js';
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
import {
  clipAlt,
  clipTo,
  DESCRIPTION_LIMIT,
  FIELD_LIMIT,
  type EmbedData,
  BRAND_COLOR,
} from './replies.js';
import { escapeMarkdown } from './markdown.js';
import {
  STAT_ORDER,
  type ActivityTotals,
  type LeaderboardModel,
  type LeaderboardRowModel,
  type MutedRowModel,
  type PeriodWindow,
  type PodiumPlace,
  type ProfileModel,
  type RankKey,
  type RankedMember,
} from './types.js';

/** Name used when a position has no entry in the names map. */
const FALLBACK_NAME = 'MEMBRO';

/** Muted time under a minute reads "0min", so it is not worth a line. */
const MUTED_MIN_SECONDS = 60;

/** Whether any ranked number is above zero. Muted time alone does not put a member in the ranking (D-61). */
function isRanked(member: ActivityTotals): boolean {
  return STAT_ORDER.some((stat) => member[stat] > 0);
}

/**
 * Orders the members for `key`, highest first; positions are 1..n. Members with nothing but muted
 * time are left out.
 */
export function rankMembers(totals: readonly ActivityTotals[], key: RankKey): RankedMember[] {
  const others = STAT_ORDER.filter((stat) => stat !== key);
  const sorted = totals.filter(isRanked).sort((a, b) => {
    if (a[key] !== b[key]) return b[key] - a[key];
    for (const stat of others) {
      if (a[stat] !== b[stat]) return b[stat] - a[stat];
    }
    return a.userId < b.userId ? -1 : a.userId > b.userId ? 1 : 0;
  });
  return sorted.map((member, index) => ({ ...member, position: index + 1 }));
}

/** The members of "Tempo mutado": the most muted time first, a minute at least, at most five. */
export function mutedMembers(totals: readonly ActivityTotals[]): ActivityTotals[] {
  return totals
    .filter((member) => member.mutedTotal >= MUTED_MIN_SECONDS)
    .sort(
      (a, b) =>
        b.mutedTotal - a.mutedTotal ||
        b.mutedMonth - a.mutedMonth ||
        (a.userId < b.userId ? -1 : a.userId > b.userId ? 1 : 0),
    )
    .slice(0, MAX_MUTED_ROWS);
}

/**
 * The user ids the leaderboard draws, each once: the top rows, the caller when they are pushed out
 * of them, then the muted list. The ranking comes first, so a slow Discord costs the muted names.
 */
export function drawnUserIds(
  totals: readonly ActivityTotals[],
  key: RankKey,
  callerId: string,
): string[] {
  const ranked = rankMembers(totals, key);
  const ids = new Set(ranked.slice(0, MAX_ROWS).map((member) => member.userId));
  if (ranked.some((member) => member.userId === callerId)) ids.add(callerId);
  for (const member of mutedMembers(totals)) ids.add(member.userId);
  return [...ids];
}

/** The guild's first counted day while it is inside the month window, else null: the window is whole. */
function countingSince(totals: readonly ActivityTotals[], window: PeriodWindow): string | null {
  let first: string | null = null;
  for (const { firstDay } of totals) if (first === null || firstDay < first) first = firstDay;
  return first !== null && first > window.monthFrom ? first : null;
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
 * is outside them, the muted list and the footer.
 */
export function buildLeaderboard(
  totals: readonly ActivityTotals[],
  key: RankKey,
  callerId: string,
  names: ReadonlyMap<string, string>,
  window: PeriodWindow,
): LeaderboardModel {
  const ranked = rankMembers(totals, key);
  const since = countingSince(totals, window);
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
    muted: mutedMembers(totals).map((member, index): MutedRowModel => ({
      position: index + 1,
      name: nameOf(names, member.userId),
      mutedTotal: member.mutedTotal,
      mutedMonth: member.mutedMonth,
      you: member.userId === callerId,
    })),
    key,
    totalMembers: ranked.length,
    // With nobody in the ranking there is no criterion to name.
    footer:
      ranked.length === 0
        ? periodCaption(window.monthFrom, window.monthTo, window.today, since)
        : leaderboardFooter(key, window.monthFrom, window.monthTo, window.today, since),
  };
}

/**
 * The profile card of one member, or null when they have no row, or neither a ranked number nor a
 * minute of muted time (the caller then sends the "no activity" text). A member with only muted
 * time has a card without a position.
 */
export function buildProfile(
  totals: readonly ActivityTotals[],
  key: RankKey,
  userId: string,
  name: string,
  window: PeriodWindow,
): ProfileModel | null {
  const member = totals.find((candidate) => candidate.userId === userId);
  if (member === undefined) return null;
  const ranked = rankMembers(totals, key).find((candidate) => candidate.userId === userId);
  if (ranked === undefined && member.mutedTotal < MUTED_MIN_SECONDS) return null;
  return {
    position: ranked?.position ?? null,
    name,
    voiceTotal: member.voiceTotal,
    messagesTotal: member.messagesTotal,
    voiceMonth: member.voiceMonth,
    messagesMonth: member.messagesMonth,
    mutedTotal: member.mutedTotal,
    mutedMonth: member.mutedMonth,
    key,
    note: periodCaption(
      window.monthFrom,
      window.monthTo,
      window.today,
      countingSince(totals, window),
    ),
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
 * The muted list, when there is one, is a sentence of its own after it.
 */
export function leaderboardAlt(model: LeaderboardModel): string {
  const entries = model.rows.map(
    (row) => `${formatOrdinal(row.position)} ${row.name} ${valueOf(row, model.key)}`,
  );
  const head = `${rankingHead(model.key)}:`;
  const cut = model.totalMembers !== undefined && model.totalMembers > model.rows.length;
  const body = entries.length === 0 ? 'ninguém ainda' : entries.join(', ');
  const ranking = cut ? `${head} ${body}, …` : `${head} ${body}.`;
  if (model.muted.length === 0) return clipAlt(ranking);
  const muted = model.muted.map(
    (row) => `${formatOrdinal(row.position)} ${row.name} ${formatHours(row.mutedTotal)}`,
  );
  return clipAlt(`${ranking} Tempo mutado: ${muted.join(', ')}.`);
}

/**
 * The profile alt text (docs/17, Alt text): "Perfil de Ana: 1º lugar, 1.284h
 * 32min de voz, 18.432 mensagens; último mês 96h 10min e 1.204 mensagens."
 * The key's family comes first, and muted time, when there is any, comes last.
 */
export function profileAlt(model: ProfileModel): string {
  const voice = `${formatHoursMinutes(model.voiceTotal)} de voz`;
  const messages = `${formatCount(model.messagesTotal)} ${msgWord(model.messagesTotal)}`;
  const monthVoice = formatHoursMinutes(model.voiceMonth);
  const monthMessages = `${formatCount(model.messagesMonth)} ${msgWord(model.messagesMonth)}`;
  const messagesFirst = familyIsMessages(model.key);
  const total = messagesFirst ? [messages, voice] : [voice, messages];
  const month = messagesFirst ? [monthMessages, monthVoice] : [monthVoice, monthMessages];
  const place =
    model.position === null ? 'fora do ranking' : `${formatOrdinal(model.position)} lugar`;
  const muted =
    model.mutedTotal < MUTED_MIN_SECONDS
      ? ''
      : ` Tempo mutado: ${formatHoursMinutes(model.mutedTotal)}, ${formatHoursMinutes(model.mutedMonth)} no último mês.`;
  return clipAlt(
    `Perfil de ${model.name}: ${place}, ${total.join(', ')}; último mês ${month.join(' e ')}.${muted}`,
  );
}

/** The text fallback of the leaderboard: the same rows, one line each, and the muted list as a field. */
export function leaderboardFallback(model: LeaderboardModel): EmbedData {
  const lines = model.rows.map((row) => {
    const tag = row.you ? ' **VOCÊ**' : '';
    return `\`${formatPosition(row.position)}\` ${escapeMarkdown(row.name)} · ${valueOf(row, model.key)}${tag}`;
  });
  if (lines.length === 0) lines.push('Ninguém no ranking ainda.');
  lines.push('', model.footer);
  const embed: EmbedData = {
    title: rankingHead(model.key),
    description: clipTo(lines.join('\n'), DESCRIPTION_LIMIT),
    color: BRAND_COLOR,
  };
  if (model.muted.length > 0) {
    const muted = model.muted.map((row) => {
      const tag = row.you ? ' **VOCÊ**' : '';
      return `\`${formatPosition(row.position)}\` ${escapeMarkdown(row.name)} · ${formatHours(row.mutedTotal)} · ${formatHours(row.mutedMonth)} no último mês${tag}`;
    });
    embed.fields = [
      { name: 'Tempo mutado', value: clipTo(muted.join('\n'), FIELD_LIMIT), inline: false },
    ];
  }
  return embed;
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
    description:
      model.position === null
        ? `Fora do ranking por ${CRITERIA[model.key]}.`
        : `${formatOrdinal(model.position)} lugar no ranking por ${CRITERIA[model.key]}.`,
    color: BRAND_COLOR,
    fields: [
      { name: 'Total', value: ordered(totals), inline: false },
      { name: 'Último mês', value: ordered(months), inline: false },
      {
        name: 'Tempo mutado',
        value: `${formatHoursMinutes(model.mutedTotal)} · ${formatHoursMinutes(model.mutedMonth)} no último mês`,
        inline: false,
      },
      { name: 'Período', value: model.note, inline: false },
    ],
  };
}
