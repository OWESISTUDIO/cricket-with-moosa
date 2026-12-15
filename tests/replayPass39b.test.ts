/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Pass 39B (cut/player): fresh sweep of cut/player/break/gallery/
 * highlights past 38B's clean busy-lock/tick lane.
 *
 * NEW found:
 * 1. saveFullVideo (gallery) had no in-flight claim and no memory of
 *    what it had saved: leaving, reopening and leaving again while
 *    the first whole-match join still ran started a second join of
 *    the same pieces (two muxers, two identical gallery copies), and
 *    even a settled leave/reopen/leave duplicated the gallery copy.
 *    One save per match at a time now; a close landing mid-save is
 *    queued and re-reads the match (a tail recorded in between still
 *    reaches the gallery), and the piece-set stamp of the last
 *    LANDED save is skipped. A refused/failed save records no stamp,
 *    so the next close retries instead of skipping a save that
 *    never landed.
 * 2. Partial cuts presented as complete: a Full-highlights moment in
 *    no recording at all never enters the plan, so someGone stayed
 *    false; PlayerVideos' all-moments cut is chosen from usable
 *    clips only, so Not-recorded/File-missing clips were likewise
 *    silent. Both finished notes now say those moments are not in
 *    it (reel/single-clip make no every-moment claim).
 * 3. playableMatchVideo handed a partial join (missing/unreadable
 *    piece skipped) out with no signal, so Videos Download saved it
 *    to the gallery under a plain "Saved" and Share handed it over
 *    as the whole match. playableMatchVideoInfo now reports
 *    partial (single piece and cached joins are whole — only whole
 *    joins are cached) and Watch/Download/Share say so. The 22B
 *    shared-work identity pin moved to the Info call, which is
 *    where the claim now lives; playableMatchVideo wraps it to the
 *    path for existing callers.
 *
 * Swept clean: break cycle (key change while playing keeps the file
 * and re-cuts after playback, dead/fails reset on key change and
 * slate-off, watchdog/restart clear playing), VideoPlayer retry/
 * status sync, native Highlights subset fallback and output-piece
 * guards, highlights list/detail share claim.
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
const studio = read('src/camera/CameraStudio.tsx');
const videoHighlights = read('src/scoring/VideoHighlights.tsx');
const playerVideos = read('src/scoring/PlayerVideos.tsx');
const matchVideo = read('src/store/matchVideo.ts');
const videos = read('src/app/videos.tsx');

describe('pass 39B cut/player', () => {
  it('pass 38B invariants still hold', () => {
    expect(playerVideos).toContain('onBusyChange?.(true);');
    expect(playerVideos.split('onBusyChange?.(false);')).toHaveLength(2);
    expect(studio).toContain('if (!cyc.gone) setTimeout(() => setBreakRetryTick((t) => t + 1), 0);');
  });

  it('saveFullVideo is single-flight per match, queued, and stamp-deduped', () => {
    const save = studio.slice(studio.indexOf('const saveFullInFlight'));
    // Claim is synchronous (no await before the map set), a second
    // close queues instead of joining again, and the queue re-runs
    // only after the in-flight claim is released.
    const claim = save.slice(0, save.indexOf('async function saveFullVideoOnce'));
    expect(claim).toContain('saveFullPending.add(matchId);');
    expect(claim).toContain('saveFullInFlight.set(matchId, work);');
    expect(claim.indexOf('saveFullInFlight.delete(matchId);')).toBeLessThan(
      claim.indexOf('void saveFullVideo(matchId)'),
    );
    // Unchanged piece set skipped; stamp recorded only after the
    // gallery copy lands, never on refusal/failure.
    expect(save).toContain('if (saveFullSavedStamp.get(matchId) === stamp) return;');
    expect(save.indexOf('saveFullSavedStamp.set(matchId, stamp);')).toBeGreaterThan(
      save.indexOf('MediaLibrary.Asset.create'),
    );
    expect(save.split('saveFullSavedStamp.set')).toHaveLength(2);
  });

  it('unrecorded/excluded moments are named in the finished note', () => {
    expect(videoHighlights).toContain('const someUnrecorded = chosen.some((m) => !recorded(m, recordings));');
    expect(videoHighlights).toContain("someUnrecorded ? ' Some moments were not recorded on this phone, so they are not in it.'");
    expect(playerVideos).toContain("const someExcluded = key === 'all' && clips.length > chosen.length;");
    expect(playerVideos).toContain("someExcluded ? ' Some moments were not recorded on this phone, so they are not in it.'");
  });

  it('partial joins are signalled and named on Watch/Download/Share', () => {
    // Only the fresh-join skip reports partial in the shared work;
    // single piece and the cached join report whole there. (41B: the
    // per-caller open-tail wrapper adds the other two sites.)
    expect(matchVideo.split('partial: true')).toHaveLength(4);
    // 40B: the open tail is reported, not a flat whole-match false.
    // 41B: it is applied per caller over the shared single-flight
    // work (keying the flight by it ran two joins onto one cache
    // name), so the inner returns are flat and the wrapper adds it.
    expect(matchVideo).toContain('openTail && !info.partial ? { path: info.path, partial: true } : info');
    expect(matchVideo).toContain('if (unreadable.length || missingPiece || vanished || nowUnreadable) return { path: made, partial: true };');
    expect(videos.split('playableMatchVideoInfo(mm)')).toHaveLength(4);
    expect(videos.split('only part of the match')).toHaveLength(4);
  });
});
