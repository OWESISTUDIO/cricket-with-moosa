import { describe, expect, it, vi } from 'vitest';
import { problemWith, replay } from '../src/engine/replay';
import { recordingBytesPerHour, recordingMinutesLeft, recordingTimeText, storageLevel } from '../src/engine/storageGuard';
import {
  champion,
  finalFixture,
  fixtureWinner,
  leagueComplete,
  playoffFixtures,
  pointsTable,
  pottPoints,
  roundRobin,
  tournamentAwards,
  type Fixture,
  type Tournament,
} from '../src/engine/tournament';
import { DEFAULT_RULES, type MatchEvent, type MatchSetup, type MatchState } from '../src/engine/types';
import { tournamentPosterData } from '../src/poster/posterData';
import { readCameraControl } from '../src/team/protocol';

// posterData reads the live link builder, which reads Platform (as in poster.test.ts).
vi.mock('react-native', () => ({ Platform: { OS: 'android' } }));

let n = 0;
const fid = () => `f${String(++n)}`;

const team = (p: string, count = 11) => ({
  name: `Team ${p}`,
  short: p,
  players: Array.from({ length: count }, (_, i) => ({ id: `${p}${String(i + 1)}`, name: `${p} ${String(i + 1)}` })),
});
const ball = (runs: number, more: Partial<Extract<MatchEvent, { type: 'ball' }>> = {}): MatchEvent => ({ type: 'ball', runs, ...more });
const W = (out: string): Partial<Extract<MatchEvent, { type: 'ball' }>> => ({ wicket: { kind: 'bowled', out } });

function play(s: MatchSetup, events: MatchEvent[]): MatchState {
  const done: MatchEvent[] = [];
  for (const e of events) {
    const p = problemWith(replay(s, done), e);
    if (p) throw new Error(`${p} @${String(done.length)} ${JSON.stringify(e)}`);
    done.push(e);
  }
  return replay(s, done);
}

const setup = (id: string, a: string, b: string, overs: number, count = 11): MatchSetup => ({
  id,
  title: 'T',
  teams: [team(a, count), team(b, count)],
  overs,
  battingFirst: 0,
  rules: DEFAULT_RULES,
});

/** One-over match, no wickets: A bats `aBalls`, then B bats `bBalls`. */
function quick(id: string, a: string, b: string, aBalls: number[], bBalls: number[]): MatchState {
  return play(setup(id, a, b, 1), [
    { type: 'openers', striker: `${a}1`, nonStriker: `${a}2`, bowler: `${b}1` },
    ...aBalls.map((r) => ball(r)),
    { type: 'openers', striker: `${b}1`, nonStriker: `${b}2`, bowler: `${a}1` },
    ...bBalls.map((r) => ball(r)),
  ]);
}

describe('storage guard maths', () => {
  it('the sole clean recording at 1080p writes one native bitrate, about 2.03 GB an hour', () => {
    expect(recordingBytesPerHour(1080)).toBe((4_500_000 * 3600) / 8);
    expect(recordingBytesPerHour(1080) / 1e9).toBeCloseTo(2.03, 2);
    expect(recordingBytesPerHour(720)).toBe((2_500_000 * 3600) / 8);
  });

  it('warns under 2 GB, warns hard under 1 GB, and never on an unknown figure', () => {
    expect(storageLevel(null)).toBe('unknown');
    expect(storageLevel(undefined)).toBe('unknown');
    expect(storageLevel(2_500_000_000)).toBe('ok');
    expect(storageLevel(1_500_000_000)).toBe('low');
    expect(storageLevel(500_000_000)).toBe('critical');
  });

  it('turns free space into recording time, in words', () => {
    const perHour = recordingBytesPerHour(1080);
    expect(recordingMinutesLeft(perHour, perHour)).toBe(60);
    expect(recordingMinutesLeft(perHour / 2, perHour)).toBe(30);
    expect(recordingMinutesLeft(0, perHour)).toBe(0);
    expect(recordingTimeText(25)).toBe('about 25 min');
    expect(recordingTimeText(60)).toBe('about 1 h');
    expect(recordingTimeText(200)).toBe('about 3 h 20 min');
  });
});

