import type * as React from 'react';
import { Fragment, useContext } from 'react';
import { errorsAt, fieldId, isRecord, pointerFor } from '../model';
import { IdScopeContext } from '../idScope';
import type { FieldError, PropertySchema } from '../types';
import { CheckboxControl, ColorControl, TextControl, errorNodesFor } from './EmbedControls';
import { DiscordJsonPanel } from './EmbedJson';
import { EmbedPreview } from './EmbedPreview';
import { DISCORD_FORMATTING } from './discordFormatting';
import { declaredKeys, fieldItemSchema, readEmbed, type EmbedValue } from './shape';

export interface EmbedFieldProps {
  /** JSON pointer of the embed property, e.g. "/embed". */
  pointer: string;
  /** The embed property schema (type object, widget embed). */
  schema: PropertySchema;
  /** The embed value shown (already resolved against defaults or inherited values). */
  value: unknown;
  onChange: (next: unknown) => void;
  /** Every error of the form; the ones for this widget's controls are picked out here. */
  errors: readonly FieldError[];
  /** Disables every control except Copy JSON. */
  disabled: boolean;
  /** The time the preview and the JSON use. Defaults to the current time. */
  now?: Date;
}

/** Drops the keys the schema does not declare, at every level. */
function restrictEmbed(embed: EmbedValue, schema: PropertySchema): EmbedValue {
  const declared = new Set(declaredKeys(schema, 'embed'));
  const out: EmbedValue = {};
  if (declared.has('color') && embed.color !== undefined) out.color = embed.color;
  if (declared.has('title') && embed.title !== undefined) out.title = embed.title;
  if (declared.has('url') && embed.url !== undefined) out.url = embed.url;
  if (declared.has('description') && embed.description !== undefined) {
    out.description = embed.description;
  }
  if (declared.has('thumbnailUrl') && embed.thumbnailUrl !== undefined) {
    out.thumbnailUrl = embed.thumbnailUrl;
  }
  if (declared.has('imageUrl') && embed.imageUrl !== undefined) out.imageUrl = embed.imageUrl;
  if (declared.has('timestamp') && embed.timestamp !== undefined) out.timestamp = embed.timestamp;
  if (declared.has('author') && embed.author !== undefined) {
    const keys = new Set(declaredKeys(schema.properties?.['author'], 'author'));
    const author: NonNullable<EmbedValue['author']> = {};
    if (keys.has('name') && embed.author.name !== undefined) author.name = embed.author.name;
    if (keys.has('url') && embed.author.url !== undefined) author.url = embed.author.url;
    if (keys.has('iconUrl') && embed.author.iconUrl !== undefined) {
      author.iconUrl = embed.author.iconUrl;
    }
    out.author = author;
  }
  if (declared.has('footer') && embed.footer !== undefined) {
    const keys = new Set(declaredKeys(schema.properties?.['footer'], 'footer'));
    const footer: NonNullable<EmbedValue['footer']> = {};
    if (keys.has('text') && embed.footer.text !== undefined) footer.text = embed.footer.text;
    if (keys.has('iconUrl') && embed.footer.iconUrl !== undefined) {
      footer.iconUrl = embed.footer.iconUrl;
    }
    out.footer = footer;
  }
  if (declared.has('fields') && embed.fields !== undefined) {
    const keys = new Set(declaredKeys(fieldItemSchema(schema), 'field'));
    out.fields = embed.fields.map((field) => {
      const item: NonNullable<EmbedValue['fields']>[number] = {};
      if (keys.has('name') && field.name !== undefined) item.name = field.name;
      if (keys.has('value') && field.value !== undefined) item.value = field.value;
      if (keys.has('inline') && field.inline !== undefined) item.inline = field.inline;
      return item;
    });
  }
  return out;
}

/**
 * How one text control is drawn: a textarea with rows, whether it holds a URL, and whether an image
 * can be uploaded into it.
 */
interface TextOptions {
  rows?: number;
  url?: boolean;
  upload?: boolean;
}

