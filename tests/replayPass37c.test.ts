/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Pass 37C (JS UI): sweep of 36C's NEW swap/absorb code.
 *
 * REOPEN inside the absorb window: OpenAbsorb (and ScoringPanel's local
 * sheet) kept absorb=true across a close+reopen inside 350 ms, so the
 * effect never re-ran and the first opening's timer expired during the
 * second opening — the reopened sheet ate no tap. Each opening now
 * bumps a count that restarts the timer. The absorb layer is also
 * hidden from accessibility (it announced as a stray button).
 *
 * REVERSE same-spot swaps 36C missed (it guarded start→stop only):
 * Skip replay flipped back to Replay with the ask stamp long expired
 * (Skip double tap restarted the replay), Poll band karo flipped back
 * to the start buttons (End double tap started a fresh poll; a second
 * End before the prop updated ended twice), and Record's Stop flipped
 * back to Record once the busy claim released. Each stop/end now
 * stamps the shared claim. A poll appearing/closing from the other
 * phone stamps the swap too.
 *
 * PRE-EFFECT mount hole: every 36C mount absorb initialised its stamp
 * ref to 0, which reads as "long ago" — a tap landing before the mount
 * effect flushed passed the guard. The refs now start at Infinity
 * (now - Infinity is inside every window) until the effect stamps.
 *
 * REMOTE scoring swap: send()'s bounce only stamped this phone's own
 * events; a remote scorer's ball ending the over (or their undo
 * restoring the pad) swapped picker↔pad under a tap aimed at the old
 * surface. Needs/result/innings changes re-stamp the clock.
 *
 * BroadcastControls' Graphic sounds toggle bypassed dispatch, so the
 * mount absorb never covered it — a mounting double tap flipped the
 * persisted setting with nothing sent and nothing reverted.
 *
 * Dispositioned, no change: web Go/Stop live (shared claim both
 * directions), Undo↔Redo (completion stamps both ways), Custom poll
 * toggle / Refresh ads under the mount tap (form opens / list
 * refreshes — the control working), replay ending naturally under a
 * Skip-aimed tap (timing coincidence, like auto-dismiss banners),
 * update-banner claim timers (release a second after settle, as 36C
 * left them; Settings rows keep the Row 1 s claim).
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');

describe('pass 37C JS UI', () => {
  it('reopening inside the absorb window restarts the timer', () => {
    const sheet = read('src/ui/Sheet.tsx');
    expect(sheet).toContain('if (open) setOpens((n) => n + 1);');
    expect(sheet).toContain('}, [absorb, opens]);');
    expect(sheet).toContain('importantForAccessibility="no-hide-descendants"');
    const panel = read('src/scoring/ScoringPanel.tsx');
    expect(panel).toContain('if (open) setOpens((n) => n + 1);');
    expect(panel).toContain('}, [absorb, opens]);');
  });

  it('reverse same-spot swaps stamp the shared claim', () => {
    const cam = read('src/camera/CameraStudio.tsx');
    expect(cam).toContain('lastLocalReplayAsk.current = Date.now();\n    stopReplay();');
    const poll = read('src/live/PollControls.tsx');
    expect(poll).toContain('endedAt.current = Date.now(); onEnd();');
    expect(poll).toContain('Date.now() - endedAt.current < 1000) return;');
    expect(poll).toContain("else if (poll?.status === 'closed') endedAt.current = Date.now();");
    const rec = read('src/scoring/RecordButton.tsx');
    expect(rec).toContain('if (!recording && Date.now() - stoppedAt.current < 1000) return;');
    expect(rec).toContain('stoppedAt.current = Date.now();');
  });

  it('mount stamps start at Infinity, not 0', () => {
    for (const f of [
      'src/scoring/ScoringPanel.tsx',
      'src/camera/CameraStudio.tsx',
      'src/camera/CameraStudio.web.tsx',
      'src/live/PollControls.tsx',
      'src/team/BroadcastControls.tsx',
    ]) {
      expect(read(f), f).toContain('useRef(Number.POSITIVE_INFINITY)');
    }
    // Both ScoringPanel stamps (Share button, ball clock, openers).
    expect(read('src/scoring/ScoringPanel.tsx').match(/POSITIVE_INFINITY/g)).toHaveLength(3);
  });

  it('a remote scoring swap re-stamps the bounce clock', () => {
    expect(read('src/scoring/ScoringPanel.tsx')).toContain(
      'useEffect(() => { lastBallAt.current = Date.now(); }, [inn.needs, state.result?.kind, state.innings.length]);',
    );
  });

  it('graphic sounds toggle is mount-absorbed like dispatch', () => {
    const bc = read('src/team/BroadcastControls.tsx');
    // 41C: absorbed() also covers tile-set shifts, not mount alone.
    expect(bc).toContain('if (absorbed()) return;\n          setGraphicSoundsOn(next);');
  });
});
