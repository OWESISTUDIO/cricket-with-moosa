import { Ionicons } from '@expo/vector-icons';
import { useEffect, useMemo, useRef, useState } from 'react';
import { PanResponder, Pressable, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { markBack } from '@/ui/backClaim';
import { Text } from '@/ui/Text';
import { GRADE_KEYS, isNeutralGrade, resetGrade, type GradeValues } from './grade';

const NAVY = 'rgba(13,20,40,0.96)';
const GOLD = '#FFC93C';
const RED = '#D10F25';

type GradeKey = (typeof GRADE_KEYS)[number];

const TOOLS: { key: GradeKey; label: string; icon: keyof typeof Ionicons.glyphMap }[] = [
  { key: 'exposure', label: 'Exposure', icon: 'sunny-outline' },
  { key: 'brightness', label: 'Brightness', icon: 'sunny' },
  { key: 'highlights', label: 'Highlights', icon: 'flash-outline' },
  { key: 'shadows', label: 'Shadows', icon: 'moon-outline' },
  { key: 'contrast', label: 'Contrast', icon: 'contrast' },
  { key: 'saturation', label: 'Saturation', icon: 'color-palette-outline' },
  { key: 'warmth', label: 'Warmth', icon: 'thermometer-outline' },
];

/**
 * The one scale under the tool row: a bipolar -100..100 slider for whichever
 * tool is selected, filled from the centre tick out to the thumb.
 *
 * The drag math uses pageX against the track's measured window position —
 * NOT the PanResponder's locationX. locationX is relative to whichever child
 * the finger happens to be over (the thumb, the fill), so the old sliders
 * jumped whenever a drag started on the thumb and lurched as the finger
 * crossed child boundaries; that is why they "did not work properly". pageX
 * is stable for the whole drag, so the value tracks the finger exactly.
 */
/** Just the part of the track view the drag math needs (its window position). */
interface Measurable {
  measureInWindow: (cb: (x: number, y: number, w: number, h: number) => void) => void;
}

function GradeScale({ label, value, disabled, onChange }: { label: string; value: number; disabled: boolean; onChange: (v: number) => void }) {
  const trackRef = useRef<Measurable | null>(null);
  const frame = useRef({ x: 0, w: 0 });
  // The responder is created once and must survive the re-render every value
  // change causes, so it calls the latest onChange through a ref.
  const onChangeRef = useRef(onChange);
  const disabledRef = useRef(disabled);
  useEffect(() => {
    onChangeRef.current = onChange;
    disabledRef.current = disabled;
  }, [onChange, disabled]);
  const measure = () => {
    trackRef.current?.measureInWindow((x, _y, w) => {
      frame.current = { x, w };
    });
  };
  const apply = (pageX: number) => {
    // Locked: the scale is for looking at the value, not changing it. (The
    // studio refuses locked changes too — this just keeps the drag inert.)
    if (disabledRef.current) return;
    const { x, w } = frame.current;
    if (w <= 0) return;
    const fraction = Math.min(1, Math.max(0, (pageX - x) / w));
    onChangeRef.current(Math.round(fraction * 200 - 100));
  };
  // The handlers read only refs; the manual memoization is intentional — the
  // responder must be created once — and the compiler cannot preserve it because
  // the handlers legitimately close over refs.
  /* eslint-disable react-hooks/refs */
  const responder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderGrant: (e) => {
          measure();
          apply(e.nativeEvent.pageX);
        },
        onPanResponderMove: (e) => apply(e.nativeEvent.pageX),
      }),
    [],
  );
  /* eslint-enable react-hooks/refs */
  const fill = (value + 100) / 200;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, opacity: disabled ? 0.45 : 1 }}>
      <View
        accessibilityRole="adjustable"
        accessibilityLabel={`${label} slider`}
        accessibilityState={{ disabled }}
        accessibilityValue={{ min: -100, max: 100, now: value }}
        ref={(node) => {
          trackRef.current = node;
        }}
        {...responder.panHandlers}
        onLayout={measure}
        style={{ flex: 1, height: 40, justifyContent: 'center' }}
      >
        <View style={{ height: 4, borderRadius: 2, backgroundColor: 'rgba(255,255,255,0.25)' }} />
        {/* The gold fill runs from the centre (0, the picture as shot) to the thumb. */}
        <View
          style={{
            position: 'absolute',
            top: 18,
            height: 4,
            borderRadius: 2,
            backgroundColor: GOLD,
            left: value >= 0 ? '50%' : `${String(fill * 100)}%`,
            width: `${String(Math.abs(value) / 2)}%`,
          }}
        />
        {/* The centre tick: 0, the picture as shot. */}
        <View style={{ position: 'absolute', left: '50%', top: 12, width: 2, height: 16, marginLeft: -1, backgroundColor: 'rgba(255,255,255,0.45)', borderRadius: 1 }} />
        <View
          style={{
            position: 'absolute',
            left: `${String(fill * 100)}%`,
            top: 20,
            width: 24,
            height: 24,
            marginLeft: -12,
            marginTop: -12,
            borderRadius: 12,
            backgroundColor: '#FFF',
            borderWidth: 2,
            borderColor: GOLD,
          }}
        />
      </View>
      <Text style={{ color: value === 0 ? 'rgba(255,255,255,0.6)' : '#FFF', fontWeight: '800', fontSize: 14, width: 40, textAlign: 'right' }}>
        {value > 0 ? `+${String(value)}` : String(value)}
      </Text>
    </View>
  );
}

