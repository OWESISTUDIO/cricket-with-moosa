import { beforeEach, describe, expect, it, vi } from 'vitest';

const { disk } = vi.hoisted(() => ({ disk: new Map<string, string>() }));

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: (k: string) => Promise.resolve(disk.get(k) ?? null),
    setItem: (k: string, v: string) => { disk.set(k, v); return Promise.resolve(); },
    getAllKeys: () => Promise.resolve([...disk.keys()]),
    multiGet: (keys: string[]) => Promise.resolve(keys.map((k) => [k, disk.get(k) ?? null])),
    removeItem: (k: string) => { disk.delete(k); return Promise.resolve(); },
  },
}));
vi.mock('react-native', () => ({ Platform: { OS: 'web' } }));
vi.mock('expo-crypto', () => ({ getRandomBytes: (n: number) => new Uint8Array(n).fill(7) }));
vi.mock('expo-application', () => ({ getAndroidId: () => '' }));
vi.mock('expo-secure-store', () => ({
  getItemAsync: () => Promise.resolve(null),
  setItemAsync: () => Promise.resolve(),
}));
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
vi.mock('expo-image-picker', () => ({
  requestMediaLibraryPermissionsAsync: () => Promise.resolve({ granted: true }),
  launchImageLibraryAsync: () => Promise.resolve({ canceled: true, assets: [] }),
}));
vi.mock('../src/team/logoBgClean', () => ({
  cleanLogoBackground: () => Promise.resolve(''),
  cleanedNameFor: () => 'logo-x-clean.png',
}));

beforeEach(() => {
  disk.clear();
  vi.resetModules();
  vi.unstubAllGlobals();
});

const rules = { ballsPerOver: 6, wideRuns: 1, noBallRuns: 1, freeHit: true, lastManStands: false };

