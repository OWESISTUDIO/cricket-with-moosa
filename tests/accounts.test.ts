import { describe, expect, it } from 'vitest';
import { META, META_GRAPH_VERSION } from '../src/accounts/config';
import { AccountError, accountText } from '../src/accounts/errors';
import { canResumeFacebookAfterCheck, checkFacebookResume, facebookTargets, fbSignInLeftText, isFbTargetExpired, resumeFacebook, startFacebook, type FbTarget } from '../src/accounts/facebookApi';
import { buildYouTubeThumbnailMultipart, checkYouTubeResume, endYouTubeBroadcast, MAX_YOUTUBE_THUMBNAIL_BYTES, resumeYouTube, setYouTubeThumbnail, sniffYouTubeThumbnailMime, startYouTube, youTubeViewers } from '../src/accounts/youtubeApi';

interface Call {
  url: string;
  method: string;
  body?: string;
  auth?: string;
}

/** A fake fetch that answers each request from a list of [url part, status, json] in turn. */
function fakeFetch(answers: Array<[string, number, unknown]>) {
  const calls: Call[] = [];
  const f = (async (url: string, init?: RequestInit) => {
    const headers = (init?.headers ?? {}) as Record<string, string>;
    calls.push({ url, method: init?.method ?? 'GET', body: typeof init?.body === 'string' ? init.body : undefined, auth: headers.Authorization });
    const next = answers.shift();
    if (!next || !url.includes(next[0])) throw new Error(`unexpected ${url}`);
    return new Response(JSON.stringify(next[2]), { status: next[1] });
  }) as typeof fetch;
  return { f, calls };
}

