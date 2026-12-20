/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Pass 39A (recording/native): NEW bare teardown/close past 38A's
 * watchdog clearCache, EGL restore, stopSelf, OnViewDestroy, codec
 * buffer and stream-close guards. This sweep was for closes that
 * never ran at all, not only closes that could throw:
 *
 * The feed receiver's configureDecoder leaked its codec on a
 * configure/start throw — and configure is retried on every incoming
 * frame while unconfigured, so a bad surface leaked a decoder per
 * frame until the phone ran out of codecs (FileAudioFeed's
 * preparingDecoder and the sender's encoder rung already release
 * theirs). Its bind retry likewise leaked the ServerSocket of every
 * failed attempt. The receiver also owned the Surface the view
 * creates for it and never released it: attachSurface replaced it
 * bare on every GL recreation and stop() (terminal — a new receiver
 * is created for the next listen) held it past the decoder release.
 * The sender's stop() closed session/device/encoder but never
 * released previewSurface, which only restartSession's replace ever
 * released. The replay rebind leaked its new Surface when setSurface
 * threw (the old one stays installed), and both ad setSurface sites
 * released after the call, so a throw skipped the release.
 *
 * surfaceDestroyed's head read camera.isStreaming bare as the gate
 * to keep-streaming-off-screen vs stop-cleanly: a getter throw
 * escaped the surface callback and skipped the whole guarded tail
 * (stopLive/stopRecording/stopPreview/prepared=false) that 37A
 * guarded — the same read ten lines below was already guarded.
 * Unknown now reads as not streaming, so the tail still runs.
 *
 * Audited clean: every .close/.release/.stop/.recycle/.delete/
 * removeFilter/cancel/interrupt/quit site (guarded inline or
 * multiline, or internals guarded like endReplay/endAdVideo/
 * releaseDecoder/stopPiece), finally blocks, .use sites (LogoBg
 * output keeps .use, 38A), queueInputBuffer work-path throws
 * (catch degradation is the design; guarding the receiver's would
 * strand a dequeued buffer), socket flush (a throw there IS the
 * dead-socket signal), painter path closes and paint resets,
 * CleanOnly pause/resume/resetFormats (no-ops). Native code cannot
 * compile in this repo's tests, so the native invariants are
 * pinned here like the earlier passes.
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
const dir = 'modules/live-studio/android/src/main/java/expo/modules/livestudio/';
const view = read(dir + 'LiveStudioView.kt');
const receiver = read(dir + 'CameraFeedReceiver.kt');
const sender = read(dir + 'CameraFeedSender.kt');

