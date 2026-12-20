import { describe, expect, it, vi } from 'vitest';
import { endOfOverData } from '../src/engine/overSummary';
import { problemWith, replay } from '../src/engine/replay';
import { seriesFixtures, seriesScore, type Tournament } from '../src/engine/tournament';
import { DEFAULT_RULES, type MatchEvent, type MatchSetup, type MatchState } from '../src/engine/types';
import { winProbability } from '../src/engine/winProb';
import { teamSheetData } from '../src/poster/posterData';
import type { StoredMatch } from '../src/store/matches';

vi.mock('react-native', () => ({
  Platform: { OS: 'android', select: (o: Record<string, unknown>) => o.android ?? o.default },
  StyleSheet: { create: (s: unknown) => s, hairlineWidth: 1 },
  View: 'View',
  Text: 'Text',
  Image: 'Image',
  Pressable: 'Pressable',
}));

const team = (p: string) => ({
  name: `Team ${p}`,
  short: p,
  players: Array.from({ length: 11 }, (_, i) => ({ id: `${p}${String(i + 1)}`, name: `${p} ${String(i + 1)}` })),
});
const ball = (runs: number, more: Partial<Extract<MatchEvent, { type: 'ball' }>> = {}): MatchEvent => ({ type: 'ball', runs, ...more });

function play(s: MatchSetup, events: MatchEvent[]): MatchState {
  const done: MatchEvent[] = [];
  for (const e of events) {
    const p = problemWith(replay(s, done), e);
    if (p) throw new Error(`${p} @${String(done.length)} ${JSON.stringify(e)}`);
    done.push(e);
  }
  return replay(s, done);
}

const mk = (over: Partial<MatchSetup> = {}): MatchSetup => ({ id: 'm', title: 'T', teams: [team('A'), team('B')], overs: 5, battingFirst: 0, rules: DEFAULT_RULES, ...over });

/** n singles in a row. */
const singles = (n: number): MatchEvent[] => Array.from({ length: n }, () => ball(1));

/** Insert a bowler choice at every over boundary (the engine asks for one): overs alternate A2, A1, A2… after the openers' A1. */
const withBowlers = (events: MatchEvent[]): MatchEvent[] => {
  const out: MatchEvent[] = [];
  let bowled = 0;
  for (const e of events) {
    if (e.type === 'ball') {
      if (bowled > 0 && bowled % 6 === 0) out.push({ type: 'bowler', player: bowled % 12 === 6 ? 'A2' : 'A1' });
      bowled++;
    }
    out.push(e);
  }
  return out;
};
/** An over of six singles with a bowler change at its start (after the first). */
const overOfSingles = (bowler: string, first = false): MatchEvent[] => [...(first ? [] : [{ type: 'bowler', player: bowler } as MatchEvent]), ...singles(6)];

