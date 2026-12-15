import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { MatchSetup } from '../src/engine/types';

const { disk, writeState } = vi.hoisted(() => ({
  disk: new Map<string, string>(),
  writeState: { fail: false, failMultiGetOnce: false },
}));

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: (k: string) => Promise.resolve(disk.get(k) ?? null),
    setItem: (k: string, v: string) => {
      if (writeState.fail) return Promise.reject(new Error('storage full'));
      disk.set(k, v);
      return Promise.resolve();
    },
    getAllKeys: () => Promise.resolve([...disk.keys()]),
    multiGet: (keys: string[]) => {
      if (writeState.failMultiGetOnce) {
        writeState.failMultiGetOnce = false;
        return Promise.reject(new Error('read failed'));
      }
      return Promise.resolve(keys.map((k) => [k, disk.get(k) ?? null]));
    },
    removeItem: (k: string) => {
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
}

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
  writeState.fail = false;
  writeState.failMultiGetOnce = false;
  FakeSocket.all = [];
  vi.resetModules();
  vi.useFakeTimers();
  vi.stubGlobal('WebSocket', FakeSocket);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function startMatch() {
  const store = await import('../src/store/matches');
  const m = await store.createMatch(setup, { designId: 'classic', teamColours: ['#000000', '#ffffff'] });
  expect(await store.record(m.setup.id, { type: 'openers', striker: 'A1', nonStriker: 'A2', bowler: 'B1' })).toBeNull();
  return { store, id: m.setup.id };
}

describe('serialised saves (#8)', () => {
  it('two record() calls fired together both land — no ball is lost', async () => {
    const { store, id } = await startMatch();
    const [first, second] = await Promise.all([
      store.record(id, { type: 'ball', runs: 1 }),
      store.record(id, { type: 'ball', runs: 2 }),
    ]);
    expect(first).toBeNull();
    expect(second).toBeNull();
    const saved = store.getMatch(id);
    expect(saved?.events).toHaveLength(3);
    expect(saved?.events.slice(1)).toEqual([
      { type: 'ball', runs: 1 },
      { type: 'ball', runs: 2 },
    ]);
  });

  it('a queued record still returns its problem string to the caller', async () => {
    const store = await import('../src/store/matches');
    const m = await store.createMatch(setup, { designId: 'classic', teamColours: ['#000000', '#ffffff'] });
    // No openers yet, so a ball is not allowed — the reason must come back, not null.
    const problem = await store.record(m.setup.id, { type: 'ball', runs: 1 });
    expect(problem).toEqual(expect.any(String));
    expect(store.getMatch(m.setup.id)?.events).toHaveLength(0);
  });
});

describe('scheduled matches (Create Match wizard)', () => {
  it('createMatch keeps the venue and planned day/time it was given', async () => {
    const store = await import('../src/store/matches');
    const m = await store.createMatch(setup, {
      designId: 'classic',
      teamColours: ['#000000', '#ffffff'],
      venue: 'National Cricket Ground',
      scheduledDay: 1_800_000_000_000,
      scheduledTime: '17:30',
    });
    expect(m.venue).toBe('National Cricket Ground');
    expect(m.scheduledDay).toBe(1_800_000_000_000);
    expect(m.scheduledTime).toBe('17:30');
    expect(m.startedAt).toBeUndefined();
  });

  it('startMatch stamps the start and drops the planned day — the day becomes today', async () => {
    const store = await import('../src/store/matches');
    const m = await store.createMatch(setup, {
      designId: 'classic',
      teamColours: ['#000000', '#ffffff'],
      scheduledDay: 1_800_000_000_000,
      scheduledTime: '17:30',
    });
    await store.startMatch(m.setup.id);
    const started = store.getMatch(m.setup.id);
    expect(started?.startedAt).toEqual(expect.any(Number));
    expect(started?.scheduledDay).toBeUndefined();
    expect(started?.scheduledTime).toBeUndefined();
    // Starting again changes nothing.
    await store.startMatch(m.setup.id);
    expect(store.getMatch(m.setup.id)?.startedAt).toBe(started?.startedAt);
  });

  it('the first ball starts a scheduled match even without Start Now', async () => {
    const store = await import('../src/store/matches');
    const m = await store.createMatch(setup, {
      designId: 'classic',
      teamColours: ['#000000', '#ffffff'],
      scheduledDay: 1_800_000_000_000,
    });
    expect(await store.record(m.setup.id, { type: 'openers', striker: 'A1', nonStriker: 'A2', bowler: 'B1' })).toBeNull();
    const after = store.getMatch(m.setup.id);
    expect(after?.startedAt).toEqual(expect.any(Number));
    expect(after?.scheduledDay).toBeUndefined();
  });
});

