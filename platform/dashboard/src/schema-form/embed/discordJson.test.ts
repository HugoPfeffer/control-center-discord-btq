import { describe, expect, it } from 'vitest';
import type { PropertySchema } from '../types';
import {
  codePoints,
  embedTextLength,
  fillPlaceholders,
  fromDiscordJson,
  hexToInt,
  intToHex,
  safeUrl,
  toDiscordJson,
} from './discordJson';
import type { EmbedValue } from './shape';

const NOW = new Date('2026-12-09T10:00:00.000Z');

/** Every declared key of the embed shape. */
function fullSchema(): PropertySchema {
  return {
    type: 'object',
    additionalProperties: false,
    properties: {
      color: { type: 'string' },
      title: { type: 'string' },
      url: { type: 'string' },
      description: { type: 'string' },
      author: {
        type: 'object',
        additionalProperties: false,
        properties: {
          name: { type: 'string' },
          url: { type: 'string' },
          iconUrl: { type: 'string' },
        },
      },
      thumbnailUrl: { type: 'string' },
      imageUrl: { type: 'string' },
      fields: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            name: { type: 'string' },
            value: { type: 'string' },
            inline: { type: 'boolean' },
          },
        },
      },
      footer: {
        type: 'object',
        additionalProperties: false,
        properties: { text: { type: 'string' }, iconUrl: { type: 'string' } },
      },
      timestamp: { type: 'boolean' },
    },
  };
}

const FULL: EmbedValue = {
  color: '#2ecc71',
  title: 'Ranking',
  url: 'https://example.com/ranking',
  description: 'The **best** list',
  author: { name: 'Bot', url: 'https://example.com/bot', iconUrl: 'https://example.com/bot.png' },
  thumbnailUrl: 'https://example.com/thumb.png',
  imageUrl: 'https://example.com/image.png',
  fields: [
    { name: 'One', value: 'first', inline: true },
    { name: 'Two', value: 'second', inline: false },
  ],
  footer: { text: 'Footer', iconUrl: 'https://example.com/footer.png' },
  timestamp: true,
};

describe('fillPlaceholders', () => {
  it('replaces known names and leaves the rest as written', () => {
    expect(fillPlaceholders('{user} has {total}, {nope}', { user: 'Ana', total: '12' })).toBe(
      'Ana has 12, {nope}',
    );
  });

  it('only fills own keys, so {constructor} stays', () => {
    expect(fillPlaceholders('{constructor} {toString}', {})).toBe('{constructor} {toString}');
    expect(fillPlaceholders('{constructor}', { season: '1' })).toBe('{constructor}');
  });

  it('is a single pass: a filled value is not filled again', () => {
    expect(fillPlaceholders('{a}', { a: '{b}', b: 'X' })).toBe('{b}');
  });
});

describe('hexToInt and intToHex', () => {
  it('converts both ways', () => {
    expect(hexToInt('#2ecc71')).toBe(3066993);
    expect(intToHex(3066993)).toBe('#2ecc71');
    expect(intToHex(0)).toBe('#000000');
    expect(intToHex(0xffffff)).toBe('#ffffff');
  });

  it('rejects malformed hex and out-of-range integers', () => {
    expect(hexToInt('2ecc71')).toBeNull();
    expect(hexToInt('#2ecc7')).toBeNull();
    expect(intToHex(-1)).toBeNull();
    expect(intToHex(0x1000000)).toBeNull();
    expect(intToHex(1.5)).toBeNull();
  });
});

describe('codePoints and safeUrl', () => {
  it('counts code points, so an emoji is one', () => {
    expect(codePoints('🏆 Ranking de treinos')).toBe(20);
    expect('🏆 Ranking de treinos'.length).toBe(21);
    expect(codePoints('')).toBe(0);
  });

  it('accepts only parsable http and https URLs', () => {
    expect(safeUrl('https://example.com/a')).toBe('https://example.com/a');
    expect(safeUrl('http://example.com')).toBe('http://example.com');
    expect(safeUrl('')).toBeUndefined();
    expect(safeUrl(undefined)).toBeUndefined();
    expect(safeUrl('https://[')).toBeUndefined();
    expect(safeUrl('https://a:b:c')).toBeUndefined();
    expect(safeUrl('ftp://x')).toBeUndefined();
    expect(safeUrl('javascript:alert(1)')).toBeUndefined();
  });
});

