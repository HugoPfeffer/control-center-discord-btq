import type * as React from 'react';
import { Fragment, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { getHealthSummary, listBots, resendConfig, restartBot, startBot } from '../api/client';
import type { Bot, HealthSummary } from '../api/types';
import { useAnnounce } from '../components/Announcer';
import { BotActions } from '../components/BotActions';
import { Badge, StatusBadge, type Tone } from '../components/Badge';
import { beginBotRequest, isBotBusy, useBotBusy } from '../components/botLock';
import { Card } from '../components/Card';
import { ErrorNote } from '../components/ErrorNote';
import { HealthLegend, HealthStrip, stripWords } from '../components/HealthStrip';
import { Icon } from '../components/Icon';
import { InlineConfirm } from '../components/InlineConfirm';
import { PageHeader } from '../components/PageHeader';
import { Spinner } from '../components/Spinner';
import { Tile } from '../components/Tile';
import { TimeAgo } from '../components/TimeAgo';
import { useAsyncAction } from '../hooks/useAsyncAction';
import { usePolling } from '../hooks/usePolling';
import {
  bucketsFor,
  deliveryBadgeProps,
  deliveryShortLabel,
  deliveryTone,
  healthOkShare,
  isPrivilegedIntent,
  okShareTone,
  pluralize,
} from './botFormat';
import { type FixKind, type Problem, problems } from './problems';

const TONE_CLASS: Record<Tone, string> = {
  good: 't-mint',
  warn: 't-amber',
  bad: 't-red',
  neutral: 't-muted',
};

const COPY = 'Copy commands';
const COPIED = 'Copied';
const SELECT_BY_HAND = 'Select and copy it by hand';

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : 'unexpected error';
}

/** Start, or Restart behind an in-row confirmation. Shares the busy lock with every other action on the bot. */
function VerbFix({
  botId,
  verb,
  onDone,
}: {
  botId: string;
  verb: 'start' | 'restart';
  onDone: () => void;
}): React.JSX.Element {
  const announce = useAnnounce();
  const busy = useBotBusy(botId);
  const [confirming, setConfirming] = useState(false);

  const perform = useAsyncAction(async (): Promise<void> => {
    const release = beginBotRequest(botId);
    try {
      if (verb === 'start') await startBot(botId);
      else await restartBot(botId);
    } catch (failure: unknown) {
      announce(`Could not ${verb} ${botId}: ${messageOf(failure)}`);
      throw failure;
    } finally {
      release();
    }
    announce(`${verb === 'start' ? 'Started' : 'Restarted'} ${botId}.`);
    onDone();
  });

  const label = verb === 'start' ? 'Start' : 'Restart';
  // The button stays mounted while the confirmation is open, so InlineConfirm can return focus to it.
  return (
    <div className="stack">
      <button
        type="button"
        className={verb === 'start' ? 'btn btn-small' : 'btn btn-small btn-primary'}
        aria-label={`${label} ${botId}`}
        aria-disabled={busy ? true : undefined}
        onClick={() => {
          if (busy) return;
          if (verb === 'restart') setConfirming(true);
          else void perform.run();
        }}
      >
        {label}
      </button>
      {confirming ? (
        <InlineConfirm
          question={`Restart ${botId}? It goes offline for a moment.`}
          confirmLabel="Restart"
          onConfirm={() => {
            setConfirming(false);
            if (!isBotBusy(botId)) void perform.run();
          }}
          onCancel={() => {
            setConfirming(false);
          }}
        />
      ) : null}
      <ErrorNote error={perform.error} />
    </div>
  );
}

/** Sends the stored configuration to the bot again (POST config/push), then refreshes and announces the version. */
function ResendFix({
  botId,
  botName,
  onDone,
}: {
  botId: string;
  botName: string;
  onDone: () => void;
}): React.JSX.Element {
  const announce = useAnnounce();
  const perform = useAsyncAction(async (): Promise<void> => {
    try {
      const version = await resendConfig(botId);
      announce(`Sent v${String(version)} to ${botName} again.`);
    } catch (failure: unknown) {
      announce(`Could not send the configuration to ${botName}: ${messageOf(failure)}`);
      throw failure;
    }
    onDone();
  });
  return (
    <div className="stack">
      <button
        type="button"
        className="btn btn-small btn-primary"
        aria-label={`Send again to ${botId}`}
        disabled={perform.pending}
        onClick={() => {
          void perform.run();
        }}
      >
        Send again
      </button>
      <ErrorNote error={perform.error} />
    </div>
  );
}