describe('YouTube live through the account', () => {
  it('creates, binds and returns the ingest address', async () => {
    const { f, calls } = fakeFetch([
      ['/liveBroadcasts?', 200, { id: 'B1' }],
      ['/liveStreams?', 200, { id: 'S1', cdn: { ingestionInfo: { ingestionAddress: 'rtmp://a.rtmp.youtube.com/live2/', streamName: 'abcd-1234' } } }],
      ['/liveBroadcasts/bind?', 200, { id: 'B1' }],
      ['/liveBroadcasts?part=status&id=B1', 200, { items: [{ status: { lifeCycleStatus: 'live' } }] }],
      ['/liveBroadcasts/transition?', 200, {}],
      ['/liveBroadcasts?part=status&id=B1', 200, { items: [{ status: { lifeCycleStatus: 'complete' } }] }],
    ]);
    const s = await startYouTube('tok', { title: 'Lions vs Tigers', privacy: 'unlisted' }, f);
    expect(s.url).toBe('rtmp://a.rtmp.youtube.com/live2/abcd-1234');
    expect(s.watchUrl).toBe('https://youtu.be/B1');
    expect(calls.every((c) => c.auth === 'Bearer tok' && c.method === 'POST')).toBe(true);
    const made = JSON.parse(calls[0].body ?? '{}') as { snippet: { title: string }; status: { privacyStatus: string }; contentDetails: { enableAutoStart: boolean; enableAutoStop: boolean } };
    expect(made.snippet.title).toBe('Lions vs Tigers');
    expect(made.status.privacyStatus).toBe('unlisted');
    // Starts by itself, and auto-stop is the safety net: if the end call
    // fails, YouTube ends it ~1 minute after video stops instead of sitting
    // LIVE for hours (FAISAL, 2026-12-20).
    expect(made.contentDetails.enableAutoStart).toBe(true);
    expect(made.contentDetails.enableAutoStop).toBe(true);
    expect(calls[2].url).toContain('id=B1');
    expect(calls[2].url).toContain('streamId=S1');
    await s.end();
    expect(calls[4].url).toContain('broadcastStatus=complete');
  });

  it('deletes the broadcast when making the stream fails, and keeps the original error', async () => {
    const { f, calls } = fakeFetch([
      ['/liveBroadcasts?', 200, { id: 'B1' }],
      ['/liveStreams?', 500, { error: { errors: [{ reason: 'backendError' }], message: 'boom' } }],
      ['/liveBroadcasts?id=B1', 200, {}],
    ]);
    const e = (await startYouTube('tok', { title: 'x', privacy: 'public' }, f).catch((x: unknown) => x)) as AccountError;
    expect(e.reason).toBe('other');
    expect(calls.map((c) => `${c.method} ${c.url.split('/youtube/v3')[1]}`)).toEqual([
      'POST /liveBroadcasts?part=snippet,status,contentDetails',
      'POST /liveStreams?part=snippet,cdn,contentDetails',
      'DELETE /liveBroadcasts?id=B1',
    ]);
  });

  it('deletes the stream then the broadcast when binding fails, in that order', async () => {
    const { f, calls } = fakeFetch([
      ['/liveBroadcasts?', 200, { id: 'B1' }],
      ['/liveStreams?', 200, { id: 'S1', cdn: { ingestionInfo: { ingestionAddress: 'rtmp://a/live2/', streamName: 'abcd' } } }],
      ['/liveBroadcasts/bind?', 500, { error: { errors: [{ reason: 'backendError' }], message: 'boom' } }],
      ['/liveStreams?id=S1', 200, {}],
      ['/liveBroadcasts?id=B1', 200, {}],
    ]);
    const e = (await startYouTube('tok', { title: 'x', privacy: 'public' }, f).catch((x: unknown) => x)) as AccountError;
    expect(e.reason).toBe('other');
    expect(calls.slice(3).map((c) => `${c.method} ${c.url.split('/youtube/v3')[1]}`)).toEqual(['DELETE /liveStreams?id=S1', 'DELETE /liveBroadcasts?id=B1']);
  });

  it('deletes nothing when the broadcast itself fails', async () => {
    const { f, calls } = fakeFetch([['/liveBroadcasts?', 403, { error: { errors: [{ reason: 'liveStreamingNotEnabled' }] } }]]);
    const e = (await startYouTube('tok', { title: 'x', privacy: 'public' }, f).catch((x: unknown) => x)) as AccountError;
    expect(e.reason).toBe('not-enabled');
    expect(calls).toHaveLength(1);
  });

  it('a failed cleanup does not hide the original failure', async () => {
    const { f, calls } = fakeFetch([
      ['/liveBroadcasts?', 200, { id: 'B1' }],
      ['/liveStreams?', 500, { error: { errors: [{ reason: 'backendError' }], message: 'boom' } }],
      ['/liveBroadcasts?id=B1', 403, { error: { errors: [{ reason: 'forbidden' }], message: 'no' } }],
    ]);
    const e = (await startYouTube('tok', { title: 'x', privacy: 'public' }, f).catch((x: unknown) => x)) as AccountError;
    expect(e.reason).toBe('other');
    expect(e.message).toContain('backendError');
    expect(calls).toHaveLength(3);
  });

  it('says plainly when the channel cannot go live yet', async () => {
    const { f } = fakeFetch([['/liveBroadcasts?', 403, { error: { errors: [{ reason: 'liveStreamingNotEnabled' }] } }]]);
    const e = await startYouTube('tok', { title: 'x', privacy: 'public' }, f).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(AccountError);
    expect((e as AccountError).reason).toBe('not-enabled');
    expect(accountText('YouTube', e)).toContain('YouTube Studio');
  });

  it('treats 401 as an old login', async () => {
    const { f } = fakeFetch([['/liveBroadcasts?', 401, { error: { errors: [{ reason: 'authError' }] } }]]);
    const e = (await startYouTube('tok', { title: 'x', privacy: 'public' }, f).catch((x: unknown) => x)) as AccountError;
    expect(e.reason).toBe('expired');
  });
});