describe('pass 39A recording/native', () => {
  it('pass 38A invariants still hold', () => {
    expect(view.match(/try \{ client\.clearCache\(\) \} catch/g)).toHaveLength(4);
    expect(view).not.toMatch(/^\s+client\.clearCache\(\)$/m);
    const tap = read(dir + 'CleanTapFilter.kt');
    expect(tap).toContain('try { EGL14.eglMakeCurrent(display, prevDraw, prevRead, context) } catch');
    expect(read(dir + 'LiveService.kt')).toContain('try { stopSelf() } catch (_: Exception) {}');
    expect(read(dir + 'LiveStudioModule.kt').match(/OnViewDestroys \{ view: \w+ -> try \{ view\.release\(\) \} catch/g)).toHaveLength(2);
  });

  it('a failed decoder configure releases its codec instead of leaking one per frame', () => {
    const configure = receiver.slice(
      receiver.indexOf('private fun configureDecoder'),
      receiver.indexOf('private fun markLost'),
    );
    expect(configure).toContain('var codec: MediaCodec? = null');
    expect(configure).toContain('codec = created');
    // The release sits in the catch, before the state is cleared, so
    // every configure/start throw closes the codec it created.
    expect(configure.indexOf('try { codec?.release() } catch')).toBeGreaterThan(configure.indexOf('} catch (_: Exception) {'));
    expect(configure.indexOf('try { codec?.release() } catch')).toBeLessThan(configure.indexOf('decoder = null'));
    expect(configure).not.toContain('val codec = MediaCodec.createDecoderByType');
  });

  it('a failed bind closes its socket before the retry', () => {
    const start = receiver.slice(receiver.indexOf('fun start(port: Int)'), receiver.indexOf('fun stop()'));
    expect(start).toContain('val candidate = ServerSocket()');
    expect(start).not.toContain('ServerSocket().apply');
    expect(start.indexOf('try { candidate.close() } catch')).toBeGreaterThan(start.indexOf('} catch (e: IOException) {'));
    expect(start.indexOf('try { candidate.close() } catch')).toBeLessThan(start.indexOf('bindFailure = e'));
    expect(start).toContain('bound = candidate');
  });

  it('the receiver releases its surface on replace and on stop', () => {
    const attach = receiver.slice(receiver.indexOf('fun attachSurface'), receiver.indexOf('fun start(port: Int)'));
    // Assign first, then release the old client reference; a re-attach
    // of the same surface must not release the live one.
    expect(attach.indexOf('this.surface = surface')).toBeLessThan(attach.indexOf('try { old?.release() } catch'));
    expect(attach).toContain('if (old !== surface) try { old?.release() } catch');
    const stop = receiver.slice(receiver.indexOf('fun stop()'), receiver.indexOf('private fun releaseDecoder'));
    expect(stop.indexOf('try { releaseDecoder() } catch')).toBeLessThan(stop.indexOf('try { surface?.release() } catch'));
    expect(stop).toContain('surface = null');
    expect(stop.indexOf('surface = null')).toBeLessThan(stop.indexOf('connected = false'));
  });

  it('the sender stop releases the preview surface it only replaced before', () => {
    const stop = sender.slice(sender.indexOf('fun stop()'), sender.indexOf('// ---- camera'));
    expect(stop.indexOf('try { stopEncoder() } catch')).toBeLessThan(stop.indexOf('try { previewSurface?.release() } catch'));
    expect(stop).toContain('previewSurface = null');
    expect(stop).toContain('previewTexture = null');
    // The replace-time release in restartSession is still there too.
    expect(sender.match(/try \{ previewSurface\?\.release\(\) \} catch/g)).toHaveLength(2);
  });

  it('a setSurface throw cannot leak the new replay or ad surface', () => {
    // Replay rebind: the old surface stays installed, the new one is
    // released in the catch only when it was not installed.
    expect(view).toContain('if (replaySurface !== surface) try { surface.release() } catch (_: Exception) {}');
    // Ad rebind and first bind release in finally, so the release runs
    // whether setSurface took the surface or threw.
    expect(view.match(/try \{ (existing|player)\.setSurface\(surface\) \} finally \{ try \{ surface\.release\(\) \} catch/g)).toHaveLength(2);
    expect(view).not.toMatch(/^\s+(existing|player)\.setSurface\(surface\)\n\s+try \{ surface\.release/m);
  });

  it('surfaceDestroyed cannot lose its stop-cleanly tail to the head read', () => {
    const destroyed = view.slice(view.indexOf('override fun surfaceDestroyed'), view.indexOf('fun release()'));
    expect(destroyed).toContain('if (wantLive && try { camera.isStreaming } catch (_: Exception) { false }) {');
    expect(destroyed).not.toContain('if (wantLive && camera.isStreaming)');
    // The guarded tail 37A left is still after the gate (issue
    // 29: it runs on the teardown thread, in the same order).
    expect(destroyed.indexOf('stopSurfaceTeardownAsync(wasStreaming)')).toBeGreaterThan(destroyed.indexOf('camera.isStreaming'));
    const teardown = view.slice(view.indexOf('private fun stopSurfaceTeardownAsync'), view.indexOf('override fun surfaceDestroyed'));
    expect(teardown).toContain('try { stopRecording() } catch');
    expect(teardown).toContain('prepared = false');
  });
});
