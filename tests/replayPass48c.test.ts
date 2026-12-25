/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { claimBack, markBack } from '@/ui/backClaim';

/**
 * Pass 48C (JS UI): the plain-screen hardware-back residual 47C left
 * after scoping CameraStudio, assessed and scoped to the claim alone.
 *
 * PLAIN SCREENS POPPED UNCLAIMED: every in-screen Back takes the
 * app-wide 1 s claim, but Android hardware back on a plain screen was
 * Expo Router's container handler popping directly — a fast second
 * press popped the screen underneath too, and a press right after a
 * sheet close / programmatic pop (markBack) was not eaten.
 *
 * One root handler in the layout covers every plain screen instead of
 * the per-screen preventRemove sweep 42C flagged. Registration order
 * is the trap: the NavigationContainer registers its handler in an
 * ancestor effect (after every descendant effect) and RN calls
 * handlers last-registered first, so a plain mount effect in the
 * layout would sit under the container's and never fire. The handler
 * re-registers on each pathname, a tick later, landing on top of the
 * container's for the screen now showing. The camera route returns
 * false untouched, so 47C's focused handler keeps its
 * modal/Adjust/scoring/preparing precedence whichever registered
 * last; Modal sheets still own back through onRequestClose (the
 * native dialog takes the press before JS). Nothing behind the
 * screen returns false BEFORE claiming, so exit is never eaten by a
 * recent markBack.
 *
 * Dispositioned, no change (unchanged from native, not worsened):
 * plain-screen busy locks (saving/deleting/sharing refs the root
 * cannot see) and non-modal layers (wizard step, join scan view,
 * viewer preview, matches selection) — hardware back popped past
 * those before and still does; peeling/locking each is the
 * per-screen sweep, still flagged. A press inside the one-tick
 * re-registration window after a navigation still reaches the
 * container handler unclaimed. iOS/web register nothing.
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');

describe('pass 48C JS UI plain-screen hardware back', () => {
  it('one root claim handler, re-registered per pathname above the container', () => {
    const layout = read('src/app/_layout.tsx');
    // 51C superseded: no pathname in the handler; ownership alone falls through.
    expect(layout).toContain("import { Stack, router, type ErrorBoundaryProps } from 'expo-router';");
    expect(layout).toContain("import { Appearance, AppState, BackHandler, Platform, Pressable, View } from 'react-native';");
    expect(layout.match(/BackHandler\.addEventListener\('hardwareBackPress'/g)).toHaveLength(2); // 51C: immediate + tick re-register, same handler
    const effect = layout.slice(layout.indexOf('// Plain-screen hardware back'), layout.indexOf('}, [ready]);') + 12);
    expect(effect).toContain("if (Platform.OS !== 'android') return undefined;");
    // A tick later, so it lands after the container's ancestor effect.
    expect(effect).toContain('const t = setTimeout(() => {');
    expect(effect).toContain('}, 0);');
    expect(effect).toContain('clearTimeout(t);');
    expect(effect).toContain('sub.remove();');
    expect(effect).toContain('}, [ready]);'); // 51C: ready mounts the Stack/container
  });

  it('precedence: camera untouched, no-back exits, then the claimed pop', () => {
    const layout = read('src/app/_layout.tsx');
    const handler = layout.slice(
      layout.indexOf('const handler = () => {'),
      layout.indexOf('}, [ready]);'),
    );
    const order = [
      // 50C superseded: ownership note covers the inline remote camera too.
      "if (cameraBackOwned()) return false;", // 51C: pathname exemption dropped (camera not-found hole)
      'if (!router.canGoBack()) return false;',
      'if (!claimBack()) return true;',
      'router.back();\n      return true;',
    ];
    const at = order.map((s) => handler.indexOf(s));
    expect(at.every((i) => i >= 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    // Exactly two hardware-back sites in the app: this root handler
    // and CameraStudio's focused one (47C), nothing per-screen.
    const cam = read('src/camera/CameraStudio.tsx');
    expect(cam.match(/BackHandler\.addEventListener\('hardwareBackPress'/g)).toHaveLength(1);
    // designOpen joined 2026-12-20: the scoreboard-design sheet from
    // Live settings is one more modal Back must not pop under.
    expect(cam).toContain('if (graphicsOpen || settings || resumeAsk || stopAsk || whereOpen || designOpen) return true;');
  });

  it('the claim the plain-screen pop takes refuses a fast second press', () => {
    const t = 20_000_000;
    expect(claimBack(t)).toBe(true);
    expect(claimBack(t + 200)).toBe(false);
    expect(claimBack(t + 1000)).toBe(true);
    // A sheet close / programmatic pop stamps the same claim, so the
    // hardware press right after it is eaten on the screen underneath.
    markBack(t + 5000);
    expect(claimBack(t + 5200)).toBe(false);
    expect(claimBack(t + 6000)).toBe(true);
  });
});
