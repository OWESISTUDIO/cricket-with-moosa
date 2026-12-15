import { canonicalEnum, canonicalTrim, nameKeyOf } from '../live/inputLimits';
import { feed } from './feed';
import { replay } from './replay';
import type { DismissalKind, MatchEvent, MatchSetup, MatchState, PlayerId } from './types';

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

/**
 * The plain file path a recording piece names, whatever form it was
 * stored in. The cutter takes plain paths only (makeHighlightsMany),
 * and every size/gone map keys on the form the plan hands out — but a
 * piece stored as a file:// URI (an imported/restored record; the
 * delete/size wrappers all tolerate that form) rode through cutPlan
 * and recordingPieces untouched: the cutter was handed a URI it
 * cannot open, the highlights attempt file was built inside a
 * 'file://…' directory, and Asset.create/share prefixed it a second
 * time ('file://file://…'), so a present recording produced no video
 * and no save. One plain form everywhere a plan or a gone set is
 * built. Only the URI form is percent-decoded: a plain path is the
 * file's real name, '%' and all. A bare 'file://' names no file.
 *
 * Pass 44B: the forms that are not a plain local path at all are no
 * piece, not a piece the cutter is handed anyway — a non-loopback
 * host ('file://host/…'), a relative 'file:…' or bare relative path,
 * a content:/https: URI, 'file://localhost' with no path, the root
 * '/' alone. Each rode through as a truthy "path": recorded() said
 * yes, the plan pointed the cutter at a URI/relative name it cannot
 * open, the attempt file was built inside that string, and
 * Asset/share prefixed it again — the 43B break, one form over.
 * (Supersedes 43B's "content:// stays as stored" pin: plainPath
 * already called it not-a-plain-path.) A URI's query/fragment is
 * not part of the file name ('…/a.mp4?t=5' statted a file with '?'
 * in its name and read as gone), and duplicate slashes / '/./'
 * segments name the same file, so they collapse — '//storage/…'
 * counted as a second file in Videos totals and the app-owned
 * delete guard refused it, leaving it behind on delete.
 */
