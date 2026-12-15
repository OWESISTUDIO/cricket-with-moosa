import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useRef, useState } from 'react';
import { Pressable, StyleSheet, TextInput as RNTextInput, useWindowDimensions, View, type TextInputInstance } from 'react-native';
import { joinTarget } from '@/team/joinTarget';
import { useRole } from '@/store/role';
import { useRecentJoins } from '@/team/recent';
import { QrScanner } from '@/team/QrScanner';
import { claimBack } from '@/ui/backClaim';
import { useBackLayer } from '@/ui/useBackLayer';
import { Screen } from '@/ui/kit';
import { Text } from '@/ui/Text';
import { radius, space, useColors } from '@/ui/tokens';

/**
 * Codes are minted from this alphabet only (no 0/1/I/L/O to misread). The full
 * 16 letters or digits (6 + 10) are the SCORING code — the only code this screen takes.
 * Watching a match needs no code at all (FAISAL's ruling).
 */
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const NAVY = '#101B3A';
const TILE_NAVY = '#1B2A5E';

/** Typed or pasted text → just the code letters (a pasted /remote/ link works too). */
const cleanCode = (t: string) => {
  const fromLink = /\/remote\/([A-Za-z0-9-]+)/.exec(t)?.[1] ?? t;
  return fromLink
    .toUpperCase()
    .split('')
    .filter((ch) => CODE_ALPHABET.includes(ch))
    .join('')
    .slice(0, 16);
};

/** The design's slim navy bar: back arrow + centred title, bleeding to the screen edges. */
function TopBar({ title, onBack }: { title: string; onBack: () => void }) {
  return (
    <View style={{ marginHorizontal: -space(5), marginTop: -space(5), backgroundColor: NAVY, paddingHorizontal: space(3), paddingTop: 30, paddingBottom: 13, flexDirection: 'row', alignItems: 'center' }}>
      <Pressable accessibilityRole="button" accessibilityLabel="Back" onPress={onBack} hitSlop={10} style={{ width: 40, height: 40, alignItems: 'center', justifyContent: 'center' }}>
        <Ionicons name="arrow-back" size={24} color="#FFF" />
      </Pressable>
      <Text style={{ flex: 1, textAlign: 'center', color: '#FFF', fontWeight: '800', fontSize: 19 }}>{title}</Text>
      <View style={{ width: 40 }} />
    </View>
  );
}

/**
 * Join a match FOR SCORING, FAISAL's design: the code comes FIRST — segmented boxes
 * in the real code shape (6 + 10), a red Join Match button, then an OR divider and
 * the Scan QR Code button. Scanning opens the full-screen scanner face. Only the
 * full 16-letter scoring code joins (joinTarget decides). A viewer never sees this
 * form at all: watching needs no code, so the viewer role gets a short notice
 * pointing at the Live tab instead (below).
 */
