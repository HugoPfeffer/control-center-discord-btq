/**
 * Validates configuration documents against a bot's manifest schema:
 * the global document against the full schema with defaults applied,
 * a guild override against the subset of x-scope guild properties.
 */
import { Ajv2020, type ValidateFunction } from 'ajv/dist/2020.js';
import ajvFormats from 'ajv-formats';

export interface SchemaProperty {
  'x-scope'?: 'global' | 'guild';
  default?: unknown;
  properties?: Record<string, SchemaProperty>;
  items?: SchemaProperty;
  [k: string]: unknown;
}

export interface ConfigSchema {
  type: 'object';
  additionalProperties: false;
  properties: Record<string, SchemaProperty>;
  [k: string]: unknown;
}

export interface ValidationError {
  path: string;
  message: string;
}

export type Validation =
  { ok: true; document: Record<string, unknown> } | { ok: false; errors: ValidationError[] };

const KEYWORDS = ['x-scope', 'x-restartRequired', 'x-ui'] as const;

function ajv(useDefaults: boolean): Ajv2020 {
  const a = new Ajv2020({ allErrors: true, strict: true, useDefaults });
  ajvFormats.default(a);
  for (const k of KEYWORDS) a.addKeyword(k);
  return a;
}

function stripDefaults(p: SchemaProperty): SchemaProperty {
  const { default: _d, ...rest } = p;
  const out: SchemaProperty = { ...rest };
  if (rest.properties) {
    out.properties = Object.fromEntries(
      Object.entries(rest.properties).map(([k, v]) => [k, stripDefaults(v)]),
    );
  }
  if (rest.items) out.items = stripDefaults(rest.items);
  return out;
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export class ConfigValidator {
  private readonly global: ValidateFunction;
  private readonly guild: ValidateFunction;
  readonly guildScoped: ReadonlySet<string>;

  constructor(readonly schema: ConfigSchema) {
    const guildProps: Record<string, SchemaProperty> = {};
    for (const [name, prop] of Object.entries(schema.properties)) {
      if (prop['x-scope'] === 'guild') guildProps[name] = stripDefaults(prop);
    }
    this.guildScoped = new Set(Object.keys(guildProps));
    this.global = ajv(true).compile(schema);
    this.guild = ajv(false).compile({
      type: 'object',
      additionalProperties: false,
      properties: guildProps,
    });
  }

  static fromManifest(manifest: Record<string, unknown> | null): ConfigValidator | null {
    const schema = manifest?.['configSchema'];
    if (!isObject(schema) || !isObject(schema['properties'])) return null;
    return new ConfigValidator(schema as unknown as ConfigSchema);
  }

  defaults(): Record<string, unknown> {
    const doc: Record<string, unknown> = {};
    this.global(doc);
    return doc;
  }

  validateGlobal(input: unknown): Validation {
    if (!isObject(input))
      return { ok: false, errors: [{ path: '', message: 'must be an object' }] };
    const doc = structuredClone(input);
    if (this.global(doc)) return { ok: true, document: doc };
    return { ok: false, errors: this.errors(this.global) };
  }

  validateGuild(input: unknown): Validation {
    if (!isObject(input))
      return { ok: false, errors: [{ path: '', message: 'must be an object' }] };
    const doc = structuredClone(input);
    if (this.guild(doc)) return { ok: true, document: doc };
    return { ok: false, errors: this.errors(this.guild) };
  }

  private errors(fn: ValidateFunction): ValidationError[] {
    return (fn.errors ?? []).map((e) => {
      const extra: unknown = e.params['additionalProperty'];
      const detail = typeof extra === 'string' ? ` ("${extra}")` : '';
      return { path: e.instancePath, message: `${e.message ?? 'is invalid'}${detail}` };
    });
  }
}
