import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  assertRenderable,
  defaultFor,
  deepEqual,
  errorsAt,
  groupFields,
  labelFor,
  pointerFor,
  typeInfo,
  unmatchedErrors,
} from './model';
import { UnsupportedSchemaError } from './UnsupportedSchemaError';
import type { ConfigSchema, FieldError, PropertySchema } from './types';

const fixturePath = join(
  dirname(fileURLToPath(import.meta.url)),
  'fixtures',
  'cs2-tracker.schema.json',
);
const cs2 = JSON.parse(readFileSync(fixturePath, 'utf8')) as ConfigSchema;

describe('pointerFor', () => {
  it('escapes ~ and / in keys', () => {
    expect(pointerFor('', 'a/b~c')).toBe('/a~1b~0c');
  });

  it('appends numeric indexes', () => {
    expect(pointerFor('/mapPool', 0)).toBe('/mapPool/0');
  });
});

describe('labelFor', () => {
  it.each([
    ['announceChannelId', 'Announce channel id'],
    ['mapPool', 'Map pool'],
    ['reminder_minutes', 'Reminder minutes'],
    ['thumb-url', 'Thumb url'],
    ['mode', 'Mode'],
  ])('turns %s into %s', (name, label) => {
    expect(labelFor(name)).toBe(label);
  });
});

describe('groupFields', () => {
  it('lists every global field, untitled group first, in order of first appearance', () => {
    const groups = groupFields(cs2, 'global');
    expect(groups.map((group) => group.title)).toEqual([null, 'Maps', 'Reminders']);
    expect(groups[0]?.fields.map((field) => field.name)).toEqual([
      'timezone',
      'announceChannelId',
      'embedColor',
      'limits',
      'mode',
      'notes',
    ]);
    expect(groups[1]?.fields.map((field) => field.name)).toEqual(['mapPool']);
  });

  it('keeps only guild-scoped fields in guild mode', () => {
    const groups = groupFields(cs2, 'guild');
    expect(groups.map((group) => group.title)).toEqual([null, 'Reminders']);
    expect(groups[0]?.fields.map((field) => field.name)).toEqual([
      'timezone',
      'announceChannelId',
      'notes',
    ]);
    expect(groups[1]?.fields.map((field) => field.name)).toEqual(['reminderMinutes']);
  });

  it('sorts by x-ui.order inside a group, with declaration order as the tie-break', () => {
    const schema: ConfigSchema = {
      type: 'object',
      properties: {
        a: { 'x-scope': 'global', type: 'string', 'x-ui': { group: 'G', order: 2 } },
        b: { 'x-scope': 'global', type: 'string', 'x-ui': { group: 'G', order: 1 } },
        c: { 'x-scope': 'global', type: 'string' },
        d: { 'x-scope': 'global', type: 'string', 'x-ui': { group: 'H' } },
        e: { 'x-scope': 'global', type: 'string', 'x-ui': { group: 'G' } },
      },
    };
    const groups = groupFields(schema, 'global');
    expect(groups.map((group) => group.title)).toEqual([null, 'G', 'H']);
    expect(groups[1]?.fields.map((field) => field.name)).toEqual(['b', 'a', 'e']);
  });
});

