/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Pass 30A (recording/native): neighbours of the pass 29 fixes.
 *
 * 1. The recording watchdog's dead-main rescue switched to the
 *    ultra-wide but never restored the remembered effective zoom
 *    (the lens-watch fallback does): the rescue lens sat at its own
 *    1x (~0.6x framing) while the app showed the operator's zoom.
 * 2. Pass 29A guarded applyExposure only inside applyCameraControls;
 *    the exposure slide and the prop setter call it directly, so a
 *    settling camera's throw escaped into the touch handler. It is
 *    best-effort in itself now.
 * 3. Pass 29A armed switchLensInternal's watch in a finally, but the
 *    attachOverlay throw still propagated and skipped the pinch's
 *    zoom apply / remembered-zoom restore; and the same attach throw
 *    at the other lens/recording tails (last-resort settle, lens-watch
 *    fallback, Lens tap, preview open) skipped their emits, watch
 *    arms and recording restarts — preview open even reported
 *    "Camera did not open" over a working preview. Every such tail
 *    guards the attach and runs. (surfaceDestroyed keeps its bare
 *    attach: there a throw deliberately falls through to stopping
 *    cleanly.)
 * 4. Returning from the background while streaming reopened the
 *    picture on a fresh GL surface with no lens watch armed: a lens
 *    drawing white after the return recorded white for the rest of
 *    the piece, frames flowing so the recording watchdog read health.
 * 5. CleanTapFilter.drawFilter called encodeClean unguarded: its
 *    missed-frame failure report (and the grades-empty path before
 *    encodeClean's own try) could throw past the framebuffer restore
 *    and the pass-through draw, leaving the stream chain drawing
 *    into the wrong target that frame.
 * Native code cannot compile in this repo's tests, so the native
 * invariants are pinned here like the earlier passes.
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
const view = read('modules/live-studio/android/src/main/java/expo/modules/livestudio/LiveStudioView.kt');
const tap = read('modules/live-studio/android/src/main/java/expo/modules/livestudio/CleanTapFilter.kt');

describe('pass 30A recording/native', () => {
  it('pass 29A invariants still hold', () => {
    const controls = view.slice(
      view.indexOf('private fun applyCameraControls()'),
      view.indexOf('private fun rememberedZoom()'),
    );
    expect(controls).toContain('try { applyExposure() } catch (_: Exception) {}');
    const sw = view.slice(
      view.indexOf('private fun switchLensInternal'),
      view.indexOf('fun setZoomLevels'),
    );
    expect(sw.indexOf('attachOverlay()')).toBeLessThan(sw.indexOf('} finally {'));
    expect(sw.indexOf('} finally {')).toBeLessThan(sw.indexOf('armLensFrameWatch()'));
    expect(view).toContain('private fun unpinPhysicalIfMain()');
    expect(tap).toContain('ScreenRender().also { it.initGl(context) }');
  });

  it('the watchdog lens rescue restores the remembered zoom', () => {
    const watchdog = view.slice(
      view.indexOf('val watchdogPath = path'),
      view.indexOf('private fun stopRecordingAsync()'),
    );
    const rescue = watchdog.slice(
      watchdog.indexOf('frames == 0L'),
      watchdog.indexOf('cleanRecorder.failPiece("recording encoder produced no video frames"'),
    );
    expect(rescue.indexOf('switchLensInternal("ultrawide")')).toBeLessThan(
      rescue.indexOf('applyCameraControls()'),
    );
  });

  it('applyExposure cannot throw into its direct callers', () => {
    const exposure = view.slice(
      view.indexOf('private fun applyExposure()'),
      view.indexOf('private fun applyCameraControls()'),
    );
    expect(exposure.indexOf('try {')).toBeLessThan(exposure.indexOf('camera.minExposure'));
    expect(exposure).toContain('} catch (_: Exception) {');
    // The direct callers the guard protects still exist.
    expect(view).toContain('fun setExposureCompensation(value: Int)');
    const slide = view.slice(
      view.indexOf('private fun slideExposureTo'),
      view.indexOf('private fun reportZoom()'),
    );
    expect(slide).toContain('applyExposure()');
  });

  it('every lens/recording tail guards its attach and still runs', () => {
    // Eight guarded attaches including missing camera input recovery: switch, last resort, lens-watch fallback,
    // Lens tap, preview open, background return, off-screen move (50A).
    expect(view.match(/try \{ attachOverlay\(\) \} catch \(_: Exception\) \{\}/g)).toHaveLength(8);

    const resort = view.slice(
      view.indexOf('private fun openMainAtUltraZoom()'),
      view.indexOf('private fun armLensFrameWatch()'),
    );
    expect(resort.indexOf('try { attachOverlay() }')).toBeLessThan(resort.indexOf('emitLens()'));
    expect(resort.indexOf('emitLens()')).toBeLessThan(resort.indexOf('restartRecording(25)'));

    const watch = view.slice(
      view.indexOf('private fun armLensFrameWatch()'),
      view.indexOf('private fun mainCameraId()'),
    );
    expect(watch.indexOf('try { attachOverlay() }')).toBeLessThan(watch.indexOf('restartRecording(25)'));
    expect(watch.indexOf('restartRecording(25)')).toBeLessThan(watch.lastIndexOf('armLensFrameWatch()'));

    const setLens = view.slice(
      view.indexOf('fun setLens(value: String)'),
      view.indexOf('fun setFacing(value: String)'),
    );
    expect(setLens.indexOf('try { attachOverlay() }')).toBeLessThan(setLens.indexOf('armLensFrameWatch()'));
    expect(setLens.indexOf('armLensFrameWatch()')).toBeLessThan(setLens.indexOf('restartRecording(25)'));

    const start = view.slice(
      view.indexOf('private fun startPreview()'),
      view.indexOf('private fun attachOverlay()'),
    );
    expect(start.indexOf('try { attachOverlay() }')).toBeLessThan(start.indexOf('armLensFrameWatch()'));
    expect(start.indexOf('armLensFrameWatch()')).toBeLessThan(start.indexOf('restartRecording(15)')); // issue 29: piece starts off main via the loop
  });

  it('the background return arms the lens watch over the reopened picture', () => {
    const changed = view.slice(
      view.indexOf('override fun surfaceChanged'),
      view.indexOf('override fun surfaceDestroyed'),
    );
    expect(changed.match(/armLensFrameWatch\(\)/g)).toHaveLength(1);
    expect(changed.indexOf('surfaceWasDestroyed = false')).toBeLessThan(
      changed.indexOf('armLensFrameWatch()'),
    );
    expect(changed.indexOf('camera.replaceView(glView)')).toBeLessThan(
      changed.indexOf('armLensFrameWatch()'),
    );
  });

  it('the tap draw cannot skip its framebuffer restore or pass-through', () => {
    const draw = tap.slice(
      tap.indexOf('override fun drawFilter()'),
      tap.indexOf('override fun disableResources()'),
    );
    expect(draw).toContain('try { encodeClean() } catch (_: Exception) {}');
    expect(draw.indexOf('encodeClean()')).toBeLessThan(
      draw.indexOf('GLES20.glBindFramebuffer(GLES20.GL_FRAMEBUFFER, binding[0])'),
    );
    expect(draw.indexOf('glBindFramebuffer')).toBeLessThan(draw.indexOf('glUseProgram(program)'));
  });
});
