import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useRef, useState } from 'react';
import { Modal, PanResponder, Pressable, View, type LayoutChangeEvent } from 'react-native';
import { readableOn } from '@/design/themes';
import { markBack } from './backClaim';
import { OpenAbsorb } from './Sheet';
import { Text, TextInput } from './Text';
import { radius, space, useColors } from './tokens';

/** HSL (h 0–360, s and l 0–1) to #RRGGBB. */
export function hslToHex(h: number, s: number, l: number): string {
  const k = (n: number) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  const to = (x: number) => Math.round(x * 255).toString(16).padStart(2, '0');
  return `#${to(f(0))}${to(f(8))}${to(f(4))}`.toUpperCase();
}

/** #RRGGBB to HSL, so a typed or chosen colour puts the sliders in the right place. */
export function hexToHsl(hex: string): [number, number, number] | null {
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

const HUES = ['#FF0000', '#FFFF00', '#00FF00', '#00FFFF', '#0000FF', '#FF00FF', '#FF0000'];

/** A bar you tap or drag along; reports 0..1. */
function Slider({ colors, value, onChange }: { colors: string[]; value: number; onChange: (v: number) => void }) {
  const width = useRef(1);
  const set = (x: number) => onChange(Math.max(0, Math.min(1, x / width.current)));
  // Created once, like useRef(PanResponder.create(...)).current — but as state so the render
  // never reads a ref; the handlers still only run on touch.
  // eslint-disable-next-line react-hooks/refs -- width.current is read only inside the PanResponder grant/move callbacks (user touch), never during render.
  const [pan] = useState(() =>
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderGrant: (e) => set(e.nativeEvent.locationX),
      onPanResponderMove: (e) => set(e.nativeEvent.locationX),
    }),
  );
  return (
    <View
      onLayout={(e: LayoutChangeEvent) => (width.current = e.nativeEvent.layout.width)}
      {...pan.panHandlers}
      style={{ height: 36, borderRadius: 18, justifyContent: 'center' }}
    >
      <LinearGradient pointerEvents="none" colors={colors as [string, string, ...string[]]} start={{ x: 0, y: 0.5 }} end={{ x: 1, y: 0.5 }} style={{ height: 28, borderRadius: 14 }} />
      <View
        pointerEvents="none"
        style={{
          position: 'absolute',
          left: `${String(value * 100)}%`,
          marginLeft: -16,
          width: 32,
          height: 32,
          borderRadius: 16,
          borderWidth: 4,
          borderColor: '#FFFFFF',
          shadowColor: '#000',
          shadowOpacity: 0.3,
          shadowRadius: 4,
          elevation: 4,
        }}
      />
    </View>
  );
}

/**
 * Team colour: a row of ready colours plus "your own" — a hue bar, a shade bar and a hex box,
 * with a live sample. Any colour works; text on it is picked for contrast elsewhere.
 */
