/**
 * The platform schema as TypeScript. docs/04-data-model.md is the source; the
 * Postgres implementation is src/db/pg.ts and an in-memory one backs unit tests.
 */
export type BotState = 'unprovisioned' | 'running' | 'stopped' | 'crash_looping' | 'unknown';
export type DesiredState = 'running' | 'stopped';
export type HealthStatus = 'ok' | 'degraded' | 'starting' | 'stopping' | 'unreachable';
/** Statuses from worst to best; a health bucket reports the first one it contains. */
export const HEALTH_WORST_FIRST: readonly HealthStatus[] = [
  'unreachable',
  'degraded',
  'starting',
  'stopping',
  'ok',
];

/**
 * Rank of a status in HEALTH_WORST_FIRST (0 is the worst). A status outside the list
 * ranks as degraded: the bot reported something the dashboard cannot name, which
 * must not read as healthy. Both stores use this rule.
 */
export function healthRank(status: string): number {
  const rank = HEALTH_WORST_FIRST.indexOf(status as HealthStatus);
  return rank === -1 ? HEALTH_WORST_FIRST.indexOf('degraded') : rank;
}

export const GLOBAL_GUILD = '*';

export interface BotRow {
  id: string;
  name: string;
  description: string | null;
  version: string | null;
  manifest: Record<string, unknown> | null;
  protocolToken: string;
  state: BotState;
  desiredState: DesiredState;
  firstSeenAt: Date;
  lastSeenAt: Date;
}

export interface BotPatch {
  name?: string;
  description?: string | null;
  version?: string | null;
  manifest?: Record<string, unknown> | null;
  protocolToken?: string;
  state?: BotState;
  desiredState?: DesiredState;
  lastSeenAt?: Date;
}

export interface HealthRow {
  botId: string;
  checkedAt: Date;
  status: HealthStatus;
  configVersion: number | null;
  payload: Record<string, unknown>;
}

export interface RevisionRow {
  id: number;
  botId: string;
  version: number;
  guildId: string;
  document: Record<string, unknown>;
  changedBy: string;
  changedAt: Date;
}

export interface CurrentRow {
  guildId: string;
  document: Record<string, unknown>;
  version: number;
}

export interface DeliveryRow {
  botId: string;
  pushedVersion: number | null;
  appliedVersion: number | null;
  lastPushAt: Date | null;
  lastError: string | null;
}

export interface EventRow {
  id: number;
  botId: string | null;
  kind: string;
  payload: Record<string, unknown> | null;
  occurredAt: Date;
}

/** The worst status a bot reported in one time bucket (see Store.worstHealthByBucket). */
export interface HealthBucketRow {
  botId: string;
  /** Zero-based index of the bucket counted from the window start. */
  bucket: number;
  status: HealthStatus;
}

export interface SessionRow {
  id: string;
  discordUserId: string;
  discordUsername: string;
  createdAt: Date;
  expiresAt: Date;
}

/** An uploaded image (D-48). `id` is the SHA-256 of `bytes` in lowercase hex. */
export interface MediaRow {
  id: string;
  contentType: string;
  bytes: Buffer;
  size: number;
  createdAt: Date;
  /** True once a current configuration has referenced the image. */
  used: boolean;
}

export interface Store {
  migrate(): Promise<string[]>;
  ping(): Promise<boolean>;
  close(): Promise<void>;

  listBots(): Promise<BotRow[]>;
  getBot(id: string): Promise<BotRow | null>;
  /** Inserts the row a provision creates. Fails if the id exists. */
  insertBot(row: Pick<BotRow, 'id' | 'name' | 'protocolToken'> & Partial<BotRow>): Promise<BotRow>;
  updateBot(id: string, patch: BotPatch): Promise<void>;

  insertHealth(row: HealthRow): Promise<void>;
  listHealth(botId: string, since: Date): Promise<HealthRow[]>;
  latestHealth(botId: string): Promise<HealthRow | null>;
  pruneHealth(before: Date): Promise<number>;
  /**
   * The worst status per bot and bucket for samples of the given bots in [since, until).
   * Bucket i covers [since + i * bucketMinutes, since + (i + 1) * bucketMinutes); a sample
   * on a boundary belongs to the later bucket. Buckets without samples are absent.
   * Passing the bot ids lets the store read each bot's index range, not the whole table.
   */
  worstHealthByBucket(
    botIds: readonly string[],
    since: Date,
    until: Date,
    bucketMinutes: number,
  ): Promise<HealthBucketRow[]>;

  getConfigCurrent(botId: string): Promise<CurrentRow[]>;
  /**
   * Writes one revision and updates config_current in one transaction.
   * An empty document for a guild removes that guild's override row.
   * Returns the new per-bot version.
   */
  writeConfig(
    botId: string,
    guildId: string,
    document: Record<string, unknown>,
    changedBy: string,
  ): Promise<number>;
  listRevisions(botId: string, limit: number): Promise<RevisionRow[]>;
  getRevision(botId: string, version: number): Promise<RevisionRow | null>;
  getDelivery(botId: string): Promise<DeliveryRow | null>;
  setDelivery(botId: string, patch: Partial<Omit<DeliveryRow, 'botId'>>): Promise<void>;

  insertEvent(botId: string | null, kind: string, payload?: Record<string, unknown>): Promise<void>;
  listEvents(botId: string | null, limit: number): Promise<EventRow[]>;
  pruneEvents(before: Date): Promise<number>;

  createSession(row: SessionRow): Promise<void>;
  getSession(id: string): Promise<SessionRow | null>;
  deleteSession(id: string): Promise<void>;
  pruneSessions(now: Date): Promise<number>;

  /**
   * Stores an uploaded image with `createdAt` = now and `used` false. Bytes already
   * stored keep their row, and their 24 hours restart: `createdAt` becomes now and
   * `used` false again.
   */
  insertMedia(row: Pick<MediaRow, 'id' | 'contentType' | 'bytes'>, now: Date): Promise<void>;
  getMedia(id: string): Promise<MediaRow | null>;
  /**
   * In one transaction: marks the referenced images used, then deletes every image
   * not referenced that is used or was created before `abandonedBefore`.
   * Returns the number deleted.
   */
  sweepMedia(referencedIds: readonly string[], abandonedBefore: Date): Promise<number>;

  /** Postgres-only operations behind `provision`. The memory store records them. */
  createBotRole(role: string, schema: string, password: string): Promise<void>;
  setBotRolePassword(role: string, password: string): Promise<void>;
  botRoleExists(role: string): Promise<boolean>;
}
