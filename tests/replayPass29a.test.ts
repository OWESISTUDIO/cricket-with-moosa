/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Pass 29A (recording/native): neighbours of the pass 28 fixes.
 *
 * 1. Pass 28B stopped EMPTY output buffers counting as decode
 *    progress, but three sibling shapes still reset the stall bound
 *    with no sound produced: 0-size input samples (advance() saying
 *    yes forever), output buffers converting to no PCM, and
 *    INFO_OUTPUT_FORMAT_CHANGED alternating on a wedged codec. Only
 *    real samples in, PCM out, or an EOS counts now.
 * 2. The lens watch's last resort opened the main lens at sub-1x but
 *    left lens claiming "ultrawide": effective zoom skewed by
 *    ultraRatio, the persisted choice named a lens not open, and the
 *    recording watchdog's fallback was disarmed. It claims main and
 *    marks the settle, the remembered sub-1x zoom no longer reopens
 *    the exhausted candidates, and candidates exhausting by THROWING
 *    (not drawing white) reach the same last resort instead of
 *    leaving the white candidate unwatched.
 * 3. switchLensInternal's post-switch steps had no guard: attachOverlay
 *    throwing after a successful pinch-crossing switch skipped the
 *    frame watch (the caller swallows the throw), so a white lens was
 *    never advanced past. The watch arms in a finally, like
 *    setLens/setFacing arm from their catch.
 * 4. applyExposure was the one throwing step in applyCameraControls:
 *    startPreview reported "Camera did not open" over a working
 *    preview and never attached/armed/recorded; lens switches skipped
 *    their watch/restart the same way. Controls are best-effort.
 * 5. A physical ultra-wide pin survives switchCamera/stopPreview, but
 *    flipping back to a claimed main lens and reopening the preview
 *    on main never unpinned it: "Main" showed the ultra-wide under a
 *    main claim. Both reopen paths unpin.
 * 6. playStreamClip only re-applied the mic choice when its feed
 *    started; a feed that would not start had already retired
 *    whatever held the mic path open, leaking a mic-off scorer's mic
 *    into the stream (the ad/replay starts already re-applied).
 * 7. CleanTapFilter kept its ScreenRender across GL contexts: the
 *    window surface/config keyed on the context, the render did not,
 *    so after a background return every encoder draw failed and each
 *    successor piece inherited the dead render. It is rebuilt per
 *    init, like the filter's own program.
 * Native code cannot compile in this repo's tests, so the native
 * invariants are pinned here like the earlier passes.
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
const view = read('modules/live-studio/android/src/main/java/expo/modules/livestudio/LiveStudioView.kt');
const feed = read('modules/live-studio/android/src/main/java/expo/modules/livestudio/FileAudioFeed.kt');
const tap = read('modules/live-studio/android/src/main/java/expo/modules/livestudio/CleanTapFilter.kt');

