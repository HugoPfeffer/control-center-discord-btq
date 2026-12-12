import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { buildCommands } from '../src/commands.js';
import type { BotConfig } from '../src/config.generated.js';
import { buildPagoEmbed } from '../src/pago-embed.js';
import { REPEAT_TEXT, runPago, type PagoResult } from '../src/pago.js';
import type { CheckinStore } from '../src/store.js';
import {
  manifestConfig,
  manifestFile,
  memoryStore,
  type MemoryStore,
  type SchemaNode,
} from './helpers.js';

const DEFAULTS = (await manifestConfig()).defaults();
const MORNING = new Date('2026-12-08T12:00:00Z');
const SAME_EVENING = new Date('2026-12-09T01:00:00Z'); // 22:00 on the 8th in São Paulo
const AFTER_MIDNIGHT = new Date('2026-12-09T04:30:00Z'); // 01:30 on the 9th in São Paulo
const NEXT_DAY = new Date('2026-12-09T12:00:00Z');
const GUILD = '123456789012345678';
const MEMBER = '111111111111111111';

function pago(
  store: CheckinStore,
  userId: string,
  now: Date,
  overrides: Partial<BotConfig> = {},
  guildId = 'g',
) {
  return runPago({ store, guildId, userId, now, settings: { ...DEFAULTS, ...overrides } });
}

type CountedResult = Extract<PagoResult, { counted: true }>;

/** The result of a /pago that must have counted, narrowed so its reply fields can be read. */
function counted(result: PagoResult): CountedResult {
  if (!result.counted) throw new Error(`expected a counted /pago, got: ${result.content}`);
  return result;
}

/** A member's stored points in a season: the check-ins alone, without adjustments. */
async function pointsOf(
  store: CheckinStore,
  userId: string,
  season = 1,
  guildId = 'g',
): Promise<number> {
  const rows = await store.loadSeasonRows(guildId, season);
  return rows.filter((row) => row.userId === userId).reduce((sum, row) => sum + row.points, 0);
}

const adjustment = (userId: string, points: number, season = 1) => ({
  userId,
  points,
  season,
  reason: 'test',
});

describe('runPago on the manifest defaults', () => {
  it('counts the first /pago of the day and returns the fixed lines and the configured embed', async () => {
    const store = memoryStore();
    const result = await pago(store, 'u1', MORNING);
    expect(result).toEqual({
      counted: true,
      day: '2026-12-08',
      season: 1,
      content:
        '✅ **+1** · 1 treino seguido · x1. Você agora tem **1 ponto** no ranking.\nPróximo: x2 no 3º treino seguido.',
      privateContent: '',
      embed: buildPagoEmbed(DEFAULTS.pagoEmbed, MORNING),
    });
    expect(counted(result).embed.description).toBe('Pagou o treino!');
    expect(await pointsOf(store, 'u1')).toBe(1);
  });

  it('does not count a second /pago on the same local day and returns the fixed private text', async () => {
    const store = memoryStore();
    await pago(store, 'u1', MORNING);
    const again = await pago(store, 'u1', SAME_EVENING);
    expect(again).toEqual({ counted: false, day: '2026-12-08', season: 1, content: REPEAT_TEXT });
    expect(again).not.toHaveProperty('embed');
    expect(again).not.toHaveProperty('privateContent');
    expect(REPEAT_TEXT).toBe('Você já pagou o treino hoje. Só um /pago por dia conta.');
    expect(await pointsOf(store, 'u1')).toBe(1);
  });

  it('counts again on the next local day', async () => {
    const store = memoryStore();
    await pago(store, 'u1', MORNING);
    const next = await pago(store, 'u1', NEXT_DAY);
    expect(next.counted).toBe(true);
    expect(next.content).toContain('· 2 treinos seguidos ·');
    expect(next.content).toContain('**2 pontos**');
    expect(await pointsOf(store, 'u1')).toBe(2);
  });

  it('keeps guilds apart', async () => {
    const store = memoryStore();
    await pago(store, 'u1', MORNING);
    await pago(store, 'u1', NEXT_DAY);
    const other = await pago(store, 'u1', NEXT_DAY, {}, 'other');
    expect(other.counted).toBe(true);
    // The other guild's run starts at 1, whatever this member did in 'g'.
    expect(other.content).toContain('· 1 treino seguido ·');
    expect(other.content).toContain('**1 ponto**');
    expect(await pointsOf(store, 'u1', 1, 'g')).toBe(2);
    expect(await pointsOf(store, 'u1', 1, 'other')).toBe(1);
  });
});

