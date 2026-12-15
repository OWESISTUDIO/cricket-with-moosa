/// <reference types="node" />
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { claimBack, markBack } from '../src/ui/backClaim';

/**
 * Pass 32C (JS UI): the residual from 31C. Plain no-async screens
 * (dashboard, design, directory, future, privacy, remote, stats,
 * teams, tournaments-index, highlights-index, player) had a bare
 * goBack, so a fast double tap popped them and then the screen
 * underneath — the second tap lands on the underneath screen's Back
 * in the same corner. Busy-locked screens only locked while their
 * async ran; idle they double-popped the same way, and the stack
 * header's own 1 s ref did not cover custom-Back-then-header.
 *
 * Fix: one module-level claim (src/ui/backClaim) shared by every
 * Back surface — custom rows, stack header, camera tools (native and
 * web), join, match header/Empty, wizard step-backs, scan-view close.
 * Busy locks run first so a refused tap does not consume the claim.
 * Programmatic pops (save/delete finished, authorize return) stamp
 * the claim with markBack instead of checking it.
 *
 * Sweep NEW: the wizards' Next shared the claim and Create/Save check
 * it — a double tap on the last Next fell through to Create Match /
 * Create Team in the same footer spot; step-back double taps skipped
 * a step or popped the wizard; join's scan-view Back double tap fell
 * through to the goBack underneath it.
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');

const PLAIN = [
  'src/app/dashboard.tsx',
  'src/app/design.tsx',
  'src/app/directory/[code].tsx',
  'src/app/directory/index.tsx',
  'src/app/future.tsx',
  'src/app/highlights/index.tsx',
  'src/app/player/[name].tsx',
  'src/app/privacy.tsx',
  'src/app/remote/[code].tsx',
  'src/app/stats.tsx',
  'src/app/teams.tsx',
  'src/app/tournaments/index.tsx',
];

const BUSY = [
  'src/app/edit/[id].tsx',
  'src/app/fixtures-poster/[id].tsx',
  'src/app/highlights/[id].tsx',
  'src/app/live/[code].tsx',
  'src/app/matches.tsx',
  'src/app/player-card/[name].tsx',
  'src/app/players/[id].tsx',
  'src/app/poster/[id].tsx',
  'src/app/pro.tsx',
  'src/app/scorecard/[id].tsx',
  'src/app/settings.tsx',
  'src/app/team-sheet/[id].tsx',
  'src/app/teams/[id].tsx',
  'src/app/toss/[id].tsx',
  'src/app/tournament-poster/[id].tsx',
  'src/app/tournaments/[id].tsx',
  'src/app/tournaments/new.tsx',
  'src/app/videos.tsx',
  'src/app/viewer/card.tsx',
  'src/app/voice.tsx',
];

function tsxFiles(dir: string): string[] {
  return readdirSync(join(__dirname, '..', dir), { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? tsxFiles(join(dir, e.name)) : e.name.endsWith('.tsx') ? [join(dir, e.name)] : [],
  );
}

describe('pass 32C JS UI', () => {
  it('the shared claim admits one Back per second, across screens', () => {
    expect(claimBack(10_000)).toBe(true); // top screen's Back
    expect(claimBack(10_200)).toBe(false); // second tap, screen underneath
    expect(claimBack(10_999)).toBe(false);
    expect(claimBack(11_000)).toBe(true); // a deliberate later Back
    markBack(20_000); // programmatic pop stamps without checking
    expect(claimBack(20_500)).toBe(false);
    expect(claimBack(21_000)).toBe(true);
  });

  it('plain no-async screens claim before popping', () => {
    for (const f of PLAIN) {
      const t = read(f);
      // Stale pin (teams.tsx later imported markBack too; 41C sweep).
      expect(t, f).toMatch(/import \{ claimBack(, markBack)? \} from '@\/ui\/backClaim';/);
      expect(t, f).toMatch(/const goBack = \(\) => \{ if \(!claimBack\(\)\) return; if \(router\.canGoBack\(\)\) router\.back\(\); else router\.replace\(/);
      expect(t, f).not.toContain('const goBack = () => (router.canGoBack()');
    }
  });

  it('busy-locked screens claim after the lock, so a refused tap keeps the claim', () => {
    for (const f of BUSY) {
      const t = read(f);
      for (const line of t.split('\n').filter((l) => l.includes('const goBack'))) {
        expect(line, f).toMatch(/if \([^)]*Ref\.current[^)]*\) return; if \(!claimBack\(\)\) return;/);
      }
    }
    // Settings has two goBacks (organizer + viewer), both claimed.
    expect(read('src/app/settings.tsx').match(/const goBack/g)).toHaveLength(2);
  });

  it('every router.back() in the app sits behind the shared claim', () => {
    for (const f of tsxFiles('src')) {
      const lines = read(f).split('\n');
      lines.forEach((line, i) => {
        if (!line.includes('router.back()') || line.trim().startsWith('//')) return;
        const near = lines.slice(Math.max(0, i - 2), i + 1).join('\n');
        expect(near, `${f}:${String(i + 1)}`).toMatch(/claimBack\(\)|markBack\(\)/);
      });
    }
  });

  it('header, join, match, camera and Empty exits share the same claim', () => {
    const layout = read('src/app/_layout.tsx');
    expect(layout).toContain('if (!claimBack()) return;');
    expect(layout).not.toContain('lastHeaderBackRef');
    expect(layout).toContain("onPress={() => { if (claimBack()) router.replace('/'); }}");

    const join = read('src/app/join.tsx');
    // 43C superseded: wentRef peeks before the Back claim is consumed.
    expect(join).toContain('const goBack = () => { if (wentRef.current) return; if (!claimBack()) return; if (claimNav()) { if (router.canGoBack()) router.back(); else router.replace(\'/\'); } };');
    // Scan-view Back: the second tap fell through to goBack underneath.
    expect(join).toContain('onBack={() => { if (claimBack()) setScan(false); }}');

    const match = read('src/app/match/[id].tsx');
    expect(match).toContain("onPress={() => { if (!claimBack()) return; if (router.canGoBack()) router.back(); else router.replace('/'); }}"); // 51C fallback
    // 43C superseded: peek before either claim is consumed.
    expect(match).toContain('if (!claimNav.peek()) return; if (!claimBack()) return; claimNav();');

    const cam = read('src/camera/CameraStudio.tsx');
    expect(cam).toContain('if (preparingRef.current || !claimBack()) return;');
    expect(cam).not.toContain('backAtRef');
    expect(read('src/camera/CameraStudio.web.tsx')).toContain("onPress={() => { if (!claimBack()) return; if (router.canGoBack()) router.back(); else router.replace('/'); }}"); // 51C fallback

    expect(read('src/app/teams/[id].tsx')).toContain("if (claimBack()) router.replace('/teams' as never)");
    expect(read('src/app/viewer/card.tsx')).toContain("if (claimBack()) router.replace('/viewer/team' as never)");
  });

  it('programmatic pops stamp the claim instead of checking it', () => {
    expect(read('src/app/authorize.tsx')).toContain('markBack();\n    if (router.canGoBack()) router.back();');
    expect(read('src/app/teams/new.tsx')).toContain("markBack();\n      if (router.canGoBack()) router.back(); else router.replace('/teams' as never);"); // 51C fallback
    expect(read('src/app/players/[id].tsx')).toContain("markBack();\n            if (router.canGoBack()) router.back(); else router.replace('/');"); // 51C fallback
    expect(read('src/app/teams/[id].tsx')).toContain("markBack(); router.replace('/teams' as never);");
  });

  it('wizard step-backs claim; Next cannot fall through to Create/Save', () => {
    const fresh = read('src/app/new.tsx');
    expect(fresh).toContain('if (creatingRef.current || !claimBack()) return; if (step > 0) setStep(step - 1); else if (hasDraft) leaveDraft(); else if (router.canGoBack()) router.back(); else router.replace(\'/\');');
    expect(fresh).toContain('onPress={() => { if (!creatingRef.current && claimBack()) setStep(step - 1); }}');
    expect(fresh).toContain('onPress={() => { if (!creatingRef.current && claimBack()) setStep(step + 1); }}');
    expect(fresh).toContain('if (!claimBack()) return;\n    setError(null);\n    setStep(1);');
    expect(fresh).toContain('const create = async () => {\n    if (creatingRef.current || !claimBack()) return;');

    const team = read('src/app/teams/new.tsx');
    expect(team).toContain('onPress={() => { if (savingRef.current || !claimBack()) return; if (step > 0) setStep(step - 1);'); // 51C: top Back peels
    expect(team).toContain('onPress={() => { if (!savingRef.current && claimBack()) setStep(step - 1); }}');
    expect(team).toContain('onPress={() => { if (!savingRef.current && claimBack()) setStep(2); }}');
    expect(team).toContain('onPress={() => { if (!savingRef.current && claimBack()) setStep(3); }}');
    expect(team).toContain('if (!claimBack()) return;\n    setNameError(null);\n    setStep(1);');
    expect(team).toContain('const save = async () => {\n    if (savingRef.current || !claimBack()) return;');
  });
});
