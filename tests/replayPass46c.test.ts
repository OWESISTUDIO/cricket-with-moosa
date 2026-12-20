/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: { getItem: () => Promise.resolve(null), setItem: () => Promise.resolve(), removeItem: () => Promise.resolve() },
}));

import { getAutoSpeedState, setAutoSpeedEnabled, suggestAutoSpeed } from '@/live/autoSpeed';

/**
 * Pass 46C (JS UI/camera): fresh permutations past 45C, plus 45B's
 * flagged CameraStudio beside-source working files.
 *
 * 45B FLAG: the break reel and the saveFull join built their
 * working file beside the source piece — a readable piece in a
 * folder the app cannot write (imported DCIM recording, root-level
 * '/a.mp4' with dir '') failed every attempt, and a file landed
 * there sat outside the app-owned delete guard, so the reel/join
 * cleanup leaked it. Both go in the cache now (source dir only as
 * no-cache fallback, the highlights screens' 45B shape), with a
 * nonce for the shared cache; the break cut re-checks gone/key
 * after the cache-dir await.
 *
 * BREAK REEL MEASURED: the reel plays through the same onReplay
 * 'playing' event as a replay, so runAutoSpeed sampled the
 * highlights file and tagged a speed from the finished innings'
 * last window onto the next innings' first ball. The reel's file /
 * playing flag never measures.
 *
 * AUTO OFF, continued: switching auto off hid the suggestion in
 * the panel but send still attached the standing high-confidence
 * speed, and a run already sampling landed (and reported
 * remotely) after the switch. Off clears the suggestion, the run
 * re-checks the switch after sampling, and send gates on it (a
 * remote suggestion landing on an auto-off owner phone included).
 *
 * BALL EDITOR, continued: 45C added hit-wicket/retired options;
 * obstructing/handled still showed no dismissal selected, a
 * recorded runs value outside 0-6 (imported/remote ball) had no
 * option, and a kind change carried the recorded end into a
 * striker-only dismissal — a non-striker run out re-picked as
 * bowled was refused on every Save with no end picker to fix it.
 * Either-end kinds and the unchanged kind keep the recorded end.
 *
 * LIVESETUP DRAFT: all three hosts mount it inside a closed
 * Modal, so its draft froze at first mount — cancelled edits
 * reopened armed, and a Save overwrote plan changes made since
 * (quality/mic/record/saveFull) with the stale draft. Keyed by
 * open at every host: a fresh draft per opening.
 *
 * END LANDING AFTER A NEW LIVE: endSessions' success cleared the
 * saved session and announced 'band ho gaya' even when a new live
 * had started (or was preparing) while the end was in flight —
 * orphaning the running broadcast's save. A superseded landing
 * clears neither.
 *
 * Dispositioned, no change: hardware-back busy bypass (42C-45C
 * residual stands); remote speed protocol field (44C flagged);
 * endSessions FAILURE landing over a new live (the warning/retry
 * must survive — the old broadcast may still be live; its button
 * stays hidden while streaming).
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');

describe('pass 46C JS UI/camera', () => {
  it('break-reel and saveFull working files go in the cache, with a nonce (45B flag)', () => {
    const cam = read('src/camera/CameraStudio.tsx');
    expect(cam).toContain("import { cacheDirectoryPath, deleteVideoFiles, fileUri, videoFileSizes, waitForReadableVideos } from '@/store/videoFiles';");
    expect(cam.match(/const dir = \(await cacheDirectoryPath\(\)\) \|\| first\.slice\(0, first\.lastIndexOf\('\/'\)\);/g)).toHaveLength(2);
    expect(cam).not.toContain("const dir = first.slice(0, first.lastIndexOf('/'));");
    expect(cam).toContain('-${nonce}-${String(attempt)}.mp4');
    expect(cam.match(/const nonce = Math\.random\(\)\.toString\(36\)\.slice\(2, 8\);/g)).toHaveLength(2);
    // The break cut re-checks gone/key after the cache-dir await,
    // before the cutter starts.
    const reel = cam.slice(cam.indexOf('const breakPlan'), cam.indexOf('makeHighlightsReliable(\n            plan,'));
    expect(reel.indexOf('cacheDirectoryPath()')).toBeLessThan(reel.lastIndexOf('cyc.gone || cyc.key !== cutKey'));
  });

  it('the break reel never measures as a delivery', () => {
    const cam = read('src/camera/CameraStudio.tsx');
    expect(cam).toContain("r.path !== breakHl.current.file && !breakHl.current.playing) void runAutoSpeed(r.path);");
    expect(cam).not.toContain("if (r.state === 'playing' && r.path) void runAutoSpeed(r.path);");
  });

  it('auto off clears the suggestion, gates send, and stops a sampling run landing', async () => {
    await setAutoSpeedEnabled(true);
    suggestAutoSpeed(132, 'high', Date.now(), 'm1|3|1');
    expect(getAutoSpeedState().status).toBe('measured');
    await setAutoSpeedEnabled(false);
    expect(getAutoSpeedState().status).toBe('idle');
    await setAutoSpeedEnabled(true);
    const panel = read('src/scoring/ScoringPanel.tsx');
    // 2026-12-18 disposition: no next-ball attach in send any more;
    // background attach checks the switch before measuring/landing.
    expect(panel).not.toContain("if (isAutoSpeedEnabled() && auto.status === 'measured'");
    const cam = read('src/camera/CameraStudio.tsx');
    expect(cam).toContain("noteAutoSpeedDropped(job.matchId, speedQueue.current.length, 'auto speed turned off')");
    expect(cam).toContain('if (!isAutoSpeedEnabled()) return;');
  });

  it('ball editor shows every dismissal and recorded runs, and a kind change drops a non-striker end', () => {
    const edit = read('src/app/edit/[id].tsx');
    expect(edit).toContain("type OutChoice = 'none' | DismissalKind;");
    expect(edit).toContain("{ value: 'obstructing', label: 'Obstructing' }");
    expect(edit).toContain("{ value: 'handled', label: 'Handled ball' }");
    expect(edit).toContain('[...new Set([0, 1, 2, 3, 4, 5, 6, ev.runs])]');
    expect(edit).toContain("const eitherEnd = out === 'runout' || out === 'obstructing' || out === 'retired';");
    expect(edit).toContain('const keepOut = ev.wicket && (ev.wicket.kind === out || eitherEnd) ? ev.wicket.out : \'\';');
    expect(edit).not.toContain('out: ev.wicket?.out ?? \'\'');
  });

  it('LiveSetup gets a fresh draft per opening at every host', () => {
    expect(read('src/camera/CameraStudio.tsx')).toContain("key={whereOpen ? 'open' : 'closed'}");
    expect(read('src/team/AccountsCard.tsx')).toContain("key={edit ? 'open' : 'closed'}");
    expect(read('src/team/OwnerLivePanel.tsx')).toContain("key={edit ? 'open' : 'closed'}");
  });

  it('a superseded end landing clears neither the new save nor announces over it', () => {
    const cam = read('src/camera/CameraStudio.tsx');
    const end = cam.slice(cam.indexOf('function endSessions'), cam.indexOf('function finishLive'));
    expect(end).toContain('if (!sessions.current.length && !preparingRef.current) {');
    expect(end.indexOf('if (!sessions.current.length')).toBeLessThan(end.indexOf('await setLiveSession(match.setup.id, null);'));
    expect(end.indexOf('if (!sessions.current.length')).toBeLessThan(end.indexOf("setMessage('Live band ho gaya hai.');"));
  });
});
