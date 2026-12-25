import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useRef, useState } from 'react';
import { Alert, Linking, Pressable, View } from 'react-native';
import { Screen } from '@/ui/kit';
import { AppHeader } from '@/ui/AppHeader';
import { useOpenClaim } from '@/ui/MatchCards';
import { markBack } from '@/ui/backClaim';
import { Rise, Squish } from '@/ui/Motion';
import { installUpdate, useUpdate } from '@/update/useUpdate';
import { Text } from '@/ui/Text';
import { space, useColors } from '@/ui/tokens';
import { useDirectory } from '@/live/useDirectory';
import { watchTeamPage, type TeamPage } from '@/live/teamPage';
import { useViewerPrefs } from '@/store/role';
import { liveCardForTeam, otherLiveCards } from './homeCard';

/** Tile icons are fixed navy like the Gemini design (same as the organizer home). */
const TILE_NAVY = '#1B2A5E';
/** The same stadium photo the organizer home carries. */
const STADIUM = require('../../assets/images/stadium-blue.jpg') as number;

/**
 * The viewer's home (phase 8 polish): the organizer home's twin — the same navy
 * AppHeader (wordmark + settings gear), the same stadium behind the tiles, the
 * same tile block and the same bottom bar. Two things differ, by design:
 * there is NO red NEW card (a viewer creates nothing), and the tiles are the
 * watching places — live matches, his team, public tournaments. Nothing here
 * creates, scores or streams — and nothing here asks for a code: watching
 * needs no code (FAISAL's ruling), the code is only for scoring.
 *
 * Above the tiles sits his team's card (item 88): the followed team LIVE
 * with a way straight into the match, or its next fixture when it is not
 * playing — and under the tiles, every other live match surfaces too, so a
 * live game is never more than one tap from this screen.
 */
