/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Pass 24B (cut/player): Pass 23 fixed the overlapping segment's audio
 * tail, but the resume was gated on the segment START. A segment
 * starting just after the written end (a dropped interior sliver in
 * the replay window, a highlights gap shorter than the GOP, an
 * interrupted same-file span) still locks back to a keyframe inside
 * the already-written span — so its video pre-roll replayed a second
 * time, and because the audio resume only fired with the video one,
 * sound running past the written video end duplicated too. The gate
 * is now the locking keyframe, and the audio end is gated
 * independently. Sweeping that neighbour found the mirror bug: the
 * written ends persist across pieces, so a same-file segment after
 * ANOTHER file's segment resumed on non-key frames whose references
 * the decoder no longer held (corrupt until the next keyframe) — a
 * resume is now only taken while that file's video was the last
 * written. The written ends are also keyed by canonical path, like
 * the output check, so an aliased piece cannot re-write its span.
 * Native code cannot compile in this repo's tests, so the native
 * invariants are pinned here like the earlier passes.
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
const highlights = read('modules/live-studio/android/src/main/java/expo/modules/livestudio/Highlights.kt');

describe('pass 24B cut/player', () => {
  it('resume gates on the locking keyframe, not the segment start', () => {
    expect(highlights).toContain('writtenVideoEndByPath[inputKey]?.takeIf { it >= lockUs }');
    expect(highlights).not.toContain('writtenVideoEndByPath[input]?.takeIf { it >= startUs }');
    // Audio dedupe fires whether or not the video resume does.
    expect(highlights).toContain(
      'val resumeAudioAfter = writtenAudioEndByPath[inputKey]?.takeIf { it >= lockUs }',
    );
    expect(highlights).not.toContain('if (resumeAfter != null) writtenAudioEndByPath');
  });

  it('a resume is only taken while that file wrote the last video', () => {
    expect(highlights).toContain('var lastVideoKey: String? = null');
    expect(highlights).toContain('val resumeAfter = if (lastVideoKey == inputKey) {');
    // Only an actual video write moves it: a skipped/audio-only
    // intervening segment leaves the decoder references intact.
    const merge = highlights.slice(highlights.indexOf('if (segVideoEnd >= 0L)'));
    expect(merge).toContain('lastVideoKey = inputKey');
  });

  it('written ends are keyed by canonical path', () => {
    expect(highlights).toContain('val inputKey = canonical(input)');
    expect(highlights).toContain(
      'writtenVideoEndByPath[inputKey] = maxOf(writtenVideoEndByPath[inputKey] ?: -1L, segVideoEnd)',
    );
    expect(highlights).toContain(
      'writtenAudioEndByPath[inputKey] = maxOf(writtenAudioEndByPath[inputKey] ?: -1L, segAudioEnd)',
    );
  });

  it('pass 23B invariants still hold', () => {
    expect(highlights).toContain(
      'segStart = if (resumeAfter != null && t <= resumeAfter) resumeAfter + 1 else t',
    );
    expect(highlights).toContain('if (!isVideo && resumeAudioAfter != null && t <= resumeAudioAfter)');
    expect(highlights).toContain('fun flushPreLockAudio()');
  });
});
