/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Pass 22A (recording/native): Pass 21 counted pending restart retries
 * so an exhausted loop would not warn over a newer recovery, and
 * cleared the stale replay-cancel flag/stash. Sweeping those neighbours
 * found the counter itself still had a window, the final retry could
 * be dropped after the running loop deferred to it, and a single-shot
 * start racing the loop warned at once. Native code cannot compile in
 * this repo's tests, so the invariants are pinned here like
 * cleanReplayTimeline.
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
const view = read('modules/live-studio/android/src/main/java/expo/modules/livestudio/LiveStudioView.kt');

describe('pass 22A recording/native', () => {
  it('pass 21 invariants still hold', () => {
    expect(view).toContain('private val pendingRestartRetries = java.util.concurrent.atomic.AtomicInteger(0)');
    expect(view).toContain('} else if (pendingRestartRetries.get() == 0) {');
    expect(view).toContain('restartAfterReplayCancel = false');
    expect(view).toContain('else pendingRecordFailure = null');
  });

  it('a retry stays counted until ownership resolves, then settles once', () => {
    // Decrementing before the retry ran opened a window where an
    // exhausting loop read zero — retry uncounted, not yet re-posted
    // or claimed — and warned/cleared the stash over that recovery.
    // Settling after restartRecording returned was also wrong: a
    // fast-failing claimed attempt read its own count, skipped the
    // warning, and left nobody to warn. The count settles inside,
    // exactly once: early exit, re-post (new retry counted first),
    // or claim (before the attempt thread spawns).
    expect(view).toContain('restartRecording(triesLeft, countedRetry = true, teardownWaits = teardownWaits)');
    expect(view).toContain('fun settleCountedRetry()');
    // 33C disposition: 2, not 1 — the second settle is postRestartRetry's
    // postDelayed-throw path; that retry never runs, so it cannot also
    // settle inside restartRecording. Mutually exclusive, still once.
    expect(view.match(/pendingRestartRetries\.decrementAndGet\(\)/g)).toHaveLength(2);
    const repost = view.indexOf('postRestartRetry(if (triesLeft > 0) triesLeft - 1 else 0)');
    expect(view.indexOf('settleCountedRetry()', repost)).toBeGreaterThan(repost);
    const claim = view.indexOf('if (!restartInFlight.compareAndSet(false, true)) {');
    const settle = view.indexOf('settleCountedRetry()', view.indexOf('return', repost));
    const thread = view.indexOf('Thread {', claim);
    expect(settle).toBeGreaterThan(claim);
    expect(settle).toBeLessThan(thread);
  });

  it('the final retry is not dropped while another loop runs', () => {
    // The running loop may have deferred its warning to this counted
    // retry; dropping it at triesLeft == 0 left nobody to attempt or
    // warn. It re-posts at zero and waits out the running attempt.
    expect(view).toContain('postRestartRetry(if (triesLeft > 0) triesLeft - 1 else 0)');
    expect(view).not.toContain('if (triesLeft > 0) postRestartRetry(triesLeft - 1)');
  });

  it('a single-shot start failure defers to a running/pending recovery', () => {
    // The loop clears startFailureDeferred when its own attempt
    // returns, which can be while a single-shot starter still holds
    // startInFlight preparing; keying only on the flag warned at once
    // even though the posted retry then recovered recording.
    expect(view).toContain(
      'if (startFailureDeferred || restartInFlight.get() || pendingRestartRetries.get() > 0) {',
    );
  });
});
