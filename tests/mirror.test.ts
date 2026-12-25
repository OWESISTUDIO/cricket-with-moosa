import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { clearMirrorRoadHealth, shouldRenewMirror, extractLink, mirrorUrlExpiry, parseMirrorLink, resolveMirrorLink } from '../src/camera/mirror';

// Road health is session state: each test starts from the safest order.
beforeEach(() => clearMirrorRoadHealth());

const jsonRes = (body: unknown, ok = true, url = '') =>
  ({ ok, status: ok ? 200 : 500, url, json: async () => body }) as Response;

describe('parseMirrorLink', () => {
  it('parses every YouTube link shape', () => {
    for (const link of [
      'https://youtu.be/dQw4w9WgXcQ',
      'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      'https://www.youtube.com/live/dQw4w9WgXcQ?si=abc',
      'https://m.youtube.com/watch?v=dQw4w9WgXcQ&feature=share',
    ]) {
      expect(parseMirrorLink(link)).toMatchObject({ source: 'youtube', id: 'dQw4w9WgXcQ' });
    }
  });

  it('parses Facebook watch and videos links, and share text around them', () => {
    expect(parseMirrorLink('https://www.facebook.com/watch/?v=123456789012345')).toMatchObject({
      source: 'facebook',
      id: '123456789012345',
    });
    expect(parseMirrorLink('Live dekho https://www.facebook.com/mypage/videos/987654321098765/ abhi')).toMatchObject({
      source: 'facebook',
      id: '987654321098765',
    });
    expect(parseMirrorLink('https://fb.watch/abcXYZ/')).toMatchObject({ source: 'facebook', id: '' });
    // FAISAL's reel link shape (2026-12-15 night): /reel/{id}/ was not
    // parsed at all, so Show flashed "jud raha hai" and came back.
    expect(parseMirrorLink('https://www.facebook.com/reel/1071945595668483/?mibextid=Nif5oz')).toMatchObject({
      source: 'facebook',
      id: '1071945595668483',
    });
    expect(parseMirrorLink('https://www.facebook.com/share/r/1AbCdEf/')).toMatchObject({ source: 'facebook', id: '' });
    expect(parseMirrorLink('https://www.facebook.com/share/v/1AbCdEf/')).toMatchObject({ source: 'facebook', id: '' });
  });

  it('accepts a direct stream link and rejects everything else', () => {
    expect(parseMirrorLink('https://example.com/live/stream.m3u8?token=1')).toMatchObject({ source: 'direct' });
    expect(parseMirrorLink('https://example.com/live/stream.mpd')).toMatchObject({ source: 'direct' });
    expect(parseMirrorLink('https://example.com/clip.mp4')).toMatchObject({ source: 'direct' });
    expect(parseMirrorLink('')).toBeNull();
    expect(parseMirrorLink('hello')).toBeNull();
    expect(parseMirrorLink('https://www.youtube.com/@channel')).toBeNull();
    expect(parseMirrorLink('https://www.facebook.com/mypage')).toBeNull();
    expect(parseMirrorLink('javascript:alert(1)')).toBeNull();
  });

  it('extracts the URL from share text', () => {
    expect(extractLink('Watch: https://youtu.be/dQw4w9WgXcQ.')).toBe('https://youtu.be/dQw4w9WgXcQ');
  });
});

