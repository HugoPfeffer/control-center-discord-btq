import { describe, expect, it } from 'vitest';
import type { BotConfig } from '../src/config.generated.js';
import { buildPagoEmbed } from '../src/pago-embed.js';
import { httpUrl } from '../src/ranking.js';
import { manifestConfig } from './helpers.js';

type PagoEmbed = BotConfig['pagoEmbed'];

const NOW = new Date('2026-12-08T12:00:00Z');
const config = await manifestConfig();
const DEFAULTS = config.defaults();

/** A stored embed with every key set to something visible, for the cases that switch keys off. */
const FULL: PagoEmbed = {
  color: '#ff0000',
  title: 'Título',
  url: 'https://example.com/treino',
  description: 'Pagou {user}!',
  author: { name: 'Autor', url: 'https://example.com/autor', iconUrl: 'https://example.com/a.png' },
  thumbnailUrl: 'https://example.com/t.png',
  imageUrl: 'https://example.com/i.png',
  fields: [{ name: 'Campo', value: 'Valor', inline: true }],
  footer: { text: 'Rodapé', iconUrl: 'https://example.com/f.png' },
  timestamp: true,
};

describe('buildPagoEmbed', () => {
  it('gives the default embed: the colour and the description only', () => {
    expect(buildPagoEmbed(DEFAULTS.pagoEmbed, NOW)).toEqual({
      color: 0x2ecc71,
      description: 'Pagou o treino!',
    });
  });

  it('copies the text verbatim, with no substitution of any kind', () => {
    const embed = buildPagoEmbed(
      {
        ...DEFAULTS.pagoEmbed,
        title: '{user} <t:1700000000:R>',
        description: '{user} pagou <@123> em <t:1700000000:R> ({total}, {season}, {ranking})',
        fields: [{ name: '{user}', value: '<@123>', inline: false }],
        footer: { text: '{season}', iconUrl: '' },
      },
      NOW,
    );
    expect(embed.title).toBe('{user} <t:1700000000:R>');
    expect(embed.description).toBe(
      '{user} pagou <@123> em <t:1700000000:R> ({total}, {season}, {ranking})',
    );
    expect(embed.fields).toEqual([{ name: '{user}', value: '<@123>', inline: false }]);
    expect(embed.footer).toEqual({ text: '{season}' });
  });

  it('omits every empty key', () => {
    const embed = buildPagoEmbed(
      {
        ...DEFAULTS.pagoEmbed,
        description: 'Só isto',
        author: { name: '', url: 'https://example.com', iconUrl: 'https://example.com/a.png' },
        footer: { text: '', iconUrl: 'https://example.com/f.png' },
      },
      NOW,
    );
    expect(embed).toEqual({ color: 0x2ecc71, description: 'Só isto' });
    expect(embed).not.toHaveProperty('title');
    expect(embed).not.toHaveProperty('url');
    expect(embed).not.toHaveProperty('author');
    expect(embed).not.toHaveProperty('footer');
    expect(embed).not.toHaveProperty('fields');
    expect(embed).not.toHaveProperty('thumbnail');
    expect(embed).not.toHaveProperty('image');
    expect(embed).not.toHaveProperty('timestamp');
  });

  it('keeps every key that is set, in the API shape', () => {
    expect(buildPagoEmbed(FULL, NOW)).toEqual({
      color: 0xff0000,
      title: 'Título',
      url: 'https://example.com/treino',
      description: 'Pagou {user}!',
      author: {
        name: 'Autor',
        url: 'https://example.com/autor',
        icon_url: 'https://example.com/a.png',
      },
      thumbnail: { url: 'https://example.com/t.png' },
      image: { url: 'https://example.com/i.png' },
      fields: [{ name: 'Campo', value: 'Valor', inline: true }],
      footer: { text: 'Rodapé', icon_url: 'https://example.com/f.png' },
      timestamp: NOW.toISOString(),
    });
  });

  it('drops an invalid link and sends the rest of the embed', () => {
    const embed = buildPagoEmbed(
      {
        ...FULL,
        url: 'https://[',
        thumbnailUrl: 'https://[',
        author: { name: 'Autor', url: 'https://[', iconUrl: 'https://[' },
        footer: { text: 'Rodapé', iconUrl: 'https://[' },
      },
      NOW,
    );
    expect(embed).not.toHaveProperty('url');
    expect(embed).not.toHaveProperty('thumbnail');
    expect(embed.author).toEqual({ name: 'Autor' });
    expect(embed.footer).toEqual({ text: 'Rodapé' });
    expect(embed.title).toBe('Título');
    expect(embed.description).toBe('Pagou {user}!');
    expect(embed.image).toEqual({ url: 'https://example.com/i.png' });
  });

  it('sets the timestamp only when it is on', () => {
    expect(buildPagoEmbed({ ...FULL, timestamp: true }, NOW).timestamp).toBe(
      '2026-12-08T12:00:00.000Z',
    );
    expect(buildPagoEmbed({ ...FULL, timestamp: false }, NOW)).not.toHaveProperty('timestamp');
  });

  it('reads a missing key as empty and a missing colour as #2ecc71', () => {
    const partial = { description: 'Oi' } as unknown as PagoEmbed;
    expect(buildPagoEmbed(partial, NOW)).toEqual({ color: 0x2ecc71, description: 'Oi' });
    const noColour = { ...FULL } as Partial<PagoEmbed>;
    delete noColour.color;
    expect(buildPagoEmbed(noColour as PagoEmbed, NOW).color).toBe(0x2ecc71);
  });

  it('leaves the description out when blank but keeps the other keys', () => {
    const embed = buildPagoEmbed({ ...DEFAULTS.pagoEmbed, description: '', title: 'Oi' }, NOW);
    expect(embed).toEqual({ color: 0x2ecc71, title: 'Oi' });
    expect(embed).not.toHaveProperty('description');
  });

  it('counts a link alone as empty and falls back to the default description', () => {
    const embed = buildPagoEmbed(
      { ...DEFAULTS.pagoEmbed, description: '', url: 'https://example.com' },
      NOW,
    );
    expect(embed).toEqual({
      color: 0x2ecc71,
      description: 'Pagou o treino!',
      url: 'https://example.com/',
    });
  });

  it('treats whitespace-only text as empty and omits it', () => {
    const embed = buildPagoEmbed(
      {
        ...DEFAULTS.pagoEmbed,
        description: 'Oi',
        title: '   ',
        fields: [
          { name: ' ', value: 'Valor', inline: false },
          { name: 'Campo', value: '\t', inline: false },
        ],
      },
      NOW,
    );
    expect(embed).toEqual({ color: 0x2ecc71, description: 'Oi' });
  });

  it('falls back to the default description when the embed is empty', () => {
    const empty: PagoEmbed = {
      ...DEFAULTS.pagoEmbed,
      description: '',
      author: { name: '', url: '', iconUrl: '' },
      footer: { text: '', iconUrl: '' },
    };
    expect(buildPagoEmbed(empty, NOW)).toEqual({
      color: 0x2ecc71,
      description: 'Pagou o treino!',
    });
    expect(buildPagoEmbed({} as PagoEmbed, NOW)).toEqual({
      color: 0x2ecc71,
      description: 'Pagou o treino!',
    });
  });
});

