/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { highlightsFailureText } from '../src/camera/failureText';
import { cutErrorRetryable, withRetries } from '../src/engine/replayReliability';
import { totalVideoBytes, type VideoCarrier } from '../src/engine/storage';

/**
 * Pass 49B (cut/player): neighbours of the 48B fixes, one layer or
 * surface over. NOT clean.
 *
 * 1. Permanent cut failures, one layer down: 48B stopped the JS
 *    retries on a full disk, but the native cutter still repeated
 *    the identical cut and then tried up to five single pieces —
 *    up to seven partial writes on the full disk (and into a folder
 *    that refuses the file) before the plain line reached the
 *    scorer. makeMany now stops on the permanent shapes, and the
 *    JS side reads permission-denied / read-only the same way,
 *    with a failure line that says the phone would not save it.
 * 2. First track vs the track holding samples: isReadable accepts
 *    ANY video track with samples (an empty shell ahead of the
 *    picture), but the footage measure, the format probe and the
 *    cut loop each took the FIRST track of the kind — such a piece
 *    measured 0, lent the join the shell's format, and wrote
 *    nothing. All three now choose the first track holding
 *    samples, checked with only that track selected
 *    (sampleTrackIndex answers for the earliest selected sample).
 * 3. Delete-all bytes double-counted a shared file: the Videos
 *    confirm summed per-match bytes, so one recording file booked
 *    to two matches (an imported duplicate) promised twice the
 *    space deleting would actually return. It counts each path
 *    once now, like the screen's own total.
 * 4. A finite cut timeout past setTimeout's 32-bit range overflowed
 *    to an instant timer — 47B's Infinity shape one magnitude
 *    down — so every attempt "timed out" before the cut landed.
 *    The wait clamps to the largest a timer can hold.
 *
 * Swept clean this pass: moments/break-reel kinds and team credit,
 * cutPlan generation preference and window spans, joined-name
 * prefix/stamp ordering, sweep keep shapes, player modal
 * retry/status, both highlights screens' gone/partial notes,
 * matchVideo reuse/partial flags.
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
const highlightsKt = read('modules/live-studio/android/src/main/java/expo/modules/livestudio/Highlights.kt');
const videos = read('src/app/videos.tsx');

describe('pass 49B cut/player', () => {
  it('permanent failures stop at every layer, with a plain line', () => {
    expect(cutErrorRetryable(new Error('Permission denied'))).toBe(false);
    expect(cutErrorRetryable(new Error('EACCES: permission denied, open'))).toBe(false);
    expect(cutErrorRetryable(new Error('Read-only file system'))).toBe(false);
    expect(cutErrorRetryable(new Error('Failed to instantiate extractor.'))).toBe(true);
    expect(highlightsFailureText('Permission denied')).toMatch(/would not let the app save/);
    // The native repeat and the single-piece fallback both stop.
    expect(highlightsKt.match(/if \(permanentCutFailure\(e\)\) throw e/g)).toHaveLength(2);
    expect(highlightsKt).toContain('"no space left", "enospc"');
    expect(highlightsKt).toContain('"permission denied", "read-only file system", "eacces", "erofs"');
  });

  it('the cutter chooses the track holding samples everywhere', () => {
    // Footage measure + format probe.
    expect(highlightsKt).toContain('val video = trackWithSamples(ex, "video/")');
    expect(highlightsKt).toContain('val audio = trackWithSamples(ex, "audio/")');
    expect(highlightsKt).toContain('val videoTrack = trackWithSamples(probe, "video/")');
    expect(highlightsKt).toContain('val audioTrack = trackWithSamples(probe, "audio/")');
    // Cut loop: first compatible track holding samples, checked
    // before any track is selected for the cut.
    expect(highlightsKt).toContain('chosenByDest[dest] = tracks.firstOrNull { hasSamples(ex, it) } ?: tracks.first()');
    const chooseAt = highlightsKt.indexOf('chosenByDest[dest] =');
    const selectAt = highlightsKt.indexOf('ex.selectTrack(chosen)');
    expect(chooseAt).toBeGreaterThan(-1);
    expect(selectAt).toBeGreaterThan(chooseAt);
    // No first-of-kind selection survives outside isReadable's
    // any-track scan and trackWithSamples itself.
    expect(highlightsKt).not.toContain('firstOrNull {\n        (try { mimeOf');
  });

  it('delete-all counts a shared recording file once', () => {
    const carrier = (id: string): VideoCarrier => ({
      setup: { id, title: id },
      events: [],
      recordings: [{ path: '/s/shared.mp4', start: 0, end: 100_000 }],
    });
    expect(totalVideoBytes([carrier('m1'), carrier('m2')], new Map([['/s/shared.mp4', 500]]))).toBe(500);
    // 50B disposition: clearableVideoBytes supersedes this — a file
    // also booked to a skipped (live/recording) match is not freed.
    // 51B disposition: bytes the delete guard keeps (outside the
    // app's folders) are no longer promised.
    expect(videos).toContain('const clearableBytes = clearableVideoBytes(allMatches, results, sizes, deletable ?? (() => false));');
    expect(videos).not.toContain('clearable.reduce');
  });

  it('a timeout past the timer range is a long wait, not an instant one', async () => {
    const slow = () => new Promise<string>((resolve) => setTimeout(() => resolve('made.mp4'), 20));
    await expect(withRetries(slow, { timeoutMs: 3_000_000_000 })).resolves.toBe('made.mp4');
    await expect(withRetries(slow, { timeoutMs: 5, attempts: 1 })).rejects.toThrow(/Timed out/);
  });
});
