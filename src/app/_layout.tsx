import { BackgroundLiveControl } from '@/camera/BackgroundLiveControl';
import {
  Poppins_400Regular,
  Poppins_400Regular_Italic,
  Poppins_500Medium,
  Poppins_600SemiBold,
  Poppins_700Bold,
  Poppins_700Bold_Italic,
  Poppins_800ExtraBold,
  Poppins_800ExtraBold_Italic,
  useFonts,
} from '@expo-google-fonts/poppins';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { loadAsync as loadFontAsync } from 'expo-font';
import { Stack, router, type ErrorBoundaryProps } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { Appearance, AppState, BackHandler, Platform, Pressable, View } from 'react-native';
import { cameraBackOwned, claimBack, runBackLayer } from '@/ui/backClaim';
import { Text } from '@/ui/Text';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { allMatches, loadMatches } from '@/store/matches';
import { loadTeams } from '@/team/teams';
import { startTeamHosts } from '@/team/host';
import { loadTournaments } from '@/store/tournaments';
import { loadRole, loadViewerPrefs } from '@/store/role';
import { LiveAlertWatcher } from '@/live/LiveAlertWatcher';
import { loadScoreboardSize } from '@/design/scoreboardSize';
import { useColors } from '@/ui/tokens';
import { CreateSheet } from '@/ui/CreateSheet';
import { LaunchIntro } from '@/ui/LaunchIntro';
import { startProConfig } from '@/pro/config';
import { refreshPro } from '@/pro/license';

