import { META } from './config';
import { AccountError } from './errors';
import type { LiveSession } from './youtubeApi';

/** Somewhere to go live: the person's own profile or a Page they manage (with its own token). */
export interface FbTarget {
  id: string;
  name: string;
  kind: 'profile' | 'page';
  token: string;
  /** A profile live is limited by Meta (60 days old, 100 followers); Pages are the reliable route. */
  limited?: boolean;
  /** When this token stops working, in ms since the epoch. Absent = unknown (old saves), never expired. */
  expiresAt?: number;
  /** How durable this token is; page-long-lived/system-user have no expiry date. */
  tokenKind?: 'page-long-lived' | 'system-user' | 'user-long-lived' | 'short-lived';
}

/** True when a saved token is known to be past its expiry. No expiry stored means unknown, not expired. */
export function isFbTargetExpired(t: FbTarget): boolean {
  return typeof t.expiresAt === 'number' && Date.now() >= t.expiresAt;
}

/** FAISAL's floor for a normal Facebook sign-in: at least 7 days left. */
export const FB_MIN_SIGN_IN_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * True when a freshly issued user token is genuinely long-lived. The
 * browser (implicit) login returns 1-2 hours; the native Facebook SDK
 * returns ~60 days. Anything under the 7-day floor must never be stamped
 * long-lived, or Page tokens read with it would be treated as
 * non-expiring while Meta kills them with the user token.
 */
export function isFacebookLongLivedExpiry(expiresAt: number | undefined, now = Date.now()): boolean {
  return typeof expiresAt === 'number' && Number.isFinite(expiresAt) && expiresAt - now >= FB_MIN_SIGN_IN_MS;
}

/**
 * Plain remaining sign-in time for the live setup sheet. Facebook's login
 * token is short-lived (about 1-2 hours) and there is no silent refresh
 * without a server holding the app secret, so a long innings outlives it:
 * the RTMP live keeps running, only chat/end/resume-checks need the token.
 * Showing the clock lets the scorer reconnect just before go-live instead
 * of being asked again and again mid-innings (FAISAL, 2026-12-18).
 */
export function fbSignInLeftText(t: FbTarget, now = Date.now()): string | null {
  if (t.tokenKind === 'page-long-lived' || t.tokenKind === 'system-user') return 'sign-in expire nahi hoga';
  if (typeof t.expiresAt !== 'number') return null;
  const mins = Math.floor((t.expiresAt - now) / 60_000);
  if (mins < 0) return 'sign-in expired';
  if (mins < 60) return `sign-in ${String(Math.max(mins, 1))} min baqi`;
  // Long-lived sign-in (~60 days): days, not "1440 ghanta".
  if (mins >= 48 * 60) return `sign-in ${String(Math.floor(mins / (24 * 60)))} din baqi`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return `sign-in ${String(h)} ghanta${m ? ` ${String(m)} min` : ''} baqi`;
}

/**
 * Whether a saved Facebook live may resume sending after its status check
 * failed. Only a proven-ended live blocks: an expired sign-in (the normal
 * mid-innings case) or a network failure must not stop the stream resuming
 * on its saved address while the live is still running on Facebook.
 */
export function canResumeFacebookAfterCheck(e: unknown): boolean {
  return !(e instanceof AccountError && e.reason === 'broadcast-ended');
}

export interface FacebookTargetsResult {
  /** Pages first, the profile last (and marked limited). */
  targets: FbTarget[];
  /** Set when the Pages list could not be loaded: only the profile is listed, not silently. */
  pagesError: AccountError | null;
  /** Chat permissions Facebook did not grant (names/replies will not work); null = could not check. */
  missingChatPermissions?: string[] | null;
  /** Set when the ~60-day exchange failed and the short 1-2 hour sign-in was kept instead. */
  longTokenError?: string | null;
}

type Fetch = typeof fetch;

function facebookError(body: unknown, status: number): AccountError {
  const e = (body as { error?: { code?: number; message?: string } } | null)?.error;
  const code = e?.code ?? 0;
  const msg = e?.message ?? '';
  if (code === 190 || code === 102) return new AccountError('expired', msg);
  if (/eligib|not allowed to go live|followers/i.test(msg)) return new AccountError('not-enabled', msg);
  // 368 is Meta's temporary policy block, not the profile-live eligibility rule:
  // telling the scorer to get 100 followers for it sends them the wrong way.
  if (code === 368) return new AccountError('blocked', msg);
  if (code === 4 || code === 17 || code === 32 || code === 613 || code === 80001) return new AccountError('quota', msg);
  if (code === 10 || (code >= 200 && code < 300)) return new AccountError('denied', msg);
  return new AccountError('other', msg || String(status));
}

