import { describe, expect, it } from 'vitest';
import { PROTOCOL_PORT, SDK_VERSION } from './index.js';

describe('sdk placeholder', () => {
  it('serves the protocol on 8080 as the contract says', () => {
    expect(PROTOCOL_PORT).toBe(8080);
  });

  it('has a version', () => {
    expect(SDK_VERSION).toMatch(/^\d+\.\d+\.\d+$/);
  });
});
