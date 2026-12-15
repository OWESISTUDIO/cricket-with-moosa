import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useRef } from 'react';
import { Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';
import { RedBallMark } from '@/ui/BrandMark';
import { Text } from '@/ui/Text';
import { space } from '@/ui/tokens';

const GOLD = '#FFC93C';
const NAVY = '#101B3A';

/**
 * The navy brand header (same measurements as the Gemini header crop:
 * ~134dp tall, ball ~38dp, CRICKET cap ~21dp, gear ~34dp, bottom edge sagging ~9dp
 * in a gentle arc). It belongs to the HOME screen only (FAISAL's ruling) — every
 * other screen carries its own small title/back row instead. The gear goes to
 * Settings; keeping it here, on Home alone, is also what stops Settings from
 * stacking on itself (its screen used to carry this header, gear and all).
 */
export function AppHeader() {
  const insets = useSafeAreaInsets();
  // Gear double tap pushed Settings twice (33C).
  const gearAtRef = useRef(0);
  return (
    // Navy extends up behind the status bar (negative top margin eats the safe-area
    // inset too) so the light status icons sit on navy and stay readable — before,
    // the header started below the bar and light icons vanished on the pale page.
    <View style={{ marginHorizontal: -space(5), marginTop: -space(5) - insets.top, backgroundColor: NAVY, paddingHorizontal: space(5), paddingTop: 32 + insets.top, paddingBottom: 22, flexDirection: 'row', alignItems: 'center', gap: 14 }}>
      <RedBallMark width={82} height={48} />
      <View style={{ flex: 1 }}>
        <Text style={{ color: '#FFF', fontWeight: '800', fontSize: 30, letterSpacing: 0.5, lineHeight: 31 }}>CRICKET</Text>
        <Text style={{ color: '#FFF', fontWeight: '800', fontSize: 27, lineHeight: 28 }}>
          with <Text style={{ color: GOLD, fontWeight: '800' }}>MOOSA</Text>
        </Text>
      </View>
      <Pressable accessibilityRole="button" accessibilityLabel="Settings" hitSlop={10} onPress={() => { if (Date.now() - gearAtRef.current < 1000) return; gearAtRef.current = Date.now(); router.push('/settings'); }} style={{ padding: 4 }}>
        <Ionicons name="settings-outline" size={34} color="#FFF" />
      </Pressable>
      {/* Bottom-edge curve: the design's navy edge dips down mid-header. */}
      <View style={{ position: 'absolute', left: 0, right: 0, bottom: -12, height: 12 }}>
        <Svg width="100%" height={12} viewBox="0 0 390 12" preserveAspectRatio="none">
          <Path d="M0 0 H390 V1 C 300 3.5, 220 10.5, 155 11 C 95 11.5, 40 9.5, 0 6 Z" fill={NAVY} />
        </Svg>
      </View>
    </View>
  );
}
