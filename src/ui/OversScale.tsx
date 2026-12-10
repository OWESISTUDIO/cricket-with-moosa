import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useMemo, useRef, useState } from 'react';
import { PanResponder, Pressable, View } from 'react-native';
import { MAX_OVERS, MIN_OVERS, clampOvers, oversFromPosition, positionForOvers } from '@/engine/oversScale';
import { Text } from '@/ui/Text';
import { radius, useColors } from '@/ui/tokens';

const NAVY = '#101B3A';
const GOLD = '#C9A227';
/** Room left at both ends of the band so the knob and end labels stay inside it. */
const INSET = 15;
const BUBBLE_TOP = 0;
const BAND_TOP = 26;
const BAND_H = 58;
const KNOB = 28;
/** Groove centre, band-relative — the knob rides on it, straddling the band's lower edge. */
const GROOVE_CY = 47;

/**
 * The custom-overs picker (Create Match wizard, step 2): a tape measure the
 * scorer slides instead of typing a number. A warm band with engraved navy
 * ticks — one per over, taller with numbers every 5, emphasised every 10 — a
 * red hairline on the value, a navy bubble riding above, and a chunky thumb
 * knob in a groove under the band. − / + steppers flank it for fine control.
 * No text input anywhere. `onChange` is captured by the pan handlers created
 * once below, so it must be a stable setter — the wizard passes its setState.
 */
