/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  PAINTER_BAR_SAFE_SPAN,
  PAINTER_BAR_SPAN,
  PAINTER_BAR_TARGET_SPAN,
  SCOREBOARD_SIZE_FACTOR,
  barContentWidth,
  painterBarFitScale,
  scaledBarLayoutWidth,
} from '../src/design/scoreboardSize';

/**
 * FAISAL, 2026-12-11 (live-testing 1.0.31): "scoreboard bada ho kar side
 * se bahar nikal jata hai jab replay hota hai" — the Arrow bar in its
 * FOUR flip state was wider than the frame, both team badges clipped.
 *
 * Root cause: two different bars. At rest the stream shows the app-drawn
 * picture (RN bar, max 1100 wide in the 1280 frame). The moment a
 * FOUR/SIX/WICKET flip runs, the native painter draws its OWN bar — and
 * its widest design (Arrow, tips at x=14..1270) spans 1256 of the frame,
 * so the bar visibly grew; Bara's raw 1.2 scale then pushed it clean
 * out of the frame. The web canvas fallback mirrored the same geometry
 * and ignored the size setting entirely.
 *
 * The fix, pinned here: painter scale is normalised (Normal lands on
 * the app bar's 1100 span) and capped at a safe 1224 span at every
 * size, in all three renderers; the RN bar's content width keeps a
 * safe side inset even at Bara.
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
const painter = read('modules/live-studio/android/src/main/java/expo/modules/livestudio/ScorePainter.kt');
const canvas = read('src/camera/drawScore.ts');
const capture = read('src/camera/OverlayCapture.tsx');
const scaled = read('src/design/ScaledScoreBar.tsx');
const webStudio = read('src/camera/CameraStudio.web.tsx');

describe('painter bar fit scale', () => {
  it('Normal lands the widest design on the app bar span (no growth on flip)', () => {
    expect(painterBarFitScale(SCOREBOARD_SIZE_FACTOR.normal) * PAINTER_BAR_SPAN).toBeCloseTo(PAINTER_BAR_TARGET_SPAN);
    expect(PAINTER_BAR_TARGET_SPAN).toBe(1100);
  });

  it('Chhota shrinks from there, Bara grows but is capped at the safe span', () => {
    expect(painterBarFitScale(SCOREBOARD_SIZE_FACTOR.small) * PAINTER_BAR_SPAN).toBeCloseTo(935);
    expect(painterBarFitScale(SCOREBOARD_SIZE_FACTOR.large) * PAINTER_BAR_SPAN).toBeCloseTo(PAINTER_BAR_SAFE_SPAN);
    expect(PAINTER_BAR_SAFE_SPAN).toBe(1224);
  });

  it('no factor, however large, ever exceeds the safe span (28 a side on 1280)', () => {
    for (const f of [0.85, 1, 1.2, 1.5, 3]) {
      const span = painterBarFitScale(f) * PAINTER_BAR_SPAN;
      expect(span).toBeLessThanOrEqual(PAINTER_BAR_SAFE_SPAN);
      expect((1280 - span) / 2).toBeGreaterThanOrEqual(28);
    }
    expect(painterBarFitScale(0)).toBeCloseTo(painterBarFitScale(1));
    expect(painterBarFitScale(Number.NaN)).toBeCloseTo(painterBarFitScale(1));
  });
});

describe('RN bar content width keeps a safe inset', () => {
  it('the 1280 stream frame keeps 28 a side even at Bara', () => {
    const content = barContentWidth(1280);
    expect(content).toBe(1224);
    // Bara: laid out inverse, scaled back — visual width is the content.
    expect(scaledBarLayoutWidth(content, SCOREBOARD_SIZE_FACTOR.large) * SCOREBOARD_SIZE_FACTOR.large).toBeCloseTo(1224);
  });

  it('smaller frames keep at least the old 18-a-side inset', () => {
    expect(barContentWidth(960)).toBe(918);
    expect(barContentWidth(720)).toBe(684);
    expect(barContentWidth(540)).toBe(504);
    expect(barContentWidth(0)).toBe(0);
  });

  it('the live page bar keeps an inset at Bara too', () => {
    expect(barContentWidth(390, 16)).toBeCloseTo(372.94, 2);
  });
});

describe('all three renderers apply the fit', () => {
  it('native painter normalises and caps, upright capped too', () => {
    expect(painter).toContain('min(barScale * 1100f / 1256f, 1224f / 1256f)');
    expect(painter).toContain('min(barScale, (W - 32f) / (W - 40f))');
    expect(painter).not.toContain('canvas.scale(barScale, barScale)');
  });

  it('web canvas wraps the drawing in the same fit scale', () => {
    expect(canvas).toContain('const fit = painterBarFitScale(barScale);');
    expect(canvas).toContain('ctx.scale(fit, fit);');
    expect(webStudio).toContain('boardFactorRef.current');
  });

  it('RN capture and live page lay the bar out inside the safe content width', () => {
    expect(capture).toContain('scaledBarLayoutWidth(barContentWidth(w), barScale)');
    expect(scaled).toContain('scaledBarLayoutWidth(barContentWidth(width, 16), factor)');
  });
});
