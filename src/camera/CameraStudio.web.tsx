import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { failureText } from './failureText';
import { cameraNotice } from './cameraNotice';
import { logMatchNotice } from '@/store/matchErrorLog';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { claimBack, markBack } from '@/ui/backClaim';
import { OpenAbsorb } from '@/ui/Sheet';
import { Text, TextInput } from '@/ui/Text';
import { deliveries, scoreModel } from '@/design/scoreModel';
import { useScoreboardSize, type BoardBox } from '@/design/scoreboardSize';
import { useBroadcastAds } from '@/store/broadcastAds';
import { ScoringPanel } from '@/scoring/ScoringPanel';
import { ScoreHeader } from '@/scoring/ScoreHeader';
import { stateOf, type StoredMatch } from '@/store/matches';
import { drawLane, drawScore, FRAME, type LaneRun } from './drawScore';
import { OverlayCapture } from './OverlayCapture';
import { ScoringSplit } from './ScoringSplit';
import { readRelay, saveRelay } from './relay';

/** Full HD out; everything is drawn in FRAME (1280×720) units and scaled up, so it stays sharp. */
const OUT = { w: 1920, h: 1080 };
const K = OUT.w / FRAME.w;

type LiveStatus =
  | { kind: 'off' }
  | { kind: 'connecting' }
  | { kind: 'live'; time: string }
  | { kind: 'error'; message: string };



/**
 * Live + scoring on one phone. The camera picture and the scoreboard are painted together on a
 * canvas; that canvas is what gets recorded and sent to the laptop relay, which forwards it to
 * YouTube and Facebook. The scoring keypad opens on top while the stream keeps running.
 */
