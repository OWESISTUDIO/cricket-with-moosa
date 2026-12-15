/**
 * Mirror live (FAISAL, 2026-12-15): one phone goes live to Facebook, the
 * second phone shows THAT live full-screen and goes live to YouTube with
 * it (and the other way round) — one scoring, one set of graphics, no
 * double heat/internet on one phone. The source picture already carries
 * the scoreboard, so the mirror phone draws nothing of its own over it.
 *
 * This module turns the pasted watch link into a playable stream URL:
 *  - a direct .m3u8 / .mpd link plays as-is;
 *  - a YouTube watch/live link resolves through YouTube's player endpoint
 *    to its HLS manifest (public lives only — a private/unlisted live
 *    that needs sign-in cannot be mirrored, and says so);
 *  - a Facebook watch/live link resolves through the Graph API `source`
 *    field with a saved Facebook token from this phone (the same account
 *    that is live); without a token Facebook gives no playable URL and
 *    the error says exactly that instead of failing silently.
 *
 * Every failure is a plain Roman-Urdu sentence the operator can act on.
 * Nothing here throws: resolveMirrorLink always returns a result.
 */

export type MirrorSource = 'youtube' | 'facebook' | 'direct';

export interface MirrorLink {
  source: MirrorSource;
  /** YouTube video id / Facebook video id / '' for a direct stream link. */
  id: string;
  /** The pasted link, trimmed. */
  link: string;
}

export type MirrorResolve =
  | { ok: true; url: string; label: string }
  | { ok: false; message: string };

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

const YT_ID = /^[A-Za-z0-9_-]{11}$/;

/** Pulls the first http(s) URL out of pasted share text ("Watch live: https://…"). */
export function extractLink(text: string): string {
  const m = /https?:\/\/[^\s<>"']+/i.exec(text ?? '');
  return (m ? m[0] : (text ?? '').trim()).replace(/[)\].,;]+$/, '');
}

/** Classifies a pasted link. Null when it is not a mirrorable live link at all. */
export function parseMirrorLink(text: string): MirrorLink | null {
  const link = extractLink(text);
  if (!link) return null;
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  const host = url.hostname.toLowerCase().replace(/^(www\.|m\.|music\.)/, '');
  const path = url.pathname;

  if (/\.(m3u8|mpd)(\?|$)/i.test(link)) return { source: 'direct', id: '', link };

  if (host === 'youtu.be') {
    const id = path.split('/').filter(Boolean)[0] ?? '';
    return YT_ID.test(id) ? { source: 'youtube', id, link } : null;
  }
  if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    const v = url.searchParams.get('v') ?? '';
    if (YT_ID.test(v)) return { source: 'youtube', id: v, link };
    const seg = path.split('/').filter(Boolean);
    if ((seg[0] === 'live' || seg[0] === 'shorts' || seg[0] === 'embed') && YT_ID.test(seg[1] ?? '')) {
      return { source: 'youtube', id: seg[1], link };
    }
    return null;
  }
  if (host === 'facebook.com' || host === 'fb.watch' || host === 'fb.com') {
    const v = url.searchParams.get('v') ?? '';
    if (/^\d{5,}$/.test(v)) return { source: 'facebook', id: v, link };
    const seg = path.split('/').filter(Boolean);
    // /{page}/videos/{id}/, /watch/live/?v= handled above, /{id}/videos/…
    const videosAt = seg.indexOf('videos');
    if (videosAt >= 0 && /^\d{5,}$/.test(seg[videosAt + 1] ?? '')) {
      return { source: 'facebook', id: seg[videosAt + 1], link };
    }
    // Share links carry no numeric id (fb.watch/…, facebook.com/share/v/…):
    // resolveFacebookMirror follows them to the canonical watch URL.
    if (host === 'fb.watch' || seg[0] === 'share') return { source: 'facebook', id: '', link };
    return null;
  }
  return null;
}

