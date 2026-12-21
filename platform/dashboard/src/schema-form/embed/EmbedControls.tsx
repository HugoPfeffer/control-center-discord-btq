import type * as React from 'react';
import { useState } from 'react';
import { MEDIA_MAX_BYTES, isMediaType } from '../../api/client';
import { MediaUpload } from '../MediaUpload';
import type { FieldError, PropertySchema } from '../types';
import { codePoints, safeUrl } from './discordJson';

/** One `#rrggbb` colour, as the schema's colour pattern demands. */
const HEX = /^#[0-9a-fA-F]{6}$/;

/** The error nodes for one control. Each has role="alert" and an id the control can describe itself with. */
export function errorNodesFor(id: string, errors: readonly FieldError[]): React.JSX.Element[] {
  return errors.map((error, index) => (
    <div
      key={String(index)}
      id={`${id}-error-${String(index)}`}
      className="field-error"
      role="alert"
    >
      {error.message}
    </div>
  ));
}

/** The ids the errors of one control are described by, in the order `errorNodesFor` renders them. */
function errorIdsFor(id: string, errors: readonly FieldError[]): string[] {
  return errors.map((_, index) => `${id}-error-${String(index)}`);
}

interface TextControlProps {
  id: string;
  label: string;
  /** The property schema of this string: its maxLength and pattern. */
  schema: PropertySchema | undefined;
  value: string;
  /** The errors for this control only. */
  errors: readonly FieldError[];
  disabled: boolean;
  /** A textarea with this many rows; undefined for a single-line input. */
  rows?: number;
  /** A URL: a non-empty value the preview cannot use gets a warning. */
  url?: boolean;
  /** An image URL: an "Upload image" button sits under the input (D-48). */
  upload?: boolean;
  onChange: (next: string) => void;
}

/** The warning under a URL the preview (and so the bot) would leave out. */
export const URL_WARNING = 'Not a valid http(s) URL; the bot leaves it out.';

/**
 * A labelled string input or textarea with its "n / max" counter and its errors. The counter counts
 * code points, as the server does. The HTML maxLength is not set: it counts UTF-16 units, so it
 * would stop an emoji at half the limit. Over-long text is shown in red and the server rejects it.
 */
export function TextControl(props: TextControlProps): React.JSX.Element {
  const { id, label, schema, value, errors, disabled, rows, url, upload, onChange } = props;
  const max = schema?.maxLength;
  const length = codePoints(value);
  const over = max !== undefined && length > max;
  const counterId = `${id}-count`;
  const warningId = `${id}-url-warning`;
  const badUrl = url === true && value !== '' && safeUrl(value) === undefined;
  const describedBy = [counterId, ...(badUrl ? [warningId] : []), ...errorIdsFor(id, errors)].join(
    ' ',
  );
  const counterText = max === undefined ? String(length) : `${String(length)} / ${String(max)}`;
  const ariaInvalid = errors.length > 0 || badUrl ? true : undefined;

  return (
    <div className="field">
      <div className="row">
        <label htmlFor={id}>{label}</label>
        <span
          id={counterId}
          className={over ? 'embed-count embed-count-over' : 'embed-count muted'}
        >
          {counterText}
        </span>
      </div>
      {rows === undefined ? (
        <input
          id={id}
          type="text"
          disabled={disabled}
          value={value}
          pattern={schema?.pattern}
          aria-describedby={describedBy}
          aria-invalid={ariaInvalid}
          onChange={(event) => {
            onChange(event.target.value);
          }}
        />
      ) : (
        <textarea
          id={id}
          data-widget="textarea"
          rows={rows}
          disabled={disabled}
          value={value}
          aria-describedby={describedBy}
          aria-invalid={ariaInvalid}
          onChange={(event) => {
            onChange(event.target.value);
          }}
        />
      )}
      {upload === true ? (
        <MediaUpload
          id={id}
          label={label}
          buttonText="Upload image"
          pickerText="Image file"
          accept={IMAGE_ACCEPT}
          busyText="Uploading…"
          disabled={disabled}
          refuse={imageRefusal}
          refusedStatuses={[413, 415]}
          failedText={IMAGE_UPLOAD_FAILED}
          onUploaded={(stored) => {
            onChange(stored.url);
          }}
        />
      ) : null}
      {badUrl ? (
        <div id={warningId} className="field-error" role="status">
          {URL_WARNING}
        </div>
      ) : null}
      {errorNodesFor(id, errors)}
    </div>
  );
}

