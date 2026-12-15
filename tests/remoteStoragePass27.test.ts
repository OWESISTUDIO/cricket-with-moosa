import { beforeEach, describe, expect, it, vi } from 'vitest';

const { disk, secure, deletedFiles, flags } = vi.hoisted(() => ({
  disk: new Map<string, string>(),
  secure: new Map<string, string>(),
  deletedFiles: [] as string[],
  flags: { failGet: false },
}));

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: (k: string) => flags.failGet ? Promise.reject(new Error('read failed')) : Promise.resolve(disk.get(k) ?? null),
    setItem: (k: string, v: string) => { disk.set(k, v); return Promise.resolve(); },
    getAllKeys: () => Promise.resolve([...disk.keys()]),
    multiGet: (keys: string[]) => Promise.resolve(keys.map((k) => [k, disk.get(k) ?? null])),
    removeItem: (k: string) => { disk.delete(k); return Promise.resolve(); },
  },
}));
vi.mock('react-native', () => ({ Platform: { OS: 'android' } }));
vi.mock('expo-crypto', () => ({ getRandomBytes: (n: number) => new Uint8Array(n).fill(7) }));
vi.mock('expo-application', () => ({ getAndroidId: () => '' }));
vi.mock('expo-secure-store', () => ({
  getItemAsync: (k: string) => Promise.resolve(secure.get(k) ?? null),
  setItemAsync: (k: string, v: string) => { secure.set(k, v); return Promise.resolve(); },
}));
vi.mock('expo-file-system', () => ({
  Directory: class { uri = 'file:///doc/broadcast-ads'; create(): void {} },
  File: class {
    uri = '';
    constructor(...args: unknown[]) { this.uri = typeof args[0] === 'string' ? args[0] : `file:///doc/broadcast-ads/${String(args[1])}`; }
    copy(): void {}
    delete(): void { deletedFiles.push(this.uri); }
  },
  Paths: { document: {} },
}));
vi.mock('../src/team/logoBgClean', () => ({
  cleanLogoBackground: () => Promise.resolve(`data:image/png;base64,${'A'.repeat(5000)}`),
}));

