import { broadcastColour, designById, shadeHex, type Layout } from '@/design/themes';

/**
 * The broadcast-graphics theme derived from the SELECTED scorecard design
 * (item 6, FAISAL: gradient textures for a professional modern look, and the
 * end-of-over + manually shown graphics must match the scorecard theme —
 * colours, gradients, fonts and visual identity per template family).
 *
 * This module only READS the design definitions (`designById`); the scorebar
 * itself is untouched. The derivation honours FAISAL's standing rules:
 *  - No dark graphics: the card body is ALWAYS a white/near-white gradient
 *    (the design's accent/panel tinted right back), ink is navy or the
 *    design's own dark ink, and the team colour rides the header strip.
 *    The only dark surfaces are the header/footer strips — and a fully navy
 *    header is reserved for the PSL / Arrow exceptions, whose scorebars are
 *    navy blocks with gold.
 *  - Long names fit: nothing here changes type sizes; the condensed face and
 *    shrink-to-fit titles stay as they were.
 *  - No "ON AIR" text: theming is colour/gradient/font only.
 *
 * A design id may carry a colour theme ("psl|ocean"): `designById` already
 * swaps the palette, so the graphics follow the chosen colours too, while
 * the layout family (shape, font, texture) follows the template.
 */

export type GraphicFont = 'condensed' | 'serif' | 'mono' | 'sans';
export type GraphicTexture = 'sheen' | 'stripes' | 'dots' | 'grid' | 'rule';

export interface GraphicTheme {
  designId: string;
  layout: Layout;
  /** Card corner radius from the template's shape/family. */
  radius: number;
  chipRadius: number;
  /** Frame border (brutalist/editorial families carry a real frame). */
  borderWidth: number;
  borderColor: string;
  /** Hard offset shadow (brutal/memphis) vs the soft broadcast shadow. */
  hardShadow: boolean;
  font: GraphicFont;
  italic: boolean;
  titleTracking: number;
  texture: GraphicTexture;
  /** PSL / Arrow: navy header block with gold, team colour as the pinstripe. */
  darkHeader: boolean;
  accent: string;
  /** Accent darkened until it reads as small text on the white body. */
  accentOnWhite: string;
  ink: string;
  muted: string;
  /** White body gradient: pure white into a whisper of the design's tint. */
  bodyGradient: [string, string, string];
  /** Pale figure-chip gradient + its hairline. */
  chipGradient: [string, string];
  chipBorder: string;
  /** Alternating row / leader tint (accent washed right back). */
  rowAlt: string;
  leaderTint: string;
  /** The situation/footer strip: the design's dark surface, or navy. */
  footerGradient: [string, string, string];
  footerInk: string;
  /** The thin rule under a header (gold for PSL/Arrow, spectrum for the
   *  iridescent families, accent gradient otherwise). */
  pinstripe: [string, string, string];
  /** Header strip gradient for a team colour (navy block for PSL/Arrow). */
  headerStops: (teamColour: string) => [string, string, string];
  /** Readable ink on every stop of that header gradient. */
  headerInk: (teamColour: string) => string;
  /** Colour of the rule under the header: team colour on the navy-header
   *  exceptions (so the team still shows), the pinstripe otherwise. */
  stripeColour: (teamColour: string) => string;
}

type Rgb = [number, number, number];

function parseHex(hex: string): Rgb | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m?.[1]) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

const toHex = ([r, g, b]: Rgb): string =>
  `#${[r, g, b].map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0')).join('')}`.toUpperCase();

/** Mix a colour toward white by `t` (0 = the colour, 1 = white). Non-hex
 *  colours (the glass designs' rgba) fall back to the given tint. */
export function tintToWhite(hex: string, t: number, fallback = '#EDF1F6'): string {
  const rgb = parseHex(hex);
  if (!rgb) return fallback;
  return toHex(rgb.map((v) => v + (255 - v) * t) as Rgb);
}

