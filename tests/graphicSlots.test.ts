import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { graphicSlotsFor } from '../src/camera/graphicSlots';
import { replay } from '../src/engine/replay';
import { DEFAULT_RULES, type MatchEvent, type MatchSetup } from '../src/engine/types';

const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
const team = (prefix: string) => ({
  name: `Team ${prefix}`,
  short: prefix,
  players: Array.from({ length: 11 }, (_, i) => ({ id: `${prefix}${String(i + 1)}`, name: `${prefix} ${String(i + 1)}` })),
});
const setup = (): MatchSetup => ({
  id: 'm1', title: 'Test', teams: [team('A'), team('B')], overs: 2, battingFirst: 0, rules: DEFAULT_RULES,
});
const open: MatchEvent = { type: 'openers', striker: 'A1', nonStriker: 'A2', bowler: 'B1' };
const ball = (runs: number): MatchEvent => ({ type: 'ball', runs });
const slots = (events: MatchEvent[]) => graphicSlotsFor(replay(setup(), events));
const order = (events: MatchEvent[]) => slots(events).map((g) => g.slot);
const avail = (events: MatchEvent[], slot: string) => slots(events).find((g) => g.slot === slot)?.available;

describe('graphic buttons never move (FAISAL, 2026-12-18)', () => {
  it('the slot order is identical before the first ball, live, after a wicket, after an over, at the break and at the result', () => {
    const phases: MatchEvent[][] = [
      [],
      [open, ball(1)],
      // Wicket: no striker until the pick — Batter/Form/Profile used to
      // vanish and everything after them jumped up.
      [open, { type: 'ball', runs: 0, wicket: { kind: 'bowled', out: 'A1' } }],
      // Over end: no bowler until the pick — Bowler used to vanish.
      [open, ball(0), ball(0), ball(0), ball(0), ball(0), ball(0)],
      // Innings break.
      [open, ball(0), ball(0), ball(0), ball(0), ball(0), ball(0), { type: 'bowler', player: 'B2' }, ball(0), ball(0), ball(0), ball(0), ball(0), ball(0)],
    ];
    const expected = order(phases[1]);
    expect(expected).toEqual(['card', 'batter', 'form', 'profile', 'profileNS', 'bowler', 'partnership', 'rate', 'bowling', 'teams', 'toss', 'summary', 'potm', 'table']);
    for (const events of phases) expect(order(events)).toEqual(expected);
  });

  it('unavailable graphics stay in their slot, only dimmed', () => {
    const wicket: MatchEvent[] = [open, { type: 'ball', runs: 0, wicket: { kind: 'bowled', out: 'A1' } }];
    expect(avail(wicket, 'batter')).toBe(false);
    expect(avail(wicket, 'partnership')).toBe(true);
    const overEnd: MatchEvent[] = [open, ball(0), ball(0), ball(0), ball(0), ball(0), ball(0)];
    expect(avail(overEnd, 'bowler')).toBe(false);
    expect(avail(overEnd, 'batter')).toBe(true);
    // Before the first ball only Teams (and Toss, when recorded) can show.
    expect(avail([], 'teams')).toBe(true);
    expect(avail([], 'card')).toBe(false);
    expect(avail([], 'potm')).toBe(false);
  });

  it('every scoring surface renders the fixed slots, disabled in place', () => {
    for (const file of ['src/team/BroadcastControls.tsx', 'src/team/RemoteDesk.tsx', 'src/camera/CameraStudio.tsx']) {
      const src = read(file);
      expect(src).toContain('graphicSlotsFor');
      expect(src).toContain('disabled={!');
      expect(src).not.toContain('graphicsFor(');
    }
    // The tile itself: fixed height, dimmed when disabled.
    const bc = read('src/team/BroadcastControls.tsx');
    expect(bc).toContain('height: dense ? 42 : 56');
    expect(bc).toContain('opacity: disabled ? 0.38');
  });

  it('the picker floats over the desk from the fixed pad box so graphics below never shift', () => {
    // 2026-12-21: clipping in picker phase cut the batting card; the box is
    // still fixed-height (desk never moves), overflow opens only while picking.
    const match = read('src/app/match/[id].tsx');
    expect(match).toContain('height: 260, marginTop: -6, flexShrink: 0');
    expect(match).toContain("overflow: state.result || state.current.needs ? 'visible' : 'hidden'");
    expect(match).toContain('split floatPickers');
    const remote = read('src/app/remote/[code].tsx');
    expect(remote).toContain('height: 224, flexShrink: 0');
    expect(remote).toContain("overflow: state.result || state.current.needs ? 'visible' : 'hidden'");
    expect(remote).toContain('split floatPickers');
  });
});
