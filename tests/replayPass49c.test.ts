/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { claimBack, pushBackLayer, runBackLayer } from '@/ui/backClaim';

/**
 * Pass 49C (JS UI): the busy/non-modal residual 48C dispositioned,
 * assessed fresh and scoped to parity with the in-screen Back.
 *
 * Hardware back popped straight past every plain screen's busy lock
 * (saving/deleting/sharing — the finishing async then landed on a
 * screen already left, or its router.back() popped the screen
 * underneath) and past every non-modal layer (wizard step, join scan
 * view, viewer preview, matches selection, team move panel), while
 * the in-screen Back refused / peeled. The focused screen now
 * registers a back layer (useBackLayer, focus-gated so a covered
 * screen's stale lock never eats the top screen's press) and the
 * root handler asks it: camera untouched first (47C precedence),
 * then the layer, then canGoBack, then the claim (48C order kept —
 * the layer sits before canGoBack only because a tab root like the
 * viewer preview has nothing behind it yet still has a layer to
 * peel; exit is still never eaten by a recent markBack). A busy
 * layer eats without consuming the claim, so Back works the moment
 * the lock clears; a peeling layer uses the same claim/mark its
 * in-screen close uses, and eats even when that claim refuses, so
 * the press never pops past the layer it meant to close.
 *
 * Dispositioned, no change: tabs (live/match/scorecard/stats/
 * tournament) and form selections (tournament team picks, player
 * inline edit/draft) are not layers — hardware back popping past
 * them is the platform shape; the LaunchIntro splash (tap skips,
 * ~4 s) still exits on back; Modal sheets still own back through
 * onRequestClose; pro's shareBusy and viewer/team's alerts/name
 * busy stay un-locked exactly as their in-screen Back leaves them;
 * a layerless root screen still exits; the one-tick re-registration
 * window after a navigation is unchanged from 48C.
 *
 * Also this pass: replayPass20's stale PollControls/LiveSetup pins
 * refreshed pin-only (48A flag) — later passes strengthened those
 * guards with cooldowns; the invariants never moved.
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');

describe('pass 49C JS UI busy/non-modal hardware back', () => {
  it('root order: camera untouched, layer, canGoBack, claim, pop', () => {
    const layout = read('src/app/_layout.tsx');
    const handler = layout.slice(
      layout.indexOf('const handler = () => {'),
      layout.indexOf('}, [ready]);'),
    );
    const order = [
      // 50C superseded: ownership note covers the inline remote camera too.
      "if (cameraBackOwned()) return false;", // 51C: pathname exemption dropped (camera not-found hole)
      'if (runBackLayer()) return true;',
      'if (!router.canGoBack()) return false;',
      'if (!claimBack()) return true;',
      'router.back();\n      return true;',
    ];
    const at = order.map((s) => handler.indexOf(s));
    expect(at.every((i) => i >= 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    // Camera untouched: its focused handler stays the only one there,
    // and no layer is registered from the camera lane.
    const cam = read('src/camera/CameraStudio.tsx');
    expect(cam.match(/BackHandler\.addEventListener\('hardwareBackPress'/g)).toHaveLength(1);
    expect(cam).not.toContain('useBackLayer');
  });

  it('layers ask newest-first, fall through on false, unregister cleanly', () => {
    const asked: string[] = [];
    const offOuter = pushBackLayer(() => { asked.push('outer'); return false; });
    const offInner = pushBackLayer(() => { asked.push('inner'); return true; });
    expect(runBackLayer()).toBe(true);
    expect(asked).toEqual(['inner']); // inner consumed; outer never asked
    offInner();
    expect(runBackLayer()).toBe(false); // outer declines: root pops
    expect(asked).toEqual(['inner', 'outer']);
    offOuter();
    expect(runBackLayer()).toBe(false);
    // Double-unregister is a no-op, not a splice of a neighbour.
    const offA = pushBackLayer(() => true);
    const offB = pushBackLayer(() => false);
    offA();
    offA();
    expect(runBackLayer()).toBe(false); // only B remains, declining
    offB();
  });

  it('a busy layer eats without consuming the claim', () => {
    const t = 40_000_000;
    expect(claimBack(t)).toBe(true); // some earlier Back
    const off = pushBackLayer(() => true); // busy lock eating
    expect(runBackLayer()).toBe(true);
    off();
    // The eaten press stamped nothing: once the lock clears (and the
    // earlier claim ages out) Back claims at once.
    expect(claimBack(t + 1000)).toBe(true);
  });

  it('registration is focus-gated, handler read through a ref', () => {
    const hook = read('src/ui/useBackLayer.ts');
    expect(hook).toContain("import { useFocusEffect } from 'expo-router';");
    expect(hook).toContain('useFocusEffect(useCallback(() => pushBackLayer(() => ref.current()), []));');
    expect(hook).toContain('ref.current = layer;');
  });

  it('every busy-locked plain screen registers its lock; layers peel', () => {
    const busyScreens: [string, string][] = [
      ['src/app/edit/[id].tsx', 'useBackLayer(() => savingOversRef.current)'],
      ['src/app/fixtures-poster/[id].tsx', 'useBackLayer(() => busyRef.current)'],
      ['src/app/highlights/[id].tsx', 'useBackLayer(() => shareBusyRef.current)'],
      ['src/app/live/[code].tsx', 'useBackLayer(() => shareBusyRef.current)'],
      ['src/app/match/[id].tsx', 'useBackLayer(() => !claimNav.peek())'],
      ['src/app/player-card/[name].tsx', 'useBackLayer(() => busyRef.current)'],
      ['src/app/players/[id].tsx', 'useBackLayer(() => savingRef.current)'],
      ['src/app/poster/[id].tsx', 'useBackLayer(() => busyRef.current)'],
      ['src/app/pro.tsx', 'useBackLayer(() => busyRef.current)'],
      ['src/app/scorecard/[id].tsx', 'useBackLayer(() => shareBusyRef.current)'],
      ['src/app/team-sheet/[id].tsx', 'useBackLayer(() => busyRef.current)'],
      ['src/app/teams/[id].tsx', 'useBackLayer(() => deletingRef.current)'],
      ['src/app/toss/[id].tsx', 'useBackLayer(() => proceedingRef.current || flyingRef.current)'],
      ['src/app/tournament-poster/[id].tsx', 'useBackLayer(() => busyRef.current)'],
      ['src/app/tournaments/[id].tsx', 'useBackLayer(() => busyRef.current)'],
      ['src/app/tournaments/new.tsx', 'useBackLayer(() => busyRef.current)'],
      ['src/app/videos.tsx', 'useBackLayer(() => !!busyRef.current)'],
      ['src/app/viewer/card.tsx', 'useBackLayer(() => busyRef.current)'],
      ['src/app/voice.tsx', 'useBackLayer(() => backupBusyRef.current)'],
    ];
    for (const [file, pin] of busyScreens) expect(read(file), file).toContain(pin);
    // Settings has two faces, each with its own lock.
    const settings = read('src/app/settings.tsx');
    expect(settings).toContain('useBackLayer(() => backupBusyRef.current || updateBusyRef.current)');
    expect(settings).toContain('useBackLayer(() => updateBusyRef.current)');

    // Non-modal layers peel with their in-screen close's claim/mark.
    const matches = read('src/app/matches.tsx');
    expect(matches).toContain('if (deletingRef.current) return true;');
    expect(matches).toContain('markBack();\n    setPicked(null);');
    const joinScreen = read('src/app/join.tsx');
    expect(joinScreen).toContain('if (wentRef.current) return true;');
    expect(joinScreen).toContain('if (claimBack()) setScan(false);');
    const viewerTeam = read('src/app/viewer/team.tsx');
    expect(viewerTeam).toContain('markBack();\n    setPreviewCode(null);');
    const newMatch = read('src/app/new.tsx');
    expect(newMatch).toContain('if (creatingRef.current || startingRef.current) return true;');
    expect(newMatch).toContain('if (done || step === 0) return false;');
    expect(newMatch).toContain('if (claimBack()) setStep(step - 1);');
    // Team wizard: step-back layer plus the innermost move panel.
    const teamNew = read('src/app/teams/new.tsx');
    expect(teamNew.match(/useBackLayer\(/g)).toHaveLength(2);
    expect(teamNew).toContain('if (savingRef.current) return true;');
    expect(teamNew).toContain('markBack();\n    setMoving(null);');
  });
});
