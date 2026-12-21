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
import { misnamedMigrations } from './database.js';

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

/** One node of the embed shape in config-schema.rules.json. */
interface EmbedRule {
  readonly type: string;
  readonly pattern?: string;
  readonly maxLength?: number;
  readonly maxItems?: number;
  readonly url?: boolean;
  readonly properties?: Readonly<Record<string, EmbedRule>>;
  readonly items?: EmbedRule;
}

const embedRules = rules.widgets.embed;
const audioRules = rules.widgets.audio;

function isObject(v: unknown): v is Schema {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function isStringArray(v: unknown): v is string[] {
  return Array.isArray(v) && v.every((item: unknown) => typeof item === 'string');
}

/** Checks a schema node against the rule for the same place in the embed shape. */
function checkEmbedValue(node: Schema, rule: EmbedRule, path: string, ctx: CheckContext): void {
  if (node['type'] !== rule.type) {
    ctx.fail(`${path} must be type "${rule.type}"`);
    return;
  }
  if (rule.type === 'object') {
    checkEmbedObject(node, rule.properties ?? {}, path, ctx);
  } else if (rule.type === 'array') {
    const maxItems = node['maxItems'];
    if (typeof maxItems !== 'number') {
      ctx.fail(`${path} must declare maxItems`);
    } else if (rule.maxItems !== undefined && maxItems > rule.maxItems) {
      ctx.fail(`${path} maxItems must be at most ${String(rule.maxItems)}`);
    }
    const items = node['items'];
    if (!isObject(items)) ctx.fail(`${path}/items must be a schema object`);
    else if (rule.items) checkEmbedValue(items, rule.items, `${path}/items`, ctx);
  } else if (rule.type === 'string') {
    // A URL key carries the shared urlPattern; color carries its own pattern and is exempt from maxLength.
    const expected = rule.url === true ? embedRules.urlPattern : rule.pattern;
    if (expected !== undefined && node['pattern'] !== expected) {
      ctx.fail(`${path} must have pattern ${JSON.stringify(expected)}`);
    }
    if (rule.pattern === undefined) {
      const maxLength = node['maxLength'];
      if (typeof maxLength !== 'number') {
        ctx.fail(`${path} must declare maxLength`);
      } else if (rule.maxLength !== undefined && maxLength > rule.maxLength) {
        ctx.fail(`${path} maxLength must be at most ${String(rule.maxLength)}`);
      }
    }
  }
}

/**
 * required must name exactly the declared property names, so a guild override is validated
 * as the whole object (overrides are validated without defaults).
 */
function checkRequiredLists(node: Schema, props: Schema, path: string, ctx: CheckContext): void {
  const declaredKeys = Object.keys(props);
  const required = node['required'];
  const listed = isStringArray(required) ? required : [];
  const missing = declaredKeys.filter((key) => !listed.includes(key));
  if (missing.length > 0) {
    ctx.fail(`${path} must list every property in required (missing: ${missing.join(', ')})`);
  }
  const extra = listed.filter((key) => !declaredKeys.includes(key));
  if (extra.length > 0) {
    ctx.fail(`${path} required lists ${extra.join(', ')}, which is not a property`);
  }
}

/** An embed object (top level, author, footer or a fields item) is closed and uses only declared keys. */
function checkEmbedObject(
  node: Schema,
  shape: Readonly<Record<string, EmbedRule>>,
  path: string,
  ctx: CheckContext,
): void {
  if (node['additionalProperties'] !== false) {
    ctx.fail(`${path} must have additionalProperties false`);
  }
  const declared = new Map<string, EmbedRule>(Object.entries(shape));
  const props = node['properties'];
  if (!isObject(props)) {
    ctx.fail(`${path} must declare properties`);
    return;
  }
  checkRequiredLists(node, props, path, ctx);
  for (const [key, child] of Object.entries(props)) {
    const childPath = `${path}/properties/${key}`;
    const rule = declared.get(key);
    if (!rule) {
      ctx.fail(`${childPath} is not a property of the embed widget`);
      continue;
    }
    if (!isObject(child)) {
      ctx.fail(`${childPath} must be a schema object`);
      continue;
    }
    checkEmbedValue(child, rule, childPath, ctx);
  }
}

/**
 * x-ui.widget "audio" (D-58): a string whose pattern is the upload URL shape, or its optional form.
 * Anything else would let a config hold a value the dashboard cannot have produced.
 */
function checkAudioValue(node: Schema, path: string, ctx: CheckContext): void {
  if (node['type'] !== 'string') {
    ctx.fail(`${path} must be type "string" for widget "audio"`);
    return;
  }
  const pattern = node['pattern'];
  if (pattern !== audioRules.audioPattern && pattern !== audioRules.optionalAudioPattern) {
    ctx.fail(
      `${path} must have pattern ${JSON.stringify(audioRules.audioPattern)} or ${JSON.stringify(audioRules.optionalAudioPattern)} for widget "audio"`,
    );
  }
}

/**
 * One x-ui.previewValues entry: a string, or { when, true, false } where `when` names a top-level
 * boolean property (D-45). The keys of the object are exactly those three, and the two samples are strings.
 */
function checkPreviewSample(
  entry: unknown,
  name: string,
  path: string,
  rootProps: Schema,
  ctx: CheckContext,
): void {
  const where = `${path} x-ui.previewValues.${name}`;
  if (typeof entry === 'string') return;
  if (!isObject(entry)) {
    ctx.fail(`${where} must be a string or an object with when, true and false`);
    return;
  }
  const expected = ['when', 'true', 'false'];
  const keys = Object.keys(entry);
  const missing = expected.filter((key) => !keys.includes(key));
  const extra = keys.filter((key) => !expected.includes(key));
  if (missing.length > 0 || extra.length > 0) {
    ctx.fail(
      `${where} must have exactly the keys when, true and false` +
        (missing.length > 0 ? ` (missing: ${missing.join(', ')})` : '') +
        (extra.length > 0 ? ` (extra: ${extra.join(', ')})` : ''),
    );
  }
  if (typeof entry['true'] !== 'string' || typeof entry['false'] !== 'string') {
    ctx.fail(`${where} true and false must be strings`);
  }
  const when = entry['when'];
  if (typeof when !== 'string') {
    ctx.fail(`${where}.when must be a string naming a top-level property`);
    return;
  }
  const target = rootProps[when];
  if (!isObject(target)) {
    ctx.fail(`${where}.when names "${when}", which is not a top-level property`);
  } else if (target['type'] !== 'boolean') {
    ctx.fail(`${where}.when names "${when}", which is not a boolean property`);
  }
}

/** x-ui.previewValues and x-ui.previewMessages: shape, the widget they need, and names that exist. */
function checkPreviewKeys(ui: Schema, path: string, rootProps: Schema, ctx: CheckContext): void {
  const keys = rules.extensions['x-ui'].properties;
  const widgetFor = {
    previewValues: keys.previewValues.onlyWithWidget,
    previewMessages: keys.previewMessages.onlyWithWidget,
  };
  const values = ui['previewValues'];
  if (values !== undefined) {
    if (ui['widget'] !== widgetFor.previewValues) {
      ctx.fail(
        `${path} x-ui.previewValues is only allowed with widget "${widgetFor.previewValues}"`,
      );
    }
    if (!isObject(values)) {
      ctx.fail(`${path} x-ui.previewValues must be an object of samples`);
    } else {
      for (const [name, entry] of Object.entries(values)) {
        checkPreviewSample(entry, name, path, rootProps, ctx);
      }
    }
  }
  const messages = ui['previewMessages'];
  if (messages !== undefined) {
    if (ui['widget'] !== widgetFor.previewMessages) {
      ctx.fail(
        `${path} x-ui.previewMessages is only allowed with widget "${widgetFor.previewMessages}"`,
      );
    }
    if (!isStringArray(messages)) {
      ctx.fail(`${path} x-ui.previewMessages must be an array of strings`);
    } else {
      for (const name of messages) {
        const target = rootProps[name];
        if (!isObject(target) || target['type'] !== 'string') {
          ctx.fail(
            `${path} x-ui.previewMessages names "${name}", which is not a top-level string property`,
          );
        }
      }
    }
  }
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
  const rootProps: Schema = props;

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
        checkPreviewKeys(ui, path, rootProps, ctx);
        if (ui['widget'] === 'embed') {
          checkEmbedValue(prop, { type: 'object', properties: embedRules.properties }, path, ctx);
        }
        if (ui['widget'] === 'audio') checkAudioValue(prop, path, ctx);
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
  // The SDK applies only NNNN_name.sql; any other .sql name would be skipped in production.
  for (const name of misnamedMigrations(botDir)) {
    ctx.fail(`migrations/${name} is not named NNNN_name.sql, so it would never be applied`);
  }
}
