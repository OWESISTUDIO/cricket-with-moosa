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

beforeEach(() => {
  disk.clear();
  vi.resetModules();
});

const loadStore = async () => import('../src/team/teams');

const match = (id: string, teamA: string, teamB: string, playersA: string[], playersB: string[], updatedAt = 1) => ({
  setup: {
    id,
    title: `${teamA} vs ${teamB}`,
    teams: [
      { name: teamA, short: teamA.slice(0, 2).toUpperCase(), players: playersA.map((n, i) => ({ id: `${id}a${i}`, name: n })) },
      { name: teamB, short: teamB.slice(0, 2).toUpperCase(), players: playersB.map((n, i) => ({ id: `${id}b${i}`, name: n })) },
    ],
    overs: 10,
    battingFirst: 0,
    rules: {},
  },
  events: [],
  liveCode: 'ABC123',
  designId: 'classic',
  teamColours: ['#D62828', '#118AB2'],
  createdAt: 1,
  updatedAt,
});

describe('cleanPlayers', () => {
  it('trims, drops empties, and dedupes case-insensitively keeping the first spelling', async () => {
    const { cleanPlayers } = await loadStore();
    expect(cleanPlayers(['  Moosa ', 'ali', 'ALI', '', '  ', 'Usman'])).toEqual(['Moosa', 'ali', 'Usman']);
  });
});

describe('filterTeams', () => {
  it('matches by name substring, case-insensitive; an empty query returns all', async () => {
    const { filterTeams } = await loadStore();
    const teams = [
      { id: '1', name: 'Royal XI', colour: '#111', players: [], updatedAt: 1 },
      { id: '2', name: 'Kings CC', colour: '#222', players: [], updatedAt: 1 },
    ];
    expect(filterTeams(teams, 'roy').map((t) => t.name)).toEqual(['Royal XI']);
    expect(filterTeams(teams, 'XI').map((t) => t.name)).toEqual(['Royal XI']);
    expect(filterTeams(teams, '').length).toBe(2);
    expect(filterTeams(teams, 'zzz')).toEqual([]);
  });
});

describe('prefillFromTeam', () => {
  it('fills the match setup from a saved team', async () => {
    const { prefillFromTeam } = await loadStore();
    expect(
      prefillFromTeam({ id: '1', name: 'Royal XI', colour: '#D62828', logoUrl: 'file:///x.jpg', players: ['Moosa', 'Ali'], updatedAt: 1 }),
    ).toEqual({ name: 'Royal XI', playersText: 'Moosa\nAli', logoUrl: 'file:///x.jpg', colour: '#D62828' });
  });
});

describe('mergeTeams', () => {
  it('unions players, keeps the better-cased name, and drops a captain who is not a player', async () => {
    const { mergeTeams } = await loadStore();
    const merged = mergeTeams(
      { id: '1', name: 'royal xi', colour: '#111', players: ['Moosa'], captain: 'Moosa', updatedAt: 1 },
      { name: 'Royal XI', players: ['moosa', 'Ali'], captain: 'Ali' },
    );
    expect(merged.name).toBe('Royal XI');
    expect(merged.players).toEqual(['Moosa', 'Ali']);
    expect(merged.captain).toBe('Ali');
  });

  it('keeps the captain when the merge carries none, drops an explicitly given non-player', async () => {
    const { mergeTeams } = await loadStore();
    const existing = { id: '1', name: 'Royal XI', colour: '#111', players: ['Moosa'], captain: 'Moosa', updatedAt: 1 };
    // The match-setup upsert never carries a captain: omission is not a clear.
    expect(mergeTeams(existing, { name: 'Royal XI', players: ['Ali'] }).captain).toBe('Moosa');
    expect(mergeTeams(existing, { name: 'Royal XI', players: ['Ali'], captain: 'Zain' }).captain).toBeUndefined();
  });
});

it('transfers a player in one durable roster update and rejects duplicate moves', async () => {
  const store = await loadStore();
  await store.loadTeams();
  const a = await store.createTeam({ name: 'Royal XI', players: ['Ali','Bilal'], captain: 'Ali' });
  const b = await store.createTeam({ name: 'Kings', players: ['Kamran'] });
  await store.transferPlayer(a.id,b.id,'Ali');
  await expect(store.transferPlayer(a.id,b.id,'Ali')).rejects.toThrow();
  vi.resetModules();
  const fresh=await loadStore();
  await fresh.loadTeams();
  expect(fresh.getTeam(a.id)?.players).toEqual(['Bilal']);
  expect(fresh.getTeam(a.id)?.captain).not.toBe('Ali');
  expect(fresh.getTeam(b.id)?.players).toEqual(['Kamran','Ali']);
});

