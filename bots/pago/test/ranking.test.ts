import { describe, expect, it } from 'vitest';
import {
  buildPrivateContent,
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
import type { MemberSeason } from '../src/ranking.js';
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
        '🥇 <@111> — **12 pontos**',
        '🥈 <@222> — **7 pontos**',
        '🥉 <@333> — **2 pontos**',
        '**4.** <@444> — **1 ponto**',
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
    expect(embed.description).toBe('Temporada 3: 🥇 <@111> — **12 pontos**');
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
    expect(embed.description).toBe('Antes\n🥇 <@111> — **12 pontos**\nDepois');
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
    expect(lines.split('\n')[0]).toBe('**1.** <@111> — **12 pontos**');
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
    // Four members, no ties: 12, 9, 7 and 1 pontos.
    const totals = [
      { userId: '111111111111111111', total: 12, checkins: 4, lastAt: at(4) },
      { userId: '222222222222222222', total: 9, checkins: 3, lastAt: at(3) },
      { userId: '333333333333333333', total: 7, checkins: 2, lastAt: at(2) },
      { userId: '444444444444444444', total: 1, checkins: 1, lastAt: at(1) },
    ];
    const ranked = buildRanking(totals);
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
  const counted = {
    userId: '111',
    counted: true,
    total: 4,
    season: 2,
    gained: 2,
    streak: 4,
    multiplier: 2,
    week: 4,
    next: { multiplier: 3, atStreak: 5 },
  };
  const repeat = { ...counted, counted: false };

  it('on the defaults confirms a counted check-in, then the next step', () => {
    expect(buildReplyContent(counted, DEFAULTS)).toBe(
      '✅ Treino pago, <@111>! **+2** · 4 treinos seguidos · x2. Você agora tem **4 pontos** no ranking.\nPróximo: x3 no 5º treino seguido.',
    );
  });

  it('on the defaults shows the cap instead of a next step at the top multiplier', () => {
    const content = buildReplyContent({ ...counted, multiplier: 3, next: null }, DEFAULTS);
    expect(content.split('\n')).toEqual([
      '✅ Treino pago, <@111>! **+2** · 4 treinos seguidos · x3. Você agora tem **4 pontos** no ranking.',
      'Multiplicador máximo (x3).',
    ]);
  });

  it('adds neither line on flat scoring', () => {
    const content = buildReplyContent({ ...counted, multiplier: 1, next: null }, DEFAULTS);
    expect(content.split('\n')).toHaveLength(1);
  });

  it('shows only the repeat line to a repeat caller, whatever the facts', () => {
    expect(buildReplyContent(repeat, DEFAULTS)).toBe(
      '⚠️ <@111>, você já usou `/pago` hoje. Esta tentativa não conta pontos para o ranking.',
    );
  });

  it('fills week, gained and the progress placeholders in the configured templates', () => {
    const settings = {
      ...DEFAULTS,
      countedMessage: '{user}: +{gained}, semana {week}, {total} na temporada {season}',
      progressMessage: '{multiplier} agora, x{nextMultiplier} em {nextAt} ({streak})',
      repeatMessage: 'De novo, {user}? Hoje {gained} na semana {week}.',
    };
    expect(buildReplyContent(counted, settings).split('\n')).toEqual([
      '<@111>: +2, semana 4/7, 4 pontos na temporada 2',
      '2 agora, x3 em 5 (4)',
    ]);
    expect(buildReplyContent(repeat, settings)).toBe('De novo, <@111>? Hoje 2 na semana 4/7.');
  });

  it('drops a line whose template is empty', () => {
    const settings = { ...DEFAULTS, progressMessage: '', capMessage: '' };
    expect(buildReplyContent(counted, settings)).toBe(
      '✅ Treino pago, <@111>! **+2** · 4 treinos seguidos · x2. Você agora tem **4 pontos** no ranking.',
    );
    expect(buildReplyContent({ ...counted, next: null }, settings)).not.toContain('\n');
  });

  it('fits in a Discord message at the longest template the manifest allows', () => {
    const limit = Number(config.schema.properties['countedMessage']?.['maxLength'] ?? 0);
    const template = '{total}'.repeat(Math.floor(limit / '{total}'.length));
    const content = buildReplyContent(
      { ...counted, userId: '1234567890123456789', total: -2_000_000_000, next: null },
      {
        ...DEFAULTS,
        countedMessage: template,
        pointLabelSingular: 'x'.repeat(30),
        pointLabelPlural: 'x'.repeat(30),
      },
    );
    expect(content.length).toBeLessThanOrEqual(2000);
  });

  it('stays within 2000 code units when progress and cap lines are long too', () => {
    const huge = { ...counted, userId: '1234567890123456789', total: -2_000_000_000 };
    const labels = { pointLabelSingular: 'x'.repeat(30), pointLabelPlural: 'x'.repeat(30) };
    const progress = buildReplyContent(
      { ...huge, next: { multiplier: 2, atStreak: 3 } },
      {
        ...DEFAULTS,
        ...labels,
        countedMessage: '{total}'.repeat(28),
        progressMessage: '{total}'.repeat(28),
      },
    );
    expect(progress.length).toBeLessThanOrEqual(2000);
    expect(progress.endsWith('…')).toBe(true);
    const cap = buildReplyContent(
      { ...huge, multiplier: 3, next: null },
      {
        ...DEFAULTS,
        ...labels,
        countedMessage: '{total}'.repeat(28),
        capMessage: '{total}'.repeat(28),
      },
    );
    expect(cap.length).toBeLessThanOrEqual(2000);
    expect(cap.endsWith('…')).toBe(true);
  });

  it('leaves content of exactly 2000 units as it is, and never splits a surrogate pair', () => {
    const settings = { ...DEFAULTS, countedMessage: 'a'.repeat(1999) + '😀' };
    const fits = buildReplyContent(
      { ...counted, counted: true, next: null, multiplier: 1 },
      settings,
    );
    expect(fits.length).toBeLessThanOrEqual(2000);
    const exact = buildReplyContent(
      { ...counted, next: null, multiplier: 1 },
      { ...DEFAULTS, countedMessage: 'a'.repeat(2000), repeatMessage: '' },
    );
    expect(exact).toBe('a'.repeat(2000));
    // The emoji's high surrogate lands on unit 1999: it is dropped with its low half.
    const clipped = buildReplyContent(
      { ...counted, next: null, multiplier: 1 },
      { ...DEFAULTS, countedMessage: 'a'.repeat(1998) + '😀' + 'b'.repeat(10) },
    );
    expect(clipped).toBe('a'.repeat(1998) + '…');
    expect(clipped.length).toBe(1999);
  });

  it('appends one achievement line per tier, after the cap line, on a counted check-in only', () => {
    const settings = {
      ...DEFAULTS,
      achievementMessage: '🏅 Nova conquista: {achievement}!',
    };
    const achieved = {
      ...counted,
      multiplier: 3,
      next: null,
      achievements: ['10 treinos (bronze)', 'sequência máxima de 7 (bronze)'],
    };
    expect(buildReplyContent(achieved, settings).split('\n')).toEqual([
      '✅ Treino pago, <@111>! **+2** · 4 treinos seguidos · x3. Você agora tem **4 pontos** no ranking.',
      'Multiplicador máximo (x3).',
      '🏅 Nova conquista: 10 treinos (bronze)!',
      '🏅 Nova conquista: sequência máxima de 7 (bronze)!',
    ]);
    expect(buildReplyContent({ ...achieved, counted: false }, settings)).toBe(
      '⚠️ <@111>, você já usou `/pago` hoje. Esta tentativa não conta pontos para o ranking.',
    );
  });

  it('fills user, total, season and achievement in the achievement template', () => {
    const settings = {
      ...DEFAULTS,
      achievementMessage: '{user} chegou a {achievement}: {total}, temporada {season}.',
    };
    const line = buildReplyContent(
      { ...counted, next: null, multiplier: 1, achievements: ['50 treinos (prata)'] },
      settings,
    ).split('\n')[1];
    expect(line).toBe('<@111> chegou a 50 treinos (prata): 4 pontos, temporada 2.');
  });

  it('drops the achievement lines when their template is empty', () => {
    const settings = { ...DEFAULTS, achievementMessage: '' };
    expect(
      buildReplyContent(
        { ...counted, next: null, multiplier: 1, achievements: ['10 treinos (bronze)'] },
        settings,
      ),
    ).not.toContain('\n');
  });

  it('stays within 2000 code units when achievement lines are maxed too', () => {
    const huge = { ...counted, userId: '1234567890123456789', total: -2_000_000_000 };
    const content = buildReplyContent(
      {
        ...huge,
        counted: true,
        next: null,
        multiplier: 1,
        achievements: Array.from({ length: 12 }, () => 'sequência máxima de 250 (pago)'),
      },
      {
        ...DEFAULTS,
        pointLabelSingular: 'x'.repeat(30),
        pointLabelPlural: 'x'.repeat(30),
        achievementMessage: '{user} {total} {season} {achievement} '.repeat(5),
      },
    );
    expect(content.length).toBeLessThanOrEqual(2000);
    expect(content.endsWith('…')).toBe(true);
  });
});

