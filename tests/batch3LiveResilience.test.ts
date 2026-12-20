/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Audit batch 3, part A (issues 2, 27, 28, 31) — camera/live resilience.
 * Native cannot run in Vitest, so the contract is source-pinned like
 * streamStability/backgroundLive; phone proof (airplane mode, mic
 * denied/busy, background kill) remains FAISAL's device check.
 *
 *  2. A transient disconnect was emitted as "stopped"; JS treats every
 *     active destination stopped/failed as end-of-live and set
 *     streaming=false, which disarmed the watchdog and killed the
 *     retry loop. While the scorer wants live, a disconnect/failure
 *     must stay "retrying" (same broadcast, same encoders); only an
 *     explicit stop (wantLive=false) or a refused key (auth) ends it.
 * 27. Mic permission missing / prepareAudio failing made prepare()
 *     fail outright with the wrong words ("video encoder"), so no
 *     live at all. Video must go live silent, with a clear warning.
 * 28. Foreground-service / wake-lock failure was swallowed: the live
 *     looked protected while Android could kill it in background.
 *     The failure must reach JS as a visible warning.
 * 31. Connection failure retried every flat 3 s forever on a dead
 *     network (heat/battery). Retry delay must back off to a cap and
 *     reset on success, first retry still fast.
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
const view = read('modules/live-studio/android/src/main/java/expo/modules/livestudio/LiveStudioView.kt');
const service = read('modules/live-studio/android/src/main/java/expo/modules/livestudio/LiveService.kt');
const index = read('modules/live-studio/index.ts');
const studio = read('src/camera/CameraStudio.tsx');

const slice = (src: string, from: string, to: string) => {
  const a = src.indexOf(from);
  const b = src.indexOf(to, a);
  expect(a, from).toBeGreaterThanOrEqual(0);
  expect(b, to).toBeGreaterThan(a);
  return src.slice(a, b);
};

describe('issue 2: transient disconnect never ends a wanted live', () => {
  const checker = slice(view, 'private fun checker(index: Int)', 'private fun emit(state: String');

  it('onDisconnect only reports stopped when live is no longer wanted', () => {
    expect(checker).not.toContain('override fun onDisconnect() = emit("stopped", index, null)');
    expect(checker).toContain('if (!wantLive) {');
    expect(checker).toContain('emit("stopped", index, null)');
    // Wanted + not auth-refused: retrying, same broadcast.
    expect(checker).toContain('emit("retrying", index, "Connection lost — reconnecting")');
    // A refused key stays terminal, not an endless retry.
    expect(checker).toContain('authFailed[index]');
  });

  it('a disconnect with no follow-up status schedules its own reconnect', () => {
    // If the library neither fails nor reconnects after the drop, the
    // rescue reTry fires; any newer status (the library already
    // retrying/connecting/live) cancels it via the status sequence.
    expect(checker).toContain('statusSeq[index]');
    expect(checker).toContain('main.postDelayed({');
    expect(checker).toContain('liveStartedAt == session');
    expect(checker).toContain('nextRetryDelayMs(index, 3000)');
  });

  it('connection failure while wanted stays retrying even if reTry is refused', () => {
    // reTry returning false used to emit "failed"; JS then stopped the
    // whole live. The watchdog keeps trying while wantLive holds.
    expect(checker).toContain('if (wantLive && !authFailed[index]) emit("retrying", index, reason)');
    expect(checker).toContain('else emit("failed", index, reason)');
  });

  it('watchdog retry refusal also stays retrying, never failed', () => {
    const watchdog = slice(view, 'private fun armStreamWatchdog()', 'private fun disarmStreamWatchdog()');
    expect(watchdog).not.toContain('emit("failed", i, "Connection stalled — reconnecting failed")');
    expect(watchdog).toContain('emit("retrying", i, "Connection stalled — reconnecting")');
  });
});

