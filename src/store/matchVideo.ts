import { fullVideoPlan, joinedVideoName, piecesStamp, recordingPieces, type VideoCarrier } from '@/engine/storage';
import { cacheDirectoryPath, videoFileExists } from './videoFiles';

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
export async function playableMatchVideo(m: VideoCarrier): Promise<string> {
  const pieces = recordingPieces(m);
  const only = pieces.length === 1 ? pieces[0] : undefined;
  if (only) {
    if (!(await videoFileExists(only.path))) throw new Error('The recording file is no longer on this phone.');
    return only.path;
  }
  if (!pieces.length) throw new Error('No finished recording to play yet.');
  const dir = await cacheDirectoryPath();
  if (!dir) throw new Error('No cache folder on this phone.');
  const out = `${dir}/${joinedVideoName(m.setup.id, piecesStamp(m))}`;
  if (await videoFileExists(out)) return out;
  const { makeHighlightsMany } = await import('../../modules/live-studio');
  return makeHighlightsMany(fullVideoPlan(m), out);
}
