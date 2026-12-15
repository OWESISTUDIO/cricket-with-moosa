import { Button , Card, Empty, LiveBadge, Screen, Section } from '@/ui/kit';
import { Ionicons } from '@expo/vector-icons';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Pressable, View } from 'react-native';
import { claimBack } from '@/ui/backClaim';
import { Text } from '@/ui/Text';
import { useMinuteNow } from '@/live/staleness';
import { pageLiveCodes, watchTournamentPage, type TournamentPage } from '@/live/tournamentPage';
import { setFollowTournament, useRole, useViewerPrefs } from '@/store/role';
import { radius, space, useColors } from '@/ui/tokens';

/**
 * One published tournament (item 82): its points table (per group when it
 * has groups), fixtures and results as the organizer published them, and
 * its matches in progress — a tap opens the existing live viewer, where
 * the score itself is fresh by the second. A viewer can follow the whole
 * tournament from here (item 94): it pins to the top of his directory and
 * this page — table, fixtures, results — is the page he follows into.
 */
function DirectoryTournament() {
  const c = useColors();
  const { code } = useLocalSearchParams<{ code?: string }>();
  const [page, setPage] = useState<TournamentPage | null>(null);
  const [connected, setConnected] = useState(false);
  const now = useMinuteNow();
  // The staleness rule applies here too: a live code whose match stopped
  // being scored over an hour ago is not live, however fresh the page is.
  const liveCodes = page ? pageLiveCodes(page, now) : [];
  const goBack = () => { if (!claimBack()) return; if (router.canGoBack()) router.back(); else router.replace('/directory'); };
  const { role } = useRole();
  const prefs = useViewerPrefs();
  const following = !!code && prefs.followTournaments.includes(code.toUpperCase());
  // Follow reads the stale `following` until prefs re-render: a fast
  // double tap sent follow twice instead of follow-then-unfollow (the
  // directory list's star already claims; this page's button did not).
  // Live rows share one open claim so a double tap pushes once.
  const followBusyRef = useRef(false);
  const [followBusy, setFollowBusy] = useState(false);
  const lastOpenRef = useRef(0);
  const claimOpen = () => {
    if (Date.now() - lastOpenRef.current < 1000) return false;
    lastOpenRef.current = Date.now();
    return true;
  };
  const toggleFollow = async () => {
    if (!code || followBusyRef.current) return;
    followBusyRef.current = true;
    setFollowBusy(true);
    try {
      await setFollowTournament(code, !following);
    } finally {
      followBusyRef.current = false;
      setFollowBusy(false);
    }
  };

  const [retry,setRetry]=useState(0);
  useEffect(() => {
    if (!code) return;
    return watchTournamentPage(code, setPage, setConnected);
  }, [code,retry]);

  return (
    <Screen>
      <Stack.Screen options={{ headerShown: false }} />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: space(5), marginBottom: space(2) }}>
        <Pressable accessibilityRole="button" accessibilityLabel="Back" hitSlop={10} onPress={goBack} style={{ width: 38, height: 38, alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name="arrow-back" size={24} color={c.text} />
        </Pressable>
        <Text style={{ color: c.text, fontSize: 26, fontWeight: '800', letterSpacing: -0.4 }} numberOfLines={1}>
          {page?.name ?? 'Tournament'}
        </Text>
      </View>

      {!page ? (
        <Empty
          emoji="🏆"
          action={<Button title="Retry" onPress={()=>setRetry(n=>n+1)}/>} title={connected ? 'Page unavailable or delayed' : 'Connecting…'}
          text={
            connected
              ? 'This tournament is not in the public directory — its organizer may have taken it private, or the code is wrong.'
              : 'Looking for the tournament…'
          }
        />
      ) : (
        <View style={{ gap: space(4) }}>
          <Text style={{ color: c.muted, fontSize: 13.5, marginLeft: 50 }}>
            {page.teams.length} teams · {page.overs} overs{page.series ? ' · Series' : ''} · Page updated by the organizer{' '}
            {new Date(page.updatedAt).toLocaleString(undefined, { day: 'numeric', month: 'short',hour:'2-digit',minute:'2-digit' })}
          </Text>

          {role === 'viewer' ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={following ? 'Unfollow this tournament' : 'Follow this tournament'}
              accessibilityState={{ disabled: followBusy }}
              disabled={followBusy}
              onPress={() => void toggleFollow()}
              style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, marginLeft: 50, paddingVertical: 11, borderRadius: 999, backgroundColor: following ? c.surface2 : '#101B3A', borderWidth: 1, borderColor: c.line }}
            >
              <Ionicons name={following ? 'star' : 'star-outline'} size={17} color={following ? '#B8860B' : '#FFC93C'} />
              <Text style={{ color: following ? c.text : '#FFF', fontWeight: '800', fontSize: 13.5 }}>{following ? 'Following — tap to unfollow' : 'Follow this tournament'}</Text>
            </Pressable>
          ) : null}

          {liveCodes.length ? (
            <>
              <Section title="Live now" />
              <View style={{ gap: space(2) }}>
                {liveCodes.map((liveCode) => (
                  <Pressable
                    key={liveCode}
                    accessibilityRole="button"
                    accessibilityLabel={`Watch live match ${liveCode}`}
                    onPress={() => { if (claimOpen()) router.push(`/live/${liveCode}` as never); }}
                    style={{ flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: c.surface, borderWidth: 1, borderColor: c.line, borderRadius: radius.lg, paddingHorizontal: space(4), paddingVertical: 12 }}
                  >
                    <Text style={{ flex: 1, color: c.text, fontWeight: '700', fontSize: 14.5 }}>Watch the live match</Text>
                    <LiveBadge />
                  </Pressable>
                ))}
              </View>
            </>
          ) : null}

          {page.tables.map((tb, ti) => (
            <View key={ti} style={{ gap: space(2) }}>
              <Section title={tb.group ? `Points table · Group ${tb.group}` : 'Points table'} />
              <Card style={{ backgroundColor: c.surface, borderColor: c.line, borderRadius: radius.lg, shadowOpacity: 0, elevation: 0, padding: 0, overflow: 'hidden' }}>
                <View style={{ flexDirection: 'row', paddingHorizontal: space(4), paddingVertical: space(3), backgroundColor: c.surface2 }}>
                  <Text style={{ flex: 1, color: c.muted, fontWeight: '700', fontSize: 12 }}>TEAM</Text>
                  {['P', 'W', 'L', 'PTS', 'NRR'].map((h) => (
                    <Text key={h} style={{ width: h === 'NRR' ? 52 : 30, textAlign: 'right', color: c.muted, fontWeight: '700', fontSize: 12 }}>
                      {h}
                    </Text>
                  ))}
                </View>
                {tb.rows.map((r, i) => (
                  <View key={r.name} style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: space(4), paddingVertical: space(3), borderTopWidth: 1, borderTopColor: c.line }}>
                    <Text style={{ width: 18, color: c.muted, fontWeight: '800' }}>{i + 1}</Text>
                    <Text style={{ flex: 1, color: c.text, fontWeight: '600' }} numberOfLines={1}>
                      {r.name}
                    </Text>
                    <Text style={{ width: 30, textAlign: 'right', color: c.muted }}>{r.played}</Text>
                    <Text style={{ width: 30, textAlign: 'right', color: c.muted }}>{r.won}</Text>
                    <Text style={{ width: 30, textAlign: 'right', color: c.muted }}>{r.lost}</Text>
                    <Text style={{ width: 30, textAlign: 'right', color: c.text, fontWeight: '900' }}>{r.points}</Text>
                    <Text style={{ width: 52, textAlign: 'right', color: r.nrr >= 0 ? c.primary : c.danger, fontWeight: '600' }}>
                      {r.nrr >= 0 ? '+' : ''}
                      {r.nrr.toFixed(2)}
                    </Text>
                  </View>
                ))}
              </Card>
            </View>
          ))}

          {page.results.length ? (
            <>
              <Section title="Results" />
              <Card style={{ backgroundColor: c.surface, borderColor: c.line, borderRadius: radius.lg, shadowOpacity: 0, elevation: 0, padding: space(4), gap: 6 }}>
                {page.results.map((r, i) => (
                  <Text key={i} style={{ color: c.text, fontSize: 13.5 }}>
                    {r}
                  </Text>
                ))}
              </Card>
            </>
          ) : null}

          {page.fixtures.length ? (
            <>
              <Section title="Fixtures" />
              <Card style={{ backgroundColor: c.surface, borderColor: c.line, borderRadius: radius.lg, shadowOpacity: 0, elevation: 0, padding: space(4), gap: 6 }}>
                {page.fixtures.map((f, i) => (
                  <Text key={i} style={{ color: c.text, fontSize: 13.5 }}>
                    {f}
                  </Text>
                ))}
              </Card>
            </>
          ) : null}
        </View>
      )}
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
export default function DirectoryTournamentRoute() {
  const params = useLocalSearchParams<{ code?: string }>();
  return <DirectoryTournament key={params.code ?? ''} />;
}
