import { beforeEach, describe, expect, it, vi } from 'vitest';

const { disk, flags } = vi.hoisted(() => ({ disk: new Map<string, string>(), flags: { failGet: false } }));

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: (k: string) => flags.failGet ? Promise.reject(new Error('read failed')) : Promise.resolve(disk.get(k) ?? null),
    setItem: (k: string, v: string) => { disk.set(k, v); return Promise.resolve(); },
    getAllKeys: () => Promise.resolve([...disk.keys()]),
    multiGet: (keys: string[]) => Promise.resolve(keys.map((k) => [k, disk.get(k) ?? null])),
    removeItem: (k: string) => { disk.delete(k); return Promise.resolve(); },
  },
}));
vi.mock('react-native', () => ({ Platform: { OS: 'web' } }));
vi.mock('expo-crypto', () => ({ getRandomBytes: (n: number) => new Uint8Array(n) }));
vi.mock('expo-secure-store', () => ({ getItemAsync: () => Promise.resolve(null), setItemAsync: () => Promise.resolve() }));
vi.mock('expo-file-system', () => ({
  Directory: class { uri = 'file:///doc/broadcast-ads'; create(): void {} },
  File: class {
    uri = '';
    constructor(...args: unknown[]) { this.uri = typeof args[0] === 'string' ? args[0] : `file:///doc/broadcast-ads/${String(args[1])}`; }
    copy(): void {}
    delete(): void {}
  },
  Paths: { document: {} },
}));

beforeEach(() => { disk.clear(); flags.failGet = false; vi.resetModules(); vi.useRealTimers(); });

const rules = { ballsPerOver: 6, wideRuns: 1, noBallRuns: 1, freeHit: true, lastManStands: false };
const setup = (id = 'm1') => ({
  id, title: 'A v B', overs: 10, battingFirst: 0 as const, rules,
  teams: [
    { name: 'A', short: 'A', players: [{ id: 'p1', name: 'Ali' }, { id: 'p2', name: 'Two' }] },
    { name: 'B', short: 'B', players: [{ id: 'p3', name: 'Zain' }] },
  ],
});
const stored = (id: string, liveCode = 'ABC234') => ({
  setup: setup(id), events: [], liveCode, designId: 'broadcast',
  teamColours: ['#111111', '#222222'], createdAt: 1000, updatedAt: 2000,
});

