import { useCallback, useEffect, useMemo, useState } from 'react';
import { Image, Platform, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import Animated, { cancelAnimation, Easing, useAnimatedStyle, useSharedValue, withTiming, type SharedValue } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { markBack } from './backClaim';
import { introLiveFontSize, introSubFontSize, introTitleFontSize } from './introTextFit';

/*
 * The opening, like a broadcast title: a dark stadium whose floodlights flicker on, a red ball
 * bowled in with a trail, the bat smashing it (flash, shake, shockwaves, sparks), the ball flying
 * at the viewer until it fills the screen red, then a gold medallion with the emblem spins in,
 * CRICKET drops in as one word, "with Moosa" and a pulsing LIVE follow, gold dust drifts, and
 * the whole thing zooms through into the app. One clock drives everything on the UI thread, so
 * it runs at the screen's own refresh rate. A tap skips it; the OBS overlay page never shows it.
 */

const TOTAL = 3.95;
const RED = '#C8102E';
const GOLD = '#FFC93C';
const HIT = 1.1;
const EMBLEM = require('../../assets/images/intro-emblem.png') as number;

function wanted(): boolean {
  if (Platform.OS !== 'web') return true;
  try {
    return !window.location.pathname.includes('/overlay/');
  } catch {
    return true;
  }
}

function seg(p: number, a: number, b: number) {
  'worklet';
  return Math.min(1, Math.max(0, (p - a) / (b - a)));
}
function eOut(t: number) {
  'worklet';
  return 1 - (1 - t) * (1 - t) * (1 - t);
}
function eIn(t: number) {
  'worklet';
  return t * t * t;
}
function back(t: number) {
  'worklet';
  const c = 1.9;
  return 1 + (c + 1) * (t - 1) ** 3 + c * (t - 1) ** 2;
}

function rng(seed: number) {
  let s = seed;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type P = SharedValue<number>;

/** Where the bat meets the ball, from the centre of the screen. */
const HX = -36;
const HY = -40;

export function LaunchIntro({ ready = true }: { ready?: boolean }) {
  const [show, setShow] = useState(wanted);
  // After a tap-skip, absorb taps briefly: the second tap of a double
  // tap landed on the Home tile underneath and navigated unasked (34C).
  // Auto-finish does not absorb — no tap is in flight then.
  const [absorb, setAbsorb] = useState(false);
  const p = useSharedValue(0);
  const { width: W, height: H } = useWindowDimensions();
  const finish = useCallback(() => setShow(false), []);

  useEffect(() => {
    if (!show || !ready) return;
    p.value = 0;
    p.value = withTiming(TOTAL, { duration: TOTAL * 1000, easing: Easing.linear }, (finished) => {
      if (finished) scheduleOnRN(finish);
    });
    // Safety net: the intro must never stick on screen if the animation callback is
    // lost (app backgrounded, stalled UI thread). Fires 0.5 s after the clock ends;
    // tap-to-skip still works, this only fires late.
    const watchdog = setTimeout(finish, TOTAL * 1000 + 500);
    return () => {
      cancelAnimation(p);
      clearTimeout(watchdog);
    };
  }, [show, ready, p, finish]);

  // Last-resort net: even if the fonts never settle and the clock never starts,
  // the intro still goes away on its own instead of freezing mid-text on screen.
  useEffect(() => {
    const t = setTimeout(finish, 10000);
    return () => clearTimeout(t);
  }, [finish]);

  const sparks = useMemo(() => {
    const r = rng(7);
    return Array.from({ length: 30 }, () => ({ a: r() * Math.PI * 2, v: 260 + r() * 420, len: 14 + r() * 26, c: r() < 0.6 ? GOLD : r() < 0.5 ? '#FFFFFF' : '#FF8A3D' }));
  }, []);
  const dust = useMemo(() => {
    const r = rng(21);
    return Array.from({ length: 18 }, () => ({ x: (r() - 0.5) * W, y: (r() - 0.2) * H * 0.6, s: 2 + r() * 4, d: r() * 0.8, sp: 40 + r() * 80 }));
  }, [W, H]);

  // Shake after the hit, and the zoom-through at the end, on the whole stage.
  // The zoom is capped at 1.12x (was 1.35x): at 1.35x the title, which already
  // spans most of a narrow phone, grows past the screen edges at the end.
  const stage = useAnimatedStyle(() => {
    const k = seg(p.value, HIT, HIT + 0.38);
    const shake = k > 0 && k < 1 ? Math.sin(p.value * 95) * 14 * (1 - k) : 0;
    const out = seg(p.value, TOTAL - 0.42, TOTAL);
    return { opacity: 1 - out, transform: [{ translateX: shake }, { translateY: shake * 0.5 }, { scale: 1 + eIn(out) * 0.12 }] };
  });
  const redBg = useAnimatedStyle(() => ({ opacity: seg(p.value, 1.36, 1.56) }));
  const flash = useAnimatedStyle(() => {
    const v = p.value;
    return { opacity: v < HIT ? 0 : v < HIT + 0.04 ? 0.95 : 0.95 * (1 - seg(v, HIT + 0.04, HIT + 0.3)) };
  });

  if (!show) return absorb ? <Pressable accessibilityLabel="Intro dismissed" style={[StyleSheet.absoluteFill, { zIndex: 1000, elevation: 1000 }]} onPress={() => {}} /> : null;
  const cx = W / 2;
  const cy = H / 2;
  const titleY = Math.min(cy + 92, H - 142);

  return (
    <Animated.View style={[StyleSheet.absoluteFill, styles.root, stage]}>
      <Pressable accessibilityRole="button" accessibilityLabel="Dismiss intro" style={StyleSheet.absoluteFill} onPress={() => { markBack(); setAbsorb(true); setShow(false); setTimeout(() => setAbsorb(false), 500); }}>
        {/* Night stadium, then the brand red. */}
        <LinearGradient colors={['#05070F', '#0D1430', '#1B0A14']} style={StyleSheet.absoluteFill} />
        <Animated.View style={[StyleSheet.absoluteFill, redBg]}>
          <LinearGradient colors={['#E8253F', RED, '#8E0A1F']} locations={[0, 0.5, 1]} style={StyleSheet.absoluteFill} />
          <Rays p={p} cx={cx} cy={cy} />
        </Animated.View>

        <Floodlight p={p} side={-1} W={W} H={H} />
        <Floodlight p={p} side={1} W={W} H={H} />

        {dust.map((d, i) => (
          <Dust key={i} p={p} cx={cx} cy={cy} {...d} />
        ))}

        {/* The delivery, the shot, the ball through the screen. */}
        {[4, 3, 2, 1].map((k) => (
          <Ball key={k} p={p} cx={cx} cy={cy} lag={k * 0.035} ghost />
        ))}
        <Bat p={p} cx={cx} cy={cy} />
        <Ring p={p} cx={cx} cy={cy} delay={0} colour={GOLD} />
        <Ring p={p} cx={cx} cy={cy} delay={0.08} colour="#FFFFFF" />
        {sparks.map((s, i) => (
          <Spark key={i} p={p} cx={cx} cy={cy} {...s} />
        ))}
        <Ball p={p} cx={cx} cy={cy} lag={0} />

        {/* The title. Sizes come from introTextFit so the strings provably fit
            their containers; the texts also shrink instead of truncating. */}
        <Medallion p={p} cx={cx} cy={titleY - 22} diameter={Math.min(176, titleY * 0.86)} />
        <Title p={p} top={titleY} fontSize={introTitleFontSize(W)} />
        <Sub p={p} cx={cx} top={titleY + 56} fontSize={introSubFontSize(W)} />
        <Live p={p} cx={cx} top={titleY + 100} />

        <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: '#FFF' }, flash]} />
      </Pressable>
    </Animated.View>
  );
}

