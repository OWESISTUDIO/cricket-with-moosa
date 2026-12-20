import { describe, expect, it, vi } from 'vitest';
import { youTubeViewers } from '../src/accounts/youtubeApi';
import { applyCut, parScore, resourcePct } from '../src/engine/dls';
import { chase, problemWith, replay } from '../src/engine/replay';
import { isThriller } from '../src/engine/thriller';
import { winProbability } from '../src/engine/winProb';
import { summaryText } from '../src/engine/summary';
import { DEFAULT_RULES, type MatchEvent, type MatchSetup, type MatchState } from '../src/engine/types';

// summaryText reads the live link builder, which reads Platform.
vi.mock('react-native', () => ({ Platform: { OS: 'android' } }));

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

const mk = (over: Partial<MatchSetup> = {}): MatchSetup => ({ id: 'm', title: 'T', teams: [team('A'), team('B')], overs: 1, battingFirst: 0, rules: DEFAULT_RULES, ...over });

/** A one-over match tied at 6: A makes 6, B makes 6. */
const tiedEvents: MatchEvent[] = [
  { type: 'openers', striker: 'A1', nonStriker: 'A2', bowler: 'B1' },
  ball(6, { boundary: true }), ball(0), ball(0), ball(0), ball(0), ball(0),
  { type: 'openers', striker: 'B1', nonStriker: 'B2', bowler: 'A1' },
  ball(6, { boundary: true }), ball(0), ball(0), ball(0), ball(0), ball(0),
];

