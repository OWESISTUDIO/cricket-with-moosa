/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { highlightsFailureText } from '../src/camera/failureText';
import { plainRecordingPath, recorded, type Moment } from '../src/engine/clips';
import { cutErrorRetryable, withRetries } from '../src/engine/replayReliability';
import { clearableVideoBytes, isAppOwnedPath, type VideoCarrier } from '../src/engine/storage';
import { fileUri } from '../src/store/videoFiles';

/**
 * Pass 50B (cut/player): neighbours of the 49B fixes, one shape or
 * surface over. NOT clean.
 *
 * 1. Permanent cut failures, one errno over: 49B stopped retries on
 *    EACCES/EROFS at every layer, but EPERM ("operation not
 *    permitted" — the scoped-storage/SELinux denial) and ENOTDIR
 *    (a component of the working folder's path is a file) still
 *    repeated natively, retried in JS with fresh names in the same
 *    refusing folder, and read as a plain "try again". All three
 *    layers refuse them now. EISDIR stays retryable: it names one
 *    squatted output name, and the fresh attempt name / single-
 *    piece temp can still land.
 * 2. Track holding samples, one reader over: durationMs took the
 *    longest duration among ALL tracks, so an empty shell ahead of
 *    the picture (or audio outliving a stalled encoder) claiming
 *    minutes made a near-empty replay cut pass the sliver check.
 *    It reads the video track holding samples now, and a shell
 *    with no samples is unknown, not its claimed duration.
 * 3. Delete-all bytes, one booking over: 49B counted a file shared
 *    by two clearable matches once, but a file also booked to a
 *    live/recording match delete-all skips is not freed at all
 *    (clearMatchRecordings keeps any file another match books) —
 *    the confirm still promised its bytes. clearableVideoBytes
 *    counts only what deleting actually returns.
 * 4. Timer range, the other timer: 49B clamped the cut timeout,
 *    but a finite retry delay past setTimeout's 32-bit range still
 *    overflowed the real sleep to an instant timer, so the retry
 *    ran at once instead of after the asked wait. Clamped alike.
 * 5. Join-reuse bar vs overlapping pieces: the cached join had to
 *    reach 3/4 of every piece file whole, but pieces stamped
 *    overlapping (predecessor closed late over its successor) hold
 *    the overlap twice on disk while the plan joins it once — a
 *    whole join sat under the bar and every Watch re-joined. The
 *    bar scales by the plan's span over the pieces' spans.
 *
 * Pin dispositions (B-owned): replayTriggers' zero-length pin was
 * stale (finite-stamp guards inserted into the same filter; the
 * refusal is unchanged — unit-pinned below). Storage traversal
 * pins (storage.test, remoteStoragePass49) pass as written and are
 * B-owned (plainRecordingPath/isAppOwnedPath): the dot-segment
 * refusal is correct at every surface checked below — cutter
 * path, delete guard and fileUri all name no file for plain and
 * percent-encoded traversal, a double-encoded form names only the
 * literal '%2e%2e' folder inside the app folder, and a traversal
 * root protects nothing.
 *
 * Swept clean this pass: player modal retry/status/mounted guards,
 * both highlights screens' gone/partial/still-recording notes,
 * cutPlan generation preference and window spans, moments kinds
 * and team credit, joined-name prefix/stamp ordering, sweep keep
 * shapes, matchVideo in-flight/partial flags.
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
const highlightsKt = read('modules/live-studio/android/src/main/java/expo/modules/livestudio/Highlights.kt');
const matchVideo = read('src/store/matchVideo.ts');

describe('pass 50B cut/player', () => {
  it('EPERM/ENOTDIR stop at every layer; a squatted name still retries', () => {
    expect(cutErrorRetryable(new Error('Operation not permitted'))).toBe(false);
    expect(cutErrorRetryable(new Error('EPERM: operation not permitted, open'))).toBe(false);
    expect(cutErrorRetryable(new Error('Not a directory'))).toBe(false);
    expect(cutErrorRetryable(new Error('ENOTDIR: not a directory, open'))).toBe(false);
    expect(cutErrorRetryable(new Error('Is a directory'))).toBe(true);
    expect(highlightsFailureText('Operation not permitted')).toMatch(/would not let the app save/);
    expect(highlightsFailureText('Not a directory')).toMatch(/would not let the app save/);
    expect(highlightsKt).toContain('"operation not permitted", "eperm", "not a directory", "enotdir"');
    expect(highlightsKt.match(/if \(permanentCutFailure\(e\)\) throw e/g)).toHaveLength(2);
  });

  it('durationMs reads the video track holding samples, never a shell or audio', () => {
    const duration = highlightsKt.slice(highlightsKt.indexOf('fun durationMs'), highlightsKt.indexOf('private fun integer'));
    expect(duration).toContain('val video = trackWithSamples(ex, "video/")');
    expect(duration).toContain('if (video < 0 || !hasSamples(ex, video)) return -1L');
    expect(duration).not.toContain('for (i in 0 until ex.trackCount)');
  });

  it('delete-all counts only bytes deleting actually frees', () => {
    const carrier = (id: string, path: string, live = false): VideoCarrier => ({
      setup: { id, title: id },
      events: [],
      startedAt: live ? 1_000 : undefined,
      recordings: [{ path, start: 0, end: 100_000 }],
    });
    const sizes = new Map([['/s/shared.mp4', 500], ['/s/own.mp4', 300]]);
    const results = new Map([['done', true], ['done2', true], ['live', false]]);
    // Shared by two clearable matches: freed once (49B).
    expect(clearableVideoBytes([carrier('done', '/s/shared.mp4'), carrier('done2', '/s/shared.mp4')], results, sizes)).toBe(500);
    // Also booked to the live match delete-all skips: not freed.
    expect(clearableVideoBytes([carrier('done', '/s/shared.mp4'), carrier('live', '/s/shared.mp4', true)], results, sizes)).toBe(0);
    // The clearable match's own file still counts beside it.
    expect(
      clearableVideoBytes(
        [{ ...carrier('done', '/s/shared.mp4'), recordings: [{ path: '/s/shared.mp4', start: 0, end: 1 }, { path: '/s/own.mp4', start: 0, end: 1 }] }, carrier('live', '/s/shared.mp4', true)],
        results,
        sizes,
      ),
    ).toBe(300);
  });

  it('a retry delay past the timer range is a long wait, not an instant one', async () => {
    const waits: number[] = [];
    let calls = 0;
    const flaky = () => {
      calls++;
      return calls < 2 ? Promise.reject(new Error('extractor hiccup')) : Promise.resolve('made.mp4');
    };
    await expect(
      withRetries(flaky, { delaysMs: [3_000_000_000], sleep: (ms) => { waits.push(ms); return Promise.resolve(); } }),
    ).resolves.toBe('made.mp4');
    expect(waits).toEqual([2_147_483_647]);
  });

  it('the join-reuse bar scales to the plan span, not overlapping files whole', () => {
    // 51B disposition: the whole-total scaling halved the bar on a
    // file booked twice under shifted stamps; per-file now.
    expect(matchVideo).toContain('const expectedTotal = expectedJoinedBytes(pieces, fullVideoPlan(m), sizes);');
    expect(matchVideo).toContain('joined >= (expectedTotal * 3) / 4');
  });

  it('zero-length piece covers nothing; traversal names no file at any surface', () => {
    const moment = { at: 5_000 } as Moment;
    expect(recorded(moment, [{ path: '/s/a.mp4', start: 5_000, end: 5_000 }])).toBe(false);
    expect(recorded(moment, [{ path: '/s/a.mp4', start: 0, end: 10_000 }])).toBe(true);
    const pkg = 'com.owesistudio.cricketwithmoosa';
    const movies = `/storage/emulated/0/Android/data/${pkg}/files/Movies`;
    for (const evil of [
      `${movies}/../../DCIM/x.mp4`,
      `file://${movies}/%2e%2e/%2e%2e/DCIM/x.mp4`,
      `file://${movies}/%252e%252e/DCIM/x.mp4`,
    ]) {
      // Double-encoded decodes once to a literal '%2e%2e' folder
      // name — a different file, never the traversal target.
      expect(isAppOwnedPath(evil, pkg, [])).toBe(evil.includes('%252e'));
      if (!evil.includes('%252e')) {
        expect(plainRecordingPath(evil)).toBe('');
        expect(fileUri(evil)).toBe('');
      }
    }
    // A traversal root protects nothing under it.
    expect(isAppOwnedPath('/etc/passwd', pkg, ['file:///doc/../../etc'])).toBe(false);
  });
});
