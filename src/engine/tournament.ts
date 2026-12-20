import { canonicalText, nameKeyOf } from '../live/inputLimits';
import { playerOfTheMatch } from './potm';
import { inningsQuotaOvers } from './replay';
import { playerStats } from './stats';
import type { MatchState } from './types';

/**
 * A league: teams play each other once (round robin). Each fixture links to the match that was
 * scored for it; points and net run rate are derived from those matches, never typed in.
 */
export interface TournamentTeam {
  id: string;
  name: string;
  short: string;
}

/** League fixtures are the round robin; the knockouts are added later, from the table. */
export type FixtureStage = 'league' | 'semi' | 'final';

export interface Fixture {
  id: string;
  round: number;
  home: string;
  away: string;
  matchId?: string;
  /** Absent on every fixture saved before playoffs existed — those are league fixtures. */
  stage?: FixtureStage;
  /** The group this league fixture belongs to ('A', 'B', …) in a groups-format
   * tournament (item 70). Absent in every other format. */
  group?: string;
}

export interface Tournament {
  id: string;
  name: string;
  overs: number;
  teams: TournamentTeam[];
  fixtures: Fixture[];
  createdAt: number;
  /**
   * What kind of competition this is. Absent (every tournament saved before
   * series existed) means a league. A series is two teams over a fixed number
   * of matches: it reuses this whole model — fixtures, the match link, the
   * awards aggregation — with its own dressing (the series score instead of
   * a points table, no playoffs).
   */
  kind?: 'league' | 'series';
  /**
   * How the league fixtures are generated (item 70): 'league' (absent on
   * every tournament saved before formats existed) = single round-robin;
   * 'double' = every pair meets twice, home and away; 'groups' = the teams
   * split into groups of about four, a round-robin inside each group, and
   * the top two of each group go to the knockouts.
   */
  format?: 'league' | 'double' | 'groups';
  /**
   * The tournament's own logo: a gallery-picked local image, stored exactly
   * like a team logo (never a remote URL). It rides on the tournament's
   * posters and on the stream graphics of its matches, alongside the
   * Cricket with Moosa brand — never instead of it.
   */
  logoUrl?: string;
  /**
   * Whether this tournament has a public page in the directory (item 82).
   * Absent — every tournament saved before the directory existed — means
   * PUBLIC: the directory is how viewers find tournaments. `false` is the
   * organizer's off switch: the page is unpublished and stays unpublished.
   */
  isPublic?: boolean;
}

export interface TableRow {
  team: TournamentTeam;
  played: number;
  won: number;
  lost: number;
  tied: number;
  /** Abandoned: a point each, but not a tie. */
  noResult: number;
  points: number;
  nrr: number;
}

/** Circle method: every team meets every other once; with an odd count one team rests each round. */
export function roundRobin(teamIds: readonly string[], makeId: () => string): Fixture[] {
  const ids: (string | null)[] = [...teamIds];
  if (ids.length % 2 === 1) ids.push(null);
  const n = ids.length;
  const fixtures: Fixture[] = [];
  for (let round = 0; round < n - 1; round++) {
    for (let i = 0; i < n / 2; i++) {
      const a = ids[i];
      const b = ids[n - 1 - i];
      if (a && b) fixtures.push({ id: makeId(), round: round + 1, home: round % 2 ? b : a, away: round % 2 ? a : b });
    }
    // Keep the first in place, rotate the rest one step.
    ids.splice(1, 0, ids.pop() ?? null);
  }
  return fixtures;
}

/**
 * Double round-robin (item 70): the single round-robin, then the same
 * fixtures again with home and away swapped, in rounds after the first
 * leg's. Six teams → 15 + 15 = 30 league fixtures.
 */
export function doubleRoundRobin(teamIds: readonly string[], makeId: () => string): Fixture[] {
  const first = roundRobin(teamIds, makeId);
  const lastRound = Math.max(0, ...first.map((f) => f.round));
  const second = first.map((f) => ({ id: makeId(), round: f.round + lastRound, home: f.away, away: f.home }));
  return [...first, ...second];
}

/**
 * Groups + knockout fixtures (item 70): the teams split into groups of
 * about `groupSize` (balanced — 8 teams make two groups of 4, 6 teams two
 * of 3), a round-robin inside each group, every fixture tagged with its
 * group letter. The knockouts come later from playoffFixtures, as usual.
 */
