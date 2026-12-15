import { Stack, router, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useRef, useState } from 'react';
import { Pressable, Share, View } from 'react-native';
import { highlights, highlightsText } from '@/engine/highlights';
import { HighlightsList } from '@/scoring/Highlights';
import { VideoHighlights } from '@/scoring/VideoHighlights';
import { useMatch } from '@/store/matches';
import { claimBack } from '@/ui/backClaim';
import { useBackLayer } from '@/ui/useBackLayer';
import { Button, Empty, Screen, Title } from '@/ui/kit';
import { Text } from '@/ui/Text';
import { space, useColors } from '@/ui/tokens';

/** Sharp light-blue stadium photo behind the highlights, like Home and My Teams. */

/** A match's best moments: boundaries, wickets, milestones and the result. Works offline. */
function HighlightsScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const c = useColors();
  const match = useMatch(id);
  // One share at a time, and Back locks while it runs: the handler
  // voided the promise, so Button's own claim released at once and a
  // double tap opened two share sheets.
  const shareBusyRef = useRef(false);
  useBackLayer(() => shareBusyRef.current); // 49C: hardware back honours the same busy lock as in-screen Back
  const [shareBusy, setShareBusy] = useState(false);
  const goBack = () => { if (shareBusyRef.current) return; if (!claimBack()) return; if (router.canGoBack()) router.back(); else router.replace('/'); };
  if (!match) return <Screen nav="matches"><Stack.Screen options={{ headerShown: false }} /><Empty emoji="🔎" title="Match not found" text="It may have been deleted." /></Screen>;
  const send = async () => {
    if (shareBusyRef.current) return;
    shareBusyRef.current = true;
    setShareBusy(true);
    try {
      await Share.share({ message: highlightsText(match.setup, highlights(match.setup, match.events)) });
    } catch {
      // The sheet was dismissed; nothing to say.
    } finally {
      shareBusyRef.current = false;
      setShareBusy(false);
    }
  };
  return (
    <Screen nav="matches">
      <Stack.Screen options={{ headerShown: false }} />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: space(5), marginBottom: space(4) }}>
        <Pressable accessibilityRole="button" accessibilityLabel="Back" hitSlop={10} disabled={shareBusy} onPress={goBack} style={{ width: 38, height: 38, alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name="arrow-back" size={24} color={c.text} />
        </Pressable>
        <Text style={{ color: c.text, fontSize: 26, fontWeight: '800', letterSpacing: -0.4 }} numberOfLines={1}>
          Highlights
        </Text>
      </View>
      {/* Crisp stadium behind the highlights, fading into the page near the bottom only. */}
      <View style={{ position: 'relative', marginHorizontal: -space(5), paddingHorizontal: space(5), paddingTop: space(1), paddingBottom: space(4) }}>
        <View style={{ gap: space(4) }}>
          <Title sub="Fours, sixes, wickets and key moments">{match.setup.title}</Title>
          <VideoHighlights match={match} />
          <Button title="Share text summary" icon={<Ionicons name="share-outline" size={20} color="#FFFFFF" />} onPress={send} />
          <HighlightsList setup={match.setup} events={match.events} />
        </View>
      </View>
    </Screen>
  );
}

/**
 * 44C: identity keying. A param swap reuses this route's component, so
 * the previous identity's open sheets, drafts, busy claims and armed
 * picks carried into the new one (43C keyed the panels inside the
 * match/remote screens; the screens themselves were still unkeyed).
 * Keying by the route param remounts clean on a swap and only then.
 */
export default function HighlightsScreenRoute() {
  const params = useLocalSearchParams<{ id?: string }>();
  return <HighlightsScreen key={params.id ?? ''} />;
}
