import { beforeEach, describe, expect, it, vi } from 'vitest';

const { disk, flags } = vi.hoisted(() => ({ disk: new Map<string, string>(), flags: { failSet: false } }));

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: (k: string) => Promise.resolve(disk.get(k) ?? null),
    setItem: (k: string, v: string) => {
      if (flags.failSet) return Promise.reject(new Error('write failed'));
      disk.set(k, v);
      return Promise.resolve();
    },
    getAllKeys: () => Promise.resolve([...disk.keys()]),
    multiGet: (keys: string[]) => Promise.resolve(keys.map((k) => [k, disk.get(k) ?? null])),
    removeItem: (k: string) => {
      disk.delete(k);
      return Promise.resolve();
    },
  },
}));

vi.mock('react-native', () => ({ Platform: { OS: 'web' } }));

vi.mock('expo-file-system', () => ({
  Directory: class {
    uri = 'file:///doc/broadcast-ads';
    create(): void {}
  },
  File: class {
    uri = '';
    constructor(...args: unknown[]) {
      this.uri = typeof args[0] === 'string' ? args[0] : `file:///doc/broadcast-ads/${String(args[1])}`;
    }
    copy(): void {}
    delete(): void {}
  },
  Paths: { document: {} },
}));

beforeEach(() => {
  disk.clear();
  flags.failSet = false;
  vi.resetModules();
  vi.useRealTimers();
});

const rules = { ballsPerOver: 6, wideRuns: 1, noBallRuns: 1, freeHit: true, lastManStands: false };
const setup = (id = 'm1') => ({
  id,
  title: 'A v B',
  overs: 10,
  battingFirst: 0 as const,
  rules,
  teams: [
    { name: 'A', short: 'A', players: [{ id: 'p1', name: 'Ali' }, { id: 'p2', name: 'Two' }] },
    { name: 'B', short: 'B', players: [{ id: 'p3', name: 'Zain' }] },
  ],
});

