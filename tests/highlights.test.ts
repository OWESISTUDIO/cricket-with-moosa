import { describe, expect, it } from 'vitest';
import { highlights, highlightsText } from '../src/engine/highlights';
import { problemWith, replay } from '../src/engine/replay';
import { DEFAULT_RULES, type MatchEvent, type MatchSetup } from '../src/engine/types';

const team = (p: string) => ({
  name: `Team ${p}`,
  short: p,
  players: Array.from({ length: 11 }, (_, i) => ({ id: `${p}${String(i + 1)}`, name: `${p} ${String(i + 1)}` })),
});
const setup: MatchSetup = { id: 'm', title: 'T', teams: [team('A'), team('B')], overs: 20, battingFirst: 0, rules: DEFAULT_RULES };
const odi: MatchSetup = { ...setup, overs: 50 };
const six: MatchEvent = { type: 'ball', runs: 6, boundary: true };
const four: MatchEvent = { type: 'ball', runs: 4, boundary: true };

/** Plays events, adding a new bowler whenever the engine asks, so tests read like scoring. */
function play(events: MatchEvent[], s: MatchSetup = setup): MatchEvent[] {
  const done: MatchEvent[] = [];
  let bowler = 1;
  for (const e of events) {
    const st = replay(s, done);
    if (st.current.needs === 'bowler') {
      bowler = (bowler % 10) + 1;
      done.push({ type: 'bowler', player: `B${String(bowler)}` });
    }
    const problem = problemWith(replay(s, done), e);
    if (problem) throw new Error(`${problem}: ${JSON.stringify(e)}`);
    done.push(e);
  }
  return done;
}

describe('highlights', () => {
  it('finds boundaries, a fifty from the real scorecard (no-ball off the bat included) and a wicket', () => {
    const events = play([
      { type: 'openers', striker: 'A1', nonStriker: 'A2', bowler: 'B1' },
      six, six, six, six, six, { type: 'ball', runs: 1 }, // 31, A1 back on strike after the over
      six, six, four, // 47
      { type: 'ball', runs: 4, boundary: true, extra: 'noball', noBallRunsFrom: 'bat' }, // 51 on a no-ball
      { type: 'ball', runs: 0 }, // the free hit
      { type: 'ball', runs: 0, wicket: { kind: 'bowled', out: 'A1' } },
    ]);
    const m = highlights(setup, events);
    expect(m.filter((x) => x.kind === 'six')).toHaveLength(7);
    // Issue 14: the no-ball four is a four in highlights too.
    expect(m.filter((x) => x.kind === 'four')).toHaveLength(2);
    const fifty = m.find((x) => x.kind === 'fifty');
    expect(fifty?.text).toContain('A 1 reaches 50: 51');
    expect(m.findIndex((x) => x.kind === 'fifty')).toBe(m.map((x) => x.kind).lastIndexOf('four') + 1);
    const w = m.find((x) => x.kind === 'wicket');
    expect(w?.text).toContain('A 1 out (51)');
    expect(w?.over).toBe('1.5');
  });

  it('a short text puts the big moments first but keeps match order', () => {
    const events = play([{ type: 'openers', striker: 'A1', nonStriker: 'A2', bowler: 'B1' }, four, six, { type: 'ball', runs: 0, wicket: { kind: 'bowled', out: 'A1' } }]);
    const text = highlightsText(setup, highlights(setup, events), 2);
    expect(text.split('\n')).toEqual(['*Team A vs Team B — Highlights*', expect.stringContaining('six'), expect.stringContaining('out')]);
  });

  it('a retirement is not a wicket moment for the bowler', () => {
    const events = play([
      { type: 'openers', striker: 'A1', nonStriker: 'A2', bowler: 'B1' },
      { type: 'ball', runs: 1 },
      { type: 'ball', runs: 0, wicket: { kind: 'retired', out: 'A2' } },
      { type: 'batter', player: 'A3', onStrike: true },
      { type: 'ball', runs: 0, wicket: { kind: 'bowled', out: 'A3' } },
    ]);
    const m = highlights(setup, events);
    const wickets = m.filter((x) => x.kind === 'wicket');
    expect(wickets).toHaveLength(1);
    expect(wickets[0]?.text).toContain('A 3 out');
    expect(wickets[0]?.text).not.toContain('A 2');
  });
});

describe('highlights over a full innings', () => {
  const one: MatchEvent = { type: 'ball', runs: 1 };
  const events = play(
    [{ type: 'openers', striker: 'A1', nonStriker: 'A2', bowler: 'B1' }, ...Array.from({ length: 300 }, () => one)],
    odi,
  );

  it('sees the ball that ends the first innings (it also opens the second)', () => {
    const m = highlights(odi, events);
    const end = m.find((x) => x.kind === 'innings');
    expect(end).toMatchObject({ innings: 0, over: '50.0' });
    expect(end?.text).toContain('Team A: 300/0');
    expect(m.filter((x) => x.kind === 'hundred').length).toBe(2);
  });

  it('a 50-over innings takes one quick pass', () => {
    highlights(odi, events);
    const t = performance.now();
    highlights(odi, events);
    expect(performance.now() - t).toBeLessThan(150);
  });
});
