import { Ionicons } from '@expo/vector-icons';
import { useAudioPlayer } from 'expo-audio';
import { LinearGradient } from 'expo-linear-gradient';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, StyleSheet, Vibration, View } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withSequence, withTiming, type SharedValue } from 'react-native-reanimated';
import Svg, { Path, Polygon } from 'react-native-svg';
import { readableOn } from '@/design/themes';
import { flipWinner, randomCaller } from '@/engine/toss';
import type { Toss } from '@/engine/types';
import { recordToss, startMatch, useMatch } from '@/store/matches';
import { claimBack, markBack } from '@/ui/backClaim';
import { useBackLayer } from '@/ui/useBackLayer';
import { useOpenClaim } from '@/ui/MatchCards';
import { Empty, Screen, TeamDot } from '@/ui/kit';
import { Text } from '@/ui/Text';
import { radius, space, useColors, type Colors } from '@/ui/tokens';

const NAVY = '#101B3A';
const COIN = 156;
const RIM = 10;

type Side = 0 | 1;

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? '')
    .join('') || '?';

/**
 * The toss, full screen (FAISAL's design): shown whenever a match is started and
 * its toss has not been recorded yet. A captain calls (or the toss is thrown at
 * random), the gold coin flips, the winner chooses Bat or Bowl, and Proceed
 * records the toss on the match and goes on to the scoring screen. Back leaves
 * without recording anything — the match stays started, its toss still open.
 */
function TossScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const c = useColors();
  const claimOpen = useOpenClaim(); // 34C: team-sheet double-push (disabled while flying/proceeding still first)
  const match = useMatch(id);

  const spin = useSharedValue(0); // half turns
  const lift = useSharedValue(0); // 0 ground … 1 top
  const [caller, setCaller] = useState<Side | null>(null);
  const [winner, setWinner] = useState<Side | null>(null);
  const [chose, setChose] = useState<Toss['chose'] | null>(null);
  const [flying, setFlying] = useState(false);
  // Synchronous twin: flip guarded on state only, so a fast tap on
  // both cards (or card + Toss Randomly) started two flips/timers
  // and the first timer landed the second coin early.
  const flyingRef = useRef(false);
  // Proceed's busy lived inside ProceedButton only: Back, Team sheets,
  // Bat/Bowl and Flip again stayed live while recordToss was in flight,
  // so the finishing router.replace hijacked wherever Back had gone and
  // a mid-save choice change showed a toss that was never recorded.
  const [proceeding, setProceeding] = useState(false);
  const proceedingRef = useRef(false);
  useBackLayer(() => proceedingRef.current || flyingRef.current); // 49C: hardware back honours the same busy lock as in-screen Back
  const [note, setNote] = useState<string | null>(null);
  const [flipped, setFlipped] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flipSound = useAudioPlayer(require('../../../assets/sounds/coin-flip.wav'));
  const landSound = useAudioPlayer(require('../../../assets/sounds/coin-land.wav'));

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  // The screen is only for a match whose toss is still open. One that already has
  // a toss — or any scored event, which the toss would corrupt — goes straight to
  // the scoring screen; one reached before its start stamp gets started here.
  const acted = useRef<string | null>(null);
  useEffect(() => {
    if (!match) return;
    // 44C: the redirect is checked on EVERY match update, not once.
    // `acted` also recorded the startMatch below, so a toss recorded
    // on another phone (or scoring started there) while this screen
    // sat open never redirected — Proceed then overwrote that toss
    // with this screen's coin. Only the start stamp is once-per-match;
    // our own Proceed sets proceedingRef first, so its record landing
    // here does not double-replace.
    if (match.setup.toss !== undefined || match.events.length > 0) {
      if (proceedingRef.current) return;
      markBack(); // 35C: replace fallthrough to Back underneath
      router.replace(`/match/${match.setup.id}`);
      return;
    }
    if (match.startedAt == null && acted.current !== match.setup.id) {
      acted.current = match.setup.id;
      void startMatch(match.setup.id);
    }
  }, [match]);

  if (!match) {
    return (
      <Screen>
        <Empty emoji="🔎" title="Match not found" text="It may have been deleted." />
      </Screen>
    );
  }

  const { setup } = match;
  const names: [string, string] = [setup.teams[0].name, setup.teams[1].name];
  const colours = match.teamColours;
  const goBack = () => { if (proceedingRef.current || flyingRef.current) return; if (!claimBack()) return; if (router.canGoBack()) router.back(); else router.replace('/'); };

  const play = (p: typeof flipSound) => {
    try {
      void p.seekTo(0);
      p.play();
    } catch {
      // Sound is a nicety; the toss works without it.
    }
  };

  const flip = (by: Side) => {
    if (flyingRef.current || winner !== null) return;
    flyingRef.current = true;
    // eslint-disable-next-line react-hooks/purity -- Event handler: the roll is the flip itself, taken once per tap.
    const w = flipWinner(by, Math.random());
    setCaller(by);
    setFlipped(true);
    setFlying(true);
    spin.value = 0;
    lift.value = 0;
    play(flipSound);
    // An even number of half turns ends on face 0, an odd number on face 1 (as in TossCoin).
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
      setWinner(w);
      flyingRef.current = false;
      setFlying(false);
    }, 1660);
  };

  const flipAgain = () => {
    if (flyingRef.current || proceedingRef.current) return;
    setCaller(null);
    setWinner(null);
    setChose(null);
    setFlipped(false);
    spin.value = 0;
    lift.value = 0;
  };

  const proceed = async () => {
    if (winner === null || chose === null || proceedingRef.current) return;
    proceedingRef.current = true;
    setProceeding(true);
    setNote(null);
    try {
      await recordToss(setup.id, { winner, chose });
    } catch {
      proceedingRef.current = false;
      setProceeding(false);
      setNote('Could not save the toss. Try again.');
      return;
    }
    markBack(); // 35C: replace fallthrough to Back underneath
    router.replace(`/match/${setup.id}`);
  };

  return (
    <Screen scroll={false}>
      <View style={{ flex: 1 }}>

        {/* Back + title, the title centred on the row (as on the Create Match wizard). */}
        <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: space(3), marginBottom: space(2) }}>
          <Pressable accessibilityRole="button" accessibilityLabel="Back" hitSlop={10} disabled={proceeding || flying} onPress={goBack} style={{ width: 38, height: 38, alignItems: 'center', justifyContent: 'center' }}>
            <Ionicons name="arrow-back" size={24} color={c.text} />
          </Pressable>
          <Text style={{ flex: 1, textAlign: 'center', color: c.text, fontSize: 21, fontWeight: '800' }}>Toss</Text>
          <View style={{ width: 38 }} />
        </View>

        <CoinStage spin={spin} lift={lift} flipped={flipped} names={names} colours={colours} />

        <Text style={{ textAlign: 'center', color: c.text, fontSize: 27, fontWeight: '800', marginTop: space(3) }}>
          {winner !== null ? `${names[winner]} won the toss!` : "It's Time for Toss!"}
        </Text>
        <Text style={{ textAlign: 'center', color: c.muted, fontSize: 15, marginTop: 6 }}>
          {flying ? 'The coin is in the air…' : winner !== null ? 'What do they choose?' : 'Choose the option below to proceed.'}
        </Text>

        {/* The team sheet lives with the toss: each captain picks the day's squad here. */}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Team sheets"
          disabled={proceeding || flying}
          onPress={() => { if (claimOpen()) router.push(`/team-sheet/${setup.id}` as never); }}
          style={({ pressed }) => ({ alignSelf: 'center', flexDirection: 'row', alignItems: 'center', gap: 7, marginTop: space(2), paddingHorizontal: 14, paddingVertical: 8, borderRadius: radius.pill, borderWidth: 1, borderColor: c.line, backgroundColor: c.surface, opacity: pressed ? 0.85 : 1 })}
        >
          <Ionicons name="people" size={16} color={c.primary} />
          <Text style={{ color: c.text, fontWeight: '700', fontSize: 13.5 }}>Team sheets — pick the playing squads</Text>
          <Ionicons name="chevron-forward" size={15} color={c.muted} />
        </Pressable>

        <View style={{ flex: 1, marginTop: space(3) }}>
          {winner === null ? (
            <>
              <View style={{ flexDirection: 'row', gap: space(3) }}>
                {([0, 1] as const).map((side) => (
                  <TeamCard
                    key={side}
                    c={c}
                    name={names[side]}
                    colour={colours[side]}
                    logoUrl={setup.teams[side].logoUrl}
                    calling={caller === side && flying}
                    disabled={flying}
                    onCall={() => flip(side)}
                  />
                ))}
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Toss randomly"
                disabled={flying}
                onPress={() => flip(randomCaller(Math.random()))}
                style={({ pressed }) => ({
                  marginTop: space(2.5),
                  minHeight: 46,
                  borderRadius: radius.pill,
                  borderWidth: 1,
                  borderColor: c.line,
                  backgroundColor: c.surface,
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 8,
                  opacity: flying ? 0.5 : pressed ? 0.85 : 1,
                })}
              >
                <Ionicons name="shuffle" size={18} color={c.text} />
                <Text style={{ color: c.text, fontWeight: '700', fontSize: 15 }}>Toss Randomly</Text>
              </Pressable>
            </>
          ) : (
            <>
              <View style={{ flexDirection: 'row', gap: space(3) }}>
                {(['bat', 'bowl'] as const).map((k) => (
                  <ChoiceCard key={k} c={c} kind={k} colour={colours[winner]} selected={chose === k} disabled={proceeding} onPress={() => setChose(k)} />
                ))}
              </View>
              <Text style={{ textAlign: 'center', color: c.muted, fontSize: 13.5, marginTop: space(3) }}>
                {chose ? `${names[winner]} will ${chose === 'bat' ? 'bat' : 'bowl'} first.` : `${names[winner]} to decide.`}
              </Text>
              <Pressable accessibilityRole="button" accessibilityLabel="Flip again" disabled={proceeding} onPress={flipAgain} style={{ alignSelf: 'center', marginTop: space(2), padding: 6 }}>
                <Text style={{ color: c.muted, fontWeight: '700' }}>Flip again</Text>
              </Pressable>
            </>
          )}
        </View>

        {/* Proceed exists only once there is something to proceed with: the toss is
            done AND the winner has picked Bat or Bowl (FAISAL). Before that it is not
            rendered at all — a dimmed button sat here permanently, and on shorter
            phones the call-step content overflowed into it and the two overlapped. */}
        {note ? <Text style={{ textAlign: 'center', color: c.danger, fontWeight: '700', marginBottom: space(2) }}>{note}</Text> : null}
        {winner !== null && chose !== null ? <ProceedButton disabled={proceeding} onPress={proceed} /> : null}
      </View>
    </Screen>
  );
}

