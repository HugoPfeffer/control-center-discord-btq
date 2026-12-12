/** What one /pago does, without Discord: price and record the attempt, then build the reply. */
import type { BotConfig } from './config.generated.js';
import { buildPagoEmbed, type PagoApiEmbed } from './pago-embed.js';
import { careerStats, memberTotals, priceCheckin, rulesFrom } from './points.js';
import { newAchievements } from './profile.js';
import { buildPrivateContent, buildReplyContent, dayKey } from './ranking.js';
import { badgeName } from './replies.js';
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

/** The private reply to a repeated /pago. Fixed text, not configurable (D-53). */
export const REPEAT_TEXT = 'Você já pagou o treino hoje. Só um /pago por dia conta.';

export type PagoResult =
  | {
      counted: true;
      day: string;
      season: number;
      /** The fixed lines above the embed: points, streak, next step, badges. */
      content: string;
      /** The private follow-up (the streak penalty); '' when there is nothing to say. */
      privateContent: string;
      embed: PagoApiEmbed;
    }
  | { counted: false; day: string; season: number; content: string };

export async function runPago(request: PagoRequest): Promise<PagoResult> {
  const { store, guildId, userId, settings } = request;
  const { season } = settings;
  const day = dayKey(request.now, settings.timezone, settings.dayStartHour);
  const pausedDays = new Set(settings.pausedDays);
  // The member's own entries for this season, as the fold reads them.
  const adjustments = settings.adjustments
    .filter((entry) => entry.userId === userId && entry.season === season)
    .map((entry) => ({
      points: entry.points,
      ...(entry.day === undefined ? {} : { day: entry.day }),
    }));

  // Priced from the member's rows before this attempt. Two racing calls read the
  // same rows and price alike; the insert alone decides which one counts.
  // The career days (D-52) are read here too, before the insert, so the badges
  // can be compared before and after this check-in. Every season counts.
  const [priorRows, career] = await Promise.all([
    store.loadMemberRows(guildId, season, userId),
    store.loadCareerDays(guildId, userId),
  ]);
  const pricing = priceCheckin(priorRows, day, rulesFrom(settings), pausedDays, adjustments);
  const counted = await store.recordCheckin(guildId, season, userId, day, pricing);

  if (!counted) return { counted: false, day, season, content: REPEAT_TEXT };

  // Only a counted check-in can reach a tier. Both sides are evaluated on today,
  // so today's row is a check-in on both; the day is only added to `after`, and a
  // day already in the career (from an earlier season) adds nothing.
  const achievements = newAchievements(
    careerStats(career, day, pausedDays),
    careerStats([...career, { day, restMask: pricing.restMask }], day, pausedDays),
  ).map((achievement) => badgeName(achievement));

  const members = memberTotals({
    rows: await store.loadSeasonRows(guildId, season),
    adjustments: settings.adjustments,
    season,
    today: day,
    pausedDays,
  });
  const total = members.find((member) => member.userId === userId)?.total ?? 0;

  return {
    counted: true,
    day,
    season,
    content: buildReplyContent(
      {
        total,
        gained: pricing.points,
        streak: pricing.streak,
        multiplier: pricing.multiplier,
        next: pricing.next,
        achievements,
      },
      settings,
    ),
    privateContent: buildPrivateContent({ lost: pricing.lost, streakLost: pricing.streakLost }),
    embed: buildPagoEmbed(settings.pagoEmbed, request.now),
  };
}