describe('runPago with settings changed', () => {
  it('keeps the early hours in the previous day when the day starts later', async () => {
    const store = memoryStore();
    await pago(store, 'u1', MORNING, { dayStartHour: 4 });
    const late = await pago(store, 'u1', AFTER_MIDNIGHT, { dayStartHour: 4 });
    expect(late.day).toBe('2026-12-08');
    expect(late.counted).toBe(false);
    // With the default midnight the same instant is a new day.
    expect((await pago(memoryStore(), 'u1', AFTER_MIDNIGHT)).day).toBe('2026-12-09');
  });

  it('stores the points a check-in was worth when it was made, and keeps them', async () => {
    const store = memoryStore();
    await pago(store, 'u1', MORNING, { pointsPerCheckin: 3 });
    const next = await pago(store, 'u1', NEXT_DAY, { pointsPerCheckin: 1 });
    expect(next.content).toContain('**4 pontos**');
    expect(await pointsOf(store, 'u1')).toBe(4);
  });

  it('adds the configured adjustments to the total it reports', async () => {
    const store = memoryStore();
    await pago(store, 'u1', MORNING);
    const result = await pago(store, 'u2', MORNING, {
      adjustments: [adjustment('u1', 5), adjustment('u2', -1), adjustment('u3', 2)],
    });
    // 1 point for the check-in, -1 from the adjustment.
    expect(result.content).toContain('**0 pontos**');
  });

  it('stores check-ins under the configured season, and the season is in the result', async () => {
    const store = memoryStore();
    await pago(store, 'u1', MORNING);
    const result = await pago(store, 'u1', SAME_EVENING, {
      season: 2,
      // Belongs to season 1, so it does not follow the member into season 2.
      adjustments: [adjustment('u1', 10, 1)],
    });
    expect(result.counted).toBe(true);
    expect(result.season).toBe(2);
    expect(result.content).toContain('**1 ponto**');
    expect(await pointsOf(store, 'u1', 2)).toBe(1);
    expect(await pointsOf(store, 'u1', 1)).toBe(1);
  });

  it('lets the same day count again when the season changes', async () => {
    const store = memoryStore();
    await pago(store, 'u1', MORNING);
    const settings = { season: 2 };
    expect((await pago(store, 'u1', SAME_EVENING, settings)).counted).toBe(true);
    expect((await pago(store, 'u1', SAME_EVENING, settings)).counted).toBe(false);
  });

  it('shows an earlier season again when the season is set back, with nothing lost', async () => {
    const store = memoryStore();
    await pago(store, 'u1', MORNING);
    await pago(store, 'u2', MORNING, { season: 2 });
    const back = await pago(store, 'u1', SAME_EVENING);
    expect(back.counted).toBe(false);
    expect(await pointsOf(store, 'u1', 1)).toBe(1);
    expect(await pointsOf(store, 'u2', 2)).toBe(1);
  });
});

