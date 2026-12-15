/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Pass 34B (cut/player): neighbours of the pass 33B fixes, plus the
 * disposition of the 3 full-suite deleteVideoFiles pin failures 33C
 * noted in 30B/31B/32B.
 *
 * Disposition: all three were stale pins, already updated in place
 * with a 33B justification before this pass ran (30B + 31B finally
 * filter `path !== delivered || !mountedRef.current`, 32B cleanup
 * `stale && !busyRef.current`); verified passing here, no regression.
 *
 * NEW found sweeping unmount/permission/silent:
 * 1. Highlights/player cuts asked gallery permission only after the
 *    whole cut — the saveFullVideo (32B) / Videos Download (33B)
 *    fault, alive on both cut screens: dialog minutes after the
 *    tap. Permission now settles before the cut (after the
 *    nothing-to-cut checks, so no dialog for an empty tap); a
 *    refusal still cuts for the share sheet, and leaving during
 *    the dialog starts no cut for a gone screen.
 * 2. The share-sheet unmount guard sat before the availability
 *    await on both cut screens (Videos Share got its second guard
 *    in 33B; the cut twin did not): leaving in that window popped
 *    the sheet over the next screen on a file the finally then
 *    deleted under the share target.
 * 3. Silent gallery save: a cut whose save failed (permission off
 *    or Asset.create threw) but whose share sheet opened claimed
 *    plain "Video ready." — a dismissed sheet resolves, so nothing
 *    was handed over and nothing was in the gallery, with no word.
 *    The note now says not-saved. Videos Download's failed gallery
 *    copy likewise reported "could not make the video" though the
 *    join had worked.
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
const highlights = read('src/scoring/VideoHighlights.tsx');
const playerVideos = read('src/scoring/PlayerVideos.tsx');
const videos = read('src/app/videos.tsx');

describe('pass 34B cut/player', () => {
  it('the 30B/31B/32B deleteVideoFiles pins are the updated 33B forms', () => {
    for (const f of ['tests/replayPass30b.test.ts', 'tests/replayPass31b.test.ts']) {
      expect(read(f), f).toContain(
        "'void deleteVideoFiles(attempts.filter((path) => path !== delivered || !mountedRef.current)).catch(() => undefined);', // 33B",
      );
    }
    expect(read('tests/replayPass32b.test.ts')).toContain(
      "expect(cleanup).toContain('if (stale && !busyRef.current) void deleteVideoFiles([stale]).catch(() => undefined);'); // 33B",
    );
    for (const src of [highlights, playerVideos]) {
      expect(src).toContain('if (stale && !busyRef.current) void deleteVideoFiles([stale]).catch(() => undefined);');
      expect(src).toContain(
        'void deleteVideoFiles(attempts.filter((path) => path !== delivered || !mountedRef.current)).catch(() => undefined);',
      );
    }
  });

  it('pass 33B invariants still hold', () => {
    for (const src of [highlights, playerVideos]) {
      const afterSave = src.slice(src.indexOf('MediaLibrary.Asset.create'), src.indexOf('Sharing.shareAsync'));
      expect(afterSave).toContain('if (!mountedRef.current) {');
      expect(afterSave).toContain('deliveredRef.current = null;');
    }
    const watch = videos.slice(videos.indexOf('const watch ='), videos.indexOf('const download ='));
    expect(watch.indexOf('if (!mountedRef.current) return;')).toBeLessThan(watch.indexOf('setWatching'));
    const share = videos.slice(videos.indexOf('const share ='), videos.indexOf('const remove ='));
    expect(share.match(/if \(!mountedRef\.current\) return;/g)).toHaveLength(2);
  });

  it('cuts settle gallery permission before cutting, not after', () => {
    for (const src of [highlights, playerVideos]) {
      expect(src.indexOf('requestPermissionsAsync')).toBeLessThan(src.indexOf('makeHighlightsReliable('));
      // After the nothing-to-cut checks: no dialog for an empty tap.
      expect(src.indexOf('requestPermissionsAsync')).toBeGreaterThan(src.indexOf("highlightsFailureText('recording not found')"));
      // Leaving during the dialog starts no cut for a gone screen,
      // and a refusal does not abort (share is still the way out).
      const perm = src.slice(src.indexOf('requestPermissionsAsync'), src.indexOf('const unreadable'));
      expect(perm).toContain('if (!mountedRef.current) return;');
      expect(perm).not.toContain('perm?.granted');
      // Exactly one ask per make(): the post-cut ask is gone.
      expect(src.match(/requestPermissionsAsync/g)).toHaveLength(1);
    }
  });

  it('leaving during the share-availability check discards before the sheet', () => {
    for (const src of [highlights, playerVideos]) {
      const window_ = src.slice(src.indexOf('Sharing.isAvailableAsync'), src.indexOf('Sharing.shareAsync'));
      expect(window_).toContain('if (!mountedRef.current) {');
      expect(window_).toContain('delivered = null;');
      expect(window_).toContain('deliveredRef.current = null;');
      expect(window_).toContain('return;');
    }
  });

  it('a cut that was not saved to the gallery says so', () => {
    for (const src of [highlights, playerVideos]) {
      expect(src).toContain(
        "sharing ? 'Video ready to share — not saved to the gallery.' : 'Video could not be saved or shared — check gallery permission and free space, then try again.'",
      );
      expect(src).not.toContain("sharing ? 'Video ready.'");
    }
  });

  it('Videos Download names a failed gallery copy, not a failed join', () => {
    const download = videos.slice(videos.indexOf('const download ='), videos.indexOf('const share ='));
    expect(download).toContain("setNote('The video could not be saved to the gallery — check free space and try again.');");
    expect(download.indexOf('requestPermissionsAsync')).toBeLessThan(download.indexOf('playableMatchVideo'));
    expect(download.indexOf('MediaLibrary.Asset.create')).toBeGreaterThan(download.indexOf('playableMatchVideo'));
  });
});
