/**
 * Mirror live (FAISAL, 2026-12-15): one phone goes live to Facebook, the
 * second phone shows THAT live full-screen and goes live to YouTube with
 * it (and the other way round) — one scoring, one set of graphics, no
 * double heat/internet on one phone. The source picture already carries
 * the scoreboard, so the mirror phone draws nothing of its own over it.
 *
 * This module turns the pasted watch link into a playable stream URL:
 *  - a direct .m3u8 / .mpd / video-file link plays as-is;
 *  - a YouTube watch/live/shorts link resolves through YouTube's player
 *    endpoint to its HLS manifest or a muxed format (public only — a
 *    private video that needs sign-in cannot be mirrored, and says so);
 *  - a Facebook watch/live/reel/video link resolves through the Graph
 *    API `source` field with a saved Facebook token from this phone,
 *    falling back to the public page's playable URL for a public
 *    reel/video the token cannot read.
 *
 * Live AND recorded video both mirror (FAISAL, 2026-12-15 night: a
 * Facebook reel must work too). `live` in the result tells the player
 * which: a live rides the live edge and reconnects, a recorded
 * reel/video/shorts starts at the beginning and loops until Hide.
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
  | {
      ok: true;
      url: string;
      label: string;
      live: boolean;
      userAgent?: string;
      /** Separate audio track URL (YouTube VOD adaptive formats): the
       *  player merges it with the video-only `url`. */
      audioUrl?: string;
      /** Source broadcast exists but its encoder is not sending
       *  ("No input" in YouTube Studio): the manifest is a frozen
       *  DVR window. Renewing into it replays the same seconds and
       *  freezes again, so the caller waits instead of restarting. */
      sourceStalled?: boolean;
      warning?: string;
    }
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
  if (url.username || url.password) return null;
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  const host = url.hostname.toLowerCase().replace(/^(www\.|m\.|music\.)/, '');
  const path = url.pathname;

  if (/\.(m3u8|mpd|mp4|webm|mov|m4v)$/i.test(path)) return { source: 'direct', id: '', link };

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
    // Reels: facebook.com/reel/{id}/ (and the older /reels/{id}/). This
    // shape was missing, so a reel link fell through to "link samajh
    // nahi aya" — connecting flashed for a moment, then Show returned.
    const reelAt = Math.max(seg.indexOf('reel'), seg.indexOf('reels'));
    if (reelAt >= 0 && /^\d{5,}$/.test(seg[reelAt + 1] ?? '')) {
      return { source: 'facebook', id: seg[reelAt + 1], link };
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
    if (res.status === 401 || res.status === 403) throw new Error('access');
    if (!res.ok && res.status !== 400) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * YouTube's player endpoint returns streamingData.hlsManifestUrl for a
 * public live. Several client contexts are tried in turn because
 * YouTube retires them over time — and because one client being told
 * "Sign in to confirm you're not a bot" does NOT mean the live is
 * private: FAISAL's public live with 200 watching was refused as
 * "public nahi hai" because the first client's sign-in/bot refusal
 * broke the loop and was reported as a privacy refusal. Only an
 * explicit private/removed refusal stops the loop now; sign-in/bot/
 * age refusals move on to the next client, then to the watch page.
 */
// Client versions must stay current: YouTube retires old ones with
// HTTP 400 "Precondition check failed" (19.x died by 2026-12-16 —
// every client failed, only the watch-page scrape resolved, and its
// segments 403 in the player: black screen, "jud raha hai").
// Verified live against FAISAL's Windies link 2026-12-16: ANDROID
// 20.10.38 returns OK + HLS and its segments fetch 200.
const YT_CLIENTS: { name: string; version: string; ua: string; extra?: Record<string, string | number> }[] = [
  { name: 'ANDROID', version: '20.10.38', ua: 'com.google.android.youtube/20.10.38 (Linux; U; Android 14) gzip', extra: { androidSdkVersion: 34, osName: 'Android', osVersion: '14' } },
  { name: 'IOS', version: '20.10.4', ua: 'com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)', extra: { deviceMake: 'Apple', deviceModel: 'iPhone16,2', osName: 'iPhone', osVersion: '18.3.2.22D82' } },
  { name: 'ANDROID_VR', version: '1.60.19', ua: 'com.google.android.apps.youtube.vr.oculus/1.60.19 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip' },
  { name: 'TVHTML5', version: '7.20241113.17.00', ua: 'Mozilla/5.0 (SMART-TV; Linux; Tizen 6.5) AppleWebkit/538.1 (KHTML, like Gecko) SamsungBrowser/4.0 TV Safari/538.1' },
  { name: 'MWEB', version: '2.20241120.01.00', ua: 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36' },
  { name: 'WEB', version: '2.20241120.01.00', ua: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36' },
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
          context: { client: { clientName: client.name, clientVersion: client.version, hl: 'en', gl: 'PK', ...(client.extra ?? {}) } },
          playbackContext: { contentPlaybackContext: { html5Preference: 'HTML5_PREF_WANTS' } },
        }),
      })) as {
        playabilityStatus?: { status?: string; reason?: string };
        streamingData?: {
          hlsManifestUrl?: string;
          formats?: { url?: string; mimeType?: string; width?: number; height?: number; audioQuality?: string }[];
          adaptiveFormats?: {
            url?: string; mimeType?: string; width?: number; height?: number;
            audioQuality?: string; bitrate?: number;
          }[];
        };
        videoDetails?: { isLive?: boolean; title?: string };
      };
      const status = json.playabilityStatus?.status;
      if (status && status !== 'OK') {
        const reason = json.playabilityStatus?.reason?.trim() || status;
        // Keep the strongest refusal for the final message, but only a
        // truly private/removed video stops the loop: "sign in" here
        // is usually YouTube's bot check on this client context, and
        // the next client (or the watch page) often succeeds on the
        // very same public live.
        if (/private|removed/i.test(reason)) { refusal = reason; break; }
        // Geo-blocked official live (Windies live, 2026-12-16): every
        // client from this phone gets the same country refusal, and
        // the watch page can still carry a manifest whose segments
        // then 403 in the player — black screen, "jud raha hai".
        // Stop here and say it plainly instead.
        if (/not available in your country|unavailable in your|geo|region/i.test(reason)) { refusal = reason; break; }
        if (!refusal || /private|members/i.test(reason)) refusal = reason;
        continue;
      }
      if (status !== 'OK') continue;
      const live = json.videoDetails?.isLive === true;
      // Status OK + this reason + isLive = broadcast created but no
      // input reaching YouTube (source phone stopped sending;
      // fgMHQwiR5iM, 2026-12-18: manifest media-sequence frozen,
      // mirror froze, reconnect replayed the same DVR window).
      const sourceStalled = live && /technical difficulties/i.test(json.playabilityStatus?.reason ?? '');
      const stall = sourceStalled
        ? { sourceStalled: true, warning: 'Source live par video nahi aa rahi (YouTube: No input) — source phone par live check karen. Mirror intezar karega, input wapis ate hi chal parega.' }
        : {};
      const label = json.videoDetails?.title?.trim() || (live ? 'YouTube live' : 'YouTube video');
      const hls = json.streamingData?.hlsManifestUrl;
      if (typeof hls === 'string' && hls.startsWith('https://')) {
        // The manifest is issued to this client identity; the player
        // must fetch segments with the same User-Agent or YouTube can
        // refuse them (black screen, buffering forever).
        return { ok: true, url: hls, label, live, userAgent: client.ua, ...stall };
      }
      // A recorded video/shorts often has no HLS manifest on some
      // clients; its muxed formats carry audio+video in one file,
      // which is exactly what the mirror player needs. Adaptive
      // (video-only) formats are never used — they would be silent.
      const muxed = (json.streamingData?.formats ?? [])
        .filter((fmt) => typeof fmt.url === 'string' && fmt.url.startsWith('https://')
          && (fmt.audioQuality || /mp4a|opus/i.test(fmt.mimeType ?? '')))
        .sort((a, b) => (b.height ?? 0) - (a.height ?? 0));
      const pick = muxed.find((fmt) => (fmt.height ?? 0) <= 1080) ?? muxed[muxed.length - 1];
      if (pick?.url) return { ok: true, url: pick.url, label, live, userAgent: client.ua, ...stall };
      // Most recorded videos now come back adaptive-only on the
      // clients that answer at all (FAISAL's tape-ball final VOD,
      // 2026-12-16: ANDROID/IOS OK but no muxed format and no HLS;
      // every other client bot-checked — the mirror refused a
      // perfectly public video). Take the best H.264 video track
      // (≤1080p, every phone decodes it) plus the best AAC audio
      // track; the player merges the two.
      const adaptive = (json.streamingData?.adaptiveFormats ?? [])
        .filter((fmt) => typeof fmt.url === 'string' && fmt.url.startsWith('https://'));
      const video = adaptive
        .filter((fmt) => /^video\/mp4/i.test(fmt.mimeType ?? '') && /avc1/i.test(fmt.mimeType ?? '')
          && (fmt.height ?? 0) > 0 && (fmt.height ?? 0) <= 1080)
        .sort((a, b) => (b.height ?? 0) - (a.height ?? 0))[0];
      const audio = adaptive
        .filter((fmt) => /^audio\/mp4/i.test(fmt.mimeType ?? ''))
        .sort((a, b) => (b.bitrate ?? 0) - (a.bitrate ?? 0))[0];
      if (video?.url && audio?.url) {
        return { ok: true, url: video.url, audioUrl: audio.url, label, live, userAgent: client.ua, ...stall };
      }
      // Playable but this client gave no usable URL: try the next one.
    } catch {
      // Network/client refusal: try the next client context.
    }
  }
  // Last road: the public watch page embeds the same player response,
  // HLS manifest included. This is what a browser gets, so a public
  // live the player endpoint bot-checked still resolves here.
  if (/not available in your country|unavailable in your|geo|region/i.test(refusal)) {
    return { ok: false, message: 'Ye live is mulk mein available nahi hai — doosra link lagayen.' };
  }
  const page = await scrapeYouTubePage(id, f);
  if (page) return page;
  if (/private/i.test(refusal)) {
    return { ok: false, message: 'Ye YouTube video/live private hai — mirror ke liye Public hona chahiye.' };
  }
  if (/removed|unavailable/i.test(refusal)) {
    return { ok: false, message: 'Ye YouTube video/live ab maujood nahi hai — doosra link lagayen.' };
  }
  if (/members/i.test(refusal)) {
    return { ok: false, message: 'Ye YouTube live sirf members ke liye hai — mirror nahi ho sakta.' };
  }
  if (/sign in|bot|age/i.test(refusal)) {
    return { ok: false, message: 'YouTube ne is phone se ye link nahi khola (sign-in check). Thodi dair baad dobara Show dabayen, ya live ka naya link copy karke lagayen.' };
  }
  return { ok: false, message: 'YouTube link nahi khul saka — internet check karke dobara koshish karen.' };
}