describe('buildPrivateContent', () => {
  const broken = {
    userId: '111',
    counted: true,
    total: 4,
    season: 2,
    lost: 2,
    streakLost: 7,
    folgasSinceLastCheckin: 0,
  };

  it('is empty unless the check-in counted', () => {
    expect(buildPrivateContent({ ...broken, counted: false }, DEFAULTS)).toBe('');
  });

  it('gives the penalty line after a break that cost points', () => {
    expect(buildPrivateContent(broken, DEFAULTS)).toBe(
      '🔁 Nova sequência começando. A de 7 treinos seguidos terminou (-2).',
    );
  });

  it('gives nothing for a break that cost no points', () => {
    expect(buildPrivateContent({ ...broken, lost: 0 }, DEFAULTS)).toBe('');
  });

  it('gives the rest line for folga days, when the operator wrote one', () => {
    const facts = { ...broken, lost: 0, streakLost: 0, folgasSinceLastCheckin: 2 };
    expect(buildPrivateContent(facts, DEFAULTS)).toBe('');
    expect(buildPrivateContent(facts, { ...DEFAULTS, restMessage: 'Descanso conta.' })).toBe(
      'Descanso conta.',
    );
  });

  it('fills {user}, {total} and {season} in the penalty line', () => {
    const settings = {
      ...DEFAULTS,
      penaltyMessage: '{user} perdeu {lost} de {total} na temporada {season}; a de {streakLost}.',
    };
    expect(buildPrivateContent(broken, settings)).toBe(
      '<@111> perdeu 2 de 4 pontos na temporada 2; a de 7.',
    );
  });

  it('fills {user}, {total} and {season} in the rest line', () => {
    const settings = {
      ...DEFAULTS,
      restMessage: '{user}: folga conta, {total} na {season}.',
    };
    const facts = { ...broken, lost: 0, streakLost: 0, folgasSinceLastCheckin: 1 };
    expect(buildPrivateContent(facts, settings)).toBe('<@111>: folga conta, 4 pontos na 2.');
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
