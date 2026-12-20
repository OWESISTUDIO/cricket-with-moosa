/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Pass 36A (recording/native): NEW bare callbacks/emits/cancels past
 * 35A's dispatcher/animator sweep.
 *
 * Emits: 35A's line-start regex missed the dispatchers it did not
 * name (onExposure/onZoom/onLens, the multiline onRecord) and the
 * if/else onReplay ended/failed pair. Audited all 38 dispatcher
 * calls in the studio view: 32 inline-guarded, the other 6 inside
 * multiline trys (pinned below) — no bare emit, nothing to fix.
 * Callbacks: receiver/sender reports already go through guarded
 * notify/notifyStatus, CleanRecorder/FileAudioFeed invokes and
 * statusListener reports are guarded (inline or multiline), every
 * Runnable .run() fallback is guarded, atCover/atEnd were 35A.
 * One bare callback remained: loadImage's apply(bitmap) — it claims
 * the bitmap (assigns it, recycles the old) before repaint(), so a
 * throw skipped the repaint, escaped onto main, and in the
 * post-failure inline fallback the catch recycled the bitmap apply
 * had just installed. Guarded now; repaint is still owed and runs.
 *
 * Cancels: animator cancels were 35A; the handler/thread cancels
 * were all bare after claims — 17 removeCallbacks/
 * removeCallbacksAndMessages (watchdog disarm/arm, connection-break
 * and overlay tickers, audio grace, image slot, release) and 6
 * interrupt()/quitSafely() (feed receiver/sender stops, release).
 * Worst: release() claimed released before
 * removeCallbacksAndMessages/quitSafely, so a cancel throw lost the
 * whole teardown and a second release() no-opped; armOverlayTicker's
 * bare remove sat before its guarded post, so a throw skipped the
 * arm entirely; the sender's interrupts sat before the encoder/
 * camera cleanup post. Every cancel is guarded like the animator
 * ones. Native code cannot compile in this repo's tests, so the
 * native invariants are pinned here like the earlier passes.
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
const dir = 'modules/live-studio/android/src/main/java/expo/modules/livestudio/';
const view = read(dir + 'LiveStudioView.kt');
const clean = read(dir + 'CleanRecorder.kt');
const receiver = read(dir + 'CameraFeedReceiver.kt');
const sender = read(dir + 'CameraFeedSender.kt');
const feedAudio = read(dir + 'FileAudioFeed.kt');
const all = [view, clean, receiver, sender, feedAudio, read(dir + 'CameraFeedView.kt')].join('\n');