describe('super over', () => {
  it('a tied match has no winner until the super over settles it', () => {
    const tied = play(mk(), tiedEvents);
    expect(tied.result).toEqual({ kind: 'tie' });
    expect(problemWith(tied, { type: 'super-over' })).toBeNull();
    // B batted second, so B bats first in the super over and makes 8; A makes 4.
    const done = play(mk(), [
      ...tiedEvents,
      { type: 'super-over' },
      { type: 'openers', striker: 'B1', nonStriker: 'B2', bowler: 'A1' },
      ball(4, { boundary: true }), ball(4, { boundary: true }), ball(0), ball(0), ball(0), ball(0),
      { type: 'openers', striker: 'A1', nonStriker: 'A2', bowler: 'B1' },
      ball(4, { boundary: true }), ball(0), ball(0), ball(0), ball(0), ball(0),
    ]);
    expect(done.innings).toHaveLength(4);
    expect(done.innings[2]?.superOver).toBe(true);
    expect(done.innings[2]?.batting).toBe(1);
    expect(done.result).toEqual({ kind: 'won', winner: 1, by: 'runs', margin: 4, superOver: true });
    expect(summaryText(done)).toContain('Match tied — Team B won the Super Over');
  });

  it('a super over innings ends at two wickets, and a tied super over can be replayed', () => {
    const once = play(mk(), [
      ...tiedEvents,
      { type: 'super-over' },
      { type: 'openers', striker: 'B1', nonStriker: 'B2', bowler: 'A1' },
      ball(2),
      ball(0, { wicket: { kind: 'bowled', out: 'B1' } }),
      { type: 'batter', player: 'B3', onStrike: true },
      ball(0, { wicket: { kind: 'bowled', out: 'B3' } }),
      // Two wickets: the super over innings is over at 2 runs, balls to spare.
      { type: 'openers', striker: 'A1', nonStriker: 'A2', bowler: 'B1' },
      ball(1), ball(1), ball(0), ball(0), ball(0), ball(0),
    ]);
    expect(once.innings[2]?.closed).toBe(true);
    expect(once.innings[2]?.runs).toBe(2);
    expect(once.result).toEqual({ kind: 'tie' });
    // And another super over may follow the tied one.
    expect(problemWith(once, { type: 'super-over' })).toBeNull();
    const twice = play(mk(), [
      ...tiedEvents,
      { type: 'super-over' },
      { type: 'openers', striker: 'B1', nonStriker: 'B2', bowler: 'A1' },
      ball(2),
      ball(0, { wicket: { kind: 'bowled', out: 'B1' } }),
      { type: 'batter', player: 'B3', onStrike: true },
      ball(0, { wicket: { kind: 'bowled', out: 'B3' } }),
      { type: 'openers', striker: 'A1', nonStriker: 'A2', bowler: 'B1' },
      ball(1), ball(1), ball(0), ball(0), ball(0), ball(0),
      { type: 'super-over' },
      { type: 'openers', striker: 'B1', nonStriker: 'B2', bowler: 'A1' },
      ball(6, { boundary: true }), ball(0), ball(0), ball(0), ball(0), ball(0),
      { type: 'openers', striker: 'A1', nonStriker: 'A2', bowler: 'B1' },
      ball(0), ball(0), ball(0), ball(0), ball(0), ball(0),
    ]);
    expect(twice.innings).toHaveLength(6);
    expect(twice.result).toEqual({ kind: 'won', winner: 1, by: 'runs', margin: 6, superOver: true });
  });

  it('a super over in a 20-over match is one over: need, RRR, thriller and win prob use 6 balls', () => {
    // Tied at 10 each (innings ended early), B make 10 in the Super Over,
    // A dot the first ball of theirs: 11 needed off 5, not off 119.
    const st = play(mk({ overs: 20 }), [
      { type: 'openers', striker: 'A1', nonStriker: 'A2', bowler: 'B1' },
      ball(6, { boundary: true }), ball(4, { boundary: true }), { type: 'end-innings', reason: 'declared' },
      { type: 'openers', striker: 'B1', nonStriker: 'B2', bowler: 'A1' },
      ball(6, { boundary: true }), ball(4, { boundary: true }), { type: 'end-innings', reason: 'declared' },
      { type: 'super-over' },
      { type: 'openers', striker: 'B1', nonStriker: 'B2', bowler: 'A1' },
      ball(6, { boundary: true }), ball(4, { boundary: true }), ball(0), ball(0), ball(0), ball(0),
      { type: 'openers', striker: 'A1', nonStriker: 'A2', bowler: 'B1' },
      ball(0),
    ]);
    expect(st.target).toBe(11);
    expect(chase(st)).toEqual({ runs: 11, balls: 5, rate: 13.2 });
    expect(isThriller(st)).toBe(true);
    expect(winProbability(st)?.batting).toBeLessThan(50);
  });

  it('a super over is refused on a match that is not tied', () => {
    const won = play(mk(), [
      { type: 'openers', striker: 'A1', nonStriker: 'A2', bowler: 'B1' },
      ball(6, { boundary: true }), ball(0), ball(0), ball(0), ball(0), ball(0),
      { type: 'openers', striker: 'B1', nonStriker: 'B2', bowler: 'A1' },
      ball(0), ball(0), ball(0), ball(0), ball(0), ball(0),
    ]);
    expect(won.result?.kind).toBe('won');
    expect(problemWith(won, { type: 'super-over' })).toMatch(/tied/);
  });
});

