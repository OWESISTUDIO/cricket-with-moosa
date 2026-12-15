/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { highlightsFailureText } from '../src/camera/failureText';
import { moments, playerClips } from '../src/engine/clips';
import { AttemptTimeoutError, cutErrorRetryable, cutTimeoutMs } from '../src/engine/replayReliability';
import { isJoinedVideoFor, joinedVideoName, joinedVideoStamp } from '../src/engine/storage';
import { DEFAULT_RULES, type MatchEvent, type MatchSetup } from '../src/engine/types';

/**
 * Pass 48B (cut/player): fresh shapes, not 47B's (sizes/non-finite,
 * recover/videosBlocked/matchDay/rank/withRetries/storageGuard/
 * formatBytes, invalid percent schemes, sweep stamp/keep).
 * NOT clean.
 *
 * 1. A boundary off the bat on a no-ball is the batter's four/six
 *    (replay counts it), but its ball mark kind is 'extra' ('Nb+6'),
 *    and moments() read the kind off the mark alone: that moment
 *    never reached the highlights video, the reel, the player's
 *    clips or the viewer's highlight links. Boundary byes/leg-byes
 *    and no-ball byes are not the batter's boundary and stay out;
 *    a wicket ball stays a wicket.
 * 2. Permanent cut failures retried like transient ones: a full
 *    disk (each retry wrote another partial copy onto it, and the
 *    failure line said only "try again") and an output naming a
 *    recording piece (refused identically every attempt). The
 *    failure text now names free space, and "nothing in those
 *    moments" says the moments are not in the recording instead of
 *    inviting the same retry. "Nothing in those moments" itself
 *    stays retryable: a piece stamped closed while its muxer is
 *    still flushing can gain the samples between attempts.
 * 3. The cut timeout was a fixed cap whatever the plan held: a
 *    whole-match join is hours of copying, so on a weak phone every
 *    attempt timed out mid-copy while its native muxer (a timeout
 *    does not cancel it) kept writing, and the retries piled
 *    concurrent muxers onto the same storage until Watch/Download
 *    failed over a merely slow join. The allowance now grows with
 *    the footage (a quarter of its length, capped), over the
 *    caller's floor.
 * 4. The joined cache name could pass the 255-byte file-name limit:
 *    a stored id runs to 128 chars and percent-encoding expands it
 *    (~6 chars per Urdu-script letter), so every join of such a
 *    match failed to create its cache file. Past the cap the
 *    prefix carries a hash of the whole id (the same prefix for
 *    making and sweep-matching); a stamp past its cap rides as its
 *    hash. Ordinary names are unchanged.
 *
 * Swept clean this pass: player modal retry/status/mounted guards,
 * gone-set and partial-note shapes on both highlights screens,
 * native cutter track/format/resume discipline, waitForReadable
 * waiting set, moveVideoFile same-file guard.
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
const liveStudio = read('modules/live-studio/index.ts');

const team = (p: string) => ({
  name: p,
  short: p,
  players: Array.from({ length: 6 }, (_, i) => ({ id: `${p}${String(i + 1)}`, name: `${p}${String(i + 1)}` })),
});
const setup: MatchSetup = { id: 'c', title: 'A vs B', teams: [team('A'), team('B')], overs: 5, battingFirst: 0, rules: DEFAULT_RULES };
const T0 = 1_000_000;

describe('pass 48B cut/player', () => {
  it('a no-ball boundary off the bat is a moment; boundary byes are not', () => {
    const events: MatchEvent[] = [
      { type: 'openers', striker: 'A1', nonStriker: 'A2', bowler: 'B1' },
      { type: 'ball', runs: 6, boundary: true, extra: 'noball' },
      { type: 'ball', runs: 4, boundary: true, extra: 'noball', noBallRunsFrom: 'bat' },
      { type: 'ball', runs: 4, boundary: true, extra: 'bye' },
      { type: 'ball', runs: 4, boundary: true, extra: 'legbye' },
      { type: 'ball', runs: 4, boundary: true, extra: 'noball', noBallRunsFrom: 'bye' },
      { type: 'ball', runs: 4, boundary: true },
      { type: 'ball', runs: 0, wicket: { kind: 'bowled', out: 'A1' } },
    ];
    const times = events.map((_, i) => T0 + i * 20_000);
    const ms = moments(setup, events, times);
    expect(ms.map((m) => [m.kind, m.index, m.batter, m.team])).toEqual([
      ['six', 1, 'A1', 0],
      ['four', 2, 'A1', 0],
      ['four', 6, 'A1', 0],
      ['wicket', 7, 'A1', 0],
    ]);
    // The kinds filter still applies to the derived kind.
    expect(moments(setup, events, times, ['six']).map((m) => m.index)).toEqual([1]);
    // And the batter's own clips carry the no-ball boundary.
    const clips = playerClips([{ setup, events, times }], 'A1', 'bat');
    expect(clips.map((x) => x.moment.kind)).toEqual(['six', 'four', 'four', 'wicket']);
  });

  it('permanent cut failures do not retry; finishing-piece failures still do', () => {
    expect(cutErrorRetryable(new Error('No space left on device'))).toBe(false);
    expect(cutErrorRetryable(new Error('ENOSPC: no space left on device, write'))).toBe(false);
    expect(cutErrorRetryable(new Error('output is a recording piece'))).toBe(false);
    expect(cutErrorRetryable(new Error('recording not found'))).toBe(false);
    expect(cutErrorRetryable(new Error('nothing in those moments'))).toBe(true);
    expect(cutErrorRetryable(new Error('joined video could not be read'))).toBe(true);
    expect(cutErrorRetryable(new Error('Failed to instantiate extractor.'))).toBe(true);
    expect(cutErrorRetryable(new AttemptTimeoutError(1000))).toBe(true);
  });

  it('the failure line names the fix, not just "try again"', () => {
    expect(highlightsFailureText('No space left on device')).toMatch(/free space/);
    expect(highlightsFailureText('nothing in those moments')).toMatch(/not in the recording/);
    expect(highlightsFailureText('no video in recording')).toBe('The recording has no video in it.');
    expect(highlightsFailureText('Something odd 0x2f')).toBe('Could not make the video. Please try again.');
  });

  it('the cut timeout grows with the footage over the caller floor', () => {
    const clip = [{ path: '/a.mp4', segments: [[0, 13_000]] as [number, number][] }];
    expect(cutTimeoutMs(clip, 300_000)).toBe(300_000);
    expect(cutTimeoutMs(clip, 90_000)).toBe(90_000);
    // A two-hour whole-match join: half an hour, not five minutes.
    const twoHours = [{ path: '/a.mp4', segments: [[0, 2 * 60 * 60_000]] as [number, number][] }];
    expect(cutTimeoutMs(twoHours, 300_000)).toBe(30 * 60_000);
    // Capped, so a hung cut still frees the busy flag.
    const day = [{ path: '/a.mp4', segments: [[0, 24 * 60 * 60_000]] as [number, number][] }];
    expect(cutTimeoutMs(day, 300_000)).toBe(45 * 60_000);
    // Corrupt segments buy no extra wait; a no-timeout floor is kept.
    const corrupt = [{ path: '/a.mp4', segments: [[Number.NaN, 10], [50, 10], [-5, -1]] as [number, number][] }];
    expect(cutTimeoutMs(corrupt, 300_000)).toBe(300_000);
    expect(cutTimeoutMs(twoHours, Number.POSITIVE_INFINITY)).toBe(Number.POSITIVE_INFINITY);
    expect(cutTimeoutMs(twoHours, 0)).toBe(0);
    // The reliable cutter actually uses the scaled allowance.
    expect(liveStudio).toContain('timeoutMs: cutTimeoutMs(parts, timeoutMs)');
  });

  it('a joined name always fits a file name, and still matches its match', () => {
    expect(joinedVideoName('m1', '2-9000-abc')).toBe('cwm-full-m1-2-9000-abc.mp4');
    const longId = 'م'.repeat(128);
    const name = joinedVideoName(longId, '2-9000-abc');
    expect(name.length).toBeLessThanOrEqual(215);
    expect(isJoinedVideoFor(name, longId)).toBe(true);
    expect(joinedVideoStamp(name, longId)).toEqual([2, 9000]);
    // A different long id sharing the encoded head is another match.
    const other = `${'م'.repeat(127)}ن`;
    expect(joinedVideoName(other, '2-9000-abc')).not.toBe(name);
    expect(isJoinedVideoFor(name, other)).toBe(false);
    // A stamp past its cap rides as its hash; the name still fits
    // (with the working '-part<attempt>-<when>' suffix on top) and
    // still belongs to its match for delete-all.
    const longStamp = joinedVideoName(longId, 'x'.repeat(500));
    expect(longStamp.length + 24).toBeLessThanOrEqual(255);
    expect(isJoinedVideoFor(longStamp, longId)).toBe(true);
  });
});
