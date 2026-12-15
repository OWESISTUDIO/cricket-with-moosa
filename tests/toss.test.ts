import { describe, expect, it } from 'vitest';
import { randomWinner, tossPending } from '../src/engine/toss';
import { DEFAULT_RULES, type MatchSetup } from '../src/engine/types';

const setup = (over: Partial<MatchSetup> = {}): MatchSetup => ({
  id: 'm',
  title: 'Friendly',
  teams: [
    { name: 'Alpha XI', short: 'ALP', players: [] },
    { name: 'Beta CC', short: 'BET', players: [] },
  ],
  overs: 20,
  battingFirst: 0,
  rules: DEFAULT_RULES,
  ...over,
});

describe('tossPending — the start gate', () => {
  it('offers the toss to a fresh, unstarted match with no toss', () => {
    expect(tossPending(setup(), undefined, 0)).toBe(true);
    expect(tossPending(setup(), null, 0)).toBe(true);
  });

  it('never offers it once a toss is recorded', () => {
    expect(tossPending(setup({ toss: { winner: 1, chose: 'bowl' } }), undefined, 0)).toBe(false);
  });

  it('never drags an already-started match back into a toss', () => {
    expect(tossPending(setup(), Date.now(), 0)).toBe(false);
  });

  it('never offers it once play exists, even without a start stamp', () => {
    expect(tossPending(setup(), undefined, 1)).toBe(false);
    expect(tossPending(setup(), undefined, 12)).toBe(false);
  });
});

describe('randomWinner — a fair coin, no call', () => {
  it('splits the roll range between the two teams', () => {
    expect(randomWinner(0)).toBe(0);
    expect(randomWinner(0.4999)).toBe(0);
    expect(randomWinner(0.5)).toBe(1);
    expect(randomWinner(0.9999)).toBe(1);
  });

  it('splits evenly over the roll range', () => {
    let wins = 0;
    for (let i = 0; i < 1000; i++) if (randomWinner(i / 1000) === 0) wins++;
    expect(wins).toBe(500);
  });
});
