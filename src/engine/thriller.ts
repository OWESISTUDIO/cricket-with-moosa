import { inningsQuotaOvers } from './replay';
import type { MatchState } from './types';

/**
 * The thriller rule (item 43) — when a chase becomes a thriller, stated plainly:
 *
 * A chase (second innings or later, target set) with NO result yet is a thriller
 * when it reaches its last two overs with the game still alive and steep:
 *   - balls left between 1 and 2 overs (2 × ballsPerOver),
 *   - at least 2 runs still needed (1 needed is a formality, not tension),
 *   - required run rate at least 9.00 (a steep ask at the death),
 *   - at least one wicket in hand.
 *
 * It can never fire in the first innings (no target), after a result, or once
 * the chase is decided either way (target reached, all out, or no balls left).
 * The scoreboard answers with an urgent THRILLER fact, a red frame on the bar
 * and the same line on the TV bug strip.
 */
export function isThriller(state: MatchState): boolean {
  if (state.result) return false;
  if (state.innings.length < 2 || state.target == null) return false;
  const inn = state.current;
  if (inn.closed) return false;
  const bpo = state.setup.rules.ballsPerOver;
  const ballsLeft = inningsQuotaOvers(state, inn) * bpo - inn.legalBalls;
  if (ballsLeft < 1 || ballsLeft > 2 * bpo) return false;
  const runsNeeded = state.target - inn.runs;
  if (runsNeeded < 2) return false;
  const maxWickets = inn.superOver ? 2 : state.setup.teams[inn.batting].players.length - 1;
  if (inn.wickets >= maxWickets) return false;
  const rrr = (runsNeeded / ballsLeft) * bpo;
  return rrr >= 9;
}