function luminance(hex: string): number {
  const rgb = parseHex(hex);
  if (!rgb) return 1;
  const [r, g, b] = rgb.map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  }) as Rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export const contrastRatio = (a: string, b: string): number => {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p) as [number, number];
  return (x + 0.05) / (y + 0.05);
};

const isDark = (hex: string): boolean => parseHex(hex) !== null && luminance(hex) < 0.09;

/** Darken a colour step by step until it reads on white at `min` contrast. */
function readableOnWhite(hex: string, min = 4.5): string {
  let out = parseHex(hex) ? hex.toUpperCase() : '#101B3A';
  for (let i = 0; i < 12 && contrastRatio(out, '#FFFFFF') < min; i += 1) out = shadeHex(out, -0.06);
  return out;
}

/** Whichever of near-black / white keeps the better worst-case contrast
 *  across every stop of a gradient (a title sits on all of them). */
function inkForStops(stops: string[]): string {
  const worst = (ink: string) => Math.min(...stops.map((s) => contrastRatio(ink, s)));
  return worst('#111111') >= worst('#FFFFFF') ? '#111111' : '#FFFFFF';
}

const SERIF: Layout[] = ['editorial', 'artdeco'];
const MONO: Layout[] = ['led', 'hud', 'cyberpunk', 'neonline', 'retrofuture'];
const ITALIC: Layout[] = ['angled', 'versus', 'synthwave', 'vaporwave', 'retrobroadcast', 'modernbroadcast', 'arrow'];
const DOTS: Layout[] = ['led', 'hud', 'memphis'];
const STRIPES: Layout[] = ['angled', 'versus', 'maximal', 'anglesteps', 'flat3d', 'isometric', 'blocks'];
const GRID: Layout[] = ['cyberpunk', 'glassneon', 'neonline', 'synthwave'];
const RULE: Layout[] = ['editorial', 'artdeco', 'swiss', 'neobrutal', 'brutal'];
const SPECTRUM: Layout[] = ['holographic', 'y2k', 'vaporwave', 'liquid', 'glassneon'];
const HARD_SHADOW: Layout[] = ['brutal', 'neobrutal', 'memphis', 'flat3d'];
const FRAMED: Layout[] = ['brutal', 'neobrutal', 'memphis', 'swiss', 'editorial', 'artdeco'];

function radiusFor(layout: Layout, shape: 'pill' | 'sharp' | 'soft'): number {
  if (['brutal', 'neobrutal', 'swiss', 'editorial', 'artdeco', 'led', 'hud', 'cyberpunk'].includes(layout)) return 6;
  if (['clay', 'neumorph', 'bento', 'liquid', 'organic', 'minimal'].includes(layout)) return 30;
  if (shape === 'pill') return 28;
  if (shape === 'sharp') return 10;
  return 20;
}

