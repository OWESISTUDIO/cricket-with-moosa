import { nameKeyOf } from '../live/inputLimits';
import { mergeLinkedStats, type CareerLink } from './career';
import { battingAverage, playerStats, strikeRate } from './stats';
import type { MatchState } from './types';

/**
 * The career line behind the full-screen BATSMAN PROFILE stream graphic
 * (item 9): the same aggregation the Player Rankings and the player page
 * read — playerStats over every match stored on this phone (the match being
 * played included, as on those surfaces), with recorded team moves merged
 * into one career (item 71). Every number here is counted from stored
 * scorecards; nothing is estimated or filled in.
 */
export interface BatsmanProfile {
  name: string;
  /** The team this profile was picked for (the side he is batting for now). */
  team: string;
  matches: number;
  runs: number;
  /** Null until he has been dismissed in his career — the stats module's own
   * rule (no dismissals means no average, not his runs total). */
  average: number | null;
  /** Null until he has faced a ball. */
  strikeRate: number | null;
  hundreds: number;
  fifties: number;
  highest: number;
  highestNotOut: boolean;
}

const same = (a: string, b: string) => nameKeyOf(a) === nameKeyOf(b);

/**
 * One batsman's career profile, or null when he has no recorded innings.
 * Same-name players on different teams stay apart (the stats identity
 * model): the career whose teams include `teamName` wins; a single
 * name-only match is used when there is just one candidate.
 */
export function batsmanProfile(name: string, teamName: string, states: readonly MatchState[], links: readonly CareerLink[] = []): BatsmanProfile | null {
  const rows = mergeLinkedStats(playerStats(states), links).filter((r) => same(r.name, name));
  if (!rows.length) return null;
  const row = rows.find((r) => r.teams.some((t) => same(t, teamName))) ?? (rows.length === 1 ? rows[0] : undefined);
  if (!row) return null;
  return {
    name: row.name,
    team: teamName,
    matches: row.matches,
    runs: row.runs,
    average: battingAverage(row),
    strikeRate: row.balls ? strikeRate(row) : null,
    hundreds: row.hundreds,
    fifties: row.fifties,
    highest: row.highest,
    highestNotOut: row.highestNotOut,
  };
}
