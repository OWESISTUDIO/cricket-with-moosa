import { View } from 'react-native';
import { Text } from '@/ui/Text';
import { radius, space, useColors } from '@/ui/tokens';

/** In a browser the owner cannot use the phone's accounts: the camera phone uses its own way. */
export function OwnerLivePanel(_props: { matchId: string; sections?: boolean }) {
  const c = useColors();
  return (
    <View style={{ borderWidth: 1, borderColor: c.line, borderRadius: radius.lg, padding: space(4), gap: 6 }}>
      <Text style={{ fontWeight: '800', fontSize: 16 }}>Camera phone live</Text>
      <Text style={{ color: c.muted, fontSize: 13 }}>
        Camera phone aap ke YouTube/Facebook par tabhi live kar sakta hai jab yeh match phone ki app mein bana ho (account wahin judta hai). Browser se banaye match mein &ldquo;Live + Scoring&rdquo; chunein aur camera wale phone par khud match banayein.
      </Text>
    </View>
  );
}
