/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Pass 30B (cut/player): neighbours of the pass 29B fixes.
 *
 * 1. Silent ad, one branch over: an ad whose audio TRACK exists but
 *    holds nothing reached EOS with zero PCM offered and reported
 *    onEnded, so it played silently with no word to the scorer. The
 *    silent-by-nature case is no track at all (29B); a track that
 *    produced no sound is a failure, EOS or not.
 * 2. Gallery-join leak, other callers: the break reel is a JS-owned
 *    working file in the recordings folder (native never deletes a
 *    file-mode reel), and every break, re-cut, slate-off, discarded
 *    cut and timed-out attempt left a whole reel behind, invisible
 *    to the Videos screen and never swept.
 * 3. Same leak in VideoHighlights / PlayerVideos: a timed-out cut
 *    attempt orphaned by the retry's success (or a failed cut's
 *    files) sat in the recordings folder forever. The delivered
 *    file itself stays — the share target may still be reading it
 *    after the share sheet resolves.
 * Native code cannot compile in this repo's tests, so the native
 * invariants are pinned here like the earlier passes.
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
const feed = read('modules/live-studio/android/src/main/java/expo/modules/livestudio/FileAudioFeed.kt');
const studio = read('src/camera/CameraStudio.tsx');
const highlights = read('src/scoring/VideoHighlights.tsx');
const playerVideos = read('src/scoring/PlayerVideos.tsx');

describe('pass 30B cut/player', () => {
  it('pass 29B invariants still hold', () => {
    const open = feed.slice(feed.indexOf('var track = -1'), feed.indexOf('handedToDecoder = true'));
    expect(open).toContain('try { onEnded?.invoke() } catch (_: Exception) {}');
    expect(open).not.toContain('onFailed?.invoke()');
    const save = studio.slice(studio.indexOf('async function saveFullVideo'));
    expect(save).toContain('await deleteVideoFiles(attempts).catch(() => undefined);');
    expect(studio).toContain('const last = localPieces.current.map((x) => x.path).lastIndexOf(r.path);');
  });

  it('an audio track that produced no sound fails, EOS or not', () => {
    const tail = feed.slice(feed.indexOf('var lastRemaining'));
    expect(tail).toContain('if (offeredBytes > 0L) {');
    expect(tail).not.toContain('outputEos || offeredBytes');
    // Ended is only for sound that actually reached the queue;
    // zero offered reports failed in the else branch.
    expect(tail.indexOf('if (offeredBytes > 0L)')).toBeLessThan(tail.indexOf('onEnded?.invoke()'));
    expect(tail.indexOf('onEnded?.invoke()')).toBeLessThan(tail.indexOf('onFailed?.invoke()'));
  });

  it('the break reel file is deleted, not just forgotten', () => {
    const cycle = studio.slice(
      studio.indexOf('const breakCycleOn ='),
      studio.indexOf('if (!granted) {'),
    );
    expect(cycle).toContain('const dropBreakFile = () => {');
    expect(cycle).toContain('if (stale) void deleteVideoFiles([stale]).catch(() => undefined);');
    // Slate-off, new break and plan-change re-cut all drop the file;
    // a reel still playing/queued at a key change keeps its file.
    expect(cycle.match(/dropBreakFile\(\);/g)).toHaveLength(3);
    expect(cycle).toContain('if (!cyc.playing) dropBreakFile();');
    // Attempts are tracked: non-reel attempts, a discarded cut and a
    // failed cut's files are all deleted.
    expect(cycle).toContain('const attempts: string[] = [];');
    expect(cycle).toContain('attempts.push(path);');
    expect(cycle).toContain('deleteVideoFiles(attempts.filter((path) => path !== made))');
    expect(cycle).toContain('void deleteVideoFiles([made]).catch(() => undefined);');
    expect(cycle).toContain('void deleteVideoFiles(attempts).catch(() => undefined);');
  });

  it('highlights cuts delete orphaned attempts, keep the delivered file', () => {
    for (const src of [highlights, playerVideos]) {
      expect(src).toContain('cacheDirectoryPath, deleteVideoFiles, fileUri, videoFileSizes, waitForReadableVideos');
      expect(src).toContain('const attempts: string[] = [];');
      expect(src).toContain('attempts.push(path);');
      expect(src).toContain('let delivered: string | null = null;');
      expect(src).toContain(
        'void deleteVideoFiles(attempts.filter((path) => path !== delivered || !mountedRef.current)).catch(() => undefined);', // 33B: gone screen deletes delivered too
      );
    }
    expect(highlights).toContain('delivered = made[0] ?? null;');
    expect(playerVideos).toContain('delivered = video;');
  });
});
