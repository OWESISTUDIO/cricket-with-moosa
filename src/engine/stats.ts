import { canonicalText, nameKeyOf } from '../live/inputLimits';
import type { MatchState } from './types';

/**
 * Career numbers across every match on this phone.
 *
 * Identity is the known weak spot, kept name-based on purpose so old matches (which have no
 * stable player ids — every match mints its own) still add up. Players are grouped by
 * (team name, player name): two "Ahmed"s on opposing teams in the same match stay separate,
 * and the same name on the same-named team still merges across matches, as before. That is
 * not real identity — the same person on a renamed team splits, and two different players
 * who share a name AND a team still merge. Fixing that properly needs a stable player id
 * carried across matches, which is a product decision plus a migration of saved matches,
 * and is out of scope here.
 */
export interface PlayerStats {
  name: string;
  /** The team these numbers were earned FOR. Identity across teams is a
   * separate, explicit link (engine/career + the player-links registry):
   * per-team stats stay per-team, career totals merge only linked rows. */
  team: string;
  matches: number;
  innings: number;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  outs: number;
  /** Innings of 100+ and of 50–99, counted per innings row (the "100/50" line
   * on a batsman profile). A hundred is never also counted as a fifty. */
  hundreds: number;
  fifties: number;
  highest: number;
  highestNotOut: boolean;
  wickets: number;
  ballsBowled: number;
  runsConceded: number;
  bestWickets: number;
  bestRuns: number;
}

const key = (name: string) => nameKeyOf(name);
/** One player on one side: the team name is part of the identity, so same-name players on opposing teams never merge. */
const playerKey = (teamName: string, name: string) => `${key(teamName)}\n${key(name)}`;

export function playerStats(states: readonly MatchState[]): PlayerStats[] {
  const all = new Map<string, PlayerStats>();
  const get = (teamName: string, name: string): PlayerStats => {
    const k = playerKey(teamName, name);
    let s = all.get(k);
    if (!s) {
      s = { name: canonicalText(name), team: canonicalText(teamName), matches: 0, innings: 0, runs: 0, balls: 0, fours: 0, sixes: 0, outs: 0, hundreds: 0, fifties: 0, highest: 0, highestNotOut: false, wickets: 0, ballsBowled: 0, runsConceded: 0, bestWickets: 0, bestRuns: -1 };
      all.set(k, s);
    }
    return s;
  };

  for (const st of states) {
    const names = new Map(st.setup.teams.flatMap((t) => t.players.map((p) => [p.id, p.name] as const)));
    const played = new Set<string>();
    // Best bowling is judged per match, so both innings of the same match are added up first.
    const matchBowling = new Map<string, { wickets: number; runs: number }>();
    for (const inn of st.innings) {
      const battingTeam = st.setup.teams[inn.batting]?.name ?? '';
      const bowlingTeam = st.setup.teams[inn.batting === 0 ? 1 : 0]?.name ?? '';
      for (const b of inn.batters) {
        const n = names.get(b.player);
        if (!n) continue;
        const s = get(battingTeam, n);
        played.add(playerKey(battingTeam, n));
        s.innings += 1;
        s.runs += b.runs;
        s.balls += b.balls;
        s.fours += b.fours;
        s.sixes += b.sixes;
        if (b.out) s.outs += 1;
        if (b.runs >= 100) s.hundreds += 1;
        else if (b.runs >= 50) s.fifties += 1;
        if (b.runs > s.highest || (b.runs === s.highest && !b.out)) {
          s.highest = b.runs;
          s.highestNotOut = !b.out;
        }
      }
      for (const b of inn.bowlers) {
        const n = names.get(b.player);
        if (!n) continue;
        const s = get(bowlingTeam, n);
        played.add(playerKey(bowlingTeam, n));
        s.wickets += b.wickets;
        s.ballsBowled += b.balls;
        s.runsConceded += b.runs;
        const agg = matchBowling.get(playerKey(bowlingTeam, n)) ?? { wickets: 0, runs: 0 };
        agg.wickets += b.wickets;
        agg.runs += b.runs;
        matchBowling.set(playerKey(bowlingTeam, n), agg);
      }
    }
    for (const [k, agg] of matchBowling) {
      const s = all.get(k);
      if (!s) continue;
      // bestRuns -1 means no spell recorded yet.
      if (s.bestRuns < 0 || agg.wickets > s.bestWickets || (agg.wickets === s.bestWickets && agg.runs < s.bestRuns)) {
        s.bestWickets = agg.wickets;
        s.bestRuns = agg.runs;
      }
    }
    for (const k of played) {
      const s = all.get(k);
      if (s) s.matches += 1;
    }
  }
  return [...all.values()];
}

/**
 * A player who exists (saved-team roster, or a match squad) but has not
 * batted or bowled yet has no playerStats row — playerStats only creates
 * rows from innings. Screens must show this zero profile for them, never
 * "Player not found" (FAISAL, 2026-12-21: every player in every team).
 */
export function zeroPlayerStats(name: string, team = ''): PlayerStats {
  return { name: canonicalText(name), team: canonicalText(team), matches: 0, innings: 0, runs: 0, balls: 0, fours: 0, sixes: 0, outs: 0, hundreds: 0, fifties: 0, highest: 0, highestNotOut: false, wickets: 0, ballsBowled: 0, runsConceded: 0, bestWickets: 0, bestRuns: -1 };
}

/** No dismissals yet means no average — null, not the runs total (which reads like an average). */
export const battingAverage = (s: PlayerStats): number | null => (s.outs ? s.runs / s.outs : null);
export const strikeRate = (s: PlayerStats) => (s.balls ? (s.runs * 100) / s.balls : 0);
export const economy = (s: PlayerStats, ballsPerOver = 6) => (s.ballsBowled ? (s.runsConceded * ballsPerOver) / s.ballsBowled : 0);
