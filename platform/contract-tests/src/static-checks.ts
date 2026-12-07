/**
 * Checks that need only the repository: the manifest file, its configSchema
 * against config-schema.rules.json, and the folder shape from
 * docs/02-bot-contract.md section 4.
 */
import { existsSync, readFileSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';
import rules from '@platform/protocol/config-schema.rules.json' with { type: 'json' };
import { Ajv2020 } from 'ajv/dist/2020.js';
import ajvFormats from 'ajv-formats';
import type { CheckContext } from './report.js';
import type { ProtocolValidators } from './openapi.js';

export interface LoadedManifest {
  raw: string;
  value: Record<string, unknown>;
  id: string;
  configSchema: Record<string, unknown>;
}

export const REQUIRED_FILES = [
  'bot.manifest.json',
  'Dockerfile',
  'README.md',
  'AGENTS.md',
  'CLAUDE.md',
] as const;
export const REQUIRED_DIRS = ['src', 'migrations', 'test'] as const;

const PRIVILEGED = new Set(['GuildMembers', 'GuildPresences', 'MessageContent']);

type Schema = Record<string, unknown>;

function isObject(v: unknown): v is Schema {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export function readManifestFile(botDir: string, ctx: CheckContext): LoadedManifest | null {
  const path = join(botDir, 'bot.manifest.json');
  if (!existsSync(path)) {
    ctx.fail('bot.manifest.json is missing');
    return null;
  }
  const raw = readFileSync(path, 'utf8');
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch (err) {
    ctx.fail(`bot.manifest.json is not valid JSON: ${(err as Error).message}`);
    return null;
  }
  if (!isObject(value)) {
    ctx.fail('bot.manifest.json must be an object');
    return null;
  }
  const id = typeof value['id'] === 'string' ? value['id'] : '';
  const configSchema = isObject(value['configSchema']) ? value['configSchema'] : {};
  return { raw, value, id, configSchema };
}

/** Check 1: manifest valid, id matches folder and label, configSchema follows the rules. */
export function checkManifest(
  botDir: string,
  validators: ProtocolValidators,
  ctx: CheckContext,
): LoadedManifest | null {
  const manifest = readManifestFile(botDir, ctx);
  if (!manifest) return null;

  for (const problem of validators.problems('Manifest', manifest.value)) {
    ctx.fail(`manifest ${problem}`);
  }
  const folder = basename(botDir);
  ctx.assert(
    manifest.id === folder,
    `manifest id "${manifest.id}" does not match folder "${folder}"`,
  );

  const dockerfile = join(botDir, 'Dockerfile');
  if (existsSync(dockerfile)) {
    const text = readFileSync(dockerfile, 'utf8');
    const label = new RegExp(`^\\s*LABEL\\s+platform\\.bot\\.id="?${manifest.id}"?\\s*$`, 'm');
    ctx.assert(label.test(text), `Dockerfile must contain LABEL platform.bot.id="${manifest.id}"`);
  }

  const discord = manifest.value['discord'];
  if (isObject(discord) && Array.isArray(discord['intents'])) {
    for (const intent of discord['intents']) {
      if (typeof intent === 'string' && PRIVILEGED.has(intent)) {
        ctx.warn(`privileged intent ${intent}: enable it in the Discord developer portal too`);
      }
    }
  }

  checkConfigSchemaRules(manifest.configSchema, ctx);

  const capabilities = manifest.value['capabilities'];
  const props = isObject(manifest.configSchema['properties'])
    ? manifest.configSchema['properties']
    : {};
  const hasGuild = Object.values(props).some((p) => isObject(p) && p['x-scope'] === 'guild');
  if (isObject(capabilities) && typeof capabilities['guildOverrides'] === 'boolean') {
    ctx.assert(
      capabilities['guildOverrides'] === hasGuild,
      `capabilities.guildOverrides is ${String(capabilities['guildOverrides'])} but the schema ${hasGuild ? 'has' : 'has no'} guild-scoped properties`,
    );
  }
  return manifest;
}

/** The constraints from config-schema.rules.json, reported one per violation. */
export function checkConfigSchemaRules(schema: Schema, ctx: CheckContext): void {
  const secretName = new RegExp(
    rules.secrets.forbiddenNamePattern,
    rules.secrets.forbiddenNamePatternFlags,
  );
  const forbiddenFormats = new Set<string>(rules.secrets.forbiddenFormats);
  const scopes = new Set<string>(rules.scopes);
  const maxDepth = rules.nesting.maxObjectDepth;

  ctx.assert(schema['type'] === 'object', 'configSchema.type must be "object"');
  ctx.assert(
    schema['additionalProperties'] === false,
    'configSchema.additionalProperties must be false',
  );
  const props = schema['properties'];
  if (!isObject(props)) {
    ctx.fail('configSchema.properties must be an object');
    return;
  }

  const ajv = new Ajv2020({ allErrors: true, strict: true });
  ajvFormats.default(ajv);
  for (const keyword of Object.keys(rules.extensions)) ajv.addKeyword(keyword);
  try {
    ajv.compile(schema);
  } catch (err) {
    ctx.fail(`configSchema does not compile as JSON Schema 2020-12: ${(err as Error).message}`);
  }

  for (const [name, prop] of Object.entries(props)) {
    const path = `/properties/${name}`;
    if (!isObject(prop)) {
      ctx.fail(`${path} must be a schema object`);
      continue;
    }
    const scope = prop['x-scope'];
    ctx.assert(
      typeof scope === 'string' && scopes.has(scope),
      `${path} must have x-scope "global" or "guild"`,
    );
    ctx.assert(prop['default'] !== undefined, `${path} must have a default`);
    walk(prop, path, 0, false);
  }

  function walk(prop: Schema, path: string, depth: number, insideArray: boolean): void {
    const name = path.split('/').at(-1) ?? '';
    if (secretName.test(name))
      ctx.fail(`${path} looks like a secret; secrets live in the env file`);
    if (typeof prop['format'] === 'string' && forbiddenFormats.has(prop['format'])) {
      ctx.fail(`${path} uses format "${prop['format']}", which is forbidden`);
    }
    if (prop['x-restartRequired'] !== undefined && typeof prop['x-restartRequired'] !== 'boolean') {
      ctx.fail(`${path} x-restartRequired must be a boolean`);
    }
    const ui = prop['x-ui'];
    if (ui !== undefined) {
      if (!isObject(ui)) ctx.fail(`${path} x-ui must be an object`);
      else {
        const widgets = new Set<string>(rules.extensions['x-ui'].properties.widget.enum);
        if (
          ui['widget'] !== undefined &&
          !(typeof ui['widget'] === 'string' && widgets.has(ui['widget']))
        ) {
          ctx.fail(`${path} x-ui.widget must be one of ${[...widgets].join(', ')}`);
        }
      }
    }
    const nested = prop['properties'];
    if (isObject(nested)) {
      if (depth + 1 > maxDepth) {
        ctx.fail(`${path} nests objects deeper than ${String(maxDepth)} levels`);
        return;
      }
      for (const [childName, child] of Object.entries(nested)) {
        if (!isObject(child)) continue;
        if (!insideArray && child['default'] === undefined) {
          ctx.fail(`${path}/properties/${childName} must have a default`);
        }
        walk(child, `${path}/properties/${childName}`, depth + 1, insideArray);
      }
    }
    const items = prop['items'];
    if (isObject(items)) walk(items, `${path}/items`, depth, true);
  }
}

/** The repository-shape half of check 9. */
export function checkFolderShape(botDir: string, ctx: CheckContext): void {
  for (const file of REQUIRED_FILES) {
    const path = join(botDir, file);
    ctx.assert(existsSync(path) && statSync(path).isFile(), `${file} is missing`);
  }
  for (const dir of REQUIRED_DIRS) {
    const path = join(botDir, dir);
    ctx.assert(existsSync(path) && statSync(path).isDirectory(), `${dir}/ is missing`);
  }
  const claude = join(botDir, 'CLAUDE.md');
  if (existsSync(claude)) {
    const text = readFileSync(claude, 'utf8');
    ctx.assert(text.trim() === '@AGENTS.md', 'CLAUDE.md must contain only "@AGENTS.md"');
  }
  const agents = join(botDir, 'AGENTS.md');
  if (existsSync(agents)) {
    const text = readFileSync(agents, 'utf8').trim();
    ctx.assert(text.length >= 200, 'AGENTS.md must have real content (at least 200 characters)');
  }
}
