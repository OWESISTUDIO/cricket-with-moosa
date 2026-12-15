/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { cutPlan, plainRecordingPath, playerClips, recorded, type Moment, type Recording } from '../src/engine/clips';
import { isAppOwnedPath, plainPath, recordingPaths, type VideoCarrier } from '../src/engine/storage';
import { fileUri } from '../src/store/videoFiles';
import { DEFAULT_RULES, type MatchEvent, type MatchSetup } from '../src/engine/types';

/**
 * Pass 44B (cut/player): fresh permutations past 43B's file:// fix.
 *
 * NEW found:
 * 1. The non-plain forms plainRecordingPath still returned truthy —
 *    'file://host/…' (non-loopback host), 'file:relative/…', a bare
 *    relative path, content:/https: URIs, 'file://localhost' with no
 *    path, '/' alone — rode through recorded()/cutPlan as pieces:
 *    the cutter was handed a URI/relative name it cannot open, the
 *    attempt file was built inside that string, and Asset/share
 *    prefixed it again (the 43B break, one form over). They are no
 *    piece now. Supersedes 43B's "content:// stays as stored" pin
 *    (updated in replayPass43b.test.ts); plainPath already called
 *    content:// not-a-plain-path. A URI query/fragment is not part
 *    of the file name ('…/a.mp4?t=5' statted a '?' name and read as
 *    gone), and '//' / '/./' forms name the same file: they counted
 *    twice in Videos totals and the app-owned delete guard refused
 *    them, leaving the file behind on delete. plainPath now shares
 *    the one form (it percent-decoded even a plain path, so the
 *    guard judged a different name than the file on disk).
 * 2. fileUri put a plain path into the URI raw: a real name with
 *    '%', '#' or '?' (a plain path's '%' is the file's own, 43B)
 *    resolved to a different/missing name in stat, player, gallery
 *    save and share — 'a%20b.mp4' read as 'a b.mp4', 'a#b.mp4'
 *    truncated at the fragment. Segments are percent-encoded now,
 *    and both highlights screens save/share through fileUri instead
 *    of `file://${…}`. (CameraStudio's saveFull/break-reel
 *    `file://${out}` is the parallel camera lane — flagged, not
 *    touched here.)
 * 3. A piece deleted/truncated under the cutter is skipped by it:
 *    the pre-cut size/readability checks could not see that, so a
 *    partial highlights cut was presented as every moment and a
 *    partial whole-match join was cached under the full set's stamp
 *    and reused as the whole match. Both highlights screens and
 *    matchVideo re-stat/re-check after the cut (the saveFullVideo
 *    post-join recheck, their twin); the join hands out partial,
 *    uncached.
 * 4. playerClips with a blank/punctuation-only name keyed to '' and
 *    matched every blank-named player in every match.
 *
 * Superseded pins: the matchVideo partial-return string in
 * replayPass39b/40b/41b + replayReliability (vanished/nowUnreadable
 * added). NOT touched (parallel D lane, pre-existing since 43B):
 * remoteStoragePass33:426,429 / 34:236 / 35:267 still expect
 * recordingPieces to hand back the file:// form 43B plain-ised.
 *
 * Swept clean: kind/enum forms (clean-piece/legacy-clean are
 * ordinary consistently in cutPlan/recordingPieces/
 * hasOpenRecordingPiece/sanitizer), NaN/Infinity stamps and moment
 * times, duplicate/out-of-order moments, EOF/start-exact windows,
 * cache stamp/reuse/sweep ordering, single-flight join, gone-set
 * races, permission-before-cut, unmount guards, empty picks/reel,
 * player retry/status. Residuals unchanged: legacy-clean rescue,
 * saveFullSavedStamp in-memory duplicate after restart (FAISAL
 * tradeoff); '/../' identity not collapsed (delete guard refuses
 * it on purpose).
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
const videoHighlights = read('src/scoring/VideoHighlights.tsx');
const playerVideos = read('src/scoring/PlayerVideos.tsx');
const matchVideo = read('src/store/matchVideo.ts');

const moment = (at: number): Moment => ({ index: 0, kind: 'six', at, over: '1.1', label: '6', team: 0 });
const carrier = (recordings: Recording[]): VideoCarrier => ({ setup: { id: 'm1', title: 'A vs B' }, events: [], recordings });

describe('pass 44B cut/player', () => {
  it('non-plain forms are no piece; query/fragment and slash forms heal', () => {
    for (const form of [
      'file://host/storage/a.mp4', 'file://localhost', 'file://localhost/', 'file:relative/a.mp4',
      'file:', 'file://?x', 'content://media/external/video/1', 'https://x/a.mp4',
      'Movies/a.mp4', 'a.mp4', '/', 'file://localhost.evil.com/storage/a.mp4',
    ]) {
      expect(plainRecordingPath(form), form).toBe('');
      expect(recorded(moment(50_000), [{ path: form, start: 0, end: 100_000 }]), form).toBe(false);
      expect(cutPlan([moment(50_000)], [{ path: form, start: 0, end: 100_000 }]), form).toEqual([]);
    }
    // Loopback hosts and the query/fragment-free name are the file.
    expect(plainRecordingPath('file://127.0.0.1/storage/a.mp4')).toBe('/storage/a.mp4');
    expect(plainRecordingPath('file:///storage/a.mp4?t=5')).toBe('/storage/a.mp4');
    expect(plainRecordingPath('file:///storage/a.mp4#t=5')).toBe('/storage/a.mp4');
    // An encoded '?' is part of the name, and a plain '#' stays.
    expect(plainRecordingPath('file:///storage/a%3Fb.mp4')).toBe('/storage/a?b.mp4');
    expect(plainRecordingPath('/storage/a#b.mp4')).toBe('/storage/a#b.mp4');
    // Duplicate-slash / dot-segment forms are the same one file.
    expect(plainRecordingPath('file:////storage/a.mp4')).toBe('/storage/a.mp4');
    expect(plainRecordingPath('//storage//a.mp4')).toBe('/storage/a.mp4');
    expect(plainRecordingPath('/storage/./a.mp4')).toBe('/storage/a.mp4');
    expect(recordingPaths(carrier([
      { path: '//storage/a.mp4', start: 0, end: 1 },
      { path: '/storage/a.mp4', start: 1, end: 2 },
      { path: 'file:////storage/a.mp4', start: 2, end: 3 },
    ]))).toEqual(['/storage/a.mp4']);
    // The delete guard now recognises the healed form as app-owned,
    // and plainPath no longer decodes a plain path's own '%'.
    expect(isAppOwnedPath('//storage/emulated/0/Android/data/com.x/files/Movies/a.mp4', 'com.x', [])).toBe(true);
    expect(plainPath('/storage/a%20b.mp4')).toBe('/storage/a%20b.mp4');
    expect(plainPath('file:///storage/a%20b.mp4')).toBe('/storage/a b.mp4');
  });

  it('fileUri encodes a plain name; highlights save/share through it', () => {
    expect(fileUri('/storage/My Match/a%20b#c?.mp4')).toBe('file:///storage/My%20Match/a%2520b%23c%3F.mp4');
    expect(fileUri('/data/x.mp4')).toBe('file:///data/x.mp4');
    expect(fileUri('content://media/1')).toBe('content://media/1');
    // A lone surrogate must not throw the caller (player render).
    expect(() => fileUri('/storage/\uD800.mp4')).not.toThrow();
    for (const src of [videoHighlights, playerVideos]) {
      expect(src).toContain('MediaLibrary.Asset.create(fileUri(');
      expect(src).toContain('Sharing.shareAsync(fileUri(video),');
      expect(src).not.toContain('`file://${');
    }
  });

  it('a piece vanishing under the cutter lands partial, never cached whole', () => {
    for (const src of [videoHighlights, playerVideos]) {
      expect(src).toContain('let someGone');
      expect(src).toContain('const afterSizes = await videoFileSizes(');
      expect(src).toContain('waitForReadableVideos(');
      // The recheck lands before the gallery save / finished note.
      expect(src.indexOf('afterSizes')).toBeLessThan(src.indexOf('MediaLibrary.Asset.create(fileUri('));
    }
    expect(matchVideo).toContain('const vanished = plan.some(');
    expect(matchVideo).toContain('if (unreadable.length || missingPiece || vanished || nowUnreadable) return { path: made, partial: true };');
  });

  it('a blank player name matches nobody', () => {
    const team = (prefix: string, first: string) => ({
      name: prefix, short: prefix,
      players: Array.from({ length: 6 }, (_, i) => ({ id: `${prefix}${String(i + 1)}`, name: i === 0 ? first : `${prefix}${String(i + 1)}` })),
    });
    // A1's stored name is blank: a blank query must not claim their six.
    const setup: MatchSetup = { id: 'm1', title: 'A vs B', teams: [team('A', ''), team('B', 'Babar')], overs: 5, battingFirst: 0, rules: DEFAULT_RULES };
    const events: MatchEvent[] = [
      { type: 'openers', striker: 'A1', nonStriker: 'A2', bowler: 'B1' },
      { type: 'ball', runs: 6, boundary: true },
    ];
    const matches = [{ setup, events, times: [0, 50_000] }];
    expect(playerClips(matches, '', 'bat')).toEqual([]);
    expect(playerClips(matches, '  🏏 ', 'bat')).toEqual([]);
    expect(playerClips(matches, 'A2', 'bat')).toEqual([]); // A1 faced it, not A2
  });
});
