import { describe, expect, it } from 'vitest';
import { contributionSplit, partnership, standContributions } from '../src/engine/partnership';
import { replay } from '../src/engine/replay';
import { DEFAULT_RULES, type MatchEvent, type MatchSetup } from '../src/engine/types';

const team = (prefix: string, n = 11) => ({
  name: `Team ${prefix}`,
  short: prefix,
  players: Array.from({ length: n }, (_, i) => ({ id: `${prefix}${String(i + 1)}`, name: `${prefix} ${String(i + 1)}` })),
});

const setup = (): MatchSetup => ({
  id: 'm1',
  title: 'Test',
  teams: [team('A'), team('B')],
  overs: 20,
  battingFirst: 0,
  rules: DEFAULT_RULES,
});

const open: MatchEvent = { type: 'openers', striker: 'A1', nonStriker: 'A2', bowler: 'B1' };
const ball = (runs: number, more: Partial<Extract<MatchEvent, { type: 'ball' }>> = {}): MatchEvent => ({ type: 'ball', runs, ...more });

describe('partnership', () => {
  it('is the whole innings before any wicket falls', () => {
    const s = replay(setup(), [open, ball(4), ball(1), ball(2)]);
    expect(partnership(s.current)).toEqual({ runs: 7, balls: 3 });
  });

  it('counts only what came after the last wicket fell', () => {
    const s = replay(setup(), [
      open,
      ball(4),
      ball(6),
      ball(0, { wicket: { kind: 'bowled', out: 'A1' } }),
      { type: 'batter', player: 'A3', onStrike: true },
      ball(3),
      ball(1),
      ball(4),
    ]);
    // Wicket fell at 10 runs off 3 balls; the stand since is 8 off 3.
    expect(partnership(s.current)).toEqual({ runs: 8, balls: 3 });
  });

  it('balls count a no-ball faced but not a wide', () => {
    const s = replay(setup(), [open, ball(2, { extra: 'noball' }), ball(0, { extra: 'wide' }), ball(1)]);
    // Runs: 2 off the bat + no-ball penalty + wide penalty + 1 = 5.
    // Balls faced: the no-ball and the legal ball; the wide is not faced.
    expect(partnership(s.current)).toEqual({ runs: 5, balls: 2 });
  });

  it('balls after a wicket still count no-balls in the new stand only', () => {
    const s = replay(setup(), [
      open,
      ball(2, { extra: 'noball' }),
      ball(0, { wicket: { kind: 'bowled', out: 'A1' } }),
      { type: 'batter', player: 'A3', onStrike: true },
      ball(1, { extra: 'noball' }),
      ball(0, { extra: 'wide' }),
      ball(3),
    ]);
    // Stand: (1 + penalty) + wide penalty + 3 = 6 runs off 2 balls faced.
    expect(partnership(s.current)).toEqual({ runs: 6, balls: 2 });
  });

  it('a fresh pair at the crease has a scoreless stand', () => {
    const s = replay(setup(), [open, ball(0, { wicket: { kind: 'bowled', out: 'A1' } }), { type: 'batter', player: 'A3', onStrike: true }]);
    expect(partnership(s.current)).toEqual({ runs: 0, balls: 0 });
  });
});

describe('standContributions', () => {
  it('counts only runs scored in this stand, not the whole innings', () => {
    const s = replay(setup(), [
      open,
      ball(4), ball(1), // A1 to 5, crossing to A2
      ball(0, { wicket: { kind: 'bowled', out: 'A2' } }),
      { type: 'batter', player: 'A3', onStrike: true },
      ball(2), ball(1), // A3: 3 in the stand, crossing to A1
      ball(4), // A1: 4 in the stand (9 in the innings)
    ]);
    expect(partnership(s.current)).toEqual({ runs: 7, balls: 3 });
    // Striker A1 first, then A3 — aligned with the ids asked for.
    expect(standContributions(s.current, ['A1', 'A3'])).toEqual([4, 3]);
  });

  it('byes and wides are not a batter’s contribution; no-ball bat runs are', () => {
    const s = replay(setup(), [open, ball(2, { extra: 'bye' }), ball(0, { extra: 'wide' }), ball(3, { extra: 'noball' })]);
    expect(standContributions(s.current, ['A1', 'A2'])).toEqual([3, 0]);
  });
});

describe('contributionSplit', () => {
  it('splits by the pair’s runs and labels both sides of an even stand', () => {
    const s = contributionSplit(52, 35);
    expect(s).not.toBeNull();
    expect(s?.aFlex).toBeCloseTo(52 / 87, 3);
    expect(s?.bFlex).toBeCloseTo(35 / 87, 3);
    expect(s?.aLabelled).toBe(true);
    expect(s?.bLabelled).toBe(true);
  });

  it('a scoreless partner keeps a sliver of bar but no label inside it', () => {
    const s = contributionSplit(87, 0);
    expect(s?.aFlex).toBe(1);
    expect(s?.bFlex).toBe(0.055);
    expect(s?.aLabelled).toBe(true);
    expect(s?.bLabelled).toBe(false);
  });

  it('a lopsided stand leaves the small share unlabelled', () => {
    const s = contributionSplit(10, 90);
    expect(s?.aFlex).toBeCloseTo(0.1, 3);
    expect(s?.aLabelled).toBe(false);
    expect(s?.bLabelled).toBe(true);
  });

  it('no runs between the pair means no bar', () => {
    expect(contributionSplit(0, 0)).toBeNull();
  });
});
