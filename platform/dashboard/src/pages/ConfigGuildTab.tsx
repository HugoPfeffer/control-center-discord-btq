import type * as React from 'react';
import { useEffect, useRef, useState } from 'react';
import { deleteGuildConfig, putGuildConfig } from '../api/client';
import type { Bot, ConfigView } from '../api/types';
import { InlineConfirm } from '../components/InlineConfirm';
import { useAnnounce } from '../components/Announcer';
import { SchemaForm } from '../schema-form/SchemaForm';
import type { ConfigSchema } from '../schema-form/types';
import { type SaveOutcome, useConfigDraft } from './configDraft';
import { ConfigSaveBar } from './ConfigSaveBar';

export interface ConfigGuildTabProps {
  botId: string;
  guildId: string;
  /** The bot, for the restart hint. Undefined until it has loaded. */
  bot: Bot | undefined;
  config: ConfigView;
  schema: ConfigSchema;
  onChanged: () => void;
  /** Reports whether this tab has unsaved edits, so the tab bar can mark it. */
  onDirtyChange: (dirty: boolean) => void;
}

/** The override document of one guild, edited as one draft. Unset fields show the global value. */
export function ConfigGuildTab({
  botId,
  guildId,
  bot,
  config,
  schema,
  onChanged,
  onDirtyChange,
}: ConfigGuildTabProps): React.JSX.Element {
  const announce = useAnnounce();
  const stored = config.guilds[guildId] ?? {};
  const draft = useConfigDraft(stored, schema, onChanged);
  const formRef = useRef<HTMLDivElement>(null);
  const statusRef = useRef<HTMLSpanElement>(null);
  const [confirmingRemove, setConfirmingRemove] = useState(false);
  useEffect(() => {
    onDirtyChange(draft.dirty);
  }, [draft.dirty, onDirtyChange]);
  const hasStored = Object.keys(stored).length > 0;

  const save = (): Promise<SaveOutcome> => {
    const doc = draft.draft;
    const send = (): Promise<number> =>
      Object.keys(doc).length > 0
        ? putGuildConfig(botId, guildId, doc)
        : deleteGuildConfig(botId, guildId);
    return draft.commit(doc, send);
  };

  const removeAll = (): void => {
    setConfirmingRemove(false);
    void draft
      .commit({}, () => deleteGuildConfig(botId, guildId))
      .then((outcome) => {
        if (outcome.ok) announce('Overrides removed.');
        statusRef.current?.focus();
      });
  };

  return (
    <div className="stack" ref={formRef}>
      <SchemaForm
        mode="guild"
        schema={schema}
        value={draft.draft}
        inherited={config.global}
        errors={draft.status.errors}
        disabled={draft.status.saving}
        onChange={draft.setDraft}
      />
      <ConfigSaveBar
        draft={draft}
        onSave={save}
        formRef={formRef}
        statusRef={statusRef}
        bot={bot}
        onBotChanged={onChanged}
        extra={
          <>
            <button
              type="button"
              className="btn btn-danger"
              disabled={!hasStored || draft.status.saving}
              onClick={() => {
                setConfirmingRemove(true);
              }}
            >
              Remove all overrides
            </button>
            {confirmingRemove ? (
              <InlineConfirm
                question={`Remove all overrides for this server? The bot falls back to the global values.${draft.dirty ? ' Unsaved changes here will be lost.' : ''}`}
                confirmLabel="Remove"
                danger
                onConfirm={removeAll}
                onCancel={() => {
                  setConfirmingRemove(false);
                }}
              />
            ) : null}
          </>
        }
      />
    </div>
  );
}
