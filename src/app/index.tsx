import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useRef, useState } from 'react';
import { Alert, Linking, Pressable, View } from 'react-native';
import { Screen } from '@/ui/kit';
import { AppHeader } from '@/ui/AppHeader';
import { BatBallMark } from '@/ui/BrandMark';
import { openCreateSheet } from '@/ui/CreateSheet';
import { useOpenClaim } from '@/ui/MatchCards';
import { markBack } from '@/ui/backClaim';
import { Rise, Squish } from '@/ui/Motion';
import { installUpdate, useUpdate } from '@/update/useUpdate';
import { Text } from '@/ui/Text';
import { space, useColors } from '@/ui/tokens';
import { useRole } from '@/store/role';
import { ViewerHome } from '@/viewer/ViewerHome';
import RoleChoice from './role';

/** Tile icons are fixed navy like the Gemini design. */
const TILE_NAVY = '#1B2A5E';
/** Sharp light-blue stadium photo behind the home content (the old pale watercolour
    wash is what made the screen read milky and low-resolution). */
const STADIUM = require('../../assets/images/stadium-blue.jpg') as number;

/** The four Home tiles, built once: Home re-renders for the update banner
    and role state, and the tile definitions never change. */
const TILES: { icon: keyof typeof Ionicons.glyphMap; label: string; go: () => void }[] = [
  { icon: 'people', label: 'My Matches', go: () => router.push('/matches' as never) },
  { icon: 'trophy', label: 'My Tournaments', go: () => router.push('/tournaments' as never) },
  { icon: 'calendar', label: 'Future Events', go: () => router.push('/future' as never) },
  { icon: 'enter-outline', label: 'Join Match', go: () => router.push('/join' as never) },
];
const TILE_ROWS = [TILES.slice(0, 2), TILES.slice(2)];

/**
 * The front door (phase 8): the two roles part here. No role chosen yet →
 * the "Choose your role" screen; Just Watching → the read-only viewer home;
 * Match Organizer → the home below, exactly as it has always been.
 */
export default function Home() {
  const { role, loaded } = useRole();
  if (!loaded) {
    // The stored role is still being read: a plain page in the app's colours
    // rather than a flash of the wrong home (the launch intro covers this).
    return (
      <Screen>
        <StatusBar style="dark" />
      </Screen>
    );
  }
  if (role === null) return <RoleChoice />;
  if (role === 'viewer') return <ViewerHome />;
  return <OrganizerHome />;
}

/**
 * Home, Gemini style: navy header, the red NEW card, four tiles — and nothing below them.
 * Live matches, results, stats and the tools live on the Matches tab now, not here.
 */
