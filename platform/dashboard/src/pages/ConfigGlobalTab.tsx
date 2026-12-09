import type * as React from 'react';
import { useEffect, useRef } from 'react';
import { putGlobalConfig } from '../api/client';
import type { Bot, ConfigView } from '../api/types';
import { SchemaForm } from '../schema-form/SchemaForm';
import type { ConfigSchema } from '../schema-form/types';
import { type SaveOutcome, useConfigDraft } from './configDraft';
import { ConfigSaveBar } from './ConfigSaveBar';

export interface ConfigGlobalTabProps {
  botId: string;
  /** The bot, for the restart hint. Undefined until it has loaded. */
  bot: Bot | undefined;
  config: ConfigView;
  schema: ConfigSchema;
  onChanged: () => void;
  /** Reports whether this tab has unsaved edits, so the tab bar can mark it. */
  onDirtyChange: (dirty: boolean) => void;
}

/** The global document: every top-level field, edited as one draft. */
export function ConfigGlobalTab({
  botId,
  bot,
  config,
  schema,
  onChanged,
  onDirtyChange,
}: ConfigGlobalTabProps): React.JSX.Element {
  const draft = useConfigDraft(config.global, schema, onChanged);
  const formRef = useRef<HTMLDivElement>(null);
  const statusRef = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    onDirtyChange(draft.dirty);
  }, [draft.dirty, onDirtyChange]);
  const save = (): Promise<SaveOutcome> => {
    const doc = draft.draft;
    return draft.commit(doc, () => putGlobalConfig(botId, doc));
  };

  return (
    <div className="stack" ref={formRef}>
      <SchemaForm
        mode="global"
        schema={schema}
        value={draft.draft}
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
      />
    </div>
  );
}
