/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Pass 45A (recording/native): fresh permutations in the native lane.
 *
 * Camera 2 feed (the big one): Android's AVC encoder output and its
 * csd-0/csd-1 are Annex-B — start-code-prefixed NALs, SPS+PPS+IDR in
 * one buffer — but the wire promises bare NALs. Sent as-is, nalType
 * read the start code's 0: SPS/PPS were never cached, the receiver
 * never configured a decoder, keyframes read as expendable in the
 * sender queue, and Camera 2 stayed black while connected. Both ends
 * now split Annex-B (receiver too, for an older sender build).
 * Sender neighbours: a HAL rotation of -90/45 produced a header the
 * receiver rejects; an invalid endpoint reconnect-looped forever; a
 * retired loop's finally cleared the new session's queue. Receiver:
 * a non-IOException from accept died silently; the bind handover
 * keyed on running, so stop+start installed the retired listener.
 * File audio: an oversize input sample truncated the clip (the
 * BallSpeed twin); 24-bit packed PCM read as 16-bit noise. Ball
 * speed: a throwing track format/mime and output-format stride/
 * colour type rejected/truncated the measurement; pts near
 * Long.MAX_VALUE overflowed the sample loop endless. Highlights:
 * raw getString(KEY_MIME) in isReadable/footage/probe/cut killed
 * cuts on a mime stored as another type; requested-length sum
 * overflowed. Module: nested segment values class-cast-threw the
 * whole join; one throwing NIC aborted the LAN scan. Grade/tap:
 * location reads after createProgram were unguarded, re-init kept a
 * stale blankWhite, grade values were plain vars across threads,
 * and tap release() deleted ScreenRender's program on any context.
 * Logo/overlay/sponsor/painter decodes: a decoder ignoring
 * inSampleSize handed back full size (OOM is an Error); overlay/
 * sponsor/painter file paths kept %20 escapes; a default: logo key
 * could walk out of assets with ../. View: postMainOrInline ignored
 * Handler.post returning false; an out-of-range feed port stayed
 * claimed. Painters: NaN geometry, unbounded names (quadratic fit).
 * CleanRecorder: a malformed pending sample size OOMed uncounted.
 *
 * Left as residuals: sync stopRecording on main in stopLive, a
 * genuinely uniform white scene still reading as a dead lens, the
 * front-camera preview mirror.
 *
 * Audited clean this pass: CleanRecorder piece/muxer/timeline,
 * replay/ad player guards, lens candidate walk, stream watchdog,
 * thermal steps, ScorePainter layouts, surface destroy/return.
 * Native code cannot compile in this repo's tests, so the
 * invariants are pinned here like earlier passes.
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
const dir = 'modules/live-studio/android/src/main/java/expo/modules/livestudio/';
const wire = read(dir + 'CameraFeedWire.kt');
const sender = read(dir + 'CameraFeedSender.kt');
const receiver = read(dir + 'CameraFeedReceiver.kt');
const fileAudio = read(dir + 'FileAudioFeed.kt');
const ball = read(dir + 'BallSpeedDetect.kt');
const highlights = read(dir + 'Highlights.kt');
const moduleKt = read(dir + 'LiveStudioModule.kt');
const grade = read(dir + 'GradeFilterRender.kt');
const tap = read(dir + 'CleanTapFilter.kt');
const logo = read(dir + 'LogoBg.kt');
const recorder = read(dir + 'CleanRecorder.kt');
const view = read(dir + 'LiveStudioView.kt');
const feedView = read(dir + 'CameraFeedView.kt');
const score = read(dir + 'ScorePainter.kt');
const lane = read(dir + 'LanePainter.kt');
const moment = read(dir + 'MomentPainter.kt');

