import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  buildRankingEmbed,
  buildReplyContent,
  dayKey,
  MAX_RANKING_LINES,
  rank,
} from '../src/ranking.js';

describe('dayKey', () => {
  it('uses the calendar day of the given timezone, not UTC', () => {
    // 02:30 UTC on the 9th is still 23:30 on the 8th in São Paulo.
    const instant = new Date('2026-12-09T02:30:00Z');
    expect(dayKey(instant, 'America/Sao_Paulo')).toBe('2026-12-08');
    expect(dayKey(instant, 'UTC')).toBe('2026-12-09');
  });

  it('yields YYYY-MM-DD for every timezone the manifest offers', () => {
    const manifest = JSON.parse(
      readFileSync(new URL('../bot.manifest.json', import.meta.url), 'utf8'),
    ) as { configSchema: { properties: { timezone: { enum: string[] } } } };
    const zones = manifest.configSchema.properties.timezone.enum;
    expect(zones.length).toBeGreaterThan(0);
    for (const zone of zones) {
      expect(dayKey(new Date('2026-12-08T12:00:00Z'), zone)).toBe('2026-12-08');
    }
  });

  it('rolls over at local midnight', () => {
    expect(dayKey(new Date('2026-12-09T02:59:59Z'), 'America/Sao_Paulo')).toBe('2026-12-08');
    expect(dayKey(new Date('2026-12-09T03:00:00Z'), 'America/Sao_Paulo')).toBe('2026-12-09');
  });
});

describe('rank', () => {
  it('gives members with the same total the same position', () => {
    const ranked = rank([
      { userId: 'a', total: 5 },
      { userId: 'b', total: 5 },
      { userId: 'c', total: 3 },
      { userId: 'd', total: 1 },
    ]);
    expect(ranked.map((row) => row.position)).toEqual([1, 1, 3, 4]);
  });
});

describe('buildRankingEmbed', () => {
  it('says so when nobody has checked in', () => {
    expect(buildRankingEmbed([]).description).toBe('Ninguém pagou o treino ainda.');
  });

  it('lists members with medals, mentions and totals', () => {
    const embed = buildRankingEmbed([
      { userId: '111', total: 12 },
      { userId: '222', total: 7 },
      { userId: '333', total: 2 },
      { userId: '444', total: 1 },
    ]);
    expect(embed.description.split('\n')).toEqual([
      '🥇 <@111> — **12 treinos**',
      '🥈 <@222> — **7 treinos**',
      '🥉 <@333> — **2 treinos**',
      '**4.** <@444> — **1 treino**',
    ]);
  });

  it('cuts a long ranking and says how many are hidden', () => {
    const rows = Array.from({ length: MAX_RANKING_LINES + 3 }, (_, index) => ({
      userId: String(index),
      total: 100 - index,
    }));
    const lines = buildRankingEmbed(rows).description.split('\n');
    expect(lines).toHaveLength(MAX_RANKING_LINES + 1);
    expect(lines.at(-1)).toBe('… e mais 3 participantes');
  });
});

describe('buildReplyContent', () => {
  it('confirms a counted check-in with the new total', () => {
    expect(buildReplyContent('111', true, 4)).toBe(
      '✅ Treino pago, <@111>! Você agora tem **4 treinos** no ranking.',
    );
  });

  it('tells a repeat caller the attempt does not count', () => {
    expect(buildReplyContent('111', false, 4)).toBe(
      '⚠️ <@111>, você já usou `/pago` hoje. Esta tentativa não conta pontos para o ranking.',
    );
  });
});