async function fetchJson(f: FetchLike, url: string, init: RequestInit, timeoutMs = 15_000): Promise<unknown> {
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
  try {
    const res = await f(url, { ...init, ...(ctrl ? { signal: ctrl.signal } : {}) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * YouTube's player endpoint with an iOS client context returns
 * streamingData.hlsManifestUrl for a public live. Several client
 * contexts are tried in turn because YouTube retires them over time;
 * a playability refusal (private, ended, sign-in) is reported as-is.
 */
const YT_CLIENTS: { name: string; version: string; ua: string }[] = [
  { name: 'IOS', version: '19.45.4', ua: 'com.google.ios.youtube/19.45.4 (iPhone16,2; U; CPU iOS 18_1_0 like Mac OS X;)' },
  { name: 'ANDROID', version: '19.44.38', ua: 'com.google.android.youtube/19.44.38 (Linux; U; Android 14) gzip' },
  { name: 'TVHTML5', version: '7.20241113.17.00', ua: 'Mozilla/5.0 (SMART-TV; Linux; Tizen 6.5) AppleWebkit/538.1 (KHTML, like Gecko) SamsungBrowser/4.0 TV Safari/538.1' },
];

export async function resolveYouTubeMirror(id: string, f: FetchLike = fetch): Promise<MirrorResolve> {
  let refusal = '';
  for (const client of YT_CLIENTS) {
    try {
      const json = (await fetchJson(f, 'https://www.youtube.com/youtubei/v1/player?prettyPrint=false', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'User-Agent': client.ua },
        body: JSON.stringify({
          videoId: id,
          context: { client: { clientName: client.name, clientVersion: client.version, hl: 'en', gl: 'PK' } },
          playbackContext: { contentPlaybackContext: { html5Preference: 'HTML5_PREF_WANTS' } },
        }),
      })) as {
        playabilityStatus?: { status?: string; reason?: string };
        streamingData?: { hlsManifestUrl?: string };
        videoDetails?: { isLive?: boolean; title?: string };
      };
      const hls = json.streamingData?.hlsManifestUrl;
      // An ended live keeps an HLS manifest (its DVR/VOD): mirroring it
      // would show a finished match as if it were live. isLive is the
      // authority when present, checked BEFORE the manifest is trusted.
      if (json.videoDetails && json.videoDetails.isLive === false) {
        refusal = 'ye live nahi hai';
        break;
      }
      if (typeof hls === 'string' && hls.startsWith('https://')) {
        return { ok: true, url: hls, label: json.videoDetails?.title?.trim() || 'YouTube live' };
      }
      const status = json.playabilityStatus?.status;
      if (status && status !== 'OK') {
        refusal = json.playabilityStatus?.reason?.trim() || status;
        // A private/ended live refuses every client the same way.
        if (/private|ended|removed|sign in|members/i.test(refusal)) break;
      } else if (json.videoDetails && !json.videoDetails.isLive) {
        refusal = 'ye live nahi hai';
        break;
      }
    } catch {
      // Network/client refusal: try the next client context.
    }
  }
  if (/private|sign in|members/i.test(refusal)) {
    return { ok: false, message: 'Ye YouTube live public nahi hai — mirror ke liye live Public hona chahiye.' };
  }
  if (/ended|removed|ye live nahi/i.test(refusal)) {
    return { ok: false, message: 'Ye YouTube live ab chal nahi raha — pehle doosre phone se live shuru karen, phir link lagayen.' };
  }
  return { ok: false, message: 'YouTube live ka link nahi khul saka — internet check karke dobara koshish karen.' };
}

/**
 * Facebook gives a playable `source` URL only to a token that can see
 * the video (the live account/page saved on this phone). fb.watch short
 * links carry no id, so they are followed to the canonical watch URL
 * first. A live that has ended still returns a source (the VOD) — the
 * live_status check refuses it so a finished match is never mirrored
 * as if it were live.
 */
export async function resolveFacebookMirror(
  parsed: MirrorLink,
  tokens: string[],
  f: FetchLike = fetch,
): Promise<MirrorResolve> {
  let id = parsed.id;
  if (!id) {
    try {
      const res = await f(parsed.link, { method: 'GET', redirect: 'follow' });
      const final = parseMirrorLink(res.url || '');
      if (final?.id) id = final.id;
    } catch {
      /* fall through to the no-id message */
    }
  }
  if (!id) {
    return { ok: false, message: 'Facebook link se video nahi mila — Facebook app mein live khol kar Share se poora link copy karen.' };
  }
  if (!tokens.length) {
    return {
      ok: false,
      message: 'Facebook mirror ke liye is phone par wahi Facebook account connect hona chahiye jis se live chal raha hai (Live settings se connect karen).',
    };
  }
  let sawEnded = false;
  for (const token of tokens) {
    try {
      const json = (await fetchJson(
        f,
        `https://graph.facebook.com/v21.0/${encodeURIComponent(id)}?fields=source,live_status,title&access_token=${encodeURIComponent(token)}`,
        { method: 'GET' },
      )) as { source?: string; live_status?: string; title?: string; error?: { message?: string } };
      if (json.live_status && json.live_status !== 'LIVE') {
        sawEnded = true;
        continue;
      }
      if (typeof json.source === 'string' && json.source.startsWith('https://')) {
        return { ok: true, url: json.source, label: json.title?.trim() || 'Facebook live' };
      }
    } catch {
      // This token cannot see it; try the next saved target.
    }
  }
  if (sawEnded) {
    return { ok: false, message: 'Ye Facebook live ab chal nahi raha — pehle doosre phone se live shuru karen, phir link lagayen.' };
  }
  return {
    ok: false,
    message: 'Facebook live nahi khul saka — is phone par wahi Facebook account/Page connect karen jis se live chal raha hai, phir dobara koshish karen.',
  };
}

/**
 * When a resolved stream URL stops working, in epoch ms, or null when
 * the URL carries no readable expiry. YouTube manifests carry
 * /expire/<unix> in the path (or ?expire=), Facebook CDN URLs carry
 * oh=<hex unix>. The caller re-resolves only as expiry approaches:
 * signed URLs differ on every resolve, so "URL changed" alone would
 * restart a healthy mirror on a timer and interrupt the picture.
 */
export function mirrorUrlExpiry(url: string): number | null {
  const path = /\/expire\/(\d{9,11})(?:\/|$)/.exec(url);
  if (path) return Number(path[1]) * 1000;
  try {
    const q = new URL(url).searchParams;
    for (const key of ['expire', 'expires', 'exp']) {
      const v = q.get(key);
      if (v && /^\d{9,11}$/.test(v)) return Number(v) * 1000;
    }
    const oh = q.get('oh');
    if (oh && /^[0-9a-f]{6,10}$/i.test(oh)) {
      const secs = parseInt(oh, 16);
      if (secs > 1_500_000_000 && secs < 4_000_000_000) return secs * 1000;
    }
  } catch {
    /* not a URL: no expiry to read */
  }
  return null;
}

/** One entry point for the UI. `fbTokens` are this phone's saved Facebook tokens. */
export async function resolveMirrorLink(
  text: string,
  fbTokens: string[] = [],
  f: FetchLike = fetch,
): Promise<MirrorResolve> {
  const parsed = parseMirrorLink(text);
  if (!parsed) {
    return {
      ok: false,
      message: 'Ye link samajh nahi aya — YouTube ya Facebook live ka link lagayen (doosre phone par live khol kar Share se copy karen).',
    };
  }
  if (parsed.source === 'direct') return { ok: true, url: parsed.link, label: 'Live link' };
  if (parsed.source === 'youtube') return resolveYouTubeMirror(parsed.id, f);
  return resolveFacebookMirror(parsed, fbTokens, f);
}
