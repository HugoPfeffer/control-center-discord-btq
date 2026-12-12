import { describe, expect, it } from 'vitest';
import {
  buildPrivateContent,
  buildRanking,
  buildRankingEmbed,
  buildReplyContent,
  dayKey,
  embedColorValue,
  MAX_CONTENT_LENGTH,
  MAX_RANKING_LINES,
  pointsLabel,
  rank,
} from '../src/ranking.js';
import type { MemberSeason, ReplyFacts } from '../src/ranking.js';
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

  it('shares a position only when check-ins are equal too', () => {
    const ranked = rank([
      { userId: 'a', total: 4, checkins: 3 },
      { userId: 'c', total: 4, checkins: 3 },
      { userId: 'b', total: 4, checkins: 2 },
    ]);
    expect(ranked.map((row) => row.position)).toEqual([1, 1, 3]);
  });
});

describe('buildRanking', () => {
  const at = (second: number) => new Date(Date.UTC(2026, 11, 1, 0, 0, second));
  const member = (
    userId: string,
    total: number,
    checkins: number,
    lastAt: Date | null,
  ): MemberSeason => ({ userId, total, checkins, lastAt });

  it('orders by total, then check-ins, then who checked in last earlier', () => {
    const members = [
      member('late', 2, 2, at(9)),
      member('top', 3, 3, at(5)),
      member('early', 2, 2, at(1)),
      member('most-days', 2, 3, at(20)),
    ];
    expect(buildRanking(members)).toEqual([
      { userId: 'top', total: 3, checkins: 3 },
      { userId: 'most-days', total: 2, checkins: 3 },
      { userId: 'early', total: 2, checkins: 2 },
      { userId: 'late', total: 2, checkins: 2 },
    ]);
  });

  it('puts members without check-ins after those with them, then by userId', () => {
    const members = [
      member('b-bonus', 2, 0, null),
      member('z-checked-in', 2, 1, at(1)),
      member('a-bonus', 2, 0, null),
      member('ahead', 5, 0, null),
    ];
    expect(buildRanking(members).map((row) => row.userId)).toEqual([
      'ahead',
      'z-checked-in',
      'a-bonus',
      'b-bonus',
    ]);
  });

  it('hides a member with no check-in whose total is zero', () => {
    expect(buildRanking([member('mistake', 0, 0, null)])).toEqual([]);
  });

  it('keeps a member who checked in at zero, and below zero', () => {
    expect(buildRanking([member('a', 0, 2, at(1)), member('b', -2, 1, at(2))])).toEqual([
      { userId: 'a', total: 0, checkins: 2 },
      { userId: 'b', total: -2, checkins: 1 },
    ]);
  });
});

describe('pointsLabel', () => {
  it('picks the singular for one, either sign, and the plural otherwise', () => {
    expect(pointsLabel(1, DEFAULTS)).toBe('1 ponto');
    expect(pointsLabel(-1, DEFAULTS)).toBe('-1 ponto');
    expect(pointsLabel(0, DEFAULTS)).toBe('0 pontos');
    expect(pointsLabel(12, DEFAULTS)).toBe('12 pontos');
  });
});

describe('embedColorValue', () => {
  it('reads the hex the dashboard colour picker stores', () => {
    expect(embedColorValue('#2ecc71')).toBe(0x2ecc71);
    expect(embedColorValue('#FF0000')).toBe(0xff0000);
  });
});