/** No Graph call may hang the go-live spinner (or the chat poller) forever on a dead network. */
const GRAPH_TIMEOUT_MS = 20_000;

async function graphFetch(f: Fetch, method: 'GET' | 'POST' | 'DELETE', path: string, params: Record<string, string>): Promise<{ ok: boolean; status: number; json: unknown }> {
  const q = new URLSearchParams(params).toString();
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), GRAPH_TIMEOUT_MS);
  try {
    const r =
      method === 'GET'
        ? await f(`${META.graph}${path}?${q}`, { signal: ctl.signal })
        : method === 'DELETE'
          ? await f(`${META.graph}${path}?${q}`, { method: 'DELETE', signal: ctl.signal })
          : await f(`${META.graph}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: q, signal: ctl.signal });
    const json: unknown = await r.json().catch(() => null);
    return { ok: r.ok, status: r.status, json };
  } catch (e) {
    // Our own timeout reads as a network failure everywhere upstream (the plain
    // "check your internet" line), not as an unexplained abort.
    if (ctl.signal.aborted) throw new TypeError('Network request timed out');
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

async function graph<T>(f: Fetch, method: 'GET' | 'POST' | 'DELETE', path: string, params: Record<string, string>): Promise<T> {
  const { ok, status, json } = await graphFetch(f, method, path, params);
  if (!ok || (json as { error?: unknown } | null)?.error) throw facebookError(json, status);
  return json as T;
}

/**
 * A Graph failure with Meta's own code kept, for the live-chat panel: "token expired",
 * "permission missing" and "too fast" must read differently on the camera screen, and
 * the plain AccountError reasons above cannot tell them apart.
 */
export class FacebookApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: number,
    readonly subcode: number,
    message: string,
  ) {
    super(message || `Facebook error ${String(status)}${code ? ` (${String(code)})` : ''}`);
  }
}

async function graphChat<T>(f: Fetch, method: 'GET' | 'POST', path: string, params: Record<string, string>): Promise<T> {
  const { ok, status, json } = await graphFetch(f, method, path, params);
  const e = (json as { error?: { code?: number; error_subcode?: number; message?: string } } | null)?.error;
  if (!ok || e) throw new FacebookApiError(status, e?.code ?? 0, e?.error_subcode ?? 0, e?.message ?? '');
  return json as T;
}

/**
 * Short login token -> ~60-day long-lived user token (Meta's fb_exchange_token).
 * Needs the app secret: FAISAL enters it in Settings and it lives only in this
 * phone's secure store (fbAppSecret.ts) — never hardcoded, never in the APK.
 * Sent in the POST body, never the URL, and scrubbed out of any error text.
 * Page tokens read with the long-lived user token then have no expiry date
 * (facebookTargets' userTokenLongLived), so a Page sign-in stops expiring;
 * the profile itself lasts the ~60 days Meta allows, then one reconnect.
 */
export async function exchangeFacebookLongLived(
  shortLivedToken: string,
  appSecret: string,
  f: Fetch = fetch,
): Promise<{ token: string; expiresAt?: number }> {
  try {
    const r = await graph<{ access_token?: string; expires_in?: number }>(f, 'POST', '/oauth/access_token', {
      grant_type: 'fb_exchange_token',
      client_id: META.appId,
      client_secret: appSecret,
      fb_exchange_token: shortLivedToken,
    });
    if (!r.access_token) throw new AccountError('other', 'Facebook long-token exchange returned no token');
    const expiresIn = Number(r.expires_in ?? '');
    return {
      token: r.access_token,
      ...(Number.isFinite(expiresIn) && expiresIn > 0 ? { expiresAt: Date.now() + expiresIn * 1000 } : {}),
    };
  } catch (e) {
    // The secret must never surface in a message, log or screenshot.
    if (e instanceof Error && appSecret && e.message.includes(appSecret)) {
      throw new AccountError(e instanceof AccountError ? e.reason : 'other', e.message.split(appSecret).join('•••'));
    }
    throw e;
  }
}

/**
 * Pages first, then the profile last (marked limited — Meta restricts profile live). The Pages
 * list failing is reported in `pagesError` instead of silently leaving only the profile.
 * `userExpiresAt` is the user token's expiry from the login response, when Facebook gave one.
 */
export async function facebookTargets(userToken: string, f: Fetch = fetch, userExpiresAt?: number, userTokenLongLived = false): Promise<FacebookTargetsResult> {
  const me = await graph<{ id: string; name: string }>(f, 'GET', '/me', { fields: 'id,name', access_token: userToken });
  let pagesError: AccountError | null = null;
  // Issue 52: many Pages. Follow paging cursors (bounded) and dedupe by
  // id; a later page of results failing keeps the Pages already read
  // instead of failing the whole connect, and a Page without a token is
  // skipped, never fatal.
  type PageRow = { id: string; name: string; access_token?: string };
  const pageRows: PageRow[] = [];
  const seenPageIds = new Set<string>();
  let after: string | undefined;
  for (let hop = 0; hop < 10 && pageRows.length < 500; hop += 1) {
    const page = await graph<{ data?: PageRow[]; paging?: { cursors?: { after?: string }; next?: string } }>(f, 'GET', '/me/accounts', {
      fields: 'id,name,access_token',
      limit: '100',
      access_token: userToken,
      ...(after ? { after } : {}),
    }).catch((e: unknown) => {
      if (!pageRows.length) pagesError = new AccountError('pages', e instanceof Error ? e.message : String(e));
      return null;
    });
    if (!page) break;
    for (const row of page.data ?? []) {
      if (!row?.id || seenPageIds.has(row.id)) continue;
      seenPageIds.add(row.id);
      pageRows.push(row);
    }
    after = page.paging?.next
      ? page.paging.cursors?.after ?? new URLSearchParams(page.paging.next.split('?')[1] ?? '').get('after') ?? undefined
      : undefined;
    if (!after) break;
  }
  const pages = { data: pageRows };
  const list: FbTarget[] = [];
  // A Page token minted from a SHORT-lived user token dies with it, so the
  // login expiry belongs on those Pages too. From a LONG-lived user token
  // (server exchange) Meta's Page tokens have no expiration date — stamping
  // the 60-day user expiry on them would wrongly kill a working Page sign-in.
  for (const p of pages.data ?? []) if (p.access_token) list.push({ id: p.id, name: p.name, kind: 'page', token: p.access_token, ...(userTokenLongLived ? { tokenKind: 'page-long-lived' as const } : userExpiresAt ? { expiresAt: userExpiresAt, tokenKind: 'short-lived' as const } : {}) });
  list.push({ id: me.id, name: me.name, kind: 'profile', token: userToken, limited: true, ...(userExpiresAt ? { expiresAt: userExpiresAt } : {}), tokenKind: userTokenLongLived ? 'user-long-lived' : 'short-lived' });
  // Which chat permissions actually came back granted. Commenter names need
  // pages_read_user_content and replying needs pages_manage_engagement;
  // while the Login-for-Business config lacks them, Facebook silently omits
  // every author and the panel read "Facebook viewer" on every line with no
  // clue why (FAISAL, 2026-12-15). Ask, and say it at connect time. A failed
  // permissions read stays unknown (null), never a false warning.
  const missingChatPermissions = await graph<{ data?: { permission?: string; status?: string }[] }>(f, 'GET', '/me/permissions', {
    access_token: userToken,
  })
    .then((r) => {
      const granted = new Set((r.data ?? []).filter((x) => x.status === 'granted').map((x) => x.permission));
      return ['pages_read_user_content', 'pages_manage_engagement'].filter((perm) => !granted.has(perm));
    })
    .catch(() => null);
  return { targets: list, pagesError, missingChatPermissions };
}

/**
 * Where people watch. A live video's own id is not a page anyone can open: Facebook gives the
 * real address as permalink_url (a path like /page/videos/123/), or failing that the video's id.
 */
async function facebookWatchUrl(f: Fetch, liveId: string, target: FbTarget): Promise<string> {
  try {
    const info = await graph<{ permalink_url?: string; video?: { id?: string } }>(f, 'GET', `/${liveId}`, { fields: 'permalink_url,video', access_token: target.token });
    const link = info.permalink_url ?? '';
    if (link) return link.startsWith('http') ? link : `https://www.facebook.com${link.startsWith('/') ? '' : '/'}${link}`;
    if (info.video?.id) return `https://www.facebook.com/watch/?v=${info.video.id}`;
  } catch {
    // Fall through to the page or profile itself, where the live shows at the top.
  }
  // The live-video id is not a video id, so watch/?v=<liveId> opens nothing;
  // the Page/profile address at least lands where the live is showing.
  return `https://www.facebook.com/${encodeURIComponent(target.id)}`;
}