describe('pass 29A recording/native', () => {
  it('pass 28A invariants still hold', () => {
    expect(feed).toContain('now - lastOfferProgressAt > 10_000L');
    expect(view).toContain('val generation = ++lensWatchGeneration');
    expect(view).toContain('if (!camera.isOnPreview)');
    expect(view).toContain('try { armLensFrameWatch() } catch (_: Exception) {}');
  });

  it('only real samples, PCM out, or an EOS count as decode progress', () => {
    const loop = feed.slice(
      feed.indexOf('var lastDecodeProgressAt'),
      feed.indexOf('val tail = if (decodeStalled)'),
    );
    // Input: EOS counts, a real sample counts, a 0-size sample does not.
    expect(loop).toContain('if (sampleSize > 0) progressed = true');
    // Output: PCM that reached the queue counts, a buffer converting
    // to nothing does not.
    expect(loop).toContain('if (producedPcm || outputEos) progressed = true');
    expect(loop).not.toContain('if (info.size > 0 || outputEos) progressed = true');
    // Format changes alone never reset the bound.
    const format = loop.slice(
      loop.indexOf('outIndex == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED'),
      loop.indexOf('// INFO_TRY_AGAIN_LATER'),
    );
    expect(format).toContain('converter.setFormat(decoder.outputFormat)');
    expect(format).not.toContain('progressed = true');
    expect(loop.match(/progressed = true/g)).toHaveLength(3);
  });

  it('the lens-watch last resort claims the main lens it opened', () => {
    const resort = view.slice(
      view.indexOf('private fun openMainAtUltraZoom()'),
      view.indexOf('private fun armLensFrameWatch()'),
    );
    expect(resort.indexOf('openMainLens()')).toBeLessThan(resort.indexOf('lens = "main"'));
    expect(resort).toContain('lensAutoFellBack = true');
    expect(resort).toContain('emitLens()');
    // Both exhaust shapes reach it: white-drawn and switch-thrown.
    const watch = view.slice(
      view.indexOf('private fun armLensFrameWatch()'),
      view.indexOf('private fun mainCameraId()'),
    );
    expect(watch.match(/openMainAtUltraZoom\(\)/g)).toHaveLength(2);
    // The remembered sub-1x zoom must not reopen the exhausted walk.
    const zoom = view.slice(
      view.indexOf('private fun applyRememberedZoom()'),
      view.indexOf('private fun switchLensInternal'),
    );
    expect(zoom).toContain('!lensAutoFellBack && ultrawideCameraId() != null');
  });

  it('switchLensInternal arms the frame watch even if re-chaining throws', () => {
    const sw = view.slice(
      view.indexOf('private fun switchLensInternal'),
      view.indexOf('fun setZoomLevels'),
    );
    expect(sw.indexOf('attachOverlay()')).toBeLessThan(sw.indexOf('} finally {'));
    expect(sw.indexOf('} finally {')).toBeLessThan(sw.indexOf('armLensFrameWatch()'));
  });

  it('applyCameraControls cannot throw into its callers', () => {
    const controls = view.slice(
      view.indexOf('private fun applyCameraControls()'),
      view.indexOf('private fun rememberedZoom()'),
    );
    expect(controls).toContain('try { applyExposure() } catch (_: Exception) {}');
    expect(controls).not.toContain('\n    applyExposure()\n');
  });

  it('reopening the back camera on a claimed main lens unpins the ultra-wide', () => {
    const unpin = view.slice(
      view.indexOf('private fun unpinPhysicalIfMain()'),
      view.indexOf('private fun openMainAtUltraZoom()'),
    );
    expect(unpin).toContain('lens != "main" || !physicalPinned) return');
    expect(unpin.indexOf('camera.openPhysicalCamera(null)')).toBeLessThan(
      unpin.indexOf('physicalPinned = false'),
    );
    const facing = view.slice(
      view.indexOf('fun setFacing(value: String)'),
      view.indexOf('fun setOverlay(json: String?)'),
    );
    expect(facing.indexOf('flipped = true')).toBeLessThan(facing.indexOf('unpinPhysicalIfMain()'));
    const start = view.slice(
      view.indexOf('private fun startPreview()'),
      view.indexOf('private fun attachOverlay()'),
    );
    expect(start).toContain('unpinPhysicalIfMain()');
    expect(start.indexOf('unpinPhysicalIfMain()')).toBeLessThan(
      start.indexOf('applyCameraControls()'),
    );
  });

  it('a one-shot clip that would not start still hands the mic back', () => {
    const clip = view.slice(
      view.indexOf('private fun playStreamClip'),
      view.indexOf('private fun resolveTeamLogos()'),
    );
    expect(clip).not.toContain('if (started) applyMic()');
    expect(clip.indexOf('val started = try {')).toBeLessThan(clip.lastIndexOf('applyMic()'));
  });

  it('the tap filter rebuilds its encoder render per GL init', () => {
    const init = tap.slice(
      tap.indexOf('override fun initGlFilter'),
      tap.indexOf('override fun drawFilter()'),
    );
    expect(init).toContain('ScreenRender().also { it.initGl(context) }');
    expect(init).not.toContain('if (screenRender == null)');
  });
});
