import type * as React from 'react';
import { restartBot, startBot, stopBot } from '../api/client';
import type { Bot } from '../api/types';
import { ConfirmButton } from '../components/ConfirmButton';
import { ErrorNote } from '../components/ErrorNote';
import { useAsyncAction } from '../hooks/useAsyncAction';

export interface BotActionsProps {
  bot: Bot;
  onChanged: () => void;
}

type Verb = 'start' | 'stop' | 'restart';

const VERBS: Record<Verb, (id: string) => Promise<Bot>> = {
  start: startBot,
  stop: stopBot,
  restart: restartBot,
};

const STARTABLE: readonly string[] = ['stopped', 'crash_looping', 'unknown'];

/** Start, Stop and Restart for one bot. Stop and Restart ask for confirmation. */
export function BotActions({ bot, onChanged }: BotActionsProps): React.JSX.Element {
  const perform = useAsyncAction(async (verb: Verb): Promise<void> => {
    await VERBS[verb](bot.id);
    onChanged();
  });

  const locked = bot.state === 'unprovisioned' || perform.pending;
  const canStart = !locked && bot.container !== null && STARTABLE.includes(bot.state);
  const canStop = !locked && bot.state === 'running';

  return (
    <div className="stack">
      <div className="row">
        <button
          type="button"
          className="btn btn-small"
          aria-label={`Start ${bot.id}`}
          disabled={!canStart}
          onClick={() => {
            void perform.run('start');
          }}
        >
          Start
        </button>
        <ConfirmButton
          className="btn btn-small btn-danger"
          confirm={`Stop ${bot.id}? The bot goes offline until it is started again.`}
          disabled={!canStop}
          onConfirm={() => {
            void perform.run('stop');
          }}
        >
          Stop {bot.id}
        </ConfirmButton>
        <ConfirmButton
          className="btn btn-small"
          confirm={`Restart ${bot.id}? The bot goes offline for a moment.`}
          disabled={!canStop}
          onConfirm={() => {
            void perform.run('restart');
          }}
        >
          Restart {bot.id}
        </ConfirmButton>
      </div>
      <ErrorNote error={perform.error} />
    </div>
  );
}