describe('remote/storage pass 22D', () => {
  it('an http Facebook permalink is upgraded and a bogus watch slot dropped, score intact', async () => {
    const { cleanWatchLinks, isSnapshot } = await import('../src/live/sync');
    expect(cleanWatchLinks(['https://evil.example/x', 'http://www.facebook.com/page/videos/1'])).toEqual([
      '',
      'https://www.facebook.com/page/videos/1',
    ]);
    const matches = await import('../src/store/matches');
    const m = await matches.createMatch(setup() as never, { designId: 'broadcast', teamColours: ['#111111', '#222222'] });
    await matches.setWatch(m.setup.id, ['javascript:alert(1)', 'http://www.facebook.com/page/videos/1'] as never);
    const stored = matches.getMatch(m.setup.id);
    expect(stored?.watch).toEqual(['', 'https://www.facebook.com/page/videos/1']);
    expect(
      isSnapshot({
        v: 1, setup: stored?.setup, events: [], designId: stored?.designId,
        teamColours: stored?.teamColours, updatedAt: Date.now(), watch: stored?.watch,
      }),
    ).toBe(true);
  });

  it('recording notes move updatedAt so viewers accept the new highlights state', async () => {
    const matches = await import('../src/store/matches');
    const m = await matches.createMatch(setup() as never, { designId: 'broadcast', teamColours: ['#111111', '#222222'] });
    await matches.noteRecording(m.setup.id, 'file:///rec.mp4', Date.now(), 'started');
    expect(matches.getMatch(m.setup.id)?.updatedAt).toBeGreaterThan(m.updatedAt);
  });

  it('updatePlayers refuses duplicate ids and updateLook heals over-long values', async () => {
    const matches = await import('../src/store/matches');
    const m = await matches.createMatch(setup() as never, { designId: 'broadcast', teamColours: ['#111111', '#222222'] });
    const problem = await matches.updatePlayers(m.setup.id, 0, [
      { id: 'p1', name: 'Ali' },
      { id: 'p1', name: 'Ali Two' },
      { id: 'p2', name: 'Two' },
    ]);
    expect(problem).toBeTruthy();
    await matches.updateLook(m.setup.id, { designId: 'd'.repeat(100), teamColours: ['#'.repeat(80), '#222222'] });
    const stored = matches.getMatch(m.setup.id);
    expect(stored?.designId.length).toBeLessThanOrEqual(64);
    expect(stored?.teamColours[0].length).toBeLessThanOrEqual(32);
  });

  it('a joined-video name cannot walk out of the cache or match another match', async () => {
    const { joinedVideoName, isJoinedVideoFor, joinedVideoStamp } = await import('../src/engine/storage');
    const evil = joinedVideoName('../../evil', '2-9000-abc');
    expect(evil).not.toContain('/');
    expect(isJoinedVideoFor(evil, '../../evil')).toBe(true);
    const other = joinedVideoName('a-1-2', '3-9000-abc');
    expect(isJoinedVideoFor(other, 'a')).toBe(false);
    expect(joinedVideoStamp(other, 'a-1-2')).toEqual([3, 9000]);
    expect(joinedVideoName('m', '2-9000')).toBe('cwm-full-m-2-9000.mp4');
  });

  it('a stale remote speed is refused and a future stamp is clamped', async () => {
    const { applyCommand } = await import('../src/team/apply');
    const deps = {
      count: () => 0,
      record: async () => null,
      undo: async () => null,
      camera: () => {},
      suggestSpeed: () => { throw new Error('must not be called'); },
      announceCamera: () => {},
      reportAngle: () => {},
    };
    const stale = await applyCommand(
      { v: 1, n: 'n1', mac: '', op: 'speed', speedKmh: 120, confidence: 'high', at: Date.now() - 61_000 } as never,
      deps as never,
    );
    expect(stale.ok).toBe(false);
    const auto = await import('../src/live/autoSpeed');
    auto.suggestAutoSpeed(120, 'high', Date.now() + 3_600_000);
    const state = auto.getAutoSpeedState();
    expect(state.status).toBe('measured');
    if (state.status === 'measured') expect(state.at).toBeLessThanOrEqual(Date.now());
    auto.clearAutoSpeed();
  });

  it('the camera id stays one id for the session even when saving it fails', async () => {
    flags.failSet = true;
    const { getCameraId } = await import('../src/live/cameraAngles');
    const first = await getCameraId();
    const second = await getCameraId();
    expect(second).toBe(first);
  });

  it('voice restore honours the 500-name reload cap and counts honestly', async () => {
    const names: Record<string, string> = {};
    for (let i = 0; i < 499; i++) names[`player ${String(i)}`] = 'data:audio/mp4;base64,AAAA';
    disk.set('voice-clips-v1', JSON.stringify({ lines: {}, names }));
    const clips = await import('../src/store/voiceClips');
    const backup = JSON.stringify({
      kind: 'cricket-voice-clips',
      v: 1,
      lines: {},
      names: {
        'New One': 'data:audio/mp4;base64,BBBB',
        'New Two': 'data:audio/mp4;base64,CCCC',
        'New Three': 'data:audio/mp4;base64,DDDD',
      },
    });
    expect(await clips.restoreFrom(backup)).toBe(1);
    expect(Object.keys(clips.clipsNow().names)).toHaveLength(500);
  });

  it('duplicate tournament team/fixture ids and dangling fixtures are cleaned on load', async () => {
    const t = {
      id: 'cup1', name: 'Cup', overs: 10,
      teams: [
        { id: 'a', name: 'A', short: 'A' },
        { id: 'a', name: 'A copy', short: 'A' },
        { id: 'b', name: 'B', short: 'B' },
      ],
      fixtures: [
        { id: 'f1', round: 1, home: 'a', away: 'b' },
        { id: 'f1', round: 1, home: 'b', away: 'a' },
        { id: 'f2', round: 1, home: 'a', away: 'ghost' },
        { id: 'f3', round: 1, home: 'a', away: 'a' },
      ],
    };
    disk.set('cwm:tournaments', JSON.stringify([t]));
    const tournaments = await import('../src/store/tournaments');
    await tournaments.loadTournaments();
    const loaded = tournaments.allTournaments()[0];
    expect(loaded?.teams).toHaveLength(2);
    expect(loaded?.fixtures).toHaveLength(1);
    // Malformed additions and an over-long link must not vanish it on reload.
    await tournaments.addFixtures('cup1', [
      { id: 'bad', round: 1, home: 'a', away: 'ghost' },
      { id: 'x'.repeat(200), round: 1, home: 'a', away: 'b' },
      { id: 'f9', round: 2, home: 'b', away: 'a' },
    ] as never);
    await tournaments.linkFixture('cup1', 'f9', 'm'.repeat(200));
    const after = tournaments.allTournaments()[0];
    expect(after?.fixtures.map((f) => f.id)).toEqual(['f1', 'f9']);
    expect(after?.fixtures[1]?.matchId).toBeUndefined();
    expect(tournaments.isUsableTournament(after)).toBe(true);
  });

  it('non-Latin team names get distinct alias slugs', async () => {
    const { nameSlug, teamNameTopic } = await import('../src/live/teamPage');
    expect(nameSlug('رائل الیون')).not.toBe('');
    expect(teamNameTopic('رائل الیون')).not.toBe(teamNameTopic('کراچی کنگز'));
    expect(nameSlug('Royal XI')).toBe('royal-xi');
  });

  it('a future live-scoring stamp does not poison the tournament page', async () => {
    const { tournamentPageData, isTournamentPage } = await import('../src/live/tournamentPage');
    const t = {
      id: 'cup1', name: 'Cup', overs: 10,
      teams: [{ id: 'a', name: 'A', short: 'A' }, { id: 'b', name: 'B', short: 'B' }],
      fixtures: [{ id: 'f1', round: 1, home: 'a', away: 'b', matchId: 'm1' }],
    };
    const state = { setup: { teams: [{ name: 'A', short: 'A' }, { name: 'B', short: 'B' }] }, innings: [{ order: ['p1'], runs: 1, wickets: 0, batting: 0 }], result: undefined };
    const page = tournamentPageData(t as never, () => state as never, () => 'ABC234', () => Date.now() + 3_600_000);
    expect(page.liveCodes).toEqual(['ABC234']);
    expect(page.liveScoring).toBeUndefined();
    expect(isTournamentPage(page)).toBe(true);
  });

  it('a poll restarted in the same millisecond is newer than the one it replaces', async () => {
    const poll = await import('../src/live/poll');
    const now = Date.now();
    expect(poll.startPoll('m1', 'Kaun?', ['A', 'B'], now)).toBeNull();
    poll.endPoll('m1', now);
    const ended = poll.getPollSnapshot('m1');
    expect(poll.startPoll('m1', 'Phir kaun?', ['A', 'B'], now)).toBeNull();
    expect(poll.getPollSnapshot('m1')?.updatedAt).toBeGreaterThan(ended?.updatedAt ?? 0);
  });

  it('broadcast ad setters honour the bounds load enforces', async () => {
    const ads = await import('../src/store/broadcastAds');
    await ads.loadBroadcastAds();
    await ads.addBroadcastAd({ name: `${'Sponsor '.repeat(40)}.mp4`, kind: 'video', uri: 'file:///picked.mp4' });
    const ad = ads.getBroadcastAds().ads[0];
    expect(ad?.name.length).toBeLessThanOrEqual(200);
    ads.updateBroadcastAdUri(ad?.id ?? '', 'https://evil.example/ad.mp4');
    expect(ads.getBroadcastAds().ads[0]?.uri).not.toContain('evil.example');
    ads.setPollSpot({ x: Number.NaN, y: 99 });
    expect(ads.getBroadcastAds().pollSpot).toBeNull();
    ads.setSponsorBug({ adId: ad?.id ?? null }); // a video cannot be the bug
    expect(ads.getBroadcastAds().sponsorBugAdId).toBeNull();
  });

});
