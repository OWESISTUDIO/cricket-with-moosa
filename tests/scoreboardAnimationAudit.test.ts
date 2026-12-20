import { describe, expect, it } from 'vitest';
import { drawScore } from '../src/camera/drawScore';
import { scoreModel, type ScoreModel } from '../src/design/scoreModel';
import { DESIGNS } from '../src/design/themes';
import { replay } from '../src/engine/replay';
import { DEFAULT_RULES, type MatchEvent, type MatchSetup } from '../src/engine/types';

/**
 * FAISAL, 2026-12-14: "scoreboard ka issue sab designs me check karo —
 * sab ko karna tha." The FOUR/SIX/WICKET animation must not change ANY
 * design's size, layout or logos: only the word animates inside the
 * score zone. This renders every design in the canvas painter at rest
 * and with each event, recording every painted box, and holds the
 * event frame to the resting frame's exact outer bounds and logo boxes.
 */

type Box = { x0: number; y0: number; x1: number; y1: number };
type Op = { kind: string; box: Box; text?: string };

const team = (name: string, short: string) => ({
  name,
  short,
  players: Array.from({ length: 11 }, (_, i) => ({ id: `${short}${String(i + 1)}`, name: `${name} Player ${String(i + 1)}` })),
});
const setup: MatchSetup = {
  id: 'm',
  title: 'City T20 Final',
  teams: [team('Silver Wolves', 'SW'), team('Royal Stars', 'RS')],
  overs: 20,
  battingFirst: 0,
  rules: DEFAULT_RULES,
};
const events: MatchEvent[] = [
  { type: 'openers', striker: 'SW1', nonStriker: 'SW2', bowler: 'RS1' },
  { type: 'ball', runs: 4, boundary: true },
  { type: 'ball', runs: 6, boundary: true },
  { type: 'ball', runs: 1 },
  { type: 'ball', runs: 0, extra: 'wide' },
];
const state = replay(setup, events);

function modelFor(designId: string, event: ScoreModel['event']): ScoreModel {
  const m = scoreModel(state, designId, ['#1e7a4c', '#2563a8'], 'Gurmani Cricket Ground');
  return {
    ...m,
    score: '188-7',
    overs: '18.4 / 20',
    event,
    team: { ...m.team, logo: 'file:///logo.png' },
    opponentLogo: 'file:///opp.png',
  };
}

/** A recording 2d context: every fill/stroke/text/image lands as a box
 * in frame coordinates (transforms + clips applied). */
