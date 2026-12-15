import { Ionicons } from '@expo/vector-icons';
import { useAudioPlayer } from 'expo-audio';
import { LinearGradient } from 'expo-linear-gradient';
import { useEffect, useRef, useState } from 'react';
import { Modal, Platform, Pressable, StyleSheet, Vibration, View } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withSequence, withTiming, type SharedValue } from 'react-native-reanimated';
import { readableOn } from '@/design/themes';
import { markBack } from '@/ui/backClaim';
import { OpenAbsorb } from '@/ui/Sheet';
import { Text } from '@/ui/Text';

type Side = 0 | 1;
const COIN = 150;
const RIM = 12;

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? '')
    .join('') || '?';

/**
 * The toss under a spotlight: a gold coin with one team on each face. Tap, it flies up turning
 * over (its edge showing as it turns, its shadow shrinking on the ground), falls, bounces and
 * settles on the winner; a gold ring bursts, the winner's name comes up in their colour, and they
 * pick Bat or Bowl. Everything runs on the UI thread.
 */
export function TossCoin({
  open,
  names,
  colours,
  onClose,
  onDone,
}: {
  open: boolean;
  names: [string, string];
  colours: [string, string];
  onClose: () => void;
  onDone: (winner: Side, chose: 'bat' | 'bowl') => void;
}) {
  const spin = useSharedValue(0); // half turns
  const lift = useSharedValue(0); // 0 ground … 1 top
  const burst = useSharedValue(0);
  const reveal = useSharedValue(0);
  const [winner, setWinner] = useState<Side | null>(null);
  const [flying, setFlying] = useState(false);
  // Synchronous twin + Close lock: a double flip tap raced two
  // timers, and closing mid-flight let the timer land afterwards —
  // sound/vibrate over the next screen, and reopening showed the
  // old winner without a flip.
  const flyingRef = useRef(false);
  const close = () => { if (!flyingRef.current) { markBack(); onClose(); } };
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flipSound = useAudioPlayer(require('../../assets/sounds/coin-flip.wav'));
  const landSound = useAudioPlayer(require('../../assets/sounds/coin-land.wav'));

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );
  // When the modal closes, put the coin back on the ground for the next toss.
  /* eslint-disable react-hooks/set-state-in-effect -- Resetting local + shared state when the modal closes is intentional sync on the open flip; it runs once per close, not on every render. */
  useEffect(() => {
    if (!open) {
      setWinner(null);
      flyingRef.current = false;
      setFlying(false);
      spin.value = 0;
      lift.value = 0;
      burst.value = 0;
      reveal.value = 0;
    }
  }, [open, spin, lift, burst, reveal]);
  /* eslint-enable react-hooks/set-state-in-effect */

  const play = (p: typeof flipSound) => {
    try {
      void p.seekTo(0);
      p.play();
    } catch {
      // Sound is a nicety; the toss works without it.
    }
  };

  const toss = () => {
    if (flyingRef.current) return;
    flyingRef.current = true;
    const w: Side = Math.random() < 0.5 ? 0 : 1;
    setWinner(null);
    setFlying(true);
    /* eslint-disable react-hooks/immutability -- Reanimated shared values: resetting .value in the tap handler is the documented way to restart the animation. */
    spin.value = 0;
    lift.value = 0;
    burst.value = 0;
    reveal.value = 0;
    /* eslint-enable react-hooks/immutability */
    play(flipSound);
    // An even number of half turns ends on face 0, an odd number on face 1.
    spin.value = withTiming(16 + w, { duration: 1650, easing: Easing.out(Easing.cubic) });
    lift.value = withSequence(
      withTiming(1, { duration: 720, easing: Easing.out(Easing.quad) }),
      withTiming(0, { duration: 640, easing: Easing.in(Easing.quad) }),
      withTiming(0.1, { duration: 130, easing: Easing.out(Easing.quad) }),
      withTiming(0, { duration: 160, easing: Easing.in(Easing.quad) }),
    );
    timer.current = setTimeout(() => {
      play(landSound);
      if (Platform.OS === 'android') Vibration.vibrate(30);
      burst.value = withTiming(1, { duration: 700, easing: Easing.out(Easing.cubic) });
      reveal.value = withTiming(1, { duration: 450, easing: Easing.out(Easing.back(1.4)) });
      setWinner(w);
      flyingRef.current = false;
      setFlying(false);
    }, 1660);
  };

  const flight = useAnimatedStyle(() => ({ transform: [{ translateY: -230 * lift.value }, { scale: 1 + 0.45 * lift.value }] }));
  const shadow = useAnimatedStyle(() => ({ opacity: 0.45 - 0.3 * lift.value, transform: [{ scaleX: 1 - 0.55 * lift.value }] }));
  const ring = useAnimatedStyle(() => ({ opacity: burst.value > 0 && burst.value < 1 ? 1 - burst.value : 0, transform: [{ scale: 0.6 + 2.6 * burst.value }] }));
  const card = useAnimatedStyle(() => ({ opacity: reveal.value, transform: [{ translateY: 30 * (1 - reveal.value) }, { scale: 0.92 + 0.08 * reveal.value }] }));

  return (
    <Modal visible={open} transparent animationType="fade" onRequestClose={close} supportedOrientations={['portrait', 'landscape']}>
      <LinearGradient pointerEvents={open ? 'auto' : 'none'} colors={['#05070F', '#101833', '#05070F']} style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 20 }}>
        {/* The spotlight. */}
        {[420, 320, 220].map((d, i) => (
          <View key={d} style={[styles.spot, { width: d, height: d, borderRadius: d / 2, marginTop: -d / 2 + 60, opacity: 0.05 + i * 0.03 }]} />
        ))}
        <Text style={styles.title}>TOSS</Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 8 }}>
          <Team name={names[0]} colour={colours[0]} />
          <Text style={{ color: 'rgba(255,255,255,0.5)', fontWeight: '800' }}>VS</Text>
          <Team name={names[1]} colour={colours[1]} />
        </View>

        <View style={{ height: 330, width: '100%', alignItems: 'center', justifyContent: 'flex-end' }}>
          <Animated.View pointerEvents="none" style={[styles.ring, ring]} />
          <Animated.View style={[{ width: COIN, height: COIN + RIM, alignItems: 'center' }, flight]}>
            <Coin spin={spin} names={names} colours={colours} />
          </Animated.View>
          <Animated.View style={[styles.shadow, shadow]} />
        </View>

        {winner === null ? (
          <Pressable accessibilityRole="button" accessibilityLabel="Flip the coin" disabled={flying} onPress={toss} style={({ pressed }) => [styles.flip, { opacity: flying ? 0.5 : 1, transform: [{ scale: pressed ? 0.96 : 1 }] }]}>
            <LinearGradient colors={['#FFE08A', '#F2B705']} style={{ paddingVertical: 16, alignItems: 'center', borderRadius: 999 }}>
              <Text style={{ color: '#3A2A00', fontWeight: '900', fontSize: 17, letterSpacing: 1 }}>{flying ? 'IN THE AIR…' : 'FLIP THE COIN'}</Text>
            </LinearGradient>
          </Pressable>
        ) : (
          <Animated.View style={[{ width: '100%', maxWidth: 420, alignItems: 'center' }, card]}>
            <View style={[styles.won, { backgroundColor: colours[winner] }]}>
              <Text style={{ color: readableOn(colours[winner]), opacity: 0.8, fontWeight: '800', fontSize: 12, letterSpacing: 2 }}>TOSS WON BY</Text>
              <Text style={{ color: readableOn(colours[winner]), fontWeight: '900', fontSize: 26, textAlign: 'center' }} numberOfLines={2}>
                {names[winner]}
              </Text>
            </View>
            <Text style={{ color: 'rgba(255,255,255,0.8)', marginTop: 16, fontWeight: '700' }}>What do they choose?</Text>
            <View style={{ flexDirection: 'row', gap: 12, marginTop: 10, alignSelf: 'stretch' }}>
              {(['bat', 'bowl'] as const).map((k) => (
                <Pressable accessibilityRole="button" accessibilityLabel={k === 'bat' ? 'Bat first' : 'Bowl first'} key={k} onPress={() => onDone(winner, k)} style={({ pressed }) => [styles.choice, { borderColor: colours[winner], transform: [{ scale: pressed ? 0.96 : 1 }] }]}>
                  <View style={{ width: 46, height: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center', backgroundColor: colours[winner] }}>
                    <Ionicons name={k === 'bat' ? 'baseball' : 'ellipse'} size={22} color={readableOn(colours[winner])} />
                  </View>
                  <Text style={{ color: '#FFF', fontWeight: '900', fontSize: 17 }}>{k === 'bat' ? 'Bat first' : 'Bowl first'}</Text>
                </Pressable>
              ))}
            </View>
            <Pressable accessibilityRole="button" accessibilityLabel="Flip again" onPress={toss} style={{ marginTop: 12, padding: 6 }}>
              <Text style={{ color: 'rgba(255,255,255,0.6)', fontWeight: '700' }}>Flip again</Text>
            </Pressable>
          </Animated.View>
        )}
        <Pressable accessibilityRole="button" accessibilityLabel="Close" disabled={flying} onPress={close} hitSlop={10} style={{ position: 'absolute', top: 44, right: 20, padding: 8 }}>
          <Text style={{ color: 'rgba(255,255,255,0.7)', fontWeight: '800' }}>Close</Text>
        </Pressable>
        <OpenAbsorb open={open} />
      </LinearGradient>
    </Modal>
  );
}

