/** In-memory Store for unit tests. Same semantics as pg.ts, no persistence. */
import {
  GLOBAL_GUILD,
  HEALTH_WORST_FIRST,
  healthRank,
  type BotPatch,
  type BotRow,
  type CurrentRow,
  type DeliveryRow,
  type EventRow,
  type HealthBucketRow,
  type HealthRow,
  type MediaRow,
  type RevisionRow,
  type SessionRow,
  type Store,
} from './types.js';

export class MemoryStore implements Store {
  readonly bots = new Map<string, BotRow>();
  readonly health: HealthRow[] = [];
  readonly revisions: RevisionRow[] = [];
  readonly current = new Map<string, Map<string, CurrentRow>>();
  readonly delivery = new Map<string, DeliveryRow>();
  readonly events: EventRow[] = [];
  readonly sessions = new Map<string, SessionRow>();
  readonly roles = new Map<string, { schema: string; password: string }>();
  readonly media = new Map<string, MediaRow>();
  private nextId = 1;

  migrate(): Promise<string[]> {
    return Promise.resolve([]);
  }
  ping(): Promise<boolean> {
    return Promise.resolve(true);
  }
  close(): Promise<void> {
    return Promise.resolve();
  }

  listBots(): Promise<BotRow[]> {
    return Promise.resolve([...this.bots.values()].sort((a, b) => a.id.localeCompare(b.id)));
  }
  getBot(id: string): Promise<BotRow | null> {
    return Promise.resolve(this.bots.get(id) ?? null);
  }
  insertBot(row: Pick<BotRow, 'id' | 'name' | 'protocolToken'> & Partial<BotRow>): Promise<BotRow> {
    if (this.bots.has(row.id)) return Promise.reject(new Error(`bot ${row.id} already exists`));
    const now = new Date();
    const full: BotRow = {
      description: null,
      version: null,
      manifest: null,
      state: 'unknown',
      desiredState: 'running',
      firstSeenAt: now,
      lastSeenAt: now,
      ...row,
    };
    this.bots.set(row.id, full);
    return Promise.resolve(full);
  }
  updateBot(id: string, patch: BotPatch): Promise<void> {
    const bot = this.bots.get(id);
    if (!bot) return Promise.reject(new Error(`bot ${id} not found`));
    this.bots.set(id, { ...bot, ...patch });
    return Promise.resolve();
  }

  insertHealth(row: HealthRow): Promise<void> {
    this.health.push(row);
    return Promise.resolve();
  }
  listHealth(botId: string, since: Date): Promise<HealthRow[]> {
    return Promise.resolve(
      this.health
        .filter((h) => h.botId === botId && h.checkedAt >= since)
        .sort((a, b) => a.checkedAt.getTime() - b.checkedAt.getTime()),
    );
  }
  latestHealth(botId: string): Promise<HealthRow | null> {
    const rows = this.health.filter((h) => h.botId === botId);
    rows.sort((a, b) => b.checkedAt.getTime() - a.checkedAt.getTime());
    return Promise.resolve(rows[0] ?? null);
  }
  pruneHealth(before: Date): Promise<number> {
    const n = this.health.length;
    const keep = this.health.filter((h) => h.checkedAt >= before);
    this.health.splice(0, n, ...keep);
    return Promise.resolve(n - keep.length);
  }
  worstHealthByBucket(
    botIds: readonly string[],
    since: Date,
    until: Date,
    bucketMinutes: number,
  ): Promise<HealthBucketRow[]> {
    const wanted = new Set(botIds);
    const bucketMs = bucketMinutes * 60_000;
    // Rank 0 is the worst status; a lower rank is worse.
    const worst = new Map<string, { botId: string; bucket: number; rank: number }>();
    for (const h of this.health) {
      if (!wanted.has(h.botId)) continue;
      const t = h.checkedAt.getTime();
      if (t < since.getTime() || t >= until.getTime()) continue;
      const bucket = Math.floor((t - since.getTime()) / bucketMs);
      const key = `${h.botId}\u0000${String(bucket)}`;
      const rank = healthRank(h.status);
      const current = worst.get(key);
      if (!current || rank < current.rank) worst.set(key, { botId: h.botId, bucket, rank });
    }
    return Promise.resolve(
      [...worst.values()].map((w) => ({
        botId: w.botId,
        bucket: w.bucket,
        status: HEALTH_WORST_FIRST[w.rank] ?? 'degraded',
      })),
    );
  }