export default function RootLayout() {
  const c = useColors();
  // The app's face. If loading fails the system font is used rather than a blank screen.
  // Only the faces the first screen actually paints gate it (the five upright
  // Poppins weights + Ionicons): the three italics and MaterialCommunityIcons
  // (a 1.3 MB font, used by the ErrorBoundary and a few inner screens, never
  // Home/role/viewer) load in the background below, in parallel — they are
  // in long before the intro ends, but a slow load of either no longer holds
  // the first screen (and the intro clock) hostage.
  const [fontsLoaded, fontError] = useFonts({
    Poppins_400Regular,
    Poppins_500Medium,
    Poppins_600SemiBold,
    Poppins_700Bold,
    Poppins_800ExtraBold,
    // Icon font loads with the rest, so a slow first fetch is waited for (or skipped) here
    // instead of surfacing as an error from inside an icon.
    ...Ionicons.font,
  });

  useEffect(() => {
    // The deferred faces (see above). A failure is silent, exactly as a
    // fontError above falls back to the system font.
    loadFontAsync({
      Poppins_400Regular_Italic,
      Poppins_700Bold_Italic,
      Poppins_800ExtraBold_Italic,
      ...MaterialCommunityIcons.font,
    }).catch(() => undefined);
  }, []);

  useEffect(() => {
    // Force light even when the phone is in dark mode: OS dialogs, pickers
    // and chrome follow Appearance, not just our palette.
    try {
      Appearance.setColorScheme('light');
    } catch {
      // Older/web runtimes without the setter: palette + app.json still pin light.
    }
  }, []);

  useEffect(() => {
    loadMatches()
      .then(() => {
        startTeamHosts();
        // Teams load after matches so a first run can import the teams already in them.
        return loadTeams(allMatches());
      })
      .then(() => {
        // Saved logos get one background-removal pass (FAISAL, 2026-12-09):
        // a gallery logo saved before the cleaner existed has its white box
        // taken off in the background, once — already-cleaned files are
        // skipped, and a failure never surfaces here.
        import('@/team/logoBgClean')
          .then((m) => m.cleanStoredLogos())
          .catch(() => undefined);
      })
      .catch((e: unknown) => console.error(e));
    // The two-role front door (phase 8): which role this phone chose, and a
    // viewer's follow choices — the home gate reads both.
    loadRole().catch(() => undefined);
    loadViewerPrefs().catch(() => undefined);
    // Pro: this phone's licence (the trial/paid gate reads it, so it stays
    // immediate; the owner's latest prices are the deferred part below).
    refreshPro().catch(() => undefined);
    // Nothing here is read by the first screen, so none of it competes with
    // the first paint / intro for CPU and storage: tournaments, the
    // scoreboard size choice (item 85 — read well before the camera or a
    // live page first asks for it), and the Pro price/revoke clients.
    const deferred = setTimeout(() => {
      loadTournaments().catch((e: unknown) => console.error(e));
      loadScoreboardSize().catch(() => undefined);
      startProConfig().catch(() => undefined);
    }, 400);
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') refreshPro().catch(() => undefined);
    });
    return () => {
      clearTimeout(deferred);
      subscription.remove();
    };
  }, []);

  // The intro starts at once (same dark as the splash) while the fonts load underneath; the
  // app itself appears once they are in. The intro stays mounted in one place throughout.
  const ready = fontsLoaded || !!fontError;

  // Plain-screen hardware back (48C, the residual 47C left after scoping
  // the camera): Android back popped with no claim, so a fast second
  // press popped the screen underneath too, and a press right after a
  // sheet close / programmatic pop (markBack) was not eaten the way an
  // in-screen Back tap is. One claim handler here covers every plain
  // screen instead of a per-screen sweep. Registration order is the
  // whole trick: RN calls handlers last-registered first, and Expo
  // Router's NavigationContainer registers its own — this handler must
  // sit on top of it. 51C: it registers at once AND re-registers a tick
  // later (the tick covers whichever order the container's effect ran
  // in), and re-runs when `ready` flips, because the Stack — and so the
  // container — only mounts once the fonts land; the old per-pathname
  // tick left a window on every navigation where the container's
  // handler was on top and popped unclaimed, past the busy layer, and
  // before the first navigation it could sit on top for good. Nothing
  // in the handler is pathname-shaped any more, so it never needs
  // re-registering for a navigation: the camera falls through by its
  // noted ownership alone (50C) — the old /camera/ pathname exemption
  // also exempted the camera route's match-not-found face (no studio
  // mounted, nothing owning back), whose press the container popped
  // unclaimed. A focused studio's guarded states (preparing, Adjust,
  // scoring, modals) all arise after its focus effect notes ownership;
  // before that, this handler's claim-and-pop is the same outcome its
  // own handler gives. Modal sheets/dialogs still own Android back
  // through onRequestClose (the native dialog takes the press before
  // JS handlers). Nothing behind the screen returns false before
  // claiming, so the system default (exit) is never eaten by a recent
  // markBack. 49C, the per-screen sweep 42C flagged: the focused
  // screen's registered back layer (useBackLayer) is asked before the
  // pop, so a busy lock eats the press and a non-modal layer (wizard
  // step, join scan view, viewer preview, selection mode) peels —
  // exactly what the in-screen Back does. The layer is asked before
  // canGoBack because a tab root (viewer preview, matches selection)
  // has nothing behind it yet still has a layer to peel; the claim
  // still sits after canGoBack, so exit is never eaten by a recent
  // markBack.
  useEffect(() => {
    if (Platform.OS !== 'android') return undefined;
    const handler = () => {
      if (cameraBackOwned()) return false;
      if (runBackLayer()) return true;
      if (!router.canGoBack()) return false;
      if (!claimBack()) return true;
      router.back();
      return true;
    };
    let sub = BackHandler.addEventListener('hardwareBackPress', handler);
    const t = setTimeout(() => {
      sub.remove();
      sub = BackHandler.addEventListener('hardwareBackPress', handler);
    }, 0);
    return () => {
      clearTimeout(t);
      sub.remove();
    };
  }, [ready]);

  return (
    <SafeAreaProvider>
      {/* Light mode forced (FAISAL, 2026-12-21): palette is light-only,
          userInterfaceStyle is pinned light in app.json, Appearance is set
          light below, and the status bar always takes dark icons. */}
      <StatusBar style="dark" />
      {ready ? (
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: c.bg },
          headerTintColor: c.text,
          headerShadowVisible: false,
          headerTitleStyle: { fontFamily: fontsLoaded ? 'Poppins_700Bold' : undefined, fontWeight: fontsLoaded ? undefined : '700' },
          contentStyle: { backgroundColor: c.bg },
          // Always a way out: back when there is a page behind, otherwise home (a page opened
          // straight from a link or after a replace has nothing behind it).
          headerLeft: ({ canGoBack }) => (
            <Pressable
              accessibilityLabel={canGoBack ? 'Back' : 'Home'}
              hitSlop={10}
              onPress={() => {
                if (!claimBack()) return;
                if (canGoBack) router.back();
                else router.replace('/');
              }}
              style={{ width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center', marginRight: 6 }}
            >
              <Ionicons name={canGoBack ? 'arrow-back' : 'home-outline'} size={22} color={c.text} />
            </Pressable>
          ),
          // No side-sliding between screens (FAISAL: it made the app feel slow) — a
          // short fade only, so moving around feels instant.
          animation: 'fade',
          animationDuration: 150,
        }}
      >
        <Stack.Screen name="index" options={{ title: 'Cricket with Moosa', headerShown: false, animation: 'fade' }} />
        <Stack.Screen name="new" options={{ title: 'New match', headerShown: false, animation: 'fade' }} />
        <Stack.Screen name="voice" options={{ title: 'My voice', headerShown: false }} />
        <Stack.Screen name="privacy" options={{ title: 'Privacy policy', headerShown: false }} />
        <Stack.Screen name="terms" options={{ title: 'Terms of use', headerShown: false }} />
        <Stack.Screen name="settings" options={{ title: 'Settings', headerShown: false }} />
        <Stack.Screen name="videos" options={{ title: 'Videos', headerShown: false }} />
        <Stack.Screen name="design" options={{ title: 'Scoreboard design', headerShown: false, animation: 'fade' }} />
        <Stack.Screen name="join" options={{ title: 'Join', headerShown: false }} />
        <Stack.Screen name="authorize" options={{ headerShown: false, animation: 'none' }} />
        <Stack.Screen name="stats" options={{ title: 'Player rankings', headerShown: false }} />
        <Stack.Screen name="matches" options={{ title: 'Matches', headerShown: false, animation: 'fade' }} />
        <Stack.Screen name="future" options={{ title: 'Future Events', headerShown: false, animation: 'fade' }} />
        <Stack.Screen name="teams" options={{ title: 'Teams', headerShown: false, animation: 'fade' }} />
        <Stack.Screen name="teams/new" options={{ title: 'Create Team', headerShown: false, animation: 'fade' }} />
        <Stack.Screen name="teams/[id]" options={{ title: 'Team', headerShown: false }} />
        <Stack.Screen name="tournaments/new" options={{ title: 'New tournament', headerShown: false }} />
        <Stack.Screen name="player/[name]" options={{ title: 'Player', headerShown: false }} />
        <Stack.Screen name="pro" options={{ title: 'Pro', headerShown: false }} />
        <Stack.Screen name="tournaments/index" options={{ title: 'Tournaments', headerShown: false, animation: 'fade' }} />
        <Stack.Screen name="toss/[id]" options={{ title: 'Toss', headerShown: false, animation: 'fade' }} />
        <Stack.Screen name="match/[id]" options={{ title: 'Scoring', headerShown: false }} />
        <Stack.Screen name="live/[code]" options={{ title: 'Live', headerShown: false }} />
        <Stack.Screen name="overlay/[code]" options={{ headerShown: false, contentStyle: { backgroundColor: 'transparent' } }} />
        <Stack.Screen name="remote/[code]" options={{ title: 'Join', headerShown: false }} />
        <Stack.Screen name="camera/[id]" options={{ headerShown: false }} />
        <Stack.Screen name="scorecard/[id]" options={{ title: 'Scorecard', headerShown: false }} />
        <Stack.Screen name="poster/[id]" options={{ title: 'Match Poster', headerShown: false }} />
        <Stack.Screen name="edit/[id]" options={{ title: 'Edit match', headerShown: false }} />
        <Stack.Screen name="players/[id]" options={{ title: 'Players', headerShown: false }} />
        <Stack.Screen name="highlights/[id]" options={{ title: 'Highlights', headerShown: false }} />
        <Stack.Screen name="tournaments/[id]" options={{ title: 'Tournament', headerShown: false }} />
        <Stack.Screen name="role" options={{ title: 'Choose your role', headerShown: false, animation: 'fade' }} />
        <Stack.Screen name="viewer/index" options={{ title: 'Watch', headerShown: false, animation: 'fade' }} />
        <Stack.Screen name="viewer/team" options={{ title: 'My Team', headerShown: false, animation: 'fade' }} />
        <Stack.Screen name="viewer/card" options={{ title: 'My Stats Card', headerShown: false, animation: 'fade' }} />
        <Stack.Screen name="directory/index" options={{ title: 'Tournaments', headerShown: false, animation: 'fade' }} />
        <Stack.Screen name="directory/[code]" options={{ title: 'Tournament', headerShown: false, animation: 'fade' }} />
        {/* 50C: these two were in neither this list nor their own files,
            so the native header (and its busy-bypassing back) showed
            above their own title row, unlike every sibling screen. */}
        <Stack.Screen name="team-sheet/[id]" options={{ title: 'Team sheet', headerShown: false, animation: 'fade' }} />
        <Stack.Screen name="tournament-poster/[id]" options={{ title: 'Tournament Poster', headerShown: false, animation: 'fade' }} />
        <Stack.Screen name="table-poster/[id]" options={{ title: 'Points Table Picture', headerShown: false, animation: 'fade' }} />
        {/* 51C: every route is headerless HERE, in the layout — in-file
            Stack.Screen options only apply once that return renders, so
            a not-found/loading return without one (match/[id]) showed
            the native header and its claim-only back above the screen's
            own. These three were not listed at all. test-live keeps its
            deliberate native header. */}
        <Stack.Screen name="dashboard" options={{ title: 'Dashboard', headerShown: false, animation: 'fade' }} />
        <Stack.Screen name="fixtures-poster/[id]" options={{ title: 'Fixtures Poster', headerShown: false, animation: 'fade' }} />
        <Stack.Screen name="player-card/[name]" options={{ title: 'Player Card', headerShown: false, animation: 'fade' }} />
        <Stack.Screen name="test-live" options={{ title: 'Live test (laptop)' }} />
      </Stack>
      ) : (
        <View style={{ flex: 1, backgroundColor: '#05070F' }} />
      )}
      {/* The create sheet is mounted once, here, so the Home NEW card opens it from any tab. */}
      <CreateSheet />
      {/* A viewer's live alerts (item 89): one watcher for the whole app —
          it only listens while a viewer follows a team, and fires a local
          notification when that team's match appears on the public list. */}
      <LiveAlertWatcher />
      <LaunchIntro ready={ready} />
      <BackgroundLiveControl />
    </SafeAreaProvider>
  );
}

