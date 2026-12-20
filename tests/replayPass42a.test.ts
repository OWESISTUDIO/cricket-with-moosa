/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Pass 42A (recording/native): fresh permutations — stale GL surface
 * callbacks, Camera 2 endpoint changes, background lens judging,
 * malformed numeric props/model, and teardown races.
 *
 * The feed filter's surfaceReady was the one surface callback with no
 * identity guard (replay/ad both have one): a retired filter's late
 * post attached its dead texture over the live filter's Surface, so
 * the decoder rendered into a filter out of the chain and Camera 2
 * stayed black while connected. CameraFeedView ignored a changed
 * host/port while sending (startSending no-ops under a running loop)
 * and had no released guard. The sender's detachPreview closed the
 * live session even for a stale texture. The lens watch judged "no
 * frames" while the surface was gone (screen off inside the watch
 * window) and switched a working lens unasked. NaN barScale/
 * brightness/focus coerced to NaN. ScorePainter.paint left its canvas
 * save unbalanced on a draw throw, and repaint reused the painter, so
 * scale accumulated. BallSpeedDetect's stride*height could overflow.
 *
 * Also dispositions the 3 stale streamStability pins (guarded
 * clearCache, guarded isRecording after stopStream, file-mode
 * recordingPath check + guarded temp delete): all legitimately
 * superseded by guarded/recordingPath-aware code, pins updated there.
 *
 * Audited clean this pass: CleanRecorder piece/muxer/grace/failure
 * claims and ladder, CleanTapFilter missed-frame/EGL handling,
 * FileAudioFeed queue/drain/stall bounds, receiver bind/read loop,
 * thermal ticker/ladder, recording watchdog/restart loop, mic/file
 * audio ownership, LiveService, surface destroy/return and release
 * ordering. Native code cannot compile in this repo's tests, so the
 * invariants are pinned here like the earlier passes.
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
const dir = 'modules/live-studio/android/src/main/java/expo/modules/livestudio/';
const view = read(dir + 'LiveStudioView.kt');
const feedView = read(dir + 'CameraFeedView.kt');
const sender = read(dir + 'CameraFeedSender.kt');
const painter = read(dir + 'ScorePainter.kt');
const ball = read(dir + 'BallSpeedDetect.kt');

describe('pass 42A recording/native', () => {
  it('a retired feed filter cannot attach its texture over the live one', () => {
    expect(view).toContain('if (feedFilter !== filter || feedReceiver !== receiver) return@postMainOrInline');
    expect(view).toContain('lateinit var filter: SurfaceFilterRender\n    filter = SurfaceFilterRender');
  });

  it('Camera 2 follows a changed host/port and stays dead after release', () => {
    expect(feedView).toContain('private var sendingHost = ""');
    expect(feedView).toContain('if (sendingHost.isNotEmpty() && (sendingHost != host || sendingPort != port || sendingAuth != auth))'); // + LAN auth (Batch 3 issue 12)
    expect(feedView).toContain('try { sender.stopSending() } catch (_: Throwable) {}');
    const setPort = feedView.slice(feedView.indexOf('fun setPort'), feedView.indexOf('fun setSending'));
    expect(setPort).toContain('startSendingNow()');
    expect(feedView).toContain('private var released = false');
    expect(feedView.split('if (released) return').length - 1).toBeGreaterThanOrEqual(3);
    const release = feedView.slice(feedView.indexOf('fun release()'));
    expect(release).toContain('released = true');
  });

  it('a stale preview detach only releases its own texture', () => {
    const detach = sender.slice(sender.indexOf('fun detachPreview'), sender.indexOf('fun startSending'));
    expect(detach).toContain('if (previewTexture !== texture)');
    expect(detach.indexOf('if (previewTexture !== texture)')).toBeLessThan(detach.indexOf('session?.close()'));
    expect(sender).toContain('if (viewWidth <= 0 || viewHeight <= 0) return matrix');
  });

  it('the lens watch does not judge no-frames while the surface is gone', () => {
    expect(view).toContain('if (!blank && !surfaceReady) return@postDelayed');
    // White evidence still judges (off-screen live draws the encoder pass):
    // the blank check is part of the guard, not a blanket surface skip.
    const watch = view.slice(view.indexOf('private fun armLensFrameWatch()'), view.indexOf('private fun mainCameraId()'));
    expect(watch.indexOf('if (drawn > 5L && !blank)')).toBeLessThan(watch.indexOf('if (!blank && !surfaceReady)'));
  });

  it('NaN numeric props keep the previous setting', () => {
    expect(view).toContain('if (!value.isFinite()) return\n    val next = value.coerceIn(0.5f, 1.5f)');
    expect(view).toContain('if (!level.isFinite()) return');
    expect(view).toContain('if (!nx.isFinite() || !ny.isFinite()) return');
  });

  it('ScorePainter.paint always restores its canvas', () => {
    expect(painter).toContain('val saveCount = canvas.saveCount');
    expect(painter).toContain('canvas.restoreToCount(saveCount)');
    const paint = painter.slice(painter.indexOf('fun paint('), painter.indexOf('private fun drawBug'));
    expect(paint).toContain('} finally {');
    expect(paint).not.toContain('canvas.restore()\n  }');
  });

  it('ball-speed grid bounds use overflow-safe maths', () => {
    expect(ball).toContain('val ySizeLong = stride.toLong() * height.toLong()');
    expect(ball).toContain('info.offset.toLong() + ySizeLong > buffer.capacity()');
    expect(ball).not.toContain('val ySize = stride * height');
  });
});
