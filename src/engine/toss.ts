import type { MatchSetup } from './types';

/**
 * The toss, as pure decisions: when a match is offered one, and how a flip lands.
 * The screen (app/toss) and the start actions (success screen, scheduled cards)
 * share these so the rule lives in exactly one place.
 */

/**
 * A match is offered its toss at the moment it is started: no toss recorded yet,
 * not already started (a match started earlier without one is never dragged back),
 * and no event scored yet — the toss fixes who bats first, so it cannot be taken
 * once play exists.
 */
export function tossPending(setup: MatchSetup, startedAt: number | null | undefined, eventCount: number): boolean {
  return setup.toss === undefined && startedAt == null && eventCount === 0;
}

/**
 * The winner of a random flip, from a roll in [0, 1): a fair coin between the
 * two teams. There is no call — team names are not head/tail (FAISAL).
 */
export function randomWinner(roll: number): 0 | 1 {
  return roll < 0.5 ? 0 : 1;
}
