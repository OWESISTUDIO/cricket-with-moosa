import { describe, expect, it } from 'vitest';
import { chase, oversText, problemWith, replay } from '../src/engine/replay';
import { DEFAULT_RULES, type MatchEvent, type MatchSetup } from '../src/engine/types';

const team = (prefix: string, n = 11) => ({
  name: `Team ${prefix}`,
  short: prefix,
  players: Array.from({ length: n }, (_, i) => ({ id: `${prefix}${String(i + 1)}`, name: `${prefix} ${String(i + 1)}` })),
});

const setup = (over: Partial<MatchSetup> = {}): MatchSetup => ({
  id: 'm1',
  title: 'Test',
  teams: [team('A'), team('B')],
  overs: 2,
  battingFirst: 0,
  rules: DEFAULT_RULES,
  ...over,
});

const open: MatchEvent = { type: 'openers', striker: 'A1', nonStriker: 'A2', bowler: 'B1' };
const ball = (runs: number, more: Partial<Extract<MatchEvent, { type: 'ball' }>> = {}): MatchEvent => ({
  type: 'ball',
  runs,
  ...more,
});

/** Records events one by one, refusing any the engine says are impossible — like the screen does. */
function play(s: MatchSetup, events: MatchEvent[]) {
  const done: MatchEvent[] = [];
  for (const e of events) {
    const problem = problemWith(replay(s, done), e);
    if (problem) throw new Error(`${problem} at event ${String(done.length)}: ${JSON.stringify(e)}`);
    done.push(e);
  }
  return replay(s, done);
}

describe('runs and strike', () => {
  it('rotates strike on odd runs and at the end of the over', () => {
    const st = play(setup(), [open, ball(1), ball(2), ball(3), ball(0), ball(4, { boundary: true }), ball(1)]);
    const inn = st.current;
    expect(inn.runs).toBe(11);
    expect(oversText(inn.legalBalls)).toBe('1.0');
    // A1 hit 1 (A2 on strike), A2 hit 2, A2 hit 3 (A1 on strike), A1 0, A1 4, A1 1 → A2 strike, then over swap → A1.
    expect(inn.striker).toBe('A1');
    expect(inn.needs).toBe('bowler');
    expect(inn.batters.find((b) => b.player === 'A1')).toMatchObject({ runs: 6, balls: 4, fours: 1 });
  });

  it('does not cross on a boundary', () => {
    const st = play(setup(), [open, ball(4, { boundary: true })]);
    expect(st.current.striker).toBe('A1');
  });
});

