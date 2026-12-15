/// <reference types="node" />
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Pass 51C (JS UI, LAST pass): neighbours of 50C's back registry and
 * headerless sweep, plus the remaining exit/param shapes. NOT clean.
 *
 * HEADERLESS ONLY WHERE THE RETURN RENDERED IT: 50C checked a route
 * was headerless in the layout OR in its file, but in-file
 * Stack.Screen options apply only once that return renders —
 * match/[id]'s match-not-found return had none, so the native header
 * (and its claim-only back) showed above the Empty card's own Back,
 * and dashboard / fixtures-poster / player-card were not in the
 * layout at all. Every route is headerless in the layout now
 * (test-live keeps its deliberate native header).
 *
 * ROOT HANDLER WINDOWS: the handler re-registered a tick after every
 * pathname change, leaving a window where the NavigationContainer's
 * handler was on top and popped unclaimed, past the busy layer; and
 * it first registered before the fonts landed, while the Stack (and
 * container) mount only at `ready`, so before the first navigation
 * the container could sit on top for good. It registers at once,
 * re-registers a tick later, and re-runs when ready flips — and
 * never for a navigation, because nothing in it is pathname-shaped
 * any more: the /camera/ pathname exemption also exempted the camera
 * route's match-not-found face (no studio mounted, nothing owning
 * back), whose press popped unclaimed. Ownership alone (50C) is the
 * fallthrough; a focused studio's guarded states all arise after its
 * focus effect notes ownership, and before that the root's
 * claim-and-pop is the same outcome the studio's handler gives.
 *
 * NO-STACK BACK DID NOTHING: join, match-not-found, both wizards'
 * step-0 top Back, the camera back tool (native + web) claimed the
 * press and called router.back() with nothing behind — a deep-linked
 * screen's Back was dead. The teams-wizard and players finishing
 * saves did the same (teams left saving=true forever). All replace
 * to their house fallback now, like every other goBack. No
 * router.back() in the UI is left unguarded by canGoBack.
 *
 * TOP BACK POPPED PAST THE LAYER: the team wizard's top arrow exited
 * the whole wizard at any step (footer Back, hardware layer and the
 * match wizard's top arrow all peel a step — entered players were
 * lost to the canonical Back), and My Matches' top arrow popped past
 * an open selection hardware/X peel. Both peel now. A selection also
 * survived switching to the Everyone tab, hidden, still eating
 * hardware/top Back; switching tabs clears it (and is locked
 * mid-delete, whose bar was likewise hidden there).
 *
 * PARAM/DOM SHAPES: a player name carrying '%' made
 * decodeURIComponent throw on the player and player-card screens
 * (error boundary instead of the player); the OBS overlay set
 * document.body transparent and never restored it, so in the web SPA
 * it stayed under every later screen; web backup/share downloads
 * leaked their blob object URL every time.
 *
 * Dispositioned, no change: iOS swipe-back and keyboard-over-footer
 * (no iOS build yet, gesture UX needs FAISAL's ruling — flagged, not
 * silently disabled); web browser-back past busy locks (same family,
 * intercepting popstate would fight the router); bottom-tab taps
 * while busy stay a deliberate leave; OK-only alerts dismissed by
 * Android back need no markBack (no touch fallthrough, locks release
 * in finally); the LaunchIntro splash still exits on back.
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');

describe('pass 51C JS UI exits and neighbours', () => {
  it('every route is headerless in the layout itself', () => {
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
      const entry = new RegExp(`name="${route.replace(/[[\]]/g, '\\$&')}"[^>]*headerShown: false`);
      expect(entry.test(layout), route).toBe(true);
    }
  });

  it('root handler: ownership fallthrough, layer, canGoBack, claim, pop — no pathname, no tick window', () => {
    const layout = read('src/app/_layout.tsx');
    expect(layout).not.toContain('usePathname');
    const handler = layout.slice(
      layout.indexOf('const handler = () => {'),
      layout.indexOf('}, [ready]);'),
    );
    const order = [
      'if (cameraBackOwned()) return false;',
      'if (runBackLayer()) return true;',
      'if (!router.canGoBack()) return false;',
      'if (!claimBack()) return true;',
      'router.back();\n      return true;',
    ];
    const at = order.map((s) => handler.indexOf(s));
    expect(at.every((i) => i >= 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    // Registers at once, re-registers a tick later on top of the
    // container, and re-runs when ready mounts the Stack.
    expect(handler).toContain("let sub = BackHandler.addEventListener('hardwareBackPress', handler);");
    expect(handler).toContain('sub.remove();\n      sub = BackHandler.addEventListener');
  });

  it('no UI router.back() is left without a canGoBack guard', () => {
    const files = [
      'src/app/join.tsx',
      'src/app/match/[id].tsx',
      'src/app/new.tsx',
      'src/app/teams/new.tsx',
      'src/app/players/[id].tsx',
      'src/camera/CameraStudio.tsx',
      'src/camera/CameraStudio.web.tsx',
    ];
    for (const f of files) {
      const src = read(f);
      const lines = src.split('\n');
      lines.forEach((line, i) => {
        if (line.includes('router.back()') && !line.trimStart().startsWith('//')) {
          const ctx = lines.slice(Math.max(0, i - 3), i + 1).join('\n');
          expect(ctx, `${f}: ${line.trim()}`).toContain('canGoBack');
        }
      });
    }
    expect(read('src/app/join.tsx')).toContain("else router.replace('/'); } }; // 51C");
    expect(read('src/app/teams/new.tsx')).toContain("else router.replace('/teams' as never); // 51C");
  });

  it('top Back peels the wizard step and the selection, like hardware', () => {
    const team = read('src/app/teams/new.tsx');
    expect(team).toContain('if (step > 0) setStep(step - 1); else if (router.canGoBack()) router.back();');
    const matches = read('src/app/matches.tsx');
    expect(matches).toContain('if (picked) { setPicked(null); return; }');
    expect(matches).toContain('onChange={(v) => { if (deletingRef.current) return; setPicked(null); setWhose(v); }}');
  });

  it('player names with % cannot throw, overlay restores body, downloads revoke blob URLs', () => {
    expect(read('src/app/player/[name].tsx')).toContain('try { name = decodeURIComponent(name); } catch { /* keep raw */ }');
    expect(read('src/app/player-card/[name].tsx')).toContain('try { decoded = decodeURIComponent(name); } catch { /* keep raw */ }');
    const overlay = read('src/app/overlay/[code].tsx');
    expect(overlay).toContain('const before = document.body.style.background;');
    expect(overlay).toContain('return () => { document.body.style.background = before; };');
    for (const f of ['src/app/settings.tsx', 'src/app/voice.tsx', 'src/scoring/ShareImage.tsx']) {
      expect(read(f), f).toContain('setTimeout(() => URL.revokeObjectURL(a.href), 1000);');
    }
  });
});
