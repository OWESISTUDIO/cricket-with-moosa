import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { replayBallState } from '../src/camera/replayPicker';
import { resolveFacebookMirror, parseMirrorLink } from '../src/camera/mirror';
import { CommandGate, mergeCameraControl, readCameraControl, signCommand, teamKeys } from '../src/team/protocol';
import { withRetries } from '../src/engine/replayReliability';
import { storageAction } from '../src/engine/storageGuard';
import { alertTransition } from '../src/live/liveAlerts';
import { isCard, isSnapshot, cleanLiveSnapshot, cleanPublicCard, type LiveSnapshot, type PublicCard } from '../src/live/sync';
import { teamCodeFor, legacyTeamCodeFor } from '../src/live/teamPage';
import { cardInvolvesTeam } from '../src/viewer/homeCard';

const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

describe('33 replay picker dead taps', () => {
  it('ball without a time is unavailable with a reason, not a dead tap', () => {
    expect(replayBallState(0, [{ start: 1000, end: 9000 }])).toBe('no-time');
  });
  it('ball before recording started is unavailable', () => {
    expect(replayBallState(5000, [{ start: 60_000, end: 120_000 }])).toBe('before-recording');
  });
  it('ball inside a recording piece is ok; no pieces known = ok (camera decides)', () => {
    expect(replayBallState(90_000, [{ start: 60_000, end: 120_000 }])).toBe('ok');
    expect(replayBallState(90_000, [])).toBe('ok');
    expect(replayBallState(90_000, undefined)).toBe('ok');
  });
  it('picker tap during preparing explains instead of vanishing', () => {
    const studio = src('src/camera/CameraStudio.tsx');
    expect(studio).toContain('Replay tayyar ho raha hai');
    expect(studio).not.toContain('aakhri ball ka replay chalega.\');\n      return;');
  });
});

describe('34 remote ball picker', () => {
  it('a scorer control carries the chosen ball index', () => {
    expect(readCameraControl({ replayAt: 123, replayBall: 17 }, 999)).toEqual({ replayAt: 999, replayBall: 17 });
    expect(readCameraControl({ replayAt: 123, replayBall: -1 }, 999)).toEqual({ replayAt: 999 });
    expect(readCameraControl({ replayAt: 123, replayBall: 1.5 }, 999)).toEqual({ replayAt: 999 });
  });
  it('a plain Replay after a ball replay does not inherit the old ball', () => {
    const prev = mergeCameraControl(undefined, { replayAt: 100, replayBall: 5 }, 100);
    expect(prev.replayBall).toBe(5);
    const next = mergeCameraControl(prev, { replayAt: 200 }, 200);
    expect(next.replayBall).toBeUndefined();
    const stopped = mergeCameraControl(prev, { replayStopAt: 300 }, 300);
    expect(stopped.replayBall).toBeUndefined();
  });
  it('joining and owner surfaces both offer the ball picker', () => {
    expect(src('src/team/RemoteDesk.tsx')).toContain('ReplayBallPicker');
    expect(src('src/team/BroadcastControls.tsx')).toContain('ReplayBallPicker');
    expect(src('src/team/useHelper.ts')).toContain('replayBall');
  });
});

describe('35 Facebook live mirror stays live', () => {
  const fetchGraph = (body: unknown) => vi.fn(async () => ({ ok: true, status: 200, json: async () => body, text: async () => '' })) as never;
  it('HLS source is live even when live_status is missing/not LIVE', async () => {
    const parsed = parseMirrorLink('https://www.facebook.com/watch/live/?v=123456789');
    const res = await resolveFacebookMirror(parsed!, ['tok'], fetchGraph({ source: 'https://video.fbcdn.net/live.m3u8?oe=1', title: 'Match' }));
    expect(res).toMatchObject({ ok: true, live: true });
  });
  it('recorded mp4 stays recorded (loop)', async () => {
    const parsed = parseMirrorLink('https://www.facebook.com/reel/123456789');
    const res = await resolveFacebookMirror(parsed!, ['tok'], fetchGraph({ source: 'https://video.fbcdn.net/reel.mp4', live_status: 'VOD' }));
    expect(res).toMatchObject({ ok: true, live: false });
  });
  it('scraped live page is not forced to recorded/loop', async () => {
    const html = '{"is_live":true,"hd_src":"https:\\/\\/video.fbcdn.net\\/live.m3u8"}';
    const f = vi.fn(async () => ({ ok: true, status: 200, url: '', json: async () => ({}), text: async () => html })) as never;
    const parsed = parseMirrorLink('https://www.facebook.com/watch/live/?v=123456789');
    const res = await resolveFacebookMirror(parsed!, [], f);
    expect(res).toMatchObject({ ok: true, live: true });
  });
});

