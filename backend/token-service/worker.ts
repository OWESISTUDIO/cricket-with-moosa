/**
 * Token service — keeps Meta/Google client secrets OFF the phone.
 *
 * Facebook: POST /v1/facebook/exchange {shortLivedToken}
 *   Exchanges the 1-2h login for a ~60-day user token (app secret here),
 *   then reads Pages with the long-lived token so Page tokens have NO
 *   expiry date. Nothing is stored server-side for Facebook.
 * YouTube: POST /v1/youtube/enroll {serverAuthCode, deviceId, deviceSecret}
 *          POST /v1/youtube/access {deviceId, deviceSecret}
 *          POST /v1/youtube/revoke {deviceId, deviceSecret}
 *   The auth code is swapped (client secret here) for a refresh token,
 *   stored AES-GCM-encrypted in a Durable Object keyed by deviceId and
 *   bound to the SHA-256 of the device secret. Access tokens (~1h, by
 *   Google's design) are minted silently; no sign-in prompt mid-match.
 *
 * Secrets are provider secrets only: META_APP_SECRET, GOOGLE_CLIENT_SECRET,
 * TOKEN_ENCRYPTION_KEY (base64, 32 bytes). Never commit them, never log
 * tokens/codes. This endpoint is necessarily reachable by the app, so it
 * only ever acts on tokens/codes the caller already holds for THIS app
 * (verified with the provider). Hardening (issue 8/10, code-side only,
 * still NOT deployed — app URL stays empty): per-IP+path rate limit in
 * the worker, and every provider call sends secrets/tokens in a POST
 * body, never in a URL query (URLs land in logs). Privacy: Facebook
 * tokens pass through and are not stored; the YouTube refresh token is
 * stored only AES-GCM-encrypted, bound to the device secret, and is
 * deleted + revoked on disconnect. Nothing here logs a token/code.
 * Before public scale still add edge rate limiting + Play Integrity:
 * the in-worker limiter is per-isolate, a brake, not a wall.
 */
const MAX_BODY = 16_000;
const DEVICE_ID = /^[a-f0-9]{32}$/;
const DEVICE_SECRET = /^[a-f0-9]{64}$/;

export interface VaultStore {
  get<T>(key: string): Promise<T | undefined>;
  put<T>(key: string, value: T): Promise<void>;
  deleteAll(): Promise<void>;
}
export interface TokenEnv {
  META_APP_ID?: string;
  META_APP_SECRET?: string;
  META_GRAPH_VERSION?: string;
  GOOGLE_WEB_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  TOKEN_ENCRYPTION_KEY?: string;
  VAULT: { idFromName(name: string): unknown; get(id: unknown): { fetch(request: Request): Promise<Response> } };
}
interface VaultRecord { secretHash: string; iv: string; ciphertext: string; scope: string }

const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), {
  status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
});
const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const unb64 = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
const hex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
const hash = async (text: string) => hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))));
async function sameHash(secret: string, storedHash: string): Promise<boolean> {
  const x = await hash(secret); const y = storedHash;
  let d = 0; for (let i = 0; i < x.length; i++) d |= x.charCodeAt(i) ^ y.charCodeAt(i);
  return d === 0;
}
async function boundedJson(request: Request): Promise<Record<string, unknown> | null> {
  const text = await request.text().catch(() => '');
  if (!text || new TextEncoder().encode(text).length > MAX_BODY) return null;
  try {
    const v: unknown = JSON.parse(text);
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch { return null; }
}
const str = (v: unknown) => (typeof v === 'string' ? v : '');

async function encryptionKey(env: TokenEnv): Promise<CryptoKey | null> {
  if (!env.TOKEN_ENCRYPTION_KEY) return null;
  try {
    const raw = unb64(env.TOKEN_ENCRYPTION_KEY);
    if (raw.length !== 32) return null;
    return await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
  } catch { return null; }
}
async function encrypt(env: TokenEnv, plain: string): Promise<{ iv: string; ciphertext: string } | null> {
  const key = await encryptionKey(env); if (!key) return null;
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(plain));
  return { iv: b64(iv), ciphertext: b64(new Uint8Array(data)) };
}
async function decrypt(env: TokenEnv, rec: VaultRecord): Promise<string | null> {
  const key = await encryptionKey(env); if (!key) return null;
  try {
    const data = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(rec.iv) }, key, unb64(rec.ciphertext));
    return new TextDecoder().decode(data);
  } catch { return null; }
}

/* Per-IP+path fixed-window brake (issue 8). Generous for a scorer
   (connect/enroll/access are rare), tight enough to stop hammering.
   Per-isolate memory only; edge limiting remains a deploy-time step. */