/**
 * The Adjust panel, Google Photos style (FAISAL, 2026-12-07): a horizontal row
 * of tools — icon with its label UNDER it — and ONE scale below for the tool
 * tapped, dragged sideways. While it is open it is the ONLY control on the
 * camera screen — the studio hides every rail, bar and pill behind the
 * `adjustOpen` flag and shows the clean picture above this panel, so nothing
 * distracts while grading. Closing it (the cross) brings every control back
 * exactly as it was; nothing about the stream changes either way.
 *
 * The Lock pill (FAISAL, 2026-12-12) freezes every adjustment: while locked the
 * scale is dimmed and inert and Reset is disabled too — a locked look can only
 * change after a deliberate unlock. Tools can still be tapped to SEE each value.
 * The lock persists (see grade.ts), so it survives closing the panel and the app.
 */
export function AdjustPanel({
  grade,
  locked,
  onChange,
  onToggleLock,
  onClose,
}: {
  grade: GradeValues;
  locked: boolean;
  onChange: (grade: GradeValues) => void;
  onToggleLock: () => void;
  onClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  const [selected, setSelected] = useState<GradeKey>('exposure');
  const tool = TOOLS.find((t) => t.key === selected) ?? TOOLS[0];
  return (
    <View
      style={{
        position: 'absolute',
        left: 0,
        right: 0,
        bottom: 0,
        backgroundColor: NAVY,
        borderTopLeftRadius: 22,
        borderTopRightRadius: 22,
        borderTopWidth: 1,
        borderColor: 'rgba(255,255,255,0.18)',
        paddingTop: 12,
        paddingHorizontal: 18,
        paddingBottom: insets.bottom + 14,
        paddingLeft: insets.left + 18,
        paddingRight: insets.right + 18,
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 6 }}>
        <Ionicons name="options" size={19} color={GOLD} />
        <Text style={{ color: '#FFF', fontWeight: '800', fontSize: 16, flex: 1, marginLeft: 8 }}>Adjust</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={locked ? 'Unlock adjustments' : 'Lock adjustments'}
          accessibilityState={{ selected: locked }}
          onPress={onToggleLock}
          style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999, backgroundColor: locked ? GOLD : 'rgba(255,255,255,0.14)', opacity: pressed ? 0.7 : 1, marginRight: 10 })}
        >
          <Ionicons name={locked ? 'lock-closed' : 'lock-open-outline'} size={14} color={locked ? '#111' : '#FFF'} />
          <Text style={{ color: locked ? '#111' : '#FFF', fontWeight: '800', fontSize: 12 }}>{locked ? 'Locked' : 'Lock'}</Text>
        </Pressable>
        {!isNeutralGrade(grade) ? (
          <Pressable
            accessibilityLabel="Reset adjustments"
            accessibilityState={{ disabled: locked }}
            disabled={locked}
            onPress={() => onChange(resetGrade(grade, locked))}
            style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999, backgroundColor: 'rgba(255,255,255,0.14)', opacity: locked ? 0.35 : pressed ? 0.7 : 1, marginRight: 10 })}
          >
            <Ionicons name="refresh" size={14} color="#FFF" />
            <Text style={{ color: '#FFF', fontWeight: '800', fontSize: 12 }}>Reset</Text>
          </Pressable>
        ) : null}
        <Pressable
          accessibilityLabel="Close adjust"
          onPress={() => { markBack(); onClose(); }}
          hitSlop={8}
          style={({ pressed }) => ({ width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center', backgroundColor: RED, opacity: pressed ? 0.7 : 1 })}
        >
          <Ionicons name="close" size={19} color="#FFF" />
        </Pressable>
      </View>
      {/* The tool row: icon, label under it; gold for the one being adjusted,
          a small gold dot on any tool whose value is off neutral. Seven tools
          now, so the row scrolls sideways on a narrow phone instead of
          squeezing labels until they truncate; on a wide screen they spread
          evenly across the panel. Tapping a tool while locked only shows its
          value on the (inert) scale — it changes nothing. */}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ flexGrow: 1 }}>
        {TOOLS.map((t) => {
          const active = t.key === selected;
          const colour = active ? GOLD : 'rgba(255,255,255,0.75)';
          return (
            <Pressable
              key={t.key}
              accessibilityRole="button"
              accessibilityLabel={t.label}
              accessibilityState={{ selected: active }}
              onPress={() => setSelected(t.key)}
              style={({ pressed }) => ({ flex: 1, minWidth: 68, alignItems: 'center', paddingTop: 8, paddingBottom: 6, opacity: pressed ? 0.7 : 1 })}
            >
              <View>
                <Ionicons name={t.icon} size={25} color={colour} />
                {grade[t.key] !== 0 ? (
                  <View style={{ position: 'absolute', top: -3, right: -6, width: 7, height: 7, borderRadius: 4, backgroundColor: GOLD }} />
                ) : null}
              </View>
              <Text numberOfLines={1} style={{ color: colour, fontWeight: active ? '800' : '600', fontSize: 11, marginTop: 5 }}>{t.label}</Text>
              <View style={{ marginTop: 5, height: 3, width: 26, borderRadius: 2, backgroundColor: active ? GOLD : 'transparent' }} />
            </Pressable>
          );
        })}
      </ScrollView>
      {/* The one scale, for the selected tool only. Keyed by tool (and lock) so
          each tool starts its drag from its own value, not the previous tool's,
          and locking remounts it inert. */}
      <GradeScale
        key={`${tool.key}-${locked ? 'locked' : 'open'}`}
        label={tool.label}
        value={grade[tool.key]}
        disabled={locked}
        onChange={(v) => onChange({ ...grade, [tool.key]: v })}
      />
    </View>
  );
}