export function plainRecordingPath(raw: string): string {
  // Checked on the raw form: canonicalTrim strips a lone surrogate
  // outright, silently renaming the file it was meant to name.
  if (typeof raw !== 'string' || raw.includes('\0') || /[\uD800-\uDBFF](?:$|[^\uDC00-\uDFFF])|(?:^|[^\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(raw)) return '';
  const p = canonicalTrim(raw);
  const uri = /^file:\/\/(?:localhost|127\.0\.0\.1|\[::1\])?(\/.*)$/i.exec(p) ?? /^file:(\/[^/].*)$/i.exec(p);
  let path: string;
  if (uri) {
    const bare = (uri[1] as string).split(/[?#]/)[0] as string;
    // An encoded slash is data inside one segment, and no file name
    // can hold a slash: decoding '%2F' invented a nested path naming
    // a different file, which the cutter then cut / the delete guard
    // then judged. That form names no piece (pass 45B).
    if (/%2f/i.test(bare)) return '';
    try {
      path = decodeURIComponent(bare);
    } catch {
      // Invalid percent/UTF-8 encoding ('%ZZ', a CESU-encoded lone
      // surrogate '%ED%A0%80'): the bare form names a literal '%ZZ'
      // file that is not the one the URI meant, so the cutter was
      // handed a path that does not exist while recorded() said yes
      // (pass 46B, the 45B no-file forms one encoding over).
      return '';
    }
  } else if (/^[a-z][a-z0-9+.-]*:/i.test(p) || !p.startsWith('/')) {
    return '';
  } else {
    path = p;
  }
  // A NUL or a lone surrogate cannot be a file name on disk either:
  // the piece rode through as truthy and every File/stat call then
  // truncated or replacement-charred it into a different name.
  if (path.includes('\0') || /[\uD800-\uDBFF](?:$|[^\uDC00-\uDFFF])|(?:^|[^\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(path)) return '';
  // A ".." segment (plain, or an encoded "%2e%2e" decoded above) is a
  // traversal trick, not a spelling: resolving it laundered
  // "Movies/../../DCIM/x.mp4" into an app-owned path and defeated the
  // delete guard. The recorder never writes one; the form names no
  // piece, like the encoded slash above (pass 49D).
  const parts: string[] = [];
  for (const seg of path.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') return '';
    // The same traversal spelled with backslashes ('/x\\..\\a.mp4', or
    // an encoded '%5c..%5c' decoded above) is that trick too (pass 50D);
    // a lone backslash inside a real file name stays a name.
    if (seg.split('\\').includes('..')) return '';
    // The same traversal spelled with a Unicode slash
    // ('/x\u2215..\u2215a.mp4', or an encoded '%E2%88%95..%E2%88%95'
    // decoded above) or a two-dot-leader segment is that trick too
    // (pass 51D); a two-dot leader inside a real file name stays a name.
    if (seg === '\u2025' || seg.split(/[\u2044\u2215\u2571\u29f8]/).includes('..')) return '';
    parts.push(seg);
  }
  return parts.length ? `/${parts.join('/')}` : '';
}

/** Whether a moment falls inside one of the recordings. A piece that closed
 *  at (or before) its start never got a frame and covers nothing. */
export const recorded = (m: Moment, recordings: readonly Recording[]) =>
  // Finite stamps only, as cutPlan reads them: an end of Infinity
  // (or a start of -Infinity) claimed every moment recorded while
  // the plan cut none of them, so the Clip button offered a cut
  // that could only land on "no recording" (pass 45B).
  Number.isFinite(m.at) &&
  recordings.some((r) => !!plainRecordingPath(r.path) && Number.isFinite(r.start) && (r.end == null || (Number.isFinite(r.end) && r.end > r.start)) && m.at >= r.start && m.at <= (r.end ?? Number.POSITIVE_INFINITY));

/**
 * Whether a moment's only recording is a piece still being written (no `end` yet). It is being
 * recorded, but nothing can be cut from it until that piece closes — the file has no index
 * until the recorder stops — so the cutter must skip it rather than choke on it.
 */
export const inOpenPiece = (m: Moment, recordings: readonly Recording[]) =>
  Number.isFinite(m.at) &&
  !recordings.some((r) => !!plainRecordingPath(r.path) && Number.isFinite(r.start) && r.end != null && Number.isFinite(r.end) && r.end > r.start && m.at >= r.start && m.at <= r.end) &&
  recordings.some((r) => !!plainRecordingPath(r.path) && Number.isFinite(r.start) && r.end == null && m.at >= r.start);

/** The 4s, 6s and wickets that have a time (balls scored on this phone). */
export function moments(setup: MatchSetup, events: readonly MatchEvent[], times: readonly number[] | undefined, kinds: readonly MomentKind[] = ['six', 'four', 'wicket']): Moment[] {
  if (!times?.length) return [];
  // The state after each event; who faced ball i is the striker after event
  // i - 1, and the batting side of ball i is the side batting after event
  // i - 1 too. Reading it after ball i itself credited an innings-closing
  // four/six/wicket to the NEXT innings' team: replay() has already opened
  // the new innings by then, so the moment landed in the wrong team's
  // highlights.
  const after: { striker: PlayerId | null; bowler: PlayerId | null; batting: 0 | 1 }[] = [];
  replay(setup, events, (st) => {
    after.push({ striker: st.current.striker, bowler: st.current.bowler, batting: st.current.batting });
  });
  const out: Moment[] = [];
  for (const it of feed(setup, events, 'en')) {
    if (it.kind !== 'ball') continue;
    const index = Number(it.id.split('-')[1]) - 1;
    const e = events[index];
    // A boundary off the bat on a no-ball is the batter's four/six
    // (replay counts it so), but its mark kind is 'extra' ('Nb+6'):
    // reading the kind off the mark alone dropped that moment from
    // the highlights video, the reel, the player's clips and the
    // viewer's highlight links. Derive it from the ball instead.
    // A boundary bye/leg-bye (or no-ball byes) is not the batter's
    // boundary and stays out, and a wicket ball stays a wicket.
    const boundaryKind: MomentKind | null =
      e?.type === 'ball' && !e.wicket && e.boundary && (e.runs === 4 || e.runs === 6) &&
      (!e.extra || (e.extra === 'noball' && (e.noBallRunsFrom ?? 'bat') === 'bat'))
        ? e.runs === 6
          ? 'six'
          : 'four'
        : null;
    const markKind = it.mark.kind;
    const kind: MomentKind | null =
      markKind === 'six' || markKind === 'four' || markKind === 'wicket' ? markKind : boundaryKind;
    if (!kind || !kinds.includes(kind)) continue;
    const at = times[index] ?? 0;
    const before = after[index - 1];
    const outId = e?.type === 'ball' ? (e.wicket?.out ?? null) : null;
    const how = e?.type === 'ball' ? (e.wicket?.kind ?? null) : null;
    if (Number.isFinite(at) && at > 0) out.push({ index, kind, at, over: it.over, label: it.mark.label, team: before?.batting ?? after[index]?.batting ?? setup.battingFirst, batter: before?.striker ?? null, bowler: before?.bowler ?? null, out: outId, how });
  }
  // The feed lists the newest first; moments go in match order.
  return out.sort((a, b) => a.index - b.index);
}

/**
 * Whether the match is at an innings break: the finished innings is closed
 * and the next one has not started (its openers are not in yet). The engine
 * opens the next innings the moment one closes, so `current.closed` is
 * never true at the break — gating the break-highlights reel on it meant
 * the reel could never play at all.
 */
export function atInningsBreak(state: MatchState): boolean {
  return !state.result && state.innings.length > 1 && state.current.needs === 'openers' &&
    (state.innings[state.innings.length - 2]?.closed ?? false);
}

/**
 * The moments of the innings that just finished, for the break reel. At the
 * break the next innings has no openers event yet, so "everything before
 * the last openers" is the FIRST innings' openers — that cut the reel to
 * nothing. The finished innings runs from its own openers to the next
 * innings' openers, or to the end of the events at the break itself.
 */
export function breakReelMoments(setup: MatchSetup, events: readonly MatchEvent[], times: readonly number[] | undefined, state: MatchState): Moment[] {
  const finished = state.innings.filter((i) => i.closed).length;
  if (!finished) return [];
  const openersAt = events.flatMap((e, i) => (e.type === 'openers' ? [i] : []));
  const from = openersAt[finished - 1] ?? 0;
  const to = openersAt[finished] ?? events.length;
  return moments(setup, events, times).filter((x) => x.index >= from && x.index < to);
}

/** The ball is scored a few seconds after the shot: take a little before, a little after. */
export const BEFORE_MS = 9000;
export const AFTER_MS = 4000;

/**
 * Whether part of a cuttable moment's window sits only in a piece still
 * being written: the moment itself is in a closed piece (a replay just
 * closed it, say), so inOpenPiece is false and the clip cuts at once —
 * but its after-span is in the open tail, so the delivered clip ends
 * mid-celebration with no word, and waiting for the piece to close
 * would have included it. A span a closed piece also covers (legacy
 * clean under an ordinary tail, or the reverse) is not missing.
 */
export function windowInOpenPiece(m: Moment, recordings: readonly Recording[], beforeIn = BEFORE_MS, afterIn = AFTER_MS): boolean {
  // A non-finite/negative span is the default window, as cutPlan
  // reads it: NaN made every comparison false (no still-recording
  // word for a truncated clip) and Infinity claimed the whole
  // match (pass 46B).
  const before = Number.isFinite(beforeIn) && beforeIn >= 0 ? beforeIn : BEFORE_MS;
  const after = Number.isFinite(afterIn) && afterIn >= 0 ? afterIn : AFTER_MS;
  const usable = recordings.filter((r) => !!plainRecordingPath(r.path) && Number.isFinite(r.start));
  const closed = usable.filter((r) => r.end != null && Number.isFinite(r.end) && r.end > r.start);
  if (!closed.some((r) => m.at >= r.start && m.at <= (r.end as number))) return false;
  const from = m.at - before;
  const to = m.at + after;
  // Window spans no closed piece covers, clipped to the window.
  let uncovered: [number, number][] = [[from, to]];
  for (const r of closed) {
    uncovered = uncovered.flatMap(([a, b]) => {
      if ((r.end as number) <= a || r.start >= b) return [[a, b] as [number, number]];
      const out: [number, number][] = [];
      if (r.start > a) out.push([a, Math.min(r.start, b)]);
      if ((r.end as number) < b) out.push([Math.max(r.end as number, a), b]);
      return out;
    });
    if (!uncovered.length) return false;
  }
  return usable.some(
    (r) => r.end == null && uncovered.some(([, b]) => r.start < b),
  );
}


/**
 * Which pieces to cut from which recording: each moment becomes [at - before, at + after] in
 * that recording's own time, overlapping pieces are joined, and recordings with nothing are left out.
 * A recording still being written (no `end`) is never in the plan: its file has no index until
 * the recorder stops, so the cutter would fail on it. Those moments wait for the piece to close.
 *
 * A moment's window is cut across EVERY piece it spans (FAISAL, 2026-12-14:
 * replay 100%, however many times). Every replay closes the current piece, so
 * a moment near a boundary — or shown again after later replays closed more
 * pieces — has its before in one piece and its after in the next; cutting
 * from one piece only truncated it to a sliver or lost it. Gaps (a span that
 * was never recorded) are skipped, never fatal. Current matches have only
 * the clean camera recording, so moments cut from it directly — no sponsor
 * ad or graphic is baked in, even when an ad covered the live picture. For
 * legacy dual-recording matches, a covering legacy clean piece is preferred
 * span by span and the old composited piece is only the fallback for spans
 * clean never covered.
 *
 * The plan is in match order, whatever order the recordings were stored
 * in. A file whose cuts are interrupted by another file's cut (a legacy
 * clean piece covering only the middle moments) appears again later in
 * the plan: grouping all of a file's segments into one entry played the
 * later moment before the middle one.
 */
export function cutPlan(list: readonly Moment[], recordings: readonly Recording[], beforeIn = BEFORE_MS, afterIn = AFTER_MS): { path: string; segments: [number, number][] }[] {
  // Non-finite/negative spans fall back to the default window
  // (windowInOpenPiece's twin): NaN planned nothing for a recorded
  // moment, Infinity planned from the piece's first frame.
  const before = Number.isFinite(beforeIn) && beforeIn >= 0 ? beforeIn : BEFORE_MS;
  const after = Number.isFinite(afterIn) && afterIn >= 0 ? afterIn : AFTER_MS;
  // A blank path is not a piece (it won the span on start order and
  // the plan then pointed at no file, losing footage a real covering
  // piece held), and a padded path is canonicalised exactly as
  // recordingPieces / videoFileSizes canonicalise it — plain trim
  // left a format-char-padded path (zero-width, fullwidth) pointing
  // at a name no size map key matched, so a present piece read as
  // missing and the cutter was handed a path that is not the file.
  const closed = recordings
    .filter((r) => r.end != null && Number.isFinite(r.start) && Number.isFinite(r.end) && (r.end as number) > r.start && !!plainRecordingPath(r.path))
    .map((r) => ({ ...r, path: plainRecordingPath(r.path) }));
  const raw: { path: string; base: number; segment: [number, number]; wallStart: number }[] = [];
  for (const m of list) {
    // The moment itself must be inside a finished piece: a moment in a
    // recording gap was not recorded, and cutting the action either side of
    // the gap would present other play as that moment. (The window around a
    // recorded moment may still span gaps — those spans are skipped below.)
    if (!closed.some((r) => m.at >= r.start && m.at <= (r.end as number))) continue;
    const windowEnd = m.at + after;
    let t = m.at - before;
    while (t < windowEnd) {
      const covering = closed.filter((r) => t >= r.start && t < (r.end as number));
      // Prefer legacy clean, but only within the newest recording
      // generation covering t: pieces that started together (within a
      // breath) are one generation and clean wins inside it, while a
      // piece that started well after another is its successor — a
      // predecessor stamped closed after that successor started (its
      // 'stopped' event landed late) reaches furthest on paper, but its
      // file holds no frames past the successor's start, and preferring
      // a stale clean piece over the composited successor cut an empty
      // segment and lost the moment the successor actually held.
      const latestStart = Math.max(...covering.map((r) => r.start));
      const generation = covering.filter((r) => r.start >= latestStart - 2_000);
      // Legacy-clean identity is canonical, as recordingPieces reads
      // it: a kind stored 'Clean'/' clean ' (imported record) was
      // ordinary here, so the composited piece could win the span
      // and bake its ads/graphics into the highlights.
      const isClean = (r: Recording) => typeof r.kind === 'string' && canonicalEnum(r.kind) === 'clean';
      const pool = generation.some(isClean) ? generation.filter(isClean) : generation;
      // Path last: two pieces stamped identically picked whichever
      // was stored first, so the same set cut from a different file
      // after a restore reordered it (pass 45B).
      const src = [...pool].sort((a, b) => b.start - a.start || (b.end as number) - (a.end as number) || a.path.localeCompare(b.path))[0];
      if (!src) {
        // A gap in the recording: jump to the next piece that starts inside
        // the window, or this moment has nothing more to cut.
        const next = closed.map((r) => r.start).filter((s) => s > t && s < windowEnd).sort((a, b) => a - b)[0];
        if (next == null) break;
        t = next;
        continue;
      }
      // The segment stops where ANY other piece starts. A successor of the
      // same kind takes over, a legacy clean piece starting mid-window
      // takes over (clean is preferred span by span), and a composited
      // successor starting after a legacy clean piece takes over from it:
      // a clean piece stamped closed late (its 'stopped' event landed
      // after the composited successor started, and no clean successor
      // followed) holds no frames past that start, so claiming the span
      // on its stamped end cut a segment with nothing in it and lost the
      // moment the composited piece actually held. Capping at a start
      // that does not take over is harmless: the loop re-picks this same
      // piece and the touching segments join back into one below.
      const takeover = closed
        .filter((r) => r.start > t)
        .map((r) => r.start)
        .sort((a, b) => a - b)[0];
      const segEnd = Math.min(windowEnd, src.end as number, takeover ?? Number.POSITIVE_INFINITY);
      if (segEnd > t) raw.push({ path: src.path, base: src.start, segment: [t - src.start, segEnd - src.start], wallStart: t });
      t = segEnd;
    }
  }
  // Match order first, then join overlapping cuts from the same file and
  // group consecutive cuts from one file into a single plan entry. Cuts
  // from the same piece separated by no more than a keyframe interval
  // join too: the cutter must start the second cut at the keyframe
  // at/before its start, so a gap shorter than that interval replayed
  // the first cut's tail a second time inside the join. Playing the
  // short gap through is continuous; repeating the tail is not.
  raw.sort((a, b) => a.wallStart - b.wallStart || a.path.localeCompare(b.path) || a.segment[0] - b.segment[0]);
  const out: { path: string; base: number; segments: [number, number][] }[] = [];
  for (const cut of raw) {
    const entry = out[out.length - 1];
    const last = entry?.path === cut.path && entry.base === cut.base ? entry.segments[entry.segments.length - 1] : undefined;
    if (entry && last && cut.segment[0] <= last[1] + 2_000) {
      last[1] = Math.max(last[1], cut.segment[1]);
    } else if (entry && entry.path === cut.path && entry.base === cut.base) {
      entry.segments.push([cut.segment[0], cut.segment[1]]);
    } else {
      out.push({ path: cut.path, base: cut.base, segments: [[cut.segment[0], cut.segment[1]]] });
    }
  }
  return out.map(({ path, segments }) => ({ path, segments }));
}

/** The best moments for a short reel (sixes, then wickets, then fours), kept in match order. */
export function reelPick(list: readonly Moment[], count = 5): Moment[] {
  const rank: Record<MomentKind, number> = { six: 0, wicket: 1, four: 2 };
  // A non-finite count is the default reel, a negative one is no
  // reel: slice(0, -1) silently dropped only the last moment and
  // slice(0, NaN) emptied a reel the screen then called unrecorded.
  // A moment with no finite time cannot be ordered or cut either.
  const take = Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 5;
  const chosen = list.filter((m) => Number.isFinite(m.at)).sort((a, b) => rank[a.kind] - rank[b.kind] || a.at - b.at).slice(0, take);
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

const sameName = (a: string, b: string) => nameKeyOf(a) === nameKeyOf(b);

export function playerClips(
  matches: readonly { setup: MatchSetup; events: readonly MatchEvent[]; times?: readonly number[] }[],
  name: string,
  side: 'bat' | 'bowl',
): PlayerClip[] {
  // A blank (or punctuation/emoji-only) name keys to '': it matched
  // every blank-named player in every match, offering their clips
  // as this player's. No name, no clips.
  if (!nameKeyOf(name)) return [];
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