/** Statuses in which a saved live can still take the stream again on the same link. */
const RESUMABLE_STATUSES = ['LIVE', 'UNPUBLISHED'];
/** Statuses in which the live is over for good (also the end read-back's proof). */
const ENDED_STATUSES = ['LIVE_STOPPED', 'PROCESSING', 'VOD', 'LIVE_DELETED', 'SCHEDULED_EXPIRED', 'SCHEDULED_CANCELED'];

export function facebookStatusStillLive(status: string | null | undefined): boolean {
  return status === 'LIVE';
}

export function facebookStatusEnded(status: string | null | undefined): boolean {
  return status == null || ENDED_STATUSES.includes(status);
}

/**
 * The live's status on Facebook ('LIVE', 'LIVE_STOPPED', 'UNPUBLISHED', …), or
 * null when it is gone entirely. This is the restart check: a saved session
 * whose status is still LIVE must warn and offer the end button, exactly like
 * a YouTube broadcast found live after an app restart. Throws on a dead token
 * or a failed read — "could not check" must never read as "ended".
 */
export async function facebookLiveStatus(id: string, target: FbTarget, f: Fetch = fetch): Promise<string | null> {
  if (isFbTargetExpired(target)) throw new AccountError('expired');
  try {
    const info = await graphChat<{ status?: string }>(f, 'GET', `/${encodeURIComponent(id)}`, {
      fields: 'status',
      access_token: target.token,
    });
    return typeof info.status === 'string' && info.status ? info.status : null;
  } catch (e) {
    if (e instanceof FacebookApiError) {
      if (e.code === 190 || e.code === 102) throw new AccountError('expired', e.message);
      if (e.code === 100 || e.code === 803 || e.status === 404) return null;
    }
    throw e;
  }
}

