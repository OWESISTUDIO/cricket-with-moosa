/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Pass 38A (recording/native): NEW bare teardown past 37A's
 * release/replay/ad/stopLive/surface/sender/Grade/BallSpeed/
 * Highlights guards.
 *
 * The stream watchdog's three clearCache calls were bare inside
 * its per-destination try (startLive's identical clear was
 * already guarded): the saturated-cache clear sat before the
 * congestion/stall checks, so a persistently throwing clear
 * meant that destination's reconnect never ran, and the two
 * pre-reTry clears sat after lastWatchdogRetryAt was claimed,
 * so a throw skipped the reTry/emit and still spent the rate
 * limit. CleanTapFilter's finally eglMakeCurrent restore was
 * bare, replacing the swapped result (or the draw's exception)
 * so encodeClean counted a landed frame as missed and dropped
 * the window surface. LiveService's catch stopSelf sat before
 * the START_NOT_STICKY return. Both OnViewDestroys release()
 * calls were bare into Expo's view teardown. BallSpeedDetect's
 * and FileAudioFeed's releaseOutputBuffer were bare (sender/
 * receiver guard theirs): one truncated the motion series at
 * the frames gathered, the other ended the decode mid-clip
 * with the converter tail unflushed. The input-stream .use
 * closes in decodeStreamBounded and LogoBg.decodeWith let a
 * close throw replace the decoded bitmap — a good logo/overlay
 * became initials/blank, a cleanable logo kept its background.
 * LogoBg's output .use stays: a close/flush failure there can
 * mean a truncated PNG, so null is the safe side.
 *
 * Audited clean: endReplay/endAdVideo/stopReplayAudio/
 * releaseDecoder/stopPiece/stopRecordingAsync bare callers
 * (internals guarded, 37A), apply-closure bitmap recycles
 * (assignment first, apply guarded in loadImage), unselectTrack
 * (setup, not teardown; guarding it would seek with the wrong
 * tracks selected), attachOverlay clearFilters (callers guard
 * the whole attach; proceeding past a failed clear would append
 * a duplicate chain), painter path closes. Native code cannot
 * compile in this repo's tests, so the native invariants are
 * pinned here like the earlier passes.
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
const dir = 'modules/live-studio/android/src/main/java/expo/modules/livestudio/';
const view = read(dir + 'LiveStudioView.kt');
const tap = read(dir + 'CleanTapFilter.kt');
const service = read(dir + 'LiveService.kt');
const module_ = read(dir + 'LiveStudioModule.kt');
const ball = read(dir + 'BallSpeedDetect.kt');
const fileAudio = read(dir + 'FileAudioFeed.kt');
const logo = read(dir + 'LogoBg.kt');

describe('pass 38A recording/native', () => {
  it('pass 37A invariants still hold', () => {
    const release = view.slice(view.indexOf('fun release()'));
    for (const step of [
      'try { endReplay() }',
      'try { endAdVideo(notify = false) }',
      'try { fileAudio.stop() }',
      'try { stopFeedReceiver() }',
      'try { stopLive() }',
      'try { stopRecording() }',
    ]) {
      expect(release, step).toContain(step);
    }
    expect(ball.match(/try \{ extractor\.release\(\) \} catch/g)).toHaveLength(1); // 40A: one finally for every path
    expect(view).toContain('try { bitmap?.recycle() } catch (_: Exception) {}');
  });

  it('watchdog cache clears cannot skip the congestion check or the retry', () => {
    expect(view.match(/try \{ client\.clearCache\(\) \} catch/g)).toHaveLength(4); // watchdog x3 + startLive
    expect(view).not.toMatch(/^\s+client\.clearCache\(\)$/m);
    expect(view).not.toContain('> 300) client.clearCache()');
    const watchdog = view.slice(view.indexOf('private fun armStreamWatchdog'), view.indexOf('private fun disarmStreamWatchdog'));
    expect(watchdog.indexOf('try { client.clearCache() }')).toBeLessThan(watchdog.indexOf('client.hasCongestion()'));
    const noFrames = watchdog.slice(watchdog.indexOf('watchdog: no frames sent') - 400);
    expect(noFrames.indexOf('lastWatchdogRetryAt[i] = now')).toBeLessThan(noFrames.indexOf('try { client.clearCache() }'));
    expect(noFrames.indexOf('try { client.clearCache() }')).toBeLessThan(noFrames.indexOf('client.reTry(nextRetryDelayMs(i, 1000)'));
    const silent = watchdog.slice(watchdog.indexOf('watchdog: destination silent') - 400);
    expect(silent.indexOf('try { client.clearCache() }')).toBeLessThan(silent.indexOf('client.reTry(nextRetryDelayMs(i, 3000)'));
  });

  it('EGL restore, service stop and view-destroy releases are guarded', () => {
    expect(tap).toContain('try { EGL14.eglMakeCurrent(display, prevDraw, prevRead, context) } catch');
    expect(tap).not.toMatch(/^\s+EGL14\.eglMakeCurrent\(display, prevDraw/m);
    expect(service).toContain('try { stopSelf() } catch (_: Exception) {}');
    expect(service.indexOf('try { stopSelf() }')).toBeLessThan(service.indexOf('return START_NOT_STICKY'));
    expect(module_.match(/OnViewDestroys \{ view: \w+ -> try \{ view\.release\(\) \} catch/g)).toHaveLength(2);
    expect(module_).not.toMatch(/OnViewDestroys \{ view: \w+ -> view\.release\(\) \}/);
  });

  it('codec buffer returns cannot truncate sampling or the audio decode', () => {
    expect(ball).toContain('try { decoder.releaseOutputBuffer(outIndex, false) } catch');
    expect(ball).not.toMatch(/^\s+decoder\.releaseOutputBuffer/m);
    expect(fileAudio).toContain('try { decoder.releaseOutputBuffer(outIndex, false) } catch');
    expect(fileAudio).not.toMatch(/^\s+decoder\.releaseOutputBuffer/m);
    // The guarded return still sits before the progress accounting.
    expect(fileAudio.indexOf('try { decoder.releaseOutputBuffer')).toBeLessThan(
      fileAudio.indexOf('if (producedPcm || outputEos) progressed = true'),
    );
  });

  it('input-stream closes cannot replace a decoded bitmap', () => {
    const decode = view.slice(view.indexOf('private fun decodeStreamBounded'), view.indexOf('private fun decodeBytesBounded'));
    expect(decode).not.toContain('.use {');
    expect(decode.match(/try \{ (boundsStream|stream|exifStream)\.close\(\) \} catch/g)).toHaveLength(3);
    expect(decode.indexOf('return applyExif(decoded, orientation)')).toBeLessThan(
      decode.indexOf('try { stream.close() }'),
    );
    const decodeWith = logo.slice(logo.indexOf('private fun <T> decodeWith'));
    expect(decodeWith).not.toContain('.use(read)');
    expect(decodeWith).toContain('try { stream.close() } catch (_: Exception) {}');
    expect(decodeWith.indexOf('return read(stream)')).toBeLessThan(decodeWith.indexOf('try { stream.close() }'));
    // The output side keeps .use: a failed close/flush can mean a truncated PNG.
    expect(logo).toContain('FileOutputStream(out).use {');
  });
});
