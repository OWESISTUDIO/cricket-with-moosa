/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { scoreModel } from '../src/design/scoreModel';
import { DESIGNS } from '../src/design/themes';
import { replayPickerData } from '../src/camera/replayPicker';
import { replay } from '../src/engine/replay';
import { DEFAULT_RULES, type MatchEvent, type MatchSetup } from '../src/engine/types';

/**
 * FAISAL, 2026-12-18: "this over me 6 circles pehle se bane hon empty,
 * phir ball ke hisab se update hon left to right. Sab designs me 65 me
 * all to all test bhi karna ke sahi aa rahe hain aur left to right hi
 * hain. Make no mistakes." Plus the replay picker: over dropdown, this
 * over default, score per ball, balls like the scoreboard.
 */
const team = (p: string) => ({
  name: `Team ${p}`,
  short: p,
  players: Array.from({ length: 11 }, (_, i) => ({ id: `${p}${String(i + 1)}`, name: `${p} ${String(i + 1)}` })),
});
const setup: MatchSetup = { id: 'm', title: 'T', teams: [team('A'), team('B')], overs: 5, battingFirst: 0, rules: DEFAULT_RULES };
const ball = (runs: number, more: Partial<Extract<MatchEvent, { type: 'ball' }>> = {}): MatchEvent => ({ type: 'ball', runs, ...more });
const open: MatchEvent = { type: 'openers', striker: 'A1', nonStriker: 'A2', bowler: 'B1' };
const colours: [string, string] = ['#1e7a4c', '#2563a8'];
const labels = (events: MatchEvent[], designId: string) =>
  scoreModel(replay(setup, events), designId, colours).chips.map((c) => c.label);

