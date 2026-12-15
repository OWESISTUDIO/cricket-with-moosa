/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Pass 33A (recording/native): NEW spawn/post throw claim leaks —
 * neighbours of the pass 32A guards in the same lanes.
 *
 * 1. noteStartFailure's verdict: the stash was claimed before its
 *    post (and re-post while waiting a starter out), so a post throw
 *    left pendingRecordFailure claimed forever and no later start
 *    failure could ever warn. Both run/fall through inline now. The
 *    restart loop's exhaustion warning likewise cleared the stash
 *    before its post; the integrity-check missing post crashed its
 *    spawn thread.
 * 2. Every replay cut spawn (pieceClosed, history, stop-failure,
 *    re-cut) claimed replayBusy/watchdog first: a thread-limit throw
 *    escaped, skipped the caller's tail and left the showing to die
 *    on its watchdog. All go through spawnReplayCut -> failReplay
 *    (one re-cut retry, then plain end). The stop thread spawn, the
 *    file-mode play post, the stop-failure cut post, failReplay's
 *    counted retry post and its temp-delete spawn (which skipped the
 *    re-cut arm+spawn with no watchdog running — replayBusy wedged),
 *    cutAndPlay's three posts, endReplay's temp-delete post (before
 *    replayBusy=false/emit/drain) and its emit (before the drain),
 *    and drainPendingReplay's post (ask already taken) all settle
 *    their claim inline now.
 * 3. armReplayWatchdog/armAdWatchdog/armStreamWatchdog claimed their
 *    Runnable before postDelayed like the thermal ticker did before
 *    32A: an arm throw escaped after replayBusy/ad/stream claims and
 *    skipped the cut/play/start tail, a stream re-arm throw silently
 *    ended stall detection. Claims clear on a failed arm; the
 *    overlay ticker arm/re-arm and the connection-break post (break
 *    slate stuck over the recovered live, status emit skipped) are
 *    best-effort/inline.
 * 4. Callback posts carrying claimed state — emit (connected/auth),
 *    feed connected/stats/lost/error, feed/replay/ad surfaceReady,
 *    replay/ad/sting audio ended/failed (audio-started flags),
 *    onPieceClosed/onFailed (restart/replay/recovery tails) — ran
 *    unguarded into the RTMP/GL/receiver/audio/recorder thread. They
 *    post-or-inline now. loadImage claimed its slot (and the caller's
 *    logo value) before imageWorker.post; its deliver post likewise.
 * 5. CleanRecorder's audio grace was claimed before postDelayed
 *    inside muxerLock: a throw escaped onVideoFormat with the grace
 *    dead, the muxer never started and samples piling into the
 *    pending queue until the piece failed. It expires inline
 *    (video-only start) instead.
 * 6. CameraFeedReceiver.start claimed running before its accept
 *    spawn and CameraFeedSender.startSending claimed sending before
 *    its send spawn: a spawn throw wedged both (every later start
 *    no-opped). The sender's encoder was claimed before its drain
 *    spawn, leaving encoder pointing at a released codec; its
 *    cameraHandler posts (preview/stop/session-restart) skipped
 *    their tails. FileAudioFeed's spawn-failure stop() retired
 *    whatever newer launch had claimed the feed since.
 * Native code cannot compile in this repo's tests, so the native
 * invariants are pinned here like the earlier passes.
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
const dir = 'modules/live-studio/android/src/main/java/expo/modules/livestudio/';
const view = read(dir + 'LiveStudioView.kt');
const clean = read(dir + 'CleanRecorder.kt');
const receiver = read(dir + 'CameraFeedReceiver.kt');
const sender = read(dir + 'CameraFeedSender.kt');
const audio = read(dir + 'FileAudioFeed.kt');

