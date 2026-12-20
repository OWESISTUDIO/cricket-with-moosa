/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: () => Promise.resolve(null),
    setItem: () => Promise.resolve(),
    removeItem: () => Promise.resolve(),
  },
}));

import {
  clearAutoSpeed,
  consumeAutoSpeed,
  getAutoSpeedDropped,
  getAutoSpeedState,
  noteAutoSpeedDropped,
  suggestAutoSpeed,
} from '@/live/autoSpeed';
import { ballSpeedKey, enqueueSpeedJob, speedKeyStillMatches, takeNewestSpeedJob } from '@/live/speedBall';
import { lastBallSpeedKmh, rotatingFacts, stripFor, bugStripFor } from '@/design/scoreModel';
import { replay } from '@/engine/replay';
import { DEFAULT_RULES, type MatchEvent, type MatchSetup } from '@/engine/types';

const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
const ball = (runs: number, more: Partial<Extract<MatchEvent, { type: 'ball' }>> = {}): MatchEvent => ({ type: 'ball', runs, ...more });
const open: MatchEvent = { type: 'openers', striker: 'A1', nonStriker: 'A2', bowler: 'B1' };

describe('16: a measured speed is consumed exactly once', () => {
  it('background-applied medium cannot be Used onto the next ball, even after clear/remount', () => {
    clearAutoSpeed();
    suggestAutoSpeed(128, 'medium', Date.now(), 'm16|3|1', { key: 'k16', applied: true });
    expect(getAutoSpeedState()).toMatchObject({ status: 'measured', speedKmh: 128, key: 'k16', applied: true });
    // SpeedTimer's Use path goes through consume: already applied = refused.
    expect(consumeAutoSpeed('k16')).toBe(false);
    clearAutoSpeed();
    // Same identity re-suggested (replay re-measure / remount): still spent.
    suggestAutoSpeed(128, 'medium', Date.now(), 'm16|3|1', { key: 'k16' });
    expect(consumeAutoSpeed('k16')).toBe(false);
    clearAutoSpeed();
  });

  it('an unapplied medium can be Used once, never twice', () => {
    suggestAutoSpeed(131, 'medium', Date.now(), 'm16|4|1', { key: 'k16b' });
    expect(consumeAutoSpeed('k16b')).toBe(true);
    expect(consumeAutoSpeed('k16b')).toBe(false);
    clearAutoSpeed();
    suggestAutoSpeed(131, 'medium', Date.now(), 'm16|4|1', { key: 'k16b' });
    expect(consumeAutoSpeed('k16b')).toBe(false);
    clearAutoSpeed();
  });

  it('SpeedTimer offers no Use for an applied speed and consumes before arming', () => {
    const timer = read('src/scoring/SpeedTimer.tsx');
    expect(timer).toContain('consumeAutoSpeed(auto.key)');
    expect(timer).toContain('auto.applied');
  });
});

describe('17: speed identity is the ball, not its number', () => {
  const events: MatchEvent[] = [open, ball(1), ball(0), ball(4, { boundary: true })];

  it('key binds match, index and the exact event prefix (speed itself excluded)', () => {
    const key = ballSpeedKey('m17', events, 3);
    expect(key).toBeTruthy();
    expect(speedKeyStillMatches(key as string, 'm17', events, 3)).toBe(true);
    // Attaching the speed must not invalidate its own key.
    const withSpeed = [...events.slice(0, 3), ball(4, { boundary: true, speedKmh: 140 })];
    expect(speedKeyStillMatches(key as string, 'm17', withSpeed, 3)).toBe(true);
    // Later balls appending do not invalidate it either.
    expect(speedKeyStillMatches(key as string, 'm17', [...events, ball(1)], 3)).toBe(true);
  });

  it('undo/edit then a different ball at the same number/index does not match', () => {
    const key = ballSpeedKey('m17', events, 3) as string;
    const rescored = [open, ball(1), ball(0), ball(6, { boundary: true })];
    expect(speedKeyStillMatches(key, 'm17', rescored, 3)).toBe(false);
    const editedEarlier = [open, ball(2), ball(0), ball(4, { boundary: true })];
    expect(speedKeyStillMatches(key, 'm17', editedEarlier, 3)).toBe(false);
    expect(speedKeyStillMatches(key, 'other-match', events, 3)).toBe(false);
    expect(speedKeyStillMatches(key, 'm17', events.slice(0, 3), 3)).toBe(false);
    expect(ballSpeedKey('m17', events, 0)).toBeNull();
  });

  it('key is canonical: field order on another phone does not matter', () => {
    const reordered = JSON.parse('[{"bowler":"B1","nonStriker":"A2","striker":"A1","type":"openers"},{"runs":1,"type":"ball"},{"runs":0,"type":"ball"},{"boundary":true,"runs":4,"type":"ball"}]') as MatchEvent[];
    expect(ballSpeedKey('m17', reordered, 3)).toBe(ballSpeedKey('m17', events, 3));
  });

  it('camera and owner both validate the key before attaching; stale is discarded', () => {
    const studio = read('src/camera/CameraStudio.tsx');
    expect(studio).toContain('speedKeyStillMatches(job.key');
    expect(studio).toContain('speedEpoch');
    const host = read('src/team/host.ts');
    expect(host).toContain('speedKeyStillMatches(ballKey');
  });
});