describe('rain: the simplified DLS-style model', () => {
  it('resource: full overs and no wickets is 100%; wickets bend it down', () => {
    expect(resourcePct(20, 0, 20)).toBe(100);
    expect(resourcePct(10, 0, 20)).toBe(50);
    expect(resourcePct(10, 5, 20)).toBeCloseTo(50 * Math.sqrt(0.5), 5);
    expect(resourcePct(0, 0, 20)).toBe(0);
  });

  it('a 20-over chase cut to 10 before it starts: the target scales by the overs', () => {
    // First innings 160. The chase loses half its overs with all wickets in
    // hand: resource 100 → 50, target = floor(160 × 0.5) + 1 = 81.
    const cut = applyCut({ firstRuns: 160, fromOvers: 20, toOvers: 10, ballsBowled: 0, wicketsLost: 0, ballsPerOver: 6 });
    expect(cut.team2Resource).toBeCloseTo(50, 5);
    expect(cut.target).toBe(81);
  });

  it('a mid-chase cut costs less with wickets down, and a second cut compounds', () => {
    // 180 to chase in 20. After 10 overs (60 balls) at 90/2 the match is cut
    // to 15 overs total: overs left fall 10 → 5 at 2 wickets down.
    const first = applyCut({ firstRuns: 180, fromOvers: 20, toOvers: 15, ballsBowled: 60, wicketsLost: 2, ballsPerOver: 6 });
    const destroyed = resourcePct(10, 2, 20) - resourcePct(5, 2, 20);
    expect(first.team2Resource).toBeCloseTo(100 - destroyed, 5);
    expect(first.target).toBe(Math.floor((180 * first.team2Resource) / 100) + 1);
    // Cut again, 15 → 12, at 72 balls and 3 wickets: only this cut's loss comes off.
    const second = applyCut({
      firstRuns: 180,
      fromOvers: 15,
      toOvers: 12,
      ballsBowled: 72,
      wicketsLost: 3,
      ballsPerOver: 6,
      prior: { innings1Overs: 20, team2Resource: first.team2Resource },
    });
    const destroyed2 = resourcePct(3, 3, 20) - resourcePct(0, 3, 20);
    expect(second.team2Resource).toBeCloseTo(first.team2Resource - destroyed2, 5);
    expect(second.target).toBeLessThan(first.target);
  });

  it('the revised target decides the match in the engine', () => {
    // A makes 12 in its over. Rain cuts the chase: targetOverride 7 (as
    // setOvers would store it). B reaches 7 and wins; at 6 the match is tied.
    const s = mk({ targetOverride: 7 });
    const won = play(s, [
      { type: 'openers', striker: 'A1', nonStriker: 'A2', bowler: 'B1' },
      ball(6, { boundary: true }), ball(6, { boundary: true }), ball(0), ball(0), ball(0), ball(0),
      { type: 'openers', striker: 'B1', nonStriker: 'B2', bowler: 'A1' },
      ball(4, { boundary: true }), ball(2), ball(1),
    ]);
    expect(won.target).toBe(7);
    expect(won.result).toEqual({ kind: 'won', winner: 1, by: 'wickets', margin: 10 });
    const tied = play(s, [
      { type: 'openers', striker: 'A1', nonStriker: 'A2', bowler: 'B1' },
      ball(6, { boundary: true }), ball(6, { boundary: true }), ball(0), ball(0), ball(0), ball(0),
      { type: 'openers', striker: 'B1', nonStriker: 'B2', bowler: 'A1' },
      ball(6, { boundary: true }), ball(0), ball(0), ball(0), ball(0), ball(0),
    ]);
    expect(tied.result).toEqual({ kind: 'tie' });
  });

  it('a cut chase replays honestly: the first innings keeps its own overs', () => {
    // Played as a 2-over match: A makes 24 off 12 balls. Rain then cuts the
    // chase to 1 over with a revised target of 13 — the setup setOvers stores.
    const events: MatchEvent[] = [
      { type: 'openers', striker: 'A1', nonStriker: 'A2', bowler: 'B1' },
      ball(4, { boundary: true }), ball(4, { boundary: true }), ball(4, { boundary: true }), ball(4, { boundary: true }), ball(4, { boundary: true }), ball(4, { boundary: true }),
      { type: 'bowler', player: 'B2' },
      ball(0), ball(0), ball(0), ball(0), ball(0), ball(0),
      { type: 'openers', striker: 'B1', nonStriker: 'B2', bowler: 'A1' },
      ball(6, { boundary: true }), ball(6, { boundary: true }), ball(1),
    ];
    const cut = mk({ overs: 1, targetOverride: 13, dls: { innings1Overs: 2, team2Resource: 50 } });
    const st = play(cut, events);
    expect(st.innings[0]?.legalBalls).toBe(12);
    expect(st.innings[0]?.runs).toBe(24);
    expect(st.result).toEqual({ kind: 'won', winner: 1, by: 'wickets', margin: 10 });
  });

  it('par score: level at the start, the full score at the end, ahead of the rate mid-chase when wickets are kept', () => {
    // One innings of singles and dots, bowlers alternating overs as the engine requires.
    const innings = (bat: 'A' | 'B', bowl: 'A' | 'B', balls: number[]): MatchEvent[] => {
      const ev: MatchEvent[] = [{ type: 'openers', striker: `${bat}1`, nonStriker: `${bat}2`, bowler: `${bowl}1` }];
      let b = 1;
      balls.forEach((r, i) => {
        if (i > 0 && i % 6 === 0) {
          b = b === 1 ? 2 : 1;
          ev.push({ type: 'bowler', player: `${bowl}${String(b)}` });
        }
        ev.push(ball(r));
      });
      return ev;
    };
    // 20-over match, first innings 100 (100 singles, 20 dots). Chase at 10
    // overs, 50/0: exactly half the chase's resource used, wickets in hand → par 50.
    const base = mk({ overs: 20 });
    const first = innings('A', 'B', [...Array(100).fill(1), ...Array(20).fill(0)]);
    const chase = innings('B', 'A', [...Array(50).fill(1), ...Array(10).fill(0)]);
    const st = play(base, [...first, ...chase]);
    expect(st.innings[0]?.runs).toBe(100);
    expect(st.innings[1]?.runs).toBe(50);
    expect(parScore(st)).toBe(50);
    // Nothing bowled yet in the chase: no par.
    const fresh = play(base, [...first, { type: 'openers', striker: 'B1', nonStriker: 'B2', bowler: 'A1' }]);
    expect(parScore(fresh)).toBeNull();
  });

  it('par score after an overs cut: a level chase is level, not 40 behind', () => {
    // 20-over match, A make 160. Rain cuts the chase to 10 overs before it
    // starts: resource 50%, revised target 81 (applyCut). B reach 40/0 off
    // 5 overs — exactly half the revised chase, so par is 40, not the 80
    // the uncut 160 would imply.
    const cut = applyCut({ firstRuns: 160, fromOvers: 20, toOvers: 10, ballsBowled: 0, wicketsLost: 0, ballsPerOver: 6 });
    const s = mk({ overs: 10, targetOverride: cut.target, dls: { innings1Overs: 20, team2Resource: cut.team2Resource } });
    const innings = (bat: 'A' | 'B', bowl: 'A' | 'B', balls: number[]): MatchEvent[] => {
      const ev: MatchEvent[] = [{ type: 'openers', striker: `${bat}1`, nonStriker: `${bat}2`, bowler: `${bowl}1` }];
      let b = 1;
      balls.forEach((r, i) => {
        if (i > 0 && i % 6 === 0) {
          b = b === 1 ? 2 : 1;
          ev.push({ type: 'bowler', player: `${bowl}${String(b)}` });
        }
        ev.push(ball(r));
      });
      return ev;
    };
    const first: MatchEvent[] = [...innings('A', 'B', [...Array(26).fill(6), 4]), { type: 'end-innings', reason: 'declared' }];
    const st = play(s, [...first, ...innings('B', 'A', [...Array(20).fill(2), ...Array(10).fill(0)])]);
    expect(st.innings[0]?.runs).toBe(160);
    expect(st.innings[1]?.runs).toBe(40);
    expect(parScore(st)).toBe(40);
  });
});

describe('youtube viewer count', () => {
  const fetchReturning = (body: unknown, ok = true) =>
    (async () => ({ ok, json: async () => body })) as unknown as typeof fetch;

  it('reads concurrentViewers for the broadcast owner', async () => {
    const f = fetchReturning({ items: [{ liveStreamingDetails: { concurrentViewers: '137' } }] });
    await expect(youTubeViewers('abc', 'tok', f)).resolves.toBe(137);
  });

  it('is null when the broadcast is not live, the read fails, or the network does', async () => {
    await expect(youTubeViewers('abc', 'tok', fetchReturning({ items: [{ liveStreamingDetails: {} }] }))).resolves.toBeNull();
    await expect(youTubeViewers('abc', 'tok', fetchReturning({ items: [] }))).resolves.toBeNull();
    await expect(youTubeViewers('abc', 'tok', fetchReturning({}, false))).resolves.toBeNull();
    const boom = (async () => { throw new Error('offline'); }) as unknown as typeof fetch;
    await expect(youTubeViewers('abc', 'tok', boom)).resolves.toBeNull();
  });
});
