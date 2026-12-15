/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Pass 43A (recording/native): residuals revisited where a safe
 * minimal fix exists, plus fresh permutations in the same lane.
 *
 * Residuals closed: the sender's header reported the pre-fallback
 * size (the encoder restarts after the header and its fallback rung
 * shrinks the picture; the receiver configured its decoder wrong and
 * Camera 2 stayed black while connected) — the header is re-sent
 * whenever size/rotation differs, rotation is recomputed at connect
 * and on preview size change, and the receiver clears stale SPS/PPS
 * and re-reports connected on a changed header so the view refits.
 * LiveService's camera|microphone foreground type threw without
 * RECORD_AUDIO and stopped the service outright, losing all
 * protection for a camera-only live — camera-only fallback now.
 * The receiver's stop() released the decoder off the reader thread
 * while queueFrame/configure ran on it (MediaCodec is not
 * thread-safe) — one decoder lock, no callbacks under it. A bright
 * sky/sightscreen filling the grade filter's centre sample was
 * judged a dead lens — five patches, all must be uniform white.
 *
 * Fresh: an out-of-range listen port killed the receiver's accept
 * thread with running claimed and no error (IllegalArgumentException
 * is not the IOException the bind retry catches); an absurd header
 * size made the receiver retry a doomed decoder configure per frame;
 * a malformed encoder BufferInfo killed the sender's drain thread
 * mid-stream, freezing the feed open forever; a bitrate-step
 * setParameters throw read as a socket failure and disconnected the
 * feed; BallSpeedDetect re-queued the extractor's last sample until
 * its guard ran out (the FileAudioFeed advance() trap, unfixed
 * there); FileAudioFeed's converter trusted malformed rate/channel
 * counts (resampler drop past its carry buffer / zero-frame chunks
 * decoding a whole clip in silence); CleanRecorder accepted a
 * non-positive thermal bitrate step; setQuality accepted any int
 * and restarted the preview for a size prepare() reads as 720.
 *
 * Left as residuals: sync stopRecording on main in stopLive (moving
 * it async reorders it against stopStream's encoder teardown),
 * bright-white judging beyond the multi-patch sample (a genuinely
 * uniform white scene still reads as a dead lens).
 *
 * Audited clean this pass: CleanRecorder piece/muxer/grace/failure
 * claims, CleanTapFilter missed-frame/EGL restore, FileAudioFeed
 * queue/drain/stall bounds, sender session/encoder/socket lifecycle,
 * receiver bind/accept/watchdog, thermal ticker/ladder, recording
 * watchdog/restart loop, mic/file-audio ownership, lens candidate
 * walk/watch generation, surface destroy/return, release ordering,
 * ScorePainter canvas balance. Native code cannot compile in this
 * repo's tests, so the invariants are pinned here like earlier passes.
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
const dir = 'modules/live-studio/android/src/main/java/expo/modules/livestudio/';
const sender = read(dir + 'CameraFeedSender.kt');
const receiver = read(dir + 'CameraFeedReceiver.kt');
const wire = read(dir + 'CameraFeedWire.kt');
const service = read(dir + 'LiveService.kt');
const grade = read(dir + 'GradeFilterRender.kt');
const ball = read(dir + 'BallSpeedDetect.kt');
const fileAudio = read(dir + 'FileAudioFeed.kt');
const recorder = read(dir + 'CleanRecorder.kt');
const view = read(dir + 'LiveStudioView.kt');

describe('pass 43A recording/native', () => {
  it('the sender re-sends its header when the encoder fallback shrinks the picture', () => {
    expect(sender).toContain('@Volatile private var feedWidth = 1280');
    expect(sender).toContain('var headerWidth = feedWidth');
    const stream = sender.slice(sender.indexOf('private fun streamTo'));
    expect(stream.indexOf('feedWidth != headerWidth')).toBeLessThan(
      stream.indexOf('CameraFeedWire.writeRecord(out, CameraFeedWire.FRAME, frame)'),
    );
    expect(sender).toContain('try { feedRotation = computeRotation() } catch (_: Exception) {}');
    const transform = sender.slice(sender.indexOf('fun previewTransform'));
    expect(transform).toContain('feedRotation = computeRotation()');
  });

  it('a changed header clears stale parameter sets and refits the view', () => {
    // 51A: rotation-only refits without release; size change clears.
    const header = receiver.slice(receiver.indexOf('if (sizeChanged) {'), receiver.indexOf('if (type != CameraFeedWire.FRAME)'));
    expect(header).toContain('sps = null');
    expect(header).toContain('pps = null');
    expect(header).toContain('if (connected) notify { callbacks.onFeedConnected(feedWidth, feedHeight, feedRotation) }');
    // Superseded in pass 44A: the side bound tightened to 4096 with
    // an area cap (8192x8192 still doomed the decoder configure).
    expect(wire).toContain('w > 4096 || h > 4096');
  });

  it('an out-of-range listen port reports instead of claiming running', () => {
    const start = receiver.slice(receiver.indexOf('fun start(port: Int)'), receiver.indexOf('val thread = Thread'));
    expect(start.indexOf('port !in 1..65535')).toBeLessThan(start.indexOf('running.getAndSet(true)'));
    expect(start).toContain('onFeedError');
  });

  it('decoder use is serialised against stop() off the reader thread', () => {
    expect(receiver).toContain('private val decoderLock = Object()');
    expect(receiver).toContain('private fun releaseDecoder() = synchronized(decoderLock)');
    expect(receiver).toContain('private fun configureDecoder(): Boolean = synchronized(decoderLock)');
    expect(receiver).toContain('private fun queueFrame(nal: ByteArray) = synchronized(decoderLock)');
  });

  it('LiveService falls back to camera-only foreground without the mic', () => {
    expect(service).toContain('FOREGROUND_SERVICE_TYPE_CAMERA or ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE');
    expect(service).toContain('startForeground(ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_CAMERA)');
    expect(service.indexOf('FOREGROUND_SERVICE_TYPE_MICROPHONE')).toBeLessThan(
      service.indexOf('startForeground(ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_CAMERA)'),
    );
  });

  it('a bright centre alone is not a dead lens', () => {
    expect(grade).toContain('var allBlank = true');
    expect(grade).toContain('w / 4 to h / 4');
    expect(grade).toContain('3 * w / 4 to 3 * h / 4');
    expect(grade).toContain('if (allBlank) blankSamples++ else blankSamples = 0');
    expect(grade).not.toContain('glReadPixels(w / 2 - 8, h / 2 - 8');
  });

  it('a malformed encoder buffer does not kill the sender drain thread', () => {
    const drain = sender.slice(sender.indexOf('private fun drainEncoder'), sender.indexOf('private fun enqueue'));
    expect(drain).toContain('info.offset.toLong() + info.size.toLong() > buffer.capacity()');
    expect(drain.indexOf('buffer.capacity()')).toBeLessThan(drain.indexOf('val bytes = ByteArray(info.size)'));
    // A bitrate step against a stopping encoder is not a socket failure.
    expect(sender.split('catch (_: Exception) {}').length - 1).toBeGreaterThanOrEqual(2);
    expect(sender).toContain('try { codec?.setParameters');
  });

  it('ball-speed sampling does not re-queue the last sample', () => {
    expect(ball).toContain('var inputExhausted = false');
    // Superseded in pass 44A: an oversize-sample skip joined the
    // same expression; the exhausted branch still queues EOS next.
    expect(ball).toContain('val sampleSize = if (inputExhausted) -1');
    expect(ball).toContain('if (!extractor.advance()) inputExhausted = true');
  });

  it('file-audio conversion bounds malformed format values', () => {
    expect(fileAudio).toContain('coerceIn(4_000, 192_000)');
    expect(fileAudio).toContain('coerceIn(1, 8)');
  });

  it('non-positive bitrate steps and unknown qualities are ignored', () => {
    expect(recorder).toContain('if (bitrate <= 0) return');
    const quality = view.slice(view.indexOf('fun setQuality'), view.indexOf('fun setBarScale'));
    expect(quality).toContain('if (value != 720 && value != 1080) return');
  });
});