describe('sponsor bug control message', () => {
  it('accepts a bug pick and a bug clear, rejects a bad corner', () => {
    expect(readCameraControl({ sponsorBug: { id: 'ad1', corner: 'tl' } }, 5)).toEqual({ sponsorBug: { id: 'ad1', corner: 'tl' } });
    expect(readCameraControl({ sponsorBug: { id: null, corner: 'tr' } }, 5)).toEqual({ sponsorBug: { id: null, corner: 'tr' } });
    expect(readCameraControl({ sponsorBug: { id: 'ad1', corner: 'br' } } as never, 5)).toBeNull();
    expect(readCameraControl({ sponsorBug: { id: 7, corner: 'tl' } } as never, 5)).toBeNull();
  });

  it('accepts every graphic id the panel sends, incl. profileNS, and ad picks', () => {
    // profileNS was silently rejected by a lowercase-only id check, so the
    // non-striker profile graphic never showed from the scoring phone.
    expect(readCameraControl({ graphic: 'profileNS' }, 5)).toEqual({ graphic: 'profileNS' });
    expect(readCameraControl({ graphic: 'card' }, 5)).toEqual({ graphic: 'card' });
    expect(readCameraControl({ graphic: null }, 5)).toEqual({ graphic: null });
    expect(readCameraControl({ adPick: { id: 'ad1', at: 1 } }, 5)).toEqual({ adPick: { id: 'ad1', at: 5 } });
  });
});

describe('a realistic three-team mini league, scored ball by ball', () => {
  // One-over matches. A 24 beat B 5; B 12 lost to C 13 (in 4 balls); A 6 lost to C 7 (in 4 balls).
  const states: Record<string, MatchState> = {
    m1: quick('m1', 'A', 'B', [4, 4, 4, 4, 4, 4], [1, 1, 1, 1, 1, 0]),
    m2: quick('m2', 'B', 'C', [2, 2, 2, 2, 2, 2], [4, 4, 4, 1]),
    m3: quick('m3', 'A', 'C', [1, 1, 1, 1, 1, 1], [4, 1, 1, 1]),
  };
  const t: Tournament = {
    id: 't',
    name: 'Mini League',
    overs: 1,
    createdAt: 0,
    teams: ['A', 'B', 'C'].map((x) => ({ id: x.toLowerCase(), name: `Team ${x}`, short: x })),
    fixtures: [
      { id: 'f1', round: 1, home: 'a', away: 'b', matchId: 'm1' },
      { id: 'f2', round: 1, home: 'b', away: 'c', matchId: 'm2' },
      { id: 'f3', round: 2, home: 'a', away: 'c', matchId: 'm3' },
    ],
  };
  const matchOf = (mid: string) => states[mid];

  it('points and NRR come out as scored', () => {
    const table = pointsTable(t, matchOf);
    expect(table.map((r) => r.team.id)).toEqual(['c', 'a', 'b']);
    expect(table.map((r) => r.points)).toEqual([4, 2, 0]);
    // A: scored 30 off 12 balls (15 rpo), conceded 12 off 10 balls (7.2 rpo) → +7.8.
    expect(table.find((r) => r.team.id === 'a')?.nrr).toBeCloseTo(7.8, 5);
    // B: scored 17 off 12 (8.5), conceded 37 off 10 (22.2) → −13.7. C: scored 20 off 8 (15), conceded 18 off 12 (9) → +6.
    expect(table.find((r) => r.team.id === 'b')?.nrr).toBeCloseTo(-13.7, 5);
    expect(table.find((r) => r.team.id === 'c')?.nrr).toBeCloseTo(6, 5);
  });

  it('leaderboards carry team names; the top batter is A 1 with 27', () => {
    const awards = tournamentAwards(t, matchOf);
    expect(awards.batters[0]).toMatchObject({ name: 'A 1', team: 'Team A', runs: 27 });
    expect(awards.batters[1]).toMatchObject({ name: 'C 1', team: 'Team C', runs: 19 });
    expect(awards.bowlers).toHaveLength(0);
    expect(awards.playerOfTheTournament).toMatchObject({ name: 'A 1', points: 27 });
  });
});

