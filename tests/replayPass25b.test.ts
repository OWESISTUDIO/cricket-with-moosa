/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Pass 25B (cut/player): Pass 24 gated the cutter's resume on the
 * locking keyframe, gated the audio end independently, and denied a
 * resume after another file's video intervened. Sweeping the player
 * neighbours of that audio work found the mirror of the pass-22
 * replay-audio bug on the ad side: the replay got a started-flag so
 * its teardown only stops sound it owns, but endAdVideo stopped the
 * shared file-audio feed unconditionally. A replay ask ends the ad
 * (notify) and the blank ad prop that follows ends it again — by then
 * the replay's own audio can own the feed, and the second, stale
 * teardown silenced the replay. A graphic sting that started after
 * the ad's audio ended died the same way at ad completion / break
 * slate, and the ad's audio-failure callback stopped the feed even
 * though the feed had already handed the mic back, killing a sound
 * that had taken it since. The ad now tracks feed ownership exactly
 * like the replay.
 * Native code cannot compile in this repo's tests, so the native
 * invariants are pinned here like the earlier passes.
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
const view = read('modules/live-studio/android/src/main/java/expo/modules/livestudio/LiveStudioView.kt');
const highlights = read('modules/live-studio/android/src/main/java/expo/modules/livestudio/Highlights.kt');

describe('pass 25B cut/player', () => {
  it('pass 24B invariants still hold', () => {
    expect(highlights).toContain('writtenVideoEndByPath[inputKey]?.takeIf { it >= lockUs }');
    expect(highlights).toContain(
      'val resumeAudioAfter = writtenAudioEndByPath[inputKey]?.takeIf { it >= lockUs }',
    );
    expect(highlights).toContain('val resumeAfter = if (lastVideoKey == inputKey) {');
    expect(highlights).toContain('val inputKey = canonical(input)');
  });

  it('ad teardown stops only audio the ad started', () => {
    expect(view).toContain('private var adAudioStarted = false');
    const end = view.slice(
      view.indexOf('private fun endAdVideo'),
      view.indexOf('fun setBrightness'),
    );
    expect(end).toContain('if (adAudioStarted) {\n      adAudioStarted = false\n      try { fileAudio.stop() } catch (_: Exception) {}\n    }'); // 42B pin: stop try-wrapped by later native pass, invariant same
    // No unconditional feed stop remains in the teardown.
    expect(end.match(/fileAudio\.stop\(\)/g)).toHaveLength(1);
  });

  it('the ad flag is set on start and cleared when its audio ends or fails', () => {
    const start = view.indexOf('val audioStarted = fileAudio.start(path');
    const slice = view.slice(start, view.indexOf('onAdVideo(mapOf("state" to "playing"))', start));
    // Set only when the feed actually started.
    expect(slice).toContain('if (audioStarted) {\n                    adAudioStarted = true');
    // Cleared on both natural end and failure, guarded to this ad's
    // player so a successor ad's flag is never cleared by a stale post.
    expect(slice.match(/adAudioStarted = false/g)).toHaveLength(2);
    expect(slice).toContain('if (!released && player === adVideoPlayer) {');
    expect(slice).toContain('if (player === adVideoPlayer) {');
    // The failure callback no longer stops the feed: the feed already
    // handed the mic back, so the stop only killed its successor.
    expect(slice).not.toContain('fileAudio.stop()');
  });

  it('the replay audio flag discipline is unchanged', () => {
    expect(view).toContain('private var replayAudioStarted = false');
    const stop = view.slice(
      view.indexOf('private fun stopReplayAudio()'),
      view.indexOf('private fun teardownReplayPlayer()'),
    );
    expect(stop).toContain('if (replayAudioStarted) {');
  });
});
