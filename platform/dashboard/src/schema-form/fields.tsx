import type * as React from 'react';
import { useContext, useState } from 'react';
import { AudioControl } from './AudioControl';
import { EmbedField } from './embed/EmbedField';
import { IdScopeContext } from './idScope';
import { UnsupportedSchemaError } from './UnsupportedSchemaError';
import {
  asList,
  defaultFor,
  deepEqual,
  errorsAt,
  fieldId,
  isRecord,
  fieldLabel,
  pointerFor,
  typeInfo,
  valueAt,
  type BaseType,
} from './model';
import type { FieldError, PropertySchema } from './types';

export interface FieldProps {
  pointer: string;
  label: string;
  schema: PropertySchema;
  /** The value shown in the control (already resolved against defaults or inherited values). */
  value: unknown;
  onChange: (next: unknown) => void;
  errors: readonly FieldError[];
  disabled: boolean;
  /** Extra controls for this field (reset, override). `null` when there are none. */
  actions: React.ReactNode;
}

function helpLines(schema: PropertySchema): string[] {
  const lines: string[] = [];
  const help = schema['x-ui']?.help;
  if (help !== undefined) {
    lines.push(help);
  }
  if (schema.description !== undefined) {
    lines.push(schema.description);
  }
  return lines;
}

function moveItem<T>(items: readonly T[], from: number, to: number): T[] {
  const next = [...items];
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved as T);
  return next;
}

/**
 * One React key per array item, in the order of the items. Keys stay with their items when an item
 * is removed or moved; an index key would hand a finished upload to whichever item now sits there.
 * `next` is the number the next key will use, so a key is never reused.
 */
interface ItemKeys {
  keys: readonly string[];
  next: number;
}

const NO_KEYS: ItemKeys = { keys: [], next: 0 };

/** The keys for `count` items: the stored keys cut to size, or extended with fresh ones. */
function keysFor(stored: ItemKeys, count: number): ItemKeys {
  if (stored.keys.length >= count) {
    return { keys: stored.keys.slice(0, count), next: stored.next };
  }
  const added: string[] = [];
  for (let offset = stored.keys.length; offset < count; offset += 1) {
    added.push(`item-${String(stored.next + added.length)}`);
  }
  return { keys: [...stored.keys, ...added], next: stored.next + added.length };
}

function moveKey(keys: ItemKeys, from: number, to: number): ItemKeys {
  return { keys: moveItem(keys.keys, from, to), next: keys.next };
}

function dropKey(keys: ItemKeys, index: number): ItemKeys {
  return { keys: keys.keys.filter((_, other) => other !== index), next: keys.next };
}

