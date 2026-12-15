/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { cutPlan, inOpenPiece, plainRecordingPath, recorded, type Moment, type Recording } from '../src/engine/clips';
import { finishingPiecePaths, fullVideoPlan, hasOpenPiece, recordingPaths, recordingPieces, type VideoCarrier } from '../src/engine/storage';

/**
 * Pass 43B (cut/player): fresh stored-form sweep past 42B's
 * canonical-path/gone-accounting fix.
 *
 * NEW found:
 * 1. A piece stored as a file:// URI (imported/restored record —
 *    the size/delete wrappers all tolerate that form) rode through
 *    cutPlan/recordingPieces untouched, but the cutter takes plain
 *    paths only: it was handed a URI it cannot open, the highlights
 *    attempt file was built inside a 'file://…' directory, and
 *    Asset.create/share prefixed the result a second time
 *    ('file://file://…'). A present recording produced no video and
 *    no gallery save. plainRecordingPath is the one form plans,
 *    gone sets, finishing-piece waits and recordingPaths now key
 *    on; only the URI form is percent-decoded (a plain path's '%'
 *    is part of the file's real name), and a bare 'file://' is no
 *    piece at all. The same file booked plain in one match and as
 *    a URI in another also counted twice in Videos totals and was
 *    not recognised as still-used when the other match's videos
 *    were deleted.
 * 2. cutPlan read legacy-clean kind raw ('clean' only) while
 *    recordingPieces/hasOpenRecordingPiece read it canonically: a
 *    kind stored 'Clean'/' clean ' was ordinary in the cut plan,
 *    so the composited piece could win the span and bake its
 *    ads/graphics into the highlights. Canonical in both now.
 *
 * Superseded pins: 42B's canonicalTrim gone-accounting pins in
 * both highlights screens (plainRecordingPath supersedes
 * canonical-only keying), updated in replayPass42b.test.ts.
 *
 * Swept clean: cut-plan generation/takeover/sliver/duplicate
 * permutations, windowInOpenPiece span algebra, single-flight join
 * and cache-reuse partial signalling, break-reel plan-change/dead/
 * partial-retry cycle and gone landing, saveFullVideo recheck/
 * stamp ordering, Videos Watch/Download/Share partialNow + busy/
 * confirm claims, VideoPlayer retry/status/unmount, delivered-cut
 * ownership, permission-before-cut timing, empty picks, ad
 * ended/failed clearing, retry/timeout discipline. Residuals
 * unchanged: legacy-clean gone-file not rescued same tap;
 * ordinary-missing with a whole legacy set warns instead of
 * switching; saveFullSavedStamp in-memory duplicate gallery copy
 * after restart (FAISAL tradeoff, not silently changed).
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
const videoHighlights = read('src/scoring/VideoHighlights.tsx');
const playerVideos = read('src/scoring/PlayerVideos.tsx');

const moment = (at: number): Moment => ({ index: 0, kind: 'six', at, over: '1.1', label: '6', team: 0 });
const carrier = (recordings: Recording[]): VideoCarrier => ({ setup: { id: 'm1', title: 'A vs B' }, events: [], recordings });

describe('pass 43B cut/player', () => {
  it('file:// pieces plan, join and account in plain form', () => {
    expect(plainRecordingPath('file:///storage/Movies/a.mp4')).toBe('/storage/Movies/a.mp4');
    expect(plainRecordingPath(' FILE://localhost/storage/My%20Match/a.mp4 ')).toBe('/storage/My Match/a.mp4');
    expect(plainRecordingPath('file:/storage/a.mp4')).toBe('/storage/a.mp4');
    // A plain path is the file's real name: '%' is not decoded away.
    expect(plainRecordingPath('/storage/a%20b.mp4')).toBe('/storage/a%20b.mp4');
    // Not plain forms are no piece (44B supersedes "stay as stored":
    // the cutter/dir/Asset chain broke on them exactly as on file://).
    expect(plainRecordingPath('content://media/external/video/1')).toBe('');
    expect(plainRecordingPath('file://')).toBe('');
    expect(recorded(moment(50_000), [{ path: 'file://', start: 0, end: 100_000 }])).toBe(false);
    expect(inOpenPiece(moment(50_000), [{ path: 'file://', start: 0 }])).toBe(false);
    expect(hasOpenPiece(carrier([{ path: 'file://', start: 0 }]))).toBe(false);

    const piece: Recording = { path: 'file:///storage/Movies/a.mp4', start: 0, end: 100_000 };
    expect(cutPlan([moment(50_000)], [piece])).toEqual([{ path: '/storage/Movies/a.mp4', segments: [[41_000, 54_000]] }]);
    expect(recordingPieces(carrier([piece]))[0]?.path).toBe('/storage/Movies/a.mp4');
    expect(fullVideoPlan(carrier([piece]))).toEqual([{ path: '/storage/Movies/a.mp4', segments: [[0, 100_000]] }]);
    // The finishing-piece wait names the plan's plain form, or
    // waitForReadableVideos never waits on the piece just closed.
    expect(finishingPiecePaths([piece], ['/storage/Movies/a.mp4'])).toEqual(['/storage/Movies/a.mp4']);
    // One file, two stored forms: one path for sizes/totals/delete.
    expect(recordingPaths(carrier([piece, { path: '/storage/Movies/a.mp4', start: 100_000, end: 200_000 }])))
      .toEqual(['/storage/Movies/a.mp4']);
  });

  it('legacy-clean kind is canonical in the cut plan too', () => {
    const ordinary: Recording = { path: '/comp.mp4', start: 0, end: 100_000 };
    for (const kind of ['Clean', ' clean ', 'CLEAN']) {
      const clean = { path: '/clean.mp4', start: 0, end: 100_000, kind } as unknown as Recording;
      expect(cutPlan([moment(50_000)], [ordinary, clean])).toEqual([{ path: '/clean.mp4', segments: [[41_000, 54_000]] }]);
      // And recordingPieces agrees it is the legacy set, not ordinary.
      expect(recordingPieces(carrier([ordinary, clean])).map((r) => r.path)).toEqual(['/comp.mp4']);
    }
  });

  it('both highlights screens key gone accounting on the plain form', () => {
    for (const src of [videoHighlights, playerVideos]) {
      expect(src).toContain('plainRecordingPath,');
      expect(src).toContain('plainRecordingPath(r.path)).filter(Boolean)');
      expect(src).toContain('gonePaths.has(plainRecordingPath(r.path))');
      expect(src).not.toContain('canonicalTrim(r.path)');
    }
  });
});
