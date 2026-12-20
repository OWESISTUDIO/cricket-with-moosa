/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * FAISAL, 2026-12-18: "har ball ka replay dekh saken, sirf boundaries
 * aur wickets ka nahi" + speed tracked every ball in the background +
 * easy over-balls picker. The card itself is unit-tested in
 * scoreModel.test.ts (replayCardFor); these pins hold the wiring.
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
const studio = read('src/camera/CameraStudio.tsx');
const split = read('src/camera/ScoringSplit.tsx');
const native = read('modules/live-studio/android/src/main/java/expo/modules/livestudio/LiveStudioView.kt');
const panel = read('src/scoring/ScoringPanel.tsx');

describe('replay every ball', () => {
  it('the replay target/prompt come from replayCardFor, not the 4/6/W moment', () => {
    expect(studio).toContain('replayCardFor(replayEvents(match.setup, match.events.slice(0, idx + 1)), model.palette)');
    expect(studio).not.toContain('momentFor(');
  });

  it('over-balls picker: prompt list button + long-press Replay, tap replays that ball', () => {
    expect(studio).toContain('accessibilityLabel="Choose a ball to replay"');
    // Issue 34: picker UI is the shared ReplayBallPicker now.
    const picker = read('src/camera/ReplayBallPicker.tsx');
    expect(picker).toContain('Replay — ball chunen');
    expect(studio).toContain('onPick={(eventIndex) => askReplayBall(eventIndex)}');
    expect(studio).toContain('onReplayBalls={() => openReplayPicker()}');
    expect(split).toContain('onLongPress={onReplayBalls}');
  });

  it('chooser is VISIBLE on every Replay surface, not prompt/long-press only (FAISAL, 2026-12-19)', () => {
    // CameraStudio: prompt ☰ + side-rail/portrait-bottom tool badge
    // + portrait scoring-sheet chip ☰ = three visible entries.
    const studioChoosers = studio.split('accessibilityLabel="Choose a ball to replay"').length - 1;
    expect(studioChoosers).toBeGreaterThanOrEqual(3);
    // Camera graphics sheet: Replay / Hide replay / Replay ball,
    // same fixed order as the other graphics surfaces.
    expect(studio).toContain('<GraphicTile label="Replay ball"');
    // Scoring split: visible ☰ beside the Replay chip.
    expect(split).toContain('accessibilityLabel="Choose a ball to replay"');
    // Owner scoring (match screen + TeamSheet, app and web) and
    // joining scorer (app and web): Replay ball tile.
    expect(read('src/team/BroadcastControls.tsx')).toContain('<GraphicTile label="Replay ball"');
    expect(read('src/team/RemoteDesk.tsx')).toContain('label="Replay ball"');
  });
});

describe('background speed every ball', () => {
  it('every fresh ball queues a silent measure; no replay needs to show', () => {
    expect(studio).toContain('enqueueSpeedJob({');
    expect(studio).toContain('measureOnly: true');
    expect(studio).toContain("r.state === 'measure-clip'");
    expect(native).toContain('replayMeasureOnly');
    expect(native).toContain('"measure-clip"');
    expect(native).toContain('"measure-failed"');
  });

  it('speed attaches to the ball it measured, never the next ball', () => {
    expect(studio).toContain('editEvent(match.setup.id, job.eventIndex, { ...ev, speedKmh })');
    expect(studio).toContain('reportSpeed(speedKmh, band, job.eventIndex, job.key)');
    // The old next-ball suggestion attach is gone from the scoring send.
    expect(panel).not.toContain('auto.context === speedContext && now - auto.at');
  });

  it('a speed-only edit does not re-prompt replay for that ball', () => {
    expect(studio).toContain('stripSpeed(prevSig[idx]) === stripSpeed(ballSig[idx])');
  });
});