export function CameraStudio({ match }: { match: StoredMatch }) {
  const video = useRef<HTMLVideoElement | null>(null);
  const canvas = useRef<HTMLCanvasElement | null>(null);
  const camera = useRef<MediaStream | null>(null);
  const socket = useRef<WebSocket | null>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const wantLive = useRef(false);
  // Go→Stop swap (36C): connecting flips the button to Stop live in the
  // same spot at once, so a Go-live double tap stopped the live it just
  // started. One shared 1 s claim; stamped 600 ms back at mount so the
  // Open-camera double tap is eaten for the first 400 ms too.
  const lastLiveTap = useRef(Number.POSITIVE_INFINITY); // until the mount stamp below (37C: 0 read as long ago)
  // 38C: see CameraStudio — `if (!current)` never stamped past Infinity.
  useEffect(() => { if (!Number.isFinite(lastLiveTap.current)) lastLiveTap.current = Date.now() - 600; }, []);
  const claimLiveTap = () => {
    const now = Date.now();
    if (now - lastLiveTap.current < 1000) return false;
    lastLiveTap.current = now;
    return true;
  };
  const retry = useRef<number | undefined>(undefined);

  const state = useMemo(() => stateOf(match), [match]);
  const boardSize = useScoreboardSize();
  const adsState = useBroadcastAds();
  const model = useMemo(() => scoreModel(state, match.designId, match.teamColours, match.venue ?? null), [state, match.designId, match.teamColours, match.venue]);
  const modelRef = useRef(model);
  // The paint loop reads the latest scoreboard through this ref; sync it after render.
  useEffect(() => {
    modelRef.current = model;
  }, [model]);
  // Same for the scoreboard size: the canvas fallback bar must honour
  // Chhota/Bara (fit-capped) exactly like the captured picture does.
  const boardFactorRef = useRef(boardSize.factor);
  useEffect(() => {
    boardFactorRef.current = boardSize.factor;
  }, [boardSize.factor]);
  // The canvas fallback's flip window: the model's event describes the last ball
  // forever, so the fallback bar may only show it for a few seconds after the ball
  // that caused it — the same timing the RN bar applies itself.
  const flipSeen = useRef(deliveries(state));
  const flipUntil = useRef(0);
  // The milestone truck / duck lane on the web stream (FAISAL, 2026-12-15):
  // the web picture had neither. A new ball that crosses 50/100 sends the
  // truck along the design's own top edge; a duck sends the duck. Undo
  // ends the run at once, like the RN bar.
  const laneRun = useRef<{ run: Omit<LaneRun, 't'>; startedAt: number; dur: number } | null>(null);
  // The measured board box in the captured picture: the lane rides it.
  const boardBoxRef = useRef<BoardBox | null>(null);
  useEffect(() => {
    const count = deliveries(state);
    if (count > flipSeen.current) {
      if (model.event) flipUntil.current = performance.now() + 2300;
      if (model.milestone) laneRun.current = { run: { kind: 'truck', main: String(model.milestone.runs), name: model.milestone.name }, startedAt: performance.now(), dur: 5200 };
      else if (model.duck) laneRun.current = { run: { kind: 'duck', main: '0', name: model.duck.name }, startedAt: performance.now(), dur: 3000 };
      else laneRun.current = null;
    } else if (count < flipSeen.current) {
      laneRun.current = null;
    }
    flipSeen.current = count;
  }, [state, model.event, model.milestone, model.duck]);
  // The scoreboard picture in the match's design (same as the app); drawn over the camera.
  const overlayImg = useRef<HTMLImageElement | null>(null);
  // The batting side's logo for the canvas fallback below: the PNG above is the normal path,
  // but when it is missing drawScore paints the bar itself, and it needs the image loaded.
  // Only a local logo ever reaches the model, so this never fetches a remote URL.
  const logoImg = useRef<HTMLImageElement | null>(null);
  useEffect(() => {
    const uri = model.team.logo;
    if (!uri) {
      logoImg.current = null;
      return;
    }
    const img = new Image();
    img.onload = () => {
      logoImg.current = img;
    };
    img.onerror = () => {
      logoImg.current = null;
    };
    img.src = uri;
  }, [model.team.logo]);
  const onImage = useCallback((uri: string | null) => {
    if (!uri) {
      overlayImg.current = null;
      return;
    }
    const img = new Image();
    img.onload = () => (overlayImg.current = img);
    img.src = uri;
  }, []);

  const [facing, setFacing] = useState<'environment' | 'user'>('environment');
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [status, setStatus] = useState<LiveStatus>({ kind: 'off' });
  const loggedWebError = useRef('');
  useEffect(() => {
    const full = cameraError ?? (status.kind === 'error' ? status.message : '');
    if (full && full !== loggedWebError.current) {
      loggedWebError.current = full;
      logMatchNotice(match.setup.id, match.setup.title, 'error', full);
    }
    if (!full) loggedWebError.current = '';
  }, [cameraError, status, match.setup.id, match.setup.title]);
  const [scoring, setScoring] = useState(true);
  const [relay, setRelay] = useState(readRelay);
  const [askRelay, setAskRelay] = useState(false);
  const [landscape, setLandscape] = useState(() => window.innerWidth > window.innerHeight);

  // No full-screen celebration on the live any more (FAISAL, 2026-12-07): a 4, 6
  // or wicket flips the scoreboard's own zone (the overlay capture draws it), and
  // the full-screen card belongs to the replay's opening — which the web studio
  // does not run. So nothing is drawn over the picture here.

  useEffect(() => {
    const onResize = () => setLandscape(window.innerWidth > window.innerHeight);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // Camera (re)starts when the facing side changes; a failed start clears when it changes.
  const [prevFacing, setPrevFacing] = useState(facing);
  if (prevFacing !== facing) {
    setPrevFacing(facing);
    setCameraError(null);
  }
  useEffect(() => {
    let cancelled = false;
    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: facing, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: true })
      .then((stream) => {
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        camera.current?.getTracks().forEach((t) => t.stop());
        camera.current = stream;
        if (video.current) {
          video.current.srcObject = stream;
          void video.current.play().catch(() => undefined);
        }
      })
      .catch(() => setCameraError('Camera did not open. Allow camera and microphone for this site (the lock icon in the address bar).'));
    return () => {
      cancelled = true;
    };
  }, [facing]);

  // Keep the screen on while this page is open.
  useEffect(() => {
    let lock: WakeLockSentinel | null = null;
    const take = () => {
      navigator.wakeLock?.request('screen').then((l) => (lock = l)).catch(() => undefined);
    };
    take();
    const onVisible = () => document.visibilityState === 'visible' && take();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      void lock?.release().catch(() => undefined);
    };
  }, []);

  // Paint loop: camera picture (cover-fit), scoreboard, celebration.
  useEffect(() => {
    const ctx = canvas.current?.getContext('2d');
    if (!ctx) return;
    let frame = 0;
    // The scoreboard's entrance (FAISAL, 2026-12-15): it slides up and
    // fades in instead of popping, like the phone. The web board never
    // hides (no toggle or graphics here), so this is its one entrance;
    // the whoosh rides the phone's native audio feed, which the web
    // stream does not have.
    let boardBorn = 0;
    const draw = (now: number) => {
      if (!boardBorn) boardBorn = now;
      const bt = Math.min(1, (now - boardBorn) / 480);
      const be = 1 - (1 - bt) * (1 - bt) * (1 - bt);
      ctx.setTransform(K, 0, 0, K, 0, 0);
      ctx.imageSmoothingQuality = 'high';
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, FRAME.w, FRAME.h);
      const v = video.current;
      if (v && v.videoWidth) {
        const scale = Math.max(FRAME.w / v.videoWidth, FRAME.h / v.videoHeight);
        const w = v.videoWidth * scale;
        const h = v.videoHeight * scale;
        ctx.drawImage(v, (FRAME.w - w) / 2, (FRAME.h - h) / 2, w, h);
      }
      const m = modelRef.current;
      if (overlayImg.current) {
        if (bt >= 1) ctx.drawImage(overlayImg.current, 0, 0, FRAME.w, FRAME.h);
        else {
          // Only the board's strip moves; anything above it stays put.
          const clipTop = FRAME.h * 0.66;
          ctx.save();
          ctx.beginPath();
          ctx.rect(0, 0, FRAME.w, clipTop);
          ctx.clip();
          ctx.drawImage(overlayImg.current, 0, 0, FRAME.w, FRAME.h);
          ctx.restore();
          ctx.save();
          ctx.beginPath();
          ctx.rect(0, clipTop, FRAME.w, FRAME.h - clipTop);
          ctx.clip();
          ctx.globalAlpha = be;
          ctx.translate(0, (1 - be) * 64);
          ctx.drawImage(overlayImg.current, 0, 0, FRAME.w, FRAME.h);
          ctx.restore();
        }
      } else {
        ctx.save();
        ctx.globalAlpha = be;
        ctx.translate(0, (1 - be) * 64);
        drawScore(ctx, now < flipUntil.current ? m : { ...m, event: null }, logoImg.current, boardFactorRef.current);
        ctx.restore();
      }
      const lane = laneRun.current;
      if (lane) {
        const t = (now - lane.startedAt) / lane.dur;
        if (t >= 1) laneRun.current = null;
        else drawLane(ctx, { ...lane.run, t }, m.layout, boardFactorRef.current, !!overlayImg.current, boardBoxRef.current);
      }
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, []);

  const stopRecorder = () => {
    try {
      if (recorder.current && recorder.current.state !== 'inactive') recorder.current.stop();
    } catch {
      // already stopped
    }
    recorder.current = null;
  };

  const connect = (url: string) => {
    if (!canvas.current) return;
    // One socket/recorder at a time: a reconnect racing a manual start used
    // to leave two recorders sending into two sockets.
    if (socket.current && socket.current.readyState <= WebSocket.OPEN) return;
    window.clearTimeout(retry.current);
    setStatus({ kind: 'connecting' });
    const ws = new WebSocket(url);
    ws.binaryType = 'arraybuffer';
    socket.current = ws;

    ws.onopen = () => {
      const out = canvas.current!.captureStream(30);
      camera.current?.getAudioTracks().forEach((t) => out.addTrack(t));
      const type = ['video/webm;codecs=vp8,opus', 'video/webm;codecs=vp9,opus', 'video/webm'].find((t) => MediaRecorder.isTypeSupported(t));
      const rec = new MediaRecorder(out, { ...(type ? { mimeType: type } : {}), videoBitsPerSecond: 4_500_000, audioBitsPerSecond: 128_000 });
      rec.ondataavailable = (e) => {
        if (e.data.size === 0 || ws.readyState !== WebSocket.OPEN) return;
        // Bounded send buffer: on a slow relay the socket queue otherwise
        // grows without limit until the tab dies. Dropping a WebM chunk
        // would corrupt the stream, so close and reconnect with a fresh
        // recorder (the onclose retry below) instead.
        if (ws.bufferedAmount > 8 * 1024 * 1024) {
          try { ws.close(); } catch { /* already closing */ }
          return;
        }
        ws.send(e.data);
      };
      rec.start(1000);
      recorder.current = rec;
    };
    ws.onmessage = (e) => {
      try {
        const msg = JSON.parse(String(e.data)) as { live?: boolean; time?: string; error?: string };
        if (msg.live) setStatus({ kind: 'live', time: msg.time ?? '' });
        else if (msg.error) setStatus({ kind: 'error', message: failureText(msg.error) });
      } catch {
        // ignore non-JSON
      }
    };
    ws.onclose = (e) => {
      if (socket.current !== ws) return; // stale socket from an older attempt
      stopRecorder();
      if (socket.current === ws) socket.current = null;
      if (e.code === 4001) {
        wantLive.current = false;
        setStatus({ kind: 'error', message: 'Wrong live code. Enter the new code from Start-Live on the laptop.' });
        return;
      }
      if (wantLive.current) {
        // A dropped connection on the ground is normal; try again shortly, quietly.
        setStatus({ kind: 'connecting' });
        retry.current = window.setTimeout(() => connect(url), 2000);
      } else {
        setStatus({ kind: 'off' });
      }
    };
  };

  const startLive = () => {
    if (!claimLiveTap()) return;
    if (!relay) {
      setAskRelay(true);
      return;
    }
    if (wantLive.current && socket.current) return;
    wantLive.current = true;
    connect(relay);
  };

  const stopLive = () => {
    if (!claimLiveTap()) return;
    wantLive.current = false;
    window.clearTimeout(retry.current);
    stopRecorder();
    socket.current?.close();
    setStatus({ kind: 'off' });
  };

  useEffect(
    () => () => {
      wantLive.current = false;
      window.clearTimeout(retry.current);
      stopRecorder();
      socket.current?.close();
      camera.current?.getTracks().forEach((t) => t.stop());
    },
    [],
  );

  const live = status.kind === 'live' || status.kind === 'connecting';
  // The same full-screen split as the phone: in landscape the picture keeps the
  // left and the scoring split takes the right (the canvas is only narrowed by
  // CSS — the stream it paints carries on untouched).
  const split = landscape && scoring;
  const panelStyle = { left: 0, right: 0, bottom: 0, height: '58%' as const };

  return (
    <View style={{ flex: 1, backgroundColor: '#000' }}>
      <video ref={video} playsInline muted autoPlay style={{ display: 'none' }} />
      {/* The ticker patti rides the web stream too (issue 21: it was
          never passed here, so the web picture had no ticker at all);
          long text pages inside the capture like on the phone. */}
      <OverlayCapture state={state} designId={match.designId} teamColours={match.teamColours} upright={false} onImage={onImage} onBoardBox={(box) => { boardBoxRef.current = box; }} barScale={boardSize.factor} ticker={adsState.tickerOn && adsState.tickerText.trim() ? { text: adsState.tickerText.trim(), pos: adsState.tickerPos, spot: adsState.tickerSpot } : null} />
      <canvas
        ref={canvas}
        width={OUT.w}
        height={OUT.h}
        style={
          split
            ? { position: 'absolute', top: 0, left: 0, width: '56%', height: '100%', objectFit: 'contain', background: '#000' }
            : { position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'contain', background: '#000' }
        }
      />

      {/* Top bar (hidden while the split is open, like the phone's chrome) */}
      {!split ? (
      <View style={{ position: 'absolute', top: 10, left: 10, right: 10, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Ctl label="←" onPress={() => { if (!claimBack()) return; if (router.canGoBack()) router.back(); else router.replace('/'); }} />
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: 'rgba(0,0,0,0.55)', paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999 }}>
          <View style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: status.kind === 'live' ? '#FF3B30' : status.kind === 'connecting' ? '#FFCC00' : '#8E8E93' }} />
          <Text style={{ color: '#FFF', fontWeight: '800', fontSize: 13 }}>
            {status.kind === 'live' ? `LIVE ${status.time}` : status.kind === 'connecting' ? 'Connecting…' : status.kind === 'error' ? 'Stopped' : 'Not live'}
          </Text>
        </View>
        <View style={{ flex: 1 }} />
        <Ctl label="⟲ Camera" onPress={() => setFacing((f) => (f === 'environment' ? 'user' : 'environment'))} />
        {live ? <Ctl label="■ Stop live" tone="#FF3B30" onPress={stopLive} /> : <Ctl label="● Go live" tone="#1E7A4C" onPress={startLive} />}
      </View>
      ) : null}

      {!landscape && !cameraError && status.kind !== 'error' ? (
        <View style={{ position: 'absolute', top: 64, alignSelf: 'center', flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: 'rgba(0,0,0,0.6)', paddingVertical: 8, paddingHorizontal: 14, borderRadius: 999 }}>
          <Ionicons name="phone-landscape-outline" size={18} color="#FFF" />
          <Text style={{ color: '#FFF', fontWeight: '600', fontSize: 13 }}>Turn the phone sideways for a better video</Text>
        </View>
      ) : null}
      {!split && (cameraError || status.kind === 'error') ? (() => {
        // Same rule as the phone camera (FAISAL, 2026-12-20): a small
        // pill, never a big red bar; full wording in the match log.
        const full = cameraError ?? (status.kind === 'error' ? status.message : '');
        return (
          <View style={{ position: 'absolute', top: 60, alignSelf: 'center', maxWidth: '92%', flexDirection: 'row', alignItems: 'center', gap: 7, backgroundColor: 'rgba(11,18,38,0.88)', borderWidth: 1, borderColor: 'rgba(255,107,107,0.55)', paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999 }}>
            <Ionicons name="alert-circle" size={15} color="#FF6B6B" />
            <Text numberOfLines={1} style={{ color: '#FFF', fontWeight: '700', fontSize: 12.5, flexShrink: 1 }}>{cameraNotice(full).pill}</Text>
          </View>
        );
      })() : null}

      {split ? (
        <View style={{ position: 'absolute', top: 0, bottom: 0, right: 0, width: '44%', overflow: 'hidden' }}>
          <ScoringSplit match={match} state={state} streaming={live} onClose={() => setScoring(false)} />
        </View>
      ) : scoring ? (
        <View style={{ position: 'absolute', ...panelStyle, overflow: 'hidden', backgroundColor: '#F7F5EF', borderTopLeftRadius: 20, borderTopRightRadius: 20 }}>
          <ScrollView style={{ flex: 1, minHeight: 0 }} contentContainerStyle={{ padding: 14, gap: 10 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
              <Text style={{ color: '#7A8699', fontWeight: '600', fontSize: 12, flex: 1 }}>Connected</Text>
              <Ctl label="Hide ▾" onPress={() => { markBack(); setScoring(false); }} />
            </View>
            <ScoreHeader match={match} state={state} compact />
            <ScoringPanel key={`${match.setup.id}-${state.result ? 'result' : state.current.needs ?? 'pad'}`} match={match} state={state} compact cameraOpen />
          </ScrollView>
        </View>
      ) : (
        <View style={{ position: 'absolute', right: 14, bottom: 18 }}>
          <Ctl label="Scoring" tone="#D10F25" big onPress={() => setScoring(true)} />
        </View>
      )}

      {askRelay ? (
        <View style={{ position: 'absolute', inset: 0, backgroundColor: 'rgba(0,0,0,0.7)', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
          <View style={{ backgroundColor: '#FFF', borderRadius: 18, padding: 18, width: '100%', maxWidth: 460, gap: 10 }}>
            <Text style={{ fontWeight: '900', fontSize: 18 }}>Live code daalein</Text>
            <Text style={{ color: '#56645C' }}>Run Start-Live on the laptop and paste the code it shows (wss://…). Once is enough.</Text>
            <RelayInput
              onSave={(v) => {
                // Stamp the live claim (36C): connecting swaps Go live
                // to Stop live in the same spot behind this overlay.
                lastLiveTap.current = Date.now();
                saveRelay(v);
                setRelay(v);
                setAskRelay(false);
                wantLive.current = true;
                connect(v);
              }}
              onCancel={() => setAskRelay(false)}
            />
          </View>
          <OpenAbsorb open />
        </View>
      ) : null}
    </View>
  );
}

function Ctl({ label, onPress, tone, big }: { label: string; onPress: () => void; tone?: string; big?: boolean }) {
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => ({
        backgroundColor: tone ?? 'rgba(0,0,0,0.55)',
        paddingHorizontal: big ? 20 : 12,
        paddingVertical: big ? 14 : 8,
        borderRadius: 999,
        opacity: pressed ? 0.8 : 1,
      })}
    >
      <Text style={{ color: '#FFF', fontWeight: '800', fontSize: big ? 17 : 13 }}>{label}</Text>
    </Pressable>
  );
}

function RelayInput({ onSave, onCancel }: { onSave: (v: string) => void; onCancel: () => void }) {
  const [value, setValue] = useState('');
  const valid = /^wss?:\/\/\S+\/live\?k=\S+$/.test(value.trim());
  return (
    <>
      <TextInput
        value={value}
        onChangeText={setValue}
        placeholder="wss://….trycloudflare.com/live?k=…"
        autoCapitalize="none"
        autoCorrect={false}
        style={{ borderWidth: 1, borderColor: valid || !value ? '#DCE3D8' : '#C2412D', borderRadius: 12, padding: 12, fontSize: 15 }}
      />
      <View style={{ flexDirection: 'row', gap: 10, justifyContent: 'flex-end' }}>
        <Pressable onPress={onCancel} style={{ padding: 12 }}>
          <Text style={{ fontWeight: '700' }}>Cancel</Text>
        </Pressable>
        <Pressable
          disabled={!valid}
          onPress={() => onSave(value.trim())}
          style={{ backgroundColor: '#1E7A4C', opacity: valid ? 1 : 0.4, paddingHorizontal: 18, paddingVertical: 12, borderRadius: 12 }}
        >
          <Text style={{ color: '#FFF', fontWeight: '800' }}>Go live</Text>
        </Pressable>
      </View>
    </>
  );
}
