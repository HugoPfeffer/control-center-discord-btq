import type * as React from 'react';
import { useEffect, useRef } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import type { Bot, Me } from '../api/types';
import { botTone } from './tones';
import { Icon } from './Icon';

export interface LayoutProps {
  user: Me;
  /** The bot list, polled by App. Undefined until the first load. */
  bots: Bot[] | undefined;
  onLogout: () => void;
  children: React.ReactNode;
}

/**
 * The words that name a bot's state for screen readers, matching what botTone() colours: its health while running,
 * otherwise its state, then the config problem when the config is stale (a failed push, or still on its way).
 */
export function stateWords(bot: Bot): string {
  const status = bot.state === 'running' && bot.health !== null ? bot.health.status : bot.state;
  const words = [status.replaceAll('_', ' ')];
  if (bot.config.stale) {
    words.push(bot.config.lastError !== null ? 'config not applied' : 'config pending');
  }
  return words.join(', ');
}

const navClass = ({ isActive }: { isActive: boolean }): string =>
  isActive ? 'nav-item active' : 'nav-item';

/** True where the sidebar is the horizontally scrolling top bar (860 px and narrower). */
function isStripLayout(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia('(max-width: 860px)').matches;
}

/** Scrolls the top bar sideways just enough to bring one of its links fully into view. */
export function revealInStrip(strip: HTMLElement, item: HTMLElement): void {
  if (!isStripLayout() || strip.scrollWidth <= strip.clientWidth) return;
  const stripBox = strip.getBoundingClientRect();
  const itemBox = item.getBoundingClientRect();
  const left = itemBox.left - stripBox.left + strip.scrollLeft;
  const right = left + itemBox.width;
  const margin = 16;
  if (left < strip.scrollLeft) {
    strip.scrollLeft = Math.max(0, left - margin);
  } else if (right > strip.scrollLeft + strip.clientWidth) {
    strip.scrollLeft = right - strip.clientWidth + margin;
  }
}

/** The shell: a sidebar with Overview, one link per bot and Platform, then the user and Sign out; and the main column. */
export function Layout({ user, bots, onLogout, children }: LayoutProps): React.JSX.Element {
  // The list comes from the network; anything that is not an array is treated as no list.
  const list: Bot[] = Array.isArray(bots) ? bots : [];
  const location = useLocation();
  const sideRef = useRef<HTMLElement>(null);

  // Keep the current page's link visible in the top bar, on arrival and whenever keyboard focus moves onto a link.
  // The bot links arrive with the first poll and push Platform further along the strip, so reveal again then.
  const botsLoaded = bots !== undefined;
  useEffect(() => {
    const strip = sideRef.current;
    const active = strip?.querySelector<HTMLElement>('.nav-item.active');
    if (strip && active) revealInStrip(strip, active);
  }, [location.pathname, botsLoaded]);

  return (
    <div className="shell">
      <aside
        className="side"
        ref={sideRef}
        onFocus={(event) => {
          const strip = sideRef.current;
          const target = event.target;
          if (strip && target instanceof HTMLElement && target.matches('.nav-item')) {
            revealInStrip(strip, target);
          }
        }}
      >
        <div className="brand">
          <span className="brand-mark">
            <Icon name="bot" />
          </span>
          <span>Control Center</span>
        </div>
        <nav className="nav" aria-label="Main">
          <NavLink to="/" end className={navClass}>
            <Icon name="grid" />
            <span>Overview</span>
          </NavLink>
          <div className="nav-label">Bots</div>
          {list.map((bot) => (
            <NavLink key={bot.id} to={`/bots/${bot.id}`} className={navClass}>
              <Icon name="bot" />
              <span>{bot.name}</span>
              <span className={`nav-dot tone-${botTone(bot)}`} aria-hidden="true" />
              <span className="sr">{`, ${stateWords(bot)}`}</span>
            </NavLink>
          ))}
          <div className="nav-label">System</div>
          <NavLink to="/platform" className={navClass}>
            <Icon name="server" />
            <span>Platform</span>
          </NavLink>
        </nav>
        <div className="side-foot">
          <div className="who">
            <span className="who-avatar" aria-hidden="true">
              {user.username.charAt(0).toUpperCase()}
            </span>
            <div>
              <div className="small who-name">{user.username}</div>
              <div className="small muted">Operator</div>
            </div>
          </div>
          <button type="button" className="nav-item" onClick={onLogout}>
            <Icon name="logout" />
            <span>Sign out</span>
          </button>
        </div>
      </aside>
      <main className="main" id="main">
        <div className="main-inner">{children}</div>
      </main>
    </div>
  );
}
