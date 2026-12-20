/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: { getItem: () => Promise.resolve(null), setItem: () => Promise.resolve(), removeItem: () => Promise.resolve() },
}));

import { clearAutoSpeed, getAutoSpeedState, noteAutoSpeedFailed, setAutoSpeedMeasuring } from '@/live/autoSpeed';

/**
 * Pass 45C (JS UI/camera): fresh permutations past 44C, plus 44B's
 * flagged CameraStudio fileUri.
 *
 * 44B FLAG: saveFullVideo's gallery save was the last raw
 * `file://${out}` — the join sits in the pieces' folder, whose name
 * can carry '%' or '#', resolving to a different/truncated name so
 * the gallery copy silently never landed. Through fileUri now.
 *
 * AUTO SPEED, continued: 44C tagged only the measurement. Measuring
 * and failed were untagged, so another match's (or an earlier
 * ball's) "measuring…"/"couldn't measure" read as this delivery's in
 * the panel; measuring also had no expiry, so a hung sampler pinned
 * it for the session. Both carry the delivery context and expire.
 * Two clips measuring at once raced in runAutoSpeed: the older,
 * slower run landed last and overwrote the newer delivery's result
 * (and reported its speed remotely). Only the newest run writes.
 *
 * BALL EDITOR rebuild: build() reconstructed the ball from
 * runs/extra/out alone — the measured speed vanished on any edit,
 * and boundary was forced on every 4/6, so a 6 byes reopened and
 * Saved unchanged was refused as an impossible boundary and an
 * all-run four became a boundary four in the stats. Same score
 * keeps the recorded flag; a changed score marks a boundary only
 * in engine-valid combinations. Hit-wicket/retired balls also had
 * no option to show their dismissal selected.
 *
 * PLAYERS DRAFT: rows froze the roster at the first keystroke, so
 * the backfill landing a moment later (or a remote rename/add) was
 * overwritten by Save, or Save stuck on "A player cannot be
 * removed" for a remotely added player with the draft trapped.
 * Roster moves merge into the draft (unedited rows take the new
 * name, edited rows keep the typing — including across backfill's
 * placeholder-id swap — new players appear, local additions stay).
 *
 * DIALOG SWAP: the stop dialog's Pause/Continue label flips in the
 * same spot on a remote slate toggle while it sits open; the resume
 * dialog's buttons shift when its message lands. Both re-arm their
 * absorb on the flip/shift (the sheet absorbKey pattern).
 *
 * Dispositioned, no change: hardware-back busy bypass (42C-44C
 * residual stands); remote speed protocol field (44C flagged, not
 * half-built); graphic/bug/ticker picks with no catalog truth
 * (44C); remote/overlay routes already swap-safe (reset-on-code /
 * stateless), edit route's reset-on-id stands.
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');

describe('pass 45C JS UI/camera', () => {
  it('saveFull gallery save goes through fileUri (44B flag)', () => {
    const cam = read('src/camera/CameraStudio.tsx');
    expect(cam).toContain('await MediaLibrary.Asset.create(fileUri(out));');
    expect(cam).not.toContain('Asset.create(`file://${');
    expect(cam).toContain("import { cacheDirectoryPath, deleteVideoFiles, fileUri, videoFileSizes, waitForReadableVideos } from '@/store/videoFiles';"); // 46C: cacheDirectoryPath joined (45B flag)
  });

  it('measuring/failed are context-tagged and measuring expires', () => {
    vi.useFakeTimers();
    try {
      clearAutoSpeed();
      setAutoSpeedMeasuring('m1|3|1');
      expect(getAutoSpeedState()).toEqual({ status: 'measuring', at: expect.any(Number), context: 'm1|3|1' });
      vi.advanceTimersByTime(60_001);
      expect(getAutoSpeedState().status).toBe('idle');
      noteAutoSpeedFailed('low-confidence', 'm1|4|1');
      expect(getAutoSpeedState()).toEqual({ status: 'failed', reason: 'low-confidence', at: expect.any(Number), context: 'm1|4|1' });
      clearAutoSpeed();
    } finally {
      vi.useRealTimers();
    }
    const timer = read('src/scoring/SpeedTimer.tsx');
    expect(timer).toContain("auto.status === 'failed' && auto.context === context");
    expect(timer).toContain("auto.status === 'measuring' && auto.context === context");
  });

  it('only the newest auto-speed run writes the store or reports', () => {
    const cam = read('src/camera/CameraStudio.tsx');
    // 2026-12-18 disposition: background queue measures every ball
    // serially (speedBusy), deduped per ball — the newest-run race
    // the old pin guarded cannot happen; attach is per measured ball.
    expect(cam).toContain('if (speedBusy.current || !speedQueue.current.length) return;');
    expect(cam).toContain('speedMeasured.current.has(job.key)');
    expect(cam).toContain('setAutoSpeedMeasuring(speedContextOf(job));');
    expect(cam).toContain("noteAutoSpeedFailed(result?.ok ? 'low-confidence' : 'Could not read the ball video.', context);");
  });

  it('ball editor preserves speed and the recorded boundary flag', () => {
    const edit = read('src/app/edit/[id].tsx');
    expect(edit).toContain('if (ev.speedKmh != null) next.speedKmh = ev.speedKmh;');
    expect(edit).toContain('const sameScore = runs === ev.runs && extra === (ev.extra ?? \'none\');');
    expect(edit).toContain('? !!ev.boundary');
    expect(edit).toContain("(runs === 6 && (extra === 'none' || (extra === 'noball' && from === 'bat')))");
    expect(edit).not.toContain("(extra === 'none' || extra === 'bye' || extra === 'legbye' || extra === 'noball')) next.boundary = true;");
    expect(edit).toContain("{ value: 'hitwicket', label: 'Hit wicket' }");
    expect(edit).toContain("{ value: 'retired', label: 'Retired out' }");
  });

  it('players draft merges roster moves instead of overwriting them', () => {
    const players = read('src/app/players/[id].tsx');
    expect(players).toContain('const [base, setBase] = useState<{ id: string; name: string }[] | null>(null);');
    expect(players).toContain('name: row.name === baseById.get(player.id) ? player.name : row.name');
    expect(players).toContain('if (posRow?.id && posBase && posRow.name !== posBase.name && !roster.some((x) => x.id === posRow.id))');
    expect(players).toContain('for (const row of rows) if (!used.has(row) && row.id === null) merged.push(row);');
    expect(players).toContain('setBase(null);');
  });

  it('stop/resume dialogs re-arm absorb on flip/shift', () => {
    const cam = read('src/camera/CameraStudio.tsx');
    expect(cam).toContain("<OpenAbsorb key={adsState.breakSlate ? 'slate' : 'match'} open={stopAsk} />");
    expect(cam).toContain('<OpenAbsorb key={message ?? \'\'} open={resumeAsk} />');
  });
});
