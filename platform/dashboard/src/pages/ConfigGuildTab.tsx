import type * as React from 'react';
import { useEffect } from 'react';
import { deleteGuildConfig, putGuildConfig } from '../api/client';
import type { ConfigView } from '../api/types';
import { ConfirmButton } from '../components/ConfirmButton';
import { SchemaForm } from '../schema-form/SchemaForm';
import type { ConfigSchema } from '../schema-form/types';
import { useConfigDraft } from './configDraft';
import { ConfigSaveBar } from './ConfigSaveBar';

export interface ConfigGuildTabProps {
  botId: string;
  guildId: string;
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
  config,
  schema,
  onChanged,
  onDirtyChange,
}: ConfigGuildTabProps): React.JSX.Element {
  const stored = config.guilds[guildId] ?? {};
  const draft = useConfigDraft(stored, schema, onChanged);
  useEffect(() => {
    onDirtyChange(draft.dirty);
  }, [draft.dirty, onDirtyChange]);
  const hasStored = Object.keys(stored).length > 0;

  const save = (): void => {
    const doc = draft.draft;
    const send = (): Promise<number> =>
      Object.keys(doc).length > 0
        ? putGuildConfig(botId, guildId, doc)
        : deleteGuildConfig(botId, guildId);
    void draft.commit(doc, send);
  };

  const removeAll = (): void => {
    void draft.commit({}, () => deleteGuildConfig(botId, guildId));
  };

  return (
    <div className="stack">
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
        botId={botId}
        draft={draft}
        onSave={save}
        extra={
          <ConfirmButton
            className="btn btn-danger"
            confirm="Remove all overrides for this server? The bot falls back to the global values."
            disabled={!hasStored || draft.status.saving}
            onConfirm={removeAll}
          >
            Remove all overrides
          </ConfirmButton>
        }
      />
    </div>
  );
}
