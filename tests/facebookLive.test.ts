import { describe, expect, it, vi } from 'vitest';
import { AccountError, accountText } from '../src/accounts/errors';
import {
  checkFacebookResume,
  endFacebookLive,
  facebookLiveStatus,
  facebookTargets,
  startFacebook,
  type FbTarget,
} from '../src/accounts/facebookApi';

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: { getItem: () => Promise.resolve(null), setItem: () => Promise.resolve() },
}));

/* eslint-disable import/first -- the mock above must register before plan.ts loads */
import { planProblem, type LivePlan } from '../src/accounts/plan';
import {
  endFailedWarning,
  endRetryLabel,
  platformsOfSaved,
  previousLiveWarning,
  savedWithoutEnded,
  stillLivePlatforms,
  type SavedLiveSession,
} from '../src/accounts/liveEnd';
/* eslint-enable import/first */

const page: FbTarget = { id: 'P1', name: 'Club', kind: 'page', token: 'ptok' };
const me: FbTarget = { id: 'U1', name: 'Moosa', kind: 'profile', token: 'utok' };

interface Call {
  url: string;
  method: string;
  body?: string;
}

/** Answers each request from a list of [url part, status, json] in turn, like accounts.test. */
function fakeFetch(answers: [string, number, unknown][]) {
  const calls: Call[] = [];
  const f = (async (url: string, init?: RequestInit) => {
    calls.push({ url, method: init?.method ?? 'GET', body: typeof init?.body === 'string' ? init.body : undefined });
    const next = answers.shift();
    if (!next || !url.includes(next[0])) throw new Error(`unexpected ${url}`);
    return new Response(JSON.stringify(next[2]), { status: next[1] });
  }) as typeof fetch;
  return { f, calls };
}

describe('ending a Facebook live', () => {
  it('ends and proves it by reading the status back', async () => {
    const { f, calls } = fakeFetch([
      ['/L9', 200, { success: true }],
      ['/L9?fields=status', 200, { status: 'LIVE_STOPPED' }],
    ]);
    await endFacebookLive('L9', page, f, 0);
    expect(new URLSearchParams(calls[0].body).get('end_live_video')).toBe('true');
    expect(calls[1].method).toBe('GET');
  });

  it('throws when Facebook still says LIVE after the end call — never claims ended', async () => {
    const answers: [string, number, unknown][] = [];
    for (let i = 0; i < 3; i += 1) answers.push(['/L9', 200, { success: true }], ['/L9?fields=status', 200, { status: 'LIVE' }]);
    const { f } = fakeFetch(answers);
    await expect(endFacebookLive('L9', page, f, 0)).rejects.toBeInstanceOf(AccountError);
  });

  it('an already-ended live is success, so the retry button cannot warn forever', async () => {
    const { f } = fakeFetch([
      ['/L9', 400, { error: { code: 100, message: 'already ended' } }],
      ['/L9?fields=status', 200, { status: 'VOD' }],
    ]);
    await endFacebookLive('L9', page, f, 0);
  });

  it('a deleted live is ended; an expired token throws without calling Facebook', async () => {
    const gone = fakeFetch([
      ['/L9', 400, { error: { code: 100, message: 'does not exist' } }],
      ['/L9?fields=status', 400, { error: { code: 100, message: 'does not exist' } }],
    ]);
    await endFacebookLive('L9', page, gone.f, 0);
    const expired: FbTarget = { ...page, expiresAt: Date.now() - 1000 };
    const none = fakeFetch([]);
    const e = (await endFacebookLive('L9', expired, none.f, 0).catch((x: unknown) => x)) as AccountError;
    expect(e.reason).toBe('expired');
    expect(none.calls).toHaveLength(0);
  });
});

