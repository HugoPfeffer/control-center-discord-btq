import { describe, expect, it } from 'vitest';
import { buildHelpMessage, MAX_MESSAGE_LENGTH } from '../src/help.js';

const DASHBOARD = 'https://cc.example.test';
const LINE = `Dashboard: ${DASHBOARD}`;
const NOT_CONFIGURED = 'Dashboard: not configured yet.';
const EMOJI = '😀';

/** True when no surrogate is unpaired. */
function isWellFormed(text: string): boolean {
  return text.isWellFormed();
}

describe('buildHelpMessage', () => {
  it('appends the dashboard address after a blank line', () => {
    expect(buildHelpMessage({ helpText: 'Ask an operator.', dashboardUrl: DASHBOARD })).toBe(
      `Ask an operator.\n\n${LINE}`,
    );
  });

  it('says the dashboard is not configured when the address is null', () => {
    expect(buildHelpMessage({ helpText: 'Ask an operator.', dashboardUrl: null })).toBe(
      `Ask an operator.\n\n${NOT_CONFIGURED}`,
    );
  });

  it('treats an empty address like null so it never prints a blank address', () => {
    expect(buildHelpMessage({ helpText: 'Ask an operator.', dashboardUrl: '' })).toBe(
      `Ask an operator.\n\n${NOT_CONFIGURED}`,
    );
  });

  it('returns a short text untouched', () => {
    const text = 'Short help.';
    const result = buildHelpMessage({ helpText: text, dashboardUrl: DASHBOARD });
    expect(result.startsWith(`${text}\n\n`)).toBe(true);
    expect(result).not.toContain('…');
  });

  it('keeps a text that lands exactly on the limit whole', () => {
    const suffix = `\n\n${LINE}`;
    const text = 'a'.repeat(MAX_MESSAGE_LENGTH - suffix.length);
    const result = buildHelpMessage({ helpText: text, dashboardUrl: DASHBOARD });
    expect(result).toBe(`${text}${suffix}`);
    expect(result.length).toBe(MAX_MESSAGE_LENGTH);
    expect(result).not.toContain('…');
  });

  it('truncates one character over the limit, keeps the dashboard line, and stays within 2000', () => {
    const suffix = `\n\n${LINE}`;
    const text = 'a'.repeat(MAX_MESSAGE_LENGTH - suffix.length + 1);
    const result = buildHelpMessage({ helpText: text, dashboardUrl: DASHBOARD });
    expect(result.length).toBeLessThanOrEqual(MAX_MESSAGE_LENGTH);
    expect(result.endsWith(suffix)).toBe(true);
    expect(result).toContain('…');
  });

  it('truncates a far too long text to within the limit', () => {
    const result = buildHelpMessage({ helpText: 'b'.repeat(5000), dashboardUrl: null });
    expect(result.length).toBeLessThanOrEqual(MAX_MESSAGE_LENGTH);
    expect(result.endsWith(`\n\n${NOT_CONFIGURED}`)).toBe(true);
    expect(result).toContain('…');
  });

  it('keeps 1500 emoji well-formed and within the limit, with a dashboard address', () => {
    const result = buildHelpMessage({ helpText: EMOJI.repeat(1500), dashboardUrl: DASHBOARD });
    expect(isWellFormed(result)).toBe(true);
    expect(result.length).toBeLessThanOrEqual(MAX_MESSAGE_LENGTH);
    expect(result.endsWith(`\n\n${LINE}`)).toBe(true);
    expect(result).toContain('…');
  });

  it('keeps 1500 emoji well-formed and within the limit, without a dashboard address', () => {
    const result = buildHelpMessage({ helpText: EMOJI.repeat(1500), dashboardUrl: null });
    expect(isWellFormed(result)).toBe(true);
    expect(result.length).toBeLessThanOrEqual(MAX_MESSAGE_LENGTH);
    expect(result.endsWith(`\n\n${NOT_CONFIGURED}`)).toBe(true);
    expect(result).toContain('…');
  });

  it('keeps an emoji text exactly at the limit untouched', () => {
    const suffix = `\n\n${LINE}`;
    const room = MAX_MESSAGE_LENGTH - suffix.length;
    // Each emoji is two units; fill the room with emoji plus one 'a' when the room is odd.
    const text = EMOJI.repeat(Math.floor(room / 2)) + (room % 2 === 1 ? 'a' : '');
    const result = buildHelpMessage({ helpText: text, dashboardUrl: DASHBOARD });
    expect(result).toBe(`${text}${suffix}`);
    expect(result.length).toBe(MAX_MESSAGE_LENGTH);
    expect(result).not.toContain('…');
  });

  it('truncates an emoji text one unit over the limit without splitting an emoji', () => {
    const suffix = `\n\n${LINE}`;
    const room = MAX_MESSAGE_LENGTH - suffix.length;
    // Exactly one unit over the room: emoji filling floor(room / 2) pairs, then single 'a's.
    const text =
      EMOJI.repeat(Math.floor(room / 2)) + 'a'.repeat(room - 2 * Math.floor(room / 2) + 1);
    expect(text.length).toBe(room + 1);
    const result = buildHelpMessage({ helpText: text, dashboardUrl: DASHBOARD });
    expect(isWellFormed(result)).toBe(true);
    expect(result.length).toBeLessThanOrEqual(MAX_MESSAGE_LENGTH);
    expect(result.endsWith(suffix)).toBe(true);
    expect(result).toContain('…');
  });

  it('drops an emoji that would straddle the cut point and ends with the ellipsis', () => {
    const suffix = `\n\n${LINE}`;
    const budget = MAX_MESSAGE_LENGTH - suffix.length - '…'.length;
    // 'a' fills budget - 1 units, then an emoji needs two more: it cannot fit.
    const text = 'a'.repeat(budget - 1) + EMOJI + 'b'.repeat(10);
    const result = buildHelpMessage({ helpText: text, dashboardUrl: DASHBOARD });
    expect(result).toBe(`${'a'.repeat(budget - 1)}…${suffix}`);
    expect(isWellFormed(result)).toBe(true);
    expect(result.length).toBeLessThanOrEqual(MAX_MESSAGE_LENGTH);
  });

  it('keeps an emoji at the cut point when it fits whole', () => {
    const suffix = `\n\n${LINE}`;
    const budget = MAX_MESSAGE_LENGTH - suffix.length - '…'.length;
    // 'a' fills budget - 2 units, so the emoji fits exactly and is kept.
    const text = 'a'.repeat(budget - 2) + EMOJI + 'b'.repeat(10);
    const result = buildHelpMessage({ helpText: text, dashboardUrl: DASHBOARD });
    expect(result).toBe(`${'a'.repeat(budget - 2)}${EMOJI}…${suffix}`);
    expect(isWellFormed(result)).toBe(true);
    expect(result.length).toBe(MAX_MESSAGE_LENGTH);
  });

  it('replaces a lone surrogate in the input so the reply is well-formed', () => {
    const result = buildHelpMessage({ helpText: `ok \uD83D end`, dashboardUrl: DASHBOARD });
    expect(isWellFormed(result)).toBe(true);
    expect(result).toBe(`ok � end\n\n${LINE}`);
  });
});
