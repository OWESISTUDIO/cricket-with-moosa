import { describe, expect, it } from 'vitest';
import {
  PITCH_METRES,
  averageKmh,
  formatSpeed,
  isValidSpeed,
  releaseKmh,
} from '../src/engine/ballSpeed';
import { replay } from '../src/engine/replay';
import { bugStripFor, rotatingFacts, scoreModel, stripFor } from '../src/design/scoreModel';
import { isSnapshot } from '../src/live/sync';
import { DEFAULT_RULES, type MatchEvent, type MatchSetup } from '../src/engine/types';

const team = (prefix: string) => ({
  name: `Team ${prefix}`,
  short: prefix,
  players: Array.from({ length: 11 }, (_, i) => ({ id: `${prefix}${String(i + 1)}`, name: `${prefix} ${String(i + 1)}` })),
});

const setup = (): MatchSetup => ({
  id: 'm1',
  title: 'Test',
  teams: [team('A'), team('B')],
  overs: 2,
  battingFirst: 0,
  rules: DEFAULT_RULES,
});

describe('ball speed: the pitch fixes the distance', () => {
  it('uses the standard 22-yard pitch', () => {
    expect(PITCH_METRES).toBeCloseTo(20.12, 2);
  });

  it('0.55 s over 20.12 m averages ~132 km/h', () => {
    // 20.12 / 0.55 * 3.6 = 131.69...
    expect(averageKmh(0.55)).toBeCloseTo(131.7, 1);
  });

  it('release estimate adds the documented correction on top of the average', () => {
    // 131.69 * 1.08 = 142.23 -> 142
    expect(releaseKmh(0.55)).toBe(142);
    const avg = averageKmh(0.55) ?? 0;
    expect(releaseKmh(0.55)).toBe(Math.round(avg * 1.08));
  });

  it('rejects impossible flight times', () => {
    expect(averageKmh(0)).toBeNull();
    expect(averageKmh(-1)).toBeNull();
    expect(averageKmh(0.2)).toBeNull();
    expect(averageKmh(2.5)).toBeNull();
    expect(averageKmh(Number.NaN)).toBeNull();
    expect(releaseKmh(0.1)).toBeNull();
  });

  it('a 130 km/h ball takes ~0.56 s, about 17 frames at 30 fps', () => {
    const flight = PITCH_METRES / (130 / 3.6);
    expect(flight).toBeCloseTo(0.557, 3);
    expect(Math.round(flight * 30)).toBe(17);
  });
});

describe('ball speed: validity and formatting', () => {
  it('accepts whole km/h in the plausible range only', () => {
    expect(isValidSpeed(132)).toBe(true);
    expect(isValidSpeed(40)).toBe(true);
    expect(isValidSpeed(200)).toBe(true);
    expect(isValidSpeed(39)).toBe(false);
    expect(isValidSpeed(201)).toBe(false);
    expect(isValidSpeed(132.5)).toBe(false);
    expect(isValidSpeed(Number.NaN)).toBe(false);
  });

  it('always labels the number as an estimate', () => {
    expect(formatSpeed(132)).toBe('132 km/h (est)');
  });
});

describe('ball speed: engine and overlay wiring', () => {
  it('a timed ball carries its speed into the over and onto the scorebar strip', () => {
    const open: MatchEvent = { type: 'openers', striker: 'A1', nonStriker: 'A2', bowler: 'B1' };
    const state = replay(setup(), [open, { type: 'ball', runs: 4, boundary: true, speedKmh: 142 }]);
    const last = state.current.thisOver[state.current.thisOver.length - 1];
    expect(last?.speedKmh).toBe(142);
    expect(last?.label).toBe('4');
    expect(stripFor(state).some((s) => s.text === 'LAST BALL 142 KM/H (EST)')).toBe(true);
  });

  it('the speed leads the rotating facts every design actually draws', () => {
    // Regression (FAISAL, 2026-12-18: speed kabhi scoreboard par nazar nahi
    // aati, kisi design par bhi): the speed lived only in the strip, but
    // every renderer (RN ScoreBar, canvas drawScore, native ScorePainter)
    // prefers the rotating facts once a legal ball is bowled, and the facts
    // never carried it — so a measured speed was invisible on all 65 designs.
    const open: MatchEvent = { type: 'openers', striker: 'A1', nonStriker: 'A2', bowler: 'B1' };
    const state = replay(setup(), [open, { type: 'ball', runs: 1, speedKmh: 142 }]);
    const facts = rotatingFacts(state);
    expect(facts[0]).toMatchObject({ key: 'speed', text: 'LAST BALL 142 KM/H (EST)', urgent: false });
    // The model every renderer consumes carries it in facts AND ahead of CRR
    // in the strip (first-item / first-two strip designs reach it too).
    const model = scoreModel(state, 'classic', ['#1e7a4c', '#2563a8']);
    expect(model.facts.some((f) => f.key === 'speed')).toBe(true);
    const strip = stripFor(state).map((x) => x.text);
    expect(strip.indexOf('LAST BALL 142 KM/H (EST)')).toBeLessThan(strip.findIndex((t) => t.startsWith('CRR')));
    expect(bugStripFor(state, stripFor(state))).toContain('LAST BALL 142 KM/H (EST)');
  });

  it('an unmeasured next ball clears the speed everywhere', () => {
    const open: MatchEvent = { type: 'openers', striker: 'A1', nonStriker: 'A2', bowler: 'B1' };
    const state = replay(setup(), [
      open,
      { type: 'ball', runs: 1, speedKmh: 142 },
      { type: 'ball', runs: 0 },
    ]);
    expect(rotatingFacts(state).some((f) => f.key === 'speed')).toBe(false);
    expect(stripFor(state).some((x) => x.text.includes('KM/H'))).toBe(false);
  });

  it('an untimed ball shows no speed on the strip', () => {
    const open: MatchEvent = { type: 'openers', striker: 'A1', nonStriker: 'A2', bowler: 'B1' };
    const state = replay(setup(), [open, { type: 'ball', runs: 1 }]);
    expect(state.current.thisOver[0]?.speedKmh).toBeUndefined();
    expect(stripFor(state).some((s) => s.text.includes('KM/H'))).toBe(false);
  });

  it('a snapshot carrying a timed ball still validates, and an absurd speed does not', () => {
    const base = {
      v: 1,
      updatedAt: Date.now(),
      setup: setup(),
      events: [{ type: 'ball', runs: 0, speedKmh: 142 }],
      designId: 'd',
      teamColours: ['#000000', '#FFFFFF'],
    };
    expect(isSnapshot(base)).toBe(true);
    expect(isSnapshot({ ...base, events: [{ type: 'ball', runs: 0, speedKmh: 400 }] })).toBe(false);
    expect(isSnapshot({ ...base, events: [{ type: 'ball', runs: 0, speedKmh: 132.5 }] })).toBe(false);
  });
});
