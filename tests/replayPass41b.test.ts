/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { cutPlan, inOpenPiece, recorded, windowInOpenPiece, type Moment, type Recording } from '../src/engine/clips';

/**
 * Pass 41B (cut/player): fresh concurrency/TOCTOU/partial sweep past
 * 40B's open-tail signalling.
 *
 * NEW found:
 * 1. 40B keyed playableMatchVideoInfo's single-flight by the open
 *    tail, so two callers on the same closed set (snapshots either
 *    side of the tail opening) joined concurrently onto the same
 *    cache name: the first to land swept the other's same-stamp
 *    working file from under its muxer and moved over the file it
 *    was about to hand out. One flight per closed set now; the
 *    shared work reports only a skipped-piece partial and each
 *    caller applies its own open tail. (39B/40B pins updated.)
 * 2. saveFullVideoOnce checked open-tail/missing/unreadable BEFORE
 *    the minutes-long join only: the camera reopening during the
 *    join (new tail open or a piece closed into the set), a piece
 *    deleted under the cutter, or the match going away still landed
 *    a partial in the gallery stamped as the full match, blocking
 *    the retry. It re-reads the match after the join (set check
 *    last, no await before the copy) and discards with no stamp.
 *    Videos Watch/Download/Share had the snapshot twin: partialNow
 *    re-reads the match after the join before presenting it whole.
 * 3. A moment in a closed piece whose window tail sits in the open
 *    piece (a replay just closed the piece) cut truncated with no
 *    word — inOpenPiece only names the moment itself. windowInOpen
 *    Piece names the uncovered window span, and both highlights
 *    screens fold it into their still-recording note.
 * 4. cutPlan let a blank-path piece win a span on start order (plan
 *    pointed at no file, real covering footage lost) and handed
 *    padded paths through untrimmed (callers' trimmed size maps
 *    never matched, piece read as missing). Blank is not a piece in
 *    recorded/inOpenPiece either, mirroring recordingPieces.
 *
 * Swept clean: break-reel plan-change re-cut and partial retries,
 * VideoPlayer retry/status sync, delivered-cut ownership on both
 * highlights screens, permission-before-cut timing, reel/full/clip
 * empty picks, sponsor-ad ended/failed clearing. Residual: a
 * preferred legacy-clean piece whose file is gone is signalled
 * partial (someGone) but not rescued from the ordinary fallback in
 * the same tap; ordinary-set-missing with a whole legacy-clean set
 * likewise warns/throws plainly instead of switching sets.
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
const matchVideo = read('src/store/matchVideo.ts');
const studio = read('src/camera/CameraStudio.tsx');
const videos = read('src/app/videos.tsx');
const videoHighlights = read('src/scoring/VideoHighlights.tsx');
const playerVideos = read('src/scoring/PlayerVideos.tsx');

const moment = (at: number): Moment => ({ index: 0, kind: 'six', at, over: '1.1', label: '6', team: 0 });

describe('pass 41B cut/player', () => {
  it('one flight per closed set; open tail applied per caller', () => {
    expect(matchVideo).toContain('JSON.stringify([canonicalId(m.setup.id), piecesStamp(m)])');
    expect(matchVideo).not.toContain('piecesStamp(m), hasOpenRecordingPiece(m)');
    // Both the existing-flight and fresh-flight returns apply it.
    expect(matchVideo.split('openTail && !info.partial ? { path: info.path, partial: true } : info')).toHaveLength(3);
    // Inner work reports only the skipped-piece partial.
    expect(matchVideo).toContain('if (unreadable.length || missingPiece || vanished || nowUnreadable) return { path: made, partial: true };');
  });

  it('saveFullVideo re-reads the match after the join, set check last', () => {
    const save = studio.slice(studio.indexOf('async function saveFullVideoOnce'));
    const joinAt = save.indexOf('makeHighlightsReliable');
    const recheckAt = save.indexOf('const now = getMatch(matchId);');
    const copyAt = save.indexOf('MediaLibrary.Asset.create');
    expect(joinAt).toBeGreaterThan(-1);
    expect(recheckAt).toBeGreaterThan(joinAt);
    expect(recheckAt).toBeLessThan(copyAt);
    expect(save).toContain('if (!now || hasOpenRecordingPiece(now) || piecesStamp(now) !== stamp) return;');
    // Piece deleted/unreadable under the cutter is rechecked too,
    // and the stamp is still written only after the copy lands.
    expect(save).toContain('const afterSizes = await videoFileSizes(plan.map((x) => x.path));');
    expect(save.indexOf('saveFullSavedStamp.set(matchId, stamp);')).toBeGreaterThan(copyAt);
    expect(save.split('saveFullSavedStamp.set')).toHaveLength(2);
  });

  it('Videos re-reads the match before presenting a join whole', () => {
    expect(videos).toContain('const partialNow = (mm: StoredMatch, partial: boolean): boolean => {');
    expect(videos).toContain('return !fresh || hasOpenRecordingPiece(fresh) || piecesStamp(fresh) !== piecesStamp(mm);');
    // Watch, Download and Share all pass through it.
    expect(videos.split('const partial = partialNow(mm, joinedPartial);')).toHaveLength(4);
  });

  it('windowInOpenPiece names a truncated window tail', () => {
    const closed: Recording = { path: '/a.mp4', start: 0, end: 100_000 };
    const open: Recording = { path: '/b.mp4', start: 100_000 };
    // Six 2 s before the piece closed; its 4 s after-span is in the
    // open tail.
    expect(windowInOpenPiece(moment(98_000), [closed, open])).toBe(true);
    // Window fully inside the closed piece: whole clip.
    expect(windowInOpenPiece(moment(50_000), [closed, open])).toBe(false);
    // No open piece: truncated by the recording ending is all there is.
    expect(windowInOpenPiece(moment(98_000), [closed])).toBe(false);
    // A closed piece also covering the tail (legacy clean under the
    // ordinary open tail): nothing is missing.
    expect(windowInOpenPiece(moment(98_000), [closed, open, { path: '/c-clean.mp4', start: 90_000, end: 110_000, kind: 'clean' }])).toBe(false);
    // Moment itself only in the open piece is inOpenPiece's word.
    expect(windowInOpenPiece(moment(105_000), [closed, open])).toBe(false);
    expect(inOpenPiece(moment(105_000), [closed, open])).toBe(true);
    // Before-span in a gap, tail covered: not an open-piece partial.
    expect(windowInOpenPiece(moment(5_000), [{ path: '/a.mp4', start: 0, end: 100_000 }, open])).toBe(false);
  });

  it('both highlights screens fold the window tail into still-recording', () => {
    expect(videoHighlights).toContain('windowInOpenPiece(m, recordings)');
    expect(playerVideos).toContain('windowInOpenPiece(x.moment, recs.get(x.matchId) ?? [])');
  });

  it('blank paths are not pieces; padded paths are trimmed in the plan', () => {
    const blank: Recording = { path: '  ', start: 40_000, end: 60_000 };
    const real: Recording = { path: ' /a.mp4 ', start: 0, end: 100_000 };
    // The blank piece starts later and would have won the span.
    expect(cutPlan([moment(50_000)], [real, blank])).toEqual([{ path: '/a.mp4', segments: [[41_000, 54_000]] }]);
    expect(recorded(moment(50_000), [blank])).toBe(false);
    expect(inOpenPiece(moment(50_000), [{ path: '', start: 0 }])).toBe(false);
    // Non-finite spans never enter the plan.
    expect(cutPlan([moment(50_000)], [{ path: '/x.mp4', start: 0, end: Number.POSITIVE_INFINITY }])).toEqual([]);
  });
});
