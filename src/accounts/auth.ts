import { GoogleSignin, isSuccessResponse } from '@react-native-google-signin/google-signin';
import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import * as WebBrowser from 'expo-web-browser';
import { Platform } from 'react-native';
import { GOOGLE, META, META_GRAPH_VERSION } from './config';
import { AccountError, googleSignInDetail } from './errors';
import { chunkFbTargets, exchangeFacebookLongLived, facebookTargets, isFacebookLongLivedExpiry, isFbTargetExpired, revokeFacebookPermissions, type FacebookTargetsResult, type FbTarget } from './facebookApi';
import { facebookAppSecret } from './fbAppSecret';
import { clearYouTubeRefreshToken, exchangeGoogleAuthCode, googleClientSecret, hasGoogleClientSecret, hasYouTubeRefreshToken, mintYouTubeAccessToken, saveYouTubeRefreshToken, youTubeRefreshToken } from './googleRefresh';
import { enrollYouTubeViaService, exchangeFacebookViaService, revokeYouTubeViaService, tokenServiceConfigured, youTubeAccessViaService, type DeviceCredential } from './tokenService';

/* ---------------------------------------------------------------------------------------------
 * YouTube: the phone's own Google sign-in. Google keeps the login; we only ask for a fresh token.
 * ------------------------------------------------------------------------------------------- */

let configuredOffline: boolean | null = null;
let offlineWanted = tokenServiceConfigured();
function google(): typeof GoogleSignin {
  if (configuredOffline !== offlineWanted) {
    // offlineAccess only when the serverAuthCode has somewhere safe to go:
    // our token service, or this phone's secure store via the Google client
    // secret FAISAL entered in Settings (googleRefresh.ts). Asking Google
    // for offline access with nowhere safe would widen consent for nothing.
    // Re-configure when the secret is saved/removed after first use.
    GoogleSignin.configure({ webClientId: GOOGLE.webClientId, scopes: GOOGLE.scopes, offlineAccess: offlineWanted });
    configuredOffline = offlineWanted;
  }
  return GoogleSignin;
}

/** Re-read whether offline access can be used (secret saved since last time). */
async function ensureGoogleConfig(): Promise<void> {
  offlineWanted = tokenServiceConfigured() || (await hasGoogleClientSecret().catch(() => false));
  google();
}

/** Settings line: is the long YouTube sign-in armed (secret saved / refresh token held)? */
export async function youTubeLongSignIn(): Promise<{ secret: boolean; refresh: boolean }> {
  return { secret: await hasGoogleClientSecret().catch(() => false), refresh: await hasYouTubeRefreshToken().catch(() => false) };
}

const DEVICE_CRED = 'cwm.tokenDevice';
/** Random per-install credential binding this phone to its stored YouTube refresh token. */
async function deviceCredential(create = false): Promise<DeviceCredential | null> {
  try {
    const raw = await SecureStore.getItemAsync(DEVICE_CRED);
    const parsed = raw ? (JSON.parse(raw) as Partial<DeviceCredential>) : null;
    if (parsed?.deviceId && parsed.deviceSecret) return { deviceId: parsed.deviceId, deviceSecret: parsed.deviceSecret };
  } catch { /* fall through */ }
  if (!create) return null;
  const cred = { deviceId: Crypto.randomUUID().replace(/-/g, ''), deviceSecret: Crypto.randomUUID().replace(/-/g, '') + Crypto.randomUUID().replace(/-/g, '') };
  await SecureStore.setItemAsync(DEVICE_CRED, JSON.stringify(cred));
  return cred;
}

/** The connected Google account's email, or null. */
export async function youTubeAccount(): Promise<string | null> {
  try {
    const g = google();
    const now = g.getCurrentUser();
    if (now) return now.user.email;
    const s = await g.signInSilently();
    return s.type === 'success' ? s.data.user.email : null;
  } catch {
    return null;
  }
}

