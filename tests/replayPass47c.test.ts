/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { claimBack, markBack } from '@/ui/backClaim';

/**
 * Pass 47C (JS UI/camera): the hardware-back residual 42C-46C kept
 * dispositioning, scoped to CameraStudio alone.
 *
 * HARDWARE BACK BYPASSED THE CAMERA'S OWN GUARDS: the in-screen Back
 * tool locks while a live is preparing and takes the app-wide 1 s
 * claim, but Android hardware back did neither — it popped the
 * camera mid-prepare (the broadcast finished creating into a screen
 * already gone), popped it whole instead of closing the Adjust
 * panel / scoring split sitting on top (both non-Modal overlays
 * whose close buttons stamp markBack for exactly that sequence),
 * and a fast second press popped the screen underneath too.
 *
 * The handler is registered through useFocusEffect, not on mount:
 * Pro/Edit/Videos pushed over the camera blur it and take the
 * handler off, so their hardware back pops them as before (the
 * trap 42C feared from a mount-lifetime BackHandler). The Modal
 * sheets/dialogs (graphics, settings, resume/stop/where asks, the
 * scoring wicket/extra sheets) already own Android back through
 * onRequestClose with their busy locks, so the handler only
 * consumes a press that somehow lands while one is up instead of
 * popping the camera under it. Precedence mirrors the visible
 * stack: dialog, Adjust, scoring, the preparing lock (now with a
 * message, not a silent swallow), then the claimed pop. A
 * deep-linked camera with nothing behind it returns false and
 * keeps the system default instead of trapping the operator.
 *
 * Dispositioned, no change: streaming/recording/ending-live stay
 * leavable by hardware back exactly as by the Back tool (the saved
 * session is the end-live guarantee, not this screen); the chat
 * panels and status row are persisted toggles with no close
 * button, not layers to peel; banners/chips likewise. The remote
 * go-live request sets only the preparing STATE (preparingRef stays
 * false), so it stays leavable like the Back tool. App-wide
 * hardware back on the plain screens remains the 42C residual —
 * this pass is CameraStudio only, and the second press on the
 * screen underneath a popped camera is still native there.
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');

describe('pass 47C JS UI/camera hardware back', () => {
  it('the handler lives only while the camera screen is focused', () => {
    const cam = read('src/camera/CameraStudio.tsx');
    expect(cam).toContain("import { router, useFocusEffect } from 'expo-router';");
    expect(cam).toContain('BackHandler, Linking, Modal');
    expect(cam.match(/BackHandler\.addEventListener\('hardwareBackPress'/g)).toHaveLength(1);
    const focus = cam.slice(cam.indexOf('useFocusEffect('), cam.indexOf('// Replay preparing watchdog'));
    expect(focus).toContain("BackHandler.addEventListener('hardwareBackPress'");
    // 50C superseded: cleanup also releases the ownership note.
    expect(focus).toContain('return () => {\n        offOwner();\n        sub.remove();\n      };');
    // designOpen joined 2026-12-20 (scoreboard-design sheet in Live settings).
    expect(focus).toContain('}, [adjustOpen, scoring, graphicsOpen, settings, resumeAsk, stopAsk, whereOpen, designOpen]),');
  });

  it('precedence: dialog, Adjust, scoring, preparing lock, claimed pop', () => {
    const cam = read('src/camera/CameraStudio.tsx');
    const handler = cam.slice(
      cam.indexOf("BackHandler.addEventListener('hardwareBackPress'"),
      cam.indexOf('offOwner();'), // 50C: cleanup start (was the sub.remove line)
    );
    const order = [
      'if (graphicsOpen || settings || resumeAsk || stopAsk || whereOpen || designOpen) return true;',
      'if (adjustOpen) { markBack(); setAdjustOpen(false); return true; }',
      'if (scoring) { markBack(); setScoring(false); return true; }',
      'if (preparingRef.current) {',
      "setMessage('Live is starting — please wait a moment.');",
      'if (!router.canGoBack()) return false;',
      'if (!claimBack()) return true;',
      'router.back();',
    ];
    const at = order.map((s) => handler.indexOf(s));
    expect(at.every((i) => i >= 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    // The preparing lock reads the synchronous ref, like the Back
    // tool — the remote request's state-only preparing stays leavable.
    expect(handler).not.toContain('if (preparing)');
  });

  it('the in-screen Back tool and the Modal onRequestClose locks are unchanged', () => {
    const cam = read('src/camera/CameraStudio.tsx');
    expect(cam).toContain('if (preparingRef.current || !claimBack()) return;\n        if (router.canGoBack()) router.back(); else router.replace(\'/\');');
    expect(cam).toContain('onRequestClose={() => { if (!liveSetupBusyRef.current) { markBack(); setWhereOpen(false); } }}');
    expect(cam).toContain('onRequestClose={() => { markBack(); setResumeAsk(false); }}');
    expect(cam).toContain('onRequestClose={() => { markBack(); setStopAsk(false); }}');
    expect(cam).toContain('onRequestClose={() => { markBack(); onClose(); }}');
  });

  it('the claim the hardware pop takes refuses a fast second back', () => {
    const t = 10_000_000;
    expect(claimBack(t)).toBe(true);
    expect(claimBack(t + 200)).toBe(false);
    expect(claimBack(t + 1000)).toBe(true);
    // A sheet/overlay close stamps the same claim (markBack), so the
    // hardware press right after closing Adjust/scoring is eaten.
    markBack(t + 5000);
    expect(claimBack(t + 5200)).toBe(false);
    expect(claimBack(t + 6000)).toBe(true);
  });
});