/**
 * If a screen fails to draw, the scorer sees this instead of a blank page — and is told the
 * score is kept on this phone, and the app tries to save every ball as it is scored.
 */
export function ErrorBoundary({ error, retry }: ErrorBoundaryProps) {
  const c = useColors();
  console.error(error);
  return (
    <View style={{ flex: 1, backgroundColor: c.bg, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 12 }}>
      <MaterialCommunityIcons name="cricket" size={48} color={c.primary} />
      <Text style={{ color: c.text, fontSize: 20, fontWeight: '800', textAlign: 'center' }}>Something went wrong</Text>
      <Text style={{ color: c.muted, textAlign: 'center', maxWidth: 360 }}>
        Dobara open karein. Scoring se pehle owner ke phone par last ball aur score check karein.
      </Text>
      <Pressable accessibilityRole="button" accessibilityLabel="Try again" onPress={() => void retry()} style={{ backgroundColor: c.primary, paddingHorizontal: 22, paddingVertical: 12, borderRadius: 999, marginTop: 8 }}>
        <Text style={{ color: c.onPrimary, fontWeight: '800' }}>Try again</Text>
      </Pressable>
      <Pressable accessibilityRole="button" accessibilityLabel="Go to Home" onPress={() => { if (claimBack()) router.replace('/'); }} style={{ paddingHorizontal: 22, paddingVertical: 10 }}>
        <Text style={{ color: c.primary, fontWeight: '700' }}>Go to Home</Text>
      </Pressable>
    </View>
  );
}
