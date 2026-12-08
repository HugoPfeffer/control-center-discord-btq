import type * as React from 'react';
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
}

/** The global document: every top-level field, edited as one draft. */
export function ConfigGlobalTab({
  botId,
  config,
  schema,
  onChanged,
}: ConfigGlobalTabProps): React.JSX.Element {
  const draft = useConfigDraft(config.global, schema, onChanged);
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
