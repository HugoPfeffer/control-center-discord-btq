import { describe as suite, expect, it } from 'vitest';
import { describe, SERVICE_NAME } from './index.js';

suite('control-plane placeholder', () => {
  it('names itself', () => {
    expect(describe()).toContain(SERVICE_NAME);
  });
});
