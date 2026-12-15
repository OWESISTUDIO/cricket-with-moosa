/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Pass 35B (cut/player): neighbours of the pass 34B fixes, plus the
 * disposition of the 2 full-suite failures at pass start (1702/1704).
 *
 * Disposition: both stale, neither a regression.
 * 1. replayReliability `n === keepBase`: the sweep now compares
 *    `n.trim() === keepBase` (keepBase itself is trimmed, as keepName
 *    already was) — same-or-safer, pin updated in place.
 * 2. teamLogo `default:LION` rejected: case/space normalisation to
 *    the canonical bundled marker is deliberate (remoteStoragePass33
 *    pins ' DEFAULT:LION ' -> 'default:lion'); the normalised value
 *    still names only a bundled logo, never a fetch. Expectation
 *    updated in place.
 *
 * NEW found sweeping unmount/empty neighbours of 34B:
 * 1. 34B settled permission before the cut, but the guard sat after
 *    the dialog: leaving during the preceding size stat still popped
 *    the permission dialog over the next screen, on both cut screens.
 * 2. Leaving during the up-to-6s readability wait after permission
 *    still started the full minutes-long cut for a gone screen; its
 *    result could only be discarded afterwards.
 * 3. PlayerVideos reel with every usable moment still in an open
 *    piece picks an empty chosen: `ended` was vacuously true and the
 *    note claimed "not recorded" for a recording still being written
 *    (VideoHighlights' empty-chosen branch; the twin lacked it).
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
const highlights = read('src/scoring/VideoHighlights.tsx');
const playerVideos = read('src/scoring/PlayerVideos.tsx');

describe('pass 35B cut/player', () => {
  it('the 2 full-suite failures are the updated stale forms', () => {
    expect(read('tests/replayReliability.test.ts')).toContain(
      "expect(videoFiles).toContain('canonicalTrim(n) === keepBase'); // 36B",
    );
    expect(read('src/store/videoFiles.ts')).toContain('canonicalTrim(n) === keepName || canonicalTrim(n) === keepBase');
    const teamLogo = read('tests/teamLogo.test.ts');
    expect(teamLogo).toContain("expect(sanitizeLogoUrl('default:LION')).toBe('default:lion');");
    expect(teamLogo).not.toContain("'default:lion.png', 'default:LION'");
    // The deliberate normalisation this rests on is still pinned.
    expect(read('tests/remoteStoragePass33.test.ts')).toContain(
      "expect(logo.sanitizeLogoUrl(' DEFAULT:LION ')).toBe('default:lion');",
    );
  });

  it('pass 34B invariants still hold', () => {
    for (const src of [highlights, playerVideos]) {
      expect(src.indexOf('requestPermissionsAsync')).toBeLessThan(src.indexOf('makeHighlightsReliable('));
      expect(src.match(/requestPermissionsAsync/g)).toHaveLength(1);
      const window_ = src.slice(src.indexOf('Sharing.isAvailableAsync'), src.indexOf('Sharing.shareAsync'));
      expect(window_).toContain('if (!mountedRef.current) {');
      expect(window_).toContain('delivered = null;');
      expect(src).toContain('Video ready to share — not saved to the gallery.');
      expect(src).not.toContain("sharing ? 'Video ready.'");
    }
  });

  it('leaving during the size check pops no permission dialog', () => {
    for (const src of [highlights, playerVideos]) {
      const stat = src.indexOf('await videoFileSizes(plan.map');
      const dialog = src.indexOf('requestPermissionsAsync');
      const guard = src.indexOf('if (!mountedRef.current) return;', stat);
      expect(stat).toBeGreaterThan(-1);
      expect(guard).toBeGreaterThan(stat);
      expect(guard).toBeLessThan(dialog);
    }
  });

  it('leaving during the readability wait starts no cut', () => {
    for (const src of [highlights, playerVideos]) {
      const wait = src.indexOf('await waitForReadableVideos');
      const cut = src.indexOf('makeHighlightsReliable(');
      const guard = src.indexOf('if (!mountedRef.current) return;', wait);
      expect(wait).toBeGreaterThan(-1);
      expect(guard).toBeGreaterThan(wait);
      expect(guard).toBeLessThan(cut);
    }
  });

  it('an empty player reel pick says still-recording, not not-recorded', () => {
    expect(playerVideos).toContain('const ended = (chosen.length ? chosen : usable).every(');
    const empty = playerVideos.slice(
      playerVideos.indexOf('if (!chosen.length) {'),
      playerVideos.indexOf('if (!plan.length) {'),
    );
    expect(empty).toContain('usable.some((x) => inOpenPiece(x.moment, recs.get(x.matchId) ?? []))');
    expect(empty).toContain('openPieceNote(ended, false)');
    // The empty check runs before the plan check it would otherwise
    // fall into with a vacuously-true ended.
    expect(playerVideos.indexOf('if (!chosen.length) {')).toBeLessThan(
      playerVideos.indexOf('if (!plan.length) {'),
    );
  });
});
