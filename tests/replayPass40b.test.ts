/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { hasOpenRecordingPiece, type VideoCarrier } from '../src/engine/storage';

/**
 * Pass 40B (cut/player): fresh duplicate/partial sweep past 39B's
 * gallery single-flight/stamp and partial-join signalling.
 *
 * NEW found — the open tail was the un-signalled partial, twice:
 * 1. playableMatchVideoInfo reported partial only for a fresh join
 *    that skipped a missing/unreadable piece. While the tail piece
 *    was still being written, recordingPieces hands out the closed
 *    pieces only, so Watch/Download/Share presented that subset as
 *    the whole match (single piece and cached join included).
 *    hasOpenRecordingPiece now names a still-open piece that belongs
 *    to the handed-out set (legacy-clean preference mirrored), every
 *    return path reports it, the in-flight key carries it (a caller
 *    with an open tail must not inherit another call's whole flag),
 *    and the Videos notes no longer blame unreadable files alone.
 *    The closed set's join still caches under its own stamp — that
 *    stamp names exactly the closed set.
 * 2. saveFullVideoOnce discarded waitForReadableVideos' answer and
 *    never size-checked the plan: a missing/unreadable piece was
 *    skipped by the cutter, the partial copy landed in the gallery
 *    as the full match, and the saved stamp then blocked every
 *    retry. An open tail did the same and the next close saved the
 *    whole match beside the partial (duplicate). The background
 *    save has no note to warn with, so it now lands no partial and
 *    records no stamp; the next close retries the whole set, and
 *    Videos Download still hands out a partial with its warning.
 *
 * Swept clean: explicit re-tap cuts/downloads (deliberate copies,
 * busy-claimed), break-reel partial re-cut on plan change, native
 * subset/incompatible-piece fallback (no JS-visible signal; the
 * cutter's designed keep-the-rest behaviour), VideoPlayer retry.
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
const studio = read('src/camera/CameraStudio.tsx');
const matchVideo = read('src/store/matchVideo.ts');
const videos = read('src/app/videos.tsx');

const carrier = (recordings: VideoCarrier['recordings']): VideoCarrier => ({
  setup: { id: 'm1', title: 'A vs B' },
  events: [],
  recordings,
});

describe('pass 40B cut/player', () => {
  it('hasOpenRecordingPiece mirrors the recordingPieces set', () => {
    // Ordinary tail still open: closed pieces are part of the match.
    expect(hasOpenRecordingPiece(carrier([
      { path: '/a.mp4', start: 0, end: 1000 },
      { path: '/b.mp4', start: 1000 },
    ]))).toBe(true);
    // All closed: whole.
    expect(hasOpenRecordingPiece(carrier([{ path: '/a.mp4', start: 0, end: 1000 }]))).toBe(false);
    // Legacy clean tail with only clean closed pieces: still partial.
    expect(hasOpenRecordingPiece(carrier([
      { path: '/a-clean.mp4', start: 0, end: 1000, kind: 'clean' },
      { path: '/b-clean.mp4', start: 1000, kind: 'clean' },
    ]))).toBe(true);
    // Ordinary closed pieces own the set; a clean open piece is not
    // part of what is handed out, so it is not a partial.
    expect(hasOpenRecordingPiece(carrier([
      { path: '/a.mp4', start: 0, end: 1000 },
      { path: '/b-clean.mp4', start: 1000, kind: 'clean' },
    ]))).toBe(false);
    // An ordinary open piece switches a clean-only match's set.
    expect(hasOpenRecordingPiece(carrier([
      { path: '/a-clean.mp4', start: 0, end: 1000, kind: 'clean' },
      { path: '/b.mp4', start: 1000 },
    ]))).toBe(true);
    // Blank paths and no recordings are not pieces.
    expect(hasOpenRecordingPiece(carrier([{ path: '  ', start: 0 }]))).toBe(false);
    expect(hasOpenRecordingPiece(carrier(undefined))).toBe(false);
  });

  it('every playable return reports the open tail, keyed per caller', () => {
    // 41B superseded the keying: the flight is per closed set and
    // the open tail is applied per caller over the shared result —
    // keying by it let two callers join concurrently onto the same
    // cache name and sweep each other's working file.
    expect(matchVideo).toContain('const openTail = hasOpenRecordingPiece(m);');
    expect(matchVideo.split('openTail && !info.partial')).toHaveLength(3);
    // The skipped-piece fresh join is partial regardless.
    expect(matchVideo).toContain('if (unreadable.length || missingPiece || vanished || nowUnreadable) return { path: made, partial: true };');
    expect(matchVideo).toContain('JSON.stringify([canonicalId(m.setup.id), piecesStamp(m)])');
    // Notes name both partial shapes on Watch/Download/Share.
    expect(videos.split('only part of the match')).toHaveLength(4);
    expect(videos.split('still open or could not be read')).toHaveLength(4);
  });

  it('saveFullVideo lands no partial and stamps none', () => {
    const save = studio.slice(studio.indexOf('async function saveFullVideoOnce'));
    // Open tail: skipped before permission/join, no stamp recorded
    // (the only stamp write stays after the gallery copy lands).
    expect(save).toContain('if (hasOpenRecordingPiece(m)) return;');
    expect(save.indexOf('if (hasOpenRecordingPiece(m)) return;')).toBeLessThan(
      save.indexOf('MediaLibrary.requestPermissionsAsync'),
    );
    // Missing/unreadable: the wait's answer is read and the plan is
    // size-checked, returning before the join, the gallery copy and
    // the stamp.
    expect(save).toContain('const unreadable = await waitForReadableVideos(');
    expect(save).toContain('if (unreadable.length || plan.some((x) => !((planSizes.get(x.path) ?? 0) > 0))) return;');
    expect(save.indexOf('unreadable.length')).toBeLessThan(save.indexOf('makeHighlightsReliable'));
    expect(save.split('saveFullSavedStamp.set')).toHaveLength(2);
    expect(save.indexOf('saveFullSavedStamp.set(matchId, stamp);')).toBeGreaterThan(
      save.indexOf('MediaLibrary.Asset.create'),
    );
  });
});
