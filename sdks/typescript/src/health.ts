/**
 * Health state. The status is derived, never set directly: starting until the
 * startup sequence completes, stopping after shutdown begins, otherwise ok or
 * degraded depending on the gateway and the named checks.
 */
import type { CheckResult, Health } from './protocol.js';

export interface DiscordHealthSource {
  connected: boolean;
  latencyMs: number | null;
  guildCount: number;
}

export class HealthTracker {
  private phase: 'starting' | 'running' | 'stopping' = 'starting';
  private readonly checks = new Map<string, CheckResult>();
  private readonly startedAt: number;

  constructor(now: () => number = Date.now) {
    this.startedAt = now();
    this.now = now;
  }

  private readonly now: () => number;

  setCheck(name: string, result: CheckResult): void {
    this.checks.set(name, result);
  }

  removeCheck(name: string): void {
    this.checks.delete(name);
  }

  markRunning(): void {
    if (this.phase === 'starting') this.phase = 'running';
  }

  markStopping(): void {
    this.phase = 'stopping';
  }

  get stopping(): boolean {
    return this.phase === 'stopping';
  }

  snapshot(configVersion: number | null, discord: DiscordHealthSource): Health {
    const checks: Record<string, CheckResult> = Object.fromEntries(this.checks);
    let status: Health['status'];
    if (this.phase === 'stopping') status = 'stopping';
    else if (this.phase === 'starting') status = 'starting';
    else if (!discord.connected || Object.values(checks).includes('fail')) status = 'degraded';
    else status = 'ok';
    return {
      status,
      uptimeSeconds: Math.max(0, Math.floor((this.now() - this.startedAt) / 1000)),
      configVersion,
      discord: {
        connected: discord.connected,
        latencyMs: discord.latencyMs,
        guildCount: discord.guildCount,
      },
      checks,
    };
  }
}