function record(m: ScoreModel): Op[] {
  const ops: Op[] = [];
  let mat = [1, 0, 0, 1, 0, 0];
  let clip: Box | null = null;
  const stack: { mat: number[]; clip: Box | null }[] = [];
  let path: { x: number; y: number }[] = [];
  const props: Record<string, unknown> = { font: '700 20px Arial', textAlign: 'left', textBaseline: 'alphabetic', lineWidth: 1, globalAlpha: 1 };
  const pt = (x: number, y: number) => ({ x: mat[0]! * x + mat[2]! * y + mat[4]!, y: mat[1]! * x + mat[3]! * y + mat[5]! });
  const boxOf = (pts: { x: number; y: number }[]): Box | null => {
    if (!pts.length) return null;
    let b: Box = { x0: 1e9, y0: 1e9, x1: -1e9, y1: -1e9 };
    for (const p of pts) {
      b = { x0: Math.min(b.x0, p.x), y0: Math.min(b.y0, p.y), x1: Math.max(b.x1, p.x), y1: Math.max(b.y1, p.y) };
    }
    if (clip) {
      b = { x0: Math.max(b.x0, clip.x0), y0: Math.max(b.y0, clip.y0), x1: Math.min(b.x1, clip.x1), y1: Math.min(b.y1, clip.y1) };
      if (b.x1 <= b.x0 || b.y1 <= b.y0) return null;
    }
    return b;
  };
  const push = (kind: string, pts: { x: number; y: number }[], text?: string) => {
    const box = boxOf(pts);
    if (box) ops.push({ kind, box, text });
  };
  const fontSize = () => Number(/(\d+(?:\.\d+)?)px/.exec(String(props.font))?.[1] ?? 20);
  const ctx: Record<string, unknown> = {
    ...props,
    save: () => stack.push({ mat: [...mat], clip }),
    restore: () => {
      const s = stack.pop();
      if (s) ({ mat, clip } = s);
    },
    translate: (x: number, y: number) => {
      mat = [mat[0]!, mat[1]!, mat[2]!, mat[3]!, mat[4]! + mat[0]! * x + mat[2]! * y, mat[5]! + mat[1]! * x + mat[3]! * y];
    },
    scale: (x: number, y: number) => {
      mat = [mat[0]! * x, mat[1]! * x, mat[2]! * y, mat[3]! * y, mat[4]!, mat[5]!];
    },
    rotate: (a: number) => {
      const c = Math.cos(a);
      const s = Math.sin(a);
      mat = [mat[0]! * c + mat[2]! * s, mat[1]! * c + mat[3]! * s, -mat[0]! * s + mat[2]! * c, -mat[1]! * s + mat[3]! * c, mat[4]!, mat[5]!];
    },
    setTransform: (a: number, b: number, c: number, d: number, e: number, f: number) => (mat = [a, b, c, d, e, f]),
    beginPath: () => (path = []),
    closePath: () => undefined,
    moveTo: (x: number, y: number) => path.push(pt(x, y)),
    lineTo: (x: number, y: number) => path.push(pt(x, y)),
    quadraticCurveTo: (cx: number, cy: number, x: number, y: number) => path.push(pt(cx, cy), pt(x, y)),
    bezierCurveTo: (a: number, b: number, c: number, d: number, x: number, y: number) => path.push(pt(a, b), pt(c, d), pt(x, y)),
    arc: (x: number, y: number, r: number) => path.push(pt(x - r, y - r), pt(x + r, y + r)),
    ellipse: (x: number, y: number, rx: number, ry: number) => path.push(pt(x - rx, y - ry), pt(x + rx, y + ry)),
    rect: (x: number, y: number, w: number, h: number) => path.push(pt(x, y), pt(x + w, y + h)),
    roundRect: (x: number, y: number, w: number, h: number) => path.push(pt(x, y), pt(x + w, y + h)),
    clip: () => {
      const b = boxOf(path);
      if (b) clip = clip ? { x0: Math.max(clip.x0, b.x0), y0: Math.max(clip.y0, b.y0), x1: Math.min(clip.x1, b.x1), y1: Math.min(clip.y1, b.y1) } : b;
    },
    fill: () => push('fill', path),
    stroke: () => {
      const lw = Number(props.lineWidth ?? 1) / 2;
      push('stroke', path.flatMap((p) => [{ x: p.x - lw, y: p.y - lw }, { x: p.x + lw, y: p.y + lw }]));
    },
    fillRect: (x: number, y: number, w: number, h: number) => push('fill', [pt(x, y), pt(x + w, y + h)]),
    strokeRect: (x: number, y: number, w: number, h: number) => push('stroke', [pt(x, y), pt(x + w, y + h)]),
    clearRect: () => undefined,
    fillText: (text: string, x: number, y: number) => {
      const size = fontSize();
      const w = text.length * size * 0.52;
      const align = String(props.textAlign);
      const x0 = align === 'center' ? x - w / 2 : align === 'right' || align === 'end' ? x - w : x;
      push('text', [pt(x0, y - size), pt(x0 + w, y + size * 0.3)], text);
    },
    strokeText: (text: string, x: number, y: number) => (ctx.fillText as (t: string, x: number, y: number) => void)(text, x, y),
    measureText: (text: string) => ({ width: text.length * fontSize() * 0.52 }),
    drawImage: (_img: unknown, x: number, y: number, w?: number, h?: number) =>
      push('image', [pt(x, y), pt(x + (w ?? 100), y + (h ?? 100))]),
    createLinearGradient: () => ({ addColorStop: () => undefined }),
    createRadialGradient: () => ({ addColorStop: () => undefined }),
    createPattern: () => null,
    setLineDash: () => undefined,
    getLineDash: () => [],
  };
  const proxy = new Proxy(ctx, {
    get: (t, k) => (k in t ? t[k as string] : props[k as string]),
    set: (t, k, v) => {
      props[k as string] = v;
      t[k as string] = v;
      return true;
    },
  });
  drawScore(proxy as never, m, { width: 100, height: 100 } as never, 1);
  return ops;
}

const bounds = (ops: Op[]): Box => ({
  x0: Math.min(...ops.map((o) => o.box.x0)),
  y0: Math.min(...ops.map((o) => o.box.y0)),
  x1: Math.max(...ops.map((o) => o.box.x1)),
  y1: Math.max(...ops.map((o) => o.box.y1)),
});
const near = (a: number, b: number, tol = 1.5) => Math.abs(a - b) <= tol;
const sameBox = (a: Box, b: Box, tol = 1.5) => near(a.x0, b.x0, tol) && near(a.y0, b.y0, tol) && near(a.x1, b.x1, tol) && near(a.y1, b.y1, tol);