function Floodlight({ p, side, W, H }: { p: P; side: 1 | -1; W: number; H: number }) {
  const beamW = W * 0.34;
  const s = useAnimatedStyle(() => {
    const v = p.value;
    // Flicker on like real floodlights, then settle softer once the screen goes red.
    const on = v < 0.08 ? 0 : v < 0.12 ? 1 : v < 0.17 ? 0.15 : v < 0.22 ? 0.9 : v < 0.26 ? 0.4 : 1;
    return { opacity: on * (1 - 0.7 * seg(v, 1.4, 1.6)) };
  });
  return (
    <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, s]}>
      <View
        style={{
          position: 'absolute',
          top: -20,
          left: side < 0 ? 44 - beamW / 2 : W - 44 - beamW / 2,
          width: beamW,
          height: H * 1.4,
          opacity: 0.85,
          transform: [{ translateY: -H * 0.7 }, { rotate: `${String(side * -24)}deg` }, { translateY: H * 0.7 }],
        }}
      >
        {/* A soft shaft: bright in the middle, fading to the sides and further down. */}
        <LinearGradient colors={['rgba(255,255,235,0)', 'rgba(255,255,235,0.38)', 'rgba(255,255,235,0)']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={StyleSheet.absoluteFill} />
        <LinearGradient colors={['rgba(5,7,15,0)', 'rgba(5,7,15,0.15)', 'rgba(5,7,15,0.85)']} style={StyleSheet.absoluteFill} />
      </View>
      <View style={[styles.lamp, { left: side < 0 ? 14 : W - 74 }]}>
        {[0, 1, 2].map((i) => (
          <View key={i} style={styles.lampDot} />
        ))}
      </View>
    </Animated.View>
  );
}

