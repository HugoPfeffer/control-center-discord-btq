import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { buildCommands } from '../src/commands.js';
import type { BotConfig } from '../src/config.generated.js';
import { runPago, type PagoResult } from '../src/pago.js';
import type { CheckinStore } from '../src/store.js';
import type { MemoryStore } from './helpers.js';
import { manifestConfig, memoryStore } from './helpers.js';

const DEFAULTS = (await manifestConfig()).defaults();
const MORNING = new Date('2026-12-08T12:00:00Z');
const SAME_EVENING = new Date('2026-12-09T01:00:00Z'); // 22:00 on the 8th in São Paulo
const AFTER_MIDNIGHT = new Date('2026-12-09T04:30:00Z'); // 01:30 on the 9th in São Paulo
const NEXT_DAY = new Date('2026-12-09T12:00:00Z');

function pago(
  store: CheckinStore,
  userId: string,
  now: Date,
  overrides: Partial<BotConfig> = {},
  guildId = 'g',
) {
  return runPago({ store, guildId, userId, now, settings: { ...DEFAULTS, ...overrides } });
}

const adjustment = (userId: string, points: number, season = 1) => ({
  userId,
  points,
  season,
  reason: 'test',
});

describe('runPago on the manifest defaults', () => {
  it('counts the first /pago of the day and shows the ranking', async () => {
    const result = await pago(memoryStore(), 'u1', MORNING);
    expect(result.counted).toBe(true);
    expect(result.day).toBe('2026-12-08');
    expect(result.season).toBe(1);
    expect(result.content).toContain('**1 ponto**');
    expect(result.embed.description).toBe('🥇 <@u1> — **1 ponto**');
  });

  it('does not count a second /pago on the same local day, but still shows the ranking', async () => {
    const store = memoryStore();
    await pago(store, 'u1', MORNING);
    const again = await pago(store, 'u1', SAME_EVENING);
    expect(again.counted).toBe(false);
    expect(again.content).toContain('não conta pontos');
    expect(again.embed.description).toBe('🥇 <@u1> — **1 ponto**');
  });

  it('counts again on the next local day', async () => {
    const store = memoryStore();
    await pago(store, 'u1', MORNING);
    const next = await pago(store, 'u1', NEXT_DAY);
    expect(next.counted).toBe(true);
    expect(next.embed.description).toBe('🥇 <@u1> — **2 pontos**');
  });

  it('ranks every member of the guild and keeps guilds apart', async () => {
    const store = memoryStore();
    await pago(store, 'u1', MORNING);
    await pago(store, 'u1', NEXT_DAY);
    await pago(store, 'u9', NEXT_DAY, {}, 'other');
    const result = await pago(store, 'u2', NEXT_DAY);
    expect(result.embed.description.split('\n')).toEqual([
      '🥇 <@u1> — **2 pontos**',
      '🥈 <@u2> — **1 ponto**',
    ]);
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

  it('gives a check-in the points configured when it was made, and keeps them', async () => {
    const store = memoryStore();
    await pago(store, 'u1', MORNING, { pointsPerCheckin: 3 });
    const next = await pago(store, 'u1', NEXT_DAY, { pointsPerCheckin: 1 });
    expect(next.embed.description).toBe('🥇 <@u1> — **4 pontos**');
  });

  it('adds the configured adjustments to the totals it reports', async () => {
    const store = memoryStore();
    await pago(store, 'u1', MORNING);
    const result = await pago(store, 'u2', MORNING, {
      adjustments: [adjustment('u1', 5), adjustment('u2', -1), adjustment('u3', 2)],
    });
    expect(result.content).toContain('**0 pontos**');
    expect(result.embed.description.split('\n')).toEqual([
      '🥇 <@u1> — **6 pontos**',
      '🥈 <@u3> — **2 pontos**',
      '🥉 <@u2> — **0 pontos**',
    ]);
  });

  it('starts from zero when the season is raised and lets the same day count again', async () => {
    const store = memoryStore();
    await pago(store, 'u1', MORNING);
    const settings = {
      season: 2,
      embed: { ...DEFAULTS.embed, title: 'Temporada {season}' },
      // Belongs to season 1, so it does not follow the member into season 2.
      adjustments: [adjustment('u1', 10, 1)],
    };
    const result = await pago(store, 'u1', SAME_EVENING, settings);
    expect(result.counted).toBe(true);
    expect(result.season).toBe(2);
    expect(result.embed.title).toBe('Temporada 2');
    expect(result.embed.description).toBe('🥇 <@u1> — **1 ponto**');
    expect((await pago(store, 'u1', SAME_EVENING, settings)).counted).toBe(false);
  });

  it('shows an earlier season again when the season is set back, with nothing lost', async () => {
    const store = memoryStore();
    await pago(store, 'u1', MORNING);
    await pago(store, 'u2', MORNING, { season: 2 });
    const back = await pago(store, 'u1', SAME_EVENING, { adjustments: [adjustment('u1', 10, 1)] });
    expect(back.counted).toBe(false);
    expect(back.embed.description).toBe('🥇 <@u1> — **11 pontos**');
  });
});

describe('configuration as the SDK delivers it', () => {
  const GUILD = '123456789012345678';
  const OTHER = '876543210987654321';
  const MEMBER = '111111111111111111';

  it('applies a live edit and a guild override without touching other guilds', async () => {
    const config = await manifestConfig();
    expect(config.forGuild(GUILD)).toEqual(DEFAULTS);

    const pushed = config.validate({
      version: 1,
      global: { pointLabelSingular: 'ponto', pointLabelPlural: 'pontos' },
      guilds: {
        [GUILD]: {
          pointsPerCheckin: 2,
          // A guild override replaces the whole embed, so it carries every key.
          embed: { ...DEFAULTS.embed, title: 'Só aqui' },
          season: 3,
          adjustments: [{ userId: MEMBER, points: 4, season: 3, reason: 'bônus' }],
        },
      },
    });
    expect(pushed.ok).toBe(true);
    if (!pushed.ok) return;
    await config.apply(pushed.payload);

    const store = memoryStore();
    const here = await runPago({
      store,
      guildId: GUILD,
      userId: MEMBER,
      now: MORNING,
      settings: config.forGuild(GUILD),
    });
    expect(here.season).toBe(3);
    expect(here.embed.title).toBe('Só aqui');
    // The guild inherits the global labels and adds its own points, season and adjustment.
    expect(here.embed.description).toBe(`🥇 <@${MEMBER}> — **6 pontos**`);

    const there = await runPago({
      store,
      guildId: OTHER,
      userId: MEMBER,
      now: MORNING,
      settings: config.forGuild(OTHER),
    });
    expect(there.season).toBe(1);
    expect(there.embed.title).toBe(DEFAULTS.embed.title);
    expect(there.embed.description).toBe(`🥇 <@${MEMBER}> — **1 ponto**`);
  });

  it('rejects a guild embed that leaves out a key, since guild overrides get no defaults', async () => {
    const config = await manifestConfig();
    const without = (object: object, key: string): Record<string, unknown> =>
      Object.fromEntries(Object.entries(object).filter(([name]) => name !== key));
    const withoutKey = (drop: string, nested?: 'author' | 'footer'): Record<string, unknown> =>
      nested === undefined
        ? without(DEFAULTS.embed, drop)
        : { ...DEFAULTS.embed, [nested]: without(DEFAULTS.embed[nested], drop) };
    const overrides: Record<string, unknown>[] = [
      { title: 'x' },
      withoutKey('description'),
      withoutKey('fields'),
      withoutKey('timestamp'),
      withoutKey('author'),
      withoutKey('footer'),
      withoutKey('name', 'author'),
      withoutKey('iconUrl', 'footer'),
    ];
    for (const embed of overrides) {
      const pushed = config.validate({ version: 1, global: {}, guilds: { [GUILD]: { embed } } });
      expect(pushed.ok, JSON.stringify(embed)).toBe(false);
    }
  });

  it('fills the nested defaults of a partial global embed, which is still a whole embed', async () => {
    const config = await manifestConfig();
    const pushed = config.validate({
      version: 1,
      global: { embed: { title: 'Global' } },
      guilds: {},
    });
    expect(pushed.ok, pushed.ok ? '' : JSON.stringify(pushed.reasons)).toBe(true);
    if (!pushed.ok) return;
    await config.apply(pushed.payload);
    expect(config.global.embed).toEqual({ ...DEFAULTS.embed, title: 'Global' });
    const result = await runPago({
      store: memoryStore(),
      guildId: GUILD,
      userId: MEMBER,
      now: MORNING,
      settings: config.forGuild(GUILD),
    });
    expect(result.embed.title).toBe('Global');
    expect(result.embed.description).toBe(`🥇 <@${MEMBER}> — **1 ponto**`);
  });

  it('accepts a guild embed that carries every key, and shows its own description', async () => {
    const config = await manifestConfig();
    const embed = { ...DEFAULTS.embed, title: 'Aqui', description: 'Hoje: {ranking}' };
    const pushed = config.validate({ version: 1, global: {}, guilds: { [GUILD]: { embed } } });
    expect(pushed.ok, pushed.ok ? '' : JSON.stringify(pushed.reasons)).toBe(true);
    if (!pushed.ok) return;
    await config.apply(pushed.payload);
    const result = await runPago({
      store: memoryStore(),
      guildId: GUILD,
      userId: MEMBER,
      now: MORNING,
      settings: config.forGuild(GUILD),
    });
    expect(result.embed.title).toBe('Aqui');
    expect(result.embed.description).toBe(`Hoje: 🥇 <@${MEMBER}> — **1 ponto**`);
  });

  it('rejects values the manifest does not allow', async () => {
    const config = await manifestConfig();
    const entry = { userId: MEMBER, points: 1, season: 1, reason: '' };
    const bad: Record<string, unknown>[] = [
      { dayStartHour: 24 },
      { pointsPerCheckin: 0 },
      { rankingSize: 26 },
      { embed: { ...DEFAULTS.embed, color: 'green' } },
      { embed: { ...DEFAULTS.embed, title: '   ' } },
      { embed: { ...DEFAULTS.embed, title: 'x'.repeat(257) } },
      // The ranking must appear exactly once in the description.
      { embed: { ...DEFAULTS.embed, description: 'sem ranking' } },
      { embed: { ...DEFAULTS.embed, description: '{ranking} e {ranking}' } },
      { embed: { ...DEFAULTS.embed, url: 'javascript:alert(1)' } },
      { embed: { ...DEFAULTS.embed, thumbnailUrl: 'ftp://exemplo.com/a.png' } },
      { embed: { ...DEFAULTS.embed, author: { ...DEFAULTS.embed.author, name: '  ' } } },
      { embed: { ...DEFAULTS.embed, footer: { text: 'x'.repeat(501), iconUrl: '' } } },
      {
        embed: {
          ...DEFAULTS.embed,
          fields: [{ name: ' ', value: 'valor', inline: false }],
        },
      },
      {
        embed: {
          ...DEFAULTS.embed,
          fields: Array.from({ length: 6 }, () => ({ name: 'n', value: 'v', inline: false })),
        },
      },
      { embed: { ...DEFAULTS.embed, extra: true } },
      { countedMessage: '\n' },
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
      { embed: { ...DEFAULTS.embed, footer: { text: '', iconUrl: '' } } },
      { embed: { ...DEFAULTS.embed, description: 'Antes {ranking} depois', timestamp: true } },
      {
        embed: {
          ...DEFAULTS.embed,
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
  it('is on by default, guild-scoped, and sits in the Images group after the others', async () => {
    const manifest = JSON.parse(
      await readFile(new URL('../bot.manifest.json', import.meta.url), 'utf8'),
    ) as { configSchema: { properties: Record<string, unknown> } };
    expect(manifest.configSchema.properties['showFigure']).toMatchObject({
      'x-scope': 'guild',
      type: 'boolean',
      default: true,
      'x-ui': { group: 'Images', order: 5 },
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
    expect(wed.content).toContain('**+2** · 3 treinos seguidos · x2');
    expect(wed.content.split('\n')[1]).toBe('Próximo: x3 no 5º treino seguido.');
  });

  it('gives a private penalty line after a weekday break, with the points it cost', async () => {
    const store = memoryStore();
    await pago(store, 'u1', MON);
    await pago(store, 'u1', TUE);
    await pago(store, 'u1', WED);
    // Thursday is missed: the run of 3 breaks and costs the bonus of Wednesday (1).
    const friday = await pago(store, 'u1', FRI);
    expect(friday.counted).toBe(true);
    expect(friday.privateContent).toBe(
      '🔁 Nova sequência começando. A de 3 treinos seguidos terminou (-1).',
    );
    // Mon, Tue and Wed earned 4; the penalty costs 1; Friday adds 1.
    expect(friday.embed.description).toBe('🥇 <@u1> — **4 pontos**');
  });

  it('gives no private line when the gap had no break that cost points', async () => {
    const store = memoryStore();
    await pago(store, 'u1', MON);
    const tue = await pago(store, 'u1', TUE);
    expect(tue.privateContent).toBe('');
  });

  it('gives the rest line for a weekend folga only when the operator wrote one', async () => {
    const store = memoryStore();
    await pago(store, 'u1', FRI);
    const mon = await pago(store, 'u1', NEXT_MON, { restMessage: 'Fim de semana de folga.' });
    expect(mon.privateContent).toBe('Fim de semana de folga.');
    const quiet = await pago(memoryStore(), 'u2', MON);
    expect(quiet.privateContent).toBe('');
  });

  it('describes today stored check-in on a repeat, with no private line', async () => {
    const store = memoryStore();
    await pago(store, 'u1', MON);
    await pago(store, 'u1', TUE);
    await pago(store, 'u1', WED);
    await pago(store, 'u1', FRI);
    const settings = { repeatMessage: 'R {gained} x{multiplier} {streak} {week}' };
    const again = await pago(store, 'u1', FRI, settings);
    expect(again.counted).toBe(false);
    expect(again.privateContent).toBe('');
    // Friday was worth 1 at x1, the run is 1 after the break, and four days are in the week.
    expect(again.content).toBe('R 1 x1 1 4/7');
    expect(again.embed.description).toBe('🥇 <@u1> — **4 pontos**');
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
    expect(again.content).not.toContain(ANNOUNCE);
  });

  it('does not re-announce on a season-change check-in on a day already in the career', async () => {
    const store = memoryStore();
    await checkInDays(store, 10);
    // The 17th is already a career day; season 2 counts it again without adding a day.
    const next = await pago(store, 'u1', at(17, 20), { season: 2 });
    expect(next.counted).toBe(true);
    expect(next.content).not.toContain(ANNOUNCE);
  });

  it('drops the achievement line when achievementMessage is empty', async () => {
    const store = memoryStore();
    await checkInDays(store, 9, { achievementMessage: '' });
    const tenth = await pago(store, 'u1', at(17), { achievementMessage: '' });
    expect(tenth.content).not.toContain(ANNOUNCE);
    // The counted line and the cap line only: the default would add a third.
    const withDefault = await pago(memoryStore(), 'u1', at(17));
    expect(withDefault.content.split('\n')).toHaveLength(2);
  });

  it('fills {user}, {total} and {season} in a custom achievement line', async () => {
    const store = memoryStore();
    const settings = {
      achievementMessage: '{user} chegou a {achievement}: {total}, temporada {season}.',
    };
    await checkInDays(store, 9, settings);
    const tenth = await pago(store, 'u1', at(17), settings);
    // Points 1+1+2+2+3·6 = 24 across the ten check-ins at the default steps.
    expect(tenth.content.split('\n').at(-1)).toBe(
      '<@u1> chegou a 10 treinos (bronze): 24 pontos, temporada 1.',
    );
  });
});
