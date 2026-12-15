import { nameKeyOf } from '../live/inputLimits';
import { playerStats } from './stats';
import type { MatchState } from './types';

/**
 * History questions the app can answer from the matches stored on this phone:
 * how two teams have fared against each other (item 27), one team's overall
 * record and best players (item 35), and a batsman's recent innings (item 28).
 * All name-based, like the rest of the stats (see stats.ts for the identity
 * limits that come with that).
 */

const same = (a: string, b: string) => nameKeyOf(a) === nameKeyOf(b);

export interface HeadToHead {
  /** Matches between the two with a result (live/unstarted meetings do not count). */
  played: number;
  /** Wins, in the order the two names were passed in. */
  wins: [number, number];
  tied: number;
  /** Abandoned / no-result meetings — counted separately, NEVER as ties (FAISAL's totals include ties; a washout is not a tie). */
  noResult: number;
}

/**
 * The all-time head-to-head between two teams from stored match states, or
 * null when they have never finished a match against each other (the UI shows
 * nothing then, rather than a row of zeros).
 */
export function headToHead(aName: string, bName: string, states: readonly MatchState[]): HeadToHead | null {
  let played = 0;
  const wins: [number, number] = [0, 0];
  let tied = 0;
  let noResult = 0;
  for (const st of states) {
    const [t0, t1] = st.setup.teams;
    if (!t0 || !t1) continue;
    const aIdx = same(t0.name, aName) && same(t1.name, bName) ? 0 : same(t0.name, bName) && same(t1.name, aName) ? 1 : -1;
    if (aIdx < 0) continue;
    const r = st.result;
    if (!r) continue; // not finished — not a played meeting yet
    played++;
    if (r.kind === 'won') {
      // aIdx says where team A sits in this match's setup; map the winner back to [A, B].
      const winnerIsA = (r.winner === 0) === (aIdx === 0);
      wins[winnerIsA ? 0 : 1]++;
    }
    else if (r.kind === 'tie') tied++;
    else noResult++;
  }
  return played ? { played, wins, tied, noResult } : null;
}

export interface TeamRecord {
  /** Matches with a result (a live or unstarted match is not in the record yet). */
  played: number;
  won: number;
  lost: number;
  tied: number;
  noResult: number;
  topScorer?: { name: string; runs: number };
  topBowler?: { name: string; wickets: number };
}

/** One team's record from stored states, with its top run-scorer and wicket-taker (playerStats does the adding up). */
export function teamRecord(teamName: string, states: readonly MatchState[]): TeamRecord {
  const mine = states.filter((st) => st.setup.teams.some((t) => same(t.name, teamName)));
  let won = 0;
  let lost = 0;
  let tied = 0;
  let noResult = 0;
  for (const st of mine) {
    const r = st.result;
    if (!r) continue;
    if (r.kind === 'won') {
      if (same(st.setup.teams[r.winner]?.name ?? '', teamName)) won++;
      else lost++;
    } else if (r.kind === 'tie') tied++;
    else noResult++;
  }
  // Who batted / bowled FOR this team, so the career rows can be told apart
  // from the same names playing against it (playerStats itself is team-keyed
  // but does not hand the team back). The record's tops come from finished
  // matches only — a live match is not part of the record yet.
  const finished = mine.filter((st) => st.result);
  const battedFor = new Set<string>();
  const bowledFor = new Set<string>();
  const names = (st: MatchState) => new Map(st.setup.teams.flatMap((t) => t.players.map((p) => [p.id, p.name] as const)));
  for (const st of finished) {
    const nm = names(st);
    for (const inn of st.innings) {
      const batting = st.setup.teams[inn.batting];
      const bowling = st.setup.teams[inn.batting === 0 ? 1 : 0];
      if (batting && same(batting.name, teamName)) for (const b of inn.batters) { const n = nm.get(b.player); if (n) battedFor.add(n); }
      if (bowling && same(bowling.name, teamName)) for (const b of inn.bowlers) { const n = nm.get(b.player); if (n) bowledFor.add(n); }
    }
  }
  const stats = playerStats(finished);
  const topScorer = stats.filter((s) => battedFor.has(s.name)).sort((a, b) => b.runs - a.runs)[0];
  const topBowler = stats.filter((s) => bowledFor.has(s.name)).sort((a, b) => b.wickets - a.wickets)[0];
  return {
    played: won + lost + tied + noResult,
    won,
    lost,
    tied,
    noResult,
    ...(topScorer && topScorer.runs > 0 ? { topScorer: { name: topScorer.name, runs: topScorer.runs } } : {}),
    ...(topBowler && topBowler.wickets > 0 ? { topBowler: { name: topBowler.name, wickets: topBowler.wickets } } : {}),
  };
}

