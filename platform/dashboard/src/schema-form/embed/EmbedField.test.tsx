import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type * as React from 'react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { SchemaForm } from '../SchemaForm';
import {
  IMAGE_ACCEPT,
  IMAGE_TOO_LARGE,
  IMAGE_UPLOAD_FAILED,
  IMAGE_WRONG_TYPE,
  URL_WARNING,
} from './EmbedControls';
import type { ConfigSchema, FieldError, PropertySchema, SchemaFormProps } from '../types';

type Doc = Record<string, unknown>;

const here = dirname(fileURLToPath(import.meta.url));
const pagoManifest = join(here, '..', '..', '..', '..', '..', 'bots', 'pago', 'bot.manifest.json');
const stylesheet = join(here, '..', '..', 'styles.css');

/** A small schema with every embed key, a field limit of 2 and a guild-scoped message. */
const EMBED: PropertySchema = {
  type: 'object',
  additionalProperties: false,
  'x-scope': 'guild',
  description: 'The embed.',
  'x-ui': {
    widget: 'embed',
    group: 'Embed',
    previewValues: { name: 'Ada' },
    previewMessages: ['note'],
  },
  properties: {
    color: { type: 'string', pattern: '^#[0-9a-fA-F]{6}$' },
    title: { type: 'string', maxLength: 20 },
    url: { type: 'string', maxLength: 2048, pattern: '^(https?://\\S+)?$' },
    description: { type: 'string', maxLength: 6000 },
    author: {
      type: 'object',
      additionalProperties: false,
      properties: {
        name: { type: 'string', maxLength: 256 },
        url: { type: 'string', maxLength: 2048 },
        iconUrl: { type: 'string', maxLength: 2048 },
      },
    },
    thumbnailUrl: { type: 'string', maxLength: 2048 },
    imageUrl: { type: 'string', maxLength: 2048 },
    fields: {
      type: 'array',
      maxItems: 2,
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          name: { type: 'string', maxLength: 10 },
          value: { type: 'string', maxLength: 100 },
          inline: { type: 'boolean' },
        },
      },
    },
    footer: {
      type: 'object',
      additionalProperties: false,
      properties: {
        text: { type: 'string', maxLength: 50 },
        iconUrl: { type: 'string', maxLength: 2048 },
      },
    },
    timestamp: { type: 'boolean' },
  },
};

const SCHEMA: ConfigSchema = {
  type: 'object',
  properties: {
    embed: EMBED,
    note: {
      type: 'string',
      'x-scope': 'guild',
      maxLength: 300,
      default: 'Hello {name}',
      'x-ui': { group: 'Messages' },
    },
  },
};

const BASE_EMBED = {
  color: '#2ecc71',
  title: 'Ranking',
  url: '',
  description: 'Body text',
  author: { name: '', url: '', iconUrl: '' },
  thumbnailUrl: '',
  imageUrl: '',
  fields: [
    { name: 'Alpha', value: 'one', inline: true },
    { name: 'Beta', value: 'two', inline: false },
  ],
  footer: { text: 'Footer text', iconUrl: '' },
  timestamp: false,
};

interface HarnessProps {
  schema: ConfigSchema;
  mode: SchemaFormProps['mode'];
  initial: Doc;
  inherited?: Doc;
  errors?: FieldError[];
  disabled?: boolean;
  onDoc: (doc: Doc) => void;
}

/** A stateful host: feeds onChange back into value, the way the configuration page does. */
function Harness(props: HarnessProps): React.JSX.Element {
  const { schema, mode, initial, inherited, errors, disabled, onDoc } = props;
  const [doc, setDoc] = useState<Doc>(initial);
  return (
    <SchemaForm
      schema={schema}
      mode={mode}
      value={doc}
      {...(inherited === undefined ? {} : { inherited })}
      errors={errors ?? []}
      disabled={disabled ?? false}
      onChange={(next) => {
        setDoc(next);
        onDoc(next);
      }}
    />
  );
}

function setup(overrides: Partial<Omit<HarnessProps, 'onDoc'>> & { initial?: Doc } = {}): {
  onDoc: ReturnType<typeof vi.fn<(doc: Doc) => void>>;
  container: HTMLElement;
} {
  const onDoc = vi.fn<(doc: Doc) => void>();
  const { container } = render(
    <Harness
      schema={overrides.schema ?? SCHEMA}
      mode={overrides.mode ?? 'global'}
      initial={overrides.initial ?? { embed: BASE_EMBED }}
      {...(overrides.inherited === undefined ? {} : { inherited: overrides.inherited })}
      {...(overrides.errors === undefined ? {} : { errors: overrides.errors })}
      {...(overrides.disabled === undefined ? {} : { disabled: overrides.disabled })}
      onDoc={onDoc}
    />,
  );
  return { onDoc, container };
}

/** The embed value of the last document the form emitted. */
function lastEmbed(onDoc: Mock<(doc: Doc) => void>): Record<string, unknown> {
  const doc = onDoc.mock.lastCall?.[0];
  const embed = doc?.['embed'];
  if (typeof embed !== 'object' || embed === null) {
    throw new Error('no embed was emitted');
  }
  return embed as Record<string, unknown>;
}

function region(): HTMLElement {
  return screen.getByRole('region', { name: 'Embed preview' });
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 0, 1, 9, 41));
});

afterEach(() => {
  vi.useRealTimers();
  Reflect.deleteProperty(navigator, 'clipboard');
  vi.restoreAllMocks();
});

