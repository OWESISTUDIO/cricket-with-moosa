import * as ed from '@noble/ed25519';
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

describe('remote/storage pass 26D', () => {
  it('a zero start stamp does not read as started in 1970', async () => {
    const matches = await import('../src/store/matches');
    await matches.importStoredMatches([{ ...stored('m1'), startedAt: 0, scheduledDay: 0 } as never]);
    expect(matches.getMatch('m1')?.startedAt).toBeUndefined();
    expect(matches.getMatch('m1')?.scheduledDay).toBeUndefined();
    await matches.startMatch('m1');
    expect(matches.getMatch('m1')?.startedAt).toBeGreaterThan(0);
  });

  it('minting a joinable code clears the old code even with no publisher in hand', async () => {
    FakeSocket.all = [];
    vi.stubGlobal('WebSocket', FakeSocket);
    const matches = await import('../src/store/matches');
    await matches.importStoredMatches([stored('m1', 'AB01IO') as never]);
    await matches.setTeam('m1', { secret: 'ABCDEFGHJK', ownerRole: 'score' });
    for (const s of FakeSocket.all) s.accept();
    const wire = FakeSocket.all.map((s) => s.sentText()).join('|');
    expect(wire).toContain('cricketwithmoosa/v1/AB01IO/state');
    expect(wire).toContain('cricketwithmoosa/v1/public/AB01IO');
  });

  it('teams and tournaments fall back to the backup when the main key is missing', async () => {
    disk.set('cwm:teams:backup', JSON.stringify([{ id: 't1', name: 'Royal', colour: '#111111', players: ['Ali'], updatedAt: 5 }]));
    const teams = await import('../src/team/teams');
    await teams.loadTeams();
    expect(teams.allTeams().map((t) => t.id)).toEqual(['t1']);

    disk.set('cwm:tournaments:backup', JSON.stringify([{
      id: 'cup', name: 'Cup', overs: 10, createdAt: 5,
      teams: [{ id: 'a', name: 'A', short: 'A' }, { id: 'b', name: 'B', short: 'B' }],
      fixtures: [{ id: 'f1', round: 1, home: 'a', away: 'b' }],
    }]));
    const tournaments = await import('../src/store/tournaments');
    await tournaments.loadTournaments();
    expect(tournaments.allTournaments().map((t) => t.id)).toEqual(['cup']);
  });

  it('a team or tournament deleted while storage was unreadable stays deleted', async () => {
    disk.set('cwm:teams', JSON.stringify([{ id: 't1', name: 'Royal', colour: '#111111', players: [], updatedAt: 5 }]));
    const teams = await import('../src/team/teams');
    flags.failGet = true;
    await teams.deleteTeam('t1');
    flags.failGet = false;
    await teams.loadTeams();
    expect(teams.allTeams()).toEqual([]);

    disk.set('cwm:tournaments', JSON.stringify([{
      id: 'cup', name: 'Cup', overs: 10, createdAt: 5,
      teams: [{ id: 'a', name: 'A', short: 'A' }, { id: 'b', name: 'B', short: 'B' }],
      fixtures: [],
    }]));
    const tournaments = await import('../src/store/tournaments');
    flags.failGet = true;
    await tournaments.deleteTournament('cup');
    flags.failGet = false;
    await tournaments.loadTournaments();
    expect(tournaments.allTournaments()).toEqual([]);
  });

  it('a shared ad file survives removing one of its ads', async () => {
    disk.set('cwm:broadcast-ads', JSON.stringify({
      ads: [
        { id: 'gone', name: 'Gone', kind: 'image', uri: 'file:///doc/broadcast-ads/gone.png' },
        { id: 'kept', name: 'Kept', kind: 'image', uri: 'file:///doc/broadcast-ads/shared.png' },
        { id: 'twin', name: 'Twin', kind: 'image', uri: 'file:///doc/broadcast-ads/shared.png' },
      ],
    }));
    const ads = await import('../src/store/broadcastAds');
    await ads.loadBroadcastAds();
    ads.removeBroadcastAd('gone');
    expect(ads.getBroadcastAds().ads.map((a) => a.id)).toEqual(['kept', 'twin']);
    ads.removeBroadcastAd('kept');
    expect(deletedFiles).not.toContain('file:///doc/broadcast-ads/shared.png');
    ads.removeBroadcastAd('twin');
    expect(deletedFiles).toContain('file:///doc/broadcast-ads/shared.png');
  });

  it('a damaged remembered vote is no vote, not a vote for option 0', async () => {
    disk.set('cwm:pollvote:ABC234:p1', '');
    disk.set('cwm:pollvote:ABC234:p2', 'x:123');
    disk.set('cwm:pollvote:ABC234:p3', '2:123');
    const poll = await import('../src/live/poll');
    expect(await poll.loadMyVote('ABC234', 'p1')).toBeNull();
    expect(await poll.loadMyVote('ABC234', 'p2')).toBeNull();
    expect(await poll.loadMyVote('ABC234', 'p3')).toBe(2);
  });

  it('voice lines keep the newest 200 on reload', async () => {
    disk.set('voice-clips-v1', JSON.stringify({
      lines: { six: Array.from({ length: 250 }, (_, i) => `file:///voice/u${String(i)}.m4a`) },
      names: {},
    }));
    const clips = await import('../src/store/voiceClips');
    clips.clipsNow();
    await new Promise((r) => setTimeout(r, 20));
    const six = clips.clipsNow().lines.six ?? [];
    expect(six).toHaveLength(200);
    expect(six[0]).toContain('u50');
    expect(six[199]).toContain('u249');
  });

  it('followed tournaments keep the newest 100 and never duplicate a blind follow', async () => {
    disk.set('cwm:viewer', JSON.stringify({
      followTournaments: Array.from({ length: 150 }, (_, i) => `C${String(i).padStart(5, '0')}`),
    }));
    const role = await import('../src/store/role');
    await role.loadViewerPrefs();
    const follows = role.currentViewerPrefs().followTournaments;
    expect(follows).toHaveLength(100);
    expect(follows[0]).toBe('C00050');

    vi.resetModules();
    disk.clear();
    const role2 = await import('../src/store/role');
    flags.failGet = true;
    await role2.setFollowTournament('ABC234', true);
    await role2.setFollowTournament('ABC234', true);
    expect(role2.currentViewerPrefs().followTournaments).toEqual(['ABC234']);
  });

  it('a plain stream-key copy beside the secure one is removed', async () => {
    secure.set('cwm:streamKeys', JSON.stringify({ youtube: 'secure-yt', facebook: '' }));
    disk.set('cwm:streamKeys', JSON.stringify({ youtube: 'plain-yt', facebook: '' }));
    const keys = await import('../src/store/streamKeys');
    expect((await keys.loadStreamKeys()).youtube).toBe('secure-yt');
    expect(disk.has('cwm:streamKeys')).toBe(false);
  });

  it('concurrent first device-code calls mint one install id', async () => {
    const license = await import('../src/pro/license');
    const [a, b] = await Promise.all([license.deviceCode(), license.deviceCode()]);
    expect(a).toBe(b);
    expect(await license.deviceCode()).toBe(a);
  });

  it('teams from matches merge across repeated spaces', async () => {
    const { teamsFromMatches } = await import('../src/team/myTeams');
    const match = (name: string, player: string, updatedAt: number) => ({
      setup: { id: `m${String(updatedAt)}`, title: 'x', teams: [
        { name, short: 'R', players: [{ id: 'p1', name: player }] },
        { name: 'Other', short: 'O', players: [] },
      ] },
      teamColours: ['#111111', '#222222'], updatedAt,
    });
    const teams = teamsFromMatches([
      match('Royal  XI', 'Ali  Khan', 2),
      match('Royal XI', 'Ali Khan', 1),
    ] as never);
    const royal = teams.filter((t) => t.name.startsWith('Royal'));
    expect(royal).toHaveLength(1);
    expect(royal[0]?.players).toEqual(['Ali Khan']);
  });

  it('fb relay keeps valid lines behind damaged ones, and held cam orders survive an id switch', async () => {
    const protocol = await import('../src/team/protocol');
    const valid = Array.from({ length: 10 }, (_, i) => ({ id: `m${String(i)}`, author: 'A', text: `hi ${String(i)}`, at: 1 }));
    const damaged = Array.from({ length: 50 }, () => ({ id: '', author: 'A', text: '', at: 1 }));
    const snap = protocol.sanitizeFbChatRelaySnapshot({ status: 'live', notice: null, messages: [...valid, ...damaged], at: 5 });
    expect(snap?.messages).toHaveLength(10);

    const gate = new protocol.CamOrderGate();
    const order = (forCamera: string, at: number) => ({ urls: ['', ''] as [string, string], live: false, at, forCamera });
    gate.accept(order('cam1', 1));
    gate.accept(order('cam2', 2));
    expect(gate.setCameraId('cam1')?.at).toBe(1);
    expect(gate.setCameraId('cam2')?.at).toBe(2);
  });

  it('a duplicate subscribe sends once and an empty SUBACK is a refusal', async () => {
    FakeSocket.all = [];
    vi.stubGlobal('WebSocket', FakeSocket);
    const { MqttClient } = await import('../src/live/mqtt');
    const failed: string[] = [];
    const c = new MqttClient({ url: 'wss://x', clientId: 't', onSubscribeFailed: (t) => failed.push(t) });
    const socket = FakeSocket.all[0] as FakeSocket;
    socket.accept();
    c.subscribe('t/state');
    c.subscribe('t/state');
    const subscribes = socket.sent.filter((b) => b[0] === 0x82);
    expect(subscribes).toHaveLength(1);
    // SUBACK for packet 1 with no granted QoS at all.
    socket.onmessage?.({ data: Uint8Array.of(0x90, 2, 0, 1).buffer });
    expect(c.isSubscribed('t/state')).toBe(false);
    expect(failed).toEqual(['t/state']);
    c.close();
  });

  it('a signed but malformed pro config is refused, extras stripped from a good one', async () => {
    const { readSigned } = await import('../src/pro/config');
    const priv = ed.utils.randomPrivateKey();
    const pub = Buffer.from(ed.getPublicKey(priv)).toString('hex');
    const b64url = (b: Uint8Array) => Buffer.from(b).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    const signed = (cfg: unknown) => {
      const c = JSON.stringify(cfg);
      return JSON.stringify({ c, s: b64url(ed.sign(new TextEncoder().encode(c), priv)) });
    };
    expect(readSigned(signed({ v: 1, issued: 5, plans: [null], pay: {} }), pub)).toBeNull();
    expect(readSigned(signed({ v: 1, issued: -1, plans: [], pay: {} }), pub)).toBeNull();
    const good = readSigned(signed({
      v: 1, issued: 5, plans: [{ days: 30, price: 'Rs 700', label: '1 month', extra: 1 }],
      pay: { jazzcash: '0300', secretExtra: 'nope' }, secretExtra: 'nope',
    }), pub) as unknown as Record<string, unknown>;
    expect(good.secretExtra).toBeUndefined();
    expect((good.plans as Record<string, unknown>[])[0]?.extra).toBeUndefined();
    expect((good.pay as Record<string, unknown>).secretExtra).toBeUndefined();
  });

  it('unpublishing a team page clears both retained topics', async () => {
    FakeSocket.all = [];
    vi.stubGlobal('WebSocket', FakeSocket);
    const { unpublishTeamPage, teamCodeFor } = await import('../src/live/teamPage');
    const team = { id: 't1', name: 'Royal XI' };
    unpublishTeamPage(team);
    for (const s of FakeSocket.all) s.accept();
    const wire = FakeSocket.all.map((s) => s.sentText()).join('|');
    expect(wire).toContain(`cricketwithmoosa/v1/team/${teamCodeFor(team)}`);
    expect(wire).toContain('cricketwithmoosa/v1/teambyname/royal-xi');
  });
});