describe('httpUrl', () => {
  it('normalises an extra slash after the scheme and encodes spaces', () => {
    expect(httpUrl('http:///exemplo.com/a b')).toBe('http://exemplo.com/a%20b');
  });

  it('drops links that do not parse, that are not web links, or that are empty', () => {
    for (const value of [
      'https://[',
      'https://a:b:c',
      'https://%zz',
      'ftp://x.y/z',
      'javascript:alert(1)',
      '',
    ]) {
      expect(httpUrl(value), value).toBeUndefined();
    }
    expect(httpUrl(undefined)).toBeUndefined();
  });

  it('drops the invalid links of an embed and keeps the valid ones normalised', () => {
    const embed = buildPagoEmbed(
      {
        ...FULL,
        url: 'http:///exemplo.com/a b',
        imageUrl: 'javascript:alert(1)',
        thumbnailUrl: 'ftp://x.y/z',
      },
      NOW,
    );
    expect(embed.url).toBe('http://exemplo.com/a%20b');
    expect(embed).not.toHaveProperty('image');
    expect(embed).not.toHaveProperty('thumbnail');
  });
});

describe('pagoEmbed caps', () => {
  it("sum below Discord's 6000 characters at every maximum the manifest allows", () => {
    const properties = config.schema.properties['pagoEmbed']?.properties as Record<
      string,
      {
        maxLength?: number;
        maxItems?: number;
        items?: { properties: Record<string, { maxLength?: number }> };
        properties?: Record<string, { maxLength?: number }>;
      }
    >;
    const cap = (value: { maxLength?: number } | undefined): number => {
      if (value?.maxLength === undefined) throw new Error('missing maxLength');
      return value.maxLength;
    };
    const fields = properties['fields'];
    const fieldCap = fields?.items?.properties;
    if (fields?.maxItems === undefined) throw new Error('missing maxItems');
    const fieldsTotal = fields.maxItems * (cap(fieldCap?.['name']) + cap(fieldCap?.['value']));
    const total =
      cap(properties['title']) +
      cap(properties['description']) +
      cap(properties['author']?.properties?.['name']) +
      fieldsTotal +
      cap(properties['footer']?.properties?.['text']);
    expect(total).toBe(256 + 1000 + 256 + 5 * (100 + 250) + 500);
    expect(total).toBeLessThan(6000);
  });
});
