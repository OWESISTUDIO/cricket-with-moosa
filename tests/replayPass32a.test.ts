/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Pass 32A (recording/native): neighbours of the pass 31A guards —
 * the record emits, callback invokes, thread spawns and ticker arms
 * that still threw into (or skipped) their tails.
 *
 * 1. 31A guarded the started/missing/stopped onRecords, but four
 *    remained: the single-shot verdict, the integrity-check missing,
 *    the restart loop's exhaustion warning (all main-thread crashes),
 *    and "recording keeps stopping" in onFailed, which sat BEFORE the
 *    recovery arming — a dispatcher throw there left recording dead.
 *    Every onRecord is guarded now.
 * 2. The restart loop's thread called startRecording unguarded: its
 *    early reads (isRecording/isOnPreview/prepare) sit outside its own
 *    try, so a throw killed the loop with no retry and no warning.
 *    The decision's isRecording read likewise. A spawn throw after
 *    claiming restartInFlight left it claimed forever (every later
 *    restart only re-posted behind a loop that does not exist), and a
 *    postRestartRetry post throw leaked its pendingRestartRetries
 *    count, deferring every later warning to a nonexistent retry.
 * 3. stopRecordingAsync/stopRecording read camera.isRecording
 *    unguarded at their heads (escaping setRecord's deferred tail),
 *    and the async stop's spawn throw skipped the caller and left the
 *    piece running against the toggle. The integrity-check thread
 *    spawn in pieceClosed likewise skipped the restart/replay tails
 *    below it. The watchdog arm sat inside startRecording's try, so
 *    an arm throw read as a start failure over a recording piece.
 * 4. CleanRecorder.failPiece claimed the failure, then spawned its
 *    stop thread unguarded: a spawn throw (thread limit, weak phone)
 *    consumed the claim and left the dead piece open forever; its
 *    onFailed invoke was the one unguarded failure report. The
 *    dropAudio check threw into the audio encoder thread. The
 *    no-encoder branch's teardown replaced the real encoder reason.
 * 5. CleanTapFilter.initGlFilter guarded the ScreenRender init (31A)
 *    but not the createProgram head before it; disableResources and
 *    release's glDeleteProgram threw into Pedro's release chain.
 * 6. armThermalTicker's post throw escaped setRecordOnly (skipping
 *    its restartRecording) and left the ticker claimed-but-dead; the
 *    ticker's re-arm throw did the same mid-session, silently ending
 *    the heat cap on both encoders.
 * Native code cannot compile in this repo's tests, so the native
 * invariants are pinned here like the earlier passes.
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
const view = read('modules/live-studio/android/src/main/java/expo/modules/livestudio/LiveStudioView.kt');
const clean = read('modules/live-studio/android/src/main/java/expo/modules/livestudio/CleanRecorder.kt');
const tap = read('modules/live-studio/android/src/main/java/expo/modules/livestudio/CleanTapFilter.kt');

