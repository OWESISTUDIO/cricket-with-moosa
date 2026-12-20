/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * FAISAL: graphics/ads must NOT appear in a replay, but the live action from
 * that duration must be in it at its true timing — a wicket taken during a
 * sponsor ad replays as the wicket. The native half cannot be compiled in
 * this repo's tests, so the timeline invariants are pinned here; the cut
 * maths itself is tested for real in clips.test.ts.
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
const view = read('modules/live-studio/android/src/main/java/expo/modules/livestudio/LiveStudioView.kt');
const clean = read('modules/live-studio/android/src/main/java/expo/modules/livestudio/CleanRecorder.kt');
const tap = read('modules/live-studio/android/src/main/java/expo/modules/livestudio/CleanTapFilter.kt');
const controller = read('modules/live-studio/android/src/main/java/expo/modules/livestudio/CleanOnlyRecordController.kt');

describe('clean recording runs straight through ads and graphics', () => {
  it('the tap is first in the GL chain, under feed, grades, ad, replay and scoreboard', () => {
    // Pedro's setFilter replaces only index 0, so attachOverlay must clear
    // the chain first or every lens switch appends another grade+scoreboard.
    expect(view).toContain('gl.clearFilters()');
    expect(view.indexOf('gl.clearFilters()')).toBeLessThan(view.indexOf('gl.addFilter(tap)'));
    expect(view.indexOf('gl.addFilter(tap)')).toBeLessThan(view.indexOf('gl.addFilter(overlayFilter)'));
    expect(view).not.toContain('gl.setFilter(tap)');
    expect(tap).toContain('first.previousTexId = previousTexId');
  });

  it('nothing pauses the recording for an ad, graphic or replay', () => {
    expect(view).not.toContain('pauseRecord');
    expect(view).not.toContain('resumeRecord');
  });
});

describe('piece timestamps stand for the file timeline', () => {
  it('the piece is stamped where its encoder actually started, not before preparation', () => {
    const started = view.indexOf('camera.startRecord(path, null as RecordController.Listener?)');
    const stamped = view.indexOf('recordStart = cleanRecorder.pieceStartMs()');
    expect(started).toBeGreaterThan(-1);
    expect(stamped).toBeGreaterThan(started);
    expect(clean).toContain('pieceStartWallMs = System.currentTimeMillis()');
  });

  it('a piece ends at its last muxed frame, not when the muxer finished draining', () => {
    expect(clean).toContain('lastVideoFrameWallMs = System.currentTimeMillis()');
    expect(clean).toContain('val end = if (lastVideoFrameWallMs > pieceStartWallMs) lastVideoFrameWallMs else pieceStartWallMs');
  });
});

