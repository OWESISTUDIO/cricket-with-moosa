/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Pass 38C (JS UI): sweep of 37C's NEW swap/absorb/mount code.
 *
 * GO LIVE WAS DEAD (37C regression): both camera studios initialised
 * the live-tap claim to Infinity, but the mount stamp was guarded by
 * `if (!current)` — Infinity is truthy, so it never stamped, and
 * now - Infinity stayed inside the 1 s claim forever. Every Go-live
 * tap was refused, native and web. The stamp now checks finiteness.
 *
 * REMOTE replay swaps: 37C stamped a local Skip, but a remote ask
 * (queue) swapped Replay→Skip unstamped — a local tap aimed at Replay
 * skipped it at once — and a remote Hide / the graphics sheet's Hide
 * tile flipped Skip→Replay unstamped, restarting it. askReplay stamps
 * queued asks too (guard stays local-only) and stopReplay stamps
 * every stop.
 *
 * POLL start stamp landed only on ack: the open poll and its End
 * button (in the start button's spot) can arrive via the prop while
 * onStart still awaits, with startedAt still the old poll's — the
 * start double tap ended the poll it just started. Stamp at
 * initiation; a failed start leaves no End button to block.
 *
 * RECORD stop failure: stoppedAt stamped only on a clean stop, so a
 * failed stop flipped Stop→Record unstamped and the stop double tap
 * restarted recording. The catch stamps the reverse swap too.
 *
 * REMOTE candidate shift: 37C's swap stamp keyed on needs/result/
 * innings, but needs can stay 'batter' across a remote event (another
 * wicket while the picker is open) — the candidate grid shifts under
 * a tap aimed at the old name. Event-count changes re-stamp too.
 *
 * ScoringPanel's local sheet missed OpenAbsorb's mount-open absorb
 * (absorb initialised false) and its accessibility hiding (it still
 * announced "Sheet opening"). Parity now.
 *
 * Dispositioned, no change: OpenAbsorb close+reopen inside one render
 * batch (sheet never visually closed, no new surface), poll→null
 * (closed polls stay closed; a new match remounts the section),
 * graphic-sounds Toggle (controlled value, guard leaves it unflipped),
 * BroadcastControls' other controls (all dispatch with revert, or
 * already mount-guarded), replay ask refused on Camera 2 (no swap,
 * only a message), update-banner/Settings claims (as 36C/37C left).
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');

describe('pass 38C JS UI', () => {
  it('go-live mount stamp fires past the Infinity init', () => {
    const cam = read('src/camera/CameraStudio.tsx');
    expect(cam).toContain('if (!Number.isFinite(lastGoLiveTap.current)) lastGoLiveTap.current = Date.now() - 600;');
    expect(cam).not.toContain('if (!lastGoLiveTap.current)');
    const web = read('src/camera/CameraStudio.web.tsx');
    expect(web).toContain('if (!Number.isFinite(lastLiveTap.current)) lastLiveTap.current = Date.now() - 600;');
    expect(web).not.toContain('if (!lastLiveTap.current)');
  });

  it('remote replay ask and hide stamp the shared claim', () => {
    const cam = read('src/camera/CameraStudio.tsx');
    // Queued ask stamps; only the guard stays local-only.
    expect(cam).toContain('if (!queue && Date.now() - lastLocalReplayAsk.current < 1000) return;');
    expect(cam).not.toContain('if (!queue) lastLocalReplayAsk.current = Date.now();');
    // Every stop stamps, before the prompt clear / stop order.
    const stop = cam.slice(cam.indexOf('const stopReplay = () => {'));
    expect(stop.indexOf('lastLocalReplayAsk.current = Date.now();')).toBeLessThan(stop.indexOf('clearSuggest();'));
  });

  it('poll start stamps the swap at initiation, before the await', () => {
    const poll = read('src/live/PollControls.tsx');
    const start = poll.slice(poll.indexOf('const start = async'));
    expect(start.indexOf('startedAt.current = Date.now();')).toBeLessThan(start.indexOf('await onStart'));
    expect(start.indexOf('startedAt.current = Date.now();')).toBeLessThan(start.indexOf('busyRef.current = true;'));
  });

  it('a failed record stop stamps the reverse swap', () => {
    const rec = read('src/scoring/RecordButton.tsx');
    expect(rec).toContain('if (wasRecording) stoppedAt.current = Date.now();\n      setRecording(false);');
  });

  it('a remote event shifting the picker grid re-stamps the bounce clock', () => {
    expect(read('src/scoring/ScoringPanel.tsx')).toContain(
      'useEffect(() => { lastBallAt.current = Date.now(); }, [match.events.length]);',
    );
  });

  it('the local scoring sheet absorbs on mount-open and hides from a11y', () => {
    const panel = read('src/scoring/ScoringPanel.tsx');
    expect(panel).toContain('const [absorb, setAbsorb] = useState(open);');
    expect(panel).toContain('const [opens, setOpens] = useState(open ? 1 : 0);');
    expect(panel).not.toContain('accessibilityLabel="Sheet opening"');
    expect(panel).toContain('importantForAccessibility="no-hide-descendants"');
  });
});
