import { useEffect } from 'react';
import { Pressable, View } from 'react-native';
import { Text } from '@/ui/Text';
import { formatSpeed } from '@/engine/ballSpeed';
import {
  clearAutoSpeed,
  loadAutoSpeedSetting,
  setAutoSpeedEnabled,
  useAutoSpeed,
  useAutoSpeedEnabled,
} from '@/live/autoSpeed';
import { radius, space, useColors } from '@/ui/tokens';

/**
 * Ball speed for the scorer — automatic only (FAISAL's ruling, 2026-12-07:
 * the manual Release/Bat taps are gone). The camera phone measures each
 * delivery off its replay while it plays: a high-confidence speed attaches to
 * the next ball on its own; a medium one is shown here for the scorer to tap
 * Use; when the detector is unsure it says so and the ball simply goes
 * unmeasured. The switch turns the measuring off for low-end phones —
 * sampling frames costs CPU while a replay plays — and it is persisted.
 *
 * Shown only in the camera studio's scoring sheet (FAISAL, 2026-12-08):
 * ScoringPanel renders this panel only when the studio passes cameraOpen —
 * scoring without a camera (the plain scoring screen, a remote phone) never
 * sees the option, because nothing there can measure a ball.
 *
 * The number is always an estimate (see src/engine/ballSpeed.ts): the pitch
 * is a known 22 yards, but the timing comes from motion detection.
 */
export function SpeedTimer({ onMeasured, context }: { onMeasured: (speedKmh: number) => void; context: string }) {
  const c = useColors();
  const auto = useAutoSpeed();
  const autoOn = useAutoSpeedEnabled();

  useEffect(() => {
    void loadAutoSpeedSetting();
  }, []);

  // High-confidence auto speeds attach to the next ball in ScoringPanel's send;
  // this panel only shows them. A medium one waits here for the scorer to tap
  // Use; anything else is shown, not applied.

  const useAutoSuggestion = () => {
    // 44C: a suggestion measured for another delivery/match is not
    // this ball's — tapping Use after a remote ball used to arm it
    // for the following delivery (see autoSpeed.ts context).
    if (auto.status !== 'measured' || auto.context !== context) return;
    onMeasured(auto.speedKmh);
    clearAutoSpeed();
  };

  const showAutoHigh = autoOn && auto.status === 'measured' && auto.context === context && auto.confidence === 'high';
  const showAutoMedium = autoOn && auto.status === 'measured' && auto.context === context && auto.confidence === 'medium';
  // 45C: failed/measuring belong to a delivery too — another match's
  // (or an earlier ball's) line must not read as this ball's.
  const showAutoFailed = autoOn && auto.status === 'failed' && auto.context === context;
  const showAutoMeasuring = autoOn && auto.status === 'measuring' && auto.context === context;

  return (
    <View style={{ backgroundColor: c.surface2, borderRadius: radius.md, padding: space(3), gap: space(2) }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space(2) }}>
        <Text style={{ fontWeight: '800', flex: 1 }}>Ball speed · estimated</Text>
        <Text style={{ color: c.muted, fontSize: 12, fontWeight: '700' }}>AUTO</Text>
      </View>
      {showAutoMeasuring ? (
        <Text style={{ color: c.muted, fontSize: 12 }}>Auto measuring the last ball from the replay…</Text>
      ) : null}
      {showAutoHigh ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space(2) }}>
          <Text style={{ flex: 1, fontWeight: '800', fontSize: 16 }}>Auto: {formatSpeed(auto.speedKmh)}</Text>
          <Text style={{ color: c.muted, fontSize: 12 }}>high confidence · goes on the next ball</Text>
          <Pressable accessibilityRole="button" onPress={clearAutoSpeed}>
            <Text style={{ color: c.primary, fontWeight: '700' }}>Clear</Text>
          </Pressable>
        </View>
      ) : null}
      {showAutoMedium ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space(2) }}>
          <Text style={{ flex: 1, fontSize: 13 }}>
            Auto thinks {formatSpeed(auto.speedKmh)} — tap Use to put it on the next ball.
          </Text>
          <Pressable
            accessibilityRole="button"
            onPress={useAutoSuggestion}
            style={{ paddingHorizontal: 12, paddingVertical: 6, borderRadius: radius.pill, backgroundColor: c.primary }}
          >
            <Text style={{ fontSize: 12, fontWeight: '800', color: '#FFFFFF' }}>Use</Text>
          </Pressable>
          <Pressable accessibilityRole="button" onPress={clearAutoSpeed}>
            <Text style={{ color: c.primary, fontWeight: '700', fontSize: 12 }}>Dismiss</Text>
          </Pressable>
        </View>
      ) : null}
      {showAutoFailed ? (
        <Text style={{ color: c.muted, fontSize: 12 }}>Auto couldn&apos;t measure this ball.</Text>
      ) : null}
      {!showAutoMeasuring && !showAutoHigh && !showAutoMedium && !showAutoFailed ? (
        <Text style={{ color: c.muted, fontSize: 12 }}>
          {autoOn
            ? 'The camera phone measures each ball from its replay — nothing to tap here.'
            : 'Auto speed is off. Turn it on and the camera phone measures each ball from its replay.'}
        </Text>
      ) : null}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space(2) }}>
        <Text style={{ flex: 1, color: c.muted, fontSize: 12 }}>
          Auto speed {autoOn ? 'on' : 'off'} — the app measures each ball from the replay. Turn it off on low-end phones.
        </Text>
        <Pressable
          accessibilityRole="switch"
          accessibilityState={{ checked: autoOn }}
          onPress={() => { void setAutoSpeedEnabled(!autoOn); }}
          style={{ paddingHorizontal: 12, paddingVertical: 6, borderRadius: radius.pill, backgroundColor: autoOn ? c.primary : c.surface, borderWidth: 1, borderColor: c.line }}
        >
          <Text style={{ fontSize: 12, fontWeight: '800', color: autoOn ? '#FFFFFF' : c.text }}>{autoOn ? 'Auto on' : 'Auto off'}</Text>
        </Pressable>
      </View>
    </View>
  );
}
