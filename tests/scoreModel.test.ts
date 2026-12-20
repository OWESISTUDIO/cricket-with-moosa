import { describe, expect, it } from 'vitest';
import { celebrationFor, deliveries, duckFor, eventFor, lastBall, milestoneFor, scoreModel } from '../src/design/scoreModel';
import { problemWith, replay } from '../src/engine/replay';
import { DEFAULT_RULES, type MatchEvent, type MatchSetup } from '../src/engine/types';

const team = (p: string) => ({
  name: `Team ${p}`,
  short: p,
  players: Array.from({ length: 11 }, (_, i) => ({ id: `${p}${String(i + 1)}`, name: `${p} ${String(i + 1)}` })),
});
const setup: MatchSetup = { id: 'm', title: 'T', teams: [team('A'), team('B')], overs: 1, battingFirst: 0, rules: DEFAULT_RULES };
const ball = (runs: number, more: Partial<Extract<MatchEvent, { type: 'ball' }>> = {}): MatchEvent => ({ type: 'ball', runs, ...more });
function play(events: MatchEvent[]) {
  const done: MatchEvent[] = [];
  for (const e of events) {
    const p = problemWith(replay(setup, done), e);
    if (p) throw new Error(`${p}: ${JSON.stringify(e)}`);
    done.push(e);
  }
  return replay(setup, done);
}
const open: MatchEvent = { type: 'openers', striker: 'A1', nonStriker: 'A2', bowler: 'B1' };
const P = { six: '#7c3aed', four: '#2563a8', wicket: '#c2412d' } as never;

describe('score bar on the stream', () => {
  it('shows batters, bowler figures and this over', () => {
    const st = play([open, ball(4, { boundary: true }), ball(1), ball(0, { extra: 'wide' })]);
    const m = scoreModel(st, 'classic', ['#1e7a4c', '#2563a8']);
    expect(m.score).toBe('6-0');
    expect(m.overs).toBe('0.2 / 1');
    expect(m.batters).toEqual([
      { name: 'A 2', runs: 0, balls: 0, onStrike: true },
      { name: 'A 1', runs: 5, balls: 2, onStrike: false },
    ]);
    expect(m.bowler?.figures).toBe('0-6 (0.2)');
    expect(m.chips.map((c) => c.label)).toEqual(['4', '1', 'Wd', '', '', '', '']);
  });

  it('at the over break the chips clear instead of showing the old bowler’s balls under the new bowler', () => {
    const two: MatchSetup = { ...setup, overs: 2 };
    const events: MatchEvent[] = [
      open,
      ball(4, { boundary: true }), ball(4, { boundary: true }), ball(4, { boundary: true }),
      ball(1), ball(6, { boundary: true }), ball(6, { boundary: true }),
      { type: 'bowler', player: 'B2' },
    ];
    const st = replay(two, events);
    const m = scoreModel(st, 'arrow', ['#1e7a4c', '#2563a8']);
    expect(m.overs).toBe('1.0 / 2');
    expect(m.bowler?.name).toBe('B 2');
    expect(m.bowler?.figures).toBe('0-0 (0.0)');
    // Six empty circles stand for the new over (FAISAL, 2026-12-18).
    expect(m.chips.map((c) => c.kind)).toEqual(['empty', 'empty', 'empty', 'empty', 'empty', 'empty']);
    // The new over's first ball fills the first circle, left to right.
    const st2 = replay(two, [...events, ball(1)]);
    expect(scoreModel(st2, 'arrow', ['#1e7a4c', '#2563a8']).chips.map((c) => c.label)).toEqual(['1', '', '', '', '', '']);
  });

  it('celebrates the six that ends the first innings, though the second has begun', () => {
    const st = play([open, ball(0), ball(0), ball(0), ball(0), ball(0), ball(6, { boundary: true })]);
    expect(st.innings).toHaveLength(2);
    const before = play([open, ball(0), ball(0), ball(0), ball(0), ball(0)]);
    expect(deliveries(st)).toBe(deliveries(before) + 1);
    expect(celebrationFor(lastBall(st), P)?.label).toBe('SIX!');
    expect(scoreModel(st, 'classic', ['#1e7a4c', '#2563a8']).banner).toBe('Need 7 off 6');
  });

  it('a super over in a 20-over match reads 0.1 / 1, no powerplay, opponent is the super over score, win labelled', () => {
    const twenty: MatchSetup = { ...setup, overs: 20 };
    const tied: MatchEvent[] = [
      open, ball(6, { boundary: true }), ball(4, { boundary: true }), { type: 'end-innings', reason: 'declared' },
      { type: 'openers', striker: 'B1', nonStriker: 'B2', bowler: 'A1' },
      ball(6, { boundary: true }), ball(4, { boundary: true }), { type: 'end-innings', reason: 'declared' },
      { type: 'super-over' },
      { type: 'openers', striker: 'B1', nonStriker: 'B2', bowler: 'A1' },
      ball(6, { boundary: true }), ball(4, { boundary: true }), ball(0), ball(0), ball(0), ball(0),
      { type: 'openers', striker: 'A1', nonStriker: 'A2', bowler: 'B1' },
    ];
    const chasing = scoreModel(replay(twenty, [...tied, ball(0)]), 'classic', ['#1e7a4c', '#2563a8']);
    expect(chasing.overs).toBe('0.1 / 1');
    expect(chasing.banner).toBe('Need 11 off 5');
    expect(chasing.powerplay).toBe(false);
    expect(chasing.opponentScore).toBe('10/0');
    expect(chasing.opponentOvers).toBe('1.0');
    expect(chasing.strip.map((s) => s.text)).toContain('RRR 13.20');
    const done = scoreModel(replay(twenty, [...tied, ball(0), ball(0), ball(0), ball(0), ball(0), ball(0)]), 'classic', ['#1e7a4c', '#2563a8']);
    expect(done.banner).toBe('Team B won by 10 runs (Super Over)');
    expect(done.strip[0]?.text).toBe('TEAM B WON BY 10 RUNS (SUPER OVER)');
    expect(done.bugStrip).toBe('TEAM B WON BY 10 RUNS (SUPER OVER)');
  });

  it('a retirement is not a ball: the last ball stays the one before it, and nothing is celebrated', () => {
    const st = play([open, ball(1), ball(0, { wicket: { kind: 'retired', out: 'A1' } })]);
    expect(lastBall(st)?.label).toBe('1');
    expect(deliveries(st)).toBe(1);
    expect(celebrationFor(lastBall(st), P)).toBeNull();
  });
});