/** Copies the command block with the clipboard API; without it, or when it refuses, selects the text for a hand copy. */
function CopyFix({ botId, command }: { botId: string; command: string }): React.JSX.Element {
  const [label, setLabel] = useState(COPY);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(
    () => () => {
      clearTimeout(timer.current);
    },
    [],
  );

  const flash = (text: string): void => {
    setLabel(text);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      setLabel(COPY);
    }, 2000);
  };

  const selectByHand = (): void => {
    const node = document.getElementById(`cmd-${botId}`);
    if (node !== null) {
      const range = document.createRange();
      range.selectNodeContents(node);
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
    }
    flash(SELECT_BY_HAND);
  };

  const onClick = (): void => {
    // The clipboard is missing outside secure contexts, which the type does not admit.
    const clipboard = navigator.clipboard as Clipboard | undefined;
    if (clipboard === undefined) {
      selectByHand();
      return;
    }
    void clipboard.writeText(command).then(
      () => {
        flash(COPIED);
      },
      () => {
        selectByHand();
      },
    );
  };

  return (
    <button
      type="button"
      className="btn btn-small"
      aria-label={`Copy the commands for ${botId}`}
      onClick={onClick}
    >
      {label}
    </button>
  );
}

function ProblemRow({
  problem,
  onChanged,
}: {
  problem: Problem;
  onChanged: () => void;
}): React.JSX.Element {
  const id = problem.botId;
  const fix = (kind: FixKind): React.JSX.Element => {
    switch (kind) {
      case 'restart':
        return <VerbFix key={kind} botId={id} verb="restart" onDone={onChanged} />;
      case 'start':
        return <VerbFix key={kind} botId={id} verb="start" onDone={onChanged} />;
      case 'logs':
        return (
          <Link
            key={kind}
            className="btn btn-small"
            to={`/bots/${encodeURIComponent(id)}/logs`}
            aria-label={`Open logs for ${id}`}
          >
            Open logs
          </Link>
        );
      case 'config':
        return (
          <Link
            key={kind}
            className="btn btn-small"
            to={`/bots/${encodeURIComponent(id)}/config`}
            aria-label={`Open config for ${id}`}
          >
            Open config
          </Link>
        );
      case 'copy':
        return <CopyFix key={kind} botId={id} command={problem.command ?? ''} />;
      case 'resend':
        return <ResendFix key={kind} botId={id} botName={problem.botName} onDone={onChanged} />;
    }
  };
  return (
    <li className="issue">
      <div className="issue-main">
        <Icon
          name={problem.tone === 'neutral' ? 'power' : 'alert'}
          className={TONE_CLASS[problem.tone]}
        />
        <div>
          <div className="row">
            <Link className="bot-link" to={`/bots/${encodeURIComponent(id)}`}>
              {problem.botName}
            </Link>
            <Badge tone={problem.tone}>{problem.tag}</Badge>
          </div>
          <p className="small muted">{problem.text}</p>
          {problem.command === null ? null : (
            <code className="cmd" id={`cmd-${id}`}>
              {problem.command}
            </code>
          )}
        </div>
      </div>
      {problem.fixes.length === 0 ? null : (
        <div className="issue-fix row">{problem.fixes.map((kind) => fix(kind))}</div>
      )}
    </li>
  );
}

function BotRow({
  bot,
  index,
  summary,
  onChanged,
}: {
  bot: Bot;
  index: number;
  summary: HealthSummary | undefined;
  onChanged: () => void;
}): React.JSX.Element {
  const privileged = bot.intents.filter((intent) => isPrivilegedIntent(intent));
  const plain = bot.intents.filter((intent) => !isPrivilegedIntent(intent));
  const buckets = bucketsFor(summary, bot.id);
  const guilds = bot.guildCount === null ? 'no guild data' : pluralize(bot.guildCount, 'guild');
  return (
    <tr>
      <td className="num">{String(index + 1).padStart(2, '0')}</td>
      <td>
        <Link className="bot-link" to={`/bots/${encodeURIComponent(bot.id)}`}>
          {bot.name}
        </Link>
        <div className="small muted">
          <span className="mono">{bot.id}</span> ·{' '}
          {bot.version === null ? 'no version' : `v${bot.version}`} · {guilds}
        </div>
        <div className="row small muted">
          <span>
            Intents: {plain.length === 0 && privileged.length === 0 ? 'none' : plain.join(', ')}
          </span>
          {privileged.map((intent) => (
            <Badge key={intent} tone="warn">
              {intent}
            </Badge>
          ))}
        </div>
      </td>
      <td>
        {bot.health === null ? (
          <span className="muted">no data</span>
        ) : (
          <>
            <StatusBadge value={bot.health.status} />{' '}
            <span className="small muted">
              checked <TimeAgo iso={bot.health.checkedAt} />
            </span>
          </>
        )}
      </td>
      <td>
        {buckets === undefined ? (
          <span className="muted small">No samples yet</span>
        ) : (
          <>
            <HealthStrip buckets={buckets} label={bot.name} compact />
            <div className="small muted">{stripWords(buckets)}</div>
          </>
        )}
      </td>
      <td>
        <StatusBadge value={bot.state} />
      </td>
      <td>
        <Badge tone={deliveryTone(bot)} {...deliveryBadgeProps(bot)}>
          {deliveryShortLabel(bot)}
        </Badge>
      </td>
      <td>
        <BotActions bot={bot} where="table" onChanged={onChanged} />
      </td>
    </tr>
  );
}

function attentionSub(rows: readonly Problem[]): string | undefined {
  if (rows.length === 0) return undefined;
  const count = rows.filter((row) => row.severity > 0).length;
  return count > 0
    ? `${pluralize(count, 'problem')}, worst first`
    : 'Nothing broken; in progress below';
}