export function ColorPicker({ value, presets, onChange }: { value: string; presets: string[]; onChange: (hex: string) => void }) {
  const c = useColors();
  const [open, setOpen] = useState(false);
  const [hsl, setHsl] = useState<[number, number, number]>(() => hexToHsl(value) ?? [0, 0.8, 0.5]);
  const [hex, setHex] = useState(value);
  // When the picker opens (or the colour changes while it is open), put the sliders and the
  // hex box on that colour. Adjusted while rendering on the open/value change, so no effect
  // has to set state after the fact.
  const [prev, setPrev] = useState({ open, value });
  if (prev.open !== open || prev.value !== value) {
    setPrev({ open, value });
    if (open) {
      setHsl(hexToHsl(value) ?? [0, 0.8, 0.5]);
      setHex(value);
    }
  }
  const current = hslToHex(hsl[0], Math.max(hsl[1], 0.55), hsl[2]);
  const custom = !presets.includes(value.toUpperCase()) && !presets.includes(value);

  return (
    <>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
        {presets.map((col) => {
          const on = col.toUpperCase() === value.toUpperCase();
          return (
            <Pressable
              key={col}
              accessibilityLabel={`Rang ${col}`}
              onPress={() => onChange(col)}
              style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: col, alignItems: 'center', justifyContent: 'center', borderWidth: on ? 3 : 0, borderColor: c.surface, shadowColor: col, shadowOpacity: on ? 0.6 : 0, shadowRadius: 6, elevation: on ? 4 : 0 }}
            >
              {on ? <Ionicons name="checkmark" size={18} color={readableOn(col)} /> : null}
            </Pressable>
          );
        })}
        <Pressable accessibilityLabel="Apna rang" onPress={() => setOpen(true)} style={{ width: 36, height: 36, borderRadius: 18, overflow: 'hidden', alignItems: 'center', justifyContent: 'center', borderWidth: custom ? 3 : 0, borderColor: c.surface }}>
          <LinearGradient colors={['#FF3B3B', '#FFD23B', '#3BFF7C', '#3BB0FF', '#B03BFF']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={{ position: 'absolute', top: 0, bottom: 0, left: 0, right: 0 }} />
          {custom ? <View style={{ width: 18, height: 18, borderRadius: 9, backgroundColor: value, borderWidth: 2, borderColor: '#FFF' }} /> : <Ionicons name="add" size={20} color="#FFFFFF" />}
        </Pressable>
      </View>

      <Modal visible={open} transparent animationType="fade" onRequestClose={() => { markBack(); setOpen(false); }}>
        <View pointerEvents={open ? 'auto' : 'none'} style={{ flex: 1, backgroundColor: 'rgba(10,10,12,0.6)', justifyContent: 'center', alignItems: 'center', padding: space(5) }}>
          <View style={{ width: '100%', maxWidth: 420, backgroundColor: c.surface, borderRadius: radius.xl, padding: space(5), gap: space(4) }}>
            <Text style={{ fontWeight: '800', fontSize: 20 }}>Pick a colour</Text>
            <View style={{ height: 70, borderRadius: radius.lg, backgroundColor: current, alignItems: 'center', justifyContent: 'center' }}>
              <Text style={{ color: readableOn(current), fontWeight: '800', fontSize: 18, letterSpacing: 1 }}>TEAM · {current}</Text>
            </View>
            <View>
              <Text style={{ color: c.muted, fontWeight: '600', marginBottom: 6 }}>Rang</Text>
              <Slider colors={HUES} value={hsl[0] / 360} onChange={(v) => setHsl((x) => [v * 360, x[1], x[2]])} />
            </View>
            <View>
              <Text style={{ color: c.muted, fontWeight: '600', marginBottom: 6 }}>Gehra / halka</Text>
              <Slider
                colors={[hslToHex(hsl[0], 0.85, 0.12), hslToHex(hsl[0], 0.85, 0.5), hslToHex(hsl[0], 0.85, 0.85)]}
                value={(hsl[2] - 0.12) / 0.73}
                onChange={(v) => setHsl((x) => [x[0], x[1], 0.12 + v * 0.73])}
              />
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <Text style={{ color: c.muted, fontWeight: '600' }}>Hex</Text>
              <TextInput
                value={hex}
                autoCapitalize="characters"
                maxLength={7}
                onChangeText={(t) => {
                  setHex(t);
                  const parsed = hexToHsl(t);
                  if (parsed) setHsl(parsed);
                }}
                style={{ flex: 1, borderWidth: 1, borderColor: c.line, borderRadius: radius.md, paddingHorizontal: 12, paddingVertical: 10, color: c.text, fontSize: 15 }}
              />
            </View>
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <Pressable accessibilityRole="button" accessibilityLabel="Cancel" onPress={() => { markBack(); setOpen(false); }} style={{ flex: 1, paddingVertical: 14, borderRadius: radius.pill, backgroundColor: c.surface2, alignItems: 'center' }}>
                <Text style={{ fontWeight: '700' }}>Cancel</Text>
              </Pressable>
              <Pressable accessibilityRole="button" accessibilityLabel="Use this colour"
                onPress={() => {
                  onChange(current);
                  markBack();
                  setOpen(false);
                }}
                style={{ flex: 1, paddingVertical: 14, borderRadius: radius.pill, backgroundColor: c.primary, alignItems: 'center' }}
              >
                <Text style={{ color: c.onPrimary, fontWeight: '700' }}>Yeh rang</Text>
              </Pressable>
            </View>
          </View>
          <OpenAbsorb open={open} />
        </View>
      </Modal>
    </>
  );
}
