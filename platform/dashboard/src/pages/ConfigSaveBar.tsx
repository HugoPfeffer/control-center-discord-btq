import type * as React from 'react';
import { useEffect, useId, useRef, useState } from 'react';
import type { Bot } from '../api/types';
import { BotActions } from '../components/BotActions';
import { ErrorNote } from '../components/ErrorNote';
import { useAnnounce } from '../components/Announcer';
import { fieldId } from '../schema-form/model';
import type { ConfigDraft, SaveOutcome } from './configDraft';

export interface ConfigSaveBarProps {
  draft: ConfigDraft;
  /** Saves the draft and resolves to the outcome. */
  onSave: () => Promise<SaveOutcome>;
  /** The form this bar belongs to. After a failed save, focus moves to its first field with an error. */
  formRef: React.RefObject<HTMLElement | null>;
  /** Focus target for the status text. Owned by the tab, so the tab can also move focus here. */
  statusRef: React.RefObject<HTMLSpanElement | null>;
  /** The bot, for the restart hint's BotActions. */
  bot: Bot | undefined;
  /** Called after a restart, Start or Stop from the hint, so the bot data refreshes. */
  onBotChanged: () => void;
  /** Extra controls shown after Discard, such as "Remove all overrides". */
  extra?: React.ReactNode;
}

interface FocusRequest {
  /** Changes on every request, so a repeated request still moves focus. */
  id: number;
  /** The JSON pointer of the field to focus, or null for the status line. */
  field: string | null;
}

const FOCUSABLE = 'input:not([type="hidden"]), select, textarea, button, [tabindex]';

function count(n: number, word: string): string {
  return `${String(n)} ${word}${n === 1 ? '' : 's'}`;
}

/** Text for the save bar's status line, with the class that colours it. */
export function saveStatus(draft: ConfigDraft): { text: string; className: string } {
  // The failed-save text lasts while its errors do, even when the draft has been reverted.
  const errorCount = new Set(draft.status.errors.map((error) => error.path)).size;
  if (errorCount > 0) {
    const verb = errorCount === 1 ? 'needs' : 'need';
    return {
      text: `Not saved: ${count(errorCount, 'field')} ${verb} attention.`,
      className: 't-red',
    };
  }
  if (draft.dirty) return { text: `${count(draft.changedCount, 'field')} changed`, className: '' };
  if (draft.status.savedVersion !== null) {
    return { text: `Saved as v${String(draft.status.savedVersion)}`, className: 't-mint' };
  }
  return { text: 'No unsaved changes', className: 'muted' };
}

/**
 * Moves focus to the field that carries a server error. SchemaForm builds the id as a scope prefix
 * plus fieldId(pointer), so the field is found by that suffix. A fieldset is not focusable, so its
 * first control takes focus. Returns false when no such field is rendered.
 */
export function focusErrorField(root: HTMLElement | null, pointer: string): boolean {
  if (root === null) return false;
  const suffix = `-${fieldId(pointer)}`;
  const field = Array.from(root.querySelectorAll<HTMLElement>('[id]')).find((element) =>
    element.id.endsWith(suffix),
  );
  if (field === undefined) return false;
  const target = field.matches(FOCUSABLE) ? field : field.querySelector<HTMLElement>(FOCUSABLE);
  if (target === null) return false;
  target.focus();
  return true;
}

/**
 * Save and Discard for one draft, with the status line, the failed-save notice, the restart hint and
 * the conflict notice. Save, Discard and the outcome of each are announced, and focus moves to the
 * status line (or, after a failed save, to the first field with an error).
 */
export function ConfigSaveBar({
  draft,
  onSave,
  formRef,
  statusRef,
  bot,
  onBotChanged,
  extra,
}: ConfigSaveBarProps): React.JSX.Element {
  const announce = useAnnounce();
  const statusId = useId();
  const { status } = draft;
  const statusText = saveStatus(draft);
  // Discard also clears a failed save's errors, so it stays enabled while they remain.
  const nothingToDiscard = !draft.dirty && status.errors.length === 0;
  const pendingRef = useRef(false);
  // Focus moves after the render that follows the outcome: a field is disabled until then.
  const [focusRequest, setFocusRequest] = useState<FocusRequest | null>(null);
  const requestCount = useRef(0);

  const requestFocus = (field: string | null): void => {
    requestCount.current += 1;
    setFocusRequest({ id: requestCount.current, field });
  };

  useEffect(() => {
    if (focusRequest === null) return;
    const moved =
      focusRequest.field !== null && focusErrorField(formRef.current, focusRequest.field);
    if (!moved) statusRef.current?.focus();
  }, [focusRequest, formRef, statusRef]);

  const save = async (): Promise<void> => {
    if (pendingRef.current) return;
    pendingRef.current = true;
    try {
      const outcome = await onSave();
      if (outcome.ok) {
        announce(`Saved as v${String(outcome.version)}`);
        requestFocus(null);
      } else if (outcome.errors.length > 0) {
        const n = new Set(outcome.errors.map((error) => error.path)).size;
        announce(`Not saved: ${count(n, 'field')} ${n === 1 ? 'needs' : 'need'} attention.`);
        requestFocus(outcome.errors[0]?.path ?? null);
      } else {
        announce(`Not saved: ${outcome.message}`);
        requestFocus(null);
      }
    } finally {
      pendingRef.current = false;
    }
  };

  const discard = (): void => {
    draft.discard();
    announce('Changes discarded.');
    requestFocus(null);
  };

  // A fragment, not a wrapper: the bar is sticky, so its containing block must be the whole form
  // panel. A wrapper around the bar would be only as tall as the bar and leave nothing to stick within.
  return (
    <>
      {draft.conflict ? (
        <div className="notice notice-warn" role="status">
          The stored configuration changed while you were editing. Your edits are kept; other fields
          were updated.
        </div>
      ) : null}
      {status.restartPending ? (
        <div className="notice notice-warn" role="status">
          <p>Restart required for some of the saved changes.</p>
          {bot === undefined ? null : (
            <BotActions
              bot={bot}
              where="restart"
              onChanged={() => {
                // The hint unmounts with the focused Restart button, so the status line takes focus first.
                statusRef.current?.focus();
                draft.clearRestart();
                onBotChanged();
              }}
            />
          )}
        </div>
      ) : null}
      <ErrorNote error={status.failure} />
      <div className={draft.dirty ? 'savebar dirty' : 'savebar'}>
        <span
          ref={statusRef}
          id={statusId}
          tabIndex={-1}
          className={`small ${statusText.className}`}
        >
          {statusText.text}
        </span>
        <div className="row">
          <button
            type="button"
            className="btn"
            disabled={nothingToDiscard || status.saving}
            onClick={discard}
          >
            Discard changes
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={!draft.dirty || status.saving}
            onClick={() => {
              void save();
            }}
          >
            Save
          </button>
          {extra}
        </div>
      </div>
    </>
  );
}