describe('TV bug orange line', () => {
  const six = ball(6, { boundary: true });

  it('shows the chase line with target, need and required rate', () => {
    // First innings: 36 off the over, so the target is 37.
    const st = play([open, six, six, six, six, six, six]);
    expect(scoreModel(st, 'tv-bug', ['#1e7a4c', '#2563a8']).bugStrip).toBe('TARGET: 37 | NEED 37 OFF 6 BALLS (RRR 37.00)');
    // Second innings: 4 off the first ball, so 33 off 5 at 39.60.
    const second = play([
      open,
      six,
      six,
      six,
      six,
      six,
      six,
      { type: 'openers', striker: 'B1', nonStriker: 'B2', bowler: 'A1' },
      ball(4, { boundary: true }),
    ]);
    expect(scoreModel(second, 'tv-bug', ['#1e7a4c', '#2563a8']).bugStrip).toBe('TARGET: 37 | NEED 33 OFF 5 BALLS (RRR 39.60)');
  });

  it('shows the same rates and partnership as the strip in the first innings', () => {
    const st = play([open, ball(4, { boundary: true }), ball(2)]);
    expect(scoreModel(st, 'tv-bug', ['#1e7a4c', '#2563a8']).bugStrip).toBe("CRR 18.00 · P'SHIP 6 (2)");
  });

  it('says FREE HIT while one is live, and the result once the match is done', () => {
    const freeHit = play([open, ball(0, { extra: 'noball' })]);
    expect(scoreModel(freeHit, 'tv-bug', ['#1e7a4c', '#2563a8']).bugStrip).toBe('FREE HIT');
    // Team A make 30 (five sixes and a dot); Team B chase 31 and finish on 29 (four
    // sixes, a four and a single): one short, so Team A win by a run.
    const done = play([
      open,
      six,
      six,
      six,
      six,
      six,
      ball(0),
      { type: 'openers', striker: 'B1', nonStriker: 'B2', bowler: 'A1' },
      six,
      six,
      six,
      six,
      ball(4, { boundary: true }),
      ball(1),
    ]);
    expect(scoreModel(done, 'tv-bug', ['#1e7a4c', '#2563a8']).bugStrip).toBe('TEAM A WON BY 1 RUNS');
  });

  it('the TV Bug design exists, with the bowling side’s colour in the model', async () => {
    const { DESIGNS } = await import('../src/design/themes');
    const d = DESIGNS.find((x) => x.id === 'tv-bug');
    expect(d?.layout).toBe('tvbug');
    const st = play([open, ball(1)]);
    const m = scoreModel(st, 'tv-bug', ['#1e7a4c', '#2563a8']);
    expect(m.layout).toBe('tvbug');
    expect(m.opponentColour).toBe('#2563a8');
    expect(m.bugStrip).toBe("CRR 6.00 · P'SHIP 1 (1)");
  });
});

