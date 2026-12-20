import { problemWith, replay } from './replay';
import type { MatchEvent, MatchSetup } from './types';

type BallEvent = Extract<MatchEvent, { type: 'ball' }>;

/**
 * The first reason a whole event sequence cannot be played, or null when it
 * can: every event is checked against the state the ones before it produce.
 * This is the gate every past-ball edit must pass (item 65) — an edit is
 * only ever kept when the ENTIRE match still replays legally after it.
 */
export function sequenceProblem(setup: MatchSetup, events: readonly MatchEvent[]): string | null {
  if (events.length === 0) return null;
  try {
    let problem = problemWith(replay(setup, []), events[0] as MatchEvent);
    let i = 0;
    replay(setup, events, (st) => {
      i++;
      if (!problem && i < events.length) problem = problemWith(st, events[i] as MatchEvent);
    });
    return problem;
  } catch {
    // A sequence replay cannot even walk (a ball with nobody at the crease
    // after an edit) is a refused edit with a reason, never a crash.
    return 'The match cannot be replayed with this change.';
  }
}

export interface EditedEvents {
  events: MatchEvent[];
  /** Indices into the OLD list whose entries disappear (the ball itself on a
   * delete, or the dependent batter event described below). */
  removed: number[];
  /** Where a dependent batter event was inserted, or null. */
  insertedAt: number | null;
}

/**
 * The batter event that exists only because the ball at `index` was a
 * wicket: the next batter pick before any other ball, allowing a bowler
 * pick in between (an over-ending wicket recorded bowler-first on another
 * phone). Anything else in between means the pick belongs to something else.
 */
function dependentBatterAt(events: readonly MatchEvent[], index: number): number {
  for (let j = index + 1; j < events.length; j++) {
    const e = events[j];
    if (e?.type === 'batter') return j;
    if (e?.type !== 'bowler') return -1;
  }
  return -1;
}

/** Which end is empty after the ball at `index`, or null when neither/both. */
function vacantEnd(setup: MatchSetup, events: readonly MatchEvent[], index: number): 'striker' | 'nonStriker' | null {
  try {
    const inn = replay(setup, events.slice(0, index + 1)).current;
    if (!inn.striker && inn.nonStriker) return 'striker';
    if (inn.striker && !inn.nonStriker) return 'nonStriker';
    return null;
  } catch {
    return null;
  }
}

/**
 * Edits one past ball (item 65) — replaces it with `next`, or deletes it
 * when `next` is null — and returns the new event list, or the reason the
 * edit is impossible. The engine's setup+events → replay() model does all
 * the recomputation; this function only guards consistency:
 *
 *  - A 'batter' event that exists ONLY because this ball was a wicket is
 *    dropped when the wicket is edited away (or the ball deleted, or the
 *    edited wicket now closes the innings) — left in, it would put a
 *    batter in who never came to the crease.
 *  - Editing a ball INTO a wicket inserts the 'batter' event the sequence
 *    now needs, for the next player in the batting order who has not
 *    batted (or a retired batter returning when nobody else is left), at
 *    the end the dismissed batter left (strike unless the non-striker was
 *    the one out). The scorer can rename players, but who came in is the
 *    order's next man — the honest default.
 *  - Editing one wicket into another (bowled → non-striker run out, or
 *    completed runs changing who crossed) can move the vacant end. The
 *    dependent batter pick's onStrike was chosen for the OLD vacant end:
 *    left alone it either displaced the survivor to the wrong end (the
 *    wrong batter faced) or was refused outright ("The non-striker is
 *    already in"). When the vacant end moves, the incoming batter fills
 *    the new vacant end and the survivor keeps his; when it does not
 *    move, the recorded strike choice is kept exactly (issue 15).
 *  - Whatever remains must pass sequenceProblem: every later event is
 *    re-checked. An edit that would strand later balls (e.g. turning the
 *    chase's winning ball into a wicket with a Super Over already scored
 *    after it) is refused with the reason, and nothing changes.
 */
export function editedEvents(
  setup: MatchSetup,
  events: readonly MatchEvent[],
  index: number,
  next: BallEvent | null,
): EditedEvents | { error: string } {
  const old = events[index];
  if (!old || old.type !== 'ball') return { error: 'Ball not found.' };
  const out = [...events];
  const removed: number[] = [];
  let insertedAt: number | null = null;
  const dependent = dependentBatterAt(events, index);

  if (next === null) {
    if (old.wicket && dependent > index) {
      out.splice(dependent, 1);
      out.splice(index, 1);
      removed.push(index, dependent);
    } else {
      out.splice(index, 1);
      removed.push(index);
    }
  } else {
    out[index] = next;
    if (old.wicket && !next.wicket && dependent > index) {
      out.splice(dependent, 1);
      removed.push(dependent);
    } else if (next.wicket && dependent > index) {
      // The edited wicket closes the innings (all out / overs done /
      // target reached): the incoming batter never came in, drop his pick.
      let needsBatter = true;
      try {
        needsBatter = replay(setup, out.slice(0, index + 1)).current.needs === 'batter';
      } catch {
        needsBatter = true;
      }
      if (!needsBatter) {
        out.splice(dependent, 1);
        removed.push(dependent);
      } else if (old.wicket) {
        const was = vacantEnd(setup, events, index);
        const now = vacantEnd(setup, out, index);
        if (now && was !== now) {
          const pick = out[dependent];
          if (pick?.type === 'batter') out[dependent] = { ...pick, onStrike: now === 'striker' };
        }
      }
    }
    if (!old.wicket && next.wicket && dependent < 0 && index + 1 < out.length) {
      let prefix;
      try {
        prefix = replay(setup, out.slice(0, index + 1));
      } catch {
        return { error: 'The match cannot be replayed with this change.' };
      }
      const inn = prefix.current;
      if (inn.needs === 'batter') {
        const players = setup.teams[inn.batting].players;
        const incoming =
          players.find((p) => !inn.order.includes(p.id)) ??
          players.find(
            (p) =>
              p.id !== inn.striker &&
              p.id !== inn.nonStriker &&
              inn.batters.find((b) => b.player === p.id)?.out?.kind === 'retired',
          );
        if (incoming) {
          out.splice(index + 1, 0, { type: 'batter', player: incoming.id, onStrike: inn.striker == null });
          insertedAt = index + 1;
        }
      }
    }
  }

  const problem = sequenceProblem(setup, out);
  if (problem) return { error: problem };
  return { events: out, removed, insertedAt };
}
