import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSyncExternalStore } from 'react';

/**
 * The scoreboard size choice (item 85): Chhota / Normal / Bara. One factor,
 * applied everywhere the scoreboard is drawn big: the stream overlay the
 * camera phone captures (OverlayCapture), the in-app live page's bar, and
 * the native fallback painter (through the LiveStudio `barScale` prop).
 * It is NOT the Live plan's "Score bar" Small/Medium choice — that one
 * changes the overlay's capture frame (and with it every graphic in it);
 * this one scales only the bar itself, about its bottom edge, so the bar
 * grows up from where it sits instead of drifting.
 *
 * The factors are deliberately modest: Bara at 1.2 fills the frame width
 * from the bar's usual ~83% share; Chhota at 0.85 leaves clear air around
 * it. Anything wilder starts clipping team names on narrow designs.
 */
export type ScoreboardSize = 'small' | 'normal' | 'large';

export const SCOREBOARD_SIZES: readonly ScoreboardSize[] = ['small', 'normal', 'large'];

export const SCOREBOARD_SIZE_FACTOR: Readonly<Record<ScoreboardSize, number>> = {
  small: 0.85,
  normal: 1,
  large: 1.2,
};

export function isScoreboardSize(x: unknown): x is ScoreboardSize {
  return x === 'small' || x === 'normal' || x === 'large';
}

/** The factor for a choice; anything unreadable is Normal (1). */
export function scoreboardFactor(size: unknown): number {
  return isScoreboardSize(size) ? SCOREBOARD_SIZE_FACTOR[size] : 1;
}

/**
 * The layout width a bar of `contentWidth` is laid out at so that, scaled
 * by `factor` about its bottom edge, it lands exactly on `contentWidth`
 * when Bara and inside it when Chhota. Pure layout math, shared by the
 * overlay capture and the live page.
 */
export function scaledBarLayoutWidth(contentWidth: number, factor: number): number {
  if (!(factor > 0) || !(contentWidth > 0)) return contentWidth;
  return contentWidth / factor;
}

/**
 * The width inside a frame the bar may occupy at its largest: the frame
 * less a safe side inset, so even Bara keeps clear air between the team
 * badges and the frame's edges (the phone preview centre-crops wider
 * screens, which eats the outermost pixels first — FAISAL, 2026-12-11:
 * badges clipped off both sides). The inset is 56/1280 of the frame
 * (28 a side on the 1280 stream frame), never less than `minInset` in
 * total on small frames.
 */
export function barContentWidth(frameWidth: number, minInset = 36): number {
  if (!(frameWidth > 0)) return frameWidth;
  return frameWidth - Math.max(minInset, (frameWidth * 56) / 1280);
}

/**
 * The native/canvas painters draw in a fixed 1280-wide frame, and their
 * widest design (Arrow, tips at x=14 and x=1270) spans 1256 of it —
 * 98% of the frame, far wider than the app-drawn bar it replaces during
 * a FOUR/SIX/WICKET flip (the RN bar caps at 1100). That mismatch is
 * why the scoreboard visibly GREW and clipped its badges the moment a
 * flip started (FAISAL, 2026-12-11), and Bara's raw 1.2 scale pushed it
 * clean out of the frame. So the painter's scale is normalised: at
 * Normal the widest span lands on the RN bar's 1100, Chhota/Bara move
 * it from there, and the result is capped at a safe 1224 span (28 a
 * side) whatever the factor. Mirrored in ScorePainter.kt.
 */
export const PAINTER_BAR_SPAN = 1256;
export const PAINTER_BAR_TARGET_SPAN = 1100;
export const PAINTER_BAR_SAFE_SPAN = 1224;

