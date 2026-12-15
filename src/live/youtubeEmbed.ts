import { canonicalEnum, canonicalId, canonicalTrim , parseJsonText} from './inputLimits';

/**
 * The YouTube video id inside a watch link (item 48). The live snapshot's
 * watch pair carries the broadcast's own URL — the one the app itself created
 * (youtu.be/<id> from the YouTube API) — so the id is read from that link,
 * never looked up. Anything else (a Facebook link, a channel page, junk)
 * yields null and the live page simply shows no embed.
 */
export function youTubeVideoId(watchUrl: string | null | undefined): string | null {
  if (!watchUrl) return null;
  let url: URL;
  try {
    const trimmed = canonicalTrim(watchUrl);
    url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(trimmed) ? trimmed : `https://${trimmed.replace(/^\/\//, '')}`);
  } catch {
    return null;
  }
  const host = canonicalId(url.hostname).replace(/\.+$/, '');
  const idOk = (s: string | null | undefined): string | null => {
    const id = canonicalId(s);
    return /^[A-Za-z0-9_-]{6,20}$/.test(id) ? id : null;
  };
  if (host === 'youtu.be' || host.endsWith('.youtu.be')) return idOk(url.pathname.split('/').filter(Boolean)[0]);
  if (host === 'youtube.com' || host.endsWith('.youtube.com') ||
    host === 'youtube-nocookie.com' || host.endsWith('.youtube-nocookie.com')) {
    if (canonicalEnum(url.pathname) === 'watch') return idOk(url.searchParams.get('v'));
    // An attribution_link wraps the watch URL in its u parameter.
    if (canonicalEnum(url.pathname) === 'attributionlink') {
      const inner = url.searchParams.get('u') ?? '';
      try { return idOk(new URL(inner, 'https://youtube.com').searchParams.get('v')); } catch { return null; }
    }
    const parts = url.pathname.split('/').filter(Boolean);
    if (['live', 'embed', 'shorts', 'v', 'e'].includes(canonicalEnum(parts[0])) && parts[1]) return idOk(parts[1]);
  }
  return null;
}

/**
 * The identity the in-app player presents to YouTube: the app's own public
 * origin — the same origin the web build is served from, whose embeds
 * already work. Since 2025 YouTube refuses an embedded player it cannot
 * identify: the player request MUST carry an HTTP Referer naming the
 * embedding site, or the player shows "Error 153 — video player
 * configuration error" (the IFrame API reference defines 153 exactly as a
 * missing Referer / API-client identification). A WebView has no page to
 * derive a Referer from, so the native player loads a local HTML page
 * with this origin as its base URL (YouTube's documented WebView fix),
 * which makes the document — and therefore the Referer of the player
 * request inside it — this origin. The base must NOT be youtube.com:
 * a page claiming to BE youtube.com is rejected with error 152 instead.
 */
export const YOUTUBE_EMBED_ORIGIN = 'https://owesistudio.github.io';

/**
 * The OFFICIAL YouTube embed URL for a video id. No autoplay parameter is
 * ever added: the player sits paused behind its own play button until the
 * viewer taps it, so views and watch time are genuine viewer plays that
 * count for the channel — exactly FAISAL's condition for this feature.
 * `startSeconds` (item 93) seeks the player to a highlight moment; it is
 * not autoplay — the viewer still presses play themselves. `origin` is
 * passed only by the native player page (below), where it must match the
 * page's base-URL origin; the web iframe omits it and is unchanged.
 */
export function youTubeEmbedUrl(videoId: string, startSeconds?: number, origin?: string): string {
  const start = startSeconds && startSeconds > 0 ? `&start=${String(Math.floor(startSeconds))}` : '';
  const org = origin ? `&origin=${encodeURIComponent(origin)}` : '';
  return `https://www.youtube.com/embed/${canonicalId(videoId)}?rel=0${start}${org}`;
}

/** The message type the native player page posts back on a player error. */
export const YOUTUBE_PLAYER_ERROR_MESSAGE = 'cwm-yt-player-error';

/**
 * The HTML page the native WebView loads for the in-app player. It builds
 * the player through YouTube's IFrame API (rather than pointing the
 * WebView straight at the embed URL) for two reasons:
 *
 * 1. Identification (error 153): loaded with `baseUrl` =
 *    YOUTUBE_EMBED_ORIGIN, this page's document origin is the app's own,
 *    so the player request carries the Referer YouTube requires; the
 *    `origin` player parameter matches it. A bare `source={{ uri }}`
 *    navigation to the embed URL has no embedding page at all — no
 *    Referer — which is exactly what produced error 153 on device.
 * 2. Error signal: the API's `onError` event is the only way to hear
 *    about failures YouTube renders INSIDE the player (a plain iframe is
 *    cross-origin and silent). Genuine configuration/embedding errors are
 *    posted back to the app, which swaps in its Watch-on-YouTube button
 *    instead of leaving YouTube's error page on screen.
 *
 * The page also pins the recommended referrer policy as a meta tag, and
 * never autoplays: the player cues the video behind its own play button.
 */
