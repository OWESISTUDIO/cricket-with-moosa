import { plainRecordingPath, type Recording } from './clips';
import { canonicalEnum, canonicalId } from '../live/inputLimits';

/**
 * The storage maths for match videos, kept pure: the store and Settings feed it the
 * matches plus a map of real file sizes, and it answers how much video each match
 * holds, which matches may have their videos deleted, and how a byte count reads to
 * a person. Touching the file system is left to the thin wrappers in store/videoFiles.
 */

/** The parts of a stored match the video maths needs (StoredMatch fits this shape). */
export interface VideoCarrier {
  setup: { id: string; title: string };
  recordings?: readonly Recording[];
  startedAt?: number;
  createdAt?: number;
  events: readonly unknown[];
}

/** Every file a match's recordings point at, each once, blanks dropped. */
export function recordingPaths(m: VideoCarrier): string[] {
  const seen = new Set<string>();
  for (const r of m.recordings ?? []) if (r.path && plainRecordingPath(r.path)) seen.add(plainRecordingPath(r.path));
  return [...seen];
}

/** Every recording file across a set of matches, each once. */
export function allRecordingPaths(matches: readonly VideoCarrier[]): string[] {
  const seen = new Set<string>();
  for (const m of matches) for (const p of recordingPaths(m)) seen.add(p);
  return [...seen];
}

/** A piece with no end is still being written (or was left open when the camera went away). */
export function hasOpenPiece(m: VideoCarrier): boolean {
  // Finite start, as hasOpenRecordingPiece already reads it (45B):
  // an open piece stamped NaN/Infinity is no piece anywhere else,
  // but here it blocked deleting the match's videos forever behind
  // a "close the camera first" dead end (pass 46B).
  return (m.recordings ?? []).some((r) => r.end == null && Number.isFinite(r.start) && !!r.path && !!plainRecordingPath(r.path));
}

/**
 * App-restart recovery for pieces left open when the process died (killed,
 * battery, storage-full crash): the recorder cannot still be writing in a
 * fresh process, so an open piece is finished one way or the other. Leaving
 * it open forever blocked deleting a finished match's videos to free space
 * and made its moments uncuttable even when the file was in fact readable
 * (muxer finished, the 'stopped' event was what got lost). Closing it at
 * load time is the latest instant it could have run to — moments scored
 * after the restart fall outside it, and cuts read to the file's real end —
 * while a genuinely unreadable file is still refused by the cutter's own
 * readability check, never trusted on this stamp alone.
 */
export function recoverOpenPieces(recordings: readonly Recording[] | undefined, at: number): Recording[] | undefined {
  // A non-finite end is an open piece in every other reading
  // (recordingPieces excludes it, hasOpenPiece does not claim it):
  // left as stamped it was neither cuttable nor open nor recovered,
  // its moments dead while its file sat in the totals (pass 47B,
  // the 46B non-finite ends one stamp over).
  if (!recordings?.some((r) => r.end == null || !Number.isFinite(r.end))) return recordings ? [...recordings] : recordings;
  // Non-finite stamps close to a finite end, never to NaN/Infinity:
  // an Infinity end was excluded by recordingPieces yet counted
  // closed here, so the piece was neither cuttable nor open and
  // its file sat undeletable-by-plan (pass 46B).
  return recordings.map((r) => {
    if (r.end != null && Number.isFinite(r.end)) return r;
    const end = Number.isFinite(r.start) && Number.isFinite(at) ? Math.max(r.start, at) : Number.isFinite(at) ? at : Number.isFinite(r.start) ? r.start : 0;
    return { ...r, end };
  });
}

/**
 * A live match's videos, or a match with a piece still being written, must not be
 * deleted from under it: the recorder may be writing right now, and the live match's
 * replays and highlights cut from these very files. "Live" is the matches list's own
 * word for it: started (or balls bowled) with no result yet.
 */
export function videosBlocked(m: VideoCarrier, hasResult: boolean): boolean {
  if (hasOpenPiece(m)) return true;
  // A non-finite startedAt is no start (matchDay reads it so): it
  // blocked deleting a finished match's videos behind "live"
  // forever, hasOpenPiece's 46B dead end one stamp over.
  return !hasResult && (Number.isFinite(m.startedAt) || m.events.length > 0);
}