export interface FormInnings {
  runs: number;
  balls: number;
  out: boolean;
}

/**
 * A batsman's last `count` innings for one team, oldest first: runs, balls and
 * whether he was out — the raw material of the form graphic (item 28) and the
 * mini form line. States must arrive in match order (oldest first); innings in
 * which he did not bat do not appear. Empty when he has never batted for the
 * team (the UI then shows nothing, not a row of ducks).
 */
export function batsmanForm(playerName: string, teamName: string, states: readonly MatchState[], count = 5): FormInnings[] {
  const out: FormInnings[] = [];
  for (const st of states) {
    const nm = new Map(st.setup.teams.flatMap((t) => t.players.map((p) => [p.id, p.name] as const)));
    for (const inn of st.innings) {
      const batting = st.setup.teams[inn.batting];
      if (!batting || !same(batting.name, teamName)) continue;
      for (const b of inn.batters) {
        if (nm.get(b.player) === playerName || same(nm.get(b.player) ?? '', playerName)) {
          out.push({ runs: b.runs, balls: b.balls, out: !!b.out });
        }
      }
    }
  }
  return out.slice(-count);
}

/** "34, 12, 56*, 0, 21*" — the compact form line (a star marks not out). */
export function formLine(form: readonly FormInnings[]): string {
  return form.map((f) => `${String(f.runs)}${f.out ? '' : '*'}`).join(', ');
}

export interface Matchup {
  balls: number;
  runs: number;
  outs: number;
}

/** Dismissals a bowler is credited with — a run out is not his wicket. */
const BOWLER_WICKETS = new Set(['bowled', 'caught', 'lbw', 'stumped', 'hitwicket']);

/**
 * Counts one pair's meetings from ball marks: every delivery the batter faced
 * from this bowler (a wide is not faced; a no-ball is), the runs he scored off
 * him (bat runs — the no-ball penalty is not the batter's), and the times the
 * bowler dismissed him (run outs excluded). Shared by the all-history matchup
 * and the in-match one the graphics carry.
 */
function countPair(
  states: readonly MatchState[],
  ids: (st: MatchState) => { batter: string | null; bowler: string | null },
): Matchup {
  let balls = 0;
  let runs = 0;
  let outs = 0;
  for (const st of states) {
    const { batter, bowler } = ids(st);
    if (!batter || !bowler) continue;
    for (const inn of st.innings) {
      for (const mark of [...inn.overs.flat(), ...inn.thisOver]) {
        if (mark.batter !== batter || mark.bowler !== bowler) continue;
        if (mark.label.startsWith('Wd')) continue;
        balls++;
        runs += mark.runs;
        if (mark.kind === 'wicket' && mark.dismissal && BOWLER_WICKETS.has(mark.dismissal)) outs++;
      }
    }
  }
  return { balls, runs, outs };
}

/**
 * A batsman-vs-bowler record across stored matches (item 37): balls faced,
 * runs, dismissals. Players are found by name in each match's setup (ids are
 * minted per match). Null when the pair has never met — the UI shows nothing
 * rather than a row of zeros.
 */
export function matchup(batterName: string, bowlerName: string, states: readonly MatchState[]): Matchup | null {
  const m = countPair(states, (st) => {
    let batter: string | null = null;
    let bowler: string | null = null;
    for (const t of st.setup.teams) {
      for (const p of t.players) {
        if (same(p.name, batterName)) batter = p.id;
        if (same(p.name, bowlerName)) bowler = p.id;
      }
    }
    return { batter, bowler };
  });
  return m.balls > 0 ? m : null;
}

/** The same record inside one live match, by player id — what the batter and
 * bowler stream graphics carry. Null when the pair has not met yet. */
export function matchupInMatch(state: MatchState, batterId: string, bowlerId: string): Matchup | null {
  const m = countPair([state], () => ({ batter: batterId, bowler: bowlerId }));
  return m.balls > 0 ? m : null;
}

/** "12 balls · 18 runs · 2 baar out" — the one-line form of a matchup. */
export function matchupLine(m: Matchup): string {
  return `${String(m.balls)} balls · ${String(m.runs)} runs · ${String(m.outs)} baar out`;
}
