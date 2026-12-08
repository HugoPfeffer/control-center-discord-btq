import { describe, expect, it } from 'vitest';
import {
  DELETE_CONFIRMATION,
  DELETE_TARGETS,
  isDeleteTarget,
  isPrivate,
  MAX_ADJUSTMENT,
  MAX_SEASON_LINES,
  rejectAdmin,
  runAdmin,
  type AdminCommand,
} from '../src/admin.js';
import { buildCommands } from '../src/commands.js';
import type { BotConfig } from '../src/config.generated.js';
import { runPago } from '../src/pago.js';
import type { CheckinStore } from '../src/store.js';
import { manifestConfig, memoryStore } from './helpers.js';

const DEFAULTS = (await manifestConfig()).defaults();
const MORNING = new Date('2026-12-08T12:00:00Z');
const AFTER_MIDNIGHT = new Date('2026-12-09T04:30:00Z'); // 01:30 on the 9th in São Paulo

function admin(
  store: CheckinStore,
  command: AdminCommand,
  now = MORNING,
  overrides: Partial<BotConfig> = {},
) {
  return runAdmin(command, {
    store,
    guildId: 'g',
    actorId: 'boss',
    now,
    settings: { ...DEFAULTS, ...overrides },
  });
}

async function pago(store: CheckinStore, userId: string, now = MORNING, guildId = 'g') {
  return runPago({ store, guildId, userId, now, settings: DEFAULTS });
}

async function ranking(store: CheckinStore, guildId = 'g') {
  return (await store.loadRanking(guildId)).rows;
}

describe('rejectAdmin', () => {
  it('refuses an adjustment of zero', () => {
    expect(rejectAdmin({ kind: 'ajustar', userId: 'u1', points: 0, reason: '' })).toContain(
      'diferente de zero',
    );
    expect(rejectAdmin({ kind: 'ajustar', userId: 'u1', points: -1, reason: '' })).toBeNull();
  });

  it('refuses to delete without the exact confirmation word', () => {
    for (const confirmation of ['', 'apagar', 'sim', ` ${DELETE_CONFIRMATION}`]) {
      expect(rejectAdmin({ kind: 'apagar', target: 'atual', confirmation })).toContain(
        DELETE_CONFIRMATION,
      );
    }
    expect(
      rejectAdmin({ kind: 'apagar', target: 'anteriores', confirmation: DELETE_CONFIRMATION }),
    ).toBeNull();
  });

  it('lets the commands that delete nothing through', () => {
    expect(rejectAdmin({ kind: 'nova-temporada' })).toBeNull();
    expect(rejectAdmin({ kind: 'temporadas' })).toBeNull();
    expect(rejectAdmin({ kind: 'desfazer', userId: 'u1' })).toBeNull();
  });
});

describe('isPrivate', () => {
  it('keeps only the season list private', () => {
    expect(isPrivate({ kind: 'temporadas' })).toBe(true);
    expect(isPrivate({ kind: 'nova-temporada' })).toBe(false);
    expect(isPrivate({ kind: 'ajustar', userId: 'u1', points: 1, reason: '' })).toBe(false);
  });
});

describe('nova-temporada', () => {
  it('empties the ranking, keeps the old season and lets today count again', async () => {
    const store = memoryStore();
    await pago(store, 'u1');
    const reply = await admin(store, { kind: 'nova-temporada' });
    expect(reply).toContain('<@boss> começou a **temporada 2**');
    expect(await ranking(store)).toEqual([]);
    expect((await pago(store, 'u1')).counted).toBe(true);
    const seasons = await store.listSeasons('g');
    expect(seasons.map((season) => [season.season, season.checkins])).toEqual([
      [2, 1],
      [1, 1],
    ]);
  });
});

