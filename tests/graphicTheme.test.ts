import { describe, expect, it } from 'vitest';
import { contrastRatio, graphicTheme } from '../src/camera/graphicTheme';
import { broadcastColour, DESIGNS, PALETTES, TEAM_COLOURS } from '../src/design/themes';

const lum = (hex: string) => {
  const n = parseInt(hex.replace('#', ''), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

describe('stream graphics follow the selected scorecard design (item 6)', () => {
  it.each(DESIGNS.map((d) => [d.id, d] as const))('%s: white gradient body, readable ink, real gradients', (_id, d) => {
    const t = graphicTheme(d.id);
    // FAISAL's no-dark-graphics rule: the body is always white/near-white,
    // however dark the scorebar itself is.
    for (const stop of t.bodyGradient) expect(lum(stop)).toBeGreaterThan(0.72);
    for (const stop of t.chipGradient) expect(lum(stop)).toBeGreaterThan(0.6);
    // Ink and muted read on every body stop; the accent reads as small text.
    for (const stop of t.bodyGradient) {
      expect(contrastRatio(t.ink, stop)).toBeGreaterThanOrEqual(7);
      expect(contrastRatio(t.muted, stop)).toBeGreaterThanOrEqual(3.2);
    }
    expect(contrastRatio(t.accentOnWhite, '#FFFFFF')).toBeGreaterThanOrEqual(4.5);
    // Footer ink reads on every footer stop.
    for (const stop of t.footerGradient) expect(contrastRatio(t.footerInk, stop)).toBeGreaterThanOrEqual(4.5);
    // Gradients, not flat fills.
    expect(new Set(t.bodyGradient).size).toBeGreaterThan(1);
    expect(new Set(t.chipGradient).size).toBeGreaterThan(1);
    expect(new Set(t.footerGradient).size).toBeGreaterThan(1);
    expect(new Set(t.headerStops('#D62828')).size).toBeGreaterThan(1);
  });

  it('header ink reads on the team-colour gradient for every team colour and design', () => {
    const weak: string[] = [];
    for (const d of DESIGNS) {
      const t = graphicTheme(d.id);
      for (const colour of TEAM_COLOURS) {
        const ink = t.headerInk(colour);
        // Titles are large display type: 3:1 is the floor, on every stop.
        const worst = Math.min(...t.headerStops(colour).map((s) => contrastRatio(ink, s)));
        if (worst < 3) weak.push(`${d.id} ${colour}: ${worst.toFixed(2)}`);
      }
    }
    expect(weak).toEqual([]);
  });

  it('the team colour drives the header strip, except the PSL/Arrow navy exception', () => {
    for (const d of DESIGNS) {
      const t = graphicTheme(d.id);
      if (d.layout === 'psl' || d.layout === 'arrow') {
        expect(t.darkHeader).toBe(true);
        // Navy block header; the team colour survives as the pinstripe.
        for (const stop of t.headerStops('#D62828')) expect(lum(stop)).toBeLessThan(0.08);
        expect(t.stripeColour('#D62828')).toBe(broadcastColour('#D62828'));
        expect(t.footerInk).toBe(d.palette.accent.toUpperCase()); // gold on navy
      } else {
        expect(t.darkHeader).toBe(false);
        expect(t.headerStops('#D62828')[1]).toBe(broadcastColour('#D62828'));
        expect(t.stripeColour('#D62828')).toBe(d.palette.accent.toUpperCase());
      }
    }
  });

  it('a colour theme on the design id recolours the graphics, family stays', () => {
    const ocean = PALETTES.find((p) => p.id === 'ocean');
    const t = graphicTheme('psl|ocean');
    expect(t.layout).toBe('psl');
    expect(t.darkHeader).toBe(true);
    expect(t.accent).toBe(ocean?.palette.accent.toUpperCase());
    expect(graphicTheme('editorial|crimson').font).toBe('serif');
  });

  it('unknown or missing design ids fall back to a light broadcast family', () => {
    for (const id of [undefined, '', 'no-such-design']) {
      const t = graphicTheme(id);
      for (const stop of t.bodyGradient) expect(lum(stop)).toBeGreaterThan(0.72);
    }
  });

  it('template families keep their visual identity (font, texture, shape)', () => {
    expect(graphicTheme('editorial')).toMatchObject({ font: 'serif', texture: 'rule', radius: 6 });
    expect(graphicTheme('art-deco').font).toBe('serif');
    expect(graphicTheme('led-stadium')).toMatchObject({ font: 'mono', texture: 'dots' });
    expect(graphicTheme('futuristic-hud').font).toBe('mono');
    expect(graphicTheme('synthwave').italic).toBe(true);
    expect(graphicTheme('brutalism')).toMatchObject({ hardShadow: true, borderWidth: 3, radius: 6 });
    expect(graphicTheme('neumorphism').radius).toBe(30);
    expect(graphicTheme('neobrutalism')).toMatchObject({ radius: 6, texture: 'rule' });
    // Iridescent families get the spectrum pinstripe (four / accent / six).
    const holo = DESIGNS.find((d) => d.id === 'holographic');
    expect(graphicTheme('holographic').pinstripe).toEqual([
      holo?.palette.four.toUpperCase(),
      holo?.palette.accent.toUpperCase(),
      holo?.palette.six.toUpperCase(),
    ]);
    // Different designs really do theme differently.
    expect(graphicTheme('psl').bodyGradient).not.toEqual(graphicTheme('memphis').bodyGradient);
    expect(graphicTheme('broadcast').footerGradient).not.toEqual(graphicTheme('synthwave').footerGradient);
  });
});
