/** Config-schema subset the dashboard renders, and the SchemaForm props. */

/** A validation error from a 400 response. `path` is a JSON pointer into the document. */
export interface FieldError {
  path: string;
  message: string;
}

/** One previewValues entry: plain sample text, or the sample picked by a top-level boolean. */
export type PreviewSample = string | { when: string; true: string; false: string };

export interface XUi {
  widget?: string;
  order?: number;
  group?: string;
  help?: string;
  /**
   * Sample text for `{name}` placeholders in the embed preview, keyed by the placeholder name. A
   * sample is a string, or `{ when, true, false }`: `when` names a top-level boolean property, and
   * the preview uses `true` or `false` by its current value (D-45).
   */
  previewValues?: Record<string, PreviewSample>;
  /** Top-level string properties the embed preview can show as the message above the embed. */
  previewMessages?: string[];
}

export interface PropertySchema {
  type?: string | string[];
  /** The field's label when set; otherwise the label is derived from the property name. */
  title?: string;
  description?: string;
  default?: unknown;
  enum?: unknown[];
  const?: unknown;
  properties?: Record<string, PropertySchema>;
  required?: string[];
  items?: PropertySchema;
  additionalProperties?: boolean | PropertySchema;
  minimum?: number;
  maximum?: number;
  minLength?: number;
  maxLength?: number;
  pattern?: string;
  minItems?: number;
  maxItems?: number;
  format?: string;
  'x-scope'?: 'global' | 'guild';
  'x-restartRequired'?: boolean;
  'x-ui'?: XUi;
  [keyword: string]: unknown;
}

export interface ConfigSchema {
  type?: string | string[];
  properties?: Record<string, PropertySchema>;
  required?: string[];
  [keyword: string]: unknown;
}

export interface SchemaFormProps {
  schema: ConfigSchema; // the bot's configSchema, verbatim from GET /bots/:id/config
  mode: 'global' | 'guild';
  value: Record<string, unknown>; // global: the full document. guild: the override document (only overridden keys)
  inherited?: Record<string, unknown>; // guild mode: effective global values, shown read-only for fields not overridden
  errors?: FieldError[]; // server-side validation details from a 400
  disabled?: boolean;
  onChange: (next: Record<string, unknown>) => void; // always a new object; never mutate value
}
