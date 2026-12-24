import { describe, expect, it } from 'vitest';
import { escapeMarkdown } from '../src/markdown.js';
import { memberWithoutActivityText } from '../src/replies.js';
import {
  buildLeaderboard,
  buildProfile,
  leaderboardFallback,
  profileFallback,
  rankMembers,
} from '../src/model.js';
import type { PeriodWindow } from '../src/types.js';

const WINDOW: PeriodWindow = {
  today: '2026-12-18',
  monthFrom: '2026-11-18',
  monthTo: '2026-12-17',
};
const HOUR = 3600;

describe('escapeMarkdown', () => {
  it('shows mention and timestamp syntax as typed', () => {
    expect(escapeMarkdown('<@123456789012345678>')).toBe('\\<@123456789012345678\\>');
    expect(escapeMarkdown('<t:0:R>')).toBe('\\<t:0:R\\>');
  });

  it('escapes every markdown control character', () => {
    expect(escapeMarkdown('\\*_~`|>[]()')).toBe('\\\\\\*\\_\\~\\`\\|\\>\\[\\]\\(\\)');
  });

  it('escapes a leading heading or list marker only', () => {
    expect(escapeMarkdown('# Ana')).toBe('\\# Ana');
    expect(escapeMarkdown('- Ana')).toBe('\\- Ana');
    expect(escapeMarkdown('Ana # -')).toBe('Ana # -');
  });

  it('leaves plain names alone', () => {
    expect(escapeMarkdown('Ana Ribeiro')).toBe('Ana Ribeiro');
  });

  it('escapes a name that would bold or link the message', () => {
    expect(escapeMarkdown('**x** [a](b)')).toBe('\\*\\*x\\*\\* \\[a\\]\\(b\\)');
  });
});

describe('names in message text are escaped', () => {
  it('escapes the name in the no-activity reply', () => {
    expect(memberWithoutActivityText('*Ana*')).toBe(
      '**\\*Ana\\*** ainda não tem movimento registrado.',
    );
  });

  it('escapes the name in each leaderboard fallback row', () => {
    const ranked = rankMembers(
      [
        {
          userId: 'a',
          voiceTotal: HOUR,
          messagesTotal: 0,
          voiceMonth: 0,
          messagesMonth: 0,
          mutedTotal: 0,
          mutedMonth: 0,
          firstDay: '2026-01-01',
        },
      ],
      'voiceTotal',
    );
    const model = buildLeaderboard(ranked, 'voiceTotal', 'z', new Map([['a', '_Ana_']]), WINDOW);
    const embed = leaderboardFallback(model);
    expect(embed.description).toContain('\\_Ana\\_');
    expect(embed.description).not.toMatch(/(^|[^\\])_Ana/);
  });

  it('escapes the name in the profile fallback title', () => {
    const ranked = rankMembers(
      [
        {
          userId: 'a',
          voiceTotal: HOUR,
          messagesTotal: 0,
          voiceMonth: 0,
          messagesMonth: 0,
          mutedTotal: 0,
          mutedMonth: 0,
          firstDay: '2026-01-01',
        },
      ],
      'voiceTotal',
    );
    const profile = buildProfile(ranked, 'voiceTotal', 'a', '~Ana~', WINDOW);
    expect(profile).not.toBeNull();
    if (profile === null) return;
    expect(profileFallback(profile).title).toBe('Perfil de \\~Ana\\~');
  });
});
