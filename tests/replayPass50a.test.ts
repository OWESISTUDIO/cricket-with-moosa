/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Pass 50A (recording/native): fresh permutations in the native lane.
 * Baseline kotlinc over the whole module was clean (0 errors) before
 * this pass and is clean after it; no APK built.
 *
 * Receiver: 49A claimed connected only on an IDR with parameter
 * sets, but on its ARRIVAL — an IDR that never reached the decoder
 * (no Surface yet, configure refused, no input buffer, output side
 * dead on the same frame) claimed it too, and angle 2 sat black
 * while frames kept the watchdog fed. Only an IDR actually queued
 * claims now (queueFrame reports whether it landed).
 *
 * Sender: the queue clear on connect (49A) could not stop the
 * still-running old encoder queueing P-frames between the clear and
 * the session restart landing on the camera thread, and a session
 * restart mid-connection left the old encoder's queue ahead of the
 * new keyframe — broken chains into a decoder whose gate was
 * already open. Enqueue now holds everything but SPS/PPS/IDR until
 * a keyframe is queued, an IDR shed from a full queue breaks (and
 * purges) the chain behind it, and startEncoder clears the queue.
 *
 * Highlights: a sample past the 32 MB cap was skipped without being
 * read, but the buffer still grew to the full 32 MB for it first;
 * pre-lock audio past its 8 MB held cap was grown for, read and
 * copied, then evicted by its own size. Neither allocates now.
 *
 * Formats: FileAudioFeed's setFormat and BallSpeedDetect's output
 * format assigned field by field — a later value stored as another
 * numeric type threw after the earlier one landed, pairing the new
 * rate/stride with the old channels/colour format for the rest of
 * the clip. Both read every value before assigning any.
 *
 * View: surfaceDestroyed's off-screen move shared its try with
 * attachOverlay, so an attach throw after a successful move stopped
 * the background live; a feed whose connect-time chain add failed
 * stayed claimed-connected with no filter in the chain and nothing
 * retried it — stats (frames still arriving) re-ensure it now.
 *
 * Full-suite disposition: the replayPass44a/47a (and 49A) receiver
 * pins carried the 49A IDR-arrival claim string; this pass's
 * queued gate supersedes that shape, so those three pins were
 * refreshed to the queued claim — invariant strengthened, not
 * moved. They pass with 50A.
 *
 * Audited clean this pass: wire reader/split, logo clean, lane/
 * moment painters, grade/tap GL guards, clean piece timeline,
 * module LAN/segment guards, lens candidate walk, ad watchdog.
 * Native code cannot compile in this repo's tests, so the
 * invariants are pinned here like earlier passes.
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
const dir = 'modules/live-studio/android/src/main/java/expo/modules/livestudio/';
const receiver = read(dir + 'CameraFeedReceiver.kt');
const sender = read(dir + 'CameraFeedSender.kt');
const highlights = read(dir + 'Highlights.kt');
const audio = read(dir + 'FileAudioFeed.kt');
const ball = read(dir + 'BallSpeedDetect.kt');
const view = read(dir + 'LiveStudioView.kt');

describe('pass 50A recording/native', () => {
  it('receiver claims connected only on an IDR actually queued', () => {
    const handle = receiver.slice(receiver.indexOf('private fun handleFrame'), receiver.indexOf('private fun queueFrame'));
    expect(handle).toContain('val queued = queueFrame(payload)');
    expect(handle).toContain('if (!connected && queued && nalType == 5 && sps != null && pps != null)');
    expect(handle.indexOf('val queued = queueFrame(payload)'))
      .toBeLessThan(handle.indexOf('connected = true'));
    const queue = receiver.slice(receiver.indexOf('private fun queueFrame'));
    expect(queue).toContain('return@synchronized false');
    // Drain death after the queue call does not claim either.
    expect(queue.indexOf('releaseDecoder()\n        return@synchronized false'))
      .toBeGreaterThan(queue.indexOf('codec.queueInputBuffer(inIndex, 0, nal.size + 4, pts, 0)'));
  });

  it('sender holds broken-chain frames until a keyframe is queued', () => {
    expect(sender).toContain('@Volatile private var awaitingKeyframe = true');
    const clear = sender.slice(sender.indexOf('private fun clearQueueLocked'), sender.indexOf('private var bitrateStep'));
    expect(clear).toContain('awaitingKeyframe = true');
    const start = sender.slice(sender.indexOf('private fun startEncoder()'), sender.indexOf('private fun scaledFeed'));
    expect(start).toContain('synchronized(sendQueue) {\n      clearQueueLocked()'); // 51A: block also nulls parameter sets
    const enqueue = sender.slice(sender.indexOf('private fun enqueue'), sender.indexOf('private fun streamTo'));
    expect(enqueue).toContain('if (awaitingKeyframe && frameType != 5 && frameType != 7 && frameType != 8) return');
    expect(enqueue).toContain('if (!chainRestored) awaitingKeyframe = true');
    expect(enqueue.indexOf('if (frameType == 5) awaitingKeyframe = false'))
      .toBeGreaterThan(enqueue.indexOf('sendQueue.addLast(frame)'));
  });

  it('highlights never grows the buffer for a sample it will not read', () => {
    expect(highlights).toContain('if (sampleBytes in (buf.capacity() + 1)..(32L * 1024 * 1024))');
    expect(highlights).toContain('if (sampleBytes in (buf.capacity() + 1)..(8L * 1024 * 1024))');
    expect(highlights).toContain('val size = if (sampleBytes > 8L * 1024 * 1024) -1 else try {');
    expect(highlights).not.toContain('if (sampleBytes > buf.capacity())');
  });

  it('format updates land whole or not at all', () => {
    const inner = audio.slice(audio.indexOf('private fun setFormatInner'), audio.indexOf('/** Converts one decoded chunk'));
    expect(inner.indexOf('val encoding =')).toBeLessThan(inner.indexOf('inRate = rate'));
    expect(inner.indexOf('inChannels = channels')).toBeGreaterThan(inner.indexOf('inRate = rate'));
    expect(ball).toContain('val newStride =');
    expect(ball.indexOf('val newColor =')).toBeLessThan(ball.indexOf('stride = newStride'));
  });

  it('off-screen move survives an attach throw; feed chain re-ensured on stats', () => {
    const destroyed = view.slice(view.indexOf('override fun surfaceDestroyed'), view.indexOf('fun release()'));
    expect(destroyed).toContain('try { attachOverlay() } catch (_: Exception) {}');
    const stats = view.slice(view.indexOf('override fun onFeedStats'), view.indexOf('override fun onFeedLost'));
    expect(stats).toContain('if (feedConnected && !feedInChain) {');
    expect(stats).toContain('ensureFeedFilterInChain()');
  });
});
