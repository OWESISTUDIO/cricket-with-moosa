import { Ionicons } from '@expo/vector-icons';
import { Stack, router } from 'expo-router';
import { Linking, Pressable, View } from 'react-native';
import { claimBack } from '@/ui/backClaim';
import { Card, Screen } from '@/ui/kit';
import { Text } from '@/ui/Text';
import { radius, space, useColors } from '@/ui/tokens';
import { PRIVACY_URL, TERMS_URL } from '@/ui/legalLinks';

const UPDATED = '18 December 2026';
const CONTACT = 'okkmoosa2@gmail.com';

const SECTIONS: { h: string; p: string[] }[] = [
  {
    h: 'Using the app',
    p: [
      'Cricket with Moosa lets you score cricket matches and stream them, with a scoreboard, to your own YouTube channel or Facebook profile/Page. You are responsible for what you stream and for having the right to film and broadcast the match, the players and any music or sponsor material in it.',
      'Follow YouTube\'s and Facebook\'s own rules as well; if they restrict your account or live, that is between you and them.',
    ],
  },
  {
    h: 'Your content and accounts',
    p: [
      'Your matches, teams, recordings and streams are yours. Connecting YouTube or Facebook only lets the app act on your instruction (create/end a live, show chat, send a reply you typed).',
      'Keep your stream keys and private join codes safe: anyone holding them can use them. Public score links and directory cards can be read by anyone with the code.',
    ],
  },
  {
    h: 'Free trial and Pro',
    p: [
      'Pro features may be offered as a 3-day free trial, once per phone, and/or by a paid activation code for one phone for the period stated when you buy it. Trial/Pro access can be paused for misuse (for example sharing codes or fake scores).',
      'Prices and payment details shown in the app come from the signed Pro config; check them before paying, and pay only the details shown there.',
    ],
  },
  {
    h: 'Fair use',
    p: [
      'Do not use the app to send fake scores, impersonate another team/organizer, spam the public relay/directory, or break the law. We may remove public cards/pages and pause access that does this.',
    ],
  },
  {
    h: 'No guarantee',
    p: [
      'The app is provided as-is. Live streaming depends on your phone, camera, internet and YouTube/Facebook; we cannot guarantee a stream will never drop, a score relay will always deliver, or recordings will always save. Keep your own copies of anything important.',
      'To the extent the law allows, we are not liable for losses from a dropped live, lost recording, or a provider restricting your account.',
    ],
  },
  {
    h: 'Privacy and changes',
    p: [
      'How data is handled is described in the Privacy policy. These terms may be updated; the date above changes when they do, and continuing to use the app means you accept the updated terms.',
      `Questions: ${CONTACT}`,
    ],
  },
];

/** Terms of use (issue 49: the app had no Terms link at all). Mirrors TERMS_URL. */
export default function Terms() {
  const c = useColors();
  const goBack = () => { if (!claimBack()) return; if (router.canGoBack()) router.back(); else router.replace('/'); };
  return (
    <Screen>
      <Stack.Screen options={{ headerShown: false }} />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: space(5), marginBottom: space(2) }}>
        <Pressable accessibilityRole="button" accessibilityLabel="Back" hitSlop={10} onPress={goBack} style={{ width: 38, height: 38, alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name="arrow-back" size={24} color={c.text} />
        </Pressable>
        <Text style={{ color: c.text, fontSize: 26, fontWeight: '800', letterSpacing: -0.4 }}>Terms of use</Text>
      </View>
      <Text style={{ color: c.muted, fontSize: 15, marginBottom: space(2), marginLeft: 50 }}>{`Last updated ${UPDATED}`}</Text>
      <View style={{ flexDirection: 'row', gap: 16, marginBottom: space(5), marginLeft: 50, flexWrap: 'wrap' }}>
        <Pressable accessibilityRole="link" accessibilityLabel="Terms online" onPress={() => void Linking.openURL(TERMS_URL)}>
          <Text style={{ color: c.primary, fontWeight: '700', fontSize: 14 }}>Terms online</Text>
        </Pressable>
        <Pressable accessibilityRole="link" accessibilityLabel="Privacy policy online" onPress={() => void Linking.openURL(PRIVACY_URL)}>
          <Text style={{ color: c.primary, fontWeight: '700', fontSize: 14 }}>Privacy online</Text>
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel="Privacy policy in app" onPress={() => router.push('/privacy' as never)}>
          <Text style={{ color: c.primary, fontWeight: '700', fontSize: 14 }}>Privacy in app</Text>
        </Pressable>
      </View>
      <View style={{ gap: space(3) }}>
        {SECTIONS.map((s) => (
          <Card key={s.h} style={{ backgroundColor: c.surface, borderColor: c.line, borderRadius: radius.lg, shadowOpacity: 0, elevation: 0, gap: space(2) }}>
            <Text style={{ fontWeight: '800', fontSize: 16 }}>{s.h}</Text>
            {s.p.map((line) => (
              <Text key={line} style={{ color: c.text, fontSize: 14, lineHeight: 21 }}>
                {line}
              </Text>
            ))}
          </Card>
        ))}
      </View>
    </Screen>
  );
}
