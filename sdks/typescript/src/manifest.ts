/**
 * Loads bots/<id>/bot.manifest.json and validates it against the protocol's
 * manifest schema. The served copy at GET /v1/manifest is the parsed file,
 * so the content is byte-equal to what the repository holds.
 */
import { readFile } from 'node:fs/promises';
import manifestSchema from '@platform/protocol/manifest.schema.json' with { type: 'json' };
import { Ajv2020 } from 'ajv/dist/2020.js';
import ajvFormats from 'ajv-formats';
import type { ErrorObject } from 'ajv';
import type { BotManifest, ConfigScope } from './protocol.js';

export class ManifestError extends Error {
  override readonly name = 'ManifestError';
  constructor(
    message: string,
    readonly problems: readonly string[] = [],
  ) {
    super(problems.length > 0 ? `${message}:\n  - ${problems.join('\n  - ')}` : message);
  }
}

export function formatAjvErrors(errors: readonly ErrorObject[] | null | undefined): string[] {
  return (errors ?? []).map((e) => {
    const extra: unknown = e.params['additionalProperty'];
    const detail = typeof extra === 'string' ? ` ("${extra}")` : '';
    return `${e.instancePath || '/'} ${e.message ?? 'is invalid'}${detail}`;
  });
}

const ajv = new Ajv2020({ allErrors: true, strict: true });
ajvFormats.default(ajv);
const validateManifest = ajv.compile(manifestSchema);

/**
 * Validates a parsed manifest object. Beyond the JSON Schema it checks what the
 * schema cannot: every top-level config property carries x-scope, and
 * capabilities.guildOverrides agrees with the schema.
 */
export function validateManifestObject(value: unknown): BotManifest {
  if (!validateManifest(value)) {
    throw new ManifestError(
      'bot.manifest.json is invalid',
      formatAjvErrors(validateManifest.errors),
    );
  }
  const manifest = value as BotManifest;
  const problems: string[] = [];
  const scopes: ConfigScope[] = [];
  for (const [name, prop] of Object.entries(manifest.configSchema.properties)) {
    const scope = prop['x-scope'];
    if (scope !== 'global' && scope !== 'guild') {
      problems.push(`/configSchema/properties/${name} must have x-scope "global" or "guild"`);
    } else {
      scopes.push(scope);
    }
  }
  const hasGuildScoped = scopes.includes('guild');
  if (manifest.capabilities.guildOverrides !== hasGuildScoped) {
    problems.push(
      `/capabilities/guildOverrides is ${String(manifest.capabilities.guildOverrides)} but the schema ${hasGuildScoped ? 'has' : 'has no'} guild-scoped properties`,
    );
  }
  if (problems.length > 0) throw new ManifestError('bot.manifest.json is invalid', problems);
  return manifest;
}

export async function loadManifest(path: string | URL): Promise<BotManifest> {
  let raw: string;
  try {
    raw = await readFile(path, 'utf8');
  } catch (err) {
    throw new ManifestError(`Cannot read ${String(path)}: ${(err as Error).message}`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new ManifestError(`${String(path)} is not valid JSON: ${(err as Error).message}`);
  }
  return validateManifestObject(parsed);
}

export const PRIVILEGED_INTENTS: ReadonlySet<string> = new Set([
  'GuildMembers',
  'GuildPresences',
  'MessageContent',
]);
