/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { cutPlan, plainRecordingPath, reelPick, windowInOpenPiece, type Moment, type Recording } from '../src/engine/clips';
import { fullVideoPlan, hasOpenPiece, piecesStamp, recoverOpenPieces, type VideoCarrier } from '../src/engine/storage';
import { fileUri } from '../src/store/videoFiles';

/**
 * Pass 46B (cut/player): neighbours of the 45B fixes, one shape over.
 *
 * 1. Working file cache+nonce: the highlights screens moved in 45B;
 *    CameraStudio's break reel and saveFull join were the flagged
 *    twin (landed by the parallel 46C lane — pinned here so the
 *    cut/player invariant is whole). saveFull's in-flight/saved
 *    keys were still the raw match id, matchVideo's 45B twin: id
 *    forms of one match joined concurrently and landed two gallery
 *    copies. Canonical now.
 * 2. Sweep %-name: the delete path was plain+raw entry in 45B, but
 *    the keep comparison keyed the raw keepPath — a URI-form
 *    keepPath's encoded base never matched the directory entry, so
 *    the sweep deleted the file it was told to keep. Plain-ised.
 * 3. Duplicate booking: an exact duplicate (either form, any kind
 *    spelling) stamps and plans as the single piece; duplicate
 *    moments/pieces cut once.
 * 4. Non-finite align, the rest: hasOpenPiece (delete-block dead
 *    end), recoverOpenPieces (Infinity/NaN ends), cutPlan /
 *    windowInOpenPiece spans, reelPick count, the readability
 *    wait's timeout, and the highlights screens' gone/covering
 *    checks all read finite stamps/spans like the engine now.
 * 5. No-file forms: an invalid percent/UTF-8 encoding in a file
 *    URI decoded-fell-back to a literal '%ZZ' path (recorded said
 *    yes, cutter opened nothing); fileUri rode no-file file:
 *    forms (%2F, host, NUL) through to player/share/stat and
 *    manufactured %00/replacement-char URIs from plain ones.
 * 6. Wait plain, one wrapper over: videoFileSizes keyed the raw
 *    form, so a file:// piece statted present but every plain
 *    lookup read it gone. Plain-keyed like the wait.
 *
 * Stale pins dispositioned (pin-only, invariants unchanged):
 * replayPass28b (oversize-sample branch reshaped sampleSize; both
 * advance() calls guarded, Highlights.kt advances all guarded),
 * replayPass29b/32b (CameraStudio fileUri import/Asset.create,
 * 45C; cacheDirectoryPath import, 46C).
 *
 * Swept clean: sweep stamp ordering/keep-name, joined-name
 * encoding, single-flight join, gone-set races, player
 * retry/status, break-reel landing guards. Residuals unchanged:
 * legacy-clean rescue, saveFullSavedStamp duplicate after restart
 * (FAISAL tradeoff), '/../' identity not collapsed.
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
const studio = read('src/camera/CameraStudio.tsx');
const videoFiles = read('src/store/videoFiles.ts');
const videoHighlights = read('src/scoring/VideoHighlights.tsx');
const playerVideos = read('src/scoring/PlayerVideos.tsx');
const matchVideo = read('src/store/matchVideo.ts');

const moment = (at: number): Moment => ({ index: 0, kind: 'six', at, over: '1.1', label: '6', team: 0 });
const carrier = (recordings: Recording[]): VideoCarrier => ({ setup: { id: 'm1', title: 'A vs B' }, events: [], recordings });

describe('pass 46B cut/player', () => {
  it('every working file goes in the cache with a nonce; saveFull keys canonical', () => {
    // Break reel + gallery join (46C, the 45B-flagged twin).
    expect(studio.match(/const dir = \(await cacheDirectoryPath\(\)\) \|\| first\.slice\(0, first\.lastIndexOf\('\/'\)\);/g)).toHaveLength(2);
    expect(studio).toContain('break-highlights-${String(state.innings.length)}-${String(Date.now())}-${nonce}-${String(attempt)}.mp4');
    expect(studio).toContain('full-match-${String(Date.now())}-${nonce}-${String(attempt)}.mp4');
    expect(studio).not.toContain('const dir = first.slice(0, first.lastIndexOf(\'/\'));');
    // Canonical in-flight/saved keys, matchVideo's twin.
    expect(studio.match(/matchId = canonicalId\(matchId\);/g)).toHaveLength(2);
    expect(matchVideo).toContain('JSON.stringify([canonicalId(m.setup.id), piecesStamp(m)])');
  });

  it('the sweep keeps the kept file in either form, and deletes the real %-name', () => {
    expect(videoFiles).toContain('const keepPlain = keepPath ? plainPath(keepPath) : \'\';'); // 47B pin: keepBase only inside the cache
    expect(videoFiles).toContain(".map((n) => `${plainPath(FS.cacheDirectory ?? '')}/${n}`);");
  });

  it('a duplicate booking stamps and plans as one piece; duplicate moments cut once', () => {
    const single = carrier([{ path: '/s/a.mp4', start: 0, end: 100_000 }]);
    const dup = carrier([
      { path: '/s/a.mp4', start: 0, end: 100_000 },
      { path: 'file:///s/a.mp4', start: 0, end: 100_000 },
      { path: '/s/a.mp4', start: 0, end: 100_000, kind: 'junk' as Recording['kind'] },
    ]);
    expect(piecesStamp(dup)).toBe(piecesStamp(single));
    expect(fullVideoPlan(dup)).toEqual(fullVideoPlan(single));
    const plan = cutPlan([moment(50_000), moment(50_000)], [...(dup.recordings ?? []), ...(dup.recordings ?? [])]);
    expect(plan).toEqual([{ path: '/s/a.mp4', segments: [[41_000, 54_000]] }]);
  });

  it('non-finite stamps/spans/counts align with the engine', () => {
    expect(hasOpenPiece(carrier([{ path: '/s/a.mp4', start: Number.NaN }]))).toBe(false);
    expect(hasOpenPiece(carrier([{ path: '/s/a.mp4', start: Number.POSITIVE_INFINITY }]))).toBe(false);
    expect(hasOpenPiece(carrier([{ path: '/s/a.mp4', start: 0 }]))).toBe(true);
    expect(recoverOpenPieces([{ path: '/s/a.mp4', start: 1000 }], Number.POSITIVE_INFINITY)).toEqual([{ path: '/s/a.mp4', start: 1000, end: 1000 }]);
    expect(recoverOpenPieces([{ path: '/s/a.mp4', start: Number.NaN }], 9000)).toEqual([{ path: '/s/a.mp4', start: Number.NaN, end: 9000 }]);
    const recs: Recording[] = [{ path: '/s/a.mp4', start: 0, end: 100_000 }];
    expect(cutPlan([moment(50_000)], recs, Number.NaN, Number.POSITIVE_INFINITY)).toEqual(cutPlan([moment(50_000)], recs));
    expect(cutPlan([moment(50_000)], recs, -5, -5)).toEqual(cutPlan([moment(50_000)], recs));
    const openTail: Recording[] = [{ path: '/s/a.mp4', start: 0, end: 51_000 }, { path: '/s/b.mp4', start: 51_000 }];
    expect(windowInOpenPiece(moment(50_000), openTail, Number.NaN, Number.NaN)).toBe(true);
    expect(reelPick([moment(1), moment(2), moment(3)], -1)).toEqual([]);
    expect(reelPick([moment(1), moment(2)], Number.NaN)).toHaveLength(2);
    expect(reelPick([moment(Number.POSITIVE_INFINITY), moment(2)], 5).map((m) => m.at)).toEqual([2]);
    // The wait cannot hang on a non-finite timeout; sizes key plain.
    expect(videoFiles).toContain('Number.isFinite(timeoutMs) ? Math.min(60_000, Math.max(0, timeoutMs)) : 0'); // 51B: finite waits capped at a minute too
    expect(videoFiles).toContain('paths.map((p) => plainPath(p)).filter(Boolean)');
    // Screens' gone/covering checks read finite stamps only.
    for (const src of [videoHighlights, playerVideos]) {
      expect(src.match(/Number\.isFinite\(r\.start\) && Number\.isFinite\(r\.end\)/g)).toHaveLength(2);
    }
  });

  it('invalid encodings and no-file file: forms name no file anywhere', () => {
    for (const form of ['file:///storage/a%ZZb.mp4', 'file:///storage/%ED%A0%80.mp4', 'file:///storage/%C3%28.mp4']) {
      expect(plainRecordingPath(form), form).toBe('');
    }
    expect(plainRecordingPath('file:///storage/a%252Fb.mp4')).toBe('/storage/a%2Fb.mp4');
    for (const form of ['file:///storage/a%2Fb.mp4', 'file://host/storage/a.mp4', 'file:///storage/a%00b.mp4', 'file:Movies/a.mp4', '/storage/a\0b.mp4', '/storage/\uD800.mp4']) {
      expect(fileUri(form), form).toBe('');
    }
    // Query/fragment and surplus slashes plain-ise; well-formed stays.
    expect(fileUri('file:///storage/a.mp4?t=5')).toBe('file:///storage/a.mp4');
    expect(fileUri('file:////storage/a.mp4')).toBe('file:///storage/a.mp4');
    expect(fileUri('file:///storage/a%20b.mp4')).toBe('file:///storage/a%20b.mp4');
    expect(fileUri('FILE:///data/x.mp4')).toBe('FILE:///data/x.mp4');
    expect(fileUri('content://media/1')).toBe('content://media/1');
    expect(fileUri('Movies/a.mp4')).toBe('Movies/a.mp4');
    expect(fileUri('//storage/a.mp4')).toBe('file:///storage/a.mp4');
  });
});
