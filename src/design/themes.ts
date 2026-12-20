/**
 * Scoreboard designs. A design decides shape and mood; colours come from the design's palette
 * unless a team has chosen its own. Every colour pair here keeps text readable on its
 * background (checked by eye against WCAG AA at the sizes used).
 */
export interface Palette {
  /** Main surface of the scoreboard. */
  bg: string;
  /** Raised strip (team name, over balls). */
  panel: string;
  text: string;
  muted: string;
  accent: string;
  /** Colour flashed for a four, a six and a wicket. */
  four: string;
  six: string;
  wicket: string;
}

/**
 * How the scoreboard is built, not just coloured: one long bar, floating capsules, a two-row
 * TV ticker, a compact corner box, or slanted sport segments.
 */
export type Layout =
  | 'bar'
  | 'pills'
  | 'ticker'
  | 'angled'
  | 'glass'
  | 'split'
  | 'tab'
  | 'ribbon'
  | 'neonline'
  | 'blocks'
  | 'badge'
  | 'lowerthird'
  | 'gradient'
  | 'tvbug'
  | 'probug'
  | 'glassleague'
  | 'grand'
  | 'psl'
  | 'depth3d'
  | 'glassstack'
  | 'metalshield'
  | 'waves'
  | 'versus'
  | 'equation'
  | 'proud'
  | 'neumorph'
  | 'glassmorph'
  | 'skeuo'
  | 'brutal'
  | 'slim'
  | 'maximal'
  | 'bento'
  | 'y2k'
  | 'memphis'
  | 'flat3d'
  | 'isometric'
  | 'liquid'
  | 'organic'
  | 'holographic'
  | 'metallic3d'
  | 'hud'
  | 'material'
  | 'artdeco'
  | 'vaporwave'
  | 'synthwave'
  | 'neobrutal'
  | 'glassneon'
  | 'editorial'
  | 'retrobroadcast'
  | 'modernbroadcast'
  | 'led'
  | 'arrow';

export interface Design {
  id: string;
  name: string;
  /** Corner style of the overlay bar. */
  shape: 'pill' | 'sharp' | 'soft';
  layout: Layout;
  palette: Palette;
}