export async function checkFacebookResume(id: string, target: FbTarget, f: Fetch = fetch): Promise<void> {
  if (isFbTargetExpired(target)) throw new AccountError('expired');
  const result = await graph<{ status?: string }>(f, 'GET', `/${encodeURIComponent(id)}`, {
    fields: 'status',
    access_token: target.token,
  });
  // Allow-list, not deny-list: a scheduled/expired/unknown status used to pass
  // as resumable and the stream went to an address nobody could watch.
  if (!result.status || !RESUMABLE_STATUSES.includes(result.status)) {
    throw new AccountError('broadcast-ended');
  }
}

/** Deletes a live video, e.g. one created moments ago whose stream address never arrived. */
export async function deleteFacebookLive(id: string, target: FbTarget, f: Fetch = fetch): Promise<void> {
  await graph(f, 'DELETE', `/${encodeURIComponent(id)}`, { access_token: target.token });
}

/**
 * Ends a Facebook live for real and proves it: the end call, then the status
 * read back — only an ended/gone status counts. THROWS when it cannot prove
 * the live ended, exactly like the YouTube end: callers warn loudly, keep the
 * saved session and offer the retry. The old end swallowed every failure, so
 * the app said "Live band ho gaya hai", cleared the save, and the Facebook
 * live sat running with no way left to end it from here (the token expiring
 * during a long match made this the normal case, not the rare one).
 * A live that already ended (stream dropped long ago, ended in the Facebook
 * app) is success, not an error — retrying it must not warn forever.
 */
