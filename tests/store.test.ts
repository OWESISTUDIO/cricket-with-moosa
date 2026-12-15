import { beforeEach, describe, expect, it, vi } from 'vitest';

const disk = new Map<string, string>();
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
      disk.delete(k);
      return Promise.resolve();
    },
  },
}));

const team = (p: string) => ({ name: p, short: p, players: [{ id: `${p}1`, name: `${p}1` }, { id: `${p}2`, name: `${p}2` }] });
const record = (id: string) =>
  JSON.stringify({
    setup: { id, title: id, teams: [team('A'), team('B')], overs: 1, battingFirst: 0, rules: {} },
    events: [],
    liveCode: 'ABC123',
    designId: 'classic',
    teamColours: ['#000000', '#ffffff'],
    createdAt: 1,
    updatedAt: 1,
  });

beforeEach(() => {
  disk.clear();
  vi.resetModules();
});

describe('loading saved matches', () => {
  it('skips a damaged or half-written record and keeps the rest', async () => {
    disk.set('cwm:matches', JSON.stringify(['m1', 'm2', 'm3', 'gone']));
    disk.set('cwm:match:m1', record('m1'));
    disk.set('cwm:match:m2', '{not json');
    disk.set('cwm:match:m3', JSON.stringify({ setup: { id: 'm3' } }));
    const store = await import('../src/store/matches');
    await store.loadMatches();
    const seen: string[] = [];
    for (const id of ['m1', 'm2', 'm3', 'gone']) if (store.getMatch(id)) seen.push(id);
    expect(seen).toEqual(['m1']);
  });

  it('a damaged index does not hide the matches: they are found by their keys', async () => {
    disk.set('cwm:matches', '[oops');
    disk.set('cwm:match:m1', record('m1'));
    disk.set('cwm:match:m2', record('m2'));
    const store = await import('../src/store/matches');
    await store.loadMatches();
    expect(['m1', 'm2'].map((id) => Boolean(store.getMatch(id)))).toEqual([true, true]);
  });
});

describe('creating a tournament', () => {
  it('rejects an empty name, one team, blank or duplicate team names, and overs outside 1-100', async () => {
    const store = await import('../src/store/tournaments');
    await expect(store.createTournament('Cup', 5, ['A'])).rejects.toThrow(/at least two teams/);
    await expect(store.createTournament('Cup', 5, ['A', ' ', 'B'])).rejects.toThrow(/name/);
    await expect(store.createTournament('Cup', 5, ['A', 'a'])).rejects.toThrow(/different/);
    await expect(store.createTournament('Cup', 5, ['A', ' A  ', 'B'])).rejects.toThrow(/different/);
    await expect(store.createTournament('Cup', 0, ['A', 'B'])).rejects.toThrow(/Overs/);
    await expect(store.createTournament('Cup', 101, ['A', 'B'])).rejects.toThrow(/Overs/);
    await expect(store.createTournament('  ', 5, ['A', 'B'])).rejects.toThrow(/name/);
  });

  it('creates a round robin for valid teams', async () => {
    const store = await import('../src/store/tournaments');
    const t = await store.createTournament('Cup', 5, ['Alpha', 'Beta', 'Gamma']);
    expect(t.teams).toHaveLength(3);
    expect(t.fixtures).toHaveLength(3);
    expect(t.overs).toBe(5);
  });
});

describe('loading saved tournaments', () => {
  it('sets unreadable data aside instead of letting the next save erase it', async () => {
    disk.set('cwm:tournaments', '{broken');
    const store = await import('../src/store/tournaments');
    await store.loadTournaments();
    const kept = [...disk.entries()].find(([k]) => k.startsWith('cwm:tournaments:damaged'));
    expect(kept?.[1]).toBe('{broken');
  });
});

