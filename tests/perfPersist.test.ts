import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { MatchSetup } from '../src/engine/types';

/**
 * Perf regression pins (2026-12-25): a ball must not wait for the
 * previous ball's AsyncStorage write, fast taps coalesce latest-wins,
 * the id index is not rewritten when ids did not change, and a delete
 * can never be overtaken by a queued background save. The scoring
 * panel's history/gridKey memoisation is pinned by source, the house
 * style for render-path work no hook renderer can reach here.
 */

const { disk, writes, gate } = vi.hoisted(() => ({
  disk: new Map<string, string>(),
  writes: [] as { key: string; value: string }[],
  gate: { blocked: false, fail: false, waiters: [] as (() => void)[] },
}));

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: (k: string) => Promise.resolve(disk.get(k) ?? null),
    setItem: (k: string, v: string) => {
      writes.push({ key: k, value: v });
      if (gate.fail) return Promise.reject(new Error('storage full'));
      if (gate.blocked) {
        return new Promise<void>((resolve) => {
          gate.waiters.push(() => {
            disk.set(k, v);
            resolve();
          });
        });
      }
      disk.set(k, v);
      return Promise.resolve();
    },
    getAllKeys: () => Promise.resolve([...disk.keys()]),
    multiGet: (keys: string[]) => Promise.resolve(keys.map((k) => [k, disk.get(k) ?? null])),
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

const setupFor = (id: string): MatchSetup => ({
  id,
  title: 'A vs B',
  teams: [
    { name: 'A', short: 'A', players: [{ id: 'A1', name: 'A1' }, { id: 'A2', name: 'A2' }] },
    { name: 'B', short: 'B', players: [{ id: 'B1', name: 'B1' }, { id: 'B2', name: 'B2' }] },
  ],
  overs: 5,
  battingFirst: 0,
  rules: { ballsPerOver: 6, wideRuns: 1, noBallRuns: 1, freeHit: true, lastManStands: false },
});

const flush = async () => {
  for (let i = 0; i < 40; i++) await Promise.resolve();
};

const releaseGate = () => {
  gate.blocked = false;
  for (const release of gate.waiters.splice(0)) release();
};