describe('EmbedField editor', () => {
  it('renders the three sections and the layout', () => {
    const { container } = setup();
    expect(screen.getByRole('group', { name: 'Content' })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Fields' })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Author, images & footer' })).toBeInTheDocument();
    expect(container.querySelector('.embed-builder')).not.toBeNull();
  });

  it('leaves out a section that has no declared keys', () => {
    const schema: ConfigSchema = {
      type: 'object',
      properties: {
        embed: {
          type: 'object',
          additionalProperties: false,
          'x-ui': { widget: 'embed' },
          properties: { title: { type: 'string', maxLength: 20 } },
        },
      },
    };
    setup({ schema, initial: { embed: { title: 'Hi' } } });
    expect(screen.getByRole('group', { name: 'Content' })).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Fields' })).toBeNull();
    expect(screen.queryByRole('group', { name: 'Author, images & footer' })).toBeNull();
  });

  it('emits one new embed object per edit, for text and colour', () => {
    const { onDoc } = setup();
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'New title' } });
    expect(onDoc).toHaveBeenCalledTimes(1);
    expect(lastEmbed(onDoc)).toMatchObject({ title: 'New title', color: '#2ecc71' });

    fireEvent.change(screen.getByLabelText('Colour'), { target: { value: '#112233' } });
    expect(onDoc).toHaveBeenCalledTimes(2);
    expect(lastEmbed(onDoc)).toMatchObject({ color: '#112233', title: 'New title' });
  });

  it('edits the description, title link, author, images and footer', () => {
    const { onDoc } = setup();
    fireEvent.change(screen.getByLabelText('Description (markdown works)'), {
      target: { value: '**bold**' },
    });
    expect(lastEmbed(onDoc)).toMatchObject({ description: '**bold**' });

    fireEvent.change(screen.getByLabelText('Title link'), { target: { value: 'https://x.test' } });
    expect(lastEmbed(onDoc)).toMatchObject({ url: 'https://x.test' });

    fireEvent.change(screen.getByLabelText('Author name'), { target: { value: 'Ada' } });
    expect(lastEmbed(onDoc)).toMatchObject({ author: { name: 'Ada', url: '', iconUrl: '' } });

    fireEvent.change(screen.getByLabelText('Author link'), { target: { value: 'https://a.test' } });
    expect(lastEmbed(onDoc)).toMatchObject({ author: { name: 'Ada', url: 'https://a.test' } });

    fireEvent.change(screen.getByLabelText('Author icon URL'), {
      target: { value: 'https://i.test/a.png' },
    });
    expect(lastEmbed(onDoc)).toMatchObject({ author: { iconUrl: 'https://i.test/a.png' } });

    fireEvent.change(screen.getByLabelText('Thumbnail URL'), {
      target: { value: 'https://t.test/t.png' },
    });
    expect(lastEmbed(onDoc)).toMatchObject({ thumbnailUrl: 'https://t.test/t.png' });

    fireEvent.change(screen.getByLabelText('Image URL'), {
      target: { value: 'https://m.test/m.png' },
    });
    expect(lastEmbed(onDoc)).toMatchObject({ imageUrl: 'https://m.test/m.png' });

    fireEvent.change(screen.getByLabelText('Footer'), { target: { value: 'Bye' } });
    expect(lastEmbed(onDoc)).toMatchObject({ footer: { text: 'Bye', iconUrl: '' } });

    fireEvent.change(screen.getByLabelText('Footer icon URL'), {
      target: { value: 'https://f.test/f.png' },
    });
    expect(lastEmbed(onDoc)).toMatchObject({
      footer: { text: 'Bye', iconUrl: 'https://f.test/f.png' },
    });

    fireEvent.click(screen.getByLabelText('Add the current time to the footer'));
    expect(lastEmbed(onDoc)).toMatchObject({ timestamp: true });
  });

  it('edits field name, value and inline, each as one emitted document', () => {
    const { onDoc } = setup();
    fireEvent.change(screen.getByLabelText('Field 2 name'), { target: { value: 'Gamma' } });
    expect(lastEmbed(onDoc)).toMatchObject({
      fields: [
        { name: 'Alpha', value: 'one', inline: true },
        { name: 'Gamma', value: 'two', inline: false },
      ],
    });
    fireEvent.change(screen.getByLabelText('Field 1 value'), { target: { value: 'uno' } });
    expect(lastEmbed(onDoc)).toMatchObject({ fields: [{ value: 'uno' }, { value: 'two' }] });
    fireEvent.click(screen.getByLabelText('Field 2 inline'));
    expect(lastEmbed(onDoc)).toMatchObject({ fields: [{ inline: true }, { inline: true }] });
    expect(onDoc).toHaveBeenCalledTimes(3);
  });

  it('shows a character counter and marks it when over the limit', () => {
    setup();
    expect(screen.getByText('7 / 20')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'x'.repeat(25) } });
    expect(screen.getByText('25 / 20')).toHaveClass('embed-count-over');
  });

  it('counts code points, so an emoji title of 20 emoji is 20 and not over', () => {
    setup();
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: '🏆'.repeat(20) } });
    expect(screen.getByLabelText('Title')).toHaveValue('🏆'.repeat(20));
    const counter = screen.getByText('20 / 20');
    expect(counter).not.toHaveClass('embed-count-over');
  });

  it('counts the pago title "🏆 Ranking de treinos" as 20', () => {
    setup({ initial: { embed: { title: '🏆 Ranking de treinos' } } });
    expect(screen.getByText('20 / 20')).not.toHaveClass('embed-count-over');
  });

  it('sets no HTML maxLength on any embed text control', () => {
    setup();
    for (const label of ['Title', 'Title link', 'Description (markdown works)', 'Field 1 name']) {
      expect(screen.getByLabelText(label)).not.toHaveAttribute('maxlength');
    }
    expect(screen.getByLabelText('Field 1 value')).not.toHaveAttribute('maxlength');
    expect(screen.getByLabelText('Colour hex')).not.toHaveAttribute('maxlength');
  });

  it('sizes the description and field value textareas', () => {
    setup();
    expect(screen.getByLabelText('Description (markdown works)')).toHaveAttribute('rows', '6');
    expect(screen.getByLabelText('Field 1 value')).toHaveAttribute('rows', '3');
  });

  it('warns under a URL the bot leaves out, and not under a usable one', () => {
    setup();
    const link = screen.getByLabelText('Title link');
    fireEvent.change(link, { target: { value: 'https://[' } });
    expect(screen.getByRole('status')).toHaveTextContent(URL_WARNING);
    expect(screen.getByRole('status')).toHaveClass('field-error');
    expect(link).toHaveAttribute('aria-invalid', 'true');
    expect(link).toHaveAccessibleDescription(`9 / 2048 ${URL_WARNING}`);

    fireEvent.change(link, { target: { value: 'https://example.com/ok' } });
    expect(screen.queryByRole('status')).toBeNull();
    expect(link).not.toHaveAttribute('aria-invalid');

    fireEvent.change(link, { target: { value: '' } });
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('warns for every URL control with a non-http value', () => {
    setup();
    for (const label of [
      'Title link',
      'Author link',
      'Author icon URL',
      'Thumbnail URL',
      'Image URL',
      'Footer icon URL',
    ]) {
      const input = screen.getByLabelText(label);
      fireEvent.change(input, { target: { value: 'ftp://x' } });
      const field = input.closest('.field');
      expect(field, label).not.toBeNull();
      expect(within(field as HTMLElement).getByRole('status'), label).toHaveTextContent(
        'Not a valid http(s) URL; the bot leaves it out.',
      );
    }
  });

  it('shows an error on a group under the group, not in the summary', () => {
    setup({ errors: [{ path: '/embed/footer', message: 'Footer is wrong' }] });
    expect(screen.getByRole('alert')).toHaveTextContent('Footer is wrong');
    expect(screen.getAllByRole('alert')).toHaveLength(1);
  });

  it('shows a server error under its own control and not in the summary', () => {
    setup({ errors: [{ path: '/embed/fields/0/value', message: 'Too long for Discord' }] });
    const value = screen.getByLabelText('Field 1 value');
    expect(value).toHaveAccessibleDescription(/Too long for Discord/);
    expect(value).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(screen.getByRole('alert')).toHaveTextContent('Too long for Discord');
  });
});

