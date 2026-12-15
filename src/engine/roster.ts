import { canonicalText, nameKeyOf } from '../live/inputLimits';
import { replay } from './replay';
import type { MatchEvent, MatchSetup } from './types';

/**
 * The player names for one side. Typed names come first; if fewer were typed than players
 * per side, the rest are filled as "Player 6", "Player 7", … — otherwise a side with five names
 * typed for an eleven-a-side match would be all out after four wickets.
 */
export function rosterNames(typed: readonly string[], perSide: number): string[] {
  const names = typed.map((n) => canonicalText(n)).filter(Boolean);
  for (let i = names.length; i < perSide; i++) names.push(placeholderName(i));
  return names;
}

/** The name the app itself gives a player nobody named: the filler at `index` ("Player 6"). */
export function placeholderName(index: number): string {
  return `Player ${String(index + 1)}`;
}

/**
 * A roster nobody has really named: empty, or exactly the generated sequence
 * "Player 1" … "Player N" in order. The sequence is matched exactly, position by
 * position — a list a user has touched (one filler renamed, a row added or
 * reordered) never qualifies, so nothing a user typed is ever mistaken for filler.
 */
export function isPlaceholderRoster(players: readonly { name: string }[]): boolean {
  return players.every((p, i) => nameKeyOf(p.name) === nameKeyOf(placeholderName(i)));
}

/** A saved team's roster, as roster inheritance sees it (the My Teams shape, structurally). */
export interface SavedRoster {
  name: string;
  players: readonly string[];
}

const lowerName = (n: string) => nameKeyOf(n);

/**
 * The players a match side should inherit from its saved team — the saved team's
 * names exactly, no generated padding — or null when the side keeps its own list.
 *
 * Inheritance is due only when the side carries nothing the user authored: a
 * generated placeholder list (a tournament fixture's eleven "Player N"s, a wizard
 * side whose players were never picked), an empty list, or a list whose real names
 * are all the saved team's own (picked from My Teams, with generated padding
 * possibly trailing them). One real name that is NOT the saved team's makes the
 * list the user's own, and it is never touched. No saved team — or one with no
 * players — inherits nothing.
 */
export function inheritedPlayers(current: readonly { name: string }[], saved: SavedRoster | undefined): string[] | null {
  if (!saved) return null;
  const savedNames = saved.players.map((p) => canonicalText(p)).filter(Boolean);
  if (savedNames.length === 0) return null;
  const savedKeys = new Set(savedNames.map(lowerName));
  const authored = current.some((p, i) => {
    const n = canonicalText(p.name);
    if (!n || n === placeholderName(i)) return false;
    return !savedKeys.has(lowerName(n));
  });
  return authored ? null : savedNames;
}

/** How a placeholder roster on a stored match can be healed from its saved team. */
export type BackfillPlan =
  /** No balls recorded: the whole list is swapped, ids and all — nothing references the filler ids. */
  | { kind: 'replace'; players: string[] }
  /** Balls recorded against the filler ids: ids stay put, names change; saved players beyond the rows are appended. */
  | { kind: 'rename'; players: { id: string | null; name: string }[] };

/**
 * The repair for a match whose sides still show only generated placeholders (made
 * before roster inheritance, or by a path that never carried the rosters): the side
 * takes its saved team's players. Anything else — a side with real names, no saved
 * team of that name, a saved team with nobody in it — is left exactly as it is.
 */
export function backfillPlan(
  current: readonly { id: string; name: string }[],
  hasEvents: boolean,
  saved: SavedRoster | undefined,
): BackfillPlan | null {
  if (!isPlaceholderRoster(current)) return null;
  const inherited = inheritedPlayers(current, saved);
  if (!inherited) return null;
  if (!hasEvents) return { kind: 'replace', players: inherited };
  return {
    kind: 'rename',
    players: [
      ...inherited.map((name, i) => ({ id: current[i]?.id ?? null, name })),
      // Rows beyond the saved list keep their filler names: a player cannot be
      // removed once a ball names them, and an unnamed one stays unnamed.
      ...current.slice(inherited.length).map((p) => ({ id: p.id as string | null, name: p.name })),
    ],
  };
}


/** What the scoreboard depends on: which innings are over, their totals, the result. */
const shape = (setup: MatchSetup, events: readonly MatchEvent[]) => {
  const s = replay(setup, events);
  return JSON.stringify({
    innings: s.innings.map((i) => [i.batting, i.closed, i.runs, i.wickets, i.legalBalls]),
    result: s.result,
  });
};

/**
 * Why changing a side's players now would change the match itself — or null if it is safe.
 * Renaming is always safe. Adding a player grows the side, and a side that was all out would
 * suddenly not be, reopening a finished innings under the balls of the next one.
 */
export function rosterChangeProblem(
  setup: MatchSetup,
  events: readonly MatchEvent[],
  team: 0 | 1,
  players: MatchSetup['teams'][0]['players'],
): string | null {
  const teams = [...setup.teams] as MatchSetup['teams'];
  teams[team] = { ...teams[team], players };
  if (shape(setup, events) !== shape({ ...setup, teams }, events)) {
    return 'You cannot add a player now: it would change a finished innings. Renaming is fine.';
  }
  return null;
}
