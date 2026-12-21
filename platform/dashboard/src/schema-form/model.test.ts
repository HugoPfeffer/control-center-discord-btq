import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  assertRenderable,
  defaultFor,
  deepEqual,
  errorsAt,
  fieldId,
  groupFields,
  labelFor,
  pointerFor,
  typeInfo,
  unmatchedErrors,
  fieldLabel,
} from './model';
import { UnsupportedSchemaError } from './UnsupportedSchemaError';
import type { ConfigSchema, FieldError, PropertySchema } from './types';

const fixturePath = join(
  dirname(fileURLToPath(import.meta.url)),
  'fixtures',
  'cs2-tracker.schema.json',
);
const cs2 = JSON.parse(readFileSync(fixturePath, 'utf8')) as ConfigSchema;
const audioShapesPath = join(
  dirname(fileURLToPath(import.meta.url)),
  'fixtures',
  'audio-shapes.schema.json',
);
const audioShapes = JSON.parse(readFileSync(audioShapesPath, 'utf8')) as ConfigSchema;

describe('pointerFor', () => {
  it('escapes ~ and / in keys', () => {
    expect(pointerFor('', 'a/b~c')).toBe('/a~1b~0c');
  });

  it('appends numeric indexes', () => {
    expect(pointerFor('/mapPool', 0)).toBe('/mapPool/0');
  });
});

describe('fieldLabel', () => {
  it('uses a non-empty title', () => {
    expect(fieldLabel('fechandoBarWatched', { title: 'Watched members' })).toBe('Watched members');
  });

  it('falls back to the property name without a title, or with a blank one', () => {
    expect(fieldLabel('mapPool', {})).toBe('Map pool');
    expect(fieldLabel('mapPool', { title: '  ' })).toBe('Map pool');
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

describe('fieldId', () => {
  it('keeps letters and digits and encodes every other character', () => {
    expect(fieldId('/a/b')).toBe('cfg-_2f_a_2f_b');
    expect(fieldId('/a_b')).toBe('cfg-_2f_a_5f_b');
  });

  it('gives pointers that used to collide different ids', () => {
    expect(fieldId('/a-b')).not.toBe(fieldId('/a/b'));
    expect(fieldId('/pool-0')).not.toBe(fieldId('/pool/0'));
    expect(fieldId('/a_2f_b')).not.toBe(fieldId('/a/b'));
  });
});

describe('assertRenderable keyword allowlist', () => {
  const withProperty = (property: PropertySchema): ConfigSchema => ({
    type: 'object',
    properties: { x: { 'x-scope': 'global', ...property } },
  });

  it.each<[string, PropertySchema, string]>([
    [
      'additionalProperties as a schema',
      { type: 'object', properties: {}, additionalProperties: { type: 'string' } },
      'additionalProperties',
    ],
    [
      'additionalProperties true',
      { type: 'object', properties: {}, additionalProperties: true },
      'additionalProperties',
    ],
    ['oneOf', { type: 'string', oneOf: [{ type: 'string' }] }, 'oneOf'],
    [
      'patternProperties',
      { type: 'object', properties: {}, patternProperties: { '^x': { type: 'string' } } },
      'patternProperties',
    ],
    ['$ref', { $ref: '#/$defs/name' }, '$ref'],
    ['uniqueItems', { type: 'array', items: { type: 'string' }, uniqueItems: true }, 'uniqueItems'],
    ['const', { type: 'string', const: 'x' }, 'const'],
  ])('rejects %s and names the keyword', (_label, property, keyword) => {
    expect(() => {
      assertRenderable(withProperty(property));
    }).toThrow(UnsupportedSchemaError);
    expect(() => {
      assertRenderable(withProperty(property));
    }).toThrow(keyword);
  });

  it('points at a nested offender inside an array item object', () => {
    const schema: ConfigSchema = {
      type: 'object',
      properties: {
        mapPool: {
          'x-scope': 'global',
          type: 'array',
          items: {
            type: 'object',
            properties: { slug: { type: 'string', oneOf: [{ type: 'string' }] } },
          },
        },
      },
    };
    let caught: unknown;
    try {
      assertRenderable(schema);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(UnsupportedSchemaError);
    const error = caught as UnsupportedSchemaError;
    expect(error.pointer).toBe('/mapPool/*/slug');
    expect(error.message).toContain('/mapPool/*/slug');
    expect(error.message).toContain('oneOf');
  });

  it('rejects a top-level additionalProperties other than false, and accepts false or absent', () => {
    expect(() => {
      assertRenderable({ type: 'object', properties: {}, additionalProperties: true });
    }).toThrow(UnsupportedSchemaError);
    expect(() => {
      assertRenderable({ type: 'object', properties: {}, additionalProperties: false });
    }).not.toThrow();
    expect(() => {
      assertRenderable({ type: 'object', properties: {} });
    }).not.toThrow();
  });
});

describe('assertRenderable embed widget', () => {
  const embedWith = (properties: Record<string, PropertySchema>): ConfigSchema => ({
    type: 'object',
    properties: {
      embed: {
        type: 'object',
        additionalProperties: false,
        'x-ui': { widget: 'embed' },
        properties,
      },
    },
  });

  it('throws UnsupportedSchemaError for an embed with a key the widget does not know', () => {
    expect(() => {
      assertRenderable(embedWith({ title: { type: 'string' }, bogus: { type: 'string' } }));
    }).toThrow(UnsupportedSchemaError);
  });

  it('accepts an embed that declares a subset of the keys', () => {
    expect(() => {
      assertRenderable(embedWith({ title: { type: 'string', maxLength: 256 } }));
    }).not.toThrow();
  });
});

describe('assertRenderable audio widget (D-58)', () => {
  /** A one-property schema whose only property is `clip`. */
  function withClip(prop: PropertySchema): ConfigSchema {
    return { type: 'object', properties: { clip: prop } };
  }

  it('renders the shapes the bebu schema uses, including audio inside array item objects', () => {
    expect(() => {
      assertRenderable(audioShapes);
    }).not.toThrow();
  });

  it('accepts a plain string with an audio widget', () => {
    expect(() => {
      assertRenderable(withClip({ type: 'string', pattern: '^$', 'x-ui': { widget: 'audio' } }));
    }).not.toThrow();
  });

  it.each<[string, PropertySchema]>([
    ['an integer', { type: 'integer', 'x-ui': { widget: 'audio' } }],
    ['a nullable string', { type: ['string', 'null'], 'x-ui': { widget: 'audio' } }],
    ['an enum', { type: 'string', enum: ['a', 'b'], 'x-ui': { widget: 'audio' } }],
  ])('throws at the pointer for %s', (_label, prop) => {
    expect(() => {
      assertRenderable(withClip(prop));
    }).toThrow(UnsupportedSchemaError);
    expect(() => {
      assertRenderable(withClip(prop));
    }).toThrow('Unsupported config schema at /clip: widget "audio"');
  });

  it('names the nested pointer when an audio item inside an array is not a string', () => {
    const schema = withClip({
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: { audio: { type: 'integer', 'x-ui': { widget: 'audio' } } },
      },
    });
    expect(() => {
      assertRenderable(schema);
    }).toThrow('Unsupported config schema at /clip/*/audio');
  });
});
