import { expectedJoinedBytes, finishingPiecePaths, fullVideoPlan, hasOpenRecordingPiece, joinedVideoName, piecesStamp, recordingPieces, type VideoCarrier } from '@/engine/storage';
import { canonicalId } from '@/live/inputLimits';
import { cacheDirectoryPath, deleteStaleJoinedVideos, deleteVideoFiles, moveVideoFile, videoFileExists, videoFileSizes, waitForReadableVideos } from './videoFiles';

/**
 * One playable file for a match's whole clean recording — what the Videos
 * screen watches, saves to the gallery and shares:
 *
 * - Exactly one closed piece: the piece itself. No copy, no join.
 * - Several pieces: joined once into the cache with the same native cutter
 *   (makeHighlightsMany) and the same recording-pieces plan saveFullVideo uses,
 *   under a name stamped by the piece set — an unchanged set reuses the file,
 *   a set that gained a piece joins again under a new name. The cache is the
 *   right home for it: it is a working copy, not another keeper, and deleting
 *   the match's videos sweeps it by name (deleteJoinedVideos).
 *
 * This is clean camera video: no scoreboard or graphics are burned in (the
 * graphics version of a YouTube stream is its VOD). Throws when there is
 * nothing playable (no finished piece, or the file has gone) — the caller
 * shows the message.
 */
/** Work in flight, by match + piece set: two calls must not mux the same
 *  cache file at once and corrupt each other's join. Claimed
 *  synchronously, before any await — claiming after the cache checks
 *  (the old joinsInFlight) let two calls that interleaved through those
 *  awaits both start a join, write working files that could share a
 *  name, and move over each other's finished cache file. */
const inFlight = new Map<string, Promise<{ path: string; partial: boolean }>>();

/** Native readability (header + a video sample); null = cannot tell here. */
async function readable(path: string): Promise<boolean | null> {
  try {
    const { isReadableVideo } = await import('../../modules/live-studio');
    return await isReadableVideo(path);
  } catch {
    return null;
  }
}

export function playableMatchVideo(m: VideoCarrier): Promise<string> {
  return playableMatchVideoInfo(m).then((info) => info.path);
}

/**
 * The same video, with whether it is only PART of the match: a fresh
 * join that had to skip a missing/unreadable piece is handed out
 * (better than nothing, and never cached as the whole match), but
 * the caller must not present it as the whole recording — Download
 * saved it to the gallery under a plain "Saved" note, and Share
 * handed it over the same way. A piece still being written is the
 * same partial in another shape: recordingPieces hands out the
 * closed pieces only, so while the tail is open the single piece /
 * cached join / fresh join is part of the match, not the whole of
 * it, however cleanly those closed pieces read. (The closed set's
 * join is still cached under its own stamp — that stamp names
 * exactly the closed set; the flag is about the match, not the file.)
 */
export function playableMatchVideoInfo(m: VideoCarrier): Promise<{ path: string; partial: boolean }> {
  // One join per closed piece set, whatever the tail is doing: the
  // open tail used to ride in the key so a caller with one could not
  // inherit a whole-match flag — but two callers on the same closed
  // set (one snapshot taken before the tail opened, one after) then
  // joined concurrently onto the same cache name, and the first to
  // land swept the other's same-stamp working file from under its
  // muxer and moved over the file it was about to hand out. The
  // shared work reports only a skipped-piece partial; the open tail
  // is each caller's own, applied to the shared result here.
  const openTail = hasOpenRecordingPiece(m);
  // Canonical id, as joinedVideoName keys the cache file: two
  // carriers of one match under id forms (' m1 ' / 'm1') claimed
  // different in-flight slots and joined concurrently onto the
  // same cache name — same-millisecond working names included.
  const key = JSON.stringify([canonicalId(m.setup.id), piecesStamp(m)]);
  const existing = inFlight.get(key);
  if (existing) return existing.then((info) => (openTail && !info.partial ? { path: info.path, partial: true } : info));
  const work = playableMatchVideoInner(m);
  inFlight.set(key, work);
  const release = () => {
    if (inFlight.get(key) === work) inFlight.delete(key);
  };
  work.then(release, release);
  return work.then((info) => (openTail && !info.partial ? { path: info.path, partial: true } : info));
}

