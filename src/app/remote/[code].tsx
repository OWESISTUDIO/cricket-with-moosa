import { Ionicons } from '@expo/vector-icons';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { Platform, Pressable, View } from 'react-native';
import { CameraStudio } from '@/camera/CameraStudio';
import { ScoreHeader } from '@/scoring/ScoreHeader';
import { ScoringPanel } from '@/scoring/ScoringPanel';
import { RemoteDesk } from '@/team/RemoteDesk';
import { stateOf } from '@/store/matches';
import { rememberJoin } from '@/team/recent';
import { useHelper } from '@/team/useHelper';
import { claimBack } from '@/ui/backClaim';
import { Button, Card, Empty, Loading, Screen } from '@/ui/kit';
import { APP_VERSION } from '@/update/useUpdate';
import { Text } from '@/ui/Text';
import { radius, space, useColors } from '@/ui/tokens';

/**
 * Scoring screen top (FAISAL, 2026-12-12): no navy LIVE/team-name card —
 * just a back arrow and the small connection status, score card first.
 */
function ConnectionRow({ connected }: { connected: boolean }) {
  const c = useColors();
  const goBack = () => { if (!claimBack()) return; if (router.canGoBack()) router.back(); else router.replace('/'); };
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 4 }}>
      <Pressable accessibilityRole="button" accessibilityLabel="Back" hitSlop={10} onPress={goBack} style={{ width: 32, height: 32, alignItems: 'center', justifyContent: 'center', marginLeft: -6 }}>
        <Ionicons name="arrow-back" size={20} color={c.text} />
      </Pressable>
      <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: connected ? '#1E7A4C' : '#E08A1E' }} />
      <Text style={{ color: c.muted, fontSize: 12, fontWeight: '600' }}>{connected ? 'Owner linked' : 'Connecting'}{APP_VERSION ? ` · v${APP_VERSION}` : ''}</Text>
    </View>
  );
}

const flatCard = { shadowOpacity: 0, elevation: 0, borderRadius: radius.lg } as const;

/**
 * A phone joined to someone else's match with the secret code. Scoring sends each ball to the
 * owner's phone; a camera phone streams to the owner's accounts with the score on it.
 */
export default function RemoteMatch() {
  const c = useColors();
  const { code } = useLocalSearchParams<{ code: string }>();
  const h = useHelper(code);

  const state = useMemo(() => (h.match ? stateOf(h.match) : null), [h.match]);
  const [camera, setCamera] = useState(false);
  const [scoreToo, setScoreToo] = useState(false);
  // A new join code reuses this screen (recent joins push the same
  // route): the previous match's camera-open/score-too/catalog/status
  // must not orphan into the new match — camera open would mount the
  // camera screen for a match the user never opened it on.
  const [joinedCode, setJoinedCode] = useState(code);
  if (joinedCode !== code) {
    setJoinedCode(code);
    setCamera(false);
    setScoreToo(false);
  }
  // A browser cannot stream camera video, so the shared web page must expose scorer controls.
  const canScore = h.role === 'score' || scoreToo || Platform.OS === 'web';
  const title = h.match?.setup.title;
  useEffect(() => {
    if (title && code) void rememberJoin(code, title);
  }, [title, code]);

  if (!h.valid) {
    return (
      <Screen>
        <Stack.Screen options={{ headerShown: false }} />

        <Empty emoji="🔑" title="Wrong code" text="A join code has 16 letters or digits, e.g. K7M3PX-ABCDEFGHJK. A 6-letter code is only for watching." />
      </Screen>
    );
  }
  if (!h.match || !state) {
    return (
      <Screen>
        <Stack.Screen options={{ headerShown: false }} />
        <ConnectionRow connected={false} />
        {h.status === 'waiting' ? (
          <Empty emoji="⏳" title="Waiting for the match" text="The code is right, but no score yet. The owner’s app must be open and online." />
        ) : (
          <Loading title="Connecting…" text="Getting the score from the owner’s phone" />
        )}
      </Screen>
    );
  }

  const remote = { actions: h.actions, cam: h.cam, askCam: h.askCam, reportAds: h.reportAds, reportSpeed: h.reportSpeed, code: code ?? '', cameraId: h.cameraId, announceCamera: h.announceCamera, fbChat: h.fbChat, reportAngle: h.reportAngle, feederOnly: h.role === 'score' };
  if (camera && Platform.OS !== 'web') {
    return (
      <>
        <Stack.Screen options={{ headerShown: false }} />
        <CameraStudio key={code ?? ''} match={h.match} remote={remote} />
      </>
    );
  }

  return (
    <Screen scroll>
      <Stack.Screen options={{ headerShown: false }} />
      <ConnectionRow connected={h.ownerHeard} />
      <ScoreHeader match={h.match} state={state} compact dense />

      {h.role === 'camera' ? (
        <View style={{ gap: space(3), marginVertical: space(3) }}>
          {Platform.OS === 'web' ? (
            <Card style={{ backgroundColor: c.surface, borderColor: c.line, ...flatCard }}>
              <Text style={{ color: c.muted }}>Camera live works only in the phone app. You can score here.</Text>
            </Card>
          ) : (
            <Button title="Open camera" icon={<Ionicons name="videocam" size={20} color="#FFFFFF" />} onPress={() => setCamera(true)} />
          )}
          {Platform.OS !== 'web' && !scoreToo ? <Button title="Also score from this phone" tone="secondary" onPress={() => setScoreToo(true)} /> : null}
        </View>
      ) : null}

      {canScore ? (
        <View style={{ gap: 6, marginTop: 8 }}>
          <View style={state.result || state.current.needs ? undefined : { height: 224 }}>
            <ScoringPanel key={code ?? ''} match={h.match} state={state} actions={h.actions} split />
          </View>
          <RemoteDesk key={'desk-'+code} helper={h} match={h.match}
            openSecond={h.role === 'score' && Platform.OS !== 'web' ? () => setCamera(true) : undefined} />
        </View>
      ) : null}
    </Screen>
  );
}