/**
 * ONE bar geometry for every renderer (FAISAL, 2026-12-11): the bar grew
 * on a FOUR/SIX/WICKET flip and shrank back after, because the resting
 * bar (the RN picture) and the flip bar (native painter / web canvas)
 * were sized by different rules — the Medium capture frame made the RN
 * bar 1224 wide and a third taller than the flip bar, and even on the
 * Small frame the flip bar sat lower and taller. His ruling: the
 * ANIMATION bar's look and size is the one to keep ALWAYS — so the
 * resting RN bar now adopts the flip bar's geometry (span, height and
 * bottom position) at every size setting, never the other way round.
 *
 * The flip bar's geometry, in stream units (1280×720 wide, 720×1280
 * upright): span = 1100 × factor capped at the safe 1224 (upright:
 * 680 × factor capped at 688); the painter's natural drawing is
 * 1256 wide and ~1.176× the RN bar's natural height (Arrow 160 vs
 * 136, generic 114 vs 97 — the designs were mirrored at that ratio),
 * scaled by fitScale = span/1256 about the frame's bottom-centre, its
 * bottom edge landing 28×fitScale above the frame's bottom (the few
 * layouts drawn with a different bottom margin are translated onto
 * that line — see painterBottomMargin). The RN bar is laid out at its
 * natural 1100 (680 upright) and scaled so its span, height and
 * bottom edge land exactly there, whatever capture frame (Small
 * 1280 / Medium 960) the picture is drawn in.
 */
export const PAINTER_BAR_BOTTOM_MARGIN = 28;
export const PAINTER_HEIGHT_RATIO = 1.176;
export const RN_BAR_LAYOUT_WIDTH = 1100;
export const RN_BAR_LAYOUT_WIDTH_UPRIGHT = 680;
export const PAINTER_BAR_SPAN_UPRIGHT = 680;
export const PAINTER_BAR_SAFE_SPAN_UPRIGHT = 688;

export interface BarGeometry {
  /** Bar span in stream units — identical for RN, native and canvas. */
  span: number;
  /** The painter/canvas scale about the frame's bottom-centre. */
  fitScale: number;
  /** Bottom edge's distance from the frame's bottom, stream units. */
  bottomMargin: number;
  /** The RN bar's natural layout width. */
  layoutWidth: number;
  /** RN scale (stream units per layout unit) horizontally / vertically. */
  rnScaleX: number;
  rnScaleY: number;
}

export function barGeometry(factor: number, upright = false): BarGeometry {
  const f = factor > 0 ? factor : 1;
  if (upright) {
    const span = Math.min(PAINTER_BAR_SPAN_UPRIGHT * f, PAINTER_BAR_SAFE_SPAN_UPRIGHT);
    const fitScale = span / PAINTER_BAR_SPAN_UPRIGHT;
    return {
      span,
      fitScale,
      bottomMargin: 40 * fitScale,
      layoutWidth: RN_BAR_LAYOUT_WIDTH_UPRIGHT,
      rnScaleX: span / RN_BAR_LAYOUT_WIDTH_UPRIGHT,
      rnScaleY: fitScale,
    };
  }
  const span = Math.min(PAINTER_BAR_TARGET_SPAN * f, PAINTER_BAR_SAFE_SPAN);
  const fitScale = span / PAINTER_BAR_SPAN;
  return {
    span,
    fitScale,
    bottomMargin: PAINTER_BAR_BOTTOM_MARGIN * fitScale,
    layoutWidth: RN_BAR_LAYOUT_WIDTH,
    rnScaleX: span / RN_BAR_LAYOUT_WIDTH,
    rnScaleY: fitScale * PAINTER_HEIGHT_RATIO,
  };
}

export function painterBarFitScale(factor: number, upright = false): number {
  return barGeometry(factor, upright).fitScale;
}

/**
 * The bottom margin a painter layout is drawn with, in its natural
 * 1280×720 coordinates. Most layouts end 28 above the frame's bottom;
 * these few end elsewhere and are translated onto the shared line so
 * the flip bar's bottom edge never jumps. Mirrored in ScorePainter.kt.
 */
export function painterBottomMargin(layout: string): number {
  switch (layout) {
    case 'arrow':
      return 16;
    case 'psl':
      return 40;
    case 'grand':
      return 0;
    case 'probug':
      return 12;
    case 'glassleague':
      return 30;
    default:
      return PAINTER_BAR_BOTTOM_MARGIN;
  }
}

/**
 * The RN capture bar's transform inside a capture frame of
 * `frameW`×`frameH` (Small 1280×720 / Medium 960×540, upright
 * swapped), so that when the picture is stretched onto the stream the
 * bar lands on the flip bar's exact span, height and bottom edge.
 */
