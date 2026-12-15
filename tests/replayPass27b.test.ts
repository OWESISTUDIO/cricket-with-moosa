/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Pass 27B (cut/player): two neighbours of the pass 26 drain bound.
 *
 * 1. The drain bound only runs once decoding ENDS. A codec that wedges
 *    without an error or EOS looped in decodeLoop forever: isActive
 *    stayed true, the mic stayed replaced by silence, every later
 *    whoosh/horn was skipped as "feed busy", and the clean recorder
 *    dropped ALL its audio (dropAudio reads isActive) — every replay
 *    cut afterwards was silent. The ownerless sting has no teardown to
 *    rescue it. Decoding now needs input/output progress within 10 s.
 *
 * 2. The sponsor-ad player had no watchdog at all (native or app),
 *    unlike the replay player: its black matte joins the GL chain at
 *    once, so a surface/prepare that never answers left a black
 *    picture over the camera for the rest of the match, and a player
 *    stalling without completing/erroring froze the ad there. The ad
 *    now gets the replay's discipline: preparing fails plainly,
 *    playing ends like a finished ad.
 * Native code cannot compile in this repo's tests, so the native
 * invariants are pinned here like the earlier passes.
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
const view = read('modules/live-studio/android/src/main/java/expo/modules/livestudio/LiveStudioView.kt');
const feed = read('modules/live-studio/android/src/main/java/expo/modules/livestudio/FileAudioFeed.kt');

describe('pass 27B cut/player', () => {
  it('pass 26B invariants still hold', () => {
    expect(feed).toContain('else if (now - lastProgressAt > 3_000L)');
    expect(view).toContain('if (fileAudio.isActive) return');
    expect(view).toContain('cleanRecorder.dropAudio = { fileAudio.isActive }');
    const end = view.slice(
      view.indexOf('private fun endAdVideo'),
      view.indexOf('fun setBrightness'),
    );
    expect(end).toContain('if (adAudioStarted) {\n      adAudioStarted = false\n      try { fileAudio.stop() } catch (_: Exception) {}\n    }'); // 42B pin: stop try-wrapped by later native pass, invariant same
    expect(end.match(/fileAudio\.stop\(\)/g)).toHaveLength(1);
  });

  it('the decode loop is bounded by input/output progress, not only by EOS', () => {
    const loop = feed.slice(
      feed.indexOf('var lastDecodeProgressAt'),
      feed.indexOf('val tail = if (decodeStalled)'),
    );
    // Input taken, output produced and format changes all count; a
    // live consumer keeps offer() returning inside the output branch.
    expect(loop.match(/progressed = true/g)).toHaveLength(3);
    expect(loop).toContain('if (progressed) {\n          lastDecodeProgressAt = System.currentTimeMillis()');
    expect(loop).toContain('System.currentTimeMillis() - lastDecodeProgressAt > 10_000L');
    expect(loop).toContain('decodeStalled = true');
    // The stall hands the mic back through the existing drain/report
    // path, and the converter tail cannot re-wedge it on a full queue.
    expect(feed).toContain('val tail = if (decodeStalled) ByteArray(0) else converter.flush()');
    expect(feed.indexOf('decodeStalled = true')).toBeLessThan(
      feed.indexOf('var lastRemaining'),
    );
  });

  it('the ad player is watchdogged preparing and playing, generation-guarded', () => {
    const arm = view.slice(
      view.indexOf('private fun armAdWatchdog'),
      view.indexOf('private fun startAdVideo'),
    );
    expect(arm).toContain('if (generation != adVideoGeneration || released) return@Runnable');
    expect(arm).toContain('endAdVideo(notify = true)');
    expect(arm).toContain('onAdVideo(mapOf("state" to "failed", "message" to "Could not play video ad"))');
    // Armed when the matte joins the chain, re-armed for the ad's own
    // duration once playing (unknown duration: long bound, no cut).
    const start = view.slice(
      view.indexOf('private fun startAdVideo'),
      view.indexOf('private fun endAdVideo'),
    );
    expect(start).toContain('armAdWatchdog(generation, 10_000)');
    expect(start.indexOf('armAdWatchdog(generation, 10_000)')).toBeLessThan(
      start.indexOf('attachAdFilters'),
    );
    expect(start).toContain('if (adDurationMs > 0) adDurationMs + 10_000 else 900_000L');
    expect(start).toContain('playing = true');
  });

  it('every ad teardown disarms the watchdog', () => {
    const end = view.slice(
      view.indexOf('private fun endAdVideo'),
      view.indexOf('fun setBrightness'),
    );
    expect(end).toContain('adWatchdog?.let { try { main.removeCallbacks(it) } catch (_: Exception) {} }'); // 42B pin: disarm try-wrapped, invariant same
    expect(end).toContain('adWatchdog = null');
    // Disarm before the player/filter teardown it could otherwise race.
    expect(end.indexOf('adWatchdog = null')).toBeLessThan(end.indexOf('adVideoPlayer?.release()'));
  });
});