describe('configuration as the SDK delivers it', () => {
  const OTHER = '876543210987654321';

  it('applies a live edit and a guild override without touching other guilds', async () => {
    const config = await manifestConfig();
    expect(config.forGuild(GUILD)).toEqual(DEFAULTS);

    const pushed = config.validate({
      version: 1,
      global: { pointLabelSingular: 'treino', pointLabelPlural: 'treinos' },
      guilds: {
        [GUILD]: {
          pointsPerCheckin: 2,
          // A guild override replaces the whole embed, so it carries every key.
          pagoEmbed: { ...DEFAULTS.pagoEmbed, title: 'Só aqui' },
          season: 3,
          adjustments: [{ userId: MEMBER, points: 4, season: 3, reason: 'bônus' }],
        },
      },
    });
    expect(pushed.ok).toBe(true);
    if (!pushed.ok) return;
    await config.apply(pushed.payload);

    const store = memoryStore();
    const here = counted(
      await runPago({
        store,
        guildId: GUILD,
        userId: MEMBER,
        now: MORNING,
        settings: config.forGuild(GUILD),
      }),
    );
    expect(here.season).toBe(3);
    expect(here.embed.title).toBe('Só aqui');
    // The guild inherits the global labels and adds its own points, season and adjustment.
    expect(here.content).toContain('**+2**');
    expect(here.content).toContain('**6 treinos**');
    expect(await pointsOf(store, MEMBER, 3, GUILD)).toBe(2);

    const there = counted(
      await runPago({
        store,
        guildId: OTHER,
        userId: MEMBER,
        now: MORNING,
        settings: config.forGuild(OTHER),
      }),
    );
    expect(there.season).toBe(1);
    expect(there.embed).toEqual(buildPagoEmbed(DEFAULTS.pagoEmbed, MORNING));
    expect(there.embed).not.toHaveProperty('title');
    expect(there.content).toContain('**1 treino**');
    expect(await pointsOf(store, MEMBER, 1, OTHER)).toBe(1);
  });

  it('fills the nested defaults of a partial global pagoEmbed, which is still a whole embed', async () => {
    const config = await manifestConfig();
    const pushed = config.validate({
      version: 1,
      global: { pagoEmbed: { title: 'Global' } },
      guilds: {},
    });
    expect(pushed.ok, pushed.ok ? '' : JSON.stringify(pushed.reasons)).toBe(true);
    if (!pushed.ok) return;
    await config.apply(pushed.payload);
    expect(config.global.pagoEmbed).toEqual({ ...DEFAULTS.pagoEmbed, title: 'Global' });
    const result = await runPago({
      store: memoryStore(),
      guildId: GUILD,
      userId: MEMBER,
      now: MORNING,
      settings: config.forGuild(GUILD),
    });
    expect(result).toMatchObject({
      counted: true,
      embed: { title: 'Global', description: 'Pagou o treino!' },
    });
  });

  it('accepts a guild pagoEmbed that carries every key, and sends its description as written', async () => {
    const config = await manifestConfig();
    const pagoEmbed = {
      ...DEFAULTS.pagoEmbed,
      title: 'Aqui',
      description: 'Hoje: <@111> às <t:1765195200:R> {user}',
    };
    const pushed = config.validate({ version: 1, global: {}, guilds: { [GUILD]: { pagoEmbed } } });
    expect(pushed.ok, pushed.ok ? '' : JSON.stringify(pushed.reasons)).toBe(true);
    if (!pushed.ok) return;
    await config.apply(pushed.payload);
    const result = counted(
      await runPago({
        store: memoryStore(),
        guildId: GUILD,
        userId: MEMBER,
        now: MORNING,
        settings: config.forGuild(GUILD),
      }),
    );
    expect(result.embed.title).toBe('Aqui');
    expect(result.embed.description).toBe('Hoje: <@111> às <t:1765195200:R> {user}');
  });

  it('rejects values the manifest does not allow', async () => {
    const config = await manifestConfig();
    const entry = { userId: MEMBER, points: 1, season: 1, reason: '' };
    const embed = DEFAULTS.pagoEmbed;
    const bad: Record<string, unknown>[] = [
      { dayStartHour: 24 },
      { pointsPerCheckin: 0 },
      { rankingSize: 26 },
      { pagoEmbed: { ...embed, color: 'green' } },
      { pagoEmbed: { ...embed, title: '   ' } },
      { pagoEmbed: { ...embed, title: 'x'.repeat(257) } },
      { pagoEmbed: { ...embed, description: '   ' } },
      { pagoEmbed: { ...embed, url: 'javascript:alert(1)' } },
      { pagoEmbed: { ...embed, thumbnailUrl: 'ftp://exemplo.com/a.png' } },
      { pagoEmbed: { ...embed, author: { ...embed.author, name: '  ' } } },
      { pagoEmbed: { ...embed, footer: { text: 'x'.repeat(501), iconUrl: '' } } },
      { pagoEmbed: { ...embed, fields: [{ name: ' ', value: 'valor', inline: false }] } },
      {
        pagoEmbed: {
          ...embed,
          fields: Array.from({ length: 6 }, () => ({ name: 'n', value: 'v', inline: false })),
        },
      },
      { pagoEmbed: { ...embed, extra: true } },
      { timezone: 'Mars/Olympus' },
      { season: 0 },
      { adjustments: [{ ...entry, userId: '@alguem' }] },
      { adjustments: [{ ...entry, points: 1001 }] },
      { adjustments: [{ ...entry, season: 0 }] },
      { adjustments: [{ userId: MEMBER, points: 1 }] },
      // No season: a new entry has none until the operator states it.
      { adjustments: [{ userId: MEMBER, points: 1, reason: '' }] },
      { adjustments: [{ ...entry, extra: true }] },
    ];
    for (const global of bad) {
      expect(config.validate({ version: 1, global, guilds: {} }).ok, JSON.stringify(global)).toBe(
        false,
      );
    }
    const valid = [
      { pagoEmbed: { ...embed, footer: { text: '', iconUrl: '' } } },
      { pagoEmbed: { ...embed, description: '', timestamp: true } },
      { pagoEmbed: { ...embed, description: '<@111> <t:1765195200:R> {ranking}' } },
      {
        pagoEmbed: {
          ...embed,
          url: 'https://exemplo.com/',
          author: { name: 'Pago', url: '', iconUrl: 'https://exemplo.com/i.png' },
          fields: [{ name: 'Regra', value: 'Um por dia', inline: true }],
        },
      },
      { adjustments: [entry] },
      { adjustments: [] },
    ];
    for (const global of valid) {
      expect(config.validate({ version: 1, global, guilds: {} }).ok, JSON.stringify(global)).toBe(
        true,
      );
    }
  });

  it('has the image defaults the manifest states', () => {
    expect(DEFAULTS.imageTheme).toBe('night');
    expect(DEFAULTS.imageCooldownSeconds).toBe(10);
    expect(DEFAULTS.statsEphemeral).toBe(false);
    expect(DEFAULTS.rankingEphemeral).toBe(false);
  });

  it('applies a live edit of the image fields to every guild that inherits them', async () => {
    const config = await manifestConfig();
    const pushed = config.validate({
      version: 1,
      global: {
        imageTheme: 'day',
        imageCooldownSeconds: 0,
        statsEphemeral: true,
        rankingEphemeral: true,
      },
      guilds: {},
    });
    expect(pushed.ok, pushed.ok ? '' : JSON.stringify(pushed.reasons)).toBe(true);
    if (!pushed.ok) return;
    await config.apply(pushed.payload);
    for (const guildId of [GUILD, OTHER]) {
      expect(config.forGuild(guildId)).toMatchObject({
        imageTheme: 'day',
        imageCooldownSeconds: 0,
        statsEphemeral: true,
        rankingEphemeral: true,
      });
    }
  });

  it('lets a guild override one image field without touching other guilds', async () => {
    const config = await manifestConfig();
    const pushed = config.validate({
      version: 1,
      global: { imageTheme: 'day' },
      guilds: {
        [GUILD]: { imageTheme: 'night', rankingEphemeral: true, imageCooldownSeconds: 60 },
      },
    });
    expect(pushed.ok, pushed.ok ? '' : JSON.stringify(pushed.reasons)).toBe(true);
    if (!pushed.ok) return;
    await config.apply(pushed.payload);
    expect(config.forGuild(GUILD)).toMatchObject({
      imageTheme: 'night',
      imageCooldownSeconds: 60,
      statsEphemeral: false,
      rankingEphemeral: true,
    });
    expect(config.forGuild(OTHER)).toMatchObject({
      imageTheme: 'day',
      imageCooldownSeconds: 10,
      statsEphemeral: false,
      rankingEphemeral: false,
    });
  });
});