describe('extras', () => {
  it('wide: penalty plus runs run, not a ball, all charged to the bowler', () => {
    const st = play(setup(), [open, ball(1, { extra: 'wide' })]);
    const inn = st.current;
    expect(inn.runs).toBe(2);
    expect(inn.extras.wide).toBe(2);
    expect(inn.legalBalls).toBe(0);
    expect(inn.striker).toBe('A2'); // ran one
    expect(inn.bowlers[0]).toMatchObject({ runs: 2, balls: 0, wides: 1 });
    expect(inn.batters.find((b) => b.player === 'A1')?.balls).toBe(0);
  });

  it('wide to the boundary: 5 wides, no legal ball, strike stays, batter untouched', () => {
    const st = play(setup(), [open, ball(4, { extra: 'wide' })]);
    const inn = st.current;
    expect(inn.runs).toBe(5);
    expect(inn.extras.wide).toBe(5);
    expect(inn.legalBalls).toBe(0);
    expect(inn.striker).toBe('A1'); // boundary: batters never crossed
    expect(inn.batters.find((b) => b.player === 'A1')).toMatchObject({ runs: 0, balls: 0, fours: 0 });
    expect(inn.bowlers[0]).toMatchObject({ runs: 5, balls: 0, wides: 1 });
    expect(inn.thisOver[0]).toMatchObject({ label: 'Wd+4', legal: false });
  });

  it('wide with runs run: strike follows the runs actually run', () => {
    // 1, 2, 3 run after the wide: totals 2, 3, 4 wides; cross on odd runs run only.
    const one = play(setup(), [open, ball(1, { extra: 'wide' })]).current;
    expect(one).toMatchObject({ runs: 2, striker: 'A2' });
    const two = play(setup(), [open, ball(2, { extra: 'wide' })]).current;
    expect(two).toMatchObject({ runs: 3, striker: 'A1' });
    const three = play(setup(), [open, ball(3, { extra: 'wide' })]).current;
    expect(three).toMatchObject({ runs: 4, striker: 'A2' });
    expect(three.extras.wide).toBe(4);
    expect(three.legalBalls).toBe(0);
  });

  it('a wide is never recorded as a boundary', () => {
    const base = replay(setup(), [open]);
    expect(problemWith(base, ball(4, { extra: 'wide', boundary: true }))).toMatch(/wide/);
    expect(problemWith(base, ball(4, { extra: 'wide' }))).toBeNull();
  });

  it('no-ball to the boundary off the bat: 5 total, batter gets the four', () => {
    const st = play(setup(), [open, ball(4, { extra: 'noball', boundary: true })]);
    const inn = st.current;
    expect(inn.runs).toBe(5);
    expect(inn.legalBalls).toBe(0);
    expect(inn.striker).toBe('A1');
    expect(inn.thisOver[0]).toMatchObject({ label: 'Nb+4', legal: false });
  });

  it('no-ball off the bat: batter scores and faces, bowler charged, next ball free hit', () => {
    const st = play(setup(), [open, ball(4, { extra: 'noball', boundary: true })]);
    const inn = st.current;
    expect(inn.runs).toBe(5);
    expect(inn.extras.noball).toBe(1);
    expect(inn.batters.find((b) => b.player === 'A1')).toMatchObject({ runs: 4, balls: 1, fours: 1 });
    expect(inn.bowlers[0]).toMatchObject({ runs: 5, noballs: 1, balls: 0 });
    expect(inn.freeHit).toBe(true);
  });

  it('byes off a no-ball go to byes and are not charged to the bowler', () => {
    const st = play(setup(), [open, ball(2, { extra: 'noball', noBallRunsFrom: 'bye' })]);
    const inn = st.current;
    expect(inn.runs).toBe(3);
    expect(inn.extras).toMatchObject({ noball: 1, bye: 2 });
    expect(inn.bowlers[0]?.runs).toBe(1);
    expect(inn.batters.find((b) => b.player === 'A1')).toMatchObject({ runs: 0, balls: 1 });
  });

  it('leg-byes count a ball for the batter and nothing for the bowler', () => {
    const st = play(setup(), [open, ball(1, { extra: 'legbye' })]);
    const inn = st.current;
    expect(inn.extras.legbye).toBe(1);
    expect(inn.legalBalls).toBe(1);
    expect(inn.bowlers[0]?.runs).toBe(0);
    expect(inn.batters.find((b) => b.player === 'A1')).toMatchObject({ runs: 0, balls: 1 });
  });

  it('free hit survives a wide and ends after a legal ball', () => {
    const st = play(setup(), [open, ball(0, { extra: 'noball' }), ball(0, { extra: 'wide' })]);
    expect(st.current.freeHit).toBe(true);
    const after = play(setup(), [open, ball(0, { extra: 'noball' }), ball(0)]);
    expect(after.current.freeHit).toBe(false);
  });
});

describe('wickets', () => {
  it('bowled credits the bowler and asks for a batter', () => {
    const st = play(setup(), [open, ball(0, { wicket: { kind: 'bowled', out: 'A1' } })]);
    const inn = st.current;
    expect(inn.wickets).toBe(1);
    expect(inn.bowlers[0]?.wickets).toBe(1);
    expect(inn.needs).toBe('batter');
    expect(inn.fallOfWickets[0]).toMatchObject({ wicket: 1, runs: 0, player: 'A1' });
  });

  it('run out is not the bowler\'s wicket, and can be the non-striker after crossing', () => {
    const st = play(setup(), [open, ball(1, { wicket: { kind: 'runout', out: 'A1', fielder: 'B5' } })]);
    const inn = st.current;
    expect(inn.runs).toBe(1);
    expect(inn.bowlers[0]?.wickets).toBe(0);
    // They crossed: A2 now on strike, A1 (out) was at the non-striker's end.
    expect(inn.striker).toBe('A2');
    expect(inn.nonStriker).toBeNull();
  });

  it('refuses impossible dismissals', () => {
    const base = replay(setup(), [open]);
    expect(problemWith(base, ball(0, { extra: 'wide', wicket: { kind: 'caught', out: 'A1' } }))).toMatch(/wide/);
    expect(problemWith(base, ball(0, { extra: 'noball', wicket: { kind: 'bowled', out: 'A1' } }))).toMatch(/no-ball/);
    expect(problemWith(base, ball(0, { wicket: { kind: 'caught', out: 'A2' } }))).toMatch(/striker/);
    const free = replay(setup(), [open, ball(0, { extra: 'noball' })]);
    expect(problemWith(free, ball(0, { wicket: { kind: 'caught', out: 'A1' } }))).toMatch(/free hit/);
    expect(problemWith(free, ball(0, { wicket: { kind: 'runout', out: 'A2' } }))).toBeNull();
  });

  it('stumped off a wide is allowed and goes to the bowler', () => {
    const st = play(setup(), [open, ball(0, { extra: 'wide', wicket: { kind: 'stumped', out: 'A1' } })]);
    expect(st.current.runs).toBe(1);
    expect(st.current.bowlers[0]?.wickets).toBe(1);
  });

  it('new batter can take strike or the other end', () => {
    const s = setup();
    const st = play(s, [open, ball(0, { wicket: { kind: 'bowled', out: 'A1' } }), { type: 'batter', player: 'A3', onStrike: true }]);
    expect(st.current.striker).toBe('A3');
    expect(st.current.nonStriker).toBe('A2');
  });
});

