/**
 * Kit-clash handling (item 72): when the two teams in a match wear the same
 * or very close colours, the scoreboard and graphics become unreadable —
 * two red blocks side by side tell the viewer nothing. The clash is
 * detected by colour distance (the "redmean" weighted RGB distance, which
 * tracks human perception better than plain Euclidean), and ONE side —
 * always the second-listed team — gets a derived alternate for GRAPHICS
 * ONLY: its hue rotated 150° with lightness pulled toward the middle, so
 * the result is clearly a different colour family while staying saturated
 * and broadcast-friendly. The teams' own chosen colours are never
 * overwritten anywhere; the adjustment lives only in the colours handed
 * to the renderers, and the UI says so where it happens.
 */

import { canonicalColour } from '@/live/inputLimits';

export interface Rgb {
  r: number;
  g: number;
  b: number;
}

export function hexToRgb(hex: string): Rgb | null {
  // #111, rgb(17,17,17), hsl(…) and named colours are the same kit colour.
  const m = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(canonicalColour(hex));
  // A fully transparent colour has no kit colour to clash; a partial
  // alpha still reads as its RGB on the bar.
  if (!m || m[2] === '00') return null;
  const n = parseInt(m[1] as string, 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

const toHex = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
export const rgbToHex = (c: Rgb): string => `#${toHex(c.r)}${toHex(c.g)}${toHex(c.b)}`;

/** Redmean colour distance: 0 for identical colours, ~765 for black vs white. */
export function colourDistance(a: string, b: string): number {
  const x = hexToRgb(a);
  const y = hexToRgb(b);
  if (!x || !y) return Number.POSITIVE_INFINITY;
  const rm = (x.r + y.r) / 2;
  const dr = x.r - y.r;
  const dg = x.g - y.g;
  const db = x.b - y.b;
  return Math.sqrt((2 + rm / 256) * dr * dr + 4 * dg * dg + (2 + (255 - rm) / 256) * db * db);
}

/** Below this distance two kit colours read as the same colour on a bar. */
export const CLASH_DISTANCE = 120;

export function coloursClash(a: string, b: string): boolean {
  return colourDistance(a, b) < CLASH_DISTANCE;
}

function rgbToHsl(c: Rgb): { h: number; s: number; l: number } {
  const r = c.r / 255;
  const g = c.g / 255;
  const b = c.b / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return { h: 0, s: 0, l };
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) * 60;
  else if (max === g) h = ((b - r) / d + 2) * 60;
  else h = ((r - g) / d + 4) * 60;
  return { h, s, l };
}

function hslToRgb(h: number, s: number, l: number): Rgb {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  let rgb: [number, number, number] = [0, 0, 0];
  if (h < 60) rgb = [c, x, 0];
  else if (h < 120) rgb = [x, c, 0];
  else if (h < 180) rgb = [0, c, x];
  else if (h < 240) rgb = [0, x, c];
  else if (h < 300) rgb = [x, 0, c];
  else rgb = [c, 0, x];
  return { r: (rgb[0] + m) * 255, g: (rgb[1] + m) * 255, b: (rgb[2] + m) * 255 };
}

/**
 * The derived alternate for a clashing colour: hue rotated 150° (far enough
 * to land in a different colour family), saturation kept punchy, lightness
 * pulled halfway toward 0.45 so it stays readable on a bar.
 */
export function alternateColour(hex: string): string {
  const rgb = hexToRgb(hex);
  if (!rgb) return hex;
  const { h, s, l } = rgbToHsl(rgb);
  const alt = hslToRgb((h + 150) % 360, Math.max(0.55, s), l + (0.45 - l) * 0.5);
  return rgbToHex(alt).toUpperCase();
}

/**
 * The pair of colours the graphics should use, plus whether an adjustment
 * happened: [team0, team1] unchanged when they read differently; when they
 * clash, team 1's slot carries the derived alternate.
 */
export function clashAdjustedColours(pair: readonly [string, string]): { colours: [string, string]; adjusted: boolean } {
  if (!coloursClash(pair[0], pair[1])) return { colours: [pair[0], pair[1]], adjusted: false };
  return { colours: [pair[0], alternateColour(pair[1])], adjusted: true };
}
