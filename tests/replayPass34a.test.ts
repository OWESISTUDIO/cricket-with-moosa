/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Pass 34A (recording/native): NEW claim-before-post/spawn leaks —
 * neighbours of the pass 33A guards in the same lanes.
 *
 * 1. CameraFeedView.onStatus posted unguarded on the sender's
 *    threads: a post throw escaped into the send loop (sending
 *    claimed, loop dead) and the first throw skipped the preview
 *    tail, so wantSending stayed claimed and Camera 2 never
 *    started. Both posts post-or-inline, independently.
 * 2. The sender/receiver reported through raw callbacks after
 *    claiming state: startSending claimed sending before its
 *    "connecting" report and spawn, the reconnecting/sending
 *    reports sat in the send loop, and the receiver claimed
 *    connected/stats before reporting — a callback throw wedged
 *    sending, killed the reader, and its lost-report throw then
 *    killed the accept thread with the listen port still claimed.
 *    All reports go through a guarded notify now. The sender's
 *    stop() post likewise swallowed its cleanup (camera/encoder
 *    leaked behind quitSafely); it runs inline on a post throw.
 * 3. CleanRecorder.failPiece claimed the failure before its stop
 *    spawn, and the spawn-failure fallback swallowed a post throw
 *    too: the claimed report was dropped, the dead piece stayed
 *    open and every later failPiece for it was refused. The
 *    report runs inline when both spawn and post throw.
 * 4. setReplayAsk claimed replayBusy and bumped the generation
 *    before its "preparing" emit, with the watchdog not yet armed
 *    and the cut/stop spawn not yet made: an emit throw wedged
 *    every later replay for good. All three branches guard it.
 * 5. runStinger/runMoment claimed their animator before start()
 *    (a frame-callback post): a start throw escaped
 *    play()/Hide/completion with atCover/atEnd still owed — the
 *    replay never started, or never ended until its watchdog.
 *    The claim clears and cover/end run inline.
 * Native code cannot compile in this repo's tests, so the native
 * invariants are pinned here like the earlier passes.
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
const dir = 'modules/live-studio/android/src/main/java/expo/modules/livestudio/';
const view = read(dir + 'LiveStudioView.kt');
const clean = read(dir + 'CleanRecorder.kt');
const receiver = read(dir + 'CameraFeedReceiver.kt');
const sender = read(dir + 'CameraFeedSender.kt');
const feedView = read(dir + 'CameraFeedView.kt');

describe('pass 34A recording/native', () => {
  it('pass 33A invariants still hold', () => {
    expect(view).toContain('private fun postMainOrInline(block: () -> Unit)');
    expect(view).toContain('private fun spawnReplayCut(seconds: Int, generation: Int, endAt: Long)');
    expect(receiver).toContain('running.set(false)');
    expect(sender).toContain('sending.set(false)');
  });

  it('the second-camera view posts status/preview post-or-inline, independently', () => {
    expect(feedView).toContain('private fun postMainOrInline(block: () -> Unit)');
    expect(feedView.match(/postMainOrInline \{/g)).toHaveLength(3); // + signal emit (Camera 2 internet)
    expect(feedView).not.toContain('main.post {');
    const status = feedView.slice(feedView.indexOf('override fun onStatus'), feedView.indexOf('private fun postMainOrInline'));
    // The preview tail is its own post, not behind the status post.
    expect(status.indexOf('postMainOrInline { try { onFeedStatus')).toBeLessThan(
      status.indexOf('if (wantSending) startSendingNow()'),
    );
  });

  it('sender/receiver reports cannot wedge their claimed state', () => {
    expect(sender).toContain('private fun notifyStatus(state: String, message: String?)');
    // Only the helper touches the raw callback.
    expect(sender.match(/callbacks\.onStatus\(/g)).toHaveLength(1);
    const sending = sender.slice(sender.indexOf('fun startSending'), sender.indexOf('fun stopSending'));
    expect(sending.indexOf('sending.getAndSet(true)')).toBeLessThan(sending.indexOf('notifyStatus("connecting", null)'));
    expect(sending.indexOf('notifyStatus("connecting", null)')).toBeLessThan(sending.indexOf('thread.start()'));
    expect(sending).toContain('notifyStatus("reconnecting", null)');
    expect(sender).toContain('notifyStatus("sending", null)');
    expect(sender).toContain('notifyStatus("preview", null)');
    const stop = sender.slice(sender.indexOf('fun stop()'), sender.indexOf('// ---- camera'));
    expect(stop).toContain('postCamera(cleanup)'); // 40A: inline when the looper is dead
    expect(receiver).toContain('private fun notify(block: () -> Unit)');
    expect(receiver).toContain('notify { callbacks.onFeedConnected(feedWidth, feedHeight, feedRotation) }');
    expect(receiver).toContain('notify { callbacks.onFeedLost(message) }');
    // 4 since pass 43A added the invalid-port error report.
    expect(receiver.match(/notify \{ callbacks\.onFeedError\(/g)).toHaveLength(5); // +40A accept failure, +RTC failure
    const stats = receiver.slice(receiver.indexOf('callbacks.onFeedStats('));
    expect(receiver.indexOf('notify {')).toBeLessThan(receiver.indexOf('callbacks.onFeedStats('));
    expect(stats).toContain('framesInWindow = 0');
  });

  it('a claimed piece failure runs inline when spawn and post both throw', () => {
    const fail = clean.slice(clean.indexOf('fun failPiece(reason: String'), clean.indexOf('fun failPieceIfEncoder'));
    expect(fail.indexOf('claimFailure(generation)')).toBeLessThan(fail.indexOf('Thread(report).start()'));
    expect(fail).toContain('try { main.post(report) } catch (_: Exception) {');
    expect(fail).toContain('try { report.run() } catch (_: Exception) {}');
  });

  it('the preparing emit cannot wedge replayBusy before its watchdog', () => {
    expect(view.match(/try \{ onReplay\(mapOf\("state" to "preparing"\)\) \} catch/g)).toHaveLength(3);
    expect(view).not.toContain('\n      onReplay(mapOf("state" to "preparing"))');
    expect(view).not.toContain('\n    onReplay(mapOf("state" to "preparing"))');
  });

  it('animator start throws settle the owed cover/end inline', () => {
    const stinger = view.slice(view.indexOf('private fun runStinger'), view.indexOf('private fun runMoment'));
    expect(stinger.indexOf('stingerAnim = anim')).toBeLessThan(stinger.indexOf('anim.start()'));
    expect(stinger).toContain('if (stingerAnim === anim) stingerAnim = null');
    expect(stinger).toContain('try { atCover() } catch (_: Exception) {}');
    expect(stinger).toContain('try { atEnd() } catch (_: Exception) {}');
    const moment = view.slice(view.indexOf('private fun runMoment'), view.indexOf('fun setCelebration'));
    expect(moment.indexOf('momentAnim = anim')).toBeLessThan(moment.indexOf('anim.start()'));
    expect(moment).toContain('if (momentAnim === anim) momentAnim = null');
    expect(moment).toContain('try { atCover() } catch (_: Exception) {}');
    // No animator is started inside its apply block any more.
    expect(view).not.toContain('      start()\n    }\n  }');
  });
});