/** Opens Google's account chooser and asks for YouTube access. Null when the person backs out. */
export async function connectYouTube(): Promise<string | null> {
  await ensureGoogleConfig();
  const g = google();
  try {
    await g.hasPlayServices({ showPlayServicesUpdateDialog: true });
    const r = await g.signIn();
    if (!isSuccessResponse(r)) return null;
    // Long sign-in: swap the one-time code for a refresh token so fresh
    // access tokens come silently and the 1-hour expiry never becomes a
    // sign-in prompt mid-match. Route order: token service (secret
    // server-side) first; else on-device with the client secret FAISAL
    // entered in Settings, refresh token in secure store only. A failure
    // here must not undo a good Google sign-in: silent refresh still applies.
    if (r.data.serverAuthCode) {
      if (tokenServiceConfigured()) {
        const cred = await deviceCredential(true).catch(() => null);
        if (cred) await enrollYouTubeViaService(r.data.serverAuthCode, cred).catch(() => undefined);
      } else {
        const secret = await googleClientSecret().catch(() => null);
        if (secret) {
          const exchanged = await exchangeGoogleAuthCode(r.data.serverAuthCode, secret).catch(() => null);
          // Google returns a refresh token only on first consent; when it
          // sends none, keep the one already stored (Remove + reconnect
          // consents afresh if none is held).
          if (exchanged?.refreshToken) await saveYouTubeRefreshToken(exchanged.refreshToken).catch(() => undefined);
        }
      }
    }
    return r.data.user.email;
  } catch (e) {
    // Issue 9: keep Google's own code (DEVELOPER_ERROR/SHA, network, Play
    // services) so the plain message can name the real reason.
    throw new AccountError('signin', googleSignInDetail(e));
  }
}

export async function disconnectYouTube(): Promise<void> {
  // Remove means remove: drop the server-side refresh token and revoke the
  // Google grant, not just sign out (signOut alone left silent re-entry and
  // a live refresh token behind).
  if (tokenServiceConfigured()) {
    const cred = await deviceCredential().catch(() => null);
    if (cred) await revokeYouTubeViaService(cred).catch(() => undefined);
  }
  await SecureStore.deleteItemAsync(DEVICE_CRED).catch(() => undefined);
  // The on-device refresh token goes too (the Settings secret stays: it is
  // FAISAL's own setting, removed only from its own row).
  await clearYouTubeRefreshToken().catch(() => undefined);
  try { await google().revokeAccess(); } catch { /* already revoked */ }
  try { await google().signOut(); } catch { /* already signed out */ }
}

/**
 * A YouTube access token. With forceRefresh the cached token is thrown away
 * first, so Google mints a new one — ending a live uses this after a 401:
 * getTokens() alone can hand back the same dead token it cached at go-live,
 * and a match of hours (or days) must still end on YouTube (FAISAL).
 */
export async function youTubeToken(forceRefresh = false): Promise<string> {
  const g = google();
  try {
    if (!g.getCurrentUser()) {
      const s = await g.signInSilently();
      if (s.type !== 'success') throw new AccountError('signin');
    }
    if (forceRefresh) {
      const cached = (await g.getTokens().catch(() => null))?.accessToken;
      if (cached) await g.clearCachedAccessToken(cached).catch(() => undefined);
    }
    try {
      return (await g.getTokens()).accessToken;
    } catch {
      // Cached token can be dead while the grant is fine: clear and mint
      // silently once more before giving up — never an interactive prompt
      // from here (this runs mid-live).
      const cached = (await g.getTokens().catch(() => null))?.accessToken;
      if (cached) await g.clearCachedAccessToken(cached).catch(() => undefined);
      return (await g.getTokens()).accessToken;
    }
  } catch (e) {
    // Last resorts mint from a refresh token — on-device first (Settings
    // secret + secure-store refresh token), then our service. This covers
    // Play-services hiccups without asking the scorer to sign in mid-live.
    const secret = await googleClientSecret().catch(() => null);
    const refresh = secret ? await youTubeRefreshToken().catch(() => null) : null;
    if (secret && refresh) {
      try {
        return await mintYouTubeAccessToken(refresh, secret);
      } catch (mintError) {
        // Dead refresh token (revoked/password change): drop it so Settings
        // stops claiming the long sign-in is armed; reconnect re-arms it.
        if (mintError instanceof AccountError && mintError.reason === 'expired') {
          await clearYouTubeRefreshToken().catch(() => undefined);
        }
      }
    }
    if (tokenServiceConfigured()) {
      const cred = await deviceCredential().catch(() => null);
      if (cred) {
        try { return await youTubeAccessViaService(cred); } catch { /* report original */ }
      }
    }
    if (e instanceof AccountError) throw e;
    throw new AccountError('signin', googleSignInDetail(e));
  }
}

