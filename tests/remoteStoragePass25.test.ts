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
vi.mock('expo-crypto', () => ({ getRandomBytes: (n: number) => new Uint8Array(n).fill(7) }));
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

describe('remote/storage pass 25D', () => {
  it('a partial packet from a dead connection does not corrupt the reconnect', async () => {
    vi.useFakeTimers();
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
    vi.stubGlobal('WebSocket', FakeSocket);
    try {
      const { MqttClient } = await import('../src/live/mqtt');
      const messages: string[] = [];
      const c = new MqttClient({ url: 'wss://x', clientId: 't', onMessage: (_t, p) => messages.push(p) });
      const first = FakeSocket.all[0] as FakeSocket;
      first.accept();
      c.subscribe('t/state');
      // Half a PUBLISH packet, then the link dies mid-packet.
      first.onmessage?.({ data: Uint8Array.of(0x30, 20, 0, 7).buffer });
      first.onclose?.();
      expect(c.isSubscribed('t/state')).toBe(false);
      vi.advanceTimersByTime(1_000);
      const second = FakeSocket.all[1] as FakeSocket;
      second.accept();
      expect(c.isConnected).toBe(true);
      // A whole publish on the fresh connection is delivered, not swallowed.
      const topic = new TextEncoder().encode('t/state');
      const body = new Uint8Array(2 + topic.length + 2);
      body[1] = topic.length;
      body.set(topic, 2);
      body.set(new TextEncoder().encode('hi'), 2 + topic.length);
      const packet = new Uint8Array(2 + body.length);
      packet[0] = 0x30;
      packet[1] = body.length;
      packet.set(body, 2);
      second.onmessage?.({ data: packet.buffer });
      expect(messages).toEqual(['hi']);
      c.close();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('acks are signed and a forged ack does not verify', async () => {
    const { signAck, teamKeys, verifyAck } = await import('../src/team/protocol');
    const keys = teamKeys('ABC234', 'ABCDEFGHJK');
    const ack = signAck(keys, { n: 'n1', ok: true });
    expect(verifyAck(keys, ack)).toEqual({ n: 'n1', ok: true });
    expect(verifyAck(keys, { n: 'n1', ok: true })).toBeNull();
    expect(verifyAck(keys, { ...ack, ok: false })).toBeNull();
    expect(verifyAck(teamKeys('ABC234', 'ZZZZZZZZZZ'), ack)).toBeNull();
  });

  it('a match with a join secret never keeps a live code outside the join alphabet', async () => {
    const matches = await import('../src/store/matches');
    const { parseJoinCode } = await import('../src/team/protocol');
    await matches.importStoredMatches([{
      ...stored('m1', 'AB01IO'),
      team: { secret: 'ABCDEFGHJK', ownerRole: 'score' },
    } as never]);
    const m = matches.getMatch('m1');
    expect(m?.liveCode).not.toBe('AB01IO');
    expect(parseJoinCode(`${m?.liveCode ?? ''}-ABCDEFGHJK`)).not.toBeNull();
  });

  it('turning a second phone on mints a joinable code over an unjoinable one', async () => {
    const matches = await import('../src/store/matches');
    await matches.importStoredMatches([stored('m1', 'AB01IO') as never]);
    expect(matches.getMatch('m1')?.liveCode).toBe('AB01IO');
    await matches.setTeam('m1', { secret: 'ABCDEFGHJK', ownerRole: 'score' });
    const code = matches.getMatch('m1')?.liveCode ?? '';
    expect(/^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{6}$/.test(code)).toBe(true);
  });

  it('an ad re-uried before ads load keeps the swap after it', async () => {
    disk.set('cwm:broadcast-ads', JSON.stringify({
      ads: [
        { id: 'gone', name: 'Gone', kind: 'image', uri: 'file:///doc/broadcast-ads/gone.png', extra: 'x' },
        { id: 'kept', name: 'Kept', kind: 'image', uri: 'file:///doc/broadcast-ads/old.png' },
      ],
    }));
    const ads = await import('../src/store/broadcastAds');
    ads.updateBroadcastAdUri('kept', 'file:///doc/broadcast-ads/new.png');
    await ads.loadBroadcastAds();
    expect(ads.getBroadcastAds().ads.map((a) => a.id)).toEqual(['gone', 'kept']);
    expect(ads.getBroadcastAds().ads[0]).toEqual({ id: 'gone', name: 'Gone', kind: 'image', uri: 'file:///doc/broadcast-ads/gone.png' });
    expect(ads.getBroadcastAds().ads[1]?.uri).toBe('file:///doc/broadcast-ads/new.png');
  });

  it('remembered poll votes prune the oldest, not the newest', async () => {
    for (let i = 0; i < 50; i++) {
      disk.set(`cwm:pollvote:ABC234:poll-${String(i)}`, `1:${String(1000 + i)}`);
    }
    const poll = await import('../src/live/poll');
    await poll.saveMyVote('ABC234', 'poll-new', 0);
    expect(disk.has('cwm:pollvote:ABC234:poll-0')).toBe(false);
    expect(disk.has('cwm:pollvote:ABC234:poll-49')).toBe(true);
    expect(await poll.loadMyVote('ABC234', 'poll-new')).toBe(0);
  });

  it('imported tournaments and teams carry no extra fields into storage', async () => {
    const tournaments = await import('../src/store/tournaments');
    await tournaments.importStoredTournaments([{
      id: 'cup', name: 'Cup', overs: 10, createdAt: 5, secretExtra: 'nope',
      teams: [
        { id: 'a', name: 'A', short: 'A', extra: 1 },
        { id: 'b', name: 'B', short: 'B' },
      ],
      fixtures: [{ id: 'f1', round: 1, home: 'a', away: 'b', extra: 2 }],
    } as never]);
    const cup = tournaments.allTournaments()[0] as unknown as Record<string, unknown>;
    expect(cup.secretExtra).toBeUndefined();
    expect((cup.teams as Record<string, unknown>[])[0]?.extra).toBeUndefined();
    expect((cup.fixtures as Record<string, unknown>[])[0]?.extra).toBeUndefined();

    disk.set('cwm:teams', JSON.stringify([{
      id: 't1', name: 'Royal', colour: '#111111', players: ['Ali'], updatedAt: 5, secretExtra: 'nope',
    }]));
    const teams = await import('../src/team/teams');
    await teams.loadTeams();
    expect((teams.allTeams()[0] as unknown as Record<string, unknown>).secretExtra).toBeUndefined();
  });

  it('an imported poll carries no extra fields', async () => {
    const matches = await import('../src/store/matches');
    await matches.importStoredMatches([{
      ...stored('m1'),
      poll: {
        id: 'p1', question: 'Kaun?', options: ['A', 'B'], counts: [1, 2],
        status: 'open', startedAt: 1000, updatedAt: 2000, secretExtra: 'nope',
      },
    } as never]);
    const poll = matches.getMatch('m1')?.poll as unknown as Record<string, unknown>;
    expect(poll.secretExtra).toBeUndefined();
    expect(poll.counts).toEqual([1, 2]);
  });
});
