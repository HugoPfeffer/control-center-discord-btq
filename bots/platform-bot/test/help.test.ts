import { describe, expect, it } from 'vitest';
import { buildHelpMessage, MAX_MESSAGE_LENGTH } from '../src/help.js';

const DASHBOARD = 'https://cc.example.test';
const LINE = `Dashboard: ${DASHBOARD}`;

describe('buildHelpMessage', () => {
  it('appends the dashboard address after a blank line', () => {
    expect(buildHelpMessage({ helpText: 'Ask an operator.', dashboardUrl: DASHBOARD })).toBe(
      `Ask an operator.\n\n${LINE}`,
    );
  });

  it('says the dashboard is not configured when the address is null', () => {
    expect(buildHelpMessage({ helpText: 'Ask an operator.', dashboardUrl: null })).toBe(
      'Ask an operator.\n\nDashboard: not configured yet.',
    );
  });

  it('treats an empty address as not configured', () => {
    expect(buildHelpMessage({ helpText: 'Ask an operator.', dashboardUrl: '' })).toBe(
      'Ask an operator.\n\nDashboard: not configured yet.',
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
    expect(result.endsWith('\n\nDashboard: not configured yet.')).toBe(true);
    expect(result).toContain('…');
  });
});
