import { describe, expect, it } from 'vitest';
import { celebrationFor, eventFor, lastBall, milestoneFor, momentFor } from '../src/design/scoreModel';
import { editedEvents } from '../src/engine/editBall';
import { problemWith, replay } from '../src/engine/replay';
import { DEFAULT_RULES, type MatchEvent, type MatchSetup } from '../src/engine/types';
import { RUN_OUT_RUNS, buildExtraBall, extraRunOptions, extraWicketOptions, undoMessageFor } from '../src/scoring/padOptions';

const team = (p: string, n = 11) => ({
  name: `Team ${p}`,
  short: p,
  players: Array.from({ length: n }, (_, i) => ({ id: `${p}${String(i + 1)}`, name: `${p} ${String(i + 1)}` })),
});
const setup: MatchSetup = { id: 'g', title: 'T', teams: [team('A'), team('B')], overs: 20, battingFirst: 0, rules: DEFAULT_RULES };
const ball = (runs: number, more: Partial<Extract<MatchEvent, { type: 'ball' }>> = {}): MatchEvent => ({ type: 'ball', runs, ...more });
const open: MatchEvent = { type: 'openers', striker: 'A1', nonStriker: 'A2', bowler: 'B1' };
const P = { six: '#7c3aed', four: '#2563a8', wicket: '#c2412d', accent: '#111111', panel: '#eeeeee' } as never;

function play(events: MatchEvent[], s: MatchSetup = setup) {
  const done: MatchEvent[] = [];
  for (const e of events) {
    const p = problemWith(replay(s, done), e);
    if (p) throw new Error(`${p}: ${JSON.stringify(e)}`);
    done.push(e);
  }
  return replay(s, done);
}

describe('13 pad: extra + wicket combos and wider run options', () => {
  it('offers stumped/run out on a wide, run out on no-ball/bye/leg-bye', () => {
    expect(extraWicketOptions('wide', false)).toEqual(['none', 'stumped', 'runout']);
    expect(extraWicketOptions('noball', false)).toEqual(['none', 'runout']);
    expect(extraWicketOptions('bye', false)).toEqual(['none', 'runout']);
    expect(extraWicketOptions('legbye', false)).toEqual(['none', 'runout']);
    // A wide on a free hit cannot stump: only the run out survives.
    expect(extraWicketOptions('wide', true)).toEqual(['none', 'runout']);
  });

  it('run options go past the old caps (wide/bye 5-6, no-ball 5, run out 4-5)', () => {
    expect(extraRunOptions('wide')).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(extraRunOptions('noball')).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(extraRunOptions('bye')).toEqual([1, 2, 3, 4, 5, 6]);
    expect(extraRunOptions('legbye')).toEqual([1, 2, 3, 4, 5, 6]);
    expect(RUN_OUT_RUNS).toEqual([0, 1, 2, 3, 4, 5]);
  });

  it('builds wide+stumped, wide+run-out and no-ball+run-out the engine accepts', () => {
    const stumped = buildExtraBall({ extra: 'wide', runs: 0, wicketKind: 'stumped', out: 'A1', fielder: 'B2' });
    expect(stumped).toEqual({ type: 'ball', runs: 0, extra: 'wide', wicket: { kind: 'stumped', out: 'A1', fielder: 'B2' } });
    const st1 = play([open, stumped]);
    expect(st1.current.wickets).toBe(1);
    expect(st1.current.runs).toBe(1); // the wide penalty still counts
    expect(st1.current.bowlers[0]?.wickets).toBe(1); // stumped is the bowler's wicket

    const wideRunOut = buildExtraBall({ extra: 'wide', runs: 2, wicketKind: 'runout', out: 'A2' });
    const st2 = play([open, wideRunOut]);
    expect(st2.current.runs).toBe(3); // 1 wide + 2 run
    expect(st2.current.batters.find((b) => b.player === 'A2')?.out?.kind).toBe('runout');
    expect(st2.current.striker).toBe('A1'); // 2 completed = no cross; A2 out at the non-striker's end
    expect(st2.current.nonStriker).toBeNull();

    const nbRunOut = buildExtraBall({ extra: 'noball', runs: 1, from: 'bat', wicketKind: 'runout', out: 'A1' });
    const st3 = play([open, nbRunOut]);
    expect(st3.current.runs).toBe(2); // 1 no-ball + 1 completed
    expect(st3.current.batters.find((b) => b.player === 'A1')?.runs).toBe(1);
    expect(st3.current.freeHit).toBe(true);
  });

  it('boundary flag only where the engine accepts it (no-ball 5, bye 6 are all-run)', () => {
    expect(buildExtraBall({ extra: 'noball', runs: 5, from: 'bat' })).toEqual({
      type: 'ball', runs: 5, extra: 'noball', noBallRunsFrom: 'bat',
    });
    expect(buildExtraBall({ extra: 'noball', runs: 6, from: 'bye' }).boundary).toBeUndefined();
    expect(buildExtraBall({ extra: 'noball', runs: 6, from: 'bat' }).boundary).toBe(true);
    expect(buildExtraBall({ extra: 'bye', runs: 6 }).boundary).toBeUndefined();
    expect(buildExtraBall({ extra: 'bye', runs: 4 }).boundary).toBe(true);
    expect(buildExtraBall({ extra: 'wide', runs: 4 }).boundary).toBeUndefined();
    // A wicket ball is never a boundary, whatever the runs.
    expect(buildExtraBall({ extra: 'noball', runs: 4, from: 'bat', wicketKind: 'runout', out: 'A1' }).boundary).toBeUndefined();
    for (const e of [
      buildExtraBall({ extra: 'noball', runs: 5, from: 'bat' }),
      buildExtraBall({ extra: 'bye', runs: 6 }),
      buildExtraBall({ extra: 'wide', runs: 6 }),
    ]) {
      expect(problemWith(play([open]), e)).toBeNull();
    }
  });
});

