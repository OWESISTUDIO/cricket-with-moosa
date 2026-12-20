/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Pass 21A (recording/native): Pass 20 fixed the rotation a successor
 * piece configures with, the piece a preparing replay awaits, and the
 * restart loop's warning stash. Sweeping those neighbours found the
 * stash/flag races below. Native code cannot compile in this repo's
 * tests, so the invariants are pinned here like cleanReplayTimeline.
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
const view = read('modules/live-studio/android/src/main/java/expo/modules/livestudio/LiveStudioView.kt');

describe('pass 21A recording/native', () => {
  it('pass 20 invariants still hold: prepared rotation, awaited piece, stashed warning', () => {
    expect(view).toContain('preparedRotation)');
    expect(view).toContain('preparedRotation = rotation');
    expect(view).toContain('val recordingPath = cleanRecorder.currentPath()');
    expect(view).toContain('awaitingReplayPiece = recordingPath');
    expect(view).toContain('if (startFailureDeferred || restartInFlight.get() || pendingRestartRetries.get() > 0) {');
    expect(view).toContain('noteStartFailure("camera preview is not ready")');
  });

  it('an exhausted restart loop does not warn over a newer pending recovery', () => {
    // The loop freed restartInFlight in the same breath as its attempt,
    // so a newer recovery (lens switch, piece close) could already be
    // preparing — isRecording still false — while the exhausted loop
    // read the stash, warned "Recording failed", and cleared the reason
    // the newer loop still owed if it too exhausted.
    expect(view).toContain('private val pendingRestartRetries = java.util.concurrent.atomic.AtomicInteger(0)');
    expect(view).toContain('private fun postRestartRetry(triesLeft: Int, teardownWaits: Int = 0)');
    expect(view).toContain('} else if (pendingRestartRetries.get() == 0) {');
    // Every retry goes through the counter, and the in-flight claim is
    // released only after the warn/retry decision.
    expect(view).not.toContain('main.postDelayed({ restartRecording(triesLeft - 1) }, 200)');
    const decision = view.indexOf('} else if (pendingRestartRetries.get() == 0) {');
    const release = view.indexOf('restartInFlight.set(false)', decision);
    expect(release).toBeGreaterThan(decision);
  });

  it('a stale replay-cancel flag cannot claim a later showing\'s piece close', () => {
    // Hide during preparing set restartAfterReplayCancel; a fresh ask
    // before the piece closed (or one cutting from history, which never
    // passes the pieceClosed replay branch) left it set, and it claimed
    // the next close, clearing that close's failure-recovery flag.
    const queue = view.indexOf('pendingReplayAsk = value');
    const clear = view.indexOf('restartAfterReplayCancel = false', queue);
    const seconds = view.indexOf('val seconds = j.optInt("seconds", 10)', queue);
    expect(clear).toBeGreaterThan(queue);
    expect(clear).toBeLessThan(seconds);
    // The pieceClosed replay branch clears it too, beside the failure flag.
    expect(view).toContain(
      'restartAfterRecordingFailure = false\n      restartAfterReplayCancel = false',
    );
  });

  it('the cancel branch drops the stashed failure when recording is no longer wanted', () => {
    // Hide, then live/record-only off before the piece closed: the
    // branch cleared the failure flag but left pendingRecordFailure
    // stashed, suppressing the next session's first start-failure
    // warning and marking its first empty piece "recovering".
    const branch = view.indexOf('} else if (restartAfterReplayCancel) {');
    const slice = view.slice(branch, view.indexOf('} else if (restartAfterRecordingFailure) {', branch));
    expect(slice).toContain('if (recordOn && (recordOnly || wantLive)) restartRecording(15)');
    expect(slice).toContain('else pendingRecordFailure = null');
  });
});