/** One team's card in the call step: its logo, its name and the navy Call button. */
function TeamCard({
  c,
  name,
  colour,
  logoUrl,
  calling,
  disabled,
  onCall,
}: {
  c: Colors;
  name: string;
  colour: string;
  logoUrl?: string;
  calling: boolean;
  disabled: boolean;
  onCall: () => void;
}) {
  return (
    <View
      style={{
        flex: 1,
        alignItems: 'center',
        gap: space(2.5),
        backgroundColor: c.surface,
        borderWidth: 1,
        borderColor: c.line,
        borderRadius: radius.lg,
        paddingVertical: space(3),
        paddingHorizontal: space(4),
        shadowColor: '#000',
        shadowOpacity: 0.14,
        shadowRadius: 8,
        shadowOffset: { width: 0, height: 4 },
        elevation: 3,
      }}
    >
      <TeamDot name={name} colour={colour} size={72} {...(logoUrl ? { logoUrl } : {})} />
      <Text style={{ color: c.text, fontWeight: '700', fontSize: 17, textAlign: 'center' }} numberOfLines={1}>
        {name}
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${name} calls`}
        disabled={disabled}
        onPress={onCall}
        style={({ pressed }) => ({
          alignSelf: 'stretch',
          minHeight: 44,
          borderRadius: radius.pill,
          backgroundColor: NAVY,
          alignItems: 'center',
          justifyContent: 'center',
          opacity: disabled ? 0.5 : pressed ? 0.85 : 1,
        })}
      >
        <Text style={{ color: '#FFF', fontWeight: '700', fontSize: 15 }}>{calling ? 'Calling…' : 'Call'}</Text>
      </Pressable>
    </View>
  );
}

/** Bat or Bowl, in the team cards' language; the winner's colour marks the pick. */
function ChoiceCard({ c, kind, colour, selected, disabled, onPress }: { c: Colors; kind: 'bat' | 'bowl'; colour: string; selected: boolean; disabled?: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={kind === 'bat' ? 'Bat first' : 'Bowl first'}
      accessibilityState={{ selected, disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        flex: 1,
        alignItems: 'center',
        gap: space(3),
        backgroundColor: selected ? c.surface2 : c.surface,
        borderWidth: 2,
        borderColor: selected ? colour : c.line,
        borderRadius: radius.lg,
        padding: space(4),
        opacity: disabled ? 0.5 : pressed ? 0.85 : 1,
      })}
    >
      <View style={{ width: 52, height: 52, borderRadius: 26, alignItems: 'center', justifyContent: 'center', backgroundColor: colour }}>
        <Ionicons name={kind === 'bat' ? 'baseball' : 'ellipse'} size={24} color={readableOn(colour)} />
      </View>
      <Text style={{ color: c.text, fontWeight: '800', fontSize: 16 }}>{kind === 'bat' ? 'Bat first' : 'Bowl first'}</Text>
    </Pressable>
  );
}

/** The design's big red Proceed: gradient pill, the label and a chevron after it. */
function ProceedButton({ disabled, onPress }: { disabled: boolean; onPress: () => Promise<void> }) {
  const c = useColors();
  const [busy, setBusy] = useState(false);
  // Synchronous twin of busy (see kit Button): a fast double tap ran
  // Proceed twice before the disabled state rendered.
  const busyRef = useRef(false);
  const off = disabled || busy;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Proceed"
      accessibilityState={{ disabled: off, busy }}
      disabled={off}
      onPress={() => {
        if (busyRef.current) return;
        busyRef.current = true;
        setBusy(true);
        void onPress().finally(() => {
          busyRef.current = false;
          setBusy(false);
        });
      }}
      style={({ pressed }) => ({
        minHeight: 54,
        borderRadius: radius.pill,
        overflow: 'hidden',
        opacity: off ? 0.45 : pressed ? 0.88 : 1,
        shadowColor: '#000',
        shadowOpacity: 0.16,
        shadowRadius: 8,
        shadowOffset: { width: 0, height: 4 },
        elevation: 4,
      })}
    >
      <LinearGradient pointerEvents="none" colors={[c.primaryTop, c.primaryBottom]} style={StyleSheet.absoluteFill} />
      <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 }}>
        {busy ? (
          <ActivityIndicator color={c.onPrimary} />
        ) : (
          <>
            <Text style={{ color: c.onPrimary, fontWeight: '800', fontSize: 17 }}>Proceed</Text>
            <Ionicons name="chevron-forward" size={19} color={c.onPrimary} />
          </>
        )}
      </View>
    </Pressable>
  );
}

/**
 * The coin on its stage: the design's plain gold coin at rest (light swirls around
 * it), and — once a call is made — the app's own flipping coin from TossCoin: two
 * team faces on a gold disc, flying up, turning over, and settling on the winner.
 */
function CoinStage({ spin, lift, flipped, names, colours }: { spin: SharedValue<number>; lift: SharedValue<number>; flipped: boolean; names: [string, string]; colours: [string, string] }) {
  const flight = useAnimatedStyle(() => ({ transform: [{ translateY: -88 * lift.value }, { scale: 1 + 0.32 * lift.value }] }));
  const shadow = useAnimatedStyle(() => ({ opacity: 0.28 - 0.17 * lift.value, transform: [{ scaleX: 1 - 0.5 * lift.value }] }));
  return (
    <View style={{ height: 204, alignItems: 'center', justifyContent: 'flex-end', marginTop: space(2) }}>
      <View style={{ position: 'absolute', top: -18, width: 248, height: 248, alignItems: 'center', justifyContent: 'center' }}>
        <Swirls />
      </View>
      <Animated.View style={[{ width: COIN, height: COIN + RIM, alignItems: 'center' }, flight]}>
        {flipped ? <FlipCoin spin={spin} names={names} colours={colours} /> : <RestCoin />}
      </Animated.View>
      <Animated.View style={[{ width: 118, height: 13, borderRadius: 7, backgroundColor: '#000', marginTop: 10 }, shadow]} />
    </View>
  );
}

/** The design's light-blue motion swirls: two arcs circling the coin, arrowheads on. */
function Swirls() {
  return (
    <Svg width={248} height={248} viewBox="0 0 280 280">
      <Path d="M 88.4 29.4 A 122 122 0 0 1 250.6 88.4" fill="none" stroke="#B7CBEE" strokeWidth={5} strokeLinecap="round" />
      <Polygon points="254.8,97.5 256,85.9 245.2,90.9" fill="#B7CBEE" />
      <Path d="M 191.6 250.6 A 122 122 0 0 1 29.4 191.6" fill="none" stroke="#B7CBEE" strokeWidth={5} strokeLinecap="round" />
      <Polygon points="25.2,182.5 24,194.1 34.8,189.1" fill="#B7CBEE" />
    </Svg>
  );
}

/** The resting coin: plain gold, an embossed ring and a ball at its heart. */
function RestCoin() {
  return (
    <View style={{ width: COIN, height: COIN + RIM }}>
      <View style={{ position: 'absolute', top: RIM, left: 0, width: COIN, height: COIN, borderRadius: COIN / 2, backgroundColor: '#8A6410' }} />
      <View style={{ position: 'absolute', top: 0, left: 0, width: COIN, height: COIN, borderRadius: COIN / 2, overflow: 'hidden', alignItems: 'center', justifyContent: 'center', transform: [{ rotate: '-6deg' }] }}>
        <LinearGradient colors={['#FFE9A0', '#E2B33B', '#A87A14']} start={{ x: 0.2, y: 0 }} end={{ x: 0.8, y: 1 }} style={StyleSheet.absoluteFill} />
        <View style={{ width: 114, height: 114, borderRadius: 57, borderWidth: 3, borderColor: 'rgba(138,100,16,0.5)', alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name="baseball" size={56} color="#8A6410" />
        </View>
      </View>
    </View>
  );
}

/**
 * The flipping coin, TossCoin's own construction at this screen's size: each face
 * squashes by the cosine of the turn and the one facing us shows; the gold edge
 * shows underneath as the coin stands up.
 */
function FlipCoin({ spin, names, colours }: { spin: SharedValue<number>; names: [string, string]; colours: [string, string] }) {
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
      <Animated.View style={[{ position: 'absolute', left: 0, top: 0, width: COIN, height: COIN, borderRadius: COIN / 2, backgroundColor: '#8A6410' }, rim]} />
      {([0, 1] as const).map((s) => (
        <Animated.View
          key={s}
          style={[
            { position: 'absolute', left: 0, top: 0, width: COIN, height: COIN, borderRadius: COIN / 2, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
            s === 0 ? f0 : f1,
          ]}
        >
          <LinearGradient colors={['#FFE9A0', '#E2B33B', '#A87A14']} start={{ x: 0.2, y: 0 }} end={{ x: 0.8, y: 1 }} style={[StyleSheet.absoluteFill, { borderRadius: COIN / 2 }]} />
          <View style={{ width: 118, height: 118, borderRadius: 59, alignItems: 'center', justifyContent: 'center', borderWidth: 4, borderColor: 'rgba(255,255,255,0.85)', backgroundColor: colours[s] }}>
            <Text style={{ color: readableOn(colours[s]), fontWeight: '900', fontSize: 36 }}>{initials(names[s])}</Text>
          </View>
        </Animated.View>
      ))}
    </View>
  );
}

/**
 * 44C: identity keying. A param swap reuses this route's component, so
 * the previous identity's open sheets, drafts, busy claims and armed
 * picks carried into the new one (43C keyed the panels inside the
 * match/remote screens; the screens themselves were still unkeyed).
 * Keying by the route param remounts clean on a swap and only then.
 */
export default function TossScreenRoute() {
  const params = useLocalSearchParams<{ id?: string }>();
  return <TossScreen key={params.id ?? ''} />;
}