describe('recording piece cannot be poisoned at start, mid-piece, or by storage (2026-12-15 audit)', () => {
  it('samples are accepted only after the piece timeline is stamped', () => {
    // Audio arriving during encoder preparation used to be rebased against
    // the previous piece (or a zero start), poisoning the muxer timeline.
    expect(clean).toContain('private var accepting = false');
    expect(clean.indexOf('accepting = false')).toBeLessThan(clean.indexOf('val m = MediaMuxer(path'));
    expect(clean.indexOf('pieceStartWallMs = System.currentTimeMillis()')).toBeLessThan(
      clean.indexOf('accepting = true'),
    );
    expect(clean).toContain('if (!accepting || generation != pieceGeneration) return');
  });

  it('an encoder restarting inside a piece is re-anchored to wall-clock', () => {
    // Live off/on while record-only, mic restart, lens reopen: PTS restarts
    // near zero and the old clamp crawled the track forward 1ms per frame.
    expect(clean).toContain('val restarted = pts <= last - 500_000L');
    expect(clean).toContain('val resumedAfterPause = elapsedUs - pts > 2_000_000L && arrivalGapUs > 2_000_000L');
    expect(clean).toContain('val jumpedAhead = pts - elapsedUs > 2_000_000L');
  });

  it('the muxer waits a grace for the audio format, then starts video-only', () => {
    // Instant video-only start made pieces silent whenever the stream audio
    // encoder reported its format a beat after the recording encoder; no
    // wait at all was the mic-off empty-file bug. Bounded grace is both —
    // 1.5s, because a weak phone's audio format can land well past 400ms
    // and expiring early made the whole piece silently video-only.
    expect(clean).toContain('main.postDelayed(grace, 1_500)');
    expect(clean).toContain('if (muxer === graceMuxer && !muxerStarted) {');
    // A stop inside the grace flushes buffered samples instead of losing the piece.
    expect(clean).toContain('if (!muxerStarted && videoTrack >= 0 && pendingSamples.isNotEmpty())');
  });

  it('storage death fails the piece honestly instead of reporting a finished file', () => {
    expect(clean).toContain('not enough storage left to record');
    expect(clean).toContain('++consecutiveVideoWriteFailures >= 30');
    expect(clean).toContain('recording could not be written (storage full?)');
  });

  it('the watchdog counts only frames the muxer actually accepted', () => {
    expect(clean).toContain('if (writeSample(false, buffer, rebase(info, isAudio = false))) {');
  });

  it('a late audio format restarts the piece with sound instead of silent video-only', () => {
    expect(clean).toContain('recording sound started late; restarting recording with sound');
    // The stored format survives encoder stops (same AAC config every
    // prepare), so the recovery piece adds its audio track at once and
    // the late-format recovery cannot loop.
    expect(clean).not.toContain('audioFormat = null');
  });

  it('the encoder fallback ladder continues below 540p/480p stream rungs', () => {
    expect(clean).toContain('Triple(854, 480, minOf(cfg.fps, 30))');
    expect(clean).toContain('Triple(640, 360, minOf(cfg.fps, 30))');
  });

  it('a delayed failure report cannot fail the successor piece (pass 14)', () => {
    // failPiece used to capture whatever piece was active when the report
    // landed and always fire onFailed: a watchdog/late-format/tap failure
    // for a piece that had already closed for a replay closed (or
    // bannered over) its healthy successor, and its boolean flag — reset
    // at the successor's start — could be consumed by the stale report,
    // leaving the successor's real failure unstoppable and unreported.
    expect(clean).toContain('fun failPiece(reason: String, expectedPath: String)');
    expect(clean).toContain('if (durationMs >= 0L) try { onFailed?.invoke(reason, durationMs) } catch (_: Exception) {}');
    expect(clean).toContain('private val failedGeneration = AtomicInteger(-1)');
    expect(clean).not.toContain('AtomicBoolean');
    // Every caller names the piece it observed failing.
    expect(view).toContain('cleanRecorder.failPiece("recording encoder produced no video frames", watchdogPath)');
    expect(view).toContain('if (cleanRecorder.currentPath() != watchdogPath) return@Runnable');
    // Pass 15: the tap's encoder check + piece naming are atomic in the
    // recorder; reading currentPath() after a separate check could name
    // the successor that started in between.
    expect(tap).toContain('rec.failPieceIfEncoder(encoder, reason)');
    expect(clean).toContain('fun failPieceIfEncoder(encoder: VideoEncoder, reason: String)');
  });

  it('a stale sample cannot rebase into or mux into the successor piece (pass 15)', () => {
    // Generation check, rebase and write are one muxerLock step, and the
    // successor's timeline reset takes the same lock: a frame delayed
    // past a close+restart used to poison the fresh timeline's last-PTS
    // and mux a stale non-keyframe into the new file.
    expect(clean).toContain('synchronized(muxerLock) {\n        if (!accepting || generation != pieceGeneration) return\n        if (writeSample(false, buffer, rebase(info, isAudio = false))) {');
    expect(clean).toContain('synchronized(muxerLock) {\n        if (!accepting || generation != pieceGeneration) return\n        writeSample(true, buffer, rebase(info, isAudio = true))');
    const reset = clean.indexOf('audioPtsOffsetUs = null');
    expect(clean.lastIndexOf('synchronized(muxerLock)', reset)).toBeGreaterThan(clean.indexOf('val m = MediaMuxer(path'));
  });

  it('an encoder rung that throws falls through to the next rung (pass 15)', () => {
    // Some phones' codecs throw out of prepare instead of returning
    // false; escaping start() lost the recording the smaller rung
    // would have saved.
    expect(clean).toContain('val prepared = try {');
    expect(clean).toContain('created.prepareVideoEncoder(dims.first, dims.second, dims.third, bitrate, cfg.rotation, 2, FormatVideoEncoder.SURFACE, -1, -1)');
    expect(clean).toContain('if (prepared && chosen != null) {');
    // Pass 16: construction is inside the same try — a codec allocation
    // throwing there is the same refused rung, not a lost recording.
    const ladder = clean.slice(clean.indexOf('for ((dims, bitrate) in attempts)'));
    expect(ladder.indexOf('val prepared = try {')).toBeLessThan(ladder.indexOf('val created = VideoEncoder(videoDataFor(generation))'));
    expect(ladder.indexOf('val created = VideoEncoder(videoDataFor(generation))')).toBeLessThan(
      ladder.indexOf('created.prepareVideoEncoder'),
    );
  });

  it('a piece closing inside startRecord is not converted into a start failure (pass 16)', () => {
    // It leaves currentPath null with no start failure; the controller
    // used to throw a generic "failed to start", bypassing the view's
    // dead-piece bail and warning over the recovery already under way.
    expect(controller).not.toContain('recording failed to start');
    expect(controller).toContain('val failure = clean.takeStartFailure()');
    expect(controller).toContain('if (failure != null && clean.currentPath() == null) {');
    // Each attempt's failure is its own: no stale reason from an earlier
    // attempt can be reported for this one.
    const startInner = clean.slice(clean.indexOf('private fun startInner'));
    expect(startInner.indexOf('startFailure = null')).toBeGreaterThan(-1);
    expect(startInner.indexOf('startFailure = null')).toBeLessThan(startInner.indexOf('val m = MediaMuxer(path'));
  });

  it('a piece failing inside startRecord registers with its own start and no started event (pass 15)', () => {
    // It closes before the view stamps pieceStarts: the recorder carries
    // the start captured at the close, and the starter bails instead of
    // emitting "started" for a dead piece / clearing the pending failure.
    expect(clean).toContain('onPieceClosed?.invoke(path, start, end, failedGeneration.get() == pieceGeneration)');
    expect(view).toContain('private fun pieceClosed(path: String, pieceStart: Long, end: Long, failed: Boolean)');
    expect(view).toContain('if (cleanRecorder.currentPath() != path) {');
    expect(view.indexOf('if (cleanRecorder.currentPath() != path) {')).toBeLessThan(
      view.indexOf('onRecord(mapOf("state" to "started"'),
    );
  });

  it('a failed start leaves no phantom recording behind', () => {
    expect(clean).toContain('activePath = null\n    }\n  }\n\n  /** The recording died mid-match');
    expect(clean).toContain('deleteUnreportedFile(path)');
  });
});

