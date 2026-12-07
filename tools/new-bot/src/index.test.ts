import { describe, expect, it } from 'vitest';
import { isValidBotId, schemaNameFor } from './index.js';

describe('bot id rules', () => {
  it('accepts lowercase ids with digits and hyphens', () => {
    expect(isValidBotId('cs2-tracker')).toBe(true);
    expect(isValidBotId('hello')).toBe(true);
  });

  it('rejects uppercase, underscores, edges and bad lengths', () => {
    expect(isValidBotId('Hello')).toBe(false);
    expect(isValidBotId('cs2_tracker')).toBe(false);
    expect(isValidBotId('-hello')).toBe(false);
    expect(isValidBotId('hello-')).toBe(false);
    expect(isValidBotId('a')).toBe(false);
    expect(isValidBotId('a'.repeat(33))).toBe(false);
  });

  it('derives the schema name per docs/04-data-model.md', () => {
    expect(schemaNameFor('cs2-tracker')).toBe('bot_cs2_tracker');
  });
});
