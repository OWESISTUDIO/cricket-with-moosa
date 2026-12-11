import type { Recording } from './clips';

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
  for (const r of m.recordings ?? []) if (r.path) seen.add(r.path);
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
  return (m.recordings ?? []).some((r) => r.end == null);
}

/**
 * A live match's videos, or a match with a piece still being written, must not be
 * deleted from under it: the recorder may be writing right now, and the live match's
 * replays and highlights cut from these very files. "Live" is the matches list's own
 * word for it: started (or balls bowled) with no result yet.
 */
export function videosBlocked(m: VideoCarrier, hasResult: boolean): boolean {
  if (hasOpenPiece(m)) return true;
  return !hasResult && (m.startedAt != null || m.events.length > 0);
}

/** Bytes held by one match's recording files; files missing from the map count as 0. */
export function matchVideoBytes(m: VideoCarrier, sizes: ReadonlyMap<string, number>): number {
  let total = 0;
  for (const p of recordingPaths(m)) total += sizes.get(p) ?? 0;
  return total;
}

/** Bytes held by every match's recording files together. */
export function totalVideoBytes(matches: readonly VideoCarrier[], sizes: ReadonlyMap<string, number>): number {
  return matches.reduce((n, m) => n + matchVideoBytes(m, sizes), 0);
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
export function rankVideoMatches(matches: readonly VideoCarrier[], sizes: ReadonlyMap<string, number>, results: ReadonlyMap<string, boolean>, limit?: number): RankedVideos[] {
  const ranked = matches
    .filter((m) => recordingPaths(m).length > 0)
    .map((m) => ({ match: m, bytes: matchVideoBytes(m, sizes), blocked: videosBlocked(m, results.get(m.setup.id) ?? false) }))
    .sort((a, b) => b.bytes - a.bytes || a.match.setup.title.localeCompare(b.match.setup.title));
  return limit == null ? ranked : ranked.slice(0, limit);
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
  const closed = (m.recordings ?? []).filter((r) => r.end != null && r.end > r.start && !!r.path);
  const ordinary = closed.filter((r) => r.kind !== 'clean');
  return (ordinary.length ? ordinary : closed).sort((a, b) => a.start - b.start);
}

/** The cutter plan that joins a match's recording pieces into one whole-match video. */
export function fullVideoPlan(m: VideoCarrier): { path: string; segments: [number, number][] }[] {
  return recordingPieces(m).map((r) => ({ path: r.path, segments: [[0, (r.end ?? r.start) - r.start]] as [number, number][] }));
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
  return `${String(pieces.length)}-${String(last?.end ?? 0)}`;
}

/** The cache file name of a match's joined whole-match video. */
export function joinedVideoName(matchId: string, stamp: string): string {
  return `cwm-full-${matchId}-${stamp}.mp4`;
}

/** Whether a file name is a joined whole-match video cached for this match (any stamp). */
export function isJoinedVideoFor(name: string, matchId: string): boolean {
  return name.startsWith(`cwm-full-${matchId}-`) && name.endsWith('.mp4');
}

/** The day a match belongs to: the day it started, else the day it was made. */
export function matchDay(m: VideoCarrier): number {
  return m.startedAt ?? m.createdAt ?? 0;
}

/** The matches whose videos "delete all" may take: files present, not live, not recording. */
export function clearableMatches(matches: readonly VideoCarrier[], results: ReadonlyMap<string, boolean>): VideoCarrier[] {
  return matches.filter((m) => recordingPaths(m).length > 0 && !videosBlocked(m, results.get(m.setup.id) ?? false));
}

/** A byte count as a person reads it: '0 MB', '850 MB', '2.4 GB', '60 GB'. */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let v = bytes;
  let u = 0;
  while (v >= 1024 && u < units.length - 1) {
    v /= 1024;
    u++;
  }
  const fixed = v >= 100 ? v.toFixed(0) : v >= 10 ? v.toFixed(1) : v.toFixed(2);
  const text = fixed.includes('.') ? fixed.replace(/\.?0+$/, '') : fixed;
  return `${text} ${units[u] ?? 'B'}`;
}

/** The plain file path inside a stored path or URI ('' when it is not a plain path at all). */
export function plainPath(raw: string): string {
  let p = raw.trim();
  if (p.startsWith('file://')) p = p.slice('file://'.length);
  else if (/^[a-z][a-z0-9+.-]*:/i.test(p)) return ''; // content:// and friends are not plain paths
  try {
    p = decodeURIComponent(p);
  } catch {
    // Keep the undecoded path; the checks below still apply to it.
  }
  return p.startsWith('/') ? p : '';
}

/**
 * Whether a stored path names a file under this app's own directories — the only
 * files the app may ever delete. Recordings live in the app-specific Movies folder
 * (Android: /Android/data/<package>/files/Movies, or the internal files dir as a
 * fallback), and `roots` carries the document/cache directories the platform reports
 * (which is also how iOS paths, with their per-install UUIDs, are recognised).
 * Anything else — the gallery, another app's folder, a shared drive — is not ours.
 */
export function isAppOwnedPath(raw: string, packageName: string, roots: readonly string[]): boolean {
  const p = plainPath(raw);
  if (!p || !packageName) return false;
  if (p.split('/').includes('..')) return false;
  for (const root of roots) {
    const r = plainPath(root);
    if (r && (p === r || p.startsWith(`${r}/`))) return true;
  }
  return p.includes(`/Android/data/${packageName}/`) || p.startsWith(`/data/data/${packageName}/`) || p.startsWith(`/data/user/0/${packageName}/`);
}
