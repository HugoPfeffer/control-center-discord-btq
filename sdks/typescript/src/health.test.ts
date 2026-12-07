import { describe, expect, it } from 'vitest';
import { HealthTracker } from './health.js';

const connected = { connected: true, latencyMs: 40, guildCount: 2 };
const offline = { connected: false, latencyMs: null, guildCount: 0 };

describe('HealthTracker', () => {
  it('is starting until marked running, then ok or degraded, then stopping', () => {
    let t = 1000;
    const tracker = new HealthTracker(() => t);
    expect(tracker.snapshot(null, connected).status).toBe('starting');
    tracker.markRunning();
    t += 2500;
    const ok = tracker.snapshot(3, connected);
    expect(ok).toEqual({
      status: 'ok',
      uptimeSeconds: 2,
      configVersion: 3,
      discord: connected,
      checks: {},
    });
    expect(tracker.snapshot(3, offline).status).toBe('degraded');
    tracker.setCheck('database', 'fail');
    expect(tracker.snapshot(3, connected).status).toBe('degraded');
    tracker.setCheck('database', 'ok');
    expect(tracker.snapshot(3, connected).status).toBe('ok');
    tracker.markStopping();
    expect(tracker.snapshot(3, connected).status).toBe('stopping');
    expect(tracker.stopping).toBe(true);
  });
});
