import { describe, expect, it, vi } from 'vitest';

// The secret modules touch the phone secure store at import time; in tests
// an in-memory stand-in is enough (the exchange logic is what is pinned).
vi.mock('expo-secure-store', () => {
  const store = new Map<string, string>();
  return {
    getItemAsync: async (k: string) => store.get(k) ?? null,
    setItemAsync: async (k: string, v: string) => { store.set(k, v); },
    deleteItemAsync: async (k: string) => { store.delete(k); },
  };
});
vi.mock('react-native', () => ({ Platform: { OS: 'android' } }));
/* eslint-disable import/first -- mocks above must register before these imports */
import { exchangeFacebookLongLived, facebookTargets, fbSignInLeftText, isFacebookLongLivedExpiry } from '../src/accounts/facebookApi';
import { readFileSync } from 'node:fs';
import { cleanFbAppSecret, looksLikeFbAppSecret } from '../src/accounts/fbAppSecret';
import { cleanGoogleSecret, exchangeGoogleAuthCode, looksLikeGoogleSecret, mintYouTubeAccessToken } from '../src/accounts/googleRefresh';

const jsonRes = (body: unknown, ok = true, status = 200) =>
  new Response(JSON.stringify(body), { status: ok ? status : status, headers: { 'Content-Type': 'application/json' } });

describe('Facebook long-lived exchange (in-app, Settings secret)', () => {
  it('exchanges via POST body — secret never in the URL — and stamps ~60 days', async () => {
    let seenUrl = '';
    let seenBody = '';
    const f = (async (url: string, init?: RequestInit) => {
      seenUrl = String(url);
      seenBody = String(init?.body ?? '');
      return jsonRes({ access_token: 'longtok', token_type: 'bearer', expires_in: 5184000 });
    }) as typeof fetch;
    const secret = 'a'.repeat(32);
    const before = Date.now();
    const r = await exchangeFacebookLongLived('shorttok', secret, f);
    expect(r.token).toBe('longtok');
    expect(r.expiresAt).toBeGreaterThanOrEqual(before + 5184000 * 1000);
    expect(seenUrl).not.toContain(secret);
    expect(seenBody).toContain('grant_type=fb_exchange_token');
    expect(seenBody).toContain(`client_secret=${secret}`);
  });

  it('scrubs the secret out of error text', async () => {
    const secret = 'b'.repeat(32);
    const f = (async () => jsonRes({ error: { code: 101, message: `bad secret ${secret} here` } }, false, 400)) as typeof fetch;
    await expect(exchangeFacebookLongLived('shorttok', secret, f)).rejects.toThrow(/•••/);
    await expect(exchangeFacebookLongLived('shorttok', secret, f)).rejects.not.toThrow(secret);
  });

  it('Page tokens read with the long token have no expiry; profile shows days', async () => {
    const f = (async (url: string) => {
      const u = String(url);
      if (u.includes('/me/accounts')) return jsonRes({ data: [{ id: 'p1', name: 'Page One', access_token: 'pagetok' }] });
      if (u.includes('/me/permissions')) return jsonRes({ data: [] });
      return jsonRes({ id: 'me1', name: 'Me' });
    }) as typeof fetch;
    const expiresAt = Date.now() + 60 * 24 * 3600 * 1000;
    const { targets } = await facebookTargets('longtok', f, expiresAt, true);
    const page = targets.find((t) => t.kind === 'page');
    const profile = targets.find((t) => t.kind === 'profile');
    expect(page?.tokenKind).toBe('page-long-lived');
    expect(page?.expiresAt).toBeUndefined();
    expect(fbSignInLeftText(page!)).toContain('expire nahi');
    expect(profile?.tokenKind).toBe('user-long-lived');
    expect(fbSignInLeftText(profile!)).toContain('din baqi');
  });

  it('secret shape: 32 hex, copy noise healed', () => {
    expect(looksLikeFbAppSecret('0123456789abcdef0123456789abcdef')).toBe(true);
    expect(looksLikeFbAppSecret('  "0123456789abcdef0123456789abcdef" ')).toBe(true);
    expect(cleanFbAppSecret(' ab cd ')).toBe('abcd');
    expect(looksLikeFbAppSecret('not-a-secret')).toBe(false);
    expect(looksLikeFbAppSecret('')).toBe(false);
  });
});