describe('resolveMirrorLink', () => {
  it('resolves a YouTube live to its HLS manifest', async () => {
    const f = async () =>
      jsonRes({
        playabilityStatus: { status: 'OK' },
        streamingData: { hlsManifestUrl: 'https://manifest.googlevideo.com/live.m3u8' },
        videoDetails: { isLive: true, title: 'Final match' },
      });
    await expect(resolveMirrorLink('https://youtu.be/dQw4w9WgXcQ', [], f)).resolves.toEqual({
      ok: true,
      url: 'https://manifest.googlevideo.com/live.m3u8',
      label: 'Final match',
      live: true,
      userAgent: expect.stringContaining('Safari/605.1.15'),
      road: 'yt-visionos',
    });
  });

  it('says plainly when the YouTube video/live is private', async () => {
    const priv = async () => jsonRes({ playabilityStatus: { status: 'LOGIN_REQUIRED', reason: 'This is a private video' } });
    const r1 = await resolveMirrorLink('https://youtu.be/dQw4w9WgXcQ', [], priv);
    expect(r1.ok).toBe(false);
    if (!r1.ok) expect(r1.message).toContain('private');

  });

  it('does not call a public live private when one client is bot-checked', async () => {
    // FAISAL: live public, 200 watching, app said "public nahi hai".
    // First client gets the sign-in/bot refusal; the next must be tried.
    let calls = 0;
    const f = async () => {
      calls++;
      return calls === 1
        ? jsonRes({ playabilityStatus: { status: 'LOGIN_REQUIRED', reason: "Sign in to confirm you're not a bot" } })
        : jsonRes({
            playabilityStatus: { status: 'OK' },
            streamingData: { hlsManifestUrl: 'https://manifest.googlevideo.com/live.m3u8' },
            videoDetails: { isLive: true, title: 'Match live' },
          });
    };
    const r = await resolveMirrorLink('https://www.youtube.com/live/dQw4w9WgXcQ', [], f);
    expect(r).toMatchObject({ ok: true, live: true });
    expect(calls).toBeGreaterThan(1);
  });

  it('falls back to the watch page HLS when every client is bot-checked', async () => {
    const html = '{"streamingData":{"hlsManifestUrl":"https:\\/\\/manifest.googlevideo.com\\/api\\/manifest\\/hls_variant\\/expire\\/1893456000\\/playlist\\/index.m3u8"},"videoDetails":{"isLive":true,"title":"Final"}}';
    const f = async (url: string) =>
      url.includes('youtubei')
        ? jsonRes({ playabilityStatus: { status: 'LOGIN_REQUIRED', reason: "Sign in to confirm you're not a bot" } })
        : ({ ok: true, status: 200, url, text: async () => html, json: async () => ({}) }) as Response;
    const r = await resolveMirrorLink('https://youtu.be/dQw4w9WgXcQ', [], f);
    expect(r).toMatchObject({ ok: true, live: true });
    if (r.ok) expect(r.url).toContain('googlevideo.com');
  });

  it('mirrors a recorded YouTube video/shorts as loopable VOD, not live', async () => {
    const vod = async () =>
      jsonRes({
        playabilityStatus: { status: 'OK' },
        streamingData: { hlsManifestUrl: 'https://manifest.googlevideo.com/vod.m3u8' },
        videoDetails: { isLive: false, title: 'Highlights' },
      });
    await expect(resolveMirrorLink('https://www.youtube.com/shorts/dQw4w9WgXcQ', [], vod)).resolves.toEqual({
      ok: true,
      url: 'https://manifest.googlevideo.com/vod.m3u8',
      label: 'Highlights',
      live: false,
      userAgent: expect.stringContaining('Safari/605.1.15'),
      road: 'yt-visionos',
    });
    // No HLS: pick the best muxed (audio+video) format <=1080p, never
    // a silent adaptive video-only format.
    const formats = async () =>
      jsonRes({
        playabilityStatus: { status: 'OK' },
        streamingData: {
          formats: [
            { url: 'https://googlevideo.com/v360', mimeType: 'video/mp4; codecs="avc1.42001E, mp4a.40.2"', height: 360 },
            { url: 'https://googlevideo.com/v720', mimeType: 'video/mp4; codecs="avc1.64001F, mp4a.40.2"', height: 720 },
            { url: 'https://googlevideo.com/silent1080', mimeType: 'video/mp4; codecs="avc1.640028"', height: 1080 },
          ],
        },
        videoDetails: { isLive: false, title: 'Clip' },
      });
    const r = await resolveMirrorLink('https://youtu.be/dQw4w9WgXcQ', [], formats);
    expect(r).toMatchObject({ ok: true, url: 'https://googlevideo.com/v720', live: false });
  });

  it('mirrors an adaptive-only YouTube VOD with separate audio track', async () => {
    // Real shape checked 2026-12-16 (youtu.be/wopFrCJjkbU): ANDROID
    // OK but no HLS and no muxed format — only adaptive video-only +
    // audio-only tracks. Pick best H.264 ≤1080 + best AAC; the
    // player merges them.
    const adaptive = async () =>
      jsonRes({
        playabilityStatus: { status: 'OK' },
        streamingData: {
          adaptiveFormats: [
            { url: 'https://googlevideo.com/vp91080', mimeType: 'video/webm; codecs="vp9"', height: 1080 },
            { url: 'https://googlevideo.com/avc720', mimeType: 'video/mp4; codecs="avc1.4D4020"', height: 720 },
            { url: 'https://googlevideo.com/avc1080', mimeType: 'video/mp4; codecs="avc1.64002A"', height: 1080 },
            { url: 'https://googlevideo.com/opus', mimeType: 'audio/webm; codecs="opus"', bitrate: 137000 },
            { url: 'https://googlevideo.com/aac', mimeType: 'audio/mp4; codecs="mp4a.40.2"', bitrate: 131000 },
          ],
        },
        videoDetails: { isLive: false, title: 'Final' },
      });
    const r = await resolveMirrorLink('https://youtu.be/wopFrCJjkbU', [], adaptive);
    expect(r).toMatchObject({
      ok: true,
      url: 'https://googlevideo.com/avc1080',
      audioUrl: 'https://googlevideo.com/aac',
      live: false,
    });
  });

  it('survives network failure on every client', async () => {
    const f = async () => {
      throw new Error('offline');
    };
    const r = await resolveMirrorLink('https://youtu.be/dQw4w9WgXcQ', [], f);
    expect(r.ok).toBe(false);
  });

  it('resolves a Facebook live through a saved token', async () => {
    const f = async (url: string) => {
      if (url.includes('fbcdn.net')) return { ok: true, status: 206, url, text: async () => '', json: async () => ({}) } as Response;
      expect(url).toContain('123456789012345');
      return jsonRes({ source: 'https://video.fbcdn.net/live.mp4', live_status: 'LIVE', title: 'Semi final' });
    };
    await expect(
      resolveMirrorLink('https://www.facebook.com/watch/?v=123456789012345', ['tok'], f),
    ).resolves.toEqual({ ok: true, url: 'https://video.fbcdn.net/live.mp4', label: 'Semi final', live: true, road: 'fb-graph' });
  });

  it('mirrors a Facebook reel / ended live as loopable VOD', async () => {
    const reel = async (url: string) => url.includes('fbcdn.net')
      ? ({ ok: true, status: 206, url, text: async () => '', json: async () => ({}) } as Response)
      : jsonRes({ source: 'https://video.fbcdn.net/reel.mp4', title: 'Reel' });
    await expect(
      resolveMirrorLink('https://www.facebook.com/reel/1071945595668483/', ['tok'], reel),
    ).resolves.toEqual({ ok: true, url: 'https://video.fbcdn.net/reel.mp4', label: 'Reel', live: false, road: 'fb-graph' });

    const ended = async (url: string) => url.includes('fbcdn.net')
      ? ({ ok: true, status: 206, url, text: async () => '', json: async () => ({}) } as Response)
      : jsonRes({ source: 'https://video.fbcdn.net/vod.mp4', live_status: 'VOD' });
    const r1 = await resolveMirrorLink('https://www.facebook.com/watch/?v=123456789012345', ['tok'], ended);
    expect(r1).toMatchObject({ ok: true, live: false });
  });

  it('falls back to the public page playable URL for a reel the token cannot read', async () => {
    const html = '<script>{"playable_url":"https:\\/\\/video.fkhi1-1.fna.fbcdn.net\\/v\\/reel.mp4?oh=abc&oe=70DBD880"}</script>';
    const f = async (url: string) =>
      url.includes('graph.facebook.com')
        ? jsonRes({ error: { message: 'no permission' } })
        : ({ ok: true, status: 200, url, text: async () => html, json: async () => ({}) }) as Response;
    const r = await resolveMirrorLink('https://www.facebook.com/reel/1071945595668483/', ['tok'], f);
    expect(r).toMatchObject({ ok: true, live: false });
    if (r.ok) expect(r.url).toContain('fbcdn.net');

    // No token and no public playable URL: plain connect message.
    const r2 = await resolveMirrorLink('https://www.facebook.com/watch/?v=123456789012345', [], async () =>
      ({ ok: true, status: 200, url: '', text: async () => '<html>login</html>', json: async () => ({}) }) as Response);
    expect(r2.ok).toBe(false);
    if (!r2.ok) expect(r2.message).toContain('connect');
  });

  it('resolves a public share/r reel with no token through the embed plugin', async () => {
    // Real shape checked 2026-12-16: share/r redirects to /reel/{id}/,
    // the logged-out reel page carries no playable URL, but the public
    // embed plugin page carries hd_src.
    const f = async (url: string) => {
      if (url.includes('plugins/video.php')) {
        expect(decodeURIComponent(url)).toContain('/reel/4760595187510447/');
        return {
          ok: true, status: 200, url,
          text: async () => '<script>{"hd_src":"https:\\/\\/video-sea5-1.xx.fbcdn.net\\/o1\\/v\\/reel.mp4?oe=70DBD880"}</script>',
          json: async () => ({}),
        } as Response;
      }
      return {
        ok: true, status: 200,
        url: 'https://www.facebook.com/reel/4760595187510447/?share_url=x',
        text: async () => '<html>reel page, no playable url</html>',
        json: async () => ({}),
      } as Response;
    };
    const r = await resolveMirrorLink('https://www.facebook.com/share/r/1EWzoRpidH/', [], f);
    expect(r).toMatchObject({ ok: true, live: false });
    if (r.ok) expect(r.url).toContain('fbcdn.net');
  });

  it('tries the next Facebook token when the first cannot see the live', async () => {
    let calls = 0;
    const f = async (url: string) => {
      if (url.includes('fbcdn.net')) return { ok: true, status: 206, url, text: async () => '', json: async () => ({}) } as Response;
      calls++;
      return calls === 1
        ? jsonRes({ error: { message: 'no permission' } })
        : jsonRes({ source: 'https://video.fbcdn.net/live.mp4', live_status: 'LIVE' });
    };
    const r = await resolveMirrorLink('https://www.facebook.com/watch/?v=123456789012345', ['a', 'b'], f);
    expect(r.ok).toBe(true);
  });

  it('rejects a nonsense link without any network call', async () => {
    let called = false;
    const r = await resolveMirrorLink('ye link nahi hai', [], async () => {
      called = true;
      return jsonRes({});
    });
    expect(r.ok).toBe(false);
    expect(called).toBe(false);
  });
});

