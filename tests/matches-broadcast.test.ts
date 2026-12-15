import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { MatchSetup } from '../src/engine/types';

const disk = new Map<string, string>();
let failRemove = false;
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
      if (failRemove) return Promise.reject(new Error('remove failed'));
      disk.delete(k);
      return Promise.resolve();
    },
  },
}));

/** A stand-in WebSocket: the match store only needs its open/close to be observable. */
class FakeSocket {
  static all: FakeSocket[] = [];
  binaryType = '';
  sent: Uint8Array[] = [];
  closed = false;
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: ArrayBuffer }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(public url: string) {
    FakeSocket.all.push(this);
  }
  send(d: Uint8Array) {
    this.sent.push(d);
  }
  close() {
    this.closed = true;
  }
  /** Broker side: open the socket and accept the connection (CONNACK). */
  accept() {
    this.onopen?.();
    this.onmessage?.({ data: Uint8Array.of(0x20, 2, 0, 0).buffer });
  }
  /** The retained PUBLISH packets this socket was sent: { topic, payload }. */
  published() {
    const out: Array<{ topic: string; payload: string }> = [];
    const dec = new TextDecoder();
    for (const p of this.sent) {
      if ((p[0] ?? 0) >> 4 !== 3) continue;
      // Remaining length: varint from byte 1.
      let i = 1;
      let len = 0;
      let mult = 1;
      for (;;) {
        const b = p[i++] ?? 0;
        len += (b & 127) * mult;
        mult *= 128;
        if (!(b & 128)) break;
      }
      const topicLen = ((p[i] ?? 0) << 8) | (p[i + 1] ?? 0);
      const topic = dec.decode(p.subarray(i + 2, i + 2 + topicLen));
      const payload = dec.decode(p.subarray(i + 2 + topicLen, i + len));
      out.push({ topic, payload });
    }
    return out;
  }
}

const stateTopic = (code: string) => `cricketwithmoosa/v1/${code.toUpperCase()}/state`;
const publicTopic = (code: string) => `cricketwithmoosa/v1/public/${code.toUpperCase()}`;
const emptyPublish = (s: FakeSocket, topic: string) => s.published().some((p) => p.topic === topic && p.payload === '');

const publicLook: { designId: string; teamColours: [string, string]; public: boolean } = { designId: 'classic', teamColours: ['#000000', '#ffffff'], public: true };

const setup: MatchSetup = {
  id: 'm1',
  title: 'A vs B',
  teams: [
    { name: 'A', short: 'A', players: [{ id: 'A1', name: 'A1' }, { id: 'A2', name: 'A2' }] },
    { name: 'B', short: 'B', players: [{ id: 'B1', name: 'B1' }, { id: 'B2', name: 'B2' }] },
  ],
  overs: 1,
  battingFirst: 0,
  rules: { ballsPerOver: 6, wideRuns: 1, noBallRuns: 1, freeHit: true, lastManStands: false },
};