export function captureBarTransform(
  frameW: number,
  frameH: number,
  factor: number,
  upright = false,
): { layoutWidth: number; scaleX: number; scaleY: number; bottomMargin: number } {
  const g = barGeometry(factor, upright);
  const streamW = upright ? 720 : 1280;
  const streamH = upright ? 1280 : 720;
  return {
    layoutWidth: g.layoutWidth,
    scaleX: (g.rnScaleX * frameW) / streamW,
    scaleY: (g.rnScaleY * frameH) / streamH,
    bottomMargin: (g.bottomMargin * frameH) / streamH,
  };
}

/**
 * Each layout's outer bounds in the painters' natural 1280×720
 * coordinates (measured from the canvas painter with a long-names
 * model, 2026-12-13 audit). The free-hit gold frame / thriller red
 * frame is stroked around these bounds by the canvas and native
 * painters — the RN bar frames itself the same way — so the frame
 * hugs the bar in EVERY renderer and appears/disappears with the
 * model flag alone. Before this, only the RN picture carried the
 * frame: on the stream it vanished during a flip (native bar) and
 * came back after, and read as "stuck" (FAISAL, 2026-12-13).
 * Mirrored in ScorePainter.kt (barBounds).
 */
export interface BarBounds { x0: number; y0: number; x1: number; y1: number }
const FULL: BarBounds = { x0: 40, y0: 540, x1: 1240, y1: 692 };
export const BAR_BOUNDS: Readonly<Record<string, BarBounds>> = {
  bar: { x0: 40, y0: 578, x1: 1240, y1: 692 },
  tvbug: { x0: 40, y0: 578, x1: 1240, y1: 692 },
  pills: { x0: 40, y0: 584, x1: 1240, y1: 692 },
  ticker: { x0: 40, y0: 567, x1: 1240, y1: 692 },
  angled: { x0: 40, y0: 565, x1: 1232, y1: 692 },
  corner: { x0: 40, y0: 422, x1: 444, y1: 692 },
  glass: { x0: 40, y0: 576, x1: 1240, y1: 692 },
  split: { x0: 40, y0: 558, x1: 1240, y1: 692 },
  stack: { x0: 40, y0: 444, x1: 460, y1: 692 },
  minimal: { x0: 40, y0: 626, x1: 692, y1: 692 },
  tab: { x0: 40, y0: 528, x1: 1240, y1: 692 },
  ribbon: { x0: 40, y0: 528, x1: 1240, y1: 692 },
  neonline: { x0: 40, y0: 576, x1: 1240, y1: 692 },
  blocks: { x0: 40, y0: 612, x1: 1240, y1: 692 },
  badge: { x0: 40, y0: 584, x1: 1240, y1: 700 },
  bug: { x0: 366, y0: 588, x1: 914, y1: 692 },
  lowerthird: { x0: 40, y0: 540, x1: 1240, y1: 692 },
  gradient: { x0: 40, y0: 576, x1: 1240, y1: 692 },
  probug: { x0: 36, y0: 592, x1: 1244, y1: 708 },
  glassleague: { x0: 28, y0: 529, x1: 1252, y1: 688 },
  grand: { x0: 28, y0: 573, x1: 1252, y1: 720 },
  psl: { x0: 40, y0: 548, x1: 1240, y1: 688 },
  depth3d: { x0: 42, y0: 571, x1: 1238, y1: 696 },
  glassstack: { x0: 28, y0: 558, x1: 1252, y1: 700 },
  metalshield: { x0: 58, y0: 573, x1: 1222, y1: 700 },
  clay: { x0: 46, y0: 518, x1: 1234, y1: 702 },
  anglesteps: { x0: 40, y0: 566, x1: 1242, y1: 702 },
  waves: { x0: 40, y0: 560, x1: 1240, y1: 648 },
  versus: { x0: 40, y0: 556, x1: 1240, y1: 648 },
  cardstack: { x0: 40, y0: 462, x1: 1240, y1: 670 },
  equation: { x0: 40, y0: 560, x1: 1240, y1: 648 },
  proud: { x0: 40, y0: 550, x1: 1240, y1: 658 },
  neumorph: { x0: 39, y0: 533, x1: 1241, y1: 696 },
  glassmorph: { x0: 46, y0: 542, x1: 1234, y1: 688 },
  skeuo: { x0: 46, y0: 536, x1: 1234, y1: 694 },
  brutal: { x0: 46, y0: 536, x1: 1241, y1: 706 },
  slim: { x0: 46, y0: 590, x1: 1234, y1: 682 },
  maximal: { x0: 46, y0: 520, x1: 1246, y1: 668 },
  bento: { x0: 40, y0: 524, x1: 1240, y1: 700 },
  y2k: { x0: 40, y0: 530, x1: 1240, y1: 681 },
  retrofuture: { x0: 40, y0: 536, x1: 1240, y1: 694 },
  swiss: { x0: 46, y0: 542, x1: 1240, y1: 700 },
  memphis: { x0: 46, y0: 532, x1: 1234, y1: 700 },
  cyberpunk: { x0: 46, y0: 532, x1: 1234, y1: 700 },
  flat3d: { x0: 46, y0: 540, x1: 1234, y1: 700 },
  isometric: { x0: 46, y0: 535, x1: 1234, y1: 700 },
  liquid: { x0: 46, y0: 532, x1: 1234, y1: 700 },
  organic: { x0: 46, y0: 532, x1: 1234, y1: 700 },
  holographic: { x0: 46, y0: 532, x1: 1234, y1: 700 },
  metallic3d: { x0: 46, y0: 532, x1: 1234, y1: 700 },
  hud: { x0: 46, y0: 532, x1: 1234, y1: 700 },
  material: { x0: 46, y0: 532, x1: 1234, y1: 700 },
  artdeco: { x0: 46, y0: 528, x1: 1234, y1: 700 },
  vaporwave: { x0: 46, y0: 532, x1: 1234, y1: 700 },
  synthwave: { x0: 46, y0: 532, x1: 1234, y1: 700 },
  neobrutal: { x0: 46, y0: 532, x1: 1234, y1: 700 },
  glassneon: { x0: 46, y0: 532, x1: 1234, y1: 700 },
  editorial: { x0: 46, y0: 532, x1: 1234, y1: 700 },
  retrobroadcast: { x0: 46, y0: 532, x1: 1234, y1: 700 },
  modernbroadcast: { x0: 46, y0: 532, x1: 1234, y1: 700 },
  led: { x0: 46, y0: 532, x1: 1234, y1: 700 },
  arrow: { x0: 14, y0: 544, x1: 1270, y1: 700 },
};

