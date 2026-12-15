/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Pass 33B (cut/player): neighbours of the pass 32B fixes.
 *
 * 1. Unmount deleted the delivered cut from under its own save/share:
 *    32B's cleanup deleted deliveredRef on unmount unconditionally,
 *    but make() was still in flight through the permission dialog and
 *    the gallery copy — leaving then made Asset.create fail silently
 *    (caught, saved=false) and the share sheet open on a deleted
 *    file, over the next screen, with no word. An in-flight cut now
 *    owns its file: cleanup skips it, make() re-checks mounted right
 *    before the share sheet and discards, and its finally deletes
 *    the delivered file too when the screen is already gone (left
 *    during the share sheet) instead of leaking it ownerless.
 * 2. Videos Download asked gallery permission only after the
 *    whole-match join — the exact saveFullVideo fault 32B fixed in
 *    CameraStudio, alive on this screen: dialog over the next
 *    screen, refusal throwing minutes of joining away.
 * 3. Videos Watch had no unmount guard at all (Share got one in
 *    32B): a join landing after leaving popped the player modal
 *    over the next screen. Share's guard also sat before the
 *    availability await, leaving that window open.
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
const highlights = read('src/scoring/VideoHighlights.tsx');
const playerVideos = read('src/scoring/PlayerVideos.tsx');
const videos = read('src/app/videos.tsx');

describe('pass 33B cut/player', () => {
  it('pass 32B invariants still hold', () => {
    for (const src of [highlights, playerVideos]) {
      expect(src).toContain('deliveredRef.current = delivered;');
      const guard = src.slice(src.indexOf('deliveredRef.current = delivered;'), src.indexOf('MediaLibrary.Asset.create')); // 34B: permission now asked before the cut
      expect(guard).toContain('if (!mountedRef.current) {');
      expect(src).toContain('sharing = false;');
    }
    const share = videos.slice(videos.indexOf('const share ='), videos.indexOf('const remove ='));
    expect(share.indexOf('if (!mountedRef.current) return;')).toBeLessThan(share.indexOf('Sharing.shareAsync'));
    expect(videos).toContain("setNote('Sharing did not open — Download saves it to the gallery instead.');");
  });

  it('unmount does not delete a delivered cut its own make() is still saving/sharing', () => {
    for (const src of [highlights, playerVideos]) {
      const cleanup = src.slice(src.indexOf('mountedRef.current = false;'), src.indexOf('const [note'));
      expect(cleanup).toContain('if (stale && !busyRef.current) void deleteVideoFiles([stale]).catch(() => undefined);');
      expect(cleanup).not.toContain('if (stale) void deleteVideoFiles');
    }
  });

  it('leaving during permission/gallery-copy discards before the share sheet', () => {
    for (const src of [highlights, playerVideos]) {
      const afterSave = src.slice(src.indexOf('MediaLibrary.Asset.create'), src.indexOf('Sharing.shareAsync'));
      expect(afterSave).toContain('if (!mountedRef.current) {');
      expect(afterSave).toContain('delivered = null;');
      expect(afterSave).toContain('deliveredRef.current = null;');
      expect(afterSave).toContain('return;');
    }
  });

  it('a cut landing on a gone screen is deleted in the finally, not leaked ownerless', () => {
    for (const src of [highlights, playerVideos]) {
      expect(src).toContain(
        'void deleteVideoFiles(attempts.filter((path) => path !== delivered || !mountedRef.current)).catch(() => undefined);',
      );
    }
  });

  it('Videos Download settles gallery permission before joining the match', () => {
    const download = videos.slice(videos.indexOf('const download ='), videos.indexOf('const share ='));
    expect(download.indexOf('requestPermissionsAsync')).toBeLessThan(download.indexOf('playableMatchVideo'));
    expect(download).toContain("setNote('Gallery permission is off, so the video could not be saved.');");
    expect(download.indexOf('MediaLibrary.Asset.create')).toBeGreaterThan(download.indexOf('playableMatchVideo'));
  });

  it('Videos Watch and Share do not pop over the next screen after leaving', () => {
    const watch = videos.slice(videos.indexOf('const watch ='), videos.indexOf('const download ='));
    expect(watch.indexOf('if (!mountedRef.current) return;')).toBeGreaterThan(watch.indexOf('playableMatchVideo'));
    expect(watch.indexOf('if (!mountedRef.current) return;')).toBeLessThan(watch.indexOf('setWatching'));
    const share = videos.slice(videos.indexOf('const share ='), videos.indexOf('const remove ='));
    // One guard after the join, one right before the sheet itself.
    expect(share.match(/if \(!mountedRef\.current\) return;/g)).toHaveLength(2);
    expect(share.lastIndexOf('if (!mountedRef.current) return;')).toBeGreaterThan(share.indexOf('isAvailableAsync'));
    expect(share.lastIndexOf('if (!mountedRef.current) return;')).toBeLessThan(share.indexOf('Sharing.shareAsync'));
  });
});
