import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

// FAISAL, 2026-12-15: on the remote scorer, choosing the new bowler after
// every over brought the pad back with the picker's tall layout — keys
// stretched past the fixed pad box and the desk below overlapped them.
// Rejoining fixed it until the next over. The pad box + panel are keyed by
// phase so picker -> pad is that same fresh mount, and the fill pad can
// shrink inside its box instead of keeping a previous tall measure.
describe('scoring pad layout after picker', () => {
  it('remote pad box and panel remount by phase', () => {
    const remote = read('src/app/remote/[code].tsx');
    expect(remote).toContain("key={`padbox-${state.result ? 'result' : state.current.needs ?? 'pad'}`}");
    expect(remote).toContain("state.result ? 'result' : state.current.needs ?? 'pad'");
    expect(remote).toContain('height: 224');
  });

  it('owner pad box and panel remount by phase', () => {
    const owner = read('src/app/match/[id].tsx');
    expect(owner).toContain("key={`padbox-${state.result ? 'result' : state.current.needs ?? 'pad'}`}");
    expect(owner).toContain('height: 260');
  });

  it('fill keypad, rows and keys can shrink inside the pad box', () => {
    const panel = read('src/scoring/ScoringPanel.tsx');
    expect(panel).toContain('{ flex: 1, minHeight: 0, gap: space(2) }');
    // Full pane height, no auto top gap: the 0.7 settle squashed the
    // split rows until DOT/FOUR/SIX overlapped the numbers (FAISAL).
    expect(panel).toContain('{ flex: 1, minHeight: 0, gap: 8 }');
    expect(panel).not.toContain('marginTop: \'auto\'');
    expect(panel).toContain("{ flexDirection: 'row', gap: 8, flex: 1, minHeight: 0 }");
    expect(panel).toContain('flexShrink: fill ? 1 : 0');
    expect(panel).toContain('minHeight: fill ? 0 : undefined');
  });
});
