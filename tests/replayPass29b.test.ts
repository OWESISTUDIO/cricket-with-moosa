/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Pass 29B (cut/player): neighbours of the pass 28B file-audio fixes.
 *
 * 1. A file with NO audio track was reported through onFailed, so a
 *    video-only sponsor ad told the scorer "playing without its
 *    sound — this phone could not read the ad's audio" on every
 *    showing, when there was never any sound to read (the ad code's
 *    own comment says a video-only ad simply has no sound). Silent
 *    is ended, not failed; a track that exists but cannot be
 *    decoded still fails.
 * 2. INFO_OUTPUT_FORMAT_CHANGED counted as decode progress: a wedged
 *    codec re-announcing its format without producing sound reset
 *    the 10 s stall bound forever, mic replaced by silence and the
 *    clean recorder dropping all its audio (dropAudio reads
 *    isActive) — the empty-buffer shape of pass 28B, one branch over.
 * 3. saveFullVideo joined the whole match into the recordings folder
 *    for the gallery and left the join there: every camera close
 *    added another whole-match file (gigabytes), invisible to the
 *    Videos screen and never swept, timed-out attempts included.
 *    The working join(s) are deleted once the gallery has its copy.
 * 4. The joined camera's local piece list stamped a 'stopped' end on
 *    EVERY piece with that path, where the store stamps only the
 *    last: a reused file name rewrote an earlier piece's end and
 *    the break reel's cut plan claimed the successor's span for it.
 * Native code cannot compile in this repo's tests, so the native
 * invariants are pinned here like the earlier passes.
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
const feed = read('modules/live-studio/android/src/main/java/expo/modules/livestudio/FileAudioFeed.kt');
const studio = read('src/camera/CameraStudio.tsx');

describe('pass 29B cut/player', () => {
  it('pass 28B invariants still hold', () => {
    const loop = feed.slice(
      feed.indexOf('var lastDecodeProgressAt'),
      feed.indexOf('val tail = if (decodeStalled)'),
    );
    expect(loop.match(/progressed = true/g)).toHaveLength(3);
    expect(loop).toContain('System.currentTimeMillis() - lastDecodeProgressAt > 10_000L');
    expect(loop).toContain('if (!extractor.advance()) inputExhausted = true');
    expect(feed).toContain('val tail = if (decodeStalled) ByteArray(0) else converter.flush()');
  });

  it('a file with no audio track ends silently, never as a failure', () => {
    const open = feed.slice(
      feed.indexOf('var track = -1'),
      feed.indexOf('handedToDecoder = true'),
    );
    expect(open).toContain('if (track < 0) {');
    expect(open).toContain('try { onEnded?.invoke() } catch (_: Exception) {}');
    expect(open).not.toContain('onFailed?.invoke()');
    // The mic is handed back in the same breath, current worker only.
    expect(open.indexOf('if (isCurrentWorker())')).toBeLessThan(open.indexOf('isActive = false'));
    expect(open.indexOf('isActive = false')).toBeLessThan(open.indexOf('onEnded?.invoke()'));
  });

  it('a format change is not decode progress', () => {
    const branch = feed.slice(
      feed.indexOf('outIndex == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED'),
      feed.indexOf('// INFO_TRY_AGAIN_LATER'),
    );
    expect(branch).toContain('converter.setFormat(decoder.outputFormat)');
    expect(branch).not.toContain('progressed = true');
  });

  it('the gallery whole-match join is deleted after the gallery copy', () => {
    const save = studio.slice(studio.indexOf('async function saveFullVideo'));
    expect(studio).toContain("import { cacheDirectoryPath, deleteVideoFiles, fileUri, videoFileSizes, waitForReadableVideos } from '@/store/videoFiles';"); // 46B pin: fileUri (45C) + cacheDirectoryPath (46C) joined the import
    // Every attempt's working file is tracked (a timed-out attempt's
    // file is orphaned by the retry's success otherwise)…
    expect(save).toContain('const attempts: string[] = [];');
    expect(save).toContain('attempts.push(path);');
    // …and all of them go in a finally, after Asset.create has copied
    // the join into the gallery (or permission was refused: the pieces
    // remain and Videos can join again).
    expect(save.indexOf('MediaLibrary.Asset.create')).toBeLessThan(save.indexOf('} finally {'));
    expect(save).toContain('await deleteVideoFiles(attempts).catch(() => undefined);');
  });

  it('local piece tracking stamps only the last piece for a path', () => {
    expect(studio).toContain('const last = localPieces.current.map((x) => x.path).lastIndexOf(r.path);');
    expect(studio).toContain('i === last ? { ...x, end: Math.max(x.start, r.at) } : x');
    expect(studio).not.toContain('localPieces.current.map((x) => (x.path === r.path ? { ...x, end: r.at } : x))');
  });
});
