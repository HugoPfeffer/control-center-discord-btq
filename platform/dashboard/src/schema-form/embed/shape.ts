/**
 * The embed shape the dashboard accepts: a typed copy of `widgets.embed` in
 * `platform/protocol/config-schema.rules.json`. A test fails if the two drift.
 */
import { isRecord, pointerFor } from '../model';
import { UnsupportedSchemaError } from '../UnsupportedSchemaError';
import type { PropertySchema } from '../types';

/** One node of the accepted shape. `url` marks a property that must match EMBED_URL_PATTERN. */
export interface ShapeNode {
  readonly type: 'string' | 'boolean' | 'object' | 'array';
  readonly maxLength?: number;
  readonly maxItems?: number;
  readonly pattern?: string;
  readonly url?: boolean;
  readonly properties?: Readonly<Record<string, ShapeNode>>;
  readonly items?: ShapeNode;
}

/** An http(s) URL or the empty string. Same as `urlPattern` in the rules file. */
export const EMBED_URL_PATTERN = '^(https?://\\S+)?$';

/** Discord's limit on the text of one embed, summed across its parts. */
export const EMBED_TOTAL_TEXT_LIMIT = 6000;

const AUTHOR_SHAPE: Readonly<Record<string, ShapeNode>> = {
  name: { type: 'string', maxLength: 256 },
  url: { type: 'string', maxLength: 2048, url: true },
  iconUrl: { type: 'string', maxLength: 2048, url: true },
};

const FOOTER_SHAPE: Readonly<Record<string, ShapeNode>> = {
  text: { type: 'string', maxLength: 2048 },
  iconUrl: { type: 'string', maxLength: 2048, url: true },
};

const FIELD_SHAPE: Readonly<Record<string, ShapeNode>> = {
  name: { type: 'string', maxLength: 256 },
  value: { type: 'string', maxLength: 1024 },
  inline: { type: 'boolean' },
};

export const EMBED_SHAPE: Readonly<Record<string, ShapeNode>> = {
  color: { type: 'string', pattern: '^#[0-9a-fA-F]{6}$' },
  title: { type: 'string', maxLength: 256 },
  url: { type: 'string', maxLength: 2048, url: true },
  description: { type: 'string', maxLength: 4096 },
  author: { type: 'object', properties: AUTHOR_SHAPE },
  thumbnailUrl: { type: 'string', maxLength: 2048, url: true },
  imageUrl: { type: 'string', maxLength: 2048, url: true },
  fields: {
    type: 'array',
    maxItems: 25,
    items: { type: 'object', properties: FIELD_SHAPE },
  },
  footer: { type: 'object', properties: FOOTER_SHAPE },
  timestamp: { type: 'boolean' },
};

/** The objects that have declared keys in an embed. */
export type EmbedLevel = 'embed' | 'author' | 'footer' | 'field';

const LEVEL_KEYS: Readonly<Record<EmbedLevel, Readonly<Record<string, ShapeNode>>>> = {
  embed: EMBED_SHAPE,
  author: AUTHOR_SHAPE,
  footer: FOOTER_SHAPE,
  field: FIELD_SHAPE,
};

/** The value the widget edits. Every key is optional; the schema decides which ones exist. */
export interface EmbedValue {
  color?: string;
  title?: string;
  url?: string;
  description?: string;
  author?: { name?: string; url?: string; iconUrl?: string };
  thumbnailUrl?: string;
  imageUrl?: string;
  fields?: { name?: string; value?: string; inline?: boolean }[];
  footer?: { text?: string; iconUrl?: string };
  timestamp?: boolean;
}

/**
 * Checks a bot's `embed` property schema against EMBED_SHAPE. Throws UnsupportedSchemaError at the
 * first node that does not fit: a wrong type, a missing `additionalProperties: false` on an object,
 * or a key the table does not have. Any subset of keys is valid. Max lengths are not checked here.
 */