/** The `accept` list of the file picker: the four types the upload accepts (D-48). */
export const IMAGE_ACCEPT = 'image/png,image/jpeg,image/gif,image/webp';

/** The error for a file over the upload limit; the file is not sent. */
export const IMAGE_TOO_LARGE = 'The image is larger than 5 MiB.';

/** The error for a file that is not PNG, JPEG, GIF or WebP; the file is not sent. */
export const IMAGE_WRONG_TYPE = 'Choose a PNG, JPEG, GIF or WebP image.';

/**
 * The error for any failure other than the server refusing the file: a network error, a 5xx, or a
 * proxy answering in the control plane's place. Its `HTTP 502` style message would mean nothing here.
 */
export const IMAGE_UPLOAD_FAILED = 'The upload failed. Try again.';

/** The client check for an image: its type first, then its size. Refused files are not sent. */
export function imageRefusal(file: File): string | undefined {
  if (!isMediaType(file.type)) {
    return IMAGE_WRONG_TYPE;
  }
  if (file.size > MEDIA_MAX_BYTES) {
    return IMAGE_TOO_LARGE;
  }
  return undefined;
}

interface ColorControlProps {
  id: string;
  /** The stored colour. Empty or missing when none is set. */
  value: string;
  errors: readonly FieldError[];
  disabled: boolean;
  onChange: (next: string) => void;
}

/**
 * The colour picker and its hex text box. The text box keeps its own draft: it only writes valid
 * `#rrggbb` and shows a hint until the draft is valid. The draft follows the stored value when that
 * changes from outside.
 */
export function ColorControl(props: ColorControlProps): React.JSX.Element {
  const { id, value, errors, disabled, onChange } = props;
  const hexId = `${id}-hex`;
  const hintId = `${id}-hint`;
  const [draft, setDraft] = useState<string>(value);
  const [previous, setPrevious] = useState<string>(value);
  if (value !== previous) {
    setPrevious(value);
    setDraft(value);
  }
  const valid = HEX.test(draft);
  const describedBy = [hintId, ...errorIdsFor(id, errors)].join(' ');

  return (
    <div className="field">
      <div className="row">
        <label htmlFor={id}>Colour</label>
        <input
          id={id}
          type="color"
          disabled={disabled}
          value={HEX.test(value) ? value.toLowerCase() : '#000000'}
          aria-describedby={describedBy}
          onChange={(event) => {
            onChange(event.target.value);
          }}
        />
        <label htmlFor={hexId}>Colour hex</label>
        <input
          id={hexId}
          type="text"
          disabled={disabled}
          value={draft}
          aria-describedby={describedBy}
          aria-invalid={valid ? undefined : true}
          onChange={(event) => {
            const raw = event.target.value;
            setDraft(raw);
            if (HEX.test(raw)) {
              onChange(raw);
            }
          }}
        />
      </div>
      {valid ? null : (
        <div id={hintId} className="field-help">
          Use #rrggbb
        </div>
      )}
      {errorNodesFor(id, errors)}
    </div>
  );
}

interface CheckboxControlProps {
  id: string;
  label: string;
  checked: boolean;
  errors: readonly FieldError[];
  disabled: boolean;
  onChange: (next: boolean) => void;
}

/** A labelled checkbox with its errors. */
export function CheckboxControl(props: CheckboxControlProps): React.JSX.Element {
  const { id, label, checked, errors, disabled, onChange } = props;
  return (
    <div className="field">
      <div className="row">
        <input
          id={id}
          type="checkbox"
          disabled={disabled}
          checked={checked}
          aria-describedby={errors.length > 0 ? errorIdsFor(id, errors).join(' ') : undefined}
          aria-invalid={errors.length > 0 ? true : undefined}
          onChange={(event) => {
            onChange(event.target.checked);
          }}
        />
        <label htmlFor={id}>{label}</label>
      </div>
      {errorNodesFor(id, errors)}
    </div>
  );
}