describe('embedTextLength', () => {
  it('counts the summed text after placeholders, in code points', () => {
    const embed: EmbedValue = {
      title: '{season}',
      description: 'abc',
      author: { name: 'Bot', url: 'https://x.example' },
      footer: { text: 'é😀' },
      fields: [
        { name: 'n', value: '{user}' },
        { name: '', value: 'v', inline: true },
      ],
      thumbnailUrl: 'https://this-is-not-counted.example',
      color: '#000000',
    };
    const length = embedTextLength(embed, { season: '12', user: '<@1>' });
    // title "12" (2) + description (3) + author "Bot" (3) + footer "é😀" (2 code points)
    // + field name "n" (1) + field value "<@1>" (4) + "" (0) + "v" (1)
    expect(length).toBe(2 + 3 + 3 + 2 + 1 + 4 + 0 + 1);
  });

  it('counts the placeholder value, not the placeholder itself', () => {
    expect(embedTextLength({ description: '{ranking}' }, { ranking: 'x'.repeat(10) })).toBe(10);
    expect(embedTextLength({ description: '{ranking}' }, {})).toBe('{ranking}'.length);
  });

  it('counts an emoji title as the server does: the pago title is 20', () => {
    expect(embedTextLength({ title: '🏆 Ranking de treinos' }, {})).toBe(20);
  });
});

describe('toDiscordJson', () => {
  it('leaves out a field without a name or a value, which Discord rejects', () => {
    const json = toDiscordJson(
      {
        title: 'T',
        fields: [
          { name: '', value: 'v', inline: false },
          { name: 'n', value: '', inline: true },
          { name: 'ok', value: 'yes', inline: true },
        ],
      },
      NOW,
    );
    expect(json.embeds[0]['fields']).toEqual([{ name: 'ok', value: 'yes', inline: true }]);
    const none = toDiscordJson(
      { title: 'T', fields: [{ name: '', value: '', inline: false }] },
      NOW,
    );
    expect(Object.hasOwn(none.embeds[0], 'fields')).toBe(false);
  });

  it('writes Discord keys in the documented order', () => {
    const json = toDiscordJson(FULL, NOW);
    expect(Object.keys(json.embeds[0])).toEqual([
      'author',
      'title',
      'url',
      'description',
      'color',
      'fields',
      'thumbnail',
      'image',
      'footer',
      'timestamp',
    ]);
  });

  it('produces Discord shapes and leaves placeholders unfilled', () => {
    expect(
      toDiscordJson(
        {
          color: '#2ecc71',
          description: '{ranking}',
          author: { name: 'Bot', iconUrl: 'https://a.example/i.png' },
          thumbnailUrl: 'https://t.example/t.png',
          fields: [{ name: 'Total', value: '{total}', inline: true }],
          footer: { text: 'Footer' },
          timestamp: true,
        },
        NOW,
      ),
    ).toEqual({
      embeds: [
        {
          author: { name: 'Bot', icon_url: 'https://a.example/i.png' },
          description: '{ranking}',
          color: 3066993,
          fields: [{ name: 'Total', value: '{total}', inline: true }],
          thumbnail: { url: 'https://t.example/t.png' },
          footer: { text: 'Footer' },
          timestamp: '2026-12-09T10:00:00.000Z',
        },
      ],
    });
  });

  it('leaves out the author when its name is empty, even with a link or icon', () => {
    const json = toDiscordJson(
      {
        title: 'T',
        author: { name: '', url: 'https://a.example', iconUrl: 'https://a.example/i.png' },
      },
      NOW,
    );
    expect(json).toEqual({ embeds: [{ title: 'T' }] });
    expect(Object.keys(json.embeds[0])).not.toContain('author');
  });

  it('leaves out the footer when its text is empty, but keeps the timestamp', () => {
    expect(
      toDiscordJson(
        { footer: { text: '', iconUrl: 'https://f.example/f.png' }, timestamp: true },
        NOW,
      ),
    ).toEqual({ embeds: [{ timestamp: '2026-12-09T10:00:00.000Z' }] });
  });

  it('leaves out empty strings, empty objects and an empty fields array', () => {
    expect(
      toDiscordJson(
        {
          title: '',
          author: { name: '', url: '' },
          footer: {},
          fields: [],
          imageUrl: '',
          timestamp: false,
        },
        NOW,
      ),
    ).toEqual({ embeds: [{}] });
  });
});