export function groupRoundRobin(teamIds: readonly string[], makeId: () => string, groupSize = 4): { fixtures: Fixture[]; groups: string[][] } {
  const groupCount = Math.max(1, Math.ceil(teamIds.length / groupSize));
  const groups: string[][] = Array.from({ length: groupCount }, () => []);
  teamIds.forEach((id, i) => {
    // Deal the teams round-robin into the groups so the groups stay even
    // in size and mixed in entry order.
    groups[i % groupCount]!.push(id);
  });
  const fixtures: Fixture[] = [];
  groups.forEach((members, gi) => {
    const letter = String.fromCharCode(65 + gi);
    for (const f of roundRobin(members, makeId)) fixtures.push({ ...f, group: letter });
  });
  return { fixtures, groups };
}

/**
 * The points table per group for a groups-format tournament: each group's
 * own fixtures and teams through the same table the league uses. Empty
 * for every other format.
 */
export function groupTables(t: Tournament, matchOf: (matchId: string) => MatchState | undefined): { group: string; rows: TableRow[] }[] {
  const letters = [...new Set(t.fixtures.filter((f) => f.group).map((f) => f.group as string))].sort();
  return letters.map((letter) => {
    const fixtures = t.fixtures.filter((f) => f.group === letter);
    const ids = new Set(fixtures.flatMap((f) => [f.home, f.away]));
    const sub: Tournament = { ...t, teams: t.teams.filter((x) => ids.has(x.id)), fixtures };
    return { group: letter, rows: pointsTable(sub, matchOf) };
  });
}

/** Team names compared ignoring case and extra spaces, so "Team  A" still matches "team a". */
const norm = (name: string) => nameKeyOf(name);

/**
 * The fixture's two tournament team ids lined up with the match's own two sides
 * (match team 0 first), matched by NAME — the scorer may have entered the sides
 * in either order (toss, batting first). Null when the match's teams are not the
 * fixture's teams: crediting the wrong team is worse than leaving it out.
 */
export function fixtureSides(t: Tournament, f: Fixture, st: MatchState): [string, string] | null {
  const nameOf = (id: string) => norm(t.teams.find((x) => x.id === id)?.name ?? '');
  const byName = new Map<string, string>([
    [nameOf(f.home), f.home],
    [nameOf(f.away), f.away],
  ]);
  const a = byName.get(norm(st.setup.teams[0]?.name ?? ''));
  const b = byName.get(norm(st.setup.teams[1]?.name ?? ''));
  if (a === undefined || b === undefined || a === b) return null;
  return [a, b];
}

/** The tournament team that won this fixture's match, or null (no match, no result, tie / no result). */
export function fixtureWinner(t: Tournament, f: Fixture, matchOf: (matchId: string) => MatchState | undefined): string | null {
  const st = f.matchId ? matchOf(f.matchId) : undefined;
  if (!st?.result || st.result.kind !== 'won') return null;
  const pair = fixtureSides(t, f, st);
  return pair ? pair[st.result.winner] : null;
}

export const isLeagueFixture = (f: Fixture): boolean => !f.stage || f.stage === 'league';
export const isSemiFixture = (f: Fixture): boolean => f.stage === 'semi';
export const isFinalFixture = (f: Fixture): boolean => f.stage === 'final';

/** Every league fixture has a finished match: the table is settled and the knockouts can start. */
export function leagueComplete(t: Tournament, matchOf: (matchId: string) => MatchState | undefined): boolean {
  const league = t.fixtures.filter(isLeagueFixture);
  return league.length > 0 && league.every((f) => !!(f.matchId && matchOf(f.matchId)?.result));
}

/**
 * The two semi-finals to add once the league is done: 1st v 4th and 2nd v 3rd on
 * the points table, in one new round after the league's last. Empty when the
 * knockouts have already begun, the league is unfinished, or there are fewer
 * than four teams to seed.
 */