export async function endFacebookLive(id: string, target: FbTarget, f: Fetch = fetch, delayMs = 700): Promise<void> {
  if (isFbTargetExpired(target)) throw new AccountError('expired');
  let lastError: unknown = new AccountError('other', 'Facebook live end was not confirmed');
  for (let attempt = 0; attempt < 3; attempt += 1) {
    if (attempt > 0 && delayMs > 0) await new Promise((r) => setTimeout(r, delayMs * attempt));
    try {
      await graph(f, 'POST', `/${encodeURIComponent(id)}`, { end_live_video: 'true', access_token: target.token });
    } catch (e) {
      lastError = e;
      // The end call itself may refuse because the live is already over; the
      // read-back below decides. A dead token will not heal by retrying.
      if (e instanceof AccountError && (e.reason === 'expired' || e.reason === 'denied')) throw e;
    }
    try {
      // graphChat keeps Meta's code: "gone" (100/803/404) must read differently
      // from a dead token (190) here, and the plain AccountError cannot.
      const info = await graphChat<{ status?: string }>(f, 'GET', `/${encodeURIComponent(id)}`, {
        fields: 'status',
        access_token: target.token,
      });
      if (info.status && ENDED_STATUSES.includes(info.status)) return;
      lastError = new AccountError('other', `Facebook live still ${info.status ?? 'unknown'} after end`);
    } catch (e) {
      // Gone entirely (deleted) is ended. Anything else keeps retrying.
      if (e instanceof FacebookApiError) {
        if (e.code === 190 || e.code === 102) throw new AccountError('expired', e.message);
        if (e.code === 100 || e.code === 803 || e.status === 404) return;
      }
      lastError = e;
    }
  }
  throw lastError;
}

/** Starts a live video on the chosen profile or Page and returns its RTMPS address. */
export async function startFacebook(target: FbTarget, title: string, f: Fetch = fetch, privacy: 'EVERYONE' | 'ALL_FRIENDS' | 'SELF' = 'EVERYONE'): Promise<LiveSession> {
  if (isFbTargetExpired(target)) throw new AccountError('expired');
  // A Page live is always public — Meta takes no audience for it. The audience
  // choice in Settings used to be silently dropped for a Page, so "Only me"
  // went out public. Refuse plainly instead; the scorer picks Public or profile.
  if (target.kind === 'page' && privacy !== 'EVERYONE') throw new AccountError('page-public');
  const params: Record<string, string> = {
    status: 'LIVE_NOW',
    title: title.trim().slice(0, 250) || 'Cricket live',
    description: title.trim().slice(0, 500) || 'Cricket live',
    access_token: target.token,
  };
  if (target.kind === 'profile') params.privacy = JSON.stringify({ value: privacy });
  const live = await graph<{ id: string; secure_stream_url?: string; stream_url?: string }>(f, 'POST', `/${encodeURIComponent(target.id)}/live_videos`, params);
  const url = live.secure_stream_url ?? live.stream_url ?? '';
  if (!url) {
    // A live video was made but has nowhere to send video: remove it rather than leaving an
    // empty live on the profile/Page. A failed delete must not hide the real failure.
    await deleteFacebookLive(live.id, target, f).catch(() => undefined);
    throw new AccountError('other', 'no stream url');
  }
  return {
    platform: 'facebook',
    id: live.id,
    targetId: target.id,
    url,
    watchUrl: await facebookWatchUrl(f, live.id, target),
    end: () => endFacebookLive(live.id, target, f),
  };
}

/** Re-wraps a saved Facebook live video so a paused/dropped live can resume on the same link. */
export function resumeFacebook(id: string, url: string, watchUrl: string, target: FbTarget, f: Fetch = fetch): LiveSession {
  return {
    platform: 'facebook',
    id,
    targetId: target.id,
    url,
    watchUrl,
    end: () => endFacebookLive(id, target, f),
  };
}

/* ---------------------------------------------------------------------------------------------
 * Live comments, for the camera phone's Facebook chat panel (screen-only, never streamed).
 *
 * Comments hang off the VIDEO object, not the live-video object: Meta does not let apps
 * create comments on a live_videos object, and the comments edge is read with the Page
 * token for a Page live (a user token reads back empty there). So the panel first resolves
 * live id -> video id, then polls /{video-id}/comments newest-first and posts replies to
 * the same edge. Reading needs pages_read_engagement (+ pages_read_user_content for author
 * names); posting as the Page needs pages_manage_engagement. A stream key carries none of
 * this — no token, no video id — so key-only lives can only be found when a Facebook
 * account is also connected (findFacebookLive below).
 * ------------------------------------------------------------------------------------------- */

