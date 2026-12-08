/** Opaque random session ids in platform.sessions, 7-day expiry. */
import { randomBytes } from 'node:crypto';
import type { SessionRow, Store } from '../db/types.js';

export const SESSION_COOKIE = 'platform_session';
export const SESSION_TTL_MS = 7 * 24 * 60 * 60_000;

export class Sessions {
  constructor(
    private readonly store: Store,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async create(user: { id: string; username: string }): Promise<SessionRow> {
    const created = this.now();
    const row: SessionRow = {
      id: randomBytes(32).toString('base64url'),
      discordUserId: user.id,
      discordUsername: user.username,
      createdAt: created,
      expiresAt: new Date(created.getTime() + SESSION_TTL_MS),
    };
    await this.store.createSession(row);
    return row;
  }

  async resolve(id: string | undefined): Promise<SessionRow | null> {
    if (!id || id.length < 16) return null;
    const row = await this.store.getSession(id);
    if (!row) return null;
    if (row.expiresAt <= this.now()) {
      await this.store.deleteSession(id);
      return null;
    }
    return row;
  }

  async destroy(id: string | undefined): Promise<void> {
    if (id) await this.store.deleteSession(id);
  }
}