describe('Facebook live through the account', () => {
  it('lists Pages first, the profile last and marked limited', async () => {
    const { f, calls } = fakeFetch([
      ['/me?', 200, { id: 'U1', name: 'Moosa' }],
      ['/me/accounts?', 200, { data: [{ id: 'P1', name: 'Club Page', access_token: 'ptok' }, { id: 'P2', name: 'No token' }] }],
    ]);
    const { targets, pagesError } = await facebookTargets('utok', f);
    expect(pagesError).toBeNull();
    expect(targets).toEqual([
      { id: 'P1', name: 'Club Page', kind: 'page', token: 'ptok' },
      { id: 'U1', name: 'Moosa', kind: 'profile', token: 'utok', limited: true, tokenKind: 'short-lived' },
    ]);
    expect(calls[0].url).toContain('access_token=utok');
  });

  it('says when the Pages list fails instead of silently offering only the profile', async () => {
    const { f } = fakeFetch([
      ['/me?', 200, { id: 'U1', name: 'Moosa' }],
      ['/me/accounts?', 500, { error: { code: 1, message: 'boom' } }],
    ]);
    const { targets, pagesError } = await facebookTargets('utok', f);
    expect(targets).toEqual([{ id: 'U1', name: 'Moosa', kind: 'profile', token: 'utok', limited: true, tokenKind: 'short-lived' }]);
    expect(pagesError).toBeInstanceOf(AccountError);
    expect(pagesError?.reason).toBe('pages');
    expect(accountText('Facebook', pagesError)).toContain('Pages could not be loaded');
  });

  it('stores the user token expiry from login, and never expires a token without one', async () => {
    const { f } = fakeFetch([
      ['/me?', 200, { id: 'U1', name: 'Moosa' }],
      ['/me/accounts?', 200, { data: [] }],
    ]);
    const expiresAt = Date.now() + 3600_000;
    const { targets } = await facebookTargets('utok', f, expiresAt);
    expect(targets[0].expiresAt).toBe(expiresAt);
    expect(isFbTargetExpired(targets[0])).toBe(false);
    expect(isFbTargetExpired({ id: 'U1', name: 'Moosa', kind: 'profile', token: 'utok' })).toBe(false);
    expect(isFbTargetExpired({ id: 'U1', name: 'Moosa', kind: 'profile', token: 'utok', expiresAt: Date.now() - 1000 })).toBe(true);
  });

  it('shows remaining sign-in time and only a proven-ended live blocks resume', () => {
    const now = 1_700_000_000_000;
    const base: FbTarget = { id: 'P1', name: 'Club', kind: 'page', token: 'ptok' };
    expect(fbSignInLeftText(base, now)).toBeNull();
    expect(fbSignInLeftText({ ...base, expiresAt: now - 1000 }, now)).toBe('sign-in expired');
    expect(fbSignInLeftText({ ...base, expiresAt: now + 45 * 60_000 }, now)).toContain('45 min');
    expect(fbSignInLeftText({ ...base, expiresAt: now + 80 * 60_000 }, now)).toContain('1 ghanta 20 min');
    // Mid-innings expiry / network failure: resume the running live.
    expect(canResumeFacebookAfterCheck(new AccountError('expired'))).toBe(true);
    expect(canResumeFacebookAfterCheck(new TypeError('offline'))).toBe(true);
    expect(canResumeFacebookAfterCheck(new AccountError('broadcast-ended'))).toBe(false);
  });

  it('refuses a live on an expired token without calling Facebook', async () => {
    const expired: FbTarget = { id: 'U1', name: 'Moosa', kind: 'profile', token: 'utok', expiresAt: Date.now() - 1000 };
    const { f, calls } = fakeFetch([]);
    expect(((await startFacebook(expired, 't', f).catch((x: unknown) => x)) as AccountError).reason).toBe('expired');
    expect(((await checkFacebookResume('L1', expired, f).catch((x: unknown) => x)) as AccountError).reason).toBe('expired');
    expect(calls).toHaveLength(0);
    expect(accountText('Facebook', new AccountError('expired'))).toContain('expired');
  });

  it('starts on a Page with the Page token and ends it', async () => {
    const page: FbTarget = { id: 'P1', name: 'Club', kind: 'page', token: 'ptok' };
    const { f, calls } = fakeFetch([
      ['/P1/live_videos', 200, { id: 'L9', secure_stream_url: 'rtmps://live-api-s.facebook.com:443/rtmp/FB-xyz' }],
      ['/L9', 200, { permalink_url: '/club/videos/555/', success: true }],
      ['/L9', 200, { success: true }],
      // The end is verified by reading the status back, never assumed.
      ['/L9?fields=status', 200, { status: 'LIVE_STOPPED' }],
    ]);
    const s = await startFacebook(page, 'Lions vs Tigers', f);
    expect(s.url).toBe('rtmps://live-api-s.facebook.com:443/rtmp/FB-xyz');
    const sent = new URLSearchParams(calls[0].body);
    expect(sent.get('status')).toBe('LIVE_NOW');
    expect(sent.get('access_token')).toBe('ptok');
    expect(sent.get('privacy')).toBeNull();
    // The watch link is the live's real address, not its id.
    expect(s.watchUrl).toBe('https://www.facebook.com/club/videos/555/');
    await s.end();
    expect(new URLSearchParams(calls[2].body).get('end_live_video')).toBe('true');
  });

  it('opens a profile live to everyone', async () => {
    const me: FbTarget = { id: 'U1', name: 'Moosa', kind: 'profile', token: 'utok' };
    const { f, calls } = fakeFetch([['/U1/live_videos', 200, { id: 'L1', secure_stream_url: 'rtmps://x/y' }]]);
    await startFacebook(me, 'Match', f);
    expect(new URLSearchParams(calls[0].body).get('privacy')).toBe('{"value":"EVERYONE"}');
  });

  it('maps an expired token and a missing permission', async () => {
    const page: FbTarget = { id: 'P1', name: 'Club', kind: 'page', token: 'ptok' };
    const a = fakeFetch([['/P1/live_videos', 400, { error: { code: 190, message: 'Session expired' } }]]);
    expect(((await startFacebook(page, 't', a.f).catch((x: unknown) => x)) as AccountError).reason).toBe('expired');
    const b = fakeFetch([['/P1/live_videos', 403, { error: { code: 200, message: 'Permissions error' } }]]);
    expect(((await startFacebook(page, 't', b.f).catch((x: unknown) => x)) as AccountError).reason).toBe('denied');
  });

  it('deletes the live video when no stream address comes back', async () => {
    const page: FbTarget = { id: 'P1', name: 'Club', kind: 'page', token: 'ptok' };
    const { f, calls } = fakeFetch([
      ['/P1/live_videos', 200, { id: 'L9' }],
      ['/L9', 200, { success: true }],
    ]);
    const e = (await startFacebook(page, 't', f).catch((x: unknown) => x)) as AccountError;
    expect(e.reason).toBe('other');
    expect(calls).toHaveLength(2);
    expect(calls[1].method).toBe('DELETE');
    expect(calls[1].url).toContain('/L9');
  });

  it('a failed Facebook cleanup does not hide the missing stream address', async () => {
    const page: FbTarget = { id: 'P1', name: 'Club', kind: 'page', token: 'ptok' };
    const { f, calls } = fakeFetch([
      ['/P1/live_videos', 200, { id: 'L9' }],
      ['/L9', 400, { error: { code: 190, message: 'Session expired' } }],
    ]);
    const e = (await startFacebook(page, 't', f).catch((x: unknown) => x)) as AccountError;
    expect(e.reason).toBe('other');
    expect(e.message).toContain('no stream url');
    expect(calls).toHaveLength(2);
  });
});

