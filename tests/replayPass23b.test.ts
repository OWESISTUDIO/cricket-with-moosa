/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Pass 23B (cut/player): Pass 22 fixed the overlapping segment's GOP
 * tail (resume after the written video end), readablePieces order,
 * replay audio stop on Hide/completion, and the playableMatchVideo
 * claim. Sweeping those neighbours found one more tail bug: the resume
 * tracked only the written VIDEO end, but a segment's sound runs past
 * its last video frame (AAC frames to the segment end; seconds of it
 * when the encoder stalled and the mic kept going). An overlapping
 * segment therefore rewrote that audio tail a second time — duplicated
 * sound over the new action — and a segment holding only that tail
 * still advanced outBase as if it held new footage.
 * Native code cannot compile in this repo's tests, so the native
 * invariants are pinned here like the earlier passes.
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
const highlights = read('modules/live-studio/android/src/main/java/expo/modules/livestudio/Highlights.kt');
const view = read('modules/live-studio/android/src/main/java/expo/modules/livestudio/LiveStudioView.kt');

describe('pass 23B cut/player', () => {
  it('the cutter tracks the written audio end per file, like the video end', () => {
    expect(highlights).toContain('val writtenAudioEndByPath = HashMap<String, Long>()');
    expect(highlights).toContain(
      'val resumeAudioAfter = writtenAudioEndByPath[inputKey]?.takeIf { it >= lockUs }',
    );
    // Both write paths record it: the held pre-lock flush and the main loop.
    expect(highlights).toContain('segAudioEnd = maxOf(segAudioEnd, audioT)');
    expect(highlights).toContain('else segAudioEnd = maxOf(segAudioEnd, t)');
    // Merged after the segment even when it wrote no video (an
    // audio-only resume segment's sound is still in the join).
    const merge = highlights.slice(highlights.indexOf('if (segAudioEnd >= 0L)'));
    expect(merge).toContain(
      'writtenAudioEndByPath[inputKey] = maxOf(writtenAudioEndByPath[inputKey] ?: -1L, segAudioEnd)',
    );
  });

  it('already-written audio is neither held, flushed, nor written again on resume', () => {
    // Pre-lock hold excludes it.
    expect(highlights).toContain('(resumeAudioAfter == null || t > resumeAudioAfter)');
    // The flush drops it even if it was held.
    expect(highlights).toContain('if (resumeAudioAfter != null && audioT <= resumeAudioAfter) continue');
    // The main loop skips it instead of writing the tail twice.
    expect(highlights).toContain('if (!isVideo && resumeAudioAfter != null && t <= resumeAudioAfter)');
  });

  it('pass 22B invariants still hold', () => {
    expect(highlights).toContain(
      'segStart = if (resumeAfter != null && t <= resumeAfter) resumeAfter + 1 else t',
    );
    expect(highlights).toContain('fun flushPreLockAudio()');
    expect(view).toContain('return pieces.filter { it in readySet }');
    expect(view).toContain('private fun stopReplayAudio()');
  });
});