export function OversScale({ value, onChange, onDragChange }: { value: number; onChange: (overs: number) => void; onDragChange?: (dragging: boolean) => void }) {
  const c = useColors();
  const [width, setWidth] = useState(0);
  const [dragging, setDragging] = useState(false);
  const widthRef = useRef(1);
  const set = (x: number) => onChange(oversFromPosition(x, widthRef.current, INSET));
  // Created once, like useRef(PanResponder.create(...)).current — but as state so the render
  // never reads a ref; the handlers still only run on touch.
  // eslint-disable-next-line react-hooks/refs -- widthRef.current is read only inside the PanResponder grant/move callbacks (user touch), never during render.
  const [pan] = useState(() =>
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderGrant: (e) => {
        setDragging(true);
        onDragChange?.(true);
        set(e.nativeEvent.locationX);
      },
      onPanResponderMove: (e) => set(e.nativeEvent.locationX),
      onPanResponderRelease: () => {
        setDragging(false);
        onDragChange?.(false);
      },
      onPanResponderTerminate: () => {
        setDragging(false);
        onDragChange?.(false);
      },
      onPanResponderTerminationRequest: () => false,
      onShouldBlockNativeResponder: () => true,
    }),
  );

  const ticks = useMemo(() => {
    if (!(width > 0)) return null;
    const out = [];
    for (let v = MIN_OVERS; v <= MAX_OVERS; v++) {
      const five = v % 5 === 0;
      const ten = v % 10 === 0;
      const x = positionForOvers(v, width, INSET);
      const w = ten ? 2 : five ? 1.5 : 1;
      out.push(
        <View
          key={`t${String(v)}`}
          style={{
            position: 'absolute',
            left: x - w / 2,
            top: 0,
            width: w,
            height: ten ? 19 : five ? 14 : 8,
            backgroundColor: ten ? `${NAVY}D9` : five ? `${NAVY}8C` : `${NAVY}42`,
          }}
        />,
      );
      if (five) {
        // Centred on its tick, clamped inside the band — with the inset the
        // end labels (5, 50) now clear their neighbours instead of merging.
        const labelLeft = Math.min(Math.max(x - 14, 0), width - 28);
        const on = v === value;
        out.push(
          <Text
            key={`n${String(v)}`}
            style={{
              position: 'absolute',
              left: labelLeft,
              top: 22,
              width: 28,
              textAlign: 'center',
              fontSize: ten ? 11.5 : 10.5,
              lineHeight: 13,
              fontWeight: on || ten ? '900' : '700',
              color: on ? c.primary : ten ? NAVY : `${NAVY}C2`,
            }}
          >
            {String(v)}
          </Text>,
        );
      }
    }
    return out;
  }, [width, value, c]);

  const needleX = positionForOvers(value, width, INSET);
  const step = (d: number) => onChange(clampOvers(value + d));
  const stepper = (d: number, label: string, icon: 'remove' | 'add', dim: boolean) => (
    <View style={{ paddingTop: 34 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        onPress={() => step(d)}
        style={({ pressed }) => ({
          width: 42,
          height: 42,
          borderRadius: 21,
          backgroundColor: NAVY,
          alignItems: 'center',
          justifyContent: 'center',
          shadowColor: NAVY,
          shadowOpacity: 0.22,
          shadowRadius: 4,
          shadowOffset: { width: 0, height: 2 },
          elevation: 2,
          opacity: dim ? 0.28 : pressed ? 0.75 : 1,
        })}
      >
        <Ionicons name={icon} size={20} color="#FFF" />
      </Pressable>
    </View>
  );

  return (
    <View style={{ backgroundColor: c.surface, borderWidth: 1, borderColor: c.line, borderRadius: radius.lg, paddingHorizontal: 14, paddingVertical: 12, gap: 10 }}>
      {/* Readout: the big number, OVERS in small caps, one gold rule. */}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <Text style={{ fontSize: 36, lineHeight: 38, fontWeight: '900', color: NAVY }}>{String(value)}</Text>
        <View>
          <Text style={{ fontSize: 11.5, fontWeight: '800', letterSpacing: 2.4, color: NAVY }}>OVERS</Text>
          <View style={{ width: 22, height: 3, borderRadius: 2, backgroundColor: GOLD, marginTop: 4 }} />
        </View>
      </View>

      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 10 }}>
        {stepper(-1, 'One over less', 'remove', value <= MIN_OVERS)}

        <View
          accessibilityRole="adjustable"
          accessibilityLabel="Overs scale"
          accessibilityValue={{ min: MIN_OVERS, max: MAX_OVERS, now: value }}
          accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
          onAccessibilityAction={(e) => step(e.nativeEvent.actionName === 'increment' ? 1 : -1)}
          onLayout={(e) => {
            widthRef.current = e.nativeEvent.layout.width;
            setWidth(e.nativeEvent.layout.width);
          }}
          {...pan.panHandlers}
          style={{ flex: 1, height: 90, position: 'relative' }}
        >
          {width > 0 ? (
            <>
              {/* The value bubble, riding above the band; its tail stays on the value. */}
              <View
                pointerEvents="none"
                style={{
                  position: 'absolute',
                  top: 19,
                  left: Math.min(Math.max(needleX - 4, 2), width - 10),
                  width: 8,
                  height: 8,
                  borderRadius: 1.5,
                  backgroundColor: NAVY,
                  transform: [{ rotate: '45deg' }],
                }}
              />
              <View
                pointerEvents="none"
                style={{
                  position: 'absolute',
                  top: BUBBLE_TOP,
                  left: Math.min(Math.max(needleX - 20, 0), Math.max(0, width - 40)),
                  minWidth: 40,
                  height: 23,
                  borderRadius: 12,
                  paddingHorizontal: 10,
                  backgroundColor: NAVY,
                  alignItems: 'center',
                  justifyContent: 'center',
                  shadowColor: NAVY,
                  shadowOpacity: 0.25,
                  shadowRadius: 4,
                  shadowOffset: { width: 0, height: 2 },
                  elevation: 3,
                  transform: [{ scale: dragging ? 1.14 : 1 }],
                }}
              >
                <Text style={{ fontSize: 13, fontWeight: '800', color: '#FFF' }}>{String(value)}</Text>
              </View>
            </>
          ) : null}

          {/* The band: warm gradient, engraved ticks, the groove along its foot. */}
          <View pointerEvents="none" style={{ marginTop: BAND_TOP, height: BAND_H, borderRadius: radius.md, borderWidth: 1, borderColor: '#E2D5B2', overflow: 'hidden', position: 'relative' }}>
            <LinearGradient colors={['#FDF9EE', '#F4EDD5']} start={{ x: 0, y: 0 }} end={{ x: 0, y: 1 }} style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }} />
            <View style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 1, backgroundColor: 'rgba(255,255,255,0.85)' }} />
            <View style={{ position: 'absolute', bottom: 0, left: 0, right: 0, height: 9, backgroundColor: 'rgba(146,124,58,0.08)' }} />
            {/* The groove the knob rides in. */}
            <View style={{ position: 'absolute', top: GROOVE_CY - 3, left: 8, right: 8, height: 6, borderRadius: 3, backgroundColor: '#DECF9F', overflow: 'hidden' }}>
              <View style={{ height: 2, backgroundColor: 'rgba(122,100,44,0.32)' }} />
              <View style={{ position: 'absolute', bottom: 0, left: 0, right: 0, height: 1, backgroundColor: 'rgba(255,255,255,0.6)' }} />
            </View>
            {width > 0 ? (
              <View style={{ position: 'absolute', left: needleX - 1.25, top: 0, width: 2.5, height: GROOVE_CY - 6, borderRadius: 1.5, backgroundColor: c.primary }} />
            ) : null}
            {ticks}
          </View>

          {/* The thumb knob: navy, gripped, seated on the groove, straddling the band's edge. */}
          {width > 0 ? (
            <View
              pointerEvents="none"
              style={{
                position: 'absolute',
                top: BAND_TOP + GROOVE_CY - KNOB / 2,
                left: needleX - KNOB / 2,
                width: KNOB,
                height: KNOB,
                borderRadius: KNOB / 2,
                backgroundColor: NAVY,
                borderWidth: 1,
                borderColor: 'rgba(255,255,255,0.16)',
                shadowColor: NAVY,
                shadowOpacity: dragging ? 0.34 : 0.24,
                shadowRadius: dragging ? 7 : 5,
                shadowOffset: { width: 0, height: 2 },
                elevation: 4,
                transform: [{ scale: dragging ? 1.07 : 1 }],
              }}
            >
              <View style={{ position: 'absolute', top: 3, left: 6, right: 6, height: 9, borderRadius: 6, backgroundColor: 'rgba(255,255,255,0.20)' }} />
            </View>
          ) : null}
        </View>

        {stepper(1, 'One over more', 'add', value >= MAX_OVERS)}
      </View>
    </View>
  );
}