describe('EmbedField fields list', () => {
  it('disables Add field at maxItems', () => {
    setup();
    expect(screen.getByRole('button', { name: 'Add field' })).toBeDisabled();
  });

  it('appends a new item with the declared item keys', () => {
    const { onDoc } = setup({ initial: { embed: { ...BASE_EMBED, fields: [] } } });
    fireEvent.click(screen.getByRole('button', { name: 'Add field' }));
    expect(lastEmbed(onDoc)).toMatchObject({
      fields: [{ name: '', value: '', inline: false }],
    });
  });

  it('moves items up and down and removes them', () => {
    const { onDoc } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Move field 2 up' }));
    expect(lastEmbed(onDoc)).toMatchObject({
      fields: [{ name: 'Beta' }, { name: 'Alpha' }],
    });
    fireEvent.click(screen.getByRole('button', { name: 'Move field 1 down' }));
    expect(lastEmbed(onDoc)).toMatchObject({
      fields: [{ name: 'Alpha' }, { name: 'Beta' }],
    });
    fireEvent.click(screen.getByRole('button', { name: 'Remove field 1' }));
    expect(lastEmbed(onDoc)).toMatchObject({ fields: [{ name: 'Beta' }] });
  });

  it('disables Up on the first item and Down on the last', () => {
    setup();
    expect(screen.getByRole('button', { name: 'Move field 1 up' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Move field 2 down' })).toBeDisabled();
  });
});

describe('EmbedField colour', () => {
  it('writes only valid hex and hints until the draft is valid', () => {
    const { onDoc } = setup();
    const hex = screen.getByLabelText('Colour hex');
    fireEvent.change(hex, { target: { value: 'red' } });
    expect(onDoc).not.toHaveBeenCalled();
    expect(screen.getByText('Use #rrggbb')).toBeInTheDocument();
    fireEvent.change(hex, { target: { value: '#ABCDEF' } });
    expect(onDoc).toHaveBeenCalledTimes(1);
    expect(lastEmbed(onDoc)).toMatchObject({ color: '#ABCDEF' });
    expect(screen.queryByText('Use #rrggbb')).toBeNull();
  });

  it('follows the stored colour when it changes from outside', () => {
    const doc = (color: string): Doc => ({ embed: { ...BASE_EMBED, color } });
    const onChange = vi.fn<(next: Doc) => void>();
    const { rerender } = render(
      <SchemaForm schema={SCHEMA} mode="global" value={doc('#2ecc71')} onChange={onChange} />,
    );
    expect(screen.getByLabelText('Colour hex')).toHaveValue('#2ecc71');
    rerender(
      <SchemaForm schema={SCHEMA} mode="global" value={doc('#ff0000')} onChange={onChange} />,
    );
    expect(screen.getByLabelText('Colour hex')).toHaveValue('#ff0000');
  });
});

describe('EmbedField guild mode', () => {
  it('disables every control when the embed is inherited, but Copy JSON still works', () => {
    const writeText = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    setup({ mode: 'guild', initial: {}, inherited: { embed: BASE_EMBED } });
    expect(screen.getByLabelText('Title')).toBeDisabled();
    expect(screen.getByLabelText('Colour')).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Add field' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Import JSON' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Copy JSON' })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Copy JSON' }));
    expect(writeText).toHaveBeenCalledTimes(1);
  });

  it('shows the inherited message in the preview when the message is not overridden', () => {
    setup({
      mode: 'guild',
      initial: { embed: BASE_EMBED },
      inherited: { note: 'Inherited for {name}' },
    });
    expect(within(region()).getByText('Inherited for Ada')).toBeInTheDocument();
  });
});

