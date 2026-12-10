/**
 * Postgres Store over the `platform` schema. Connects as platform_cp, which
 * owns the schema and has CREATEROLE so `provision` can create bot roles.
 * Migrations: migrations/NNNN_*.sql, tracked in platform._migrations.
 */
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import postgres, { type Sql } from 'postgres';
import type { Logger } from '../logger.js';
import {
  GLOBAL_GUILD,
  type BotPatch,
  type BotRow,
  type CurrentRow,
  type DeliveryRow,
  type EventRow,
  HEALTH_WORST_FIRST,
  type HealthBucketRow,
  type HealthRow,
  type MediaRow,
  type RevisionRow,
  type SessionRow,
  type Store,
} from './types.js';

type Row = Record<string, unknown>;

const MIGRATIONS_DIR = fileURLToPath(new URL('../../migrations/', import.meta.url));
const MIGRATION_FILE = /^\d{4}_[a-z0-9_-]+\.sql$/;
const IDENT = /^[a-z_][a-z0-9_]*$/;

function ident(name: string): string {
  if (!IDENT.test(name)) throw new Error(`unsafe identifier "${name}"`);
  return `"${name}"`;
}

function botRow(r: Row): BotRow {
  return {
    id: r['id'] as string,
    name: r['name'] as string,
    description: (r['description'] as string | null) ?? null,
    version: (r['version'] as string | null) ?? null,
    manifest: (r['manifest'] as Record<string, unknown> | null) ?? null,
    protocolToken: r['protocol_token'] as string,
    state: r['state'] as BotRow['state'],
    desiredState: r['desired_state'] as BotRow['desiredState'],
    firstSeenAt: r['first_seen_at'] as Date,
    lastSeenAt: r['last_seen_at'] as Date,
  };
}

export class PgStore implements Store {
  constructor(
    readonly sql: Sql,
    private readonly logger: Logger,
  ) {}

  static open(url: string, logger: Logger): PgStore {
    return new PgStore(
      postgres(url, { max: 10, idle_timeout: 30, connect_timeout: 10, onnotice: () => undefined }),
      logger,
    );
  }

  async migrate(): Promise<string[]> {
    const files = (await readdir(MIGRATIONS_DIR)).filter((f) => MIGRATION_FILE.test(f)).sort();
    await this.sql`create schema if not exists platform`;
    await this.sql`
      create table if not exists platform._migrations (
        name text primary key,
        applied_at timestamptz not null default now()
      )`;
    const applied = new Set(
      (await this.sql<{ name: string }[]>`select name from platform._migrations`).map(
        (r) => r.name,
      ),
    );
    const done: string[] = [];
    for (const file of files) {
      if (applied.has(file)) continue;
      const body = await readFile(join(MIGRATIONS_DIR, file), 'utf8');
      await this.sql.begin(async (tx) => {
        await tx.unsafe(body);
        await tx`insert into platform._migrations (name) values (${file})`;
      });
      this.logger.info('migration applied', { migration: file });
      done.push(file);
    }
    return done;
  }

  async ping(): Promise<boolean> {
    try {
      await this.sql`select 1`;
      return true;
    } catch {
      return false;
    }
  }

  async close(): Promise<void> {
    await this.sql.end({ timeout: 5 });
  }

  async listBots(): Promise<BotRow[]> {
    const rows = await this.sql<Row[]>`select * from platform.bots order by id`;
    return rows.map(botRow);
  }
  async getBot(id: string): Promise<BotRow | null> {
    const rows = await this.sql<Row[]>`select * from platform.bots where id = ${id}`;
    return rows[0] ? botRow(rows[0]) : null;
  }
  async insertBot(
    row: Pick<BotRow, 'id' | 'name' | 'protocolToken'> & Partial<BotRow>,
  ): Promise<BotRow> {
    const rows = await this.sql<Row[]>`
      insert into platform.bots (id, name, description, version, manifest, protocol_token, state, desired_state)
      values (${row.id}, ${row.name}, ${row.description ?? null}, ${row.version ?? null},
              ${row.manifest ? this.sql.json(row.manifest) : null}, ${row.protocolToken},
              ${row.state ?? 'unknown'}, ${row.desiredState ?? 'running'})
      returning *`;
    const inserted = rows[0];
    if (!inserted) throw new Error('insert returned no row');
    return botRow(inserted);
  }
  async updateBot(id: string, patch: BotPatch): Promise<void> {
    const cols: Row = {};
    if (patch.name !== undefined) cols['name'] = patch.name;
    if (patch.description !== undefined) cols['description'] = patch.description;
    if (patch.version !== undefined) cols['version'] = patch.version;
    if (patch.manifest !== undefined) {
      cols['manifest'] = patch.manifest === null ? null : this.sql.json(patch.manifest);
    }
    if (patch.protocolToken !== undefined) cols['protocol_token'] = patch.protocolToken;
    if (patch.state !== undefined) cols['state'] = patch.state;
    if (patch.desiredState !== undefined) cols['desired_state'] = patch.desiredState;
    if (patch.lastSeenAt !== undefined) cols['last_seen_at'] = patch.lastSeenAt;
    if (Object.keys(cols).length === 0) return;
    await this.sql`update platform.bots set ${this.sql(cols)} where id = ${id}`;
  }

