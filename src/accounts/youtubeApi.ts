import { AccountError } from './errors';

/** A live started through an account: where to send the video, and how to finish it there. */
export interface LiveSession {
  platform?: 'youtube' | 'facebook';
  id?: string;
  targetId?: string;
  url: string;
  watchUrl: string;
  /** YouTube only: the broadcast's live chat id, when YouTube gave it at creation. */
  liveChatId?: string;
  end: () => Promise<void>;
}

export type Privacy = 'public' | 'unlisted';
type Fetch = typeof fetch;
const YT = 'https://www.googleapis.com/youtube/v3';

function youTubeError(status: number, body: unknown): AccountError {
  const err = (body as { error?: { errors?: { reason?: string }[]; message?: string } } | null)?.error;
  const reason = err?.errors?.[0]?.reason ?? '';
  if (status === 401) return new AccountError('expired', reason);
  if (/liveStreamingNotEnabled|livePermissionBlocked|insufficientLivePermissions|liveBroadcastNotEnabled/i.test(reason)) return new AccountError('not-enabled', reason);
  // Quota/rate refusals are also 403, but reconnecting cannot fix them — saying
  // "allow everything" sent the scorer round in circles (chat polling can eat
  // the day's quota, after which even ending a live is refused).
  if (/quotaExceeded|dailyLimitExceeded|rateLimitExceeded|userRateLimitExceeded|uploadLimitExceeded/i.test(reason)) return new AccountError('quota', reason);
  if (status === 403) return new AccountError('denied', reason || (err?.message ?? ''));
  return new AccountError('other', reason || String(status));
}

