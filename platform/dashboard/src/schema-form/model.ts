import { assertEmbedShape } from './embed/shape';
import { UnsupportedSchemaError } from './UnsupportedSchemaError';
import type { ConfigSchema, FieldError, PropertySchema, SchemaFormProps } from './types';

export type SchemaMode = SchemaFormProps['mode'];

export type BaseType = 'string' | 'integer' | 'number' | 'boolean' | 'object' | 'array' | 'enum';

export interface TypeInfo {
  base: BaseType;
  nullable: boolean;
}

export interface FieldEntry {
  name: string;
  schema: PropertySchema;
}

export interface FieldGroup {
  title: string | null;
  fields: FieldEntry[];
}

interface Candidate extends FieldEntry {
  order: number;
}

/** JSON pointer for a child of `parent`, with `~` and `/` escaped (RFC 6901). */
export function pointerFor(parent: string, key: string | number): string {
  const escaped = String(key).replace(/~/g, '~0').replace(/\//g, '~1');
  return `${parent}/${escaped}`;
}

/**
 * DOM id for the control at a JSON pointer. Injective: ASCII letters and digits pass through and
 * every other code point becomes `_<hex code point>_`, so `/a-b` and `/a/b` never share an id.
 */
export function fieldId(pointer: string): string {
  let out = 'cfg-';
  for (const char of pointer) {
    if (/^[A-Za-z0-9]$/.test(char)) {
      out += char;
    } else {
      // A one-code-point string always has a code point at 0.
      out += `_${(char.codePointAt(0) ?? 0).toString(16)}_`;
    }
  }
  return out;
}

/** A property's label: its JSON Schema `title` when it has a non-empty one, else {@link labelFor}. */
export function fieldLabel(name: string, schema: { title?: unknown }): string {
  return typeof schema.title === 'string' && schema.title.trim() !== ''
    ? schema.title.trim()
    : labelFor(name);
}

/** "announceChannelId" -> "Announce channel id"; snake and kebab case split on `_` and `-`. */
export function labelFor(name: string): string {
  const words = name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function compareCandidates(a: Candidate, b: Candidate): number {
  if (a.order === b.order) {
    return 0;
  }
  return a.order < b.order ? -1 : 1;
}

/**
 * Top-level fields grouped for rendering. Guild mode keeps only `x-scope: "guild"`.
 * The untitled group (no `x-ui.group`) comes first; named groups follow in order of
 * first appearance. Inside a group, fields sort by `x-ui.order` (missing = last), then declaration order.
 */
export function groupFields(schema: ConfigSchema, mode: SchemaMode): FieldGroup[] {
  const untitled: Candidate[] = [];
  const named = new Map<string, Candidate[]>();
  for (const [name, prop] of Object.entries(schema.properties ?? {})) {
    if (mode === 'guild' && prop['x-scope'] !== 'guild') {
      continue;
    }
    const candidate: Candidate = {
      name,
      schema: prop,
      order: prop['x-ui']?.order ?? Number.POSITIVE_INFINITY,
    };
    const title = prop['x-ui']?.group;
    if (title === undefined) {
      untitled.push(candidate);
      continue;
    }
    const list = named.get(title);
    if (list) {
      list.push(candidate);
    } else {
      named.set(title, [candidate]);
    }
  }
  const toFields = (list: Candidate[]): FieldEntry[] =>
    [...list].sort(compareCandidates).map(({ name, schema: fieldSchema }) => ({
      name,
      schema: fieldSchema,
    }));
  const groups: FieldGroup[] = [];
  if (untitled.length > 0) {
    groups.push({ title: null, fields: toFields(untitled) });
  }
  for (const [title, list] of named) {
    groups.push({ title, fields: toFields(list) });
  }
  return groups;
}

function typeMembers(type: string | string[] | undefined): string[] {
  if (type === undefined) {
    return [];
  }
  return Array.isArray(type) ? [...type] : [type];
}

function toBaseName(name: string): BaseType | undefined {
  switch (name) {
    case 'string':
      return 'string';
    case 'integer':
      return 'integer';
    case 'number':
      return 'number';
    case 'boolean':
      return 'boolean';
    case 'object':
      return 'object';
    case 'array':
      return 'array';
    default:
      return undefined;
  }
}

/**
 * Resolves the control shape of one schema node. Throws UnsupportedSchemaError for anything
 * outside the supported table. Does not descend into children; see assertRenderable.
 */
export function typeInfo(schema: PropertySchema, pointer: string): TypeInfo {
  const members = typeMembers(schema.type);
  const names = members.filter((member) => member !== 'null');
  const nullable = members.includes('null');
  if (names.length > 1) {
    throw new UnsupportedSchemaError(
      pointer,
      `union type [${members.join(', ')}] is not supported, only [T, "null"]`,
    );
  }
  if (Array.isArray(schema.enum)) {
    return { base: 'enum', nullable: nullable || schema.enum.includes(null) };
  }
  const name = names[0];
  if (name === undefined) {
    throw new UnsupportedSchemaError(
      pointer,
      schema.const !== undefined ? 'const is not supported, use an enum' : 'no type and no enum',
    );
  }
  const base = toBaseName(name);
  if (base === undefined) {
    throw new UnsupportedSchemaError(pointer, `unknown type "${name}"`);
  }
  if (base === 'array' && schema.items === undefined) {
    throw new UnsupportedSchemaError(pointer, 'array without items');
  }
  if (base === 'object' && schema.properties === undefined) {
    throw new UnsupportedSchemaError(pointer, 'object without properties');
  }
  return { base, nullable };
}

/**
 * Walks the whole schema tree and throws UnsupportedSchemaError for the first shape
 * the dashboard cannot render. Called on every render, so unrendered fields are checked too.
 */
/** Keywords a property schema may carry. Any other keyword is a shape the dashboard cannot render. */
const PROPERTY_KEYWORDS: ReadonlySet<string> = new Set([
  'type',
  'description',
  'title',
  'default',
  'enum',
  'properties',
  'required',
  'items',
  'additionalProperties',
  'minimum',
  'maximum',
  'exclusiveMinimum',
  'exclusiveMaximum',
  'multipleOf',
  'minLength',
  'maxLength',
  'pattern',
  'format',
  'minItems',
  'maxItems',
  'examples',
  'x-scope',
  'x-restartRequired',
  'x-ui',
  '$comment',
]);

/**
 * Throws for `const`, for `additionalProperties` other than `false`, and for any keyword outside
 * PROPERTY_KEYWORDS. Without this, keywords such as `oneOf` or `$ref` would render silently wrong.
 */
function assertAllowedKeywords(schema: PropertySchema, pointer: string): void {
  if (Object.hasOwn(schema, 'const')) {
    throw new UnsupportedSchemaError(pointer, 'keyword "const" is not supported, use an enum');
  }
  if (Object.hasOwn(schema, 'additionalProperties') && schema.additionalProperties !== false) {
    throw new UnsupportedSchemaError(
      pointer,
      'keyword "additionalProperties" must be false or absent',
    );
  }
  for (const keyword of Object.keys(schema)) {
    if (!PROPERTY_KEYWORDS.has(keyword)) {
      throw new UnsupportedSchemaError(pointer, `keyword "${keyword}" is not supported`);
    }
  }
}

export function assertRenderable(schema: ConfigSchema): void {
  if (schema.type !== 'object' || schema.properties === undefined) {
    throw new UnsupportedSchemaError('', 'the top level must be an object with properties');
  }
  if (Object.hasOwn(schema, 'additionalProperties') && schema['additionalProperties'] !== false) {
    throw new UnsupportedSchemaError('', 'keyword "additionalProperties" must be false or absent');
  }
  for (const [name, prop] of Object.entries(schema.properties)) {
    assertPropertyRenderable(prop, pointerFor('', name));
  }
}

/**
 * `audio` (D-58) stores the URL of an uploaded clip, so it is a plain string: not an enum and not
 * nullable, since the control has no "none" box and empty is a pattern matter (`optionalAudioPattern`).
 */
function assertAudioShape(info: TypeInfo, pointer: string): void {
  if (info.base !== 'string' || info.nullable) {
    throw new UnsupportedSchemaError(
      pointer,
      'widget "audio" needs a string property that is not nullable',
    );
  }
}

function assertPropertyRenderable(schema: PropertySchema, pointer: string): void {
  assertAllowedKeywords(schema, pointer);
  const info = typeInfo(schema, pointer);
  if (schema['x-ui']?.widget === 'embed') {
    assertEmbedShape(schema, pointer);
  }
  if (schema['x-ui']?.widget === 'audio') {
    assertAudioShape(info, pointer);
  }
  if (info.base === 'object') {
    for (const [name, child] of Object.entries(schema.properties ?? {})) {
      assertPropertyRenderable(child, pointerFor(pointer, name));
    }
  } else if (info.base === 'array' && schema.items !== undefined) {
    assertPropertyRenderable(schema.items, pointerFor(pointer, '*'));
  }
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The array items to render for a value; anything that is not an array renders as empty. */
export function asList(value: unknown): unknown[] {
  if (Array.isArray(value)) {
    const list: unknown[] = value;
    return list;
  }
  return [];
}

export function cloneValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    const list: unknown[] = value;
    return list.map((item) => cloneValue(item));
  }
  if (isRecord(value)) {
    const out: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(value)) {
      out[key] = cloneValue(child);
    }
    return out;
  }
  return value;
}

