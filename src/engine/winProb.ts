import { chase } from './replay';
import type { MatchState } from './types';

/**
 * Win probability for a chase — a simple, transparent ESTIMATE, not a model
 * trained on real matches. It is shown labelled as an estimate wherever it
 * appears (the scoreboard's rotating facts and the live viewer page).
 *
 * The model, in full:
 *   1. Project the rest of the chase at the side's current scoring rate,
 *      damped by the wickets in hand: with every wicket down the expected
 *      rate is scaled toward 55% of the current rate (a side 9 down rarely
 *      keeps swinging at the same pace), with all wickets in hand it is the
 *      current rate itself.
 *   2. The gap between that projection and the target (with a half-run
 *      continuity step, so "projected exactly level" is a coin flip) is
 *      turned into a probability with a normal curve whose spread is the
 *      natural ball-to-ball noise of a chase: about 1.9 runs of standard
 *      deviation per remaining ball, shrinking as the balls run out.
 *   3. The answer is clamped to 1–99: no chase is ever shown as certain.
 *
 * Only a chase has a win probability here: no target, no estimate. Before the
 * first ball of the chase there is no current rate to project from, so there
 * is no estimate then either.
 */
export interface WinProbability {
  /** The batting (chasing) side's chance, 1–99. */
  batting: number;
  /** The bowling side's chance: 100 − batting. */
  bowling: number;
}

/** Standard normal CDF (Abramowitz–Stegun), good to ~1e-4 — plenty for a percentage. */
function phi(z: number): number {
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const poly = t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  const p = 1 - Math.exp(-(z * z) / 2) / Math.sqrt(2 * Math.PI) * poly;
  return z >= 0 ? p : 1 - p;
}

export function winProbability(state: MatchState): WinProbability | null {
  if (state.result) return null;
  const need = chase(state);
  if (!need || state.target === null) return null;
  const inn = state.current;
  if (inn.legalBalls === 0 || need.balls <= 0) return null;
  const size = state.setup.teams[inn.batting].players.length;
  const maxWickets = inn.superOver ? 2 : state.setup.rules.lastManStands ? size : size - 1;
  const wicketsLeft = Math.max(0, maxWickets - inn.wickets);
  if (wicketsLeft === 0) return null;
  // The expected scoring rate for what remains: the current rate, damped by
  // how much batting is left (see the header: 55% of it with one wicket left,
  // all of it with every wicket in hand).
  const crrPerBall = inn.runs / inn.legalBalls;
  const wicketFactor = 0.55 + 0.45 * (wicketsLeft / maxWickets);
  const projected = inn.runs + crrPerBall * wicketFactor * need.balls;
  const sigma = 1.9 * Math.sqrt(need.balls);
  const p = phi((projected - (state.target - 0.5)) / sigma);
  const batting = Math.min(99, Math.max(1, Math.round(p * 100)));
  return { batting, bowling: 100 - batting };
}