describe('mirrorUrlExpiry', () => {
  it('reads YouTube path/query expiry and Facebook oh expiry', () => {
    expect(mirrorUrlExpiry('https://manifest.googlevideo.com/api/manifest/hls_variant/expire/1893456000/id/x/playlist/index.m3u8')).toBe(1893456000000);
    expect(mirrorUrlExpiry('https://example.com/live.m3u8?expire=1893456000')).toBe(1893456000000);
    expect(mirrorUrlExpiry(`https://video.fbcdn.net/v.mp4?oh=${(1893456000).toString(16)}`)).toBe(1893456000000);
    expect(mirrorUrlExpiry('https://example.com/live.m3u8')).toBeNull();
    expect(mirrorUrlExpiry('not a url')).toBeNull();
  });

  it('mirrors an ended YouTube live from its remaining HLS manifest as VOD', async () => {
    const f = async () => jsonRes({
      playabilityStatus: { status: 'OK' },
      streamingData: { hlsManifestUrl: 'https://manifest.googlevideo.com/vod.m3u8' },
      videoDetails: { isLive: false, title: 'Finished' },
    });
    const r = await resolveMirrorLink('https://youtu.be/dQw4w9WgXcQ', [], f);
    expect(r).toMatchObject({ ok: true, live: false });
  });
});