describe('resuming a live broadcast', () => {
  it('checks YouTube by its saved ID, preserves its link, and rejects a completed broadcast', async () => {
    const { f, calls } = fakeFetch([
      ['/liveBroadcasts?part=status&id=B1', 200, { items: [{ status: { lifeCycleStatus: 'live' } }] }],
      ['/liveBroadcasts?part=status&id=B1', 200, { items: [{ status: { lifeCycleStatus: 'complete' } }] }],
    ]);
    await checkYouTubeResume('B1', 'tok', f);
    const session = resumeYouTube('B1', 'rtmp://youtube/ingest', 'https://youtu.be/B1', async () => 'tok', f);
    expect(session).toMatchObject({ id: 'B1', url: 'rtmp://youtube/ingest', watchUrl: 'https://youtu.be/B1' });
    await expect(checkYouTubeResume('B1', 'tok', f)).rejects.toMatchObject({ reason: 'broadcast-ended' });
    expect(calls.map((c) => c.method)).toEqual(['GET', 'GET']);
  });

  it('checks Facebook by its saved ID without creating a new live video', async () => {
    const page: FbTarget = { id: 'P1', name: 'Club', kind: 'page', token: 'ptok' };
    const { f, calls } = fakeFetch([
      ['/L1?fields=status', 200, { status: 'LIVE' }],
      ['/L1?fields=status', 200, { status: 'VOD' }],
    ]);
    await checkFacebookResume('L1', page, f);
    const session = resumeFacebook('L1', 'rtmps://facebook/ingest', 'https://www.facebook.com/watch/?v=L1', page, f);
    expect(session).toMatchObject({ id: 'L1', url: 'rtmps://facebook/ingest', watchUrl: 'https://www.facebook.com/watch/?v=L1' });
    await expect(checkFacebookResume('L1', page, f)).rejects.toMatchObject({ reason: 'broadcast-ended' });
    expect(calls.map((c) => c.method)).toEqual(['GET', 'GET']);
  });
});

