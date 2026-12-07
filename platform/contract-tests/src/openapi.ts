/**
 * Response-shape validators built from platform/protocol/bot.openapi.yaml, so
 * a bot's wire format is checked against the contract document itself and not
 * against anything an SDK says.
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import manifestSchema from '@platform/protocol/manifest.schema.json' with { type: 'json' };
import { Ajv2020, type ValidateFunction } from 'ajv/dist/2020.js';
import ajvFormats from 'ajv-formats';
import { parse } from 'yaml';

export type SchemaName =
  | 'Error'
  | 'Health'
  | 'GuildList'
  | 'ConfigPayload'
  | 'ConfigApplied'
  | 'ConfigRejected'
  | 'ShutdownAccepted';

interface OpenApiDocument {
  components: { schemas: Record<string, unknown> };
}

const require = createRequire(import.meta.url);

export function loadBotOpenApi(): OpenApiDocument {
  const path = require.resolve('@platform/protocol/bot.openapi.yaml');
  return parse(readFileSync(path, 'utf8')) as OpenApiDocument;
}

export function formatErrors(fn: ValidateFunction): string[] {
  return (fn.errors ?? []).map((e) => {
    const extra: unknown = e.params['additionalProperty'];
    const detail = typeof extra === 'string' ? ` ("${extra}")` : '';
    return `${e.instancePath || '/'} ${e.message ?? 'is invalid'}${detail}`;
  });
}

export class ProtocolValidators {
  private readonly ajv: Ajv2020;
  private readonly cache = new Map<string, ValidateFunction>();

  constructor(doc: OpenApiDocument = loadBotOpenApi()) {
    this.ajv = new Ajv2020({ allErrors: true, strict: true });
    ajvFormats.default(this.ajv);
    // OpenAPI keeps schemas under components/schemas; JSON Schema wants $defs.
    const defs = JSON.parse(
      JSON.stringify(doc.components.schemas).replaceAll('#/components/schemas/', '#/$defs/'),
    ) as Record<string, unknown>;
    this.ajv.addSchema({ $id: 'bot.openapi', $defs: defs });
    this.ajv.addSchema({ ...manifestSchema, $id: 'manifest.schema' });
  }

  validator(name: SchemaName | 'Manifest'): ValidateFunction {
    const cached = this.cache.get(name);
    if (cached) return cached;
    const ref = name === 'Manifest' ? 'manifest.schema' : `bot.openapi#/$defs/${name}`;
    const fn = this.ajv.compile({ $ref: ref });
    this.cache.set(name, fn);
    return fn;
  }

  /** Returns an empty array when the value matches. */
  problems(name: SchemaName | 'Manifest', value: unknown): string[] {
    const fn = this.validator(name);
    if (fn(value)) return [];
    return formatErrors(fn);
  }
}
