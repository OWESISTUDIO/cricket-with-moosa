import { Ionicons } from '@expo/vector-icons';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Platform, Pressable, View } from 'react-native';
import { CameraStudio } from '@/camera/CameraStudio';
import { ScoreHeader } from '@/scoring/ScoreHeader';
import { ScoringPanel } from '@/scoring/ScoringPanel';
import { BroadcastControls } from '@/team/BroadcastControls';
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
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: space(2) }}>
      <Pressable accessibilityRole="button" accessibilityLabel="Back" hitSlop={10} onPress={goBack} style={{ width: 32, height: 32, alignItems: 'center', justifyContent: 'center', marginLeft: -6 }}>
        <Ionicons name="arrow-back" size={20} color={c.text} />
      </Pressable>
      <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: connected ? '#1E7A4C' : '#E08A1E' }} />
      <Text style={{ color: c.muted, fontSize: 12, fontWeight: '600' }}>{connected ? 'Connected' : 'Connecting'}{APP_VERSION ? ` · v${APP_VERSION}` : ''}</Text>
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
  const { loadCameraCatalog, ownerHeard } = h;
  const state = useMemo(() => (h.match ? stateOf(h.match) : null), [h.match]);
  const [camera, setCamera] = useState(false);
  const [scoreToo, setScoreToo] = useState(false);
  const [cameraCatalog, setCameraCatalog] = useState<Awaited<ReturnType<typeof h.loadCameraCatalog>>>(null);
  const [cameraStatus, setCameraStatus] = useState<string | null>(null);
  // Only the newest control may set the status line: a slow ack for an
  // earlier Replay landing after a newer graphic/Hide used to overwrite
  // its result here, contradicting BroadcastControls' own stale-ack guard.
  const controlSeq = useRef(0);
  // A new join code reuses this screen (recent joins push the same
  // route): the previous match's camera-open/score-too/catalog/status
  // must not orphan into the new match — camera open would mount the
  // camera screen for a match the user never opened it on.
  const [joinedCode, setJoinedCode] = useState(code);
  if (joinedCode !== code) {
    setJoinedCode(code);
    setCamera(false);
    setScoreToo(false);
    setCameraCatalog(null);
    setCameraStatus(null);
  }
  useEffect(() => {
    controlSeq.current += 1;
  }, [code]);
  // A browser cannot stream camera video, so the shared web page must expose scorer controls.
  const canScore = h.role === 'score' || scoreToo || Platform.OS === 'web';
  const title = h.match?.setup.title;
  useEffect(() => {
    if (title && code) void rememberJoin(code, title);
  }, [title, code]);

  useEffect(() => {
    if (!canScore || !ownerHeard) return;
    let active = true;
    const refresh = () => {
      void loadCameraCatalog().then((catalog) => {
        if (!active) return;
        setCameraCatalog(catalog);
        setCameraStatus(catalog ? 'Camera phone se connected' : 'Live camera owner ke phone par kholen');
      });
    };
    refresh();
    const timer = setInterval(refresh, 15000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [canScore, loadCameraCatalog, ownerHeard]);

  if (!h.valid) {
    return (
      <Screen>
        <Stack.Screen options={{ headerShown: false }} />
        <ConnectionRow connected={false} />
        <Empty emoji="🔑" title="Wrong code" text="A join code has 16 letters, e.g. K7M3PX-ABCDEFGHJK. A 6-letter code is only for watching." />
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
      <ScoreHeader match={h.match} state={state} compact />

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
        // Design 1 (FAISAL 2026-12-12): score, then the scoring pad, then
        // Graphics / Ads / Settings / Poll as sections below in the scroll.
        // No bottom tab bar; a little scroll is fine.
        <View style={{ gap: space(3), marginTop: space(3) }}>
          <View style={state.result || state.current.needs ? undefined : { height: 372 }}>
            <ScoringPanel key={code ?? ''} match={h.match} state={state} actions={h.actions} split />
          </View>
          {h.role === 'score' && Platform.OS !== 'web' ? (
            <Pressable accessibilityRole="button" accessibilityLabel="Open camera 2" onPress={() => setCamera(true)} style={{ alignItems: 'center', paddingVertical: 12, borderRadius: radius.pill, backgroundColor: c.surface2 }}>
              <Text style={{ color: c.text, fontWeight: '800', fontSize: 13 }}>Open camera — Camera 2 (second angle)</Text>
            </Pressable>
          ) : null}
          {cameraStatus ? <Text style={{ color: c.muted, fontSize: 12 }}>{cameraStatus}</Text> : null}
          <BroadcastControls
            key={code ?? ''}
            sections
            match={h.match}
            pollUi={{
              poll: h.poll,
              onStart: (question, options) => h.pollStart(question, options),
              onEnd: () => {
                void h.pollEnd();
              },
            }}
            catalog={cameraCatalog}
            send={(control) => {
              const seq = ++controlSeq.current;
              setCameraStatus('Camera phone ko control bhej rahe hain…');
              // A thrown send used to leave "bhej rahe hain…" up forever
              // (unhandled rejection, no error): settle it as a problem
              // BroadcastControls can show, like every other refusal.
              return h.controlCamera(control).then(
                (problem) => {
                  if (seq === controlSeq.current) setCameraStatus(problem ?? 'Camera phone ko bhej diya ✓');
                  return problem;
                },
                () => {
                  const problem = 'Camera phone ko control nahi gaya. Dobara tap karen.';
                  if (seq === controlSeq.current) setCameraStatus(problem);
                  return problem;
                },
              );
            }}
            refreshCatalog={loadCameraCatalog}
            connected={ownerHeard}
            status={cameraStatus}
            cameras={h.cam?.cameras}
            angle={h.cam?.angle}
            onAngle={(angle) => {
              const seq = ++controlSeq.current;
              setCameraStatus('Camera angle badal rahe hain…');
              void h.controlCamera({ angle }).then(
                (problem) => { if (seq === controlSeq.current) setCameraStatus(problem ?? 'Camera angle bhej diya ✓'); },
                () => { if (seq === controlSeq.current) setCameraStatus('Camera angle nahi gaya. Dobara tap karen.'); },
              );
            }}
          />
        </View>
      ) : null}
    </Screen>
    );
  }