const RATE_LIMIT = 30;
const RATE_WINDOW_MS = 60_000;
const rateHits = new Map<string, { count: number; resetAt: number }>();
export const __resetRateLimitForTests = () => { rateHits.clear(); };
function rateLimited(request: Request, path: string): boolean {
  const ip = request.headers.get('cf-connecting-ip') ?? request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'unknown';
  const key = `${ip}|${path}`;
  const now = Date.now();
  const hit = rateHits.get(key);
  if (!hit || now >= hit.resetAt) {
    if (rateHits.size > 10_000) rateHits.clear();
    rateHits.set(key, { count: 1, resetAt: now + RATE_WINDOW_MS });
    return false;
  }
  hit.count += 1;
  return hit.count > RATE_LIMIT;
}

type FetchFn = typeof fetch;
let fetchFn: FetchFn = (...args) => fetch(...args);
/** Tests only: swap provider calls. */
export const __setFetchForTests = (f: FetchFn) => { fetchFn = f; };

async function facebookExchange(request: Request, env: TokenEnv): Promise<Response> {
  if (!env.META_APP_ID || !env.META_APP_SECRET) return reply(503, { error: 'Facebook exchange unavailable' });
  const body = await boundedJson(request);
  const short = str(body?.shortLivedToken);
  if (!short || short.length > 4096) return reply(400, { error: 'shortLivedToken required' });
  const graph = `https://graph.facebook.com/${env.META_GRAPH_VERSION || 'v22.0'}`;
  // Secrets/tokens in POST bodies only — never URL queries (issue 8).
  const postForm = async (path: string, params: Record<string, string>) => {
    const r = await fetchFn(`${graph}${path}`, {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(params).toString(),
    });
    return (await r.json().catch(() => null)) as Record<string, unknown> | null;
  };
  const exchanged = await postForm('/oauth/access_token', {
    grant_type: 'fb_exchange_token', client_id: env.META_APP_ID, client_secret: env.META_APP_SECRET, fb_exchange_token: short,
  }) as { access_token?: string; expires_in?: number } | null;
  if (!exchanged?.access_token) return reply(401, { error: 'Facebook login could not be extended' });
  const longToken = exchanged.access_token;
  const userExpiresAt = exchanged.expires_in ? Date.now() + exchanged.expires_in * 1000 : undefined;
  // Graph reads as POST with the token in the body (same reason).
  const get = (path: string, params: Record<string, string>) => postForm(path, { ...params, access_token: longToken });
  const me = await get('/me', { fields: 'id,name' });
  if (!me?.id) return reply(401, { error: 'Facebook login could not be read' });
  const pageRows: Record<string, unknown>[] = [];
  const seenPages = new Set<string>();
  let after = '';
  for (let hop = 0; hop < 10 && pageRows.length < 500; hop += 1) {
    const pages = await get('/me/accounts', { fields: 'id,name,access_token', limit: '100', ...(after ? { after } : {}) });
    if (!pages) break;
    for (const row of (Array.isArray(pages.data) ? pages.data : []) as Record<string, unknown>[]) {
      if (str(row.id) && !seenPages.has(str(row.id))) { seenPages.add(str(row.id)); pageRows.push(row); }
    }
    const paging = pages.paging as { cursors?: { after?: string }; next?: string } | undefined;
    after = paging?.next ? str(paging.cursors?.after) || (new URLSearchParams(paging.next.split('?')[1] ?? '').get('after') ?? '') : '';
    if (!after) break;
  }
  const targets: Record<string, unknown>[] = [];
  for (const p of pageRows) {
    if (str(p.id) && str(p.access_token)) {
      // Page token from a LONG-lived user token: no expiration date.
      targets.push({ id: str(p.id), name: str(p.name), kind: 'page', token: str(p.access_token), tokenKind: 'page-long-lived' });
    }
  }
  targets.push({ id: str(me.id), name: str(me.name), kind: 'profile', token: longToken, limited: true, tokenKind: 'user-long-lived', ...(userExpiresAt ? { expiresAt: userExpiresAt } : {}) });
  const perms = await get('/me/permissions', {});
  const granted = new Set(((Array.isArray(perms?.data) ? perms.data : []) as Record<string, unknown>[]).filter((x) => x.status === 'granted').map((x) => str(x.permission)));
  const missingChatPermissions = perms ? ['pages_read_user_content', 'pages_manage_engagement'].filter((p) => !granted.has(p)) : null;
  return reply(200, { targets, missingChatPermissions });
}

async function googleToken(env: TokenEnv, params: Record<string, string>): Promise<Record<string, unknown> | null> {
  if (!env.GOOGLE_WEB_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) return null;
  const r = await fetchFn('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: env.GOOGLE_WEB_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET, ...params }).toString(),
  });
  const json = (await r.json().catch(() => null)) as Record<string, unknown> | null;
  return r.ok ? json : null;
}