  getConfigCurrent(botId: string): Promise<CurrentRow[]> {
    return Promise.resolve([...(this.current.get(botId)?.values() ?? [])]);
  }
  writeConfig(
    botId: string,
    guildId: string,
    document: Record<string, unknown>,
    changedBy: string,
  ): Promise<number> {
    if (!this.bots.has(botId)) return Promise.reject(new Error(`bot ${botId} not found`));
    const versions = this.revisions.filter((r) => r.botId === botId).map((r) => r.version);
    const version = (versions.length > 0 ? Math.max(...versions) : 0) + 1;
    this.revisions.push({
      id: this.nextId++,
      botId,
      version,
      guildId,
      document: structuredClone(document),
      changedBy,
      changedAt: new Date(),
    });
    const perBot = this.current.get(botId) ?? new Map<string, CurrentRow>();
    if (guildId !== GLOBAL_GUILD && Object.keys(document).length === 0) perBot.delete(guildId);
    else perBot.set(guildId, { guildId, document: structuredClone(document), version });
    this.current.set(botId, perBot);
    return Promise.resolve(version);
  }
  listRevisions(botId: string, limit: number): Promise<RevisionRow[]> {
    return Promise.resolve(
      this.revisions
        .filter((r) => r.botId === botId)
        .sort((a, b) => b.version - a.version)
        .slice(0, limit),
    );
  }
  getRevision(botId: string, version: number): Promise<RevisionRow | null> {
    return Promise.resolve(
      this.revisions.find((r) => r.botId === botId && r.version === version) ?? null,
    );
  }
  getDelivery(botId: string): Promise<DeliveryRow | null> {
    return Promise.resolve(this.delivery.get(botId) ?? null);
  }
  setDelivery(botId: string, patch: Partial<Omit<DeliveryRow, 'botId'>>): Promise<void> {
    const cur = this.delivery.get(botId) ?? {
      botId,
      pushedVersion: null,
      appliedVersion: null,
      lastPushAt: null,
      lastError: null,
    };
    this.delivery.set(botId, { ...cur, ...patch });
    return Promise.resolve();
  }

  insertEvent(
    botId: string | null,
    kind: string,
    payload?: Record<string, unknown>,
  ): Promise<void> {
    this.events.push({
      id: this.nextId++,
      botId,
      kind,
      payload: payload ?? null,
      occurredAt: new Date(),
    });
    return Promise.resolve();
  }
  listEvents(botId: string | null, limit: number): Promise<EventRow[]> {
    return Promise.resolve(
      this.events
        .filter((e) => botId === null || e.botId === botId)
        .sort((a, b) => b.id - a.id)
        .slice(0, limit),
    );
  }
  pruneEvents(before: Date): Promise<number> {
    const n = this.events.length;
    const keep = this.events.filter((e) => e.occurredAt >= before);
    this.events.splice(0, n, ...keep);
    return Promise.resolve(n - keep.length);
  }

  createSession(row: SessionRow): Promise<void> {
    this.sessions.set(row.id, row);
    return Promise.resolve();
  }
  getSession(id: string): Promise<SessionRow | null> {
    return Promise.resolve(this.sessions.get(id) ?? null);
  }
  deleteSession(id: string): Promise<void> {
    this.sessions.delete(id);
    return Promise.resolve();
  }
  pruneSessions(now: Date): Promise<number> {
    let n = 0;
    for (const [id, s] of this.sessions) {
      if (s.expiresAt <= now) {
        this.sessions.delete(id);
        n += 1;
      }
    }
    return Promise.resolve(n);
  }

  insertMedia(row: Pick<MediaRow, 'id' | 'contentType' | 'bytes'>, now: Date): Promise<void> {
    const stored = this.media.get(row.id);
    if (stored) {
      stored.createdAt = now;
      stored.used = false;
    } else {
      this.media.set(row.id, {
        id: row.id,
        contentType: row.contentType,
        bytes: Buffer.from(row.bytes),
        size: row.bytes.length,
        createdAt: now,
        used: false,
      });
    }
    return Promise.resolve();
  }
  getMedia(id: string): Promise<MediaRow | null> {
    const row = this.media.get(id);
    return Promise.resolve(row ? { ...row } : null);
  }
  sweepMedia(referencedIds: readonly string[], abandonedBefore: Date): Promise<number> {
    const referenced = new Set(referencedIds);
    let n = 0;
    for (const [id, row] of this.media) {
      if (referenced.has(id)) row.used = true;
      else if (row.used || row.createdAt < abandonedBefore) {
        this.media.delete(id);
        n += 1;
      }
    }
    return Promise.resolve(n);
  }

  createBotRole(role: string, schema: string, password: string): Promise<void> {
    this.roles.set(role, { schema, password });
    return Promise.resolve();
  }
  setBotRolePassword(role: string, password: string): Promise<void> {
    const r = this.roles.get(role);
    if (r) r.password = password;
    return Promise.resolve();
  }
  botRoleExists(role: string): Promise<boolean> {
    return Promise.resolve(this.roles.has(role));
  }
}
