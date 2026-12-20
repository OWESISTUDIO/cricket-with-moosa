/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Pass 37A (recording/native): NEW bare teardown/cancel/callback
 * past 36A's handler cancels (removeCallbacks/interrupt/quit) and
 * loadImage apply guard.
 *
 * The release() sequence was the worst: endReplay/endAdVideo were
 * guarded, but fileAudio.stop, stopFeedReceiver, both disarms,
 * stopLive and stopRecording after them were bare — released is
 * claimed first, so one throw lost every later step and a second
 * release() no-opped. The same fileAudio.stop sat bare in
 * stopReplayAudio/endAdVideo after their audio-started claims,
 * before applyMic and (ad) the player/filter teardown + ended
 * emit; teardownReplayPlayer's stopReplayAudio and feed-alpha
 * restore sat before its removeFilter; removeFeedFilterFromChain's
 * alpha sat before its remove and nulling (a throw there also
 * killed setFeedPort after the port was claimed, so the new
 * receiver never started); endReplay/failReplay called the
 * teardown bare before replayBusy=false/emit/drain and the
 * retry/re-cut arm+spawn. stopLive's disarm/stopRecording,
 * isRecording read and deferred restartPreview, and
 * surfaceDestroyed's stopLive/stopRecording before
 * stopPreview/prepared=false, were bare the same way.
 *
 * Surface/bitmap/file teardown: the replay/ad rebind surface
 * releases sat inside their trys before the surface/texture
 * assignments (ad's also before setDataSource/prepare, so a throw
 * failed a playable ad), loadImage's stale-bitmap recycle escaped
 * onto main (and its inline-fallback recycle could replace the
 * deliver throw), the cut catch's temp delete escaped the retry
 * loop into endReplay, and the stale-cover/showCut deletes and
 * tap-to-focus ev.recycle (skipped when tapToFocus threw) were
 * bare. Sender previewSurface release sat before the new Surface
 * + session; its stopEncoder sat bare before session/device
 * nulling, the preview-only session restart and startEncoder.
 * Receiver stop's releaseDecoder sat before connected=false;
 * CameraFeedView's sender stops after wantSending claims;
 * CleanOnlyRecordController.stopRecord escaped into Pedro's
 * teardown chain. GradeFilterRender's disableResources/release
 * were bare where CleanTapFilter's identical pair is guarded
 * against skipping Pedro's release chain.
 *
 * Cutter/extractor teardown: BallSpeedDetect's extractor/codec
 * releases (early returns, catch, finally) and Highlights'
 * extractor/probe finally releases replaced the return/false they
 * were cleaning up after (isReadable throwing instead of false
 * killed the whole cut); Highlights' muxer stop/release sat
 * before released/require/verify, and its output/temp deletes in
 * the retry/fallback catches escaped makeMany, skipping the
 * remaining single-piece fallbacks. Every teardown above is
 * guarded individually now. Audited clean: dispatcher emits,
 * callbacks/invokes, animator + handler cancels (35A/36A),
 * repaint/applyMic/disarm/stopRecording/releaseDecoder/
 * stopEncoder internals, painter path closes, clean.pause
 * (a no-op). Native code cannot compile in this repo's tests, so
 * the native invariants are pinned here like the earlier passes.
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
const dir = 'modules/live-studio/android/src/main/java/expo/modules/livestudio/';
const view = read(dir + 'LiveStudioView.kt');
const sender = read(dir + 'CameraFeedSender.kt');
const receiver = read(dir + 'CameraFeedReceiver.kt');
const feedView = read(dir + 'CameraFeedView.kt');
const cleanOnly = read(dir + 'CleanOnlyRecordController.kt');
const grade = read(dir + 'GradeFilterRender.kt');
const ball = read(dir + 'BallSpeedDetect.kt');
const high = read(dir + 'Highlights.kt');