function vaultStub(env: TokenEnv, deviceId: string) {
  return env.VAULT.get(env.VAULT.idFromName(deviceId));
}
async function vaultCall(env: TokenEnv, deviceId: string, path: string, body: Record<string, unknown>): Promise<Response> {
  return vaultStub(env, deviceId).fetch(new Request(`https://vault${path}`, { method: 'POST', body: JSON.stringify(body) }));
}

export default {
  async fetch(request: Request, env: TokenEnv): Promise<Response> {
    const url = new URL(request.url);
    if (url.protocol !== 'https:' && url.hostname !== 'localhost') return reply(400, { error: 'HTTPS required' });
    if (request.method !== 'POST') return reply(404, { error: 'Not found' });
    if (rateLimited(request, url.pathname)) return reply(429, { error: 'Too many requests. Wait a minute and try again.' });
    try {
      if (url.pathname === '/v1/facebook/exchange') return await facebookExchange(request, env);
      if (url.pathname.startsWith('/v1/youtube/')) {
        const body = await boundedJson(request);
        const deviceId = str(body?.deviceId); const deviceSecret = str(body?.deviceSecret);
        if (!DEVICE_ID.test(deviceId) || !DEVICE_SECRET.test(deviceSecret)) return reply(400, { error: 'device credential required' });
        if (url.pathname === '/v1/youtube/enroll') {
          const code = str(body?.serverAuthCode);
          if (!code || code.length > 4096) return reply(400, { error: 'serverAuthCode required' });
          const tokens = await googleToken(env, { code, grant_type: 'authorization_code' });
          const refresh = str(tokens?.refresh_token);
          const scope = str(tokens?.scope);
          if (!tokens?.access_token) return reply(401, { error: 'Google code could not be exchanged' });
          if (!scope.includes('https://www.googleapis.com/auth/youtube')) return reply(403, { error: 'YouTube scope not granted' });
          if (!refresh) return reply(409, { error: 'Google returned no refresh token; reconnect YouTube' });
          const sealed = await encrypt(env, refresh);
          if (!sealed) return reply(503, { error: 'Token vault unavailable' });
          return vaultCall(env, deviceId, '/enroll', { secretHash: await hash(deviceSecret), ...sealed, scope });
        }
        if (url.pathname === '/v1/youtube/access' || url.pathname === '/v1/youtube/revoke') {
          return vaultCall(env, deviceId, url.pathname === '/v1/youtube/access' ? '/access' : '/revoke', { deviceSecret });
        }
      }
      return reply(404, { error: 'Not found' });
    } catch {
      return reply(503, { error: 'Token service temporarily unavailable' });
    }
  },
};

export class TokenVault {
  constructor(private readonly ctx: { storage: VaultStore }, private readonly env: TokenEnv) {}
  async fetch(request: Request): Promise<Response> {
    const path = new URL(request.url).pathname;
    const body = await boundedJson(request);
    if (!body) return reply(400, { error: 'Invalid body' });
    if (path === '/enroll') {
      const rec: VaultRecord = { secretHash: str(body.secretHash), iv: str(body.iv), ciphertext: str(body.ciphertext), scope: str(body.scope) };
      if (!/^[a-f0-9]{64}$/.test(rec.secretHash) || !rec.iv || !rec.ciphertext) return reply(400, { error: 'Invalid enrollment' });
      await this.ctx.storage.put('record', rec);
      return reply(200, { ok: true });
    }
    const rec = await this.ctx.storage.get<VaultRecord>('record');
    const secret = str(body.deviceSecret);
    if (!rec || !DEVICE_SECRET.test(secret) || !(await sameHash(secret, rec.secretHash))) return reply(401, { error: 'Unauthorized' });
    if (path === '/revoke') {
      const refresh = await decrypt(this.env, rec);
      if (refresh) await fetchFn('https://oauth2.googleapis.com/revoke', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token: refresh }).toString() }).catch(() => undefined);
      await this.ctx.storage.deleteAll();
      return reply(200, { ok: true });
    }
    if (path === '/access') {
      const refresh = await decrypt(this.env, rec);
      if (!refresh) return reply(503, { error: 'Token vault unavailable' });
      const tokens = await googleToken(this.env, { refresh_token: refresh, grant_type: 'refresh_token' });
      if (!tokens?.access_token) return reply(401, { error: 'YouTube sign-in was revoked; reconnect YouTube' });
      return reply(200, { accessToken: str(tokens.access_token), expiresIn: typeof tokens.expires_in === 'number' ? tokens.expires_in : 3600 });
    }
    return reply(404, { error: 'Not found' });
  }
}