export function assertEmbedShape(schema: PropertySchema, pointer: string): void {
  if (schema.type !== 'object') {
    throw new UnsupportedSchemaError(pointer, 'the embed widget needs type "object"');
  }
  checkObject(schema, EMBED_SHAPE, pointer);
}

function checkObject(
  schema: PropertySchema,
  keys: Readonly<Record<string, ShapeNode>>,
  pointer: string,
): void {
  if (!Object.hasOwn(schema, 'additionalProperties') || schema.additionalProperties !== false) {
    throw new UnsupportedSchemaError(
      pointer,
      'the embed widget needs "additionalProperties": false on every object',
    );
  }
  for (const [key, child] of Object.entries(schema.properties ?? {})) {
    const childPointer = pointerFor(pointer, key);
    const shape = Object.hasOwn(keys, key) ? keys[key] : undefined;
    if (shape === undefined) {
      throw new UnsupportedSchemaError(childPointer, `"${key}" is not a key of the embed widget`);
    }
    checkValue(child, shape, childPointer);
  }
}

function checkValue(schema: PropertySchema, shape: ShapeNode, pointer: string): void {
  if (schema.type !== shape.type) {
    throw new UnsupportedSchemaError(
      pointer,
      `the embed widget needs type "${shape.type}" here, not ${JSON.stringify(schema.type ?? null)}`,
    );
  }
  if (shape.properties !== undefined) {
    checkObject(schema, shape.properties, pointer);
  }
  if (shape.items !== undefined) {
    if (schema.items === undefined) {
      throw new UnsupportedSchemaError(pointer, 'the embed widget needs "items" here');
    }
    checkValue(schema.items, shape.items, pointerFor(pointer, '*'));
  }
}

/**
 * Keys the schema declares at one level of the embed, in declaration order. Keys the table does
 * not know are left out. `schema` is the object's own schema: the embed, its author or footer,
 * or one field item (`fieldItemSchema`).
 */
export function declaredKeys(schema: PropertySchema | undefined, level: EmbedLevel): string[] {
  const known = LEVEL_KEYS[level];
  return Object.keys(schema?.properties ?? {}).filter((key) => Object.hasOwn(known, key));
}

/** The schema of one field item (`fields.items`) of the embed schema, or undefined if there is none. */
export function fieldItemSchema(schema: PropertySchema | undefined): PropertySchema | undefined {
  return schema?.properties?.['fields']?.items;
}

function str(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function pickStrings<K extends string>(
  source: Record<string, unknown>,
  keys: readonly K[],
): Partial<Record<K, string>> {
  const out: Partial<Record<K, string>> = {};
  for (const key of keys) {
    const text = str(source[key]);
    if (text !== undefined) {
      out[key] = text;
    }
  }
  return out;
}

/**
 * Lenient read of a stored embed value: copies only the keys of the right type and ignores
 * everything else. Never throws, whatever the value is.
 */
export function readEmbed(value: unknown): EmbedValue {
  if (!isRecord(value)) {
    return {};
  }
  const out: EmbedValue = pickStrings(value, [
    'color',
    'title',
    'url',
    'description',
    'thumbnailUrl',
    'imageUrl',
  ]);
  const author = value['author'];
  if (isRecord(author)) {
    out.author = pickStrings(author, ['name', 'url', 'iconUrl']);
  }
  const footer = value['footer'];
  if (isRecord(footer)) {
    out.footer = pickStrings(footer, ['text', 'iconUrl']);
  }
  const fields = value['fields'];
  if (Array.isArray(fields)) {
    const items: unknown[] = fields;
    out.fields = items.filter(isRecord).map((item) => {
      const field: { name?: string; value?: string; inline?: boolean } = pickStrings(item, [
        'name',
        'value',
      ]);
      if (typeof item['inline'] === 'boolean') {
        field.inline = item['inline'];
      }
      return field;
    });
  }
  if (typeof value['timestamp'] === 'boolean') {
    out.timestamp = value['timestamp'];
  }
  return out;
}