describe('14 no-ball boundary celebrates like any boundary', () => {
  const nbSix = ball(6, { extra: 'noball', boundary: true });
  const nbFour = ball(4, { extra: 'noball', boundary: true });

  it('mark kind is six/four (label keeps Nb+), so flip/celebration/moment fire', () => {
    const st6 = play([open, nbSix]);
    expect(lastBall(st6)).toMatchObject({ label: 'Nb+6', kind: 'six', batRuns: 6 });
    expect(eventFor(st6, P)).toMatchObject({ kind: 'six', label: 'SIX' });
    expect(celebrationFor(lastBall(st6), P)?.label).toBe('SIX!');
    expect(momentFor(st6, P)).toMatchObject({ label: 'SIX' });

    const st4 = play([open, nbFour]);
    expect(lastBall(st4)).toMatchObject({ label: 'Nb+4', kind: 'four', batRuns: 4 });
    expect(eventFor(st4, P)).toMatchObject({ kind: 'four', label: 'FOUR' });
    expect(celebrationFor(lastBall(st4), P)?.label).toBe('FOUR!');
    expect(momentFor(st4, P)).toMatchObject({ label: 'FOUR' });
  });

  it('50/100 truck fires when a no-ball boundary crosses it', () => {
    const to48 = Array.from({ length: 8 }, () => nbSix);
    const fifty = play([open, ...to48, nbFour]); // 48 + 4 = 52
    expect(milestoneFor(fifty)).toEqual({ runs: 50, name: 'A 1' });
    expect(momentFor(fifty, P)).toMatchObject({ label: 'FIFTY' });

    const to96 = Array.from({ length: 16 }, () => nbSix);
    const hundred = play([open, ...to96, nbFour]); // 96 + 4 = 100
    expect(milestoneFor(hundred)).toEqual({ runs: 100, name: 'A 1' });
    expect(momentFor(hundred, P)).toMatchObject({ label: 'HUNDRED' });
  });

  it('milestone also fires on plain no-ball runs off the bat', () => {
    const route = [...Array.from({ length: 7 }, () => nbSix), ball(2), ball(2), ball(2, { extra: 'noball' })]; // 42+2+2+2 = 48
    expect(milestoneFor(play([open, ...route]))).toBeNull();
    const fifty = play([open, ...route, ball(2, { extra: 'noball' })]); // 50 off a no-ball
    expect(milestoneFor(fifty)).toEqual({ runs: 50, name: 'A 1' });
  });

  it('no-ball byes and bye boundaries do not celebrate or feed the milestone', () => {
    const nbBye4 = play([open, ball(4, { extra: 'noball', noBallRunsFrom: 'bye', boundary: true })]);
    expect(lastBall(nbBye4)).toMatchObject({ kind: 'extra', batRuns: 0 });
    expect(eventFor(nbBye4, P)).toBeNull();
    expect(celebrationFor(lastBall(nbBye4), P)).toBeNull();

    const bye4 = play([open, ball(4, { extra: 'bye', boundary: true })]);
    expect(lastBall(bye4)).toMatchObject({ kind: 'extra', batRuns: 0 });
    expect(eventFor(bye4, P)).toBeNull();
  });
});