export function ViewerHome() {
  const c = useColors();
  // Same update banner as the organizer home: it appears only when the website
  // genuinely lists a newer build (the quiet manual check lives in Settings).
  const { update } = useUpdate();
  const [installing, setInstalling] = useState(false);
  // Synchronous twin: `installing` state lands after render, so a fast
  // double tap opened the no-checksum URL twice (and stacked two
  // blocked alerts on the checksum path).
  const installingRef = useRef(false);
  const prefs = useViewerPrefs();
  // The public live list (the same one the Watch tab shows) and the followed
  // team's published page — the two things the team card is made of.
  const { cards } = useDirectory(true);
  // The page is tagged with the code that fetched it, so a previous team's
  // page is never rendered for the team now followed (the My Team screen's
  // pattern — and no state is reset inside the effect).
  const [foundPage, setFoundPage] = useState<{ code: string; page: TeamPage } | null>(null);
  useEffect(() => {
    if (!prefs.followCode) return;
    const code = prefs.followCode;
    return watchTeamPage(code, (page) => setFoundPage({ code, page }));
  }, [prefs.followCode]);
  // Issue 44: a follower holding the legacy (pre-rename-safe) code
  // still lands on the page; the page carries both codes.
  const teamPage = foundPage && foundPage.code === prefs.followCode ? foundPage.page : null;

  const teamLive = teamPage ? liveCardForTeam(cards, teamPage.name, [teamPage.code, teamPage.legacyCode ?? '', prefs.followCode]) : undefined;
  const others = otherLiveCards(cards, teamLive?.code);

  const onUpdateTap = async () => {
    if (!update || installingRef.current) return;
    installingRef.current = true;
    try {
    if (!update.sha256) {
      void Linking.openURL(update.url);
      return;
    }
    setInstalling(true);
    const result = await installUpdate(update);
    setInstalling(false);
    if (result.status === 'blocked') {
      Alert.alert(
        result.reason === 'mismatch' ? 'Update blocked' : 'Could not verify update',
        result.reason === 'mismatch'
          ? 'The downloaded file did not match the published checksum, so it was not installed. Please try again later.'
          : 'The update could not be checked before installing, so it was not opened. Check your connection and try again.',
        [{ text: 'OK', onPress: () => markBack() }], // 35C: alert-dismiss fallthrough
      );
    }
    } finally {
      // Hold the claim a second (36C): the no-checksum path returned
      // synchronously after void openURL, releasing the ref before the
      // double tap's second tap — the browser opened twice.
      setTimeout(() => { installingRef.current = false; }, 1000);
    }
  };

  // The three watching places — each is one of this role's other tabs (replace,
  // like the organizer's tiles). There is deliberately no fourth tile: the old
  // "Watch by Code" went when watching stopped needing a code, and a Results
  // tile has no flow to stand on yet — a finished match leaves the public list
  // the moment it ends (its card is unpublished), so there is no code-free
  // results list to open. Tournaments takes the full-width second row instead.
  const claimTile = useOpenClaim();
  const tiles: { icon: keyof typeof Ionicons.glyphMap; label: string; go: () => void }[] = [
    { icon: 'play-circle', label: 'Watch Live', go: () => router.replace('/viewer' as never) },
    { icon: 'people', label: 'My Team', go: () => router.replace('/viewer/team' as never) },
    { icon: 'trophy', label: 'Tournaments', go: () => router.replace('/directory' as never) },
  ];
  const rows = [tiles.slice(0, 2), tiles.slice(2)];

  return (
    <Screen nav="home">
      {/* Dark icons: the navy header sits below the safe-area status bar. */}
      <StatusBar style="dark" />
      <AppHeader />

      {update ? (
        <Squish accessibilityRole="button" accessibilityLabel={`Update available, version ${update.version}`} onPress={() => void onUpdateTap()} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: '#E8F6EE', borderWidth: 1, borderColor: '#BFE6CB', borderRadius: 16, padding: 12, marginBottom: space(3), marginTop: space(3) }}>
          <Ionicons name="arrow-down-circle" size={22} color="#1E7A4C" />
          <View style={{ flex: 1 }}>
            <Text style={{ fontWeight: '800' }}>Update available · {update.version}</Text>
            <Text style={{ color: c.muted, fontSize: 12 }} numberOfLines={1}>
              {installing ? 'Downloading & checking the file…' : update.notes ?? 'Tap to download the new version'}
            </Text>
            {update.sha256 ? null : (
              <Text style={{ color: '#9A6A00', fontSize: 12 }}>Not integrity-checked — no checksum was published for this version.</Text>
            )}
          </View>
          <Ionicons name="chevron-forward" size={18} color={c.muted} />
        </Squish>
      ) : null}

      {/* The stadium behind the tiles, faded into the page exactly like Home's.
          No NEW card above them — his team's card (item 88) sits there instead. */}
      <View style={{ position: 'relative', marginHorizontal: -space(5), paddingHorizontal: space(5), paddingTop: space(4), paddingBottom: space(4) }}>
        <Image source={STADIUM} style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 640 }} cachePolicy="memory-disk" contentFit="cover" />
        <LinearGradient colors={['transparent', c.bg]} style={{ position: 'absolute', top: 560, left: 0, right: 0, height: 80 }} />
        <View style={{ marginHorizontal: 28, marginBottom: space(4) }}>
          {teamLive ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Watch ${teamPage?.name ?? 'your team'} live`}
              onPress={() => { if (claimTile()) router.push(`/live/${teamLive.code}` as never); }}
              style={{ backgroundColor: c.surface, borderRadius: 18, borderWidth: 1, borderColor: c.line, padding: 14, gap: 5, shadowColor: '#000', shadowOpacity: 0.18, shadowRadius: 8, shadowOffset: { width: 0, height: 4 }, elevation: 4 }}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <View style={{ backgroundColor: '#E5383B', borderRadius: 999, paddingHorizontal: 9, paddingVertical: 3 }}>
                  <Text style={{ color: '#FFF', fontWeight: '800', fontSize: 11 }}>● LIVE</Text>
                </View>
                <Text style={{ flex: 1, color: c.text, fontWeight: '800', fontSize: 14.5 }} numberOfLines={1}>
                  {teamPage?.name}
                </Text>
                <View style={{ backgroundColor: '#D62828', borderRadius: 999, paddingHorizontal: 12, paddingVertical: 5 }}>
                  <Text style={{ color: '#FFF', fontWeight: '800', fontSize: 12 }}>Watch</Text>
                </View>
              </View>
              <Text style={{ color: c.muted, fontSize: 13 }} numberOfLines={1}>
                {teamLive.teams[0]?.name ?? ''} v {teamLive.teams[1]?.name ?? ''}
              </Text>
              {teamLive.score ? <Text style={{ color: c.text, fontWeight: '800', fontSize: 15 }}>{teamLive.score}</Text> : null}
            </Pressable>
          ) : teamPage ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`My team ${teamPage.name}`}
              onPress={() => { if (claimTile()) router.replace('/viewer/team' as never); }}
              style={{ backgroundColor: c.surface, borderRadius: 18, borderWidth: 1, borderColor: c.line, padding: 14, gap: 5, shadowColor: '#000', shadowOpacity: 0.18, shadowRadius: 8, shadowOffset: { width: 0, height: 4 }, elevation: 4 }}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <View style={{ width: 12, height: 12, borderRadius: 6, backgroundColor: teamPage.colour }} />
                <Text style={{ flex: 1, color: c.text, fontWeight: '800', fontSize: 15 }} numberOfLines={1}>
                  {teamPage.name}
                </Text>
                <Ionicons name="chevron-forward" size={17} color={c.muted} />
              </View>
              <Text style={{ color: c.muted, fontSize: 13 }} numberOfLines={2}>
                {teamPage.nextFixture
                  ? `Next match · ${teamPage.nextFixture.text}${teamPage.nextFixture.when ? ` · ${teamPage.nextFixture.when}` : ''}`
                  : teamPage.fixtures[0]
                    ? `Next fixture · ${teamPage.fixtures[0]}`
                    : `Played ${String(teamPage.record.played)} · Won ${String(teamPage.record.won)} · Lost ${String(teamPage.record.lost)}`}
              </Text>
            </Pressable>
          ) : (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Follow your team"
              onPress={() => { if (claimTile()) router.replace('/viewer/team' as never); }}
              style={{ backgroundColor: c.surface, borderRadius: 18, borderWidth: 1, borderColor: c.line, padding: 14, gap: 4, shadowColor: '#000', shadowOpacity: 0.18, shadowRadius: 8, shadowOffset: { width: 0, height: 4 }, elevation: 4 }}
            >
              <Text style={{ color: c.text, fontWeight: '800', fontSize: 15 }}>Follow your team</Text>
              <Text style={{ color: c.muted, fontSize: 13 }}>Its matches, results and your own stats — right here on your home.</Text>
            </Pressable>
          )}
        </View>
        {/* Same compact centred block as the organizer home (28dp side margins):
            two tiles on the first row, Tournaments full-width on the second. */}
        <View style={{ marginHorizontal: 28, gap: space(4) }}>
          {rows.map((row, ri) => (
            <Rise key={ri} i={ri} style={{ flexDirection: 'row', gap: space(2) }}>
              {row.map((t) => (
                <Pressable key={t.label} accessibilityRole="button" accessibilityLabel={t.label} onPress={() => { if (claimTile()) t.go(); }} style={{ flex: 1, backgroundColor: c.surface, borderRadius: 18, borderWidth: 1, borderColor: c.line, paddingVertical: 18, paddingHorizontal: 2, alignItems: 'center', gap: 8, shadowColor: '#000', shadowOpacity: 0.18, shadowRadius: 8, shadowOffset: { width: 0, height: 4 }, elevation: 4 }}>
                  <Ionicons name={t.icon} size={30} color={TILE_NAVY} />
                  <Text style={{ fontSize: 12, fontWeight: '700', color: c.text }} numberOfLines={1}>
                    {t.label}
                  </Text>
                </Pressable>
              ))}
            </Rise>
          ))}
        </View>
      </View>

      {/* Every other live match surfaces here too (item 88): a live game is
          one tap from home, whoever is playing it. */}
      {others.length ? (
        <View style={{ gap: space(2), marginTop: space(2) }}>
          <Text style={{ color: c.text, fontWeight: '800', fontSize: 16 }}>Live now</Text>
          {others.map((card) => (
            <Pressable
              key={card.code}
              accessibilityRole="button"
              accessibilityLabel={card.title}
              onPress={() => { if (claimTile()) router.push(`/live/${card.code}` as never); }}
              style={{ backgroundColor: c.surface, borderWidth: 1, borderColor: c.line, borderRadius: 18, paddingHorizontal: 14, paddingVertical: 11, gap: 3 }}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: '#E5383B' }} />
                <Text style={{ flex: 1, color: c.text, fontWeight: '800', fontSize: 14 }} numberOfLines={1}>
                  {card.title}
                </Text>
                {card.score ? <Text style={{ color: c.text, fontWeight: '800', fontSize: 13.5 }}>{card.score}</Text> : null}
              </View>
              <Text style={{ color: c.muted, fontSize: 12.5 }} numberOfLines={1}>
                {card.teams[0]?.name ?? ''} v {card.teams[1]?.name ?? ''}
              </Text>
            </Pressable>
          ))}
          {cards.length > others.length + (teamLive ? 1 : 0) ? (
            <Pressable accessibilityRole="button" accessibilityLabel="See all live matches" onPress={() => { if (claimTile()) router.replace('/viewer' as never); }} style={{ alignItems: 'center', paddingVertical: 6 }}>
              <Text style={{ color: c.primary, fontWeight: '800', fontSize: 13.5 }}>See all live matches</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
    </Screen>
  );
}
