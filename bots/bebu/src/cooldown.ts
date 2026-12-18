/**
 * Per-member cooldown for /btq-leaderboard and /btq-profile, one entry per
 * member and command (docs/14-pago-images-plan.md section 6.3, the approach
 * pago uses). In memory: a restart clears it, which is accepted.
 */

export type CooldownKind = 'leaderboard' | 'profile';

export type CooldownResult = { ok: true } | { ok: false; until: number };

export class Cooldowns {
  // One entry per member and command at most, because expired entries are swept on each check.
  readonly #until = new Map<string, number>();

  check(key: string, seconds: number, nowMs: number): CooldownResult {
    // Zero disables the cooldown entirely: nothing is recorded, so a later change to a non-zero value starts clean.
    if (seconds === 0) return { ok: true };
    this.#sweep(nowMs);
    const until = this.#until.get(key);
    if (until !== undefined && until > nowMs) return { ok: false, until };
    this.#until.set(key, nowMs + seconds * 1000);
    return { ok: true };
  }

  #sweep(nowMs: number): void {
    for (const [key, until] of this.#until) {
      if (until <= nowMs) this.#until.delete(key);
    }
  }
}

export function cooldownKey(guildId: string, userId: string, kind: CooldownKind): string {
  return `${guildId}:${userId}:${kind}`;
}

/** A Discord relative timestamp, rounded up so the reply never says "now" early. */
export function relativeTimestamp(untilMs: number): string {
  return `<t:${String(Math.ceil(untilMs / 1000))}:R>`;
}
