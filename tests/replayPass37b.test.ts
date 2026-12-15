/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Pass 37B (cut/player): sweep of 36B's NEW gone/busy code — the
 * break-reel gone guard and PlayerVideos' busyRef side lock — for
 * state-vs-ref neighbours.
 *
 * NEW found:
 * 1. The player screen's This match / All matches switch sits one
 *    level above PlayerVideos and was not locked at all: switching
 *    scope mid-cut changed matchId under the cut and put the spinner
 *    (same busy key) and the finished note under the other scope's
 *    list — the exact bug 36B's Batting/Bowling lock prevents.
 *    PlayerVideos now reports its busy claim synchronously and the
 *    parent locks the switch on a ref (state only disables it
 *    visually), counted so a cut outliving its instance cannot
 *    unlock a remounted instance's cut. A finished note also no
 *    longer survives a side/scope switch onto the other list.
 * 2. 36B's guard bumped the break retry tick inline, while cyc.busy
 *    was still true (the finally clears it after the return): a
 *    tick effect running in that window started no cut for the new
 *    break, and nothing bumped the tick again once busy cleared.
 *    The guard and landing ticks are deferred past the finally,
 *    like the catch/empty-plan ticks already were. (Stale pins in
 *    replayPass36b and replayTriggers updated in place.)
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
const playerVideos = read('src/scoring/PlayerVideos.tsx');
const player = read('src/app/player/[name].tsx');
const studio = read('src/camera/CameraStudio.tsx');

describe('pass 37B cut/player', () => {
  it('pass 36B invariants still hold', () => {
    const wait = studio.indexOf('const unreadable = await waitForReadableVideos(plan.map');
    const cut = studio.indexOf('const made = await makeHighlightsReliable(');
    const guard = studio.indexOf('if (cyc.gone || cyc.key !== cutKey) {', wait);
    expect(guard).toBeGreaterThan(wait);
    expect(guard).toBeLessThan(cut);
    expect(studio).toContain('if (cyc.key === cutKey && !cyc.gone) {');
    expect(playerVideos).toContain('if (!busyRef.current) { setSide(v); setNote(null); }');
    expect(playerVideos).not.toContain('if (!busy) setSide(v)');
  });

  it('the scope switch locks on the reported busy ref, not the state', () => {
    // Claimed synchronously with busyRef, before any await; released
    // in the same finally that clears busyRef.
    const claim = playerVideos.indexOf('busyRef.current = key;');
    const report = playerVideos.indexOf('onBusyChange?.(true);');
    expect(report).toBeGreaterThan(claim);
    expect(report).toBeLessThan(playerVideos.indexOf('const sizes = await videoFileSizes'));
    const release = playerVideos.indexOf('busyRef.current = null;');
    expect(playerVideos.indexOf('onBusyChange?.(false);')).toBeGreaterThan(release);
    // Parent: ref guards the switch, state only disables it visually,
    // and claims are counted against a remounted instance's cut.
    expect(player).toContain('onChange={(v) => { if (!videosBusyRef.current) setScope(v); }}');
    expect(player).toContain('disabled={videosBusy}');
    expect(player).toContain('videosBusyCount.current = Math.max(0, videosBusyCount.current + (busy ? 1 : -1));');
    expect(player).toContain('onBusyChange={onVideosBusy}');
    expect(player).not.toContain('onChange={setScope}');
    // The web twin accepts the same prop.
    expect(read('src/scoring/PlayerVideos.web.tsx')).toContain('onBusyChange?: (busy: boolean) => void');
  });

  it('a finished note does not survive a side or scope switch', () => {
    expect(playerVideos).toContain('setSide(v); setNote(null);');
    expect(playerVideos).toContain('}, [matchId]);');
  });

  it('break retry ticks fire after busy clears, never inline before it', () => {
    // No inline tick remains in the cut: every bump is deferred.
    expect(studio).not.toContain('if (!cyc.gone) setBreakRetryTick');
    expect(studio).not.toContain('\n          setBreakRetryTick((t) => t + 1);\n        } catch {');
    expect(studio).toContain('if (!cyc.gone) setTimeout(() => setBreakRetryTick((t) => t + 1), 0);');
    expect(studio).toContain('setTimeout(() => setBreakRetryTick((t) => t + 1), 0);\n        } catch {');
  });
});