function lenientType(schema: PropertySchema): { name: string | undefined; nullable: boolean } {
  const members = typeMembers(schema.type);
  return { name: members.find((member) => member !== 'null'), nullable: members.includes('null') };
}

/**
 * A new value for a schema: its default (deep copied) when it has one, else the first non-null
 * enum member, else a primitive fallback ("" / 0 / false / [] / an object built from its
 * properties). `null` when the type allows null, unless `nonNull` is set. `nonNull` also
 * ignores a null default; the nullable control uses it when the "none" box is unchecked.
 */
export function defaultFor(schema: PropertySchema, nonNull = false): unknown {
  if (schema.default !== undefined && !(nonNull && schema.default === null)) {
    return cloneValue(schema.default);
  }
  const firstEnum = Array.isArray(schema.enum)
    ? schema.enum.find((option) => option !== null)
    : undefined;
  if (firstEnum !== undefined) {
    return cloneValue(firstEnum);
  }
  const { name, nullable } = lenientType(schema);
  if (nullable && !nonNull) {
    return null;
  }
  switch (name) {
    case 'string':
      return '';
    case 'integer':
    case 'number':
      return 0;
    case 'boolean':
      return false;
    case 'array':
      return [];
    case 'object': {
      const out: Record<string, unknown> = {};
      for (const [key, child] of Object.entries(schema.properties ?? {})) {
        out[key] = defaultFor(child);
      }
      return out;
    }
    default:
      return null;
  }
}

