import type * as React from 'react';
import { useState } from 'react';
import { restoreRevision } from '../api/client';
import type { Revision } from '../api/types';
import { useAnnounce } from '../components/Announcer';
import { ErrorNote } from '../components/ErrorNote';
import { InlineConfirm } from '../components/InlineConfirm';
import { TimeAgo } from '../components/TimeAgo';
import { useAsyncAction } from '../hooks/useAsyncAction';

const GLOBAL_SCOPE = '*';

export interface ConfigHistoryTabProps {
  botId: string;
  revisions: Revision[] | undefined;
  error: unknown;
  /** Display name for a guild id: the guild's name when known, else the id. */
  guildName: (guildId: string) => string;
  /** Scopes with unsaved edits in their tab: '*' for the global document, else a guild id. */
  dirtyScopes: ReadonlySet<string>;
  onRestored: () => void;
}

/** Every stored revision, newest first as the server sends them, each restorable as a new revision. */
export function ConfigHistoryTab({
  botId,
  revisions,
  error,
  guildName,
  dirtyScopes,
  onRestored,
}: ConfigHistoryTabProps): React.JSX.Element {
  const announce = useAnnounce();
  const [restored, setRestored] = useState<number | null>(null);
  const [confirming, setConfirming] = useState<number | null>(null);
  const restore = useAsyncAction(async (version: number): Promise<void> => {
    const created = await restoreRevision(botId, version);
    setRestored(created);
    announce(`Restored as v${String(created)}`);
    onRestored();
  });

  const scopeName = (guildId: string): string =>
    guildId === GLOBAL_SCOPE ? 'Global' : guildName(guildId);

  /** A revision with an empty document for a guild removes that guild's overrides. */
  const scopeLabel = (revision: Revision): string => {
    if (revision.guildId === GLOBAL_SCOPE) return 'Global';
    const name = guildName(revision.guildId);
    return Object.keys(revision.document).length === 0 ? `${name} (overrides removed)` : name;
  };

  return (
    <div className="stack">
      <ErrorNote error={error} />
      {restored === null ? null : (
        <div className="notice" role="status">
          {`Restored as v${String(restored)}`}
        </div>
      )}
      <ErrorNote error={restore.error} />
      {revisions?.length === 0 ? <p className="muted">No changes yet.</p> : null}
      {revisions !== undefined && revisions.length > 0 ? (
        <table className="table" aria-label="Configuration history">
          <thead>
            <tr>
              <th>Version</th>
              <th>Scope</th>
              <th>Changed by</th>
              <th>When</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody>
            {revisions.map((revision) => {
              const unsaved = dirtyScopes.has(revision.guildId);
              return (
                <tr key={revision.version}>
                  <td>{`v${String(revision.version)}`}</td>
                  <td>{scopeLabel(revision)}</td>
                  <td>{revision.changedBy}</td>
                  <td>
                    <TimeAgo iso={revision.changedAt} />
                  </td>
                  <td>
                    <div className="stack">
                      <div>
                        <button
                          type="button"
                          className="btn btn-small"
                          // aria-disabled, not disabled: a disabled opener cannot take focus back when the
                          // confirmation closes, so focus would fall to the body.
                          aria-disabled={restore.pending}
                          onClick={() => {
                            if (restore.pending) return;
                            setConfirming(revision.version);
                          }}
                        >
                          Restore
                        </button>
                      </div>
                      {confirming === revision.version ? (
                        <InlineConfirm
                          question={`Restore v${String(revision.version)}?${unsaved ? ` Your unsaved changes to ${scopeName(revision.guildId)} stay on top of the restored version.` : ''}`}
                          confirmLabel="Restore"
                          onConfirm={() => {
                            setConfirming(null);
                            void restore.run(revision.version);
                          }}
                          onCancel={() => {
                            setConfirming(null);
                          }}
                        />
                      ) : null}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      ) : null}
    </div>
  );
}
