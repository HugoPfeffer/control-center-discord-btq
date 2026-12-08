import { describe, expect, it } from 'vitest';
import { runPago } from '../src/pago.js';
import type { CheckinStore } from '../src/store.js';

/** Same semantics as the SQL store: one check-in per guild, member and day; ties keep insertion order. */
function memoryStore(): CheckinStore {
  const seen = new Set<string>();
  const totals = new Map<string, Map<string, number>>();
  return {
    recordCheckin(guildId, userId, day) {
      const key = `${guildId}/${userId}/${day}`;
      if (seen.has(key)) return Promise.resolve(false);
      seen.add(key);
      const guild = totals.get(guildId) ?? new Map<string, number>();
      totals.set(guildId, guild);
      guild.set(userId, (guild.get(userId) ?? 0) + 1);
      return Promise.resolve(true);
    },
    loadRanking(guildId) {
      const rows = [...(totals.get(guildId) ?? [])].map(([userId, total]) => ({ userId, total }));
      return Promise.resolve(rows.sort((a, b) => b.total - a.total));
    },
  };
}

const TZ = 'America/Sao_Paulo';
const MORNING = new Date('2026-12-08T12:00:00Z');
const SAME_EVENING = new Date('2026-12-09T01:00:00Z'); // 22:00 on the 8th in São Paulo
const NEXT_DAY = new Date('2026-12-09T12:00:00Z');

describe('runPago', () => {
  it('counts the first /pago of the day and shows the ranking', async () => {
    const store = memoryStore();
    const result = await runPago({ store, guildId: 'g', userId: 'u1', now: MORNING, timeZone: TZ });
    expect(result.counted).toBe(true);
    expect(result.day).toBe('2026-12-08');
    expect(result.content).toContain('**1 treino**');
    expect(result.embed.description).toBe('🥇 <@u1> — **1 treino**');
  });

  it('does not count a second /pago on the same local day, but still shows the ranking', async () => {
    const store = memoryStore();
    await runPago({ store, guildId: 'g', userId: 'u1', now: MORNING, timeZone: TZ });
    const again = await runPago({
      store,
      guildId: 'g',
      userId: 'u1',
      now: SAME_EVENING,
      timeZone: TZ,
    });
    expect(again.counted).toBe(false);
    expect(again.content).toContain('não conta pontos');
    expect(again.embed.description).toBe('🥇 <@u1> — **1 treino**');
  });

  it('counts again on the next local day', async () => {
    const store = memoryStore();
    await runPago({ store, guildId: 'g', userId: 'u1', now: MORNING, timeZone: TZ });
    const next = await runPago({ store, guildId: 'g', userId: 'u1', now: NEXT_DAY, timeZone: TZ });
    expect(next.counted).toBe(true);
    expect(next.embed.description).toBe('🥇 <@u1> — **2 treinos**');
  });

  it('ranks every member of the guild and keeps guilds apart', async () => {
    const store = memoryStore();
    await runPago({ store, guildId: 'g', userId: 'u1', now: MORNING, timeZone: TZ });
    await runPago({ store, guildId: 'g', userId: 'u1', now: NEXT_DAY, timeZone: TZ });
    await runPago({ store, guildId: 'other', userId: 'u9', now: NEXT_DAY, timeZone: TZ });
    const result = await runPago({
      store,
      guildId: 'g',
      userId: 'u2',
      now: NEXT_DAY,
      timeZone: TZ,
    });
    expect(result.embed.description.split('\n')).toEqual([
      '🥇 <@u1> — **2 treinos**',
      '🥈 <@u2> — **1 treino**',
    ]);
  });
});
