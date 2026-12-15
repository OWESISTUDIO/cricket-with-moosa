/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { withRetries } from '../src/engine/replayReliability';
import {
  formatBytes,
  joinedVideoName,
  joinedVideoStamp,
  matchDay,
  matchVideoBytes,
  rankVideoMatches,
  recoverOpenPieces,
  videosBlocked,
  type VideoCarrier,
} from '../src/engine/storage';
import { recordingBytesPerHour, recordingMinutesLeft, recordingTimeText } from '../src/engine/storageGuard';
import { fileUri } from '../src/store/videoFiles';

/**
 * Pass 47B (cut/player): neighbours of the 46B fixes, one shape over.
 * NOT clean.
 *
 * 1. Sizes plain, the fold: plainSizes kept a NaN/Infinity entry
 *    first, so the real size beside it never won and the total
 *    read 0 for a present recording; videoFileSizes itself handed
 *    out non-finite sizes (Infinity read present everywhere, was
 *    excluded from every total, and poisoned the join-reuse bar).
 *    Settings still newline-joined its paths key — a newline in a
 *    stored path statted as fragments and totalled 0 (the Videos
 *    screen's JSON key, this twin).
 * 2. Non-finite rest, continued: recoverOpenPieces left a piece
 *    stamped end=NaN/Infinity neither open nor cuttable nor
 *    recovered; videosBlocked blocked delete forever on a NaN
 *    startedAt; matchDay printed Invalid Date instead of the
 *    created day; rankVideoMatches' NaN limit emptied the list
 *    (Infinity read as no limit); withRetries ran fn zero times
 *    on attempts=NaN, retried forever on Infinity, and timed out
 *    instantly on timeoutMs=Infinity; the storage guard printed
 *    NaN minutes for an unknown quality / non-finite rate.
 * 3. Invalid percent, one scheme over: fileUri rode content:/
 *    https: forms with invalid encoding or %00 through to
 *    player/share/stat; moveVideoFile deleted the destination
 *    before failing a move from a no-file form.
 * 4. Sweep keep, continued: an uppercase-hash joined name (which
 *    joinedVideoName itself lets through) parsed as no stamp, so
 *    the sweep could never order it; a 400-digit stamp read as
 *    Infinity and ordered against every real stamp; a kept name
 *    with an unparseable stamp swept like delete-all, newer joins
 *    included; keepBase protected a same-named stale join when
 *    the kept file lived outside the cache (or named no file).
 *
 * Stale pins dispositioned (pin-only): replayPass36b/46b keepPath
 * shape (keepBase cache-dir guard above).
 *
 * Swept clean: cutPlan/windowInOpenPiece/reelPick spans and
 * counts, duplicate bookings/moments, working-file cache+nonce
 * at every caller, gone-set keys on both highlights screens,
 * player retry/status, break-reel/saveFull landing guards.
 * Residuals unchanged: legacy-clean rescue, saveFullSavedStamp
 * duplicate after restart (FAISAL tradeoff), '/../' identity
 * not collapsed.
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
const videoFiles = read('src/store/videoFiles.ts');
const settings = read('src/app/settings.tsx');

const carrier = (extra: Partial<VideoCarrier> = {}): VideoCarrier => ({
  setup: { id: 'm1', title: 'A vs B' },
  events: [],
  recordings: [{ path: '/s/a.mp4', start: 0, end: 100_000 }],
  ...extra,
});

describe('pass 47B cut/player', () => {
  it('a non-finite size never poisons the fold or the stat', () => {
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(matchVideoBytes(carrier(), new Map([['file:///s/a.mp4', bad], ['/s/a.mp4', 100]]))).toBe(100);
      expect(matchVideoBytes(carrier(), new Map([['/s/a.mp4', 100], ['file:///s/a.mp4', bad]]))).toBe(100);
      expect(matchVideoBytes(carrier(), new Map([['/s/a.mp4', bad]]))).toBe(0);
    }
    expect(videoFiles).toContain('Number.isFinite(info.size)');
    // Settings keys its paths as JSON like the Videos screen.
    expect(settings).toContain('JSON.stringify(allRecordingPaths(allMatches))');
    expect(settings).not.toContain("allRecordingPaths(allMatches).join('\\n')");
  });

  it('non-finite stamps/limits align with the rest of the engine', () => {
    expect(recoverOpenPieces([{ path: '/s/a.mp4', start: 1000, end: Number.POSITIVE_INFINITY }], 9000))
      .toEqual([{ path: '/s/a.mp4', start: 1000, end: 9000 }]);
    expect(recoverOpenPieces([{ path: '/s/a.mp4', start: 1000, end: Number.NaN }], 9000))
      .toEqual([{ path: '/s/a.mp4', start: 1000, end: 9000 }]);
    expect(recoverOpenPieces([{ path: '/s/a.mp4', start: 1000, end: 5000 }], 9000))
      .toEqual([{ path: '/s/a.mp4', start: 1000, end: 5000 }]);
    expect(videosBlocked(carrier({ startedAt: Number.NaN }), false)).toBe(false);
    expect(videosBlocked(carrier({ startedAt: 123 }), false)).toBe(true);
    expect(matchDay(carrier({ startedAt: Number.NaN, createdAt: 123 }))).toBe(123);
    expect(matchDay(carrier({ startedAt: Number.POSITIVE_INFINITY, createdAt: 123 }))).toBe(123);
    expect(matchDay(carrier({ startedAt: 456, createdAt: 123 }))).toBe(456);
    expect(matchDay(carrier())).toBe(0);
    const two = [carrier(), carrier({ setup: { id: 'm2', title: 'C vs D' } })];
    expect(rankVideoMatches(two, new Map(), new Map(), Number.NaN)).toHaveLength(2);
    expect(rankVideoMatches(two, new Map(), new Map(), Number.POSITIVE_INFINITY)).toHaveLength(2);
    expect(rankVideoMatches(two, new Map(), new Map(), 1.9)).toHaveLength(1);
    expect(rankVideoMatches(two, new Map(), new Map(), -1)).toHaveLength(0);
    expect(formatBytes(1023.6)).toBe('1 KB');
    expect(formatBytes(1023.4)).toBe('1023 B');
  });

  it('the cut retry discipline survives non-finite options', async () => {
    let calls = 0;
    const flaky = async () => {
      calls++;
      if (calls < 3) throw new Error('extractor not ready');
      return 'made.mp4';
    };
    await expect(withRetries(flaky, { attempts: Number.NaN, sleep: async () => undefined })).resolves.toBe('made.mp4');
    expect(calls).toBe(3);
    calls = 0;
    await expect(withRetries(flaky, { attempts: Number.POSITIVE_INFINITY, sleep: async () => undefined })).resolves.toBe('made.mp4');
    expect(calls).toBe(3);
    // An Infinity timeout is no timeout, not an instant one.
    await expect(withRetries(async () => 'made.mp4', { timeoutMs: Number.POSITIVE_INFINITY })).resolves.toBe('made.mp4');
    await expect(withRetries(async () => 'made.mp4', { timeoutMs: Number.NaN })).resolves.toBe('made.mp4');
    // A non-finite delay is the default pause, not a hang/throw.
    let tries = 0;
    await expect(withRetries(async () => {
      tries++;
      if (tries < 2) throw new Error('muxer hiccup');
      return 'made.mp4';
    }, { delaysMs: [Number.NaN], sleep: async () => undefined })).resolves.toBe('made.mp4');
  });

  it('the storage guard never prints NaN minutes', () => {
    expect(recordingBytesPerHour(999 as 1080)).toBe(recordingBytesPerHour(1080));
    expect(recordingMinutesLeft(1_000_000_000, Number.NaN)).toBe(0);
    expect(recordingMinutesLeft(1_000_000_000, Number.POSITIVE_INFINITY)).toBe(0);
    expect(recordingTimeText(Number.NaN)).toBe('about 0 min');
    expect(recordingTimeText(Number.POSITIVE_INFINITY)).toBe('about 0 min');
    expect(recordingTimeText(90.7)).toBe('about 1 h 30 min');
    expect(recordingTimeText(25)).toBe('about 25 min');
  });

  it('invalid encodings name no file in any scheme; a no-file move deletes nothing', () => {
    for (const form of ['content://media/%ZZ', 'content://media/a%00b', 'https://x/a%ZZ.mp4', 'content://media/%ED%A0%80']) {
      expect(fileUri(form), form).toBe('');
    }
    expect(fileUri('content://media/1')).toBe('content://media/1');
    expect(fileUri('content://media/a%20b')).toBe('content://media/a%20b');
    expect(videoFiles).toContain('if (!fileUri(from) || !fileUri(to)) return false;');
    expect(videoFiles).toContain('if (!fileUri(path)) return false;');
  });

  it('the sweep can order every name joinedVideoName makes, and only those', () => {
    expect(joinedVideoStamp(joinedVideoName('m1', '2-100-ABC'), 'm1')).toEqual([2, 100]);
    expect(joinedVideoStamp(`cwm-full-m1-${'9'.repeat(400)}-100-x.mp4`, 'm1')).toBeNull();
    expect(joinedVideoStamp('cwm-full-m1-2-9000-abc-part1-123.mp4', 'm1')).toEqual([2, 9000]);
    // Unparseable kept stamp: sweep nothing rather than everything.
    expect(videoFiles).toContain('if (keepName && !keepStamp) return;');
    // keepBase only for a kept file inside this cache.
    expect(videoFiles).toContain("keepPlain.slice(0, keepPlain.lastIndexOf('/')) === cachePlain");
  });
});