  async insertHealth(row: HealthRow): Promise<void> {
    await this.sql`
      insert into platform.bot_health (bot_id, checked_at, status, config_version, payload)
      values (${row.botId}, ${row.checkedAt}, ${row.status}, ${row.configVersion}, ${this.sql.json(row.payload)})
      on conflict do nothing`;
  }
  async listHealth(botId: string, since: Date): Promise<HealthRow[]> {
    const rows = await this.sql<Row[]>`
      select * from platform.bot_health where bot_id = ${botId} and checked_at >= ${since}
      order by checked_at`;
    return rows.map(healthRow);
  }
  async latestHealth(botId: string): Promise<HealthRow | null> {
    const rows = await this.sql<Row[]>`
      select * from platform.bot_health where bot_id = ${botId} order by checked_at desc limit 1`;
    return rows[0] ? healthRow(rows[0]) : null;
  }
  async pruneHealth(before: Date): Promise<number> {
    const r = await this.sql`delete from platform.bot_health where checked_at < ${before}`;
    return r.count;
  }
  async worstHealthByBucket(
    botIds: readonly string[],
    since: Date,
    until: Date,
    bucketMinutes: number,
  ): Promise<HealthBucketRow[]> {
    if (botIds.length === 0) return [];
    // One pass: the severity CASE ranks statuses (5 is the worst), max() keeps the worst per
    // bot and bucket, and the bucket is the whole number of bucket lengths since `since`.
    // The bot_id filter lets the primary key (bot_id, checked_at) serve the range.
    // Unknown statuses rank as degraded, as healthRank() does for the memory store.
    const bucketSeconds = bucketMinutes * 60;
    const ids = [...botIds];
    const rows = await this.sql<Row[]>`
      select bot_id, bucket, max(severity) as severity from (
        select bot_id,
          floor(extract(epoch from (checked_at - ${since}::timestamptz)) / ${bucketSeconds}::int)::int as bucket,
          case status
            when 'unreachable' then 5
            when 'degraded' then 4
            when 'starting' then 3
            when 'stopping' then 2
            when 'ok' then 1
            else 4
          end as severity
        from platform.bot_health
        where bot_id = any(${ids}::text[])
          and checked_at >= ${since}::timestamptz and checked_at < ${until}::timestamptz
      ) samples
      group by bot_id, bucket`;
    return rows.map((r) => ({
      botId: r['bot_id'] as string,
      bucket: Number(r['bucket']),
      // Severity 5 is HEALTH_WORST_FIRST[0]; the list is ordered worst first.
      status: HEALTH_WORST_FIRST[5 - Number(r['severity'])] ?? 'degraded',
    }));
  }