describe('ajustar', () => {
  it('adds points, names who did it and reports the new total', async () => {
    const store = memoryStore();
    await pago(store, 'u1');
    const reply = await admin(store, {
      kind: 'ajustar',
      userId: 'u1',
      points: 2,
      reason: '  treinou no fim de semana  ',
    });
    expect(reply.split('\n')).toEqual([
      '✏️ <@boss> ajustou <@u1> em **+2 treinos**.',
      'Motivo: treinou no fim de semana',
      'Total agora: **3 treinos**.',
    ]);
    expect(await ranking(store)).toEqual([{ userId: 'u1', total: 3 }]);
  });

  it('takes points away, can go below zero, and leaves out an empty reason', async () => {
    const store = memoryStore();
    await pago(store, 'u1');
    const reply = await admin(store, { kind: 'ajustar', userId: 'u1', points: -2, reason: '' });
    expect(reply.split('\n')).toEqual([
      '✏️ <@boss> ajustou <@u1> em **-2 treinos**.',
      'Total agora: **-1 treino**.',
    ]);
  });

  it('uses the configured labels', async () => {
    const reply = await admin(
      memoryStore(),
      { kind: 'ajustar', userId: 'u1', points: 1, reason: '' },
      MORNING,
      { pointLabelSingular: 'ponto', pointLabelPlural: 'pontos' },
    );
    expect(reply).toContain('**+1 ponto**');
  });

  it('keeps a member whose adjustments cancel out and who never checked in off the ranking', async () => {
    const store = memoryStore();
    await admin(store, { kind: 'ajustar', userId: 'wrong', points: 3, reason: '' });
    const reply = await admin(store, { kind: 'ajustar', userId: 'wrong', points: -3, reason: '' });
    expect(reply).toContain('Total agora: **0 treinos**.');
    expect(await ranking(store)).toEqual([]);
  });
});

describe('desfazer', () => {
  it("removes today's check-in so the next /pago counts", async () => {
    const store = memoryStore();
    await pago(store, 'u1');
    await pago(store, 'u2');
    const reply = await admin(store, { kind: 'desfazer', userId: 'u1' });
    expect(reply).toContain('<@boss> desfez o check-in de hoje de <@u1>');
    expect(await ranking(store)).toEqual([{ userId: 'u2', total: 1 }]);
    expect((await pago(store, 'u1')).counted).toBe(true);
  });

  it('says so when there is nothing to undo, and leaves other days alone', async () => {
    const store = memoryStore();
    await pago(store, 'u1', MORNING);
    const reply = await admin(store, { kind: 'desfazer', userId: 'u1' }, AFTER_MIDNIGHT);
    expect(reply).toContain('não tem check-in hoje');
    expect(await ranking(store)).toEqual([{ userId: 'u1', total: 1 }]);
  });

  it("finds today with the guild's day start hour", async () => {
    const store = memoryStore();
    await pago(store, 'u1', MORNING);
    // 01:30 on the 9th is still the 8th for a guild whose day starts at 4.
    const reply = await admin(store, { kind: 'desfazer', userId: 'u1' }, AFTER_MIDNIGHT, {
      dayStartHour: 4,
    });
    expect(reply).toContain('desfez');
    expect(await ranking(store)).toEqual([]);
  });
});

describe('apagar', () => {
  const confirmed = (target: 'atual' | 'anteriores'): AdminCommand => ({
    kind: 'apagar',
    target,
    confirmation: DELETE_CONFIRMATION,
  });

  it('deletes the current season only and keeps the season number', async () => {
    const store = memoryStore();
    await pago(store, 'old');
    await admin(store, { kind: 'nova-temporada' });
    await pago(store, 'u1');
    await admin(store, { kind: 'ajustar', userId: 'u1', points: 1, reason: '' });
    await pago(store, 'stranger', MORNING, 'elsewhere');

    const reply = await admin(store, confirmed('atual'));
    expect(reply).toContain('apagou a temporada 2, a atual: 1 check-in e 1 ajuste.');
    expect(await store.loadRanking('g')).toEqual({ season: 2, rows: [] });
    expect((await pago(store, 'u1')).counted).toBe(true);
    const seasons = await store.listSeasons('g');
    expect(seasons.find((season) => season.season === 1)?.checkins).toBe(1);
    expect(await ranking(store, 'elsewhere')).toEqual([{ userId: 'stranger', total: 1 }]);
  });

  it('deletes the seasons before the current one and leaves the current alone', async () => {
    const store = memoryStore();
    await pago(store, 'old');
    await admin(store, { kind: 'nova-temporada' });
    await pago(store, 'older');
    await admin(store, { kind: 'nova-temporada' });
    await pago(store, 'u1');

    const reply = await admin(store, confirmed('anteriores'));
    expect(reply).toContain('apagou as temporadas anteriores à 3: 2 check-ins e 0 ajustes.');
    expect(await store.loadRanking('g')).toEqual({
      season: 3,
      rows: [{ userId: 'u1', total: 1 }],
    });
    expect((await store.listSeasons('g')).map((season) => season.season)).toEqual([3]);
  });

  it('removes an earlier season that is empty and says it did', async () => {
    const store = memoryStore();
    await admin(store, { kind: 'nova-temporada' });
    await admin(store, { kind: 'nova-temporada' });
    const reply = await admin(store, confirmed('anteriores'));
    expect(reply).toContain('apagou as temporadas anteriores à 3: 0 check-ins e 0 ajustes.');
    expect((await store.listSeasons('g')).map((season) => season.season)).toEqual([3]);
    expect(await admin(store, confirmed('anteriores'))).toBe(
      'Não há nada para apagar antes da temporada 3.',
    );
  });

  it('says so when there is nothing to delete', async () => {
    const store = memoryStore();
    expect(await admin(store, confirmed('atual'))).toBe('A temporada 1 não tem nada para apagar.');
    expect(await admin(store, confirmed('anteriores'))).toBe(
      'Não há nada para apagar antes da temporada 1.',
    );
  });
});

