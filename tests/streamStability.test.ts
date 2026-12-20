/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Camera crash / ANR / replay reliability (2026-12-13). The native half
 * cannot run in Vitest, so the safeguards are pinned by source, the same way
 * replayGraphics.test.ts pins its native contract:
 *  1. RootEncoder MultiCamera2.stopStream(type, index) never stops the
 *     encoders (it checks for a streaming client before the async
 *     disconnect, and the client being stopped still counts) — stopLive must
 *     call the no-arg encoder stop.
 *  2. Clean-recording pieces after the first mixed a restarted video PTS
 *     (~0) with stream-audio PTS (age of the stream encoder) in one muxer
 *     that rebases both tracks to the first frame — both tracks are now
 *     rebased onto one piece timeline in CleanRecorder.
 *  3. Replay preparing stages are watchdog-timed so replayBusy can never
 *     wedge and silently swallow every later replay.
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
const view = read('modules/live-studio/android/src/main/java/expo/modules/livestudio/LiveStudioView.kt');
const clean = read('modules/live-studio/android/src/main/java/expo/modules/livestudio/CleanRecorder.kt');
const receiver = read('modules/live-studio/android/src/main/java/expo/modules/livestudio/CameraFeedReceiver.kt');
const web = read('src/camera/CameraStudio.web.tsx');
const studio = read('src/camera/CameraStudio.tsx');
const matchVideo = read('src/store/matchVideo.ts');
const sender = read('modules/live-studio/android/src/main/java/expo/modules/livestudio/CameraFeedSender.kt');

describe('encoder stop actually stops the encoders', () => {
  it('stopLive calls the no-arg stopStream after disconnecting destinations', () => {
    expect(view).toContain('camera.stopStream(MultiType.RTMP, i)');
    expect(view).toContain('camera.stopStream()\n    } catch');
    expect(view).toContain('if (!try { camera.isRecording } catch (_: Exception) { false }) prepared = false');
  });

  it('a mere surface resize while streaming does not replaceView/rebuild filters', () => {
    expect(view).toContain('if (!surfaceWasDestroyed)');
    expect(view).toContain('surfaceWasDestroyed = true');
  });
});

describe('stream watchdog keeps timestamps continuous', () => {
  it('reconnects via reTry (same encoders) and clears a saturated cache', () => {
    expect(view).toContain('armStreamWatchdog()');
    expect(view).toContain('watchdog: no frames sent');
    expect(view).toContain('watchdog: destination silent');
    expect(view).toContain('if (cache > 120) try { client.clearCache() } catch (_: Exception) {}');
    expect(view).toContain('disarmStreamWatchdog()');
  });
});

describe('clean recording piece timeline', () => {
  it('audio and video are rebased onto one piece timeline before muxing', () => {
    expect(clean).toContain('private fun rebase(info: MediaCodec.BufferInfo, isAudio: Boolean)');
    // Own video-first muxer (writeSample), not Pedro's: the stock muxer
    // waited for an audio format, so mic-off pieces were empty files.
    // Both tracks still rebase onto the one piece timeline first.
    expect(clean).toContain('writeSample(true, buffer, rebase(info, isAudio = true))');
    expect(clean).toContain('writeSample(false, buffer, rebase(info, isAudio = false))');
  });

  it('closed pieces get a readability integrity check (duration alone never condemns a playable piece)', () => {
    expect(view).toContain('val ok = Highlights.isReadable(path)');
    expect(view).toContain('Only an unreadable file is "missing"');
  });
});