describe('Facebook Graph API version', () => {
  it('is one shared constant used by the Graph base and the login dialog alike', () => {
    expect(META_GRAPH_VERSION).toBe('v22.0');
    expect(META.graph).toBe(`https://graph.facebook.com/${META_GRAPH_VERSION}`);
    expect(META.dialog).toBe(`https://www.facebook.com/${META_GRAPH_VERSION}/dialog/oauth`);
  });
});

describe('account messages', () => {
  it('are Roman Urdu and never raw', () => {
    for (const r of ['signin', 'expired', 'not-enabled', 'denied', 'no-target', 'network', 'pages', 'other'] as const) {
      for (const p of ['YouTube', 'Facebook'] as const) {
        const text = accountText(p, new AccountError(r, 'HTTP 500 raw detail'));
        expect(text).not.toContain('HTTP');
        expect(text.length).toBeGreaterThan(20);
      }
    }
    expect(accountText('Facebook', new TypeError('Network request failed'))).toContain('internet');
  });
});

describe('YouTube viewer count', () => {
  it('reads concurrentViewers from liveStreamingDetails of the broadcast video', async () => {
    const { f, calls } = fakeFetch([
      ['/videos?part=liveStreamingDetails&id=B1', 200, { items: [{ liveStreamingDetails: { concurrentViewers: '17' } }] }],
    ]);
    await expect(youTubeViewers('B1', 'tok', f)).resolves.toBe(17);
    expect(calls[0].method).toBe('GET');
  });

  it('is null (never throws) when YouTube omits the count or the read fails', async () => {
    const omitted = fakeFetch([['/videos?', 200, { items: [{ liveStreamingDetails: {} }] }]]);
    await expect(youTubeViewers('B1', 'tok', omitted.f)).resolves.toBeNull();
    const failed = fakeFetch([['/videos?', 403, { error: { message: 'quota' } }]]);
    await expect(youTubeViewers('B1', 'tok', failed.f)).resolves.toBeNull();
    const empty = fakeFetch([['/videos?', 200, { items: [] }]]);
    await expect(youTubeViewers('B1', 'tok', empty.f)).resolves.toBeNull();
  });
});