function Team({ name, colour }: { name: string; colour: string }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999, backgroundColor: 'rgba(255,255,255,0.08)' }}>
      <View style={{ width: 12, height: 12, borderRadius: 6, backgroundColor: colour }} />
      <Text style={{ color: '#FFF', fontWeight: '700', maxWidth: 120 }} numberOfLines={1}>
        {name}
      </Text>
    </View>
  );
}

/**
 * The coin turning over about its width: each face squashes by the cosine of the angle and the
 * one facing us shows; the gold edge shows underneath as the coin stands up.
 */
function Coin({ spin, names, colours }: { spin: SharedValue<number>; names: [string, string]; colours: [string, string] }) {
  const rim = useAnimatedStyle(() => {
    const a = spin.value * Math.PI;
    return { transform: [{ translateY: RIM * Math.abs(Math.sin(a)) * 0.9 }, { scaleY: Math.max(0.06, Math.abs(Math.cos(a))) }] };
  });
  const f0 = useAnimatedStyle(() => {
    const cs = Math.cos(spin.value * Math.PI);
    return { opacity: cs >= 0 ? 1 : 0, transform: [{ scaleY: Math.max(0.06, Math.abs(cs)) }] };
  });
  const f1 = useAnimatedStyle(() => {
    const cs = Math.cos(spin.value * Math.PI);
    return { opacity: cs < 0 ? 1 : 0, transform: [{ scaleY: Math.max(0.06, Math.abs(cs)) }] };
  });
  return (
    <View style={{ width: COIN, height: COIN + RIM }}>
      <Animated.View style={[styles.disc, { top: 0, backgroundColor: '#8A6410' }, rim]} />
      {([0, 1] as const).map((s) => (
        <Animated.View key={s} style={[styles.disc, { top: 0 }, s === 0 ? f0 : f1]}>
          <LinearGradient colors={['#FFE9A0', '#E2B33B', '#A87A14']} start={{ x: 0.2, y: 0 }} end={{ x: 0.8, y: 1 }} style={[StyleSheet.absoluteFill, { borderRadius: COIN / 2 }]} />
          <View style={[styles.inner, { backgroundColor: colours[s] }]}>
            <Text style={{ color: readableOn(colours[s]), fontWeight: '900', fontSize: 36 }}>{initials(names[s])}</Text>
          </View>
        </Animated.View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  spot: { position: 'absolute', top: '45%', backgroundColor: '#FFF1C8' },
  title: { color: '#FFC93C', fontWeight: '900', fontSize: 34, letterSpacing: 8 },
  ring: { position: 'absolute', bottom: 30, width: COIN, height: COIN, borderRadius: COIN / 2, borderWidth: 4, borderColor: '#FFC93C' },
  shadow: { width: 120, height: 14, borderRadius: 7, backgroundColor: '#000', marginTop: 8 },
  disc: { position: 'absolute', left: 0, width: COIN, height: COIN, borderRadius: COIN / 2, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  inner: { width: 112, height: 112, borderRadius: 56, alignItems: 'center', justifyContent: 'center', borderWidth: 4, borderColor: 'rgba(255,255,255,0.85)' },
  flip: { width: '100%', maxWidth: 420, marginTop: 24 },
  won: { alignSelf: 'stretch', borderRadius: 20, padding: 18, alignItems: 'center', gap: 4 },
  choice: { flex: 1, alignItems: 'center', gap: 8, paddingVertical: 16, borderRadius: 20, backgroundColor: 'rgba(255,255,255,0.07)', borderWidth: 2 },
});
