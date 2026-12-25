import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useMemo, useRef, useState } from 'react';
import { Pressable, View } from 'react-native';
import { battingAverage, economy, playerStats, strikeRate, zeroPlayerStats } from '@/engine/stats';
import { mergeLinkedStats } from '@/engine/career';
import { usePlayerLinks } from '@/team/playerLinks';
import { useTeams } from '@/team/teams';
import { PlayerVideos } from '@/scoring/PlayerVideos';
import { stateOf, useMatches } from '@/store/matches';
import { claimBack } from '@/ui/backClaim';
import { useOpenClaim } from '@/ui/MatchCards';
import { Empty, Screen, Segmented } from '@/ui/kit';
import { Rise } from '@/ui/Motion';
import { Text } from '@/ui/Text';
import { space, useColors } from '@/ui/tokens';

/** Sharp light-blue stadium photo behind the player hero, like Home and My Teams. */

const same = (a: string, b: string) => a.trim().replace(/\s+/g, ' ').toLowerCase() === b.trim().replace(/\s+/g, ' ').toLowerCase();

/** One player across every match on this phone: their numbers, then their videos. */
function Player() {
  const { name: raw, match: fromMatch } = useLocalSearchParams<{ name: string; match?: string }>();
  // 51C: a name carrying '%' ("100%") made decodeURIComponent throw and
  // the whole screen land on the error boundary; keep the raw param then.
  let name = raw ?? '';
  try { name = decodeURIComponent(name); } catch { /* keep raw */ }
  const c = useColors();
  const claimOpen = useOpenClaim(); // 34C: stats-card double-push
  const all = useMatches();
  const goBack = () => { if (!claimBack()) return; if (router.canGoBack()) router.back(); else router.replace('/'); };
  // Opened from a match: that match first, with a switch to every match.
  const [scope, setScope] = useState<'match' | 'all'>(fromMatch ? 'match' : 'all');
  // Locked while a PlayerVideos cut runs (its busyRef, reported
  // synchronously): switching scope mid-cut changed matchId under the
  // cut and landed its spinner/note under the other scope's list —
  // the Batting/Bowling lock, one level up. The ref, not the state:
  // a fast cut-then-switch beats the render that disables the switch.
  const [videosBusy, setVideosBusy] = useState(false);
  const videosBusyRef = useRef(false);
  // Counted, not a plain flag: a cut outliving its PlayerVideos
  // instance (player renamed mid-cut) releases after a remounted
  // instance's cut has claimed, and must not unlock that cut.
  const videosBusyCount = useRef(0);
  const onVideosBusy = (busy: boolean) => {
    videosBusyCount.current = Math.max(0, videosBusyCount.current + (busy ? 1 : -1));
    videosBusyRef.current = videosBusyCount.current > 0;
    setVideosBusy(videosBusyRef.current);
  };
  const matchId = scope === 'match' ? fromMatch : undefined;
  const matches = useMemo(() => (matchId ? all.filter((m) => m.setup.id === matchId) : all), [all, matchId]);
  const links = usePlayerLinks();
  const teams = useTeams();
  const s = useMemo(() => {
    const rows = playerStats(matches.map(stateOf));
    // Career scope follows recorded team moves (item 71); a single match's
    // view stays exactly that match.
    const pool = matchId ? rows : mergeLinkedStats(rows, links);
    const found = pool.find((p) => same(p.name, name));
    if (found) return found;
    // playerStats only rows players who batted/bowled. A roster/squad
    // player who has not yet is still a real player: zero profile, never
    // "Player not found" (2026-12-21, every player in every team).
    for (const m of matches) {
      for (const t of m.setup.teams) {
        const p = t.players.find((pl) => same(pl.name, name));
        if (p) return zeroPlayerStats(p.name, t.name);
      }
    }
    if (!matchId) {
      for (const t of teams) {
        const p = t.players.find((pl) => same(pl, name));
        if (p) return zeroPlayerStats(p, t.name);
      }
    }
    return undefined;
  }, [matches, name, links, matchId, teams]);

  if (!s) {
    return (
      <Screen nav="matches">
        <Stack.Screen options={{ headerShown: false }} />
        <Empty emoji="🏏" title="Player not found" text="They may have been renamed or deleted." />
      </Screen>
    );
  }

  const bat = [
    ['RUNS', String(s.runs)],
    ['SR', s.balls ? strikeRate(s).toFixed(0) : '-'],
    ['AVG', battingAverage(s)?.toFixed(1) ?? '-'],
    ['4s / 6s', `${String(s.fours)} / ${String(s.sixes)}`],
  ];
  const bowl = [
    ['WKTS', String(s.wickets)],
    ['ECO', s.ballsBowled ? economy(s).toFixed(1) : '-'],
    ['BEST', s.bestRuns < 0 ? '-' : `${String(s.bestWickets)}/${String(s.bestRuns)}`],
  ];

  return (
    <Screen nav="matches">
      <Stack.Screen options={{ headerShown: false }} />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: space(5), marginBottom: space(4) }}>
        <Pressable accessibilityRole="button" accessibilityLabel="Back" hitSlop={10} onPress={goBack} style={{ width: 38, height: 38, alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name="arrow-back" size={24} color={c.text} />
        </Pressable>
        <Text style={{ color: c.text, fontSize: 26, fontWeight: '800', letterSpacing: -0.4 }} numberOfLines={1}>
          {s.name}
        </Text>
      </View>
      {/* Crisp stadium behind the player hero, fading into the page near the bottom only. */}
      <View style={{ position: 'relative', marginHorizontal: -space(5), paddingHorizontal: space(5), paddingTop: space(1), paddingBottom: space(4) }}>
        <View style={{ gap: space(4) }}>
          {fromMatch ? (
            <Segmented<'match' | 'all'>
              value={scope}
              disabled={videosBusy}
              onChange={(v) => { if (!videosBusyRef.current) setScope(v); }}
              options={[
                { value: 'match', label: 'This match' },
                { value: 'all', label: 'All matches' },
              ]}
            />
          ) : null}
          <Rise i={0}>
            <LinearGradient colors={['#EC2A45', '#C8102E', '#8E0A1F']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={{ borderRadius: 24, padding: space(5), gap: space(3) }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <View style={{ width: 54, height: 54, borderRadius: 27, borderWidth: 2.5, borderColor: '#FFC93C', backgroundColor: 'rgba(0,0,0,0.2)', alignItems: 'center', justifyContent: 'center' }}>
              <Text style={{ color: '#FFF', fontWeight: '900', fontSize: 22 }}>{s.name.slice(0, 1).toUpperCase()}</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={{ color: '#FFF', fontWeight: '800', fontSize: 22 }} numberOfLines={1}>
                {s.name}
              </Text>
              <Text style={{ color: 'rgba(255,255,255,0.8)' }} numberOfLines={1}>
                {s.team ? `${s.team} · ` : ''}{s.matches} match{s.matches === 1 ? '' : 'es'}
              </Text>
            </View>
          </View>
          {[bat, bowl].map((row, r) => (
            <View key={r} style={{ flexDirection: 'row', gap: 8 }}>
              {row.map(([k, v]) => (
                <View key={k} style={{ flex: 1, paddingVertical: 8, borderRadius: 14, alignItems: 'center', backgroundColor: 'rgba(0,0,0,0.16)' }}>
                  <Text style={{ color: '#FFC93C', fontWeight: '900', fontSize: 17 }}>{v}</Text>
                  <Text style={{ color: 'rgba(255,255,255,0.8)', fontWeight: '600', fontSize: 10, letterSpacing: 0.5 }}>{k}</Text>
                </View>
              ))}
            </View>
          ))}
        </LinearGradient>
      </Rise>
      <Rise i={1}>
        <PlayerVideos name={s.name} {...(matchId ? { matchId } : {})} onBusyChange={onVideosBusy} />
      </Rise>
      {/* His career stats as a shareable card (item 58). */}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Share stats card"
        onPress={() => { if (claimOpen()) router.push(`/player-card/${encodeURIComponent(s.name)}`+(matchId?'?matchId='+encodeURIComponent(matchId):'') as never); }}
        style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, backgroundColor: '#101B3A', borderRadius: 999, paddingVertical: 12 }}
      >
        <Ionicons name="share-social-outline" size={17} color="#FFC93C" />
        <Text style={{ color: '#FFF', fontWeight: '800', fontSize: 14 }}>Share stats card</Text>
      </Pressable>
        </View>
      </View>
    </Screen>
  );
}

/**
 * 44C: identity keying (see the other param screens): a param swap
 * reuses this component, carrying the previous identity's state in.
 */
export default function PlayerRoute() {
  const params = useLocalSearchParams<{ name?: string; match?: string }>();
  return <Player key={`${params.name ?? ''}|${params.match ?? ''}`} />;
}