export function barBounds(layout: string): BarBounds {
  return BAR_BOUNDS[layout] ?? FULL;
}

/**
 * The lane each design's truck (50/100) and duck (0) actually drive on
 * (FAISAL, 2026-12-15: "har scoreboard ke hisab se set karo — ayse lage ke
 * scoreboard ke ooper truck chal raha hai, scoreboard ka hissa hai, jese
 * SIX wali animation"). One entry per layout, in the painters' natural
 * 1280x720 coordinates: `left`/`right` are the running surface's ends (the
 * board's own top edge, inset past its corners/badges/points — corner,
 * stack, minimal and bug are narrow boards, so the lane is narrow too and
 * the truck parks on the board, never in the air beside it); `drop` is how
 * far below the layout's topmost point that surface sits (tab/ribbon/clay
 * carry a raised piece above the main top the wheels roll on; angled and
 * waves slant/curve, so the wheels ride the middle of the slant); `scale`
 * sizes the characters to the board's height. Mirrored in LanePainter.kt.
 */
export interface LaneSurface { left: number; right: number; drop: number; scale: number }
export const LANE_SURFACE: Readonly<Record<string, LaneSurface>> = {
  bar: { left: 50, right: 1230, drop: 0, scale: 1.15 },
  tvbug: { left: 50, right: 1230, drop: 0, scale: 1.15 },
  pills: { left: 46, right: 1234, drop: 0, scale: 1.15 },
  ticker: { left: 50, right: 1230, drop: 0, scale: 1.15 },
  angled: { left: 66, right: 1206, drop: 0, scale: 1.15 },
  corner: { left: 48, right: 436, drop: 0, scale: 1.05 },
  glass: { left: 50, right: 1230, drop: 0, scale: 1.15 },
  split: { left: 50, right: 1230, drop: 0, scale: 1.05 },
  stack: { left: 48, right: 452, drop: 0, scale: 1.05 },
  minimal: { left: 66, right: 682, drop: 0, scale: 0.95 },
  tab: { left: 50, right: 1230, drop: 54, scale: 1.1 },
  ribbon: { left: 50, right: 1230, drop: 50, scale: 1.1 },
  neonline: { left: 52, right: 1228, drop: 0, scale: 1.15 },
  blocks: { left: 50, right: 1230, drop: 0, scale: 1.0 },
  badge: { left: 70, right: 1210, drop: 24, scale: 1.1 },
  bug: { left: 486, right: 794, drop: 0, scale: 1.0 },
  lowerthird: { left: 50, right: 1230, drop: 38, scale: 1.1 },
  gradient: { left: 50, right: 1230, drop: 0, scale: 1.15 },
  probug: { left: 60, right: 1004, drop: 0, scale: 1.1 },
  glassleague: { left: 44, right: 1236, drop: 1, scale: 1.1 },
  grand: { left: 42, right: 1238, drop: 0, scale: 1.15 },
  psl: { left: 52, right: 1228, drop: 16, scale: 1.1 },
  depth3d: { left: 58, right: 1222, drop: 7, scale: 1.05 },
  glassstack: { left: 44, right: 1236, drop: 3, scale: 1.1 },
  metalshield: { left: 92, right: 1188, drop: 11, scale: 1.15 },
  clay: { left: 64, right: 1216, drop: 22, scale: 1.15 },
  anglesteps: { left: 66, right: 1216, drop: 0, scale: 1.15 },
  waves: { left: 70, right: 1210, drop: 0, scale: 1.05 },
  versus: { left: 70, right: 1210, drop: 0, scale: 1.05 },
  cardstack: { left: 50, right: 1230, drop: 0, scale: 1.15 },
  equation: { left: 60, right: 1220, drop: 0, scale: 1.05 },
  proud: { left: 60, right: 1220, drop: 10, scale: 1.1 },
  neumorph: { left: 53, right: 1227, drop: 0, scale: 1.1 },
  glassmorph: { left: 60, right: 1220, drop: 0, scale: 1.18 },
  skeuo: { left: 60, right: 1220, drop: 0, scale: 1.18 },
  brutal: { left: 60, right: 1227, drop: 0, scale: 1.18 },
  slim: { left: 58, right: 1222, drop: 0, scale: 0.95 },
  maximal: { left: 60, right: 1232, drop: 0, scale: 1.15 },
  bento: { left: 52, right: 1228, drop: 0, scale: 1.15 },
  y2k: { left: 54, right: 1226, drop: 0, scale: 1.18 },
  retrofuture: { left: 54, right: 1226, drop: 0, scale: 1.18 },
  swiss: { left: 60, right: 1226, drop: 0, scale: 1.18 },
  memphis: { left: 60, right: 1220, drop: 0, scale: 1.18 },
  cyberpunk: { left: 60, right: 1220, drop: 0, scale: 1.18 },
  flat3d: { left: 60, right: 1168, drop: 0, scale: 1.18 },
  isometric: { left: 60, right: 1168, drop: 0, scale: 1.18 },
  liquid: { left: 60, right: 1220, drop: 0, scale: 1.18 },
  organic: { left: 60, right: 1220, drop: 0, scale: 1.18 },
  holographic: { left: 60, right: 1220, drop: 0, scale: 1.18 },
  metallic3d: { left: 60, right: 1220, drop: 0, scale: 1.18 },
  hud: { left: 60, right: 1220, drop: 0, scale: 1.18 },
  material: { left: 60, right: 1220, drop: 0, scale: 1.18 },
  artdeco: { left: 60, right: 1220, drop: 4, scale: 1.18 },
  vaporwave: { left: 60, right: 1220, drop: 0, scale: 1.18 },
  synthwave: { left: 60, right: 1220, drop: 0, scale: 1.18 },
  neobrutal: { left: 60, right: 1220, drop: 0, scale: 1.18 },
  glassneon: { left: 60, right: 1220, drop: 0, scale: 1.18 },
  editorial: { left: 60, right: 1220, drop: 0, scale: 1.18 },
  retrobroadcast: { left: 60, right: 1220, drop: 0, scale: 1.18 },
  modernbroadcast: { left: 60, right: 1220, drop: 0, scale: 1.18 },
  led: { left: 60, right: 1220, drop: 0, scale: 1.18 },
  arrow: { left: 84, right: 1200, drop: 26, scale: 1.2 },
};