function OrganizerHome() {
  const c = useColors();
  // Home only listens: the banner appears when the website genuinely lists a newer
  // build, and nothing stands here otherwise (FAISAL: a permanent "Check for update"
  // row sat on Home at all times — the manual check now lives quietly in Settings).
  const { update } = useUpdate();
  // True while a tapped update is being downloaded and hash-checked before opening.
  const [installing, setInstalling] = useState(false);
  // Synchronous twin: `installing` state lands after render, so a fast
  // double tap opened the no-checksum URL twice (and stacked two
  // blocked alerts on the checksum path).
  const installingRef = useRef(false);

  // Tap the banner: without a published checksum the URL opens as before; with one, the
  // APK is downloaded and hashed first, and only opens when the hash matches.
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

  // Two rows of two — FAISAL wants exactly four cards on Home. "Join Match" (renamed
  // from "Scoring") opens the Join screen: type the code of the match running on the
  // other device, or scan its QR — watching and remote scoring both start there.
  // Teams lives in the bottom nav, not here.
  // One claim across the tiles: a double tap pushed Join/Future twice.
  const claimTile = useOpenClaim();
  const rows = TILE_ROWS;

  return (
    <Screen nav="home">
      {/* Dark status-bar icons: the navy header sits below the safe-area bar
          on the off-white backdrop, so white icons vanished there
          (FAISAL, 2026-12-21). Light mode is forced app-wide. */}
      <StatusBar style="dark" />
      {/* Navy header: the shared top bar (AppHeader) — Home is the ONLY screen that
          carries it (FAISAL's ruling); every other screen uses its own title row. */}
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

      {/* The crisp stadium behind the new card and the tiles. Nothing lives below them.
          The fade into the page background is kept short and low (480–560) so the stadium
          stays sharp behind all the content — the old 200dp veil washed the whole lower
          half milky. */}
      <View style={{ position: 'relative', marginHorizontal: -space(5), paddingHorizontal: space(5), paddingTop: space(4), paddingBottom: space(4) }}>
        <Image source={STADIUM} style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 560 }} cachePolicy="memory-disk" contentFit="cover" />
        <LinearGradient colors={['transparent', c.bg]} style={{ position: 'absolute', top: 480, left: 0, right: 0, height: 80 }} />
        <View style={{ gap: space(4) }}>
          <Rise i={0}>
            <LinearGradient colors={['#EC2A45', '#C8102E', '#8E0A1F']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={{ borderRadius: 16, overflow: 'hidden', shadowColor: '#000', shadowOpacity: 0.16, shadowRadius: 10, shadowOffset: { width: 0, height: 6 }, elevation: 5 }}>
              <Pressable accessibilityRole="button" accessibilityLabel="New: create a match or tournament" onPress={() => openCreateSheet()} style={{ flexDirection: 'row', alignItems: 'center', flex: 1, paddingVertical: 8, paddingHorizontal: 8 }}>
                <BatBallMark width={104} height={104} />
                <View style={{ width: 1, alignSelf: 'stretch', backgroundColor: 'rgba(255,255,255,0.4)', marginHorizontal: 14 }} />
                <View style={{ flex: 1, alignItems: 'center' }}>
                  <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7} style={{ color: '#FFF', fontWeight: '900', fontSize: 50, textAlign: 'center' }}>+ NEW</Text>
                  <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7} style={{ color: 'rgba(255,255,255,0.9)', fontSize: 11, textAlign: 'center' }}>
                    Create a Match or Tournament
                  </Text>
                </View>
                <Ionicons name="chevron-forward" size={24} color="#FFF" />
              </Pressable>
            </LinearGradient>
          </Rise>

          {/* Narrower than full width on purpose (FAISAL: the full-width tiles looked
              "dead" and stretched): the 2×2 block sits centred with generous side
              margins, so each tile is compact. Labels still fit in full at 12. */}
          <View style={{ marginHorizontal: 28, gap: space(4) }}>
            {rows.map((row, ri) => (
              <Rise key={ri} i={ri + 1} style={{ flexDirection: 'row', gap: space(2) }}>
                {row.map((t) => (
                  <Pressable key={t.label} accessibilityRole="button" accessibilityLabel={t.label} onPress={() => { if (claimTile()) t.go(); }} style={{ flex: 1, backgroundColor: c.surface, borderRadius: 18, borderWidth: 1, borderColor: c.line, paddingVertical: 16, paddingHorizontal: 2, alignItems: 'center', gap: 3, shadowColor: '#000', shadowOpacity: 0.18, shadowRadius: 8, shadowOffset: { width: 0, height: 4 }, elevation: 4 }}>
                    <Ionicons name={t.icon} size={30} color={TILE_NAVY} />
                    {/* Issue 56: large system font must wrap/shrink the tile
                        label ("My Tournaments"), never truncate it. */}
                    <Text style={{ fontSize: 12, fontWeight: '700', color: c.text, textAlign: 'center' }} numberOfLines={2} adjustsFontSizeToFit minimumFontScale={0.75} maxFontSizeMultiplier={1.3}>
                      {t.label}
                    </Text>
                  </Pressable>
                ))}
              </Rise>
            ))}
          </View>
        </View>
      </View>

    </Screen>
  );
}
