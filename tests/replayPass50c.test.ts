/// <reference types="node" />
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { cameraBackOwned, pushCameraBackOwner } from '@/ui/backClaim';

/**
 * Pass 50C (JS UI): neighbours of 49C's back-layer registry — the
 * surfaces its pathname/focus assumptions did not reach. NOT clean.
 *
 * REMOTE CAMERA BYPASSED BY THE ROOT HANDLER: 47C/48C exempted the
 * camera by pathname (/camera/), but a joining phone mounts the
 * same CameraStudio inline on /remote/[code]. Opening it there was
 * safe only by registration order (the studio mounts after the
 * root's tick). Push Pro/Edit/Videos over it and pop back, and the
 * root handler re-registered a tick after the pathname returned —
 * on top of the studio's focused handler — so hardware back popped
 * the whole remote route: mid-prepare (broadcast creating into a
 * gone screen), past the Adjust/scoring peel, past the modal-consume
 * guard. The studio now notes ownership for exactly its focused
 * handler's lifetime (pushCameraBackOwner) and the root falls
 * through to it on any route; blurred under a pushed screen the
 * note is gone and that screen's back stays the root's.
 *
 * TWO SCREENS KEPT THE NATIVE HEADER: team-sheet and
 * tournament-poster were in neither the layout's Stack.Screen list
 * nor their own files with headerShown:false — the only such
 * screens — so the native header showed above their own title row
 * and its headerLeft back (claim only) bypassed the busy lock their
 * in-screen Back and 49C layer both honour. Listed headerless in
 * the layout now, like every sibling.
 *
 * Also: replayPass36c's resumeAsk/stopAsk OpenAbsorb pins refreshed
 * pin-only — later passes keyed both absorbs by ask identity
 * (message / break-slate), re-arming on a swap; invariant stronger.
 *
 * Dispositioned, no change: unwired screens' busy refs whose
 * in-screen Back does not refuse either (player videosBusy locks
 * the scope switch only, teams row deleting, directory followBusy,
 * role picking — hardware parity is pop, as 49C ruled for pro's
 * shareBusy); a Modal open on a layer screen still takes the press
 * natively before JS handlers; the layer ref refreshes in an effect
 * but busy layers read refs directly and state layers re-render
 * before a press can land; iOS swipe-back still bypasses every
 * lock (no iOS build yet, gesture UX needs FAISAL's ruling — flagged,
 * not silently disabled); bottom-tab taps while busy stay a
 * deliberate leave, as before 49C.
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');

describe('pass 50C JS UI back neighbours', () => {
  it('camera ownership is noted, released, and double-release safe', () => {
    expect(cameraBackOwned()).toBe(false);
    const offA = pushCameraBackOwner();
    const offB = pushCameraBackOwner();
    expect(cameraBackOwned()).toBe(true);
    offA();
    expect(cameraBackOwned()).toBe(true); // second studio still owns
    offA(); // double-release must not drop the other owner
    expect(cameraBackOwned()).toBe(true);
    offB();
    expect(cameraBackOwned()).toBe(false);
  });

  it('root falls through to a focused studio on any route, layer order kept', () => {
    const layout = read('src/app/_layout.tsx');
    const handler = layout.slice(
      layout.indexOf('const handler = () => {'),
      layout.indexOf('}, [ready]);'),
    );
    const order = [
      "if (cameraBackOwned()) return false;", // 51C: pathname exemption dropped (camera not-found hole)
      'if (runBackLayer()) return true;',
      'if (!router.canGoBack()) return false;',
    ];
    const at = order.map((s) => handler.indexOf(s));
    expect(at.every((i) => i >= 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    // The inline mount that made pathname-only exemption insufficient.
    expect(read('src/app/remote/[code].tsx')).toContain('<CameraStudio key={code ?? \'\'} match={h.match} remote={remote} />');
  });

  it('studio notes ownership for exactly its focused-handler lifetime', () => {
    const cam = read('src/camera/CameraStudio.tsx');
    expect(cam.match(/BackHandler\.addEventListener\('hardwareBackPress'/g)).toHaveLength(1);
    expect(cam).toContain('const offOwner = pushCameraBackOwner();');
    expect(cam).toContain('return () => {\n        offOwner();\n        sub.remove();\n      };');
    // Ownership note sits inside the same useFocusEffect as the handler:
    // blurred under Pro/Edit/Videos, both come off together.
    const focus = cam.slice(cam.indexOf('useFocusEffect(\n    useCallback(() => {'));
    expect(focus.indexOf('pushCameraBackOwner()')).toBeLessThan(
      focus.indexOf("BackHandler.addEventListener('hardwareBackPress'"),
    );
    expect(cam).not.toContain('useBackLayer'); // 49C: camera lane stays layer-free
  });

  it('every route is headerless except the laptop test screen', () => {
    const layout = read('src/app/_layout.tsx');
    const appDir = join(__dirname, '..', 'src/app');
    const routes: string[] = [];
    const walk = (dir: string, prefix: string) => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        if (e.isDirectory()) walk(join(dir, e.name), `${prefix}${e.name}/`);
        else if (e.name.endsWith('.tsx') && e.name !== '_layout.tsx') {
          routes.push(`${prefix}${e.name.replace(/\.tsx$/, '')}`);
        }
      }
    };
    walk(appDir, '');
    for (const route of routes) {
      if (route === 'test-live') continue; // deliberate native header
      const inLayout = layout.includes(`name="${route}"`) &&
        new RegExp(`name="${route.replace(/[[\]]/g, '\\$&')}"[^>]*headerShown: false`).test(layout);
      const inFile = read(`src/app/${route}.tsx`).includes('headerShown: false');
      expect(inLayout || inFile, route).toBe(true);
    }
    // The two 50C additions specifically.
    expect(layout).toContain('<Stack.Screen name="team-sheet/[id]" options={{ title: \'Team sheet\', headerShown: false, animation: \'fade\' }} />');
    expect(layout).toContain('<Stack.Screen name="tournament-poster/[id]" options={{ title: \'Tournament Poster\', headerShown: false, animation: \'fade\' }} />');
  });
});
