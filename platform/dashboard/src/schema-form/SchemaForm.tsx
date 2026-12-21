import type * as React from 'react';
import { useId } from 'react';
import { CollapsibleGroup } from './CollapsibleGroup';
import { SchemaField } from './fields';
import { EmbedDocumentContext } from './embed/EmbedDocumentContext';
import { IdScopeContext } from './idScope';
import {
  assertRenderable,
  cloneValue,
  collectPointers,
  defaultFor,
  deepEqual,
  groupFields,
  fieldLabel,
  pointerFor,
  unmatchedErrors,
  valueAt,
} from './model';
import type { PropertySchema, SchemaFormProps } from './types';

interface FieldView {
  name: string;
  schema: PropertySchema;
  pointer: string;
  label: string;
  shown: unknown;
  overridden: boolean;
}

export function SchemaForm(props: SchemaFormProps): React.JSX.Element {
  const { schema, mode, value, inherited, errors = [], disabled = false, onChange } = props;
  const idScope = `${useId()}-`;
  assertRenderable(schema);
  const inheritedDoc: Record<string, unknown> = inherited ?? {};

  // The effective value of every top-level property, whether or not this mode renders it.
  const effective: Record<string, unknown> = {};
  for (const [name, fieldSchema] of Object.entries(schema.properties ?? {})) {
    const overridden = mode === 'global' || Object.hasOwn(value, name);
    effective[name] = valueAt(overridden ? value : inheritedDoc, name, fieldSchema);
  }

  const known = new Set<string>();
  const groups = groupFields(schema, mode).map((group) => {
    const groupKnown = new Set<string>();
    const fields = group.fields.map(({ name, schema: fieldSchema }): FieldView => {
      const overridden = mode === 'global' || Object.hasOwn(value, name);
      const shown = effective[name];
      const pointer = pointerFor('', name);
      collectPointers(fieldSchema, pointer, shown, known);
      collectPointers(fieldSchema, pointer, shown, groupKnown);
      return {
        name,
        schema: fieldSchema,
        pointer,
        label: fieldLabel(name, fieldSchema),
        shown,
        overridden,
      };
    });
    const groupErrors = errors.filter((error) => groupKnown.has(error.path));
    return {
      title: group.title,
      fields,
      errorKey: groupErrors.length > 0 ? JSON.stringify(groupErrors) : '',
    };
  });
  const unmatched = unmatchedErrors(errors, known);

  const write = (name: string, next: unknown): void => {
    onChange({ ...value, [name]: next });
  };

  return (
    <IdScopeContext value={idScope}>
      <EmbedDocumentContext value={effective}>
        <div className="stack">
          {unmatched.length > 0 ? (
            <div className="notice notice-error" role="alert">
              <ul>
                {unmatched.map((error, index) => (
                  <li key={String(index)}>
                    {error.path === '' ? error.message : `${error.path}: ${error.message}`}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {groups.map((group, index) => (
            <CollapsibleGroup
              key={group.title ?? '(untitled)'}
              id={`${idScope}group-${String(index)}`}
              title={group.title ?? 'General'}
              count={group.fields.length}
              errorKey={group.errorKey}
              defaultOpen={index === 0}
            >
              {group.fields.map((field) => {
                const { name, label, pointer, schema: fieldSchema, shown, overridden } = field;
                const actions: React.ReactNode =
                  mode === 'global' ? (
                    <button
                      type="button"
                      className="btn btn-small"
                      aria-label={`Reset ${label} to default`}
                      disabled={disabled || deepEqual(shown, defaultFor(fieldSchema))}
                      onClick={() => {
                        write(name, defaultFor(fieldSchema));
                      }}
                    >
                      Reset to default
                    </button>
                  ) : (
                    <label className="row">
                      <input
                        type="checkbox"
                        aria-label={`Override ${label} for this server`}
                        checked={overridden}
                        disabled={disabled}
                        onChange={(event) => {
                          if (event.target.checked) {
                            write(name, cloneValue(valueAt(inheritedDoc, name, fieldSchema)));
                          } else {
                            onChange(
                              Object.fromEntries(
                                Object.entries(value).filter(([key]) => key !== name),
                              ),
                            );
                          }
                        }}
                      />
                      Override for this server
                    </label>
                  );
                return (
                  <SchemaField
                    key={name}
                    pointer={pointer}
                    label={label}
                    schema={fieldSchema}
                    value={shown}
                    onChange={(next) => {
                      write(name, next);
                    }}
                    errors={errors}
                    disabled={disabled || !overridden}
                    actions={actions}
                  />
                );
              })}
            </CollapsibleGroup>
          ))}
        </div>
      </EmbedDocumentContext>
    </IdScopeContext>
  );
}
