import type * as React from 'react';
import { restartBot } from '../api/client';
import { ErrorNote } from '../components/ErrorNote';
import { useAsyncAction } from '../hooks/useAsyncAction';
import type { ConfigDraft } from './configDraft';

export interface ConfigSaveBarProps {
  botId: string;
  draft: ConfigDraft;
  onSave: () => void;
  /** Extra controls shown after Discard, such as "Remove all overrides". */
  extra?: React.ReactNode;
}

/** Save and Discard for one draft, with the save result and the restart hint. */
export function ConfigSaveBar({
  botId,
  draft,
  onSave,
  extra,
}: ConfigSaveBarProps): React.JSX.Element {
  const { status } = draft;
  const restart = useAsyncAction(async (): Promise<void> => {
    await restartBot(botId);
    draft.clearRestart();
  });

  return (
    <div className="stack">
      <div className="row">
        <button
          type="button"
          className="btn btn-primary"
          disabled={!draft.dirty || status.saving}
          onClick={onSave}
        >
          Save
        </button>
        <button
          type="button"
          className="btn"
          disabled={!draft.dirty || status.saving}
          onClick={draft.discard}
        >
          Discard changes
        </button>
        {extra}
      </div>
      <ErrorNote error={status.failure} />
      {status.savedVersion === null ? null : (
        <div className="notice" role="status">
          {`Saved as v${String(status.savedVersion)}`}
        </div>
      )}
      {draft.conflict ? (
        <div className="notice notice-warn" role="status">
          The stored configuration changed while you were editing. Your edits are kept; other fields
          were updated.
        </div>
      ) : null}
      {status.restartPending ? (
        <div className="notice notice-warn" role="status">
          <p>Restart required for some changes.</p>
          <button
            type="button"
            className="btn btn-small"
            disabled={restart.pending}
            onClick={() => {
              void restart.run();
            }}
          >
            Restart now
          </button>
          <ErrorNote error={restart.error} />
        </div>
      ) : null}
    </div>
  );
}