describe('36 Camera 2 old session cannot kill the new one', () => {
  it('RTC callbacks are identity-guarded per peer/channel', () => {
    const rtc = src('modules/live-studio/android/src/main/java/expo/modules/livestudio/CameraFeedRtc.kt');
    expect(rtc).toContain('channel !== dc');
    expect(rtc).toContain('peerGeneration');
  });
  it('receiver lost/decoder release is session-guarded', () => {
    const recv = src('modules/live-studio/android/src/main/java/expo/modules/livestudio/CameraFeedReceiver.kt');
    expect(recv).toContain('feedSession');
    expect(recv).toContain('markLost(message: String, session: Long)');
  });
});

describe('37 highlights timeout never runs cuts in parallel', () => {
  it('a timed-out attempt settles before the retry starts', async () => {
    let running = 0;
    let maxRunning = 0;
    let calls = 0;
    const fn = async () => {
      calls++;
      running++;
      maxRunning = Math.max(maxRunning, running);
      await new Promise((r) => setTimeout(r, calls === 1 ? 60 : 5));
      running--;
      if (calls === 1) throw new Error('slow cut failed');
      return 'done';
    };
    await expect(withRetries(fn, { attempts: 2, timeoutMs: 10, delaysMs: [0], waitForTimedOutAttempt: true })).resolves.toBe('done');
    expect(maxRunning).toBe(1);
  });
});

describe('38 Videos Delete tells the truth', () => {
  it('deleteVideoFiles reports files that remain, clearMatchRecordings keeps them booked', () => {
    expect(src('src/store/videoFiles.ts')).toContain('Promise<string[]>');
    const matches = src('src/store/matches.ts');
    expect(matches).toContain('remaining');
    expect(src('src/app/videos.tsx')).toContain('kuch videos delete nahi huin');
  });
});

describe('39 storage guard stops recording before full', () => {
  it('stops with reserve left, resumes only with real headroom', () => {
    expect(storageAction(200_000_000, 1080, false)).toBe('stop');
    expect(storageAction(200_000_000, 1080, true)).toBe('stop');
    expect(storageAction(500_000_000, 1080, true)).toBe('stop'); // hysteresis
    expect(storageAction(900_000_000, 1080, true)).toBe('record');
    expect(storageAction(5_000_000_000, 1080, false)).toBe('record');
    expect(storageAction(null, 1080, false)).toBe('record'); // unknown never stops
  });
  it('camera screen wires the stop and says so', () => {
    const studio = src('src/camera/CameraStudio.tsx');
    expect(studio).toContain('storageAction');
    expect(studio).toContain('Recording band kar di hai');
  });
});

describe('40 owner restart republishes; older match rejoins', () => {
  it('load republishes unfinished matches and host/recent windows exceed 2 days', () => {
    expect(src('src/store/matches.ts')).toContain('republishAfterLoad');
    expect(src('src/team/host.ts')).not.toContain('2 * 24 * 3600_000');
    expect(src('src/team/recent.ts')).not.toContain('2 * 24 * 3600_000');
  });
});

describe('41 live alerts: no stale, re-live notifies again', () => {
  const card = (code: string): PublicCard => ({
    v: 1, code, title: 'A vs B', overs: 20, score: '', updatedAt: Date.now(),
    teams: [{ name: 'Alpha', short: 'ALP', colour: '#111' }, { name: 'Beta', short: 'BET', colour: '#222' }],
  });
  it('first list is baseline even before the team name arrives', () => {
    const first = alertTransition(null, [card('AAAAAA')], '');
    expect(first.fresh).toEqual([]);
    const second = alertTransition(first.seen, [card('AAAAAA')], 'Alpha');
    expect(second.fresh).toEqual([]); // already live at open: not news
  });
  it('a match that leaves and comes back live notifies again', () => {
    let t = alertTransition(null, [], 'Alpha');
    t = alertTransition(t.seen, [card('AAAAAA')], 'Alpha');
    expect(t.fresh.map((c) => c.code)).toEqual(['AAAAAA']);
    t = alertTransition(t.seen, [], 'Alpha'); // live ended / card gone
    t = alertTransition(t.seen, [card('AAAAAA')], 'Alpha');
    expect(t.fresh.map((c) => c.code)).toEqual(['AAAAAA']);
  });
});