/* ---------------------------------------------------------------------------------------------
 * Facebook: NORMAL Connect uses the native Facebook SDK when the Meta
 * client token is configured — Meta issues ~60-day user tokens there
 * (Page tokens then have no expiry), so the sign-in does not die in
 * 1-2 hours and no app secret / long-sign-in step is needed (FAISAL,
 * 2026-12-21: normal sign-in at least 7 days). The browser login below
 * is only the fallback while META.clientToken is empty: its implicit
 * token is the 1-2 hour one. Tokens live in secure storage either way.
 * ------------------------------------------------------------------------------------------- */

/** True when the normal Connect button can use the native Facebook SDK. */
export function facebookNativeLoginConfigured(): boolean {
  return Platform.OS !== 'web' && META.clientToken.trim().length > 0;
}

type FbSdk = {
  AccessToken: { getCurrentAccessToken(): Promise<{ accessToken: string; expirationTime: number; applicationID: string } | null> };
  LoginManager: {
    logInWithPermissions(permissions: string[]): Promise<{ isCancelled?: boolean; error?: string; grantedPermissions?: string[]; declinedPermissions?: string[] }>;
    logOut(): void;
  };
  Settings: {
    setAppID(appID: string): void;
    setClientToken(clientToken: string): void;
    setGraphAPIVersion(version: string): void;
    setAutoLogAppEventsEnabled(enabled: boolean): void;
    setAdvertiserIDCollectionEnabled(enabled: boolean): void;
    initializeSDK(): void;
  };
};

let fbSdkReady = false;
/** Lazy require: the SDK has no web build, and the web bundle must not load it. */
function facebookSdk(): FbSdk {
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- native-only SDK, loaded on demand
  const sdk = require('react-native-fbsdk-next') as FbSdk;
  if (!fbSdkReady) {
    sdk.Settings.setAppID(META.appId);
    sdk.Settings.setClientToken(META.clientToken.trim());
    sdk.Settings.setGraphAPIVersion(META_GRAPH_VERSION);
    sdk.Settings.setAutoLogAppEventsEnabled(false);
    sdk.Settings.setAdvertiserIDCollectionEnabled(false);
    sdk.Settings.initializeSDK();
    fbSdkReady = true;
  }
  return sdk;
}

/**
 * One normal native Connect: Facebook app / native dialog, back with a
 * ~60-day token. Null when the person backs out. A token under the
 * 7-day floor is never stamped long-lived (facebookApi.ts) — it goes
 * through the same exchange routes as a browser token instead.
 */
async function connectFacebookNative(): Promise<FacebookTargetsResult | null> {
  const sdk = facebookSdk();
  const login = await sdk.LoginManager.logInWithPermissions([...META.scopes]);
  if (login.isCancelled) return null;
  if (login.error) throw new AccountError('signin', login.error);
  const current = await sdk.AccessToken.getCurrentAccessToken();
  if (!current?.accessToken || current.applicationID !== META.appId) throw new AccountError('signin');
  const expiresAt = current.expirationTime > 0 ? current.expirationTime : undefined;
  if (isFacebookLongLivedExpiry(expiresAt)) {
    return facebookTargets(current.accessToken, fetch, expiresAt, true);
  }
  return exchangeOrKeepFacebookToken(current.accessToken, expiresAt);
}

/** Short token -> long-lived via token service / Settings secret, else keep it and say so. */
async function exchangeOrKeepFacebookToken(token: string, expiresAt: number | undefined): Promise<FacebookTargetsResult> {
  if (tokenServiceConfigured()) {
    return exchangeFacebookViaService(token).catch(() => facebookTargets(token, fetch, expiresAt));
  }
  const secret = await facebookAppSecret().catch(() => null);
  if (!secret) return facebookTargets(token, fetch, expiresAt);
  return exchangeFacebookLongLived(token, secret)
    .then((long) => facebookTargets(long.token, fetch, long.expiresAt, true))
    .catch(async (e: unknown) => ({
      ...(await facebookTargets(token, fetch, expiresAt)),
      longTokenError: e instanceof Error ? e.message : 'Facebook long sign-in exchange failed',
    }));
}

