/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Pass 41A (recording/native): fresh-permutation sweep — wire
 * framing under timeouts, half-open feed sockets, stale claims
 * across restarts, and malformed-input guards.
 *
 * The feed wire reader was one-shot (readInt/readFully) on a socket
 * with a 500 ms timeout: a large keyframe record fragmenting over a
 * weak hotspot timed out mid-record, the receiver's timeout-retry
 * read the remainder as a new length, and the stream desynced into
 * a reconnect. The receiver also held a silent socket forever — a
 * sender that died without closing (or a foreign connect that never
 * sent) blocked the accept loop, so a restarted Camera 2 could
 * never reconnect. The sender enqueued the previous encoder's
 * SPS/PPS ahead of a new encoder's keyframe, opened a new
 * connection with the previous session's queued frames, and let an
 * encoder fallback rung permanently shrink the preview size and
 * every later attempt's ladder. CameraFeedView never retried
 * sending when the host address arrived after the ask. The view's
 * feed callbacks had no generation: a retired receiver's posted
 * "lost" removed the new receiver's live filter. A transient
 * ultra-wide enumeration failure was cached as "no candidates" for
 * the view's life. The RTMP checker's failure retry was unguarded
 * and resurrected auth-refused destinations the watchdog left
 * alone. Grade setters coerced NaN to NaN (black stream/recording).
 * BallSpeedDetect's grid walk threw on a cropped stride, truncating
 * the sample series instead of skipping the frame.
 *
 * Audited clean this pass: CleanRecorder piece/muxer/grace/failure
 * claims, CleanTapFilter surface/context handling, FileAudioFeed
 * queue/drain/stall bounds and ownership flags, LiveService,
 * recording watchdog/restart loop, thermal ladder, lens walk/watch,
 * surface destroy/return and release ordering.
 * Native code cannot compile in this repo's tests, so the native
 * invariants are pinned here like the earlier passes.
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
const dir = 'modules/live-studio/android/src/main/java/expo/modules/livestudio/';
const view = read(dir + 'LiveStudioView.kt');
const feedView = read(dir + 'CameraFeedView.kt');
const receiver = read(dir + 'CameraFeedReceiver.kt');
const sender = read(dir + 'CameraFeedSender.kt');
const wire = read(dir + 'CameraFeedWire.kt');
const grade = read(dir + 'GradeFilterRender.kt');
const ball = read(dir + 'BallSpeedDetect.kt');

describe('pass 41A recording/native', () => {
  it('the feed wire reader retains partial records across socket timeouts', () => {
    expect(wire).toContain('class RecordReader');
    expect(wire).toContain('private var headerFilled = 0');
    expect(wire).toContain('private var payloadFilled = 0');
    expect(wire).not.toContain('fun readRecord');
    expect(receiver).toContain('CameraFeedWire.RecordReader(socket.getInputStream())');
    expect(receiver).toContain('input.read()');
  });

  it('a silent feed socket is closed so the next sender can connect', () => {
    expect(receiver).toContain('session == 0L -> loopStartedAt'); // issue 36 silence base per session
    expect(receiver).toContain('if (System.currentTimeMillis() - silenceBase > 10_000) break');
  });

  it('the sender drops stale parameter sets, stale queue and keeps its preview size', () => {
    const startEncoder = sender.slice(sender.indexOf('private fun startEncoder()'));
    expect(startEncoder).toContain('sps = null');
    expect(startEncoder).toContain('pps = null');
    expect(startEncoder).toContain('previewWidth to previewHeight');
    expect(sender).toContain('texture.setDefaultBufferSize(previewWidth, previewHeight)');
    expect(sender).toContain('previewWidth = chosen.width');
    // Both the stop and the (re)start clear the previous session's frames.
    expect(sender.split('synchronized(sendQueue) { clearQueueLocked() }').length - 1).toBeGreaterThanOrEqual(3);
  });

  it('a late host address retries sending', () => {
    expect(feedView).toContain('if (host.isNotEmpty() && wantSending && previewReady) startSendingNow()');
  });

  it('retired feed receiver callbacks cannot claim or drop the new feed', () => {
    expect(view).toContain('private var feedGeneration = 0');
    expect(view).toContain('val generation = feedGeneration');
    expect(view.split('generation != feedGeneration').length - 1).toBeGreaterThanOrEqual(3);
    const stop = view.slice(view.indexOf('private fun stopFeedReceiver()'));
    expect(stop.slice(0, 200)).toContain('feedGeneration++');
  });

  it('an empty ultra-wide enumeration is not cached for the view life', () => {
    expect(view).toContain('if (result.isNotEmpty()) ultrawideCandidates = result');
    expect(view).not.toContain('\n    ultrawideCandidates = result');
  });

  it('the connection-failure retry is guarded and leaves auth refusals alone', () => {
    expect(view).toContain('wantLive && !authFailed[index] &&');
    expect(view).toContain('camera.getStreamClient(MultiType.RTMP, index).reTry(nextRetryDelayMs(index, 3000), reason)');
  });

  it('grade setters ignore non-finite values instead of blacking the picture', () => {
    expect(grade).toContain('if (offset.isFinite()) brightness');
    expect(grade).toContain('if (stops.isFinite()) exposure');
    expect(grade.split('value.isFinite()').length - 1).toBeGreaterThanOrEqual(5);
  });

  it('ball-speed sampling skips cropped/zero frames instead of truncating', () => {
    expect(ball).toContain('if (width <= 0 || height <= 0 || stride < width) return null');
  });
});
