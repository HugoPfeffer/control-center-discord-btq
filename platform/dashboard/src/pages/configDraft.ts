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

/** Whether two documents agree on one top-level key. A key absent from both agrees. */
function sameKey(a: Doc, b: Doc, key: string): boolean {
  const inA = Object.hasOwn(a, key);
  const inB = Object.hasOwn(b, key);
  if (!inA || !inB) return !inA && !inB;
  return deepEqual(a[key], b[key]);
}

/** The top-level keys whose value differs between two documents. */
export function changedKeys(a: Doc, b: Doc): string[] {
  const names = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...names].filter((key) => !sameKey(a, b, key));
}

/** The top-level key a JSON pointer such as `/greeting` or `/mode/0` starts in. */
export function pointerKey(pointer: string): string {
  const first = pointer.split('/')[1] ?? '';
  return first.replace(/~1/g, '/').replace(/~0/g, '~');
}

/** The value a JSON pointer such as `/embed/title` or `/adjustments/1/reason` reaches, or undefined. */
export function valueAtPointer(doc: Doc, pointer: string): unknown {
  let current: unknown = doc;
  for (const raw of pointer.split('/').slice(1)) {
    const key = raw.replace(/~1/g, '/').replace(/~0/g, '~');
    if (typeof current !== 'object' || current === null || !Object.hasOwn(current, key)) {
      return undefined;
    }
    current = (current as Record<string, unknown>)[key];
  }
  return current;
}

export interface RebaseResult {
  draft: Doc;
  /** True when a key the user edited also changed on the server. */
  conflict: boolean;
}

/**
 * Three-way merge of one document when the server document changed under a draft.
 * `base` is the server document the draft was made from, `draft` holds the user's edits and
 * `server` is the document the server now holds. A top-level key the user did not edit takes the
 * server's state (value, or absence). A key the user edited keeps the draft's state.
 */
export function rebaseDraft(base: Doc, draft: Doc, server: Doc): RebaseResult {
  const keys = new Set([...Object.keys(base), ...Object.keys(draft), ...Object.keys(server)]);
  const merged: Doc = {};
  let conflict = false;
  for (const key of keys) {
    const edited = !sameKey(base, draft, key);
    if (edited && !sameKey(base, server, key)) conflict = true;
    const source = edited ? draft : server;
    if (Object.hasOwn(source, key)) merged[key] = source[key];
  }
  return { draft: merged, conflict };
}

/** What a save produced: the new version, or the 400 field errors, or another failure's message. */
export type SaveOutcome =
  { ok: true; version: number } | { ok: false; errors: FieldError[]; message: string };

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
  /** How many top-level keys differ from the saved document. */
  changedCount: number;
  /** Edits were kept over a server change to the same fields. Cleared when the draft is clean. */
  conflict: boolean;
  setDraft: (next: Doc) => void;
  discard: () => void;
  /** Sends `send`; on success the draft becomes the new baseline. Resolves to the outcome. */
  commit: (next: Doc, send: () => Promise<number>) => Promise<SaveOutcome>;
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
 * A draft of one document. `base` is the baseline edits are compared with, `seen` is the last
 * server document this hook has looked at. Only a change in `seen` brings server data in, and it is
 * merged with the draft so that untouched fields follow the server and edited fields are kept.
 * A successful save moves `base` but not `seen`, so the form keeps the saved values until the
 * server reports them.
 */
export function useConfigDraft(
  server: Doc,
  schema: ConfigSchema,
  onChanged: () => void,
): ConfigDraft {
  const [base, setBase] = useState<Doc>(server);
  const [seen, setSeen] = useState<Doc>(server);
  const [draft, setDraftState] = useState<Doc>(server);
  const [conflict, setConflict] = useState(false);
  const [status, setStatus] = useState<SaveStatus>(IDLE);

  // Adopt a changed server document during render (React's "storing information from previous
  // renders" pattern). Repeated renders with the same server document do nothing.
  if (!deepEqual(server, seen)) {
    const rebased = rebaseDraft(base, draft, server);
    setSeen(server);
    setBase(server);
    setDraftState(rebased.draft);
    setConflict(rebased.conflict && !deepEqual(rebased.draft, server));
  }

  const clearStatus = (): void => {
    setStatus((previous) => ({
      ...previous,
      errors: [],
      failure: null,
      savedVersion: null,
    }));
  };

  /**
   * An edit clears the server error of each field whose value it changed, and only those: an error
   * on a sibling field inside the same object stays. The failure message goes with the last of
   * them, so a failed save reads as failed only while one of its fields still has an error. The
   * saved-version line goes on any edit.
   */
  const setDraft = (next: Doc): void => {
    const previousDraft = draft;
    setDraftState(next);
    if (deepEqual(next, base)) setConflict(false);
    setStatus((previous) => {
      const errors = previous.errors.filter((error) =>
        deepEqual(valueAtPointer(previousDraft, error.path), valueAtPointer(next, error.path)),
      );
      return {
        ...previous,
        errors,
        failure: errors.length > 0 ? previous.failure : null,
        savedVersion: null,
      };
    });
  };

  const discard = (): void => {
    setDraftState(base);
    setConflict(false);
    clearStatus();
  };

  const commit = async (next: Doc, send: () => Promise<number>): Promise<SaveOutcome> => {
    const restart = restartRequiredChanges(schema, next, base).length > 0;
    setStatus((previous) => ({ ...previous, saving: true, errors: [], failure: null }));
    try {
      const version = await send();
      setBase(next);
      setDraftState(next);
      setConflict(false);
      setStatus((previous) => ({
        ...previous,
        saving: false,
        savedVersion: version,
        restartPending: previous.restartPending || restart,
      }));
      onChanged();
      return { ok: true, version };
    } catch (error: unknown) {
      const errors = error instanceof ApiError && error.status === 400 ? error.details : [];
      setStatus((previous) => ({ ...previous, saving: false, errors, failure: error }));
      const message = error instanceof Error ? error.message : 'unexpected error';
      return { ok: false, errors, message };
    }
  };

  const clearRestart = (): void => {
    setStatus((previous) => ({ ...previous, restartPending: false }));
  };

  return {
    draft,
    dirty: !deepEqual(draft, base),
    changedCount: changedKeys(draft, base).length,
    conflict,
    setDraft,
    discard,
    commit,
    status,
    clearRestart,
  };
}