describe('ending a YouTube live', () => {
  it('retries with a forced-fresh token after a 401 (long match, old token) and verifies complete', async () => {
    const { f, calls } = fakeFetch([
      ['/liveBroadcasts?part=status&id=B1', 401, { error: { errors: [{ reason: 'authError' }] } }],
      ['/liveBroadcasts?part=status&id=B1', 200, { items: [{ status: { lifeCycleStatus: 'live' } }] }],
      ['/liveBroadcasts/transition?', 200, {}],
      ['/liveBroadcasts?part=status&id=B1', 200, { items: [{ status: { lifeCycleStatus: 'complete' } }] }],
    ]);
    const forced: Array<boolean | undefined> = [];
    let n = 0;
    await endYouTubeBroadcast('B1', async (force) => { forced.push(force); return `tok${++n}`; }, f, async () => undefined);
    expect(forced[1]).toBe(true);
    expect(calls.filter((c) => c.url.includes('transition'))).toHaveLength(1);
    expect(calls[1].auth).not.toBe(calls[0].auth);
  });

  it('does not claim success while YouTube still shows it live after the transition', async () => {
    const answers: Array<[string, number, unknown]> = [
      ['/liveBroadcasts?part=status&id=B1', 200, { items: [{ status: { lifeCycleStatus: 'live' } }] }],
      ['/liveBroadcasts/transition?', 200, {}],
      // Verify polls: still live three times, so the whole try repeats.
      ['/liveBroadcasts?part=status&id=B1', 200, { items: [{ status: { lifeCycleStatus: 'live' } }] }],
      ['/liveBroadcasts?part=status&id=B1', 200, { items: [{ status: { lifeCycleStatus: 'live' } }] }],
      ['/liveBroadcasts?part=status&id=B1', 200, { items: [{ status: { lifeCycleStatus: 'live' } }] }],
      ['/liveBroadcasts?part=status&id=B1', 200, { items: [{ status: { lifeCycleStatus: 'live' } }] }],
      ['/liveBroadcasts/transition?', 200, {}],
      ['/liveBroadcasts?part=status&id=B1', 200, { items: [{ status: { lifeCycleStatus: 'complete' } }] }],
    ];
    const { f, calls } = fakeFetch(answers);
    await endYouTubeBroadcast('B1', async () => 'tok', f, async () => undefined);
    expect(calls.filter((c) => c.url.includes('transition'))).toHaveLength(2);
  });

  it('deletes a broadcast that never went live instead of transitioning it', async () => {
    const { f, calls } = fakeFetch([
      ['/liveBroadcasts?part=status&id=B1', 200, { items: [{ status: { lifeCycleStatus: 'ready' } }] }],
      ['/liveBroadcasts?id=B1', 200, {}],
      ['/liveBroadcasts?part=status&id=B1', 200, { items: [] }],
    ]);
    await endYouTubeBroadcast('B1', async () => 'tok', f, async () => undefined);
    expect(calls[1].method).toBe('DELETE');
    expect(calls.some((c) => c.url.includes('transition'))).toBe(false);
  });

  it('is done at once when YouTube already shows it complete (days later, double end)', async () => {
    const { f, calls } = fakeFetch([
      ['/liveBroadcasts?part=status&id=B1', 200, { items: [{ status: { lifeCycleStatus: 'complete' } }] }],
    ]);
    await endYouTubeBroadcast('B1', async () => 'tok', f, async () => undefined);
    expect(calls).toHaveLength(1);
  });

  it('returns once auto-stop has ended it after the transition was refused', async () => {
    const { f, calls } = fakeFetch([
      ['/liveBroadcasts?part=status&id=B1', 200, { items: [{ status: { lifeCycleStatus: 'live' } }] }],
      ['/liveBroadcasts/transition?', 403, { error: { errors: [{ reason: 'quotaExceeded' }] } }],
      // Next try, after the backoff: auto-stop ended it meanwhile.
      ['/liveBroadcasts?part=status&id=B1', 200, { items: [{ status: { lifeCycleStatus: 'complete' } }] }],
    ]);
    await endYouTubeBroadcast('B1', async () => 'tok', f, async () => undefined);
    expect(calls.filter((c) => c.url.includes('transition'))).toHaveLength(1);
  });

  it('throws when YouTube never ends it, so the caller can warn and offer retry', async () => {
    const answers: Array<[string, number, unknown]> = [];
    for (let i = 0; i < 8; i++) {
      answers.push(['/liveBroadcasts?part=status&id=B1', 500, { error: { errors: [{ reason: 'backendError' }] } }]);
    }
    const { f } = fakeFetch(answers);
    const waits: number[] = [];
    await expect(endYouTubeBroadcast('B1', async () => 'tok', f, async (ms) => { waits.push(ms); })).rejects.toBeInstanceOf(AccountError);
    // Retries span ~4 minutes, past auto-stop's ~1 minute, so a later try can
    // observe the auto-stopped broadcast as complete instead of warning.
    expect(waits).toEqual([2000, 5000, 10000, 20000, 30000, 60000, 120000]);
  });
});