beforeEach(() => {
  disk.clear();
  writes.length = 0;
  gate.blocked = false;
  gate.fail = false;
  gate.waiters.length = 0;
  FakeSocket.all = [];
  vi.resetModules();
  vi.useFakeTimers();
  vi.stubGlobal('WebSocket', FakeSocket);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function startMatch(id = 'm1') {
  const store = await import('../src/store/matches');
  const m = await store.createMatch(setupFor(id), { designId: 'classic', teamColours: ['#000000', '#ffffff'] });
  expect(await store.record(m.setup.id, { type: 'openers', striker: 'A1', nonStriker: 'A2', bowler: 'B1' })).toBeNull();
  await flush();
  return { store, id: m.setup.id };
}

describe('background persist (perf)', () => {
  it('a ball does not wait for the previous write, and fast taps coalesce latest-wins', async () => {
    const { store, id } = await startMatch();
    const writesBefore = writes.length;

    gate.blocked = true;
    // Each record resolves while storage is still blocked: the queue
    // serialises in-memory state only.
    expect(await store.record(id, { type: 'ball', runs: 1 })).toBeNull();
    expect(await store.record(id, { type: 'ball', runs: 2 })).toBeNull();
    expect(await store.record(id, { type: 'ball', runs: 3 })).toBeNull();
    expect(store.getMatch(id)?.events).toHaveLength(4);

    // The first write started immediately (same tick as its ball);
    // balls 2 and 3 coalesced into one queued latest state.
    const started = writes.slice(writesBefore).filter((w) => w.key === `cwm:match:${id}`);
    expect(started).toHaveLength(1);
    expect(JSON.parse(started[0]!.value).events).toHaveLength(2);

    releaseGate();
    await flush();

    // Two record writes total for three balls, and the intermediate
    // two-ball state was never written; disk holds the latest.
    const landed = writes.slice(writesBefore).filter((w) => w.key === `cwm:match:${id}`);
    expect(landed.map((w) => JSON.parse(w.value).events.length)).toEqual([2, 4]);
    expect(JSON.parse(disk.get(`cwm:match:${id}`)!).events).toHaveLength(4);
    expect(store.getPersistError()).toBeNull();
  });

  it('the id index is written once, not on every ball', async () => {
    const { store, id } = await startMatch();
    const indexWrites = () => writes.filter((w) => w.key === 'cwm:matches').length;
    expect(indexWrites()).toBe(1); // the create

    await store.record(id, { type: 'ball', runs: 1 });
    await store.record(id, { type: 'ball', runs: 2 });
    await store.undo(id);
    await flush();
    expect(indexWrites()).toBe(1); // ids never changed

    const second = await store.createMatch(setupFor('m2'), { designId: 'classic', teamColours: ['#000000', '#ffffff'] });
    await flush();
    expect(indexWrites()).toBe(2);
    expect(JSON.parse(disk.get('cwm:matches')!)).toEqual(expect.arrayContaining([id, second.setup.id]));

    await store.deleteMatch(second.setup.id);
    await flush();
    expect(indexWrites()).toBe(3);
    expect(JSON.parse(disk.get('cwm:matches')!)).toEqual([id]);
  });

  it('a delete is never overtaken by a queued background save', async () => {
    const { store, id } = await startMatch();

    gate.blocked = true;
    await store.record(id, { type: 'ball', runs: 1 }); // write in flight, blocked
    await store.record(id, { type: 'ball', runs: 2 }); // queued latest state
    const deleting = store.deleteMatch(id);
    await flush(); // delete runs, drops the queued save, queues removal behind the in-flight write
    releaseGate();
    await deleting;
    await flush();

    expect(store.getMatch(id)).toBeUndefined();
    expect(disk.get(`cwm:match:${id}`)).toBeUndefined();
    expect(JSON.parse(disk.get('cwm:matches')!)).toEqual([]);
  });

  it('a failed background write still warns the scorer, and the next good one clears it', async () => {
    const { store, id } = await startMatch();

    gate.fail = true;
    expect(await store.record(id, { type: 'ball', runs: 1 })).toBeNull();
    await flush();
    expect(store.getPersistError()).toBe('Score not saved on this phone — check storage, then try again');
    expect(store.getMatch(id)?.events).toHaveLength(2); // scored in memory regardless

    gate.fail = false;
    expect(await store.record(id, { type: 'ball', runs: 2 })).toBeNull();
    await flush();
    expect(store.getPersistError()).toBeNull();
    expect(JSON.parse(disk.get(`cwm:match:${id}`)!).events).toHaveLength(3);
  });
});

describe('render-path memoisation pins (perf)', () => {
  const read = (path: string) => readFileSync(join(__dirname, '..', path), 'utf8');

  it('ScoringPanel history is memoised on other matches, not rescanned per ball', () => {
    const panel = read('src/scoring/ScoringPanel.tsx');
    expect(panel).toContain('const otherStates = useMemo(');
    expect(panel).toContain('const h2h = useMemo(() => headToHead(team0Name, team1Name, otherStates)');
    expect(panel).toContain('historyCacheFor(otherStates)');
    expect(panel).toContain('const currentPair = useMemo(');
    // The old per-render scans are gone.
    expect(panel).not.toContain('matchup(sName, bName, [...otherStates, state])');
    expect(panel).not.toContain('formLine(batsmanForm(name(id), batting.name, otherStates))');
  });

  it('gridKey hashes the other-matches part once per change, stamp inputs intact', () => {
    const panel = read('src/scoring/ScoringPanel.tsx');
    const key = panel.slice(panel.indexOf('const gridKey'), panel.indexOf('useEffect(() => { lastBallAt.current = Date.now(); }, [gridKey]);'));
    expect(key).toContain('otherGridKeys.get(otherStates)');
    expect(key).toContain('otherStates.map');
    expect(key).toContain('inn.lastOverBowler');
    expect(key).toContain('pairNow.m.balls');
  });

  it('store hooks cache the sorted list and select the single match', () => {
    const store = read('src/store/matches.ts');
    expect(store).toContain('let sortedCache');
    expect(store).toContain('return useSyncExternalStore(subscribe, sortedMatches);');
    expect(store).toContain('matches.get(cid)');
    expect(store).toContain('function schedulePersist(m: StoredMatch): void');
    expect(store).toContain('if (json === lastIndexJson) return;');
  });
});
