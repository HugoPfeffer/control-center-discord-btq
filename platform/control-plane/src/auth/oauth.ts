/**
 * Discord OAuth2 authorization-code flow with the identify scope only
 * (docs/05-dashboard.md). The state parameter is an HMAC over a nonce held in a
 * short-lived cookie, so a callback can be tied to the browser that started it.
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export interface DiscordUser {
  id: string;
  username: string;
}

export interface OAuthOptions {
  clientId: string;
  clientSecret: string;
  redirectUrl: string;
  secret: string;
  fetchImpl?: typeof fetch;
  apiBase?: string;
}

export class OAuthError extends Error {
  override readonly name = 'OAuthError';
}

export class DiscordOAuth {
  private readonly fetchImpl: typeof fetch;
  private readonly api: string;

  constructor(private readonly o: OAuthOptions) {
    this.fetchImpl = o.fetchImpl ?? fetch;
    this.api = o.apiBase ?? 'https://discord.com/api/v10';
  }

  newNonce(): string {
    return randomBytes(16).toString('hex');
  }

  stateFor(nonce: string): string {
    return createHmac('sha256', this.o.secret).update(nonce).digest('hex');
  }

  stateMatches(nonce: string | undefined, state: string | undefined): boolean {
    if (!nonce || !state) return false;
    const expected = Buffer.from(this.stateFor(nonce));
    const given = Buffer.from(state);
    return expected.length === given.length && timingSafeEqual(expected, given);
  }

  authorizeUrl(state: string): string {
    const params = new URLSearchParams({
      client_id: this.o.clientId,
      redirect_uri: this.o.redirectUrl,
      response_type: 'code',
      scope: 'identify',
      state,
      prompt: 'none',
    });
    return `https://discord.com/oauth2/authorize?${params.toString()}`;
  }

  async exchangeCode(code: string): Promise<DiscordUser> {
    const tokenRes = await this.fetchImpl(`${this.api}/oauth2/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: this.o.clientId,
        client_secret: this.o.clientSecret,
        grant_type: 'authorization_code',
        code,
        redirect_uri: this.o.redirectUrl,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!tokenRes.ok) throw new OAuthError(`token exchange failed: ${String(tokenRes.status)}`);
    const token = (await tokenRes.json()) as { access_token?: string };
    if (!token.access_token) throw new OAuthError('token exchange returned no access token');
    const meRes = await this.fetchImpl(`${this.api}/users/@me`, {
      headers: { authorization: `Bearer ${token.access_token}` },
      signal: AbortSignal.timeout(10_000),
    });
    if (!meRes.ok) throw new OAuthError(`user lookup failed: ${String(meRes.status)}`);
    const me = (await meRes.json()) as { id?: string; username?: string };
    if (!me.id) throw new OAuthError('user lookup returned no id');
    return { id: me.id, username: me.username ?? me.id };
  }
}
