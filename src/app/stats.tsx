import { TextInput , Text } from '@/ui/Text';
import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { useMemo, useState } from 'react';
import { Stack, router } from 'expo-router';
import { Pressable, View } from 'react-native';
import { claimBack } from '@/ui/backClaim';
import { useOpenClaim } from '@/ui/MatchCards';
import { battingAverage, economy, playerStats, strikeRate } from '@/engine/stats';
import { mergeLinkedStats } from '@/engine/career';
import { usePlayerLinks } from '@/team/playerLinks';
import { stateOf, useMatches } from '@/store/matches';
import { Card, Empty, Screen, Segmented } from '@/ui/kit';
import { radius, space, useColors } from '@/ui/tokens';

/** Sharp light-blue stadium photo behind the leaderboards, like Home and My Teams. */
const STADIUM = require('../../assets/images/stadium-blue.jpg') as number;

/** Leaderboards built from every match on this phone. */
export default function Stats() {
  const [query,setQuery]=useState('');
  const c = useColors();
  const claimOpen = useOpenClaim(); // 34C: player-row double-push
  const matches = useMatches();
  const [tab, setTab] = useState<'bat' | 'bowl'>('bat');
  const goBack = () => { if (!claimBack()) return; if (router.canGoBack()) router.back(); else router.replace('/'); };
  const links = usePlayerLinks();
  // Career view (item 71): rows a recorded team move links together count as
  // one player here; unlinked rows stay one per team, as before.
  const [competition,setCompetition]=useState('');
  const stats = useMemo(() => mergeLinkedStats(playerStats(matches.filter(m=>(m.tournament?.name??'').toLowerCase().includes(competition.trim().toLowerCase())).map(stateOf)), links), [matches, links,competition]).filter(s=>(s.name+' '+s.team).toLowerCase().includes(query.trim().toLowerCase()));
  const rows =
    tab === 'bat'
      ? stats.filter((s) => s.innings > 0).sort((a, b) => b.runs - a.runs || strikeRate(b) - strikeRate(a))
      : stats.filter((s) => s.ballsBowled > 0).sort((a, b) => b.wickets - a.wickets || economy(a) - economy(b));

  const lead = rows[0];
  const rest = rows.slice(1);
  const cols = tab === 'bat' ? ['RUNS', 'SR', 'HS'] : ['WKT', 'ECO', 'BEST'];
  const vals = (s: (typeof rows)[number]) =>
    tab === 'bat'
      ? [String(s.runs), strikeRate(s).toFixed(0), `${String(s.highest)}${s.highestNotOut ? '*' : ''}`]
      : [String(s.wickets), economy(s).toFixed(1), s.bestRuns < 0 ? '-' : `${String(s.bestWickets)}/${String(s.bestRuns)}`];

  return (
    <Screen nav="matches">
      <Stack.Screen options={{ headerShown: false }} />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: space(5), marginBottom: space(4) }}>
        <Pressable accessibilityRole="button" accessibilityLabel="Back" hitSlop={10} onPress={goBack} style={{ width: 38, height: 38, alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name="arrow-back" size={24} color={c.text} />
        </Pressable>
        <Text style={{ color: c.text, fontSize: 26, fontWeight: '800', letterSpacing: -0.4 }}>Player rankings</Text>
      </View>
      {/* Crisp stadium behind the leaderboards, fading into the page near the bottom only. */}
      <View style={{ position: 'relative', marginHorizontal: -space(5), paddingHorizontal: space(5), paddingTop: space(1), paddingBottom: space(4) }}>
        <Image source={STADIUM} style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 560 }} contentFit="cover" />
        <LinearGradient colors={['transparent', c.bg]} style={{ position: 'absolute', top: 480, left: 0, right: 0, height: 80 }} />
        <View style={{ gap: space(4) }}>
      <TextInput value={query} onChangeText={setQuery} placeholder="Player or team" accessibilityLabel="Player or team" placeholderTextColor={c.muted} style={{padding:12,color:c.text,backgroundColor:c.surface2,borderRadius:12,marginBottom:12}}/>
      <TextInput value={competition} onChangeText={setCompetition} placeholder="Tournament or series" accessibilityLabel="Tournament or series" placeholderTextColor={c.muted} style={{padding:12,color:c.text,backgroundColor:c.surface2,borderRadius:12,marginBottom:12}}/>

      <Segmented
        value={tab}
        onChange={setTab}
        options={[
          { value: 'bat', label: 'Batting' },
          { value: 'bowl', label: 'Bowling' },
        ]}
      />
      {!lead ? (
        <Card style={{ backgroundColor: c.surface, shadowColor: '#000', shadowOpacity: 0.14, shadowRadius: 8, shadowOffset: { width: 0, height: 4 }, elevation: 3 }}>
          <Empty emoji="📊" title="No records yet" text="Runs and wickets add up here as you score matches." />
        </Card>
      ) : (
        <View style={{ gap: space(4) }}>
          {/* The leader, as a highlight card */}
          <Pressable accessibilityRole="button" accessibilityLabel={lead.name} onPress={() => { if (claimOpen()) router.push(`/player/${encodeURIComponent(lead.name)}` as never); }}>
          <LinearGradient colors={[c.primaryTop, c.primaryBottom]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={{ borderRadius: radius.xl, padding: space(5), gap: 6 }}>
            <View style={{ alignSelf: 'flex-start', backgroundColor: 'rgba(255,255,255,0.2)', borderRadius: 999, paddingHorizontal: 10, paddingVertical: 3 }}>
              <Text style={{ color: '#FFFFFF', fontWeight: '700', fontSize: 11, letterSpacing: 1 }}>{tab === 'bat' ? 'TOP BATTER' : 'TOP BOWLER'}</Text>
            </View>
            <Text style={{ color: '#FFFFFF', fontWeight: '800', fontSize: 22 }} numberOfLines={1}>
              {lead.name}
            </Text>
            <Text style={{ color: '#FFFFFF', fontWeight: '800', fontSize: 44, lineHeight: 50 }}>
              {tab === 'bat' ? lead.runs : lead.wickets}
              <Text style={{ fontSize: 16, fontWeight: '600' }}> {tab === 'bat' ? 'runs' : 'wickets'}</Text>
            </Text>
            <View style={{ flexDirection: 'row', gap: space(5) }}>
              {(tab === 'bat'
                ? [
                    ['MATCHES', String(lead.matches)],
                    ['AVG', battingAverage(lead)?.toFixed(1) ?? '-'],
                    ['SR', strikeRate(lead).toFixed(0)],
                  ]
                : [
                    ['MATCHES', String(lead.matches)],
                    ['ECO', economy(lead).toFixed(1)],
                    ['BEST', lead.bestRuns < 0 ? '-' : `${String(lead.bestWickets)}/${String(lead.bestRuns)}`],
                  ]
              ).map(([k, v]) => (
                <View key={k}>
                  <Text style={{ color: '#FFD86B', fontWeight: '800', fontSize: 18 }}>{v}</Text>
                  <Text style={{ color: 'rgba(255,255,255,0.8)', fontWeight: '600', fontSize: 10, letterSpacing: 1 }}>{k}</Text>
                </View>
              ))}
            </View>
            <Text style={{ color: 'rgba(255,255,255,0.85)', fontWeight: '700', fontSize: 12, marginTop: 4 }}>Stats and videos ›</Text>
          </LinearGradient>
          </Pressable>

          {rest.length ? (
            <Card style={{ padding: 0, overflow: 'hidden', backgroundColor: c.surface, shadowColor: '#000', shadowOpacity: 0.14, shadowRadius: 8, shadowOffset: { width: 0, height: 4 }, elevation: 3 }}>
              <View style={{ flexDirection: 'row', paddingHorizontal: space(4), paddingVertical: space(3), backgroundColor: c.surface2 }}>
                <Text style={{ width: 28 }} />
                <Text style={{ flex: 1, color: c.muted, fontWeight: '700', fontSize: 12 }}>PLAYER</Text>
                {cols.map((h) => (
                  <Text key={h} style={{ width: 52, textAlign: 'right', color: c.muted, fontWeight: '700', fontSize: 12 }}>
                    {h}
                  </Text>
                ))}
              </View>
              {rest.map((s, i) => (
                <Pressable accessibilityRole="button" accessibilityLabel={s.name} key={s.team+'|'+s.name} onPress={() => { if (claimOpen()) router.push(`/player/${encodeURIComponent(s.name)}` as never); }} style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', paddingHorizontal: space(4), paddingVertical: space(3), borderTopWidth: 1, borderTopColor: c.line, backgroundColor: pressed ? c.surface2 : 'transparent' })}>
                  <Text style={{ width: 28, color: i < 2 ? c.accent : c.muted, fontWeight: '800' }}>{i + 2}</Text>
                  <View style={{ flex: 1 }}>
                    <Text style={{ fontWeight: '700' }} numberOfLines={1}>
                      {s.name}
                    </Text>
                    <Text style={{ color: c.muted, fontSize: 12 }}>{s.matches} match{s.matches === 1 ? '' : 'es'}</Text>
                  </View>
                  {vals(s).map((v, k) => (
                    <Text key={k} style={{ width: 52, textAlign: 'right', color: k === 0 ? c.text : c.muted, fontWeight: k === 0 ? '800' : '500' }}>
                      {v}
                    </Text>
                  ))}
                </Pressable>
              ))}
            </Card>
          ) : null}
        </View>
      )}
        </View>
      </View>
    </Screen>
  );
}