describe('Mirror source safety', () => {
  const yt = 'https://youtu.be/dQw4w9WgXcQ';
  const fb = 'https://facebook.com/watch/?v=123456789';
  it('ignores a manifest when the player refuses access; unconfirmed live plays as VOD', async () => {
    expect((await resolveMirrorLink(yt, [], async () => jsonRes({
      playabilityStatus: { status: 'LOGIN_REQUIRED' }, videoDetails: { isLive: true },
      streamingData: { hlsManifestUrl: 'https://example.org/media.m3u8' },
    }))).ok).toBe(false);
    expect(await resolveMirrorLink(yt, [], async () => jsonRes({
      playabilityStatus: { status: 'OK' }, videoDetails: {},
      streamingData: { hlsManifestUrl: 'https://example.org/media.m3u8' },
    }))).toMatchObject({ ok: true, live: false });
  });
  it('does not mistake a query, credentials or expired playlist for a usable stream', async () => {
    expect(parseMirrorLink('https://example.org/?file=x.mpd')).toBeNull();
    expect(parseMirrorLink('https://a:b@example.org/x.mpd')).toBeNull();
    expect((await resolveMirrorLink('https://example.org/a.m3u8?exp=1600000000')).ok).toBe(false);
    expect(mirrorUrlExpiry('https://example.org/a?oe=70DBD880&oh=hash')).toBe(1893456000000);
  });
  it('sends credentials only in Graph headers; no live_status means VOD', async () => {
    let request: [string, RequestInit?] | undefined;
    const result = await resolveMirrorLink(fb, ['private-token'], async (url, init) => {
      if (url.includes('graph.facebook.com')) request = [url, init];
      return jsonRes({ source: 'https://example.org/archive.mp4' });
    });
    expect(result).toMatchObject({ ok: true, live: false });
    expect(request?.[0]).not.toContain('private-token');
    expect(request?.[1]?.headers).toEqual({ Authorization: 'Bearer private-token' });
  });
  it('does not trust a share link redirecting to YouTube', async () => {
    const redirect = async () => jsonRes({}, true, yt);
    for (const tokens of [[], ['saved']]) {
      expect((await resolveMirrorLink('https://fb.watch/abc/', tokens, redirect)).ok).toBe(false);
    }
  });
});

describe('signed mirror link renewal', () => {
  const now = 1800000000000;
  const source = (seconds: number) => 'https://example.org/a.m3u8?expire=' + (now / 1000 + seconds);
  it('avoids repeated restarts over a four-hour match', () => {
    let current = source(3600);
    let switches = 0;
    for (let t = 0; t < 14400; t += 5) {
      if (shouldRenewMirror(current, source(t + 3600), false, false, now + t * 1000)) {
        current = source(t + 3600);
        switches++;
      }
    }
    expect(switches).toBe(4);
  });
  it('ignores recovered, unchanged, expired and barely extended links', () => {
    expect(shouldRenewMirror(source(10), source(900), true, false, now)).toBe(false);
    expect(shouldRenewMirror(source(10), source(10), true, true, now)).toBe(false);
    expect(shouldRenewMirror(source(10), source(-10), true, true, now)).toBe(false);
    expect(shouldRenewMirror(source(10), source(20), false, false, now)).toBe(false);
  });
  it('accepts fresh unmarked links during a real outage only', () => {
    const url = 'https://example.org/new.m3u8';
    expect(shouldRenewMirror(source(10), url, true, true, now)).toBe(true);
    expect(shouldRenewMirror(source(10), url, false, false, now)).toBe(false);
  });
});

describe('mirror black screen (FAISAL YouTube live, 2026-12-16)', () => {
  it('says a geo-blocked live is unavailable in this country, no manifest chase', async () => {
    let calls = 0;
    const f = async () => {
      calls++;
      return jsonRes({
        playabilityStatus: { status: 'UNPLAYABLE', reason: 'This live stream recording is not available in your country.' },
      });
    };
    const r = await resolveMirrorLink('https://www.youtube.com/live/hL1z0SplqKg', [], f);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toContain('is mulk mein available nahi');
    expect(calls).toBe(1);
  });

  it('returns the client User-Agent the manifest was issued to', async () => {
    const f = async () =>
      jsonRes({
        playabilityStatus: { status: 'OK' },
        streamingData: { hlsManifestUrl: 'https://manifest.googlevideo.com/live.m3u8' },
        videoDetails: { isLive: true, title: 'Final' },
      });
    const r = await resolveMirrorLink('https://www.youtube.com/live/hL1z0SplqKg', [], f);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.userAgent).toContain('Safari/605.1.15');
  });

  it('uses current YouTube client versions, not retired ones', () => {
    // 19.x clients died with HTTP 400 "Precondition check failed"
    // (2026-12-16, FAISAL's Windies live): resolver fell through to
    // the watch-page scrape whose segments 403 — black mirror.
    const src = readFileSync('src/camera/mirror.ts', 'utf8');
    expect(src).toContain("version: '20.10.38'");
    expect(src).not.toContain('19.44.38');
    expect(src).not.toContain('19.45.4');
  });

  it('player cap allows portrait video and fetches with the resolver identity', () => {
    const player = readFileSync(
      'modules/live-studio/android/src/main/java/expo/modules/livestudio/MirrorPlayer.kt',
      'utf8',
    );
    // 1920x1080 excluded a portrait reel's only video track.
    expect(player).toContain('setMaxVideoSize(1280, 1920)');
    expect(player).not.toContain('setMaxVideoSize(1920, 1080)');
    expect(player).toContain('setUserAgent(userAgent.ifBlank');
    expect(player).toContain('onTracksChanged');
    // Live target offset must exceed the 5 s segment duration, or
    // playback parks at the edge and freezes (picture, no motion).
    // Two segments (10 s) still froze/resumed in a cycle beside this
    // phone's own upload (FAISAL, 2026-12-18): three segments now.
    expect(player).toContain('setTargetOffsetMs(15_000)');
    expect(player).not.toContain('setTargetOffsetMs(4_000)');
    expect(player).not.toContain('setTargetOffsetMs(10_000)');
    // Reconnect keeps the last frame: in-place re-prepare, not a
    // released player over a black matte.
    expect(player).toContain('prepareSource(failed)');
    // Public FB reel needs no account: page/embed fetches carry
    // the crawler identity, not the phone's mobile UA (login wall).
    expect(readFileSync('src/camera/mirror.ts', 'utf8')).toContain('facebookexternalhit/1.1');
    const studio = readFileSync('src/camera/CameraStudio.tsx', 'utf8');
    // WhatsApp return with a mirror on must not remount the view.
    expect(studio).toContain("s === 'active' && !streaming && !mirrorRef.current");
    expect(studio).toContain('userAgent: mirror.userAgent');
    // Source audio tool: fits the rail, never mic-off/red while mirroring.
    expect(studio).toContain('<Tool icon="volume-high" label="Source" active');
    expect(studio).not.toContain("label={mirror ? 'Source audio'");
  });
});

