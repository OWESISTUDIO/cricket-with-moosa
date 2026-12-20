/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Pass 23A (recording/native): Pass 22 fixed the retry counter window,
 * the final retry being dropped, and a single-shot start warning over a
 * running recovery. Sweeping those neighbours found:
 *  - the restart loop still exhausted and warned while a single-shot
 *    starter (preview/live opening) held startInFlight preparing: the
 *    loop's attempt no-opped on that claim, each wait consumed a try,
 *    and the warning landed over the piece the starter then started;
 *  - both warnings (loop exhaustion, single-shot) were decided on a
 *    background thread and delivered without a recheck, so a recovery
 *    or a toggle-off landing in between was bannered over anyway;
 *  - claimFailure could CAS backwards, un-claiming a successor piece's
 *    failure when a stale report for its predecessor landed late;
 *  - the three-short-failures counter read the most recently closed
 *    piece's duration, which a successor closing in between could lend
 *    to the failure being counted.
 * Native code cannot compile in this repo's tests, so the invariants
 * are pinned here like the earlier passes.
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
const view = read('modules/live-studio/android/src/main/java/expo/modules/livestudio/LiveStudioView.kt');
const clean = read('modules/live-studio/android/src/main/java/expo/modules/livestudio/CleanRecorder.kt');

describe('pass 23A recording/native', () => {
  it('pass 22 invariants still hold', () => {
    expect(view).toContain('restartRecording(triesLeft, countedRetry = true, teardownWaits = teardownWaits)'); // issue 29: retry carries its teardown wait
    expect(view).toContain('fun settleCountedRetry()');
    // 33C disposition: 2, not 1 — the second settle is postRestartRetry's
    // postDelayed-throw path; that retry never runs, so it cannot also
    // settle inside restartRecording. Mutually exclusive, still once.
    expect(view.match(/pendingRestartRetries\.decrementAndGet\(\)/g)).toHaveLength(2);
    expect(view).toContain('postRestartRetry(if (triesLeft > 0) triesLeft - 1 else 0)');
    expect(view).toContain(
      'if (startFailureDeferred || restartInFlight.get() || pendingRestartRetries.get() > 0) {',
    );
  });

  it('the restart loop waits out a single-shot starter without consuming tries', () => {
    const loop = view.slice(view.indexOf('Thread {\n      try {\n        startFailureDeferred = true'));
    const wait = loop.indexOf('} else if (startInFlight.get()) {');
    expect(wait).toBeGreaterThan(-1);
    // Same triesLeft re-posted: the wait is not an attempt.
    expect(loop.indexOf('postRestartRetry(triesLeft)', wait)).toBeGreaterThan(wait);
    expect(loop.indexOf('postRestartRetry(triesLeft)', wait)).toBeLessThan(
      loop.indexOf('} else if (triesLeft > 0 && !released) {', wait),
    );
  });

  it('a single-shot warning is stashed and rechecked on main before it banners', () => {
    const fn = view.slice(
      view.indexOf('private fun noteStartFailure'),
      view.indexOf('private fun startRecording()'),
    );
    // Stash first so a recovery claiming in between owns the reason.
    expect(fn).toContain('pendingRecordFailure = message');
    expect(fn).toContain('if (pendingRecordFailure == message && !startFailureDeferred &&');
    expect(fn).toContain('!restartInFlight.get() && pendingRestartRetries.get() == 0');
    expect(fn).toContain('!camera.isRecording');
    // A piece close already owing a restart owns the stash too.
    expect(fn).toContain('!restartAfterRecordingFailure && !restartAfterReplayCancel');
  });

  it('the exhaustion warning is rechecked at delivery on main', () => {
    const warn = view.indexOf('val pending = pendingRecordFailure');
    const slice = view.slice(warn, view.indexOf('startFailureDeferred = false', warn));
    expect(slice).toContain('pendingRecordFailure == null &&');
    expect(slice).toContain(
      '!restartInFlight.get() && pendingRestartRetries.get() == 0 && !startInFlight.get()',
    );
    expect(slice).toContain('!camera.isRecording');
  });

  it('a stale failure report cannot un-claim its successor', () => {
    expect(clean).toContain('if (claimed >= generation) return false');
    expect(clean).not.toContain('if (claimed == generation) return false');
  });

  it('the short-failure counter reads the duration of the failed piece itself', () => {
    expect(clean).toContain('var onFailed: ((message: String, pieceDurationMs: Long) -> Unit)? = null');
    // 33C: onFailed invocation is now try/catch-wrapped (a throwing
    // listener cannot break the recorder); duration source unchanged.
    expect(clean).toContain('if (durationMs >= 0L) try { onFailed?.invoke(reason, durationMs) } catch (_: Exception) {}');
    expect(clean).toContain('try { onFailed?.invoke(message, durationMs.coerceAtLeast(0L)) } catch (_: Exception) {}');
    expect(view).toContain('cleanRecorder.onFailed = { message, pieceDurationMs ->');
    expect(view).toContain('if (pieceDurationMs < 20_000L) {');
    // The most-recent-close globals are gone.
    expect(view).not.toContain('lastClosedPiece');
  });
});