describe('broadcast strip and big moments', () => {
  const P2 = { six: '#7c3aed', four: '#2563a8', wicket: '#c2412d', accent: '#f4c430', panel: '#15244b' } as never;
  const long: MatchSetup = { ...setup, overs: 20 };
  function playLong(events: MatchEvent[]) {
    const done: MatchEvent[] = [];
    for (const e of events) {
      const p = problemWith(replay(long, done), e);
      if (p) throw new Error(`${p}: ${JSON.stringify(e)}`);
      done.push(e);
    }
    return replay(long, done);
  }

  it('strip shows the run rate and the partnership since the last wicket', async () => {
    const { stripFor } = await import('../src/design/scoreModel');
    const st = playLong([open, ball(4, { boundary: true }), ball(2), ball(0, { wicket: { kind: 'bowled', out: 'A1' } }), { type: 'batter', player: 'A3', onStrike: true }, ball(1)]);
    const texts = stripFor(st).map((s) => s.text);
    expect(texts).toContain('CRR 10.50'); // 7 runs off 4 balls
    expect(texts).toContain("P'SHIP 1 (1)");
  });

  it('a fifty beats the six that made it; the sweep names who did it', async () => {
    const { momentFor } = await import('../src/design/scoreModel');
    const six = ball(6, { boundary: true });
    // Over 1: A1 hits six sixes (36). Over 2: A2 takes a single, A1 hits 6, 6 (48) then a four (52).
    const st = playLong([open, six, six, six, six, six, six, { type: 'bowler', player: 'B2' }, ball(1), six, six, ball(4, { boundary: true })]);
    const m = momentFor(st, P2);
    expect(m?.label).toBe('FIFTY');
    expect(m?.sub).toBe('A 1 · 52 (9)');
  });

  it('a six names the batter; a wicket says how; retired says nothing', async () => {
    const { momentFor } = await import('../src/design/scoreModel');
    expect(momentFor(playLong([open, ball(6, { boundary: true })]), P2)).toMatchObject({ label: 'SIX', sub: 'A 1' });
    expect(momentFor(playLong([open, ball(0, { wicket: { kind: 'caught', out: 'A1', fielder: 'B3' } })]), P2)).toMatchObject({
      label: 'WICKET',
      sub: 'A 1 · CAUGHT · 0 (1)',
    });
    expect(momentFor(playLong([open, ball(1)]), P2)).toBeNull();
  });

  it('every ball has a replay card — dot, single, wide, no-ball, bye (FAISAL 2026-12-18)', async () => {
    const { replayCardFor } = await import('../src/design/scoreModel');
    expect(replayCardFor(playLong([open, ball(0)]), P2)).toMatchObject({ label: 'DOT BALL', sub: 'A 1' });
    expect(replayCardFor(playLong([open, ball(1)]), P2)).toMatchObject({ label: '1 RUN' });
    expect(replayCardFor(playLong([open, ball(2)]), P2)).toMatchObject({ label: '2 RUNS' });
    expect(replayCardFor(playLong([open, ball(0, { extra: 'wide' })]), P2)).toMatchObject({ label: 'WIDE' });
    expect(replayCardFor(playLong([open, ball(0, { extra: 'noball' })]), P2)).toMatchObject({ label: 'NO BALL' });
    expect(replayCardFor(playLong([open, ball(1, { extra: 'bye' })]), P2)).toMatchObject({ label: 'BYE' });
    expect(replayCardFor(playLong([open, ball(1, { extra: 'legbye' })]), P2)).toMatchObject({ label: 'LEG BYE' });
    // Boundaries/wickets keep their moment card and animation label.
    expect(replayCardFor(playLong([open, ball(6, { boundary: true })]), P2)).toMatchObject({ label: 'SIX' });
    expect(replayCardFor(playLong([open, ball(4, { boundary: true })]), P2)).toMatchObject({ label: 'FOUR' });
    expect(replayCardFor(playLong([open]), P2)).toBeNull();
    // The latest ball wins: a dot after a six replays the dot, not the six.
    expect(replayCardFor(playLong([open, ball(6, { boundary: true }), ball(0)]), P2)).toMatchObject({ label: 'DOT BALL' });
  });

  it('every dismissal kind reaches the replay animation as its own how', async () => {
    const { momentFor } = await import('../src/design/scoreModel');
    // The native replay painter picks a wicket scene from this `how` alone
    // (MomentTiming.kindOf): each kind must arrive spelled exactly as the
    // engine names it, or that out would silently get the generic scene.
    for (const kind of ['bowled', 'caught', 'lbw', 'runout', 'stumped', 'hitwicket'] as const) {
      const wicket = kind === 'caught' ? { kind, out: 'A1', fielder: 'B3' } : { kind, out: 'A1' };
      expect(momentFor(playLong([open, ball(0, { wicket })]), P2)).toMatchObject({ label: 'WICKET', how: kind });
    }
  });
});

