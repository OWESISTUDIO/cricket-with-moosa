/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Pass 39C (JS UI): sweep of 38C's NEW stamps/infinity.
 *
 * SHEET parity was still incomplete: 38C gave ScoringPanel's local
 * sheet OpenAbsorb's mount-open absorb and a11y hiding, but its absorb
 * layer sat inside the sheet alone — the opener's second tap landing
 * above the sheet (the Wide key in the split pane) hit the backdrop
 * and closed the sheet it had just opened. The layer now covers the
 * whole modal, backdrop included, like OpenAbsorb.
 *
 * REPLAY→Skip swaps 38C's remote-ask stamp did not reach: the break
 * reel starts itself (no askReplay, no stamp), flipping Replay to
 * Skip under a local tap aimed at Replay; and a long prepare outlives
 * the 1 s ask stamp, so the native Preparing→playing flip landed
 * unstamped and a tap aimed at Preparing skipped the replay as it
 * started. The reel timer stamps like a remote ask; the playing flip
 * stamps only when the ask stamp no longer covers it, so a fast
 * prepare keeps exactly its old Skip window.
 *
 * CANDIDATE grid: 38C stamped event-count changes, but same-length
 * shifts slipped past — an edit-ball turning the last ball
 * retired→bowled removes the retired candidate with needs and length
 * unchanged, and a roster add/reorder arriving remotely shifts every
 * row. The grid's inputs (both rosters in order, the last event's
 * record) re-stamp the bounce clock too. A rename keeps ids and
 * spots, so it needs no stamp.
 *
 * Stale pin updated: replayPass35c still expected the absorb layer's
 * old "Sheet opening" label, removed in 38C.
 *
 * Dispositioned, no change: every other Infinity mount stamp
 * (PollControls/BroadcastControls/ShareScoreButton/PickOpeners/
 * lastBallAt) stamps unconditionally in its effect and its guards
 * block pre-effect — no truthy-guard trap like go-live's; web
 * Go/Stop/relay-save all claim the shared live stamp, native
 * resume/new modal starts are preparingRef-guarded; poll start
 * failure/validation leaves no End button and retry is the same
 * button's intent, End stamps at press; record failed/refused start
 * never flips the button, so the second tap is a retry of the same
 * intent, and the failed-stop stamp already covers the reverse swap;
 * suggest-prompt appearance and natural replay end/failed flips
 * (timing coincidence, as 37C left them); announcement-stack shift
 * on dismiss (forward fallthrough, as 35C left it).
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');

describe('pass 39C JS UI', () => {
  it('the scoring sheet absorb covers the backdrop, not just the sheet', () => {
    const panel = read('src/scoring/ScoringPanel.tsx');
    const sheet = panel.slice(panel.indexOf('function BottomSheet'), panel.indexOf('function ExtraSheet'));
    // The absorb layer is a modal-level sibling after the sheet view,
    // so it overlays the backdrop Pressable as well.
    expect(sheet.indexOf('{absorb ? <Pressable')).toBeGreaterThan(sheet.indexOf('</ScrollView>'));
    expect(sheet).toContain('39C: the absorb covers the backdrop too');
    expect(panel).not.toContain('accessibilityLabel="Sheet opening"');
  });

  it('the break reel stamps the Replay→Skip swap when it starts itself', () => {
    const cam = read('src/camera/CameraStudio.tsx');
    const reel = cam.slice(cam.indexOf('cyc.playing = true;'));
    expect(reel.indexOf('lastLocalReplayAsk.current = Date.now();')).toBeLessThan(
      reel.indexOf("setReplayState((prev) => prev ?? 'preparing');"),
    );
  });

  it('a long prepare stamps the Preparing→Skip flip, a fast one is unchanged', () => {
    const cam = read('src/camera/CameraStudio.tsx');
    // 40C disposition: stale pin — the >= 1000 condition left a
    // near-boundary flip a 1 ms window; it back-stamps past 600 ms now.
    expect(cam).toContain(
      "if (r.state === 'playing' && Date.now() - lastLocalReplayAsk.current > 600) lastLocalReplayAsk.current = Date.now() - 600;",
    );
    // The flip stamp lands before the state that swaps the tool.
    const flip = cam.slice(cam.indexOf("if (r.state === 'playing' && Date.now()"));
    expect(flip.indexOf('lastLocalReplayAsk.current = Date.now() - 600;')).toBeLessThan(
      flip.indexOf("setReplayState(r.state === 'ended' ? null : r.state);"),
    );
  });

  it('same-length candidate-grid shifts re-stamp the bounce clock', () => {
    const panel = read('src/scoring/ScoringPanel.tsx');
    // 41C: team name/short joined the roster part of the key (the
    // head-to-head bar above the pad wraps on them).
    expect(panel).toContain('match.setup.teams.map((t) => `${t.name}/${t.short}:${t.players.map((p) => p.id).join(\',\')}`)');
    expect(panel).toContain('JSON.stringify(match.events[match.events.length - 1])');
    expect(panel).toContain('useEffect(() => { lastBallAt.current = Date.now(); }, [gridKey]);');
    // 38C's count stamp stays alongside it.
    expect(panel).toContain('useEffect(() => { lastBallAt.current = Date.now(); }, [match.events.length]);');
  });

  it('the other Infinity mount stamps stamp unconditionally', () => {
    expect(read('src/live/PollControls.tsx')).toContain('useEffect(() => { mountedAt.current = Date.now(); }, []);');
    expect(read('src/team/BroadcastControls.tsx')).toContain('useEffect(() => { mountedAt.current = Date.now(); }, []);');
    const panel = read('src/scoring/ScoringPanel.tsx');
    expect(panel).toContain('useEffect(() => { mountedAt.current = Date.now(); }, []);');
    expect(panel).toContain('useEffect(() => { lastPickAt.current = Date.now(); }, []);');
    expect(panel).toContain('useEffect(() => { lastBallAt.current = Date.now(); }, []);');
  });
});
