import { Alert , Pressable, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Stack, router } from 'expo-router';
import { useRef } from 'react';
import { Text } from '@/ui/Text';
import { setRole, useRole } from '@/store/role';
import { Screen } from '@/ui/kit';
import { markBack } from '@/ui/backClaim';
import { radius, space, useColors } from '@/ui/tokens';

/**
 * "Choose your role" (phase 8): asked once on first launch, and reachable
 * again from Settings. Match Organizer keeps the full app exactly as it
 * was; Just Watching switches to the read-only viewer mode. Plain English,
 * two big cards — FAISAL's wording, kept verbatim.
 */
export default function RoleChoice() {
  const c = useColors();
  const { role } = useRole();
  // First tap wins: tapping Organizer then Viewer fast raced two
  // setRole writes and two router.replace calls.
  const pickingRef = useRef(false);
  const pick = async (r: 'organizer' | 'viewer') => {
    if (pickingRef.current) return;
    pickingRef.current = true;
    try {
      await setRole(r);
    } catch {
      // A failed save used to leave the claim held for good: both cards
      // dead, no way off this screen but killing the app.
      Alert.alert('Role active for this session only','Storage unavailable. Retry or continue.',[{text:'Retry selection'},{text:'Continue',onPress:()=>router.replace('/')}]);
      pickingRef.current = false;
      return;
    }
    markBack(); // 35C: replace fallthrough to Back underneath
    router.replace('/');
  };
  const card = (r: 'organizer' | 'viewer', icon: keyof typeof Ionicons.glyphMap, title: string, sub: string) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      onPress={() => void pick(r)}
      style={({ pressed }) => ({
        backgroundColor: c.surface,
        borderWidth: 2,
        borderColor: role === r ? c.primary : c.line,
        borderRadius: radius.lg,
        padding: space(5),
        gap: space(2),
        opacity: pressed ? 0.85 : 1,
      })}
    >
      <View style={{ width: 52, height: 52, borderRadius: 26, backgroundColor: r === 'organizer' ? '#101B3A' : '#D62828', alignItems: 'center', justifyContent: 'center' }}>
        <Ionicons name={icon} size={26} color="#FFF" />
      </View>
      <Text style={{ color: c.text, fontSize: 21, fontWeight: '900' }}>{title}</Text>
      <Text style={{ color: c.muted, fontSize: 14.5 }}>{sub}</Text>
      {role === r ? <Text style={{ color: c.primary, fontWeight: '800', fontSize: 12.5 }}>YOUR ROLE NOW</Text> : null}
    </Pressable>
  );

  return (
    <Screen>
      <Stack.Screen options={{ headerShown: false }} />
      <View style={{ marginTop: space(8), gap: space(2), marginBottom: space(6) }}>
        <Text style={{ color: c.text, fontSize: 30, fontWeight: '900', letterSpacing: -0.4 }}>Choose your role</Text>
        <Text style={{ color: c.muted, fontSize: 15 }}>You can change this later in Settings.</Text>
      </View>
      <View style={{ gap: space(4) }}>
        {card('organizer', 'trophy', 'Match Organizer', 'Organize matches or use Join Match as an invited scorer or camera operator')}
        {card('viewer', 'eye', 'Just Watching', 'Watch live matches and follow my team')}
      </View>
    </Screen>
  );
}
