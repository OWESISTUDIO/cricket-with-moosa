/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Pass 48A (recording/native): fresh permutations in the native lane.
 * Baseline kotlinc over the whole module was clean (0 errors) before
 * this pass and is clean after it; no APK built.
 *
 * Receiver: 47A made the connected claim picture-only, but the
 * watchdog/silence clocks still fed on ANY NAL — SPS/PPS/SEI spam
 * from a sender that stopped sending pictures kept a frozen feed
 * "connected" forever and held the socket against the restarted
 * Camera 2. Picture NALs only now. The feed size also survived a
 * connection: frames before the new header claimed connected fitted
 * to the previous sender's picture and configured at its size — the
 * size resets per connection. Neighbours: drainOutput spun unbounded
 * holding decoderLock (stop() blocked behind it); a doomed decoder
 * configure retried create+release on every frame (throttled now).
 *
 * Ball speed: the first video track won even when this phone had no
 * decoder for it, or stored its size as another numeric type — the
 * FileAudioFeed rule from 47A, one file over. First decodable track
 * wins, per-track size guards skip instead of returning empty.
 * Highlights: isReadable judged only the first video track; an empty
 * shell ahead of the track holding the picture read as dead and the
 * piece was dropped from the cut. Any track holding samples counts.
 *
 * Sender: the queue was count-capped only — 90 keyframes (never
 * dropped) held tens of MB on a weak link; byte-capped too, with the
 * accounting kept at every add/remove/poll/shed/clear. A NAL past
 * the receiver's 8 MB record cap desynced the wire into a reconnect
 * loop; dropped at enqueue instead. An odd preview size at/below
 * every encoder rung scaled to itself and AVC refused all attempts;
 * the even twin is a rung now.
 *
 * GL/painters: the tap's glGetError drain was unbounded (a context
 * answering an error forever froze stream+preview); the grade
 * filter's first blank sample read the previous surface's framebuffer
 * before this picture's first frame landed; celebration/stinger
 * label+sub ran off both edges (the moment sub-line's shape).
 * Camera 2 view: host/port props landed after release.
 *
 * Audited clean this pass: wire split/reader bounds, logo clean,
 * clean piece timeline/rebase, module LAN/segment guards, lane
 * painter fit, ad/replay player guards in the view.
 * Native code cannot compile in this repo's tests, so the
 * invariants are pinned here like earlier passes.
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
const dir = 'modules/live-studio/android/src/main/java/expo/modules/livestudio/';
const receiver = read(dir + 'CameraFeedReceiver.kt');
const sender = read(dir + 'CameraFeedSender.kt');
const feedView = read(dir + 'CameraFeedView.kt');
const ball = read(dir + 'BallSpeedDetect.kt');
const highlights = read(dir + 'Highlights.kt');
const tap = read(dir + 'CleanTapFilter.kt');
const grade = read(dir + 'GradeFilterRender.kt');
const painter = read(dir + 'ScorePainter.kt');

describe('pass 48A recording/native', () => {
  it('receiver watchdog feeds on picture NALs only; size resets per connection', () => {
    const handle = receiver.slice(receiver.indexOf('private fun handleFrame'), receiver.indexOf('private fun queueFrame'));
    expect(handle).toContain('if (nalType == 1 || nalType == 5) {');
    expect(handle.indexOf('lastFrameAt = now')).toBeGreaterThan(handle.indexOf('if (nalType == 1 || nalType == 5) {'));
    // No unconditional lastFrameAt stamp remains in handleFrame.
    expect(handle.split('lastFrameAt = now').length - 1).toBe(1);
    // Issue 36: the reset moved to claimFeedSession (first record of
    // the owning session), so a reconnecting socket cannot wipe the
    // other road's live picture before sending a byte.
    const claim = receiver.slice(receiver.indexOf('private fun claimFeedSession'), receiver.indexOf('fun attachSurface'));
    expect(claim).toContain('feedWidth = 0');
    expect(claim).toContain('feedHeight = 0');
    expect(claim).toContain('feedRotation = 0');
  });

  it('receiver drain is bounded; configure failures throttle', () => {
    expect(receiver).toContain('while (drained++ < 64)');
    expect(receiver).toContain('lastConfigureFailAt = System.currentTimeMillis()');
    expect(receiver).toContain('System.currentTimeMillis() - lastConfigureFailAt < 500');
  });

  it('ball speed picks the first decodable video track', () => {
    expect(ball).toContain('findDecoderForFormat(f) != null');
    expect(ball).toContain('candidates.sortedByDescending');
    expect(ball).toContain('val w = try { f.getInteger(MediaFormat.KEY_WIDTH) } catch (_: Exception) { continue }');
    expect(ball).not.toContain('if (track < 0 || format == null) return emptyList()');
  });

  it('highlights readability accepts any video track holding samples', () => {
    const readable = highlights.slice(highlights.indexOf('fun isReadable'), highlights.indexOf('fun durationMs'));
    expect(readable).toContain('if (ex.sampleTrackIndex == i) return true');
    expect(readable).toContain('ex.unselectTrack(i)');
    expect(readable).not.toContain('firstOrNull');
  });

  it('sender queue is byte-capped with accounting at every mutation', () => {
    expect(sender).toContain('queueBytes + frame.size > 8L * 1024 * 1024');
    expect(sender).toContain('queueBytes += frame.size');
    expect(sender).toContain('sendQueue.pollFirst()?.also { queueBytes -= it.size }');
    // Only clearQueueLocked clears the queue directly.
    expect(sender.split('sendQueue.clear()').length - 1).toBe(1);
    expect(sender).toContain('if (frame.size + 1 > 8 * 1024 * 1024) {'); // 51A: oversize IDR breaks chain first
    expect(sender).toContain('val evenPreview = maxOf(2, previewWidth / 2 * 2)');
  });

  it('tap error drain bounded; grade first sample waits for real frames', () => {
    expect(tap).toContain('while (drained++ < 32 && GLES20.glGetError()');
    expect(grade).toContain('sampleCountdown = 20');
    expect(grade).not.toContain('sampleCountdown = 0');
  });

  it('celebration/stinger text shrinks to the frame; feed props guard release', () => {
    expect(painter).toContain('canvas.drawText(fit(s.label, w * 0.94f)');
    expect(painter).toContain('canvas.drawText(fit(c.label, w * 0.94f)');
    expect(painter).toContain('canvas.drawText(fit(c.sub, w * 0.94f)');
    const host = feedView.slice(feedView.indexOf('fun setHost'), feedView.indexOf('fun setPort'));
    expect(host).toContain('if (released) return');
    const port = feedView.slice(feedView.indexOf('fun setPort'), feedView.indexOf('fun setSending'));
    expect(port).toContain('if (released) return');
  });
});