describe('recording pieces', () => {
  const seed = (recordings: unknown) => {
    const m = JSON.parse(record('m1')) as Record<string, unknown>;
    m.recordings = recordings;
    disk.set('cwm:match:m1', JSON.stringify(m));
    disk.set('cwm:matches', JSON.stringify(['m1']));
  };

  it('a piece left open by a dead process is closed on load, so its videos can be deleted and cut', async () => {
    seed([
      { path: '/old.mp4', start: 1000 },
      { path: '/done.mp4', start: 100, end: 900 },
    ]);
    const store = await import('../src/store/matches');
    const before = Date.now();
    await store.loadMatches();
    const recs = store.getMatch('m1')?.recordings ?? [];
    expect(recs[0]?.path).toBe('/old.mp4');
    expect(recs[0]?.end).toBeGreaterThanOrEqual(before);
    expect(recs[1]).toEqual({ path: '/done.mp4', start: 100, end: 900 });
    // The recovery is persisted: a later restart must not move the end again.
    const saved = JSON.parse(disk.get('cwm:match:m1') ?? '{}') as { recordings?: { end?: number }[] };
    expect(saved.recordings?.[0]?.end).toBe(recs[0]?.end);
    expect(JSON.parse(disk.get('cwm:matches') ?? '[]')).toEqual(['m1']);
  });

  it('a new piece closes a stale open one at its start', async () => {
    seed([{ path: '/done.mp4', start: 100, end: 900 }]);
    const store = await import('../src/store/matches');
    await store.loadMatches();
    await store.noteRecording('m1', '/old.mp4', 1000, 'started');
    await store.noteRecording('m1', '/new.mp4', 5000, 'started');
    expect(store.getMatch('m1')?.recordings).toEqual([
      { path: '/done.mp4', start: 100, end: 900 },
      { path: '/old.mp4', start: 1000, end: 5000 },
      { path: '/new.mp4', start: 5000 },
    ]);
  });

  it('a stopped piece keeps the exact end the camera reported', async () => {
    seed([{ path: '/a.mp4', start: 1000 }]);
    const store = await import('../src/store/matches');
    await store.loadMatches();
    await store.noteRecording('m1', '/a.mp4', 8000, 'stopped');
    expect(store.getMatch('m1')?.recordings).toEqual([{ path: '/a.mp4', start: 1000, end: 8000 }]);
  });

  it('load recovery also closes any legacy dual-recording piece left open', async () => {
    seed([
      { path: '/m.mp4', start: 1000 },
      { path: '/m-clean.mp4', start: 1100, kind: 'clean' },
    ]);
    const store = await import('../src/store/matches');
    const before = Date.now();
    await store.loadMatches();
    const recs = store.getMatch('m1')?.recordings ?? [];
    expect(recs.map((r) => r.path)).toEqual(['/m.mp4', '/m-clean.mp4']);
    expect(recs.every((r) => (r.end ?? 0) >= before)).toBe(true);
    expect(recs[1]?.kind).toBe('clean');
  });

  it('a piece that closed with no usable file is forgotten, not counted as recorded', async () => {
    seed([
      { path: '/gone.mp4', start: 1000 },
      { path: '/b.mp4', start: 2000, end: 3000 },
    ]);
    const store = await import('../src/store/matches');
    await store.loadMatches();
    await store.forgetRecording('m1', '/gone.mp4');
    expect(store.getMatch('m1')?.recordings).toEqual([{ path: '/b.mp4', start: 2000, end: 3000 }]);
  });

  it('closing the camera stamps an end on the open piece and leaves finished ones alone', async () => {
    seed([{ path: '/b.mp4', start: 2000, end: 3000 }]);
    const store = await import('../src/store/matches');
    await store.loadMatches();
    await store.noteRecording('m1', '/a.mp4', 1000, 'started');
    await store.closeOpenRecordings('m1', 9000);
    expect(store.getMatch('m1')?.recordings).toEqual([
      { path: '/b.mp4', start: 2000, end: 3000 },
      { path: '/a.mp4', start: 1000, end: 9000 },
    ]);
  });
});

describe('new match like the last one', () => {
  it('fills the form from an earlier match, leaving out names the app made up', async () => {
    const { formFromMatch } = await import('../src/store/matchForm');
    const m = JSON.parse(record('m1')) as Parameters<typeof formFromMatch>[0];
    m.setup.teams[0].players.push({ id: 'A3', name: 'Player 3' });
    m.setup.rules = { ...m.setup.rules, freeHit: false, lastManStands: true, wideRuns: 0 } as typeof m.setup.rules;
    const f = formFromMatch(m);
    expect(f.names).toEqual(['A', 'B']);
    expect(f.players).toEqual(['A1\nA2', 'B1\nB2']);
    expect(f.count).toBe(3);
    expect(f).toMatchObject({ overs: '1', freeHit: false, lastManStands: true, wideRuns: 0, designId: 'classic' });
  });
});
