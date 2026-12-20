/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Frozen source picture (FAISAL, 2026-12-18): the YouTube duration
 * kept advancing over one standing frame, Studio said "No input",
 * and the phone believed it was live. A camera that stops
 * delivering frames does not stop the GL chain or the encoder —
 * the last texture is drawn and encoded at full rate, sent-frame
 * counters rise, and a counter-based watchdog reads health. The
 * native half cannot run in Vitest, so the contract is pinned by
 * source, like streamStability.test.ts:
 *  1. The grade filter hashes its sampled pixels; byte-identical
 *     detailed samples are the freeze evidence, a uniform picture
 *     (covered lens) is never judged.
 *  2. The stream watchdog judges that evidence and recovers in
 *     place (reopen the same camera, rebuild the GL surface,
 *     alternating) without touching encoders/RTMP, so timestamps
 *     continue into the same broadcast.
 *  3. Mirror/replay/ad/angle-2 own the frame while they run; the
 *     camera picture is only judged while it is on air.
 *  4. 'recovering' moves only the operator message in JS — the
 *     destinations never disconnected.
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
const view = read('modules/live-studio/android/src/main/java/expo/modules/livestudio/LiveStudioView.kt');
const grade = read('modules/live-studio/android/src/main/java/expo/modules/livestudio/GradeFilterRender.kt');
const studio = read('src/camera/CameraStudio.tsx');
const index = read('modules/live-studio/index.ts');

describe('frozen picture evidence is the sampled pixels', () => {
  it('grade filter hashes all five patches and tracks when it last changed', () => {
    expect(grade).toContain('@Volatile var pictureHash = 0L');
    expect(grade).toContain('@Volatile var pictureChangedAt = 0L');
    expect(grade).toContain('if (hash != pictureHash)');
    expect(grade).toContain('pictureChangedAt = now');
    // A uniform patch repeats byte-for-byte on a healthy camera
    // (covered lens, clipped sky): it cannot evidence a freeze.
    expect(grade).toContain('if (std > 4.0) detailed = true');
    expect(grade).toContain('pictureDetailed = detailed');
  });

  it('a re-init drops the old surface hash before judging the new one', () => {
    const init = grade.slice(grade.indexOf('override fun initGlFilter'), grade.indexOf('framesDrawn'));
    expect(init).toContain('pictureHash = 0L');
    expect(init).toContain('pictureChangedAt = 0L');
  });
});

describe('watchdog recovers the source in place', () => {
  const check = view.slice(view.indexOf('private fun checkSourcePicture'), view.indexOf('private fun recoverFrozenSource'));

  it('judges identical detailed samples and a stalled GL chain, not counters', () => {
    expect(view).toContain('try { checkSourcePicture(now) } catch (_: Throwable) {}');
    expect(check).toContain('filter.pictureDetailed');
    expect(check).toContain('now - filter.pictureChangedAt > 8_000');
    expect(check).toContain('now - lastDrawnProgressAt > 8_000');
    // A replaced grade filter restarts its counters/hash: baselines too.
    expect(check).toContain('if (filter !== frozenWatchFilter)');
  });

  it('only judges the camera picture while it is what is on air', () => {
    expect(check).toContain('if (!connected.any { it }) return');
    expect(check).toContain('if (mirrorFilter != null || replayPlayer != null || adVideoFilter != null) return');
    expect(check).toContain('if (feedAngle == 2 && feedConnected) return');
  });

  it('reopens the same camera, then rebuilds the GL surface, alternating', () => {
    expect(view).toContain('if (stage % 2 == 1) reopenCameraInPlace() else rebuildGlSurface()');
    const reopen = view.slice(view.indexOf('private fun reopenCameraInPlace'), view.indexOf('private fun rebuildGlSurface'));
    // switchCamera(id) reOpenCamera()s even the current id; the
    // no-arg form flips front/back and must never be the recovery.
    expect(reopen).toContain('camera.switchCamera(device)');
    expect(reopen).toContain('camera.switchCamera(id)');
    expect(reopen).not.toContain('camera.switchCamera()');
    expect(view).toContain('if (surfaceReady) camera.replaceView(glView) else camera.replaceView(context)');
    // Encoders/RTMP untouched: no stream stop/start in the recovery.
    const recover = view.slice(view.indexOf('private fun recoverFrozenSource'), view.indexOf('private var showConnectionBreak'));
    expect(recover).not.toContain('stopStream');
    expect(recover).not.toContain('startStream');
    expect(recover).toContain('camera.requestKeyFrame()');
  });

  it('a fresh live resets the ladder', () => {
    const start = view.slice(view.indexOf('private fun startLive'), view.indexOf('private fun stopLive'));
    expect(start).toContain('frozenRecoveryStage = 0');
    expect(start).toContain('lastFrozenRecoveryAt = 0L');
  });
});

describe("'recovering' moves only the operator message", () => {
  it('JS does not move destination state or the ingest check for it', () => {
    expect(index).toContain("'recovering'");
    const branch = studio.slice(studio.indexOf("s.state === 'recovering'"), studio.indexOf('} else {', studio.indexOf("s.state === 'recovering'")));
    expect(branch).toContain('setMessage(s.message)');
    expect(branch).not.toContain('updateDestinations');
    expect(branch).not.toContain('setIngest');
  });
});

describe('watchdog still sees under load (issue 30)', () => {
  const check = view.slice(view.indexOf('private fun checkSourcePicture'), view.indexOf('private fun recoverFrozenSource'));

  it('sampling is wall-clock driven, not frame-count driven', () => {
    // Every-80-draws hashing on a weak phone (GL at a few fps)
    // sampled every ~16 s, so the hash was almost always older
    // than the 4 s freshness gate and pictureFrozen could never
    // fire exactly when the phone was struggling.
    expect(grade).toContain('lastSampleAt');
    expect(grade).toContain('- lastSampleAt >= 1_000');
    expect(grade).toContain('nowMs - pictureHashAt >= 1_000');
  });

  it('stale detailed evidence itself triggers the recovery ladder', () => {
    // No fresh-hash blind gap: unchanged detailed picture is
    // judged whether the last sample is fresh or itself stale,
    // and a stale blank-white verdict counts too.
    expect(check).toContain('val hashStale =');
    expect(check).toContain('now - filter.pictureHashAt > 8_000');
    expect(check).toContain('filter.pictureDetailed || filter.blankWhite');
    expect(check).toContain('if (!glStalled && !pictureFrozen && !whiteDead && !hashStale)');
  });

  it('returning from mirror/replay/ad/angle-2 re-baselines before judging', () => {
    // The guards return while another picture owns the frame;
    // the first judged tick after a long guard must not read the
    // pre-guard hash clocks as a freeze.
    expect(check).toContain('frozenLastJudgedAt');
    expect(check).toContain('frozenJudgeSince');
    expect(check).toContain('now - frozenJudgeSince > 8_000');
  });
});
