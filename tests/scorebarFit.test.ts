/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  PAINTER_BAR_SAFE_SPAN,
  PAINTER_BAR_SPAN,
  PAINTER_BAR_TARGET_SPAN,
  PAINTER_HEIGHT_RATIO,
  SCOREBOARD_SIZE_FACTOR,
  barContentWidth,
  barGeometry,
  captureBarTransform,
  painterBarFitScale,
  painterBottomMargin,
  scaledBarLayoutWidth,
  BAR_BOUNDS,
  barBounds,
  barFrameColour,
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
const scoreBar = read('src/design/ScoreBar.tsx');
const scaled = read('src/design/ScaledScoreBar.tsx');
const webStudio = read('src/camera/CameraStudio.web.tsx');
const liveView = read('modules/live-studio/android/src/main/java/expo/modules/livestudio/LiveStudioView.kt');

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

describe('one geometry: resting bar = flip bar, exactly (FAISAL 2026-12-11)', () => {
  // "Scoreboard khud bada hota hai boundary/wicket par, phir chhota ho
  // jata hai" + "jo during animation design hota hai wohi always
  // rakhna hai — zyada bada na kar do, jitna animation ke waqt hota
  // hai wohi kar do." The RN resting bar adopts the flip bar's span,
  // height and bottom edge; the flip bar itself does not move.
  const frames: [number, number][] = [
    [1280, 720], // Small capture frame
    [960, 540], // Medium capture frame
  ];
  for (const f of [SCOREBOARD_SIZE_FACTOR.small, SCOREBOARD_SIZE_FACTOR.normal, SCOREBOARD_SIZE_FACTOR.large]) {
    it(`factor ${f}: RN span/height/bottom = flip span/height/bottom in both frames`, () => {
      const g = barGeometry(f);
      // Flip bar (native/canvas): span and bottom margin in stream units.
      expect(g.fitScale * PAINTER_BAR_SPAN).toBeCloseTo(g.span);
      expect(g.span).toBeCloseTo(Math.min(1100 * f, PAINTER_BAR_SAFE_SPAN));
      expect(g.bottomMargin).toBeCloseTo(28 * g.fitScale);
      for (const [fw, fh] of frames) {
        const t = captureBarTransform(fw, fh, f);
        // RN bar stretched from the capture frame onto the 1280×720 stream.
        const rnSpan = t.layoutWidth * t.scaleX * (1280 / fw);
        const rnHeightScale = t.scaleY * (720 / fh); // per RN layout unit
        const rnBottomMargin = t.bottomMargin * (720 / fh);
        expect(rnSpan).toBeCloseTo(g.span);
        // Height: painter natural height is PAINTER_HEIGHT_RATIO× the RN
        // bar's, scaled by fitScale — the RN bar must land on it exactly.
        expect(rnHeightScale).toBeCloseTo(g.fitScale * PAINTER_HEIGHT_RATIO);
        expect(rnBottomMargin).toBeCloseTo(g.bottomMargin);
      }
    });
  }

  it('upright: RN span = tall flip span at every factor, both frames', () => {
    for (const f of [0.85, 1, 1.2]) {
      const g = barGeometry(f, true);
      expect(g.span).toBeCloseTo(Math.min(680 * f, 688));
      for (const [fw, fh] of [
        [720, 1280],
        [540, 960],
      ] as [number, number][]) {
        const t = captureBarTransform(fw, fh, f, true);
        expect(t.layoutWidth * t.scaleX * (720 / fw)).toBeCloseTo(g.span);
        expect(t.bottomMargin * (1280 / fh)).toBeCloseTo(g.bottomMargin);
      }
    }
  });

  it('layouts drawn off the shared bottom line are translated onto it', () => {
    expect(painterBottomMargin('arrow')).toBe(16);
    expect(painterBottomMargin('psl')).toBe(40);
    expect(painterBottomMargin('grand')).toBe(0);
    expect(painterBottomMargin('probug')).toBe(12);
    expect(painterBottomMargin('glassleague')).toBe(30);
    expect(painterBottomMargin('bar')).toBe(28);
  });
});

describe('all three renderers apply the fit', () => {
  it('native painter normalises and caps, upright capped too', () => {
    expect(painter).toContain('min(barScale * 1100f / 1256f, 1224f / 1256f)');
    expect(painter).toContain('min(barScale, (W - 32f) / (W - 40f))');
    expect(painter).not.toContain('canvas.scale(barScale, barScale)');
    expect(painter).toContain('28f - when (model.optString("layout"))');
  });

  it('web canvas wraps the drawing in the same fit scale', () => {
    expect(canvas).toContain('const fit = painterBarFitScale(barScale);');
    expect(canvas).toContain('ctx.scale(fit, fit);');
    expect(canvas).toContain('painterBottomMargin(m.layout)');
    expect(webStudio).toContain('boardFactorRef.current');
  });

  it('RN capture adopts the flip geometry; live page keeps its inset', () => {
    expect(capture).toContain('captureBarTransform(w, h, barScale, upright)');
    expect(capture).toContain('scaleX: barT.scaleX');
    expect(capture).toContain('scaleY: barT.scaleY');
    expect(scaled).toContain('scaledBarLayoutWidth(barContentWidth(width, 16), factor)');
  });
});