describe('pass 45A recording/native', () => {
  it('Annex-B access units are split into bare NALs at both ends', () => {
    expect(wire).toContain('fun splitAnnexB(data: ByteArray): List<ByteArray>');
    expect(sender).toContain('CameraFeedWire.splitAnnexB(bytes)');
    expect(sender).toContain('splitAnnexB(ByteArray(csd0.remaining())');
    expect(receiver).toContain('for (nal in CameraFeedWire.splitAnnexB(payload))');
    expect(receiver).toContain('private fun handleFrame(payload: ByteArray)');
    // Keyframes/parameter sets are recognised by real NAL type now.
    expect(sender).toContain('enqueue(nal, keep = isKey || type == 5, codec)'); // 51A: identity-carrying call
  });

  it('sender rotation, endpoint and retired-loop queue', () => {
    expect(sender).toContain('Math.round(raw / 90f) * 90');
    expect(sender).toContain('host.isBlank() || port !in 1..65535');
    expect(sender).toContain('if (sendGeneration.get() == generation) synchronized(sendQueue) { clearQueueLocked() }');
  });

  it('receiver accept and bind handover guards', () => {
    const accept = receiver.slice(receiver.indexOf('listener.accept()'));
    expect(accept).toContain('} catch (_: Exception) {');
    expect(receiver).toContain('generation == startGeneration) {');
  });

  it('file audio oversize input and 24-bit PCM', () => {
    expect(fileAudio).toContain('extractor.sampleSize > inBuf.capacity()');
    expect(fileAudio).toContain('twentyFourBitPcm = encoding == 21');
    expect(fileAudio).toContain('twentyFourBitPcm -> 3');
  });

  it('ball-speed track/output format guards and pts clamp', () => {
    expect(ball).toContain('val f = try { extractor.getTrackFormat(i) } catch (_: Exception) { continue }');
    expect(ball).toContain('Long.MAX_VALUE / 4');
    const fmt = ball.slice(ball.indexOf('INFO_OUTPUT_FORMAT_CHANGED'));
    expect(fmt).toContain('try {');
  });

  it('highlights mime reads go through mimeOf', () => {
    // Only mimeOf itself may read it raw.
    expect(highlights.split('getString(MediaFormat.KEY_MIME)').length - 1).toBe(1);
    expect(highlights).toContain('clampSegmentMs(it.second) - clampSegmentMs(it.first)');
  });

  it('module nested segments and LAN scan guards', () => {
    expect(moduleKt).toContain('(pair.getOrNull(0) as? Number)?.toDouble()?.takeIf { it.isFinite() }?.toLong()');
    expect(moduleKt).not.toContain('as? List<List<Double>>');
    expect(moduleKt).toContain('val addresses = try {');
  });

  it('grade/tap GL context and blank-state guards', () => {
    expect(grade).toContain('@Volatile private var brightness');
    const init = grade.slice(grade.indexOf('override fun initGlFilter'), grade.indexOf('framesDrawn'));
    expect(init).toContain('blankWhite = false');
    expect(init).toContain('glDeleteProgram(program)');
    expect(tap).toContain('initContext === releaseContext');
  });

  it('decoded bitmaps are capped and paths decoded', () => {
    expect(logo).toContain('maxOf(decoded.width, decoded.height) > MAX_SIDE * 2');
    expect(view).toContain('maxOf(decoded.width, decoded.height) > maxDim * 2');
    expect(score).toContain('maxOf(decoded.width, decoded.height) > 2048');
    expect(view).toContain('key.all { it.isLetterOrDigit()');
    expect(score).toContain('android.net.Uri.parse(path).path');
  });

  it('post-false runs inline; feed port claim bounded', () => {
    expect(view).toContain('val posted = try { main.post(block) } catch (_: Exception) { false }');
    expect(feedView).toContain('val posted = try { main.post(block) } catch (_: Exception) { false }');
    expect(view).toContain('feedListenPort = if (port in 1..65535) port else 0');
  });

  it('painters clamp non-finite geometry and cap names', () => {
    expect(lane).toContain('lane.name.take(60)');
    expect(moment).toContain('f.sub.take(80)');
    expect(score).toContain('if (!maxWidth.isFinite() || maxWidth <= 0f) return ""');
  });

  it('clean recorder pending sample size is bounded', () => {
    expect(recorder).toContain('info.size > 32 * 1024 * 1024');
  });
});