export function playoffFixtures(t: Tournament, matchOf: (matchId: string) => MatchState | undefined, makeId: () => string): Fixture[] {
  if (t.fixtures.some((f) => isSemiFixture(f) || isFinalFixture(f))) return [];
  if (!leagueComplete(t, matchOf)) return [];
  const round = Math.max(0, ...t.fixtures.map((f) => f.round)) + 1;
  if (t.format === 'groups') {
    // Groups + knockout: the top two of each group cross over in the semis
    // (A1 v B2, B1 v A2). Only the two-group shape has a clean semi-final
    // round; with more groups the organizer seeds the semis by hand — this
    // returns nothing rather than inventing quarter-finals.
    const tables = groupTables(t, matchOf);
    if (tables.length !== 2) return [];
    const [a, b] = tables;
    if (!a || !b || a.rows.length < 2 || b.rows.length < 2) return [];
    return [
      { id: makeId(), round, home: a.rows[0]!.team.id, away: b.rows[1]!.team.id, stage: 'semi' },
      { id: makeId(), round, home: b.rows[0]!.team.id, away: a.rows[1]!.team.id, stage: 'semi' },
    ];
  }
  if (t.teams.length < 4) return [];
  const seeds = pointsTable(t, matchOf).slice(0, 4).map((r) => r.team.id);
  return [
    { id: makeId(), round, home: seeds[0] as string, away: seeds[3] as string, stage: 'semi' },
    { id: makeId(), round, home: seeds[1] as string, away: seeds[2] as string, stage: 'semi' },
  ];
}

/**
 * The final to add once both semi-finals have a winner: the two winners meet in
 * one new round. Null while either semi is unfinished (or was tied — a tied
 * semi has no winner to send through), and once a final already exists.
 */
export function finalFixture(t: Tournament, matchOf: (matchId: string) => MatchState | undefined, makeId: () => string): Fixture | null {
  const semis = t.fixtures.filter(isSemiFixture);
  if (semis.length !== 2 || t.fixtures.some(isFinalFixture)) return null;
  const winners = semis.map((f) => fixtureWinner(t, f, matchOf));
  if (!winners[0] || !winners[1]) return null;
  const round = Math.max(0, ...t.fixtures.map((f) => f.round)) + 1;
  return { id: makeId(), round, home: winners[0], away: winners[1], stage: 'final' };
}

/** The tournament's champion: the final's winner, once the final has a result. */
export function champion(t: Tournament, matchOf: (matchId: string) => MatchState | undefined): TournamentTeam | null {
  const fin = t.fixtures.find(isFinalFixture);
  if (!fin) return null;
  const w = fixtureWinner(t, fin, matchOf);
  return t.teams.find((x) => x.id === w) ?? null;
}

/**
 * A series' fixtures: the same two teams meeting `count` times, home and away
 * alternating (match 1 has team A at home, match 2 team B, and so on). The
 * round is the match number — a series is read in order, not in rounds.
 */
export function seriesFixtures(teamA: string, teamB: string, count: number, makeId: () => string): Fixture[] {
  return Array.from({ length: count }, (_, i) => ({
    id: makeId(),
    round: i + 1,
    home: i % 2 === 0 ? teamA : teamB,
    away: i % 2 === 0 ? teamB : teamA,
    stage: 'league' as const,
  }));
}

export interface SeriesScore {
  /** Wins for t.teams[0] and t.teams[1]. */
  wins: [number, number];
  tied: number;
  noResult: number;
  played: number;
  /** Fixtures still to play (no result yet), including unplayed ones. */
  remaining: number;
  /** The side ahead on wins, or null when level. */
  leader: string | null;
  /**
   * The series winner once it cannot change: a side whose wins the other
   * cannot match with the matches left, or the leader when none are left.
   * Null while the series is still alive (and forever, if it ends level).
   */
  winner: string | null;
  /** Every fixture has a result. */
  complete: boolean;
}

/** The state of a two-team series, from its fixtures' matches (same result reading as the points table). */
export function seriesScore(t: Tournament, matchOf: (matchId: string) => MatchState | undefined): SeriesScore {
  const [a, b] = [t.teams[0]?.id, t.teams[1]?.id];
  const wins: [number, number] = [0, 0];
  let tied = 0;
  let noResult = 0;
  let played = 0;
  for (const f of t.fixtures) {
    const st = f.matchId ? matchOf(f.matchId) : undefined;
    if (!st?.result) continue;
    const pair = fixtureSides(t, f, st);
    if (!pair) continue;
    played += 1;
    if (st.result.kind === 'won') {
      const winnerId = pair[st.result.winner];
      if (winnerId === a) wins[0] += 1;
      else if (winnerId === b) wins[1] += 1;
    } else if (st.result.kind === 'tie') tied += 1;
    else noResult += 1;
  }
  const remaining = t.fixtures.length - played;
  const leader = wins[0] > wins[1] ? (a ?? null) : wins[1] > wins[0] ? (b ?? null) : null;
  let winner: string | null = null;
  if (a && b) {
    if (wins[0] > wins[1] + remaining) winner = a;
    else if (wins[1] > wins[0] + remaining) winner = b;
    else if (remaining === 0) winner = leader;
  }
  return { wins, tied, noResult, played, remaining, leader, winner, complete: remaining === 0 && t.fixtures.length > 0 };
}

