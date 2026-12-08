import { describe, expect, it } from 'vitest';
import type { BotConfig } from '../src/config.generated.js';
import { runPago } from '../src/pago.js';
import type { CheckinStore } from '../src/store.js';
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

describe('runPago on the manifest defaults', () => {
  it('counts the first /pago of the day and shows the ranking', async () => {
    const result = await pago(memoryStore(), 'u1', MORNING);
    expect(result.counted).toBe(true);
    expect(result.day).toBe('2026-12-08');
    expect(result.season).toBe(1);
    expect(result.content).toContain('**1 treino**');
    expect(result.embed.description).toBe('🥇 <@u1> — **1 treino**');
  });

  it('does not count a second /pago on the same local day, but still shows the ranking', async () => {
    const store = memoryStore();
    await pago(store, 'u1', MORNING);
    const again = await pago(store, 'u1', SAME_EVENING);
    expect(again.counted).toBe(false);
    expect(again.content).toContain('não conta pontos');
    expect(again.embed.description).toBe('🥇 <@u1> — **1 treino**');
  });

  it('counts again on the next local day', async () => {
    const store = memoryStore();
    await pago(store, 'u1', MORNING);
    const next = await pago(store, 'u1', NEXT_DAY);
    expect(next.counted).toBe(true);
    expect(next.embed.description).toBe('🥇 <@u1> — **2 treinos**');
  });

  it('ranks every member of the guild and keeps guilds apart', async () => {
    const store = memoryStore();
    await pago(store, 'u1', MORNING);
    await pago(store, 'u1', NEXT_DAY);
    await pago(store, 'u9', NEXT_DAY, {}, 'other');
    const result = await pago(store, 'u2', NEXT_DAY);
    expect(result.embed.description.split('\n')).toEqual([
      '🥇 <@u1> — **2 treinos**',
      '🥈 <@u2> — **1 treino**',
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
    expect(next.embed.description).toBe('🥇 <@u1> — **4 treinos**');
  });

  it('counts adjustments into the total it reports', async () => {
    const store = memoryStore();
    await store.addAdjustment({
      guildId: 'g',
      userId: 'u1',
      points: 5,
      reason: '',
      createdBy: 'admin',
    });
    const result = await pago(store, 'u1', MORNING);
    expect(result.content).toContain('**6 treinos**');
  });

  it('starts from zero in a new season and lets the same day count again', async () => {
    const store = memoryStore();
    await pago(store, 'u1', MORNING);
    await store.startSeason('g', 'admin');
    const result = await pago(store, 'u1', SAME_EVENING, { embedTitle: 'Temporada {season}' });
    expect(result.counted).toBe(true);
    expect(result.season).toBe(2);
    expect(result.embed.title).toBe('Temporada 2');
    expect(result.embed.description).toBe('🥇 <@u1> — **1 treino**');
  });
});

describe('configuration as the SDK delivers it', () => {
  const GUILD = '123456789012345678';
  const OTHER = '876543210987654321';

  it('applies a live edit and a guild override without touching other guilds', async () => {
    const config = await manifestConfig();
    expect(config.forGuild(GUILD)).toEqual(DEFAULTS);

    const pushed = config.validate({
      version: 1,
      global: { pointLabelSingular: 'ponto', pointLabelPlural: 'pontos' },
      guilds: { [GUILD]: { pointsPerCheckin: 2, embedTitle: 'Só aqui' } },
    });
    expect(pushed.ok).toBe(true);
    if (!pushed.ok) return;
    await config.apply(pushed.payload);

    const store = memoryStore();
    const here = await runPago({
      store,
      guildId: GUILD,
      userId: 'u1',
      now: MORNING,
      settings: config.forGuild(GUILD),
    });
    expect(here.embed.title).toBe('Só aqui');
    // The guild inherits the global labels and adds its own points.
    expect(here.embed.description).toBe('🥇 <@u1> — **2 pontos**');

    const there = await runPago({
      store,
      guildId: OTHER,
      userId: 'u1',
      now: MORNING,
      settings: config.forGuild(OTHER),
    });
    expect(there.embed.title).toBe(DEFAULTS.embedTitle);
    expect(there.embed.description).toBe('🥇 <@u1> — **1 ponto**');
  });

  it('rejects values the manifest does not allow', async () => {
    const config = await manifestConfig();
    const bad: Record<string, unknown>[] = [
      { dayStartHour: 24 },
      { pointsPerCheckin: 0 },
      { rankingSize: 26 },
      { embedColor: 'green' },
      { embedTitle: '' },
      { embedTitle: '   ' },
      { countedMessage: '\n' },
      { timezone: 'Mars/Olympus' },
    ];
    for (const global of bad) {
      expect(config.validate({ version: 1, global, guilds: {} }).ok, JSON.stringify(global)).toBe(
        false,
      );
    }
    expect(config.validate({ version: 1, global: { embedFooter: '' }, guilds: {} }).ok).toBe(true);
  });
});