/** A new field item with the declared item keys only, from `{ name: "", value: "", inline: false }`. */
function newFieldItem(keys: readonly string[]): Record<string, unknown> {
  const item: Record<string, unknown> = {};
  if (keys.includes('name')) item['name'] = '';
  if (keys.includes('value')) item['value'] = '';
  if (keys.includes('inline')) item['inline'] = false;
  return item;
}

/** The schema of a nested key, or undefined when the path does not exist. */
function childAt(
  schema: PropertySchema | undefined,
  ...path: string[]
): PropertySchema | undefined {
  let node = schema;
  for (const key of path) {
    node = node?.properties?.[key];
  }
  return node;
}

/** Joins JSON pointer segments onto a parent pointer. */
function at(parent: string, ...keys: string[]): string {
  return keys.reduce((pointer, key) => pointerFor(pointer, key), parent);
}

const FORMATTING_NOTE =
  'These render in the description and in field values. Elsewhere Discord shows the raw text. Mentions in an embed never notify anyone. Copy IDs with Developer Mode (right-click, Copy ID).';

/** The Discord formatting reference: closed by default, one line per syntax and one note. */
function DiscordFormatting(): React.JSX.Element {
  return (
    <details className="formatting-ref">
      <summary>Discord formatting</summary>
      <dl>
        {DISCORD_FORMATTING.map((row) => (
          <Fragment key={row.syntax.join(' ')}>
            <dt>
              {row.syntax.map((syntax, index) => (
                <Fragment key={syntax}>
                  {index === 0 ? null : ' '}
                  <code>{syntax}</code>
                </Fragment>
              ))}
            </dt>
            <dd>{row.note}</dd>
          </Fragment>
        ))}
      </dl>
      <p className="muted">{FORMATTING_NOTE}</p>
    </details>
  );
}

/**
 * The embed builder: the editor (three sections, each shown only when it has declared keys), the
 * Discord JSON, and the preview. Each edit calls onChange once with a new embed object.
 */