describe('issue 31: retry backoff with cap, reset on success', () => {
  it('delay doubles from the base and caps at 30 s', () => {
    const helper = slice(view, 'private fun nextRetryDelayMs', 'private fun checker(index: Int)');
    expect(helper).toContain('retryAttempts[index] = attempt + 1');
    expect(helper).toContain('delay *= 2');
    expect(helper).toContain('minOf(delay, 30_000L)');
  });

  it('every retry path uses the backoff, first retry still at the old speed', () => {
    // Checker failure + silent watchdog: 3 s first (as before), then
    // 6/12/24/30. Stalled-but-connected: 1 s first (as before).
    expect(view).toContain('reTry(nextRetryDelayMs(index, 3000), reason)');
    expect(view).toContain('client.reTry(nextRetryDelayMs(i, 1000), "watchdog: no frames sent")');
    expect(view).toContain('client.reTry(nextRetryDelayMs(i, 3000), "watchdog: destination silent")');
    expect(view).not.toContain('reTry(3000, reason)');
  });

  it('a successful connection and a fresh live reset the backoff', () => {
    const emit = slice(view, 'private fun emit(state: String', 'private fun emitStartFailed');
    expect(emit).toContain('retryAttempts[index] = 0');
    const start = slice(view, 'private fun startLive()', 'private fun stopLive()');
    expect(start).toContain('retryAttempts[i] = 0');
  });
});

describe('issue 27: mic failure goes live silent, with the right words', () => {
  const prepare = slice(view, 'private fun prepareInternal(): Boolean', 'private fun prepareVideo');

  it('audio failure no longer fails preparation when video is ready', () => {
    expect(prepare).not.toContain('prepared = video && (audioReady || !micOn)');
    expect(prepare).toContain('prepared = video');
    // The video-encoder words now only fire when video itself failed.
    expect(prepare).toContain('if (!video) emitStartFailed("This phone could not start the video encoder")');
  });

  it('the operator is told the live has no mic sound, once per failure', () => {
    expect(prepare).toContain('micUnavailable = video && !audioReady');
    expect(prepare).toContain('emitWarning(MIC_UNAVAILABLE_WARNING)');
    expect(view).toContain('Microphone could not start — live will go on without sound');
  });

  it('applyMic never enables an unprepared mic path', () => {
    const applyMic = slice(view, 'private fun applyMic()', 'private var previewRestartDeferred');
    expect(applyMic).toContain('!micUnavailable');
  });
});

describe('issue 28: background-protection failure reaches the operator', () => {
  it('the status contract carries a warning state', () => {
    expect(index).toContain("'warning'");
    // JS: warning moves only the message, never destination state
    // (the 'recovering' pattern) — the live itself keeps running.
    const branch = slice(studio, "s.state === 'warning'", '} else {');
    expect(branch).toContain('setMessage(s.message)');
    expect(branch).not.toContain('updateDestinations');
    expect(branch).not.toContain('setStreaming(false)');
  });

  it('native emits warnings without touching destination state', () => {
    const warn = slice(view, 'fun emitWarning(message: String)', 'private fun emitStartFailed');
    expect(warn).toContain('"state" to "warning"');
    expect(warn).not.toContain('connected[');
  });

  it('foreground-service start failure warns the session', () => {
    expect(service).toContain('session.backgroundProtectionFailed(');
    expect(service).toContain('keep this app open');
  });

  it('service foreground failure and wake-lock failure warn too', () => {
    expect(service).toContain('owner?.backgroundProtectionFailed(');
    const renew = slice(service, 'private val renew', 'private fun releaseCpu()');
    expect(renew).toContain('backgroundProtectionFailed(');
  });

  it('warnings are deduped per live, not spammed', () => {
    const warn = slice(view, 'fun backgroundProtectionFailed(message: String)', 'private fun emitStartFailed');
    expect(warn).toContain('protectionWarnings.add(message)');
    const start = slice(view, 'private fun startLive()', 'private fun stopLive()');
    expect(start).toContain('protectionWarnings.clear()');
  });
});