/** One field of any supported shape. Recursive for object and array. */
export function SchemaField(props: FieldProps): React.JSX.Element {
  const { pointer, label, schema, value, onChange, errors, disabled, actions } = props;
  const info = typeInfo(schema, pointer);
  const id = `${useContext(IdScopeContext)}${fieldId(pointer)}`;
  const shown = value ?? undefined;
  const isNull = info.nullable && value === null;
  const controlDisabled = disabled || isNull;
  const ownErrors = errorsAt(errors, pointer);

  const helps = helpLines(schema);
  const helpIds = helps.map((_, index) => `${id}-help-${String(index)}`);
  const describedBy = helpIds.length > 0 ? helpIds.join(' ') : undefined;
  const helpNodes = helps.map((text, index) => {
    const helpId = `${id}-help-${String(index)}`;
    return (
      <div key={helpId} id={helpId} className="field-help">
        {text}
      </div>
    );
  });
  const errorNodes = ownErrors.map((error, index) => (
    <div key={String(index)} className="field-error" role="alert">
      {error.message}
    </div>
  ));
  const restart =
    schema['x-restartRequired'] === true ? (
      <span className="badge badge-warn">restart required</span>
    ) : null;
  const noneBox = info.nullable ? (
    <label className="row">
      <input
        type="checkbox"
        aria-label={`${label}: none`}
        checked={isNull}
        disabled={disabled}
        onChange={(event) => {
          onChange(event.target.checked ? null : defaultFor(schema, true));
        }}
      />
      None
    </label>
  ) : null;
  const headerRow =
    actions === null && noneBox === null ? null : (
      <div className="row">
        {actions}
        {noneBox}
      </div>
    );

  if (info.base === 'object') {
    // Every object shares this frame: legend, restart badge, header actions, help and own errors.
    const frame = (body: React.ReactNode): React.JSX.Element => (
      <fieldset id={id} className="stack" aria-describedby={describedBy}>
        <legend>
          {label} {restart}
        </legend>
        {headerRow}
        {helpNodes}
        {errorNodes}
        {body}
      </fieldset>
    );
    if (schema['x-ui']?.widget === 'embed') {
      return frame(
        <EmbedField
          pointer={pointer}
          schema={schema}
          value={shown}
          onChange={onChange}
          errors={errors}
          disabled={controlDisabled}
        />,
      );
    }
    const doc: Record<string, unknown> = isRecord(shown) ? shown : {};
    const properties = schema.properties ?? {};
    return frame(
      isNull
        ? null
        : Object.entries(properties).map(([key, child]) => (
            <SchemaField
              key={key}
              pointer={pointerFor(pointer, key)}
              label={fieldLabel(key, child)}
              schema={child}
              value={valueAt(doc, key, child)}
              onChange={(next) => {
                onChange({ ...doc, [key]: next });
              }}
              errors={errors}
              disabled={controlDisabled}
              actions={null}
            />
          )),
    );
  }

  if (info.base === 'array') {
    const itemSchema = schema.items;
    if (itemSchema === undefined) {
      throw new UnsupportedSchemaError(pointer, 'array without items');
    }
    const items = asList(shown);
    const minItems = schema.minItems ?? 0;
    const maxItems = schema.maxItems ?? Number.POSITIVE_INFINITY;
    return (
      <fieldset id={id} className="stack" aria-describedby={describedBy}>
        <legend>
          {label} {restart}
        </legend>
        {headerRow}
        {helpNodes}
        {errorNodes}
        {isNull ? null : (
          <ArrayItems
            pointer={pointer}
            label={label}
            itemSchema={itemSchema}
            items={items}
            minItems={minItems}
            maxItems={maxItems}
            errors={errors}
            disabled={controlDisabled}
            onChange={onChange}
          />
        )}
      </fieldset>
    );
  }

  if (schema['x-ui']?.widget === 'audio') {
    // Audio has its own layout (URL, upload, preview), so it skips the one-line primitive row.
    // assertRenderable guarantees a non-null string here.
    return (
      <div className="field">
        <div className="row">
          <label htmlFor={id}>{label}</label>
          {restart}
          {actions}
        </div>
        <AudioControl
          id={id}
          label={label}
          value={typeof shown === 'string' ? shown : ''}
          disabled={controlDisabled}
          describedBy={describedBy}
          invalid={ownErrors.length > 0}
          onChange={onChange}
        />
        {helpNodes}
        {errorNodes}
      </div>
    );
  }

  return (
    <div className="field">
      <div className="row">
        <label htmlFor={id}>{label}</label>
        {restart}
      </div>
      <div className="row">
        <PrimitiveControl
          id={id}
          base={info.base}
          schema={schema}
          value={shown}
          disabled={controlDisabled}
          describedBy={describedBy}
          invalid={ownErrors.length > 0}
          onChange={onChange}
        />
        {noneBox}
        {actions}
      </div>
      {helpNodes}
      {errorNodes}
    </div>
  );
}

interface ArrayItemsProps {
  pointer: string;
  label: string;
  itemSchema: PropertySchema;
  items: readonly unknown[];
  minItems: number;
  maxItems: number;
  errors: readonly FieldError[];
  disabled: boolean;
  onChange: (next: unknown[]) => void;
}

/**
 * The items of one array field, each with Up, Down and Remove, and an Add button. The keys come
 * from `ItemKeys`: an item's controls (and an upload still running in one of them) stay with the
 * item when it moves, and a removed item's controls unmount, so their late answer is dropped.
 * Keys follow the item count, so a value changed from outside gets keys too.
 */
function ArrayItems(props: ArrayItemsProps): React.JSX.Element {
  const { pointer, label, itemSchema, items, minItems, maxItems, errors, disabled, onChange } =
    props;
  const [stored, setStored] = useState<ItemKeys>(NO_KEYS);
  const current = keysFor(stored, items.length);
  return (
    <div className="stack">
      {items.map((item, index) => {
        const number = String(index + 1);
        return (
          <div key={current.keys[index]} className="card stack">
            <div className="row">
              <button
                type="button"
                className="btn btn-small"
                aria-label={`Up item ${number}`}
                disabled={disabled || index === 0}
                onClick={() => {
                  setStored(moveKey(current, index, index - 1));
                  onChange(moveItem(items, index, index - 1));
                }}
              >
                Up
              </button>
              <button
                type="button"
                className="btn btn-small"
                aria-label={`Down item ${number}`}
                disabled={disabled || index === items.length - 1}
                onClick={() => {
                  setStored(moveKey(current, index, index + 1));
                  onChange(moveItem(items, index, index + 1));
                }}
              >
                Down
              </button>
              <button
                type="button"
                className="btn btn-small btn-danger"
                aria-label={`Remove item ${number}`}
                disabled={disabled || items.length <= minItems}
                onClick={() => {
                  setStored(dropKey(current, index));
                  onChange(items.filter((_, other) => other !== index));
                }}
              >
                Remove
              </button>
            </div>
            <SchemaField
              pointer={pointerFor(pointer, index)}
              label={`Item ${number}`}
              schema={itemSchema}
              value={item}
              onChange={(next) => {
                onChange(items.map((old, other) => (other === index ? next : old)));
              }}
              errors={errors}
              disabled={disabled}
              actions={null}
            />
          </div>
        );
      })}
      <div className="row">
        <button
          type="button"
          className="btn btn-small"
          aria-label={`Add ${label} item`}
          disabled={disabled || items.length >= maxItems}
          onClick={() => {
            onChange([...items, defaultFor(itemSchema)]);
          }}
        >
          Add
        </button>
      </div>
    </div>
  );
}