export function laneSurface(layout: string): LaneSurface {
  return LANE_SURFACE[layout] ?? { left: 50, right: 1230, drop: 0, scale: 1.15 };
}

/** The app-drawn board's measured box in stream units (1280x720 wide,
 * 720x1280 upright): where the RN scoreboard actually landed in the
 * captured picture. The lane rides THIS box over the picture — the
 * painter's natural bounds are a different drawing (taller, wider,
 * full-width even for the corner/stack/minimal/bug boards), and using
 * them floated the truck above those boards and parked it beside them
 * (FAISAL, 2026-12-15 recheck of all 65 designs). */
export interface BoardBox { x: number; y: number; w: number; h: number }

/** Designs whose RN raised piece is a bigger share of the body than the
 * painter's (tab/ribbon/lower-third tags): the drop as a fraction of the
 * measured body height, so the wheels land on the RN plate, not the tag. */
export const LANE_RN_DROP_FRAC: Readonly<Record<string, number>> = {
  tab: 0.45,
  ribbon: 0.46,
  lowerthird: 0.37,
};

/** One design's lane as fractions of its board box: where the running
 * surface starts/ends across the board, how far below the board's top
 * it sits, and the character scale. Derived from LANE_SURFACE against
 * BAR_BOUNDS, so the measured-box lane and the painter lane agree. */