describe('overs and bowlers', () => {
  it('records a maiden and refuses the same bowler twice in a row', () => {
    const s = setup();
    const st = play(s, [open, ...Array.from({ length: 6 }, () => ball(0))]);
    expect(st.current.bowlers[0]?.maidens).toBe(1);
    expect(problemWith(st, { type: 'bowler', player: 'B1' })).toMatch(/two overs in a row/);
    expect(problemWith(st, { type: 'bowler', player: 'B2' })).toBeNull();
  });

  it('a wide on the sixth ball does not end the over', () => {
    const st = play(setup(), [open, ...Array.from({ length: 5 }, () => ball(0)), ball(0, { extra: 'wide' })]);
    expect(st.current.needs).toBeNull();
    expect(oversText(st.current.legalBalls)).toBe('0.5');
  });
});

describe('innings and result', () => {
  const six = (bowler: string): MatchEvent[] => [{ type: 'bowler', player: bowler }, ...Array.from({ length: 6 }, () => ball(1))];

  it('ends the first innings after the overs, sets the target, and the chase wins by wickets', () => {
    const s = setup();
    const events: MatchEvent[] = [open, ...Array.from({ length: 6 }, () => ball(1)), ...six('B2').slice(0)];
    let st = play(s, events);
    expect(st.innings).toHaveLength(2);
    expect(st.target).toBe(13);
    expect(st.current.needs).toBe('openers');
    st = play(s, [
      ...events,
      { type: 'openers', striker: 'B1', nonStriker: 'B2', bowler: 'A1' },
      ball(6, { boundary: true }),
      ball(6, { boundary: true }),
      ball(1),
    ]);
    expect(st.result).toEqual({ kind: 'won', winner: 1, by: 'wickets', margin: 10 });
    expect(problemWith(st, ball(0))).toMatch(/over/);
  });

  it('all out ends the innings; defending side wins by runs; a level score is a tie', () => {
    const s = setup({ teams: [team('A', 3), team('B', 3)], overs: 5 });
    const out = (p: string): MatchEvent => ball(0, { wicket: { kind: 'bowled', out: p } });
    const first: MatchEvent[] = [
      open,
      ball(4, { boundary: true }),
      out('A1'),
      { type: 'batter', player: 'A3', onStrike: true },
      out('A3'),
    ];
    let st = play(s, first);
    expect(st.innings[0]?.closed).toBe(true);
    expect(st.target).toBe(5);
    const second: MatchEvent[] = [{ type: 'openers', striker: 'B1', nonStriker: 'B2', bowler: 'A1' }, ball(2), out('B1'), { type: 'batter', player: 'B3', onStrike: true }, out('B3')];
    st = play(s, [...first, ...second]);
    expect(st.result).toEqual({ kind: 'won', winner: 0, by: 'runs', margin: 2 });
    const tied = play(s, [...first, { type: 'openers', striker: 'B1', nonStriker: 'B2', bowler: 'A1' }, ball(4, { boundary: true }), out('B1'), { type: 'batter', player: 'B3', onStrike: true }, out('B3')]);
    expect(tied.result).toEqual({ kind: 'tie' });
  });

  it('last man stands lets the final batter bat alone', () => {
    const s = setup({ teams: [team('A', 3), team('B', 3)], rules: { ...DEFAULT_RULES, lastManStands: true } });
    const st = play(s, [
      open,
      ball(0, { wicket: { kind: 'bowled', out: 'A1' } }),
      { type: 'batter', player: 'A3', onStrike: true },
      ball(0, { wicket: { kind: 'bowled', out: 'A3' } }),
    ]);
    expect(st.current.closed).toBe(false);
    expect(st.current.needs).toBeNull();
    expect(st.current.striker).toBe('A2');
  });

  it('chase shows runs and balls needed', () => {
    const s = setup();
    const first: MatchEvent[] = [open, ...Array.from({ length: 6 }, () => ball(1)), { type: 'bowler', player: 'B2' }, ...Array.from({ length: 6 }, () => ball(0))];
    const st = play(s, [...first, { type: 'openers', striker: 'B1', nonStriker: 'B2', bowler: 'A1' }, ball(2)]);
    expect(chase(st)).toEqual({ runs: 5, balls: 11, rate: (5 * 6) / 11 });
  });
});