describe('Facebook go-live guards and error lines', () => {
  it('refuses Friends/Only-me on a Page instead of silently going public', async () => {
    const { f, calls } = fakeFetch([]);
    const e = (await startFacebook(page, 'Match', f, 'SELF').catch((x: unknown) => x)) as AccountError;
    expect(e.reason).toBe('page-public');
    expect(accountText('Facebook', e)).toContain('always public');
    expect(calls).toHaveLength(0);
    // The same choice on a profile is honoured.
    const ok = fakeFetch([['/U1/live_videos', 200, { id: 'L1', secure_stream_url: 'rtmps://x/y' }], ['/L1', 200, { permalink_url: '/moosa/videos/1/' }]]);
    await startFacebook(me, 'Match', ok.f, 'SELF');
    expect(new URLSearchParams(ok.calls[0].body).get('privacy')).toBe('{"value":"SELF"}');
  });

  it('tells rate-limit and temporary block apart from eligibility', async () => {
    const rate = fakeFetch([['/P1/live_videos', 400, { error: { code: 613, message: 'Calls to this api have exceeded the rate limit' } }]]);
    expect(((await startFacebook(page, 't', rate.f).catch((x: unknown) => x)) as AccountError).reason).toBe('quota');
    const blocked = fakeFetch([['/P1/live_videos', 400, { error: { code: 368, message: 'temporarily blocked' } }]]);
    const e = (await startFacebook(page, 't', blocked.f).catch((x: unknown) => x)) as AccountError;
    expect(e.reason).toBe('blocked');
    expect(accountText('Facebook', e)).not.toContain('100 followers');
  });

  it('the login expiry lands on Pages too, not only the profile', async () => {
    const { f } = fakeFetch([
      ['/me?', 200, { id: 'U1', name: 'Moosa' }],
      ['/me/accounts?', 200, { data: [{ id: 'P1', name: 'Club', access_token: 'ptok' }] }],
    ]);
    const expiresAt = Date.now() + 3600_000;
    const { targets } = await facebookTargets('utok', f, expiresAt);
    expect(targets.map((t) => t.expiresAt)).toEqual([expiresAt, expiresAt]);
  });

  it('watch link falls back to the Page, never watch/?v=<live-id>', async () => {
    const { f } = fakeFetch([
      ['/P1/live_videos', 200, { id: 'L9', secure_stream_url: 'rtmps://x/y' }],
      ['/L9', 500, { error: { code: 1, message: 'boom' } }],
    ]);
    const s = await startFacebook(page, 'Match', f);
    expect(s.watchUrl).toBe('https://www.facebook.com/P1');
  });

  it('resume only for LIVE/UNPUBLISHED, not a scheduled-expired status', async () => {
    const ok = fakeFetch([['/L1?fields=status', 200, { status: 'UNPUBLISHED' }]]);
    await checkFacebookResume('L1', page, ok.f);
    const dead = fakeFetch([['/L1?fields=status', 200, { status: 'SCHEDULED_EXPIRED' }]]);
    await expect(checkFacebookResume('L1', page, dead.f)).rejects.toMatchObject({ reason: 'broadcast-ended' });
  });
});

describe('Facebook stream-key paste traps', () => {
  const plan = (patch: Partial<LivePlan>): LivePlan => ({ youtube: 'off', facebook: 'key', privacy: 'public', fbTargetId: '', ...patch });
  it('names the server-address-only paste and the page-link paste', () => {
    expect(planProblem(plan({}), { youtube: '', facebook: 'rtmps://live-api-s.facebook.com:443/rtmp/' })).toContain('server address');
    expect(planProblem(plan({}), { youtube: '', facebook: 'https://www.facebook.com/live/producer' })).toContain('stream key');
  });
  it('accepts a bare key and a full address with the key', () => {
    expect(planProblem(plan({}), { youtube: '', facebook: 'FB-123456789012345-0-AbCdEf' })).toBeNull();
    expect(planProblem(plan({}), { youtube: '', facebook: 'rtmps://live-api-s.facebook.com:443/rtmp/FB-123-0-AbCd' })).toBeNull();
  });
});