export function EmbedField(props: EmbedFieldProps): React.JSX.Element {
  const { pointer, schema, value, onChange, errors, disabled, now } = props;
  const idScope = useContext(IdScopeContext);
  const when = now ?? new Date();

  const stored = readEmbed(value);
  const embed = restrictEmbed(stored, schema);
  const raw: Record<string, unknown> = isRecord(value) ? value : {};
  const declared = new Set(declaredKeys(schema, 'embed'));
  const authorKeys = new Set(declaredKeys(schema.properties?.['author'], 'author'));
  const footerKeys = new Set(declaredKeys(schema.properties?.['footer'], 'footer'));
  const itemSchema = fieldItemSchema(schema);
  const itemKeys = declaredKeys(itemSchema, 'field');
  const maxFields = schema.properties?.['fields']?.maxItems ?? Number.POSITIVE_INFINITY;

  const idOf = (ptr: string): string => `${idScope}${fieldId(ptr)}`;
  const errorsOf = (ptr: string): FieldError[] => errorsAt(errors, ptr);

  // Writes. Each one builds a new object; `raw` and the stored list are never mutated.
  const setKey = (key: string, next: unknown): void => {
    onChange({ ...raw, [key]: next });
  };
  const setNested = (parentKey: 'author' | 'footer', key: string, next: unknown): void => {
    const existing = raw[parentKey];
    const parent: Record<string, unknown> = isRecord(existing) ? existing : {};
    onChange({ ...raw, [parentKey]: { ...parent, [key]: next } });
  };
  const storedFields = stored.fields ?? [];
  const setFields = (next: unknown[]): void => {
    onChange({ ...raw, fields: next });
  };
  const setFieldKey = (index: number, key: string, next: unknown): void => {
    setFields(
      storedFields.map((item, other) => (other === index ? { ...item, [key]: next } : item)),
    );
  };
  const moveField = (from: number, to: number): void => {
    const next = [...storedFields];
    const [moved] = next.splice(from, 1);
    if (moved !== undefined) {
      next.splice(to, 0, moved);
    }
    setFields(next);
  };

  const text = (
    ptr: string,
    propSchema: PropertySchema | undefined,
    label: string,
    current: string | undefined,
    write: (next: string) => void,
    options: TextOptions = {},
  ): React.JSX.Element => (
    <TextControl
      key={ptr}
      id={idOf(ptr)}
      label={label}
      schema={propSchema}
      value={current ?? ''}
      errors={errorsOf(ptr)}
      disabled={disabled}
      {...(options.rows === undefined ? {} : { rows: options.rows })}
      {...(options.url === true ? { url: true } : {})}
      {...(options.upload === true ? { upload: true } : {})}
      onChange={write}
    />
  );

  const showContent = ['color', 'title', 'url', 'description'].some((key) => declared.has(key));
  const showAuthor = ['author', 'thumbnailUrl', 'imageUrl', 'footer', 'timestamp'].some((key) =>
    declared.has(key),
  );
  const fieldsPtr = at(pointer, 'fields');
  const list = embed.fields ?? [];

  return (
    <div className="embed-builder">
      <div className="embed-editor stack">
        {showContent ? (
          <fieldset className="stack">
            <legend>Content</legend>
            {declared.has('color') ? (
              <ColorControl
                id={idOf(at(pointer, 'color'))}
                value={embed.color ?? ''}
                errors={errorsOf(at(pointer, 'color'))}
                disabled={disabled}
                onChange={(next) => {
                  setKey('color', next);
                }}
              />
            ) : null}
            {declared.has('title')
              ? text(
                  at(pointer, 'title'),
                  schema.properties?.['title'],
                  'Title',
                  embed.title,
                  (next) => {
                    setKey('title', next);
                  },
                )
              : null}
            {declared.has('url')
              ? text(
                  at(pointer, 'url'),
                  schema.properties?.['url'],
                  'Title link',
                  embed.url,
                  (next) => {
                    setKey('url', next);
                  },
                  { url: true },
                )
              : null}
            {declared.has('description')
              ? text(
                  at(pointer, 'description'),
                  schema.properties?.['description'],
                  'Description (markdown works)',
                  embed.description,
                  (next) => {
                    setKey('description', next);
                  },
                  { rows: 6 },
                )
              : null}
          </fieldset>
        ) : null}

        {declared.has('fields') ? (
          <fieldset className="stack">
            <legend>Fields</legend>
            {list.map((item, index) => {
              const number = String(index + 1);
              const itemPtr = at(fieldsPtr, String(index));
              const namePtr = at(itemPtr, 'name');
              const valuePtr = at(itemPtr, 'value');
              const inlinePtr = at(itemPtr, 'inline');
              return (
                <div key={String(index)} className="card stack">
                  {errorNodesFor(idOf(itemPtr), errorsOf(itemPtr))}
                  <div className="row">
                    <button
                      type="button"
                      className="btn btn-small"
                      aria-label={`Move field ${number} up`}
                      disabled={disabled || index === 0}
                      onClick={() => {
                        moveField(index, index - 1);
                      }}
                    >
                      Up
                    </button>
                    <button
                      type="button"
                      className="btn btn-small"
                      aria-label={`Move field ${number} down`}
                      disabled={disabled || index === list.length - 1}
                      onClick={() => {
                        moveField(index, index + 1);
                      }}
                    >
                      Down
                    </button>
                    <button
                      type="button"
                      className="btn btn-small btn-danger"
                      aria-label={`Remove field ${number}`}
                      disabled={disabled}
                      onClick={() => {
                        setFields(storedFields.filter((_, other) => other !== index));
                      }}
                    >
                      Remove
                    </button>
                  </div>
                  {itemKeys.includes('name')
                    ? text(
                        namePtr,
                        childAt(itemSchema, 'name'),
                        `Field ${number} name`,
                        item.name,
                        (next) => {
                          setFieldKey(index, 'name', next);
                        },
                      )
                    : null}
                  {itemKeys.includes('value')
                    ? text(
                        valuePtr,
                        childAt(itemSchema, 'value'),
                        `Field ${number} value`,
                        item.value,
                        (next) => {
                          setFieldKey(index, 'value', next);
                        },
                        { rows: 3 },
                      )
                    : null}
                  {itemKeys.includes('inline') ? (
                    <CheckboxControl
                      id={idOf(inlinePtr)}
                      label={`Field ${number} inline`}
                      checked={item.inline === true}
                      errors={errorsOf(inlinePtr)}
                      disabled={disabled}
                      onChange={(next) => {
                        setFieldKey(index, 'inline', next);
                      }}
                    />
                  ) : null}
                </div>
              );
            })}
            {errorNodesFor(idOf(fieldsPtr), errorsOf(fieldsPtr))}
            <div className="row">
              <button
                type="button"
                className="btn btn-small"
                disabled={disabled || list.length >= maxFields}
                onClick={() => {
                  setFields([...storedFields, newFieldItem(itemKeys)]);
                }}
              >
                Add field
              </button>
            </div>
          </fieldset>
        ) : null}

        {showAuthor ? (
          <fieldset className="stack">
            <legend>Author, images &amp; footer</legend>
            {authorKeys.has('name')
              ? text(
                  at(pointer, 'author', 'name'),
                  childAt(schema, 'author', 'name'),
                  'Author name',
                  embed.author?.name,
                  (next) => {
                    setNested('author', 'name', next);
                  },
                )
              : null}
            {authorKeys.has('url')
              ? text(
                  at(pointer, 'author', 'url'),
                  childAt(schema, 'author', 'url'),
                  'Author link',
                  embed.author?.url,
                  (next) => {
                    setNested('author', 'url', next);
                  },
                  { url: true },
                )
              : null}
            {authorKeys.has('iconUrl')
              ? text(
                  at(pointer, 'author', 'iconUrl'),
                  childAt(schema, 'author', 'iconUrl'),
                  'Author icon URL',
                  embed.author?.iconUrl,
                  (next) => {
                    setNested('author', 'iconUrl', next);
                  },
                  { url: true, upload: true },
                )
              : null}
            {declared.has('thumbnailUrl')
              ? text(
                  at(pointer, 'thumbnailUrl'),
                  schema.properties?.['thumbnailUrl'],
                  'Thumbnail URL',
                  embed.thumbnailUrl,
                  (next) => {
                    setKey('thumbnailUrl', next);
                  },
                  { url: true, upload: true },
                )
              : null}
            {declared.has('imageUrl')
              ? text(
                  at(pointer, 'imageUrl'),
                  schema.properties?.['imageUrl'],
                  'Image URL',
                  embed.imageUrl,
                  (next) => {
                    setKey('imageUrl', next);
                  },
                  { url: true, upload: true },
                )
              : null}
            {footerKeys.has('text')
              ? text(
                  at(pointer, 'footer', 'text'),
                  childAt(schema, 'footer', 'text'),
                  'Footer',
                  embed.footer?.text,
                  (next) => {
                    setNested('footer', 'text', next);
                  },
                )
              : null}
            {footerKeys.has('iconUrl')
              ? text(
                  at(pointer, 'footer', 'iconUrl'),
                  childAt(schema, 'footer', 'iconUrl'),
                  'Footer icon URL',
                  embed.footer?.iconUrl,
                  (next) => {
                    setNested('footer', 'iconUrl', next);
                  },
                  { url: true, upload: true },
                )
              : null}
            {errorNodesFor(idOf(at(pointer, 'author')), errorsOf(at(pointer, 'author')))}
            {errorNodesFor(idOf(at(pointer, 'footer')), errorsOf(at(pointer, 'footer')))}
            {declared.has('timestamp') ? (
              <CheckboxControl
                id={idOf(at(pointer, 'timestamp'))}
                label="Add the current time to the footer"
                checked={embed.timestamp === true}
                errors={errorsOf(at(pointer, 'timestamp'))}
                disabled={disabled}
                onChange={(next) => {
                  setKey('timestamp', next);
                }}
              />
            ) : null}
          </fieldset>
        ) : null}

        <DiscordJsonPanel
          idBase={idOf(pointer)}
          schema={schema}
          embed={embed}
          now={when}
          disabled={disabled}
          onImport={onChange}
        />
        <DiscordFormatting />
      </div>
      <div className="embed-preview-column">
        <EmbedPreview
          idBase={idOf(pointer)}
          schema={schema}
          embed={embed}
          now={when}
          disabled={disabled}
        />
      </div>
    </div>
  );
}
