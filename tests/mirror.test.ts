import { describe, expect, it } from 'vitest';
import { extractLink, mirrorUrlExpiry, parseMirrorLink, resolveMirrorLink } from '../src/camera/mirror';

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
    expect(parseMirrorLink('https://www.facebook.com/share/v/1AbCdEf/')).toMatchObject({ source: 'facebook', id: '' });
  });

  it('accepts a direct stream link and rejects everything else', () => {
    expect(parseMirrorLink('https://example.com/live/stream.m3u8?token=1')).toMatchObject({ source: 'direct' });
    expect(parseMirrorLink('https://example.com/live/stream.mpd')).toMatchObject({ source: 'direct' });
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
    });
  });

  it('says plainly when the YouTube live is private or ended', async () => {
    const priv = async () => jsonRes({ playabilityStatus: { status: 'LOGIN_REQUIRED', reason: 'This is a private video' } });
    const r1 = await resolveMirrorLink('https://youtu.be/dQw4w9WgXcQ', [], priv);
    expect(r1.ok).toBe(false);
    if (!r1.ok) expect(r1.message).toContain('Public');

    const ended = async () =>
      jsonRes({ playabilityStatus: { status: 'OK' }, videoDetails: { isLive: false } });
    const r2 = await resolveMirrorLink('https://youtu.be/dQw4w9WgXcQ', [], ended);
    expect(r2.ok).toBe(false);
    if (!r2.ok) expect(r2.message).toContain('chal nahi raha');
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
      expect(url).toContain('123456789012345');
      return jsonRes({ source: 'https://video.fbcdn.net/live.mp4', live_status: 'LIVE', title: 'Semi final' });
    };
    await expect(
      resolveMirrorLink('https://www.facebook.com/watch/?v=123456789012345', ['tok'], f),
    ).resolves.toEqual({ ok: true, url: 'https://video.fbcdn.net/live.mp4', label: 'Semi final' });
  });

  it('refuses an ended Facebook live and a missing token, in plain words', async () => {
    const ended = async () => jsonRes({ source: 'https://video.fbcdn.net/vod.mp4', live_status: 'VOD' });
    const r1 = await resolveMirrorLink('https://www.facebook.com/watch/?v=123456789012345', ['tok'], ended);
    expect(r1.ok).toBe(false);
    if (!r1.ok) expect(r1.message).toContain('chal nahi raha');

    const r2 = await resolveMirrorLink('https://www.facebook.com/watch/?v=123456789012345', [], async () => jsonRes({}));
    expect(r2.ok).toBe(false);
    if (!r2.ok) expect(r2.message).toContain('connect');
  });

  it('tries the next Facebook token when the first cannot see the live', async () => {
    let calls = 0;
    const f = async () => {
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

  it('refuses an ended YouTube live even though its HLS manifest remains', async () => {
    const f = async () => jsonRes({
      playabilityStatus: { status: 'OK' },
      streamingData: { hlsManifestUrl: 'https://manifest.googlevideo.com/vod.m3u8' },
      videoDetails: { isLive: false, title: 'Finished' },
    });
    const r = await resolveMirrorLink('https://youtu.be/dQw4w9WgXcQ', [], f);
    expect(r.ok).toBe(false);
  });
});
