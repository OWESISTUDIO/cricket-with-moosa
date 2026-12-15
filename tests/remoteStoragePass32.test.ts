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
const setup = {
  id: 'm1', title: 'A v B', overs: 10, battingFirst: 0 as const, rules,
  teams: [
    { name: 'Alpha Aces', short: 'AA', players: [{ id: 'p1', name: 'Ali' }] },
    { name: 'Bravo', short: 'BR', players: [{ id: 'p2', name: 'Zain' }] },
  ],
};

describe('remote/storage pass 32D', () => {
  it('a max-length multibyte fb reply locks and opens, blank/padded relay ids collapse', async () => {
    const protocol = await import('../src/team/protocol');
    const keys = protocol.teamKeys(' ABC234 ', ' ABCDEFGHJK ');
    const locked = protocol.lockFbChatSend(keys, '€'.repeat(500), new Uint8Array(24));
    expect(locked).not.toBeNull();
    expect(protocol.openFbChatSend(keys, locked as string)).toBe('€'.repeat(500));
    const snap = protocol.sanitizeFbChatRelaySnapshot({
      status: 'live', notice: null, at: 1,
      messages: [
        { id: '  ', author: 'A', text: 'blank id', at: 1 },
        { id: ' m1 ', author: '  Ali ', text: '  hi ', at: 2 },
        { id: 'm1', author: 'Ali', text: 'newer', at: 3 },
      ],
    });
    expect(snap?.messages).toEqual([{ id: 'm1', author: 'Ali', text: 'newer', at: 3 }]);
    expect(protocol.joinCode(' abc234 ', ' abcdefghjk ')).toBe('ABC234-ABCDEFGHJK');
  });

  it('padded ad/camera ids trim and dedupe; blank stream urls heal to empty', async () => {
    const protocol = await import('../src/team/protocol');
    const keys = protocol.teamKeys('ABC234', 'ABCDEFGHJK');
    const order = protocol.openCam(keys, protocol.lockCam(keys, {
      urls: ['   ', ' rtmp://x '], live: false, at: 1000,
      adPick: { id: ' a1 ', at: 1000 }, forCamera: ' cam1 ',
      cameras: [
        { id: ' cam1 ', role: 'main' },
        { id: 'cam1', role: 'second' },
      ],
    } as never, new Uint8Array(24)));
    expect(order?.urls).toEqual(['', 'rtmp://x']);
    expect(order?.adPick?.id).toBe('a1');
    expect(order?.forCamera).toBe('cam1');
    expect(order?.cameras).toEqual([{ id: 'cam1', role: 'main' }]);
    expect(protocol.readCameraControl({ adPick: { id: ' a1 ', at: 1 } }, 1000)?.adPick?.id).toBe('a1');
    const catalog = protocol.lockCameraAds(keys, {
      ads: [
        { id: ' a1 ', name: '  Sponsor ', kind: 'image' },
        { id: 'a1', name: 'Dupe', kind: 'image' },
      ],
      active: ' a1 ',
    }, new Uint8Array(24));
    expect(protocol.openCameraAds(keys, catalog)).toEqual({
      ads: [{ id: 'a1', name: 'Sponsor', kind: 'image' }], active: 'a1',
    });
    const wire = protocol.lockCam(keys, {
      ads: [
        { id: ' a1 ', name: 'A', kind: 'image' },
        { id: 'a1', name: 'B', kind: 'image' },
      ],
      active: null,
    } as never, new Uint8Array(24));
    expect(protocol.openCameraAds(keys, wire)).toBeNull();
  });

  it('validators refuse blank short/colour/design/venue/time and padded duplicate player ids', async () => {
    const { isCard, isSnapshot, cleanMatchEvent } = await import('../src/live/sync');
    const snap = {
      v: 1, updatedAt: Date.now(), designId: 'broadcast', teamColours: ['#111', '#222'], events: [], setup,
    };
    expect(isSnapshot(snap)).toBe(true);
    expect(isSnapshot({ ...snap, designId: '  ' })).toBe(false);
    expect(isSnapshot({ ...snap, teamColours: [' ', '#222'] })).toBe(false);
    expect(isSnapshot({ ...snap, venue: '  ' })).toBe(false);
    expect(isSnapshot({ ...snap, scheduledTime: ' ' })).toBe(false);
    expect(isSnapshot({
      ...snap,
      setup: { ...setup, teams: [{ ...setup.teams[0], short: ' ' }, setup.teams[1]] },
    })).toBe(false);
    expect(isSnapshot({
      ...snap,
      setup: {
        ...setup,
        teams: [
          { ...setup.teams[0], players: [{ id: ' p1 ', name: 'Ali' }] },
          { ...setup.teams[1], players: [{ id: 'p1', name: 'Zain' }] },
        ],
      },
    })).toBe(false);
    expect(isSnapshot({
      ...snap,
      events: [{ type: 'ball', runs: 0, wicket: { kind: 'caught', out: 'p1', fielder: '  ' } }],
    })).toBe(false);
    expect(cleanMatchEvent({ type: 'bowler', player: ' p1 ' })).toEqual({ type: 'bowler', player: 'p1' });
    const card = {
      v: 1, code: 'ABC234', title: 'A v B', score: '', overs: 10, updatedAt: Date.now(),
      teams: [
        { name: 'Alpha Aces', short: ' ', colour: '#111' },
        { name: 'Bravo', short: 'BR', colour: '#222' },
      ],
    };
    expect(isCard(card)).toBe(false);
    expect(isCard({ ...card, teams: [{ ...card.teams[0], short: 'AA' }, { ...card.teams[1], colour: ' ' }] })).toBe(false);
  });

  it('page validators refuse blank rows; builders heal blank name/colour/short/group', async () => {
    const { isTeamPage, teamPageData } = await import('../src/live/teamPage');
    const page = {
      v: 1, kind: 'team', code: 'ABC234', name: 'Alpha', colour: '#111',
      record: { played: 0, won: 0, lost: 0, tied: 0, noResult: 0 },
      squad: [], players: [], results: [], fixtures: [], updatedAt: Date.now(),
    };
    expect(isTeamPage({ ...page, results: ['  '] })).toBe(false);
    expect(isTeamPage({ ...page, nextFixture: { text: '  ' } })).toBe(false);
    const built = teamPageData(
      { id: 't1', name: '  Alpha   Aces ', colour: '  ', players: [' Ali  Khan '], updatedAt: 1 } as never,
      [], [], { text: '  ', when: ' ' },
    );
    expect(built.name).toBe('Alpha Aces');
    expect(built.colour).toBe('#D62828');
    expect(built.squad).toEqual(['Ali Khan']);
    expect(built.nextFixture).toBeUndefined();
    expect(isTeamPage(built)).toBe(true);

    const { isTournamentPage, tournamentPageData } = await import('../src/live/tournamentPage');
    const tPage = {
      v: 1, kind: 'tournament', code: 'ABC234', name: 'Cup', overs: 10,
      format: 'league', series: false, teams: [], tables: [],
      results: [], fixtures: [], liveCodes: [], updatedAt: Date.now(),
    };
    expect(isTournamentPage({ ...tPage, fixtures: [' '] })).toBe(false);
    expect(isTournamentPage({ ...tPage, teams: [{ name: 'Alpha', short: ' ' }] })).toBe(false);
    expect(isTournamentPage({ ...tPage, tables: [{ group: ' ', rows: [] }] })).toBe(false);
    const builtT = tournamentPageData({
      id: 'cup1', name: '  Ramadan   Cup ', overs: 10, createdAt: 1,
      teams: [
        { id: 'a', name: ' Alpha Aces ', short: ' ' },
        { id: 'b', name: 'Bravo', short: '' },
      ],
      fixtures: [{ id: 'f1', round: 1, home: 'a', away: 'b', group: '  ' }],
    } as never, () => undefined);
    expect(builtT.name).toBe('Ramadan Cup');
    expect(builtT.teams.map((t) => t.short)).toEqual(['AA', 'BRA']);
    expect(isTournamentPage(builtT)).toBe(true);
  });

  it('a stored match with padded ids/secret/code heals instead of reminting', async () => {
    disk.set('cwm:match:m1', JSON.stringify({
      setup: {
        ...setup, id: ' m1 ',
        teams: [
          { name: 'Alpha Aces', short: 'AA', players: [{ id: ' p1 ', name: 'Ali' }] },
          { name: 'Bravo', short: 'BR', players: [{ id: 'p1', name: 'Zain' }] },
        ],
      },
      events: [{ type: 'bowler', player: ' p1 ' }],
      liveCode: ' abc234 ', designId: 'stadium', teamColours: ['#111', '#222'],
      createdAt: 1, updatedAt: 1,
      team: { secret: ' abcdefghjk ', ownerRole: 'both' },
      tournament: { id: ' cup1 ', name: ' Ramadan Cup ' },
      recordings: [{ path: ' file:///x.mp4 ', start: 1, end: 2 }],
      squads: [[' p1 '], []],
    }));
    const matches = await import('../src/store/matches');
    await matches.loadMatches();
    const m = matches.getMatch(' m1 ');
    expect(m?.setup.id).toBe('m1');
    expect(m?.liveCode).toBe('ABC234');
    expect(m?.team?.secret).toBe('ABCDEFGHJK');
    expect(m?.setup.teams[0].players[0]?.id).toBe('p1');
    expect(m?.setup.teams[1].players[0]?.id).not.toBe('p1');
    expect(m?.tournament).toEqual({ id: 'cup1', name: 'Ramadan Cup' });
    expect(m?.recordings?.[0]?.path).toBe('file:///x.mp4');
    expect(m?.squads?.[0]).toEqual(['p1']);
    expect(matches.isUsable({ ...m, setup: { ...setup, id: '   ' } })).toBe(false);
  });

  it('padded tournament/team/ad ids dedupe and link; blank team id is no team', async () => {
    const tournaments = await import('../src/store/tournaments');
    const added = await tournaments.importStoredTournaments([{
      id: ' t1 ', name: 'Cup', overs: 10, createdAt: 1,
      teams: [
        { id: ' a ', name: 'Alpha', short: 'AL' },
        { id: 'b', name: 'Bravo', short: 'BR' },
        { id: 'a', name: 'Alpha Again', short: 'AA' },
      ],
      fixtures: [{ id: ' f1 ', round: 1, home: 'a', away: ' b ', group: ' A ', matchId: ' m1 ' }],
    } as never]);
    expect(added).toBe(1);
    const t = tournaments.allTournaments()[0];
    expect(t?.id).toBe('t1');
    expect(t?.teams.map((x) => x.id)).toEqual(['a', 'b']);
    expect(t?.fixtures[0]).toMatchObject({ id: 'f1', home: 'a', away: 'b', group: 'A', matchId: 'm1' });

    disk.set('cwm:teams', JSON.stringify([
      { id: ' tm1 ', name: 'Alpha', colour: '#111', players: ['Ali'], updatedAt: 1 },
      { id: 'tm1', name: 'Bravo', colour: '#222', players: [], updatedAt: 1 },
      { id: '   ', name: 'Ghost', colour: '#333', players: [], updatedAt: 1 },
    ]));
    const teams = await import('../src/team/teams');
    await teams.loadTeams();
    expect(teams.allTeams().map((x) => x.id)).toEqual(['tm1']);
    expect(teams.getTeam(' tm1 ')?.name).toBe('Alpha');

    disk.set('cwm:broadcast-ads', JSON.stringify({
      tickerText: '  Custom ticker ',
      sponsorBugAdId: ' a1 ',
      ads: [
        { id: ' a1 ', name: '  Sponsor ', kind: 'image', uri: ' file:///doc/broadcast-ads/a1.png ' },
        { id: 'a1', name: 'Dupe', kind: 'image', uri: 'file:///doc/broadcast-ads/a2.png' },
      ],
    }));
    const ads = await import('../src/store/broadcastAds');
    await ads.loadBroadcastAds();
    expect(ads.getBroadcastAds().tickerText).toBe('Custom ticker');
    expect(ads.getBroadcastAds().ads).toEqual([
      { id: 'a1', name: 'Sponsor', kind: 'image', uri: 'file:///doc/broadcast-ads/a1.png' },
    ]);
    expect(ads.getBroadcastAds().sponsorBugAdId).toBe('a1');
  });

  it('backup duplicates match on trimmed ids', async () => {
    const tournaments = await import('../src/store/tournaments');
    await tournaments.importStoredTournaments([{
      id: 't1', name: 'Cup', overs: 10, createdAt: 1,
      teams: [
        { id: 'a', name: 'Alpha', short: 'AL' },
        { id: 'b', name: 'Bravo', short: 'BR' },
      ],
      fixtures: [],
    } as never]);
    const backup = await import('../src/store/backup');
    const result = await backup.importBackup(JSON.stringify({
      kind: backup.BACKUP_KIND, v: backup.BACKUP_VERSION, exportedAt: 1,
      matches: [],
      tournaments: [{
        id: ' t1 ', name: 'Cup Copy', overs: 10, createdAt: 1,
        teams: [
          { id: 'a', name: 'Alpha', short: 'AL' },
          { id: 'b', name: 'Bravo', short: 'BR' },
        ],
        fixtures: [],
      }],
    }));
    expect(result.duplicateTournaments).toBe(1);
    expect(result.importedTournaments).toBe(0);
  });

  it('poll votes/remembered votes trim ids; a blank match gets no poll', async () => {
    const poll = await import('../src/live/poll');
    const snapshot = {
      id: 'poll1', question: 'Kaun?', options: ['A', 'B'], counts: [0, 0],
      status: 'open' as const, startedAt: 1, updatedAt: 1,
    };
    const vote = { v: 1 as const, code: ' ABC234 ', pollId: ' poll1 ', voter: 'v1', option: 0, at: Date.now() };
    expect(poll.isPollVote(vote, 'abc234')).toBe(true);
    expect(poll.applyVoteToPoll(snapshot, new Set(), vote, Date.now())?.counts).toEqual([1, 0]);
    await poll.saveMyVote('abc234', ' poll1 ', 1);
    expect(await poll.loadMyVote('ABC234', 'poll1')).toBe(1);
    await poll.saveMyVote('ABC234', '   ', 0);
    expect(await poll.loadMyVote('ABC234', '   ')).toBeNull();
    expect(poll.startPoll('   ', 'Kaun?', ['A', 'B'])).not.toBeNull();
    expect(poll.getPollSnapshot('   ')).toBeNull();
  });

  it('blank venue/time, blank recording paths and blank my-team fields heal', async () => {
    const pre = await import('../src/live/preStart');
    expect(pre.scheduledTimeText('   ')).toBe('');
    const details = pre.preStartDetails({
      setup, events: [], scheduledTime: '  ', venue: '   ',
    } as never, Date.now());
    expect(details?.timeText).toBeNull();
    expect(details?.venue).toBeNull();

    const storage = await import('../src/engine/storage');
    const carrier = {
      setup: { id: 'm1', title: 'A v B' }, events: [],
      recordings: [
        { path: '   ', start: 1, end: 2 },
        { path: ' file:///x.mp4 ', start: 1, end: 2 },
        { path: 'file:///x.mp4', start: 3, end: 4 },
      ],
    };
    expect(storage.recordingPaths(carrier)).toEqual(['/x.mp4']); // plain-ised in 43B
    expect(storage.recordingPieces(carrier).map((r) => r.path)).toEqual(['/x.mp4', '/x.mp4']); // plain-ised in 43B

    const { teamsFromMatches } = await import('../src/team/myTeams');
    const mine = teamsFromMatches([{
      setup: {
        ...setup,
        teams: [
          { name: 'Alpha Aces', short: '  ', players: [{ id: 'p1', name: 'Ali' }] },
          { name: 'Bravo', short: 'BR', players: [{ id: 'p2', name: 'Zain' }] },
        ],
      },
      teamColours: ['  ', '#222'], updatedAt: 1,
    } as never]);
    expect(mine.find((t) => t.name === 'Alpha Aces')?.short).toBe('AA');
    expect(mine.find((t) => t.name === 'Alpha Aces')?.colour).toBe('#D62828');
  });

  it('mqtt refuses blank topics', async () => {
    const sent: unknown[] = [];
    class FakeSocket {
      binaryType = '';
      onopen: (() => void) | null = null;
      onmessage: unknown = null;
      onclose: unknown = null;
      onerror: unknown = null;
      send(data: unknown): void { sent.push(data); }
      close(): void {}
    }
    vi.stubGlobal('WebSocket', FakeSocket);
    const { MqttClient } = await import('../src/live/mqtt');
    const client = new MqttClient({ url: 'wss://example.invalid', clientId: '  ' });
    client.publish('   ', 'x');
    client.subscribe('   ');
    client.close();
    expect(sent).toHaveLength(1); // only the DISCONNECT packet
  });
});