describe('buildCommands', () => {
  it('registers /pago, /stats and /ranking for every member and no operator command', () => {
    // What Discord receives, read back as plain JSON.
    const commands = JSON.parse(JSON.stringify(buildCommands())) as {
      name: string;
      default_member_permissions?: string | null;
      options?: unknown[];
    }[];
    expect(commands.map((command) => command.name)).toEqual(['pago', 'stats', 'ranking']);
    // Operators configure the bot in the Control Center: no command is gated
    // on a permission, and none takes options that could carry settings.
    for (const command of commands) {
      expect(command.default_member_permissions ?? null).toBeNull();
      expect(command.options ?? []).toEqual([]);
    }
  });

  it("keeps every description within Discord's 100 characters", () => {
    const commands = JSON.parse(JSON.stringify(buildCommands())) as {
      name: string;
      description: string;
    }[];
    for (const command of commands) {
      expect(command.description.length, command.name).toBeLessThanOrEqual(100);
    }
  });
});

describe('showFigure (D-50)', () => {
  it('is on by default, guild-scoped, and sits in the /ranking and /stats group after imageTheme', async () => {
    const manifest = JSON.parse(
      await readFile(new URL('../bot.manifest.json', import.meta.url), 'utf8'),
    ) as { configSchema: { properties: Record<string, unknown> } };
    expect(manifest.configSchema.properties['showFigure']).toMatchObject({
      'x-scope': 'guild',
      type: 'boolean',
      default: true,
      'x-ui': { group: '/ranking and /stats', order: 2 },
    });
    expect(DEFAULTS.showFigure).toBe(true);
  });
});