describe('remote/storage pass 30D', () => {
  it('watch links belong to their slot: swapped pairs heal, validators refuse them', async () => {
    const { cleanWatchLinks, isCard, isSnapshot } = await import('../src/live/sync');
    expect(cleanWatchLinks(['https://www.facebook.com/page/videos/1', 'https://youtu.be/abc']))
      .toEqual(['https://youtu.be/abc', 'https://www.facebook.com/page/videos/1']);
    expect(cleanWatchLinks(['https://youtu.be/abc', 'https://youtu.be/abc'])).toEqual(['https://youtu.be/abc', '']);
    expect(cleanWatchLinks(['http://www.facebook.com/page/videos/1', ''])[1]).toContain('https://www.facebook.com/');

    const snap = {
      v: 1, updatedAt: Date.now(), designId: 'broadcast', teamColours: ['#111', '#222'], events: [],
      watch: ['https://www.facebook.com/page/videos/1', 'https://youtu.be/abc'],
      setup: {
        id: 'm1', title: 'A v B', overs: 10, battingFirst: 0, rules,
        teams: [
          { name: 'A', short: 'A', players: [{ id: 'p1', name: 'Ali' }] },
          { name: 'B', short: 'B', players: [{ id: 'p2', name: 'Zain' }] },
        ],
      },
    };
    expect(isSnapshot(snap)).toBe(false);
    expect(isSnapshot({ ...snap, watch: ['https://youtu.be/abc', 'https://www.facebook.com/page/videos/1'] })).toBe(true);
    expect(isCard({
      v: 1, code: 'ABC234', title: 'A v B', score: '', overs: 10, updatedAt: Date.now(),
      watch: snap.watch,
      teams: [
        { name: 'A', short: 'A', colour: '#111' },
        { name: 'B', short: 'B', colour: '#222' },
      ],
    })).toBe(false);

    const protocol = await import('../src/team/protocol');
    const keys = protocol.teamKeys('ABC234', 'ABCDEFGHJK');
    const wire = protocol.lockCam(keys, {
      urls: ['', ''], live: false, at: 1000,
      watch: ['https://evil.example/x', 'https://youtu.be/abc'],
    }, new Uint8Array(24));
    expect(protocol.openCam(keys, wire)?.watch).toEqual(['https://youtu.be/abc', '']);
  });

  it('voice names __proto__/constructor restore, export and remove as ordinary entries', async () => {
    const voice = await import('../src/store/voiceClips');
    const added = await voice.restoreFrom(JSON.stringify({
      kind: 'cricket-voice-clips', v: 1, lines: {},
      names: { ['__proto__']: 'data:audio/mp4;base64,AAAA', constructor: 'data:audio/mp4;base64,BBBB' },
    }));
    expect(added).toBe(2);
    expect(Object.prototype.hasOwnProperty.call(voice.clipsNow().names, '__proto__')).toBe(true);
    expect(voice.clipsNow().names['__proto__']).toBe('data:audio/mp4;base64,AAAA');
    const backup = JSON.parse(await voice.backupText()) as { names: Record<string, string> };
    expect(backup.names['__proto__']).toBe('data:audio/mp4;base64,AAAA');
    voice.removeName('__proto__');
    await vi.waitFor(() => expect(voice.clipsNow().names['__proto__']).toBeUndefined());
    expect(voice.clipsNow().names.constructor).toBe('data:audio/mp4;base64,BBBB');
  });

  it('a spaces-only tournament/team name heals instead of vanishing on reload', async () => {
    const tournaments = await import('../src/store/tournaments');
    await tournaments.importStoredTournaments([{
      id: 't1', name: '   ', overs: 10, createdAt: 1,
      teams: [
        { id: 'a', name: '  ', short: '' },
        { id: 'b', name: 'Team 1', short: 'T' },
      ],
      fixtures: [{ id: 'f1', round: 1, home: 'a', away: 'b' }],
    } as never]);
    const t = tournaments.allTournaments()[0];
    expect(t?.name).toBe('Tournament');
    expect(t?.teams.map((x) => x.name)).toEqual(['Team 1', 'Team 1 2']);
    expect(t && tournaments.isUsableTournament(t)).toBe(true);
  });

  it('an invalid stored live code does not poison the tournament page', async () => {
    const { isTournamentPage, tournamentPageData } = await import('../src/live/tournamentPage');
    const page = tournamentPageData(
      {
        id: 't1', name: 'Cup', overs: 10, createdAt: 1,
        teams: [{ id: 'a', name: 'A', short: 'A' }, { id: 'b', name: 'B', short: 'B' }],
        fixtures: [
          { id: 'f1', round: 1, home: 'a', away: 'b', matchId: 'm1' },
          { id: 'f2', round: 1, home: 'b', away: 'a', matchId: 'm2' },
        ],
      } as never,
      () => ({ result: null, innings: [{ order: [1] }] }) as never,
      (id) => (id === 'm1' ? 'bad-code!' : 'abc234'),
      () => Date.now(),
    );
    expect(page.liveCodes).toEqual(['ABC234']);
    expect(isTournamentPage(page)).toBe(true);
    expect(isTournamentPage({ ...page, liveScoring: { XYZ789: Date.now() } })).toBe(false);
  });

  it('follow codes normalize to the published code; variants dedupe, a typo keeps the follow', async () => {
    disk.set('cwm:viewer', JSON.stringify({
      followCode: ' abc-234 ',
      followTournaments: ['abc234', 'ABC-234', 'bad', 'XYZ789'],
      myName: 'Ali Khan', liveAlerts: true,
    }));
    const role = await import('../src/store/role');
    await role.loadViewerPrefs();
    expect(role.currentViewerPrefs().followCode).toBe('ABC234');
    expect(role.currentViewerPrefs().followTournaments).toEqual(['ABC234', 'XYZ789']);
    await role.setFollowTeam('abc');
    expect(role.currentViewerPrefs().followCode).toBe('ABC234');
    await role.setFollowTournament('xyz 789', false);
    expect(role.currentViewerPrefs().followTournaments).toEqual(['ABC234']);
    await role.setFollowTournament('xyz-789', true);
    await role.setFollowTournament('XYZ789', true);
    expect(role.currentViewerPrefs().followTournaments).toEqual(['ABC234', 'XYZ789']);
  });

  it('ticker pairings do not collide on a pipe in a team name; one card, one segment', async () => {
    const { tournamentTickerScores } = await import('../src/live/tickerScores');
    const tournament = {
      id: 't1', name: 'Cup', overs: 10, createdAt: 1,
      teams: [{ id: 'a', name: 'A|B', short: 'AB' }, { id: 'b', name: 'C', short: 'C' }],
      fixtures: [{ id: 'f1', round: 1, home: 'a', away: 'b' }],
    } as never;
    const card = (code: string, names: [string, string], shorts: [string, string], score: string) => ({
      v: 1, code, title: 'x', score, overs: 10, updatedAt: Date.now(),
      teams: [
        { name: names[0], short: shorts[0], colour: '#111' },
        { name: names[1], short: shorts[1], colour: '#222' },
      ],
    }) as never;
    expect(tournamentTickerScores([card('XYZ789', ['A', 'B|C'], ['A', 'BC'], 'A 10/0')], tournament, 'ABC234')).toEqual([]);
    const mine = card('XYZ789', ['A|B', 'C'], ['AB', 'C'], 'AB 10/0');
    expect(tournamentTickerScores([mine, card('xyz789', ['A|B', 'C'], ['AB', 'C'], 'AB 10/0')], tournament, 'ABC234'))
      .toEqual(['AB 10/0 v C']);
  });

  it('the key cache does not collide on a colon in the code/secret pair', async () => {
    const { keysFor } = await import('../src/team/link');
    const { teamKeys } = await import('../src/team/protocol');
    const a = keysFor('A:B', 'C');
    const b = keysFor('A', 'B:C');
    expect(a).not.toBe(b);
    expect([...a.mac]).toEqual([...teamKeys('A:B', 'C').mac]);
    expect([...b.mac]).toEqual([...teamKeys('A', 'B:C').mac]);
  });

  it('backup caps count bytes, not characters', async () => {
    const big = '🏏'.repeat(17_000_000); // 34M code units, 68 MB of UTF-8
    const backup = await import('../src/store/backup');
    await expect(backup.importBackup(big)).rejects.toThrow('damaged');
    const voice = await import('../src/store/voiceClips');
    expect(await voice.restoreFrom(big)).toBeNull();
  });
});