describe('win probability (item 17)', () => {
  it('is null before a chase and in the first innings', () => {
    const first = play(mk(), [{ type: 'openers', striker: 'A1', nonStriker: 'A2', bowler: 'B1' }, ...singles(6)]);
    expect(winProbability(first)).toBeNull();
  });

  it('a dead-cert chase reads in the high nineties', () => {
    // A makes 30 off 30 (5 overs). B is 29/0 off 6: 2 needed off 24.
    const st = play(mk(), [
      { type: 'openers', striker: 'A1', nonStriker: 'A2', bowler: 'B1' },
      ...overOfSingles('B1', true), ...overOfSingles('B2'), ...overOfSingles('B1'), ...overOfSingles('B2'), ...overOfSingles('B1'),
      { type: 'openers', striker: 'B1', nonStriker: 'B2', bowler: 'A1' },
      ball(6, { boundary: true }), ball(6, { boundary: true }), ball(6, { boundary: true }), ball(6, { boundary: true }), ball(4, { boundary: true }), ball(1),
    ]);
    const wp = winProbability(st);
    expect(wp).not.toBeNull();
    expect(wp?.batting).toBeGreaterThanOrEqual(95);
    expect((wp?.batting ?? 0) + (wp?.bowling ?? 0)).toBe(100);
  });

  it('an impossible chase reads at the floor', () => {
    // A makes 30. B crawls to 5/9 off 29 balls: 26 needed off 1 with one wicket left.
    // Wickets fall on the striker: B1 first, then each incoming batter in turn.
    const fall = ['B1', 'B3', 'B4', 'B5', 'B6', 'B7', 'B8', 'B9', 'B10'];
    const nextIn = ['B3', 'B4', 'B5', 'B6', 'B7', 'B8', 'B9', 'B10', 'B11'];
    const wickets: MatchEvent[] = [];
    for (let i = 0; i < 9; i++) {
      wickets.push(ball(0, { wicket: { kind: 'bowled', out: fall[i] } }));
      wickets.push({ type: 'batter', player: nextIn[i], onStrike: true });
    }
    const st = play(mk(), [
      { type: 'openers', striker: 'A1', nonStriker: 'A2', bowler: 'B1' },
      ...overOfSingles('B1', true), ...overOfSingles('B2'), ...overOfSingles('B1'), ...overOfSingles('B2'), ...overOfSingles('B1'),
      { type: 'openers', striker: 'B1', nonStriker: 'B2', bowler: 'A1' },
      ...withBowlers([...wickets, ...singles(5), ...Array.from({ length: 15 }, () => ball(0))]),
    ]);
    const wp = winProbability(st);
    expect(wp).not.toBeNull();
    expect(wp?.batting).toBeLessThanOrEqual(3);
  });

  it('an even chase reads near fifty', () => {
    // 10-over match: A makes 60 off 60. B is 30/2 off 30: needs 31 off 30 at the same rate.
    const st = play(mk({ overs: 10 }), [
      { type: 'openers', striker: 'A1', nonStriker: 'A2', bowler: 'B1' },
      ...Array.from({ length: 10 }, (_, o) => overOfSingles(o % 2 ? 'B2' : 'B1', o === 0)).flat(),
      { type: 'openers', striker: 'B1', nonStriker: 'B2', bowler: 'A1' },
      ...Array.from({ length: 5 }, (_, o) => overOfSingles(o % 2 ? 'A2' : 'A1', o === 0)).flat(),
    ]);
    const wp = winProbability(st);
    expect(wp).not.toBeNull();
    expect(wp?.batting).toBeGreaterThanOrEqual(35);
    expect(wp?.batting).toBeLessThanOrEqual(65);
  });
});

describe('series (item 16)', () => {
  const mkSeries = (count: number): Tournament => {
    let n = 0;
    const teams = [
      { id: 'ta', name: 'Team A', short: 'A' },
      { id: 'tb', name: 'Team B', short: 'B' },
    ];
    return { id: 's', name: 'Series', overs: 1, teams, fixtures: seriesFixtures('ta', 'tb', count, () => `fx${String(++n)}`), createdAt: 0, kind: 'series' };
  };
  const resultState = (winner: 0 | 1): MatchState =>
    play(mk({ overs: 1 }), [
      { type: 'openers', striker: 'A1', nonStriker: 'A2', bowler: 'B1' },
      ...(winner === 0 ? [ball(6, { boundary: true }), ...singles(0), ball(0), ball(0), ball(0), ball(0), ball(0)] : singles(6)),
      { type: 'openers', striker: 'B1', nonStriker: 'B2', bowler: 'A1' },
      ...(winner === 1 ? [ball(6, { boundary: true }), ball(6, { boundary: true })] : [ball(0), ball(0), ball(0), ball(0), ball(0), ball(0)]),
    ]);

  it('fixtures alternate home and away, rounds are match numbers', () => {
    const t = mkSeries(3);
    expect(t.fixtures.map((f) => [f.home, f.away, f.round])).toEqual([
      ['ta', 'tb', 1],
      ['tb', 'ta', 2],
      ['ta', 'tb', 3],
    ]);
  });

  it('tracks the score and only settles when decided or done', () => {
    const t = mkSeries(3);
    const states = new Map<string, MatchState>();
    const matchOf = (id: string) => states.get(id);
    t.fixtures.forEach((f, i) => (f.matchId = `m${String(i)}`));
    states.set('m0', resultState(0)); // A wins (A batted first, won)
    let s = seriesScore(t, matchOf);
    expect(s.wins).toEqual([1, 0]);
    expect(s.winner).toBeNull();
    expect(s.remaining).toBe(2);
    states.set('m1', resultState(1)); // fixture 2: B home; state winner index refers to setup teams (A=0,B=1) — B wins
    s = seriesScore(t, matchOf);
    expect(s.wins).toEqual([1, 1]);
    states.set('m2', resultState(0));
    s = seriesScore(t, matchOf);
    expect(s.wins).toEqual([2, 1]);
    expect(s.complete).toBe(true);
    expect(s.winner).toBe('ta');
  });

  it('a side that cannot be caught wins the series early', () => {
    const t = mkSeries(5);
    const states = new Map<string, MatchState>();
    const matchOf = (id: string) => states.get(id);
    t.fixtures.forEach((f, i) => (f.matchId = `m${String(i)}`));
    states.set('m0', resultState(0));
    states.set('m1', resultState(0));
    states.set('m2', resultState(0));
    const s = seriesScore(t, matchOf);
    expect(s.wins).toEqual([3, 0]);
    expect(s.remaining).toBe(2);
    expect(s.winner).toBe('ta');
    expect(s.complete).toBe(false);
  });
});

