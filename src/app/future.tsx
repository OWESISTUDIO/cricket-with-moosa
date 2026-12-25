import { useState , useMemo } from 'react';
import { TextInput , Text } from '@/ui/Text';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { Pressable, View } from 'react-native';
import { futureEvents, tournamentProgress } from '@/home/sections';
import { stateOf, useMatches } from '@/store/matches';
import { useTournaments } from '@/store/tournaments';
import { claimBack } from '@/ui/backClaim';
import { Button, Empty, Screen } from '@/ui/kit';
import { ScheduledCard } from '@/ui/MatchCards';
import { radius, space, useColors } from '@/ui/tokens';
import { TournamentRow } from '@/ui/TournamentRow';

/** Everything coming up: matches not yet started and tournaments with no match played yet, newest first. */
export default function FutureEvents() {
  const c = useColors();
  const matches = useMatches();
  const tournaments = useTournaments();
  const byId = useMemo(() => new Map(matches.map((m) => [m.setup.id, m])), [matches]);
  const stateFor = (mid: string) => {
    const m = byId.get(mid);
    return m ? stateOf(m) : undefined;
  };
  const [query,setQuery]=useState('');
  const events=futureEvents(matches,tournaments,stateFor).filter(e=>(e.kind==='match'?e.match.setup.title:e.tournament.name).toLowerCase().includes(query.toLowerCase().trim()));
  const goBack = () => { if (!claimBack()) return; if (router.canGoBack()) router.back(); else router.replace('/'); };

  return (
    <Screen nav="home">
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: space(5), marginBottom: space(4) }}>
        <Pressable accessibilityRole="button" accessibilityLabel="Back" hitSlop={10} onPress={goBack} style={{ width: 38, height: 38, alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name="arrow-back" size={24} color={c.text} />
        </Pressable>
        <View style={{ flex: 1 }}>
          <Text style={{ color: c.text, fontSize: 26, fontWeight: '800', letterSpacing: -0.4 }}>Future Events</Text>
          <Text style={{ color: c.muted, fontSize: 12.5, fontWeight: '600' }}>{events.length} coming up</Text>
        </View>
        <Pressable accessibilityRole="button" accessibilityLabel="New match" onPress={() => router.push('/new')} style={({ pressed }) => ({ width: 42, height: 42, borderRadius: 21, backgroundColor: c.primary, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.8 : 1 })}>
          <Ionicons name="add" size={24} color="#FFFFFF" />
        </Pressable>
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderColor: c.line, backgroundColor: c.surface, borderRadius: radius.pill, paddingHorizontal: 14, marginBottom: space(4) }}>
        <Ionicons name="search" size={18} color={c.muted} />
        <TextInput accessibilityLabel="Search events" placeholder="Search events..." placeholderTextColor={c.muted} value={query} onChangeText={setQuery} style={{ flex: 1, paddingVertical: 12, color: c.text, fontSize: 15 }} />
        {query ? (
          <Pressable accessibilityRole="button" accessibilityLabel="Clear search" hitSlop={8} onPress={() => setQuery('')}>
            <Ionicons name="close-circle" size={18} color={c.muted} />
          </Pressable>
        ) : null}
      </View>
      {events.length ? (
        <View style={{ gap: space(3) }}>
          {events.map((e) =>
            e.kind === 'match' ? (
              <ScheduledCard key={e.match.setup.id} m={e.match} />
            ) : (
              <TournamentRow key={e.tournament.id} t={e.tournament} status="future" {...tournamentProgress(e.tournament, stateFor)} />
            ),
          )}
        </View>
      ) : (
        <View style={{ backgroundColor: '#FFF', borderRadius: 20, paddingVertical: space(4) }}>
          <Empty emoji="📅" action={<Button title="New match" onPress={() => router.push('/new')} />} title={query ? 'No matching events' : 'Nothing coming up'} text="Matches you create and tournaments with no match played yet show here." />
        </View>
      )}
    </Screen>
  );
}
