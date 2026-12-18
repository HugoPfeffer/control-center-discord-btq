import { describe, expect, it } from 'vitest';
import {
  CRITERIA,
  formatCount,
  formatDayMonth,
  formatHours,
  formatHoursMinutes,
  formatOrdinal,
  formatPosition,
  leaderboardFooter,
  periodCaption,
  podiumSubline,
  upper,
} from '../src/render/format.js';

describe('formatCount', () => {
  it('uses a dot for thousands and no decimals', () => {
    expect(formatCount(0)).toBe('0');
    expect(formatCount(7)).toBe('7');
    expect(formatCount(999)).toBe('999');
    expect(formatCount(1000)).toBe('1.000');
    expect(formatCount(18432)).toBe('18.432');
    expect(formatCount(1234567)).toBe('1.234.567');
  });

  it('truncates fractions and clamps negatives to zero', () => {
    expect(formatCount(18432.9)).toBe('18.432');
    expect(formatCount(-5)).toBe('0');
  });
});

describe('formatHours (table)', () => {
  it('prints zero as 0min', () => {
    expect(formatHours(0)).toBe('0min');
  });

  it('prints minutes under one hour, truncated', () => {
    expect(formatHours(59)).toBe('0min');
    expect(formatHours(60)).toBe('1min');
    expect(formatHours(2700)).toBe('45min');
    expect(formatHours(3599)).toBe('59min');
  });

  it('prints whole hours from one hour, truncated, with a dot for thousands', () => {
    expect(formatHours(3600)).toBe('1h');
    expect(formatHours(3600 * 96 + 600)).toBe('96h');
    expect(formatHours(3600 * 1284 + 32 * 60)).toBe('1.284h');
  });
});

describe('formatHoursMinutes (card)', () => {
  it('prints zero as 0min and minutes under an hour without hours', () => {
    expect(formatHoursMinutes(0)).toBe('0min');
    expect(formatHoursMinutes(45 * 60)).toBe('45min');
    expect(formatHoursMinutes(3599)).toBe('59min');
  });

  it('prints hours and two-digit minutes from one hour', () => {
    expect(formatHoursMinutes(3600)).toBe('1h 00min');
    expect(formatHoursMinutes(3600 * 1284 + 32 * 60)).toBe('1.284h 32min');
    expect(formatHoursMinutes(3600 * 512 + 5 * 60)).toBe('512h 05min');
    expect(formatHoursMinutes(3600 * 96 + 10 * 60 + 59)).toBe('96h 10min');
  });
});

describe('formatPosition', () => {
  it('prints two digits up to 99 and in full from 100', () => {
    expect(formatPosition(1)).toBe('01');
    expect(formatPosition(7)).toBe('07');
    expect(formatPosition(23)).toBe('23');
    expect(formatPosition(99)).toBe('99');
    expect(formatPosition(100)).toBe('100');
  });
});

describe('formatOrdinal', () => {
  it('appends º', () => {
    expect(formatOrdinal(1)).toBe('1º');
    expect(formatOrdinal(7)).toBe('7º');
    expect(formatOrdinal(100)).toBe('100º');
  });
});

describe('formatDayMonth', () => {
  it('turns YYYY-MM-DD into dd/mm', () => {
    expect(formatDayMonth('2026-12-18')).toBe('18/12');
    expect(formatDayMonth('2026-11-01')).toBe('01/11');
  });
});

describe('upper', () => {
  it('uppercases in pt-BR', () => {
    expect(upper('último mês')).toBe('ÚLTIMO MÊS');
    expect(upper('posição')).toBe('POSIÇÃO');
  });
});

describe('CRITERIA', () => {
  it('names each of the four criteria', () => {
    expect(CRITERIA).toEqual({
      voiceTotal: 'tempo total de voz',
      messagesTotal: 'total de mensagens',
      voiceMonth: 'tempo de voz no último mês',
      messagesMonth: 'mensagens no último mês',
    });
  });
});

describe('podiumSubline', () => {
  it('names the unit for each key', () => {
    expect(podiumSubline('voiceTotal', 3600 * 1284 + 32 * 60)).toBe('1.284h no canal de voz');
    expect(podiumSubline('messagesTotal', 18432)).toBe('18.432 mensagens');
    expect(podiumSubline('voiceMonth', 3600 * 96)).toBe('96h de voz no último mês');
    expect(podiumSubline('messagesMonth', 1204)).toBe('1.204 mensagens no último mês');
  });

  it('uses the singular for one message', () => {
    expect(podiumSubline('messagesTotal', 1)).toBe('1 mensagem');
    expect(podiumSubline('messagesMonth', 1)).toBe('1 mensagem no último mês');
  });

  it('prints zero activity', () => {
    expect(podiumSubline('voiceTotal', 0)).toBe('0min no canal de voz');
    expect(podiumSubline('messagesTotal', 0)).toBe('0 mensagens');
  });
});

describe('periodCaption and leaderboardFooter', () => {
  it('writes the period and the update date', () => {
    expect(periodCaption('2026-11-18', '2026-12-17', '2026-12-18')).toBe(
      'Último mês = 18/11 a 17/12 · Atualizado em 18/12',
    );
  });

  it('prefixes the criterion', () => {
    expect(leaderboardFooter('voiceTotal', '2026-11-18', '2026-12-17', '2026-12-18')).toBe(
      'Ranking por tempo total de voz · Último mês = 18/11 a 17/12 · Atualizado em 18/12',
    );
  });
});