describe('42 oversize snapshot warns the scorer', () => {
  it('publish trims extras and the store surfaces the failure', () => {
    expect(src('src/live/sync.ts')).toContain('publishError');
    expect(src('src/store/matches.ts')).toContain('usePublishError');
    expect(src('src/scoring/ScoringPanel.tsx')).toContain('usePublishError');
  });
});

describe('43 clock skew tolerated / reason shown', () => {
  const snap = (updatedAt: number): LiveSnapshot => ({
    v: 1, designId: 'broadcast', teamColours: ['#111', '#222'], updatedAt,
    setup: {
      id: 'm1', title: 'A vs B', overs: 5, battingFirst: 0,
      rules: { ballsPerOver: 6, wideRuns: 1, noBallRuns: 1, freeHit: true, lastManStands: false },
      teams: [
        { name: 'A', short: 'A', players: [{ id: 'p1', name: 'Ali' }] },
        { name: 'B', short: 'B', players: [{ id: 'p3', name: 'Ahmed' }] },
      ],
    },
    events: [],
  });
  it('a scorer clock 30 min fast still reaches viewers, clamped', () => {
    const s = snap(Date.now() + 30 * 60_000);
    expect(isSnapshot(s)).toBe(true);
    cleanLiveSnapshot(s);
    expect(s.updatedAt).toBeLessThanOrEqual(Date.now() + 2 * 60_000 + 1000);
  });
  it('far-future spoof still rejected', () => {
    expect(isSnapshot(snap(Date.now() + 365 * 24 * 3600_000))).toBe(false);
  });
  it('card from a fast clock is listed, clamped', () => {
    const c: PublicCard = {
      v: 1, code: 'ABC123', title: 'A vs B', overs: 20, score: '', updatedAt: Date.now() + 30 * 60_000,
      teams: [{ name: 'Alpha', short: 'ALP', colour: '#111' }, { name: 'Beta', short: 'BET', colour: '#222' }],
    };
    expect(isCard(c)).toBe(true);
    cleanPublicCard(c);
    expect(c.updatedAt).toBeLessThanOrEqual(Date.now() + 2 * 60_000 + 1000);
  });
  it('signed command from a skewed clock gets a clock reason, not silence', () => {
    const keys = teamKeys('ABC123', 'ABCDEFGHJK');
    const gate = new CommandGate(keys);
    const cmd = signCommand(keys, { op: 'hello' }, 'nonce1234567890a', Date.now() - 30 * 60_000);
    const verdict = gate.checkDetailed(cmd);
    expect(verdict.command).toBeNull();
    expect(verdict.why).toMatch(/ghari|clock/i);
    // Unsigned junk still gets silence (no oracle for strangers).
    expect(gate.checkDetailed({ ...cmd, mac: '0'.repeat(64) }).why).toBeUndefined();
  });
});

describe('44 team follow by stable identity', () => {
  it('renaming a team keeps its follow code', () => {
    expect(teamCodeFor({ id: 't1', name: 'Alpha Aces' })).toBe(teamCodeFor({ id: 't1', name: 'Alpha Kings' }));
    expect(teamCodeFor({ id: 't2', name: 'Alpha Aces' })).not.toBe(teamCodeFor({ id: 't1', name: 'Alpha Aces' }));
    // Old followers hold the legacy (id+name) code; the page still reaches them.
    expect(legacyTeamCodeFor({ id: 't1', name: 'Alpha Aces' })).not.toBe(teamCodeFor({ id: 't1', name: 'Alpha Aces' }));
  });
  it('a card carrying team codes matches by code, not by a same-named team', () => {
    const card: PublicCard = {
      v: 1, code: 'ABC123', title: 'Alpha vs Beta', overs: 20, score: '', updatedAt: Date.now(),
      teams: [
        { name: 'Alpha', short: 'ALP', colour: '#111', code: 'ZZZZZZ' },
        { name: 'Beta', short: 'BET', colour: '#222' },
      ],
    };
    expect(cardInvolvesTeam(card, 'Alpha', 'AAAAAA')).toBe(false); // same name, different team
    expect(cardInvolvesTeam(card, 'Renamed Alpha', 'ZZZZZZ')).toBe(true); // renamed, same team
    expect(cardInvolvesTeam(card, 'Alpha')).toBe(true); // old card/no code: name fallback
  });
});
