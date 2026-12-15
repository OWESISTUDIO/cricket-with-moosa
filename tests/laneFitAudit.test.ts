import { describe, expect, it } from 'vitest';
import { drawLane, drawScore } from '../src/camera/drawScore';
import { scoreModel, type ScoreModel } from '../src/design/scoreModel';
import { DESIGNS } from '../src/design/themes';
import { BAR_BOUNDS, LANE_SURFACE, laneFractions, laneOnBoard, painterBarFitScale, painterBottomMargin, PAINTER_BAR_BOTTOM_MARGIN } from '../src/design/scoreboardSize';
import { replay } from '../src/engine/replay';
import { DEFAULT_RULES, type MatchEvent, type MatchSetup } from '../src/engine/types';

type Box = { x0: number; y0: number; x1: number; y1: number };
type Op = { kind: string; box: Box; text?: string };
const team = (name: string, short: string) => ({ name, short, players: Array.from({ length: 11 }, (_, i) => ({ id: `${short}${i + 1}`, name: `${name} Player ${i + 1}` })) });
const setup: MatchSetup = { id: 'm', title: 'City T20 Final', teams: [team('Silver Wolves', 'SW'), team('Royal Stars', 'RS')], overs: 20, battingFirst: 0, rules: DEFAULT_RULES };
const events: MatchEvent[] = [
  { type: 'openers', striker: 'SW1', nonStriker: 'SW2', bowler: 'RS1' },
  { type: 'ball', runs: 4, boundary: true }, { type: 'ball', runs: 6, boundary: true },
  { type: 'ball', runs: 1 }, { type: 'ball', runs: 0, extra: 'wide' },
];
const state = replay(setup, events);
function modelFor(id: string): ScoreModel {
  const m = scoreModel(state, id, ['#1e7a4c', '#2563a8'], 'Gurmani Cricket Ground');
  return { ...m, score: '188-7', overs: '18.4 / 20', event: null, team: { ...m.team, logo: 'file:///logo.png' }, opponentLogo: 'file:///opp.png' };
}
function record(draw: (ctx: never) => void): Op[] {
  const ops: Op[] = []; let mat = [1, 0, 0, 1, 0, 0]; let clip: Box | null = null;
  const stack: { mat: number[]; clip: Box | null }[] = []; let path: { x: number; y: number }[] = [];
  const props: Record<string, unknown> = { font: '700 20px Arial', textAlign: 'left', textBaseline: 'alphabetic', lineWidth: 1, globalAlpha: 1 };
  const pt = (x: number, y: number) => ({ x: mat[0]! * x + mat[2]! * y + mat[4]!, y: mat[1]! * x + mat[3]! * y + mat[5]! });
  const boxOf = (pts: { x: number; y: number }[]): Box | null => {
    if (!pts.length) return null;
    let b: Box = { x0: 1e9, y0: 1e9, x1: -1e9, y1: -1e9 };
    for (const p of pts) b = { x0: Math.min(b.x0, p.x), y0: Math.min(b.y0, p.y), x1: Math.max(b.x1, p.x), y1: Math.max(b.y1, p.y) };
    if (clip) { b = { x0: Math.max(b.x0, clip.x0), y0: Math.max(b.y0, clip.y0), x1: Math.min(b.x1, clip.x1), y1: Math.min(b.y1, clip.y1) }; if (b.x1 <= b.x0 || b.y1 <= b.y0) return null; }
    return b;
  };
  const push = (kind: string, pts: { x: number; y: number }[], text?: string) => { const box = boxOf(pts); if (box) ops.push({ kind, box, text }); };
  const fontSize = () => Number(/(\\d+(?:\\.\\d+)?)px/.exec(String(props.font))?.[1] ?? 20);
  const ctx: Record<string, unknown> = {
    save: () => stack.push({ mat: [...mat], clip }),
    restore: () => { const s = stack.pop(); if (s) ({ mat, clip } = s); },
    translate: (x: number, y: number) => { mat = [mat[0]!, mat[1]!, mat[2]!, mat[3]!, mat[4]! + mat[0]! * x + mat[2]! * y, mat[5]! + mat[1]! * x + mat[3]! * y]; },
    scale: (x: number, y: number) => { mat = [mat[0]! * x, mat[1]! * x, mat[2]! * y, mat[3]! * y, mat[4]!, mat[5]!]; },
    rotate: (a: number) => { const c = Math.cos(a); const s = Math.sin(a); mat = [mat[0]! * c + mat[2]! * s, mat[1]! * c + mat[3]! * s, -mat[0]! * s + mat[2]! * c, -mat[1]! * s + mat[3]! * c, mat[4]!, mat[5]!]; },
    setTransform: (a: number, b: number, c: number, d: number, e: number, f: number) => (mat = [a, b, c, d, e, f]),
    beginPath: () => (path = []), closePath: () => undefined,
    moveTo: (x: number, y: number) => path.push(pt(x, y)), lineTo: (x: number, y: number) => path.push(pt(x, y)),
    quadraticCurveTo: (cx: number, cy: number, x: number, y: number) => path.push(pt(cx, cy), pt(x, y)),
    bezierCurveTo: (a: number, b: number, c: number, d: number, x: number, y: number) => path.push(pt(a, b), pt(c, d), pt(x, y)),
    arc: (x: number, y: number, r: number) => path.push(pt(x - r, y - r), pt(x + r, y + r)),
    ellipse: (x: number, y: number, rx: number, ry: number) => path.push(pt(x - rx, y - ry), pt(x + rx, y + ry)),
    rect: (x: number, y: number, w: number, h: number) => path.push(pt(x, y), pt(x + w, y + h)),
    roundRect: (x: number, y: number, w: number, h: number) => path.push(pt(x, y), pt(x + w, y + h)),
    clip: () => { const b = boxOf(path); if (b) clip = clip ? { x0: Math.max(clip.x0, b.x0), y0: Math.max(clip.y0, b.y0), x1: Math.min(clip.x1, b.x1), y1: Math.min(clip.y1, b.y1) } : b; },
    fill: () => push('fill', path),
    stroke: () => { const lw = Number(props.lineWidth ?? 1) / 2; push('stroke', path.flatMap((p) => [{ x: p.x - lw, y: p.y - lw }, { x: p.x + lw, y: p.y + lw }])); },
    fillRect: (x: number, y: number, w: number, h: number) => push('fill', [pt(x, y), pt(x + w, y + h)]),
    strokeRect: (x: number, y: number, w: number, h: number) => push('stroke', [pt(x, y), pt(x + w, y + h)]),
    clearRect: () => undefined,
    fillText: (text: string, x: number, y: number) => { const size = fontSize(); const w = text.length * size * 0.52; const align = String(props.textAlign); const x0 = align === 'center' ? x - w / 2 : align === 'right' || align === 'end' ? x - w : x; push('text', [pt(x0, y - size), pt(x0 + w, y + size * 0.3)], text); },
    strokeText: (text: string, x: number, y: number) => (ctx.fillText as (t: string, x: number, y: number) => void)(text, x, y),
    measureText: (text: string) => ({ width: text.length * fontSize() * 0.52 }),
    drawImage: (_i: unknown, x: number, y: number, w?: number, h?: number) => push('image', [pt(x, y), pt(x + (w ?? 100), y + (h ?? 100))]),
    createLinearGradient: () => ({ addColorStop: () => undefined }),
    createRadialGradient: () => ({ addColorStop: () => undefined }),
    createPattern: () => null, setLineDash: () => undefined, getLineDash: () => [],
  };
  const proxy = new Proxy(ctx, { get: (t, k) => (k in t ? t[k as string] : props[k as string]), set: (t, k, v) => { props[k as string] = v; t[k as string] = v; return true; } });
  draw(proxy as never);
  return ops;
}


