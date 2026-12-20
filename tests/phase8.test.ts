import { beforeEach, describe, expect, it, vi } from 'vitest';

// In-memory AsyncStorage, same pattern as tests/broadcastAds.test.ts.
const disk = new Map<string, string>();
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: (k: string) => Promise.resolve(disk.get(k) ?? null),
    setItem: (k: string, v: string) => {
      disk.set(k, v);
      return Promise.resolve();
    },
    removeItem: (k: string) => {
      disk.delete(k);
      return Promise.resolve();
    },
  },
}));

import { replay } from '../src/engine/replay';
import { DEFAULT_RULES, type MatchEvent, type MatchSetup } from '../src/engine/types';
import type { Tournament } from '../src/engine/tournament';
import { isTeamPage, teamCodeFor, teamPageData } from '../src/live/teamPage';
import type { StoredTeam } from '../src/team/teams';

beforeEach(() => {
  disk.clear();
  vi.resetModules();
});

const freshRole = () => import('../src/store/role');

describe('role store (phase 8)', () => {
  it('persists the chosen role and reads it back on a fresh load', async () => {
    const role = await freshRole();
    await role.setRole('viewer');
    expect(disk.get('cwm:role')).toBe('viewer');
    expect(role.currentRole()).toBe('viewer');

    vi.resetModules();
    const again = await freshRole();
    expect(again.currentRole()).toBeNull();
    await again.loadRole();
    expect(again.currentRole()).toBe('viewer');
  });

  it('switching roles overwrites the stored choice', async () => {
    const role = await freshRole();
    await role.setRole('organizer');
    await role.setRole('viewer');
    expect(role.currentRole()).toBe('viewer');
    expect(disk.get('cwm:role')).toBe('viewer');
  });

  it('an unreadable stored role means "not chosen yet", never a guess', async () => {
    disk.set('cwm:role', 'banana');
    const role = await freshRole();
    await role.loadRole();
    expect(role.currentRole()).toBeNull();
  });

  it('following a team normalises the code and forgets the old "me" name', async () => {
    const role = await freshRole();
    await role.setMyName('Ahmed Raza');
    await role.setFollowTeam(' k7qx2m ');
    expect(role.currentViewerPrefs()).toEqual({ followCode: 'K7QX2M', myName: '', followTournaments: [], liveAlerts: true });
    expect(JSON.parse(disk.get('cwm:viewer') ?? '{}')).toEqual({ followCode: 'K7QX2M', myName: '', followTournaments: [], liveAlerts: true });
  });

  it('keeping the name is opt-in when the followed team changes', async () => {
    const role = await freshRole();
    await role.setFollowTeam('AAAAAA');
    await role.setMyName('Ahmed Raza');
    await role.setFollowTeam('BBBBBB', true);
    expect(role.currentViewerPrefs()).toEqual({ followCode: 'BBBBBB', myName: 'Ahmed Raza', followTournaments: [], liveAlerts: true });
    await role.setFollowTeam('CCCCCC');
    expect(role.currentViewerPrefs().myName).toBe('');
  });

  it('viewer prefs survive a fresh load', async () => {
    disk.set('cwm:viewer', JSON.stringify({ followCode: 'ZZZZ99', myName: 'Bilal Khan' }));
    const role = await freshRole();
    await role.loadViewerPrefs();
    // An older stored prefs object (no tournament follows, no alerts choice)
    // loads with the new fields at their defaults.
    expect(role.currentViewerPrefs()).toEqual({ followCode: 'ZZZZ99', myName: 'Bilal Khan', followTournaments: [], liveAlerts: true });
  });
});

const players = (k: string) => Array.from({ length: 11 }, (_, i) => ({ id: `${k}${i + 1}`, name: `${k} ${i + 1}` }));
const ball = (runs: number): MatchEvent => ({ type: 'ball', runs, ...(runs === 4 || runs === 6 ? { boundary: true } : {}) });

/** A finished 1-over match: Alpha Aces 13/0 (AA 1 faces every ball and
 *  scores all 13), Bravo Blasters 5/0 — Aces by 8 runs. */
function finishedMatch(id: string) {
  const setup: MatchSetup = {
    id,
    title: 'Alpha Aces vs Bravo Blasters',
    overs: 1,
    battingFirst: 0,
    rules: DEFAULT_RULES,
    teams: [
      { name: 'Alpha Aces', short: 'AA', players: players('AA') },
      { name: 'Bravo Blasters', short: 'BB', players: players('BB') },
    ],
  };
  const events: MatchEvent[] = [
    { type: 'openers', striker: 'AA1', nonStriker: 'AA2', bowler: 'BB1' },
    ...[4, 2, 0, 0, 6, 1].map(ball),
    { type: 'openers', striker: 'BB1', nonStriker: 'BB2', bowler: 'AA1' },
    ...[1, 1, 0, 2, 1, 0].map(ball),
  ];
  return replay(setup, events);
}