describe('team sheet data (item 15)', () => {
  const stored = (squads?: [string[], string[]]): StoredMatch => ({
    setup: mk({ overs: 20 }),
    events: [],
    liveCode: 'ABC123',
    designId: 'broadcast',
    teamColours: ['#D62828', '#1D8A99'],
    createdAt: 0,
    updatedAt: 0,
    ...(squads ? { squads } : {}),
  });

  it('shows the full roster for a side with no pick, and the pick (in order) for one with', () => {
    const d = teamSheetData(stored([['A3', 'A1', 'A2'], []]));
    expect(d.sides[0].picked).toBe(true);
    expect(d.sides[0].players).toEqual(['A 3', 'A 1', 'A 2']);
    expect(d.sides[1].picked).toBe(false);
    expect(d.sides[1].players).toHaveLength(11);
  });

  it('never truncates a pick to eleven — fourteen picked is fourteen listed', () => {
    const big = { ...team('A'), players: Array.from({ length: 15 }, (_, i) => ({ id: `A${String(i + 1)}`, name: `A ${String(i + 1)}` })) };
    const m = stored([big.players.slice(0, 14).map((p) => p.id), []]);
    m.setup = { ...m.setup, teams: [big, team('B')] };
    const d = teamSheetData(m);
    expect(d.sides[0].players).toHaveLength(14);
  });
});

describe('end-of-over data (item 19)', () => {
  it('reads the just-completed over: runs, bowler, pair, situation', () => {
    const st = play(mk(), [
      { type: 'openers', striker: 'A1', nonStriker: 'A2', bowler: 'B1' },
      ball(4, { boundary: true }), ball(1), ball(6, { boundary: true }), ball(0), ball(2), ball(1),
    ]);
    const d = endOfOverData(st);
    expect(d).not.toBeNull();
    expect(d?.overNumber).toBe(1);
    expect(d?.runs).toBe(14);
    expect(d?.wickets).toBe(0);
    expect(d?.bowlerName).toBe('B 1');
    expect(d?.bowlerOver).toBe('0-14');
    expect(d?.situation).toContain('CRR');
  });

  it('is null before any over completes, and counts a wicket over', () => {
    const early = play(mk(), [{ type: 'openers', striker: 'A1', nonStriker: 'A2', bowler: 'B1' }, ball(1), ball(2)]);
    expect(endOfOverData(early)).toBeNull();
    const st = play(mk(), [
      { type: 'openers', striker: 'A1', nonStriker: 'A2', bowler: 'B1' },
      ball(0, { wicket: { kind: 'bowled', out: 'A1' } }),
      { type: 'batter', player: 'A3', onStrike: true },
      ball(4, { boundary: true }), ball(0), ball(0), ball(0), ball(0),
    ]);
    const d = endOfOverData(st);
    expect(d?.wickets).toBe(1);
    expect(d?.runs).toBe(4);
    expect(d?.batsmen.join(' ')).toContain('A 3');
  });

  it('bowler figures exclude byes/leg-byes and run-outs, include wide/no-ball penalties', () => {
    const st = play(mk(), [
      { type: 'openers', striker: 'A1', nonStriker: 'A2', bowler: 'B1' },
      ball(2, { extra: 'bye' }), // team +2, bowler +0
      ball(1, { extra: 'legbye' }), // team +1, bowler +0, cross to A2
      ball(0, { extra: 'wide' }), // team +1, bowler +1
      ball(2, { extra: 'noball' }), // team +3, bowler +3 (bat runs + penalty)
      ball(1, { wicket: { kind: 'runout', out: 'A2' } }), // team +1, bowler +1, not his wicket
      { type: 'batter', player: 'A3', onStrike: false },
      ball(0, { wicket: { kind: 'bowled', out: 'A1' } }), // bowler's wicket
      { type: 'batter', player: 'A4', onStrike: true },
      ball(4, { boundary: true }),
      ball(0),
    ]);
    const d = endOfOverData(st);
    // The over's team story is unchanged: 12 runs, 2 wickets.
    expect(d?.runs).toBe(12);
    expect(d?.wickets).toBe(2);
    // The bowler's own figures: 1 wicket (bowled only), 9 runs
    // (wide 1 + no-ball 3 + run-out ball 1 + four 4; no byes/leg-byes).
    expect(d?.bowlerOver).toBe('1-9');
  });
});