const FB_TARGETS = 'cwm.fbTargets';
/** Chunked save (issue 52): count key + one key per chunk, each < ~1.8 KB. */
const FB_TARGETS_COUNT = 'cwm.fbTargets.count';
const fbChunkKey = (i: number) => `cwm.fbTargets.${String(i)}`;
export const FB_REDIRECT = `fb${META.appId}://authorize`;

async function readTargets(): Promise<FbTarget[]> {
  try {
    const count = Number(await SecureStore.getItemAsync(FB_TARGETS_COUNT).catch(() => null));
    let parsed: unknown;
    if (Number.isInteger(count) && count > 0 && count <= 200) {
      const parts: unknown[] = [];
      for (let i = 0; i < count; i += 1) {
        const rawChunk = await SecureStore.getItemAsync(fbChunkKey(i));
        const list: unknown = rawChunk ? JSON.parse(rawChunk) : [];
        if (Array.isArray(list)) parts.push(...list);
      }
      parsed = parts;
    } else {
      // Old single-value save (pre-chunking): still readable.
      const raw = await SecureStore.getItemAsync(FB_TARGETS);
      parsed = raw ? JSON.parse(raw) : [];
    }
    // A damaged/old save must not hand back half-targets (no token, no id)
    // that look connected and fail only at go-live.
    const list = (Array.isArray(parsed) ? parsed : []).filter(
      (t): t is FbTarget =>
        !!t && typeof t === 'object' && typeof (t as FbTarget).id === 'string' && !!(t as FbTarget).id && typeof (t as FbTarget).token === 'string' && !!(t as FbTarget).token && typeof (t as FbTarget).name === 'string',
    );
    // Old saves were stored profile-first with no `limited` flag: same order and marking as new ones.
    return [
      ...list.filter((t) => t.kind === 'page'),
      ...list.filter((t) => t.kind !== 'page').map((t) => ({ ...t, limited: t.limited ?? true })),
    ];
  } catch {
    return [];
  }
}

export async function facebookSaved(): Promise<FbTarget[]> {
  const saved = await readTargets();
  // Restore the Page-token flow from the native SDK session: after an
  // update/reinstall the secure-store copy can be gone or expired while
  // Facebook still holds a valid ~60-day session on this phone. Re-read
  // /me/accounts with it so Page tokens (no expiry date) come back
  // without another Connect tap. Only when the saved copy is missing,
  // expired, or a different token — never a Graph call on every read,
  // and never after Remove (disconnect logs the SDK out too).
  if (!facebookNativeLoginConfigured()) return saved;
  try {
    const current = await facebookSdk().AccessToken.getCurrentAccessToken();
    if (!current?.accessToken || current.applicationID !== META.appId) return saved;
    const expiresAt = current.expirationTime > 0 ? current.expirationTime : undefined;
    if (expiresAt !== undefined && expiresAt <= Date.now()) return saved;
    const profile = saved.find((t) => t.kind === 'profile');
    if (profile && profile.token === current.accessToken && !isFbTargetExpired(profile)) return saved;
    const restored = await facebookTargets(current.accessToken, fetch, expiresAt, isFacebookLongLivedExpiry(expiresAt));
    if (!restored.targets.length) return saved;
    await saveTargets(restored.targets);
    return restored.targets;
  } catch {
    return saved;
  }
}

/** Logs in through Facebook, then lists Pages first and the profile last. Null when the person backs out. */
export async function connectFacebook(): Promise<FacebookTargetsResult | null> {
  // Normal route first: native SDK (~60-day sign-in, no secret). Only a
  // missing client token falls back to the browser's 1-2 hour login —
  // a native failure is reported, never silently downgraded to a token
  // that dies mid-innings.
  if (facebookNativeLoginConfigured()) {
    const result = await connectFacebookNative();
    if (result) await saveTargets(result.targets);
    return result;
  }
  const state = Crypto.randomUUID();
  const params = new URLSearchParams({ client_id: META.appId, redirect_uri: FB_REDIRECT, response_type: 'token', state });
  if (META.configId) params.set('config_id', META.configId);
  else params.set('scope', META.scopes.join(','));
  const r = await WebBrowser.openAuthSessionAsync(`${META.dialog}?${params.toString()}`, FB_REDIRECT);
  if (r.type !== 'success') return null;
  const back = new URLSearchParams(r.url.includes('#') ? r.url.split('#')[1] : (r.url.split('?')[1] ?? ''));
  if (back.get('error')) throw new AccountError(back.get('error') === 'access_denied' ? 'denied' : 'signin', back.get('error_description') ?? '');
  const token = back.get('access_token');
  if (!token || back.get('state') !== state) throw new AccountError('signin');
  const expiresIn = Number(back.get('expires_in') ?? '');
  const expiresAt = Number.isFinite(expiresIn) && expiresIn > 0 ? Date.now() + expiresIn * 1000 : undefined;
  const result = await exchangeOrKeepFacebookToken(token, expiresAt);
  await saveTargets(result.targets);
  return result;
}

