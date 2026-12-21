import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import rules from '@platform/protocol/config-schema.rules.json' with { type: 'json' };
import { ProtocolValidators } from './openapi.js';
import { CheckContext } from './report.js';
import { checkConfigSchemaRules, checkFolderShape, checkManifest } from './static-checks.js';

const validators = new ProtocolValidators();
type Obj = Record<string, unknown>;

function goodManifest(id = 'sample'): Record<string, unknown> {
  return {
    contractVersion: '1',
    id,
    name: 'Sample',
    description: 'Fixture',
    version: '0.1.0',
    runtime: { language: 'typescript', sdkVersion: '0.1.0' },
    discord: { intents: ['Guilds', 'MessageContent'], installScope: 'private' },
    configSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        greeting: { 'x-scope': 'guild', type: 'string', default: 'Hello' },
      },
    },
    capabilities: { scheduler: false, guildOverrides: true },
  };
}

function botFolder(
  id: string,
  manifest: unknown,
  dockerfile = `FROM scratch\nLABEL platform.bot.id="${id}"\n`,
): string {
  const root = mkdtempSync(join(tmpdir(), 'ct-'));
  const dir = join(root, id);
  mkdirSync(dir);
  for (const d of ['src', 'migrations', 'test']) mkdirSync(join(dir, d));
  writeFileSync(join(dir, 'bot.manifest.json'), JSON.stringify(manifest));
  writeFileSync(join(dir, 'Dockerfile'), dockerfile);
  writeFileSync(join(dir, 'README.md'), '# sample\n');
  writeFileSync(join(dir, 'AGENTS.md'), 'x'.repeat(300));
  writeFileSync(join(dir, 'CLAUDE.md'), '@AGENTS.md\n');
  return dir;
}

describe('checkManifest', () => {
  it('passes a good folder and warns about privileged intents', () => {
    const ctx = new CheckContext();
    const loaded = checkManifest(botFolder('sample', goodManifest()), validators, ctx);
    expect(ctx.failures).toEqual([]);
    expect(loaded?.id).toBe('sample');
    expect(ctx.warnings.join()).toContain('MessageContent');
  });

  it('fails on folder mismatch, missing label and inconsistent guildOverrides', () => {
    const ctx = new CheckContext();
    const manifest = goodManifest('other');
    (manifest['capabilities'] as { guildOverrides: boolean }).guildOverrides = false;
    checkManifest(botFolder('sample', manifest, 'FROM scratch\n'), validators, ctx);
    expect(ctx.failures.join('\n')).toMatch(/does not match folder/);
    expect(ctx.failures.join('\n')).toMatch(/LABEL platform\.bot\.id/);
    expect(ctx.failures.join('\n')).toMatch(/guildOverrides/);
  });

  it('reports invalid JSON and schema violations', () => {
    const dir = botFolder('sample', goodManifest());
    writeFileSync(join(dir, 'bot.manifest.json'), '{oops');
    const ctx = new CheckContext();
    expect(checkManifest(dir, validators, ctx)).toBeNull();
    expect(ctx.failures[0]).toMatch(/not valid JSON/);

    const ctx2 = new CheckContext();
    checkManifest(
      botFolder('sample', { ...goodManifest(), contractVersion: '9' }),
      validators,
      ctx2,
    );
    expect(ctx2.failures.join('\n')).toMatch(/contractVersion/);
  });
});