describe('15 editing a past ball keeps the right batter on strike', () => {
  const batter = (player: string, onStrike: boolean): MatchEvent => ({ type: 'batter', player, onStrike });

  it('bowled edited to a non-striker run out: survivor keeps strike, new batter fills the vacant end', () => {
    const events = [open, ball(0, { wicket: { kind: 'bowled', out: 'A1' } }), batter('A3', true), ball(1)];
    const r = editedEvents(setup, events, 1, { type: 'ball', runs: 0, wicket: { kind: 'runout', out: 'A2' } });
    if ('error' in r) throw new Error(r.error);
    expect(r.events[2]).toEqual(batter('A3', false));
    const st = replay(setup, r.events);
    // A1 faced the single and crossed; A3 is now on strike, A1 not out.
    expect(st.current.batters.find((b) => b.player === 'A1')?.runs).toBe(1);
    expect(st.current.striker).toBe('A3');
    expect(st.current.nonStriker).toBe('A1');
  });

  it('non-striker run out edited to bowled is accepted (was refused) with new batter on strike', () => {
    const events = [open, ball(0, { wicket: { kind: 'runout', out: 'A2' } }), batter('A3', false), ball(1)];
    const r = editedEvents(setup, events, 1, { type: 'ball', runs: 0, wicket: { kind: 'bowled', out: 'A1' } });
    if ('error' in r) throw new Error(r.error);
    expect(r.events[2]).toEqual(batter('A3', true));
    const st = replay(setup, r.events);
    // A3 faced the single and crossed to A2.
    expect(st.current.batters.find((b) => b.player === 'A3')?.runs).toBe(1);
    expect(st.current.striker).toBe('A2');
  });

  it('bowled edited to run out with a completed run: crossing moves the vacant end', () => {
    const events = [open, ball(0, { wicket: { kind: 'bowled', out: 'A1' } }), batter('A3', true), ball(0)];
    const r = editedEvents(setup, events, 1, { type: 'ball', runs: 1, wicket: { kind: 'runout', out: 'A1' } });
    if ('error' in r) throw new Error(r.error);
    expect(r.events[2]).toEqual(batter('A3', false));
    const st = replay(setup, r.events);
    expect(st.current.striker).toBe('A2'); // survivor crossed and faces
    expect(st.current.nonStriker).toBe('A3');
  });

  it('an edit that does not move the vacant end keeps the recorded strike choice', () => {
    // Scorer deliberately put the new batter on strike after a non-striker
    // run out; editing the completed runs 0 -> 2 must not undo that choice.
    const events = [open, ball(0, { wicket: { kind: 'runout', out: 'A2' } }), batter('A3', true), ball(0)];
    const r = editedEvents(setup, events, 1, { type: 'ball', runs: 2, wicket: { kind: 'runout', out: 'A2' } });
    if ('error' in r) throw new Error(r.error);
    expect(r.events[2]).toEqual(batter('A3', true));
  });

  it('editing a wicket away drops its batter event even with a bowler pick between', () => {
    const events: MatchEvent[] = [
      open, ball(0), ball(0), ball(0), ball(0), ball(0),
      ball(0, { wicket: { kind: 'bowled', out: 'A1' } }),
      { type: 'bowler', player: 'B2' },
      batter('A3', false),
      ball(1),
    ];
    const r = editedEvents(setup, events, 6, { type: 'ball', runs: 0 });
    if ('error' in r) throw new Error(r.error);
    expect(r.events.some((e) => e.type === 'batter')).toBe(false);
    expect(r.events.some((e) => e.type === 'bowler')).toBe(true);
    expect(replay(setup, r.events).current.wickets).toBe(0);
  });

});

describe('26 undo message names what was undone', () => {
  const name = (id: string) => ({ A3: 'Ali', B2: 'Bilal' })[id] ?? id;
  it('per event type, with the player named for picks', () => {
    expect(undoMessageFor(ball(4, { boundary: true }), name)).toBe('Last ball undone.');
    expect(undoMessageFor({ type: 'batter', player: 'A3', onStrike: true }, name)).toBe('Ali pick undone.');
    expect(undoMessageFor({ type: 'bowler', player: 'B2' }, name)).toBe('Bilal pick undone.');
    expect(undoMessageFor(open, name)).toBe('Openers pick undone.');
    expect(undoMessageFor({ type: 'swap' }, name)).toBe('Strike swap undone.');
    expect(undoMessageFor({ type: 'end-innings', reason: 'declared' }, name)).toBe('End innings undone.');
    expect(undoMessageFor({ type: 'super-over' }, name)).toBe('Super Over undone.');
  });
});