/**
 * Points: win 2, tie or no result (abandoned) 1 each, loss 0. NRR = runs scored per over − runs conceded per
 * over, where a side bowled out or that declared is charged its full quota of overs (the standard rule).
 * A match's teams are matched to the fixture's teams by name, never by position; a match whose teams
 * do not match the fixture is left out of the table rather than credited to the wrong team.
 */
export function pointsTable(t: Tournament, matchOf: (matchId: string) => MatchState | undefined): TableRow[] {
  const rows = new Map(t.teams.map((team) => [team.id, { team, played: 0, won: 0, lost: 0, tied: 0, noResult: 0, points: 0, nrr: 0 }]));
  // Overs, not balls, so matches with different balls-per-over still add up correctly.
  const runs = new Map<string, { for: number; oversFor: number; against: number; oversAgainst: number }>();
  const acc = (id: string) => {
    let r = runs.get(id);
    if (!r) runs.set(id, (r = { for: 0, oversFor: 0, against: 0, oversAgainst: 0 }));
    return r;
  };

  for (const f of t.fixtures) {
    const st = f.matchId ? matchOf(f.matchId) : undefined;
    if (!st?.result) continue;
    const home = rows.get(f.home);
    const away = rows.get(f.away);
    if (!home || !away) continue;
    // Match the match's teams to the fixture's teams by name, not by position: the scorer
    // may have entered the sides in either order (toss, batting first). If a match's teams
    // do not match the fixture's teams, skip it — crediting the wrong team is worse than
    // leaving the fixture out of the table.
    const pair = fixtureSides(t, f, st);
    if (!pair) continue;
    home.played += 1;
    away.played += 1;
    const r = st.result;
    if (r.kind === 'won') {
      const winner = rows.get(pair[r.winner]);
      const loser = rows.get(pair[r.winner === 0 ? 1 : 0]);
      if (winner) {
        winner.won += 1;
        winner.points += 2;
      }
      if (loser) loser.lost += 1;
    } else {
      const column = r.kind === 'tie' ? 'tied' : 'noResult';
      home[column] += 1;
      away[column] += 1;
      home.points += 1;
      away.points += 1;
    }
    if (r.kind === 'abandoned') continue;
    const bpo = st.setup.rules.ballsPerOver;
    for (const inn of st.innings) {
      // A Super Over decides the match but never counts toward net run rate.
      if (inn.superOver) continue;
      const quota = inningsQuotaOvers(st, inn) * bpo;
      const batting = pair[inn.batting];
      const bowling = pair[inn.batting === 0 ? 1 : 0];
      const size = st.setup.teams[inn.batting].players.length;
      const allOut = inn.wickets >= (st.setup.rules.lastManStands ? size : size - 1);
      // A side bowled out — or that declared — is charged its full quota of overs (standard rule).
      const overs = (allOut || inn.declared ? quota : inn.legalBalls) / bpo;
      acc(batting).for += inn.runs;
      acc(batting).oversFor += overs;
      acc(bowling).against += inn.runs;
      acc(bowling).oversAgainst += overs;
    }
  }

  for (const [id, row] of rows) {
    const r = runs.get(id);
    if (r && r.oversFor > 0 && r.oversAgainst > 0) {
      row.nrr = r.for / r.oversFor - r.against / r.oversAgainst;
    }
  }
  // Points, then net run rate, then wins, then name — the same order every time.
  return [...rows.values()].sort(
    (a, b) => b.points - a.points || b.nrr - a.nrr || b.won - a.won || a.team.name.localeCompare(b.team.name),
  );
}

export interface Leaders {
  batters: { name: string; runs: number; balls: number }[];
  bowlers: { name: string; wickets: number; runs: number }[];
  /** Highest total of player-of-the-match scores across finished matches. */
  series: { name: string; score: number } | null;
}

