import { describe, expect, it } from 'vitest';
import {
  buildLeaderboard,
  buildProfile,
  drawnUserIds,
  leaderboardAlt,
  leaderboardFallback,
  profileAlt,
  profileFallback,
  rankMembers,
} from '../src/model.js';
import { DESCRIPTION_LIMIT, ALT_LIMIT } from '../src/replies.js';
import type { ActivityTotals, PeriodWindow, RankKey } from '../src/types.js';

const WINDOW: PeriodWindow = {
  today: '2026-12-18',
  monthFrom: '2026-11-18',
  monthTo: '2026-12-17',
};

const totals = (
  userId: string,
  voiceTotal: number,
  messagesTotal: number,
  voiceMonth = 0,
  messagesMonth = 0,
): ActivityTotals => ({ userId, voiceTotal, messagesTotal, voiceMonth, messagesMonth });

const HOUR = 3600;

describe('rankMembers', () => {
  it('orders by the key, highest first, with positions from 1', () => {
    const ranked = rankMembers(
      [totals('a', 10, 0), totals('b', 30, 0), totals('c', 20, 0)],
      'voiceTotal',
    );
    expect(ranked.map((m) => [m.userId, m.position])).toEqual([
      ['b', 1],
      ['c', 2],
      ['a', 3],
    ]);
  });

  it('breaks ties on the remaining numbers in STAT_ORDER, then on user id', () => {
    const ranked = rankMembers(
      [totals('zed', 100, 5), totals('bia', 100, 9), totals('ana', 100, 9), totals('cal', 100, 1)],
      'voiceTotal',
    );
    // Equal voice: messages decide (9 > 5 > 1); the two 9s fall back to user id.
    expect(ranked.map((m) => m.userId)).toEqual(['ana', 'bia', 'zed', 'cal']);
  });

  it('ranks by a month key and breaks its ties on the total numbers', () => {
    const ranked = rankMembers(
      [totals('a', 500, 0, 40, 7), totals('b', 100, 0, 40, 7), totals('c', 900, 0, 10, 99)],
      'voiceMonth',
    );
    // voiceMonth 40 ties; the next STAT_ORDER number is voiceTotal... then messagesTotal.
    expect(ranked.map((m) => m.userId)).toEqual(['a', 'b', 'c']);
  });

  it('gives an empty list for no members', () => {
    expect(rankMembers([], 'messagesTotal')).toEqual([]);
  });
});

describe('drawnUserIds', () => {
  it('lists the top eight', () => {
    const ranked = rankMembers(
      Array.from({ length: 10 }, (_, i) => totals(`u${String(i)}`, 100 - i, 0)),
      'voiceTotal',
    );
    expect(drawnUserIds(ranked, 'u0')).toEqual(['u0', 'u1', 'u2', 'u3', 'u4', 'u5', 'u6', 'u7']);
  });

  it('adds the caller when they are outside the top eight', () => {
    const ranked = rankMembers(
      Array.from({ length: 10 }, (_, i) => totals(`u${String(i)}`, 100 - i, 0)),
      'voiceTotal',
    );
    expect(drawnUserIds(ranked, 'u9')).toHaveLength(9);
    expect(drawnUserIds(ranked, 'u9')).toContain('u9');
  });
});

