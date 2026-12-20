import type { DismissalKind, Extra, MatchEvent, NoBallRunsFrom, PlayerId } from '@/engine/types';

type BallEvent = Extract<MatchEvent, { type: 'ball' }>;

/**
 * The scoring pad's extra/wicket choices, in one place so every surface
 * (owner pad, joining/web remote, camera split and sheet — all the same
 * ScoringPanel) offers exactly the same balls. Pure: the sheet renders
 * these and sends what buildExtraBall makes.
 */

/** Runs the scorer can pick on an extra. Wide/no-ball runs are in addition
 * to the penalty; a wide to the boundary is 4 additional (5 total), and
 * overthrows take any of them to 5 or 6. */
export function extraRunOptions(extra: Extra): number[] {
  return extra === 'bye' || extra === 'legbye' ? [1, 2, 3, 4, 5, 6] : [0, 1, 2, 3, 4, 5, 6];
}

/** Runs completed before a run out (overthrows included). */
export const RUN_OUT_RUNS: number[] = [0, 1, 2, 3, 4, 5];

export type ExtraWicket = 'none' | 'stumped' | 'runout';

/**
 * Wickets that can fall on this extra, as the engine allows them: a wide
 * can stump or run out, every other extra only a run out. A wide bowled
 * on a free hit cannot stump (only a run out stands on a free hit).
 */
export function extraWicketOptions(extra: Extra, freeHit: boolean): ExtraWicket[] {
  if (extra === 'wide' && !freeHit) return ['none', 'stumped', 'runout'];
  return ['none', 'runout'];
}

export interface ExtraBallChoice {
  extra: Extra;
  /** Runs run/hit, not counting the wide/no-ball penalty. */
  runs: number;
  /** No-ball only: where the runs came from. */
  from?: NoBallRunsFrom;
  wicketKind?: Extract<DismissalKind, 'stumped' | 'runout'>;
  out?: PlayerId;
  fielder?: PlayerId;
}

/** The ball event for an extra-sheet tap, boundary flag exactly where the
 * engine accepts one: 4 off the bat/byes, 6 only off the bat on a no-ball,
 * never on a wide, never on a wicket ball, 5/6 all-run stays unmarked. */
export function buildExtraBall(choice: ExtraBallChoice): BallEvent {
  const { extra, runs, wicketKind, out, fielder } = choice;
  const from = choice.from ?? 'bat';
  const boundary =
    !wicketKind &&
    extra !== 'wide' &&
    (runs === 4 || (runs === 6 && extra === 'noball' && from === 'bat'));
  return {
    type: 'ball',
    runs,
    extra,
    ...(extra === 'noball' ? { noBallRunsFrom: from } : {}),
    ...(boundary ? { boundary: true } : {}),
    ...(wicketKind && out
      ? { wicket: { kind: wicketKind, out, ...(fielder ? { fielder } : {}) } }
      : {}),
  };
}

/** What the undo bar says: the thing actually undone, not always a ball. */
export function undoMessageFor(event: MatchEvent, name: (id: PlayerId) => string): string {
  switch (event.type) {
    case 'ball':
      return 'Last ball undone.';
    case 'batter':
      return `${name(event.player)} pick undone.`;
    case 'bowler':
      return `${name(event.player)} pick undone.`;
    case 'openers':
      return 'Openers pick undone.';
    case 'swap':
      return 'Strike swap undone.';
    case 'end-innings':
      return 'End innings undone.';
    case 'super-over':
      return 'Super Over undone.';
  }
}
