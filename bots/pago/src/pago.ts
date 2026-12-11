/** What one /pago does, without Discord: price and record the attempt, then describe the ranking. */
import type { BotConfig } from './config.generated.js';
import { careerStats, foldSeason, memberTotals, priceCheckin, rulesFrom } from './points.js';
import { newAchievements } from './profile.js';
import {
  buildPrivateContent,
  buildRanking,
  buildRankingEmbed,
  buildReplyContent,
  dayKey,
  type RankingEmbed,
} from './ranking.js';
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

export interface PagoResult {
  /** False when the member had already checked in today. */
  counted: boolean;
  day: string;
  season: number;
  /** The public reply's text, above the embed. */
  content: string;
  /** The ephemeral follow-up; '' when there is nothing to say. */
  privateContent: string;
  embed: RankingEmbed;
}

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

  // Only a counted check-in can reach a tier. Both sides are evaluated on today,
  // so today's row is a check-in on both; the day is only added to `after`, and a
  // day already in the career (from an earlier season) adds nothing.
  const achievements = counted
    ? newAchievements(
        careerStats(career, day, pausedDays),
        careerStats([...career, { day, restMask: pricing.restMask }], day, pausedDays),
      ).map((achievement) => badgeName(achievement))
    : [];

  const seasonRows = await store.loadSeasonRows(guildId, season);
  const members = memberTotals({
    rows: seasonRows,
    adjustments: settings.adjustments,
    season,
    today: day,
    pausedDays,
  });
  const total = members.find((member) => member.userId === userId)?.total ?? 0;

  // A repeat describes today's stored check-in, not the attempt that did not count.
  let gained = pricing.points;
  let multiplier = pricing.multiplier;
  let streak = pricing.streak;
  if (!counted) {
    const memberRows = seasonRows.filter((row) => row.userId === userId);
    const stored = memberRows.find((row) => row.day === day);
    if (stored !== undefined) {
      gained = stored.points;
      multiplier = stored.multiplier;
    }
    streak = foldSeason({ rows: memberRows, adjustments: [], today: day, pausedDays }).streak;
  }

  return {
    counted,
    day,
    season,
    content: buildReplyContent(
      {
        userId,
        counted,
        total,
        season,
        gained,
        streak,
        multiplier,
        week: pricing.week,
        next: pricing.next,
        achievements,
      },
      settings,
    ),
    privateContent: buildPrivateContent(
      {
        userId,
        counted,
        total,
        season,
        lost: pricing.lost,
        streakLost: pricing.streakLost,
        folgasSinceLastCheckin: pricing.folgasSinceLastCheckin,
      },
      settings,
    ),
    embed: buildRankingEmbed(buildRanking(members), season, settings, request.now),
  };
}
