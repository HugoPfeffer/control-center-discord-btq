import type * as React from 'react';
import { NavLink } from 'react-router-dom';
import type { Bot } from '../api/types';
import { BotActions } from './BotActions';
import { Icon } from './Icon';
import { StatusBadge } from './Badge';

export interface BotHeaderProps {
  bot: Bot;
  onChanged: () => void;
}

const tabClass = ({ isActive }: { isActive: boolean }): string =>
  isActive ? 'tab tab-active' : 'tab';

/**
 * The header of every bot page: the name, id, version, state and health badges and BotActions, then the pill
 * tabs Overview, Configuration and Logs. An unprovisioned bot has no configuration, so it has no Configuration tab. The name is styled text, not a heading, so the page's h1 stays the only one.
 */
export function BotHeader({ bot, onChanged }: BotHeaderProps): React.JSX.Element {
  return (
    <>
      <section className="card bot-head">
        <div className="bot-head-main">
          <span className="bot-avatar">
            <Icon name="bot" />
          </span>
          <div style={{ minWidth: 0 }}>
            <p className="bot-name">{bot.name}</p>
            <div className="row">
              <span className="mono muted">{bot.id}</span>
              <span className="muted small">version {bot.version ?? 'unknown'}</span>
              <StatusBadge value={bot.state} />
              {bot.health === null ? (
                <span className="muted small">no health data</span>
              ) : (
                <StatusBadge value={bot.health.status} />
              )}
            </div>
          </div>
        </div>
        <BotActions bot={bot} where="head" onChanged={onChanged} />
      </section>
      <nav className="pill-tabs" aria-label={`${bot.name} sections`}>
        <NavLink to={`/bots/${bot.id}`} end className={tabClass}>
          Overview
        </NavLink>
        {bot.state === 'unprovisioned' ? null : (
          <NavLink to={`/bots/${bot.id}/config`} className={tabClass}>
            Configuration
          </NavLink>
        )}
        <NavLink to={`/bots/${bot.id}/logs`} className={tabClass}>
          Logs
        </NavLink>
      </nav>
    </>
  );
}
