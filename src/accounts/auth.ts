import { GoogleSignin, isSuccessResponse } from '@react-native-google-signin/google-signin';
import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import * as WebBrowser from 'expo-web-browser';
import { GOOGLE, META } from './config';
import { AccountError } from './errors';
import { facebookTargets, type FacebookTargetsResult, type FbTarget } from './facebookApi';

/* ---------------------------------------------------------------------------------------------
 * YouTube: the phone's own Google sign-in. Google keeps the login; we only ask for a fresh token.
 * ------------------------------------------------------------------------------------------- */

let configured = false;
function google(): typeof GoogleSignin {
  if (!configured) {
    GoogleSignin.configure({ webClientId: GOOGLE.webClientId, scopes: GOOGLE.scopes });
    configured = true;
  }
  return GoogleSignin;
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
  const g = google();
  try {
    await g.hasPlayServices({ showPlayServicesUpdateDialog: true });
    const r = await g.signIn();
    return isSuccessResponse(r) ? r.data.user.email : null;
  } catch (e) {
    throw new AccountError('signin', e instanceof Error ? e.message : '');
  }
}

export async function disconnectYouTube(): Promise<void> {
  try {
    await google().signOut();
  } catch {
    // already signed out
  }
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
    return (await g.getTokens()).accessToken;
  } catch (e) {
    if (e instanceof AccountError) throw e;
    throw new AccountError('signin', e instanceof Error ? e.message : '');
  }
}

/* ---------------------------------------------------------------------------------------------
 * Facebook: login in the browser, back to the app with a token. Tokens live in secure storage.
 * ------------------------------------------------------------------------------------------- */

const FB_TARGETS = 'cwm.fbTargets';
export const FB_REDIRECT = `fb${META.appId}://authorize`;

async function readTargets(): Promise<FbTarget[]> {
  try {
    const raw = await SecureStore.getItemAsync(FB_TARGETS);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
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

export function facebookSaved(): Promise<FbTarget[]> {
  return readTargets();
}

/** Logs in through Facebook, then lists Pages first and the profile last. Null when the person backs out. */
export async function connectFacebook(): Promise<FacebookTargetsResult | null> {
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
  // Facebook's implicit login answers expires_in (seconds); without it the expiry stays unknown
  // and the token is never treated as expired. No silent refresh is attempted (see report).
  const expiresIn = Number(back.get('expires_in') ?? '');
  const expiresAt = Number.isFinite(expiresIn) && expiresIn > 0 ? Date.now() + expiresIn * 1000 : undefined;
  const result = await facebookTargets(token, fetch, expiresAt);
  await SecureStore.setItemAsync(FB_TARGETS, JSON.stringify(result.targets));
  return result;
}

export async function disconnectFacebook(): Promise<void> {
  await SecureStore.deleteItemAsync(FB_TARGETS).catch(() => undefined);
}

export { loadPlan, savePlan, type LivePlan, type Route } from './plan';