describe('a failed piece does not warn ahead of its recovery (pass 17)', () => {
  it('the close carries failed, since onFailed is posted after it', () => {
    // pieceClosed runs before onFailed sets pending/restart flags, so an
    // empty/unreadable failed piece reported missing as NOT recovering:
    // "Recording did not save" over the recovery that followed, and the
    // real reason swallowed if recovery then failed.
    expect(clean).toContain('val reportFailure = failure?.takeIf { claimFailure(pieceGeneration) }');
    expect(clean.indexOf('val reportFailure')).toBeLessThan(clean.indexOf('pieceClosed(path)'));
    expect(view).toContain('val recovering = failed || pendingRecordFailure != null || restartAfterRecordingFailure');
    // The integrity-check missing carries the flag too (it omitted it).
    expect(view).toContain('"recovering" to recovering)) } catch (_: Exception) {}\n          } } catch (_: Exception) {}\n        }\n      }.start() } catch (_: Exception) {}');
  });
});

describe('a settings change cannot restart the preview under a recording piece (pass 18)', () => {
  it('quality/fps/orientation defer while recording, like while streaming', () => {
    // restartPreview guarded only isStreaming: rotating the phone (or a
    // quality/fps change) during record-only re-prepared the encoders
    // under the running piece and flipped the tap's portrait flag
    // against the piece encoder's size/rotation, distorting the clean
    // recording for the rest of the piece.
    expect(view).toContain('if (camera.isStreaming || camera.isRecording || startInFlight.get()) {\n      previewRestartDeferred = true');
    // Applied once recording/live truly ends, never into a successor piece.
    expect(view).toContain('!(recordOn && (recordOnly || wantLive))');
    expect(view).toContain('if (previewRestartDeferred && !released && !surfaceTeardownInFlight && !try { camera.isRecording } catch (_: Exception) { true }) try { restartPreview() } catch (_: Exception) {}'); // 37A: getter + restart guarded
    // The next piece prepares at the new orientation without a preview
    // restart, so prepare() re-pairs the tap flag with the encoder rotation.
    expect(view).toContain('tapFilter?.portraitFrame = upright');
  });
});

