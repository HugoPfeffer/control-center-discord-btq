import { describe, expect, it } from 'vitest';
import { Cooldowns, cooldownKey, relativeTimestamp } from '../src/cooldown.js';

describe('cooldownKey', () => {
  it('composes guild, user and command', () => {
    expect(cooldownKey('111', '222', 'stats')).toBe('111:222:stats');
    expect(cooldownKey('111', '222', 'ranking')).toBe('111:222:ranking');
  });

  it('keeps the same member apart across commands and guilds', () => {
    expect(cooldownKey('111', '222', 'stats')).not.toBe(cooldownKey('111', '222', 'ranking'));
    expect(cooldownKey('111', '222', 'stats')).not.toBe(cooldownKey('333', '222', 'stats'));
  });
});

describe('Cooldowns', () => {
  it('a zero cooldown always passes and records nothing', () => {
    const cooldowns = new Cooldowns();
    expect(cooldowns.check('k', 0, 1_000)).toEqual({ ok: true });
    expect(cooldowns.check('k', 0, 1_000)).toEqual({ ok: true });
    // Nothing was recorded, so a non-zero cooldown starts clean.
    expect(cooldowns.check('k', 10, 1_000)).toEqual({ ok: true });
  });

  it('refuses with the expiry instant while the entry is live', () => {
    const cooldowns = new Cooldowns();
    expect(cooldowns.check('k', 10, 1_000)).toEqual({ ok: true });
    expect(cooldowns.check('k', 10, 5_000)).toEqual({ ok: false, until: 11_000 });
  });

  it('allows again exactly when the entry expires', () => {
    const cooldowns = new Cooldowns();
    cooldowns.check('k', 10, 1_000);
    expect(cooldowns.check('k', 10, 10_999)).toEqual({ ok: false, until: 11_000 });
    expect(cooldowns.check('k', 10, 11_000)).toEqual({ ok: true });
    expect(cooldowns.check('k', 10, 12_000)).toEqual({ ok: false, until: 21_000 });
  });

  it('keys are independent', () => {
    const cooldowns = new Cooldowns();
    cooldowns.check('a', 10, 0);
    expect(cooldowns.check('b', 10, 1)).toEqual({ ok: true });
  });

  it('sweeps expired entries on each call', () => {
    const cooldowns = new Cooldowns();
    cooldowns.check('old', 1, 0);
    cooldowns.check('other', 1, 500);
    // After 'old' expired, a later call sweeps it, so checking it again is a fresh record.
    expect(cooldowns.check('trigger', 1, 2_000)).toEqual({ ok: true });
    expect(cooldowns.check('old', 1, 2_000)).toEqual({ ok: true });
  });
});

describe('relativeTimestamp', () => {
  it('rounds the instant up to whole seconds', () => {
    expect(relativeTimestamp(1_000)).toBe('<t:1:R>');
    expect(relativeTimestamp(1_001)).toBe('<t:2:R>');
    expect(relativeTimestamp(1_999)).toBe('<t:2:R>');
    expect(relativeTimestamp(2_000)).toBe('<t:2:R>');
  });
});