interface PrimitiveProps {
  id: string;
  base: BaseType;
  schema: PropertySchema;
  value: unknown;
  disabled: boolean;
  describedBy: string | undefined;
  invalid: boolean;
  onChange: (next: unknown) => void;
}

function optionText(option: unknown): string {
  return typeof option === 'string' ? option : JSON.stringify(option);
}

function PrimitiveControl(props: PrimitiveProps): React.JSX.Element {
  const { id, base, schema, value, disabled, describedBy, invalid, onChange } = props;
  const common = {
    id,
    disabled,
    'aria-describedby': describedBy,
    'aria-invalid': invalid ? true : undefined,
  };

  if (base === 'boolean') {
    return (
      <input
        {...common}
        type="checkbox"
        checked={value === true}
        onChange={(event) => {
          onChange(event.target.checked);
        }}
      />
    );
  }

  if (base === 'enum') {
    const options = (schema.enum ?? []).filter((option) => option !== null);
    const selected = options.findIndex((option) => deepEqual(option, value));
    return (
      <select
        {...common}
        value={selected >= 0 ? String(selected) : ''}
        onChange={(event) => {
          const raw = event.target.value;
          if (raw === '') {
            return;
          }
          const picked = options[Number(raw)];
          if (picked !== undefined) {
            onChange(picked);
          }
        }}
      >
        {selected < 0 ? <option value="">Select a value</option> : null}
        {options.map((option, index) => (
          <option key={String(index)} value={String(index)}>
            {optionText(option)}
          </option>
        ))}
      </select>
    );
  }

  if (base === 'integer' || base === 'number') {
    return (
      <NumberControl
        id={id}
        base={base}
        schema={schema}
        value={value}
        disabled={disabled}
        describedBy={describedBy}
        invalid={invalid}
        onChange={onChange}
      />
    );
  }

  const text = typeof value === 'string' ? value : '';
  const widget = schema['x-ui']?.widget;
  if (widget === 'textarea') {
    return (
      <textarea
        {...common}
        data-widget="textarea"
        value={text}
        minLength={schema.minLength}
        maxLength={schema.maxLength}
        onChange={(event) => {
          onChange(event.target.value);
        }}
      />
    );
  }
  if (widget === 'color') {
    return (
      <input
        {...common}
        type="color"
        value={text}
        onChange={(event) => {
          onChange(event.target.value);
        }}
      />
    );
  }
  const isDiscordId = widget === 'channel' || widget === 'role';
  return (
    <input
      {...common}
      type="text"
      value={text}
      minLength={schema.minLength}
      maxLength={schema.maxLength}
      pattern={schema.pattern}
      placeholder={widget === 'duration' ? 'duration, e.g. 30m' : schema.format}
      inputMode={isDiscordId ? 'numeric' : undefined}
      data-widget={isDiscordId || widget === 'duration' ? widget : undefined}
      data-format={schema.format}
      onChange={(event) => {
        onChange(event.target.value);
      }}
    />
  );
}

interface NumberProps {
  id: string;
  base: 'integer' | 'number';
  schema: PropertySchema;
  value: unknown;
  disabled: boolean;
  describedBy: string | undefined;
  invalid: boolean;
  onChange: (next: unknown) => void;
}

/** The text a document value shows as: its number, or "" for null and missing values. */
function numberText(value: unknown): string {
  return typeof value === 'number' ? String(value) : '';
}

/** The number a typed draft stands for; undefined for an empty or non-finite draft. */
function parseDraft(draft: string): number | undefined {
  if (draft === '') {
    return undefined;
  }
  const parsed = Number(draft);
  return Number.isFinite(parsed) ? parsed : undefined;
}

/**
 * A number input with a local string draft. Typing emits only finite numbers, so an empty or
 * half-typed field leaves the document alone; `null` comes only from the "None" checkbox.
 * The draft follows the document when the value changes from outside, and resets on blur.
 */
function NumberControl(props: NumberProps): React.JSX.Element {
  const { id, base, schema, value, disabled, describedBy, invalid, onChange } = props;
  const [draft, setDraft] = useState<string>(numberText(value));
  const [previous, setPrevious] = useState<unknown>(value);
  if (value !== previous) {
    setPrevious(value);
    if (parseDraft(draft) !== value) {
      setDraft(numberText(value));
    }
  }
  return (
    <input
      id={id}
      disabled={disabled}
      aria-describedby={describedBy}
      aria-invalid={invalid ? true : undefined}
      type="number"
      value={draft}
      min={schema.minimum}
      max={schema.maximum}
      step={base === 'integer' ? 1 : 'any'}
      onChange={(event) => {
        const raw = event.target.value;
        setDraft(raw);
        const parsed = parseDraft(raw);
        if (parsed !== undefined) {
          onChange(parsed);
        }
      }}
      onBlur={() => {
        setDraft(numberText(value));
      }}
    />
  );
}
