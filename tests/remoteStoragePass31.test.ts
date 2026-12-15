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

describe('remote/storage pass 31D', () => {
  it('a wire catalog still carrying duplicate ids is refused (lock heals, open does not)', async () => {
    const protocol = await import('../src/team/protocol');
    const keys = protocol.teamKeys('ABC234', 'ABCDEFGHJK');
    // lockCam locks any object: this is a catalog that never went through
    // lockCameraAds' dedupe, as a buggy/crafted sender would produce.
    const wire = protocol.lockCam(keys, {
      ads: [{ id: 'a', name: 'A', kind: 'image' }, { id: 'a', name: 'B', kind: 'image' }],
      active: null,
    } as never, new Uint8Array(24));
    expect(protocol.openCameraAds(keys, wire)).toBeNull();
  });

  it('the fb relay budget counts bytes: an Urdu/emoji snapshot locks and opens', async () => {
    const protocol = await import('../src/team/protocol');
    const keys = protocol.teamKeys('ABC234', 'ABCDEFGHJK');
    const messages = Array.from({ length: 50 }, (_, i) => ({
      id: `m${String(i)}`, author: '   ', text: '🏏'.repeat(250), at: 1000 + i,
    }));
    const wire = protocol.lockFbChatRelay(keys, { status: 'live', notice: '  ', messages, at: 2000 }, new Uint8Array(24));
    const opened = protocol.openFbChatRelay(keys, wire);
    expect(opened).not.toBeNull();
    expect(opened?.messages.length).toBeGreaterThan(1);
    expect(opened?.messages.length).toBeLessThan(50);
    expect(opened?.messages[0]?.author).toBe('Facebook viewer');
    expect(opened?.notice).toBeNull();
    // Newest lines survive the byte budget.
    expect(opened?.messages[opened.messages.length - 1]?.id).toBe('m49');
  });

  it('blank author names heal in both chat parsers', async () => {
    const yt = await import('../src/live/youtubeChat');
    expect(yt.parseChatMessage({
      id: '1', snippet: { displayMessage: 'hi' }, authorDetails: { displayName: '   ' },
    })?.author).toBe('YouTube viewer');
    const fb = await import('../src/live/facebookChat');
    expect(fb.parseFbComment({ id: '1', message: 'hi', from: { name: '  ' } })?.author).toBe('Facebook viewer');
  });

  it('validators refuse a blank second team, blank title and blank highlight', async () => {
    const { isCard, isSnapshot } = await import('../src/live/sync');
    const snap = {
      v: 1, updatedAt: Date.now(), designId: 'broadcast', teamColours: ['#111', '#222'], events: [], setup,
    };
    expect(isSnapshot(snap)).toBe(true);
    expect(isSnapshot({
      ...snap,
      setup: { ...setup, teams: [setup.teams[0], { ...setup.teams[1], name: '   ' }] },
    })).toBe(false);
    expect(isSnapshot({ ...snap, setup: { ...setup, title: '  ' } })).toBe(false);
    expect(isSnapshot({ ...snap, highlights: [{ kind: 'six', over: ' ', text: 'Six!' }] })).toBe(false);
    expect(isSnapshot({ ...snap, highlights: [{ kind: 'six', over: '1.2', text: '   ' }] })).toBe(false);
    const card = {
      v: 1, code: 'ABC234', title: 'A v B', score: '', overs: 10, updatedAt: Date.now(),
      teams: [
        { name: 'Alpha Aces', short: 'AA', colour: '#111' },
        { name: ' ', short: '', colour: '' },
      ],
    };
    expect(isCard(card)).toBe(false);
    expect(isCard({ ...card, title: ' ', teams: [card.teams[0], { name: 'Bravo', short: 'BR', colour: '#222' }] })).toBe(false);
  });

  it('a stored match with blank title/short/design/colours heals; pipe paths do not collide', async () => {
    disk.set('cwm:match:m1', JSON.stringify({
      setup: {
        ...setup, title: '   ',
        teams: [
          { name: 'Alpha Aces', short: '  ', players: [{ id: 'p1', name: 'Ali' }] },
          { name: 'Bravo', short: '', players: [{ id: 'p2', name: 'Zain' }] },
        ],
      },
      events: [], liveCode: 'ABC234', designId: '  ', teamColours: [' ', ''],
      createdAt: 1, updatedAt: 1,
      recordings: [
        { path: 'file:///x|1', start: 2 },
        { path: 'file:///x', start: 1, end: 2 },
      ],
    }));
    const matches = await import('../src/store/matches');
    await matches.loadMatches();
    const m = matches.getMatch('m1');
    expect(m?.setup.title).toBe('Alpha Aces v Bravo');
    expect(m?.setup.teams.map((t) => t.short)).toEqual(['AA', 'BRA']);
    expect(m?.designId).toBe('stadium');
    expect(m?.teamColours).toEqual(['#D62828', '#118AB2']);
    expect(m?.recordings).toHaveLength(2);
  });

  it('blank tournament short/group, team colour, ad name, ticker and recent title heal', async () => {
    const tournaments = await import('../src/store/tournaments');
    await tournaments.importStoredTournaments([{
      id: 't1', name: 'Cup', overs: 10, createdAt: 1,
      teams: [
        { id: 'a', name: 'Alpha Aces', short: ' ' },
        { id: 'b', name: 'Bravo', short: '' },
      ],
      fixtures: [{ id: 'f1', round: 1, home: 'a', away: 'b', group: '  ' }],
    } as never]);
    const t = tournaments.allTournaments()[0];
    expect(t?.teams.map((x) => x.short)).toEqual(['AA', 'BRA']);
    expect(t?.fixtures[0]?.group).toBeUndefined();

    disk.set('cwm:teams', JSON.stringify([
      { id: 'tm1', name: 'Alpha Aces', colour: '  ', players: ['Ali'], updatedAt: 1 },
    ]));
    const teams = await import('../src/team/teams');
    await teams.loadTeams();
    expect(teams.allTeams()[0]?.colour).toBe('#D62828');

    disk.set('cwm:broadcast-ads', JSON.stringify({
      tickerText: 'Custom ticker',
      ads: [{ id: 'a1', name: '   ', kind: 'image', uri: 'file:///doc/broadcast-ads/a1.png' }],
    }));
    const ads = await import('../src/store/broadcastAds');
    await ads.loadBroadcastAds();
    expect(ads.getBroadcastAds().ads[0]?.name).toBe('Sponsor ad');
    ads.setTicker({ tickerText: '   ' });
    expect(ads.getBroadcastAds().tickerText).toBe('Live cricket match');

    const recent = await import('../src/team/recent');
    await recent.rememberJoin('ABC234-ABCDEFGHJK', '  Alpha   v  Bravo ');
    expect((await recent.loadRecentJoins())[0]?.title).toBe('Alpha v Bravo');
    await recent.rememberJoin('XYZ789-ABCDEFGHJK', '   ');
    expect((await recent.loadRecentJoins())[0]?.title).toBe('Joined match');
  });

  it('a padded voter id is the same voter; __proto__ votes once', async () => {
    const poll = await import('../src/live/poll');
    const snapshot = {
      id: 'poll1', question: 'Kaun?', options: ['A', 'B'], counts: [0, 0],
      status: 'open' as const, startedAt: 1, updatedAt: 1,
    };
    const voters = new Set<string>();
    const vote = (voter: string) => ({ v: 1 as const, code: 'ABC234', pollId: 'poll1', voter, option: 0, at: Date.now() });
    expect(poll.applyVoteToPoll(snapshot, voters, vote(' voter-1 '), Date.now())?.counts).toEqual([1, 0]);
    expect(poll.applyVoteToPoll(snapshot, voters, vote('voter-1'), Date.now())).toBeNull();
    expect(poll.applyVoteToPoll(snapshot, voters, vote('__proto__'), Date.now())).not.toBeNull();
    expect(poll.applyVoteToPoll(snapshot, voters, vote(' __proto__ '), Date.now())).toBeNull();
    expect(poll.isPollVote(vote('   '), 'ABC234')).toBe(false);
  });

  it('remembered votes do not collide on a colon in the poll id', async () => {
    const poll = await import('../src/live/poll');
    await poll.saveMyVote('ABC234', 'a:b', 1);
    expect(await poll.loadMyVote('ABC234', 'a:b')).toBe(1);
    expect(await poll.loadMyVote('ABC234:a', 'b')).toBeNull();
  });

  it('blank cam-order/catalog fields heal at lock and are refused on the wire', async () => {
    const protocol = await import('../src/team/protocol');
    const keys = protocol.teamKeys('ABC234', 'ABCDEFGHJK');
    const order = protocol.openCam(keys, protocol.lockCam(keys, {
      urls: ['', ''], live: false, at: 1000, note: '   ',
      ticker: { on: true, text: '  ', pos: 'bottom' },
      adPick: { id: '  ', at: 1000 }, forCamera: ' ',
      cameras: [{ id: ' ', role: 'main' }],
    } as never, new Uint8Array(24)));
    expect(order?.note).toBeUndefined();
    expect(order?.ticker).toBeUndefined();
    expect(order?.adPick).toBeUndefined();
    expect(order?.forCamera).toBeUndefined();
    expect(order?.cameras).toBeUndefined();
    const catalog = protocol.lockCameraAds(keys, {
      ads: [{ id: 'a1', name: '   ', kind: 'image' }], active: 'a1',
    }, new Uint8Array(24));
    expect(protocol.openCameraAds(keys, catalog)?.ads[0]?.name).toBe('Sponsor ad');
    const wire = protocol.lockCam(keys, {
      ads: [{ id: 'a1', name: ' ', kind: 'image' }], active: null,
    } as never, new Uint8Array(24));
    expect(protocol.openCameraAds(keys, wire)).toBeNull();
  });

  it('page validators refuse blank names/format/colour', async () => {
    const { isTeamPage } = await import('../src/live/teamPage');
    const page = {
      v: 1, kind: 'team', code: 'ABC234', name: 'Alpha', colour: '#111',
      record: { played: 0, won: 0, lost: 0, tied: 0, noResult: 0 },
      squad: [], players: [], results: [], fixtures: [], updatedAt: Date.now(),
    };
    expect(isTeamPage(page)).toBe(true);
    expect(isTeamPage({ ...page, name: '  ' })).toBe(false);
    expect(isTeamPage({ ...page, colour: ' ' })).toBe(false);
    const { isTournamentPage } = await import('../src/live/tournamentPage');
    const tPage = {
      v: 1, kind: 'tournament', code: 'ABC234', name: 'Cup', overs: 10,
      format: 'league', series: false, teams: [], tables: [],
      results: [], fixtures: [], liveCodes: [], updatedAt: Date.now(),
    };
    expect(isTournamentPage(tPage)).toBe(true);
    expect(isTournamentPage({ ...tPage, name: ' ' })).toBe(false);
    expect(isTournamentPage({ ...tPage, format: '  ' })).toBe(false);
  });

  it('spaces-only ids are no id in snapshot/tournament validators or camera control', async () => {
    const { isSnapshot } = await import('../src/live/sync');
    const snap = {
      v: 1, updatedAt: Date.now(), designId: 'broadcast', teamColours: ['#111', '#222'], events: [], setup,
    };
    expect(isSnapshot({
      ...snap,
      setup: {
        ...setup,
        teams: [{ ...setup.teams[0], players: [{ id: '  ', name: 'Ali' }] }, setup.teams[1]],
      },
    })).toBe(false);
    expect(isSnapshot({ ...snap, events: [{ type: 'bowler', player: ' ' }] })).toBe(false);
    const tournaments = await import('../src/store/tournaments');
    expect(tournaments.isUsableTournament({
      id: ' ', name: 'Cup', overs: 10,
      teams: [{ id: 'a', name: 'A', short: 'A' }, { id: 'b', name: 'B', short: 'B' }],
      fixtures: [],
    })).toBe(false);
    const protocol = await import('../src/team/protocol');
    expect(protocol.readCameraControl({ ticker: { on: true, text: '  ', pos: 'bottom' } } as never, 1000)).toBeNull();
    expect(protocol.readCameraControl({ adPick: { id: ' ', at: 1 } } as never, 1000)).toBeNull();
  });

  it('a pipe in a team/tournament id or name does not share a follow code', async () => {
    const { teamCodeFor } = await import('../src/live/teamPage');
    expect(teamCodeFor({ id: 'a|b', name: 'c' })).not.toBe(teamCodeFor({ id: 'a', name: 'b|c' }));
    const { tournamentCodeFor } = await import('../src/live/tournamentPage');
    expect(tournamentCodeFor({ id: 'a|b', name: 'c' } as never))
      .not.toBe(tournamentCodeFor({ id: 'a', name: 'b|c' } as never));
  });
});