/** HLS manifest + live flag out of the public watch/live page HTML. */
async function scrapeYouTubePage(id: string, f: FetchLike): Promise<MirrorResolve | null> {
  for (const pageUrl of [`https://www.youtube.com/watch?v=${id}`, `https://www.youtube.com/live/${id}`]) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 12000);
    try {
      const res = await f(pageUrl, {
        method: 'GET',
        redirect: 'follow',
        signal: ctrl.signal,
        headers: {
          'User-Agent': 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36',
          'Accept-Language': 'en-US,en;q=0.9',
        },
      });
      if (typeof res.text !== 'function') continue;
      const html = await res.text().catch(() => '');
      const m = /"hlsManifestUrl"\s*:\s*"([^"]+)"/.exec(html);
      if (!m) continue;
      let url = m[1];
      try { url = JSON.parse(`"${url.replace(/"/g, '\\"')}"`) as string; } catch { /* keep raw */ }
      url = url.replace(/\\\//g, '/').replace(/&amp;/g, '&');
      let host = '';
      try { host = new URL(url).hostname.toLowerCase(); } catch { continue; }
      if (!url.startsWith('https://') || !host.endsWith('.googlevideo.com')) continue;
      const live = /"isLive"\s*:\s*true/.test(html);
      const title = /"title"\s*:\s*"([^"]{1,120})"/.exec(html)?.[1];
      return { ok: true, url, label: title?.trim() || (live ? 'YouTube live' : 'YouTube video'), live, userAgent: 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36' };
    } catch {
      // Next page shape.
    } finally {
      clearTimeout(timer);
    }
  }
  return null;
}