/** Top run-scorers, wicket-takers and the player of the series, from the league's own matches. */
export function tournamentLeaders(t: Tournament, matchOf: (matchId: string) => MatchState | undefined, top = 5): Leaders {
  const states = t.fixtures.map((f) => (f.matchId ? matchOf(f.matchId) : undefined)).filter((s): s is MatchState => !!s);
  const stats = playerStats(states);
  const batters = stats
    .filter((s) => s.runs > 0)
    .sort((a, b) => b.runs - a.runs || a.balls - b.balls || a.name.localeCompare(b.name))
    .slice(0, top)
    .map((s) => ({ name: s.name, runs: s.runs, balls: s.balls }));
  const bowlers = stats
    .filter((s) => s.wickets > 0)
    .sort((a, b) => b.wickets - a.wickets || a.runsConceded - b.runsConceded || a.name.localeCompare(b.name))
    .slice(0, top)
    .map((s) => ({ name: s.name, wickets: s.wickets, runs: s.runsConceded }));
  const total = new Map<string, { name: string; score: number }>();
  for (const st of states) {
    for (const p of playerOfTheMatch(st, Number.MAX_SAFE_INTEGER)) {
      const k = nameKeyOf(p.name);
      const cur = total.get(k) ?? { name: canonicalText(p.name), score: 0 };
      cur.score = Math.round((cur.score + p.score) * 10) / 10;
      total.set(k, cur);
    }
  }
  const series = [...total.values()].sort((a, b) => b.score - a.score || a.name.localeCompare(b.name))[0] ?? null;
  return { batters, bowlers, series };
}

/** One point of Player-of-the-Tournament score per run, and this many per wicket. */
export const POTT_WICKET_POINTS = 20;

/** The Player-of-the-Tournament score: runs + 20 × wickets. Simple enough to print next to the award. */
export const pottPoints = (runs: number, wickets: number): number => runs + POTT_WICKET_POINTS * wickets;

export interface AwardRow {
  name: string;
  /** The team these numbers were scored for, as named on the matches themselves. */
  team: string;
  runs: number;
  balls: number;
  wickets: number;
  runsConceded: number;
  /** Player-of-the-Tournament points (runs + 20 × wickets). */
  points: number;
}

export interface TournamentAwards {
  batters: AwardRow[];
  bowlers: AwardRow[];
  playerOfTheTournament: AwardRow | null;
}

/**
 * The tournament's leaderboards with team names, and its Player of the Tournament.
 * The stat maths is playerStats' (the same aggregation the Player Rankings screen
 * uses) — this only joins each player back to the team they scored for, which
 * playerStats groups by but does not hand back. The join is by player name, so
 * two players with the same name on different tournament teams would share one
 * team label (the last one seen); their runs and wickets still stay separate,
 * because playerStats keeps them apart by team.
 */
export function tournamentAwards(t: Tournament, matchOf: (matchId: string) => MatchState | undefined, top = 10): TournamentAwards {
  const states = t.fixtures.map((f) => (f.matchId ? matchOf(f.matchId) : undefined)).filter((s): s is MatchState => !!s);
  const teamOf = new Map<string, string>();
  for (const st of states) {
    const teamNameOf = new Map(st.setup.teams.flatMap((tm) => tm.players.map((p) => [p.id, tm.name] as const)));
    const nameOf = new Map(st.setup.teams.flatMap((tm) => tm.players.map((p) => [p.id, p.name] as const)));
    const note = (playerId: string) => {
      const nm = nameOf.get(playerId);
      const tn = teamNameOf.get(playerId);
      if (nm && tn) teamOf.set(norm(nm), tn);
    };
    for (const inn of st.innings) {
      for (const b of inn.batters) note(b.player);
      for (const b of inn.bowlers) note(b.player);
    }
  }
  const rows: AwardRow[] = playerStats(states).map((s) => ({
    name: s.name,
    team: teamOf.get(norm(s.name)) ?? '',
    runs: s.runs,
    balls: s.balls,
    wickets: s.wickets,
    runsConceded: s.runsConceded,
    points: pottPoints(s.runs, s.wickets),
  }));
  const batters = rows
    .filter((r) => r.runs > 0)
    .sort((a, b) => b.runs - a.runs || a.balls - b.balls || a.name.localeCompare(b.name))
    .slice(0, top);
  const bowlers = rows
    .filter((r) => r.wickets > 0)
    .sort((a, b) => b.wickets - a.wickets || a.runsConceded - b.runsConceded || a.name.localeCompare(b.name))
    .slice(0, top);
  const playerOfTheTournament =
    rows
      .filter((r) => r.points > 0)
      .sort((a, b) => b.points - a.points || b.wickets - a.wickets || b.runs - a.runs || a.name.localeCompare(b.name))[0] ?? null;
  return { batters, bowlers, playerOfTheTournament };
}