function Rays({ p, cx, cy }: { p: P; cx: number; cy: number }) {
  const size = Math.max(cx, cy) * 3;
  const s = useAnimatedStyle(() => ({ transform: [{ rotate: `${String(p.value * 14)}deg` }] }));
  return (
    <Animated.View pointerEvents="none" style={[{ position: 'absolute', left: cx - size / 2, top: cy - 40 - size / 2, width: size, height: size, alignItems: 'center', justifyContent: 'center' }, s]}>
      {[0, 22.5, 45, 67.5, 90, 112.5, 135, 157.5].map((d) => (
        <View key={d} style={{ position: 'absolute', width: 54, height: size, backgroundColor: 'rgba(255,255,255,0.06)', transform: [{ rotate: `${String(d)}deg` }] }} />
      ))}
    </Animated.View>
  );
}

function Ball({ p, cx, cy, lag, ghost }: { p: P; cx: number; cy: number; lag: number; ghost?: boolean }) {
  const R = 30;
  const s = useAnimatedStyle(() => {
    const v = p.value - lag;
    if (v < 0.42) return { opacity: 0 };
    if (v < HIT) {
      // Bowled in from far away, dipping and growing.
      const k = eIn(seg(v, 0.42, HIT));
      const x = 70 + (HX - 70) * k;
      const y = -150 + (HY + 150) * k - Math.sin(k * Math.PI) * 40;
      return { opacity: ghost ? 0.22 : 1, transform: [{ translateX: x }, { translateY: y }, { scale: 0.18 + 0.82 * k }, { rotate: `${String(v * 900)}deg` }] };
    }
    if (ghost) return { opacity: 0 };
    // Hit: straight at the viewer until it fills the screen.
    const k = eIn(seg(v, HIT, 1.56));
    return { opacity: 1 - seg(v, 1.52, 1.62), transform: [{ translateX: HX * (1 - k) }, { translateY: HY * (1 - k) }, { scale: 1 + 34 * k }, { rotate: `${String(v * 600)}deg` }] };
  });
  return (
    <Animated.View pointerEvents="none" style={[styles.ball, { left: cx - R, top: cy - R, width: R * 2, height: R * 2, borderRadius: R }, s]}>
      <LinearGradient colors={['#E33A3A', '#B3121B', '#6E0710']} start={{ x: 0.2, y: 0.1 }} end={{ x: 0.9, y: 1 }} style={StyleSheet.absoluteFill} />
      <View style={styles.seam} />
      <View style={styles.ballShine} />
    </Animated.View>
  );
}