/**
 * FAISAL, 2026-12-15: "Scoreboard dobara dekhlo sab ke sab 65 designs —
 * 50/100 aur duck ki animation fit hogyi hai ache se?" Every design is
 * rendered in the canvas painter and the lane floor is held to the
 * board's actual painted top surface (median across the lane), the lane
 * ends to the board's actual extent, the parked truck to the lane, and
 * the duck's name plate to off-the-board at both ends of its walk. The
 * measured-box lane (app picture / RN bar) is held inside its box.
 */
describe('every design: 50/100 truck + duck fit the board (canvas painter)', () => {
  it('all 65 designs audited', () => {
    expect(DESIGNS.length).toBe(65);
  });
  const fit = painterBarFitScale(1);
  for (const d of DESIGNS) {
    it(`${d.id} (${d.layout})`, () => {
      const m = modelFor(d.id);
      const ops = record((ctx) => drawScore(ctx, m, { width: 100, height: 100 } as never, 1)).filter((o) => o.kind !== 'text');
      const dy = PAINTER_BAR_BOTTOM_MARGIN - painterBottomMargin(d.layout);
      const nat = (b: Box): Box => ({ x0: 640 + (b.x0 - 640) / fit, x1: 640 + (b.x1 - 640) / fit, y0: 720 + (b.y0 - 720) / fit - dy, y1: 720 + (b.y1 - 720) / fit - dy });
      const nops = ops.map((o) => ({ ...o, box: nat(o.box) }));
      const surf = LANE_SURFACE[d.layout]!;
      const bb = BAR_BOUNDS[d.layout]!;
      const floor = bb.y0 + surf.drop;
      // The board's painted top across the lane: wheels rest on it.
      const tops: number[] = [];
      for (let x = surf.left + 10; x <= surf.right - 10; x += 20) {
        const covering = nops.filter((o) => o.box.x0 <= x && o.box.x1 >= x && o.box.y1 - o.box.y0 > 3 && o.box.x1 - o.box.x0 > 8);
        if (covering.length) tops.push(Math.min(...covering.map((o) => o.box.y0)));
      }
      expect(tops.length, 'lane over painted board').toBeGreaterThan(5);
      const sorted = [...tops].sort((a, b) => a - b);
      const med = sorted[Math.floor(sorted.length / 2)]!;
      // Raised-piece designs (tab/ribbon/badge/clay/arrow/psl/metalshield/
      // depth3d/glassstack/artdeco/neumorph/proud) ride the main plate
      // below the raised piece, so the median top is the plate itself.
      expect(Math.abs(floor - med), `floor ${floor} vs board top ${med}`).toBeLessThanOrEqual(6);
      // Lane ends on the board: painted board exists at both ends.
      for (const x of [surf.left + 6, surf.right - 6]) {
        const covering = nops.filter((o) => o.box.x0 <= x && o.box.x1 >= x && o.box.y0 <= floor + 26 && o.box.y1 >= floor);
        expect(covering.length, `board under lane end x=${x}`).toBeGreaterThan(0);
      }
      // Parked truck wholly on the lane, wheels on the floor line.
      const truck = record((ctx) => drawLane(ctx, { kind: 'truck', main: '100', name: 'SILVER WOLVES PLAYER 1', t: 0.45 }, d.layout, 1, false));
      const body = truck.slice(1);
      const tw: Box = { x0: Math.min(...body.map((o) => o.box.x0)), y0: Math.min(...body.map((o) => o.box.y0)), x1: Math.max(...body.map((o) => o.box.x1)), y1: Math.max(...body.map((o) => o.box.y1)) };
      const laneL = 640 + (surf.left - 640) * fit;
      const laneR = 640 + (surf.right - 640) * fit;
      const floorStream = 720 + (floor + dy - 720) * fit;
      expect(tw.x0, 'truck parked left on board').toBeGreaterThanOrEqual(laneL - 2);
      expect(tw.x1, 'truck parked right on board').toBeLessThanOrEqual(laneR + 2);
      expect(Math.abs(tw.y1 - floorStream), `wheels ${tw.y1} vs floor ${floorStream}`).toBeLessThanOrEqual(3);
      // Duck starts and ends wholly off the board (name plate included).
      for (const t of [0, 1]) {
        const duck = record((ctx) => drawLane(ctx, { kind: 'duck', main: '0', name: 'SILVER WOLVES PLAYER 1', t }, d.layout, 1, false));
        const dx0 = Math.min(...duck.map((o) => o.box.x0));
        const dx1 = Math.max(...duck.map((o) => o.box.x1));
        if (t === 0) expect(dx1, 'duck+plate off board at start').toBeLessThanOrEqual(laneL + 2);
        else expect(dx0, 'duck off board at end').toBeGreaterThanOrEqual(laneR - 2);
      }
      // Measured-box lane stays inside the box, floor inside the body.
      const f = laneFractions(d.layout);
      expect(f.leftFrac).toBeGreaterThanOrEqual(0);
      expect(f.rightFrac).toBeLessThanOrEqual(1);
      expect(f.dropFrac).toBeGreaterThanOrEqual(0);
      expect(f.dropFrac).toBeLessThan(0.6);
      const onBoard = laneOnBoard(d.layout, { x: 90, y: 560, w: 1100, h: 120 });
      expect(onBoard.left).toBeGreaterThanOrEqual(90);
      expect(onBoard.right).toBeLessThanOrEqual(1190);
      expect(onBoard.floor).toBeGreaterThanOrEqual(560);
      expect(onBoard.floor).toBeLessThan(560 + 72);
    });
  }
});
