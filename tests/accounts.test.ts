import { describe, expect, it } from 'vitest';
import { META, META_GRAPH_VERSION } from '../src/accounts/config';
import { AccountError, accountText } from '../src/accounts/errors';
import { checkFacebookResume, facebookTargets, isFbTargetExpired, resumeFacebook, startFacebook, type FbTarget } from '../src/accounts/facebookApi';
import { checkYouTubeResume, resumeYouTube, startYouTube, youTubeViewers } from '../src/accounts/youtubeApi';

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
      ['/liveBroadcasts/transition?', 200, {}],
    ]);
    const s = await startYouTube('tok', { title: 'Lions vs Tigers', privacy: 'unlisted' }, f);
    expect(s.url).toBe('rtmp://a.rtmp.youtube.com/live2/abcd-1234');
    expect(s.watchUrl).toBe('https://youtu.be/B1');
    expect(calls.every((c) => c.auth === 'Bearer tok' && c.method === 'POST')).toBe(true);
    const made = JSON.parse(calls[0].body ?? '{}') as { snippet: { title: string }; status: { privacyStatus: string }; contentDetails: { enableAutoStart: boolean; enableAutoStop: boolean } };
    expect(made.snippet.title).toBe('Lions vs Tigers');
    expect(made.status.privacyStatus).toBe('unlisted');
    // Starts by itself; does not end by itself, so a dropped stream can come back to it.
    expect(made.contentDetails.enableAutoStart).toBe(true);
    expect(made.contentDetails.enableAutoStop).toBe(false);
    expect(calls[2].url).toContain('id=B1');
    expect(calls[2].url).toContain('streamId=S1');
    await s.end();
    expect(calls[3].url).toContain('broadcastStatus=complete');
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
      { id: 'U1', name: 'Moosa', kind: 'profile', token: 'utok', limited: true },
    ]);
    expect(calls[0].url).toContain('access_token=utok');
  });

  it('says when the Pages list fails instead of silently offering only the profile', async () => {
    const { f } = fakeFetch([
      ['/me?', 200, { id: 'U1', name: 'Moosa' }],
      ['/me/accounts?', 500, { error: { code: 1, message: 'boom' } }],
    ]);
    const { targets, pagesError } = await facebookTargets('utok', f);
    expect(targets).toEqual([{ id: 'U1', name: 'Moosa', kind: 'profile', token: 'utok', limited: true }]);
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
