/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { cutPlan, inOpenPiece, recorded, windowInOpenPiece, type Moment, type Recording } from '../src/engine/clips';
import { canonicalTrim } from '../src/live/inputLimits';

/**
 * Pass 42B (cut/player): fresh canonical-path / gone-accounting sweep
 * past 41B's blank/padded cut-plan fix.
 *
 * NEW found:
 * 1. clips canonicalised paths with plain trim while recordingPieces
 *    and videoFileSizes use canonicalTrim: a format-char-padded path
 *    (zero-width / fullwidth) survived into the plan pointing at a
 *    name no size-map key matched — a present piece read as missing
 *    and the cutter was handed a path that is not the file. A path of
 *    only format chars was "recorded" here and no piece at all in
 *    recordingPieces. One canonical form everywhere now.
 * 2. Both highlights screens built their gone-file set from RAW
 *    recording paths and compared it against raw paths, while the
 *    size map is keyed canonical: a padded-but-present piece was
 *    marked gone — Clip hidden, reel shrunk, "files gone" banner
 *    over a recording that is right there. A blank path also counted
 *    as a finished piece in VideoHighlights' set. Canonical, blank-
 *    dropped, deduped now; covering checks compare canonical too.
 * 3. All three screens keyed their size/gone effect by paths joined
 *    with '\n': a newline inside a stored path collided two
 *    different file sets into one key (['a\nb'] vs ['a', 'b']), so
 *    the effect never re-ran when the set changed between them and
 *    sizes/gone froze stale. JSON keys now.
 *
 * Stale pins dispositioned (pin-only, code was right): 25B/26B/27B
 * native ad-teardown pins (stop/disarm try-wrapped by a later native
 * pass), 29B import-line pin (41B added videoFileSizes), 31B
 * joinedPath rename pin (41B joined.path). 24/24 in those files.
 *
 * Swept clean: cut-plan generation/takeover/sliver/duplicate-moment
 * permutations, windowInOpenPiece span algebra, single-flight join
 * and cache-reuse partial signalling, break-reel plan-change/dead/
 * partial-retry cycle, saveFullVideo recheck/stamp ordering, Videos
 * Watch/Download/Share partialNow + busy/confirm claims, VideoPlayer
 * retry/status/unmount, delivered-cut ownership on both highlights
 * screens, permission-before-cut timing, empty picks, ad watchdog
 * generation guard and JS ended/failed clearing, retry/timeout
 * discipline. Residuals unchanged from 41B (legacy-clean gone-file
 * not rescued same tap; ordinary-missing with a whole legacy set
 * warns instead of switching) — a safe rescue needs coverage proof
 * the note wording depends on, not a minimal change. Also noted:
 * saveFullSavedStamp is in-memory, so a restart + camera close with
 * an unchanged set saves a second gallery copy; persisting it would
 * block re-save after the user deletes the gallery copy, so the
 * tradeoff is FAISAL's call, not a silent change.
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
const videoHighlights = read('src/scoring/VideoHighlights.tsx');
const playerVideos = read('src/scoring/PlayerVideos.tsx');
const videos = read('src/app/videos.tsx');

const moment = (at: number): Moment => ({ index: 0, kind: 'six', at, over: '1.1', label: '6', team: 0 });

describe('pass 42B cut/player', () => {
  it('format-char paths canonicalise like recordingPieces and the size map', () => {
    const zw = '\u200b/a.mp4\u200b'; // zero-width padded: plain trim keeps it
    expect(canonicalTrim(zw)).toBe('/a.mp4');
    const piece: Recording = { path: zw, start: 0, end: 100_000 };
    expect(cutPlan([moment(50_000)], [piece])).toEqual([{ path: '/a.mp4', segments: [[41_000, 54_000]] }]);
    // A path of only format chars is not a piece anywhere.
    const ghost: Recording = { path: '\u200b\ufeff', start: 0, end: 100_000 };
    expect(recorded(moment(50_000), [ghost])).toBe(false);
    expect(inOpenPiece(moment(50_000), [{ path: '\u200b', start: 0 }])).toBe(false);
    expect(cutPlan([moment(50_000)], [ghost, piece])).toEqual([{ path: '/a.mp4', segments: [[41_000, 54_000]] }]);
    // Window-tail word agrees: ghost open piece is no tail.
    expect(windowInOpenPiece(moment(98_000), [piece, { path: '\u200b', start: 100_000 }])).toBe(false);
    expect(windowInOpenPiece(moment(98_000), [piece, { path: ' /b.mp4 ', start: 100_000 }])).toBe(true);
  });

  it('highlights gone sets are canonical, blank-dropped, JSON-keyed', () => {
    for (const src of [videoHighlights, playerVideos]) {
      // 43B superseded the canonicalTrim pins: gone accounting now
      // keys on plainRecordingPath (canonical + file:// stripped),
      // the form cutPlan hands out.
      expect(src).toContain('plainRecordingPath,');
      expect(src).toContain('JSON.stringify([...new Set(');
      expect(src).toContain('plainRecordingPath(r.path)).filter(Boolean)');
      expect(src).toContain('gonePaths.has(plainRecordingPath(r.path))');
      expect(src).not.toContain("join('\\n')");
      expect(src).not.toContain("split('\\n')");
    }
    // VideoHighlights also requires a real span, like PlayerVideos.
    expect(videoHighlights).toContain('r.end != null && Number.isFinite(r.start) && Number.isFinite(r.end) && r.end > r.start).map((r) => plainRecordingPath(r.path))'); // 46B: finite stamps, as the engine reads them
  });

  it('Videos sizes effect is JSON-keyed, not newline-joined', () => {
    expect(videos).toContain('JSON.stringify(allRecordingPaths(allMatches))');
    expect(videos).toContain('videoFileSizes(JSON.parse(pathsKey) as string[])');
    expect(videos).not.toContain("join('\\n')");
  });
});
