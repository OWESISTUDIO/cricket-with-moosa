import { beforeEach, describe, expect, it, vi } from 'vitest';

const { disk, deletedFiles, cleaner } = vi.hoisted(() => ({
  disk: new Map<string, string>(),
  deletedFiles: [] as string[],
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
    delete(): void { deletedFiles.push(this.uri); }
  },
  Paths: { document: {} },
}));
vi.mock('expo-image-picker', () => ({
  requestMediaLibraryPermissionsAsync: () => Promise.resolve({ granted: true }),
  launchImageLibraryAsync: () => Promise.resolve({ canceled: false, assets: [{ uri: 'blob:picked' }] }),
}));
vi.mock('../src/team/logoBgClean', () => ({
  cleanLogoBackground: () => Promise.resolve(cleaner.result),
}));

beforeEach(() => {
  disk.clear();
  deletedFiles.length = 0;
  cleaner.result = '';
  vi.resetModules();
  vi.unstubAllGlobals();
});

const rules = { ballsPerOver: 6, wideRuns: 1, noBallRuns: 1, freeHit: true, lastManStands: false };
const stored = (id: string) => ({
  setup: {
    id, title: 'A v B', overs: 10, battingFirst: 0 as const, rules,
    teams: [
      { name: 'A', short: 'A', players: [{ id: 'p1', name: 'Ali  Khan' }, { id: 'p2', name: 'Two' }] },
      { name: 'B', short: 'B', players: [{ id: 'p3', name: 'Zain' }] },
    ],
  },
  events: [], liveCode: 'ABC234', designId: 'broadcast',
  teamColours: ['#111111', '#222222'], createdAt: 1000, updatedAt: 2000,
  venue: '  Iqbal   Stadium ',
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

describe('remote/storage pass 28D', () => {
  it('chat merges collapse duplicate ids within a page and always cap', async () => {
    const yt = await import('../src/live/youtubeChat');
    const msg = (id: string) => ({ id, author: 'A', text: id, at: 1 });
    expect(yt.mergeChatMessages([], [msg('a'), msg('a'), msg('b')]).map((m) => m.id)).toEqual(['a', 'b']);
    const many = Array.from({ length: 105 }, (_, i) => msg(`m${String(i)}`));
    expect(yt.mergeChatMessages(many, [msg('m0')])).toHaveLength(100);

    const fb = await import('../src/live/facebookChat');
    expect(fb.mergeFbMessages([], [msg('a'), msg('a'), msg('b')]).map((m) => m.id)).toEqual(['a', 'b']);
    expect(fb.mergeFbMessages(many, [msg('m0')])).toHaveLength(100);
  });

  it('a poll snapshot with duplicate options (space/case variants) is rejected', async () => {
    const { isPollSnapshot } = await import('../src/live/sync');
    const now = Date.now();
    const poll = {
      id: 'p1', question: 'Kaun?', options: ['Ali Khan', 'ali  khan'], counts: [1, 2],
      status: 'open', startedAt: now, updatedAt: now,
    };
    expect(isPollSnapshot(poll)).toBe(false);
    expect(isPollSnapshot({ ...poll, options: ['Ali Khan', 'Zain'] })).toBe(true);
  });

  it('stored player names and venue collapse repeated spaces; updatePlayers refuses space-duplicates', async () => {
    const matches = await import('../src/store/matches');
    await matches.importStoredMatches([stored('m1') as never]);
    expect(matches.getMatch('m1')?.setup.teams[0].players[0]?.name).toBe('Ali Khan');
    expect(matches.getMatch('m1')?.venue).toBe('Iqbal Stadium');
    const problem = await matches.updatePlayers('m1', 0, [
      { id: 'p1', name: 'Ali Khan' },
      { id: 'p2', name: 'Ali  Khan' },
    ]);
    expect(problem).toBe('Two players have the same name.');
  });

  it('re-remembering a ground bumps it to the front instead of letting it age off the cap', async () => {
    disk.set('cwm:grounds', JSON.stringify(['New Ground', 'Iqbal Stadium', 'Old Ground']));
    const grounds = await import('../src/store/grounds');
    await grounds.rememberGround('iqbal  stadium');
    expect(await grounds.loadGrounds()).toEqual(['Iqbal Stadium', 'New Ground', 'Old Ground']);
  });

  it('mqtt subscribe refuses topics the broker would refuse, wildcards still work', async () => {
    FakeSocket.all = [];
    vi.stubGlobal('WebSocket', FakeSocket);
    const { MqttClient } = await import('../src/live/mqtt');
    const c = new MqttClient({ url: 'wss://x', clientId: 't' });
    c.subscribe('');
    c.subscribe('a/b#');
    c.subscribe('a/b+');
    c.subscribe('a/+/state');
    const socket = FakeSocket.all[0] as FakeSocket;
    socket.accept();
    expect(socket.sent.filter((b) => b[0] === 0x82)).toHaveLength(1);
    c.close();
  });

  it('a cleaned logo past the storage cap keeps the picked original', async () => {
    cleaner.result = `data:image/png;base64,${'A'.repeat(2_000_001)}`;
    const picker = await import('../src/team/logoPicker');
    expect(await picker.pickTeamLogo()).toEqual({ ok: true, uri: 'blob:picked' });
  });

  it('a cleaned ad uri load would refuse keeps the durable file', async () => {
    cleaner.result = 'https://example.com/clean.png';
    const ads = await import('../src/store/broadcastAds');
    await ads.loadBroadcastAds();
    await ads.addBroadcastAd({ name: 'sponsor.png', kind: 'image', uri: 'file:///picked.png' });
    const ad = ads.getBroadcastAds().ads[0];
    expect(ad?.uri.startsWith('file:///doc/broadcast-ads/')).toBe(true);
    expect(deletedFiles).not.toContain(ad?.uri);
  });

  it('a tournament page with duplicate live codes is rejected; name slug ignores repeated spaces', async () => {
    const { isTournamentPage } = await import('../src/live/tournamentPage');
    const page = {
      v: 1, kind: 'tournament', code: 'ABC234', name: 'Cup', overs: 10, format: 'league',
      series: false, teams: [], tables: [], results: [], fixtures: [],
      liveCodes: ['XYZ789', 'XYZ789'], updatedAt: Date.now(),
    };
    expect(isTournamentPage(page)).toBe(false);
    expect(isTournamentPage({ ...page, liveCodes: ['XYZ789'] })).toBe(true);

    const { nameSlug } = await import('../src/live/teamPage');
    expect(nameSlug('شاہین  الیون')).toBe(nameSlug('شاہین الیون'));
  });
});
