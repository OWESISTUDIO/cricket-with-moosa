import type { Chip, Moment, RotFact, ScoreModel } from '@/design/scoreModel';
import { PAINTER_BAR_BOTTOM_MARGIN, barBounds, barFrameColour, laneOnBoard, laneSurface, painterBarFitScale, painterBottomMargin, type BoardBox } from '@/design/scoreboardSize';
import { broadcastColour, readableOn, shadeHex } from '@/design/themes';

/**
 * Draws the scoreboard into the video itself, so YouTube and Facebook viewers see exactly what
 * the app shows. Coordinates are for a 1280×720 frame. Mirrors the Kotlin ScorePainter: slanted
 * team block, score, batters, bowler + this over, and the information strip underneath.
 */
export const FRAME = { w: 1280, h: 720 };

const FACE = "'Roboto Condensed', 'Arial Narrow', 'Helvetica Neue', Arial, sans-serif";
const font = (weight: number, size: number, italic = false) => `${italic ? 'italic ' : ''}${String(weight)} ${String(size)}px ${FACE}`;
const SLANT = 22;

function rounded(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, Math.min(r, h / 2, w / 2));
}

/** A box whose right edge leans back, like a TV score bug. */
function slanted(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number): void {
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x + w, y);
  ctx.lineTo(x + w - SLANT, y + h);
  ctx.lineTo(x, y + h);
  ctx.closePath();
}

/**
 * Fit `text` into `max` by SHRINKING the current font first (FAISAL,
 * 2026-12-13: long names must fit — a name cut to "MOHAMMAD AMIRU…" is
 * not fitting). The caller has just set ctx.font for this text and
 * draws it immediately after, so scaling that font down here is the
 * one systematic fix every layout gets. Only when the font would fall
 * below a readable floor (38% of its size, never under 7px) does the
 * old ellipsis take over, so a truly impossible slot still truncates
 * instead of spilling over its neighbours.
 */
function fitText(ctx: CanvasRenderingContext2D, text: string, max: number): string {
  if (!(max > 0)) return '';
  const w = ctx.measureText(text).width;
  if (w <= max) return text;
  const m = /^(italic\s+)?(\d+)\s+([\d.]+)px\s+(.*)$/.exec(ctx.font);
  if (m) {
    const size = parseFloat(m[3] ?? '0');
    const floor = Math.max(7, size * 0.38);
    const shrunk = Math.max(floor, (size * max) / w);
    if (shrunk < size) {
      ctx.font = `${m[1] ?? ''}${m[2]} ${String(Math.round(shrunk * 10) / 10)}px ${m[4]}`;
      if (ctx.measureText(text).width <= max) return text;
    }
  }
  let t = text;
  while (t.length > 1 && ctx.measureText(`${t}…`).width > max) t = t.slice(0, -1);
  return `${t}…`;
}

function chip(ctx: CanvasRenderingContext2D, c: Chip, x: number, y: number, size: number): number {
  ctx.font = font(900, Math.round(size * 0.5));
  const w = Math.max(size, ctx.measureText(c.label).width + size * 0.5);
  rounded(ctx, x, y, w, size, size / 2);
  if (c.bg !== 'transparent') {
    ctx.fillStyle = c.bg;
    ctx.fill();
  }
  if (c.border) {
    ctx.lineWidth = 2;
    ctx.strokeStyle = c.border;
    ctx.stroke();
  }
  ctx.fillStyle = c.fg;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(c.label, x + w / 2, y + size / 2 + 1);
  return w;
}

/**
 * The bar, fit-scaled about the frame's bottom-centre: the painters'
 * widest design (Arrow) spans 1256 of the 1280 frame — far wider than
 * the app-drawn bar this fallback replaces — so the raw drawing grew
 * and clipped its badges, and Bara pushed it out of the frame entirely
 * (FAISAL, 2026-12-11). painterBarFitScale normalises Normal to the
 * app bar's 1100 span and caps every size at a safe 1224. Mirrors
 * ScorePainter.kt.
 */
/** One lane run on the web stream: the milestone truck or the duck. */
export interface LaneRun { kind: 'truck' | 'duck'; main: string; name: string; t: number }

/**
 * The truck/duck driving ON this design's scoreboard (FAISAL, 2026-12-15),
 * in stream coordinates over whichever bar is underneath: the app-drawn
 * overlay picture (its board spans 1100 x fitScale centred, bottom
 * 28 x fitScale up) or this canvas's own bar (natural coords through the
 * same fit-scale). The surface is the design's own top edge
 * (LANE_SURFACE): the truck rolls in from the board's left end, parks
 * centred on it, drives off its right end, wheels/feet on the surface
 * with a contact shadow — the same story as LanePainter.kt and the RN
 * lane. The web stream had no truck/duck at all before this.
 */
export function drawLane(ctx: CanvasRenderingContext2D, lane: LaneRun, layout: string, barScale = 1, overPicture = false, boardBox?: BoardBox | null): void {
  const fit = painterBarFitScale(barScale);
  const surf = laneSurface(layout);
  const bounds = barBounds(layout);
  let left: number; let right: number; let floor: number;
  if (overPicture && boardBox && boardBox.w > 0 && boardBox.h > 0) {
    // The measured app-drawn board in the picture: the only box the
    // wheels can honestly rest on, every design (2026-12-15 recheck).
    ({ left, right, floor } = laneOnBoard(layout, boardBox));
  } else if (overPicture) {
    const barLeft = FRAME.w / 2 - 550 * fit;
    const barTop = FRAME.h - 28 * fit - (bounds.y1 - bounds.y0) * fit;
    left = barLeft + ((surf.left - 40) / 1200) * 1100 * fit;
    right = barLeft + ((surf.right - 40) / 1200) * 1100 * fit;
    floor = barTop + surf.drop * fit;
  } else {
    // This canvas's bar: natural coords scaled about the bottom-centre,
    // translated onto the shared bottom line (as in drawScore).
    const dy = PAINTER_BAR_BOTTOM_MARGIN - painterBottomMargin(layout);
    const mapX = (x: number) => FRAME.w / 2 + (x - FRAME.w / 2) * fit;
    left = mapX(surf.left);
    right = mapX(surf.right);
    floor = FRAME.h + (bounds.y0 + surf.drop + dy - FRAME.h) * fit;
  }
  const s = surf.scale * fit;
  const t = Math.max(0, Math.min(1, lane.t));
  ctx.save();
  try {
    if (lane.kind === 'truck') drawLaneTruck(ctx, lane, t, left, right, floor, s);
    else drawLaneDuck(ctx, lane, t, left, right, floor, s);
  } finally {
    ctx.restore();
  }
}

function laneShadow(ctx: CanvasRenderingContext2D, x: number, floor: number, width: number): void {
  ctx.fillStyle = 'rgba(0,0,0,0.32)';
  ctx.beginPath();
  ctx.ellipse(x + width / 2, floor + 1, width * 0.44, 4.5, 0, 0, Math.PI * 2);
  ctx.fill();
}

function drawLaneTruck(ctx: CanvasRenderingContext2D, lane: LaneRun, t: number, left: number, right: number, floor: number, s: number): void {
  const truckW = 176 * s;
  const startX = left - truckW - 12 * s;
  const endX = right + 12 * s;
  const parkX = Math.max(left, Math.min(right - truckW, (left + right) / 2 - truckW / 2));
  const pc = (parkX - startX) / (endX - startX);
  let p: number; let bob = 0;
  if (t < 0.34) { const u = t / 0.34; p = pc * (1 - Math.pow(1 - u, 3)); bob = Math.sin(u * Math.PI) * Math.sin(u * 4 * Math.PI) * 1.6; }
  else if (t < 0.56) p = pc;
  else { const v = (t - 0.56) / 0.44; p = pc + (1 - pc) * v * v * v; bob = Math.sin(v * Math.PI) * Math.sin(v * 5 * Math.PI) * 1.6; }
  const x = startX + p * (endX - startX);
  laneShadow(ctx, x, floor, truckW);
  ctx.translate(x, floor - bob * s);
  ctx.scale(s, s);
  const top = -112;
  // Name board on the cargo roof.
  ctx.fillStyle = '#0B142E';
  rounded(ctx, 1, top + 2, 116, 18, 4); ctx.fill();
  ctx.strokeStyle = '#FFC93C'; ctx.lineWidth = 2;
  rounded(ctx, 2, top + 3, 114, 16, 3); ctx.stroke();
  ctx.fillStyle = '#FFFFFF'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.font = font(800, 13);
  ctx.fillText(fitText(ctx, lane.name.toUpperCase().slice(0, 60), 104), 59, top + 11);
  // Cargo box with diamond rows and the number big on its side.
  ctx.fillStyle = '#0E7A4F'; ctx.fillRect(0, top + 24, 118, 64);
  ctx.strokeStyle = '#FFC93C'; ctx.lineWidth = 3; ctx.strokeRect(1.5, top + 25.5, 115, 61);
  for (let i = 0; i < 5; i++) {
    for (const [cy, c] of [[top + 33, i % 2 === 0 ? '#FFC93C' : '#D7263D'], [top + 79, i % 2 === 0 ? '#D7263D' : '#FFC93C']] as const) {
      ctx.save(); ctx.translate(14 + i * 22, cy); ctx.rotate(Math.PI / 4);
      ctx.fillStyle = c; ctx.fillRect(-5, -5, 10, 10); ctx.restore();
    }
  }
  ctx.fillStyle = '#07502E'; ctx.fillRect(24, top + 40, 70, 34);
  ctx.fillStyle = '#FFFFFF'; ctx.font = font(900, 38);
  ctx.fillText(lane.main.slice(0, 12), 59, top + 58);
  // Cab.
  ctx.fillStyle = '#D7263D';
  ctx.beginPath();
  ctx.moveTo(122, top + 52); ctx.lineTo(150, top + 52); ctx.lineTo(163, top + 72);
  ctx.lineTo(163, top + 94); ctx.lineTo(122, top + 94); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#BFE3F2'; ctx.fillRect(128, top + 56, 19, 14);
  ctx.fillStyle = '#FFC93C';
  ctx.beginPath(); ctx.arc(156, top + 80, 4, 0, Math.PI * 2); ctx.fill();
  ctx.fillRect(158, top + 86, 12, 8);
  ctx.strokeStyle = '#FFC93C'; ctx.lineWidth = 2.5;
  for (let i = 0; i < 3; i++) { ctx.beginPath(); ctx.moveTo(104 + i * 6, top + 88); ctx.lineTo(104 + i * 6, top + 96); ctx.stroke(); }
  // Chassis and wheels on the floor line.
  ctx.fillStyle = '#263238'; ctx.fillRect(4, top + 88, 162, 5);
  for (const cx of [30, 96, 146]) {
    ctx.fillStyle = '#14181F'; ctx.beginPath(); ctx.arc(cx, -11, 11, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#FFC93C'; ctx.beginPath(); ctx.arc(cx, -11, 4.5, 0, Math.PI * 2); ctx.fill();
  }
}

function drawLaneDuck(ctx: CanvasRenderingContext2D, lane: LaneRun, t: number, left: number, right: number, floor: number, s: number): void {
  // The name plate rides ahead of the duck: start with duck+plate whole
  // off the board's left end, end with the duck whole off its right end.
  const label0 = `${lane.name.toUpperCase().slice(0, 60)} · 0`;
  ctx.font = font(800, 14 * s);
  const plateW = 12 * s + Math.min(ctx.measureText(label0).width, Math.max(60, (right - left) * 0.6));
  const totalW = 112 * s + plateW;
  const x = left - totalW - 12 * s + t * (right - left + totalW + 24 * s);
  const step = Math.sin(t * Math.PI * 7);
  const bob = -Math.abs(step) * 2.5 * s;
  laneShadow(ctx, x, floor, 96 * s);
  ctx.save();
  ctx.translate(x, floor + bob);
  ctx.scale(s, s);
  ctx.rotate((step * 2.5 * Math.PI) / 180);
  ctx.fillStyle = '#F2C230';
  ctx.beginPath(); ctx.moveTo(10, -38); ctx.lineTo(-4, -52); ctx.lineTo(16, -24); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#FFD93B';
  ctx.beginPath(); ctx.ellipse(45, -31, 39, 21, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#F2C230';
  ctx.beginPath(); ctx.ellipse(45, -31, 19, 11, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#FFD93B';
  ctx.beginPath(); ctx.arc(88, -60, 17, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#F59E0B';
  ctx.beginPath(); ctx.moveTo(101, -65); ctx.lineTo(118, -58); ctx.lineTo(101, -51); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#1B1B1F';
  ctx.beginPath(); ctx.arc(92, -64, 2.6, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = '#F59E0B'; ctx.lineWidth = 3;
  for (const fx of [34, 56]) { ctx.beginPath(); ctx.moveTo(fx, -9); ctx.lineTo(fx, 0); ctx.stroke(); }
  ctx.restore();
  // Name plate beside the head; feet stay the lowest point.
  const label = `${lane.name.toUpperCase().slice(0, 60)} · 0`;
  ctx.font = font(800, 14 * s);
  const tw = Math.min(ctx.measureText(label).width, Math.max(60, (right - left) * 0.6));
  const plateX = x + 112 * s;
  const plateY = floor + bob - 82 * s;
  ctx.fillStyle = 'rgba(255,255,255,0.94)';
  rounded(ctx, plateX, plateY, 12 * s + tw, 24 * s, 7 * s); ctx.fill();
  ctx.strokeStyle = 'rgba(16,27,58,0.15)'; ctx.lineWidth = 1;
  rounded(ctx, plateX, plateY, 12 * s + tw, 24 * s, 7 * s); ctx.stroke();
  ctx.fillStyle = '#101B3A'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(fitText(ctx, label, tw), plateX + 6 * s + tw / 2, plateY + 12 * s);
}

export function drawScore(ctx: CanvasRenderingContext2D, m: ScoreModel, logo?: CanvasImageSource | null, barScale = 1): void {
  const fit = painterBarFitScale(barScale);
  ctx.save();
  ctx.translate(FRAME.w / 2, FRAME.h);
  ctx.scale(fit, fit);
  // Bottom edge on the shared line (see painterBottomMargin): the flip
  // bar's geometry is the one the resting RN bar adopts exactly.
  ctx.translate(-FRAME.w / 2, -FRAME.h + (PAINTER_BAR_BOTTOM_MARGIN - painterBottomMargin(m.layout)));
  try {
    // FAISAL, 2026-12-13: the FOUR/SIX/WICKET word flips inside the
    // scoreboard's own score zone (per-layout flip zones below), at the
    // bar's exact resting geometry — never a pill overlapping the bar.
    drawScoreInner(ctx, m, logo);
    // The free-hit gold frame / thriller red frame, stroked around the
    // bar's own bounds exactly as the RN bar frames itself — present
    // only while the model flag is, in this renderer too, so it can
    // never linger past the delivery that clears it or vanish for a
    // flip and return (FAISAL, 2026-12-13: the yellow box stuck).
    const frame = barFrameColour(m);
    if (frame) {
      const b = barBounds(m.layout);
      ctx.beginPath();
      ctx.roundRect(b.x0 - 5, b.y0 - 5, b.x1 - b.x0 + 10, b.y1 - b.y0 + 10, 14);
      ctx.lineWidth = 4;
      ctx.strokeStyle = frame;
      ctx.stroke();
    }
  } finally {
    ctx.restore();
  }
}

function drawScoreInner(ctx: CanvasRenderingContext2D, m: ScoreModel, logo?: CanvasImageSource | null): void {
  // The TV bug has its own construction (round badges, black centre block, orange line).
  if (m.layout === 'tvbug') {
    drawTvBug(ctx, m);
    return;
  }
  // The PSL bar has its own construction too (logo blocks, team-colour main bar,
  // gold batsmen strips, navy right block).
  if (m.layout === 'psl') {
    drawPsl(ctx, m);
    return;
  }
  // The 3D set (2026-12-09) each has its own construction too.
  if (m.layout === 'depth3d') {
    drawDepth3d(ctx, m, logo);
    return;
  }
  if (m.layout === 'glassstack') {
    drawGlassStack(ctx, m, logo);
    return;
  }
  if (m.layout === 'metalshield') {
    drawMetalShield(ctx, m, logo);
    return;
  }
  if (m.layout === 'clay') {
    drawClay(ctx, m, logo);
    return;
  }
  if (m.layout === 'neumorph') {
    drawNeumorph(ctx, m, logo);
    return;
  }
  if (m.layout === 'glassmorph') {
    drawGlassMorph(ctx, m, logo);
    return;
  }
  if (m.layout === 'skeuo') {
    drawSkeuo(ctx, m, logo);
    return;
  }
  if (m.layout === 'brutal') {
    drawBrutal(ctx, m, logo);
    return;
  }
  if (m.layout === 'slim') {
    drawSlim(ctx, m, logo);
    return;
  }
  if (m.layout === 'maximal') {
    drawMaximal(ctx, m, logo);
    return;
  }
  if (m.layout === 'bento') {
    drawBento(ctx, m, logo);
    return;
  }
  if (m.layout === 'y2k') {
    drawY2k(ctx, m, logo);
    return;
  }
  if (m.layout === 'retrofuture') {
    drawRetroFuture(ctx, m, logo);
    return;
  }
  if (m.layout === 'swiss') {
    drawSwiss(ctx, m, logo);
    return;
  }
  if (m.layout === 'memphis') {
    drawMemphis(ctx, m, logo);
    return;
  }
  if (m.layout === 'cyberpunk') {
    drawCyberpunk(ctx, m, logo);
    return;
  }
  if (m.layout === 'flat3d') {
    drawFlat3d(ctx, m, logo);
    return;
  }
  if (m.layout === 'isometric') {
    drawIsometric(ctx, m, logo);
    return;
  }
  if (m.layout === 'liquid') {
    drawLiquid(ctx, m, logo);
    return;
  }
  if (m.layout === 'organic') {
    drawOrganic(ctx, m, logo);
    return;
  }
  if (m.layout === 'holographic') {
    drawHolographic(ctx, m, logo);
    return;
  }
  if (m.layout === 'metallic3d') {
    drawMetallic3d(ctx, m, logo);
    return;
  }
  if (m.layout === 'hud') {
    drawHud(ctx, m, logo);
    return;
  }
  if (m.layout === 'material') {
    drawMaterial(ctx, m, logo);
    return;
  }
  if (m.layout === 'artdeco') {
    drawArtDeco(ctx, m, logo);
    return;
  }
  if (m.layout === 'vaporwave') {
    drawVaporwave(ctx, m, logo);
    return;
  }
  if (m.layout === 'synthwave') {
    drawSynthwave(ctx, m, logo);
    return;
  }
  if (m.layout === 'neobrutal') {
    drawNeobrutal(ctx, m, logo);
    return;
  }
  if (m.layout === 'glassneon') {
    drawGlassNeon(ctx, m, logo);
    return;
  }
  if (m.layout === 'editorial') {
    drawEditorial(ctx, m, logo);
    return;
  }
  if (m.layout === 'retrobroadcast') {
    drawRetroBroadcast(ctx, m, logo);
    return;
  }
  if (m.layout === 'modernbroadcast') {
    drawModernBroadcast(ctx, m, logo);
    return;
  }
  if (m.layout === 'led') {
    drawLed(ctx, m, logo);
    return;
  }
  if (m.layout === 'arrow') {
    drawArrow(ctx, m, logo);
    return;
  }
  if (m.layout === 'anglesteps') {
    drawAngleSteps(ctx, m, logo);
    return;
  }
  // Designs 31–35 (2026-12-09) each have their own construction too.
  if (m.layout === 'waves') {
    drawWaves(ctx, m, logo);
    return;
  }
  if (m.layout === 'versus') {
    drawVersus(ctx, m, logo);
    return;
  }
  if (m.layout === 'cardstack') {
    drawCardStack(ctx, m, logo);
    return;
  }
  if (m.layout === 'equation') {
    drawEquation(ctx, m, logo);
    return;
  }
  if (m.layout === 'proud') {
    drawProud(ctx, m, logo);
    return;
  }
  if (m.layout === 'probug') {
    drawProBug(ctx, m, logo);
    return;
  }
  if (m.layout === 'glassleague') {
    drawGlassLeague(ctx, m, logo);
    return;
  }
  if (m.layout === 'grand') {
    drawGrand(ctx, m, logo);
    return;
  }
  // The legacy set (designs 1–25): each has its own painter too — the stream
  // must show the design the app shows, never a shared generic bar.
  if (m.layout === 'bar') {
    drawBroadcast(ctx, m, logo);
    return;
  }
  if (m.layout === 'pills') {
    drawPills(ctx, m, logo);
    return;
  }
  if (m.layout === 'ticker') {
    drawTicker(ctx, m, logo);
    return;
  }
  if (m.layout === 'angled') {
    drawAngled(ctx, m, logo);
    return;
  }
  if (m.layout === 'corner') {
    drawCorner(ctx, m, logo);
    return;
  }
  if (m.layout === 'glass') {
    drawGlassBar(ctx, m, logo);
    return;
  }
  if (m.layout === 'split') {
    drawSplit(ctx, m, logo);
    return;
  }
  if (m.layout === 'stack') {
    drawStack(ctx, m, logo);
    return;
  }
  if (m.layout === 'minimal') {
    drawMinimal(ctx, m, logo);
    return;
  }
  if (m.layout === 'tab') {
    drawTab(ctx, m, logo);
    return;
  }
  if (m.layout === 'ribbon') {
    drawRibbon(ctx, m, logo);
    return;
  }
  if (m.layout === 'neonline') {
    drawNeonLine(ctx, m, logo);
    return;
  }
  if (m.layout === 'blocks') {
    drawBlocks(ctx, m, logo);
    return;
  }
  if (m.layout === 'badge') {
    drawBadge(ctx, m, logo);
    return;
  }
  if (m.layout === 'bug') {
    drawBug(ctx, m, logo);
    return;
  }
  if (m.layout === 'lowerthird') {
    drawLowerThird(ctx, m, logo);
    return;
  }
  if (m.layout === 'gradient') {
    drawGradient(ctx, m, logo);
    return;
  }
  drawBroadcast(ctx, m, logo);
}

/** Broadcast (the classic Wide bar): slanted team block, score, batters, bowler +
 * this over, and the information strip underneath. This is the 'bar' layout's own
 * painter — every registered layout dispatches to its own painter; the call in
 * drawScore remains only as a safety net for an unregistered layout. */
function drawBroadcast(ctx: CanvasRenderingContext2D, m: ScoreModel, logo?: CanvasImageSource | null): void {
const p = m.palette;
const barH = 84;
const stripH = m.strip.length ? 30 : 0;
const x0 = 40;
const w = FRAME.w - 80;
const y0 = FRAME.h - 28 - stripH - barH;
const r = Math.min(m.corner, 8);

// Bar with a real cast shadow and the team colour along its top edge
// (depth pass, 2026-12-09 — FAISAL's no-flat rule: the generic bar used
// to sit on the picture like a printed strip).
ctx.save();
ctx.shadowColor = 'rgba(0,0,0,0.55)';
ctx.shadowBlur = 26;
ctx.shadowOffsetY = 7;
rounded(ctx, x0, y0, w, barH, r);
ctx.fillStyle = p.bg;
ctx.fill();
ctx.restore();

ctx.save();
rounded(ctx, x0, y0, w, barH, r);
ctx.clip();
const shine = ctx.createLinearGradient(0, y0, 0, y0 + barH);
shine.addColorStop(0, 'rgba(255,255,255,0.10)');
shine.addColorStop(0.5, 'rgba(255,255,255,0)');
shine.addColorStop(1, 'rgba(0,0,0,0.18)');

// Team block
const teamW = 132;
slanted(ctx, x0, y0, teamW, barH);
ctx.fillStyle = m.team.colour;
ctx.fill();
// The batting side's gallery-picked logo, in a white circle; the short name when there is none.
// `logo` is only ever a local image the app loaded itself (see CameraStudio.web) — a remote
// logo URL never reaches here, because the score model only carries local logos.
if (logo) {
  const cx = x0 + (teamW - SLANT) / 2;
  const cy = y0 + barH / 2;
  const r = 26;
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.clip();
  ctx.drawImage(logo, cx - r, cy - r, r * 2, r * 2);
  ctx.restore();
} else {
  ctx.fillStyle = m.team.text;
  ctx.font = font(900, 36, true);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(m.team.short.toUpperCase(), x0 + (teamW - SLANT) / 2, y0 + barH / 2 + 2);
}

// Score and overs
let x = x0 + teamW + 14;
ctx.textAlign = 'left';
ctx.textBaseline = 'alphabetic';
ctx.fillStyle = p.text;
ctx.font = font(900, 48);
ctx.fillText(m.score, x, y0 + 50);
const scoreW = ctx.measureText(m.score).width;
ctx.fillStyle = p.muted;
ctx.font = font(700, 17);
const overs = `${m.overs} OV · v ${m.opponent.toUpperCase()}`;
ctx.fillText(overs, x, y0 + 72);
x += Math.max(scoreW, ctx.measureText(overs).width) + 26;

// The in-bar flip: while a fresh FOUR / SIX / WICKET is on the model, the score
// zone itself becomes the event banner (the web studio only puts the event on
// the model inside its few-seconds window, like the RN bar's own timing).
if (m.event) {
  const zx = x0 + teamW;
  const zw = x - zx - 10;
  ctx.fillStyle = m.event.colour;
  ctx.fillRect(zx, y0, zw, barH);
  ctx.fillStyle = readableOn(m.event.colour);
  ctx.font = font(900, 44, true);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(fitText(ctx, m.event.label, zw - 16), zx + zw / 2, y0 + barH / 2 + 2);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
}

// Batters panel
const bowlerW = 340;
const batW = x0 + w - bowlerW - x;
ctx.fillStyle = p.panel;
ctx.fillRect(x, y0, batW, barH);
m.batters.forEach((b, i) => {
  const y = y0 + 34 + i * 30;
  if (b.onStrike) {
    ctx.fillStyle = p.accent;
    ctx.fillRect(x + 12, y - 19, 4, 24);
  }
  ctx.fillStyle = p.text;
  ctx.textAlign = 'right';
  ctx.font = font(900, 24);
  const balls = String(b.balls);
  ctx.font = font(600, 18);
  const ballsW = ctx.measureText(balls).width;
  ctx.fillStyle = p.muted;
  ctx.fillText(balls, x + batW - 16, y);
  ctx.font = font(900, 24);
  ctx.fillStyle = p.text;
  const runs = String(b.runs);
  ctx.fillText(runs, x + batW - 22 - ballsW, y);
  const figW = ctx.measureText(runs).width + ballsW + 10;
  ctx.textAlign = 'left';
  ctx.font = font(b.onStrike ? 800 : 500, 22);
  ctx.fillText(fitText(ctx, b.name.toUpperCase(), batW - figW - 50), x + 26, y);
});

// Bowler + this over
const bx = x0 + w - bowlerW + 18;
ctx.textAlign = 'left';
ctx.font = font(700, 19);
const bowlerName = m.bowler ? m.bowler.name.toUpperCase() : m.opponent.toUpperCase();
const figures = m.bowler ? m.bowler.figures : '';
ctx.font = font(900, 19);
const figW = figures ? ctx.measureText(figures).width + 10 : 0;
ctx.font = font(700, 19);
const shown = fitText(ctx, bowlerName, bowlerW - 36 - figW);
ctx.fillStyle = p.text;
ctx.fillText(shown, bx, y0 + 30);
if (figures) {
  const nameW = ctx.measureText(shown).width;
  ctx.font = font(900, 19);
  ctx.fillStyle = p.accent;
  ctx.fillText(figures, bx + nameW + 10, y0 + 30);
}
let cx = bx;
const chips = m.chips.slice(-8);
chips.forEach((c, i) => {
  const size = i === chips.length - 1 ? 32 : 30;
  cx += chip(ctx, c, cx, y0 + 44 - (size - 30) / 2, size) + 6;
});

ctx.fillStyle = shine;
ctx.fillRect(x0, y0, w, barH);

ctx.fillStyle = shine;
ctx.fillRect(x0, y0, w, barH);
ctx.fillStyle = m.team.colour;
ctx.fillRect(x0, y0, w, 4);
ctx.restore();

// Information strip
if (m.strip.length) {
  let sx = x0;
  const sy = y0 + barH + 6;
  ctx.font = font(800, 17);
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  const widths = m.strip.map((s) => ctx.measureText(s.text).width + 28);
  const total = widths.reduce((a, b) => a + b, 0);
  rounded(ctx, sx, sy, total, stripH - 6, 4);
  ctx.fillStyle = p.bg;
  ctx.fill();
  m.strip.forEach((s, i) => {
    const sw = widths[i] ?? 0;
    if (s.hot) {
      ctx.fillStyle = p.accent;
      ctx.fillRect(sx, sy, sw, stripH - 6);
    } else if (i > 0 && !m.strip[i - 1]?.hot) {
      ctx.fillStyle = p.panel;
      ctx.fillRect(sx, sy + 5, 1.5, stripH - 16);
    }
    ctx.fillStyle = s.hot ? readableOn(p.accent) : p.text;
    ctx.fillText(s.text, sx + 14, sy + (stripH - 6) / 2 + 1);
    sx += sw;
  });
}
}

/* -------------------------------------------------------------------------------------------
 * The 3D set (2026-12-09): canvas mirrors of the five 3D painters in ScorePainter.kt,
 * same 1280×720 geometry. Badges carry the batting side's logo when the caller loaded
 * one (the `logo` argument); every other badge is initials, like the PSL canvas bar.
 * ----------------------------------------------------------------------------------------- */

function gradRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number, top: string, mid: string, bot: string): void {
  const g = ctx.createLinearGradient(0, y, 0, y + h);
  g.addColorStop(0, top);
  g.addColorStop(0.52, mid);
  g.addColorStop(1, bot);
  rounded(ctx, x, y, w, h, r);
  ctx.fillStyle = g;
  ctx.fill();
}

function shadowRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number, fillStyle: string, blur: number, offsetY: number): void {
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.5)';
  ctx.shadowBlur = blur;
  ctx.shadowOffsetY = offsetY;
  rounded(ctx, x, y, w, h, r);
  ctx.fillStyle = fillStyle;
  ctx.fill();
  ctx.restore();
}

function bevelC(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.fillStyle = 'rgba(255,255,255,0.28)';
  ctx.fillRect(x + r, y, w - r * 2, 2);
  ctx.fillStyle = 'rgba(0,0,0,0.35)';
  ctx.fillRect(x + r, y + h - 2, w - r * 2, 2);
}

function chromeC(ctx: CanvasRenderingContext2D, x0: number, x1: number, y: number): void {
  const g = ctx.createLinearGradient(x0, y, x1, y);
  g.addColorStop(0, 'rgba(255,255,255,0)');
  g.addColorStop(0.5, 'rgba(255,255,255,0.65)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(x0, y, x1 - x0, 2);
}

function wellLinesC(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.save();
  rounded(ctx, x, y, w, h, r);
  ctx.clip();
  const g = ctx.createLinearGradient(0, y, 0, y + 14);
  g.addColorStop(0, 'rgba(0,0,0,0.55)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(x, y, w, 14);
  ctx.fillStyle = 'rgba(255,255,255,0.13)';
  ctx.fillRect(x + 8, y + h - 2, w - 16, 2);
  ctx.restore();
}

/** The flip inside a zone: the event colour fills it (clipped to the zone's shape by
 * the caller), a shine band across it, the word in the middle. */
function flipZoneC(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, ev: NonNullable<ScoreModel['event']>): void {
  ctx.fillStyle = ev.colour;
  ctx.fillRect(x, y, w, h);
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  ctx.fillStyle = 'rgba(255,255,255,0.16)';
  ctx.beginPath();
  ctx.moveTo(x + w * 0.30, y + h);
  ctx.lineTo(x + w * 0.52, y);
  ctx.lineTo(x + w * 0.66, y);
  ctx.lineTo(x + w * 0.44, y + h);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
  ctx.fillStyle = readableOn(ev.colour);
  // The word stays inside its zone, whatever the zone's width: WICKET
  // in a narrow score block SHRINKS instead of truncating or spilling
  // over the neighbouring segments (the flip must not move or cover
  // anything — FAISAL, 2026-12-14, all-designs audit).
  let wordSize = Math.min(54, h * 0.62);
  ctx.font = font(900, wordSize, true);
  const wordW = ctx.measureText(ev.label).width;
  if (wordW > w - 16 && wordW > 0) {
    wordSize *= (w - 16) / wordW;
    ctx.font = font(900, wordSize, true);
  }
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(ev.label, x + w / 2, y + h / 2);
  ctx.restore();
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
}

/** An extruded disc: side wall below, lit face, gloss pool, pale ring, then the logo
 * (batting side, when loaded) or the initials. Mirrors disc3d in ScorePainter.kt. */
function disc3dC(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, colour: string, short: string, logo?: CanvasImageSource | null): void {
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.49)';
  ctx.shadowBlur = 13;
  ctx.shadowOffsetY = 6;
  ctx.beginPath();
  ctx.arc(cx, cy + r * 0.09, r, 0, Math.PI * 2);
  ctx.fillStyle = shadeHex(colour, -0.2);
  ctx.fill();
  ctx.restore();
  const g = ctx.createLinearGradient(0, cy - r, 0, cy + r);
  g.addColorStop(0, shadeHex(colour, 0.15));
  g.addColorStop(0.52, colour);
  g.addColorStop(1, shadeHex(colour, -0.07));
  ctx.beginPath();
  ctx.arc(cx, cy, r - 2, 0, Math.PI * 2);
  ctx.fillStyle = g;
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(cx, cy - r * 0.52, r * 0.62, r * 0.36, 0, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255,255,255,0.18)';
  ctx.fill();
  if (logo) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.72, 0, Math.PI * 2);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();
    ctx.clip();
    ctx.drawImage(logo, cx - r * 0.72, cy - r * 0.72, r * 1.44, r * 1.44);
    ctx.restore();
  } else {
    ctx.fillStyle = readableOn(colour);
    ctx.font = font(900, r * 0.56);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(fitText(ctx, short.toUpperCase(), r * 1.6), cx, cy + 1);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
  }
  ctx.beginPath();
  ctx.arc(cx, cy, r - 1, 0, Math.PI * 2);
  ctx.lineWidth = 3;
  ctx.strokeStyle = 'rgba(255,255,255,0.85)';
  ctx.stroke();
}

function ballDiscC(ctx: CanvasRenderingContext2D, c: Chip, cx: number, cy: number, r: number, p: ScoreModel['palette']): void {
  let bg = 'rgba(255,255,255,0.16)';
  let fg = '#FFFFFF';
  if (c.kind === 'six') {
    bg = p.six;
    fg = readableOn(p.six);
  } else if (c.kind === 'four') {
    bg = p.four;
    fg = readableOn(p.four);
  } else if (c.kind === 'wicket') {
    bg = p.wicket;
    fg = readableOn(p.wicket);
  } else if (c.kind === 'extra') {
    bg = p.accent;
    fg = readableOn(p.accent);
  }
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = bg;
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(cx, cy - r * 0.45, r * 0.55, r * 0.3, 0, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255,255,255,0.18)';
  ctx.fill();
  ctx.fillStyle = fg;
  // The label must live INSIDE its disc: "Nb+2" at the disc's nominal
  // size is wider than the disc and bled over its neighbours (the
  // overlapping-balls look). Shrink to the disc, never spill.
  ctx.font = font(900, Math.max(7, r * 0.95));
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(fitText(ctx, c.label, r * 1.72), cx, cy + 1);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
}

/** The two batters in the 3D designs' shared measure. Returns the columns' right edge. */
function battersC(ctx: CanvasRenderingContext2D, m: ScoreModel, x: number, firstBaseline: number, nameSize = 19, runsSize = 20, ballsSize = 14, rowStep = 30): number {
  const p = m.palette;
  let nameW = 0;
  let runsW = 0;
  let ballsW = 0;
  for (const b of m.batters) {
    ctx.font = font(800, nameSize);
    nameW = Math.max(nameW, ctx.measureText(b.name.toUpperCase()).width + (b.onStrike ? 14 : 0));
    ctx.font = font(900, runsSize);
    runsW = Math.max(runsW, ctx.measureText(String(b.runs)).width);
    ctx.font = font(500, ballsSize);
    ballsW = Math.max(ballsW, ctx.measureText(`(${b.balls})`).width);
  }
  const right = x + nameW + 10 + runsW + 8 + ballsW;
  m.batters.forEach((b, i) => {
    const y = firstBaseline + i * rowStep;
    ctx.font = font(500, ballsSize);
    ctx.fillStyle = '#93A6C4';
    ctx.textAlign = 'right';
    ctx.fillText(`(${b.balls})`, right, y);
    ctx.font = font(900, runsSize);
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText(String(b.runs), right - ballsW - 8, y);
    ctx.textAlign = 'left';
    ctx.font = font(b.onStrike ? 800 : 500, nameSize);
    ctx.fillStyle = b.onStrike ? '#FFFFFF' : '#C7D2E4';
    const nm = fitText(ctx, b.name.toUpperCase(), nameW);
    ctx.fillText(nm, x, y);
    if (b.onStrike) {
      ctx.font = font(800, nameSize);
      ctx.fillStyle = p.accent;
      ctx.fillText('*', x + ctx.measureText(nm).width + 4, y);
    }
  });
  return right;
}

/** The bowler block's width, measured before it is drawn. */
function bowlerWidthC(ctx: CanvasRenderingContext2D, m: ScoreModel, nameSize = 19, figuresSize = 16): number {
  const name = (m.bowler?.name ?? m.opponentName).toUpperCase();
  const figures = m.bowler?.figures ?? '';
  const shown = Math.min(m.chips.length, 6);
  ctx.font = font(800, nameSize);
  let w = ctx.measureText(name).width;
  if (figures) {
    ctx.font = font(800, figuresSize);
    w = Math.max(w, ctx.measureText(figures).width);
  }
  return Math.max(w, shown * 31 - 5);
}

/** The bowler block: label, name, figures, this over as glass beads. */
function bowlerC(ctx: CanvasRenderingContext2D, m: ScoreModel, x: number, top: number, labelColour: string, labelSize = 11, nameSize = 19, figuresSize = 16): void {
  const p = m.palette;
  const name = (m.bowler?.name ?? m.opponentName).toUpperCase();
  const figures = m.bowler?.figures ?? '';
  ctx.font = font(800, labelSize);
  ctx.fillStyle = labelColour;
  ctx.fillText('B O W L I N G', x, top + 11);
  ctx.font = font(800, nameSize);
  ctx.fillStyle = '#FFFFFF';
  ctx.fillText(fitText(ctx, name, bowlerWidthC(ctx, m, nameSize, figuresSize)), x, top + 36);
  if (figures) {
    ctx.font = font(800, figuresSize);
    ctx.fillStyle = p.accent;
    ctx.fillText(figures, x, top + 58);
  }
  const chips = m.chips.slice(-6);
  chips.forEach((c, i) => {
    ballDiscC(ctx, c, x + 12 + i * 31, top + 76, 12, p);
  });
}

/** One fact in the strip style: the first word pale, the rest in the value colour. */
function factC(ctx: CanvasRenderingContext2D, text: string, x: number, baseline: number, size: number, labelC: string, valueC: string): number {
  const sp = text.indexOf(' ');
  const label = sp > 0 ? text.slice(0, sp) : text;
  const value = sp > 0 ? text.slice(sp + 1) : '';
  ctx.font = font(700, size);
  ctx.fillStyle = labelC;
  ctx.fillText(label, x, baseline);
  let w = ctx.measureText(label).width;
  if (value) {
    ctx.font = font(800, size);
    ctx.fillStyle = valueC;
    ctx.fillText(` ${value}`, x + w, baseline);
    w += ctx.measureText(` ${value}`).width;
  }
  return w;
}

/** Up to `slots` facts on one line (the model's facts, the strip as the fallback). */
function factLineC(ctx: CanvasRenderingContext2D, m: ScoreModel, slots: number, x: number, baseline: number, size: number, labelC: string, valueC: string, limitX: number): void {
  const texts = (m.facts.length ? m.facts.map((f) => f.text) : m.strip.map((s) => s.text)).slice(0, slots);
  let fx = x;
  for (const t of texts) {
    if (!t) continue;
    ctx.font = font(800, size);
    const w = ctx.measureText(t).width;
    if (fx > x && fx + w > limitX) break;
    // Even the first fact must end by limitX (the bar's edge).
    factC(ctx, fx + w > limitX ? fitText(ctx, t, Math.max(0, limitX - fx)) : t, fx, baseline, size, labelC, valueC);
    fx += w + 20;
  }
}

/** The rotating fact for the big single-fact blocks (canvas): the same
 * ~4-second window the native painter's rotFacts uses — an urgent fact
 * (a fresh wicket) jumps the queue. RN rotates via useFactWindow; this
 * keeps the canvas cycling identically (FAISAL, 2026-12-09: the yellow
 * band must keep changing, never sit pinned on one fact). */
function rotFactC(m: ScoreModel): { label: string; value: string } | null {
  const facts = m.facts;
  if (!facts.length) return null;
  let idx = Math.floor(Date.now() / 4000) % facts.length;
  const urgent = facts.findIndex((f) => f.urgent);
  if (urgent >= 0) idx = urgent;
  const f = facts[idx]!;
  return { label: f.label, value: f.value };
}

function chipPillC(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, fillStyle: string): void {
  shadowRect(ctx, x, y, w, h, h / 2, fillStyle, 9, 4);
  ctx.fillStyle = 'rgba(255,255,255,0.18)';
  ctx.fillRect(x + h / 2, y, w - h, 1.5);
}

/** A batsman as a floating pill. Returns the pill's width. */
function batterPillC(ctx: CanvasRenderingContext2D, b: ScoreModel['batters'][number], x: number, y: number, accent: string): number {
  const name = b.name.toUpperCase();
  ctx.font = font(800, 17);
  const nw = ctx.measureText(name).width;
  const starW = b.onStrike ? ctx.measureText(' *').width : 0;
  ctx.font = font(900, 18);
  const rw = ctx.measureText(String(b.runs)).width;
  ctx.font = font(500, 14);
  const bw = ctx.measureText(`(${b.balls})`).width;
  const w = 34 + nw + starW + 9 + rw + 7 + bw;
  chipPillC(ctx, x, y, w, 34, '#0B1531');
  let tx = x + 17;
  const base = y + 22.5;
  ctx.font = font(b.onStrike ? 800 : 500, 17);
  ctx.fillStyle = b.onStrike ? '#FFFFFF' : '#C7D2E4';
  ctx.fillText(name, tx, base);
  tx += nw;
  if (b.onStrike) {
    ctx.font = font(800, 17);
    ctx.fillStyle = accent;
    ctx.fillText(' *', tx, base);
    tx += starW;
  }
  tx += 9;
  ctx.font = font(900, 18);
  ctx.fillStyle = '#FFFFFF';
  ctx.fillText(String(b.runs), tx, base);
  tx += rw + 7;
  ctx.font = font(500, 14);
  ctx.fillStyle = '#93A6C4';
  ctx.fillText(`(${b.balls})`, tx, base);
  return w;
}

/** The hanging row's right side: the fielding chip, the banner chip to its left. */
function sideChipsC(ctx: CanvasRenderingContext2D, m: ScoreModel, y: number, limitX: number): void {
  const p = m.palette;
  const oppName = m.opponentName.toUpperCase();
  const oppState = m.opponentScore != null ? `${m.opponentScore} (${m.opponentOvers ?? ''})` : 'YET TO BAT';
  ctx.font = font(800, 14);
  const nw = ctx.measureText(oppName).width;
  ctx.font = font(800, 14);
  const sw = ctx.measureText(` ${oppState}`).width;
  const w = 30 + nw + sw;
  let x = limitX - w;
  chipPillC(ctx, x, y, w, 30, 'rgba(8,12,24,0.85)');
  ctx.font = font(800, 14);
  ctx.fillStyle = '#FFFFFF';
  ctx.fillText(oppName, x + 15, y + 20);
  ctx.fillStyle = p.muted;
  ctx.fillText(` ${oppState}`, x + 15 + nw, y + 20);
  if (m.banner) {
    const banner = m.banner.toUpperCase();
    ctx.font = font(800, 14);
    const bw = ctx.measureText(banner).width;
    const pw = 30 + bw;
    x -= pw + 10;
    chipPillC(ctx, x, y, pw, 30, p.accent);
    ctx.fillStyle = readableOn(p.accent);
    ctx.fillText(banner, x + 15, y + 20);
  }
}

/** 3D Depth, mirroring drawDepth3d in ScorePainter.kt. */
function drawDepth3d(ctx: CanvasRenderingContext2D, m: ScoreModel, logo?: CanvasImageSource | null): void {
  const p = m.palette;
  // The slab.
  shadowRect(ctx, 58, 578, 1164, 92, 16, p.bg, 24, 10);
  gradRect(ctx, 58, 578, 1164, 92, 16, shadeHex(p.bg, 0.07), p.bg, shadeHex(p.bg, -0.05));
  bevelC(ctx, 58, 578, 1164, 92, 16);
  // The recessed score well.
  if (m.event) {
    ctx.save();
    rounded(ctx, 168, 589, 280, 70, 12);
    ctx.clip();
    flipZoneC(ctx, 168, 589, 280, 70, m.event);
    ctx.restore();
  } else {
    rounded(ctx, 168, 589, 280, 70, 12);
    ctx.fillStyle = p.panel;
    ctx.fill();
    ctx.font = font(800, 13.5);
    ctx.fillStyle = p.muted;
    ctx.fillText(fitText(ctx, m.team.name.toUpperCase(), 250), 184, 614);
    ctx.font = font(900, 46);
    ctx.fillStyle = p.text;
    ctx.fillText(m.score, 184, 652);
    const sw = ctx.measureText(m.score).width;
    ctx.font = font(800, 18);
    ctx.fillStyle = p.muted;
    ctx.fillText(`${m.overs.split(' / ')[0]} ov`, 184 + sw + 10, 652);
  }
  wellLinesC(ctx, 168, 589, 280, 70, 12);
  // The raised centre plate.
  rounded(ctx, 464, 592, 260, 64, 10);
  ctx.fillStyle = 'rgba(255,255,255,0.05)';
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = 'rgba(255,255,255,0.09)';
  ctx.stroke();
  if (m.title) {
    ctx.font = font(800, 15);
    ctx.fillStyle = p.text;
    ctx.fillText(fitText(ctx, m.title.toUpperCase(), 232), 478, 618);
    factLineC(ctx, m, 2, 478, 642, 14.5, p.muted, '#FFFFFF', 710);
  } else {
    factLineC(ctx, m, 2, 478, 632, 15, p.muted, '#FFFFFF', 710);
  }
  // The bowler on the slab's face.
  bowlerC(ctx, m, 740, 592, '#7E92B4');
  // The extruded discs.
  disc3dC(ctx, 96, 624, 54, m.team.colour, m.team.short, logo);
  disc3dC(ctx, 1184, 624, 54, m.opponentColour, m.opponent);
  // The batsmen on floating pills; the side chips at the right.
  let px = 168;
  for (const b of m.batters) px += batterPillC(ctx, b, px, 662, p.accent) + 10;
  sideChipsC(ctx, m, 664, 1112);
}

/** Glass Stack, mirroring drawGlassStack in ScorePainter.kt. */
function drawGlassStack(ctx: CanvasRenderingContext2D, m: ScoreModel, logo?: CanvasImageSource | null): void {
  const p = m.palette;
  // The back plate: the same navy glass as the front plate, one modest
  // step lighter and fainter — one object receding, not a new card behind
  // (the RN bar and the native painter carry the same step).
  shadowRect(ctx, 44, 562, 1192, 84, 16, 'rgba(31,46,80,0.48)', 14, 6);
  gradRect(ctx, 44, 562, 1192, 84, 16, 'rgba(43,61,102,0.55)', 'rgba(31,46,80,0.48)', 'rgba(24,36,66,0.42)');
  ctx.lineWidth = 1;
  ctx.strokeStyle = 'rgba(255,255,255,0.30)';
  rounded(ctx, 44, 562, 1192, 84, 16);
  ctx.stroke();
  chromeC(ctx, 110, 1170, 563);
  // The front plate: the deep step of the three.
  shadowRect(ctx, 28, 574, 1224, 100, 16, 'rgba(8,13,28,0.85)', 20, 9);
  const fg = ctx.createLinearGradient(0, 574, 0, 674);
  fg.addColorStop(0, 'rgba(13,20,40,0.95)');
  fg.addColorStop(1, 'rgba(5,8,18,0.90)');
  rounded(ctx, 28, 574, 1224, 100, 16);
  ctx.fillStyle = fg;
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = 'rgba(255,255,255,0.26)';
  ctx.stroke();
  chromeC(ctx, 90, 1190, 575);
  bevelC(ctx, 28, 574, 1224, 100, 16);
  // The play on the front plate — at the stepped-up measure (names and
  // figures ~25% up, as in the native painter; the score keeps its size).
  const batsRight = battersC(ctx, m, 286, 610, 24, 25, 17, 37);
  const bowlX = 1252 - 28 - bowlerWidthC(ctx, m, 24, 20);
  bowlerC(ctx, m, bowlX, 582, '#8C9EBD', 13, 24, 20);
  const oppDiscX = bowlX - 52;
  disc3dC(ctx, oppDiscX, 624, 27, m.opponentColour, m.opponent);
  const oppState = m.opponentScore != null ? `${m.opponentScore} (${m.opponentOvers ?? ''})` : 'YET TO BAT';
  // The fielding side's name on a chip in its own colour, bold.
  const oppChipC = broadcastColour(m.opponentColour);
  ctx.font = font(800, 18);
  const oppFitted = fitText(ctx, m.opponentName.toUpperCase(), Math.max(40, oppDiscX - 40 - batsRight - 30));
  const oppNameW = ctx.measureText(oppFitted).width;
  ctx.fillStyle = oppChipC;
  rounded(ctx, oppDiscX - 48 - oppNameW, 596, oppNameW + 16, 29, 14);
  ctx.fill();
  ctx.fillStyle = readableOn(oppChipC);
  ctx.textAlign = 'right';
  ctx.fillText(oppFitted, oppDiscX - 40, 618);
  ctx.font = font(800, 15.5);
  ctx.fillStyle = p.muted;
  ctx.fillText(oppState, oppDiscX - 40, 644);
  ctx.textAlign = 'left';
  // The score plate, lifted in front.
  shadowRect(ctx, 28, 558, 234, 120, 14, '#16233F', 24, 11);
  gradRect(ctx, 28, 558, 234, 120, 14, '#1F2F50', '#16233F', '#0D1528');
  ctx.lineWidth = 1;
  ctx.strokeStyle = 'rgba(255,255,255,0.25)';
  rounded(ctx, 28, 558, 234, 120, 14);
  ctx.stroke();
  chromeC(ctx, 70, 220, 559);
  disc3dC(ctx, 70, 592, 21, m.team.colour, m.team.short, logo);
  if (m.event) {
    // Only the score line flips; logo + name chip stay (all-designs audit).
    const teamChipC = broadcastColour(m.team.colour);
    ctx.font = font(800, 17.5);
    const teamFitted = fitText(ctx, m.team.name.toUpperCase(), 132);
    const teamNameW = ctx.measureText(teamFitted).width;
    ctx.fillStyle = teamChipC;
    rounded(ctx, 96, 578, teamNameW + 18, 26, 13);
    ctx.fill();
    ctx.fillStyle = readableOn(teamChipC);
    ctx.fillText(teamFitted, 105, 600);
    ctx.save();
    rounded(ctx, 36, 566, 218, 104, 12);
    ctx.clip();
    flipZoneC(ctx, 36, 612, 218, 58, m.event);
    ctx.restore();
  } else {
    // The batting side's name on a chip in its own colour, bold.
    const teamChipC = broadcastColour(m.team.colour);
    ctx.font = font(800, 17.5);
    const teamFitted = fitText(ctx, m.team.name.toUpperCase(), 132);
    const teamNameW = ctx.measureText(teamFitted).width;
    ctx.fillStyle = teamChipC;
    rounded(ctx, 96, 578, teamNameW + 18, 26, 13);
    ctx.fill();
    ctx.fillStyle = readableOn(teamChipC);
    ctx.fillText(teamFitted, 105, 600);
    ctx.font = font(900, 46);
    ctx.fillText(m.score, 44, 654);
    const sw = ctx.measureText(m.score).width;
    ctx.font = font(800, 17);
    ctx.fillStyle = p.muted;
    ctx.fillText(`${m.overs.split(' / ')[0]} ov`, 44 + sw + 9, 654);
  }
  // The fact pills below; the title pill closing the row.
  const texts = (m.facts.length ? m.facts.map((f) => f.text) : m.strip.map((s) => s.text)).slice(0, 2);
  let fx = 28;
  for (const t of texts) {
    if (!t) continue;
    ctx.font = font(800, 14.5);
    const w = ctx.measureText(t).width + 22;
    rounded(ctx, fx, 690, w, 26, 13);
    ctx.fillStyle = 'rgba(255,255,255,0.10)';
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(255,255,255,0.16)';
    ctx.stroke();
    factC(ctx, t, fx + 11, 707.5, 14.5, '#DCE6F5', p.accent);
    fx += w + 8;
  }
  if (m.title) {
    ctx.font = font(800, 14.5);
    const tw = ctx.measureText(m.title.toUpperCase()).width + 22;
    const tx = 1252 - tw;
    rounded(ctx, tx, 690, tw, 26, 13);
    ctx.fillStyle = 'rgba(255,255,255,0.08)';
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(255,255,255,0.16)';
    ctx.stroke();
    ctx.fillStyle = '#E6EEFA';
    ctx.textAlign = 'right';
    ctx.fillText(fitText(ctx, m.title.toUpperCase(), tw - 22), 1252 - 11, 707.5);
    ctx.textAlign = 'left';
  }
}

/** A shield silhouette path: rounded shoulders, sides curving into the point. */
function shieldPathC(ctx: CanvasRenderingContext2D, cx: number, top: number, w: number, h: number): void {
  const shoulder = w * 0.16;
  ctx.beginPath();
  ctx.moveTo(cx - w / 2 + shoulder, top);
  ctx.lineTo(cx + w / 2 - shoulder, top);
  ctx.quadraticCurveTo(cx + w / 2, top, cx + w / 2, top + shoulder);
  ctx.lineTo(cx + w / 2, top + h * 0.52);
  ctx.quadraticCurveTo(cx + w / 2, top + h * 0.8, cx, top + h);
  ctx.quadraticCurveTo(cx - w / 2, top + h * 0.8, cx - w / 2, top + h * 0.52);
  ctx.lineTo(cx - w / 2, top + shoulder);
  ctx.quadraticCurveTo(cx - w / 2, top, cx - w / 2 + shoulder, top);
  ctx.closePath();
}

/** A Metal Shield badge: steel rim, team-colour face, logo or initials, name beneath. */
function shieldC(ctx: CanvasRenderingContext2D, cx: number, top: number, w: number, h: number, colour: string, short: string, logo?: CanvasImageSource | null): void {
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.47)';
  ctx.shadowBlur = 15;
  ctx.shadowOffsetY = 7;
  shieldPathC(ctx, cx, top, w, h);
  const rim = ctx.createLinearGradient(0, top, 0, top + h);
  rim.addColorStop(0, '#D7DEEB');
  rim.addColorStop(0.52, '#98A1B3');
  rim.addColorStop(1, '#5F6774');
  ctx.fillStyle = rim;
  ctx.fill();
  ctx.restore();
  const iw = w - 13;
  const ih = h - 15;
  const itop = top + 6;
  shieldPathC(ctx, cx, itop, iw, ih);
  const face = ctx.createLinearGradient(0, itop, 0, itop + ih);
  face.addColorStop(0, shadeHex(colour, 0.15));
  face.addColorStop(0.52, colour);
  face.addColorStop(1, shadeHex(colour, -0.08));
  ctx.fillStyle = face;
  ctx.fill();
  if (logo) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, top + h * 0.3, w * 0.29, 0, Math.PI * 2);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();
    ctx.clip();
    ctx.drawImage(logo, cx - w * 0.29, top + h * 0.3 - w * 0.29, w * 0.58, w * 0.58);
    ctx.restore();
  } else {
    ctx.fillStyle = readableOn(colour);
    ctx.font = font(900, w * 0.3);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(fitText(ctx, short.toUpperCase(), w * 0.8), cx, top + h * 0.3 + 1);
    ctx.textBaseline = 'alphabetic';
  }
  ctx.fillStyle = readableOn(colour);
  ctx.font = font(800, w * 0.115);
  ctx.textAlign = 'center';
  ctx.fillText(short.toUpperCase(), cx, top + h * 0.3 + w * 0.29 + 14);
  ctx.textAlign = 'left';
}

/** Metal Shield, mirroring drawMetalShield in ScorePainter.kt. */
function drawMetalShield(ctx: CanvasRenderingContext2D, m: ScoreModel, logo?: CanvasImageSource | null): void {
  const p = m.palette;
  // The steel slab.
  shadowRect(ctx, 58, 584, 1164, 92, 14, p.bg, 22, 9);
  gradRect(ctx, 58, 584, 1164, 92, 14, shadeHex(p.bg, 0.13), p.bg, shadeHex(p.bg, -0.08));
  bevelC(ctx, 58, 584, 1164, 92, 14);
  // The team-colour inlay stripe and the light line under it.
  ctx.fillStyle = broadcastColour(m.team.colour);
  ctx.fillRect(150, 584, 980, 5);
  ctx.fillStyle = 'rgba(255,255,255,0.35)';
  ctx.fillRect(150, 589, 980, 1.5);
  // The engraved score plate.
  rounded(ctx, 166, 595, 280, 70, 10);
  ctx.fillStyle = shadeHex(p.bg, -0.14);
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = 'rgba(255,255,255,0.20)';
  ctx.stroke();
  if (m.event) {
    ctx.save();
    rounded(ctx, 169, 598, 274, 64, 8);
    ctx.clip();
    flipZoneC(ctx, 169, 598, 274, 64, m.event);
    ctx.restore();
  } else {
    rounded(ctx, 169, 598, 274, 64, 8);
    ctx.fillStyle = p.panel;
    ctx.fill();
    ctx.font = font(800, 13.5);
    ctx.fillStyle = p.muted;
    ctx.fillText(fitText(ctx, m.team.name.toUpperCase(), 240), 185, 623);
    ctx.font = font(900, 46);
    ctx.fillStyle = p.text;
    ctx.fillText(m.score, 185, 655);
    const sw = ctx.measureText(m.score).width;
    ctx.font = font(800, 18);
    ctx.fillStyle = p.muted;
    ctx.fillText(`${m.overs.split(' / ')[0]} ov`, 185 + sw + 10, 655);
  }
  wellLinesC(ctx, 169, 598, 274, 64, 8);
  ctx.fillStyle = 'rgba(255,255,255,0.35)';
  ctx.beginPath();
  ctx.arc(456, 602, 3, 0, Math.PI * 2);
  ctx.arc(456, 658, 3, 0, Math.PI * 2);
  ctx.fill();
  // The play on the metal face.
  battersC(ctx, m, 470, 620);
  bowlerC(ctx, m, 824, 586, '#8A94A6');
  // The shields.
  shieldC(ctx, 104, 573, 92, 122, m.team.colour, m.team.short, logo);
  shieldC(ctx, 1176, 573, 92, 122, m.opponentColour, m.opponent);
  // The fact chips and the side chips.
  const texts = (m.facts.length ? m.facts.map((f) => f.text) : m.strip.map((s) => s.text)).slice(0, 3);
  let fx = 166;
  for (const t of texts) {
    if (!t) continue;
    ctx.font = font(800, 13.5);
    const w = ctx.measureText(t).width + 16;
    rounded(ctx, fx, 684, w, 26, 4);
    ctx.fillStyle = 'rgba(10,16,34,0.85)';
    ctx.fill();
    factC(ctx, t, fx + 8, 701, 13.5, '#E8EEF8', p.accent);
    fx += w + 8;
  }
  sideChipsC(ctx, m, 682, 1112);
}

/** A clay disc, mirroring ClayDisc in ScoreBar.tsx: a soft socket shade behind
 * the face (the pressed-in seat), the face a pastel-stepped gradient lit from
 * above, then the logo or the initials, and a gloss pool caught at the top. */
function clayDiscC(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, colour: string, short: string, logo?: CanvasImageSource | null): void {
  const c = broadcastColour(colour);
  ctx.beginPath();
  ctx.arc(cx, cy + 3, r + 5, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(0,0,0,0.20)';
  ctx.fill();
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.35)';
  ctx.shadowBlur = 10;
  ctx.shadowOffsetY = 4;
  const g = ctx.createLinearGradient(0, cy - r, 0, cy + r);
  g.addColorStop(0, shadeHex(c, 0.24));
  g.addColorStop(0.52, c);
  g.addColorStop(1, shadeHex(c, -0.1));
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = g;
  ctx.fill();
  ctx.restore();
  if (logo) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.72, 0, Math.PI * 2);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();
    ctx.clip();
    ctx.drawImage(logo, cx - r * 0.72, cy - r * 0.72, r * 1.44, r * 1.44);
    ctx.restore();
  } else {
    ctx.fillStyle = readableOn(c);
    ctx.font = font(900, r * 0.56);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(fitText(ctx, short.toUpperCase(), r * 1.6), cx, cy + 1);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
  }
  ctx.beginPath();
  ctx.ellipse(cx, cy - r * 0.52, r * 0.6, r * 0.26, 0, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255,255,255,0.30)';
  ctx.fill();
}

/** One batter on a clay capsule, mirroring the Clay capsules in ScoreBar.tsx:
 * a plump pastel pill that grows with the name — never a cut name. Returns
 * the capsule's width. */
function clayBatterC(ctx: CanvasRenderingContext2D, b: ScoreModel['batters'][number], x: number, y: number, colour: string): number {
  const c = broadcastColour(colour);
  const ink = readableOn(shadeHex(c, 0.28));
  const name = b.name.toUpperCase();
  ctx.font = font(800, 22);
  const nw = ctx.measureText(name).width;
  const starW = b.onStrike ? ctx.measureText(' *').width : 0;
  ctx.font = font(900, 24);
  const rw = ctx.measureText(String(b.runs)).width;
  ctx.font = font(700, 16);
  const bw = ctx.measureText(`(${b.balls})`).width;
  const w = 40 + nw + starW + 10 + rw + 8 + bw;
  shadowRect(ctx, x, y, w, 40, 20, shadeHex(c, 0.29), 10, 5);
  gradRect(ctx, x, y, w, 40, 20, shadeHex(c, 0.4), shadeHex(c, 0.29), shadeHex(c, 0.19));
  rounded(ctx, x + 16, y + 3, w - 32, 5, 2.5);
  ctx.fillStyle = 'rgba(255,255,255,0.40)';
  ctx.fill();
  let tx = x + 20;
  const base = y + 27;
  ctx.font = font(b.onStrike ? 900 : 800, 22);
  ctx.fillStyle = ink;
  ctx.fillText(name, tx, base);
  tx += nw;
  if (b.onStrike) {
    ctx.font = font(900, 22);
    ctx.fillStyle = shadeHex(c, -0.3);
    ctx.fillText(' *', tx, base);
    tx += starW;
  }
  tx += 10;
  ctx.font = font(900, 24);
  ctx.fillStyle = ink;
  ctx.fillText(String(b.runs), tx, base);
  tx += rw + 8;
  ctx.font = font(700, 16);
  ctx.globalAlpha = 0.62;
  ctx.fillText(`(${b.balls})`, tx, base);
  ctx.globalAlpha = 1;
  return w;
}

/** Clay, mirroring drawClay in ScorePainter.kt. */
function drawClay(ctx: CanvasRenderingContext2D, m: ScoreModel, logo?: CanvasImageSource | null): void {
  const p = m.palette;
  const tc = broadcastColour(m.team.colour);
  const oc = broadcastColour(m.opponentColour);
  const slabInk = readableOn(shadeHex(tc, 0.27));
  const bowlInk = readableOn(shadeHex(oc, 0.28));

  // The capsules hang below the slab, drawn first: the popped-out score
  // panel tucks over their tops.
  let px = 196;
  for (const b of m.batters) px += clayBatterC(ctx, b, px, 656, m.team.colour) + 12;
  // The bowler capsule at the right: label and name over the over's balls.
  const bName = (m.bowler?.name ?? m.opponentName).toUpperCase();
  const bFig = m.bowler?.figures ?? '';
  ctx.font = font(900, 22);
  const bnw = ctx.measureText(bName).width;
  ctx.font = font(900, 20);
  const bfw = bFig ? ctx.measureText(bFig).width + 12 : 0;
  ctx.font = font(800, 10.5);
  const blw = ctx.measureText('BOWLING').width + 10;
  const chips = m.chips.slice(-6);
  const ballsW = chips.length ? chips.length * 27 - 5 : 0;
  const capW = Math.max(blw + bnw + bfw, ballsW) + 36;
  const bx = 1234 - capW;
  shadowRect(ctx, bx, 646, capW, 56, 28, shadeHex(oc, 0.29), 10, 5);
  gradRect(ctx, bx, 646, capW, 56, 28, shadeHex(oc, 0.4), shadeHex(oc, 0.29), shadeHex(oc, 0.19));
  rounded(ctx, bx + 16, 649, capW - 32, 5, 2.5);
  ctx.fillStyle = 'rgba(255,255,255,0.40)';
  ctx.fill();
  let btx = bx + 18;
  ctx.font = font(800, 10.5);
  ctx.globalAlpha = 0.7;
  ctx.fillStyle = bowlInk;
  ctx.fillText('BOWLING', btx, 671);
  ctx.globalAlpha = 1;
  btx += blw;
  ctx.font = font(900, 22);
  ctx.fillText(bName, btx, 671);
  if (bFig) {
    ctx.font = font(900, 20);
    ctx.fillText(bFig, btx + bnw + 12, 671);
  }
  chips.forEach((c, i) => {
    ballDiscC(ctx, c, bx + 29 + i * 27, 688, 11, p);
  });

  // The clay slab: a chunky rounded lump in the batting colour's pastel
  // step, bright along the top, soft shade along the foot.
  shadowRect(ctx, 46, 540, 1188, 104, 28, shadeHex(tc, 0.28), 26, 12);
  gradRect(ctx, 46, 540, 1188, 104, 28, shadeHex(tc, 0.37), shadeHex(tc, 0.28), shadeHex(tc, 0.18));
  ctx.save();
  rounded(ctx, 46, 540, 1188, 104, 28);
  ctx.clip();
  ctx.fillStyle = 'rgba(0,0,0,0.15)';
  ctx.fillRect(46, 618, 1188, 26);
  ctx.restore();
  rounded(ctx, 72, 548, 1136, 12, 6);
  ctx.fillStyle = 'rgba(255,255,255,0.32)';
  ctx.fill();

  // The facts on the slab's face, big; the title above them when there is one.
  if (m.title) {
    ctx.font = font(800, 14.5);
    ctx.fillStyle = slabInk;
    ctx.globalAlpha = 0.85;
    ctx.fillText(fitText(ctx, m.title.toUpperCase(), 380), 572, 580);
    ctx.globalAlpha = 1;
    factLineC(ctx, m, 2, 572, 620, 19, slabInk, slabInk, 950);
  } else {
    factLineC(ctx, m, 2, 572, 606, 19, slabInk, slabInk, 950);
  }

  // The fielding side closing the slab's right end.
  const oppState = m.opponentScore != null ? `${m.opponentScore} (${m.opponentOvers ?? ''})` : 'YET TO BAT';
  ctx.textAlign = 'right';
  ctx.font = font(900, 20);
  ctx.fillStyle = slabInk;
  ctx.fillText(fitText(ctx, m.opponentName.toUpperCase(), 210), 1086, 584);
  ctx.font = font(700, 15.5);
  ctx.globalAlpha = 0.8;
  ctx.fillText(oppState, 1086, 610);
  ctx.globalAlpha = 1;
  ctx.textAlign = 'left';

  // The clay discs pressed into the slab's ends.
  clayDiscC(ctx, 126, 592, 57, m.team.colour, m.team.short, logo);
  clayDiscC(ctx, 1156, 592, 44, m.opponentColour, m.opponent);

  // The popped-out score panel in the full team colour; on a moment it fills
  // with the event colour and the word rides the flip inside it.
  shadowRect(ctx, 208, 524, 332, 148, 26, tc, 22, 10);
  if (m.event) {
    ctx.save();
    rounded(ctx, 208, 518, 332, 148, 26);
    ctx.clip();
    flipZoneC(ctx, 208, 518, 332, 148, m.event);
    ctx.restore();
  } else {
    gradRect(ctx, 208, 518, 332, 148, 26, shadeHex(tc, 0.13), tc, shadeHex(tc, -0.09));
    const ink = readableOn(tc);
    ctx.font = font(800, 17);
    ctx.fillStyle = ink;
    ctx.globalAlpha = 0.88;
    ctx.fillText(fitText(ctx, m.team.name.toUpperCase(), 290), 232, 568);
    ctx.globalAlpha = 1;
    ctx.font = font(900, 66);
    ctx.fillText(slashScore(m), 230, 636);
    const sw = ctx.measureText(slashScore(m)).width;
    ctx.font = font(800, 21);
    ctx.globalAlpha = 0.85;
    ctx.fillText(`${m.overs.split(' / ')[0]} ov`, 230 + sw + 12, 636);
    ctx.globalAlpha = 1;
  }
  // The clay shading stays over the panel, flip or not.
  ctx.save();
  rounded(ctx, 208, 518, 332, 148, 26);
  ctx.clip();
  ctx.fillStyle = 'rgba(0,0,0,0.18)';
  ctx.fillRect(208, 642, 332, 24);
  ctx.restore();
  rounded(ctx, 226, 527, 296, 11, 5.5);
  ctx.fillStyle = 'rgba(255,255,255,0.30)';
  ctx.fill();

  // The chase banner as a clay tablet in the capsules row.
  if (m.banner) {
    const banner = m.banner.toUpperCase();
    ctx.font = font(900, 15);
    const tw = ctx.measureText(banner).width + 30;
    const tx = Math.min(px + 14, 1234 - capW - tw - 16);
    if (tx > px) {
      shadowRect(ctx, tx, 660, tw, 32, 12, p.accent, 9, 4);
      ctx.fillStyle = readableOn(p.accent);
      ctx.font = font(900, 15);
      ctx.fillText(banner, tx + 15, 681);
    }
  }
}

/** A parallelogram segment path: (x, y) top-left of the bounding box, top edge
 * leaning right by s. */
function slantPathC(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, s: number): void {
  ctx.beginPath();
  ctx.moveTo(x + s, y);
  ctx.lineTo(x + w + s, y);
  ctx.lineTo(x + w, y + h);
  ctx.lineTo(x, y + h);
  ctx.closePath();
}

function slantSegC(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, top: string, mid: string, bot: string, shadow: boolean): void {
  if (shadow) shadowPathC(ctx, x, y, w, h);
  const g = ctx.createLinearGradient(0, y, 0, y + h);
  g.addColorStop(0, top);
  g.addColorStop(0.52, mid);
  g.addColorStop(1, bot);
  slantPathC(ctx, x, y, w, h, 19);
  ctx.fillStyle = g;
  ctx.fill();
  slantTopEdgeC(ctx, x, y, w, 19);
}

function shadowPathC(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number): void {
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.39)';
  ctx.shadowBlur = 8;
  ctx.shadowOffsetY = 5;
  slantPathC(ctx, x, y, w, h, 19);
  ctx.fillStyle = '#000000';
  ctx.fill();
  ctx.restore();
}

function slantTopEdgeC(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, s: number): void {
  ctx.beginPath();
  ctx.moveTo(x + s, y);
  ctx.lineTo(x + w + s, y);
  ctx.lineTo(x + w + s - 1, y + 2);
  ctx.lineTo(x + s + 1, y + 2);
  ctx.closePath();
  ctx.fillStyle = 'rgba(255,255,255,0.25)';
  ctx.fill();
}

/** Angle Steps, mirroring drawAngleSteps in ScorePainter.kt. */
function drawAngleSteps(ctx: CanvasRenderingContext2D, m: ScoreModel, logo?: CanvasImageSource | null): void {
  const p = m.palette;
  // The receding back plate, shifted right so it peeps at the right end as
  // it does at the start (FAISAL's pencil marks, 2026-12-09).
  slantSegC(ctx, 74, 566, 1140, 88, shadeHex(p.bg, -0.03), shadeHex(p.bg, -0.03), shadeHex(p.bg, -0.03), false);
  // Segment 1: the badge block.
  slantSegC(ctx, 40, 584, 110, 84, shadeHex(m.team.colour, 0.13), m.team.colour, shadeHex(m.team.colour, -0.06), true);
  if (logo) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(104, 618, 26, 0, Math.PI * 2);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();
    ctx.clip();
    ctx.drawImage(logo, 104 - 26, 618 - 26, 52, 52);
    ctx.restore();
  } else {
    ctx.fillStyle = m.team.text;
    ctx.font = font(900, 24);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(fitText(ctx, m.team.short.toUpperCase(), 62), 104, 619);
    ctx.textBaseline = 'alphabetic';
  }
  ctx.fillStyle = m.team.text;
  ctx.font = font(800, 14);
  ctx.textAlign = 'center';
  ctx.fillText(m.team.short.toUpperCase(), 104, 656);
  ctx.textAlign = 'left';
  // Segment 2: the score. The tight cascade (steps 4, 2, 2 and clean 6px
  // gaps at every joint) matches drawAngleSteps in ScorePainter.kt.
  if (m.event) {
    ctx.save();
    slantPathC(ctx, 156, 588, 311, 84, 19);
    ctx.clip();
    flipZoneC(ctx, 156, 588, 330, 84, m.event);
    ctx.restore();
    slantTopEdgeC(ctx, 156, 588, 311, 19);
  } else {
    slantSegC(ctx, 156, 588, 311, 84, shadeHex(p.panel, 0.11), shadeHex(p.panel, 0.04), p.panel, true);
    ctx.font = font(800, 13);
    ctx.fillStyle = p.muted;
    ctx.fillText(fitText(ctx, m.team.name.toUpperCase(), 250), 188, 614);
    ctx.font = font(900, 44);
    ctx.fillStyle = p.text;
    ctx.fillText(m.score, 188, 649);
    const sw = ctx.measureText(m.score).width;
    ctx.font = font(800, 17);
    ctx.fillStyle = p.muted;
    ctx.fillText(`${m.overs.split(' / ')[0]} ov`, 188 + sw + 9, 649);
  }
  // Segment 3: the batters.
  slantSegC(ctx, 476, 591, 324, 84, shadeHex(p.bg, 0.07), p.bg, shadeHex(p.bg, -0.04), true);
  battersC(ctx, m, 506, 621);
  // Segment 4: the bowler, compact.
  slantSegC(ctx, 812, 594, 411, 84, shadeHex(p.panel, 0.07), shadeHex(p.panel, 0.02), shadeHex(p.panel, -0.05), true);
  const bowlerName = (m.bowler?.name ?? m.opponentName).toUpperCase();
  const figures = m.bowler?.figures ?? '';
  ctx.font = font(800, 10.5);
  ctx.fillStyle = '#7898B2';
  ctx.fillText('B O W L I N G', 842, 616);
  ctx.font = font(800, 18);
  ctx.fillStyle = p.text;
  const shown = fitText(ctx, bowlerName, 190);
  ctx.fillText(shown, 842, 640);
  const nw = ctx.measureText(shown).width;
  if (figures) {
    ctx.font = font(800, 15);
    ctx.fillStyle = p.accent;
    ctx.fillText(figures, 842 + nw + 8, 640);
  }
  m.chips.slice(-6).forEach((c, i) => {
    ballDiscC(ctx, c, 853 + i * 27, 659, 11, p);
  });
  // The fact chips and the side chips underneath.
  const texts = (m.facts.length ? m.facts.map((f) => f.text) : m.strip.map((s) => s.text)).slice(0, 3);
  let fx = 40;
  for (const t of texts) {
    if (!t) continue;
    ctx.font = font(800, 13.5);
    const w = ctx.measureText(t).width + 16;
    rounded(ctx, fx, 690, w, 26, 4);
    ctx.fillStyle = 'rgba(8,14,22,0.85)';
    ctx.fill();
    factC(ctx, t, fx + 8, 707, 13.5, '#E8EEF8', p.accent);
    fx += w + 8;
  }
  sideChipsC(ctx, m, 688, 1240);
}

/** Designs 31–35 (2026-12-09): canvas mirrors of Waves / Versus / CardStack /
 * Equation / Proud in ScoreBar.tsx, same 1280×720 geometry. No fact-chips or
 * side-chips row under any of them — the RN bars show none either. The score
 * is shown slash-style ("103/2"), as the RN bars print it. */
const slashScore = (m: ScoreModel): string => m.score.replace('-', '/');
const bareOvers = (m: ScoreModel): string => m.overs.split(' / ')[0] ?? m.overs;
const chaseLineC = (m: ScoreModel): { label: string; value: string } =>
  m.target != null ? { label: 'TARGET', value: String(m.target) } : { label: 'CRR', value: m.crr ?? '—' };

/** One batter row on a coloured zone: a small accent bar before the striker's
 * name, the name left, runs and (balls) right-aligned to `rightX`. */
function batterRowC(ctx: CanvasRenderingContext2D, b: ScoreModel['batters'][number], x: number, rightX: number, y: number, ink: string, accent: string, nameSize = 19, runsSize = 20, ballsSize = 14, markBar = true, star = false): void {
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  ctx.font = font(900, runsSize);
  const runsW = ctx.measureText(String(b.runs)).width;
  ctx.font = font(600, ballsSize);
  const ballsW = ctx.measureText(`(${b.balls})`).width;
  const nameX = x + (markBar ? 10 : 0);
  const nameMax = Math.max(20, rightX - ballsW - 8 - runsW - 8 - nameX);
  if (markBar && b.onStrike) {
    ctx.fillStyle = accent;
    ctx.fillRect(x, y - 15, 3, 20);
  }
  ctx.font = font(b.onStrike ? 800 : 600, nameSize);
  ctx.fillStyle = ink;
  const fitted = fitText(ctx, b.name.toUpperCase(), nameMax);
  ctx.fillText(fitted, nameX, y);
  if (star && b.onStrike) {
    ctx.fillStyle = accent;
    ctx.fillText(' *', nameX + ctx.measureText(fitted).width, y);
  }
  ctx.textAlign = 'right';
  ctx.font = font(900, runsSize);
  ctx.fillText(String(b.runs), rightX - ballsW - 8, y);
  ctx.font = font(600, ballsSize);
  ctx.globalAlpha = 0.65;
  ctx.fillText(`(${b.balls})`, rightX, y);
  ctx.globalAlpha = 1;
  ctx.textAlign = 'left';
}

/** The bowler line on a coloured zone: name left, figures in the accent at the right edge. */
function bowlerLineC(ctx: CanvasRenderingContext2D, m: ScoreModel, x: number, rightX: number, y: number, ink: string, accent: string, nameSize = 19, figSize = 17): void {
  const name = (m.bowler?.name ?? m.opponentName).toUpperCase();
  const figures = m.bowler?.figures ?? '';
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  ctx.font = font(900, figSize);
  const figW = figures ? ctx.measureText(figures).width : 0;
  ctx.font = font(800, nameSize);
  ctx.fillStyle = ink;
  ctx.fillText(fitText(ctx, name, Math.max(20, rightX - x - (figures ? figW + 9 : 0))), x, y);
  if (figures) {
    ctx.font = font(900, figSize);
    ctx.fillStyle = accent;
    ctx.textAlign = 'right';
    ctx.fillText(figures, rightX, y);
    ctx.textAlign = 'left';
  }
}

/** This over as outlined rounded boxes, as in drawPsl (and PslOverBoxes in
 * ScoreBar.tsx): a slot not yet bowled is just its outline; a bowled ball
 * fills its box in its own colour. Returns the x after the last box. */
function overBoxesC(ctx: CanvasRenderingContext2D, m: ScoreModel, x: number, y: number, size = 19): number {
  const p = m.palette;
  const chips = m.chips.length > 8 ? m.chips.slice(-8) : m.chips;
  const slots = Math.max(6, chips.length);
  const boxS = chips.length > 6 ? size - 3 : size;
  let bx = x;
  for (let i = 0; i < slots; i++) {
    const c = chips[i];
    rounded(ctx, bx, y, boxS, boxS, 5);
    if (c) {
      ctx.fillStyle = c.kind === 'four' ? p.four : c.kind === 'six' ? p.six : c.kind === 'wicket' ? p.wicket : c.kind === 'extra' ? p.accent : 'rgba(255,255,255,0.15)';
      ctx.fill();
      ctx.fillStyle = c.kind === 'extra' ? readableOn(p.accent) : '#FFFFFF';
      ctx.font = font(900, Math.round(boxS * 0.52));
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(c.label, bx + boxS / 2, y + boxS / 2 + 1);
      ctx.textBaseline = 'alphabetic';
      ctx.textAlign = 'left';
    } else {
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = 'rgba(255,255,255,0.5)';
      ctx.stroke();
    }
    bx += boxS + 5;
  }
  return bx;
}

/** A team disc with the pale ring the RN RingDisc draws: the logo in a white
 * circle, or the short name on the team colour when there is no logo. */
function ringDiscC(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, colour: string, short: string, logo?: CanvasImageSource | null): void {
  if (logo) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r - 2, 0, Math.PI * 2);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();
    ctx.clip();
    ctx.drawImage(logo, cx - r + 2, cy - r + 2, (r - 2) * 2, (r - 2) * 2);
    ctx.restore();
  } else {
    ctx.beginPath();
    ctx.arc(cx, cy, r - 2, 0, Math.PI * 2);
    ctx.fillStyle = colour;
    ctx.fill();
    ctx.fillStyle = readableOn(colour);
    ctx.font = font(900, Math.round(r * 0.55));
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(fitText(ctx, short.toUpperCase(), r * 1.6), cx, cy + 1);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
  }
  ctx.beginPath();
  ctx.arc(cx, cy, r - 1, 0, Math.PI * 2);
  ctx.lineWidth = 3;
  ctx.strokeStyle = 'rgba(255,255,255,0.85)';
  ctx.stroke();
}

/** Waves, mirroring Waves in ScoreBar.tsx. */
function drawWaves(ctx: CanvasRenderingContext2D, m: ScoreModel, _logo?: CanvasImageSource | null): void {
  const p = m.palette;
  const bat = broadcastColour(m.team.colour);
  const bowl = broadcastColour(m.opponentColour);
  const batInk = readableOn(bat);
  const bowlInk = readableOn(bowl);
  const y = 560;
  const h = 88;
  // The bar: white base, the two team zones, the S-curve dividers painted over them.
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.45)';
  ctx.shadowBlur = 22;
  ctx.shadowOffsetY = 4;
  rounded(ctx, 40, y, 1200, h, 10);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.restore();
  ctx.save();
  rounded(ctx, 40, y, 1200, h, 10);
  ctx.clip();
  ctx.fillStyle = bat;
  ctx.fillRect(40, y, 330, h);
  ctx.fillStyle = bowl;
  ctx.fillRect(910, y, 330, h);
  // Wave divider 1: the batting zone's background, with the white S-curve over it.
  ctx.beginPath();
  ctx.moveTo(342, y);
  ctx.bezierCurveTo(366, y + 28, 340, y + 60, 364, y + h);
  ctx.lineTo(370, y + h);
  ctx.lineTo(370, y);
  ctx.closePath();
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  // Wave divider 2: the bowling colour's S-curve over the white plate.
  ctx.beginPath();
  ctx.moveTo(938, y);
  ctx.bezierCurveTo(914, y + 28, 940, y + 60, 916, y + h);
  ctx.lineTo(944, y + h);
  ctx.lineTo(944, y);
  ctx.closePath();
  ctx.fillStyle = bowl;
  ctx.fill();
  // The batters on the batting colour, left.
  m.batters.forEach((b, i) => batterRowC(ctx, b, 56, 320, 592 + i * 30, batInk, p.accent, 19, 20, 14, true, true));
  // The white centre plate: team short in the team colour, the big score, the
  // overs — one centred line — and the run rate below it. The flip fills it.
  if (m.event) {
    flipZoneC(ctx, 370, y, 540, h, m.event);
  } else {
    const total = m.overs.split(' / ')[1] ?? '';
    const oversText = total ? `${bareOvers(m)} / ${total}` : bareOvers(m);
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';
    ctx.font = font(900, 16);
    const shortW = ctx.measureText(m.team.short.toUpperCase()).width;
    ctx.font = font(900, 40);
    const scoreW = ctx.measureText(slashScore(m)).width;
    ctx.font = font(700, 16);
    const oversW = ctx.measureText(oversText).width;
    let lx = 640 - (shortW + 8 + scoreW + 8 + oversW) / 2;
    ctx.font = font(900, 16);
    ctx.fillStyle = bat;
    ctx.fillText(m.team.short.toUpperCase(), lx, 602);
    lx += shortW + 8;
    ctx.font = font(900, 40);
    ctx.fillStyle = '#111318';
    ctx.fillText(slashScore(m), lx, 602);
    lx += scoreW + 8;
    ctx.font = font(700, 16);
    ctx.fillStyle = '#5D6675';
    ctx.fillText(oversText, lx, 602);
    const rrLabel = 'RUN RATE ';
    const rrValue = m.crr ?? '—';
    ctx.font = font(800, 14);
    const rrLabelW = ctx.measureText(rrLabel).width;
    ctx.font = font(900, 14);
    const rrValueW = ctx.measureText(rrValue).width;
    lx = 640 - (rrLabelW + rrValueW) / 2;
    ctx.font = font(800, 14);
    ctx.fillStyle = '#5D6675';
    ctx.fillText(rrLabel, lx, 632);
    ctx.font = font(900, 14);
    ctx.fillStyle = '#111318';
    ctx.fillText(rrValue, lx + rrLabelW, 632);
  }
  // The bowler on the bowling colour, right.
  ctx.font = font(700, 11);
  ctx.fillStyle = bowlInk;
  ctx.globalAlpha = 0.75;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText('BOWLER', 960, 578);
  ctx.globalAlpha = 1;
  bowlerLineC(ctx, m, 960, 1224, 602, bowlInk, p.accent);
  m.chips.slice(-6).forEach((c, i) => {
    ballDiscC(ctx, c, 971 + i * 27, 630, 11, p);
  });
  ctx.restore();
}

/** Versus, mirroring Versus in ScoreBar.tsx. */
function drawVersus(ctx: CanvasRenderingContext2D, m: ScoreModel, _logo?: CanvasImageSource | null): void {
  const p = m.palette;
  const bat = broadcastColour(m.team.colour);
  const bowl = broadcastColour(m.opponentColour);
  const batInk = readableOn(bat);
  const bowlInk = readableOn(bowl);
  const line = chaseLineC(m);
  const y = 556;
  const h = 92;
  // The split bar: batting colour left, black centre block, bowling colour right.
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.45)';
  ctx.shadowBlur = 22;
  ctx.shadowOffsetY = 4;
  rounded(ctx, 40, y, 1200, h, 6);
  ctx.fillStyle = m.event ? m.event.colour : bat;
  ctx.fill();
  ctx.restore();
  ctx.save();
  rounded(ctx, 40, y, 1200, h, 6);
  ctx.clip();
  ctx.fillStyle = m.event ? m.event.colour : bat;
  ctx.fillRect(40, y, 600, h);
  ctx.fillStyle = p.bg;
  ctx.fillRect(640, y, 148, h);
  ctx.fillStyle = bowl;
  ctx.fillRect(788, y, 452, h);
  // Left block: the score zone, then the batters behind a pale divider.
  // On a flip the whole left block takes the event colour and the word rides
  // in the score zone, as in the RN bar (the batters stay visible).
  const leftInk = m.event ? readableOn(m.event.colour) : batInk;
  if (m.event) {
    ctx.fillStyle = readableOn(m.event.colour);
    ctx.font = font(900, 40, true);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(fitText(ctx, m.event.label, 270), 183, y + h / 2 + 2);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
  } else {
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';
    ctx.font = font(900, 20);
    const shortW = ctx.measureText(m.team.short.toUpperCase()).width;
    ctx.font = font(900, 20);
    ctx.fillStyle = batInk;
    ctx.fillText(m.team.short.toUpperCase(), 56, 600);
    ctx.font = font(900, 42);
    ctx.fillText(slashScore(m), 56 + shortW + 8, 600);
    ctx.font = font(700, 16);
    ctx.globalAlpha = 0.85;
    ctx.fillText(`v ${m.opponent.toUpperCase()} · ${bareOvers(m)} ov`, 56, 628);
    ctx.globalAlpha = 1;
  }
  ctx.fillStyle = 'rgba(255,255,255,0.25)';
  ctx.fillRect(322, y + 16, 1.5, h - 32);
  m.batters.forEach((b, i) => {
    const rowY = 590 + i * 30;
    ctx.fillStyle = b.onStrike ? p.accent : 'transparent';
    ctx.font = font(900, 13);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    if (b.onStrike) ctx.fillText('▶', 338, rowY);
    batterRowC(ctx, b, 352, 620, rowY, leftInk, p.accent, 18, 19, 13, false, false);
  });
  // The black TARGET / CRR block.
  ctx.fillStyle = p.accent;
  ctx.font = font(900, 13);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(line.label, 714, 588);
  ctx.fillStyle = '#FFFFFF';
  ctx.font = font(900, 36);
  ctx.fillText(line.value, 714, 624);
  ctx.textAlign = 'left';
  // The bowler on the bowling colour, with this over as outlined boxes.
  bowlerLineC(ctx, m, 804, 1224, 592, bowlInk, p.accent);
  overBoxesC(ctx, m, 804, 610, 19);
  ctx.restore();
}

/** Card Stack, mirroring CardStack in ScoreBar.tsx. */
function drawCardStack(ctx: CanvasRenderingContext2D, m: ScoreModel, _logo?: CanvasImageSource | null): void {
  const p = m.palette;
  const bat = broadcastColour(m.team.colour);
  const ink = readableOn(bat);
  // Row 1: the long card — teams left, the big score centred, the overs right.
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.45)';
  ctx.shadowBlur = 14;
  ctx.shadowOffsetY = 4;
  rounded(ctx, 40, 462, 1200, 58, 8);
  ctx.fillStyle = bat;
  ctx.fill();
  ctx.restore();
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  ctx.font = font(900, 18);
  ctx.fillStyle = ink;
  ctx.fillText(`${m.team.short.toUpperCase()} v ${m.opponent.toUpperCase()}`, 56, 497);
  const total = m.overs.split(' / ')[1] ?? '';
  ctx.font = font(900, 22);
  const bareW = ctx.measureText(bareOvers(m)).width;
  ctx.font = font(700, 15);
  const totalW = total ? ctx.measureText(` / ${total}`).width : 0;
  let ox = 1224 - bareW - totalW;
  ctx.font = font(900, 22);
  ctx.fillText(bareOvers(m), ox, 497);
  if (total) {
    ctx.font = font(700, 15);
    ctx.globalAlpha = 0.65;
    ctx.fillText(` / ${total}`, ox + bareW, 497);
    ctx.globalAlpha = 1;
  }
  if (m.event) {
    // The flip rides on a flip-colour rounded rect over the score area only —
    // the teams and overs stay visible, as in the RN bar.
    ctx.font = font(900, 36, true);
    const wordW = ctx.measureText(m.event.label).width;
    const rw = wordW + 48;
    rounded(ctx, 640 - rw / 2, 469, rw, 44, 8);
    ctx.fillStyle = m.event.colour;
    ctx.fill();
    ctx.fillStyle = readableOn(m.event.colour);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(m.event.label, 640, 492);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
  } else {
    ctx.font = font(900, 36);
    ctx.fillStyle = ink;
    ctx.textAlign = 'center';
    ctx.fillText(slashScore(m), 640, 497);
    ctx.textAlign = 'left';
  }
  // Row 2: the two batter cards and the bowler card, with 6px gaps.
  const cardXs = [40, 411, 782];
  const cardWs = [365, 365, 458];
  cardXs.forEach((cx, i) => {
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.35)';
    ctx.shadowBlur = 10;
    ctx.shadowOffsetY = 3;
    rounded(ctx, cx, 526, cardWs[i] ?? 0, 62, 8);
    ctx.fillStyle = bat;
    ctx.fill();
    ctx.restore();
  });
  m.batters.forEach((b, i) => {
    const cx = cardXs[i] ?? 40;
    const cw = cardWs[i] ?? 365;
    batterRowC(ctx, b, cx + 14, cx + cw - 14, 556, ink, p.accent, 18, 20, 14, false, true);
    ctx.font = font(700, 11);
    ctx.fillStyle = ink;
    ctx.globalAlpha = 0.65;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(b.onStrike ? 'ON STRIKE' : 'BATTER', cx + 14, 578);
    ctx.globalAlpha = 1;
  });
  ctx.font = font(700, 11);
  ctx.fillStyle = ink;
  ctx.globalAlpha = 0.65;
  ctx.fillText('BOWLING', 796, 548);
  ctx.globalAlpha = 1;
  bowlerLineC(ctx, m, 796, 1226, 572, ink, p.accent, 18, 17);
  // Row 3: THIS OVER, in a card aligned under the bowler card. The label and
  // the boxes share the row so the card fits its 40px height (the RN card
  // stacks them; the canvas bar is shorter).
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.35)';
  ctx.shadowBlur = 10;
  ctx.shadowOffsetY = 3;
  rounded(ctx, 782, 594, 458, 40, 8);
  ctx.fillStyle = bat;
  ctx.fill();
  ctx.restore();
  ctx.font = font(700, 11);
  ctx.fillStyle = ink;
  ctx.globalAlpha = 0.65;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText('THIS OVER', 796, 619);
  ctx.globalAlpha = 1;
  const labelW = ctx.measureText('THIS OVER').width;
  overBoxesC(ctx, m, 796 + labelW + 14, 604, 18);
  // Row 4: the centred dark RUN RATE strip.
  {
    const rrLabel = 'RUN RATE ';
    const rrValue = m.crr ?? '—';
    ctx.font = font(800, 13);
    const labelW2 = ctx.measureText(rrLabel).width;
    ctx.font = font(900, 16);
    const valueW = ctx.measureText(rrValue).width;
    const stripW = labelW2 + valueW + 40;
    rounded(ctx, 640 - stripW / 2, 640, stripW, 30, 15);
    ctx.fillStyle = p.bg;
    ctx.fill();
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    let sx = 640 - stripW / 2 + 20;
    ctx.font = font(800, 13);
    ctx.fillStyle = p.muted;
    ctx.fillText(rrLabel, sx, 656);
    sx += labelW2;
    ctx.font = font(900, 16);
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText(rrValue, sx, 656);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
  }
}

/** Equation, mirroring Equation in ScoreBar.tsx. */
function drawEquation(ctx: CanvasRenderingContext2D, m: ScoreModel, logo?: CanvasImageSource | null): void {
  const p = m.palette;
  const bat = broadcastColour(m.team.colour);
  const ink = readableOn(bat);
  const y = 560;
  const h = 88;
  // The bar in the batting colour, with the dark centre block.
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.45)';
  ctx.shadowBlur = 22;
  ctx.shadowOffsetY = 4;
  rounded(ctx, 40, y, 1200, h, 8);
  ctx.fillStyle = bat;
  ctx.fill();
  ctx.restore();
  ctx.save();
  rounded(ctx, 40, y, 1200, h, 8);
  ctx.clip();
  ctx.fillStyle = bat;
  ctx.fillRect(40, y, 1200, h);
  // The striker rides in a dark pill; the other batter is plain on the colour.
  m.batters.forEach((b, i) => {
    const rowY = 594 + i * 30;
    if (b.onStrike) {
      ctx.font = font(900, 19);
      const runsW = ctx.measureText(String(b.runs)).width;
      ctx.font = font(600, 14);
      const ballsW = ctx.measureText(`(${b.balls})`).width;
      ctx.font = font(800, 18);
      // The pill ends before the centre block at 390: a long striker
      // name shrinks instead of sliding underneath it.
      const eqName = fitText(ctx, b.name.toUpperCase(), 380 - 140 - 20 - 7 - runsW - 7 - ballsW);
      const nameW = ctx.measureText(eqName).width;
      const pillW = 20 + nameW + 7 + runsW + 7 + ballsW;
      rounded(ctx, 140, rowY - 19, pillW, 26, 13);
      ctx.fillStyle = p.bg;
      ctx.fill();
      let tx = 150;
      // Font already fitted by fitText above — do not reset it here.
      ctx.fillStyle = '#FFFFFF';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';
      ctx.fillText(eqName, tx, rowY);
      tx += nameW + 7;
      ctx.font = font(900, 19);
      ctx.fillText(String(b.runs), tx, rowY);
      tx += runsW + 7;
      ctx.font = font(600, 14);
      ctx.globalAlpha = 0.6;
      ctx.fillText(`(${b.balls})`, tx, rowY);
      ctx.globalAlpha = 1;
    } else {
      batterRowC(ctx, b, 140, 390, rowY, ink, p.accent, 18, 19, 14);
    }
  });
  // The dark centre block: team, score and overs, a gold rule, the equation.
  // The flip fills the block.
  if (m.event) {
    flipZoneC(ctx, 390, y, 300, h, m.event);
  } else {
    ctx.fillStyle = p.bg;
    ctx.fillRect(390, y, 300, h);
    const eq = m.banner ? m.banner.toUpperCase() : m.crr ? `RUN RATE ${m.crr}` : '';
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';
    ctx.font = font(900, 16);
    const shortW = ctx.measureText(m.team.short.toUpperCase()).width;
    ctx.font = font(900, 36);
    const scoreW = ctx.measureText(slashScore(m)).width;
    ctx.font = font(700, 16);
    const oversW = ctx.measureText(`${bareOvers(m)} ov`).width;
    let lx = 540 - (shortW + 8 + scoreW + 8 + oversW) / 2;
    ctx.font = font(900, 16);
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText(m.team.short.toUpperCase(), lx, 600);
    lx += shortW + 8;
    ctx.font = font(900, 36);
    ctx.fillText(slashScore(m), lx, 600);
    lx += scoreW + 8;
    ctx.font = font(700, 16);
    ctx.fillStyle = p.muted;
    ctx.fillText(`${bareOvers(m)} ov`, lx, 600);
    if (eq) {
      ctx.fillStyle = p.accent;
      ctx.fillRect(432, 612, 216, 2);
      ctx.font = font(900, 16);
      ctx.textAlign = 'center';
      ctx.fillText(fitText(ctx, eq, 280), 540, 634);
      ctx.textAlign = 'left';
    }
  }
  // The bowler, with the venue (or the title) below.
  bowlerLineC(ctx, m, 710, 1080, 592, ink, p.accent, 18, 17);
  ctx.font = font(700, 14);
  ctx.fillStyle = ink;
  ctx.globalAlpha = 0.65;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(fitText(ctx, (m.venue ?? m.title ?? '').toUpperCase(), 370), 710, 622);
  ctx.globalAlpha = 1;
  // The ringed discs at both edges, over the bar.
  ringDiscC(ctx, 94, 604, 27, m.team.colour, m.team.short, logo);
  ringDiscC(ctx, 1186, 604, 27, m.opponentColour, m.opponent);
  ctx.restore();
}

/** One Proud badge: a block taller than the bar, in the team's own colour —
 * the logo large on a white plate, the short name beneath; the short name
 * stands big where the logo would be. */
function proudBadgeC(ctx: CanvasRenderingContext2D, x: number, colour: string, short: string, logo?: CanvasImageSource | null): void {
  const ink = readableOn(colour);
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.45)';
  ctx.shadowBlur = 14;
  ctx.shadowOffsetY = 4;
  rounded(ctx, x, 550, 88, 108, 10);
  ctx.fillStyle = colour;
  ctx.fill();
  ctx.restore();
  rounded(ctx, x, 550, 88, 108, 10);
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = 'rgba(255,255,255,0.4)';
  ctx.stroke();
  if (logo) {
    rounded(ctx, x + 12, 560, 64, 64, 8);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();
    ctx.save();
    rounded(ctx, x + 12, 560, 64, 64, 8);
    ctx.clip();
    ctx.drawImage(logo, x + 12, 560, 64, 64);
    ctx.restore();
  } else {
    ctx.fillStyle = ink;
    ctx.font = font(900, 26);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(fitText(ctx, short.toUpperCase(), 76), x + 44, 592);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
  }
  ctx.fillStyle = ink;
  ctx.font = font(800, 13);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(fitText(ctx, short.toUpperCase(), 80), x + 44, 650);
  ctx.textAlign = 'left';
}

/** Proud, mirroring Proud in ScoreBar.tsx. */
function drawProud(ctx: CanvasRenderingContext2D, m: ScoreModel, logo?: CanvasImageSource | null): void {
  const p = m.palette;
  const bat = broadcastColour(m.team.colour);
  const bowl = broadcastColour(m.opponentColour);
  const ink = readableOn(bat);
  const bowlInk = readableOn(bowl);
  const line = chaseLineC(m);
  const y = 560;
  const h = 88;
  // FAISAL, 2026-12-14 (all-designs audit): no band beyond the bar —
  // the animation must not grow the scoreboard. Every event flips the
  // score plate below, inside the resting bar's exact bounds.
  // The bar: the light score plate left, the batters, the dark TARGET block,
  // the bowler on the bowling colour right.
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.45)';
  ctx.shadowBlur = 22;
  ctx.shadowOffsetY = 4;
  rounded(ctx, 40, y, 1200, h, 8);
  ctx.fillStyle = bat;
  ctx.fill();
  ctx.restore();
  ctx.save();
  rounded(ctx, 40, y, 1200, h, 8);
  ctx.clip();
  ctx.fillStyle = bat;
  ctx.fillRect(40, y, 1200, h);
  ctx.fillStyle = shadeHex(bowl, -0.05);
  ctx.fillRect(828, y, 316, h);
  ctx.fillStyle = p.bg;
  ctx.fillRect(700, y, 128, h);
  // The light plate: score on white, "v opponent · venue" on a team-colour
  // strip under it. A wicket fills the plate with the wicket colour instead.
  if (m.event) {
    flipZoneC(ctx, 136, y, 216, h, m.event);
  } else {
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(136, y, 216, h);
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';
    ctx.font = font(900, 16);
    const shortW = ctx.measureText(m.team.short.toUpperCase()).width;
    ctx.font = font(900, 36);
    const scoreW = ctx.measureText(slashScore(m)).width;
    ctx.font = font(700, 15);
    const oversW = ctx.measureText(`${bareOvers(m)} ov`).width;
    let lx = 244 - (shortW + 7 + scoreW + 7 + oversW) / 2;
    ctx.font = font(900, 16);
    ctx.fillStyle = bat;
    ctx.fillText(m.team.short.toUpperCase(), lx, 600);
    lx += shortW + 7;
    ctx.font = font(900, 36);
    ctx.fillStyle = '#111318';
    ctx.fillText(slashScore(m), lx, 600);
    lx += scoreW + 7;
    ctx.font = font(700, 15);
    ctx.fillStyle = '#5D6675';
    ctx.fillText(`${bareOvers(m)} ov`, lx, 600);
    ctx.fillStyle = bat;
    ctx.fillRect(136, 624, 216, 24);
    const stripText = m.venue ? `v ${m.opponent.toUpperCase()} · ${m.venue.toUpperCase()}` : `v ${m.opponent.toUpperCase()}`;
    ctx.fillStyle = ink;
    ctx.font = font(800, 12);
    ctx.textAlign = 'center';
    ctx.fillText(fitText(ctx, stripText, 204), 244, 640);
    ctx.textAlign = 'left';
  }
  // The batters, with a gold tick before the striker's name.
  m.batters.forEach((b, i) => {
    const rowY = 592 + i * 30;
    if (b.onStrike) {
      ctx.fillStyle = p.accent;
      ctx.font = font(900, 18);
      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';
      ctx.fillText('✓', 368, rowY);
    }
    batterRowC(ctx, b, 382, 690, rowY, ink, p.accent, 18, 19, 14, false, false);
  });
  // The TARGET / CRR block.
  ctx.fillStyle = p.accent;
  ctx.font = font(900, 12);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(line.label, 764, 588);
  ctx.fillStyle = '#FFFFFF';
  ctx.font = font(900, 32);
  ctx.fillText(line.value, 764, 624);
  ctx.textAlign = 'left';
  // The bowler, with this over as outlined boxes below.
  bowlerLineC(ctx, m, 844, 1144, 592, bowlInk, p.accent, 18, 17);
  overBoxesC(ctx, m, 844, 612, 18);
  ctx.restore();
  // The protruding badges last, over the bar (and over the band).
  proudBadgeC(ctx, 40, m.team.colour, m.team.short, logo);
  proudBadgeC(ctx, 1152, m.opponentColour, m.opponent);
}

const easeOut = (t: number) => 1 - (1 - t) ** 3;
const easeIn = (t: number) => t ** 3;

/**
 * TV score bug, mirroring the Kotlin ScorePainter: white bar, round batting badge left and
 * bowling badge right, batters, a black centre block (team v team, score, overs) with the
 * orange line under it for the chase, the rates, or the result. Coordinates are for a
 * 1280×720 frame, like drawScore.
 */
function drawTvBug(ctx: CanvasRenderingContext2D, m: ScoreModel): void {
  const p = m.palette;
  const barH = 84;
  const stripH = m.bugStrip ? 30 : 0;
  const x0 = 40;
  const w = FRAME.w - 80;
  const y0 = FRAME.h - 28 - stripH - barH;
  const r = Math.min(m.corner, 8);

  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.45)';
  ctx.shadowBlur = 22;
  ctx.shadowOffsetY = 4;
  rounded(ctx, x0, y0, w, barH, r);
  ctx.fillStyle = p.bg;
  ctx.fill();
  ctx.restore();

  ctx.save();
  rounded(ctx, x0, y0, w, barH, r);
  ctx.clip();

  const badge = (cx: number, colour: string, short: string, label: string) => {
    ctx.beginPath();
    ctx.arc(cx, y0 + barH / 2, 40, 0, Math.PI * 2);
    ctx.fillStyle = colour;
    ctx.fill();
    const ink = readableOn(colour);
    ctx.fillStyle = ink;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = font(900, 26);
    ctx.fillText(short.toUpperCase(), cx, y0 + barH / 2 - 8);
    ctx.font = font(800, 10);
    ctx.fillText(label, cx, y0 + barH / 2 + 16);
  };
  badge(x0 + 46, m.team.colour, m.team.short, 'BATTING');

  // Batters: striker marked ›, name, runs and balls with no brackets.
  const centreW = 360;
  const centreX = x0 + (w - centreW) / 2;
  const batX = x0 + 96;
  const batW = centreX - batX - 10;
  m.batters.forEach((b, i) => {
    const y = y0 + 34 + i * 30;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    if (b.onStrike) {
      ctx.fillStyle = p.accent;
      ctx.font = font(900, 22);
      ctx.fillText('›', batX, y);
    }
    const runs = String(b.runs);
    const balls = String(b.balls);
    ctx.font = font(900, 24);
    const runsW = ctx.measureText(runs).width;
    ctx.font = font(600, 18);
    const ballsW = ctx.measureText(balls).width;
    ctx.textAlign = 'right';
    ctx.fillStyle = p.muted;
    ctx.fillText(balls, batX + batW - 6, y);
    ctx.font = font(900, 24);
    ctx.fillStyle = p.text;
    ctx.fillText(runs, batX + batW - 12 - ballsW, y);
    const figW = runsW + ballsW + 10;
    ctx.textAlign = 'left';
    ctx.font = font(b.onStrike ? 800 : 500, 22);
    ctx.fillText(fitText(ctx, b.name.toUpperCase(), batW - figW - 36), batX + 22, y);
  });

  // Black centre block: team v team, the big score, the overs (no powerplay marker).
  // While a fresh event is on the model the block itself flips to the event banner.
  ctx.fillStyle = m.event ? m.event.colour : '#111318';
  ctx.fillRect(centreX, y0, centreW, barH);
  if (m.event) {
    ctx.fillStyle = readableOn(m.event.colour);
    ctx.font = font(900, 52, true);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(fitText(ctx, m.event.label, centreW - 24), centreX + centreW / 2, y0 + barH / 2 + 2);
    ctx.textBaseline = 'alphabetic';
  } else {
    ctx.fillStyle = '#B9BEC9';
    ctx.font = font(800, 15);
    ctx.textAlign = 'left';
    ctx.fillText(`${m.team.short.toUpperCase()} v ${m.opponent.toUpperCase()}`, centreX + 16, y0 + 24);
    ctx.fillStyle = '#FFFFFF';
    ctx.font = font(900, 46);
    ctx.fillText(m.score, centreX + 16, y0 + 62);
    ctx.font = font(800, 22);
    ctx.textAlign = 'right';
    ctx.fillText(m.overs.split(' / ')[0] ?? m.overs, centreX + centreW - 16, y0 + 62);
  }

  // Bowler + this over, right of the centre block.
  const bx = centreX + centreW + 18;
  const bowlerName = m.bowler ? m.bowler.name.toUpperCase() : m.opponent.toUpperCase();
  const figures = m.bowler ? m.bowler.figures.replace(/[()]/g, '') : '';
  ctx.textAlign = 'left';
  ctx.font = font(900, 19);
  const figW = figures ? ctx.measureText(figures).width + 10 : 0;
  ctx.font = font(700, 19);
  const shown = fitText(ctx, bowlerName, w - (bx - x0) - 110 - figW);
  ctx.fillStyle = p.text;
  ctx.fillText(shown, bx, y0 + 30);
  if (figures) {
    const nameW = ctx.measureText(shown).width;
    ctx.font = font(900, 19);
    ctx.fillStyle = p.accent;
    ctx.fillText(figures, bx + nameW + 10, y0 + 30);
  }
  let cx = bx;
  // Every ball of the over, shrinking to fit before the bowling badge
  // (slice(-6) silently dropped the over's first balls with extras).
  let chipSize = 30;
  while (chipSize > 16 && chipsWidthC(ctx, m, chipSize) > x0 + w - 96 - bx) chipSize -= 2;
  m.chips.forEach((c, i) => {
    const size = i === m.chips.length - 1 ? chipSize + 2 : chipSize;
    cx += chip(ctx, c, cx, y0 + 44 - (size - 30) / 2, size) + 6;
  });

  badge(x0 + w - 46, m.opponentColour, m.opponent, 'BOWLING');
  ctx.restore();

  // Orange line under the centre block only, hanging below the bar like the photo.
  if (m.bugStrip) {
    ctx.fillStyle = p.accent;
    ctx.fillRect(centreX, y0 + barH, centreW, stripH);
    ctx.fillStyle = readableOn(p.accent);
    ctx.font = font(800, 16);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(fitText(ctx, m.bugStrip, centreW - 28), centreX + 14, y0 + barH + stripH / 2 + 1);
  }
}

/**
 * The PSL bar on canvas (best-effort mirror of the RN PslBar, v3 — FAISAL's
 * HK v PZ photo): shield badges taller than the bar at both ends (the canvas
 * mirror stands the short name on them; it has no logo pictures), a ROUNDED
 * glossy bar in the batting team's colour made broadcast-bold (broadcastColour)
 * — fixture at the left, the score huge in the centre, the overs big and the
 * filled circled P at the right end — the batsmen in DARK pills under the bar
 * (PSL_PILL in ScoreBar.tsx), and the fixed-navy block with its slanted title
 * tab, TARGET (or CRR) in gold, the bowler on a pill and THIS OVER as outlined
 * boxes. While a fresh event is on the model the bar darkens and carries the
 * word.
 */
function drawPsl(ctx: CanvasRenderingContext2D, m: ScoreModel): void {
  const p = m.palette;
  const x0 = 40;
  const w = FRAME.w - 80;
  const badgeW = 104;
  const badgeUp = 16;
  const badgeDown = 20;
  const spacerW = 78;
  const mainH = 74;
  const pillH = 40;
  const pillOverlap = 6;
  const navW = 356;
  const tabH = 26;
  const row2H = 52;
  const row3H = 30;
  const navyH = tabH + row2H + row3H + 8;
  const assemblyH = Math.max(mainH + pillH - pillOverlap, navyH);
  const y0 = FRAME.h - 40 - (badgeUp + assemblyH);
  const barTop = y0 + badgeUp;
  const mainX = x0 + spacerW;
  const navX = x0 + w - spacerW - navW;
  const mainW = navX - mainX;
  // The teams' colours made broadcast-bold, exactly as the RN bar and the
  // native painter render them (broadcastColour in themes.ts).
  const teamColour = broadcastColour(m.team.colour);
  const oppColour = broadcastColour(m.opponentColour);
  const teamInk = readableOn(teamColour);

  // Main bar: the batting team's colour under a gloss gradient — darkened,
  // with the event word on it, while a fresh event is on the model.
  const grad = ctx.createLinearGradient(0, barTop, 0, barTop + mainH);
  if (m.event) {
    grad.addColorStop(0, shadeHex(teamColour, -0.18));
    grad.addColorStop(0.55, shadeHex(teamColour, -0.3));
    grad.addColorStop(1, shadeHex(teamColour, -0.36));
  } else {
    grad.addColorStop(0, shadeHex(teamColour, 0.13));
    grad.addColorStop(0.55, teamColour);
    grad.addColorStop(1, shadeHex(teamColour, -0.06));
  }
  rounded(ctx, mainX, barTop, mainW, mainH, 12);
  ctx.fillStyle = grad;
  ctx.fill();
  if (m.event) {
    ctx.fillStyle = m.event.label === 'WICKET' ? '#FF6B5B' : shadeHex(teamColour, 0.38);
    ctx.font = font(900, 48, true);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(fitText(ctx, m.event.label, mainW - 60), mainX + 30, barTop + mainH / 2 + 2);
    ctx.textBaseline = 'alphabetic';
  } else {
    // The gloss sweep across the bar's face, clipped to its rounded shape.
    ctx.save();
    rounded(ctx, mainX, barTop, mainW, mainH, 12);
    ctx.clip();
    const sheen = ctx.createLinearGradient(mainX + mainW * 0.1, barTop + mainH, mainX + mainW * 0.42, barTop);
    sheen.addColorStop(0, 'rgba(255,255,255,0)');
    sheen.addColorStop(0.5, 'rgba(255,255,255,0.10)');
    sheen.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = sheen;
    ctx.fillRect(mainX, barTop, mainW, mainH);
    ctx.restore();
    ctx.fillStyle = teamInk;
    ctx.textAlign = 'left';
    ctx.font = font(800, 22);
    const fixture = `${m.team.short} v ${m.opponent}`.toUpperCase();
    ctx.fillText(fitText(ctx, fixture, mainW * 0.3), mainX + 30, barTop + 46);
    ctx.font = font(900, 54);
    ctx.textAlign = 'center';
    ctx.fillText(m.score.replace('-', '–'), mainX + mainW / 2, barTop + 60);
    ctx.font = font(800, 28);
    ctx.textAlign = 'right';
    ctx.fillText(m.overs.split(' / ')[0] ?? m.overs, mainX + mainW - 60, barTop + 60);
    if (m.powerplay) {
      const px = mainX + mainW - 30;
      ctx.beginPath();
      ctx.arc(px, barTop + mainH / 2, 16, 0, Math.PI * 2);
      ctx.fillStyle = teamInk;
      ctx.fill();
      ctx.fillStyle = teamColour;
      ctx.font = font(900, 19);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('P', px, barTop + mainH / 2 + 1);
      ctx.textBaseline = 'alphabetic';
    }
  }

  // Batsmen: two dark pills hanging under the bar.
  const pillY = barTop + mainH - pillOverlap;
  const pillW = (mainW - 8) / 2;
  m.batters.slice(0, 2).forEach((b, i) => {
    const px = mainX + i * (pillW + 8);
    rounded(ctx, px, pillY, pillW, pillH, pillH / 2);
    ctx.fillStyle = '#0A1230';
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = 'rgba(255,255,255,0.16)';
    ctx.stroke();
    ctx.textBaseline = 'middle';
    let tx = px + 14;
    if (b.onStrike) {
      ctx.save();
      ctx.translate(tx + 2, pillY + pillH / 2);
      ctx.rotate((24 * Math.PI) / 180);
      ctx.fillStyle = '#FFC93C';
      ctx.fillRect(-2, -8, 4, 16);
      ctx.restore();
      tx += 12;
    }
    ctx.fillStyle = '#FFFFFF';
    ctx.font = font(800, 21, true);
    ctx.textAlign = 'left';
    ctx.fillText(fitText(ctx, b.name.toUpperCase(), pillW - 116), tx, pillY + pillH / 2 + 1);
    ctx.textAlign = 'right';
    ctx.font = font(700, 18);
    ctx.fillStyle = 'rgba(255,255,255,0.62)';
    ctx.fillText(String(b.balls), px + pillW - 14, pillY + pillH / 2 + 1);
    const ballsW = ctx.measureText(String(b.balls)).width;
    ctx.font = font(900, 24);
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText(String(b.runs), px + pillW - 22 - ballsW, pillY + pillH / 2 + 1);
    ctx.textBaseline = 'alphabetic';
  });

  // Navy block: slanted title tab, TARGET (or CRR), the bowler on a pill,
  // THIS OVER as outlined boxes. The navy is FIXED (PSL_NAVY / PSL_NAVY_TAB
  // in ScoreBar.tsx) — never the palette's, so a colour theme cannot repaint
  // the block in a team colour.
  rounded(ctx, navX, barTop, navW, navyH, 12);
  ctx.fillStyle = '#0B1B3F';
  ctx.fill();
  ctx.fillStyle = '#0B1B3F';
  ctx.fillRect(navX, barTop, 12, navyH);
  ctx.beginPath();
  ctx.moveTo(navX, barTop);
  ctx.lineTo(navX + navW - 64, barTop);
  ctx.lineTo(navX + navW - 88, barTop + tabH);
  ctx.lineTo(navX, barTop + tabH);
  ctx.closePath();
  ctx.fillStyle = '#1E4A94';
  ctx.fill();
  ctx.fillStyle = '#E8EEF9';
  ctx.font = font(800, 14, true);
  ctx.textAlign = 'left';
  ctx.fillText(fitText(ctx, (m.title || 'LIVE MATCH').toUpperCase(), navW - 130), navX + 14, barTop + 17);
  const chase = m.target != null && m.target > 0;
  ctx.font = font(800, 13);
  ctx.fillStyle = '#9FB0C9';
  ctx.fillText(chase ? 'TARGET' : 'CRR', navX + 14, barTop + tabH + 17);
  ctx.fillStyle = '#FFC93C';
  ctx.font = font(900, 29);
  ctx.fillText(chase ? String(m.target) : (m.crr ?? '—'), navX + 14, barTop + tabH + 48);
  const pillX = navX + 112;
  const pillR = navX + navW - 30;
  const pillCy = barTop + tabH + 26;
  rounded(ctx, pillX, pillCy - 18, pillR - pillX, 36, 18);
  ctx.fillStyle = 'rgba(3,8,24,0.55)';
  ctx.fill();
  ctx.beginPath();
  ctx.arc(pillX + 17, pillCy, 8, 0, Math.PI * 2);
  ctx.fillStyle = '#F4F4F4';
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = '#C8102E';
  ctx.stroke();
  const bowlerName = m.bowler ? m.bowler.name.toUpperCase() : m.opponent.toUpperCase();
  const figures = m.bowler ? m.bowler.figures.replace(/[()]/g, '') : '';
  ctx.fillStyle = p.text;
  ctx.font = font(800, 18);
  ctx.textAlign = 'right';
  if (figures) ctx.fillText(figures, pillR - 10, pillCy + 6);
  const figW = figures ? ctx.measureText(figures).width + 12 : 0;
  ctx.textAlign = 'left';
  ctx.fillText(fitText(ctx, bowlerName, pillR - pillX - 44 - figW), pillX + 32, pillCy + 6);
  const row3Y = barTop + tabH + row2H;
  ctx.fillStyle = '#FFFFFF';
  ctx.font = font(800, 13);
  ctx.fillText('THIS OVER', navX + 14, row3Y + 19);
  const chips = m.chips.length > 8 ? m.chips.slice(-8) : m.chips;
  const slots = Math.max(6, chips.length);
  const boxS = chips.length > 6 ? 18 : 21;
  let bx = navX + 100;
  for (let i = 0; i < slots; i++) {
    const c = chips[i];
    rounded(ctx, bx, row3Y + 4, boxS, boxS, 5);
    if (c) {
      ctx.fillStyle = c.kind === 'four' ? p.four : c.kind === 'six' ? p.six : c.kind === 'wicket' ? p.wicket : c.kind === 'extra' ? p.accent : 'rgba(255,255,255,0.15)';
      ctx.fill();
      ctx.fillStyle = c.kind === 'extra' ? readableOn(p.accent) : '#FFFFFF';
      ctx.font = font(900, Math.round(boxS * 0.52));
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(c.label, bx + boxS / 2, row3Y + 4 + boxS / 2 + 1);
      ctx.textBaseline = 'alphabetic';
    } else {
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = 'rgba(255,255,255,0.5)';
      ctx.stroke();
    }
    bx += boxS + 5;
  }

  // Badges last, over the joints: shields in each side's own colour, taller
  // than the whole assembly, the short name standing big on them.
  const badge = (x: number, colour: string, ink: string, short: string) => {
    rounded(ctx, x, y0, badgeW, assemblyH + badgeUp + badgeDown, 11);
    ctx.fillStyle = colour;
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = 'rgba(255,255,255,0.4)';
    ctx.stroke();
    ctx.fillStyle = ink;
    ctx.font = font(900, 30, true);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(short.toUpperCase(), x + badgeW / 2, barTop + mainH / 2 + 1);
    ctx.textBaseline = 'alphabetic';
  };
  badge(x0, teamColour, teamInk, m.team.short);
  badge(x0 + w - badgeW, oppColour, readableOn(oppColour), m.opponent);
}
/**
 * Full-width sweep for FOUR / SIX / WICKET / FIFTY / HUNDRED. t runs 0 → 1 over its life: the
 * accent stripe and colour band sweep in from the left, hold with a light glint passing across,
 * and sweep out to the right.
 */
export function drawCelebration(ctx: CanvasRenderingContext2D, mo: Moment, t: number): void {
  const IN = 0.16;
  const OUT = 0.84;
  const W = FRAME.w;
  const offset = t < IN ? -W * (1 - easeOut(t / IN)) : t > OUT ? W * easeIn((t - OUT) / (1 - OUT)) : 0;
  const lag = t < IN ? -W * (1 - easeOut(Math.min(1, t / (IN * 0.8)))) : offset;
  const cy = FRAME.h * 0.4;
  const h = 150;

  ctx.save();
  // Accent stripe, slightly ahead and offset.
  ctx.fillStyle = mo.accent;
  ctx.beginPath();
  ctx.moveTo(lag - 40 + 30, cy - h / 2 - 10);
  ctx.lineTo(lag + W + 30, cy - h / 2 - 10);
  ctx.lineTo(lag + W - 30, cy + h / 2 + 10);
  ctx.lineTo(lag - 40 - 30, cy + h / 2 + 10);
  ctx.closePath();
  ctx.globalAlpha = 0.95;
  ctx.fill();
  ctx.globalAlpha = 1;

  // Colour band
  ctx.shadowColor = 'rgba(0,0,0,0.45)';
  ctx.shadowBlur = 30;
  ctx.fillStyle = mo.colour;
  ctx.beginPath();
  ctx.moveTo(offset - 60 + 40, cy - h / 2);
  ctx.lineTo(offset + W + 60 + 40, cy - h / 2);
  ctx.lineTo(offset + W + 60 - 40, cy + h / 2);
  ctx.lineTo(offset - 60 - 40, cy + h / 2);
  ctx.closePath();
  ctx.fill();
  ctx.shadowBlur = 0;

  // Glint passing across while it holds.
  if (t > IN && t < OUT) {
    const g = (t - IN) / (OUT - IN);
    const gx = offset - 200 + g * (W + 400);
    const glint = ctx.createLinearGradient(gx - 120, 0, gx + 120, 0);
    glint.addColorStop(0, 'rgba(255,255,255,0)');
    glint.addColorStop(0.5, 'rgba(255,255,255,0.22)');
    glint.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = glint;
    ctx.fillRect(offset, cy - h / 2, W, h);
  }

  const ink = readableOn(mo.colour);
  ctx.fillStyle = ink;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = font(900, 104, true);
  ctx.fillText(mo.label, offset + W / 2, cy - (mo.sub ? 14 : 0));
  if (mo.sub) {
    ctx.font = font(800, 26);
    ctx.globalAlpha = 0.92;
    ctx.fillText(mo.sub, offset + W / 2, cy + 50);
    ctx.globalAlpha = 1;
  }
  ctx.restore();
}

/** A neumorphic badge, mirroring NeuDisc in ScoreBar.tsx: a disc of the bar's
 * own matte stuff raised by the dual light, the team colour seated inside. */
function neuDiscC(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, colour: string, short: string, bg: string, logo?: CanvasImageSource | null): void {
  const c = broadcastColour(colour);
  ctx.save();
  ctx.shadowColor = 'rgba(58,64,85,0.35)';
  ctx.shadowBlur = 10;
  ctx.shadowOffsetX = 5;
  ctx.shadowOffsetY = 5;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = bg;
  ctx.fill();
  ctx.restore();
  ctx.beginPath();
  ctx.arc(cx - r * 0.06, cy - r * 0.06, r - 1, 0, Math.PI * 2);
  ctx.strokeStyle = 'rgba(255,255,255,0.9)';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  const ir = r * 0.76;
  const g = ctx.createLinearGradient(0, cy - ir, 0, cy + ir);
  g.addColorStop(0, shadeHex(c, 0.18));
  g.addColorStop(0.52, c);
  g.addColorStop(1, shadeHex(c, -0.06));
  ctx.beginPath();
  ctx.arc(cx, cy, ir, 0, Math.PI * 2);
  ctx.fillStyle = g;
  ctx.fill();
  if (logo) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, ir * 0.76, 0, Math.PI * 2);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();
    ctx.clip();
    ctx.drawImage(logo, cx - ir * 0.76, cy - ir * 0.76, ir * 1.52, ir * 1.52);
    ctx.restore();
  } else {
    ctx.fillStyle = readableOn(c);
    ctx.font = font(900, ir * 0.56);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(fitText(ctx, short.toUpperCase(), ir * 1.6), cx, cy + 1);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
  }
  ctx.beginPath();
  ctx.ellipse(cx, cy - ir * 0.52, ir * 0.6, ir * 0.26, 0, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255,255,255,0.25)';
  ctx.fill();
}

/** A raised neumorphic pill outline: soft dark shade below-right, the matte
 * fill, a pale line caught along the top. */
function neuPillC(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, bg: string): void {
  rounded(ctx, x + 4, y + 4, w, h, h / 2);
  ctx.fillStyle = 'rgba(58,64,85,0.22)';
  ctx.fill();
  rounded(ctx, x, y, w, h, h / 2);
  ctx.fillStyle = bg;
  ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.95)';
  ctx.fillRect(x + h / 2, y + 1, w - h, 2);
}

/** Neumorphism, mirroring drawNeumorph in ScorePainter.kt. */
function drawNeumorph(ctx: CanvasRenderingContext2D, m: ScoreModel, logo?: CanvasImageSource | null): void {
  const p = m.palette;
  const tc = broadcastColour(m.team.colour);
  const oc = broadcastColour(m.opponentColour);
  // The matte slab, raised by the dual light.
  rounded(ctx, 53, 548, 1188, 104, 24);
  ctx.fillStyle = 'rgba(58,64,85,0.28)';
  ctx.fill();
  rounded(ctx, 39, 533, 1188, 104, 24);
  ctx.fillStyle = 'rgba(255,255,255,0.45)';
  ctx.fill();
  rounded(ctx, 46, 540, 1188, 104, 24);
  ctx.fillStyle = p.bg;
  ctx.fill();
  // The recessed score well; the flip fills it, the recess lines stay over it.
  if (m.event) {
    ctx.save();
    rounded(ctx, 204, 556, 316, 72, 16);
    ctx.clip();
    flipZoneC(ctx, 204, 556, 316, 72, m.event);
    ctx.restore();
  } else {
    rounded(ctx, 204, 556, 316, 72, 16);
    ctx.fillStyle = shadeHex(p.bg, -0.05);
    ctx.fill();
    ctx.font = font(800, 12.5);
    ctx.fillStyle = p.muted;
    ctx.fillText(fitText(ctx, m.team.name.toUpperCase(), 280), 222, 584);
    ctx.font = font(900, 44);
    ctx.fillStyle = tc;
    ctx.fillText(slashScore(m), 220, 620);
    const sw = ctx.measureText(slashScore(m)).width;
    ctx.font = font(700, 16);
    ctx.fillStyle = p.text;
    ctx.fillText(`${m.overs.split(' / ')[0]} ov`, 220 + sw + 10, 620);
  }
  ctx.fillStyle = 'rgba(58,64,85,0.16)';
  ctx.fillRect(216, 556, 292, 3);
  ctx.fillStyle = 'rgba(255,255,255,0.9)';
  ctx.fillRect(216, 625, 292, 3);
  // The facts embossed on the slab's face.
  if (m.title) {
    ctx.font = font(900, 13);
    ctx.fillStyle = p.muted;
    ctx.fillText(fitText(ctx, m.title.toUpperCase(), 380), 548, 580);
    factLineC(ctx, m, 2, 548, 612, 16.5, p.muted, p.text, 950);
  } else {
    factLineC(ctx, m, 2, 548, 606, 16.5, p.muted, p.text, 950);
  }
  // The fielding side at the right.
  const oppState = m.opponentScore != null ? `${m.opponentScore} (${m.opponentOvers ?? ''})` : 'YET TO BAT';
  ctx.textAlign = 'right';
  ctx.font = font(900, 17);
  ctx.fillStyle = p.text;
  ctx.fillText(fitText(ctx, m.opponentName.toUpperCase(), 200), 1086, 584);
  ctx.font = font(700, 13.5);
  ctx.fillStyle = p.muted;
  ctx.fillText(oppState, 1086, 608);
  ctx.textAlign = 'left';
  neuDiscC(ctx, 126, 592, 54, m.team.colour, m.team.short, p.bg, logo);
  neuDiscC(ctx, 1156, 592, 40, m.opponentColour, m.opponent, p.bg);
  // The players on raised pills underneath.
  let px = 196;
  for (const b of m.batters) {
    const name = b.name.toUpperCase();
    ctx.font = font(800, 20);
    const nw = ctx.measureText(name).width;
    const starW = b.onStrike ? ctx.measureText(' *').width : 0;
    ctx.font = font(900, 22);
    const rw = ctx.measureText(String(b.runs)).width;
    ctx.font = font(600, 15);
    const bw = ctx.measureText(`(${b.balls})`).width;
    const w = 32 + nw + starW + 8 + rw + 7 + bw;
    neuPillC(ctx, px, 656, w, 36, p.bg);
    let tx = px + 16;
    ctx.font = font(b.onStrike ? 900 : 700, 20);
    ctx.fillStyle = p.text;
    ctx.fillText(name, tx, 680);
    tx += nw;
    if (b.onStrike) {
      ctx.font = font(900, 20);
      ctx.fillStyle = tc;
      ctx.fillText(' *', tx, 680);
      tx += starW;
    }
    tx += 8;
    ctx.font = font(900, 22);
    ctx.fillStyle = tc;
    ctx.fillText(String(b.runs), tx, 680);
    tx += rw + 7;
    ctx.font = font(600, 15);
    ctx.fillStyle = p.muted;
    ctx.fillText(`(${b.balls})`, tx, 680);
    px += w + 12;
  }
  // The bowler pill at the right, this over inline.
  const bName = (m.bowler?.name ?? m.opponentName).toUpperCase();
  const bFig = m.bowler?.figures ?? '';
  ctx.font = font(800, 9);
  const lw = ctx.measureText('BOWLING').width;
  ctx.font = font(800, 20);
  const bnw = ctx.measureText(bName).width;
  ctx.font = font(900, 18);
  const bfw = bFig ? ctx.measureText(bFig).width : 0;
  const chips = m.chips.slice(-6);
  const cw = chips.length ? chips.length * 22 - 3 : 0;
  const bw2 = 30 + lw + 10 + bnw + (bFig ? 9 + bfw : 0) + (cw ? 10 + cw : 0);
  const bx = 1234 - bw2;
  neuPillC(ctx, bx, 656, bw2, 36, p.bg);
  let btx = bx + 15;
  ctx.font = font(800, 9);
  ctx.fillStyle = p.muted;
  ctx.fillText('BOWLING', btx, 680);
  btx += lw + 10;
  ctx.font = font(800, 20);
  ctx.fillStyle = p.text;
  ctx.fillText(bName, btx, 680);
  btx += bnw;
  if (bFig) {
    btx += 9;
    ctx.font = font(900, 18);
    ctx.fillStyle = oc;
    ctx.fillText(bFig, btx, 680);
    btx += bfw;
  }
  chips.forEach((c, i) => {
    ballDiscC(ctx, c, btx + 10 + 9.5 + i * 22, 674, 9.5, p);
  });
  // The chase banner on a raised accent pill.
  if (m.banner) {
    const banner = m.banner.toUpperCase();
    ctx.font = font(900, 13);
    const tw = ctx.measureText(banner).width + 26;
    if (px + 14 + tw < bx - 10) {
      rounded(ctx, px + 14, 660, tw, 28, 14);
      ctx.fillStyle = p.accent;
      ctx.fill();
      ctx.fillStyle = readableOn(p.accent);
      ctx.fillText(banner, px + 27, 679);
    }
  }
}

/** One floating glass pane of the Glassmorphism strip (canvas). */
function glassPaneC(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number): void {
  rounded(ctx, x, y, w, h, 14);
  ctx.fillStyle = 'rgba(255,255,255,0.10)';
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = 'rgba(255,255,255,0.28)';
  ctx.stroke();
  ctx.fillStyle = 'rgba(255,255,255,0.35)';
  ctx.fillRect(x + 10, y, w - 20, 1.5);
}

/** Glassmorphism, mirroring drawGlassMorph in ScorePainter.kt. */
function drawGlassMorph(ctx: CanvasRenderingContext2D, m: ScoreModel, logo?: CanvasImageSource | null): void {
  const p = m.palette;
  // The frosted strip: translucent gradient, a thick bright rim, a second
  // hairline inside it. NO reflection wash — the diagonal glare band was
  // removed at FAISAL's word (2026-12-09; it ate the team name and score).
  const g = ctx.createLinearGradient(0, 542, 0, 650);
  g.addColorStop(0, 'rgba(42,64,104,0.78)');
  g.addColorStop(0.52, 'rgba(20,32,58,0.84)');
  g.addColorStop(1, 'rgba(13,21,40,0.88)');
  rounded(ctx, 46, 542, 1188, 108, 20);
  ctx.fillStyle = g;
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = 'rgba(255,255,255,0.40)';
  ctx.stroke();
  rounded(ctx, 50, 546, 1180, 100, 17);
  ctx.lineWidth = 1;
  ctx.strokeStyle = 'rgba(255,255,255,0.15)';
  ctx.stroke();
  // The score pane; only the score line flips — logo + name stay
  // (all-designs audit), the glass rim stays.
  rounded(ctx, 62, 554, 286, 84, 14);
  ctx.fillStyle = 'rgba(255,255,255,0.13)';
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = 'rgba(255,255,255,0.32)';
  ctx.stroke();
  disc3dC(ctx, 102, 596, 27, m.team.colour, m.team.short, logo);
  ctx.font = font(900, 12.5);
  ctx.fillStyle = '#FFFFFF';
  ctx.fillText(fitText(ctx, m.team.name.toUpperCase(), 190), 142, 584);
  if (m.event) {
    ctx.save();
    rounded(ctx, 62, 554, 286, 84, 14);
    ctx.clip();
    flipZoneC(ctx, 134, 588, 206, 44, m.event);
    ctx.restore();
  } else {
    ctx.font = font(900, 40);
    ctx.fillText(slashScore(m), 140, 624);
    const sw = ctx.measureText(slashScore(m)).width;
    ctx.font = font(700, 14);
    ctx.fillStyle = '#C7D6F2';
    ctx.fillText(`${m.overs.split(' / ')[0]} ov`, 140 + sw + 9, 624);
  }
  // The batters and bowler panes.
  glassPaneC(ctx, 364, 554, 400, 84);
  battersC(ctx, m, 382, 586, 19, 20, 14, 30);
  glassPaneC(ctx, 780, 554, 236, 84);
  bowlerC(ctx, m, 796, 558, '#8FA5CC', 10.5, 18, 15.5);
  // The fielding pane.
  glassPaneC(ctx, 1032, 554, 186, 84);
  disc3dC(ctx, 1066, 596, 24, m.opponentColour, m.opponent);
  ctx.textAlign = 'right';
  ctx.font = font(900, 14.5);
  ctx.fillStyle = '#FFFFFF';
  ctx.fillText(fitText(ctx, m.opponentName.toUpperCase(), 118), 1204, 588);
  ctx.font = font(700, 12);
  ctx.fillStyle = '#9FB0C9';
  ctx.fillText(m.opponentScore != null ? `${m.opponentScore} (${m.opponentOvers ?? ''})` : 'YET TO BAT', 1204, 610);
  ctx.textAlign = 'left';
  // The facts as glass tablets underneath; the banner at the right.
  const texts = (m.facts.length ? m.facts.map((f) => f.text) : m.strip.map((s) => s.text)).slice(0, 2);
  let fx = 60;
  for (const t of texts) {
    if (!t) continue;
    ctx.font = font(800, 13);
    const w = ctx.measureText(t).width + 34;
    rounded(ctx, fx, 662, w, 26, 9);
    ctx.fillStyle = 'rgba(10,16,34,0.55)';
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(255,255,255,0.25)';
    ctx.stroke();
    factC(ctx, t, fx + 10, 679, 13, '#DCE6F5', p.accent);
    fx += w + 8;
  }
  if (m.banner) {
    const banner = m.banner.toUpperCase();
    ctx.font = font(900, 12.5);
    const tw = ctx.measureText(banner).width + 22;
    rounded(ctx, 1218 - tw, 662, tw, 26, 9);
    ctx.fillStyle = p.accent;
    ctx.fill();
    ctx.fillStyle = readableOn(p.accent);
    ctx.fillText(banner, 1218 - tw + 11, 679);
  }
}

/** A skeuomorphic badge, mirroring SkeuoDisc in ScoreBar.tsx: a brushed-steel
 * ring with the team's colour enamelled inside it. */
function skeuoDiscC(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, colour: string, short: string, logo?: CanvasImageSource | null): void {
  const c = broadcastColour(colour);
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.45)';
  ctx.shadowBlur = 10;
  ctx.shadowOffsetY = 5;
  const ring = ctx.createLinearGradient(0, cy - r, 0, cy + r);
  ring.addColorStop(0, '#E2E7EE');
  ring.addColorStop(0.45, '#98A1B1');
  ring.addColorStop(0.75, '#C9D1DD');
  ring.addColorStop(1, '#7E8798');
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = ring;
  ctx.fill();
  ctx.restore();
  const ir = r * 0.74;
  const g = ctx.createLinearGradient(0, cy - ir, 0, cy + ir);
  g.addColorStop(0, shadeHex(c, 0.16));
  g.addColorStop(0.52, c);
  g.addColorStop(1, shadeHex(c, -0.08));
  ctx.beginPath();
  ctx.arc(cx, cy, ir, 0, Math.PI * 2);
  ctx.fillStyle = g;
  ctx.fill();
  if (logo) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, ir * 0.78, 0, Math.PI * 2);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();
    ctx.clip();
    ctx.drawImage(logo, cx - ir * 0.78, cy - ir * 0.78, ir * 1.56, ir * 1.56);
    ctx.restore();
  } else {
    ctx.fillStyle = readableOn(c);
    ctx.font = font(900, ir * 0.56);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(fitText(ctx, short.toUpperCase(), ir * 1.6), cx, cy + 1);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
  }
  ctx.beginPath();
  ctx.ellipse(cx, cy - ir * 0.52, ir * 0.6, ir * 0.26, 0, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255,255,255,0.22)';
  ctx.fill();
}

/** Skeuomorphism, mirroring drawSkeuo in ScorePainter.kt. */
function drawSkeuo(ctx: CanvasRenderingContext2D, m: ScoreModel, logo?: CanvasImageSource | null): void {
  const p = m.palette;
  // The leather body and its stitched seam.
  shadowRect(ctx, 46, 536, 1188, 112, 14, '#2E1D14', 24, 10);
  gradRect(ctx, 46, 536, 1188, 112, 14, '#503626', '#3A2417', '#2E1D14');
  ctx.save();
  ctx.setLineDash([7, 5]);
  rounded(ctx, 54, 544, 1172, 96, 10);
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = 'rgba(201,174,140,0.55)';
  ctx.stroke();
  ctx.restore();
  // The brushed-steel rail: title engraved between two screws.
  gradRect(ctx, 58, 546, 1164, 26, 6, '#D7DCE4', '#9AA3B2', '#C6CDD8');
  for (const sx of [72, 1208]) {
    ctx.beginPath();
    ctx.arc(sx, 559, 3.5, 0, Math.PI * 2);
    ctx.fillStyle = '#6B7280';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(sx - 1, 558, 1.2, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255,255,255,0.7)';
    ctx.fill();
  }
  ctx.font = font(900, 12.5);
  ctx.fillStyle = '#333A47';
  ctx.fillText(fitText(ctx, (m.title ?? 'LIVE MATCH').toUpperCase(), 900), 88, 564);
  // The brass score plate; the flip fills it.
  if (m.event) {
    ctx.save();
    rounded(ctx, 176, 580, 308, 64, 8);
    ctx.clip();
    flipZoneC(ctx, 176, 580, 308, 64, m.event);
    ctx.restore();
  } else {
    shadowRect(ctx, 176, 580, 308, 64, 8, '#B98A1C', 12, 5);
    gradRect(ctx, 176, 580, 308, 64, 8, '#F0D47E', '#D9AE3C', '#B98A1C');
    ctx.font = font(900, 12);
    ctx.fillStyle = '#4A3200';
    ctx.fillText(fitText(ctx, m.team.name.toUpperCase(), 270), 192, 603);
    ctx.font = font(900, 36);
    ctx.fillStyle = '#2E1D14';
    ctx.fillText(slashScore(m), 190, 635);
    const sw = ctx.measureText(slashScore(m)).width;
    ctx.font = font(800, 14);
    ctx.fillStyle = '#4A3200';
    ctx.fillText(`${m.overs.split(' / ')[0]} ov`, 190 + sw + 9, 635);
  }
  ctx.fillStyle = 'rgba(255,255,255,0.55)';
  ctx.fillRect(182, 580, 296, 2);
  ctx.fillStyle = 'rgba(46,29,20,0.35)';
  ctx.fillRect(182, 642, 296, 2);
  // The fact on its own riveted brass plate (FAISAL, 2026-12-09 — the facts
  // were ghosts on the bare leather): dark engraved letters on polished
  // brass, like the score plate. In a chase the plate pins the equation.
  {
    shadowRect(ctx, 500, 580, 384, 64, 8, '#B98A1C', 12, 5);
    gradRect(ctx, 500, 580, 384, 64, 8, '#F0D47E', '#D9AE3C', '#B98A1C');
    ctx.fillStyle = 'rgba(255,255,255,0.55)';
    ctx.fillRect(506, 580, 372, 2);
    ctx.fillStyle = 'rgba(46,29,20,0.35)';
    ctx.fillRect(506, 642, 372, 2);
    for (const [rx, ry] of [[510, 590], [874, 590], [510, 634], [874, 634]] as const) {
      ctx.beginPath();
      ctx.arc(rx, ry, 3, 0, Math.PI * 2);
      ctx.fillStyle = '#8A6410';
      ctx.fill();
      ctx.beginPath();
      ctx.arc(rx - 0.8, ry - 0.8, 1.1, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255,255,255,0.65)';
      ctx.fill();
    }
    let label: string;
    let value: string;
    let sub: string | null = null;
    const rrrF = m.facts.find((f) => f.key === 'rrr');
    if (m.target != null && m.banner) {
      label = `TARGET ${m.target}`;
      value = m.banner.toUpperCase();
      sub = rrrF ? `RRR ${rrrF.value}` : null;
    } else if (m.facts.length) {
      const f0 = rotFactC(m)!;
      label = f0.label.toUpperCase();
      value = f0.value.toUpperCase();
    } else if (m.strip.length) {
      label = 'LIVE';
      value = (m.strip[0]?.text ?? '').toUpperCase();
    } else {
      label = 'MATCH';
      value = `${m.team.short.toUpperCase()} v ${m.opponent.toUpperCase()}`;
    }
    ctx.font = font(900, 10.5);
    ctx.fillStyle = '#4A3200';
    ctx.fillText(fitText(ctx, label, 200), 518, 601);
    if (sub) {
      ctx.font = font(800, 10.5);
      ctx.fillStyle = 'rgba(46,29,20,0.65)';
      ctx.textAlign = 'right';
      ctx.fillText(fitText(ctx, sub, 120), 866, 601);
      ctx.textAlign = 'left';
    }
    let vs = 34;
    ctx.font = font(900, vs);
    while (vs > 16 && ctx.measureText(value).width > 348) {
      vs -= 1.5;
      ctx.font = font(900, vs);
    }
    ctx.fillStyle = '#2E1D14';
    ctx.fillText(fitText(ctx, value, 348), 518, 632);
  }
  // The fielding side.
  ctx.textAlign = 'right';
  ctx.font = font(900, 15.5);
  ctx.fillStyle = p.text;
  ctx.fillText(fitText(ctx, m.opponentName.toUpperCase(), 190), 1090, 606);
  ctx.font = font(700, 12.5);
  ctx.fillStyle = p.muted;
  ctx.fillText(m.opponentScore != null ? `${m.opponentScore} (${m.opponentOvers ?? ''})` : 'YET TO BAT', 1090, 628);
  ctx.textAlign = 'left';
  skeuoDiscC(ctx, 118, 610, 42, m.team.colour, m.team.short, logo);
  skeuoDiscC(ctx, 1158, 610, 34, m.opponentColour, m.opponent);
  // The players on riveted leather tabs.
  let px = 176;
  for (const b of m.batters) {
    const name = b.name.toUpperCase();
    ctx.font = font(800, 19);
    const nw = ctx.measureText(name).width;
    const starW = b.onStrike ? ctx.measureText(' *').width : 0;
    ctx.font = font(900, 21);
    const rw = ctx.measureText(String(b.runs)).width;
    ctx.font = font(600, 14);
    const bw = ctx.measureText(`(${b.balls})`).width;
    const w = 30 + nw + starW + 8 + rw + 7 + bw;
    shadowRect(ctx, px, 656, w, 38, 7, p.panel, 9, 4);
    ctx.beginPath();
    ctx.arc(px + 9, 664, 2.5, 0, Math.PI * 2);
    ctx.arc(px + w - 9, 664, 2.5, 0, Math.PI * 2);
    ctx.fillStyle = '#E8C96A';
    ctx.fill();
    let tx = px + 15;
    ctx.font = font(b.onStrike ? 900 : 700, 19);
    ctx.fillStyle = p.text;
    ctx.fillText(name, tx, 681);
    tx += nw;
    if (b.onStrike) {
      ctx.font = font(900, 19);
      ctx.fillStyle = p.accent;
      ctx.fillText(' *', tx, 681);
      tx += starW;
    }
    tx += 8;
    ctx.font = font(900, 21);
    ctx.fillStyle = p.accent;
    ctx.fillText(String(b.runs), tx, 681);
    tx += rw + 7;
    ctx.font = font(600, 14);
    ctx.fillStyle = p.muted;
    ctx.fillText(`(${b.balls})`, tx, 681);
    px += w + 12;
  }
  // The bowler tab at the right, this over inline.
  const bName = (m.bowler?.name ?? m.opponentName).toUpperCase();
  const bFig = m.bowler?.figures ?? '';
  ctx.font = font(800, 9);
  const lw = ctx.measureText('BOWLING').width;
  ctx.font = font(800, 19);
  const bnw = ctx.measureText(bName).width;
  ctx.font = font(900, 17.5);
  const bfw = bFig ? ctx.measureText(bFig).width : 0;
  const chips = m.chips.slice(-6);
  const cw = chips.length ? chips.length * 21 - 2 : 0;
  const bw2 = 30 + lw + 10 + bnw + (bFig ? 9 + bfw : 0) + (cw ? 10 + cw : 0);
  const bx = 1234 - bw2;
  shadowRect(ctx, bx, 656, bw2, 38, 7, p.panel, 9, 4);
  ctx.beginPath();
  ctx.arc(bx + 9, 664, 2.5, 0, Math.PI * 2);
  ctx.arc(bx + bw2 - 9, 664, 2.5, 0, Math.PI * 2);
  ctx.fillStyle = '#E8C96A';
  ctx.fill();
  let btx = bx + 15;
  ctx.font = font(800, 9);
  ctx.fillStyle = p.muted;
  ctx.fillText('BOWLING', btx, 681);
  btx += lw + 10;
  ctx.font = font(800, 19);
  ctx.fillStyle = p.text;
  ctx.fillText(bName, btx, 681);
  btx += bnw;
  if (bFig) {
    btx += 9;
    ctx.font = font(900, 17.5);
    ctx.fillStyle = p.accent;
    ctx.fillText(bFig, btx, 681);
    btx += bfw;
  }
  chips.forEach((c, i) => {
    ballDiscC(ctx, c, btx + 10 + 9 + i * 21, 675, 9, p);
  });
  // The chase banner on a brass pill in the tabs row.
  if (m.banner) {
    const banner = m.banner.toUpperCase();
    ctx.font = font(900, 12.5);
    const tw = ctx.measureText(banner).width + 24;
    if (px + 14 + tw < bx - 10) {
      shadowRect(ctx, px + 14, 661, tw, 28, 7, p.accent, 8, 3);
      ctx.fillStyle = readableOn(p.accent);
      ctx.fillText(banner, px + 26, 679);
    }
  }
}

/** A brutalist badge (canvas): the team colour in a thick black square frame. */
function brutalBadgeC(ctx: CanvasRenderingContext2D, x: number, y: number, size: number, colour: string, short: string, logo?: CanvasImageSource | null): void {
  const c = broadcastColour(colour);
  ctx.fillStyle = 'rgba(10,10,10,0.55)';
  ctx.fillRect(x + 6, y + 6, size, size);
  ctx.fillStyle = c;
  ctx.fillRect(x, y, size, size);
  if (logo) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, size, size);
    ctx.clip();
    ctx.drawImage(logo, x + size * 0.1, y + size * 0.1, size * 0.8, size * 0.8);
    ctx.restore();
  } else {
    ctx.fillStyle = readableOn(c);
    ctx.font = font(900, size * 0.32);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(fitText(ctx, short.toUpperCase(), size * 0.9), x + size / 2, y + size / 2 + 1);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
  }
  ctx.lineWidth = 7;
  ctx.strokeStyle = '#0A0A0A';
  ctx.strokeRect(x, y, size, size);
}

/** One brutalist block (canvas): hard offset shadow, flat fill, thick frame. */
function brutalBlockC(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, fillStyle: string): void {
  ctx.fillStyle = 'rgba(10,10,10,0.55)';
  ctx.fillRect(x + 7, y + 7, w, h);
  ctx.fillStyle = fillStyle;
  ctx.fillRect(x, y, w, h);
  ctx.lineWidth = 7;
  ctx.strokeStyle = '#0A0A0A';
  ctx.strokeRect(x, y, w, h);
}

/** Brutalism, mirroring drawBrutal in ScorePainter.kt. */
function drawBrutal(ctx: CanvasRenderingContext2D, m: ScoreModel, logo?: CanvasImageSource | null): void {
  const p = m.palette;
  const tc = broadcastColour(m.team.colour);
  const oc = broadcastColour(m.opponentColour);
  const inkTc = readableOn(tc);
  // The banner block takes its width off the facts block in the top row.
  // In a chase the yellow block carries the equation itself, so the red
  // banner block stands down.
  let bannerW = 0;
  if (m.banner && m.target == null) {
    ctx.font = font(900, 15);
    bannerW = ctx.measureText(m.banner.toUpperCase()).width + 28;
  }
  const factsW = 1234 - 468 - (bannerW ? bannerW + 11 : 0) - 11 - 178 - 11 - 94;
  const oppX = 468 + factsW + 11;
  // Top row of blocks (y 536, h 90).
  brutalBadgeC(ctx, 46, 536, 90, m.team.colour, m.team.short, logo);
  if (m.event) {
    brutalBlockC(ctx, 151, 536, 306, 90, m.event.colour);
    ctx.font = font(900, 42, true);
    ctx.textAlign = 'center';
    const flipWord = fitText(ctx, m.event.label, 282);
    ctx.fillStyle = 'rgba(10,10,10,0.85)';
    ctx.fillText(flipWord, 304 + 3, 536 + 60 + 3);
    ctx.fillStyle = readableOn(m.event.colour);
    ctx.fillText(flipWord, 304, 536 + 60);
    ctx.textAlign = 'left';
  } else {
    brutalBlockC(ctx, 151, 536, 306, 90, tc);
    ctx.font = font(900, 12.5);
    ctx.fillStyle = inkTc;
    ctx.fillText(fitText(ctx, m.team.name.toUpperCase(), 270), 167, 568);
    ctx.font = font(900, 45);
    ctx.fillStyle = 'rgba(10,10,10,0.85)';
    ctx.fillText(slashScore(m), 170, 615);
    ctx.fillStyle = inkTc;
    ctx.fillText(slashScore(m), 167, 612);
    const sw = ctx.measureText(slashScore(m)).width;
    ctx.font = font(900, 15);
    ctx.fillText(`${m.overs.split(' / ')[0]} OV`, 167 + sw + 10, 612);
  }
  brutalBlockC(ctx, 468, 536, factsW, 90, p.accent);
  // The yellow block is FILLED (FAISAL, 2026-12-09): the fact rendered BIG —
  // label small on the top line, the title riding at its right, the value
  // in oversized extruded type shrunk only until it fits. In a chase the
  // block pins the equation instead.
  {
    const maxV = factsW - 32;
    let label: string;
    let value: string;
    let sub: string | null = null;
    const rrrF = m.facts.find((f) => f.key === 'rrr');
    if (m.target != null && m.banner) {
      label = `TARGET ${m.target}`;
      value = m.banner.toUpperCase();
      sub = rrrF ? `RRR ${rrrF.value}` : null;
    } else if (m.facts.length) {
      const f0 = rotFactC(m)!;
      label = f0.label.toUpperCase();
      value = f0.value.toUpperCase();
      sub = m.title ? m.title.toUpperCase() : null;
    } else if (m.strip.length) {
      label = m.title ? m.title.toUpperCase() : 'LIVE';
      value = (m.strip[0]?.text ?? '').toUpperCase();
    } else {
      label = m.title ? m.title.toUpperCase() : 'MATCH';
      value = `${m.team.short.toUpperCase()} v ${m.opponent.toUpperCase()}`;
    }
    ctx.font = font(900, 11);
    ctx.fillStyle = '#0A0A0A';
    ctx.fillText(fitText(ctx, label, maxV * 0.55), 484, 561);
    if (sub) {
      ctx.font = font(800, 10.5);
      ctx.fillStyle = 'rgba(10,10,10,0.62)';
      ctx.textAlign = 'right';
      ctx.fillText(fitText(ctx, sub, maxV * 0.45), 468 + factsW - 16, 561);
      ctx.textAlign = 'left';
    }
    let vs = 46;
    ctx.font = font(900, vs);
    while (vs > 18 && ctx.measureText(value).width > maxV) {
      vs -= 2;
      ctx.font = font(900, vs);
    }
    const shownV = fitText(ctx, value, maxV);
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.fillText(shownV, 487, 617);
    ctx.fillStyle = '#0A0A0A';
    ctx.fillText(shownV, 484, 614);
  }
  if (m.banner && m.target == null) {
    brutalBlockC(ctx, oppX, 536, bannerW, 90, '#D7263D');
    ctx.font = font(900, 15);
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText(fitText(ctx, m.banner.toUpperCase(), bannerW - 24), oppX + 14, 536 + 56);
  }
  const oppBlockX = oppX + (bannerW ? bannerW + 11 : 0);
  brutalBlockC(ctx, oppBlockX, 536, 178, 90, oc);
  ctx.font = font(900, 16);
  ctx.fillStyle = readableOn(oc);
  ctx.fillText(fitText(ctx, m.opponentName.toUpperCase(), 150), oppBlockX + 14, 580);
  ctx.font = font(700, 12.5);
  ctx.fillText(m.opponentScore != null ? `${m.opponentScore} (${m.opponentOvers ?? ''})` : 'YET TO BAT', oppBlockX + 14, 604);
  brutalBadgeC(ctx, 1140, 536, 90, m.opponentColour, m.opponent);
  // The bottom row (y 635, h 80): ONE white block per batsman (FAISAL,
  // 2026-12-09 — separate khaanas, bigger names), the black bowler block.
  m.batters.forEach((b, i) => {
    const bx = i === 0 ? 46 : 390;
    const bw2 = i === 0 ? 333 : 332;
    brutalBlockC(ctx, bx, 635, bw2, 80, '#FFFFFF');
    const y = 686;
    ctx.font = font(600, 15.5);
    const bw = ctx.measureText(`(${b.balls})`).width;
    const ns = b.name.length > 18 ? 17 : b.name.length > 13 ? 19 : 21;
    ctx.font = font(900, ns);
    const nm = fitText(ctx, b.name.toUpperCase(), bw2 - 130);
    ctx.fillStyle = '#0A0A0A';
    ctx.fillText(nm, bx + 16, y);
    const nw = ctx.measureText(nm).width;
    if (b.onStrike) {
      ctx.fillStyle = '#D7263D';
      ctx.fillText(' *', bx + 16 + nw, y);
    }
    ctx.font = font(900, ns + 2);
    ctx.fillStyle = '#0A0A0A';
    ctx.textAlign = 'right';
    ctx.fillText(String(b.runs), bx + bw2 - 16 - bw - 8, y);
    ctx.font = font(600, 15.5);
    ctx.fillStyle = '#5A5A5A';
    ctx.fillText(`(${b.balls})`, bx + bw2 - 16, y);
    ctx.textAlign = 'left';
  });
  brutalBlockC(ctx, 733, 635, 501, 80, '#0A0A0A');
  ctx.font = font(900, 9);
  ctx.fillStyle = p.accent;
  ctx.fillText('BOWLING', 749, 658);
  ctx.font = font(900, 22);
  ctx.fillStyle = '#FFFFFF';
  ctx.fillText(fitText(ctx, (m.bowler?.name ?? m.opponentName).toUpperCase(), 300), 749, 684);
  if (m.bowler) {
    ctx.font = font(900, 18);
    ctx.fillStyle = p.accent;
    ctx.textAlign = 'right';
    ctx.fillText(m.bowler.figures, 1218, 684);
    ctx.textAlign = 'left';
  }
  m.chips.slice(-6).forEach((c, i) => {
    ballDiscC(ctx, c, 757.5 + i * 20, 701, 8.5, p);
  });
}

/** A minimalist badge (canvas): a hairline ring in the team's colour, the
 * logo or initials floating inside it. */
function slimDiscC(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, colour: string, short: string, logo?: CanvasImageSource | null): void {
  const c = broadcastColour(colour);
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255,255,255,0.65)';
  ctx.fill();
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = c;
  ctx.stroke();
  if (logo) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.8, 0, Math.PI * 2);
    ctx.clip();
    ctx.drawImage(logo, cx - r * 0.8, cy - r * 0.8, r * 1.6, r * 1.6);
    ctx.restore();
  } else {
    ctx.fillStyle = c;
    ctx.font = font(900, r * 0.62);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(fitText(ctx, short.toUpperCase(), r * 1.7), cx, cy + 1);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
  }
}

/** Minimalism, mirroring drawSlim in ScorePainter.kt. */
function drawSlim(ctx: CanvasRenderingContext2D, m: ScoreModel, logo?: CanvasImageSource | null): void {
  const p = m.palette;
  const tc = broadcastColour(m.team.colour);
  // The slim strip.
  shadowRect(ctx, 46, 590, 1188, 58, 29, p.bg, 14, 5);
  rounded(ctx, 46, 590, 1188, 58, 29);
  ctx.fillStyle = p.bg;
  ctx.fill();
  slimDiscC(ctx, 84, 619, 20, m.team.colour, m.team.short, logo);
  // The score segment; the flip fills it.
  if (m.event) {
    ctx.save();
    rounded(ctx, 108, 595, 330, 48, 22);
    ctx.clip();
    flipZoneC(ctx, 108, 595, 330, 48, m.event);
    ctx.restore();
  } else {
    ctx.font = font(700, 10);
    ctx.fillStyle = p.muted;
    ctx.fillText(fitText(ctx, m.team.name.toUpperCase(), 300), 118, 614);
    ctx.font = font(800, 32);
    ctx.fillStyle = p.text;
    ctx.fillText(slashScore(m), 116, 643);
    const sw = ctx.measureText(slashScore(m)).width;
    ctx.font = font(600, 13);
    ctx.fillStyle = p.muted;
    ctx.fillText(`${m.overs.split(' / ')[0]} ov`, 116 + sw + 8, 643);
    ctx.fillStyle = tc;
    ctx.fillRect(118, 645, 150, 2.5);
  }
  // Hairline dividers.
  ctx.fillStyle = 'rgba(22,24,29,0.12)';
  ctx.fillRect(470, 602, 1, 34);
  ctx.fillRect(900, 602, 1, 34);
  // The batters on one floating line.
  let tx = 492;
  m.batters.forEach((b, i) => {
    if (i > 0) {
      ctx.font = font(500, 16.5);
      ctx.fillStyle = p.muted;
      ctx.fillText('  ·  ', tx, 627);
      tx += ctx.measureText('  ·  ').width;
    }
    ctx.font = font(b.onStrike ? 800 : 500, 16.5);
    ctx.fillStyle = p.text;
    // Each batter's name is budgeted so the line ends before the
    // bowler divider at 900 (long names ran straight through it).
    const slimName = fitText(ctx, b.name.toUpperCase(), 148);
    ctx.fillText(slimName, tx, 627);
    tx += ctx.measureText(slimName).width;
    if (b.onStrike) {
      ctx.fillText(' *', tx, 627);
      tx += ctx.measureText(' *').width;
    }
    ctx.font = font(800, 16.5);
    ctx.fillText(` ${b.runs}`, tx, 627);
    tx += ctx.measureText(` ${b.runs}`).width;
    ctx.font = font(500, 14.5);
    ctx.fillStyle = p.muted;
    ctx.fillText(` (${b.balls})`, tx, 627);
    tx += ctx.measureText(` (${b.balls})`).width;
  });
  // The bowler line.
  let bx = 922;
  ctx.font = font(600, 16.5);
  ctx.fillStyle = p.text;
  ctx.fillText(fitText(ctx, (m.bowler?.name ?? m.opponentName).toUpperCase(), 170), bx, 627);
  bx += ctx.measureText(fitText(ctx, (m.bowler?.name ?? m.opponentName).toUpperCase(), 170)).width;
  if (m.bowler) {
    ctx.font = font(800, 16.5);
    ctx.fillText(`  ${m.bowler.figures}`, bx, 627);
    bx += ctx.measureText(`  ${m.bowler.figures}`).width;
  }
  const slimChips = m.chips.slice(-6);
  const slimStep = slimChips.length > 1 ? Math.min(19, Math.max(13, (1172 - bx - 20) / (slimChips.length - 1))) : 19;
  slimChips.forEach((c, i) => {
    ballDiscC(ctx, c, bx + 20 + i * slimStep, 619, Math.min(8, slimStep / 2 - 1), p);
  });
  // The fielding side: name and a miniature ring — the name only when
  // the balls leave it room; the ring always stays.
  if (bx + 20 + slimChips.length * slimStep < 1046) {
    ctx.font = font(700, 13.5);
    ctx.fillStyle = p.text;
    ctx.textAlign = 'right';
    ctx.fillText(fitText(ctx, m.opponentName.toUpperCase(), 130), 1180, 626);
    ctx.textAlign = 'left';
  }
  slimDiscC(ctx, 1208, 619, 14, m.opponentColour, m.opponent);
  // The facts whisper underneath — on their own slim off-white pill (audit
  // fix, 2026-12-09: the dark whisper text floated on the bare picture and
  // vanished on real footage, the same flaw as the skeuo leather facts).
  // The banner at the right in dark gold, on the same pill.
  rounded(ctx, 46, 654, 1188, 28, 14);
  ctx.fillStyle = p.bg;
  ctx.fill();
  factLineC(ctx, m, 2, 64, 674, 12, '#5F646E', p.text, 980);
  if (m.banner) {
    ctx.font = font(900, 12);
    ctx.fillStyle = '#8A6410';
    ctx.textAlign = 'right';
    ctx.fillText(m.banner.toUpperCase(), 1216, 674);
    ctx.textAlign = 'left';
  }
}

/** Maximalism, mirroring drawMaximal in ScorePainter.kt. */
function drawMaximal(ctx: CanvasRenderingContext2D, m: ScoreModel, logo?: CanvasImageSource | null): void {
  const p = m.palette;
  const tc = broadcastColour(m.team.colour);
  const oc = broadcastColour(m.opponentColour);
  const inkTc = readableOn(tc);
  const inkOc = readableOn(oc);
  // The hazard crown.
  for (let x = 46, i = 0; x < 1234; x += 16, i++) {
    ctx.fillStyle = i % 2 === 0 ? tc : shadeHex(tc, -0.3);
    ctx.fillRect(x, 520, 16, 10);
  }
  // The glowing bar.
  ctx.save();
  ctx.shadowColor = p.accent;
  ctx.shadowBlur = 26;
  rounded(ctx, 46, 530, 1188, 96, 18);
  ctx.fillStyle = p.panel;
  ctx.fill();
  ctx.restore();
  disc3dC(ctx, 100, 578, 40, m.team.colour, m.team.short, logo);
  ctx.beginPath();
  ctx.arc(100, 578, 41.5, 0, Math.PI * 2);
  ctx.lineWidth = 3;
  ctx.strokeStyle = p.accent;
  ctx.stroke();
  // The score panel.
  rounded(ctx, 156, 544, 300, 68, 12);
  ctx.fillStyle = tc;
  ctx.fill();
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = p.accent;
  ctx.stroke();
  if (m.event) {
    ctx.save();
    rounded(ctx, 156, 544, 300, 68, 12);
    ctx.clip();
    flipZoneC(ctx, 156, 544, 300, 68, m.event);
    ctx.restore();
  } else {
    ctx.font = font(800, 12.5);
    ctx.fillStyle = inkTc;
    ctx.globalAlpha = 0.85;
    ctx.fillText(fitText(ctx, m.team.name.toUpperCase(), 264), 172, 572);
    ctx.globalAlpha = 1;
    ctx.font = font(900, 40);
    ctx.fillText(slashScore(m), 170, 604);
    const sw = ctx.measureText(slashScore(m)).width;
    ctx.font = font(700, 14);
    ctx.globalAlpha = 0.85;
    ctx.fillText(`${m.overs.split(' / ')[0]} OV`, 170 + sw + 9, 604);
    ctx.globalAlpha = 1;
  }
  battersC(ctx, m, 480, 570, 16.5, 18.5, 13, 27);
  // The glowing divider and the bowler zone.
  ctx.fillStyle = p.accent;
  ctx.globalAlpha = 0.55;
  ctx.fillRect(836, 552, 2, 52);
  ctx.globalAlpha = 1;
  bowlerC(ctx, m, 856, 552, p.muted, 10, 16.5, 15.5);
  m.chips.slice(-6).forEach((c, i) => {
    ballDiscC(ctx, c, 865 + i * 21, 606, 9, p);
  });
  // The opponent panel and disc.
  rounded(ctx, 990, 544, 190, 68, 12);
  ctx.fillStyle = oc;
  ctx.fill();
  ctx.font = font(800, 13);
  ctx.fillStyle = inkOc;
  ctx.fillText(fitText(ctx, m.opponentName.toUpperCase(), 162), 1004, 576);
  ctx.font = font(700, 12.5);
  ctx.globalAlpha = 0.88;
  ctx.fillText(m.opponentScore ? `${m.opponentScore} (${m.opponentOvers ?? ''})` : 'YET TO BAT', 1004, 600);
  ctx.globalAlpha = 1;
  disc3dC(ctx, 1206, 578, 27, m.opponentColour, m.opponent);
  // The facts band.
  rounded(ctx, 46, 634, 1188, 34, 10);
  ctx.fillStyle = '#1B0B30';
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = p.accent;
  ctx.stroke();
  if (m.title) {
    ctx.font = font(900, 12);
    ctx.fillStyle = p.accent;
    ctx.fillText(fitText(ctx, m.title.toUpperCase(), 170), 62, 657);
  }
  factLineC(ctx, m, 3, m.title ? 246 : 62, 657, 14.5, p.muted, p.text, 1050);
  if (m.banner) {
    ctx.font = font(900, 12);
    const bw = ctx.measureText(m.banner.toUpperCase()).width + 20;
    rounded(ctx, 1222 - bw, 641, bw, 20, 6);
    ctx.fillStyle = p.accent;
    ctx.fill();
    ctx.fillStyle = readableOn(p.accent);
    ctx.fillText(m.banner.toUpperCase(), 1222 - bw + 10, 655);
  }
}

/** A bento badge tile (canvas): the team colour as a rounded tile, the logo
 * in a white circle or the initials in the middle. */
function bentoBadgeC(ctx: CanvasRenderingContext2D, x: number, y: number, size: number, colour: string, short: string, logo?: CanvasImageSource | null): void {
  const c = broadcastColour(colour);
  shadowRect(ctx, x, y, size, size, 13, c, 7, 3);
  if (logo) {
    const cx = x + size / 2;
    const cy = y + size / 2;
    const r = size * 0.345;
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();
    ctx.clip();
    ctx.drawImage(logo, cx - r, cy - r, r * 2, r * 2);
    ctx.restore();
  } else {
    ctx.fillStyle = readableOn(c);
    ctx.font = font(900, size * 0.3);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(fitText(ctx, short.toUpperCase(), size * 0.88), x + size / 2, y + size / 2 + 1);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
  }
}

/** A Flat-3D slab (canvas): three offset layers stepping down-right in
 * deepening shades, the face on top — an unmistakable extrusion. */
function flatStackC(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, bg: string, r = 14): void {
  for (const [off, sh] of [[9, -0.34], [6, -0.22], [3, -0.11]] as const) {
    rounded(ctx, x + off, y + off, w, h, r);
    ctx.fillStyle = shadeHex(bg, sh);
    ctx.fill();
  }
  rounded(ctx, x, y, w, h, r);
  ctx.fillStyle = bg;
  ctx.fill();
}

/** Flat Design 3D, mirroring drawFlat3d in ScorePainter.kt. */
function drawFlat3d(ctx: CanvasRenderingContext2D, m: ScoreModel, logo?: CanvasImageSource | null): void {
  const p = m.palette;
  const tc = broadcastColour(m.team.colour);
  const oc = broadcastColour(m.opponentColour);
  // Top row slabs: badge | score | fact | fielding | badge.
  flatStackC(ctx, 46, 540, 88, 90, '#FFFFFF');
  disc3dC(ctx, 90, 585, 32, m.team.colour, m.team.short, logo);
  if (m.event) {
    ctx.save();
    rounded(ctx, 154, 540, 380, 90, 14);
    ctx.clip();
    flipZoneC(ctx, 154, 540, 380, 90, m.event);
    ctx.restore();
  } else {
    flatStackC(ctx, 154, 540, 380, 90, tc);
    const ink = readableOn(tc);
    ctx.font = font(900, 12);
    ctx.fillStyle = ink;
    ctx.fillText(fitText(ctx, m.team.name.toUpperCase(), 340), 170, 570);
    ctx.font = font(900, 45);
    const st = slashScore(m);
    ctx.fillStyle = 'rgba(0,0,0,0.32)';
    ctx.fillText(st, 170, 615.5);
    ctx.fillStyle = ink;
    ctx.fillText(st, 170, 613);
    const sw = ctx.measureText(st).width;
    ctx.font = font(800, 14);
    ctx.fillText(`${m.overs.split(' / ')[0]} OV`, 170 + sw + 8, 613);
  }
  // The gold fact slab.
  flatStackC(ctx, 554, 540, 320, 90, '#FFD166');
  {
    let label: string;
    let value: string;
    let sub: string | null = null;
    const rrrF = m.facts.find((f) => f.key === 'rrr');
    if (m.target != null && m.banner) {
      label = `TARGET ${m.target}`;
      value = m.banner.toUpperCase();
      sub = rrrF ? `RRR ${rrrF.value}` : null;
    } else {
      const rf = rotFactC(m);
      if (rf) {
        label = rf.label.toUpperCase();
        value = rf.value.toUpperCase();
      } else if (m.strip.length) {
        label = 'LIVE';
        value = (m.strip[0]?.text ?? '').toUpperCase();
      } else {
        label = 'MATCH';
        value = `${m.team.short.toUpperCase()} v ${m.opponent.toUpperCase()}`;
      }
    }
    ctx.font = font(900, 11);
    ctx.fillStyle = 'rgba(36,26,0,0.75)';
    ctx.fillText(fitText(ctx, label, 170), 570, 570);
    if (sub) {
      ctx.font = font(800, 11);
      ctx.fillStyle = 'rgba(36,26,0,0.65)';
      ctx.fillText(fitText(ctx, sub, 110), 570 + ctx.measureText(fitText(ctx, label, 170)).width + 10, 570);
    }
    let vs = 38;
    ctx.font = font(900, vs);
    while (vs > 18 && ctx.measureText(value).width > 288) {
      vs -= 1.5;
      ctx.font = font(900, vs);
    }
    ctx.fillStyle = 'rgba(255,255,255,0.65)';
    ctx.fillText(fitText(ctx, value, 288), 572.5, 615.5);
    ctx.fillStyle = '#241A00';
    ctx.fillText(fitText(ctx, value, 288), 570, 613);
  }
  flatStackC(ctx, 894, 540, 176, 90, p.panel);
  ctx.font = font(900, 15);
  ctx.fillStyle = '#FFFFFF';
  ctx.fillText(fitText(ctx, m.opponentName.toUpperCase(), 148), 908, 580);
  ctx.font = font(700, 12);
  ctx.fillStyle = p.muted;
  ctx.fillText(m.opponentScore != null ? `${m.opponentScore} (${m.opponentOvers ?? ''})` : 'YET TO BAT', 908, 602);
  flatStackC(ctx, 1090, 540, 88, 90, '#FFFFFF');
  disc3dC(ctx, 1134, 585, 32, oc, m.opponent);
  // Bottom row slabs: batters | bowler.
  flatStackC(ctx, 46, 650, 660, 62, p.panel);
  m.batters.forEach((b, i) => {
    const y = 678 + i * 24;
    ctx.font = font(b.onStrike ? 900 : 600, 16.5);
    ctx.fillStyle = '#FFFFFF';
    const nm = b.name.toUpperCase() + (b.onStrike ? ' *' : '');
    ctx.fillText(fitText(ctx, nm, 400), 62, y);
    ctx.font = font(600, 12.5);
    ctx.fillStyle = p.muted;
    ctx.textAlign = 'right';
    ctx.fillText(`(${b.balls})`, 690, y);
    const bw = ctx.measureText(`(${b.balls})`).width;
    ctx.font = font(900, 17.5);
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText(String(b.runs), 690 - bw - 8, y);
    ctx.textAlign = 'left';
  });
  flatStackC(ctx, 726, 650, 452, 62, p.panel);
  ctx.font = font(900, 9);
  ctx.fillStyle = p.accent;
  ctx.fillText('BOWLING', 742, 670);
  ctx.font = font(800, 16.5);
  ctx.fillStyle = '#FFFFFF';
  const bn = (m.bowler?.name ?? m.opponentName).toUpperCase();
  ctx.fillText(fitText(ctx, bn, 280), 742, 694);
  if (m.bowler) {
    const bw2 = ctx.measureText(fitText(ctx, bn, 280)).width;
    ctx.font = font(900, 15.5);
    ctx.fillStyle = p.accent;
    ctx.fillText(m.bowler.figures, 742 + bw2 + 10, 694);
  }
  m.chips.slice(-6).forEach((c, i) => {
    ballDiscC(ctx, c, 1020 + i * 20, 686, 8.5, p);
  });
}

/** An isometric box (canvas): front face, lit top face, shaded right
 * face — exact polygons. */
function isoBoxC(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, bg: string): void {
  ctx.beginPath();
  ctx.moveTo(x + w, y);
  ctx.lineTo(x + w + 9, y - 9);
  ctx.lineTo(x + w + 9, y + h - 9);
  ctx.lineTo(x + w, y + h);
  ctx.closePath();
  ctx.fillStyle = shadeHex(bg, -0.22);
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x + 9, y - 9);
  ctx.lineTo(x + w + 9, y - 9);
  ctx.lineTo(x + w, y);
  ctx.closePath();
  ctx.fillStyle = shadeHex(bg, 0.20);
  ctx.fill();
  ctx.fillStyle = bg;
  ctx.fillRect(x, y, w, h);
}

/** Isometric Design, mirroring drawIsometric in ScorePainter.kt. */
function drawIsometric(ctx: CanvasRenderingContext2D, m: ScoreModel, logo?: CanvasImageSource | null): void {
  const p = m.palette;
  const tc = broadcastColour(m.team.colour);
  const oc = broadcastColour(m.opponentColour);
  // Top row boxes: badge | score | fact | fielding | badge.
  isoBoxC(ctx, 46, 544, 88, 88, '#FFFFFF');
  disc3dC(ctx, 90, 588, 32, m.team.colour, m.team.short, logo);
  if (m.event) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(154, 544, 380, 88);
    ctx.clip();
    flipZoneC(ctx, 154, 544, 380, 88, m.event);
    ctx.restore();
    // The iso faces stay around the flip.
    ctx.beginPath();
    ctx.moveTo(534, 544);
    ctx.lineTo(543, 535);
    ctx.lineTo(543, 623);
    ctx.lineTo(534, 632);
    ctx.closePath();
    ctx.fillStyle = shadeHex(tc, -0.22);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(154, 544);
    ctx.lineTo(163, 535);
    ctx.lineTo(543, 535);
    ctx.lineTo(534, 544);
    ctx.closePath();
    ctx.fillStyle = shadeHex(tc, 0.20);
    ctx.fill();
  } else {
    isoBoxC(ctx, 154, 544, 380, 88, tc);
    const ink = readableOn(tc);
    ctx.font = font(900, 12);
    ctx.fillStyle = ink;
    ctx.fillText(fitText(ctx, m.team.name.toUpperCase(), 340), 170, 574);
    ctx.font = font(900, 45);
    const st = slashScore(m);
    ctx.fillStyle = 'rgba(0,0,0,0.32)';
    ctx.fillText(st, 170, 619.5);
    ctx.fillStyle = ink;
    ctx.fillText(st, 170, 617);
    const sw = ctx.measureText(st).width;
    ctx.font = font(800, 14);
    ctx.fillText(`${m.overs.split(' / ')[0]} OV`, 170 + sw + 8, 617);
  }
  // The mint fact box.
  isoBoxC(ctx, 554, 544, 320, 88, '#4DE8C2');
  {
    let label: string;
    let value: string;
    let sub: string | null = null;
    const rrrF = m.facts.find((f) => f.key === 'rrr');
    if (m.target != null && m.banner) {
      label = `TARGET ${m.target}`;
      value = m.banner.toUpperCase();
      sub = rrrF ? `RRR ${rrrF.value}` : null;
    } else {
      const rf = rotFactC(m);
      if (rf) {
        label = rf.label.toUpperCase();
        value = rf.value.toUpperCase();
      } else if (m.strip.length) {
        label = 'LIVE';
        value = (m.strip[0]?.text ?? '').toUpperCase();
      } else {
        label = 'MATCH';
        value = `${m.team.short.toUpperCase()} v ${m.opponent.toUpperCase()}`;
      }
    }
    ctx.font = font(900, 11);
    ctx.fillStyle = 'rgba(6,43,35,0.78)';
    ctx.fillText(fitText(ctx, label, 170), 570, 574);
    if (sub) {
      ctx.font = font(800, 11);
      ctx.fillStyle = 'rgba(6,43,35,0.68)';
      ctx.fillText(fitText(ctx, sub, 110), 570 + ctx.measureText(fitText(ctx, label, 170)).width + 10, 574);
    }
    let vs = 38;
    ctx.font = font(900, vs);
    while (vs > 18 && ctx.measureText(value).width > 288) {
      vs -= 1.5;
      ctx.font = font(900, vs);
    }
    ctx.fillStyle = 'rgba(255,255,255,0.6)';
    ctx.fillText(fitText(ctx, value, 288), 572.5, 619.5);
    ctx.fillStyle = '#062B23';
    ctx.fillText(fitText(ctx, value, 288), 570, 617);
  }
  isoBoxC(ctx, 894, 544, 176, 88, p.panel);
  ctx.font = font(900, 15);
  ctx.fillStyle = '#FFFFFF';
  ctx.fillText(fitText(ctx, m.opponentName.toUpperCase(), 148), 908, 584);
  ctx.font = font(700, 12);
  ctx.fillStyle = p.muted;
  ctx.fillText(m.opponentScore != null ? `${m.opponentScore} (${m.opponentOvers ?? ''})` : 'YET TO BAT', 908, 606);
  isoBoxC(ctx, 1090, 544, 88, 88, '#FFFFFF');
  disc3dC(ctx, 1134, 588, 32, oc, m.opponent);
  // Bottom row boxes: batters | bowler.
  isoBoxC(ctx, 46, 650, 660, 58, p.panel);
  m.batters.forEach((b, i) => {
    const y = 676 + i * 23;
    ctx.font = font(b.onStrike ? 900 : 600, 16.5);
    ctx.fillStyle = '#FFFFFF';
    const nm = b.name.toUpperCase() + (b.onStrike ? ' *' : '');
    ctx.fillText(fitText(ctx, nm, 400), 62, y);
    ctx.font = font(600, 12.5);
    ctx.fillStyle = p.muted;
    ctx.textAlign = 'right';
    ctx.fillText(`(${b.balls})`, 690, y);
    const bw = ctx.measureText(`(${b.balls})`).width;
    ctx.font = font(900, 17.5);
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText(String(b.runs), 690 - bw - 8, y);
    ctx.textAlign = 'left';
  });
  isoBoxC(ctx, 726, 650, 452, 58, p.panel);
  ctx.font = font(900, 9);
  ctx.fillStyle = p.accent;
  ctx.fillText('BOWLING', 742, 670);
  ctx.font = font(800, 16.5);
  ctx.fillStyle = '#FFFFFF';
  const bn = (m.bowler?.name ?? m.opponentName).toUpperCase();
  ctx.fillText(fitText(ctx, bn, 280), 742, 694);
  if (m.bowler) {
    const bw2 = ctx.measureText(fitText(ctx, bn, 280)).width;
    ctx.font = font(900, 15.5);
    ctx.fillStyle = p.accent;
    ctx.fillText(m.bowler.figures, 742 + bw2 + 10, 694);
  }
  m.chips.slice(-6).forEach((c, i) => {
    ballDiscC(ctx, c, 1020 + i * 20, 686, 8.5, p);
  });
}

/** A liquid cell (canvas): translucent glass, wet top edge. */
function liquidCellC(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number): void {
  rounded(ctx, x, y, w, h, 20);
  ctx.fillStyle = 'rgba(255,255,255,0.07)';
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = 'rgba(255,255,255,0.20)';
  ctx.stroke();
  ctx.fillStyle = 'rgba(255,255,255,0.40)';
  ctx.fillRect(x + 14, y, w - 28, 1.5);
}

/** Liquid Design, mirroring drawLiquid in ScorePainter.kt. */
function drawLiquid(ctx: CanvasRenderingContext2D, m: ScoreModel, logo?: CanvasImageSource | null): void {
  const p = m.palette;
  const tc = broadcastColour(m.team.colour);
  const oc = broadcastColour(m.opponentColour);
  // The violet liquid body.
  const g = ctx.createLinearGradient(0, 532, 0, 708);
  g.addColorStop(0, p.panel);
  g.addColorStop(1, p.bg);
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.5)';
  ctx.shadowBlur = 18;
  ctx.shadowOffsetY = 9;
  rounded(ctx, 46, 532, 1188, 176, 26);
  ctx.fillStyle = g;
  ctx.fill();
  ctx.restore();
  // The blobs behind the cells.
  ctx.save();
  rounded(ctx, 46, 532, 1188, 176, 26);
  ctx.clip();
  const blob = (x: number, y: number, r: number, c: string, a: number) => {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.globalAlpha = a;
    ctx.fillStyle = c;
    ctx.fill();
    ctx.globalAlpha = 1;
  };
  blob(152, 462, 95, tc, 0.16);
  blob(1094, 798, 105, '#FF71CE', 0.10);
  blob(900, 492, 65, '#4DE8FF', 0.10);
  ctx.restore();
  // Top row cells: badge | score | fact | fielding | badge.
  liquidCellC(ctx, 58, 544, 86, 88);
  disc3dC(ctx, 101, 588, 31, m.team.colour, m.team.short, logo);
  if (m.event) {
    ctx.save();
    rounded(ctx, 157, 544, 380, 88, 20);
    ctx.clip();
    flipZoneC(ctx, 157, 544, 380, 88, m.event);
    ctx.restore();
    rounded(ctx, 157, 544, 380, 88, 20);
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(255,255,255,0.20)';
    ctx.stroke();
  } else {
    liquidCellC(ctx, 157, 544, 380, 88);
    ctx.font = font(900, 12);
    ctx.fillStyle = '#4DE8FF';
    ctx.fillText(fitText(ctx, m.team.name.toUpperCase(), 340), 173, 574);
    ctx.save();
    ctx.shadowColor = 'rgba(77,232,255,0.55)';
    ctx.shadowBlur = 12;
    ctx.font = font(900, 45);
    ctx.fillStyle = '#FFFFFF';
    const st = slashScore(m);
    ctx.fillText(st, 173, 617);
    ctx.restore();
    const sw = ctx.measureText(st).width;
    ctx.font = font(800, 14);
    ctx.fillStyle = '#BDB0E8';
    ctx.fillText(`${m.overs.split(' / ')[0]} OV`, 173 + sw + 8, 617);
  }
  // The fact cell.
  liquidCellC(ctx, 548, 544, 320, 88);
  {
    let label: string;
    let value: string;
    let sub: string | null = null;
    const rrrF = m.facts.find((f) => f.key === 'rrr');
    if (m.target != null && m.banner) {
      label = `TARGET ${m.target}`;
      value = m.banner.toUpperCase();
      sub = rrrF ? `RRR ${rrrF.value}` : null;
    } else {
      const rf = rotFactC(m);
      if (rf) {
        label = rf.label.toUpperCase();
        value = rf.value.toUpperCase();
      } else if (m.strip.length) {
        label = 'LIVE';
        value = (m.strip[0]?.text ?? '').toUpperCase();
      } else {
        label = 'MATCH';
        value = `${m.team.short.toUpperCase()} v ${m.opponent.toUpperCase()}`;
      }
    }
    ctx.font = font(900, 11);
    ctx.fillStyle = '#4DE8FF';
    ctx.fillText(fitText(ctx, label, 170), 564, 574);
    if (sub) {
      ctx.font = font(800, 11);
      ctx.fillStyle = '#FF71CE';
      ctx.fillText(fitText(ctx, sub, 110), 564 + ctx.measureText(fitText(ctx, label, 170)).width + 10, 574);
    }
    let vs = 38;
    ctx.font = font(900, vs);
    while (vs > 18 && ctx.measureText(value).width > 288) {
      vs -= 1.5;
      ctx.font = font(900, vs);
    }
    ctx.save();
    ctx.shadowColor = 'rgba(77,232,255,0.5)';
    ctx.shadowBlur = 11;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText(fitText(ctx, value, 288), 564, 617);
    ctx.restore();
  }
  liquidCellC(ctx, 879, 544, 176, 88);
  ctx.font = font(900, 15);
  ctx.fillStyle = '#FFFFFF';
  ctx.fillText(fitText(ctx, m.opponentName.toUpperCase(), 148), 893, 584);
  ctx.font = font(700, 12);
  ctx.fillStyle = p.muted;
  ctx.fillText(m.opponentScore != null ? `${m.opponentScore} (${m.opponentOvers ?? ''})` : 'YET TO BAT', 893, 606);
  liquidCellC(ctx, 1066, 544, 86, 88);
  disc3dC(ctx, 1109, 588, 31, oc, m.opponent);
  // Bottom row cells: batters | bowler.
  liquidCellC(ctx, 58, 643, 640, 56);
  m.batters.forEach((b, i) => {
    const y = 668 + i * 24;
    ctx.font = font(b.onStrike ? 900 : 600, 16.5);
    ctx.fillStyle = '#FFFFFF';
    const nm = b.name.toUpperCase() + (b.onStrike ? ' *' : '');
    ctx.fillText(fitText(ctx, nm, 400), 74, y);
    ctx.font = font(600, 12.5);
    ctx.fillStyle = p.muted;
    ctx.textAlign = 'right';
    ctx.fillText(`(${b.balls})`, 682, y);
    const bw = ctx.measureText(`(${b.balls})`).width;
    ctx.font = font(900, 17.5);
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText(String(b.runs), 682 - bw - 8, y);
    ctx.textAlign = 'left';
  });
  liquidCellC(ctx, 709, 643, 511, 56);
  ctx.font = font(900, 9);
  ctx.fillStyle = '#FF71CE';
  ctx.fillText('BOWLING', 725, 662);
  ctx.font = font(800, 16.5);
  ctx.fillStyle = '#FFFFFF';
  const bn = (m.bowler?.name ?? m.opponentName).toUpperCase();
  ctx.fillText(fitText(ctx, bn, 300), 725, 686);
  if (m.bowler) {
    const bw2 = ctx.measureText(fitText(ctx, bn, 300)).width;
    ctx.font = font(900, 15.5);
    ctx.fillStyle = '#4DE8FF';
    ctx.fillText(m.bowler.figures, 725 + bw2 + 10, 686);
  }
  m.chips.slice(-6).forEach((c, i) => {
    ballDiscC(ctx, c, 1020 + i * 20, 678, 8.5, p);
  });
}

/** An organic cell (canvas): a sculpted pebble of leaf-green with a
 * warm light along its top. */
function organicCellC(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, panel: string): void {
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.35)';
  ctx.shadowBlur = 7;
  ctx.shadowOffsetY = 4;
  rounded(ctx, x, y, w, h, 26);
  ctx.fillStyle = shadeHex(panel, 0.05);
  ctx.fill();
  ctx.restore();
  rounded(ctx, x, y, w, h, 26);
  ctx.lineWidth = 1;
  ctx.strokeStyle = 'rgba(247,242,223,0.14)';
  ctx.stroke();
  ctx.fillStyle = 'rgba(247,242,223,0.28)';
  ctx.fillRect(x + 20, y, w - 40, 2);
}

/** Organic Design, mirroring drawOrganic in ScorePainter.kt. */
function drawOrganic(ctx: CanvasRenderingContext2D, m: ScoreModel, logo?: CanvasImageSource | null): void {
  const p = m.palette;
  const bone = '#F7F2DF';
  const ochre = '#E3B341';
  const leaf = '#9CC184';
  const oc = broadcastColour(m.opponentColour);
  // The moss body.
  const g = ctx.createLinearGradient(0, 532, 0, 708);
  g.addColorStop(0, p.panel);
  g.addColorStop(1, p.bg);
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.5)';
  ctx.shadowBlur = 18;
  ctx.shadowOffsetY = 9;
  rounded(ctx, 46, 532, 1188, 176, 34);
  ctx.fillStyle = g;
  ctx.fill();
  ctx.restore();
  // Soft leaf light behind the cells.
  ctx.save();
  rounded(ctx, 46, 532, 1188, 176, 34);
  ctx.clip();
  const blob = (x: number, y: number, r: number, c: string, a: number) => {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.globalAlpha = a;
    ctx.fillStyle = c;
    ctx.fill();
    ctx.globalAlpha = 1;
  };
  blob(172, 452, 100, '#4A6B35', 0.35);
  blob(1034, 808, 110, '#E3B341', 0.08);
  blob(860, 482, 65, '#7FA85C', 0.16);
  ctx.restore();
  // Top row cells: badge | score | fact | fielding | badge.
  organicCellC(ctx, 58, 544, 86, 88, p.panel);
  ctx.beginPath();
  ctx.arc(101, 588, 35, 0, Math.PI * 2);
  ctx.lineWidth = 3;
  ctx.strokeStyle = m.team.colour;
  ctx.stroke();
  disc3dC(ctx, 101, 588, 31, m.team.colour, m.team.short, logo);
  if (m.event) {
    ctx.save();
    rounded(ctx, 157, 544, 380, 88, 26);
    ctx.clip();
    flipZoneC(ctx, 157, 544, 380, 88, m.event);
    ctx.restore();
    rounded(ctx, 157, 544, 380, 88, 26);
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(247,242,223,0.14)';
    ctx.stroke();
  } else {
    organicCellC(ctx, 157, 544, 380, 88, p.panel);
    ctx.font = font(900, 12);
    ctx.fillStyle = ochre;
    ctx.fillText(fitText(ctx, m.team.name.toUpperCase(), 340), 173, 574);
    ctx.save();
    ctx.shadowColor = 'rgba(227,179,65,0.45)';
    ctx.shadowBlur = 6;
    ctx.shadowOffsetY = 2;
    ctx.font = font(900, 45);
    ctx.fillStyle = bone;
    const st = slashScore(m);
    ctx.fillText(st, 173, 617);
    ctx.restore();
    const sw = ctx.measureText(st).width;
    ctx.font = font(800, 14);
    ctx.fillStyle = p.muted;
    ctx.fillText(`${m.overs.split(' / ')[0]} OV`, 173 + sw + 8, 617);
  }
  // The fact cell.
  organicCellC(ctx, 548, 544, 320, 88, p.panel);
  {
    let label: string;
    let value: string;
    let sub: string | null = null;
    const rrrF = m.facts.find((f) => f.key === 'rrr');
    if (m.target != null && m.banner) {
      label = `TARGET ${m.target}`;
      value = m.banner.toUpperCase();
      sub = rrrF ? `RRR ${rrrF.value}` : null;
    } else {
      const rf = rotFactC(m);
      if (rf) {
        label = rf.label.toUpperCase();
        value = rf.value.toUpperCase();
      } else if (m.strip.length) {
        label = 'LIVE';
        value = (m.strip[0]?.text ?? '').toUpperCase();
      } else {
        label = 'MATCH';
        value = `${m.team.short.toUpperCase()} v ${m.opponent.toUpperCase()}`;
      }
    }
    ctx.font = font(900, 11);
    ctx.fillStyle = ochre;
    ctx.fillText(fitText(ctx, label, 170), 564, 574);
    if (sub) {
      ctx.font = font(800, 11);
      ctx.fillStyle = leaf;
      ctx.fillText(fitText(ctx, sub, 110), 564 + ctx.measureText(fitText(ctx, label, 170)).width + 10, 574);
    }
    let vs = 38;
    ctx.font = font(900, vs);
    while (vs > 18 && ctx.measureText(value).width > 288) {
      vs -= 1.5;
      ctx.font = font(900, vs);
    }
    ctx.save();
    ctx.shadowColor = 'rgba(227,179,65,0.4)';
    ctx.shadowBlur = 6;
    ctx.shadowOffsetY = 2;
    ctx.fillStyle = bone;
    ctx.fillText(fitText(ctx, value, 288), 564, 617);
    ctx.restore();
  }
  organicCellC(ctx, 879, 544, 176, 88, p.panel);
  ctx.font = font(900, 15);
  ctx.fillStyle = bone;
  ctx.fillText(fitText(ctx, m.opponentName.toUpperCase(), 148), 893, 584);
  ctx.font = font(700, 12);
  ctx.fillStyle = p.muted;
  ctx.fillText(m.opponentScore != null ? `${m.opponentScore} (${m.opponentOvers ?? ''})` : 'YET TO BAT', 893, 606);
  organicCellC(ctx, 1066, 544, 86, 88, p.panel);
  ctx.beginPath();
  ctx.arc(1109, 588, 35, 0, Math.PI * 2);
  ctx.lineWidth = 3;
  ctx.strokeStyle = oc;
  ctx.stroke();
  disc3dC(ctx, 1109, 588, 31, oc, m.opponent);
  // Bottom row cells: batters | bowler.
  organicCellC(ctx, 58, 643, 640, 56, p.panel);
  m.batters.forEach((b, i) => {
    const y = 668 + i * 24;
    ctx.font = font(b.onStrike ? 900 : 600, 16.5);
    ctx.fillStyle = bone;
    const nm = b.name.toUpperCase() + (b.onStrike ? ' *' : '');
    ctx.fillText(fitText(ctx, nm, 400), 74, y);
    ctx.font = font(600, 12.5);
    ctx.fillStyle = p.muted;
    ctx.textAlign = 'right';
    ctx.fillText(`(${b.balls})`, 682, y);
    const bw = ctx.measureText(`(${b.balls})`).width;
    ctx.font = font(900, 17.5);
    ctx.fillStyle = bone;
    ctx.fillText(String(b.runs), 682 - bw - 8, y);
    ctx.textAlign = 'left';
  });
  organicCellC(ctx, 709, 643, 511, 56, p.panel);
  ctx.font = font(900, 9);
  ctx.fillStyle = leaf;
  ctx.fillText('BOWLING', 725, 662);
  ctx.font = font(800, 16.5);
  ctx.fillStyle = bone;
  const bn = (m.bowler?.name ?? m.opponentName).toUpperCase();
  ctx.fillText(fitText(ctx, bn, 300), 725, 686);
  if (m.bowler) {
    const bw2 = ctx.measureText(fitText(ctx, bn, 300)).width;
    ctx.font = font(900, 15.5);
    ctx.fillStyle = ochre;
    ctx.fillText(m.bowler.figures, 725 + bw2 + 10, 686);
  }
  m.chips.slice(-6).forEach((c, i) => {
    ballDiscC(ctx, c, 1020 + i * 20, 678, 8.5, p);
  });
}

/** The holographic spectrum (canvas). */
const SPECTRUM_C = ['#FF5C5C', '#FFB347', '#FFD21F', '#2EE6A8', '#4DE8FF', '#B76BFF', '#FF71CE'];

/** A spectrum light strip (canvas) across [x0, x1] at height y. */
function spectrumStripC(ctx: CanvasRenderingContext2D, x0: number, x1: number, y: number, h: number, alpha: number): void {
  const g = ctx.createLinearGradient(x0, y, x1, y);
  SPECTRUM_C.forEach((c, i) => g.addColorStop(i / (SPECTRUM_C.length - 1), c));
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.fillStyle = g;
  ctx.fillRect(x0, y, x1 - x0, h);
  ctx.restore();
}

/** A holographic cell (canvas): dark glass edged in one spectrum hue,
 * a prismatic strip along its top. */
function holoCellC(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, edge: string): void {
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.4)';
  ctx.shadowBlur = 7;
  ctx.shadowOffsetY = 4;
  rounded(ctx, x, y, w, h, 16);
  ctx.fillStyle = 'rgba(255,255,255,0.05)';
  ctx.fill();
  ctx.restore();
  rounded(ctx, x, y, w, h, 16);
  ctx.lineWidth = 1;
  ctx.strokeStyle = edge;
  ctx.stroke();
  ctx.save();
  rounded(ctx, x, y, w, h, 16);
  ctx.clip();
  spectrumStripC(ctx, x, x + w, y, 2.5, 0.85);
  ctx.restore();
}

/** Holographic Design, mirroring drawHolographic in ScorePainter.kt. */
function drawHolographic(ctx: CanvasRenderingContext2D, m: ScoreModel, logo?: CanvasImageSource | null): void {
  const p = m.palette;
  const cyan = '#7DF9FF';
  const pink = '#FF71CE';
  const violet = '#B76BFF';
  const oc = broadcastColour(m.opponentColour);
  // The indigo body with its rainbow sheen.
  const g = ctx.createLinearGradient(0, 532, 0, 708);
  g.addColorStop(0, p.panel);
  g.addColorStop(1, p.bg);
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.5)';
  ctx.shadowBlur = 18;
  ctx.shadowOffsetY = 9;
  rounded(ctx, 46, 532, 1188, 176, 20);
  ctx.fillStyle = g;
  ctx.fill();
  ctx.restore();
  ctx.save();
  rounded(ctx, 46, 532, 1188, 176, 20);
  ctx.clip();
  const dg = ctx.createLinearGradient(46, 532, 1234, 708);
  SPECTRUM_C.forEach((c, i) => dg.addColorStop(i / (SPECTRUM_C.length - 1), c));
  ctx.globalAlpha = 0.12;
  ctx.fillStyle = dg;
  ctx.fillRect(46, 532, 1188, 176);
  ctx.globalAlpha = 1;
  spectrumStripC(ctx, 46, 1234, 532, 3, 1);
  ctx.restore();
  // Top row cells: badge | score | fact | fielding | badge.
  holoCellC(ctx, 58, 544, 86, 88, 'rgba(125,249,255,0.55)');
  disc3dC(ctx, 101, 588, 31, m.team.colour, m.team.short, logo);
  if (m.event) {
    ctx.save();
    rounded(ctx, 157, 544, 380, 88, 16);
    ctx.clip();
    flipZoneC(ctx, 157, 544, 380, 88, m.event);
    ctx.restore();
    rounded(ctx, 157, 544, 380, 88, 16);
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(125,249,255,0.55)';
    ctx.stroke();
  } else {
    holoCellC(ctx, 157, 544, 380, 88, 'rgba(125,249,255,0.55)');
    ctx.font = font(900, 12);
    ctx.fillStyle = cyan;
    ctx.fillText(fitText(ctx, m.team.name.toUpperCase(), 340), 173, 574);
    ctx.save();
    ctx.shadowColor = 'rgba(255,113,206,0.6)';
    ctx.shadowBlur = 8;
    ctx.shadowOffsetY = 2;
    ctx.font = font(900, 45);
    ctx.fillStyle = '#FFFFFF';
    const st = slashScore(m);
    ctx.fillText(st, 173, 614);
    ctx.restore();
    const sw = ctx.measureText(st).width;
    ctx.font = font(800, 14);
    ctx.fillStyle = p.muted;
    ctx.fillText(`${m.overs.split(' / ')[0]} OV`, 173 + sw + 8, 614);
    spectrumStripC(ctx, 173, 521, 620, 3, 1);
  }
  // The fact cell.
  holoCellC(ctx, 548, 544, 320, 88, 'rgba(255,113,206,0.5)');
  {
    let label: string;
    let value: string;
    let sub: string | null = null;
    const rrrF = m.facts.find((f) => f.key === 'rrr');
    if (m.target != null && m.banner) {
      label = `TARGET ${m.target}`;
      value = m.banner.toUpperCase();
      sub = rrrF ? `RRR ${rrrF.value}` : null;
    } else {
      const rf = rotFactC(m);
      if (rf) {
        label = rf.label.toUpperCase();
        value = rf.value.toUpperCase();
      } else if (m.strip.length) {
        label = 'LIVE';
        value = (m.strip[0]?.text ?? '').toUpperCase();
      } else {
        label = 'MATCH';
        value = `${m.team.short.toUpperCase()} v ${m.opponent.toUpperCase()}`;
      }
    }
    ctx.font = font(900, 11);
    ctx.fillStyle = pink;
    ctx.fillText(fitText(ctx, label, 170), 564, 574);
    if (sub) {
      ctx.font = font(800, 11);
      ctx.fillStyle = cyan;
      ctx.fillText(fitText(ctx, sub, 110), 564 + ctx.measureText(fitText(ctx, label, 170)).width + 10, 574);
    }
    let vs = 38;
    ctx.font = font(900, vs);
    while (vs > 18 && ctx.measureText(value).width > 288) {
      vs -= 1.5;
      ctx.font = font(900, vs);
    }
    ctx.save();
    ctx.shadowColor = 'rgba(77,232,255,0.55)';
    ctx.shadowBlur = 8;
    ctx.shadowOffsetY = 2;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText(fitText(ctx, value, 288), 564, 617);
    ctx.restore();
  }
  holoCellC(ctx, 879, 544, 176, 88, 'rgba(255,210,31,0.45)');
  ctx.font = font(900, 15);
  ctx.fillStyle = '#FFFFFF';
  ctx.fillText(fitText(ctx, m.opponentName.toUpperCase(), 148), 893, 584);
  ctx.font = font(700, 12);
  ctx.fillStyle = p.muted;
  ctx.fillText(m.opponentScore != null ? `${m.opponentScore} (${m.opponentOvers ?? ''})` : 'YET TO BAT', 893, 606);
  holoCellC(ctx, 1066, 544, 86, 88, 'rgba(255,113,206,0.55)');
  disc3dC(ctx, 1109, 588, 31, oc, m.opponent);
  // Bottom row cells: batters | bowler.
  holoCellC(ctx, 58, 643, 640, 56, 'rgba(46,230,168,0.45)');
  m.batters.forEach((b, i) => {
    const y = 668 + i * 24;
    ctx.font = font(b.onStrike ? 900 : 600, 16.5);
    ctx.fillStyle = '#FFFFFF';
    const nm = b.name.toUpperCase() + (b.onStrike ? ' *' : '');
    ctx.fillText(fitText(ctx, nm, 400), 74, y);
    ctx.font = font(600, 12.5);
    ctx.fillStyle = p.muted;
    ctx.textAlign = 'right';
    ctx.fillText(`(${b.balls})`, 682, y);
    const bw = ctx.measureText(`(${b.balls})`).width;
    ctx.font = font(900, 17.5);
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText(String(b.runs), 682 - bw - 8, y);
    ctx.textAlign = 'left';
  });
  holoCellC(ctx, 709, 643, 511, 56, 'rgba(183,107,255,0.5)');
  ctx.font = font(900, 9);
  ctx.fillStyle = violet;
  ctx.fillText('BOWLING', 725, 662);
  ctx.font = font(800, 16.5);
  ctx.fillStyle = '#FFFFFF';
  const bn = (m.bowler?.name ?? m.opponentName).toUpperCase();
  ctx.fillText(fitText(ctx, bn, 300), 725, 686);
  if (m.bowler) {
    const bw2 = ctx.measureText(fitText(ctx, bn, 300)).width;
    ctx.font = font(900, 15.5);
    ctx.fillStyle = cyan;
    ctx.fillText(m.bowler.figures, 725 + bw2 + 10, 686);
  }
  m.chips.slice(-6).forEach((c, i) => {
    ballDiscC(ctx, c, 1020 + i * 20, 678, 8.5, p);
  });
}

/** A metallic plate (canvas): black glass rimmed in chrome. */
function metalPlateC(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number): void {
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.45)';
  ctx.shadowBlur = 6;
  ctx.shadowOffsetY = 3;
  rounded(ctx, x, y, w, h, 10);
  ctx.fillStyle = '#191D23';
  ctx.fill();
  ctx.restore();
  rounded(ctx, x, y, w, h, 10);
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = '#C9D2DE';
  ctx.stroke();
  ctx.fillStyle = 'rgba(255,255,255,0.75)';
  ctx.fillRect(x + 10, y, w - 20, 2);
  ctx.fillStyle = 'rgba(0,0,0,0.8)';
  ctx.fillRect(x + 10, y + h - 2, w - 20, 2);
}

/** Text extruded the metal way (canvas): two hard black steps under
 * the face. The caller sets font + fillStyle for the face. */
function extrudedTextC(ctx: CanvasRenderingContext2D, s: string, x: number, y: number, size: number, face: string): void {
  ctx.fillStyle = 'rgba(0,0,0,0.95)';
  ctx.fillText(s, x + size * 0.055, y + size * 0.065);
  ctx.fillText(s, x + size * 0.028, y + size * 0.033);
  ctx.fillStyle = face;
  ctx.fillText(s, x, y);
}

/** Metallic 3D, mirroring drawMetallic3d in ScorePainter.kt. */
function drawMetallic3d(ctx: CanvasRenderingContext2D, m: ScoreModel, logo?: CanvasImageSource | null): void {
  const p = m.palette;
  const gold = '#FFC93C';
  const chromeInk = '#D9DFE8';
  const tc = broadcastColour(m.team.colour);
  const oc = broadcastColour(m.opponentColour);
  // The chrome slab.
  const g = ctx.createLinearGradient(0, 532, 0, 708);
  g.addColorStop(0, '#E8EDF4');
  g.addColorStop(0.55, '#AEB7C4');
  g.addColorStop(1, '#79828F');
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.5)';
  ctx.shadowBlur = 18;
  ctx.shadowOffsetY = 9;
  rounded(ctx, 46, 532, 1188, 176, 14);
  ctx.fillStyle = g;
  ctx.fill();
  ctx.restore();
  // Corner bolts.
  for (const [bx, by] of [[57, 543], [1223, 543], [57, 697], [1223, 697]] as const) {
    ctx.beginPath();
    ctx.arc(bx, by, 5.5, 0, Math.PI * 2);
    ctx.fillStyle = '#8A94A1';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(bx, by, 3, 0, Math.PI * 2);
    ctx.fillStyle = chromeInk;
    ctx.fill();
  }
  // Top row plates: badge | score | fact | fielding | badge.
  metalPlateC(ctx, 58, 544, 86, 88);
  ctx.beginPath();
  ctx.arc(101, 588, 34, 0, Math.PI * 2);
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = '#E8EDF4';
  ctx.stroke();
  disc3dC(ctx, 101, 588, 31, m.team.colour, m.team.short, logo);
  if (m.event) {
    ctx.save();
    rounded(ctx, 157, 544, 380, 88, 10);
    ctx.clip();
    flipZoneC(ctx, 157, 544, 380, 88, m.event);
    ctx.restore();
    rounded(ctx, 157, 544, 380, 88, 10);
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = '#C9D2DE';
    ctx.stroke();
  } else {
    metalPlateC(ctx, 157, 544, 380, 88);
    ctx.font = font(900, 12);
    ctx.fillStyle = chromeInk;
    ctx.fillText(fitText(ctx, m.team.name.toUpperCase(), 340), 173, 574);
    ctx.font = font(900, 45);
    const st = slashScore(m);
    extrudedTextC(ctx, st, 173, 614, 45, '#FFFFFF');
    ctx.font = font(900, 45);
    const sw = ctx.measureText(st).width;
    ctx.font = font(800, 14);
    ctx.fillStyle = gold;
    ctx.fillText(`${m.overs.split(' / ')[0]} OV`, 173 + sw + 8, 614);
    ctx.fillStyle = tc;
    ctx.fillRect(173, 620, 348, 3);
  }
  // The fact plate.
  metalPlateC(ctx, 548, 544, 320, 88);
  {
    let label: string;
    let value: string;
    let sub: string | null = null;
    const rrrF = m.facts.find((f) => f.key === 'rrr');
    if (m.target != null && m.banner) {
      label = `TARGET ${m.target}`;
      value = m.banner.toUpperCase();
      sub = rrrF ? `RRR ${rrrF.value}` : null;
    } else {
      const rf = rotFactC(m);
      if (rf) {
        label = rf.label.toUpperCase();
        value = rf.value.toUpperCase();
      } else if (m.strip.length) {
        label = 'LIVE';
        value = (m.strip[0]?.text ?? '').toUpperCase();
      } else {
        label = 'MATCH';
        value = `${m.team.short.toUpperCase()} v ${m.opponent.toUpperCase()}`;
      }
    }
    ctx.font = font(900, 11);
    ctx.fillStyle = gold;
    ctx.fillText(fitText(ctx, label, 170), 564, 574);
    if (sub) {
      ctx.font = font(800, 11);
      ctx.fillStyle = chromeInk;
      ctx.fillText(fitText(ctx, sub, 110), 564 + ctx.measureText(fitText(ctx, label, 170)).width + 10, 574);
    }
    let vs = 38;
    ctx.font = font(900, vs);
    while (vs > 18 && ctx.measureText(value).width > 288) {
      vs -= 1.5;
      ctx.font = font(900, vs);
    }
    extrudedTextC(ctx, fitText(ctx, value, 288), 564, 617, vs, '#FFFFFF');
  }
  metalPlateC(ctx, 879, 544, 176, 88);
  ctx.font = font(900, 15);
  ctx.fillStyle = '#FFFFFF';
  ctx.fillText(fitText(ctx, m.opponentName.toUpperCase(), 148), 893, 584);
  ctx.font = font(700, 12);
  ctx.fillStyle = p.muted;
  ctx.fillText(m.opponentScore != null ? `${m.opponentScore} (${m.opponentOvers ?? ''})` : 'YET TO BAT', 893, 606);
  metalPlateC(ctx, 1066, 544, 86, 88);
  ctx.beginPath();
  ctx.arc(1109, 588, 34, 0, Math.PI * 2);
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = '#E8EDF4';
  ctx.stroke();
  disc3dC(ctx, 1109, 588, 31, oc, m.opponent);
  // Bottom row plates: batters | bowler.
  metalPlateC(ctx, 58, 643, 640, 56);
  m.batters.forEach((b, i) => {
    const y = 668 + i * 24;
    ctx.font = font(b.onStrike ? 900 : 600, 16.5);
    ctx.fillStyle = '#FFFFFF';
    const nm = b.name.toUpperCase() + (b.onStrike ? ' *' : '');
    ctx.fillText(fitText(ctx, nm, 400), 74, y);
    ctx.font = font(600, 12.5);
    ctx.fillStyle = p.muted;
    ctx.textAlign = 'right';
    ctx.fillText(`(${b.balls})`, 682, y);
    const bw = ctx.measureText(`(${b.balls})`).width;
    ctx.font = font(900, 17.5);
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText(String(b.runs), 682 - bw - 8, y);
    ctx.textAlign = 'left';
  });
  metalPlateC(ctx, 709, 643, 511, 56);
  ctx.font = font(900, 9);
  ctx.fillStyle = gold;
  ctx.fillText('BOWLING', 725, 662);
  ctx.font = font(800, 16.5);
  ctx.fillStyle = '#FFFFFF';
  const bn = (m.bowler?.name ?? m.opponentName).toUpperCase();
  ctx.fillText(fitText(ctx, bn, 300), 725, 686);
  if (m.bowler) {
    const bw2 = ctx.measureText(fitText(ctx, bn, 300)).width;
    ctx.font = font(900, 15.5);
    ctx.fillStyle = gold;
    ctx.fillText(m.bowler.figures, 725 + bw2 + 10, 686);
  }
  m.chips.slice(-6).forEach((c, i) => {
    ballDiscC(ctx, c, 1020 + i * 20, 678, 8.5, p);
  });
}

/** A HUD panel (canvas): deep-space glass framed by targeting
 * corner brackets. */
function hudCellC(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number): void {
  const cyan = '#38E1FF';
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.45)';
  ctx.shadowBlur = 7;
  ctx.shadowOffsetY = 4;
  ctx.fillStyle = 'rgba(11,33,54,0.88)';
  ctx.fillRect(x, y, w, h);
  ctx.restore();
  ctx.lineWidth = 1;
  ctx.strokeStyle = 'rgba(56,225,255,0.28)';
  ctx.strokeRect(x, y, w, h);
  ctx.lineWidth = 2;
  ctx.strokeStyle = cyan;
  const i = 3;
  const l = 10;
  ctx.beginPath();
  ctx.moveTo(x + i, y + i + l); ctx.lineTo(x + i, y + i); ctx.lineTo(x + i + l, y + i);
  ctx.moveTo(x + w - i - l, y + i); ctx.lineTo(x + w - i, y + i); ctx.lineTo(x + w - i, y + i + l);
  ctx.moveTo(x + i, y + h - i - l); ctx.lineTo(x + i, y + h - i); ctx.lineTo(x + i + l, y + h - i);
  ctx.moveTo(x + w - i - l, y + h - i); ctx.lineTo(x + w - i, y + h - i); ctx.lineTo(x + w - i, y + h - i - l);
  ctx.stroke();
}

/** A tick ring (canvas) around a badge: 12 ticks, HUD style. */
function hudRingC(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number): void {
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = '#38E1FF';
  ctx.stroke();
  ctx.lineWidth = 2;
  ctx.beginPath();
  for (let k = 0; k < 12; k++) {
    const a = (k * 30 * Math.PI) / 180;
    ctx.moveTo(cx + (r + 3) * Math.cos(a), cy + (r + 3) * Math.sin(a));
    ctx.lineTo(cx + (r + 8) * Math.cos(a), cy + (r + 8) * Math.sin(a));
  }
  ctx.stroke();
}

/** Futuristic HUD, mirroring drawHud in ScorePainter.kt. */
function drawHud(ctx: CanvasRenderingContext2D, m: ScoreModel, logo?: CanvasImageSource | null): void {
  const p = m.palette;
  const ink = '#E8FBFF';
  const cyan = '#38E1FF';
  const amber = '#FFB347';
  const oc = broadcastColour(m.opponentColour);
  // The deep-space body.
  const g = ctx.createLinearGradient(0, 532, 0, 708);
  g.addColorStop(0, p.panel);
  g.addColorStop(1, p.bg);
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.5)';
  ctx.shadowBlur = 18;
  ctx.shadowOffsetY = 9;
  ctx.fillStyle = g;
  ctx.fillRect(46, 532, 1188, 176);
  ctx.restore();
  ctx.lineWidth = 1;
  ctx.strokeStyle = 'rgba(56,225,255,0.28)';
  ctx.strokeRect(46, 532, 1188, 176);
  // Top row panels: badge | score | fact | fielding | badge.
  hudCellC(ctx, 58, 544, 86, 88);
  hudRingC(ctx, 101, 588, 33.5);
  disc3dC(ctx, 101, 588, 31, m.team.colour, m.team.short, logo);
  if (m.event) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(157, 544, 380, 88);
    ctx.clip();
    flipZoneC(ctx, 157, 544, 380, 88, m.event);
    ctx.restore();
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(56,225,255,0.28)';
    ctx.strokeRect(157, 544, 380, 88);
  } else {
    hudCellC(ctx, 157, 544, 380, 88);
    ctx.font = font(900, 12);
    ctx.fillStyle = cyan;
    ctx.fillText(fitText(ctx, m.team.name.toUpperCase(), 340), 173, 574);
    ctx.save();
    ctx.shadowColor = 'rgba(56,225,255,0.65)';
    ctx.shadowBlur = 9;
    ctx.shadowOffsetY = 2;
    ctx.font = font(900, 45);
    ctx.fillStyle = ink;
    const st = slashScore(m);
    ctx.fillText(st, 173, 612);
    ctx.restore();
    const sw = ctx.measureText(st).width;
    ctx.font = font(800, 14);
    ctx.fillStyle = p.muted;
    ctx.fillText(`${m.overs.split(' / ')[0]} OV`, 173 + sw + 8, 612);
    for (let k = 0; k < 26; k++) {
      ctx.fillStyle = k < 17 ? cyan : 'rgba(56,225,255,0.22)';
      ctx.fillRect(173 + k * 9.5, 620, 7, 3);
    }
  }
  // The fact panel.
  hudCellC(ctx, 548, 544, 320, 88);
  {
    let label: string;
    let value: string;
    let sub: string | null = null;
    const rrrF = m.facts.find((f) => f.key === 'rrr');
    if (m.target != null && m.banner) {
      label = `TARGET ${m.target}`;
      value = m.banner.toUpperCase();
      sub = rrrF ? `RRR ${rrrF.value}` : null;
    } else {
      const rf = rotFactC(m);
      if (rf) {
        label = rf.label.toUpperCase();
        value = rf.value.toUpperCase();
      } else if (m.strip.length) {
        label = 'LIVE';
        value = (m.strip[0]?.text ?? '').toUpperCase();
      } else {
        label = 'MATCH';
        value = `${m.team.short.toUpperCase()} v ${m.opponent.toUpperCase()}`;
      }
    }
    ctx.font = font(900, 11);
    ctx.fillStyle = cyan;
    ctx.fillText(fitText(ctx, label, 170), 564, 574);
    if (sub) {
      ctx.font = font(800, 11);
      ctx.fillStyle = amber;
      ctx.fillText(fitText(ctx, sub, 110), 564 + ctx.measureText(fitText(ctx, label, 170)).width + 10, 574);
    }
    let vs = 38;
    ctx.font = font(900, vs);
    while (vs > 18 && ctx.measureText(value).width > 288) {
      vs -= 1.5;
      ctx.font = font(900, vs);
    }
    ctx.save();
    ctx.shadowColor = 'rgba(56,225,255,0.6)';
    ctx.shadowBlur = 9;
    ctx.shadowOffsetY = 2;
    ctx.fillStyle = ink;
    ctx.fillText(fitText(ctx, value, 288), 564, 617);
    ctx.restore();
  }
  hudCellC(ctx, 879, 544, 176, 88);
  ctx.font = font(900, 15);
  ctx.fillStyle = ink;
  ctx.fillText(fitText(ctx, m.opponentName.toUpperCase(), 148), 893, 584);
  ctx.font = font(700, 12);
  ctx.fillStyle = p.muted;
  ctx.fillText(m.opponentScore != null ? `${m.opponentScore} (${m.opponentOvers ?? ''})` : 'YET TO BAT', 893, 606);
  hudCellC(ctx, 1066, 544, 86, 88);
  hudRingC(ctx, 1109, 588, 33.5);
  disc3dC(ctx, 1109, 588, 31, oc, m.opponent);
  // Bottom row panels: batters | bowler.
  hudCellC(ctx, 58, 643, 640, 56);
  m.batters.forEach((b, i) => {
    const y = 668 + i * 24;
    ctx.font = font(b.onStrike ? 900 : 600, 16.5);
    ctx.fillStyle = ink;
    const nm = b.name.toUpperCase() + (b.onStrike ? ' *' : '');
    ctx.fillText(fitText(ctx, nm, 400), 74, y);
    ctx.font = font(600, 12.5);
    ctx.fillStyle = p.muted;
    ctx.textAlign = 'right';
    ctx.fillText(`(${b.balls})`, 682, y);
    const bw = ctx.measureText(`(${b.balls})`).width;
    ctx.font = font(900, 17.5);
    ctx.fillStyle = ink;
    ctx.fillText(String(b.runs), 682 - bw - 8, y);
    ctx.textAlign = 'left';
  });
  hudCellC(ctx, 709, 643, 511, 56);
  ctx.font = font(900, 9);
  ctx.fillStyle = cyan;
  ctx.fillText('BOWLING', 725, 662);
  ctx.font = font(800, 16.5);
  ctx.fillStyle = ink;
  const bn = (m.bowler?.name ?? m.opponentName).toUpperCase();
  ctx.fillText(fitText(ctx, bn, 300), 725, 686);
  if (m.bowler) {
    const bw2 = ctx.measureText(fitText(ctx, bn, 300)).width;
    ctx.font = font(900, 15.5);
    ctx.fillStyle = cyan;
    ctx.fillText(m.bowler.figures, 725 + bw2 + 10, 686);
  }
  m.chips.slice(-6).forEach((c, i) => {
    ballDiscC(ctx, c, 1020 + i * 20, 678, 8.5, p);
  });
}

/** A Material card (canvas): white, rounded, its own elevation
 * shadow. */
function materialCardC(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number): void {
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.28)';
  ctx.shadowBlur = 6;
  ctx.shadowOffsetY = 3;
  rounded(ctx, x, y, w, h, 10);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.restore();
}

/** Material Design, mirroring drawMaterial in ScorePainter.kt. */
function drawMaterial(ctx: CanvasRenderingContext2D, m: ScoreModel, logo?: CanvasImageSource | null): void {
  const p = m.palette;
  const ink = '#17181C';
  const surface = broadcastColour(m.team.colour);
  const oc = broadcastColour(m.opponentColour);
  // The primary surface.
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.5)';
  ctx.shadowBlur = 18;
  ctx.shadowOffsetY = 9;
  rounded(ctx, 46, 532, 1188, 176, 16);
  ctx.fillStyle = surface;
  ctx.fill();
  ctx.restore();
  // Top row cards: badge | score | fact | fielding | badge.
  materialCardC(ctx, 58, 544, 86, 88);
  disc3dC(ctx, 101, 588, 31, m.team.colour, m.team.short, logo);
  if (m.event) {
    ctx.save();
    rounded(ctx, 157, 544, 380, 88, 10);
    ctx.clip();
    flipZoneC(ctx, 157, 544, 380, 88, m.event);
    ctx.restore();
  } else {
    materialCardC(ctx, 157, 544, 380, 88);
    ctx.font = font(700, 11.5);
    ctx.fillStyle = p.muted;
    ctx.fillText(fitText(ctx, m.team.name.toUpperCase(), 340), 173, 574);
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.18)';
    ctx.shadowBlur = 2;
    ctx.shadowOffsetY = 2;
    ctx.font = font(900, 46);
    ctx.fillStyle = surface;
    const st = slashScore(m);
    ctx.fillText(st, 173, 618);
    ctx.restore();
    const sw = ctx.measureText(st).width;
    ctx.font = font(700, 14);
    ctx.fillStyle = p.muted;
    ctx.fillText(`${m.overs.split(' / ')[0]} OV`, 173 + sw + 8, 618);
  }
  // The fact card.
  materialCardC(ctx, 548, 544, 320, 88);
  {
    let label: string;
    let value: string;
    let sub: string | null = null;
    const rrrF = m.facts.find((f) => f.key === 'rrr');
    if (m.target != null && m.banner) {
      label = `TARGET ${m.target}`;
      value = m.banner.toUpperCase();
      sub = rrrF ? `RRR ${rrrF.value}` : null;
    } else {
      const rf = rotFactC(m);
      if (rf) {
        label = rf.label.toUpperCase();
        value = rf.value.toUpperCase();
      } else if (m.strip.length) {
        label = 'LIVE';
        value = (m.strip[0]?.text ?? '').toUpperCase();
      } else {
        label = 'MATCH';
        value = `${m.team.short.toUpperCase()} v ${m.opponent.toUpperCase()}`;
      }
    }
    ctx.font = font(800, 11);
    ctx.fillStyle = surface;
    ctx.fillText(fitText(ctx, label, 170), 564, 574);
    if (sub) {
      ctx.font = font(700, 11);
      ctx.fillStyle = p.muted;
      ctx.fillText(fitText(ctx, sub, 110), 564 + ctx.measureText(fitText(ctx, label, 170)).width + 10, 574);
    }
    let vs = 38;
    ctx.font = font(900, vs);
    while (vs > 18 && ctx.measureText(value).width > 288) {
      vs -= 1.5;
      ctx.font = font(900, vs);
    }
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.14)';
    ctx.shadowBlur = 2;
    ctx.shadowOffsetY = 2;
    ctx.fillStyle = ink;
    ctx.fillText(fitText(ctx, value, 288), 564, 617);
    ctx.restore();
  }
  materialCardC(ctx, 879, 544, 176, 88);
  ctx.font = font(800, 15);
  ctx.fillStyle = ink;
  ctx.fillText(fitText(ctx, m.opponentName.toUpperCase(), 148), 893, 584);
  ctx.font = font(600, 12);
  ctx.fillStyle = p.muted;
  ctx.fillText(m.opponentScore != null ? `${m.opponentScore} (${m.opponentOvers ?? ''})` : 'YET TO BAT', 893, 606);
  materialCardC(ctx, 1066, 544, 86, 88);
  disc3dC(ctx, 1109, 588, 31, oc, m.opponent);
  // Bottom row cards: batters | bowler.
  materialCardC(ctx, 58, 643, 640, 56);
  m.batters.forEach((b, i) => {
    const y = 668 + i * 24;
    ctx.font = font(b.onStrike ? 800 : 500, 16.5);
    ctx.fillStyle = ink;
    const nm = b.name.toUpperCase() + (b.onStrike ? ' *' : '');
    ctx.fillText(fitText(ctx, nm, 400), 74, y);
    ctx.font = font(500, 12.5);
    ctx.fillStyle = p.muted;
    ctx.textAlign = 'right';
    ctx.fillText(`(${b.balls})`, 682, y);
    const bw = ctx.measureText(`(${b.balls})`).width;
    ctx.font = font(800, 17.5);
    ctx.fillStyle = ink;
    ctx.fillText(String(b.runs), 682 - bw - 8, y);
    ctx.textAlign = 'left';
  });
  materialCardC(ctx, 709, 643, 511, 56);
  ctx.font = font(800, 9.5);
  ctx.fillStyle = surface;
  ctx.fillText('BOWLING', 725, 662);
  ctx.font = font(700, 16.5);
  ctx.fillStyle = ink;
  const bn = (m.bowler?.name ?? m.opponentName).toUpperCase();
  ctx.fillText(fitText(ctx, bn, 300), 725, 686);
  if (m.bowler) {
    const bw2 = ctx.measureText(fitText(ctx, bn, 300)).width;
    ctx.font = font(800, 15.5);
    ctx.fillStyle = surface;
    ctx.fillText(m.bowler.figures, 725 + bw2 + 10, 686);
  }
  m.chips.slice(-6).forEach((c, i) => {
    ballDiscC(ctx, c, 1020 + i * 20, 678, 8.5, p);
  });
}

/** A deco panel (canvas): dark glass in a double gold frame. */
function decoCellC(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, panel: string): void {
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.5)';
  ctx.shadowBlur = 7;
  ctx.shadowOffsetY = 4;
  ctx.fillStyle = panel;
  ctx.fillRect(x, y, w, h);
  ctx.restore();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = '#D4AF37';
  ctx.strokeRect(x, y, w, h);
  ctx.lineWidth = 1;
  ctx.strokeStyle = 'rgba(212,175,55,0.42)';
  ctx.strokeRect(x + 3, y + 3, w - 6, h - 6);
}

/** The deco sunburst fan (canvas): gold rays from a diamond. */
function decoFanC(ctx: CanvasRenderingContext2D, cx: number, baseY: number, up: boolean): void {
  const dir = up ? -1 : 1;
  ctx.strokeStyle = '#D4AF37';
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  const ends: [number, number][] = [
    [cx - 21, baseY + dir * 13],
    [cx - 12, baseY + dir * 16],
    [cx, baseY + dir * 18],
    [cx + 12, baseY + dir * 16],
    [cx + 21, baseY + dir * 13],
  ];
  for (const [ex, ey] of ends) {
    ctx.moveTo(cx, baseY);
    ctx.lineTo(ex, ey);
  }
  ctx.stroke();
  const dy = baseY + dir * 6;
  ctx.beginPath();
  ctx.moveTo(cx, dy - 3.5);
  ctx.lineTo(cx + 3.5, dy);
  ctx.lineTo(cx, dy + 3.5);
  ctx.lineTo(cx - 3.5, dy);
  ctx.closePath();
  ctx.fillStyle = '#D4AF37';
  ctx.fill();
}

/** Art Deco, mirroring drawArtDeco in ScorePainter.kt. */
function drawArtDeco(ctx: CanvasRenderingContext2D, m: ScoreModel, logo?: CanvasImageSource | null): void {
  const p = m.palette;
  const champagne = '#F5E9C8';
  const gold = '#D4AF37';
  const oc = broadcastColour(m.opponentColour);
  // The near-black green body.
  const g = ctx.createLinearGradient(0, 532, 0, 708);
  g.addColorStop(0, p.panel);
  g.addColorStop(1, p.bg);
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.5)';
  ctx.shadowBlur = 18;
  ctx.shadowOffsetY = 9;
  ctx.fillStyle = g;
  ctx.fillRect(46, 532, 1188, 176);
  ctx.restore();
  // Double gold rules + fans.
  ctx.fillStyle = gold;
  ctx.fillRect(46, 532, 1188, 2);
  ctx.fillRect(46, 706, 1188, 2);
  ctx.fillStyle = 'rgba(212,175,55,0.55)';
  ctx.fillRect(46, 536, 1188, 1);
  ctx.fillRect(46, 703, 1188, 1);
  decoFanC(ctx, 640, 532, true);
  decoFanC(ctx, 640, 708, false);
  // Top row panels: badge | score | fact | fielding | badge.
  decoCellC(ctx, 58, 544, 86, 88, p.panel);
  disc3dC(ctx, 101, 588, 31, m.team.colour, m.team.short, logo);
  ctx.beginPath();
  ctx.arc(101, 588, 36.5, 0, Math.PI * 2);
  ctx.lineWidth = 2;
  ctx.strokeStyle = gold;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(101, 588, 33, 0, Math.PI * 2);
  ctx.lineWidth = 1;
  ctx.strokeStyle = 'rgba(212,175,55,0.5)';
  ctx.stroke();
  if (m.event) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(157, 544, 380, 88);
    ctx.clip();
    flipZoneC(ctx, 157, 544, 380, 88, m.event);
    ctx.restore();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = gold;
    ctx.strokeRect(157, 544, 380, 88);
  } else {
    decoCellC(ctx, 157, 544, 380, 88, p.panel);
    ctx.font = font(900, 12);
    ctx.fillStyle = gold;
    ctx.fillText(fitText(ctx, m.team.name.toUpperCase(), 340), 173, 574);
    ctx.save();
    ctx.shadowColor = 'rgba(212,175,55,0.45)';
    ctx.shadowBlur = 5;
    ctx.shadowOffsetY = 2;
    ctx.font = font(900, 45);
    ctx.fillStyle = champagne;
    const st = slashScore(m);
    ctx.fillText(st, 173, 617);
    ctx.restore();
    const sw = ctx.measureText(st).width;
    ctx.font = font(800, 14);
    ctx.fillStyle = p.muted;
    ctx.fillText(`${m.overs.split(' / ')[0]} OV`, 173 + sw + 8, 617);
  }
  // The fact panel.
  decoCellC(ctx, 548, 544, 320, 88, p.panel);
  {
    let label: string;
    let value: string;
    let sub: string | null = null;
    const rrrF = m.facts.find((f) => f.key === 'rrr');
    if (m.target != null && m.banner) {
      label = `TARGET ${m.target}`;
      value = m.banner.toUpperCase();
      sub = rrrF ? `RRR ${rrrF.value}` : null;
    } else {
      const rf = rotFactC(m);
      if (rf) {
        label = rf.label.toUpperCase();
        value = rf.value.toUpperCase();
      } else if (m.strip.length) {
        label = 'LIVE';
        value = (m.strip[0]?.text ?? '').toUpperCase();
      } else {
        label = 'MATCH';
        value = `${m.team.short.toUpperCase()} v ${m.opponent.toUpperCase()}`;
      }
    }
    ctx.font = font(900, 11);
    ctx.fillStyle = gold;
    ctx.fillText(fitText(ctx, label, 170), 564, 574);
    if (sub) {
      ctx.font = font(800, 11);
      ctx.fillStyle = champagne;
      ctx.fillText(fitText(ctx, sub, 110), 564 + ctx.measureText(fitText(ctx, label, 170)).width + 10, 574);
    }
    let vs = 38;
    ctx.font = font(900, vs);
    while (vs > 18 && ctx.measureText(value).width > 288) {
      vs -= 1.5;
      ctx.font = font(900, vs);
    }
    ctx.save();
    ctx.shadowColor = 'rgba(212,175,55,0.45)';
    ctx.shadowBlur = 5;
    ctx.shadowOffsetY = 2;
    ctx.fillStyle = champagne;
    ctx.fillText(fitText(ctx, value, 288), 564, 617);
    ctx.restore();
  }
  decoCellC(ctx, 879, 544, 176, 88, p.panel);
  ctx.font = font(900, 15);
  ctx.fillStyle = champagne;
  ctx.fillText(fitText(ctx, m.opponentName.toUpperCase(), 148), 893, 584);
  ctx.font = font(700, 12);
  ctx.fillStyle = p.muted;
  ctx.fillText(m.opponentScore != null ? `${m.opponentScore} (${m.opponentOvers ?? ''})` : 'YET TO BAT', 893, 606);
  decoCellC(ctx, 1066, 544, 86, 88, p.panel);
  disc3dC(ctx, 1109, 588, 31, oc, m.opponent);
  ctx.beginPath();
  ctx.arc(1109, 588, 36.5, 0, Math.PI * 2);
  ctx.lineWidth = 2;
  ctx.strokeStyle = gold;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(1109, 588, 33, 0, Math.PI * 2);
  ctx.lineWidth = 1;
  ctx.strokeStyle = 'rgba(212,175,55,0.5)';
  ctx.stroke();
  // Bottom row panels: batters | bowler.
  decoCellC(ctx, 58, 643, 640, 56, p.panel);
  m.batters.forEach((b, i) => {
    const y = 668 + i * 24;
    ctx.font = font(b.onStrike ? 900 : 600, 16.5);
    ctx.fillStyle = champagne;
    const nm = b.name.toUpperCase() + (b.onStrike ? ' ◆' : '');
    ctx.fillText(fitText(ctx, nm, 400), 74, y);
    ctx.font = font(600, 12.5);
    ctx.fillStyle = p.muted;
    ctx.textAlign = 'right';
    ctx.fillText(`(${b.balls})`, 682, y);
    const bw = ctx.measureText(`(${b.balls})`).width;
    ctx.font = font(900, 17.5);
    ctx.fillStyle = champagne;
    ctx.fillText(String(b.runs), 682 - bw - 8, y);
    ctx.textAlign = 'left';
  });
  decoCellC(ctx, 709, 643, 511, 56, p.panel);
  ctx.font = font(900, 9);
  ctx.fillStyle = gold;
  ctx.fillText('BOWLING', 725, 662);
  ctx.font = font(800, 16.5);
  ctx.fillStyle = champagne;
  const bn = (m.bowler?.name ?? m.opponentName).toUpperCase();
  ctx.fillText(fitText(ctx, bn, 300), 725, 686);
  if (m.bowler) {
    const bw2 = ctx.measureText(fitText(ctx, bn, 300)).width;
    ctx.font = font(900, 15.5);
    ctx.fillStyle = gold;
    ctx.fillText(m.bowler.figures, 725 + bw2 + 10, 686);
  }
  m.chips.slice(-6).forEach((c, i) => {
    ballDiscC(ctx, c, 1020 + i * 20, 678, 8.5, p);
  });
}

/** A vaporwave panel (canvas): dusk glass framed in neon. */
function vaporCellC(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, edge: string): void {
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.55)';
  ctx.shadowBlur = 7;
  ctx.shadowOffsetY = 3;
  rounded(ctx, x, y, w, h, 12);
  ctx.fillStyle = 'rgba(43,16,85,0.88)';
  ctx.fill();
  ctx.restore();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = edge;
  ctx.stroke();
}

/** Vaporwave, mirroring drawVaporwave in ScorePainter.kt. */
function drawVaporwave(ctx: CanvasRenderingContext2D, m: ScoreModel, logo?: CanvasImageSource | null): void {
  const p = m.palette;
  const pink = '#FF71CE';
  const cyan = '#01CDFE';
  const amber = '#FFB86B';
  const oc = broadcastColour(m.opponentColour);
  // The dusk body.
  const g = ctx.createLinearGradient(0, 532, 0, 708);
  g.addColorStop(0, p.panel);
  g.addColorStop(1, p.bg);
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.5)';
  ctx.shadowBlur = 18;
  ctx.shadowOffsetY = 9;
  rounded(ctx, 46, 532, 1188, 176, 14);
  ctx.fillStyle = g;
  ctx.fill();
  ctx.restore();
  // The sunset strip across the top.
  const sg = ctx.createLinearGradient(46, 0, 1234, 0);
  sg.addColorStop(0, pink);
  sg.addColorStop(0.5, amber);
  sg.addColorStop(1, cyan);
  ctx.fillStyle = sg;
  ctx.fillRect(46, 532, 1188, 4);
  // Top row panels: badge | score | fact | fielding | badge.
  vaporCellC(ctx, 58, 544, 86, 88, pink);
  disc3dC(ctx, 101, 588, 31, m.team.colour, m.team.short, logo);
  if (m.event) {
    ctx.save();
    rounded(ctx, 157, 544, 380, 88, 12);
    ctx.clip();
    flipZoneC(ctx, 157, 544, 380, 88, m.event);
    ctx.restore();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = pink;
    ctx.stroke();
  } else {
    vaporCellC(ctx, 157, 544, 380, 88, pink);
    ctx.font = font(900, 12);
    ctx.fillStyle = pink;
    ctx.fillText(fitText(ctx, m.team.name.toUpperCase(), 340), 173, 574);
    ctx.save();
    ctx.shadowColor = 'rgba(1,205,254,0.75)';
    ctx.shadowBlur = 7;
    ctx.shadowOffsetY = 2;
    ctx.font = font(900, 45);
    ctx.fillStyle = '#FFFFFF';
    const st = slashScore(m);
    ctx.fillText(st, 173, 617);
    ctx.restore();
    const sw = ctx.measureText(st).width;
    ctx.font = font(800, 14);
    ctx.fillStyle = p.muted;
    ctx.fillText(`${m.overs.split(' / ')[0]} OV`, 173 + sw + 8, 617);
  }
  // The fact panel.
  vaporCellC(ctx, 548, 544, 320, 88, cyan);
  {
    let label: string;
    let value: string;
    let sub: string | null = null;
    const rrrF = m.facts.find((f) => f.key === 'rrr');
    if (m.target != null && m.banner) {
      label = `TARGET ${m.target}`;
      value = m.banner.toUpperCase();
      sub = rrrF ? `RRR ${rrrF.value}` : null;
    } else {
      const rf = rotFactC(m);
      if (rf) {
        label = rf.label.toUpperCase();
        value = rf.value.toUpperCase();
      } else if (m.strip.length) {
        label = 'LIVE';
        value = (m.strip[0]?.text ?? '').toUpperCase();
      } else {
        label = 'MATCH';
        value = `${m.team.short.toUpperCase()} v ${m.opponent.toUpperCase()}`;
      }
    }
    ctx.font = font(900, 11);
    ctx.fillStyle = cyan;
    ctx.fillText(fitText(ctx, label, 170), 564, 574);
    if (sub) {
      ctx.font = font(800, 11);
      ctx.fillStyle = amber;
      ctx.fillText(fitText(ctx, sub, 110), 564 + ctx.measureText(fitText(ctx, label, 170)).width + 10, 574);
    }
    let vs = 38;
    ctx.font = font(900, vs);
    while (vs > 18 && ctx.measureText(value).width > 288) {
      vs -= 1.5;
      ctx.font = font(900, vs);
    }
    ctx.save();
    ctx.shadowColor = 'rgba(255,113,206,0.6)';
    ctx.shadowBlur = 6;
    ctx.shadowOffsetY = 2;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText(fitText(ctx, value, 288), 564, 617);
    ctx.restore();
  }
  vaporCellC(ctx, 879, 544, 176, 88, pink);
  ctx.font = font(900, 15);
  ctx.fillStyle = '#FFFFFF';
  ctx.fillText(fitText(ctx, m.opponentName.toUpperCase(), 148), 893, 584);
  ctx.font = font(700, 12);
  ctx.fillStyle = p.muted;
  ctx.fillText(m.opponentScore != null ? `${m.opponentScore} (${m.opponentOvers ?? ''})` : 'YET TO BAT', 893, 606);
  vaporCellC(ctx, 1066, 544, 86, 88, cyan);
  disc3dC(ctx, 1109, 588, 31, oc, m.opponent);
  // Bottom row panels: batters | bowler.
  vaporCellC(ctx, 58, 643, 640, 56, pink);
  m.batters.forEach((b, i) => {
    const y = 668 + i * 24;
    ctx.font = font(b.onStrike ? 900 : 600, 16.5);
    ctx.fillStyle = '#FFFFFF';
    const nm = b.name.toUpperCase() + (b.onStrike ? ' *' : '');
    ctx.fillText(fitText(ctx, nm, 400), 74, y);
    ctx.font = font(600, 12.5);
    ctx.fillStyle = p.muted;
    ctx.textAlign = 'right';
    ctx.fillText(`(${b.balls})`, 682, y);
    const bw = ctx.measureText(`(${b.balls})`).width;
    ctx.font = font(900, 17.5);
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText(String(b.runs), 682 - bw - 8, y);
    ctx.textAlign = 'left';
  });
  vaporCellC(ctx, 709, 643, 511, 56, cyan);
  ctx.font = font(900, 9);
  ctx.fillStyle = cyan;
  ctx.fillText('BOWLING', 725, 662);
  ctx.font = font(800, 16.5);
  ctx.fillStyle = '#FFFFFF';
  const bn = (m.bowler?.name ?? m.opponentName).toUpperCase();
  ctx.fillText(fitText(ctx, bn, 300), 725, 686);
  if (m.bowler) {
    const bw2 = ctx.measureText(fitText(ctx, bn, 300)).width;
    ctx.font = font(900, 15.5);
    ctx.fillStyle = pink;
    ctx.fillText(m.bowler.figures, 725 + bw2 + 10, 686);
  }
  m.chips.slice(-6).forEach((c, i) => {
    ballDiscC(ctx, c, 1020 + i * 20, 678, 8.5, p);
  });
}

/** A synthwave panel (canvas): deep violet glass, magenta edge. */
function synthCellC(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number): void {
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.55)';
  ctx.shadowBlur = 7;
  ctx.shadowOffsetY = 4;
  rounded(ctx, x, y, w, h, 10);
  ctx.fillStyle = 'rgba(27,11,56,0.92)';
  ctx.fill();
  ctx.restore();
  ctx.lineWidth = 1;
  ctx.strokeStyle = 'rgba(255,41,117,0.55)';
  ctx.stroke();
}

/** The slatted outrun sun (canvas), clipped to its disc. */
function synthSunC(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, panel: string): void {
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.clip();
  const g = ctx.createLinearGradient(0, cy - r, 0, cy + r);
  g.addColorStop(0, '#FFD319');
  g.addColorStop(1, '#FF2975');
  ctx.fillStyle = g;
  ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
  ctx.fillStyle = panel;
  [0.52, 0.66, 0.82].forEach((f, i) => {
    const sy = cy + (f - 0.5) * 2 * r;
    ctx.fillRect(cx - r, sy, r * 2, 2.5 + i);
  });
  ctx.restore();
}

/** The perspective grid floor (canvas) along the body's bottom. */
function synthGridC(ctx: CanvasRenderingContext2D): void {
  ctx.strokeStyle = 'rgba(255,41,117,0.4)';
  ctx.lineWidth = 0.8;
  ctx.beginPath();
  for (const yy of [700, 703.5, 706.5]) {
    ctx.moveTo(52, yy);
    ctx.lineTo(1228, yy);
  }
  const tops = [420, 520, 600, 672, 740, 830];
  const bots = [140, 330, 520, 700, 900, 1090];
  tops.forEach((tx, i) => {
    ctx.moveTo(bots[i] ?? tx, 708);
    ctx.lineTo(tx, 695);
  });
  ctx.stroke();
}

/** Synthwave, mirroring drawSynthwave in ScorePainter.kt. */
function drawSynthwave(ctx: CanvasRenderingContext2D, m: ScoreModel, logo?: CanvasImageSource | null): void {
  const p = m.palette;
  const magenta = '#FF2975';
  const yellow = '#FFD319';
  const oc = broadcastColour(m.opponentColour);
  // The near-black violet body.
  const g = ctx.createLinearGradient(0, 532, 0, 708);
  g.addColorStop(0, p.panel);
  g.addColorStop(1, p.bg);
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.5)';
  ctx.shadowBlur = 18;
  ctx.shadowOffsetY = 9;
  rounded(ctx, 46, 532, 1188, 176, 12);
  ctx.fillStyle = g;
  ctx.fill();
  ctx.restore();
  synthGridC(ctx);
  // Top row panels: badge | score | fact | fielding | badge.
  synthCellC(ctx, 58, 544, 86, 88);
  disc3dC(ctx, 101, 588, 31, m.team.colour, m.team.short, logo);
  if (m.event) {
    ctx.save();
    rounded(ctx, 157, 544, 380, 88, 10);
    ctx.clip();
    flipZoneC(ctx, 157, 544, 380, 88, m.event);
    ctx.restore();
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(255,41,117,0.55)';
    ctx.stroke();
  } else {
    synthCellC(ctx, 157, 544, 380, 88);
    synthSunC(ctx, 493, 588, 28, p.panel);
    ctx.font = font(900, 12, true);
    ctx.fillStyle = magenta;
    ctx.fillText(fitText(ctx, m.team.name.toUpperCase(), 300), 173, 574);
    const st = slashScore(m);
    ctx.font = font(900, 45, true);
    ctx.fillStyle = magenta;
    ctx.fillText(st, 175.5, 619.5);
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText(st, 173, 617);
    const sw = ctx.measureText(st).width;
    ctx.font = font(800, 14, true);
    ctx.fillStyle = p.muted;
    ctx.fillText(`${m.overs.split(' / ')[0]} OV`, 173 + sw + 8, 617);
  }
  // The fact panel.
  synthCellC(ctx, 548, 544, 320, 88);
  {
    let label: string;
    let value: string;
    let sub: string | null = null;
    const rrrF = m.facts.find((f) => f.key === 'rrr');
    if (m.target != null && m.banner) {
      label = `TARGET ${m.target}`;
      value = m.banner.toUpperCase();
      sub = rrrF ? `RRR ${rrrF.value}` : null;
    } else {
      const rf = rotFactC(m);
      if (rf) {
        label = rf.label.toUpperCase();
        value = rf.value.toUpperCase();
      } else if (m.strip.length) {
        label = 'LIVE';
        value = (m.strip[0]?.text ?? '').toUpperCase();
      } else {
        label = 'MATCH';
        value = `${m.team.short.toUpperCase()} v ${m.opponent.toUpperCase()}`;
      }
    }
    ctx.font = font(900, 11, true);
    ctx.fillStyle = yellow;
    ctx.fillText(fitText(ctx, label, 170), 564, 574);
    if (sub) {
      ctx.font = font(800, 11, true);
      ctx.fillStyle = magenta;
      ctx.fillText(fitText(ctx, sub, 110), 564 + ctx.measureText(fitText(ctx, label, 170)).width + 10, 574);
    }
    let vs = 38;
    ctx.font = font(900, vs, true);
    while (vs > 18 && ctx.measureText(value).width > 288) {
      vs -= 1.5;
      ctx.font = font(900, vs, true);
    }
    ctx.fillStyle = magenta;
    ctx.fillText(fitText(ctx, value, 288), 566, 619);
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText(fitText(ctx, value, 288), 564, 617);
  }
  synthCellC(ctx, 879, 544, 176, 88);
  ctx.font = font(900, 15, true);
  ctx.fillStyle = '#FFFFFF';
  ctx.fillText(fitText(ctx, m.opponentName.toUpperCase(), 148), 893, 584);
  ctx.font = font(700, 12, true);
  ctx.fillStyle = p.muted;
  ctx.fillText(m.opponentScore != null ? `${m.opponentScore} (${m.opponentOvers ?? ''})` : 'YET TO BAT', 893, 606);
  synthCellC(ctx, 1066, 544, 86, 88);
  disc3dC(ctx, 1109, 588, 31, oc, m.opponent);
  // Bottom row panels: batters | bowler.
  synthCellC(ctx, 58, 643, 640, 56);
  m.batters.forEach((b, i) => {
    const y = 668 + i * 24;
    ctx.font = font(b.onStrike ? 900 : 600, 16.5, true);
    ctx.fillStyle = '#FFFFFF';
    const nm = b.name.toUpperCase() + (b.onStrike ? ' *' : '');
    ctx.fillText(fitText(ctx, nm, 400), 74, y);
    ctx.font = font(600, 12.5, true);
    ctx.fillStyle = p.muted;
    ctx.textAlign = 'right';
    ctx.fillText(`(${b.balls})`, 682, y);
    const bw = ctx.measureText(`(${b.balls})`).width;
    ctx.font = font(900, 17.5, true);
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText(String(b.runs), 682 - bw - 8, y);
    ctx.textAlign = 'left';
  });
  synthCellC(ctx, 709, 643, 511, 56);
  ctx.font = font(900, 9, true);
  ctx.fillStyle = yellow;
  ctx.fillText('BOWLING', 725, 662);
  ctx.font = font(800, 16.5, true);
  ctx.fillStyle = '#FFFFFF';
  const bn = (m.bowler?.name ?? m.opponentName).toUpperCase();
  ctx.fillText(fitText(ctx, bn, 300), 725, 686);
  if (m.bowler) {
    const bw2 = ctx.measureText(fitText(ctx, bn, 300)).width;
    ctx.font = font(900, 15.5, true);
    ctx.fillStyle = magenta;
    ctx.fillText(m.bowler.figures, 725 + bw2 + 10, 686);
  }
  m.chips.slice(-6).forEach((c, i) => {
    ballDiscC(ctx, c, 1020 + i * 20, 678, 8.5, p);
  });
}

/** A neobrutalist block (canvas): a candy fill in a thick black
 * border with a hard offset shadow. */
function neoBlockC(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, fillColour: string): void {
  ctx.fillStyle = '#111111';
  ctx.fillRect(x + 4, y + 4, w, h);
  ctx.fillStyle = fillColour;
  ctx.fillRect(x, y, w, h);
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = '#111111';
  ctx.strokeRect(x, y, w, h);
}

/** Neobrutalism, mirroring drawNeobrutal in ScorePainter.kt. */
function drawNeobrutal(ctx: CanvasRenderingContext2D, m: ScoreModel, logo?: CanvasImageSource | null): void {
  const p = m.palette;
  const black = '#111111';
  const tc = broadcastColour(m.team.colour);
  const oc = broadcastColour(m.opponentColour);
  // The cream body with its thick black border.
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.43)';
  ctx.shadowBlur = 16;
  ctx.shadowOffsetY = 8;
  ctx.fillStyle = p.bg;
  ctx.fillRect(46, 532, 1188, 176);
  ctx.restore();
  ctx.lineWidth = 3;
  ctx.strokeStyle = black;
  ctx.strokeRect(46, 532, 1188, 176);
  // Top row blocks: badge | score | fact | fielding | badge.
  neoBlockC(ctx, 58, 544, 86, 88, tc);
  disc3dC(ctx, 101, 588, 31, m.team.colour, m.team.short, logo);
  if (m.event) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(157, 544, 380, 88);
    ctx.clip();
    flipZoneC(ctx, 157, 544, 380, 88, m.event);
    ctx.restore();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = black;
    ctx.strokeRect(157, 544, 380, 88);
  } else {
    neoBlockC(ctx, 157, 544, 380, 88, '#FFDC58');
    ctx.font = font(900, 12);
    ctx.fillStyle = black;
    ctx.fillText(fitText(ctx, m.team.name.toUpperCase(), 340), 172, 574);
    ctx.font = font(900, 47);
    const st = slashScore(m);
    ctx.fillText(st, 172, 618);
    const sw = ctx.measureText(st).width;
    ctx.font = font(800, 14);
    ctx.fillStyle = p.muted;
    ctx.fillText(`${m.overs.split(' / ')[0]} OV`, 172 + sw + 8, 618);
  }
  // The fact block.
  neoBlockC(ctx, 548, 544, 320, 88, '#7FDBFF');
  {
    let label: string;
    let value: string;
    let sub: string | null = null;
    const rrrF = m.facts.find((f) => f.key === 'rrr');
    if (m.target != null && m.banner) {
      label = `TARGET ${m.target}`;
      value = m.banner.toUpperCase();
      sub = rrrF ? `RRR ${rrrF.value}` : null;
    } else {
      const rf = rotFactC(m);
      if (rf) {
        label = rf.label.toUpperCase();
        value = rf.value.toUpperCase();
      } else if (m.strip.length) {
        label = 'LIVE';
        value = (m.strip[0]?.text ?? '').toUpperCase();
      } else {
        label = 'MATCH';
        value = `${m.team.short.toUpperCase()} v ${m.opponent.toUpperCase()}`;
      }
    }
    ctx.font = font(900, 11);
    ctx.fillStyle = black;
    ctx.fillText(fitText(ctx, label, 170), 563, 574);
    if (sub) {
      ctx.font = font(800, 11);
      ctx.fillStyle = p.muted;
      ctx.fillText(fitText(ctx, sub, 110), 563 + ctx.measureText(fitText(ctx, label, 170)).width + 10, 574);
    }
    let vs = 38;
    ctx.font = font(900, vs);
    while (vs > 18 && ctx.measureText(value).width > 288) {
      vs -= 1.5;
      ctx.font = font(900, vs);
    }
    ctx.fillStyle = black;
    ctx.fillText(fitText(ctx, value, 288), 563, 617);
  }
  neoBlockC(ctx, 879, 544, 176, 88, '#B1F1CC');
  ctx.font = font(900, 15);
  ctx.fillStyle = black;
  ctx.fillText(fitText(ctx, m.opponentName.toUpperCase(), 148), 892, 584);
  ctx.font = font(700, 12);
  ctx.fillStyle = p.muted;
  ctx.fillText(m.opponentScore != null ? `${m.opponentScore} (${m.opponentOvers ?? ''})` : 'YET TO BAT', 892, 606);
  neoBlockC(ctx, 1066, 544, 86, 88, oc);
  disc3dC(ctx, 1109, 588, 31, oc, m.opponent);
  // Bottom row blocks: batters | bowler.
  neoBlockC(ctx, 58, 643, 640, 56, '#FFFFFF');
  m.batters.forEach((b, i) => {
    const y = 668 + i * 24;
    ctx.font = font(b.onStrike ? 900 : 600, 16.5);
    ctx.fillStyle = black;
    const nm = b.name.toUpperCase() + (b.onStrike ? ' *' : '');
    ctx.fillText(fitText(ctx, nm, 400), 72, y);
    ctx.font = font(700, 12.5);
    ctx.fillStyle = p.muted;
    ctx.textAlign = 'right';
    ctx.fillText(`(${b.balls})`, 684, y);
    const bw = ctx.measureText(`(${b.balls})`).width;
    ctx.font = font(900, 17.5);
    ctx.fillStyle = black;
    ctx.fillText(String(b.runs), 684 - bw - 8, y);
    ctx.textAlign = 'left';
  });
  neoBlockC(ctx, 709, 643, 511, 56, '#FF90E8');
  ctx.font = font(900, 9);
  ctx.fillStyle = black;
  ctx.fillText('BOWLING', 723, 662);
  ctx.font = font(800, 16.5);
  const bn = (m.bowler?.name ?? m.opponentName).toUpperCase();
  ctx.fillText(fitText(ctx, bn, 300), 723, 686);
  if (m.bowler) {
    const bw2 = ctx.measureText(fitText(ctx, bn, 300)).width;
    ctx.font = font(900, 15.5);
    ctx.fillText(m.bowler.figures, 723 + bw2 + 10, 686);
  }
  m.chips.slice(-6).forEach((c, i) => {
    ballDiscC(ctx, c, 1020 + i * 20, 678, 8.5, p);
  });
}

/** A glass-neon panel (canvas): barely-there glass, neon outline. */
function glassNeonCellC(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, edge: string): void {
  rounded(ctx, x, y, w, h, 14);
  ctx.fillStyle = 'rgba(255,255,255,0.07)';
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = edge;
  ctx.stroke();
}

/** Glass Neon, mirroring drawGlassNeon in ScorePainter.kt. */
function drawGlassNeon(ctx: CanvasRenderingContext2D, m: ScoreModel, logo?: CanvasImageSource | null): void {
  const p = m.palette;
  const cyan = '#00F5FF';
  const magenta = '#FF00E5';
  const green = '#7CFF4F';
  const violet = '#BF00FF';
  const yellow = '#FFD319';
  const tc = broadcastColour(m.team.colour);
  const oc = broadcastColour(m.opponentColour);
  // The barely-there glass body.
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.43)';
  ctx.shadowBlur = 16;
  ctx.shadowOffsetY = 8;
  rounded(ctx, 46, 532, 1188, 176, 16);
  ctx.fillStyle = 'rgba(10,10,20,0.42)';
  ctx.fill();
  ctx.restore();
  ctx.lineWidth = 1;
  ctx.strokeStyle = 'rgba(255,255,255,0.35)';
  ctx.stroke();
  // Top row panels: badge | score | fact | fielding | badge.
  glassNeonCellC(ctx, 58, 544, 86, 88, tc);
  disc3dC(ctx, 101, 588, 31, m.team.colour, m.team.short, logo);
  if (m.event) {
    ctx.save();
    rounded(ctx, 157, 544, 380, 88, 14);
    ctx.clip();
    flipZoneC(ctx, 157, 544, 380, 88, m.event);
    ctx.restore();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = cyan;
    ctx.stroke();
  } else {
    glassNeonCellC(ctx, 157, 544, 380, 88, cyan);
    ctx.save();
    ctx.shadowColor = 'rgba(0,245,255,0.8)';
    ctx.shadowBlur = 7;
    ctx.font = font(900, 12);
    ctx.fillStyle = cyan;
    ctx.fillText(fitText(ctx, m.team.name.toUpperCase(), 340), 173, 574);
    ctx.shadowBlur = 9;
    ctx.shadowColor = 'rgba(0,245,255,0.85)';
    ctx.font = font(900, 45);
    ctx.fillStyle = '#FFFFFF';
    const st = slashScore(m);
    ctx.fillText(st, 173, 617);
    ctx.restore();
    const sw = ctx.measureText(st).width;
    ctx.font = font(800, 14);
    ctx.fillStyle = p.muted;
    ctx.fillText(`${m.overs.split(' / ')[0]} OV`, 173 + sw + 8, 617);
  }
  // The fact panel.
  glassNeonCellC(ctx, 548, 544, 320, 88, magenta);
  {
    let label: string;
    let value: string;
    let sub: string | null = null;
    const rrrF = m.facts.find((f) => f.key === 'rrr');
    if (m.target != null && m.banner) {
      label = `TARGET ${m.target}`;
      value = m.banner.toUpperCase();
      sub = rrrF ? `RRR ${rrrF.value}` : null;
    } else {
      const rf = rotFactC(m);
      if (rf) {
        label = rf.label.toUpperCase();
        value = rf.value.toUpperCase();
      } else if (m.strip.length) {
        label = 'LIVE';
        value = (m.strip[0]?.text ?? '').toUpperCase();
      } else {
        label = 'MATCH';
        value = `${m.team.short.toUpperCase()} v ${m.opponent.toUpperCase()}`;
      }
    }
    ctx.save();
    ctx.shadowColor = 'rgba(255,0,229,0.8)';
    ctx.shadowBlur = 7;
    ctx.font = font(900, 11);
    ctx.fillStyle = magenta;
    ctx.fillText(fitText(ctx, label, 170), 564, 574);
    ctx.restore();
    if (sub) {
      ctx.font = font(800, 11);
      ctx.fillStyle = yellow;
      ctx.fillText(fitText(ctx, sub, 110), 564 + ctx.measureText(fitText(ctx, label, 170)).width + 10, 574);
    }
    let vs = 38;
    ctx.font = font(900, vs);
    while (vs > 18 && ctx.measureText(value).width > 288) {
      vs -= 1.5;
      ctx.font = font(900, vs);
    }
    ctx.save();
    ctx.shadowColor = 'rgba(255,0,229,0.75)';
    ctx.shadowBlur = 8;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText(fitText(ctx, value, 288), 564, 617);
    ctx.restore();
  }
  glassNeonCellC(ctx, 879, 544, 176, 88, yellow);
  ctx.font = font(900, 15);
  ctx.fillStyle = '#FFFFFF';
  ctx.fillText(fitText(ctx, m.opponentName.toUpperCase(), 148), 893, 584);
  ctx.font = font(700, 12);
  ctx.fillStyle = p.muted;
  ctx.fillText(m.opponentScore != null ? `${m.opponentScore} (${m.opponentOvers ?? ''})` : 'YET TO BAT', 893, 606);
  glassNeonCellC(ctx, 1066, 544, 86, 88, oc);
  disc3dC(ctx, 1109, 588, 31, oc, m.opponent);
  // Bottom row panels: batters | bowler.
  glassNeonCellC(ctx, 58, 643, 640, 56, green);
  m.batters.forEach((b, i) => {
    const y = 668 + i * 24;
    ctx.font = font(b.onStrike ? 900 : 600, 16.5);
    ctx.fillStyle = '#FFFFFF';
    const nm = b.name.toUpperCase() + (b.onStrike ? ' *' : '');
    ctx.fillText(fitText(ctx, nm, 400), 74, y);
    ctx.font = font(600, 12.5);
    ctx.fillStyle = p.muted;
    ctx.textAlign = 'right';
    ctx.fillText(`(${b.balls})`, 682, y);
    const bw = ctx.measureText(`(${b.balls})`).width;
    ctx.font = font(900, 17.5);
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText(String(b.runs), 682 - bw - 8, y);
    ctx.textAlign = 'left';
  });
  glassNeonCellC(ctx, 709, 643, 511, 56, violet);
  ctx.font = font(900, 9);
  ctx.fillStyle = violet;
  ctx.fillText('BOWLING', 725, 662);
  ctx.font = font(800, 16.5);
  ctx.fillStyle = '#FFFFFF';
  const bn = (m.bowler?.name ?? m.opponentName).toUpperCase();
  ctx.fillText(fitText(ctx, bn, 300), 725, 686);
  if (m.bowler) {
    const bw2 = ctx.measureText(fitText(ctx, bn, 300)).width;
    ctx.font = font(900, 15.5);
    ctx.fillStyle = violet;
    ctx.fillText(m.bowler.figures, 725 + bw2 + 10, 686);
  }
  m.chips.slice(-6).forEach((c, i) => {
    ballDiscC(ctx, c, 1020 + i * 20, 678, 8.5, p);
  });
}

/** An editorial panel (canvas): white paper in a black double rule. */
function editorialCellC(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, ink: string): void {
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.22)';
  ctx.shadowBlur = 5;
  ctx.shadowOffsetY = 3;
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(x, y, w, h);
  ctx.restore();
  ctx.lineWidth = 2;
  ctx.strokeStyle = ink;
  ctx.strokeRect(x, y, w, h);
  ctx.lineWidth = 0.75;
  ctx.strokeStyle = 'rgba(20,19,16,0.55)';
  ctx.strokeRect(x + 2.5, y + 2.5, w - 5, h - 5);
}

/** Editorial, mirroring drawEditorial in ScorePainter.kt. */
function drawEditorial(ctx: CanvasRenderingContext2D, m: ScoreModel, logo?: CanvasImageSource | null): void {
  const p = m.palette;
  const ink = '#141310';
  const red = '#B03A2E';
  const oc = broadcastColour(m.opponentColour);
  // The newsprint body with masthead rules.
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.43)';
  ctx.shadowBlur = 16;
  ctx.shadowOffsetY = 8;
  ctx.fillStyle = p.bg;
  ctx.fillRect(46, 532, 1188, 176);
  ctx.restore();
  ctx.fillStyle = ink;
  ctx.fillRect(46, 532, 1188, 3);
  ctx.fillRect(46, 537, 1188, 1);
  ctx.fillRect(46, 705, 1188, 3);
  ctx.fillRect(46, 702, 1188, 1);
  // Top row panels: badge | score | fact | fielding | badge.
  editorialCellC(ctx, 58, 544, 86, 88, ink);
  disc3dC(ctx, 101, 588, 31, m.team.colour, m.team.short, logo);
  if (m.event) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(157, 544, 380, 88);
    ctx.clip();
    flipZoneC(ctx, 157, 544, 380, 88, m.event);
    ctx.restore();
    ctx.lineWidth = 2;
    ctx.strokeStyle = ink;
    ctx.strokeRect(157, 544, 380, 88);
  } else {
    editorialCellC(ctx, 157, 544, 380, 88, ink);
    ctx.font = font(900, 12.5);
    ctx.fillStyle = red;
    ctx.fillText(fitText(ctx, m.team.name.toUpperCase(), 300), 173, 574);
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.16)';
    ctx.shadowBlur = 2;
    ctx.shadowOffsetY = 2;
    ctx.font = font(900, 47);
    ctx.fillStyle = ink;
    const st = slashScore(m);
    ctx.fillText(st, 173, 618);
    ctx.restore();
    const sw = ctx.measureText(st).width;
    ctx.font = font(700, 13.5);
    ctx.fillStyle = p.muted;
    ctx.fillText(`· ${m.overs.split(' / ')[0]} overs`, 173 + sw + 8, 618);
  }
  // The fact panel.
  editorialCellC(ctx, 548, 544, 320, 88, ink);
  {
    let label: string;
    let value: string;
    let sub: string | null = null;
    const rrrF = m.facts.find((f) => f.key === 'rrr');
    if (m.target != null && m.banner) {
      label = `TARGET ${m.target}`;
      value = m.banner.toUpperCase();
      sub = rrrF ? `RRR ${rrrF.value}` : null;
    } else {
      const rf = rotFactC(m);
      if (rf) {
        label = rf.label.toUpperCase();
        value = rf.value.toUpperCase();
      } else if (m.strip.length) {
        label = 'LIVE';
        value = (m.strip[0]?.text ?? '').toUpperCase();
      } else {
        label = 'MATCH';
        value = `${m.team.short.toUpperCase()} v ${m.opponent.toUpperCase()}`;
      }
    }
    ctx.font = font(900, 11);
    ctx.fillStyle = red;
    ctx.fillText(fitText(ctx, label, 170), 564, 574);
    if (sub) {
      ctx.font = font(700, 11);
      ctx.fillStyle = p.muted;
      ctx.fillText(fitText(ctx, sub, 110), 564 + ctx.measureText(fitText(ctx, label, 170)).width + 10, 574);
    }
    let vs = 37;
    ctx.font = font(900, vs);
    while (vs > 17 && ctx.measureText(value).width > 288) {
      vs -= 1.5;
      ctx.font = font(900, vs);
    }
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.13)';
    ctx.shadowBlur = 2;
    ctx.shadowOffsetY = 2;
    ctx.fillStyle = ink;
    ctx.fillText(fitText(ctx, value, 288), 564, 617);
    ctx.restore();
  }
  editorialCellC(ctx, 879, 544, 176, 88, ink);
  ctx.font = font(900, 15);
  ctx.fillStyle = ink;
  ctx.fillText(fitText(ctx, m.opponentName.toUpperCase(), 148), 893, 584);
  ctx.font = font(700, 12);
  ctx.fillStyle = p.muted;
  ctx.fillText(m.opponentScore != null ? `${m.opponentScore} (${m.opponentOvers ?? ''})` : 'YET TO BAT', 893, 606);
  editorialCellC(ctx, 1066, 544, 86, 88, ink);
  disc3dC(ctx, 1109, 588, 31, oc, m.opponent);
  // Bottom row panels: batters | bowler.
  editorialCellC(ctx, 58, 643, 640, 56, ink);
  m.batters.forEach((b, i) => {
    const y = 668 + i * 24;
    ctx.font = font(b.onStrike ? 900 : 600, 16.5);
    ctx.fillStyle = ink;
    const nm = b.name.toUpperCase() + (b.onStrike ? ' *' : '');
    ctx.fillText(fitText(ctx, nm, 400), 74, y);
    ctx.font = font(600, 12.5);
    ctx.fillStyle = p.muted;
    ctx.textAlign = 'right';
    ctx.fillText(`(${b.balls})`, 682, y);
    const bw = ctx.measureText(`(${b.balls})`).width;
    ctx.font = font(900, 17.5);
    ctx.fillStyle = ink;
    ctx.fillText(String(b.runs), 682 - bw - 8, y);
    ctx.textAlign = 'left';
  });
  editorialCellC(ctx, 709, 643, 511, 56, ink);
  ctx.font = font(900, 9);
  ctx.fillStyle = red;
  ctx.fillText('BOWLING', 725, 662);
  ctx.font = font(800, 16.5);
  ctx.fillStyle = ink;
  const bn = (m.bowler?.name ?? m.opponentName).toUpperCase();
  ctx.fillText(fitText(ctx, bn, 300), 725, 686);
  if (m.bowler) {
    const bw2 = ctx.measureText(fitText(ctx, bn, 300)).width;
    ctx.font = font(900, 15.5);
    ctx.fillText(m.bowler.figures, 725 + bw2 + 10, 686);
  }
  m.chips.slice(-6).forEach((c, i) => {
    ballDiscC(ctx, c, 1020 + i * 20, 678, 8.5, p);
  });
}

/** A retro broadcast block (canvas): a bold primary fill with a
 * thick white keyline. */
function retroBlockC(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, fillColour: string): void {
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.45)';
  ctx.shadowBlur = 6;
  ctx.shadowOffsetY = 4;
  rounded(ctx, x, y, w, h, 4);
  ctx.fillStyle = fillColour;
  ctx.fill();
  ctx.restore();
  ctx.lineWidth = 2;
  ctx.strokeStyle = '#FFFFFF';
  ctx.stroke();
}

/** Retro Sports Broadcast, mirroring drawRetroBroadcast in
 * ScorePainter.kt. */
function drawRetroBroadcast(ctx: CanvasRenderingContext2D, m: ScoreModel, logo?: CanvasImageSource | null): void {
  const p = m.palette;
  const royal = '#1447C8';
  const red = '#D7263D';
  const yellow = '#FFD23F';
  const navyText = '#101E3C';
  const grey = '#5A6E99';
  const tc = broadcastColour(m.team.colour);
  const oc = broadcastColour(m.opponentColour);
  // The navy body + the rainbow band.
  const g = ctx.createLinearGradient(0, 532, 0, 708);
  g.addColorStop(0, p.panel);
  g.addColorStop(1, p.bg);
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.5)';
  ctx.shadowBlur = 18;
  ctx.shadowOffsetY = 9;
  rounded(ctx, 46, 532, 1188, 176, 6);
  ctx.fillStyle = g;
  ctx.fill();
  ctx.restore();
  ctx.fillStyle = royal;
  ctx.fillRect(52, 538, 1176, 3);
  ctx.fillStyle = red;
  ctx.fillRect(52, 541, 1176, 3);
  ctx.fillStyle = yellow;
  ctx.fillRect(52, 544, 1176, 3);
  // Top row blocks: badge | score | fact | fielding | badge.
  retroBlockC(ctx, 58, 550, 86, 82, tc);
  disc3dC(ctx, 101, 591, 29, m.team.colour, m.team.short, logo);
  if (m.event) {
    ctx.save();
    rounded(ctx, 157, 550, 380, 82, 4);
    ctx.clip();
    flipZoneC(ctx, 157, 550, 380, 82, m.event);
    ctx.restore();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#FFFFFF';
    ctx.stroke();
  } else {
    retroBlockC(ctx, 157, 550, 380, 82, royal);
    ctx.font = font(900, 12, true);
    ctx.fillStyle = yellow;
    ctx.fillText(fitText(ctx, m.team.name.toUpperCase(), 340), 173, 578);
    ctx.save();
    ctx.shadowColor = '#0A2463';
    ctx.shadowBlur = 0;
    ctx.shadowOffsetX = 2.5;
    ctx.shadowOffsetY = 3;
    ctx.font = font(900, 46, true);
    ctx.fillStyle = '#FFFFFF';
    const st = slashScore(m);
    ctx.fillText(st, 173, 620);
    ctx.restore();
    const sw = ctx.measureText(st).width;
    ctx.font = font(800, 14, true);
    ctx.fillStyle = '#B9C8E8';
    ctx.fillText(`${m.overs.split(' / ')[0]} OV`, 173 + sw + 8, 620);
  }
  // The fact block.
  retroBlockC(ctx, 548, 550, 320, 82, red);
  {
    let label: string;
    let value: string;
    let sub: string | null = null;
    const rrrF = m.facts.find((f) => f.key === 'rrr');
    if (m.target != null && m.banner) {
      label = `TARGET ${m.target}`;
      value = m.banner.toUpperCase();
      sub = rrrF ? `RRR ${rrrF.value}` : null;
    } else {
      const rf = rotFactC(m);
      if (rf) {
        label = rf.label.toUpperCase();
        value = rf.value.toUpperCase();
      } else if (m.strip.length) {
        label = 'LIVE';
        value = (m.strip[0]?.text ?? '').toUpperCase();
      } else {
        label = 'MATCH';
        value = `${m.team.short.toUpperCase()} v ${m.opponent.toUpperCase()}`;
      }
    }
    ctx.font = font(900, 11, true);
    ctx.fillStyle = yellow;
    ctx.fillText(fitText(ctx, label, 170), 564, 578);
    if (sub) {
      ctx.font = font(800, 11, true);
      ctx.fillStyle = '#FFFFFF';
      ctx.fillText(fitText(ctx, sub, 110), 564 + ctx.measureText(fitText(ctx, label, 170)).width + 10, 578);
    }
    let vs = 38;
    ctx.font = font(900, vs, true);
    while (vs > 18 && ctx.measureText(value).width > 288) {
      vs -= 1.5;
      ctx.font = font(900, vs, true);
    }
    ctx.save();
    ctx.shadowColor = 'rgba(10,36,99,0.65)';
    ctx.shadowBlur = 0;
    ctx.shadowOffsetX = 2;
    ctx.shadowOffsetY = 2.5;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText(fitText(ctx, value, 288), 564, 619);
    ctx.restore();
  }
  retroBlockC(ctx, 879, 550, 176, 82, '#FFFFFF');
  ctx.font = font(900, 15, true);
  ctx.fillStyle = royal;
  ctx.fillText(fitText(ctx, m.opponentName.toUpperCase(), 148), 893, 586);
  ctx.font = font(700, 12, true);
  ctx.fillStyle = grey;
  ctx.fillText(m.opponentScore != null ? `${m.opponentScore} (${m.opponentOvers ?? ''})` : 'YET TO BAT', 893, 608);
  retroBlockC(ctx, 1066, 550, 86, 82, oc);
  disc3dC(ctx, 1109, 591, 29, oc, m.opponent);
  // Bottom row blocks: batters | bowler.
  retroBlockC(ctx, 58, 643, 640, 56, '#FFFFFF');
  m.batters.forEach((b, i) => {
    const y = 668 + i * 24;
    ctx.font = font(b.onStrike ? 900 : 600, 16.5, true);
    ctx.fillStyle = royal;
    const nm = b.name.toUpperCase() + (b.onStrike ? ' *' : '');
    ctx.fillText(fitText(ctx, nm, 400), 74, y);
    ctx.font = font(700, 12.5, true);
    ctx.fillStyle = grey;
    ctx.textAlign = 'right';
    ctx.fillText(`(${b.balls})`, 682, y);
    const bw = ctx.measureText(`(${b.balls})`).width;
    ctx.font = font(900, 17.5, true);
    ctx.fillStyle = navyText;
    ctx.fillText(String(b.runs), 682 - bw - 8, y);
    ctx.textAlign = 'left';
  });
  retroBlockC(ctx, 709, 643, 511, 56, yellow);
  ctx.font = font(900, 9, true);
  ctx.fillStyle = navyText;
  ctx.fillText('BOWLING', 725, 662);
  ctx.font = font(900, 16.5, true);
  const bn = (m.bowler?.name ?? m.opponentName).toUpperCase();
  ctx.fillText(fitText(ctx, bn, 300), 725, 686);
  if (m.bowler) {
    const bw2 = ctx.measureText(fitText(ctx, bn, 300)).width;
    ctx.font = font(900, 15.5, true);
    ctx.fillText(m.bowler.figures, 725 + bw2 + 10, 686);
  }
  m.chips.slice(-6).forEach((c, i) => {
    ballDiscC(ctx, c, 1020 + i * 20, 678, 8.5, p);
  });
}

/** A modern broadcast panel (canvas): charcoal glass with a lit top
 * edge and a coloured underline. */
function modernCellC(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, line: string): void {
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.5)';
  ctx.shadowBlur = 7;
  ctx.shadowOffsetY = 4;
  rounded(ctx, x, y, w, h, 6);
  ctx.fillStyle = 'rgba(26,32,39,0.94)';
  ctx.fill();
  ctx.restore();
  ctx.fillStyle = 'rgba(255,255,255,0.22)';
  ctx.fillRect(x + 6, y, w - 12, 1);
  ctx.fillStyle = line;
  ctx.fillRect(x + 6, y + h - 3, w - 12, 3);
}

/** A skewed accent tab (canvas) down a panel's left edge. */
function modernTabC(ctx: CanvasRenderingContext2D, x: number, y: number, h: number, colour: string): void {
  ctx.beginPath();
  ctx.moveTo(x + 7, y);
  ctx.lineTo(x + 16, y);
  ctx.lineTo(x + 9, y + h);
  ctx.lineTo(x, y + h);
  ctx.closePath();
  ctx.fillStyle = colour;
  ctx.fill();
}

/** Modern Sports Broadcast, mirroring drawModernBroadcast in
 * ScorePainter.kt. */
function drawModernBroadcast(ctx: CanvasRenderingContext2D, m: ScoreModel, logo?: CanvasImageSource | null): void {
  const p = m.palette;
  const accent = '#FF4D2E';
  const amber = '#FFB03A';
  const tc = broadcastColour(m.team.colour);
  const oc = broadcastColour(m.opponentColour);
  // The charcoal body + the gradient hairline.
  const g = ctx.createLinearGradient(0, 532, 0, 708);
  g.addColorStop(0, p.panel);
  g.addColorStop(1, p.bg);
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.5)';
  ctx.shadowBlur = 18;
  ctx.shadowOffsetY = 9;
  rounded(ctx, 46, 532, 1188, 176, 8);
  ctx.fillStyle = g;
  ctx.fill();
  ctx.restore();
  const hg = ctx.createLinearGradient(46, 0, 1234, 0);
  hg.addColorStop(0, tc);
  hg.addColorStop(0.55, accent);
  hg.addColorStop(1, 'rgba(255,77,46,0)');
  ctx.fillStyle = hg;
  ctx.fillRect(46, 532, 1188, 2.5);
  // Top row panels: badge | score | fact | fielding | badge.
  modernCellC(ctx, 58, 544, 86, 88, tc);
  disc3dC(ctx, 101, 588, 31, m.team.colour, m.team.short, logo);
  if (m.event) {
    ctx.save();
    rounded(ctx, 157, 544, 380, 88, 6);
    ctx.clip();
    flipZoneC(ctx, 157, 544, 380, 88, m.event);
    ctx.restore();
  } else {
    modernCellC(ctx, 157, 544, 380, 88, tc);
    modernTabC(ctx, 155, 544, 88, tc);
    ctx.font = font(900, 12);
    ctx.fillStyle = tc;
    ctx.fillText(fitText(ctx, m.team.name.toUpperCase(), 320), 175, 574);
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.4)';
    ctx.shadowBlur = 3;
    ctx.shadowOffsetY = 2;
    ctx.font = font(900, 46);
    ctx.fillStyle = '#FFFFFF';
    const st = slashScore(m);
    ctx.fillText(st, 175, 617);
    ctx.restore();
    const sw = ctx.measureText(st).width;
    ctx.font = font(800, 14);
    ctx.fillStyle = p.muted;
    ctx.fillText(`${m.overs.split(' / ')[0]} OV`, 175 + sw + 8, 617);
  }
  // The fact panel.
  modernCellC(ctx, 548, 544, 320, 88, accent);
  {
    let label: string;
    let value: string;
    let sub: string | null = null;
    const rrrF = m.facts.find((f) => f.key === 'rrr');
    if (m.target != null && m.banner) {
      label = `TARGET ${m.target}`;
      value = m.banner.toUpperCase();
      sub = rrrF ? `RRR ${rrrF.value}` : null;
    } else {
      const rf = rotFactC(m);
      if (rf) {
        label = rf.label.toUpperCase();
        value = rf.value.toUpperCase();
      } else if (m.strip.length) {
        label = 'LIVE';
        value = (m.strip[0]?.text ?? '').toUpperCase();
      } else {
        label = 'MATCH';
        value = `${m.team.short.toUpperCase()} v ${m.opponent.toUpperCase()}`;
      }
    }
    ctx.font = font(900, 11);
    ctx.fillStyle = accent;
    ctx.fillText(fitText(ctx, label, 170), 564, 574);
    if (sub) {
      ctx.font = font(800, 11);
      ctx.fillStyle = amber;
      ctx.fillText(fitText(ctx, sub, 110), 564 + ctx.measureText(fitText(ctx, label, 170)).width + 10, 574);
    }
    let vs = 38;
    ctx.font = font(900, vs);
    while (vs > 18 && ctx.measureText(value).width > 288) {
      vs -= 1.5;
      ctx.font = font(900, vs);
    }
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.4)';
    ctx.shadowBlur = 3;
    ctx.shadowOffsetY = 2;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText(fitText(ctx, value, 288), 564, 617);
    ctx.restore();
  }
  modernCellC(ctx, 879, 544, 176, 88, oc);
  ctx.font = font(900, 15);
  ctx.fillStyle = '#FFFFFF';
  ctx.fillText(fitText(ctx, m.opponentName.toUpperCase(), 148), 893, 584);
  ctx.font = font(700, 12);
  ctx.fillStyle = p.muted;
  ctx.fillText(m.opponentScore != null ? `${m.opponentScore} (${m.opponentOvers ?? ''})` : 'YET TO BAT', 893, 606);
  modernCellC(ctx, 1066, 544, 86, 88, oc);
  disc3dC(ctx, 1109, 588, 31, oc, m.opponent);
  // Bottom row panels: batters | bowler.
  modernCellC(ctx, 58, 643, 640, 56, tc);
  m.batters.forEach((b, i) => {
    const y = 668 + i * 24;
    ctx.font = font(b.onStrike ? 900 : 600, 16.5);
    ctx.fillStyle = '#FFFFFF';
    const nm = b.name.toUpperCase() + (b.onStrike ? ' *' : '');
    ctx.fillText(fitText(ctx, nm, 400), 74, y);
    ctx.font = font(600, 12.5);
    ctx.fillStyle = p.muted;
    ctx.textAlign = 'right';
    ctx.fillText(`(${b.balls})`, 682, y);
    const bw = ctx.measureText(`(${b.balls})`).width;
    ctx.font = font(900, 17.5);
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText(String(b.runs), 682 - bw - 8, y);
    ctx.textAlign = 'left';
  });
  modernCellC(ctx, 709, 643, 511, 56, oc);
  ctx.font = font(900, 9);
  ctx.fillStyle = oc;
  ctx.fillText('BOWLING', 725, 662);
  ctx.font = font(800, 16.5);
  ctx.fillStyle = '#FFFFFF';
  const bn = (m.bowler?.name ?? m.opponentName).toUpperCase();
  ctx.fillText(fitText(ctx, bn, 300), 725, 686);
  if (m.bowler) {
    const bw2 = ctx.measureText(fitText(ctx, bn, 300)).width;
    ctx.font = font(900, 15.5);
    ctx.fillStyle = oc;
    ctx.fillText(m.bowler.figures, 725 + bw2 + 10, 686);
  }
  m.chips.slice(-6).forEach((c, i) => {
    ballDiscC(ctx, c, 1020 + i * 20, 678, 8.5, p);
  });
}

/** An LED panel (canvas): near-black glass with a steel edge and
 * dot-matrix rows along its top and bottom. */
function ledCellC(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, dots?: string): void {
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.6)';
  ctx.shadowBlur = 7;
  ctx.shadowOffsetY = 4;
  rounded(ctx, x, y, w, h, 4);
  ctx.fillStyle = '#0B0F14';
  ctx.fill();
  ctx.restore();
  ctx.lineWidth = 1;
  ctx.strokeStyle = '#22303A';
  ctx.stroke();
  if (dots) {
    for (let i = 0; i < 30; i++) {
      const dx = x + 10 + (i * (w - 18)) / 29;
      ctx.beginPath();
      ctx.arc(dx, y + 5, 1.1, 0, Math.PI * 2);
      ctx.fillStyle = i % 5 === 2 ? dots : 'rgba(255,255,255,0.13)';
      ctx.globalAlpha = i % 5 === 2 ? 0.75 : 1;
      ctx.fill();
      ctx.beginPath();
      ctx.arc(dx, y + h - 5, 1.1, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
    }
  }
}

/** LED Stadium Display, mirroring drawLed in ScorePainter.kt. */
function drawLed(ctx: CanvasRenderingContext2D, m: ScoreModel, logo?: CanvasImageSource | null): void {
  const p = m.palette;
  const green = '#39FF6A';
  const amber = '#FFB300';
  const cyan = '#7DF9FF';
  const oc = broadcastColour(m.opponentColour);
  // The near-black body.
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.43)';
  ctx.shadowBlur = 16;
  ctx.shadowOffsetY = 8;
  rounded(ctx, 46, 532, 1188, 176, 6);
  ctx.fillStyle = p.bg;
  ctx.fill();
  ctx.restore();
  ctx.lineWidth = 1;
  ctx.strokeStyle = '#22303A';
  ctx.stroke();
  // Top row panels: badge | score | fact | fielding | badge.
  ledCellC(ctx, 58, 544, 86, 88);
  disc3dC(ctx, 101, 588, 31, m.team.colour, m.team.short, logo);
  if (m.event) {
    ctx.save();
    rounded(ctx, 157, 544, 380, 88, 4);
    ctx.clip();
    flipZoneC(ctx, 157, 544, 380, 88, m.event);
    ctx.restore();
    ctx.lineWidth = 1;
    ctx.strokeStyle = '#22303A';
    ctx.stroke();
  } else {
    ledCellC(ctx, 157, 544, 380, 88, green);
    ctx.save();
    ctx.shadowColor = 'rgba(57,255,106,0.8)';
    ctx.shadowBlur = 7;
    ctx.font = font(900, 12);
    ctx.fillStyle = green;
    ctx.fillText(fitText(ctx, m.team.name.toUpperCase(), 340), 173, 574);
    ctx.shadowBlur = 9;
    ctx.shadowColor = 'rgba(57,255,106,0.9)';
    ctx.font = font(900, 46);
    ctx.fillStyle = '#EFFFF2';
    const st = slashScore(m);
    ctx.fillText(st, 173, 617);
    ctx.restore();
    const sw = ctx.measureText(st).width;
    ctx.font = font(800, 14);
    ctx.fillStyle = p.muted;
    ctx.fillText(`${m.overs.split(' / ')[0]} OV`, 173 + sw + 8, 617);
  }
  // The fact panel.
  ledCellC(ctx, 548, 544, 320, 88, amber);
  {
    let label: string;
    let value: string;
    let sub: string | null = null;
    const rrrF = m.facts.find((f) => f.key === 'rrr');
    if (m.target != null && m.banner) {
      label = `TARGET ${m.target}`;
      value = m.banner.toUpperCase();
      sub = rrrF ? `RRR ${rrrF.value}` : null;
    } else {
      const rf = rotFactC(m);
      if (rf) {
        label = rf.label.toUpperCase();
        value = rf.value.toUpperCase();
      } else if (m.strip.length) {
        label = 'LIVE';
        value = (m.strip[0]?.text ?? '').toUpperCase();
      } else {
        label = 'MATCH';
        value = `${m.team.short.toUpperCase()} v ${m.opponent.toUpperCase()}`;
      }
    }
    ctx.save();
    ctx.shadowColor = 'rgba(255,179,0,0.8)';
    ctx.shadowBlur = 7;
    ctx.font = font(900, 11);
    ctx.fillStyle = amber;
    ctx.fillText(fitText(ctx, label, 170), 564, 574);
    ctx.restore();
    if (sub) {
      ctx.font = font(800, 11);
      ctx.fillStyle = green;
      ctx.fillText(fitText(ctx, sub, 110), 564 + ctx.measureText(fitText(ctx, label, 170)).width + 10, 574);
    }
    let vs = 38;
    ctx.font = font(900, vs);
    while (vs > 18 && ctx.measureText(value).width > 288) {
      vs -= 1.5;
      ctx.font = font(900, vs);
    }
    ctx.save();
    ctx.shadowColor = 'rgba(255,179,0,0.7)';
    ctx.shadowBlur = 8;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText(fitText(ctx, value, 288), 564, 617);
    ctx.restore();
  }
  ledCellC(ctx, 879, 544, 176, 88);
  ctx.font = font(900, 15);
  ctx.fillStyle = '#FFFFFF';
  ctx.fillText(fitText(ctx, m.opponentName.toUpperCase(), 148), 893, 584);
  ctx.font = font(700, 12);
  ctx.fillStyle = p.muted;
  ctx.fillText(m.opponentScore != null ? `${m.opponentScore} (${m.opponentOvers ?? ''})` : 'YET TO BAT', 893, 606);
  ledCellC(ctx, 1066, 544, 86, 88);
  disc3dC(ctx, 1109, 588, 31, oc, m.opponent);
  // Bottom row panels: batters | bowler.
  ledCellC(ctx, 58, 643, 640, 56);
  m.batters.forEach((b, i) => {
    const y = 668 + i * 24;
    ctx.save();
    ctx.shadowColor = 'rgba(125,249,255,0.45)';
    ctx.shadowBlur = 5;
    ctx.font = font(b.onStrike ? 900 : 600, 16.5);
    ctx.fillStyle = cyan;
    const nm = b.name.toUpperCase() + (b.onStrike ? ' *' : '');
    ctx.fillText(fitText(ctx, nm, 400), 74, y);
    ctx.restore();
    ctx.font = font(600, 12.5);
    ctx.fillStyle = p.muted;
    ctx.textAlign = 'right';
    ctx.fillText(`(${b.balls})`, 682, y);
    const bw = ctx.measureText(`(${b.balls})`).width;
    ctx.font = font(900, 17.5);
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText(String(b.runs), 682 - bw - 8, y);
    ctx.textAlign = 'left';
  });
  ledCellC(ctx, 709, 643, 511, 56);
  ctx.font = font(900, 9);
  ctx.fillStyle = amber;
  ctx.fillText('BOWLING', 725, 662);
  ctx.font = font(800, 16.5);
  ctx.fillStyle = cyan;
  const bn = (m.bowler?.name ?? m.opponentName).toUpperCase();
  ctx.fillText(fitText(ctx, bn, 300), 725, 686);
  if (m.bowler) {
    const bw2 = ctx.measureText(fitText(ctx, bn, 300)).width;
    ctx.font = font(900, 15.5);
    ctx.fillStyle = amber;
    ctx.fillText(m.bowler.figures, 725 + bw2 + 10, 686);
  }
  m.chips.slice(-6).forEach((c, i) => {
    ballDiscC(ctx, c, 1020 + i * 20, 678, 8.5, p);
  });
}

/** An Arrow end-cap (canvas): a pointed hexagon in the team's
 * colour with a glossy gradient, a gold edge and a bevel facet. */
function arrowCapC(ctx: CanvasRenderingContext2D, cx: number, side: number, colour: string): void {
  const tipX = cx + side * 98;
  const shoulderX = cx + side * 66;
  const farX = cx - side * 58;
  const g = ctx.createLinearGradient(0, 574, 0, 674);
  g.addColorStop(0, shadeHex(colour, 0.28));
  g.addColorStop(0.45, colour);
  g.addColorStop(1, shadeHex(colour, -0.3));
  ctx.beginPath();
  ctx.moveTo(tipX, 624);
  ctx.lineTo(shoulderX, 574);
  ctx.lineTo(farX, 574);
  ctx.lineTo(farX, 674);
  ctx.lineTo(shoulderX, 674);
  ctx.closePath();
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.47)';
  ctx.shadowBlur = 8;
  ctx.shadowOffsetY = 4;
  ctx.fillStyle = g;
  ctx.fill();
  ctx.restore();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = '#E3B341';
  ctx.stroke();
  const fx = cx + side * 50;
  ctx.beginPath();
  ctx.moveTo(cx + side * 84, 624);
  ctx.lineTo(fx, 588);
  ctx.lineTo(fx, 660);
  ctx.lineWidth = 1.2;
  ctx.strokeStyle = 'rgba(255,255,255,0.35)';
  ctx.stroke();
}

/** Arrow, mirroring drawArrow in ScorePainter.kt. */
function drawArrow(ctx: CanvasRenderingContext2D, m: ScoreModel, logo?: CanvasImageSource | null): void {
  const p = m.palette;
  const gold = '#E3B341';
  const tc = broadcastColour(m.team.colour);
  const oc = broadcastColour(m.opponentColour);
  // Facts for the rate cells and the hanging tab.
  const crrF = m.facts.find((f) => f.key === 'crr');
  const rrrF = m.facts.find((f) => f.key === 'rrr');
  const rf0 = rotFactC(m);
  const rf1obj = m.facts.filter((f) => !rf0 || f.label !== rf0.label || f.value !== rf0.value)[0];
  const rf1 = rf1obj ? { label: rf1obj.label, value: rf1obj.value } : null;
  const fallback: [string, string] = rf0
    ? [rf0.label.toUpperCase(), rf0.value.toUpperCase()]
    : m.strip.length
      ? ['LIVE', (m.strip[0]?.text ?? '').toUpperCase()]
      : ['MATCH', `${m.team.short.toUpperCase()} v ${m.opponent.toUpperCase()}`];
  const crrLabel = crrF ? 'CRR' : fallback[0];
  const crrValue = crrF ? crrF.value : fallback[1];
  const chase = m.target != null && rrrF != null;
  const fitFactC = m.facts.find((x) => x.key !== 'crr' && x.key !== 'rrr' && x.label.length <= 6 && x.value.length <= 7 && (!rf0 || x.label !== rf0.label));
  const rrrLabel = chase ? 'RRR' : fitFactC ? fitFactC.label.toUpperCase() : rf1 ? rf1.label.toUpperCase() : fallback[0];
  const rrrValue = chase ? (rrrF?.value ?? '') : fitFactC ? fitFactC.value.toUpperCase() : rf1 ? rf1.value.toUpperCase() : fallback[1];
  const hangText = m.target != null ? `TARGET ${m.target}` : `${fallback[0]}  ${fallback[1]}`;
  // The dark body between the caps.
  const g = ctx.createLinearGradient(0, 570, 0, 678);
  g.addColorStop(0, p.panel);
  g.addColorStop(1, p.bg);
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.43)';
  ctx.shadowBlur = 16;
  ctx.shadowOffsetY = 8;
  ctx.fillStyle = g;
  ctx.fillRect(120, 570, 1030, 108);
  ctx.restore();
  // Top light + gold pinstripe along the bottom.
  ctx.fillStyle = 'rgba(255,255,255,0.35)';
  ctx.fillRect(170, 570, 940, 1);
  const pg = ctx.createLinearGradient(170, 0, 1110, 0);
  pg.addColorStop(0, 'rgba(227,179,65,0)');
  pg.addColorStop(0.5, gold);
  pg.addColorStop(1, 'rgba(227,179,65,0)');
  ctx.fillStyle = pg;
  ctx.fillRect(170, 675.5, 940, 2.5);
  // The caps.
  arrowCapC(ctx, 112, -1, tc);
  arrowCapC(ctx, 1172, 1, oc);
  disc3dC(ctx, 112, 606, 21, m.team.colour, m.team.short, logo);
  ctx.font = font(900, 16);
  ctx.fillStyle = '#FFFFFF';
  ctx.textAlign = 'center';
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.45)';
  ctx.shadowBlur = 2;
  ctx.shadowOffsetY = 1.5;
  ctx.fillText(m.team.short.toUpperCase(), 112, 658);
  disc3dC(ctx, 1172, 606, 21, oc, m.opponent);
  ctx.fillText(m.opponent.toUpperCase(), 1172, 658);
  ctx.restore();
  ctx.textAlign = 'left';
  // The score block (flip zone).
  if (m.event) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(182, 574, 154, 100);
    ctx.clip();
    flipZoneC(ctx, 182, 574, 154, 100, m.event);
    ctx.restore();
  } else {
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.5)';
    ctx.shadowBlur = 3;
    ctx.shadowOffsetY = 2.5;
    ctx.font = font(900, 52);
    ctx.fillStyle = '#FFFFFF';
    const st = slashScore(m);
    ctx.fillText(st, 190, 626);
    ctx.restore();
    ctx.font = font(700, 14);
    ctx.fillStyle = p.muted;
    ctx.fillText(`${m.overs.split(' / ')[0]} Overs`, 190, 654);
  }
  // Gold dividers.
  ctx.fillStyle = 'rgba(227,179,65,0.4)';
  for (const dx of [344, 608, 868, 1012, 1068]) ctx.fillRect(dx, 586, 1, 76);
  // The batters.
  m.batters.forEach((b, i) => {
    const y = 610 + i * 38;
    if (b.onStrike) {
      ctx.beginPath();
      ctx.moveTo(356, y - 9);
      ctx.lineTo(356, y - 1);
      ctx.lineTo(363, y - 5);
      ctx.closePath();
      ctx.fillStyle = tc;
      ctx.fill();
    }
    ctx.font = font(b.onStrike ? 900 : 600, 17);
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText(fitText(ctx, b.name.toUpperCase(), 168), 374, y);
    ctx.font = font(600, 12.5);
    ctx.fillStyle = p.muted;
    ctx.textAlign = 'right';
    ctx.fillText(`(${b.balls})`, 600, y);
    const bw = ctx.measureText(`(${b.balls})`).width;
    ctx.font = font(900, 17.5);
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText(String(b.runs), 600 - bw - 7, y);
    ctx.textAlign = 'left';
    if (i === 0 && m.batters.length > 1) {
      ctx.fillStyle = 'rgba(255,255,255,0.14)';
      ctx.fillRect(356, 626, 244, 1);
    }
  });
  // The raised This Over tab + the over's balls.
  const tg = ctx.createLinearGradient(0, 544, 0, 574);
  tg.addColorStop(0, shadeHex(tc, 0.15));
  tg.addColorStop(1, tc);
  rounded(ctx, 682, 544, 136, 32, 9);
  ctx.fillStyle = tg;
  ctx.fill();
  ctx.fillStyle = gold;
  ctx.fillRect(682, 572, 136, 2);
  ctx.font = font(900, 15);
  ctx.fillStyle = '#FFFFFF';
  ctx.textAlign = 'center';
  ctx.fillText('THIS OVER', 750, 566);
  ctx.textAlign = 'left';
  // Every ball of the over (wides included), one row inside the zone.
  const nChips = m.chips.length;
  const spacing = nChips > 1 ? Math.min(37, 208 / (nChips - 1)) : 37;
  const radius = Math.max(9, Math.min(16, spacing / 2 - 2));
  m.chips.forEach((c, i) => {
    ballDiscC(ctx, c, 750 - ((nChips - 1) * spacing) / 2 + i * spacing, 628, radius, p);
  });
  // The bowler block.
  disc3dC(ctx, 892, 600, 10, oc, m.opponent);
  ctx.fillStyle = '#FFFFFF';
  ctx.font = font(800, 15.5);
  ctx.fillText(fitText(ctx, (m.bowler?.name ?? m.opponentName).toUpperCase(), 94), 910, 608);
  if (m.bowler) {
    ctx.font = font(900, 15);
    ctx.fillText(m.bowler.figures, 880, 646);
  }
  // CRR + RRR cells.
  ctx.textAlign = 'center';
  ctx.font = font(800, 10);
  ctx.fillStyle = p.muted;
  ctx.fillText(crrLabel, 1041, 604);
  ctx.font = font(900, 17);
  ctx.fillStyle = '#FFFFFF';
  ctx.fillText(fitText(ctx, crrValue, 46), 1041, 634);
  ctx.font = font(800, 10);
  ctx.fillStyle = gold;
  ctx.fillText(rrrLabel, 1094, 604);
  ctx.font = font(900, 17);
  ctx.fillStyle = '#FFFFFF';
  ctx.fillText(fitText(ctx, rrrValue, 40), 1094, 634);
  ctx.textAlign = 'left';
  // The hanging Target tab: grows with its text (a long toss line) but
  // never past the bar's span; text shrinks to fit inside (FAISAL, 2026-12-11).
  ctx.font = font(900, 16);
  const hangTextW = ctx.measureText(hangText).width;
  const hangW = Math.min(700, Math.max(164, hangTextW + 44));
  const hangX = 750 - hangW / 2;
  ctx.beginPath();
  ctx.moveTo(hangX, 678);
  ctx.lineTo(hangX + hangW, 678);
  ctx.lineTo(hangX + hangW - 18, 704);
  ctx.lineTo(hangX + 18, 704);
  ctx.closePath();
  ctx.fillStyle = '#0A0F16';
  ctx.fill();
  ctx.lineWidth = 1.4;
  ctx.strokeStyle = gold;
  ctx.stroke();
  if (hangTextW > hangW - 44 && hangTextW > 0) ctx.font = font(900, (16 * (hangW - 44)) / hangTextW);
  ctx.fillStyle = gold;
  ctx.textAlign = 'center';
  ctx.fillText(fitText(ctx, hangText, hangW - 40), 750, 698);
  ctx.textAlign = 'left';
}

/** A Cyberpunk end plate (canvas): a skewed parallelogram in the team
 * colour, ringed with neon, the badge at its centre. */
function cyberPlateC(ctx: CanvasRenderingContext2D, x: number, y: number, colour: string, neon: string, short: string, logo?: CanvasImageSource | null): void {
  ctx.beginPath();
  ctx.moveTo(x + 12, y);
  ctx.lineTo(x + 84, y);
  ctx.lineTo(x + 72, y + 88);
  ctx.lineTo(x, y + 88);
  ctx.closePath();
  ctx.fillStyle = colour;
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = neon;
  ctx.stroke();
  disc3dC(ctx, x + 42, y + 44, 27, colour, short, logo);
}

/** Cyberpunk, mirroring drawCyberpunk in ScorePainter.kt. */
function drawCyberpunk(ctx: CanvasRenderingContext2D, m: ScoreModel, logo?: CanvasImageSource | null): void {
  const p = m.palette;
  const tc = broadcastColour(m.team.colour);
  const oc = broadcastColour(m.opponentColour);
  const cyan = '#00F0FF';
  const pink = '#FF2E88';
  // The gunmetal bar with a neon cast glow.
  ctx.save();
  ctx.shadowColor = 'rgba(0,240,255,0.40)';
  ctx.shadowBlur = 22;
  ctx.shadowOffsetY = 6;
  rounded(ctx, 46, 532, 1188, 176, 8);
  ctx.fillStyle = p.bg;
  ctx.fill();
  ctx.restore();
  rounded(ctx, 46, 532, 1188, 176, 8);
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = 'rgba(0,240,255,0.5)';
  ctx.stroke();
  // Top row: plate | score | fact | fielding | plate.
  cyberPlateC(ctx, 58, 544, tc, cyan, m.team.short, logo);
  if (m.event) {
    ctx.save();
    rounded(ctx, 156, 544, 360, 88, 4);
    ctx.clip();
    flipZoneC(ctx, 156, 544, 360, 88, m.event);
    ctx.restore();
  } else {
    ctx.fillStyle = '#16161F';
    ctx.fillRect(156, 544, 360, 88);
    ctx.fillStyle = cyan;
    ctx.fillRect(156, 544, 2, 88);
    ctx.font = font(900, 11);
    ctx.fillText(fitText(ctx, m.team.name.toUpperCase(), 320), 172, 574);
    ctx.save();
    ctx.shadowColor = 'rgba(0,240,255,0.75)';
    ctx.shadowBlur = 13;
    ctx.font = font(900, 44);
    ctx.fillStyle = '#FFFFFF';
    const st = slashScore(m);
    ctx.fillText(st, 172, 616);
    ctx.restore();
    const sw = ctx.measureText(st).width;
    ctx.font = font(800, 13.5);
    ctx.fillStyle = pink;
    ctx.fillText(`${m.overs.split(' / ')[0]} OV`, 172 + sw + 8, 616);
    ctx.save();
    ctx.shadowColor = pink;
    ctx.shadowBlur = 6;
    ctx.fillStyle = pink;
    ctx.fillRect(172, 624, 300, 2.5);
    ctx.restore();
  }
  // The neon fact cell.
  const chase = m.target != null && !!m.banner;
  ctx.fillStyle = '#101018';
  ctx.fillRect(532, 544, 320, 88);
  ctx.lineWidth = 1;
  ctx.strokeStyle = chase ? 'rgba(255,46,136,0.55)' : 'rgba(0,240,255,0.4)';
  ctx.strokeRect(532, 544, 320, 88);
  {
    let label: string;
    let value: string;
    let sub: string | null = null;
    const rrrF = m.facts.find((f) => f.key === 'rrr');
    if (chase) {
      label = `TARGET ${m.target}`;
      value = m.banner!.toUpperCase();
      sub = rrrF ? `RRR ${rrrF.value}` : null;
    } else {
      const rf = rotFactC(m);
      if (rf) {
        label = rf.label.toUpperCase();
        value = rf.value.toUpperCase();
      } else if (m.strip.length) {
        label = 'LIVE';
        value = (m.strip[0]?.text ?? '').toUpperCase();
      } else {
        label = 'MATCH';
        value = `${m.team.short.toUpperCase()} v ${m.opponent.toUpperCase()}`;
      }
    }
    ctx.font = font(900, 10.5);
    ctx.fillStyle = chase ? pink : cyan;
    ctx.fillText(fitText(ctx, label, 170), 548, 574);
    if (sub) {
      ctx.font = font(800, 10.5);
      ctx.fillStyle = pink;
      ctx.fillText(fitText(ctx, sub, 110), 548 + ctx.measureText(fitText(ctx, label, 170)).width + 10, 574);
    }
    let vs = 36;
    ctx.font = font(900, vs);
    while (vs > 17 && ctx.measureText(value).width > 288) {
      vs -= 1.5;
      ctx.font = font(900, vs);
    }
    ctx.save();
    ctx.shadowColor = chase ? 'rgba(255,46,136,0.65)' : 'rgba(0,240,255,0.6)';
    ctx.shadowBlur = 11;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText(fitText(ctx, value, 288), 548, 616);
    ctx.restore();
  }
  ctx.font = font(900, 14);
  ctx.fillStyle = '#FFFFFF';
  ctx.fillText(fitText(ctx, m.opponentName.toUpperCase(), 150), 868, 584);
  ctx.font = font(700, 11.5);
  ctx.fillStyle = p.muted;
  ctx.fillText(m.opponentScore != null ? `${m.opponentScore} (${m.opponentOvers ?? ''})` : 'YET TO BAT', 868, 606);
  cyberPlateC(ctx, 1056, 544, oc, pink, m.opponent);
  // The neon divider and the bottom row.
  ctx.fillStyle = 'rgba(0,240,255,0.30)';
  ctx.fillRect(58, 643, 1164, 1);
  m.batters.forEach((b, i) => {
    const y = 676 + i * 23;
    ctx.font = font(b.onStrike ? 900 : 600, 15.5);
    ctx.fillStyle = '#FFFFFF';
    const nm = b.name.toUpperCase() + (b.onStrike ? ' *' : '');
    ctx.fillText(fitText(ctx, nm, 380), 62, y);
    ctx.font = font(600, 12);
    ctx.fillStyle = p.muted;
    ctx.textAlign = 'right';
    ctx.fillText(`(${b.balls})`, 690, y);
    const bw = ctx.measureText(`(${b.balls})`).width;
    ctx.font = font(900, 16.5);
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText(String(b.runs), 690 - bw - 8, y);
    ctx.textAlign = 'left';
  });
  ctx.fillStyle = 'rgba(255,46,136,0.35)';
  ctx.fillRect(706, 656, 1, 40);
  ctx.font = font(900, 8.5);
  ctx.fillStyle = pink;
  ctx.fillText('BOWLING', 722, 666);
  ctx.font = font(800, 15.5);
  ctx.fillStyle = '#FFFFFF';
  const bn = (m.bowler?.name ?? m.opponentName).toUpperCase();
  ctx.fillText(fitText(ctx, bn, 300), 722, 690);
  if (m.bowler) {
    const bw2 = ctx.measureText(fitText(ctx, bn, 300)).width;
    ctx.font = font(900, 14.5);
    ctx.fillStyle = cyan;
    ctx.fillText(m.bowler.figures, 722 + bw2 + 10, 690);
  }
  m.chips.slice(-6).forEach((c, i) => {
    ballDiscC(ctx, c, 1080 + i * 20, 678, 8.5, p);
  });
}

/** A Memphis block (canvas): solid black twin offset down-right, the
 * colour block with a black edge on top. */
function memphisBlockC(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, bg: string): void {
  rounded(ctx, x + 5, y + 5, w, h, 13);
  ctx.fillStyle = '#1D1D1B';
  ctx.fill();
  rounded(ctx, x, y, w, h, 13);
  ctx.fillStyle = bg;
  ctx.fill();
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = '#1D1D1B';
  ctx.stroke();
}

/** Memphis Design, mirroring drawMemphis in ScorePainter.kt. */
function drawMemphis(ctx: CanvasRenderingContext2D, m: ScoreModel, logo?: CanvasImageSource | null): void {
  const p = m.palette;
  const tc = broadcastColour(m.team.colour);
  const oc = broadcastColour(m.opponentColour);
  // The cream stage.
  shadowRect(ctx, 46, 532, 1188, 176, 18, p.bg, 18, 9);
  // Confetti in the stage's gaps.
  const dot = (x: number, y: number, r: number, c: string) => {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = c;
    ctx.fill();
  };
  const ringC = (x: number, y: number, r: number, c: string) => {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.lineWidth = 3;
    ctx.strokeStyle = c;
    ctx.stroke();
  };
  const triC = (x: number, y: number, c: string) => {
    ctx.beginPath();
    ctx.moveTo(x, y - 8);
    ctx.lineTo(x + 8, y + 6);
    ctx.lineTo(x - 8, y + 6);
    ctx.closePath();
    ctx.fillStyle = c;
    ctx.fill();
  };
  dot(880, 539, 6.5, '#2EC4B6');
  dot(560, 541, 4.5, '#FFC53D');
  ringC(300, 540, 8, '#FF5964');
  triC(700, 541, '#2563A8');
  dot(240, 702, 4, '#FF5964');
  ringC(1010, 701, 6.5, '#2EC4B6');
  triC(620, 702, '#FFC53D');
  // Top row blocks: badge | score | fact | fielding | badge.
  memphisBlockC(ctx, 58, 544, 88, 88, '#FFFFFF');
  disc3dC(ctx, 102, 588, 30, m.team.colour, m.team.short, logo);
  if (m.event) {
    ctx.save();
    rounded(ctx, 159, 544, 360, 88, 13);
    ctx.clip();
    flipZoneC(ctx, 159, 544, 360, 88, m.event);
    ctx.restore();
    rounded(ctx, 159, 544, 360, 88, 13);
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = '#1D1D1B';
    ctx.stroke();
  } else {
    memphisBlockC(ctx, 159, 544, 360, 88, tc);
    const ink = readableOn(tc);
    ctx.font = font(900, 11.5);
    ctx.fillStyle = ink;
    ctx.fillText(fitText(ctx, m.team.name.toUpperCase(), 320), 175, 574);
    ctx.font = font(900, 44);
    const st = slashScore(m);
    ctx.fillText(st, 175, 616);
    const sw = ctx.measureText(st).width;
    ctx.font = font(800, 13.5);
    ctx.fillText(`${m.overs.split(' / ')[0]} OV`, 175 + sw + 8, 616);
  }
  // The coral fact block.
  memphisBlockC(ctx, 532, 544, 320, 88, '#FF5964');
  {
    let label: string;
    let value: string;
    let sub: string | null = null;
    const rrrF = m.facts.find((f) => f.key === 'rrr');
    if (m.target != null && m.banner) {
      label = `TARGET ${m.target}`;
      value = m.banner.toUpperCase();
      sub = rrrF ? `RRR ${rrrF.value}` : null;
    } else {
      const rf = rotFactC(m);
      if (rf) {
        label = rf.label.toUpperCase();
        value = rf.value.toUpperCase();
      } else if (m.strip.length) {
        label = 'LIVE';
        value = (m.strip[0]?.text ?? '').toUpperCase();
      } else {
        label = 'MATCH';
        value = `${m.team.short.toUpperCase()} v ${m.opponent.toUpperCase()}`;
      }
    }
    ctx.font = font(900, 10.5);
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.fillText(fitText(ctx, label, 170), 548, 574);
    if (sub) {
      ctx.font = font(800, 10.5);
      ctx.fillStyle = 'rgba(255,255,255,0.75)';
      ctx.fillText(fitText(ctx, sub, 110), 548 + ctx.measureText(fitText(ctx, label, 170)).width + 10, 574);
    }
    let vs = 38;
    ctx.font = font(900, vs);
    while (vs > 18 && ctx.measureText(value).width > 288) {
      vs -= 1.5;
      ctx.font = font(900, vs);
    }
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText(fitText(ctx, value, 288), 548, 616);
  }
  memphisBlockC(ctx, 865, 544, 178, 88, '#FFFFFF');
  ctx.font = font(900, 14.5);
  ctx.fillStyle = p.text;
  ctx.fillText(fitText(ctx, m.opponentName.toUpperCase(), 148), 879, 584);
  ctx.font = font(700, 11.5);
  ctx.fillStyle = p.muted;
  ctx.fillText(m.opponentScore != null ? `${m.opponentScore} (${m.opponentOvers ?? ''})` : 'YET TO BAT', 879, 606);
  memphisBlockC(ctx, 1056, 544, 88, 88, '#FFFFFF');
  disc3dC(ctx, 1100, 588, 30, oc, m.opponent);
  // Bottom row: batters and bowler in white blocks.
  memphisBlockC(ctx, 58, 645, 640, 56, '#FFFFFF');
  m.batters.forEach((b, i) => {
    const y = 668 + i * 24;
    ctx.font = font(b.onStrike ? 900 : 600, 15.5);
    ctx.fillStyle = p.text;
    const nm = b.name.toUpperCase() + (b.onStrike ? ' *' : '');
    ctx.fillText(fitText(ctx, nm, 380), 74, y);
    ctx.font = font(600, 12);
    ctx.fillStyle = p.muted;
    ctx.textAlign = 'right';
    ctx.fillText(`(${b.balls})`, 682, y);
    const bw = ctx.measureText(`(${b.balls})`).width;
    ctx.font = font(900, 16.5);
    ctx.fillStyle = p.text;
    ctx.fillText(String(b.runs), 682 - bw - 8, y);
    ctx.textAlign = 'left';
  });
  memphisBlockC(ctx, 711, 645, 509, 56, '#FFFFFF');
  ctx.font = font(900, 8.5);
  ctx.fillStyle = '#FF5964';
  ctx.fillText('BOWLING', 727, 662);
  ctx.font = font(800, 15.5);
  ctx.fillStyle = p.text;
  const bn = (m.bowler?.name ?? m.opponentName).toUpperCase();
  ctx.fillText(fitText(ctx, bn, 300), 727, 684);
  if (m.bowler) {
    const bw2 = ctx.measureText(fitText(ctx, bn, 300)).width;
    ctx.font = font(900, 14.5);
    ctx.fillStyle = '#FF5964';
    ctx.fillText(m.bowler.figures, 727 + bw2 + 10, 684);
  }
  m.chips.slice(-6).forEach((c, i) => {
    ballDiscC(ctx, c, 1020 + i * 20, 676, 8.5, p);
  });
}

/** Swiss Style, mirroring drawSwiss in ScorePainter.kt. */
function drawSwiss(ctx: CanvasRenderingContext2D, m: ScoreModel, logo?: CanvasImageSource | null): void {
  const hair = 'rgba(17,17,17,0.16)';
  // The grey backing plate, offset down-right; the white slab raised on it.
  rounded(ctx, 52, 549, 1188, 150, 3);
  ctx.fillStyle = '#D8D8D2';
  ctx.fill();
  shadowRect(ctx, 46, 542, 1188, 150, 3, '#FFFFFF', 16, 8);
  // Top row: badge frame | score | fact | fielding.
  ctx.strokeStyle = hair;
  ctx.lineWidth = 1;
  ctx.strokeRect(62, 566, 64, 64);
  disc3dC(ctx, 94, 598, 27, m.team.colour, m.team.short, logo);
  ctx.fillStyle = hair;
  ctx.fillRect(140, 554, 1, 88);
  if (m.event) {
    ctx.save();
    rounded(ctx, 156, 554, 330, 88, 2);
    ctx.clip();
    flipZoneC(ctx, 156, 554, 330, 88, m.event);
    ctx.restore();
  } else {
    ctx.font = font(800, 11.5);
    ctx.fillStyle = '#111111';
    ctx.fillText(fitText(ctx, m.team.name.toUpperCase(), 300), 156, 574);
    ctx.font = font(900, 44);
    const st = slashScore(m);
    ctx.fillText(st, 156, 616);
    const sw = ctx.measureText(st).width;
    ctx.font = font(700, 13.5);
    ctx.fillStyle = '#5A5A5A';
    ctx.fillText(`${m.overs.split(' / ')[0]} OV`, 156 + sw + 8, 616);
    ctx.fillStyle = '#E30613';
    ctx.fillRect(156, 624, 300, 4);
  }
  ctx.fillStyle = hair;
  ctx.fillRect(502, 554, 1, 88);
  // The fact block: red label line, the value in big black type.
  {
    let label: string;
    let value: string;
    let sub: string | null = null;
    const rrrF = m.facts.find((f) => f.key === 'rrr');
    if (m.target != null && m.banner) {
      label = `TARGET ${m.target}`;
      value = m.banner.toUpperCase();
      sub = rrrF ? `RRR ${rrrF.value}` : null;
    } else if (m.facts.length) {
      const f0 = rotFactC(m)!;
      label = f0.label.toUpperCase();
      value = f0.value.toUpperCase();
    } else if (m.strip.length) {
      label = 'LIVE';
      value = (m.strip[0]?.text ?? '').toUpperCase();
    } else {
      label = 'MATCH';
      value = `${m.team.short.toUpperCase()} v ${m.opponent.toUpperCase()}`;
    }
    ctx.font = font(900, 10.5);
    ctx.fillStyle = '#E30613';
    let lx = 518;
    ctx.fillText(fitText(ctx, label, 170), lx, 574);
    lx += ctx.measureText(fitText(ctx, label, 170)).width + 10;
    if (sub) {
      ctx.font = font(800, 10.5);
      ctx.fillText(fitText(ctx, sub, 110), lx, 574);
      lx += ctx.measureText(fitText(ctx, sub, 110)).width + 10;
    }
    if (m.title) {
      ctx.font = font(700, 10.5);
      ctx.fillStyle = '#5A5A5A';
      ctx.fillText(fitText(ctx, m.title.toUpperCase(), 130), lx, 574);
    }
    let vs = 36;
    ctx.font = font(900, vs);
    while (vs > 17 && ctx.measureText(value).width > 320) {
      vs -= 1.5;
      ctx.font = font(900, vs);
    }
    ctx.fillStyle = '#111111';
    ctx.fillText(fitText(ctx, value, 320), 518, 616);
  }
  ctx.fillStyle = hair;
  ctx.fillRect(862, 554, 1, 88);
  ctx.textAlign = 'right';
  ctx.font = font(900, 13);
  ctx.fillStyle = '#111111';
  ctx.fillText(fitText(ctx, m.opponentName.toUpperCase(), 130), 1150, 588);
  ctx.font = font(700, 11.5);
  ctx.fillStyle = '#5A5A5A';
  ctx.fillText(m.opponentScore != null ? `${m.opponentScore} (${m.opponentOvers ?? ''})` : 'YET TO BAT', 1150, 608);
  ctx.textAlign = 'left';
  ctx.strokeStyle = hair;
  ctx.strokeRect(1162, 570, 56, 56);
  disc3dC(ctx, 1190, 598, 24, m.opponentColour, m.opponent);
  // The rule between the rows.
  ctx.fillStyle = hair;
  ctx.fillRect(62, 648, 1156, 1);
  // Bottom row: batters | bowler, black grotesque type.
  m.batters.forEach((b, i) => {
    const y = 670 + i * 20;
    ctx.font = font(b.onStrike ? 900 : 600, 15.5);
    ctx.fillStyle = '#111111';
    const nm = b.name.toUpperCase() + (b.onStrike ? ' *' : '');
    ctx.fillText(fitText(ctx, nm, 300), 62, y);
    const nw = ctx.measureText(fitText(ctx, nm, 300)).width;
    ctx.font = font(900, 16.5);
    ctx.fillText(String(b.runs), 62 + nw + 10, y);
    const rw = ctx.measureText(String(b.runs)).width;
    ctx.font = font(600, 12);
    ctx.fillStyle = '#5A5A5A';
    ctx.fillText(`(${b.balls})`, 62 + nw + 10 + rw + 6, y);
  });
  ctx.fillStyle = hair;
  ctx.fillRect(700, 656, 1, 30);
  ctx.font = font(900, 8.5);
  ctx.fillStyle = '#E30613';
  ctx.fillText('B O W L I N G', 716, 666);
  ctx.font = font(800, 15.5);
  ctx.fillStyle = '#111111';
  const bn = (m.bowler?.name ?? m.opponentName).toUpperCase();
  ctx.fillText(fitText(ctx, bn, 300), 716, 688);
  if (m.bowler) {
    const bw = ctx.measureText(fitText(ctx, bn, 300)).width;
    ctx.font = font(900, 14.5);
    ctx.fillText(m.bowler.figures, 716 + bw + 10, 688);
  }
}

/** Bento Grid, mirroring drawBento in ScorePainter.kt. */
function drawBento(ctx: CanvasRenderingContext2D, m: ScoreModel, logo?: CanvasImageSource | null): void {
  const p = m.palette;
  const tc = broadcastColour(m.team.colour);
  const inkTc = readableOn(tc);
  // The backing plate and the top row of tiles.
  shadowRect(ctx, 40, 524, 1200, 188, 18, p.bg, 16, 6);
  bentoBadgeC(ctx, 52, 536, 84, m.team.colour, m.team.short, logo);
  if (m.event) {
    ctx.save();
    rounded(ctx, 144, 536, 300, 84, 13);
    ctx.clip();
    flipZoneC(ctx, 144, 536, 300, 84, m.event);
    ctx.restore();
  } else {
    shadowRect(ctx, 144, 536, 300, 84, 13, tc, 7, 3);
    ctx.font = font(800, 12);
    ctx.fillStyle = inkTc;
    ctx.globalAlpha = 0.85;
    ctx.fillText(fitText(ctx, m.team.name.toUpperCase(), 268), 160, 564);
    ctx.globalAlpha = 1;
    ctx.font = font(900, 44);
    ctx.fillText(slashScore(m), 158, 610);
    const sw = ctx.measureText(slashScore(m)).width;
    ctx.font = font(800, 13.5);
    ctx.globalAlpha = 0.9;
    ctx.fillText(`${m.overs.split(' / ')[0]} OV`, 160 + sw + 8, 610);
    ctx.globalAlpha = 1;
  }
  // The info tile: TARGET in a chase, a rotating fact otherwise.
  shadowRect(ctx, 452, 536, 388, 84, 13, '#FFFFFF', 7, 3);
  if (m.target != null) {
    ctx.font = font(900, 10.5);
    ctx.fillStyle = p.muted;
    ctx.fillText('TARGET', 468, 562);
    ctx.font = font(900, 37);
    ctx.fillStyle = p.text;
    ctx.fillText(String(m.target), 466, 604);
    const tw = ctx.measureText(String(m.target)).width;
    const need = m.facts.find((f) => f.key === 'need');
    if (need) {
      ctx.font = font(900, 15.5);
      ctx.fillStyle = p.accent;
      ctx.fillText(fitText(ctx, need.text, 824 - (482 + tw)), 482 + tw, 578);
    }
    if (m.crr) {
      ctx.font = font(700, 12.5);
      ctx.fillStyle = p.muted;
      ctx.fillText(`CRR ${m.crr}`, 482 + tw, 602);
    }
  } else {
    if (m.title) {
      ctx.font = font(900, 10.5);
      ctx.fillStyle = p.muted;
      ctx.fillText(fitText(ctx, m.title.toUpperCase(), 356), 468, 560);
      factLineC(ctx, m, 1, 468, 598, 20, p.text, p.text, 824);
    } else {
      factLineC(ctx, m, 1, 468, 592, 20, p.text, p.text, 824);
    }
    if (m.banner) {
      ctx.font = font(900, 11.5);
      ctx.fillStyle = p.accent;
      ctx.fillText(fitText(ctx, m.banner.toUpperCase(), 356), 468, 617);
    }
  }
  // The fielding tile and badge.
  shadowRect(ctx, 848, 536, 288, 84, 13, '#FFFFFF', 7, 3);
  ctx.font = font(900, 9.5);
  ctx.fillStyle = p.muted;
  ctx.fillText('FIELDING', 864, 560);
  ctx.font = font(900, 17);
  ctx.fillStyle = p.text;
  ctx.fillText(fitText(ctx, m.opponentName.toUpperCase(), 256), 864, 584);
  ctx.font = font(700, 12.5);
  ctx.fillStyle = p.muted;
  ctx.fillText(m.opponentScore != null ? `${m.opponentScore} (${m.opponentOvers ?? ''})` : 'YET TO BAT', 864, 606);
  bentoBadgeC(ctx, 1144, 536, 84, m.opponentColour, m.opponent);
  // The bottom tiles: batters, bowler.
  shadowRect(ctx, 52, 628, 690, 72, 13, '#FFFFFF', 7, 3);
  m.batters.forEach((b, i) => {
    const y = 657 + i * 26;
    ctx.font = font(600, 14);
    const bw = ctx.measureText(`(${b.balls})`).width;
    const nm = fitText(ctx, b.name.toUpperCase(), 470);
    ctx.font = font(b.onStrike ? 900 : 600, 18);
    ctx.fillStyle = p.text;
    ctx.fillText(nm, 68, y);
    const nw = ctx.measureText(nm).width;
    if (b.onStrike) {
      ctx.fillStyle = p.accent;
      ctx.fillText(' *', 68 + nw, y);
    }
    ctx.font = font(900, 19);
    ctx.fillStyle = p.text;
    ctx.textAlign = 'right';
    ctx.fillText(String(b.runs), 726 - bw - 8, y);
    ctx.font = font(600, 14);
    ctx.fillStyle = p.muted;
    ctx.fillText(`(${b.balls})`, 726, y);
    ctx.textAlign = 'left';
  });
  shadowRect(ctx, 750, 628, 478, 72, 13, '#FFFFFF', 7, 3);
  ctx.font = font(900, 9);
  ctx.fillStyle = p.accent;
  ctx.fillText('BOWLING', 766, 652);
  ctx.font = font(800, 18);
  ctx.fillStyle = p.text;
  ctx.fillText(fitText(ctx, (m.bowler?.name ?? m.opponentName).toUpperCase(), 280), 766, 679);
  if (m.bowler) {
    ctx.font = font(900, 17);
    ctx.fillStyle = p.accent;
    ctx.textAlign = 'right';
    ctx.fillText(m.bowler.figures, 1212, 679);
    ctx.textAlign = 'left';
  }
  m.chips.slice(-6).forEach((c, i) => {
    ballDiscC(ctx, c, 774 + i * 20, 692, 8, p);
  });
}

/** A Y2K badge (canvas): the logo or initials in a chrome ring. */
function chromeDiscC(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, colour: string, short: string, logo?: CanvasImageSource | null): void {
  const g = ctx.createLinearGradient(cx - r, cy - r, cx + r * 0.4, cy + r);
  g.addColorStop(0, '#F8FAFF');
  g.addColorStop(0.35, '#9AA7BD');
  g.addColorStop(0.62, '#E8EEF7');
  g.addColorStop(1, '#7C8AA0');
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = g;
  ctx.fill();
  const ir = r - 3.5;
  if (logo) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, ir, 0, Math.PI * 2);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();
    ctx.clip();
    ctx.drawImage(logo, cx - ir, cy - ir, ir * 2, ir * 2);
    ctx.restore();
  } else {
    ctx.beginPath();
    ctx.arc(cx, cy, ir, 0, Math.PI * 2);
    ctx.fillStyle = colour;
    ctx.fill();
    ctx.fillStyle = readableOn(colour);
    ctx.font = font(900, ir * 0.62);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(fitText(ctx, short.toUpperCase(), ir * 1.7), cx, cy + 1);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
  }
}

const RAINBOW = ['#FF71CE', '#FFB86B', '#F9F871', '#6BF178', '#4DE8FF', '#B967FF'];

/** Y2K, mirroring drawY2k in ScorePainter.kt. */
function drawY2k(ctx: CanvasRenderingContext2D, m: ScoreModel, logo?: CanvasImageSource | null): void {
  const p = m.palette;
  const oc = broadcastColour(m.opponentColour);
  // The chrome frame and the space-blue inside.
  const frame = ctx.createLinearGradient(0, 530, 120, 648);
  frame.addColorStop(0, '#F8FAFF');
  frame.addColorStop(0.35, '#9AA7BD');
  frame.addColorStop(0.62, '#E8EEF7');
  frame.addColorStop(1, '#7C8AA0');
  shadowRect(ctx, 40, 530, 1200, 118, 14, '#7C8AA0', 13, 7);
  rounded(ctx, 40, 530, 1200, 118, 14);
  ctx.fillStyle = frame;
  ctx.fill();
  rounded(ctx, 46, 536, 1188, 106, 11);
  ctx.fillStyle = p.bg;
  ctx.fill();
  chromeDiscC(ctx, 106, 589, 31, m.team.colour, m.team.short, logo);
  // The glossy score panel; the flip fills it.
  if (m.event) {
    ctx.save();
    rounded(ctx, 148, 552, 280, 74, 10);
    ctx.clip();
    flipZoneC(ctx, 148, 552, 280, 74, m.event);
    ctx.restore();
  } else {
    rounded(ctx, 148, 552, 280, 74, 10);
    ctx.fillStyle = p.panel;
    ctx.fill();
    ctx.save();
    rounded(ctx, 148, 552, 280, 74, 10);
    ctx.clip();
    ctx.fillStyle = 'rgba(255,255,255,0.10)';
    ctx.fillRect(148, 552, 280, 33);
    ctx.restore();
    ctx.font = font(800, 12);
    ctx.fillStyle = '#C9D6EE';
    ctx.fillText(fitText(ctx, m.team.name.toUpperCase(), 250), 164, 578);
    ctx.font = font(900, 38);
    ctx.fillStyle = '#F4F8FF';
    ctx.fillText(slashScore(m), 162, 618);
    const sw = ctx.measureText(slashScore(m)).width;
    ctx.font = font(700, 12.5);
    ctx.fillStyle = p.muted;
    ctx.fillText(`${m.overs.split(' / ')[0]} OV`, 164 + sw + 8, 618);
  }
  // The batters.
  m.batters.forEach((b, i) => {
    const y = 584 + i * 28;
    let tx = 458;
    ctx.font = font(b.onStrike ? 800 : 600, 16);
    ctx.fillStyle = b.onStrike ? p.text : p.muted;
    const nm = fitText(ctx, b.name.toUpperCase(), 240);
    ctx.fillText(nm, tx, y);
    tx += ctx.measureText(nm).width;
    if (b.onStrike) {
      ctx.fillStyle = p.accent;
      ctx.fillText(' *', tx, y);
      tx += ctx.measureText(' *').width;
    }
    ctx.font = font(900, 17);
    ctx.fillStyle = p.text;
    ctx.fillText(` ${b.runs}`, tx, y);
    tx += ctx.measureText(` ${b.runs}`).width;
    ctx.font = font(600, 13);
    ctx.fillStyle = p.muted;
    ctx.fillText(` (${b.balls})`, tx, y);
  });
  // Divider, bowler, opponent panel and disc.
  ctx.fillStyle = 'rgba(200,215,240,0.35)';
  ctx.fillRect(828, 562, 1.5, 52);
  ctx.font = font(800, 16);
  ctx.fillStyle = p.text;
  ctx.fillText(fitText(ctx, (m.bowler?.name ?? m.opponentName).toUpperCase(), 190), 846, 584);
  if (m.bowler) {
    ctx.font = font(900, 15.5);
    ctx.fillStyle = p.accent;
    ctx.fillText(m.bowler.figures, 846, 610);
  }
  m.chips.slice(-6).forEach((c, i) => {
    ballDiscC(ctx, c, 970 + i * 19, 602, 8, p);
  });
  rounded(ctx, 1058, 552, 104, 74, 10);
  ctx.fillStyle = oc;
  ctx.fill();
  ctx.font = font(800, 12);
  ctx.fillStyle = readableOn(oc);
  ctx.fillText(fitText(ctx, m.opponentName.toUpperCase(), 82), 1069, 582);
  ctx.font = font(700, 11.5);
  ctx.globalAlpha = 0.9;
  ctx.fillText(fitText(ctx, m.opponentScore != null ? `${m.opponentScore} (${m.opponentOvers ?? ''})` : 'YET TO BAT', 84), 1069, 604);
  ctx.globalAlpha = 1;
  chromeDiscC(ctx, 1198, 589, 23, m.opponentColour, m.opponent);
  // The iridescent strip and the facts line.
  for (let i = 0; i < 24; i++) {
    ctx.fillStyle = RAINBOW[i % RAINBOW.length]!;
    ctx.fillRect(46 + i * 49.5, 652, 49.5, 3);
  }
  factLineC(ctx, m, 1, 50, 678, 13.5, p.muted, p.text, 920);
  if (m.banner) {
    ctx.font = font(900, 12.5);
    ctx.fillStyle = p.accent;
    ctx.textAlign = 'right';
    ctx.fillText(m.banner.toUpperCase(), 1230, 678);
    ctx.textAlign = 'left';
  }
}

/** A retro-future badge (canvas): the logo or initials inside a double
 * ring — cream outside, teal inside. */
function retroDiscC(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, colour: string, short: string, logo?: CanvasImageSource | null): void {
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = colour;
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = '#FFF6E5';
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(cx, cy, r - 5.5, 0, Math.PI * 2);
  ctx.lineWidth = 2;
  ctx.strokeStyle = '#1B4A47';
  ctx.stroke();
  const ir = r - 9;
  if (logo) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, ir, 0, Math.PI * 2);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();
    ctx.clip();
    ctx.drawImage(logo, cx - ir, cy - ir, ir * 2, ir * 2);
    ctx.restore();
  } else {
    ctx.fillStyle = readableOn(colour);
    ctx.font = font(900, ir * 0.66);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(fitText(ctx, short.toUpperCase(), ir * 1.75), cx, cy + 1);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
  }
}

/** Retrofuturism, mirroring drawRetroFuture in ScorePainter.kt. */
function drawRetroFuture(ctx: CanvasRenderingContext2D, m: ScoreModel, logo?: CanvasImageSource | null): void {
  const p = m.palette;
  // The teal capsule with its cream pinstripes.
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.4)';
  ctx.shadowBlur = 13;
  ctx.shadowOffsetY = 7;
  const g = ctx.createLinearGradient(0, 536, 0, 628);
  g.addColorStop(0, p.panel);
  g.addColorStop(1, p.bg);
  rounded(ctx, 40, 536, 1200, 92, 46);
  ctx.fillStyle = g;
  ctx.fill();
  ctx.restore();
  ctx.fillStyle = 'rgba(255,246,229,0.5)';
  ctx.fillRect(88, 545, 1104, 1.5);
  ctx.fillRect(88, 618, 1104, 1.5);
  retroDiscC(ctx, 112, 582, 33, m.team.colour, m.team.short, logo);
  // The score zone; the flip fills it.
  if (m.event) {
    ctx.save();
    rounded(ctx, 160, 550, 290, 64, 12);
    ctx.clip();
    flipZoneC(ctx, 160, 550, 290, 64, m.event);
    ctx.restore();
  } else {
    ctx.font = font(800, 12);
    ctx.fillStyle = '#FFF6E5';
    ctx.fillText(fitText(ctx, m.team.name.toUpperCase(), 262), 168, 568);
    ctx.save();
    ctx.shadowColor = 'rgba(255,179,71,0.55)';
    ctx.shadowBlur = 9;
    ctx.font = font(900, 42);
    ctx.fillStyle = '#FFB347';
    ctx.fillText(slashScore(m), 166, 614);
    ctx.restore();
    const sw = ctx.measureText(slashScore(m)).width;
    ctx.font = font(700, 13);
    ctx.fillStyle = '#FFF6E5';
    ctx.fillText(`${m.overs.split(' / ')[0]} OV`, 168 + sw + 9, 614);
  }
  // The digital window with the facts in amber.
  rounded(ctx, 478, 556, 360, 52, 9);
  ctx.fillStyle = '#0A2422';
  ctx.fill();
  wellLinesC(ctx, 478, 556, 360, 52, 9);
  factLineC(ctx, m, 1, 494, 589, 16, '#FFB347', '#FFB347', 824);
  // The fielding side and its badge.
  ctx.font = font(800, 15);
  ctx.fillStyle = p.text;
  ctx.textAlign = 'right';
  ctx.fillText(fitText(ctx, m.opponentName.toUpperCase(), 240), 1128, 578);
  ctx.font = font(700, 12.5);
  ctx.fillStyle = p.muted;
  ctx.fillText(m.opponentScore != null ? `${m.opponentScore} (${m.opponentOvers ?? ''})` : 'YET TO BAT', 1128, 600);
  ctx.textAlign = 'left';
  retroDiscC(ctx, 1184, 582, 27, m.opponentColour, m.opponent);
  // The curved strip underneath: batters on one line, the bowler after.
  shadowRect(ctx, 40, 636, 1200, 58, 29, p.panel, 10, 4);
  let tx = 70;
  m.batters.forEach((b, i) => {
    if (i > 0) {
      ctx.font = font(600, 14.5);
      ctx.fillStyle = p.muted;
      ctx.fillText('  ·  ', tx, 672);
      tx += ctx.measureText('  ·  ').width;
    }
    ctx.font = font(b.onStrike ? 800 : 600, 15.5);
    ctx.fillStyle = b.onStrike ? p.text : p.muted;
    ctx.fillText(b.name.toUpperCase(), tx, 672);
    tx += ctx.measureText(b.name.toUpperCase()).width;
    if (b.onStrike) {
      ctx.fillStyle = p.accent;
      ctx.fillText(' *', tx, 672);
      tx += ctx.measureText(' *').width;
    }
    ctx.font = font(900, 16.5);
    ctx.fillStyle = p.text;
    ctx.fillText(` ${b.runs}`, tx, 672);
    tx += ctx.measureText(` ${b.runs}`).width;
    ctx.font = font(600, 13);
    ctx.fillStyle = p.muted;
    ctx.fillText(` (${b.balls})`, tx, 672);
    tx += ctx.measureText(` (${b.balls})`).width;
  });
  let bx = tx + 34;
  ctx.font = font(800, 15.5);
  ctx.fillStyle = p.text;
  const bname = fitText(ctx, (m.bowler?.name ?? m.opponentName).toUpperCase(), 200);
  ctx.fillText(bname, bx, 672);
  bx += ctx.measureText(bname).width;
  if (m.bowler) {
    ctx.font = font(900, 15.5);
    ctx.fillStyle = p.accent;
    ctx.fillText(`  ${m.bowler.figures}`, bx, 672);
    bx += ctx.measureText(`  ${m.bowler.figures}`).width;
  }
  m.chips.slice(-6).forEach((c, i) => {
    ballDiscC(ctx, c, bx + 16 + i * 20, 665, 8.5, p);
  });
}

/* -------------------------------------------------------------------------------------------
 * The legacy set (designs 1–25, 2026-12-09 stream-parity fix): canvas mirrors of the
 * RN bars in ScoreBar.tsx, same 1280×720 geometry as every other painter here. Until
 * now these layouts fell through to the generic bar on the stream, so viewers saw a
 * different design from the one the app showed. Badges carry the batting side's logo
 * when the caller loaded one (the `logo` argument); the fielding side's badge is
 * initials, like the PSL canvas bar. Team colours go through broadcastColour — the
 * established render-time deepening — exactly as the Kotlin mirrors do.
 * ----------------------------------------------------------------------------------------- */

/** The rotating-fact window for this frame (mirrors rotFacts in ScorePainter.kt):
 * `slots` facts at a time, a new window every four seconds, an urgent fact holding
 * the window on itself. */
function factWindowC(m: ScoreModel, slots: number): RotFact[] {
  const facts = m.facts;
  if (!facts.length) return [];
  if (facts.length <= slots) return [...facts];
  let start = (Math.floor(Date.now() / 4000) * slots) % facts.length;
  const urgent = facts.findIndex((f) => f.urgent);
  if (urgent >= 0) start = urgent;
  return Array.from({ length: slots }, (_, i) => facts[(start + i) % facts.length]!);
}

/** The information strip under a legacy bar, as the RN Strip renders it: the rotating
 * facts three at a time when the model carries them, the classic strip otherwise. */
function stripLegacyC(ctx: CanvasRenderingContext2D, m: ScoreModel, x0: number, y: number, maxW: number): void {
  const p = m.palette;
  const items = m.facts.length
    ? factWindowC(m, 3).map((f) => ({ text: f.text, hot: f.key === 'need' || f.urgent }))
    : m.strip;
  if (!items.length) return;
  ctx.font = font(800, 17);
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  const widths = items.map((s) => ctx.measureText(s.text).width + 28);
  let shown = items.length;
  while (shown > 1 && widths.slice(0, shown).reduce((a, b) => a + b, 0) > maxW) shown--;
  const total = widths.slice(0, shown).reduce((a, b) => a + b, 0);
  rounded(ctx, x0, y, total, 24, 4);
  ctx.fillStyle = p.bg;
  ctx.fill();
  let sx = x0;
  items.slice(0, shown).forEach((s, i) => {
    const sw = widths[i] ?? 0;
    if (s.hot) {
      ctx.fillStyle = p.accent;
      ctx.fillRect(sx, y, sw, 24);
    } else if (i > 0 && !items[i - 1]?.hot) {
      ctx.fillStyle = p.panel;
      ctx.fillRect(sx, y + 5, 1.5, 14);
    }
    ctx.fillStyle = s.hot ? readableOn(p.accent) : p.text;
    ctx.fillText(s.text, sx + 14, y + 13);
    sx += sw;
  });
  ctx.textBaseline = 'alphabetic';
}

/** A team disc the RN TeamLogo way: the logo in its white circle when there is one,
 * else the colour disc with the short name. */
function legacyDiscC(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, colour: string, short: string, logo?: CanvasImageSource | null): void {
  if (logo) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();
    ctx.clip();
    ctx.drawImage(logo, cx - r, cy - r, r * 2, r * 2);
    ctx.restore();
    return;
  }
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = colour;
  ctx.fill();
  ctx.fillStyle = readableOn(colour);
  ctx.font = font(900, r * 0.62);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(fitText(ctx, short.toUpperCase(), r * 1.66), cx, cy + 1);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
}

/** The RN Batters rows in a known width: the striker's accent tick, the name, then
 * runs (heavy) and balls (muted) right-aligned at the width's edge. */
function battersLegacyC(
  ctx: CanvasRenderingContext2D,
  m: ScoreModel,
  x: number,
  w: number,
  firstBase: number,
  nameSize = 20,
  runsSize = 21,
  ballsSize = 16,
  rowStep = 29,
): void {
  const p = m.palette;
  m.batters.forEach((b, i) => {
    const y = firstBase + i * rowStep;
    if (b.onStrike) {
      ctx.fillStyle = p.accent;
      ctx.fillRect(x, y - nameSize * 0.82, 3.5, nameSize * 1.12);
    }
    ctx.font = font(500, ballsSize);
    const balls = ` ${b.balls}`;
    const ballsW = ctx.measureText(balls).width;
    ctx.font = font(900, runsSize);
    const runs = String(b.runs);
    const runsW = ctx.measureText(runs).width;
    ctx.textAlign = 'right';
    ctx.fillStyle = p.muted;
    ctx.font = font(600, ballsSize);
    ctx.fillText(balls, x + w, y);
    ctx.fillStyle = p.text;
    ctx.font = font(900, runsSize);
    ctx.fillText(runs, x + w - ballsW - 2, y);
    ctx.textAlign = 'left';
    ctx.font = font(b.onStrike ? 800 : 500, nameSize);
    ctx.fillStyle = p.text;
    ctx.fillText(fitText(ctx, b.name.toUpperCase(), w - runsW - ballsW - 26), x + 13, y);
  });
}

/** The RN bowler line: the name, the figures in the accent. Returns the end x. */
function bowlerLineLegacyC(
  ctx: CanvasRenderingContext2D,
  m: ScoreModel,
  x: number,
  baseline: number,
  size = 18,
  ink?: string,
  accent?: string,
  italic = false,
  maxW = 0,
): number {
  const p = m.palette;
  const name = (m.bowler ? m.bowler.name : m.opponent).toUpperCase();
  // With a width budget (the chips row owns the right end), the name
  // shrinks to end before the figures instead of running under the
  // balls (pills/ticker overlap, 2026-12-13 audit).
  let figW = 0;
  if (maxW > 0 && m.bowler) {
    ctx.font = font(900, size, italic);
    figW = ctx.measureText(` ${m.bowler.figures}`).width;
  }
  ctx.font = font(700, size, italic);
  ctx.fillStyle = ink ?? p.text;
  const shown = maxW > 0 ? fitText(ctx, name, Math.max(30, maxW - figW)) : name;
  ctx.fillText(shown, x, baseline);
  let end = x + ctx.measureText(shown).width;
  if (m.bowler) {
    ctx.font = font(900, size, italic);
    ctx.fillStyle = accent ?? p.accent;
    const fig = ` ${m.bowler.figures}`;
    ctx.fillText(fig, end, baseline);
    end += ctx.measureText(fig).width;
  }
  return end;
}

/** This over's chips right-aligned to end at rightX (top edge y). */
function chipsWidthC(ctx: CanvasRenderingContext2D, m: ScoreModel, size: number): number {
  if (!m.chips.length) return 0;
  ctx.font = font(900, size * 0.5);
  return m.chips.reduce((a, c) => a + Math.max(size, ctx.measureText(c.label).width + size * 0.5), 0) + (m.chips.length - 1) * 5;
}

function chipsRightC(ctx: CanvasRenderingContext2D, m: ScoreModel, rightX: number, y: number, size = 26, minX = 0): number {
  const chips = m.chips;
  if (!chips.length) return rightX;
  // The row shrinks to its budget instead of marching left over the
  // bowler's name when an over stretches with extras.
  let eff = size;
  while (eff > 14 && minX > 0 && chipsWidthC(ctx, m, eff) > rightX - minX) eff -= 2;
  ctx.font = font(900, eff * 0.5);
  const widths = chips.map((c) => Math.max(eff, ctx.measureText(c.label).width + eff * 0.5));
  let x = rightX - widths.reduce((a, b) => a + b, 0) - (chips.length - 1) * 5;
  const left = x;
  chips.forEach((c, i) => {
    chip(ctx, c, x, y + (size - eff) / 2, eff);
    x += (widths[i] ?? eff) + 5;
  });
  return left;
}

/** Floating capsules (Stadium / Neon Pills): team + score, batters, bowler + over —
 * each its own pill with air between, the strip underneath. Mirrors Pills. */
function drawPills(ctx: CanvasRenderingContext2D, m: ScoreModel, logo?: CanvasImageSource | null): void {
  const p = m.palette;
  const hasStrip = m.strip.length > 0 || m.facts.length > 0;
  const capH = 78;
  const y0 = FRAME.h - 28 - (hasStrip ? 30 : 0) - capH;
  const tc = broadcastColour(m.team.colour);

  // Capsule 1: badge, score, overs. Its width is measured from its content.
  ctx.font = font(900, 38);
  const scoreW = ctx.measureText(m.score).width;
  ctx.font = font(700, 17);
  const oversW = ctx.measureText(m.overs).width;
  const cap1W = 12 + 54 + 12 + scoreW + 10 + oversW + 22;
  shadowRect(ctx, 40, y0, cap1W, capH, capH / 2, p.bg, 14, 5);
  rounded(ctx, 40, y0, cap1W, capH, capH / 2);
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = p.panel;
  ctx.stroke();
  legacyDiscC(ctx, 40 + 12 + 27, y0 + capH / 2, 27, tc, m.team.short, logo);
  const ev = m.event;
  if (ev) {
    // Only the score+overs area flips; the logo disc stays (all-designs audit).
    ctx.save();
    rounded(ctx, 40, y0, cap1W, capH, capH / 2);
    ctx.clip();
    flipZoneC(ctx, 112, y0 + 8, cap1W - 80, capH - 16, ev);
    ctx.restore();
  } else {
    ctx.fillStyle = p.text;
    ctx.font = font(900, 38);
    ctx.fillText(m.score, 40 + 12 + 54 + 12, y0 + 52);
    ctx.fillStyle = p.muted;
    ctx.font = font(700, 17);
    ctx.fillText(m.overs, 40 + 12 + 54 + 12 + scoreW + 10, y0 + 52);
  }

  // Capsule 2: the batters, on the panel tone.
  const cap2X = 40 + cap1W + 10;
  const cap2W = 430;
  shadowRect(ctx, cap2X, y0, cap2W, capH, capH / 2, p.panel, 14, 5);
  rounded(ctx, cap2X, y0, cap2W, capH, capH / 2);
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = p.panel;
  ctx.stroke();
  battersLegacyC(ctx, m, cap2X + 20, cap2W - 40, y0 + 33);

  // Capsule 3: the bowler line, this over right-aligned.
  const cap3X = cap2X + cap2W + 10;
  const cap3W = FRAME.w - 40 - cap3X;
  shadowRect(ctx, cap3X, y0, cap3W, capH, capH / 2, p.bg, 14, 5);
  rounded(ctx, cap3X, y0, cap3W, capH, capH / 2);
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = p.panel;
  ctx.stroke();
  let pillsChipSize = 28;
  while (pillsChipSize > 18 && chipsWidthC(ctx, m, pillsChipSize) > cap3W - 250) pillsChipSize -= 2;
  const pillsChipsW = chipsWidthC(ctx, m, pillsChipSize);
  bowlerLineLegacyC(ctx, m, cap3X + 22, y0 + 48, 18, undefined, undefined, false, FRAME.w - 56 - pillsChipsW - 14 - (cap3X + 22));
  chipsRightC(ctx, m, FRAME.w - 56, y0 + capH / 2 - 14, pillsChipSize, cap3X + 22);

  if (hasStrip) stripLegacyC(ctx, m, 40, y0 + capH + 6, FRAME.w - 80);
}

/** Classic two-row TV ticker (Green Park): names and score on top, play below.
 * The facts ride the top row's right end — there is no separate strip. Mirrors Ticker. */
function drawTicker(ctx: CanvasRenderingContext2D, m: ScoreModel, logo?: CanvasImageSource | null): void {
  const p = m.palette;
  const y0 = FRAME.h - 28 - 125;
  const tc = broadcastColour(m.team.colour);
  shadowRect(ctx, 40, y0, FRAME.w - 80, 125, 3, p.bg, 12, 6);

  // Top row.
  ctx.fillStyle = p.bg;
  ctx.fillRect(40, y0, FRAME.w - 80, 64);
  ctx.fillStyle = tc;
  ctx.fillRect(40, y0, 10, 64);
  let tx = 66;
  if (logo) {
    legacyDiscC(ctx, tx + 20, y0 + 32, 20, tc, m.team.short, logo);
    tx += 48;
  }
  ctx.fillStyle = p.text;
  ctx.font = font(900, 25);
  const short = m.team.short.toUpperCase();
  ctx.fillText(short, tx, y0 + 41);
  tx += ctx.measureText(short).width;
  ctx.fillStyle = p.muted;
  ctx.font = font(600, 19);
  const vs = ` v ${m.opponent.toUpperCase()}`;
  ctx.fillText(vs, tx, y0 + 41);
  tx += ctx.measureText(vs).width + 18;
  // The score on its accent block; the flip fills the block.
  ctx.font = font(900, 36);
  const scoreW = ctx.measureText(m.score).width;
  const blockW = scoreW + 38;
  const ev = m.event;
  if (ev) {
    flipZoneC(ctx, tx, y0, blockW, 64, ev);
  } else {
    ctx.fillStyle = p.accent;
    ctx.fillRect(tx, y0, blockW, 64);
    ctx.fillStyle = readableOn(p.accent);
    ctx.font = font(900, 36);
    ctx.textAlign = 'center';
    ctx.fillText(m.score, tx + blockW / 2, y0 + 43);
    ctx.textAlign = 'left';
  }
  tx += blockW + 16;
  ctx.fillStyle = p.text;
  ctx.font = font(700, 20);
  ctx.fillText(`${m.overs} OV`, tx, y0 + 41);
  // Two facts at the right end.
  const facts = factWindowC(m, 2);
  const factItems = facts.length
    ? facts.map((f) => ({ text: f.text, hot: f.key === 'need' || f.urgent }))
    : m.strip.slice(0, 2).map((s) => ({ text: s.text, hot: s.hot }));
  ctx.font = font(800, 16);
  const fWidths = factItems.map((s) => ctx.measureText(s.text).width);
  let fx = FRAME.w - 56;
  for (let i = factItems.length - 1; i >= 0; i--) {
    fx -= fWidths[i] ?? 0;
    ctx.fillStyle = factItems[i]?.hot ? p.accent : p.muted;
    ctx.fillText(factItems[i]?.text ?? '', fx, y0 + 40);
    fx -= 20;
  }

  // The accent rule, then the play row on the panel.
  ctx.fillStyle = p.accent;
  ctx.fillRect(40, y0 + 64, FRAME.w - 80, 3);
  ctx.fillStyle = p.panel;
  ctx.fillRect(40, y0 + 67, FRAME.w - 80, 58);
  let px = 56;
  const base = y0 + 67 + 37;
  m.batters.forEach((b) => {
    ctx.font = font(b.onStrike ? 800 : 500, 20);
    ctx.fillStyle = p.text;
    const lead = b.onStrike ? '▸ ' : '';
    const name = fitText(ctx, `${lead}${b.name.toUpperCase()} `, 252);
    ctx.fillText(name, px, base);
    px += ctx.measureText(name).width;
    ctx.font = font(900, 20);
    ctx.fillText(String(b.runs), px, base);
    px += ctx.measureText(String(b.runs)).width;
    ctx.font = font(500, 20);
    ctx.fillStyle = p.muted;
    const balls = ` (${b.balls})`;
    ctx.fillText(balls, px, base);
    px += ctx.measureText(balls).width + 18;
  });
  if (m.bowler) {
    ctx.font = font(700, 20);
    ctx.fillStyle = p.muted;
    const bn = m.bowler.name.toUpperCase();
    ctx.font = font(900, 20);
    const tickerFigW = ctx.measureText(` ${m.bowler.figures}`).width;
    ctx.font = font(700, 20);
    const bnShown = fitText(ctx, bn, Math.max(40, FRAME.w - 56 - chipsWidthC(ctx, m, 26) - 14 - px - tickerFigW));
    ctx.fillText(bnShown, px, base);
    px += ctx.measureText(bnShown).width;
    ctx.font = font(900, 20);
    ctx.fillStyle = p.accent;
    ctx.fillText(` ${m.bowler.figures}`, px, base);
  }
  chipsRightC(ctx, m, FRAME.w - 56, y0 + 67 + 16, 26, px + 12);
}

/** One slanted segment of the Angled bar: a parallelogram leaning like the RN skew. */
function slantFillC(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, slant: number, fillStyle: string): void {
  ctx.beginPath();
  ctx.moveTo(x + slant, y);
  ctx.lineTo(x + w, y);
  ctx.lineTo(x + w - slant, y + h);
  ctx.lineTo(x, y + h);
  ctx.closePath();
  ctx.fillStyle = fillStyle;
  ctx.fill();
}

/** Sport (Sunset / Desert): slanted segments with gaps, a team-colour stripe and
 * heavy italic figures, the strip underneath. Mirrors Angled. */
function drawAngled(ctx: CanvasRenderingContext2D, m: ScoreModel, logo?: CanvasImageSource | null): void {
  const p = m.palette;
  const hasStrip = m.strip.length > 0 || m.facts.length > 0;
  const segH = 86;
  const y0 = FRAME.h - 28 - (hasStrip ? 30 : 0) - 5 - 6 - segH;
  const slant = 25;
  const tc = broadcastColour(m.team.colour);

  // Segment 1: the team, on its own colour.
  ctx.font = font(900, 32, true);
  const shortW = ctx.measureText(m.team.short.toUpperCase()).width;
  const logoW = logo ? 58 : 0;
  const seg1W = 34 + logoW + shortW + 36;
  slantFillC(ctx, 48, y0, seg1W, segH, slant, tc);
  if (logo) legacyDiscC(ctx, 48 + 34 + 23, y0 + segH / 2, 23, tc, m.team.short, logo);
  ctx.fillStyle = m.team.text;
  ctx.font = font(900, 32, true);
  ctx.fillText(m.team.short.toUpperCase(), 48 + 34 + logoW, y0 + 57);

  // Segment 2: the score; the flip fills it.
  const seg2X = 48 + seg1W + 8;
  ctx.font = font(900, 43, true);
  const scoreW = ctx.measureText(m.score).width;
  const seg2W = scoreW + 68;
  const ev = m.event;
  if (ev) {
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(seg2X + slant, y0);
    ctx.lineTo(seg2X + seg2W, y0);
    ctx.lineTo(seg2X + seg2W - slant, y0 + segH);
    ctx.lineTo(seg2X, y0 + segH);
    ctx.closePath();
    ctx.clip();
    flipZoneC(ctx, seg2X, y0, seg2W, segH, ev);
    ctx.restore();
  } else {
    slantFillC(ctx, seg2X, y0, seg2W, segH, slant, p.bg);
    ctx.fillStyle = p.text;
    ctx.font = font(900, 43, true);
    ctx.fillText(m.score, seg2X + 36, y0 + 52);
    ctx.fillStyle = p.accent;
    ctx.font = font(800, 16);
    ctx.fillText(`${m.overs} OV`, seg2X + 36, y0 + 74);
  }

  // Segment 3: the batters on the panel.
  const seg3X = seg2X + seg2W + 8;
  const seg3W = 424;
  slantFillC(ctx, seg3X, y0, seg3W, segH, slant, p.panel);
  battersLegacyC(ctx, m, seg3X + 36, seg3W - 66, y0 + 35);

  // Segment 4: the bowler and this over, right-aligned.
  const seg4X = seg3X + seg3W + 8;
  const seg4W = FRAME.w - 48 - seg4X;
  slantFillC(ctx, seg4X, y0, seg4W, segH, slant, p.bg);
  if (m.bowler) {
    ctx.font = font(800, 18, true);
    const name = m.bowler.name.toUpperCase();
    const nameW = ctx.measureText(name).width;
    ctx.font = font(900, 18, true);
    const fig = ` ${m.bowler.figures}`;
    const figW = ctx.measureText(fig).width;
    ctx.fillStyle = p.accent;
    ctx.fillText(fig, seg4X + seg4W - 34 - figW, y0 + 34);
    ctx.fillStyle = p.text;
    ctx.font = font(800, 18, true);
    ctx.fillText(fitText(ctx, name, seg4W - 68 - figW), seg4X + seg4W - 34 - figW - nameW, y0 + 34);
  } else {
    ctx.fillStyle = p.text;
    ctx.font = font(800, 18, true);
    ctx.textAlign = 'right';
    ctx.fillText(m.opponent.toUpperCase(), seg4X + seg4W - 34, y0 + 34);
    ctx.textAlign = 'left';
  }
  chipsRightC(ctx, m, seg4X + seg4W - 34, y0 + 48, 26);

  // The team-colour stripe under the segments, then the strip.
  slantFillC(ctx, 54, y0 + segH + 6, FRAME.w - 108, 5, 3, tc);
  if (hasStrip) stripLegacyC(ctx, m, 40, y0 + segH + 17, FRAME.w - 80);
}

/** Compact corner box (Clean White): a small card that leaves the picture clear —
 * a team-colour header, the play, and a facts footer. No separate strip. Mirrors Corner. */
function drawCorner(ctx: CanvasRenderingContext2D, m: ScoreModel, logo?: CanvasImageSource | null): void {
  const p = m.palette;
  const cardW = 404;
  const x0 = 40;
  const footItems = m.facts.length
    ? factWindowC(m, 2).map((f) => ({ text: f.text, hot: f.key === 'need' || f.urgent }))
    : m.strip.map((s) => ({ text: s.text, hot: s.hot }));
  const footH = footItems.length ? 36 : 0;
  const bodyH = 188;
  const cardH = 46 + bodyH + footH;
  const y0 = FRAME.h - 28 - cardH;
  const tc = broadcastColour(m.team.colour);

  shadowRect(ctx, x0, y0, cardW, cardH, 16, p.bg, 16, 7);
  // Header on the team colour.
  ctx.save();
  rounded(ctx, x0, y0, cardW, cardH, 16);
  ctx.clip();
  ctx.fillStyle = tc;
  ctx.fillRect(x0, y0, cardW, 46);
  ctx.fillStyle = 'rgba(0,0,0,0.18)';
  ctx.fillRect(x0, y0 + 43.5, cardW, 2.5);
  ctx.restore();
  let hx = x0 + 16;
  if (logo) {
    legacyDiscC(ctx, hx + 17, y0 + 23, 17, tc, m.team.short, logo);
    hx += 42;
  }
  ctx.fillStyle = readableOn(tc);
  ctx.font = font(900, 19);
  ctx.fillText(`${m.team.short.toUpperCase()} v ${m.opponent.toUpperCase()}`, hx, y0 + 30);
  ctx.beginPath();
  ctx.arc(x0 + cardW - 18, y0 + 23, 4.5, 0, Math.PI * 2);
  ctx.fillStyle = readableOn(tc);
  ctx.globalAlpha = 0.85;
  ctx.fill();
  ctx.globalAlpha = 1;

  // The play.
  const bodyY = y0 + 46;
  const ev = m.event;
  ctx.font = font(900, 40);
  const scoreW = ctx.measureText(m.score).width;
  if (ev) {
    flipZoneC(ctx, x0 + 10, bodyY + 6, scoreW + 130, 48, ev);
  } else {
    ctx.fillStyle = p.text;
    ctx.fillText(m.score, x0 + 16, bodyY + 46);
    ctx.fillStyle = p.muted;
    ctx.font = font(700, 17);
    ctx.fillText(`${m.overs} OV`, x0 + 16 + scoreW + 10, bodyY + 46);
  }
  battersLegacyC(ctx, m, x0 + 16, cardW - 32, bodyY + 82, 19, 20, 15, 27);
  if (m.bowler) {
    ctx.font = font(700, 16);
    ctx.fillStyle = p.muted;
    const bn = m.bowler.name.toUpperCase();
    ctx.fillText(bn, x0 + 16, bodyY + 82 + 27 + 22);
    ctx.font = font(900, 16);
    ctx.fillStyle = p.accent;
    ctx.fillText(` ${m.bowler.figures}`, x0 + 16 + ctx.measureText(bn).width, bodyY + 82 + 27 + 22);
  }
  let cx = x0 + 16;
  m.chips.forEach((c) => {
    cx += chip(ctx, c, cx, bodyY + bodyH - 40, 26) + 5;
  });

  // The facts footer on the panel.
  if (footH) {
    ctx.save();
    rounded(ctx, x0, y0, cardW, cardH, 16);
    ctx.clip();
    ctx.fillStyle = p.panel;
    ctx.fillRect(x0, y0 + cardH - footH, cardW, footH);
    ctx.restore();
    ctx.save();
    rounded(ctx, x0, y0, cardW, cardH, 16);
    ctx.clip();
    let fx = x0 + 16;
    ctx.font = font(800, 15);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    for (const s of footItems) {
      ctx.fillStyle = s.hot ? p.accent : p.text;
      ctx.fillText(s.text, fx, y0 + cardH - 13);
      fx += ctx.measureText(s.text).width + 14;
    }
    ctx.restore();
  }
}

/** Frosted glass (Glass / Frost): one soft translucent bar with a thin light edge —
 * badge, score, batters, bowler + over between hairline dividers, the strip
 * underneath. Mirrors Glass. */
function drawGlassBar(ctx: CanvasRenderingContext2D, m: ScoreModel, logo?: CanvasImageSource | null): void {
  const p = m.palette;
  const hasStrip = m.strip.length > 0 || m.facts.length > 0;
  const barH = 86;
  const y0 = FRAME.h - 28 - (hasStrip ? 30 : 0) - barH;
  const r = Math.min(m.corner, 22);
  const tc = broadcastColour(m.team.colour);
  shadowRect(ctx, 40, y0, FRAME.w - 80, barH, r, p.bg, 12, 6);
  rounded(ctx, 40, y0, FRAME.w - 80, barH, r);
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = 'rgba(255,255,255,0.28)';
  ctx.stroke();

  legacyDiscC(ctx, 40 + 14 + 26, y0 + barH / 2, 26, tc, m.team.short, logo);
  const ev = m.event;
  if (ev) {
    flipZoneC(ctx, 108, y0 + 6, 224, barH - 12, ev);
  } else {
    ctx.fillStyle = p.text;
    ctx.font = font(900, 37);
    ctx.fillText(m.score, 118, y0 + 49);
    ctx.fillStyle = p.muted;
    ctx.font = font(700, 15);
    ctx.fillText(`${m.overs} OV`, 118, y0 + 71);
  }
  ctx.fillStyle = p.panel;
  ctx.fillRect(344, y0 + 10, 1.5, barH - 20);
  battersLegacyC(ctx, m, 368, 470, y0 + 35);
  ctx.fillRect(862, y0 + 10, 1.5, barH - 20);
  bowlerLineLegacyC(ctx, m, 890, y0 + 36, 17, undefined, undefined, false, FRAME.w - 56 - 890);
  chipsRightC(ctx, m, FRAME.w - 56, y0 + 50, 26);

  if (hasStrip) stripLegacyC(ctx, m, 40, y0 + barH + 6, FRAME.w - 80);
}

/** Split: the batting side's colour holds team and score; the dark half holds the
 * play, with the rotating fact filling its right end. Mirrors Split. */
function drawSplit(ctx: CanvasRenderingContext2D, m: ScoreModel, logo?: CanvasImageSource | null): void {
  const p = m.palette;
  const hasStrip = m.strip.length > 0 || m.facts.length > 0;
  const barH = 104;
  const y0 = FRAME.h - 28 - (hasStrip ? 30 : 0) - barH;
  const tc = broadcastColour(m.team.colour);
  const leftW = 216;
  shadowRect(ctx, 40, y0, FRAME.w - 80, barH, 6, p.bg, 12, 6);
  // The colour block: a trapezoid, its right edge slanting in as it drops.
  ctx.save();
  rounded(ctx, 40, y0, FRAME.w - 80, barH, 6);
  ctx.clip();
  ctx.beginPath();
  ctx.moveTo(40, y0);
  ctx.lineTo(40 + leftW, y0);
  ctx.lineTo(40 + leftW - 32, y0 + barH);
  ctx.lineTo(40, y0 + barH);
  ctx.closePath();
  ctx.fillStyle = tc;
  ctx.fill();
  ctx.restore();

  if (logo) legacyDiscC(ctx, 40 + 20 + 24, y0 + 26, 24, tc, m.team.short, logo);
  ctx.fillStyle = readableOn(tc);
  ctx.globalAlpha = 0.92;
  ctx.font = font(800, 16);
  ctx.fillText(m.team.short.toUpperCase(), 62, y0 + 38);
  ctx.globalAlpha = 1;
  const ev = m.event;
  if (ev) {
    // Only the score line flips; logo + short stay (all-designs audit).
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(40, y0);
    ctx.lineTo(40 + leftW, y0);
    ctx.lineTo(40 + leftW - 32, y0 + barH);
    ctx.lineTo(40, y0 + barH);
    ctx.closePath();
    ctx.clip();
    flipZoneC(ctx, 54, y0 + 48, leftW - 70, barH - 56, ev);
    ctx.restore();
  } else {
    ctx.font = font(900, 40);
    ctx.fillText(fitText(ctx, m.score, leftW - 44), 62, y0 + 92);
  }

  // The dark half: batters + overs + the fact on the first line, bowler + over below.
  const rx = 40 + leftW + 26;
  let bx = rx;
  const base1 = y0 + 40;
  const splitFact = factWindowC(m, 1)[0];
  ctx.font = font(800, 20);
  const splitFactW = splitFact ? Math.min(300, ctx.measureText(splitFact.text).width + 24) : 0;
  const splitNameBudget = Math.max(120, (FRAME.w - 56 - splitFactW - rx - 110) / Math.max(1, m.batters.length));
  m.batters.forEach((b) => {
    ctx.font = font(b.onStrike ? 800 : 500, 20);
    ctx.fillStyle = p.text;
    const lead = b.onStrike ? '▸ ' : '';
    const name = fitText(ctx, `${lead}${b.name.toUpperCase()} `, splitNameBudget);
    ctx.fillText(name, bx, base1);
    bx += ctx.measureText(name).width;
    ctx.font = font(900, 20);
    ctx.fillStyle = p.accent;
    ctx.fillText(String(b.runs), bx, base1);
    bx += ctx.measureText(String(b.runs)).width;
    ctx.font = font(500, 16);
    ctx.fillStyle = p.muted;
    const balls = ` (${b.balls})`;
    ctx.fillText(balls, bx, base1);
    bx += ctx.measureText(balls).width + 18;
  });
  ctx.font = font(700, 17);
  ctx.fillStyle = p.muted;
  ctx.fillText(`${m.overs} OV`, bx, base1);
  const fact = factWindowC(m, 1)[0];
  if (fact) {
    ctx.font = font(800, 20);
    ctx.fillStyle = fact.key === 'need' || fact.urgent ? p.accent : p.text;
    ctx.textAlign = 'right';
    ctx.fillText(fitText(ctx, fact.text, Math.max(60, FRAME.w - 56 - bx - 90)), FRAME.w - 56, base1);
    ctx.textAlign = 'left';
  }
  bowlerLineLegacyC(ctx, m, rx, y0 + 78, 17);
  chipsRightC(ctx, m, FRAME.w - 56, y0 + 62, 26);

  if (hasStrip) stripLegacyC(ctx, m, 40, y0 + barH + 6, FRAME.w - 80);
}

/** Stack: an upright card in the corner, one fact per line, the picture left clear.
 * No separate strip — the fact closes the card. Mirrors Stack. */
function drawStack(ctx: CanvasRenderingContext2D, m: ScoreModel, logo?: CanvasImageSource | null): void {
  const p = m.palette;
  const cardW = 420;
  const x0 = 40;
  const headerH = 74;
  const bandH = 68;
  const lowerH = 106;
  const cardH = headerH + bandH + lowerH;
  const y0 = FRAME.h - 28 - cardH;
  const tc = broadcastColour(m.team.colour);
  shadowRect(ctx, x0, y0, cardW, cardH, 16, p.bg, 12, 6);
  ctx.save();
  rounded(ctx, x0, y0, cardW, cardH, 16);
  ctx.clip();
  ctx.fillStyle = tc;
  ctx.fillRect(x0, y0, 8, cardH);
  ctx.fillStyle = p.panel;
  ctx.fillRect(x0, y0 + headerH, cardW, bandH);
  ctx.restore();

  let hx = x0 + 18;
  if (logo) {
    legacyDiscC(ctx, hx + 22, y0 + 37, 22, tc, m.team.short, logo);
    hx += 52;
  }
  ctx.fillStyle = p.muted;
  ctx.font = font(800, 17);
  const shortText = m.team.short.toUpperCase();
  ctx.fillText(shortText, hx, y0 + 42);
  const shortW = ctx.measureText(shortText).width;
  const ev = m.event;
  ctx.font = font(900, 48);
  const scoreW = ctx.measureText(m.score).width;
  if (ev) {
    flipZoneC(ctx, hx + shortW + 6, y0 + 34, scoreW + 96, 38, ev);
  } else {
    ctx.fillStyle = p.text;
    ctx.font = font(900, 48);
    ctx.fillText(m.score, hx + shortW + 10, y0 + 58);
    ctx.fillStyle = p.accent;
    ctx.font = font(800, 18);
    ctx.fillText(m.overs, hx + shortW + 10 + scoreW + 10, y0 + 58);
  }
  battersLegacyC(ctx, m, x0 + 18, cardW - 36, y0 + headerH + 30, 20, 21, 16, 29);
  bowlerLineLegacyC(ctx, m, x0 + 18, y0 + headerH + bandH + 32, 17);
  let cx = x0 + 18;
  m.chips.forEach((c) => {
    cx += chip(ctx, c, cx, y0 + headerH + bandH + 44, 26) + 5;
  });
  const fact = factWindowC(m, 1)[0];
  const factText = fact ? fact.text : m.strip.map((s) => s.text).join('  ·  ');
  if (factText) {
    ctx.font = font(700, 15);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = fact && (fact.key === 'need' || fact.urgent) ? p.accent : p.muted;
    ctx.fillText(fitText(ctx, factText, cardW - 36), x0 + 18, y0 + cardH - 12);
  }
}

/** Minimal: one quiet pill on a soft shade; the video stays the hero. No strip. */
function drawMinimal(ctx: CanvasRenderingContext2D, m: ScoreModel, logo?: CanvasImageSource | null): void {
  const p = m.palette;
  const pillH = 66;
  const y0 = FRAME.h - 28 - pillH;
  const tc = broadcastColour(m.team.colour);
  // Measure first: the pill hugs its content.
  ctx.font = font(900, 36);
  const headW = ctx.measureText(`${m.team.short.toUpperCase()} ${m.score}`).width;
  ctx.font = font(700, 20);
  const oversW = ctx.measureText(` (${m.overs.split(' ')[0]})`).width;
  const striker = m.batters.find((b) => b.onStrike);
  ctx.font = font(700, 23);
  const strikerText = striker ? `${striker.name.toUpperCase()} ${striker.runs}*` : '';
  const strikerW = striker ? ctx.measureText(strikerText).width : 0;
  const lastChips = m.chips.slice(-3);
  ctx.font = font(900, 13);
  const chipsW = lastChips.reduce((a, c) => a + Math.max(26, ctx.measureText(c.label).width + 13), 0) + Math.max(0, lastChips.length - 1) * 5;
  const logoW = logo ? 42 : 13;
  const pillW = 24 + logoW + 16 + headW + oversW + (striker ? 18 + strikerW : 0) + (lastChips.length ? 16 + chipsW : 0) + 24;
  shadowRect(ctx, 40, y0, pillW, pillH, pillH / 2, p.bg, 16, 7);
  ctx.fillStyle = 'rgba(255,255,255,0.35)';
  ctx.fillRect(40 + 24, y0, pillW - 48, 1.5);
  ctx.fillStyle = 'rgba(0,0,0,0.18)';
  ctx.fillRect(40 + 24, y0 + pillH - 2, pillW - 48, 2);

  let tx = 40 + 24;
  if (logo) {
    legacyDiscC(ctx, tx + 21, y0 + pillH / 2, 21, tc, m.team.short, logo);
    tx += 42;
  } else {
    ctx.beginPath();
    ctx.arc(tx + 6.5, y0 + pillH / 2, 6.5, 0, Math.PI * 2);
    ctx.fillStyle = tc;
    ctx.fill();
    tx += 13;
  }
  tx += 16;
  const ev = m.event;
  if (ev) {
    flipZoneC(ctx, tx - 6, y0 + 8, headW + oversW + 12, pillH - 16, ev);
  } else {
    ctx.font = font(900, 36);
    ctx.fillStyle = p.text;
    const head = `${m.team.short.toUpperCase()} ${m.score}`;
    ctx.fillText(head, tx, y0 + 45);
    ctx.font = font(700, 20);
    ctx.fillStyle = p.muted;
    ctx.fillText(` (${m.overs.split(' ')[0]})`, tx + headW, y0 + 45);
  }
  tx += headW + oversW;
  if (striker) {
    tx += 18;
    ctx.font = font(700, 23);
    ctx.fillStyle = p.text;
    ctx.fillText(strikerText, tx, y0 + 43);
    tx += strikerW;
  }
  if (lastChips.length) {
    tx += 16;
    lastChips.forEach((c) => {
      tx += chip(ctx, c, tx, y0 + pillH / 2 - 13, 26) + 5;
    });
  }
}

/** Tab: a slim full-width strip with the score standing up from it like a folder tab,
 * the strip underneath. Mirrors Tab. */
function drawTab(ctx: CanvasRenderingContext2D, m: ScoreModel, logo?: CanvasImageSource | null): void {
  const p = m.palette;
  const hasStrip = m.strip.length > 0 || m.facts.length > 0;
  const bodyH = 80;
  const tagH = 54;
  const y0 = FRAME.h - 28 - (hasStrip ? 30 : 0) - bodyH - tagH;
  const tc = broadcastColour(m.team.colour);
  // The tag's content, measured so the tag hugs it.
  ctx.font = font(900, 40);
  const scoreW = ctx.measureText(m.score).width;
  ctx.font = font(800, 17);
  const oversW = ctx.measureText(`${m.overs} OV`).width;
  ctx.font = font(900, 21);
  const shortW = ctx.measureText(m.team.short.toUpperCase()).width;
  const logoW = logo ? 44 : 0;
  const tagW = 20 + logoW + shortW + 14 + scoreW + 12 + oversW + 20;

  // The body first (the tag stands over its top-left corner, so that corner is
  // square; the other three are rounded).
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.35)';
  ctx.shadowBlur = 16;
  ctx.shadowOffsetY = 7;
  ctx.beginPath();
  ctx.roundRect(40, y0 + tagH, FRAME.w - 80, bodyH, [0, 12, 12, 12]);
  ctx.fillStyle = p.bg;
  ctx.fill();
  ctx.restore();
  battersLegacyC(ctx, m, 60, 700, y0 + tagH + 33);
  bowlerLineLegacyC(ctx, m, 800, y0 + tagH + 30, 17, undefined, undefined, false, FRAME.w - 56 - 800);
  chipsRightC(ctx, m, FRAME.w - 56, y0 + tagH + 44, 26);

  // The tag.
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.35)';
  ctx.shadowBlur = 12;
  ctx.shadowOffsetY = 5;
  ctx.beginPath();
  ctx.roundRect(40, y0, tagW, tagH + 8, [12, 12, 0, 0]);
  ctx.fillStyle = p.bg;
  ctx.fill();
  ctx.restore();
  ctx.fillStyle = tc;
  ctx.fillRect(40, y0, tagW, 5);
  let tx = 40 + 20;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  if (logo) {
    legacyDiscC(ctx, tx + 17, y0 + tagH / 2 + 3, 17, tc, m.team.short, logo);
    tx += 44;
  }
  const ev = m.event;
  if (ev) {
    flipZoneC(ctx, tx - 4, y0 + 8, tagW - (tx - 40) - 12, tagH - 12, ev);
  } else {
    ctx.fillStyle = p.text;
    ctx.font = font(900, 21);
    ctx.fillText(m.team.short.toUpperCase(), tx, y0 + 37);
    tx += shortW + 14;
    ctx.font = font(900, 40);
    ctx.fillText(m.score, tx, y0 + 42);
    tx += scoreW + 12;
    ctx.fillStyle = p.accent;
    ctx.font = font(800, 17);
    ctx.fillText(`${m.overs} OV`, tx, y0 + 42);
  }

  if (hasStrip) stripLegacyC(ctx, m, 40, y0 + tagH + bodyH + 6, FRAME.w - 80);
}

/** Gold ribbon: a notched gold banner with team and score over a dark plate,
 * the strip underneath. Mirrors Ribbon. */
function drawRibbon(ctx: CanvasRenderingContext2D, m: ScoreModel, logo?: CanvasImageSource | null): void {
  const p = m.palette;
  const hasStrip = m.strip.length > 0 || m.facts.length > 0;
  const plateH = 84;
  const banH = 58;
  const y0 = FRAME.h - 28 - (hasStrip ? 30 : 0) - plateH + 8 - banH;
  const tc = broadcastColour(m.team.colour);
  // The plate first (the banner overlaps its top edge).
  shadowRect(ctx, 40, y0 + banH - 8, FRAME.w - 80, plateH, 6, p.bg, 16, 7);
  ctx.fillStyle = p.accent;
  ctx.fillRect(40, y0 + banH - 8 + plateH - 4, FRAME.w - 80, 4);
  battersLegacyC(ctx, m, 60, 700, y0 + banH - 8 + 40);
  bowlerLineLegacyC(ctx, m, 800, y0 + banH - 8 + 36, 17, undefined, undefined, false, FRAME.w - 56 - 800);
  chipsRightC(ctx, m, FRAME.w - 56, y0 + banH - 8 + 50, 26);

  // The banner: gold gradient, notch triangles at both ends.
  ctx.font = font(900, 37);
  const scoreW = ctx.measureText(m.score).width;
  ctx.font = font(900, 24);
  const shortW = ctx.measureText(m.team.short.toUpperCase()).width;
  ctx.font = font(800, 17);
  const oversW = ctx.measureText(m.overs).width;
  const logoW = logo ? 46 : 28;
  const banW = 24 + logoW + shortW + 16 + scoreW + 14 + oversW + 24;
  const banX = 40 + 12;
  const grad = ctx.createLinearGradient(0, y0, 0, y0 + banH);
  grad.addColorStop(0, p.accent);
  grad.addColorStop(1, '#B8860B');
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.45)';
  ctx.shadowBlur = 14;
  ctx.shadowOffsetY = 6;
  ctx.fillStyle = grad;
  ctx.fillRect(banX + 18, y0, banW, banH);
  ctx.beginPath();
  ctx.moveTo(banX + 18, y0);
  ctx.lineTo(banX, y0 + banH / 2);
  ctx.lineTo(banX + 18, y0 + banH);
  ctx.closePath();
  ctx.fillStyle = p.accent;
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(banX + 18 + banW, y0);
  ctx.lineTo(banX + 18 + banW + 18, y0 + banH / 2);
  ctx.lineTo(banX + 18 + banW, y0 + banH);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
  let tx = banX + 18 + 24;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  if (logo) {
    legacyDiscC(ctx, tx + 18, y0 + banH / 2, 18, tc, m.team.short, logo);
    tx += 46;
  } else {
    ctx.beginPath();
    ctx.arc(tx + 9, y0 + banH / 2, 9, 0, Math.PI * 2);
    ctx.fillStyle = tc;
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = '#FFFFFF';
    ctx.stroke();
    tx += 28;
  }
  const ev = m.event;
  if (ev) {
    flipZoneC(ctx, tx - 4, y0 + 6, banW - (tx - banX - 18) - 16, banH - 12, ev);
  } else {
    ctx.fillStyle = '#1A1205';
    ctx.font = font(900, 24);
    ctx.fillText(m.team.short.toUpperCase(), tx, y0 + 38);
    tx += shortW + 16;
    ctx.font = font(900, 37);
    ctx.fillText(m.score, tx, y0 + 41);
    tx += scoreW + 14;
    ctx.fillStyle = '#3A2A00';
    ctx.font = font(800, 17);
    ctx.fillText(m.overs, tx, y0 + 41);
  }

  if (hasStrip) stripLegacyC(ctx, m, 40, y0 + banH - 8 + plateH + 6, FRAME.w - 80);
}

/** Neon line: black glass edged with a glowing line and the team colour under
 * the score, the strip underneath. Mirrors NeonLine. */
function drawNeonLine(ctx: CanvasRenderingContext2D, m: ScoreModel, logo?: CanvasImageSource | null): void {
  const p = m.palette;
  const hasStrip = m.strip.length > 0 || m.facts.length > 0;
  const barH = 86;
  const y0 = FRAME.h - 28 - (hasStrip ? 30 : 0) - barH;
  const r = Math.min(m.corner, 16);
  const tc = broadcastColour(m.team.colour);
  ctx.save();
  ctx.shadowColor = p.accent;
  ctx.shadowBlur = 20;
  rounded(ctx, 40, y0, FRAME.w - 80, barH, r);
  ctx.fillStyle = p.bg;
  ctx.fill();
  ctx.restore();
  rounded(ctx, 40, y0, FRAME.w - 80, barH, r);
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = p.accent;
  ctx.stroke();

  let tx = 40 + 18;
  if (logo) {
    legacyDiscC(ctx, tx + 21, y0 + barH / 2, 21, tc, m.team.short, logo);
    tx += 52;
  }
  ctx.fillStyle = p.accent;
  ctx.font = font(900, 24);
  const short = m.team.short.toUpperCase();
  ctx.fillText(short, tx, y0 + 52);
  tx += ctx.measureText(short).width + 14;
  const ev = m.event;
  ctx.font = font(900, 40);
  const scoreW = ctx.measureText(m.score).width;
  if (ev) {
    flipZoneC(ctx, tx - 4, y0 + 8, scoreW + 90, barH - 16, ev);
  } else {
    ctx.fillStyle = p.text;
    ctx.fillText(m.score, tx, y0 + 50);
    ctx.fillStyle = tc;
    rounded(ctx, tx, y0 + 58, scoreW, 4, 2);
    ctx.fill();
    ctx.fillStyle = p.muted;
    ctx.font = font(700, 17);
    ctx.fillText(m.overs, tx + scoreW + 12, y0 + 50);
  }
  tx += scoreW + 110;
  battersLegacyC(ctx, m, tx, 400, y0 + 35);
  bowlerLineLegacyC(ctx, m, 880, y0 + 33, 17, undefined, undefined, false, FRAME.w - 56 - 880);
  chipsRightC(ctx, m, FRAME.w - 56, y0 + 48, 26);

  if (hasStrip) stripLegacyC(ctx, m, 40, y0 + barH + 6, FRAME.w - 80);
}

/** Blocks: square tiles side by side, each with a small label over its figure,
 * bevelled top and bottom edges. No strip. Mirrors Blocks. */
function drawBlocks(ctx: CanvasRenderingContext2D, m: ScoreModel, logo?: CanvasImageSource | null): void {
  const p = m.palette;
  const tileH = 80;
  const y0 = FRAME.h - 28 - tileH;
  const tc = broadcastColour(m.team.colour);
  const tile = (x: number, w: number, bg: string, label: string, fg: string): void => {
    shadowRect(ctx, x, y0, w, tileH, 0, bg, 16, 7);
    ctx.fillStyle = 'rgba(255,255,255,0.20)';
    ctx.fillRect(x, y0, w, 2.5);
    ctx.fillStyle = 'rgba(0,0,0,0.28)';
    ctx.fillRect(x, y0 + tileH - 2.5, w, 2.5);
    ctx.font = font(800, 13);
    ctx.fillStyle = fg;
    ctx.globalAlpha = 0.7;
    ctx.fillText(label, x + 16, y0 + 24);
    ctx.globalAlpha = 1;
  };
  const big = (s: string, size = 30): number => {
    ctx.font = font(900, size);
    return ctx.measureText(s).width;
  };
  let tx = 40;
  // TEAM
  ctx.font = font(900, 30);
  const shortW = ctx.measureText(m.team.short.toUpperCase()).width;
  const teamTileW = Math.max(150, 16 + (logo ? 48 : 0) + shortW + 18);
  tile(tx, teamTileW, tc, 'TEAM', readableOn(tc));
  if (logo) legacyDiscC(ctx, tx + 16 + 19, y0 + 52, 19, tc, m.team.short, logo);
  ctx.fillStyle = readableOn(tc);
  ctx.font = font(900, 30);
  ctx.fillText(m.team.short.toUpperCase(), tx + 16 + (logo ? 48 : 0), y0 + 62);
  tx += teamTileW + 5;
  // SCORE (the flip fills this tile)
  const scoreW = big(m.score);
  const scoreTileW = Math.max(130, scoreW + 34);
  tile(tx, scoreTileW, p.bg, 'SCORE', p.text);
  const ev = m.event;
  if (ev) {
    flipZoneC(ctx, tx + 3, y0 + 28, scoreTileW - 6, tileH - 34, ev);
  } else {
    ctx.fillStyle = p.text;
    ctx.font = font(900, 30);
    ctx.fillText(m.score, tx + 16, y0 + 62);
  }
  tx += scoreTileW + 5;
  // OVERS
  const oversText = m.overs.split(' ')[0] ?? '';
  const oversW = big(oversText);
  const oversTileW = Math.max(110, oversW + 34);
  tile(tx, oversTileW, p.bg, 'OVERS', p.text);
  ctx.fillStyle = p.accent;
  ctx.font = font(900, 30);
  ctx.fillText(oversText, tx + 16, y0 + 62);
  tx += oversTileW + 5;
  // The two batters + THIS OVER share what is left of the frame: the
  // tiles used to size to content and march off the right edge with
  // long names (2026-12-13 audit: THIS OVER clipped by the frame).
  // Batter lines shrink to their tile; chips shrink to theirs.
  ctx.font = font(900, 13);
  const chipsW = m.chips.reduce((a, c) => a + Math.max(26, ctx.measureText(c.label).width + 13), 0) + Math.max(0, m.chips.length - 1) * 5;
  const restW = FRAME.w - 40 - tx;
  const overTileW = Math.min(Math.max(170, chipsW + 34), Math.max(150, restW * 0.36));
  const batterTileW = Math.max(150, (restW - overTileW - 10) / Math.max(1, m.batters.length));
  m.batters.forEach((b, i) => {
    const line = `${b.name.toUpperCase()} ${b.runs} (${b.balls})`;
    tile(tx, batterTileW, p.panel, i === 0 || b.onStrike ? 'ON STRIKE' : 'BATTER', p.text);
    ctx.fillStyle = p.text;
    ctx.font = font(b.onStrike ? 800 : 600, 21);
    ctx.fillText(fitText(ctx, line, batterTileW - 28), tx + 16, y0 + 58);
    tx += batterTileW + 5;
  });
  tile(tx, overTileW, p.bg, 'THIS OVER', p.text);
  let chipSize = 26;
  while (chipSize > 14 && chipsWidthC(ctx, m, chipSize) > overTileW - 28) chipSize -= 2;
  let cx = tx + 16;
  m.chips.forEach((c) => {
    cx += chip(ctx, c, cx, y0 + 40 + (26 - chipSize) / 2, chipSize) + 5;
  });
}

/** Badge: a big round team badge with the score, overlapping a rounded info bar.
 * No strip. Mirrors Badge. */
function drawBadge(ctx: CanvasRenderingContext2D, m: ScoreModel, logo?: CanvasImageSource | null): void {
  const p = m.palette;
  const tc = broadcastColour(m.team.colour);
  const barH = 84;
  const barY = FRAME.h - 28 - barH;
  const discR = 66;
  const discCx = 40 + discR;
  const discCy = barY + barH / 2;
  const barX = discCx + discR - 40;
  shadowRect(ctx, barX, barY, FRAME.w - 40 - barX, barH, barH / 2, p.bg, 12, 6);
  battersLegacyC(ctx, m, barX + 56, 620, barY + 34);
  bowlerLineLegacyC(ctx, m, 900, barY + 32, 17, undefined, undefined, false, FRAME.w - 56 - 900);
  chipsRightC(ctx, m, FRAME.w - 56, barY + 46, 24);

  // The disc stands over the bar's left end.
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.35)';
  ctx.shadowBlur = 12;
  ctx.shadowOffsetY = 6;
  ctx.beginPath();
  ctx.arc(discCx, discCy, discR, 0, Math.PI * 2);
  ctx.fillStyle = tc;
  ctx.fill();
  ctx.restore();
  ctx.beginPath();
  ctx.arc(discCx, discCy, discR, 0, Math.PI * 2);
  ctx.lineWidth = 5;
  ctx.strokeStyle = p.accent;
  ctx.stroke();
  if (logo) {
    legacyDiscC(ctx, discCx, discCy - 24, 30, tc, m.team.short, logo);
  } else {
    ctx.fillStyle = readableOn(tc);
    ctx.font = font(800, 17);
    ctx.textAlign = 'center';
    ctx.fillText(m.team.short.toUpperCase(), discCx, discCy - 16);
    ctx.textAlign = 'left';
  }
  const ev = m.event;
  if (ev) {
    // Only the score+overs half flips; the logo stays (all-designs audit).
    ctx.save();
    ctx.beginPath();
    ctx.arc(discCx, discCy, discR - 4, 0, Math.PI * 2);
    ctx.clip();
    flipZoneC(ctx, discCx - 54, discCy + 4, 108, 44, ev);
    ctx.restore();
  } else {
    ctx.fillStyle = readableOn(tc);
    ctx.font = font(900, 34);
    ctx.textAlign = 'center';
    ctx.fillText(m.score, discCx, discCy + 24);
    ctx.font = font(700, 15);
    ctx.globalAlpha = 0.85;
    ctx.fillText(m.overs.split(' ')[0] ?? '', discCx, discCy + 44);
    ctx.globalAlpha = 1;
    ctx.textAlign = 'left';
  }
}

/** Score bug: a small centred bug, team v team with the score between, the
 * batters and this over on a line underneath. No strip. Mirrors Bug. */
function drawBug(ctx: CanvasRenderingContext2D, m: ScoreModel, logo?: CanvasImageSource | null): void {
  const p = m.palette;
  const tc = broadcastColour(m.team.colour);
  const oc = broadcastColour(m.opponentColour);
  const topH = 66;
  const lineH = 38;
  const y0 = FRAME.h - 28 - topH - lineH;
  // Measure the three cells.
  ctx.font = font(900, 24);
  const shortW = ctx.measureText(m.team.short.toUpperCase()).width;
  const cell1W = 20 + (logo ? 48 : 0) + shortW + 20;
  ctx.font = font(900, 40);
  const scoreW = ctx.measureText(m.score).width;
  const cell2W = scoreW + 44;
  ctx.font = font(800, 21);
  const vsW = ctx.measureText(`v ${m.opponent.toUpperCase()}`).width;
  const cell3W = 20 + (m.opponentLogo ? 42 : 0) + vsW + 20;
  const totalW = cell1W + cell2W + cell3W;
  const x0 = (FRAME.w - totalW) / 2;
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.35)';
  ctx.shadowBlur = 12;
  ctx.shadowOffsetY = 6;
  rounded(ctx, x0, y0, totalW, topH, 13);
  ctx.fillStyle = p.bg;
  ctx.fill();
  ctx.restore();
  ctx.save();
  rounded(ctx, x0, y0, totalW, topH, 13);
  ctx.clip();
  ctx.fillStyle = tc;
  ctx.fillRect(x0, y0, cell1W, topH);
  ctx.fillStyle = p.panel;
  ctx.fillRect(x0 + cell1W + cell2W, y0, cell3W, topH);
  ctx.fillStyle = 'rgba(255,255,255,0.28)';
  ctx.fillRect(x0, y0, totalW, 2);
  ctx.restore();
  let tx = x0 + 20;
  if (logo) {
    legacyDiscC(ctx, tx + 19, y0 + topH / 2, 19, tc, m.team.short, logo);
    tx += 48;
  }
  ctx.fillStyle = readableOn(tc);
  ctx.font = font(900, 24);
  ctx.fillText(m.team.short.toUpperCase(), tx, y0 + 42);
  const ev = m.event;
  if (ev) {
    flipZoneC(ctx, x0 + cell1W + 3, y0 + 4, cell2W - 6, topH - 8, ev);
  } else {
    ctx.fillStyle = p.text;
    ctx.font = font(900, 40);
    ctx.textAlign = 'center';
    ctx.fillText(m.score, x0 + cell1W + cell2W / 2, y0 + 41);
    ctx.fillStyle = p.accent;
    ctx.font = font(800, 15);
    ctx.fillText(`${m.overs} OV`, x0 + cell1W + cell2W / 2, y0 + 59);
    ctx.textAlign = 'left';
  }
  let ox = x0 + cell1W + cell2W + 20;
  if (m.opponentLogo) {
    // The canvas carries only the batting logo; the fielding badge is its
    // colour disc with the short name, like the PSL canvas bar's far badge.
    legacyDiscC(ctx, ox + 16, y0 + topH / 2, 16, oc, m.opponent, null);
    ox += 42;
  }
  ctx.fillStyle = p.muted;
  ctx.font = font(800, 21);
  ctx.fillText(`v ${m.opponent.toUpperCase()}`, ox, y0 + 42);

  // The line underneath: the batters inline, this over at the end.
  ctx.font = font(800, 18);
  const batSegs = m.batters.map((b) => `${b.name.toUpperCase()} ${b.runs}${b.onStrike ? '*' : ''}`);
  const batW = batSegs.reduce((a, s) => a + ctx.measureText(s).width, 0) + Math.max(0, batSegs.length - 1) * 14;
  const lastChips = m.chips.slice(-4);
  ctx.font = font(900, 12);
  const chipsW = lastChips.reduce((a, c) => a + Math.max(24, ctx.measureText(c.label).width + 12), 0) + Math.max(0, lastChips.length - 1) * 5;
  const lineW = 18 + batW + (lastChips.length ? 14 + chipsW : 0) + 18;
  const lineX = (FRAME.w - lineW) / 2;
  ctx.globalAlpha = 0.95;
  ctx.beginPath();
  ctx.roundRect(lineX, y0 + topH, lineW, lineH, [0, 0, 10, 10]);
  ctx.fillStyle = p.bg;
  ctx.fill();
  ctx.globalAlpha = 1;
  let lx = lineX + 18;
  m.batters.forEach((b, i) => {
    ctx.font = font(b.onStrike ? 800 : 500, 18);
    ctx.fillStyle = p.text;
    ctx.fillText(batSegs[i] ?? '', lx, y0 + topH + 26);
    lx += ctx.measureText(batSegs[i] ?? '').width + 14;
  });
  lastChips.forEach((c) => {
    lx += chip(ctx, c, lx, y0 + topH + 7, 24) + 5;
  });
}

/** Lower third: a light plate with a dark tag on top and a red edge, like a news
 * strap, the strip underneath. Mirrors LowerThird. */
function drawLowerThird(ctx: CanvasRenderingContext2D, m: ScoreModel, logo?: CanvasImageSource | null): void {
  const p = m.palette;
  const hasStrip = m.strip.length > 0 || m.facts.length > 0;
  const plateH = 84;
  const tagH = 38;
  const y0 = FRAME.h - 28 - (hasStrip ? 30 : 0) - plateH - tagH;
  const tc = broadcastColour(m.team.colour);
  // The plate, with its accent left edge.
  shadowRect(ctx, 40, y0 + tagH, FRAME.w - 80, plateH, 0, p.bg, 12, 6);
  ctx.fillStyle = p.accent;
  ctx.fillRect(40, y0 + tagH, 10, plateH);
  const ev = m.event;
  ctx.font = font(900, 42);
  const scoreW = ctx.measureText(m.score).width;
  if (ev) {
    flipZoneC(ctx, 60, y0 + tagH + 8, scoreW + 110, plateH - 16, ev);
  } else {
    ctx.fillStyle = p.text;
    ctx.fillText(m.score, 68, y0 + tagH + 54);
    ctx.fillStyle = p.muted;
    ctx.font = font(700, 18);
    ctx.fillText(`${m.overs} OV`, 68 + scoreW + 10, y0 + tagH + 54);
  }
  battersLegacyC(ctx, m, 68 + scoreW + 130, 380, y0 + tagH + 35);
  bowlerLineLegacyC(ctx, m, 900, y0 + tagH + 33, 17, undefined, undefined, false, FRAME.w - 56 - 900);
  chipsRightC(ctx, m, FRAME.w - 56, y0 + tagH + 48, 26);

  // The dark tag over the plate's top-left.
  ctx.font = font(800, 16);
  const tagText = `LIVE · ${m.team.short.toUpperCase()} v ${m.opponent.toUpperCase()}`;
  const tagTextW = ctx.measureText(tagText).width;
  const logoW = logo ? 36 : 16;
  const tagW = 16 + logoW + tagTextW + 16;
  ctx.fillStyle = '#101B3A';
  ctx.fillRect(40, y0, tagW, tagH);
  let tx = 40 + 16;
  if (logo) {
    legacyDiscC(ctx, tx + 14, y0 + tagH / 2, 14, tc, m.team.short, logo);
    tx += 36;
  } else {
    ctx.beginPath();
    ctx.arc(tx + 5, y0 + tagH / 2, 5, 0, Math.PI * 2);
    ctx.fillStyle = p.accent;
    ctx.fill();
    tx += 16;
  }
  ctx.fillStyle = '#FFFFFF';
  ctx.font = font(800, 16);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(tagText, tx, y0 + 25);

  if (hasStrip) stripLegacyC(ctx, m, 40, y0 + tagH + plateH + 6, FRAME.w - 80);
}

/** Pro gradient: a rich gradient bar with a gold edge and a slanted team block,
 * the strip underneath. Mirrors Gradient (TeamBlock + Score + play). */
function drawGradient(ctx: CanvasRenderingContext2D, m: ScoreModel, logo?: CanvasImageSource | null): void {
  const p = m.palette;
  const hasStrip = m.strip.length > 0 || m.facts.length > 0;
  const barH = 86;
  const y0 = FRAME.h - 28 - (hasStrip ? 30 : 0) - barH;
  const r = Math.min(m.corner, 12);
  const tc = broadcastColour(m.team.colour);
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.35)';
  ctx.shadowBlur = 12;
  ctx.shadowOffsetY = 6;
  rounded(ctx, 40, y0, FRAME.w - 80, barH, r);
  const grad = ctx.createLinearGradient(40, 0, FRAME.w - 40, 0);
  grad.addColorStop(0, p.bg);
  grad.addColorStop(1, p.panel);
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.restore();
  ctx.save();
  rounded(ctx, 40, y0, FRAME.w - 80, barH, r);
  ctx.clip();
  ctx.fillStyle = p.accent;
  ctx.fillRect(40, y0 + barH - 4, FRAME.w - 80, 4);
  // The slanted team block.
  const teamW = 168;
  slanted(ctx, 40, y0, teamW, barH);
  ctx.fillStyle = tc;
  ctx.fill();
  let tx = 40 + 20;
  if (logo) {
    legacyDiscC(ctx, tx + 22, y0 + barH / 2, 22, tc, m.team.short, logo);
    tx += 52;
  }
  ctx.fillStyle = readableOn(tc);
  ctx.font = font(900, 30, true);
  ctx.fillText(m.team.short.toUpperCase(), tx, y0 + barH / 2 + 11);
  // The score.
  const sx = 40 + teamW + 18;
  const ev = m.event;
  ctx.font = font(900, 40);
  const scoreW = ctx.measureText(m.score).width;
  if (ev) {
    flipZoneC(ctx, sx - 8, y0 + 6, scoreW + 150, barH - 12, ev);
  } else {
    ctx.fillStyle = p.text;
    ctx.font = font(900, 40);
    ctx.fillText(m.score, sx, y0 + 50);
    ctx.fillStyle = p.muted;
    ctx.font = font(700, 15);
    ctx.fillText(`${m.overs} OV · v ${m.opponent.toUpperCase()}`, sx, y0 + 72);
  }
  ctx.restore();
  battersLegacyC(ctx, m, sx + scoreW + 170, 380, y0 + 35);
  bowlerLineLegacyC(ctx, m, 920, y0 + 33, 17, undefined, undefined, false, FRAME.w - 56 - 920);
  chipsRightC(ctx, m, FRAME.w - 56, y0 + 48, 26);

  if (hasStrip) stripLegacyC(ctx, m, 40, y0 + barH + 6, FRAME.w - 80);
}

/* -------------------------------------------------------------------------------------------
 * Pro Bug / Glass League / Grand Broadcast canvas mirrors (2026-12-09 stream-parity
 * fix): these three had native painters and RN components but no canvas painter, so
 * the web stream path showed the generic bar. Ported 1:1 from ScorePainter.kt's
 * drawProBug / drawGlassLeague / drawGrand — same coordinates, same raw team colours
 * (no broadcast deepening in these three, exactly as the Kotlin draws them). The
 * fielding side's ring disc is its colour + short name: the canvas carries only the
 * batting logo, like the PSL canvas bar's far badge. The bowler-change pulse is a
 * transient animation and is not part of the static frame.
 * ----------------------------------------------------------------------------------------- */

/** The batters in the Glass League / Grand column structure: name (+ accent star),
 * runs heavy right-aligned, balls muted at the edge. Returns the columns' right edge. */
function battersColumnsC(
  ctx: CanvasRenderingContext2D,
  m: ScoreModel,
  batsX: number,
  firstY: number,
  rowStep: number,
  nameSize: number,
  runsSize: number,
  ballsSize: number,
): number {
  const accent = m.palette.accent;
  let nameW = 0;
  let runsW = 0;
  let ballsW = 0;
  for (const b of m.batters) {
    ctx.font = font(900, nameSize);
    nameW = Math.max(nameW, ctx.measureText(b.name.toUpperCase()).width + (b.onStrike ? 14 : 0));
    ctx.font = font(900, runsSize);
    runsW = Math.max(runsW, ctx.measureText(String(b.runs)).width);
    ctx.font = font(500, ballsSize);
    ballsW = Math.max(ballsW, ctx.measureText(`(${b.balls})`).width);
  }
  const right = batsX + nameW + 10 + runsW + 8 + ballsW;
  m.batters.forEach((b, i) => {
    const y = firstY + i * rowStep;
    ctx.font = font(500, ballsSize);
    ctx.fillStyle = '#93A6C4';
    ctx.textAlign = 'right';
    ctx.fillText(`(${b.balls})`, right, y);
    ctx.font = font(900, runsSize);
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText(String(b.runs), right - ballsW - 8, y);
    ctx.textAlign = 'left';
    ctx.font = font(b.onStrike ? 900 : 500, nameSize);
    ctx.fillStyle = b.onStrike ? '#FFFFFF' : '#C7D2E4';
    const nm = fitText(ctx, b.name.toUpperCase(), nameW);
    ctx.fillText(nm, batsX, y);
    if (b.onStrike) {
      ctx.font = font(900, nameSize);
      ctx.fillStyle = accent;
      ctx.fillText('*', batsX + ctx.measureText(nm).width + 4, y);
    }
  });
  return right;
}

/** Pro Bug: a compact bottom-left bug — the slanted team block, the batters, the
 * bowler with this over, and fact chips underneath. Ported from drawProBug. */
function drawProBug(ctx: CanvasRenderingContext2D, m: ScoreModel, logo?: CanvasImageSource | null): void {
  const p = m.palette;
  const accent = p.accent;
  const teamColour = m.team.colour;
  const teamInk = readableOn(teamColour);
  const hasSub = m.strip.length > 0 || m.facts.length > 0;
  const subH = hasSub ? 24 : 0;
  const barH = 92;
  const x0 = 36;
  const y0 = FRAME.h - 12 - subH - barH;

  const scoreText = m.score.replace('-', '/');
  const oversLine = `${m.overs.split(' / ')[0]} OV v ${m.opponentName.toUpperCase()}`;
  ctx.font = font(900, 30);
  const shortW = ctx.measureText(m.team.short.toUpperCase()).width;
  ctx.font = font(900, 40);
  const scoreW = ctx.measureText(scoreText).width;
  ctx.font = font(900, 13);
  const oversW = ctx.measureText(oversLine).width;
  const teamW = 18 + shortW + 16 + Math.max(scoreW, oversW) + 30;

  let nameW = 0;
  for (const b of m.batters) {
    ctx.font = font(900, 20);
    nameW = Math.max(nameW, ctx.measureText(b.name.toUpperCase()).width + (b.onStrike ? 14 : 0));
  }
  const batW = Math.max(252, nameW + 90);
  const bowlerName = (m.bowler ? m.bowler.name : m.opponentName).toUpperCase();
  const figures = m.bowler ? m.bowler.figures : '';
  ctx.font = font(900, 18);
  let bowlW = ctx.measureText(bowlerName).width;
  if (figures) {
    ctx.font = font(900, 19);
    bowlW += 14 + ctx.measureText(figures).width;
  }
  ctx.font = font(900, 12);
  const labelW = ctx.measureText('THIS OVER').width;
  const shown = Math.min(m.chips.length, 6);
  bowlW = Math.max(bowlW, labelW + 12 + shown * 30);
  bowlW = Math.max(238, bowlW + 30);

  const batX = x0 + teamW - 14;
  const bowlX = batX + batW;
  const totalW = teamW - 14 + batW + bowlW;

  // Segments (the batters rect tucks under the team block's slanted edge).
  ctx.fillStyle = p.bg;
  ctx.fillRect(batX, y0, batW, barH);
  ctx.fillStyle = '#0B142E';
  ctx.fillRect(bowlX, y0, x0 + totalW - bowlX, barH);
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.lineTo(x0 + teamW, y0);
  ctx.lineTo(x0 + teamW - 14, y0 + barH);
  ctx.lineTo(x0, y0 + barH);
  ctx.closePath();
  ctx.fillStyle = teamColour;
  ctx.fill();
  ctx.fillStyle = accent;
  ctx.fillRect(x0, y0, totalW, 3);
  ctx.fillStyle = 'rgba(255,255,255,0.14)';
  ctx.fillRect(bowlX, y0, 1.5, barH);

  // Team block texts — or the flip over the slanted block.
  const ev = m.event;
  if (ev) {
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x0 + teamW, y0);
    ctx.lineTo(x0 + teamW - 14, y0 + barH);
    ctx.lineTo(x0, y0 + barH);
    ctx.closePath();
    ctx.clip();
    flipZoneC(ctx, x0, y0, teamW, barH, ev);
    ctx.restore();
  } else {
    ctx.fillStyle = teamInk;
    ctx.font = font(900, 30);
    ctx.fillText(m.team.short.toUpperCase(), x0 + 18, y0 + 58);
    const sx = x0 + 18 + shortW + 16;
    ctx.font = font(900, 40);
    ctx.fillText(scoreText, sx, y0 + 52);
    ctx.globalAlpha = 0.82;
    ctx.font = font(900, 13);
    ctx.fillText(oversLine, sx, y0 + 74);
    ctx.globalAlpha = 1;
  }

  // Batters.
  const batRight = bowlX - 16;
  m.batters.forEach((b, i) => {
    const y = y0 + 38 + i * 30;
    ctx.font = font(500, 15);
    const balls = String(b.balls);
    const bw = ctx.measureText(balls).width;
    ctx.fillStyle = p.muted;
    ctx.textAlign = 'right';
    ctx.fillText(balls, batRight, y);
    ctx.font = font(900, 21);
    ctx.fillStyle = '#FFFFFF';
    const runs = String(b.runs);
    ctx.fillText(runs, batRight - 8 - bw, y);
    ctx.textAlign = 'left';
    const figW = ctx.measureText(runs).width + bw + 14;
    ctx.font = font(b.onStrike ? 900 : 500, 20);
    ctx.fillStyle = b.onStrike ? '#FFFFFF' : '#C7D2E4';
    const nm = fitText(ctx, b.name.toUpperCase(), batW - figW - 24);
    ctx.fillText(nm, batX + 20, y);
    if (b.onStrike) {
      ctx.font = font(900, 20);
      ctx.fillStyle = accent;
      ctx.fillText('*', batX + 20 + ctx.measureText(nm).width + 4, y);
    }
  });

  // Bowler + this over.
  ctx.font = font(900, 19);
  const figW2 = figures ? ctx.measureText(figures).width : 0;
  if (figures) {
    ctx.fillStyle = accent;
    ctx.textAlign = 'right';
    ctx.fillText(figures, x0 + totalW - 14, y0 + 36);
    ctx.textAlign = 'left';
  }
  ctx.font = font(900, 18);
  ctx.fillStyle = '#E8EEF8';
  ctx.fillText(fitText(ctx, bowlerName, bowlW - 44 - figW2), bowlX + 16, y0 + 36);
  ctx.font = font(900, 12);
  ctx.fillStyle = '#8FA3C4';
  ctx.fillText('THIS OVER', bowlX + 16, y0 + 70);
  let cx = bowlX + 16 + labelW + 12 + 12;
  const from = Math.max(0, m.chips.length - shown);
  for (let i = from; i < m.chips.length; i++) {
    ballDiscC(ctx, m.chips[i]!, cx, y0 + 66, 12, p);
    cx += 30;
  }

  // Fact chips underneath: the rotating facts, else the strip.
  const chipFacts = m.facts.length ? factWindowC(m, 3).map((f) => f.text) : m.strip.slice(0, 3).map((s) => s.text);
  let fx = x0;
  const sy = y0 + barH + 6;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  for (const t of chipFacts.slice(0, 3)) {
    ctx.font = font(800, 13);
    const wChip = ctx.measureText(t).width + 16;
    rounded(ctx, fx, sy, wChip, 18, 3);
    ctx.fillStyle = 'rgba(10,16,34,0.82)';
    ctx.fill();
    factC(ctx, t, fx + 8, sy + 13.5, 13, '#E8EEF8', accent);
    fx += wChip + 6;
  }
}

/** Glass League: one full-width dark-glass bar — ringed discs at both ends, a huge
 * score, the batters, the fielding side and the bowler, fact pills along the bottom.
 * Ported from drawGlassLeague. */
function drawGlassLeague(ctx: CanvasRenderingContext2D, m: ScoreModel, logo?: CanvasImageSource | null): void {
  const p = m.palette;
  const accent = p.accent;
  const hasPills = m.strip.length > 0 || m.facts.length > 0 || m.title.length > 0;
  const padX = 30;
  const padTop = 10;
  const contentH = 96;
  const pillsH = hasPills ? 43 : 0;
  const totalH = padTop + contentH + pillsH + 10;
  const x0 = 28;
  const w = FRAME.w - 56;
  const y0 = FRAME.h - 30 - totalH;
  const top = y0 + padTop;

  shadowRect(ctx, x0, y0, w, totalH, 18, p.bg, 0, 0);
  rounded(ctx, x0, y0, w, totalH, 18);
  ctx.lineWidth = 1;
  ctx.strokeStyle = 'rgba(255,255,255,0.13)';
  ctx.stroke();

  const cy = top + 48;
  ringDiscC(ctx, x0 + padX + 31, cy, 31, m.team.colour, m.team.short, logo);
  const scoreX = x0 + padX + 62 + 20;
  ctx.font = font(900, 14);
  ctx.fillStyle = '#B9C7DE';
  ctx.fillText(fitText(ctx, m.team.name.toUpperCase(), 300), scoreX, top + 22);
  const scoreText = m.score.replace('-', '/');
  ctx.font = font(900, 54);
  ctx.fillStyle = p.text;
  ctx.fillText(scoreText, scoreX, top + 76);
  const scoreW = ctx.measureText(scoreText).width;
  const oversPart = `${m.overs.split(' / ')[0]} ov`;
  ctx.font = font(900, 20);
  ctx.fillStyle = p.muted;
  ctx.fillText(oversPart, scoreX + scoreW + 10, top + 76);
  const oversW = ctx.measureText(oversPart).width;
  const ev = m.event;
  if (ev) flipZoneC(ctx, scoreX - 12, top - 4, scoreW + oversW + 38, contentH + 8, ev);

  // Bowler block sized first (the fielding block sits left of it).
  const bowlerName = (m.bowler ? m.bowler.name : m.opponentName).toUpperCase();
  const figures = m.bowler ? m.bowler.figures.replace(')', ' ov)') : '';
  const shown = Math.min(m.chips.length, 6);
  ctx.font = font(900, 18);
  let bowlW = ctx.measureText(bowlerName).width;
  if (figures) {
    ctx.font = font(900, 15);
    bowlW = Math.max(bowlW, ctx.measureText(figures).width);
  }
  bowlW = Math.max(bowlW, shown * 32 - 6);
  const bowlX = x0 + w - padX - bowlW;

  // Batters.
  const batsX = scoreX + scoreW + oversW + 10 + 64;
  const batsRight = battersColumnsC(ctx, m, batsX, top + 38, 32, 19, 20, 14);

  // Bowler block.
  ctx.font = font(900, 11);
  ctx.fillStyle = '#7E92B4';
  ctx.fillText('BOWLING', bowlX, top + 11);
  ctx.font = font(900, 18);
  ctx.fillStyle = '#FFFFFF';
  ctx.fillText(fitText(ctx, bowlerName, bowlW), bowlX, top + 34);
  if (figures) {
    ctx.font = font(900, 15);
    ctx.fillStyle = accent;
    ctx.fillText(figures, bowlX, top + 55);
  }
  let bcx = bowlX + 13;
  const bfrom = Math.max(0, m.chips.length - shown);
  for (let i = bfrom; i < m.chips.length; i++) {
    ballDiscC(ctx, m.chips[i]!, bcx, top + 80, 13, p);
    bcx += 32;
  }

  // Fielding side, right-aligned against its disc.
  const oppState = m.opponentScore ? `${m.opponentScore} (${m.opponentOvers ?? ''})` : 'YET TO BAT';
  const vsDiscX = bowlX - 56 - 23;
  ringDiscC(ctx, vsDiscX, cy, 23, m.opponentColour, m.opponent, null);
  ctx.font = font(900, 15);
  ctx.fillStyle = '#B9C7DE';
  ctx.textAlign = 'right';
  ctx.fillText(fitText(ctx, m.opponentName.toUpperCase(), vsDiscX - batsRight - 40), vsDiscX - 14, top + 42);
  ctx.font = font(900, 13);
  ctx.fillStyle = '#7E92B4';
  ctx.fillText(oppState, vsDiscX - 14, top + 62);
  ctx.textAlign = 'left';

  // Pills along the bottom: the rates, then the match title outlined on the right.
  if (hasPills) {
    const divY = top + contentH + 8;
    ctx.fillStyle = 'rgba(255,255,255,0.10)';
    ctx.fillRect(x0 + padX, divY, w - padX * 2, 1);
    const py = divY + 8;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    let fx = x0 + padX;
    const pillTexts = m.facts.length ? factWindowC(m, 2).map((f) => f.text) : m.strip.slice(0, 2).map((s) => s.text);
    for (const t of pillTexts.slice(0, 2)) {
      ctx.font = font(800, 13);
      const pw = ctx.measureText(t).width + 22;
      rounded(ctx, fx, py, pw, 26, 13);
      ctx.fillStyle = p.panel;
      ctx.fill();
      factC(ctx, t, fx + 11, py + 17.5, 13, '#DCE6F5', accent);
      fx += pw + 8;
    }
    if (m.title) {
      ctx.font = font(900, 12.5);
      const tw = Math.min(ctx.measureText(m.title.toUpperCase()).width, 320);
      const tx = x0 + w - padX - tw - 22;
      rounded(ctx, tx, py, tw + 22, 26, 13);
      ctx.lineWidth = 1;
      ctx.strokeStyle = 'rgba(255,255,255,0.16)';
      ctx.stroke();
      ctx.fillStyle = p.muted;
      ctx.fillText(fitText(ctx, m.title.toUpperCase(), 320), tx + 11, py + 17);
    }
  }
}

/** Grand Broadcast: the full TV strap in two tiers — the match strip over the play
 * tier, edge to edge. Ported from drawGrand. */
function drawGrand(ctx: CanvasRenderingContext2D, m: ScoreModel, logo?: CanvasImageSource | null): void {
  const p = m.palette;
  const accent = p.accent;
  const stripH = 62;
  const playH = 82;
  const y0 = FRAME.h - (stripH + 3 + playH);
  const w = FRAME.w;

  // Match strip.
  ctx.fillStyle = p.bg;
  ctx.fillRect(0, y0, w, stripH);
  const scy = y0 + stripH / 2;
  ringDiscC(ctx, 54, scy, 20, m.team.colour, m.team.short, logo);
  ctx.font = font(900, 18);
  ctx.fillStyle = p.text;
  ctx.fillText(fitText(ctx, m.team.name.toUpperCase(), 300), 86, y0 + 28);
  const scoreText = m.score.replace('-', '/');
  ctx.font = font(900, 17);
  ctx.fillStyle = accent;
  ctx.fillText(scoreText, 86, y0 + 50);
  const sw = ctx.measureText(scoreText).width;
  ctx.font = font(900, 12.5);
  ctx.fillStyle = '#9FB0C9';
  ctx.fillText(`(${m.overs.split(' / ')[0]} ov)`, 86 + sw + 8, y0 + 50);
  if (m.title) {
    ctx.font = font(900, 17);
    ctx.fillStyle = p.text;
    ctx.textAlign = 'center';
    ctx.fillText(fitText(ctx, m.title.toUpperCase(), 440), w / 2, y0 + 30);
    ctx.textAlign = 'left';
  }
  if (m.venue) {
    ctx.font = font(900, 12.5);
    ctx.fillStyle = '#8FA3C4';
    ctx.textAlign = 'center';
    ctx.fillText(fitText(ctx, m.venue.toUpperCase(), 440), w / 2, y0 + 52);
    ctx.textAlign = 'left';
  }
  const oppState = m.opponentScore ? `${m.opponentScore} (${m.opponentOvers ?? ''})` : 'YET TO BAT';
  ringDiscC(ctx, w - 54, scy, 20, m.opponentColour, m.opponent, null);
  ctx.font = font(900, 18);
  ctx.fillStyle = p.text;
  ctx.textAlign = 'right';
  ctx.fillText(fitText(ctx, m.opponentName.toUpperCase(), 300), w - 86, y0 + 28);
  ctx.font = font(900, 12.5);
  ctx.fillStyle = m.opponentScore ? accent : '#8FA3C4';
  ctx.fillText(oppState, w - 86, y0 + 50);
  ctx.textAlign = 'left';
  ctx.fillStyle = '#D10F25';
  ctx.fillRect(0, y0 + stripH, w, 3);

  // Play tier.
  const py = y0 + stripH + 3;
  ctx.fillStyle = p.panel;
  ctx.fillRect(0, py, w, playH);
  const cy = py + playH / 2;
  ctx.font = font(900, 44);
  ctx.fillStyle = p.text;
  ctx.fillText(scoreText, 34, cy + 16);
  const bigW = ctx.measureText(scoreText).width;
  const metaX = 34 + bigW + 18;
  ctx.font = font(900, 13);
  ctx.fillStyle = '#B9C7DE';
  ctx.fillText('OVERS', metaX, cy - 4);
  ctx.font = font(900, 15);
  ctx.fillStyle = accent;
  ctx.fillText(m.overs, metaX, cy + 16);
  const metaW = ctx.measureText(m.overs).width;
  let divX = metaX + metaW + 24;
  const ev = m.event;
  if (ev) flipZoneC(ctx, 16, py, divX - 10 - 16, playH, ev);
  ctx.fillStyle = 'rgba(255,255,255,0.14)';
  ctx.fillRect(divX, py + 14, 1.5, playH - 28);

  // Batters.
  const batsX = divX + 24;
  const batsRight = battersColumnsC(ctx, m, batsX, cy - 8, 30, 20, 21, 15);
  divX = batsRight + 24;
  ctx.fillStyle = 'rgba(255,255,255,0.14)';
  ctx.fillRect(divX, py + 14, 1.5, playH - 28);

  // Bowler.
  const bowlerName = (m.bowler ? m.bowler.name : m.opponentName).toUpperCase();
  const figures = m.bowler ? m.bowler.figures : '';
  const bowlX = divX + 24;
  ctx.font = font(900, 11);
  ctx.fillStyle = '#7E92B4';
  ctx.fillText('BOWLING', bowlX, py + 24);
  ctx.font = font(900, 19);
  ctx.fillStyle = '#FFFFFF';
  ctx.fillText(fitText(ctx, bowlerName, 210), bowlX, py + 48);
  if (figures) {
    ctx.font = font(900, 16);
    ctx.fillStyle = accent;
    ctx.fillText(figures, bowlX, py + 70);
  }

  // This over + the rates, right-aligned.
  ctx.font = font(900, 11);
  ctx.fillStyle = '#7E92B4';
  ctx.textAlign = 'right';
  ctx.fillText('THIS OVER', w - 34, py + 24);
  ctx.textAlign = 'left';
  const shown = Math.min(m.chips.length, 6);
  let cx = w - 34 - (shown * 32 - 6) + 13;
  const from = Math.max(0, m.chips.length - shown);
  for (let i = from; i < m.chips.length; i++) {
    ballDiscC(ctx, m.chips[i]!, cx, py + 44, 13, p);
    cx += 32;
  }
  const facts = factWindowC(m, 2);
  if (facts.length) {
    // The rotating pair, labels pale and values white, right-aligned as one line.
    const parts: { text: string; bold: boolean }[] = [];
    facts.forEach((f, i) => {
      if (i > 0) parts.push({ text: '  ·  ', bold: false });
      parts.push({ text: `${f.label} `, bold: false });
      parts.push({ text: f.value, bold: true });
    });
    let total = 0;
    for (const part of parts) {
      ctx.font = font(part.bold ? 900 : 500, 14);
      total += ctx.measureText(part.text).width;
    }
    let rx = w - 34 - total;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    for (const part of parts) {
      ctx.font = font(part.bold ? 900 : 500, 14);
      ctx.fillStyle = part.bold ? '#FFFFFF' : '#B9C7DE';
      ctx.fillText(part.text, rx, py + 72);
      rx += ctx.measureText(part.text).width;
    }
  } else if (m.crr || m.partnership) {
    const parts: string[] = [];
    if (m.crr) parts.push(`CRR ${m.crr}`);
    if (m.partnership) parts.push(`P'SHIP ${m.partnership}`);
    ctx.fillStyle = '#B9C7DE';
    ctx.textAlign = 'right';
    ctx.fillText(parts.join('  ·  '), w - 34, py + 72);
    ctx.textAlign = 'left';
  }
}
