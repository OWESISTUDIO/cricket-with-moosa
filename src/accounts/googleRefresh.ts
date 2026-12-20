import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import { GOOGLE } from './config';
import { AccountError } from './errors';

/**
 * YouTube long sign-in on-device (FAISAL, 2026-12-20 — same ruling as
 * Facebook): the Google Web client secret is entered by FAISAL in Settings
 * and kept ONLY in this phone's secure store, never hardcoded/in the APK/
 * in chat. At connect, Google's one-time serverAuthCode is exchanged here
 * for a refresh token (also secure-store only); after that a fresh access
 * token is minted silently whenever needed, so the 1-hour access-token
 * expiry never becomes a sign-in prompt mid-match. The refresh token lasts
 * until revoked (Remove revokes the grant and deletes it) — Google may
 * still end it on password change / long disuse, then one reconnect.
 * Web has no secure store, so neither value is ever kept in a browser.
 */
const SECRET_KEY = 'cwm.googleClientSecret';
const REFRESH_KEY = 'cwm.ytRefreshToken';
const useSecure = Platform.OS !== 'web';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';

/** A pasted secret healed of copy noise: whitespace/quotes are never part of it. */
export const cleanGoogleSecret = (value: string): string => value.replace(/\s+/g, '').replace(/^["']+|["']+$/g, '');

/** Google Web client secrets look like GOCSPX-…; accept that shape with slack. */
export const looksLikeGoogleSecret = (value: string): boolean => /^[A-Za-z0-9_-]{16,128}$/.test(cleanGoogleSecret(value));

async function read(key: string): Promise<string | null> {
  if (!useSecure) return null;
  try {
    const raw = await SecureStore.getItemAsync(key);
    return raw && raw.trim() ? raw.trim() : null;
  } catch {
    return null;
  }
}

export async function googleClientSecret(): Promise<string | null> {
  const secret = await read(SECRET_KEY);
  return secret && looksLikeGoogleSecret(secret) ? cleanGoogleSecret(secret) : null;
}

export async function hasGoogleClientSecret(): Promise<boolean> {
  return (await googleClientSecret()) !== null;
}

export async function saveGoogleClientSecret(value: string): Promise<boolean> {
  const secret = cleanGoogleSecret(value);
  if (!useSecure || !looksLikeGoogleSecret(secret)) return false;
  await SecureStore.setItemAsync(SECRET_KEY, secret);
  return true;
}

export async function clearGoogleClientSecret(): Promise<void> {
  if (!useSecure) return;
  await SecureStore.deleteItemAsync(SECRET_KEY).catch(() => undefined);
}

export async function youTubeRefreshToken(): Promise<string | null> {
  return read(REFRESH_KEY);
}

export async function hasYouTubeRefreshToken(): Promise<boolean> {
  return (await youTubeRefreshToken()) !== null;
}

export async function saveYouTubeRefreshToken(token: string): Promise<void> {
  if (!useSecure || !token) return;
  await SecureStore.setItemAsync(REFRESH_KEY, token);
}

export async function clearYouTubeRefreshToken(): Promise<void> {
  if (!useSecure) return;
  await SecureStore.deleteItemAsync(REFRESH_KEY).catch(() => undefined);
}

type Fetch = typeof fetch;

async function postToken(params: Record<string, string>, secret: string, f: Fetch): Promise<Record<string, unknown>> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 20_000);
  try {
    const r = await f(TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(params).toString(),
      signal: ctl.signal,
    });
    const json = (await r.json().catch(() => null)) as Record<string, unknown> | null;
    if (!r.ok || !json || json.error) {
      const detail = typeof json?.error_description === 'string' ? json.error_description : typeof json?.error === 'string' ? json.error : `Google token ${String(r.status)}`;
      // invalid_grant = refresh token/code dead (revoked, password change):
      // that is a reconnect, not a network problem.
      const reason = json?.error === 'invalid_grant' ? 'expired' : r.status >= 500 ? 'network' : 'signin';
      throw new AccountError(reason, detail.split(secret).join('•••'));
    }
    return json;
  } catch (e) {
    if (e instanceof AccountError) throw e;
    throw new AccountError('network', (e instanceof Error ? e.message : 'Google token unreachable').split(secret).join('•••'));
  } finally {
    clearTimeout(timer);
  }
}

/**
 * One-time serverAuthCode -> refresh token. Google only returns a refresh
 * token on the FIRST consent for this account+app; a reconnect after Remove
 * (which revokes) consents afresh and returns one again. Returns null when
 * Google sent none — the caller keeps any refresh token already stored.
 */
export async function exchangeGoogleAuthCode(
  serverAuthCode: string,
  secret: string,
  f: Fetch = fetch,
): Promise<{ refreshToken: string | null; accessToken: string | null }> {
  const json = await postToken(
    { code: serverAuthCode, client_id: GOOGLE.webClientId, client_secret: secret, grant_type: 'authorization_code' },
    secret,
    f,
  );
  return {
    refreshToken: typeof json.refresh_token === 'string' && json.refresh_token ? json.refresh_token : null,
    accessToken: typeof json.access_token === 'string' && json.access_token ? json.access_token : null,
  };
}

/** Fresh YouTube access token from the stored refresh token — no sign-in prompt. */
export async function mintYouTubeAccessToken(refreshToken: string, secret: string, f: Fetch = fetch): Promise<string> {
  const json = await postToken(
    { refresh_token: refreshToken, client_id: GOOGLE.webClientId, client_secret: secret, grant_type: 'refresh_token' },
    secret,
    f,
  );
  if (typeof json.access_token !== 'string' || !json.access_token) {
    throw new AccountError('network', 'Google returned no YouTube token');
  }
  // Google may rotate the refresh token; keep the newest.
  if (typeof json.refresh_token === 'string' && json.refresh_token && json.refresh_token !== refreshToken) {
    await saveYouTubeRefreshToken(json.refresh_token).catch(() => undefined);
  }
  return json.access_token;
}