function Bat({ p, cx, cy }: { p: P; cx: number; cy: number }) {
  const L = 300;
  const s = useAnimatedStyle(() => {
    const v = p.value;
    const swing = v < 0.88 ? -118 : v < HIT ? -118 + 128 * eIn(seg(v, 0.88, HIT)) : 10 + 32 * eOut(seg(v, HIT, 1.4));
    return {
      opacity: seg(v, 0.55, 0.8) * (1 - seg(v, 1.3, 1.5)),
      transform: [{ translateY: L / 2 }, { rotate: `${String(swing)}deg` }, { translateY: -L / 2 }],
    };
  });
  return (
    <Animated.View pointerEvents="none" style={[{ position: 'absolute', left: cx - 58 - 30, top: cy + 200 - L, width: 60, height: L, alignItems: 'center' }, s]}>
      <View style={styles.blade}>
        <LinearGradient colors={['#FBE8C2', '#EFD29A', '#D9B375']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={StyleSheet.absoluteFill} />
        <View style={styles.spine} />
        <View style={styles.sticker} />
      </View>
      <View style={styles.handle}>
        {[0, 1, 2, 3, 4].map((i) => (
          <View key={i} style={styles.grip} />
        ))}
      </View>
    </Animated.View>
  );
}

function Ring({ p, cx, cy, delay, colour }: { p: P; cx: number; cy: number; delay: number; colour: string }) {
  const s = useAnimatedStyle(() => {
    const k = seg(p.value, HIT + delay, HIT + delay + 0.55);
    return { opacity: k <= 0 || k >= 1 ? 0 : 1 - k, transform: [{ scale: 0.2 + eOut(k) * 9 }] };
  });
  return <Animated.View pointerEvents="none" style={[{ position: 'absolute', left: cx + HX - 30, top: cy + HY - 30, width: 60, height: 60, borderRadius: 30, borderWidth: 3, borderColor: colour }, s]} />;
}

function Spark({ p, cx, cy, a, v, len, c }: { p: P; cx: number; cy: number; a: number; v: number; len: number; c: string }) {
  const s = useAnimatedStyle(() => {
    const k = seg(p.value, HIT, HIT + 0.7);
    if (k <= 0 || k >= 1) return { opacity: 0 };
    const d = eOut(k) * v;
    const x = Math.cos(a) * d;
    const y = Math.sin(a) * d + 260 * k * k;
    return { opacity: 1 - k, transform: [{ translateX: x }, { translateY: y }, { rotate: `${String((a * 180) / Math.PI)}deg` }, { scaleX: 1 - k * 0.6 }] };
  });
  return <Animated.View pointerEvents="none" style={[{ position: 'absolute', left: cx + HX - len / 2, top: cy + HY - 2, width: len, height: 4, borderRadius: 2, backgroundColor: c }, s]} />;
}

function Dust({ p, cx, cy, x, y, s: size, d, sp }: { p: P; cx: number; cy: number; x: number; y: number; s: number; d: number; sp: number }) {
  const st = useAnimatedStyle(() => {
    const k = seg(p.value, 1.6 + d * 0.5, TOTAL);
    return { opacity: k <= 0 ? 0 : (0.4 + 0.6 * Math.abs(Math.sin(p.value * 6 + d * 10))) * (1 - k * 0.5), transform: [{ translateY: -sp * k * 3 }] };
  });
  return <Animated.View pointerEvents="none" style={[{ position: 'absolute', left: cx + x, top: cy + y, width: size, height: size, borderRadius: size, backgroundColor: GOLD }, st]} />;
}

function Medallion({ p, cx, cy, diameter: D }: { p: P; cx: number; cy: number; diameter: number }) {
  const s = useAnimatedStyle(() => {
    const k = seg(p.value, 1.5, 1.95);
    return { opacity: k > 0 ? 1 : 0, transform: [{ scale: k <= 0 ? 0 : back(k) }, { rotate: `${String(-160 * (1 - eOut(k)))}deg` }] };
  });
  const glow = useAnimatedStyle(() => {
    const k = seg(p.value, 1.7, 2.1);
    return { opacity: k * (0.55 + 0.25 * Math.sin(p.value * 7)), transform: [{ scale: 1 + 0.08 * Math.sin(p.value * 7) }] };
  });
  const shine = useAnimatedStyle(() => ({ transform: [{ translateX: -D + seg(p.value, 2.05, 2.55) * D * 2.2 }, { rotate: '20deg' }] }));
  return (
    <>
      <Animated.View pointerEvents="none" style={[{ position: 'absolute', left: cx - D * 0.75, top: cy - 70 - D * 0.75, width: D * 1.5, height: D * 1.5, borderRadius: D, backgroundColor: 'rgba(255,201,60,0.28)' }, glow]} />
      <Animated.View pointerEvents="none" style={[styles.medal, { left: cx - D / 2, top: cy - 70 - D / 2, width: D, height: D, borderRadius: D / 2 }, s]}>
        <LinearGradient colors={['#2A0910', '#7A0A1C', '#C8102E']} start={{ x: 0.5, y: 1 }} end={{ x: 0.5, y: 0 }} style={StyleSheet.absoluteFill} />
        <Image source={EMBLEM} style={{ width: D * 0.86, height: D * 0.86 }} />
        <Animated.View style={[styles.shine, { height: D * 1.6 }, shine]} />
      </Animated.View>
    </>
  );
}

function Title({ p, top, fontSize }: { p: P; top: number; fontSize: number }) {
  const s = useAnimatedStyle(() => {
    const k = seg(p.value, 1.85, 2.2);
    return { opacity: k, transform: [{ translateY: 18 * (1 - eOut(k)) }] };
  });
  return (
    <Animated.View style={[styles.titleRow, { top }, s]}>
      {/*
       * Full-row width + shrink-to-fit: the text can never truncate again. On
       * FAISAL's phone "CRICKET" rendered in a ~193 dp box although its row is
       * 336 dp wide; with an explicit width and adjustsFontSizeToFit, any
       * on-device measurement shortfall shrinks the font instead of cutting
       * the last letter.
       */}
      <Text allowFontScaling={false} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.5} style={[styles.letter, { fontSize, width: '100%', textAlign: 'center' }]}>{'CRICKET'}</Text>
    </Animated.View>
  );
}

