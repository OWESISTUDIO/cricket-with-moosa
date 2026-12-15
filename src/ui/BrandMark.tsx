import Svg, { Circle, Ellipse, G, Path, Rect } from 'react-native-svg';

/**
 * The Gemini home header mark: a red cricket ball with broad red motion swooshes
 * trailing to its left. Drawn in code (SVG) so it stays crisp at any size —
 * no raster logo asset exists for it.
 *
 * Measured from the Gemini header crop (scaled to a 390dp phone): the ball is
 * ~38dp across and nearly half the mark's width, the swoosh group ~78dp wide.
 * So the viewBox is drawn with the ball at 49% of the width (r=27 of 110).
 */
export function RedBallMark({ width = 82, height = 48 }: { width?: number; height?: number }) {
  return (
    <Svg width={width} height={height} viewBox="0 0 110 64" accessibilityLabel="Cricket with Moosa logo">
      {/* Swooshes: three broad red motion trails sweeping in from the left,
          disappearing behind the ball (drawn first, so the ball covers their ends). */}
      <Path d="M 3 12 C 24 4, 48 6, 70 20" fill="none" stroke="#E5383B" strokeWidth={5} strokeLinecap="round" opacity={0.95} />
      <Path d="M 2 28 C 24 20, 48 22, 72 29" fill="none" stroke="#FF2D42" strokeWidth={4.5} strokeLinecap="round" opacity={0.9} />
      <Path d="M 6 48 C 28 42, 50 40, 68 44" fill="none" stroke="#C8102E" strokeWidth={4} strokeLinecap="round" opacity={0.75} />
      <Path d="M 12 58 C 30 53, 50 55, 70 57" fill="none" stroke="#E5383B" strokeWidth={3} strokeLinecap="round" opacity={0.7} />
      {/* The ball — SOLID fills only. It used to be one circle filled with a
          radial gradient, and that gradient fill does not paint in the web
          export: the ball vanished and only the swooshes + seam showed (FAISAL
          spotted it in the wizard screenshots). So the ball is now a solid red
          disc, a lighter highlight disc kept fully inside its edge, and a
          darker shade along its bottom half — every shape stays within the
          ball, and solid fills paint identically on web and native. */}
      <Circle cx={76} cy={32} r={27} fill="#E5383B" />
      <Circle cx={68} cy={24} r={15} fill="#FF8A7A" opacity={0.4} />
      <Path d="M 49 32 A 27 27 0 0 0 103 32 Z" fill="#8E0A1F" opacity={0.22} />
      {/* Stitched seam across the ball. */}
      <Path d="M 63 8 Q 79 32 63 56" fill="none" stroke="#FFFFFF" strokeWidth={1.6} strokeDasharray="3 2.5" opacity={0.85} />
      {/* Top-left shine. */}
      <Ellipse cx={67} cy={21} rx={7} ry={4.5} fill="#FFFFFF" opacity={0.35} transform="rotate(-30 67 21)" />
    </Svg>
  );
}

/**
 * The white bat + red ball mark on the red NEW card, like the Gemini design:
 * a BIG white bat leaning steeply diagonal (navy edge/shading on its left side)
 * with a big white ball with red swirl seams at its lower end.
 *
 * Measured from the Gemini card crop (scaled to a 390dp phone): the card is
 * ~124dp tall, the bat spans most of that height diagonally, the ball is
 * ~44dp across. The bat is drawn long and steep (55°) so its vertical extent
 * fills the card, and the ball is nearly a quarter of the mark's width.
 */
export function BatBallMark({ width = 112, height = 112 }: { width?: number; height?: number }) {
  return (
    <Svg width={width} height={height} viewBox="0 0 120 120" accessibilityLabel="Bat and ball">
      {/* Bat: handle + blade, leaning steeply diagonal, navy-edged. */}
      <G transform="rotate(55 55 58)">
        <Rect x={49} y={2} width={12} height={26} rx={4} fill="#FFFFFF" stroke="#101B3A" strokeWidth={2.5} />
        <Rect x={40} y={26} width={30} height={72} rx={9} fill="#FFFFFF" stroke="#101B3A" strokeWidth={3} />
        {/* Clean spine line only — the old navy shade + grey band made the blade
            read as cut/chipped (FAISAL). */}
        <Rect x={52} y={32} width={3} height={58} rx={1.5} fill="#D9DEE8" />
      </G>
      {/* Ball at the bat's lower end: white with red swirl seams. */}
      <Circle cx={80} cy={88} r={24} fill="#FFFFFF" stroke="#C8102E" strokeWidth={1.5} />
      <Path d="M 61 74 Q 80 88 61 102" fill="none" stroke="#E5383B" strokeWidth={3} strokeLinecap="round" />
      <Path d="M 69 68 Q 94 88 69 108" fill="none" stroke="#E5383B" strokeWidth={3} strokeLinecap="round" />
      <Path d="M 78 65 Q 101 88 78 111" fill="none" stroke="#C8102E" strokeWidth={2.5} strokeLinecap="round" opacity={0.85} />
      <Ellipse cx={71} cy={78} rx={6} ry={3.5} fill="#000000" opacity={0.08} transform="rotate(-30 71 78)" />
    </Svg>
  );
}