export function graphicTheme(designId: string | undefined): GraphicTheme {
  const design = designById(designId);
  const pal = design.palette;
  const layout = design.layout;
  const darkHeader = layout === 'psl' || layout === 'arrow';

  // The tint source for the white body: the design's panel when it is light,
  // its accent when the panel is a dark surface. Either way the body stays
  // white-dominant — a dark scorebar never makes a dark graphic.
  // A near-white panel (bento/material/editorial…) or a white accent
  // (minimal) would tint to flat white, so fall through to a colour that
  // actually carries the family's tint.
  const tintSource =
    parseHex(pal.panel) && luminance(pal.panel) > 0.35 && luminance(pal.panel) < 0.75
      ? pal.panel
      : parseHex(pal.accent) && luminance(pal.accent) < 0.75
        ? pal.accent
        : pal.four;
  const bodyGradient: [string, string, string] = ['#FFFFFF', tintToWhite(tintSource, 0.94), tintToWhite(tintSource, 0.86)];
  const chipGradient: [string, string] = [tintToWhite(tintSource, 0.9), tintToWhite(tintSource, 0.8)];

  // Ink: the design's own text colour when it is a dark ink (Swiss black,
  // editorial near-black, neumorph slate…), navy otherwise.
  const ink = parseHex(pal.text) && luminance(pal.text) < 0.12 ? pal.text.toUpperCase() : '#101B3A';
  const muted = parseHex(pal.muted) && contrastRatio(pal.muted, '#FFFFFF') >= 3.4 ? pal.muted.toUpperCase() : '#5A6478';

  // Footer strip: the design's dark surface as a gradient when it has one
  // (PSL/Arrow navy, broadcast navy, synthwave violet…); a light design
  // keeps the classic navy strip so the situation line still pops.
  const footerGradient: [string, string, string] =
    isDark(pal.bg) && parseHex(pal.panel)
      ? [shadeHex(pal.panel, 0.04), pal.bg.toUpperCase(), shadeHex(pal.bg, -0.05)]
      : ['#1B2A52', '#101B3A', '#0A1228'];
  const footerInk = Math.min(...footerGradient.map((s) => contrastRatio(pal.accent, s))) >= 4.5 ? pal.accent.toUpperCase() : '#FFFFFF';

  const pinstripe: [string, string, string] = SPECTRUM.includes(layout)
    ? [pal.four.toUpperCase(), pal.accent.toUpperCase(), pal.six.toUpperCase()]
    : [shadeHex(pal.accent, 0.16), pal.accent.toUpperCase(), shadeHex(pal.accent, -0.14)];

  const headerStops = (teamColour: string): [string, string, string] => {
    if (darkHeader) {
      // PSL / Arrow exception: the navy block, lit at the top, gold rule below.
      const bg = isDark(pal.bg) ? pal.bg.toUpperCase() : '#0B1B3F';
      const panel = parseHex(pal.panel) ? pal.panel.toUpperCase() : shadeHex(bg, 0.08);
      return [shadeHex(panel, 0.05), bg, shadeHex(bg, -0.04)];
    }
    // Team-colour strip as a glossy gradient: lit top-left, deep foot.
    const base = broadcastColour(teamColour);
    return [shadeHex(base, 0.04), base, shadeHex(base, -0.09)];
  };

  return {
    designId: design.id,
    layout,
    radius: radiusFor(layout, design.shape),
    chipRadius: Math.max(6, Math.round(radiusFor(layout, design.shape) * 0.55)),
    borderWidth: FRAMED.includes(layout) ? 3 : 1,
    borderColor: FRAMED.includes(layout) ? ink : tintToWhite(tintSource, 0.62),
    hardShadow: HARD_SHADOW.includes(layout),
    font: SERIF.includes(layout) ? 'serif' : MONO.includes(layout) ? 'mono' : 'condensed',
    italic: ITALIC.includes(layout),
    titleTracking: layout === 'artdeco' || layout === 'editorial' ? 2.5 : layout === 'swiss' ? 0.5 : 1,
    texture: DOTS.includes(layout) ? 'dots' : STRIPES.includes(layout) ? 'stripes' : GRID.includes(layout) ? 'grid' : RULE.includes(layout) ? 'rule' : 'sheen',
    darkHeader,
    accent: pal.accent.toUpperCase(),
    accentOnWhite: readableOnWhite(pal.accent),
    ink,
    muted,
    bodyGradient,
    chipGradient,
    chipBorder: tintToWhite(tintSource, 0.66),
    rowAlt: tintToWhite(tintSource, 0.88),
    leaderTint: tintToWhite(pal.accent, 0.82, '#FFF3D6'),
    footerGradient,
    footerInk,
    pinstripe,
    headerStops,
    headerInk: (teamColour) => inkForStops(headerStops(teamColour)),
    stripeColour: (teamColour) => (darkHeader ? broadcastColour(teamColour) : pal.accent.toUpperCase()),
  };
}