beforeEach(() => {
  disk.clear();
  secure.clear();
  deletedFiles.length = 0;
  flags.failGet = false;
  vi.resetModules();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const rules = { ballsPerOver: 6, wideRuns: 1, noBallRuns: 1, freeHit: true, lastManStands: false };
const stored = (id: string, liveCode = 'ABC234') => ({
  setup: {
    id, title: 'A v B', overs: 10, battingFirst: 0 as const, rules,
    teams: [
      { name: 'A', short: 'A', players: [{ id: 'p1', name: 'Ali' }, { id: 'p2', name: 'Two' }] },
      { name: 'B', short: 'B', players: [{ id: 'p3', name: 'Zain' }] },
    ],
  },
  events: [], liveCode, designId: 'broadcast',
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
  sentText(): string {
    return this.sent.map((b) => Buffer.from(b).toString('latin1')).join('|');
  }
}

describe('remote/storage pass 27D', () => {
  it('subscribing from the connected callback sends one SUBSCRIBE, not two', async () => {
    FakeSocket.all = [];
    vi.stubGlobal('WebSocket', FakeSocket);
    const { MqttClient } = await import('../src/live/mqtt');
    const c = new MqttClient({
      url: 'wss://x', clientId: 't',
      onStatus: (up) => { if (up) c.subscribe('t/state'); },
    });
    const socket = FakeSocket.all[0] as FakeSocket;
    socket.accept();
    expect(socket.sent.filter((b) => b[0] === 0x82)).toHaveLength(1);
    c.close();
  });

  it('a cleaned ad image past the reload cap keeps the durable file instead', async () => {
    const ads = await import('../src/store/broadcastAds');
    await ads.loadBroadcastAds();
    await ads.addBroadcastAd({ name: 'sponsor.png', kind: 'image', uri: 'file:///picked.png' });
    const ad = ads.getBroadcastAds().ads[0];
    expect(ad?.uri.startsWith('file:///doc/broadcast-ads/')).toBe(true);
    expect(ad?.uri.length).toBeLessThanOrEqual(4096);
    expect(deletedFiles).not.toContain(ad?.uri);
  });

  it('minting a joinable code moves an open poll vote inbox to the new code', async () => {
    FakeSocket.all = [];
    vi.stubGlobal('WebSocket', FakeSocket);
    const matches = await import('../src/store/matches');
    const poll = await import('../src/live/poll');
    await matches.importStoredMatches([stored('m1', 'AB01IO') as never]);
    expect(poll.startPoll('m1', 'Kaun jeetega?', ['A', 'B'])).toBeNull();
    await matches.setTeam('m1', { secret: 'ABCDEFGHJK', ownerRole: 'score' });
    const code = matches.getMatch('m1')?.liveCode;
    expect(code).toBeTruthy();
    expect(code).not.toBe('AB01IO');
    for (const s of FakeSocket.all) s.accept();
    const wire = FakeSocket.all.map((s) => s.sentText()).join('|');
    expect(wire).toContain(`cricketwithmoosa/v1/${String(code)}/poll-votes`);
  });

  it('a started match carries no planned day, and a time alone is no plan', async () => {
    const matches = await import('../src/store/matches');
    await matches.importStoredMatches([
      { ...stored('m1'), startedAt: 5000, scheduledDay: 1893456000000, scheduledTime: '17:30' } as never,
      { ...stored('m2'), scheduledTime: '17:30' } as never,
    ]);
    expect(matches.getMatch('m1')?.scheduledDay).toBeUndefined();
    expect(matches.getMatch('m1')?.scheduledTime).toBeUndefined();
    expect(matches.getMatch('m2')?.scheduledTime).toBeUndefined();
  });

  it('team page results are newest first, not title order', async () => {
    const { replay } = await import('../src/engine/replay');
    const { teamPageData } = await import('../src/live/teamPage');
    const finished = (id: string, title: string, runs: number) => replay({
      id, title, overs: 1, battingFirst: 0 as const, rules,
      teams: [
        { name: 'Alpha Aces', short: 'AA', players: [{ id: 'AA1', name: 'AA 1' }, { id: 'AA2', name: 'AA 2' }] },
        { name: 'Bravo Blasters', short: 'BB', players: [{ id: 'BB1', name: 'BB 1' }, { id: 'BB2', name: 'BB 2' }] },
      ],
    }, [
      { type: 'openers', striker: 'AA1', nonStriker: 'AA2', bowler: 'BB1' },
      { type: 'ball', runs }, { type: 'ball', runs: 0 }, { type: 'ball', runs: 0 },
      { type: 'ball', runs: 0 }, { type: 'ball', runs: 0 }, { type: 'ball', runs: 0 },
      { type: 'openers', striker: 'BB1', nonStriker: 'BB2', bowler: 'AA1' },
      { type: 'ball', runs: 0 }, { type: 'ball', runs: 0 }, { type: 'ball', runs: 0 },
      { type: 'ball', runs: 0 }, { type: 'ball', runs: 0 }, { type: 'ball', runs: 0 },
    ]);
    const team = { id: 't1', name: 'Alpha Aces', colour: '#111111', players: [], updatedAt: 1 };
    const states = [
      finished('newest', 'Aaa Cup', 6),
      ...Array.from({ length: 20 }, (_, i) => finished(`old-${String(i)}`, `Zzz Cup ${String(i)}`, 1)),
    ];
    const page = teamPageData(team as never, states as never);
    expect(page.results).toHaveLength(20);
    expect(page.results[0]).toContain('won by 6 runs');
  });

  it('a damaged secure stream-key copy does not destroy the good plain copy', async () => {
    secure.set('cwm:streamKeys', 'not json');
    disk.set('cwm:streamKeys', JSON.stringify({ youtube: 'plain-yt', facebook: 'plain-fb' }));
    const keys = await import('../src/store/streamKeys');
    expect(await keys.loadStreamKeys()).toEqual({ youtube: 'plain-yt', facebook: 'plain-fb' });
    expect(JSON.parse(secure.get('cwm:streamKeys') ?? '{}')).toEqual({ youtube: 'plain-yt', facebook: 'plain-fb' });
    expect(disk.has('cwm:streamKeys')).toBe(false);
  });

  it('player links and voice names keep the newest past their caps', async () => {
    disk.set('cwm:player-links', JSON.stringify(
      Array.from({ length: 1005 }, (_, i) => ({ name: `Player ${String(i)}`, fromTeam: 'A', toTeam: 'B', at: i })),
    ));
    const links = await import('../src/team/playerLinks');
    await links.loadPlayerLinks();
    expect(links.allPlayerLinks()).toHaveLength(1000);
    expect(links.allPlayerLinks()[0]?.name).toBe('Player 5');
    expect(links.allPlayerLinks().at(-1)?.name).toBe('Player 1004');

    disk.set('voice-clips-v1', JSON.stringify({
      lines: {},
      names: Object.fromEntries(Array.from({ length: 505 }, (_, i) => [`name ${String(i)}`, `file:///voice/n${String(i)}.m4a`])),
    }));
    const clips = await import('../src/store/voiceClips');
    clips.clipsNow();
    await new Promise((r) => setTimeout(r, 20));
    const names = Object.keys(clips.clipsNow().names);
    expect(names).toHaveLength(500);
    expect(names[0]).toBe('name 5');
    expect(names.at(-1)).toBe('name 504');
  });

  it('repeated spaces are one space in team search and poll options', async () => {
    const teams = await import('../src/team/teams');
    const list = [{ id: 't1', name: 'Royal XI', colour: '#111111', players: [], updatedAt: 1 }];
    expect(teams.filterTeams(list as never, 'royal  xi')).toHaveLength(1);

    const poll = await import('../src/live/poll');
    expect(typeof poll.cleanPollInput('Kaun  jeetega?', ['Ali  Khan', 'Ali Khan'])).toBe('string');
    expect(poll.cleanPollInput('Kaun  jeetega?', ['Ali  Khan', 'Zain'])).toEqual({
      question: 'Kaun jeetega?', options: ['Ali Khan', 'Zain'],
    });
  });

  it('fb relay duplicate ids collapse to the newest copy', async () => {
    const protocol = await import('../src/team/protocol');
    const snap = protocol.sanitizeFbChatRelaySnapshot({
      status: 'live', notice: null, at: 5,
      messages: [
        { id: 'm1', author: 'A', text: 'first', at: 1 },
        { id: 'm2', author: 'B', text: 'other', at: 2 },
        { id: 'm1', author: 'A', text: 'second', at: 3 },
      ],
    });
    expect(snap?.messages.map((m) => m.text)).toEqual(['other', 'second']);
  });

  it('backup import before any load reports duplicates as duplicates', async () => {
    const cup = {
      id: 'cup', name: 'Cup', overs: 10, createdAt: 5,
      teams: [{ id: 'a', name: 'A', short: 'A' }, { id: 'b', name: 'B', short: 'B' }],
      fixtures: [{ id: 'f1', round: 1, home: 'a', away: 'b' }],
    };
    disk.set('cwm:match:m1', JSON.stringify(stored('m1')));
    disk.set('cwm:tournaments', JSON.stringify([cup]));
    const backup = await import('../src/store/backup');
    const result = await backup.importBackup(JSON.stringify({
      kind: 'cricket-with-moosa-backup', v: 1, exportedAt: 1,
      matches: [stored('m1')], tournaments: [cup],
    }));
    expect(result.duplicateMatches).toBe(1);
    expect(result.duplicateTournaments).toBe(1);
    expect(result.skippedMatches).toBe(0);
    expect(result.skippedTournaments).toBe(0);
    expect(result.importedMatches).toBe(0);
    expect(result.importedTournaments).toBe(0);
  });
});
