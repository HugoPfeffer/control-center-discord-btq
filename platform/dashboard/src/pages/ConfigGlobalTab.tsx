import type * as React from 'react';
import { useEffect } from 'react';
import { putGlobalConfig } from '../api/client';
import type { ConfigView } from '../api/types';
import { SchemaForm } from '../schema-form/SchemaForm';
import type { ConfigSchema } from '../schema-form/types';
import { useConfigDraft } from './configDraft';
import { ConfigSaveBar } from './ConfigSaveBar';

export interface ConfigGlobalTabProps {
  botId: string;
  config: ConfigView;
  schema: ConfigSchema;
  onChanged: () => void;
  /** Reports whether this tab has unsaved edits, so the tab bar can mark it. */
  onDirtyChange: (dirty: boolean) => void;
}

/** The global document: every top-level field, edited as one draft. */
export function ConfigGlobalTab({
  botId,
  config,
  schema,
  onChanged,
  onDirtyChange,
}: ConfigGlobalTabProps): React.JSX.Element {
  const draft = useConfigDraft(config.global, schema, onChanged);
  useEffect(() => {
    onDirtyChange(draft.dirty);
  }, [draft.dirty, onDirtyChange]);
  const save = (): void => {
    const doc = draft.draft;
    void draft.commit(doc, () => putGlobalConfig(botId, doc));
  };

  return (
    <div className="stack">
      <SchemaForm
        mode="global"
        schema={schema}
        value={draft.draft}
        errors={draft.status.errors}
        disabled={draft.status.saving}
        onChange={draft.setDraft}
      />
      <ConfigSaveBar botId={botId} draft={draft} onSave={save} />
    </div>
  );
}
