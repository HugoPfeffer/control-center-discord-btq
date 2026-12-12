import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type * as React from 'react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { SchemaForm } from './SchemaForm';
import { defaultFor } from './model';
import { UnsupportedSchemaError } from './UnsupportedSchemaError';
import type { ConfigSchema, FieldError, SchemaFormProps } from './types';

const fixturePath = join(
  dirname(fileURLToPath(import.meta.url)),
  'fixtures',
  'cs2-tracker.schema.json',
);
const cs2 = JSON.parse(readFileSync(fixturePath, 'utf8')) as ConfigSchema;

type FormProps = Omit<SchemaFormProps, 'value' | 'onChange'>;
type Doc = Record<string, unknown>;

interface HarnessProps {
  form: FormProps;
  initial: Doc;
  onDocument: (doc: Doc) => void;
}

/** Feeds onChange back into value, like the page does. */
function Harness(props: HarnessProps): React.JSX.Element {
  const { form, initial, onDocument } = props;
  const [doc, setDoc] = useState<Doc>(initial);
  return (
    <SchemaForm
      {...form}
      value={doc}
      onChange={(next) => {
        setDoc(next);
        onDocument(next);
      }}
    />
  );
}

function renderForm(form: FormProps, initial: Doc = {}) {
  const docs: Doc[] = [];
  const result = render(
    <Harness
      form={form}
      initial={initial}
      onDocument={(doc) => {
        docs.push(doc);
      }}
    />,
  );
  const latest = (): Doc => {
    const doc = docs.at(-1);
    if (doc === undefined) {
      throw new Error('no document was emitted');
    }
    return doc;
  };
  return { ...result, latest, documents: docs };
}

function defaultsOf(schema: ConfigSchema, onlyGuild = false): Doc {
  const out: Doc = {};
  for (const [name, prop] of Object.entries(schema.properties ?? {})) {
    if (!onlyGuild || prop['x-scope'] === 'guild') {
      out[name] = defaultFor(prop);
    }
  }
  return out;
}

function at<T>(items: readonly T[], index: number): T {
  const item = items[index];
  if (item === undefined) {
    throw new Error(`no item at ${String(index)}`);
  }
  return item;
}

const GUILD_KEYS = ['timezone', 'announceChannelId', 'reminderMinutes', 'notes'];

/** Opens a top-level group by its title, unless it is open already. Other groups start closed. */
async function expandGroup(user: ReturnType<typeof userEvent.setup>, title: string): Promise<void> {
  const toggle = screen.getByRole('button', { name: new RegExp(`^${title}\\b`) });
  if (toggle.getAttribute('aria-expanded') === 'false') {
    await user.click(toggle);
  }
}