/**
 * Facebook gives a playable `source` URL only to a token that can see
 * the video (the account/page saved on this phone). fb.watch and share
 * links carry no id, so they are followed to the canonical URL first.
 * Live, reel and recorded video all resolve; `live_status` only sets
 * the live flag. A public reel/video the token cannot read falls back
 * to the playable URL embedded in its public page.
 */
/** Crawler identity for Facebook page/embed fetches. With a
 *  mobile identity (the phone's default fetch UA) Facebook serves the
 *  embed plugin a login wall with no hd_src, so a PUBLIC reel failed
 *  with "account connect karen" even though no account is needed
 *  (FAISAL, 2026-12-16; reproduced: same link resolves with no UA,
 *  fails with a mobile UA). */
const FB_PAGE_HEADERS = {
  // Not a desktop-browser UA: Facebook 400s that without the full
  // browser header set. The crawler identity is what the public
  // embed exists for, and it returns hd_src unauthenticated.
  'User-Agent': 'facebookexternalhit/1.1',
  'Accept-Language': 'en-US,en;q=0.9',
};

export async function resolveFacebookMirror(
  parsed: MirrorLink,
  tokens: string[],
  f: FetchLike = fetch,
): Promise<MirrorResolve> {
  const saved = [...new Set(tokens.filter((token) => token.trim()))];
  let id = parsed.id;
  let pageHtml = '';
  if (!id) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 12000);
    try {
      const res = await f(parsed.link, { method: 'GET', redirect: 'follow', signal: ctrl.signal, headers: FB_PAGE_HEADERS });
      const final = parseMirrorLink(res.url || '');
      if (final?.source === 'facebook' && final.id) id = final.id;
      if (typeof res.text === 'function') pageHtml = await res.text().catch(() => '');
    } catch {
      return { ok: false, message: 'Facebook share link nahi khula. Internet check karen ya poora watch/reel link lagayen.' };
    } finally {
      clearTimeout(timer);
    }
  }
  let denied = false;
  let missing = false;
  if (id) {
    for (const token of saved) {
      try {
        const json = (await fetchJson(
          f,
          `https://graph.facebook.com/v21.0/${encodeURIComponent(id)}?fields=source,live_status,title`,
          { method: 'GET', headers: { Authorization: `Bearer ${token}` }, redirect: 'error' },
        )) as { source?: string; live_status?: string; title?: string; error?: { message?: string } };
        if (json.error) { denied = true; continue; }
        if (typeof json.source === 'string' && json.source.startsWith('https://')) {
          // Live or recorded (reel/video/ended live): both mirror now.
          // Issue 35: live_status alone misread a running live as
          // recorded (missing/other value while the encoder sends),
          // and the player then looped it from the start instead of
          // riding the live edge. An HLS (.m3u8) source IS a live —
          // Facebook serves recorded video as an mp4 file.
          const live = json.live_status === 'LIVE' || /\.m3u8(\?|#|$)/i.test(json.source);
          return { ok: true, url: json.source, label: json.title?.trim() || (live ? 'Facebook live' : 'Facebook video'), live };
        }
        missing = true;
      } catch (err) {
        if (err instanceof Error && err.message === 'access') denied = true;
      }
    }
  }
  // Public reel/video fallback: the watch/reel page itself carries a
  // playable CDN URL. This covers a public reel whose owner is not the
  // connected account (Graph `source` refuses those) and no-token use.
  const scraped = await scrapeFacebookPlayable(parsed.link, pageHtml, f, id);
  if (scraped) {
    // Issue 35: the scrape road forced live:false, so a Facebook
    // LIVE reached through it looped from the start. The page's own
    // live markers, an HLS playable, or a /live link shape say live.
    const live = scraped.live || /\/live(\/|\?|$)/i.test(parsed.link);
    return { ok: true, url: scraped.url, label: live ? 'Facebook live' : 'Facebook video', live };
  }
  if (!saved.length) {
    return {
      ok: false,
      message: 'Facebook mirror ke liye is phone par wahi Facebook account connect hona chahiye jis ki live/video hai (Live settings se connect karen), ya public reel/video ka link lagayen.',
    };
  }
  if (!id) {
    return { ok: false, message: 'Facebook link se video nahi mila — Facebook app mein live/reel/video khol kar Share se poora link copy karen.' };
  }
  if (missing) return { ok: false, message: 'Facebook ne playable video nahi diya. Account access check karen ya direct link lagayen.' };
  if (denied) return { ok: false, message: 'Facebook access nahi mila. Source account/Page dobara connect karen.' };
  return {
    ok: false,
    message: 'Facebook tak rabta nahi hua. Internet check karke dobara koshish karen.',
  };
}

