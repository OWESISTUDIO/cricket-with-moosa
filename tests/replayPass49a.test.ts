/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Pass 49A (recording/native): fresh permutations in the native lane.
 * Baseline kotlinc over the whole module was clean (0 errors) before
 * this pass and is clean after it; no APK built.
 *
 * Zero-size samples: the oversize-skip in both extractor loops
 * (FileAudioFeed, BallSpeedDetect) returns 0 after advance() already
 * ran — but a genuine zero-size sample also reads as 0, with advance
 * NOT run. The same empty sample was re-read forever: the audio clip
 * died on the stall bound mid-ad, the motion series truncated at
 * that point. The two zeros are told apart now and the empty sample
 * is stepped over.
 *
 * Receiver: the connected claim was picture-only since 47A, but any
 * picture claimed it — stale P-frames queued on the sender across a
 * reconnect, or frames resuming after a gap, have no reference
 * picture on this side, so angle 2 switched to black/artifacts
 * while every state said connected. Only an IDR with parameter sets
 * claims now. Neighbour: a freshly configured decoder was fed
 * P-frames before its first IDR (artifacts, codec error churn);
 * held until the IDR is actually queued.
 *
 * Sender: the queue was cleared when a connection ended, but the
 * encoder kept queueing through the reconnect wait — seconds-old
 * frames were written first on the new connection, burst-decoded
 * stale, P-frames whose IDR had been shed reaching a fresh decoder.
 * Cleared on connect too; the restarted encoder's keyframe leads.
 *
 * Highlights: every track's stored max-input sized the cut buffer —
 * an unrelated track claiming 16 MB allocated that up front on a
 * weak phone already recording. Only cut tracks count, and the
 * buffer starts capped, growing on demand as before.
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
const ball = read(dir + 'BallSpeedDetect.kt');
const audio = read(dir + 'FileAudioFeed.kt');
const highlights = read(dir + 'Highlights.kt');

describe('pass 49A recording/native', () => {
  it('zero-size samples are stepped over in both extractor loops', () => {
    for (const src of [ball, audio]) {
      expect(src).toContain('var skippedOversize = false');
      expect(src).toContain('skippedOversize = true');
      expect(src).toContain('if (!skippedOversize && !extractor.advance()) inputExhausted = true');
    }
  });

  it('receiver claims connected only on an IDR with parameter sets', () => {
    expect(receiver).toContain('if (!connected && queued && nalType == 5 && sps != null && pps != null)');
    expect(receiver).not.toContain('if (!connected && (nalType == 1 || nalType == 5))');
  });

  it('fresh decoder holds frames until its IDR is queued', () => {
    expect(receiver).toContain('private var decoderNeedsKeyframe = true');
    expect(receiver).toContain('if (decoderNeedsKeyframe && nalType != 5) return@synchronized');
    // Cleared after the queue call, not before it.
    const queue = receiver.slice(receiver.indexOf('private fun queueFrame'));
    expect(queue.indexOf('if (nalType == 5) decoderNeedsKeyframe = false'))
      .toBeGreaterThan(queue.indexOf('codec.queueInputBuffer(inIndex, 0, nal.size + 4, pts, 0)'));
    // Re-armed wherever the decoder is released.
    const release = receiver.slice(receiver.indexOf('private fun releaseDecoder'), receiver.indexOf('private fun configureDecoder'));
    expect(release).toContain('decoderNeedsKeyframe = true');
  });

  it('sender drops stale queued frames on (re)connect', () => {
    const stream = sender.slice(sender.indexOf('private fun streamTo'));
    const clear = stream.indexOf('synchronized(sendQueue) { clearQueueLocked() }');
    expect(clear).toBeGreaterThan(stream.indexOf('writeRecord(out, CameraFeedWire.HEADER'));
    expect(clear).toBeLessThan(stream.indexOf('postCamera { restartSession(previewOnly = false) }'));
  });

  it('highlights cut buffer is sized by cut tracks only, capped at start', () => {
    expect(highlights).toContain('if (i == videoTrack || i == audioTrack) {');
    expect(highlights).toContain('ByteBuffer.allocate(minOf(maxInput, 8 * 1024 * 1024))');
    expect(highlights).not.toContain('var buf = ByteBuffer.allocate(maxInput)');
  });
});
