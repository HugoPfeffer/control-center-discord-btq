import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { UnsupportedSchemaError } from '../UnsupportedSchemaError';
import type { PropertySchema } from '../types';
import {
  EMBED_SHAPE,
  EMBED_TOTAL_TEXT_LIMIT,
  EMBED_URL_PATTERN,
  assertEmbedShape,
  declaredKeys,
  fieldItemSchema,
  readEmbed,
} from './shape';

interface RulesFile {
  widgets: {
    embed: {
      properties: unknown;
      totalTextLimit: number;
      urlPattern: string;
    };
  };
}

// embed/ -> schema-form -> src -> dashboard -> platform
const rulesPath = join(
  dirname(fileURLToPath(import.meta.url)),
  '../../../../protocol/config-schema.rules.json',
);
const rules = JSON.parse(readFileSync(rulesPath, 'utf8')) as RulesFile;

/** A minimal, valid embed schema. Tests mutate copies of it. */
function validEmbed(): PropertySchema {
  return {
    type: 'object',
    additionalProperties: false,
    properties: {
      title: { type: 'string', maxLength: 256 },
      author: {
        type: 'object',
        additionalProperties: false,
        properties: { name: { type: 'string' } },
      },
      fields: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: { name: { type: 'string' }, inline: { type: 'boolean' } },
        },
      },
    },
  };
}

function shapeErrorFor(schema: PropertySchema): UnsupportedSchemaError {
  try {
    assertEmbedShape(schema, '/embed');
  } catch (error) {
    if (error instanceof UnsupportedSchemaError) {
      return error;
    }
    throw error;
  }
  throw new Error('expected assertEmbedShape to throw');
}

describe('EMBED_SHAPE', () => {
  it('deep-equals widgets.embed.properties in the rules file', () => {
    expect(EMBED_SHAPE).toEqual(rules.widgets.embed.properties);
  });

  it('matches the rules file limits', () => {
    expect(EMBED_TOTAL_TEXT_LIMIT).toBe(rules.widgets.embed.totalTextLimit);
    expect(EMBED_URL_PATTERN).toBe(rules.widgets.embed.urlPattern);
  });
});

describe('assertEmbedShape', () => {
  it('accepts the full shape and any subset of it', () => {
    expect(() => {
      assertEmbedShape(validEmbed(), '/embed');
    }).not.toThrow();
    expect(() => {
      assertEmbedShape({ type: 'object', additionalProperties: false, properties: {} }, '/embed');
    }).not.toThrow();
  });

  it('rejects a schema that is not an object', () => {
    const error = shapeErrorFor({ type: 'string' });
    expect(error.pointer).toBe('/embed');
  });

  it('rejects missing or true additionalProperties', () => {
    expect(shapeErrorFor({ type: 'object', properties: {} }).pointer).toBe('/embed');
    expect(
      shapeErrorFor({ type: 'object', additionalProperties: true, properties: {} }).pointer,
    ).toBe('/embed');
  });

  it('rejects a key outside the table, and points at it', () => {
    const schema = validEmbed();
    schema.properties = { ...schema.properties, provider: { type: 'string' } };
    const error = shapeErrorFor(schema);
    expect(error.pointer).toBe('/embed/provider');
    expect(error.message).toContain('provider');
  });

  it('does not accept inherited object keys as embed keys', () => {
    const schema: PropertySchema = {
      type: 'object',
      additionalProperties: false,
      properties: { constructor: { type: 'string' } },
    };
    expect(shapeErrorFor(schema).pointer).toBe('/embed/constructor');
  });

  it('rejects a key whose type differs', () => {
    const schema = validEmbed();
    schema.properties = { ...schema.properties, timestamp: { type: 'string' } };
    expect(shapeErrorFor(schema).pointer).toBe('/embed/timestamp');
  });

  it('rejects an undeclared key inside author and footer', () => {
    const schema = validEmbed();
    const author = schema.properties?.['author'];
    if (author === undefined) {
      throw new Error('fixture');
    }
    schema.properties = {
      ...schema.properties,
      author: { ...author, properties: { name: { type: 'string' }, badge: { type: 'string' } } },
    };
    expect(shapeErrorFor(schema).pointer).toBe('/embed/author/badge');

    expect(
      shapeErrorFor({
        type: 'object',
        additionalProperties: false,
        properties: {
          footer: {
            type: 'object',
            additionalProperties: false,
            properties: { text: { type: 'integer' } },
          },
        },
      }).pointer,
    ).toBe('/embed/footer/text');
  });

  it('rejects fields that are not an array of closed objects with name, value and inline', () => {
    const notArray = validEmbed();
    notArray.properties = { ...notArray.properties, fields: { type: 'object' } };
    expect(shapeErrorFor(notArray).pointer).toBe('/embed/fields');

    const noItems = validEmbed();
    noItems.properties = { ...noItems.properties, fields: { type: 'array' } };
    expect(shapeErrorFor(noItems).pointer).toBe('/embed/fields');

    const openItems = validEmbed();
    openItems.properties = {
      ...openItems.properties,
      fields: {
        type: 'array',
        items: { type: 'object', properties: { name: { type: 'string' } } },
      },
    };
    expect(shapeErrorFor(openItems).pointer).toBe('/embed/fields/*');

    const badItemKey = validEmbed();
    badItemKey.properties = {
      ...badItemKey.properties,
      fields: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: { icon: { type: 'string' } },
        },
      },
    };
    expect(shapeErrorFor(badItemKey).pointer).toBe('/embed/fields/*/icon');
  });
});

describe('readEmbed', () => {
  it('copies only well-typed known keys', () => {
    expect(
      readEmbed({
        title: 'Hi',
        color: 5,
        description: 'd',
        thumbnailUrl: 'https://t',
        timestamp: 'yes',
        author: { name: 'A', url: 3 },
        fields: [{ name: 'n', value: 'v', inline: true }, 'skip', { inline: 'no' }],
        footer: { text: 't', extra: 1 },
        provider: 'x',
      }),
    ).toEqual({
      title: 'Hi',
      description: 'd',
      thumbnailUrl: 'https://t',
      author: { name: 'A' },
      fields: [{ name: 'n', value: 'v', inline: true }, {}],
      footer: { text: 't' },
    });
  });

  it('returns an empty embed for anything that is not an object', () => {
    expect(readEmbed(null)).toEqual({});
    expect(readEmbed('embed')).toEqual({});
    expect(readEmbed([1, 2])).toEqual({});
  });
});

describe('declaredKeys and fieldItemSchema', () => {
  it('lists the declared keys of one level, dropping unknown ones', () => {
    const schema = validEmbed();
    expect(declaredKeys(schema, 'embed')).toEqual(['title', 'author', 'fields']);
    expect(declaredKeys(schema.properties?.['author'], 'author')).toEqual(['name']);
    expect(declaredKeys(undefined, 'footer')).toEqual([]);
    expect(declaredKeys(fieldItemSchema(schema), 'field')).toEqual(['name', 'inline']);
    expect(fieldItemSchema(undefined)).toBeUndefined();
  });
});