describe('checkConfigSchemaRules', () => {
  function violations(schema: Record<string, unknown>): string[] {
    const ctx = new CheckContext();
    checkConfigSchemaRules(schema, ctx);
    return ctx.failures;
  }

  it('accepts the documented example shape', () => {
    expect(
      violations({
        type: 'object',
        additionalProperties: false,
        properties: {
          mapPool: {
            'x-scope': 'global',
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['slug'],
              properties: { slug: { type: 'string' }, thumbUrl: { type: 'string', format: 'uri' } },
            },
            default: [],
          },
          announceChannelId: {
            'x-scope': 'guild',
            type: ['string', 'null'],
            default: null,
            'x-ui': { widget: 'channel' },
          },
        },
      }),
    ).toEqual([]);
  });

  it('rejects secrets, missing scope or default, bad widgets and deep nesting', () => {
    const out = violations({
      type: 'object',
      additionalProperties: true,
      properties: {
        apiKey: { 'x-scope': 'global', type: 'string', default: '' },
        pin: { 'x-scope': 'global', type: 'string', format: 'password', default: '' },
        noScope: { type: 'string', default: '' },
        noDefault: { 'x-scope': 'global', type: 'string' },
        ui: { 'x-scope': 'global', type: 'string', default: '', 'x-ui': { widget: 'slider' } },
        deep: {
          'x-scope': 'global',
          type: 'object',
          default: {},
          properties: {
            a: {
              type: 'object',
              default: {},
              properties: {
                b: {
                  type: 'object',
                  default: {},
                  properties: {
                    c: {
                      type: 'object',
                      default: {},
                      properties: { d: { type: 'string', default: '' } },
                    },
                  },
                },
              },
            },
          },
        },
      },
    }).join('\n');
    expect(out).toMatch(/additionalProperties must be false/);
    expect(out).toMatch(/apiKey looks like a secret/);
    expect(out).toMatch(/format "password"/);
    expect(out).toMatch(/noScope must have x-scope/);
    expect(out).toMatch(/noDefault must have a default/);
    expect(out).toMatch(/widget must be one of/);
    expect(out).toMatch(/deeper than 3 levels/);
  });

  it('rejects schemas that do not compile', () => {
    expect(
      violations({
        type: 'object',
        additionalProperties: false,
        properties: { a: { 'x-scope': 'global', type: 'strin', default: '' } },
      }).join('\n'),
    ).toMatch(/does not compile/);
  });
});

describe('checkFolderShape', () => {
  it('requires every file and folder and an import-only CLAUDE.md', () => {
    const dir = botFolder('sample', goodManifest());
    const ok = new CheckContext();
    checkFolderShape(dir, ok);
    expect(ok.failures).toEqual([]);

    writeFileSync(join(dir, 'CLAUDE.md'), '@AGENTS.md\n\nAlso read this.\n');
    writeFileSync(join(dir, 'AGENTS.md'), 'short');
    const bad = new CheckContext();
    checkFolderShape(dir, bad);
    expect(bad.failures.join('\n')).toMatch(/CLAUDE\.md must contain only/);
    expect(bad.failures.join('\n')).toMatch(/AGENTS\.md must have real content/);

    const empty = new CheckContext();
    checkFolderShape(mkdtempSync(join(tmpdir(), 'empty-')), empty);
    expect(empty.failures).toHaveLength(8);
  });
});

describe('checkFolderShape: migration names', () => {
  it('fails each .sql file the SDK would never apply, and allows README and the right names', () => {
    const dir = botFolder('sample', goodManifest());
    writeFileSync(join(dir, 'migrations', '0001_create.sql'), 'select 1;');
    writeFileSync(join(dir, 'migrations', 'README.md'), '# notes');
    writeFileSync(join(dir, 'migrations', '0002_AddIndex.sql'), 'select 1;');
    writeFileSync(join(dir, 'migrations', '003_add_index.sql'), 'select 1;');
    writeFileSync(join(dir, 'migrations', '0004_add_index.SQL'), 'select 1;');
    const ctx = new CheckContext();
    checkFolderShape(dir, ctx);
    expect(ctx.failures).toEqual([
      'migrations/0002_AddIndex.sql is not named NNNN_name.sql, so it would never be applied',
      'migrations/0004_add_index.SQL is not named NNNN_name.sql, so it would never be applied',
      'migrations/003_add_index.sql is not named NNNN_name.sql, so it would never be applied',
    ]);
  });
});