export const DESIGNS: Design[] = [
  {
    // TV-style default: deep navy, gold for what matters, sharp edges.
    id: 'broadcast',
    name: 'Broadcast',
    shape: 'sharp',
    layout: 'bar',
    palette: { bg: '#0A1430', panel: '#15244B', text: '#FFFFFF', muted: '#A7B4D4', accent: '#F4C430', four: '#1A6FD1', six: '#7E3FD8', wicket: '#D7263D' },
  },
  {
    // TV score bug: a white bar, round team badges at each end, a black centre block for
    // team v team and the score, and an orange line under it for the chase (target / need /
    // required rate) or the rates and partnership in the first innings.
    id: 'tv-bug',
    name: 'TV Bug',
    shape: 'sharp',
    layout: 'tvbug',
    palette: { bg: '#FFFFFF', panel: '#F1F2F4', text: '#111318', muted: '#5D6675', accent: '#FF7A00', four: '#0A66C2', six: '#7B3FE4', wicket: '#D93025' },
  },
  {
    id: 'stadium',
    name: 'Floating',
    shape: 'pill',
    layout: 'pills',
    palette: { bg: '#0F1B2D', panel: '#1B2B44', text: '#F4F7FB', muted: '#9FB0C8', accent: '#F5B829', four: '#2F80ED', six: '#9B51E0', wicket: '#EB5757' },
  },
  {
    id: 'green-park',
    name: 'TV Ticker',
    shape: 'sharp',
    layout: 'ticker',
    palette: { bg: '#0E2A1F', panel: '#174332', text: '#F1F8F4', muted: '#9CC3AE', accent: '#7ED957', four: '#3FA9F5', six: '#F2C94C', wicket: '#FF6B5B' },
  },
  {
    id: 'sunset',
    name: 'Sport',
    shape: 'sharp',
    layout: 'angled',
    palette: { bg: '#2B1330', panel: '#43204A', text: '#FFF5F2', muted: '#D7AFC4', accent: '#FF8A4C', four: '#4FC3F7', six: '#FFD54F', wicket: '#FF5370' },
  },
  {
    id: 'night-neon',
    name: 'Neon Pills',
    shape: 'pill',
    layout: 'pills',
    palette: { bg: '#07070C', panel: '#14141F', text: '#F2F2FF', muted: '#9A9AB8', accent: '#00E5A8', four: '#00B8FF', six: '#FF3DCB', wicket: '#FF4D4D' },
  },
  {
    id: 'desert',
    name: 'Desert Sport',
    shape: 'sharp',
    layout: 'angled',
    palette: { bg: '#3B2A1A', panel: '#56402A', text: '#FFF8EE', muted: '#D9C2A3', accent: '#F2A65A', four: '#6FC3DF', six: '#F7D35C', wicket: '#E8604C' },
  },
  {
    id: 'glass',
    name: 'Glass',
    shape: 'soft',
    layout: 'glass',
    palette: { bg: 'rgba(12,18,32,0.62)', panel: 'rgba(255,255,255,0.10)', text: '#FFFFFF', muted: '#C7D0E0', accent: '#5CE1E6', four: '#3D8BFD', six: '#B76BFF', wicket: '#FF5C5C' },
  },
  {
    id: 'split',
    name: 'Split',
    shape: 'sharp',
    layout: 'split',
    palette: { bg: '#111318', panel: '#1E2128', text: '#FFFFFF', muted: '#A3A9B6', accent: '#FFC93C', four: '#2F80ED', six: '#9B51E0', wicket: '#EB5757' },
  },
  {
    id: 'tab',
    name: 'Tab',
    shape: 'soft',
    layout: 'tab',
    palette: { bg: '#141414', panel: '#262626', text: '#FFFFFF', muted: '#A6A6A6', accent: '#FF4D4D', four: '#2D9CDB', six: '#BB6BD9', wicket: '#EB5757' },
  },
  {
    id: 'ribbon',
    name: 'Gold Ribbon',
    shape: 'sharp',
    layout: 'ribbon',
    palette: { bg: '#1A1205', panel: '#2B1F0A', text: '#FFF7E0', muted: '#D8C38E', accent: '#E8B400', four: '#3FA9F5', six: '#C77DFF', wicket: '#FF5B5B' },
  },
  {
    id: 'neonline',
    name: 'Neon Line',
    shape: 'soft',
    layout: 'neonline',
    palette: { bg: '#05060A', panel: '#0F1220', text: '#E9FBFF', muted: '#86A3B8', accent: '#00F0FF', four: '#00B8FF', six: '#FF3DCB', wicket: '#FF4D4D' },
  },
  {
    id: 'blocks',
    name: 'Blocks',
    shape: 'sharp',
    layout: 'blocks',
    palette: { bg: '#1B1B1F', panel: '#2A2A31', text: '#FFFFFF', muted: '#A9A9B5', accent: '#FF7A00', four: '#2F80ED', six: '#9B51E0', wicket: '#EB5757' },
  },
  {
    id: 'badge',
    name: 'Badge',
    shape: 'pill',
    layout: 'badge',
    palette: { bg: '#0E1B33', panel: '#182A4D', text: '#FFFFFF', muted: '#A4B5D6', accent: '#FFC93C', four: '#4C9AFF', six: '#B58CFF', wicket: '#FF6B6B' },
  },
  {
    id: 'lowerthird',
    name: 'Lower Third',
    shape: 'sharp',
    layout: 'lowerthird',
    palette: { bg: '#FFFFFF', panel: '#E8ECF3', text: '#101B3A', muted: '#5D6675', accent: '#D10F25', four: '#0A66C2', six: '#7B3FE4', wicket: '#D93025' },
  },
  {
    id: 'gradient',
    name: 'Pro Gradient',
    shape: 'soft',
    layout: 'gradient',
    palette: { bg: '#1D0B3A', panel: '#3A1670', text: '#FFFFFF', muted: '#C9B8EA', accent: '#FFB800', four: '#38B6FF', six: '#FF5DA2', wicket: '#FF5757' },
  },
  {
    id: 'glass-light',
    name: 'Frost',
    shape: 'pill',
    layout: 'glass',
    palette: { bg: 'rgba(255,255,255,0.80)', panel: 'rgba(16,27,58,0.08)', text: '#101B3A', muted: '#4A5568', accent: '#D10F25', four: '#0A66C2', six: '#7B3FE4', wicket: '#D93025' },
  },
  {
    // Pro Bug (FAISAL's pick, 2026-12-07): a compact bug at the bottom-left that leaves the
    // pitch clear — the batting side's colour block, a navy batters segment, the bowler and
    // this over, a thin gold line on top and the rates as chips underneath. Panel is the
    // this-over ball colour (#22335C in the design); the bowler segment's deeper navy is a
    // fixed part of the layout, drawn by the renderers.
    id: 'pro-bug',
    name: 'Pro Bug',
    shape: 'sharp',
    layout: 'probug',
    palette: { bg: '#101B3A', panel: '#22335C', text: '#FFFFFF', muted: '#9FB0C9', accent: '#FFC93C', four: '#2563A8', six: '#7E3FD8', wicket: '#D7263D' },
  },
  {
    // Glass League (FAISAL's pick, 2026-12-07): one full-width dark-glass bar, rounded, with
    // ringed team discs at both ends, a huge score, and the rates and match title as pills
    // along the bottom. Kept deliberately slim: the renderers trim the vertical padding so
    // the bar hugs its content. Panel is the pills' translucent white.
    id: 'glass-league',
    name: 'Glass League',
    shape: 'soft',
    layout: 'glassleague',
    palette: { bg: 'rgba(9,15,33,0.78)', panel: 'rgba(255,255,255,0.09)', text: '#FFFFFF', muted: '#9FB0C9', accent: '#FFC93C', four: '#2563A8', six: '#B76BFF', wicket: '#FF5C5C' },
  },
  {
    // Grand Broadcast (FAISAL's pick, 2026-12-07): the full TV strap, edge to edge in two
    // tiers — a match strip (both teams, the title and venue, a red rule under it) over the
    // play tier (big score and overs, batters, bowler, this over, the rates).
    id: 'grand',
    name: 'Grand Broadcast',
    shape: 'sharp',
    layout: 'grand',
    palette: { bg: '#0D1730', panel: '#131F42', text: '#FFFFFF', muted: '#9FB0C9', accent: '#FFC93C', four: '#2563A8', six: '#7E3FD8', wicket: '#D7263D' },
  },
  {
    // PSL (FAISAL's pick, 2026-12-07; v2 rebuilt faithful to his HK v PZ photo after he
    // rejected v1's flat rectangle): a rounded, glossy bar in the batting side's own
    // colour — fixture, the big score and the circled P in the bar — closed at both ends
    // by shield badges taller than the bar, the two batsmen in dark pills hanging below
    // it, and a navy block on the right with a slanted title tab, the target, the bowler
    // and this over as outlined boxes. The palette's bg is that navy block; the bright
    // bar itself takes the batting team's colour, as on TV (the lime in his photo is
    // the batting side's colour, not the design's).
    id: 'psl',
    name: 'PSL',
    shape: 'sharp',
    layout: 'psl',
    palette: { bg: '#0B1B3F', panel: '#12295C', text: '#FFFFFF', muted: '#9FB0C9', accent: '#FFC93C', four: '#2563A8', six: '#7E3FD8', wicket: '#D7263D' },
  },
  {
    // 3D Depth (FAISAL's ask, 2026-12-08 — "depth dikhai de"): a layered, physical
    // bar, built like a solid broadcast object rather than a flat strap. The main
    // bar is a raised slab (lit top edge, shaded foot, soft shadow under it); the
    // score sits sunk in a recessed well (the palette's panel); the two team badges
    // are thick extruded discs standing proud of the slab at both ends, each with
    // its own shadow; the batsmen ride on floating pills below the slab. The
    // renderers derive the slab's lit and shaded faces from bg by shade, so a
    // colour theme still drives the whole construction.
    id: '3d-depth',
    name: '3D Depth',
    shape: 'soft',
    layout: 'depth3d',
    palette: { bg: '#101E3C', panel: '#0A1328', text: '#FFFFFF', muted: '#A9BAD6', accent: '#FFC93C', four: '#2563A8', six: '#7E3FD8', wicket: '#D7263D' },
  },
  {
    // Glass Stack (3D set, 2026-12-09): three glass plates with air between them —
    // a back plate peeking above, the main plate carrying the play, and the score
    // on its own smaller plate lifted in front of both, every plate edged with a
    // chrome light line and casting its own shadow. Translucent like the glass
    // designs (the ratios in the theme test skip rgba, as they do for Glass).
    id: 'glass-stack',
    name: 'Glass Stack',
    shape: 'soft',
    layout: 'glassstack',
    palette: { bg: 'rgba(10,16,30,0.66)', panel: 'rgba(255,255,255,0.10)', text: '#FFFFFF', muted: '#C7D0E0', accent: '#FFC93C', four: '#2563A8', six: '#B76BFF', wicket: '#FF5C5C' },
  },
  {
    // Metal Shield (3D set, 2026-12-09): a brushed-steel slab with a team-colour
    // inlay stripe, the score engraved on a dark plate rimmed in metal, and true
    // shield badges — steel rim, team-colour face — standing proud of the slab at
    // both ends. The slab's faces are shades of the steel bg in the renderers.
    id: 'metal-shield',
    name: 'Metal Shield',
    shape: 'soft',
    layout: 'metalshield',
    palette: { bg: '#2E3440', panel: '#1C212B', text: '#FFFFFF', muted: '#B9C2D0', accent: '#FFC93C', four: '#2563A8', six: '#7E3FD8', wicket: '#D7263D' },
  },
  {
    // Waves (2026-12-09, from FAISAL's reference photo): batters on the
    // batting side's colour left, a white centre plate with the team and the
    // big score, overs and run rate, the bowler on the bowling side's colour
    // right — the zones parted by wave curves, not straight cuts. The photo's
    // green and red are the two teams' colours there, not the design's.
    id: 'waves',
    name: 'Waves',
    shape: 'soft',
    layout: 'waves',
    palette: { bg: '#FFFFFF', panel: '#EDF0F4', text: '#111318', muted: '#5D6675', accent: '#FFC93C', four: '#2563A8', six: '#7E3FD8', wicket: '#D93025' },
  },
  {
    // Versus (2026-12-09, from FAISAL's reference photo): a split bar — the
    // batting side's colour left with the team, the big score, "v opponent"
    // and the overs plus both batters; a black TARGET block in the centre;
    // the bowling side's colour right with the bowler and this-over boxes.
    // The photo's red and blue are the two teams' colours there.
    id: 'versus',
    name: 'Versus',
    shape: 'sharp',
    layout: 'versus',
    palette: { bg: '#0B0D10', panel: '#1E2128', text: '#FFFFFF', muted: '#A3A9B6', accent: '#FFC93C', four: '#2F80ED', six: '#7E3FD8', wicket: '#EB5757' },
  },
  {
    // Equation (2026-12-09, from FAISAL's reference photo): the first batter
    // plain, the striker in a dark pill, a dark centre block with the team,
    // the big score and the overs, a gold line under it with the equation
    // ("NEED 95 OFF 65"), round discs with the real team badges at both
    // edges, and the bowler with figures plus the venue on the right. The
    // side zones sit in the batting side's colour; the centre block stays
    // dark and the gold line is kept.
    id: 'equation',
    name: 'Equation',
    shape: 'soft',
    layout: 'equation',
    palette: { bg: '#0F1626', panel: '#1B2742', text: '#FFFFFF', muted: '#9FB0C9', accent: '#FFC93C', four: '#2563A8', six: '#7E3FD8', wicket: '#D7263D' },
  },
  {
    // Proud (2026-12-09, from FAISAL's reference photo): big team logos
    // PROTRUDING out of the bar at both edges — the design's signature — the
    // score on a light plate on the left, a "v opponent + venue" strip under
    // it, the batters with a tick on the striker, TARGET in the middle, the
    // bowler with the balls boxes under him on the right. On a FOUR or a SIX
    // a band with the word repeated scrolls past UNDERNEATH the card (the
    // card stays on top); a wicket keeps the in-bar flip.
    id: 'proud',
    name: 'Proud',
    shape: 'soft',
    layout: 'proud',
    palette: { bg: '#10182E', panel: '#1B2742', text: '#FFFFFF', muted: '#9FB0C9', accent: '#FFC93C', four: '#2563A8', six: '#7E3FD8', wicket: '#D7263D' },
  },
  {
    // Neumorphism (30-design batch, 2026-12-09): a matte embossed strip in
    // one soft neutral stuff — sections raised out of the slab or pressed
    // into it, told apart only by the dual light (pale above-left, soft
    // shade below-right). The play carries the colour: the score in a
    // recessed well in the batting colour, the team colours seated inside
    // raised discs, raised pills for the players underneath.
    id: 'neumorphism',
    name: 'Neumorphism',
    shape: 'soft',
    layout: 'neumorph',
    palette: { bg: '#E4E7EF', panel: '#D9DDE9', text: '#232946', muted: '#5A6076', accent: '#B98A1C', four: '#2563A8', six: '#7E3FD8', wicket: '#D7263D' },
  },
  {
    // Glassmorphism (30-design batch, 2026-12-09): one translucent
    // frosted-glass strip with a thick bright rim and a diagonal reflection,
    // the play floating inside it as separate glass sections — score,
    // batters, bowler, fielding — and the facts as glass tablets underneath.
    id: 'glassmorphism',
    name: 'Glassmorphism',
    shape: 'soft',
    layout: 'glassmorph',
    palette: { bg: '#1B2B4A', panel: '#24365C', text: '#FFFFFF', muted: '#B9C8E4', accent: '#7ED0FF', four: '#2563A8', six: '#7E3FD8', wicket: '#D7263D' },
  },
  {
    // Skeuomorphism (30-design batch, 2026-12-09): a physical scoreboard —
    // dark leather body with a stitched seam, a brushed-steel rail with the
    // title engraved between two screws, the score engraved on a brass
    // plate, steel-ringed enamel badges, riveted leather tabs for the players.
    id: 'skeuomorphism',
    name: 'Skeuomorphism',
    shape: 'soft',
    layout: 'skeuo',
    palette: { bg: '#2E1D14', panel: '#4A3226', text: '#F5E9D3', muted: '#C9AE8C', accent: '#E8C96A', four: '#3D8BFD', six: '#B76BFF', wicket: '#FF6B5B' },
  },
  {
    // Brutalism (30-design batch, 2026-12-09): chunky rectangular blocks in
    // thick black frames, hard offset shadows, oversized extruded numbers —
    // the score in the batting colour, batters in a white block, the bowler
    // in a black block with loud yellow figures, facts in the yellow block.
    id: 'brutalism',
    name: 'Brutalism',
    shape: 'sharp',
    layout: 'brutal',
    palette: { bg: '#141414', panel: '#262626', text: '#FFFFFF', muted: '#BDBDBD', accent: '#FFD21F', four: '#3D8BFD', six: '#B76BFF', wicket: '#FF6B5B' },
  },
  {
    // Minimalism (30-design batch, 2026-12-09): a slim premium strip — one
    // off-white pill, hairline dividers, whispered labels, floating numbers;
    // the team colours only as hairline badge rings and the stroke under
    // the score. The facts whisper underneath in spaced capitals.
    id: 'minimalism',
    name: 'Minimalism',
    shape: 'pill',
    layout: 'slim',
    palette: { bg: '#FAFAF7', panel: '#EFEDE8', text: '#16181D', muted: '#7A7E87', accent: '#B98A1C', four: '#2563A8', six: '#7E3FD8', wicket: '#D7263D' },
  },
  {
    // Maximalism (30-design batch, 2026-12-09): a hazard-striped crown in
    // the batting colour, a glowing deep-violet bar packed with framed
    // zones, and a facts band underneath carrying three facts at once.
    id: 'maximalism',
    name: 'Maximalism',
    shape: 'soft',
    layout: 'maximal',
    palette: { bg: '#12081F', panel: '#241040', text: '#FFFFFF', muted: '#C4B0E8', accent: '#FF2E88', four: '#2EE6A8', six: '#FFD21F', wicket: '#FF4757' },
  },
  {
    // Bento Grid (30-design batch, 2026-12-09): one soft backing plate
    // holding separate rounded compartments — badge tile, score tile, a
    // target / fact tile, the fielding tile — over a batters tile and a
    // bowler tile. Each compartment keeps its own soft shadow, like the
    // tiles of a bento box laid in one connected strip.
    id: 'bento',
    name: 'Bento Grid',
    shape: 'soft',
    layout: 'bento',
    palette: { bg: '#E9EBEF', panel: '#FFFFFF', text: '#171A21', muted: '#5C6270', accent: '#C24E02', four: '#2563A8', six: '#7E3FD8', wicket: '#D7263D' },
  },
  {
    // Y2K (30-design batch, 2026-12-09): a chrome frame around deep
    // space-blue glossy panels — silvered team names and score, an
    // iridescent rainbow strip between the rows, cyan for what matters.
    id: 'y2k',
    name: 'Y2K',
    shape: 'soft',
    layout: 'y2k',
    palette: { bg: '#10131F', panel: '#1B2138', text: '#FFFFFF', muted: '#B9C2DC', accent: '#7DF9FF', four: '#3D8BFD', six: '#FF71CE', wicket: '#FF3860' },
  },
  {
    // Memphis Design (30-design batch, 2026-12-09): the 80s Memphis Group
    // look — a warm cream stage scattered with confetti geometry (dots,
    // squiggles, triangles, crosses), the play in bold 3D blocks with
    // hard offset shadows: the score in a team-colour block, the fact in
    // a coral block, the players in white blocks edged black.
    id: 'memphis',
    name: 'Memphis Design',
    shape: 'soft',
    layout: 'memphis',
    palette: { bg: '#FFF3E0', panel: '#FFFFFF', text: '#1D1D1B', muted: '#6B6259', accent: '#FF5964', four: '#2563A8', six: '#7E3FD8', wicket: '#D7263D' },
  },
  {
    // Flat Design 3D (30-design batch, 2026-12-09): flat-design colour
    // blocks given an UNMISTAKABLE extrusion — every block is a stack of
    // offset layers stepping down-right in deepening shades, so the bar
    // reads as thick coloured slabs piled on the picture. Big raised
    // type throughout (FAISAL's rules: no flat, big raised text).
    id: 'flat-design-3d',
    name: 'Flat Design 3D',
    shape: 'soft',
    layout: 'flat3d',
    palette: { bg: '#2D4059', panel: '#3A5173', text: '#FFFFFF', muted: '#B9C6DA', accent: '#FFD166', four: '#3D8BFD', six: '#B76BFF', wicket: '#FF6B5B' },
  },
  {
    // Isometric Design (30-design batch, 2026-12-09): the bar built as
    // isometric blocks — top faces lit, left faces mid, right faces in
    // shade, the whole strip stepped like a 3D model on a grid. Slate
    // and mint, big raised type.
    id: 'isometric',
    name: 'Isometric Design',
    shape: 'sharp',
    layout: 'isometric',
    palette: { bg: '#1E2A38', panel: '#2A3A4E', text: '#FFFFFF', muted: '#A7B8C8', accent: '#4DE8C2', four: '#3D8BFD', six: '#B76BFF', wicket: '#FF6B5B' },
  },
  {
    // Liquid Design (30-design batch, 2026-12-09): deep-violet glass
    // with liquid blobs — soft organic highlights drifting behind the
    // panes, glossy wet edges, the play floating in rounded liquid
    // cells. Big raised type with a wet sheen.
    id: 'liquid',
    name: 'Liquid Design',
    shape: 'pill',
    layout: 'liquid',
    palette: { bg: '#1B1035', panel: '#2A1B52', text: '#FFFFFF', muted: '#BDB0E8', accent: '#4DE8FF', four: '#3D8BFD', six: '#FF71CE', wicket: '#FF5C5C' },
  },
  {
    // Organic Design (30-design batch, 2026-12-09): a sculpted bar of
    // deep moss and leaf — pebble cells with big uneven rounding, a
    // warm ochre light on the score, bone-white type. Earthy materials,
    // soft flowing shapes, nothing straight or sharp. Big raised type.
    id: 'organic',
    name: 'Organic Design',
    shape: 'pill',
    layout: 'organic',
    palette: { bg: '#22331C', panel: '#31482A', text: '#F7F2DF', muted: '#BCC7A4', accent: '#E3B341', four: '#3D8BFD', six: '#B76BFF', wicket: '#FF6B5B' },
  },
  {
    // Holographic Design (30-design batch, 2026-12-09): iridescent
    // panels on near-black indigo — a rainbow sheen drifting across
    // the bar, a prismatic light line along the top, holographic
    // badge rings, and the score in bright prismatic type over a
    // spectrum rule. Big raised type throughout.
    id: 'holographic',
    name: 'Holographic Design',
    shape: 'soft',
    layout: 'holographic',
    palette: { bg: '#0C0C1D', panel: '#171730', text: '#FFFFFF', muted: '#B9B9D9', accent: '#7DF9FF', four: '#3D8BFD', six: '#FF71CE', wicket: '#FF5C5C' },
  },
  {
    // Metallic 3D (30-design batch, 2026-12-09): heavy polished
    // chrome — a bright mirror-metal slab bolted at the corners, the
    // play on black-glass plates rimmed in chrome, the numerals
    // extruded with a hard metal shadow. Not the dark brushed steel
    // of Metal Shield: this is the bright chrome machine. Big raised
    // type throughout.
    id: 'metallic-3d',
    name: 'Metallic 3D',
    shape: 'soft',
    layout: 'metallic3d',
    palette: { bg: '#3A3F47', panel: '#22262D', text: '#FFFFFF', muted: '#C3CAD4', accent: '#FFC93C', four: '#2563A8', six: '#7E3FD8', wicket: '#D7263D' },
  },
  {
    // Futuristic HUD (30-design batch, 2026-12-09): sci-fi data
    // panels — deep-space translucent cells framed by targeting
    // corner brackets, tick-ringed badges, a thin scanline of light
    // under the score, glowing cyan statistics. Big raised type.
    id: 'futuristic-hud',
    name: 'Futuristic HUD',
    shape: 'sharp',
    layout: 'hud',
    palette: { bg: '#06121F', panel: '#0B2136', text: '#E8FBFF', muted: '#8FB8CC', accent: '#38E1FF', four: '#3D8BFD', six: '#B76BFF', wicket: '#FF5C5C' },
  },
  {
    // Material Design (30-design batch, 2026-12-09): Google Material —
    // a primary surface in the batting side's colour carrying elevated
    // white cards, each with its own soft elevation shadow and clear
    // hierarchy: the score huge in the primary colour, labels tracked
    // in grey, the facts as their own card. Big raised type.
    id: 'material-design',
    name: 'Material Design',
    shape: 'soft',
    layout: 'material',
    palette: { bg: '#EDEDF2', panel: '#FFFFFF', text: '#17181C', muted: '#5C6270', accent: '#0A66C2', four: '#2563A8', six: '#7E3FD8', wicket: '#D7263D' },
  },
  {
    // Art Deco (30-design batch, 2026-12-09): gold geometric framing
    // on near-black green — double gold rules, sunburst fans at the
    // centre, diamond ornaments, symmetrical double-framed panels,
    // champagne type with wide tracking. Big raised type.
    id: 'art-deco',
    name: 'Art Deco',
    shape: 'sharp',
    layout: 'artdeco',
    palette: { bg: '#0C1210', panel: '#16211C', text: '#F5E9C8', muted: '#B8A888', accent: '#D4AF37', four: '#3D8BFD', six: '#B76BFF', wicket: '#FF6B5B' },
  },
  {
    // Vaporwave (30-design batch, 2026-12-09): a dusk-indigo body
    // under a sunset strip (pink, amber, cyan), panels framed in
    // neon pink and cyan, chrome-white type with a cyan glow. Big
    // raised type.
    id: 'vaporwave',
    name: 'Vaporwave',
    shape: 'soft',
    layout: 'vaporwave',
    palette: { bg: '#1B1035', panel: '#2B1055', text: '#FFFFFF', muted: '#C4B5FD', accent: '#FF71CE', four: '#3D8BFD', six: '#B76BFF', wicket: '#FF5C5C' },
  },
  {
    // Synthwave (30-design batch, 2026-12-09): outrun chrome — a
    // near-black violet body with a perspective grid floor, italic
    // chrome type with a magenta misregistration shadow, and a
    // slatted sun disc glowing in the score panel. Big raised type.
    id: 'synthwave',
    name: 'Synthwave',
    shape: 'soft',
    layout: 'synthwave',
    palette: { bg: '#0D0221', panel: '#1B0B38', text: '#FFFFFF', muted: '#B8A9E8', accent: '#FF2975', four: '#3D8BFD', six: '#B76BFF', wicket: '#FF5C5C' },
  },
  {
    // Neobrutalism (30-design batch, 2026-12-09): cream paper, thick
    // black borders, hard offset shadows with no blur, and clashing
    // candy blocks — yellow score, cyan fact, pink bowler — with
    // chunky black type. Big raised type.
    id: 'neobrutalism',
    name: 'Neobrutalism',
    shape: 'sharp',
    layout: 'neobrutal',
    palette: { bg: '#FFF6E9', panel: '#FFFFFF', text: '#111111', muted: '#4A4A44', accent: '#FF6B35', four: '#2563A8', six: '#7E3FD8', wicket: '#D7263D' },
  },
  {
    // Glass Neon (30-design batch, 2026-12-09): transparent glass —
    // the panels barely tint what's behind them, each outlined in a
    // different neon (cyan score, magenta fact, green batters, violet
    // bowler) with glowing white type. Big raised type.
    id: 'glass-neon',
    name: 'Glass Neon',
    shape: 'soft',
    layout: 'glassneon',
    palette: { bg: '#0A0A14', panel: '#14142B', text: '#FFFFFF', muted: '#C9C9E8', accent: '#00F5FF', four: '#3D8BFD', six: '#B76BFF', wicket: '#FF5C5C' },
  },
  {
    // Editorial (30-design batch, 2026-12-09): newspaper style —
    // newsprint white, serif headlines, black hairline rules and
    // double-ruled panels, one spot red. The score set like a front
    // page headline. Big raised type.
    id: 'editorial',
    name: 'Editorial',
    shape: 'sharp',
    layout: 'editorial',
    palette: { bg: '#FAF7F0', panel: '#FFFFFF', text: '#141310', muted: '#5A574E', accent: '#B03A2E', four: '#2563A8', six: '#7E3FD8', wicket: '#D7263D' },
  },
  {
    // Retro Sports Broadcast (30-design batch, 2026-12-09): 80s/90s
    // TV — bold primary blocks (royal blue score, red fact, yellow
    // bowler) with thick white keylines on a navy body under a
    // three-stripe rainbow band, chrome italic type. Big raised
    // type.
    id: 'retro-broadcast',
    name: 'Retro Sports Broadcast',
    shape: 'sharp',
    layout: 'retrobroadcast',
    palette: { bg: '#101E3C', panel: '#1D3461', text: '#FFFFFF', muted: '#B9C8E8', accent: '#FFD23F', four: '#3D8BFD', six: '#B76BFF', wicket: '#FF3B30' },
  },
  {
    // Modern Sports Broadcast (30-design batch, 2026-12-09): sleek
    // charcoal glass panels with coloured underlines and skewed
    // accent tabs, a team-colour gradient hairline, dynamic
    // contemporary type. Big raised type.
    id: 'modern-broadcast',
    name: 'Modern Sports Broadcast',
    shape: 'sharp',
    layout: 'modernbroadcast',
    palette: { bg: '#0E1116', panel: '#1A2027', text: '#FFFFFF', muted: '#A7B0BC', accent: '#FF4D2E', four: '#2563A8', six: '#7E3FD8', wicket: '#FF3B30' },
  },
  {
    // LED Stadium Display (30-design batch, 2026-12-09): a stadium
    // LED board — near-black panels textured with a dot matrix,
    // type glowing in LED green, amber and cyan. Big raised type.
    id: 'led-stadium',
    name: 'LED Stadium Display',
    shape: 'sharp',
    layout: 'led',
    palette: { bg: '#05070A', panel: '#0B0F14', text: '#FFFFFF', muted: '#9FB4C0', accent: '#39FF6A', four: '#3D8BFD', six: '#B76BFF', wicket: '#FF3B30' },
  },
  {
    // Arrow (FAISAL's reference photo, 2026-12-09, built EXACTLY like
    // it): one angular bar with pointed hexagonal end-caps in the
    // two teams' colours (logo + short code), glossy bevels and gold
    // pinstripes, a raised "This Over" tab on the top edge with the
    // over's balls beneath it, and a gold Target tab hanging below
    // the centre (the rotating fact when there is no chase). Big
    // raised type.
    id: 'arrow',
    name: 'Arrow',
    shape: 'sharp',
    layout: 'arrow',
    palette: { bg: '#0A1420', panel: '#101E30', text: '#FFFFFF', muted: '#A9BCD4', accent: '#E3B341', four: '#2563A8', six: '#7E3FD8', wicket: '#D7263D' },
  },
];

