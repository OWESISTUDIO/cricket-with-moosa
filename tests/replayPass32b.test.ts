/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Pass 32B (cut/player): neighbours of the pass 31B fixes.
 *
 * 1. Delivered-cut leak: highlights/player kept the delivered file past
 *    the share sheet (the target may still be reading it) — forever.
 *    Every cut left a whole video in the recordings folder, invisible
 *    and never swept. It now goes at the next cut or on unmount; a cut
 *    landing after unmount is discarded instead of leaking on a dead
 *    ref and popping the share sheet over the next screen.
 * 2. Silent share failure: sharing availability was claimed as "Video
 *    ready" even when shareAsync threw and never opened (a dismissed
 *    sheet resolves, so the two are distinguishable). The Videos
 *    screen swallowed the same throw with no note at all.
 * 3. Silent replay audio: the ad noaudio word (31B) had no replay
 *    twin — a recording whose audio track could not be decoded, or a
 *    feed that would not start, played silently. No-track recordings
 *    (onEnded) and slow motion stay silent by design, no warning.
 * 4. saveFullVideo asked gallery permission only after the whole-match
 *    join: the dialog popped over whatever screen came next, and a
 *    refusal threw away minutes of joining. Permission first now.
 * Native code cannot compile in this repo's tests, so the native
 * invariant is pinned here like the earlier passes.
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
const studio = read('src/camera/CameraStudio.tsx');
const highlights = read('src/scoring/VideoHighlights.tsx');
const playerVideos = read('src/scoring/PlayerVideos.tsx');
const videos = read('src/app/videos.tsx');
const index = read('modules/live-studio/index.ts');
const view = read('modules/live-studio/android/src/main/java/expo/modules/livestudio/LiveStudioView.kt');

describe('pass 32B cut/player', () => {
  it('pass 31B invariants still hold', () => {
    const keyChange = studio.slice(studio.indexOf('if (cyc.key !== key) {'), studio.indexOf('if (cyc.dead) return;'));
    expect(keyChange).toContain('if (!cyc.playing) dropBreakFile();');
    expect(keyChange).not.toContain('cyc.file = null');
    for (const src of [highlights, playerVideos]) {
      expect(src).toContain(
        "sharing ? 'Video ready to share — not saved to the gallery.' : 'Video could not be saved or shared — check gallery permission and free space, then try again.'", // 34B: not-saved said aloud
      );
    }
  });

  it('the delivered cut is deleted at the next cut and on unmount, not kept forever', () => {
    for (const src of [highlights, playerVideos]) {
      expect(src).toContain('const deliveredRef = useRef<string | null>(null);');
      expect(src).toContain('deliveredRef.current = delivered;');
      // Unmount cleanup deletes it…
      const cleanup = src.slice(src.indexOf('mountedRef.current = false;'), src.indexOf('const [note'));
      expect(cleanup).toContain('if (stale && !busyRef.current) void deleteVideoFiles([stale]).catch(() => undefined);'); // 33B: in-flight cut owns it
      // …and the next cut deletes the previous one before cutting.
      const make = src.slice(src.indexOf('busyRef.current = key;'), src.indexOf('const attempts'));
      expect(make).toContain('void deleteVideoFiles([deliveredRef.current]).catch(() => undefined);');
      expect(make).toContain('deliveredRef.current = null;');
    }
  });

  it('a cut landing after unmount is discarded, no share sheet over the next screen', () => {
    for (const src of [highlights, playerVideos]) {
      const guard = src.slice(src.indexOf('deliveredRef.current = delivered;'), src.indexOf('MediaLibrary.Asset.create')); // 34B: permission now asked before the cut
      expect(guard).toContain('if (!mountedRef.current) {');
      expect(guard).toContain('delivered = null;');
      expect(guard).toContain('return;');
    }
    // Videos screen: same guard before its share sheet.
    const share = videos.slice(videos.indexOf('const share ='), videos.indexOf('const remove ='));
    expect(share.indexOf('if (!mountedRef.current) return;')).toBeLessThan(share.indexOf('Sharing.shareAsync'));
  });

  it('a share that throws is not "Video ready", and not silent on Videos', () => {
    for (const src of [highlights, playerVideos]) {
      expect(src).toContain('let sharing =');
      expect(src).toContain('sharing = false;');
      expect(src).not.toContain("shareAsync(`file://${video}`, { mimeType: 'video/mp4', dialogTitle: 'Share video' }).catch(() => undefined)");
    }
    expect(videos).toContain("setNote('Sharing did not open — Download saves it to the gallery instead.');");
    expect(videos).not.toContain('shareAsync(fileUri(path), { mimeType: \'video/mp4\', dialogTitle: \'Share video\' }).catch(() => undefined)');
  });

  it('a replay whose audio cannot be read says noaudio, like an ad', () => {
    const from = view.indexOf('val replayAudioStartedFeed');
    const replayAudio = view.slice(from, view.indexOf('armReplayWatchdog(', from));
    // Both the onFailed branch and the would-not-start branch report.
    expect(replayAudio.match(/"state" to "noaudio"/g)).toHaveLength(2);
    // Slow motion is silent by design: its branch must not warn.
    expect(replayAudio).toContain('if (!slowApplied) {');
    // The app treats noaudio as a message, never as a replay state.
    expect(index).toContain("'preparing' | 'playing' | 'ended' | 'failed' | 'noaudio'");
    const handler = studio.slice(studio.indexOf('onReplay={(e) => {'), studio.indexOf('onRecord={(e) => {'));
    expect(handler.indexOf("r.state === 'noaudio'")).toBeLessThan(handler.indexOf("r.state === 'failed'"));
    expect(handler).toContain('if (r.message) setMessage(r.message);');
  });

  it('saveFullVideo settles gallery permission before joining the match', () => {
    const save = studio.slice(studio.indexOf('async function saveFullVideo'));
    expect(save.indexOf('requestPermissionsAsync')).toBeLessThan(save.indexOf('makeHighlightsReliable'));
    expect(save).toContain('if (!perm?.granted) return;');
    expect(save).toContain('await MediaLibrary.Asset.create(fileUri(out));'); // 46B pin: 45C routed it through fileUri ('%'/'#' folder names)
    expect(save.indexOf('MediaLibrary.Asset.create')).toBeLessThan(save.indexOf('} finally {'));
  });

  it('the highlights YouTube button does not fail silently', () => {
    expect(highlights).toContain("Linking.openURL(ytUrl).catch(() => setNote('YouTube could not be opened on this phone.'))");
    expect(studio).toContain("setMessage('Facebook settings could not be opened on this phone.')");
  });
});