/** Bytes held by one match's recording files; files missing from the map count as 0. */
// A sizes map keyed by the file:// form (a directory listing) names the
// same files recordingPaths hands out plain; fold keys before lookup or
// every total read 0 after the plain-isation.
const plainSizes = (sizes: ReadonlyMap<string, number>): ReadonlyMap<string, number> => {
  // The plain and file:// keys for one file can both be present with
  // different sizes (a stale listing beside a fresh one): the later key
  // overwrote the real size with 0 and the total read empty depending
  // on map order. One file, one size — keep the largest finite entry.
  const out = new Map<string, number>();
  for (const [k, v] of sizes) {
    // Only a finite size is a size: a NaN/Infinity entry first
    // poisoned the fold — the real size beside it never won
    // (nothing is > NaN, nothing finite is > Infinity) and the
    // total read 0 for a present recording (pass 47B).
    if (!Number.isFinite(v)) continue;
    const key = plainRecordingPath(k) || k;
    const old = out.get(key);
    if (old === undefined || v > old) out.set(key, v);
  }
  return out;
};

export function matchVideoBytes(m: VideoCarrier, sizesIn: ReadonlyMap<string, number>): number {
  const sizes = plainSizes(sizesIn);
  let total = 0;
  for (const p of recordingPaths(m)) {
    const size = sizes.get(p) ?? 0;
    if (Number.isFinite(size) && size > 0) total += size;
  }
  return total;
}

/** Bytes held by every match's recording files together. */
export function totalVideoBytes(matches: readonly VideoCarrier[], sizesIn: ReadonlyMap<string, number>): number {
  const sizes = plainSizes(sizesIn);
  // One file shared by two matches (an imported duplicate booking) is
  // still one file on disk: count each path once.
  let total = 0;
  for (const p of allRecordingPaths(matches)) {
    const size = sizes.get(p) ?? 0;
    if (Number.isFinite(size) && size > 0) total += size;
  }
  return total;
}

export interface RankedVideos {
  match: VideoCarrier;
  bytes: number;
  blocked: boolean;
}

/**
 * The matches holding recording files, biggest first — the Settings storage list.
 * `results` says, per match id, whether the match has a result (a finished match's
 * videos may go; a live one's may not).
 */
// Braced/padded copies of one id can disagree (a stale false beside
// the real result): a result either copy records is that match's, in
// either map order — the later copy used to overwrite it (pass 47D).
const mergedResults = (results: ReadonlyMap<string, boolean>): Map<string, boolean> => {
  const out = new Map<string, boolean>();
  for (const [k, v] of results) out.set(canonicalId(k), (out.get(canonicalId(k)) ?? false) || v);
  return out;
};

export function rankVideoMatches(matches: readonly VideoCarrier[], sizes: ReadonlyMap<string, number>, results: ReadonlyMap<string, boolean>, limit?: number): RankedVideos[] {
  const resultById = mergedResults(results);
  const ranked = matches
    .filter((m) => recordingPaths(m).length > 0)
    .map((m) => ({ match: m, bytes: matchVideoBytes(m, sizes), blocked: videosBlocked(m, resultById.get(canonicalId(m.setup.id)) ?? false) }))
    .sort((a, b) => b.bytes - a.bytes || a.match.setup.title.localeCompare(b.match.setup.title));
  // A non-finite limit is no limit, as Infinity already read:
  // slice(0, NaN) emptied the storage list outright (pass 47B).
  return limit == null || !Number.isFinite(limit) ? ranked : ranked.slice(0, Math.max(0, Math.floor(limit)));
}

/**
 * The closed pieces that make up a match's saved video, in recording order.
 * Current matches have one clean camera-only recording, booked as ordinary
 * pieces. Legacy dual-recording matches also have parallel `kind: 'clean'`
 * pieces covering the same spans; joining both sets would duplicate the
 * match, so ordinary pieces win when they exist (that is also the set those
 * matches always saved). A match holding only legacy clean pieces uses them.
 * A piece still being written (no end) cannot be cut or played, so it is
 * left out — the same set saveFullVideo joins.
 */
