/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Pass 44A (recording/native): fresh permutations in the native lane.
 *
 * File audio: the resampler's drop jumped past its carry buffer at
 * 192 kHz (step 4.35 — drop 513 of 512 frames) and copyInto threw
 * mid-clip; a null decoder input/output buffer or malformed
 * offset/size truncated the clip and reported it ended; a format
 * value stored as another numeric type threw out of setFormat; 8-bit
 * and 32-bit PCM were read as 16-bit (double/half-speed noise).
 * Sender: an outputFormat/csd throw or a getOutputBuffer throw
 * killed the drain thread with the encoder claimed (the 43A frozen
 * feed, one branch over); a send loop retired while connecting still
 * wrote its header, restarted the encoder and reported sending after
 * toggle-off; one camera whose characteristics throw blocked the
 * whole open; the front-only fallback used the back rotation
 * formula. Receiver: a SecurityException from bind killed the accept
 * thread with running claimed; frames before any header claimed
 * connected at 0x0 and retried a doomed configure per frame; decoder
 * output death was swallowed with decoderConfigured still true
 * (frozen picture, watchdog reading health), and a format change
 * ended the drain leaving the rendered frame unshown. Wire: an
 * 8192x8192 header passed the side bound (supersedes the 43A pin —
 * now 4096 a side plus an area cap). Highlights: an orientation
 * hint outside 0/90/180/270 threw on every cut; csd/mime type throws
 * escaped compatible() in the format ranking; segment times near
 * Long.MAX_VALUE overflowed negative; a sample past the 32 MB buffer
 * cap threw and killed the cut instead of being skipped. Module: a
 * short segment entry or a pathless part rejected the whole join.
 * Logo: an unbounded data URI OOMed past the Exception catch, a
 * percent-escaped file path never opened, same-millisecond cleans
 * overwrote each other. Grade/tap: release() deleted the GL program
 * on whatever context was current — possibly a live program of the
 * new context; the blank sample ignored the viewport origin and a
 * too-small viewport left a stale blankWhite verdict. View: one
 * destination's start throw stopped the other destination's live,
 * and the same URL in both slots fought itself; an unknown
 * screen-way restarted the preview; the lens watch judged by a
 * replaced filter's stale blankWhite; NaN grade values were stored;
 * an exposure range with min > max threw inside coerceIn. Ball
 * speed: width/height/duration stored as another numeric type
 * rejected the whole measurement, and an oversize sample truncated
 * the series. Camera 2 view: the preview post's transform/start
 * throws crashed main (postMainOrInline only guards the post).
 *
 * Left as residuals: sync stopRecording on main in stopLive, a
 * genuinely uniform white scene still reading as a dead lens, the
 * front-camera preview mirror (rotation fixed, mirroring unjudged).
 *
 * Audited clean this pass: CleanRecorder piece/muxer/timeline/
 * thermal paths, CleanTapFilter missed-frame/EGL restore, receiver
 * bind/accept/watchdog beyond the above, sender queue/adapt,
 * recording watchdog/restart, lens candidate walk, surface
 * destroy/return, release ordering, ScorePainter canvas balance.
 * Native code cannot compile in this repo's tests, so the
 * invariants are pinned here like earlier passes.
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
const dir = 'modules/live-studio/android/src/main/java/expo/modules/livestudio/';
const fileAudio = read(dir + 'FileAudioFeed.kt');
const sender = read(dir + 'CameraFeedSender.kt');
const receiver = read(dir + 'CameraFeedReceiver.kt');
const wire = read(dir + 'CameraFeedWire.kt');
const highlights = read(dir + 'Highlights.kt');
const moduleKt = read(dir + 'LiveStudioModule.kt');
const logo = read(dir + 'LogoBg.kt');
const grade = read(dir + 'GradeFilterRender.kt');
const tap = read(dir + 'CleanTapFilter.kt');
const view = read(dir + 'LiveStudioView.kt');
const ball = read(dir + 'BallSpeedDetect.kt');
const feedView = read(dir + 'CameraFeedView.kt');

