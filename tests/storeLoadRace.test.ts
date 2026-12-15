import { beforeEach, describe, expect, it, vi } from 'vitest';

const { disk, readState } = vi.hoisted(() => ({
  disk: new Map<string, string>(),
  readState: { fail: false },
}));

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: (k: string) => (readState.fail ? Promise.reject(new Error('read failed')) : Promise.resolve(disk.get(k) ?? null)),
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
  readState.fail = false;
  vi.resetModules();
});

const savedTeam = { id: 't1', name: 'Royal XI', colour: '#111111', players: ['Moosa'], captain: 'Moosa', updatedAt: 1 };
const savedTournament = {
  id: 'cup1',
  name: 'Ramadan Cup',
  overs: 10,
  teams: [
    { id: 'a', name: 'A', short: 'A' },
    { id: 'b', name: 'B', short: 'B' },
  ],
  fixtures: [],
  createdAt: 1,
};

describe('teams/tournaments mutation before load (pass 16D)', () => {
  it('creating a team before loadTeams does not wipe saved teams', async () => {
    disk.set('cwm:teams', JSON.stringify([savedTeam]));
    const teams = await import('../src/team/teams');
    await teams.createTeam({ name: 'Kings CC', players: ['Ali'] });
    expect(teams.allTeams().map((t) => t.name).sort()).toEqual(['Kings CC', 'Royal XI']);
    expect(JSON.parse(disk.get('cwm:teams') ?? '[]')).toHaveLength(2);
  });

  it('creating a tournament before loadTournaments does not wipe saved tournaments', async () => {
    disk.set('cwm:tournaments', JSON.stringify([savedTournament]));
    const tournaments = await import('../src/store/tournaments');
    await tournaments.createTournament('New Cup', 10, ['A', 'B']);
    expect(tournaments.allTournaments().map((t) => t.name).sort()).toEqual(['New Cup', 'Ramadan Cup']);
    expect(JSON.parse(disk.get('cwm:tournaments') ?? '[]')).toHaveLength(2);
  });

  it('a creation during a failing load is kept in memory, never written over the unread list, and merged on recovery', async () => {
    disk.set('cwm:teams', JSON.stringify([savedTeam]));
    readState.fail = true;
    const teams = await import('../src/team/teams');
    await teams.createTeam({ name: 'Kings CC', players: ['Ali'] });
    // The unread disk list is untouched while reads fail.
    expect(JSON.parse(disk.get('cwm:teams') ?? '[]')).toHaveLength(1);
    readState.fail = false;
    await teams.loadTeams();
    expect(teams.allTeams().map((t) => t.name).sort()).toEqual(['Kings CC', 'Royal XI']);
    expect(JSON.parse(disk.get('cwm:teams') ?? '[]')).toHaveLength(2);
  });

  it('setTeamLogo leaves players, colour and captain untouched', async () => {
    disk.set('cwm:teams', JSON.stringify([savedTeam]));
    const teams = await import('../src/team/teams');
    await teams.loadTeams();
    await teams.setTeamLogo('t1', 'file:///logo.png');
    const team = teams.getTeam('t1');
    expect(team?.logoUrl).toBe('file:///logo.png');
    expect(team?.players).toEqual(['Moosa']);
    expect(team?.colour).toBe('#111111');
    expect(team?.captain).toBe('Moosa');
  });
});
