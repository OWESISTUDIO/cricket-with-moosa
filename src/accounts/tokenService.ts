import { TOKEN_SERVICE } from './config';
import { AccountError } from './errors';
import type { FacebookTargetsResult, FbTarget } from './facebookApi';

/**
 * Optional token service (our own HTTPS backend). It exists for one reason:
 * Meta/Google client secrets must never ship in the APK, yet exchanging a
 * short Facebook login for a long-lived one (then non-expiring Page tokens)
 * and exchanging a Google serverAuthCode for a refresh token both need those
 * secrets. The service holds secrets + (for YouTube) the encrypted refresh
 * token; the phone only ever receives access/Page tokens for its own account.
 * Empty URL = service not deployed yet; callers keep today's behaviour.
 */
export const tokenServiceConfigured = (): boolean => /^https:\/\/[^/]+/i.test(TOKEN_SERVICE.url.trim());
const base = () => TOKEN_SERVICE.url.trim().replace(/\/+$/, '');

type Fetch = typeof fetch;
const TIMEOUT_MS = 20_000;

async function post(path: string, body: Record<string, unknown>, f: Fetch): Promise<Record<string, unknown>> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  try {
    const r = await f(`${base()}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: ctl.signal,
    });
    const json = (await r.json().catch(() => null)) as Record<string, unknown> | null;
    if (!r.ok || !json) throw new AccountError(r.status === 401 ? 'expired' : 'network', `token service ${String(r.status)}`);
    return json;
  } catch (e) {
    if (e instanceof AccountError) throw e;
    throw new AccountError('network', e instanceof Error ? e.message : 'token service unreachable');
  } finally {
    clearTimeout(timer);
  }
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '');

/** Validate a target list coming back from the service; never trust its shape blindly. */
export function parseServiceTargets(raw: unknown): FbTarget[] {
  if (!Array.isArray(raw)) return [];
  const out: FbTarget[] = [];
  for (const t of raw as Record<string, unknown>[]) {
    if (!t || typeof t !== 'object') continue;
    const id = str(t.id); const name = str(t.name); const token = str(t.token);
    if (!id || !name || !token) continue;
    const kind = t.kind === 'page' ? 'page' : 'profile';
    const expiresAt = typeof t.expiresAt === 'number' && Number.isFinite(t.expiresAt) && t.expiresAt > 0 ? t.expiresAt : undefined;
    const tokenKind = t.tokenKind === 'page-long-lived' || t.tokenKind === 'system-user' || t.tokenKind === 'user-long-lived' || t.tokenKind === 'short-lived' ? t.tokenKind : undefined;
    out.push({ id, name, kind, token, ...(kind === 'profile' ? { limited: true } : {}), ...(expiresAt ? { expiresAt } : {}), ...(tokenKind ? { tokenKind } : {}) });
  }
  return [...out.filter((t) => t.kind === 'page'), ...out.filter((t) => t.kind !== 'page')];
}

/**
 * Short Facebook login -> service exchanges it (app secret server-side) for a
 * ~60-day user token, then reads Pages with THAT token, so Page tokens have
 * no expiry date. Profile stays ~60 days: Meta gives no non-expiring profile
 * token; a never-expiring system-user configuration is the other route.
 */
export async function exchangeFacebookViaService(shortLivedToken: string, f: Fetch = fetch): Promise<FacebookTargetsResult> {
  const json = await post('/v1/facebook/exchange', { shortLivedToken }, f);
  const targets = parseServiceTargets(json.targets);
  if (!targets.length) throw new AccountError('network', 'token service returned no Facebook targets');
  const missing = Array.isArray(json.missingChatPermissions) ? json.missingChatPermissions.filter((x): x is string => typeof x === 'string') : null;
  return { targets, pagesError: null, missingChatPermissions: missing };
}

export interface DeviceCredential { deviceId: string; deviceSecret: string }

/** Enroll a Google serverAuthCode: service stores only the encrypted refresh token. */
export async function enrollYouTubeViaService(serverAuthCode: string, cred: DeviceCredential, f: Fetch = fetch): Promise<void> {
  await post('/v1/youtube/enroll', { serverAuthCode, ...cred }, f);
}

/** Fresh YouTube access token from the stored refresh token — no sign-in prompt. */
export async function youTubeAccessViaService(cred: DeviceCredential, f: Fetch = fetch): Promise<string> {
  const json = await post('/v1/youtube/access', { ...cred }, f);
  const token = str(json.accessToken);
  if (!token) throw new AccountError('network', 'token service returned no YouTube token');
  return token;
}

export async function revokeYouTubeViaService(cred: DeviceCredential, f: Fetch = fetch): Promise<void> {
  await post('/v1/youtube/revoke', { ...cred }, f);
}