const EVENTS: NonNullable<ScoreModel['event']>[] = [
  { kind: 'four', label: 'FOUR', colour: '#2563a8' },
  { kind: 'six', label: 'SIX', colour: '#7c3aed' },
  { kind: 'wicket', label: 'WICKET', colour: '#c2412d' },
];

describe('every design: FOUR/SIX/WICKET keeps size, layout and logos (canvas painter)', () => {
  it('all 55 designs audited', () => {
    expect(DESIGNS.length).toBe(55);
  });
  for (const d of DESIGNS) {
    it(`${d.id} (${d.layout})`, () => {
      const rest = record(modelFor(d.id, null));
      // Size/layout is judged on painted shapes; text boxes here are
      // measured approximations, held separately to inside the bar.
      const restBounds = bounds(rest.filter((o) => o.kind !== 'text'));
      const restImages = rest.filter((o) => o.kind === 'image').map((o) => o.box);
      for (const ev of EVENTS) {
        const ops = record(modelFor(d.id, ev));
        // The word is actually shown.
        expect(ops.some((o) => o.kind === 'text' && o.text?.includes(ev.label)), `${ev.label} word`).toBe(true);
        // Outer bounds identical to rest: no growth, no shift.
        const b = bounds(ops.filter((o) => o.kind !== 'text'));
        expect(sameBox(b, restBounds), `${ev.label} bounds ${JSON.stringify(b)} vs rest ${JSON.stringify(restBounds)}`).toBe(true);
        // The word itself stays inside the resting bar.
        for (const o of ops.filter((x) => x.kind === 'text' && x.text?.includes(ev.label))) {
          expect(
            o.box.x0 >= restBounds.x0 - 2 && o.box.x1 <= restBounds.x1 + 2 && o.box.y0 >= restBounds.y0 - 6 && o.box.y1 <= restBounds.y1 + 2,
            `${ev.label} word box ${JSON.stringify(o.box)} inside ${JSON.stringify(restBounds)}`,
          ).toBe(true);
        }
        // Logos painted in exactly the same boxes.
        const images = ops.filter((o) => o.kind === 'image').map((o) => o.box);
        expect(images.length, `${ev.label} logo count`).toBe(restImages.length);
        images.forEach((box, i) => expect(sameBox(box, restImages[i]!), `${ev.label} logo ${i}`).toBe(true));
      }
    });
  }
});

describe('every design: zone table + RN + native parity', () => {
  it('stream picture carries the word in the score slot; nothing measured onto it', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const kt = readFileSync(join(__dirname, '..', 'modules/live-studio/android/src/main/java/expo/modules/livestudio/ScorePainter.kt'), 'utf8');
    // FAISAL, 2026-12-14 evening: measuring a zone onto the app picture
    // landed SIX below the score. The picture itself now carries the
    // word in the score's own slot; no zone table may come back.
    expect(kt).not.toContain('flipZone');
    const cap = readFileSync(join(__dirname, '..', 'src/camera/OverlayCapture.tsx'), 'utf8');
    expect(cap).toContain('stillFlip={flipShown}');
    const rn = readFileSync(join(__dirname, '..', 'src/design/ScoreBar.tsx'), 'utf8');
    expect(rn).toContain('stillFlip');
  });
  it('RN: every layout flips its own score zone, no whole-bar overlay', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const rn = readFileSync(join(__dirname, '..', 'src/design/ScoreBar.tsx'), 'utf8');
    const zoneLine = /const ZONE_FLIP = new Set\(\[([^\]]+)\]\)/.exec(rn)?.[1] ?? '';
    for (const l of new Set(DESIGNS.map((d) => d.layout))) {
      expect(zoneLine, `RN zone flip ${l}`).toContain(`'${l}'`);
    }
    // The formerly-overlay layouts render FlipScore (11 after FAISAL's
    // 2026-12-20 design cull); Proud has no band.
    expect(rn.match(/<FlipScore/g)?.length).toBeGreaterThanOrEqual(11);
    expect(rn).not.toContain('ProudBand');
    expect(rn).not.toContain('left: -90');
  });
  it('native fallback painter: no proud band beyond the bar', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const kt = readFileSync(join(__dirname, '..', 'modules/live-studio/android/src/main/java/expo/modules/livestudio/ScorePainter.kt'), 'utf8');
    expect(kt).not.toContain('RectF(-50f, 552f, 1330f, 656f)');
  });
  it('canvas: no band beyond the bar', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const cv = readFileSync(join(__dirname, '..', 'src/camera/drawScore.ts'), 'utf8');
    expect(cv).not.toContain('fillRect(-50, 552, 1380, 104)');
  });
});
