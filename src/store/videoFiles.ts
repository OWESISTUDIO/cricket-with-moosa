import { isAppOwnedPath, isJoinedVideoFor, joinedVideoStamp, joinedVideoStampKey, plainPath } from '@/engine/storage';
import { canonicalId, canonicalTrim } from '@/live/inputLimits';

/**
 * The file-system side of match-video storage: statting and deleting the recording
 * files the store points at. Everything here is best-effort per file — a missing
 * file or a failed delete never fails the caller — and a file is only ever deleted
 * when it sits under this app's own directories (see isAppOwnedPath), so a stored
 * path can never be talked into deleting the gallery or another app's files.
 *
 * Both native modules are loaded lazily, the way the rest of the app loads
 * expo-file-system: a static import would drag react-native into every module that
 * touches the store, tests included.
 */

/** app.json's android.package, for when the app config cannot be read. */
const FALLBACK_PACKAGE = 'com.owesistudio.cricketwithmoosa';

/** The stored path as the file system wants it: a file:// URI.
 *  A plain path is percent-encoded segment by segment: a real file
 *  name carrying '%', '#' or '?' (plainRecordingPath keeps a plain
 *  path's '%' as the file's own) rode into the URI raw, so the
 *  stat/player/share resolved a different name — 'a%20b.mp4' read
 *  as the missing 'a b.mp4', 'a#b.mp4' truncated at the fragment —
 *  and a present recording read as gone / would not play or save. */
