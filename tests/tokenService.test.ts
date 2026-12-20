import { describe, expect, it } from 'vitest';
import { facebookTargets, fbSignInLeftText } from '../src/accounts/facebookApi';
import { parseServiceTargets } from '../src/accounts/tokenService';
import worker, { TokenVault, __setFetchForTests, type TokenEnv, type VaultStore } from '../backend/token-service/worker';

describe('long-lived Facebook targets', () => {
  it('Page token from a long-lived user token carries no expiry', async () => {
    const answers: unknown[] = [
      { id: 'U1', name: 'Moosa' },
      { data: [{ id: 'P1', name: 'Club', access_token: 'ptok' }] },
      { data: [{ permission: 'pages_read_user_content', status: 'granted' }, { permission: 'pages_manage_engagement', status: 'granted' }] },
    ];
    const f = (async () => new Response(JSON.stringify(answers.shift()))) as typeof fetch;
    const { targets } = await facebookTargets('longtok', f, Date.now() + 60 * 86400_000, true);
    expect(targets[0]).toMatchObject({ kind: 'page', tokenKind: 'page-long-lived' });
    expect(targets[0].expiresAt).toBeUndefined();
    expect(fbSignInLeftText(targets[0])).toContain('expire nahi');
    expect(targets[1]).toMatchObject({ kind: 'profile', tokenKind: 'user-long-lived' });
  });

  it('service targets are validated and Pages come first', () => {
    const list = parseServiceTargets([
      { id: 'U1', name: 'Moosa', kind: 'profile', token: 'utok', tokenKind: 'user-long-lived', expiresAt: 123 },
      { id: 'P1', name: 'Club', kind: 'page', token: 'ptok', tokenKind: 'page-long-lived' },
      { id: '', name: 'bad', kind: 'page', token: 'x' },
      'junk',
    ]);
    expect(list.map((t) => t.id)).toEqual(['P1', 'U1']);
    expect(list[0].expiresAt).toBeUndefined();
  });
});

describe('token service worker', () => {
  const key = Buffer.alloc(32, 7).toString('base64');
  function fakeEnv() {
    const store = new Map<string, unknown>();
    const vaultStore: VaultStore = {
      get: async (k) => store.get(k) as never,
      put: async (k, v) => { store.set(k, v); },
      deleteAll: async () => { store.clear(); },
    };
    let vault: TokenVault;
    const env: TokenEnv = {
      META_APP_ID: 'app', META_APP_SECRET: 'secret', GOOGLE_WEB_CLIENT_ID: 'web', GOOGLE_CLIENT_SECRET: 'gsecret',
      TOKEN_ENCRYPTION_KEY: key,
      VAULT: { idFromName: (n) => n, get: () => ({ fetch: (r: Request) => vault.fetch(r) }) },
    };
    vault = new TokenVault({ storage: vaultStore }, env);
    return { env, store };
  }
  const post = (path: string, body: unknown) => new Request(`https://tokens.example${path}`, { method: 'POST', body: JSON.stringify(body) });

  it('exchanges Facebook short login for non-expiring Page token', async () => {
    const seen: string[] = [];
    const bodies: string[] = [];
    __setFetchForTests((async (url: string, init?: RequestInit) => {
      seen.push(url);
      bodies.push(String(init?.body ?? ''));
      if (url.includes('/oauth/access_token')) return new Response(JSON.stringify({ access_token: 'longtok', expires_in: 5184000 }));
      if (url.includes('/me/accounts')) return new Response(JSON.stringify({ data: [{ id: 'P1', name: 'Club', access_token: 'ptok' }] }));
      if (url.includes('/me/permissions')) return new Response(JSON.stringify({ data: [] }));
      return new Response(JSON.stringify({ id: 'U1', name: 'Moosa' }));
    }) as typeof fetch);
    const { env } = fakeEnv();
    const r = await worker.fetch(post('/v1/facebook/exchange', { shortLivedToken: 'shorttok' }), env);
    const json = (await r.json()) as { targets: Record<string, unknown>[] };
    expect(r.status).toBe(200);
    expect(json.targets[0]).toMatchObject({ kind: 'page', tokenKind: 'page-long-lived' });
    expect(json.targets[0].expiresAt).toBeUndefined();
    // Issue 8: secrets/tokens travel in POST bodies, never provider URLs.
    expect(seen[0]).not.toContain('shorttok');
    expect(bodies[0]).toContain('fb_exchange_token=shorttok');
  });

  it('stores YouTube refresh token encrypted and mints access silently', async () => {
    __setFetchForTests((async (_url: string, init?: RequestInit) => {
      const body = String(init?.body ?? '');
      if (body.includes('grant_type=authorization_code')) return new Response(JSON.stringify({ access_token: 'a1', refresh_token: 'refresh-xyz', scope: 'https://www.googleapis.com/auth/youtube', expires_in: 3600 }));
      if (body.includes('grant_type=refresh_token')) return new Response(JSON.stringify({ access_token: 'a2', expires_in: 3600 }));
      return new Response('{}');
    }) as typeof fetch);
    const { env, store } = fakeEnv();
    const cred = { deviceId: 'a'.repeat(32), deviceSecret: 'b'.repeat(64) };
    expect((await worker.fetch(post('/v1/youtube/enroll', { serverAuthCode: 'code', ...cred }), env)).status).toBe(200);
    expect(JSON.stringify([...store.values()])).not.toContain('refresh-xyz');
    const access = await worker.fetch(post('/v1/youtube/access', cred), env);
    expect(((await access.json()) as { accessToken: string }).accessToken).toBe('a2');
    const wrong = await worker.fetch(post('/v1/youtube/access', { ...cred, deviceSecret: 'c'.repeat(64) }), env);
    expect(wrong.status).toBe(401);
    expect((await worker.fetch(post('/v1/youtube/revoke', cred), env)).status).toBe(200);
    expect(store.size).toBe(0);
  });
});