  async getConfigCurrent(botId: string): Promise<CurrentRow[]> {
    const rows = await this.sql<Row[]>`
      select guild_id, document, version from platform.config_current where bot_id = ${botId}`;
    return rows.map((r) => ({
      guildId: r['guild_id'] as string,
      document: r['document'] as Record<string, unknown>,
      version: r['version'] as number,
    }));
  }
  async writeConfig(
    botId: string,
    guildId: string,
    document: Record<string, unknown>,
    changedBy: string,
  ): Promise<number> {
    return this.sql.begin(async (tx) => {
      // Serialise writers per bot so versions stay monotonic.
      await tx`select id from platform.bots where id = ${botId} for update`;
      const rows = await tx<{ next: number }[]>`
        select coalesce(max(version), 0) + 1 as next from platform.config_revisions where bot_id = ${botId}`;
      const next = rows[0]?.next ?? 1;
      await tx`
        insert into platform.config_revisions (bot_id, version, guild_id, document, changed_by)
        values (${botId}, ${next}, ${guildId}, ${tx.json(document)}, ${changedBy})`;
      if (guildId !== GLOBAL_GUILD && Object.keys(document).length === 0) {
        await tx`delete from platform.config_current where bot_id = ${botId} and guild_id = ${guildId}`;
      } else {
        await tx`
          insert into platform.config_current (bot_id, guild_id, document, version)
          values (${botId}, ${guildId}, ${tx.json(document)}, ${next})
          on conflict (bot_id, guild_id) do update set document = excluded.document, version = excluded.version`;
      }
      return next;
    });
  }
  async listRevisions(botId: string, limit: number): Promise<RevisionRow[]> {
    const rows = await this.sql<Row[]>`
      select * from platform.config_revisions where bot_id = ${botId} order by version desc limit ${limit}`;
    return rows.map(revisionRow);
  }
  async getRevision(botId: string, version: number): Promise<RevisionRow | null> {
    const rows = await this.sql<Row[]>`
      select * from platform.config_revisions where bot_id = ${botId} and version = ${version}`;
    return rows[0] ? revisionRow(rows[0]) : null;
  }
  async getDelivery(botId: string): Promise<DeliveryRow | null> {
    const rows = await this.sql<
      Row[]
    >`select * from platform.config_delivery where bot_id = ${botId}`;
    const r = rows[0];
    if (!r) return null;
    return {
      botId,
      pushedVersion: (r['pushed_version'] as number | null) ?? null,
      appliedVersion: (r['applied_version'] as number | null) ?? null,
      lastPushAt: (r['last_push_at'] as Date | null) ?? null,
      lastError: (r['last_error'] as string | null) ?? null,
    };
  }
  async setDelivery(botId: string, patch: Partial<Omit<DeliveryRow, 'botId'>>): Promise<void> {
    const cols: Row = {};
    if (patch.pushedVersion !== undefined) cols['pushed_version'] = patch.pushedVersion;
    if (patch.appliedVersion !== undefined) cols['applied_version'] = patch.appliedVersion;
    if (patch.lastPushAt !== undefined) cols['last_push_at'] = patch.lastPushAt;
    if (patch.lastError !== undefined) cols['last_error'] = patch.lastError;
    await this
      .sql`insert into platform.config_delivery (bot_id) values (${botId}) on conflict do nothing`;
    if (Object.keys(cols).length === 0) return;
    await this.sql`update platform.config_delivery set ${this.sql(cols)} where bot_id = ${botId}`;
  }

  async insertEvent(
    botId: string | null,
    kind: string,
    payload?: Record<string, unknown>,
  ): Promise<void> {
    await this.sql`
      insert into platform.events (bot_id, kind, payload)
      values (${botId}, ${kind}, ${payload ? this.sql.json(payload) : null})`;
  }
  async listEvents(botId: string | null, limit: number): Promise<EventRow[]> {
    const rows =
      botId === null
        ? await this.sql<Row[]>`select * from platform.events order by id desc limit ${limit}`
        : await this.sql<Row[]>`
            select * from platform.events where bot_id = ${botId} order by id desc limit ${limit}`;
    return rows.map((r) => ({
      id: Number(r['id']),
      botId: (r['bot_id'] as string | null) ?? null,
      kind: r['kind'] as string,
      payload: (r['payload'] as Record<string, unknown> | null) ?? null,
      occurredAt: r['occurred_at'] as Date,
    }));
  }
  async pruneEvents(before: Date): Promise<number> {
    const r = await this.sql`delete from platform.events where occurred_at < ${before}`;
    return r.count;
  }