describe('pass 37A recording/native', () => {
  it('pass 36A invariants still hold', () => {
    expect(view).toContain('try { apply(bitmap) } catch (_: Exception) {}');
    expect(view.match(/try \{ (main|imageWorker)\.removeCallbacks(AndMessages)?\(/g)).toHaveLength(24); // +1 mirror-suspend timeout cancel, guarded // bar ticker Choreographer; +2 mirror surface-timeout cancels
    expect(view).toContain('try { imageThread.quitSafely() } catch');
    expect(receiver).toContain('try { acceptThread?.interrupt() } catch');
    expect(sender.match(/try \{ (sendThread|encodeThread)\?\.interrupt\(\) \} catch/g)).toHaveLength(3);
  });

  it('release() cannot lose its tail to one teardown throw', () => {
    const release = view.slice(view.indexOf('fun release()'));
    for (const step of [
      'try { endReplay() }',
      'try { endAdVideo(notify = false) }',
      'try { fileAudio.stop() }',
      'try { stopFeedReceiver() }',
      'try { disarmStreamWatchdog() }',
      'try { disarmReplayWatchdog() }',
      'try { stopLive() }',
      'try { stopRecording() }',
    ]) {
      expect(release, step).toContain(step);
    }
    expect(release.indexOf('try { fileAudio.stop() }')).toBeLessThan(release.indexOf('try { stopLive() }'));
    expect(release.indexOf('try { stopLive() }')).toBeLessThan(release.indexOf('prepared = false'));
    expect(view).not.toMatch(/^\s+fileAudio\.stop\(\)$/m);
    expect(view.match(/try \{ fileAudio\.stop\(\) \} catch/g)).toHaveLength(3);
  });

  it('replay/ad teardown steps cannot skip applyMic, removeFilter or the ended tail', () => {
    const stopAudio = view.slice(view.indexOf('private fun stopReplayAudio'), view.indexOf('private fun teardownReplayPlayer'));
    expect(stopAudio.indexOf('try { fileAudio.stop() }')).toBeLessThan(stopAudio.indexOf('applyMic()'));
    const teardown = view.slice(view.indexOf('private fun teardownReplayPlayer'), view.indexOf('private fun disarmReplayWatchdog'));
    expect(teardown).toContain('try { stopReplayAudio() } catch');
    expect(teardown).toContain('try { feedFilter?.alpha = 1f } catch');
    expect(teardown.indexOf('try { feedFilter?.alpha = 1f }')).toBeLessThan(teardown.indexOf('removeFilter(it)'));
    const removeFeed = view.slice(view.indexOf('private fun removeFeedFilterFromChain'), view.indexOf('private fun stopFeedReceiver'));
    expect(removeFeed).toContain('try { it.alpha = 0f } catch');
    expect(removeFeed.indexOf('try { it.alpha = 0f }')).toBeLessThan(removeFeed.indexOf('feedFilter = null'));
    expect(view).toContain('try { stopFeedReceiver() } catch (_: Exception) {}\n    if (feedListenPort <= 0) return'); // 45A bounded port claim
    expect(view).toContain('if (feedAngle == 2) try { applyFeedAngle(1) } catch');
    const endReplay = view.slice(view.indexOf('private fun endReplay'), view.indexOf('private fun drainPendingReplay'));
    expect(endReplay.indexOf('try { teardownReplayPlayer() }')).toBeLessThan(endReplay.indexOf('replayBusy = false'));
    expect(endReplay.indexOf('replayBusy = false')).toBeLessThan(endReplay.indexOf('drainPendingReplay()'));
    expect(view.match(/try \{ teardownReplayPlayer\(\) \} catch/g)).toHaveLength(3); // endReplay + failReplay x2
    const endAd = view.slice(view.indexOf('private fun endAdVideo'), view.indexOf('fun setBrightness'));
    expect(endAd.indexOf('try { fileAudio.stop() }')).toBeLessThan(endAd.indexOf('adVideoPlayer?.release()'));
    expect(endAd.indexOf('adVideoPlayer?.release()')).toBeLessThan(endAd.indexOf('onAdVideo(mapOf("state" to "ended"))'));
  });

  it('stopLive and surfaceDestroyed cannot skip their tails', () => {
    const stopLive = view.slice(view.indexOf('private fun stopLive()'), view.indexOf('override fun surfaceCreated'));
    expect(stopLive).toContain('try { disarmStreamWatchdog() } catch');
    expect(stopLive).toContain('if (!recordOnly) try { stopRecordingAsync() } catch'); // 46A: async drain supersedes sync stop
    expect(stopLive).toContain('if (!try { camera.isRecording } catch (_: Exception) { false }) prepared = false');
    expect(stopLive).toContain('try { restartPreview() } catch');
    const destroyed = view.slice(view.indexOf('override fun surfaceDestroyed'), view.indexOf('fun release()'));
    // Issue 29: the tail runs on the teardown thread, same order.
    expect(destroyed).toContain('stopSurfaceTeardownAsync(wasStreaming)');
    const teardown = view.slice(view.indexOf('private fun stopSurfaceTeardownAsync'), view.indexOf('override fun surfaceDestroyed'));
    expect(teardown.indexOf('try { stopLive() }')).toBeLessThan(teardown.indexOf('camera.stopPreview()'));
    expect(teardown.indexOf('try { stopRecording() }')).toBeLessThan(teardown.indexOf('prepared = false'));
  });

  it('surface, bitmap, file and motion-event teardown is guarded', () => {
    expect(view).toContain('try { replaySurface?.release() } catch (_: Exception) {}\n                replaySurface = surface');
    // 2 ad releases + 39A's replay-rebind catch release.
    expect(view.match(/try \{ surface\.release\(\) \} catch/g)).toHaveLength(3);
    expect(view).not.toMatch(/^\s+surface\.release\(\)$/m); // replaySurface's other release is a multiline try in teardown
    expect(view).toContain('try { bitmap?.recycle() } catch (_: Exception) {}');
    expect(view).toContain('catch (_: Exception) { try { bitmap?.recycle() } catch (_: Exception) {} }');
    expect(view.match(/try \{ java\.io\.File\((out|path)\)\.delete\(\) \} catch/g)).toHaveLength(3);
    expect(view).toContain('try { camera.tapToFocus(glView, ev) } finally { try { ev.recycle() } catch');
    expect(sender).toContain('try { previewSurface?.release() } catch');
    expect(sender).not.toMatch(/^\s+previewSurface\?\.release\(\)$/m);
    expect(sender.match(/try \{ stopEncoder\(\) \} catch/g)).toHaveLength(5); // stopSending, stop cleanup, startEncoder, disconnect, error (40A)
    // 39A: the surface release/null now sits between the decoder
    // release and connected=false in stop().
    expect(receiver).toContain('try { surface?.release() } catch (_: Exception) {}\n      surface = null\n    }\n    connected = false'); // 40A: under bindLock with attachSurface
    expect(feedView).toContain('try { sender.stopSending() } catch');
    expect(feedView).toContain('try { sender.stop() } catch');
    expect(cleanOnly).toContain('try { clean.stop() } catch');
    expect(grade).toContain('try { GlUtil.disableResources(aTextureHandle, aPositionHandle) } catch');
    expect(grade).toContain('try { GLES20.glDeleteProgram(program) } catch');
    expect(grade).not.toMatch(/^\s+(GlUtil\.disableResources|GLES20\.glDeleteProgram)/m);
  });

  it('cutter and ball-speed extractor/muxer teardown cannot replace the result', () => {
    expect(ball.match(/try \{ extractor\.release\(\) \} catch/g)).toHaveLength(1); // 40A: one finally for every path
    expect(ball).toContain('try { codec?.release() } catch');
    expect(ball).not.toMatch(/^\s+(extractor|codec)\.release\(\)$/m);
    expect(high.match(/try \{ (ex|probe)\.release\(\) \} catch/g)).toHaveLength(5);
    expect(high).not.toMatch(/^\s+(ex|probe)\.release\(\)$/m);
    expect(high).toContain('if (wrote) try { muxer.stop() } catch (_: Exception) {}\n      try { muxer.release() } catch');
    expect(high.match(/try \{ File\((output|temp)\)\.delete\(\) \} catch/g)).toHaveLength(7);
    expect(high).not.toMatch(/^\s+File\((output|temp)\)\.delete\(\)$/m);
    // The fallback deletes sit before, and cannot skip, the next single.
    const singles = high.slice(high.indexOf('for (single in singles)'), high.indexOf('throw last'));
    expect(singles.indexOf('try { File(temp).delete() }')).toBeLessThan(singles.indexOf('try { File(output).delete() }', singles.indexOf('try { File(temp).delete() }')));
  });
});