describe('the three broadcast designs (2026-12-07)', () => {
  it('are registered with their own layouts', async () => {
    const { designById } = await import('../src/design/themes');
    expect(designById('pro-bug').layout).toBe('probug');
    expect(designById('pro-bug').name).toBe('Pro Bug');
    expect(designById('glass-league').layout).toBe('glassleague');
    expect(designById('glass-league').name).toBe('Glass League');
    expect(designById('grand').layout).toBe('grand');
    expect(designById('grand').name).toBe('Grand Broadcast');
  });

  it('chips say what the ball was, so the new balls can colour themselves', () => {
    const st = play([open, ball(4, { boundary: true }), ball(0), ball(0, { extra: 'wide' })]);
    const m = scoreModel(st, 'pro-bug', ['#1e7a4c', '#2563a8']);
    expect(m.chips.map((c) => c.kind)).toEqual(['four', 'dot', 'extra', 'empty', 'empty', 'empty', 'empty']);
  });

  it('carries the title, the venue, both rates and the fielding side yet to bat', () => {
    const st = play([open, ball(4, { boundary: true }), ball(1), ball(0, { extra: 'wide' })]);
    const m = scoreModel(st, 'glass-league', ['#1e7a4c', '#2563a8'], 'National Cricket Ground');
    expect(m.title).toBe('T');
    expect(m.venue).toBe('National Cricket Ground');
    expect(m.opponentName).toBe('Team B');
    expect(m.opponentScore).toBeNull();
    expect(m.opponentOvers).toBeNull();
    // 6 runs (4 + 1 + wide) off 2 legal balls of a 6-ball over.
    expect(m.crr).toBe('18.00');
    expect(m.partnership).toBe('6 (2)');
    expect(scoreModel(st, 'glass-league', ['#1e7a4c', '#2563a8']).venue).toBeNull();
  });

  it('in the second innings the fielding side shows its first-innings total', () => {
    const six = ball(6, { boundary: true });
    const st = play([open, six, six, six, six, six, six]);
    expect(st.innings).toHaveLength(2);
    const m = scoreModel(st, 'grand', ['#1e7a4c', '#2563a8']);
    expect(m.opponentName).toBe('Team A');
    expect(m.opponentScore).toBe('36/0');
    expect(m.opponentOvers).toBe('1.0');
  });
});

