import type * as React from 'react';
import { useEffect, useRef, useState } from 'react';
import { fromDiscordJson, toDiscordJson } from './discordJson';
import type { PropertySchema } from '../types';
import type { EmbedValue } from './shape';

/** How long "Copied" stays on the copy button. */
const COPIED_MS = 2000;

interface DiscordJsonPanelProps {
  /** Prefix for the ids of this panel's controls. */
  idBase: string;
  /** The embed property schema, for the import. */
  schema: PropertySchema;
  /** The embed as edited, restricted to the declared keys. */
  embed: EmbedValue;
  now: Date;
  disabled: boolean;
  /** Receives the imported embed value, once per successful import. */
  onImport: (value: Record<string, unknown>) => void;
}

/** The clipboard, when the browser offers one (not on plain HTTP, or in some test environments). */
function clipboardOf(): Clipboard | undefined {
  return navigator.clipboard;
}

/**
 * Discord's JSON for the embed (read only), with Copy and Import. Copy stays enabled when the
 * widget is disabled; Import does not.
 */
export function DiscordJsonPanel(props: DiscordJsonPanelProps): React.JSX.Element {
  const { idBase, schema, embed, now, disabled, onImport } = props;
  const jsonId = `${idBase}-json`;
  const pasteId = `${idBase}-paste`;
  const json = JSON.stringify(toDiscordJson(embed, now), null, 2);
  const jsonRef = useRef<HTMLTextAreaElement>(null);
  const [copied, setCopied] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [pasted, setPasted] = useState('');
  const [importError, setImportError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!copied) {
      return undefined;
    }
    const timer = setTimeout(() => {
      setCopied(false);
    }, COPIED_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [copied]);

  const copy = async (): Promise<void> => {
    const clipboard = clipboardOf();
    if (clipboard !== undefined) {
      try {
        await clipboard.writeText(json);
        setCopied(true);
        return;
      } catch {
        // Refused: fall through and select the text so the user can copy it by hand.
      }
    }
    jsonRef.current?.select();
  };

  const apply = (): void => {
    const result = fromDiscordJson(pasted, schema);
    if (!result.ok) {
      setImportError(result.message);
      setNotice(null);
      return;
    }
    setImportError(null);
    setImportOpen(false);
    setPasted('');
    setNotice(result.ignored.length > 0 ? `Not imported: ${result.ignored.join(', ')}` : null);
    onImport(result.value);
  };

  return (
    <div className="stack embed-json">
      <div className="row">
        <button
          type="button"
          className="btn btn-small"
          onClick={() => {
            void copy();
          }}
        >
          {copied ? 'Copied' : 'Copy JSON'}
        </button>
        <button
          type="button"
          className="btn btn-small"
          disabled={disabled}
          aria-expanded={importOpen}
          onClick={() => {
            setImportOpen(!importOpen);
            setImportError(null);
          }}
        >
          Import JSON
        </button>
      </div>
      <div className="field">
        <label htmlFor={jsonId}>Discord JSON</label>
        <textarea
          id={jsonId}
          data-widget="textarea"
          ref={jsonRef}
          readOnly
          rows={12}
          value={json}
        />
      </div>
      {importOpen ? (
        <div className="stack">
          <div className="field">
            <label htmlFor={pasteId}>Paste Discord JSON</label>
            <textarea
              id={pasteId}
              data-widget="textarea"
              rows={8}
              disabled={disabled}
              value={pasted}
              aria-invalid={importError === null ? undefined : true}
              onChange={(event) => {
                setPasted(event.target.value);
              }}
            />
          </div>
          <div className="row">
            <button
              type="button"
              className="btn btn-small btn-primary"
              disabled={disabled}
              onClick={apply}
            >
              Apply
            </button>
            <button
              type="button"
              className="btn btn-small"
              onClick={() => {
                setImportOpen(false);
                setImportError(null);
                setPasted('');
              }}
            >
              Cancel
            </button>
          </div>
          {importError === null ? null : (
            <div className="field-error" role="alert">
              {importError}
            </div>
          )}
        </div>
      ) : null}
      {notice === null ? null : (
        <div className="notice notice-warn" role="status">
          {notice}
        </div>
      )}
    </div>
  );
}