describe('bitmap memory is bounded', () => {
  it('overlay/logo/bug decodes are size-capped and replaced bitmaps recycled', () => {
    expect(view).toContain('android.net.Uri.parse(uri).path ?: uri.removePrefix("file://") else uri, 1920)'); // 45A %20 decode
    expect(view).toContain('decodeFileBounded(android.net.Uri.parse(value).path ?: value.removePrefix("file://"), 512)');
    expect(view).toContain('if (old !== next) old?.recycle()');
  });

  it('painters are reused when size/scale are unchanged', () => {
    expect(view).toContain('painters.any { it.W != pw || it.H != ph');
  });

  it('decoder input buffers are returned on every path', () => {
    expect(receiver).toContain('codec.queueInputBuffer(inIndex, 0, 0, 0L, 0)');
  });

  it('web send buffer is bounded and reconnects are single-socket', () => {
    expect(web).toContain('ws.bufferedAmount > 8 * 1024 * 1024');
    expect(web).toContain('if (socket.current !== ws) return;');
  });
});

describe('replay cannot wedge', () => {
  it('every preparing stage is watchdog-timed', () => {
    expect(view).toContain('armReplayWatchdog(replayGeneration, 20_000)');
    expect(view).toContain('armReplayWatchdog(generation, 15_000)');
    expect(view).toContain('armReplayWatchdog(generation, 10_000)');
    expect(view).toContain('disarmReplayWatchdog()');
  });

  it('file-mode highlights play without active recording and are never deleted', () => {
    const fileMode = view.indexOf('val file = j.optString("file", "")');
    const recordingCheck = view.indexOf('if (!camera.isRecording || recordingPath == null || savedMoment)', fileMode);
    expect(fileMode).toBeGreaterThan(-1);
    expect(recordingCheck).toBeGreaterThan(fileMode);
    expect(view).toContain('else if (path == replayTempPath) try { java.io.File(path).delete() } catch (_: Exception) {}');
  });

  it('multi-piece cut falls back through a ladder before failing', () => {
    // Retries must still include the ball. Never substitute the newest footage.
    expect(view).toContain('addAttempt(maxOf(start, holder.second), minOf(end, holder.third), 2_500)');
    expect(view).not.toContain('addAttempt(piece.third - seconds');
    expect(view).toContain('Highlights.makeReplay(parts, out, holder.first, target - holder.second)');
  });

  it('JS clears a stuck preparing state with a plain message', () => {
    expect(studio).toContain("if (replayState !== 'preparing') return;");
    expect(studio).toContain('The replay took too long to prepare');
  });

  it('a partial joined match video is rejoined, not reused forever', () => {
    // 50B disposition: the 3/4 bar now scales by plan span over
    // piece spans (overlapping pieces join the overlap once).
    expect(matchVideo).toContain('joined >= (expectedTotal * 3) / 4');
  });
});

describe('every phone: low-end / thermal / weak network degrade', () => {
  it('stream encoder ladder reaches 540p/480p and caps low-end at 720p30', () => {
    expect(view).toContain('Triple(960, 540, 30)');
    expect(view).toContain('Triple(854, 480, 30)');
    expect(view).toContain('am.isLowRamDevice || am.memoryClass <= 192');
    expect(view).toContain('thermal >= 3 || isLowEndDevice() -> 1280');
  });

  it('thermal status is API-guarded (29+) and bitrate steps down on the fly', () => {
    expect(view).toContain('if (android.os.Build.VERSION.SDK_INT >= 29)');
    expect(view).toContain('camera.setVideoBitrateOnFly(currentStreamBitrate)');
    expect(view).toContain('client.hasCongestion()');
  });

  it('bitrate governor: thermal cannot wipe congestion, congestion recovers, slow draw sheds load', () => {
    expect(view).toContain('private var congestionCap = Int.MAX_VALUE');
    expect(view).toContain('minOf(streamBitrateFor(size.first), thermalBitrateCap(), congestionCap)');
    expect(view).toContain('congestionCap * 5 / 4');
    expect(view).toContain('slowDrawTicks >= 2');
    expect(view).toContain('congestionCap = Int.MAX_VALUE\n    lastCongestionCleanAt = 0L');
  });

  it('second-angle encoder falls back to smaller sizes with a drain guard', () => {
    expect(sender).toContain('scaledFeed(640)');
    expect(sender).toContain('while (sending.get() && encoder === codec)');
  });
});