export function youTubePlayerHtml(videoId: string, startSeconds?: number): string {
  const start = startSeconds && startSeconds > 0 ? Math.floor(startSeconds) : 0;
  const config = JSON.stringify({
    videoId,
    start,
    origin: YOUTUBE_EMBED_ORIGIN,
    errorType: YOUTUBE_PLAYER_ERROR_MESSAGE,
  });
  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no" />
<meta name="referrer" content="strict-origin-when-cross-origin" />
<style>
  html, body { margin: 0; padding: 0; width: 100%; height: 100%; background: #000; overflow: hidden; }
  #player, #player iframe { position: absolute; top: 0; left: 0; width: 100%; height: 100%; }
</style>
</head>
<body>
<div id="player"></div>
<script>
  var CWM = ${config};
  var tag = document.createElement('script');
  tag.src = 'https://www.youtube.com/iframe_api';
  document.head.appendChild(tag);
  function onYouTubeIframeAPIReady() {
    new YT.Player('player', {
      width: '100%',
      height: '100%',
      videoId: CWM.videoId,
      playerVars: {
        rel: 0,
        playsinline: 1,
        start: CWM.start,
        origin: CWM.origin
      },
      events: {
        onError: function (e) {
          if (window.ReactNativeWebView) {
            window.ReactNativeWebView.postMessage(JSON.stringify({ type: CWM.errorType, code: e.data }));
          }
        }
      }
    });
  }
</script>
</body>
</html>`;
}

/**
 * The player error code inside a message posted by the player page, or
 * null when the message is anything else (other WebView traffic, junk).
 */
export function youTubePlayerErrorCode(data: string): number | null {
  try {
    const parsed: unknown = parseJsonText(data);
    if (parsed && typeof parsed === 'object' && (parsed as { type?: unknown }).type === YOUTUBE_PLAYER_ERROR_MESSAGE) {
      const code = (parsed as { code?: unknown }).code;
      return typeof code === 'number' ? code : null;
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * The player errors that mean "this embed cannot play here" — the page
 * should fall back to its external Watch button rather than leave
 * YouTube's own error card inside the little player box:
 * 101 / 150 — the owner does not allow embedding (150 is 101's twin);
 * 153 — player configuration error (the missing-Referer refusal).
 * Other codes (2 bad parameter, 5 player failure, 100 not found) keep
 * YouTube's own message, which describes those better than a button swap.
 */
export function isYouTubeEmbedFatalError(code: number): boolean {
  return code === 101 || code === 150 || code === 153;
}

/**
 * The native player's navigation lock: the WebView may only ever show
 * the player page itself and the player loads inside it. Everything else
 * — a tap on the video title or logo, an end-screen card, anything that
 * would walk off to a watch page, the Shorts feed, a channel page, or
 * another site entirely — is refused, so the little 16:9 box can never
 * turn into a YouTube browser and lose the match. The player's own
 * fullscreen control is not a navigation and keeps working; the live
 * page's red Watch button remains the only route out to YouTube.
 */
export function isYouTubeEmbedNavigation(url: string): boolean {
  if (url === 'about:blank') return true;
  let parsed: URL;
  try {
    parsed = new URL(canonicalTrim(url));
  } catch {
    return false;
  }
  if (parsed.origin === YOUTUBE_EMBED_ORIGIN) return true;
  const host = canonicalId(parsed.hostname).replace(/^www\.|^m\./, '').replace(/\.+$/, '');
  if ((host === 'youtube.com' || host === 'youtube-nocookie.com') && canonicalEnum(parsed.pathname.split('/').filter(Boolean)[0]) === 'embed') return true;
  return false;
}

/**
 * The plain watch-page URL for a video, with a `t=` seek when a highlight's
 * second is known (item 93) — what opens (the YouTube app or the browser)
 * when a viewer taps a moment and no in-app player is on the page.
 */
export function youTubeWatchUrl(videoId: string, t?: number): string {
  const seek = t && t > 0 ? `&t=${String(Math.floor(t))}s` : '';
  return `https://www.youtube.com/watch?v=${canonicalId(videoId)}${seek}`;
}

/**
 * What the live page shows for the match's YouTube stream, on every
 * platform: the in-app player while a video id exists and the player has
 * not failed; otherwise the external "Watch on YouTube" button when a
 * YouTube link exists at all (no parseable id — or a player that errored,
 * so the viewer is never left staring at a dead frame); otherwise nothing.
 * The player is the SAME official player everywhere — an iframe on web,
 * a WebView-hosted player page (identified by the app's own origin) in
 * the app.
 */
export type YouTubeArea = 'player' | 'button' | 'none';
export function youTubeArea(videoId: string | null, hasLink: boolean, playerFailed: boolean): YouTubeArea {
  if (videoId && !playerFailed) return 'player';
  if (hasLink) return 'button';
  return 'none';
}
