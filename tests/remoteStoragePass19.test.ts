import { beforeEach, describe, expect, it, vi } from 'vitest';

const { disk } = vi.hoisted(() => ({ disk: new Map<string, string>() }));

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: (k: string) => Promise.resolve(disk.get(k) ?? null),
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
  vi.resetModules();
});

const setup = {
  id: 'm1',
  title: 'A v B',
  overs: 10,
  battingFirst: 0 as const,
  rules: { ballsPerOver: 6, wideRuns: 1, noBallRuns: 1, freeHit: true, lastManStands: false },
  teams: [
    { name: 'A', short: 'A', players: [{ id: 'p1', name: 'Ali' }] },
    { name: 'B', short: 'B', players: [{ id: 'p2', name: 'Zain' }] },
  ],
};

describe('remote/storage pass 19D', () => {
  it('a snapshot carrying a Super Over event is accepted', async () => {
    const { isSnapshot } = await import('../src/live/sync');
    const snap = {
      v: 1,
      setup,
      events: [{ type: 'super-over' }],
      designId: 'broadcast',
      teamColours: ['#111111', '#222222'],
      updatedAt: Date.now(),
    };
    expect(isSnapshot(snap)).toBe(true);
    // Rain-revision fields are shape-checked too.
    expect(isSnapshot({ ...snap, setup: { ...setup, targetOverride: 'x' } })).toBe(false);
    expect(isSnapshot({ ...snap, setup: { ...setup, targetOverride: 121, dls: { innings1Overs: 10, team2Resource: 80 } } })).toBe(true);
    expect(isSnapshot({ ...snap, setup: { ...setup, dls: { innings1Overs: 'x', team2Resource: 80 } } })).toBe(false);
  });

  it('a malformed remote ball is refused, a clean one is stored stripped', async () => {
    const { applyCommand } = await import('../src/team/apply');
    const recorded: unknown[] = [];
    const deps = {
      count: () => 0,
      record: async (ev: unknown) => {
        recorded.push(ev);
        return null;
      },
      undo: async () => null,
      camera: () => undefined,
      suggestSpeed: () => undefined,
      announceCamera: () => undefined,
      reportAngle: () => undefined,
    };
    const cmd = (ev: unknown) => ({ v: 1, n: 'n1', at: Date.now(), mac: 'x', op: 'ball', base: 0, ev }) as never;
    expect((await applyCommand(cmd({ type: 'ball', runs: 1, speedKmh: 999 }), deps)).ok).toBe(false);
    expect((await applyCommand(cmd({ type: 'ball', runs: 1, extra: 'bogus' }), deps)).ok).toBe(false);
    expect((await applyCommand(cmd({ type: 'hacked', runs: 99 }), deps)).ok).toBe(false);
    expect(recorded).toHaveLength(0);
    expect((await applyCommand(cmd({ type: 'ball', runs: 4, boundary: true, junk: 'x'.repeat(1000) }), deps)).ok).toBe(true);
    expect(recorded[0]).toEqual({ type: 'ball', runs: 4, boundary: true });
  });

  it('a stored match with malformed optional fields loads with them dropped, score intact', async () => {
    const match = {
      setup: { ...setup, targetOverride: 'x', dls: { innings1Overs: 'x', team2Resource: 80 } },
      events: [{ type: 'super-over' }],
      liveCode: 'ABCDEF',
      designId: 'broadcast',
      teamColours: ['#111111', '#222222'],
      createdAt: 1,
      updatedAt: 1,
      recordings: 'x',
      squads: [null],
      venue: 42,
      watch: 'https://youtu.be/x',
      liveSession: { yt: { id: 42 } },
      team: { secret: 42, ownerRole: 'both' },
      times: 'x',
    };
    disk.set('cwm:match:m1', JSON.stringify(match));
    const matches = await import('../src/store/matches');
    await matches.loadMatches();
    const loaded = matches.getMatch('m1');
    expect(loaded?.events).toEqual([{ type: 'super-over' }]);
    expect(loaded?.recordings).toBeUndefined();
    expect(loaded?.squads).toBeUndefined();
    expect(loaded?.venue).toBeUndefined();
    expect(loaded?.watch).toBeUndefined();
    expect(loaded?.liveSession).toBeUndefined();
    expect(loaded?.team).toBeUndefined();
    expect(loaded?.setup.targetOverride).toBeUndefined();
    expect(loaded?.setup.dls).toBeUndefined();
    // A match whose events are malformed is not usable at all.
    expect(matches.isUsable({ ...match, events: [{ type: 'ball', runs: 1, speedKmh: 999 }] })).toBe(false);
  });

  it('damaged JSON in small stores recovers instead of blocking saves forever', async () => {
    disk.set('cwm:player-links', '{broken');
    const links = await import('../src/team/playerLinks');
    await links.recordPlayerMove('Zain', 'C', 'D');
    expect(JSON.parse(disk.get('cwm:player-links') ?? '[]')).toHaveLength(1);

    disk.set('cwm:grounds', '{broken');
    const grounds = await import('../src/store/grounds');
    await grounds.rememberGround('New Ground');
    expect(JSON.parse(disk.get('cwm:grounds') ?? '[]')).toEqual(['New Ground']);

    disk.set('cwm:recentJoins', '{broken');
    const recent = await import('../src/team/recent');
    await recent.rememberJoin('AAAAAA-ABCDEFGHJK', 'Good');
    expect(JSON.parse(disk.get('cwm:recentJoins') ?? '[]')).toHaveLength(1);

    disk.set('cwm:viewer', '{broken');
    const role = await import('../src/store/role');
    await role.setFollowTeam('NEW456', true);
    await role.loadViewerPrefs();
    expect(JSON.parse(disk.get('cwm:viewer') ?? '{}').followCode).toBe('NEW456');

    disk.set('voice-clips-v1', '{broken');
    const clips = await import('../src/store/voiceClips');
    clips.removeLine('six', 'file:///six.m4a');
    await vi.waitFor(() => expect(() => JSON.parse(disk.get('voice-clips-v1') ?? '')).not.toThrow());
  });

  it('a voice backup with an oversize clip is refused', async () => {
    const clips = await import('../src/store/voiceClips');
    const big = `data:audio/mp4;base64,${'A'.repeat(12_000_001)}`;
    expect(await clips.restoreFrom(JSON.stringify({ kind: 'cricket-voice-clips', v: 1, lines: { six: [big] }, names: {} }))).toBeNull();
  });

  it('team/player names are capped the same on write as on load', async () => {
    const teams = await import('../src/team/teams');
    await teams.loadTeams();
    const team = await teams.createTeam({ name: 'R'.repeat(300), players: ['P'.repeat(300), `${'P'.repeat(120)}x`] });
    expect(team.name).toHaveLength(200);
    expect(team.players).toEqual(['P'.repeat(120)]);
  });

  it('a camera catalog with duplicate or empty ad ids heals at lock, is refused on the wire', async () => {
    // Pass 29 disposition: the SENDER heals (lockCameraAds dedupes/drops
    // before locking, so one duplicated ad no longer kills the whole
    // catalog incl. switches); the RECEIVER stays strict — a wire
    // catalog that still carries duplicates never came from lockCameraAds.
    const { lockCameraAds, openCameraAds, teamKeys } = await import('../src/team/protocol');
    const keys = teamKeys('K7M3PX', 'ABCDEFGHJK');
    const nonce = new Uint8Array(24);
    const dup = lockCameraAds(keys, { ads: [{ id: 'a', name: 'A', kind: 'image' }, { id: 'a', name: 'B', kind: 'image' }], active: null }, nonce);
    expect(openCameraAds(keys, dup)).toEqual({ ads: [{ id: 'a', name: 'A', kind: 'image' }], active: null });
    const empty = lockCameraAds(keys, { ads: [{ id: '', name: 'A', kind: 'image' }], active: null }, nonce);
    expect(openCameraAds(keys, empty)).toEqual({ ads: [], active: null });
  });
});