describe('pass 36A recording/native', () => {
  it('pass 35A invariants still hold', () => {
    expect(view).not.toMatch(/^\s+(onReplay|onFeed|onAdVideo|onFocusTap|onStatus)\(/m);
    expect(view.match(/try \{ onReplay\(/g)).toHaveLength(11); // + mirror refusal, + measure-clip/measure-failed (2026-12-18 background speed)
    expect(view.match(/try \{ (animator|momentAnim|stingerAnim)\?\.cancel\(\) \} catch/g)).toHaveLength(13);
    expect(view.match(/try \{ atCover\(\) \} catch/g)).toHaveLength(6);
  });

  it('every dispatcher emit is guarded, named or multiline', () => {
    const names = 'onStatus|onZoom|onExposure|onFocusTap|onRecord|onReplay|onFeed|onLens|onAdVideo|onMirror';
    // 39 calls total (including clean video buffering): 33 inline-guarded + 6 in multiline trys below.
    expect(view.match(new RegExp(`\\b(${names})\\(`, 'g'))).toHaveLength(55); // + warning emit (Batch 3) // + setAngle crash guard emit // + signal emit; + mirror emits/refusals + surface-timeout failure + 3 measure emits (2026-12-18), all guarded
    expect(view.match(new RegExp(`try \\{ (${names})\\(`, 'g'))).toHaveLength(48); // + warning emit (Batch 3) // + setAngle crash guard emit // + signal emit, guarded; + mirror + surface-timeout failure + 3 measure emits
    // 2026-12-18 disposition: measureOnly suppresses ended/failed in
    // endReplay (measure-failed instead); the pair is still guarded.
    expect(view).toContain('else if (failure == null) onReplay(mapOf("state" to "ended"))');
    expect(view).toMatch(/try \{\n\s+if \(measureOnly\) \{/);
    expect(view).toMatch(/try \{\n\s+onRecord\(/);
    expect(view).toMatch(/camera\.exposure = [^\n]+\n\s+\}\n\s+onExposure\(/);
    expect(view).toMatch(/private fun reportZoom\(\) \{\n\s+try \{\n\s+onZoom\(/);
    expect(view).toMatch(/private fun emitLens\(\) \{[\s\S]*?try \{\n\s+onLens\(/);
  });

  it('no bare callback remains; loadImage apply cannot skip repaint or recycle the installed bitmap', () => {
    expect(view).toContain('try { apply(bitmap) } catch (_: Exception) {}');
    expect(view).not.toMatch(/^\s+apply\(bitmap\)$/m);
    const deliver = view.slice(view.indexOf('val deliver = Runnable'), view.indexOf('imageJobs[key] = job'));
    expect(deliver.indexOf('try { apply(bitmap) }')).toBeLessThan(deliver.indexOf('repaint()'));
    // Receiver/sender reports only through their guarded notifiers.
    // +40A accept-failure report; +43A invalid-port error and
    // changed-header connected re-report — both through notify.
    expect(receiver.match(/notify \{ callbacks\./g)).toHaveLength(10); // 51A: + rotation refit; +RTC signal/error
    expect(receiver).toMatch(/notify \{\n\s+callbacks\.onFeedStats\(/);
    expect(receiver.match(/callbacks\.\w+\(/g)).toHaveLength(11); // 51A rotation; +RTC signal/error
    expect(sender).toContain('try { callbacks.onStatus(state, message) } catch');
    // Recorder/audio invokes and status reports: guarded inline or multiline.
    expect(clean.match(/try \{ (onFailed|onPieceClosed)\?\.invoke\(/g)).toHaveLength(3);
    expect(clean).toContain('try { statusListener?.onStatusChange(RecordController.Status.STOPPED) } catch');
    expect(clean).toMatch(/try \{\n\s+statusListener\?\.onStatusChange/);
    expect(feedAudio.match(/try \{ on(Ended|Failed)\?\.invoke\(\) \} catch/g)).toHaveLength(2);
    expect(feedAudio.match(/try \{\n\s+on(Ended|Failed)\?\.invoke\(\)/g)).toHaveLength(3);
    // Every Runnable fallback run is guarded.
    expect(all.match(/\.run\(\)/g)).toHaveLength(all.match(/try \{ \w+\.run\(\) \} catch/g)?.length ?? 0);
  });

  it('every handler cancel is guarded after its claim', () => {
    // view 24: bar ticker is Choreographer now; +2 mirror surface-timeout
    // cancels and +1 mirror-suspend timeout cancel, all guarded.
    for (const [src, n] of [[view, 24], [clean, 3]] as const) {
      expect(src.match(/removeCallbacks/g)).toHaveLength(n);
      expect(src.match(/try \{ (main|imageWorker)\.removeCallbacks(AndMessages)?\(/g)).toHaveLength(n);
      expect(src).not.toMatch(/^\s+(main|imageWorker)\.removeCallbacks/m);
      expect(src).not.toMatch(/\.let \{ (main|imageWorker)\.removeCallbacks/);
    }
    const release = view.slice(view.indexOf('fun release()'));
    expect(release.indexOf('released = true')).toBeLessThan(
      release.indexOf('try { imageWorker.removeCallbacksAndMessages(null) }'),
    );
    expect(release.indexOf('try { imageWorker.removeCallbacksAndMessages(null) }')).toBeLessThan(
      release.indexOf('try { endReplay() }'),
    );
    const arm = view.slice(view.indexOf('private fun armOverlayTicker'));
    expect(arm.indexOf('try { main.removeCallbacks(overlayTicker) }')).toBeLessThan(
      arm.indexOf('try { main.postDelayed(overlayTicker, 100) }'),
    );
  });

  it('every thread interrupt/quit cancel is guarded', () => {
    expect(receiver).toContain('try { acceptThread?.interrupt() } catch');
    expect(sender.match(/try \{ (sendThread|encodeThread)\?\.interrupt\(\) \} catch/g)).toHaveLength(3);
    expect(sender).toContain('try { cameraThread.quitSafely() } catch');
    expect(view).toContain('try { imageThread.quitSafely() } catch');
    expect(all).not.toMatch(/^\s+\w+\?\.interrupt\(\)$/m);
    expect(all).not.toMatch(/^\s+\w+Thread\.quitSafely\(\)$/m);
    // The sender interrupts sit before, and cannot skip, its cleanup post.
    const stop = sender.slice(sender.indexOf('fun stop()'));
    expect(stop.indexOf('try { encodeThread?.interrupt() }')).toBeLessThan(
      stop.indexOf('postCamera(cleanup)'),
    );
  });
});
