import { describe, expect, it } from 'vitest';
import {
  buildRanking,
  buildRankingEmbed,
  buildReplyContent,
  dayKey,
  embedColorValue,
  fillTemplate,
  MAX_RANKING_LINES,
  pointsLabel,
  rank,
} from '../src/ranking.js';
import { manifestConfig } from './helpers.js';

const config = await manifestConfig();
const DEFAULTS = config.defaults();

describe('dayKey', () => {
  it('uses the calendar day of the given timezone, not UTC', () => {
    // 02:30 UTC on the 9th is still 23:30 on the 8th in São Paulo.
    const instant = new Date('2026-12-09T02:30:00Z');
    expect(dayKey(instant, 'America/Sao_Paulo')).toBe('2026-12-08');
    expect(dayKey(instant, 'UTC')).toBe('2026-12-09');
  });

  it('yields YYYY-MM-DD for every timezone the manifest offers', () => {
    const zones = config.schema.properties['timezone']?.enum as string[];
    expect(zones.length).toBeGreaterThan(0);
    for (const zone of zones) {
      expect(dayKey(new Date('2026-12-08T12:00:00Z'), zone)).toBe('2026-12-08');
    }
  });

  it('rolls over at local midnight by default', () => {
    expect(dayKey(new Date('2026-12-09T02:59:59Z'), 'America/Sao_Paulo')).toBe('2026-12-08');
    expect(dayKey(new Date('2026-12-09T03:00:00Z'), 'America/Sao_Paulo')).toBe('2026-12-09');
  });

  it('rolls over at the configured hour instead', () => {
    // 06:59:59 UTC is 03:59:59 in São Paulo: still the 8th when the day starts at 4.
    expect(dayKey(new Date('2026-12-09T06:59:59Z'), 'America/Sao_Paulo', 4)).toBe('2026-12-08');
    expect(dayKey(new Date('2026-12-09T07:00:00Z'), 'America/Sao_Paulo', 4)).toBe('2026-12-09');
    // The evening before is untouched.
    expect(dayKey(new Date('2026-12-09T01:00:00Z'), 'America/Sao_Paulo', 4)).toBe('2026-12-08');
  });

  it('steps back across a month or a year when the early hours belong to the day before', () => {
    // 01:00 on the 1st of March in São Paulo.
    expect(dayKey(new Date('2026-03-01T04:00:00Z'), 'America/Sao_Paulo', 4)).toBe('2026-02-28');
    // 01:00 on the 1st of March of a leap year, and on New Year's Day.
    expect(dayKey(new Date('2028-03-01T04:00:00Z'), 'America/Sao_Paulo', 4)).toBe('2028-02-29');
    expect(dayKey(new Date('2027-01-01T04:00:00Z'), 'America/Sao_Paulo', 4)).toBe('2026-12-31');
  });

  it('accepts the latest hour the manifest allows', () => {
    // 22:59 and 23:00 on the 8th in São Paulo, with the day starting at 23.
    expect(dayKey(new Date('2026-12-09T01:59:00Z'), 'America/Sao_Paulo', 23)).toBe('2026-12-07');
    expect(dayKey(new Date('2026-12-09T02:00:00Z'), 'America/Sao_Paulo', 23)).toBe('2026-12-08');
  });

  it('follows the local clock through a daylight saving change', () => {
    // Lisbon moves from UTC+0 to UTC+1 at 01:00 UTC on 2026-03-29.
    expect(dayKey(new Date('2026-03-29T02:59:00Z'), 'Europe/Lisbon', 4)).toBe('2026-03-28');
    expect(dayKey(new Date('2026-03-29T03:00:00Z'), 'Europe/Lisbon', 4)).toBe('2026-03-29');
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

describe('buildRanking', () => {
  const at = (second: number) => new Date(Date.UTC(2026, 11, 1, 0, 0, second));
  const entry = (userId: string, points: number, season = 1) => ({
    userId,
    points,
    season,
    reason: '',
  });

  it('orders by total and breaks a tie by who checked in last, earliest first', () => {
    const totals = [
      { userId: 'late', total: 2, lastAt: at(9) },
      { userId: 'top', total: 3, lastAt: at(5) },
      { userId: 'early', total: 2, lastAt: at(1) },
    ];
    expect(buildRanking(totals, [], 1)).toEqual([
      { userId: 'top', total: 3 },
      { userId: 'early', total: 2 },
      { userId: 'late', total: 2 },
    ]);
  });

  it('adds every adjustment of the season to the member it names', () => {
    const totals = [
      { userId: 'a', total: 2, lastAt: at(1) },
      { userId: 'b', total: 2, lastAt: at(2) },
    ];
    const adjustments = [entry('b', 3), entry('b', -1), entry('a', -2), entry('a', 50, 2)];
    expect(buildRanking(totals, adjustments, 1)).toEqual([
      { userId: 'b', total: 4 },
      // Checked in, so still a participant at zero.
      { userId: 'a', total: 0 },
    ]);
  });

  it('lists a member who only has adjustments, after those who checked in on a tie', () => {
    const totals = [{ userId: 'z-checked-in', total: 2, lastAt: at(1) }];
    const adjustments = [entry('b-bonus', 2), entry('a-bonus', 2), entry('ahead', 5)];
    expect(buildRanking(totals, adjustments, 1).map((row) => row.userId)).toEqual([
      'ahead',
      'z-checked-in',
      'a-bonus',
      'b-bonus',
    ]);
  });

  it('leaves out a member with no check-in whose adjustments cancel out', () => {
    expect(buildRanking([], [entry('mistake', 4), entry('mistake', -4)], 1)).toEqual([]);
  });

  it('ignores adjustments of other seasons', () => {
    expect(buildRanking([], [entry('a', 4, 1), entry('b', 4, 3)], 2)).toEqual([]);
  });

  it('can go below zero', () => {
    const totals = [{ userId: 'a', total: 1, lastAt: at(1) }];
    expect(buildRanking(totals, [entry('a', -3)], 1)).toEqual([{ userId: 'a', total: -2 }]);
  });
});

describe('pointsLabel', () => {
  it('picks the singular for one, either sign, and the plural otherwise', () => {
    expect(pointsLabel(1, DEFAULTS)).toBe('1 treino');
    expect(pointsLabel(-1, DEFAULTS)).toBe('-1 treino');
    expect(pointsLabel(0, DEFAULTS)).toBe('0 treinos');
    expect(pointsLabel(12, DEFAULTS)).toBe('12 treinos');
  });
});

describe('fillTemplate', () => {
  it('replaces known placeholders and leaves everything else as written', () => {
    expect(fillTemplate('{user} tem {total} {unknown} {', { user: 'A', total: '3' })).toBe(
      'A tem 3 {unknown} {',
    );
  });

  it('does not mistake names every object inherits for placeholders', () => {
    const template = '{constructor} {toString} {valueOf} {__proto__} {hasOwnProperty}';
    expect(fillTemplate(template, { user: 'A' })).toBe(template);
  });

  it('does not expand a placeholder that arrives inside a value', () => {
    expect(fillTemplate('{user}', { user: '{total}', total: '3' })).toBe('{total}');
  });
});

describe('embedColorValue', () => {
  it('reads the hex the dashboard colour picker stores', () => {
    expect(embedColorValue(DEFAULTS.embedColor)).toBe(0x2ecc71);
    expect(embedColorValue('#FF0000')).toBe(0xff0000);
  });
});

describe('buildRankingEmbed', () => {
  const rows = [
    { userId: '111', total: 12 },
    { userId: '222', total: 7 },
    { userId: '333', total: 2 },
    { userId: '444', total: 1 },
  ];

  it('on the manifest defaults looks the way it did before the settings existed', () => {
    expect(buildRankingEmbed(rows, 1, DEFAULTS)).toEqual({
      title: '🏆 Ranking de treinos',
      description: [
        '🥇 <@111> — **12 treinos**',
        '🥈 <@222> — **7 treinos**',
        '🥉 <@333> — **2 treinos**',
        '**4.** <@444> — **1 treino**',
      ].join('\n'),
      footer: 'Só um /pago por dia conta para o ranking.',
    });
  });

  it('says so when nobody has points', () => {
    expect(buildRankingEmbed([], 1, DEFAULTS).description).toBe('Ninguém pagou o treino ainda.');
    expect(buildRankingEmbed([], 1, { ...DEFAULTS, emptyRankingText: 'Vazio.' }).description).toBe(
      'Vazio.',
    );
  });

  it('uses the configured title, footer and labels, with the season filled in', () => {
    const embed = buildRankingEmbed(rows.slice(0, 1), 3, {
      ...DEFAULTS,
      embedTitle: 'Temporada {season}',
      embedFooter: 'T{season}',
      pointLabelSingular: 'ponto',
      pointLabelPlural: 'pontos',
    });
    expect(embed).toEqual({
      title: 'Temporada 3',
      description: '🥇 <@111> — **12 pontos**',
      footer: 'T3',
    });
  });

  it('keeps an empty footer empty', () => {
    expect(buildRankingEmbed(rows, 1, { ...DEFAULTS, embedFooter: '' }).footer).toBe('');
  });

  it('numbers every position when medals are off', () => {
    const lines = buildRankingEmbed(rows, 1, { ...DEFAULTS, showMedals: false }).description;
    expect(lines.split('\n')[0]).toBe('**1.** <@111> — **12 treinos**');
  });

  it('lists as many members as rankingSize says, then counts the rest', () => {
    const lines = buildRankingEmbed(rows, 1, { ...DEFAULTS, rankingSize: 3 }).description.split(
      '\n',
    );
    expect(lines).toHaveLength(4);
    expect(lines.at(-1)).toBe('… e mais 1 participante');
  });

  it('never lists more than the cap, whatever rankingSize says', () => {
    const many = Array.from({ length: MAX_RANKING_LINES + 3 }, (_, index) => ({
      userId: String(index),
      total: 100 - index,
    }));
    for (const rankingSize of [DEFAULTS.rankingSize, 500]) {
      const lines = buildRankingEmbed(many, 1, { ...DEFAULTS, rankingSize }).description.split(
        '\n',
      );
      expect(lines).toHaveLength(MAX_RANKING_LINES + 1);
      expect(lines.at(-1)).toBe('… e mais 3 participantes');
    }
  });

  it('fits in a Discord embed at the longest values the manifest allows', () => {
    const longest = (name: string) => 'x'.repeat(config.schema.properties[name]?.maxLength ?? 0);
    const many = Array.from({ length: MAX_RANKING_LINES + 3 }, (_, index) => ({
      userId: '1234567890123456789',
      total: -2_000_000_000 + index,
    }));
    const embed = buildRankingEmbed(many, 999_999, {
      ...DEFAULTS,
      embedTitle: `${longest('embedTitle').slice(8)}{season}`,
      embedFooter: `${longest('embedFooter').slice(8)}{season}`,
      pointLabelSingular: longest('pointLabelSingular'),
      pointLabelPlural: longest('pointLabelPlural'),
      showMedals: false,
    });
    expect(embed.title.length).toBeLessThanOrEqual(256);
    expect(embed.description.length).toBeLessThanOrEqual(4096);
    expect(embed.footer.length).toBeLessThanOrEqual(2048);
  });

  it('caps rankingSize in the manifest at the same number', () => {
    expect(config.schema.properties['rankingSize']?.maximum).toBe(MAX_RANKING_LINES);
  });
});

describe('buildReplyContent', () => {
  const facts = { userId: '111', total: 4, season: 2 };

  it('on the defaults confirms a counted check-in with the new total', () => {
    expect(buildReplyContent({ ...facts, counted: true }, DEFAULTS)).toBe(
      '✅ Treino pago, <@111>! Você agora tem **4 treinos** no ranking.',
    );
  });

  it('on the defaults tells a repeat caller the attempt does not count', () => {
    expect(buildReplyContent({ ...facts, counted: false }, DEFAULTS)).toBe(
      '⚠️ <@111>, você já usou `/pago` hoje. Esta tentativa não conta pontos para o ranking.',
    );
  });

  it('fits in a Discord message at the longest template the manifest allows', () => {
    const limit = config.schema.properties['countedMessage']?.maxLength ?? 0;
    const template = '{total}'.repeat(Math.floor(limit / '{total}'.length));
    const content = buildReplyContent(
      { userId: '1234567890123456789', counted: true, total: -2_000_000_000, season: 1 },
      {
        ...DEFAULTS,
        countedMessage: template,
        pointLabelSingular: 'x'.repeat(30),
        pointLabelPlural: 'x'.repeat(30),
      },
    );
    expect(content.length).toBeLessThanOrEqual(2000);
  });

  it('fills the configured templates', () => {
    const settings = {
      ...DEFAULTS,
      countedMessage: '{user}: {total} na temporada {season}',
      repeatMessage: 'De novo, {user}? Continua com {total}.',
    };
    expect(buildReplyContent({ ...facts, counted: true }, settings)).toBe(
      '<@111>: 4 treinos na temporada 2',
    );
    expect(buildReplyContent({ ...facts, counted: false }, settings)).toBe(
      'De novo, <@111>? Continua com 4 treinos.',
    );
  });
});