export function fileUri(path: string): string {
  // Raw check: canonicalTrim strips a lone surrogate outright,
  // silently renaming the file it was meant to name.
  if (typeof path !== 'string' || path.includes('\0') || /[\uD800-\uDBFF](?:$|[^\uDC00-\uDFFF])|(?:^|[^\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(path)) return '';
  const clean = canonicalTrim(path);
  const encodeSegment = (s: string): string => encodeURIComponent(s);
  const encodePath = (p: string): string => `file://${p.split('/').map(encodeSegment).join('/')}`;
  if (/^file:/i.test(clean)) {
    // A form plainRecordingPath calls no file ('%2F' decoding onto
    // a nested path, a non-loopback host, a NUL, an invalid
    // encoding) rode through untouched here, so the player/share/
    // stat resolved a different file than the cutter refused —
    // the 45B no-file forms, this wrapper over (pass 46B).
    const plain = plainPath(clean);
    if (!plain) return '';
    // A loopback host, a raw space/control, a query/fragment or
    // surplus slashes rode through untouched and resolved to
    // nothing (or a truncated name) in the player/stat/share:
    // plain-ise and re-encode it. A well-formed file URI stays
    // exactly as stored.
    if (/^file:\/\/(?:localhost|127\.0\.0\.1|\[::1\])/i.test(clean) || /[\s\u0000-\u001F?#]/.test(clean) || /^file:\/{4,}/i.test(clean)) return encodePath(plain);
    return clean;
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(clean)) {
    // Already a URI (content://, https://, …) — unless its percent
    // encoding is invalid or carries a NUL: that form rode through
    // to player/share/stat and resolved a different name, the 46B
    // file: forms one scheme over.
    if (/%00/i.test(clean)) return '';
    try {
      decodeURIComponent(clean);
    } catch {
      return '';
    }
    return clean;
  }
  // A relative path prefixed raw became a host URI
  // ('file://Movies/a.mp4' — the very form plainRecordingPath
  // rejects as no piece, and a resolver ignoring the host reads
  // '/a.mp4', a different file). Hand it back unmanufactured: it
  // fails as itself instead of resolving elsewhere (pass 45B).
  if (!clean.startsWith('/')) return clean;
  // A NUL / lone surrogate cannot be a file name: encoding it
  // (%00, or a replacement character) manufactured a URI for a
  // different file instead of failing as no file (pass 46B).
  const plain = plainPath(clean);
  if (!plain) return '';
  return encodePath(plain);
}

type LegacyFs = typeof import('expo-file-system/legacy');

async function legacyFs(): Promise<LegacyFs | null> {
  try {
    return await import('expo-file-system/legacy');
  } catch {
    return null;
  }
}

async function packageName(): Promise<string> {
  try {
    const Constants = (await import('expo-constants')).default;
    return Constants.expoConfig?.android?.package ?? FALLBACK_PACKAGE;
  } catch {
    return FALLBACK_PACKAGE;
  }
}

/** Real sizes of the given files; files that are gone (or unreadable) are simply absent. */
export async function videoFileSizes(paths: readonly string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  const FS = await legacyFs();
  if (!FS) return out;
  await Promise.all(
    // Plain form, as waitForReadableVideos keys it (45B): a piece
    // handed in as file:// statted fine but keyed under the URI,
    // so every plain-path lookup read a present recording as gone.
    // A form naming no file drops out (pass 46B).
    [...new Set(paths.map((p) => plainPath(p)).filter(Boolean))].map(async (p) => {
      try {
        const info = await FS.getInfoAsync(fileUri(p));
        // A non-finite size is no size: Infinity read as present
        // everywhere yet excluded from every total, and poisoned
        // the join-reuse bar into re-joining on every Watch.
        if (info.exists && typeof info.size === 'number' && Number.isFinite(info.size)) out.set(p, info.size);
      } catch {
        // A file that cannot be read counts as missing, never as an error.
      }
    }),
  );
  return out;
}

/**
 * The present-but-unreadable files among `paths` (in plan order), waiting a
 * little for the last one. Closing the camera stamps the open piece closed
 * at once, but its muxer may still be finishing the file: a cut made in
 * that breath silently skipped the piece — highlights lost the last
 * moments with no word, and a whole-match join missing its tail was
 * cached under the full piece set's stamp and reused forever. Only the
 * newest piece can still be finishing (the native replay cut waits the
 * same way); an older unreadable piece is dead and is reported at once,
 * so the caller can say the cut is partial instead of presenting it as
 * whole. Missing files are not reported here — callers already account
 * for those by size. Unknown readability (web/iOS, no native module)
 * reports nothing, so those platforms cut exactly as before.
 *
 * `waitPaths` names the pieces that could still be finishing (see
 * finishingPiecePaths): the plan's last piece is not always one of
 * them — a late-stamped predecessor resumes at the plan's end, after
 * the successor the camera just closed. Without it, only the last
 * present piece is waited on.
 */
export async function waitForReadableVideos(paths: readonly string[], timeoutMs = 6_000, waitPaths?: readonly string[]): Promise<string[]> {
  // Plain form, as finishingPiecePaths already keys both sides: a
  // piece handed in as file:// (or a waitPaths entry in the other
  // form) never matched, the native readability check was handed a
  // URI it reads as unreadable, and the finishing piece was never
  // waited on — its moments dropped as "unreadable" (pass 45B).
  // A non-plain form is no piece and drops out entirely.
  const unique = [...new Set(paths.map((p) => plainPath(p)).filter(Boolean))];
  if (!unique.length) return [];
  const sizes = await videoFileSizes(unique);
  const present = unique.filter((p) => (sizes.get(p) ?? 0) > 0);
  if (!present.length) return [];
  let isReadableVideo: (path: string) => Promise<boolean | null>;
  try {
    ({ isReadableVideo } = await import('../../modules/live-studio'));
  } catch {
    return [];
  }
  const unreadable = new Set<string>();
  await Promise.all(
    present.map(async (p) => {
      try {
        if ((await isReadableVideo(p)) === false) unreadable.add(p);
      } catch { /* unknown readability is not unreadable */ }
    }),
  );
  const waiting = waitPaths?.length ? present.filter((p) => waitPaths.map((w) => plainPath(w)).includes(p)) : [present[present.length - 1] as string];
  // A non-finite timeout waited forever on a piece that never
  // became readable; it is no wait at all, as NaN already read.
  // A finite one past a minute is the same wait in another shape:
  // the poll below held the caller's busy flag for the whole ask
  // (years, at 3e9) over a piece that was never going to finish —
  // a finishing muxer needs a breath, not an hour (pass 51B).
  const deadline = Date.now() + (Number.isFinite(timeoutMs) ? Math.min(60_000, Math.max(0, timeoutMs)) : 0);
  while (waiting.some((p) => unreadable.has(p)) && Date.now() < deadline) {
    await new Promise<void>((r) => setTimeout(r, 500));
    for (const p of waiting) {
      try {
        if (unreadable.has(p) && (await isReadableVideo(p)) !== false) unreadable.delete(p);
      } catch { unreadable.delete(p); }
    }
  }
  return present.filter((p) => unreadable.has(p));
}

/** The cache directory as a plain path ('' when the platform does not report one). */
export async function cacheDirectoryPath(): Promise<string> {
  const FS = await legacyFs();
  return FS?.cacheDirectory ? plainPath(FS.cacheDirectory) : '';
}

/** Whether a file is really there (a stored recording may have been removed outside the app). */
export async function videoFileExists(path: string): Promise<boolean> {
  if (!fileUri(path)) return false; // a form naming no file exists nowhere
  const FS = await legacyFs();
  if (!FS) return false;
  try {
    const info = await FS.getInfoAsync(fileUri(path));
    return info.exists;
  } catch {
    return false;
  }
}

/**
 * Moves a finished file onto its final name, replacing whatever was there.
 * False when the move could not be done — the caller then hands out the
 * finished file under its working name instead of losing the video.
 */
export async function moveVideoFile(from: string, to: string): Promise<boolean> {
  // A form naming no file must not delete the destination first
  // and then fail the move onto it (the 46B fileUri-empty forms,
  // this wrapper over).
  if (!fileUri(from) || !fileUri(to)) return false;
  // Moving a file onto itself deleted it first, then failed the move.
  if (fileUri(from) === fileUri(to)) return true;
  const FS = await legacyFs();
  if (!FS) return false;
  try {
    await FS.deleteAsync(fileUri(to), { idempotent: true });
    await FS.moveAsync({ from: fileUri(from), to: fileUri(to) });
    return true;
  } catch {
    return false;
  }
}

/**
 * Deletes the joined whole-match videos cached for a match (the files Watch, Share
 * and Download make from its pieces). They are found by name in the cache directory,
 * whatever stamp they carry, and go through the same app-owned guard as recordings.
 */
export async function deleteJoinedVideos(matchId: string): Promise<void> {
  return sweepJoinedVideos(matchId, null);
}

/**
 * Deletes a match's joined cache videos except the one named — every new
 * piece changes the stamp, so watching a growing match otherwise leaves a
 * full-size joined copy per stamp in the cache until the videos are deleted.
 */
export async function deleteStaleJoinedVideos(matchId: string, keepName: string, keepPath?: string): Promise<void> {
  return sweepJoinedVideos(matchId, keepName, keepPath);
}

async function sweepJoinedVideos(matchId: string, keepName: string | null, keepPath?: string): Promise<void> {
  matchId = canonicalId(matchId);
  keepName = keepName ? canonicalTrim(keepName) : null;
  keepPath = keepPath ? canonicalTrim(keepPath) : keepPath;
  const FS = await legacyFs();
  if (!FS?.cacheDirectory) return;
  try {
    const names = await FS.readDirectoryAsync(FS.cacheDirectory);
    // Only joins older than the kept one are stale. A slow join for an
    // older piece set can finish after a newer join was made and handed
    // to Watch/Share; sweeping "everything except mine" deleted that
    // newer file from under it.
    const keepStamp = keepName ? joinedVideoStamp(keepName, matchId) : null;
    // A kept name whose stamp cannot be parsed cannot order the
    // sweep: treating it like delete-all (keepStamp null) swept
    // joins newer than the one being handed out. Delete nothing
    // this round; the next join's sweep orders properly.
    if (keepName && !keepStamp) return;
    const keepKey = keepName ? joinedVideoStampKey(keepName, matchId) : null;
    // The file just handed to Watch/Share may be a partial join under
    // its working name: it is this stamp's, but it is in use — the
    // sweep takes this stamp's OTHER working files (earlier partial
    // watches, timed-out attempts), which nothing will ever read.
    // Plain-ised first: a keepPath in URI form carried an encoded
    // base ('a%20b.mp4') that never matched the directory's raw
    // entry, so the sweep deleted the file it was told to keep.
    // Only a kept file IN this cache protects its base name here:
    // a same-named file elsewhere kept a stale join in the cache
    // alive forever, and a no-file keepPath protected a raw base.
    const keepPlain = keepPath ? plainPath(keepPath) : '';
    const cachePlain = plainPath(FS.cacheDirectory ?? '');
    const keepBase = keepPlain && cachePlain && keepPlain.slice(0, keepPlain.lastIndexOf('/')) === cachePlain
      ? canonicalTrim(keepPlain.slice(keepPlain.lastIndexOf('/') + 1))
      : null;
    const mine = names
      .filter((n) => {
        if (!isJoinedVideoFor(n, matchId) || canonicalTrim(n) === keepName || canonicalTrim(n) === keepBase) return false;
        if (!keepStamp) return true;
        const stamp = joinedVideoStamp(n, matchId);
        if (!stamp) return false;
        if (stamp[0] < keepStamp[0] || (stamp[0] === keepStamp[0] && stamp[1] < keepStamp[1])) return true;
        return !!keepKey && joinedVideoStampKey(n, matchId) === keepKey && /-part\d+-\d+\.mp4$/.test(n);
      })
      // Plain dir + the raw directory entry: appending the entry to
      // the cache URI made a joined name carrying '%' (an encoded
      // match id, 'cwm-full-a%2Fb-…') a URI again, and the delete
      // decoded it onto a nested path that does not exist — the
      // real cache file was never swept (pass 45B).
      .map((n) => `${plainPath(FS.cacheDirectory ?? '')}/${n}`);
    await deleteVideoFiles(mine);
  } catch {
    // An unreadable cache directory leaves nothing to sweep; the recordings are what matter.
  }
}

/** Whether deleting may take a file — deleteVideoFiles' own guard,
 *  for callers promising the bytes deleting frees (Videos delete-all):
 *  a recording outside the app's folders is kept by that guard, so
 *  its bytes must not be promised. */
export async function deletableVideoPath(): Promise<(path: string) => boolean> {
  const FS = await legacyFs();
  const roots = [FS?.documentDirectory ?? '', FS?.cacheDirectory ?? ''];
  const pkg = await packageName();
  return (path: string) => isAppOwnedPath(path, pkg, roots);
}

/**
 * Deletes the given recording files, each best-effort, app-owned files
 * only. Returns the paths that REMAIN on disk afterwards (issue 38):
 * delete used to swallow every failure and the Videos screen then
 * claimed "deleted completely" over files still sitting there. A
 * file outside the app's folders is kept by the guard and reported
 * remaining, never silently counted as deleted. Callers that only
 * clean up working files may ignore the result, as before.
 */
export async function deleteVideoFiles(paths: readonly string[]): Promise<string[]> {
  const unique = [...new Set(paths.map((p) => plainPath(p)).filter(Boolean))];
  const FS = await legacyFs();
  if (!FS) return unique;
  const roots = [FS.documentDirectory ?? '', FS.cacheDirectory ?? ''];
  const pkg = await packageName();
  const remaining: string[] = [];
  await Promise.all(
    unique.map(async (p) => {
      if (!isAppOwnedPath(p, pkg, roots)) {
        // Kept by the guard: if it is really there, it remains.
        try {
          if ((await FS.getInfoAsync(fileUri(p))).exists) remaining.push(p);
        } catch { /* cannot tell: do not claim it either way */ }
        return;
      }
      try {
        await FS.deleteAsync(fileUri(p), { idempotent: true });
      } catch {
        // Verified below: a failed delete over a present file remains.
      }
      try {
        if ((await FS.getInfoAsync(fileUri(p))).exists) remaining.push(p);
      } catch {
        // Unreadable after delete: treat as gone, as before.
      }
    }),
  );
  return remaining;
}