describe('Facebook end-fail and restart warnings name Facebook, not YouTube Studio', () => {
  it('end-fail wording is platform-specific', () => {
    const fb = endFailedWarning(['facebook']);
    expect(fb).toContain('Facebook par live band nahi ho saka');
    expect(fb).toContain('Facebook app');
    expect(fb).not.toContain('YouTube');
    const yt = endFailedWarning(['youtube'], '"Live band karen (dobara)" dabayen');
    expect(yt).toContain('YouTube par live band nahi ho saka');
    expect(yt).toContain('YouTube Studio app');
    expect(yt).not.toContain('Facebook');
    const both = endFailedWarning(['facebook', 'youtube']);
    expect(both).toContain('YouTube aur Facebook');
    expect(both).toContain('YouTube Studio app / Facebook app');
    // Unknown platform: name neither app rather than guessing YouTube.
    expect(endFailedWarning([])).not.toContain('YouTube Studio');
    expect(endFailedWarning([])).not.toContain('Facebook app');
  });

  it('restart warning and retry button name the still-live platform', () => {
    expect(previousLiveWarning(['facebook'])).toContain('Pichli Facebook live abhi bhi LIVE hai');
    expect(previousLiveWarning(['facebook'])).not.toContain('YouTube');
    expect(previousLiveWarning(['youtube'])).toContain('Pichli YouTube live abhi bhi LIVE hai');
    expect(endRetryLabel(['facebook'])).toBe('■ Facebook live band karen (dobara)');
    expect(endRetryLabel(['youtube', 'facebook'])).toBe('■ YouTube + Facebook live band karen (dobara)');
    expect(platformsOfSaved({ fb: { id: 'L1', url: 'u', watchUrl: 'w', targetId: 'P1' } })).toEqual(['facebook']);
  });

  it('reads the saved live status for the restart check; gone is null, dead token throws', async () => {
    const live = fakeFetch([['/L9?fields=status', 200, { status: 'LIVE' }]]);
    await expect(facebookLiveStatus('L9', page, live.f)).resolves.toBe('LIVE');
    const gone = fakeFetch([['/L9?fields=status', 400, { error: { code: 100, message: 'does not exist' } }]]);
    await expect(facebookLiveStatus('L9', page, gone.f)).resolves.toBeNull();
    const none = fakeFetch([]);
    const e = (await facebookLiveStatus('L9', { ...page, expiresAt: Date.now() - 1000 }, none.f).catch((x: unknown) => x)) as AccountError;
    expect(e.reason).toBe('expired');
    expect(none.calls).toHaveLength(0);
  });

  it('restart probe: a failed YouTube check never hides a Facebook live still LIVE', async () => {
    const saved: SavedLiveSession = {
      yt: { id: 'B1', url: 'u', watchUrl: 'w' },
      fb: { id: 'L1', url: 'u', watchUrl: 'w', targetId: 'P1' },
    };
    const probe = await stillLivePlatforms(saved, {
      youTubeStatus: () => Promise.reject(new Error('signed out')),
      facebookStatus: () => Promise.resolve('LIVE'),
    });
    expect(probe.stillLive).toEqual(['facebook']);
    expect(probe.unknown).toEqual(['youtube']);
    expect(probe.ended).toEqual([]);
  });

  it('restart probe: ended platforms prune, resumable-but-not-live keeps the save', async () => {
    const saved: SavedLiveSession = {
      yt: { id: 'B1', url: 'u', watchUrl: 'w' },
      fb: { id: 'L1', url: 'u', watchUrl: 'w', targetId: 'P1' },
    };
    const over = await stillLivePlatforms(saved, {
      youTubeStatus: () => Promise.resolve('complete'),
      facebookStatus: () => Promise.resolve('LIVE_STOPPED'),
    });
    expect(over.ended).toEqual(['youtube', 'facebook']);
    expect(savedWithoutEnded(saved, over.ended)).toBeUndefined();
    const paused = await stillLivePlatforms(saved, {
      youTubeStatus: () => Promise.resolve('ready'),
      facebookStatus: () => Promise.resolve('UNPUBLISHED'),
    });
    expect(paused.stillLive).toEqual([]);
    expect(paused.ended).toEqual([]);
    expect(paused.unknown).toEqual(['youtube', 'facebook']);
    expect(savedWithoutEnded(saved, ['facebook'])).toEqual({ yt: saved.yt });
    // Facebook-only save, still LIVE: the exact restart case that used to be skipped.
    const fbOnly = await stillLivePlatforms(
      { fb: saved.fb },
      { facebookStatus: () => Promise.resolve('LIVE') },
    );
    expect(fbOnly.stillLive).toEqual(['facebook']);
  });
});