describe('runPago scoring (P1)', () => {
  // 2026-12-07 is a Monday; the weekend is folga under the defaults.
  const MON = new Date('2026-12-07T15:00:00Z');
  const TUE = new Date('2026-12-08T15:00:00Z');
  const WED = new Date('2026-12-09T15:00:00Z');
  const FRI = new Date('2026-12-11T15:00:00Z');
  const NEXT_MON = new Date('2026-12-14T15:00:00Z');

  it('shows the streak and the multiplier of a check-in in the public reply', async () => {
    const store = memoryStore();
    await pago(store, 'u1', MON);
    await pago(store, 'u1', TUE);
    const wed = await pago(store, 'u1', WED);
    expect(wed.content.split('\n')).toEqual([
      '✅ **+2** · 3 treinos seguidos · x2. Você agora tem **4 pontos** no ranking.',
      'Próximo: x3 no 5º treino seguido.',
    ]);
  });

  it('gives a private penalty line after a weekday break, with the points it cost', async () => {
    const store = memoryStore();
    await pago(store, 'u1', MON);
    await pago(store, 'u1', TUE);
    await pago(store, 'u1', WED);
    // Thursday is missed: the run of 3 breaks and costs the bonus of Wednesday (1).
    const friday = counted(await pago(store, 'u1', FRI));
    expect(friday.privateContent).toBe(
      '🔁 Nova sequência começando. A de 3 treinos seguidos terminou (-1).',
    );
    // Mon, Tue and Wed earned 4; the penalty costs 1; Friday adds 1.
    expect(friday.content.split('\n')[0]).toBe(
      '✅ **+1** · 1 treino seguido · x1. Você agora tem **4 pontos** no ranking.',
    );
  });

  it('gives no private line when the gap had no break that cost points', async () => {
    const store = memoryStore();
    await pago(store, 'u1', MON);
    const tue = counted(await pago(store, 'u1', TUE));
    expect(tue.privateContent).toBe('');
  });

  it('gives no private line after a weekend folga: there is no rest notice', async () => {
    const store = memoryStore();
    await pago(store, 'u1', FRI);
    const mon = counted(await pago(store, 'u1', NEXT_MON));
    expect(mon.privateContent).toBe('');
    // The folga kept the run going.
    expect(mon.content).toContain('· 2 treinos seguidos ·');
  });

  it('answers a repeat with the fixed text only, whatever the run', async () => {
    const store = memoryStore();
    await pago(store, 'u1', MON);
    await pago(store, 'u1', TUE);
    await pago(store, 'u1', WED);
    await pago(store, 'u1', FRI);
    const again = await pago(store, 'u1', FRI);
    expect(again).toEqual({ counted: false, day: '2026-12-11', season: 1, content: REPEAT_TEXT });
    expect(await pointsOf(store, 'u1')).toBe(5);
  });

  it('counts one check-in when the same member races, and prices it as a lone call would', async () => {
    const seeded = async (): Promise<MemoryStore> => {
      const store = memoryStore();
      // Friday, then Monday after a weekend folga: the run is 2 when Tuesday is priced.
      await pago(store, 'u1', new Date('2026-12-04T15:00:00Z'));
      await pago(store, 'u1', MON);
      return store;
    };
    const TUESDAY = new Date('2026-12-08T15:00:00Z');

    const raced = await seeded();
    const results = await Promise.all([1, 2, 3].map(() => pago(raced, 'u1', TUESDAY)));
    expect(results.filter((result) => result.counted)).toHaveLength(1);

    const alone = await seeded();
    await pago(alone, 'u1', TUESDAY);
    const stored = (store: MemoryStore) =>
      store.loadSeasonRows('g', 1).then((rows) => rows.filter((row) => row.day === '2026-12-08'));
    const [racedRow] = await stored(raced);
    const [aloneRow] = await stored(alone);
    expect(racedRow).toMatchObject({ points: 2, multiplier: 2, atRisk: 1, restMask: 96 });
    expect(racedRow).toEqual(aloneRow);
  });

  it('leaves no placeholder in any reply, whatever the labels say', async () => {
    const labels = { pointLabelSingular: '$& $1 ✓', pointLabelPlural: "$' $` 🏋️" };
    const store = memoryStore();
    const results: PagoResult[] = [];
    for (const now of [MON, TUE, WED, FRI, FRI, NEXT_MON]) {
      results.push(await pago(store, 'u1', now, labels));
    }
    for (const result of results) {
      const texts = result.counted
        ? [result.content, result.privateContent, result.embed.description ?? '']
        : [result.content];
      for (const text of texts) expect(text).not.toContain('{');
    }
    // The labels are copied as written, never read as replacement patterns.
    expect(results[2]?.content).toContain("**4 $' $` 🏋️**");
  });
});