export function recordingPieces(m: VideoCarrier): Recording[] {
  const isClean = (r: Recording) => typeof r.kind === 'string' && canonicalEnum(r.kind) === 'clean';
  // Finite stamps, as cutPlan reads them: an end of Infinity made
  // fullVideoPlan hand the cutter a segment ending at Infinity and
  // piecesStamp a name the sweep could never parse back (45B).
  const closed = (m.recordings ?? []).filter((r) => r.end != null && Number.isFinite(r.start) && Number.isFinite(r.end) && r.end > r.start && !!r.path && !!plainRecordingPath(r.path))
    .map((r) => ({ ...r, path: plainRecordingPath(r.path) }));
  const ordinary = closed.filter((r) => !isClean(r));
  // One piece booked twice — the plain and file:// forms of it both
  // survive the sanitizer's raw-path dedupe — is one piece: counted
  // twice, a single recording took the join route (cache folder,
  // cutter) instead of playing directly, and failed where the file
  // itself would have played. The sort is total (start, end, path,
  // kind) so the same set stored in another order stamps the same.
  const seen = new Set<string>();
  return (ordinary.length ? ordinary : closed)
    .filter((r) => {
      const key = JSON.stringify([r.path, r.start, r.end, isClean(r)]);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((a, b) => a.start - b.start || (a.end as number) - (b.end as number) || a.path.localeCompare(b.path) || Number(isClean(a)) - Number(isClean(b)));
}

/**
 * Whether a piece still being written belongs to the set recordingPieces
 * will hand out once it closes — i.e. the closed pieces alone are only
 * PART of the match so far. An ordinary open piece always counts (it is
 * the tail, or it switches a legacy-clean-only match to ordinary pieces);
 * a legacy clean open piece counts only when no ordinary closed piece
 * already owns the set, mirroring recordingPieces' preference. A blank
 * path is not a piece. hasOpenPiece above stays the delete-block word
 * (any open file blocks deleting); this is the partial-video word.
 */
export function hasOpenRecordingPiece(m: VideoCarrier): boolean {
  const usable = (m.recordings ?? []).filter((r) => !!r.path && !!plainRecordingPath(r.path) && Number.isFinite(r.start));
  const isClean = (r: Recording) => typeof r.kind === 'string' && canonicalEnum(r.kind) === 'clean';
  if (usable.some((r) => r.end == null && !isClean(r))) return true;
  const ordinaryClosed = usable.some((r) => r.end != null && Number.isFinite(r.start) && Number.isFinite(r.end) && r.end > r.start && !isClean(r));
  return !ordinaryClosed && usable.some((r) => r.end == null && isClean(r));
}

/** The cutter plan that joins a match's recording pieces into one whole-match video. */
export function fullVideoPlan(m: VideoCarrier): { path: string; segments: [number, number][] }[] {
  const pieces = recordingPieces(m);
  // A piece stamped closed after its successor started (its 'stopped'
  // event landed late) overlaps the successor on paper: joining both
  // whole duplicated the overlap — or ran off the first piece's real
  // frames. Sweep in time order like the replay plan: the
  // latest-starting covering piece holds each span, a segment stops
  // where the next piece starts, and an interrupted piece resumes
  // after its successor (the cutter skips a resumed span its file
  // never really held). Duplicate entries collapse to one span.
  const out: { path: string; segments: [number, number][] }[] = [];
  const lastEnd = pieces.reduce((max, r) => Math.max(max, r.end ?? r.start), 0);
  let t = pieces[0]?.start ?? 0;
  while (t < lastEnd) {
    const src = pieces
      .filter((r) => t >= r.start && t < (r.end as number))
      .sort((a, b) => b.start - a.start || (b.end as number) - (a.end as number) || a.path.localeCompare(b.path))[0];
    if (!src) {
      const next = pieces.map((r) => r.start).filter((s) => s > t).sort((a, b) => a - b)[0];
      if (next == null) break;
      t = next;
      continue;
    }
    const takeover = pieces.map((r) => r.start).filter((s) => s > t).sort((a, b) => a - b)[0];
    const stop = Math.min(src.end as number, takeover ?? Number.POSITIVE_INFINITY);
    const entry = out[out.length - 1];
    if (entry && entry.path === src.path) entry.segments.push([t - src.start, stop - src.start]);
    else out.push({ path: src.path, segments: [[t - src.start, stop - src.start]] });
    t = stop;
  }
  return out;
}

/**
 * How large a whole join of these pieces should be, for the cache
 * reuse bar: each file contributes its size scaled by the share of
 * it the plan actually copies. Scaling the pieces' total by the
 * plan's span over the pieces' spans (the first overlap fix) broke
 * on one file booked twice under shifted stamps: its size counted
 * once but its span twice, so the expected total halved and a
 * half-finished join passed the reuse bar as the whole match
 * forever. Per file, the longest booking span is the file's own
 * length; the plan's segments from that file are what it copies
 * (pass 51B).
 */
export function expectedJoinedBytes(
  pieces: readonly Recording[],
  plan: readonly { path: string; segments: readonly (readonly [number, number])[] }[],
  sizesIn: ReadonlyMap<string, number>,
): number {
  const sizes = plainSizes(sizesIn);
  const spanByPath = new Map<string, number>();
  for (const r of pieces) {
    const p = plainRecordingPath(r.path);
    if (!p || r.end == null || !Number.isFinite(r.start) || !Number.isFinite(r.end)) continue;
    spanByPath.set(p, Math.max(spanByPath.get(p) ?? 0, r.end - r.start));
  }
  const planByPath = new Map<string, number>();
  for (const x of plan) {
    const p = plainRecordingPath(x.path);
    if (!p) continue;
    let ms = 0;
    for (const [a, b] of x.segments) if (Number.isFinite(a) && Number.isFinite(b) && b > a) ms += b - a;
    planByPath.set(p, (planByPath.get(p) ?? 0) + ms);
  }
  let total = 0;
  for (const [p, span] of spanByPath) {
    const size = sizes.get(p) ?? 0;
    if (!Number.isFinite(size) || size <= 0) continue;
    total += span > 0 ? size * Math.min(1, (planByPath.get(p) ?? 0) / span) : size;
  }
  return total;
}

/**
 * A stable stamp for a match's current set of recording pieces. A joined video cached
 * under one stamp is only ever reused for that exact set: when another piece is
 * added the stamp changes, the join happens again, and the old file is swept by
 * name (see isJoinedVideoFor) when the match's videos are deleted.
 */
export function piecesStamp(m: VideoCarrier): string {
  const pieces = recordingPieces(m);
  const last = pieces[pieces.length - 1];
  // Count + last end alone collided when a piece was forgotten and another
  // added (same count, same final end): the joined cache of the OLD set was
  // reused as this set's video. A short hash of every piece's identity
  // (path, span, kind) makes the stamp name the actual set.
  let hash = 0x811c9dc5;
  for (const r of pieces) {
    // JSON, not a '|' join: a path containing '|' collided with another
    // piece set's stamp and reused its joined cache.
    // Kind in its canonical form: 'Clean' and 'clean' are the same
    // piece set (recordingPieces reads them so) and stamped apart,
    // the join was remade and the old cache left unswept.
    const id = `${JSON.stringify([r.path, r.start, r.end ?? 0, typeof r.kind === 'string' && canonicalEnum(r.kind) === 'clean' ? 'clean' : null])};`;
    for (let i = 0; i < id.length; i++) {
      hash ^= id.charCodeAt(i);
      hash = Math.imul(hash, 0x01000193);
    }
  }
  return `${String(pieces.length)}-${String(last?.end ?? 0)}-${(hash >>> 0).toString(36)}`;
}

/**
 * The pieces in a cut plan that could still be finishing their muxer:
 * the latest-starting and the latest-ending closed pieces in the plan.
 * Plan order alone does not name them — a predecessor stamped closed
 * after its successor ended resumes at the end of the plan, so waiting
 * on the plan's last piece waited on the predecessor and dropped the
 * successor (the piece the camera just closed) from the cut with no
 * wait at all. The native replay cut waits on both for the same reason.
 */
export function finishingPiecePaths(recordings: readonly Recording[], planPaths: readonly string[]): string[] {
  const pathKey = (p: string): string => plainRecordingPath(p) || canonicalId(p);
  const inPlan = new Set(planPaths.map(pathKey));
  const closed = recordings.filter((r) => r.end != null && Number.isFinite(r.start) && Number.isFinite(r.end) && r.end > r.start && !!r.path && !!plainRecordingPath(r.path) && inPlan.has(pathKey(r.path)))
    .map((r) => ({ ...r, path: plainRecordingPath(r.path) }));
  if (!closed.length) return [];
  const latestStart = Math.max(...closed.map((r) => r.start));
  const latestEnd = Math.max(...closed.map((r) => r.end as number));
  return [...new Set(closed.filter((r) => r.start === latestStart || r.end === latestEnd).map((r) => r.path))];
}

/** The cache file name of a match's joined whole-match video. */
/** The file-name prefix for a match's joined videos. The id is encoded
 *  (dash included): an imported id carrying '/' or '..' used to walk the
 *  joined file out of the cache folder, and an id that is a prefix of
 *  another ('a' vs 'a-1-2') made the stale sweep delete the other
 *  match's joins. Ordinary uid ids pass through unchanged. */
const safeEncode = (s: string): string => {
  // encodeURIComponent throws on a lone surrogate, which a damaged/imported
  // match id can carry — deleting that match's videos crashed on its name.
  let clean = '';
  for (let i = 0; i < s.length; i++) {
    const code = s.charCodeAt(i);
    const next = s.charCodeAt(i + 1);
    if (code >= 0xd800 && code <= 0xdbff && next >= 0xdc00 && next <= 0xdfff) {
      clean += s.slice(i, i + 2);
      i++;
    } else if (code >= 0xd800 && code <= 0xdfff) {
      clean += `%u${code.toString(16)}`;
    } else clean += s[i];
  }
  return encodeURIComponent(clean).replace(/-/g, '%2D');
};
/** Two FNV-1a hashes of a string, as 16 hex chars: a stable short
 *  identity for a name too long to carry in a file name. */
const nameHash = (s: string): string => {
  let a = 0x811c9dc5;
  let b = 0x01000193;
  for (let i = 0; i < s.length; i++) {
    a = Math.imul(a ^ s.charCodeAt(i), 0x01000193);
    b = Math.imul(b ^ (s.charCodeAt(i) + i), 0x85ebca6b);
  }
  return (a >>> 0).toString(16).padStart(8, '0') + (b >>> 0).toString(16).padStart(8, '0');
};
const joinedPrefix = (matchId: string): string => {
  const enc = safeEncode(matchId);
  // A stored id may run to 128 chars and encoding expands it (an
  // Urdu-script id encodes to ~6 chars a letter): the joined name
  // passed the 255-byte file-name limit, so every join of that
  // match failed to create its cache file and Watch/Download/Share
  // could never land. Past the cap the prefix carries a hash of
  // the whole id instead — the same prefix on both sides (name
  // making and sweep matching), so the join still reuses and sweeps
  // as its own. Ordinary ids are unchanged.
  return enc.length <= 150 ? `cwm-full-${enc}-` : `cwm-full-${enc.slice(0, 120)}~${nameHash(matchId)}-`;
};

export function joinedVideoName(matchId: string, stamp: string): string {
  // The stamp is encoded like the id: a stamp carrying '/' walked the
  // joined file out of the cache folder just as an evil id once did.
  const cleanStamp = canonicalId(stamp);
  const encoded = /^[A-Za-z0-9-]+$/.test(cleanStamp) ? cleanStamp : safeEncode(cleanStamp);
  // Same 255-byte limit on the stamp side (the working name adds
  // '-part<attempt>-<when>' on top): a stamp past the cap rides as
  // its hash. It no longer parses for sweep ordering — the sweep
  // then deletes nothing stale rather than everything — but the
  // join itself can be made, which the long name never could.
  const safeStamp = encoded.length <= 64 ? encoded : `x~${nameHash(cleanStamp)}`;
  return `${joinedPrefix(canonicalId(matchId))}${safeStamp}.mp4`;
}

/** Whether a file name is a joined whole-match video cached for this match (any stamp). */
const cleanJoinedName = (name: string): string =>
  // Identity folds (Urdu digits, padding) like canonicalId, but the
  // percent-encoding itself is protected first: canonicalId percent-
  // decodes, which turned the encoded evil-id prefix (%2E%2E%2F…) back
  // into ../../ and the join never matched its own match (so its cache
  // file was never swept or deleted with it).
  canonicalId(name.replace(/%/g, '\uE000')).replace(/\uE000/g, '%');

export function isJoinedVideoFor(name: string, matchId: string): boolean {
  const clean = cleanJoinedName(name);
  return clean.startsWith(joinedPrefix(canonicalId(matchId))) && clean.toLowerCase().endsWith('.mp4');
}

/**
 * The [piece count, last piece end] stamp inside a joined video's name, or
 * null when the name is not this match's joined video. The stale sweep
 * compares stamps so it only ever deletes joins OLDER than the one being
 * kept: a slow join for an older piece set finishing after a newer join
 * used to sweep the newer file away while it was being watched/shared.
 */
export function joinedVideoStamp(name: string, matchId: string): [number, number] | null {
  if (!isJoinedVideoFor(name, matchId)) return null;
  const stamp = cleanJoinedName(name).slice(joinedPrefix(canonicalId(matchId)).length, -'.mp4'.length);
  // A join's working file carries the same stamp plus -part<attempt>-<when>:
  // it must parse too, or the stale sweep could never see it and every
  // partial/timed-out join left a full-size working copy in the cache.
  // Case-insensitive hash: joinedVideoName lets an uppercase stamp
  // through, and its own name then parsed as no stamp — the sweep
  // could never order or stale-delete that join. Digit runs past
  // the safe integers read as Infinity and ordered against every
  // real stamp; an unparseable stamp is null, never Infinity.
  const match = /^(\d+)-(\d+)(?:-[a-z0-9]+)?(?:-part\d+-\d+)?$/i.exec(stamp);
  if (!match) return null;
  const pair: [number, number] = [Number(match[1]), Number(match[2])];
  return pair.every((n) => Number.isSafeInteger(n)) ? pair : null;
}

/**
 * The full stamp identity inside a joined/working file's name (hash
 * included, working suffix stripped), or null when it is not this
 * match's. The [count, end] pair alone cannot tell two piece sets
 * apart, and the sweep must not delete a working file of a set it
 * cannot order against the one being kept.
 */
export function joinedVideoStampKey(name: string, matchId: string): string | null {
  if (!joinedVideoStamp(name, matchId)) return null;
  const stamp = cleanJoinedName(name).slice(joinedPrefix(canonicalId(matchId)).length, -'.mp4'.length);
  return stamp.replace(/-part\d+-\d+$/i, '');
}

/** The day a match belongs to: the day it started, else the day it was made. */
export function matchDay(m: VideoCarrier): number {
  // Finite stamps only: a NaN/Infinity start printed "Invalid
  // Date" on the Videos card instead of falling back to the day
  // the match was made (pass 47B).
  if (Number.isFinite(m.startedAt) && (m.startedAt as number) > 0) return m.startedAt as number;
  if (Number.isFinite(m.createdAt) && (m.createdAt as number) > 0) return m.createdAt as number;
  return 0;
}

/** The matches whose videos "delete all" may take: files present, not live, not recording. */
export function clearableMatches(matches: readonly VideoCarrier[], results: ReadonlyMap<string, boolean>): VideoCarrier[] {
  const resultById = mergedResults(results);
  return matches.filter((m) => recordingPaths(m).length > 0 && !videosBlocked(m, resultById.get(canonicalId(m.setup.id)) ?? false));
}

/**
 * Bytes "delete all" actually frees. A file shared by two clearable
 * matches is freed once (totalVideoBytes' count), but a file also
 * booked to a match delete-all must skip (live / still recording)
 * is not freed at all — clearMatchRecordings keeps any file another
 * match still books — so counting it promised space deleting would
 * not return, the shared-file overpromise one booking over.
 */
export function clearableVideoBytes(
  matches: readonly VideoCarrier[],
  results: ReadonlyMap<string, boolean>,
  sizesIn: ReadonlyMap<string, number>,
  // Whether deleting may actually take this file: a recording booked
  // outside the app's own folders (an imported piece in DCIM) is
  // kept by the delete guard, so its bytes are not freed either —
  // counting them promised space delete-all would not return, the
  // kept-file overpromise one guard over (pass 51B).
  deletable: (path: string) => boolean = () => true,
): number {
  const clearable = new Set(clearableMatches(matches, results));
  const kept = new Set(matches.filter((m) => !clearable.has(m)).flatMap((m) => recordingPaths(m)));
  const sizes = plainSizes(sizesIn);
  let total = 0;
  for (const p of allRecordingPaths([...clearable])) {
    if (kept.has(p) || !deletable(p)) continue;
    const size = sizes.get(p) ?? 0;
    if (Number.isFinite(size) && size > 0) total += size;
  }
  return total;
}

/** A byte count as a person reads it: '0 MB', '850 MB', '2.4 GB', '60 GB'. */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let v = bytes;
  let u = 0;
  // 1023.6 B rounded to "1024 B" instead of promoting to 1 KB.
  while (v >= 1023.5 && u < units.length - 1) {
    v /= 1024;
    u++;
  }
  const fixed = v >= 100 ? v.toFixed(0) : v >= 10 ? v.toFixed(1) : v.toFixed(2);
  const text = fixed.includes('.') ? fixed.replace(/\.?0+$/, '') : fixed;
  return `${text} ${units[u] ?? 'B'}`;
}

/** The plain file path inside a stored path or URI ('' when it is not a plain path at all).
 *  One form with plainRecordingPath: this copy percent-decoded even a
 *  plain path (so the delete guard judged a different name than the
 *  file on disk, '%' and all) and kept '//' forms the guard then
 *  refused, leaving the file behind on delete. */
export function plainPath(raw: string): string {
  return plainRecordingPath(raw);
}

/**
 * Whether a stored path names a file under this app's own directories — the only
 * files the app may ever delete. Recordings live in the app-specific Movies folder
 * (Android: /Android/data/<package>/files/Movies, or the internal files dir as a
 * fallback), and `roots` carries the document/cache directories the platform reports
 * (which is also how iOS paths, with their per-install UUIDs, are recognised).
 * Anything else — the gallery, another app's folder, a shared drive — is not ours.
 */
export function isAppOwnedPath(raw: string, packageNameRaw: string, roots: readonly string[]): boolean {
  const packageName = canonicalId(packageNameRaw);
  const p = plainPath(raw).replace(/\/+$/, '');
  if (!p || !packageName) return false;
  if (p.split('/').includes('..')) return false;
  for (const root of roots) {
    // The platform's document/cache directories end in '/' (expo-file-system
    // reports them that way): without trimming, the prefix check demanded a
    // double slash and never matched — on iOS, where the Android fallbacks
    // below cannot rescue it, no recording could ever be deleted. Strictly
    // UNDER the root: the root itself is a directory, and deleting it would
    // wipe every document/cache file the app holds.
    const r = plainPath(root).replace(/\/+$/, '');
    if (r && p.startsWith(`${r}/`)) return true;
  }
  // The app-specific external folder sits at a storage volume's root
  // (/storage/emulated/0, an SD card's /storage/<id>, /data/media/0) — a
  // lookalike Android/data/<package> folder nested in Downloads is the
  // user's, not ours. Internal files live under /data/data or the
  // per-user /data/user/<n> (secondary users are not always 0).
  const pkg = packageName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return (
    new RegExp(`^/storage/(?:emulated/\\d+|[^/]+)/Android/data/${pkg}/`).test(p) ||
    new RegExp(`^/data/media/\\d+/Android/data/${pkg}/`).test(p) ||
    p.startsWith(`/data/data/${packageName}/`) ||
    new RegExp(`^/data/user/\\d+/${pkg}/`).test(p)
  );
}