async function playableMatchVideoInner(m: VideoCarrier): Promise<{ path: string; partial: boolean }> {
  const pieces = recordingPieces(m);
  const only = pieces.length === 1 ? pieces[0] : undefined;
  if (only) {
    // Exists is not enough: a zero-byte piece (recorder died before the
    // first frame) handed to the player/share sheet just fails there —
    // and so does a large-but-headerless one (muxer killed before it
    // wrote the index), which every size check waves through.
    const sizes = await videoFileSizes([only.path]);
    if (!((sizes.get(only.path) ?? 0) > 0)) throw new Error('The recording file is no longer on this phone.');
    // Stamped closed on camera close, its muxer may still be finishing:
    // wait a breath before declaring it never finished saving.
    await waitForReadableVideos([only.path]);
    if ((await readable(only.path)) === false) throw new Error('The recording file could not be read — it never finished saving.');
    return { path: only.path, partial: false };
  }
  if (!pieces.length) throw new Error('No finished recording to play yet.');
  const dir = await cacheDirectoryPath();
  if (!dir) throw new Error('No cache folder on this phone.');
  const name = joinedVideoName(m.setup.id, piecesStamp(m));
  const out = `${dir}/${name}`;
  if (await videoFileExists(out)) {
    // Integrity: a joined file left partial by a killed join must not be
    // reused forever — rejoin. The join copies samples without re-encoding,
    // so a whole join is about the pieces' total size; a quarter of it
    // (the old bar) let a join that died a third of the way through pass
    // as the match video forever.
    const sizes = await videoFileSizes([out, ...pieces.map((p) => p.path)]);
    const joined = sizes.get(out) ?? 0;
    // Unique paths: a duplicate booking of one piece counted its file
    // twice, so a whole join sat under the reuse bar and every Watch
    // re-joined the match from scratch.
    const piecesTotal = [...new Set(pieces.map((p) => p.path))].reduce((sum, p) => sum + (sizes.get(p) ?? 0), 0);
    // The bar is against what the join actually copies, not every
    // piece file whole: pieces stamped overlapping (a predecessor
    // closed late over its successor) hold the overlap twice on
    // disk but the plan joins it once, so a whole join sat under
    // 3/4 of the files' total and every Watch re-joined the match.
    // Per file (expectedJoinedBytes): one file booked twice under
    // shifted stamps counted its size once but its span twice
    // under the whole-total scaling, halving the bar so a
    // half-finished join passed as the whole match (pass 51B).
    const expectedTotal = expectedJoinedBytes(pieces, fullVideoPlan(m), sizes);
    // piecesTotal 0 = every piece file is gone; the joined cache is then
    // the only copy of the match and must be reused, not rejoined over.
    // Size alone still lied: a join killed after writing most samples
    // but before the index is ~full-size and unreadable, and was reused
    // forever (black player, corrupt share). While the pieces exist, a
    // joined file the extractor cannot read is rejoined, whatever its
    // size; with the pieces gone it stays the only copy either way.
    const joinedReadable = piecesTotal === 0 ? null : await readable(out);
    if (joined > 0 && (piecesTotal === 0 || (joined >= (expectedTotal * 3) / 4 && joinedReadable !== false))) {
      void deleteStaleJoinedVideos(m.setup.id, name, out).catch(() => undefined);
      return { path: out, partial: false };
    }
  }
  // Every attempt's working file, like the highlights cuts: the stale
  // sweep below only runs on success, so a join that failed outright
  // (every attempt timed out / the cutter threw) left its part files
  // in the cache until some later join of this match happened to
  // sweep them. The delivered file itself is kept.
  const attempts: string[] = [];
  let delivered: string | null = null;
  try {
    const joined = await (async () => {
      const { makeHighlightsReliable } = await import('../../modules/live-studio');
      // A fresh working name per attempt, moved onto the cache name only
      // once a join has actually finished. Every attempt used to write the
      // cache name itself: a join that timed out is not cancelled natively,
      // so the retry deleted and re-muxed the very file the timed-out join
      // was still writing — the two corrupted each other, and whichever
      // "succeeded" handed Watch/Share a partial file. A timed-out attempt
      // now finishes into its own working file, which nothing reads.
      const plan = fullVideoPlan(m);
      // A piece stamped closed while its muxer is still finishing is
      // skipped by the cutter: wait for it, and if it still cannot be
      // read, hand out the partial join under its working name WITHOUT
      // moving it onto the cache name — cached under the full piece
      // set's stamp, a join missing its tail was reused as the whole
      // match forever (the size bar only catches a missing quarter).
      // The next Watch/Share re-joins, and caches once every piece reads.
      const unreadable = await waitForReadableVideos(plan.map((x) => x.path), 6_000, finishingPiecePaths(pieces, plan.map((x) => x.path)));
      // A missing/zero-byte piece is not in that list (the wait only
      // reports present-but-unreadable files), but the cutter skips it
      // just the same: without this, a join missing a deleted piece was
      // moved onto the cache name and reused as the whole match forever
      // (the reuse size bar only compares against the pieces still here).
      const planSizes = await videoFileSizes(plan.map((x) => x.path));
      const missingPiece = plan.some((x) => !((planSizes.get(x.path) ?? 0) > 0));
      const made = await makeHighlightsReliable(plan, (attempt) => {
        const path = `${dir}/${name.replace(/\.mp4$/, '')}-part${String(attempt)}-${String(Date.now())}.mp4`;
        attempts.push(path);
        return path;
      });
      // A piece deleted or truncated under the cutter is skipped by
      // it: the pre-join checks above cannot see that, and caching
      // the result under the full set's stamp reused a partial join
      // as the whole match forever (the saveFullVideo post-join
      // recheck, this join's twin). Hand it out partial, uncached.
      const afterSizes = await videoFileSizes(plan.map((x) => x.path));
      const vanished = plan.some((x) => !((afterSizes.get(x.path) ?? 0) > 0));
      const nowUnreadable = (await waitForReadableVideos(plan.map((x) => x.path), 0)).length > 0;
      if (unreadable.length || missingPiece || vanished || nowUnreadable) return { path: made, partial: true };
      return { path: (await moveVideoFile(made, out)) ? out : made, partial: false };
    })();
    delivered = joined.path;
    // The new stamp supersedes every older joined copy of this match,
    // and this stamp's older working files — never the file just handed
    // out, which may be a partial join under its working name.
    void deleteStaleJoinedVideos(m.setup.id, name, joined.path).catch(() => undefined);
    return joined;
  } finally {
    void deleteVideoFiles(attempts.filter((path) => path !== delivered)).catch(() => undefined);
  }
}