describe('mirror freeze-resume + audio ahead of video (FAISAL, 2026-12-18)', () => {
  const player = readFileSync(
    'modules/live-studio/android/src/main/java/expo/modules/livestudio/MirrorPlayer.kt',
    'utf8',
  );
  const feed = readFileSync(
    'modules/live-studio/android/src/main/java/expo/modules/livestudio/FileAudioFeed.kt',
    'utf8',
  );

  it('resumes only with two segments buffered, not one', () => {
    // Resuming on 5 s froze, resumed and froze again while this
    // phone also uploaded its own stream.
    expect(player).toContain('setBufferDurationsMs(20_000, 40_000, 7_500, 10_000)');
  });

  it('caps adaptive renditions at 30 fps / 4 Mbps, progressive untouched', () => {
    // 720p60 decoded beside the stream encoder starved playback;
    // a hard cap on a single-rendition Facebook source would select
    // no video track at all, so caps follow the manifest type.
    expect(player).toContain('setMaxVideoFrameRate(if (adaptive) 30 else Int.MAX_VALUE)');
    expect(player).toContain('setMaxVideoBitrate(if (adaptive) 4_000_000 else Int.MAX_VALUE)');
    expect(player).toContain('applyTrackCaps()');
  });

  it('pins live speed to 1.0x so tee audio cannot drift against the mic path', () => {
    expect(player).toContain('setMinPlaybackSpeed(1.0f)');
    expect(player).toContain('setMaxPlaybackSpeed(1.0f)');
    expect(player).not.toContain('0.97f');
    expect(player).not.toContain('1.03f');
  });

  it('holds mirror audio back onto the picture (sink buffer + delay line)', () => {
    // Tee PCM is written one AudioTrack buffer before its frame
    // shows: pin that buffer and delay the external queue to match.
    expect(player).toContain('setMaxPcmBufferDurationUs(200_000)');
    expect(feed).toContain('EXTERNAL_DELAY_BYTES');
    expect(feed).toContain('held - EXTERNAL_DELAY_BYTES');
    expect(feed).toContain('val cap = EXTERNAL_MAX_BYTES');
  });

  it('keeps the last frame through more in-place reconnects', () => {
    expect(player).toContain('retries <= 4');
  });
});

describe('source no-input frozen manifest (fgMHQwiR5iM, 2026-12-18)', () => {
  it('flags a live whose encoder is not sending, HLS still returned', async () => {
    const f = async () =>
      jsonRes({
        playabilityStatus: { status: 'OK', reason: "We're experiencing technical difficulties." },
        streamingData: { hlsManifestUrl: 'https://manifest.googlevideo.com/live.m3u8' },
        videoDetails: { isLive: true, title: 'Royal stars vs Silver wolves' },
      });
    const r = await resolveMirrorLink('https://www.youtube.com/live/fgMHQwiR5iM', [], f);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.sourceStalled).toBe(true);
      expect(r.warning).toContain('No input');
    }
  });

  it('does not flag a healthy live', async () => {
    const f = async () =>
      jsonRes({
        playabilityStatus: { status: 'OK' },
        streamingData: { hlsManifestUrl: 'https://manifest.googlevideo.com/live.m3u8' },
        videoDetails: { isLive: true, title: 'Final' },
      });
    const r = await resolveMirrorLink('https://www.youtube.com/live/fgMHQwiR5iM', [], f);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.sourceStalled).toBeUndefined();
  });

  it('waits at the live edge instead of replaying the frozen window', () => {
    const player = readFileSync(
      'modules/live-studio/android/src/main/java/expo/modules/livestudio/MirrorPlayer.kt',
      'utf8',
    );
    expect(player).toContain('sourceWaitReported');
    expect(player).toContain('now - lastVideoAt < 120_000L');
    const studio = readFileSync('src/camera/CameraStudio.tsx', 'utf8');
    expect(studio).toContain('result.sourceStalled && recovering && !expiring');
  });
});

describe('mirror no-cut: freeze resumes same ball, never jumps to edge (FAISAL, 2026-12-19)', () => {
  const player = readFileSync(
    'modules/live-studio/android/src/main/java/expo/modules/livestudio/MirrorPlayer.kt',
    'utf8',
  );
  const studio = readFileSync('src/camera/CameraStudio.tsx', 'utf8');

  it('has no catch-up seek and allows grown delay instead of cutting', () => {
    // Watchdog used to seekToDefaultPosition() when offset > 30 s:
    // bowler running, suddenly six hit, delivery never shown.
    expect(player).not.toContain('seekToDefaultPosition');
    expect(player).toContain('setMaxOffsetMs(300_000)');
    expect(player).not.toContain('setMaxOffsetMs(25_000)');
    // 15 s target stays: YT segments are 5 s, a literal 5 s offset
    // parks inside the last segment and freezes (2026-12-16/18).
    expect(player).toContain('setTargetOffsetMs(15_000)');
  });

  it('transient errors retry the same source from the same position', () => {
    expect(player).toContain('failed.prepare()');
    expect(player).toContain('reprepare: Boolean = false');
  });

  it('full re-prepare returns to the captured content point, seek-back only', () => {
    expect(player).toContain('pendingResumeOffsetMs = failed.currentLiveOffset');
    expect(player).toContain('target < exo.currentPosition - 1_000');
    expect(player).toContain('scheduleRetry(player, immediate = true, reprepare = resumePosition)');
    // Manual Switch source must not inherit the old grown delay.
    expect(studio).toContain('resume: true');
    expect(studio).toContain('resume: mirror.resume === true');
  });

  it('drops rendition fast and climbs slowly on the shared up+down pipe', () => {
    expect(player).toContain('AdaptiveTrackSelection.Factory(20_000, 8_000, 15_000, 0.75f)');
    expect(player).toContain('setInitialBitrateEstimate(800_000)');
  });

  it('JS does not renew the URL for a short reconnect', () => {
    expect(studio).toContain('Date.now() - mirrorRecoveringSince.current < 45_000');
    expect(studio).toContain('mirrorRecoveringSince.current = Date.now()');
  });
});