describe('buildLeaderboard', () => {
  const names = new Map([
    ['a', 'Ana Ribeiro'],
    ['b', 'Kenji Mori'],
    ['c', 'Lucas Prado'],
  ]);

  it('fills the podium and keeps the empty slots empty with one or two members', () => {
    const one = buildLeaderboard(
      rankMembers([totals('a', 1284 * HOUR + 32 * 60, 0)], 'voiceTotal'),
      'voiceTotal',
      'a',
      names,
      WINDOW,
    );
    expect(one.podium[0]).toEqual({
      position: 1,
      name: 'Ana Ribeiro',
      subline: '1.284h no canal de voz',
    });
    expect(one.podium[1]).toBeNull();
    expect(one.podium[2]).toBeNull();

    const two = buildLeaderboard(
      rankMembers([totals('a', 2 * HOUR, 0), totals('b', HOUR, 0)], 'voiceTotal'),
      'voiceTotal',
      'a',
      names,
      WINDOW,
    );
    expect(two.podium[0]?.name).toBe('Ana Ribeiro');
    expect(two.podium[1]?.name).toBe('Kenji Mori');
    expect(two.podium[2]).toBeNull();
    expect(two.rows).toHaveLength(2);
  });

  it('shows the top three as podium in order and the footer with the window', () => {
    const ranked = rankMembers(
      [totals('a', 3 * HOUR, 0), totals('b', 2 * HOUR, 0), totals('c', HOUR, 0)],
      'voiceTotal',
    );
    const model = buildLeaderboard(ranked, 'voiceTotal', 'z', names, WINDOW);
    expect(model.podium.map((p) => p?.position)).toEqual([1, 2, 3]);
    expect(model.footer).toBe(
      'Ranking por tempo total de voz · Último mês = 18/11 a 17/12 · Atualizado em 18/12',
    );
  });

  it('replaces the eighth row with the caller, at their real position', () => {
    const ranked = rankMembers(
      Array.from({ length: 12 }, (_, i) => totals(`u${String(i)}`, (100 - i) * HOUR, 0)),
      'voiceTotal',
    );
    const named = new Map(ranked.map((m) => [m.userId, `Membro ${m.userId}`]));
    const model = buildLeaderboard(ranked, 'voiceTotal', 'u10', named, WINDOW);
    expect(model.rows).toHaveLength(8);
    expect(model.rows.slice(0, 7).map((r) => r.position)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(model.rows[7]).toMatchObject({ position: 11, name: 'Membro u10', you: true });
    expect(model.rows.filter((r) => r.you)).toHaveLength(1);
  });

  it('marks the caller row when the caller is inside the top eight, and adds no extra row', () => {
    const ranked = rankMembers(
      [totals('a', 3 * HOUR, 0), totals('b', 2 * HOUR, 0), totals('c', HOUR, 0)],
      'voiceTotal',
    );
    const model = buildLeaderboard(ranked, 'voiceTotal', 'b', names, WINDOW);
    expect(model.rows.map((r) => [r.name, r.you])).toEqual([
      ['Ana Ribeiro', false],
      ['Kenji Mori', true],
      ['Lucas Prado', false],
    ]);
  });

  it('uses MEMBRO for a member without a name in the map', () => {
    const ranked = rankMembers([totals('x', HOUR, 0)], 'voiceTotal');
    const model = buildLeaderboard(ranked, 'voiceTotal', 'x', new Map(), WINDOW);
    expect(model.rows[0]?.name).toBe('MEMBRO');
    expect(model.podium[0]?.name).toBe('MEMBRO');
  });
});

describe('buildProfile', () => {
  it('is null for a member with no row', () => {
    const ranked = rankMembers([totals('a', HOUR, 0)], 'voiceTotal');
    expect(buildProfile(ranked, 'voiceTotal', 'nobody', 'Nobody', WINDOW)).toBeNull();
  });

  it('is null when all four numbers are zero', () => {
    const ranked = rankMembers([totals('a', 0, 0), totals('b', HOUR, 0)], 'voiceTotal');
    expect(buildProfile(ranked, 'voiceTotal', 'a', 'Ana', WINDOW)).toBeNull();
  });

  it('carries the position, the numbers and the note', () => {
    const ranked = rankMembers(
      [totals('a', 3 * HOUR, 9, 2 * HOUR, 4), totals('b', HOUR, 0)],
      'voiceTotal',
    );
    expect(buildProfile(ranked, 'voiceTotal', 'a', 'Ana', WINDOW)).toEqual({
      position: 1,
      name: 'Ana',
      voiceTotal: 3 * HOUR,
      messagesTotal: 9,
      voiceMonth: 2 * HOUR,
      messagesMonth: 4,
      key: 'voiceTotal',
      note: 'Último mês = 18/11 a 17/12 · Atualizado em 18/12',
    });
  });
});

describe('alt texts', () => {
  it('reads the leaderboard as one line in the design order', () => {
    const names = new Map([
      ['a', 'Ana Ribeiro'],
      ['b', 'Kenji Mori'],
      ['c', 'Lucas Prado'],
    ]);
    const ranked = rankMembers(
      [totals('a', 1284 * HOUR, 0), totals('b', 1102 * HOUR, 0), totals('c', 967 * HOUR, 0)],
      'voiceTotal',
    );
    const model = buildLeaderboard(ranked, 'voiceTotal', 'a', names, WINDOW);
    expect(leaderboardAlt(model)).toBe(
      'Ranking de voz: 1º Ana Ribeiro 1.284h, 2º Kenji Mori 1.102h, 3º Lucas Prado 967h.',
    );
  });

  it('names the month and the messages for a message key', () => {
    const ranked = rankMembers([totals('a', 0, 18432, 0, 1204)], 'messagesMonth');
    const model = buildLeaderboard(ranked, 'messagesMonth', 'a', new Map([['a', 'Ana']]), WINDOW);
    expect(leaderboardAlt(model)).toBe('Ranking de mensagens no último mês: 1º Ana 1.204.');
  });

  it('ends a full eight-row list with an ellipsis and never exceeds the limit', () => {
    const long = 'Nome Muito Comprido Para Testar O Limite De Caracteres '.repeat(3);
    const ranked = rankMembers(
      Array.from({ length: 10 }, (_, i) => totals(`u${String(i)}`, (100 - i) * HOUR, 0)),
      'voiceTotal',
    );
    const names = new Map(ranked.map((m) => [m.userId, `${long}${m.userId}`]));
    const alt = leaderboardAlt(buildLeaderboard(ranked, 'voiceTotal', 'u0', names, WINDOW));
    expect(alt.length).toBeLessThanOrEqual(ALT_LIMIT);
    expect(alt.endsWith('…')).toBe(true);
  });

  it('reads the profile with the voice family first for a voice key', () => {
    const ranked = rankMembers(
      [totals('a', 1284 * HOUR + 32 * 60, 18432, 96 * HOUR + 10 * 60, 1204)],
      'voiceTotal',
    );
    const model = buildProfile(ranked, 'voiceTotal', 'a', 'Ana Ribeiro', WINDOW);
    expect(model).not.toBeNull();
    if (model === null) return;
    expect(profileAlt(model)).toBe(
      'Perfil de Ana Ribeiro: 1º lugar, 1.284h 32min de voz, 18.432 mensagens; último mês 96h 10min e 1.204 mensagens.',
    );
  });

  it('reads the profile with the messages family first for a message key', () => {
    const ranked = rankMembers([totals('a', 3600, 1, 0, 0)], 'messagesTotal');
    const model = buildProfile(ranked, 'messagesTotal', 'a', 'Ana', WINDOW);
    expect(model).not.toBeNull();
    if (model === null) return;
    expect(profileAlt(model)).toBe(
      'Perfil de Ana: 1º lugar, 1 mensagem, 1h 00min de voz; último mês 0 mensagens e 0min.',
    );
  });
});

describe('text fallbacks', () => {
  it('lists the rows as description lines, clipped to the embed limit', () => {
    const big = 'N'.repeat(200);
    const ranked = rankMembers(
      Array.from({ length: 8 }, (_, i) => totals(`u${String(i)}`, (100 - i) * HOUR, 0)),
      'voiceTotal',
    );
    const names = new Map(ranked.map((m) => [m.userId, big]));
    const model = buildLeaderboard(ranked, 'voiceTotal', 'u0', names, WINDOW);
    const embed = leaderboardFallback(model);
    expect(embed.title).toBe('Ranking de voz');
    expect(embed.description.length).toBeLessThanOrEqual(DESCRIPTION_LIMIT);
    expect(embed.description).toContain('`01`');
    expect(embed.description).toContain('**VOCÊ**');
  });

  it('gives the profile numbers as fields with the period', () => {
    const ranked = rankMembers([totals('a', 2 * HOUR, 5, HOUR, 1)], 'messagesTotal');
    const model = buildProfile(ranked, 'messagesTotal', 'a', 'Ana', WINDOW);
    if (model === null) throw new Error('expected a profile');
    const embed = profileFallback(model);
    expect(embed.title).toBe('Perfil de Ana');
    expect(embed.fields?.map((f) => f.name)).toEqual(['Total', 'Último mês', 'Período']);
    expect(embed.fields?.[0]?.value).toBe('5 mensagens · 2h 00min de voz');
  });
});

describe('keys', () => {
  it('accepts every rank key', () => {
    const keys: RankKey[] = ['voiceTotal', 'messagesTotal', 'voiceMonth', 'messagesMonth'];
    for (const key of keys) {
      expect(rankMembers([totals('a', 1, 1, 1, 1)], key)[0]?.position).toBe(1);
    }
  });
});

describe('leaderboard alt ellipsis (totalMembers)', () => {
  const eight = (count: number): ActivityTotals[] =>
    Array.from({ length: count }, (_, i) => totals(`u${String(i)}`, (100 - i) * HOUR, 0));

  it('does not end a list of exactly eight members with an ellipsis', () => {
    const ranked = rankMembers(eight(8), 'voiceTotal');
    const model = buildLeaderboard(ranked, 'voiceTotal', 'u0', new Map(), WINDOW);
    expect(model.totalMembers).toBe(8);
    expect(leaderboardAlt(model).endsWith(', …')).toBe(false);
    expect(leaderboardAlt(model).endsWith('.')).toBe(true);
  });

  it('ends the list with an ellipsis when more members exist than rows drawn', () => {
    const ranked = rankMembers(eight(9), 'voiceTotal');
    const model = buildLeaderboard(ranked, 'voiceTotal', 'u0', new Map(), WINDOW);
    expect(model.rows).toHaveLength(8);
    expect(leaderboardAlt(model).endsWith(', …')).toBe(true);
  });

  it('never adds an ellipsis when totalMembers is not given', () => {
    const ranked = rankMembers(eight(8), 'voiceTotal');
    const model = buildLeaderboard(ranked, 'voiceTotal', 'u0', new Map(), WINDOW);
    const withoutTotal = { ...model };
    delete withoutTotal.totalMembers;
    expect(leaderboardAlt(withoutTotal).endsWith(', …')).toBe(false);
  });
});
