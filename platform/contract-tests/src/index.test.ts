import { describe, expect, it } from 'vitest';
import { CHECKS, CONTRACT_VERSION } from './index.js';

describe('contract test catalogue', () => {
  it('lists the nine checks from docs/02-bot-contract.md', () => {
    expect(CHECKS).toHaveLength(9);
    expect(new Set(CHECKS).size).toBe(9);
  });

  it('targets contract version 1', () => {
    expect(CONTRACT_VERSION).toBe('1');
  });
});