export default function Join() {
  const c = useColors();
  const { width } = useWindowDimensions();
  // Fixed 46/30 boxes totalled 321/345pt: on a 360pt phone (320pt inside
  // the page padding) the second row overflowed and its end boxes were
  // cut. Size both rows from the width actually available, capped at the
  // design size on wider phones.
  const available = Math.min(width, 720) - space(10);
  const box6 = Math.max(28, Math.min(46, Math.floor((available - 9 * 5) / 6)));
  const box10 = Math.max(18, Math.min(30, Math.floor((available - 5 * 9) / 10)));
  const [code, setCode] = useState('');
  const [scan, setScan] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [focused, setFocused] = useState(false);
  // The hidden input's selection, mirrored in state: tapping a box selects that
  // box's letter, so typing replaces it and backspace deletes exactly it — at any
  // position, even in a full 16-letter code (where a plain append-only input used
  // to trap every edit and swallow backspaces).
  const [sel, setSel] = useState({ start: 0, end: 0 });
  const inputRef = useRef<TextInputInstance>(null);
  const recent = useRecentJoins();
  // One navigation out of this screen: Join/Rejoin/See-live/Back
  // were all unclaimed, so a double tap (or Back-then-Join) replaced
  // twice and the second replace hijacked wherever the first went.
  const wentRef = useRef(false);
  const claimNav = () => {
    if (wentRef.current) return false;
    wentRef.current = true;
    return true;
  };
  // 43C: peek wentRef before claiming Back — claimBack() first ate
  // the global claim when claimNav then refused (retry dead for 1 s),
  // and claimNav first would eat the one navigation for good when
  // claimBack refused. Neither claim is consumed on a refusal.
  const goBack = () => { if (wentRef.current) return; if (!claimBack()) return; if (claimNav()) { if (router.canGoBack()) router.back(); else router.replace('/'); } }; // 51C: deep-linked join had no stack — Back claimed and did nothing
  // 49C: hardware back eats once navigated, else peels the scan view
  // with its TopBar claim, else pops as usual.
  useBackLayer(() => {
    if (wentRef.current) return true;
    if (!scan) return false;
    if (claimBack()) setScan(false);
    return true;
  });
  // The viewer role never joins for scoring — and never needs a code to watch —
  // so instead of this form it gets the no-code notice further down.
  const { role } = useRole();
  const isViewer = role === 'viewer';

  const focusAt = (i: number) => {
    const at = Math.max(0, Math.min(i, code.length));
    setSel(code.length && at < code.length ? { start: at, end: at + 1 } : { start: at, end: at });
    inputRef.current?.focus();
  };

  const go = (text: string) => {
    const to = joinTarget(text);
    if (!to) {
      setScan(false);
      setNote('That code does not look right. The scoring code is all 16 letters or digits — a shorter code is a watch code, and watching needs no code.');
      return;
    }
    if (claimNav()) router.replace(to as never);
  };

  // The viewer face of this route: no code boxes, no scanner — watching needs
  // no code, so the only honest thing here is a pointer to the Live tab.
  if (isViewer) {
    return (
      <Screen>
        <StatusBar style="light" />
        <TopBar title="Watch a Match" onBack={goBack} />
        <View style={{ alignItems: 'center', paddingTop: space(7), gap: space(4) }}>
          <View style={{ width: 92, height: 92, borderRadius: 46, backgroundColor: '#E9EDF7', alignItems: 'center', justifyContent: 'center' }}>
            <Ionicons name="play-circle" size={46} color={TILE_NAVY} />
          </View>
          <Text style={{ textAlign: 'center', fontWeight: '700', fontSize: 17, lineHeight: 24, color: c.text }}>
            Watching needs{'\n'}no code
          </Text>
          <Text style={{ textAlign: 'center', color: c.muted, fontSize: 14, lineHeight: 21, paddingHorizontal: space(4) }}>
            Every live match is in the Live tab — pick your match and tap to watch. Match codes are only for the scorer.
          </Text>
        </View>
        <View style={{ marginTop: space(6) }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="See live matches"
            onPress={() => { if (claimNav()) router.replace('/viewer' as never); }}
            style={({ pressed }) => ({ minHeight: 54, borderRadius: radius.pill, overflow: 'hidden', opacity: pressed ? 0.85 : 1, shadowColor: '#000', shadowOpacity: 0.16, shadowRadius: 8, shadowOffset: { width: 0, height: 4 }, elevation: 4 })}
          >
            <LinearGradient pointerEvents="none" colors={[c.primaryTop, c.primaryBottom]} style={StyleSheet.absoluteFill} />
            <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 }}>
              <Text style={{ color: '#FFF', fontSize: 16, fontWeight: '800' }}>See live matches</Text>
              <Ionicons name="chevron-forward" size={20} color="#FFF" />
            </View>
          </Pressable>
        </View>
      </Screen>
    );
  }

  if (scan) {
    return (
      <Screen scroll={false}>
        {/* This screen's own top bar is navy, so the status bar reads light over it. */}
        <StatusBar style="light" />
        <TopBar title="Scan QR Code" onBack={() => { if (claimBack()) setScan(false); }} />
        <View style={{ flex: 1, marginHorizontal: -space(5), marginBottom: -space(5) }}>
          <QrScanner fill onCode={go} onClose={() => setScan(false)} />
        </View>
      </Screen>
    );
  }

  const box = (i: number, size: number, fontSize: number) => {
    const active = focused && i === sel.start;
    return (
      <Pressable
        key={i}
        accessibilityRole="button"
        accessibilityLabel={code[i] ? `Character ${String(i + 1)}: ${code[i] ?? ''}. Tap to edit` : `Character ${String(i + 1)}, empty`}
        onPress={() => focusAt(i)}
        style={{
          width: size,
          height: size + 8,
          borderRadius: 12,
          borderWidth: active ? 2 : 1.5,
          borderColor: active ? c.primary : c.line,
          backgroundColor: active && sel.end > sel.start ? c.primarySoft : c.surface,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Text style={{ fontSize, fontWeight: '800', color: c.text }}>{code[i] ?? ''}</Text>
      </Pressable>
    );
  };

  return (
    <Screen>
      <StatusBar style="light" />
      <TopBar title="Enter Match Code" onBack={goBack} />

      <View style={{ alignItems: 'center', paddingTop: space(7), gap: space(4) }}>
        <View style={{ width: 92, height: 92, borderRadius: 46, backgroundColor: '#E9EDF7', alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name="qr-code" size={42} color={TILE_NAVY} />
        </View>
        <Text style={{ textAlign: 'center', fontWeight: '700', fontSize: 17, lineHeight: 24, color: c.text }}>
          Enter the match code{'\n'}to join for scoring
        </Text>
      </View>

      {/* Segmented boxes in the real code shape; one hidden input does the typing. */}
      <Pressable accessibilityRole="button" accessibilityLabel="Match code boxes" onPress={() => inputRef.current?.focus()} style={{ alignItems: 'center', gap: space(3), paddingTop: space(6) }}>
        <View style={{ flexDirection: 'row', gap: 9 }}>
          {Array.from({ length: 6 }, (_, i) => box(i, box6, box6 >= 44 ? 20 : 17))}
        </View>
        <View style={{ flexDirection: 'row', gap: 5 }}>
          {Array.from({ length: 10 }, (_, i) => box(i + 6, box10, box10 >= 29 ? 15 : 13))}
        </View>
        <RNTextInput
          ref={inputRef}
          value={code}
          selection={sel}
          onSelectionChange={(e) => {
            const s = e.nativeEvent.selection;
            setSel({ start: Math.min(s.start, code.length), end: Math.min(s.end, code.length) });
          }}
          onChangeText={(t) => {
            const cleaned = cleanCode(t);
            if (cleaned === code) {
              // No effective change (a letter outside the code alphabet, or typing
              // into an already-full code): the keyboard's private copy of the text
              // can drift from the value and swallow the next backspaces. Collapsing
              // the selection forces it back in sync with what is shown.
              setSel((s) => {
                const at = Math.min(s.start, cleaned.length);
                return { start: at, end: at };
              });
              return;
            }
            setCode(cleaned);
            setNote(null);
          }}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          autoCapitalize="characters"
          autoCorrect={false}
          caretHidden
          accessibilityLabel="Match code"
          style={{ position: 'absolute', opacity: 0, height: 1, width: 1 }}
        />
      </Pressable>
      <Text style={{ textAlign: 'center', color: c.muted, fontSize: 12.5, marginTop: space(3) }}>
        All 16 letters or digits are the scoring code — watching a match needs no code. Tap any box to correct a character.
      </Text>

      <View style={{ gap: space(3), marginTop: space(6) }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Join Match"
          onPress={() => go(code)}
          style={({ pressed }) => ({ minHeight: 54, borderRadius: radius.pill, overflow: 'hidden', opacity: pressed ? 0.85 : 1, shadowColor: '#000', shadowOpacity: 0.16, shadowRadius: 8, shadowOffset: { width: 0, height: 4 }, elevation: 4 })}
        >
          <LinearGradient pointerEvents="none" colors={[c.primaryTop, c.primaryBottom]} style={StyleSheet.absoluteFill} />
          <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 }}>
            <Text style={{ color: '#FFF', fontSize: 16, fontWeight: '800' }}>Join Match</Text>
            <Ionicons name="chevron-forward" size={20} color="#FFF" />
          </View>
        </Pressable>

        {note ? (
          <View style={{ backgroundColor: c.primarySoft, borderRadius: radius.md, padding: space(3) }}>
            <Text style={{ color: c.primary, fontWeight: '600' }}>{note}</Text>
          </View>
        ) : null}

        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space(3), marginVertical: space(1) }}>
          <View style={{ flex: 1, height: 1, backgroundColor: c.line }} />
          <Text style={{ color: c.muted, fontWeight: '700', fontSize: 12 }}>OR</Text>
          <View style={{ flex: 1, height: 1, backgroundColor: c.line }} />
        </View>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Scan QR Code"
          onPress={() => {
            setNote(null);
            setScan(true);
          }}
          style={({ pressed }) => ({ minHeight: 54, borderRadius: radius.pill, borderWidth: 1, borderColor: c.line, backgroundColor: c.surface, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 9, opacity: pressed ? 0.85 : 1 })}
        >
          <Ionicons name="qr-code-outline" size={21} color={c.text} />
          <Text style={{ color: c.text, fontSize: 16, fontWeight: '700' }}>Scan QR Code</Text>
        </Pressable>
      </View>

      {recent.length ? (
        <View style={{ marginTop: space(7), gap: space(1) }}>
          <Text style={{ fontWeight: '800', marginBottom: space(1) }}>Rejoin</Text>
          {recent.map((r) => (
            <Pressable accessibilityRole="button" accessibilityLabel={`Rejoin ${r.title}`} key={r.code} onPress={() => { if (claimNav()) router.replace(`/remote/${r.code}` as never); }} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8 }}>
              <Ionicons name="refresh-circle" size={24} color={c.primary} />
              <View style={{ flex: 1 }}>
                <Text style={{ fontWeight: '700' }}>{r.title}</Text>
                <Text style={{ color: c.muted, fontSize: 12 }}>{new Date(r.at).toLocaleString()}</Text>
              </View>
              <Ionicons name="chevron-forward" size={18} color={c.muted} />
            </Pressable>
          ))}
        </View>
      ) : null}
    </Screen>
  );
}