describe('YouTube audit fixes (2026-12-14)', () => {
  it('maps a 403 quota refusal to quota, not permission-denied', async () => {
    const { f } = fakeFetch([['/liveBroadcasts?', 403, { error: { errors: [{ reason: 'quotaExceeded' }], message: 'quota' } }]]);
    const e = (await startYouTube('tok', { title: 'x', privacy: 'public' }, f).catch((x: unknown) => x)) as AccountError;
    expect(e.reason).toBe('quota');
    expect(accountText('YouTube', e)).toContain('limiting');
    expect(accountText('YouTube', e)).not.toContain('Allow everything');
  });

  it('cleans a title YouTube would refuse and sends a description', async () => {
    const { f, calls } = fakeFetch([
      ['/liveBroadcasts?', 200, { id: 'B1' }],
      ['/liveStreams?', 200, { id: 'S1', cdn: { ingestionInfo: { ingestionAddress: 'rtmp://a/live2', streamName: 'k' } } }],
      ['/liveBroadcasts/bind?', 200, { id: 'B1' }],
    ]);
    await startYouTube('tok', { title: 'Lions <B> vs\nTigers', privacy: 'public' }, f);
    const made = JSON.parse(calls[0].body ?? '{}') as { snippet: { title: string; description: string } };
    expect(made.snippet.title).toBe('Lions B vs Tigers');
    expect(made.snippet.description).toContain('Cricket with Moosa');
  });
});

