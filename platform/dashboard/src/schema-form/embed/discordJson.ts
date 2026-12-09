/**
 * Pure helpers between the embed value and Discord's embed JSON: conversion both ways, the
 * character count and the placeholder fill. No React here.
 */
import { isRecord } from '../model';
import type { PropertySchema } from '../types';
import { declaredKeys, fieldItemSchema, type EmbedValue } from './shape';

/**
 * Replaces `{name}` with `values[name]`, in one pass. Names that are not own keys of `values` stay
 * as written, so `{constructor}` is left alone.
 */
export function fillPlaceholders(text: string, values: Readonly<Record<string, string>>): string {
  return text.replace(/\{(\w+)\}/g, (whole: string, name: string): string => {
    if (!Object.hasOwn(values, name)) {
      return whole;
    }
    return values[name] ?? whole;
  });
}

/** `#2ecc71` to 3066993. Null unless the text is `#` followed by six hex digits. */
export function hexToInt(hex: string): number | null {
  if (!/^#[0-9a-fA-F]{6}$/.test(hex)) {
    return null;
  }
  return Number.parseInt(hex.slice(1), 16);
}

/** 3066993 to `#2ecc71` (lowercase). Null for anything that is not an integer from 0 to 0xFFFFFF. */
export function intToHex(value: number): string | null {
  if (!Number.isInteger(value) || value < 0 || value > 0xffffff) {
    return null;
  }
  return `#${value.toString(16).padStart(6, '0')}`;
}

/**
 * An http(s) URL, or undefined. Anything else (not parsable, or another scheme) is never made a link
 * or an image source, and the bot leaves it out.
 */
