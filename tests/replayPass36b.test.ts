/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Pass 36B (cut/player): neighbours of the pass 35B fixes, plus the
 * disposition of the stale pins 35B itself left behind.
 *
 * Disposition: the keepBase sweep pin went stale again — the listing
 * name, keepName and keepBase are now all canonicalTrimmed (format
 * chars and wider whitespace than String.trim), same-or-safer.
 * Updated in place in replayReliability and in the 35B test.
 * (Other full-suite failures at pass start are the parallel 36A/36C
 * areas and their in-flight edits, not cut/player.)
 *
 * NEW found sweeping the other cut sites for 35B's gone-screen guard:
 * 1. The break-highlights reel read `cyc.gone` only when the cut
 *    LANDED: leaving the camera, turning the slate off, or the break
 *    moving on during the up-to-6s readability wait still started
 *    the full cut (90s a try) for a reel nobody would play.
 * 2. PlayerVideos' Batting/Bowling switch locked on the busy STATE,
 *    which lands after render: a fast cut-then-switch slipped past
 *    it and put the spinner/note under the wrong side — the exact
 *    bug the lock's comment claims to prevent. Every other handler
 *    on these screens guards on the ref; this one now does too.
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
const highlights = read('src/scoring/VideoHighlights.tsx');
const playerVideos = read('src/scoring/PlayerVideos.tsx');
const studio = read('src/camera/CameraStudio.tsx');

describe('pass 36B cut/player', () => {
  it('the keepBase stale pins are the canonicalTrim form', () => {
    expect(read('tests/replayReliability.test.ts')).toContain(
      "expect(videoFiles).toContain('canonicalTrim(n) === keepBase'); // 36B",
    );
    expect(read('tests/replayPass35b.test.ts')).toContain('canonicalTrim(n) === keepName');
    const videoFiles = read('src/store/videoFiles.ts');
    expect(videoFiles).toContain('canonicalTrim(n) === keepName || canonicalTrim(n) === keepBase');
    // Both sides of the comparison are canonicalised, not just one.
    expect(videoFiles).toContain('keepName = keepName ? canonicalTrim(keepName) : null;');
    expect(videoFiles).toContain('? canonicalTrim(keepPlain.slice(keepPlain.lastIndexOf'); // 47B pin: keepBase only inside the cache
  });

  it('pass 35B invariants still hold', () => {
    for (const src of [highlights, playerVideos]) {
      const stat = src.indexOf('await videoFileSizes(plan.map');
      const dialog = src.indexOf('requestPermissionsAsync');
      const wait = src.indexOf('await waitForReadableVideos');
      const cut = src.indexOf('makeHighlightsReliable(');
      expect(src.indexOf('if (!mountedRef.current) return;', stat)).toBeLessThan(dialog);
      const guard = src.indexOf('if (!mountedRef.current) return;', wait);
      expect(guard).toBeGreaterThan(wait);
      expect(guard).toBeLessThan(cut);
    }
    expect(playerVideos).toContain('const ended = (chosen.length ? chosen : usable).every(');
  });

  it('leaving during the break-reel readability wait starts no cut', () => {
    const wait = studio.indexOf('const unreadable = await waitForReadableVideos(plan.map');
    const cut = studio.indexOf('const made = await makeHighlightsReliable(');
    const guard = studio.indexOf('if (cyc.gone || cyc.key !== cutKey) {', wait);
    expect(wait).toBeGreaterThan(-1);
    expect(guard).toBeGreaterThan(wait);
    expect(guard).toBeLessThan(cut);
    // A new break still gets its cut: busy clearing changes no effect
    // dependency, so the guard bumps the retry tick unless gone.
    const block = studio.slice(guard, cut);
    expect(block).toContain('if (!cyc.gone) setTimeout(() => setBreakRetryTick((t) => t + 1), 0);'); // 37B: deferred past the busy-clearing finally
    expect(block).toContain('return;');
    // The landing discard stays as the backstop for leaving mid-cut.
    expect(studio).toContain('if (cyc.key === cutKey && !cyc.gone) {');
  });

  it('the Batting/Bowling switch locks on the busy ref, not the state', () => {
    expect(playerVideos).toContain('onChange={(v) => { if (!busyRef.current) { setSide(v); setNote(null); } }}'); // 37B: note clears with the switch
    expect(playerVideos).not.toContain('if (!busy) setSide(v)');
  });
});
