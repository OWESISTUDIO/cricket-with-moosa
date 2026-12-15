import { beforeEach, describe, expect, it, vi } from 'vitest';

const disk = new Map<string, string>();
const writes: string[] = [];
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: (k: string) => Promise.resolve(disk.get(k) ?? null),
    setItem: (k: string, v: string) => {
      writes.push(k);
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
const match = (id: string, title = id) => ({
  setup: { id, title, teams: [team('A'), team('B')], overs: 1, battingFirst: 0, rules: {} },
  events: [],
  liveCode: 'ABC123',
  designId: 'classic',
  teamColours: ['#000000', '#ffffff'],
  createdAt: 1,
  updatedAt: 1,
});
const tournament = (id: string) => ({
  id,
  name: id,
  overs: 5,
  teams: [
    { id: 'ta', name: 'A', short: 'A' },
    { id: 'tb', name: 'B', short: 'B' },
  ],
  fixtures: [{ id: 'f1', round: 1, home: 'ta', away: 'tb' }],
  createdAt: 1,
});

function seed() {
  disk.set('cwm:matches', JSON.stringify(['m1']));
  disk.set('cwm:match:m1', JSON.stringify(match('m1')));
  disk.set('cwm:tournaments', JSON.stringify([tournament('t1')]));
}

async function loadAll() {
  const matches = await import('../src/store/matches');
  const tournaments = await import('../src/store/tournaments');
  await matches.loadMatches();
  await tournaments.loadTournaments();
  return { matches, tournaments };
}

beforeEach(() => {
  disk.clear();
  writes.length = 0;
  vi.resetModules();
});

describe('backup export/import', () => {
  it('deduplicates one backup and discards legacy remote-join credentials', async () => {
    const { matches } = await loadAll();
    const { importBackup } = await import('../src/store/backup');
    const result = await importBackup(JSON.stringify({
      kind: 'cricket-with-moosa-backup', v: 1, exportedAt: 1,
      matches: [
        { ...match('m1', 'First'), team: { secret: 'legacy-secret', ownerRole: 'both' } },
        match('m1', 'Duplicate'),
      ],
      tournaments: [],
    }));
    expect(result).toMatchObject({ importedMatches: 1, duplicateMatches: 1 });
    expect(matches.getMatch('m1')?.setup.title).toBe('First');
    expect(matches.getMatch('m1')?.team).toBeUndefined();
    expect(disk.get('cwm:match:m1')).not.toContain('legacy-secret');
  });
  it('exports a versioned file with the matches and tournaments on this phone', async () => {
    seed();
    await loadAll();
    const { exportBackup } = await import('../src/store/backup');
    const data = JSON.parse(exportBackup()) as { kind: string; v: number; matches: unknown[]; tournaments: unknown[] };
    expect(data.kind).toBe('cricket-with-moosa-backup');
    expect(data.v).toBe(1);
    expect(data.matches).toHaveLength(1);
    expect(data.tournaments).toHaveLength(1);
  });

  it('strips the remote-join secret from every exported match', async () => {
    const secret = 'SECRET-JOIN-XYZ-123';
    disk.set('cwm:matches', JSON.stringify(['m1', 'm2']));
    disk.set('cwm:match:m1', JSON.stringify({ ...match('m1'), team: { secret, ownerRole: 'both' } }));
    disk.set('cwm:match:m2', JSON.stringify(match('m2')));
    disk.set('cwm:tournaments', JSON.stringify([tournament('t1')]));
    await loadAll();
    const { exportBackup } = await import('../src/store/backup');
    const text = exportBackup();
    // The secret must appear nowhere in the exported file, and no exported match
    // may carry any join state at all.
    expect(text).not.toContain(secret);
    const data = JSON.parse(text) as { matches: Array<Record<string, unknown>> };
    expect(data.matches).toHaveLength(2);
    for (const m of data.matches) expect(m).not.toHaveProperty('team');
    // The match without a team still exports fine, and the stripped export still
    // imports on an empty phone — without restoring any join state.
    expect(data.matches.find((m) => (m.setup as { id: string }).id === 'm2')).toBeDefined();

    disk.clear();
    writes.length = 0;
    vi.resetModules();
    const { matches } = await loadAll();
    // Re-import after the reset: the pre-reset importBackup still points at the old
    // matches module, whose in-memory map still holds m1/m2.
    const { importBackup: freshImport } = await import('../src/store/backup');
    const r = await freshImport(text);
    expect(r.importedMatches).toBe(2);
    expect(matches.getMatch('m1')).toBeDefined();
    expect(matches.getMatch('m1')?.team).toBeUndefined();
  });

  it('imports into an empty phone and writes each record before the index', async () => {
    seed();
    await loadAll();
    const { exportBackup } = await import('../src/store/backup');
    const text = exportBackup();

    disk.clear();
    writes.length = 0;
    vi.resetModules();
    const { matches, tournaments } = await loadAll();
    const backup = await import('../src/store/backup');
    const r = await backup.importBackup(text);
    expect(r).toEqual({ importedMatches: 1, skippedMatches: 0, duplicateMatches: 0, importedTournaments: 1, skippedTournaments: 0, duplicateTournaments: 0 });
    expect(matches.getMatch('m1')?.setup.title).toBe('m1');
    expect(tournaments.allTournaments()).toHaveLength(1);
    expect(JSON.parse(disk.get('cwm:matches') ?? '[]')).toEqual(['m1']);
    expect(JSON.parse(disk.get('cwm:tournaments') ?? '[]')).toHaveLength(1);
    // Record first, then the index — so a crash between the two leaves an orphan record
    // the key-scan recovery can find, never an index entry pointing at nothing.
    expect(writes.indexOf('cwm:match:m1')).toBeLessThan(writes.indexOf('cwm:matches'));
    expect(backup.describeImport(r)).toBe('Added 1 match, Added 1 tournament.');
  });

  it('never overwrites a match already here, even with different content', async () => {
    seed();
    await loadAll();
    const { exportBackup, importBackup } = await import('../src/store/backup');
    const data = JSON.parse(exportBackup()) as { matches: ReturnType<typeof match>[]; tournaments: unknown[] };
    data.matches[0] = match('m1', 'Changed title');
    data.matches.push(match('m2'));
    const { matches } = await loadAll();
    const r = await importBackup(JSON.stringify(data));
    expect(r.importedMatches).toBe(1);
    expect(r.duplicateMatches).toBe(1);
    expect(matches.getMatch('m1')?.setup.title).toBe('m1');
    expect(matches.getMatch('m2')).toBeDefined();
  });

  it('re-importing the same backup is all duplicates, nothing overwritten', async () => {
    seed();
    const { matches } = await loadAll();
    const { exportBackup, importBackup } = await import('../src/store/backup');
    const r = await importBackup(exportBackup());
    expect(r).toMatchObject({ importedMatches: 0, duplicateMatches: 1, importedTournaments: 0, duplicateTournaments: 1 });
    expect(matches.getMatch('m1')?.setup.title).toBe('m1');
  });

  it('skips damaged records and still imports the good ones', async () => {
    await loadAll();
    const { importBackup } = await import('../src/store/backup');
    const text = JSON.stringify({
      kind: 'cricket-with-moosa-backup',
      v: 1,
      exportedAt: 1,
      matches: [{ setup: { id: 'bad' } }, match('m9')],
      tournaments: [{ id: 'bad', teams: 'nope' }, tournament('t9')],
    });
    const r = await importBackup(text);
    expect(r).toEqual({ importedMatches: 1, skippedMatches: 1, duplicateMatches: 0, importedTournaments: 1, skippedTournaments: 1, duplicateTournaments: 0 });
  });

  it('rejects text that is not a backup, and a version it does not understand', async () => {
    await loadAll();
    const { importBackup } = await import('../src/store/backup');
    await expect(importBackup('{nope')).rejects.toThrow('not a backup file');
    await expect(importBackup(JSON.stringify({ kind: 'something-else', v: 1, matches: [], tournaments: [] }))).rejects.toThrow('not a Cricket with Moosa backup');
    await expect(importBackup(JSON.stringify({ kind: 'cricket-with-moosa-backup', v: 99, matches: [], tournaments: [] }))).rejects.toThrow('not supported');
  });
});

describe('tournament recovery', () => {
  it('a torn main record falls back to the last good copy', async () => {
    disk.set('cwm:tournaments', '{broken');
    disk.set('cwm:tournaments:backup', JSON.stringify([tournament('t1')]));
    const { tournaments } = await loadAll();
    expect(tournaments.allTournaments().map((t) => t.id)).toEqual(['t1']);
  });

  it('with no good copy, the damaged text is still set aside', async () => {
    disk.set('cwm:tournaments', '{broken');
    await loadAll();
    const kept = [...disk.entries()].find(([k]) => k.startsWith('cwm:tournaments:damaged'));
    expect(kept?.[1]).toBe('{broken');
  });
});
