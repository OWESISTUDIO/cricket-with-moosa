import { feed } from './feed';
import { replay } from './replay';
import type { DismissalKind, MatchEvent, MatchSetup, PlayerId } from './types';

/** A recorded stretch of the match on this phone: the file and when it ran (ms since 1970). */
export interface Recording {
  path: string;
  start: number;
  end?: number;
  /**
   * Legacy dual-recording marker. Absent = an ordinary recording piece: for
   * current matches that is the sole clean camera-only recording; for matches
   * recorded before it existed it was the composited stream picture.
   * 'clean' = a parallel camera-only piece from the old dual-recording era.
   * Highlights still prefer those legacy clean pieces where they cover a
   * moment, so old matches keep cutting without ads/graphics where possible.
   */
  kind?: 'clean';
}

export type MomentKind = 'six' | 'four' | 'wicket';

export interface Moment {
  /** Index of the ball in the match's events. */
  index: number;
  kind: MomentKind;
  /** When the ball was scored (ms). */
  at: number;
  over: string;
  label: string;
  /** The batting side when it happened (0 or 1). */
  team: 0 | 1;
  /** Who faced the ball and who bowled it; for a wicket, who was out. */
  batter?: PlayerId | null;
  bowler?: PlayerId | null;
  out?: PlayerId | null;
  how?: DismissalKind | null;
}

/** Whether a moment falls inside one of the recordings. */
export const recorded = (m: Moment, recordings: readonly Recording[]) => recordings.some((r) => m.at >= r.start && m.at <= (r.end ?? Number.POSITIVE_INFINITY));

/**
 * Whether a moment's only recording is a piece still being written (no `end` yet). It is being
 * recorded, but nothing can be cut from it until that piece closes — the file has no index
 * until the recorder stops — so the cutter must skip it rather than choke on it.
 */
export const inOpenPiece = (m: Moment, recordings: readonly Recording[]) =>
  !recordings.some((r) => r.end != null && m.at >= r.start && m.at <= r.end) && recordings.some((r) => r.end == null && m.at >= r.start);

/** The 4s, 6s and wickets that have a time (balls scored on this phone). */
export function moments(setup: MatchSetup, events: readonly MatchEvent[], times: readonly number[] | undefined, kinds: readonly MomentKind[] = ['six', 'four', 'wicket']): Moment[] {
  if (!times?.length) return [];
  // Who was batting at each event, for both teams' moments.
  const batting: (0 | 1)[] = [];
  // The state after each event; who faced ball i is the striker after event i - 1.
  const after: { striker: PlayerId | null; bowler: PlayerId | null }[] = [];
  replay(setup, events, (st) => {
    batting.push(st.current.batting);
    after.push({ striker: st.current.striker, bowler: st.current.bowler });
  });
  const out: Moment[] = [];
  for (const it of feed(setup, events, 'en')) {
    if (it.kind !== 'ball') continue;
    const kind = it.mark.kind;
    if (kind !== 'six' && kind !== 'four' && kind !== 'wicket') continue;
    if (!kinds.includes(kind)) continue;
    const index = Number(it.id.split('-')[1]) - 1;
    const at = times[index] ?? 0;
    const before = after[index - 1];
    const e = events[index];
    const outId = e?.type === 'ball' ? (e.wicket?.out ?? null) : null;
    const how = e?.type === 'ball' ? (e.wicket?.kind ?? null) : null;
    if (at > 0) out.push({ index, kind, at, over: it.over, label: it.mark.label, team: batting[index] ?? 0, batter: before?.striker ?? null, bowler: before?.bowler ?? null, out: outId, how });
  }
  // The feed lists the newest first; moments go in match order.
  return out.sort((a, b) => a.index - b.index);
}

/** The ball is scored a few seconds after the shot: take a little before, a little after. */
export const BEFORE_MS = 9000;
export const AFTER_MS = 4000;

