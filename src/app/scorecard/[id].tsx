import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useMemo, useRef, useState } from 'react';
import { Pressable, Share, View } from 'react-native';
import { summaryText, tossText } from '@/engine/summary';
import { liveUrl } from '@/live/links';
import { MatchCentre, type CentreTab } from '@/scoring/MatchCentre';
import { ShareImageButton } from '@/scoring/ShareImage';
import { stateOf, useMatch } from '@/store/matches';
import { claimBack } from '@/ui/backClaim';
import { useBackLayer } from '@/ui/useBackLayer';
import { useOpenClaim } from '@/ui/MatchCards';
import { Button, Card, Empty, Screen, Segmented } from '@/ui/kit';
import { Text } from '@/ui/Text';
import { space, useColors } from '@/ui/tokens';

/** Sharp light-blue stadium photo behind the scorecard, like Home and My Teams. */
const STADIUM = require('../../../assets/images/stadium-blue.jpg') as number;

/** Full scorecard from the phone's own record — works without internet. */
function Scorecard() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const c = useColors();
  const claimOpen = useOpenClaim(); // 34C: poster double-push
  const match = useMatch(id);
  const state = useMemo(() => (match ? stateOf(match) : null), [match]);
  const [tab, setTab] = useState<CentreTab>('scorecard');
  // One text share at a time, Back locked while it runs (the
  // highlights neighbour): voiding the promise released Button's
  // claim at once, so a double tap opened two share sheets.
  const shareBusyRef = useRef(false);
  useBackLayer(() => shareBusyRef.current); // 49C: hardware back honours the same busy lock as in-screen Back
  const [shareBusy, setShareBusy] = useState(false);
  const goBack = () => { if (shareBusyRef.current) return; if (!claimBack()) return; if (router.canGoBack()) router.back(); else router.replace('/'); };
  const sendText = async () => {
    if (!state || shareBusyRef.current) return;
    shareBusyRef.current = true;
    setShareBusy(true);
    try {
      await Share.share({ message: summaryText(state) });
    } catch {
      // Dismissed sheet; nothing to say.
    } finally {
      shareBusyRef.current = false;
      setShareBusy(false);
    }
  };
  if (!match || !state) {
    return (
      <Screen nav="matches">
        <Stack.Screen options={{ headerShown: false }} />
        <Empty emoji="🔎" title="Match not found" text="It may have been deleted." />
      </Screen>
    );
  }
  const r = state.result;
  const result = r
    ? r.kind === 'won'
      ? `${state.setup.teams[r.winner].name} won by ${String(r.margin)} ${r.by === 'runs' ? (r.margin === 1 ? 'run' : 'runs') : r.margin === 1 ? 'wicket' : 'wickets'}`
      : r.kind === 'tie'
        ? 'Match tie'
        : 'No result'
    : 'Match in progress';

  return (
    <Screen nav="matches">
      <Stack.Screen options={{ headerShown: false }} />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: space(5), marginBottom: space(4) }}>
        <Pressable accessibilityRole="button" accessibilityLabel="Back" hitSlop={10} disabled={shareBusy} onPress={goBack} style={{ width: 38, height: 38, alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name="arrow-back" size={24} color={c.text} />
        </Pressable>
        <Text style={{ color: c.text, fontSize: 26, fontWeight: '800', letterSpacing: -0.4 }}>Scorecard</Text>
      </View>
      {/* Crisp stadium behind the scorecard, fading into the page near the bottom only. */}
      <View style={{ position: 'relative', marginHorizontal: -space(5), paddingHorizontal: space(5), paddingTop: space(1), paddingBottom: space(4) }}>
        <Image source={STADIUM} style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 560 }} contentFit="cover" />
        <LinearGradient colors={['transparent', c.bg]} style={{ position: 'absolute', top: 480, left: 0, right: 0, height: 80 }} />
        <View style={{ gap: space(4) }}>
          <Card style={{ backgroundColor: c.surface, shadowColor: '#000', shadowOpacity: 0.14, shadowRadius: 8, shadowOffset: { width: 0, height: 4 }, elevation: 3, gap: 4 }}>
            <Text style={{ fontWeight: '800', fontSize: 20 }}>{state.setup.title}</Text>
            <Text style={{ color: r ? c.primary : c.muted, fontWeight: '700' }}>{result}</Text>
            {tossText(state.setup) ? <Text style={{ color: c.muted, fontSize: 13 }}>{tossText(state.setup)}</Text> : null}
          </Card>
          <Segmented
            value={tab}
            onChange={setTab}
            options={[
              { value: 'overview', label: 'Overview' },
              { value: 'scorecard', label: 'Scorecard' },
              { value: 'commentary', label: 'Commentary' },
            ]}
          />
          <View style={{ gap: space(3), marginTop: space(2) }}>
            <ShareImageButton state={state} colours={match.teamColours} link={liveUrl(match.liveCode)} />
            {r ? (
              <Button
                title="Result poster"
                tone="secondary"
                icon={<Ionicons name="image" size={20} color={c.text} />}
                onPress={() => { if (claimOpen()) router.push(`/poster/${match.setup.id}?kind=result`); }}
              />
            ) : null}
            <Button
              title="Send as text"
              tone="secondary"
              icon={<Ionicons name="logo-whatsapp" size={20} color={c.text} />}
              onPress={() => sendText()}
            />
          </View>
          <MatchCentre tab={tab} state={state} events={match.events} colours={match.teamColours} />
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
export default function ScorecardRoute() {
  const params = useLocalSearchParams<{ id?: string }>();
  return <Scorecard key={params.id ?? ''} />;
}
