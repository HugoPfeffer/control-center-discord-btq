import { describe, expect, it, vi } from 'vitest';
import { DiscordOAuth } from './oauth.js';

describe('DiscordOAuth', () => {
  const oauth = new DiscordOAuth({
    clientId: 'cid',
    clientSecret: 'csecret',
    redirectUrl: 'https://cc.example/auth/callback',
    secret: 'session-secret-0123456789',
  });

  it('ties state to the nonce cookie', () => {
    const nonce = oauth.newNonce();
    const state = oauth.stateFor(nonce);
    expect(oauth.stateMatches(nonce, state)).toBe(true);
    expect(oauth.stateMatches(oauth.newNonce(), state)).toBe(false);
    expect(oauth.stateMatches(undefined, state)).toBe(false);
    expect(oauth.authorizeUrl(state)).toContain('scope=identify');
    expect(oauth.authorizeUrl(state)).toContain(`state=${state}`);
  });

  it('exchanges the code and reads the user', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ access_token: 'tok' }))
      .mockResolvedValueOnce(Response.json({ id: '42', username: 'hugo' }));
    const o = new DiscordOAuth({
      clientId: 'c',
      clientSecret: 's',
      redirectUrl: 'r',
      secret: 'x'.repeat(16),
      fetchImpl: fetchImpl,
    });
    expect(await o.exchangeCode('code')).toEqual({ id: '42', username: 'hugo' });
    const [, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect((init.body as URLSearchParams).toString()).toContain('grant_type=authorization_code');
  });

  it('fails loudly on a rejected exchange', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response('nope', { status: 400 }));
    const o = new DiscordOAuth({
      clientId: 'c',
      clientSecret: 's',
      redirectUrl: 'r',
      secret: 'x'.repeat(16),
      fetchImpl: fetchImpl,
    });
    await expect(o.exchangeCode('code')).rejects.toThrow(/token exchange failed/);
  });
});