describe('pass 32A recording/native', () => {
  it('pass 31A invariants still hold', () => {
    expect(view).toContain('try { onRecord(mapOf("state" to "started"');
    expect(view).toContain('try { camera.stopPreview() } catch (_: Exception) {}');
    expect(tap).toContain('screenRender = try {');
    expect(clean).toContain('try { teardown() } catch (_: Exception) {}');
  });

  it('every record emit is guarded, including before the recovery tail', () => {
    const emits = view.match(/onRecord\(/g) ?? [];
    // All but the multiline keeps-stopping emit are one-line try wraps.
    const wrapped = view.match(/try \{ onRecord\(/g) ?? [];
    expect(emits.length).toBe(wrapped.length + 1);
    const failed = view.slice(
      view.indexOf('cleanRecorder.onFailed = {'),
      view.indexOf('cleanRecorder.dropAudio ='),
    );
    expect(failed.indexOf('try {')).toBeLessThan(failed.indexOf('onRecord('));
    expect(failed.indexOf('onRecord(')).toBeLessThan(
      failed.indexOf('restartAfterRecordingFailure = true'),
    );
    expect(failed).toContain('} catch (_: Exception) {}');
  });

  it('the restart loop survives start, decision, spawn and post throws', () => {
    const restart = view.slice(
      view.indexOf('private fun postRestartRetry'),
      view.indexOf('private var replayAsk'),
    );
    // Count settled when the retry post itself fails.
    expect(restart).toContain('pendingRestartRetries.decrementAndGet()');
    // Start attempt guarded apart, stashing like a failed attempt.
    expect(restart.indexOf('try {\n          startRecording()')).toBeGreaterThan(-1);
    expect(restart).toContain('noteStartFailure(e.message ?: "")');
    // Head and decision isRecording reads guarded.
    expect(
      restart.match(/try \{ camera\.isRecording \} catch \(_: Exception\) \{ false \}/g),
    ).toHaveLength(2);
    // Spawn failure releases the claim and retries counted.
    const spawn = restart.slice(restart.indexOf('}.start() } catch'));
    expect(spawn).toContain('restartInFlight.set(false)');
    expect(spawn).toContain('postRestartRetry(if (triesLeft > 0) triesLeft - 1 else 0)');
  });

  it('stop heads, spawns and the watchdog arm cannot skip their tails', () => {
    const stopAsync = view.slice(
      view.indexOf('private fun stopRecordingAsync()'),
      view.indexOf('private fun stopRecording()'),
    );
    expect(stopAsync).toContain('if (!try { camera.isRecording } catch (_: Exception) { false }) return');
    expect(stopAsync.indexOf('try {')).toBeLessThan(stopAsync.indexOf('Thread {'));
    expect(stopAsync).toContain('stopRecording()');
    const closed = view.slice(
      view.indexOf('private fun pieceClosed(path: String, pieceStart: Long'),
      view.indexOf('private val restartInFlight'),
    );
    expect(closed).toContain('try { Thread {');
    expect(closed.indexOf('try { Thread {')).toBeLessThan(closed.indexOf('restartRecording(15)'));
    expect(view).toContain('try { main.postDelayed(watchdogTick, 8_000) } catch (_: Exception) {}');
    expect(view).toContain('try { main.postDelayed(watchdogTick, 5_000) } catch (_: Exception) {}');
  });

  it('failPiece cannot lose a claimed failure to a spawn or callback throw', () => {
    const fail = clean.slice(
      clean.indexOf('fun failPiece(reason: String'),
      clean.indexOf('fun failPieceIfEncoder'),
    );
    expect(fail.indexOf('claimFailure(generation)')).toBeLessThan(fail.indexOf('Thread(report).start()'));
    expect(fail).toContain('try { onFailed?.invoke(reason, durationMs) } catch (_: Exception) {}');
    expect(fail).toContain('main.post(report)');
    // The drop-audio check drops the frame on a throw, never the thread.
    expect(clean).toContain('if (try { dropAudio?.invoke() == true } catch (_: Exception) { true }) {');
    // No-encoder teardown guarded, real reason preserved after it.
    const noEncAt = clean.indexOf('if (encoder == null)');
    const noEnc = clean.slice(noEncAt, clean.indexOf('pieceStartWallUs', noEncAt));
    expect(noEnc.indexOf('try { teardown() }')).toBeLessThan(noEnc.indexOf('deleteUnreportedFile(path)'));
    expect(noEnc.indexOf('deleteUnreportedFile(path)')).toBeLessThan(noEnc.indexOf('startFailure ='));
  });

  it('the tap program init and release chain cannot throw into Pedro', () => {
    const init = tap.slice(
      tap.indexOf('override fun initGlFilter'),
      tap.indexOf('override fun drawFilter()'),
    );
    expect(init.indexOf('try {')).toBeLessThan(init.indexOf('GlUtil.createProgram'));
    expect(init).toContain('program = -1');
    expect(init.indexOf('program = -1')).toBeLessThan(init.indexOf('screenRender = try {'));
    expect(tap).toContain('try { GlUtil.disableResources(aTextureHandle, aPositionHandle) } catch (_: Exception) {}');
    expect(tap).toContain('try { GLES20.glDeleteProgram(program) } catch (_: Exception) {}');
  });

  it('the thermal ticker arm and re-arm clear instead of wedging claimed', () => {
    const arm = view.slice(
      view.indexOf('private fun armThermalTicker()'),
      view.indexOf('private fun streamBitrateFor'),
    );
    expect(arm.match(/thermalTicker = null/g)).toHaveLength(3); // released-clear + re-arm + arm
    expect(arm.indexOf('try {')).toBeLessThan(arm.indexOf('main.postDelayed(r, 5000)'));
    // setRecordOnly's restart tail still follows the arm.
    const recordOnly = view.slice(
      view.indexOf('fun setRecordOnly(on: Boolean)'),
      view.indexOf('private val cleanRecorder'),
    );
    expect(recordOnly.indexOf('armThermalTicker()')).toBeLessThan(
      recordOnly.indexOf('restartRecording(25)'),
    );
  });
});