async function call<T>(f: Fetch, token: string, method: string, path: string, body?: unknown): Promise<T> {
  const r = await f(`${YT}${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json: unknown = await r.json().catch(() => null);
  if (!r.ok) throw youTubeError(r.status, json);
  return json as T;
}

/** Deletes a broadcast left behind when a later step of starting it failed. */
export async function deleteYouTubeBroadcast(id: string, token: string, f: Fetch = fetch): Promise<void> {
  await call(f, token, 'DELETE', `/liveBroadcasts?id=${encodeURIComponent(id)}`);
}

/** Deletes a stream left behind when binding it to its broadcast failed. */
export async function deleteYouTubeStream(id: string, token: string, f: Fetch = fetch): Promise<void> {
  await call(f, token, 'DELETE', `/liveStreams?id=${encodeURIComponent(id)}`);
}

type CreatedStream = { id: string; cdn: { ingestionInfo: { ingestionAddress: string; streamName: string } } };

/**
 * Makes a broadcast on the signed-in channel, a stream for it, binds the two and returns the
 * RTMP address. The broadcast starts when video arrives and is ended explicitly. If making the
 * stream or binding fails, what was already made is deleted (best effort, stream first) so a
 * retry does not leave empty broadcasts on the channel; the original failure is still thrown.
 */
export async function startYouTube(token: string, opts: { title: string; privacy: Privacy; startTime?: string; description?: string; getToken?: (forceRefresh?: boolean) => Promise<string>; thumbnail?: YouTubeThumbnailSource }, f: Fetch = fetch): Promise<LiveSession> {
  // YouTube refuses titles carrying < or > (a team named "A <B>" used to fail
  // the whole go-live with a generic error), and a raw slice can split an
  // emoji in half. Clean first, then cut by code points to YouTube's 100.
  const title = [...opts.title.replace(/[<>\r\n]+/g, ' ').replace(/\s+/g, ' ').trim()].slice(0, 100).join('').trim() || 'Cricket live';
  const description = (opts.description ?? `${title}\n\nLive cricket — ball-by-ball scoring and streaming with Cricket with Moosa.`).slice(0, 5000);
  const broadcast = await call<{ id: string; snippet?: { liveChatId?: string } }>(f, token, 'POST', '/liveBroadcasts?part=snippet,status,contentDetails', {
    snippet: { title, description, scheduledStartTime: opts.startTime ?? new Date().toISOString() },
    status: { privacyStatus: opts.privacy, selfDeclaredMadeForKids: false },
    contentDetails: { enableAutoStart: true, enableAutoStop: true, latencyPreference: 'low', monitorStream: { enableMonitorStream: false } },
  });
  let stream: CreatedStream | undefined;
  try {
    stream = await call<CreatedStream>(
      f,
      token,
      'POST',
      '/liveStreams?part=snippet,cdn,contentDetails',
      { snippet: { title }, cdn: { ingestionType: 'rtmp', resolution: 'variable', frameRate: 'variable' }, contentDetails: { isReusable: false } },
    );
    await call(f, token, 'POST', `/liveBroadcasts/bind?id=${encodeURIComponent(broadcast.id)}&part=id,contentDetails&streamId=${encodeURIComponent(stream.id)}`);
  } catch (e) {
    if (stream) await deleteYouTubeStream(stream.id, token, f).catch(() => undefined);
    await deleteYouTubeBroadcast(broadcast.id, token, f).catch(() => undefined);
    throw e;
  }
  // The match thumbnail rides along fire-and-forget: the broadcast is made
  // and bound, and setting its picture (50 quota units, once) must never
  // delay or fail the go-live — a refusal just leaves YouTube's own frame.
  // The source may still be rendering (a capture promise); it is awaited
  // here in the background, overlapping the stream start.
  if (opts.thumbnail) {
    const source = opts.thumbnail;
    void (async () => {
      try {
        const image = await source;
        if (!image) return;
        const fresh = opts.getToken ? await opts.getToken().catch(() => token) : token;
        await setYouTubeThumbnail(broadcast.id, fresh, image, f);
      } catch {
        // Non-fatal by design: setYouTubeThumbnail already swallows its own
        // failures; this covers a capture promise that rejected.
      }
    })();
  }
  const info = stream.cdn.ingestionInfo;
  const url = `${info.ingestionAddress.replace(/\/$/, '')}/${info.streamName}`;
  const watchUrl = `https://youtu.be/${broadcast.id}`;
  return {
    platform: 'youtube',
    id: broadcast.id,
    url,
    watchUrl,
    // The creation response already carries the chat id — in the SNIPPET
    // (snippet.liveChatId is the only place YouTube puts it; contentDetails has
    // no such field). Keep it so the camera screen's YouTube chat panel never
    // has to go looking for it on a fresh live.
    liveChatId: broadcast.snippet?.liveChatId,
    // Auto-stop is ON as the safety net (FAISAL, 2026-12-20: a stopped live sat
    // LIVE on YouTube for hours): if the end call below fails for any reason
    // (dead token, quota, no internet), YouTube itself ends the broadcast
    // around a minute after video stops arriving. The trade-off is real: a
    // connection drop longer than that minute also ends it, and resuming then
    // needs a new live/link. Ending promptly matters more. A fresh token each
    // try: the creation token dies after ~1 hour.
    end: () => endYouTubeBroadcast(broadcast.id, opts.getToken ?? (async () => token), f),
  };
}


/** The broadcast's life-cycle state on YouTube, or null when it is gone. */
export async function youTubeLifeCycle(id: string, token: string, f: Fetch = fetch): Promise<string | null> {
  const r = await call<{ items?: { status?: { lifeCycleStatus?: string } }[] }>(
    f, token, 'GET', `/liveBroadcasts?part=status&id=${encodeURIComponent(id)}`,
  );
  return r.items?.[0]?.status?.lifeCycleStatus ?? null;
}

const ENDED = new Set(['complete', 'revoked']);

/**
 * Ends a broadcast on YouTube for real, however long it ran — minutes, hours
 * or days (FAISAL: "jab bhi live khatam karenge tab hi hona chahye"). Every
 * try takes a token again, and after a 401 the next token is FORCED fresh
 * (the go-live token dies after ~1 hour and the cached copy can be handed
 * back dead). Success is never assumed from the transition call: the
 * broadcast's state is read back and only complete/revoked/gone counts as
 * ended. A broadcast that never went live (created/ready — ended within
 * minutes, or a scheduled one called off) cannot transition to complete, so
 * it is deleted instead, which also guarantees it can never go live later.
 * Throws when every try fails — callers must warn loudly and offer a retry,
 * never swallow. Auto-stop (on at creation) is the backstop, but a broadcast
 * made before that fix, or one whose encoder is somehow still sending, can
 * still sit LIVE for hours on a silent failure.
 */
export async function endYouTubeBroadcast(
  id: string,
  getToken: (forceRefresh?: boolean) => Promise<string>,
  f: Fetch = fetch,
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
): Promise<void> {
  let last: unknown;
  let forceFresh = false;
  // Long enough to outlast auto-stop (~1 minute after video stops) plus a
  // quota/token hiccup: the lifecycle read at the top of a later try then
  // sees complete and returns instead of warning over an ended live.
  for (const wait of [0, 2000, 5000, 10000, 20000, 30000, 60000, 120000]) {
    if (wait) await sleep(wait);
    try {
      const token = await getToken(forceFresh);
      forceFresh = false;
      const before = await youTubeLifeCycle(id, token, f);
      if (!before || ENDED.has(before)) return;
      if (before === 'created' || before === 'ready') {
        await deleteYouTubeBroadcast(id, token, f);
      } else {
        await call(f, token, 'POST', `/liveBroadcasts/transition?broadcastStatus=complete&id=${encodeURIComponent(id)}&part=status`);
      }
      // Verify with YouTube itself; the transition answering 200 is not proof.
      for (let poll = 0; poll < 3; poll++) {
        if (poll) await sleep(1500);
        const after = await youTubeLifeCycle(id, await getToken(), f);
        if (!after || ENDED.has(after)) return;
      }
      last = new Error('YouTube still shows this live as running.');
    } catch (e) {
      last = e;
      if (e instanceof AccountError && e.reason === 'expired') forceFresh = true;
    }
  }
  throw last instanceof Error ? last : new Error('YouTube live could not be ended.');
}

/** The title a stream for this match carries, scheduled or live. */
export function streamTitle(setup: { title: string; teams: [{ name: string }, { name: string }] }): string {
  return `${setup.teams[0].name} vs ${setup.teams[1].name} | ${setup.title} | LIVE | Cricket with Moosa`;
}

/**
 * Creates a YouTube broadcast AHEAD of time for a scheduled match
 * (item 66): the broadcast + stream are created and bound now with the
 * planned start time, so viewers can open the watch link and set a
 * reminder on YouTube. The returned session is stored on the match like
 * any prepared session — at go-live the existing resume path binds to
 * THIS broadcast instead of creating a new one. Throws whatever the API
 * throws (no channel, no live permission, quota) for the caller to show.
 */
export async function scheduleYouTube(token: string, opts: { title: string; privacy: Privacy; startTime: string; thumbnail?: YouTubeThumbnailSource }, f: Fetch = fetch): Promise<LiveSession> {
  return startYouTube(token, opts, f);
}

/**
 * How many people are watching this broadcast right now, from the video's
 * liveStreamingDetails (YouTube only reports concurrentViewers to the
 * broadcast's owner, which this app is). Null whenever the number is not
 * there — broadcast not live yet, already ended, or the read failed — so the
 * camera screen can simply show nothing. Never throws: a viewer count must
 * never disturb the stream it counts.
 */
export async function youTubeViewers(id: string, token: string, f: Fetch = fetch): Promise<number | null> {
  try {
    const r = await f(`${YT}/videos?part=liveStreamingDetails&id=${encodeURIComponent(id)}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!r.ok) return null;
    const json = (await r.json().catch(() => null)) as { items?: { liveStreamingDetails?: { concurrentViewers?: string } }[] } | null;
    const raw = json?.items?.[0]?.liveStreamingDetails?.concurrentViewers;
    const n = raw == null ? NaN : Number(raw);
    return Number.isFinite(n) && n >= 0 ? n : null;
  } catch {
    return null;
  }
}

export async function checkYouTubeResume(id: string, token: string, f: Fetch = fetch): Promise<void> {
  const result = await call<{ items?: { status?: { lifeCycleStatus?: string } }[] }>(
    f, token, 'GET', `/liveBroadcasts?part=status&id=${encodeURIComponent(id)}`,
  );
  const status = result.items?.[0]?.status?.lifeCycleStatus;
  if (!status || status === 'complete' || status === 'revoked') {
    throw new AccountError('broadcast-ended');
  }
}

/** Re-wraps a saved YouTube broadcast so a paused/dropped live can resume on the exact same link. */
export function resumeYouTube(id: string, url: string, watchUrl: string, getToken: (forceRefresh?: boolean) => Promise<string>, f: Fetch = fetch, liveChatId?: string): LiveSession {
  return {
    platform: 'youtube',
    id,
    url,
    watchUrl,
    liveChatId,
    end: () => endYouTubeBroadcast(id, getToken, f),
  };
}

/* ---------------------------------------------------------------------------------------------
 * Custom thumbnail: the match poster picture on the broadcast (thumbnails.set).
 * One call, 50 quota units, once per fresh/scheduled broadcast — never on
 * resume, so reconnecting a live does not keep re-spending it. Always
 * non-fatal: any failure leaves YouTube's auto frame and the live untouched.
 * ------------------------------------------------------------------------------------------- */

export type YouTubeThumbnailMime = 'image/jpeg' | 'image/png';

/** A thumbnail picture: raw bytes, or a LOCAL image URI (capture file / data URI). */
export type YouTubeThumbnailImage = { bytes: Uint8Array; mimeType?: string } | { uri: string; mimeType?: string };

/** What startYouTube accepts: the picture, or a promise of it (a capture still rendering), or none. */
export type YouTubeThumbnailSource = YouTubeThumbnailImage | Promise<YouTubeThumbnailImage | null> | null | undefined;

/**
 * Conservative size cap: multipart thumbnails.set uploads are limited to
 * 2 MiB, and the 1280×720 match thumbnail is captured as JPEG to stay well under it. Bigger is refused
 * locally, before any quota is spent.
 */
export const MAX_YOUTUBE_THUMBNAIL_BYTES = 2 * 1024 * 1024;

/** The real format from the file's own magic bytes — the only types thumbnails.set accepts. */
export function sniffYouTubeThumbnailMime(bytes: Uint8Array): YouTubeThumbnailMime | null {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png';
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  return null;
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** Base64 → bytes without atob (not guaranteed on every RN runtime). Null on garbage. */
function decodeBase64(text: string): Uint8Array | null {
  const clean = text.replace(/\s+/g, '').replace(/=+$/, '');
  if (!clean || /[^A-Za-z0-9+/]/.test(clean)) return null;
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let acc = 0;
  let bits = 0;
  let at = 0;
  for (const ch of clean) {
    acc = (acc << 6) | B64.indexOf(ch);
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[at] = (acc >> bits) & 0xff;
      at += 1;
    }
  }
  return out.subarray(0, at);
}

const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text);

/**
 * The multipart/related body Google's upload endpoint expects: an (empty)
 * JSON metadata part, then the image part. Built as bytes so the picture
 * travels untouched — a multipart/form-data body is NOT this format and
 * YouTube refuses it.
 */
export function buildYouTubeThumbnailMultipart(bytes: Uint8Array, mimeType: YouTubeThumbnailMime, boundary: string): Uint8Array {
  const head = utf8(
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n{}\r\n` +
      `--${boundary}\r\nContent-Type: ${mimeType}\r\n\r\n`,
  );
  const tail = utf8(`\r\n--${boundary}--\r\n`);
  const body = new Uint8Array(head.length + bytes.length + tail.length);
  body.set(head, 0);
  body.set(bytes, head.length);
  body.set(tail, head.length + bytes.length);
  return body;
}

/**
 * Reads a thumbnail source into validated bytes. Local only by design: a
 * remote http(s) URI is refused, never fetched (the same rule as team
 * logos — a stored value must not make the phone phone home). Data URIs
 * decode in place; files are read via fetch, falling back to the legacy
 * file-system base64 read the rest of the app uses on device.
 */
async function readThumbnailBytes(image: YouTubeThumbnailImage): Promise<{ bytes: Uint8Array; mimeType: YouTubeThumbnailMime } | null> {
  let bytes: Uint8Array | null = null;
  if ('bytes' in image) {
    bytes = image.bytes;
  } else {
    const uri = image.uri.trim();
    if (!uri || /^https?:\/\//i.test(uri)) return null;
    if (uri.startsWith('data:')) {
      const comma = uri.indexOf(',');
      if (comma < 0 || !/;base64$/i.test(uri.slice(0, comma))) return null;
      bytes = decodeBase64(uri.slice(comma + 1));
    } else {
      try {
        const r = await fetch(uri);
        if (r.ok) bytes = new Uint8Array(await r.arrayBuffer());
      } catch {
        bytes = null;
      }
      if (!bytes?.length) {
        try {
          const FS = await import('expo-file-system/legacy');
          const b64 = await FS.readAsStringAsync(uri, { encoding: FS.EncodingType.Base64 });
          bytes = decodeBase64(b64);
        } catch {
          bytes = null;
        }
      }
    }
  }
  if (!bytes || bytes.length < 4 || bytes.length > MAX_YOUTUBE_THUMBNAIL_BYTES) return null;
  // The magic bytes decide, not the claimed type: a mislabelled or
  // unsupported picture (gif/webp) is refused here instead of by YouTube.
  const mimeType = sniffYouTubeThumbnailMime(bytes);
  return mimeType ? { bytes, mimeType } : null;
}

/**
 * Sets the broadcast/video's custom thumbnail. Returns true only when
 * YouTube accepted it; every failure (bad picture, quota, unverified
 * channel, network) returns false and is never thrown — the live does not
 * care. The injected fetch is the API call only; reading a local URI uses
 * the platform fetch/file system.
 */
export async function setYouTubeThumbnail(videoId: string, token: string, image: YouTubeThumbnailImage, f: Fetch = fetch): Promise<boolean> {
  try {
    if (!videoId.trim() || !token) return false;
    const read = await readThumbnailBytes(image);
    if (!read) return false;
    const boundary = `cwm-thumb-${Date.now().toString(36)}-${Math.floor(Math.random() * 0xffffffff).toString(36)}`;
    const r = await f(
      `https://www.googleapis.com/upload/youtube/v3/thumbnails/set?uploadType=multipart&videoId=${encodeURIComponent(videoId)}`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': `multipart/related; boundary=${boundary}` },
        body: buildYouTubeThumbnailMultipart(read.bytes, read.mimeType, boundary) as BodyInit,
      },
    );
    // Drain the body so the connection can close cleanly; content is unused.
    await r.text().catch(() => undefined);
    return r.ok;
  } catch {
    return false;
  }
}

/* ---------------------------------------------------------------------------------------------
 * Live chat: reading and posting on the broadcast's own YouTube chat (see src/live/youtubeChat.ts).
 * These calls keep the API's own error reason, because the chat panel must tell "chat is off"
 * apart from "not live yet", "quota" and "too fast" — the shared AccountError kinds cannot.
 * ------------------------------------------------------------------------------------------- */

/** A failed YouTube call with the API's own reason and words kept intact. */
export class YouTubeApiError extends Error {
  constructor(
    readonly status: number,
    readonly reason: string,
    message: string,
  ) {
    super(message || reason || `YouTube error ${String(status)}`);
  }
}

async function callRaw(f: Fetch, token: string, method: string, path: string, body?: unknown): Promise<unknown> {
  const r = await f(`${YT}${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json: unknown = await r.json().catch(() => null);
  if (!r.ok) {
    const err = (json as { error?: { errors?: { reason?: string }[]; message?: string } } | null)?.error;
    throw new YouTubeApiError(r.status, err?.errors?.[0]?.reason ?? '', err?.message ?? '');
  }
  return json;
}

/**
 * The broadcast's live chat id, read back from YouTube — for broadcasts made before the
 * id was kept at creation, or a resumed session whose save has none. The id lives in
 * the broadcast's SNIPPET (snippet.liveChatId — contentDetails carries no chat id, and
 * reading it there returns null forever, which once left the chat panel waiting on a
 * plainly live stream). Null when YouTube has none to give (not created yet, already
 * gone) or the read fails: the chat panel simply keeps waiting instead of disturbing
 * the stream. Never throws.
 */
export async function youTubeLiveChatId(id: string, token: string, f: Fetch = fetch): Promise<string | null> {
  try {
    const json = (await callRaw(f, token, 'GET', `/liveBroadcasts?part=snippet&id=${encodeURIComponent(id)}`)) as {
      items?: { snippet?: { liveChatId?: string } }[];
    } | null;
    const chatId = json?.items?.[0]?.snippet?.liveChatId;
    return typeof chatId === 'string' && chatId ? chatId : null;
  } catch {
    return null;
  }
}

/**
 * One page of the broadcast's live chat, raw: the chat module parses and validates it.
 * The endpoint is /liveChat/messages — the resource is called liveChatMessage, but
 * there is NO /liveChatMessages path; calling it returns a bare 404 with no reason,
 * which is exactly what left the chat panel stuck (FAISAL, 2026-12-10/11).
 */
export async function listYouTubeChat(token: string, liveChatId: string, pageToken?: string, f: Fetch = fetch): Promise<unknown> {
  const page = pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : '';
  return callRaw(f, token, 'GET', `/liveChat/messages?liveChatId=${encodeURIComponent(liveChatId)}&part=snippet,authorDetails${page}`);
}

/** The body a chat post sends: one text message to the broadcast's live chat. */
export function youTubeChatInsertBody(liveChatId: string, text: string): { snippet: { liveChatId: string; type: 'textMessageEvent'; textMessageDetails: { messageText: string } } } {
  return { snippet: { liveChatId, type: 'textMessageEvent', textMessageDetails: { messageText: text } } };
}

/** Posts one message to the broadcast's live chat as the signed-in channel; returns the created message, raw. */
export async function insertYouTubeChat(token: string, liveChatId: string, text: string, f: Fetch = fetch): Promise<unknown> {
  return callRaw(f, token, 'POST', '/liveChat/messages?part=snippet', youTubeChatInsertBody(liveChatId, text));
}
