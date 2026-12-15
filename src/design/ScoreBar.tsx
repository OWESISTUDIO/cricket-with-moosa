import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import Svg, { Path, Polygon, Defs, LinearGradient as SvgLinearGradient, Stop } from 'react-native-svg';
import { Animated, Easing, StyleSheet, View, type StyleProp, type TextProps, type ViewStyle } from 'react-native';
import { Text as BaseText } from '@/ui/Text';
import type { MatchState } from '@/engine/types';
import { logoImageSource } from '@/team/defaultLogos';
import { broadcastColour, readableOn, shadeHex } from './themes';
import { CONDENSED, TABULAR } from './type';
import { deliveries, scoreModel, type Chip, type RotFact, type ScoreModel, type StripItem } from './scoreModel';
import { DuckCrossing, TruckCrossing } from './LaneAnimations';


/**
 * The scoreboard's Text: a one-line text in a width-constrained slot
 * (flex / flexShrink / maxWidth / width) SHRINKS its font to fit
 * instead of truncating with an ellipsis (FAISAL, 2026-12-13: long
 * names must fit). `adjustsFontSizeToFit` is a no-op on web, so the
 * fit is computed here: the slot's laid-out width against an
 * estimated text width for the condensed TV face. Line height is
 * left untouched, so shrinking never moves the layout. Unconstrained
 * texts (they size to content) render exactly as before.
 */
function textOf(children: ReactNode): string | null {
  if (typeof children === 'string' || typeof children === 'number') return String(children);
  if (Array.isArray(children)) {
    const parts = children.map(textOf);
    return parts.every((x) => x != null) ? parts.join('') : null;
  }
  if (children && typeof children === 'object' && 'props' in children) {
    return textOf((children as { props: { children?: ReactNode } }).props.children);
  }
  return null;
}

function estimateWidth(text: string, fontSize: number, letterSpacing: number, condensed: boolean): number {
  let em = 0;
  for (const ch of text) {
    if (ch === ' ') em += 0.3;
    else if (ch >= '0' && ch <= '9') em += 0.52;
    else if (ch >= 'A' && ch <= 'Z') em += condensed ? 0.52 : 0.62;
    else if (ch >= 'a' && ch <= 'z') em += condensed ? 0.46 : 0.56;
    else em += 0.34;
  }
  return em * fontSize + letterSpacing * text.length;
}

function Text(props: TextProps) {
  // The bar is fixed broadcast geometry: a large system font scale
  // (common on low-end phones) must not inflate its text out of the
  // boxes — same on every device, like the stream picture.
  const { style, numberOfLines, children, onLayout, allowFontScaling = false, ...rest } = props;
  const flat = StyleSheet.flatten(style);
  const fontSize = typeof flat?.fontSize === 'number' ? flat.fontSize : 0;
  const constrained = flat != null && (flat.flex != null || flat.flexShrink != null || flat.maxWidth != null || flat.width != null);
  const text = numberOfLines === 1 && fontSize > 0 && constrained ? textOf(children) : null;
  const [boxW, setBoxW] = useState(0);
  if (text == null) return <BaseText {...props} allowFontScaling={allowFontScaling} />;
  const est = estimateWidth(text, fontSize, typeof flat?.letterSpacing === 'number' ? flat.letterSpacing : 0, flat?.fontFamily === CONDENSED);
  const scale = boxW > 0 && est > boxW ? Math.max(0.45, boxW / est) : 1;
  return (
    <BaseText
      {...rest}
      allowFontScaling={allowFontScaling}
      numberOfLines={numberOfLines}
      style={scale < 1 ? [style, { fontSize: Math.round(fontSize * scale * 10) / 10 }] : style}
      onLayout={(e) => {
        const w = e.nativeEvent.layout.width;
        if (Math.abs(w - boxW) > 1) setBoxW(w);
        onLayout?.(e);
      }}
    >
      {children}
    </BaseText>
  );
}

/**
 * The broadcast scoreboard, in the match's design and team colours: a slanted team block, the
 * score, both batters, the bowler and this over, with a thin information strip underneath (rates,
 * target, partnership). Wide screens get one bar; phones get two rows so nothing is cut off.
 */
export function ScoreBar({
  state,
  designId,
  teamColours,
  still,
  stillFlip,
  venue,
  onBoardBox,
}: {
  state: MatchState;
  designId: string;
  teamColours: [string, string];
  /** No big-moment sweep (the stream picture is still; the stream plays its own sweep). */
  still?: boolean;
  /** Still picture, but the FOUR/SIX/WICKET word stands IN the score's own
   * place (same layout slot the score text occupies — FAISAL, 2026-12-14:
   * measuring a separate zone for the word lands it wrong; show it exactly
   * where/how the score is shown, then the score returns). The capture
   * holds this still for the flip window, then re-captures the score. */
  stillFlip?: boolean;
  /** Where the match is played, for the designs that carry it (Grand Broadcast). */
  venue?: string | null;
  /** The measured board box in this bar's layout units: x/w/h of the body
   * (not the strip under it) and the total height with the strip. The
   * stream lane rides this box over the captured picture, so the truck
   * drives on the board that is actually in the picture — content-width
   * and tall designs included (2026-12-15 recheck). */
  onBoardBox?: (box: { x: number; w: number; bodyH: number; totalH: number }) => void;
}) {
  const m = scoreModel(state, designId, teamColours, venue);
  const [width, setWidth] = useState(0);
  const [bodyBox, setBodyBox] = useState<{ x: number; w: number; h: number } | null>(null);
  const [totalH, setTotalH] = useState(0);
  const boardBoxRef = useRef('');
  useEffect(() => {
    if (!onBoardBox || !bodyBox || totalH <= 0) return;
    const box = { x: bodyBox.x, w: bodyBox.w, bodyH: bodyBox.h, totalH };
    const key = `${m.layout}|${box.x}|${box.w}|${box.bodyH}|${box.totalH}`;
    if (key === boardBoxRef.current) return;
    boardBoxRef.current = key;
    onBoardBox(box);
  }, [onBoardBox, bodyBox, totalH, m.layout]);
  const narrow = width > 0 && width < 620;
  const events = useBarEvents(state, m, !still);
  const flipShown = stillFlip && m.event ? { ...m.event, n: 0 } : events.flip;

  const body =
    m.layout === 'pills' ? (
      <Pills m={m} narrow={narrow} />
    ) : m.layout === 'ticker' ? (
      <Ticker m={m} narrow={narrow} />
    ) : m.layout === 'corner' ? (
      <Corner m={m} />
    ) : m.layout === 'angled' ? (
      <Angled m={m} narrow={narrow} />
    ) : m.layout === 'glass' ? (
      <Glass m={m} narrow={narrow} />
    ) : m.layout === 'split' ? (
      <Split m={m} narrow={narrow} />
    ) : m.layout === 'stack' ? (
      <Stack m={m} />
    ) : m.layout === 'minimal' ? (
      <Minimal m={m} />
    ) : m.layout === 'tab' ? (
      <Tab m={m} narrow={narrow} />
    ) : m.layout === 'ribbon' ? (
      <Ribbon m={m} narrow={narrow} />
    ) : m.layout === 'neonline' ? (
      <NeonLine m={m} narrow={narrow} />
    ) : m.layout === 'blocks' ? (
      <Blocks m={m} />
    ) : m.layout === 'badge' ? (
      <Badge m={m} narrow={narrow} />
    ) : m.layout === 'bug' ? (
      <Bug m={m} />
    ) : m.layout === 'lowerthird' ? (
      <LowerThird m={m} narrow={narrow} />
    ) : m.layout === 'gradient' ? (
      <Gradient m={m} narrow={narrow} />
    ) : m.layout === 'tvbug' ? (
      // The bug is a wide TV bar; on a narrow phone it falls back to the two-row bar.
      narrow ? (
        <Narrow m={m} />
      ) : (
        <TvBug m={m} />
      )
    ) : m.layout === 'probug' ? (
      <ProBug m={m} narrow={narrow} />
    ) : m.layout === 'glassleague' ? (
      <GlassLeague m={m} narrow={narrow} />
    ) : m.layout === 'grand' ? (
      <Grand m={m} narrow={narrow} />
    ) : m.layout === 'psl' ? (
      <PslBar m={m} narrow={narrow} />
    ) : m.layout === 'depth3d' ? (
      <Depth3d m={m} narrow={narrow} />
    ) : m.layout === 'glassstack' ? (
      <GlassStack m={m} narrow={narrow} />
    ) : m.layout === 'metalshield' ? (
      <MetalShield m={m} narrow={narrow} />
    ) : m.layout === 'clay' ? (
      <Clay m={m} narrow={narrow} />
    ) : m.layout === 'anglesteps' ? (
      <AngleSteps m={m} narrow={narrow} />
    ) : m.layout === 'waves' ? (
      <Waves m={m} narrow={narrow} />
    ) : m.layout === 'versus' ? (
      <Versus m={m} narrow={narrow} />
    ) : m.layout === 'cardstack' ? (
      <CardStack m={m} narrow={narrow} />
    ) : m.layout === 'equation' ? (
      <Equation m={m} narrow={narrow} />
    ) : m.layout === 'proud' ? (
      <Proud m={m} narrow={narrow} />
    ) : m.layout === 'neumorph' ? (
      <Neumorph m={m} narrow={narrow} />
    ) : m.layout === 'glassmorph' ? (
      <GlassMorph m={m} narrow={narrow} />
    ) : m.layout === 'skeuo' ? (
      <Skeuo m={m} narrow={narrow} />
    ) : m.layout === 'brutal' ? (
      <Brutal m={m} narrow={narrow} />
    ) : m.layout === 'slim' ? (
      <Slim m={m} narrow={narrow} />
    ) : m.layout === 'maximal' ? (
      <Maximal m={m} narrow={narrow} />
    ) : m.layout === 'bento' ? (
      <Bento m={m} narrow={narrow} />
    ) : m.layout === 'y2k' ? (
      <Y2k m={m} narrow={narrow} />
    ) : m.layout === 'retrofuture' ? (
      <RetroFuture m={m} narrow={narrow} />
    ) : m.layout === 'swiss' ? (
      <Swiss m={m} narrow={narrow} />
    ) : m.layout === 'memphis' ? (
      <Memphis m={m} narrow={narrow} />
    ) : m.layout === 'cyberpunk' ? (
      <Cyberpunk m={m} narrow={narrow} />
    ) : m.layout === 'flat3d' ? (
      <Flat3d m={m} narrow={narrow} />
    ) : m.layout === 'isometric' ? (
      <Isometric m={m} narrow={narrow} />
    ) : m.layout === 'liquid' ? (
      <Liquid m={m} narrow={narrow} />
    ) : m.layout === 'organic' ? (
      <Organic m={m} narrow={narrow} />
    ) : m.layout === 'holographic' ? (
      <Holographic m={m} narrow={narrow} />
    ) : m.layout === 'metallic3d' ? (
      <Metallic3d m={m} narrow={narrow} />
    ) : m.layout === 'hud' ? (
      <Hud m={m} narrow={narrow} />
    ) : m.layout === 'material' ? (
      <Material m={m} narrow={narrow} />
    ) : m.layout === 'artdeco' ? (
      <ArtDeco m={m} narrow={narrow} />
    ) : m.layout === 'vaporwave' ? (
      <Vaporwave m={m} narrow={narrow} />
    ) : m.layout === 'synthwave' ? (
      <Synthwave m={m} narrow={narrow} />
    ) : m.layout === 'neobrutal' ? (
      <Neobrutal m={m} narrow={narrow} />
    ) : m.layout === 'glassneon' ? (
      <GlassNeon m={m} narrow={narrow} />
    ) : m.layout === 'editorial' ? (
      <Editorial m={m} narrow={narrow} />
    ) : m.layout === 'retrobroadcast' ? (
      <RetroBroadcast m={m} narrow={narrow} />
    ) : m.layout === 'modernbroadcast' ? (
      <ModernBroadcast m={m} narrow={narrow} />
    ) : m.layout === 'led' ? (
      <LedStadium m={m} narrow={narrow} />
    ) : m.layout === 'arrow' ? (
      <Arrow m={m} narrow={narrow} width={width} />
    ) : narrow ? (
      <Narrow m={m} />
    ) : (
      <Wide m={m} />
    );
  return (
    <View
      style={{ width: '100%', maxWidth: 1100, alignSelf: 'center' }}
      onLayout={(e) => {
        setWidth(e.nativeEvent.layout.width);
        setTotalH(e.nativeEvent.layout.height);
      }}
    >
      <MotionCtx.Provider value={!still}>
        {/* A thriller chase frames the whole bar in red, whichever design is
            showing — the distinct visual state of item 43. A free hit frames
            it in gold instead (the organizer model's freeHit is the trigger).
            The frame is an ABSOLUTE overlay, never border+padding on the
            container: the old in-flow frame grew the bar by 9px and shrank
            its inner width the moment a no-ball landed, shifting the whole
            layout — and its return after a flip read as the yellow box
            sticking (FAISAL, 2026-12-13). Now it has zero layout effect and
            exists exactly while the model flag does, in every renderer. */}
        <View style={{ position: 'relative' }}>
          {/* FAISAL, 2026-12-13: the FOUR/SIX/WICKET word animates INSIDE
              the scoreboard's own score zone (the in-bar flip) and then
              goes — never a pill overlapping the bar. The bar's size and
              geometry stay exactly the resting bar's; only the score zone
              flips to the word and back. */}
          <FlipCtx.Provider value={flipShown}>
            <View
              style={{
                position: 'relative',
                // Content-width boards shrink-wrap so the measured box IS
                // the board (the lane parks on it, not beside it); the bug
                // stays centred. Full-width designs stretch as before.
                alignSelf:
                  m.layout === 'bug'
                    ? 'center'
                    : ['corner', 'stack', 'minimal', 'probug', 'blocks'].includes(m.layout)
                      ? 'flex-start'
                      : 'stretch',
                maxWidth: '100%',
              }}
              onLayout={(e) => {
                const { x, width: w, height: h } = e.nativeEvent.layout;
                setBodyBox((prev) => (prev && Math.abs(prev.x - x) < 1 && Math.abs(prev.w - w) < 1 && Math.abs(prev.h - h) < 1 ? prev : { x, w, h }));
              }}
            >
              {body}
              {events.truck ? <TruckCrossing width={width} layout={m.layout} runs={events.truck.runs} name={events.truck.name} run={events.truck.n} onDone={events.clearTruck} box={bodyBox ? { ...bodyBox, x: 0 } : null} /> : null}
              {events.duck ? <DuckCrossing width={width} layout={m.layout} name={events.duck.name} run={events.duck.n} onDone={events.clearDuck} box={bodyBox ? { ...bodyBox, x: 0 } : null} /> : null}
            </View>
          </FlipCtx.Provider>
          {NO_STRIP.has(m.layout) ? null : <Strip m={m} />}
          {m.thriller || m.freeHit ? (
            <View
              pointerEvents="none"
              style={{
                position: 'absolute',
                top: -4,
                left: -4,
                right: -4,
                bottom: -4,
                borderWidth: 2.5,
                borderColor: m.thriller ? '#E11D2E' : '#FFC93C',
                borderRadius: 14,
              }}
            />
          ) : null}
        </View>
      </MotionCtx.Provider>
    </View>
  );
}

/** The active in-bar event flip, read by the layouts that swap their own score zone. */
const FlipCtx = createContext<{ label: string; colour: string; kind: 'four' | 'six' | 'wicket'; n?: number } | null>(null);
const useFlip = () => useContext(FlipCtx);

/** Every layout flips its own score zone (all-designs audit,
 * 2026-12-14) — no layout gets a panel over the whole bar, which
 * hid the logo. Exported for the audit test. */
export const ZONE_FLIP = new Set(['pills', 'ticker', 'angled', 'corner', 'glass', 'split', 'stack', 'minimal', 'tab', 'ribbon', 'neonline', 'blocks', 'badge', 'bug', 'lowerthird', 'gradient', 'bar', 'tvbug', 'probug', 'glassleague', 'grand', 'psl', 'depth3d', 'glassstack', 'metalshield', 'clay', 'anglesteps', 'waves', 'versus', 'cardstack', 'equation', 'proud', 'neumorph', 'glassmorph', 'skeuo', 'brutal', 'slim', 'maximal', 'bento', 'y2k', 'retrofuture', 'swiss', 'memphis', 'cyberpunk', 'flat3d', 'isometric', 'liquid', 'organic', 'holographic', 'metallic3d', 'hud', 'material', 'artdeco', 'vaporwave', 'synthwave', 'neobrutal', 'glassneon', 'editorial', 'retrobroadcast', 'modernbroadcast', 'led', 'arrow']);


/**
 * The bar's live moments, all timed off the deliveries count (a new ball starts them,
 * undo never does): a four / six / wicket flips the score zone for a couple of seconds;
 * a batsman crossing a multiple of 50 sends the truck across the lane above the bar;
 * a dismissal for 0 sends the duck waddling after it. The old full-screen sweep is
 * gone — on the stream these same moments ride the native lane and flip instead, and
 * the full-screen cards now belong to the replays.
 */
function useBarEvents(state: MatchState, m: ScoreModel, live: boolean) {
  const count = deliveries(state);
  const seen = useRef(count);
  const [flip, setFlip] = useState<{ label: string; colour: string; kind: 'four' | 'six' | 'wicket'; n: number } | null>(null);
  const [truck, setTruck] = useState<{ runs: number; name: string; n: number } | null>(null);
  const [duck, setDuck] = useState<{ name: string; n: number } | null>(null);
  // A new delivery is an external event arriving in the store; starting its moments
  // is intentional sync from it, once per ball — the same pattern the camera screen
  // uses for remote-control deliveries.
  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    if (count === seen.current) return;
    const forward = count > seen.current;
    seen.current = count;
    if (!forward || !live) {
      // Undo (or going still) ends every moment at once: a flip left
      // standing after its ball was taken back shifts the score zone
      // for a ball that no longer exists.
      setFlip(null);
      setTruck(null);
      setDuck(null);
      return;
    }
    // A new delivery that makes no moment of its own ENDS the previous
    // one: before, the old flip's timer was cancelled by this effect
    // re-running but the flip itself stayed up indefinitely when the
    // next ball came inside its window (the score zone stuck on
    // FOUR/SIX/WICKET, layout shifted, until some later ball).
    if (m.milestone) setTruck({ ...m.milestone, n: Date.now() });
    else setTruck(null);
    if (m.duck) setDuck({ name: m.duck.name, n: Date.now() });
    else setDuck(null);
    if (!m.event) setFlip(null);
    if (m.event) {
      const mine = Date.now();
      setFlip({ ...m.event, n: mine });
      const t = setTimeout(() => setFlip((f) => (f && f.n === mine ? null : f)), 2300);
      return () => clearTimeout(t);
    }
    return undefined;
    // Only a new delivery may start a moment; the model is read from the render that
    // brought it, like the old Sweep did.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [count, live]);
  /* eslint-enable react-hooks/set-state-in-effect */
  return {
    flip: live ? flip : null,
    truck: live ? truck : null,
    duck: live ? duck : null,
    clearTruck: () => setTruck(null),
    clearDuck: () => setDuck(null),
  };
}

/** How long a flip lives — the same window the score zone stays flipped. */
const FLIP_MS = 2300;

const flipBackOut = (u: number) => 1 + 2.70158 * Math.pow(u - 1, 3) + 1.70158 * Math.pow(u - 1, 2);

/**
 * The flip's thrill, as one pose over its window — the same shape the native
 * ScorePainter follows, so the app bar and the stream picture move alike:
 * the word SLAMS in oversized, squashes on impact and rebounds to size while a
 * shine sweeps the zone and a flash fires; it breathes through the hold; then it
 * sweeps out to the right, fading as the second shine leads it away. Never a
 * plain cut, in or out. `dx`/`shine` are fractions of the zone's width.
 */
export function flipPoseAt(t: number): { scale: number; dx: number; opacity: number; shine: number; shineAlpha: number; flash: number } {
  let scale: number;
  if (t < 0.15) {
    scale = 1.78 - 0.78 * flipBackOut(t / 0.15);
  } else if (t < 0.78) {
    const u = (t - 0.15) / 0.63;
    scale = 1 + 0.028 * Math.sin(u * Math.PI * 3) * (1 - u * 0.35);
  } else {
    const u = (t - 0.78) / 0.22;
    scale = 1 - 0.06 * u * u * u;
  }
  const dx = t < 0.78 ? 0 : 0.6 * Math.pow((t - 0.78) / 0.22, 3);
  const opacity = t < 0.84 ? 1 : 1 - (t - 0.84) / 0.16;
  let shine = 1.3;
  let shineAlpha = 0;
  if (t >= 0.03 && t < 0.27) {
    const u = (t - 0.03) / 0.24;
    shine = -0.2 + 1.4 * (1 - Math.pow(1 - u, 3));
    shineAlpha = 0.3;
  } else if (t >= 0.74 && t < 0.97) {
    const u = (t - 0.74) / 0.23;
    shine = -0.2 + 1.45 * u * u * u;
    shineAlpha = 0.3;
  }
  const flash = t < 0.1 ? 0.32 * (t / 0.1) : Math.max(0, 0.32 * (1 - (t - 0.1) / 0.14));
  return { scale, dx, opacity, shine, shineAlpha, flash };
}

const FLIP_TS = Array.from({ length: 26 }, (_, i) => i / 25);
const FLIP_POSES = FLIP_TS.map(flipPoseAt);
const flipRange = (pick: (p: (typeof FLIP_POSES)[number]) => number) => FLIP_POSES.map(pick);

/** The flip's energy layers — the impact flash and the shine band — clipped to
 * whatever zone they fill. Driven by the same progress value as the word. */
function FlipEnergy({ anim, width }: { anim: Animated.Value; width: number }) {
  const band = Math.max(width, 1);
  return (
    <View pointerEvents="none" style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, overflow: 'hidden' }}>
      <Animated.View
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          backgroundColor: '#FFFFFF',
          opacity: anim.interpolate({ inputRange: FLIP_TS, outputRange: flipRange((p) => p.flash) }),
        }}
      />
      <Animated.View
        style={{
          position: 'absolute',
          top: '-30%',
          bottom: '-30%',
          left: 0,
          width: '38%',
          backgroundColor: '#FFFFFF',
          opacity: anim.interpolate({ inputRange: FLIP_TS, outputRange: flipRange((p) => p.shineAlpha) }),
          transform: [
            { translateX: anim.interpolate({ inputRange: FLIP_TS, outputRange: flipRange((p) => (p.shine - 0.19) * band) }) },
            { rotate: '14deg' },
          ],
        }}
      />
    </View>
  );
}

/** Runs one flip's progress from 0 to 1 over the window, restarting per event. */
function useFlipAnim(anim: Animated.Value, key: unknown) {
  useEffect(() => {
    if (key == null) return;
    anim.setValue(0);
    const a = Animated.timing(anim, { toValue: 1, duration: FLIP_MS, easing: Easing.linear, useNativeDriver: true });
    a.start();
    return () => a.stop();
  }, [anim, key]);
}

/**
 * The motion wrapper for a flipped zone's word: slam, shine, pulse, sweep — the
 * full flipPose over the word's own box (stretch it with [style] where the zone is
 * wider than the word). Rendered only while a flip is live.
 */
function FlipMotion({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const flip = useContext(FlipCtx);
  const motion = useContext(MotionCtx);
  const [w, setW] = useState(0);
  const [anim] = useState(() => new Animated.Value(0));
  useFlipAnim(anim, flip?.n);
  const band = Math.max(w, 1);
  // A still picture (the stream capture) holds the word at rest in the
  // score's own slot — no slam scale for a snapshot to catch mid-flight
  // spilling over the names (FAISAL, 2026-12-14).
  if (!motion) {
    return (
      <View style={[{ position: 'relative', overflow: 'hidden', justifyContent: 'center' }, style]}>
        {children}
      </View>
    );
  }
  return (
    <View style={[{ position: 'relative', overflow: 'hidden', justifyContent: 'center' }, style]} onLayout={(e) => setW(e.nativeEvent.layout.width)}>
      <FlipEnergy anim={anim} width={band} />
      <Animated.View
        style={{
          opacity: anim.interpolate({ inputRange: FLIP_TS, outputRange: flipRange((p) => p.opacity) }),
          transform: [
            { scale: anim.interpolate({ inputRange: FLIP_TS, outputRange: flipRange((p) => p.scale) }) },
            { translateX: anim.interpolate({ inputRange: FLIP_TS, outputRange: flipRange((p) => p.dx * band) }) },
          ],
        }}
      >
        {children}
      </Animated.View>
    </View>
  );
}

/** The flipped score zone for the layouts that swap their own: the word, huge and
 * italic, in the event's colour, where the score stood a moment ago — arriving
 * with the full slam-and-shine, never a plain swap. */
function FlipWord({ size, align = 'center' }: { size: number; align?: 'center' | 'flex-start' }) {
  const flip = useContext(FlipCtx);
  if (!flip) return null;
  return (
    <View style={{ alignItems: align, justifyContent: 'center' }}>
      <FlipMotion>
        <Text style={{ color: flip.colour, fontWeight: '900', fontStyle: 'italic', fontSize: size, lineHeight: size, includeFontPadding: false, textAlignVertical: 'center', letterSpacing: 3, fontFamily: CONDENSED }} numberOfLines={1}>
          {flip.label}
        </Text>
      </FlipMotion>
    </View>
  );
}

/** The score itself, flip-aware, in a FIXED-width zone: at rest the
 * score, during a FOUR/SIX/WICKET the word shrunk to the same zone.
 * The zone never changes width or height, so the bar's size, layout
 * and logos are identical rest vs animation in every design
 * (FAISAL, 2026-12-14, all-designs audit — before, these layouts got a
 * panel over the WHOLE bar and the logo vanished). */
function FlipScore({ m, size, color, width, align = 'flex-start' }: { m: ScoreModel; size: number; color: string; width?: number; align?: 'center' | 'flex-start' }) {
  const flip = useFlip();
  const w = width ?? size * 3.3;
  const wordSize = flip ? size * Math.min(1, w / (flip.label.length * size * 0.5 + 12)) : size;
  return (
    <View style={{ width: w, height: size * 1.18, justifyContent: 'center', alignItems: align, overflow: 'hidden' }}>
      {flip ? (
        <FlipWord size={wordSize} align={align} />
      ) : (
        <Text style={[{ color, fontWeight: '900', fontStyle: 'italic', fontSize: size, lineHeight: size * 1.18, fontFamily: CONDENSED }, TABULAR]} numberOfLines={1}>
          {m.score}
        </Text>
      )}
    </View>
  );
}

/** Whether the bar may move: the fact rotator and the bowler-change animation run on the
 * live bar, but a `still` bar (a captured overlay image, a design thumbnail) must sit
 * frozen, or a capture could catch a fact — or a bowler — mid-fade. */
const MotionCtx = createContext(true);

/** How long each window of facts stays up before the next slides in. */
const FACT_MS = 4000;

/**
 * The window of facts a design shows right now: `count` at a time, advancing every few
 * seconds and wrapping around the end of the list. When a fact turns urgent (a wicket
 * has just fallen, a free hit is live) the window jumps straight to it. With no more
 * facts than slots — or on a still bar — everything simply shows, unmoving.
 */
function useFactWindow(facts: RotFact[], count: number): { items: RotFact[]; cycle: string } {
  const motion = useContext(MotionCtx);
  const [start, setStart] = useState(0);
  const urgentIdx = facts.findIndex((f) => f.urgent);
  const wasUrgent = useRef(false);
  useEffect(() => {
    const nowUrgent = urgentIdx >= 0;
    if (nowUrgent && !wasUrgent.current) setStart(urgentIdx);
    wasUrgent.current = nowUrgent;
  }, [urgentIdx]);
  useEffect(() => {
    if (!motion || facts.length <= count) return;
    const t = setInterval(() => setStart((s) => (s + count) % facts.length), FACT_MS);
    return () => clearInterval(t);
  }, [motion, facts.length, count]);
  const n = facts.length;
  const s = n ? ((start % n) + n) % n : 0;
  const items = n <= count ? facts : Array.from({ length: count }, (_, i) => facts[(s + i) % n]!);
  // The cycle key carries the texts themselves, so a value that changes mid-window
  // (a partnership growing ball by ball) swaps with the same fade as a rotation.
  return { items, cycle: items.map((f) => f.text).join('') };
}

/**
 * A crossfade with a small rise, for a changing window of facts: the old window fades
 * out, the new one fades in a few pixels lower-to-home. On a still bar the content is
 * swapped plainly, with no animation at all.
 */
function FactFade({ cycle, children, style }: { cycle: string; children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const motion = useContext(MotionCtx);
  const [shown, setShown] = useState(children);
  // State, not refs, so the render may call .interpolate() on them (the Sweep pattern).
  const [op] = useState(() => new Animated.Value(1));
  const [ty] = useState(() => new Animated.Value(0));
  useEffect(() => {
    if (!motion) return;
    const out = Animated.timing(op, { toValue: 0, duration: 150, easing: Easing.in(Easing.quad), useNativeDriver: true });
    out.start(({ finished }) => {
      if (!finished) return;
      setShown(children);
      ty.setValue(7);
      Animated.parallel([
        Animated.timing(op, { toValue: 1, duration: 240, easing: Easing.out(Easing.quad), useNativeDriver: true }),
        Animated.timing(ty, { toValue: 0, duration: 240, easing: Easing.out(Easing.quad), useNativeDriver: true }),
      ]).start();
    });
    return () => out.stop();
    // Only the cycle changing should swap the window; `children` is captured from the
    // render that brought the new cycle.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cycle, motion]);
  if (!motion) return <View style={style}>{children}</View>;
  return <Animated.View style={[style, { opacity: op, transform: [{ translateY: ty }] }]}>{shown}</Animated.View>;
}

/**
 * The bowler's segment, animated on a change of bowler: the new name slides in from the
 * right over a pulse of the design's accent that fades as it settles. The first bowler
 * a bar ever shows just appears — there is nothing to change from.
 */
function BowlerAnim({ m, children, style }: { m: ScoreModel; children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const motion = useContext(MotionCtx);
  const id = m.bowler?.id ?? null;
  const [anim] = useState(() => new Animated.Value(1));
  const prev = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (prev.current === undefined) {
      prev.current = id;
      return;
    }
    if (prev.current === id) return;
    prev.current = id;
    if (!motion) return;
    anim.setValue(0);
    Animated.timing(anim, { toValue: 1, duration: 600, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
  }, [id, anim, motion]);
  if (!motion) return <View style={style}>{children}</View>;
  return (
    <Animated.View style={[style, { opacity: anim, transform: [{ translateX: anim.interpolate({ inputRange: [0, 1], outputRange: [14, 0] }) }] }]}>
      <Animated.View
        pointerEvents="none"
        style={{
          position: 'absolute',
          top: -3,
          bottom: -3,
          left: -6,
          right: -6,
          borderRadius: 5,
          backgroundColor: m.palette.accent,
          opacity: anim.interpolate({ inputRange: [0, 1], outputRange: [0.38, 0] }),
        }}
      />
      {children}
    </Animated.View>
  );
}

const upper = (s: string) => s.toUpperCase();

/** Layouts that carry the rates themselves, or keep to one line. The TV bug draws its own
 * orange line under the centre block, so the generic strip would repeat it. */
const NO_STRIP = new Set(['ticker', 'corner', 'stack', 'minimal', 'bug', 'badge', 'blocks', 'tvbug', 'probug', 'glassleague', 'grand', 'psl', 'depth3d', 'glassstack', 'metalshield', 'clay', 'anglesteps', 'waves', 'versus', 'cardstack', 'equation', 'proud', 'neumorph', 'glassmorph', 'skeuo', 'brutal', 'slim', 'maximal', 'bento', 'y2k', 'retrofuture', 'swiss', 'memphis', 'cyberpunk', 'flat3d', 'isometric', 'liquid', 'organic', 'holographic', 'metallic3d', 'hud', 'material', 'artdeco', 'vaporwave', 'synthwave', 'neobrutal', 'glassneon', 'editorial', 'retrobroadcast', 'modernbroadcast', 'led', 'arrow']);

function Chips({ chips, size = 26 }: { chips: Chip[]; size?: number }) {
  // One row, always: balls shrink (and the gap tightens) as wides/no-balls
  // stretch the over, instead of wrapping to a second row hanging below the
  // bar (FAISAL, 2026-12-11). Six legal balls keep the design's size.
  const n = chips.length;
  const eff = n > 6 ? Math.max(13, (size * 6) / n) : size;
  const gap = n > 8 ? 2 : 4;
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'nowrap', gap, justifyContent: 'flex-end' }}>
      {chips.map((c, i) => {
        const latest = i === chips.length - 1;
        const s = latest ? eff + 2 : eff;
        return (
          <View
            key={i}
            style={{
              minWidth: s,
              height: s,
              paddingHorizontal: 4,
              borderRadius: s / 2,
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: c.bg,
              borderWidth: c.border ? 1.5 : 0,
              borderColor: c.border ?? 'transparent',
            }}
          >
            <Text style={{ color: c.fg, fontSize: s * 0.46, fontWeight: '900', fontFamily: CONDENSED }}>{c.label}</Text>
          </View>
        );
      })}
    </View>
  );
}

/**
 * A team's logo on the score bar: the gallery-picked local image in a white circle,
 * or — when there is no logo — the coloured circle with the team's short name that
 * was always there. The model only ever carries a local logo (see scoreModel), so
 * this never fetches a remote URL; a missing or bad logo just falls back silently.
 */
function TeamLogo({ logo, colour, short, size }: { logo: string | null; colour: string; short: string; size: number }) {
  // A stored logo file can be gone (a backup restored on another phone carries the
  // URI, not the file): a failed load falls back to the initials, never a blank disc.
  // A built-in logo marker resolves to the bundled asset instead of a URI.
  const [failedFor, setFailedFor] = useState<string | null>(null);
  const source = logo ? logoImageSource(logo) : undefined;
  if (logo && source && failedFor !== logo) {
    return <Image source={source} onError={() => setFailedFor(logo)} style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: '#FFFFFF' }} contentFit="contain" />;
  }
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: colour, alignItems: 'center', justifyContent: 'center' }}>
      <Text style={{ color: readableOn(colour), fontWeight: '900', fontSize: size * 0.36, fontFamily: CONDENSED }}>{upper(short)}</Text>
    </View>
  );
}

/** Team colour block with a slanted right edge, like a TV score bug. */
function TeamBlock({ m, size }: { m: ScoreModel; size: number }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, justifyContent: 'center', paddingLeft: size * 0.6, paddingRight: size * 1.1 }}>
      <View
        style={{
          position: 'absolute',
          top: 0,
          bottom: 0,
          left: -40,
          right: 0,
          backgroundColor: m.team.colour,
          transform: [{ skewX: '-14deg' }],
          transformOrigin: 'bottom',
        }}
      />
      {m.team.logo ? <TeamLogo logo={m.team.logo} colour={m.team.colour} short={m.team.short} size={Math.round(size * 1.5)} /> : null}
      <Text style={{ color: m.team.text, fontWeight: '900', fontStyle: 'italic', fontSize: size, letterSpacing: 1, fontFamily: CONDENSED }}>
        {upper(m.team.short)}
      </Text>
    </View>
  );
}

function Score({ m, size }: { m: ScoreModel; size: number }) {
  const p = m.palette;
  const flip = useContext(FlipCtx);
  if (flip) {
    return (
      <View style={{ paddingHorizontal: 14, justifyContent: 'center' }}>
        <FlipWord size={size} align="flex-start" />
      </View>
    );
  }
  return (
    <View style={{ paddingHorizontal: 14, paddingVertical: 6, justifyContent: 'center' }}>
      <Text style={[{ color: p.text, fontWeight: '900', fontSize: size, lineHeight: size * 1.1, fontFamily: CONDENSED, textShadowColor: 'rgba(0,0,0,0.30)', textShadowOffset: { width: 0, height: 1.5 }, textShadowRadius: 0 }, TABULAR]}>{m.score}</Text>
      <Text style={[{ color: p.muted, fontSize: size * 0.36, fontWeight: '700', letterSpacing: 0.8, fontFamily: CONDENSED }, TABULAR]}>
        {m.overs} OV · v {upper(m.opponent)}
      </Text>
    </View>
  );
}

function Batters({ m, size }: { m: ScoreModel; size: number }) {
  const p = m.palette;
  return (
    <>
      {m.batters.map((b) => (
        <View key={b.name} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <View style={{ width: 3, height: size * 1.1, backgroundColor: b.onStrike ? p.accent : 'transparent', borderRadius: 2 }} />
          <Text
            style={{ color: p.text, fontSize: size, fontWeight: b.onStrike ? '800' : '500', flex: 1, letterSpacing: 0.4, fontFamily: CONDENSED }}
            numberOfLines={1}
          >
            {upper(b.name)}
          </Text>
          <Text style={[{ color: p.text, fontSize: size + 1, fontWeight: '900', fontFamily: CONDENSED }, TABULAR]}>
            {b.runs}
            <Text style={{ color: p.muted, fontWeight: '600', fontSize: size - 2 }}> {b.balls}</Text>
          </Text>
        </View>
      ))}
    </>
  );
}

function Wide({ m }: { m: ScoreModel }) {
  const p = m.palette;
  return (
    <View style={{ backgroundColor: p.bg, borderRadius: Math.min(m.corner, 10), overflow: 'hidden', ...shadowDeep }}>
      <View style={{ height: 3, backgroundColor: m.team.colour }} />
      <View pointerEvents="none" style={{ position: 'absolute', top: 3, left: 0, right: 0, height: 1.5, backgroundColor: 'rgba(255,255,255,0.20)' }} />
      <View style={{ flexDirection: 'row', alignItems: 'stretch', minHeight: 66 }}>
        <TeamBlock m={m} size={26} />
        <Score m={m} size={34} />
        <View style={{ flex: 1, paddingHorizontal: 14, paddingVertical: 8, backgroundColor: p.panel, justifyContent: 'center', gap: 4 }}>
          <Batters m={m} size={16.5} />
        </View>
        <View style={{ paddingHorizontal: 14, paddingVertical: 8, justifyContent: 'center', alignItems: 'flex-end', gap: 6, minWidth: 200 }}>
          <BowlerAnim m={m}>
            <Text style={{ color: p.text, fontSize: 14, fontWeight: '700', letterSpacing: 0.4, fontFamily: CONDENSED }} numberOfLines={1}>
              {m.bowler ? (
                <>
                  {upper(m.bowler.name)} <Text style={{ color: p.accent, fontWeight: '900' }}>{m.bowler.figures}</Text>
                </>
              ) : (
                upper(m.opponent)
              )}
            </Text>
          </BowlerAnim>
          <Chips chips={m.chips} />
        </View>
      </View>
    </View>
  );
}

function Narrow({ m }: { m: ScoreModel }) {
  const p = m.palette;
  return (
    <View style={{ backgroundColor: p.bg, borderRadius: Math.min(m.corner, 10), overflow: 'hidden', ...shadowDeep }}>
      <View style={{ height: 3, backgroundColor: m.team.colour }} />
      <View pointerEvents="none" style={{ position: 'absolute', top: 3, left: 0, right: 0, height: 1.5, backgroundColor: 'rgba(255,255,255,0.20)' }} />
      <View style={{ flexDirection: 'row', alignItems: 'stretch', minHeight: 58 }}>
        <TeamBlock m={m} size={20} />
        <Score m={m} size={30} />
        <View style={{ flex: 1, alignItems: 'flex-end', justifyContent: 'center', paddingRight: 10 }}>
          <Chips chips={m.chips} size={22} />
        </View>
      </View>
      <View style={{ backgroundColor: p.panel, paddingHorizontal: 12, paddingVertical: 8, gap: 4 }}>
        <Batters m={m} size={15.5} />
        {m.bowler ? (
          <BowlerAnim m={m} style={{ marginTop: 2, alignSelf: 'flex-start' }}>
            <Text style={{ color: p.muted, fontSize: 13, fontWeight: '700', letterSpacing: 0.4, fontFamily: CONDENSED }} numberOfLines={1}>
              {upper(m.bowler.name)} <Text style={{ color: p.accent, fontWeight: '900' }}>{m.bowler.figures}</Text>
            </Text>
          </BowlerAnim>
        ) : null}
      </View>
    </View>
  );
}

/** Rates, target, partnership — one hot item in the accent colour, the rest quiet.
 * When the model carries rotating facts the strip cycles through them three at a time;
 * with none (a result, a match not yet started) the classic strip shows as before. */
function Strip({ m }: { m: ScoreModel }) {
  const p = m.palette;
  const { items, cycle } = useFactWindow(m.facts, 3);
  if (!m.strip.length && !m.facts.length) return null;
  const segs: StripItem[] = m.facts.length ? items.map((f) => ({ text: f.text, hot: f.key === 'need' || !!f.urgent })) : m.strip;
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignSelf: 'flex-start', maxWidth: '100%', marginTop: 4, borderRadius: 4, overflow: 'hidden', backgroundColor: p.bg }}>
      <FactFade cycle={m.facts.length ? cycle : 'strip'} style={{ flexDirection: 'row', flexWrap: 'wrap', maxWidth: '100%' }}>
        {segs.map((s: StripItem, i) => (
          <View
            key={s.text}
            style={{
              paddingHorizontal: 10,
              paddingVertical: 4,
              maxWidth: '100%',
              backgroundColor: s.hot ? p.accent : 'transparent',
              borderLeftWidth: i > 0 && !s.hot ? 1 : 0,
              borderLeftColor: p.panel,
            }}
          >
            <Text style={{ color: s.hot ? readableOn(p.accent) : p.text, fontSize: 12, fontWeight: '800', letterSpacing: 1, fontFamily: CONDENSED, flexShrink: 1 }} numberOfLines={1} ellipsizeMode="tail">{s.text}</Text>
          </View>
        ))}
      </FactFade>
    </View>
  );
}

/* ---------------------------------------------------------------------------------------------
 * Layout variants. Same facts, different construction — as broadcasters do.
 * ------------------------------------------------------------------------------------------- */

/** The model scores "148-4"; the three 2026-12-07 designs print the score the way the
 * demos do, with a slash. */
const slash = (s: string) => s.replace('-', '/');

/** This over as circles in the designs' own ball colours: a run is a deep blue disc, a
 * four the palette's blue, a six its purple, a wicket red, an extra gold; the latest
 * ball carries a pale ring. Shared by Pro Bug, Glass League and Grand Broadcast. */
function Balls({ m, size = 20, glass = false }: { m: ScoreModel; size?: number; glass?: boolean }) {
  const p = m.palette;
  const bgFor = (c: Chip) =>
    c.kind === 'four'
      ? p.four
      : c.kind === 'six'
        ? p.six
        : c.kind === 'wicket'
          ? p.wicket
          : c.kind === 'extra'
            ? p.accent
            : glass
              ? 'rgba(255,255,255,0.16)'
              : '#22335C';
  // One row always: shrink as wides/no-balls stretch the over (see Chips).
  const nBalls = m.chips.length;
  const effSize = nBalls > 6 ? Math.max(12, (size * 6) / nBalls) : size;
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'nowrap', gap: nBalls > 8 ? 2 : 5, alignItems: 'center' }}>
      {m.chips.map((c, i) => {
        const bg = bgFor(c);
        return (
          <View
            key={i}
            style={{
              minWidth: effSize,
              height: effSize,
              borderRadius: effSize / 2,
              paddingHorizontal: 3,
              backgroundColor: bg,
              alignItems: 'center',
              justifyContent: 'center',
              borderWidth: i === m.chips.length - 1 ? 2 : 0,
              borderColor: 'rgba(255,255,255,0.55)',
            }}
          >
            <Text style={{ color: c.kind === 'extra' ? readableOn(p.accent) : '#FFFFFF', fontSize: effSize * 0.48, fontWeight: '900', ...cond }}>{c.label}</Text>
          </View>
        );
      })}
    </View>
  );
}

/** A team disc (logo, or the colour chip with the short name) with the pale ring the
 * Glass League and Grand Broadcast demos draw around it. */
function RingDisc({ logo, colour, short, size }: { logo: string | null; colour: string; short: string; size: number }) {
  return (
    <View style={{ borderRadius: size / 2, borderWidth: 2, borderColor: 'rgba(255,255,255,0.85)', overflow: 'hidden' }}>
      <TeamLogo logo={logo} colour={colour} short={short} size={size} />
    </View>
  );
}

/** One strip fact as a chip: the label in pale text, the value in gold — the Pro Bug's
 * under-chips and the Glass League's pills share the shape. */
function FactText({ text, light, size = 10 }: { text: string; light?: string; size?: number }) {
  const sp = text.indexOf(' ');
  const head = sp > 0 ? text.slice(0, sp) : text;
  const tail = sp > 0 ? text.slice(sp + 1) : '';
  return (
    <Text style={{ color: light ?? '#E8EEF8', fontSize: size, fontWeight: '700', letterSpacing: 0.6, ...cond }}>
      {upper(head)}
      {tail ? <Text style={{ color: '#FFC93C', fontWeight: '900' }}> {tail}</Text> : null}
    </Text>
  );
}

/** Pro Bug: the compact bottom-left bug — the batting side's colour block (slanted
 * seam), a navy batters segment, the bowler and this over, a thin gold line on top and
 * the rates as chips underneath. Flat, like the demo. */
function ProBug({ m, narrow }: { m: ScoreModel; narrow: boolean }) {
  const p = m.palette;
  const win = useFactWindow(m.facts, 3);
  const overs = m.overs.split(' / ')[0] ?? m.overs;
  const flip = useContext(FlipCtx);
  return (
    <View style={{ alignSelf: 'flex-start', maxWidth: '100%' }}>
      {/* The row hugs its three painted sections and paints the bowler block's navy
          itself: the facts row underneath can measure wider than the bar (its chips
          sit on one line), and a stretched, unpainted row would leave a pale tail
          past the bowler block. Narrow keeps the stretch — its batters section
          flexes to fill the phone — with the painted row as the same guarantee. */}
      <View style={{ flexDirection: 'row', alignItems: 'stretch', alignSelf: narrow ? 'stretch' : 'flex-start', backgroundColor: '#0B142E', borderTopWidth: 3, borderTopColor: p.accent, ...shadow }}>
        <View style={{ justifyContent: 'center', paddingLeft: 12, paddingRight: narrow ? 18 : 26, paddingVertical: 7 }}>
          <View style={{ position: 'absolute', top: 0, bottom: 0, left: -30, right: 0, backgroundColor: flip ? flip.colour : m.team.colour, transform: [{ skewX: '-12deg' }], transformOrigin: 'bottom' }} />
          {flip ? (
            <FlipMotion style={{ flex: 1, justifyContent: 'center' }}>
              <Text style={{ color: readableOn(flip.colour), fontWeight: '900', fontStyle: 'italic', fontSize: narrow ? 24 : 29, letterSpacing: 2, ...cond }}>{flip.label}</Text>
            </FlipMotion>
          ) : (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <Text style={{ color: m.team.text, fontWeight: '900', fontSize: narrow ? 19 : 23, letterSpacing: 1, ...cond }}>{upper(m.team.short)}</Text>
              <View>
                <Text style={{ color: m.team.text, fontWeight: '900', fontSize: narrow ? 24 : 29, lineHeight: narrow ? 26 : 31, ...cond, ...TABULAR }}>{slash(m.score)}</Text>
                <Text style={{ color: m.team.text, fontWeight: '700', fontSize: 10, letterSpacing: 0.6, opacity: 0.85, ...cond, ...TABULAR }} numberOfLines={1}>
                  {overs} OV · v {upper(m.opponentName)}
                </Text>
              </View>
            </View>
          )}
        </View>
        <View style={{ backgroundColor: p.bg, justifyContent: 'center', gap: 5, paddingHorizontal: 14, paddingVertical: 7, minWidth: narrow ? undefined : 208, flex: narrow ? 1 : undefined }}>
          {m.batters.map((b) => (
            <View key={b.name} style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
              <Text style={{ color: b.onStrike ? '#FFFFFF' : '#C7D2E4', fontSize: 13, fontWeight: b.onStrike ? '800' : '700', letterSpacing: 0.6, flexShrink: 1, ...cond }} numberOfLines={1}>
                {upper(b.name)}
                {b.onStrike ? <Text style={{ color: p.accent }}> *</Text> : null}
              </Text>
              <Text style={{ color: '#FFFFFF', fontSize: 14, fontWeight: '900', marginLeft: 'auto', ...cond, ...TABULAR }}>{b.runs}</Text>
              <Text style={{ color: '#9FB0C9', fontSize: 11, fontWeight: '600', width: 20, textAlign: 'right', ...cond, ...TABULAR }}>{b.balls}</Text>
            </View>
          ))}
        </View>
        <View style={{ backgroundColor: '#0B142E', borderLeftWidth: 1, borderLeftColor: 'rgba(255,255,255,0.14)', justifyContent: 'center', gap: 5, paddingHorizontal: 14, paddingVertical: 7 }}>
          <BowlerAnim m={m} style={{ flexDirection: 'row', alignItems: 'baseline', gap: 12 }}>
            <Text style={{ color: '#E8EEF8', fontSize: 12, fontWeight: '800', letterSpacing: 0.6, ...cond }} numberOfLines={1}>
              {upper(m.bowler?.name ?? m.opponentName)}
            </Text>
            {m.bowler ? (
              <Text style={{ color: p.accent, fontSize: 13, fontWeight: '900', marginLeft: 'auto', ...cond, ...TABULAR }}>{m.bowler.figures}</Text>
            ) : null}
          </BowlerAnim>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Text style={{ color: '#8FA3C4', fontSize: 8.5, fontWeight: '700', letterSpacing: 1.2, ...cond }}>THIS OVER</Text>
            <Balls m={m} size={19} />
          </View>
        </View>
      </View>
      {m.facts.length || m.strip.length ? (
        <FactFade cycle={m.facts.length ? win.cycle : 'strip'} style={{ flexDirection: 'row', gap: 6, marginTop: 5, flexWrap: 'wrap' }}>
          {(m.facts.length ? win.items.map((f) => f.text) : m.strip.slice(0, 3).map((s) => s.text)).map((t) => (
            <View key={t} style={{ backgroundColor: 'rgba(10,16,34,0.82)', borderRadius: 3, paddingHorizontal: 8, paddingVertical: 3 }}>
              <FactText text={t} />
            </View>
          ))}
        </FactFade>
      ) : null}
    </View>
  );
}

/** Glass League: one full-width dark-glass bar — ringed team discs at both ends, a huge
 * score, the batters in the middle, the fielding side and the bowler on the right, and
 * the rates and match title as pills along the bottom. FAISAL asked for it slimmer
 * than the first demo: the vertical padding is trimmed so the bar hugs its content. */
function GlassLeague({ m, narrow }: { m: ScoreModel; narrow: boolean }) {
  const p = m.palette;
  const win = useFactWindow(m.facts, 2);
  const overs = m.overs.split(' / ')[0] ?? m.overs;
  const oppState = m.opponentScore ? `${m.opponentScore} (${m.opponentOvers ?? ''})` : 'YET TO BAT';
  const flip = useContext(FlipCtx);
  return (
    <View style={{ backgroundColor: p.bg, borderRadius: 18, borderWidth: 1, borderColor: 'rgba(255,255,255,0.13)', paddingHorizontal: 16, paddingTop: 8, paddingBottom: 8, ...shadow }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: narrow ? 'wrap' : 'nowrap', rowGap: 8 }}>
        <RingDisc logo={m.team.logo} colour={m.team.colour} short={m.team.short} size={46} />
        <View style={{ marginLeft: 12 }}>
          <Text style={{ color: '#B9C7DE', fontSize: 10, fontWeight: '800', letterSpacing: 2, ...cond }} numberOfLines={1}>
            {upper(m.team.name)}
          </Text>
          {flip ? (
            <FlipWord size={32} align="flex-start" />
          ) : (
            <Text style={{ color: p.text, fontSize: 32, fontWeight: '900', lineHeight: 34, ...cond, ...TABULAR }}>
              {slash(m.score)}{' '}
              <Text style={{ color: '#9FB0C9', fontSize: 13, fontWeight: '700' }}>{overs} ov</Text>
            </Text>
          )}
        </View>
        <View style={{ marginLeft: narrow ? 12 : 34, gap: 3, flex: narrow ? 1 : undefined }}>
          {m.batters.map((b) => (
            <View key={b.name} style={{ flexDirection: 'row', alignItems: 'baseline', gap: 7 }}>
              <Text style={{ color: b.onStrike ? '#FFFFFF' : '#C7D2E4', fontSize: 13, fontWeight: b.onStrike ? '800' : '700', letterSpacing: 0.5, flexShrink: 1, ...cond }} numberOfLines={1}>
                {upper(b.name)}
                {b.onStrike ? <Text style={{ color: p.accent }}> *</Text> : null}
              </Text>
              <Text style={{ color: '#FFFFFF', fontSize: 14, fontWeight: '900', marginLeft: 'auto', ...cond, ...TABULAR }}>{b.runs}</Text>
              <Text style={{ color: '#93A6C4', fontSize: 10.5, fontWeight: '600', ...cond, ...TABULAR }}>({b.balls})</Text>
            </View>
          ))}
        </View>
        <View style={{ marginLeft: 'auto', flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <View style={{ alignItems: 'flex-end', gap: 2 }}>
            <Text style={{ color: '#B9C7DE', fontSize: 11.5, fontWeight: '800', letterSpacing: 1.2, ...cond }} numberOfLines={1}>
              {upper(m.opponentName)}
            </Text>
            <Text style={{ color: '#7E92B4', fontSize: 10, fontWeight: '700', letterSpacing: 0.8, ...cond, ...TABULAR }}>{oppState}</Text>
          </View>
          <RingDisc logo={m.opponentLogo} colour={m.opponentColour} short={m.opponent} size={34} />
        </View>
        <View style={{ marginLeft: narrow ? 0 : 30, gap: 1 }}>
          <Text style={{ color: '#7E92B4', fontSize: 8, fontWeight: '700', letterSpacing: 1.8, ...cond }}>BOWLING</Text>
          <BowlerAnim m={m}>
            <Text style={{ color: '#FFFFFF', fontSize: 13, fontWeight: '800', letterSpacing: 0.5, ...cond }} numberOfLines={1}>
              {upper(m.bowler?.name ?? m.opponentName)}
            </Text>
            {m.bowler ? (
              <Text style={{ color: p.accent, fontSize: 11.5, fontWeight: '900', ...cond, ...TABULAR }}>{m.bowler.figures.replace(')', ' ov)')}</Text>
            ) : null}
          </BowlerAnim>
          <View style={{ marginTop: 4 }}>
            <Balls m={m} size={19} glass />
          </View>
        </View>
      </View>
      {m.facts.length || m.strip.length || m.title ? (
        <View style={{ flexDirection: 'row', gap: 8, marginTop: 8, paddingTop: 7, borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.10)', alignItems: 'center', flexWrap: 'wrap' }}>
          <FactFade cycle={m.facts.length ? win.cycle : 'strip'} style={{ flexDirection: 'row', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            {(m.facts.length ? win.items.map((f) => f.text) : m.strip.slice(0, 2).map((s) => s.text)).map((t) => (
              <View key={t} style={{ backgroundColor: p.panel, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 3 }}>
                <FactText text={t} light="#DCE6F5" />
              </View>
            ))}
          </FactFade>
          {m.title ? (
            <View style={{ marginLeft: 'auto', borderWidth: 1, borderColor: 'rgba(255,255,255,0.16)', borderRadius: 999, paddingHorizontal: 10, paddingVertical: 3 }}>
              <Text style={{ color: '#9FB0C9', fontSize: 9.5, fontWeight: '700', letterSpacing: 1, ...cond }}>{upper(m.title)}</Text>
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

/** Grand Broadcast: the full TV strap in two tiers — the match strip (both teams, the
 * title and venue in the middle, a red rule under it) over the play tier (big score and
 * overs, batters, bowler, this over, the rates). Flat, like the demo. */
function Grand({ m, narrow }: { m: ScoreModel; narrow: boolean }) {
  const p = m.palette;
  const flip = useFlip();
  const win = useFactWindow(m.facts, 2);
  const overs = m.overs.split(' / ')[0] ?? m.overs;
  const oppState = m.opponentScore ? `${m.opponentScore} (${m.opponentOvers ?? ''})` : 'YET TO BAT';
  const divider = { borderRightWidth: 1, borderRightColor: 'rgba(255,255,255,0.14)' } as const;
  return (
    <View style={{ borderRadius: Math.min(m.corner, 6), overflow: 'hidden', ...shadow }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: p.bg, borderBottomWidth: 3, borderBottomColor: '#D10F25', paddingHorizontal: 14, paddingVertical: 6, gap: 10 }}>
        <RingDisc logo={m.team.logo} colour={m.team.colour} short={m.team.short} size={30} />
        <View>
          <Text style={{ color: p.text, fontSize: 13, fontWeight: '900', letterSpacing: 0.8, ...cond }} numberOfLines={1}>
            {upper(m.team.name)}
          </Text>
          <Text style={{ ...cond, ...TABULAR }}>
            <Text style={{ color: p.accent, fontSize: 12.5, fontWeight: '900' }}>{slash(m.score)}</Text>{' '}
            <Text style={{ color: '#9FB0C9', fontSize: 10, fontWeight: '700' }}>({overs} ov)</Text>
          </Text>
        </View>
        {!narrow && (m.title || m.venue) ? (
          <View style={{ flex: 1, alignItems: 'center', gap: 1 }}>
            {m.title ? (
              <Text style={{ color: p.text, fontSize: 11, fontWeight: '900', letterSpacing: 2.5, ...cond }} numberOfLines={1}>
                {upper(m.title)}
              </Text>
            ) : null}
            {m.venue ? (
              <Text style={{ color: '#8FA3C4', fontSize: 8.5, fontWeight: '700', letterSpacing: 1.4, ...cond }} numberOfLines={1}>
                {upper(m.venue)}
              </Text>
            ) : null}
          </View>
        ) : (
          <View style={{ flex: 1 }} />
        )}
        <View style={{ alignItems: 'flex-end' }}>
          <Text style={{ color: p.text, fontSize: 13, fontWeight: '900', letterSpacing: 0.8, ...cond }} numberOfLines={1}>
            {upper(m.opponentName)}
          </Text>
          <Text style={{ color: m.opponentScore ? p.accent : '#8FA3C4', fontSize: 10, fontWeight: '700', letterSpacing: 0.6, ...cond, ...TABULAR }}>{oppState}</Text>
        </View>
        <RingDisc logo={m.opponentLogo} colour={m.opponentColour} short={m.opponent} size={30} />
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: p.panel, paddingHorizontal: 14, paddingVertical: 8 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingRight: 14, ...divider }}>
          {flip ? <FlipWord size={30} align="flex-start" /> : <Text style={{ color: p.text, fontSize: 30, fontWeight: '900', lineHeight: 32, ...cond, ...TABULAR }}>{slash(m.score)}</Text>}
          <View>
            <Text style={{ color: '#B9C7DE', fontSize: 9, fontWeight: '700', letterSpacing: 1.2, ...cond }}>OVERS</Text>
            <Text style={{ color: p.accent, fontSize: 12, fontWeight: '900', ...cond, ...TABULAR }}>{m.overs}</Text>
          </View>
        </View>
        <View style={{ flex: 1, paddingHorizontal: 14, gap: 3, ...divider }}>
          {m.batters.map((b) => (
            <View key={b.name} style={{ flexDirection: 'row', alignItems: 'baseline', gap: 7 }}>
              <Text style={{ color: b.onStrike ? '#FFFFFF' : '#C7D2E4', fontSize: 13, fontWeight: b.onStrike ? '800' : '700', letterSpacing: 0.5, flexShrink: 1, ...cond }} numberOfLines={1}>
                {upper(b.name)}
                {b.onStrike ? <Text style={{ color: p.accent }}> *</Text> : null}
              </Text>
              <Text style={{ color: '#FFFFFF', fontSize: 14, fontWeight: '900', marginLeft: 'auto', ...cond, ...TABULAR }}>{b.runs}</Text>
              <Text style={{ color: '#93A6C4', fontSize: 10.5, fontWeight: '600', ...cond, ...TABULAR }}>({b.balls})</Text>
            </View>
          ))}
        </View>
        <BowlerAnim m={m} style={{ paddingHorizontal: 14, gap: 1, ...divider }}>
          <Text style={{ color: '#7E92B4', fontSize: 8, fontWeight: '700', letterSpacing: 1.8, ...cond }}>BOWLING</Text>
          <Text style={{ color: '#FFFFFF', fontSize: 12.5, fontWeight: '800', letterSpacing: 0.5, ...cond }} numberOfLines={1}>
            {upper(m.bowler?.name ?? m.opponentName)}
          </Text>
          {m.bowler ? (
            <Text style={{ color: p.accent, fontSize: 11.5, fontWeight: '900', ...cond, ...TABULAR }}>{m.bowler.figures}</Text>
          ) : null}
        </BowlerAnim>
        <View style={{ paddingLeft: 14, alignItems: 'flex-end', gap: 3 }}>
          <Text style={{ color: '#7E92B4', fontSize: 8, fontWeight: '700', letterSpacing: 1.8, ...cond }}>THIS OVER</Text>
          <Balls m={m} size={19} />
          {m.facts.length ? (
            <FactFade cycle={win.cycle}>
              <Text style={{ color: '#B9C7DE', fontSize: 10, fontWeight: '700', ...cond, ...TABULAR }} numberOfLines={1}>
                {win.items.map((f, i) => (
                  <Text key={f.key}>
                    {i > 0 ? '  ·  ' : ''}
                    {f.label} <Text style={{ color: '#FFFFFF', fontWeight: '900' }}>{f.value}</Text>
                  </Text>
                ))}
              </Text>
            </FactFade>
          ) : m.crr || m.partnership ? (
            <Text style={{ color: '#B9C7DE', fontSize: 10, fontWeight: '700', ...cond, ...TABULAR }}>
              {m.crr ? (
                <>
                  CRR <Text style={{ color: '#FFFFFF', fontWeight: '900' }}>{m.crr}</Text>
                </>
              ) : null}
              {m.crr && m.partnership ? '  ·  ' : null}
              {m.partnership ? (
                <>
                  {"P'SHIP "}
                  <Text style={{ color: '#FFFFFF', fontWeight: '900' }}>{m.partnership}</Text>
                </>
              ) : null}
            </Text>
          ) : m.strip.length ? (
            <Text style={{ color: '#B9C7DE', fontSize: 10, fontWeight: '700', ...cond }}>{upper(m.strip[0]?.text ?? '')}</Text>
          ) : null}
        </View>
      </View>
    </View>
  );
}

/* ---------------------------------------------------------------------------------------------
 * The 3D set (FAISAL, 2026-12-08/09): five designs built as physical objects — raised
 * slabs, recessed wells, extruded badges, glass plates, a moulded clay slab, stepped
 * slanted panels. Depth is drawn, not implied: every surface gets light from above
 * (a lit top edge, a gradient face), a shaded foot, and a shadow of its own, and the
 * flip keeps the surface it lands on. Shared pieces first, then the five.
 * ------------------------------------------------------------------------------------------- */

/** The deeper shadow of a surface that floats clear of the picture. */
const shadowDeep = { shadowColor: '#000', shadowOpacity: 0.5, shadowRadius: 16, shadowOffset: { width: 0, height: 9 }, elevation: 10 } as const;

/** A raised surface's bevel: light caught along its top inner edge, shade along the
 * bottom. Render inside a rounded, overflow-hidden parent, above its content. */
function BevelLines({ top = 'rgba(255,255,255,0.28)', bottom = 'rgba(0,0,0,0.35)' }: { top?: string; bottom?: string }) {
  return (
    <>
      <View pointerEvents="none" style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 2, backgroundColor: top, zIndex: 4 }} />
      <View pointerEvents="none" style={{ position: 'absolute', bottom: 0, left: 0, right: 0, height: 2, backgroundColor: bottom, zIndex: 4 }} />
    </>
  );
}

/** A glass plate's chrome edge: a hairline of light running along the top, fading
 * out at both ends. Render inside a rounded, overflow-hidden parent. */
function ChromeLine() {
  return (
    <LinearGradient
      colors={['rgba(255,255,255,0)', 'rgba(255,255,255,0.65)', 'rgba(255,255,255,0)']}
      start={{ x: 0, y: 0 }}
      end={{ x: 1, y: 0 }}
      style={{ position: 'absolute', top: 0, left: 24, right: 24, height: 2, zIndex: 4 }}
      pointerEvents="none"
    />
  );
}

/**
 * An extruded team disc: a thick medallion standing proud of whatever carries it.
 * A darker side wall drops below the face (that offset IS the thickness), the face
 * is lit from above under a gloss pool, a pale ring closes it, and the whole disc
 * throws its own shadow. The logo sits in its white medallion inset; without one
 * the initials ride the face.
 */
function DepthDisc({ logo, colour, short, size }: { logo: string | null; colour: string; short: string; size: number }) {
  return (
    <View style={{ width: size, height: size + 5, alignItems: 'center' }}>
      <View style={{ position: 'absolute', top: 5, width: size, height: size, borderRadius: size / 2, backgroundColor: shadeHex(colour, -0.2), ...shadowDeep }} />
      <LinearGradient
        colors={[shadeHex(colour, 0.15), colour, shadeHex(colour, -0.07)]}
        start={{ x: 0, y: 0 }}
        end={{ x: 0, y: 1 }}
        style={{ width: size, height: size, borderRadius: size / 2, borderWidth: 2, borderColor: 'rgba(255,255,255,0.8)', alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }}
      >
        {logo ? (
          <TeamLogo logo={logo} colour={colour} short={short} size={Math.round(size * 0.74)} />
        ) : (
          <Text style={{ color: readableOn(colour), fontWeight: '900', fontSize: size * 0.3, ...cond }}>{upper(short)}</Text>
        )}
        <View pointerEvents="none" style={{ position: 'absolute', top: size * 0.05, left: size * 0.18, width: size * 0.64, height: size * 0.3, borderRadius: size / 2, backgroundColor: 'rgba(255,255,255,0.18)' }} />
      </LinearGradient>
    </View>
  );
}

/**
 * The recessed score well of the 3D Depth and Metal Shield designs: the score sunk
 * in a dark inset — darkness pooled along its top inner edge, a line of light caught
 * on the bottom edge. On a four / six / wicket the well fills with the event colour
 * (lit from above like everything else) and the word rides the flip inside it; the
 * inset lines stay on top, so the well stays a well.
 */
function DepthWell({ m, style }: { m: ScoreModel; style?: StyleProp<ViewStyle> }) {
  const p = m.palette;
  const flip = useFlip();
  const overs = m.overs.split(' / ')[0] ?? m.overs;
  return (
    <View style={[{ borderRadius: 12, overflow: 'hidden', backgroundColor: p.panel, height: 66 }, style]}>
      {flip ? (
        <LinearGradient colors={[shadeHex(flip.colour, 0.1), flip.colour, shadeHex(flip.colour, -0.07)]} start={{ x: 0, y: 0 }} end={{ x: 0, y: 1 }} style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }} />
      ) : null}
      {flip ? (
        <FlipMotion style={{ flex: 1, justifyContent: 'center', paddingHorizontal: 14 }}>
          <Text style={{ color: readableOn(flip.colour), fontWeight: '900', fontStyle: 'italic', fontSize: 31, letterSpacing: 2, ...cond }} numberOfLines={1}>
            {flip.label}
          </Text>
        </FlipMotion>
      ) : (
        <View style={{ flex: 1, justifyContent: 'center', paddingHorizontal: 14 }}>
          <Text style={{ color: p.muted, fontSize: 10, fontWeight: '800', letterSpacing: 2, ...cond }} numberOfLines={1}>
            {upper(m.team.name)}
          </Text>
          <View style={{ flexDirection: 'row', alignItems: 'baseline' }}>
            <Text style={{ color: p.text, fontSize: 33, fontWeight: '900', lineHeight: 36, ...cond, ...TABULAR }}>{slash(m.score)}</Text>
            <Text style={{ color: p.muted, fontSize: 13, fontWeight: '700', ...cond, ...TABULAR }}> {overs} ov</Text>
          </View>
        </View>
      )}
      <LinearGradient colors={['rgba(0,0,0,0.55)', 'rgba(0,0,0,0)']} start={{ x: 0, y: 0 }} end={{ x: 0, y: 1 }} style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 12 }} pointerEvents="none" />
      <View pointerEvents="none" style={{ position: 'absolute', bottom: 0, left: 8, right: 8, height: 2, backgroundColor: 'rgba(255,255,255,0.13)' }} />
    </View>
  );
}

/** The 3D Depth centre plate: a shallow raised plate between the well and the
 * bowler, carrying the match title and the rotating facts. */
function DepthPlate({ m, grow }: { m: ScoreModel; grow?: boolean }) {
  const p = m.palette;
  const win = useFactWindow(m.facts, 2);
  return (
    <View
      style={[
        { borderRadius: 10, borderWidth: 1, borderColor: 'rgba(255,255,255,0.09)', backgroundColor: 'rgba(255,255,255,0.05)', paddingHorizontal: 12, paddingVertical: 8, justifyContent: 'center', gap: 3, height: 66 },
        grow ? { flex: 1, marginHorizontal: 14 } : null,
      ]}
    >
      {m.title ? (
        <Text style={{ color: p.text, fontSize: 11, fontWeight: '900', letterSpacing: 2, ...cond }} numberOfLines={1}>
          {upper(m.title)}
        </Text>
      ) : null}
      {m.facts.length ? (
        <FactFade cycle={win.cycle}>
          <Text style={{ color: p.muted, fontSize: 11.5, fontWeight: '700', ...cond, ...TABULAR }} numberOfLines={1}>
            {win.items.map((f, i) => (
              <Text key={f.key}>
                {i > 0 ? '   ·   ' : ''}
                {f.label} <Text style={{ color: '#FFFFFF', fontWeight: '900' }}>{f.value}</Text>
              </Text>
            ))}
          </Text>
        </FactFade>
      ) : m.crr || m.partnership ? (
        <Text style={{ color: p.muted, fontSize: 11.5, fontWeight: '700', ...cond, ...TABULAR }} numberOfLines={1}>
          {m.crr ? (
            <>
              CRR <Text style={{ color: '#FFFFFF', fontWeight: '900' }}>{m.crr}</Text>
            </>
          ) : null}
          {m.crr && m.partnership ? '   ·   ' : null}
          {m.partnership ? (
            <>
              {"P'SHIP "}
              <Text style={{ color: '#FFFFFF', fontWeight: '900' }}>{m.partnership}</Text>
            </>
          ) : null}
        </Text>
      ) : null}
    </View>
  );
}

/** The floating chips that ride at the right of a 3D bar's hanging row: the banner
 * (the chase line, the result, FREE HIT) in the accent, then the fielding side's
 * name and state on a dark chip. */
function SideChips({ m }: { m: ScoreModel }) {
  const p = m.palette;
  const oppState = m.opponentScore ? `${m.opponentScore} (${m.opponentOvers ?? ''})` : 'YET TO BAT';
  return (
    <>
      {m.banner ? (
        <View style={{ backgroundColor: p.accent, borderRadius: 999, paddingHorizontal: 11, paddingVertical: 5, ...shadow }}>
          <Text style={{ color: readableOn(p.accent), fontSize: 10.5, fontWeight: '900', letterSpacing: 0.6, ...cond }}>{upper(m.banner)}</Text>
        </View>
      ) : null}
      <View style={{ backgroundColor: 'rgba(8,12,24,0.85)', borderRadius: 999, paddingHorizontal: 11, paddingVertical: 5 }}>
        <Text style={{ fontSize: 10.5, ...cond }}>
          <Text style={{ color: '#FFFFFF', fontWeight: '800' }}>{upper(m.opponentName)}</Text>
          <Text style={{ color: p.muted, fontWeight: '700' }}> {oppState}</Text>
        </Text>
      </View>
    </>
  );
}

/** One batsman as a floating pill: a deep-navy chip with a lit top edge and its own
 * shadow, hanging below the slab it belongs to. */
function BatterPill({ b, accent }: { b: ScoreModel['batters'][number]; accent: string }) {
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'baseline',
        gap: 7,
        backgroundColor: '#0B1531',
        borderRadius: 999,
        paddingHorizontal: 13,
        paddingVertical: 6,
        borderTopWidth: 1,
        borderTopColor: 'rgba(255,255,255,0.18)',
        ...shadow,
      }}
    >
      <Text style={{ color: b.onStrike ? '#FFFFFF' : '#C7D2E4', fontSize: 13, fontWeight: b.onStrike ? '800' : '700', letterSpacing: 0.5, ...cond }} numberOfLines={1}>
        {upper(b.name)}
        {b.onStrike ? <Text style={{ color: accent }}> *</Text> : null}
      </Text>
      <Text style={{ color: '#FFFFFF', fontSize: 14, fontWeight: '900', ...cond, ...TABULAR }}>{b.runs}</Text>
      <Text style={{ color: '#93A6C4', fontSize: 10.5, fontWeight: '600', ...cond, ...TABULAR }}>({b.balls})</Text>
    </View>
  );
}

/**
 * 3D Depth: a raised slab floating over the picture — lit top edge, shaded foot,
 * a soft shadow under the whole bar. The score sits sunk in a recessed well on the
 * left; a shallow raised plate carries the title and the rotating facts; the
 * bowler stands on the slab's face at the right. Thick extruded discs close both
 * ends, standing proud of the slab above and below, and the batsmen ride on
 * floating pills hung under the slab, overlapping its bottom edge.
 */
function Depth3d({ m, narrow }: { m: ScoreModel; narrow: boolean }) {
  const p = m.palette;
  if (narrow) {
    return (
      <View style={{ paddingTop: 10, paddingHorizontal: 2 }}>
        <LinearGradient colors={[shadeHex(p.bg, 0.07), p.bg, shadeHex(p.bg, -0.05)]} start={{ x: 0, y: 0 }} end={{ x: 0, y: 1 }} style={{ borderRadius: 16, ...shadowDeep, overflow: 'hidden' }}>
          <BevelLines />
          <View style={{ padding: 10, gap: 10 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <DepthDisc logo={m.team.logo} colour={m.team.colour} short={m.team.short} size={56} />
              <DepthWell m={m} style={{ flex: 1 }} />
              <DepthDisc logo={m.opponentLogo} colour={m.opponentColour} short={m.opponent} size={56} />
            </View>
            <DepthPlate m={m} />
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <Text style={{ color: '#7E92B4', fontSize: 8, fontWeight: '700', letterSpacing: 1.8, ...cond }}>BOWLING</Text>
              <BowlerAnim m={m} style={{ flex: 1 }}>
                <Text style={{ color: '#FFFFFF', fontSize: 13, fontWeight: '800', letterSpacing: 0.5, ...cond }} numberOfLines={1}>
                  {upper(m.bowler?.name ?? m.opponentName)}
                  {m.bowler ? <Text style={{ color: p.accent, fontWeight: '900' }}> {m.bowler.figures}</Text> : null}
                </Text>
              </BowlerAnim>
              <Balls m={m} size={18} glass />
            </View>
          </View>
        </LinearGradient>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8, marginTop: -6, paddingLeft: 10 }}>
          {m.batters.map((b) => (
            <BatterPill key={b.name} b={b} accent={p.accent} />
          ))}
          <View style={{ flex: 1 }} />
          <SideChips m={m} />
        </View>
      </View>
    );
  }
  return (
    <View style={{ paddingTop: 12, paddingHorizontal: 2 }}>
      <View style={{ position: 'relative' }}>
        <LinearGradient colors={[shadeHex(p.bg, 0.07), p.bg, shadeHex(p.bg, -0.05)]} start={{ x: 0, y: 0 }} end={{ x: 0, y: 1 }} style={{ borderRadius: 16, minHeight: 96, justifyContent: 'center', ...shadowDeep, overflow: 'hidden' }}>
          <BevelLines />
          <View style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 15, paddingLeft: 126, paddingRight: 126 }}>
            <DepthWell m={m} style={{ width: 292 }} />
            <DepthPlate m={m} grow />
            <View style={{ width: 226, gap: 2 }}>
              <Text style={{ color: '#7E92B4', fontSize: 8, fontWeight: '700', letterSpacing: 1.8, ...cond }}>BOWLING</Text>
              <BowlerAnim m={m} style={{ flexDirection: 'row', alignItems: 'baseline', gap: 10 }}>
                <Text style={{ color: '#FFFFFF', fontSize: 14.5, fontWeight: '800', letterSpacing: 0.5, flexShrink: 1, ...cond }} numberOfLines={1}>
                  {upper(m.bowler?.name ?? m.opponentName)}
                </Text>
                {m.bowler ? (
                  <Text style={{ color: p.accent, fontSize: 13, fontWeight: '900', marginLeft: 'auto', ...cond, ...TABULAR }}>{m.bowler.figures}</Text>
                ) : null}
              </BowlerAnim>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 3 }}>
                <Text style={{ color: '#7E92B4', fontSize: 8, fontWeight: '700', letterSpacing: 1.4, ...cond }}>THIS OVER</Text>
                <Balls m={m} size={19} glass />
              </View>
            </View>
          </View>
        </LinearGradient>
        <View style={{ position: 'absolute', left: 10, top: 0, bottom: 0, justifyContent: 'center' }}>
          <DepthDisc logo={m.team.logo} colour={m.team.colour} short={m.team.short} size={104} />
        </View>
        <View style={{ position: 'absolute', right: 10, top: 0, bottom: 0, justifyContent: 'center' }}>
          <DepthDisc logo={m.opponentLogo} colour={m.opponentColour} short={m.opponent} size={104} />
        </View>
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: -6, paddingLeft: 126, paddingRight: 4 }}>
        {m.batters.map((b) => (
          <BatterPill key={b.name} b={b} accent={p.accent} />
        ))}
        <View style={{ flex: 1 }} />
        <SideChips m={m} />
      </View>
    </View>
  );
}

/** The Glass Stack's score plate, lifted in front of the other plates: the team
 * disc and name over a huge score. On a flip the plate fills with the event
 * colour and the word rides inside it; the chrome edge stays. */
function GlassScorePlate({ m, style }: { m: ScoreModel; style?: StyleProp<ViewStyle> }) {
  const flip = useFlip();
  const overs = m.overs.split(' / ')[0] ?? m.overs;
  return (
    <LinearGradient
      colors={flip ? [shadeHex(flip.colour, 0.1), flip.colour, shadeHex(flip.colour, -0.07)] : ['rgba(31,47,80,0.97)', 'rgba(18,28,52,0.95)', 'rgba(13,21,40,0.93)']}
      start={{ x: 0, y: 0 }}
      end={{ x: 0, y: 1 }}
      style={[{ borderRadius: 14, borderWidth: 1, borderColor: 'rgba(255,255,255,0.3)', ...shadowDeep, overflow: 'hidden' }, style]}
    >
      <ChromeLine />
      {flip ? (
        <FlipMotion style={{ flex: 1, justifyContent: 'center', alignItems: 'center' }}>
          <Text style={{ color: readableOn(flip.colour), fontWeight: '900', fontStyle: 'italic', fontSize: 36, letterSpacing: 3, ...cond }} numberOfLines={1}>
            {flip.label}
          </Text>
        </FlipMotion>
      ) : (
        <View style={{ flex: 1, justifyContent: 'center', paddingHorizontal: 16, gap: 5 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 9 }}>
            <RingDisc logo={m.team.logo} colour={m.team.colour} short={m.team.short} size={34} />
            {/* The team name rides on a chip in its own colour, bold — the
                plate's anchor (FAISAL, 2026-12-09). The score below keeps
                its designed size. */}
            <View style={{ backgroundColor: broadcastColour(m.team.colour), borderRadius: 999, paddingHorizontal: 9, paddingVertical: 3, flexShrink: 1 }}>
              <Text style={{ color: readableOn(broadcastColour(m.team.colour)), fontSize: 14.5, fontWeight: '900', letterSpacing: 1, flexShrink: 1, ...cond }} numberOfLines={1}>
                {upper(m.team.name)}
              </Text>
            </View>
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'baseline' }}>
            <Text style={{ color: '#FFFFFF', fontSize: 37, fontWeight: '900', lineHeight: 39, ...cond, ...TABULAR }}>{slash(m.score)}</Text>
            <Text style={{ color: '#9FB0C9', fontSize: 13, fontWeight: '700', ...cond, ...TABULAR }}> {overs} ov</Text>
          </View>
        </View>
      )}
    </LinearGradient>
  );
}

/**
 * Glass Stack: three glass plates with air between them. A back plate peeks out
 * above the main plate; the main plate carries the batters, the bowler and the
 * fielding side; the score rides on its own smaller plate lifted in front of
 * both, higher and nearer than either. Every plate is edged with a chrome light
 * line and casts its own shadow, so the layers read even in a still frame. The
 * rates ride as glass pills underneath, as in Glass League.
 *
 * The plates sit at stepped shade levels — the name plate deep, the score
 * plate the saturated mid-navy in front — because FAISAL (2026-12-09) found
 * the two long plates reading as one colour and the stack going flat where
 * the names sit. The back plate keeps the SAME navy family as the name plate,
 * one modest step lighter and fainter: his correction on the first stepped
 * version was that a pale blue-grey back plate read as a NEW card pasted
 * behind, not as depth — the stack must read as one glass object receding,
 * its depth carried by the offset, the shadow it casts and its lit top edge,
 * not by a colour jump. The native painter and the web canvas match.
 */
function GlassStack({ m, narrow }: { m: ScoreModel; narrow: boolean }) {
  const p = m.palette;
  const win = useFactWindow(m.facts, 2);
  const oppState = m.opponentScore ? `${m.opponentScore} (${m.opponentOvers ?? ''})` : 'YET TO BAT';
  const pills = m.facts.length || m.strip.length || m.title;
  const pillRow = pills ? (
    <View style={{ flexDirection: 'row', gap: 8, marginTop: 9, alignItems: 'center', flexWrap: 'wrap' }}>
      <FactFade cycle={m.facts.length ? win.cycle : 'strip'} style={{ flexDirection: 'row', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        {(m.facts.length ? win.items.map((f) => f.text) : m.strip.slice(0, 2).map((s) => s.text)).map((t) => (
          <View key={t} style={{ backgroundColor: p.panel, borderRadius: 999, borderWidth: 1, borderColor: 'rgba(255,255,255,0.16)', paddingHorizontal: 10, paddingVertical: 3, ...shadow }}>
            <FactText text={t} light="#DCE6F5" size={12} />
          </View>
        ))}
      </FactFade>
      {m.title ? (
        <View style={{ marginLeft: 'auto', borderWidth: 1, borderColor: 'rgba(255,255,255,0.16)', borderRadius: 999, paddingHorizontal: 10, paddingVertical: 3 }}>
          <Text style={{ color: '#9FB0C9', fontSize: 11.5, fontWeight: '700', letterSpacing: 1, ...cond }}>{upper(m.title)}</Text>
        </View>
      ) : null}
    </View>
  ) : null;
  if (narrow) {
    return (
      <View style={{ paddingTop: 6, paddingHorizontal: 2 }}>
        <GlassScorePlate m={m} style={{ height: 92 }} />
        <LinearGradient colors={['rgba(13,20,40,0.95)', 'rgba(5,8,18,0.90)']} start={{ x: 0, y: 0 }} end={{ x: 0, y: 1 }} style={{ borderRadius: 16, borderWidth: 1, borderColor: 'rgba(255,255,255,0.26)', marginTop: -12, ...shadowDeep, overflow: 'hidden' }}>
          <ChromeLine />
          <BevelLines top="rgba(255,255,255,0)" bottom="rgba(0,0,0,0.45)" />
          <View style={{ padding: 12, paddingTop: 18, gap: 8 }}>
            {m.batters.map((b) => (
              <View key={b.name} style={{ flexDirection: 'row', alignItems: 'baseline', gap: 7 }}>
                <Text style={{ color: b.onStrike ? '#FFFFFF' : '#C7D2E4', fontSize: 16.5, fontWeight: b.onStrike ? '800' : '700', letterSpacing: 0.5, flexShrink: 1, ...cond }} numberOfLines={1}>
                  {upper(b.name)}
                  {b.onStrike ? <Text style={{ color: p.accent }}> *</Text> : null}
                </Text>
                <Text style={{ color: '#FFFFFF', fontSize: 17, fontWeight: '900', marginLeft: 'auto', ...cond, ...TABULAR }}>{b.runs}</Text>
                <Text style={{ color: '#93A6C4', fontSize: 12.5, fontWeight: '600', ...cond, ...TABULAR }}>({b.balls})</Text>
              </View>
            ))}
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <Text style={{ color: '#7E92B4', fontSize: 10, fontWeight: '700', letterSpacing: 1.8, ...cond }}>BOWLING</Text>
              <BowlerAnim m={m} style={{ flex: 1 }}>
                <Text style={{ color: '#FFFFFF', fontSize: 15.5, fontWeight: '800', letterSpacing: 0.5, ...cond }} numberOfLines={1}>
                  {upper(m.bowler?.name ?? m.opponentName)}
                  {m.bowler ? <Text style={{ color: p.accent, fontWeight: '900' }}> {m.bowler.figures}</Text> : null}
                </Text>
              </BowlerAnim>
              <Balls m={m} size={20} glass />
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 9 }}>
              <RingDisc logo={m.opponentLogo} colour={m.opponentColour} short={m.opponent} size={30} />
              <View style={{ backgroundColor: broadcastColour(m.opponentColour), borderRadius: 999, paddingHorizontal: 9, paddingVertical: 3, flexShrink: 1 }}>
                <Text style={{ color: readableOn(broadcastColour(m.opponentColour)), fontSize: 14, fontWeight: '900', letterSpacing: 1, flexShrink: 1, ...cond }} numberOfLines={1}>
                  {upper(m.opponentName)}
                </Text>
              </View>
              <Text style={{ color: '#7E92B4', fontSize: 12, fontWeight: '700', letterSpacing: 0.8, ...cond, ...TABULAR }}>{oppState}</Text>
            </View>
          </View>
        </LinearGradient>
        {pillRow}
      </View>
    );
  }
  return (
    <View style={{ paddingTop: 16, paddingHorizontal: 2 }}>
      <View style={{ position: 'relative', height: 120 }}>
        <LinearGradient colors={['rgba(43,61,102,0.55)', 'rgba(31,46,80,0.48)', 'rgba(24,36,66,0.42)']} start={{ x: 0, y: 0 }} end={{ x: 0, y: 1 }} style={{ position: 'absolute', left: 14, right: 14, top: 0, height: 88, borderRadius: 16, borderWidth: 1, borderColor: 'rgba(255,255,255,0.30)', ...shadowDeep, overflow: 'hidden' }}>
          <ChromeLine />
        </LinearGradient>
        <LinearGradient colors={['rgba(13,20,40,0.95)', 'rgba(5,8,18,0.90)']} start={{ x: 0, y: 0 }} end={{ x: 0, y: 1 }} style={{ position: 'absolute', left: 0, right: 0, top: 14, height: 96, borderRadius: 16, borderWidth: 1, borderColor: 'rgba(255,255,255,0.26)', ...shadowDeep, overflow: 'hidden' }}>
          <ChromeLine />
          <BevelLines top="rgba(255,255,255,0)" bottom="rgba(0,0,0,0.45)" />
          <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', paddingLeft: 254, paddingRight: 16 }}>
            <View style={{ flex: 1, gap: 4 }}>
              {m.batters.map((b) => (
                <View key={b.name} style={{ flexDirection: 'row', alignItems: 'baseline', gap: 7 }}>
                  <Text style={{ color: b.onStrike ? '#FFFFFF' : '#C7D2E4', fontSize: 16.5, fontWeight: b.onStrike ? '800' : '700', letterSpacing: 0.5, flexShrink: 1, ...cond }} numberOfLines={1}>
                    {upper(b.name)}
                    {b.onStrike ? <Text style={{ color: p.accent }}> *</Text> : null}
                  </Text>
                  <Text style={{ color: '#FFFFFF', fontSize: 17, fontWeight: '900', marginLeft: 'auto', ...cond, ...TABULAR }}>{b.runs}</Text>
                  <Text style={{ color: '#93A6C4', fontSize: 12.5, fontWeight: '600', ...cond, ...TABULAR }}>({b.balls})</Text>
                </View>
              ))}
            </View>
            <View style={{ marginLeft: 22, width: 208, gap: 2 }}>
              <Text style={{ color: '#7E92B4', fontSize: 10, fontWeight: '700', letterSpacing: 1.8, ...cond }}>BOWLING</Text>
              <BowlerAnim m={m} style={{ flexDirection: 'row', alignItems: 'baseline', gap: 10 }}>
                <Text style={{ color: '#FFFFFF', fontSize: 16.5, fontWeight: '800', letterSpacing: 0.5, flexShrink: 1, ...cond }} numberOfLines={1}>
                  {upper(m.bowler?.name ?? m.opponentName)}
                </Text>
                {m.bowler ? (
                  <Text style={{ color: p.accent, fontSize: 15.5, fontWeight: '900', marginLeft: 'auto', flexShrink: 0, ...cond, ...TABULAR }} numberOfLines={1}>{m.bowler.figures}</Text>
                ) : null}
              </BowlerAnim>
              <View style={{ marginTop: 3 }}>
                <Balls m={m} size={20} glass />
              </View>
            </View>
            <View style={{ marginLeft: 22, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <View style={{ alignItems: 'flex-end', gap: 3 }}>
                <View style={{ backgroundColor: broadcastColour(m.opponentColour), borderRadius: 999, paddingHorizontal: 9, paddingVertical: 3 }}>
                  <Text style={{ color: readableOn(broadcastColour(m.opponentColour)), fontSize: 14, fontWeight: '900', letterSpacing: 1, ...cond }} numberOfLines={1}>
                    {upper(m.opponentName)}
                  </Text>
                </View>
                <Text style={{ color: '#7E92B4', fontSize: 12, fontWeight: '700', letterSpacing: 0.8, ...cond, ...TABULAR }}>{oppState}</Text>
              </View>
              <RingDisc logo={m.opponentLogo} colour={m.opponentColour} short={m.opponent} size={44} />
            </View>
          </View>
        </LinearGradient>
        <GlassScorePlate m={m} style={{ position: 'absolute', left: 0, top: 2, width: 238, height: 114 }} />
      </View>
      {pillRow}
    </View>
  );
}

/**
 * A shield silhouette: a rounded-shouldered body over a point (the point is the
 * border trick — a coloured top border between two transparent ones). Children
 * ride in an overlay across the body, so a badge's face can be built on top.
 */
function ShieldShape({ width, height, stops, children }: { width: number; height: number; stops: [string, string, string]; children?: ReactNode }) {
  const topH = Math.round(height * 0.7);
  return (
    <View style={{ width, height, alignItems: 'center' }}>
      <LinearGradient
        colors={stops}
        start={{ x: 0, y: 0 }}
        end={{ x: 0, y: 1 }}
        style={{ width, height: topH, borderTopLeftRadius: width * 0.3, borderTopRightRadius: width * 0.3, borderBottomLeftRadius: width * 0.12, borderBottomRightRadius: width * 0.12 }}
      />
      <View
        style={{
          width: 0,
          height: 0,
          borderLeftWidth: width / 2,
          borderRightWidth: width / 2,
          borderTopWidth: height - topH,
          borderLeftColor: 'transparent',
          borderRightColor: 'transparent',
          borderTopColor: stops[2],
          marginTop: -1,
        }}
      />
      {children ? (
        <View style={{ position: 'absolute', top: 0, left: 0, right: 0, height: topH, alignItems: 'center', justifyContent: 'center' }}>{children}</View>
      ) : null}
    </View>
  );
}

/**
 * A Metal Shield badge: a steel-rimmed shield standing proud of the slab, its
 * face in the team's colour under the same light, the logo large on a white
 * plate (initials when there is none) and the short name beneath it.
 */
function ShieldBadge({ logo, colour, short, width, height, side, proud = true }: { logo: string | null; colour: string; short: string; width: number; height: number; side: 'left' | 'right'; proud?: boolean }) {
  const ink = readableOn(colour);
  const [failed, setFailed] = useState(false);
  const source = logo && !failed ? logoImageSource(logo) : undefined;
  return (
    <View
      style={
        proud
          ? { position: 'absolute', top: -11, ...(side === 'left' ? { left: 4 } : { right: 4 }), width, height, zIndex: 3, alignItems: 'center', ...shadowDeep }
          : { width, height, zIndex: 3, alignItems: 'center', ...shadowDeep }
      }
    >
      <ShieldShape width={width} height={height} stops={['#D7DEEB', '#98A1B3', '#5F6774']} />
      <View style={{ position: 'absolute', top: 6, alignItems: 'center' }}>
        <ShieldShape width={width - 13} height={height - 15} stops={[shadeHex(colour, 0.15), colour, shadeHex(colour, -0.08)]} />
      </View>
      <View style={{ position: 'absolute', top: 13, alignItems: 'center', gap: 2 }}>
        {source ? (
          <Image source={source} onError={() => setFailed(true)} style={{ width: width * 0.58, height: width * 0.58, borderRadius: 8, backgroundColor: '#FFFFFF' }} contentFit="contain" />
        ) : (
          <Text style={{ color: ink, fontSize: width * 0.3, fontWeight: '900', ...cond }}>{upper(short)}</Text>
        )}
        <Text style={{ color: ink, fontSize: 10, fontWeight: '800', letterSpacing: 0.8, ...cond }} numberOfLines={1}>
          {upper(short)}
        </Text>
      </View>
    </View>
  );
}

/**
 * Metal Shield: a brushed-steel slab — its faces are shades of the one steel —
 * with the batting side's colour inlaid as a stripe along the top, the score
 * engraved on a dark plate rimmed in steel (the shared recessed well, in this
 * palette), the batters standing on the metal, and shield badges in steel rims
 * closing both ends, taller than the slab. The rates ride as dark chips below.
 */
function MetalShield({ m, narrow }: { m: ScoreModel; narrow: boolean }) {
  const p = m.palette;
  const win = useFactWindow(m.facts, 3);
  const inlay = broadcastColour(m.team.colour);
  const factChips = m.facts.length || m.strip.length ? (
    <FactFade cycle={m.facts.length ? win.cycle : 'strip'} style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
      {(m.facts.length ? win.items.map((f) => f.text) : m.strip.slice(0, 3).map((s) => s.text)).map((t) => (
        <View key={t} style={{ backgroundColor: 'rgba(10,14,24,0.85)', borderRadius: 4, paddingHorizontal: 8, paddingVertical: 3 }}>
          <FactText text={t} />
        </View>
      ))}
    </FactFade>
  ) : null;
  if (narrow) {
    return (
      <View style={{ paddingTop: 12, paddingHorizontal: 2 }}>
        <LinearGradient colors={[shadeHex(p.bg, 0.14), p.bg, shadeHex(p.bg, -0.08)]} start={{ x: 0, y: 0 }} end={{ x: 0, y: 1 }} style={{ borderRadius: 14, ...shadowDeep, overflow: 'hidden' }}>
          <View style={{ position: 'absolute', top: 0, left: 92, right: 92, height: 5, backgroundColor: inlay, zIndex: 3 }} />
          <BevelLines />
          <View style={{ padding: 10, gap: 10 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <ShieldBadge logo={m.team.logo} colour={m.team.colour} short={m.team.short} width={62} height={88} side="left" proud={false} />
              <DepthWell m={m} style={{ flex: 1 }} />
              <ShieldBadge logo={m.opponentLogo} colour={m.opponentColour} short={m.opponent} width={62} height={88} side="right" proud={false} />
            </View>
            {m.batters.map((b) => (
              <View key={b.name} style={{ flexDirection: 'row', alignItems: 'baseline', gap: 7, paddingHorizontal: 4 }}>
                <Text style={{ color: b.onStrike ? '#FFFFFF' : '#C7D2E4', fontSize: 13.5, fontWeight: b.onStrike ? '800' : '700', letterSpacing: 0.5, flexShrink: 1, ...cond }} numberOfLines={1}>
                  {upper(b.name)}
                  {b.onStrike ? <Text style={{ color: p.accent }}> *</Text> : null}
                </Text>
                <Text style={{ color: '#FFFFFF', fontSize: 14, fontWeight: '900', marginLeft: 'auto', ...cond, ...TABULAR }}>{b.runs}</Text>
                <Text style={{ color: '#93A6C4', fontSize: 10.5, fontWeight: '600', ...cond, ...TABULAR }}>({b.balls})</Text>
              </View>
            ))}
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 4 }}>
              <Text style={{ color: '#8A94A6', fontSize: 8, fontWeight: '700', letterSpacing: 1.8, ...cond }}>BOWLING</Text>
              <BowlerAnim m={m} style={{ flex: 1 }}>
                <Text style={{ color: '#FFFFFF', fontSize: 13, fontWeight: '800', letterSpacing: 0.5, ...cond }} numberOfLines={1}>
                  {upper(m.bowler?.name ?? m.opponentName)}
                  {m.bowler ? <Text style={{ color: p.accent, fontWeight: '900' }}> {m.bowler.figures}</Text> : null}
                </Text>
              </BowlerAnim>
              <Balls m={m} size={18} glass />
            </View>
          </View>
        </LinearGradient>
        {factChips || m.banner ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 7, paddingLeft: 8 }}>
            {factChips}
            <View style={{ flex: 1 }} />
            <SideChips m={m} />
          </View>
        ) : null}
      </View>
    );
  }
  return (
    <View style={{ paddingTop: 12, paddingHorizontal: 2 }}>
      <View style={{ position: 'relative' }}>
        <LinearGradient colors={[shadeHex(p.bg, 0.14), p.bg, shadeHex(p.bg, -0.08)]} start={{ x: 0, y: 0 }} end={{ x: 0, y: 1 }} style={{ borderRadius: 14, minHeight: 98, justifyContent: 'center', ...shadowDeep, overflow: 'hidden' }}>
          <View style={{ position: 'absolute', top: 0, left: 122, right: 122, height: 5, backgroundColor: inlay, zIndex: 3 }} />
          <View style={{ position: 'absolute', top: 5, left: 122, right: 122, height: 1.5, backgroundColor: 'rgba(255,255,255,0.35)', zIndex: 3 }} />
          <BevelLines />
          <View style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 14, paddingLeft: 128, paddingRight: 128 }}>
            <View style={{ backgroundColor: shadeHex(p.bg, -0.14), padding: 3, borderRadius: 11, borderWidth: 1, borderColor: 'rgba(255,255,255,0.2)' }}>
              <DepthWell m={m} style={{ width: 284 }} />
              <View pointerEvents="none" style={{ position: 'absolute', top: 7, right: 7, width: 5, height: 5, borderRadius: 3, backgroundColor: 'rgba(255,255,255,0.35)', borderWidth: 1, borderColor: 'rgba(0,0,0,0.35)' }} />
              <View pointerEvents="none" style={{ position: 'absolute', bottom: 7, right: 7, width: 5, height: 5, borderRadius: 3, backgroundColor: 'rgba(255,255,255,0.35)', borderWidth: 1, borderColor: 'rgba(0,0,0,0.35)' }} />
            </View>
            <View style={{ flex: 1, marginHorizontal: 18, gap: 5 }}>
              {m.batters.map((b) => (
                <View key={b.name} style={{ flexDirection: 'row', alignItems: 'baseline', gap: 7 }}>
                  <Text style={{ color: b.onStrike ? '#FFFFFF' : '#C7D2E4', fontSize: 14, fontWeight: b.onStrike ? '800' : '700', letterSpacing: 0.5, flexShrink: 1, ...cond }} numberOfLines={1}>
                    {upper(b.name)}
                    {b.onStrike ? <Text style={{ color: p.accent }}> *</Text> : null}
                  </Text>
                  <Text style={{ color: '#FFFFFF', fontSize: 15, fontWeight: '900', marginLeft: 'auto', ...cond, ...TABULAR }}>{b.runs}</Text>
                  <Text style={{ color: '#93A6C4', fontSize: 11, fontWeight: '600', ...cond, ...TABULAR }}>({b.balls})</Text>
                </View>
              ))}
            </View>
            <View style={{ width: 224, gap: 2 }}>
              <Text style={{ color: '#8A94A6', fontSize: 8, fontWeight: '700', letterSpacing: 1.8, ...cond }}>BOWLING</Text>
              <BowlerAnim m={m} style={{ flexDirection: 'row', alignItems: 'baseline', gap: 10 }}>
                <Text style={{ color: '#FFFFFF', fontSize: 14.5, fontWeight: '800', letterSpacing: 0.5, flexShrink: 1, ...cond }} numberOfLines={1}>
                  {upper(m.bowler?.name ?? m.opponentName)}
                </Text>
                {m.bowler ? (
                  <Text style={{ color: p.accent, fontSize: 13, fontWeight: '900', marginLeft: 'auto', ...cond, ...TABULAR }}>{m.bowler.figures}</Text>
                ) : null}
              </BowlerAnim>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 3 }}>
                <Text style={{ color: '#8A94A6', fontSize: 8, fontWeight: '700', letterSpacing: 1.4, ...cond }}>THIS OVER</Text>
                <Balls m={m} size={19} glass />
              </View>
            </View>
          </View>
        </LinearGradient>
        <ShieldBadge logo={m.team.logo} colour={m.team.colour} short={m.team.short} width={90} height={120} side="left" />
        <ShieldBadge logo={m.opponentLogo} colour={m.opponentColour} short={m.opponent} width={90} height={120} side="right" />
      </View>
      {factChips || m.banner ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 7, paddingLeft: 128 }}>
          {factChips}
          <View style={{ flex: 1 }} />
          <SideChips m={m} />
        </View>
      ) : null}
    </View>
  );
}

/** A clay badge: a thick disc of the team's colour pressed INTO the slab — a
 * soft socket shade sits behind it, the face is lit from above and a gloss
 * pool is caught at its top, so it reads as moulded clay seated in the bar
 * rather than a badge pasted on it. The logo rides the face; without one the
 * initials do. */
function ClayDisc({ logo, colour, short, size }: { logo: string | null; colour: string; short: string; size: number }) {
  const c = broadcastColour(colour);
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <View pointerEvents="none" style={{ position: 'absolute', top: -5, left: -5, right: -5, bottom: -5, borderRadius: (size + 10) / 2, backgroundColor: 'rgba(0,0,0,0.20)' }} />
      <LinearGradient
        colors={[shadeHex(c, 0.24), c, shadeHex(c, -0.1)]}
        start={{ x: 0, y: 0 }}
        end={{ x: 0, y: 1 }}
        style={{ width: size, height: size, borderRadius: size / 2, alignItems: 'center', justifyContent: 'center', overflow: 'hidden', ...shadow }}
      >
        {logo ? (
          <TeamLogo logo={logo} colour={colour} short={short} size={Math.round(size * 0.74)} />
        ) : (
          <Text style={{ color: readableOn(c), fontWeight: '900', fontSize: size * 0.3, ...cond }}>{upper(short)}</Text>
        )}
        <View pointerEvents="none" style={{ position: 'absolute', top: size * 0.07, left: size * 0.2, width: size * 0.6, height: size * 0.26, borderRadius: size / 2, backgroundColor: 'rgba(255,255,255,0.30)' }} />
      </LinearGradient>
    </View>
  );
}

/**
 * The popped-out clay score panel: a raised lump in the batting team's full
 * colour standing proud of the slab on its own soft shadow. On a four / six /
 * wicket the panel fills with the event colour and the word rides the flip
 * inside it; the clay shading — the bright band along the top, the soft shade
 * along the foot — stays over the flip, so the panel stays clay. The score is
 * the biggest type in the 3D set: FAISAL asked for this design's text big.
 */
function ClayScorePanel({ m, style, big = true }: { m: ScoreModel; style?: StyleProp<ViewStyle>; big?: boolean }) {
  const flip = useFlip();
  const tc = broadcastColour(m.team.colour);
  const overs = m.overs.split(' / ')[0] ?? m.overs;
  const ink = flip ? readableOn(flip.colour) : readableOn(tc);
  return (
    <View style={[{ borderRadius: 26, ...shadowDeep }, style]}>
      <LinearGradient
        colors={flip ? [shadeHex(flip.colour, 0.14), flip.colour, shadeHex(flip.colour, -0.08)] : [shadeHex(tc, 0.13), tc, shadeHex(tc, -0.09)]}
        start={{ x: 0, y: 0 }}
        end={{ x: 0, y: 1 }}
        style={{ flex: 1, borderRadius: 26, overflow: 'hidden' }}
      >
        {flip ? (
          <FlipMotion style={{ flex: 1, justifyContent: 'center', paddingHorizontal: 20 }}>
            <Text style={{ color: ink, fontWeight: '900', fontStyle: 'italic', fontSize: big ? 42 : 33, letterSpacing: 2, ...cond }} numberOfLines={1}>
              {flip.label}
            </Text>
          </FlipMotion>
        ) : (
          <View style={{ flex: 1, justifyContent: 'center', paddingHorizontal: 20, gap: 2 }}>
            <Text style={{ color: ink, fontSize: 12.5, fontWeight: '900', letterSpacing: 2, opacity: 0.88, ...cond }} numberOfLines={1}>
              {upper(m.team.name)}
            </Text>
            <View style={{ flexDirection: 'row', alignItems: 'baseline' }}>
              <Text style={{ color: ink, fontSize: big ? 47 : 38, fontWeight: '900', lineHeight: big ? 50 : 41, ...cond, ...TABULAR }}>{slash(m.score)}</Text>
              <Text style={{ color: ink, fontSize: big ? 15.5 : 13, fontWeight: '800', opacity: 0.85, ...cond, ...TABULAR }}> {overs} ov</Text>
            </View>
          </View>
        )}
        <View pointerEvents="none" style={{ position: 'absolute', top: 5, left: 16, right: 16, height: 11, borderRadius: 999, backgroundColor: 'rgba(255,255,255,0.30)' }} />
        <LinearGradient colors={['rgba(0,0,0,0)', 'rgba(0,0,0,0.20)']} start={{ x: 0, y: 0 }} end={{ x: 0, y: 1 }} style={{ position: 'absolute', bottom: 0, left: 0, right: 0, height: 16 }} pointerEvents="none" />
      </LinearGradient>
    </View>
  );
}

/** A clay capsule: a plump pill of pastel clay in a team's colour — gradient
 * face stepping down the colour's light side, a bright band caught along the
 * top, its own soft shadow. It grows with its content; nothing inside it is
 * ever cut. */
function ClayCapsule({ colour, style, children }: { colour: string; style?: StyleProp<ViewStyle>; children?: ReactNode }) {
  const c = broadcastColour(colour);
  return (
    <View style={[{ borderRadius: 999, ...shadow }, style]}>
      <LinearGradient
        colors={[shadeHex(c, 0.4), shadeHex(c, 0.29), shadeHex(c, 0.19)]}
        start={{ x: 0, y: 0 }}
        end={{ x: 0, y: 1 }}
        style={{ borderRadius: 999, paddingHorizontal: 17, paddingVertical: 9, overflow: 'hidden' }}
      >
        {children}
        <View pointerEvents="none" style={{ position: 'absolute', top: 3, left: 16, right: 16, height: 5, borderRadius: 999, backgroundColor: 'rgba(255,255,255,0.40)' }} />
      </LinearGradient>
    </View>
  );
}

/**
 * Clay: a claymorphism bar — the replacement for the Prism FAISAL rejected
 * (2026-12-09), built to his word: a clay scoreboard with the text big. The
 * bar is one chunky, generously rounded clay slab in the batting team's
 * colour softened a pastel step, lit by a bright inner highlight along its
 * top edge and a soft deep shade along its foot. The team badges are thick
 * clay discs pressed into the slab's ends; the score rides a popped-out clay
 * panel in the full team colour at the left (the flip zone — the clay
 * shading stays over the flip); the facts ride the slab's face in big type;
 * the fielding side closes the right end. The batters and the bowler hang
 * below on clay capsules tucked under the slab, the facts' overflow and the
 * chase banner on small clay tablets beneath. No sharp corner anywhere, and
 * the type is a clear step up from the other 3D designs throughout. The
 * native painter and the web canvas draw the same construction.
 */
function Clay({ m, narrow }: { m: ScoreModel; narrow: boolean }) {
  const p = m.palette;
  const tc = broadcastColour(m.team.colour);
  const oc = broadcastColour(m.opponentColour);
  const slabInk = readableOn(shadeHex(tc, 0.27));
  const batInk = readableOn(shadeHex(tc, 0.28));
  const bowlInk = readableOn(shadeHex(oc, 0.28));
  const win = useFactWindow(m.facts, 2);
  const win1 = useFactWindow(m.facts, 1);
  const oppState = m.opponentScore ? `${m.opponentScore} (${m.opponentOvers ?? ''})` : 'YET TO BAT';
  const batterCapsules = m.batters.map((b) => (
    <ClayCapsule key={b.name} colour={m.team.colour}>
      <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
        <Text style={{ color: batInk, fontSize: 17, fontWeight: b.onStrike ? '900' : '800', letterSpacing: 0.5, ...cond }} numberOfLines={1}>
          {upper(b.name)}
          {b.onStrike ? <Text style={{ color: shadeHex(tc, -0.3) }}> *</Text> : null}
        </Text>
        <Text style={{ color: batInk, fontSize: 19, fontWeight: '900', ...cond, ...TABULAR }}>{b.runs}</Text>
        <Text style={{ color: batInk, fontSize: 12.5, fontWeight: '700', opacity: 0.62, ...cond, ...TABULAR }}>({b.balls})</Text>
      </View>
    </ClayCapsule>
  ));
  const bowlerCapsule = (
    <ClayCapsule colour={m.opponentColour}>
      <View style={{ gap: 3 }}>
        <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 10 }}>
          <Text style={{ color: bowlInk, fontSize: 10, fontWeight: '800', letterSpacing: 1.8, opacity: 0.7, ...cond }}>BOWLING</Text>
          <BowlerAnim m={m} style={{ flexDirection: 'row', alignItems: 'baseline', gap: 10 }}>
            <Text style={{ color: bowlInk, fontSize: 17, fontWeight: '900', letterSpacing: 0.5, ...cond }} numberOfLines={1}>
              {upper(m.bowler?.name ?? m.opponentName)}
            </Text>
            {m.bowler ? (
              <Text style={{ color: bowlInk, fontSize: 16, fontWeight: '900', ...cond, ...TABULAR }}>{m.bowler.figures}</Text>
            ) : null}
          </BowlerAnim>
        </View>
        <Balls m={m} size={20} />
      </View>
    </ClayCapsule>
  );
  const tablets = m.banner || (!m.facts.length && m.strip.length) ? (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 9, paddingLeft: 16 }}>
      {!m.facts.length && m.strip.length ? (
        <View style={{ flexDirection: 'row', gap: 7, flexWrap: 'wrap' }}>
          {m.strip.slice(0, 2).map((s) => (
            <View key={s.text} style={{ backgroundColor: p.panel, borderRadius: 12, paddingHorizontal: 11, paddingVertical: 5, borderTopWidth: 2, borderTopColor: 'rgba(255,255,255,0.25)', ...shadow }}>
              <FactText text={s.text} light="#E9E2FA" size={13} />
            </View>
          ))}
        </View>
      ) : null}
      <View style={{ flex: 1 }} />
      {m.banner ? (
        <View style={{ backgroundColor: p.accent, borderRadius: 12, paddingHorizontal: 11, paddingVertical: 5, borderTopWidth: 2, borderTopColor: 'rgba(255,255,255,0.40)', ...shadow }}>
          <Text style={{ color: readableOn(p.accent), fontSize: 12.5, fontWeight: '900', letterSpacing: 0.6, ...cond }}>{upper(m.banner)}</Text>
        </View>
      ) : null}
    </View>
  ) : null;
  if (narrow) {
    return (
      <View style={{ paddingTop: 14, paddingHorizontal: 2 }}>
        <View style={{ position: 'relative' }}>
          <LinearGradient colors={[shadeHex(tc, 0.37), shadeHex(tc, 0.28), shadeHex(tc, 0.18)]} start={{ x: 0, y: 0 }} end={{ x: 0, y: 1 }} style={{ position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, borderRadius: 28, ...shadowDeep, overflow: 'hidden' }}>
            <View pointerEvents="none" style={{ position: 'absolute', top: 4, left: 18, right: 18, height: 11, borderRadius: 999, backgroundColor: 'rgba(255,255,255,0.32)' }} />
            <LinearGradient colors={['rgba(0,0,0,0)', 'rgba(0,0,0,0.17)']} start={{ x: 0, y: 0 }} end={{ x: 0, y: 1 }} style={{ position: 'absolute', bottom: 0, left: 0, right: 0, height: 16 }} pointerEvents="none" />
          </LinearGradient>
          <View style={{ padding: 14, gap: 12 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <ClayDisc logo={m.team.logo} colour={m.team.colour} short={m.team.short} size={64} />
              <ClayScorePanel m={m} big={false} style={{ flex: 1, height: 108 }} />
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <View style={{ flex: 1, gap: 3 }}>
                {m.title ? (
                  <Text style={{ color: slabInk, fontSize: 10.5, fontWeight: '900', letterSpacing: 1.8, opacity: 0.8, ...cond }} numberOfLines={1}>
                    {upper(m.title)}
                  </Text>
                ) : null}
                {m.facts.length ? (
                  <FactFade cycle={win1.cycle}>
                    <Text style={{ color: slabInk, fontSize: 14.5, fontWeight: '800', ...cond, ...TABULAR }} numberOfLines={1}>
                      {win1.items[0]?.text}
                    </Text>
                  </FactFade>
                ) : (
                  <Text style={{ color: slabInk, fontSize: 13.5, fontWeight: '800', ...cond, ...TABULAR }} numberOfLines={1}>
                    {m.strip[0]?.text ?? ''}
                  </Text>
                )}
              </View>
              <View style={{ alignItems: 'flex-end', gap: 2 }}>
                <Text style={{ color: slabInk, fontSize: 14, fontWeight: '900', letterSpacing: 0.5, ...cond }} numberOfLines={1}>
                  {upper(m.opponentName)}
                </Text>
                <Text style={{ color: slabInk, fontSize: 11.5, fontWeight: '700', opacity: 0.78, ...cond, ...TABULAR }}>{oppState}</Text>
              </View>
              <ClayDisc logo={m.opponentLogo} colour={m.opponentColour} short={m.opponent} size={52} />
            </View>
          </View>
        </View>
        <View style={{ gap: 9, marginTop: -8, paddingLeft: 12 }}>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 9 }}>{batterCapsules}</View>
          <View style={{ alignSelf: 'flex-start' }}>{bowlerCapsule}</View>
        </View>
        {tablets}
      </View>
    );
  }
  return (
    <View style={{ paddingTop: 16, paddingHorizontal: 2 }}>
      <View style={{ position: 'relative', height: 150 }}>
        <LinearGradient colors={[shadeHex(tc, 0.37), shadeHex(tc, 0.28), shadeHex(tc, 0.18)]} start={{ x: 0, y: 0 }} end={{ x: 0, y: 1 }} style={{ position: 'absolute', top: 23, bottom: 23, left: 0, right: 0, borderRadius: 30, ...shadowDeep, overflow: 'hidden' }}>
          <View pointerEvents="none" style={{ position: 'absolute', top: 4, left: 20, right: 20, height: 12, borderRadius: 999, backgroundColor: 'rgba(255,255,255,0.32)' }} />
          <LinearGradient colors={['rgba(0,0,0,0)', 'rgba(0,0,0,0.17)']} start={{ x: 0, y: 0 }} end={{ x: 0, y: 1 }} style={{ position: 'absolute', bottom: 0, left: 0, right: 0, height: 18 }} pointerEvents="none" />
        </LinearGradient>
        <View style={{ flexDirection: 'row', alignItems: 'center', height: '100%', paddingHorizontal: 16 }}>
          <ClayDisc logo={m.team.logo} colour={m.team.colour} short={m.team.short} size={106} />
          <ClayScorePanel m={m} style={{ width: 302, height: 134, marginLeft: 16 }} />
          <View style={{ flex: 1, marginLeft: 20, gap: 4 }}>
            {m.title ? (
              <Text style={{ color: slabInk, fontSize: 11.5, fontWeight: '900', letterSpacing: 2, opacity: 0.8, ...cond }} numberOfLines={1}>
                {upper(m.title)}
              </Text>
            ) : null}
            {m.facts.length ? (
              <FactFade cycle={win.cycle}>
                <View style={{ gap: 3 }}>
                  {win.items.map((f) => (
                    <Text key={f.key} style={{ color: slabInk, fontSize: 16.5, fontWeight: '800', ...cond, ...TABULAR }} numberOfLines={1}>
                      {f.text}
                    </Text>
                  ))}
                </View>
              </FactFade>
            ) : (
              <Text style={{ color: slabInk, fontSize: 15, fontWeight: '800', ...cond, ...TABULAR }} numberOfLines={1}>
                {m.strip[0]?.text ?? ''}
              </Text>
            )}
          </View>
          <View style={{ alignItems: 'flex-end', gap: 3, marginRight: 16, maxWidth: 200 }}>
            <Text style={{ color: slabInk, fontSize: 15.5, fontWeight: '900', letterSpacing: 0.5, textAlign: 'right', ...cond }} numberOfLines={1}>
              {upper(m.opponentName)}
            </Text>
            <Text style={{ color: slabInk, fontSize: 12.5, fontWeight: '700', opacity: 0.78, ...cond, ...TABULAR }}>{oppState}</Text>
          </View>
          <ClayDisc logo={m.opponentLogo} colour={m.opponentColour} short={m.opponent} size={84} />
        </View>
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 10, marginTop: -14, paddingLeft: 148, paddingRight: 4 }}>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10, flex: 1 }}>{batterCapsules}</View>
        {bowlerCapsule}
      </View>
      {tablets}
    </View>
  );
}

/** One slanted segment of the Angle Steps bar: a gradient parallelogram (the slant
 * is the background's, the content stands straight, as in the Angled design) with
 * its own shadow and a lit top edge. The parallelogram spans exactly its own box:
 * with the row's gap, every joint is the same small clean gap at every height —
 * FAISAL's pencil marks (2026-12-09) showed the old ±9 overhang riding each
 * segment over its neighbour by ~12px at every joint. */
function StepSeg({ stops, style, children, pad = 16 }: { stops: [string, string, string]; style?: StyleProp<ViewStyle>; children?: ReactNode; pad?: number }) {
  return (
    <View style={[{ position: 'relative' }, style]}>
      <LinearGradient
        colors={stops}
        start={{ x: 0, y: 0 }}
        end={{ x: 0, y: 1 }}
        style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, transform: [{ skewX: '-12deg' }], ...shadow }}
      />
      <View pointerEvents="none" style={{ position: 'absolute', top: 0, left: 2, right: 2, height: 2, backgroundColor: 'rgba(255,255,255,0.25)' }} />
      <View style={{ flex: 1, justifyContent: 'center', paddingHorizontal: pad }}>{children}</View>
    </View>
  );
}

/**
 * Angle Steps: four slanted segments laid over a receding back plate, each
 * segment stepped a little lower than the one before it and throwing its own
 * shadow onto the next — panels stacked in depth, in the sport-broadcast
 * slant. FAISAL (2026-12-09) had the staircase tightened into a close cascade:
 * the first step down is small (4), the rest smaller still (2, 2). His pencil
 * marks on the demo then fixed the joints: no segment rides over its neighbour
 * — each butts against the next with the same small clean gap — and the back
 * plate shifts right so it peeps out at the right end as it does at the start.
 * The native painter and the web canvas carry the same geometry. The badge block leads in the team's colour; the score
 * segment is the lightest step and the flip zone; the rates ride as chips
 * underneath.
 */
function AngleSteps({ m, narrow }: { m: ScoreModel; narrow: boolean }) {
  const p = m.palette;
  const flip = useFlip();
  const win = useFactWindow(m.facts, 3);
  const overs = m.overs.split(' / ')[0] ?? m.overs;
  const scoreStops: [string, string, string] = flip
    ? [shadeHex(flip.colour, 0.1), flip.colour, shadeHex(flip.colour, -0.07)]
    : [shadeHex(p.panel, 0.12), p.panel, shadeHex(p.panel, -0.05)];
  const scoreContent = flip ? (
    <FlipMotion style={{ justifyContent: 'center' }}>
      <Text style={{ color: readableOn(flip.colour), fontWeight: '900', fontStyle: 'italic', fontSize: 27, letterSpacing: 2, ...cond }} numberOfLines={1}>
        {flip.label}
      </Text>
    </FlipMotion>
  ) : (
    <>
      <Text style={{ color: p.muted, fontSize: 10, fontWeight: '800', letterSpacing: 1.8, ...cond }} numberOfLines={1}>
        {upper(m.team.name)}
      </Text>
      <View style={{ flexDirection: 'row', alignItems: 'baseline' }}>
        <Text style={{ color: p.text, fontSize: 30, fontWeight: '900', lineHeight: 33, ...cond, ...TABULAR }}>{slash(m.score)}</Text>
        <Text style={{ color: p.muted, fontSize: 12, fontWeight: '700', ...cond, ...TABULAR }}> {overs} ov</Text>
      </View>
    </>
  );
  const batters = (size: number) => (
    <>
      {m.batters.map((b) => (
        <View key={b.name} style={{ flexDirection: 'row', alignItems: 'baseline', gap: 7 }}>
          <Text style={{ color: b.onStrike ? '#FFFFFF' : '#C7D2E4', fontSize: size, fontWeight: b.onStrike ? '800' : '700', letterSpacing: 0.5, flexShrink: 1, ...cond }} numberOfLines={1}>
            {upper(b.name)}
            {b.onStrike ? <Text style={{ color: p.accent }}> *</Text> : null}
          </Text>
          <Text style={{ color: '#FFFFFF', fontSize: size + 0.5, fontWeight: '900', marginLeft: 'auto', ...cond, ...TABULAR }}>{b.runs}</Text>
          <Text style={{ color: '#93A6C4', fontSize: size - 3, fontWeight: '600', ...cond, ...TABULAR }}>({b.balls})</Text>
        </View>
      ))}
    </>
  );
  const bowlerBlock = (w?: number) => (
    <View style={{ width: w, gap: 2 }}>
      <Text style={{ color: p.muted, fontSize: 8, fontWeight: '700', letterSpacing: 1.8, ...cond }}>BOWLING</Text>
      <BowlerAnim m={m} style={{ flexDirection: 'row', alignItems: 'baseline', gap: 10 }}>
        <Text style={{ color: '#FFFFFF', fontSize: 13.5, fontWeight: '800', letterSpacing: 0.5, flexShrink: 1, ...cond }} numberOfLines={1}>
          {upper(m.bowler?.name ?? m.opponentName)}
        </Text>
        {m.bowler ? (
          <Text style={{ color: p.accent, fontSize: 12.5, fontWeight: '900', marginLeft: 'auto', ...cond, ...TABULAR }}>{m.bowler.figures}</Text>
        ) : null}
      </BowlerAnim>
      <View style={{ marginTop: 3 }}>
        <Balls m={m} size={18} glass />
      </View>
    </View>
  );
  const factRow = m.facts.length || m.strip.length || m.banner ? (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 9, paddingLeft: 16 }}>
      {m.facts.length || m.strip.length ? (
        <FactFade cycle={m.facts.length ? win.cycle : 'strip'} style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
          {(m.facts.length ? win.items.map((f) => f.text) : m.strip.slice(0, 3).map((s) => s.text)).map((t) => (
            <View key={t} style={{ backgroundColor: p.panel, borderRadius: 4, paddingHorizontal: 8, paddingVertical: 3 }}>
              <FactText text={t} />
            </View>
          ))}
        </FactFade>
      ) : null}
      <View style={{ flex: 1 }} />
      <SideChips m={m} />
    </View>
  ) : null;
  if (narrow) {
    return (
      <View style={{ paddingTop: 10, paddingHorizontal: 2 }}>
        <View style={{ flexDirection: 'row', gap: 6, height: 84 }}>
          <StepSeg stops={[shadeHex(m.team.colour, 0.13), m.team.colour, shadeHex(m.team.colour, -0.06)]} style={{ width: 92 }} pad={8}>
            <View style={{ alignItems: 'center', gap: 3 }}>
              <TeamLogo logo={m.team.logo} colour={m.team.colour} short={m.team.short} size={38} />
              <Text style={{ color: m.team.text, fontSize: 11.5, fontWeight: '900', letterSpacing: 1, ...cond }}>{upper(m.team.short)}</Text>
            </View>
          </StepSeg>
          <StepSeg stops={scoreStops} style={{ flex: 1, marginTop: 4 }} pad={12}>
            {scoreContent}
          </StepSeg>
        </View>
        <View style={{ flexDirection: 'row', gap: 6, height: 84, marginTop: 6 }}>
          <StepSeg stops={[shadeHex(p.bg, 0.1), p.bg, shadeHex(p.bg, -0.05)]} style={{ flex: 1.2 }} pad={12}>
            <View style={{ gap: 4 }}>{batters(13)}</View>
          </StepSeg>
          <StepSeg stops={[shadeHex(p.panel, 0.08), p.panel, shadeHex(p.panel, -0.05)]} style={{ flex: 1, marginTop: 2 }} pad={12}>
            {bowlerBlock()}
          </StepSeg>
        </View>
        {factRow}
      </View>
    );
  }
  return (
    <View style={{ paddingTop: 12, paddingHorizontal: 2 }}>
      <View style={{ position: 'relative' }}>
        <View style={{ position: 'absolute', left: 30, top: 0, right: 16, height: 88, backgroundColor: shadeHex(p.bg, -0.04), borderRadius: 6, transform: [{ skewX: '-12deg' }], opacity: 0.85 }} />
        <View style={{ flexDirection: 'row', gap: 6, paddingTop: 6, height: 112 }}>
          <StepSeg stops={[shadeHex(m.team.colour, 0.13), m.team.colour, shadeHex(m.team.colour, -0.06)]} style={{ width: 106, height: 88 }} pad={10}>
            <View style={{ alignItems: 'center', gap: 3 }}>
              <TeamLogo logo={m.team.logo} colour={m.team.colour} short={m.team.short} size={42} />
              <Text style={{ color: m.team.text, fontSize: 12.5, fontWeight: '900', letterSpacing: 1, ...cond }}>{upper(m.team.short)}</Text>
            </View>
          </StepSeg>
          <StepSeg stops={scoreStops} style={{ flex: 1.05, height: 88, marginTop: 4 }} pad={16}>
            {scoreContent}
          </StepSeg>
          <StepSeg stops={[shadeHex(p.bg, 0.1), p.bg, shadeHex(p.bg, -0.05)]} style={{ flex: 1.3, height: 88, marginTop: 6 }} pad={16}>
            <View style={{ gap: 5 }}>{batters(13.5)}</View>
          </StepSeg>
          <StepSeg stops={[shadeHex(p.panel, 0.08), p.panel, shadeHex(p.panel, -0.05)]} style={{ width: 240, height: 88, marginTop: 8 }} pad={16}>
            {bowlerBlock()}
          </StepSeg>
        </View>
      </View>
      {factRow}
    </View>
  );
}

/* ---------------------------------------------------------------------------------------------
 * Designs 31–35 (2026-12-09, from FAISAL's reference photos). Team colours drive
 * every one of them; the photos' fixed colours never do. The score zone of each
 * flips on a four / six / wicket — except Proud, where a four / six scrolls a
 * band underneath the card instead and only a wicket flips the plate.
 * ------------------------------------------------------------------------------------------- */

/** The chase line for the TARGET / NEED zones: the equation while chasing, the
 * run rate in the first innings (the PSL bar's rule, kept here too). */
const chaseLine = (m: ScoreModel): { label: string; value: string } =>
  m.target != null
    ? { label: 'TARGET', value: String(m.target) }
    : { label: 'CRR', value: m.crr ?? '—' };

/** The gold equation line: "NEED 30 OFF 70" while chasing, the run rate first. */
const needText = (m: ScoreModel): string => (m.banner ? upper(m.banner) : m.crr ? `RUN RATE ${m.crr}` : '');

/** One wave divider between two zones: an S-curve — the right zone's colour
 * sweeps into the left at the top, the left zone's colour answers at the
 * bottom. `from` is the left zone's colour, `to` the right zone's; `mirror`
 * flips the curve for the divider on the right of the centre plate. */
function Wave({ from, to, height, mirror = false }: { from: string; to: string; height: number; mirror?: boolean }) {
  const h = height;
  const d = mirror
    ? `M28 0 C 4 ${0.3 * h} 30 ${0.7 * h} 6 ${h} L 34 ${h} L 34 0 Z`
    : `M6 0 C 30 ${0.3 * h} 4 ${0.7 * h} 28 ${h} L 34 ${h} L 34 0 Z`;
  return (
    <View style={{ width: 34, height, backgroundColor: from }}>
      <Svg width={34} height={h} viewBox={`0 0 34 ${h}`}>
        <Path d={d} fill={to} />
      </Svg>
    </View>
  );
}

/**
 * Waves: batters on the batting side's colour left, a white centre plate with
 * the team and the big score, overs and run rate, the bowler on the bowling
 * side's colour right — the zones parted by wave curves, not straight cuts.
 * The centre plate is the flip zone.
 */
function Waves({ m, narrow }: { m: ScoreModel; narrow: boolean }) {
  const flip = useFlip();
  const overs = m.overs.split(' / ')[0] ?? m.overs;
  const bat = broadcastColour(m.team.colour);
  const bowl = broadcastColour(m.opponentColour);
  const batInk = readableOn(bat);
  const bowlInk = readableOn(bowl);
  const H = 92;
  const batterRows = (ink: string, sub: string, size: number) => (
    <View style={{ gap: 5, justifyContent: 'center', flex: 1 }}>
      {m.batters.map((b) => (
        <View key={b.name} style={{ flexDirection: 'row', alignItems: 'baseline', gap: 7 }}>
          <View style={{ width: 3, height: size * 1.05, backgroundColor: b.onStrike ? m.palette.accent : 'transparent', borderRadius: 2, alignSelf: 'center' }} />
          <Text style={{ color: ink, fontSize: size, fontWeight: b.onStrike ? '800' : '600', letterSpacing: 0.5, flexShrink: 1, ...cond }} numberOfLines={1}>
            {upper(b.name)}
            {b.onStrike ? <Text style={{ color: m.palette.accent }}> *</Text> : null}
          </Text>
          <Text style={{ color: ink, fontSize: size + 1, fontWeight: '900', marginLeft: 'auto', ...cond, ...TABULAR }}>{b.runs}</Text>
          <Text style={{ color: sub, fontSize: size - 2.5, fontWeight: '600', ...cond, ...TABULAR }}>({b.balls})</Text>
        </View>
      ))}
    </View>
  );
  const plate = (
    <View style={{ flex: 1, backgroundColor: flip ? flip.colour : '#FFFFFF', alignItems: 'center', justifyContent: 'center', paddingVertical: 6 }}>
      {flip ? (
        <FlipMotion>
          <Text style={{ color: readableOn(flip.colour), fontWeight: '900', fontStyle: 'italic', fontSize: 30, letterSpacing: 3, ...cond }} numberOfLines={1}>
            {flip.label}
          </Text>
        </FlipMotion>
      ) : (
        <>
          <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
            <Text style={{ color: bat, fontSize: 13, fontWeight: '900', letterSpacing: 1.5, ...cond }}>{upper(m.team.short)}</Text>
            <Text style={{ color: '#111318', fontSize: 33, fontWeight: '900', lineHeight: 36, ...cond, ...TABULAR }}>{slash(m.score)}</Text>
            <Text style={{ color: '#5D6675', fontSize: 13, fontWeight: '700', ...cond, ...TABULAR }}>{overs} / {m.overs.split(' / ')[1] ?? ''}</Text>
          </View>
          <Text style={{ color: '#5D6675', fontSize: 11.5, fontWeight: '800', letterSpacing: 1.8, ...cond }}>
            RUN RATE <Text style={{ color: '#111318' }}>{m.crr ?? '—'}</Text>
          </Text>
        </>
      )}
    </View>
  );
  const bowlerZone = (ink: string, width: number | string = 296) => (
    <View style={{ width, backgroundColor: bowl, paddingHorizontal: 16, paddingVertical: 8, gap: 2, justifyContent: 'center' }}>
      <Text style={{ color: ink, fontSize: 8.5, fontWeight: '700', letterSpacing: 2, opacity: 0.75, ...cond }}>BOWLER</Text>
      <BowlerAnim m={m} style={{ flexDirection: 'row', alignItems: 'baseline', gap: 9 }}>
        <Text style={{ color: ink, fontSize: 14.5, fontWeight: '800', letterSpacing: 0.5, flexShrink: 1, ...cond }} numberOfLines={1}>
          {upper(m.bowler?.name ?? m.opponentName)}
        </Text>
        {m.bowler ? (
          <Text style={{ color: m.palette.accent, fontSize: 13.5, fontWeight: '900', marginLeft: 'auto', ...cond, ...TABULAR }}>{m.bowler.figures}</Text>
        ) : null}
      </BowlerAnim>
      <View style={{ marginTop: 2 }}>
        <Balls m={m} size={18} />
      </View>
    </View>
  );
  if (narrow) {
    return (
      <View style={{ gap: 6 }}>
        <View style={{ flexDirection: 'row', height: H, borderRadius: 10, overflow: 'hidden', ...shadow }}>
          <View style={{ flex: 1, backgroundColor: bat, paddingHorizontal: 12, paddingVertical: 8 }}>{batterRows(batInk, 'rgba(255,255,255,0.65)', 13)}</View>
          <Wave from={bat} to="#FFFFFF" height={H} />
          <View style={{ flex: 1.1 }}>{plate}</View>
        </View>
        <View style={{ flexDirection: 'row', height: 72, borderRadius: 10, overflow: 'hidden', ...shadow }}>
          <View style={{ flex: 1 }}>{bowlerZone(bowlInk, '100%')}</View>
        </View>
      </View>
    );
  }
  return (
    <View style={{ flexDirection: 'row', height: H, borderRadius: 10, overflow: 'hidden', ...shadow }}>
      <View style={{ width: 296, backgroundColor: bat, paddingHorizontal: 16, paddingVertical: 8 }}>{batterRows(batInk, 'rgba(255,255,255,0.65)', 14)}</View>
      <Wave from={bat} to="#FFFFFF" height={H} />
      {plate}
      <Wave from="#FFFFFF" to={bowl} height={H} mirror />
      {bowlerZone(bowlInk)}
    </View>
  );
}

/**
 * Versus: a split bar — the batting side's colour left with the team, the big
 * score, "v opponent" and the overs plus both batters; a black TARGET block
 * in the centre; the bowling side's colour right with the bowler and
 * this-over boxes. The left block's score is the flip zone.
 */
function Versus({ m, narrow }: { m: ScoreModel; narrow: boolean }) {
  const flip = useFlip();
  const overs = m.overs.split(' / ')[0] ?? m.overs;
  const bat = broadcastColour(m.team.colour);
  const bowl = broadcastColour(m.opponentColour);
  const batInk = readableOn(bat);
  const bowlInk = readableOn(bowl);
  const line = chaseLine(m);
  const scoreZone = flip ? (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: flip.colour }}>
      <FlipMotion>
        <Text style={{ color: readableOn(flip.colour), fontWeight: '900', fontStyle: 'italic', fontSize: 30, letterSpacing: 3, ...cond }} numberOfLines={1}>
          {flip.label}
        </Text>
      </FlipMotion>
    </View>
  ) : (
    <View style={{ justifyContent: 'center', gap: 1 }}>
      <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
        <Text style={{ color: batInk, fontSize: 15, fontWeight: '900', letterSpacing: 1, ...cond }}>{upper(m.team.short)}</Text>
        <Text style={{ color: batInk, fontSize: 31, fontWeight: '900', lineHeight: 34, ...cond, ...TABULAR }}>{slash(m.score)}</Text>
      </View>
      <Text style={{ color: batInk, fontSize: 12, fontWeight: '700', letterSpacing: 0.6, opacity: 0.85, ...cond, ...TABULAR }}>
        v {upper(m.opponent)} · {overs} ov
      </Text>
    </View>
  );
  const batters = (
    <View style={{ flex: 1, gap: 5, justifyContent: 'center', paddingLeft: 16, borderLeftWidth: 1.5, borderLeftColor: 'rgba(255,255,255,0.25)' }}>
      {m.batters.map((b) => (
        <View key={b.name} style={{ flexDirection: 'row', alignItems: 'baseline', gap: 7 }}>
          <Text style={{ color: b.onStrike ? m.palette.accent : 'transparent', fontSize: 12, fontWeight: '900', ...cond }}>▶</Text>
          <Text style={{ color: batInk, fontSize: 13.5, fontWeight: b.onStrike ? '800' : '600', letterSpacing: 0.5, flexShrink: 1, ...cond }} numberOfLines={1}>
            {upper(b.name)}
          </Text>
          <Text style={{ color: batInk, fontSize: 14, fontWeight: '900', marginLeft: 'auto', ...cond, ...TABULAR }}>{b.runs}</Text>
          <Text style={{ color: 'rgba(255,255,255,0.65)', fontSize: 11, fontWeight: '600', ...cond, ...TABULAR }}>({b.balls})</Text>
        </View>
      ))}
    </View>
  );
  const targetBlock = (
    <View style={{ width: 148, backgroundColor: m.palette.bg, alignItems: 'center', justifyContent: 'center', gap: 1 }}>
      <Text style={{ color: m.palette.accent, fontSize: 10, fontWeight: '900', letterSpacing: 2.5, ...cond }}>{line.label}</Text>
      <Text style={{ color: '#FFFFFF', fontSize: 30, fontWeight: '900', lineHeight: 33, ...cond, ...TABULAR }}>{line.value}</Text>
    </View>
  );
  const bowlerBlock = (
    <View style={{ flex: 1, backgroundColor: bowl, paddingHorizontal: 16, paddingVertical: 8, gap: 3, justifyContent: 'center' }}>
      <BowlerAnim m={m} style={{ flexDirection: 'row', alignItems: 'baseline', gap: 9 }}>
        <Text style={{ color: bowlInk, fontSize: 14.5, fontWeight: '800', letterSpacing: 0.5, flexShrink: 1, ...cond }} numberOfLines={1}>
          {upper(m.bowler?.name ?? m.opponentName)}
        </Text>
        {m.bowler ? (
          <Text style={{ color: m.palette.accent, fontSize: 13.5, fontWeight: '900', marginLeft: 'auto', ...cond, ...TABULAR }}>{m.bowler.figures}</Text>
        ) : null}
      </BowlerAnim>
      <PslOverBoxes m={m} size={19} />
    </View>
  );
  if (narrow) {
    return (
      <View style={{ gap: 6 }}>
        <View style={{ flexDirection: 'row', height: 84, borderRadius: 6, overflow: 'hidden', ...shadow }}>
          <View style={{ flex: 1.4, backgroundColor: flip ? flip.colour : bat, flexDirection: 'row', paddingHorizontal: 14, gap: 12, alignItems: 'center' }}>
            {scoreZone}
            {batters}
          </View>
          {targetBlock}
        </View>
        <View style={{ height: 68, borderRadius: 6, overflow: 'hidden', ...shadow }}>{bowlerBlock}</View>
      </View>
    );
  }
  return (
    <View style={{ flexDirection: 'row', height: 92, borderRadius: 6, overflow: 'hidden', ...shadow }}>
      <View style={{ flex: 1.25, backgroundColor: flip ? flip.colour : bat, flexDirection: 'row', paddingHorizontal: 16, gap: 12, alignItems: 'center' }}>
        {scoreZone}
        {batters}
      </View>
      {targetBlock}
      {bowlerBlock}
    </View>
  );
}

/**
 * Card Stack, FAISAL's layout: one long card on top with the teams, the big
 * score and the total overs; below it two cards for the two players; on the
 * right one long card with the bowler's name and figures; below that This
 * Over; below everything a centre dark strip with RUN RATE. The cards sit in
 * the batting side's colour; the strip stays dark. The top card's score is
 * the flip zone.
 */
function CardStack({ m, narrow }: { m: ScoreModel; narrow: boolean }) {
  const flip = useFlip();
  const overs = m.overs.split(' / ')[0] ?? m.overs;
  const total = m.overs.split(' / ')[1] ?? '';
  const bat = broadcastColour(m.team.colour);
  const ink = readableOn(bat);
  const sub = 'rgba(255,255,255,0.65)';
  const card = { backgroundColor: bat, borderRadius: 8, ...shadow } as const;
  const batterCard = (b: ScoreModel['batters'][number]) => (
    <View key={b.name} style={[{ flex: 1, paddingHorizontal: 14, paddingVertical: 8, justifyContent: 'center', gap: 1 }, card]}>
      <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 7 }}>
        <Text style={{ color: ink, fontSize: 13.5, fontWeight: b.onStrike ? '800' : '600', letterSpacing: 0.5, flexShrink: 1, ...cond }} numberOfLines={1}>
          {upper(b.name)}
          {b.onStrike ? <Text style={{ color: m.palette.accent }}> *</Text> : null}
        </Text>
        <Text style={{ color: ink, fontSize: 16, fontWeight: '900', marginLeft: 'auto', ...cond, ...TABULAR }}>{b.runs}</Text>
        <Text style={{ color: sub, fontSize: 11.5, fontWeight: '600', ...cond, ...TABULAR }}>({b.balls})</Text>
      </View>
      <Text style={{ color: sub, fontSize: 9, fontWeight: '700', letterSpacing: 1.8, ...cond }}>{b.onStrike ? 'ON STRIKE' : 'BATTER'}</Text>
    </View>
  );
  return (
    <View style={{ gap: 6 }}>
      <View style={[{ height: narrow ? 54 : 58, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16 }, card]}>
        <Text style={{ color: ink, fontSize: 14, fontWeight: '900', letterSpacing: 0.8, ...cond }} numberOfLines={1}>
          {upper(m.team.short)} v {upper(m.opponent)}
        </Text>
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
          {flip ? (
            <FlipMotion>
              <Text style={{ color: readableOn(flip.colour), fontWeight: '900', fontStyle: 'italic', fontSize: 28, letterSpacing: 3, ...cond }} numberOfLines={1}>
                {flip.label}
              </Text>
            </FlipMotion>
          ) : (
            <Text style={{ color: ink, fontSize: 30, fontWeight: '900', lineHeight: 33, ...cond, ...TABULAR }}>{slash(m.score)}</Text>
          )}
        </View>
        <Text style={{ color: ink, fontSize: 17, fontWeight: '900', ...cond, ...TABULAR }}>
          {overs}
          <Text style={{ color: sub, fontSize: 12, fontWeight: '700' }}> / {total}</Text>
        </Text>
      </View>
      <View style={{ flexDirection: 'row', gap: 6, height: narrow ? 58 : 62 }}>
        {m.batters.map((b) => batterCard(b))}
        <View style={[{ flex: 1.25, paddingHorizontal: 14, paddingVertical: 8, justifyContent: 'center', gap: 1 }, card]}>
          <Text style={{ color: sub, fontSize: 8.5, fontWeight: '700', letterSpacing: 2, ...cond }}>BOWLING</Text>
          <BowlerAnim m={m} style={{ flexDirection: 'row', alignItems: 'baseline', gap: 9 }}>
            <Text style={{ color: ink, fontSize: 14, fontWeight: '800', letterSpacing: 0.5, flexShrink: 1, ...cond }} numberOfLines={1}>
              {upper(m.bowler?.name ?? m.opponentName)}
            </Text>
            {m.bowler ? (
              <Text style={{ color: m.palette.accent, fontSize: 13.5, fontWeight: '900', marginLeft: 'auto', ...cond, ...TABULAR }}>{m.bowler.figures}</Text>
            ) : null}
          </BowlerAnim>
        </View>
      </View>
      <View style={{ flexDirection: 'row', gap: 6 }}>
        <View style={{ flex: 1 }} />
        <View style={{ flex: 1 }} />
        <View style={[{ flex: 1.25, paddingHorizontal: 14, paddingVertical: 7, justifyContent: 'center', gap: 4 }, card]}>
          <Text style={{ color: sub, fontSize: 8.5, fontWeight: '700', letterSpacing: 2, ...cond }}>THIS OVER</Text>
          <PslOverBoxes m={m} size={18} />
        </View>
      </View>
      <View style={{ alignSelf: 'center', backgroundColor: m.palette.bg, borderRadius: 999, paddingHorizontal: 20, paddingVertical: 6, ...shadow }}>
        <Text style={{ color: m.palette.muted, fontSize: 11, fontWeight: '800', letterSpacing: 1.8, ...cond }}>
          RUN RATE <Text style={{ color: '#FFFFFF', fontSize: 13.5 }}>{m.crr ?? '—'}</Text>
        </Text>
      </View>
    </View>
  );
}

/**
 * Equation: the first batter plain, the striker in a dark pill, a dark centre
 * block with the team, the big score and the overs, a gold line under it with
 * the equation, round discs with the real team badges at both edges, and the
 * bowler with figures plus the venue on the right. The centre block is the
 * flip zone.
 */
function Equation({ m, narrow }: { m: ScoreModel; narrow: boolean }) {
  const flip = useFlip();
  const overs = m.overs.split(' / ')[0] ?? m.overs;
  const bat = broadcastColour(m.team.colour);
  const ink = readableOn(bat);
  const sub = 'rgba(255,255,255,0.65)';
  const eq = needText(m);
  const batters = (
    <View style={{ gap: 5, justifyContent: 'center', flex: 1 }}>
      {m.batters.map((b) =>
        b.onStrike ? (
          <View key={b.name} style={{ flexDirection: 'row', alignItems: 'baseline', gap: 7, backgroundColor: m.palette.bg, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 3, alignSelf: 'flex-start' }}>
            <Text style={{ color: '#FFFFFF', fontSize: 13.5, fontWeight: '800', letterSpacing: 0.5, ...cond }} numberOfLines={1}>
              {upper(b.name)}
            </Text>
            <Text style={{ color: '#FFFFFF', fontSize: 14, fontWeight: '900', ...cond, ...TABULAR }}>{b.runs}</Text>
            <Text style={{ color: 'rgba(255,255,255,0.6)', fontSize: 11, fontWeight: '600', ...cond, ...TABULAR }}>({b.balls})</Text>
          </View>
        ) : (
          <View key={b.name} style={{ flexDirection: 'row', alignItems: 'baseline', gap: 7, paddingHorizontal: 10 }}>
            <Text style={{ color: ink, fontSize: 13.5, fontWeight: '600', letterSpacing: 0.5, flexShrink: 1, ...cond }} numberOfLines={1}>
              {upper(b.name)}
            </Text>
            <Text style={{ color: ink, fontSize: 14, fontWeight: '900', marginLeft: 'auto', ...cond, ...TABULAR }}>{b.runs}</Text>
            <Text style={{ color: sub, fontSize: 11, fontWeight: '600', ...cond, ...TABULAR }}>({b.balls})</Text>
          </View>
        ),
      )}
    </View>
  );
  const centre = (
    <View style={{ width: narrow ? 250 : 300, backgroundColor: flip ? flip.colour : m.palette.bg, alignItems: 'center', justifyContent: 'center', gap: 2, paddingVertical: 8 }}>
      {flip ? (
        <FlipMotion>
          <Text style={{ color: readableOn(flip.colour), fontWeight: '900', fontStyle: 'italic', fontSize: 28, letterSpacing: 3, ...cond }} numberOfLines={1}>
            {flip.label}
          </Text>
        </FlipMotion>
      ) : (
        <>
          <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
            <Text style={{ color: '#FFFFFF', fontSize: 13, fontWeight: '900', letterSpacing: 1.2, ...cond }}>{upper(m.team.short)}</Text>
            <Text style={{ color: '#FFFFFF', fontSize: 30, fontWeight: '900', lineHeight: 33, ...cond, ...TABULAR }}>{slash(m.score)}</Text>
            <Text style={{ color: m.palette.muted, fontSize: 13, fontWeight: '700', ...cond, ...TABULAR }}>{overs} ov</Text>
          </View>
          {eq ? (
            <>
              <View style={{ height: 2, width: '72%', backgroundColor: m.palette.accent, borderRadius: 1 }} />
              <Text style={{ color: m.palette.accent, fontSize: 12.5, fontWeight: '900', letterSpacing: 1.2, ...cond }} numberOfLines={1}>
                {eq}
              </Text>
            </>
          ) : null}
        </>
      )}
    </View>
  );
  const bowlerZone = (
    <View style={{ flex: 1, paddingHorizontal: 14, gap: 3, justifyContent: 'center' }}>
      <BowlerAnim m={m} style={{ flexDirection: 'row', alignItems: 'baseline', gap: 9 }}>
        <Text style={{ color: ink, fontSize: 14, fontWeight: '800', letterSpacing: 0.5, flexShrink: 1, ...cond }} numberOfLines={1}>
          {upper(m.bowler?.name ?? m.opponentName)}
        </Text>
        {m.bowler ? (
          <Text style={{ color: m.palette.accent, fontSize: 13.5, fontWeight: '900', marginLeft: 'auto', ...cond, ...TABULAR }}>{m.bowler.figures}</Text>
        ) : null}
      </BowlerAnim>
      <Text style={{ color: sub, fontSize: 11, fontWeight: '700', letterSpacing: 1.2, ...cond }} numberOfLines={1}>
        {upper(m.venue ?? m.title ?? '')}
      </Text>
    </View>
  );
  if (narrow) {
    return (
      <View style={{ gap: 6 }}>
        <View style={{ flexDirection: 'row', height: 84, backgroundColor: bat, borderRadius: 8, overflow: 'hidden', alignItems: 'center', ...shadow }}>
          <View style={{ paddingLeft: 8 }}>
            <RingDisc logo={m.team.logo} colour={m.team.colour} short={m.team.short} size={48} />
          </View>
          <View style={{ flex: 1, alignItems: 'center' }}>{centre}</View>
          <View style={{ paddingRight: 8 }}>
            <RingDisc logo={m.opponentLogo} colour={m.opponentColour} short={m.opponent} size={48} />
          </View>
        </View>
        <View style={{ flexDirection: 'row', height: 58, backgroundColor: bat, borderRadius: 8, overflow: 'hidden', ...shadow }}>
          <View style={{ flex: 1.2, paddingHorizontal: 8, paddingVertical: 6 }}>{batters}</View>
          {bowlerZone}
        </View>
      </View>
    );
  }
  return (
    <View style={{ flexDirection: 'row', height: 88, backgroundColor: bat, borderRadius: 8, overflow: 'hidden', alignItems: 'center', ...shadow }}>
      <View style={{ paddingLeft: 10 }}>
        <RingDisc logo={m.team.logo} colour={m.team.colour} short={m.team.short} size={54} />
      </View>
      <View style={{ width: 252, paddingHorizontal: 10, paddingVertical: 8 }}>{batters}</View>
      {centre}
      {bowlerZone}
      <View style={{ paddingRight: 10 }}>
        <RingDisc logo={m.opponentLogo} colour={m.opponentColour} short={m.opponent} size={54} />
      </View>
    </View>
  );
}

/**
 * One end's badge, Proud style: a block TALLER than the bar it closes,
 * standing proud of it above and below, in the team's own colour — the
 * gallery logo large on a white plate, the short name beneath; with no logo,
 * the short name stands big where the logo would be. Placed absolutely over
 * the bar row, like the PSL shield.
 */
function ProudBadge({ logo, colour, short, width, side }: { logo: string | null; colour: string; short: string; width: number; side: 'left' | 'right' }) {
  const ink = readableOn(colour);
  const [failed, setFailed] = useState(false);
  const source = logo && !failed ? logoImageSource(logo) : undefined;
  return (
    <View
      style={{
        position: 'absolute',
        top: -10,
        bottom: -10,
        ...(side === 'left' ? { left: 0 } : { right: 0 }),
        width,
        zIndex: 3,
        backgroundColor: colour,
        borderRadius: 11,
        borderWidth: 1.5,
        borderColor: 'rgba(255,255,255,0.4)',
        alignItems: 'center',
        justifyContent: 'center',
        paddingVertical: 4,
        gap: 1,
        ...shadow,
      }}
    >
      {source ? (
        <Image source={source} onError={() => setFailed(true)} style={{ width: width * 0.72, height: width * 0.72, borderRadius: 8, backgroundColor: '#FFFFFF' }} contentFit="contain" />
      ) : (
        <Text style={{ color: ink, fontSize: width * 0.3, fontWeight: '900', ...cond }}>{upper(short)}</Text>
      )}
      <Text style={{ color: ink, fontSize: 10.5, fontWeight: '800', letterSpacing: 0.8, ...cond }} numberOfLines={1}>
        {upper(short)}
      </Text>
    </View>
  );
}

/**
 * Proud: big logos PROTRUDING out of the bar at both edges — the design's
 * signature — the score on a light plate on the left, a "v opponent + venue"
 * strip under it, the batters with a tick on the striker, TARGET in the
 * middle, the bowler with the balls boxes under him on the right. A four or
 * a six scrolls the band underneath the card; a wicket flips the plate.
 */
function Proud({ m, narrow }: { m: ScoreModel; narrow: boolean }) {
  const flip = useFlip();
  const overs = m.overs.split(' / ')[0] ?? m.overs;
  const bat = broadcastColour(m.team.colour);
  const bowl = broadcastColour(m.opponentColour);
  const ink = readableOn(bat);
  const sub = 'rgba(255,255,255,0.65)';
  const line = chaseLine(m);
  const plate = (
    <View style={{ width: narrow ? 180 : 216, backgroundColor: flip ? flip.colour : '#FFFFFF' }}>
      {flip ? (
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
          <FlipMotion>
            <Text style={{ color: readableOn(flip.colour), fontWeight: '900', fontStyle: 'italic', fontSize: 28, letterSpacing: 3, ...cond }} numberOfLines={1}>
              {flip.label}
            </Text>
          </FlipMotion>
        </View>
      ) : (
        <View style={{ flex: 1 }}>
          <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 1, paddingVertical: 6 }}>
            <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 7 }}>
              <Text style={{ color: bat, fontSize: 13, fontWeight: '900', letterSpacing: 1.2, ...cond }}>{upper(m.team.short)}</Text>
              <Text style={{ color: '#111318', fontSize: 30, fontWeight: '900', lineHeight: 33, ...cond, ...TABULAR }}>{slash(m.score)}</Text>
              <Text style={{ color: '#5D6675', fontSize: 12.5, fontWeight: '700', ...cond, ...TABULAR }}>{overs} ov</Text>
            </View>
          </View>
          <View style={{ backgroundColor: bat, paddingVertical: 3, alignItems: 'center' }}>
            <Text style={{ color: ink, fontSize: 10.5, fontWeight: '800', letterSpacing: 1.2, ...cond }} numberOfLines={1}>
              v {upper(m.opponent)}
              {m.venue ? ` · ${upper(m.venue)}` : ''}
            </Text>
          </View>
        </View>
      )}
    </View>
  );
  const batters = (
    <View style={{ flex: 1, backgroundColor: bat, paddingHorizontal: 14, paddingVertical: 8, gap: 5, justifyContent: 'center' }}>
      {m.batters.map((b) => (
        <View key={b.name} style={{ flexDirection: 'row', alignItems: 'baseline', gap: 7 }}>
          <Text style={{ color: b.onStrike ? m.palette.accent : 'transparent', fontSize: 13, fontWeight: '900', ...cond }}>✓</Text>
          <Text style={{ color: ink, fontSize: 13.5, fontWeight: b.onStrike ? '800' : '600', letterSpacing: 0.5, flexShrink: 1, ...cond }} numberOfLines={1}>
            {upper(b.name)}
          </Text>
          <Text style={{ color: ink, fontSize: 14, fontWeight: '900', marginLeft: 'auto', ...cond, ...TABULAR }}>{b.runs}</Text>
          <Text style={{ color: sub, fontSize: 11, fontWeight: '600', ...cond, ...TABULAR }}>({b.balls})</Text>
        </View>
      ))}
    </View>
  );
  const targetBlock = (
    <View style={{ width: narrow ? 108 : 128, backgroundColor: m.palette.bg, alignItems: 'center', justifyContent: 'center', gap: 1 }}>
      <Text style={{ color: m.palette.accent, fontSize: 9.5, fontWeight: '900', letterSpacing: 2.2, ...cond }}>{line.label}</Text>
      <Text style={{ color: '#FFFFFF', fontSize: 27, fontWeight: '900', lineHeight: 30, ...cond, ...TABULAR }}>{line.value}</Text>
    </View>
  );
  const bowlerBlock = (
    <View style={{ width: narrow ? 210 : 258, backgroundColor: shadeHex(bowl, -0.05), paddingHorizontal: 14, paddingVertical: 8, gap: 3, justifyContent: 'center' }}>
      <BowlerAnim m={m} style={{ flexDirection: 'row', alignItems: 'baseline', gap: 9 }}>
        <Text style={{ color: readableOn(bowl), fontSize: 13.5, fontWeight: '800', letterSpacing: 0.5, flexShrink: 1, ...cond }} numberOfLines={1}>
          {upper(m.bowler?.name ?? m.opponentName)}
        </Text>
        {m.bowler ? (
          <Text style={{ color: m.palette.accent, fontSize: 13, fontWeight: '900', marginLeft: 'auto', ...cond, ...TABULAR }}>{m.bowler.figures}</Text>
        ) : null}
      </BowlerAnim>
      <PslOverBoxes m={m} size={18} />
    </View>
  );
  if (narrow) {
    return (
      <View style={{ paddingTop: 12 }}>
        <View style={{ position: 'relative' }}>
          <View style={{ position: 'relative', zIndex: 1, flexDirection: 'row', height: 84, borderRadius: 8, overflow: 'hidden', paddingLeft: 92, paddingRight: 92, ...shadow }}>
            {plate}
            {targetBlock}
          </View>
          <ProudBadge logo={m.team.logo} colour={m.team.colour} short={m.team.short} width={84} side="left" />
          <ProudBadge logo={m.opponentLogo} colour={m.opponentColour} short={m.opponent} width={84} side="right" />
        </View>
        <View style={{ flexDirection: 'row', height: 62, marginTop: 6, borderRadius: 8, overflow: 'hidden', ...shadow }}>
          {batters}
          {bowlerBlock}
        </View>
      </View>
    );
  }
  return (
    <View style={{ paddingTop: 12 }}>
      <View style={{ position: 'relative' }}>
        <View style={{ position: 'relative', zIndex: 1, flexDirection: 'row', height: 88, borderRadius: 8, overflow: 'hidden', paddingLeft: 96, paddingRight: 96, ...shadow }}>
          {plate}
          {batters}
          {targetBlock}
          {bowlerBlock}
        </View>
        <ProudBadge logo={m.team.logo} colour={m.team.colour} short={m.team.short} width={88} side="left" />
        <ProudBadge logo={m.opponentLogo} colour={m.opponentColour} short={m.opponent} width={88} side="right" />
      </View>
    </View>
  );
}

/**
 * The PSL batsman pills' colours — the ONE place they live. FAISAL's latest
 * photo shows the two strips as DARK navy pills hanging below the bar; an
 * earlier photo of his showed gold strips (he has been told of the difference
 * and may flip it back). To flip, swap which set is uncommented — the native
 * ScorePainter and the web canvas carry the same two sets, marked with this
 * same comment.
 */
const PSL_PILL = {
  bg: '#0A1230',
  ink: '#FFFFFF',
  sub: 'rgba(255,255,255,0.62)',
  edge: 'rgba(255,255,255,0.16)',
  tick: '#FFC93C',
};

/**
 * The PSL right block's navy — FIXED, never the palette's (FAISAL, 2026-12-08:
 * with a colour theme on the design, the block took the theme's dark green and
 * read as a plain team-coloured box; the reference block is navy with a
 * lighter slanted tab, TARGET in gold, whatever the teams or theme). The
 * native ScorePainter and the web canvas carry the same three constants.
 */
const PSL_NAVY = '#0B1B3F';
const PSL_NAVY_TAB = '#1E4A94';
const PSL_NAVY_MUTED = '#9FB0C9';
const PSL_GOLD = '#FFC93C';
// The gold of the earlier photo, kept for the flip:
// const PSL_PILL = { bg: '#D9A62E', ink: '#2A1E00', sub: 'rgba(42,30,0,0.70)', edge: 'rgba(42,30,0,0.25)', tick: '#2A1E00' };

/**
 * This over as the photo draws it: outlined rounded squares, one per ball — a
 * slot not yet bowled is just its outline; a bowled ball fills its box
 * (boundaries and wickets in their colours, a scoring ball on a pale fill,
 * extras in the accent). The boxes read the model's chips like every other
 * design, padded with outlines to the over's six.
 */
function PslOverBoxes({ m, size = 19 }: { m: ScoreModel; size?: number }) {
  const p = m.palette;
  const chips = m.chips.length > 8 ? m.chips.slice(-8) : m.chips;
  const slots = Math.max(6, chips.length);
  const s = chips.length > 6 ? size - 3 : size;
  return (
    <View style={{ flexDirection: 'row', gap: 4.5 }}>
      {Array.from({ length: slots }, (_, i) => {
        const c = chips[i];
        if (!c) {
          return <View key={i} style={{ width: s, height: s, borderRadius: 5, borderWidth: 1.5, borderColor: 'rgba(255,255,255,0.5)' }} />;
        }
        const bg = c.kind === 'four' ? p.four : c.kind === 'six' ? p.six : c.kind === 'wicket' ? p.wicket : c.kind === 'extra' ? p.accent : 'rgba(255,255,255,0.15)';
        return (
          <View
            key={i}
            style={{ minWidth: s, height: s, paddingHorizontal: 2, borderRadius: 5, backgroundColor: bg, borderWidth: 1.5, borderColor: 'rgba(255,255,255,0.28)', alignItems: 'center', justifyContent: 'center' }}
          >
            <Text style={{ color: c.kind === 'extra' ? readableOn(p.accent) : '#FFFFFF', fontSize: s * 0.52, fontWeight: '900', ...cond }}>{c.label}</Text>
          </View>
        );
      })}
    </View>
  );
}

/** The ball before the bowler's name, as the photo draws it: white, red seam. */
function PslBallIcon({ size = 15 }: { size?: number }) {
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: '#F4F4F4', borderWidth: 1, borderColor: '#C8102E', overflow: 'hidden', alignItems: 'center', justifyContent: 'center' }}>
      <View style={{ width: size * 0.42, height: size * 1.4, borderRadius: size * 0.25, borderWidth: 1.2, borderColor: '#C8102E', transform: [{ rotate: '24deg' }] }} />
    </View>
  );
}

/**
 * One end's badge, PSL style: a shield block TALLER than the bar it closes,
 * standing proud of it above and below, in the team's own colour — the gallery
 * logo large on a white plate, the short name beneath; with no logo, the short
 * name stands big where the logo would be. It is placed absolutely over the
 * bar row, so its height comes from top/bottom: it always spans the row plus
 * its protrusion, and the truck lane above the bar clears its top.
 */
function PslBadge({ logo, colour, short, width, up, down, side }: { logo: string | null; colour: string; short: string; width: number; up: number; down: number; side: 'left' | 'right' }) {
  const ink = readableOn(colour);
  const [failed, setFailed] = useState(false);
  const source = logo && !failed ? logoImageSource(logo) : undefined;
  return (
    <View
      style={{
        position: 'absolute',
        top: -up,
        bottom: -down,
        ...(side === 'left' ? { left: 0 } : { right: 0 }),
        width,
        zIndex: 3,
        backgroundColor: colour,
        borderRadius: 11,
        borderWidth: 1.5,
        borderColor: 'rgba(255,255,255,0.4)',
        alignItems: 'center',
        justifyContent: 'center',
        paddingVertical: 4,
        gap: 1,
        ...shadow,
      }}
    >
      {/* The crest tab riding the shield's top edge. */}
      <View style={{ position: 'absolute', top: -4, width: width * 0.42, height: 8, borderTopLeftRadius: 5, borderTopRightRadius: 5, backgroundColor: shadeHex(colour, -0.14), borderWidth: 1, borderColor: 'rgba(255,255,255,0.35)' }} />
      {source ? (
        <Image source={source} onError={() => setFailed(true)} style={{ width: width * 0.76, height: width * 0.76, borderRadius: 8, backgroundColor: '#FFFFFF' }} contentFit="contain" />
      ) : (
        <Text style={{ color: ink, fontSize: width * 0.32, fontWeight: '900', ...cond }}>{upper(short)}</Text>
      )}
      <Text style={{ color: ink, fontSize: 10.5, fontWeight: '800', letterSpacing: 0.8, ...cond }} numberOfLines={1}>
        {upper(short)}
      </Text>
    </View>
  );
}

/**
 * PSL v3 — v2's construction (itself rebuilt faithful to FAISAL's HK v PZ
 * photo after v1's flat rectangle was rejected), re-proportioned to the photo
 * after FAISAL compared v2 on his phone against the real bar (2026-12-08):
 * a ROUNDED, glossy main bar in the batting team's colour made broadcast-bold
 * (broadcastColour — a pale stored colour no longer washes the bar white),
 * the score HUGE in the centre, the overs big beside the circled P, closed at
 * both ends by chunky shield BADGES taller than the bar, standing proud of
 * it above and below, the logo large on its white plate. The two batsmen
 * ride in separate DARK pills hanging under the bar (see PSL_PILL), bigger
 * than v2's. The right block is FIXED navy (PSL_NAVY) with its slanted tab,
 * TARGET in gold (CRR when there is no chase), the bowler on a pill of his
 * own, and THIS OVER as outlined boxes. On a four / six / wicket the bar
 * darkens and the word rides the flip's full energy inside the bar's own
 * zone; the badges, pills and navy block stay put around it, and the fact
 * chip still turns underneath.
 */
function PslBar({ m, narrow }: { m: ScoreModel; narrow: boolean }) {
  const flip = useFlip();
  const win = useFactWindow(m.facts, 1);
  const overs = m.overs.split(' / ')[0] ?? m.overs;
  // The bar and the badges wear the team's colour made broadcast-bold
  // (broadcastColour): a pale stored colour rendered almost white in v2,
  // where the reference bar is saturated and glossy. The stored colour is
  // never rewritten — only this bar's rendering of it deepens.
  const col = broadcastColour(m.team.colour);
  const batInk = readableOn(col);

  const badgeW = narrow ? 54 : 92;
  const badgeUp = narrow ? 10 : 14;
  const badgeDown = narrow ? 12 : 19;
  const spacerW = narrow ? 40 : 70;

  const barStops: [string, string, string] = flip ? [shadeHex(col, -0.18), shadeHex(col, -0.3), shadeHex(col, -0.36)] : [shadeHex(col, 0.13), col, shadeHex(col, -0.06)];

  const mainBar = (
    <View style={{ borderRadius: 12, overflow: 'hidden', minHeight: narrow ? 54 : 68, justifyContent: 'center', ...shadow }}>
      <LinearGradient colors={barStops} start={{ x: 0, y: 0 }} end={{ x: 0, y: 1 }} style={{ flex: 1, flexDirection: 'row', alignItems: 'center', paddingLeft: narrow ? 12 : 28, paddingRight: narrow ? 10 : 14, paddingVertical: narrow ? 5 : 7, gap: narrow ? 8 : 14 }}>
        {flip ? (
          <FlipMotion style={{ flex: 1, justifyContent: 'center' }}>
            <Text style={{ color: flip.label === 'WICKET' ? '#FF6B5B' : shadeHex(col, 0.38), fontWeight: '900', fontStyle: 'italic', fontSize: narrow ? 33 : 44, letterSpacing: 4, ...cond }}>{flip.label}</Text>
          </FlipMotion>
        ) : (
          <>
            <Text style={{ color: batInk, fontSize: narrow ? 16 : 21, fontWeight: '900', letterSpacing: 1, flexShrink: 1, ...cond }} numberOfLines={1}>
              {upper(m.team.short)} <Text style={{ fontWeight: '600', opacity: 0.75 }}>v</Text> {upper(m.opponent)}
            </Text>
            <Text style={{ color: batInk, fontSize: narrow ? 35 : 52, fontWeight: '900', lineHeight: narrow ? 37 : 54, flex: 1, textAlign: 'center', ...cond, ...TABULAR }}>{m.score.replace('-', '–')}</Text>
            <Text style={{ color: batInk, fontSize: narrow ? 19 : 28, fontWeight: '800', ...cond, ...TABULAR }}>{overs}</Text>
            {m.powerplay ? (
              <View style={{ width: narrow ? 23 : 29, height: narrow ? 23 : 29, borderRadius: 15, backgroundColor: batInk, alignItems: 'center', justifyContent: 'center' }}>
                <Text style={{ color: col, fontSize: narrow ? 13 : 16, fontWeight: '900', ...cond }}>P</Text>
              </View>
            ) : null}
          </>
        )}
      </LinearGradient>
      {/* The gloss sweep across the bar's face, as the light catches the photo's bar. */}
      <View pointerEvents="none" style={{ position: 'absolute', top: -12, bottom: -12, left: '22%', width: 84, backgroundColor: 'rgba(255,255,255,0.10)', transform: [{ rotate: '18deg' }] }} />
    </View>
  );

  const pills = m.batters.length ? (
    <View style={{ flexDirection: 'row', gap: 7, marginTop: -7, marginLeft: narrow ? 0 : 8, paddingHorizontal: 3, zIndex: 2 }}>
      {m.batters.map((b) => (
        <View
          key={b.name}
          style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: PSL_PILL.bg, borderRadius: 999, borderWidth: 1, borderColor: PSL_PILL.edge, paddingHorizontal: 14, paddingVertical: narrow ? 5.5 : 7.5, ...shadow }}
        >
          {/* A little bat, slanted, before the striker's name as in the photo. */}
          {b.onStrike ? <View style={{ width: 4, height: 17, borderRadius: 2, backgroundColor: PSL_PILL.tick, transform: [{ rotate: '24deg' }] }} /> : null}
          <Text style={{ color: PSL_PILL.ink, fontSize: narrow ? 13.5 : 15.5, fontWeight: '800', fontStyle: 'italic', letterSpacing: 0.5, flexShrink: 1, ...cond }} numberOfLines={1}>
            {upper(b.name)}
          </Text>
          <Text style={{ color: PSL_PILL.ink, fontSize: narrow ? 16 : 18, fontWeight: '900', marginLeft: 'auto', ...cond, ...TABULAR }}>{b.runs}</Text>
          <Text style={{ color: PSL_PILL.sub, fontSize: narrow ? 12 : 13, fontWeight: '700', ...cond, ...TABULAR }}>{b.balls}</Text>
        </View>
      ))}
      {m.batters.length === 1 ? <View style={{ flex: 1 }} /> : null}
    </View>
  ) : null;

  const figMain = m.bowler ? m.bowler.figures.replace(/\s*\([^)]*\)\s*$/, '') : '';
  const figOvers = m.bowler ? (m.bowler.figures.match(/\(([^)]*)\)/)?.[1] ?? '') : '';
  const navy = (
    <View style={{ width: narrow ? undefined : 356, alignSelf: narrow ? 'stretch' : undefined, backgroundColor: PSL_NAVY, borderTopLeftRadius: 4, borderBottomLeftRadius: 4, borderTopRightRadius: 12, borderBottomRightRadius: 12, paddingBottom: 8, ...shadow }}>
      {/* The slanted title tab across the block's top. */}
      <View style={{ marginRight: narrow ? 12 : 30 }}>
        <View style={{ position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, backgroundColor: PSL_NAVY_TAB, borderBottomRightRadius: 7, transform: [{ skewX: '-18deg' }] }} />
        <Text style={{ color: '#E8EEF9', fontSize: 10.5, fontWeight: '800', fontStyle: 'italic', letterSpacing: 1.6, paddingHorizontal: 14, paddingVertical: 4.5, ...cond }} numberOfLines={1}>
          {upper(m.title || 'LIVE MATCH')}
        </Text>
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingRight: narrow ? 12 : 30, paddingTop: 6, gap: 10 }}>
        {m.target != null ? (
          <View>
            <Text style={{ color: PSL_NAVY_MUTED, fontSize: 9.5, fontWeight: '800', letterSpacing: 1.4, ...cond }}>TARGET</Text>
            <Text style={{ color: PSL_GOLD, fontSize: 26, fontWeight: '900', lineHeight: 28, ...cond, ...TABULAR }}>{m.target}</Text>
          </View>
        ) : m.crr ? (
          <View>
            <Text style={{ color: PSL_NAVY_MUTED, fontSize: 9.5, fontWeight: '800', letterSpacing: 1.4, ...cond }}>CRR</Text>
            <Text style={{ color: PSL_GOLD, fontSize: 26, fontWeight: '900', lineHeight: 28, ...cond, ...TABULAR }}>{m.crr}</Text>
          </View>
        ) : null}
        <BowlerAnim m={m} style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 7, backgroundColor: 'rgba(3,8,24,0.55)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.10)', borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4.5 }}>
          <PslBallIcon size={15} />
          <Text style={{ color: '#FFFFFF', fontSize: 13, fontWeight: '800', letterSpacing: 0.5, flexShrink: 1, ...cond }} numberOfLines={1}>
            {upper(m.bowler?.name ?? m.opponentName)}
          </Text>
          {m.bowler ? (
            <Text style={{ marginLeft: 'auto', ...cond }}>
              <Text style={{ color: '#FFFFFF', fontSize: 13.5, fontWeight: '900', ...TABULAR }}>{figMain}</Text>
              {figOvers ? <Text style={{ color: PSL_NAVY_MUTED, fontSize: 11, fontWeight: '700', ...TABULAR }}> {figOvers}</Text> : null}
            </Text>
          ) : null}
        </BowlerAnim>
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingRight: narrow ? 12 : 30, paddingTop: 5, gap: 8 }}>
        <Text style={{ color: '#FFFFFF', fontSize: 10, fontWeight: '800', letterSpacing: 1.4, ...cond }}>THIS OVER</Text>
        <PslOverBoxes m={m} size={narrow ? 17 : 21} />
      </View>
    </View>
  );

  const factChip = m.facts.length ? (
    <FactFade cycle={win.cycle} style={{ alignSelf: 'flex-start', marginLeft: narrow ? 0 : spacerW + 4, marginTop: 6, backgroundColor: 'rgba(10,16,34,0.82)', borderRadius: 3, paddingHorizontal: 8, paddingVertical: 3 }}>
      <FactText text={win.items[0]?.text ?? ''} />
    </FactFade>
  ) : null;

  const badges = (
    <>
      <PslBadge logo={m.team.logo} colour={col} short={m.team.short} width={badgeW} up={badgeUp} down={badgeDown} side="left" />
      <PslBadge logo={m.opponentLogo} colour={broadcastColour(m.opponentColour)} short={m.opponent} width={badgeW} up={badgeUp} down={badgeDown} side="right" />
    </>
  );

  if (narrow) {
    return (
      <View style={{ paddingTop: badgeUp }}>
        <View style={{ position: 'relative' }}>
          <View style={{ flexDirection: 'row', alignItems: 'stretch' }}>
            <View style={{ width: spacerW }} />
            <View style={{ flex: 1 }}>{mainBar}</View>
            <View style={{ width: spacerW }} />
          </View>
          {badges}
        </View>
        {pills}
        <View style={{ marginTop: 8 }}>{navy}</View>
        {factChip}
      </View>
    );
  }
  return (
    <View style={{ paddingTop: badgeUp }}>
      <View style={{ position: 'relative' }}>
        <View style={{ flexDirection: 'row', alignItems: 'stretch' }}>
          <View style={{ width: spacerW }} />
          <View style={{ flex: 1 }}>
            {mainBar}
            {pills}
          </View>
          {navy}
          <View style={{ width: spacerW }} />
        </View>
        {badges}
      </View>
      {factChip}
    </View>
  );
}
const shadow = { shadowColor: '#000', shadowOpacity: 0.35, shadowRadius: 12, shadowOffset: { width: 0, height: 6 }, elevation: 6 } as const;

/** Floating capsules: team + score, batters, bowler + over — each its own pill with air between. */
function Pills({ m, narrow }: { m: ScoreModel; narrow: boolean }) {
  const p = m.palette;
  const cap = { backgroundColor: p.bg, borderRadius: 999, paddingHorizontal: 16, paddingVertical: 8, borderWidth: 1, borderColor: p.panel, ...shadow };
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'stretch' }}>
      <View style={[cap, { flexDirection: 'row', alignItems: 'center', gap: 10, paddingLeft: 6 }]}>
        <TeamLogo logo={m.team.logo} colour={m.team.colour} short={m.team.short} size={42} />
        <FlipScore m={m} size={28} color={p.text} />
        <Text style={[{ color: p.muted, fontWeight: '700', fontSize: 13, fontFamily: CONDENSED }, TABULAR]}>{m.overs}</Text>
      </View>
      <View style={[cap, { backgroundColor: p.panel, flex: narrow ? 1 : undefined, minWidth: 200, justifyContent: 'center', gap: 2 }]}>
        <Batters m={m} size={15.5} />
      </View>
      <View style={[cap, { flex: 1, minWidth: 200, flexDirection: 'row', alignItems: 'center', gap: 10 }]}>
        <BowlerAnim m={m} style={{ flex: 1 }}>
          <Text style={{ color: p.text, fontWeight: '700', fontSize: 13, fontFamily: CONDENSED }} numberOfLines={1}>
            {m.bowler ? upper(m.bowler.name) : upper(m.opponent)} {m.bowler ? <Text style={{ color: p.accent, fontWeight: '900' }}>{m.bowler.figures}</Text> : null}
          </Text>
        </BowlerAnim>
        <Chips chips={m.chips} size={22} />
      </View>
    </View>
  );
}

/** Classic two-row TV ticker across the full width: names and score on top, play below. */
function Ticker({ m, narrow }: { m: ScoreModel; narrow: boolean }) {
  const p = m.palette;
  const win = useFactWindow(m.facts, 3);
  const striker = m.batters.find((b) => b.onStrike);
  const other = m.batters.find((b) => !b.onStrike);
  return (
    <View style={{ borderRadius: 4, overflow: 'hidden', ...shadow }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: p.bg, minHeight: 46 }}>
        <View style={{ width: 8, alignSelf: 'stretch', backgroundColor: m.team.colour }} />
        {m.team.logo ? <View style={{ marginLeft: 10 }}><TeamLogo logo={m.team.logo} colour={m.team.colour} short={m.team.short} size={30} /></View> : null}
        <Text style={{ color: p.text, fontWeight: '900', fontSize: 18, letterSpacing: 1, paddingHorizontal: 12, fontFamily: CONDENSED }}>
          {upper(m.team.short)} <Text style={{ color: p.muted, fontWeight: '600', fontSize: 14 }}>v {upper(m.opponent)}</Text>
        </Text>
        <View style={{ backgroundColor: p.accent, alignSelf: 'stretch', justifyContent: 'center', paddingHorizontal: 12 }}>
          <FlipScore m={m} size={26} color={readableOn(p.accent)} width={104} align="center" />
        </View>
        <Text style={[{ color: p.text, fontWeight: '700', fontSize: 15, paddingHorizontal: 12, fontFamily: CONDENSED }, TABULAR]}>{m.overs} OV</Text>
        {!narrow ? (
          <View style={{ flex: 1, flexDirection: 'row', justifyContent: 'flex-end', paddingRight: 14 }}>
            <FactFade cycle={m.facts.length ? win.cycle : 'strip'} style={{ flexDirection: 'row', gap: 14 }}>
              {(m.facts.length ? win.items.slice(0, 2).map((f) => ({ text: f.text, hot: f.key === 'need' || !!f.urgent })) : m.strip.slice(0, 3)).map((s) => (
                <Text key={s.text} style={{ color: s.hot ? p.accent : p.muted, fontWeight: '800', fontSize: 12, letterSpacing: 1, fontFamily: CONDENSED }}>
                  {s.text}
                </Text>
              ))}
            </FactFade>
          </View>
        ) : null}
      </View>
      <View style={{ height: 2, backgroundColor: p.accent }} />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 14, backgroundColor: p.panel, paddingHorizontal: 12, paddingVertical: 8 }}>
        {striker ? (
          <Text style={{ color: p.text, fontWeight: '800', fontSize: 15, fontFamily: CONDENSED }}>
            ▸ {upper(striker.name)} {striker.runs}
            <Text style={{ color: p.muted, fontWeight: '500' }}> ({striker.balls})</Text>
          </Text>
        ) : null}
        {other ? (
          <Text style={{ color: p.text, fontWeight: '500', fontSize: 15, fontFamily: CONDENSED }}>
            {upper(other.name)} {other.runs}
            <Text style={{ color: p.muted }}> ({other.balls})</Text>
          </Text>
        ) : null}
        {m.bowler ? (
          <BowlerAnim m={m}>
            <Text style={{ color: p.muted, fontWeight: '700', fontSize: 15, fontFamily: CONDENSED }}>
              {upper(m.bowler.name)} <Text style={{ color: p.accent }}>{m.bowler.figures}</Text>
            </Text>
          </BowlerAnim>
        ) : null}
        <View style={{ flex: 1, alignItems: 'flex-end', minWidth: 120 }}>
          <Chips chips={m.chips} size={20} />
        </View>
        {narrow ? (
          <FactFade cycle={m.facts.length ? win.cycle : 'strip'} style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 14 }}>
            {(m.facts.length ? win.items.map((f) => ({ text: f.text, hot: f.key === 'need' || !!f.urgent })) : m.strip).map((s) => (
              <Text key={s.text} style={{ color: s.hot ? p.accent : p.muted, fontWeight: '800', fontSize: 11, letterSpacing: 1, fontFamily: CONDENSED }}>
                {s.text}
              </Text>
            ))}
          </FactFade>
        ) : null}
      </View>
    </View>
  );
}

/** Compact corner box: everything in a small card that leaves the picture clear. */
function Corner({ m }: { m: ScoreModel }) {
  const p = m.palette;
  const win = useFactWindow(m.facts, 2);
  return (
    <View style={{ width: 300, maxWidth: '100%', borderRadius: 14, overflow: 'hidden', backgroundColor: p.bg, ...shadowDeep }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: m.team.colour, paddingHorizontal: 12, paddingVertical: 6, borderBottomWidth: 2, borderBottomColor: 'rgba(0,0,0,0.18)' }}>
        {m.team.logo ? <View style={{ marginRight: 8 }}><TeamLogo logo={m.team.logo} colour={m.team.colour} short={m.team.short} size={26} /></View> : null}
        <Text style={{ color: m.team.text, fontWeight: '900', fontSize: 14, letterSpacing: 1, flex: 1, fontFamily: CONDENSED }}>
          {upper(m.team.short)} v {upper(m.opponent)}
        </Text>
        <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: m.team.text, opacity: 0.85 }} />
      </View>
      <View style={{ paddingHorizontal: 12, paddingTop: 6, paddingBottom: 8, gap: 4 }}>
        <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
          <FlipScore m={m} size={30} color={p.text} />
          <Text style={[{ color: p.muted, fontWeight: '700', fontSize: 13, fontFamily: CONDENSED }, TABULAR]}>{m.overs} OV</Text>
        </View>
        <Batters m={m} size={14.5} />
        {m.bowler ? (
          <BowlerAnim m={m}>
            <Text style={{ color: p.muted, fontWeight: '700', fontSize: 12, fontFamily: CONDENSED }} numberOfLines={1}>
              {upper(m.bowler.name)} <Text style={{ color: p.accent }}>{m.bowler.figures}</Text>
            </Text>
          </BowlerAnim>
        ) : null}
        <View style={{ alignItems: 'flex-start', marginTop: 2 }}>
          <Chips chips={m.chips} size={20} />
        </View>
      </View>
      {m.facts.length || m.strip.length ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10, backgroundColor: p.panel, paddingHorizontal: 12, paddingVertical: 5 }}>
          <FactFade cycle={m.facts.length ? win.cycle : 'strip'} style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
            {(m.facts.length ? win.items.map((f) => ({ text: f.text, hot: f.key === 'need' || !!f.urgent })) : m.strip).map((s) => (
              <Text key={s.text} style={{ color: s.hot ? p.accent : p.text, fontWeight: '800', fontSize: 11, letterSpacing: 0.8, fontFamily: CONDENSED }}>
                {s.text}
              </Text>
            ))}
          </FactFade>
        </View>
      ) : null}
    </View>
  );
}

/** Sport: slanted segments with gaps, a team-colour stripe and heavy italic figures. */
function Angled({ m, narrow }: { m: ScoreModel; narrow: boolean }) {
  const p = m.palette;
  const seg = (bg: string, children: React.ReactNode, grow?: boolean, minW?: number) => (
    <View style={{ flexGrow: grow ? 1 : 0, minWidth: minW, justifyContent: 'center', paddingHorizontal: 22, paddingVertical: 8 }}>
      <View style={{ position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, backgroundColor: bg, transform: [{ skewX: '-16deg' }] }} />
      {children}
    </View>
  );
  return (
    <View style={{ gap: 4 }}>
      <View style={{ flexDirection: 'row', flexWrap: narrow ? 'wrap' : 'nowrap', gap: 6, alignItems: 'stretch', paddingHorizontal: 8 }}>
        {seg(
          m.team.colour,
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            {m.team.logo ? <TeamLogo logo={m.team.logo} colour={m.team.colour} short={m.team.short} size={36} /> : null}
            <Text style={{ color: m.team.text, fontWeight: '900', fontStyle: 'italic', fontSize: 24, letterSpacing: 1, fontFamily: CONDENSED }}>{upper(m.team.short)}</Text>
          </View>,
        )}
        {seg(
          p.bg,
          <View>
            <FlipScore m={m} size={32} color={p.text} />
            <Text style={[{ color: p.accent, fontWeight: '800', fontSize: 12, fontFamily: CONDENSED }, TABULAR]}>{m.overs} OV</Text>
          </View>,
        )}
        {seg(p.panel, <Batters m={m} size={15.5} />, true, 200)}
        {seg(
          p.bg,
          <View style={{ gap: 6, alignItems: 'flex-end' }}>
            <BowlerAnim m={m}>
              <Text style={{ color: p.text, fontWeight: '800', fontStyle: 'italic', fontSize: 13, fontFamily: CONDENSED }} numberOfLines={1}>
                {m.bowler ? upper(m.bowler.name) : upper(m.opponent)} {m.bowler ? <Text style={{ color: p.accent }}>{m.bowler.figures}</Text> : null}
              </Text>
            </BowlerAnim>
            <Chips chips={m.chips} size={20} />
          </View>,
          narrow,
          narrow ? 200 : undefined,
        )}
      </View>
      <View style={{ height: 4, marginHorizontal: 14, backgroundColor: m.team.colour, transform: [{ skewX: '-16deg' }] }} />
    </View>
  );
}

/* ---------------------------------------------------------------------------------------------
 * More constructions: each a different build, not a recolour.
 * ------------------------------------------------------------------------------------------- */

const cond = { fontFamily: CONDENSED } as const;

function BowlerLine({ m, size = 13 }: { m: ScoreModel; size?: number }) {
  const p = m.palette;
  return (
    <BowlerAnim m={m}>
      <Text style={{ ...cond, color: p.text, fontWeight: '700', fontSize: size }} numberOfLines={1}>
        {m.bowler ? upper(m.bowler.name) : upper(m.opponent)} {m.bowler ? <Text style={{ color: p.accent, fontWeight: '900' }}>{m.bowler.figures}</Text> : null}
      </Text>
    </BowlerAnim>
  );
}

/** Frosted glass: one soft translucent bar with a thin light edge. */
function Glass({ m, narrow }: { m: ScoreModel; narrow: boolean }) {
  const p = m.palette;
  const div = <View style={{ width: 1, alignSelf: 'stretch', backgroundColor: p.panel, marginVertical: 8 }} />;
  return (
    <View style={{ flexDirection: 'row', flexWrap: narrow ? 'wrap' : 'nowrap', alignItems: 'center', backgroundColor: p.bg, borderRadius: Math.min(m.corner, 22), borderWidth: 1, borderColor: 'rgba(255,255,255,0.28)', paddingHorizontal: 8, paddingVertical: 6, gap: 10, ...shadow }}>
      <TeamLogo logo={m.team.logo} colour={m.team.colour} short={m.team.short} size={40} />
      <View>
        <FlipScore m={m} size={28} color={p.text} />
        <Text style={[{ ...cond, color: p.muted, fontWeight: '700', fontSize: 11 }, TABULAR]}>{m.overs} OV</Text>
      </View>
      {div}
      <View style={{ flex: 1, minWidth: 180, gap: 2 }}>
        <Batters m={m} size={15.5} />
      </View>
      {div}
      <View style={{ minWidth: 170, gap: 5, alignItems: 'flex-end' }}>
        <BowlerLine m={m} />
        <Chips chips={m.chips} size={20} />
      </View>
    </View>
  );
}

/** Split: the batting side's colour holds team and score; the dark half holds the play. */
function Split({ m, narrow }: { m: ScoreModel; narrow: boolean }) {
  const p = m.palette;
  const win = useFactWindow(m.facts, 1);
  const striker = m.batters.find((b) => b.onStrike);
  const other = m.batters.find((b) => !b.onStrike);
  return (
    <View style={{ flexDirection: 'row', borderRadius: Math.min(m.corner, 6), overflow: 'hidden', ...shadow }}>
      <View style={{ backgroundColor: m.team.colour, paddingLeft: 16, paddingRight: 34, justifyContent: 'center' }}>
        {m.team.logo ? <View style={{ marginBottom: 6 }}><TeamLogo logo={m.team.logo} colour={m.team.colour} short={m.team.short} size={44} /></View> : null}
        <Text style={{ ...cond, color: m.team.text, fontWeight: '800', fontSize: 13, letterSpacing: 2, opacity: 0.9 }}>{upper(m.team.short)}</Text>
        <FlipScore m={m} size={34} color={m.team.text} />
        <View style={{ position: 'absolute', right: -22, top: -10, bottom: -10, width: 40, backgroundColor: p.bg, transform: [{ rotate: '14deg' }] }} />
      </View>
      <View style={{ flex: 1, backgroundColor: p.bg, paddingHorizontal: 14, paddingVertical: 8, gap: 6, justifyContent: 'center' }}>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 14 }}>
          {striker ? (
            <Text style={{ ...cond, color: p.text, fontWeight: '800', fontSize: 15 }}>
              ▸ {upper(striker.name)} <Text style={{ color: p.accent }}>{striker.runs}</Text>
              <Text style={{ color: p.muted, fontSize: 12 }}> ({striker.balls})</Text>
            </Text>
          ) : null}
          {other ? (
            <Text style={{ ...cond, color: p.text, fontWeight: '500', fontSize: 15 }}>
              {upper(other.name)} {other.runs}
              <Text style={{ color: p.muted, fontSize: 12 }}> ({other.balls})</Text>
            </Text>
          ) : null}
          <Text style={[{ ...cond, color: p.muted, fontWeight: '700', fontSize: 13 }, TABULAR]}>{m.overs} OV</Text>
          {m.facts.length ? (
            <View style={{ marginLeft: 'auto' }}>
              <FactFade cycle={win.cycle}>
                <Text style={{ ...cond, color: win.items[0]?.urgent || win.items[0]?.key === 'need' ? p.accent : p.text, fontWeight: '800', fontSize: 15, letterSpacing: 1 }}>{win.items[0]?.text}</Text>
              </FactFade>
            </View>
          ) : null}
        </View>
        <View style={{ flexDirection: narrow ? 'column' : 'row', alignItems: narrow ? 'flex-start' : 'center', gap: 8 }}>
          <View style={{ flex: narrow ? undefined : 1 }}>
            <BowlerLine m={m} />
          </View>
          <Chips chips={m.chips} size={20} />
        </View>
      </View>
    </View>
  );
}

/** Stack: an upright card in the corner, one fact per line, the picture left clear. */
function Stack({ m }: { m: ScoreModel }) {
  const p = m.palette;
  const win = useFactWindow(m.facts, 1);
  return (
    <View style={{ width: 320, maxWidth: '100%', backgroundColor: p.bg, borderRadius: 16, overflow: 'hidden', borderLeftWidth: 6, borderLeftColor: m.team.colour, ...shadow }}>
      <View style={{ paddingHorizontal: 14, paddingTop: 10, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        {m.team.logo ? <TeamLogo logo={m.team.logo} colour={m.team.colour} short={m.team.short} size={34} /> : null}
        <Text style={{ ...cond, color: p.muted, fontWeight: '800', fontSize: 13, letterSpacing: 2 }}>{upper(m.team.short)}</Text>
        <FlipScore m={m} size={38} color={p.text} />
        <Text style={[{ ...cond, color: p.accent, fontWeight: '800', fontSize: 14 }, TABULAR]}>{m.overs}</Text>
      </View>
      <View style={{ paddingHorizontal: 14, paddingVertical: 8, gap: 3, backgroundColor: p.panel, marginTop: 6 }}>
        <Batters m={m} size={15.5} />
      </View>
      <View style={{ paddingHorizontal: 14, paddingVertical: 8, gap: 6 }}>
        <BowlerLine m={m} />
        <View style={{ alignItems: 'flex-start' }}>
          <Chips chips={m.chips} size={20} />
        </View>
        {m.facts.length ? (
          <FactFade cycle={win.cycle}>
            <Text style={{ ...cond, color: win.items[0]?.urgent || win.items[0]?.key === 'need' ? p.accent : p.muted, fontWeight: '700', fontSize: 11, letterSpacing: 1 }} numberOfLines={1}>
              {win.items[0]?.text}
            </Text>
          </FactFade>
        ) : m.strip.length ? (
          <Text style={{ ...cond, color: p.muted, fontWeight: '700', fontSize: 11, letterSpacing: 1 }} numberOfLines={1}>
            {m.strip.map((s) => s.text).join('  ·  ')}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

/** Minimal: one quiet line on a soft shade; the video stays the hero. */
function Minimal({ m }: { m: ScoreModel }) {
  const p = m.palette;
  const striker = m.batters.find((b) => b.onStrike);
  return (
    <View style={{ alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 14, backgroundColor: p.bg, borderRadius: 999, paddingHorizontal: 18, paddingVertical: 11, overflow: 'hidden', ...shadowDeep }}>
      <View pointerEvents="none" style={{ position: 'absolute', top: 0, left: 18, right: 18, height: 1.5, backgroundColor: 'rgba(255,255,255,0.35)' }} />
      <View pointerEvents="none" style={{ position: 'absolute', bottom: 0, left: 18, right: 18, height: 2, backgroundColor: 'rgba(0,0,0,0.18)' }} />
      {m.team.logo ? <TeamLogo logo={m.team.logo} colour={m.team.colour} short={m.team.short} size={32} /> : <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: m.team.colour }} />}
      <Text style={[{ ...cond, color: p.text, fontWeight: '900', fontSize: 27 }, TABULAR]}>{upper(m.team.short)}</Text>
      <FlipScore m={m} size={27} color={p.text} />
      <Text style={{ ...cond, color: p.muted, fontWeight: '700', fontSize: 15 }}>({m.overs.split(' ')[0]})</Text>
      {striker ? (
        <Text style={{ ...cond, color: p.text, fontWeight: '700', fontSize: 17 }}>
          {upper(striker.name)} {striker.runs}*
        </Text>
      ) : null}
      <Chips chips={m.chips.slice(-3)} size={20} />
    </View>
  );
}

/** Tab: a slim full-width strip with the score standing up from it like a folder tab. */
function Tab({ m, narrow }: { m: ScoreModel; narrow: boolean }) {
  const p = m.palette;
  return (
    <View>
      <View style={{ alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: p.bg, borderTopLeftRadius: 12, borderTopRightRadius: 12, borderTopWidth: 4, borderTopColor: m.team.colour, paddingHorizontal: 16, paddingTop: 6, paddingBottom: 2, ...shadow }}>
        {m.team.logo ? <TeamLogo logo={m.team.logo} colour={m.team.colour} short={m.team.short} size={26} /> : null}
        <Text style={{ ...cond, color: p.text, fontWeight: '900', fontSize: 16, letterSpacing: 1 }}>{upper(m.team.short)}</Text>
        <FlipScore m={m} size={30} color={p.text} />
        <Text style={[{ ...cond, color: p.accent, fontWeight: '800', fontSize: 13 }, TABULAR]}>{m.overs} OV</Text>
      </View>
      <View style={{ flexDirection: narrow ? 'column' : 'row', alignItems: narrow ? 'stretch' : 'center', gap: narrow ? 6 : 16, backgroundColor: p.bg, borderTopRightRadius: 12, borderBottomLeftRadius: 12, borderBottomRightRadius: 12, paddingHorizontal: 16, paddingVertical: 8, ...shadowDeep }}>
        <View style={{ flex: narrow ? undefined : 1, gap: 2 }}>
          <Batters m={m} size={15.5} />
        </View>
        <View style={{ gap: 5, alignItems: narrow ? 'flex-start' : 'flex-end' }}>
          <BowlerLine m={m} />
          <Chips chips={m.chips} size={20} />
        </View>
      </View>
    </View>
  );
}

/** Gold ribbon: a notched gold banner with team and score over a dark plate. */
function Ribbon({ m, narrow }: { m: ScoreModel; narrow: boolean }) {
  const p = m.palette;
  const notch = (side: 'left' | 'right') => (
    <View style={{ width: 0, height: 0, borderTopWidth: 22, borderBottomWidth: 22, [side === 'left' ? 'borderRightWidth' : 'borderLeftWidth']: 14, borderTopColor: 'transparent', borderBottomColor: 'transparent', [side === 'left' ? 'borderRightColor' : 'borderLeftColor']: p.accent }} />
  );
  return (
    <View style={{ gap: 0 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', marginLeft: 10, zIndex: 2, ...shadowDeep }}>
        {notch('left')}
        <LinearGradient colors={[p.accent, '#B8860B']} start={{ x: 0, y: 0 }} end={{ x: 0, y: 1 }} style={{ height: 44, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 18 }}>
          {m.team.logo ? <TeamLogo logo={m.team.logo} colour={m.team.colour} short={m.team.short} size={28} /> : <View style={{ width: 14, height: 14, borderRadius: 7, backgroundColor: m.team.colour, borderWidth: 2, borderColor: '#FFF' }} />}
          <Text style={{ ...cond, color: '#1A1205', fontWeight: '900', fontSize: 18, letterSpacing: 1 }}>{upper(m.team.short)}</Text>
          <FlipScore m={m} size={28} color="#1A1205" />
          <Text style={[{ ...cond, color: '#3A2A00', fontWeight: '800', fontSize: 13 }, TABULAR]}>{m.overs}</Text>
        </LinearGradient>
        {notch('right')}
      </View>
      <View style={{ flexDirection: narrow ? 'column' : 'row', alignItems: narrow ? 'stretch' : 'center', gap: narrow ? 6 : 16, marginTop: -6, paddingTop: 12, backgroundColor: p.bg, borderRadius: 6, paddingHorizontal: 16, paddingBottom: 8, borderBottomWidth: 3, borderBottomColor: p.accent, ...shadowDeep }}>
        <View style={{ flex: narrow ? undefined : 1, gap: 2 }}>
          <Batters m={m} size={15.5} />
        </View>
        <View style={{ gap: 5, alignItems: narrow ? 'flex-start' : 'flex-end' }}>
          <BowlerLine m={m} />
          <Chips chips={m.chips} size={20} />
        </View>
      </View>
    </View>
  );
}

/** Neon line: black glass edged with a glowing line and the team colour under the score. */
function NeonLine({ m, narrow }: { m: ScoreModel; narrow: boolean }) {
  const p = m.palette;
  return (
    <View style={{ flexDirection: narrow ? 'column' : 'row', alignItems: narrow ? 'stretch' : 'center', gap: 14, backgroundColor: p.bg, borderRadius: Math.min(m.corner, 16), borderWidth: 2, borderColor: p.accent, paddingHorizontal: 14, paddingVertical: 8, shadowColor: p.accent, shadowOpacity: 0.7, shadowRadius: 14, shadowOffset: { width: 0, height: 0 }, elevation: 8 }}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 10 }}>
        {m.team.logo ? <TeamLogo logo={m.team.logo} colour={m.team.colour} short={m.team.short} size={32} /> : null}
        <Text style={{ ...cond, color: p.accent, fontWeight: '900', fontSize: 18, letterSpacing: 2 }}>{upper(m.team.short)}</Text>
        <View>
          <FlipScore m={m} size={30} color={p.text} />
          <View style={{ height: 3, borderRadius: 2, backgroundColor: m.team.colour }} />
        </View>
        <Text style={[{ ...cond, color: p.muted, fontWeight: '700', fontSize: 13 }, TABULAR]}>{m.overs}</Text>
      </View>
      <View style={{ flex: narrow ? undefined : 1, gap: 2 }}>
        <Batters m={m} size={15.5} />
      </View>
      <View style={{ gap: 5, alignItems: narrow ? 'flex-start' : 'flex-end' }}>
        <BowlerLine m={m} />
        <Chips chips={m.chips} size={20} />
      </View>
    </View>
  );
}

/** Blocks: square tiles side by side, each with a small label over its figure. */
function Blocks({ m }: { m: ScoreModel }) {
  const p = m.palette;
  const tile = (label: string, value: React.ReactNode, bg: string, fg: string, wide?: boolean) => (
    <View style={{ minWidth: wide ? 150 : 86, paddingHorizontal: 12, paddingVertical: 7, backgroundColor: bg, justifyContent: 'center', borderTopWidth: 2, borderTopColor: 'rgba(255,255,255,0.20)', borderBottomWidth: 2, borderBottomColor: 'rgba(0,0,0,0.28)', ...shadowDeep }}>
      <Text style={{ ...cond, color: fg, opacity: 0.7, fontWeight: '800', fontSize: 10, letterSpacing: 1.5 }}>{label}</Text>
      {value}
    </View>
  );
  const striker = m.batters.find((b) => b.onStrike);
  const other = m.batters.find((b) => !b.onStrike);
  const big = (s: string, col: string) => <Text style={[{ ...cond, color: col, fontWeight: '900', fontSize: 24 }, TABULAR]}>{s}</Text>;
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4 }}>
      {tile(
        'TEAM',
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          {m.team.logo ? <TeamLogo logo={m.team.logo} colour={m.team.colour} short={m.team.short} size={30} /> : null}
          {big(upper(m.team.short), m.team.text)}
        </View>,
        m.team.colour,
        m.team.text,
      )}
      {tile('SCORE', <FlipScore m={m} size={24} color={p.text} width={86} />, p.bg, p.text)}
      {tile('OVERS', big(m.overs.split(' ')[0] ?? '', p.accent), p.bg, p.text)}
      {striker ? tile('ON STRIKE', <Text style={{ ...cond, color: p.text, fontWeight: '800', fontSize: 17 }} numberOfLines={1}>{upper(striker.name)} {striker.runs} ({striker.balls})</Text>, p.panel, p.text, true) : null}
      {other ? tile('BATTER', <Text style={{ ...cond, color: p.text, fontWeight: '600', fontSize: 17 }} numberOfLines={1}>{upper(other.name)} {other.runs} ({other.balls})</Text>, p.panel, p.text, true) : null}
      {tile('THIS OVER', <Chips chips={m.chips} size={20} />, p.bg, p.text, true)}
    </View>
  );
}

/** Badge: a big round team badge with the score, overlapping a rounded info bar. */
function Badge({ m, narrow }: { m: ScoreModel; narrow: boolean }) {
  const p = m.palette;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center' }}>
      <View style={{ width: 96, height: 96, borderRadius: 48, backgroundColor: m.team.colour, borderWidth: 4, borderColor: p.accent, alignItems: 'center', justifyContent: 'center', zIndex: 2, ...shadow }}>
        {m.team.logo ? <TeamLogo logo={m.team.logo} colour={m.team.colour} short={m.team.short} size={46} /> : <Text style={{ ...cond, color: m.team.text, fontWeight: '800', fontSize: 13, letterSpacing: 1 }}>{upper(m.team.short)}</Text>}
        <FlipScore m={m} size={26} color={m.team.text} width={84} align="center" />
        <Text style={[{ ...cond, color: m.team.text, fontWeight: '700', fontSize: 11, opacity: 0.85 }, TABULAR]}>{m.overs.split(' ')[0]}</Text>
      </View>
      <View style={{ flex: 1, flexDirection: narrow ? 'column' : 'row', alignItems: narrow ? 'stretch' : 'center', gap: narrow ? 4 : 14, marginLeft: -30, paddingLeft: 42, paddingRight: 16, paddingVertical: 8, backgroundColor: p.bg, borderRadius: 999, ...shadow }}>
        <View style={{ flex: narrow ? undefined : 1, gap: 2 }}>
          <Batters m={m} size={15.5} />
        </View>
        <View style={{ gap: 4, alignItems: narrow ? 'flex-start' : 'flex-end' }}>
          <BowlerLine m={m} />
          <Chips chips={m.chips} size={18} />
        </View>
      </View>
    </View>
  );
}

/** Score bug: a small centred bug, team v team with the score between, rates underneath. */
function Bug({ m }: { m: ScoreModel }) {
  const p = m.palette;
  return (
    <View style={{ alignSelf: 'center', alignItems: 'center', ...shadow }}>
      <View style={{ flexDirection: 'row', alignItems: 'stretch', borderRadius: 10, overflow: 'hidden', borderTopWidth: 1.5, borderTopColor: 'rgba(255,255,255,0.28)' }}>
        <View style={{ backgroundColor: m.team.colour, paddingHorizontal: 14, justifyContent: 'center', flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          {m.team.logo ? <TeamLogo logo={m.team.logo} colour={m.team.colour} short={m.team.short} size={30} /> : null}
          <Text style={{ ...cond, color: m.team.text, fontWeight: '900', fontSize: 18, letterSpacing: 1 }}>{upper(m.team.short)}</Text>
        </View>
        <View style={{ backgroundColor: p.bg, paddingHorizontal: 16, paddingVertical: 4, alignItems: 'center' }}>
          <FlipScore m={m} size={30} color={p.text} align="center" />
          <Text style={[{ ...cond, color: p.accent, fontWeight: '800', fontSize: 11 }, TABULAR]}>{m.overs} OV</Text>
        </View>
        <View style={{ backgroundColor: p.panel, paddingHorizontal: 14, justifyContent: 'center', flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          {m.opponentLogo ? <TeamLogo logo={m.opponentLogo} colour={m.opponentColour} short={m.opponent} size={26} /> : null}
          <Text style={{ ...cond, color: p.muted, fontWeight: '800', fontSize: 16, letterSpacing: 1 }}>v {upper(m.opponent)}</Text>
        </View>
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: p.bg, borderBottomLeftRadius: 8, borderBottomRightRadius: 8, paddingHorizontal: 12, paddingVertical: 5, opacity: 0.95 }}>
        {m.batters.map((b) => (
          <Text key={b.name} style={{ ...cond, color: p.text, fontWeight: b.onStrike ? '800' : '500', fontSize: 13.5 }}>
            {upper(b.name)} {b.runs}
            {b.onStrike ? '*' : ''}
          </Text>
        ))}
        <Chips chips={m.chips.slice(-4)} size={18} />
      </View>
    </View>
  );
}

/** Lower third: a light plate with a dark tag on top and a red edge, like a news strap. */
function LowerThird({ m, narrow }: { m: ScoreModel; narrow: boolean }) {
  const p = m.palette;
  return (
    <View>
      <View style={{ alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: '#101B3A', paddingHorizontal: 12, paddingVertical: 4 }}>
        {m.team.logo ? <TeamLogo logo={m.team.logo} colour={m.team.colour} short={m.team.short} size={22} /> : <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: p.accent }} />}
        <Text style={{ ...cond, color: '#FFFFFF', fontWeight: '800', fontSize: 12, letterSpacing: 2 }}>
          LIVE · {upper(m.team.short)} v {upper(m.opponent)}
        </Text>
      </View>
      <View style={{ flexDirection: narrow ? 'column' : 'row', alignItems: narrow ? 'stretch' : 'center', gap: narrow ? 6 : 16, backgroundColor: p.bg, borderLeftWidth: 8, borderLeftColor: p.accent, paddingHorizontal: 14, paddingVertical: 8, ...shadow }}>
        <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
          <FlipScore m={m} size={32} color={p.text} />
          <Text style={[{ ...cond, color: p.muted, fontWeight: '700', fontSize: 14 }, TABULAR]}>{m.overs} OV</Text>
        </View>
        <View style={{ flex: narrow ? undefined : 1, gap: 2 }}>
          <Batters m={m} size={15.5} />
        </View>
        <View style={{ gap: 5, alignItems: narrow ? 'flex-start' : 'flex-end' }}>
          <BowlerLine m={m} />
          <Chips chips={m.chips} size={20} />
        </View>
      </View>
    </View>
  );
}

/** Pro gradient: a rich gradient bar with a gold edge and a slanted team block. */
function Gradient({ m, narrow }: { m: ScoreModel; narrow: boolean }) {
  const p = m.palette;
  return (
    <LinearGradient colors={[p.bg, p.panel]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={{ borderRadius: Math.min(m.corner, 12), overflow: 'hidden', borderBottomWidth: 3, borderBottomColor: p.accent, ...shadow }}>
      <View style={{ flexDirection: narrow ? 'column' : 'row', alignItems: narrow ? 'stretch' : 'stretch', minHeight: 62 }}>
        <View style={{ flexDirection: 'row' }}>
          <TeamBlock m={m} size={22} />
          <Score m={m} size={30} />
        </View>
        <View style={{ flex: 1, paddingHorizontal: 14, paddingVertical: 8, justifyContent: 'center', gap: 3 }}>
          <Batters m={m} size={15.5} />
        </View>
        <View style={{ paddingHorizontal: 14, paddingVertical: 8, justifyContent: 'center', alignItems: narrow ? 'flex-start' : 'flex-end', gap: 5 }}>
          <BowlerLine m={m} />
          <Chips chips={m.chips} size={20} />
        </View>
      </View>
    </LinearGradient>
  );
}

/** Round team badge at the end of the TV bug: short code over BATTING / BOWLING. */
function BugBadge({ colour, short, label }: { colour: string; short: string; label: string }) {
  return (
    <View style={{ width: 92, alignItems: 'center', justifyContent: 'center' }}>
      <View style={{ width: 72, height: 72, borderRadius: 36, backgroundColor: colour, alignItems: 'center', justifyContent: 'center' }}>
        <Text style={{ color: readableOn(colour), fontWeight: '900', fontSize: 22, fontFamily: CONDENSED }}>{upper(short)}</Text>
        <Text style={{ color: readableOn(colour), fontWeight: '800', fontSize: 8, letterSpacing: 1, fontFamily: CONDENSED }}>{label}</Text>
      </View>
    </View>
  );
}

/**
 * TV score bug, as in the photo: a white bar with a round batting badge on the left and a
 * round bowling badge on the right, the two batters, a black centre block (team v team, the
 * big score, the overs), the bowler and this over — and the orange line under the centre
 * block for the chase, the rates, or the result. The bowler's figures drop their brackets
 * ("0-9 1.3"), and the batters show runs and balls with no brackets, as in the photo.
 */
function TvBug({ m }: { m: ScoreModel }) {
  const p = m.palette;
  const overs = m.overs.split(' / ')[0] ?? m.overs;
  const figures = m.bowler ? m.bowler.figures.replace(/[()]/g, '') : '';
  const flip = useFlip();
  return (
    <View style={{ backgroundColor: p.bg, borderRadius: Math.min(m.corner, 8), overflow: 'hidden', ...shadow }}>
      <View style={{ flexDirection: 'row', alignItems: 'stretch', minHeight: 84 }}>
        <BugBadge colour={m.team.colour} short={m.team.short} label="BATTING" />
        <View style={{ flex: 1, justifyContent: 'center', gap: 4, paddingHorizontal: 14, paddingVertical: 8 }}>
          {m.batters.map((b) => (
            <View key={b.name} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Text style={{ color: b.onStrike ? p.accent : 'transparent', fontSize: 18, fontWeight: '900', fontFamily: CONDENSED }}>›</Text>
              <Text style={{ color: p.text, fontSize: 15, fontWeight: b.onStrike ? '800' : '500', flex: 1, letterSpacing: 0.4, fontFamily: CONDENSED }} numberOfLines={1}>
                {upper(b.name)}
              </Text>
              <Text style={[{ color: p.text, fontSize: 18, fontWeight: '900', fontFamily: CONDENSED }, TABULAR]}>{b.runs}</Text>
              <Text style={[{ color: p.muted, fontSize: 14, fontWeight: '600', fontFamily: CONDENSED }, TABULAR]}>{b.balls}</Text>
            </View>
          ))}
        </View>
        <View style={{ width: 340, backgroundColor: '#111318', justifyContent: 'center' }}>
          <View style={{ paddingHorizontal: 16, paddingTop: 8, gap: 2 }}>
            <Text style={{ color: '#B9BEC9', fontSize: 13, fontWeight: '800', letterSpacing: 1, fontFamily: CONDENSED }}>
              {upper(m.team.short)} v {upper(m.opponent)}
            </Text>
            {flip ? (
              <FlipWord size={38} align="flex-start" />
            ) : (
              <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 12 }}>
                <Text style={[{ color: '#FFFFFF', fontWeight: '900', fontSize: 40, lineHeight: 44, fontFamily: CONDENSED }, TABULAR]}>{m.score}</Text>
                <Text style={[{ color: '#FFFFFF', fontWeight: '800', fontSize: 20, fontFamily: CONDENSED }, TABULAR]}>{overs}</Text>
              </View>
            )}
          </View>
          {m.bugStrip ? (
            <View style={{ backgroundColor: p.accent, paddingHorizontal: 14, paddingVertical: 5, marginTop: 6 }}>
              <Text style={{ color: readableOn(p.accent), fontSize: 12, fontWeight: '800', letterSpacing: 0.5, fontFamily: CONDENSED }} numberOfLines={1}>
                {m.bugStrip}
              </Text>
            </View>
          ) : null}
        </View>
        <View style={{ paddingHorizontal: 14, paddingVertical: 8, justifyContent: 'center', alignItems: 'flex-end', gap: 6, minWidth: 210 }}>
          <BowlerAnim m={m}>
            <Text style={{ color: p.text, fontSize: 14, fontWeight: '700', letterSpacing: 0.4, fontFamily: CONDENSED }} numberOfLines={1}>
              {m.bowler ? (
                <>
                  {upper(m.bowler.name)} <Text style={{ color: p.accent, fontWeight: '900' }}>{figures}</Text>
                </>
              ) : (
                upper(m.opponent)
              )}
            </Text>
          </BowlerAnim>
          <Chips chips={m.chips} />
        </View>
        <BugBadge colour={m.opponentColour} short={m.opponent} label="BOWLING" />
      </View>
    </View>
  );
}

/** A neumorphic badge: a disc of the bar's own matte stuff, raised out of the
 * slab by the style's dual light — a soft dark shadow below-right and a pale
 * rim above-left — with the team's colour carried on a smaller disc seated
 * inside it. */
function NeuDisc({ logo, colour, short, size, bg }: { logo: string | null; colour: string; short: string; size: number; bg: string }) {
  const c = broadcastColour(colour);
  const inner = Math.round(size * 0.76);
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: bg, alignItems: 'center', justifyContent: 'center', shadowColor: '#3A4055', shadowOpacity: 0.28, shadowRadius: 8, shadowOffset: { width: 5, height: 5 }, elevation: 5, borderTopWidth: 1.5, borderLeftWidth: 1.5, borderColor: 'rgba(255,255,255,0.95)', borderBottomWidth: 1, borderRightWidth: 1, borderBottomColor: 'rgba(58,64,85,0.18)', borderRightColor: 'rgba(58,64,85,0.18)' }}>
      <LinearGradient colors={[shadeHex(c, 0.18), c, shadeHex(c, -0.06)]} start={{ x: 0, y: 0 }} end={{ x: 0, y: 1 }} style={{ width: inner, height: inner, borderRadius: inner / 2, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }}>
        {logo ? (
          <TeamLogo logo={logo} colour={colour} short={short} size={Math.round(inner * 0.76)} />
        ) : (
          <Text style={{ color: readableOn(c), fontWeight: '900', fontSize: inner * 0.3, ...cond }}>{upper(short)}</Text>
        )}
        <View pointerEvents="none" style={{ position: 'absolute', top: inner * 0.06, left: inner * 0.2, width: inner * 0.6, height: inner * 0.26, borderRadius: inner / 2, backgroundColor: 'rgba(255,255,255,0.25)' }} />
      </LinearGradient>
    </View>
  );
}

/** The recessed score well of the Neumorphism bar: pressed into the slab, so
 * its shade pools along the top inner edge and the light catches the bottom
 * inner edge. On a moment the well fills with the event colour and the word
 * rides the flip inside it; the recess lines stay on top. */
function NeuWell({ m, style }: { m: ScoreModel; style?: StyleProp<ViewStyle> }) {
  const p = m.palette;
  const flip = useFlip();
  const tc = broadcastColour(m.team.colour);
  const overs = m.overs.split(' / ')[0] ?? m.overs;
  return (
    <View style={[{ borderRadius: 18, overflow: 'hidden', backgroundColor: shadeHex(p.bg, -0.05), height: 84, justifyContent: 'center' }, style]}>
      {flip ? (
        <LinearGradient colors={[shadeHex(flip.colour, 0.12), flip.colour, shadeHex(flip.colour, -0.07)]} start={{ x: 0, y: 0 }} end={{ x: 0, y: 1 }} style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }} />
      ) : null}
      {flip ? (
        <FlipMotion style={{ flex: 1, justifyContent: 'center', paddingHorizontal: 18 }}>
          <Text style={{ color: readableOn(flip.colour), fontWeight: '900', fontStyle: 'italic', fontSize: 32, letterSpacing: 2, ...cond }} numberOfLines={1}>
            {flip.label}
          </Text>
        </FlipMotion>
      ) : (
        <View style={{ paddingHorizontal: 18, gap: 2 }}>
          <Text style={{ color: p.muted, fontSize: 11, fontWeight: '800', letterSpacing: 2, ...cond }} numberOfLines={1}>
            {upper(m.team.name)}
          </Text>
          <View style={{ flexDirection: 'row', alignItems: 'baseline' }}>
            <Text style={{ color: tc, fontSize: 41, fontWeight: '900', lineHeight: 44, ...cond, ...TABULAR }}>{slash(m.score)}</Text>
            <Text style={{ color: p.text, fontSize: 14, fontWeight: '700', ...cond, ...TABULAR }}> {overs} ov</Text>
          </View>
        </View>
      )}
      <View pointerEvents="none" style={{ position: 'absolute', top: 0, left: 10, right: 10, height: 3, backgroundColor: 'rgba(58,64,85,0.16)' }} />
      <View pointerEvents="none" style={{ position: 'absolute', bottom: 0, left: 10, right: 10, height: 3, backgroundColor: 'rgba(255,255,255,0.9)' }} />
    </View>
  );
}

/** A raised neumorphic pill: the slab's own stuff pushed up, dual light and
 * all, carrying one player's line in ink with the figures in his team colour. */
function NeuPill({ bg, children }: { bg: string; children?: ReactNode }) {
  return (
    <View style={{ borderRadius: 999, backgroundColor: bg, shadowColor: '#3A4055', shadowOpacity: 0.22, shadowRadius: 7, shadowOffset: { width: 4, height: 4 }, elevation: 4, borderTopWidth: 1.5, borderLeftWidth: 1.5, borderColor: 'rgba(255,255,255,0.95)', paddingHorizontal: 15, paddingVertical: 7 }}>
      {children}
    </View>
  );
}

/**
 * Neumorphism (30-design batch, 2026-12-09): a matte embossed strip in one
 * soft neutral stuff. Nothing on the bar has a colour of its own except the
 * play: sections are only raised out of the slab or pressed into it, told
 * apart by the dual light — pale above-left, soft shade below-right. The
 * score sits in a recessed well in the batting colour; the badges are raised
 * discs with the team colours seated inside; batters and bowler ride raised
 * pills underneath. The native painter and the web canvas match.
 */
function Neumorph({ m, narrow }: { m: ScoreModel; narrow: boolean }) {
  const p = m.palette;
  const tc = broadcastColour(m.team.colour);
  const oc = broadcastColour(m.opponentColour);
  const win = useFactWindow(m.facts, 2);
  const win1 = useFactWindow(m.facts, 1);
  const oppState = m.opponentScore ? `${m.opponentScore} (${m.opponentOvers ?? ''})` : 'YET TO BAT';
  const batterPills = m.batters.map((b) => (
    <NeuPill key={b.name} bg={p.bg}>
      <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 7 }}>
        <Text style={{ color: p.text, fontSize: 15.5, fontWeight: b.onStrike ? '900' : '700', letterSpacing: 0.5, ...cond }} numberOfLines={1}>
          {upper(b.name)}
          {b.onStrike ? <Text style={{ color: tc }}> *</Text> : null}
        </Text>
        <Text style={{ color: tc, fontSize: 17, fontWeight: '900', ...cond, ...TABULAR }}>{b.runs}</Text>
        <Text style={{ color: p.muted, fontSize: 12, fontWeight: '600', ...cond, ...TABULAR }}>({b.balls})</Text>
      </View>
    </NeuPill>
  ));
  const bowlerPill = (
    <NeuPill bg={p.bg}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 9 }}>
        <Text style={{ color: p.muted, fontSize: 8.5, fontWeight: '800', letterSpacing: 1.8, ...cond }}>BOWLING</Text>
        <BowlerAnim m={m} style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
          <Text style={{ color: p.text, fontSize: 15.5, fontWeight: '800', letterSpacing: 0.5, ...cond }} numberOfLines={1}>
            {upper(m.bowler?.name ?? m.opponentName)}
          </Text>
          {m.bowler ? (
            <Text style={{ color: oc, fontSize: 14.5, fontWeight: '900', ...cond, ...TABULAR }}>{m.bowler.figures}</Text>
          ) : null}
        </BowlerAnim>
        <Chips chips={m.chips} size={19} />
      </View>
    </NeuPill>
  );
  const bannerRow = m.banner ? (
    <View style={{ flexDirection: 'row', marginTop: 9, paddingLeft: 16 }}>
      <View style={{ backgroundColor: p.accent, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 5, shadowColor: '#3A4055', shadowOpacity: 0.25, shadowRadius: 6, shadowOffset: { width: 3, height: 3 }, elevation: 4 }}>
        <Text style={{ color: readableOn(p.accent), fontSize: 11.5, fontWeight: '900', letterSpacing: 0.6, ...cond }}>{upper(m.banner)}</Text>
      </View>
    </View>
  ) : null;
  if (narrow) {
    return (
      <View style={{ paddingTop: 12, paddingHorizontal: 2 }}>
        <View style={{ backgroundColor: p.bg, borderRadius: 22, padding: 12, gap: 11, shadowColor: '#3A4055', shadowOpacity: 0.3, shadowRadius: 12, shadowOffset: { width: 6, height: 6 }, elevation: 6, borderTopWidth: 1.5, borderLeftWidth: 1.5, borderColor: 'rgba(255,255,255,0.95)' }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 11 }}>
            <NeuDisc logo={m.team.logo} colour={m.team.colour} short={m.team.short} size={58} bg={p.bg} />
            <NeuWell m={m} style={{ flex: 1, height: 76 }} />
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <View style={{ flex: 1 }}>
              {m.facts.length ? (
                <FactFade cycle={win1.cycle}>
                  <Text style={{ color: p.text, fontSize: 13.5, fontWeight: '700', ...cond, ...TABULAR }} numberOfLines={1}>
                    {win1.items[0]?.text}
                  </Text>
                </FactFade>
              ) : (
                <Text style={{ color: p.text, fontSize: 13, fontWeight: '700', ...cond, ...TABULAR }} numberOfLines={1}>
                  {m.strip[0]?.text ?? ''}
                </Text>
              )}
            </View>
            <Text style={{ color: p.text, fontSize: 13.5, fontWeight: '900', ...cond }} numberOfLines={1}>
              {upper(m.opponentName)}
            </Text>
            <NeuDisc logo={m.opponentLogo} colour={m.opponentColour} short={m.opponent} size={46} bg={p.bg} />
          </View>
        </View>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 9, marginTop: 11, paddingLeft: 8 }}>
          {batterPills}
          {bowlerPill}
        </View>
        {bannerRow}
      </View>
    );
  }
  return (
    <View style={{ paddingTop: 14, paddingHorizontal: 2 }}>
      <View style={{ backgroundColor: p.bg, borderRadius: 24, shadowColor: '#3A4055', shadowOpacity: 0.3, shadowRadius: 14, shadowOffset: { width: 7, height: 7 }, elevation: 7, borderTopWidth: 1.5, borderLeftWidth: 1.5, borderColor: 'rgba(255,255,255,0.95)', paddingVertical: 14, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center' }}>
        <NeuDisc logo={m.team.logo} colour={m.team.colour} short={m.team.short} size={92} bg={p.bg} />
        <NeuWell m={m} style={{ width: 292, marginLeft: 16 }} />
        <View style={{ flex: 1, marginLeft: 20, gap: 4 }}>
          {m.title ? (
            <Text style={{ color: p.muted, fontSize: 11, fontWeight: '900', letterSpacing: 2, ...cond }} numberOfLines={1}>
              {upper(m.title)}
            </Text>
          ) : null}
          {m.facts.length ? (
            <FactFade cycle={win.cycle}>
              <View style={{ gap: 3 }}>
                {win.items.map((f) => (
                  <Text key={f.key} style={{ color: p.text, fontSize: 15, fontWeight: '700', ...cond, ...TABULAR }} numberOfLines={1}>
                    {f.text}
                  </Text>
                ))}
              </View>
            </FactFade>
          ) : (
            <Text style={{ color: p.text, fontSize: 14, fontWeight: '700', ...cond, ...TABULAR }} numberOfLines={1}>
              {m.strip[0]?.text ?? ''}
            </Text>
          )}
        </View>
        <View style={{ alignItems: 'flex-end', gap: 3, marginRight: 14, maxWidth: 190 }}>
          <Text style={{ color: p.text, fontSize: 15.5, fontWeight: '900', letterSpacing: 0.5, textAlign: 'right', ...cond }} numberOfLines={1}>
            {upper(m.opponentName)}
          </Text>
          <Text style={{ color: p.muted, fontSize: 12.5, fontWeight: '700', ...cond, ...TABULAR }}>{oppState}</Text>
        </View>
        <NeuDisc logo={m.opponentLogo} colour={m.opponentColour} short={m.opponent} size={74} bg={p.bg} />
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 10, marginTop: 12, paddingLeft: 124, paddingRight: 4 }}>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10, flex: 1 }}>{batterPills}</View>
        {bowlerPill}
      </View>
      {bannerRow}
    </View>
  );
}

/** One floating glass section of the Glassmorphism strip: a translucent pane
 * with a bright rim, floating inside the frosted strip. */
function GlassPane({ style, children }: { style?: StyleProp<ViewStyle>; children?: ReactNode }) {
  return (
    <View style={[{ backgroundColor: 'rgba(255,255,255,0.10)', borderRadius: 14, borderWidth: 1, borderColor: 'rgba(255,255,255,0.28)', paddingHorizontal: 13, justifyContent: 'center', overflow: 'hidden' }, style]}>
      <View pointerEvents="none" style={{ position: 'absolute', top: 0, left: 10, right: 10, height: 1.5, backgroundColor: 'rgba(255,255,255,0.35)' }} />
      {children}
    </View>
  );
}

/** The Glassmorphism score pane: the team disc and the score on the strip's
 * largest floating pane. On a moment the pane fills with the event colour
 * and the word rides the flip inside it; the glass rim stays. */
function GlassScorePane({ m, style, big = true }: { m: ScoreModel; style?: StyleProp<ViewStyle>; big?: boolean }) {
  const flip = useFlip();
  const overs = m.overs.split(' / ')[0] ?? m.overs;
  return (
    <View style={[{ borderRadius: 14, overflow: 'hidden', borderWidth: 1, borderColor: 'rgba(255,255,255,0.32)', backgroundColor: 'rgba(255,255,255,0.13)', ...shadowDeep }, style]}>
      {flip ? (
        <LinearGradient colors={[shadeHex(flip.colour, 0.12), flip.colour, shadeHex(flip.colour, -0.07)]} start={{ x: 0, y: 0 }} end={{ x: 0, y: 1 }} style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }} />
      ) : null}
      {flip ? (
        <FlipMotion style={{ flex: 1, justifyContent: 'center', paddingHorizontal: 16 }}>
          <Text style={{ color: readableOn(flip.colour), fontWeight: '900', fontStyle: 'italic', fontSize: big ? 34 : 28, letterSpacing: 2, ...cond }} numberOfLines={1}>
            {flip.label}
          </Text>
        </FlipMotion>
      ) : (
        <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, gap: 11 }}>
          <DepthDisc logo={m.team.logo} colour={m.team.colour} short={m.team.short} size={big ? 52 : 44} />
          <View style={{ gap: 1 }}>
            <Text style={{ color: '#FFFFFF', fontSize: 11, fontWeight: '900', letterSpacing: 1.8, ...cond }} numberOfLines={1}>
              {upper(m.team.name)}
            </Text>
            <View style={{ flexDirection: 'row', alignItems: 'baseline' }}>
              <Text style={{ color: '#FFFFFF', fontSize: big ? 38 : 32, fontWeight: '900', lineHeight: big ? 41 : 35, ...cond, ...TABULAR }}>{slash(m.score)}</Text>
              <Text style={{ color: '#C7D6F2', fontSize: 13, fontWeight: '700', ...cond, ...TABULAR }}> {overs} ov</Text>
            </View>
          </View>
        </View>
      )}
      <View pointerEvents="none" style={{ position: 'absolute', top: 0, left: 10, right: 10, height: 1.5, backgroundColor: 'rgba(255,255,255,0.4)' }} />
    </View>
  );
}

/**
 * Glassmorphism (30-design batch, 2026-12-09): one translucent frosted-glass
 * strip floating over the picture — a thick bright glass rim, and the play
 * floating inside it as separate glass sections: the score pane, the
 * batters pane, the bowler pane and the fielding pane. The rotating facts
 * ride as small glass tablets underneath. NO reflection wash anywhere: the
 * diagonal glare band was removed at FAISAL's word (2026-12-09 — it ate
 * the team name and score); only the panes' thin top-edge lines remain.
 * Distinct from Glass Stack (solid layered plates) and Glass League (a flat
 * glass bar): this one is a single frosted strip with floating sections. The
 * native painter and the web canvas match.
 */
function GlassMorph({ m, narrow }: { m: ScoreModel; narrow: boolean }) {
  const p = m.palette;
  const win = useFactWindow(m.facts, 2);
  const oppState = m.opponentScore ? `${m.opponentScore} (${m.opponentOvers ?? ''})` : 'YET TO BAT';
  const tablets = m.facts.length || m.strip.length || m.banner ? (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 9, paddingLeft: 14 }}>
      {m.facts.length || m.strip.length ? (
        <FactFade cycle={m.facts.length ? win.cycle : 'strip'} style={{ flexDirection: 'row', gap: 7, flexWrap: 'wrap' }}>
          {(m.facts.length ? win.items.map((f) => f.text) : m.strip.slice(0, 2).map((s) => s.text)).map((t) => (
            <View key={t} style={{ backgroundColor: 'rgba(20,32,58,0.55)', borderRadius: 9, borderWidth: 1, borderColor: 'rgba(255,255,255,0.25)', paddingHorizontal: 10, paddingVertical: 4 }}>
              <FactText text={t} light="#DCE6F5" size={12.5} />
            </View>
          ))}
        </FactFade>
      ) : null}
      <View style={{ flex: 1 }} />
      {m.banner ? (
        <View style={{ backgroundColor: p.accent, borderRadius: 9, paddingHorizontal: 10, paddingVertical: 4 }}>
          <Text style={{ color: readableOn(p.accent), fontSize: 12, fontWeight: '900', letterSpacing: 0.6, ...cond }}>{upper(m.banner)}</Text>
        </View>
      ) : null}
    </View>
  ) : null;
  const battersInner = (
    <View style={{ gap: 5 }}>
      {m.batters.map((b) => (
        <View key={b.name} style={{ flexDirection: 'row', alignItems: 'baseline', gap: 7 }}>
          <Text style={{ color: b.onStrike ? '#FFFFFF' : '#C7D2E4', fontSize: 15.5, fontWeight: b.onStrike ? '800' : '600', letterSpacing: 0.5, flexShrink: 1, ...cond }} numberOfLines={1}>
            {upper(b.name)}
            {b.onStrike ? <Text style={{ color: p.accent }}> *</Text> : null}
          </Text>
          <Text style={{ color: '#FFFFFF', fontSize: 16.5, fontWeight: '900', marginLeft: 'auto', ...cond, ...TABULAR }}>{b.runs}</Text>
          <Text style={{ color: '#93A6C4', fontSize: 12, fontWeight: '600', ...cond, ...TABULAR }}>({b.balls})</Text>
        </View>
      ))}
    </View>
  );
  const bowlerInner = (
    <View style={{ gap: 3 }}>
      <Text style={{ color: '#8FA5CC', fontSize: 8.5, fontWeight: '700', letterSpacing: 1.8, ...cond }}>BOWLING</Text>
      <BowlerAnim m={m} style={{ flexDirection: 'row', alignItems: 'baseline', gap: 9 }}>
        <Text style={{ color: '#FFFFFF', fontSize: 15.5, fontWeight: '800', letterSpacing: 0.5, flexShrink: 1, ...cond }} numberOfLines={1}>
          {upper(m.bowler?.name ?? m.opponentName)}
        </Text>
        {m.bowler ? (
          <Text style={{ color: p.accent, fontSize: 14.5, fontWeight: '900', marginLeft: 'auto', ...cond, ...TABULAR }}>{m.bowler.figures}</Text>
        ) : null}
      </BowlerAnim>
      <Balls m={m} size={18} glass />
    </View>
  );
  if (narrow) {
    return (
      <View style={{ paddingTop: 12, paddingHorizontal: 2 }}>
        <LinearGradient colors={['rgba(42,64,104,0.78)', 'rgba(20,32,58,0.84)', 'rgba(13,21,40,0.88)']} start={{ x: 0, y: 0 }} end={{ x: 0, y: 1 }} style={{ borderRadius: 18, borderWidth: 1.5, borderColor: 'rgba(255,255,255,0.42)', padding: 10, gap: 9, overflow: 'hidden', ...shadowDeep }}>
          <View style={{ flexDirection: 'row', gap: 9 }}>
            <GlassScorePane m={m} big={false} style={{ flex: 1, height: 84 }} />
            <GlassPane style={{ width: 86, alignItems: 'center', gap: 4 }}>
              <DepthDisc logo={m.opponentLogo} colour={m.opponentColour} short={m.opponent} size={40} />
              <Text style={{ color: '#FFFFFF', fontSize: 10.5, fontWeight: '900', letterSpacing: 0.6, textAlign: 'center', ...cond }} numberOfLines={1}>
                {upper(m.opponent)}
              </Text>
            </GlassPane>
          </View>
          <GlassPane style={{ paddingVertical: 9 }}>{battersInner}</GlassPane>
          <GlassPane style={{ paddingVertical: 8 }}>{bowlerInner}</GlassPane>
        </LinearGradient>
        {tablets}
      </View>
    );
  }
  return (
    <View style={{ paddingTop: 14, paddingHorizontal: 2 }}>
      <LinearGradient colors={['rgba(42,64,104,0.78)', 'rgba(20,32,58,0.84)', 'rgba(13,21,40,0.88)']} start={{ x: 0, y: 0 }} end={{ x: 0, y: 1 }} style={{ borderRadius: 20, borderWidth: 1.5, borderColor: 'rgba(255,255,255,0.42)', padding: 12, overflow: 'hidden', ...shadowDeep }}>
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <GlassScorePane m={m} style={{ width: 300, height: 88 }} />
          <GlassPane style={{ flex: 1.25, paddingVertical: 10 }}>{battersInner}</GlassPane>
          <GlassPane style={{ flex: 1, paddingVertical: 9 }}>{bowlerInner}</GlassPane>
          <GlassPane style={{ width: 182, paddingVertical: 9 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <DepthDisc logo={m.opponentLogo} colour={m.opponentColour} short={m.opponent} size={42} />
              <View style={{ gap: 2, flexShrink: 1 }}>
                <Text style={{ color: '#FFFFFF', fontSize: 12.5, fontWeight: '900', letterSpacing: 0.5, ...cond }} numberOfLines={1}>
                  {upper(m.opponentName)}
                </Text>
                <Text style={{ color: '#9FB0C9', fontSize: 11, fontWeight: '700', ...cond, ...TABULAR }}>{oppState}</Text>
              </View>
            </View>
          </GlassPane>
        </View>
      </LinearGradient>
      {tablets}
    </View>
  );
}

/** A skeuomorphic badge: a brushed-steel ring with the team's colour enamelled
 * inside it, the logo or initials on the enamel. */
function SkeuoDisc({ logo, colour, short, size }: { logo: string | null; colour: string; short: string; size: number }) {
  const c = broadcastColour(colour);
  const inner = Math.round(size * 0.74);
  return (
    <LinearGradient colors={['#E2E7EE', '#98A1B1', '#C9D1DD', '#7E8798']} start={{ x: 0, y: 0 }} end={{ x: 0, y: 1 }} style={{ width: size, height: size, borderRadius: size / 2, alignItems: 'center', justifyContent: 'center', ...shadowDeep }}>
      <LinearGradient colors={[shadeHex(c, 0.16), c, shadeHex(c, -0.08)]} start={{ x: 0, y: 0 }} end={{ x: 0, y: 1 }} style={{ width: inner, height: inner, borderRadius: inner / 2, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }}>
        {logo ? (
          <TeamLogo logo={logo} colour={colour} short={short} size={Math.round(inner * 0.78)} />
        ) : (
          <Text style={{ color: readableOn(c), fontWeight: '900', fontSize: inner * 0.3, ...cond }}>{upper(short)}</Text>
        )}
        <View pointerEvents="none" style={{ position: 'absolute', top: inner * 0.05, left: inner * 0.2, width: inner * 0.6, height: inner * 0.26, borderRadius: inner / 2, backgroundColor: 'rgba(255,255,255,0.22)' }} />
      </LinearGradient>
    </LinearGradient>
  );
}

/** The brass score plate: the team name and score engraved in dark letters on
 * polished brass. On a moment the plate fills with the event colour and the
 * word rides the flip; the engraved shading stays at its edges. */
function SkeuoPlate({ m, style, big = true }: { m: ScoreModel; style?: StyleProp<ViewStyle>; big?: boolean }) {
  const flip = useFlip();
  const overs = m.overs.split(' / ')[0] ?? m.overs;
  return (
    <View style={[{ borderRadius: 9, overflow: 'hidden', ...shadowDeep }, style]}>
      <LinearGradient colors={flip ? [shadeHex(flip.colour, 0.12), flip.colour, shadeHex(flip.colour, -0.07)] : ['#F0D47E', '#D9AE3C', '#B98A1C']} start={{ x: 0, y: 0 }} end={{ x: 0, y: 1 }} style={{ flex: 1, justifyContent: 'center', paddingHorizontal: 16 }}>
        {flip ? (
          <FlipMotion style={{ justifyContent: 'center' }}>
            <Text style={{ color: readableOn(flip.colour), fontWeight: '900', fontStyle: 'italic', fontSize: big ? 32 : 27, letterSpacing: 2, ...cond }} numberOfLines={1}>
              {flip.label}
            </Text>
          </FlipMotion>
        ) : (
          <>
            <Text style={{ color: '#4A3200', fontSize: 11, fontWeight: '900', letterSpacing: 2, ...cond }} numberOfLines={1}>
              {upper(m.team.name)}
            </Text>
            <View style={{ flexDirection: 'row', alignItems: 'baseline' }}>
              <Text style={{ color: '#2E1D14', fontSize: big ? 37 : 31, fontWeight: '900', lineHeight: big ? 40 : 34, ...cond, ...TABULAR }}>{slash(m.score)}</Text>
              <Text style={{ color: '#4A3200', fontSize: 13.5, fontWeight: '800', ...cond, ...TABULAR }}> {overs} ov</Text>
            </View>
          </>
        )}
      </LinearGradient>
      <View pointerEvents="none" style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 2, backgroundColor: 'rgba(255,255,255,0.55)' }} />
      <View pointerEvents="none" style={{ position: 'absolute', bottom: 0, left: 0, right: 0, height: 2, backgroundColor: 'rgba(46,29,20,0.35)' }} />
    </View>
  );
}

/** The skeuomorphic fact plate: a smaller brass plate riveted into the
 * leather beside the score plate, carrying the rotating fact engraved —
 * label small, value big, both dark on brass. The facts used to sit on the
 * bare leather and washed out to ghosts (FAISAL, 2026-12-09); on brass
 * they can never do that. In a chase the plate pins the equation. */
function SkeuoFactPlate({ m, style }: { m: ScoreModel; style?: StyleProp<ViewStyle> }) {
  const win1 = useFactWindow(m.facts, 1);
  const f = win1.items[0];
  const rrr = m.facts.find((x) => x.key === 'rrr');
  const stripText = m.strip[0]?.text;
  const big =
    m.target != null && m.banner
      ? { label: `TARGET ${String(m.target)}`, value: upper(m.banner ?? ''), sub: rrr ? `RRR ${rrr.value}` : null, cycle: `chase:${m.banner}` }
      : f
        ? { label: upper(f.label), value: upper(f.value), sub: null as string | null, cycle: win1.cycle }
        : stripText
          ? { label: 'LIVE', value: upper(stripText), sub: null as string | null, cycle: 'strip' }
          : { label: 'MATCH', value: `${upper(m.team.short)} v ${upper(m.opponent)}`, sub: null as string | null, cycle: 'fixture' };
  const len = big.value.length;
  const vsize = len <= 3 ? 36 : len <= 6 ? 30 : len <= 12 ? 24 : len <= 20 ? 19.5 : 16;
  const rivet = (pos: ViewStyle) => (
    <View pointerEvents="none" style={[{ position: 'absolute', width: 6, height: 6, borderRadius: 3, backgroundColor: '#8A6410', borderTopWidth: 1, borderColor: 'rgba(255,255,255,0.6)' }, pos]} />
  );
  return (
    <View style={[{ borderRadius: 9, overflow: 'hidden', ...shadowDeep }, style]}>
      <LinearGradient colors={['#F0D47E', '#D9AE3C', '#B98A1C']} start={{ x: 0, y: 0 }} end={{ x: 0, y: 1 }} style={{ flex: 1, justifyContent: 'center', paddingHorizontal: 17 }}>
        <FactFade cycle={big.cycle}>
          <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 9 }}>
            <Text style={{ color: '#4A3200', fontSize: 10, fontWeight: '900', letterSpacing: 2, ...cond }} numberOfLines={1}>
              {big.label}
            </Text>
            {big.sub ? (
              <Text style={{ color: 'rgba(46,29,20,0.65)', fontSize: 10, fontWeight: '800', letterSpacing: 1.2, ...cond }} numberOfLines={1}>
                {big.sub}
              </Text>
            ) : null}
          </View>
          <Text style={{ color: '#2E1D14', fontSize: vsize, fontWeight: '900', lineHeight: Math.round(vsize * 1.08), ...cond, ...TABULAR }} numberOfLines={1}>
            {big.value}
          </Text>
        </FactFade>
      </LinearGradient>
      <View pointerEvents="none" style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 2, backgroundColor: 'rgba(255,255,255,0.55)' }} />
      <View pointerEvents="none" style={{ position: 'absolute', bottom: 0, left: 0, right: 0, height: 2, backgroundColor: 'rgba(46,29,20,0.35)' }} />
      {rivet({ top: 5, left: 6 })}
      {rivet({ top: 5, right: 6 })}
      {rivet({ bottom: 5, left: 6 })}
      {rivet({ bottom: 5, right: 6 })}
    </View>
  );
}

/**
 * Skeuomorphism (30-design batch, 2026-12-09): a physical scoreboard — a dark
 * leather body with a stitched seam, a brushed-steel rail across the top
 * carrying the match title between two screws, the score engraved on a brass
 * plate, steel-ringed enamel badges, and the players on riveted leather tabs
 * hanging below. The native painter and the web canvas match.
 */
function Skeuo({ m, narrow }: { m: ScoreModel; narrow: boolean }) {
  const p = m.palette;
  const oppState = m.opponentScore ? `${m.opponentScore} (${m.opponentOvers ?? ''})` : 'YET TO BAT';
  const rivets = (
    <>
      <View pointerEvents="none" style={{ position: 'absolute', top: 5, left: 7, width: 5, height: 5, borderRadius: 3, backgroundColor: '#E8C96A' }} />
      <View pointerEvents="none" style={{ position: 'absolute', top: 5, right: 7, width: 5, height: 5, borderRadius: 3, backgroundColor: '#E8C96A' }} />
    </>
  );
  const batterTabs = m.batters.map((b) => (
    <View key={b.name} style={{ backgroundColor: p.panel, borderRadius: 8, paddingHorizontal: 14, paddingVertical: 8, ...shadow, overflow: 'hidden' }}>
      {rivets}
      <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 7 }}>
        <Text style={{ color: p.text, fontSize: 15, fontWeight: b.onStrike ? '900' : '700', letterSpacing: 0.5, ...cond }} numberOfLines={1}>
          {upper(b.name)}
          {b.onStrike ? <Text style={{ color: p.accent }}> *</Text> : null}
        </Text>
        <Text style={{ color: p.accent, fontSize: 16.5, fontWeight: '900', ...cond, ...TABULAR }}>{b.runs}</Text>
        <Text style={{ color: p.muted, fontSize: 11.5, fontWeight: '600', ...cond, ...TABULAR }}>({b.balls})</Text>
      </View>
    </View>
  ));
  const bowlerTab = (
    <View style={{ backgroundColor: p.panel, borderRadius: 8, paddingHorizontal: 14, paddingVertical: 7, ...shadow, overflow: 'hidden' }}>
      {rivets}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 9 }}>
        <Text style={{ color: p.muted, fontSize: 8.5, fontWeight: '800', letterSpacing: 1.8, ...cond }}>BOWLING</Text>
        <BowlerAnim m={m} style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
          <Text style={{ color: p.text, fontSize: 15, fontWeight: '800', letterSpacing: 0.5, ...cond }} numberOfLines={1}>
            {upper(m.bowler?.name ?? m.opponentName)}
          </Text>
          {m.bowler ? (
            <Text style={{ color: p.accent, fontSize: 14.5, fontWeight: '900', ...cond, ...TABULAR }}>{m.bowler.figures}</Text>
          ) : null}
        </BowlerAnim>
        <Chips chips={m.chips} size={19} />
      </View>
    </View>
  );
  const body = (children: ReactNode) => (
    <LinearGradient colors={['#503626', '#3A2417', '#2E1D14']} start={{ x: 0, y: 0 }} end={{ x: 0, y: 1 }} style={{ borderRadius: 14, ...shadowDeep, overflow: 'hidden' }}>
      <View pointerEvents="none" style={{ position: 'absolute', top: 5, left: 5, right: 5, bottom: 5, borderRadius: 10, borderWidth: 1.5, borderColor: 'rgba(201,174,140,0.55)', borderStyle: 'dashed' }} />
      {children}
    </LinearGradient>
  );
  const rail = (
    <LinearGradient colors={['#D7DCE4', '#9AA3B2', '#C6CDD8']} start={{ x: 0, y: 0 }} end={{ x: 0, y: 1 }} style={{ height: 25, borderRadius: 6, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 10, gap: 8 }}>
      <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: '#6B7280' }} />
      <Text style={{ color: '#333A47', fontSize: 11, fontWeight: '900', letterSpacing: 2, flex: 1, ...cond }} numberOfLines={1}>
        {upper(m.title ?? 'LIVE MATCH')}
      </Text>
      <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: '#6B7280' }} />
    </LinearGradient>
  );
  if (narrow) {
    return (
      <View style={{ paddingTop: 12, paddingHorizontal: 2 }}>
        {body(
          <View style={{ padding: 12, gap: 10 }}>
            {rail}
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 11 }}>
              <SkeuoDisc logo={m.team.logo} colour={m.team.colour} short={m.team.short} size={58} />
              <SkeuoPlate m={m} big={false} style={{ flex: 1, height: 66 }} />
            </View>
            <SkeuoFactPlate m={m} style={{ height: 56 }} />
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <View style={{ flex: 1 }} />
              <Text style={{ color: p.text, fontSize: 13, fontWeight: '900', ...cond }} numberOfLines={1}>
                {upper(m.opponentName)}
              </Text>
              <SkeuoDisc logo={m.opponentLogo} colour={m.opponentColour} short={m.opponent} size={46} />
            </View>
          </View>,
        )}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 9, marginTop: 10, paddingLeft: 8 }}>
          {batterTabs}
          {bowlerTab}
        </View>
        {m.banner ? (
          <View style={{ flexDirection: 'row', marginTop: 9, paddingLeft: 10 }}>
            <View style={{ backgroundColor: p.accent, borderRadius: 7, paddingHorizontal: 11, paddingVertical: 5 }}>
              <Text style={{ color: readableOn(p.accent), fontSize: 11.5, fontWeight: '900', letterSpacing: 0.6, ...cond }}>{upper(m.banner)}</Text>
            </View>
          </View>
        ) : null}
      </View>
    );
  }
  return (
    <View style={{ paddingTop: 14, paddingHorizontal: 2 }}>
      {body(
        <View style={{ padding: 13, gap: 11 }}>
          {rail}
          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            <SkeuoDisc logo={m.team.logo} colour={m.team.colour} short={m.team.short} size={84} />
            <SkeuoPlate m={m} style={{ width: 296, height: 72, marginLeft: 15 }} />
            <SkeuoFactPlate m={m} style={{ flex: 1, height: 72, marginLeft: 20 }} />
            <View style={{ alignItems: 'flex-end', gap: 3, marginRight: 14, maxWidth: 180 }}>
              <Text style={{ color: p.text, fontSize: 15, fontWeight: '900', letterSpacing: 0.5, textAlign: 'right', ...cond }} numberOfLines={1}>
                {upper(m.opponentName)}
              </Text>
              <Text style={{ color: p.muted, fontSize: 12, fontWeight: '700', ...cond, ...TABULAR }}>{oppState}</Text>
            </View>
            <SkeuoDisc logo={m.opponentLogo} colour={m.opponentColour} short={m.opponent} size={66} />
          </View>
        </View>,
      )}
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 10, marginTop: 10, paddingLeft: 116, paddingRight: 4 }}>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10, flex: 1 }}>{batterTabs}</View>
        {bowlerTab}
      </View>
      {m.banner ? (
        <View style={{ flexDirection: 'row', marginTop: 9, paddingLeft: 12 }}>
          <View style={{ backgroundColor: p.accent, borderRadius: 7, paddingHorizontal: 11, paddingVertical: 5, ...shadow }}>
            <Text style={{ color: readableOn(p.accent), fontSize: 11.5, fontWeight: '900', letterSpacing: 0.6, ...cond }}>{upper(m.banner)}</Text>
          </View>
        </View>
      ) : null}
    </View>
  );
}

/** A brutalist block: a flat slab of one loud colour in a thick black frame.
 * The shadow is a hard offset, never blurred — the block looks stamped on. */
function BrutalBlock({ bg, style, children }: { bg: string; style?: StyleProp<ViewStyle>; children?: ReactNode }) {
  return (
    <View style={[{ backgroundColor: bg, borderWidth: 3.5, borderColor: '#0A0A0A', shadowColor: '#0A0A0A', shadowOpacity: 0.55, shadowRadius: 0, shadowOffset: { width: 6, height: 6 }, elevation: 0, justifyContent: 'center', overflow: 'hidden' }, style]}>
      {children}
    </View>
  );
}

/** The brutalist score block: the score oversized and extruded — the same
 * number stamped in black behind itself. On a moment the block swaps to the
 * event colour and the word stamps in the same way. */
function BrutalScore({ m, style, big = true }: { m: ScoreModel; style?: StyleProp<ViewStyle>; big?: boolean }) {
  const flip = useFlip();
  const tc = broadcastColour(m.team.colour);
  const ink = flip ? readableOn(flip.colour) : readableOn(tc);
  const overs = m.overs.split(' / ')[0] ?? m.overs;
  return (
    <BrutalBlock bg={flip ? flip.colour : tc} style={style}>
      {flip ? (
        <FlipMotion style={{ flex: 1, justifyContent: 'center', paddingHorizontal: 16 }}>
          <Text style={{ color: ink, fontWeight: '900', fontStyle: 'italic', fontSize: big ? 40 : 32, letterSpacing: 1, textShadowColor: 'rgba(10,10,10,0.85)', textShadowOffset: { width: 3, height: 3 }, textShadowRadius: 0, ...cond }} numberOfLines={1}>
            {flip.label}
          </Text>
        </FlipMotion>
      ) : (
        <View style={{ paddingHorizontal: 16, gap: 0 }}>
          <Text style={{ color: ink, fontSize: 11.5, fontWeight: '900', letterSpacing: 2.2, ...cond }} numberOfLines={1}>
            {upper(m.team.name)}
          </Text>
          <View style={{ flexDirection: 'row', alignItems: 'baseline' }}>
            <Text style={{ color: ink, fontSize: big ? 46 : 38, fontWeight: '900', lineHeight: big ? 49 : 41, textShadowColor: 'rgba(10,10,10,0.85)', textShadowOffset: { width: 3, height: 3 }, textShadowRadius: 0, ...cond, ...TABULAR }}>{slash(m.score)}</Text>
            <Text style={{ color: ink, fontSize: 14, fontWeight: '900', ...cond, ...TABULAR }}> {overs} OV</Text>
          </View>
        </View>
      )}
    </BrutalBlock>
  );
}

/** A brutalist badge: the team colour in a thick black square frame, stamped
 * with the same hard shadow as the blocks. */
function BrutalBadge({ logo, colour, short, size }: { logo: string | null; colour: string; short: string; size: number }) {
  return (
    <View style={{ width: size, height: size, backgroundColor: broadcastColour(colour), borderWidth: 3.5, borderColor: '#0A0A0A', alignItems: 'center', justifyContent: 'center', shadowColor: '#0A0A0A', shadowOpacity: 0.55, shadowRadius: 0, shadowOffset: { width: 5, height: 5 }, elevation: 0, overflow: 'hidden' }}>
      {logo ? (
        <TeamLogo logo={logo} colour={colour} short={short} size={Math.round(size * 0.8)} />
      ) : (
        <Text style={{ color: readableOn(broadcastColour(colour)), fontWeight: '900', fontSize: size * 0.32, ...cond }}>{upper(short)}</Text>
      )}
    </View>
  );
}

/**
 * Brutalism (30-design batch, 2026-12-09): chunky rectangular blocks in thick
 * black frames with hard offset shadows and oversized extruded numbers. The
 * score block shouts in the batting colour; the batters sit in a white block
 * in black type; the bowler in a black block with the figures in loud yellow;
 * the facts in the yellow block; the fielding side in the second team's
 * colour. No curves, no gradients, no apologies. The native painter and the
 * web canvas match.
 */
function Brutal({ m, narrow }: { m: ScoreModel; narrow: boolean }) {
  const p = m.palette;
  const oc = broadcastColour(m.opponentColour);
  const win1 = useFactWindow(m.facts, 1);
  const oppState = m.opponentScore ? `${m.opponentScore} (${m.opponentOvers ?? ''})` : 'YET TO BAT';
  const bowlerInner = (nameSize: number, figSize: number = nameSize - 1) => (
    <View style={{ gap: 3 }}>
      <Text style={{ color: p.accent, fontSize: 8.5, fontWeight: '900', letterSpacing: 2.2, ...cond }}>BOWLING</Text>
      <BowlerAnim m={m} style={{ flexDirection: 'row', alignItems: 'baseline', gap: 9 }}>
        <Text style={{ color: '#FFFFFF', fontSize: nameSize, fontWeight: '900', letterSpacing: 0.5, flexShrink: 1, ...cond }} numberOfLines={1}>
          {upper(m.bowler?.name ?? m.opponentName)}
        </Text>
        {m.bowler ? (
          <Text style={{ color: p.accent, fontSize: figSize, fontWeight: '900', marginLeft: 'auto', ...cond, ...TABULAR }}>{m.bowler.figures}</Text>
        ) : null}
      </BowlerAnim>
      <Chips chips={m.chips} size={19} />
    </View>
  );
  // One batsman per block (FAISAL, 2026-12-09): the two batters used to
  // share one white block with small stacked names — now each gets his
  // own framed block and a name that reads at a glance. The type steps
  // down for long names so nothing ever truncates.
  const batterBlock = (b: (typeof m.batters)[number], base: number) => {
    const ns = b.name.length > 18 ? base - 4 : b.name.length > 13 ? base - 2 : base;
    return (
      <BrutalBlock key={b.name} bg="#FFFFFF" style={{ flex: 1 }}>
        <View style={{ paddingHorizontal: 14, paddingVertical: 10, flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
          <Text style={{ color: '#0A0A0A', fontSize: ns, fontWeight: '900', letterSpacing: 0.5, flexShrink: 1, ...cond }} numberOfLines={1}>
            {upper(b.name)}
            {b.onStrike ? <Text style={{ color: '#D7263D' }}> *</Text> : null}
          </Text>
          <Text style={{ color: '#0A0A0A', fontSize: ns + 2, fontWeight: '900', marginLeft: 'auto', ...cond, ...TABULAR }}>{b.runs}</Text>
          <Text style={{ color: '#5A5A5A', fontSize: ns - 3.5, fontWeight: '700', ...cond, ...TABULAR }}>({b.balls})</Text>
        </View>
      </BrutalBlock>
    );
  };
  const factBlock = (flex: boolean) => {
    // The yellow block is FILLED, never left empty (FAISAL, 2026-12-09 — his
    // photo showed a tiny title alone in a sea of yellow): the rotating fact
    // rendered BIG, its label small on the top line with the match title
    // riding the same line, its value in oversized extruded type sized to
    // the value's length. In a chase the block pins the equation instead
    // of rotating, and the red banner row below stands down (the block is
    // carrying it).
    const f = win1.items[0];
    const rrr = m.facts.find((x) => x.key === 'rrr');
    const stripText = m.strip[0]?.text;
    const big =
      m.target != null && m.banner
        ? { label: `TARGET ${String(m.target)}`, value: upper(m.banner), sub: rrr ? `RRR ${rrr.value}` : null, cycle: `chase:${m.banner}` }
        : f
          ? { label: upper(f.label), value: upper(f.value), sub: m.title ? upper(m.title) : null, cycle: win1.cycle }
          : stripText
            ? { label: m.title ? upper(m.title) : 'LIVE', value: upper(stripText), sub: null as string | null, cycle: 'strip' }
            : { label: m.title ? upper(m.title) : 'MATCH', value: `${upper(m.team.short)} v ${upper(m.opponent)}`, sub: null as string | null, cycle: 'fixture' };
    const len = big.value.length;
    const raw = len <= 3 ? 48 : len <= 6 ? 42 : len <= 12 ? 34 : len <= 20 ? 27 : 21;
    const vsize = narrow ? Math.round(raw * 0.78) : raw;
    return (
      <BrutalBlock bg={p.accent} style={flex ? { flex: 1 } : undefined}>
        <FactFade cycle={big.cycle} style={{ flex: 1, paddingHorizontal: 15, justifyContent: 'center' }}>
          <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 10 }}>
            <Text style={{ color: '#0A0A0A', fontSize: 10.5, fontWeight: '900', letterSpacing: 2.2, ...cond }} numberOfLines={1}>
              {big.label}
            </Text>
            {big.sub ? (
              <Text style={{ color: 'rgba(10,10,10,0.62)', fontSize: 10, fontWeight: '800', letterSpacing: 1.4, flexShrink: 1, ...cond }} numberOfLines={1}>
                {big.sub}
              </Text>
            ) : null}
          </View>
          <Text style={{ color: '#0A0A0A', fontSize: vsize, fontWeight: '900', lineHeight: Math.round(vsize * 1.05), textShadowColor: 'rgba(255,255,255,0.85)', textShadowOffset: { width: 3, height: 3 }, textShadowRadius: 0, ...cond, ...TABULAR }} numberOfLines={1}>
            {big.value}
          </Text>
        </FactFade>
      </BrutalBlock>
    );
  };
  if (narrow) {
    return (
      <View style={{ paddingTop: 12, paddingHorizontal: 2, gap: 10 }}>
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <BrutalBadge logo={m.team.logo} colour={m.team.colour} short={m.team.short} size={76} />
          <BrutalScore m={m} big={false} style={{ flex: 1, height: 76 }} />
        </View>
        <View style={{ flexDirection: 'row', gap: 10 }}>
          {m.batters.map((b) => batterBlock(b, 16.5))}
        </View>
        <BrutalBlock bg="#0A0A0A">
          <View style={{ paddingHorizontal: 12, paddingVertical: 8 }}>{bowlerInner(16.5, 14)}</View>
        </BrutalBlock>
        <View style={{ flexDirection: 'row', gap: 10 }}>
          {factBlock(true)}
          <BrutalBlock bg={oc} style={{ width: 128 }}>
            <View style={{ paddingHorizontal: 11, gap: 1 }}>
              <Text style={{ color: readableOn(oc), fontSize: 12.5, fontWeight: '900', ...cond }} numberOfLines={1}>
                {upper(m.opponentName)}
              </Text>
              <Text style={{ color: readableOn(oc), fontSize: 10.5, fontWeight: '700', ...cond, ...TABULAR }}>{oppState}</Text>
            </View>
          </BrutalBlock>
        </View>
        {m.banner && m.target == null ? (
          <BrutalBlock bg="#D7263D" style={{ alignSelf: 'flex-start' }}>
            <Text style={{ color: '#FFFFFF', fontSize: 12, fontWeight: '900', letterSpacing: 0.8, paddingHorizontal: 12, paddingVertical: 6, ...cond }}>{upper(m.banner)}</Text>
          </BrutalBlock>
        ) : null}
      </View>
    );
  }
  return (
    <View style={{ paddingTop: 14, paddingHorizontal: 2 }}>
      <View style={{ flexDirection: 'row', gap: 11 }}>
        <BrutalBadge logo={m.team.logo} colour={m.team.colour} short={m.team.short} size={96} />
        <BrutalScore m={m} style={{ width: 308, height: 96 }} />
        {factBlock(true)}
        <BrutalBlock bg={oc} style={{ width: 178 }}>
          <View style={{ paddingHorizontal: 14, gap: 2 }}>
            <Text style={{ color: readableOn(oc), fontSize: 15, fontWeight: '900', letterSpacing: 0.5, ...cond }} numberOfLines={1}>
              {upper(m.opponentName)}
            </Text>
            <Text style={{ color: readableOn(oc), fontSize: 12, fontWeight: '700', ...cond, ...TABULAR }}>{oppState}</Text>
          </View>
        </BrutalBlock>
        <BrutalBadge logo={m.opponentLogo} colour={m.opponentColour} short={m.opponent} size={96} />
      </View>
      <View style={{ flexDirection: 'row', gap: 11, marginTop: 11 }}>
        {m.batters.map((b) => batterBlock(b, 19))}
        <BrutalBlock bg="#0A0A0A" style={{ flex: 1.15 }}>
          <View style={{ paddingHorizontal: 15, paddingVertical: 8 }}>{bowlerInner(19, 15.5)}</View>
        </BrutalBlock>
      </View>
      {m.banner && m.target == null ? (
        <View style={{ flexDirection: 'row', marginTop: 11 }}>
          <BrutalBlock bg="#D7263D">
            <Text style={{ color: '#FFFFFF', fontSize: 12.5, fontWeight: '900', letterSpacing: 0.8, paddingHorizontal: 13, paddingVertical: 7, ...cond }}>{upper(m.banner)}</Text>
          </BrutalBlock>
        </View>
      ) : null}
    </View>
  );
}

/** A minimalist badge: a hairline ring in the team's colour, the logo or
 * initials floating inside it — no fill, no shadow of its own. */
function SlimDisc({ logo, colour, short, size }: { logo: string | null; colour: string; short: string; size: number }) {
  const c = broadcastColour(colour);
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, borderWidth: 2, borderColor: c, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.65)' }}>
      {logo ? (
        <TeamLogo logo={logo} colour={colour} short={short} size={Math.round(size * 0.8)} />
      ) : (
        <Text style={{ color: c, fontWeight: '900', fontSize: size * 0.3, ...cond }}>{upper(short)}</Text>
      )}
    </View>
  );
}

/** The minimalist score segment: the team name whispered above a floating
 * score, underlined by a single stroke of the team's colour. On a moment the
 * segment fills with the event colour and the word rides the flip inside it. */
function SlimScore({ m, style, big = true }: { m: ScoreModel; style?: StyleProp<ViewStyle>; big?: boolean }) {
  const p = m.palette;
  const flip = useFlip();
  const tc = broadcastColour(m.team.colour);
  const overs = m.overs.split(' / ')[0] ?? m.overs;
  return (
    <View style={[{ borderRadius: 20, overflow: 'hidden' }, style]}>
      {flip ? (
        <View style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: flip.colour }} />
      ) : null}
      {flip ? (
        <FlipMotion style={{ flex: 1, justifyContent: 'center', paddingHorizontal: 14 }}>
          <Text style={{ color: readableOn(flip.colour), fontWeight: '900', fontStyle: 'italic', fontSize: big ? 25 : 21, letterSpacing: 1.5, ...cond }} numberOfLines={1}>
            {flip.label}
          </Text>
        </FlipMotion>
      ) : (
        <View style={{ flex: 1, justifyContent: 'center', paddingHorizontal: 14 }}>
          <Text style={{ color: p.muted, fontSize: 9.5, fontWeight: '700', letterSpacing: 2.4, ...cond }} numberOfLines={1}>
            {upper(m.team.name)}
          </Text>
          <View style={{ flexDirection: 'row', alignItems: 'baseline' }}>
            <Text style={{ color: p.text, fontSize: big ? 31 : 26, fontWeight: '800', lineHeight: big ? 34 : 29, ...cond, ...TABULAR }}>{slash(m.score)}</Text>
            <Text style={{ color: p.muted, fontSize: 12, fontWeight: '600', ...cond, ...TABULAR }}> {overs} ov</Text>
          </View>
          <View pointerEvents="none" style={{ position: 'absolute', bottom: 4, left: 14, right: 14, height: 2.5, backgroundColor: tc, borderRadius: 2 }} />
        </View>
      )}
    </View>
  );
}

/**
 * Minimalism (30-design batch, 2026-12-09): a slim premium strip — one
 * off-white pill of a bar, hairline dividers, small-caps whispers for labels
 * and the numbers floating on the strip with almost no decoration at all.
 * The team colours appear only as hairline rings around the badges and the
 * single stroke under the score. The facts whisper underneath in spaced
 * capitals. The native painter and the web canvas match.
 */
function Slim({ m, narrow }: { m: ScoreModel; narrow: boolean }) {
  const p = m.palette;
  const win = useFactWindow(m.facts, 2);
  const oppState = m.opponentScore ? `${m.opponentScore} (${m.opponentOvers ?? ''})` : 'YET TO BAT';
  const divider = <View style={{ width: 1, height: 34, backgroundColor: 'rgba(22,24,29,0.12)' }} />;
  const whisper = m.facts.length || m.strip.length || m.banner ? (
    <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 8, marginHorizontal: 2, paddingHorizontal: 18, paddingVertical: 5, backgroundColor: p.bg, borderRadius: 999, shadowColor: '#16181D', shadowOpacity: 0.26, shadowRadius: 11, shadowOffset: { width: 0, height: 6 }, elevation: 7 }}>
      {m.facts.length || m.strip.length ? (
        <FactFade cycle={m.facts.length ? win.cycle : 'strip'}>
          <Text style={{ color: p.text, fontSize: 12, fontWeight: '600', letterSpacing: 1.6, ...cond, ...TABULAR }} numberOfLines={1}>
            {(m.facts.length ? win.items.map((f) => f.text) : m.strip.slice(0, 2).map((s) => s.text)).join('    ·    ')}
          </Text>
        </FactFade>
      ) : null}
      <View style={{ flex: 1 }} />
      {m.banner ? (
        <Text style={{ color: '#8A6410', fontSize: 11, fontWeight: '900', letterSpacing: 1.6, ...cond }}>{upper(m.banner)}</Text>
      ) : null}
    </View>
  ) : null;
  const battersLine = (
    <Text style={{ fontSize: 15, ...cond, ...TABULAR }} numberOfLines={1}>
      {m.batters.map((b, i) => (
        <Text key={b.name}>
          {i > 0 ? <Text style={{ color: p.muted }}>   ·   </Text> : null}
          <Text style={{ color: p.text, fontWeight: b.onStrike ? '800' : '500', letterSpacing: 0.4 }}>
            {upper(b.name)}
            {b.onStrike ? ' *' : ''}
          </Text>
          <Text style={{ color: p.text, fontWeight: '800' }}> {b.runs}</Text>
          <Text style={{ color: p.muted, fontWeight: '500' }}> ({b.balls})</Text>
        </Text>
      ))}
    </Text>
  );
  const bowlerLine = (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 9 }}>
      <BowlerAnim m={m}>
        <Text style={{ fontSize: 15, ...cond, ...TABULAR }} numberOfLines={1}>
          <Text style={{ color: p.text, fontWeight: '600', letterSpacing: 0.4 }}>{upper(m.bowler?.name ?? m.opponentName)}</Text>
          {m.bowler ? <Text style={{ color: p.text, fontWeight: '800' }}>  {m.bowler.figures}</Text> : null}
        </Text>
      </BowlerAnim>
      <Chips chips={m.chips} size={17} />
    </View>
  );
  if (narrow) {
    return (
      <View style={{ paddingTop: 12, paddingHorizontal: 2 }}>
        <View style={{ backgroundColor: p.bg, borderRadius: 22, paddingHorizontal: 12, paddingVertical: 9, gap: 7, shadowColor: '#16181D', shadowOpacity: 0.28, shadowRadius: 12, shadowOffset: { width: 0, height: 7 }, elevation: 8 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <SlimDisc logo={m.team.logo} colour={m.team.colour} short={m.team.short} size={38} />
            <SlimScore m={m} big={false} style={{ flex: 1, height: 46 }} />
            <SlimDisc logo={m.opponentLogo} colour={m.opponentColour} short={m.opponent} size={30} />
          </View>
          <View style={{ height: 1, backgroundColor: 'rgba(22,24,29,0.10)' }} />
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <View style={{ flex: 1 }}>{battersLine}</View>
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <View style={{ flex: 1 }}>{bowlerLine}</View>
            <Text style={{ color: p.muted, fontSize: 11, fontWeight: '600', ...cond, ...TABULAR }}>{oppState}</Text>
          </View>
        </View>
        {whisper}
      </View>
    );
  }
  return (
    <View style={{ paddingTop: 14, paddingHorizontal: 2 }}>
      <View style={{ backgroundColor: p.bg, borderRadius: 999, height: 62, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', gap: 13, shadowColor: '#16181D', shadowOpacity: 0.28, shadowRadius: 13, shadowOffset: { width: 0, height: 7 }, elevation: 8 }}>
        <SlimDisc logo={m.team.logo} colour={m.team.colour} short={m.team.short} size={40} />
        <SlimScore m={m} style={{ width: 218, height: 52 }} />
        {divider}
        <View style={{ flex: 1 }}>{battersLine}</View>
        {divider}
        {bowlerLine}
        {divider}
        <Text style={{ color: p.text, fontSize: 13, fontWeight: '700', letterSpacing: 0.6, ...cond }} numberOfLines={1}>
          {upper(m.opponentName)}
        </Text>
        <SlimDisc logo={m.opponentLogo} colour={m.opponentColour} short={m.opponent} size={30} />
      </View>
      {whisper}
    </View>
  );
}

/** The maximalist score zone: a solid team-colour panel ringed in the accent
 * glow colour. On a moment the panel swaps to the event colour and the word
 * rides the flip inside it, ring and all. */
function MaximalScore({ m, style, big = true }: { m: ScoreModel; style?: StyleProp<ViewStyle>; big?: boolean }) {
  const flip = useFlip();
  const tc = broadcastColour(m.team.colour);
  const ink = readableOn(tc);
  const overs = m.overs.split(' / ')[0] ?? m.overs;
  return (
    <View
      style={[
        {
          borderRadius: 12,
          overflow: 'hidden',
          backgroundColor: tc,
          borderWidth: 2,
          borderColor: m.palette.accent,
        },
        style,
      ]}
    >
      {flip ? (
        <View style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: flip.colour }} />
      ) : null}
      {flip ? (
        <FlipMotion style={{ flex: 1, justifyContent: 'center', paddingHorizontal: 14 }}>
          <Text style={{ color: readableOn(flip.colour), fontWeight: '900', fontStyle: 'italic', fontSize: big ? 30 : 25, letterSpacing: 1, ...cond }} numberOfLines={1}>
            {flip.label}
          </Text>
        </FlipMotion>
      ) : (
        <View style={{ flex: 1, justifyContent: 'center', paddingHorizontal: 13 }}>
          <Text style={{ color: ink, fontSize: 11, fontWeight: '800', letterSpacing: 1.6, opacity: 0.85, ...cond }} numberOfLines={1}>
            {upper(m.team.name)}
          </Text>
          <View style={{ flexDirection: 'row', alignItems: 'baseline' }}>
            <Text style={{ color: ink, fontSize: big ? 34 : 29, fontWeight: '900', lineHeight: big ? 37 : 32, ...cond, ...TABULAR }}>{slash(m.score)}</Text>
            <Text style={{ color: ink, fontSize: 13, fontWeight: '700', opacity: 0.85, ...cond, ...TABULAR }}> {overs} OV</Text>
          </View>
        </View>
      )}
    </View>
  );
}

/**
 * Maximalism (30-design batch, 2026-12-09): the opposite of the slim strip —
 * a hazard-striped crown in the batting colour, a glowing deep-violet bar
 * packed with zones, and a facts band underneath carrying three facts at
 * once. Rich and loud, but every zone has its own frame so the density stays
 * organised. The native painter and the web canvas match.
 */
function Maximal({ m, narrow }: { m: ScoreModel; narrow: boolean }) {
  const p = m.palette;
  const tc = broadcastColour(m.team.colour);
  const oc = broadcastColour(m.opponentColour);
  const inkOc = readableOn(oc);
  const oppState = m.opponentScore ? `${m.opponentScore} (${m.opponentOvers ?? ''})` : 'YET TO BAT';
  const hazard = (
    <View style={{ flexDirection: 'row', height: 7, borderRadius: 3, overflow: 'hidden', marginBottom: 3 }}>
      {Array.from({ length: 40 }, (_, i) => (
        <View key={i} style={{ flex: 1, backgroundColor: i % 2 === 0 ? tc : shadeHex(tc, -0.3) }} />
      ))}
    </View>
  );
  const factsBand = m.facts.length || m.strip.length || m.banner ? (
    <View style={{ marginTop: 6, backgroundColor: '#1B0B30', borderWidth: 1, borderColor: p.accent, borderRadius: 9, paddingHorizontal: 12, paddingVertical: 6, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
      {m.title ? (
        <Text style={{ color: p.accent, fontSize: 11, fontWeight: '900', letterSpacing: 1.4, ...cond }} numberOfLines={1}>
          {upper(m.title)}
        </Text>
      ) : null}
      <View style={{ flexDirection: 'row', gap: 14, flexShrink: 1 }}>
        {m.facts.length
          ? m.facts.slice(0, 3).map((f) => (
              <Text key={f.label} style={{ fontSize: 12.5, ...cond, ...TABULAR }} numberOfLines={1}>
                <Text style={{ color: p.text, fontWeight: '800' }}>{f.text}</Text>
              </Text>
            ))
          : m.strip.slice(0, 3).map((f) => (
              <Text key={f.text} style={{ fontSize: 12.5, ...cond, ...TABULAR }} numberOfLines={1}>
                <Text style={{ color: p.text, fontWeight: '800' }}>{f.text}</Text>
              </Text>
            ))}
      </View>
      <View style={{ flex: 1 }} />
      {m.banner ? (
        <View style={{ backgroundColor: p.accent, borderRadius: 6, paddingHorizontal: 9, paddingVertical: 3 }}>
          <Text style={{ color: readableOn(p.accent), fontSize: 11, fontWeight: '900', letterSpacing: 0.8, ...cond }}>{upper(m.banner)}</Text>
        </View>
      ) : null}
    </View>
  ) : null;
  const battersCol = (
    <View style={{ gap: 5, justifyContent: 'center' }}>
      {m.batters.map((b) => (
        <View key={b.name} style={{ flexDirection: 'row', alignItems: 'baseline' }}>
          <Text style={{ color: b.onStrike ? p.text : p.muted, fontSize: 15, fontWeight: b.onStrike ? '800' : '600', ...cond }} numberOfLines={1}>
            {b.name}
            {b.onStrike ? ' *' : ''}
          </Text>
          <Text style={{ color: p.text, fontSize: 17, fontWeight: '900', ...cond, ...TABULAR }}> {b.runs}</Text>
          <Text style={{ color: p.muted, fontSize: 12.5, fontWeight: '600', ...cond, ...TABULAR }}> ({b.balls})</Text>
        </View>
      ))}
    </View>
  );
  const bowlerCol = (
    <View style={{ gap: 5, justifyContent: 'center' }}>
      <BowlerAnim m={m}>
        <Text style={{ ...cond, ...TABULAR }} numberOfLines={1}>
          <Text style={{ color: p.text, fontSize: 15, fontWeight: '800' }}>{m.bowler?.name ?? m.opponentName}</Text>
          {m.bowler ? <Text style={{ color: p.accent, fontSize: 15.5, fontWeight: '900' }}>  {m.bowler.figures}</Text> : null}
        </Text>
      </BowlerAnim>
      <Chips chips={m.chips} size={17} />
    </View>
  );
  if (narrow) {
    return (
      <View style={{ paddingTop: 12, paddingHorizontal: 2 }}>
        {hazard}
        <View style={{ backgroundColor: p.panel, borderRadius: 16, padding: 10, gap: 8, shadowColor: p.accent, shadowOpacity: 0.5, shadowRadius: 14, shadowOffset: { width: 0, height: 0 }, elevation: 8 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <DepthDisc logo={m.team.logo} colour={m.team.colour} short={m.team.short} size={52} />
            <MaximalScore m={m} big={false} style={{ flex: 1, height: 58 }} />
            <DepthDisc logo={m.opponentLogo} colour={m.opponentColour} short={m.opponent} size={40} />
          </View>
          <View style={{ flexDirection: 'row', gap: 12 }}>
            <View style={{ flex: 1.2 }}>{battersCol}</View>
            <View style={{ flex: 1 }}>{bowlerCol}</View>
          </View>
          <Text style={{ color: inkOc, fontSize: 11.5, fontWeight: '700', ...cond, ...TABULAR }}>
            {upper(m.opponentName)} · {oppState}
          </Text>
        </View>
        {factsBand}
      </View>
    );
  }
  return (
    <View style={{ paddingTop: 14, paddingHorizontal: 2 }}>
      {hazard}
      <View style={{ backgroundColor: p.panel, borderRadius: 16, height: 84, paddingHorizontal: 12, flexDirection: 'row', alignItems: 'center', gap: 13, shadowColor: p.accent, shadowOpacity: 0.5, shadowRadius: 15, shadowOffset: { width: 0, height: 0 }, elevation: 8 }}>
        <DepthDisc logo={m.team.logo} colour={m.team.colour} short={m.team.short} size={58} />
        <MaximalScore m={m} style={{ width: 224, height: 62 }} />
        <View style={{ flex: 1 }}>{battersCol}</View>
        <View style={{ width: 1.5, height: 52, backgroundColor: p.accent, opacity: 0.55 }} />
        <View style={{ width: 218 }}>{bowlerCol}</View>
        <View style={{ width: 128, height: 62, borderRadius: 12, backgroundColor: oc, justifyContent: 'center', paddingHorizontal: 11 }}>
          <Text style={{ color: inkOc, fontSize: 12, fontWeight: '800', letterSpacing: 0.6, ...cond }} numberOfLines={1}>
            {upper(m.opponentName)}
          </Text>
          <Text style={{ color: inkOc, fontSize: 12, fontWeight: '700', opacity: 0.88, ...cond, ...TABULAR }} numberOfLines={1}>
            {oppState}
          </Text>
        </View>
        <DepthDisc logo={m.opponentLogo} colour={m.opponentColour} short={m.opponent} size={46} />
      </View>
      {factsBand}
    </View>
  );
}

/** One bento compartment: a rounded tile with its own soft shadow, seated
 * on the backing plate. */
/** A Flat-3D block: three offset layers stepping down-right in deepening
 * shades of the block's own colour — an unmistakable extrusion, like a
 * thick coloured slab. */
function FlatStack({ bg, style, children, radius = 14 }: { bg: string; style?: StyleProp<ViewStyle>; children?: ReactNode; radius?: number }) {
  return (
    <View style={style}>
      <View pointerEvents="none" style={{ position: 'absolute', top: 9, left: 9, right: -9, bottom: -9, backgroundColor: shadeHex(bg, -0.34), borderRadius: radius }} />
      <View pointerEvents="none" style={{ position: 'absolute', top: 6, left: 6, right: -6, bottom: -6, backgroundColor: shadeHex(bg, -0.22), borderRadius: radius }} />
      <View pointerEvents="none" style={{ position: 'absolute', top: 3, left: 3, right: -3, bottom: -3, backgroundColor: shadeHex(bg, -0.11), borderRadius: radius }} />
      <View style={{ flex: 1, backgroundColor: bg, borderRadius: radius, overflow: 'hidden', justifyContent: 'center' }}>{children}</View>
    </View>
  );
}

/** The Flat-3D score slab: the batting colour, big raised type. On a
 * moment the slab swaps to the event colour, flip inside. */
function FlatScore({ m, style, big = true }: { m: ScoreModel; style?: StyleProp<ViewStyle>; big?: boolean }) {
  const flip = useFlip();
  const tc = broadcastColour(m.team.colour);
  const ink = flip ? readableOn(flip.colour) : readableOn(tc);
  const overs = m.overs.split(' / ')[0] ?? m.overs;
  return (
    <FlatStack bg={flip ? flip.colour : tc} style={style}>
      {flip ? (
        <FlipMotion style={{ flex: 1, justifyContent: 'center', paddingHorizontal: 16 }}>
          <Text style={{ color: ink, fontWeight: '900', fontStyle: 'italic', fontSize: big ? 38 : 31, letterSpacing: 1, ...cond }} numberOfLines={1}>
            {flip.label}
          </Text>
        </FlipMotion>
      ) : (
        <View style={{ paddingHorizontal: 16 }}>
          <Text style={{ color: ink, fontSize: 12, fontWeight: '900', letterSpacing: 1.8, opacity: 0.92, ...cond }} numberOfLines={1}>
            {upper(m.team.name)}
          </Text>
          <View style={{ flexDirection: 'row', alignItems: 'baseline' }}>
            <Text style={{ color: ink, fontSize: big ? 45 : 38, fontWeight: '900', lineHeight: big ? 48 : 41, textShadowColor: 'rgba(0,0,0,0.32)', textShadowOffset: { width: 0, height: 2.5 }, textShadowRadius: 0, ...cond, ...TABULAR }}>{slash(m.score)}</Text>
            <Text style={{ color: ink, fontSize: 14, fontWeight: '800', opacity: 0.92, ...cond, ...TABULAR }}> {overs} OV</Text>
          </View>
        </View>
      )}
    </FlatStack>
  );
}

/** The Flat-3D fact slab: gold, the rotating fact BIG and raised in dark
 * type; in a chase it pins the equation. Fallbacks keep it full. */
function FlatFact({ m, style }: { m: ScoreModel; style?: StyleProp<ViewStyle> }) {
  const win1 = useFactWindow(m.facts, 1);
  const f = win1.items[0];
  const rrr = m.facts.find((x) => x.key === 'rrr');
  const stripText = m.strip[0]?.text;
  const big =
    m.target != null && m.banner
      ? { label: `TARGET ${String(m.target)}`, value: upper(m.banner ?? ''), sub: rrr ? `RRR ${rrr.value}` : null, cycle: `chase:${m.banner}` }
      : f
        ? { label: upper(f.label), value: upper(f.value), sub: null as string | null, cycle: win1.cycle }
        : stripText
          ? { label: 'LIVE', value: upper(stripText), sub: null as string | null, cycle: 'strip' }
          : { label: 'MATCH', value: `${upper(m.team.short)} v ${upper(m.opponent)}`, sub: null as string | null, cycle: 'fixture' };
  const len = big.value.length;
  const vsize = len <= 3 ? 38 : len <= 6 ? 33 : len <= 12 ? 27 : len <= 20 ? 22 : 18;
  return (
    <FlatStack bg="#FFD166" style={style}>
      <FactFade cycle={big.cycle} style={{ paddingHorizontal: 16 }}>
        <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 10 }}>
          <Text style={{ color: 'rgba(36,26,0,0.75)', fontSize: 11, fontWeight: '900', letterSpacing: 2.2, ...cond }} numberOfLines={1}>
            {big.label}
          </Text>
          {big.sub ? (
            <Text style={{ color: 'rgba(36,26,0,0.65)', fontSize: 11, fontWeight: '800', letterSpacing: 1.2, ...cond }} numberOfLines={1}>
              {big.sub}
            </Text>
          ) : null}
        </View>
        <Text style={{ color: '#241A00', fontSize: vsize, fontWeight: '900', lineHeight: Math.round(vsize * 1.1), textShadowColor: 'rgba(255,255,255,0.65)', textShadowOffset: { width: 2.5, height: 2.5 }, textShadowRadius: 0, ...cond, ...TABULAR }} numberOfLines={1}>
          {big.value}
        </Text>
      </FactFade>
    </FlatStack>
  );
}

/**
 * Flat Design 3D (30-design batch, 2026-12-09): flat-design colour
 * blocks with an unmistakable stepped extrusion — score slab in the
 * batting colour, fact slab in gold, players on slate slabs, badges on
 * white slabs. Big raised type throughout. The native painter and the
 * web canvas match.
 */
function Flat3d({ m, narrow }: { m: ScoreModel; narrow: boolean }) {
  const p = m.palette;
  const oppState = m.opponentScore ? `${m.opponentScore} (${m.opponentOvers ?? ''})` : 'YET TO BAT';
  const batterRows = (
    <View style={{ gap: 5, paddingHorizontal: 15 }}>
      {m.batters.map((b) => (
        <View key={b.name} style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
          <Text style={{ color: '#FFFFFF', fontSize: 16.5, fontWeight: b.onStrike ? '900' : '600', flex: 1, minWidth: 0, ...cond }} numberOfLines={1}>
            {upper(b.name)}
            {b.onStrike ? <Text style={{ color: p.accent }}> *</Text> : null}
          </Text>
          <Text style={{ color: '#FFFFFF', fontSize: 17.5, fontWeight: '900', marginLeft: 'auto', ...cond, ...TABULAR }}>{b.runs}</Text>
          <Text style={{ color: p.muted, fontSize: 12.5, fontWeight: '600', ...cond, ...TABULAR }}>({b.balls})</Text>
        </View>
      ))}
    </View>
  );
  const bowlerInner = (
    <View style={{ gap: 4, paddingHorizontal: 15 }}>
      <Text style={{ color: p.accent, fontSize: 9, fontWeight: '900', letterSpacing: 2.2, ...cond }}>BOWLING</Text>
      <BowlerAnim m={m} style={{ flexDirection: 'row', alignItems: 'baseline', gap: 9 }}>
        <Text style={{ color: '#FFFFFF', fontSize: 16.5, fontWeight: '800', flexShrink: 1, ...cond }} numberOfLines={1}>
          {upper(m.bowler?.name ?? m.opponentName)}
        </Text>
        {m.bowler ? (
          <Text style={{ color: p.accent, fontSize: 15.5, fontWeight: '900', marginLeft: 'auto', ...cond, ...TABULAR }}>{m.bowler.figures}</Text>
        ) : null}
      </BowlerAnim>
      <Chips chips={m.chips} size={19} />
    </View>
  );
  const badgeSlab = (logo: string | null, colour: string, short: string, size: number) => (
    <FlatStack bg="#FFFFFF" style={{ width: size + 24, height: size + 24 }}>
      <View style={{ alignItems: 'center', justifyContent: 'center', flex: 1 }}>
        <TeamLogo logo={logo} colour={colour} short={short} size={size} />
      </View>
    </FlatStack>
  );
  if (narrow) {
    return (
      <View style={{ paddingTop: 16, paddingHorizontal: 2, paddingRight: 12 }}>
        <View style={{ flexDirection: 'row', gap: 20 }}>
          {badgeSlab(m.team.logo, m.team.colour, m.team.short, 50)}
          <FlatScore m={m} big={false} style={{ flex: 1, height: 76 }} />
        </View>
        <View style={{ marginTop: 20 }}>
          <FlatFact m={m} style={{ height: 66 }} />
        </View>
        <View style={{ marginTop: 20 }}>
          <FlatStack bg={p.panel}>
            <View style={{ paddingVertical: 10 }}>{batterRows}</View>
          </FlatStack>
        </View>
        <View style={{ marginTop: 20 }}>
          <FlatStack bg={p.panel}>
            <View style={{ paddingVertical: 9 }}>{bowlerInner}</View>
          </FlatStack>
        </View>
      </View>
    );
  }
  return (
    <View style={{ paddingTop: 16, paddingHorizontal: 2, paddingRight: 12 }}>
      <View style={{ flexDirection: 'row', gap: 20 }}>
        {badgeSlab(m.team.logo, m.team.colour, m.team.short, 64)}
        <FlatScore m={m} style={{ flex: 1.05, height: 90 }} />
        <FlatFact m={m} style={{ flex: 1, height: 90 }} />
        <FlatStack bg={p.panel} style={{ width: 176 }}>
          <View style={{ paddingHorizontal: 14, gap: 2 }}>
            <Text style={{ color: '#FFFFFF', fontSize: 15, fontWeight: '900', letterSpacing: 0.5, ...cond }} numberOfLines={1}>
              {upper(m.opponentName)}
            </Text>
            <Text style={{ color: p.muted, fontSize: 12, fontWeight: '700', ...cond, ...TABULAR }}>{oppState}</Text>
          </View>
        </FlatStack>
        {badgeSlab(m.opponentLogo, m.opponentColour, m.opponent, 64)}
      </View>
      <View style={{ flexDirection: 'row', gap: 20, marginTop: 20 }}>
        <FlatStack bg={p.panel} style={{ flex: 1.35 }}>
          <View style={{ paddingVertical: 10 }}>{batterRows}</View>
        </FlatStack>
        <FlatStack bg={p.panel} style={{ flex: 1 }}>
          <View style={{ paddingVertical: 9 }}>{bowlerInner}</View>
        </FlatStack>
      </View>
    </View>
  );
}

/** An isometric box: a front face, a lit top face leaning back, and a
 * shaded right face — the bar's blocks read as a 3D model. */
function IsoBox({ bg, style, children }: { bg: string; style?: StyleProp<ViewStyle>; children?: ReactNode }) {
  return (
    <View style={style}>
      <View pointerEvents="none" style={{ position: 'absolute', top: -9, left: 7, right: -5, height: 10, backgroundColor: shadeHex(bg, 0.20), transform: [{ skewX: '-45deg' }] }} />
      <View pointerEvents="none" style={{ position: 'absolute', top: -4, right: -11, width: 11, bottom: 5, backgroundColor: shadeHex(bg, -0.22), transform: [{ skewY: '-45deg' }] }} />
      <View style={{ flex: 1, backgroundColor: bg, overflow: 'hidden', justifyContent: 'center' }}>{children}</View>
    </View>
  );
}

/** The isometric score box: the batting colour's faces, big raised
 * type. On a moment the front face swaps to the event colour. */
function IsoScore({ m, style, big = true }: { m: ScoreModel; style?: StyleProp<ViewStyle>; big?: boolean }) {
  const flip = useFlip();
  const tc = broadcastColour(m.team.colour);
  const ink = flip ? readableOn(flip.colour) : readableOn(tc);
  const overs = m.overs.split(' / ')[0] ?? m.overs;
  return (
    <IsoBox bg={flip ? flip.colour : tc} style={style}>
      {flip ? (
        <FlipMotion style={{ flex: 1, justifyContent: 'center', paddingHorizontal: 16 }}>
          <Text style={{ color: ink, fontWeight: '900', fontStyle: 'italic', fontSize: big ? 38 : 31, letterSpacing: 1, ...cond }} numberOfLines={1}>
            {flip.label}
          </Text>
        </FlipMotion>
      ) : (
        <View style={{ paddingHorizontal: 16 }}>
          <Text style={{ color: ink, fontSize: 12, fontWeight: '900', letterSpacing: 1.8, opacity: 0.92, ...cond }} numberOfLines={1}>
            {upper(m.team.name)}
          </Text>
          <View style={{ flexDirection: 'row', alignItems: 'baseline' }}>
            <Text style={{ color: ink, fontSize: big ? 45 : 38, fontWeight: '900', lineHeight: big ? 48 : 41, textShadowColor: 'rgba(0,0,0,0.32)', textShadowOffset: { width: 0, height: 2.5 }, textShadowRadius: 0, ...cond, ...TABULAR }}>{slash(m.score)}</Text>
            <Text style={{ color: ink, fontSize: 14, fontWeight: '800', opacity: 0.92, ...cond, ...TABULAR }}> {overs} OV</Text>
          </View>
        </View>
      )}
    </IsoBox>
  );
}

/** The isometric fact box: mint, the rotating fact BIG and raised in
 * dark type; in a chase it pins the equation. Fallbacks keep it full. */
function IsoFact({ m, style }: { m: ScoreModel; style?: StyleProp<ViewStyle> }) {
  const win1 = useFactWindow(m.facts, 1);
  const f = win1.items[0];
  const rrr = m.facts.find((x) => x.key === 'rrr');
  const stripText = m.strip[0]?.text;
  const big =
    m.target != null && m.banner
      ? { label: `TARGET ${String(m.target)}`, value: upper(m.banner ?? ''), sub: rrr ? `RRR ${rrr.value}` : null, cycle: `chase:${m.banner}` }
      : f
        ? { label: upper(f.label), value: upper(f.value), sub: null as string | null, cycle: win1.cycle }
        : stripText
          ? { label: 'LIVE', value: upper(stripText), sub: null as string | null, cycle: 'strip' }
          : { label: 'MATCH', value: `${upper(m.team.short)} v ${upper(m.opponent)}`, sub: null as string | null, cycle: 'fixture' };
  const len = big.value.length;
  const vsize = len <= 3 ? 38 : len <= 6 ? 33 : len <= 12 ? 27 : len <= 20 ? 22 : 18;
  return (
    <IsoBox bg="#4DE8C2" style={style}>
      <FactFade cycle={big.cycle} style={{ paddingHorizontal: 16 }}>
        <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 10 }}>
          <Text style={{ color: 'rgba(6,43,35,0.78)', fontSize: 11, fontWeight: '900', letterSpacing: 2.2, ...cond }} numberOfLines={1}>
            {big.label}
          </Text>
          {big.sub ? (
            <Text style={{ color: 'rgba(6,43,35,0.68)', fontSize: 11, fontWeight: '800', letterSpacing: 1.2, ...cond }} numberOfLines={1}>
              {big.sub}
            </Text>
          ) : null}
        </View>
        <Text style={{ color: '#062B23', fontSize: vsize, fontWeight: '900', lineHeight: Math.round(vsize * 1.1), textShadowColor: 'rgba(255,255,255,0.6)', textShadowOffset: { width: 2.5, height: 2.5 }, textShadowRadius: 0, ...cond, ...TABULAR }} numberOfLines={1}>
          {big.value}
        </Text>
      </FactFade>
    </IsoBox>
  );
}

/**
 * Isometric Design (30-design batch, 2026-12-09): the bar as a row of
 * isometric blocks — lit top faces, shaded right faces — score in the
 * batting colour, the fact in mint, players on slate blocks, badges on
 * white blocks. Big raised type throughout. The native painter and the
 * web canvas match.
 */
function Isometric({ m, narrow }: { m: ScoreModel; narrow: boolean }) {
  const p = m.palette;
  const oppState = m.opponentScore ? `${m.opponentScore} (${m.opponentOvers ?? ''})` : 'YET TO BAT';
  const batterRows = (
    <View style={{ gap: 5, paddingHorizontal: 15 }}>
      {m.batters.map((b) => (
        <View key={b.name} style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
          <Text style={{ color: '#FFFFFF', fontSize: 16.5, fontWeight: b.onStrike ? '900' : '600', flexShrink: 1, ...cond }} numberOfLines={1}>
            {upper(b.name)}
            {b.onStrike ? <Text style={{ color: p.accent }}> *</Text> : null}
          </Text>
          <Text style={{ color: '#FFFFFF', fontSize: 17.5, fontWeight: '900', marginLeft: 'auto', ...cond, ...TABULAR }}>{b.runs}</Text>
          <Text style={{ color: p.muted, fontSize: 12.5, fontWeight: '600', ...cond, ...TABULAR }}>({b.balls})</Text>
        </View>
      ))}
    </View>
  );
  const bowlerInner = (
    <View style={{ gap: 4, paddingHorizontal: 15 }}>
      <Text style={{ color: p.accent, fontSize: 9, fontWeight: '900', letterSpacing: 2.2, ...cond }}>BOWLING</Text>
      <BowlerAnim m={m} style={{ flexDirection: 'row', alignItems: 'baseline', gap: 9 }}>
        <Text style={{ color: '#FFFFFF', fontSize: 16.5, fontWeight: '800', flexShrink: 1, ...cond }} numberOfLines={1}>
          {upper(m.bowler?.name ?? m.opponentName)}
        </Text>
        {m.bowler ? (
          <Text style={{ color: p.accent, fontSize: 15.5, fontWeight: '900', marginLeft: 'auto', ...cond, ...TABULAR }}>{m.bowler.figures}</Text>
        ) : null}
      </BowlerAnim>
      <Chips chips={m.chips} size={19} />
    </View>
  );
  const badgeBox = (logo: string | null, colour: string, short: string, size: number) => (
    <IsoBox bg="#FFFFFF" style={{ width: size + 24, height: size + 24 }}>
      <View style={{ alignItems: 'center', justifyContent: 'center', flex: 1 }}>
        <TeamLogo logo={logo} colour={colour} short={short} size={size} />
      </View>
    </IsoBox>
  );
  if (narrow) {
    return (
      <View style={{ paddingTop: 22, paddingHorizontal: 2, paddingRight: 14 }}>
        <View style={{ flexDirection: 'row', gap: 20 }}>
          {badgeBox(m.team.logo, m.team.colour, m.team.short, 50)}
          <IsoScore m={m} big={false} style={{ flex: 1, height: 76 }} />
        </View>
        <View style={{ marginTop: 22 }}>
          <IsoFact m={m} style={{ height: 66 }} />
        </View>
        <View style={{ marginTop: 22 }}>
          <IsoBox bg={p.panel}>
            <View style={{ paddingVertical: 10 }}>{batterRows}</View>
          </IsoBox>
        </View>
        <View style={{ marginTop: 22 }}>
          <IsoBox bg={p.panel}>
            <View style={{ paddingVertical: 9 }}>{bowlerInner}</View>
          </IsoBox>
        </View>
      </View>
    );
  }
  return (
    <View style={{ paddingTop: 22, paddingHorizontal: 2, paddingRight: 14 }}>
      <View style={{ flexDirection: 'row', gap: 20 }}>
        {badgeBox(m.team.logo, m.team.colour, m.team.short, 64)}
        <IsoScore m={m} style={{ flex: 1.05, height: 90 }} />
        <IsoFact m={m} style={{ flex: 1, height: 90 }} />
        <IsoBox bg={p.panel} style={{ width: 176 }}>
          <View style={{ paddingHorizontal: 14, gap: 2 }}>
            <Text style={{ color: '#FFFFFF', fontSize: 15, fontWeight: '900', letterSpacing: 0.5, ...cond }} numberOfLines={1}>
              {upper(m.opponentName)}
            </Text>
            <Text style={{ color: p.muted, fontSize: 12, fontWeight: '700', ...cond, ...TABULAR }}>{oppState}</Text>
          </View>
        </IsoBox>
        {badgeBox(m.opponentLogo, m.opponentColour, m.opponent, 64)}
      </View>
      <View style={{ flexDirection: 'row', gap: 20, marginTop: 22 }}>
        <IsoBox bg={p.panel} style={{ flex: 1.35 }}>
          <View style={{ paddingVertical: 10 }}>{batterRows}</View>
        </IsoBox>
        <IsoBox bg={p.panel} style={{ flex: 1 }}>
          <View style={{ paddingVertical: 9 }}>{bowlerInner}</View>
        </IsoBox>
      </View>
    </View>
  );
}

/** A liquid cell: translucent glass with a wet top edge, floating in
 * the violet liquid. */
function LiquidCell({ style, children }: { style?: StyleProp<ViewStyle>; children?: ReactNode }) {
  return (
    <View style={[{ backgroundColor: 'rgba(255,255,255,0.07)', borderRadius: 20, borderWidth: 1, borderColor: 'rgba(255,255,255,0.20)', overflow: 'hidden', justifyContent: 'center' }, style]}>
      <View pointerEvents="none" style={{ position: 'absolute', top: 0, left: 14, right: 14, height: 1.5, backgroundColor: 'rgba(255,255,255,0.40)' }} />
      {children}
    </View>
  );
}

/** The liquid score cell: the score in wet glowing type. On a moment
 * the cell fills with the event colour and the word rides the flip. */
function LiquidScore({ m, style, big = true }: { m: ScoreModel; style?: StyleProp<ViewStyle>; big?: boolean }) {
  const flip = useFlip();
  const overs = m.overs.split(' / ')[0] ?? m.overs;
  return (
    <LiquidCell style={style}>
      {flip ? (
        <View style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: flip.colour }} />
      ) : null}
      {flip ? (
        <FlipMotion style={{ flex: 1, justifyContent: 'center', paddingHorizontal: 16 }}>
          <Text style={{ color: readableOn(flip.colour), fontWeight: '900', fontStyle: 'italic', fontSize: big ? 38 : 31, letterSpacing: 1, ...cond }} numberOfLines={1}>
            {flip.label}
          </Text>
        </FlipMotion>
      ) : (
        <View style={{ paddingHorizontal: 16 }}>
          <Text style={{ color: '#4DE8FF', fontSize: 12, fontWeight: '900', letterSpacing: 1.8, ...cond }} numberOfLines={1}>
            {upper(m.team.name)}
          </Text>
          <View style={{ flexDirection: 'row', alignItems: 'baseline' }}>
            <Text style={{ color: '#FFFFFF', fontSize: big ? 45 : 38, fontWeight: '900', lineHeight: big ? 48 : 41, textShadowColor: 'rgba(77,232,255,0.55)', textShadowOffset: { width: 0, height: 0 }, textShadowRadius: 12, ...cond, ...TABULAR }}>{slash(m.score)}</Text>
            <Text style={{ color: '#BDB0E8', fontSize: 14, fontWeight: '800', ...cond, ...TABULAR }}> {overs} OV</Text>
          </View>
        </View>
      )}
    </LiquidCell>
  );
}

/** The liquid fact cell: the rotating fact BIG in wet glowing type; in
 * a chase it pins the equation. Fallbacks keep it full. */
function LiquidFact({ m, style }: { m: ScoreModel; style?: StyleProp<ViewStyle> }) {
  const win1 = useFactWindow(m.facts, 1);
  const f = win1.items[0];
  const rrr = m.facts.find((x) => x.key === 'rrr');
  const stripText = m.strip[0]?.text;
  const big =
    m.target != null && m.banner
      ? { label: `TARGET ${String(m.target)}`, value: upper(m.banner ?? ''), sub: rrr ? `RRR ${rrr.value}` : null, cycle: `chase:${m.banner}` }
      : f
        ? { label: upper(f.label), value: upper(f.value), sub: null as string | null, cycle: win1.cycle }
        : stripText
          ? { label: 'LIVE', value: upper(stripText), sub: null as string | null, cycle: 'strip' }
          : { label: 'MATCH', value: `${upper(m.team.short)} v ${upper(m.opponent)}`, sub: null as string | null, cycle: 'fixture' };
  const len = big.value.length;
  const vsize = len <= 3 ? 38 : len <= 6 ? 33 : len <= 12 ? 27 : len <= 20 ? 22 : 18;
  return (
    <LiquidCell style={style}>
      <FactFade cycle={big.cycle} style={{ paddingHorizontal: 16 }}>
        <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 10 }}>
          <Text style={{ color: '#4DE8FF', fontSize: 11, fontWeight: '900', letterSpacing: 2.2, ...cond }} numberOfLines={1}>
            {big.label}
          </Text>
          {big.sub ? (
            <Text style={{ color: '#FF71CE', fontSize: 11, fontWeight: '800', letterSpacing: 1.2, ...cond }} numberOfLines={1}>
              {big.sub}
            </Text>
          ) : null}
        </View>
        <Text style={{ color: '#FFFFFF', fontSize: vsize, fontWeight: '900', lineHeight: Math.round(vsize * 1.1), textShadowColor: 'rgba(77,232,255,0.5)', textShadowOffset: { width: 0, height: 0 }, textShadowRadius: 11, ...cond, ...TABULAR }} numberOfLines={1}>
          {big.value}
        </Text>
      </FactFade>
    </LiquidCell>
  );
}

/**
 * Liquid Design (30-design batch, 2026-12-09): deep-violet liquid
 * glass — soft colour blobs drifting behind rounded glass cells, wet
 * top edges, the play floating in the liquid. Big raised (glowing)
 * type throughout. The native painter and the web canvas match.
 */
function Liquid({ m, narrow }: { m: ScoreModel; narrow: boolean }) {
  const p = m.palette;
  const tc = broadcastColour(m.team.colour);
  const oppState = m.opponentScore ? `${m.opponentScore} (${m.opponentOvers ?? ''})` : 'YET TO BAT';
  const blobs = (
    <>
      <View pointerEvents="none" style={{ position: 'absolute', top: -70, left: 60, width: 190, height: 190, borderRadius: 95, backgroundColor: tc, opacity: 0.16 }} />
      <View pointerEvents="none" style={{ position: 'absolute', bottom: -90, right: 140, width: 210, height: 210, borderRadius: 105, backgroundColor: '#FF71CE', opacity: 0.10 }} />
      <View pointerEvents="none" style={{ position: 'absolute', top: -40, right: 380, width: 130, height: 130, borderRadius: 65, backgroundColor: '#4DE8FF', opacity: 0.10 }} />
    </>
  );
  const batterRows = (
    <View style={{ gap: 5, paddingHorizontal: 15 }}>
      {m.batters.map((b) => (
        <View key={b.name} style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
          <Text style={{ color: '#FFFFFF', fontSize: 16.5, fontWeight: b.onStrike ? '900' : '600', flexShrink: 1, ...cond }} numberOfLines={1}>
            {upper(b.name)}
            {b.onStrike ? <Text style={{ color: '#4DE8FF' }}> *</Text> : null}
          </Text>
          <Text style={{ color: '#FFFFFF', fontSize: 17.5, fontWeight: '900', marginLeft: 'auto', ...cond, ...TABULAR }}>{b.runs}</Text>
          <Text style={{ color: p.muted, fontSize: 12.5, fontWeight: '600', ...cond, ...TABULAR }}>({b.balls})</Text>
        </View>
      ))}
    </View>
  );
  const bowlerInner = (
    <View style={{ gap: 4, paddingHorizontal: 15 }}>
      <Text style={{ color: '#FF71CE', fontSize: 9, fontWeight: '900', letterSpacing: 2.2, ...cond }}>BOWLING</Text>
      <BowlerAnim m={m} style={{ flexDirection: 'row', alignItems: 'baseline', gap: 9 }}>
        <Text style={{ color: '#FFFFFF', fontSize: 16.5, fontWeight: '800', flexShrink: 1, ...cond }} numberOfLines={1}>
          {upper(m.bowler?.name ?? m.opponentName)}
        </Text>
        {m.bowler ? (
          <Text style={{ color: '#4DE8FF', fontSize: 15.5, fontWeight: '900', marginLeft: 'auto', ...cond, ...TABULAR }}>{m.bowler.figures}</Text>
        ) : null}
      </BowlerAnim>
      <Chips chips={m.chips} size={19} />
    </View>
  );
  const badgeCell = (logo: string | null, colour: string, short: string, size: number) => (
    <LiquidCell style={{ width: size + 24, height: size + 24 }}>
      <View style={{ alignItems: 'center', justifyContent: 'center', flex: 1 }}>
        <TeamLogo logo={logo} colour={colour} short={short} size={size} />
      </View>
    </LiquidCell>
  );
  if (narrow) {
    return (
      <View style={{ paddingTop: 14, paddingHorizontal: 2 }}>
        <LinearGradient colors={[p.panel, p.bg]} start={{ x: 0, y: 0 }} end={{ x: 0, y: 1 }} style={{ borderRadius: 24, padding: 11, gap: 10, overflow: 'hidden', ...shadowDeep }}>
          {blobs}
          <View style={{ flexDirection: 'row', gap: 10 }}>
            {badgeCell(m.team.logo, m.team.colour, m.team.short, 48)}
            <LiquidScore m={m} big={false} style={{ flex: 1, height: 72 }} />
          </View>
          <LiquidFact m={m} style={{ height: 62 }} />
          <LiquidCell>
            <View style={{ paddingVertical: 9 }}>{batterRows}</View>
          </LiquidCell>
          <LiquidCell>
            <View style={{ paddingVertical: 8 }}>{bowlerInner}</View>
          </LiquidCell>
        </LinearGradient>
      </View>
    );
  }
  return (
    <View style={{ paddingTop: 14, paddingHorizontal: 2 }}>
      <LinearGradient colors={[p.panel, p.bg]} start={{ x: 0, y: 0 }} end={{ x: 0, y: 1 }} style={{ borderRadius: 26, padding: 12, overflow: 'hidden', ...shadowDeep }}>
        {blobs}
        <View style={{ flexDirection: 'row', gap: 11 }}>
          {badgeCell(m.team.logo, m.team.colour, m.team.short, 62)}
          <LiquidScore m={m} style={{ flex: 1.05, height: 88 }} />
          <LiquidFact m={m} style={{ flex: 1, height: 88 }} />
          <LiquidCell style={{ width: 176 }}>
            <View style={{ paddingHorizontal: 14, gap: 2 }}>
              <Text style={{ color: '#FFFFFF', fontSize: 15, fontWeight: '900', letterSpacing: 0.5, ...cond }} numberOfLines={1}>
                {upper(m.opponentName)}
              </Text>
              <Text style={{ color: p.muted, fontSize: 12, fontWeight: '700', ...cond, ...TABULAR }}>{oppState}</Text>
            </View>
          </LiquidCell>
          {badgeCell(m.opponentLogo, m.opponentColour, m.opponent, 62)}
        </View>
        <View style={{ flexDirection: 'row', gap: 11, marginTop: 11 }}>
          <LiquidCell style={{ flex: 1.35 }}>
            <View style={{ paddingVertical: 9 }}>{batterRows}</View>
          </LiquidCell>
          <LiquidCell style={{ flex: 1 }}>
            <View style={{ paddingVertical: 8 }}>{bowlerInner}</View>
          </LiquidCell>
        </View>
      </LinearGradient>
    </View>
  );
}

/** The Cyberpunk score block: the score in glowing white-cyan numerals
 * on gunmetal, a pink under-rule. On a moment the block fills with the
 * event colour and the word rides the flip. */
function CyberScore({ m, style, big = true }: { m: ScoreModel; style?: StyleProp<ViewStyle>; big?: boolean }) {
  const flip = useFlip();
  const overs = m.overs.split(' / ')[0] ?? m.overs;
  return (
    <View style={[{ backgroundColor: flip ? flip.colour : '#16161F', justifyContent: 'center', paddingHorizontal: 16, borderLeftWidth: 2, borderLeftColor: '#00F0FF', overflow: 'hidden' }, style]}>
      {flip ? (
        <FlipMotion style={{ flex: 1, justifyContent: 'center' }}>
          <Text style={{ color: readableOn(flip.colour), fontWeight: '900', fontStyle: 'italic', fontSize: big ? 38 : 31, letterSpacing: 1, ...cond }} numberOfLines={1}>
            {flip.label}
          </Text>
        </FlipMotion>
      ) : (
        <>
          <Text style={{ color: '#00F0FF', fontSize: 11, fontWeight: '900', letterSpacing: 2.4, ...cond }} numberOfLines={1}>
            {upper(m.team.name)}
          </Text>
          <View style={{ flexDirection: 'row', alignItems: 'baseline' }}>
            <Text style={{ color: '#FFFFFF', fontSize: big ? 44 : 37, fontWeight: '900', lineHeight: big ? 47 : 40, textShadowColor: 'rgba(0,240,255,0.75)', textShadowOffset: { width: 0, height: 0 }, textShadowRadius: 13, ...cond, ...TABULAR }}>{slash(m.score)}</Text>
            <Text style={{ color: '#FF2E88', fontSize: 13.5, fontWeight: '800', ...cond, ...TABULAR }}> {overs} OV</Text>
          </View>
          <View style={{ height: 2.5, backgroundColor: '#FF2E88', marginTop: 4, shadowColor: '#FF2E88', shadowOpacity: 0.9, shadowRadius: 6, shadowOffset: { width: 0, height: 0 } }} />
        </>
      )}
    </View>
  );
}

/** The Cyberpunk fact block: a neon-framed cell carrying the rotating
 * fact — label cyan, value glowing white. In a chase it pins the
 * equation in pink. Fallbacks keep it full. */
function CyberFact({ m, style }: { m: ScoreModel; style?: StyleProp<ViewStyle> }) {
  const win1 = useFactWindow(m.facts, 1);
  const f = win1.items[0];
  const rrr = m.facts.find((x) => x.key === 'rrr');
  const stripText = m.strip[0]?.text;
  const chase = m.target != null && m.banner;
  const big = chase
    ? { label: `TARGET ${String(m.target)}`, value: upper(m.banner ?? ''), sub: rrr ? `RRR ${rrr.value}` : null, cycle: `chase:${m.banner}` }
    : f
      ? { label: upper(f.label), value: upper(f.value), sub: null as string | null, cycle: win1.cycle }
      : stripText
        ? { label: 'LIVE', value: upper(stripText), sub: null as string | null, cycle: 'strip' }
        : { label: 'MATCH', value: `${upper(m.team.short)} v ${upper(m.opponent)}`, sub: null as string | null, cycle: 'fixture' };
  const len = big.value.length;
  const vsize = len <= 3 ? 36 : len <= 6 ? 31 : len <= 12 ? 26 : len <= 20 ? 21 : 17.5;
  return (
    <View style={[{ backgroundColor: '#101018', justifyContent: 'center', paddingHorizontal: 16, borderWidth: 1, borderColor: chase ? 'rgba(255,46,136,0.55)' : 'rgba(0,240,255,0.4)' }, style]}>
      <FactFade cycle={big.cycle}>
        <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 10 }}>
          <Text style={{ color: chase ? '#FF2E88' : '#00F0FF', fontSize: 10.5, fontWeight: '900', letterSpacing: 2.2, ...cond }} numberOfLines={1}>
            {big.label}
          </Text>
          {big.sub ? (
            <Text style={{ color: '#FF2E88', fontSize: 10.5, fontWeight: '800', letterSpacing: 1.2, ...cond }} numberOfLines={1}>
              {big.sub}
            </Text>
          ) : null}
        </View>
        <Text style={{ color: '#FFFFFF', fontSize: vsize, fontWeight: '900', lineHeight: Math.round(vsize * 1.1), textShadowColor: chase ? 'rgba(255,46,136,0.65)' : 'rgba(0,240,255,0.6)', textShadowOffset: { width: 0, height: 0 }, textShadowRadius: 11, ...cond, ...TABULAR }} numberOfLines={1}>
          {big.value}
        </Text>
      </FactFade>
    </View>
  );
}

/**
 * Cyberpunk (30-design batch, 2026-12-09): a dark gunmetal bar lit by
 * neon — cyan borders and glowing numerals, pink under-rules and chase
 * lighting, angular plates at the ends in the teams' colours ringed
 * with neon. The native painter and the web canvas match.
 */
function Cyberpunk({ m, narrow }: { m: ScoreModel; narrow: boolean }) {
  const p = m.palette;
  const tc = broadcastColour(m.team.colour);
  const oc = broadcastColour(m.opponentColour);
  const oppState = m.opponentScore ? `${m.opponentScore} (${m.opponentOvers ?? ''})` : 'YET TO BAT';
  const plate = (logo: string | null, colour: string, short: string, size: number, neon: string) => (
    <View style={{ width: size + 22, height: size + 22, backgroundColor: colour, alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: neon, transform: [{ skewX: '-10deg' }] }}>
      <View style={{ transform: [{ skewX: '10deg' }] }}>
        <TeamLogo logo={logo} colour={colour} short={short} size={size} />
      </View>
    </View>
  );
  const batterRows = (
    <View style={{ gap: 5 }}>
      {m.batters.map((b) => (
        <View key={b.name} style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
          <Text style={{ color: '#FFFFFF', fontSize: 15.5, fontWeight: b.onStrike ? '900' : '600', flexShrink: 1, ...cond }} numberOfLines={1}>
            {upper(b.name)}
            {b.onStrike ? <Text style={{ color: '#00F0FF' }}> *</Text> : null}
          </Text>
          <Text style={{ color: '#FFFFFF', fontSize: 16.5, fontWeight: '900', marginLeft: 'auto', ...cond, ...TABULAR }}>{b.runs}</Text>
          <Text style={{ color: p.muted, fontSize: 12, fontWeight: '600', ...cond, ...TABULAR }}>({b.balls})</Text>
        </View>
      ))}
    </View>
  );
  const bowlerInner = (
    <View style={{ gap: 4 }}>
      <Text style={{ color: '#FF2E88', fontSize: 8.5, fontWeight: '900', letterSpacing: 2.2, ...cond }}>BOWLING</Text>
      <BowlerAnim m={m} style={{ flexDirection: 'row', alignItems: 'baseline', gap: 9 }}>
        <Text style={{ color: '#FFFFFF', fontSize: 15.5, fontWeight: '800', flex: 1, minWidth: 0, ...cond }} numberOfLines={1}>
          {upper(m.bowler?.name ?? m.opponentName)}
        </Text>
        {m.bowler ? (
          <Text style={{ color: '#00F0FF', fontSize: 14.5, fontWeight: '900', marginLeft: 'auto', ...cond, ...TABULAR }}>{m.bowler.figures}</Text>
        ) : null}
      </BowlerAnim>
      <Chips chips={m.chips} size={18} />
    </View>
  );
  if (narrow) {
    return (
      <View style={{ paddingTop: 14, paddingHorizontal: 2 }}>
        <View style={{ backgroundColor: p.bg, borderRadius: 8, borderWidth: 1.5, borderColor: 'rgba(0,240,255,0.5)', padding: 11, gap: 10, shadowColor: '#00F0FF', shadowOpacity: 0.35, shadowRadius: 16, shadowOffset: { width: 0, height: 6 }, elevation: 8 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 11 }}>
            {plate(m.team.logo, tc, m.team.short, 42, '#00F0FF')}
            <CyberScore m={m} big={false} style={{ flex: 1, height: 74 }} />
          </View>
          <CyberFact m={m} style={{ height: 58 }} />
          {batterRows}
          {bowlerInner}
        </View>
      </View>
    );
  }
  return (
    <View style={{ paddingTop: 14, paddingHorizontal: 2 }}>
      <View style={{ backgroundColor: p.bg, borderRadius: 8, borderWidth: 1.5, borderColor: 'rgba(0,240,255,0.5)', padding: 12, shadowColor: '#00F0FF', shadowOpacity: 0.35, shadowRadius: 18, shadowOffset: { width: 0, height: 7 }, elevation: 9 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          {plate(m.team.logo, tc, m.team.short, 56, '#00F0FF')}
          <CyberScore m={m} style={{ flex: 1.05, height: 88 }} />
          <CyberFact m={m} style={{ flex: 1, height: 88 }} />
          <View style={{ width: 172, gap: 2, paddingHorizontal: 6 }}>
            <Text style={{ color: '#FFFFFF', fontSize: 14, fontWeight: '900', letterSpacing: 0.6, ...cond }} numberOfLines={1}>
              {upper(m.opponentName)}
            </Text>
            <Text style={{ color: p.muted, fontSize: 11.5, fontWeight: '700', ...cond, ...TABULAR }}>{oppState}</Text>
          </View>
          {plate(m.opponentLogo, oc, m.opponent, 56, '#FF2E88')}
        </View>
        <View style={{ height: 1, backgroundColor: 'rgba(0,240,255,0.30)', marginVertical: 10 }} />
        <View style={{ flexDirection: 'row', gap: 14 }}>
          <View style={{ flex: 1.35, justifyContent: 'center' }}>{batterRows}</View>
          <View style={{ width: 1, backgroundColor: 'rgba(255,46,136,0.35)' }} />
          <View style={{ flex: 1, justifyContent: 'center' }}>{bowlerInner}</View>
        </View>
      </View>
    </View>
  );
}

/** A Memphis block: a bold colour block with a black edge and a HARD
 * offset shadow — the shadow is a solid black twin shifted down-right,
 * never blurred. */
function MemphisBlock({ bg, style, children }: { bg: string; style?: StyleProp<ViewStyle>; children?: ReactNode }) {
  return (
    <View style={style}>
      <View pointerEvents="none" style={{ position: 'absolute', top: 5, left: 5, right: -5, bottom: -5, backgroundColor: '#1D1D1B', borderRadius: 13 }} />
      <View style={{ flex: 1, backgroundColor: bg, borderRadius: 13, borderWidth: 2.5, borderColor: '#1D1D1B', overflow: 'hidden', justifyContent: 'center' }}>{children}</View>
    </View>
  );
}

/** The Memphis score block: the batting colour, the name over a big
 * score. On a moment it swaps to the event colour, flip inside. */
function MemphisScore({ m, style, big = true }: { m: ScoreModel; style?: StyleProp<ViewStyle>; big?: boolean }) {
  const flip = useFlip();
  const tc = broadcastColour(m.team.colour);
  const ink = flip ? readableOn(flip.colour) : readableOn(tc);
  const overs = m.overs.split(' / ')[0] ?? m.overs;
  return (
    <MemphisBlock bg={flip ? flip.colour : tc} style={style}>
      {flip ? (
        <FlipMotion style={{ flex: 1, justifyContent: 'center', paddingHorizontal: 16 }}>
          <Text style={{ color: ink, fontWeight: '900', fontStyle: 'italic', fontSize: big ? 38 : 31, letterSpacing: 1, ...cond }} numberOfLines={1}>
            {flip.label}
          </Text>
        </FlipMotion>
      ) : (
        <View style={{ paddingHorizontal: 16 }}>
          <Text style={{ color: ink, fontSize: 11.5, fontWeight: '900', letterSpacing: 1.8, opacity: 0.9, ...cond }} numberOfLines={1}>
            {upper(m.team.name)}
          </Text>
          <View style={{ flexDirection: 'row', alignItems: 'baseline' }}>
            <Text style={{ color: ink, fontSize: big ? 44 : 37, fontWeight: '900', lineHeight: big ? 47 : 40, ...cond, ...TABULAR }}>{slash(m.score)}</Text>
            <Text style={{ color: ink, fontSize: 13.5, fontWeight: '800', opacity: 0.9, ...cond, ...TABULAR }}> {overs} OV</Text>
          </View>
        </View>
      )}
    </MemphisBlock>
  );
}

/** The Memphis fact block: coral, carrying the rotating fact BIG in
 * white; in a chase it pins the equation. Fallbacks keep it full. */
function MemphisFact({ m, style }: { m: ScoreModel; style?: StyleProp<ViewStyle> }) {
  const win1 = useFactWindow(m.facts, 1);
  const f = win1.items[0];
  const rrr = m.facts.find((x) => x.key === 'rrr');
  const stripText = m.strip[0]?.text;
  const big =
    m.target != null && m.banner
      ? { label: `TARGET ${String(m.target)}`, value: upper(m.banner), sub: rrr ? `RRR ${rrr.value}` : null, cycle: `chase:${m.banner}` }
      : f
        ? { label: upper(f.label), value: upper(f.value), sub: null as string | null, cycle: win1.cycle }
        : stripText
          ? { label: 'LIVE', value: upper(stripText), sub: null as string | null, cycle: 'strip' }
          : { label: 'MATCH', value: `${upper(m.team.short)} v ${upper(m.opponent)}`, sub: null as string | null, cycle: 'fixture' };
  const len = big.value.length;
  const vsize = len <= 3 ? 38 : len <= 6 ? 33 : len <= 12 ? 27 : len <= 20 ? 22 : 18;
  return (
    <MemphisBlock bg="#FF5964" style={style}>
      <FactFade cycle={big.cycle} style={{ paddingHorizontal: 16 }}>
        <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 10 }}>
          <Text style={{ color: 'rgba(255,255,255,0.85)', fontSize: 10.5, fontWeight: '900', letterSpacing: 2.2, ...cond }} numberOfLines={1}>
            {big.label}
          </Text>
          {big.sub ? (
            <Text style={{ color: 'rgba(255,255,255,0.75)', fontSize: 10.5, fontWeight: '800', letterSpacing: 1.2, ...cond }} numberOfLines={1}>
              {big.sub}
            </Text>
          ) : null}
        </View>
        <Text style={{ color: '#FFFFFF', fontSize: vsize, fontWeight: '900', lineHeight: Math.round(vsize * 1.1), ...cond, ...TABULAR }} numberOfLines={1}>
          {big.value}
        </Text>
      </FactFade>
    </MemphisBlock>
  );
}

/** Memphis confetti: dots, rings, triangles and crosses scattered in the
 * stage's gaps — decoration only, never over the blocks. */
function MemphisConfetti() {
  const dot = (bg: string, s: number, pos: ViewStyle) => <View key={JSON.stringify(pos)} pointerEvents="none" style={[{ position: 'absolute', width: s, height: s, borderRadius: s / 2, backgroundColor: bg }, pos]} />;
  const ring = (c: string, s: number, pos: ViewStyle) => <View key={JSON.stringify(pos)} pointerEvents="none" style={[{ position: 'absolute', width: s, height: s, borderRadius: s / 2, borderWidth: 3, borderColor: c }, pos]} />;
  const tri = (c: string, pos: ViewStyle) => (
    <View key={JSON.stringify(pos)} pointerEvents="none" style={[{ position: 'absolute', width: 0, height: 0, borderLeftWidth: 8, borderRightWidth: 8, borderBottomWidth: 14, borderLeftColor: 'transparent', borderRightColor: 'transparent', borderBottomColor: c }, pos]} />
  );
  const cross = (c: string, pos: ViewStyle) => (
    <View key={JSON.stringify(pos)} pointerEvents="none" style={[{ position: 'absolute', width: 15, height: 15 }, pos]}>
      <View style={{ position: 'absolute', left: 6, top: 0, width: 3.5, height: 15, backgroundColor: c }} />
      <View style={{ position: 'absolute', top: 6, left: 0, width: 15, height: 3.5, backgroundColor: c }} />
    </View>
  );
  return (
    <>
      {dot('#2EC4B6', 13, { top: 6, right: 210 })}
      {dot('#FFC53D', 9, { top: 10, left: 330 })}
      {ring('#FF5964', 17, { top: 4, right: 330 })}
      {tri('#2563A8', { top: 8, left: 520 })}
      {cross('#7E3FD8', { top: 6, right: 470 })}
      {dot('#FF5964', 8, { bottom: 6, left: 240 })}
      {ring('#2EC4B6', 13, { bottom: 5, right: 260 })}
      {tri('#FFC53D', { bottom: 7, left: 560 })}
    </>
  );
}

/**
 * Memphis Design (30-design batch, 2026-12-09): a warm cream stage with
 * confetti geometry scattered in the gaps, and the play in bold blocks
 * with black edges and hard offset shadows — score in the batting
 * colour, the fact in coral, the players in white blocks. The native
 * painter and the web canvas match.
 */
function Memphis({ m, narrow }: { m: ScoreModel; narrow: boolean }) {
  const p = m.palette;
  const oppState = m.opponentScore ? `${m.opponentScore} (${m.opponentOvers ?? ''})` : 'YET TO BAT';
  const batterRows = (
    <View style={{ gap: 5, paddingHorizontal: 15 }}>
      {m.batters.map((b) => (
        <View key={b.name} style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
          <Text style={{ color: p.text, fontSize: 15.5, fontWeight: b.onStrike ? '900' : '600', flexShrink: 1, ...cond }} numberOfLines={1}>
            {upper(b.name)}
            {b.onStrike ? <Text style={{ color: '#FF5964' }}> *</Text> : null}
          </Text>
          <Text style={{ color: p.text, fontSize: 16.5, fontWeight: '900', marginLeft: 'auto', ...cond, ...TABULAR }}>{b.runs}</Text>
          <Text style={{ color: p.muted, fontSize: 12, fontWeight: '600', ...cond, ...TABULAR }}>({b.balls})</Text>
        </View>
      ))}
    </View>
  );
  const bowlerInner = (
    <View style={{ gap: 4, paddingHorizontal: 15 }}>
      <Text style={{ color: '#FF5964', fontSize: 8.5, fontWeight: '900', letterSpacing: 2.2, ...cond }}>BOWLING</Text>
      <BowlerAnim m={m} style={{ flexDirection: 'row', alignItems: 'baseline', gap: 9 }}>
        <Text style={{ color: p.text, fontSize: 15.5, fontWeight: '800', flexShrink: 1, ...cond }} numberOfLines={1}>
          {upper(m.bowler?.name ?? m.opponentName)}
        </Text>
        {m.bowler ? (
          <Text style={{ color: '#FF5964', fontSize: 14.5, fontWeight: '900', marginLeft: 'auto', ...cond, ...TABULAR }}>{m.bowler.figures}</Text>
        ) : null}
      </BowlerAnim>
      <Chips chips={m.chips} size={18} />
    </View>
  );
  const badgeBlock = (logo: string | null, colour: string, short: string, size: number) => (
    <MemphisBlock bg="#FFFFFF" style={{ width: size + 26, height: size + 26 }}>
      <View style={{ alignItems: 'center', justifyContent: 'center', flex: 1 }}>
        <TeamLogo logo={logo} colour={colour} short={short} size={size} />
      </View>
    </MemphisBlock>
  );
  if (narrow) {
    return (
      <View style={{ paddingTop: 14, paddingHorizontal: 2 }}>
        <View style={{ backgroundColor: p.bg, borderRadius: 18, padding: 12, gap: 13, ...shadowDeep, overflow: 'hidden' }}>
          <View style={{ flexDirection: 'row', gap: 12 }}>
            {badgeBlock(m.team.logo, m.team.colour, m.team.short, 48)}
            <MemphisScore m={m} big={false} style={{ flex: 1, height: 74 }} />
          </View>
          <MemphisFact m={m} style={{ height: 64 }} />
          <MemphisBlock bg="#FFFFFF">
            <View style={{ paddingVertical: 9 }}>{batterRows}</View>
          </MemphisBlock>
          <MemphisBlock bg="#FFFFFF">
            <View style={{ paddingVertical: 8 }}>{bowlerInner}</View>
          </MemphisBlock>
        </View>
      </View>
    );
  }
  return (
    <View style={{ paddingTop: 14, paddingHorizontal: 2 }}>
      <View style={{ backgroundColor: p.bg, borderRadius: 18, padding: 14, ...shadowDeep, overflow: 'hidden' }}>
        <MemphisConfetti />
        <View style={{ flexDirection: 'row', gap: 13 }}>
          {badgeBlock(m.team.logo, m.team.colour, m.team.short, 62)}
          <MemphisScore m={m} style={{ flex: 1.05, height: 88 }} />
          <MemphisFact m={m} style={{ flex: 1, height: 88 }} />
          <MemphisBlock bg="#FFFFFF" style={{ width: 178 }}>
            <View style={{ paddingHorizontal: 14, gap: 2 }}>
              <Text style={{ color: p.text, fontSize: 14.5, fontWeight: '900', letterSpacing: 0.5, ...cond }} numberOfLines={1}>
                {upper(m.opponentName)}
              </Text>
              <Text style={{ color: p.muted, fontSize: 11.5, fontWeight: '700', ...cond, ...TABULAR }}>{oppState}</Text>
            </View>
          </MemphisBlock>
          {badgeBlock(m.opponentLogo, m.opponentColour, m.opponent, 62)}
        </View>
        <View style={{ flexDirection: 'row', gap: 13, marginTop: 13 }}>
          <MemphisBlock bg="#FFFFFF" style={{ flex: 1.35 }}>
            <View style={{ paddingVertical: 9 }}>{batterRows}</View>
          </MemphisBlock>
          <MemphisBlock bg="#FFFFFF" style={{ flex: 1 }}>
            <View style={{ paddingVertical: 8 }}>{bowlerInner}</View>
          </MemphisBlock>
        </View>
      </View>
    </View>
  );
}

/** The Swiss score block: black grotesque type on white, a red rule under
 * the score. On a moment the block fills with the event colour and the
 * word rides the flip. */
function SwissScore({ m, style, big = true }: { m: ScoreModel; style?: StyleProp<ViewStyle>; big?: boolean }) {
  const flip = useFlip();
  const overs = m.overs.split(' / ')[0] ?? m.overs;
  return (
    <View style={[{ backgroundColor: flip ? flip.colour : '#FFFFFF', justifyContent: 'center', paddingHorizontal: 16 }, style]}>
      {flip ? (
        <FlipMotion style={{ flex: 1, justifyContent: 'center' }}>
          <Text style={{ color: readableOn(flip.colour), fontWeight: '900', fontSize: big ? 38 : 31, letterSpacing: 1, ...cond }} numberOfLines={1}>
            {flip.label}
          </Text>
        </FlipMotion>
      ) : (
        <>
          <Text style={{ color: '#111111', fontSize: 11.5, fontWeight: '800', letterSpacing: 2.2, ...cond }} numberOfLines={1}>
            {upper(m.team.name)}
          </Text>
          <View style={{ flexDirection: 'row', alignItems: 'baseline' }}>
            <Text style={{ color: '#111111', fontSize: big ? 44 : 37, fontWeight: '900', lineHeight: big ? 47 : 40, ...cond, ...TABULAR }}>{slash(m.score)}</Text>
            <Text style={{ color: '#5A5A5A', fontSize: 13.5, fontWeight: '700', ...cond, ...TABULAR }}> {overs} OV</Text>
          </View>
          <View style={{ height: 4, backgroundColor: '#E30613', marginTop: 5 }} />
        </>
      )}
    </View>
  );
}

/** The Swiss fact block: a red tracked label over the fact value in big
 * black type. In a chase it pins the equation (TARGET label, the banner
 * as the value, RRR as the sub). Fallbacks keep it full in every state. */
function SwissFact({ m, style }: { m: ScoreModel; style?: StyleProp<ViewStyle> }) {
  const win1 = useFactWindow(m.facts, 1);
  const f = win1.items[0];
  const rrr = m.facts.find((x) => x.key === 'rrr');
  const stripText = m.strip[0]?.text;
  const big =
    m.target != null && m.banner
      ? { label: `TARGET ${String(m.target)}`, value: upper(m.banner), sub: rrr ? `RRR ${rrr.value}` : null, cycle: `chase:${m.banner}` }
      : f
        ? { label: upper(f.label), value: upper(f.value), sub: null as string | null, cycle: win1.cycle }
        : stripText
          ? { label: 'LIVE', value: upper(stripText), sub: null as string | null, cycle: 'strip' }
          : { label: 'MATCH', value: `${upper(m.team.short)} v ${upper(m.opponent)}`, sub: null as string | null, cycle: 'fixture' };
  const len = big.value.length;
  const vsize = len <= 3 ? 36 : len <= 6 ? 31 : len <= 12 ? 26 : len <= 20 ? 21 : 17.5;
  return (
    <View style={[{ justifyContent: 'center', paddingHorizontal: 16 }, style]}>
      <FactFade cycle={big.cycle}>
        <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 10 }}>
          <Text style={{ color: '#E30613', fontSize: 10.5, fontWeight: '900', letterSpacing: 2.2, ...cond }} numberOfLines={1}>
            {big.label}
          </Text>
          {big.sub ? (
            <Text style={{ color: '#E30613', fontSize: 10.5, fontWeight: '800', letterSpacing: 1.4, ...cond }} numberOfLines={1}>
              {big.sub}
            </Text>
          ) : null}
          {m.title ? (
            <Text style={{ color: '#5A5A5A', fontSize: 10.5, fontWeight: '700', letterSpacing: 1.8, ...cond }} numberOfLines={1}>
              {upper(m.title)}
            </Text>
          ) : null}
        </View>
        <Text style={{ color: '#111111', fontSize: vsize, fontWeight: '900', lineHeight: Math.round(vsize * 1.1), ...cond, ...TABULAR }} numberOfLines={1}>
          {big.value}
        </Text>
      </FactFade>
    </View>
  );
}

/**
 * Swiss Style (30-design batch, 2026-12-09): a precise grid — a white slab
 * raised on a grey backing plate, hairline rules dividing badge, score,
 * fact and fielding blocks over a batters/bowler row, black grotesque
 * type throughout and red only where it means something. The native
 * painter and the web canvas match.
 */
function Swiss({ m, narrow }: { m: ScoreModel; narrow: boolean }) {
  const p = m.palette;
  const hair = 'rgba(17,17,17,0.16)';
  const oppState = m.opponentScore ? `${m.opponentScore} (${m.opponentOvers ?? ''})` : 'YET TO BAT';
  const badgeFrame = (logo: string | null, colour: string, short: string, size: number) => (
    <View style={{ width: size + 10, height: size + 10, borderWidth: 1, borderColor: hair, alignItems: 'center', justifyContent: 'center', backgroundColor: '#FFFFFF' }}>
      <TeamLogo logo={logo} colour={colour} short={short} size={size} />
    </View>
  );
  const batterRows = (
    <View style={{ gap: 5 }}>
      {m.batters.map((b) => (
        <View key={b.name} style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
          <Text style={{ color: p.text, fontSize: 15.5, fontWeight: b.onStrike ? '900' : '600', flexShrink: 1, ...cond }} numberOfLines={1}>
            {upper(b.name)}
            {b.onStrike ? <Text style={{ color: p.accent }}> *</Text> : null}
          </Text>
          <Text style={{ color: p.text, fontSize: 16.5, fontWeight: '900', marginLeft: 'auto', ...cond, ...TABULAR }}>{b.runs}</Text>
          <Text style={{ color: p.muted, fontSize: 12, fontWeight: '600', ...cond, ...TABULAR }}>({b.balls})</Text>
        </View>
      ))}
    </View>
  );
  const bowlerInner = (
    <View style={{ gap: 4 }}>
      <Text style={{ color: p.accent, fontSize: 8.5, fontWeight: '900', letterSpacing: 2.2, ...cond }}>BOWLING</Text>
      <BowlerAnim m={m} style={{ flexDirection: 'row', alignItems: 'baseline', gap: 9 }}>
        <Text style={{ color: p.text, fontSize: 15.5, fontWeight: '800', flexShrink: 1, ...cond }} numberOfLines={1}>
          {upper(m.bowler?.name ?? m.opponentName)}
        </Text>
        {m.bowler ? (
          <Text style={{ color: p.text, fontSize: 14.5, fontWeight: '900', marginLeft: 'auto', ...cond, ...TABULAR }}>{m.bowler.figures}</Text>
        ) : null}
      </BowlerAnim>
      <Chips chips={m.chips} size={18} />
    </View>
  );
  if (narrow) {
    return (
      <View style={{ paddingTop: 14, paddingHorizontal: 2 }}>
        <View pointerEvents="none" style={{ position: 'absolute', top: 21, left: 9, right: -3, bottom: -6, backgroundColor: '#D8D8D2' }} />
        <View style={{ backgroundColor: '#FFFFFF', borderRadius: 3, padding: 11, gap: 10, ...shadowDeep }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 11 }}>
            {badgeFrame(m.team.logo, m.team.colour, m.team.short, 44)}
            <SwissScore m={m} big={false} style={{ flex: 1, height: 76 }} />
          </View>
          <View style={{ height: 1, backgroundColor: hair }} />
          <SwissFact m={m} style={{ height: 54 }} />
          <View style={{ height: 1, backgroundColor: hair }} />
          {batterRows}
          {bowlerInner}
        </View>
      </View>
    );
  }
  return (
    <View style={{ paddingTop: 14, paddingHorizontal: 2 }}>
      <View pointerEvents="none" style={{ position: 'absolute', top: 21, left: 9, right: -3, bottom: -6, backgroundColor: '#D8D8D2' }} />
      <View style={{ backgroundColor: '#FFFFFF', borderRadius: 3, padding: 12, ...shadowDeep }}>
        <View style={{ flexDirection: 'row', alignItems: 'stretch' }}>
          <View style={{ justifyContent: 'center', paddingRight: 14 }}>{badgeFrame(m.team.logo, m.team.colour, m.team.short, 54)}</View>
          <View style={{ width: 1, backgroundColor: hair }} />
          <SwissScore m={m} style={{ flex: 1.1, height: 88 }} />
          <View style={{ width: 1, backgroundColor: hair }} />
          <SwissFact m={m} style={{ flex: 1, height: 88 }} />
          <View style={{ width: 1, backgroundColor: hair }} />
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingLeft: 14 }}>
            <View style={{ gap: 2 }}>
              <Text style={{ color: p.text, fontSize: 13, fontWeight: '900', letterSpacing: 0.6, textAlign: 'right', ...cond }} numberOfLines={1}>
                {upper(m.opponentName)}
              </Text>
              <Text style={{ color: p.muted, fontSize: 11.5, fontWeight: '700', textAlign: 'right', ...cond, ...TABULAR }}>{oppState}</Text>
            </View>
            {badgeFrame(m.opponentLogo, m.opponentColour, m.opponent, 44)}
          </View>
        </View>
        <View style={{ height: 1, backgroundColor: hair, marginVertical: 10 }} />
        <View style={{ flexDirection: 'row', alignItems: 'stretch' }}>
          <View style={{ flex: 1.35, justifyContent: 'center', paddingRight: 14 }}>{batterRows}</View>
          <View style={{ width: 1, backgroundColor: hair }} />
          <View style={{ flex: 1, justifyContent: 'center', paddingLeft: 14 }}>{bowlerInner}</View>
        </View>
      </View>
    </View>
  );
}

function BentoTile({ bg, style, children }: { bg: string; style?: StyleProp<ViewStyle>; children?: ReactNode }) {
  return (
    <View style={[{ backgroundColor: bg, borderRadius: 13, shadowColor: '#101828', shadowOpacity: 0.16, shadowRadius: 7, shadowOffset: { width: 0, height: 3 }, elevation: 4, justifyContent: 'center', overflow: 'hidden' }, style]}>
      {children}
    </View>
  );
}

/** The bento score tile: the batting colour, the team name over a big
 * score. On a moment the tile swaps to the event colour and the word
 * rides the flip inside it. */
function BentoScore({ m, style, big = true }: { m: ScoreModel; style?: StyleProp<ViewStyle>; big?: boolean }) {
  const flip = useFlip();
  const tc = broadcastColour(m.team.colour);
  const ink = flip ? readableOn(flip.colour) : readableOn(tc);
  const overs = m.overs.split(' / ')[0] ?? m.overs;
  return (
    <BentoTile bg={flip ? flip.colour : tc} style={style}>
      {flip ? (
        <FlipMotion style={{ flex: 1, justifyContent: 'center', paddingHorizontal: 16 }}>
          <Text style={{ color: ink, fontWeight: '900', fontStyle: 'italic', fontSize: big ? 38 : 31, letterSpacing: 1, ...cond }} numberOfLines={1}>
            {flip.label}
          </Text>
        </FlipMotion>
      ) : (
        <View style={{ paddingHorizontal: 16 }}>
          <Text style={{ color: ink, fontSize: 11.5, fontWeight: '800', letterSpacing: 1.8, opacity: 0.85, ...cond }} numberOfLines={1}>
            {upper(m.team.name)}
          </Text>
          <View style={{ flexDirection: 'row', alignItems: 'baseline' }}>
            <Text style={{ color: ink, fontSize: big ? 44 : 37, fontWeight: '900', lineHeight: big ? 47 : 40, ...cond, ...TABULAR }}>{slash(m.score)}</Text>
            <Text style={{ color: ink, fontSize: 13.5, fontWeight: '800', opacity: 0.9, ...cond, ...TABULAR }}> {overs} OV</Text>
          </View>
        </View>
      )}
    </BentoTile>
  );
}

/**
 * Bento Grid (30-design batch, 2026-12-09): compact individual 3D
 * compartments on one connected backing plate — badge tile, score tile,
 * a target tile in a chase (a rotating-fact tile otherwise), the fielding
 * side's tile and badge, then a wide batters tile and the bowler tile
 * underneath. The native painter and the web canvas match.
 */
function Bento({ m, narrow }: { m: ScoreModel; narrow: boolean }) {
  const p = m.palette;
  const tc = broadcastColour(m.team.colour);
  const oc = broadcastColour(m.opponentColour);
  const win1 = useFactWindow(m.facts, 1);
  const oppState = m.opponentScore ? `${m.opponentScore} (${m.opponentOvers ?? ''})` : 'YET TO BAT';
  const needFact = m.facts.find((f) => f.key === 'need');
  const batterRows = (nameSize: number) => (
    <View style={{ gap: 5 }}>
      {m.batters.map((b) => (
        <View key={b.name} style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
          <Text style={{ color: p.text, fontSize: nameSize, fontWeight: b.onStrike ? '900' : '600', flexShrink: 1, ...cond }} numberOfLines={1}>
            {b.name}
            {b.onStrike ? <Text style={{ color: p.accent }}> *</Text> : null}
          </Text>
          <Text style={{ color: p.text, fontSize: nameSize + 1, fontWeight: '900', marginLeft: 'auto', ...cond, ...TABULAR }}>{b.runs}</Text>
          <Text style={{ color: p.muted, fontSize: nameSize - 3, fontWeight: '600', ...cond, ...TABULAR }}>({b.balls})</Text>
        </View>
      ))}
    </View>
  );
  const bowlerInner = (nameSize: number) => (
    <View style={{ gap: 4 }}>
      <Text style={{ color: p.accent, fontSize: 8.5, fontWeight: '900', letterSpacing: 2.2, ...cond }}>BOWLING</Text>
      <BowlerAnim m={m} style={{ flexDirection: 'row', alignItems: 'baseline', gap: 9 }}>
        <Text style={{ color: p.text, fontSize: nameSize, fontWeight: '800', flexShrink: 1, ...cond }} numberOfLines={1}>
          {m.bowler?.name ?? m.opponentName}
        </Text>
        {m.bowler ? (
          <Text style={{ color: p.accent, fontSize: nameSize - 1, fontWeight: '900', marginLeft: 'auto', ...cond, ...TABULAR }}>{m.bowler.figures}</Text>
        ) : null}
      </BowlerAnim>
      <Chips chips={m.chips} size={18} />
    </View>
  );
  const infoTile = (style?: StyleProp<ViewStyle>) =>
    m.target != null ? (
      <BentoTile bg={p.panel} style={style}>
        <View style={{ paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 14 }}>
          <View>
            <Text style={{ color: p.muted, fontSize: 9.5, fontWeight: '900', letterSpacing: 2.2, ...cond }}>TARGET</Text>
            <Text style={{ color: p.text, fontSize: 36, fontWeight: '900', lineHeight: 39, ...cond, ...TABULAR }}>{m.target}</Text>
          </View>
          <View style={{ flex: 1 }}>
            {needFact ? (
              <Text style={{ color: p.accent, fontSize: 14.5, fontWeight: '900', ...cond, ...TABULAR }} numberOfLines={1}>
                {needFact.text}
              </Text>
            ) : null}
            {m.crr ? (
              <Text style={{ color: p.muted, fontSize: 12.5, fontWeight: '700', ...cond, ...TABULAR }} numberOfLines={1}>
                CRR {m.crr}
              </Text>
            ) : null}
          </View>
        </View>
      </BentoTile>
    ) : (
      <BentoTile bg={p.panel} style={style}>
        <View style={{ paddingHorizontal: 16 }}>
          {m.title ? (
            <Text style={{ color: p.muted, fontSize: 9.5, fontWeight: '900', letterSpacing: 2.2, ...cond }} numberOfLines={1}>
              {upper(m.title)}
            </Text>
          ) : null}
          {m.facts.length ? (
            <FactFade cycle={win1.cycle}>
              <Text style={{ color: p.text, fontSize: 19, fontWeight: '900', ...cond, ...TABULAR }} numberOfLines={1}>
                {win1.items[0]?.text}
              </Text>
            </FactFade>
          ) : (
            <Text style={{ color: p.text, fontSize: 16, fontWeight: '800', ...cond, ...TABULAR }} numberOfLines={1}>
              {m.strip[0]?.text ?? ''}
            </Text>
          )}
          {m.banner ? (
            <Text style={{ color: p.accent, fontSize: 12, fontWeight: '900', letterSpacing: 0.6, ...cond }} numberOfLines={1}>
              {upper(m.banner)}
            </Text>
          ) : null}
        </View>
      </BentoTile>
    );
  if (narrow) {
    return (
      <View style={{ paddingTop: 12, paddingHorizontal: 2 }}>
        <View style={{ backgroundColor: p.bg, borderRadius: 18, padding: 10, gap: 8 }}>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <BentoTile bg={tc} style={{ width: 76, height: 76, alignItems: 'center' }}>
              <TeamLogo logo={m.team.logo} colour={m.team.colour} short={m.team.short} size={54} />
            </BentoTile>
            <BentoScore m={m} big={false} style={{ flex: 1, height: 76 }} />
          </View>
          {infoTile({ height: 64 })}
          <BentoTile bg={p.panel} style={{ paddingHorizontal: 14, paddingVertical: 9 }}>
            {batterRows(14.5)}
          </BentoTile>
          <BentoTile bg={p.panel} style={{ paddingHorizontal: 14, paddingVertical: 9 }}>
            {bowlerInner(14.5)}
          </BentoTile>
          <View style={{ flexDirection: 'row', gap: 8, alignItems: 'stretch' }}>
            <BentoTile bg={p.panel} style={{ flex: 1, paddingHorizontal: 14, paddingVertical: 8 }}>
              <Text style={{ color: p.text, fontSize: 13.5, fontWeight: '800', ...cond }} numberOfLines={1}>
                {upper(m.opponentName)}
              </Text>
              <Text style={{ color: p.muted, fontSize: 11.5, fontWeight: '700', ...cond, ...TABULAR }}>{oppState}</Text>
            </BentoTile>
            <BentoTile bg={oc} style={{ width: 56, alignItems: 'center', paddingVertical: 6 }}>
              <TeamLogo logo={m.opponentLogo} colour={m.opponentColour} short={m.opponent} size={40} />
            </BentoTile>
          </View>
        </View>
      </View>
    );
  }
  return (
    <View style={{ paddingTop: 14, paddingHorizontal: 2 }}>
      <View style={{ backgroundColor: p.bg, borderRadius: 18, padding: 10, gap: 8, shadowColor: '#000', shadowOpacity: 0.35, shadowRadius: 14, shadowOffset: { width: 0, height: 7 }, elevation: 8 }}>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <BentoTile bg={tc} style={{ width: 88, height: 88, alignItems: 'center' }}>
            <TeamLogo logo={m.team.logo} colour={m.team.colour} short={m.team.short} size={62} />
          </BentoTile>
          <BentoScore m={m} style={{ width: 300, height: 88 }} />
          {infoTile({ flex: 1, height: 88 })}
          <BentoTile bg={p.panel} style={{ width: 196, height: 88, paddingHorizontal: 15 }}>
            <Text style={{ color: p.muted, fontSize: 9, fontWeight: '900', letterSpacing: 2, ...cond }}>FIELDING</Text>
            <Text style={{ color: p.text, fontSize: 16.5, fontWeight: '900', ...cond }} numberOfLines={1}>
              {upper(m.opponentName)}
            </Text>
            <Text style={{ color: p.muted, fontSize: 12.5, fontWeight: '700', ...cond, ...TABULAR }}>{oppState}</Text>
          </BentoTile>
          <BentoTile bg={oc} style={{ width: 88, height: 88, alignItems: 'center' }}>
            <TeamLogo logo={m.opponentLogo} colour={m.opponentColour} short={m.opponent} size={62} />
          </BentoTile>
        </View>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <BentoTile bg={p.panel} style={{ flex: 1.45, paddingHorizontal: 16, paddingVertical: 10 }}>
            {batterRows(16.5)}
          </BentoTile>
          <BentoTile bg={p.panel} style={{ flex: 1, paddingHorizontal: 16, paddingVertical: 9 }}>
            {bowlerInner(16.5)}
          </BentoTile>
        </View>
      </View>
    </View>
  );
}

/** A Y2K badge: the logo in a chrome ring — a silver gradient band around
 * the team's disc. */
function ChromeDisc({ logo, colour, short, size }: { logo: string | null; colour: string; short: string; size: number }) {
  return (
    <LinearGradient
      colors={['#F8FAFF', '#9AA7BD', '#E8EEF7', '#7C8AA0']}
      start={{ x: 0, y: 0 }}
      end={{ x: 0.4, y: 1 }}
      style={{ width: size, height: size, borderRadius: size / 2, padding: 3, alignItems: 'center', justifyContent: 'center' }}
    >
      <TeamLogo logo={logo} colour={colour} short={short} size={size - 6} />
    </LinearGradient>
  );
}

/** The Y2K score panel: glossy space-blue, the team name and score in
 * chrome silver. On a moment the panel swaps to the event colour and the
 * word rides the flip inside it. */
function Y2kScore({ m, style, big = true }: { m: ScoreModel; style?: StyleProp<ViewStyle>; big?: boolean }) {
  const flip = useFlip();
  const overs = m.overs.split(' / ')[0] ?? m.overs;
  return (
    <View style={[{ borderRadius: 11, overflow: 'hidden', backgroundColor: flip ? flip.colour : m.palette.panel, borderWidth: 1, borderColor: 'rgba(200,215,240,0.4)' }, style]}>
      {!flip ? <View pointerEvents="none" style={{ position: 'absolute', top: 0, left: 0, right: 0, height: '45%', backgroundColor: 'rgba(255,255,255,0.10)' }} /> : null}
      {flip ? (
        <FlipMotion style={{ flex: 1, justifyContent: 'center', paddingHorizontal: 15 }}>
          <Text style={{ color: readableOn(flip.colour), fontWeight: '900', fontStyle: 'italic', fontSize: big ? 34 : 28, letterSpacing: 1, ...cond }} numberOfLines={1}>
            {flip.label}
          </Text>
        </FlipMotion>
      ) : (
        <View style={{ flex: 1, justifyContent: 'center', paddingHorizontal: 14 }}>
          <Text style={{ color: '#C9D6EE', fontSize: 11, fontWeight: '800', letterSpacing: 2, ...cond }} numberOfLines={1}>
            {upper(m.team.name)}
          </Text>
          <View style={{ flexDirection: 'row', alignItems: 'baseline' }}>
            <Text style={{ color: '#F4F8FF', fontSize: big ? 37 : 31, fontWeight: '900', lineHeight: big ? 40 : 34, textShadowColor: 'rgba(125,249,255,0.45)', textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 5, ...cond, ...TABULAR }}>{slash(m.score)}</Text>
            <Text style={{ color: '#B9C2DC', fontSize: 12.5, fontWeight: '700', ...cond, ...TABULAR }}> {overs} OV</Text>
          </View>
        </View>
      )}
    </View>
  );
}

/**
 * Y2K (30-design batch, 2026-12-09): a chrome frame around deep space-blue
 * glossy panels — silvered names and numbers, chrome-ringed badges, an
 * iridescent strip between the bar and the facts line. The native painter
 * and the web canvas match.
 */
function Y2k({ m, narrow }: { m: ScoreModel; narrow: boolean }) {
  const p = m.palette;
  const oc = broadcastColour(m.opponentColour);
  const inkOc = readableOn(oc);
  const win1 = useFactWindow(m.facts, 1);
  const oppState = m.opponentScore ? `${m.opponentScore} (${m.opponentOvers ?? ''})` : 'YET TO BAT';
  const rainbow = (
    <LinearGradient colors={['#FF71CE', '#FFB86B', '#F9F871', '#6BF178', '#4DE8FF', '#B967FF']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={{ height: 3, borderRadius: 2, marginTop: 7 }} />
  );
  const factLine = (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 6, paddingHorizontal: 4 }}>
      {m.facts.length ? (
        <FactFade cycle={win1.cycle}>
          <Text style={{ color: p.text, fontSize: 13.5, fontWeight: '800', ...cond, ...TABULAR }} numberOfLines={1}>
            {win1.items[0]?.text}
          </Text>
        </FactFade>
      ) : (
        <Text style={{ color: p.text, fontSize: 13, fontWeight: '800', ...cond, ...TABULAR }} numberOfLines={1}>
          {m.strip[0]?.text ?? ''}
        </Text>
      )}
      <View style={{ flex: 1 }} />
      {m.banner ? (
        <Text style={{ color: p.accent, fontSize: 12, fontWeight: '900', letterSpacing: 0.8, ...cond }} numberOfLines={1}>
          {upper(m.banner)}
        </Text>
      ) : null}
    </View>
  );
  const battersCol = (
    <View style={{ gap: 5, justifyContent: 'center' }}>
      {m.batters.map((b) => (
        <View key={b.name} style={{ flexDirection: 'row', alignItems: 'baseline' }}>
          <Text style={{ color: b.onStrike ? p.text : p.muted, fontSize: 15, fontWeight: b.onStrike ? '800' : '600', ...cond }} numberOfLines={1}>
            {b.name}
            {b.onStrike ? ' *' : ''}
          </Text>
          <Text style={{ color: p.text, fontSize: 17, fontWeight: '900', ...cond, ...TABULAR }}> {b.runs}</Text>
          <Text style={{ color: p.muted, fontSize: 12.5, fontWeight: '600', ...cond, ...TABULAR }}> ({b.balls})</Text>
        </View>
      ))}
    </View>
  );
  const bowlerCol = (
    <View style={{ gap: 5, justifyContent: 'center' }}>
      <BowlerAnim m={m}>
        <Text style={{ ...cond, ...TABULAR }} numberOfLines={1}>
          <Text style={{ color: p.text, fontSize: 15, fontWeight: '800' }}>{m.bowler?.name ?? m.opponentName}</Text>
          {m.bowler ? <Text style={{ color: p.accent, fontSize: 15.5, fontWeight: '900' }}>  {m.bowler.figures}</Text> : null}
        </Text>
      </BowlerAnim>
      <Chips chips={m.chips} size={17} />
    </View>
  );
  if (narrow) {
    return (
      <View style={{ paddingTop: 12, paddingHorizontal: 2 }}>
        <LinearGradient colors={['#F8FAFF', '#9AA7BD', '#E8EEF7', '#7C8AA0']} start={{ x: 0, y: 0 }} end={{ x: 0.4, y: 1 }} style={{ borderRadius: 15, padding: 3 }}>
          <View style={{ backgroundColor: p.bg, borderRadius: 12, padding: 10, gap: 9 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <ChromeDisc logo={m.team.logo} colour={m.team.colour} short={m.team.short} size={54} />
              <Y2kScore m={m} big={false} style={{ flex: 1, height: 60 }} />
              <ChromeDisc logo={m.opponentLogo} colour={m.opponentColour} short={m.opponent} size={42} />
            </View>
            <View style={{ flexDirection: 'row', gap: 12 }}>
              <View style={{ flex: 1.2 }}>{battersCol}</View>
              <View style={{ flex: 1 }}>{bowlerCol}</View>
            </View>
            <Text style={{ color: inkOc, fontSize: 11.5, fontWeight: '700', ...cond, ...TABULAR }}>
              {upper(m.opponentName)} · {oppState}
            </Text>
          </View>
        </LinearGradient>
        {rainbow}
        {factLine}
      </View>
    );
  }
  return (
    <View style={{ paddingTop: 14, paddingHorizontal: 2 }}>
      <LinearGradient colors={['#F8FAFF', '#9AA7BD', '#E8EEF7', '#7C8AA0']} start={{ x: 0, y: 0 }} end={{ x: 0.4, y: 1 }} style={{ borderRadius: 15, padding: 3, shadowColor: '#000', shadowOpacity: 0.45, shadowRadius: 13, shadowOffset: { width: 0, height: 7 }, elevation: 8 }}>
        <View style={{ backgroundColor: p.bg, borderRadius: 12, height: 86, paddingHorizontal: 12, flexDirection: 'row', alignItems: 'center', gap: 13 }}>
          <ChromeDisc logo={m.team.logo} colour={m.team.colour} short={m.team.short} size={60} />
          <Y2kScore m={m} style={{ width: 232, height: 64 }} />
          <View style={{ flex: 1 }}>{battersCol}</View>
          <View style={{ width: 1.5, height: 52, backgroundColor: 'rgba(200,215,240,0.35)' }} />
          <View style={{ width: 222 }}>{bowlerCol}</View>
          <View style={{ width: 126, height: 62, borderRadius: 10, backgroundColor: oc, justifyContent: 'center', paddingHorizontal: 11 }}>
            <Text style={{ color: inkOc, fontSize: 12, fontWeight: '800', letterSpacing: 0.6, ...cond }} numberOfLines={1}>
              {upper(m.opponentName)}
            </Text>
            <Text style={{ color: inkOc, fontSize: 12, fontWeight: '700', opacity: 0.88, ...cond, ...TABULAR }} numberOfLines={1}>
              {oppState}
            </Text>
          </View>
          <ChromeDisc logo={m.opponentLogo} colour={m.opponentColour} short={m.opponent} size={48} />
        </View>
      </LinearGradient>
      {rainbow}
      {factLine}
    </View>
  );
}

/** A retro-future badge: the logo inside a double ring — cream outside,
 * teal inside — like the badges on a vintage-future broadcast console. */
function RetroDisc({ logo, colour, short, size }: { logo: string | null; colour: string; short: string; size: number }) {
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, borderWidth: 2.5, borderColor: '#FFF6E5', alignItems: 'center', justifyContent: 'center' }}>
      <View style={{ width: size - 7, height: size - 7, borderRadius: (size - 7) / 2, borderWidth: 2, borderColor: '#1B4A47', alignItems: 'center', justifyContent: 'center', backgroundColor: colour }}>
        <TeamLogo logo={logo} colour={colour} short={short} size={size - 13} />
      </View>
    </View>
  );
}

/** The retro-future score zone: the team name in cream, the score glowing
 * amber like old digital lettering. On a moment the zone swaps to the
 * event colour and the word rides the flip inside it. */
function RetroScore({ m, style, big = true }: { m: ScoreModel; style?: StyleProp<ViewStyle>; big?: boolean }) {
  const flip = useFlip();
  const overs = m.overs.split(' / ')[0] ?? m.overs;
  return (
    <View style={[{ borderRadius: 14, overflow: 'hidden', backgroundColor: flip ? flip.colour : 'transparent' }, style]}>
      {flip ? (
        <FlipMotion style={{ flex: 1, justifyContent: 'center', paddingHorizontal: 8 }}>
          <Text style={{ color: readableOn(flip.colour), fontWeight: '900', fontStyle: 'italic', fontSize: big ? 34 : 28, letterSpacing: 1, ...cond }} numberOfLines={1}>
            {flip.label}
          </Text>
        </FlipMotion>
      ) : (
        <View style={{ flex: 1, justifyContent: 'center', paddingHorizontal: 8 }}>
          <Text style={{ color: '#FFF6E5', fontSize: 11.5, fontWeight: '800', letterSpacing: 2.2, ...cond }} numberOfLines={1}>
            {upper(m.team.name)}
          </Text>
          <View style={{ flexDirection: 'row', alignItems: 'baseline' }}>
            <Text style={{ color: '#FFB347', fontSize: big ? 40 : 33, fontWeight: '900', lineHeight: big ? 43 : 36, letterSpacing: 1.5, textShadowColor: 'rgba(255,179,71,0.5)', textShadowOffset: { width: 0, height: 0 }, textShadowRadius: 7, ...cond, ...TABULAR }}>{slash(m.score)}</Text>
            <Text style={{ color: '#FFF6E5', fontSize: 13, fontWeight: '700', ...cond, ...TABULAR }}> {overs} OV</Text>
          </View>
        </View>
      )}
    </View>
  );
}

/**
 * Retrofuturism (30-design batch, 2026-12-09): a deep-teal capsule with
 * cream pinstripes and double-ringed badges — vintage-future broadcast
 * furniture — the score in glowing amber digital lettering, the facts
 * read out in a dark digital window, and a curved strip underneath for
 * the players. The native painter and the web canvas match.
 */
function RetroFuture({ m, narrow }: { m: ScoreModel; narrow: boolean }) {
  const p = m.palette;
  const win1 = useFactWindow(m.facts, 1);
  const oppState = m.opponentScore ? `${m.opponentScore} (${m.opponentOvers ?? ''})` : 'YET TO BAT';
  const factWindow = (flex: boolean) => (
    <View style={{ backgroundColor: '#0A2422', borderRadius: 10, paddingHorizontal: 13, paddingVertical: 7, ...(flex ? { flex: 1 } : {}) }}>
      {m.facts.length ? (
        <FactFade cycle={win1.cycle}>
          <Text style={{ color: '#FFB347', fontSize: 15.5, fontWeight: '800', letterSpacing: 1, ...cond, ...TABULAR }} numberOfLines={1}>
            {win1.items[0]?.text}
          </Text>
        </FactFade>
      ) : (
        <Text style={{ color: '#FFB347', fontSize: 14, fontWeight: '800', letterSpacing: 1, ...cond, ...TABULAR }} numberOfLines={1}>
          {m.strip[0]?.text ?? ''}
        </Text>
      )}
    </View>
  );
  const battersLine = (
    <Text style={{ ...cond, ...TABULAR }} numberOfLines={1}>
      {m.batters.map((b, i) => (
        <Text key={b.name}>
          {i > 0 ? <Text style={{ color: p.muted }}>  ·  </Text> : null}
          <Text style={{ color: b.onStrike ? p.text : p.muted, fontSize: 14.5, fontWeight: b.onStrike ? '800' : '600' }}>
            {b.name}
            {b.onStrike ? ' *' : ''}
          </Text>
          <Text style={{ color: p.text, fontSize: 15.5, fontWeight: '900' }}> {b.runs}</Text>
          <Text style={{ color: p.muted, fontSize: 12.5, fontWeight: '600' }}> ({b.balls})</Text>
        </Text>
      ))}
    </Text>
  );
  const bowlerLine = (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
      <BowlerAnim m={m}>
        <Text style={{ ...cond, ...TABULAR }} numberOfLines={1}>
          <Text style={{ color: p.text, fontSize: 14.5, fontWeight: '800' }}>{m.bowler?.name ?? m.opponentName}</Text>
          {m.bowler ? <Text style={{ color: p.accent, fontSize: 15, fontWeight: '900' }}>  {m.bowler.figures}</Text> : null}
        </Text>
      </BowlerAnim>
      <Chips chips={m.chips} size={17} />
    </View>
  );
  if (narrow) {
    return (
      <View style={{ paddingTop: 12, paddingHorizontal: 2, gap: 8 }}>
        <LinearGradient colors={[p.panel, p.bg]} start={{ x: 0, y: 0 }} end={{ x: 0, y: 1 }} style={{ borderRadius: 26, paddingHorizontal: 14, paddingVertical: 11, gap: 8, borderTopWidth: 1.5, borderBottomWidth: 1.5, borderColor: 'rgba(255,246,229,0.5)' }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 11 }}>
            <RetroDisc logo={m.team.logo} colour={m.team.colour} short={m.team.short} size={56} />
            <RetroScore m={m} big={false} style={{ flex: 1, height: 62 }} />
            <RetroDisc logo={m.opponentLogo} colour={m.opponentColour} short={m.opponent} size={44} />
          </View>
          {factWindow(false)}
          <Text style={{ color: p.muted, fontSize: 11.5, fontWeight: '700', ...cond, ...TABULAR }}>
            {upper(m.opponentName)} · {oppState}
          </Text>
        </LinearGradient>
        <View style={{ backgroundColor: p.panel, borderRadius: 24, paddingHorizontal: 16, paddingVertical: 9, gap: 5 }}>
          {battersLine}
          {bowlerLine}
        </View>
      </View>
    );
  }
  return (
    <View style={{ paddingTop: 14, paddingHorizontal: 2 }}>
      <LinearGradient colors={[p.panel, p.bg]} start={{ x: 0, y: 0 }} end={{ x: 0, y: 1 }} style={{ borderRadius: 46, height: 92, paddingHorizontal: 18, flexDirection: 'row', alignItems: 'center', gap: 14, borderTopWidth: 1.5, borderBottomWidth: 1.5, borderColor: 'rgba(255,246,229,0.5)', shadowColor: '#000', shadowOpacity: 0.4, shadowRadius: 13, shadowOffset: { width: 0, height: 7 }, elevation: 8 }}>
        <RetroDisc logo={m.team.logo} colour={m.team.colour} short={m.team.short} size={64} />
        <RetroScore m={m} style={{ width: 252, height: 70 }} />
        {factWindow(true)}
        <View style={{ width: 150 }}>
          <Text style={{ color: p.text, fontSize: 14.5, fontWeight: '800', ...cond }} numberOfLines={1}>
            {upper(m.opponentName)}
          </Text>
          <Text style={{ color: p.muted, fontSize: 12, fontWeight: '700', ...cond, ...TABULAR }} numberOfLines={1}>
            {oppState}
          </Text>
        </View>
        <RetroDisc logo={m.opponentLogo} colour={m.opponentColour} short={m.opponent} size={50} />
      </LinearGradient>
      <View style={{ backgroundColor: p.panel, borderRadius: 30, marginTop: 8, paddingHorizontal: 22, height: 54, flexDirection: 'row', alignItems: 'center', gap: 16 }}>
        <View style={{ flex: 1 }}>{battersLine}</View>
        {bowlerLine}
      </View>
    </View>
  );
}

/** An organic cell: a sculpted pebble of leaf-green — big soft rounding,
 * a warm light caught along its top, a deep soft shadow under it. */
function OrganicCell({ style, children }: { style?: StyleProp<ViewStyle>; children?: ReactNode }) {
  return (
    <View style={[{ backgroundColor: '#39512E', borderRadius: 26, borderWidth: 1, borderColor: 'rgba(247,242,223,0.14)', overflow: 'hidden', justifyContent: 'center', shadowColor: '#000', shadowOpacity: 0.35, shadowRadius: 7, shadowOffset: { width: 0, height: 4 }, elevation: 5 }, style]}>
      <View pointerEvents="none" style={{ position: 'absolute', top: 0, left: 20, right: 20, height: 2, backgroundColor: 'rgba(247,242,223,0.28)', borderRadius: 1 }} />
      {children}
    </View>
  );
}

/** The organic score cell: the score in bone-white with a warm ochre
 * glow, raised off the leaf. On a moment the cell fills with the event
 * colour and the word rides the flip. */
function OrganicScore({ m, style, big = true }: { m: ScoreModel; style?: StyleProp<ViewStyle>; big?: boolean }) {
  const flip = useFlip();
  const overs = m.overs.split(' / ')[0] ?? m.overs;
  return (
    <OrganicCell style={style}>
      {flip ? (
        <View style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: flip.colour }} />
      ) : null}
      {flip ? (
        <FlipMotion style={{ flex: 1, justifyContent: 'center', paddingHorizontal: 16 }}>
          <Text style={{ color: readableOn(flip.colour), fontWeight: '900', fontStyle: 'italic', fontSize: big ? 38 : 31, letterSpacing: 1, ...cond }} numberOfLines={1}>
            {flip.label}
          </Text>
        </FlipMotion>
      ) : (
        <View style={{ paddingHorizontal: 16 }}>
          <Text style={{ color: '#E3B341', fontSize: 12, fontWeight: '900', letterSpacing: 1.8, ...cond }} numberOfLines={1}>
            {upper(m.team.name)}
          </Text>
          <View style={{ flexDirection: 'row', alignItems: 'baseline' }}>
            <Text style={{ color: '#F7F2DF', fontSize: big ? 45 : 38, fontWeight: '900', lineHeight: big ? 48 : 41, textShadowColor: 'rgba(227,179,65,0.45)', textShadowOffset: { width: 0, height: 2 }, textShadowRadius: 6, ...cond, ...TABULAR }}>{slash(m.score)}</Text>
            <Text style={{ color: '#BCC7A4', fontSize: 14, fontWeight: '800', ...cond, ...TABULAR }}> {overs} OV</Text>
          </View>
        </View>
      )}
    </OrganicCell>
  );
}

/** The organic fact cell: the rotating fact BIG in warm glowing type;
 * in a chase it pins the equation. Fallbacks keep it full. */
function OrganicFact({ m, style }: { m: ScoreModel; style?: StyleProp<ViewStyle> }) {
  const win1 = useFactWindow(m.facts, 1);
  const f = win1.items[0];
  const rrr = m.facts.find((x) => x.key === 'rrr');
  const stripText = m.strip[0]?.text;
  const big =
    m.target != null && m.banner
      ? { label: `TARGET ${String(m.target)}`, value: upper(m.banner ?? ''), sub: rrr ? `RRR ${rrr.value}` : null, cycle: `chase:${m.banner}` }
      : f
        ? { label: upper(f.label), value: upper(f.value), sub: null as string | null, cycle: win1.cycle }
        : stripText
          ? { label: 'LIVE', value: upper(stripText), sub: null as string | null, cycle: 'strip' }
          : { label: 'MATCH', value: `${upper(m.team.short)} v ${upper(m.opponent)}`, sub: null as string | null, cycle: 'fixture' };
  const len = big.value.length;
  const vsize = len <= 3 ? 38 : len <= 6 ? 33 : len <= 12 ? 27 : len <= 20 ? 22 : 18;
  return (
    <OrganicCell style={style}>
      <FactFade cycle={big.cycle} style={{ paddingHorizontal: 16 }}>
        <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 10 }}>
          <Text style={{ color: '#E3B341', fontSize: 11, fontWeight: '900', letterSpacing: 2.2, ...cond }} numberOfLines={1}>
            {big.label}
          </Text>
          {big.sub ? (
            <Text style={{ color: '#9CC184', fontSize: 11, fontWeight: '800', letterSpacing: 1.2, ...cond }} numberOfLines={1}>
              {big.sub}
            </Text>
          ) : null}
        </View>
        <Text style={{ color: '#F7F2DF', fontSize: vsize, fontWeight: '900', lineHeight: Math.round(vsize * 1.1), textShadowColor: 'rgba(227,179,65,0.4)', textShadowOffset: { width: 0, height: 2 }, textShadowRadius: 6, ...cond, ...TABULAR }} numberOfLines={1}>
          {big.value}
        </Text>
      </FactFade>
    </OrganicCell>
  );
}

/**
 * Organic Design (30-design batch, 2026-12-09): a sculpted bar of deep
 * moss and leaf — pebble cells with big flowing rounding, soft leaf
 * light drifting behind them, the play in warm bone-white type with an
 * ochre glow. Big raised type throughout. The native painter and the
 * web canvas match.
 */
function Organic({ m, narrow }: { m: ScoreModel; narrow: boolean }) {
  const p = m.palette;
  const oppState = m.opponentScore ? `${m.opponentScore} (${m.opponentOvers ?? ''})` : 'YET TO BAT';
  const drift = (
    <>
      <View pointerEvents="none" style={{ position: 'absolute', top: -80, left: 120, width: 200, height: 200, borderRadius: 100, backgroundColor: '#4A6B35', opacity: 0.35 }} />
      <View pointerEvents="none" style={{ position: 'absolute', bottom: -100, right: 200, width: 220, height: 220, borderRadius: 110, backgroundColor: '#E3B341', opacity: 0.08 }} />
      <View pointerEvents="none" style={{ position: 'absolute', top: -50, right: 420, width: 130, height: 130, borderRadius: 65, backgroundColor: '#7FA85C', opacity: 0.16 }} />
    </>
  );
  const batterRows = (
    <View style={{ gap: 5, paddingHorizontal: 15 }}>
      {m.batters.map((b) => (
        <View key={b.name} style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
          <Text style={{ color: '#F7F2DF', fontSize: 16.5, fontWeight: b.onStrike ? '900' : '600', flexShrink: 1, ...cond }} numberOfLines={1}>
            {upper(b.name)}
            {b.onStrike ? <Text style={{ color: '#E3B341' }}> *</Text> : null}
          </Text>
          <Text style={{ color: '#F7F2DF', fontSize: 17.5, fontWeight: '900', marginLeft: 'auto', ...cond, ...TABULAR }}>{b.runs}</Text>
          <Text style={{ color: p.muted, fontSize: 12.5, fontWeight: '600', ...cond, ...TABULAR }}>({b.balls})</Text>
        </View>
      ))}
    </View>
  );
  const bowlerInner = (
    <View style={{ gap: 4, paddingHorizontal: 15 }}>
      <Text style={{ color: '#9CC184', fontSize: 9, fontWeight: '900', letterSpacing: 2.2, ...cond }}>BOWLING</Text>
      <BowlerAnim m={m} style={{ flexDirection: 'row', alignItems: 'baseline', gap: 9 }}>
        <Text style={{ color: '#F7F2DF', fontSize: 16.5, fontWeight: '800', flexShrink: 1, ...cond }} numberOfLines={1}>
          {upper(m.bowler?.name ?? m.opponentName)}
        </Text>
        {m.bowler ? (
          <Text style={{ color: '#E3B341', fontSize: 15.5, fontWeight: '900', marginLeft: 'auto', ...cond, ...TABULAR }}>{m.bowler.figures}</Text>
        ) : null}
      </BowlerAnim>
      <Chips chips={m.chips} size={19} />
    </View>
  );
  const badgeCell = (logo: string | null, colour: string, short: string, size: number) => (
    <OrganicCell style={{ width: size + 24, height: size + 24 }}>
      <View style={{ alignItems: 'center', justifyContent: 'center', flex: 1 }}>
        <View style={{ borderRadius: 999, borderWidth: 3, borderColor: colour, padding: 2 }}>
          <TeamLogo logo={logo} colour={colour} short={short} size={size} />
        </View>
      </View>
    </OrganicCell>
  );
  if (narrow) {
    return (
      <View style={{ paddingTop: 14, paddingHorizontal: 2 }}>
        <LinearGradient colors={[p.panel, p.bg]} start={{ x: 0, y: 0 }} end={{ x: 0, y: 1 }} style={{ borderRadius: 30, padding: 11, gap: 10, overflow: 'hidden', ...shadowDeep }}>
          {drift}
          <View style={{ flexDirection: 'row', gap: 10 }}>
            {badgeCell(m.team.logo, m.team.colour, m.team.short, 48)}
            <OrganicScore m={m} big={false} style={{ flex: 1, height: 72 }} />
          </View>
          <OrganicFact m={m} style={{ height: 62 }} />
          <OrganicCell>
            <View style={{ paddingVertical: 9 }}>{batterRows}</View>
          </OrganicCell>
          <OrganicCell>
            <View style={{ paddingVertical: 8 }}>{bowlerInner}</View>
          </OrganicCell>
        </LinearGradient>
      </View>
    );
  }
  return (
    <View style={{ paddingTop: 14, paddingHorizontal: 2 }}>
      <LinearGradient colors={[p.panel, p.bg]} start={{ x: 0, y: 0 }} end={{ x: 0, y: 1 }} style={{ borderRadius: 34, padding: 12, overflow: 'hidden', ...shadowDeep }}>
        {drift}
        <View style={{ flexDirection: 'row', gap: 11 }}>
          {badgeCell(m.team.logo, m.team.colour, m.team.short, 62)}
          <OrganicScore m={m} style={{ flex: 1.05, height: 88 }} />
          <OrganicFact m={m} style={{ flex: 1, height: 88 }} />
          <OrganicCell style={{ width: 176 }}>
            <View style={{ paddingHorizontal: 14, gap: 2 }}>
              <Text style={{ color: '#F7F2DF', fontSize: 15, fontWeight: '900', letterSpacing: 0.5, ...cond }} numberOfLines={1}>
                {upper(m.opponentName)}
              </Text>
              <Text style={{ color: p.muted, fontSize: 12, fontWeight: '700', ...cond, ...TABULAR }}>{oppState}</Text>
            </View>
          </OrganicCell>
          {badgeCell(m.opponentLogo, m.opponentColour, m.opponent, 62)}
        </View>
        <View style={{ flexDirection: 'row', gap: 11, marginTop: 11 }}>
          <OrganicCell style={{ flex: 1.35 }}>
            <View style={{ paddingVertical: 9 }}>{batterRows}</View>
          </OrganicCell>
          <OrganicCell style={{ flex: 1 }}>
            <View style={{ paddingVertical: 8 }}>{bowlerInner}</View>
          </OrganicCell>
        </View>
      </LinearGradient>
    </View>
  );
}

/** The holographic spectrum, in order. */
const SPECTRUM = ['#FF5C5C', '#FFB347', '#FFD21F', '#2EE6A8', '#4DE8FF', '#B76BFF', '#FF71CE'] as const;

/** A holographic cell: dark glass edged in one hue of the spectrum,
 * a prismatic light strip along its top. */
function HoloCell({ style, edge, children }: { style?: StyleProp<ViewStyle>; edge: string; children?: ReactNode }) {
  return (
    <View style={[{ backgroundColor: 'rgba(255,255,255,0.05)', borderRadius: 16, borderWidth: 1, borderColor: edge, overflow: 'hidden', justifyContent: 'center', shadowColor: '#000', shadowOpacity: 0.4, shadowRadius: 7, shadowOffset: { width: 0, height: 4 }, elevation: 5 }, style]}>
      <LinearGradient colors={[...SPECTRUM]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 2.5, opacity: 0.85 }} />
      {children}
    </View>
  );
}

/** The holographic score cell: the score in bright prismatic type over
 * a spectrum rule. On a moment the cell fills with the event colour. */
function HoloScore({ m, style, big = true }: { m: ScoreModel; style?: StyleProp<ViewStyle>; big?: boolean }) {
  const flip = useFlip();
  const overs = m.overs.split(' / ')[0] ?? m.overs;
  return (
    <HoloCell edge="rgba(125,249,255,0.55)" style={style}>
      {flip ? (
        <View style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: flip.colour }} />
      ) : null}
      {flip ? (
        <FlipMotion style={{ flex: 1, justifyContent: 'center', paddingHorizontal: 16 }}>
          <Text style={{ color: readableOn(flip.colour), fontWeight: '900', fontStyle: 'italic', fontSize: big ? 38 : 31, letterSpacing: 1, ...cond }} numberOfLines={1}>
            {flip.label}
          </Text>
        </FlipMotion>
      ) : (
        <View style={{ paddingHorizontal: 16 }}>
          <Text style={{ color: '#7DF9FF', fontSize: 12, fontWeight: '900', letterSpacing: 1.8, ...cond }} numberOfLines={1}>
            {upper(m.team.name)}
          </Text>
          <View style={{ flexDirection: 'row', alignItems: 'baseline' }}>
            <Text style={{ color: '#FFFFFF', fontSize: big ? 45 : 38, fontWeight: '900', lineHeight: big ? 48 : 41, textShadowColor: 'rgba(255,113,206,0.6)', textShadowOffset: { width: 0, height: 2 }, textShadowRadius: 8, ...cond, ...TABULAR }}>{slash(m.score)}</Text>
            <Text style={{ color: '#B9B9D9', fontSize: 14, fontWeight: '800', ...cond, ...TABULAR }}> {overs} OV</Text>
          </View>
          <LinearGradient colors={[...SPECTRUM]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={{ height: 3, borderRadius: 2, marginTop: 3 }} />
        </View>
      )}
    </HoloCell>
  );
}

/** The holographic fact cell: the rotating fact BIG in prismatic type;
 * in a chase it pins the equation. Fallbacks keep it full. */
function HoloFact({ m, style }: { m: ScoreModel; style?: StyleProp<ViewStyle> }) {
  const win1 = useFactWindow(m.facts, 1);
  const f = win1.items[0];
  const rrr = m.facts.find((x) => x.key === 'rrr');
  const stripText = m.strip[0]?.text;
  const big =
    m.target != null && m.banner
      ? { label: `TARGET ${String(m.target)}`, value: upper(m.banner ?? ''), sub: rrr ? `RRR ${rrr.value}` : null, cycle: `chase:${m.banner}` }
      : f
        ? { label: upper(f.label), value: upper(f.value), sub: null as string | null, cycle: win1.cycle }
        : stripText
          ? { label: 'LIVE', value: upper(stripText), sub: null as string | null, cycle: 'strip' }
          : { label: 'MATCH', value: `${upper(m.team.short)} v ${upper(m.opponent)}`, sub: null as string | null, cycle: 'fixture' };
  const len = big.value.length;
  const vsize = len <= 3 ? 38 : len <= 6 ? 33 : len <= 12 ? 27 : len <= 20 ? 22 : 18;
  return (
    <HoloCell edge="rgba(255,113,206,0.5)" style={style}>
      <FactFade cycle={big.cycle} style={{ paddingHorizontal: 16 }}>
        <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 10 }}>
          <Text style={{ color: '#FF71CE', fontSize: 11, fontWeight: '900', letterSpacing: 2.2, ...cond }} numberOfLines={1}>
            {big.label}
          </Text>
          {big.sub ? (
            <Text style={{ color: '#7DF9FF', fontSize: 11, fontWeight: '800', letterSpacing: 1.2, ...cond }} numberOfLines={1}>
              {big.sub}
            </Text>
          ) : null}
        </View>
        <Text style={{ color: '#FFFFFF', fontSize: vsize, fontWeight: '900', lineHeight: Math.round(vsize * 1.1), textShadowColor: 'rgba(77,232,255,0.55)', textShadowOffset: { width: 0, height: 2 }, textShadowRadius: 8, ...cond, ...TABULAR }} numberOfLines={1}>
          {big.value}
        </Text>
      </FactFade>
    </HoloCell>
  );
}

/**
 * Holographic Design (30-design batch, 2026-12-09): iridescent panels
 * on near-black indigo — a rainbow sheen across the bar, prismatic
 * light strips on every cell, holographic badge rings, the score in
 * bright prismatic type. Big raised type throughout. The native
 * painter and the web canvas match.
 */
function Holographic({ m, narrow }: { m: ScoreModel; narrow: boolean }) {
  const p = m.palette;
  const oppState = m.opponentScore ? `${m.opponentScore} (${m.opponentOvers ?? ''})` : 'YET TO BAT';
  const sheen = (
    <>
      <LinearGradient colors={['rgba(255,92,92,0.13)', 'rgba(255,210,31,0.10)', 'rgba(46,230,168,0.10)', 'rgba(77,232,255,0.12)', 'rgba(183,107,255,0.13)']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }} />
      <LinearGradient colors={[...SPECTRUM]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 3 }} />
    </>
  );
  const batterRows = (
    <View style={{ gap: 5, paddingHorizontal: 15 }}>
      {m.batters.map((b) => (
        <View key={b.name} style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
          <Text style={{ color: '#FFFFFF', fontSize: 16.5, fontWeight: b.onStrike ? '900' : '600', flexShrink: 1, ...cond }} numberOfLines={1}>
            {upper(b.name)}
            {b.onStrike ? <Text style={{ color: '#7DF9FF' }}> *</Text> : null}
          </Text>
          <Text style={{ color: '#FFFFFF', fontSize: 17.5, fontWeight: '900', marginLeft: 'auto', ...cond, ...TABULAR }}>{b.runs}</Text>
          <Text style={{ color: p.muted, fontSize: 12.5, fontWeight: '600', ...cond, ...TABULAR }}>({b.balls})</Text>
        </View>
      ))}
    </View>
  );
  const bowlerInner = (
    <View style={{ gap: 4, paddingHorizontal: 15 }}>
      <Text style={{ color: '#B76BFF', fontSize: 9, fontWeight: '900', letterSpacing: 2.2, ...cond }}>BOWLING</Text>
      <BowlerAnim m={m} style={{ flexDirection: 'row', alignItems: 'baseline', gap: 9 }}>
        <Text style={{ color: '#FFFFFF', fontSize: 16.5, fontWeight: '800', flexShrink: 1, ...cond }} numberOfLines={1}>
          {upper(m.bowler?.name ?? m.opponentName)}
        </Text>
        {m.bowler ? (
          <Text style={{ color: '#7DF9FF', fontSize: 15.5, fontWeight: '900', marginLeft: 'auto', ...cond, ...TABULAR }}>{m.bowler.figures}</Text>
        ) : null}
      </BowlerAnim>
      <Chips chips={m.chips} size={19} />
    </View>
  );
  const badgeCell = (logo: string | null, colour: string, short: string, size: number, edge: string) => (
    <HoloCell edge={edge} style={{ width: size + 24, height: size + 24 }}>
      <View style={{ alignItems: 'center', justifyContent: 'center', flex: 1 }}>
        <TeamLogo logo={logo} colour={colour} short={short} size={size} />
      </View>
    </HoloCell>
  );
  if (narrow) {
    return (
      <View style={{ paddingTop: 14, paddingHorizontal: 2 }}>
        <LinearGradient colors={[p.panel, p.bg]} start={{ x: 0, y: 0 }} end={{ x: 0, y: 1 }} style={{ borderRadius: 20, padding: 11, gap: 10, overflow: 'hidden', ...shadowDeep }}>
          {sheen}
          <View style={{ flexDirection: 'row', gap: 10 }}>
            {badgeCell(m.team.logo, m.team.colour, m.team.short, 48, 'rgba(125,249,255,0.55)')}
            <HoloScore m={m} big={false} style={{ flex: 1, height: 72 }} />
          </View>
          <HoloFact m={m} style={{ height: 62 }} />
          <HoloCell edge="rgba(46,230,168,0.45)">
            <View style={{ paddingVertical: 9 }}>{batterRows}</View>
          </HoloCell>
          <HoloCell edge="rgba(183,107,255,0.5)">
            <View style={{ paddingVertical: 8 }}>{bowlerInner}</View>
          </HoloCell>
        </LinearGradient>
      </View>
    );
  }
  return (
    <View style={{ paddingTop: 14, paddingHorizontal: 2 }}>
      <LinearGradient colors={[p.panel, p.bg]} start={{ x: 0, y: 0 }} end={{ x: 0, y: 1 }} style={{ borderRadius: 20, padding: 12, overflow: 'hidden', ...shadowDeep }}>
        {sheen}
        <View style={{ flexDirection: 'row', gap: 11 }}>
          {badgeCell(m.team.logo, m.team.colour, m.team.short, 62, 'rgba(125,249,255,0.55)')}
          <HoloScore m={m} style={{ flex: 1.05, height: 88 }} />
          <HoloFact m={m} style={{ flex: 1, height: 88 }} />
          <HoloCell edge="rgba(255,210,31,0.45)" style={{ width: 176 }}>
            <View style={{ paddingHorizontal: 14, gap: 2 }}>
              <Text style={{ color: '#FFFFFF', fontSize: 15, fontWeight: '900', letterSpacing: 0.5, ...cond }} numberOfLines={1}>
                {upper(m.opponentName)}
              </Text>
              <Text style={{ color: p.muted, fontSize: 12, fontWeight: '700', ...cond, ...TABULAR }}>{oppState}</Text>
            </View>
          </HoloCell>
          {badgeCell(m.opponentLogo, m.opponentColour, m.opponent, 62, 'rgba(255,113,206,0.55)')}
        </View>
        <View style={{ flexDirection: 'row', gap: 11, marginTop: 11 }}>
          <HoloCell edge="rgba(46,230,168,0.45)" style={{ flex: 1.35 }}>
            <View style={{ paddingVertical: 9 }}>{batterRows}</View>
          </HoloCell>
          <HoloCell edge="rgba(183,107,255,0.5)" style={{ flex: 1 }}>
            <View style={{ paddingVertical: 8 }}>{bowlerInner}</View>
          </HoloCell>
        </View>
      </LinearGradient>
    </View>
  );
}

/** A metallic plate: black glass rimmed in chrome, a hard metal light
 * along its top edge, sitting in the chrome slab. */
function MetalPlate({ style, children }: { style?: StyleProp<ViewStyle>; children?: ReactNode }) {
  return (
    <View style={[{ backgroundColor: '#191D23', borderRadius: 10, borderWidth: 1.5, borderColor: '#C9D2DE', overflow: 'hidden', justifyContent: 'center', shadowColor: '#000', shadowOpacity: 0.45, shadowRadius: 6, shadowOffset: { width: 0, height: 3 }, elevation: 5 }, style]}>
      <View pointerEvents="none" style={{ position: 'absolute', top: 0, left: 10, right: 10, height: 2, backgroundColor: 'rgba(255,255,255,0.75)' }} />
      <View pointerEvents="none" style={{ position: 'absolute', bottom: 0, left: 10, right: 10, height: 2, backgroundColor: 'rgba(0,0,0,0.8)' }} />
      {children}
    </View>
  );
}

/** A chrome bolt for the slab's corners. */
function ChromeBolt({ size = 11 }: { size?: number }) {
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: '#8A94A1', borderWidth: 1, borderColor: '#565E69', alignItems: 'center', justifyContent: 'center' }}>
      <View style={{ width: size * 0.55, height: size * 0.55, borderRadius: size / 4, backgroundColor: '#D9DFE8' }} />
    </View>
  );
}

/** The metallic score plate: the score extruded in chrome-white on
 * black glass, a team-colour inlay under it. On a moment the plate
 * fills with the event colour. */
function MetalScore({ m, style, big = true }: { m: ScoreModel; style?: StyleProp<ViewStyle>; big?: boolean }) {
  const flip = useFlip();
  const overs = m.overs.split(' / ')[0] ?? m.overs;
  const tc = broadcastColour(m.team.colour);
  return (
    <MetalPlate style={style}>
      {flip ? (
        <View style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: flip.colour }} />
      ) : null}
      {flip ? (
        <FlipMotion style={{ flex: 1, justifyContent: 'center', paddingHorizontal: 16 }}>
          <Text style={{ color: readableOn(flip.colour), fontWeight: '900', fontStyle: 'italic', fontSize: big ? 38 : 31, letterSpacing: 1, ...cond }} numberOfLines={1}>
            {flip.label}
          </Text>
        </FlipMotion>
      ) : (
        <View style={{ paddingHorizontal: 16 }}>
          <Text style={{ color: '#D9DFE8', fontSize: 12, fontWeight: '900', letterSpacing: 1.8, ...cond }} numberOfLines={1}>
            {upper(m.team.name)}
          </Text>
          <View style={{ flexDirection: 'row', alignItems: 'baseline' }}>
            <Text style={{ color: '#FFFFFF', fontSize: big ? 45 : 38, fontWeight: '900', lineHeight: big ? 48 : 41, textShadowColor: 'rgba(0,0,0,0.95)', textShadowOffset: { width: 2.5, height: 3 }, textShadowRadius: 0, ...cond, ...TABULAR }}>{slash(m.score)}</Text>
            <Text style={{ color: '#FFC93C', fontSize: 14, fontWeight: '800', ...cond, ...TABULAR }}> {overs} OV</Text>
          </View>
          <View style={{ height: 3, backgroundColor: tc, marginTop: 3, borderRadius: 2 }} />
        </View>
      )}
    </MetalPlate>
  );
}

/** The metallic fact plate: the rotating fact BIG and extruded; in a
 * chase it pins the equation. Fallbacks keep it full. */
function MetalFact({ m, style }: { m: ScoreModel; style?: StyleProp<ViewStyle> }) {
  const win1 = useFactWindow(m.facts, 1);
  const f = win1.items[0];
  const rrr = m.facts.find((x) => x.key === 'rrr');
  const stripText = m.strip[0]?.text;
  const big =
    m.target != null && m.banner
      ? { label: `TARGET ${String(m.target)}`, value: upper(m.banner ?? ''), sub: rrr ? `RRR ${rrr.value}` : null, cycle: `chase:${m.banner}` }
      : f
        ? { label: upper(f.label), value: upper(f.value), sub: null as string | null, cycle: win1.cycle }
        : stripText
          ? { label: 'LIVE', value: upper(stripText), sub: null as string | null, cycle: 'strip' }
          : { label: 'MATCH', value: `${upper(m.team.short)} v ${upper(m.opponent)}`, sub: null as string | null, cycle: 'fixture' };
  const len = big.value.length;
  const vsize = len <= 3 ? 38 : len <= 6 ? 33 : len <= 12 ? 27 : len <= 20 ? 22 : 18;
  return (
    <MetalPlate style={style}>
      <FactFade cycle={big.cycle} style={{ paddingHorizontal: 16 }}>
        <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 10 }}>
          <Text style={{ color: '#FFC93C', fontSize: 11, fontWeight: '900', letterSpacing: 2.2, ...cond }} numberOfLines={1}>
            {big.label}
          </Text>
          {big.sub ? (
            <Text style={{ color: '#D9DFE8', fontSize: 11, fontWeight: '800', letterSpacing: 1.2, ...cond }} numberOfLines={1}>
              {big.sub}
            </Text>
          ) : null}
        </View>
        <Text style={{ color: '#FFFFFF', fontSize: vsize, fontWeight: '900', lineHeight: Math.round(vsize * 1.1), textShadowColor: 'rgba(0,0,0,0.95)', textShadowOffset: { width: 2, height: 2.5 }, textShadowRadius: 0, ...cond, ...TABULAR }} numberOfLines={1}>
          {big.value}
        </Text>
      </FactFade>
    </MetalPlate>
  );
}

/**
 * Metallic 3D (30-design batch, 2026-12-09): heavy polished chrome —
 * a bright mirror-metal slab bolted at the corners, the play on
 * black-glass plates rimmed in chrome, the numerals extruded with a
 * hard metal shadow. Big raised type throughout. The native painter
 * and the web canvas match.
 */
function Metallic3d({ m, narrow }: { m: ScoreModel; narrow: boolean }) {
  const p = m.palette;
  const oppState = m.opponentScore ? `${m.opponentScore} (${m.opponentOvers ?? ''})` : 'YET TO BAT';
  const bolts = (
    <>
      <View pointerEvents="none" style={{ position: 'absolute', top: 5, left: 5 }}><ChromeBolt /></View>
      <View pointerEvents="none" style={{ position: 'absolute', top: 5, right: 5 }}><ChromeBolt /></View>
      <View pointerEvents="none" style={{ position: 'absolute', bottom: 5, left: 5 }}><ChromeBolt /></View>
      <View pointerEvents="none" style={{ position: 'absolute', bottom: 5, right: 5 }}><ChromeBolt /></View>
    </>
  );
  const batterRows = (
    <View style={{ gap: 5, paddingHorizontal: 15 }}>
      {m.batters.map((b) => (
        <View key={b.name} style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
          <Text style={{ color: '#FFFFFF', fontSize: 16.5, fontWeight: b.onStrike ? '900' : '600', flexShrink: 1, ...cond }} numberOfLines={1}>
            {upper(b.name)}
            {b.onStrike ? <Text style={{ color: '#FFC93C' }}> *</Text> : null}
          </Text>
          <Text style={{ color: '#FFFFFF', fontSize: 17.5, fontWeight: '900', marginLeft: 'auto', ...cond, ...TABULAR }}>{b.runs}</Text>
          <Text style={{ color: p.muted, fontSize: 12.5, fontWeight: '600', ...cond, ...TABULAR }}>({b.balls})</Text>
        </View>
      ))}
    </View>
  );
  const bowlerInner = (
    <View style={{ gap: 4, paddingHorizontal: 15 }}>
      <Text style={{ color: '#FFC93C', fontSize: 9, fontWeight: '900', letterSpacing: 2.2, ...cond }}>BOWLING</Text>
      <BowlerAnim m={m} style={{ flexDirection: 'row', alignItems: 'baseline', gap: 9 }}>
        <Text style={{ color: '#FFFFFF', fontSize: 16.5, fontWeight: '800', flexShrink: 1, ...cond }} numberOfLines={1}>
          {upper(m.bowler?.name ?? m.opponentName)}
        </Text>
        {m.bowler ? (
          <Text style={{ color: '#FFC93C', fontSize: 15.5, fontWeight: '900', marginLeft: 'auto', ...cond, ...TABULAR }}>{m.bowler.figures}</Text>
        ) : null}
      </BowlerAnim>
      <Chips chips={m.chips} size={19} />
    </View>
  );
  const badgePlate = (logo: string | null, colour: string, short: string, size: number) => (
    <MetalPlate style={{ width: size + 24, height: size + 24 }}>
      <View style={{ alignItems: 'center', justifyContent: 'center', flex: 1 }}>
        <View style={{ borderRadius: 999, borderWidth: 2.5, borderColor: '#E8EDF4', padding: 1.5 }}>
          <TeamLogo logo={logo} colour={colour} short={short} size={size} />
        </View>
      </View>
    </MetalPlate>
  );
  if (narrow) {
    return (
      <View style={{ paddingTop: 14, paddingHorizontal: 2 }}>
        <LinearGradient colors={['#E8EDF4', '#AEB7C4', '#79828F']} start={{ x: 0, y: 0 }} end={{ x: 0, y: 1 }} style={{ borderRadius: 14, padding: 11, gap: 10, overflow: 'hidden', ...shadowDeep }}>
          {bolts}
          <View style={{ flexDirection: 'row', gap: 10 }}>
            {badgePlate(m.team.logo, m.team.colour, m.team.short, 48)}
            <MetalScore m={m} big={false} style={{ flex: 1, height: 72 }} />
          </View>
          <MetalFact m={m} style={{ height: 62 }} />
          <MetalPlate>
            <View style={{ paddingVertical: 9 }}>{batterRows}</View>
          </MetalPlate>
          <MetalPlate>
            <View style={{ paddingVertical: 8 }}>{bowlerInner}</View>
          </MetalPlate>
        </LinearGradient>
      </View>
    );
  }
  return (
    <View style={{ paddingTop: 14, paddingHorizontal: 2 }}>
      <LinearGradient colors={['#E8EDF4', '#AEB7C4', '#79828F']} start={{ x: 0, y: 0 }} end={{ x: 0, y: 1 }} style={{ borderRadius: 14, padding: 12, overflow: 'hidden', ...shadowDeep }}>
        {bolts}
        <View style={{ flexDirection: 'row', gap: 11 }}>
          {badgePlate(m.team.logo, m.team.colour, m.team.short, 62)}
          <MetalScore m={m} style={{ flex: 1.05, height: 88 }} />
          <MetalFact m={m} style={{ flex: 1, height: 88 }} />
          <MetalPlate style={{ width: 176 }}>
            <View style={{ paddingHorizontal: 14, gap: 2 }}>
              <Text style={{ color: '#FFFFFF', fontSize: 15, fontWeight: '900', letterSpacing: 0.5, ...cond }} numberOfLines={1}>
                {upper(m.opponentName)}
              </Text>
              <Text style={{ color: p.muted, fontSize: 12, fontWeight: '700', ...cond, ...TABULAR }}>{oppState}</Text>
            </View>
          </MetalPlate>
          {badgePlate(m.opponentLogo, m.opponentColour, m.opponent, 62)}
        </View>
        <View style={{ flexDirection: 'row', gap: 11, marginTop: 11 }}>
          <MetalPlate style={{ flex: 1.35 }}>
            <View style={{ paddingVertical: 9 }}>{batterRows}</View>
          </MetalPlate>
          <MetalPlate style={{ flex: 1 }}>
            <View style={{ paddingVertical: 8 }}>{bowlerInner}</View>
          </MetalPlate>
        </View>
      </LinearGradient>
    </View>
  );
}

/** The HUD corner brackets: four targeting corners in light cyan. */
function HudCorners({ inset = 3, len = 10, colour = '#38E1FF' }: { inset?: number; len?: number; colour?: string }) {
  const base = { position: 'absolute', width: len, height: len, borderColor: colour } as const;
  return (
    <>
      <View pointerEvents="none" style={{ ...base, top: inset, left: inset, borderTopWidth: 2, borderLeftWidth: 2 }} />
      <View pointerEvents="none" style={{ ...base, top: inset, right: inset, borderTopWidth: 2, borderRightWidth: 2 }} />
      <View pointerEvents="none" style={{ ...base, bottom: inset, left: inset, borderBottomWidth: 2, borderLeftWidth: 2 }} />
      <View pointerEvents="none" style={{ ...base, bottom: inset, right: inset, borderBottomWidth: 2, borderRightWidth: 2 }} />
    </>
  );
}

/** A HUD panel: deep-space glass framed by targeting brackets. */
function HudCell({ style, children }: { style?: StyleProp<ViewStyle>; children?: ReactNode }) {
  return (
    <View style={[{ backgroundColor: 'rgba(11,33,54,0.88)', borderWidth: 1, borderColor: 'rgba(56,225,255,0.28)', overflow: 'hidden', justifyContent: 'center', shadowColor: '#000', shadowOpacity: 0.45, shadowRadius: 7, shadowOffset: { width: 0, height: 4 }, elevation: 5 }, style]}>
      <HudCorners />
      {children}
    </View>
  );
}

/** The HUD data ticks: a row of small segments, some lit — the
 * scanline under the score. */
function HudTicks({ count = 26, lit = 17 }: { count?: number; lit?: number }) {
  return (
    <View style={{ flexDirection: 'row', gap: 2.5, marginTop: 4 }}>
      {Array.from({ length: count }, (_, i) => (
        <View key={i} style={{ width: 7, height: 3, backgroundColor: i < lit ? '#38E1FF' : 'rgba(56,225,255,0.22)' }} />
      ))}
    </View>
  );
}

/** The HUD score panel: glowing digital type over a data-tick
 * scanline. On a moment the panel fills with the event colour. */
function HudScore({ m, style, big = true }: { m: ScoreModel; style?: StyleProp<ViewStyle>; big?: boolean }) {
  const flip = useFlip();
  const overs = m.overs.split(' / ')[0] ?? m.overs;
  return (
    <HudCell style={style}>
      {flip ? (
        <View style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: flip.colour }} />
      ) : null}
      {flip ? (
        <FlipMotion style={{ flex: 1, justifyContent: 'center', paddingHorizontal: 16 }}>
          <Text style={{ color: readableOn(flip.colour), fontWeight: '900', fontStyle: 'italic', fontSize: big ? 38 : 31, letterSpacing: 1, ...cond }} numberOfLines={1}>
            {flip.label}
          </Text>
        </FlipMotion>
      ) : (
        <View style={{ paddingHorizontal: 16 }}>
          <Text style={{ color: '#38E1FF', fontSize: 12, fontWeight: '900', letterSpacing: 2.4, ...cond }} numberOfLines={1}>
            {upper(m.team.name)}
          </Text>
          <View style={{ flexDirection: 'row', alignItems: 'baseline' }}>
            <Text style={{ color: '#E8FBFF', fontSize: big ? 45 : 38, fontWeight: '900', lineHeight: big ? 48 : 41, textShadowColor: 'rgba(56,225,255,0.65)', textShadowOffset: { width: 0, height: 2 }, textShadowRadius: 9, ...cond, ...TABULAR }}>{slash(m.score)}</Text>
            <Text style={{ color: '#8FB8CC', fontSize: 14, fontWeight: '800', ...cond, ...TABULAR }}> {overs} OV</Text>
          </View>
          <HudTicks />
        </View>
      )}
    </HudCell>
  );
}

/** The HUD fact panel: the rotating fact BIG and glowing; in a chase
 * it pins the equation. Fallbacks keep it full. */
function HudFact({ m, style }: { m: ScoreModel; style?: StyleProp<ViewStyle> }) {
  const win1 = useFactWindow(m.facts, 1);
  const f = win1.items[0];
  const rrr = m.facts.find((x) => x.key === 'rrr');
  const stripText = m.strip[0]?.text;
  const big =
    m.target != null && m.banner
      ? { label: `TARGET ${String(m.target)}`, value: upper(m.banner ?? ''), sub: rrr ? `RRR ${rrr.value}` : null, cycle: `chase:${m.banner}` }
      : f
        ? { label: upper(f.label), value: upper(f.value), sub: null as string | null, cycle: win1.cycle }
        : stripText
          ? { label: 'LIVE', value: upper(stripText), sub: null as string | null, cycle: 'strip' }
          : { label: 'MATCH', value: `${upper(m.team.short)} v ${upper(m.opponent)}`, sub: null as string | null, cycle: 'fixture' };
  const len = big.value.length;
  const vsize = len <= 3 ? 38 : len <= 6 ? 33 : len <= 12 ? 27 : len <= 20 ? 22 : 18;
  return (
    <HudCell style={style}>
      <FactFade cycle={big.cycle} style={{ paddingHorizontal: 16 }}>
        <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 10 }}>
          <Text style={{ color: '#38E1FF', fontSize: 11, fontWeight: '900', letterSpacing: 2.4, ...cond }} numberOfLines={1}>
            {big.label}
          </Text>
          {big.sub ? (
            <Text style={{ color: '#FFB347', fontSize: 11, fontWeight: '800', letterSpacing: 1.2, ...cond }} numberOfLines={1}>
              {big.sub}
            </Text>
          ) : null}
        </View>
        <Text style={{ color: '#E8FBFF', fontSize: vsize, fontWeight: '900', lineHeight: Math.round(vsize * 1.1), textShadowColor: 'rgba(56,225,255,0.6)', textShadowOffset: { width: 0, height: 2 }, textShadowRadius: 9, ...cond, ...TABULAR }} numberOfLines={1}>
          {big.value}
        </Text>
      </FactFade>
    </HudCell>
  );
}

/**
 * Futuristic HUD (30-design batch, 2026-12-09): sci-fi data panels —
 * deep-space translucent cells framed by targeting corner brackets,
 * tick-ringed badges, a data-tick scanline under the score, glowing
 * cyan statistics. Big raised type throughout. The native painter
 * and the web canvas match.
 */
function Hud({ m, narrow }: { m: ScoreModel; narrow: boolean }) {
  const p = m.palette;
  const oppState = m.opponentScore ? `${m.opponentScore} (${m.opponentOvers ?? ''})` : 'YET TO BAT';
  const batterRows = (
    <View style={{ gap: 5, paddingHorizontal: 15 }}>
      {m.batters.map((b) => (
        <View key={b.name} style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
          <Text style={{ color: '#E8FBFF', fontSize: 16.5, fontWeight: b.onStrike ? '900' : '600', flexShrink: 1, ...cond }} numberOfLines={1}>
            {upper(b.name)}
            {b.onStrike ? <Text style={{ color: '#38E1FF' }}> *</Text> : null}
          </Text>
          <Text style={{ color: '#E8FBFF', fontSize: 17.5, fontWeight: '900', marginLeft: 'auto', ...cond, ...TABULAR }}>{b.runs}</Text>
          <Text style={{ color: p.muted, fontSize: 12.5, fontWeight: '600', ...cond, ...TABULAR }}>({b.balls})</Text>
        </View>
      ))}
    </View>
  );
  const bowlerInner = (
    <View style={{ gap: 4, paddingHorizontal: 15 }}>
      <Text style={{ color: '#38E1FF', fontSize: 9, fontWeight: '900', letterSpacing: 2.4, ...cond }}>BOWLING</Text>
      <BowlerAnim m={m} style={{ flexDirection: 'row', alignItems: 'baseline', gap: 9 }}>
        <Text style={{ color: '#E8FBFF', fontSize: 16.5, fontWeight: '800', flexShrink: 1, ...cond }} numberOfLines={1}>
          {upper(m.bowler?.name ?? m.opponentName)}
        </Text>
        {m.bowler ? (
          <Text style={{ color: '#38E1FF', fontSize: 15.5, fontWeight: '900', marginLeft: 'auto', ...cond, ...TABULAR }}>{m.bowler.figures}</Text>
        ) : null}
      </BowlerAnim>
      <Chips chips={m.chips} size={19} />
    </View>
  );
  const badgeCell = (logo: string | null, colour: string, short: string, size: number) => (
    <HudCell style={{ width: size + 24, height: size + 24 }}>
      <View style={{ alignItems: 'center', justifyContent: 'center', flex: 1 }}>
        <View style={{ borderRadius: 999, borderWidth: 1.5, borderColor: '#38E1FF', padding: 2.5 }}>
          <TeamLogo logo={logo} colour={colour} short={short} size={size} />
        </View>
      </View>
    </HudCell>
  );
  if (narrow) {
    return (
      <View style={{ paddingTop: 14, paddingHorizontal: 2 }}>
        <LinearGradient colors={[p.panel, p.bg]} start={{ x: 0, y: 0 }} end={{ x: 0, y: 1 }} style={{ padding: 11, gap: 10, overflow: 'hidden', ...shadowDeep }}>
          <View style={{ flexDirection: 'row', gap: 10 }}>
            {badgeCell(m.team.logo, m.team.colour, m.team.short, 48)}
            <HudScore m={m} big={false} style={{ flex: 1, height: 72 }} />
          </View>
          <HudFact m={m} style={{ height: 62 }} />
          <HudCell>
            <View style={{ paddingVertical: 9 }}>{batterRows}</View>
          </HudCell>
          <HudCell>
            <View style={{ paddingVertical: 8 }}>{bowlerInner}</View>
          </HudCell>
        </LinearGradient>
      </View>
    );
  }
  return (
    <View style={{ paddingTop: 14, paddingHorizontal: 2 }}>
      <LinearGradient colors={[p.panel, p.bg]} start={{ x: 0, y: 0 }} end={{ x: 0, y: 1 }} style={{ padding: 12, overflow: 'hidden', ...shadowDeep }}>
        <View style={{ flexDirection: 'row', gap: 11 }}>
          {badgeCell(m.team.logo, m.team.colour, m.team.short, 62)}
          <HudScore m={m} style={{ flex: 1.05, height: 88 }} />
          <HudFact m={m} style={{ flex: 1, height: 88 }} />
          <HudCell style={{ width: 176 }}>
            <View style={{ paddingHorizontal: 14, gap: 2 }}>
              <Text style={{ color: '#E8FBFF', fontSize: 15, fontWeight: '900', letterSpacing: 0.5, ...cond }} numberOfLines={1}>
                {upper(m.opponentName)}
              </Text>
              <Text style={{ color: p.muted, fontSize: 12, fontWeight: '700', ...cond, ...TABULAR }}>{oppState}</Text>
            </View>
          </HudCell>
          {badgeCell(m.opponentLogo, m.opponentColour, m.opponent, 62)}
        </View>
        <View style={{ flexDirection: 'row', gap: 11, marginTop: 11 }}>
          <HudCell style={{ flex: 1.35 }}>
            <View style={{ paddingVertical: 9 }}>{batterRows}</View>
          </HudCell>
          <HudCell style={{ flex: 1 }}>
            <View style={{ paddingVertical: 8 }}>{bowlerInner}</View>
          </HudCell>
        </View>
      </LinearGradient>
    </View>
  );
}

/** A Material card: white, rounded, with its own elevation shadow. */
function MaterialCard({ style, children }: { style?: StyleProp<ViewStyle>; children?: ReactNode }) {
  return (
    <View style={[{ backgroundColor: '#FFFFFF', borderRadius: 10, justifyContent: 'center', shadowColor: '#000', shadowOpacity: 0.28, shadowRadius: 6, shadowOffset: { width: 0, height: 3 }, elevation: 6, overflow: 'hidden' }, style]}>
      {children}
    </View>
  );
}

/** The Material score card: the score huge in the primary (team)
 * colour on white. On a moment the card fills with the event colour. */
function MaterialScore({ m, style, big = true }: { m: ScoreModel; style?: StyleProp<ViewStyle>; big?: boolean }) {
  const flip = useFlip();
  const overs = m.overs.split(' / ')[0] ?? m.overs;
  const primary = broadcastColour(m.team.colour);
  return (
    <MaterialCard style={style}>
      {flip ? (
        <View style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: flip.colour }} />
      ) : null}
      {flip ? (
        <FlipMotion style={{ flex: 1, justifyContent: 'center', paddingHorizontal: 16 }}>
          <Text style={{ color: readableOn(flip.colour), fontWeight: '900', fontStyle: 'italic', fontSize: big ? 38 : 31, letterSpacing: 1 }} numberOfLines={1}>
            {flip.label}
          </Text>
        </FlipMotion>
      ) : (
        <View style={{ paddingHorizontal: 16 }}>
          <Text style={{ color: '#5C6270', fontSize: 11.5, fontWeight: '700', letterSpacing: 1.6 }} numberOfLines={1}>
            {upper(m.team.name)}
          </Text>
          <View style={{ flexDirection: 'row', alignItems: 'baseline' }}>
            <Text style={{ color: primary, fontSize: big ? 46 : 39, fontWeight: '900', lineHeight: big ? 49 : 42, textShadowColor: 'rgba(0,0,0,0.18)', textShadowOffset: { width: 0, height: 2 }, textShadowRadius: 2, ...TABULAR }}>{slash(m.score)}</Text>
            <Text style={{ color: '#5C6270', fontSize: 14, fontWeight: '700', ...TABULAR }}> {overs} OV</Text>
          </View>
        </View>
      )}
    </MaterialCard>
  );
}

/** The Material fact card: the rotating fact BIG in dark ink with a
 * primary-colour label; in a chase it pins the equation. */
function MaterialFact({ m, style }: { m: ScoreModel; style?: StyleProp<ViewStyle> }) {
  const win1 = useFactWindow(m.facts, 1);
  const f = win1.items[0];
  const rrr = m.facts.find((x) => x.key === 'rrr');
  const stripText = m.strip[0]?.text;
  const primary = broadcastColour(m.team.colour);
  const big =
    m.target != null && m.banner
      ? { label: `TARGET ${String(m.target)}`, value: upper(m.banner ?? ''), sub: rrr ? `RRR ${rrr.value}` : null, cycle: `chase:${m.banner}` }
      : f
        ? { label: upper(f.label), value: upper(f.value), sub: null as string | null, cycle: win1.cycle }
        : stripText
          ? { label: 'LIVE', value: upper(stripText), sub: null as string | null, cycle: 'strip' }
          : { label: 'MATCH', value: `${upper(m.team.short)} v ${upper(m.opponent)}`, sub: null as string | null, cycle: 'fixture' };
  const len = big.value.length;
  const vsize = len <= 3 ? 38 : len <= 6 ? 33 : len <= 12 ? 27 : len <= 20 ? 22 : 18;
  return (
    <MaterialCard style={style}>
      <FactFade cycle={big.cycle} style={{ paddingHorizontal: 16 }}>
        <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 10 }}>
          <Text style={{ color: primary, fontSize: 11, fontWeight: '800', letterSpacing: 2 }} numberOfLines={1}>
            {big.label}
          </Text>
          {big.sub ? (
            <Text style={{ color: '#5C6270', fontSize: 11, fontWeight: '700', letterSpacing: 1 }} numberOfLines={1}>
              {big.sub}
            </Text>
          ) : null}
        </View>
        <Text style={{ color: '#17181C', fontSize: vsize, fontWeight: '900', lineHeight: Math.round(vsize * 1.12), textShadowColor: 'rgba(0,0,0,0.14)', textShadowOffset: { width: 0, height: 2 }, textShadowRadius: 2, ...TABULAR }} numberOfLines={1}>
          {big.value}
        </Text>
      </FactFade>
    </MaterialCard>
  );
}

/**
 * Material Design (30-design batch, 2026-12-09): Google Material — a
 * primary surface in the batting side's colour carrying elevated
 * white cards with clear hierarchy: the score huge in the primary
 * colour, tracked grey labels, the facts as their own card. Big
 * raised type throughout. The native painter and the web canvas
 * match.
 */
function Material({ m, narrow }: { m: ScoreModel; narrow: boolean }) {
  const p = m.palette;
  const surface = broadcastColour(m.team.colour);
  const oppState = m.opponentScore ? `${m.opponentScore} (${m.opponentOvers ?? ''})` : 'YET TO BAT';
  const batterRows = (
    <View style={{ gap: 5, paddingHorizontal: 15 }}>
      {m.batters.map((b) => (
        <View key={b.name} style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
          <Text style={{ color: '#17181C', fontSize: 16.5, fontWeight: b.onStrike ? '800' : '500', flexShrink: 1 }} numberOfLines={1}>
            {upper(b.name)}
            {b.onStrike ? <Text style={{ color: surface }}> *</Text> : null}
          </Text>
          <Text style={{ color: '#17181C', fontSize: 17.5, fontWeight: '800', marginLeft: 'auto', ...TABULAR }}>{b.runs}</Text>
          <Text style={{ color: p.muted, fontSize: 12.5, fontWeight: '500', ...TABULAR }}>({b.balls})</Text>
        </View>
      ))}
    </View>
  );
  const bowlerInner = (
    <View style={{ gap: 4, paddingHorizontal: 15 }}>
      <Text style={{ color: surface, fontSize: 9.5, fontWeight: '800', letterSpacing: 2 }}>BOWLING</Text>
      <BowlerAnim m={m} style={{ flexDirection: 'row', alignItems: 'baseline', gap: 9 }}>
        <Text style={{ color: '#17181C', fontSize: 16.5, fontWeight: '700', flexShrink: 1 }} numberOfLines={1}>
          {upper(m.bowler?.name ?? m.opponentName)}
        </Text>
        {m.bowler ? (
          <Text style={{ color: surface, fontSize: 15.5, fontWeight: '800', marginLeft: 'auto', ...TABULAR }}>{m.bowler.figures}</Text>
        ) : null}
      </BowlerAnim>
      <Chips chips={m.chips} size={19} />
    </View>
  );
  const badgeCard = (logo: string | null, colour: string, short: string, size: number) => (
    <MaterialCard style={{ width: size + 24, height: size + 24 }}>
      <View style={{ alignItems: 'center', justifyContent: 'center', flex: 1 }}>
        <TeamLogo logo={logo} colour={colour} short={short} size={size} />
      </View>
    </MaterialCard>
  );
  if (narrow) {
    return (
      <View style={{ paddingTop: 14, paddingHorizontal: 2 }}>
        <View style={{ backgroundColor: surface, borderRadius: 16, padding: 11, gap: 10, overflow: 'hidden', ...shadowDeep }}>
          <View style={{ flexDirection: 'row', gap: 10 }}>
            {badgeCard(m.team.logo, m.team.colour, m.team.short, 48)}
            <MaterialScore m={m} big={false} style={{ flex: 1, height: 72 }} />
          </View>
          <MaterialFact m={m} style={{ height: 62 }} />
          <MaterialCard>
            <View style={{ paddingVertical: 9 }}>{batterRows}</View>
          </MaterialCard>
          <MaterialCard>
            <View style={{ paddingVertical: 8 }}>{bowlerInner}</View>
          </MaterialCard>
        </View>
      </View>
    );
  }
  return (
    <View style={{ paddingTop: 14, paddingHorizontal: 2 }}>
      <View style={{ backgroundColor: surface, borderRadius: 16, padding: 12, overflow: 'hidden', ...shadowDeep }}>
        <View style={{ flexDirection: 'row', gap: 11 }}>
          {badgeCard(m.team.logo, m.team.colour, m.team.short, 62)}
          <MaterialScore m={m} style={{ flex: 1.05, height: 88 }} />
          <MaterialFact m={m} style={{ flex: 1, height: 88 }} />
          <MaterialCard style={{ width: 176 }}>
            <View style={{ paddingHorizontal: 14, gap: 2 }}>
              <Text style={{ color: '#17181C', fontSize: 15, fontWeight: '800', letterSpacing: 0.3 }} numberOfLines={1}>
                {upper(m.opponentName)}
              </Text>
              <Text style={{ color: p.muted, fontSize: 12, fontWeight: '600', ...TABULAR }}>{oppState}</Text>
            </View>
          </MaterialCard>
          {badgeCard(m.opponentLogo, m.opponentColour, m.opponent, 62)}
        </View>
        <View style={{ flexDirection: 'row', gap: 11, marginTop: 11 }}>
          <MaterialCard style={{ flex: 1.35 }}>
            <View style={{ paddingVertical: 9 }}>{batterRows}</View>
          </MaterialCard>
          <MaterialCard style={{ flex: 1 }}>
            <View style={{ paddingVertical: 8 }}>{bowlerInner}</View>
          </MaterialCard>
        </View>
      </View>
    </View>
  );
}

/** The deco sunburst fan: gold rays rising from a diamond. */
function DecoFan({ flip = false }: { flip?: boolean }) {
  return (
    <Svg width={54} height={17} viewBox="0 0 54 17" style={flip ? { transform: [{ scaleY: -1 }] } : undefined}>
      <Path d="M27 17 L6 5 M27 17 L15 2 M27 17 L27 0 M27 17 L39 2 M27 17 L48 5" stroke="#D4AF37" strokeWidth={1.6} fill="none" />
      <Path d="M27 11 L30.5 14.5 L27 17.5 L23.5 14.5 Z" fill="#D4AF37" />
    </Svg>
  );
}

/** A deco panel: dark green-black glass in a double gold frame. */
function DecoCell({ style, children }: { style?: StyleProp<ViewStyle>; children?: ReactNode }) {
  return (
    <View style={[{ backgroundColor: '#16211C', borderWidth: 1.5, borderColor: '#D4AF37', justifyContent: 'center', shadowColor: '#000', shadowOpacity: 0.5, shadowRadius: 7, shadowOffset: { width: 0, height: 4 }, elevation: 5 }, style]}>
      <View pointerEvents="none" style={{ position: 'absolute', top: 3, left: 3, right: 3, bottom: 3, borderWidth: 1, borderColor: 'rgba(212,175,55,0.42)' }} />
      <View style={{ overflow: 'hidden', flex: 1, justifyContent: 'center' }}>{children}</View>
    </View>
  );
}

/** The deco score panel: the score in champagne with a gold shadow,
 * a diamond rule under it. On a moment the panel fills with the
 * event colour. */
function DecoScore({ m, style, big = true }: { m: ScoreModel; style?: StyleProp<ViewStyle>; big?: boolean }) {
  const flip = useFlip();
  const overs = m.overs.split(' / ')[0] ?? m.overs;
  return (
    <DecoCell style={style}>
      {flip ? (
        <View style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: flip.colour }} />
      ) : null}
      {flip ? (
        <FlipMotion style={{ flex: 1, justifyContent: 'center', paddingHorizontal: 16 }}>
          <Text style={{ color: readableOn(flip.colour), fontWeight: '900', fontStyle: 'italic', fontSize: big ? 38 : 31, letterSpacing: 1, ...cond }} numberOfLines={1}>
            {flip.label}
          </Text>
        </FlipMotion>
      ) : (
        <View style={{ paddingHorizontal: 16 }}>
          <Text style={{ color: '#D4AF37', fontSize: 12, fontWeight: '900', letterSpacing: 3, ...cond }} numberOfLines={1}>
            {upper(m.team.name)}
          </Text>
          <View style={{ flexDirection: 'row', alignItems: 'baseline' }}>
            <Text style={{ color: '#F5E9C8', fontSize: big ? 45 : 38, fontWeight: '900', lineHeight: big ? 48 : 41, textShadowColor: 'rgba(212,175,55,0.5)', textShadowOffset: { width: 0, height: 2 }, textShadowRadius: 5, ...cond, ...TABULAR }}>{slash(m.score)}</Text>
            <Text style={{ color: '#B8A888', fontSize: 14, fontWeight: '800', ...cond, ...TABULAR }}> {overs} OV</Text>
          </View>
        </View>
      )}
    </DecoCell>
  );
}

/** The deco fact panel: the rotating fact BIG in champagne; in a
 * chase it pins the equation. Fallbacks keep it full. */
function DecoFact({ m, style }: { m: ScoreModel; style?: StyleProp<ViewStyle> }) {
  const win1 = useFactWindow(m.facts, 1);
  const f = win1.items[0];
  const rrr = m.facts.find((x) => x.key === 'rrr');
  const stripText = m.strip[0]?.text;
  const big =
    m.target != null && m.banner
      ? { label: `TARGET ${String(m.target)}`, value: upper(m.banner ?? ''), sub: rrr ? `RRR ${rrr.value}` : null, cycle: `chase:${m.banner}` }
      : f
        ? { label: upper(f.label), value: upper(f.value), sub: null as string | null, cycle: win1.cycle }
        : stripText
          ? { label: 'LIVE', value: upper(stripText), sub: null as string | null, cycle: 'strip' }
          : { label: 'MATCH', value: `${upper(m.team.short)} v ${upper(m.opponent)}`, sub: null as string | null, cycle: 'fixture' };
  const len = big.value.length;
  const vsize = len <= 3 ? 38 : len <= 6 ? 33 : len <= 12 ? 27 : len <= 20 ? 22 : 18;
  return (
    <DecoCell style={style}>
      <FactFade cycle={big.cycle} style={{ paddingHorizontal: 16 }}>
        <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 10 }}>
          <Text style={{ color: '#D4AF37', fontSize: 11, fontWeight: '900', letterSpacing: 2.6, ...cond }} numberOfLines={1}>
            {big.label}
          </Text>
          {big.sub ? (
            <Text style={{ color: '#F5E9C8', fontSize: 11, fontWeight: '800', letterSpacing: 1.2, ...cond }} numberOfLines={1}>
              {big.sub}
            </Text>
          ) : null}
        </View>
        <Text style={{ color: '#F5E9C8', fontSize: vsize, fontWeight: '900', lineHeight: Math.round(vsize * 1.1), textShadowColor: 'rgba(212,175,55,0.45)', textShadowOffset: { width: 0, height: 2 }, textShadowRadius: 5, ...cond, ...TABULAR }} numberOfLines={1}>
          {big.value}
        </Text>
      </FactFade>
    </DecoCell>
  );
}

/**
 * Art Deco (30-design batch, 2026-12-09): gold geometric framing on
 * near-black green — double gold rules above and below, sunburst
 * fans at the centre, double-framed symmetrical panels, champagne
 * type with wide tracking. Big raised type throughout. The native
 * painter and the web canvas match.
 */
function ArtDeco({ m, narrow }: { m: ScoreModel; narrow: boolean }) {
  const p = m.palette;
  const oppState = m.opponentScore ? `${m.opponentScore} (${m.opponentOvers ?? ''})` : 'YET TO BAT';
  const rules = (
    <>
      <View pointerEvents="none" style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 2, backgroundColor: '#D4AF37' }} />
      <View pointerEvents="none" style={{ position: 'absolute', top: 4, left: 0, right: 0, height: 1, backgroundColor: 'rgba(212,175,55,0.55)' }} />
      <View pointerEvents="none" style={{ position: 'absolute', bottom: 0, left: 0, right: 0, height: 2, backgroundColor: '#D4AF37' }} />
      <View pointerEvents="none" style={{ position: 'absolute', bottom: 4, left: 0, right: 0, height: 1, backgroundColor: 'rgba(212,175,55,0.55)' }} />
      <View pointerEvents="none" style={{ position: 'absolute', top: -13, left: '50%', marginLeft: -27 }}><DecoFan /></View>
      <View pointerEvents="none" style={{ position: 'absolute', bottom: -13, left: '50%', marginLeft: -27 }}><DecoFan flip /></View>
    </>
  );
  const batterRows = (
    <View style={{ gap: 5, paddingHorizontal: 15 }}>
      {m.batters.map((b) => (
        <View key={b.name} style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
          <Text style={{ color: '#F5E9C8', fontSize: 16.5, fontWeight: b.onStrike ? '900' : '600', flexShrink: 1, ...cond }} numberOfLines={1}>
            {upper(b.name)}
            {b.onStrike ? <Text style={{ color: '#D4AF37' }}> ◆</Text> : null}
          </Text>
          <Text style={{ color: '#F5E9C8', fontSize: 17.5, fontWeight: '900', marginLeft: 'auto', ...cond, ...TABULAR }}>{b.runs}</Text>
          <Text style={{ color: p.muted, fontSize: 12.5, fontWeight: '600', ...cond, ...TABULAR }}>({b.balls})</Text>
        </View>
      ))}
    </View>
  );
  const bowlerInner = (
    <View style={{ gap: 4, paddingHorizontal: 15 }}>
      <Text style={{ color: '#D4AF37', fontSize: 9, fontWeight: '900', letterSpacing: 2.6, ...cond }}>BOWLING</Text>
      <BowlerAnim m={m} style={{ flexDirection: 'row', alignItems: 'baseline', gap: 9 }}>
        <Text style={{ color: '#F5E9C8', fontSize: 16.5, fontWeight: '800', flexShrink: 1, ...cond }} numberOfLines={1}>
          {upper(m.bowler?.name ?? m.opponentName)}
        </Text>
        {m.bowler ? (
          <Text style={{ color: '#D4AF37', fontSize: 15.5, fontWeight: '900', marginLeft: 'auto', ...cond, ...TABULAR }}>{m.bowler.figures}</Text>
        ) : null}
      </BowlerAnim>
      <Chips chips={m.chips} size={19} />
    </View>
  );
  const badgeCell = (logo: string | null, colour: string, short: string, size: number) => (
    <DecoCell style={{ width: size + 24, height: size + 24 }}>
      <View style={{ alignItems: 'center', justifyContent: 'center', flex: 1 }}>
        <View style={{ borderRadius: 999, borderWidth: 2, borderColor: '#D4AF37', padding: 2 }}>
          <View style={{ borderRadius: 999, borderWidth: 1, borderColor: 'rgba(212,175,55,0.5)', padding: 1.5 }}>
            <TeamLogo logo={logo} colour={colour} short={short} size={size} />
          </View>
        </View>
      </View>
    </DecoCell>
  );
  if (narrow) {
    return (
      <View style={{ paddingTop: 20, paddingHorizontal: 2 }}>
        <LinearGradient colors={[p.panel, p.bg]} start={{ x: 0, y: 0 }} end={{ x: 0, y: 1 }} style={{ padding: 11, gap: 10, ...shadowDeep }}>
          {rules}
          <View style={{ flexDirection: 'row', gap: 10 }}>
            {badgeCell(m.team.logo, m.team.colour, m.team.short, 48)}
            <DecoScore m={m} big={false} style={{ flex: 1, height: 72 }} />
          </View>
          <DecoFact m={m} style={{ height: 62 }} />
          <DecoCell>
            <View style={{ paddingVertical: 9 }}>{batterRows}</View>
          </DecoCell>
          <DecoCell>
            <View style={{ paddingVertical: 8 }}>{bowlerInner}</View>
          </DecoCell>
        </LinearGradient>
      </View>
    );
  }
  return (
    <View style={{ paddingTop: 20, paddingHorizontal: 2 }}>
      <LinearGradient colors={[p.panel, p.bg]} start={{ x: 0, y: 0 }} end={{ x: 0, y: 1 }} style={{ padding: 12, ...shadowDeep }}>
        {rules}
        <View style={{ flexDirection: 'row', gap: 11 }}>
          {badgeCell(m.team.logo, m.team.colour, m.team.short, 62)}
          <DecoScore m={m} style={{ flex: 1.05, height: 88 }} />
          <DecoFact m={m} style={{ flex: 1, height: 88 }} />
          <DecoCell style={{ width: 176 }}>
            <View style={{ paddingHorizontal: 14, gap: 2 }}>
              <Text style={{ color: '#F5E9C8', fontSize: 15, fontWeight: '900', letterSpacing: 0.8, ...cond }} numberOfLines={1}>
                {upper(m.opponentName)}
              </Text>
              <Text style={{ color: p.muted, fontSize: 12, fontWeight: '700', ...cond, ...TABULAR }}>{oppState}</Text>
            </View>
          </DecoCell>
          {badgeCell(m.opponentLogo, m.opponentColour, m.opponent, 62)}
        </View>
        <View style={{ flexDirection: 'row', gap: 11, marginTop: 11 }}>
          <DecoCell style={{ flex: 1.35 }}>
            <View style={{ paddingVertical: 9 }}>{batterRows}</View>
          </DecoCell>
          <DecoCell style={{ flex: 1 }}>
            <View style={{ paddingVertical: 8 }}>{bowlerInner}</View>
          </DecoCell>
        </View>
      </LinearGradient>
    </View>
  );
}

/** A vaporwave panel: dusk glass framed in neon pink or cyan. */
function VaporCell({ edge, style, children }: { edge: string; style?: StyleProp<ViewStyle>; children?: ReactNode }) {
  return (
    <View style={[{ backgroundColor: 'rgba(43,16,85,0.88)', borderRadius: 12, borderWidth: 1.5, borderColor: edge, justifyContent: 'center', shadowColor: edge, shadowOpacity: 0.55, shadowRadius: 7, shadowOffset: { width: 0, height: 3 }, elevation: 5, overflow: 'hidden' }, style]}>
      {children}
    </View>
  );
}

/** The vaporwave score panel: chrome-white score with a cyan glow.
 * On a moment the panel fills with the event colour. */
function VaporScore({ m, style, big = true }: { m: ScoreModel; style?: StyleProp<ViewStyle>; big?: boolean }) {
  const flip = useFlip();
  const overs = m.overs.split(' / ')[0] ?? m.overs;
  return (
    <VaporCell edge="#FF71CE" style={style}>
      {flip ? (
        <View style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: flip.colour }} />
      ) : null}
      {flip ? (
        <FlipMotion style={{ flex: 1, justifyContent: 'center', paddingHorizontal: 16 }}>
          <Text style={{ color: readableOn(flip.colour), fontWeight: '900', fontStyle: 'italic', fontSize: big ? 38 : 31, letterSpacing: 1, ...cond }} numberOfLines={1}>
            {flip.label}
          </Text>
        </FlipMotion>
      ) : (
        <View style={{ paddingHorizontal: 16 }}>
          <Text style={{ color: '#FF71CE', fontSize: 12, fontWeight: '900', letterSpacing: 2.4, ...cond }} numberOfLines={1}>
            {upper(m.team.name)}
          </Text>
          <View style={{ flexDirection: 'row', alignItems: 'baseline' }}>
            <Text style={{ color: '#FFFFFF', fontSize: big ? 45 : 38, fontWeight: '900', lineHeight: big ? 48 : 41, textShadowColor: 'rgba(1,205,254,0.75)', textShadowOffset: { width: 0, height: 2 }, textShadowRadius: 7, ...cond, ...TABULAR }}>{slash(m.score)}</Text>
            <Text style={{ color: '#C4B5FD', fontSize: 14, fontWeight: '800', ...cond, ...TABULAR }}> {overs} OV</Text>
          </View>
        </View>
      )}
    </VaporCell>
  );
}

/** The vaporwave fact panel: the rotating fact BIG in chrome white;
 * in a chase it pins the equation. Fallbacks keep it full. */
function VaporFact({ m, style }: { m: ScoreModel; style?: StyleProp<ViewStyle> }) {
  const win1 = useFactWindow(m.facts, 1);
  const f = win1.items[0];
  const rrr = m.facts.find((x) => x.key === 'rrr');
  const stripText = m.strip[0]?.text;
  const big =
    m.target != null && m.banner
      ? { label: `TARGET ${String(m.target)}`, value: upper(m.banner ?? ''), sub: rrr ? `RRR ${rrr.value}` : null, cycle: `chase:${m.banner}` }
      : f
        ? { label: upper(f.label), value: upper(f.value), sub: null as string | null, cycle: win1.cycle }
        : stripText
          ? { label: 'LIVE', value: upper(stripText), sub: null as string | null, cycle: 'strip' }
          : { label: 'MATCH', value: `${upper(m.team.short)} v ${upper(m.opponent)}`, sub: null as string | null, cycle: 'fixture' };
  const len = big.value.length;
  const vsize = len <= 3 ? 38 : len <= 6 ? 33 : len <= 12 ? 27 : len <= 20 ? 22 : 18;
  return (
    <VaporCell edge="#01CDFE" style={style}>
      <FactFade cycle={big.cycle} style={{ paddingHorizontal: 16 }}>
        <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 10 }}>
          <Text style={{ color: '#01CDFE', fontSize: 11, fontWeight: '900', letterSpacing: 2.2, ...cond }} numberOfLines={1}>
            {big.label}
          </Text>
          {big.sub ? (
            <Text style={{ color: '#FFB86B', fontSize: 11, fontWeight: '800', letterSpacing: 1, ...cond }} numberOfLines={1}>
              {big.sub}
            </Text>
          ) : null}
        </View>
        <Text style={{ color: '#FFFFFF', fontSize: vsize, fontWeight: '900', lineHeight: Math.round(vsize * 1.1), textShadowColor: 'rgba(255,113,206,0.6)', textShadowOffset: { width: 0, height: 2 }, textShadowRadius: 6, ...cond, ...TABULAR }} numberOfLines={1}>
          {big.value}
        </Text>
      </FactFade>
    </VaporCell>
  );
}

/**
 * Vaporwave (30-design batch, 2026-12-09): a dusk-indigo body under
 * a sunset strip (pink, amber, cyan), panels framed in neon pink and
 * cyan, chrome-white type with a cyan glow. Big raised type
 * throughout. The native painter and the web canvas match.
 */
function Vaporwave({ m, narrow }: { m: ScoreModel; narrow: boolean }) {
  const p = m.palette;
  const oppState = m.opponentScore ? `${m.opponentScore} (${m.opponentOvers ?? ''})` : 'YET TO BAT';
  const sunset = (
    <LinearGradient pointerEvents="none" colors={['#FF71CE', '#FFB86B', '#01CDFE']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 4 }} />
  );
  const batterRows = (
    <View style={{ gap: 5, paddingHorizontal: 15 }}>
      {m.batters.map((b) => (
        <View key={b.name} style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
          <Text style={{ color: '#FFFFFF', fontSize: 16.5, fontWeight: b.onStrike ? '900' : '600', flexShrink: 1, ...cond }} numberOfLines={1}>
            {upper(b.name)}
            {b.onStrike ? <Text style={{ color: '#FF71CE' }}> *</Text> : null}
          </Text>
          <Text style={{ color: '#FFFFFF', fontSize: 17.5, fontWeight: '900', marginLeft: 'auto', ...cond, ...TABULAR }}>{b.runs}</Text>
          <Text style={{ color: p.muted, fontSize: 12.5, fontWeight: '600', ...cond, ...TABULAR }}>({b.balls})</Text>
        </View>
      ))}
    </View>
  );
  const bowlerInner = (
    <View style={{ gap: 4, paddingHorizontal: 15 }}>
      <Text style={{ color: '#01CDFE', fontSize: 9, fontWeight: '900', letterSpacing: 2.4, ...cond }}>BOWLING</Text>
      <BowlerAnim m={m} style={{ flexDirection: 'row', alignItems: 'baseline', gap: 9 }}>
        <Text style={{ color: '#FFFFFF', fontSize: 16.5, fontWeight: '800', flexShrink: 1, ...cond }} numberOfLines={1}>
          {upper(m.bowler?.name ?? m.opponentName)}
        </Text>
        {m.bowler ? (
          <Text style={{ color: '#FF71CE', fontSize: 15.5, fontWeight: '900', marginLeft: 'auto', ...cond, ...TABULAR }}>{m.bowler.figures}</Text>
        ) : null}
      </BowlerAnim>
      <Chips chips={m.chips} size={19} />
    </View>
  );
  const badgeCell = (logo: string | null, colour: string, short: string, size: number, edge: string) => (
    <VaporCell edge={edge} style={{ width: size + 24, height: size + 24 }}>
      <View style={{ alignItems: 'center', justifyContent: 'center', flex: 1 }}>
        <TeamLogo logo={logo} colour={colour} short={short} size={size} />
      </View>
    </VaporCell>
  );
  if (narrow) {
    return (
      <View style={{ paddingTop: 14, paddingHorizontal: 2 }}>
        <LinearGradient colors={[p.panel, p.bg]} start={{ x: 0, y: 0 }} end={{ x: 0, y: 1 }} style={{ borderRadius: 14, padding: 11, gap: 10, overflow: 'hidden', ...shadowDeep }}>
          {sunset}
          <View style={{ flexDirection: 'row', gap: 10 }}>
            {badgeCell(m.team.logo, m.team.colour, m.team.short, 48, '#FF71CE')}
            <VaporScore m={m} big={false} style={{ flex: 1, height: 72 }} />
          </View>
          <VaporFact m={m} style={{ height: 62 }} />
          <VaporCell edge="#FF71CE">
            <View style={{ paddingVertical: 9 }}>{batterRows}</View>
          </VaporCell>
          <VaporCell edge="#01CDFE">
            <View style={{ paddingVertical: 8 }}>{bowlerInner}</View>
          </VaporCell>
        </LinearGradient>
      </View>
    );
  }
  return (
    <View style={{ paddingTop: 14, paddingHorizontal: 2 }}>
      <LinearGradient colors={[p.panel, p.bg]} start={{ x: 0, y: 0 }} end={{ x: 0, y: 1 }} style={{ borderRadius: 14, padding: 12, overflow: 'hidden', ...shadowDeep }}>
        {sunset}
        <View style={{ flexDirection: 'row', gap: 11 }}>
          {badgeCell(m.team.logo, m.team.colour, m.team.short, 62, '#FF71CE')}
          <VaporScore m={m} style={{ flex: 1.05, height: 88 }} />
          <VaporFact m={m} style={{ flex: 1, height: 88 }} />
          <VaporCell edge="#FF71CE" style={{ width: 176 }}>
            <View style={{ paddingHorizontal: 14, gap: 2 }}>
              <Text style={{ color: '#FFFFFF', fontSize: 15, fontWeight: '900', letterSpacing: 0.5, ...cond }} numberOfLines={1}>
                {upper(m.opponentName)}
              </Text>
              <Text style={{ color: p.muted, fontSize: 12, fontWeight: '700', ...cond, ...TABULAR }}>{oppState}</Text>
            </View>
          </VaporCell>
          {badgeCell(m.opponentLogo, m.opponentColour, m.opponent, 62, '#01CDFE')}
        </View>
        <View style={{ flexDirection: 'row', gap: 11, marginTop: 11 }}>
          <VaporCell edge="#FF71CE" style={{ flex: 1.35 }}>
            <View style={{ paddingVertical: 9 }}>{batterRows}</View>
          </VaporCell>
          <VaporCell edge="#01CDFE" style={{ flex: 1 }}>
            <View style={{ paddingVertical: 8 }}>{bowlerInner}</View>
          </VaporCell>
        </View>
      </LinearGradient>
    </View>
  );
}

/** A synthwave panel: deep violet glass with a magenta neon edge. */
function SynthCell({ style, children }: { style?: StyleProp<ViewStyle>; children?: ReactNode }) {
  return (
    <View style={[{ backgroundColor: 'rgba(27,11,56,0.92)', borderRadius: 10, borderWidth: 1, borderColor: 'rgba(255,41,117,0.55)', justifyContent: 'center', shadowColor: '#000', shadowOpacity: 0.55, shadowRadius: 7, shadowOffset: { width: 0, height: 4 }, elevation: 5, overflow: 'hidden' }, style]}>
      {children}
    </View>
  );
}

/** The slatted outrun sun: a gradient disc cut by dark slats. */
function SynthSun({ size = 56 }: { size?: number }) {
  return (
    <View pointerEvents="none" style={{ position: 'absolute', right: 16, top: '50%', marginTop: -size / 2, width: size, height: size, borderRadius: size / 2, overflow: 'hidden', opacity: 0.92 }}>
      <LinearGradient colors={['#FFD319', '#FF2975']} start={{ x: 0, y: 0 }} end={{ x: 0, y: 1 }} style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }} />
      {[0.52, 0.66, 0.82].map((f, i) => (
        <View key={i} style={{ position: 'absolute', left: 0, right: 0, top: size * f, height: 2.5 + i, backgroundColor: '#1B0B38' }} />
      ))}
    </View>
  );
}

/** The perspective grid floor along the body's bottom edge. */
function SynthGrid() {
  return (
    <Svg pointerEvents="none" width="100%" height={13} viewBox="0 0 300 13" preserveAspectRatio="none" style={{ marginTop: 9 }}>
      <Path d="M0 12.4 L300 12.4 M0 8 L300 8 M0 4.4 L300 4.4 M0 1.6 L300 1.6" stroke="rgba(255,41,117,0.4)" strokeWidth={0.7} fill="none" />
      <Path d="M20 13 L110 0 M70 13 L135 0 M120 13 L152 0 M170 13 L168 0 M220 13 L190 0 M270 13 L215 0" stroke="rgba(255,41,117,0.4)" strokeWidth={0.7} fill="none" />
    </Svg>
  );
}

/** The synthwave score panel: italic chrome score with a magenta
 * misregistration shadow and the slatted sun glowing at its right.
 * On a moment the panel fills with the event colour. */
function SynthScore({ m, style, big = true }: { m: ScoreModel; style?: StyleProp<ViewStyle>; big?: boolean }) {
  const flip = useFlip();
  const overs = m.overs.split(' / ')[0] ?? m.overs;
  return (
    <SynthCell style={style}>
      {flip ? (
        <View style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: flip.colour }} />
      ) : (
        <SynthSun size={big ? 56 : 46} />
      )}
      {flip ? (
        <FlipMotion style={{ flex: 1, justifyContent: 'center', paddingHorizontal: 16 }}>
          <Text style={{ color: readableOn(flip.colour), fontWeight: '900', fontStyle: 'italic', fontSize: big ? 38 : 31, letterSpacing: 1, ...cond }} numberOfLines={1}>
            {flip.label}
          </Text>
        </FlipMotion>
      ) : (
        <View style={{ paddingHorizontal: 16 }}>
          <Text style={{ color: '#FF2975', fontSize: 12, fontWeight: '900', fontStyle: 'italic', letterSpacing: 2.2, ...cond }} numberOfLines={1}>
            {upper(m.team.name)}
          </Text>
          <View style={{ flexDirection: 'row', alignItems: 'baseline' }}>
            <Text style={{ color: '#FFFFFF', fontSize: big ? 45 : 38, fontWeight: '900', fontStyle: 'italic', lineHeight: big ? 48 : 41, textShadowColor: '#FF2975', textShadowOffset: { width: 2.5, height: 2.5 }, textShadowRadius: 0, ...cond, ...TABULAR }}>{slash(m.score)}</Text>
            <Text style={{ color: '#B8A9E8', fontSize: 14, fontWeight: '800', fontStyle: 'italic', ...cond, ...TABULAR }}> {overs} OV</Text>
          </View>
        </View>
      )}
    </SynthCell>
  );
}

/** The synthwave fact panel: the rotating fact BIG in italic chrome;
 * in a chase it pins the equation. Fallbacks keep it full. */
function SynthFact({ m, style }: { m: ScoreModel; style?: StyleProp<ViewStyle> }) {
  const win1 = useFactWindow(m.facts, 1);
  const f = win1.items[0];
  const rrr = m.facts.find((x) => x.key === 'rrr');
  const stripText = m.strip[0]?.text;
  const big =
    m.target != null && m.banner
      ? { label: `TARGET ${String(m.target)}`, value: upper(m.banner ?? ''), sub: rrr ? `RRR ${rrr.value}` : null, cycle: `chase:${m.banner}` }
      : f
        ? { label: upper(f.label), value: upper(f.value), sub: null as string | null, cycle: win1.cycle }
        : stripText
          ? { label: 'LIVE', value: upper(stripText), sub: null as string | null, cycle: 'strip' }
          : { label: 'MATCH', value: `${upper(m.team.short)} v ${upper(m.opponent)}`, sub: null as string | null, cycle: 'fixture' };
  const len = big.value.length;
  const vsize = len <= 3 ? 38 : len <= 6 ? 33 : len <= 12 ? 27 : len <= 20 ? 22 : 18;
  return (
    <SynthCell style={style}>
      <FactFade cycle={big.cycle} style={{ paddingHorizontal: 16 }}>
        <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 10 }}>
          <Text style={{ color: '#FFD319', fontSize: 11, fontWeight: '900', fontStyle: 'italic', letterSpacing: 2, ...cond }} numberOfLines={1}>
            {big.label}
          </Text>
          {big.sub ? (
            <Text style={{ color: '#FF2975', fontSize: 11, fontWeight: '800', fontStyle: 'italic', letterSpacing: 1, ...cond }} numberOfLines={1}>
              {big.sub}
            </Text>
          ) : null}
        </View>
        <Text style={{ color: '#FFFFFF', fontSize: vsize, fontWeight: '900', fontStyle: 'italic', lineHeight: Math.round(vsize * 1.1), textShadowColor: '#FF2975', textShadowOffset: { width: 2, height: 2 }, textShadowRadius: 0, ...cond, ...TABULAR }} numberOfLines={1}>
          {big.value}
        </Text>
      </FactFade>
    </SynthCell>
  );
}

/**
 * Synthwave (30-design batch, 2026-12-09): outrun chrome — a
 * near-black violet body with a perspective grid floor, italic
 * chrome type with a magenta misregistration shadow, and a slatted
 * sun disc glowing in the score panel. Big raised type throughout.
 * The native painter and the web canvas match.
 */
function Synthwave({ m, narrow }: { m: ScoreModel; narrow: boolean }) {
  const p = m.palette;
  const oppState = m.opponentScore ? `${m.opponentScore} (${m.opponentOvers ?? ''})` : 'YET TO BAT';
  const batterRows = (
    <View style={{ gap: 5, paddingHorizontal: 15 }}>
      {m.batters.map((b) => (
        <View key={b.name} style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
          <Text style={{ color: '#FFFFFF', fontSize: 16.5, fontWeight: b.onStrike ? '900' : '600', fontStyle: 'italic', flexShrink: 1, ...cond }} numberOfLines={1}>
            {upper(b.name)}
            {b.onStrike ? <Text style={{ color: '#FF2975' }}> *</Text> : null}
          </Text>
          <Text style={{ color: '#FFFFFF', fontSize: 17.5, fontWeight: '900', fontStyle: 'italic', marginLeft: 'auto', ...cond, ...TABULAR }}>{b.runs}</Text>
          <Text style={{ color: p.muted, fontSize: 12.5, fontWeight: '600', fontStyle: 'italic', ...cond, ...TABULAR }}>({b.balls})</Text>
        </View>
      ))}
    </View>
  );
  const bowlerInner = (
    <View style={{ gap: 4, paddingHorizontal: 15 }}>
      <Text style={{ color: '#FFD319', fontSize: 9, fontWeight: '900', fontStyle: 'italic', letterSpacing: 2.4, ...cond }}>BOWLING</Text>
      <BowlerAnim m={m} style={{ flexDirection: 'row', alignItems: 'baseline', gap: 9 }}>
        <Text style={{ color: '#FFFFFF', fontSize: 16.5, fontWeight: '800', fontStyle: 'italic', flexShrink: 1, ...cond }} numberOfLines={1}>
          {upper(m.bowler?.name ?? m.opponentName)}
        </Text>
        {m.bowler ? (
          <Text style={{ color: '#FF2975', fontSize: 15.5, fontWeight: '900', fontStyle: 'italic', marginLeft: 'auto', ...cond, ...TABULAR }}>{m.bowler.figures}</Text>
        ) : null}
      </BowlerAnim>
      <Chips chips={m.chips} size={19} />
    </View>
  );
  const badgeCell = (logo: string | null, colour: string, short: string, size: number) => (
    <SynthCell style={{ width: size + 24, height: size + 24 }}>
      <View style={{ alignItems: 'center', justifyContent: 'center', flex: 1 }}>
        <TeamLogo logo={logo} colour={colour} short={short} size={size} />
      </View>
    </SynthCell>
  );
  if (narrow) {
    return (
      <View style={{ paddingTop: 14, paddingHorizontal: 2 }}>
        <LinearGradient colors={[p.panel, p.bg]} start={{ x: 0, y: 0 }} end={{ x: 0, y: 1 }} style={{ borderRadius: 12, padding: 11, gap: 10, overflow: 'hidden', ...shadowDeep }}>
          <View style={{ flexDirection: 'row', gap: 10 }}>
            {badgeCell(m.team.logo, m.team.colour, m.team.short, 48)}
            <SynthScore m={m} big={false} style={{ flex: 1, height: 72 }} />
          </View>
          <SynthFact m={m} style={{ height: 62 }} />
          <SynthCell>
            <View style={{ paddingVertical: 9 }}>{batterRows}</View>
          </SynthCell>
          <SynthCell>
            <View style={{ paddingVertical: 8 }}>{bowlerInner}</View>
          </SynthCell>
          <SynthGrid />
        </LinearGradient>
      </View>
    );
  }
  return (
    <View style={{ paddingTop: 14, paddingHorizontal: 2 }}>
      <LinearGradient colors={[p.panel, p.bg]} start={{ x: 0, y: 0 }} end={{ x: 0, y: 1 }} style={{ borderRadius: 12, padding: 12, overflow: 'hidden', ...shadowDeep }}>
        <View style={{ flexDirection: 'row', gap: 11 }}>
          {badgeCell(m.team.logo, m.team.colour, m.team.short, 62)}
          <SynthScore m={m} style={{ flex: 1.05, height: 88 }} />
          <SynthFact m={m} style={{ flex: 1, height: 88 }} />
          <SynthCell style={{ width: 176 }}>
            <View style={{ paddingHorizontal: 14, gap: 2 }}>
              <Text style={{ color: '#FFFFFF', fontSize: 15, fontWeight: '900', fontStyle: 'italic', letterSpacing: 0.5, ...cond }} numberOfLines={1}>
                {upper(m.opponentName)}
              </Text>
              <Text style={{ color: p.muted, fontSize: 12, fontWeight: '700', fontStyle: 'italic', ...cond, ...TABULAR }}>{oppState}</Text>
            </View>
          </SynthCell>
          {badgeCell(m.opponentLogo, m.opponentColour, m.opponent, 62)}
        </View>
        <View style={{ flexDirection: 'row', gap: 11, marginTop: 11 }}>
          <SynthCell style={{ flex: 1.35 }}>
            <View style={{ paddingVertical: 9 }}>{batterRows}</View>
          </SynthCell>
          <SynthCell style={{ flex: 1 }}>
            <View style={{ paddingVertical: 8 }}>{bowlerInner}</View>
          </SynthCell>
        </View>
        <SynthGrid />
      </LinearGradient>
    </View>
  );
}

/** A neobrutalist block: a candy fill in a thick black border with a
 * hard offset shadow (no blur). */
function NeoBlock({ fill, style, children }: { fill: string; style?: StyleProp<ViewStyle>; children?: ReactNode }) {
  return (
    <View style={[{ backgroundColor: fill, borderWidth: 2.5, borderColor: '#111111', justifyContent: 'center', shadowColor: '#111111', shadowOpacity: 1, shadowRadius: 0, shadowOffset: { width: 4, height: 4 }, elevation: 0, overflow: 'hidden' }, style]}>
      {children}
    </View>
  );
}

/** The neobrutalist score block: the score huge in black on yellow.
 * On a moment the block fills with the event colour. */
function NeoScore({ m, style, big = true }: { m: ScoreModel; style?: StyleProp<ViewStyle>; big?: boolean }) {
  const flip = useFlip();
  const overs = m.overs.split(' / ')[0] ?? m.overs;
  return (
    <NeoBlock fill="#FFDC58" style={style}>
      {flip ? (
        <View style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: flip.colour }} />
      ) : null}
      {flip ? (
        <FlipMotion style={{ flex: 1, justifyContent: 'center', paddingHorizontal: 15 }}>
          <Text style={{ color: readableOn(flip.colour), fontWeight: '900', fontStyle: 'italic', fontSize: big ? 38 : 31, letterSpacing: 0.5, ...cond }} numberOfLines={1}>
            {flip.label}
          </Text>
        </FlipMotion>
      ) : (
        <View style={{ paddingHorizontal: 15 }}>
          <Text style={{ color: '#111111', fontSize: 12, fontWeight: '900', letterSpacing: 1.6, ...cond }} numberOfLines={1}>
            {upper(m.team.name)}
          </Text>
          <View style={{ flexDirection: 'row', alignItems: 'baseline' }}>
            <Text style={{ color: '#111111', fontSize: big ? 47 : 40, fontWeight: '900', lineHeight: big ? 50 : 43, ...cond, ...TABULAR }}>{slash(m.score)}</Text>
            <Text style={{ color: '#4A4A44', fontSize: 14, fontWeight: '800', ...cond, ...TABULAR }}> {overs} OV</Text>
          </View>
        </View>
      )}
    </NeoBlock>
  );
}

/** The neobrutalist fact block: the rotating fact BIG in black on
 * cyan; in a chase it pins the equation. Fallbacks keep it full. */
function NeoFact({ m, style }: { m: ScoreModel; style?: StyleProp<ViewStyle> }) {
  const win1 = useFactWindow(m.facts, 1);
  const f = win1.items[0];
  const rrr = m.facts.find((x) => x.key === 'rrr');
  const stripText = m.strip[0]?.text;
  const big =
    m.target != null && m.banner
      ? { label: `TARGET ${String(m.target)}`, value: upper(m.banner ?? ''), sub: rrr ? `RRR ${rrr.value}` : null, cycle: `chase:${m.banner}` }
      : f
        ? { label: upper(f.label), value: upper(f.value), sub: null as string | null, cycle: win1.cycle }
        : stripText
          ? { label: 'LIVE', value: upper(stripText), sub: null as string | null, cycle: 'strip' }
          : { label: 'MATCH', value: `${upper(m.team.short)} v ${upper(m.opponent)}`, sub: null as string | null, cycle: 'fixture' };
  const len = big.value.length;
  const vsize = len <= 3 ? 38 : len <= 6 ? 33 : len <= 12 ? 27 : len <= 20 ? 22 : 18;
  return (
    <NeoBlock fill="#7FDBFF" style={style}>
      <FactFade cycle={big.cycle} style={{ paddingHorizontal: 15 }}>
        <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 10 }}>
          <Text style={{ color: '#111111', fontSize: 11, fontWeight: '900', letterSpacing: 1.8, ...cond }} numberOfLines={1}>
            {big.label}
          </Text>
          {big.sub ? (
            <Text style={{ color: '#4A4A44', fontSize: 11, fontWeight: '800', letterSpacing: 0.8, ...cond }} numberOfLines={1}>
              {big.sub}
            </Text>
          ) : null}
        </View>
        <Text style={{ color: '#111111', fontSize: vsize, fontWeight: '900', lineHeight: Math.round(vsize * 1.1), ...cond, ...TABULAR }} numberOfLines={1}>
          {big.value}
        </Text>
      </FactFade>
    </NeoBlock>
  );
}

/**
 * Neobrutalism (30-design batch, 2026-12-09): cream paper, thick
 * black borders, hard offset shadows with no blur, and clashing
 * candy blocks — yellow score, cyan fact, pink bowler — with chunky
 * black type. Big raised type throughout. The native painter and
 * the web canvas match.
 */
function Neobrutal({ m, narrow }: { m: ScoreModel; narrow: boolean }) {
  const p = m.palette;
  const oppState = m.opponentScore ? `${m.opponentScore} (${m.opponentOvers ?? ''})` : 'YET TO BAT';
  const batterRows = (
    <View style={{ gap: 5, paddingHorizontal: 14 }}>
      {m.batters.map((b) => (
        <View key={b.name} style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
          <Text style={{ color: '#111111', fontSize: 16.5, fontWeight: b.onStrike ? '900' : '600', flexShrink: 1, ...cond }} numberOfLines={1}>
            {upper(b.name)}
            {b.onStrike ? <Text style={{ color: '#D7263D' }}> *</Text> : null}
          </Text>
          <Text style={{ color: '#111111', fontSize: 17.5, fontWeight: '900', marginLeft: 'auto', ...cond, ...TABULAR }}>{b.runs}</Text>
          <Text style={{ color: p.muted, fontSize: 12.5, fontWeight: '700', ...cond, ...TABULAR }}>({b.balls})</Text>
        </View>
      ))}
    </View>
  );
  const bowlerInner = (
    <View style={{ gap: 4, paddingHorizontal: 14 }}>
      <Text style={{ color: '#111111', fontSize: 9, fontWeight: '900', letterSpacing: 2, ...cond }}>BOWLING</Text>
      <BowlerAnim m={m} style={{ flexDirection: 'row', alignItems: 'baseline', gap: 9 }}>
        <Text style={{ color: '#111111', fontSize: 16.5, fontWeight: '800', flexShrink: 1, ...cond }} numberOfLines={1}>
          {upper(m.bowler?.name ?? m.opponentName)}
        </Text>
        {m.bowler ? (
          <Text style={{ color: '#111111', fontSize: 15.5, fontWeight: '900', marginLeft: 'auto', ...cond, ...TABULAR }}>{m.bowler.figures}</Text>
        ) : null}
      </BowlerAnim>
      <Chips chips={m.chips} size={19} />
    </View>
  );
  const badgeBlock = (logo: string | null, colour: string, short: string, size: number) => (
    <NeoBlock fill={broadcastColour(colour)} style={{ width: size + 24, height: size + 24 }}>
      <View style={{ alignItems: 'center', justifyContent: 'center', flex: 1 }}>
        <TeamLogo logo={logo} colour={colour} short={short} size={size} />
      </View>
    </NeoBlock>
  );
  if (narrow) {
    return (
      <View style={{ paddingTop: 14, paddingHorizontal: 6 }}>
        <View style={{ backgroundColor: p.bg, borderWidth: 3, borderColor: '#111111', padding: 12, gap: 12, ...shadowDeep }}>
          <View style={{ flexDirection: 'row', gap: 12 }}>
            {badgeBlock(m.team.logo, m.team.colour, m.team.short, 48)}
            <NeoScore m={m} big={false} style={{ flex: 1, height: 72 }} />
          </View>
          <NeoFact m={m} style={{ height: 62 }} />
          <NeoBlock fill="#FFFFFF">
            <View style={{ paddingVertical: 9 }}>{batterRows}</View>
          </NeoBlock>
          <NeoBlock fill="#FF90E8">
            <View style={{ paddingVertical: 8 }}>{bowlerInner}</View>
          </NeoBlock>
        </View>
      </View>
    );
  }
  return (
    <View style={{ paddingTop: 14, paddingHorizontal: 6 }}>
      <View style={{ backgroundColor: p.bg, borderWidth: 3, borderColor: '#111111', padding: 13, ...shadowDeep }}>
        <View style={{ flexDirection: 'row', gap: 13 }}>
          {badgeBlock(m.team.logo, m.team.colour, m.team.short, 62)}
          <NeoScore m={m} style={{ flex: 1.05, height: 88 }} />
          <NeoFact m={m} style={{ flex: 1, height: 88 }} />
          <NeoBlock fill="#B1F1CC" style={{ width: 176 }}>
            <View style={{ paddingHorizontal: 13, gap: 2 }}>
              <Text style={{ color: '#111111', fontSize: 15, fontWeight: '900', letterSpacing: 0.4, ...cond }} numberOfLines={1}>
                {upper(m.opponentName)}
              </Text>
              <Text style={{ color: p.muted, fontSize: 12, fontWeight: '700', ...cond, ...TABULAR }}>{oppState}</Text>
            </View>
          </NeoBlock>
          {badgeBlock(m.opponentLogo, m.opponentColour, m.opponent, 62)}
        </View>
        <View style={{ flexDirection: 'row', gap: 13, marginTop: 13 }}>
          <NeoBlock fill="#FFFFFF" style={{ flex: 1.35 }}>
            <View style={{ paddingVertical: 9 }}>{batterRows}</View>
          </NeoBlock>
          <NeoBlock fill="#FF90E8" style={{ flex: 1 }}>
            <View style={{ paddingVertical: 8 }}>{bowlerInner}</View>
          </NeoBlock>
        </View>
      </View>
    </View>
  );
}

/** A glass-neon panel: barely-there glass outlined in neon, with a
 * neon glow spilling from its edge. */
function GlassNeonCell({ edge, style, children }: { edge: string; style?: StyleProp<ViewStyle>; children?: ReactNode }) {
  return (
    <View style={[{ backgroundColor: 'rgba(255,255,255,0.07)', borderRadius: 14, borderWidth: 1.5, borderColor: edge, justifyContent: 'center', shadowColor: edge, shadowOpacity: 0.65, shadowRadius: 8, shadowOffset: { width: 0, height: 0 }, elevation: 6, overflow: 'hidden' }, style]}>
      {children}
    </View>
  );
}

/** The glass-neon score panel: glowing white score. On a moment the
 * panel fills with the event colour. */
function GlassNeonScore({ m, style, big = true }: { m: ScoreModel; style?: StyleProp<ViewStyle>; big?: boolean }) {
  const flip = useFlip();
  const overs = m.overs.split(' / ')[0] ?? m.overs;
  return (
    <GlassNeonCell edge="#00F5FF" style={style}>
      {flip ? (
        <View style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: flip.colour }} />
      ) : null}
      {flip ? (
        <FlipMotion style={{ flex: 1, justifyContent: 'center', paddingHorizontal: 16 }}>
          <Text style={{ color: readableOn(flip.colour), fontWeight: '900', fontStyle: 'italic', fontSize: big ? 38 : 31, letterSpacing: 1, ...cond }} numberOfLines={1}>
            {flip.label}
          </Text>
        </FlipMotion>
      ) : (
        <View style={{ paddingHorizontal: 16 }}>
          <Text style={{ color: '#00F5FF', fontSize: 12, fontWeight: '900', letterSpacing: 2.4, textShadowColor: 'rgba(0,245,255,0.8)', textShadowOffset: { width: 0, height: 0 }, textShadowRadius: 7, ...cond }} numberOfLines={1}>
            {upper(m.team.name)}
          </Text>
          <View style={{ flexDirection: 'row', alignItems: 'baseline' }}>
            <Text style={{ color: '#FFFFFF', fontSize: big ? 45 : 38, fontWeight: '900', lineHeight: big ? 48 : 41, textShadowColor: 'rgba(0,245,255,0.85)', textShadowOffset: { width: 0, height: 0 }, textShadowRadius: 9, ...cond, ...TABULAR }}>{slash(m.score)}</Text>
            <Text style={{ color: '#C9C9E8', fontSize: 14, fontWeight: '800', ...cond, ...TABULAR }}> {overs} OV</Text>
          </View>
        </View>
      )}
    </GlassNeonCell>
  );
}

/** The glass-neon fact panel: the rotating fact BIG and glowing; in
 * a chase it pins the equation. Fallbacks keep it full. */
function GlassNeonFact({ m, style }: { m: ScoreModel; style?: StyleProp<ViewStyle> }) {
  const win1 = useFactWindow(m.facts, 1);
  const f = win1.items[0];
  const rrr = m.facts.find((x) => x.key === 'rrr');
  const stripText = m.strip[0]?.text;
  const big =
    m.target != null && m.banner
      ? { label: `TARGET ${String(m.target)}`, value: upper(m.banner ?? ''), sub: rrr ? `RRR ${rrr.value}` : null, cycle: `chase:${m.banner}` }
      : f
        ? { label: upper(f.label), value: upper(f.value), sub: null as string | null, cycle: win1.cycle }
        : stripText
          ? { label: 'LIVE', value: upper(stripText), sub: null as string | null, cycle: 'strip' }
          : { label: 'MATCH', value: `${upper(m.team.short)} v ${upper(m.opponent)}`, sub: null as string | null, cycle: 'fixture' };
  const len = big.value.length;
  const vsize = len <= 3 ? 38 : len <= 6 ? 33 : len <= 12 ? 27 : len <= 20 ? 22 : 18;
  return (
    <GlassNeonCell edge="#FF00E5" style={style}>
      <FactFade cycle={big.cycle} style={{ paddingHorizontal: 16 }}>
        <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 10 }}>
          <Text style={{ color: '#FF00E5', fontSize: 11, fontWeight: '900', letterSpacing: 2.2, textShadowColor: 'rgba(255,0,229,0.8)', textShadowOffset: { width: 0, height: 0 }, textShadowRadius: 7, ...cond }} numberOfLines={1}>
            {big.label}
          </Text>
          {big.sub ? (
            <Text style={{ color: '#FFD319', fontSize: 11, fontWeight: '800', letterSpacing: 1, ...cond }} numberOfLines={1}>
              {big.sub}
            </Text>
          ) : null}
        </View>
        <Text style={{ color: '#FFFFFF', fontSize: vsize, fontWeight: '900', lineHeight: Math.round(vsize * 1.1), textShadowColor: 'rgba(255,0,229,0.75)', textShadowOffset: { width: 0, height: 0 }, textShadowRadius: 8, ...cond, ...TABULAR }} numberOfLines={1}>
          {big.value}
        </Text>
      </FactFade>
    </GlassNeonCell>
  );
}

/**
 * Glass Neon (30-design batch, 2026-12-09): transparent glass — the
 * panels barely tint what's behind them, each outlined in a
 * different neon (cyan score, magenta fact, green batters, violet
 * bowler) with glowing white type. Big raised type throughout. The
 * native painter and the web canvas match.
 */
function GlassNeon({ m, narrow }: { m: ScoreModel; narrow: boolean }) {
  const p = m.palette;
  const oppState = m.opponentScore ? `${m.opponentScore} (${m.opponentOvers ?? ''})` : 'YET TO BAT';
  const batterRows = (
    <View style={{ gap: 5, paddingHorizontal: 15 }}>
      {m.batters.map((b) => (
        <View key={b.name} style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
          <Text style={{ color: '#FFFFFF', fontSize: 16.5, fontWeight: b.onStrike ? '900' : '600', flexShrink: 1, ...cond }} numberOfLines={1}>
            {upper(b.name)}
            {b.onStrike ? <Text style={{ color: '#7CFF4F' }}> *</Text> : null}
          </Text>
          <Text style={{ color: '#FFFFFF', fontSize: 17.5, fontWeight: '900', marginLeft: 'auto', ...cond, ...TABULAR }}>{b.runs}</Text>
          <Text style={{ color: p.muted, fontSize: 12.5, fontWeight: '600', ...cond, ...TABULAR }}>({b.balls})</Text>
        </View>
      ))}
    </View>
  );
  const bowlerInner = (
    <View style={{ gap: 4, paddingHorizontal: 15 }}>
      <Text style={{ color: '#BF00FF', fontSize: 9, fontWeight: '900', letterSpacing: 2.4, textShadowColor: 'rgba(191,0,255,0.8)', textShadowOffset: { width: 0, height: 0 }, textShadowRadius: 6, ...cond }}>BOWLING</Text>
      <BowlerAnim m={m} style={{ flexDirection: 'row', alignItems: 'baseline', gap: 9 }}>
        <Text style={{ color: '#FFFFFF', fontSize: 16.5, fontWeight: '800', flexShrink: 1, ...cond }} numberOfLines={1}>
          {upper(m.bowler?.name ?? m.opponentName)}
        </Text>
        {m.bowler ? (
          <Text style={{ color: '#BF00FF', fontSize: 15.5, fontWeight: '900', marginLeft: 'auto', ...cond, ...TABULAR }}>{m.bowler.figures}</Text>
        ) : null}
      </BowlerAnim>
      <Chips chips={m.chips} size={19} />
    </View>
  );
  const badgeCell = (logo: string | null, colour: string, short: string, size: number) => (
    <GlassNeonCell edge={broadcastColour(colour)} style={{ width: size + 24, height: size + 24 }}>
      <View style={{ alignItems: 'center', justifyContent: 'center', flex: 1 }}>
        <TeamLogo logo={logo} colour={colour} short={short} size={size} />
      </View>
    </GlassNeonCell>
  );
  if (narrow) {
    return (
      <View style={{ paddingTop: 14, paddingHorizontal: 2 }}>
        <View style={{ backgroundColor: 'rgba(10,10,20,0.42)', borderRadius: 16, borderWidth: 1, borderColor: 'rgba(255,255,255,0.35)', padding: 11, gap: 10, overflow: 'hidden', ...shadowDeep }}>
          <View style={{ flexDirection: 'row', gap: 10 }}>
            {badgeCell(m.team.logo, m.team.colour, m.team.short, 48)}
            <GlassNeonScore m={m} big={false} style={{ flex: 1, height: 72 }} />
          </View>
          <GlassNeonFact m={m} style={{ height: 62 }} />
          <GlassNeonCell edge="#7CFF4F">
            <View style={{ paddingVertical: 9 }}>{batterRows}</View>
          </GlassNeonCell>
          <GlassNeonCell edge="#BF00FF">
            <View style={{ paddingVertical: 8 }}>{bowlerInner}</View>
          </GlassNeonCell>
        </View>
      </View>
    );
  }
  return (
    <View style={{ paddingTop: 14, paddingHorizontal: 2 }}>
      <View style={{ backgroundColor: 'rgba(10,10,20,0.42)', borderRadius: 16, borderWidth: 1, borderColor: 'rgba(255,255,255,0.35)', padding: 12, overflow: 'hidden', ...shadowDeep }}>
        <View style={{ flexDirection: 'row', gap: 11 }}>
          {badgeCell(m.team.logo, m.team.colour, m.team.short, 62)}
          <GlassNeonScore m={m} style={{ flex: 1.05, height: 88 }} />
          <GlassNeonFact m={m} style={{ flex: 1, height: 88 }} />
          <GlassNeonCell edge="#FFD319" style={{ width: 176 }}>
            <View style={{ paddingHorizontal: 14, gap: 2 }}>
              <Text style={{ color: '#FFFFFF', fontSize: 15, fontWeight: '900', letterSpacing: 0.5, ...cond }} numberOfLines={1}>
                {upper(m.opponentName)}
              </Text>
              <Text style={{ color: p.muted, fontSize: 12, fontWeight: '700', ...cond, ...TABULAR }}>{oppState}</Text>
            </View>
          </GlassNeonCell>
          {badgeCell(m.opponentLogo, m.opponentColour, m.opponent, 62)}
        </View>
        <View style={{ flexDirection: 'row', gap: 11, marginTop: 11 }}>
          <GlassNeonCell edge="#7CFF4F" style={{ flex: 1.35 }}>
            <View style={{ paddingVertical: 9 }}>{batterRows}</View>
          </GlassNeonCell>
          <GlassNeonCell edge="#BF00FF" style={{ flex: 1 }}>
            <View style={{ paddingVertical: 8 }}>{bowlerInner}</View>
          </GlassNeonCell>
        </View>
      </View>
    </View>
  );
}

/** Serif voice for the Editorial design (falls back gracefully). */
const SERIF = { fontFamily: 'Georgia' } as const;

/** An editorial panel: white paper in a black double rule. */
function EditorialCell({ style, children }: { style?: StyleProp<ViewStyle>; children?: ReactNode }) {
  return (
    <View style={[{ backgroundColor: '#FFFFFF', borderWidth: 2, borderColor: '#141310', justifyContent: 'center', shadowColor: '#000', shadowOpacity: 0.22, shadowRadius: 5, shadowOffset: { width: 0, height: 3 }, elevation: 4 }, style]}>
      <View pointerEvents="none" style={{ position: 'absolute', top: 2.5, left: 2.5, right: 2.5, bottom: 2.5, borderWidth: 0.75, borderColor: 'rgba(20,19,16,0.55)' }} />
      <View style={{ overflow: 'hidden', flex: 1, justifyContent: 'center' }}>{children}</View>
    </View>
  );
}

/** The editorial score panel: the score set like a front-page
 * headline in serif. On a moment the panel fills with the event
 * colour. */
function EditorialScore({ m, style, big = true }: { m: ScoreModel; style?: StyleProp<ViewStyle>; big?: boolean }) {
  const flip = useFlip();
  const overs = m.overs.split(' / ')[0] ?? m.overs;
  return (
    <EditorialCell style={style}>
      {flip ? (
        <View style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: flip.colour }} />
      ) : null}
      {flip ? (
        <FlipMotion style={{ flex: 1, justifyContent: 'center', paddingHorizontal: 16 }}>
          <Text style={{ color: readableOn(flip.colour), fontWeight: '900', fontStyle: 'italic', fontSize: big ? 38 : 31, letterSpacing: 0.5, ...SERIF }} numberOfLines={1}>
            {flip.label}
          </Text>
        </FlipMotion>
      ) : (
        <View style={{ paddingHorizontal: 16 }}>
          <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
            <Text style={{ color: '#B03A2E', fontSize: 12.5, fontWeight: '900', letterSpacing: 1.2, ...SERIF }} numberOfLines={1}>
              {upper(m.team.name)}
            </Text>
            <Text style={{ color: '#5A574E', fontSize: 10.5, fontWeight: '700', letterSpacing: 1.4 }}>EST. LIVE</Text>
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'baseline' }}>
            <Text style={{ color: '#141310', fontSize: big ? 47 : 40, fontWeight: '900', lineHeight: big ? 50 : 43, textShadowColor: 'rgba(0,0,0,0.16)', textShadowOffset: { width: 0, height: 2 }, textShadowRadius: 2, ...SERIF, ...TABULAR }}>{slash(m.score)}</Text>
            <Text style={{ color: '#5A574E', fontSize: 13.5, fontWeight: '700', ...SERIF, ...TABULAR }}> · {overs} overs</Text>
          </View>
        </View>
      )}
    </EditorialCell>
  );
}

/** The editorial fact panel: the rotating fact set as a headline; in
 * a chase it pins the equation. Fallbacks keep it full. */
function EditorialFact({ m, style }: { m: ScoreModel; style?: StyleProp<ViewStyle> }) {
  const win1 = useFactWindow(m.facts, 1);
  const f = win1.items[0];
  const rrr = m.facts.find((x) => x.key === 'rrr');
  const stripText = m.strip[0]?.text;
  const big =
    m.target != null && m.banner
      ? { label: `TARGET ${String(m.target)}`, value: upper(m.banner ?? ''), sub: rrr ? `RRR ${rrr.value}` : null, cycle: `chase:${m.banner}` }
      : f
        ? { label: upper(f.label), value: upper(f.value), sub: null as string | null, cycle: win1.cycle }
        : stripText
          ? { label: 'LIVE', value: upper(stripText), sub: null as string | null, cycle: 'strip' }
          : { label: 'MATCH', value: `${upper(m.team.short)} v ${upper(m.opponent)}`, sub: null as string | null, cycle: 'fixture' };
  const len = big.value.length;
  const vsize = len <= 3 ? 37 : len <= 6 ? 32 : len <= 12 ? 26 : len <= 20 ? 21 : 17;
  return (
    <EditorialCell style={style}>
      <FactFade cycle={big.cycle} style={{ paddingHorizontal: 16 }}>
        <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 10 }}>
          <Text style={{ color: '#B03A2E', fontSize: 11, fontWeight: '900', letterSpacing: 2, ...SERIF }} numberOfLines={1}>
            {big.label}
          </Text>
          {big.sub ? (
            <Text style={{ color: '#5A574E', fontSize: 11, fontWeight: '700', letterSpacing: 1, ...SERIF }} numberOfLines={1}>
              {big.sub}
            </Text>
          ) : null}
        </View>
        <Text style={{ color: '#141310', fontSize: vsize, fontWeight: '900', lineHeight: Math.round(vsize * 1.12), textShadowColor: 'rgba(0,0,0,0.13)', textShadowOffset: { width: 0, height: 2 }, textShadowRadius: 2, ...SERIF, ...TABULAR }} numberOfLines={1}>
          {big.value}
        </Text>
      </FactFade>
    </EditorialCell>
  );
}

/**
 * Editorial (30-design batch, 2026-12-09): newspaper style —
 * newsprint white, serif headlines, black hairline rules and
 * double-ruled panels, one spot red. The score set like a front-page
 * headline. Big raised type throughout. The native painter and the
 * web canvas match.
 */
function Editorial({ m, narrow }: { m: ScoreModel; narrow: boolean }) {
  const p = m.palette;
  const oppState = m.opponentScore ? `${m.opponentScore} (${m.opponentOvers ?? ''})` : 'Yet to bat';
  const masthead = (
    <>
      <View pointerEvents="none" style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 3, backgroundColor: '#141310' }} />
      <View pointerEvents="none" style={{ position: 'absolute', top: 5, left: 0, right: 0, height: 1, backgroundColor: '#141310' }} />
      <View pointerEvents="none" style={{ position: 'absolute', bottom: 0, left: 0, right: 0, height: 3, backgroundColor: '#141310' }} />
      <View pointerEvents="none" style={{ position: 'absolute', bottom: 5, left: 0, right: 0, height: 1, backgroundColor: '#141310' }} />
    </>
  );
  const batterRows = (
    <View style={{ gap: 5, paddingHorizontal: 15 }}>
      {m.batters.map((b) => (
        <View key={b.name} style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
          <Text style={{ color: '#141310', fontSize: 16.5, fontWeight: b.onStrike ? '900' : '600', flexShrink: 1, ...SERIF }} numberOfLines={1}>
            {upper(b.name)}
            {b.onStrike ? <Text style={{ color: '#B03A2E' }}> *</Text> : null}
          </Text>
          <Text style={{ color: '#141310', fontSize: 17.5, fontWeight: '900', marginLeft: 'auto', ...SERIF, ...TABULAR }}>{b.runs}</Text>
          <Text style={{ color: p.muted, fontSize: 12.5, fontWeight: '600', ...SERIF, ...TABULAR }}>({b.balls})</Text>
        </View>
      ))}
    </View>
  );
  const bowlerInner = (
    <View style={{ gap: 4, paddingHorizontal: 15 }}>
      <Text style={{ color: '#B03A2E', fontSize: 9, fontWeight: '900', letterSpacing: 2.2, ...SERIF }}>BOWLING</Text>
      <BowlerAnim m={m} style={{ flexDirection: 'row', alignItems: 'baseline', gap: 9 }}>
        <Text style={{ color: '#141310', fontSize: 16.5, fontWeight: '800', flexShrink: 1, ...SERIF }} numberOfLines={1}>
          {upper(m.bowler?.name ?? m.opponentName)}
        </Text>
        {m.bowler ? (
          <Text style={{ color: '#141310', fontSize: 15.5, fontWeight: '900', marginLeft: 'auto', ...SERIF, ...TABULAR }}>{m.bowler.figures}</Text>
        ) : null}
      </BowlerAnim>
      <Chips chips={m.chips} size={19} />
    </View>
  );
  const badgeCell = (logo: string | null, colour: string, short: string, size: number) => (
    <EditorialCell style={{ width: size + 24, height: size + 24 }}>
      <View style={{ alignItems: 'center', justifyContent: 'center', flex: 1 }}>
        <TeamLogo logo={logo} colour={colour} short={short} size={size} />
      </View>
    </EditorialCell>
  );
  if (narrow) {
    return (
      <View style={{ paddingTop: 14, paddingHorizontal: 2 }}>
        <View style={{ backgroundColor: p.bg, padding: 12, gap: 10, overflow: 'hidden', ...shadowDeep }}>
          {masthead}
          <View style={{ flexDirection: 'row', gap: 10 }}>
            {badgeCell(m.team.logo, m.team.colour, m.team.short, 48)}
            <EditorialScore m={m} big={false} style={{ flex: 1, height: 72 }} />
          </View>
          <EditorialFact m={m} style={{ height: 62 }} />
          <EditorialCell>
            <View style={{ paddingVertical: 9 }}>{batterRows}</View>
          </EditorialCell>
          <EditorialCell>
            <View style={{ paddingVertical: 8 }}>{bowlerInner}</View>
          </EditorialCell>
        </View>
      </View>
    );
  }
  return (
    <View style={{ paddingTop: 14, paddingHorizontal: 2 }}>
      <View style={{ backgroundColor: p.bg, padding: 13, overflow: 'hidden', ...shadowDeep }}>
        {masthead}
        <View style={{ flexDirection: 'row', gap: 11 }}>
          {badgeCell(m.team.logo, m.team.colour, m.team.short, 62)}
          <EditorialScore m={m} style={{ flex: 1.05, height: 88 }} />
          <EditorialFact m={m} style={{ flex: 1, height: 88 }} />
          <EditorialCell style={{ width: 176 }}>
            <View style={{ paddingHorizontal: 14, gap: 2 }}>
              <Text style={{ color: '#141310', fontSize: 15, fontWeight: '900', letterSpacing: 0.4, ...SERIF }} numberOfLines={1}>
                {upper(m.opponentName)}
              </Text>
              <Text style={{ color: p.muted, fontSize: 12, fontWeight: '700', ...SERIF, ...TABULAR }}>{oppState}</Text>
            </View>
          </EditorialCell>
          {badgeCell(m.opponentLogo, m.opponentColour, m.opponent, 62)}
        </View>
        <View style={{ flexDirection: 'row', gap: 11, marginTop: 11 }}>
          <EditorialCell style={{ flex: 1.35 }}>
            <View style={{ paddingVertical: 9 }}>{batterRows}</View>
          </EditorialCell>
          <EditorialCell style={{ flex: 1 }}>
            <View style={{ paddingVertical: 8 }}>{bowlerInner}</View>
          </EditorialCell>
        </View>
      </View>
    </View>
  );
}

/** A retro broadcast block: a bold primary fill with a thick white
 * keyline and a hard broadcast shadow. */
function RetroBlock({ fill, style, children }: { fill: string; style?: StyleProp<ViewStyle>; children?: ReactNode }) {
  return (
    <View style={[{ backgroundColor: fill, borderRadius: 4, borderWidth: 2, borderColor: '#FFFFFF', justifyContent: 'center', shadowColor: '#000', shadowOpacity: 0.45, shadowRadius: 6, shadowOffset: { width: 0, height: 4 }, elevation: 5, overflow: 'hidden' }, style]}>
      {children}
    </View>
  );
}

/** The retro score block: chrome italic score on royal blue. On a
 * moment the block fills with the event colour. */
function RetroTvScore({ m, style, big = true }: { m: ScoreModel; style?: StyleProp<ViewStyle>; big?: boolean }) {
  const flip = useFlip();
  const overs = m.overs.split(' / ')[0] ?? m.overs;
  return (
    <RetroBlock fill="#1447C8" style={style}>
      {flip ? (
        <View style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: flip.colour }} />
      ) : null}
      {flip ? (
        <FlipMotion style={{ flex: 1, justifyContent: 'center', paddingHorizontal: 16 }}>
          <Text style={{ color: readableOn(flip.colour), fontWeight: '900', fontStyle: 'italic', fontSize: big ? 38 : 31, letterSpacing: 1, ...cond }} numberOfLines={1}>
            {flip.label}
          </Text>
        </FlipMotion>
      ) : (
        <View style={{ paddingHorizontal: 16 }}>
          <Text style={{ color: '#FFD23F', fontSize: 12, fontWeight: '900', fontStyle: 'italic', letterSpacing: 2, ...cond }} numberOfLines={1}>
            {upper(m.team.name)}
          </Text>
          <View style={{ flexDirection: 'row', alignItems: 'baseline' }}>
            <Text style={{ color: '#FFFFFF', fontSize: big ? 46 : 39, fontWeight: '900', fontStyle: 'italic', lineHeight: big ? 49 : 42, textShadowColor: '#0A2463', textShadowOffset: { width: 2.5, height: 3 }, textShadowRadius: 0, ...cond, ...TABULAR }}>{slash(m.score)}</Text>
            <Text style={{ color: '#B9C8E8', fontSize: 14, fontWeight: '800', fontStyle: 'italic', ...cond, ...TABULAR }}> {overs} OV</Text>
          </View>
        </View>
      )}
    </RetroBlock>
  );
}

/** The retro fact block: the rotating fact BIG on red; in a chase it
 * pins the equation. Fallbacks keep it full. */
function RetroFact({ m, style }: { m: ScoreModel; style?: StyleProp<ViewStyle> }) {
  const win1 = useFactWindow(m.facts, 1);
  const f = win1.items[0];
  const rrr = m.facts.find((x) => x.key === 'rrr');
  const stripText = m.strip[0]?.text;
  const big =
    m.target != null && m.banner
      ? { label: `TARGET ${String(m.target)}`, value: upper(m.banner ?? ''), sub: rrr ? `RRR ${rrr.value}` : null, cycle: `chase:${m.banner}` }
      : f
        ? { label: upper(f.label), value: upper(f.value), sub: null as string | null, cycle: win1.cycle }
        : stripText
          ? { label: 'LIVE', value: upper(stripText), sub: null as string | null, cycle: 'strip' }
          : { label: 'MATCH', value: `${upper(m.team.short)} v ${upper(m.opponent)}`, sub: null as string | null, cycle: 'fixture' };
  const len = big.value.length;
  const vsize = len <= 3 ? 38 : len <= 6 ? 33 : len <= 12 ? 27 : len <= 20 ? 22 : 18;
  return (
    <RetroBlock fill="#D7263D" style={style}>
      <FactFade cycle={big.cycle} style={{ paddingHorizontal: 16 }}>
        <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 10 }}>
          <Text style={{ color: '#FFD23F', fontSize: 11, fontWeight: '900', fontStyle: 'italic', letterSpacing: 2, ...cond }} numberOfLines={1}>
            {big.label}
          </Text>
          {big.sub ? (
            <Text style={{ color: '#FFFFFF', fontSize: 11, fontWeight: '800', fontStyle: 'italic', letterSpacing: 1, ...cond }} numberOfLines={1}>
              {big.sub}
            </Text>
          ) : null}
        </View>
        <Text style={{ color: '#FFFFFF', fontSize: vsize, fontWeight: '900', fontStyle: 'italic', lineHeight: Math.round(vsize * 1.1), textShadowColor: 'rgba(10,36,99,0.65)', textShadowOffset: { width: 2, height: 2.5 }, textShadowRadius: 0, ...cond, ...TABULAR }} numberOfLines={1}>
          {big.value}
        </Text>
      </FactFade>
    </RetroBlock>
  );
}

/**
 * Retro Sports Broadcast (30-design batch, 2026-12-09): 80s/90s TV —
 * bold primary blocks (royal blue score, red fact, yellow bowler)
 * with thick white keylines on a navy body under a three-stripe
 * rainbow band, chrome italic type. Big raised type throughout. The
 * native painter and the web canvas match.
 */
function RetroBroadcast({ m, narrow }: { m: ScoreModel; narrow: boolean }) {
  const p = m.palette;
  const oppState = m.opponentScore ? `${m.opponentScore} (${m.opponentOvers ?? ''})` : 'YET TO BAT';
  const rainbow = (
    <View pointerEvents="none" style={{ position: 'absolute', top: 0, left: 0, right: 0 }}>
      <View style={{ height: 3, backgroundColor: '#1447C8' }} />
      <View style={{ height: 3, backgroundColor: '#D7263D' }} />
      <View style={{ height: 3, backgroundColor: '#FFD23F' }} />
    </View>
  );
  const batterRows = (
    <View style={{ gap: 5, paddingHorizontal: 15 }}>
      {m.batters.map((b) => (
        <View key={b.name} style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
          <Text style={{ color: '#1447C8', fontSize: 16.5, fontWeight: b.onStrike ? '900' : '600', fontStyle: 'italic', flexShrink: 1, ...cond }} numberOfLines={1}>
            {upper(b.name)}
            {b.onStrike ? <Text style={{ color: '#D7263D' }}> *</Text> : null}
          </Text>
          <Text style={{ color: '#101E3C', fontSize: 17.5, fontWeight: '900', fontStyle: 'italic', marginLeft: 'auto', ...cond, ...TABULAR }}>{b.runs}</Text>
          <Text style={{ color: '#5A6E99', fontSize: 12.5, fontWeight: '700', fontStyle: 'italic', ...cond, ...TABULAR }}>({b.balls})</Text>
        </View>
      ))}
    </View>
  );
  const bowlerInner = (
    <View style={{ gap: 4, paddingHorizontal: 15 }}>
      <Text style={{ color: '#101E3C', fontSize: 9, fontWeight: '900', fontStyle: 'italic', letterSpacing: 2.2, ...cond }}>BOWLING</Text>
      <BowlerAnim m={m} style={{ flexDirection: 'row', alignItems: 'baseline', gap: 9 }}>
        <Text style={{ color: '#101E3C', fontSize: 16.5, fontWeight: '900', fontStyle: 'italic', flexShrink: 1, ...cond }} numberOfLines={1}>
          {upper(m.bowler?.name ?? m.opponentName)}
        </Text>
        {m.bowler ? (
          <Text style={{ color: '#101E3C', fontSize: 15.5, fontWeight: '900', fontStyle: 'italic', marginLeft: 'auto', ...cond, ...TABULAR }}>{m.bowler.figures}</Text>
        ) : null}
      </BowlerAnim>
      <Chips chips={m.chips} size={19} />
    </View>
  );
  const badgeBlock = (logo: string | null, colour: string, short: string, size: number) => (
    <RetroBlock fill={broadcastColour(colour)} style={{ width: size + 24, height: size + 24 }}>
      <View style={{ alignItems: 'center', justifyContent: 'center', flex: 1 }}>
        <TeamLogo logo={logo} colour={colour} short={short} size={size} />
      </View>
    </RetroBlock>
  );
  if (narrow) {
    return (
      <View style={{ paddingTop: 14, paddingHorizontal: 2 }}>
        <LinearGradient colors={[p.panel, p.bg]} start={{ x: 0, y: 0 }} end={{ x: 0, y: 1 }} style={{ padding: 11, gap: 10, overflow: 'hidden', ...shadowDeep }}>
          {rainbow}
          <View style={{ flexDirection: 'row', gap: 10, marginTop: 6 }}>
            {badgeBlock(m.team.logo, m.team.colour, m.team.short, 48)}
            <RetroTvScore m={m} big={false} style={{ flex: 1, height: 72 }} />
          </View>
          <RetroFact m={m} style={{ height: 62 }} />
          <RetroBlock fill="#FFFFFF">
            <View style={{ paddingVertical: 9 }}>{batterRows}</View>
          </RetroBlock>
          <RetroBlock fill="#FFD23F">
            <View style={{ paddingVertical: 8 }}>{bowlerInner}</View>
          </RetroBlock>
        </LinearGradient>
      </View>
    );
  }
  return (
    <View style={{ paddingTop: 14, paddingHorizontal: 2 }}>
      <LinearGradient colors={[p.panel, p.bg]} start={{ x: 0, y: 0 }} end={{ x: 0, y: 1 }} style={{ padding: 12, overflow: 'hidden', ...shadowDeep }}>
        {rainbow}
        <View style={{ flexDirection: 'row', gap: 11, marginTop: 6 }}>
          {badgeBlock(m.team.logo, m.team.colour, m.team.short, 62)}
          <RetroTvScore m={m} style={{ flex: 1.05, height: 88 }} />
          <RetroFact m={m} style={{ flex: 1, height: 88 }} />
          <RetroBlock fill="#FFFFFF" style={{ width: 176 }}>
            <View style={{ paddingHorizontal: 14, gap: 2 }}>
              <Text style={{ color: '#1447C8', fontSize: 15, fontWeight: '900', fontStyle: 'italic', letterSpacing: 0.4, ...cond }} numberOfLines={1}>
                {upper(m.opponentName)}
              </Text>
              <Text style={{ color: '#5A6E99', fontSize: 12, fontWeight: '700', fontStyle: 'italic', ...cond, ...TABULAR }}>{oppState}</Text>
            </View>
          </RetroBlock>
          {badgeBlock(m.opponentLogo, m.opponentColour, m.opponent, 62)}
        </View>
        <View style={{ flexDirection: 'row', gap: 11, marginTop: 11 }}>
          <RetroBlock fill="#FFFFFF" style={{ flex: 1.35 }}>
            <View style={{ paddingVertical: 9 }}>{batterRows}</View>
          </RetroBlock>
          <RetroBlock fill="#FFD23F" style={{ flex: 1 }}>
            <View style={{ paddingVertical: 8 }}>{bowlerInner}</View>
          </RetroBlock>
        </View>
      </LinearGradient>
    </View>
  );
}

/** A modern broadcast panel: charcoal glass with a coloured
 * underline and a lit top edge. */
function ModernCell({ line, style, children }: { line: string; style?: StyleProp<ViewStyle>; children?: ReactNode }) {
  return (
    <View style={[{ backgroundColor: 'rgba(26,32,39,0.94)', borderRadius: 6, justifyContent: 'center', shadowColor: '#000', shadowOpacity: 0.5, shadowRadius: 7, shadowOffset: { width: 0, height: 4 }, elevation: 5, overflow: 'hidden' }, style]}>
      <View pointerEvents="none" style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 1, backgroundColor: 'rgba(255,255,255,0.22)' }} />
      <View pointerEvents="none" style={{ position: 'absolute', bottom: 0, left: 0, right: 0, height: 3, backgroundColor: line }} />
      {children}
    </View>
  );
}

/** A skewed accent tab for the modern panels. */
function ModernTab({ colour, style }: { colour: string; style?: StyleProp<ViewStyle> }) {
  return <View pointerEvents="none" style={[{ position: 'absolute', top: 0, width: 9, height: '100%', backgroundColor: colour, transform: [{ skewX: '-14deg' }] }, style]} />;
}

/** The modern score panel: the score huge in white with a team
 * underline and a skewed tab. On a moment the panel fills with the
 * event colour. */
function ModernScore({ m, style, big = true }: { m: ScoreModel; style?: StyleProp<ViewStyle>; big?: boolean }) {
  const flip = useFlip();
  const overs = m.overs.split(' / ')[0] ?? m.overs;
  const tc = broadcastColour(m.team.colour);
  return (
    <ModernCell line={tc} style={style}>
      {flip ? (
        <View style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: flip.colour }} />
      ) : (
        <ModernTab colour={tc} style={{ left: -2 }} />
      )}
      {flip ? (
        <FlipMotion style={{ flex: 1, justifyContent: 'center', paddingHorizontal: 18 }}>
          <Text style={{ color: readableOn(flip.colour), fontWeight: '900', fontStyle: 'italic', fontSize: big ? 38 : 31, letterSpacing: 1, ...cond }} numberOfLines={1}>
            {flip.label}
          </Text>
        </FlipMotion>
      ) : (
        <View style={{ paddingHorizontal: 18 }}>
          <Text style={{ color: tc, fontSize: 12, fontWeight: '900', letterSpacing: 2.2, ...cond }} numberOfLines={1}>
            {upper(m.team.name)}
          </Text>
          <View style={{ flexDirection: 'row', alignItems: 'baseline' }}>
            <Text style={{ color: '#FFFFFF', fontSize: big ? 46 : 39, fontWeight: '900', lineHeight: big ? 49 : 42, textShadowColor: 'rgba(0,0,0,0.4)', textShadowOffset: { width: 0, height: 2 }, textShadowRadius: 3, ...cond, ...TABULAR }}>{slash(m.score)}</Text>
            <Text style={{ color: '#A7B0BC', fontSize: 14, fontWeight: '800', ...cond, ...TABULAR }}> {overs} OV</Text>
          </View>
        </View>
      )}
    </ModernCell>
  );
}

/** The modern fact panel: the rotating fact BIG in white with a red
 * underline; in a chase it pins the equation. Fallbacks keep it
 * full. */
function ModernFact({ m, style }: { m: ScoreModel; style?: StyleProp<ViewStyle> }) {
  const win1 = useFactWindow(m.facts, 1);
  const f = win1.items[0];
  const rrr = m.facts.find((x) => x.key === 'rrr');
  const stripText = m.strip[0]?.text;
  const big =
    m.target != null && m.banner
      ? { label: `TARGET ${String(m.target)}`, value: upper(m.banner ?? ''), sub: rrr ? `RRR ${rrr.value}` : null, cycle: `chase:${m.banner}` }
      : f
        ? { label: upper(f.label), value: upper(f.value), sub: null as string | null, cycle: win1.cycle }
        : stripText
          ? { label: 'LIVE', value: upper(stripText), sub: null as string | null, cycle: 'strip' }
          : { label: 'MATCH', value: `${upper(m.team.short)} v ${upper(m.opponent)}`, sub: null as string | null, cycle: 'fixture' };
  const len = big.value.length;
  const vsize = len <= 3 ? 38 : len <= 6 ? 33 : len <= 12 ? 27 : len <= 20 ? 22 : 18;
  return (
    <ModernCell line="#FF4D2E" style={style}>
      <FactFade cycle={big.cycle} style={{ paddingHorizontal: 16 }}>
        <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 10 }}>
          <Text style={{ color: '#FF4D2E', fontSize: 11, fontWeight: '900', letterSpacing: 2.2, ...cond }} numberOfLines={1}>
            {big.label}
          </Text>
          {big.sub ? (
            <Text style={{ color: '#FFB03A', fontSize: 11, fontWeight: '800', letterSpacing: 1, ...cond }} numberOfLines={1}>
              {big.sub}
            </Text>
          ) : null}
        </View>
        <Text style={{ color: '#FFFFFF', fontSize: vsize, fontWeight: '900', lineHeight: Math.round(vsize * 1.1), textShadowColor: 'rgba(0,0,0,0.4)', textShadowOffset: { width: 0, height: 2 }, textShadowRadius: 3, ...cond, ...TABULAR }} numberOfLines={1}>
          {big.value}
        </Text>
      </FactFade>
    </ModernCell>
  );
}

/**
 * Modern Sports Broadcast (30-design batch, 2026-12-09): sleek
 * charcoal glass panels with coloured underlines and skewed accent
 * tabs, a team-colour gradient hairline, dynamic contemporary
 * type. Big raised type throughout. The native painter and the web
 * canvas match.
 */
function ModernBroadcast({ m, narrow }: { m: ScoreModel; narrow: boolean }) {
  const p = m.palette;
  const tc = broadcastColour(m.team.colour);
  const oc = broadcastColour(m.opponentColour);
  const oppState = m.opponentScore ? `${m.opponentScore} (${m.opponentOvers ?? ''})` : 'YET TO BAT';
  const hairline = (
    <LinearGradient pointerEvents="none" colors={[tc, '#FF4D2E', 'rgba(255,77,46,0)']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 2.5 }} />
  );
  const batterRows = (
    <View style={{ gap: 5, paddingHorizontal: 15 }}>
      {m.batters.map((b) => (
        <View key={b.name} style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
          <Text style={{ color: '#FFFFFF', fontSize: 16.5, fontWeight: b.onStrike ? '900' : '600', flexShrink: 1, ...cond }} numberOfLines={1}>
            {upper(b.name)}
            {b.onStrike ? <Text style={{ color: '#FF4D2E' }}> *</Text> : null}
          </Text>
          <Text style={{ color: '#FFFFFF', fontSize: 17.5, fontWeight: '900', marginLeft: 'auto', ...cond, ...TABULAR }}>{b.runs}</Text>
          <Text style={{ color: p.muted, fontSize: 12.5, fontWeight: '600', ...cond, ...TABULAR }}>({b.balls})</Text>
        </View>
      ))}
    </View>
  );
  const bowlerInner = (
    <View style={{ gap: 4, paddingHorizontal: 15 }}>
      <Text style={{ color: oc, fontSize: 9, fontWeight: '900', letterSpacing: 2.4, ...cond }}>BOWLING</Text>
      <BowlerAnim m={m} style={{ flexDirection: 'row', alignItems: 'baseline', gap: 9 }}>
        <Text style={{ color: '#FFFFFF', fontSize: 16.5, fontWeight: '800', flexShrink: 1, ...cond }} numberOfLines={1}>
          {upper(m.bowler?.name ?? m.opponentName)}
        </Text>
        {m.bowler ? (
          <Text style={{ color: oc, fontSize: 15.5, fontWeight: '900', marginLeft: 'auto', ...cond, ...TABULAR }}>{m.bowler.figures}</Text>
        ) : null}
      </BowlerAnim>
      <Chips chips={m.chips} size={19} />
    </View>
  );
  const badgeCell = (logo: string | null, colour: string, short: string, size: number, line: string) => (
    <ModernCell line={line} style={{ width: size + 24, height: size + 24 }}>
      <View style={{ alignItems: 'center', justifyContent: 'center', flex: 1 }}>
        <TeamLogo logo={logo} colour={colour} short={short} size={size} />
      </View>
    </ModernCell>
  );
  if (narrow) {
    return (
      <View style={{ paddingTop: 14, paddingHorizontal: 2 }}>
        <LinearGradient colors={[p.panel, p.bg]} start={{ x: 0, y: 0 }} end={{ x: 0, y: 1 }} style={{ borderRadius: 8, padding: 11, gap: 10, overflow: 'hidden', ...shadowDeep }}>
          {hairline}
          <View style={{ flexDirection: 'row', gap: 10 }}>
            {badgeCell(m.team.logo, m.team.colour, m.team.short, 48, tc)}
            <ModernScore m={m} big={false} style={{ flex: 1, height: 72 }} />
          </View>
          <ModernFact m={m} style={{ height: 62 }} />
          <ModernCell line={tc}>
            <View style={{ paddingVertical: 9 }}>{batterRows}</View>
          </ModernCell>
          <ModernCell line={oc}>
            <View style={{ paddingVertical: 8 }}>{bowlerInner}</View>
          </ModernCell>
        </LinearGradient>
      </View>
    );
  }
  return (
    <View style={{ paddingTop: 14, paddingHorizontal: 2 }}>
      <LinearGradient colors={[p.panel, p.bg]} start={{ x: 0, y: 0 }} end={{ x: 0, y: 1 }} style={{ borderRadius: 8, padding: 12, overflow: 'hidden', ...shadowDeep }}>
        {hairline}
        <View style={{ flexDirection: 'row', gap: 11 }}>
          {badgeCell(m.team.logo, m.team.colour, m.team.short, 62, tc)}
          <ModernScore m={m} style={{ flex: 1.05, height: 88 }} />
          <ModernFact m={m} style={{ flex: 1, height: 88 }} />
          <ModernCell line={oc} style={{ width: 176 }}>
            <View style={{ paddingHorizontal: 14, gap: 2 }}>
              <Text style={{ color: '#FFFFFF', fontSize: 15, fontWeight: '900', letterSpacing: 0.5, ...cond }} numberOfLines={1}>
                {upper(m.opponentName)}
              </Text>
              <Text style={{ color: p.muted, fontSize: 12, fontWeight: '700', ...cond, ...TABULAR }}>{oppState}</Text>
            </View>
          </ModernCell>
          {badgeCell(m.opponentLogo, m.opponentColour, m.opponent, 62, oc)}
        </View>
        <View style={{ flexDirection: 'row', gap: 11, marginTop: 11 }}>
          <ModernCell line={tc} style={{ flex: 1.35 }}>
            <View style={{ paddingVertical: 9 }}>{batterRows}</View>
          </ModernCell>
          <ModernCell line={oc} style={{ flex: 1 }}>
            <View style={{ paddingVertical: 8 }}>{bowlerInner}</View>
          </ModernCell>
        </View>
      </LinearGradient>
    </View>
  );
}

/** LED dot rows: the dot-matrix texture along a panel's top and
 * bottom edges, every fifth dot lit brighter. */
function LedDots({ colour }: { colour: string }) {
  const row = (key: string) => (
    <View key={key} style={{ flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 8 }}>
      {Array.from({ length: 30 }, (_, i) => (
        <View key={i} style={{ width: 2.2, height: 2.2, borderRadius: 1.1, backgroundColor: i % 5 === 2 ? colour : 'rgba(255,255,255,0.13)', opacity: i % 5 === 2 ? 0.75 : 1 }} />
      ))}
    </View>
  );
  return (
    <View pointerEvents="none" style={{ position: 'absolute', top: 4, left: 0, right: 0, bottom: 4, justifyContent: 'space-between' }}>
      {row('t')}
      {row('b')}
    </View>
  );
}

/** An LED panel: near-black glass with a steel edge and dot rows. */
function LedCell({ dots, style, children }: { dots?: string; style?: StyleProp<ViewStyle>; children?: ReactNode }) {
  return (
    <View style={[{ backgroundColor: '#0B0F14', borderRadius: 4, borderWidth: 1, borderColor: '#22303A', justifyContent: 'center', shadowColor: '#000', shadowOpacity: 0.6, shadowRadius: 7, shadowOffset: { width: 0, height: 4 }, elevation: 5, overflow: 'hidden' }, style]}>
      {dots ? <LedDots colour={dots} /> : null}
      {children}
    </View>
  );
}

/** The LED score panel: the score glowing in LED green. On a moment
 * the panel fills with the event colour. */
function LedScore({ m, style, big = true }: { m: ScoreModel; style?: StyleProp<ViewStyle>; big?: boolean }) {
  const flip = useFlip();
  const overs = m.overs.split(' / ')[0] ?? m.overs;
  return (
    <LedCell dots="#39FF6A" style={style}>
      {flip ? (
        <View style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: flip.colour }} />
      ) : null}
      {flip ? (
        <FlipMotion style={{ flex: 1, justifyContent: 'center', paddingHorizontal: 16 }}>
          <Text style={{ color: readableOn(flip.colour), fontWeight: '900', fontStyle: 'italic', fontSize: big ? 38 : 31, letterSpacing: 1, ...cond }} numberOfLines={1}>
            {flip.label}
          </Text>
        </FlipMotion>
      ) : (
        <View style={{ paddingHorizontal: 16 }}>
          <Text style={{ color: '#39FF6A', fontSize: 12, fontWeight: '900', letterSpacing: 2.6, textShadowColor: 'rgba(57,255,106,0.8)', textShadowOffset: { width: 0, height: 0 }, textShadowRadius: 7, ...cond }} numberOfLines={1}>
            {upper(m.team.name)}
          </Text>
          <View style={{ flexDirection: 'row', alignItems: 'baseline' }}>
            <Text style={{ color: '#EFFFF2', fontSize: big ? 46 : 39, fontWeight: '900', lineHeight: big ? 49 : 42, textShadowColor: 'rgba(57,255,106,0.9)', textShadowOffset: { width: 0, height: 0 }, textShadowRadius: 9, ...cond, ...TABULAR }}>{slash(m.score)}</Text>
            <Text style={{ color: '#9FB4C0', fontSize: 14, fontWeight: '800', ...cond, ...TABULAR }}> {overs} OV</Text>
          </View>
        </View>
      )}
    </LedCell>
  );
}

/** The LED fact panel: the rotating fact BIG in glowing white with
 * an amber label; in a chase it pins the equation. Fallbacks keep
 * it full. */
function LedFact({ m, style }: { m: ScoreModel; style?: StyleProp<ViewStyle> }) {
  const win1 = useFactWindow(m.facts, 1);
  const f = win1.items[0];
  const rrr = m.facts.find((x) => x.key === 'rrr');
  const stripText = m.strip[0]?.text;
  const big =
    m.target != null && m.banner
      ? { label: `TARGET ${String(m.target)}`, value: upper(m.banner ?? ''), sub: rrr ? `RRR ${rrr.value}` : null, cycle: `chase:${m.banner}` }
      : f
        ? { label: upper(f.label), value: upper(f.value), sub: null as string | null, cycle: win1.cycle }
        : stripText
          ? { label: 'LIVE', value: upper(stripText), sub: null as string | null, cycle: 'strip' }
          : { label: 'MATCH', value: `${upper(m.team.short)} v ${upper(m.opponent)}`, sub: null as string | null, cycle: 'fixture' };
  const len = big.value.length;
  const vsize = len <= 3 ? 38 : len <= 6 ? 33 : len <= 12 ? 27 : len <= 20 ? 22 : 18;
  return (
    <LedCell dots="#FFB300" style={style}>
      <FactFade cycle={big.cycle} style={{ paddingHorizontal: 16 }}>
        <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 10 }}>
          <Text style={{ color: '#FFB300', fontSize: 11, fontWeight: '900', letterSpacing: 2.4, textShadowColor: 'rgba(255,179,0,0.8)', textShadowOffset: { width: 0, height: 0 }, textShadowRadius: 7, ...cond }} numberOfLines={1}>
            {big.label}
          </Text>
          {big.sub ? (
            <Text style={{ color: '#39FF6A', fontSize: 11, fontWeight: '800', letterSpacing: 1, ...cond }} numberOfLines={1}>
              {big.sub}
            </Text>
          ) : null}
        </View>
        <Text style={{ color: '#FFFFFF', fontSize: vsize, fontWeight: '900', lineHeight: Math.round(vsize * 1.1), textShadowColor: 'rgba(255,179,0,0.7)', textShadowOffset: { width: 0, height: 0 }, textShadowRadius: 8, ...cond, ...TABULAR }} numberOfLines={1}>
          {big.value}
        </Text>
      </FactFade>
    </LedCell>
  );
}

/**
 * LED Stadium Display (30-design batch, 2026-12-09): a stadium LED
 * board — near-black panels textured with a dot matrix, type
 * glowing in LED green, amber and cyan. Big raised type throughout.
 * The native painter and the web canvas match.
 */
function LedStadium({ m, narrow }: { m: ScoreModel; narrow: boolean }) {
  const p = m.palette;
  const oppState = m.opponentScore ? `${m.opponentScore} (${m.opponentOvers ?? ''})` : 'YET TO BAT';
  const batterRows = (
    <View style={{ gap: 5, paddingHorizontal: 15 }}>
      {m.batters.map((b) => (
        <View key={b.name} style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
          <Text style={{ color: '#7DF9FF', fontSize: 16.5, fontWeight: b.onStrike ? '900' : '600', flexShrink: 1, textShadowColor: 'rgba(125,249,255,0.45)', textShadowOffset: { width: 0, height: 0 }, textShadowRadius: 5, ...cond }} numberOfLines={1}>
            {upper(b.name)}
            {b.onStrike ? <Text style={{ color: '#39FF6A' }}> *</Text> : null}
          </Text>
          <Text style={{ color: '#FFFFFF', fontSize: 17.5, fontWeight: '900', marginLeft: 'auto', ...cond, ...TABULAR }}>{b.runs}</Text>
          <Text style={{ color: p.muted, fontSize: 12.5, fontWeight: '600', ...cond, ...TABULAR }}>({b.balls})</Text>
        </View>
      ))}
    </View>
  );
  const bowlerInner = (
    <View style={{ gap: 4, paddingHorizontal: 15 }}>
      <Text style={{ color: '#FFB300', fontSize: 9, fontWeight: '900', letterSpacing: 2.6, ...cond }}>BOWLING</Text>
      <BowlerAnim m={m} style={{ flexDirection: 'row', alignItems: 'baseline', gap: 9 }}>
        <Text style={{ color: '#7DF9FF', fontSize: 16.5, fontWeight: '800', flexShrink: 1, textShadowColor: 'rgba(125,249,255,0.45)', textShadowOffset: { width: 0, height: 0 }, textShadowRadius: 5, ...cond }} numberOfLines={1}>
          {upper(m.bowler?.name ?? m.opponentName)}
        </Text>
        {m.bowler ? (
          <Text style={{ color: '#FFB300', fontSize: 15.5, fontWeight: '900', marginLeft: 'auto', ...cond, ...TABULAR }}>{m.bowler.figures}</Text>
        ) : null}
      </BowlerAnim>
      <Chips chips={m.chips} size={19} />
    </View>
  );
  const badgeCell = (logo: string | null, colour: string, short: string, size: number) => (
    <LedCell style={{ width: size + 24, height: size + 24 }}>
      <View style={{ alignItems: 'center', justifyContent: 'center', flex: 1 }}>
        <TeamLogo logo={logo} colour={colour} short={short} size={size} />
      </View>
    </LedCell>
  );
  if (narrow) {
    return (
      <View style={{ paddingTop: 14, paddingHorizontal: 2 }}>
        <View style={{ backgroundColor: p.bg, borderRadius: 6, borderWidth: 1, borderColor: '#22303A', padding: 11, gap: 10, overflow: 'hidden', ...shadowDeep }}>
          <View style={{ flexDirection: 'row', gap: 10 }}>
            {badgeCell(m.team.logo, m.team.colour, m.team.short, 48)}
            <LedScore m={m} big={false} style={{ flex: 1, height: 72 }} />
          </View>
          <LedFact m={m} style={{ height: 62 }} />
          <LedCell>
            <View style={{ paddingVertical: 9 }}>{batterRows}</View>
          </LedCell>
          <LedCell>
            <View style={{ paddingVertical: 8 }}>{bowlerInner}</View>
          </LedCell>
        </View>
      </View>
    );
  }
  return (
    <View style={{ paddingTop: 14, paddingHorizontal: 2 }}>
      <View style={{ backgroundColor: p.bg, borderRadius: 6, borderWidth: 1, borderColor: '#22303A', padding: 12, overflow: 'hidden', ...shadowDeep }}>
        <View style={{ flexDirection: 'row', gap: 11 }}>
          {badgeCell(m.team.logo, m.team.colour, m.team.short, 62)}
          <LedScore m={m} style={{ flex: 1.05, height: 88 }} />
          <LedFact m={m} style={{ flex: 1, height: 88 }} />
          <LedCell style={{ width: 176 }}>
            <View style={{ paddingHorizontal: 14, gap: 2 }}>
              <Text style={{ color: '#FFFFFF', fontSize: 15, fontWeight: '900', letterSpacing: 0.5, ...cond }} numberOfLines={1}>
                {upper(m.opponentName)}
              </Text>
              <Text style={{ color: p.muted, fontSize: 12, fontWeight: '700', ...cond, ...TABULAR }}>{oppState}</Text>
            </View>
          </LedCell>
          {badgeCell(m.opponentLogo, m.opponentColour, m.opponent, 62)}
        </View>
        <View style={{ flexDirection: 'row', gap: 11, marginTop: 11 }}>
          <LedCell style={{ flex: 1.35 }}>
            <View style={{ paddingVertical: 9 }}>{batterRows}</View>
          </LedCell>
          <LedCell style={{ flex: 1 }}>
            <View style={{ paddingVertical: 8 }}>{bowlerInner}</View>
          </LedCell>
        </View>
      </View>
    </View>
  );
}

/** An Arrow end-cap: a pointed hexagon in the team's colour with a
 * glossy gradient, a gold edge, a bevel facet, the team logo and
 * its short code — exactly as in FAISAL's reference photo. */
function ArrowCap({ colour, logo, short, side, h = 94 }: { colour: string; logo: string | null; short: string; side: 'left' | 'right'; h?: number }) {
  const c = broadcastColour(colour);
  const w = 92;
  const pts =
    side === 'left'
      ? `3,${h / 2} 24,3 ${w},3 ${w},${h - 3} 24,${h - 3}`
      : `${w - 3},${h / 2} ${w - 24},3 0,3 0,${h - 3} ${w - 24},${h - 3}`;
  const facet =
    side === 'left' ? `16,${h / 2} 32,14 32,${h - 14}` : `${w - 16},${h / 2} ${w - 32},14 ${w - 32},${h - 14}`;
  const gid = `arrowcap-${side}-${short}`;
  return (
    <View style={{ width: w, height: h }}>
      <Svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} style={{ position: 'absolute', top: 0, left: 0 }}>
        <Defs>
          <SvgLinearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor={shadeHex(c, 0.28)} />
            <Stop offset="0.45" stopColor={c} />
            <Stop offset="1" stopColor={shadeHex(c, -0.3)} />
          </SvgLinearGradient>
        </Defs>
        <Polygon points={pts} fill={`url(#${gid})`} stroke="#E3B341" strokeWidth={1.5} />
        <Path d={`M${facet.replace(/ /g, ' L')}`} stroke="rgba(255,255,255,0.35)" strokeWidth={1.2} fill="none" />
      </Svg>
      <View style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, alignItems: 'center', justifyContent: 'center', gap: 3, paddingLeft: side === 'left' ? 14 : 0, paddingRight: side === 'right' ? 14 : 0 }}>
        <TeamLogo logo={logo} colour={colour} short={short} size={36} />
        <Text style={{ color: '#FFFFFF', fontSize: 15, fontWeight: '900', letterSpacing: 1, textShadowColor: 'rgba(0,0,0,0.45)', textShadowOffset: { width: 0, height: 1.5 }, textShadowRadius: 2, ...cond }}>{upper(short)}</Text>
      </View>
    </View>
  );
}

/** The Arrow score block: the big score with the overs beneath,
 * exactly as in the photo. On a moment the block fills with the
 * event colour. */
function ArrowScore({ m, big = true }: { m: ScoreModel; big?: boolean }) {
  const flip = useFlip();
  const overs = m.overs.split(' / ')[0] ?? m.overs;
  return (
    <View style={{ width: big ? 150 : undefined, flex: big ? undefined : 1, justifyContent: 'center', paddingLeft: 14, overflow: 'hidden' }}>
      {flip ? (
        <View style={{ position: 'absolute', top: 6, left: 4, right: 0, bottom: 6, backgroundColor: flip.colour }} />
      ) : null}
      {flip ? (
        <FlipMotion style={{ justifyContent: 'center' }}>
          <Text style={{ color: readableOn(flip.colour), fontWeight: '900', fontStyle: 'italic', fontSize: big ? 34 : 30, letterSpacing: 1, ...cond }} numberOfLines={1}>
            {flip.label}
          </Text>
        </FlipMotion>
      ) : (
        <>
          <Text style={{ color: '#FFFFFF', fontSize: big ? 44 : 38, fontWeight: '900', lineHeight: big ? 47 : 41, textShadowColor: 'rgba(0,0,0,0.5)', textShadowOffset: { width: 0, height: 2.5 }, textShadowRadius: 3, ...cond, ...TABULAR }}>{slash(m.score)}</Text>
          <Text style={{ color: '#A9BCD4', fontSize: 13.5, fontWeight: '700', ...cond, ...TABULAR }}>{overs} Overs</Text>
        </>
      )}
    </View>
  );
}

/** A thin gold divider between Arrow blocks. */
function ArrowDivider() {
  return <View style={{ width: 1, alignSelf: 'stretch', marginVertical: 16, backgroundColor: 'rgba(227,179,65,0.4)' }} />;
}

/**
 * Arrow (FAISAL's reference photo, 2026-12-09, built EXACTLY like
 * it): one angular bar with pointed hexagonal end-caps in the two
 * teams' colours (logo + short code), glossy bevels and gold
 * pinstripes; the big score and overs; two batter rows with the
 * striker's ▶; a raised "This Over" tab on the top edge with the
 * over's balls beneath it; the bowler block with its logo dot; CRR
 * and RRR cells at the right; and a gold Target tab hanging below
 * the centre (the rotating fact when there is no chase). The native
 * painter and the web canvas match.
 */
function Arrow({ m, narrow, width = 0 }: { m: ScoreModel; narrow: boolean; width?: number }) {
  const p = m.palette;
  const tc = broadcastColour(m.team.colour);
  const win2 = useFactWindow(m.facts, 2);
  const f = win2.items[0];
  const f2 = win2.items[1];
  const crr = m.facts.find((x) => x.key === 'crr');
  const rrr = m.facts.find((x) => x.key === 'rrr');
  const stripText = m.strip[0]?.text;
  const factFallback = f
    ? { label: upper(f.label), value: upper(f.value) }
    : stripText
      ? { label: 'LIVE', value: upper(stripText) }
      : { label: 'MATCH', value: `${upper(m.team.short)} v ${upper(m.opponent)}` };
  const crrCell = crr ? { label: 'CRR', value: crr.value } : factFallback;
  // The rate cells are narrow: their fallback fact must FIT (short
  // label and value), never truncate like the photo never does.
  const fitFact = m.facts.find((x) => x.key !== 'crr' && x.key !== 'rrr' && x.label.length <= 6 && x.value.length <= 7 && (!f || x.label !== f.label));
  const rrrCell =
    m.target != null && rrr
      ? { label: 'RRR', value: rrr.value }
      : fitFact
        ? { label: upper(fitFact.label), value: upper(fitFact.value) }
        : f2
          ? { label: upper(f2.label), value: upper(f2.value) }
          : factFallback;
  const hangText =
    m.target != null
      ? `TARGET ${String(m.target)}`
      : `${factFallback.label}  ${factFallback.value}`;
  const batterRows = m.batters.map((b, i) => (
    <View key={b.name}>
      {i > 0 ? <View style={{ height: 1, backgroundColor: 'rgba(255,255,255,0.14)', marginVertical: 5 }} /> : null}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
        <Text style={{ color: tc, fontSize: 10, width: 11 }}>{b.onStrike ? '▶' : ''}</Text>
        <Text style={{ color: '#FFFFFF', fontSize: 16.5, fontWeight: b.onStrike ? '900' : '600', flexShrink: 1, ...cond }} numberOfLines={1}>
          {upper(b.name)}
        </Text>
        <Text style={{ color: '#FFFFFF', fontSize: 17.5, fontWeight: '900', marginLeft: 'auto', ...cond, ...TABULAR }}>{b.runs}</Text>
        <Text style={{ color: p.muted, fontSize: 12.5, fontWeight: '600', ...cond, ...TABULAR }}>({b.balls})</Text>
      </View>
    </View>
  ));
  const bowlerBlock = (
    <BowlerAnim m={m} style={{ gap: 4 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
        <TeamLogo logo={m.opponentLogo} colour={m.opponentColour} short={m.opponent} size={20} />
        <Text style={{ color: '#FFFFFF', fontSize: 15.5, fontWeight: '800', flexShrink: 1, ...cond }} numberOfLines={1}>
          {upper(m.bowler?.name ?? m.opponentName)}
        </Text>
      </View>
      {m.bowler ? (
        <Text style={{ color: '#FFFFFF', fontSize: 15.5, fontWeight: '900', ...cond, ...TABULAR }} numberOfLines={1}>{m.bowler.figures}</Text>
      ) : null}
    </BowlerAnim>
  );
  const thisOver = (
    <View style={{ alignItems: 'center', justifyContent: 'center' }}>
      <View>
        {/* 26, not 30: six balls + gaps must fit the 196-wide zone in one row. */}
        <Chips chips={m.chips} size={26} />
      </View>
    </View>
  );
  // The hanging tab grows with its text but never past the bar's own span,
  // and the text shrinks to fit inside it — a long toss line used to spill
  // out of both sides of the tab and clip (FAISAL, 2026-12-11). Width is
  // estimated from the condensed face (~0.52em per glyph + letter spacing);
  // the wrapper spans the bar so the tab stays centred at any width.
  const hangEst = hangText.length * (14.5 * 0.52 + 1.2) + 36;
  const hangW = Math.min(Math.max(240, hangEst), narrow ? 360 : 640);
  const hangFont = Math.min(14.5, (hangW - 36) / Math.max(1, hangText.length * (0.52 + 1.2 / 14.5)));
  const hangTab = (
    <View pointerEvents="none" style={{ position: 'absolute', bottom: -19, left: 0, right: 0, height: 25, alignItems: 'center' }}>
      <View style={{ width: hangW, maxWidth: '94%', height: 25, alignItems: 'center' }}>
        <Svg width="100%" height={25} viewBox={`0 0 ${hangW} 25`} preserveAspectRatio="none" style={{ position: 'absolute', top: 0, left: 0 }}>
          <Polygon points={`6,1 ${hangW - 6},1 ${hangW - 22},24 22,24`} fill="#0A0F16" stroke="#E3B341" strokeWidth={1.4} />
        </Svg>
        <Text
          style={{ color: '#E3B341', fontSize: hangFont, fontWeight: '900', letterSpacing: 1.2, marginTop: 3.5, maxWidth: '92%', textAlign: 'center', ...cond, ...TABULAR }}
          numberOfLines={1}
          ellipsizeMode="tail"
        >
          {hangText}
        </Text>
      </View>
    </View>
  );
  const thisOverTab = (
    <View pointerEvents="none" style={{ position: 'absolute', top: -15, left: '50%', marginLeft: -56, width: 112, height: 23 }}>
      <LinearGradient colors={[shadeHex(tc, 0.15), tc]} start={{ x: 0, y: 0 }} end={{ x: 0, y: 1 }} style={{ flex: 1, borderTopLeftRadius: 9, borderTopRightRadius: 9, borderBottomWidth: 2, borderBottomColor: '#E3B341', alignItems: 'center', justifyContent: 'center' }}>
        <Text style={{ color: '#FFFFFF', fontSize: 11.5, fontWeight: '900', letterSpacing: 1.6, ...cond }}>THIS OVER</Text>
      </LinearGradient>
    </View>
  );
  if (narrow) {
    return (
      <View style={{ paddingTop: 20, paddingHorizontal: 2, paddingBottom: 22 }}>
        <View style={{ position: 'relative', ...shadowDeep }}>
          <LinearGradient colors={[p.panel, p.bg]} start={{ x: 0, y: 0 }} end={{ x: 0, y: 1 }} style={{ position: 'absolute', top: 0, left: 16, right: 16, bottom: 0 }} />
          <View style={{ flexDirection: 'row', alignItems: 'stretch' }}>
            <ArrowCap colour={m.team.colour} logo={m.team.logo} short={m.team.short} side="left" h={76} />
            <ArrowScore m={m} big={false} />
            <ArrowCap colour={m.opponentColour} logo={m.opponentLogo} short={m.opponent} side="right" h={76} />
          </View>
          <View style={{ paddingHorizontal: 16, paddingTop: 8, gap: 0 }}>{batterRows}</View>
          <View style={{ paddingTop: 12, paddingBottom: 4, position: 'relative' }}>
            {thisOverTab}
            {thisOver}
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingTop: 6, paddingBottom: 10, gap: 12 }}>
            <View style={{ flex: 1 }}>{bowlerBlock}</View>
            <View style={{ alignItems: 'center' }}>
              <Text style={{ color: p.muted, fontSize: 9.5, fontWeight: '800', letterSpacing: 1.4, ...cond }} numberOfLines={1}>{crrCell.label}</Text>
              <Text style={{ color: '#FFFFFF', fontSize: 16, fontWeight: '900', ...cond, ...TABULAR }} numberOfLines={1}>{crrCell.value}</Text>
            </View>
            <View style={{ alignItems: 'center' }}>
              <Text style={{ color: '#E3B341', fontSize: 9.5, fontWeight: '800', letterSpacing: 1.4, ...cond }}>{rrrCell.label}</Text>
              <Text style={{ color: '#FFFFFF', fontSize: 16, fontWeight: '900', ...cond, ...TABULAR }}>{rrrCell.value}</Text>
            </View>
          </View>
          {hangTab}
        </View>
      </View>
    );
  }
  const wide = (
    <View style={{ paddingTop: 20, paddingHorizontal: 2, paddingBottom: 22 }}>
      <View style={{ position: 'relative', ...shadowDeep }}>
        <LinearGradient colors={[p.panel, p.bg]} start={{ x: 0, y: 0 }} end={{ x: 0, y: 1 }} style={{ position: 'absolute', top: 0, left: 18, right: 18, bottom: 0 }} />
        <View pointerEvents="none" style={{ position: 'absolute', top: 0, left: 92, right: 92, height: 1, backgroundColor: 'rgba(255,255,255,0.35)' }} />
        <LinearGradient pointerEvents="none" colors={['rgba(227,179,65,0)', '#E3B341', 'rgba(227,179,65,0)']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={{ position: 'absolute', bottom: 0, left: 92, right: 92, height: 2.5 }} />
        <View style={{ flexDirection: 'row', alignItems: 'stretch', height: 94 }}>
          <ArrowCap colour={m.team.colour} logo={m.team.logo} short={m.team.short} side="left" />
          <ArrowScore m={m} />
          <ArrowDivider />
          <View style={{ flex: 1.3, minWidth: 196, justifyContent: 'center', paddingHorizontal: 10 }}>{batterRows}</View>
          <ArrowDivider />
          <View style={{ width: 196, position: 'relative', justifyContent: 'center' }}>
            {thisOverTab}
            {thisOver}
          </View>
          <ArrowDivider />
          <View style={{ flex: 1, minWidth: 150, justifyContent: 'center', paddingHorizontal: 10 }}>{bowlerBlock}</View>
          <ArrowDivider />
          <View style={{ width: 56, alignItems: 'center', justifyContent: 'center', gap: 2 }}>
            <Text style={{ color: p.muted, fontSize: 10, fontWeight: '800', letterSpacing: 1.5, ...cond }} numberOfLines={1}>{crrCell.label}</Text>
            <Text style={{ color: '#FFFFFF', fontSize: 18, fontWeight: '900', ...cond, ...TABULAR }} numberOfLines={1}>{crrCell.value}</Text>
          </View>
          <ArrowDivider />
          <View style={{ width: 56, alignItems: 'center', justifyContent: 'center', gap: 2 }}>
            <Text style={{ color: '#E3B341', fontSize: 10, fontWeight: '800', letterSpacing: 1.5, ...cond }} numberOfLines={1}>{rrrCell.label}</Text>
            <Text style={{ color: '#FFFFFF', fontSize: 18, fontWeight: '900', ...cond, ...TABULAR }} numberOfLines={1}>{rrrCell.value}</Text>
          </View>
          <ArrowCap colour={m.opponentColour} logo={m.opponentLogo} short={m.opponent} side="right" />
        </View>
        {hangTab}
      </View>
    </View>
  );
  // Mid widths (the Medium stream frame, or Bara size laying the bar out
  // narrower): lay the wide bar out at its natural 1000 and scale it into
  // the space, so the batter/bowler names and figures keep their zones
  // instead of being squeezed out (FAISAL, 2026-12-10).
  if (width >= 620 && width < 1000) {
    const scale = width / 1000;
    return (
      <View style={{ height: 136 * scale }}>
        <View style={{ width: 1000, transform: [{ scale }], transformOrigin: 'top left' }}>{wide}</View>
      </View>
    );
  }
  return wide;
}
