import { readdirSync, readFileSync, statSync } from 'node:fs';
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
    expect(panel).toContain("{ flex: 1, minHeight: 0, height: '100%', maxHeight: '100%', overflow: 'hidden', gap: space(2) }");
    // Full pane height, no auto top gap: the 0.7 settle squashed the
    // split rows until DOT/FOUR/SIX overlapped the numbers (FAISAL).
    expect(panel).toContain('{ flex: 1, minHeight: 0, gap: 8 }');
    expect(panel).not.toContain('marginTop: \'auto\'');
    expect(panel).toContain("{ flexDirection: 'row', gap: 8, flex: 1, minHeight: 0 }");
    expect(panel).toContain('flexShrink: fill ? 1 : 0');
    expect(panel).toContain('minHeight: fill ? 0 : undefined');
  });
});

// FAISAL, 2026-12-21: scoring phone after an over — THIS OVER clipped, pad
// keys stretched and the graphics desk overlapped them (v1.0.46 screenshot).
// The scroll page must never shrink below its content, the pad box must
// clip to its fixed height on owner + remote (web shares both), and the
// split message/saving lines must float instead of expanding the pad box.
describe('scoring layout never overlaps after an over', () => {
  it('scroll page grows but never shrinks below content', () => {
    const kit = read('src/ui/kit.tsx');
    expect(kit).toContain('page: { flexGrow: 1, flexShrink: 0,');
    expect(kit).not.toContain('page: { flex: 1,');
  });

  it('pad boxes are fixed-height and shrink-proof; clipped in pad phase, picker floats over the desk', () => {
    // 2026-12-21 picker-card-cut fix: clipping in EVERY phase sliced the
    // batting/bowler picker card at the box edge. Pad phase stays clipped
    // (keys can never spill — the overlap regression), picker/result phase
    // is visible so the card floats over the desk without moving it.
    for (const f of ['src/app/remote/[code].tsx', 'src/app/match/[id].tsx']) {
      expect(read(f), f).toContain("overflow: state.result || state.current.needs ? 'visible' : 'hidden'");
      expect(read(f), f).toContain('flexShrink: 0');
    }
    expect(read('src/app/remote/[code].tsx')).toContain('height: 224');
    expect(read('src/app/match/[id].tsx')).toContain('height: 260, marginTop: -6');
  });

  it('split message and saving lines float over the pad, not in flow', () => {
    const panel = read('src/scoring/ScoringPanel.tsx');
    expect(panel).toContain("bottom:52,zIndex:30");
    expect(panel).toContain("Saving entry…");
    expect(panel).not.toContain("numberOfLines={2} style={{color:c.danger,fontSize:12}}");
  });

  it('score card rows grow with large fonts instead of clipping THIS OVER', () => {
    const header = read('src/scoring/ScoreHeader.tsx');
    expect(header).toContain('minHeight: size * 2 + gap, flexShrink: 0');
    expect(header).not.toContain('height: dense ? 20 : 24');
  });
});

// FAISAL, 2026-12-21: "Pakka karo fix ko dobara nhn hona chahye."
// Every surface that renders the scoring pad — owner phone, joining
// scorer, web scoring (same remote file), camera split, camera sheet
// (native + web) — must carry the same protections, and a future
// surface must fail here until it does too. The scan below walks all
// of src/ so a new <ScoringPanel> anywhere is caught automatically.
describe('scoring overlap regression — every surface, pakka', () => {
  const walk = (dir: string): string[] =>
    readdirSync(new URL(`../${dir}`, import.meta.url)).flatMap((name: string) => {
      const rel = `${dir}/${name}`;
      return statSync(new URL(`../${rel}`, import.meta.url)).isDirectory()
        ? walk(rel)
        : rel.endsWith('.tsx')
          ? [rel]
          : [];
    });

  it('every ScoringPanel mount in src is phase-keyed (picker -> pad fresh mount)', () => {
    const mounts: string[] = [];
    for (const file of walk('src')) {
      const src = read(file);
      for (const m of src.matchAll(/<ScoringPanel\b[^>]*>/g)) {
        mounts.push(`${file}: ${m[0].slice(0, 60)}`);
        // Phase in the key: result / needs / pad — the remount that
        // stops the pad returning with the picker's tall layout.
        expect(m[0], file).toContain("state.result ? 'result' : state.current.needs ?? 'pad'");
        expect(m[0], file).toContain('key={');
      }
    }
    // Owner, remote (app+web), camera split, camera sheet native+web.
    expect(mounts.length).toBeGreaterThanOrEqual(5);
  });

  it('split and sheet containers clip instead of spilling over neighbours', () => {
    expect(read('src/camera/ScoringSplit.tsx')).toContain(
      "flex: 1, minHeight: 0, overflow: 'hidden', backgroundColor: '#F7F5EF'",
    );
    expect(read('src/camera/ScoringSplit.tsx')).toContain(
      "<View style={{ flex: 1, minHeight: 0, padding: 10, paddingTop: 6, paddingBottom: 6 }}>",
    );
    const studio = read('src/camera/CameraStudio.tsx');
    expect(studio).toContain("width: '46%', overflow: 'hidden'");
    expect(studio).toContain('<ScrollView style={{ flex: 1, minHeight: 0 }} contentContainerStyle={{ padding: 12, gap: 10 }}>');
    const web = read('src/camera/CameraStudio.web.tsx');
    expect(web).toContain("width: '44%', overflow: 'hidden'");
    expect(web).toContain('...panelStyle, overflow: \'hidden\'');
    expect(web).toContain('<ScrollView style={{ flex: 1, minHeight: 0 }} contentContainerStyle={{ padding: 14, gap: 10 }}>');
  });

  it('score card can never shrink and clip THIS OVER', () => {
    const header = read('src/scoring/ScoreHeader.tsx');
    expect(header).toContain("flexShrink: 0, backgroundColor: '#FFFFFF'");
    expect(header).toContain('minHeight: size * 2 + gap, flexShrink: 0');
  });

  it('panel root, keypad rows and keys stay bounded and shrinkable', () => {
    const panel = read('src/scoring/ScoringPanel.tsx');
    // Split root is capped to its box; overlay pickers scroll inside.
    expect(panel).toContain("{ flex: 1, minHeight: 0, height: '100%', maxHeight: '100%', overflow: 'hidden', gap: space(2) }");
    expect(panel).toContain("position: 'absolute', top: 0, left: 0, right: 0, bottom: 0");
    // Messages float; nothing in flow can inflate the pad box.
    expect(panel).toContain("bottom:52,zIndex:30");
    expect(panel).toContain("position:'absolute',top:space(2),alignSelf:'center',zIndex:30");
  });

  it('scroll page never compresses content on any Screen surface', () => {
    const kit = read('src/ui/kit.tsx');
    expect(kit).toContain('page: { flexGrow: 1, flexShrink: 0,');
    expect(kit).toContain("contentContainerStyle={{ flexGrow: 1 }}");
    expect(kit).not.toContain('page: { flex: 1,');
  });
});