describe('fromDiscordJson', () => {
  it('round-trips a full embed', () => {
    const text = JSON.stringify(toDiscordJson(FULL, NOW));
    const result = fromDiscordJson(text, fullSchema());
    expect(result).toEqual({ ok: true, value: FULL, ignored: [] });
  });

  it('reads a webhook body and reports content and the extra embeds', () => {
    const body = {
      content: 'hello',
      embeds: [{ title: 'One' }, { title: 'Two' }, { title: 'Three' }],
    };
    const result = fromDiscordJson(JSON.stringify(body), fullSchema());
    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.value['title']).toBe('One');
    expect(result.ignored).toEqual(['content', '2 more embeds']);
  });

  it('reports a single extra embed in the singular', () => {
    const result = fromDiscordJson(
      JSON.stringify({ embeds: [{ title: 'One' }, { title: 'Two' }] }),
      fullSchema(),
    );
    expect(result).toMatchObject({ ok: true, ignored: ['1 more embed'] });
  });

  it('fills missing declared keys with empty values', () => {
    const result = fromDiscordJson('{"title":"Only"}', fullSchema());
    expect(result).toEqual({
      ok: true,
      ignored: [],
      value: {
        color: '',
        title: 'Only',
        url: '',
        description: '',
        author: { name: '', url: '', iconUrl: '' },
        thumbnailUrl: '',
        imageUrl: '',
        fields: [],
        footer: { text: '', iconUrl: '' },
        timestamp: false,
      },
    });
  });

  it('keeps the schema keys exactly and names what it ignored', () => {
    const schema = fullSchema();
    if (schema.properties === undefined) {
      throw new Error('fixture');
    }
    delete schema.properties['thumbnailUrl'];
    delete schema.properties['timestamp'];
    const body = {
      content: 'hi',
      embeds: [
        {
          title: 'T',
          thumbnail: { url: 'https://t.example/x.png' },
          provider: { name: 'x' },
          timestamp: '2026-12-09T10:00:00.000Z',
          fields: [{ name: 'a', value: 'b', inline: true }],
        },
      ],
    };
    const result = fromDiscordJson(JSON.stringify(body), schema);
    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(Object.keys(result.value).sort()).toEqual(
      ['author', 'color', 'description', 'fields', 'footer', 'imageUrl', 'title', 'url'].sort(),
    );
    expect(result.ignored).toEqual(['content', 'thumbnail', 'provider', 'timestamp']);
  });

  it('lists the inline flag when the field item schema lacks it', () => {
    const schema = fullSchema();
    const fields = schema.properties?.['fields'];
    if (fields?.items?.properties === undefined) {
      throw new Error('fixture');
    }
    delete fields.items.properties['inline'];
    const result = fromDiscordJson(
      JSON.stringify({ fields: [{ name: 'a', value: 'b', inline: true }] }),
      schema,
    );
    expect(result).toMatchObject({
      ok: true,
      ignored: ['field inline'],
      value: { fields: [{ name: 'a', value: 'b' }] },
    });
  });

  it('ignores an invalid colour and says so', () => {
    const result = fromDiscordJson('{"color": "#2ecc71", "title": "x"}', fullSchema());
    expect(result).toMatchObject({ ok: true, ignored: ['color'], value: { color: '' } });
    const bad = fromDiscordJson('{"color": 16777216}', fullSchema());
    expect(bad).toMatchObject({ ok: true, ignored: ['color'] });
  });

  it('keeps strings even when they are longer than the schema allows', () => {
    const long = 'x'.repeat(5000);
    const result = fromDiscordJson(JSON.stringify({ description: long }), fullSchema());
    expect(result).toMatchObject({ ok: true, value: { description: long } });
  });

  it('rejects invalid JSON and other shapes', () => {
    const message = 'That is not Discord embed JSON.';
    expect(fromDiscordJson('{nope', fullSchema())).toEqual({ ok: false, message });
    expect(fromDiscordJson('[1, 2]', fullSchema())).toEqual({ ok: false, message });
    expect(fromDiscordJson('{"foo": 1}', fullSchema())).toEqual({ ok: false, message });
    expect(fromDiscordJson('{"content": "only"}', fullSchema())).toEqual({ ok: false, message });
    expect(fromDiscordJson('{"embeds": []}', fullSchema())).toEqual({ ok: false, message });
    expect(fromDiscordJson('{"embeds": "x"}', fullSchema())).toEqual({ ok: false, message });
  });
});
