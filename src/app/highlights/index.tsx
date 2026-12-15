import { Ionicons } from '@expo/vector-icons';
import { Stack, router } from 'expo-router';
import { Pressable, View } from 'react-native';
import { stateOf, useMatches } from '@/store/matches';
import { claimBack } from '@/ui/backClaim';
import { resultLine, useOpenClaim } from '@/ui/MatchCards';
import { Empty, Screen } from '@/ui/kit';
import { Text } from '@/ui/Text';
import { radius, space, useColors } from '@/ui/tokens';

/** Sharp light-blue stadium photo behind the match list, like Home and My Teams. */

/** Highlights: first choose the match (only ones with at least one innings done). */
export default function HighlightsMatches() {
  const c = useColors();
  const claimOpen = useOpenClaim(); // 34C: card double-push
  const goBack = () => { if (!claimBack()) return; if (router.canGoBack()) router.back(); else router.replace('/'); };
  const matches = useMatches()
    .filter((m) => {
      const st = stateOf(m);
      return !!st.result || st.innings.length > 1 || (st.innings[0]?.closed ?? false);
    })
    .sort((a, b) => b.updatedAt - a.updatedAt);

  return (
    <Screen nav="matches">
      <Stack.Screen options={{ headerShown: false }} />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: space(5), marginBottom: space(4) }}>
        <Pressable accessibilityRole="button" accessibilityLabel="Back" hitSlop={10} onPress={goBack} style={{ width: 38, height: 38, alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name="arrow-back" size={24} color={c.text} />
        </Pressable>
        <Text style={{ color: c.text, fontSize: 26, fontWeight: '800', letterSpacing: -0.4 }}>Highlights</Text>
      </View>
      {/* Crisp stadium behind the match list, fading into the page near the bottom only. */}
      <View style={{ position: 'relative', marginHorizontal: -space(5), paddingHorizontal: space(5), paddingTop: space(1), paddingBottom: space(4) }}>
        <View style={{ gap: space(3) }}>
      <Text style={{ color: c.muted }}>Choose a match</Text>
      {matches.length === 0 ? (
        <Empty emoji="🎬" title="No highlights yet" text="Highlights show here once a match has at least one innings done." />
      ) : (
        <View style={{ gap: space(2) }}>
          {matches.map((m) => {
            const st = stateOf(m);
            const first = st.innings[0];
            const line = st.result ? resultLine(m, st) : first ? `${m.setup.teams[first.batting].short} ${String(first.runs)}/${String(first.wickets)} · innings break` : '';
            return (
              <Pressable accessibilityRole="button" accessibilityLabel={`${m.setup.teams[0].name} vs ${m.setup.teams[1].name}`}
                key={m.setup.id}
                onPress={() => { if (claimOpen()) router.push({ pathname: '/highlights/[id]' as never, params: { id: m.setup.id } }); }}
                style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 12, padding: space(4), borderRadius: radius.lg, borderWidth: 1, borderColor: c.line, backgroundColor: pressed ? c.surface2 : c.surface, shadowColor: '#000', shadowOpacity: 0.14, shadowRadius: 8, shadowOffset: { width: 0, height: 4 }, elevation: 3 })}
              >
                <View style={{ width: 4, alignSelf: 'stretch', borderRadius: 2, backgroundColor: m.teamColours[0] }} />
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={{color:c.muted}}>{m.recordings?.some(piece=>piece.end!=null)?'Recording listed · check clips':'Score moments only · no finished video listed'}</Text>
                  <Text style={{ fontWeight: '800', fontSize: 15 }} numberOfLines={1}>
                    {m.setup.teams[0].name} <Text style={{ color: c.muted, fontWeight: '600' }}>vs</Text> {m.setup.teams[1].name}
                  </Text>
                  <Text style={{ color: c.muted, fontSize: 12 }} numberOfLines={1}>
                    {new Date(m.updatedAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })} · {line}
                  </Text>
                </View>
                <Ionicons name="film-outline" size={20} color={c.primary} />
              </Pressable>
            );
          })}
        </View>
      )}
        </View>
      </View>
    </Screen>
  );
}
