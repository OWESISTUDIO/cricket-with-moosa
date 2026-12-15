import { Ionicons } from '@expo/vector-icons';
import { Stack, router } from 'expo-router';
import { useMemo, useEffect, useState } from 'react';
import { Pressable, View } from 'react-native';
import { claimBack } from '@/ui/backClaim';
import { useOpenClaim } from '@/ui/MatchCards';
import { Text } from '@/ui/Text';
import { organizerToday, type DashboardMatch } from '@/engine/dashboard';
import { stateOf, useMatches } from '@/store/matches';
import { useTournaments } from '@/store/tournaments';
import { Card, Empty, LiveBadge, Screen, Section } from '@/ui/kit';
import { radius, space, useColors } from '@/ui/tokens';

/**
 * The organizer's day at a glance (item 76): live matches first with their
 * scores, then today's fixtures with times, then today's results, and the
 * tournaments still running. Everything reads the matches and tournaments
 * already on the phone — nothing new is stored. Reached from the
 * Tournaments screen header ("Today" button).
 */
export default function Dashboard() {
  const c = useColors();
  // One claim for every row: a double tap stacked the same screen (34C).
  const claimOpen = useOpenClaim();
  const matches = useMatches();
  const tournaments = useTournaments();
  const goBack = () => { if (!claimBack()) return; if (router.canGoBack()) router.back(); else router.replace('/tournaments' as never); };

  const [day,setDay]=useState(()=>new Date().toDateString());
  useEffect(()=>{const id=setInterval(()=>setDay(new Date().toDateString()),30000);return ()=>clearInterval(id);},[]);
  const data = useMemo(() => {
    const byId = new Map(matches.map((m) => [m.setup.id, m]));
    const stateFor = (mid: string) => {
      const m = byId.get(mid);
      return m ? stateOf(m) : undefined;
    };
    return organizerToday(
      matches.map((m) => ({
        id: m.setup.id,
        title: m.setup.title,
        createdAt: m.createdAt,
        updatedAt: m.updatedAt,
        scheduledDay: m.scheduledDay,
        scheduledTime: m.scheduledTime,
        liveCode: m.liveCode,
        tournamentName: m.tournament?.name,
        state: stateOf(m),
      })),
      tournaments,
      stateFor,new Date(day),
    );
  }, [matches, tournaments,day]);

  const row = (m: DashboardMatch, live = false) => (
    <Pressable
      key={m.id}
      accessibilityRole="button"
      accessibilityLabel={m.title}
      onPress={() => { if (claimOpen()) router.push(`/match/${m.id}` as never); }}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: c.surface, borderWidth: 1, borderColor: c.line, borderRadius: radius.lg, paddingHorizontal: space(4), paddingVertical: 12 }}
    >
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={{ color: c.text, fontWeight: '800', fontSize: 15 }} numberOfLines={1}>
          {m.title}
        </Text>
        <Text style={{ color: c.muted, fontSize: 12.5 }} numberOfLines={1}>
          {m.tournamentName ? `${m.tournamentName} · ` : ''}
          {m.line}
        </Text>
      </View>
      {live ? <LiveBadge /> : <Ionicons name="chevron-forward" size={18} color={c.muted} />}
    </Pressable>
  );

  const empty = !data.live.length && !data.upcoming.length && !data.completed.length;

  return (
    <Screen nav="tournaments">
      <Stack.Screen options={{ headerShown: false }} />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: space(5), marginBottom: space(2) }}>
        <Pressable accessibilityRole="button" accessibilityLabel="Back" hitSlop={10} onPress={goBack} style={{ width: 38, height: 38, alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name="arrow-back" size={24} color={c.text} />
        </Pressable>
        <Text style={{ color: c.text, fontSize: 26, fontWeight: '800', letterSpacing: -0.4 }}>Today</Text>
      </View>
      <Text style={{ color: c.muted, fontSize: 15, marginBottom: space(4), marginLeft: 50 }}>Your matches today, and the tournaments still running</Text>

      {empty ? <Empty emoji="📅" title="Nothing today" text="No matches are live, scheduled or finished today." /> : null}

      {data.live.length ? (
        <>
          <Section title="Live now" />
          <View style={{ gap: space(2), marginBottom: space(4) }}>{data.live.map((m) => row(m, true))}</View>
        </>
      ) : null}

      {data.upcoming.length ? (
        <>
          <Section title="Coming up today" />
          <View style={{ gap: space(2), marginBottom: space(4) }}>{data.upcoming.map((m) => row(m))}</View>
        </>
      ) : null}

      {data.completed.length ? (
        <>
          <Section title="Finished today" />
          <View style={{ gap: space(2), marginBottom: space(4) }}>{data.completed.map((m) => row(m))}</View>
        </>
      ) : null}

      {data.tournaments.length ? (
        <>
          <Section title="Tournaments in progress" />
          <View style={{ gap: space(2) }}>
            {data.tournaments.map((t) => (
              <Pressable
                key={t.id}
                accessibilityRole="button"
                accessibilityLabel={t.name}
                onPress={() => { if (claimOpen()) router.push(`/tournaments/${t.id}` as never); }}
                style={{ flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: c.surface, borderWidth: 1, borderColor: c.line, borderRadius: radius.lg, paddingHorizontal: space(4), paddingVertical: 12 }}
              >
                <Ionicons name="trophy" size={18} color="#B98A12" />
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={{ color: c.text, fontWeight: '800', fontSize: 15 }} numberOfLines={1}>
                    {t.name}
                  </Text>
                  <Text style={{ color: c.muted, fontSize: 12.5 }}>{t.line}</Text>
                </View>
                <Ionicons name="chevron-forward" size={18} color={c.muted} />
              </Pressable>
            ))}
          </View>
        </>
      ) : null}
      <Card style={{ marginTop: space(4), backgroundColor: c.surface2, borderColor: c.line, borderRadius: radius.lg, shadowOpacity: 0, elevation: 0, padding: space(4) }}>
        <Text style={{ color: c.muted, fontSize: 12.5 }}>Live matches always show here, even if they started on another day. Finished matches show on the day they ended.</Text>
      </Card>
    </Screen>
  );
}
