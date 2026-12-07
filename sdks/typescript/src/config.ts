/**
 * In-memory configuration with guild resolution. See docs/03-config-model.md.
 *
 * Effective config for a guild = schema defaults, then global values, then that
 * guild's overrides, replaced per top-level property. No deep merge.
 */
import { Ajv2020, type ValidateFunction } from 'ajv/dist/2020.js';
import ajvFormats from 'ajv-formats';
import type {
  ConfigDocument,
  ConfigPayload,
  ConfigPropertySchema,
  ConfigRejectReason,
  ConfigSchema,
} from './protocol.js';

export interface ConfigSnapshot<C> {
  version: number | null;
  global: C;
  guilds: Readonly<Record<string, Partial<C>>>;
}

export type ConfigChangeListener<C> = (
  previous: ConfigSnapshot<C>,
  next: ConfigSnapshot<C>,
) => void | Promise<void>;

export type ValidationResult =
  { ok: true; payload: ConfigPayload } | { ok: false; reasons: ConfigRejectReason[] };

/** What bot code sees. Typed by the generated config type. */
export interface ConfigAccessor<C> {
  /** The version currently applied, or null while running on schema defaults. */
  readonly version: number | null;
  /** Global values with defaults applied. */
  readonly global: Readonly<C>;
  /** Effective values for a guild. A missing or null guild id yields the global values. */
  forGuild(guildId: string | null | undefined): Readonly<C>;
}

const PLATFORM_KEYWORDS = ['x-scope', 'x-restartRequired', 'x-ui'] as const;

function newAjv(useDefaults: boolean): Ajv2020 {
  const ajv = new Ajv2020({ allErrors: true, strict: true, useDefaults });
  ajvFormats.default(ajv);
  for (const keyword of PLATFORM_KEYWORDS) ajv.addKeyword(keyword);
  return ajv;
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const inner of Object.values(value as Record<string, unknown>)) deepFreeze(inner);
  }
  return value;
}

function stripDefaults(schema: ConfigPropertySchema): ConfigPropertySchema {
  const { default: _default, ...rest } = schema;
  const out: ConfigPropertySchema = { ...rest };
  if (rest.properties) {
    out.properties = Object.fromEntries(
      Object.entries(rest.properties).map(([k, v]) => [k, stripDefaults(v)]),
    );
  }
  if (rest.items) out.items = stripDefaults(rest.items);
  return out;
}

export class ConfigStore<C extends object = ConfigDocument> implements ConfigAccessor<C> {
  private readonly validateGlobal: ValidateFunction;
  private readonly validateGuild: ValidateFunction;
  private readonly guildScoped: ReadonlySet<string>;
  private snapshot: ConfigSnapshot<C>;
  private readonly listeners = new Set<ConfigChangeListener<C>>();

  constructor(readonly schema: ConfigSchema) {
    const guildProps: Record<string, ConfigPropertySchema> = {};
    for (const [name, prop] of Object.entries(schema.properties)) {
      if (prop['x-scope'] === 'guild') guildProps[name] = stripDefaults(prop);
    }
    this.guildScoped = new Set(Object.keys(guildProps));
    this.validateGlobal = newAjv(true).compile(schema);
    this.validateGuild = newAjv(false).compile({
      type: 'object',
      additionalProperties: false,
      properties: guildProps,
    });
    this.snapshot = deepFreeze({ version: null, global: this.defaults(), guilds: {} });
  }

  /** Schema defaults alone. What the bot runs on when the control plane is unreachable. */
  defaults(): C {
    const doc: ConfigDocument = {};
    // useDefaults fills every top-level default; the contract requires one per property.
    this.validateGlobal(doc);
    return structuredClone(doc) as C;
  }

  get version(): number | null {
    return this.snapshot.version;
  }

  get global(): Readonly<C> {
    return this.snapshot.global;
  }

  forGuild(guildId: string | null | undefined): Readonly<C> {
    if (!guildId) return this.snapshot.global;
    const override = this.snapshot.guilds[guildId];
    if (!override) return this.snapshot.global;
    return Object.freeze({ ...this.snapshot.global, ...override });
  }

  current(): ConfigSnapshot<C> {
    return this.snapshot;
  }

  /** Validates a pushed payload. Never mutates store state. */
  validate(payload: unknown): ValidationResult {
    const reasons: ConfigRejectReason[] = [];
    if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
      return { ok: false, reasons: [{ path: '', message: 'body must be an object' }] };
    }
    const body = payload as Record<string, unknown>;
    const { version, global, guilds } = body;
    for (const key of Object.keys(body)) {
      if (!['version', 'global', 'guilds'].includes(key)) {
        reasons.push({ path: `/${key}`, message: 'unexpected property' });
      }
    }
    if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) {
      reasons.push({ path: '/version', message: 'must be an integer >= 1' });
    } else if (this.snapshot.version !== null && version < this.snapshot.version) {
      reasons.push({
        path: '/version',
        message: `is older than the applied version ${String(this.snapshot.version)}`,
      });
    }
    if (global === null || typeof global !== 'object' || Array.isArray(global)) {
      reasons.push({ path: '/global', message: 'must be an object' });
    }
    if (guilds === null || typeof guilds !== 'object' || Array.isArray(guilds)) {
      reasons.push({ path: '/guilds', message: 'must be an object' });
    }
    if (reasons.length > 0) return { ok: false, reasons };

    const nextGlobal = structuredClone(global) as ConfigDocument;
    if (!this.validateGlobal(nextGlobal)) {
      for (const e of this.validateGlobal.errors ?? []) {
        reasons.push({ path: `/global${e.instancePath}`, message: e.message ?? 'is invalid' });
      }
    }
    const nextGuilds: Record<string, ConfigDocument> = {};
    for (const [guildId, override] of Object.entries(guilds as Record<string, unknown>)) {
      if (!/^[0-9]{15,22}$/.test(guildId)) {
        reasons.push({ path: `/guilds/${guildId}`, message: 'key must be a Discord snowflake' });
        continue;
      }
      const copy = structuredClone(override);
      if (!this.validateGuild(copy)) {
        for (const e of this.validateGuild.errors ?? []) {
          reasons.push({
            path: `/guilds/${guildId}${e.instancePath}`,
            message: e.message ?? 'is invalid',
          });
        }
        continue;
      }
      nextGuilds[guildId] = copy as ConfigDocument;
    }
    if (reasons.length > 0) return { ok: false, reasons };
    return {
      ok: true,
      payload: { version: version as number, global: nextGlobal, guilds: nextGuilds },
    };
  }

  /** Swaps the configuration atomically and notifies listeners. Call validate() first. */
  async apply(
    payload: ConfigPayload,
  ): Promise<{ previous: ConfigSnapshot<C>; next: ConfigSnapshot<C> }> {
    const previous = this.snapshot;
    const next = deepFreeze({
      version: payload.version,
      global: payload.global as unknown as C,
      guilds: payload.guilds as Record<string, Partial<C>>,
    });
    this.snapshot = next;
    for (const listener of this.listeners) await listener(previous, next);
    return { previous, next };
  }

  onChange(listener: ConfigChangeListener<C>): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  isGuildScoped(property: string): boolean {
    return this.guildScoped.has(property);
  }
}
