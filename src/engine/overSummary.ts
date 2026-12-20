import { chase } from './replay';
import type { MatchState } from './types';

/**
 * The just-completed over, for the end-of-over stream graphic (item 19): its
 * runs and wickets, who bowled it and what it cost him, the pair at the crease
 * and the match situation. Pure engine logic (unit-tested in
 * tests/phase3.test.ts); Graphics.tsx only paints what this returns. The last
 * over's balls are `thisOver` until the next over starts (the engine keeps
 * them there), then the last entry of `overs`. Null while no over is complete.
 */

export interface EndOfOverData {
  /** The over that just finished (1-based). */
  overNumber: number;
  runs: number;
  wickets: number;
  /** The bowler's name and his figures in that over alone ("1-8"). */
  bowlerName: string;
  bowlerOver: string;
  /** The pair at the crease, striker first, as "NAME 34 (21)". */
  batsmen: string[];
  /** Where the match stands: "AA 126/4 · NEED 34 OFF 18" or "AA 126/4 · CRR 8.40". */
  situation: string;
}

/**
 * The just-completed over, for the end-of-over graphic: its runs and wickets,
 * who bowled it and what it cost him, the pair at the crease and the match
 * situation. Null while no over is complete. The last over's balls are
 * `thisOver` until the next over starts (the engine keeps them there), then
 * the last entry of `overs`.
 */
export function endOfOverData(state: MatchState): EndOfOverData | null {
  const inn = state.current;
  const bpo = state.setup.rules.ballsPerOver;
  const rules = state.setup.rules;
  const legal = (marks: typeof inn.thisOver) => marks.filter((m) => m.legal).length;
  let marks: typeof inn.thisOver | undefined;
  let overNumber = 0;
  if (inn.thisOver.length && legal(inn.thisOver) >= bpo) {
    marks = inn.thisOver;
    overNumber = inn.overs.length + 1;
  } else if (inn.overs.length) {
    marks = inn.overs[inn.overs.length - 1];
    overNumber = inn.overs.length;
  }
  if (!marks || !marks.length) return null;
  const names = new Map(state.setup.teams.flatMap((t) => t.players.map((p) => [p.id, p.name] as const)));
  const runs = marks.reduce((s, b) => s + b.runs + (b.label.startsWith('Wd') ? rules.wideRuns : b.label.startsWith('Nb') ? rules.noBallRuns : 0), 0);
  const wickets = marks.filter((b) => b.kind === 'wicket' && b.dismissal !== 'retired').length;
  // The bowler's own figures are not the over's team figures (item 24):
  // byes and leg-byes are never charged to him and a run-out is not his
  // wicket, while wide/no-ball penalties and runs off the bat are his —
  // the same accounting the engine keeps on his card (replay.ts).
  const bowlerRuns = marks.reduce(
    (s, b) => s + (/^\d+(?:B|Lb)(?:\+W)?$/.test(b.label) ? 0 : b.runs + (b.label.startsWith('Wd') ? rules.wideRuns : b.label.startsWith('Nb') ? rules.noBallRuns : 0)),
    0,
  );
  const bowlerWickets = marks.filter(
    (b) => b.dismissal === 'bowled' || b.dismissal === 'caught' || b.dismissal === 'lbw' || b.dismissal === 'stumped' || b.dismissal === 'hitwicket',
  ).length;
  const bowlerId = marks.find((m) => m.bowler)?.bowler;
  const batsmen = [inn.striker, inn.nonStriker]
    .filter((id): id is string => !!id)
    .map((id) => {
      const card = inn.batters.find((b) => b.player === id);
      return `${(names.get(id) ?? '').toUpperCase()} ${String(card?.runs ?? 0)} (${String(card?.balls ?? 0)})`;
    });
  const need = chase(state);
  const situation = need
    ? `${state.setup.teams[inn.batting].short.toUpperCase()} ${String(inn.runs)}/${String(inn.wickets)} · NEED ${String(need.runs)} OFF ${String(need.balls)}`
    : `${state.setup.teams[inn.batting].short.toUpperCase()} ${String(inn.runs)}/${String(inn.wickets)} · CRR ${inn.legalBalls ? ((inn.runs * bpo) / inn.legalBalls).toFixed(2) : '0.00'}`;
  return {
    overNumber,
    runs,
    wickets,
    bowlerName: (names.get(bowlerId ?? '') ?? '').toUpperCase(),
    bowlerOver: `${String(bowlerWickets)}-${String(bowlerRuns)}`,
    batsmen,
    situation,
  };
}

