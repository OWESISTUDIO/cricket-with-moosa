import { beforeEach, describe, expect, it, vi } from 'vitest';

const { disk, flags } = vi.hoisted(() => ({ disk: new Map<string, string>(), flags: { failSet: false, failGet: false } }));

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: (k: string) => flags.failGet ? Promise.reject(new Error('read failed')) : Promise.resolve(disk.get(k) ?? null),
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
vi.mock('expo-crypto', () => ({ getRandomBytes: (n: number) => new Uint8Array(n) }));
vi.mock('expo-secure-store', () => ({
  getItemAsync: () => Promise.resolve(null),
  setItemAsync: () => Promise.resolve(),
}));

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
  flags.failGet = false;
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
const look = { designId: 'broadcast', teamColours: ['#111111', '#222222'] as [string, string] };

describe('remote/storage pass 23D', () => {
  it('damaged stores keep one quarantine copy across launches, not one per launch', async () => {
    disk.set('cwm:tournaments', '{broken');
    disk.set('cwm:teams', '{broken');
    disk.set('cwm:broadcast-ads', '{broken');
    for (let launch = 0; launch < 3; launch++) {
      vi.resetModules();
      const tournaments = await import('../src/store/tournaments');
      const teams = await import('../src/team/teams');
      const ads = await import('../src/store/broadcastAds');
      await tournaments.loadTournaments();
      await teams.loadTeams();
      await ads.loadBroadcastAds();
    }
    expect([...disk.keys()].filter((k) => k.includes(':damaged'))).toHaveLength(3);
  });

  it('a tournament collapsing below two teams or sharing one match twice is cleaned', async () => {
    const cup = {
      id: 'cup1', name: 'Cup', overs: 10,
      teams: [
        { id: 'a', name: 'A', short: 'A' },
        { id: 'b', name: 'B', short: 'B' },
        { id: 'c', name: 'C', short: 'C' },
      ],
      fixtures: [
        { id: 'f1', round: 1, home: 'a', away: 'b', matchId: 'm1' },
        { id: 'f2', round: 1, home: 'a', away: 'c', matchId: 'm1' },
      ],
    };
    const collapsed = {
      id: 'cup2', name: 'Collapsed', overs: 10,
      teams: [
        { id: 'a', name: 'A', short: 'A' },
        { id: 'a', name: 'A copy', short: 'A' },
      ],
      fixtures: [],
    };
    disk.set('cwm:tournaments', JSON.stringify([cup, collapsed]));
    const tournaments = await import('../src/store/tournaments');
    await tournaments.loadTournaments();
    expect(tournaments.allTournaments().map((t) => t.id)).toEqual(['cup1']);
    expect(tournaments.allTournaments()[0]?.fixtures.map((f) => f.matchId)).toEqual(['m1', undefined]);
    await tournaments.linkFixture('cup1', 'f2', 'm1');
    expect(tournaments.allTournaments()[0]?.fixtures[1]?.matchId).toBeUndefined();
  });

  it('player links honour the reload cap and whitespace-normalised identity', async () => {
    const links = Array.from({ length: 1000 }, (_, i) => ({
      name: `Player ${String(i)}`, fromTeam: 'A', toTeam: 'B', at: i,
    }));
    disk.set('cwm:player-links', JSON.stringify(links));
    const playerLinks = await import('../src/team/playerLinks');
    await playerLinks.loadPlayerLinks();
    await playerLinks.recordPlayerMove('New Player', 'A', 'B');
    expect(playerLinks.allPlayerLinks()).toHaveLength(1000);
    expect(playerLinks.allPlayerLinks().some((l) => l.name === 'New Player')).toBe(true);

    disk.clear();
    disk.set('cwm:player-links', JSON.stringify([{ name: 'Ali  Khan', fromTeam: 'Royal  XI', toTeam: 'B', at: 1 }]));
    vi.resetModules();
    const again = await import('../src/team/playerLinks');
    await again.loadPlayerLinks();
    await again.recordPlayerMove('Ali Khan', 'Royal XI', 'B');
    expect(again.allPlayerLinks()).toHaveLength(1);
  });

  it('viewer prefs loaded from disk are normalised so unfollow works', async () => {
    disk.set('cwm:viewer', JSON.stringify({
      followCode: ' abc234 ',
      myName: 'Ali',
      followTournaments: [' cup123 ', 'CUP123', '', '   '],
      liveAlerts: true,
    }));
    const role = await import('../src/store/role');
    await role.loadViewerPrefs();
    expect(role.currentViewerPrefs().followCode).toBe('ABC234');
    expect(role.currentViewerPrefs().followTournaments).toEqual(['CUP123']);
    await role.setFollowTournament('cup123', false);
    expect(role.currentViewerPrefs().followTournaments).toEqual([]);
  });

  it('recent joins keep the newest rows when the saved list is out of order', async () => {
    const now = Date.now();
    const rows = Array.from({ length: 6 }, (_, i) => ({
      code: `ABC23${'ABCDEFGHJK'[i] ?? 'A'}-ABCDEFGHJK`,
      title: `Match ${String(i)}`,
      at: now - (6 - i) * 1000,
    }));
    disk.set('cwm:recentJoins', JSON.stringify(rows));
    const recent = await import('../src/team/recent');
    const loaded = await recent.loadRecentJoins();
    expect(loaded.map((r) => r.title)).toEqual(['Match 5', 'Match 4', 'Match 3', 'Match 2', 'Match 1']);
  });

  it('team identity ignores repeated spaces and a long captain still matches', async () => {
    const teams = await import('../src/team/teams');
    const longName = `${'A'.repeat(119)} B`;
    const team = await teams.createTeam({
      name: 'Royal  XI',
      players: [longName, 'Two'],
      captain: longName,
    });
    expect(team.captain).toBe(team.players[0]);
    await expect(teams.createTeam({ name: 'Royal XI' })).rejects.toThrow(/already exists/);
    expect(teams.cleanPlayers(['Ali  Khan', 'Ali Khan'])).toEqual(['Ali Khan']);
  });

  it('voice load merge honours line/name caps and persists a replaced clip', async () => {
    const names: Record<string, string> = {};
    for (let i = 0; i < 500; i++) names[`player ${String(i)}`] = 'file:///old.m4a';
    disk.set('voice-clips-v1', JSON.stringify({
      lines: { six: Array.from({ length: 200 }, (_, i) => `file:///line-${String(i)}.m4a`) },
      names,
    }));
    const clips = await import('../src/store/voiceClips');
    // Memory-only changes made while the first load is failing; the
    // recovery load then merges them over a full disk store.
    flags.failGet = true;
    await clips.restoreFrom(JSON.stringify({
      kind: 'cricket-voice-clips', v: 1,
      lines: { six: ['data:audio/mp4;base64,BBBB'] },
      names: { 'Brand New': 'data:audio/mp4;base64,CCCC' },
    }));
    flags.failGet = false;
    clips.clipsNow();
    await new Promise((r) => setTimeout(r, 20));
    expect(Object.keys(clips.clipsNow().names).length).toBeLessThanOrEqual(500);
    expect(clips.clipsNow().lines.six?.length).toBeLessThanOrEqual(200);
  });

  it('broadcast ads load filters before capping and active ad must exist', async () => {
    const invalid = Array.from({ length: 200 }, (_, i) => ({
      id: `bad-${String(i)}`, name: 'Bad', kind: 'image', uri: 'https://evil.example/x.png',
    }));
    disk.set('cwm:broadcast-ads', JSON.stringify({
      ads: [...invalid, { id: 'good', name: 'Good', kind: 'image', uri: 'file:///doc/good.png' }],
    }));
    const ads = await import('../src/store/broadcastAds');
    await ads.loadBroadcastAds();
    expect(ads.getBroadcastAds().ads.map((a) => a.id)).toEqual(['good']);
    ads.setActiveBroadcastAd('missing');
    expect(ads.getBroadcastAds().activeAdId).toBeNull();
    ads.setActiveBroadcastAd('good');
    expect(ads.getBroadcastAds().activeAdId).toBe('good');
  });

  it('watch-link upgrade, snapshot stamps, poll order and cross-team ids are validated', async () => {
    const { cleanWatchLinks, isSnapshot } = await import('../src/live/sync');
    expect(cleanWatchLinks(['http://www.youtube.com:80/watch?v=abc', ''])[0]).toContain('https://www.youtube.com/watch');
    const base = {
      v: 1, setup: setup(), events: [], designId: 'broadcast',
      teamColours: ['#111111', '#222222'], updatedAt: Date.now(),
    };
    expect(isSnapshot({ ...base, updatedAt: 0 })).toBe(false);
    expect(isSnapshot({ ...base, lastScoringAt: -1 })).toBe(false);
    const dupSetup = setup();
    dupSetup.teams[1].players[0] = { id: 'p1', name: 'Other Ali' };
    expect(isSnapshot({ ...base, setup: dupSetup })).toBe(false);
    const poll = {
      id: 'poll-1', question: 'Kaun?', options: ['A', 'B'], counts: [0, 0],
      status: 'closed', startedAt: Date.now(), endedAt: Date.now() - 1000, updatedAt: Date.now(),
    };
    expect(isSnapshot({ ...base, poll })).toBe(false);
  });

  it('team keys ignore code/secret case, LAN ips reject leading zeros, secrets are unbiased', async () => {
    const { keysFor } = await import('../src/team/link');
    expect(keysFor('abc234', 'abcdefghjk').mac).toEqual(keysFor('ABC234', 'ABCDEFGHJK').mac);
    const { isLanIp } = await import('../src/live/cameraAngles');
    expect(isLanIp('192.168.001.1')).toBe(false);
    expect(isLanIp('192.168.1.1')).toBe(true);
    const { newSecret } = await import('../src/team/protocol');
    const chunks = [new Uint8Array([255, 248, 0, 1, 2, 3, 4, 5, 6, 7]), new Uint8Array([8, 9])];
    expect(newSecret(() => chunks.shift() as Uint8Array)).toHaveLength(10);
  });

  it('a stale auto-speed suggestion never becomes measured', async () => {
    const auto = await import('../src/live/autoSpeed');
    auto.suggestAutoSpeed(120, 'high', Date.now() - 61_000);
    expect(auto.getAutoSpeedState().status).toBe('idle');
  });

  it('createMatch never overwrites an existing match id', async () => {
    const matches = await import('../src/store/matches');
    const first = await matches.createMatch(setup() as never, look);
    await matches.record(first.setup.id, { type: 'openers', striker: 'p1', nonStriker: 'p2', bowler: 'p3' });
    const second = await matches.createMatch(setup() as never, look);
    expect(second.setup.id).not.toBe(first.setup.id);
    expect(matches.getMatch(first.setup.id)?.events).toHaveLength(1);
  });

  it('recording notes validate stamps, cap the list and only close the open piece', async () => {
    const matches = await import('../src/store/matches');
    const m = await matches.createMatch(setup() as never, look);
    await matches.noteRecording(m.setup.id, 'file:///a.mp4', 1000, 'started');
    await matches.noteRecording(m.setup.id, 'file:///a.mp4', 2000, 'stopped');
    await matches.noteRecording(m.setup.id, 'file:///a.mp4', 3000, 'started');
    await matches.noteRecording(m.setup.id, 'file:///a.mp4', 2500, 'stopped');
    const recordings = matches.getMatch(m.setup.id)?.recordings ?? [];
    expect(recordings[0]?.end).toBe(2000);
    expect(recordings[1]?.end).toBeGreaterThanOrEqual(recordings[1]?.start ?? 0);
    await matches.noteRecording(m.setup.id, 'x'.repeat(5000), Number.NaN, 'started');
    expect(matches.getMatch(m.setup.id)?.recordings).toHaveLength(2);
  });

  it('team secret, squad and cross-team player ids are validated in the store', async () => {
    const matches = await import('../src/store/matches');
    const m = await matches.createMatch(setup() as never, look);
    await matches.setTeam(m.setup.id, { secret: 'short', ownerRole: 'score' });
    expect(matches.getMatch(m.setup.id)?.team).toBeUndefined();
    await matches.setTeam(m.setup.id, { secret: 'abcdefghjk', ownerRole: 'score' });
    expect(matches.getMatch(m.setup.id)?.team?.secret).toBe('ABCDEFGHJK');
    await matches.setSquad(m.setup.id, 0, ['p1', 'p1', 'p2']);
    expect(matches.getMatch(m.setup.id)?.squads?.[0]).toEqual(['p1', 'p2']);
    const problem = await matches.updatePlayers(m.setup.id, 1, [
      { id: 'p3', name: 'Zain' },
      { id: 'p1', name: 'Copy' },
    ]);
    expect(problem).toBeTruthy();
  });

  it('storage totals dedupe shared files and joined names cannot traverse', async () => {
    const storage = await import('../src/engine/storage');
    const carrier = (id: string) => ({
      setup: { id, title: id }, events: [],
      recordings: [{ path: 'file:///same.mp4', start: 1, end: 2 }],
    });
    expect(storage.totalVideoBytes([carrier('a'), carrier('b')], new Map([['file:///same.mp4', 100]]))).toBe(100);
    expect(storage.joinedVideoName('m', '../../evil')).not.toContain('/');
    expect(storage.joinedVideoName('m', '2-9000-abc')).toBe('cwm-full-m-2-9000-abc.mp4');
  });

  it('stream-key ingest accepts an upper-case RTMP scheme', async () => {
    const { ingestUrls } = await import('../src/store/streamKeys');
    expect(ingestUrls({ youtube: 'RTMPS://example.com/live/key', facebook: '' })[0]).toBe('RTMPS://example.com/live/key');
  });

  it('ticker other side is found when a short name contains a space', async () => {
    const { tournamentTickerScores } = await import('../src/live/tickerScores');
    const tournament = {
      id: 't1', name: 'Cup', overs: 10,
      teams: [
        { id: 'a', name: 'Royal XI', short: 'R XI' },
        { id: 'b', name: 'Karachi Kings', short: 'KK' },
      ],
      fixtures: [{ id: 'f1', round: 1, home: 'a', away: 'b' }],
    };
    const card = {
      v: 1 as const, code: 'ABC234', title: 'x', overs: 10,
      teams: [
        { name: 'Royal XI', short: 'R XI', colour: '#111111' },
        { name: 'Karachi Kings', short: 'KK', colour: '#222222' },
      ] as never,
      score: 'R XI 124/3 (14.2)', updatedAt: Date.now(),
    };
    expect(tournamentTickerScores([card], tournament as never, 'ZZZ999')).toEqual(['R XI 124/3 (14.2) v KK']);
  });

  it('scheduled time text rejects impossible times', async () => {
    const { scheduledTimeText } = await import('../src/live/preStart');
    expect(scheduledTimeText('17:30')).toBe('5:30 PM');
    expect(scheduledTimeText('24:00')).toBe('24:00');
    expect(scheduledTimeText('5:60')).toBe('5:60');
  });
});