describe('event word flips inside the score zone (FAISAL 2026-12-13)', () => {
  // "Animation should come animated in the score place and go" — the
  // in-bar FOUR/SIX/WICKET flip, never a pill overlapping the bar. The
  // bar geometry stays the resting bar's (fit scale above); only the
  // score zone flips to the word and back.
  it('RN: layouts see the flip; overlay only for non-zone layouts', () => {
    // flipShown = the live flip, or (stillFlip capture) the event word
    // standing still in the score's own place for the flip window.
    expect(scoreBar).toContain('const flipShown = stillFlip && m.event ? { ...m.event, n: 0 } : events.flip;');
    expect(scoreBar).toContain('<FlipCtx.Provider value={flipShown}>');
    expect(scoreBar).toContain('ZONE_FLIP');
    expect(scoreBar).not.toContain('FlipOverlay'); // every layout flips its own zone (2026-12-14 audit)
    expect(scoreBar).toContain('1.78');
    expect(scoreBar).not.toContain('width={width} /> : null');
  });

  it('canvas: layouts draw with the event (zone flip), no pill', () => {
    expect(canvas).toContain('drawScoreInner(ctx, m, logo);');
    expect(canvas).not.toContain('eventPillC');
  });

  it('native: layouts see the flip; no pill over the bar', () => {
    expect(painter).toContain('if (flipT < 0f || flipT > 1f || m.isNull("event")) null else m.optJSONObject("event")');
    expect(painter).not.toContain('drawEventPill');
    expect(painter).toContain('1.78f');
  });

  it('stream keeps the app picture during the flip: size/logos/layout identical, word in score zone only', () => {
    // FAISAL, 2026-12-14: dropping the picture made the bar slightly
    // bigger and logos fell back to initials. 2026-12-15: a lane run
    // (50-truck / duck) no longer drops it either — the lane rides over
    // the app's own scoreboard picture; only a frame-owning
    // graphic/ad/replay suppresses flip and lane.
    expect(liveView).not.toContain('momentLive');
    expect(liveView).toContain('back.paint(model, celebration, overlayBitmap,');
    expect(liveView).toContain('if (frameOwned) -1f else flipT');
    expect(liveView).toContain('if (frameOwned || barAnimKind != null) null else lane');
    expect(painter).toContain('canvas.clipRect(zone)');
    expect(painter).toContain('flipWord(zone, ev)');
  });
});

describe('free-hit / thriller frame parity (items 3-4, 2026-12-13)', () => {
  it('every layout has measured bounds inside the 1280x720 frame', () => {
    const layouts = Object.keys(BAR_BOUNDS);
    expect(layouts.length).toBeGreaterThanOrEqual(52); // 52 layouts after FAISAL's 2026-12-20 cull (55 designs)
    for (const l of layouts) {
      const b = barBounds(l);
      expect(b.x0).toBeGreaterThanOrEqual(0);
      expect(b.x1).toBeLessThanOrEqual(1280);
      expect(b.y0).toBeGreaterThanOrEqual(0);
      expect(b.y1).toBeLessThanOrEqual(720);
      expect(b.x1).toBeGreaterThan(b.x0);
      expect(b.y1).toBeGreaterThan(b.y0);
    }
  });
  it('frame colour: thriller red wins, free hit gold, else none', () => {
    expect(barFrameColour({ thriller: true, freeHit: true })).toBe('#E11D2E');
    expect(barFrameColour({ thriller: false, freeHit: true })).toBe('#FFC93C');
    expect(barFrameColour({ thriller: false, freeHit: false })).toBeNull();
  });
  it('all three renderers draw the frame from the model flag', () => {
    expect(canvas).toContain('barFrameColour(m)');
    expect(canvas).toContain('barBounds(m.layout)');
    expect(painter).toContain('drawBarFrame(model)');
    expect(painter).toContain('m.optBoolean("freeHit")');
    expect(scoreBar).toContain("m.freeHit ?");
  });
  it('the RN frame is an absolute overlay with zero layout effect', () => {
    expect(scoreBar).not.toContain("borderWidth: 2.5, borderColor: '#FFC93C', borderRadius: 14, padding: 2");
    expect(scoreBar).toContain("position: 'absolute',\n                top: -4");
  });
  it('long names shrink to fit in canvas, native and RN instead of truncating', () => {
    expect(canvas).toContain('size * 0.38');
    expect(painter).toContain('size * 0.38f');
    expect(scoreBar).toContain('estimateWidth');
  });
  it('a new delivery ends a stale flip instead of leaving the zone flipped', () => {
    expect(scoreBar).toContain('if (!m.event) setFlip(null)');
  });
});