describe('EmbedField Discord JSON', () => {
  it('shows the Discord JSON with placeholders left unfilled', () => {
    setup({ initial: { embed: { ...BASE_EMBED, description: 'Hi {name}' } } });
    const json = screen.getByLabelText('Discord JSON');
    expect(json).toHaveAttribute('readonly');
    const text = (json as HTMLTextAreaElement).value;
    expect(text).toContain('"description": "Hi {name}"');
    expect(text).toContain('"color": 3066993');
  });

  it('copies the JSON through the clipboard and shows Copied for two seconds', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    const writeText = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    setup();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Copy JSON' }));
      await Promise.resolve();
    });
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining('"title": "Ranking"'));
    expect(screen.getByRole('button', { name: 'Copied' })).toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(screen.getByRole('button', { name: 'Copy JSON' })).toBeInTheDocument();
  });

  it('selects the JSON when the clipboard is missing', () => {
    const select = vi
      .spyOn(HTMLTextAreaElement.prototype, 'select')
      .mockImplementation(() => undefined);
    setup();
    fireEvent.click(screen.getByRole('button', { name: 'Copy JSON' }));
    expect(select).toHaveBeenCalledTimes(1);
  });

  it('imports Discord JSON once, and says what was not imported', () => {
    const { onDoc } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Import JSON' }));
    fireEvent.change(screen.getByLabelText('Paste Discord JSON'), {
      target: {
        value: JSON.stringify({
          content: 'hi',
          embeds: [
            {
              title: 'Imported',
              color: 16711680,
              fields: [{ name: 'N', value: 'V', inline: true }],
              video: { url: 'https://v.test' },
            },
          ],
        }),
      },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    expect(onDoc).toHaveBeenCalledTimes(1);
    expect(lastEmbed(onDoc)).toMatchObject({
      color: '#ff0000',
      title: 'Imported',
      fields: [{ name: 'N', value: 'V', inline: true }],
    });
    expect(screen.getByRole('status')).toHaveTextContent('Not imported: content, video');
  });

  it('reports invalid JSON and changes nothing', () => {
    const { onDoc } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Import JSON' }));
    fireEvent.change(screen.getByLabelText('Paste Discord JSON'), { target: { value: '{nope' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    expect(screen.getByRole('alert')).toHaveTextContent('That is not Discord embed JSON.');
    expect(onDoc).not.toHaveBeenCalled();
  });
});

describe('EmbedPreview', () => {
  it('renders the Discord header with the bot name and the current time', () => {
    setup();
    const preview = region();
    expect(
      within(preview).getByRole('heading', { name: 'Preview in Discord' }),
    ).toBeInTheDocument();
    expect(within(preview).getByText('Bot')).toBeInTheDocument();
    expect(within(preview).getByText('APP')).toBeInTheDocument();
    expect(within(preview).getByText('Today at 09:41')).toBeInTheDocument();
  });

  it('fills placeholders from previewValues and renders markdown', () => {
    setup({
      initial: {
        embed: { ...BASE_EMBED, title: 'Hi {name}', description: 'It is **strong** for {name}' },
      },
    });
    const preview = region();
    expect(within(preview).getByText('Hi Ada')).toBeInTheDocument();
    expect(within(preview).getByText('strong', { selector: 'strong' })).toBeInTheDocument();
    expect(preview.querySelector('.discord')).not.toHaveTextContent('{name}');
  });

  it('lays inline fields out three to a row and non-inline fields on their own row', () => {
    const field = (name: string, inline: boolean): Record<string, unknown> => ({
      name,
      value: 'v',
      inline,
    });
    setup({
      initial: {
        embed: {
          fields: [
            field('A', true),
            field('B', true),
            field('C', true),
            field('D', true),
            field('E', false),
          ],
        },
      },
    });
    const rows = within(region()).getAllByRole('group', { name: /Fields row/ });
    expect(
      rows.map((row) =>
        within(row)
          .getAllByText(/^[A-E]$/)
          .map((name) => name.textContent),
      ),
    ).toEqual([['A', 'B', 'C'], ['D'], ['E']]);
  });

  it('counts the characters across the embed and warns over 6000', () => {
    setup({ initial: { embed: { title: 'Hi', description: 'x'.repeat(5000) } } });
    expect(
      within(region()).getByText('5002 / 6000 characters across the embed'),
    ).toBeInTheDocument();
    expect(within(region()).queryByText('Discord rejects embeds over 6000 characters.')).toBeNull();
  });

  it('warns when the embed is over 6000 characters', () => {
    setup({ initial: { embed: { description: 'x'.repeat(6001) } } });
    expect(
      within(region()).getByText('6001 / 6000 characters across the embed'),
    ).toBeInTheDocument();
    expect(
      within(region()).getByText('Discord rejects embeds over 6000 characters.'),
    ).toBeInTheDocument();
  });

  it('says the embed is empty when nothing is set', () => {
    setup({ initial: { embed: { color: '#2ecc71' } } });
    expect(within(region()).getByText('The embed is empty')).toBeInTheDocument();
  });

  it('shows no author line when there is no author name, even with an icon or link', () => {
    setup({
      initial: {
        embed: { author: { name: '', url: 'https://a.test', iconUrl: 'https://i.test/a.png' } },
      },
    });
    const preview = region();
    expect(preview.querySelector('.embed-author')).toBeNull();
    expect(within(preview).queryByRole('link')).toBeNull();
    expect(within(preview).getByText('The embed is empty')).toBeInTheDocument();
  });

  it('shows the author name, linked when there is a link', () => {
    setup({
      initial: { embed: { author: { name: 'Ada', url: 'https://a.test', iconUrl: '' } } },
    });
    expect(within(region()).getByRole('link', { name: 'Ada' })).toHaveAttribute(
      'href',
      'https://a.test',
    );
  });

  it('shows no footer icon when the footer text is empty', () => {
    setup({
      initial: { embed: { footer: { text: '', iconUrl: 'https://f.test/f.png' } } },
    });
    expect(region().querySelector('.embed-footer')).toBeNull();
    expect(within(region()).getByText('The embed is empty')).toBeInTheDocument();
  });

  it('shows only the time in the footer when there is no footer text', () => {
    setup({
      initial: { embed: { footer: { text: '', iconUrl: '' }, timestamp: true } },
    });
    const footer = region().querySelector('.embed-footer');
    expect(footer).not.toBeNull();
    expect(footer?.textContent).toBe('Today at 09:41');
    expect(footer?.querySelector('time')?.textContent).toBe('Today at 09:41');
  });

  it('shows the time in the footer when the timestamp is on', () => {
    const { onDoc } = setup({ initial: { embed: { footer: { text: 'F' } } } });
    expect(within(region()).queryByText(/Today at 09:41/, { selector: 'time' })).toBeNull();
    fireEvent.click(screen.getByLabelText('Add the current time to the footer'));
    expect(lastEmbed(onDoc)).toMatchObject({ timestamp: true });
    expect(within(region()).getByText(/Today at 09:41/, { selector: 'time' })).toBeInTheDocument();
  });

  it('hides an image that fails to load', () => {
    setup({ initial: { embed: { imageUrl: 'https://m.test/m.png' } } });
    const image = within(region()).getByRole('img', { name: 'Embed image' });
    fireEvent.error(image);
    expect(within(region()).queryByRole('img', { name: 'Embed image' })).toBeNull();
  });

  it('notes the sample values under the preview, in the order they are declared', () => {
    setup();
    expect(region()).toHaveTextContent(
      "Placeholders are filled with sample values: {name}. Where each one works is in the field's help.",
    );
  });

  it('leaves the placeholder note out when there are no sample values', () => {
    const schema: ConfigSchema = {
      type: 'object',
      properties: {
        embed: {
          type: 'object',
          additionalProperties: false,
          'x-ui': { widget: 'embed' },
          properties: { title: { type: 'string', maxLength: 20 } },
        },
      },
    };
    setup({ schema, initial: { embed: { title: 'Hi' } } });
    expect(within(region()).queryByText(/Placeholders are filled/)).toBeNull();
  });

  it('does not make a link out of a non-http URL', () => {
    setup({ initial: { embed: { title: 'Bad', url: 'javascript:alert(1)' } } });
    expect(within(region()).getByText('Bad')).toBeInTheDocument();
    expect(within(region()).queryByRole('link')).toBeNull();
  });
});

describe('EmbedPreview message above the embed', () => {
  it('shows the message for the selected property and follows live edits', () => {
    setup({ initial: { embed: BASE_EMBED, note: 'First {name}' } });
    const select = screen.getByLabelText('Message above the embed');
    expect(select).toHaveValue('note');
    expect(within(region()).getByText('First Ada')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Note'), { target: { value: 'Second {name}' } });
    expect(within(region()).getByText('Second Ada')).toBeInTheDocument();
    fireEvent.change(select, { target: { value: '' } });
    expect(within(region()).queryByText(/Second Ada/)).toBeNull();
  });
});

describe('EmbedField with the pago manifest', () => {
  const pago = JSON.parse(readFileSync(pagoManifest, 'utf8')) as { configSchema: ConfigSchema };

  it('shows the manifest default description when nothing is stored', () => {
    setup({ schema: pago.configSchema, initial: {} });
    expect(region().querySelector('.discord')).toHaveTextContent('Pagou o treino!');
  });

  it('renders the /pago embed with its default text in the preview', () => {
    const initial = { pagoEmbed: pago.configSchema.properties?.['pagoEmbed']?.default };
    setup({ schema: pago.configSchema, initial });
    expect(region().querySelector('.discord')).toHaveTextContent('Pagou o treino!');
  });

  it('edits the /pago description and shows the text as written, with the counter', () => {
    const { onDoc } = setup({ schema: pago.configSchema, initial: {} });
    expect(screen.getByText(/characters across the embed/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Description (markdown works)'), {
      target: { value: 'Pagou, {user}!' },
    });
    // pagoEmbed declares no sample values: braces are not placeholders and stay as written.
    expect(region().querySelector('.discord')).toHaveTextContent('Pagou, {user}!');
    expect(onDoc.mock.lastCall?.[0]).toMatchObject({
      pagoEmbed: { description: 'Pagou, {user}!' },
    });
  });

  it('shows no message selector and no placeholder samples for pagoEmbed', () => {
    setup({ schema: pago.configSchema, initial: {} });
    expect(screen.queryByLabelText('Message above the embed')).toBeNull();
    expect(region()).not.toHaveTextContent('Placeholders are filled with sample values');
  });
});

describe('EmbedField layout', () => {
  it('puts the preview in its own column', () => {
    const { container } = setup();
    const column = container.querySelector('.embed-builder > .embed-preview-column');
    expect(column).not.toBeNull();
    expect(column).toContainElement(region());
  });

  it('keeps the preview sticky on wide screens and first on narrow ones', () => {
    const css = readFileSync(stylesheet, 'utf8');
    expect(css).toMatch(
      /@media \(min-width: 900px\) \{\s*\.embed-preview-column \{\s*position: sticky;\s*top: 1rem;/,
    );
    expect(css).toMatch(
      /@media \(max-width: 899px\) \{[\s\S]*?\.embed-preview-column \{\s*order: -1;/,
    );
    expect(css).toMatch(/\.embed-builder \{[^}]*align-items: start;/);
  });
});

describe('EmbedPreview conditional samples (D-45)', () => {
  const FLAGGED: ConfigSchema = {
    type: 'object',
    properties: {
      flag: { type: 'boolean', 'x-scope': 'guild', default: true },
      label: { type: 'string', 'x-scope': 'guild', default: 'Pts' },
      embed: {
        type: 'object',
        additionalProperties: false,
        'x-scope': 'guild',
        'x-ui': {
          widget: 'embed',
          previewValues: {
            ranking: {
              when: 'flag',
              true: 'ON {label} {ghost}',
              false: 'OFF {label} {flag}',
            },
          },
        },
        properties: {
          color: { type: 'string', pattern: '^#[0-9a-fA-F]{6}$' },
          title: { type: 'string', maxLength: 20 },
          url: { type: 'string', maxLength: 2048, pattern: '^(https?://\\S+)?$' },
          description: { type: 'string', maxLength: 6000 },
          author: {
            type: 'object',
            additionalProperties: false,
            properties: {
              name: { type: 'string', maxLength: 256 },
              url: { type: 'string', maxLength: 2048 },
              iconUrl: { type: 'string', maxLength: 2048 },
            },
          },
          thumbnailUrl: { type: 'string', maxLength: 2048 },
          imageUrl: { type: 'string', maxLength: 2048 },
          fields: {
            type: 'array',
            maxItems: 2,
            items: {
              type: 'object',
              additionalProperties: false,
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
            properties: {
              text: { type: 'string', maxLength: 50 },
              iconUrl: { type: 'string', maxLength: 2048 },
            },
          },
          timestamp: { type: 'boolean' },
        },
      },
    },
  };
  const flagged = (): Element | null => region().querySelector('.discord');

  it('takes the true or false sample by the boolean, and toggling the field changes the preview', () => {
    setup({
      schema: FLAGGED,
      initial: {
        flag: true,
        embed: {
          ...BASE_EMBED,
          fields: [],
          footer: { text: '', iconUrl: '' },
          title: '',
          description: '{ranking}',
        },
      },
    });
    expect(flagged()).toHaveTextContent('ON Pts {ghost}');
    fireEvent.click(screen.getByRole('checkbox', { name: /flag/i }));
    expect(flagged()).toHaveTextContent('OFF Pts');
    expect(flagged()).not.toHaveTextContent('ON Pts');
  });

  it('fills {field} from the current value of the edited field, and leaves unknown braces and booleans', () => {
    setup({
      schema: FLAGGED,
      initial: {
        flag: false,
        embed: {
          ...BASE_EMBED,
          fields: [],
          footer: { text: '', iconUrl: '' },
          title: '',
          description: '{ranking}',
        },
      },
    });
    expect(flagged()).toHaveTextContent('OFF Pts {flag}');
    fireEvent.change(screen.getByLabelText('Label'), { target: { value: 'Pontos' } });
    expect(flagged()).toHaveTextContent('OFF Pontos {flag}');
    expect(flagged()).not.toHaveTextContent('{label}');
  });

  it('counts the filled text, not the placeholders', () => {
    setup({
      schema: FLAGGED,
      initial: {
        flag: false,
        embed: {
          ...BASE_EMBED,
          fields: [],
          footer: { text: '', iconUrl: '' },
          title: '',
          description: '{ranking}',
        },
      },
    });
    // "OFF Pts {flag}" is 14 characters once filled.
    expect(region()).toHaveTextContent('14 / 6000 characters');
  });
});

describe('EmbedField image upload (D-48)', () => {
  const STORED_URL = `http://localhost:8080/media/${'b'.repeat(64)}.png`;

  /** Stubs fetch with one response, or with a promise the test resolves itself. */
  function stubUpload(
    response: Response | Promise<Response>,
  ): ReturnType<typeof vi.fn<(input: string, init?: RequestInit) => Promise<Response>>> {
    const fetchMock = vi.fn<(input: string, init?: RequestInit) => Promise<Response>>(() =>
      Promise.resolve(response),
    );
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
  }

  function created(): Response {
    return new Response(
      JSON.stringify({ id: 'b'.repeat(64), url: STORED_URL, contentType: 'image/png', size: 4 }),
      { status: 201, headers: { 'content-type': 'application/json' } },
    );
  }

  function png(size = 4): File {
    return new File([new Uint8Array(size)], 'logo.png', { type: 'image/png' });
  }

  function choose(label: string, file: File): void {
    fireEvent.change(screen.getByLabelText(`Image file for ${label}`), {
      target: { files: [file] },
    });
  }

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('offers upload on the four image fields only, not on the two links', () => {
    setup();
    for (const label of ['Author icon URL', 'Thumbnail URL', 'Image URL', 'Footer icon URL']) {
      const button = screen.getByRole('button', { name: `Upload image for ${label}` });
      expect(button).toHaveTextContent(`Upload image for ${label}`);
      expect(button).toBeEnabled();
      const picker = screen.getByLabelText(`Image file for ${label}`);
      expect(picker).toHaveAttribute('type', 'file');
      expect(picker).toHaveAttribute('accept', IMAGE_ACCEPT);
    }
    expect(IMAGE_ACCEPT).toBe('image/png,image/jpeg,image/gif,image/webp');
    expect(screen.queryByRole('button', { name: 'Upload image for Title link' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Upload image for Author link' })).toBeNull();
    expect(screen.getAllByRole('button', { name: /^Upload image/ })).toHaveLength(4);
  });

  it('opens the file picker from the button', () => {
    setup();
    const picker = screen.getByLabelText('Image file for Thumbnail URL');
    const click = vi.spyOn(picker, 'click');
    fireEvent.click(screen.getByRole('button', { name: 'Upload image for Thumbnail URL' }));
    expect(click).toHaveBeenCalledTimes(1);
  });

  it('uploads the file and writes the returned URL as an ordinary edit', async () => {
    const fetchMock = stubUpload(created());
    const { onDoc } = setup();
    const file = png();
    choose('Thumbnail URL', file);

    await screen.findByDisplayValue(STORED_URL);
    expect(fetchMock).toHaveBeenCalledWith('/api/v1/media', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'image/png' },
      body: file,
    });
    expect(onDoc).toHaveBeenCalledTimes(1);
    expect(lastEmbed(onDoc)).toMatchObject({ thumbnailUrl: STORED_URL, title: 'Ranking' });
    expect(screen.getByLabelText('Thumbnail URL')).toHaveValue(STORED_URL);
    expect(within(region()).getByRole('img', { name: 'Thumbnail' })).toHaveAttribute(
      'src',
      STORED_URL,
    );
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('writes into the nested author and footer icons', async () => {
    stubUpload(created());
    const { onDoc } = setup();
    choose('Footer icon URL', png());
    await screen.findByDisplayValue(STORED_URL);
    expect(lastEmbed(onDoc)).toMatchObject({
      footer: { text: 'Footer text', iconUrl: STORED_URL },
    });

    stubUpload(created());
    choose('Author icon URL', png());
    await vi.waitFor(() => {
      expect(screen.getByLabelText('Author icon URL')).toHaveValue(STORED_URL);
    });
    expect(lastEmbed(onDoc)).toMatchObject({
      author: { iconUrl: STORED_URL },
      footer: { iconUrl: STORED_URL },
    });
  });

  it('disables the button and says Uploading… until the server answers', async () => {
    let answer: (response: Response) => void = () => undefined;
    stubUpload(
      new Promise<Response>((resolve) => {
        answer = resolve;
      }),
    );
    setup();
    choose('Image URL', png());

    const button = screen.getByRole('button', { name: 'Upload image for Image URL' });
    expect(button).toBeDisabled();
    expect(screen.getByText('Uploading…')).toHaveAttribute('role', 'status');

    await act(async () => {
      answer(created());
      await Promise.resolve();
    });
    await vi.waitFor(() => {
      expect(button).toBeEnabled();
    });
    expect(screen.queryByText('Uploading…')).toBeNull();
    expect(screen.getByLabelText('Image URL')).toHaveValue(STORED_URL);
  });

  it('keeps edits made while the upload runs', async () => {
    let answer: (response: Response) => void = () => undefined;
    stubUpload(
      new Promise<Response>((resolve) => {
        answer = resolve;
      }),
    );
    const { onDoc } = setup();
    choose('Image URL', png());
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Typed meanwhile' } });

    await act(async () => {
      answer(created());
      await Promise.resolve();
    });
    await screen.findByDisplayValue(STORED_URL);
    expect(lastEmbed(onDoc)).toMatchObject({ title: 'Typed meanwhile', imageUrl: STORED_URL });
  });

  it('refuses a file over 5 MiB without sending it', () => {
    const fetchMock = stubUpload(created());
    const { onDoc } = setup();
    choose('Image URL', png(5_242_881));

    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent(IMAGE_TOO_LARGE);
    expect(alert).toHaveClass('field-error');
    expect(
      screen.getByRole('button', { name: 'Upload image for Image URL' }),
    ).toHaveAccessibleDescription(IMAGE_TOO_LARGE);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(onDoc).not.toHaveBeenCalled();
  });

  it('accepts a file of exactly 5 MiB', async () => {
    const fetchMock = stubUpload(created());
    setup();
    choose('Image URL', png(5_242_880));
    await screen.findByDisplayValue(STORED_URL);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('refuses a file that is not PNG, JPEG, GIF or WebP without sending it', () => {
    const fetchMock = stubUpload(created());
    const { onDoc } = setup();
    choose('Thumbnail URL', new File(['<svg/>'], 'logo.svg', { type: 'image/svg+xml' }));

    expect(screen.getByRole('alert')).toHaveTextContent(IMAGE_WRONG_TYPE);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(onDoc).not.toHaveBeenCalled();
  });

  it('shows the server message when the upload is refused, and leaves the field alone', async () => {
    stubUpload(
      new Response(JSON.stringify({ error: 'not a PNG, JPEG, GIF or WebP image' }), {
        status: 415,
        headers: { 'content-type': 'application/json' },
      }),
    );
    const { onDoc } = setup();
    choose('Thumbnail URL', png());

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'not a PNG, JPEG, GIF or WebP image',
    );
    expect(onDoc).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Thumbnail URL')).toHaveValue('');
    expect(screen.getByRole('button', { name: 'Upload image for Thumbnail URL' })).toBeEnabled();
  });

  it('clears the error on the next choice and lets the same file be chosen again', async () => {
    stubUpload(created());
    setup();
    const picker = screen.getByLabelText<HTMLInputElement>('Image file for Image URL');
    // jsdom's value getter ignores files set by fireEvent, so watch the setter instead.
    const reset = vi.spyOn(picker, 'value', 'set');
    choose('Image URL', png(5_242_881));
    expect(screen.getByRole('alert')).toHaveTextContent(IMAGE_TOO_LARGE);
    expect(reset).toHaveBeenCalledWith('');

    choose('Image URL', png());
    expect(screen.queryByRole('alert')).toBeNull();
    await screen.findByDisplayValue(STORED_URL);
  });

  it('shows the generic error for a failure the server did not explain', async () => {
    stubUpload(new Response('', { status: 502 }));
    const { onDoc } = setup();
    choose('Image URL', png());
    expect(await screen.findByRole('alert')).toHaveTextContent(IMAGE_UPLOAD_FAILED);
    expect(onDoc).not.toHaveBeenCalled();
  });

  it('drops the uploaded URL when the control was disabled meanwhile', async () => {
    let answer: (response: Response) => void = () => undefined;
    const fetchMock = stubUpload(
      new Promise<Response>((resolve) => {
        answer = resolve;
      }),
    );
    const onDoc = vi.fn<(doc: Doc) => void>();
    const props = {
      schema: SCHEMA,
      mode: 'global' as const,
      initial: { embed: BASE_EMBED },
      onDoc,
    };
    const { rerender } = render(<Harness {...props} />);
    choose('Image URL', png());
    rerender(<Harness {...props} disabled />);

    await act(async () => {
      answer(created());
      await Promise.resolve();
    });
    await vi.waitFor(() => {
      expect(screen.queryByText('Uploading…')).toBeNull();
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(onDoc).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Image URL')).toHaveValue('');
  });

  it('drops the uploaded URL when the control unmounted meanwhile', async () => {
    let answer: (response: Response) => void = () => undefined;
    const fetchMock = stubUpload(
      new Promise<Response>((resolve) => {
        answer = resolve;
      }),
    );
    const { onDoc } = setup();
    choose('Image URL', png());
    cleanup();

    await act(async () => {
      answer(created());
      await Promise.resolve();
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(onDoc).not.toHaveBeenCalled();
  });

  it('disables upload with the rest of the embed in guild mode when not overridden', () => {
    setup({ mode: 'guild', initial: {}, inherited: { embed: BASE_EMBED } });
    for (const label of ['Author icon URL', 'Thumbnail URL', 'Image URL', 'Footer icon URL']) {
      expect(screen.getByRole('button', { name: `Upload image for ${label}` })).toBeDisabled();
      expect(screen.getByLabelText(`Image file for ${label}`)).toBeDisabled();
    }
  });
});

describe('Discord formatting reference', () => {
  const SYNTAX = [
    '<@USER_ID>',
    '<@&ROLE_ID>',
    '<#CHANNEL_ID>',
    '<t:UNIX>',
    '<t:UNIX:STYLE>',
    't T d D f F s S R',
    '<:NAME:ID>',
    '<a:NAME:ID>',
  ];

  it('is closed by default and lists every syntax of the spec table, and nothing else', () => {
    const { container } = setup();
    const details = container.querySelector('details.formatting-ref');
    expect(details).not.toBeNull();
    expect(details).not.toHaveAttribute('open');
    expect(details?.querySelector('summary')).toHaveTextContent('Discord formatting');
    const codes = Array.from(details?.querySelectorAll('code') ?? [], (code) => code.textContent);
    expect(codes).toEqual(SYNTAX);
    expect(details?.querySelectorAll('dt')).toHaveLength(6);
    expect(details).toHaveTextContent(
      'These render in the description and in field values. Elsewhere Discord shows the raw text. Mentions in an embed never notify anyone. Copy IDs with Developer Mode (right-click, Copy ID).',
    );
  });
});

describe('Discord formatting in the preview', () => {
  const body = (): Element | null => region().querySelector('.embed-description');

  it('shows each listed syntax in the description the way Discord does', () => {
    setup();
    const description = screen.getByLabelText('Description (markdown works)');
    const type = (value: string): void => {
      fireEvent.change(description, { target: { value } });
    };

    type('<@1>');
    expect(body()?.querySelector('.md-mention')).toHaveTextContent('@user');
    type('<@&2>');
    expect(body()?.querySelector('.md-mention')).toHaveTextContent('@role');
    type('<#3>');
    expect(body()?.querySelector('.md-mention')).toHaveTextContent('#channel');

    for (const style of ['t', 'T', 'd', 'D', 'f', 'F', 's', 'S', 'R']) {
      type(`<t:1700000000:${style}>`);
      expect(body()?.querySelector('time'), style).not.toBeNull();
    }
    type('<t:1700000000>');
    expect(body()?.querySelector('time')).not.toBeNull();

    type('<:wave:123456>');
    expect(body()?.querySelector('img.md-emoji')).toHaveAttribute(
      'src',
      'https://cdn.discordapp.com/emojis/123456.png',
    );
    type('<a:spin:987654>');
    expect(body()?.querySelector('img.md-emoji')).toHaveAttribute(
      'src',
      'https://cdn.discordapp.com/emojis/987654.gif',
    );
  });

  it('keeps the same syntax raw in the title, the field names and the footer', () => {
    const raw = '<@1> <@&2> <#3> <t:1700000000:R> [a](https://x.y) <:e:4>';
    setup({
      initial: {
        embed: {
          ...BASE_EMBED,
          title: `**${raw}**`,
          author: { name: raw, url: '', iconUrl: '' },
          fields: [{ name: raw, value: 'v', inline: false }],
          footer: { text: raw, iconUrl: '' },
        },
      },
    });
    const preview = region();
    const title = preview.querySelector('.embed-title');
    expect(title?.querySelector('strong')?.textContent).toBe(raw);
    expect(title?.querySelector('.md-mention, .md-time, a, img')).toBeNull();
    const name = preview.querySelector('.embed-field-name');
    expect(name?.textContent).toBe(raw);
    expect(name?.querySelector('.md-mention, .md-time, a, img')).toBeNull();
    const footer = preview.querySelector('.embed-footer span');
    expect(footer?.textContent).toBe(raw);
    expect(footer?.querySelector('*')).toBeNull();
    const author = preview.querySelector('.embed-author-name');
    expect(author?.textContent).toBe(raw);
    expect(author?.querySelector('*')).toBeNull();
  });
});
