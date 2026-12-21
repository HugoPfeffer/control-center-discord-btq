import type * as React from 'react';
import { useEffect, useRef, useState } from 'react';
import { ApiError, uploadMedia } from '../api/client';
import type { StoredMedia } from '../api/types';

/**
 * The "Upload" button under a media URL input and its hidden file picker (D-48, D-57). It is the
 * one place that POSTs a raw file to `POST /api/v1/media` and maps the answer to the field: a file
 * the client check refuses is not sent; the server's own message shows for the statuses the caller
 * lists in `refusedStatuses`; anything else shows `failedText`. Images and audio both use it.
 */

export interface MediaUploadProps {
  /** Prefix of the picker and error ids; the URL input's id, in practice. */
  id: string;
  /** The field's label; the button's accessible name ends with it. */
  label: string;
  /** The button's visible text, for example "Upload image". */
  buttonText: string;
  /** The picker's accessible name before "for <label>", for example "Image file". */
  pickerText: string;
  /** The picker's `accept` list. */
  accept: string;
  /** The text shown while the server works, for example "Uploading…" or "Converting…". */
  busyText: string;
  disabled: boolean;
  /** The client check: the message for a file that must not be sent, or undefined to send it. */
  refuse: (file: File) => string | undefined;
  /** Statuses whose server message is shown as the error (the control plane's own reason). */
  refusedStatuses: readonly number[];
  /** The error for any other failure: a network error, a 5xx, or a proxy's answer. */
  failedText: string;
  /** Called with the stored file, as if its URL had been typed. */
  onUploaded: (stored: StoredMedia) => void;
}

export function MediaUpload(props: MediaUploadProps): React.JSX.Element {
  const { id, label, buttonText, pickerText, accept, busyText, disabled, refuse } = props;
  const { refusedStatuses, failedText, onUploaded } = props;
  const fileId = `${id}-file`;
  const errorId = `${id}-upload-error`;
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);
  const fileRef = useRef<HTMLInputElement>(null);
  // The write uses the latest callback and disabled flag, so edits made during the upload are kept.
  const latest = useRef({ disabled, onUploaded });
  const mounted = useRef(false);
  useEffect(() => {
    latest.current = { disabled, onUploaded };
  });
  useEffect(() => {
    mounted.current = true;
    return (): void => {
      mounted.current = false;
    };
  }, []);

  const choose = async (file: File): Promise<void> => {
    setError(undefined);
    const refusal = refuse(file);
    if (refusal !== undefined) {
      setError(refusal);
      return;
    }
    setUploading(true);
    try {
      const stored = await uploadMedia(file);
      if (mounted.current && !latest.current.disabled) {
        latest.current.onUploaded(stored);
      }
    } catch (caught: unknown) {
      const refused = caught instanceof ApiError && refusedStatuses.includes(caught.status);
      setError(refused ? caught.message : failedText);
    } finally {
      setUploading(false);
    }
  };

  return (
    <>
      <div className="row">
        <button
          type="button"
          className="btn btn-small"
          disabled={disabled || uploading}
          aria-busy={uploading ? true : undefined}
          aria-describedby={error === undefined ? undefined : errorId}
          onClick={() => {
            fileRef.current?.click();
          }}
        >
          {buttonText} <span className="sr">{`for ${label}`}</span>
        </button>
        {uploading ? (
          <span className="field-help" role="status">
            {busyText}
          </span>
        ) : null}
        <input
          ref={fileRef}
          id={fileId}
          type="file"
          accept={accept}
          hidden
          aria-label={`${pickerText} for ${label}`}
          disabled={disabled || uploading}
          onChange={(event) => {
            const file = event.target.files?.[0];
            // Cleared so that choosing the same file again fires a change.
            event.target.value = '';
            if (file !== undefined) {
              void choose(file);
            }
          }}
        />
      </div>
      {error === undefined ? null : (
        <div id={errorId} className="field-error" role="alert">
          {error}
        </div>
      )}
    </>
  );
}
