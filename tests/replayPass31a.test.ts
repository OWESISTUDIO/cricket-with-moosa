/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Pass 31A (recording/native): neighbours of the pass 30 fixes —
 * throwing steps that still skipped their tails, and watch-arming
 * surfaces.
 *
 * 1. Pass 30A made applyExposure best-effort, but slideExposureTo read
 *    the same settling-camera exposure limits BEFORE calling it, so a
 *    throw still escaped into the touch handler mid-drag. It guards
 *    itself now; applyRememberedZoom's preview check likewise moved
 *    inside its guard (it escaped applyCameraControls into every
 *    lens/preview tail and the zoomLevels prop).
 * 2. emitLens sat before the watch arm / recording restart in
 *    startPreview, the lens-watch fallback and the settle, and
 *    mid-try in setFacing before flipped=true: a dispatcher throw
 *    skipped those tails or reverted a flip that had happened.
 *    Best-effort in itself now. repaint likewise: before the
 *    surface-size-change recording restart, before prepare() reports
 *    its result, and before tickOverlay re-arms itself.
 * 3. armLensFrameWatch sat before the recording restart in setLens,
 *    before startRecording in startPreview, and in
 *    switchLensInternal's finally before the pinch's zoom apply: a
 *    throw there skipped those tails or reported a working
 *    preview/lens as failed. Best-effort in itself now, generation
 *    bump outside so a failed arm still supersedes stale watches.
 * 4. restartPreview's stopPreview was the one unguarded stop
 *    (surfaceDestroyed/release guard theirs): a throw skipped
 *    prepared=false and the startPreview tail with the deferred flag
 *    already cleared, leaving the preview dead with no retry.
 * 5. A facing flip opened a fresh lens but, unlike the Lens tap,
 *    never restarted a recording that had died on the old camera.
 * 6. The "started" onRecord sat before the recording watchdog arm,
 *    and pieceClosed's missing/stopped onRecords before its
 *    restart/replay tails: a dispatcher throw skipped the watchdog
 *    (and read as a start failure over a recording piece) or the
 *    recovery restart.
 * 7. CleanRecorder.writeSample guarded the started-muxer write but
 *    not the pending-queue copy: a malformed buffer threw into the
 *    encoder/audio thread instead of counting toward failing the
 *    piece. Its start() catch let a teardown throw skip the file
 *    delete and the startFailure stash; pieceClosed/stopPiece let
 *    callback throws skip the span return and failure report (the
 *    STOPPED status beside them was already guarded).
 * 8. CleanTapFilter.initGlFilter let a ScreenRender init throw escape
 *    into Pedro's GL thread; null instead, so missed frames fail the
 *    piece honestly while the pass-through keeps the stream flowing.
 * Native code cannot compile in this repo's tests, so the native
 * invariants are pinned here like the earlier passes.
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
const view = read('modules/live-studio/android/src/main/java/expo/modules/livestudio/LiveStudioView.kt');
const clean = read('modules/live-studio/android/src/main/java/expo/modules/livestudio/CleanRecorder.kt');
const tap = read('modules/live-studio/android/src/main/java/expo/modules/livestudio/CleanTapFilter.kt');

