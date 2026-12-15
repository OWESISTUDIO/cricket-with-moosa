import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { BAR_BOUNDS, LANE_SURFACE, laneSurface } from '../src/design/scoreboardSize';
import { laneInBar, truckPose } from '../src/design/LaneAnimations';
import { mergeFbMessages } from '../src/live/facebookChat';

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: { getItem: () => Promise.resolve(null), setItem: () => Promise.resolve() },
}));
vi.mock('react-native', () => ({
  Animated: { Value: class { setValue() {} interpolate() { return 0; } }, timing: () => ({ start() {}, stop() {} }), View: 'View' },
  Easing: { linear: (x: number) => x },
  View: 'View',
  Platform: { select: (o: Record<string, unknown>) => o.android ?? o.default },
}));
vi.mock('@/ui/Text', () => ({ Text: 'Text' }));

/**
 * FAISAL, 2026-12-15: the 50/100 truck and the duck are set per scoreboard
 * design, driving ON the board as part of it (like the SIX animation) —
 * never across the whole frame in the air, wheels sunk in the board at
 * Bara or floating above it at Chhota.
 */
describe('lane surface per design', () => {
  it('every layout has its own surface, inside its own bounds', () => {
    for (const [layout, b] of Object.entries(BAR_BOUNDS)) {
      const s = LANE_SURFACE[layout];
      expect(s, layout).toBeDefined();
      expect(s.left, layout).toBeGreaterThanOrEqual(b.x0);
      expect(s.right, layout).toBeLessThanOrEqual(b.x1);
      expect(s.right - s.left, layout).toBeGreaterThan(300);
      expect(s.drop, layout).toBeGreaterThanOrEqual(0);
      expect(s.scale, layout).toBeGreaterThan(0.8);
      expect(s.scale, layout).toBeLessThan(1.45);
    }
    expect(Object.keys(LANE_SURFACE)).toHaveLength(Object.keys(BAR_BOUNDS).length);
  });

  it('narrow boards keep the lane on the board, not centred in the frame', () => {
    for (const layout of ['corner', 'stack', 'minimal', 'bug']) {
      const s = laneSurface(layout);
      expect(s.right, layout).toBeLessThan(1000);
      const lane = laneInBar(layout, 1100);
      const pose = truckPose(0.45, lane.left, lane.right, 168 * lane.scale);
      // Parked: the whole truck stands on the board's surface.
      expect(pose.x, layout).toBeGreaterThanOrEqual(lane.left);
      expect(pose.x + 168 * lane.scale, layout).toBeLessThanOrEqual(lane.right + 0.001);
      expect(pose.bob, layout).toBe(0);
    }
  });

  it('raised-piece designs drop the wheels to the main top edge', () => {
    expect(laneSurface('tab').drop).toBeGreaterThan(30);
    expect(laneSurface('ribbon').drop).toBeGreaterThan(30);
    expect(laneInBar('tab', 1100).drop).toBeGreaterThan(25);
    expect(laneSurface('grand').drop).toBe(0);
  });

  it('the truck enters from the board end and leaves by the other end', () => {
    const lane = laneInBar('modernbroadcast', 1100);
    const w = 168 * lane.scale;
    expect(truckPose(0, lane.left, lane.right, w).x + w).toBeLessThanOrEqual(lane.left);
    expect(truckPose(1, lane.left, lane.right, w).x).toBeGreaterThanOrEqual(lane.right);
    const parked = truckPose(0.45, lane.left, lane.right, w);
    expect(Math.abs(parked.x + w / 2 - (lane.left + lane.right) / 2)).toBeLessThan(1);
  });

  it('native LanePainter mirrors the same surface table', () => {
    const kt = readFileSync(
      'modules/live-studio/android/src/main/java/expo/modules/livestudio/LanePainter.kt',
      'utf8',
    );
    for (const [layout, s] of Object.entries(LANE_SURFACE)) {
      const scale = Number.isInteger(s.scale) ? `${s.scale}.0` : String(s.scale);
      expect(kt, layout).toContain(`"${layout}" -> floatArrayOf(${s.left}f, ${s.right}f, ${s.drop}f, ${scale}f)`);
    }
    // Wheels/feet on the floor, contact shadow, no duck gap.
    expect(kt).toContain('contactShadow');
    expect(kt).not.toContain('barTop - 8f');
  });

  it('the image-path floor scales with the size setting (no sink/float)', () => {
    const kt = readFileSync(
      'modules/live-studio/android/src/main/java/expo/modules/livestudio/ScorePainter.kt',
      'utf8',
    );
    expect(kt).toContain('val barTop = H - 28f * fitScale - (bounds[3] - bounds[1]) * fitScale');
    expect(kt).not.toContain('else bounds[1]');
  });
});

describe('Facebook commenter names', () => {
  it('a placeholder author takes the real name when a later page carries it', () => {
    const merged = mergeFbMessages(
      [{ id: 'c1', author: 'Facebook viewer', text: 'hi', at: 1 }],
      [{ id: 'c1', author: 'Ahmed Raza', text: 'hi', at: 1 }],
    );
    expect(merged).toHaveLength(1);
    expect(merged[0].author).toBe('Ahmed Raza');
  });

  it('a real name is never replaced by the placeholder', () => {
    const merged = mergeFbMessages(
      [{ id: 'c1', author: 'Ahmed Raza', text: 'hi', at: 1, mine: true }],
      [{ id: 'c1', author: 'Facebook viewer', text: 'hi', at: 1 }],
    );
    expect(merged[0].author).toBe('Ahmed Raza');
    expect(merged[0].mine).toBe(true);
  });
});