/** Chunked save: one huge JSON value failed the whole connect for accounts
 *  with many Pages (SecureStore size limit, issue 52). Write chunks first,
 *  count last, so a half-written save never reads as complete; clear the old
 *  single value and any stale higher chunks. */
async function saveTargets(targets: FbTarget[]): Promise<void> {
  const chunks = chunkFbTargets(targets);
  const oldCount = Number(await SecureStore.getItemAsync(FB_TARGETS_COUNT).catch(() => null));
  for (let i = 0; i < chunks.length; i += 1) await SecureStore.setItemAsync(fbChunkKey(i), chunks[i] ?? '[]');
  await SecureStore.setItemAsync(FB_TARGETS_COUNT, String(chunks.length));
  await SecureStore.deleteItemAsync(FB_TARGETS).catch(() => undefined);
  if (Number.isInteger(oldCount)) {
    for (let i = chunks.length; i < oldCount; i += 1) await SecureStore.deleteItemAsync(fbChunkKey(i)).catch(() => undefined);
  }
}

/**
 * Upgrade an already-connected Facebook sign-in to the ~60-day one without
 * logging in again: exchange the saved profile token with the Settings
 * secret and re-read the Pages with the long token. Used right after the
 * secret is saved. Throws 'expired' when the saved sign-in is already dead
 * (then one reconnect does the exchange at login), 'signin' with no secret
 * or no connection.
 */
export async function applyFacebookLongToken(): Promise<FacebookTargetsResult> {
  const secret = await facebookAppSecret();
  if (!secret) throw new AccountError('signin', 'Facebook app secret is not saved in Settings');
  const targets = await readTargets();
  const profile = targets.find((t) => t.kind === 'profile');
  if (!profile) throw new AccountError('signin', 'Facebook is not connected');
  if (profile.tokenKind === 'user-long-lived' && !isFbTargetExpired(profile)) {
    return { targets, pagesError: null, missingChatPermissions: null };
  }
  if (isFbTargetExpired(profile)) throw new AccountError('expired');
  const long = await exchangeFacebookLongLived(profile.token, secret);
  const result = await facebookTargets(long.token, fetch, long.expiresAt, true);
  await saveTargets(result.targets);
  return result;
}

export async function disconnectFacebook(): Promise<void> {
  // Issue 52: revoke the Meta grant too, not only the phone's copy.
  // Best-effort with the profile (user) token; local removal always runs.
  const targets = await readTargets().catch(() => [] as FbTarget[]);
  const userToken = targets.find((t) => t.kind === 'profile')?.token ?? targets[0]?.token ?? '';
  if (userToken) await revokeFacebookPermissions(userToken).catch(() => false);
  // Clear the native SDK session too, or its cached ~60-day token would
  // silently re-connect the same account on the next Connect tap.
  if (facebookNativeLoginConfigured()) {
    try { facebookSdk().LoginManager.logOut(); } catch { /* already out */ }
  }
  const count = Number(await SecureStore.getItemAsync(FB_TARGETS_COUNT).catch(() => null));
  await SecureStore.deleteItemAsync(FB_TARGETS).catch(() => undefined);
  await SecureStore.deleteItemAsync(FB_TARGETS_COUNT).catch(() => undefined);
  if (Number.isInteger(count)) {
    for (let i = 0; i < count; i += 1) await SecureStore.deleteItemAsync(fbChunkKey(i)).catch(() => undefined);
  }
}

export { loadPlan, savePlan, type LivePlan, type Route } from './plan';