describe('buildRankingEmbed', () => {
  const NOW = new Date('2026-12-08T12:00:00Z');
  const rows = [
    { userId: '111', total: 12 },
    { userId: '222', total: 7 },
    { userId: '333', total: 2 },
    { userId: '444', total: 1 },
  ];
  /** The labels of 0.5.0, under which the frozen look is byte-for-byte what 0.5.0 sent. */
  const V050_LABELS = { pointLabelSingular: 'treino', pointLabelPlural: 'treinos' };

  it('on the manifest defaults is the frozen text fallback, medals on', () => {
    expect(buildRankingEmbed(rows, 1, DEFAULTS, NOW)).toEqual({
      description: [
        '🥇 <@111> — **12 pontos**',
        '🥈 <@222> — **7 pontos**',
        '🥉 <@333> — **2 pontos**',
        '**4.** <@444> — **1 ponto**',
      ].join('\n'),
      color: 0x2ecc71,
      title: '🏆 Ranking de treinos',
      footer: { text: 'Só um /pago por dia conta para o ranking.' },
    });
  });

  it('under the 0.5.0 labels is the 0.5.0 text fallback, medals off', () => {
    expect(
      buildRankingEmbed(rows, 1, { ...DEFAULTS, ...V050_LABELS, showMedals: false }, NOW),
    ).toEqual({
      description: [
        '**1.** <@111> — **12 treinos**',
        '**2.** <@222> — **7 treinos**',
        '**3.** <@333> — **2 treinos**',
        '**4.** <@444> — **1 treino**',
      ].join('\n'),
      color: 0x2ecc71,
      title: '🏆 Ranking de treinos',
      footer: { text: 'Só um /pago por dia conta para o ranking.' },
    });
  });

  it('on the manifest defaults shows the empty text while nobody has points', () => {
    expect(buildRankingEmbed([], 1, DEFAULTS, NOW)).toEqual({
      description: 'Ninguém pagou o treino ainda.',
      color: 0x2ecc71,
      title: '🏆 Ranking de treinos',
      footer: { text: 'Só um /pago por dia conta para o ranking.' },
    });
  });

  it('on the manifest defaults counts the members past rankingSize', () => {
    expect(buildRankingEmbed(rows, 1, { ...DEFAULTS, rankingSize: 3 }, NOW)).toEqual({
      description: [
        '🥇 <@111> — **12 pontos**',
        '🥈 <@222> — **7 pontos**',
        '🥉 <@333> — **2 pontos**',
        '… e mais 1 participante',
      ].join('\n'),
      color: 0x2ecc71,
      title: '🏆 Ranking de treinos',
      footer: { text: 'Só um /pago por dia conta para o ranking.' },
    });
  });

  it('reads no embed configuration: the /pago embed never changes it', () => {
    const pagoEmbed = {
      ...DEFAULTS.pagoEmbed,
      color: '#ff0000',
      title: 'Outro título',
      description: 'Outra descrição',
      footer: { text: 'Outro rodapé', iconUrl: '' },
      timestamp: true,
    };
    // The whole guild configuration, as images.ts passes it.
    const settings = { ...DEFAULTS, pagoEmbed };
    expect(buildRankingEmbed(rows, 3, settings, NOW)).toEqual(
      buildRankingEmbed(rows, 1, DEFAULTS, NOW),
    );
  });

  it('never lists more than the cap, whatever rankingSize says', () => {
    const many = Array.from({ length: MAX_RANKING_LINES + 3 }, (_, index) => ({
      userId: String(index),
      total: 100 - index,
    }));
    for (const rankingSize of [DEFAULTS.rankingSize, 500]) {
      const lines = buildRankingEmbed(many, 1, { ...DEFAULTS, rankingSize }, NOW).description.split(
        '\n',
      );
      expect(lines).toHaveLength(MAX_RANKING_LINES + 1);
      expect(lines.at(-1)).toBe('… e mais 3 participantes');
    }
  });

  it('caps rankingSize in the manifest at the same number', () => {
    expect(config.schema.properties['rankingSize']?.['maximum']).toBe(MAX_RANKING_LINES);
  });

  it('fits Discord limits in the worst case the frozen embed can print', () => {
    // The longest ranking the code can print: every line numbered (no medals,
    // "**25.**"), 20-digit ids, 30-character labels, and nine-digit negative
    // totals, distinct so each position is printed. Then 1 000 000 more members,
    // so the "… e mais N participantes" line has seven digits.
    const top = Array.from({ length: MAX_RANKING_LINES }, (_, index) => ({
      userId: `9${String(index).padStart(19, '0')}`,
      total: -(999_999_999 - index),
    }));
    const hidden = Array.from({ length: 1_000_000 }, () => ({
      userId: '8'.repeat(20),
      total: -999_999_999,
    }));
    const embed = buildRankingEmbed(
      [...top, ...hidden],
      9999,
      {
        ...DEFAULTS,
        showMedals: false,
        pointLabelSingular: 'x'.repeat(30),
        pointLabelPlural: 'x'.repeat(30),
      },
      NOW,
    );
    expect(embed.description.split('\n').at(-1)).toBe('… e mais 1000000 participantes');

    // Each text against its Discord limit, by code points and by UTF-16 units.
    const limits: [string, string, number][] = [
      ['title', embed.title ?? '', 256],
      ['description', embed.description, 4096],
      ['footer.text', embed.footer?.text ?? '', 2048],
    ];
    for (const [label, value, max] of limits) {
      expect(Array.from(value).length, label).toBeLessThanOrEqual(max);
      expect(value.length, label).toBeLessThanOrEqual(max);
    }

    const all = [embed.title ?? '', embed.description, embed.footer?.text ?? ''];
    const codePoints = all.reduce((sum, value) => sum + Array.from(value).length, 0);
    const units = all.reduce((sum, value) => sum + value.length, 0);
    expect(codePoints).toBe(2082);
    expect(units).toBe(2083);
    expect(units).toBeLessThanOrEqual(6000);
  });
});