describe('pass 33A recording/native', () => {
  it('pass 32A invariants still hold', () => {
    expect(view).toContain('pendingRestartRetries.decrementAndGet()');
    expect(view).toContain('try { main.postDelayed(watchdogTick, 8_000) } catch (_: Exception) {}');
    expect(clean).toContain('try { onFailed?.invoke(reason, durationMs) } catch (_: Exception) {}');
    expect(view).toContain('thermalTicker = null');
  });

  it('the start-failure verdict and exhaustion warning settle their stash', () => {
    const note = view.slice(view.indexOf('private fun noteStartFailure'), view.indexOf('private fun startRecording()'));
    expect(note.indexOf('pendingRecordFailure = message')).toBeLessThan(note.indexOf('main.post(verdict)'));
    expect(note).toContain('try { main.post(verdict) } catch (_: Exception) {');
    expect(note).toContain('try { verdict.run() } catch (_: Exception) {}');
    // Repost fall-through: return only on a successful repost.
    const repost = note.slice(note.indexOf('waits++'));
    expect(repost.indexOf('try {')).toBeLessThan(repost.indexOf('main.postDelayed(verdict, 200)'));
    expect(repost.indexOf('main.postDelayed(verdict, 200)')).toBeLessThan(repost.indexOf('return@Runnable'));
    expect(view).toContain('try { main.post(warn) } catch (_: Exception) {');
    // Integrity-check missing post cannot crash its spawn thread.
    expect(view).toContain('try { main.post {');
  });

  it('every replay cut spawn goes through the guarded helper', () => {
    // Only the helper itself spawns cutAndPlay.
    expect(view.match(/Thread \{ cutAndPlay\(/g)).toHaveLength(1);
    expect(view.match(/spawnReplayCut\(/g)!.length).toBeGreaterThanOrEqual(6); // def + 5 sites
    const helper = view.slice(view.indexOf('private fun spawnReplayCut'), view.indexOf('private var replayFileMode'));
    expect(helper).toContain('failReplay("The replay could not be made.", generation)');
    // Stop spawn, file play, stop-failure cut, retry post, delete spawn.
    expect(view).toContain('try { stopThread.start() } catch (_: Exception) {');
    expect(view).toContain('try { main.post(playFile) } catch (_: Exception) {');
    expect(view).toContain('try { main.post(cutFromHistory) } catch (_: Exception) {');
    const fail = view.slice(view.indexOf('private fun failReplay'), view.indexOf('private fun stopReplayAudio'));
    expect(fail).toContain('if (generation == replayGeneration && replayBusy) startReplayVideo(path, generation)\n      }');
    expect(fail.indexOf('Thread { java.io.File(tempPath).delete() }')).toBeLessThan(
      fail.indexOf('armReplayWatchdog(generation, 25_000)'),
    );
    expect(fail).toContain('try { java.io.File(tempPath).delete() } catch (_: Exception) {}');
  });

  it('cut posts, endReplay and the queued-ask drain cannot wedge replayBusy', () => {
    const cut = view.slice(view.indexOf('private fun cutAndPlay'), view.indexOf('private fun play('));
    expect(cut).toContain('try { main.post(showCut) } catch (_: Exception) {');
    expect(cut).toContain('try { main.post(failCut) } catch (_: Exception) {');
    const end = view.slice(view.indexOf('private fun endReplay'), view.indexOf('private fun drainPendingReplay'));
    expect(end.indexOf('main.postDelayed({ java.io.File(tempPath).delete() }, 10_000)')).toBeLessThan(
      end.indexOf('replayBusy = false'),
    );
    expect(end).toContain('try { java.io.File(tempPath).delete() } catch (_: Exception) {}');
    expect(end.indexOf('onReplay(mapOf("state" to "ended"))')).toBeLessThan(end.indexOf('drainPendingReplay()'));
    expect(end).toContain('} catch (_: Exception) {\n    }\n    drainPendingReplay()');
    const drain = view.slice(view.indexOf('private fun drainPendingReplay'), view.indexOf('private var brightnessOffset'));
    expect(drain.indexOf('pendingReplayAsk = null')).toBeLessThan(drain.indexOf('main.post(drain)'));
    expect(drain).toContain('try { drain.run() } catch (_: Exception) {}');
    expect(drain).not.toContain('return@post');
  });

  it('watchdog/ticker arms clear their claim instead of wedging claimed', () => {
    expect(view).toContain('if (replayWatchdog === r) replayWatchdog = null');
    expect(view).toContain('if (adWatchdog === r) adWatchdog = null');
    expect(view).toContain('if (streamWatchdog === r) streamWatchdog = null');
    expect(view).toContain('if (streamWatchdog === this) streamWatchdog = null');
    expect(view).toContain('try { main.postDelayed(overlayTicker, 100) } catch (_: Exception) {}');
    const emit = view.slice(view.indexOf('private fun emit('), view.indexOf('// ---- props'));
    expect(emit).toContain('setConnectionBreak(false)');
    expect(emit.indexOf('main.postDelayed(endConnectionBreak, 3000)')).toBeLessThan(
      emit.indexOf('onStatus(mapOf('),
    );
  });

  it('claimed callback posts post-or-inline', () => {
    expect(view).toContain('private fun postMainOrInline(block: () -> Unit)');
    // emit, 4 feed callbacks, 3 surfaceReady, 6 audio callbacks.
    expect(view.match(/postMainOrInline \{/g)!.length).toBeGreaterThanOrEqual(13);
    expect(view).not.toContain('return@post\n');
    expect(view).toContain('try { main.post(recover) } catch (_: Exception) {');
    const closed = view.slice(view.indexOf('cleanRecorder.onPieceClosed ='), view.indexOf('cleanRecorder.onFailed ='));
    expect(closed).toContain('try { pieceClosed(path, start, end, failed) } catch (_: Exception) {}');
    const load = view.slice(view.indexOf('private fun loadImage'), view.indexOf('fun setGraphicSounds'));
    expect(load.indexOf('imageJobs[key] = job')).toBeLessThan(load.indexOf('imageWorker.post(job)'));
    expect(load).toContain('if (imageJobs[key] === job) imageJobs.remove(key)');
    expect(load).toContain('try { deliver.run() } catch (_: Exception) { try { bitmap?.recycle() } catch (_: Exception) {} }'); // 37A: recycle guarded too
  });

  it('the audio grace expires inline when its post throws', () => {
    const grace = clean.slice(clean.indexOf('audioGrace = grace'));
    expect(grace.indexOf('try {')).toBeLessThan(grace.indexOf('main.postDelayed(grace, 1_500)'));
    expect(grace).toContain('if (audioGrace === grace) audioGrace = null');
    expect(grace).toContain('failure = startMuxerLocked()');
  });

  it('feed receiver/sender spawns release their claim on a spawn throw', () => {
    const start = receiver.slice(receiver.indexOf('fun start(port: Int)'), receiver.indexOf('fun stop()'));
    expect(start.indexOf('running.getAndSet(true)')).toBeLessThan(start.indexOf('thread.start()'));
    expect(start).toContain('running.set(false)');
    expect(start).toContain('callbacks.onFeedError(');
    const sending = sender.slice(sender.indexOf('fun startSending'), sender.indexOf('fun stopSending'));
    expect(sending).toContain('sending.set(false)');
    expect(sending).toContain('notifyStatus("failed"'); // guarded report since pass 34A
    expect(sender).toContain('if (encoder === codec) encoder = null');
    expect(sender.match(/postCamera/g)!.length).toBeGreaterThanOrEqual(5); // 40A: preview/detach/stopSending/stop/stream restart, inline on a dead looper
    expect(sender).toContain('postCamera { restartSession(previewOnly = false) }');
    // File-audio spawn failure retires only its own claim.
    expect(audio).toContain('if (decodeThread === thread) {');
    const launch = audio.slice(audio.indexOf('thread.start()'), audio.indexOf('return true'));
    expect(launch).not.toContain('\n      stop()');
  });
});