describe('temporadas', () => {
  it('lists seasons newest first with their counts', async () => {
    const store = memoryStore();
    await pago(store, 'u1');
    await pago(store, 'u2');
    await admin(store, { kind: 'nova-temporada' });
    await admin(store, { kind: 'ajustar', userId: 'u1', points: 1, reason: '' });
    const reply = await admin(store, { kind: 'temporadas' });
    expect(reply.split('\n')).toEqual([
      '**Temporada 2** (atual), desde <t:1796731200:d>: 1 participante, 0 check-ins, 1 ajuste',
      '**Temporada 1**, desde o começo: 2 participantes, 2 check-ins, 0 ajustes',
    ]);
  });

  it('shows the only season of a guild that never reset', async () => {
    expect(await admin(memoryStore(), { kind: 'temporadas' })).toBe(
      '**Temporada 1** (atual), desde o começo: 0 participantes, 0 check-ins, 0 ajustes',
    );
  });

  it('stays within one Discord message however many seasons there are', async () => {
    const store = memoryStore();
    // Seasons 2 to 20: season 1 has no rows, so it is not listed.
    for (let season = 0; season < MAX_SEASON_LINES + 4; season += 1) {
      await store.startSeason('g', 'boss');
    }
    const reply = await admin(store, { kind: 'temporadas' });
    expect(reply.split('\n')).toHaveLength(MAX_SEASON_LINES + 1);
    expect(reply.split('\n').at(-1)).toBe('… e mais 4 temporadas antigas');
    expect(reply.length).toBeLessThan(2000);
  });
});

describe('buildCommands', () => {
  // What Discord receives, read back as plain JSON.
  const commands = JSON.parse(JSON.stringify(buildCommands())) as {
    name: string;
    default_member_permissions?: string | null;
    options?: { name: string; options?: Record<string, unknown>[] }[];
  }[];
  const option = (subcommand: string, name: string) =>
    commands[1]?.options
      ?.find((candidate) => candidate.name === subcommand)
      ?.options?.find((candidate) => candidate['name'] === name);

  it('registers /pago for everyone and /pago-admin for administrators', () => {
    expect(commands.map((command) => command.name)).toEqual(['pago', 'pago-admin']);
    expect(commands[0]?.default_member_permissions ?? null).toBeNull();
    // 8 is Discord's Administrator bit.
    expect(commands[1]?.default_member_permissions).toBe('8');
  });

  it('offers one subcommand per admin command kind', () => {
    const subcommands = (commands[1]?.options ?? []).map((option) => option.name);
    const kinds: AdminCommand['kind'][] = [
      'nova-temporada',
      'temporadas',
      'ajustar',
      'desfazer',
      'apagar',
    ];
    expect(subcommands).toEqual(kinds);
  });

  it('bounds what an administrator can type, so a reply always fits one message', () => {
    expect(option('ajustar', 'pontos')).toMatchObject({
      required: true,
      min_value: -MAX_ADJUSTMENT,
      max_value: MAX_ADJUSTMENT,
    });
    expect(option('ajustar', 'motivo')).toMatchObject({ max_length: 200 });
    expect(option('ajustar', 'motivo')?.['required'] ?? false).toBe(false);
  });

  it('offers exactly the delete targets the handler accepts, behind a required confirmation', () => {
    const choices = option('apagar', 'alvo')?.['choices'] as { value: string }[];
    expect(choices.map((choice) => choice.value)).toEqual([...DELETE_TARGETS]);
    expect(choices.every((choice) => isDeleteTarget(choice.value))).toBe(true);
    expect(isDeleteTarget('tudo')).toBe(false);
    expect(option('apagar', 'confirmar')).toMatchObject({ required: true });
  });
});
