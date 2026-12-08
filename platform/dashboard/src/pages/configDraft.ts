import { useState } from 'react';
import { ApiError } from '../api/client';
import { deepEqual } from '../schema-form/model';
import type { ConfigSchema, FieldError } from '../schema-form/types';

export type Doc = Record<string, unknown>;

/** Top-level properties whose value differs between two documents and whose schema needs a restart. */
export function restartRequiredChanges(schema: ConfigSchema, next: Doc, previous: Doc): string[] {
  const names = new Set([...Object.keys(next), ...Object.keys(previous)]);
  return [...names].filter((name) => {
    if (deepEqual(next[name], previous[name])) return false;
    return schema.properties?.[name]?.['x-restartRequired'] === true;
  });
}

export interface SaveStatus {
  saving: boolean;
  errors: FieldError[];
  failure: unknown;
  savedVersion: number | null;
  restartPending: boolean;
}

export interface ConfigDraft {
  draft: Doc;
  dirty: boolean;
  setDraft: (next: Doc) => void;
  discard: () => void;
  /** Sends `send`; on success the draft becomes the new baseline. Resolves to whether it succeeded. */
  commit: (next: Doc, send: () => Promise<number>) => Promise<boolean>;
  status: SaveStatus;
  clearRestart: () => void;
}

const IDLE: SaveStatus = {
  saving: false,
  errors: [],
  failure: null,
  savedVersion: null,
  restartPending: false,
};

/**
 * A draft of one document. The draft is replaced by server data only while it is not dirty
 * (it equals the baseline it was based on), so polling never overwrites an edit in progress.
 */
export function useConfigDraft(
  server: Doc,
  schema: ConfigSchema,
  onChanged: () => void,
): ConfigDraft {
  const [base, setBase] = useState<Doc>(server);
  const [draft, setDraftState] = useState<Doc>(server);
  const [status, setStatus] = useState<SaveStatus>(IDLE);

  // Adopt new server data during render (React's "storing information from previous renders"
  // pattern). Only a clean draft follows the server.
  if (!deepEqual(server, base)) {
    setBase(server);
    if (deepEqual(draft, base)) setDraftState(server);
  }

  const clearStatus = (): void => {
    setStatus((previous) => ({
      ...previous,
      errors: [],
      failure: null,
      savedVersion: null,
    }));
  };

  const setDraft = (next: Doc): void => {
    setDraftState(next);
    clearStatus();
  };

  const discard = (): void => {
    setDraftState(base);
    clearStatus();
  };

  const commit = async (next: Doc, send: () => Promise<number>): Promise<boolean> => {
    const restart = restartRequiredChanges(schema, next, base).length > 0;
    setStatus((previous) => ({ ...previous, saving: true, errors: [], failure: null }));
    try {
      const version = await send();
      setBase(next);
      setDraftState(next);
      setStatus((previous) => ({
        ...previous,
        saving: false,
        savedVersion: version,
        restartPending: previous.restartPending || restart,
      }));
      onChanged();
      return true;
    } catch (error: unknown) {
      const errors = error instanceof ApiError && error.status === 400 ? error.details : [];
      setStatus((previous) => ({ ...previous, saving: false, errors, failure: error }));
      return false;
    }
  };

  const clearRestart = (): void => {
    setStatus((previous) => ({ ...previous, restartPending: false }));
  };

  return {
    draft,
    dirty: !deepEqual(draft, base),
    setDraft,
    discard,
    commit,
    status,
    clearRestart,
  };
}
