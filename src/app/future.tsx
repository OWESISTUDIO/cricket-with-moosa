import { useState , useMemo } from 'react';
import { TextInput , Text } from '@/ui/Text';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { Pressable, View } from 'react-native';
import { futureEvents, tournamentProgress } from '@/home/sections';
import { stateOf, useMatches } from '@/store/matches';
import { useTournaments } from '@/store/tournaments';
import { claimBack } from '@/ui/backClaim';
import { Button, Empty, Screen, Section } from '@/ui/kit';
import { ScheduledCard } from '@/ui/MatchCards';
import { space, useColors } from '@/ui/tokens';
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
        <Text style={{ color: c.text, fontSize: 26, fontWeight: '800', letterSpacing: -0.4 }}>Future Events</Text>
      </View>
      <Text style={{ color: c.muted, fontSize: 15, marginBottom: space(4) }}>Matches and tournaments coming up</Text>
      <View style={{ gap: space(5) }}>
      <TextInput accessibilityLabel="Search events" placeholder="Search events" placeholderTextColor={c.muted} value={query} onChangeText={setQuery} style={{backgroundColor:c.surface2,padding:12,color:c.text}}/>
      {events.length ? (
        <View style={{ gap: space(5) }}>
          <View>
            <Section title={`Coming up · ${String(events.length)}`} />
            <View style={{ gap: space(3) }}>
              {events.map((e) =>
                e.kind === 'match' ? (
                  <ScheduledCard key={e.match.setup.id} m={e.match} />
                ) : (
                  <TournamentRow key={e.tournament.id} t={e.tournament} status="future" {...tournamentProgress(e.tournament, stateFor)} />
                ),
              )}
            </View>
          </View>
        </View>
      ) : (
        <View style={{ backgroundColor: '#FFF', borderRadius: 20, paddingVertical: space(4) }}>
          <Empty emoji="📅" action={<Button title="New match" onPress={()=>router.push('/new')}/>} title={query?'No matching events':'Nothing coming up'} text="Matches you create and tournaments with no match played yet show here." />
        </View>
      )}
      </View>
    </Screen>
  );
}