/** The value a field displays: the stored key when present, else the schema default. */
export function valueAt(
  doc: Record<string, unknown>,
  key: string,
  schema: PropertySchema,
): unknown {
  return Object.hasOwn(doc, key) ? doc[key] : cloneValue(schema.default);
}

/**
 * Adds the pointer of every field that would render for this value (the node itself and,
 * recursively, its children), so that errors can be matched to fields.
 */
export function collectPointers(
  schema: PropertySchema,
  pointer: string,
  value: unknown,
  out: Set<string>,
): void {
  out.add(pointer);
  const info = typeInfo(schema, pointer);
  if (info.nullable && value === null) {
    return;
  }
  if (info.base === 'object') {
    const doc: Record<string, unknown> = isRecord(value) ? value : {};
    for (const [key, child] of Object.entries(schema.properties ?? {})) {
      collectPointers(child, pointerFor(pointer, key), valueAt(doc, key, child), out);
    }
  } else if (info.base === 'array' && schema.items !== undefined) {
    for (const [index, item] of asList(value).entries()) {
      collectPointers(schema.items, pointerFor(pointer, index), item, out);
    }
  }
}

export function errorsAt(errors: readonly FieldError[], pointer: string): FieldError[] {
  return errors.filter((error) => error.path === pointer);
}

/** Errors with an empty path, or whose path matches none of the rendered fields. */
export function unmatchedErrors(
  errors: readonly FieldError[],
  knownPointers: Iterable<string>,
): FieldError[] {
  const known = new Set(knownPointers);
  return errors.filter((error) => error.path === '' || !known.has(error.path));
}

export function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) {
    return true;
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    const left: unknown[] = a;
    const right: unknown[] = b;
    return (
      left.length === right.length && left.every((item, index) => deepEqual(item, right[index]))
    );
  }
  if (isRecord(a) && isRecord(b)) {
    const leftKeys = Object.keys(a);
    if (leftKeys.length !== Object.keys(b).length) {
      return false;
    }
    return leftKeys.every((key) => Object.hasOwn(b, key) && deepEqual(a[key], b[key]));
  }
  return false;
}