describe('18: queue backlog is accounted, newest first, never silent', () => {
  it('enqueue over cap drops the oldest and reports every dropped job', () => {
    let queue: { key: string }[] = [];
    const dropped: string[] = [];
    for (let i = 1; i <= 15; i++) {
      const r = enqueueSpeedJob(queue, { key: `k${String(i)}` }, 12);
      queue = r.queue;
      dropped.push(...r.dropped.map((j) => j.key));
    }
    expect(queue.map((j) => j.key)).toEqual(['k4', 'k5', 'k6', 'k7', 'k8', 'k9', 'k10', 'k11', 'k12', 'k13', 'k14', 'k15']);
    expect(dropped).toEqual(['k1', 'k2', 'k3']);
    // Duplicate identity is not queued twice and drops nothing.
    const dup = enqueueSpeedJob(queue, { key: 'k15' }, 12);
    expect(dup.duplicate).toBe(true);
    expect(dup.dropped).toEqual([]);
    expect(dup.queue).toHaveLength(12);
  });

  it('pump takes the newest ball first', () => {
    const { job, queue } = takeNewestSpeedJob([{ key: 'old' }, { key: 'mid' }, { key: 'new' }]);
    expect(job?.key).toBe('new');
    expect(queue.map((j) => j.key)).toEqual(['old', 'mid']);
    expect(takeNewestSpeedJob([]).job).toBeNull();
  });

  it('dropped balls surface in the panel accounting, per match, honestly', () => {
    noteAutoSpeedDropped('m18', 2, 'backlog');
    noteAutoSpeedDropped('m18', 1, 'stale');
    expect(getAutoSpeedDropped('m18')).toMatchObject({ matchId: 'm18', count: 3 });
    expect(getAutoSpeedDropped('another')).toBeNull();
    const timer = read('src/scoring/SpeedTimer.tsx');
    expect(timer).toContain('useAutoSpeedDropped');
    expect(timer).toContain('skipped');
    const studio = read('src/camera/CameraStudio.tsx');
    expect(studio).toContain('noteAutoSpeedDropped');
    expect(studio).not.toContain('slice(-11)');
  });
});

describe('25: last ball of the innings keeps its speed on break/result surfaces', () => {
  const team = (p: string) => ({
    name: `Team ${p}`,
    short: p,
    players: Array.from({ length: 11 }, (_, i) => ({ id: `${p}${String(i + 1)}`, name: `${p} ${String(i + 1)}` })),
  });
  const setup: MatchSetup = { id: 'm25', title: 'Final', teams: [team('A'), team('B')], overs: 1, battingFirst: 0, rules: DEFAULT_RULES };
  const firstInnings: MatchEvent[] = [open, ball(1), ball(1), ball(1), ball(1), ball(1), ball(2, { speedKmh: 139 })];

  it('innings break: facts/strip/bug still carry the last ball speed', () => {
    const st = replay(setup, firstInnings);
    expect(st.current.legalBalls).toBe(0); // break: current is the empty chase
    expect(lastBallSpeedKmh(st)).toBe(139);
    expect(rotatingFacts(st)[0]).toMatchObject({ key: 'speed', text: 'LAST BALL 139 KM/H (EST)' });
    expect(stripFor(st).map((s) => s.text)).toContain('LAST BALL 139 KM/H (EST)');
    expect(bugStripFor(st, stripFor(st))).toContain('LAST BALL 139 KM/H (EST)');
  });

  it('once the chase starts, the old innings speed is gone (not stale)', () => {
    const st = replay(setup, [...firstInnings, { type: 'openers', striker: 'B1', nonStriker: 'B2', bowler: 'A1' }, ball(1)]);
    expect(lastBallSpeedKmh(st)).toBeNull();
    expect(rotatingFacts(st).map((f) => f.key)).not.toContain('speed');
  });

  it('result: speed rides with the result line, not instead of it', () => {
    const st = replay(setup, [
      ...firstInnings,
      { type: 'openers', striker: 'B1', nonStriker: 'B2', bowler: 'A1' },
      ball(1), ball(1), ball(1), ball(1), ball(1), ball(1, { speedKmh: 121 }),
    ]);
    expect(st.result).not.toBeNull();
    expect(lastBallSpeedKmh(st)).toBe(121);
    expect(rotatingFacts(st)).toEqual([
      expect.objectContaining({ key: 'speed', text: 'LAST BALL 121 KM/H (EST)' }),
    ]);
    const strip = stripFor(st).map((s) => s.text);
    expect(strip[0]).toContain('WON BY');
    expect(strip).toContain('LAST BALL 121 KM/H (EST)');
    expect(bugStripFor(st, stripFor(st))).toContain('LAST BALL 121 KM/H (EST)');
  });
});