export function safeUrl(url: string | undefined): string | undefined {
  if (url === undefined || url === '') {
    return undefined;
  }
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? url : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The length of a text in Unicode code points, which is what the server's maxLength counts. An
 * emoji is one code point here and two UTF-16 units under `.length`.
 */
export function codePoints(text: string): number {
  return Array.from(text).length;
}

/**
 * Characters Discord counts toward the 6000 limit: title, description, every field name and value,
 * footer text and author name, each after the placeholder fill. Counted in code points.
 */
export function embedTextLength(
  embed: EmbedValue,
  values: Readonly<Record<string, string>>,
): number {
  const parts: (string | undefined)[] = [
    embed.title,
    embed.description,
    embed.author?.name,
    embed.footer?.text,
    ...(embed.fields ?? []).flatMap((field) => [field.name, field.value]),
  ];
  let total = 0;
  for (const part of parts) {
    if (part !== undefined) {
      total += codePoints(fillPlaceholders(part, values));
    }
  }
  return total;
}

/** Object with its empty values left out, or undefined when nothing is left. */
function compact(source: Record<string, string | undefined>): Record<string, string> | undefined {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(source)) {
    if (value !== undefined && value !== '') {
      out[key] = value;
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/**
 * The embed as Discord's webhook body `{ embeds: [ … ] }`. Keys come out in this order: author,
 * title, url, description, color, fields, thumbnail, image, footer, timestamp. Empty strings, empty
 * objects and an empty fields array are left out. `author` is left out when its name is empty, and
 * `footer` when its text is empty (Discord shows neither without it), and a field without a name
 * or a value (Discord rejects it); the timestamp is a top-level
 * key and stays. Placeholders are not filled: this is the template the bot fills. `timestamp`
 * becomes `now` as an ISO string when it is on.
 */
export function toDiscordJson(embed: EmbedValue, now: Date): { embeds: [Record<string, unknown>] } {
  const out: Record<string, unknown> = {};
  const author = embed.author?.name
    ? compact({
        name: embed.author.name,
        url: embed.author.url,
        icon_url: embed.author.iconUrl,
      })
    : undefined;
  if (author !== undefined) {
    out['author'] = author;
  }
  if (embed.title) {
    out['title'] = embed.title;
  }
  if (embed.url) {
    out['url'] = embed.url;
  }
  if (embed.description) {
    out['description'] = embed.description;
  }
  const color = embed.color ? hexToInt(embed.color) : null;
  if (color !== null) {
    out['color'] = color;
  }
  if (embed.fields !== undefined && embed.fields.length > 0) {
    // Discord rejects a field without a name or a value, so such a field is left out.
    const complete = embed.fields.filter((field) => Boolean(field.name) && Boolean(field.value));
    if (complete.length > 0) {
      out['fields'] = complete.map((field) => ({
        name: field.name,
        value: field.value,
        inline: field.inline === true,
      }));
    }
  }
  const thumbnail = compact({ url: embed.thumbnailUrl });
  if (thumbnail !== undefined) {
    out['thumbnail'] = thumbnail;
  }
  const image = compact({ url: embed.imageUrl });
  if (image !== undefined) {
    out['image'] = image;
  }
  const footer = embed.footer?.text
    ? compact({ text: embed.footer.text, icon_url: embed.footer.iconUrl })
    : undefined;
  if (footer !== undefined) {
    out['footer'] = footer;
  }
  if (embed.timestamp === true) {
    out['timestamp'] = now.toISOString();
  }
  return { embeds: [out] };
}

export type DiscordImport =
  { ok: true; value: Record<string, unknown>; ignored: string[] } | { ok: false; message: string };

const NOT_EMBED = 'That is not Discord embed JSON.';

/** Discord embed keys. `thumbnail` and `image` hold a `url` each. */
const DISCORD_EMBED_KEYS: readonly string[] = [
  'title',
  'description',
  'url',
  'color',
  'author',
  'fields',
  'thumbnail',
  'image',
  'footer',
  'timestamp',
];

/** Discord top-level key to the declared key it imports into. */
const DECLARED_FOR: Readonly<Record<string, string>> = {
  title: 'title',
  url: 'url',
  description: 'description',
  color: 'color',
  author: 'author',
  fields: 'fields',
  thumbnail: 'thumbnailUrl',
  image: 'imageUrl',
  footer: 'footer',
  timestamp: 'timestamp',
};

interface SubPair {
  declared: string;
  discord: string;
  kind: 'string' | 'boolean';
}

const AUTHOR_PAIRS: readonly SubPair[] = [
  { declared: 'name', discord: 'name', kind: 'string' },
  { declared: 'url', discord: 'url', kind: 'string' },
  { declared: 'iconUrl', discord: 'icon_url', kind: 'string' },
];

const FOOTER_PAIRS: readonly SubPair[] = [
  { declared: 'text', discord: 'text', kind: 'string' },
  { declared: 'iconUrl', discord: 'icon_url', kind: 'string' },
];

const FIELD_PAIRS: readonly SubPair[] = [
  { declared: 'name', discord: 'name', kind: 'string' },
  { declared: 'value', discord: 'value', kind: 'string' },
  { declared: 'inline', discord: 'inline', kind: 'boolean' },
];

function isEmptyValue(value: unknown): boolean {
  if (value === undefined || value === null || value === '') {
    return true;
  }
  if (Array.isArray(value)) {
    const list: unknown[] = value;
    return list.length === 0;
  }
  if (isRecord(value)) {
    return Object.keys(value).length === 0;
  }
  return false;
}

function matchesKind(value: unknown, kind: SubPair['kind']): boolean {
  return kind === 'boolean' ? typeof value === 'boolean' : typeof value === 'string';
}

/**
 * Imports one Discord object (author, footer, field) into its declared keys. Missing keys get
 * their empty value. Non-empty keys that are not imported are added to `ignored` as `label(key)`.
 */
function convertObject(
  source: Record<string, unknown>,
  pairs: readonly SubPair[],
  declared: readonly string[],
  label: (key: string) => string,
  ignored: string[],
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const pair of pairs) {
    if (declared.includes(pair.declared)) {
      out[pair.declared] = pair.kind === 'boolean' ? false : '';
    }
  }
  for (const [key, value] of Object.entries(source)) {
    if (isEmptyValue(value)) {
      continue;
    }
    const pair = pairs.find((candidate) => candidate.discord === key);
    if (pair !== undefined && declared.includes(pair.declared) && matchesKind(value, pair.kind)) {
      out[pair.declared] = value;
    } else {
      ignored.push(label(key));
    }
  }
  return out;
}

/** Imports one non-empty top-level Discord value. Undefined when it cannot be imported. */
function convertTop(
  key: string,
  value: unknown,
  schema: PropertySchema,
  ignored: string[],
): unknown {
  switch (key) {
    case 'title':
    case 'url':
    case 'description':
      return typeof value === 'string' ? value : undefined;
    case 'color':
      return typeof value === 'number' ? (intToHex(value) ?? undefined) : undefined;
    case 'timestamp':
      if (typeof value === 'boolean') {
        return value;
      }
      return typeof value === 'string' ? true : undefined;
    case 'author':
    case 'footer': {
      if (!isRecord(value)) {
        return undefined;
      }
      const label = (sub: string): string => `${key}.${sub}`;
      if (key === 'author') {
        const declared = declaredKeys(schema.properties?.['author'], 'author');
        return convertObject(value, AUTHOR_PAIRS, declared, label, ignored);
      }
      const declared = declaredKeys(schema.properties?.['footer'], 'footer');
      return convertObject(value, FOOTER_PAIRS, declared, label, ignored);
    }
    case 'thumbnail':
    case 'image': {
      if (!isRecord(value) || typeof value['url'] !== 'string') {
        return undefined;
      }
      for (const [sub, subValue] of Object.entries(value)) {
        if (sub !== 'url' && !isEmptyValue(subValue)) {
          ignored.push(`${key}.${sub}`);
        }
      }
      return value['url'];
    }
    case 'fields': {
      if (!Array.isArray(value)) {
        return undefined;
      }
      const items: unknown[] = value;
      const declared = declaredKeys(fieldItemSchema(schema), 'field');
      const out: Record<string, unknown>[] = [];
      for (const item of items) {
        if (isRecord(item)) {
          out.push(convertObject(item, FIELD_PAIRS, declared, (sub) => `field ${sub}`, ignored));
        } else {
          ignored.push('fields');
        }
      }
      return out;
    }
    default:
      return undefined;
  }
}

/** The value of a declared key when the Discord JSON has nothing for it. */
function emptyFor(key: string, schema: PropertySchema): unknown {
  switch (key) {
    case 'author':
      return convertObject(
        {},
        AUTHOR_PAIRS,
        declaredKeys(schema.properties?.['author'], 'author'),
        (sub) => sub,
        [],
      );
    case 'footer':
      return convertObject(
        {},
        FOOTER_PAIRS,
        declaredKeys(schema.properties?.['footer'], 'footer'),
        (sub) => sub,
        [],
      );
    case 'fields':
      return [];
    case 'timestamp':
      return false;
    default:
      return '';
  }
}

/**
 * Reads Discord embed JSON: a webhook body `{ content?, embeds: [...] }` (the first embed is used)
 * or a bare embed object. The result holds exactly the schema's declared keys, and `ignored` names
 * everything that was not imported. Strings are kept even when longer than the schema allows.
 */
export function fromDiscordJson(text: string, schema: PropertySchema): DiscordImport {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch {
    return { ok: false, message: NOT_EMBED };
  }
  if (!isRecord(parsed)) {
    return { ok: false, message: NOT_EMBED };
  }
  const body: Record<string, unknown> = parsed;
  const ignored: string[] = [];
  let source: Record<string, unknown>;
  if (Object.hasOwn(body, 'embeds')) {
    const list = body['embeds'];
    if (!Array.isArray(list)) {
      return { ok: false, message: NOT_EMBED };
    }
    const embeds: unknown[] = list;
    const first = embeds[0];
    if (!isRecord(first)) {
      return { ok: false, message: NOT_EMBED };
    }
    source = first;
    for (const [key, value] of Object.entries(body)) {
      if (key !== 'embeds' && !isEmptyValue(value)) {
        ignored.push(key);
      }
    }
    const extra = embeds.length - 1;
    if (extra > 0) {
      ignored.push(`${String(extra)} more embed${extra === 1 ? '' : 's'}`);
    }
  } else {
    if (!DISCORD_EMBED_KEYS.some((key) => Object.hasOwn(body, key))) {
      return { ok: false, message: NOT_EMBED };
    }
    source = body;
  }

  const declared = declaredKeys(schema, 'embed');
  const imported = new Map<string, unknown>();
  for (const [key, value] of Object.entries(source)) {
    if (isEmptyValue(value)) {
      continue;
    }
    const target = Object.hasOwn(DECLARED_FOR, key) ? DECLARED_FOR[key] : undefined;
    if (target === undefined || !declared.includes(target)) {
      ignored.push(key);
      continue;
    }
    const converted = convertTop(key, value, schema, ignored);
    if (converted === undefined) {
      ignored.push(key);
    } else {
      imported.set(target, converted);
    }
  }

  const out: Record<string, unknown> = {};
  for (const key of declared) {
    out[key] = imported.has(key) ? imported.get(key) : emptyFor(key, schema);
  }
  return { ok: true, value: out, ignored: [...new Set(ignored)] };
}
