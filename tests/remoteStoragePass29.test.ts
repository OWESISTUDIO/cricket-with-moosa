import { beforeEach, describe, expect, it, vi } from 'vitest';

const { disk, cleaner } = vi.hoisted(() => ({
  disk: new Map<string, string>(),
  cleaner: { result: '' },
}));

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
  launchImageLibraryAsync: () => Promise.resolve({ canceled: false, assets: [{ uri: 'blob:picked' }] }),
}));
vi.mock('../src/team/logoBgClean', () => ({
  cleanLogoBackground: () => Promise.resolve(cleaner.result),
  cleanedNameFor: () => 'logo-x-clean.png',
}));

beforeEach(() => {
  disk.clear();
  cleaner.result = '';
  vi.resetModules();
  vi.unstubAllGlobals();
});

const rules = { ballsPerOver: 6, wideRuns: 1, noBallRuns: 1, freeHit: true, lastManStands: false };
const stored = (id: string) => ({
  setup: {
    id, title: 'Royal  XI vs  Royal XI', overs: 10, battingFirst: 0 as const, rules,
    teams: [
      { name: 'Royal  XI', short: 'R  XI', players: [{ id: 'p1', name: 'Ali Khan' }, { id: 'p2', name: 'ali  khan' }] },
      { name: 'royal xi', short: 'RX', players: [{ id: 'p3', name: 'Zain' }] },
    ],
  },
  events: [], liveCode: 'ABC234', designId: 'broadcast',
  teamColours: ['#111111', '#222222'], createdAt: 1000, updatedAt: 2000,
});

class FakeSocket {
  static all: FakeSocket[] = [];
  binaryType = '';
  sent: Uint8Array[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: ArrayBuffer }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(public url: string) { FakeSocket.all.push(this); }
  send(d: Uint8Array): void { this.sent.push(d); }
  close(): void { this.onclose?.(); }
  accept(): void {
    this.onopen?.();
    this.onmessage?.({ data: Uint8Array.of(0x20, 2, 0, 0).buffer });
  }
}