/**
 * Which pieces to cut from which recording: each moment becomes [at - before, at + after] in
 * that recording's own time, overlapping pieces are joined, and recordings with nothing are left out.
 * A recording still being written (no `end`) is never in the plan: its file has no index until
 * the recorder stops, so the cutter would fail on it. Those moments wait for the piece to close.
 *
 * Each moment is cut from ONE piece. Current matches have only the clean
 * camera recording, so moments cut from it directly — no sponsor ad or
 * graphic is baked in, even when an ad covered the live picture. For legacy
 * dual-recording matches, a covering legacy clean piece is preferred and the
 * old composited piece is only the fallback for spans clean never covered.
 */
export function cutPlan(list: readonly Moment[], recordings: readonly Recording[], before = BEFORE_MS, after = AFTER_MS): { path: string; segments: [number, number][] }[] {
  const closed = recordings.filter((r) => r.end != null);
  const byPath = new Map<string, [number, number][]>();
  for (const m of list) {
    const clean = closed.find((r) => r.kind === 'clean' && m.at >= r.start && m.at <= (r.end as number));
    const src = clean ?? closed.find((r) => r.kind !== 'clean' && m.at >= r.start && m.at <= (r.end as number));
    if (!src) continue;
    const end = src.end as number;
    const seg: [number, number] = [Math.max(0, m.at - src.start - before), Math.min(m.at - src.start + after, end - src.start)];
    const arr = byPath.get(src.path) ?? [];
    arr.push(seg);
    byPath.set(src.path, arr);
  }
  const out: { path: string; segments: [number, number][] }[] = [];
  for (const r of recordings) {
    const raw = byPath.get(r.path);
    if (!raw?.length) continue;
    raw.sort((a, b) => a[0] - b[0]);
    const merged: [number, number][] = [];
    for (const s of raw) {
      const last = merged[merged.length - 1];
      if (last && s[0] <= last[1]) last[1] = Math.max(last[1], s[1]);
      else merged.push([s[0], s[1]]);
    }
    if (merged.length) out.push({ path: r.path, segments: merged });
  }
  return out;
}

/** The best moments for a short reel (sixes, then wickets, then fours), kept in match order. */
export function reelPick(list: readonly Moment[], count = 5): Moment[] {
  const rank: Record<MomentKind, number> = { six: 0, wicket: 1, four: 2 };
  const chosen = [...list].sort((a, b) => rank[a.kind] - rank[b.kind] || a.at - b.at).slice(0, count);
  return chosen.sort((a, b) => a.at - b.at);
}

/** One player's moments across matches: batting (their 4s, 6s and how they got out) or bowling (wickets they took). */
export interface PlayerClip {
  matchId: string;
  title: string;
  moment: Moment;
}

/** Dismissals credited to the bowler. */
const BOWLERS_WICKET: readonly DismissalKind[] = ['bowled', 'caught', 'lbw', 'stumped', 'hitwicket'];

const sameName = (a: string, b: string) => a.trim().replace(/\s+/g, ' ').toLowerCase() === b.trim().replace(/\s+/g, ' ').toLowerCase();

export function playerClips(
  matches: readonly { setup: MatchSetup; events: readonly MatchEvent[]; times?: readonly number[] }[],
  name: string,
  side: 'bat' | 'bowl',
): PlayerClip[] {
  const out: PlayerClip[] = [];
  for (const m of matches) {
    const names = new Map(m.setup.teams.flatMap((t) => t.players.map((p) => [p.id, p.name] as const)));
    const is = (id?: PlayerId | null) => !!id && sameName(names.get(id) ?? '', name);
    for (const mo of moments(m.setup, m.events, m.times)) {
      const mine =
        side === 'bat'
          ? (mo.kind !== 'wicket' && is(mo.batter)) || (mo.kind === 'wicket' && is(mo.out))
          : mo.kind === 'wicket' && BOWLERS_WICKET.includes(mo.how ?? 'bowled') && is(mo.bowler);
      if (mine) out.push({ matchId: m.setup.id, title: m.setup.title, moment: mo });
    }
  }
  return out.sort((a, b) => a.moment.at - b.moment.at);
}
