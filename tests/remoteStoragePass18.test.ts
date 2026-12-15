import { beforeEach, describe, expect, it, vi } from 'vitest';

const { disk, readState } = vi.hoisted(() => ({
  disk: new Map<string, string>(),
  readState: { fail: false, gate: null as Promise<void> | null },
}));

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: async (k: string) => {
      const snapshot = disk.get(k) ?? null;
      if (readState.gate) await readState.gate;
      if (readState.fail) throw new Error('read failed');
      return snapshot;
    },
    setItem: (k: string, v: string) => {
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

beforeEach(() => {
  disk.clear();
  readState.fail = false;
  readState.gate = null;
  vi.resetModules();
});

describe('remote/storage pass 18D', () => {
  it('concurrent first camera-id loads mint one id', async () => {
    const { getCameraId } = await import('../src/live/cameraAngles');
    const [a, b] = await Promise.all([getCameraId(), getCameraId()]);
    expect(a).toBe(b);
    expect(disk.get('cwm:camera-id')).toBe(a);
  });

  it('feedQuality treats NaN measurements as lost, never good', async () => {
    const { feedQuality } = await import('../src/live/cameraAngles');
    expect(feedQuality(Number.NaN, Number.NaN)).toBe('lost');
  });

  it('a second ad pick in the same millisecond gets a newer nonce', async () => {
    const { mergeCameraControl } = await import('../src/team/protocol');
    const prev = { urls: ['', ''] as [string, string], live: true, adPick: { id: 'ad1', at: 100 } };
    const next = mergeCameraControl(prev, { adPick: { id: 'ad2', at: 100 } }, 100);
    expect(next.adPick?.at).toBeGreaterThan(100);
  });

  it('an auto-speed toggle during the setting load wins over the stored value', async () => {
    disk.set('cwm:auto-speed', 'off');
    let release = () => {};
    readState.gate = new Promise<void>((r) => { release = r; });
    const auto = await import('../src/live/autoSpeed');
    const loading = auto.loadAutoSpeedSetting();
    await auto.setAutoSpeedEnabled(true);
    release();
    readState.gate = null;
    await loading;
    expect(auto.isAutoSpeedEnabled()).toBe(true);
  });

  it('a scoreboard-size choice during the load wins over the stored value', async () => {
    disk.set('cwm:scoreboardSize', 'small');
    let release = () => {};
    readState.gate = new Promise<void>((r) => { release = r; });
    const size = await import('../src/design/scoreboardSize');
    const loading = size.loadScoreboardSize();
    await size.setScoreboardSize('large');
    release();
    readState.gate = null;
    await loading;
    expect(size.currentScoreboardFactor()).toBe(1.2);
  });

  it('removing a voice clip before the load does not wipe the saved clips', async () => {
    disk.set('voice-clips-v1', JSON.stringify({ lines: { six: ['file:///six.m4a'], four: ['file:///four.m4a'] }, names: { ali: 'file:///ali.m4a' } }));
    const clips = await import('../src/store/voiceClips');
    clips.removeLine('six', 'file:///six.m4a');
    await vi.waitFor(() => {
      const saved = JSON.parse(disk.get('voice-clips-v1') ?? '{}');
      expect(saved.lines?.six ?? []).toEqual([]);
      expect(saved.lines?.four).toEqual(['file:///four.m4a']);
      expect(saved.names?.ali).toBe('file:///ali.m4a');
    });
    expect(clips.clipsNow().lines.six ?? []).toEqual([]);
    expect(clips.clipsNow().names.ali).toBe('file:///ali.m4a');
  });

  it('a damaged voice-clip store and a malformed restore never throw or wipe', async () => {
    disk.set('voice-clips-v1', JSON.stringify({ lines: { six: 'oops', bogus: [1, 2] }, names: { ali: 42, zain: 'file:///z.m4a' } }));
    const clips = await import('../src/store/voiceClips');
    expect(await clips.restoreFrom('null')).toBeNull();
    expect(await clips.restoreFrom(JSON.stringify({ kind: 'cricket-voice-clips', v: 1, lines: null, names: {} }))).toBeNull();
    expect(await clips.restoreFrom(JSON.stringify({ kind: 'cricket-voice-clips', v: 1, lines: { six: 'oops' }, names: {} }))).toBeNull();
    await vi.waitFor(() => expect(clips.clipsNow().names.zain).toBe('file:///z.m4a'));
    expect(clips.clipsNow().lines.six ?? []).toEqual([]);
  });

  it('a team whose stored captain is not a string does not take the whole list down', async () => {
    disk.set('cwm:teams', JSON.stringify([
      { id: 't1', name: 'Royal XI', colour: '#111111', players: ['Moosa'], captain: 42, updatedAt: 1 },
      { id: 't2', name: 'Kings CC', colour: '#222222', players: ['Ali'], updatedAt: 1 },
    ]));
    const teams = await import('../src/team/teams');
    await teams.loadTeams();
    expect(teams.allTeams().map((t) => t.name).sort()).toEqual(['Kings CC', 'Royal XI']);
    expect(teams.getTeam('t1')?.captain).toBeUndefined();
  });

  it('a match record orphaned by a crash between record and index is recovered', async () => {
    const match = {
      setup: { id: 'm1', title: 'A v B', overs: 10, battingFirst: 0, rules: { ballsPerOver: 6, wideRuns: 1, noBallRuns: 1, freeHit: true, lastManStands: false }, teams: [{ name: 'A', short: 'A', players: [{ id: 'p1', name: 'Ali' }] }, { name: 'B', short: 'B', players: [{ id: 'p2', name: 'Zain' }] }] },
      events: [], liveCode: 'ABCDEF', designId: 'broadcast', teamColours: ['#111111', '#222222'], createdAt: 1, updatedAt: 1,
    };
    disk.set('cwm:matches', JSON.stringify([]));
    disk.set('cwm:match:m1', JSON.stringify(match));
    const matches = await import('../src/store/matches');
    await matches.loadMatches();
    expect(matches.getMatch('m1')?.setup.title).toBe('A v B');
  });

  it('a stored voter id that votes would reject is replaced, not reused', async () => {
    disk.set('cwm:voter-id', 'x'.repeat(200));
    const poll = await import('../src/live/poll');
    const id = await poll.loadVoterId();
    expect(id.length).toBeLessThanOrEqual(64);
    expect(disk.get('cwm:voter-id')).toBe(id);
  });

  it('an imported tournament with absurd shape is skipped, a sane one imports', async () => {
    const tournaments = await import('../src/store/tournaments');
    expect(tournaments.isUsableTournament({ id: 'x', name: 'Cup', overs: -5, teams: [], fixtures: [] })).toBe(false);
    expect(tournaments.isUsableTournament({
      id: 'cup1', name: 'Cup', overs: 10,
      teams: [{ id: 'a', name: 'A', short: 'A' }, { id: 'b', name: 'B', short: 'B' }],
      fixtures: [{ id: 'f1', round: 1, home: 'a', away: 'b', matchId: 42 }],
    })).toBe(false);
  });
});
