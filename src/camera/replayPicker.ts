import { feed } from '@/engine/feed';
import type { BallMark, MatchEvent, MatchSetup, MatchState } from '@/engine/types';

/**
 * The replay picker's data (FAISAL, 2026-12-18): over by over, the way
 * the scoreboard shows it — pick an over from the dropdown (this over
 * selected by default), the balls below in scoreboard circles left to
 * right, each with the score after it and how many runs it brought.
 * The old picker was a wrap of "2.3 · 4" pills for the last 18 balls:
 * no over choice, no score, nothing like the scoreboard.
 */
export type ReplayBallState = 'ok' | 'no-time' | 'before-recording';

/**
 * Whether a ball can actually be replayed on this phone (issue 33).
 * A ball with no scored time on this phone, or one bowled before the
 * recording started, used to look tappable and then do nothing (or
 * promise the last ball and not play it). The picker dims these and
 * says why. No pieces known (joining scorer: the camera phone holds
 * the recording) reads 'ok' — the camera decides there.
 */
export function replayBallState(
  at: number,
  pieces: readonly { start: number; end?: number }[] | undefined,
): ReplayBallState {
  if (!at || !Number.isFinite(at)) return 'no-time';
  if (!pieces?.length) return 'ok';
  const firstStart = Math.min(...pieces.map((p) => p.start));
  // The replay cut is the 10 s ending at the ball: a ball whose whole
  // window sits before the first piece has nothing to show. A ball
  // just after recording start still shows what was recorded.
  if (at <= firstStart) return 'before-recording';
  return 'ok';
}

export interface ReplayBall {
  /** Index into match.events, for the replay time + card. */
  eventIndex: number;
  mark: BallMark;
  /** "2.3" — over.ball as scorers say it (1-based over). */
  overBall: string;
  /** Runs the ball added, penalty included (a wide is 1). */
  runs: number;
  /** Team score right after the ball, "45-2". */
  scoreAfter: string;
  /** Can this phone replay it (issue 33)? Absent = not judged here. */
  state?: ReplayBallState;
}

export interface ReplayOver {
  key: string;
  innings: number;
  /** 1-based over number within the innings. */
  over: number;
  balls: ReplayBall[];
  /** Empty circles still to come in this over (legal balls left). */
  emptySlots: number;
  totalRuns: number;
  wickets: number;
  /** Score at the end of the over (or after its last ball so far). */
  scoreAfter: string | null;
  isCurrent: boolean;
}

export interface ReplayPickerData {
  /** Every over with a ball, plus the current over even before its first
   * ball, oldest first. */
  overs: ReplayOver[];
  /** The over selected by default: this over. */
  currentKey: string | null;
}

const ballRuns = (b: BallMark, setup: MatchSetup) =>
  b.runs + (b.label.startsWith('Wd') ? setup.rules.wideRuns : b.label.startsWith('Nb') ? setup.rules.noBallRuns : 0);

export function replayPickerData(
  setup: MatchSetup,
  events: readonly MatchEvent[],
  state: MatchState,
  opts?: { times?: readonly number[]; pieces?: readonly { start: number; end?: number }[] },
): ReplayPickerData {
  const bpo = setup.rules.ballsPerOver;
  // Feed balls are newest-first; reversed they align 1:1 with the
  // innings' deliveries in order, carrying each ball's score and its
  // event index (the feed id is the event step).
  const feedBalls = feed(setup, events)
    .filter((it) => it.kind === 'ball')
    .reverse();
  let cursor = 0;
  const overs: ReplayOver[] = [];
  let currentKey: string | null = null;

  state.innings.forEach((inn, innIdx) => {
    const groups: { balls: BallMark[]; current: boolean }[] = [
      ...inn.overs.map((balls) => ({ balls, current: false })),
      { balls: inn.thisOver, current: innIdx === state.innings.length - 1 },
    ];
    groups.forEach((g, overIdx) => {
      const balls: ReplayBall[] = g.balls.map((mark, i) => {
        const f = feedBalls[cursor];
        cursor += 1;
        const legalBefore = g.balls.slice(0, i).filter((b) => b.legal).length;
        const eventIndex = f ? Number(f.id.split('-')[1]) - 1 : -1;
        return {
          eventIndex,
          ...(opts ? { state: replayBallState(opts.times?.[eventIndex] ?? 0, opts.pieces) } : {}),
          mark,
          overBall: `${String(overIdx + 1)}.${String(legalBefore + 1)}`,
          runs: ballRuns(mark, setup),
          scoreAfter: f?.score ?? '',
        };
      });
      const legal = g.balls.filter((b) => b.legal).length;
      const over: ReplayOver = {
        key: `${String(innIdx)}-${String(overIdx)}`,
        innings: innIdx,
        over: overIdx + 1,
        balls,
        emptySlots: Math.max(0, bpo - legal),
        totalRuns: balls.reduce((s, b) => s + b.runs, 0),
        wickets: g.balls.filter((b) => b.kind === 'wicket' && b.dismissal !== 'retired').length,
        scoreAfter: balls[balls.length - 1]?.scoreAfter ?? null,
        isCurrent: false,
      };
      if (g.current) {
        // This over by default. Between overs (this over still empty)
        // "this over" is the one just bowled — an empty picker with
        // nothing to replay would help nobody.
        const prev = overs[overs.length - 1];
        const chosen = balls.length || !prev ? over : prev;
        chosen.isCurrent = true;
        currentKey = chosen.key;
      }
      if (balls.length || (g.current && overs.length === 0)) overs.push(over);
    });
  });

  return { overs, currentKey };
}