describe('this over: six empty circles, filling left to right, all 55 designs', () => {
  it('there are 55 designs and every one starts with six empty circles', () => {
    expect(DESIGNS.length).toBe(55);
    for (const d of DESIGNS) {
      expect(labels([open], d.id), d.id).toEqual(['', '', '', '', '', '']);
      const kinds = scoreModel(replay(setup, [open]), d.id, colours).chips.map((c) => c.kind);
      expect(kinds, d.id).toEqual(['empty', 'empty', 'empty', 'empty', 'empty', 'empty']);
    }
  });

  it('every design fills the same circles in the same left-to-right order, ball by ball', () => {
    const seq: MatchEvent[] = [
      open,
      ball(4, { boundary: true }),
      ball(0),
      ball(1),
      ball(0, { wicket: { kind: 'bowled', out: 'A1' } }),
      ball(6, { boundary: true }),
      ball(2),
    ];
    const expected = [
      ['', '', '', '', '', ''],
      ['4', '', '', '', '', ''],
      ['4', '•', '', '', '', ''],
      ['4', '•', '1', '', '', ''],
      ['4', '•', '1', 'W', '', ''],
      ['4', '•', '1', 'W', '6', ''],
      // Sixth legal ball completes the over: six fresh empty circles.
      ['', '', '', '', '', ''],
    ];
    for (const d of DESIGNS) {
      for (let n = 1; n <= seq.length; n++) {
        expect(labels(seq.slice(0, n), d.id), `${d.id} after ${String(n - 1)} balls`).toEqual(expected[n - 1]);
      }
    }
  });

  it('an extra takes its own circle and the legal balls keep theirs, order kept', () => {
    for (const d of DESIGNS) {
      expect(labels([open, ball(0, { extra: 'wide' }), ball(4, { boundary: true })], d.id), d.id).toEqual([
        'Wd', '4', '', '', '', '', '',
      ]);
    }
  });

  it('a completed over hands over six fresh empty circles', () => {
    const events: MatchEvent[] = [open, ball(1), ball(1), ball(1), ball(1), ball(1), ball(1), { type: 'bowler', player: 'B2' }];
    for (const d of DESIGNS) {
      expect(labels(events, d.id), d.id).toEqual(['', '', '', '', '', '']);
      expect(labels([...events, ball(6, { boundary: true })], d.id), d.id).toEqual(['6', '', '', '', '', '']);
    }
  });

  it('a wide first ball makes seven circles, extras keep growing the row', () => {
    // The exact reported case: wide, then legal balls — seven circles, the
    // wide first, never dropped when the row passes six.
    const seq: MatchEvent[] = [
      open,
      ball(0, { extra: 'wide' }),
      ball(4, { boundary: true }),
      ball(1),
      ball(0),
      ball(6, { boundary: true }),
      ball(2),
    ];
    for (const d of DESIGNS) {
      expect(labels(seq, d.id), d.id).toEqual(['Wd', '4', '1', '•', '6', '2', '']);
    }
    // Three wides and five legal balls: nine circles, order kept.
    const stretched: MatchEvent[] = [
      open,
      ball(0, { extra: 'wide' }),
      ball(0, { extra: 'noball' }),
      ball(0, { extra: 'wide' }),
      ball(1),
      ball(1),
      ball(1),
      ball(1),
      ball(1),
    ];
    for (const d of DESIGNS) {
      expect(labels(stretched, d.id), d.id).toEqual(['Wd', 'Nb', 'Wd', '1', '1', '1', '1', '1', '']);
    }
  });

  it('no renderer drops the first circles or shows only the last few', () => {
    const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
    const bar = read('src/design/ScoreBar.tsx');
    const canvas = read('src/camera/drawScore.ts');
    const native = read('modules/live-studio/android/src/main/java/expo/modules/livestudio/ScorePainter.kt');
    for (const src of [bar, canvas]) {
      // No last-N slice of the chips anywhere: a wide makes seven circles
      // and all seven show (canvas had ~31 last-six slices, so the wide
      // vanished on the web stream while the app showed it).
      expect(src).not.toContain('chips.slice(-');
      expect(src).not.toContain('chips.slice(0,');
      expect(src).not.toContain('chips.reverse()');
    }
    // Native equivalents: no last-N window over the chips array.
    for (const dropped of ['n - shown', 'nChips - shown', 'n - 6', 'n - 8', 'nAll - 8', 'min(8, chips', 'min(3, chips', 'min(4, chips', 'chips.length() - chipCount']) {
      expect(native, dropped).not.toContain(dropped);
    }
    // Both painters shrink the row to its designed span instead: the shared
    // ball-row helpers step/radius-scale past the designed slots, and every
    // disc layout goes through them (30 canvas / 31 native call sites — 2026-12-20: FAISAL removed 10 designs — a layout that
    // stops calling it has dropped its circles again).
    expect(canvas).toContain('const effStep = n > slots ? (step * (slots - 1)) / (n - 1) : step;');
    expect(native).toContain('val effStep = if (n > slots) step * (slots - 1) / (n - 1) else step');
    expect(canvas.split('ballRowC(ctx, m,').length - 1).toBe(30);
    expect(native.split('ballRow(m,').length - 1).toBe(31);
    // Pill-chip layouts shrink the chip size to their budget, never slice.
    expect(native).toContain('private fun chipRow(');
    // Empty slots render as outlines in all three renderers, and the
    // layouts that had no balls (Equation) now draw them in all three.
    expect(bar).toContain("c.kind === 'empty'");
    expect(canvas).toContain("c.kind === 'empty'");
    expect(native).toContain('kind == "empty"');
    expect(bar).toContain('<Balls m={m} size={narrow ? 15 : 16} />');
    expect(canvas).toContain('ballRowC(ctx, m, 718, 634, 21, 8.5, p, 8)');
    expect(native).toContain('ballRow(m, 718f, 634f, 21f, 8.5f, Color.rgb(34, 51, 92), p, 8)');
  });

  it('every canvas and native layout draws the circles (audit, all designs)', () => {
    const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
    const draws = (body: string) =>
      ['chips', 'ballRow', 'overBoxes', 'bowlerC(', 'bowler3d(', 'chipsRight', 'chipRow'].some((k) => body.includes(k));
    // Canvas: one drawX painter per layout (lane/dispatch are not layouts).
    const canvas = read('src/camera/drawScore.ts');
    const cParts = canvas.split(/\nfunction (draw\w+)/);
    let cLayouts = 0;
    for (let i = 1; i < cParts.length; i += 2) {
      const name = cParts[i] as string;
      if (['drawLaneTruck', 'drawLaneDuck', 'drawScoreInner', 'drawCelebration'].includes(name)) continue;
      cLayouts++;
      expect(draws(cParts[i + 1] ?? ''), `canvas ${name}`).toBe(true);
    }
    expect(cLayouts).toBeGreaterThanOrEqual(52); // 55 designs, 52 unique layouts (2026-12-20 cull)
    // Native: same, minus the non-layout painters.
    const native = read('modules/live-studio/android/src/main/java/expo/modules/livestudio/ScorePainter.kt');
    const nParts = native.split(/\n  private fun (draw\w+)/);
    let nLayouts = 0;
    for (let i = 1; i < nParts.length; i += 2) {
      const name = nParts[i] as string;
      if (
        ['drawLogo', 'drawOverlayImage', 'drawBug', 'drawConnectionBreak', 'drawStinger', 'drawBarFrame', 'drawBar', 'drawFlipEnergy', 'drawFact', 'drawStrip', 'drawCelebration'].includes(name)
      )
        continue;
      nLayouts++;
      expect(draws(nParts[i + 1] ?? ''), `native ${name}`).toBe(true);
    }
    expect(nLayouts).toBeGreaterThanOrEqual(52);
  });

  it('every RN layout draws the circles (no design left without this over)', () => {
    const bar = readFileSync(join(__dirname, '..', 'src/design/ScoreBar.tsx'), 'utf8');
    const dispatch = [...bar.matchAll(/m\.layout === '(\w+)' \? \(\s*<(\w+)/g)].map((m) => [m[1], m[2]] as const);
    expect(dispatch.length).toBeGreaterThanOrEqual(50); // 52 layouts; bar/glass share dispatch paths
    const bodies = new Map<string, string>();
    const parts = bar.split(/\nfunction (\w+)/);
    for (let i = 1; i < parts.length; i += 2) bodies.set(parts[i] as string, parts[i + 1] ?? '');
    for (const [layout, fn] of dispatch) {
      const body = bodies.get(fn) ?? '';
      const draws = body.includes('m.chips') || body.includes('<Chips') || body.includes('<Balls') || body.includes('OverBoxes');
      expect(draws, `${layout} (${fn})`).toBe(true);
    }
  });
});

describe('replay picker: over dropdown data, this over default, score per ball', () => {
  const events: MatchEvent[] = [
    open,
    ball(4, { boundary: true }), ball(1), ball(0, { extra: 'wide' }), ball(6, { boundary: true }),
    ball(0), ball(2), ball(1),
    { type: 'bowler', player: 'B2' },
    ball(6, { boundary: true }), ball(0, { wicket: { kind: 'bowled', out: 'A2' } }),
  ];
  const data = replayPickerData(setup, events, replay(setup, events));

  it('groups balls over by over with runs, wickets and the score', () => {
    expect(data.overs.map((o) => o.over)).toEqual([1, 2]);
    const [first, second] = data.overs;
    expect(first?.totalRuns).toBe(15);
    expect(first?.scoreAfter).toBe('15-0');
    expect(first?.emptySlots).toBe(0);
    expect(second?.totalRuns).toBe(6);
    expect(second?.wickets).toBe(1);
    expect(second?.scoreAfter).toBe('21-1');
    expect(second?.emptySlots).toBe(4);
  });

  it('this over is the default selection', () => {
    expect(data.currentKey).toBe(data.overs[1]?.key);
    expect(data.overs[1]?.isCurrent).toBe(true);
    expect(data.overs[0]?.isCurrent).toBe(false);
  });

  it('each ball carries its runs and the score after it, left to right', () => {
    const first = data.overs[0];
    expect(first?.balls.map((b) => b.mark.label)).toEqual(['4', '1', 'Wd', '6', '•', '2', '1']);
    expect(first?.balls.map((b) => b.runs)).toEqual([4, 1, 1, 6, 0, 2, 1]);
    expect(first?.balls.map((b) => b.scoreAfter)).toEqual(['4-0', '5-0', '6-0', '12-0', '12-0', '14-0', '15-0']);
    expect(first?.balls.map((b) => b.overBall)).toEqual(['1.1', '1.2', '1.3', '1.3', '1.4', '1.5', '1.6']);
    // Event indices point at the ball events themselves.
    for (const b of first?.balls ?? []) expect(events[b.eventIndex]?.type).toBe('ball');
  });

  it('between overs the default is the over just bowled, not an empty one', () => {
    const done = events.slice(0, 8);
    const d = replayPickerData(setup, done, replay(setup, done));
    expect(d.overs[d.overs.length - 1]?.over).toBe(1);
    expect(d.currentKey).toBe(d.overs[d.overs.length - 1]?.key);
  });

  it('the picker UI is a dropdown with scoreboard circles, not the old pills', () => {
    // Issue 34: the picker is shared (camera/owner/joining) now.
    const picker = readFileSync(join(__dirname, '..', 'src/camera/ReplayBallPicker.tsx'), 'utf8');
    expect(picker).toContain('accessibilityLabel="Select over"');
    expect(picker).toContain('replayPickerData(match.setup, match.events, state');
    expect(picker).toContain('chipFor(b.mark, PALETTE)');
    expect(picker).toContain('(This over)');
    expect(picker).not.toContain('.slice(0, 18)');
  });
});
