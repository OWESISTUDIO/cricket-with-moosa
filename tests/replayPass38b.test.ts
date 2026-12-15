/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Pass 38B (cut/player): sweep of 37B's NEW busy scope — PlayerVideos'
 * onBusyChange claim/release, the player screen's counted scope-switch
 * lock, the note-clear effect, and the deferred break-retry ticks.
 *
 * CLEAN: nothing to fix in the NEW code. Claim and release are exactly
 * one site each, paired through the same finally (every early return
 * inside the try releases; the Pro branch returns before claiming, so
 * it never reports); nothing between claim and try can throw
 * synchronously (deleteVideoFiles is async), so the parent's count
 * cannot leak and lock the scope switch for good. The count itself
 * survives the remount overlap it was built for (orphan release after
 * a remounted claim decrements 2→1, never unlocks), the ref and the
 * visual disabled state are written together in one handler so they
 * cannot diverge, and Segmented's disabled really disables its
 * pressables (the ref guard is the second line, not the only one).
 * The web twin accepts the prop and never reports — it cuts nothing,
 * so the switch correctly never locks there.
 *
 * Break ticks: all four cut-side bumps are deferred (0 ms guard and
 * landing, 6 s empty-plan and catch) and every one fires after the
 * finally has cleared busy synchronously; the one remaining inline
 * bump is the record-event tick, which cannot strand a cut — if a cut
 * is busy when it lands, that cut's deferred landing tick re-runs the
 * cycle after busy clears. A deferred tick firing after unmount is a
 * setState on a dead instance (no-op); a tick landing while another
 * cut has since started sees busy and does nothing, and that cut's
 * landing tick covers the re-run.
 *
 * replayTriggers' 4 failures dispositioned as stale pins (parallel
 * area, behaviour preserved or strengthened): split/graphics Skip is
 * tapStopReplay since 36C/37C (same stop plus the shared double-tap
 * stamp), the Hide tile marks the back claim first, and the replay
 * stamp count moved with 37C's reverse-swap stamp and 38C's
 * queued-ask / every-stop stamps. Pins updated in place there.
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
const playerVideos = read('src/scoring/PlayerVideos.tsx');
const player = read('src/app/player/[name].tsx');
const studio = read('src/camera/CameraStudio.tsx');

describe('pass 38B cut/player', () => {
  it('pass 37B invariants still hold', () => {
    expect(playerVideos).toContain('onBusyChange?.(true);');
    expect(player).toContain('onChange={(v) => { if (!videosBusyRef.current) setScope(v); }}');
    expect(player).toContain('disabled={videosBusy}');
    expect(studio).toContain('if (!cyc.gone) setTimeout(() => setBreakRetryTick((t) => t + 1), 0);');
  });

  it('busy claim and release are one paired site each, through the finally', () => {
    expect(playerVideos.split('onBusyChange?.(true);')).toHaveLength(2);
    expect(playerVideos.split('onBusyChange?.(false);')).toHaveLength(2);
    // Claim after the busy/Pro gates (a refused tap never reports), and
    // release inside the finally after busyRef clears — no early return
    // can skip it, and no second claim can double-report.
    const claim = playerVideos.indexOf('busyRef.current = key;');
    expect(playerVideos.indexOf('onBusyChange?.(true);')).toBeGreaterThan(claim);
    const fin = playerVideos.indexOf('} finally {');
    expect(playerVideos.indexOf('onBusyChange?.(false);')).toBeGreaterThan(fin);
    expect(playerVideos.indexOf('busyRef.current = null;')).toBeLessThan(
      playerVideos.indexOf('onBusyChange?.(false);'),
    );
  });

  it('the counted lock writes ref and visual state together', () => {
    expect(player).toContain('videosBusyCount.current = Math.max(0, videosBusyCount.current + (busy ? 1 : -1));');
    expect(player).toContain('videosBusyRef.current = videosBusyCount.current > 0;\n    setVideosBusy(videosBusyRef.current);');
    // Segmented's disabled is a real pressable disable, not just dimming.
    const kit = read('src/ui/kit.tsx');
    const seg = kit.slice(kit.indexOf('export function Segmented'));
    expect(seg).toContain('disabled={disabled}');
    expect(seg).toContain('accessibilityState={{ selected: on, disabled: !!disabled }}');
  });

  it('every cut-side break tick is deferred past the busy-clearing finally', () => {
    // 6 tick sites total: 3 deferred 0 ms (guard, cache-dir recheck
    // 46C, landing), 2 deferred 6 s (empty plan, catch), 1 inline
    // record-event tick. (46B pin disposition: count superseded by
    // the 46C cache await; every cut-side tick is still deferred.)
    expect(studio.split('setBreakRetryTick((t) => t + 1)')).toHaveLength(7);
    expect(studio.split('setTimeout(() => setBreakRetryTick((t) => t + 1), 0)')).toHaveLength(4);
    expect(studio.split('setTimeout(() => setBreakRetryTick((t) => t + 1), 6000)')).toHaveLength(3);
    // The inline one is the piece started/stopped/missing tick, gated on
    // the cycle being on — never a cut-side bump before busy clears.
    expect(studio).toContain("if (breakCycleOn && (r.state === 'started' || r.state === 'stopped' || r.state === 'missing')) {");
    expect(studio).toContain('cyc.busy = false;\n        }\n      })();');
  });
});
