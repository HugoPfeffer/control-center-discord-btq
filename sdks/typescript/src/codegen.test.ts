import { describe, expect, it } from 'vitest';
import { CodegenError, generateConfigType } from './codegen.js';
import { sampleSchema } from './fixtures.test-helper.js';

describe('generateConfigType', () => {
  it('emits an interface covering strings, arrays of objects, nullable unions and enums', () => {
    const out = generateConfigType(sampleSchema);
    expect(out).toContain('export interface BotConfig {');
    expect(out).toContain('greeting: string;');
    expect(out).toContain('mapPool: Array<{');
    expect(out).toContain('slug: string;');
    expect(out).toContain('thumbUrl?: string;');
    expect(out).toContain('announceChannelId: string | null;');
    expect(out).toContain('mode: "quiet" | "loud";');
    expect(out).toContain('@scope guild');
    expect(out).toContain('@restartRequired');
    expect(out).toContain('@default "Hello"');
    expect(out.endsWith('\n')).toBe(true);
  });

  it('honours the type name and handles an empty schema', () => {
    const out = generateConfigType(
      { type: 'object', additionalProperties: false, properties: {} },
      'Nothing',
    );
    expect(out).toContain('export interface Nothing {}');
  });

  it('quotes property names that are not identifiers', () => {
    const out = generateConfigType({
      type: 'object',
      additionalProperties: false,
      properties: { 'max-items': { 'x-scope': 'global', type: 'integer', default: 1 } },
    });
    expect(out).toContain('"max-items": number;');
  });

  it('fails loudly outside the supported subset', () => {
    expect(() =>
      generateConfigType({
        type: 'object',
        additionalProperties: false,
        properties: { weird: { 'x-scope': 'global', default: 1 } },
      }),
    ).toThrow(CodegenError);
    expect(() =>
      generateConfigType({
        type: 'object',
        additionalProperties: false,
        properties: { list: { 'x-scope': 'global', type: 'array', default: [] } },
      }),
    ).toThrow(/array without items/);
  });
});

describe('generateConfigType with an embed-shaped property', () => {
  it('emits nested objects and an array of objects for an embed widget', () => {
    const out = generateConfigType({
      type: 'object',
      additionalProperties: false,
      properties: {
        embed: {
          'x-scope': 'guild',
          type: 'object',
          additionalProperties: false,
          default: {},
          'x-ui': {
            widget: 'embed',
            previewValues: { ranking: '#1 of 8' },
            previewMessages: ['content'],
          },
          properties: {
            title: { type: 'string', maxLength: 256, default: '' },
            author: {
              type: 'object',
              additionalProperties: false,
              default: {},
              properties: { name: { type: 'string', maxLength: 256, default: '' } },
            },
            fields: {
              type: 'array',
              maxItems: 25,
              default: [],
              items: {
                type: 'object',
                additionalProperties: false,
                properties: {
                  name: { type: 'string', maxLength: 256 },
                  inline: { type: 'boolean' },
                },
              },
            },
            timestamp: { type: 'boolean', default: false },
          },
        },
      },
    });
    expect(out).toContain('embed: {');
    expect(out).toContain('title?: string;');
    expect(out).toContain('author?: {');
    expect(out).toContain('name?: string;');
    expect(out).toContain('fields?: Array<{');
    expect(out).toContain('inline?: boolean;');
    expect(out).toContain('timestamp?: boolean;');
  });
});

describe('generateConfigType with an audio property', () => {
  it('tells the reader that an audio value is fetched with ctx.media.fetch', () => {
    const out = generateConfigType({
      type: 'object',
      additionalProperties: false,
      properties: {
        clips: {
          'x-scope': 'global',
          type: 'array',
          maxItems: 30,
          default: [],
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['audio'],
            properties: {
              audio: {
                type: 'string',
                pattern: '^(https?://[^/\\s]+)?/media/[0-9a-f]{64}\\.ogg$',
                'x-ui': { widget: 'audio' },
              },
            },
          },
        },
      },
    });
    expect(out).toContain('Audio clip URL from a Control Center upload (widget audio, D-58)');
    expect(out).toContain('ctx.media.fetch(url)');
    expect(out).toContain('audio: string;');
  });

  it('adds no audio note to a plain string property', () => {
    const out = generateConfigType({
      type: 'object',
      additionalProperties: false,
      properties: { label: { 'x-scope': 'global', type: 'string', default: '' } },
    });
    expect(out).not.toContain('D-58');
  });
});