describe('remote/storage pass 24D', () => {
  it('local camera demotion keeps the former streamer, not the old second', async () => {
    const { assignCamera } = await import('../src/team/cameraRoles');
    const existing = [
      { id: 'second', role: 'second' as const, ip: '192.168.1.3', port: 1, seenAt: 1 },
      { id: 'main', role: 'main' as const, ip: '192.168.1.2', port: 1, seenAt: 1 },
    ];
    const list = assignCamera(existing, { id: 'local', ip: '192.168.1.1', port: 1, seenAt: 2, local: true }, 'score', 2);
    expect(list?.map((c) => `${c.id}:${c.role}`)).toEqual(['local:main', 'main:second']);
  });

  it('held cam orders evict the oldest, not a just-updated one', async () => {
    const { CamOrderGate } = await import('../src/team/protocol');
    const gate = new CamOrderGate();
    const order = (forCamera: string, at: number) => ({ urls: ['', ''] as [string, string], live: false, at, forCamera });
    for (let i = 1; i <= 4; i++) gate.accept(order(`cam${String(i)}`, i));
    gate.accept(order('cam1', 10));
    gate.accept(order('cam5', 11));
    expect(gate.setCameraId('cam1')?.at).toBe(10);
  });

  it('match records load under their storage key with distinct live codes', async () => {
    disk.set('cwm:matches', JSON.stringify(['a', 'b']));
    disk.set('cwm:match:a', JSON.stringify(stored('x')));
    disk.set('cwm:match:b', JSON.stringify(stored('x')));
    const matches = await import('../src/store/matches');
    await matches.loadMatches();
    const all = matches.allMatches();
    expect(all.map((m) => m.setup.id).sort()).toEqual(['a', 'b']);
    expect(new Set(all.map((m) => m.liveCode)).size).toBe(2);
    expect(JSON.parse(disk.get('cwm:match:a') ?? '{}').setup.id).toBe('a');
    expect(JSON.parse(disk.get('cwm:match:b') ?? '{}').setup.id).toBe('b');
  });

  it('imported matches never share a live code and extras are stripped', async () => {
    const matches = await import('../src/store/matches');
    const dirty = {
      ...stored('m2'), updatedAt: 0, secretExtra: 'nope',
      setup: { ...setup('m2'), extra: 'x'.repeat(1000), teams: [
        { ...setup('m2').teams[0], extra: 1, players: [{ id: 'p1', name: 'Ali', extra: 2 }, { id: 'p2', name: 'Two' }] },
        setup('m2').teams[1],
      ] },
      recordings: [
        { path: 'file:///ok.mp4', start: 1000, end: 2000 },
        { path: 'file:///bad.mp4', start: -5, end: 2000 },
        { path: 'file:///bad2.mp4', start: 3000, end: 2000 },
      ],
      squads: [['p1', 'ghost'], ['p3']],
    };
    await matches.importStoredMatches([stored('m1') as never, dirty as never]);
    const all = matches.allMatches();
    expect(new Set(all.map((m) => m.liveCode)).size).toBe(2);
    const m2 = matches.getMatch('m2') as unknown as Record<string, unknown>;
    expect(m2.secretExtra).toBeUndefined();
    expect((m2.setup as Record<string, unknown>).extra).toBeUndefined();
    expect(matches.getMatch('m2')?.recordings?.map((r) => r.path)).toEqual(['file:///ok.mp4']);
    expect(matches.getMatch('m2')?.squads).toEqual([['p1'], ['p3']]);
    expect(matches.getMatch('m2')?.updatedAt).toBeGreaterThan(0);
  });

  it('ad pick and sponsor bug chosen before ads load land after it', async () => {
    disk.set('cwm:broadcast-ads', JSON.stringify({
      ads: [{ id: 'good', name: 'Good', kind: 'image', uri: 'file:///doc/good.png' }],
    }));
    const ads = await import('../src/store/broadcastAds');
    ads.setActiveBroadcastAd('good');
    ads.setSponsorBug({ adId: 'good', corner: 'tl' });
    await ads.loadBroadcastAds();
    expect(ads.getBroadcastAds().activeAdId).toBe('good');
    expect(ads.getBroadcastAds().sponsorBugAdId).toBe('good');
    expect(ads.getBroadcastAds().sponsorBugCorner).toBe('tl');
  });

  it('tournament follows made during a failing read merge over the saved list', async () => {
    disk.set('cwm:viewer', JSON.stringify({ followTournaments: ['AAA111', 'BBB222'] }));
    const role = await import('../src/store/role');
    flags.failGet = true;
    await role.setFollowTournament('CCC333', true);
    await role.setFollowTournament('AAA111', false);
    flags.failGet = false;
    await role.loadViewerPrefs();
    expect(role.currentViewerPrefs().followTournaments.sort()).toEqual(['BBB222', 'CCC333']);
  });

  it('player links filter before the cap and keep long team names whole', async () => {
    const invalid = Array.from({ length: 1000 }, () => ({ name: '', fromTeam: 'A', toTeam: 'B', at: 1 }));
    disk.set('cwm:player-links', JSON.stringify([...invalid, { name: 'Ali', fromTeam: 'A', toTeam: 'B', at: 2 }]));
    const links = await import('../src/team/playerLinks');
    await links.loadPlayerLinks();
    expect(links.allPlayerLinks()).toHaveLength(1);
    const longTeam = 'R'.repeat(150);
    await links.recordPlayerMove('Zain', longTeam, 'B');
    expect(links.allPlayerLinks().find((l) => l.name === 'Zain')?.fromTeam).toBe(longTeam);
  });

  it('voice names ignore repeated spaces and backup skips a missing file', async () => {
    disk.set('voice-clips-v1', JSON.stringify({
      lines: {}, names: { 'Ali  Khan': 'data:audio/mp4;base64,AAAA', Gone: 'file:///missing.m4a' },
    }));
    const clips = await import('../src/store/voiceClips');
    expect(clips.nameKey('Ali  Khan')).toBe(clips.nameKey('Ali Khan'));
    clips.clipsNow();
    await new Promise((r) => setTimeout(r, 20));
    expect(Object.keys(clips.clipsNow().names)).toContain('ali khan');
    const backup = JSON.parse(await clips.backupText()) as { names: Record<string, string> };
    expect(backup.names['ali khan']).toContain('data:audio');
    expect(backup.names.gone).toBeUndefined();
  });

  it('team page fixtures match team names ignoring repeated spaces', async () => {
    const { teamPageData } = await import('../src/live/teamPage');
    const team = { id: 't1', name: 'Royal XI', colour: '#111111', players: [], updatedAt: 1 };
    const tournament = {
      id: 'cup', name: 'Cup', overs: 10,
      teams: [{ id: 'a', name: 'Royal  XI', short: 'R' }, { id: 'b', name: 'Bravo', short: 'B' }],
      fixtures: [{ id: 'f1', round: 1, home: 'a', away: 'b' }],
    };
    expect(teamPageData(team as never, [], [tournament as never]).fixtures).toEqual(['v Bravo · Cup']);
  });

  it('joined video names survive a lone-surrogate match id', async () => {
    const storage = await import('../src/engine/storage');
    const id = 'a\ud800b';
    const name = storage.joinedVideoName(id, '1-2-x');
    expect(name).not.toContain('/');
    expect(storage.isJoinedVideoFor(name, id)).toBe(true);
  });

  it('one match cannot be linked into two tournaments', async () => {
    const cup = (id: string) => ({
      id, name: id, overs: 10,
      teams: [{ id: 'a', name: 'A', short: 'A' }, { id: 'b', name: 'B', short: 'B' }],
      fixtures: [{ id: 'f1', round: 1, home: 'a', away: 'b', matchId: 'm1' }],
    });
    disk.set('cwm:tournaments', JSON.stringify([cup('cup1'), cup('cup2')]));
    const tournaments = await import('../src/store/tournaments');
    await tournaments.loadTournaments();
    expect(tournaments.allTournaments().map((t) => t.fixtures[0]?.matchId)).toEqual(['m1', undefined]);
  });

  it('remembered poll votes do not accumulate without bound', async () => {
    const poll = await import('../src/live/poll');
    for (let i = 0; i < 60; i++) await poll.saveMyVote('ABC234', `poll-${String(i)}`, 1);
    expect([...disk.keys()].filter((k) => k.startsWith('cwm:pollvote:')).length).toBeLessThanOrEqual(50);
    expect(await poll.loadMyVote('ABC234', 'poll-59')).toBe(1);
  });
});