describe('source refused the video: 401/403 segment (FAISAL, 2026-12-23)', () => {
  const playlistRes = (url: string, text: string) =>
    ({ ok: true, status: 200, url, text: async () => text, json: async () => ({}) }) as Response;
  const statusRes = (url: string, status: number) =>
    ({ ok: status < 300, status, url, text: async () => '', json: async () => ({}) }) as Response;
  const master = (variant: string) =>
    `#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=640x360\n${variant}\n`;
  const media = (segment: string) =>
    `#EXTM3U\n#EXT-X-TARGETDURATION:5\n#EXTINF:5.0,\n${segment}\n`;

  it('skips a YouTube client whose segments are refused, opens via the next', async () => {
    // ANDROID answers OK + HLS, but its segments 403 (PO-token
    // enforcement): the old code handed that manifest to the
    // player, which looped black with "Source ne ye live is phone
    // se nahi kholi". The probe must walk to the next client.
    const f = async (url: string, init?: RequestInit) => {
      const ua = String((init?.headers as Record<string, string> | undefined)?.['User-Agent'] ?? '');
      if (url.includes('youtubei')) {
        const client = ua.includes('Macintosh') ? 'android' : 'next';
        return jsonRes({
          playabilityStatus: { status: 'OK' },
          streamingData: { hlsManifestUrl: `https://manifest.googlevideo.com/${client}/index.m3u8` },
          videoDetails: { isLive: true, title: 'Match live' },
        });
      }
      if (url.endsWith('/android/index.m3u8')) return playlistRes(url, master('https://manifest.googlevideo.com/android/variant.m3u8'));
      if (url.endsWith('/android/variant.m3u8')) return playlistRes(url, media('https://manifest.googlevideo.com/android/seg.ts'));
      if (url.endsWith('/android/seg.ts')) return statusRes(url, 403);
      if (url.endsWith('/next/index.m3u8')) return playlistRes(url, master('https://manifest.googlevideo.com/next/variant.m3u8'));
      if (url.endsWith('/next/variant.m3u8')) return playlistRes(url, media('https://manifest.googlevideo.com/next/seg.ts'));
      if (url.endsWith('/next/seg.ts')) return statusRes(url, 206);
      return statusRes(url, 404);
    };
    const r = await resolveMirrorLink('https://www.youtube.com/live/dQw4w9WgXcQ', [], f);
    expect(r).toMatchObject({ ok: true, live: true, url: 'https://manifest.googlevideo.com/next/index.m3u8' });
    if (r.ok) expect(r.road).not.toBe('yt-visionos');
  });

  it('stops plainly (fatal) when every YouTube road is refused', async () => {
    const f = async (url: string) => {
      if (url.includes('youtubei')) {
        return jsonRes({
          playabilityStatus: { status: 'OK' },
          streamingData: { hlsManifestUrl: 'https://manifest.googlevideo.com/x/index.m3u8' },
          videoDetails: { isLive: true, title: 'Match live' },
        });
      }
      if (url.endsWith('/x/index.m3u8')) return playlistRes(url, master('https://manifest.googlevideo.com/x/variant.m3u8'));
      if (url.endsWith('/x/variant.m3u8')) return playlistRes(url, media('https://manifest.googlevideo.com/x/seg.ts'));
      if (url.endsWith('/x/seg.ts')) return statusRes(url, 403);
      return playlistRes(url, '<html>no manifest</html>');
    };
    const r = await resolveMirrorLink('https://www.youtube.com/live/dQw4w9WgXcQ', [], f);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.fatal).toBe(true);
      expect(r.message).toContain('nahi kholi');
      expect(r.message).not.toContain('private');
    }
  });

  it('falls to the public-page road when the Facebook Graph source is refused', async () => {
    const html = '<script>{"playable_url":"https:\\/\\/video.fkhi1-1.fna.fbcdn.net\\/v\\/public.mp4"}</script>';
    const f = async (url: string) => {
      if (url.includes('graph.facebook.com')) {
        return jsonRes({ source: 'https://video.fbcdn.net/refused.mp4', live_status: 'LIVE', title: 'Semi' });
      }
      if (url.includes('refused.mp4')) return statusRes(url, 403);
      if (url.includes('public.mp4')) return statusRes(url, 206);
      return playlistRes(url, html);
    };
    const r = await resolveMirrorLink('https://www.facebook.com/watch/?v=123456789012345', ['tok'], f);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.url).toContain('public.mp4');
  });

  it('refuses a direct link whose media answers 403, accepts an inconclusive probe', async () => {
    const refused = await resolveMirrorLink('https://example.com/live/stream.m3u8', [], async (url) =>
      statusRes(url, 403));
    expect(refused.ok).toBe(false);
    if (!refused.ok) expect(refused.fatal).toBe(true);
    // Probe network flake must not block a mirror that may work.
    const flake = await resolveMirrorLink('https://example.com/live/stream.m3u8', [], async () => {
      throw new Error('offline');
    });
    expect(flake.ok).toBe(true);
  });

  it('player stops retrying a refused URL and JS re-resolves at once', () => {
    const player = readFileSync(
      'modules/live-studio/android/src/main/java/expo/modules/livestudio/MirrorPlayer.kt',
      'utf8',
    );
    expect(player).toContain('report("refused"');
    expect(player).not.toContain('Source ne ye live is phone se nahi kholi');
    const studio = readFileSync('src/camera/CameraStudio.tsx', 'utf8');
    expect(studio).toContain("st === 'refused'");
    expect(studio).toContain('mirrorRecoveringSince.current = Date.now() - 45_000');
    expect(studio).toContain('result.fatal');
    expect(studio).toContain('mirrorRefused.current && result.url === mirror.url');
    // VR client pinned at the non-SABR, non-retired version.
    expect(readFileSync('src/camera/mirror.ts', 'utf8')).toContain("version: '1.65.10'");
  });
});