describe('pass 44A recording/native', () => {
  it('the resampler drop cannot jump past its carry buffer', () => {
    expect(fileAudio).toContain('val drop = minOf(readPos.toInt(), carryFrames)');
    expect(fileAudio).not.toContain('val drop = readPos.toInt()');
  });

  it('file-audio decoder buffers and formats are guarded', () => {
    expect(fileAudio).not.toContain('getInputBuffer(inIndex)!!');
    expect(fileAudio).not.toContain('getOutputBuffer(outIndex)!!');
    expect(fileAudio).toContain('info.offset.toLong() + info.size.toLong() <= outBuf.capacity()');
    expect(fileAudio).toContain('try { setFormatInner(format) } catch (_: Exception) {}');
    expect(fileAudio).toContain('ENCODING_PCM_8BIT');
    expect(fileAudio).toContain('ENCODING_PCM_32BIT');
  });

  it('the sender drain survives format and buffer throws', () => {
    const drain = sender.slice(sender.indexOf('private fun drainEncoder'), sender.indexOf('private fun enqueue'));
    expect(drain).toContain('try {\n          val format = codec.outputFormat');
    expect(drain).toContain('} catch (_: Exception) {\n        // getOutputBuffer/enqueue');
  });

  it('a send loop retired while connecting does not restart the encoder', () => {
    const stream = sender.slice(sender.indexOf('private fun streamTo'));
    // LAN connect checks the generation before pumping; the pump
    // (shared with the internet road) owns the encoder restart.
    expect(stream.indexOf('sendGeneration.get() != generation) return')).toBeLessThan(
      stream.indexOf('pumpFrames(generation'),
    );
    const pump = sender.slice(sender.indexOf('private fun pumpFrames'));
    expect(pump.indexOf('recordBytes(CameraFeedWire.HEADER')).toBeLessThan(
      pump.indexOf('postCamera { restartSession(previewOnly = false) }'),
    );
    expect(sender).toContain('sensorFacing == CameraCharacteristics.LENS_FACING_FRONT');
    // Superseded in 45A: rotation is normalised to quarter turns
    // (a -90/45 HAL value produced a header the receiver rejects).
    expect(sender).toContain('sensorOrientation + degrees');
    expect(sender).toContain('Math.round(raw / 90f) * 90');
  });

  it('receiver bind, pre-header frames and decoder output death', () => {
    expect(receiver).toContain('var bindFailure: Exception? = null');
    const loop = receiver.slice(receiver.indexOf('private fun readLoop'));
    expect(loop.indexOf('if (feedWidth <= 0 || feedHeight <= 0) return')).toBeLessThan(
      loop.indexOf('if (!connected && queued && nalType == 5 && sps != null && pps != null) {'),
    );
    expect(receiver).toContain('if (!drainOutput(codec))');
    expect(receiver).toContain('if (outIndex == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) continue');
    expect(wire).toContain('w.toLong() * h.toLong() > 4096L * 2160L');
  });

  it('highlights guards rotation, format types, times and oversize samples', () => {
    expect(highlights).toContain('if (rotation == 0 || rotation == 90 || rotation == 180 || rotation == 270)');
    expect(highlights).toContain('private fun mimeOf(format: MediaFormat)');
    expect(highlights).toContain('private fun clampSegmentMs(ms: Long)');
    expect(highlights).toContain('if (sampleBytes > 32L * 1024 * 1024)');
    expect(highlights).not.toContain('if (buf.capacity() >= 32 * 1024 * 1024) throw overflow');
  });

  it('module entry points drop malformed entries instead of rejecting', () => {
    expect(moduleKt).toContain('segments.filter { it.size >= 2 && it[0].isFinite() && it[1].isFinite() }');
    expect(moduleKt).toContain('parts.mapNotNull { p ->');
    expect(moduleKt).toContain('(p["path"] as? String)');
    expect(moduleKt).toContain('val nicName = try { nic.name ?: "" }');
  });

  it('logo decode is bounded and paths are decoded', () => {
    expect(logo).toContain('base64.length > 24 * 1024 * 1024');
    expect(logo).toContain('android.net.Uri.parse(uri).path');
    expect(logo).toContain('System.nanoTime()');
  });

  it('GL programs are only deleted on their own context', () => {
    expect(grade).toContain('initContext == currentContext');
    expect(tap).toContain('initContext == currentContext');
    expect(grade).toContain('viewport[0] + px - 8');
    const sample = grade.slice(grade.indexOf('private fun sampleBlank'));
    expect(sample.indexOf('blankWhite = false')).toBeLessThan(sample.indexOf('var allBlank = true'));
  });

  it('one destination failing does not stop the other live', () => {
    const live = view.slice(view.indexOf('private fun startLive'), view.indexOf('private fun stopLive'));
    expect(live).toContain('distinctBy { it.value }');
    expect(live).toContain('var startedAny = false');
    expect(live).toContain('if (!startedAny) throw');
    expect(view).toContain('if (value != "portrait" && value != "landscape") return');
    expect(view).toContain('val blank = gradeFilter.blankWhite');
    expect(view).not.toContain('gradeFilter.blankWhite || watchFilter.blankWhite');
    expect(view).toContain('if (v.isFinite()) v.coerceIn(lo, hi) else previous');
    expect(view).toContain('if (min <= max) exposureCompensation.coerceIn(min, max)');
  });

  it('ball-speed format reads degrade to an empty series', () => {
    expect(ball).toContain('catch (_: Exception) { continue }');
    expect(ball).toContain('extractor.sampleSize > buffer.capacity()');
  });

  it('the Camera 2 preview post guards its own body', () => {
    const status = feedView.slice(feedView.indexOf('override fun onStatus'));
    expect(status).toContain('try {\n            // The camera is open now');
    expect(status.indexOf('try {')).toBeLessThan(status.indexOf('startSendingNow()'));
  });
});