describe('buildReplyContent', () => {
  const counted: ReplyFacts = {
    total: 4,
    gained: 2,
    streak: 4,
    multiplier: 2,
    next: { multiplier: 3, atStreak: 5 },
  };
  const COUNTED_LINE =
    '✅ **+2** · 4 treinos seguidos · x2. Você agora tem **4 pontos** no ranking.';

  it('on the defaults confirms a counted check-in, then the next step', () => {
    expect(buildReplyContent(counted, DEFAULTS)).toBe(
      `${COUNTED_LINE}\nPróximo: x3 no 5º treino seguido.`,
    );
  });

  it('says "1 treino seguido" for a run of one and "N treinos seguidos" otherwise', () => {
    const first = { total: 1, gained: 1, streak: 1, multiplier: 1, next: null };
    expect(buildReplyContent(first, DEFAULTS)).toBe(
      '✅ **+1** · 1 treino seguido · x1. Você agora tem **1 ponto** no ranking.',
    );
    expect(buildReplyContent({ ...first, streak: 2, total: 2 }, DEFAULTS)).toBe(
      '✅ **+1** · 2 treinos seguidos · x1. Você agora tem **2 pontos** no ranking.',
    );
  });

  it('writes the total with the configured labels', () => {
    const labels = { pointLabelSingular: 'treino', pointLabelPlural: 'treinos' };
    expect(buildReplyContent({ ...counted, next: null, multiplier: 1 }, labels)).toBe(
      '✅ **+2** · 4 treinos seguidos · x1. Você agora tem **4 treinos** no ranking.',
    );
    expect(
      buildReplyContent({ ...counted, total: -1, next: null, multiplier: 1 }, labels),
    ).toContain('**-1 treino**');
  });

  it('shows the cap instead of a next step at the top multiplier', () => {
    const content = buildReplyContent({ ...counted, multiplier: 3, next: null }, DEFAULTS);
    expect(content.split('\n')).toEqual([
      '✅ **+2** · 4 treinos seguidos · x3. Você agora tem **4 pontos** no ranking.',
      'Multiplicador máximo (x3).',
    ]);
  });

  it('adds neither line on flat scoring', () => {
    const content = buildReplyContent({ ...counted, multiplier: 1, next: null }, DEFAULTS);
    expect(content.split('\n')).toHaveLength(1);
  });

  it('appends one badge line per tier, after the cap line', () => {
    const achieved = {
      ...counted,
      multiplier: 3,
      next: null,
      achievements: ['10 treinos (bronze)', 'sequência máxima de 7 (bronze)'],
    };
    expect(buildReplyContent(achieved, DEFAULTS).split('\n')).toEqual([
      '✅ **+2** · 4 treinos seguidos · x3. Você agora tem **4 pontos** no ranking.',
      'Multiplicador máximo (x3).',
      '🏅 Nova conquista: 10 treinos (bronze)!',
      '🏅 Nova conquista: sequência máxima de 7 (bronze)!',
    ]);
  });

  it('appends the badge line after the next step too, and none for an empty list', () => {
    expect(
      buildReplyContent({ ...counted, achievements: ['50 treinos (prata)'] }, DEFAULTS).split('\n'),
    ).toEqual([
      COUNTED_LINE,
      'Próximo: x3 no 5º treino seguido.',
      '🏅 Nova conquista: 50 treinos (prata)!',
    ]);
    expect(buildReplyContent({ ...counted, achievements: [] }, DEFAULTS)).toBe(
      buildReplyContent(counted, DEFAULTS),
    );
  });

  describe(`clips to ${String(MAX_CONTENT_LENGTH)} UTF-16 units`, () => {
    const flat = { ...counted, next: null, multiplier: 1 };
    // Everything before the badge text of a single badge line.
    const before = `${buildReplyContent(flat, DEFAULTS)}\n🏅 Nova conquista: `;
    const withBadge = (badge: string) =>
      buildReplyContent({ ...flat, achievements: [badge] }, DEFAULTS);

    it('is 2000 units', () => {
      expect(MAX_CONTENT_LENGTH).toBe(2000);
    });

    it('leaves content of exactly 2000 units as it is', () => {
      const badge = 'a'.repeat(MAX_CONTENT_LENGTH - before.length - '!'.length);
      const content = withBadge(badge);
      expect(content).toBe(`${before}${badge}!`);
      expect(content.length).toBe(MAX_CONTENT_LENGTH);
    });

    it('cuts longer content to 2000 units ending in …', () => {
      const content = withBadge('a'.repeat(3000));
      expect(content.length).toBe(MAX_CONTENT_LENGTH);
      expect(content.endsWith('a…')).toBe(true);
      expect(content.startsWith(before)).toBe(true);
    });

    it('never splits a surrogate pair', () => {
      // The emoji's high surrogate lands on unit 1999: it is dropped with its low half.
      const lead = 'a'.repeat(MAX_CONTENT_LENGTH - 2 - before.length);
      const content = withBadge(`${lead}😀${'b'.repeat(10)}`);
      expect(content).toBe(`${before}${lead}…`);
      expect(content.length).toBe(MAX_CONTENT_LENGTH - 1);
    });

    it('stays within the limit with the longest labels and many badge lines', () => {
      const content = buildReplyContent(
        {
          total: -2_000_000_000,
          gained: 100,
          streak: 60,
          multiplier: 5,
          next: null,
          achievements: Array.from({ length: 100 }, () => 'sequência máxima de 250 (pago)'),
        },
        { pointLabelSingular: 'x'.repeat(30), pointLabelPlural: 'x'.repeat(30) },
      );
      expect(content.length).toBeLessThanOrEqual(MAX_CONTENT_LENGTH);
      expect(content.endsWith('…')).toBe(true);
    });
  });

  it('leaves no placeholder for odd labels, and copies them as written', () => {
    const oddLabels = [
      { pointLabelSingular: '$&', pointLabelPlural: "$1 $` $'" },
      { pointLabelSingular: '🏋️', pointLabelPlural: '<@111>' },
      { pointLabelSingular: 'constructor', pointLabelPlural: '__proto__' },
      { pointLabelSingular: '', pointLabelPlural: ' ' },
    ];
    const facts: ReplyFacts[] = [
      counted,
      { ...counted, total: 1, streak: 1, multiplier: 1, next: { multiplier: 2, atStreak: 3 } },
      { ...counted, multiplier: 3, next: null, achievements: ['10 treinos (bronze)'] },
      { ...counted, total: -1, multiplier: 1, next: null },
    ];
    for (const labels of oddLabels) {
      for (const fact of facts) {
        const content = buildReplyContent(fact, labels);
        expect(content, JSON.stringify({ labels, fact })).not.toContain('{');
        const word =
          Math.abs(fact.total) === 1 ? labels.pointLabelSingular : labels.pointLabelPlural;
        expect(content).toContain(`**${String(fact.total)} ${word}**`);
      }
    }
  });
});

describe('buildPrivateContent', () => {
  it('gives the penalty line after a break that cost points', () => {
    expect(buildPrivateContent({ lost: 2, streakLost: 7 })).toBe(
      '🔁 Nova sequência começando. A de 7 treinos seguidos terminou (-2).',
    );
  });

  it('says "1 treino seguido" when the run that ended was one check-in', () => {
    expect(buildPrivateContent({ lost: 1, streakLost: 1 })).toBe(
      '🔁 Nova sequência começando. A de 1 treino seguido terminou (-1).',
    );
  });

  it('gives nothing when the break cost no points, so no follow-up is sent', () => {
    expect(buildPrivateContent({ lost: 0, streakLost: 7 })).toBe('');
    expect(buildPrivateContent({ lost: 0, streakLost: 0 })).toBe('');
  });

  it('leaves no placeholder in the penalty line', () => {
    for (const facts of [
      { lost: 1, streakLost: 1 },
      { lost: 5, streakLost: 60 },
    ]) {
      expect(buildPrivateContent(facts)).not.toContain('{');
    }
  });
});
