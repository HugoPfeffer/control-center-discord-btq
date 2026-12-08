/**
 * The platform schema as TypeScript. docs/04-data-model.md is the source; the
 * Postgres implementation is src/db/pg.ts and an in-memory one backs unit tests.
 */
export type BotState = 'unprovisioned' | 'running' | 'stopped' | 'crash_looping' | 'unknown';
export type DesiredState = 'running' | 'stopped';
export type HealthStatus = 'ok' | 'degraded' | 'starting' | 'stopping' | 'unreachable';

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

export interface SessionRow {
  id: string;
  discordUserId: string;
  discordUsername: string;
  createdAt: Date;
  expiresAt: Date;
}

export interface Store {
  migrate(): Promise<string[]>;
  ping(): Promise<boolean>;
  close(): Promise<void>;

  listBots(): Promise<BotRow[]>;
  getBot(id: string): Promise<BotRow | null>;
  getBotByToken(token: string): Promise<BotRow | null>;
  /** Inserts the row a provision creates. Fails if the id exists. */
  insertBot(row: Pick<BotRow, 'id' | 'name' | 'protocolToken'> & Partial<BotRow>): Promise<BotRow>;
  updateBot(id: string, patch: BotPatch): Promise<void>;

  insertHealth(row: HealthRow): Promise<void>;
  listHealth(botId: string, since: Date): Promise<HealthRow[]>;
  latestHealth(botId: string): Promise<HealthRow | null>;
  pruneHealth(before: Date): Promise<number>;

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

  /** Postgres-only operations behind `provision`. The memory store records them. */
  createBotRole(role: string, schema: string, password: string): Promise<void>;
  setBotRolePassword(role: string, password: string): Promise<void>;
  botRoleExists(role: string): Promise<boolean>;
}