beforeEach(() => {
  disk.clear();
  failRemove = false;
  FakeSocket.all = [];
  vi.resetModules();
  vi.useFakeTimers();
  vi.stubGlobal('WebSocket', FakeSocket);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('broadcast closes the publisher when a match finishes', () => {
  it('keeps the publisher open while the match is live', async () => {
    const store = await import('../src/store/matches');
    const m = await store.createMatch(setup, { designId: 'classic', teamColours: ['#000000', '#ffffff'], public: true });
    expect(FakeSocket.all).toHaveLength(2); // one client per broker
    expect(FakeSocket.all.every((s) => !s.closed)).toBe(true);
    expect(await store.record(m.setup.id, { type: 'openers', striker: 'A1', nonStriker: 'A2', bowler: 'B1' })).toBeNull();
    expect(FakeSocket.all).toHaveLength(2);
    expect(FakeSocket.all.every((s) => !s.closed)).toBe(true);
  });

  it('closes the publisher after the final snapshot, and delete still works', async () => {
    const store = await import('../src/store/matches');
    const m = await store.createMatch(setup, { designId: 'classic', teamColours: ['#000000', '#ffffff'], public: true });
    expect(await store.record(m.setup.id, { type: 'openers', striker: 'A1', nonStriker: 'A2', bowler: 'B1' })).toBeNull();
    expect(await store.record(m.setup.id, { type: 'end-innings', reason: 'abandoned' })).toBeNull();
    const finished = store.getMatch(m.setup.id);
    expect(finished).toBeDefined();
    expect(store.stateOf(finished as NonNullable<typeof finished>).result).toEqual({ kind: 'abandoned' });
    expect(FakeSocket.all).toHaveLength(2);
    // Offline, the publisher waits for a connection (or the grace timeout) before closing,
    // so the final snapshot and card removal are not discarded with the queue.
    expect(FakeSocket.all.every((s) => !s.closed)).toBe(true);
    vi.advanceTimersByTime(10_000); // grace timeout
    expect(FakeSocket.all.every((s) => s.closed)).toBe(true);

    // A later save re-creates a publisher for the final state, then closes it again.
    await store.updateLook(m.setup.id, { designId: 'classic' });
    expect(FakeSocket.all).toHaveLength(4);
    vi.advanceTimersByTime(10_000);
    expect(FakeSocket.all.every((s) => s.closed)).toBe(true);

    // deleteMatch must still clear the stored record when no publisher is left.
    await store.deleteMatch(m.setup.id);
    expect(store.getMatch(m.setup.id)).toBeUndefined();
    expect(disk.has('cwm:match:m1')).toBe(false);
  });

  it('a finished match sends its final snapshot and card removal once the link comes back (B3)', async () => {
    const store = await import('../src/store/matches');
    const m = await store.createMatch(setup, publicLook);
    expect(await store.record(m.setup.id, { type: 'openers', striker: 'A1', nonStriker: 'A2', bowler: 'B1' })).toBeNull();
    expect(await store.record(m.setup.id, { type: 'end-innings', reason: 'abandoned' })).toBeNull();
    // Offline: the final snapshot and card removal are only queued, publisher still open.
    expect(FakeSocket.all.every((s) => !s.closed)).toBe(true);
    expect(FakeSocket.all.every((s) => s.published().length === 0)).toBe(true);
    for (const s of FakeSocket.all) s.accept();
    for (const s of FakeSocket.all) {
      expect(s.published().some((p) => p.topic === stateTopic(m.liveCode) && p.payload !== '')).toBe(true);
      expect(emptyPublish(s, publicTopic(m.liveCode))).toBe(true);
      expect(s.closed).toBe(true); // closed once the final publishes went out
    }
  });

  it('an edit after an offline finish supersedes the retiring publisher (B3)', async () => {
    const store = await import('../src/store/matches');
    const m = await store.createMatch(setup, publicLook);
    expect(await store.record(m.setup.id, { type: 'openers', striker: 'A1', nonStriker: 'A2', bowler: 'B1' })).toBeNull();
    expect(await store.record(m.setup.id, { type: 'end-innings', reason: 'abandoned' })).toBeNull();
    const oldSockets = [...FakeSocket.all];
    expect(oldSockets).toHaveLength(2);
    // A later save while still offline creates a fresh publisher; the retiring one's stale
    // queue is discarded instead of re-sent over the newer state (retained has no newest-wins).
    await store.updateLook(m.setup.id, { designId: 'classic' });
    expect(oldSockets.every((s) => s.closed)).toBe(true);
    const fresh = FakeSocket.all.slice(2);
    expect(fresh).toHaveLength(2);
    for (const s of FakeSocket.all) s.accept();
    expect(oldSockets.every((s) => s.published().length === 0)).toBe(true);
    for (const s of fresh) {
      expect(s.published().some((p) => p.topic === stateTopic(m.liveCode) && p.payload !== '')).toBe(true);
      expect(s.closed).toBe(true);
    }
  });

  it('offline delete clears the retained state once the link comes back (B3)', async () => {
    const store = await import('../src/store/matches');
    const m = await store.createMatch(setup, publicLook);
    expect(FakeSocket.all).toHaveLength(2);
    // Never connected: the delete's clears are only queued — the old close() discarded them.
    await store.deleteMatch(m.setup.id);
    expect(store.getMatch(m.setup.id)).toBeUndefined();
    expect(FakeSocket.all.every((s) => !s.closed)).toBe(true);
    expect(FakeSocket.all.every((s) => s.published().length === 0)).toBe(true);
    for (const s of FakeSocket.all) s.accept();
    for (const s of FakeSocket.all) {
      expect(emptyPublish(s, stateTopic(m.liveCode))).toBe(true);
      expect(emptyPublish(s, publicTopic(m.liveCode))).toBe(true);
      expect(s.closed).toBe(true);
    }
  });

  it('a planned match publishes its schedule, so an early viewer sees when it starts', async () => {
    const store = await import('../src/store/matches');
    const day = Date.now() + 24 * 60 * 60 * 1000;
    const m = await store.createMatch(setup, { ...publicLook, venue: 'National Cricket Ground', scheduledDay: day, scheduledTime: '17:30' });
    for (const s of FakeSocket.all) s.accept();
    for (const s of FakeSocket.all) {
      const state = s.published().find((p) => p.topic === stateTopic(m.liveCode));
      expect(state).toBeDefined();
      const snap = JSON.parse(state?.payload ?? '{}') as Record<string, unknown>;
      expect(snap.scheduledDay).toBe(day);
      expect(snap.scheduledTime).toBe('17:30');
      expect(snap.venue).toBe('National Cricket Ground');
    }
  });

  it('an unplanned match publishes no schedule fields', async () => {
    const store = await import('../src/store/matches');
    const m = await store.createMatch(setup, publicLook);
    for (const s of FakeSocket.all) s.accept();
    for (const s of FakeSocket.all) {
      const state = s.published().find((p) => p.topic === stateTopic(m.liveCode));
      expect(state).toBeDefined();
      const snap = JSON.parse(state?.payload ?? '{}') as Record<string, unknown>;
      expect(snap).not.toHaveProperty('scheduledDay');
      expect(snap).not.toHaveProperty('scheduledTime');
      expect(snap).not.toHaveProperty('venue');
    }
  });

  it('delete of a finished match clears the retained state with no publisher left (B2)', async () => {
    const store = await import('../src/store/matches');
    const m = await store.createMatch(setup, publicLook);
    expect(await store.record(m.setup.id, { type: 'openers', striker: 'A1', nonStriker: 'A2', bowler: 'B1' })).toBeNull();
    expect(await store.record(m.setup.id, { type: 'end-innings', reason: 'abandoned' })).toBeNull();
    // The finished match's publisher has closed (grace timeout) — as after an app restart,
    // there is no in-memory publisher left to clear anything.
    vi.advanceTimersByTime(10_000);
    expect(FakeSocket.all.every((s) => s.closed)).toBe(true);
    const before = FakeSocket.all.length;
    await store.deleteMatch(m.setup.id);
    expect(store.getMatch(m.setup.id)).toBeUndefined();
    // The delete created an ephemeral publisher solely for the clears.
    expect(FakeSocket.all.length).toBe(before + 2);
    const fresh = FakeSocket.all.slice(before);
    expect(fresh.every((s) => s.published().length === 0)).toBe(true);
    for (const s of fresh) s.accept();
    for (const s of fresh) {
      expect(emptyPublish(s, stateTopic(m.liveCode))).toBe(true);
      expect(emptyPublish(s, publicTopic(m.liveCode))).toBe(true);
      expect(s.closed).toBe(true);
    }
  });
});

describe('delete beside an in-flight write (pass 13D)', () => {
  it('a ball and a delete issued together leave no record or index entry', async () => {
    const store = await import('../src/store/matches');
    const m = await store.createMatch(setup, publicLook);
    const ball = store.record(m.setup.id, { type: 'openers', striker: 'A1', nonStriker: 'A2', bowler: 'B1' });
    const del = store.deleteMatch(m.setup.id);
    await Promise.all([ball, del]);
    expect(store.getMatch(m.setup.id)).toBeUndefined();
    expect(disk.has('cwm:match:m1')).toBe(false);
    expect(JSON.parse(disk.get('cwm:matches') ?? '[]')).not.toContain('m1');
  });
});

describe('mutation before the load lands (pass 14D)', () => {
  it('a create issued before loadMatches keeps the saved matches in the index', async () => {
    const saved = {
      setup: { ...setup, id: 'm0' }, events: [], liveCode: 'ABC123',
      designId: 'classic', teamColours: ['#000000', '#ffffff'],
      createdAt: 1, updatedAt: 1,
    };
    disk.set('cwm:match:m0', JSON.stringify(saved));
    disk.set('cwm:matches', JSON.stringify(['m0']));
    const store = await import('../src/store/matches');
    // No loadMatches() first: the create must wait for the load instead of
    // persisting an index that holds only itself.
    await store.createMatch(setup, publicLook);
    expect(store.getMatch('m0')).toBeDefined();
    expect(JSON.parse(disk.get('cwm:matches') ?? '[]')).toEqual(expect.arrayContaining(['m0', 'm1']));
  });

  it('a delete whose record removal fails still clears the index and warns', async () => {
    const store = await import('../src/store/matches');
    const m = await store.createMatch(setup, publicLook);
    failRemove = true;
    await store.deleteMatch(m.setup.id); // must not throw past the cleanup
    expect(store.getMatch(m.setup.id)).toBeUndefined();
    expect(JSON.parse(disk.get('cwm:matches') ?? '[]')).not.toContain('m1');
    expect(store.getPersistError()).not.toBeNull();
  });
});
