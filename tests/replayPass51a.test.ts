/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Pass 51A (recording/native, LAST pass): fresh permutations in
 * the native lane. Baseline kotlinc over the whole module was
 * clean (0 errors, warnings only) before this pass; no APK built
 * here (1.0.43 follows all lanes, authorised).
 *
 * Sender: 50A cleared the queue in startEncoder, but the retired
 * encoder's drain thread, mid-buffer when the clear landed,
 * enqueued its old picture AFTER it — ahead of the new keyframe,
 * into a decoder whose gate was already open. Enqueue (and the
 * SPS/PPS cache writes) are now identity-checked against the
 * live encoder under the queue lock, so a stale drain either
 * lands before the clear (wiped) or after it (dropped). An
 * oversize IDR dropped at the wire cap also breaks the chain
 * now: the P-frames behind it are held for the next keyframe.
 *
 * Receiver: arrival alone fed the watchdog while configure kept
 * failing (dead Surface after a GL recreation) — frames arrived,
 * nothing decoded, angle 2 black and "connected" for good. A
 * queued-picture watchdog (3 s, three missed keyframes) falls
 * back honestly; a queued IDR re-claims. A rotation-only header
 * no longer releases the decoder (rotation is the view's fit,
 * not the decoder's size): a phone turn blacked angle 2 until
 * the next IDR for a picture decoding fine.
 *
 * Highlights: the overflow retry doubled the buffer and re-read
 * unguarded — a sample whose real size outran its declared one
 * could still overflow the doubled buffer and throw out of the
 * whole cut. It grows straight to the cap and the retry is
 * guarded.
 *
 * Formats: absent keys reset what was known. FileAudioFeed's
 * encoding fell back to 16-bit (a float clip turned to noise at
 * double speed on a format change omitting the key) while
 * rate/channels kept theirs; BallSpeedDetect's stride/colour
 * reset to width/-1 the same way. All keep the previous value.
 * Both decoders' readSampleData also trusted the declared
 * sample size: a real sample bigger than declared threw
 * BufferOverflow and truncated the clip/series instead of
 * skipping one sample like the oversize guard above it.
 *
 * View: attachOverlay reset feedInChain/feedFilter AFTER
 * addFilter(tap); clearFilters had already released the old
 * feed filter, so an addFilter throw left the chain claimed
 * over a released filter and the stats re-ensure (50A, which
 * trusts feedInChain) never retried. Reset now lands between
 * clearFilters and addFilter.
 *
 * Full-suite disposition: pins carrying superseded shapes were
 * refreshed, invariants strengthened not moved — 45a enqueue
 * call (codec-carrying), 50a startEncoder clear (block), 48a
 * oversize return (chain break first), 43a header slice
 * (sizeChanged), 36a notify counts (+rotation refit), 28b
 * advance count (+lying-size skip).
 *
 * Audited clean this pass: wire reader/split, feed view props,
 * clean recorder sample/rebase guards, grade/tap GL guards,
 * logo/lane painters, module/service.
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

describe('pass 51A recording/native', () => {
  it('sender drops a retired drain thread\u2019s frames after the clear', () => {
    expect(sender).toContain('@Volatile private var encoder: MediaCodec? = null');
    const enqueue = sender.slice(sender.indexOf('private fun enqueue'), sender.indexOf('private fun streamTo'));
    expect(enqueue).toContain('private fun enqueue(frame: ByteArray, keep: Boolean, codec: MediaCodec)');
    expect(enqueue).toContain('if (encoder !== codec) return');
    expect(enqueue.indexOf('if (encoder !== codec) return'))
      .toBeLessThan(enqueue.indexOf('sendQueue.addLast(frame)'));
    // Oversize IDR still breaks the chain behind it.
    expect(enqueue).toContain('if (frameType == 5) synchronized(sendQueue) { if (encoder === codec) awaitingKeyframe = true }');
    // Parameter-set cache writes are identity-checked too, and
    // startEncoder nulls them under the same lock.
    expect(sender).toContain('if (encoder === codec) {\n              if (newSps != null) sps = newSps');
    const start = sender.slice(sender.indexOf('private fun startEncoder()'), sender.indexOf('private fun scaledFeed'));
    expect(start).toContain('clearQueueLocked()\n      sps = null\n      pps = null');
  });

  it('receiver falls back when frames arrive but none decode; rotation refits only', () => {
    expect(receiver).toContain('private var lastQueuedAt = 0L');
    expect(receiver).toContain('if (queued && (nalType == 1 || nalType == 5)) lastQueuedAt = System.currentTimeMillis()');
    expect(receiver).toContain('System.currentTimeMillis() - lastQueuedAt > 3000');
    expect(receiver).toContain('markLost("Camera 2 picture stopped", session)'); // issue 36 session-guarded
    const header = receiver.slice(receiver.indexOf('val sizeChanged'), receiver.indexOf('if (type != CameraFeedWire.FRAME)'));
    expect(header).toContain('if (rotationChanged && !sizeChanged && connected)');
    expect(header.indexOf('rotationChanged && !sizeChanged'))
      .toBeLessThan(header.indexOf('if (sizeChanged)'));
    // The decoder release lives only in the size-changed branch.
    expect(header.slice(header.indexOf('if (sizeChanged)'))).toContain('releaseDecoder()');
  });

  it('highlights overflow retry grows to the cap and cannot throw out', () => {
    expect(highlights).toContain('buf = ByteBuffer.allocate(32 * 1024 * 1024)');
    expect(highlights).toContain('try { ex.readSampleData(buf, 0) } catch (_: java.nio.BufferOverflowException) { 0 }');
    expect(highlights).not.toContain('minOf(buf.capacity() * 2, 32 * 1024 * 1024)');
  });

  it('absent format keys keep the known values; lying sample sizes skip', () => {
    expect(audio).toContain('private var inEncoding = AudioFormat.ENCODING_PCM_16BIT');
    expect(audio).toContain('inEncoding\n      }');
    expect(audio).toContain('inEncoding = encoding');
    expect(ball).toContain('else stride');
    expect(ball).toContain('else colorFormat');
    expect(ball).not.toContain('KEY_STRIDE)) outFormat.getInteger(MediaFormat.KEY_STRIDE) else width');
    for (const src of [audio, ball]) {
      expect(src).toContain('catch (_: java.nio.BufferOverflowException)');
      expect(src).toContain('skippedOversize = true');
    }
  });

  it('attachOverlay drops the feed claim before addFilter can throw', () => {
    const attach = view.slice(view.indexOf('private fun attachOverlay'), view.indexOf('private fun graphicInsertIndex'));
    expect(attach.indexOf('gl.clearFilters()')).toBeLessThan(attach.indexOf('feedInChain = false'));
    expect(attach.indexOf('feedFilter = null')).toBeLessThan(attach.indexOf('gl.addFilter(tap)'));
  });
});