describe('recording/native pass 19', () => {
  it('a settings change also defers while a piece start is in flight', () => {
    // Between a replay closing a piece and its successor's encoder
    // starting, isRecording is false while the restart thread is already
    // configuring that successor at the old size/rotation: restarting
    // the preview in that window distorted the piece being born, the
    // same bug pass 18 deferred for a running piece.
    expect(view).toContain('camera.isRecording || startInFlight.get()');
    // A preview that opens at the new settings clears the deferral, and
    // ending the session applies it while idle instead of leaving the
    // preview at the old quality/orientation indefinitely.
    // (Pass 29A's unpin sits between the clear and the emit now.)
    const startPreview = view.slice(view.indexOf('private fun startPreview()'), view.indexOf('private fun attachOverlay()'));
    expect(startPreview.indexOf('previewRestartDeferred = false')).toBeLessThan(startPreview.indexOf('unpinPhysicalIfMain()'));
    expect(startPreview.indexOf('unpinPhysicalIfMain()')).toBeLessThan(startPreview.indexOf('emitLens()'));
    expect(view).toContain('private fun applyDeferredPreviewRestartIfIdle()');
  });

  it('prepare() is serialised between the main and restart threads', () => {
    expect(view).toContain('private val prepareLock = Any()');
    expect(view).toContain('return synchronized(prepareLock) {');
  });

  it('an exhausted ultra-wide candidate walk does not disable the lens for the session', () => {
    // Every candidate throwing once left ultraCandidateIndex past the
    // end; later pinch crossings and preview restarts then failed
    // without trying a lens. Fresh switches restart the walk, and a
    // failed switch reverts to the lens actually open.
    expect(view).toContain('ultraCandidateIndex = 0\n        if (!openUltrawideCandidate()) openMainAtUltraZoom()');
    expect(view).toContain('ultraCandidateIndex = 0\n        // Try each ultra-wide candidate');
    expect(view).toContain('lens = previous\n      emitLens()\n      throw e');
    expect(view).toContain('lens = previousLens');
  });

  it('three short pieces failing in a row warn instead of looping in silence', () => {
    // Each successor "started" and each close was "recovering", so a
    // dead lens / broken tap / dying storage looped forever with no
    // warning while nothing was being recorded.
    expect(view).toContain('private var consecutiveShortRecordingFailures = 0');
    expect(view).toContain('pieceDurationMs < 20_000L');
    expect(view).toContain('"recording keeps stopping ($message)"');
    expect(view).toContain('if (!failed && durationMs >= 20_000L) consecutiveShortRecordingFailures = 0');
  });
});

describe('ad/replay sound never enters the clean file', () => {
  it('file audio frames are dropped while file audio replaces the mic', () => {
    expect(view).toContain('cleanRecorder.dropAudio = { fileAudio.isActive }');
    expect(clean).toContain('if (try { dropAudio?.invoke() == true } catch (_: Exception) { true }) {');
    // Encoded frames lag the mic path: the tail arriving just after an
    // ad/replay/whoosh ends still carries its sound and must drop too.
    expect(clean).toContain('nowNs - lastFileAudio < 350_000_000L');
  });
});

describe('a mid-piece failure recovers before it warns', () => {
  it('a failure while a replay is preparing takes the same recover-first path', () => {
    // pieceClosed is posted ahead of onFailed and claims the replay (or a
    // successor is already recording), so warning at once in the
    // replay-pending case bannered "recording failed" over a recording
    // that had already recovered — and armed no restart when it had not.
    const handler = view.slice(view.indexOf('cleanRecorder.onFailed = { message, pieceDurationMs ->'));
    const body = handler.slice(0, handler.indexOf('camera.setCustomAudioEffect'));
    expect(body).toContain('if (!released && recordOn && (recordOnly || wantLive)) {');
    expect(body).not.toContain('replaySeconds == 0');
    // The only immediate warning is the three-short-failures one (pass 19);
    // a single failure still recovers before it warns.
    expect(body).toContain('if (consecutiveShortRecordingFailures >= 3) {');
  });
});

describe('replay reaches the moment across pieces', () => {
  it('every finished piece is retained, not just the last two', () => {
    expect(view).toContain('private val pieceHistory = ArrayList<Triple<String, Long, Long>>()');
    expect(view).not.toContain('previousPiece');
    expect(view).toContain('history.filter { it.third > window.first && it.second < window.second }');
  });

  it('an older moment still ends the window at the moment, not at the latest action', () => {
    expect(view).toContain('ReplayTiming.end(holder, target)');
    expect(view).not.toContain('piece.second - 60_000');
  });
});