function Sub({ p, cx, top, fontSize }: { p: P; cx: number; top: number; fontSize: number }) {
  const s = useAnimatedStyle(() => {
    const k = seg(p.value, 2.15, 2.5);
    return { opacity: k, transform: [{ translateY: 16 * (1 - eOut(k)) }] };
  });
  const bar = useAnimatedStyle(() => ({ transform: [{ scaleX: eOut(seg(p.value, 2.1, 2.45)) }] }));
  return (
    <>
      <Animated.View style={[{ position: 'absolute', left: cx - 80, top, width: 160, height: 4, borderRadius: 2, backgroundColor: GOLD }, bar]} />
      <Animated.View style={[{ position: 'absolute', left: 0, right: 0, top: top + 7, alignItems: 'center' }, s]}>
        <Text allowFontScaling={false} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.5} style={[styles.sub, { fontSize, width: '100%', textAlign: 'center' }]}>with Moosa</Text>
      </Animated.View>
    </>
  );
}

function Live({ p, cx, top }: { p: P; cx: number; top: number }) {
  const s = useAnimatedStyle(() => {
    const k = seg(p.value, 2.5, 2.8);
    return { opacity: k, transform: [{ scale: k <= 0 ? 0.3 : back(k) }] };
  });
  const dot = useAnimatedStyle(() => ({ opacity: 0.35 + 0.65 * Math.abs(Math.cos(p.value * 5)) }));
  const ripple = useAnimatedStyle(() => {
    const k = (p.value * 1.6) % 1;
    return { opacity: p.value < 2.6 ? 0 : 1 - k, transform: [{ scaleX: 1 + k * 0.5 }, { scaleY: 1 + k * 0.9 }] };
  });
  // The white pill used to size to its content, so the text was the first thing
  // to truncate ("LI…"). It is now a fixed 96 dp — the same as the ripple —
  // and the text flexes inside it with shrink-to-fit, so LIVE always fits.
  const textWidth = 96 - 28 - 10 - 7; // pill minus padding, dot and gap
  return (
    <Animated.View style={[{ position: 'absolute', left: cx - 52, top, width: 104, height: 36, alignItems: 'center', justifyContent: 'center' }, s]}>
      <Animated.View style={[styles.liveRipple, ripple]} />
      <View style={styles.live}>
        <Animated.View style={[styles.liveDot, dot]} />
        <Text allowFontScaling={false} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.5} style={[styles.liveText, { flex: 1, textAlign: 'center', fontSize: introLiveFontSize(textWidth) }]}>LIVE</Text>
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  root: { zIndex: 1000, elevation: 1000, overflow: 'hidden', backgroundColor: '#05070F' },
  lamp: { position: 'absolute', top: 18, width: 60, flexDirection: 'row', justifyContent: 'space-between' },
  lampDot: { width: 14, height: 14, borderRadius: 7, backgroundColor: '#FFFDE8', shadowColor: '#FFF', shadowOpacity: 1, shadowRadius: 12, elevation: 8 },
  ball: { position: 'absolute', overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  seam: { position: 'absolute', width: '120%', height: 9, borderTopWidth: 2, borderBottomWidth: 2, borderStyle: 'dashed', borderColor: '#F7E6C4', transform: [{ rotate: '-28deg' }] },
  ballShine: { position: 'absolute', top: 8, left: 10, width: 16, height: 10, borderRadius: 8, backgroundColor: 'rgba(255,255,255,0.45)' },
  blade: { width: 56, height: 215, borderRadius: 22, overflow: 'hidden', borderWidth: 3, borderColor: '#B98A4E', alignItems: 'center' },
  spine: { position: 'absolute', top: 18, bottom: 18, width: 4, borderRadius: 2, backgroundColor: 'rgba(160,110,50,0.35)' },
  sticker: { position: 'absolute', top: 36, width: 40, height: 46, borderRadius: 6, backgroundColor: RED },
  handle: { width: 22, height: 88, borderRadius: 11, backgroundColor: '#17171B', marginTop: -3, justifyContent: 'space-evenly', alignItems: 'center' },
  grip: { width: 22, height: 3, backgroundColor: '#45454D', transform: [{ rotate: '-20deg' }] },
  medal: { position: 'absolute', overflow: 'hidden', alignItems: 'center', justifyContent: 'center', borderWidth: 5, borderColor: GOLD },
  shine: { position: 'absolute', width: 34, backgroundColor: 'rgba(255,255,255,0.45)' },
  titleRow: { position: 'absolute', left: 12, right: 12, alignItems: 'center' },
  letter: { color: '#FFF', fontFamily: 'Poppins_800ExtraBold', fontSize: 50, letterSpacing: 3, textShadowColor: 'rgba(0,0,0,0.35)', textShadowOffset: { width: 0, height: 4 }, textShadowRadius: 10 },
  sub: { color: GOLD, fontFamily: 'Poppins_700Bold', fontSize: 24, lineHeight: 32 },
  live: { flexDirection: 'row', alignItems: 'center', gap: 7, backgroundColor: '#FFF', borderRadius: 999, paddingHorizontal: 14, paddingVertical: 5, width: 96 },
  liveRipple: { position: 'absolute', width: 96, height: 32, borderRadius: 999, borderWidth: 2, borderColor: '#FFF' },
  liveDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: '#E5383B' },
  liveText: { color: '#D10F25', fontFamily: 'Poppins_800ExtraBold', fontSize: 15, letterSpacing: 1 },
});
