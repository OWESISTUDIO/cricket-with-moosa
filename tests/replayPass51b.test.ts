/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { highlightsFailureText } from '../src/camera/failureText';
import { cutErrorRetryable, cutTimeoutMs, withRetries } from '../src/engine/replayReliability';
import { clearableVideoBytes, expectedJoinedBytes, type VideoCarrier } from '../src/engine/storage';

/**
 * Pass 51B (cut/player): neighbours of the 50B fixes, one shape or
 * surface over. NOT clean.
 *
 * 1. Permanent cut failures, more errnos over: 50B stopped retries
 *    on EPERM/ENOTDIR at every layer, but EDQUOT (disk quota — the
 *    full-disk refusal in another errno) still repeated natively,
 *    retried in JS, and read as a plain "try again" instead of the
 *    free-space line; ENAMETOOLONG (every fresh attempt name is the
 *    same length) and ELOOP (a symlink loop in the working folder's
 *    path) likewise refused the same folder/name on every attempt.
 *    All three layers refuse them now. EFBIG stays retryable: a
 *    smaller single-piece cut can land under a file-size limit.
 * 2. Claimed duration, one magnitude over: 50B made durationMs read
 *    the video track holding samples, but that track's claimed
 *    duration was handed on however absurd — past a week it is
 *    corrupt metadata, and the replay/ad playing watchdogs armed
 *    on it for years (the slow-motion doubling could overflow), so
 *    a stalled player blocked every later replay. Unknown (-1)
 *    past a week, the segment clamp's bound.
 * 3. Cut timeout cap vs its floor: the 45-minute cap bound the
 *    footage-grown allowance but not the caller's floor, so a
 *    finite floor past the cap held a hung cut's busy flag for the
 *    whole ask. The cap binds both.
 * 4. Readability wait, the other timer: a finite waitForReadableVideos
 *    timeout past a minute polled a never-finishing piece for the
 *    whole ask (years at 3e9), busy flag held. Capped at a minute;
 *    callers ask 6 s / 0.
 * 5. Join-reuse bar vs a file booked twice: 50B scaled the bar by
 *    plan span over pieces' spans, but one file booked twice under
 *    shifted stamps counted its size once and its span twice, so
 *    the expected total halved and a half-finished join passed the
 *    bar as the whole match forever. Expected bytes are per file:
 *    size scaled by the share of that file the plan copies.
 * 6. Delete-all bytes, one guard over: 50B counted only bytes
 *    deleting frees across bookings, but a recording outside the
 *    app's own folders (an imported piece in DCIM) is kept by the
 *    delete guard itself — its bytes were still promised. The
 *    Videos screen now passes the guard's own predicate.
 *
 * 7. Retry count, one magnitude over: a finite attempts count in
 *    the billions was Infinity's busy-flag lock in another shape
 *    (the non-finite count was already defaulted). Capped at 10;
 *    callers ask 3.
 * 8. ENOENT's word: escaping the cutter it is the output side (a
 *    missing input reads "recording not found"), but the failure
 *    line blamed a deleted recording. It reads as a save refusal
 *    now; it stays retryable (a vanished single-piece temp can
 *    land on the next attempt). The player-clips attempt name is
 *    capped at 60 chars beside it, so a route-param name past the
 *    file-name limit cannot make every attempt ENAMETOOLONG.
 *
 * Pin dispositions (B-owned): replayPass50b's join-bar line and
 * replayPass49b's clearableBytes line were stale under 5/6 and
 * updated in place; the refusals they pinned are unchanged.
 *
 * Swept clean this pass: player modal retry/status/mounted guards,
 * cutPlan generation preference and window spans, sole-sliver
 * widening, pre-lock audio flush, attempt-name uniqueness on the
 * highlights/player/break/full-match surfaces, joined-name sweep
 * ordering, matchVideo in-flight/partial flags.
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
const highlightsKt = read('modules/live-studio/android/src/main/java/expo/modules/livestudio/Highlights.kt');
const videoFiles = read('src/store/videoFiles.ts');
const videos = read('src/app/videos.tsx');

describe('pass 51B cut/player', () => {
  it('EDQUOT/ENAMETOOLONG/ELOOP stop at every layer; EFBIG still retries', () => {
    expect(cutErrorRetryable(new Error('Disk quota exceeded'))).toBe(false);
    expect(cutErrorRetryable(new Error('EDQUOT: disk quota exceeded, write'))).toBe(false);
    expect(cutErrorRetryable(new Error('File name too long'))).toBe(false);
    expect(cutErrorRetryable(new Error('ENAMETOOLONG: file name too long, open'))).toBe(false);
    expect(cutErrorRetryable(new Error('Too many levels of symbolic links'))).toBe(false);
    expect(cutErrorRetryable(new Error('ELOOP: too many levels of symbolic links, open'))).toBe(false);
    expect(cutErrorRetryable(new Error('File too large'))).toBe(true);
    expect(highlightsFailureText('Disk quota exceeded')).toMatch(/not enough free space/);
    expect(highlightsFailureText('File name too long')).toMatch(/would not let the app save/);
    expect(highlightsFailureText('Too many levels of symbolic links')).toMatch(/would not let the app save/);
    expect(highlightsKt).toContain('"disk quota exceeded", "edquot"');
    expect(highlightsKt).toContain('"file name too long", "enametoolong", "too many levels of symbolic links", "eloop"');
    expect(highlightsKt.match(/if \(permanentCutFailure\(e\)\) throw e/g)).toHaveLength(2);
  });

  it('a claimed duration past a week is unknown, not a years-long watchdog', () => {
    const duration = highlightsKt.slice(highlightsKt.indexOf('fun durationMs'), highlightsKt.indexOf('private fun integer'));
    expect(duration).toContain('if (ms in 0L..(7L * 24 * 60 * 60 * 1000)) ms else -1L');
  });

  it('the cut timeout cap binds the caller floor too', () => {
    const clip = [{ segments: [[0, 13_000]] as [number, number][] }];
    expect(cutTimeoutMs(clip, 300_000)).toBe(300_000);
    expect(cutTimeoutMs(clip, 60 * 60_000)).toBe(45 * 60_000);
    expect(cutTimeoutMs(clip, 3_000_000_000)).toBe(45 * 60_000);
    // No-timeout floors stay the caller's word.
    expect(cutTimeoutMs(clip, 0)).toBe(0);
    expect(cutTimeoutMs(clip, Number.POSITIVE_INFINITY)).toBe(Number.POSITIVE_INFINITY);
  });

  it('the readability wait is capped at a minute however long the ask', () => {
    expect(videoFiles).toContain('Math.min(60_000, Math.max(0, timeoutMs))');
  });

  it('the join-reuse bar is per file, not halved by a double booking', () => {
    const sizes = new Map([['/s/x.mp4', 1_000], ['/s/y.mp4', 1_000]]);
    // One file booked twice under shifted stamps; the plan copies
    // [0,10s] from the first booking and [0,100s] from the second.
    const doubled = [
      { path: '/s/x.mp4', start: 0, end: 100_000 },
      { path: '/s/x.mp4', start: 10_000, end: 110_000 },
    ];
    const plan = [
      { path: '/s/x.mp4', segments: [[0, 10_000]] as [number, number][] },
      { path: '/s/x.mp4', segments: [[0, 100_000]] as [number, number][] },
    ];
    expect(expectedJoinedBytes(doubled, plan, sizes)).toBe(1_000);
    // Overlapping distinct pieces: the overlap joins once (50B).
    const overlap = [
      { path: '/s/x.mp4', start: 0, end: 100_000 },
      { path: '/s/y.mp4', start: 90_000, end: 190_000 },
    ];
    const overlapPlan = [
      { path: '/s/x.mp4', segments: [[0, 90_000]] as [number, number][] },
      { path: '/s/y.mp4', segments: [[0, 100_000]] as [number, number][] },
    ];
    expect(expectedJoinedBytes(overlap, overlapPlan, sizes)).toBe(1_900);
    // A shadowed piece the plan never copies contributes nothing.
    expect(expectedJoinedBytes(overlap, [overlapPlan[1] as (typeof overlapPlan)[number]], sizes)).toBe(1_000);
  });

  it('delete-all counts only bytes the delete guard will take', () => {
    const carrier = (id: string, path: string): VideoCarrier => ({
      setup: { id, title: id },
      events: [],
      recordings: [{ path, start: 0, end: 100_000 }],
    });
    const sizes = new Map([['/dcim/imported.mp4', 500], ['/s/own.mp4', 300]]);
    const results = new Map([['done', true]]);
    const match: VideoCarrier = {
      ...carrier('done', '/s/own.mp4'),
      recordings: [
        { path: '/dcim/imported.mp4', start: 0, end: 1 },
        { path: '/s/own.mp4', start: 0, end: 1 },
      ],
    };
    expect(clearableVideoBytes([match], results, sizes, (p) => p.startsWith('/s/'))).toBe(300);
    // No predicate: the old counting, for callers with no guard word.
    expect(clearableVideoBytes([match], results, sizes)).toBe(800);
    expect(videos).toContain('deletableVideoPath');
    expect(videoFiles).toContain('export async function deletableVideoPath()');
  });

  it('a finite attempts count in the billions is capped, not a lock', async () => {
    let calls = 0;
    await expect(
      withRetries(
        () => {
          calls++;
          return Promise.reject(new Error('extractor hiccup'));
        },
        { attempts: 1_000_000_000, sleep: () => Promise.resolve() },
      ),
    ).rejects.toThrow('extractor hiccup');
    expect(calls).toBe(10);
  });

  it('ENOENT reads as a save refusal; the player attempt name is capped', () => {
    expect(highlightsFailureText('ENOENT: no such file or directory, open')).toMatch(/would not let the app save/);
    expect(highlightsFailureText('recording not found')).toMatch(/not on this phone/);
    expect(cutErrorRetryable(new Error('ENOENT: no such file or directory'))).toBe(true);
    expect(read('src/scoring/PlayerVideos.tsx')).toContain(".slice(0, 60)");
  });
});