export function BotsPage(): React.JSX.Element {
  // The clock behind "last checked" and the onset. Ticks with the 5 s list poll, so it is read outside render.
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => {
      setNowMs(Date.now());
    }, 5000);
    return () => {
      clearInterval(timer);
    };
  }, []);
  const list = usePolling(listBots, 5000, []);
  const summary = usePolling(() => getHealthSummary(), 60_000, []);
  const bots = list.data;
  const health = summary.data;
  const refresh = (): void => {
    void list.refresh();
  };

  const rows = bots === undefined ? [] : problems(bots, health, nowMs);
  const running = bots?.filter((bot) => bot.state === 'running').length ?? 0;
  const unprovisioned = bots?.filter((bot) => bot.state === 'unprovisioned').length ?? 0;
  const total = bots?.length ?? 0;
  const guildInstalls = (bots ?? []).reduce((sum, bot) => sum + (bot.guildCount ?? 0), 0);
  const stale = bots?.filter((bot) => bot.config.stale) ?? [];
  const failed = stale.filter((bot) => bot.config.lastError !== null).length;
  const share = healthOkShare(health);

  return (
    <div className="page">
      <PageHeader title="Overview" sub="Every bot on this VM at a glance" />
      {bots === undefined && list.error === null ? <Spinner label="Loading bots" /> : null}
      <ErrorNote error={list.error} />
      <ErrorNote error={summary.error} />
      {bots?.length === 0 ? (
        <p className="muted">No bots yet. Add one to compose.yaml and deploy.</p>
      ) : null}
      {bots !== undefined && bots.length > 0 ? (
        <div className="grid">
          <Card title="Needs attention" sub={attentionSub(rows)} span={2} keep>
            {rows.length === 0 ? (
              <div className="all-good">
                <Icon name="check" className="t-mint" />
                <div>
                  <strong>All bots healthy</strong>
                  <p className="muted small">
                    Every bot is running, answering health checks and on its latest configuration.
                  </p>
                </div>
              </div>
            ) : (
              <ul className="issues">
                {rows.map((row) => (
                  <ProblemRow key={row.key} problem={row} onChanged={refresh} />
                ))}
              </ul>
            )}
          </Card>

          <Card title="Fleet today" sub="This VM, right now" className="fill">
            <div className="tiles two">
              <Tile
                icon="power"
                tone={running === total ? 'good' : 'warn'}
                value={`${String(running)} / ${String(total)}`}
                label="Bots running"
                note={
                  unprovisioned > 0
                    ? `${String(unprovisioned)} not provisioned`
                    : running < total
                      ? `${String(total - running)} not running`
                      : 'all of them'
                }
              />
              <Tile
                icon="users"
                tone="neutral"
                value={String(guildInstalls)}
                label="Guild installs"
                note={`across ${pluralize(total, 'bot')}`}
              />
              <Tile
                icon="refresh"
                tone={stale.length > 0 ? 'warn' : 'neutral'}
                value={String(stale.length)}
                label="Config not applied"
                note={
                  failed > 0
                    ? `${pluralize(failed, 'push', 'pushes')} failed`
                    : stale.length > 0
                      ? 'applying now'
                      : 'all applied'
                }
              />
              <Tile
                icon="activity"
                tone={okShareTone(share.percent)}
                value={share.percent === null ? '–' : `${share.percent.toFixed(0)}%`}
                label="Health checks ok"
                note={share.percent === null ? 'no samples yet' : 'last 24 h'}
              />
            </div>
          </Card>

          <Card title="Bots" sub="Open a bot for its health, configuration and logs" span={3}>
            <div className="scroll">
              <table className="table">
                <thead>
                  <tr>
                    <th scope="col">#</th>
                    <th scope="col">Bot</th>
                    <th scope="col">Health</th>
                    <th scope="col">24 h</th>
                    <th scope="col">State</th>
                    <th scope="col">Config</th>
                    <th scope="col">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {bots.map((bot, index) => (
                    <BotRow
                      key={bot.id}
                      bot={bot}
                      index={index}
                      summary={health}
                      onChanged={refresh}
                    />
                  ))}
                </tbody>
              </table>
            </div>
          </Card>

          <Card
            title="Last 24 hours"
            sub="Worst health status per 15 minutes, newest on the right"
            span={3}
          >
            <div className="strips">
              {bots.map((bot) => {
                const buckets = bucketsFor(health, bot.id);
                return (
                  <Fragment key={bot.id}>
                    <Link
                      className="bot-link strip-name"
                      to={`/bots/${encodeURIComponent(bot.id)}`}
                    >
                      {bot.name}
                    </Link>
                    <div className="strip-bar">
                      {buckets === undefined ? null : (
                        <HealthStrip buckets={buckets} label={bot.name} compact />
                      )}
                    </div>
                    <span className="strip-words small">
                      {buckets === undefined ? 'No samples yet' : stripWords(buckets)}
                    </span>
                  </Fragment>
                );
              })}
            </div>
            <HealthLegend />
          </Card>
        </div>
      ) : null}
    </div>
  );
}