describe('runPago announces the career badge tiers it reaches (P3, D-52)', () => {
  /** Noon (09:00 in São Paulo) on the given day of December 2026. */
  const at = (dayOfMonth: number, hour = 12) => new Date(Date.UTC(2026, 11, dayOfMonth, hour));
  const ANNOUNCE = '🏅 Nova conquista:';

  /** Check in on consecutive days 8, 9, ... so the run and the treinos grow together. */
  async function checkInDays(
    store: CheckinStore,
    count: number,
    settings: Partial<BotConfig> = {},
  ): Promise<PagoResult> {
    let last = await pago(store, 'u1', at(8), settings);
    for (let i = 1; i < count; i++) {
      last = await pago(store, 'u1', at(8 + i), settings);
    }
    return last;
  }

  it('announces the 10 treinos tier on the 10th distinct day and nothing on the 11th', async () => {
    const store = memoryStore();
    const ninth = await checkInDays(store, 9);
    expect(ninth.content).not.toContain(ANNOUNCE);
    const tenth = await pago(store, 'u1', at(17));
    // Day 10 of the run; the streak tier (7) came on day 7 and is not repeated here.
    expect(tenth.content.split('\n').at(-1)).toBe('🏅 Nova conquista: 10 treinos (bronze)!');
    const eleventh = await pago(store, 'u1', at(18));
    expect(eleventh.counted).toBe(true);
    expect(eleventh.content).not.toContain(ANNOUNCE);
  });

  it('writes the whole reply of the 10th check-in: counted line, cap line, badge line', async () => {
    const store = memoryStore();
    await checkInDays(store, 9);
    const tenth = counted(await pago(store, 'u1', at(17)));
    // Points 1+1+2+2+3·6 = 24 across the ten check-ins at the default steps.
    expect(tenth.content.split('\n')).toEqual([
      '✅ **+3** · 10 treinos seguidos · x3. Você agora tem **24 pontos** no ranking.',
      'Multiplicador máximo (x3).',
      '🏅 Nova conquista: 10 treinos (bronze)!',
    ]);
    expect(tenth.privateContent).toBe('');
  });

  it('announces the streak tier when the career run reaches 7', async () => {
    const store = memoryStore();
    const sixth = await checkInDays(store, 6);
    expect(sixth.content).not.toContain(ANNOUNCE);
    const seventh = await pago(store, 'u1', at(14));
    expect(seventh.content).toContain('🏅 Nova conquista: sequência máxima de 7 (bronze)!');
    expect(seventh.content).not.toContain('10 treinos');
  });

  it('announces nothing on a repeat /pago, even on the day a tier was reached', async () => {
    const store = memoryStore();
    await checkInDays(store, 10);
    // Same local day as the 17th: 17:00 in São Paulo.
    const again = await pago(store, 'u1', at(17, 20));
    expect(again.counted).toBe(false);
    expect(again.content).toBe(REPEAT_TEXT);
  });

  it('does not re-announce on a season-change check-in on a day already in the career', async () => {
    const store = memoryStore();
    await checkInDays(store, 10);
    // The 17th is already a career day; season 2 counts it again without adding a day.
    const next = await pago(store, 'u1', at(17, 20), { season: 2 });
    expect(next.counted).toBe(true);
    expect(next.content).not.toContain(ANNOUNCE);
  });
});