describe('teams store CRUD', () => {
  it('creates, lists, updates and deletes', async () => {
    const store = await loadStore();
    await store.loadTeams();
    const created = await store.createTeam({ name: 'Royal XI', players: ['Moosa', 'Ali'], captain: 'Moosa' });
    expect(created.id).toBeTruthy();
    expect(store.allTeams().length).toBe(1);
    expect(store.getTeam(created.id)?.captain).toBe('Moosa');

    const updated = await store.updateTeam(created.id, { name: 'Royal XI', players: ['Moosa', 'Ali', 'Usman'], wicketKeeper: 'Usman' });
    expect(updated.players).toEqual(['Moosa', 'Ali', 'Usman']);
    expect(updated.wicketKeeper).toBe('Usman');

    await store.deleteTeam(created.id);
    expect(store.allTeams()).toEqual([]);
  });

  it('rejects a blank name and a duplicate name (case-insensitive)', async () => {
    const store = await loadStore();
    await store.loadTeams();
    await store.createTeam({ name: 'Royal XI' });
    await expect(store.createTeam({ name: '  ' })).rejects.toThrow('Team name is required.');
    await expect(store.createTeam({ name: 'royal xi' })).rejects.toThrow('already exists');
  });

  it('rejects renaming onto another team', async () => {
    const store = await loadStore();
    await store.loadTeams();
    const a = await store.createTeam({ name: 'Royal XI' });
    await store.createTeam({ name: 'Kings CC' });
    await expect(store.updateTeam(a.id, { name: 'kings cc' })).rejects.toThrow('already exists');
  });

  it('upsert merges players into an existing team and creates a new one otherwise', async () => {
    const store = await loadStore();
    await store.loadTeams();
    await store.createTeam({ name: 'Royal XI', players: ['Moosa'] });
    const merged = await store.upsertTeam({ name: 'royal xi', players: ['Ali'] });
    expect(merged.players).toEqual(['Moosa', 'Ali']);
    expect(store.allTeams().length).toBe(1);
    await store.upsertTeam({ name: 'Falcons', players: ['Zain'] });
    expect(store.allTeams().length).toBe(2);
  });

  it('persists across a reload', async () => {
    const first = await loadStore();
    await first.loadTeams();
    await first.createTeam({ name: 'Royal XI', players: ['Moosa'] });
    vi.resetModules();
    const second = await loadStore();
    await second.loadTeams();
    expect(second.allTeams().map((t) => t.name)).toEqual(['Royal XI']);
  });

  it('falls back to the backup when the main record is torn', async () => {
    const good = JSON.stringify([{ id: '1', name: 'Royal XI', colour: '#111', players: ['Moosa'], updatedAt: 1 }]);
    disk.set('cwm:teams', '{torn');
    disk.set('cwm:teams:backup', good);
    const store = await loadStore();
    await store.loadTeams();
    expect(store.allTeams().map((t) => t.name)).toEqual(['Royal XI']);
  });
});

describe('migration from saved matches', () => {
  it('imports teams from matches, deduping by name with the best-cased spelling', async () => {
    const store = await loadStore();
    const matches = [
      match('m1', 'Royal XI', 'Kings CC', ['Moosa', 'Ali'], ['Zain'], 2),
      match('m2', 'royal xi', 'Falcons', ['Usman'], ['Bilal'], 1),
    ] as never;
    await store.loadTeams(matches);
    const teams = store.allTeams();
    expect(teams.map((t) => t.name).sort()).toEqual(['Falcons', 'Kings CC', 'Royal XI']);
    const royal = teams.find((t) => t.name === 'Royal XI');
    expect(royal?.players).toEqual(['Ali', 'Moosa', 'Usman']);
  });

  it('never overwrites a stored team, and only migrates once', async () => {
    const first = await loadStore();
    const matches = [match('m1', 'Royal XI', 'Kings CC', ['Ali'], ['Zain'], 2)] as never;
    await first.loadTeams(matches);
    // The user edits the migrated team afterwards (new colour).
    const royal1 = first.allTeams().find((t) => t.name === 'Royal XI');
    expect(royal1).toBeTruthy();
    await first.updateTeam(royal1!.id, { name: 'Royal XI', colour: '#00FF00', players: royal1!.players });
    // App restart: fresh module, load with different matches — the migration must not
    // run again, so the edit survives and the new match's teams are not imported.
    vi.resetModules();
    const second = await loadStore();
    const other = [match('m2', 'ROYAL XI', 'Falcons', ['Bilal'], ['Danish'], 3)] as never;
    await second.loadTeams(other);
    const royal = second.allTeams().find((t) => t.name === 'Royal XI');
    expect(royal?.colour).toBe('#00FF00');
    expect(royal?.players).toEqual(['Ali']);
    expect(second.allTeams().map((t) => t.name).sort()).toEqual(['Kings CC', 'Royal XI']);
  });
});
