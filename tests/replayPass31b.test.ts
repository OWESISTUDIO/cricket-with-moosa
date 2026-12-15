/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Pass 31B (cut/player): neighbours of the pass 30B fixes, plus the
 * CameraStudio purity flag from 30C.
 *
 * 1. Break-reel leak, two branches over: a key change while the reel
 *    was playing nulled the only reference to its file (kept "until it
 *    ends", then forgotten), and leaving the camera screen mid-break
 *    orphaned the reel — or a cut still in flight landed on a dead
 *    screen's ref, where nothing deleted or played it.
 * 2. matchVideo join orphans: the stale sweep only runs on success,
 *    so a join that failed outright left its timed-out part files in
 *    the cache. Attempts are tracked and deleted in a finally, the
 *    delivered file kept (the highlights discipline, one caller over).
 * 3. Silent "Video ready": highlights/player cuts that neither saved
 *    to the gallery nor could share claimed ready while the file sat
 *    unreachable in the recordings folder.
 * 4. Silent ad, start branch: fileAudio.start() returning false (the
 *    feed thread would not start) ran the ad without sound and with
 *    no noaudio word, unlike the onFailed branch beside it.
 * 5. goLive purity: not a render impurity — goLive runs only from the
 *    LIVE button's onPress. The debounce claim moved to a module-level
 *    tap-time helper with the same 1 s window and stamp-before-gates
 *    order, so the lint is satisfied without a suppression and the
 *    timing is unchanged.
 * Native code cannot compile in this repo's tests, so the native
 * invariant is pinned here like the earlier passes.
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
const studio = read('src/camera/CameraStudio.tsx');
const matchVideo = read('src/store/matchVideo.ts');
const highlights = read('src/scoring/VideoHighlights.tsx');
const playerVideos = read('src/scoring/PlayerVideos.tsx');
const view = read('modules/live-studio/android/src/main/java/expo/modules/livestudio/LiveStudioView.kt');

describe('pass 31B cut/player', () => {
  it('pass 30B invariants still hold', () => {
    const cycle = studio.slice(studio.indexOf('const breakCycleOn ='), studio.indexOf('if (!granted) {'));
    expect(cycle).toContain('const dropBreakFile = () => {');
    expect(cycle.match(/dropBreakFile\(\);/g)).toHaveLength(3);
    for (const src of [highlights, playerVideos]) {
      expect(src).toContain(
        'void deleteVideoFiles(attempts.filter((path) => path !== delivered || !mountedRef.current)).catch(() => undefined);', // 33B: gone screen deletes delivered too
      );
    }
  });

  it('a break key change while playing keeps the reel reference until it ends', () => {
    const keyChange = studio.slice(studio.indexOf('if (cyc.key !== key) {'), studio.indexOf('if (cyc.dead) return;'));
    expect(keyChange).toContain('if (!cyc.playing) dropBreakFile();');
    // The leak: nulling the reference while playing forgot the file.
    expect(keyChange).not.toContain('cyc.file = null');
    // planKey cleared in the same branch, so the post-playback cycle
    // run drops the old reel on plan mismatch and re-cuts.
    expect(keyChange).toContain("cyc.planKey = '';");
  });

  it('leaving the camera screen deletes the reel and discards an in-flight cut', () => {
    const unmount = studio.slice(studio.indexOf('const breakHl = useRef'), studio.indexOf('const clearSuggest'));
    expect(unmount).toContain('cyc.gone = true;');
    expect(unmount).toContain('if (stale) void deleteVideoFiles([stale]).catch(() => undefined);');
    // A cut landing after unmount is discarded (and deleted by the
    // existing else branch), never landed on the dead ref.
    expect(studio).toContain('if (cyc.key === cutKey && !cyc.gone) {');
    // The cycle effect clears the flag while mounted (StrictMode
    // remount in dev must not kill the cycle for the whole break).
    const cycle = studio.slice(studio.indexOf('const breakCycleOn ='), studio.indexOf('const dropBreakFile'));
    expect(cycle).toContain('cyc.gone = false;');
  });

  it('a failed match-video join deletes its attempt files, keeps the delivered one', () => {
    expect(matchVideo).toContain('deleteVideoFiles');
    expect(matchVideo).toContain('const attempts: string[] = [];');
    expect(matchVideo).toContain('attempts.push(path);');
    expect(matchVideo).toContain('let delivered: string | null = null;');
    expect(matchVideo).toContain('delivered = joined.path;'); // 42B pin: 41B renamed joinedPath -> joined.path
    expect(matchVideo).toContain(
      'void deleteVideoFiles(attempts.filter((path) => path !== delivered)).catch(() => undefined);',
    );
    // The finally covers the throw path the success-only sweep missed.
    expect(matchVideo.indexOf('delivered = joined.path;')).toBeLessThan(matchVideo.indexOf('} finally {'));
  });

  it('a cut neither saved nor shareable does not claim "Video ready"', () => {
    for (const src of [highlights, playerVideos]) {
      expect(src).toContain('let sharing ='); // let since 32B: a throwing share flips it false
      expect(src).toContain(
        "sharing ? 'Video ready to share — not saved to the gallery.' : 'Video could not be saved or shared — check gallery permission and free space, then try again.'", // 34B: not-saved said aloud
      );
    }
  });

  it('an ad whose audio feed would not start says noaudio, like onFailed', () => {
    const from = view.indexOf('val audioStarted = fileAudio.start');
    const adStart = view.slice(from, view.indexOf('armAdWatchdog(', from));
    // Both the onFailed branch and the would-not-start branch report.
    expect(adStart.match(/"state" to "noaudio"/g)).toHaveLength(2);
    expect(adStart.indexOf('if (audioStarted)')).toBeLessThan(adStart.lastIndexOf('"state" to "noaudio"'));
  });

  it('goLive debounce is a tap-time claim, same window, no render impurity', () => {
    const claim = studio.slice(studio.indexOf('function claimGoLiveTap'), studio.indexOf('const RED'));
    expect(claim).toContain('const now = Date.now();');
    expect(claim).toContain('if (now - last.current < 1000) return false;');
    expect(claim).toContain('last.current = now;');
    const goLive = studio.slice(studio.indexOf('async function goLive()'), studio.indexOf('function toggleLiveBreak'));
    expect(goLive).toContain('if (!claimGoLiveTap(lastGoLiveTap)) return;');
    expect(goLive).not.toContain('Date.now()');
    // Stamp before the Pro gate, as before; only caller is onPress.
    expect(goLive.indexOf('claimGoLiveTap')).toBeLessThan(goLive.indexOf("router.push('/pro'"));
    expect(studio).toContain('onPress={() => (streaming ? stop() : void goLive())}');
  });
});