describe('the five 3D designs (2026-12-09)', () => {
  it('are registered with their own layouts', async () => {
    const { designById } = await import('../src/design/themes');
    expect(designById('3d-depth').layout).toBe('depth3d');
    expect(designById('3d-depth').name).toBe('3D Depth');
    expect(designById('glass-stack').layout).toBe('glassstack');
    expect(designById('glass-stack').name).toBe('Glass Stack');
    expect(designById('metal-shield').layout).toBe('metalshield');
    expect(designById('metal-shield').name).toBe('Metal Shield');
    expect(designById('neumorphism').layout).toBe('neumorph');
    expect(designById('neumorphism').name).toBe('Neumorphism');
    expect(designById('glassmorphism').layout).toBe('glassmorph');
    expect(designById('glassmorphism').name).toBe('Glassmorphism');
    expect(designById('skeuomorphism').layout).toBe('skeuo');
    expect(designById('skeuomorphism').name).toBe('Skeuomorphism');
    expect(designById('brutalism').layout).toBe('brutal');
    expect(designById('brutalism').name).toBe('Brutalism');
    expect(designById('minimalism').layout).toBe('slim');
    expect(designById('minimalism').name).toBe('Minimalism');
    expect(designById('maximalism').layout).toBe('maximal');
    expect(designById('maximalism').name).toBe('Maximalism');
  });

  it('designs FAISAL removed (2026-12-20) fall back to Broadcast, never break', async () => {
    const { designById, designParts, DESIGNS } = await import('../src/design/themes');
    expect(DESIGNS).toHaveLength(55);
    for (const id of ['clean-white', 'stack', 'bug', 'minimal', 'clay', 'angle-steps', 'card-stack', 'retrofuturism', 'swiss', 'cyberpunk']) {
      expect(designById(id).id, id).toBe('broadcast');
      expect(designParts(id).style, id).toBe('broadcast');
      expect(DESIGNS.some((d) => d.id === id), id).toBe(false);
    }
  });

  it('the model carries each layout through to all three renderers', () => {
    const st = play([open, ball(4, { boundary: true }), ball(1)]);
    for (const [id, layout] of [
      ['3d-depth', 'depth3d'],
      ['glass-stack', 'glassstack'],
      ['metal-shield', 'metalshield'],
      ['neumorphism', 'neumorph'],
      ['glassmorphism', 'glassmorph'],
      ['skeuomorphism', 'skeuo'],
      ['brutalism', 'brutal'],
      ['minimalism', 'slim'],
      ['maximalism', 'maximal'],
    ] as const) {
      expect(scoreModel(st, id, ['#1e7a4c', '#2563a8']).layout).toBe(layout);
    }
  });
});