describe('YouTube thumbnail (match poster, thumbnails.set)', () => {
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
  const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);

  function thumbFetch(status = 200) {
    const calls: { url: string; method: string; headers: Record<string, string>; body?: Uint8Array }[] = [];
    const f = (async (url: string, init?: RequestInit) => {
      calls.push({
        url,
        method: init?.method ?? 'GET',
        headers: (init?.headers ?? {}) as Record<string, string>,
        body: init?.body instanceof Uint8Array ? init.body : undefined,
      });
      return new Response('{}', { status });
    }) as typeof fetch;
    return { f, calls };
  }

  it('sniffs only the formats thumbnails.set accepts', () => {
    expect(sniffYouTubeThumbnailMime(png)).toBe('image/png');
    expect(sniffYouTubeThumbnailMime(jpg)).toBe('image/jpeg');
    expect(sniffYouTubeThumbnailMime(new TextEncoder().encode('GIF89a....'))).toBeNull();
    expect(sniffYouTubeThumbnailMime(new Uint8Array([1, 2]))).toBeNull();
  });

  it('builds a multipart/related body: empty JSON part, then the image untouched', () => {
    const body = buildYouTubeThumbnailMultipart(png, 'image/png', 'BOUND');
    const text = new TextDecoder('latin1').decode(body);
    expect(text.startsWith('--BOUND\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n{}\r\n--BOUND\r\nContent-Type: image/png\r\n\r\n')).toBe(true);
    expect(text.endsWith('\r\n--BOUND--\r\n')).toBe(true);
    // The PNG bytes ride byte-for-byte between the part header and the close.
    const at = body.indexOf(0x89);
    expect([...body.subarray(at, at + png.length)]).toEqual([...png]);
  });

  it('posts to the upload endpoint with uploadType=multipart and the video id', async () => {
    const { f, calls } = thumbFetch();
    await expect(setYouTubeThumbnail('VID9', 'tok', { bytes: png, mimeType: 'image/png' }, f)).resolves.toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('https://www.googleapis.com/upload/youtube/v3/thumbnails/set?uploadType=multipart&videoId=VID9');
    expect(calls[0].method).toBe('POST');
    expect(calls[0].headers['Content-Type']).toMatch(/^multipart\/related; boundary=/);
    expect(calls[0].body?.length).toBeGreaterThan(png.length);
  });

  it('accepts a data-URI picture (web capture) and trusts magic bytes over the claimed type', async () => {
    const { f, calls } = thumbFetch();
    const b64 = Buffer.from(jpg).toString('base64');
    await expect(setYouTubeThumbnail('VID9', 'tok', { uri: `data:image/png;base64,${b64}` }, f)).resolves.toBe(true);
    expect(new TextDecoder('latin1').decode(calls[0].body)).toContain('Content-Type: image/jpeg');
  });

  it('never throws: refusal, network failure and bad pictures all return false', async () => {
    const refused = thumbFetch(403);
    await expect(setYouTubeThumbnail('VID9', 'tok', { bytes: png }, refused.f)).resolves.toBe(false);
    const down = (async () => {
      throw new Error('offline');
    }) as unknown as typeof fetch;
    await expect(setYouTubeThumbnail('VID9', 'tok', { bytes: png }, down)).resolves.toBe(false);
  });

  it('refuses unsupported, oversize and remote pictures before spending quota', async () => {
    const { f, calls } = thumbFetch();
    await expect(setYouTubeThumbnail('VID9', 'tok', { bytes: new TextEncoder().encode('GIF89a....') }, f)).resolves.toBe(false);
    const big = new Uint8Array(MAX_YOUTUBE_THUMBNAIL_BYTES + 1);
    big.set(png.subarray(0, 8));
    await expect(setYouTubeThumbnail('VID9', 'tok', { bytes: big }, f)).resolves.toBe(false);
    await expect(setYouTubeThumbnail('VID9', 'tok', { uri: 'https://example.com/poster.png' }, f)).resolves.toBe(false);
    await expect(setYouTubeThumbnail('', 'tok', { bytes: png }, f)).resolves.toBe(false);
    expect(calls).toHaveLength(0);
  });

  it('a fresh live sets its thumbnail in the background; a refusal never fails the live', async () => {
    for (const thumbStatus of [200, 403]) {
      const urls: string[] = [];
      const f = (async (url: string) => {
        urls.push(url);
        if (url.includes('/thumbnails/set')) return new Response('{}', { status: thumbStatus });
        if (url.includes('/liveBroadcasts/bind')) return new Response('{}', { status: 200 });
        if (url.includes('/liveBroadcasts?')) return new Response(JSON.stringify({ id: 'B1', snippet: { liveChatId: 'C1' } }), { status: 200 });
        if (url.includes('/liveStreams?')) {
          return new Response(JSON.stringify({ id: 'S1', cdn: { ingestionInfo: { ingestionAddress: 'rtmp://a/live2', streamName: 'k' } } }), { status: 200 });
        }
        throw new Error(`unexpected ${url}`);
      }) as typeof fetch;
      const session = await startYouTube('tok', { title: 'A vs B', privacy: 'public', thumbnail: Promise.resolve({ bytes: png }) }, f);
      expect(session.id).toBe('B1');
      // Fire-and-forget: give the background upload its turns to land.
      for (let i = 0; i < 20 && !urls.some((u) => u.includes('/thumbnails/set')); i++) {
        await new Promise((r) => setTimeout(r, 5));
      }
      expect(urls.some((u) => u.includes('/thumbnails/set') && u.includes('videoId=B1'))).toBe(true);
    }
  });
});