describe('typeInfo', () => {
  it.each<[string, PropertySchema, { base: string; nullable: boolean }]>([
    ['string', { type: 'string' }, { base: 'string', nullable: false }],
    ['integer', { type: 'integer' }, { base: 'integer', nullable: false }],
    ['number', { type: 'number' }, { base: 'number', nullable: false }],
    ['boolean', { type: 'boolean' }, { base: 'boolean', nullable: false }],
    ['nullable integer', { type: ['integer', 'null'] }, { base: 'integer', nullable: true }],
    ['enum', { enum: ['a', 'b'] }, { base: 'enum', nullable: false }],
    [
      'nullable enum',
      { type: ['string', 'null'], enum: ['a', null] },
      { base: 'enum', nullable: true },
    ],
    [
      'object',
      { type: 'object', properties: { x: { type: 'string' } } },
      { base: 'object', nullable: false },
    ],
    ['array', { type: 'array', items: { type: 'string' } }, { base: 'array', nullable: false }],
  ])('resolves %s', (_label, schema, expected) => {
    expect(typeInfo(schema, '/p')).toEqual(expected);
  });

  it.each<[string, PropertySchema]>([
    ['an unknown type name', { type: 'strin' }],
    ['a union other than [T, null]', { type: ['string', 'integer'] }],
    ['an array without items', { type: 'array' }],
    ['an object without properties', { type: 'object' }],
    ['const without type or enum', { const: 'x' }],
    ['no type and no enum', {}],
  ])('throws for %s', (_label, schema) => {
    expect(() => typeInfo(schema, '/p')).toThrow(UnsupportedSchemaError);
  });

  it('names the pointer in the error', () => {
    try {
      typeInfo({ type: 'strin' }, '/x');
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(UnsupportedSchemaError);
      expect((error as UnsupportedSchemaError).pointer).toBe('/x');
    }
  });
});

describe('assertRenderable', () => {
  it('finds unsupported shapes nested inside objects', () => {
    const schema: ConfigSchema = {
      type: 'object',
      properties: {
        x: {
          'x-scope': 'global',
          type: 'object',
          properties: { y: { type: 'strin' } },
        },
      },
    };
    expect(() => {
      assertRenderable(schema);
    }).toThrow(UnsupportedSchemaError);
  });

  it('accepts the CS2 fixture', () => {
    expect(() => {
      assertRenderable(cs2);
    }).not.toThrow();
  });
});

describe('defaultFor', () => {
  it('returns a deep copy of the default', () => {
    const fallback = { slug: 'x' };
    const out = defaultFor({
      type: 'object',
      properties: { slug: { type: 'string' } },
      default: fallback,
    });
    expect(out).toEqual(fallback);
    expect(out).not.toBe(fallback);
  });

  it('builds an object item from its property defaults', () => {
    expect(
      defaultFor({
        type: 'object',
        properties: {
          slug: { type: 'string' },
          n: { type: 'integer' },
          ok: { type: 'boolean' },
          maybe: { type: ['string', 'null'] },
        },
      }),
    ).toEqual({ slug: '', n: 0, ok: false, maybe: null });
  });

  it('uses primitive fallbacks', () => {
    expect(defaultFor({ type: 'string' })).toBe('');
    expect(defaultFor({ type: 'number' })).toBe(0);
    expect(defaultFor({ type: 'boolean' })).toBe(false);
    expect(defaultFor({ type: 'array', items: { type: 'string' } })).toEqual([]);
  });

  it('returns null for a nullable type, but a non-null value when asked', () => {
    expect(defaultFor({ type: ['integer', 'null'] })).toBeNull();
    expect(defaultFor({ type: ['integer', 'null'], default: null }, true)).toBe(0);
  });

  it('uses the first non-null enum member when there is no default', () => {
    expect(defaultFor({ enum: ['quiet', 'loud'] })).toBe('quiet');
  });
});

describe('errorsAt and unmatchedErrors', () => {
  const errors: FieldError[] = [
    { path: '', message: 'root' },
    { path: '/a', message: 'a' },
    { path: '/x', message: 'x' },
  ];

  it('returns the errors for one pointer', () => {
    expect(errorsAt(errors, '/a')).toEqual([{ path: '/a', message: 'a' }]);
    expect(errorsAt(errors, '/missing')).toEqual([]);
  });

  it('returns empty-path errors and errors for unknown pointers', () => {
    expect(unmatchedErrors(errors, ['/a']).map((error) => error.message)).toEqual(['root', 'x']);
  });
});

describe('deepEqual', () => {
  it('compares nested values structurally', () => {
    expect(deepEqual([1, { a: [2] }], [1, { a: [2] }])).toBe(true);
    expect(deepEqual({ a: 1, b: 2 }, { b: 2, a: 1 })).toBe(true);
    expect(deepEqual({ a: 1 }, { a: 1, b: undefined })).toBe(false);
    expect(deepEqual(null, undefined)).toBe(false);
    expect(deepEqual([1], { 0: 1 })).toBe(false);
  });
});
