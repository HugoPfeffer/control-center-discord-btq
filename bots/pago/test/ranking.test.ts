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
import type { BotConfig } from '../src/config.generated.js';
import { manifestConfig, manifestFile, type SchemaNode } from './helpers.js';

const config = await manifestConfig();
const file = await manifestFile();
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
  const embedWith = (overrides: Partial<BotConfig['embed']>): BotConfig['embed'] => ({
    ...DEFAULTS.embed,
    ...overrides,
  });
  const settingsWith = (
    overrides: Partial<BotConfig['embed']>,
    rest: Partial<BotConfig> = {},
  ): BotConfig => ({ ...DEFAULTS, ...rest, embed: embedWith(overrides) });

  it('on the manifest defaults looks the way it did before the settings existed', () => {
    expect(buildRankingEmbed(rows, 1, DEFAULTS, NOW)).toEqual({
      title: '🏆 Ranking de treinos',
      description: [
        '🥇 <@111> — **12 treinos**',
        '🥈 <@222> — **7 treinos**',
        '🥉 <@333> — **2 treinos**',
        '**4.** <@444> — **1 treino**',
      ].join('\n'),
      color: 0x2ecc71,
      footer: { text: 'Só um /pago por dia conta para o ranking.' },
    });
  });

  it('shows the empty text in place of {ranking} while nobody has points', () => {
    expect(buildRankingEmbed([], 1, DEFAULTS, NOW).description).toBe(
      'Ninguém pagou o treino ainda.',
    );
    const settings = settingsWith(
      { description: '**Hoje:** {ranking}' },
      { emptyRankingText: 'Vazio.' },
    );
    expect(buildRankingEmbed([], 1, settings, NOW).description).toBe('**Hoje:** Vazio.');
  });

  it('fills {season} in every text', () => {
    const embed = buildRankingEmbed(
      rows.slice(0, 1),
      3,
      settingsWith({
        title: 'Temporada {season}',
        description: 'Temporada {season}: {ranking}',
        author: { name: 'T{season}', url: '', iconUrl: '' },
        fields: [{ name: 'S{season}', value: 'v{season}', inline: true }],
        footer: { text: 'F{season}', iconUrl: '' },
      }),
      NOW,
    );
    expect(embed.title).toBe('Temporada 3');
    expect(embed.description).toBe('Temporada 3: 🥇 <@111> — **12 treinos**');
    expect(embed.author).toEqual({ name: 'T3' });
    expect(embed.fields).toEqual([{ name: 'S3', value: 'v3', inline: true }]);
    expect(embed.footer).toEqual({ text: 'F3' });
  });

  it('puts the ranking where {ranking} stands, with the text around it kept', () => {
    const embed = buildRankingEmbed(
      rows.slice(0, 1),
      1,
      settingsWith({ description: 'Antes\n{ranking}\nDepois' }),
      NOW,
    );
    expect(embed.description).toBe('Antes\n🥇 <@111> — **12 treinos**\nDepois');
  });

  it('fills {ranking} with the ranking text once, never re-templating it', () => {
    const embed = buildRankingEmbed(
      rows.slice(0, 1),
      2,
      settingsWith({ description: '{ranking}' }, { pointLabelPlural: '{season}' }),
      NOW,
    );
    expect(embed.description).toBe('🥇 <@111> — **12 {season}**');
  });

  it('leaves {ranking} as written in every text other than the description', () => {
    const embed = buildRankingEmbed(
      rows,
      1,
      settingsWith({
        title: '{ranking}',
        author: { name: '{ranking}', url: '', iconUrl: '' },
        fields: [{ name: '{ranking}', value: '{ranking}', inline: false }],
        footer: { text: '{ranking}', iconUrl: '' },
      }),
      NOW,
    );
    expect(embed.title).toBe('{ranking}');
    expect(embed.author).toEqual({ name: '{ranking}' });
    expect(embed.fields).toEqual([{ name: '{ranking}', value: '{ranking}', inline: false }]);
    expect(embed.footer).toEqual({ text: '{ranking}' });
  });

  it('omits every empty key, and a footer icon without footer text', () => {
    const embed = buildRankingEmbed(
      rows,
      1,
      settingsWith({
        title: '',
        url: '',
        author: { name: '', url: 'https://exemplo.com/', iconUrl: 'https://exemplo.com/a.png' },
        thumbnailUrl: '',
        imageUrl: '',
        fields: [],
        footer: { text: '', iconUrl: 'https://exemplo.com/f.png' },
      }),
      NOW,
    );
    expect(Object.keys(embed).sort()).toEqual(['color', 'description']);
  });

  it('maps the links and pictures to Discord keys and keeps icons with their text', () => {
    const embed = buildRankingEmbed(
      rows,
      1,
      settingsWith({
        url: 'https://exemplo.com/',
        author: {
          name: 'Pago',
          url: 'https://exemplo.com/a',
          iconUrl: 'https://exemplo.com/a.png',
        },
        thumbnailUrl: 'https://exemplo.com/t.png',
        imageUrl: 'https://exemplo.com/i.png',
        footer: { text: 'Rodapé', iconUrl: 'https://exemplo.com/f.png' },
      }),
      NOW,
    );
    expect(embed.url).toBe('https://exemplo.com/');
    expect(embed.author).toEqual({
      name: 'Pago',
      url: 'https://exemplo.com/a',
      icon_url: 'https://exemplo.com/a.png',
    });
    expect(embed.thumbnail).toEqual({ url: 'https://exemplo.com/t.png' });
    expect(embed.image).toEqual({ url: 'https://exemplo.com/i.png' });
    expect(embed.footer).toEqual({ text: 'Rodapé', icon_url: 'https://exemplo.com/f.png' });
  });

  it('adds the time only when the timestamp is on', () => {
    expect(buildRankingEmbed(rows, 1, DEFAULTS, NOW)).not.toHaveProperty('timestamp');
    const embed = buildRankingEmbed(rows, 1, settingsWith({ timestamp: true }), NOW);
    expect(embed.timestamp).toBe('2026-12-08T12:00:00.000Z');
  });

  it('keeps the fields in order, with their inline flag', () => {
    const embed = buildRankingEmbed(
      rows,
      1,
      settingsWith({
        fields: [
          { name: 'Um', value: 'primeiro', inline: true },
          { name: 'Dois', value: 'segundo', inline: false },
        ],
      }),
      NOW,
    );
    expect(embed.fields).toEqual([
      { name: 'Um', value: 'primeiro', inline: true },
      { name: 'Dois', value: 'segundo', inline: false },
    ]);
  });

  it('numbers every position when medals are off', () => {
    const lines = buildRankingEmbed(rows, 1, { ...DEFAULTS, showMedals: false }, NOW).description;
    expect(lines.split('\n')[0]).toBe('**1.** <@111> — **12 treinos**');
  });

  it('lists as many members as rankingSize says, then counts the rest', () => {
    const lines = buildRankingEmbed(
      rows,
      1,
      { ...DEFAULTS, rankingSize: 3 },
      NOW,
    ).description.split('\n');
    expect(lines).toHaveLength(4);
    expect(lines.at(-1)).toBe('… e mais 1 participante');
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

  it('pins the preview samples in the manifest to what the code prints for the four sample members, both ways', () => {
    const at = (second: number) => new Date(Date.UTC(2026, 11, 1, 0, 0, second));
    // Four members, no ties: 12, 9, 7 and 1 treinos.
    const totals = [
      { userId: '111111111111111111', total: 12, lastAt: at(4) },
      { userId: '222222222222222222', total: 9, lastAt: at(3) },
      { userId: '333333333333333333', total: 7, lastAt: at(2) },
      { userId: '444444444444444444', total: 1, lastAt: at(1) },
    ];
    const ranked = buildRanking(totals, [], 1);
    // The dashboard fills {field} from the current values; the defaults are the values pinned here.
    const labels = {
      pointLabelSingular: DEFAULTS.pointLabelSingular,
      pointLabelPlural: DEFAULTS.pointLabelPlural,
    };
    const filled = (sample: string): string => fillTemplate(sample, labels);
    const samples = file.configSchema.properties['embed']?.['x-ui']?.previewValues;
    const ranking = samples?.['ranking'];
    if (typeof ranking !== 'object') throw new Error('ranking must be a conditional sample');
    expect(ranking.when).toBe('showMedals');
    expect(file.configSchema.properties['showMedals']?.type).toBe('boolean');

    const printedWithMedals = buildRankingEmbed(
      ranked,
      1,
      { ...DEFAULTS, showMedals: true },
      NOW,
    ).description;
    const printedWithNumbers = buildRankingEmbed(
      ranked,
      1,
      { ...DEFAULTS, showMedals: false },
      NOW,
    ).description;
    expect(filled(ranking.true)).toBe(printedWithMedals);
    expect(filled(ranking.false)).toBe(printedWithNumbers);

    expect(samples?.['user']).toBe('<@111111111111111111>');
    const total = samples?.['total'];
    if (typeof total !== 'string') throw new Error('total must be a string sample');
    expect(filled(total)).toBe(pointsLabel(12, DEFAULTS));
    expect(samples?.['season']).toBe('1');
  });

  it('fits Discord limits in the worst case the manifest allows', () => {
    const shape = file.configSchema.properties['embed']?.properties ?? {};
    const limit = (node?: SchemaNode): number => node?.maxLength ?? 0;
    const authorShape = shape['author']?.properties ?? {};
    const footerShape = shape['footer']?.properties ?? {};
    const fieldShape = shape['fields']?.items?.properties ?? {};
    // Plain ASCII at full length, so code points and UTF-16 units agree.
    const plain = (n: number): string => 'x'.repeat(n);

    // Every text at its maximum. The description keeps {ranking}, which the
    // ranking replaces; it is the one text that holds a placeholder.
    const worstEmbed = embedWith({
      title: plain(limit(shape['title'])),
      description: `${'y'.repeat(limit(shape['description']) - '{ranking}'.length)}{ranking}`,
      author: { name: plain(limit(authorShape['name'])), url: '', iconUrl: '' },
      fields: Array.from({ length: shape['fields']?.maxItems ?? 0 }, () => ({
        name: plain(limit(fieldShape['name'])),
        value: plain(limit(fieldShape['value'])),
        inline: false,
      })),
      footer: { text: plain(limit(footerShape['text'])), iconUrl: '' },
    });
    expect(config.validate({ version: 1, global: { embed: worstEmbed }, guilds: {} }).ok).toBe(
      true,
    );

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
      settingsWith(worstEmbed, {
        showMedals: false,
        pointLabelSingular: plain(30),
        pointLabelPlural: plain(30),
      }),
      NOW,
    );
    expect(embed.description.split('\n').at(-1)).toBe('… e mais 1000000 participantes');

    // Each text against its Discord limit, by code points (what the manifest's
    // maxLength counts) and by UTF-16 units (`.length`). The free text here is
    // ASCII, so the two agree; with astral characters such as emoji only the
    // code-point bound is guaranteed (see AGENTS.md invariant 15).
    const limits: [string, string, number][] = [
      ['title', embed.title ?? '', 256],
      ['description', embed.description, 4096],
      ['author.name', embed.author?.name ?? '', 256],
      ['footer.text', embed.footer?.text ?? '', 2048],
      ...(embed.fields ?? []).flatMap((field): [string, string, number][] => [
        ['field.name', field.name, 256],
        ['field.value', field.value, 1024],
      ]),
    ];
    for (const [label, value, max] of limits) {
      expect(Array.from(value).length, label).toBeLessThanOrEqual(max);
      expect(value.length, label).toBeLessThanOrEqual(max);
    }
    expect(embed.fields?.length ?? 0).toBeLessThanOrEqual(25);

    const all = [
      embed.title ?? '',
      embed.description,
      embed.author?.name ?? '',
      embed.footer?.text ?? '',
      ...(embed.fields ?? []).flatMap((field) => [field.name, field.value]),
    ];
    const codePoints = all.reduce((sum, value) => sum + Array.from(value).length, 0);
    const units = all.reduce((sum, value) => sum + value.length, 0);
    // The longest text the manifest allows, measured: 3012 description (991 plus 2021 of ranking), 256 title, 256 author, 500 footer, 5 fields of 350.
    expect(codePoints).toBe(5774);
    expect(units).toBe(5774);
    expect(units).toBeLessThanOrEqual(6000);
  });

  it('sends a link in the normalised form new URL() gives it', () => {
    const embed = buildRankingEmbed(
      rows,
      1,
      settingsWith({ url: 'http:///exemplo.com/a b', thumbnailUrl: 'HTTPS://Exemplo.com' }),
      NOW,
    );
    expect(embed.url).toBe('http://exemplo.com/a%20b');
    expect(embed.thumbnail).toEqual({ url: 'https://exemplo.com/' });
  });

  it('leaves out a link that new URL() rejects, or one that is not http or https, and sends the rest', () => {
    const bad = [
      'https://[',
      'https://a:b:c',
      'https://%zz',
      'ftp://exemplo.com/a.png',
      'javascript:alert(1)',
    ];
    for (const link of bad) {
      const embed = buildRankingEmbed(
        rows,
        1,
        settingsWith({
          title: 'Título',
          url: link,
          author: { name: 'Pago', url: link, iconUrl: link },
          thumbnailUrl: link,
          imageUrl: link,
          footer: { text: 'Rodapé', iconUrl: link },
        }),
        NOW,
      );
      expect(embed.url, link).toBeUndefined();
      expect(embed.author, link).toEqual({ name: 'Pago' });
      expect(embed.thumbnail, link).toBeUndefined();
      expect(embed.image, link).toBeUndefined();
      expect(embed.footer, link).toEqual({ text: 'Rodapé' });
      expect(embed.title, link).toBe('Título');
      expect(embed.description.split('\n')[0], link).toContain('<@111>');
    }

    const kept = buildRankingEmbed(
      rows,
      1,
      settingsWith({
        url: 'https://exemplo.com/',
        author: { name: 'Pago', url: 'http://exemplo.com/a', iconUrl: 'https://exemplo.com/i.png' },
        thumbnailUrl: 'https://exemplo.com/t.png',
        imageUrl: 'http://exemplo.com/g.png',
        footer: { text: 'Rodapé', iconUrl: 'https://exemplo.com/f.png' },
      }),
      NOW,
    );
    expect(kept.url).toBe('https://exemplo.com/');
    expect(kept.author).toEqual({
      name: 'Pago',
      url: 'http://exemplo.com/a',
      icon_url: 'https://exemplo.com/i.png',
    });
    expect(kept.thumbnail).toEqual({ url: 'https://exemplo.com/t.png' });
    expect(kept.image).toEqual({ url: 'http://exemplo.com/g.png' });
    expect(kept.footer).toEqual({ text: 'Rodapé', icon_url: 'https://exemplo.com/f.png' });
  });

  it('falls back to the bare {ranking} when the description is missing', () => {
    const { description: _missing, ...rest } = DEFAULTS.embed;
    const embed = buildRankingEmbed(
      rows,
      1,
      { ...DEFAULTS, embed: rest as BotConfig['embed'] },
      NOW,
    );
    expect(embed.description).toBe(buildRankingEmbed(rows, 1, DEFAULTS, NOW).description);
    expect(embed.color).toBe(0x2ecc71);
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
    const limit = Number(config.schema.properties['countedMessage']?.['maxLength'] ?? 0);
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

describe('the embed defaults', () => {
  // A nested object's default is the defaults of its keys, so the two cannot drift.
  function defaultOf(node: SchemaNode): unknown {
    if (node.properties === undefined) return node.default;
    return Object.fromEntries(
      Object.entries(node.properties).map(([key, child]) => [key, defaultOf(child)]),
    );
  }

  it('equal the values of each key, and the defaults the code starts from', () => {
    const embed = file.configSchema.properties['embed'];
    expect(embed).toBeDefined();
    expect(defaultOf(embed ?? {})).toEqual(embed?.default);
    expect(DEFAULTS.embed).toEqual(embed?.default);
  });
});
