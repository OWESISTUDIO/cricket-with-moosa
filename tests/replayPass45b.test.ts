/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { cutPlan, inOpenPiece, plainRecordingPath, recorded, type Moment, type Recording } from '../src/engine/clips';
import { fullVideoPlan, hasOpenRecordingPiece, piecesStamp, recordingPieces, type VideoCarrier } from '../src/engine/storage';
import { fileUri } from '../src/store/videoFiles';

/**
 * Pass 45B (cut/player): fresh permutations past 44B.
 *
 * NEW found:
 * 1. Both highlights screens built the cut's working file beside
 *    the source piece: a readable piece in a folder the app cannot
 *    write (imported DCIM recording, root '/a.mp4' with dir '')
 *    failed every attempt, and a delivered cut there sat outside
 *    the app-owned delete guard so the grace cleanup leaked it.
 *    Working files go in the cache now (the matchVideo join's
 *    home; source dir only as no-cache fallback), with a nonce —
 *    two cuts in one cache folder in one millisecond shared a
 *    working name and muxed over each other. (CameraStudio's
 *    beside-source attempts are the parallel camera lane — flagged.)
 * 2. The joined-cache sweep appended the directory entry to the
 *    cache URI: a joined name carrying '%' (encoded match id)
 *    became a URI again and the delete decoded it onto a nested
 *    path that does not exist — the real file was never swept.
 *    The sweep builds plain dir + raw entry now.
 * 3. One piece booked twice (plain + file:// forms both survive
 *    the sanitizer's raw-path dedupe) counted as two pieces: a
 *    single recording took the join route instead of playing
 *    directly. recordingPieces dedupes the exact piece and sorts
 *    totally (start/end/path/kind), so the same set stored in
 *    another order stamps the same; piecesStamp hashes the kind
 *    canonically; cutPlan/fullVideoPlan break identical-stamp
 *    ties by path, not storage order.
 * 4. Non-finite stamps were only half-aligned: cutPlan excluded
 *    them, but recorded()/inOpenPiece claimed an Infinity-ended
 *    piece covered every moment (Clip offered, plan empty),
 *    recordingPieces handed fullVideoPlan a segment ending at
 *    Infinity and piecesStamp a name the sweep cannot parse, and
 *    moments() kept an at=Infinity ball. All finite now.
 * 5. Path forms naming no file rode through as pieces: a URI
 *    '%2F' decoded into an invented nested path (a different
 *    file for cutter and delete guard), and a NUL / lone
 *    surrogate name truncated/replacement-charred into another
 *    name at every File/stat call. No piece now. fileUri no
 *    longer manufactures a host URI from a relative path
 *    ('file://Movies/a.mp4', which a host-ignoring resolver reads
 *    as '/a.mp4'), and a loopback/raw-space file URI is
 *    plain-ised and re-encoded instead of riding through.
 * 6. waitForReadableVideos keyed raw forms: a file:// piece (or
 *    waitPaths in the other form) never matched, the native
 *    check read the URI as unreadable, and the finishing piece
 *    was never waited on. Plain form both sides now.
 * 7. matchVideo's in-flight key used the raw match id while the
 *    cache name canonicalises it: id forms of one match joined
 *    concurrently onto the same cache/working names.
 *
 * Superseded pins: the in-flight key string in replayPass40b/41b
 * (canonicalId added); stale source strings in replayPass30b
 * (videoFiles import, broken by 44B's fileUri + this cache import)
 * and replayTriggers (plain-path covering check). NOT touched:
 * remoteStoragePass33/34/35
 * stale recordingPieces/file:// pins (parallel D lane, as 44B).
 *
 * Swept clean: kind/enum forms, duplicate/out-of-order moments,
 * EOF/start-exact windows, reel counts (0/negative/NaN), cache
 * stamp/reuse/sweep ordering, single-flight join, gone-set
 * races, permission-before-cut, unmount guards (incl. the new
 * cache-dir await), empty picks/reel, player retry/status,
 * blank-name playerClips. Residuals unchanged: legacy-clean
 * rescue, saveFullSavedStamp duplicate after restart (FAISAL
 * tradeoff), '/../' identity not collapsed.
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
const videoHighlights = read('src/scoring/VideoHighlights.tsx');
const playerVideos = read('src/scoring/PlayerVideos.tsx');
const videoFiles = read('src/store/videoFiles.ts');
const matchVideo = read('src/store/matchVideo.ts');

const moment = (at: number): Moment => ({ index: 0, kind: 'six', at, over: '1.1', label: '6', team: 0 });
const carrier = (recordings: Recording[]): VideoCarrier => ({ setup: { id: 'm1', title: 'A vs B' }, events: [], recordings });

describe('pass 45B cut/player', () => {
  it('working files go in the cache, with a nonce; sweep deletes the real %-name', () => {
    for (const src of [videoHighlights, playerVideos]) {
      expect(src).toContain('const dir = (await cacheDirectoryPath()) || first.slice(0, first.lastIndexOf(\'/\'));');
      expect(src).toContain('const nonce = Math.random().toString(36).slice(2, 8);');
      expect(src).toContain('-${nonce}-${String(attempt)}.mp4');
      // The unmount recheck lands after the cache-dir await.
      expect(src.indexOf('cacheDirectoryPath()')).toBeLessThan(src.indexOf('makeHighlightsReliable('));
    }
    expect(videoFiles).toContain(".map((n) => `${plainPath(FS.cacheDirectory ?? '')}/${n}`);");
    expect(videoFiles).not.toContain(".map((n) => `${FS.cacheDirectory ?? ''}${n}`);");
  });

  it('one piece booked twice is one piece; set identity is order-free', () => {
    const dup = carrier([
      { path: '/s/a.mp4', start: 0, end: 100_000 },
      { path: 'file:///s/a.mp4', start: 0, end: 100_000 },
    ]);
    expect(recordingPieces(dup)).toHaveLength(1);
    expect(fullVideoPlan(dup)).toEqual([{ path: '/s/a.mp4', segments: [[0, 100_000]] }]);
    const a: Recording = { path: '/s/a.mp4', start: 0, end: 100 };
    const b: Recording = { path: '/s/b.mp4', start: 0, end: 200 };
    expect(recordingPieces(carrier([a, b])).map((r) => r.path)).toEqual(recordingPieces(carrier([b, a])).map((r) => r.path));
    expect(piecesStamp(carrier([a, b]))).toBe(piecesStamp(carrier([b, a])));
    // Kind spelling is not a different set.
    const clean = (kind: string): Recording => ({ path: '/s/c.mp4', start: 0, end: 100, kind: kind as Recording['kind'] });
    expect(piecesStamp(carrier([clean('Clean')]))).toBe(piecesStamp(carrier([clean('clean')])));
    // Identical stamps cut from the same file either storage order.
    const tie = (paths: string[]) => cutPlan([moment(50_000)], paths.map((path) => ({ path, start: 0, end: 100_000 })));
    expect(tie(['/s/b.mp4', '/s/a.mp4'])).toEqual(tie(['/s/a.mp4', '/s/b.mp4']));
    expect(tie(['/s/a.mp4', '/s/b.mp4'])[0]?.path).toBe('/s/a.mp4');
  });

  it('non-finite stamps cover nothing and plan nothing', () => {
    const infEnd: Recording[] = [{ path: '/s/a.mp4', start: 0, end: Number.POSITIVE_INFINITY }];
    expect(recorded(moment(50_000), infEnd)).toBe(false);
    expect(inOpenPiece(moment(50_000), infEnd)).toBe(false);
    expect(recordingPieces(carrier(infEnd))).toEqual([]);
    expect(fullVideoPlan(carrier(infEnd))).toEqual([]);
    expect(recorded(moment(Number.POSITIVE_INFINITY), [{ path: '/s/a.mp4', start: 0 }])).toBe(false);
    expect(hasOpenRecordingPiece(carrier([{ path: '/s/a.mp4', start: Number.NaN }]))).toBe(false);
    // A finite closed piece beside the broken one still works.
    const mixed = carrier([...infEnd, { path: '/s/b.mp4', start: 0, end: 100_000 }]);
    expect(recordingPieces(mixed).map((r) => r.path)).toEqual(['/s/b.mp4']);
    expect(recorded(moment(50_000), mixed.recordings ?? [])).toBe(true);
  });

  it('forms naming no file are no piece; fileUri manufactures no host', () => {
    for (const form of [
      'file:///storage/a%2Fb.mp4', 'file:///storage/a%2fb.mp4',
      '/storage/a\0b.mp4', 'file:///storage/a%00b.mp4',
      '/storage/\uD800.mp4', '/storage/\uDC00.mp4',
    ]) {
      expect(plainRecordingPath(form), form).toBe('');
      expect(recorded(moment(50_000), [{ path: form, start: 0, end: 100_000 }]), form).toBe(false);
    }
    // A valid surrogate pair and an encoded '%' are real names.
    expect(plainRecordingPath('/storage/\uD83C\uDFCF.mp4')).toBe('/storage/\uD83C\uDFCF.mp4');
    expect(plainRecordingPath('file:///storage/a%252Fb.mp4')).toBe('/storage/a%2Fb.mp4');
    expect(fileUri('Movies/a.mp4')).toBe('Movies/a.mp4');
    expect(fileUri('')).toBe('');
    expect(fileUri('file://localhost/storage/a b.mp4')).toBe('file:///storage/a%20b.mp4');
    expect(fileUri('file:///storage/a b.mp4')).toBe('file:///storage/a%20b.mp4');
    expect(fileUri('FILE:///data/x.mp4')).toBe('FILE:///data/x.mp4');
    expect(fileUri('content://media/1')).toBe('content://media/1');
  });

  it('readability wait and in-flight join key on canonical forms', () => {
    expect(videoFiles).toContain('const unique = [...new Set(paths.map((p) => plainPath(p)).filter(Boolean))];');
    expect(videoFiles).toContain('waitPaths.map((w) => plainPath(w)).includes(p)');
    expect(matchVideo).toContain('JSON.stringify([canonicalId(m.setup.id), piecesStamp(m)])');
  });
});
