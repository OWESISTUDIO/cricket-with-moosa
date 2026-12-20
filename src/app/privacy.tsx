import { Ionicons } from '@expo/vector-icons';
import { Stack, router } from 'expo-router';
import { Linking, Pressable, View } from 'react-native';
import { claimBack } from '@/ui/backClaim';
import { Card, Screen } from '@/ui/kit';
import { Text } from '@/ui/Text';
import { radius, space, useColors } from '@/ui/tokens';
import { PRIVACY_URL, TERMS_URL } from '@/ui/legalLinks';

const UPDATED = '18 December 2026';
/** Support contact shown to the public (owner-provided, 2026-12-06). */
const CONTACT = 'okkmoosa2@gmail.com';

const SECTIONS: { h: string; p: string[] }[] = [
  {
    h: 'What the app is',
    p: ['Cricket with Moosa is a cricket scoring and live-streaming app. You score a match on your phone, and can stream it with the scoreboard to YouTube and Facebook.'],
  },
  {
    h: 'Camera and microphone',
    p: [
      'The camera and microphone are used only when you open the camera/live screen: to stream the match, record replay/highlights pieces on your phone, measure ball speed from the picture, and scan a join QR code. Recordings stay on your phone unless you share or upload them yourself.',
      'A second phone can act as Camera 2 or show a Mirror of another live link; that video goes to the camera phone / your live, not to us.',
    ],
  },
  {
    h: 'What stays on your phone',
    p: [
      'Matches, players, scores, voice clips, stream keys and recordings are saved only on your device.',
      'If you connect YouTube or Facebook, the sign-in is kept on your device (Google keeps its own sign-in; Facebook access is kept in the phone\'s secure storage). It is never sent to us. We run no account server for the app today; if that ever changes, this page will say so before it is used.',
    ],
  },
  {
    h: 'What YouTube and Facebook access is used for',
    p: [
      'YouTube (scope youtube): to create a live broadcast on your channel when you press Live, connect the video to it, end it when you stop, and — in the app\'s chat panel — read the live chat comments and send your replies as your channel.',
      'Facebook (public_profile, publish_video, pages_show_list, pages_read_engagement, pages_read_user_content, pages_manage_posts, pages_manage_engagement): to show your name and the Pages you manage so you can choose where to go live, to create the live video there and end it when you stop, and — in the app\'s chat panel — read the live comments (with commenter names) and post your replies as the Page/profile.',
      'Chat is shown only on the camera phone screen; it is not added to the stream picture and not stored by us. A reply is sent only when you type and send it.',
      "The app's use of information received from Google APIs follows the Google API Services User Data Policy, including the Limited Use requirements.",
    ],
  },
  {
    h: 'Live score links (public relay)',
    p: [
      'When a match is public or you share a live score link, the match score (team and player names, runs, wickets, watch links) is sent through a public message relay (MQTT brokers) so viewers and a joining scorer can follow it. Anyone with the match code can read that score; keep private join codes safe and do not put private details in names.',
      'Team/tournament pages you publish, and the public live directory card, are readable by anyone through the same relay until they age out or you unpublish them.',
    ],
  },
  {
    h: 'Free trial and Pro',
    p: [
      'The 3-day free trial is keyed to a phone code shown on the Pro screen. That code and the trial start/reset record are kept on the public relay so reinstalling or clearing app data does not restart the trial; expiry uses server time. The phone code identifies the trial/Pro licence for that phone — it is not your name, number or account.',
      'Paid Pro is an activation code checked on the phone. Prices, payment details and any paused-phone list come from a signed config on the same relay; the app checks its signature before trusting it.',
    ],
  },
  {
    h: 'Deleting your data',
    p: [
      'In the app: Settings, then Remove next to YouTube or Facebook removes the connection from your phone and asks the provider to revoke the app\'s access. Uninstalling the app deletes everything it saved.',
      'You can also remove the app\'s access at any time: Google Account, then Security, then Third-party connections; Facebook, then Settings, then Apps and websites.',
      'We keep no copy of your matches or accounts on any server, so there is nothing else to delete. A public score/trial record already on the relay ages out or can be reset by support on request.',
      ...(CONTACT ? [`Questions: ${CONTACT}`] : []),
    ],
  },
];

/** Privacy policy and data deletion instructions (needed for Google and Meta verification). */
export default function Privacy() {
  const c = useColors();
  const goBack = () => { if (!claimBack()) return; if (router.canGoBack()) router.back(); else router.replace('/'); };
  return (
    <Screen>
      <Stack.Screen options={{ headerShown: false }} />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: space(5), marginBottom: space(2) }}>
        <Pressable accessibilityRole="button" accessibilityLabel="Back" hitSlop={10} onPress={goBack} style={{ width: 38, height: 38, alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name="arrow-back" size={24} color={c.text} />
        </Pressable>
        <Text style={{ color: c.text, fontSize: 26, fontWeight: '800', letterSpacing: -0.4 }}>Privacy policy</Text>
      </View>
      <Text style={{ color: c.muted, fontSize: 15, marginBottom: space(2), marginLeft: 50 }}>{`Last updated ${UPDATED}`}</Text>
      <View style={{ flexDirection: 'row', gap: 16, marginBottom: space(5), marginLeft: 50, flexWrap: 'wrap' }}>
        <Pressable accessibilityRole="link" accessibilityLabel="Privacy policy online" onPress={() => void Linking.openURL(PRIVACY_URL)}>
          <Text style={{ color: c.primary, fontWeight: '700', fontSize: 14 }}>Privacy online</Text>
        </Pressable>
        <Pressable accessibilityRole="link" accessibilityLabel="Terms online" onPress={() => void Linking.openURL(TERMS_URL)}>
          <Text style={{ color: c.primary, fontWeight: '700', fontSize: 14 }}>Terms online</Text>
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel="Terms in app" onPress={() => router.push('/terms' as never)}>
          <Text style={{ color: c.primary, fontWeight: '700', fontSize: 14 }}>Terms in app</Text>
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