describe('YouTube long sign-in (in-app, Settings secret)', () => {
  it('exchanges the auth code for a refresh token via POST body', async () => {
    let seenUrl = '';
    let seenBody = '';
    const f = (async (url: string, init?: RequestInit) => {
      seenUrl = String(url);
      seenBody = String(init?.body ?? '');
      return jsonRes({ access_token: 'at', refresh_token: 'rt', expires_in: 3600 });
    }) as typeof fetch;
    const secret = 'GOCSPX-testsecret123456';
    const r = await exchangeGoogleAuthCode('code123', secret, f);
    expect(r.refreshToken).toBe('rt');
    expect(seenUrl).not.toContain(secret);
    expect(seenBody).toContain('grant_type=authorization_code');
    expect(seenBody).toContain('code=code123');
  });

  it('mints a fresh access token from the refresh token', async () => {
    const f = (async (_url: string, init?: RequestInit) => {
      expect(String(init?.body ?? '')).toContain('grant_type=refresh_token');
      return jsonRes({ access_token: 'fresh', expires_in: 3600 });
    }) as typeof fetch;
    await expect(mintYouTubeAccessToken('rt', 'GOCSPX-testsecret123456', f)).resolves.toBe('fresh');
  });

  it('invalid_grant reads as expired (reconnect), secret scrubbed', async () => {
    const secret = 'GOCSPX-testsecret123456';
    const f = (async () => jsonRes({ error: 'invalid_grant', error_description: `Token revoked ${secret}` }, false, 400)) as typeof fetch;
    await expect(mintYouTubeAccessToken('rt', secret, f)).rejects.toMatchObject({ reason: 'expired' });
    await expect(mintYouTubeAccessToken('rt', secret, f)).rejects.not.toThrow(secret);
  });

  it('secret shape: GOCSPX-… accepted, junk refused', () => {
    expect(looksLikeGoogleSecret('GOCSPX-abcDEF123456_-xyz')).toBe(true);
    expect(cleanGoogleSecret(' "GOCSPX-abc" ')).toBe('GOCSPX-abc');
    expect(looksLikeGoogleSecret('short')).toBe(false);
    expect(looksLikeGoogleSecret('has spaces in it ok?')).toBe(false);
  });
});


describe('Normal Facebook Connect lasts at least 7 days (FAISAL 2026-12-21)', () => {
  it('7-day floor: browser 1-2h token is not long-lived, native ~60d token is', () => {
    const now = Date.now();
    expect(isFacebookLongLivedExpiry(now + 2 * 3600_000, now)).toBe(false);
    expect(isFacebookLongLivedExpiry(now + 6 * 24 * 3600_000, now)).toBe(false);
    expect(isFacebookLongLivedExpiry(now + 7 * 24 * 3600_000, now)).toBe(true);
    expect(isFacebookLongLivedExpiry(now + 60 * 24 * 3600_000, now)).toBe(true);
    expect(isFacebookLongLivedExpiry(undefined, now)).toBe(false);
  });

  it('normal Connect is native-SDK first on every surface; browser is only the no-client-token fallback', () => {
    const auth = readFileSync('src/accounts/auth.ts', 'utf8');
    const connect = auth.slice(auth.indexOf('export async function connectFacebook'));
    expect(connect.indexOf('connectFacebookNative()')).toBeGreaterThan(-1);
    expect(connect.indexOf('connectFacebookNative()')).toBeLessThan(connect.indexOf('openAuthSessionAsync'));
    expect(auth).toContain('logInWithPermissions([...META.scopes])');
    expect(auth).toContain('isFacebookLongLivedExpiry(expiresAt)');
    // Settings, camera Live settings and Live setup all share this one
    // connectFacebook — no surface keeps its own browser-only login.
    for (const f of ['src/team/AccountsCard.tsx', 'src/camera/LiveSetup.tsx']) {
      expect(readFileSync(f, 'utf8')).toContain('connectFacebook()');
    }
    const app = JSON.parse(readFileSync('app.json', 'utf8')) as { expo: { plugins: unknown[] } };
    expect(JSON.stringify(app.expo.plugins)).toContain('react-native-fbsdk-next');
    // The public client token must be configured in BOTH places — runtime
    // config (Settings.setClientToken) and the native plugin (manifest /
    // plist) — and identical, or normal Connect silently falls back to the
    // 1-2 hour browser login (FAISAL supplied it 2026-12-21).
    const configToken = readFileSync('src/accounts/config.ts', 'utf8').match(/clientToken: '([0-9a-f]{32})'/)?.[1];
    expect(configToken).toBeTruthy();
    const fbPlugin = (app.expo.plugins as unknown[]).find(
      (p) => Array.isArray(p) && p[0] === 'react-native-fbsdk-next',
    ) as [string, { clientToken?: string }] | undefined;
    expect(fbPlugin?.[1].clientToken).toBe(configToken);
  });
});


describe('Page token flow restore', () => {
  it('facebookSaved restores Page tokens from the native session, disconnect logs the SDK out', () => {
    const auth = readFileSync('src/accounts/auth.ts', 'utf8');
    const saved = auth.slice(auth.indexOf('export async function facebookSaved'), auth.indexOf('export async function connectFacebook'));
    expect(saved).toContain('getCurrentAccessToken()');
    expect(saved).toContain('facebookTargets(current.accessToken');
    expect(saved).toContain('saveTargets(restored.targets)');
    expect(auth).toContain('facebookSdk().LoginManager.logOut()');
  });
});
