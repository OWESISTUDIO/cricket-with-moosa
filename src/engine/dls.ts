import type { MatchState } from './types';

/**
 * A simplified, transparent DLS-style par-score model. THIS IS NOT OFFICIAL DLS:
 * the real method uses a large table fitted to thousands of matches and a
 * licensed computer program. This model keeps the same SHAPE — a chase's worth
 * is its overs and wickets expressed as a "resource %" — with one small formula
 * anyone can check:
 *
 *   resource(oversLeft, wicketsLost) = 100 × (oversLeft / fullOvers) × √((10 − wicketsLost) / 10)
 *
 * Overs scale linearly; wickets bend the curve (with half the wickets gone the
 * remaining overs are worth about 71% of their full value; with one wicket
 * left, about 32%). When overs are cut after the first innings, the chasing
 * side loses the resource difference between its old and new overs-left at the
 * wickets it has lost, and its target is scaled by the resource it has left:
 *
 *   revisedTarget = floor(firstInningsRuns × team2Resource / 100) + 1
 *
 * A cut DURING the first innings cuts both sides equally, so it never creates
 * a revised target here. The par score during a chase is the score the chasing
 * side needs to be level RIGHT NOW: the first innings' runs scaled by the
 * fraction of the chase's own resource already used.
 */

/** Resource remaining, as a % of a full innings, with `oversLeft` overs and `wicketsLost` wickets gone. */
export function resourcePct(oversLeft: number, wicketsLost: number, fullOvers: number): number {
  if (fullOvers <= 0 || oversLeft <= 0) return 0;
  const wk = Math.min(10, Math.max(0, wicketsLost));
  return 100 * (Math.min(oversLeft, fullOvers) / fullOvers) * Math.sqrt((10 - wk) / 10);
}

export interface CutOutcome {
  /** The chasing side's total resource after the cut (% of a full innings). */
  team2Resource: number;
  /** The target that resource implies: floor(runs × resource / 100) + 1. */
  target: number;
}

/**
 * What an overs cut does to a chase: from `fromOvers` to `toOvers` total, with
 * `ballsBowled` balls and `wicketsLost` wickets already gone in the chase.
 * `prior` carries the bookkeeping of an earlier cut (setup.dls), so a second
 * cut takes away only what this cut destroys. Resource can be given back by
 * raising the overs again, but never above the full 100%.
 */
export function applyCut(input: {
  firstRuns: number;
  fromOvers: number;
  toOvers: number;
  ballsBowled: number;
  wicketsLost: number;
  ballsPerOver: number;
  prior?: { innings1Overs: number; team2Resource: number };
}): CutOutcome {
  const fullOvers = input.prior?.innings1Overs ?? input.fromOvers;
  const before = input.prior?.team2Resource ?? 100;
  const bowledOvers = input.ballsBowled / input.ballsPerOver;
  const destroyed =
    resourcePct(input.fromOvers - bowledOvers, input.wicketsLost, fullOvers) -
    resourcePct(input.toOvers - bowledOvers, input.wicketsLost, fullOvers);
  const team2Resource = Math.min(100, Math.max(0, before - destroyed));
  return { team2Resource, target: Math.floor((input.firstRuns * team2Resource) / 100) + 1 };
}

/**
 * The par score for the chase in progress: the score the chasing side needs to
 * have reached by this ball to be exactly level under the model. Null when
 * there is no chase (first innings, super over, match over, nothing bowled).
 */
export function parScore(state: MatchState): number | null {
  if (state.result || state.innings.length !== 2) return null;
  const first = state.innings[0];
  const inn = state.innings[1];
  if (!first || !inn || inn.legalBalls === 0) return null;
  const bpo = state.setup.rules.ballsPerOver;
  const oversLeft = state.setup.overs - inn.legalBalls / bpo;
  // Resource is measured against the FIRST innings' allocation, and the
  // chase's total is what the cut left it (team2Resource) — not 100. Reading
  // the cut overs as a whole innings made a level chase look far behind:
  // 160 cut to a 10-over chase (target 81), 40/0 off 5 overs is level, but
  // the old maths called par 80.
  const fullOvers = state.setup.dls?.innings1Overs ?? state.setup.overs;
  const total = state.setup.dls?.team2Resource ?? 100;
  const remaining = resourcePct(oversLeft, inn.wickets, fullOvers);
  if (total <= 0) return null;
  const used = Math.min(total, Math.max(0, total - remaining));
  return Math.floor((first.runs * used) / 100);
}