describe('pass 31A recording/native', () => {
  it('pass 30A invariants still hold', () => {
    // 8 including the clean input watchdog: surfaceDestroyed's off-screen attach is guarded apart from the move.
    expect(view.match(/try \{ attachOverlay\(\) \} catch \(_: Exception\) \{\}/g)).toHaveLength(8);
    expect(tap).toContain('try { encodeClean() } catch (_: Exception) {}');
    expect(tap).toContain('ScreenRender().also { it.initGl(context) }');
    const exposure = view.slice(
      view.indexOf('private fun applyExposure()'),
      view.indexOf('private fun applyCameraControls()'),
    );
    expect(exposure.indexOf('try {')).toBeLessThan(exposure.indexOf('camera.minExposure'));
  });

  it('the exposure slide and remembered zoom cannot throw into their callers', () => {
    const slide = view.slice(
      view.indexOf('private fun slideExposureTo'),
      view.indexOf('private fun endSlide()'),
    );
    expect(slide.indexOf('try {')).toBeLessThan(slide.indexOf('camera.minExposure'));
    expect(slide).toContain('} catch (_: Exception) {');

    const zoom = view.slice(
      view.indexOf('private fun applyRememberedZoom()'),
      view.indexOf('private fun switchLensInternal'),
    );
    expect(zoom.indexOf('try {')).toBeLessThan(zoom.indexOf('if (!camera.isOnPreview) return'));
  });

  it('emitLens and repaint cannot skip the tails behind them', () => {
    const emitLens = view.slice(
      view.indexOf('private fun emitLens()'),
      view.indexOf('fun setLens(value: String)'),
    );
    expect(emitLens.indexOf('try {')).toBeLessThan(emitLens.indexOf('onLens('));
    expect(emitLens).toContain('} catch (_: Exception) {');

    const repaint = view.slice(
      view.indexOf('private fun repaint()'),
      view.indexOf('private fun prepare(): Boolean'),
    );
    expect(repaint.indexOf('try {')).toBeLessThan(repaint.indexOf('back.paint('));
    expect(repaint.indexOf('front = 1 - front')).toBeLessThan(
      repaint.indexOf('} catch (_: Exception) {'),
    );
    // The tails repaint used to be able to skip still exist.
    const changed = view.slice(
      view.indexOf('override fun surfaceChanged'),
      view.indexOf('override fun surfaceDestroyed'),
    );
    expect(changed.indexOf('repaint()')).toBeLessThan(changed.indexOf('restartRecording(25)'));
  });

  it('the lens watch arm cannot skip its tails, and still supersedes', () => {
    const watch = view.slice(
      view.indexOf('private fun armLensFrameWatch()'),
      view.indexOf('private fun mainCameraId()'),
    );
    // Generation bump outside the guard: a failed arm still supersedes.
    expect(watch.indexOf('val generation = ++lensWatchGeneration')).toBeLessThan(
      watch.indexOf('try {'),
    );
    expect(watch.indexOf('try {')).toBeLessThan(watch.indexOf('main.postDelayed({'));
    expect(watch).toContain('} catch (_: Exception) {');
  });

  it('restartPreview guards its stop and still restarts', () => {
    const restart = view.slice(
      view.indexOf('private fun restartPreview()'),
      view.indexOf('private var lens = "main"'),
    );
    expect(restart).toContain('try { camera.stopPreview() } catch (_: Exception) {}');
    expect(restart.indexOf('camera.stopPreview()')).toBeLessThan(
      restart.indexOf('prepared = false'),
    );
    expect(restart.indexOf('prepared = false')).toBeLessThan(restart.indexOf('surfaceReady) startPreview()'));
  });

  it('a facing flip restarts a dead recording like the Lens tap', () => {
    const facing = view.slice(
      view.indexOf('fun setFacing(value: String)'),
      view.indexOf('fun setOverlay(json: String?)'),
    );
    expect(facing.indexOf('armLensFrameWatch()')).toBeLessThan(
      facing.indexOf('restartRecording(25)'),
    );
    expect(facing.indexOf('restartRecording(25)')).toBeLessThan(
      facing.indexOf('} catch (e: Exception) {'),
    );
  });

  it('record emits cannot skip the watchdog arm or the recovery tails', () => {
    expect(view).toContain(
      'try { onRecord(mapOf("state" to "started"',
    );
    expect(view.indexOf('onRecord(mapOf("state" to "started"')).toBeLessThan(
      view.indexOf('main.postDelayed(watchdogTick, 8_000)'),
    );
    const closed = view.slice(
      view.indexOf('private fun pieceClosed(path: String, pieceStart: Long'),
      view.indexOf('private val restartInFlight'),
    );
    expect(closed).toContain('try { onRecord(mapOf("state" to "missing"');
    expect(closed).toContain('try { onRecord(mapOf("state" to "stopped"');
    expect(closed.indexOf('onRecord(mapOf("state" to "stopped"')).toBeLessThan(
      closed.indexOf('restartRecording(15)'),
    );
  });

  it('the pending-sample copy is guarded like the started write', () => {
    const write = clean.slice(
      clean.indexOf('private fun writeSample'),
      clean.indexOf('private fun startMuxerLocked()'),
    );
    const pending = write.slice(
      write.indexOf('if (!muxerStarted)'),
      write.indexOf('} else {'),
    );
    expect(pending.indexOf('try {')).toBeLessThan(pending.indexOf('dup.get(copy)'));
    expect(pending).toContain('++consecutiveVideoWriteFailures >= 30');
  });

  it('clean recorder failure tails survive callback and teardown throws', () => {
    const start = clean.slice(
      clean.indexOf('fun start(path: String'),
      clean.indexOf('private fun deleteUnreportedFile'),
    );
    expect(start).toContain('try { teardown() } catch (_: Exception) {}');
    expect(start.indexOf('teardown()')).toBeLessThan(start.indexOf('deleteUnreportedFile(path)'));
    expect(start.indexOf('deleteUnreportedFile(path)')).toBeLessThan(
      start.indexOf('startFailure ='),
    );
    expect(clean).toContain(
      'try { onPieceClosed?.invoke(path, start, end, failedGeneration.get() == pieceGeneration) } catch (_: Exception) {}',
    );
    expect(clean).toContain('try { onFailed?.invoke(message, durationMs.coerceAtLeast(0L)) } catch (_: Exception) {}');
  });

  it('the tap screen render init cannot take the GL chain down', () => {
    const init = tap.slice(
      tap.indexOf('override fun initGlFilter'),
      tap.indexOf('override fun drawFilter()'),
    );
    expect(init).toContain('screenRender = try {');
    expect(init.indexOf('screenRender = try {')).toBeLessThan(
      init.indexOf('ScreenRender().also { it.initGl(context) }'),
    );
    expect(init).toContain('} catch (_: Exception) {');
  });
});