const team: StoredTeam = {
  id: 'team-aa',
  name: 'Alpha Aces',
  colour: '#D62828',
  players: ['AA 1', 'AA 2', 'AA 3'],
  updatedAt: 1,
};

describe('team page (phase 8)', () => {
  it('the code is stable for a team and changes with its identity', () => {
    expect(teamCodeFor(team)).toBe(teamCodeFor({ ...team }));
    expect(teamCodeFor(team)).toMatch(/^[A-HJ-KMNP-Z2-9]{6}$/);
    expect(teamCodeFor({ ...team, id: 'team-bb' })).not.toBe(teamCodeFor(team));
    // Issue 44: rename keeps the follow code (identity is the id).
    expect(teamCodeFor({ ...team, name: 'Alpha Aces XI' })).toBe(teamCodeFor(team));
  });

  it('builds the record, squad, players and result line from stored matches', () => {
    const page = teamPageData(team, [finishedMatch('m1')]);
    expect(page.code).toBe(teamCodeFor(team));
    expect(page.record).toEqual({ played: 1, won: 1, lost: 0, tied: 0, noResult: 0 });
    expect(page.squad).toEqual(['AA 1', 'AA 2', 'AA 3']);
    expect(page.topScorer?.name).toBe('AA 1');
    expect(page.results).toHaveLength(1);
    expect(page.results[0]).toContain('Alpha Aces won by 8 runs');
    const aa1 = page.players.find((p) => p.name === 'AA 1');
    expect(aa1?.runs).toBe(13);
  });

  it('lists the team’s unplayed tournament fixtures, and only its own', () => {
    const t: Tournament = {
      id: 'tm1',
      name: 'Ramadan Cup',
      overs: 20,
      createdAt: 1,
      teams: [
        { id: 'ta', name: 'Alpha Aces', short: 'AA' },
        { id: 'tb', name: 'Bravo Blasters', short: 'BB' },
        { id: 'tc', name: 'City Kings', short: 'CK' },
      ],
      fixtures: [
        { id: 'f1', round: 1, home: 'ta', away: 'tb' },
        { id: 'f2', round: 1, home: 'tb', away: 'tc' },
        { id: 'f3', round: 2, home: 'ta', away: 'tc', matchId: 'already' },
      ],
    };
    const page = teamPageData(team, [], [t]);
    expect(page.fixtures).toEqual(['v Bravo Blasters · Ramadan Cup']);
  });

  it('caps results and fixtures at 20 each', () => {
    const states = Array.from({ length: 25 }, (_, i) => finishedMatch(`cap-${String(i)}`));
    const page = teamPageData(team, states);
    expect(page.record.played).toBe(25);
    expect(page.results).toHaveLength(20);

    const many: Tournament = {
      id: 'tm2',
      name: 'Big Cup',
      overs: 20,
      createdAt: 1,
      teams: [
        { id: 'ta', name: 'Alpha Aces', short: 'AA' },
        { id: 'tb', name: 'Bravo Blasters', short: 'BB' },
      ],
      fixtures: Array.from({ length: 25 }, (_, i) => ({ id: `bf${String(i)}`, round: 1, home: 'ta', away: 'tb' })),
    };
    expect(teamPageData(team, [], [many]).fixtures).toHaveLength(20);
  });

  it('the guard accepts a built page and rejects lookalikes', () => {
    const page = teamPageData(team, [finishedMatch('g1')]);
    expect(isTeamPage(page)).toBe(true);
    expect(isTeamPage(JSON.parse(JSON.stringify(page)))).toBe(true);
    expect(isTeamPage(null)).toBe(false);
    expect(isTeamPage({})).toBe(false);
    expect(isTeamPage({ ...page, v: 2 })).toBe(false);
    expect(isTeamPage({ ...page, kind: 'tournament' })).toBe(false);
    expect(isTeamPage({ ...page, record: undefined })).toBe(false);
    expect(isTeamPage({ ...page, players: 'many' })).toBe(false);
    expect(isTeamPage({ ...page, updatedAt: 'now' })).toBe(false);
    for (const malformed of [
      { players: [null] }, { squad: [{}] }, { results: [null] }, { fixtures: [{}] },
      { topScorer: { name: {}, runs: 1 } }, { record: { ...page.record, won: 'many' } },
      { players: [{ ...page.players[0], form: {} }] }, { code: 'ABC12+' },
      { updatedAt: Date.now() + 86_400_000 },
    ]) expect(isTeamPage({ ...page, ...malformed })).toBe(false);
  });
});