/**
 * Pulls a playable fbcdn URL out of a public Facebook watch/reel page.
 * The logged-out reel/watch page itself no longer carries one (checked
 * 2026-12-16 with a public share/r link: page loads, no playable_url,
 * no .mp4), but the public embed plugin page for the same video does
 * (hd_src/sd_src) — it is built for unauthenticated embedding. So:
 * known page HTML first, then the embed plugin, then the page itself.
 */
async function scrapeFacebookPlayable(
  link: string,
  knownHtml: string,
  f: FetchLike,
  id = '',
): Promise<{ url: string; live: boolean } | null> {
  const fromKnown = extractFacebookPlayable(knownHtml);
  if (fromKnown) return { url: fromKnown, live: facebookHtmlIsLive(knownHtml) || /\.m3u8(\?|#|$)/i.test(fromKnown) };
  const href = id ? `https://www.facebook.com/reel/${id}/` : link;
  const embed = await fetchFacebookHtml(
    f,
    `https://www.facebook.com/plugins/video.php?href=${encodeURIComponent(href)}&show_text=false`,
  );
  const fromEmbed = extractFacebookPlayable(embed);
  if (fromEmbed) return { url: fromEmbed, live: facebookHtmlIsLive(embed) || /\.m3u8(\?|#|$)/i.test(fromEmbed) };
  if (knownHtml) return null;
  const page = await fetchFacebookHtml(f, link);
  const fromPage = extractFacebookPlayable(page);
  return fromPage ? { url: fromPage, live: facebookHtmlIsLive(page) || /\.m3u8(\?|#|$)/i.test(fromPage) } : null;
}

async function fetchFacebookHtml(f: FetchLike, url: string): Promise<string> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 12000);
  try {
    const res = await f(url, { method: 'GET', redirect: 'follow', signal: ctrl.signal, headers: FB_PAGE_HEADERS });
    if (typeof res.text !== 'function') return '';
    return await res.text().catch(() => '');
  } catch {
    return '';
  } finally {
    clearTimeout(timer);
  }
}

/** Facebook page markers that the video is live right now (issue 35). */
function facebookHtmlIsLive(html: string): boolean {
  return /"is_live"\s*:\s*true|"live_status"\s*:\s*"LIVE"|"broadcast_status"\s*:\s*"live"/i.test(html ?? '');
}

function extractFacebookPlayable(html: string): string | null {
  if (!html) return null;
  for (const key of ['playable_url_quality_hd', 'playable_url', 'browser_native_hd_url', 'browser_native_sd_url', 'hd_src', 'sd_src']) {
    const m = new RegExp(`"${key}"\\s*:\\s*"([^"]+)"`).exec(html);
    if (!m) continue;
    let url = m[1];
    try { url = JSON.parse(`"${url.replace(/"/g, '\\"')}"`) as string; } catch { /* keep raw */ }
    url = url.replace(/\\\//g, '/').replace(/&amp;/g, '&');
    try {
      const host = new URL(url).hostname.toLowerCase();
      if (url.startsWith('https://') && (host.endsWith('.fbcdn.net') || host.endsWith('.facebook.com'))) return url;
    } catch { /* not a URL: keep looking */ }
  }
  return null;
}

/**
 * When a resolved stream URL stops working, in epoch ms, or null when
 * the URL carries no readable expiry. YouTube manifests carry
 * /expire/<unix> in the path (or ?expire=), Facebook CDN URLs carry
 * oe=<hex unix>. The caller re-resolves only as expiry approaches:
 * signed URLs differ on every resolve, so "URL changed" alone would
 * restart a healthy mirror on a timer and interrupt the picture.
 */
export function mirrorUrlExpiry(url: string): number | null {
  const path = /\/expire\/(\d{9,11})(?:\/|$)/.exec(url.split(/[?#]/)[0]);
  if (path) return Number(path[1]) * 1000;
  try {
    const q = new URL(url).searchParams;
    for (const key of ['expire', 'expires', 'exp']) {
      const v = q.get(key);
      if (v && /^\d{9,11}$/.test(v)) return Number(v) * 1000;
    }
    const oh = q.get('oe') ?? q.get('oh');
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
      message: 'Ye link samajh nahi aya — YouTube ya Facebook ki live, reel ya video ka link lagayen (Share se copy karen).',
    };
  }
  if (parsed.source === 'direct' && (mirrorUrlExpiry(parsed.link) ?? Infinity) <= Date.now()) {
    return { ok: false, message: 'Link expire ho gaya. Naya link lagayen.' };
  }
  if (parsed.source === 'direct') {
    const playlist = /\.(m3u8|mpd)(\?|#|$)/i.test(parsed.link);
    return { ok: true, url: parsed.link, label: playlist ? 'Live link' : 'Video link', live: playlist };
  }
  if (parsed.source === 'youtube') return resolveYouTubeMirror(parsed.id, f);
  return resolveFacebookMirror(parsed, fbTokens, f);
}

// Never rotate a healthy player for a cosmetic signature change. A late
// recovery response must not undo a successful reconnect or a manual switch.
export function shouldRenewMirror(
  previous: string, candidate: string, requestedRecovery: boolean,
  stillRecovering: boolean, now: number,
): boolean {
  if (candidate === previous || (requestedRecovery && !stillRecovering)) return false;
  const fresh = mirrorUrlExpiry(candidate);
  if (fresh !== null && fresh <= now) return false;
  if (stillRecovering) return true;
  const expiry = mirrorUrlExpiry(previous);
  return expiry !== null && expiry - now < 120000 && fresh !== null && fresh > expiry + 30000;
}