describe('pagoEmbed (docs/16 section 2.1)', () => {
  // A nested object's default is the defaults of its keys, so the two cannot drift.
  function defaultOf(node: SchemaNode): unknown {
    if (node.properties === undefined) return node.default;
    return Object.fromEntries(
      Object.entries(node.properties).map(([key, child]) => [key, defaultOf(child)]),
    );
  }

  it('has defaults equal to the values of each key, and to the defaults the code starts from', async () => {
    const embed = (await manifestFile()).configSchema.properties['pagoEmbed'];
    expect(embed).toBeDefined();
    expect(defaultOf(embed ?? {})).toEqual(embed?.default);
    expect(DEFAULTS.pagoEmbed).toEqual(embed?.default);
    expect(DEFAULTS.pagoEmbed.description).toBe('Pagou o treino!');
  });

  it('rejects a guild override that leaves a key out', async () => {
    const config = await manifestConfig();
    const without = (object: object, key: string): Record<string, unknown> =>
      Object.fromEntries(Object.entries(object).filter(([name]) => name !== key));
    const withoutKey = (drop: string, nested?: 'author' | 'footer'): Record<string, unknown> =>
      nested === undefined
        ? without(DEFAULTS.pagoEmbed, drop)
        : { ...DEFAULTS.pagoEmbed, [nested]: without(DEFAULTS.pagoEmbed[nested], drop) };
    const overrides: Record<string, unknown>[] = [
      { title: 'x' },
      ...Object.keys(DEFAULTS.pagoEmbed).map((key) => withoutKey(key)),
      ...Object.keys(DEFAULTS.pagoEmbed.author).map((key) => withoutKey(key, 'author')),
      ...Object.keys(DEFAULTS.pagoEmbed.footer).map((key) => withoutKey(key, 'footer')),
    ];
    for (const pagoEmbed of overrides) {
      const pushed = config.validate({
        version: 1,
        global: {},
        guilds: { [GUILD]: { pagoEmbed } },
      });
      expect(pushed.ok, JSON.stringify(pagoEmbed)).toBe(false);
    }
  });

  it('rejects a whitespace-only description and accepts an empty one', async () => {
    const config = await manifestConfig();
    const check = (description: string) =>
      config.validate({
        version: 1,
        global: {},
        guilds: { [GUILD]: { pagoEmbed: { ...DEFAULTS.pagoEmbed, description } } },
      }).ok;
    expect(check('   ')).toBe(false);
    expect(check('\n\t')).toBe(false);
    expect(check('')).toBe(true);
  });
});