/** Colour themes that can go on any design (the design keeps its shape). */
export const PALETTES: { id: string; name: string; palette: Palette }[] = [
  { id: 'navy', name: 'Navy Gold', palette: { bg: '#0A1430', panel: '#15244B', text: '#FFFFFF', muted: '#A7B4D4', accent: '#F4C430', four: '#1A6FD1', six: '#7E3FD8', wicket: '#D7263D' } },
  { id: 'midnight', name: 'Midnight', palette: { bg: '#0B0B0F', panel: '#1A1A22', text: '#FFFFFF', muted: '#9C9CAD', accent: '#FFFFFF', four: '#3D8BFD', six: '#B76BFF', wicket: '#FF5C5C' } },
  { id: 'forest', name: 'Forest', palette: { bg: '#0E2A1F', panel: '#174332', text: '#F1F8F4', muted: '#9CC3AE', accent: '#7ED957', four: '#3FA9F5', six: '#F2C94C', wicket: '#FF6B5B' } },
  { id: 'royal', name: 'Royal', palette: { bg: '#1D0B3A', panel: '#3A1670', text: '#FFFFFF', muted: '#C9B8EA', accent: '#FFB800', four: '#38B6FF', six: '#FF5DA2', wicket: '#FF5757' } },
  { id: 'crimson', name: 'Crimson', palette: { bg: '#3A0712', panel: '#5C0E1F', text: '#FFFFFF', muted: '#E3A9B5', accent: '#FFC93C', four: '#4FC3F7', six: '#FFD54F', wicket: '#FF8A80' } },
  { id: 'ocean', name: 'Ocean', palette: { bg: '#062A3D', panel: '#0B4462', text: '#FFFFFF', muted: '#9CC9DE', accent: '#4DE8C2', four: '#4CC9F0', six: '#F72585', wicket: '#EF476F' } },
  { id: 'sunset', name: 'Sunset', palette: { bg: '#2B1330', panel: '#43204A', text: '#FFF5F2', muted: '#D7AFC4', accent: '#FF8A4C', four: '#4FC3F7', six: '#FFD54F', wicket: '#FF5370' } },
  { id: 'desert', name: 'Desert', palette: { bg: '#3B2A1A', panel: '#56402A', text: '#FFF8EE', muted: '#D9C2A3', accent: '#F2A65A', four: '#6FC3DF', six: '#F7D35C', wicket: '#E8604C' } },
  { id: 'white', name: 'Clean White', palette: { bg: '#FFFFFF', panel: '#EEF1F5', text: '#14181F', muted: '#5D6675', accent: '#D10F25', four: '#0A66C2', six: '#7B3FE4', wicket: '#D93025' } },
  { id: 'neon', name: 'Neon', palette: { bg: '#05060A', panel: '#12142A', text: '#E9FBFF', muted: '#86A3B8', accent: '#00F0FF', four: '#00B8FF', six: '#FF3DCB', wicket: '#FF4D4D' } },
  { id: 'steel', name: 'Steel', palette: { bg: '#2B2F36', panel: '#3B414B', text: '#FFFFFF', muted: '#B5BCC8', accent: '#FF7A00', four: '#2F80ED', six: '#9B51E0', wicket: '#EB5757' } },
  { id: 'rose', name: 'Rose', palette: { bg: '#3A0A2A', panel: '#5A1442', text: '#FFFFFF', muted: '#E3A9CC', accent: '#FF9ECD', four: '#7FB8FF', six: '#FFD166', wicket: '#FF5C5C' } },
];

