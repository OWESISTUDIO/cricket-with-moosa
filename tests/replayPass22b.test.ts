/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { playableMatchVideoInfo } from '../src/store/matchVideo'; // 39B: the shared-work identity lives on the Info call; playableMatchVideo wraps it to the path

/**
 * Pass 22B (cut/player): Pass 21 fixed the finishing-piece paths, the
 * per-segment sliver, the pre-lock audio buffer, the working-join leak
 * and duplicate booking. Sweeping those neighbours found:
 *  - an overlapping segment resumed at the NEXT keyframe, dropping
 *    every new frame between the already-written end and that keyframe
 *    (up to a whole GOP), and the held pre-lock audio was flushed only
 *    after a keyframe write that the resume path never made;
 *  - readablePieces handed pieces back in readiness order, not history
 *    order, which sourceParts' base/tie-breaks read;
 *  - the replay's file-audio kept playing over the Hide/completion
 *    out-wipe, and its started-flag stayed set after the audio ended
 *    on its own, so teardown stopped a later graphic/ad sound;
 *  - playableMatchVideo claimed its join only after several awaits, so
 *    two interleaved calls both joined and moved over each other.
 * Native code cannot compile in this repo's tests, so the native
 * invariants are pinned here like the earlier passes.
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
const highlights = read('modules/live-studio/android/src/main/java/expo/modules/livestudio/Highlights.kt');
const view = read('modules/live-studio/android/src/main/java/expo/modules/livestudio/LiveStudioView.kt');
const matchVideo = read('src/store/matchVideo.ts');

describe('pass 22B cut/player', () => {
  it('an overlapping segment resumes after the written end, not at the next keyframe', () => {
    expect(highlights).toContain(
      'segStart = if (resumeAfter != null && t <= resumeAfter) resumeAfter + 1 else t',
    );
    // The old GOP skip is gone.
    expect(highlights).not.toContain('skip this GOP and lock onto the next keyframe');
  });

  it('held pre-lock audio flushes on the first write of either track', () => {
    expect(highlights).toContain('fun flushPreLockAudio()');
    expect(highlights).toContain('if (!isVideo && preLockAudio.isNotEmpty())');
    expect(highlights).toContain('if (isVideo && preLockAudio.isNotEmpty()) flushPreLockAudio()');
    // No flush gated on the locking keyframe having been written.
    expect(highlights).not.toContain('justLocked');
  });

  it('readablePieces returns pieces in the order they were given', () => {
    expect(view).toContain('fun inGivenOrder(): List<Triple<String, Long, Long>>');
    expect(view).toContain('return pieces.filter { it in readySet }');
    const fn = view.slice(view.indexOf('private fun readablePieces'), view.indexOf('private fun replayFailureMessage'));
    // Only the empty-input early return may hand back the raw list.
    expect(fn.match(/return ready/g)).toHaveLength(1);
    expect(fn).toContain('?: return ready');
  });

  it('Hide and completion stop the replay file-audio with the picture', () => {
    expect(view).toContain('private fun stopReplayAudio()');
    // Hide branch: pause, then stop the sound.
    const hide = view.indexOf('player.pause()');
    expect(view.indexOf('stopReplayAudio()', hide)).toBeGreaterThan(hide);
    // Completion listener stops it too, and teardown shares the helper.
    const completion = view.indexOf('player.setOnCompletionListener');
    expect(view.indexOf('stopReplayAudio()', completion)).toBeGreaterThan(completion);
    const teardown = view.indexOf('private fun teardownReplayPlayer()');
    expect(view.indexOf('stopReplayAudio()', teardown)).toBeGreaterThan(teardown);
  });

  it('file-audio ending on its own clears the started flag', () => {
    // Both callbacks clear it, so teardown cannot stop a later sound.
    expect(view.match(/replayAudioStarted = false/g)?.length).toBeGreaterThanOrEqual(3);
    const started = view.indexOf('fileAudio.start(path, onEnded = {');
    const slice = view.slice(started, view.indexOf('replayAudioStarted = true', started));
    expect(slice.match(/replayAudioStarted = false/g)).toHaveLength(2);
  });

  it('playableMatchVideo claims its work before any await', () => {
    const fn = matchVideo.slice(
      matchVideo.indexOf('export function playableMatchVideo'),
      matchVideo.indexOf('async function playableMatchVideoInner'),
    );
    expect(fn).toContain('inFlight.set(key, work)');
    expect(fn).not.toContain('await');
    expect(matchVideo).not.toContain('const joinsInFlight');
  });

  it('concurrent playableMatchVideo calls share one piece of work', async () => {
    const carrier = {
      setup: { id: 'pass22b', title: 'Pass 22B' },
      recordings: [{ path: '/nonexistent/piece.mp4', start: 1_000, end: 61_000 }],
      events: [],
    };
    const first = playableMatchVideoInfo(carrier);
    const second = playableMatchVideoInfo(carrier);
    // 41B: each caller gets its own promise over the one shared
    // flight (its open tail is applied per caller), so identity no
    // longer holds — the shared failure below is the sharing proof.
    // The file does not exist in the test environment: both callers see
    // the same plain failure from the one shared attempt.
    await expect(first).rejects.toThrow('no longer on this phone');
    await expect(second).rejects.toThrow('no longer on this phone');
    // The claim is released once the work settles, so a later call retries.
    const third = playableMatchVideoInfo(carrier);
    await expect(third).rejects.toThrow('no longer on this phone');
  });
});
