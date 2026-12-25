import { Ionicons } from '@expo/vector-icons';
import { useRef, useState, type ReactNode } from 'react';
import { Image } from 'expo-image';
import { artFor, Spot } from './Art';
import { LinearGradient } from 'expo-linear-gradient';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, View, type StyleProp, type TextInputProps, type ViewStyle } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { readableOn } from '@/design/themes';
import { logoImageSource } from '@/team/defaultLogos';
import { BottomNav, SideRail, useWide, type Tab } from './Nav';
import { Text, TextInput } from './Text';
import { radius, space, useColors } from './tokens';

export { Text } from './Text';

/** The soft two-colour wash behind every page. */
export function Backdrop() {
  const c = useColors();
  return <LinearGradient pointerEvents="none" colors={[c.bg, c.bg2]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />;
}

/**
 * Page frame: gradient backdrop, safe area, optional scroll, comfortable width. Top-level pages
 * pass `nav` and get the floating tab bar on phones or the side rail on wide screens.
 */
export function Screen({ children, scroll = true, nav, wide }: { children: ReactNode; scroll?: boolean; nav?: Tab; wide?: boolean }) {
  const isWide = useWide();
  const inner = (
    <View style={[styles.page, { maxWidth: wide || (nav && isWide) ? 1080 : 720, paddingBottom: nav && !isWide ? 120 : space(5) }]}>{children}</View>
  );
  const body = scroll ? (
    <ScrollView contentContainerStyle={{ flexGrow: 1 }} keyboardShouldPersistTaps="handled">
      {inner}
    </ScrollView>
  ) : (
    inner
  );
  return (
    // The top edge is always respected: screens no longer carry the navy AppHeader, so the
    // safe area is what keeps a screen's own title row clear of the status bar. (Inside a
    // screen that sits under a native Stack header the frame already starts lower, so the
    // top inset there is zero and nothing double-pads.)
    <SafeAreaView style={{ flex: 1 }} edges={['top', 'bottom', 'left', 'right']}>
      <Backdrop />
      {nav && isWide ? (
        <View style={{ flex: 1, flexDirection: 'row' }}>
          <SideRail active={nav} />
          <View style={{ flex: 1 }}>{body}</View>
        </View>
      ) : (
        body
      )}
      {nav && !isWide ? <BottomNav active={nav} /> : null}
    </SafeAreaView>
  );
}

export function Title({ children, sub }: { children: ReactNode; sub?: ReactNode }) {
  const c = useColors();
  return (
    <View style={{ marginBottom: space(5) }}>
      <Text style={{ color: c.text, fontSize: 26, fontWeight: '800', letterSpacing: -0.4 }}>{children}</Text>
      {sub ? <Text style={{ color: c.muted, fontSize: 15, marginTop: 4 }}>{sub}</Text> : null}
    </View>
  );
}

export function Label({ children }: { children: ReactNode }) {
  const c = useColors();
  // Form labels read as content, not hints — solid text, never the faded grey.
  return <Text style={{ color: c.text, fontSize: 13, fontWeight: '700', marginBottom: 6 }}>{children}</Text>;
}

export function Card({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const c = useColors();
  return (
    <View
      style={[
        {
          backgroundColor: c.glass,
          borderRadius: radius.xl,
          borderWidth: 1,
          borderColor: c.glassEdge,
          padding: space(4),
          shadowColor: c.shadow,
          shadowOpacity: 1,
          shadowRadius: 18,
          shadowOffset: { width: 0, height: 6 },
          elevation: 2,
        },
        style,
      ]}
    >
      {children}
    </View>
  );
}

type Tone = 'primary' | 'secondary' | 'danger' | 'ghost';

/**
 * A button that cannot be double-tapped into a double action: while its async handler runs it
 * shows a spinner and ignores further taps.
 */
export function Button({
  title,
  onPress,
  tone = 'primary',
  disabled,
  icon,
  style,
}: {
  title: string;
  onPress: () => unknown;
  tone?: Tone;
  disabled?: boolean;
  icon?: ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  const c = useColors();
  const [busy, setBusy] = useState(false);
  // Synchronous twin of busy: state lands after render, so a fast double
  // tap used to run onPress twice before disabled ever applied — the
  // exact double action this button promises to prevent.
  const busyRef = useRef(false);
  const bg = { primary: c.primary, secondary: c.surface, danger: c.danger, ghost: 'transparent' }[tone];
  const fg = { primary: c.onPrimary, secondary: c.text, danger: readableOn(c.danger), ghost: c.primary }[tone];
  const off = disabled === true || busy;
  return (
    <Pressable accessibilityLabel={title}
      accessibilityRole="button"
      accessibilityState={{ disabled: off, busy }}
      disabled={off}
      onPress={() => {
        if (busyRef.current) return;
        busyRef.current = true;
        let r: unknown;
        try {
          r = onPress();
        } catch (e) {
          busyRef.current = false;
          throw e;
        }
        if (r && typeof (r as { then?: unknown }).then === 'function') {
          setBusy(true);
          // then(cleanup, cleanup), not finally(): a finally() chain
          // re-rejects with the handler's error and nobody holds it, so
          // every failed async tap also fired an unhandled rejection.
          void Promise.resolve(r as Promise<unknown>).then(
            () => { busyRef.current = false; setBusy(false); },
            () => { busyRef.current = false; setBusy(false); },
          );
        } else {
          busyRef.current = false;
        }
      }}
      style={({ pressed }) => [
        styles.button,
        tone === 'primary' ? { shadowColor: '#000', shadowOpacity: 0.16, shadowRadius: 8, shadowOffset: { width: 0, height: 4 }, elevation: 4 } : null,
        { backgroundColor: bg, borderColor: tone === 'secondary' ? c.line : 'transparent', opacity: off ? 0.5 : pressed ? 0.85 : 1 },
        style,
      ]}
    >
      {tone === 'primary' ? (
        <LinearGradient
          pointerEvents="none"
          colors={[c.primaryTop, c.primaryBottom]}
          style={[StyleSheet.absoluteFill, { borderRadius: radius.pill }]}
        />
      ) : null}
      {busy ? <ActivityIndicator color={fg} /> : icon}
      <Text style={{ color: fg, fontSize: 15, fontWeight: '700' }}>{title}</Text>
    </Pressable>
  );
}

export function Field({
  label,
  error,
  ...input
}: TextInputProps & { label: string; error?: string | undefined }) {
  const c = useColors();
  return (
    <View style={{ marginBottom: space(4) }}>
      <Label>{label}</Label>
      <TextInput
        placeholderTextColor={c.muted}
        {...input}
        style={[
          styles.input,
          { backgroundColor: c.surface, color: c.text, borderColor: error ? c.danger : c.line },
          input.style,
        ]}
      />
      {error ? <Text style={{ color: c.danger, fontSize: 13, marginTop: 4 }}>{error}</Text> : null}
    </View>
  );
}

/** A row of choices where exactly one is selected. */
export function Choice<T extends string | number>({
  options,
  value,
  onChange,
  disabled,
}: {
  options: { value: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
  disabled?: boolean;
}) {
  const c = useColors();
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <Pressable accessibilityLabel={o.label}
            key={String(o.value)}
            accessibilityRole="radio"
            accessibilityState={{ selected: on, disabled: !!disabled }}
            disabled={disabled}
            onPress={() => onChange(o.value)}
            style={{
              opacity: disabled ? 0.55 : 1,
              paddingHorizontal: 14,
              paddingVertical: 9,
              borderRadius: radius.pill,
              borderWidth: 1,
              borderColor: on ? c.primary : c.line,
              backgroundColor: on ? c.primarySoft : c.surface,
            }}
          >
            <Text style={{ color: on ? c.primary : c.text, fontWeight: on ? '700' : '500' }}>{o.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** Empty list: what belongs here and the one action that fills it. */
export function Empty({ emoji, title, text, action }: { emoji: string; title: string; text: string; action?: ReactNode }) {
  const c = useColors();
  return (
    <View style={{ alignItems: 'center', paddingVertical: space(10), paddingHorizontal: space(6) }}>
      <View style={{ marginBottom: space(4) }}>
        <Spot icon={artFor(emoji)} />
      </View>
      <Text style={{ color: c.text, fontSize: 18, fontWeight: '700', textAlign: 'center' }}>{title}</Text>
      <Text style={{ color: c.muted, fontSize: 14, marginTop: 6, textAlign: 'center', lineHeight: 20 }}>{text}</Text>
      {action ? <View style={{ marginTop: space(5) }}>{action}</View> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  // flexGrow, not flex:1 — flex:1 also shrinks (basis 0), so in a ScrollView
  // the page compressed to viewport height and tall content (score card +
  // pad + graphics desk on the remote scorer) overlapped itself after an
  // over instead of scrolling (FAISAL screenshot, 2026-12-21). Grow to fill
  // a short screen, never shrink below the content.
  page: { flexGrow: 1, flexShrink: 0, width: '100%', maxWidth: 720, alignSelf: 'center', padding: space(5) },
  button: {
    minHeight: 50,
    borderRadius: radius.pill,
    borderWidth: 1,
    paddingHorizontal: space(5),
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  input: { minHeight: 50, borderWidth: 1, borderRadius: radius.lg, paddingHorizontal: 16, fontSize: 15 },
});

/** Red dot + LIVE, as on every live card. */
export function LiveBadge({ small }: { small?: boolean }) {
  const c = useColors();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
      <View style={{ width: small ? 7 : 9, height: small ? 7 : 9, borderRadius: 5, backgroundColor: c.live }} />
      <Text style={{ color: c.live, fontWeight: '700', fontSize: small ? 11 : 13, letterSpacing: 1.2 }}>LIVE</Text>
    </View>
  );
}

/** A small rounded label: RR 9.0, PP1, 2nd innings. */
export function Badge({ text, tone = 'plain' }: { text: string; tone?: 'plain' | 'good' | 'live' | 'gold' | 'dark' }) {
  const c = useColors();
  const bg = { plain: c.surface2, good: c.goodSoft, live: c.dangerSoft, gold: c.accentSoft, dark: c.slate }[tone];
  const fg = { plain: c.text, good: c.good, live: c.danger, gold: c.accent, dark: '#FFFFFF' }[tone];
  return (
    <View style={{ backgroundColor: bg, borderRadius: radius.sm, paddingHorizontal: 10, paddingVertical: 4 }}>
      <Text style={{ color: fg, fontWeight: '700', fontSize: 12 }}>{text}</Text>
    </View>
  );
}

/** A team's round badge: initials on its colour. */
export function TeamDot({ name, colour, size = 40, logoUrl }: { name: string; colour: string; size?: number; logoUrl?: string }) {
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? '')
    .join('');
  // Only a gallery-picked local logo or a built-in logo is ever shown: a remote URL
  // (e.g. from a spoofed snapshot) is treated as no logo, never fetched. A stored file
  // that is gone (a backup restored on another phone carries the URI, not the file)
  // falls back to the initials.
  const source = logoImageSource(logoUrl);
  const logoKey = typeof logoUrl === 'string' ? logoUrl : '';
  const [failedFor, setFailedFor] = useState<string | null>(null);
  const showLogo = !!source && failedFor !== logoKey;
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, overflow: 'hidden', backgroundColor: colour, alignItems: 'center', justifyContent: 'center' }}>
      {showLogo && source ? <Image source={source} onError={() => setFailedFor(logoKey)} style={{ width: size, height: size }} cachePolicy="memory-disk" contentFit="cover" /> : <Text style={{ color: readableOn(colour), fontWeight: '800', fontSize: size * 0.36 }}>{initials || '?'}</Text>}
    </View>
  );
}

/**
 * A tournament's logo at a fixed size — never a huge blank card: the real
 * image (gallery file or built-in id, via logoImageSource) cover-fills the
 * fixed box; no logo, a remote/spoofed URL, or a missing file falls back
 * to the gold trophy disc. One component for list card, detail header,
 * create preview and posters so no surface renders a blank box.
 */
export function TournamentLogo({ logoUrl, size = 54, round = true }: { logoUrl?: string | null; size?: number; round?: boolean }) {
  const source = logoImageSource(logoUrl ?? undefined);
  const logoKey = typeof logoUrl === 'string' ? logoUrl : '';
  const [failedFor, setFailedFor] = useState<string | null>(null);
  const showLogo = !!source && failedFor !== logoKey;
  return (
    <View style={{ width: size, height: size, borderRadius: round ? size / 2 : 12, overflow: 'hidden', backgroundColor: '#FFC93C', alignItems: 'center', justifyContent: 'center' }}>
      {showLogo && source ? (
        <Image source={source} onError={() => setFailedFor(logoKey)} style={{ width: size, height: size }} cachePolicy="memory-disk" contentFit="cover" />
      ) : (
        <Ionicons name="trophy" size={size * 0.5} color="#3A2A00" />
      )}
    </View>
  );
}

/** Pill tabs: Overview / Scorecard / Commentary. */
export function Segmented<T extends string>({ options, value, onChange, disabled }: { options: { value: T; label: string }[]; value: T; onChange: (v: T) => void; disabled?: boolean }) {
  const c = useColors();
  return (
    // One track with the choice lit inside it; labels always stay on one line.
    <View style={{ flexDirection: 'row', gap: 4, padding: 4, marginBottom: space(4), borderRadius: radius.pill, backgroundColor: c.surface2, borderWidth: 1, borderColor: c.line }}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <Pressable accessibilityLabel={o.label}
            key={o.value}
            accessibilityRole="tab"
            accessibilityState={{ selected: on, disabled: !!disabled }}
            disabled={disabled}
            onPress={() => onChange(o.value)}
            style={{ flex: 1, alignItems: 'center', justifyContent: 'center', paddingVertical: 9, paddingHorizontal: 4, borderRadius: radius.pill, backgroundColor: on ? c.primary : 'transparent', opacity: disabled ? 0.55 : 1 }}
          >
            <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7} style={{ color: on ? c.onPrimary : c.text, fontWeight: on ? '800' : '600', fontSize: 12 }}>
              {o.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** A section heading with an optional action on the right. */
export function Section({ title, action }: { title: string; action?: ReactNode }) {
  const c = useColors();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: space(7), marginBottom: space(3) }}>
      <Text style={{ color: c.text, fontWeight: '800', fontSize: 20, flex: 1 }}>{title}</Text>
      {action}
    </View>
  );
}

/** Waiting for something (a live link connecting): the same art as empty states, with a spinner. */
export function Loading({ title, text }: { title: string; text?: string }) {
  const c = useColors();
  return (
    <View style={{ alignItems: 'center', paddingVertical: space(12), paddingHorizontal: space(6), gap: space(3) }}>
      <Spot icon="access-point" />
      <ActivityIndicator color={c.primary} />
      <Text style={{ color: c.text, fontSize: 18, fontWeight: '700', textAlign: 'center' }}>{title}</Text>
      {text ? <Text style={{ color: c.muted, fontSize: 14, textAlign: 'center', lineHeight: 20 }}>{text}</Text> : null}
    </View>
  );
}