/**
 * A design id may carry a colour theme: "split|ocean" is the Split design in Ocean colours.
 * Older ids (no theme) keep their own colours.
 */
export function designById(id: string | undefined): Design {
  const [base, theme] = (id ?? '').split('|');
  const d = DESIGNS.find((x) => x.id === base) ?? (DESIGNS[0] as Design);
  const pal = theme ? PALETTES.find((x) => x.id === theme) : undefined;
  return pal ? { ...d, palette: pal.palette } : d;
}

/** The two halves of a design id. */
export function designParts(id: string | undefined): { style: string; theme: string | null } {
  const [style, theme] = (id ?? '').split('|');
  // A match saved on a design FAISAL removed (2026-12-20: Corner, Stack,
  // Score Bug, Minimal, Clay, Angle Steps, Card Stack, Retrofuturism,
  // Swiss, Cyberpunk) falls back to Broadcast — never a broken picker.
  const known = style != null && DESIGNS.some((d) => d.id === style);
  return { style: known ? style : (DESIGNS[0]?.id ?? 'broadcast'), theme: theme || null };
}

export const joinDesign = (style: string, theme: string | null): string => (theme ? `${style}|${theme}` : style);

/** Team colours people can pick from; free hex is allowed too. */
export const TEAM_COLOURS = [
  '#D62828', '#F77F00', '#FCBF49', '#2A9D8F', '#118AB2', '#073B4C',
  '#6A4C93', '#D93036', '#38B000', '#0077B6', '#FF006E', '#3A0CA3',
  '#C9A227',
];

