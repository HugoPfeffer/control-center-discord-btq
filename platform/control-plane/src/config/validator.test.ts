import { describe, expect, it } from 'vitest';
import { helloManifest } from '../test-helpers.js';
import { ConfigValidator } from './validator.js';

describe('ConfigValidator', () => {
  const maybe = ConfigValidator.fromManifest(helloManifest());
  if (!maybe) throw new Error('fixture manifest has no schema');
  const v = maybe;

  it('builds from a manifest and knows guild-scoped fields', () => {
    expect(v.guildScoped.has('greeting')).toBe(true);
    expect(v.guildScoped.has('mode')).toBe(false);
    expect(ConfigValidator.fromManifest(null)).toBeNull();
    expect(ConfigValidator.fromManifest({ configSchema: 'nope' })).toBeNull();
  });

  it('fills defaults into the global document and rejects bad values with paths', () => {
    expect(v.defaults()).toEqual({ greeting: 'Hello', mode: 'quiet' });
    const ok = v.validateGlobal({ mode: 'loud' });
    expect(ok).toEqual({ ok: true, document: { mode: 'loud', greeting: 'Hello' } });
    const bad = v.validateGlobal({ greeting: '', extra: 1 });
    expect(bad.ok).toBe(false);
    if (!bad.ok) {
      expect(bad.errors.map((e) => e.path)).toContain('/greeting');
      expect(bad.errors.some((e) => e.message.includes('"extra"'))).toBe(true);
    }
    expect(v.validateGlobal([]).ok).toBe(false);
  });

  it('validates guild overrides against the guild subset without defaults', () => {
    expect(v.validateGuild({ greeting: 'Oi' })).toEqual({ ok: true, document: { greeting: 'Oi' } });
    expect(v.validateGuild({})).toEqual({ ok: true, document: {} });
    expect(v.validateGuild({ mode: 'loud' }).ok).toBe(false);
  });
});