describe('mirror hardening: pakki approaches (FAISAL, 2026-12-23)', () => {
  const playlistRes = (url: string, text: string) =>
    ({ ok: true, status: 200, url, text: async () => text, json: async () => ({}) }) as Response;
  const statusRes = (url: string, status: number) =>
    ({ ok: status < 300, status, url, text: async () => '', json: async () => ({}) }) as Response;
  const uaOf = (init?: RequestInit) =>
    String((init?.headers as Record<string, string> | undefined)?.['User-Agent'] ?? '');
  const okLive = (manifest: string) => jsonRes({
    playabilityStatus: { status: 'OK' },
    streamingData: { hlsManifestUrl: manifest },
    videoDetails: { isLive: true, title: 'Match live' },
  });
  const media = (segment: string) => `#EXTM3U\n#EXT-X-TARGETDURATION:5\n#EXTINF:5.0,\n${segment}\n`;

  it('tries no-PO-token roads first and sends the embed origin', async () => {
    const bodies: string[] = [];
    const f = async (url: string, init?: RequestInit) => {
      if (!url.includes('youtubei')) return statusRes(url, 206);
      bodies.push(String(init?.body ?? ''));
      // VisionOS refuses (made-for-kids shape), embedded opens.
      return bodies.length === 1
        ? jsonRes({ playabilityStatus: { status: 'UNPLAYABLE', reason: 'This video is made for kids' } })
        : okLive('https://manifest.googlevideo.com/emb/index.m3u8');
    };
    const r = await resolveMirrorLink('https://www.youtube.com/live/dQw4w9WgXcQ', [], f);
    expect(r).toMatchObject({ ok: true, road: 'yt-web_embedded_player' });
    expect(bodies[0]).toContain('VISIONOS');
    expect(bodies[1]).toContain('WEB_EMBEDDED_PLAYER');
    expect(bodies[1]).toContain('embedUrl');
  });

  it('a refused road cools down: renewal does not re-hit it first', async () => {
    const firstCalls: string[] = [];
    const f = async (url: string, init?: RequestInit) => {
      if (url.includes('youtubei')) {
        const ua = uaOf(init);
        firstCalls.push(ua);
        const tag = ua.includes('Macintosh') ? 'refused' : 'good';
        return okLive(`https://manifest.googlevideo.com/${tag}/index.m3u8`);
      }
      if (url.endsWith('/refused/index.m3u8')) return playlistRes(url, media('https://manifest.googlevideo.com/refused/seg.ts'));
      if (url.endsWith('/refused/seg.ts')) return statusRes(url, 403);
      if (url.endsWith('/good/index.m3u8')) return playlistRes(url, media('https://manifest.googlevideo.com/good/seg.ts'));
      if (url.endsWith('/good/seg.ts')) return statusRes(url, 206);
      return statusRes(url, 404);
    };
    const r1 = await resolveMirrorLink('https://www.youtube.com/live/dQw4w9WgXcQ', [], f);
    expect(r1.ok).toBe(true);
    const callsAfterFirst = firstCalls.length;
    const r2 = await resolveMirrorLink('https://www.youtube.com/live/dQw4w9WgXcQ', [], f);
    expect(r2.ok).toBe(true);
    // Second resolve goes straight to the road that worked.
    expect(firstCalls[callsAfterFirst]).not.toContain('Macintosh');
    expect(firstCalls.length).toBe(callsAfterFirst + 1);
  });

  it('never hands back a road the player already refused', async () => {
    const seen: string[] = [];
    const f = async (url: string, init?: RequestInit) => {
      if (url.includes('youtubei')) {
        seen.push(String(init?.body ?? ''));
        return okLive('https://manifest.googlevideo.com/x/index.m3u8');
      }
      return statusRes(url, 206);
    };
    const r = await resolveMirrorLink('https://youtu.be/dQw4w9WgXcQ', [], f, {
      excludeRoads: ['yt-visionos', 'yt-web_embedded_player'],
    });
    expect(r).toMatchObject({ ok: true, road: 'yt-android_vr' });
    expect(seen[0]).toContain('ANDROID_VR');
  });

  it('skips a DRM-only road whose probe would pass', async () => {
    let calls = 0;
    const f = async (url: string) => {
      if (!url.includes('youtubei')) return statusRes(url, 206);
      calls++;
      return calls === 1
        ? jsonRes({
            playabilityStatus: { status: 'OK' },
            streamingData: {
              hlsManifestUrl: 'https://manifest.googlevideo.com/drm/index.m3u8',
              formats: [{ url: 'https://googlevideo.com/drm', drmFamilies: ['widevine'] }],
            },
            videoDetails: { isLive: true, title: 'Match' },
          })
        : okLive('https://manifest.googlevideo.com/clear/index.m3u8');
    };
    const r = await resolveMirrorLink('https://www.youtube.com/live/dQw4w9WgXcQ', [], f);
    expect(r).toMatchObject({ ok: true, url: 'https://manifest.googlevideo.com/clear/index.m3u8' });
  });

  it('probes init AND media segment: init ok, media 403 is refused', async () => {
    const f = async (url: string, init?: RequestInit) => {
      if (url.includes('youtubei')) {
        const tag = uaOf(init).includes('Macintosh') ? 'fmp4' : 'good';
        return okLive(`https://manifest.googlevideo.com/${tag}/index.m3u8`);
      }
      if (url.endsWith('/fmp4/index.m3u8')) {
        return playlistRes(url, '#EXTM3U\n#EXT-X-MAP:URI="https://manifest.googlevideo.com/fmp4/init.mp4"\n#EXTINF:5.0,\nhttps://manifest.googlevideo.com/fmp4/seg.m4s\n');
      }
      if (url.endsWith('/fmp4/init.mp4')) return statusRes(url, 206);
      if (url.endsWith('/fmp4/seg.m4s')) return statusRes(url, 403);
      if (url.endsWith('/good/index.m3u8')) return playlistRes(url, media('https://manifest.googlevideo.com/good/seg.ts'));
      if (url.endsWith('/good/seg.ts')) return statusRes(url, 206);
      return statusRes(url, 404);
    };
    const r = await resolveMirrorLink('https://www.youtube.com/live/dQw4w9WgXcQ', [], f);
    expect(r).toMatchObject({ ok: true, url: 'https://manifest.googlevideo.com/good/index.m3u8' });
  });

  it('prefers a confirmed road over an inconclusive PO-token candidate', async () => {
    const f = async (url: string, init?: RequestInit) => {
      if (url.includes('youtubei')) {
        const ua = uaOf(init);
        if (ua.includes('com.google.android.youtube/')) return okLive('https://manifest.googlevideo.com/maybe/index.m3u8');
        if (ua.includes('com.google.ios.youtube/')) return okLive('https://manifest.googlevideo.com/sure/index.m3u8');
        return jsonRes({ playabilityStatus: { status: 'LOGIN_REQUIRED', reason: "Sign in to confirm you're not a bot" } });
      }
      if (url.endsWith('/maybe/index.m3u8')) return jsonRes({}); // probe unreadable: unknown
      if (url.endsWith('/sure/index.m3u8')) return playlistRes(url, media('https://manifest.googlevideo.com/sure/seg.ts'));
      if (url.endsWith('/sure/seg.ts')) return statusRes(url, 206);
      return statusRes(url, 404);
    };
    const r = await resolveMirrorLink('https://www.youtube.com/live/dQw4w9WgXcQ', [], f);
    expect(r).toMatchObject({ ok: true, road: 'yt-ios' });
  });

  it('says a scheduled live has not started yet, not a fatal refusal', async () => {
    const f = async (url: string) => url.includes('youtubei')
      ? jsonRes({ playabilityStatus: { status: 'LIVE_STREAM_OFFLINE', reason: 'This live event will begin in 2 hours.' } })
      : playlistRes(url, '<html>no manifest</html>');
    const r = await resolveMirrorLink('https://www.youtube.com/live/dQw4w9WgXcQ', [], f);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.message).toContain('shuru nahi hui');
      expect(r.fatal).toBeUndefined();
    }
  });

  it('Facebook: HD refused, SD from the same page opens', async () => {
    const html = '<script>{'
      + '"playable_url_quality_hd":"https:\\/\\/video.fbcdn.net\\/hd.mp4",'
      + '"playable_url":"https:\\/\\/video.fbcdn.net\\/sd.mp4"}</script>';
    const f = async (url: string) => {
      if (url.includes('graph.facebook.com')) return jsonRes({ error: { message: 'no permission' } });
      if (url.includes('hd.mp4')) return statusRes(url, 403);
      if (url.includes('sd.mp4')) return statusRes(url, 206);
      return playlistRes(url, html);
    };
    const r = await resolveMirrorLink('https://www.facebook.com/watch/?v=123456789012345', ['tok'], f);
    expect(r).toMatchObject({ ok: true, url: 'https://video.fbcdn.net/sd.mp4', road: 'fb-public' });
  });

  it('player dead-URL/DRM errors re-resolve with the road excluded', () => {
    const player = readFileSync(
      'modules/live-studio/android/src/main/java/expo/modules/livestudio/MirrorPlayer.kt', 'utf8');
    expect(player).toContain('httpCode == 404 || httpCode == 410 || httpCode == 416');
    expect(player).toContain('ERROR_CODE_DRM_LICENSE_ACQUISITION_FAILED');
    expect(player).toContain('ERROR_CODE_DECODING_FORMAT_UNSUPPORTED');
    const studio = readFileSync('src/camera/CameraStudio.tsx', 'utf8');
    expect(studio).toContain('excludeRoads: mirrorRefusedRoads.current');
    expect(studio).toContain('mirrorRefusedRoads.current = []');
    const mirror = readFileSync('src/camera/mirror.ts', 'utf8');
    expect(mirror).toContain("name: 'VISIONOS'");
    expect(mirror).toContain("name: 'WEB_EMBEDDED_PLAYER'");
    expect(mirror).toContain('graph.facebook.com/v23.0/');
  });
});
