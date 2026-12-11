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
export async function startYouTube(token: string, opts: { title: string; privacy: Privacy; startTime?: string }, f: Fetch = fetch): Promise<LiveSession> {
  const title = opts.title.trim().slice(0, 100) || 'Cricket live';
  const broadcast = await call<{ id: string; snippet?: { liveChatId?: string } }>(f, token, 'POST', '/liveBroadcasts?part=snippet,status,contentDetails', {
    snippet: { title, scheduledStartTime: opts.startTime ?? new Date().toISOString() },
    status: { privacyStatus: opts.privacy, selfDeclaredMadeForKids: false },
    contentDetails: { enableAutoStart: true, enableAutoStop: false, latencyPreference: 'low', monitorStream: { enableMonitorStream: false } },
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
    end: async () => {
      // Auto-stop is off (so a dropped connection can come back to the same live); 'Band' ends it.
      await call(f, token, 'POST', `/liveBroadcasts/transition?broadcastStatus=complete&id=${encodeURIComponent(broadcast.id)}&part=status`).catch(() => undefined);
    },
  };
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
export async function scheduleYouTube(token: string, opts: { title: string; privacy: Privacy; startTime: string }, f: Fetch = fetch): Promise<LiveSession> {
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
export function resumeYouTube(id: string, url: string, watchUrl: string, getToken: () => Promise<string>, f: Fetch = fetch, liveChatId?: string): LiveSession {
  return {
    platform: 'youtube',
    id,
    url,
    watchUrl,
    liveChatId,
    end: async () => {
      const token = await getToken();
      await call(f, token, 'POST', `/liveBroadcasts/transition?broadcastStatus=complete&id=${encodeURIComponent(id)}&part=status`).catch(() => undefined);
    },
  };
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
