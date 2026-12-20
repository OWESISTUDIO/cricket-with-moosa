/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Pass 28A (recording/native): neighbours of the pass 27 fixes.
 *
 * 1. Pass 27B bounded the decode loop and pass 26 the drain after it,
 *    but offer() between them waited on a full queue forever: the live
 *    ending under a long ad left nobody draining, isActive stayed true,
 *    the clean recorder dropped all its audio, and the stale queued
 *    sound drained into the next live. The wait is now bounded by
 *    drain progress, like the bounds either side of it.
 * 2. prepare() set thermalLevel stepped-down but prepared the stream
 *    encoder at the full bitrate, so the ticker saw no level change
 *    and never applied the cap: a hot phone kept a 4.5 Mbps stream
 *    encoder under a 3.2 Mbps cap. The level settles before the
 *    ladder and prepareVideo caps by it.
 * 3. Pass 27A made setFacing revert on a throw; setLens already did.
 *    Both reverted even when the switch itself had succeeded and a
 *    later step threw — claiming the old lens/facing while the new
 *    camera was open (the next flip went the wrong way), with the
 *    frame watch skipped. And a failed setLens never restored the
 *    backZoom/lensAutoFellBack it had already changed. Revert is now
 *    only for a switch that never happened, state included; a
 *    switched camera arms the watch from the catch.
 * 4. Lens frame watches had no generation: a watch armed before a
 *    flip/pinch away and back to the same lens+index fired on its old
 *    clock, moments after the camera reopened, and advanced past a
 *    working candidate. Only the latest arm may judge.
 * 5. A physical ultra-wide candidate opens the main preview, then
 *    pins; when every pin threw, startPreview started that already
 *    running preview again and reported "camera could not start"
 *    over it, so recording never began.
 * Native code cannot compile in this repo's tests, so the native
 * invariants are pinned here like the earlier passes.
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
const view = read('modules/live-studio/android/src/main/java/expo/modules/livestudio/LiveStudioView.kt');
const feed = read('modules/live-studio/android/src/main/java/expo/modules/livestudio/FileAudioFeed.kt');

describe('pass 28A recording/native', () => {
  it('pass 27A/27B invariants still hold', () => {
    expect(feed).toContain('System.currentTimeMillis() - lastDecodeProgressAt > 10_000L');
    expect(feed).toContain('else if (now - lastProgressAt > 3_000L)');
    expect(view).toContain('private fun armAdWatchdog');
    expect(view).toContain('facing = previousFacing');
    expect(view).toContain('lens = previousLens');
  });

  it('offer() is bounded by drain progress, and abandoning stops the decode', () => {
    const offer = feed.slice(
      feed.indexOf('private fun offer('),
      feed.indexOf('private fun decodeLoop('),
    );
    expect(offer).toContain('private fun offer(bytes: ByteArray): Boolean');
    expect(offer).toContain('if (queuedBytes < lastQueuedBytes)');
    expect(offer).toContain('now - lastOfferProgressAt > 10_000L');
    expect(offer.indexOf('now - lastOfferProgressAt > 10_000L')).toBeLessThan(
      offer.indexOf('queue.addLast(bytes)'),
    );
    const loop = feed.slice(
      feed.indexOf('var lastDecodeProgressAt'),
      feed.indexOf('val tail = if (decodeStalled)'),
    );
    expect(loop).toContain('if (offer(pcm)) offeredBytes += pcm.size else offerAbandoned = true');
    expect(loop).toContain('if (offerAbandoned) {');
    expect(loop.indexOf('offerAbandoned = true')).toBeLessThan(
      loop.indexOf('decodeStalled = true'),
    );
    // The converter tail counts only when it actually queued.
    expect(feed).toContain('if (tail.isNotEmpty() && offer(tail))');
  });

  it('prepare settles the thermal level before the ladder and caps by it', () => {
    const prep = view.slice(
      view.indexOf('private fun prepareInternal()'),
      view.indexOf('private fun startPreview()'),
    );
    expect(prep.indexOf('thermalLevel = when {')).toBeLessThan(
      prep.indexOf('for (rung in rungs)'),
    );
    // Settled once, before the ladder — not again after it.
    expect(prep.match(/thermalLevel = when \{/g)).toHaveLength(1);
    expect(prep).toContain(
      'camera.prepareVideo(width, height, rate, minOf(streamBitrateFor(width), thermalBitrateCap()), rotation)',
    );
    expect(prep).toContain(
      'currentStreamBitrate = minOf(streamBitrateFor(chosen.first), thermalBitrateCap(), congestionCap)',
    );
  });

  it('setLens reverts only a switch that never happened, framing state included', () => {
    const setLens = view.slice(
      view.indexOf('fun setLens(value: String)'),
      view.indexOf('fun setFacing(value: String)'),
    );
    expect(setLens).toContain('val previousBackZoom = backZoom');
    expect(setLens).toContain('val previousAutoFellBack = lensAutoFellBack');
    expect(setLens.indexOf('switched = true')).toBeLessThan(
      setLens.indexOf('applyCameraControls()'),
    );
    const revert = setLens.slice(setLens.indexOf('if (!switched) {'));
    expect(revert).toContain('lens = previousLens');
    expect(revert).toContain('backZoom = previousBackZoom');
    expect(revert).toContain('lensAutoFellBack = previousAutoFellBack');
    // A switched lens whose later step threw still gets its frame watch.
    expect(revert).toContain('try { armLensFrameWatch() } catch (_: Exception) {}');
  });

  it('setFacing reverts only a flip that never happened', () => {
    const facing = view.slice(
      view.indexOf('fun setFacing(value: String)'),
      view.indexOf('fun setOverlay(json: String?)'),
    );
    expect(facing.indexOf('flipped = true')).toBeLessThan(
      facing.indexOf('applyCameraControls()'),
    );
    const revert = facing.slice(facing.indexOf('if (!flipped) {'));
    expect(revert).toContain('facing = previousFacing');
    expect(revert).toContain('try { armLensFrameWatch() } catch (_: Exception) {}');
    // The frame watch pass 27A added on the success path is still there.
    expect(facing.match(/armLensFrameWatch\(\)/g)?.length).toBeGreaterThanOrEqual(2);
  });

  it('only the latest lens frame watch may judge the open lens', () => {
    const watch = view.slice(
      view.indexOf('private fun armLensFrameWatch()'),
      view.indexOf('private fun mainCameraId()'),
    );
    expect(view).toContain('private var lensWatchGeneration = 0');
    // The bump comes before the early returns, so an arm that decides
    // no watch is needed still supersedes the watches before it.
    expect(watch.indexOf('val generation = ++lensWatchGeneration')).toBeLessThan(
      watch.indexOf('if (facing != CameraHelper.Facing.BACK) return'),
    );
    expect(watch).toContain('if (generation != lensWatchGeneration) return@postDelayed');
    expect(watch.indexOf('generation != lensWatchGeneration')).toBeLessThan(
      watch.indexOf('val drawn ='),
    );
  });

  it('startPreview does not restart a main preview a failed pin left running', () => {
    const start = view.slice(
      view.indexOf('private fun startPreview()'),
      view.indexOf('private fun attachOverlay()'),
    );
    const fallback = start.slice(start.indexOf('if (!openUltrawideCandidate())'));
    expect(fallback.indexOf('if (!camera.isOnPreview)')).toBeLessThan(
      fallback.indexOf('camera.startPreview(facing'),
    );
  });
});