/** Picks black or white text for a background so a chosen team colour is always readable. */
export function readableOn(hex: string): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m?.[1]) return '#FFFFFF';
  const n = parseInt(m[1], 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  // Whichever of near-black and white contrasts more (WCAG). A fixed brightness cut sent white
  // text onto mid colours like orange (2.6:1) where black reads at 7:1.
  const onWhite = 1.05 / (luminance + 0.05);
  const onBlack = (luminance + 0.05) / (0.0056 + 0.05); // #111111
  return onBlack >= onWhite ? '#111111' : '#FFFFFF';
}

function hexToHslParts(hex: string): [number, number, number] | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m?.[1]) return null;
  const n = parseInt(m[1], 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => v / 255) as [number, number, number];
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s, l];
}

function hslPartsToHex(h: number, s: number, l: number): string {
  const k = (n: number) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  const to = (x: number) => Math.round(x * 255).toString(16).padStart(2, '0');
  return `#${to(f(0))}${to(f(8))}${to(f(4))}`.toUpperCase();
}

/**
 * A shade of a colour, shifted in lightness by `dl` (HSL points, −1…1): negative deepens,
 * positive lifts. The broadcast cards derive every band and row from the one team colour
 * this way, so whatever colour a team picked drives its panels. Lightness is clamped to
 * 0.08…0.92 so a shade never lands on pure black or white and text stays readable.
 * A colour that is not a 6-digit hex comes back unchanged.
 */
export function shadeHex(hex: string, dl: number): string {
  const hsl = hexToHslParts(hex);
  if (!hsl) return hex;
  const [h, s, l] = hsl;
  return hslPartsToHex(h, s, Math.min(0.92, Math.max(0.08, l + dl)));
}

/**
 * A team colour made broadcast-bold for the PSL bar (FAISAL, 2026-12-08: with a
 * pale stored colour the bar rendered almost white next to the real PSL bar's
 * saturated lime): the hue is untouched, saturation is raised to at least 0.52
 * (a true grey stays grey — there is no hue to saturate), and lightness is
 * pulled into the 0.40…0.56 band where a glossy bar reads rich and the ink
 * (readableOn) still lands clearly. This is a RENDER-time transform only —
 * the team's stored colour is never rewritten — and the native ScorePainter
 * and the web canvas carry the identical math, so all three bars agree.
 */
export function broadcastColour(hex: string): string {
  const hsl = hexToHslParts(hex);
  if (!hsl) return hex;
  const [h, s, l] = hsl;
  const sat = s < 0.08 ? s : Math.min(1, Math.max(s, 0.52));
  const lig = Math.min(0.56, Math.max(0.4, l));
  return hslPartsToHex(h, sat, lig);
}
