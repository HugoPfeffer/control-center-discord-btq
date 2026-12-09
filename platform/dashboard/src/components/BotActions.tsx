import type * as React from 'react';
import { useEffect, useRef, useState } from 'react';
import { restartBot, startBot, stopBot } from '../api/client';
import type { Bot } from '../api/types';
import { useAsyncAction } from '../hooks/useAsyncAction';
import { useAnnounce } from './Announcer';
import { beginBotRequest, isBotBusy, useBotBusy } from './botLock';
import { ErrorNote } from './ErrorNote';
import { InlineConfirm } from './InlineConfirm';

export interface BotActionsProps {
  bot: Bot;
  /** Where the actions sit on the page ("head", "table", "restart"); keeps the class names apart, not the behaviour. */
  where: string;
  onChanged: () => void;
}

type Verb = 'start' | 'stop' | 'restart';

const VERBS: Record<Verb, (id: string) => Promise<Bot>> = {
  start: startBot,
  stop: stopBot,
  restart: restartBot,
};

const DONE: Record<Verb, string> = {
  start: 'Started',
  stop: 'Stopped',
  restart: 'Restarted',
};

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : 'unexpected error';
}

/**
 * Start, Stop and Restart for one bot. Stop and Restart ask in place with InlineConfirm; Start does not.
 * Buttons are disabled when the action makes no sense for the state. While a request for the bot is in flight, every
 * BotActions for that bot marks its buttons aria-disabled instead: they stay focusable, so focus is not lost to the
 * body when a confirmed action starts. Each outcome is announced.
 */
export function BotActions({ bot, where, onChanged }: BotActionsProps): React.JSX.Element {
  const announce = useAnnounce();
  const [confirming, setConfirming] = useState<'stop' | 'restart' | null>(null);
  const busy = useBotBusy(bot.id);
  const rootRef = useRef<HTMLDivElement>(null);
  const focusInside = useRef(false);

  const perform = useAsyncAction(async (verb: Verb): Promise<void> => {
    const release = beginBotRequest(bot.id);
    try {
      await VERBS[verb](bot.id);
    } catch (failure: unknown) {
      announce(`Could not ${verb} ${bot.id}: ${messageOf(failure)}`);
      throw failure;
    } finally {
      release();
    }
    announce(`${DONE[verb]} ${bot.id}.`);
    onChanged();
  });

  // A button the state disables loses focus when it is disabled (after a confirmed Stop, say). Move focus to the
  // first enabled action, but only when focus was inside this group and has not left it.
  useEffect(() => {
    const root = rootRef.current;
    if (root === null || !focusInside.current) return;
    const active = document.activeElement;
    const lost =
      active === null ||
      active === document.body ||
      (active instanceof HTMLButtonElement && active.disabled);
    if (!lost) return;
    const next = Array.from(root.querySelectorAll('button')).find((button) => !button.disabled);
    next?.focus();
  }, [bot.state, busy]);

  const unprovisioned = bot.state === 'unprovisioned';
  const canStart = !unprovisioned && bot.state !== 'running' && bot.container !== null;
  const canStop = !unprovisioned && bot.state === 'running';

  const run = (verb: Verb): void => {
    setConfirming(null);
    if (isBotBusy(bot.id)) return;
    void perform.run(verb);
  };

  return (
    <div
      className={`stack bot-actions bot-actions-${where}`}
      ref={rootRef}
      onFocus={() => {
        focusInside.current = true;
      }}
      onBlur={() => {
        focusInside.current = false;
      }}
    >
      <div className="row">
        <button
          type="button"
          className="btn btn-small"
          aria-label={`Start ${bot.id}`}
          disabled={!canStart}
          aria-disabled={busy ? true : undefined}
          onClick={() => {
            if (!busy) run('start');
          }}
        >
          Start
        </button>
        <button
          type="button"
          className="btn btn-small btn-danger"
          aria-label={`Stop ${bot.id}`}
          disabled={!canStop}
          aria-disabled={busy ? true : undefined}
          onClick={() => {
            if (!busy) setConfirming('stop');
          }}
        >
          Stop
        </button>
        <button
          type="button"
          className="btn btn-small"
          aria-label={`Restart ${bot.id}`}
          disabled={!canStop}
          aria-disabled={busy ? true : undefined}
          onClick={() => {
            if (!busy) setConfirming('restart');
          }}
        >
          Restart
        </button>
      </div>
      {confirming === 'stop' ? (
        <InlineConfirm
          question={`Stop ${bot.id}? It goes offline until it is started again.`}
          confirmLabel="Stop"
          danger
          onConfirm={() => {
            run('stop');
          }}
          onCancel={() => {
            setConfirming(null);
          }}
        />
      ) : null}
      {confirming === 'restart' ? (
        <InlineConfirm
          question={`Restart ${bot.id}? It goes offline for a moment.`}
          confirmLabel="Restart"
          onConfirm={() => {
            run('restart');
          }}
          onCancel={() => {
            setConfirming(null);
          }}
        />
      ) : null}
      <ErrorNote error={perform.error} />
    </div>
  );
}