describe('undo', () => {
  it('dropping the last event gives exactly the state before it', () => {
    const s = setup();
    const events: MatchEvent[] = [open, ball(1), ball(4, { boundary: true }), ball(0, { extra: 'noball' })];
    const before = replay(s, events.slice(0, -1));
    const after = replay(s, events);
    expect(after.current.runs).not.toBe(before.current.runs);
    expect(replay(s, events.slice(0, -1))).toEqual(before);
  });
});

describe('summary', () => {
  it('lists totals, batters and the result', async () => {
    const { summaryText } = await import('../src/engine/summary');
    const s = setup({ teams: [team('A', 3), team('B', 3)], overs: 5 });
    const out = (p: string): MatchEvent => ball(0, { wicket: { kind: 'bowled', out: p } });
    const st = play(s, [open, ball(4, { boundary: true }), out('A1'), { type: 'batter', player: 'A3', onStrike: true }, out('A3'),
      { type: 'openers', striker: 'B1', nonStriker: 'B2', bowler: 'A1' }, ball(6, { boundary: true })]);
    const text = summaryText(st, 'https://x/live/ABC');
    expect(text).toContain('Team A: 4/2');
    expect(text).toContain('Team B won by');
    expect(text).toContain('Live: https://x/live/ABC');
  });
});

describe('player stats', () => {
  it('adds up runs and wickets by name across matches', async () => {
    const { playerStats, battingAverage } = await import('../src/engine/stats');
    const s = setup();
    const one = play(s, [open, ball(4, { boundary: true }), ball(0, { wicket: { kind: 'bowled', out: 'A1' } })]);
    const two = play(s, [open, ball(6, { boundary: true })]);
    const a1 = playerStats([one, two]).find((p) => p.name === 'A 1');
    expect(a1).toMatchObject({ matches: 2, innings: 2, runs: 10, outs: 1, highest: 6, highestNotOut: true, sixes: 1, fours: 1 });
    expect(battingAverage(a1!)).toBe(10);
    const b1 = playerStats([one, two]).find((p) => p.name === 'B 1');
    expect(b1).toMatchObject({ wickets: 1, bestWickets: 1, bestRuns: 4 });
  });
});

describe('commentary', () => {
  it('names the batter and bowler, newest first', async () => {
    const { commentary } = await import('../src/engine/commentary');
    const st = play(setup(), [open, ball(1), ball(6, { boundary: true })]);
    const lines = commentary(st);
    expect(lines[0]?.kind).toBe('six');
    expect(lines[0]?.over).toBe('0.2');
    expect(lines[0]?.text).toMatch(/A 2|SIX|CHHAKKA|6/);
    expect(lines[1]?.text).toContain('A 1');
  });
});

describe('tournament', () => {
  it('round robin: every pair once, no team twice in a round', async () => {
    const { roundRobin } = await import('../src/engine/tournament');
    let n = 0;
    for (const count of [2, 3, 4, 5, 6]) {
      const ids = Array.from({ length: count }, (_, i) => `T${String(i)}`);
      const f = roundRobin(ids, () => String(n++));
      expect(f).toHaveLength((count * (count - 1)) / 2);
      const pairs = new Set(f.map((x) => [x.home, x.away].sort().join('-')));
      expect(pairs.size).toBe(f.length);
      for (const r of new Set(f.map((x) => x.round))) {
        const teams = f.filter((x) => x.round === r).flatMap((x) => [x.home, x.away]);
        expect(new Set(teams).size).toBe(teams.length);
      }
    }
  });

  it('points and NRR come from the linked match', async () => {
    const { pointsTable } = await import('../src/engine/tournament');
    const s = setup({ overs: 1 });
    const first: MatchEvent[] = [open, ...Array.from({ length: 6 }, () => ball(1))];
    const st = play(s, [...first, { type: 'openers', striker: 'B1', nonStriker: 'B2', bowler: 'A1' }, ball(6, { boundary: true }), ball(1)]);
    const t = {
      id: 't', name: 'Cup', overs: 1, createdAt: 0,
      teams: [{ id: 'x', name: 'Team A', short: 'X' }, { id: 'y', name: 'Team B', short: 'Y' }],
      fixtures: [{ id: 'f', round: 1, home: 'x', away: 'y', matchId: 'm' }],
    };
    const table = pointsTable(t, () => st);
    expect(table[0]).toMatchObject({ team: { id: 'y' }, won: 1, points: 2, played: 1 });
    expect(table[1]).toMatchObject({ team: { id: 'x' }, lost: 1, points: 0 });
    // Y scored 7 off 2 balls (21 rpo), conceded 6 off 6 (6 rpo) → +15.
    expect(table[0]?.nrr).toBeCloseTo(15, 5);
  });
});
