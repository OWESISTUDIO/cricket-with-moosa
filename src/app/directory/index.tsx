import { TextInput , Text } from '@/ui/Text';
import { Ionicons } from '@expo/vector-icons';
import { Stack, router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Pressable, View } from 'react-native';
import { claimBack } from '@/ui/backClaim';
import { useMinuteNow } from '@/live/staleness';
import { pageLiveCodes, watchTournamentDirectory, type TournamentPage } from '@/live/tournamentPage';
import { setFollowTournament, useRole, useViewerPrefs } from '@/store/role';
import { Empty, Screen, Section } from '@/ui/kit';
import { radius, space, useColors } from '@/ui/tokens';

/**
 * The public tournaments directory (item 82): every tournament an organizer
 * has left public, as published pages — name, teams, and whether a match is
 * live on it right now. Opening one shows its table, fixtures and results;
 * its live matches open the live viewer. Read-only, like the rest of the
 * viewer's world. A viewer can also FOLLOW a tournament (item 94): the
 * star on a card pins it to the top of this list, remembered on his phone.
 */
/**
 * One open claim per card code, shared with its nested follow star (the
 * match cards' lesson): on web the star's click bubbles to the card, so
 * following a tournament also opened it; a fast double tap pushed twice.
 */
function useOpenClaims() {
  const lastOpenRef = useRef(new Map<string, number>());
  return (code: string) => {
    if (Date.now() - (lastOpenRef.current.get(code) ?? 0) < 1000) return false;
    lastOpenRef.current.set(code, Date.now());
    return true;
  };
}

export default function TournamentDirectory() {
  const [query,setQuery]=useState('');
  const c = useColors();
  const [allPages, setPages] = useState<TournamentPage[]>([]);
  const [connected, setConnected] = useState(false);
  const now = useMinuteNow();
  const goBack = () => { if (!claimBack()) return; if (router.canGoBack()) router.back(); else router.replace('/'); };
  // For a viewer this page is a tab root (the Tournaments tab): it carries the
  // viewer's bottom bar and needs no back arrow. An organizer arrives here
  // pushed from his own Tournaments, so his page keeps the back arrow and no bar.
  const { role } = useRole();
  const isViewer = role === 'viewer';
  const prefs = useViewerPrefs();
  const pages=allPages.filter(x=>[x.name,x.code,...x.teams.map(t=>t.name)].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
  const followedPages = isViewer ? pages.filter((p) => prefs.followTournaments.includes(p.code)) : [];
  const restPages = isViewer ? pages.filter((p) => !prefs.followTournaments.includes(p.code)) : pages;

  useEffect(() => watchTournamentDirectory(setPages, setConnected), []);
  const claimOpen = useOpenClaims();

  const card = (p: TournamentPage) => {
    const followed = prefs.followTournaments.includes(p.code);
    return (
      <Pressable
        key={p.code}
        accessibilityRole="button"
        accessibilityLabel={p.name}
        onPress={() => { if (claimOpen(p.code)) router.push(`/directory/${p.code}` as never); }}
        style={{ backgroundColor: c.surface, borderWidth: 1, borderColor: c.line, borderRadius: radius.lg, paddingHorizontal: space(4), paddingVertical: 12, gap: 3 }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Ionicons name="trophy" size={17} color="#B8860B" />
          <Text style={{ flex: 1, color: c.text, fontWeight: '800', fontSize: 15 }} numberOfLines={1}>
            {p.name}
          </Text>
          {pageLiveCodes(p, now).length ? (
            <View style={{ backgroundColor: '#E5383B', borderRadius: 999, paddingHorizontal: 9, paddingVertical: 3 }}>
              <Text style={{ color: '#FFF', fontWeight: '800', fontSize: 11 }}>● LIVE</Text>
            </View>
          ) : null}
          {isViewer ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={followed ? `Unfollow ${p.name}` : `Follow ${p.name}`}
              hitSlop={8}
              onPress={() => { if (claimOpen(p.code)) void setFollowTournament(p.code, !followed); }}
              style={{ padding: 2 }}
            >
              <Ionicons name={followed ? 'star' : 'star-outline'} size={21} color={followed ? '#B8860B' : c.muted} />
            </Pressable>
          ) : null}
        </View>
        <Text style={{ color: c.muted, fontSize: 13 }} numberOfLines={1}>
          {p.teams.length} teams · {p.overs} overs{p.series ? ' · Series' : ''}
        </Text>
        <Text style={{ color: c.muted, fontSize: 12 }} numberOfLines={1}>
          {p.teams.map((tm) => tm.name).join(' · ')}
        </Text>
      </Pressable>
    );
  };

  return (
    <Screen nav={isViewer ? 'tournaments' : undefined}>
      <Stack.Screen options={{ headerShown: false }} />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: space(5), marginBottom: space(2) }}>
        {isViewer ? null : (
          <Pressable accessibilityRole="button" accessibilityLabel="Back" hitSlop={10} onPress={goBack} style={{ width: 38, height: 38, alignItems: 'center', justifyContent: 'center' }}>
            <Ionicons name="arrow-back" size={24} color={c.text} />
          </Pressable>
        )}
        <Text style={{ color: c.text, fontSize: 26, fontWeight: '800', letterSpacing: -0.4 }}>Tournaments</Text>
      </View>
      <Text style={{ color: c.muted, fontSize: 15, marginBottom: space(4), marginLeft: isViewer ? 0 : 50 }}>
        {connected ? 'Public tournaments from organizers everywhere' : 'Connecting…'}
      </Text>
      <TextInput value={query} onChangeText={setQuery} placeholder="Tournament, team or code" accessibilityLabel="Tournament, team or code" placeholderTextColor={c.muted} style={{padding:12,color:c.text,backgroundColor:c.surface2,borderRadius:12,marginBottom:12}}/>
      {pages.length ? (
        <View style={{ gap: space(4) }}>
          {followedPages.length ? (
            <View style={{ gap: space(2) }}>
              <Section title="Following" />
              {followedPages.map(card)}
            </View>
          ) : null}
          {restPages.length ? (
            <View style={{ gap: space(2) }}>
              {followedPages.length ? <Section title="Other tournaments" /> : null}
              {restPages.map(card)}
            </View>
          ) : null}
        </View>
      ) : (
        <Empty
          emoji="🏆"
          title={connected ? 'No public tournaments right now' : 'Connecting…'}
          text={
            connected
              ? 'When an organizer runs a public tournament it appears here with its table, fixtures and live matches.'
              : 'Finding the public tournaments…'
          }
        />
      )}
    </Screen>
  );
}
