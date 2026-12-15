/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Pass 40C (JS UI): sweep of 39C's NEW stamps/absorb.
 *
 * LONG-PREPARE boundary: 39C stamped the Preparing→Skip flip only
 * once the 1 s ask stamp had fully expired, so a flip at 999 ms
 * left a 1 ms Skip window — a tap aimed at Preparing landed on
 * Skip uncovered. The flip now back-stamps (now − 600) whenever
 * under 400 ms of cover remains: every flip keeps 400 ms, a fast
 * prepare (< 600 ms) keeps exactly its old window, and the break
 * reel (39C's other stamp) rides the same flip. No new stamp site:
 * the back-stamp is the same assignment, so replayTriggers' count
 * of five `= Date.now()` sites still holds.
 *
 * GRIDKEY inputs: 39C hashed the rosters + last event, but the
 * candidate grid also derives from earlier balls — an edit turning
 * an earlier retired into bowled removes a candidate, an edited
 * previous over changes lastOverBowler, the askStrike choice
 * appearing shifts the grid — all same-length, last event
 * unchanged, needs unchanged. The derived inputs (batting side,
 * order, dismissal kinds, lastOverBowler, crease pair) and other
 * matches' results (form sub-lines) join the key. And PickOpeners
 * never read the parent's stamp at all (its own lastPickAt guards
 * its grid, send() is not called until Start): a remote roster
 * shift moved its rows unstamped. Its roster key stamps its clock.
 *
 * SHEET absorb level: 39C raised the scoring sheet's absorb to
 * modal level; the one remaining panel-level absorb was Adjust's,
 * inside the bottom panel alone — the opener's second tap landing
 * on the picture above the panel was a focus tap, not eaten. It
 * now sits at screen level in CameraStudio. Every other OpenAbsorb
 * already sits in a full-screen modal container beside its
 * backdrop, so absoluteFill covers both.
 *
 * Stale pins updated: replayPass39c (flip condition), replayPass36c
 * (Adjust absorb location).
 *
 * Dispositioned, no change: replay failed/ended/watchdog/restart
 * flips back to Replay (a failed flip must leave the retry tap the
 * banner asks for live; ended/watchdog/restart are timing
 * coincidence, as 39C left them); break-reel stamp itself (guarded
 * by replayStateRef, Preparing from idle only, its flip covered
 * above); sheet absorb reopen/mount-open (opens counter, 38C);
 * rename-only roster changes (ids and spots keep, 39C).
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');

describe('pass 40C JS UI', () => {
  it('the playing flip always keeps 400 ms of Skip cover', () => {
    const cam = read('src/camera/CameraStudio.tsx');
    expect(cam).toContain(
      "if (r.state === 'playing' && Date.now() - lastLocalReplayAsk.current > 600) lastLocalReplayAsk.current = Date.now() - 600;",
    );
    expect(cam).not.toContain('lastLocalReplayAsk.current >= 1000');
    // Still five stamp sites: the back-stamp reuses the flip's.
    expect(cam.split('lastLocalReplayAsk.current = Date.now()')).toHaveLength(6);
  });

  it('gridKey carries the derived candidate inputs, not just the last event', () => {
    const panel = read('src/scoring/ScoringPanel.tsx');
    const key = panel.slice(panel.indexOf('const gridKey'), panel.indexOf('useEffect(() => { lastBallAt.current = Date.now(); }, [gridKey]);'));
    expect(key).toContain('inn.batting');
    expect(key).toContain('inn.order.join');
    expect(key).toContain('b.out?.kind');
    expect(key).toContain('inn.lastOverBowler');
    expect(key).toContain('inn.striker');
    expect(key).toContain('inn.nonStriker');
    expect(key).toContain('otherStates.map');
    // 39C's roster + last-event parts stay.
    expect(key).toContain('JSON.stringify(match.events[match.events.length - 1])');
  });

  it('the openers grid stamps its own clock on a roster shift', () => {
    const panel = read('src/scoring/ScoringPanel.tsx');
    const openers = panel.slice(panel.indexOf('function PickOpeners'));
    // 41C superseded the exact key: names/team names joined it (a
    // rename wrapping the subtitle/chips shifts the grid, ids same).
    expect(openers).toContain('const rosterKey = ');
    expect(openers).toContain('batting.map((p) => `${p.id}:${p.name}`)');
    expect(openers).toContain('bowling.map((p) => `${p.id}:${p.name}`)');
    expect(openers).toContain('useEffect(() => { lastPickAt.current = Date.now(); }, [rosterKey]);');
    // The mount stamp stays alongside it.
    expect(openers).toContain('useEffect(() => { lastPickAt.current = Date.now(); }, []);');
  });

  it('the Adjust absorb is screen-level, not panel-level', () => {
    expect(read('src/camera/AdjustPanel.tsx')).not.toContain('OpenAbsorb');
    const cam = read('src/camera/CameraStudio.tsx');
    const panel = cam.indexOf('<AdjustPanel');
    expect(cam.indexOf('<OpenAbsorb open={adjustOpen} />')).toBeGreaterThan(panel);
  });
});