describe('checkConfigSchemaRules: embed widget and previews', () => {
  const COLOR_PATTERN = rules.widgets.embed.properties.color.pattern;
  const URL_PATTERN = rules.widgets.embed.urlPattern;

  function violations(schema: Obj): string {
    const ctx = new CheckContext();
    checkConfigSchemaRules(schema, ctx);
    return ctx.failures.join('\n');
  }

  function url(): Obj {
    return { type: 'string', maxLength: 2048, pattern: URL_PATTERN, default: '' };
  }

  function embedProperty(): Obj {
    return {
      'x-scope': 'guild',
      type: 'object',
      additionalProperties: false,
      default: {},
      'x-ui': {
        widget: 'embed',
        previewValues: { ranking: '#1 of 8' },
        previewMessages: ['content'],
      },
      required: [
        'color',
        'title',
        'url',
        'description',
        'author',
        'thumbnailUrl',
        'imageUrl',
        'fields',
        'footer',
        'timestamp',
      ],
      properties: {
        color: { type: 'string', pattern: COLOR_PATTERN, default: '#5865F2' },
        title: { type: 'string', maxLength: 256, default: 'Standings' },
        url: url(),
        description: { type: 'string', maxLength: 4096, default: '{ranking}' },
        author: {
          type: 'object',
          additionalProperties: false,
          default: {},
          required: ['name', 'url', 'iconUrl'],
          properties: {
            name: { type: 'string', maxLength: 256, default: '' },
            url: url(),
            iconUrl: url(),
          },
        },
        thumbnailUrl: url(),
        imageUrl: url(),
        fields: {
          type: 'array',
          maxItems: 25,
          default: [],
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['name', 'value', 'inline'],
            properties: {
              name: { type: 'string', maxLength: 256 },
              value: { type: 'string', maxLength: 1024 },
              inline: { type: 'boolean' },
            },
          },
        },
        footer: {
          type: 'object',
          additionalProperties: false,
          default: {},
          required: ['text', 'iconUrl'],
          properties: {
            text: { type: 'string', maxLength: 2048, default: '' },
            iconUrl: url(),
          },
        },
        timestamp: { type: 'boolean', default: false },
      },
    };
  }

  function rootWith(embed: Obj): Obj {
    return {
      type: 'object',
      additionalProperties: false,
      properties: {
        content: { 'x-scope': 'guild', type: 'string', default: '' },
        count: { 'x-scope': 'global', type: 'integer', default: 0 },
        embed,
      },
    };
  }

  function props(node: Obj): Obj {
    return node['properties'] as Obj;
  }

  it('accepts a full embed with previews and a subset embed', () => {
    expect(violations(rootWith(embedProperty()))).toBe('');
    const subset: Obj = {
      'x-scope': 'guild',
      type: 'object',
      additionalProperties: false,
      default: {},
      'x-ui': { widget: 'embed' },
      required: ['title'],
      properties: { title: { type: 'string', maxLength: 256, default: '' } },
    };
    expect(violations(rootWith(subset))).toBe('');
  });

  it('rejects an embed object, author, footer or fields item without properties', () => {
    const top = embedProperty();
    delete top['properties'];
    expect(violations(rootWith(top))).toMatch(/embed must declare properties/);

    const author = embedProperty();
    delete (props(author)['author'] as Obj)['properties'];
    expect(violations(rootWith(author))).toMatch(/author must declare properties/);

    const footer = embedProperty();
    delete (props(footer)['footer'] as Obj)['properties'];
    expect(violations(rootWith(footer))).toMatch(/footer must declare properties/);

    const items = embedProperty();
    delete ((props(items)['fields'] as Obj)['items'] as Obj)['properties'];
    expect(violations(rootWith(items))).toMatch(/fields\/items must declare properties/);
  });

  it('requires required to list every declared key at each level', () => {
    const top = embedProperty();
    top['required'] = (top['required'] as string[]).filter((k) => k !== 'timestamp');
    expect(violations(rootWith(top))).toMatch(
      /embed must list every property in required \(missing: timestamp\)/,
    );

    const author = embedProperty();
    (props(author)['author'] as Obj)['required'] = ['name'];
    expect(violations(rootWith(author))).toMatch(
      /author must list every property in required \(missing: url, iconUrl\)/,
    );

    const footer = embedProperty();
    (props(footer)['footer'] as Obj)['required'] = ['text'];
    expect(violations(rootWith(footer))).toMatch(
      /footer must list every property in required \(missing: iconUrl\)/,
    );

    const items = embedProperty();
    ((props(items)['fields'] as Obj)['items'] as Obj)['required'] = ['name', 'value'];
    expect(violations(rootWith(items))).toMatch(
      /fields\/items must list every property in required \(missing: inline\)/,
    );
  });

  it('treats absent required as listing nothing at each level', () => {
    const top = embedProperty();
    delete top['required'];
    expect(violations(rootWith(top))).toMatch(
      /embed must list every property in required \(missing: color, title, url, description, author, thumbnailUrl, imageUrl, fields, footer, timestamp\)/,
    );

    const author = embedProperty();
    delete (props(author)['author'] as Obj)['required'];
    expect(violations(rootWith(author))).toMatch(
      /author must list every property in required \(missing: name, url, iconUrl\)/,
    );

    const footer = embedProperty();
    delete (props(footer)['footer'] as Obj)['required'];
    expect(violations(rootWith(footer))).toMatch(
      /footer must list every property in required \(missing: text, iconUrl\)/,
    );

    const items = embedProperty();
    delete ((props(items)['fields'] as Obj)['items'] as Obj)['required'];
    expect(violations(rootWith(items))).toMatch(
      /fields\/items must list every property in required \(missing: name, value, inline\)/,
    );
  });

  it('accepts required in any order and rejects names that are not properties', () => {
    const reordered = embedProperty();
    reordered['required'] = [...(reordered['required'] as string[])].reverse();
    expect(violations(rootWith(reordered))).toBe('');

    const extra = embedProperty();
    (props(extra)['footer'] as Obj)['required'] = ['text', 'iconUrl', 'ghost'];
    expect(violations(rootWith(extra))).toMatch(
      /footer required lists ghost, which is not a property/,
    );
  });

  it('rejects previewValues and previewMessages outside the embed widget', () => {
    const out = violations({
      type: 'object',
      additionalProperties: false,
      properties: {
        content: { 'x-scope': 'guild', type: 'string', default: '' },
        text: {
          'x-scope': 'guild',
          type: 'string',
          default: '',
          'x-ui': { widget: 'textarea', previewValues: { a: 'b' }, previewMessages: ['content'] },
        },
      },
    });
    expect(out).toMatch(/x-ui\.previewValues is only allowed with widget "embed"/);
    expect(out).toMatch(/x-ui\.previewMessages is only allowed with widget "embed"/);
  });

  it('rejects malformed previewValues and previewMessages', () => {
    const embed = embedProperty();
    embed['x-ui'] = {
      widget: 'embed',
      previewValues: { ranking: 3 },
      previewMessages: ['content', 7],
    };
    expect(violations(rootWith(embed))).toMatch(
      /x-ui\.previewValues\.ranking must be a string or an object with when, true and false/,
    );
    expect(violations(rootWith(embed))).toMatch(
      /x-ui\.previewMessages must be an array of strings/,
    );

    const named = embedProperty();
    named['x-ui'] = { widget: 'embed', previewMessages: ['missing', 'count'] };
    const out = violations(rootWith(named));
    expect(out).toMatch(/names "missing", which is not a top-level string property/);
    expect(out).toMatch(/names "count", which is not a top-level string property/);
  });

  describe('previewValues conditional samples (D-45)', () => {
    /** A root with a boolean and two text properties, so `when` and `{field}` have targets. */
    function rootWithFlag(sample: unknown): Obj {
      const embed = embedProperty();
      embed['x-ui'] = { widget: 'embed', previewValues: { ranking: sample } };
      const root = rootWith(embed);
      props(root)['showMedals'] = { 'x-scope': 'guild', type: 'boolean', default: true };
      props(root)['label'] = { 'x-scope': 'guild', type: 'string', default: 'treinos' };
      return root;
    }
    const sample = (): Obj => ({ when: 'showMedals', true: '🥇 a', false: '**1.** a' });

    it('accepts a string sample and a conditional one naming a top-level boolean', () => {
      expect(violations(rootWithFlag('#1 of 8'))).toBe('');
      expect(violations(rootWithFlag(sample()))).toBe('');
    });

    it('rejects an entry that is neither a string nor an object', () => {
      expect(violations(rootWithFlag(3))).toMatch(
        /x-ui\.previewValues\.ranking must be a string or an object with when, true and false/,
      );
      expect(violations(rootWithFlag(['a']))).toMatch(/must be a string or an object/);
      expect(violations(rootWithFlag(null))).toMatch(/must be a string or an object/);
    });

    it('rejects missing and extra keys', () => {
      const missing = sample();
      delete missing['false'];
      expect(violations(rootWithFlag(missing))).toMatch(
        /must have exactly the keys when, true and false \(missing: false\)/,
      );

      const extra = { ...sample(), other: 'x' };
      expect(violations(rootWithFlag(extra))).toMatch(
        /must have exactly the keys when, true and false \(extra: other\)/,
      );
    });

    it('rejects non-string true or false samples', () => {
      expect(violations(rootWithFlag({ ...sample(), true: 1 }))).toMatch(
        /true and false must be strings/,
      );
      expect(violations(rootWithFlag({ ...sample(), false: null }))).toMatch(
        /true and false must be strings/,
      );
    });

    it('rejects a when that names no top-level property', () => {
      expect(violations(rootWithFlag({ ...sample(), when: 'ghost' }))).toMatch(
        /\.when names "ghost", which is not a top-level property/,
      );
      const nested = { ...sample(), when: 'embed' };
      expect(violations(rootWithFlag(nested))).toMatch(/names "embed", which is not a boolean/);
    });

    it('rejects a when that names a property that is not boolean', () => {
      expect(violations(rootWithFlag({ ...sample(), when: 'label' }))).toMatch(
        /names "label", which is not a boolean property/,
      );
    });

    it('rejects a when that is not a string', () => {
      expect(violations(rootWithFlag({ ...sample(), when: true }))).toMatch(
        /\.when must be a string naming a top-level property/,
      );
    });
  });

  it('rejects an embed that is not a closed object of the right type', () => {
    const notObject = embedProperty();
    notObject['type'] = 'string';
    expect(violations(rootWith(notObject))).toMatch(/embed must be type "object"/);

    const open = embedProperty();
    open['additionalProperties'] = true;
    expect(violations(rootWith(open))).toMatch(/embed must have additionalProperties false/);
  });

  it('rejects keys the embed widget does not render', () => {
    const top = embedProperty();
    props(top)['secret'] = { type: 'string', maxLength: 10, default: '' };
    expect(violations(rootWith(top))).toMatch(
      /embed\/properties\/secret is not a property of the embed widget/,
    );

    const nested = embedProperty();
    props(props(nested)['author'] as Obj)['extra'] = { type: 'string', maxLength: 10 };
    expect(violations(rootWith(nested))).toMatch(
      /embed\/properties\/author\/properties\/extra is not a property of the embed widget/,
    );
  });

  it('rejects wrong types, missing maxLength and maxLength above the limit', () => {
    const wrongType = embedProperty();
    props(wrongType)['title'] = { type: 'integer', maxLength: 256, default: 0 };
    expect(violations(rootWith(wrongType))).toMatch(/title must be type "string"/);

    const tooLong = embedProperty();
    props(tooLong)['title'] = { type: 'string', maxLength: 300, default: '' };
    expect(violations(rootWith(tooLong))).toMatch(/title maxLength must be at most 256/);

    const noMax = embedProperty();
    props(noMax)['title'] = { type: 'string', default: '' };
    expect(violations(rootWith(noMax))).toMatch(/title must declare maxLength/);

    const footerLong = embedProperty();
    props(props(footerLong)['footer'] as Obj)['text'] = {
      type: 'string',
      maxLength: 4000,
      default: '',
    };
    expect(violations(rootWith(footerLong))).toMatch(
      /footer\/properties\/text maxLength must be at most 2048/,
    );
  });

  it('requires the exact color pattern and the exact URL pattern', () => {
    const color = embedProperty();
    props(color)['color'] = { type: 'string', pattern: '^#.*$', default: '' };
    expect(violations(rootWith(color))).toMatch(/color must have pattern/);

    const colorNoMax = embedProperty();
    props(colorNoMax)['color'] = { type: 'string', pattern: COLOR_PATTERN, default: '' };
    expect(violations(rootWith(colorNoMax))).toBe('');

    const link = embedProperty();
    props(link)['url'] = { type: 'string', maxLength: 2048, pattern: '^https://', default: '' };
    expect(violations(rootWith(link))).toMatch(/url must have pattern/);

    const authorIcon = embedProperty();
    props(props(authorIcon)['author'] as Obj)['iconUrl'] = {
      type: 'string',
      maxLength: 2048,
      default: '',
    };
    expect(violations(rootWith(authorIcon))).toMatch(
      /author\/properties\/iconUrl must have pattern/,
    );
  });

  it('limits fields to 25 items and checks each item object', () => {
    const tooMany = embedProperty();
    props(tooMany)['fields'] = {
      type: 'array',
      maxItems: 30,
      default: [],
      items: { type: 'object', additionalProperties: false, properties: {} },
    };
    expect(violations(rootWith(tooMany))).toMatch(/fields maxItems must be at most 25/);

    const noMax = embedProperty();
    props(noMax)['fields'] = {
      type: 'array',
      default: [],
      items: { type: 'object', additionalProperties: false, properties: {} },
    };
    expect(violations(rootWith(noMax))).toMatch(/fields must declare maxItems/);

    const open = embedProperty();
    props(open)['fields'] = {
      type: 'array',
      maxItems: 25,
      default: [],
      items: { type: 'object', properties: {} },
    };
    expect(violations(rootWith(open))).toMatch(
      /fields\/items must have additionalProperties false/,
    );

    const extra = embedProperty();
    (props(extra)['fields'] as Obj)['items'] = {
      type: 'object',
      additionalProperties: false,
      properties: { name: { type: 'string', maxLength: 256 }, extra: { type: 'string' } },
    };
    expect(violations(rootWith(extra))).toMatch(
      /fields\/items\/properties\/extra is not a property of the embed widget/,
    );
  });
});

