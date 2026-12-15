import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Modal, Pressable, View } from 'react-native';
import { loadPlan, type LivePlan } from '@/accounts/plan';
import { endRetryLabel, platformsOfSaved, previousLiveWarning, probeSavedLive, savedWithoutEnded } from '@/accounts/prepare';
import { saveLiveSetup } from '@/accounts/saveSetup';
import { LiveSetup } from '@/camera/LiveSetup';
import { endPoll, startPoll, usePoll } from '@/live/poll';
import { usePro } from '@/pro/license';
import { getMatch, setLiveSession } from '@/store/matches';
import { loadStreamKeys, type StreamKeys } from '@/store/streamKeys';
import { markBack } from '@/ui/backClaim';
import { OpenAbsorb } from '@/ui/Sheet';
import { Text } from '@/ui/Text';
import { radius, space, useColors } from '@/ui/tokens';
import { BroadcastControls } from './BroadcastControls';
import { sendCameraControl, startCameraLive, stopCameraLive, useCamState } from './host';

/**
 * "Sirf scoring" on the owner's phone: where the camera phone's live goes (this phone's YouTube /
 * Facebook or stream keys), and start / stop. The camera phone can also ask; this phone answers.
 */
export function OwnerLivePanel({ matchId, sections }: { matchId: string; sections?: boolean }) {
  const pro = usePro();
  const c = useColors();
  const cam = useCamState(matchId);
  const poll = usePoll(matchId);
  const [keys, setKeys] = useState<StreamKeys | null>(null);
  const [plan, setPlan] = useState<LivePlan | null>(null);
  const [edit, setEdit] = useState(false);
  const liveSetupBusyRef = useRef(false);
  const [note, setNote] = useState<string | null>(null);
  // A previous live found still LIVE after an app restart (checked on open).
  const [stillLiveNote, setStillLiveNote] = useState<string | null>(null);
  const m = getMatch(matchId);
  // One start handler for all three start buttons: with no Pro the tap
  // only pushes the Pro screen (cam.preparing never sets), so a fast
  // double tap pushed it twice — the CameraStudio goLive lesson.
  // startCameraLive itself claims preparing synchronously, so the
  // Pro-active path needs no stamp.
  const lastProPush = useRef(0);
  const tapStart = (startNew = false) => {
    if (pro.active) {
      void startCameraLive(matchId, startNew);
      return;
    }
    if (Date.now() - lastProPush.current < 1000) return;
    lastProPush.current = Date.now();
    router.push('/pro' as never);
  };

  useEffect(() => {
    // Reloaded on a tick, not only on mount: the Instant-replay toggle may
    // have flipped in Settings while this panel sat mounted, and the
    // replay gate below must not judge by the stale copy.
    let alive = true;
    const load = () => void loadStreamKeys().then(async (k) => {
      if (!alive) return;
      setKeys(k);
      const pl = await loadPlan({ youtube: !!k.youtube.trim(), facebook: !!k.facebook.trim() });
      if (alive) setPlan(pl);
    });
    load();
    const t = setInterval(load, 15_000);
    return () => { alive = false; clearInterval(t); };
  }, []);

  // App restarted while a live was running, or its end failed last time: the
  // saved session survived on this (owner) phone, so check YouTube AND Facebook
  // themselves. A broadcast still LIVE warns loudly here, naming its platform,
  // beside the "Live band karen (dobara)" button below — a Facebook live must
  // not sit running because only YouTube was ever checked. Platforms proven
  // over are dropped from the save; uncheckable ones keep it.
  useEffect(() => {
    const saved = getMatch(matchId)?.liveSession;
    if (!saved?.yt && !saved?.fb) return;
    let alive = true;
    void (async () => {
      const probe = await probeSavedLive(saved).catch(() => null);
      if (!alive || !probe) return;
      const current = getMatch(matchId)?.liveSession;
      if (!current || current.yt?.id !== saved.yt?.id || current.fb?.id !== saved.fb?.id) return;
      if (probe.stillLive.length) {
        setStillLiveNote(
          previousLiveWarning(probe.stillLive, {
            retry: '"Live band karen (dobara)" dabayen',
            resume: 'Resume camera phone live se wahi link resume karen',
          }),
        );
      } else if (probe.ended.length) {
        await setLiveSession(matchId, savedWithoutEnded(saved, probe.ended) ?? null);
      }
    })();
    return () => {
      alive = false;
    };
  }, [matchId]);

  const where = plan ? [plan.youtube !== 'off' ? 'YouTube' : '', plan.facebook !== 'off' ? 'Facebook' : ''].filter(Boolean).join(' + ') || 'nowhere yet' : '…';

  // Re-render on a timer too: with no store update, the presence below kept
  // its old value forever, so a camera that closed minutes ago still read
  // connected and a Replay tap claimed "bhej diya" into the void.
  const [, setTick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setTick((n) => n + 1), 15_000);
    return () => clearInterval(t);
  }, []);

  // Replay presence is the CAMERA, not any helper: seenAt also ticks for a
  // scoring phone, so a replay tapped with only the scorer connected was
  // acked "bhej diya" to nobody. An announced remote main camera counts;
  // with no cameras announced (lone camera on mobile data has no LAN
  // address to announce from) the camera screen's heartbeat counts.
  /* eslint-disable react-hooks/purity -- wall-clock freshness checks, re-evaluated on the tick above. */
  const knownCameras = (cam.cameras ?? []).filter((c) => Date.now() - c.seenAt < 45_000);
  const replayConnected = knownCameras.some((c) => c.role === 'main' && !c.local)
    || (knownCameras.length === 0 && cam.cameraSeenAt !== undefined && Date.now() - cam.cameraSeenAt < 60_000);
  /* eslint-enable react-hooks/purity */

  return (
    <View style={{ borderWidth: 1, borderColor: c.line, borderRadius: radius.lg, padding: space(4), gap: space(3) }}>
      <Text style={{ fontWeight: '800', fontSize: 16 }}>Camera phone live</Text>
      <Text style={{ color: c.muted, fontSize: 13 }}>Live aap ke account par jayega: {where}</Text>
      {cam.asked === 'request' && !cam.live ? <Text style={{ color: c.primary, fontWeight: '700' }}>The camera phone wants to go live…</Text> : null}
      {cam.problems?.length ? <Text style={{ color: c.danger }}>{cam.problems.join('\n')}</Text> : null}
      {note ? <Text style={{ color: c.danger }}>{note}</Text> : null}
      {stillLiveNote && !cam.live && !cam.problems?.length && m?.liveSession ? <Text style={{ color: c.danger, fontWeight: '700' }}>{stillLiveNote}</Text> : null}
      <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
        <Pressable disabled={cam.preparing} onPress={() => { if (!cam.preparing) setEdit(true); }} style={{ paddingHorizontal: 14, paddingVertical: 10, borderRadius: radius.pill, backgroundColor: c.surface2, opacity: cam.preparing ? 0.6 : 1 }}>
          <Text style={{ fontWeight: '700' }}>Go live to</Text>
        </Pressable>
        {cam.live ? (
          <Pressable onPress={() => void stopCameraLive(matchId)} style={{ paddingHorizontal: 14, paddingVertical: 10, borderRadius: radius.pill, backgroundColor: c.danger }}>
            <Text style={{ color: '#FFFFFF', fontWeight: '800' }}>■ End live</Text>
          </Pressable>
        ) : (
          <Pressable disabled={cam.preparing} onPress={() => tapStart()} style={{ flexDirection: 'row', gap: 6, alignItems: 'center', paddingHorizontal: 14, paddingVertical: 10, borderRadius: radius.pill, backgroundColor: c.good, opacity: cam.preparing ? 0.7 : 1 }}>
            {cam.preparing ? <ActivityIndicator color="#FFFFFF" size="small" /> : null}
            <Text style={{ color: '#FFFFFF', fontWeight: '800' }}>{cam.preparing ? 'Getting ready…' : m?.liveSession ? 'Resume camera phone live' : '● Start camera phone live'}</Text>
          </Pressable>
        )}
        {cam.live ? (
          <Pressable disabled={cam.preparing} onPress={() => tapStart()} style={{ paddingHorizontal: 14, paddingVertical: 10, borderRadius: radius.pill, backgroundColor: c.surface2 }}>
            <Text style={{ fontWeight: '700' }}>{cam.preparing ? 'Checking live…' : 'Reconnect same live'}</Text>
          </Pressable>
        ) : null}
        {!cam.live && !cam.preparing && m?.liveSession ? (
          <Pressable onPress={() => void stopCameraLive(matchId)} style={{ paddingHorizontal: 14, paddingVertical: 10, borderRadius: radius.pill, backgroundColor: c.danger }}>
            <Text style={{ color: '#FFFFFF', fontWeight: '800' }}>{endRetryLabel(platformsOfSaved(m.liveSession))}</Text>
          </Pressable>
        ) : null}
        {!cam.live && !cam.preparing && m?.liveSession && cam.problems?.length ? (
          <Pressable onPress={() => tapStart(true)} style={{ paddingHorizontal: 14, paddingVertical: 10, borderRadius: radius.pill, backgroundColor: c.surface2 }}>
            <Text style={{ fontWeight: '700' }}>Start a new broadcast</Text>
          </Pressable>
        ) : null}
      </View>
      {cam.live ? <Text style={{ color: c.good, fontWeight: '700' }}>The camera phone has been told to go live.</Text> : null}

      <BroadcastControls
        key={matchId}
        sections={sections}
        match={m ?? null}
        catalog={cam.ads}
        send={(patch) => {
          // Replay with no camera listening used to vanish silently: the
          // order was retained, went stale, and the tile looked tapped.
          if (patch.replayAt && !plan) {
            // Plan not loaded yet: sending now bypassed the Instant-replay
            // check below and claimed success for a replay that was off.
            return 'Live settings load ho rahi hain — ek lamha ruk kar Replay dabayen.';
          }
          if (patch.replayAt && plan && plan.record === false) {
            return 'Instant replay off hai — Live settings se on karen, phir Replay chalega.';
          }
          if (patch.replayAt && !pro.active) {
            // Replay is Pro on every other surface; this panel sent it free
            // whenever a camera happened to be connected.
            return 'Replay Pro se chalta hai — pehle Pro active karen, phir Replay chalega.';
          }
          if ((patch.replayAt || patch.replayStopAt) && !replayConnected) {
            return 'Camera phone connected nahi hai — wahan Live camera kholen, phir Replay dabayen.';
          }
          sendCameraControl(matchId, patch);
          return null;
        }}
        // Camera presence, not any-helper presence: seenAt also ticks
        // for a scoring phone, so the header read connected
        // with no camera listening and the Replay tap then refused —
        // contradictory feedback. The status line likewise must not
        // claim connection from a seenAt hours old.
        connected={replayConnected}
        status={replayConnected ? 'Camera phone connected hai — live controls wahan jayenge.' : 'Camera phone par Live camera kholen, phir controls connect honge.'}
        pollUi={{
          poll,
          onStart: (question, options) => startPoll(matchId, question, options),
          onEnd: () => endPoll(matchId),
        }}
        // Fresh cameras only: a stale Camera 2 row stayed tappable long
        // after that phone closed, and the angle tap went into the void.
        cameras={knownCameras}
        angle={cam.angle}
        feed={cam.feed}
        feedFps={cam.feedFps}
        feedKbps={cam.feedKbps}
        onAngle={(angle) => sendCameraControl(matchId, { angle })}
      />

      <Modal visible={edit} transparent animationType="fade" onRequestClose={() => { if (!liveSetupBusyRef.current) { markBack(); setEdit(false); } }}>
        {keys && plan ? (
          <View pointerEvents={edit ? 'auto' : 'none'} style={{ flex: 1 }}>
          {/* 46C: fresh draft per opening (see CameraStudio). */}
          <LiveSetup
            key={edit ? 'open' : 'closed'}
            keys={keys}
            plan={plan}
            title={m ? `${m.setup.teams[0].name} vs ${m.setup.teams[1].name}` : ''}
            onClose={() => setEdit(false)}
            onBusyChange={(b) => { liveSetupBusyRef.current = b; }}
            onSave={async (k, pl) => {
              try {
                const { keysWarning } = await saveLiveSetup(k, pl);
                setKeys(k);
                setPlan(pl);
                // Instant-replay toggle reaches the camera phone now, not
                // only at the next go-live.
                sendCameraControl(matchId, { record: pl.record ?? true });
                setEdit(false);
                setNote(keysWarning ?? null);
              } catch {
                // A failed save used to throw into the void: sheet stayed
                // open, toggle looked saved, camera never got the change.
                setNote('Live settings save nahi huin — dobara try karen.');
                setEdit(false);
              }
            }}
          />
          <OpenAbsorb open={edit} />
          </View>
        ) : null}
      </Modal>
    </View>
  );
}