describe('an all-out innings is charged its full over quota for NRR', () => {
  it('seven-a-side: all out for 4 in 7 balls of a 5-over match', () => {
    const st = play(setup('mx', 'X', 'Y', 5, 7), [
      { type: 'openers', striker: 'X1', nonStriker: 'X2', bowler: 'Y1' },
      ball(4),
      ball(0, W('X1')),
      { type: 'batter', player: 'X3', onStrike: true },
      ball(0, W('X3')),
      { type: 'batter', player: 'X4', onStrike: true },
      ball(0, W('X4')),
      { type: 'batter', player: 'X5', onStrike: true },
      ball(0, W('X5')),
      { type: 'batter', player: 'X6', onStrike: true },
      ball(0, W('X6')),
      { type: 'batter', player: 'X7', onStrike: true },
      { type: 'bowler', player: 'Y2' },
      ball(0, W('X7')),
      { type: 'openers', striker: 'Y1', nonStriker: 'Y2', bowler: 'X1' },
      ball(4),
      ball(1),
    ]);
    expect(st.innings[0]?.wickets).toBe(6);
    expect(st.result).toEqual({ kind: 'won', winner: 1, by: 'wickets', margin: 6 });
    const t: Tournament = {
      id: 't',
      name: 'L',
      overs: 5,
      createdAt: 0,
      teams: [
        { id: 'x', name: 'Team X', short: 'X' },
        { id: 'y', name: 'Team Y', short: 'Y' },
      ],
      fixtures: [{ id: 'f1', round: 1, home: 'x', away: 'y', matchId: 'mx' }],
    };
    const table = pointsTable(t, () => st);
    // X: 4 runs charged 5 overs (0.8 rpo for), 5 conceded off 2 balls (15 rpo against) → −14.2.
    expect(table.find((r) => r.team.id === 'x')?.nrr).toBeCloseTo(-14.2, 5);
    expect(table.find((r) => r.team.id === 'y')?.nrr).toBeCloseTo(14.2, 5);
    expect(table.find((r) => r.team.id === 'y')).toMatchObject({ won: 1, points: 2 });
  });
});

describe('player of the tournament: runs + 20 × wickets', () => {
  it('the formula itself', () => {
    expect(pottPoints(37, 2)).toBe(77);
    expect(pottPoints(0, 0)).toBe(0);
  });

  it('a two-wicket bowler out-points the top scorer', () => {
    // A bats: A1 makes 24 off four sixes, then B1 bowls A1 and A3 in the same over.
    // B replies with 6. B1 also scores 3 batting, so his award points are 3 + 40 = 43.
    const st = play(setup('mp', 'A', 'B', 2), [
      { type: 'openers', striker: 'A1', nonStriker: 'A2', bowler: 'B1' },
      ball(6, { boundary: true }),
      ball(6, { boundary: true }),
      ball(6, { boundary: true }),
      ball(6, { boundary: true }),
      ball(0, W('A1')),
      { type: 'batter', player: 'A3', onStrike: true },
      ball(0, W('A3')),
      { type: 'batter', player: 'A4', onStrike: true },
      { type: 'bowler', player: 'B2' },
      ball(0), ball(0), ball(0), ball(0), ball(0), ball(0),
      { type: 'openers', striker: 'B1', nonStriker: 'B2', bowler: 'A1' },
      ball(1), ball(1), ball(1), ball(1), ball(1), ball(1),
      { type: 'bowler', player: 'A2' },
      ball(0), ball(0), ball(0), ball(0), ball(0), ball(0),
    ]);
    expect(st.result).toEqual({ kind: 'won', winner: 0, by: 'runs', margin: 18 });
    const t: Tournament = {
      id: 't',
      name: 'L',
      overs: 2,
      createdAt: 0,
      teams: [
        { id: 'a', name: 'Team A', short: 'A' },
        { id: 'b', name: 'Team B', short: 'B' },
      ],
      fixtures: [{ id: 'f1', round: 1, home: 'a', away: 'b', matchId: 'mp' }],
    };
    const awards = tournamentAwards(t, () => st);
    expect(awards.batters[0]).toMatchObject({ name: 'A 1', team: 'Team A', runs: 24 });
    expect(awards.bowlers[0]).toMatchObject({ name: 'B 1', team: 'Team B', wickets: 2 });
    expect(awards.playerOfTheTournament).toMatchObject({ name: 'B 1', team: 'Team B', points: 43 });
  });
});