describe('remote/storage pass 29D', () => {
  it('mqtt publish refuses NUL/over-byte topics and over-byte payloads; subscribe counts bytes', async () => {
    FakeSocket.all = [];
    vi.stubGlobal('WebSocket', FakeSocket);
    const { MqttClient } = await import('../src/live/mqtt');
    const c = new MqttClient({ url: 'wss://x', clientId: 't' });
    const socket = FakeSocket.all[0] as FakeSocket;
    socket.accept();
    const before = socket.sent.length;
    c.publish('a/\u0000b', 'x');
    c.publish(`a/${'ش'.repeat(40_000)}`, 'x'); // 80k bytes > 2-byte length
    c.publishOnce('a/b', 'ش'.repeat(4_500_000)); // 9 MB of bytes, under the char cap
    c.publishVolatile('a/\u0000b', 'x');
    c.subscribe(`a/${'ش'.repeat(40_000)}`);
    expect(socket.sent.length).toBe(before);
    c.publish('a/b', 'x');
    expect(socket.sent.length).toBe(before + 1);
    c.close();
  });

  it('a cleaned logo with a refused scheme keeps the picked original', async () => {
    const picker = await import('../src/team/logoPicker');
    cleaner.result = 'https://example.com/clean.png';
    expect(await picker.pickTeamLogo()).toEqual({ ok: true, uri: 'blob:picked' });
    cleaner.result = '';
    expect(await picker.pickTeamLogo()).toEqual({ ok: true, uri: 'blob:picked' });
    cleaner.result = 'data:video/mp4;base64,AAAA';
    expect(await picker.pickTeamLogo()).toEqual({ ok: true, uri: 'blob:picked' });
  });

  it('chat parsers cap id/author/text and the page token', async () => {
    const yt = await import('../src/live/youtubeChat');
    const msg = yt.parseChatMessage({
      id: 'x'.repeat(201),
      snippet: { displayMessage: 'hi' },
    });
    expect(msg).toBeNull();
    const ok = yt.parseChatMessage({
      id: 'm1',
      snippet: { displayMessage: 'y'.repeat(900) },
      authorDetails: { displayName: 'A'.repeat(200) },
    });
    expect(ok?.text).toHaveLength(500);
    expect(ok?.author).toHaveLength(80);
    expect(yt.parseChatListPage({ items: [], nextPageToken: 't'.repeat(5000) }).nextPageToken).toBeUndefined();

    const fb = await import('../src/live/facebookChat');
    expect(fb.parseFbComment({ id: 'x'.repeat(201), message: 'hi' })).toBeNull();
    const fbOk = fb.parseFbComment({ id: 'm1', message: 'y'.repeat(900), from: { name: 'A'.repeat(200) } });
    expect(fbOk?.text).toHaveLength(500);
    expect(fbOk?.author).toHaveLength(80);
  });

  it('stored title/team/short collapse spaces; duplicate player/team names are numbered', async () => {
    const matches = await import('../src/store/matches');
    await matches.importStoredMatches([stored('m1') as never]);
    const m = matches.getMatch('m1');
    expect(m?.setup.title).toBe('Royal XI vs Royal XI');
    expect(m?.setup.teams[0].name).toBe('Royal XI');
    expect(m?.setup.teams[0].short).toBe('R XI');
    expect(m?.setup.teams[0].players.map((p) => p.name)).toEqual(['Ali Khan', 'ali khan 2']);
    expect(m?.setup.teams[1].name).toBe('royal xi 2');
  });

  it('a snapshot/card with duplicate player or team names (space/case) is rejected', async () => {
    const { isSnapshot, isCard } = await import('../src/live/sync');
    const now = Date.now();
    const snap = {
      v: 1, updatedAt: now, designId: 'broadcast', teamColours: ['#111', '#222'], events: [],
      setup: {
        id: 'm1', title: 'A v B', overs: 10, battingFirst: 0, rules,
        teams: [
          { name: 'A', short: 'A', players: [{ id: 'p1', name: 'Ali Khan' }, { id: 'p2', name: 'ali  khan' }] },
          { name: 'B', short: 'B', players: [{ id: 'p3', name: 'Zain' }] },
        ],
      },
    };
    expect(isSnapshot(snap)).toBe(false);
    const fixed = structuredClone(snap);
    (fixed.setup.teams[0]?.players[1] as { name: string }).name = 'Bilal';
    expect(isSnapshot(fixed)).toBe(true);
    (fixed.setup.teams[1] as { name: string }).name = ' a ';
    expect(isSnapshot(fixed)).toBe(false);

    const card = {
      v: 1, code: 'ABC234', title: 'A v A', score: '', overs: 10, updatedAt: now,
      teams: [
        { name: 'Royal XI', short: 'R', colour: '#111' },
        { name: 'royal  xi', short: 'R', colour: '#222' },
      ],
    };
    expect(isCard(card)).toBe(false);
  });

  it('tournament import collapses and numbers duplicate team names; pages reject duplicates', async () => {
    const tournaments = await import('../src/store/tournaments');
    await tournaments.importStoredTournaments([{
      id: 't1', name: 'Ramadan  Cup', overs: 10, createdAt: 1,
      teams: [
        { id: 'a', name: 'Royal  XI', short: 'R  XI' },
        { id: 'b', name: 'royal xi', short: 'RX' },
      ],
      fixtures: [{ id: 'f1', round: 1, home: 'a', away: 'b' }],
    } as never]);
    const t = tournaments.allTournaments()[0];
    expect(t?.name).toBe('Ramadan Cup');
    expect(t?.teams.map((x) => x.name)).toEqual(['Royal XI', 'royal xi 2']);
    expect(t?.teams[0]?.short).toBe('R XI');

    const { isTournamentPage } = await import('../src/live/tournamentPage');
    const page = {
      v: 1, kind: 'tournament', code: 'ABC234', name: 'Cup', overs: 10, format: 'league',
      series: false, results: [], fixtures: [], liveCodes: [], updatedAt: Date.now(),
      teams: [{ name: 'Royal XI', short: 'R' }, { name: 'royal  xi', short: 'R' }],
      tables: [{ group: null, rows: [
        { name: 'Royal XI', played: 0, won: 0, lost: 0, tied: 0, noResult: 0, points: 0, nrr: 0 },
        { name: 'ROYAL XI', played: 0, won: 0, lost: 0, tied: 0, noResult: 0, points: 0, nrr: 0 },
      ] }],
    };
    expect(isTournamentPage(page)).toBe(false);
    expect(isTournamentPage({ ...page, teams: [page.teams[0]], tables: [{ group: null, rows: [page.tables[0]?.rows[0]] }] })).toBe(true);

    const { isTeamPage } = await import('../src/live/teamPage');
    const teamPage = {
      v: 1, kind: 'team', code: 'ABC234', name: 'Royal XI', colour: '#111',
      record: { played: 0, won: 0, lost: 0, tied: 0, noResult: 0 },
      squad: ['Ali Khan', 'ali  khan'], players: [], results: [], fixtures: [],
      updatedAt: Date.now(),
    };
    expect(isTeamPage(teamPage)).toBe(false);
    expect(isTeamPage({ ...teamPage, squad: ['Ali Khan'] })).toBe(true);
  });

  it('an ad uri must match its kind; a space-prefixed legacy ticker still migrates', async () => {
    disk.set('cwm:broadcast-ads', JSON.stringify({
      tickerText: '  Live cricket match kelye rabta karen: 0300-0000000',
      ads: [
        { id: 'a1', name: 'x.png', kind: 'image', uri: 'data:video/mp4;base64,AAAA' },
        { id: 'a2', name: 'y.mp4', kind: 'video', uri: 'data:image/png;base64,AAAA' },
        { id: 'a3', name: 'z.png', kind: 'image', uri: 'data:image/png;base64,AAAA' },
      ],
    }));
    const ads = await import('../src/store/broadcastAds');
    await ads.loadBroadcastAds();
    expect(ads.getBroadcastAds().ads.map((a) => a.id)).toEqual(['a3']);
    expect(ads.getBroadcastAds().tickerText).toBe('Live cricket match');
  });

  it('voice clips: remote uris dropped on load, a __proto__ name survives', async () => {
    disk.set('voice-clips-v1', JSON.stringify({
      lines: { four: ['https://example.com/x.mp3', 'file:///doc/voice/a.m4a'] },
      names: { ['__proto__']: 'file:///doc/voice/p.m4a', ali: 'https://example.com/a.mp3' },
    }));
    const voice = await import('../src/store/voiceClips');
    voice.clipsNow();
    await vi.waitFor(() => expect(voice.clipsNow().lines.four).toEqual(['file:///doc/voice/a.m4a']));
    expect(voice.clipsNow().names['__proto__']).toBe('file:///doc/voice/p.m4a');
    expect(voice.clipsNow().names.ali).toBeUndefined();
  });

  it('player links whose names contain the old key separator do not collide', async () => {
    disk.set('cwm:player-links', JSON.stringify([
      { name: 'a|b', fromTeam: 'c', toTeam: 'd', at: 1 },
      { name: 'a', fromTeam: 'b|c', toTeam: 'd', at: 2 },
    ]));
    const links = await import('../src/team/playerLinks');
    await links.loadPlayerLinks();
    expect(links.allPlayerLinks()).toHaveLength(2);
  });

  it('camera orders keep one camera per role; a duplicate-id catalog still opens', async () => {
    const protocol = await import('../src/team/protocol');
    const keys = protocol.teamKeys('ABC234', 'ABCDEFGHJK');
    const wire = protocol.lockCam(keys, {
      urls: ['', ''], live: false, at: 1000,
      cameras: [
        { id: 'CAM-AAAAAA', role: 'main' },
        { id: 'CAM-BBBBBB', role: 'main' },
        { id: 'CAM-CCCCCC', role: 'second' },
      ],
    }, new Uint8Array(24));
    expect(protocol.openCam(keys, wire)?.cameras).toEqual([
      { id: 'CAM-AAAAAA', role: 'main' },
      { id: 'CAM-CCCCCC', role: 'second' },
    ]);
    const catalog = protocol.lockCameraAds(keys, {
      ads: [
        { id: 'a1', name: 'One', kind: 'image' },
        { id: 'a1', name: 'One again', kind: 'image' },
        { id: 'a2', name: 'Two', kind: 'video' },
      ],
      active: 'gone',
    }, new Uint8Array(24));
    expect(protocol.openCameraAds(keys, catalog)).toEqual({
      ads: [
        { id: 'a1', name: 'One', kind: 'image' },
        { id: 'a2', name: 'Two', kind: 'video' },
      ],
      active: null,
    });
  });

  it('viewer name collapses repeated spaces like player names', async () => {
    const role = await import('../src/store/role');
    await role.setMyName('  Ali   Khan ');
    expect(role.currentViewerPrefs().myName).toBe('Ali Khan');
  });
});
