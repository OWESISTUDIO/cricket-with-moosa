/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Pass 26B (cut/player): Pass 25 gave the ad the same audio-ownership
 * flag the replay had. Sweeping the third feed user found the ownerless
 * one: a graphic whoosh / truck horn (playStreamClip) has no player and
 * no teardown, so nothing ever stops its feed — it relies on the feed
 * reporting completion once the mic path has drained the queued PCM.
 * That drain wait was unbounded: if the consumer went away mid-clip
 * (the live ends under a whoosh, or a graphic shows while nothing is
 * streaming/recording through the mic path), the queue never emptied,
 * isActive stayed true for the rest of the match, every later
 * whoosh/horn was skipped as "feed busy", and the clean recorder
 * dropped ALL its audio (dropAudio reads isActive) — every replay cut
 * afterwards was silent. The drain now hands the mic back after a few
 * seconds with no consumption, discarding the undrained remainder.
 * Native code cannot compile in this repo's tests, so the native
 * invariants are pinned here like the earlier passes.
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
const view = read('modules/live-studio/android/src/main/java/expo/modules/livestudio/LiveStudioView.kt');
const feed = read('modules/live-studio/android/src/main/java/expo/modules/livestudio/FileAudioFeed.kt');
const highlights = read('modules/live-studio/android/src/main/java/expo/modules/livestudio/Highlights.kt');

describe('pass 26B cut/player', () => {
  it('pass 25B invariants still hold', () => {
    expect(view).toContain('private var adAudioStarted = false');
    const end = view.slice(
      view.indexOf('private fun endAdVideo'),
      view.indexOf('fun setBrightness'),
    );
    expect(end).toContain('if (adAudioStarted) {\n      adAudioStarted = false\n      try { fileAudio.stop() } catch (_: Exception) {}\n    }'); // 42B pin: stop try-wrapped by later native pass, invariant same
    expect(end.match(/fileAudio\.stop\(\)/g)).toHaveLength(1);
    expect(view).toContain('private var replayAudioStarted = false');
    expect(highlights).toContain('val resumeAfter = if (lastVideoKey == inputKey) {');
  });

  it('the drain wait is bounded by consumption progress, not queue emptiness alone', () => {
    const drain = feed.slice(
      feed.indexOf('var lastRemaining'),
      feed.indexOf('if (offeredBytes > 0L)'),
    );
    // Remaining counts both the queue and the partially consumed chunk:
    // queuedBytes alone stops moving while the last chunk plays out.
    expect(drain).toContain('queuedBytes.toLong() + (leftover?.let { it.size - leftoverPos } ?: 0)');
    expect(drain).toContain('if (remaining <= 0L) break');
    expect(drain).toContain('else if (now - lastProgressAt > 3_000L)');
    // The old unbounded wait is gone.
    expect(feed).not.toContain('queue.isNotEmpty() || leftover != null');
  });

  it('giving up on the drain hands the mic back and discards the remainder', () => {
    const tail = feed.slice(feed.indexOf('synchronized(lock) {\n    if (!isCurrentWorker()) return\n    isActive = false'));
    expect(tail).toContain('queue.clear()');
    expect(tail).toContain('queuedBytes = 0');
    expect(tail).toContain('leftover = null');
    // Completion/failure reporting is unchanged after the discard.
    expect(tail.indexOf('leftoverPos = 0')).toBeLessThan(tail.indexOf('onEnded?.invoke()'));
  });

  it('the sting path still skips while the feed is genuinely busy', () => {
    const clip = view.slice(
      view.indexOf('private fun playStreamClip'),
      view.indexOf('// The two sides'),
    );
    expect(clip).toContain('if (fileAudio.isActive) return');
    // And the clean recorder still drops only feed-owned audio.
    expect(view).toContain('cleanRecorder.dropAudio = { fileAudio.isActive }');
  });
});