describe('playoffs from the points table', () => {
  const fake = (winner: 0 | 1, names: [string, string]): MatchState =>
    ({ result: { kind: 'won', winner, by: 'runs', margin: 5 }, innings: [], setup: { overs: 5, rules: DEFAULT_RULES, teams: names.map((nm) => ({ name: nm, short: nm, players: [] })) } }) as unknown as MatchState;

  const names: Record<string, string> = { a: 'Alpha', b: 'Bravo', c: 'Charlie', d: 'Delta' };
  const winners: Record<string, string> = { 'a-d': 'a', 'b-c': 'b', 'a-c': 'a', 'b-d': 'b', 'a-b': 'a', 'c-d': 'c' };
  const leagueFixtures = roundRobin(['a', 'b', 'c', 'd'], fid);
  const states: Record<string, MatchState> = {};
  for (const f of leagueFixtures) {
    f.matchId = `m-${f.id}`;
    const w = winners[[f.home, f.away].sort().join('-')] as string;
    states[f.matchId] = fake(w === f.home ? 0 : 1, [names[f.home] as string, names[f.away] as string]);
  }
  const t: Tournament = {
    id: 't',
    name: 'Cup',
    overs: 5,
    createdAt: 0,
    teams: ['a', 'b', 'c', 'd'].map((x) => ({ id: x, name: names[x] as string, short: x.toUpperCase() })),
    fixtures: leagueFixtures,
  };
  const matchOf = (mid: string) => states[mid];

  it('seeds 1 v 4 and 2 v 3 once the league is complete', () => {
    expect(leagueComplete(t, matchOf)).toBe(true);
    const semis = playoffFixtures(t, matchOf, fid);
    expect(semis).toHaveLength(2);
    expect(semis.map((s) => [s.home, s.away, s.stage])).toEqual([
      ['a', 'd', 'semi'],
      ['b', 'c', 'semi'],
    ]);
    expect(semis[0]?.round).toBe(4);
    expect(finalFixture(t, matchOf, fid)).toBeNull();
  });

  it('waits while any league match is unfinished, and never seeds twice', () => {
    const open: Tournament = { ...t, fixtures: t.fixtures.map((f, i) => (i === 0 ? { ...f, matchId: undefined } : f)) };
    expect(leagueComplete(open, matchOf)).toBe(false);
    expect(playoffFixtures(open, matchOf, fid)).toEqual([]);
    const withSemis: Tournament = { ...t, fixtures: [...t.fixtures, ...playoffFixtures(t, matchOf, fid)] };
    expect(playoffFixtures(withSemis, matchOf, fid)).toEqual([]);
  });

  it('the final comes from the semi winners, and the champion from the final', () => {
    const semis = playoffFixtures(t, matchOf, fid).map((s) => ({ ...s, matchId: `m-${s.id}` }));
    states[(semis[0] as Fixture).matchId as string] = fake(0, ['Alpha', 'Delta']);
    states[(semis[1] as Fixture).matchId as string] = fake(1, ['Bravo', 'Charlie']);
    const t2: Tournament = { ...t, fixtures: [...t.fixtures, ...semis] };
    const fin = finalFixture(t2, matchOf, fid);
    expect(fin).toMatchObject({ home: 'a', away: 'c', stage: 'final', round: 5 });
    expect(champion(t2, matchOf)).toBeNull();
    const finLinked = { ...(fin as Fixture), matchId: 'm-final' };
    states['m-final'] = fake(1, ['Alpha', 'Charlie']);
    const t3: Tournament = { ...t2, fixtures: [...t2.fixtures, finLinked] };
    expect(champion(t3, matchOf)?.name).toBe('Charlie');
    expect(finalFixture(t3, matchOf, fid)).toBeNull();
  });

  it('a tied semi sends nobody through', () => {
    const semis = playoffFixtures(t, matchOf, fid).map((s) => ({ ...s, matchId: `m-${s.id}` }));
    states[(semis[0] as Fixture).matchId as string] = fake(0, ['Alpha', 'Delta']);
    states[(semis[1] as Fixture).matchId as string] = ({ result: { kind: 'tie' }, innings: [], setup: { overs: 5, rules: DEFAULT_RULES, teams: [{ name: 'Bravo', players: [] }, { name: 'Charlie', players: [] }] } }) as unknown as MatchState;
    const t2: Tournament = { ...t, fixtures: [...t.fixtures, ...semis] };
    expect(finalFixture(t2, matchOf, fid)).toBeNull();
  });

  it('fixtureWinner follows the teams, not the batting order', () => {
    const f: Fixture = { id: 'fx', round: 1, home: 'a', away: 'b', matchId: 'mx' };
    const st = fake(1, ['Bravo', 'Alpha']);
    expect(fixtureWinner(t, f, () => st)).toBe('a');
  });

  it('the poster lists what is next, then the champion and the table', () => {
    const next: Tournament = {
      ...t,
      fixtures: t.fixtures.map((f, i) => (i < 4 ? f : { ...f, matchId: undefined })),
    };
    const during = tournamentPosterData(next, matchOf);
    expect(during.champion).toBeNull();
    expect(during.fixtures.length).toBeGreaterThan(0);
    expect(during.progressText).toContain('4 of 6');
    const done = tournamentPosterData(t, matchOf);
    expect(done.fixtures).toHaveLength(0);
    expect(done.table).toHaveLength(4);
    expect(done.table[0]).toMatchObject({ name: 'Alpha', points: 6 });
  });
});