describe('SchemaForm, global mode on the CS2 fixture', () => {
  it('renders labels, help text and the restart badge', () => {
    renderForm({ schema: cs2, mode: 'global' }, defaultsOf(cs2));
    expect(screen.getByLabelText('Timezone')).toHaveValue('UTC');
    expect(
      screen.getByText('IANA zone used for day boundaries in the training tracker.'),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Embed color')).toHaveAttribute('type', 'color');
    expect(screen.getByLabelText('Notes').tagName).toBe('TEXTAREA');
    expect(screen.getByText('restart required')).toBeInTheDocument();
  });

  it('emits the whole document when a string field is typed into', async () => {
    const user = userEvent.setup();
    const { latest } = renderForm({ schema: cs2, mode: 'global' }, defaultsOf(cs2));
    const timezone = screen.getByLabelText('Timezone');
    await user.clear(timezone);
    await user.type(timezone, 'Asia/Tokyo');
    expect(latest()['timezone']).toBe('Asia/Tokyo');
    expect(latest()['mode']).toBe('quiet');
  });

  it('changes an enum select', async () => {
    const user = userEvent.setup();
    const { latest } = renderForm({ schema: cs2, mode: 'global' }, defaultsOf(cs2));
    await user.selectOptions(screen.getByLabelText('Mode'), 'loud');
    expect(latest()['mode']).toBe('loud');
  });

  it('toggles a boolean nested in an object', async () => {
    const user = userEvent.setup();
    const { latest } = renderForm({ schema: cs2, mode: 'global' }, defaultsOf(cs2));
    await user.click(screen.getByLabelText('Strict'));
    expect(latest()['limits']).toEqual({ maxPerDay: 5, strict: true });
  });

  it('edits numbers, top-level and nested', () => {
    const { latest } = renderForm({ schema: cs2, mode: 'global' }, defaultsOf(cs2));
    fireEvent.change(screen.getByLabelText('Max per day'), { target: { value: '9' } });
    expect(latest()['limits']).toEqual({ maxPerDay: 9, strict: false });
    fireEvent.change(screen.getByLabelText('Reminder minutes'), { target: { value: '45' } });
    expect(latest()['reminderMinutes']).toBe(45);
  });

  it('adds, edits, moves and removes map pool items', async () => {
    const user = userEvent.setup();
    const { latest } = renderForm({ schema: cs2, mode: 'global' }, defaultsOf(cs2));
    await expandGroup(user, 'Maps');

    await user.click(screen.getByRole('button', { name: 'Add Map pool item' }));
    expect(latest()['mapPool']).toEqual([
      { slug: 'mirage', name: 'Mirage', thumbUrl: 'https://example.com/mirage.png' },
      { slug: '', name: '', thumbUrl: '' },
    ]);

    await user.type(at(screen.getAllByLabelText('Slug'), 1), 'nova');
    expect(latest()['mapPool']).toEqual([
      { slug: 'mirage', name: 'Mirage', thumbUrl: 'https://example.com/mirage.png' },
      { slug: 'nova', name: '', thumbUrl: '' },
    ]);

    await user.click(screen.getByRole('button', { name: 'Up item 2' }));
    expect(latest()['mapPool']).toMatchObject([{ slug: 'nova' }, { slug: 'mirage' }]);

    await user.click(screen.getByRole('button', { name: 'Remove item 2' }));
    expect(latest()['mapPool']).toMatchObject([{ slug: 'nova' }]);
  });

  it('disables Remove on the only item when minItems is 1', async () => {
    const user = userEvent.setup();
    renderForm({ schema: cs2, mode: 'global' }, defaultsOf(cs2));
    await expandGroup(user, 'Maps');
    expect(screen.getByRole('button', { name: 'Remove item 1' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Add Map pool item' })).toBeEnabled();
  });

  it('round-trips a nullable field through the none checkbox', async () => {
    const user = userEvent.setup();
    const { latest } = renderForm({ schema: cs2, mode: 'global' }, defaultsOf(cs2));
    const none = screen.getByRole('checkbox', { name: 'Announce channel id: none' });
    expect(none).toBeChecked();
    expect(screen.getByLabelText('Announce channel id')).toBeDisabled();

    await user.click(none);
    expect(latest()['announceChannelId']).toBe('');
    expect(screen.getByLabelText('Announce channel id')).toBeEnabled();

    await user.click(screen.getByRole('checkbox', { name: 'Announce channel id: none' }));
    expect(latest()['announceChannelId']).toBeNull();
  });

  it('Reset to default restores the default and is disabled when already equal', async () => {
    const user = userEvent.setup();
    const { latest } = renderForm({ schema: cs2, mode: 'global' }, defaultsOf(cs2));
    const reset = screen.getByRole('button', { name: 'Reset Timezone to default' });
    expect(reset).toBeDisabled();
    expect(reset).toHaveTextContent('Reset to default');

    const timezone = screen.getByLabelText('Timezone');
    await user.clear(timezone);
    await user.type(timezone, 'Asia/Tokyo');
    expect(screen.getByRole('button', { name: 'Reset Timezone to default' })).toBeEnabled();

    await user.click(screen.getByRole('button', { name: 'Reset Timezone to default' }));
    expect(latest()['timezone']).toBe('UTC');
    expect(screen.getByLabelText('Timezone')).toHaveValue('UTC');
  });
});

describe('SchemaForm, guild mode', () => {
  it('renders only guild-scoped fields', () => {
    renderForm({ schema: cs2, mode: 'guild' }, {});
    expect(screen.getByLabelText('Timezone')).toBeInTheDocument();
    expect(screen.getByLabelText('Reminder minutes')).toBeInTheDocument();
    expect(screen.getByLabelText('Notes')).toBeInTheDocument();
    expect(screen.queryByLabelText('Mode')).toBeNull();
    expect(screen.queryByLabelText('Embed color')).toBeNull();
    expect(screen.queryByLabelText('Strict')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add Map pool item' })).toBeNull();
  });

  it('starts disabled and shows the inherited value', () => {
    renderForm({ schema: cs2, mode: 'guild', inherited: { timezone: 'Europe/Paris' } }, {});
    expect(screen.getByLabelText('Timezone')).toHaveValue('Europe/Paris');
    expect(screen.getByLabelText('Timezone')).toBeDisabled();
    expect(
      screen.getByRole('checkbox', { name: 'Override Timezone for this server' }),
    ).not.toBeChecked();
  });

  it('adds the key with the inherited value when overridden, and removes it when unchecked', async () => {
    const user = userEvent.setup();
    const { latest } = renderForm(
      { schema: cs2, mode: 'guild', inherited: { timezone: 'Europe/Paris' } },
      {},
    );
    await user.click(screen.getByRole('checkbox', { name: 'Override Timezone for this server' }));
    expect(latest()).toEqual({ timezone: 'Europe/Paris' });
    expect(screen.getByLabelText('Timezone')).toBeEnabled();

    await user.click(screen.getByRole('checkbox', { name: 'Override Timezone for this server' }));
    expect(Object.hasOwn(latest(), 'timezone')).toBe(false);
  });

  it('never emits global-scoped keys', async () => {
    const user = userEvent.setup();
    const { latest } = renderForm({ schema: cs2, mode: 'guild', inherited: defaultsOf(cs2) }, {});
    await user.click(screen.getByRole('checkbox', { name: 'Override Notes for this server' }));
    await user.type(screen.getByLabelText('Notes'), 'hi');
    expect(latest()['notes']).toBe('hi');
    for (const key of Object.keys(latest())) {
      expect(GUILD_KEYS).toContain(key);
    }
  });
});

describe('SchemaForm errors', () => {
  it('shows a field error under its input with role alert', () => {
    const errors: FieldError[] = [{ path: '/mapPool/0/slug', message: 'slug must be lowercase' }];
    renderForm({ schema: cs2, mode: 'global', errors }, defaultsOf(cs2));
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('slug must be lowercase');
    expect(alert).toHaveClass('field-error');
    expect(at(screen.getAllByLabelText('Slug'), 0)).toHaveAttribute('aria-invalid', 'true');
  });

  it('shows empty-path and unmatched errors in the summary at the top', () => {
    const errors: FieldError[] = [
      { path: '', message: 'document rejected' },
      { path: '/gone', message: 'no such field' },
    ];
    renderForm({ schema: cs2, mode: 'global', errors }, defaultsOf(cs2));
    const summary = screen.getByRole('alert');
    expect(summary).toHaveClass('notice-error');
    expect(within(summary).getByText('document rejected')).toBeInTheDocument();
    expect(within(summary).getByText('/gone: no such field')).toBeInTheDocument();
  });
});

describe('SchemaForm disabled', () => {
  it('disables every input and button', () => {
    const { container } = renderForm(
      { schema: cs2, mode: 'global', disabled: true },
      defaultsOf(cs2),
    );
    // Group disclosure buttons stay enabled: collapsing a group changes no value.
    const controls = container.querySelectorAll(
      'input, select, textarea, button:not(.group-toggle)',
    );
    expect(controls.length).toBeGreaterThan(0);
    for (const control of controls) {
      expect(control).toBeDisabled();
    }
  });
});

describe('SchemaForm unsupported schemas', () => {
  it('throws UnsupportedSchemaError during render and never falls back to JSON', () => {
    const schema: ConfigSchema = {
      type: 'object',
      properties: { x: { 'x-scope': 'global', type: 'strin', default: '' } },
    };
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      expect(() =>
        render(<SchemaForm schema={schema} mode="global" value={{}} onChange={() => undefined} />),
      ).toThrow(UnsupportedSchemaError);
    } finally {
      spy.mockRestore();
    }
  });
});

describe('SchemaForm number inputs', () => {
  const numbers: ConfigSchema = {
    type: 'object',
    properties: {
      limit: { 'x-scope': 'global', type: ['integer', 'null'], default: 5 },
      count: { 'x-scope': 'global', type: 'integer', minimum: 1, default: 3 },
    },
  };

  it('clearing a nullable integer keeps the document value and the control enabled', async () => {
    const user = userEvent.setup();
    const { documents } = renderForm({ schema: numbers, mode: 'global' }, { limit: 5, count: 3 });
    const limit = screen.getByLabelText('Limit');
    await user.clear(limit);
    expect(limit).toHaveDisplayValue('');
    expect(limit).toBeEnabled();
    expect(screen.getByRole('checkbox', { name: 'Limit: none' })).not.toBeChecked();
    expect(documents).toEqual([]);
  });

  it('clearing then typing emits the typed number and never 0 on a minimum-1 field', async () => {
    const user = userEvent.setup();
    const { documents } = renderForm({ schema: numbers, mode: 'global' }, { limit: 5, count: 3 });
    const count = screen.getByLabelText('Count');
    await user.clear(count);
    await user.type(count, '7');
    expect(documents.map((doc) => doc['count'])).toEqual([7]);
  });

  it('blur after clearing restores the displayed document value', async () => {
    const user = userEvent.setup();
    const { documents } = renderForm({ schema: numbers, mode: 'global' }, { limit: 5, count: 3 });
    const count = screen.getByLabelText('Count');
    await user.clear(count);
    expect(count).toHaveDisplayValue('');
    await user.tab();
    expect(screen.getByLabelText('Count')).toHaveDisplayValue('3');
    expect(documents).toEqual([]);
  });

  it('Reset to default updates the displayed number', async () => {
    const user = userEvent.setup();
    renderForm({ schema: cs2, mode: 'global' }, defaultsOf(cs2));
    await expandGroup(user, 'Reminders');
    fireEvent.change(screen.getByLabelText('Reminder minutes'), { target: { value: '45' } });
    expect(screen.getByLabelText('Reminder minutes')).toHaveDisplayValue('45');
    await user.click(screen.getByRole('button', { name: 'Reset Reminder minutes to default' }));
    expect(screen.getByLabelText('Reminder minutes')).toHaveDisplayValue('30');
  });

  it('Reset to default shows the default after the number was cleared', async () => {
    const user = userEvent.setup();
    renderForm({ schema: cs2, mode: 'global' }, defaultsOf(cs2));
    await expandGroup(user, 'Reminders');
    const minutes = screen.getByLabelText('Reminder minutes');
    fireEvent.change(minutes, { target: { value: '45' } });
    await user.clear(minutes);
    await user.click(screen.getByRole('button', { name: 'Reset Reminder minutes to default' }));
    expect(screen.getByLabelText('Reminder minutes')).toHaveDisplayValue('30');
  });
});

describe('SchemaForm collapsible groups', () => {
  function toggleOf(title: string): HTMLElement {
    return screen.getByRole('button', { name: new RegExp(`^${title}\\b`) });
  }

  function bodyOf(toggle: HTMLElement): HTMLElement {
    const id = toggle.getAttribute('aria-controls');
    if (id === null) {
      throw new Error('toggle has no aria-controls');
    }
    const body = document.getElementById(id);
    if (body === null) {
      throw new Error(`no body with id ${id}`);
    }
    return body;
  }

  it('opens the first group and closes the others, with fields still mounted', () => {
    renderForm({ schema: cs2, mode: 'global' }, defaultsOf(cs2));
    expect(toggleOf('General')).toHaveAttribute('aria-expanded', 'true');
    expect(toggleOf('Maps')).toHaveAttribute('aria-expanded', 'false');
    expect(toggleOf('Reminders')).toHaveAttribute('aria-expanded', 'false');
    expect(bodyOf(toggleOf('Maps'))).toHaveAttribute('hidden');
    expect(bodyOf(toggleOf('General'))).not.toHaveAttribute('hidden');
    expect(screen.getByRole('group', { name: 'Maps' })).toBeInTheDocument();
    expect(screen.getByLabelText('Reminder minutes')).toBeInTheDocument();
  });

  it('names the untitled group General and counts its settings', () => {
    renderForm({ schema: cs2, mode: 'global' }, defaultsOf(cs2));
    expect(screen.getByRole('group', { name: 'General' })).toBeInTheDocument();
    expect(toggleOf('General')).toHaveTextContent('6 settings');
    expect(toggleOf('Maps')).toHaveTextContent('1 setting');
    expect(toggleOf('Maps')).not.toHaveTextContent('1 settings');
    // The count is the button's description; the group name stays the bare title.
    expect(toggleOf('General')).toHaveAccessibleDescription('6 settings');
    expect(toggleOf('Maps')).toHaveAccessibleName('Maps');
  });

  it('toggles a group with the mouse, keeping its values', async () => {
    const user = userEvent.setup();
    renderForm({ schema: cs2, mode: 'global' }, defaultsOf(cs2));
    await user.click(toggleOf('Reminders'));
    expect(toggleOf('Reminders')).toHaveAttribute('aria-expanded', 'true');
    expect(bodyOf(toggleOf('Reminders'))).toBeVisible();
    expect(screen.getByLabelText('Reminder minutes')).toHaveDisplayValue('30');

    await user.click(toggleOf('Reminders'));
    expect(toggleOf('Reminders')).toHaveAttribute('aria-expanded', 'false');
    expect(bodyOf(toggleOf('Reminders'))).not.toBeVisible();
    expect(screen.getByLabelText('Reminder minutes')).toHaveDisplayValue('30');
  });

  it('toggles a group from the keyboard through its button', async () => {
    const user = userEvent.setup();
    renderForm({ schema: cs2, mode: 'global' }, defaultsOf(cs2));
    toggleOf('Maps').focus();
    await user.keyboard('{Enter}');
    expect(toggleOf('Maps')).toHaveAttribute('aria-expanded', 'true');
    await user.keyboard(' ');
    expect(toggleOf('Maps')).toHaveAttribute('aria-expanded', 'false');
  });

  it('keeps a draft typed into a group when it is collapsed and reopened', async () => {
    const user = userEvent.setup();
    const { latest } = renderForm({ schema: cs2, mode: 'global' }, defaultsOf(cs2));
    await expandGroup(user, 'Maps');
    await user.click(screen.getByRole('button', { name: 'Add Map pool item' }));
    await user.type(at(screen.getAllByLabelText('Slug'), 1), 'nova');

    await user.click(toggleOf('Maps'));
    expect(bodyOf(toggleOf('Maps'))).not.toBeVisible();
    expect(at(screen.getAllByLabelText('Slug'), 1)).toHaveValue('nova');

    await user.click(toggleOf('Maps'));
    expect(at(screen.getAllByLabelText('Slug'), 1)).toHaveValue('nova');
    expect(latest()['mapPool']).toMatchObject([{ slug: 'mirage' }, { slug: 'nova' }]);
  });

  it('opens a closed group that holds a validation error, and lets the user close it', async () => {
    const user = userEvent.setup();
    const errors: FieldError[] = [{ path: '/reminderMinutes', message: 'too small' }];
    renderForm({ schema: cs2, mode: 'global', errors }, defaultsOf(cs2));
    expect(toggleOf('Reminders')).toHaveAttribute('aria-expanded', 'true');
    expect(bodyOf(toggleOf('Reminders'))).toBeVisible();

    await user.click(toggleOf('Reminders'));
    expect(toggleOf('Reminders')).toHaveAttribute('aria-expanded', 'false');
    expect(bodyOf(toggleOf('Reminders'))).not.toBeVisible();
  });

  it('opens a group when an error for one of its fields appears later', () => {
    const props = { schema: cs2, mode: 'global' as const, onChange: () => undefined };
    const { rerender } = render(<SchemaForm {...props} value={defaultsOf(cs2)} />);
    expect(toggleOf('Maps')).toHaveAttribute('aria-expanded', 'false');

    rerender(
      <SchemaForm
        {...props}
        value={defaultsOf(cs2)}
        errors={[{ path: '/mapPool/0/slug', message: 'slug must be lowercase' }]}
      />,
    );
    expect(toggleOf('Maps')).toHaveAttribute('aria-expanded', 'true');
    expect(toggleOf('General')).toHaveAttribute('aria-expanded', 'true');
    expect(toggleOf('Reminders')).toHaveAttribute('aria-expanded', 'false');
  });

  it('works in guild mode: only guild fields are counted and an error opens its group', () => {
    const inherited = defaultsOf(cs2);
    const props = { schema: cs2, mode: 'guild' as const, inherited, onChange: () => undefined };
    const { rerender } = render(<SchemaForm {...props} value={{}} />);
    expect(toggleOf('General')).toHaveTextContent('3 settings');
    expect(toggleOf('General')).toHaveAttribute('aria-expanded', 'true');
    expect(toggleOf('Reminders')).toHaveAttribute('aria-expanded', 'false');

    rerender(
      <SchemaForm
        {...props}
        value={{}}
        errors={[{ path: '/reminderMinutes', message: 'too small' }]}
      />,
    );
    expect(toggleOf('Reminders')).toHaveAttribute('aria-expanded', 'true');
  });

  it('gives every form its own ids, so two forms on one page never share aria-controls targets', () => {
    const { container } = render(
      <>
        <SchemaForm schema={cs2} mode="global" value={defaultsOf(cs2)} onChange={() => undefined} />
        <SchemaForm schema={cs2} mode="global" value={defaultsOf(cs2)} onChange={() => undefined} />
      </>,
    );
    const toggles = [...container.querySelectorAll<HTMLElement>('button[aria-controls]')];
    expect(toggles).toHaveLength(6);
    const ids = toggles.map((toggle) => toggle.getAttribute('aria-controls'));
    expect(new Set(ids).size).toBe(ids.length);
    for (const toggle of toggles) {
      expect(bodyOf(toggle)).toBeInTheDocument();
    }
  });
});