describe('persist failure reaches the scorer (#8)', () => {
  it('a failed save sets the persist error, and the next good save clears it', async () => {
    const { store, id } = await startMatch();
    expect(store.getPersistError()).toBeNull();

    writeState.fail = true;
    // The ball is still scored in memory; only the on-phone save failed.
    expect(await store.record(id, { type: 'ball', runs: 1 })).toBeNull();
    expect(store.getMatch(id)?.events).toHaveLength(2);
    expect(store.getPersistError()).toBe('Score not saved on this phone — check storage, then try again');

    writeState.fail = false;
    expect(await store.record(id, { type: 'ball', runs: 2 })).toBeNull();
    expect(store.getPersistError()).toBeNull();
    expect(disk.get('cwm:match:m1')).toContain('"runs":2');
  });
});

describe('index write after a failed load (pass 15D)', () => {
  it('creating a match does not truncate the index and orphan saved matches', async () => {
    // A saved match already on disk; the load read fails once, so the
    // queued create runs in memory with an empty store.
    disk.set('cwm:matches', JSON.stringify(['old1']));
    disk.set('cwm:match:old1', JSON.stringify({ setup: { ...setup, id: 'old1' }, events: [] }));
    writeState.failMultiGetOnce = true;
    const store = await import('../src/store/matches');
    const m = await store.createMatch(setup, { designId: 'classic', teamColours: ['#000000', '#ffffff'] });
    const index = JSON.parse(disk.get('cwm:matches') ?? '[]') as string[];
    expect(index).toContain('old1');
    expect(index).toContain(m.setup.id);
  });
});

describe('remote base check inside the write queue (pass 16D)', () => {
  it('refuses an old ball and undo after a same-count replacement', async () => {
    const { store, id } = await startMatch();
    await store.record(id, { type:'ball', runs:1 });
    const old = store.scoreRevision(store.getMatch(id)!.events);
    await store.undo(id);
    await store.record(id, { type:'ball', runs:4 });
    expect(await store.undoIfBase(id,2,old)).toContain('score changed');
    expect(await store.recordIfBase(id,{type:'ball', runs:6},2,old)).toContain('score changed');
    const current = store.scoreRevision(store.getMatch(id)!.events);
    expect(await store.undoIfBase(id,2,current)).toBeNull();
  });

  it('two same-base balls issued together record only one', async () => {
    const { store, id } = await startMatch(); // openers recorded: count = 1
    // Both helpers saw count 1 and tapped together (one MQTT drain): the
    // second must be refused as stale, not stacked as a second ball.
    const [first, second] = await Promise.all([
      store.recordIfBase(id, { type: 'ball', runs: 1 }, 1),
      store.recordIfBase(id, { type: 'ball', runs: 1 }, 1),
    ]);
    expect(first).toBeNull();
    expect(second).toBe('The score changed just now. Check it and tap again.');
    expect(store.getMatch(id)?.events).toHaveLength(2);
  });

  it('two same-base undos issued together undo only one ball', async () => {
    const { store, id } = await startMatch();
    expect(await store.record(id, { type: 'ball', runs: 1 })).toBeNull();
    expect(await store.record(id, { type: 'ball', runs: 2 })).toBeNull(); // count = 3
    const [first, second] = await Promise.all([store.undoIfBase(id, 3), store.undoIfBase(id, 3)]);
    expect(first).toBeNull();
    expect(second).toBe('The score changed just now. Check it and tap again.');
    expect(store.getMatch(id)?.events).toHaveLength(2);
  });
});