/** The video behind a live, and the live's own status (so an ended live reads as ended). */
export async function facebookLiveVideo(
  liveId: string,
  target: FbTarget,
  f: Fetch = fetch,
): Promise<{ videoId: string | null; status: string | null }> {
  const info = await graphChat<{ status?: string; video?: { id?: string } }>(f, 'GET', `/${encodeURIComponent(liveId)}`, {
    fields: 'status,video',
    access_token: target.token,
  });
  return {
    videoId: typeof info.video?.id === 'string' && info.video.id ? info.video.id : null,
    status: typeof info.status === 'string' && info.status ? info.status : null,
  };
}

/**
 * The live currently running on this Page/profile, if any — how a stream-key live still
 * gets its comments when the account is connected: the key cannot name the video, but the
 * connected Page can. Newest LIVE wins when Facebook lists more than one.
 */
export async function findFacebookLive(
  target: FbTarget,
  f: Fetch = fetch,
): Promise<{ liveId: string; videoId: string | null } | null> {
  const list = await graphChat<{ data?: { id?: string; status?: string; video?: { id?: string }; creation_time?: string }[] }>(
    f,
    'GET',
    `/${encodeURIComponent(target.id)}/live_videos`,
    { fields: 'id,status,video,creation_time', limit: '10', access_token: target.token },
  );
  const live = (list.data ?? [])
    .filter((v) => v.status === 'LIVE' && typeof v.id === 'string' && v.id)
    .sort((a, b) => String(b.creation_time ?? '').localeCompare(String(a.creation_time ?? '')))[0];
  if (!live?.id) return null;
  return { liveId: live.id, videoId: typeof live.video?.id === 'string' && live.video.id ? live.video.id : null };
}

/** One page of the live's comments, raw and newest-first: the chat module parses it. */
export async function listFacebookComments(videoId: string, target: FbTarget, f: Fetch = fetch): Promise<unknown> {
  return graphChat(f, 'GET', `/${encodeURIComponent(videoId)}/comments`, {
    fields: 'id,from,message,created_time',
    order: 'reverse_chronological',
    limit: '50',
    access_token: target.token,
  });
}

/** Posts one comment on the live as the Page/profile; returns the new comment's id when given. */
export async function postFacebookComment(videoId: string, target: FbTarget, message: string, f: Fetch = fetch): Promise<string | null> {
  const made = await graphChat<{ id?: string }>(f, 'POST', `/${encodeURIComponent(videoId)}/comments`, {
    message,
    access_token: target.token,
  });
  return typeof made.id === 'string' && made.id ? made.id : null;
}

/**
 * Issue 52: disconnect must remove the app's Meta permission, not only
 * the phone's copy. DELETE /me/permissions with the USER token revokes
 * the whole grant. Best-effort by design: callers clear local storage
 * whatever this returns, and an already-expired token simply fails here
 * (the grant then also dies with the token / can be removed in Facebook
 * Settings, which the privacy page says).
 */
export async function revokeFacebookPermissions(userToken: string, f: Fetch = fetch): Promise<boolean> {
  if (!userToken) return false;
  try {
    await graph(f, 'DELETE', '/me/permissions', { access_token: userToken });
    return true;
  } catch {
    return false;
  }
}

/**
 * Issue 52: SecureStore values are size-limited (~2 KB on Android), so
 * 100 Page tokens in one JSON value made the whole connect fail at save
 * time. Targets are stored as ordered chunks, each safely under the
 * limit; auth.ts writes chunk keys + a count, and still reads the old
 * single-value save.
 */
export const FB_CHUNK_MAX_BYTES = 1800;
export function chunkFbTargets(targets: FbTarget[], maxBytes = FB_CHUNK_MAX_BYTES): string[] {
  const chunks: string[] = [];
  let current: FbTarget[] = [];
  const size = (list: FbTarget[]) => new TextEncoder().encode(JSON.stringify(list)).length;
  for (const t of targets) {
    // A single oversized entry (very long name) is trimmed, not dropped:
    // losing the Page entirely is worse than a shortened display name.
    const entry = size([t]) > maxBytes ? { ...t, name: t.name.slice(0, 60) } : t;
    if (current.length && size([...current, entry]) > maxBytes) {
      chunks.push(JSON.stringify(current));
      current = [];
    }
    current.push(entry);
  }
  if (current.length || !chunks.length) chunks.push(JSON.stringify(current));
  return chunks;
}