describe('in-bar event, truck milestone and duck (2026-12-07 graphics batch)', () => {
  const setup20: MatchSetup = { ...setup, overs: 20 };
  function play20(events: MatchEvent[]) {
    const done: MatchEvent[] = [];
    for (const e of events) {
      const p = problemWith(replay(setup20, done), e);
      if (p) throw new Error(`${p}: ${JSON.stringify(e)}`);
      done.push(e);
    }
    return replay(setup20, done);
  }
  const four = ball(4, { boundary: true });
  /**
   * A1's road to a milestone: six fours in the first over, then each new over the
   * other batsman takes a single first ball to hand the strike back (the ends swap
   * every over), and A1 fours his way on. Ends with the crossing ball.
   */
  function a1Route(to: 'fifty' | 'hundred'): MatchEvent[] {
    const ev: MatchEvent[] = [open];
    const bowlers = ['B2', 'B1', 'B2', 'B1'];
    let over = 1;
    const newOver = () => {
      over++;
      ev.push({ type: 'bowler', player: bowlers[over - 2]! });
      ev.push(ball(1)); // the other batsman hands A1 the strike
    };
    for (let i = 0; i < 6; i++) ev.push(four); // over 1: A1 = 24
    if (to === 'fifty') {
      newOver();
      for (let i = 0; i < 5; i++) ev.push(four); // A1 = 44
      newOver();
      ev.push(four); // 48
      ev.push(four); // 52 — the crossing ball
    } else {
      for (let o = 0; o < 3; o++) {
        newOver();
        for (let i = 0; i < 5; i++) ev.push(four); // +20 an over: 44, 64, 84
      }
      newOver();
      for (let i = 0; i < 4; i++) ev.push(four); // 88, 92, 96, 100 — the crossing ball
    }
    return ev;
  }

  it('eventFor names the last ball only when it made an event', () => {
    expect(eventFor(play([open, four]), P)).toEqual({ kind: 'four', label: 'FOUR', colour: '#2563a8' });
    expect(eventFor(play([open, ball(6, { boundary: true })]), P)?.label).toBe('SIX');
    expect(eventFor(play([open, ball(0, { wicket: { kind: 'bowled', out: 'A1' } })]), P)?.label).toBe('WICKET');
    expect(eventFor(play([open, ball(1)]), P)).toBeNull();
    expect(eventFor(play([open, ball(0, { wicket: { kind: 'retired', out: 'A1' } })]), P)).toBeNull();
  });

  it('milestoneFor fires on the ball that crosses 50, and only that ball', () => {
    const route = a1Route('fifty');
    expect(milestoneFor(play20(route))).toEqual({ runs: 50, name: 'A 1' });
    expect(milestoneFor(play20([...route, ball(0)]))).toBeNull();
    expect(milestoneFor(play20(route.slice(0, -1)))).toBeNull();
  });

  it('milestoneFor carries 100 when the hundred is crossed', () => {
    expect(milestoneFor(play20(a1Route('hundred')))).toEqual({ runs: 100, name: 'A 1' });
  });

  it('duckFor walks for any batsman dismissed for 0, and no one else', () => {
    const golden = play([open, ball(0, { wicket: { kind: 'bowled', out: 'A1' } })]);
    expect(duckFor(golden)).toEqual({ name: 'A 1' });
    // A1 takes a single, A2 hands the strike back, then A1 falls — for 1, not 0.
    const scored = play([open, ball(1), ball(1), ball(0, { wicket: { kind: 'bowled', out: 'A1' } })]);
    expect(duckFor(scored)).toBeNull();
    // A run-out duck counts too: the non-striker has faced nothing and scored nothing.
    const runOut = play([open, ball(0, { wicket: { kind: 'runout', out: 'A2' } })]);
    expect(duckFor(runOut)).toEqual({ name: 'A 2' });
  });

  it('the model carries deliveries, event, milestone, duck, target and powerplay', () => {
    const st = play([open, four]);
    const m = scoreModel(st, 'psl', ['#38B000', '#118AB2']);
    expect(m.deliveries).toBe(1);
    expect(m.event?.label).toBe('FOUR');
    expect(m.milestone).toBeNull();
    expect(m.duck).toBeNull();
    expect(m.target).toBeNull();
    expect(m.powerplay).toBe(true);
    expect(m.layout).toBe('psl');
  });
});

describe('Arrow design model (FAISAL 2026-12-10: names missing on camera screen)', () => {
  it('carries batter and bowler names plus unwrapped figures for all three renderers', () => {
    const st = play([open, ball(4, { boundary: true }), ball(1), ball(2)]);
    const m = scoreModel(st, 'arrow', ['#1e7a4c', '#2563a8']);
    expect(m.layout).toBe('arrow');
    expect(m.batters.map((b) => b.name)).toEqual(['A 2', 'A 1']);
    expect(m.batters.every((b) => b.name.length > 0)).toBe(true);
    expect(m.bowler?.name).toBe('B 1');
    expect(m.bowler?.figures).toBe('0-7 (0.3)');
  });
});

describe('free-hit frame timing (the yellow box)', () => {
  const fh = (events: MatchEvent[]) => scoreModel(play([open, ...events]), 'classic', ['#1e7a4c', '#2563a8']).freeHit;
  it('appears on the no-ball and leaves on the next legal delivery', () => {
    expect(fh([ball(1, { extra: 'noball' })])).toBe(true);
    expect(fh([ball(1, { extra: 'noball' }), ball(2)])).toBe(false);
    expect(fh([ball(1, { extra: 'noball' }), ball(0)])).toBe(false);
  });
  it('a wide on the free hit keeps it; a boundary on it clears it', () => {
    expect(fh([ball(1, { extra: 'noball' }), ball(0, { extra: 'wide' })])).toBe(true);
    expect(fh([ball(1, { extra: 'noball' }), ball(0, { extra: 'wide' }), ball(4, { boundary: true })])).toBe(false);
    expect(fh([ball(1, { extra: 'noball' }), ball(6, { boundary: true })])).toBe(false);
  });
  it('another no-ball renews it', () => {
    expect(fh([ball(1, { extra: 'noball' }), ball(1, { extra: 'noball' })])).toBe(true);
  });
});
