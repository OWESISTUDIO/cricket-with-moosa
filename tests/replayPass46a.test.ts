/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Pass 46A (recording/native): fresh permutations in the native lane,
 * residuals from 44A/45A first.
 *
 * Compile breaks (the big ones): 45A extracted handleFrame from the
 * receiver's read loop and left a `continue` in it — outside any loop,
 * so the module did not compile; and acceptFailed was declared inside
 * the accept thread's try but read in its finally, also uncompilable.
 * Neither pin could see it (native code does not compile in these
 * tests); a direct kotlinc run over the module now passes clean.
 *
 * Residuals: stopLive stopped the recording synchronously on main —
 * the muxer drain froze the End Live tap (the replay tap's ANR, one
 * caller over); it drains async now, ordering preserved (stream stops
 * while the piece drains, Pedro leaves encoders up while recording,
 * pieceClosed is posted before teardown so a quick relive is safe
 * either side of it; surfaceDestroyed/release still stop sync after,
 * bound-safe). A uniform white scene read as a dead lens at
 * mean >244/std <5: now near-exact neutral white only (mean >250,
 * std <2.5, channel spread <=4) — a sightscreen/sky carries a cast
 * and varies; a scene clipped to exact neutral 255 everywhere is
 * still indistinguishable from the dead texture. Front mirror: the
 * Camera 2 sender's front-only fallback now mirrors its TextureView
 * preview (preview-only; the encoded feed stays unmirrored). The main
 * camera's front preview still cannot mirror — Pedro's preview flip
 * mirrors the whole composited picture (scoreboard text backwards)
 * and its camera flip would mirror stream and recording too — so it
 * stays WYSIWYG broadcast, deliberately.
 *
 * Fresh: sender mid-stream encoder death held the socket reporting
 * "sending" forever (only connect-time no-frames reconnected);
 * sensor facing/orientation were plain vars read across threads.
 * Receiver: a new connection kept the previous sender's SPS/PPS (same
 * size header read unchanged, decoder configured for the wrong
 * picture); fps stats counted SPS/PPS/SEI as frames. File audio: one
 * track's format/mime throw failed the whole clip (BallSpeed twin).
 * CleanRecorder: pending pre-muxer samples were count-capped only —
 * 600 frames at 1080p sizes held hundreds of MB (OOM is an Error);
 * now byte-capped too, head kept. Module: a LAN name/address read
 * throwing aborted the scan (per-interface guard's twin).
 *
 * Audited clean this pass: wire split/reader, tap EGL restore,
 * highlights cut/join, ball-speed grid, logo clean, grade/tap GL
 * guards, lens watch walk, replay/ad player guards.
 * Native code cannot compile in this repo's tests, so the
 * invariants are pinned here like earlier passes.
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
const dir = 'modules/live-studio/android/src/main/java/expo/modules/livestudio/';
const receiver = read(dir + 'CameraFeedReceiver.kt');
const sender = read(dir + 'CameraFeedSender.kt');
const view = read(dir + 'LiveStudioView.kt');
const grade = read(dir + 'GradeFilterRender.kt');
const fileAudio = read(dir + 'FileAudioFeed.kt');
const recorder = read(dir + 'CleanRecorder.kt');
const moduleKt = read(dir + 'LiveStudioModule.kt');

describe('pass 46A recording/native', () => {
  it('receiver compiles: no loop-less continue, acceptFailed hoisted', () => {
    const handle = receiver.slice(receiver.indexOf('private fun handleFrame'), receiver.indexOf('private fun queueFrame'));
    expect(handle).not.toContain('\n        continue');
    expect(handle).toContain('if (!configureDecoder()) {');
    const thread = receiver.slice(receiver.indexOf('val thread = Thread({'));
    expect(thread.indexOf('var acceptFailed = false')).toBeLessThan(thread.indexOf('try {'));
    expect(receiver.split('var acceptFailed').length - 1).toBe(1);
  });

  it('stopLive drains the recording async, teardown stays sync', () => {
    const stopLive = view.slice(view.indexOf('private fun stopLive()'), view.indexOf('override fun surfaceCreated'));
    expect(stopLive).toContain('if (!recordOnly) try { stopRecordingAsync() }');
    expect(stopLive).not.toContain('try { stopRecording() }');
    // surfaceDestroyed/release still close the piece before preview stops.
    expect(view.split('try { stopRecording() }').length - 1).toBe(2);
  });

  it('blank-white verdict needs near-exact neutral white', () => {
    expect(grade).toContain('mean > 250.0 && std < 2.5 && spread <= 4.0');
    expect(grade).not.toContain('mean > 244.0');
  });

  it('front-only sender mirrors preview only; sensor fields volatile', () => {
    expect(sender).toContain('@Volatile private var sensorFacing');
    expect(sender).toContain('@Volatile private var sensorOrientation');
    const transform = sender.slice(sender.indexOf('fun previewTransform'));
    expect(transform).toContain('matrix.postScale(-1f, 1f, viewWidth / 2f, viewHeight / 2f)');
    expect(transform.indexOf('postRotate')).toBeLessThan(transform.indexOf('postScale(-1f'));
  });

  it('sender reconnects on mid-stream frame stall', () => {
    expect(sender).toContain('System.currentTimeMillis() - lastFrameSentAt > 5000');
    expect(sender).toContain('lastFrameSentAt = System.currentTimeMillis()');
    expect(sender).not.toContain('framesSent');
  });

  it('receiver drops stale parameter sets per connection; fps counts picture NALs', () => {
    const loop = receiver.slice(receiver.indexOf('private fun readLoop'));
    expect(loop).toContain('sps = null');
    expect(loop).toContain('pps = null');
    expect(receiver).toContain('if (nalType == 1 || nalType == 5) framesInWindow++');
  });

  it('file audio track scan is per-track guarded', () => {
    expect(fileAudio).toContain('opened.getTrackFormat(i).getString(MediaFormat.KEY_MIME)');
    const scan = fileAudio.slice(fileAudio.indexOf('for (i in 0 until opened.trackCount)'));
    expect(scan.slice(0, 400)).toContain('catch (_: Exception)');
  });

  it('clean recorder pending samples are byte-capped', () => {
    expect(recorder).toContain('pendingBytes + info.size <= 32L * 1024 * 1024');
    expect(recorder).toContain('pendingBytes += info.size');
    // Only clearPendingLocked itself clears the list directly.
    expect(recorder.split('pendingSamples.clear()').length - 1).toBe(1);
  });

  it('LAN scan guards per-address reads', () => {
    expect(moduleKt).toContain('val host = try {');
    expect(moduleKt).toContain('val nicName = try { nic.name');
  });
});