describe('checkConfigSchemaRules: audio widget (D-58)', () => {
  const AUDIO_PATTERN = rules.widgets.audio.audioPattern;
  const OPTIONAL_AUDIO_PATTERN = rules.widgets.audio.optionalAudioPattern;

  function violations(schema: Obj): string {
    const ctx = new CheckContext();
    checkConfigSchemaRules(schema, ctx);
    return ctx.failures.join('\n');
  }

  function audioProperty(pattern: unknown = AUDIO_PATTERN): Obj {
    return {
      'x-scope': 'guild',
      type: 'string',
      pattern,
      default: '',
      'x-ui': { widget: 'audio' },
    };
  }

  function rootWith(clip: Obj): Obj {
    return {
      type: 'object',
      additionalProperties: false,
      properties: { intro: clip },
    };
  }

  it('accepts a string with the audio pattern or its optional form', () => {
    expect(violations(rootWith(audioProperty()))).toBe('');
    expect(violations(rootWith(audioProperty(OPTIONAL_AUDIO_PATTERN)))).toBe('');
  });

  it('accepts audio inside array items and nested objects', () => {
    const clips = {
      'x-scope': 'global',
      type: 'array',
      maxItems: 3,
      default: [],
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['name', 'audio'],
        properties: {
          name: { type: 'string', default: '' },
          audio: audioProperty(),
        },
      },
    };
    expect(violations({ type: 'object', additionalProperties: false, properties: { clips } })).toBe(
      '',
    );
  });

  it('fails with the property path when the type is not string', () => {
    const clip = audioProperty();
    clip['type'] = 'integer';
    expect(violations(rootWith(clip))).toMatch(
      /\/properties\/intro must be type "string" for widget "audio"/,
    );
  });

  it('fails with the property path when the pattern is neither audio pattern', () => {
    expect(violations(rootWith(audioProperty('^.*$')))).toMatch(
      /\/properties\/intro must have pattern .* for widget "audio"/,
    );
    const noPattern = audioProperty();
    delete noPattern['pattern'];
    expect(violations(rootWith(noPattern))).toMatch(/\/properties\/intro must have pattern/);
  });

  it('reports violations at depth, inside array items, with the full path', () => {
    const clip = audioProperty('^https://example.com/.*$');
    const clips = {
      'x-scope': 'global',
      type: 'array',
      maxItems: 3,
      default: [],
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['audio'],
        properties: { audio: clip },
      },
    };
    expect(
      violations({ type: 'object', additionalProperties: false, properties: { clips } }),
    ).toMatch(/\/properties\/clips\/items\/properties\/audio must have pattern/);
  });

  it('accepts widget audio as a known widget', () => {
    expect(rules.extensions['x-ui'].properties.widget.enum).toContain('audio');
  });
});