export function laneFractions(layout: string): { leftFrac: number; rightFrac: number; dropFrac: number; scale: number } {
  const surf = laneSurface(layout);
  const b = barBounds(layout);
  const w = Math.max(1, b.x1 - b.x0);
  const h = Math.max(1, b.y1 - b.y0);
  return {
    leftFrac: (surf.left - b.x0) / w,
    rightFrac: (surf.right - b.x0) / w,
    dropFrac: LANE_RN_DROP_FRAC[layout] ?? surf.drop / h,
    scale: surf.scale,
  };
}

/** The lane on a measured board box, in the box's own coordinates. */
export function laneOnBoard(layout: string, box: BoardBox): { left: number; right: number; floor: number; scale: number } {
  const f = laneFractions(layout);
  return {
    left: box.x + f.leftFrac * box.w,
    right: box.x + f.rightFrac * box.w,
    floor: box.y + f.dropFrac * box.h,
    scale: f.scale,
  };
}

/** The frame colour for the bar's special state, or null: a thriller
 * chase frames red, a live free hit frames gold (RN ScoreBar parity). */

export function barFrameColour(m: { thriller: boolean; freeHit: boolean }): string | null {
  return m.thriller ? '#E11D2E' : m.freeHit ? '#FFC93C' : null;
}

const KEY = 'cwm:scoreboardSize';

let size: ScoreboardSize = 'normal';
let loaded = false;
let loadPromise: Promise<void> | null = null;
/** A choice made while the saved size was still reading wins over it. */
let changedBeforeLoad = false;
const listeners = new Set<() => void>();

function emit(): void {
  for (const l of listeners) l();
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export function loadScoreboardSize(): Promise<void> {
  if (loaded) return Promise.resolve();
  loadPromise ??= (async () => {
    try {
      const raw = await AsyncStorage.getItem(KEY);
      if (!changedBeforeLoad && isScoreboardSize(raw)) size = raw;
      loaded = true;
    } catch {
      // Unreadable: the next load call retries; a choice already made
      // (changedBeforeLoad) still wins over that retry's stale read.
    }
    emit();
  })().finally(() => {
    loadPromise = null;
  });
  return loadPromise;
}

export function useScoreboardSize(): { size: ScoreboardSize; factor: number } {
  const s = useSyncExternalStore(subscribe, () => size);
  return { size: s, factor: SCOREBOARD_SIZE_FACTOR[s] };
}

/** The current factor without a hook (one-shot readers: the camera screen). */
export function currentScoreboardFactor(): number {
  return SCOREBOARD_SIZE_FACTOR[size];
}

export async function setScoreboardSize(next: ScoreboardSize): Promise<void> {
  if (!isScoreboardSize(next)) return;
  size = next;
  if (!loaded) changedBeforeLoad = true;
  loaded = true;
  emit();
  try {
    await AsyncStorage.setItem(KEY, next);
  } catch {
    // The choice still applies for this session.
  }
}