  async createSession(row: SessionRow): Promise<void> {
    await this.sql`
      insert into platform.sessions (id, discord_user_id, discord_username, created_at, expires_at)
      values (${row.id}, ${row.discordUserId}, ${row.discordUsername}, ${row.createdAt}, ${row.expiresAt})`;
  }
  async getSession(id: string): Promise<SessionRow | null> {
    const rows = await this.sql<Row[]>`select * from platform.sessions where id = ${id}`;
    const r = rows[0];
    if (!r) return null;
    return {
      id: r['id'] as string,
      discordUserId: r['discord_user_id'] as string,
      discordUsername: r['discord_username'] as string,
      createdAt: r['created_at'] as Date,
      expiresAt: r['expires_at'] as Date,
    };
  }
  async deleteSession(id: string): Promise<void> {
    await this.sql`delete from platform.sessions where id = ${id}`;
  }
  async pruneSessions(now: Date): Promise<number> {
    const r = await this.sql`delete from platform.sessions where expires_at <= ${now}`;
    return r.count;
  }

  async insertMedia(row: Pick<MediaRow, 'id' | 'contentType' | 'bytes'>, now: Date): Promise<void> {
    // The id is the SHA-256 of the bytes, so a conflict means the same bytes: keep them
    // and restart their 24 hours (D-48).
    await this.sql`
      insert into platform.media (id, content_type, bytes, size, created_at, used)
      values (${row.id}, ${row.contentType}, ${row.bytes}, ${row.bytes.length}, ${now}, false)
      on conflict (id) do update set created_at = excluded.created_at, used = false`;
  }
  async getMedia(id: string): Promise<MediaRow | null> {
    const rows = await this.sql<Row[]>`select * from platform.media where id = ${id}`;
    const r = rows[0];
    if (!r) return null;
    return {
      id: r['id'] as string,
      contentType: r['content_type'] as string,
      bytes: r['bytes'] as Buffer,
      size: r['size'] as number,
      createdAt: r['created_at'] as Date,
      used: r['used'] as boolean,
    };
  }
  async sweepMedia(referencedIds: readonly string[], abandonedBefore: Date): Promise<number> {
    const ids = [...referencedIds];
    return this.sql.begin(async (tx) => {
      // No references is a separate statement, so no empty array is ever sent as a parameter.
      if (ids.length === 0) {
        const r = await tx`
          delete from platform.media where used or created_at < ${abandonedBefore}::timestamptz`;
        return r.count;
      }
      await tx`update platform.media set used = true where id = any(${ids}::text[]) and not used`;
      const r = await tx`
        delete from platform.media
        where id <> all(${ids}::text[]) and (used or created_at < ${abandonedBefore}::timestamptz)`;
      return r.count;
    });
  }

  async botRoleExists(role: string): Promise<boolean> {
    const rows = await this.sql`select 1 from pg_roles where rolname = ${role}`;
    return rows.length > 0;
  }
  async createBotRole(role: string, schema: string, password: string): Promise<void> {
    const r = ident(role);
    const s = ident(schema);
    const pw = password.replaceAll("'", "''");
    await this.sql.begin(async (tx) => {
      // platform_cp owns the schema (Postgres 16 will not let a CREATEROLE user hand ownership
      // to a role it cannot SET ROLE to); the bot role gets USAGE and CREATE and owns its tables.
      await tx.unsafe(`create role ${r} login password '${pw}'`);
      await tx.unsafe(`create schema if not exists ${s}`);
      await tx.unsafe(`grant usage, create on schema ${s} to ${r}`);
      await tx.unsafe(`alter role ${r} set search_path = ${s}`);
      await tx.unsafe(`revoke all on schema public from ${r}`);
    });
  }
  async setBotRolePassword(role: string, password: string): Promise<void> {
    const pw = password.replaceAll("'", "''");
    await this.sql.unsafe(`alter role ${ident(role)} password '${pw}'`);
  }
}

function healthRow(r: Row): HealthRow {
  return {
    botId: r['bot_id'] as string,
    checkedAt: r['checked_at'] as Date,
    status: r['status'] as HealthRow['status'],
    configVersion: (r['config_version'] as number | null) ?? null,
    payload: r['payload'] as Record<string, unknown>,
  };
}

function revisionRow(r: Row): RevisionRow {
  return {
    id: Number(r['id']),
    botId: r['bot_id'] as string,
    version: r['version'] as number,
    guildId: r['guild_id'] as string,
    document: r['document'] as Record<string, unknown>,
    changedBy: r['changed_by'] as string,
    changedAt: r['changed_at'] as Date,
  };
}
