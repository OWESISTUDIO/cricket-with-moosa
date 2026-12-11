import { Ionicons } from '@expo/vector-icons';
import * as DocumentPicker from 'expo-document-picker';
import { router } from 'expo-router';
import * as MediaLibrary from 'expo-media-library';
import * as ScreenOrientation from 'expo-screen-orientation';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState, Linking, Modal, PanResponder, PermissionsAndroid, Platform, Pressable, ScrollView, Share, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { noteProblem } from '@/accounts/errors';
import { hasDestination, loadPlan, planFps, planProblem, savePlan, type FbPrivacy, type LivePlan } from '@/accounts/plan';
import { saveLiveSetup } from '@/accounts/saveSetup';
import { prepareLive, resumePrepared, serializeSessions } from '@/accounts/prepare';
import { youTubeToken } from '@/accounts/auth';
import { youTubeViewers, type LiveSession } from '@/accounts/youtubeApi';
import { deliveries, momentFor, scoreModel } from '@/design/scoreModel';
import { useScoreboardSize } from '@/design/scoreboardSize';
import { detectBallSpeed, DETECTION_WINDOW_MS, parseMotionSamples, SAMPLE_STEP_MS } from '@/engine/ballSpeedDetect';
import { isAutoSpeedEnabled, loadAutoSpeedSetting, noteAutoSpeedFailed, setAutoSpeedMeasuring, suggestAutoSpeed } from '@/live/autoSpeed';
import { liveUrl } from '@/live/links';
import { composeTicker, tournamentTickerScores } from '@/live/tickerScores';
import { useDirectory } from '@/live/useDirectory';
import { endPoll, startPoll, usePoll } from '@/live/poll';
import { PollHostControls } from '@/live/PollControls';
import { loadYtChatPrefs, saveYtChatPrefs, useYouTubeChat, type YtChatPrefs } from '@/live/youtubeChat';
import { ScoringPanel, type ScoreActions } from '@/scoring/ScoringPanel';
import { setVoicePrefs, useVoiceCommentary, useVoicePrefs } from '@/scoring/Voice';
import { usePro } from '@/pro/license';
import { addBroadcastAd, getBroadcastAds, loadBroadcastAds, removeBroadcastAd, setActiveBroadcastAd, setBreakHighlights, setBreakSlate, setEndOfOverGraphic, setSponsorBug, setTicker, setTickerScores, useBroadcastAds } from '@/store/broadcastAds';
import { closeOpenRecordings, getMatch, noteRecording, setLiveSession, setWatch as saveWatch, stateOf, useMatches, type StoredMatch } from '@/store/matches';
import { recordingBytesPerHour, recordingMinutesLeft, recordingTimeText, storageLevel } from '@/engine/storageGuard';
import { batsmanForm } from '@/engine/history';
import { batsmanProfile } from '@/engine/profile';
import { usePlayerLinks } from '@/team/playerLinks';
import { pointsTable } from '@/engine/tournament';
import { cutPlan, moments } from '@/engine/clips';
import { formatBytes, recordingPieces } from '@/engine/storage';
import { useFreeSpace } from '@/store/freeSpace';
import { useTournament } from '@/store/tournaments';
import { loadStreamKeys, type StreamKeys } from '@/store/streamKeys';
import { joinCode, type CamOrder, type CameraAdCatalog } from '@/team/protocol';
import { registerLocalCamera, noteLocalAngle, setLocalCameraFeed, useCamState } from '@/team/host';
import { Choices, Group, Row, RowButton, Toggle } from '@/ui/SettingsKit';
import { Text, TextInput } from '@/ui/Text';
import { useColors } from '@/ui/tokens';
import { LiveStudioView, CameraFeedView, getLanAddress, makeHighlightsMany, sampleMotion, type LiveStatusEvent } from '../../modules/live-studio';
import { FEED_PORT, TWO_CAMERAS_SHORT, feedQuality, feedQualityLabel, getCameraId, type CameraAngle, type FeedQuality } from '@/live/cameraAngles';
import { failureText } from './failureText';
import { AdjustPanel } from './AdjustPanel';
import { YouTubeChatPanel } from './YouTubeChatPanel';
import { DEFAULT_GRADE, gradeToNative, isNeutralGrade, loadGrade, saveGrade, type GradeValues } from './grade';
import { LiveSetup } from './LiveSetup';
import { ScoringSplit } from './ScoringSplit';
import { graphicsFor } from './Graphics';
import { OverlayCapture, type Graphic } from './OverlayCapture';
import { pollOverlayVisible } from './PollOverlayCard';

type Dest = 'youtube' | 'facebook';
type DestState = LiveStatusEvent['state'] | 'off';
type Way = 'landscape';

function connectingDestinations(urls: [string, string]): Record<Dest, DestState> {
  return { youtube: urls[0] ? 'connecting' : 'off', facebook: urls[1] ? 'connecting' : 'off' };
}

const RED = '#D10F25';
const GREEN = '#1E7A4C';
/** The redesign's navy, as a translucent glass panel over the video. */
const NAVY_GLASS = 'rgba(16,27,58,0.72)';
const NAVY_GLASS_BORDER = 'rgba(255,255,255,0.16)';

/**
 * A camera phone joined to someone else's match: the score comes from the owner's phone, balls go
 * back to it, and the stream address comes locked from the owner (it has the accounts).
 */
export interface RemoteCamera {
  actions: ScoreActions;
  cam: CamOrder | null;
  askCam: (ask: 'request' | 'stop') => Promise<string | null>;
  reportAds: (catalog: CameraAdCatalog) => Promise<boolean>;
  /** An auto-measured ball speed from this camera phone, for the owner's next ball. */
  reportSpeed: (speedKmh: number, confidence: 'high' | 'medium' | 'low') => Promise<string | null>;
  /** The join code this phone used (shown in its settings to pass on). */
  code: string;
  /** This phone's stable camera id (for two angles). */
  cameraId: string | null;
  /** Tell the owner "here I am" for two angles (LAN address from this screen). */
  announceCamera: (ip: string) => Promise<boolean>;
  /** Tell the owner which angle is live and how the second link is doing (main camera only). */
  reportAngle: (angle: CameraAngle, feed: 'connected' | 'connecting' | 'lost' | 'off', fps?: number, kbps?: number) => Promise<boolean>;
  /**
   * True when the owner films on their own phone ("Stream + score"): this phone
   * joined as the scorer, so its camera is only ever the second angle (Camera 2)
   * — it feeds the main phone over the LAN and can never stream itself, even
   * before the first order arrives.
   */
  feederOnly?: boolean;
}

/**
 * Live + scoring on one phone, no laptop: camera, burned-in scoreboard and two RTMP connections
 * (YouTube and Facebook) all run natively. The video is always landscape and the screen locks
 * sideways, so the picture fills the screen and the scoreboard fits the video.
 * Everything here except the scoreboard is app UI and never appears in the stream.
 */
export function CameraStudio({ match, remote }: { match: StoredMatch; remote?: RemoteCamera }) {
  // The tournament this match belongs to, for its logo on the stream graphics.
  const tournament = useTournament(match.tournament?.id ?? '');
  // Every match on this phone — the striker's form graphic reads the others.
  const allMatches = useMatches();
  // Recorded player moves (item 71): the profile graphic's career lines merge
  // a moved player's teams into one career, like the rankings do.
  const playerLinks = usePlayerLinks();
  // The public live directory, followed while a tournament match is on this
  // screen (its scores can join the ticker, item 51) — a hook, so it sits
  // with the other hooks at the top, above every early return.
  const directory = useDirectory(!!match.tournament);
  const insets = useSafeAreaInsets();
  const state = useMemo(() => stateOf(match), [match]);
  // Viewer poll: on the owner's own phone the tally lives in this phone's poll
  // store; on a helper's camera phone the poll arrives inside the owner's snapshot
  // (match.poll) and only the overlay shows it — starting one is the host's job.
  const localPoll = usePoll(remote ? undefined : match.setup.id);
  const poll = localPoll ?? match.poll ?? null;
  // The poll card can be taken off the stream picture without ending the poll
  // (FAISAL, 2026-12-10: it had no hide option at all). Keyed by poll id, so
  // the next poll starts visible again.
  const [pollHiddenFor, setPollHiddenFor] = useState<string | null>(null);
  // eslint-disable-next-line react-hooks/purity -- wall-clock grace check, like OverlayCapture's.
  const pollOnAir = pollOverlayVisible(poll, Date.now());
  const pollHidden = !!poll && pollHiddenFor === poll.id;
  const model = useMemo(() => scoreModel(state, match.designId, match.teamColours, match.venue ?? null), [state, match.designId, match.teamColours, match.venue]);
  const voice = useVoicePrefs();
  const adsState = useBroadcastAds();
  // The scoreboard size (item 85): one factor for the captured overlay bar
  // and the native fallback painter alike.
  const boardSize = useScoreboardSize();
  // Picture grading (the Adjust panel): five sliders, persisted, sent to the native
  // GL filters as one JSON. While the panel is open it is the only control on screen.
  const [grade, setGradeState] = useState<GradeValues>(DEFAULT_GRADE);
  const [adjustOpen, setAdjustOpen] = useState(false);
  const gradeJson = useMemo(() => JSON.stringify(gradeToNative(grade)), [grade]);
  // Applying is instant (state → the native filters), but the save is debounced:
  // a drag fires a change per move, and an AsyncStorage write for every one of
  // them floods the JS thread mid-drag, which made the Adjust sliders stutter.
  const gradeSaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const gradeRef = useRef(grade);
  const changeGrade = useCallback((next: GradeValues) => {
    gradeRef.current = next;
    setGradeState(next);
    if (gradeSaveTimer.current) clearTimeout(gradeSaveTimer.current);
    gradeSaveTimer.current = setTimeout(() => {
      gradeSaveTimer.current = null;
      void saveGrade(next);
    }, 350);
  }, []);
  // The exposure slide's indicator: shown while the operator drags on the picture's
  // right side, then faded shortly after the drag ends.
  const [slideHud, setSlideHud] = useState<{ value: number; min: number; max: number } | null>(null);
  const slideHudTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [focusRing, setFocusRing] = useState<{ x: number; y: number } | null>(null);
  const focusTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const videoRef = useRef({ x: 0, y: 0, w: 0, h: 0 });
  const [resumeAsk, setResumeAsk] = useState(false);
  const [stopAsk, setStopAsk] = useState(false);
  const lastRemoteReplay = useRef(0);
  /** The recording-failure banner is shown once until a piece starts again. */
  const recordingNoteShown = useRef(false);
  const lastRemoteAd = useRef(0);
  const lastRemoteTransport = useRef('');
  const reportAds = remote?.reportAds;
  const reportSpeed = remote?.reportSpeed;
  useEffect(() => {
    void loadBroadcastAds();
    void loadAutoSpeedSetting();
    void loadGrade().then(setGradeState);
  }, []);
  useEffect(() => {
    if (!reportAds) return;
    const catalog: CameraAdCatalog = {
      ads: adsState.ads.slice(0, 50).map(({ id, name, kind }) => ({ id, name: name.slice(0, 96), kind })),
      active: adsState.activeAdId,
    };
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const publish = async () => {
      const ok = await reportAds(catalog).catch(() => false);
      if (!cancelled && !ok) timer = setTimeout(() => void publish(), 5000);
    };
    void publish();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [reportAds, adsState.ads, adsState.activeAdId]);
  useVoiceCommentary(match.setup, match.events);
  const [granted, setGranted] = useState(Platform.OS !== 'android');
  const [keys, setKeys] = useState<StreamKeys | null>(null);
  const [plan, setPlan] = useState<LivePlan | null>(null);
  const [title, setTitle] = useState(`${match.setup.teams[0].name} vs ${match.setup.teams[1].name}`);
  const [settings, setSettings] = useState(false);
  // The top status row is collapsed by default (FAISAL, 2026-12-07): only the
  // first pill — the LIVE button — shows; tapping it opens the rest of the row.
  const [statusOpen, setStatusOpen] = useState(false);
  const [whereOpen, setWhereOpen] = useState(false);
  // TV graphics on the live video: only when chosen, until removed (or for a few seconds).
  const [graphic, setGraphic] = useState<Graphic | null>(null);
  const [graphicsOpen, setGraphicsOpen] = useState(false);
  const [hideBar, setHideBar] = useState(false);
  const [recording, setRecording] = useState(false);
  // Instant replay: the last seconds again, slow, over the picture (screen, live and recording).
  const [replayAsk, setReplayAsk] = useState('');
  const [replayState, setReplayState] = useState<'preparing' | 'playing' | null>(null);
  // Two camera angles, one smooth stream: the second phone feeds this phone over
  // the LAN, and the switch only flips the feed filter — the RTMP connections
  // never stop. Sound always stays on this phone's microphone.
  const [angle, setAngle] = useState<CameraAngle>(1);
  const [angleAsk, setAngleAsk] = useState('');
  const [feedState, setFeedState] = useState<'off' | 'connecting' | 'connected' | 'lost'>('off');
  const [feedQualityState, setFeedQuality] = useState<FeedQuality>('off');
  const [feedFps, setFeedFps] = useState(0);
  const [feedStatus, setFeedStatus] = useState<string | null>(null);
  const [lanIp, setLanIp] = useState<string | null>(null);
  const lastAngleReport = useRef(0);
  const switchAngle = useCallback((next: CameraAngle) => {
    setAngleAsk(`${String(next)}|${String(Date.now())}`);
    setAngle(next);
  }, []);
  const camState = useCamState(match.setup.id);
  const [suggest, setSuggest] = useState(false);
  // The last 4 / 6 / wicket: when it was scored and how it looks, for the replay wipe.
  const lastMoment = useRef<{ at: number; label: string; colour: string; accent: string; sub: string; how: string } | null>(null);
  const pro = usePro();
  // YouTube live chat over the picture (FAISAL): a mic-style on/off toggle and a
  // glass panel of the broadcast's own comments, with replies as the channel.
  // App UI only — it is never part of the overlay capture, so it never reaches
  // the stream, and its polling never touches the native stream path.
  const [ytPrefs, setYtPrefs] = useState<YtChatPrefs>({ on: false, opacity: 70 });
  useEffect(() => {
    let live = true;
    void loadYtChatPrefs().then((p) => {
      if (live) setYtPrefs(p);
    });
    return () => {
      live = false;
    };
  }, []);
  // The YouTube broadcast the current live on this screen was made from. Only an
  // account-made live has one the app may read chat for; it is set when the live
  // is prepared and cleared when it ends.
  const [ytBroadcast, setYtBroadcast] = useState<{ id: string; liveChatId?: string } | null>(null);
  const ytChatBlocked = remote
    ? 'YouTube chat shows on the phone that started the live — that phone holds the account.'
    : plan?.youtube === 'key'
      ? 'YouTube chat account mode par hi chalta hai — stream key se comments nahi parhe ja sakte.'
      : plan?.youtube === 'off'
        ? 'YouTube is off in the live destination. Turn YouTube on (account mode) and its comments can show here.'
        : null;
  const ytChat = useYouTubeChat({
    enabled: ytPrefs.on && !ytChatBlocked,
    broadcastId: ytBroadcast?.id ?? null,
    liveChatId: ytBroadcast?.liveChatId ?? null,
    getToken: youTubeToken,
  });
  const applyYtPrefs = (next: YtChatPrefs) => {
    setYtPrefs(next);
    void saveYtChatPrefs(next);
  };
  const askReplay = () => {
    if (!remote && !pro.active) {
      router.push('/pro' as never);
      return;
    }
    setSuggest(false);
    // The last 4 / 6 / wicket stays the replay's moment until a newer one
    // replaces it (or undo takes it back — see the deliveries effect): the
    // Replay button exists to show that moment again, and its opening
    // animation must not quietly expire while the scorer finishes the over.
    const m = lastMoment.current;
    // Ends just before the ball was scored, so the replay shows the shot, not the SIX graphic.
    setReplayAsk(JSON.stringify({ id: Date.now(), seconds: 10, slow: true, endAt: m?.at ?? Date.now(), label: m?.label ?? 'REPLAY', colour: m?.colour ?? '', accent: m?.accent ?? '', sub: m?.sub ?? '', how: m?.how ?? '' }));
  };
  const stopReplay = () => setReplayAsk(JSON.stringify({ id: Date.now(), stop: true }));
  // Automatic ball speed: when a replay starts playing, sample motion out of the
  // clip it plays and let the detector find the delivery. Runs on this phone for
  // every replay by default (FAISAL: "by default auto ho"); the scorer can turn
  // it off for low-end phones in the speed panel. One run per clip — a replay
  // played twice measures once. A remote camera phone sends the result to the
  // owner's phone over the team channel; a local camera writes the shared store
  // directly. Any failure just means "couldn't measure": the ball goes without
  // a speed (auto is the only mode — the manual taps are gone).
  const autoSpeedRun = useRef<string | null>(null);
  const runAutoSpeed = async (clipPath: string) => {
    if (autoSpeedRun.current === clipPath) return;
    autoSpeedRun.current = clipPath;
    try {
      await loadAutoSpeedSetting();
      if (!isAutoSpeedEnabled()) return;
      setAutoSpeedMeasuring();
      const raw = await sampleMotion(clipPath, DETECTION_WINDOW_MS, SAMPLE_STEP_MS);
      const samples = parseMotionSamples(raw);
      if (!samples) {
        noteAutoSpeedFailed('Could not read the replay video.');
        return;
      }
      const result = detectBallSpeed(samples);
      if (!result.ok) {
        noteAutoSpeedFailed(result.reason);
        return;
      }
      // Low confidence is not a measurement the scorer can trust — it is a
      // "couldn't measure", and the ball goes without a speed.
      if (result.delivery.band === 'low') {
        noteAutoSpeedFailed('low-confidence');
        return;
      }
      suggestAutoSpeed(result.delivery.speedKmh, result.delivery.band);
      if (reportSpeed) {
        void reportSpeed(result.delivery.speedKmh, result.delivery.band).catch(() => undefined);
      }
    } catch {
      noteAutoSpeedFailed('Could not read the replay video.');
    }
  };
  useEffect(() => () => {
    if (focusTimer.current) clearTimeout(focusTimer.current);
    // Flush a debounced grade save: closing the studio inside the debounce
    // window must not lose the last adjustment.
    if (gradeSaveTimer.current) {
      clearTimeout(gradeSaveTimer.current);
      gradeSaveTimer.current = null;
      void saveGrade(gradeRef.current);
    }
  }, []);
  // All picture gestures are native now (pinch zoom, the right-side exposure
  // slide, tap-to-focus — see LiveStudioView); the app only draws the feedback.
  const showFocusRing = (nx: number, ny: number) => {
    const v = videoRef.current;
    if (v.w <= 0 || v.h <= 0) return;
    setFocusRing({ x: v.x + nx * v.w, y: v.y + ny * v.h });
    if (focusTimer.current) clearTimeout(focusTimer.current);
    focusTimer.current = setTimeout(() => setFocusRing(null), 1100);
  };
  const onExposureEvent = (nativeEvent: { min: number; max: number; value: number; sliding: boolean }) => {
    if (slideHudTimer.current) {
      clearTimeout(slideHudTimer.current);
      slideHudTimer.current = null;
    }
    if (nativeEvent.sliding) {
      setSlideHud({ value: nativeEvent.value, min: nativeEvent.min, max: nativeEvent.max });
    } else {
      // The drag ended (or the camera just reported its range): fade the indicator.
      slideHudTimer.current = setTimeout(() => setSlideHud(null), 700);
    }
  };
  const graphicTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const showGraphic = (g: Graphic | null, seconds?: number) => {
    if (graphicTimer.current) clearTimeout(graphicTimer.current);
    graphicTimer.current = null;
    setGraphic(g);
    if (g && seconds) graphicTimer.current = setTimeout(() => setGraphic(null), seconds * 1000);
  };
  // The ticker drag (FAISAL, 2026-12-07: grab the patti on the live picture and park
  // it anywhere): while dragging, the chip's top-left in screen points; on release it
  // becomes the stored spot (fractions of the video frame) and the stream follows.
  const [tickerDrag, setTickerDrag] = useState<{ x: number; y: number } | null>(null);
  const tickerGrab = useRef({ dx: 0, dy: 0 });
  const tickerAnchor = adsState.tickerSpot ?? (adsState.tickerPos === 'top' ? { x: 0.03, y: 0.03 } : { x: 0.03, y: 0.88 });
  // The handlers read only refs and the store; the manual memoization is
  // intentional — the responder must be created once — and the compiler cannot
  // preserve it because the handlers legitimately close over refs (the same
  // pattern as the Adjust panel's sliders).
  /* eslint-disable react-hooks/refs */
  const tickerPan = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderGrant: (e) => {
          // The anchor as the store holds it now (the responder is created once).
          const ads = getBroadcastAds();
          const a = ads.tickerSpot ?? (ads.tickerPos === 'top' ? { x: 0.03, y: 0.03 } : { x: 0.03, y: 0.88 });
          const v = videoRef.current;
          tickerGrab.current = {
            dx: e.nativeEvent.pageX - (v.x + a.x * v.w),
            dy: e.nativeEvent.pageY - (v.y + a.y * v.h),
          };
        },
        onPanResponderMove: (e) => {
          const v = videoRef.current;
          setTickerDrag({
            x: Math.min(Math.max(e.nativeEvent.pageX - tickerGrab.current.dx, v.x), v.x + Math.max(0, v.w - 80)),
            y: Math.min(Math.max(e.nativeEvent.pageY - tickerGrab.current.dy, v.y), v.y + Math.max(0, v.h - 44)),
          });
        },
        onPanResponderRelease: (e) => {
          const v = videoRef.current;
          if (v.w > 0 && v.h > 0) {
            const left = Math.min(Math.max(e.nativeEvent.pageX - tickerGrab.current.dx, v.x), v.x + v.w);
            const top = Math.min(Math.max(e.nativeEvent.pageY - tickerGrab.current.dy, v.y), v.y + v.h);
            setTicker({ tickerSpot: { x: (left - v.x) / v.w, y: (top - v.y) / v.h } });
          }
          setTickerDrag(null);
        },
        onPanResponderTerminate: () => setTickerDrag(null),
      }),
    [],
  );
  /* eslint-enable react-hooks/refs */
  const localControl = camState.localControl;
  const localCameraMatch = !remote && match.team?.ownerRole === 'both' ? match.setup.id : null;
  useEffect(() => {
    if (localCameraMatch) return registerLocalCamera(localCameraMatch);
  }, [localCameraMatch]);
  // Two angles: this phone's LAN address (for the feed) and, for the owner's own
  // camera, its registration as Camera 1. A remote camera announces itself to the
  // owner instead, so the owner can assign Camera 1 / Camera 2 and tell Camera 2
  // where to send its picture.
  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setInterval> | undefined;
    void getLanAddress()
      .then((ip) => {
        if (!alive) return;
        setLanIp(ip);
        if (localCameraMatch) {
          void getCameraId().then((id) => {
            if (!alive) return;
            setLocalCameraFeed(localCameraMatch, id, ip);
            // Keep Camera 1 fresh: the owner re-announces it every 20 s, like a
            // remote camera does, so it is never pruned as stale while this screen
            // is open — otherwise a re-announcing Camera 2 could be promoted to
            // Camera 1 by mistake. When the screen closes the timer stops and the
            // entry goes stale on its own, as it should.
            timer = setInterval(() => setLocalCameraFeed(localCameraMatch, id, ip), 20_000);
          });
        }
      })
      .catch(() => undefined);
    return () => {
      alive = false;
      if (timer) clearInterval(timer);
    };
  }, [localCameraMatch]);
  const announceCamera = remote?.announceCamera;
  const remoteCameraId = remote?.cameraId;
  useEffect(() => {
    if (!remote || !remoteCameraId) return;
    let alive = true;
    let timer: ReturnType<typeof setInterval> | undefined;
    const announce = async () => {
      const ip = lanIp ?? (await getLanAddress().catch(() => null));
      if (!alive || !ip) return;
      setLanIp(ip);
      await announceCamera?.(ip).catch(() => undefined);
    };
    void announce();
    timer = setInterval(() => void announce(), 20_000);
    return () => {
      alive = false;
      if (timer) clearInterval(timer);
    };
  }, [remote, remoteCameraId, lanIp, announceCamera]);
  // Each local-control delivery is a new command; applying it (replay, graphic, ad, slate,
  // ticker) is intentional sync of external state, once per delivery.
  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    if (!localCameraMatch || !localControl) return;
    if (localControl.replayStopAt) stopReplay();
    if (localControl.replayAt) askReplay();
    if (localControl.graphic !== undefined) showGraphic(localControl.graphic as Graphic | null);
    if (localControl.adPick) {
      if (localControl.adPick.id) setBreakSlate(false);
      setActiveBroadcastAd(localControl.adPick.id);
    }
    if (localControl.breakSlate !== undefined) {
      if (localControl.breakSlate) setActiveBroadcastAd(null);
      setBreakSlate(localControl.breakSlate);
    }
    if (localControl.ticker) {
      const { on, text, pos } = localControl.ticker;
      // An edge command (Top/Bottom) also clears any dragged spot: the edge wins.
      setTicker({ tickerOn: on, tickerText: text, tickerPos: pos, tickerSpot: null });
    }
    if (localControl.sponsorBug) {
      const bug = localControl.sponsorBug;
      if (bug.id === null || adsState.ads.some((ad) => ad.id === bug.id && ad.kind === 'image')) {
        setSponsorBug({ adId: bug.id, corner: bug.corner });
      }
    }
    if (localControl.endOfOver !== undefined) setEndOfOverGraphic(localControl.endOfOver);
    if (localControl.breakHighlights !== undefined) setBreakHighlights(localControl.breakHighlights);
    if (localControl.tickerScores !== undefined) setTickerScores(localControl.tickerScores);
    if (camState.angle === 1 || camState.angle === 2) switchAngle(camState.angle);
  // Each delivery is a new command. A score render must not replay it.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [localCameraMatch, localControl]);
  /* eslint-enable react-hooks/set-state-in-effect */
  // Remote controls sent from the owner's "sirf scoring" phone (replay, scorecard/graphics, break slate, ticker).
  // Each cam object is a new command; applying it is intentional sync of external state, once
  // per delivery. The helpers (askReplay and friends) are recreated every render by design, so
  // they stay out of the dependency array — adding them would re-apply the commands on each render.
  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    const cam = remote?.cam;
    if (!cam) return;
    const replayAt = Math.max(cam.replayAt ?? 0, cam.replayStopAt ?? 0);
    if (replayAt > lastRemoteReplay.current) {
      lastRemoteReplay.current = replayAt;
      if (Math.abs(Date.now() - replayAt) < 20_000) {
        if (replayAt === cam.replayStopAt) stopReplay();
        else askReplay();
      }
    }
    if (cam.adPick && cam.adPick.at > lastRemoteAd.current) {
      if (cam.adPick.id === null || adsState.ads.some((ad) => ad.id === cam.adPick?.id)) {
        lastRemoteAd.current = cam.adPick.at;
        if (cam.adPick.id) setBreakSlate(false);
        setActiveBroadcastAd(cam.adPick.id);
      }
    }
    if (cam.graphic !== undefined) {
      setGraphic(cam.graphic === 'scorecard' ? 'card' : (cam.graphic as Graphic | null));
    }
    if (cam.breakSlate !== undefined) {
      setBreakSlate(cam.breakSlate);
    }
    if (cam.ticker) {
      setTicker({ tickerOn: cam.ticker.on, tickerText: cam.ticker.text, tickerPos: cam.ticker.pos, tickerSpot: null });
    }
    if (cam.sponsorBug) {
      const bug = cam.sponsorBug;
      if (bug.id === null || adsState.ads.some((ad) => ad.id === bug.id && ad.kind === 'image')) {
        setSponsorBug({ adId: bug.id, corner: bug.corner });
      }
    }
    if (cam.endOfOver !== undefined) setEndOfOverGraphic(cam.endOfOver);
    if (cam.breakHighlights !== undefined) setBreakHighlights(cam.breakHighlights);
    if (cam.tickerScores !== undefined) setTickerScores(cam.tickerScores);
    // Two angles: the owner's switch (or the scorer's, via the owner) — one tap,
    // and the main phone flips the feed filter. Nothing restarts.
    if (cam.angle === 1 || cam.angle === 2) switchAngle(cam.angle);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- askReplay is intentionally not a dep (see above).
  }, [remote?.cam, adsState.ads]);
  /* eslint-enable react-hooks/set-state-in-effect */
  // The addresses the stream is sent to, fixed when "Live" is pressed (accounts make new ones).
  const [liveUrls, setLiveUrls] = useState<[string, string]>(['', '']);
  const [watch, setWatch] = useState<[string, string]>(['', '']);
  const [preparing, setPreparing] = useState(false);
  const sessions = useRef<LiveSession[]>([]);
  const [streaming, setStreaming] = useState(false);
  const [resumeBreak, setResumeBreak] = useState(false);
  const connectedOnce = useRef(false);
  const [facing, setFacing] = useState<'back' | 'front'>('back');
  const [scoring, setScoring] = useState(false);
  const [dest, setDest] = useState<Record<Dest, DestState>>({ youtube: 'off', facebook: 'off' });
  const streamStates = useRef<Record<Dest, DestState>>({ youtube: 'off', facebook: 'off' });
  const [message, setMessage] = useState<string | null>(null);
  // Plain function, not useCallback: the compiler cannot preserve a manual memoization here,
  // and it auto-memoizes the handler itself when it compiles this component.
  const onAdImageError = () => {
    setActiveBroadcastAd(null);
    setMessage('Could not load this sponsor image.');
  };

  function updateDestinations(next: Record<Dest, DestState>) {
    streamStates.current = next;
    setDest(next);
  }
  // The app-drawn scoreboard picture for the stream (null → native painter draws the bar).
  const [overlayImage, setOverlayImage] = useState<string | null>(null);
  const onImage = useCallback((uri: string | null) => setOverlayImage(uri), []);
  // The native fallback scoreboard only if the chosen design's picture has not come within 3 s,
  // so the bar opens in the chosen design instead of flashing the default one first.
  const [fallbackBar, setFallbackBar] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setFallbackBar(true), 3000);
    return () => clearTimeout(t);
  }, []);
  const { width: winW, height: winH } = useWindowDimensions();
  const upright = winH > winW;
  const finished = !!state.result;

  // Streaming is landscape-only: the screen always locks sideways (a saved plan from
  // before portrait was removed is read back as landscape in loadPlan).
  const way: Way = 'landscape';
  const mic = plan?.mic ?? true;
  const quality = plan?.quality ?? 1080;
  const fps = planFps(plan);
  // Storage guard: the sole clean recording writes at the plan's quality
  // (≈2.0 GB/h at 1080p). Free space is read on entry — before going
  // live — and re-read every 30 s while a recording is actually writing. The
  // guard only ever warns; it never deletes or stops anything.
  const willRecord = !finished && (remote ? true : plan?.record ?? true);
  const freeBytes = useFreeSpace(willRecord && (streaming || recording));
  const guardLevel = willRecord ? storageLevel(freeBytes) : 'ok';
  const guardMinutes = freeBytes != null ? recordingMinutesLeft(freeBytes, recordingBytesPerHour(quality)) : 0;
  // Live viewer count (YouTube broadcasts only): read every 15 s while
  // streaming, and quietly — Facebook has no such number here, a broadcast
  // that is not live yet has none. YouTube omits concurrentViewers on some
  // reads even mid-live, so a missing number keeps the last known count
  // instead of making the pill vanish; it clears when the stream stops.
  // Nothing in this path may disturb the stream, so every failure is swallowed.
  const [viewers, setViewers] = useState<number | null>(null);
  const ytBroadcastId = ytBroadcast?.id ?? null;
  useEffect(() => {
    if (!streaming) return;
    let stop = false;
    const tick = async () => {
      const id = ytBroadcastId ?? sessions.current.find((s) => s.platform === 'youtube' && s.id)?.id;
      if (!id) return;
      try {
        const n = await youTubeViewers(id, await youTubeToken());
        if (!stop && n != null) setViewers(n);
      } catch {
        // Keep the last known count; the next tick retries.
      }
    };
    void tick();
    const t = setInterval(() => void tick(), 15_000);
    return () => {
      stop = true;
      clearInterval(t);
    };
  }, [streaming, ytBroadcastId]);

  const changePlan = (patch: Partial<LivePlan>) => {
    if (!plan) return;
    const next = { ...plan, ...patch };
    setPlan(next);
    void savePlan(next);
  };

  // The screen locks sideways; the stream is prepared again once it has turned.
  useEffect(() => {
    if (Platform.OS === 'web') return;
    void ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.LANDSCAPE).catch(() => undefined);
  }, [way]);
  // The camera starts only once the screen has really turned sideways (it used to start
  // mid-turn and stay the wrong shape); if a phone will not turn, it starts anyway after a moment.
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setWaited(true), 2500);
    return () => clearTimeout(t);
  }, [way]);
  const settled = !!plan && (waited || !upright);

  // The camera mends itself: no picture within 4 s → open it again (twice); Settings → Restart camera.
  const [camKey, setCamKey] = useState(0);
  const [previewOk, setPreviewOk] = useState(false);
  const tries = useRef(0);
  const restartCamera = useCallback(() => {
    setPreviewOk(false);
    setCamKey((k) => k + 1);
  }, []);
  useEffect(() => {
    if (!settled || previewOk || streaming) return undefined;
    const t = setTimeout(() => {
      if (tries.current < 2) {
        tries.current += 1;
        restartCamera();
      }
    }, 4000);
    return () => clearTimeout(t);
  }, [settled, previewOk, streaming, camKey, restartCamera]);
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active' && !streaming) {
        tries.current = 0;
        restartCamera();
      }
    });
    return () => sub.remove();
  }, [streaming, restartCamera]);
  useEffect(
    () => () => {
      void ScreenOrientation.unlockAsync().catch(() => undefined);
    },
    [],
  );

  // A new 4 / 6 / wicket (never on undo). The moment no longer plays full-screen on
  // the live — the scoreboard's own zone flips and the truck/duck ride the lane
  // (scoreModel's event/milestone/duck, drawn by the bar and the native painter).
  // The moment is kept here for the replay: its full-screen card now opens the
  // replay instead (askReplay carries it into the native replay wipe).
  const count = deliveries(state);
  const seen = useRef(count);
  useEffect(() => {
    const forward = count > seen.current;
    // Undo took a ball back: the stored moment belonged to a ball that no
    // longer exists, so the replay must not open with its animation.
    if (count < seen.current) lastMoment.current = null;
    seen.current = count;
    const c = forward ? momentFor(state, model.palette) : null;
    // A 4, 6 or wicket: offer a replay for a few seconds (only when something is recording).
    if (c) {
      lastMoment.current = { at: Date.now(), label: c.label, colour: c.colour, accent: c.accent, sub: c.sub, how: c.how ?? '' };
      setSuggest(true);
      const t = setTimeout(() => setSuggest(false), 12_000);
      return () => clearTimeout(t);
    }
    return undefined;
  }, [count, state, model.palette]);

  const camOrder = remote?.cam ?? null;
  // Orders from the owner's phone (go live / stop, stream addresses, notes). Applying each
  // new transport is intentional sync of external state, once per delivery.
  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    if (!camOrder) return;
    const transport = JSON.stringify([camOrder.transportAt, camOrder.live, camOrder.urls]);
    if (transport === lastRemoteTransport.current) return;
    lastRemoteTransport.current = transport;
    if (camOrder.note) setMessage(camOrder.note);
    if (camOrder.watch) setWatch(camOrder.watch);
    if (remote?.feederOnly) {
      // Camera 2 never streams: whatever an order says (even a stale plain one
      // retained from before per-camera orders), this phone only feeds.
      setPreparing(false);
      setStreaming(false);
    } else if (camOrder.live && (camOrder.urls[0] || camOrder.urls[1])) {
      setPreparing(false);
      setLiveUrls(camOrder.urls);
      if (!streaming) updateDestinations(connectingDestinations(camOrder.urls));
      setStreaming(true);
    } else if (!camOrder.live) {
      setPreparing(false);
      setResumeBreak(false);
      connectedOnce.current = false;
      setStreaming(false);
    }
  }, [camOrder, streaming, remote?.feederOnly]);
  /* eslint-enable react-hooks/set-state-in-effect */

  useEffect(() => {
    void loadStreamKeys().then(async (k) => {
      setKeys(k);
      setPlan(await loadPlan({ youtube: !!k.youtube.trim(), facebook: !!k.facebook.trim() }));
    });
    if (Platform.OS === 'android') {
      void PermissionsAndroid.requestMultiple([PermissionsAndroid.PERMISSIONS.CAMERA, PermissionsAndroid.PERMISSIONS.RECORD_AUDIO]).then((r) =>
        setGranted(Object.values(r).every((v) => v === PermissionsAndroid.RESULTS.GRANTED)),
      );
      // Separate, so saying no to notifications never blocks the camera. Without it the stream
      // still runs; only the "Live chal raha hai" notice is hidden.
      if (typeof Platform.Version === 'number' && Platform.Version >= 33) {
        void PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS).catch(() => undefined);
      }
    }
  }, []);

  async function startFreshOrResumed(mode: 'auto' | 'resume' | 'new') {
    if (!plan || !keys || preparing) return;
    if (!hasDestination(plan)) {
      setWhereOpen(true);
      return;
    }
    const saved = getMatch(match.setup.id)?.liveSession;
    if (mode === 'auto' && saved && (saved.yt || saved.fb)) {
      setResumeAsk(true);
      return;
    }
    setPreparing(true);
    try {
      const p = mode === 'resume' && saved ? await resumePrepared(saved, plan, keys) : await prepareLive(plan, keys, title);
      if (p.problems.length) setMessage(p.problems.join('\n'));
      if (!p.urls[0] && !p.urls[1]) {
        if (!p.problems.length) {
          // No address and no error (e.g. a key route whose key is gone): say why instead of
          // silently reopening the sheet, which read as "the destination never saves".
          setMessage(planProblem(plan, keys) ?? 'The live could not be prepared. Check the connection and the destination, then try again.');
          setWhereOpen(true);
        } else if (mode === 'resume') setResumeAsk(true);
        return;
      }
      sessions.current = p.sessions;
      const ytSession = p.sessions.find((s) => s.platform === 'youtube' && s.id);
      setYtBroadcast(ytSession?.id ? { id: ytSession.id, liveChatId: ytSession.liveChatId } : null);
      const serialized = serializeSessions(p.sessions);
      if (serialized || mode === 'new') {
        await setLiveSession(match.setup.id, mode === 'resume' ? { ...saved, ...serialized } : serialized ?? null);
      }
      await saveWatch(match.setup.id, p.watch);
      setWatch(p.watch);
      setResumeBreak(mode === 'resume' || (mode !== 'new' && resumeBreak));
      connectedOnce.current = false;
      setLiveUrls(p.urls);
      updateDestinations(connectingDestinations(p.urls));
      setStreaming(true);
    } catch {
      setMessage('Could not prepare the live. Check the connection and try again.');
    } finally {
      setPreparing(false);
    }
  }

  async function goLive() {
    // Going live is Pro (a joined camera phone follows the owner's phone, which checks it).
    if (!remote && !pro.active) {
      router.push('/pro' as never);
      return;
    }
    if (preparing || finished) return;
    setMessage(null);
    if (remote?.feederOnly) {
      // Defence in depth (the feeder view has no Live button): this phone is
      // Camera 2 — the owner's phone streams, this one only sends its picture.
      setMessage('Ye phone Camera 2 hai (dusra angle) — live stream owner ke phone se hoga. Is phone se stream karne ke liye owner ko Second phone sheet mein "Score only" select karna hoga.');
      return;
    }
    if (remote) {
      // The owner's phone makes the live with its accounts and sends the address (locked).
      if (remote.cam?.live && (remote.cam.urls[0] || remote.cam.urls[1])) {
        setResumeBreak(true);
        setLiveUrls(remote.cam.urls);
        updateDestinations(connectingDestinations(remote.cam.urls));
        setStreaming(true);
        return;
      }
      setPreparing(true);
      const problem = await remote.askCam('request');
      if (problem) {
        setPreparing(false);
        setMessage(problem);
      }
      // Otherwise the order arrives (effect above) and starts the stream.
      return;
    }
    if (!plan || !keys) return;
    await startFreshOrResumed(sessions.current.length ? 'resume' : 'auto');
  }

  function toggleLiveBreak(paused: boolean) {
    setBreakSlate(paused);
    if (paused) setActiveBroadcastAd(null);
  }

  function finishLive() {
    setBreakSlate(false);
    setResumeBreak(false);
    connectedOnce.current = false;
    setStreaming(false);
    if (!remote) void saveWatch(match.setup.id, ['', '']);
    if (remote) {
      void remote.askCam('stop');
      return;
    }
    const ending = sessions.current;
    sessions.current = [];
    setYtBroadcast(null);
    for (const s of ending) void s.end();
    void setLiveSession(match.setup.id, null);
    setLiveUrls(['', '']);
  }

  function stop() {
    setStopAsk(true);
  }

  // When the live really started, for the clock on screen.
  const [liveSince, setLiveSince] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const isLive = streaming && (dest.youtube === 'live' || dest.facebook === 'live');
  // The live clock starts when the stream goes live and resets when it stops. The setState
  // calls run only on the isLive flip, not on every render — and the start time has to come
  // from Date.now() at that moment, so it cannot be adjusted while rendering instead.
  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    if (!isLive) {
      setLiveSince(null);
      return undefined;
    }
    setLiveSince((s) => s ?? Date.now());
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(tick);
  }, [isLive]);
  /* eslint-enable react-hooks/set-state-in-effect */

  // Leaving the camera: the whole match into the gallery, when that is switched on.
  const saveFullRef = useRef(false);
  useEffect(() => {
    saveFullRef.current = !!plan?.saveFull && !remote;
  }, [plan?.saveFull, remote]);
  useEffect(() => {
    const id = match.setup.id;
    return () => {
      // The recorder is stopping as the camera goes away: close any piece still open, so the
      // highlights cutter can use it even if the native 'stopped' event is lost while the view
      // is being destroyed (that event stamps the exact end over this if it does arrive).
      void closeOpenRecordings(id, Date.now()).catch(() => undefined);
      // A moment for the recorder to close its last piece first.
      if (saveFullRef.current) setTimeout(() => void saveFullVideo(id).catch(() => undefined), 2500);
    };
  }, [match.setup.id]);

  // The video frame on screen, from the window size (always landscape). The tap handler
  // reads it through videoRef; this has to live above the early return so the sync effect is
  // not called conditionally.
  const W = winW;
  const H = winH;
  const aspect = upright ? 9 / 16 : 16 / 9;
  const video = useMemo(() => (W / H > aspect ? { w: H * aspect, h: H, x: (W - H * aspect) / 2, y: 0 } : { w: W, h: W / aspect, x: 0, y: (H - W / aspect) / 2 }), [W, H, aspect]);
  // The tap handler reads the video frame through this ref; sync it after render.
  useEffect(() => {
    videoRef.current = video;
  }, [video]);

  // The end-of-over graphic shows ITSELF: when the count of completed overs in
  // the current innings steps up while the stream is on air, the graphic goes
  // up for a few seconds — unless the setting is off (then never), a chosen
  // graphic is already up (never stomp the scorer's pick), the innings just
  // closed (the break graphics own that moment) or the match is over. The
  // count only ever fires on an increase, so an undo cannot retrigger it.
  // (These hooks sit above the permission early-return below, as hooks must;
  // recordOnly is computed after that return, so the same expression is
  // evaluated here from plan/pro/state, which all exist by now.)
  const oversDone = Math.floor(state.current.legalBalls / state.setup.rules.ballsPerOver) + state.innings.length * 1000;
  const lastOversDone = useRef(oversDone);
  const overGraphicOn = adsState.endOfOverGraphic;
  const onAirNow = streaming || recording || (!remote && pro.active && !state.result && (plan?.record ?? true));
  useEffect(() => {
    const stepped = oversDone > lastOversDone.current;
    lastOversDone.current = oversDone;
    if (!stepped || !overGraphicOn || !onAirNow) return;
    if (graphic || state.result || state.current.closed) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- showing the graphic IS this effect's job: it reacts to the over count stepping up.
    showGraphic('over', 6);
    // showGraphic is re-created every render by design; the trigger is the over count.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [oversDone, overGraphicOn, onAirNow, graphic, state.result, state.current.closed]);

  // Break highlights (item 33): while the break slate is up at an innings
  // break and the setting is on, the slate cycles into a highlights reel of
  // the innings that just finished — cut with the same moments/cutter the
  // Highlights screen uses, played through the replay path's file mode. The
  // cycle is: slate for a few seconds → reel → slate → reel… When nothing is
  // cuttable yet (the recording piece holding the last overs is still open)
  // the slate simply stays; the next state change retries. Turning the slate
  // or the setting off, or the innings resuming, stops the cycle (and the
  // reel, if it is the thing playing).
  const breakHl = useRef<{ file: string | null; busy: boolean; playing: boolean; key: string; timer: ReturnType<typeof setTimeout> | null }>({ file: null, busy: false, playing: false, key: '', timer: null });
  const atBreak = !state.result && state.current.closed;
  const breakCycleOn = adsState.breakSlate && adsState.breakHighlights && atBreak && onAirNow;
  useEffect(() => {
    const cyc = breakHl.current;
    if (!breakCycleOn) {
      if (cyc.timer) clearTimeout(cyc.timer);
      cyc.timer = null;
      if (cyc.playing) {
        cyc.playing = false;
        stopReplay();
      }
      cyc.file = null;
      cyc.key = '';
      return;
    }
    const key = `${match.setup.id}:${String(state.innings.length)}`;
    if (cyc.key !== key) {
      cyc.key = key;
      cyc.file = null;
    }
    if (cyc.playing || replayState) return;
    if (!cyc.file && !cyc.busy) {
      cyc.busy = true;
      void (async () => {
        try {
          const m = getMatch(match.setup.id);
          if (!m) return;
          // The finished innings' moments: everything before the current
          // innings' openers event (or all of them, at the break itself).
          let cut = m.events.length;
          for (let i = m.events.length - 1; i >= 0; i--) {
            if (m.events[i]?.type === 'openers') { cut = i; break; }
          }
          const ms = moments(m.setup, m.events, m.times).filter((x) => x.index < cut);
          const plan = cutPlan(ms, m.recordings ?? []);
          if (!plan.length) return;
          const first = plan[0]?.path ?? '';
          const dir = first.slice(0, first.lastIndexOf('/'));
          cyc.file = await makeHighlightsMany(plan, `${dir}/break-highlights-${String(state.innings.length)}.mp4`);
        } catch {
          // No reel this time — the slate stays up, nothing breaks.
        } finally {
          cyc.busy = false;
        }
      })();
      return;
    }
    if (cyc.file && !cyc.timer) {
      const file = cyc.file;
      cyc.timer = setTimeout(() => {
        cyc.timer = null;
        cyc.playing = true;
        setReplayAsk(JSON.stringify({ id: Date.now(), file, label: 'HIGHLIGHTS', slow: false }));
      }, 7000);
    }
    // The helpers are re-created every render by design; the cycle state lives in the ref.
  }, [breakCycleOn, state.innings.length, replayState, match.setup.id]);

  if (!granted) {
    return (
      <Center>
        <Text style={{ color: '#FFF', fontSize: 18, fontWeight: '800', textAlign: 'center' }}>Camera and microphone access needed</Text>
        <Text style={{ color: '#AAA', textAlign: 'center', marginTop: 8 }}>Phone Settings → Apps → Cricket with Moosa → Permissions.</Text>
      </Center>
    );
  }

  const anyLive = dest.youtube === 'live' || dest.facebook === 'live';
  // Instant replay on: the camera records by itself while it is open. Once the match is over
  // the recording stops: the last piece closes, so highlights can be made from it straight away
  // instead of failing on a file the recorder is still writing.
  const recordOnly = !remote && pro.active && !finished && (plan?.record ?? true);
  const on = (d: Dest) => (remote ? !!(camOrder?.urls[d === 'youtube' ? 0 : 1]) : !!plan && plan[d] !== 'off');
  const panelSide = !upright;
  // The scoring split (FAISAL, 2026-12-07): in landscape the Score button opens a
  // full-screen split — the live picture on the left, a compact scorecard and the
  // scoring pad on the right. The native view below is only resized into the left
  // pane (same key, same props, never remounted), so the stream, the recording,
  // the replay and the second angle carry on untouched while it is open.
  const splitOpen = scoring && !upright && !adjustOpen;
  const videoStyle = splitOpen
    ? { position: 'absolute', top: 0, left: 0, bottom: 0, width: '54%' } as const
    : { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 } as const;

  // ---- status of each platform: one clear chip each, tap for the reason or to set it up ----
  type ChipState = { text: string; colour: string };
  const chipState = (d: Dest): ChipState => {
    const s = dest[d];
    if (s === 'live') return { text: 'LIVE', colour: '#2EE07A' };
    if (s === 'connecting' || s === 'retrying') return { text: s === 'retrying' ? 'Reconnecting' : 'Connecting', colour: '#FFC93C' };
    if (s === 'failed') return { text: 'Problem', colour: '#FF5A5A' };
    return { text: 'Ready', colour: 'rgba(255,255,255,0.85)' };
  };
  const platforms = (['youtube', 'facebook'] as const).filter((d) => on(d));
  const elapsed = liveSince ? Math.max(0, Math.floor((now - liveSince) / 1000)) : 0;
  const clock = `${String(Math.floor(elapsed / 60))}:${String(elapsed % 60).padStart(2, '0')}`;

  // The status row (FAISAL, 2026-12-07): the pills are NOT always on screen.
  // The first pill is a real button — the red LIVE pill while streaming, the
  // stream-state pill before that, the Camera 2 pill on the second phone —
  // and it carries a chevron at its RIGHT end so it is obvious there is more
  // inside: it points right (the row grows rightward from the pill) and flips
  // left when the row is open. Only the first pill shows by default; tapping
  // it opens the rest of the row (the platform indicators and the camera
  // pill), tapping again closes it. There is no REC pill any more, and a
  // platform that is live shows just its icon with a red dot — no "LIVE"
  // text next to it. The pills are only 30 tall, so every pressable in the
  // row carries a generous hitSlop — the row sits over a moving picture and
  // taps must land first time (FAISAL: they "worked but did not tap properly").
  const renderStatusBar = (align: 'center' | 'flex-start' = 'center') => {
    const chevron = <Ionicons name={statusOpen ? 'chevron-back' : 'chevron-forward'} size={13} color="#FFF" />;
    const toggleStyle = ({ pressed }: { pressed: boolean }) => ({ opacity: pressed ? 0.7 : 1 });
    const toggle = streaming && anyLive ? (
      <Pressable accessibilityRole="button" accessibilityLabel={statusOpen ? 'Hide stream status' : 'Show stream status'} onPress={() => setStatusOpen((v) => !v)} hitSlop={PILL_HITSLOP} style={toggleStyle}>
        <View style={[pill, { backgroundColor: RED }]}>
          <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: '#FFF' }} />
          <Text style={pillText}>LIVE {clock}</Text>
          {chevron}
        </View>
      </Pressable>
    ) : isSecondCamera ? (
      <Pressable accessibilityRole="button" accessibilityLabel={statusOpen ? 'Hide stream status' : 'Show stream status'} onPress={() => setStatusOpen((v) => !v)} hitSlop={PILL_HITSLOP} style={toggleStyle}>
        <View style={pill}>
          <Text style={pillText}>Camera 2{feedStatus === 'sending' ? ' · sending' : feedStatus === 'failed' ? ' · no link' : ''}</Text>
          {chevron}
        </View>
      </Pressable>
    ) : (
      <Pressable accessibilityRole="button" accessibilityLabel={statusOpen ? 'Hide stream status' : 'Show stream status'} onPress={() => setStatusOpen((v) => !v)} hitSlop={PILL_HITSLOP} style={toggleStyle}>
        <View style={pill}>
          <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: streaming ? '#FFC93C' : 'rgba(255,255,255,0.45)' }} />
          <Text style={pillText}>{streaming ? 'Connecting' : 'Not live'}</Text>
          {chevron}
        </View>
      </Pressable>
    );
    return (
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap', justifyContent: align }}>
        {toggle}
        {/* The viewer count stays visible next to LIVE without opening the
            status row (FAISAL, 2026-12-11: "pehle nazar aata tha ke kitne
            bande dekh rahe hain, ab nahi aata" — it was hidden behind the
            row's chevron). */}
        {streaming && viewers != null ? (
          <View style={pill}>
            <Ionicons name="eye" size={15} color="#FFF" />
            <Text style={pillText}>{viewers} watching</Text>
          </View>
        ) : null}
        {statusOpen ? (
          <>
            {platforms.map((d) => {
              const st = chipState(d);
              const isLive = dest[d] === 'live';
              return (
                <Pressable
                  key={d}
                  accessibilityLabel={`${d === 'youtube' ? 'YouTube' : 'Facebook'}: ${st.text}`}
                  hitSlop={PILL_HITSLOP}
                  onPress={() => {
                    if (dest[d] === 'failed') setMessage(`${d === 'youtube' ? 'YouTube' : 'Facebook'}: the live stopped or could not start. Check the internet, then tap LIVE again.`);
                    else if (!streaming && !remote) setWhereOpen(true);
                  }}
                  style={({ pressed }) => [pill, { opacity: pressed ? 0.7 : 1 }]}
                >
                  <View>
                    <Ionicons name={d === 'youtube' ? 'logo-youtube' : 'logo-facebook'} size={15} color="#FFF" />
                    {isLive ? <View style={{ position: 'absolute', top: -3, right: -4, width: 8, height: 8, borderRadius: 4, backgroundColor: '#FF3B30', borderWidth: 1.5, borderColor: 'rgba(11,18,38,0.9)' }} /> : null}
                  </View>
                  {isLive ? null : (
                    <>
                      <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: st.colour }} />
                      <Text style={pillText}>{st.text}</Text>
                    </>
                  )}
                </Pressable>
              );
            })}
            {!platforms.length && !remote ? (
              <Pressable onPress={() => setWhereOpen(true)} hitSlop={PILL_HITSLOP} style={({ pressed }) => [pill, { opacity: pressed ? 0.7 : 1 }]}>
                <Ionicons name="add-circle-outline" size={15} color="#FFF" />
                <Text style={pillText}>Choose YouTube / Facebook</Text>
              </Pressable>
            ) : null}
            {hasSecondCamera && !isSecondCamera ? (
              <Pressable
                accessibilityLabel={`Live angle: Camera ${angle}. Tap to switch.`}
                onPress={() => switchAngle(angle === 2 ? 1 : 2)}
                hitSlop={PILL_HITSLOP}
                style={({ pressed }) => [pill, { opacity: pressed ? 0.7 : 1 }]}
              >
                <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: feedState === 'connected' ? '#4CAF50' : feedState === 'lost' ? '#FF5A5A' : '#FFC93C' }} />
                <Text style={pillText}>
                  {angle === 2 ? 'Cam 2' : 'Cam 1'}
                  {feedState === 'connected' ? ` · ${feedQualityLabel[feedQualityState]}${feedFps ? ` · ${String(feedFps)} fps` : ''}` : feedState === 'lost' ? ' · link lost' : ''}
                </Text>
              </Pressable>
            ) : null}
          </>
        ) : null}
      </View>
    );
  };

  const renderLiveButton = () =>
    isSecondCamera ? (
      // Camera 2 never streams to YouTube/Facebook itself — it only sends its
      // picture to Camera 1, which puts it on the live. So no Go-live button here.
      <View style={{ alignItems: 'center', gap: 4 }}>
        <View style={{ width: 62, height: 62, borderRadius: 31, borderWidth: 4, borderColor: '#FFF', alignItems: 'center', justifyContent: 'center', backgroundColor: feedStatus === 'sending' ? '#2E7D32' : feedStatus === 'failed' ? RED : '#FFC93C' }}>
          <Text style={{ color: '#FFF', fontWeight: '900', fontSize: 11 }}>CAM 2</Text>
        </View>
        <Text style={label}>{feedStatus === 'sending' ? 'Sending to Cam 1' : feedStatus === 'failed' ? 'No link to Cam 1' : feedStatus === 'connecting' || feedStatus === 'reconnecting' ? 'Connecting…' : 'Camera 2'}</Text>
      </View>
    ) : finished ? (
      <View style={{ alignItems: 'center', gap: 4 }}>
        <View style={{ width: 66, height: 66, borderRadius: 33, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.12)' }}>
          <Ionicons name="flag" size={24} color="rgba(255,255,255,0.75)" />
        </View>
        <Text style={label}>Match over</Text>
      </View>
    ) : (
      <View style={{ alignItems: 'center', gap: 4 }}>
        <Pressable
          accessibilityLabel={streaming ? 'Stop live' : 'Go live'}
          onPress={() => (streaming ? stop() : void goLive())}
          style={({ pressed }) => ({ width: 62, height: 62, borderRadius: 31, borderWidth: 4, borderColor: '#FFF', alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.8 : 1 })}
        >
          <View style={{ width: streaming ? 24 : 48, height: streaming ? 24 : 48, borderRadius: streaming ? 6 : 24, backgroundColor: streaming ? RED : preparing ? '#FFC93C' : RED, alignItems: 'center', justifyContent: 'center' }}>
            {streaming ? null : <Text style={{ color: '#FFF', fontWeight: '900', fontSize: 12 }}>{preparing ? '…' : 'LIVE'}</Text>}
          </View>
        </Pressable>
        <Text style={label}>{streaming ? 'Stop' : preparing ? 'Starting' : 'Go live'}</Text>
      </View>
    );

  const renderReplayTool = () => (recording ? <Tool icon="play-back" label="Replay" active={!!replayState} onPress={askReplay} /> : null);
  // The one picture-look control now: the Adjust panel (exposure, brightness,
  // contrast, saturation, warmth). Zoom is pinch-only and exposure also slides
  // on the picture's right side, so neither has a button any more.
  const renderAdjustTool = () => (
    <Tool
      icon="options"
      label="Adjust"
      active={adjustOpen || !isNeutralGrade(grade)}
      onPress={() => setAdjustOpen(true)}
    />
  );
  const renderMicTool = () => <Tool icon={mic ? 'mic' : 'mic-off'} label={mic ? 'Mic on' : 'Mic off'} tone={mic ? undefined : RED} onPress={() => changePlan({ mic: !mic })} />;
  const renderFlipTool = () => <Tool icon="camera-reverse" label="Flip" onPress={() => setFacing((f) => (f === 'back' ? 'front' : 'back'))} />;
  // Two angles (main camera only): one tap switches the live picture between the
  // two phones. The stream never stops — only the feed filter flips.
  const renderAngleTool = () =>
    hasSecondCamera && !isSecondCamera ? (
      <Tool icon="videocam" label={angle === 2 ? 'Cam 2 live' : 'Cam 1 live'} active={angle === 2} onPress={() => switchAngle(angle === 2 ? 1 : 2)} />
    ) : null;
  const renderBackTool = () => <Tool icon="chevron-back" label="Back" onPress={() => router.back()} />;
  // Settings lives at the top now (FAISAL, 2026-12-07): a small gear button in
  // the top pills' style, on the right where there is free space — no longer a
  // tool in the right rail. It opens the same Live settings sheet as before.
  const renderSettingsButton = () => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Live settings"
      onPress={() => setSettings(true)}
      style={({ pressed }) => ({ width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(11,18,38,0.65)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.16)', opacity: pressed ? 0.7 : 1 })}
    >
      <Ionicons name="settings-sharp" size={18} color="#FFF" />
    </Pressable>
  );
  const renderGraphicsTool = () => <Tool icon="easel" label="Graphics" tone={graphic ? RED : undefined} onPress={() => setGraphicsOpen(true)} />;
  const renderScoreTool = () => <Tool icon="create" label="Score" onPress={() => setScoring(true)} />;
  /** YouTube chat: a plain on/off switch like the mic's — while it is on, the
   *  glass panel of YouTube comments sits over the picture; off, it is gone. */
  const renderYtChatTool = () => <Tool icon="logo-youtube" label="YT Chat" active={ytPrefs.on} onPress={() => applyYtPrefs({ ...ytPrefs, on: !ytPrefs.on })} />;
  const teamCode = match.team ? joinCode(match.liveCode, match.team.secret) : '';
  const activeAd = adsState.breakSlate ? null : adsState.ads.find((ad) => ad.id === adsState.activeAdId);
  // The striker's recent form for the 'form' stream graphic (item 28): his last
  // five innings for this team from the OTHER matches stored on this phone.
  // (allMatches itself is read with the hooks at the top of the component.)
  const batterForm = (() => {
    const inn = state.current;
    if (!inn.striker) return null;
    const sName = match.setup.teams.flatMap((t) => t.players).find((p) => p.id === inn.striker)?.name;
    if (!sName) return null;
    const others = allMatches.filter((m) => m.setup.id !== match.setup.id).sort((a, b) => a.createdAt - b.createdAt).map(stateOf);
    const f = batsmanForm(sName, match.setup.teams[inn.batting].name, others);
    return f.length ? { name: sName, innings: f } : null;
  })();
  // The pair's career lines for the BATSMAN PROFILE graphics (item 9):
  // 'profile' shows the striker, 'profileNS' the non-striker. Career means
  // every match on this phone (this one included), identity-merged across
  // recorded team moves — the rankings' own aggregation (engine/profile).
  const profiles = (() => {
    const inn = state.current;
    const batTeam = match.setup.teams[inn.batting].name;
    const states = allMatches.map(stateOf);
    const forId = (id: string | null) => {
      if (!id) return null;
      const pName = match.setup.teams.flatMap((t) => t.players).find((p) => p.id === id)?.name;
      return pName ? batsmanProfile(pName, batTeam, states, playerLinks) : null;
    };
    return { striker: forId(inn.striker), nonStriker: forId(inn.nonStriker) };
  })();
  // The tournament points table for the 'table' stream graphic (item 42): the
  // phase-1 table over this tournament's linked matches, from the states on
  // this phone. Only for a match that belongs to a tournament.
  const tableData = (() => {
    if (!tournament) return null;
    const byId = new Map(allMatches.map((m) => [m.setup.id, m]));
    const rows = pointsTable(tournament, (id) => {
      const m = byId.get(id);
      return m ? stateOf(m) : undefined;
    });
    return { name: tournament.name, rows: rows.map((r) => ({ name: r.team.name, played: r.played, won: r.won, lost: r.lost, points: r.points, nrr: r.nrr })) };
  })();
  // Tournament scores in the ticker (item 51): the other live matches of
  // this tournament (from the directory read at the top) join the ticker.
  const tickerText = (() => {
    const own = adsState.tickerText.trim();
    if (!adsState.tickerScores || !tournament) return own;
    return composeTicker(own, tournamentTickerScores(directory.cards, tournament, match.liveCode ?? ''));
  })();
  // The persistent corner sponsor logo: only an image ad can be a bug, and only while live output is running.
  const bugAd = adsState.ads.find((ad) => ad.id === adsState.sponsorBugAdId && ad.kind === 'image');
  const bugOnAir = !!bugAd && (streaming || recording || recordOnly);
  // Two angles: this phone's job in the pair. A remote camera whose order says
  // "second" only sends its picture to the main phone — it never streams to
  // YouTube/Facebook itself. Any other camera (local, or remote Camera 1) is the
  // main: it listens for the second feed and switches the picture on one tap.
  const feed = remote?.cam?.feed;
  // A feeder-only phone (owner films; this phone joined as the scorer) is the
  // second camera from the moment this screen opens — it must never sit on the
  // streaming view waiting for an order, one tap away from going live itself.
  const isSecondCamera = feed?.role === 'second' || !!remote?.feederOnly;
  const secondCamera = camState.cameras?.find((c) => c.role === 'second');
  const hasSecondCamera = !!secondCamera || feedState !== 'off';
  const feedListen = isSecondCamera ? '' : JSON.stringify({ port: FEED_PORT });
  // The main phone tells the owner (or, on the owner's own phone, the shared
  // store) which angle is live and how the second link is doing. Stats go at
  // most every 10 s; a lost feed is reported at once so the scorer sees it.
  // Plain functions, not useCallback: they sit after the permission early return
  // below, so a hook here would be conditional (see onAdImageError above).
  const reportAngleState = (
    next: CameraAngle, nextFeed: 'connected' | 'connecting' | 'lost' | 'off', fps?: number, kbps?: number, now = false,
  ) => {
    if (!now && Date.now() - lastAngleReport.current < 10_000) return;
    lastAngleReport.current = Date.now();
    if (remote?.reportAngle) void remote.reportAngle(next, nextFeed, fps, kbps).catch(() => undefined);
    else if (localCameraMatch) noteLocalAngle(localCameraMatch, next, nextFeed, fps, kbps);
  };
  const onFeed = (
    e: { nativeEvent: { state: 'connected' | 'stats' | 'angle' | 'lost' | 'failed'; angle?: number; fps?: number; kbps?: number; gapMs?: number; message?: string } },
  ) => {
    const s = e.nativeEvent;
    if (s.state === 'connected') {
      setFeedState('connected');
      setFeedQuality('good');
      reportAngleState(angle, 'connected', undefined, undefined, true);
    } else if (s.state === 'stats') {
      const fps = s.fps ?? 0;
      const q = feedQuality(fps, s.gapMs ?? 0);
      setFeedFps(fps);
      setFeedQuality(q);
      reportAngleState(angle, q === 'lost' ? 'lost' : 'connected', fps, s.kbps);
    } else if (s.state === 'angle') {
      const next = s.angle === 2 ? 2 : 1;
      setAngle(next as CameraAngle);
      reportAngleState(next as CameraAngle, feedState, undefined, undefined, true);
    } else if (s.state === 'lost') {
      // The stream already fell back to Camera 1 on its own — never a black
      // picture for the viewers. Tell the scorer it happened.
      setFeedState('lost');
      setFeedQuality('lost');
      setAngle(1);
      reportAngleState(1, 'lost', undefined, undefined, true);
      setMessage('Camera 2 link lost — back on Camera 1. Move Camera 2 closer, or keep it in sight of this phone.');
    } else if (s.state === 'failed' && s.message) {
      setMessage(s.message);
    }
  };

  return (
    <View style={{ flex: 1, backgroundColor: '#000' }}>
      {/* The camera screen is immersive (FAISAL, 2026-12-07): the phone's own
          status bar hides while the studio is open — the picture gets the
          whole screen — and comes back on its own when the studio closes. */}
      <StatusBar hidden />
      {settled ? (
        isSecondCamera ? (
          <CameraFeedView
            key={camKey}
            style={videoStyle}
            host={feed?.to?.host ?? ''}
            port={feed?.to?.port ?? FEED_PORT}
            sending={!!feed?.to}
            onFeedStatus={(e) => setFeedStatus(e.nativeEvent.state)}
          />
        ) : (
      <LiveStudioView
        key={camKey}
        style={videoStyle}
        urls={liveUrls}
        resumeBreak={resumeBreak}
        streaming={streaming}
        facing={facing}
        overlay={overlayImage || fallbackBar ? JSON.stringify(model) : ''}
        overlayImage={overlayImage ?? ''}
        // The graphic's show/hide whooshes: the native side watches this value for
        // changes (the same state every show/hide path funnels through) and plays
        // the bundled whoosh into the stream, unless the host turned them off.
        graphic={graphic ?? ''}
        graphicSounds={adsState.graphicSoundsOn}
        barScale={boardSize.factor}
        sponsorBug={bugOnAir && bugAd ? JSON.stringify({ uri: bugAd.uri, corner: adsState.sponsorBugCorner }) : ''}
        grade={gradeJson}
        onExposure={({ nativeEvent }) => onExposureEvent(nativeEvent)}
        onFocusTap={({ nativeEvent }) => showFocusRing(nativeEvent.x, nativeEvent.y)}
        adVideo={activeAd?.kind === 'video' ? JSON.stringify({ id: activeAd.id, uri: activeAd.uri }) : ''}
        onAdVideo={(e) => {
          const st = e.nativeEvent.state;
          if (st === 'ended' || st === 'failed') {
            setActiveBroadcastAd(null);
            if (st === 'failed' && e.nativeEvent.message) setMessage(e.nativeEvent.message);
          } else if (st === 'noaudio' && e.nativeEvent.message) {
            // The ad keeps playing; only its sound could not be read on this
            // phone, so the stream runs it silently — the scorer is told once
            // instead of viewers hearing nothing with no explanation.
            setMessage(e.nativeEvent.message);
          }
        }}
        // Two angles: listen for Camera 2's feed and switch on one tap.
        feedListen={feedListen}
        angle={angleAsk}
        onFeed={onFeed}
        quality={quality}
        fps={fps}
        orientation={upright ? 'portrait' : 'landscape'}
        mic={mic}
        // Always empty now: full-screen moments no longer fire live (see the moment
        // effect above); the prop stays because the native view requires it.
        celebration=""
        record={finished ? false : remote ? true : plan?.record ?? true}
        recordOnly={recordOnly}
        replayAsk={replayAsk}
        onReplay={(e) => {
          const r = e.nativeEvent;
          if (r.state === 'failed') {
            setReplayState(null);
            setMessage(`Replay did not play. ${r.message ?? ''}`.trim());
          } else setReplayState(r.state === 'ended' ? null : r.state);
          // The break-highlights cycle (item 33) tracks its own playback here.
          if (r.state === 'ended' || r.state === 'failed') breakHl.current.playing = false;
          if (r.state === 'playing' && r.path) void runAutoSpeed(r.path);
        }}
        onRecord={(e) => {
          const r = e.nativeEvent;
          setRecording(r.state === 'started');
          if (r.state === 'started') recordingNoteShown.current = false;
          if (r.state === 'failed') {
            noteProblem(`recording: ${r.message ?? ''}`);
            if (!recordingNoteShown.current) {
              recordingNoteShown.current = true;
              // This is the ONLY local recording now: say plainly that the
              // span is missing, with the native reason. The live stream
              // itself is a separate path and keeps running.
              const reason = r.message?.trim();
              setMessage(
                `Recording failed${reason ? ` (${reason})` : ''} — this part will not be available for replay or highlights. The live stream is unaffected.`,
              );
            }
          } else void noteRecording(match.setup.id, r.path, r.at, r.state);
        }}
        onStatus={(e) => {
          const s = e.nativeEvent;
          if (s.state === 'preview') {
            setPreviewOk(true);
            tries.current = 0;
          } else {
            if (streaming && s.state === 'live') connectedOnce.current = true;
            const next = { ...streamStates.current, [s.destination]: s.state };
            updateDestinations(next);
            const active = (['youtube', 'facebook'] as const).filter((_, i) => liveUrls[i]);
            if (streaming && active.length && active.every((platform) => next[platform] === 'failed' || next[platform] === 'stopped')) {
              if (connectedOnce.current) setResumeBreak(true);
              setStreaming(false);
            }
          }
          if (s.state === 'failed' && s.message) {
            noteProblem(`${s.destination} stream: ${s.message}`);
            setMessage(`${s.destination === 'youtube' ? 'YouTube' : 'Facebook'}: ${failureText(s.message)}`);
          }
          if (s.state === 'live') setMessage(null);
        }}
      />
        )
      ) : null}

      <OverlayCapture
        state={state}
        designId={match.designId}
        teamColours={match.teamColours}
        upright={upright}
        onImage={onImage}
        quality={quality}
        size={plan?.barSize ?? 'small'}
        barScale={boardSize.factor}
        graphic={adsState.breakSlate || activeAd ? null : graphic}
        hideBar={hideBar || replayState === 'playing' || activeAd?.kind === 'video'}
        ticker={adsState.tickerOn && tickerText ? { text: tickerText, pos: adsState.tickerPos, spot: adsState.tickerSpot } : null}
        adImageUri={activeAd?.kind === 'image' ? activeAd.uri : null}
        onAdImageError={onAdImageError}
        breakSlate={
          adsState.breakSlate
            ? {
                title: match.setup.title,
                score: `${state.setup.teams[state.current.batting].short} ${state.current.runs}/${state.current.wickets}`,
              }
            : null
        }
        {...(replayState === 'playing' ? { badge: 'REPLAY' } : {})}
        replayPlaying={replayState === 'playing'}
        poll={pollHidden ? null : poll}
        sponsorBug={bugOnAir && bugAd ? { uri: bugAd.uri, corner: adsState.sponsorBugCorner } : null}
        tournamentLogo={tournament?.logoUrl ?? null}
        batterForm={batterForm}
        pointsTable={tableData}
        profiles={profiles}
      />

      {/* No gesture overlay any more: pinch zoom, the exposure slide and tap-to-focus
          are all handled by the native view itself, so nothing sits between the
          operator's fingers and the camera. */}

      {!adjustOpen && !splitOpen && focusRing ? (
        <View
          pointerEvents="none"
          style={{
            position: 'absolute',
            left: focusRing.x - 26,
            top: focusRing.y - 26,
            width: 52,
            height: 52,
            borderRadius: 26,
            borderWidth: 2,
            borderColor: '#FFC93C',
          }}
        />
      ) : null}

      {/* The exposure slide's indicator (MX Player style): while the operator
          drags on the picture's right side, a sun and a level bar on the right of
          the picture; it fades shortly after the drag ends. */}
      {!adjustOpen && !splitOpen && slideHud ? (
        <View
          pointerEvents="none"
          style={{
            position: 'absolute',
            top: video.y + video.h / 2 - 90,
            left: video.x + video.w - 58,
            width: 44,
            alignItems: 'center',
            gap: 8,
            backgroundColor: 'rgba(11,18,38,0.82)',
            borderWidth: 1,
            borderColor: 'rgba(255,255,255,0.2)',
            borderRadius: 999,
            paddingVertical: 12,
          }}
        >
          <Ionicons name="sunny" size={19} color="#FFC93C" />
          <View style={{ width: 6, height: 110, borderRadius: 3, backgroundColor: 'rgba(255,255,255,0.25)', justifyContent: 'flex-end', overflow: 'hidden' }}>
            <View
              style={{
                width: '100%',
                height: `${String(slideHud.max > slideHud.min ? Math.min(100, Math.max(0, ((slideHud.value - slideHud.min) / (slideHud.max - slideHud.min)) * 100)) : 50)}%`,
                backgroundColor: '#FFC93C',
                borderRadius: 3,
              }}
            />
          </View>
          <Text style={{ color: '#FFF', fontWeight: '800', fontSize: 11 }}>
            {slideHud.value > 0 ? `+${String(slideHud.value)}` : String(slideHud.value)}
          </Text>
        </View>
      ) : null}

      {!adjustOpen && !splitOpen ? (upright ? (
        <>
          {/* Top: one navy bar — back, what is live or ready, settings. */}
          <View style={{ position: 'absolute', top: insets.top + 6, left: insets.left + 10, right: insets.right + 10, flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: NAVY_GLASS, borderWidth: 1, borderColor: NAVY_GLASS_BORDER, borderRadius: 16, paddingHorizontal: 8, paddingVertical: 6 }}>
            {renderBackTool()}
            <View pointerEvents="box-none" style={{ flex: 1, alignItems: 'center' }}>
              {renderStatusBar()}
            </View>
            {renderSettingsButton()}
          </View>
          {/* Right edge: the camera itself, one grouped panel. */}
          <View style={{ position: 'absolute', right: insets.right + 10, top: insets.top + 110, gap: 10, alignItems: 'center', backgroundColor: NAVY_GLASS, borderWidth: 1, borderColor: NAVY_GLASS_BORDER, borderRadius: 20, paddingVertical: 10, paddingHorizontal: 6 }}>
            {renderFlipTool()}
            {renderMicTool()}
            {renderAdjustTool()}
          </View>
          {!scoring ? (
            <View style={{ position: 'absolute', bottom: insets.bottom + 12, left: insets.left + 12, right: insets.right + 12, flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', backgroundColor: NAVY_GLASS, borderWidth: 1, borderColor: NAVY_GLASS_BORDER, borderRadius: 24, paddingHorizontal: 14, paddingVertical: 10 }}>
              {/* Broadcast: what goes on the live. */}
              <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 16 }}>
                {renderGraphicsTool()}
                {renderReplayTool()}
                {renderAngleTool()}
              </View>
              {renderLiveButton()}
              {/* Match: scoring and the YouTube chat. */}
              <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 16 }}>
                {renderScoreTool()}
                {renderYtChatTool()}
              </View>
            </View>
          ) : null}
        </>
      ) : (
        <>
          {/* One line across the top of the picture (FAISAL, 2026-12-07): the
              status toggle in the picture's left corner, the settings gear in
              its right corner, each a small gap from the picture's top and side
              edges. Tapping the toggle opens the rest of the status row, which
              grows rightward from it inside its own flex space and wraps before
              it can reach the gear. (The 2px top margin centres the 30px pills
              on the 34px gear, so the two read as one line.) */}
          <View pointerEvents="box-none" style={{ position: 'absolute', top: video.y + 10, left: video.x + 10, width: video.w - 20, flexDirection: 'row', alignItems: 'flex-start', gap: 8 }}>
            <View pointerEvents="box-none" style={{ flex: 1, marginTop: 2 }}>
              {renderStatusBar('flex-start')}
            </View>
            {renderSettingsButton()}
          </View>
          {/* Left rail: leaving, then the camera. Graphics moved to the right
              rail (FAISAL, 2026-12-07) so this rail holds only Back + the three
              camera tools and never needs to scroll. The rail is anchored to
              the SCREEN's edges (a fixed 6 from the left/top/bottom, filling
              the black pillarbox up to the picture) — not to the safe-area
              insets, whose values on a landscape-locked screen left the icons
              riding half off the top of the screen on some phones. */}
          <ScrollView style={{ position: 'absolute', left: 6, top: 6, bottom: 6, width: Math.max(64, video.x - 12), backgroundColor: NAVY_GLASS, borderWidth: 1, borderColor: NAVY_GLASS_BORDER, borderRadius: 18, overflow: 'hidden' }} contentContainerStyle={{ flexGrow: 1, gap: 8, alignItems: 'center', justifyContent: 'space-between', paddingVertical: 10 }} showsVerticalScrollIndicator={false}>
            {renderBackTool()}
            <RailDivider />
            {/* Camera tools. */}
            <View style={{ alignItems: 'center', gap: 8 }}>
              {renderFlipTool()}
              {renderMicTool()}
              {renderAdjustTool()}
            </View>
          </ScrollView>
          {/* Right rail: the live (with Graphics now — it is a broadcast
              control), then scoring and the YouTube chat. (Settings moved to the
              top of the screen — see renderSettingsButton.) Anchored to the
              screen's edges like the left rail. */}
          {!scoring ? (
            <ScrollView style={{ position: 'absolute', right: 6, top: 6, bottom: 6, width: Math.max(72, W - video.x - video.w - 12), backgroundColor: NAVY_GLASS, borderWidth: 1, borderColor: NAVY_GLASS_BORDER, borderRadius: 18, overflow: 'hidden' }} contentContainerStyle={{ flexGrow: 1, gap: 8, alignItems: 'center', justifyContent: 'space-between', paddingVertical: 10 }} showsVerticalScrollIndicator={false}>
              {/* Live controls. */}
              <View style={{ alignItems: 'center', gap: 8 }}>
                {renderLiveButton()}
                {renderReplayTool()}
                {renderAngleTool()}
                {renderGraphicsTool()}
              </View>
              <RailDivider />
              {/* Match controls. */}
              <View style={{ alignItems: 'center', gap: 8 }}>
                {renderScoreTool()}
                {renderYtChatTool()}
              </View>
            </ScrollView>
          ) : null}
        </>
      )) : null}

      {/* YouTube live chat over the picture: app UI only — it is not inside the
          overlay capture, so it never reaches the stream. It hides with the
          other controls while scoring or adjusting, so it never fights the pad. */}
      {ytPrefs.on && !scoring && !adjustOpen && !splitOpen ? (
        <View
          style={
            upright
              ? { position: 'absolute', left: video.x + 8, top: video.y + 6, width: Math.min(320, video.w - 100), height: Math.max(150, video.h - 12) }
              : { position: 'absolute', left: video.x + 10, top: video.y + 54, width: 330, height: Math.max(170, video.h - 118) }
          }
        >
          <YouTubeChatPanel chat={ytChat} opacity={ytPrefs.opacity} onOpacityChange={(opacity) => applyYtPrefs({ ...ytPrefs, opacity })} blockedText={ytChatBlocked} />
        </View>
      ) : null}

      {/* The split's right pane: compact scorecard on top, the scoring pad below.
          The native view has already been resized into the left pane above; closing
          this restores it to full screen the same way. */}
      {splitOpen ? (
        <View style={{ position: 'absolute', top: 0, bottom: 0, right: 0, width: '46%' }}>
          <ScoringSplit match={match} state={state} streaming={streaming} onClose={() => setScoring(false)} {...(remote ? { actions: remote.actions } : {})} />
        </View>
      ) : null}

      {scoring && !adjustOpen && !splitOpen ? (
        <View
          style={[
            { position: 'absolute', backgroundColor: 'rgba(14,16,20,0.97)' },
            panelSide
              ? { top: 0, bottom: 0, right: 0, width: '46%', borderTopLeftRadius: 20, borderBottomLeftRadius: 20, paddingTop: insets.top, paddingRight: insets.right }
              : { left: 0, right: 0, bottom: 0, height: '60%', borderTopLeftRadius: 22, borderTopRightRadius: 22, paddingBottom: insets.bottom },
          ]}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, paddingTop: 10 }}>
            <Text style={{ color: '#FFF', fontWeight: '800', fontSize: 17, flex: 1 }}>Scoring</Text>
            {streaming ? <Text style={{ color: '#2EE07A', fontWeight: '800', marginRight: 10 }}>● LIVE</Text> : null}
            <Round icon={panelSide ? 'chevron-forward' : 'chevron-down'} label="Hide scoring" onPress={() => setScoring(false)} />
          </View>
          <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 12, gap: 10 }}>
            <ScoringPanel match={match} state={state} compact cameraOpen {...(remote ? { actions: remote.actions } : {})} />
          </ScrollView>
        </View>
      ) : null}

      {/* One announcement stack under the top bar: live notices pile up here in
          order instead of floating on magic-number positions that could overlap.
          Hidden while the Adjust panel or the scoring split is open, like every
          other control. */}
      {!adjustOpen && !splitOpen ? (
      <View pointerEvents="box-none" style={{ position: 'absolute', top: upright ? insets.top + 66 : video.y + 48, left: upright ? insets.left + 10 : video.x + 10, right: upright ? insets.right + 10 : W - video.x - video.w + 10, alignItems: 'center', gap: 8 }}>
        {replayState === 'playing' ? (
          <Pressable onPress={stopReplay} style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: 'rgba(11,18,38,0.85)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.25)', paddingHorizontal: 16, paddingVertical: 9, borderRadius: 999, opacity: pressed ? 0.8 : 1 })}>
            <Ionicons name="play-skip-forward" size={16} color="#FFF" />
            <Text style={{ color: '#FFF', fontWeight: '800' }}>Skip replay</Text>
          </Pressable>
        ) : null}
        {/* The graphic / slate dismiss buttons used to sit in this centred stack,
            big, over the middle of the picture (FAISAL, 2026-12-07: the scorer
            could not see his own screen). They now live small in the corner —
            see the corner stack below the announcement stack. */}
        {/* The replay carries its own scoreboard and the REPLAY tag (on the video); here only while it is being made. */}
        {replayState === 'preparing' ? (
          <View style={{ width: 180, alignItems: 'center', backgroundColor: RED, paddingVertical: 8, borderRadius: 999 }}>
            <Text style={{ color: '#FFF', fontWeight: '900', letterSpacing: 2 }}>Preparing replay…</Text>
          </View>
        ) : suggest && recording && pro.active ? (
          <Pressable onPress={askReplay} style={({ pressed }) => ({ width: 220, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, backgroundColor: 'rgba(0,0,0,0.75)', borderWidth: 1.5, borderColor: '#FFC93C', paddingVertical: 10, borderRadius: 999, opacity: pressed ? 0.8 : 1 })}>
            <Ionicons name="play-circle" size={20} color="#FFC93C" />
            <Text style={{ color: '#FFF', fontWeight: '800' }}>Show replay?</Text>
            <Pressable hitSlop={10} onPress={() => setSuggest(false)}>
              <Ionicons name="close" size={18} color="rgba(255,255,255,0.7)" />
            </Pressable>
          </Pressable>
        ) : null}
        {message ? (
          <Pressable onPress={() => setMessage(null)} style={{ width: '100%', maxWidth: 460, flexDirection: 'row', gap: 10, alignItems: 'flex-start', backgroundColor: '#FFF', padding: 14, borderRadius: 16, shadowColor: '#000', shadowOpacity: 0.3, shadowRadius: 12, elevation: 8 }}>
            <Ionicons name="alert-circle" size={22} color={RED} />
            <View style={{ flex: 1 }}>
              <Text style={{ color: '#1B1B1F', fontWeight: '700' }}>{message}</Text>
              <Text style={{ color: '#6B6B73', fontSize: 12, marginTop: 4 }}>Tap to close</Text>
            </View>
          </Pressable>
        ) : null}
        {guardLevel === 'low' || guardLevel === 'critical' ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Storage low — open Videos to free space"
            onPress={() => router.push('/videos' as never)}
            style={{ width: '100%', maxWidth: 460, flexDirection: 'row', gap: 10, alignItems: 'center', backgroundColor: guardLevel === 'critical' ? '#B00020' : '#8A6400', padding: 12, borderRadius: 16, shadowColor: '#000', shadowOpacity: 0.3, shadowRadius: 12, elevation: 8 }}
          >
            <Ionicons name="warning" size={22} color="#FFF" />
            <View style={{ flex: 1 }}>
              <Text style={{ color: '#FFF', fontWeight: '800' }}>
                {guardLevel === 'critical' ? 'Storage almost full' : 'Storage running low'} — {recordingTimeText(guardMinutes)} of recording left
              </Text>
              <Text style={{ color: 'rgba(255,255,255,0.85)', fontSize: 12, marginTop: 2 }}>
                {freeBytes != null ? `${formatBytes(freeBytes)} free. ` : ''}Tap to open Videos and free space — nothing is deleted for you.
              </Text>
            </View>
          </Pressable>
        ) : null}
      </View>
      ) : null}

      {/* Dismiss chips for whatever is on the live — small, parked in the top-right
          corner of the picture, so they never cover the action (FAISAL, 2026-12-07).
          One chip per thing on air: the graphic, the break slate / sponsor ad. */}
      {!adjustOpen && !splitOpen && (graphic || adsState.breakSlate || adsState.activeAdId || pollOnAir) ? (
        <View
          pointerEvents="box-none"
          style={{ position: 'absolute', top: upright ? insets.top + 66 : video.y + 48, right: upright ? insets.right + 10 : W - video.x - video.w + 10, alignItems: 'flex-end', gap: 6 }}
        >
          {graphic ? (
            <Pressable
              onPress={() => showGraphic(null)}
              accessibilityLabel="Hide graphic"
              style={{ flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: 'rgba(11,18,38,0.85)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.35)', paddingHorizontal: 9, paddingVertical: 5, borderRadius: 999 }}
            >
              <Ionicons name="easel" size={13} color="#FFF" />
              <Ionicons name="close" size={13} color="#FFF" />
            </Pressable>
          ) : null}
          {pollOnAir && poll ? (
            <Pressable
              onPress={() => setPollHiddenFor(pollHidden ? null : poll.id)}
              accessibilityLabel={pollHidden ? 'Show poll graphic' : 'Hide poll graphic'}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: 'rgba(11,18,38,0.85)', borderWidth: 1, borderColor: pollHidden ? '#FFC93C' : 'rgba(255,255,255,0.35)', paddingHorizontal: 9, paddingVertical: 5, borderRadius: 999 }}
            >
              <Ionicons name="stats-chart" size={13} color="#FFC93C" />
              <Text style={{ color: '#FFF', fontWeight: '800', fontSize: 11 }}>{pollHidden ? 'Poll dikhao' : 'Poll hatao'}</Text>
              <Ionicons name={pollHidden ? 'eye' : 'close'} size={13} color="#FFF" />
            </Pressable>
          ) : null}
          {adsState.breakSlate || adsState.activeAdId ? (
            <Pressable
              onPress={() => {
                toggleLiveBreak(false);
                setActiveBroadcastAd(null);
              }}
              accessibilityLabel="Return from break slate or ad"
              style={{ flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: 'rgba(11,18,38,0.85)', borderWidth: 1, borderColor: '#FFC93C', paddingHorizontal: 9, paddingVertical: 5, borderRadius: 999 }}
            >
              <Ionicons name={adsState.breakSlate ? 'pause-circle' : 'megaphone'} size={13} color="#FFC93C" />
              <Ionicons name="close" size={13} color="#FFF" />
            </Pressable>
          ) : null}
        </View>
      ) : null}

      {/* The ticker, grabbable on the picture itself: drag it anywhere and the
          stream's patti follows (the stored spot). Shown only while the ticker is
          on; the stream strip itself is drawn by the overlay capture. */}
      {!adjustOpen && !splitOpen && adsState.tickerOn && adsState.tickerText.trim() ? (
        <View
          {...tickerPan.panHandlers}
          style={{
            position: 'absolute',
            left: tickerDrag ? tickerDrag.x : video.x + tickerAnchor.x * video.w,
            top: tickerDrag ? tickerDrag.y : video.y + tickerAnchor.y * video.h,
            maxWidth: Math.max(120, video.w * 0.8),
            flexDirection: 'row',
            alignItems: 'center',
            backgroundColor: 'rgba(16, 27, 58, 0.94)',
            borderRadius: 10,
            borderLeftWidth: 5,
            borderLeftColor: '#FFC93C',
            paddingHorizontal: 12,
            paddingVertical: 6,
            gap: 8,
            opacity: tickerDrag ? 0.85 : 1,
          }}
        >
          <View style={{ backgroundColor: '#D10F25', paddingHorizontal: 7, paddingVertical: 2, borderRadius: 5 }}>
            <Text style={{ color: '#FFFFFF', fontWeight: '900', fontSize: 11, letterSpacing: 1 }}>LIVE</Text>
          </View>
          <Text style={{ color: '#FFFFFF', fontWeight: '800', fontSize: 14 }} numberOfLines={1}>
            {adsState.tickerText.trim()}
          </Text>
          <Ionicons name="move" size={14} color="#9FB0C9" />
        </View>
      ) : null}

      {/* The Adjust panel: while it is open, every other control above is hidden —
          the clean picture and this panel are all that is on screen. */}
      {adjustOpen ? <AdjustPanel grade={grade} onChange={changeGrade} onClose={() => setAdjustOpen(false)} /> : null}

      <Sheet visible={graphicsOpen} title="Graphics, Ads & Ticker" onClose={() => setGraphicsOpen(false)}>
        <Group title="Show on the live" footer="Takes the place of the score bar on the video.">
          {[...graphicsFor(state), ...(tableData ? [{ id: 'table' as const, label: 'Points table', icon: 'podium' as const }] : [])].map((g, i) => (
            <Row
              key={g.id}
              first={i === 0}
              icon={g.icon}
              colour={graphic === g.id ? RED : '#6C4BD8'}
              title={g.label}
              {...(graphic === g.id ? { sub: 'On the live now' } : {})}
              right={
                <View style={{ flexDirection: 'row', gap: 6 }}>
                  <RowButton tone="plain" label="10 s" onPress={() => { showGraphic(g.id, 10); setGraphicsOpen(false); }} />
                  <RowButton label="Show" onPress={() => { showGraphic(g.id); setGraphicsOpen(false); }} />
                </View>
              }
            />
          ))}
          {graphic ? <Row icon="close-circle" colour="#8A8A93" title="Hide graphic" onPress={() => { showGraphic(null); setGraphicsOpen(false); }} /> : null}
        </Group>
        <Group title="Score bar">
          <Row first icon="eye-outline" colour="#2F6FE4" title="Show score bar" right={<Toggle value={!hideBar} onChange={(v) => setHideBar(!v)} />} />
          <Row icon="albums-outline" colour="#E08A1E" title="Size" right={<Choices value={plan?.barSize ?? 'small'} options={[['small', 'Small'], ['medium', 'Medium']]} onChange={(v) => changePlan({ barSize: v })} />} />
          <Row icon="pause-circle-outline" colour="#101B3A" title="Match will be continued slate" sub="Show break screen on stream" right={<Toggle value={adsState.breakSlate} onChange={(v) => setBreakSlate(v)} />} />
          <Row icon="film-outline" colour="#101B3A" title="Break highlights" sub="During the break, the slate cycles into the finished innings' highlights" right={<Toggle value={adsState.breakHighlights} onChange={(v) => setBreakHighlights(v)} />} />
          <Row icon="newspaper-outline" colour="#101B3A" title="Tournament scores in ticker" sub="Other live matches of this tournament join the ticker's loop" right={<Toggle value={adsState.tickerScores} onChange={(v) => setTickerScores(v)} />} />
          {model.clashAdjusted ? (
            <Text style={{ color: '#8A6D1F', fontSize: 12, fontWeight: '600', paddingHorizontal: 4 }}>
              Kit clash: dono teams ke rang bohat qareeb hain — graphics par away colour adjust kar diya hai taake scoreboard saaf parha jaye. Teams ke apne rang nahi badle.
            </Text>
          ) : null}
          <Row icon="flag-outline" colour="#101B3A" title="End-of-over graphic" sub="Shows itself for a few seconds after every over" right={<Toggle value={adsState.endOfOverGraphic} onChange={(v) => setEndOfOverGraphic(v)} />} />
        </Group>

        {!remote ? (
          <Group title="Viewer poll" footer="Viewers vote on the live page. Results show on the stream and the live page.">
            {pollOnAir && poll ? (
              <Row
                first
                icon="stats-chart"
                colour="#C99612"
                title="Poll graphic on stream"
                sub={pollHidden ? 'Hidden — poll still running for viewers' : 'Showing above the score bar'}
                right={<Toggle value={!pollHidden} onChange={(v) => setPollHiddenFor(v ? null : poll.id)} />}
              />
            ) : null}
            <View style={{ padding: 14 }}>
              <PollHostControls
                poll={poll}
                teams={[match.setup.teams[0].name, match.setup.teams[1].name]}
                onStart={(question, options) => startPoll(match.setup.id, question, options)}
                onEnd={() => endPoll(match.setup.id)}
              />
            </View>
          </Group>
        ) : null}

        <Group title="Ticker patti (Contact / Promo)" footer="Shows at top or bottom of the live stream.">
          <Row first icon="newspaper-outline" colour="#D10F25" title="Show ticker patti" right={<Toggle value={adsState.tickerOn} onChange={(v) => setTicker({ tickerOn: v })} />} />
          <Row icon="swap-vertical-outline" colour="#2F6FE4" title="Position" right={<Choices value={adsState.tickerPos} options={[['bottom', 'Bottom'], ['top', 'Top']]} onChange={(v) => setTicker({ tickerPos: v })} />} />
          <Row
            icon="create-outline"
            colour="#1E7A4C"
            title="Ticker text"
            below={
              <TextInput
                value={adsState.tickerText}
                onChangeText={(t) => setTicker({ tickerText: t })}
                placeholder="Live cricket match"
                placeholderTextColor="#8A8A93"
                style={{ borderWidth: 1, borderColor: '#D6D4CC', borderRadius: 10, padding: 10, fontSize: 13, color: '#111', backgroundColor: '#FAF9F5' }}
              />
            }
          />
        </Group>

        <Group title="Sponsor Ads (Image / Video)" footer="Pick an image or video ad from your phone and tap Show anytime during the match.">
          <Row
            first
            icon="add-circle-outline"
            colour="#6C4BD8"
            title="Add Image or Video Ad"
            onPress={() => {
              void DocumentPicker.getDocumentAsync({ type: ['image/*', 'video/*'], copyToCacheDirectory: true }).then((res) => {
                if (res.canceled || !res.assets?.[0]) return;
                const asset = res.assets[0];
                const isVideo = (asset.mimeType ?? '').startsWith('video/') || /\.(mp4|mov|mkv|webm)$/i.test(asset.name ?? asset.uri);
                return addBroadcastAd({
                  name: asset.name || (isVideo ? 'Video Ad' : 'Image Ad'),
                  kind: isVideo ? 'video' : 'image',
                  uri: asset.uri,
                });
              }).catch(() => setMessage('Could not save this sponsor ad. Check the available storage.'));
            }}
          />
          {adsState.ads.map((ad) => {
            const active = adsState.activeAdId === ad.id;
            return (
              <Row
                key={ad.id}
                icon={ad.kind === 'video' ? 'videocam' : 'image'}
                colour={active ? RED : '#E08A1E'}
                title={ad.name}
                sub={ad.kind === 'video' ? 'Video ad' : 'Image ad'}
                right={
                  <View style={{ flexDirection: 'row', gap: 6, alignItems: 'center' }}>
                    <RowButton
                      tone={active ? 'plain' : 'primary'}
                      label={active ? 'Hide' : 'Show'}
                      onPress={() => {
                        setActiveBroadcastAd(active ? null : ad.id);
                        if (!active) setGraphicsOpen(false);
                      }}
                    />
                    <Pressable hitSlop={8} onPress={() => removeBroadcastAd(ad.id)} style={{ padding: 6 }}>
                      <Ionicons name="trash-outline" size={18} color="#8A8A93" />
                    </Pressable>
                  </View>
                }
              />
            );
          })}
        </Group>

        <Group title="Sponsor logo (corner)" footer="One image stays in a corner of the live picture the whole match, like a TV channel logo.">
          <Row first icon="locate-outline" colour="#2F6FE4" title="Corner" right={<Choices value={adsState.sponsorBugCorner} options={[['tl', 'Top left'], ['tr', 'Top right']]} onChange={(v) => setSponsorBug({ corner: v })} />} />
          {adsState.ads.filter((ad) => ad.kind === 'image').map((ad) => {
            const isBug = adsState.sponsorBugAdId === ad.id;
            return (
              <Row
                key={ad.id}
                icon="image"
                colour={isBug ? RED : '#E08A1E'}
                title={ad.name}
                {...(isBug ? { sub: 'On the live picture' } : {})}
                right={<RowButton tone={isBug ? 'plain' : 'primary'} label={isBug ? 'Hide' : 'Show'} onPress={() => setSponsorBug({ adId: isBug ? null : ad.id })} />}
              />
            );
          })}
          {adsState.ads.every((ad) => ad.kind !== 'image') ? (
            <Row icon="image-outline" colour="#8A8A93" title="No image ads yet" sub="Add an image above, then pick it as the corner logo" />
          ) : null}
        </Group>
      </Sheet>

      <Sheet visible={settings} title="Live settings" onClose={() => setSettings(false)}>
        {remote ? (
          <Group title="Live" footer="The owner's account. They can change it on their phone.">
            <Row first icon="radio-outline" colour={RED} title="Going live to" value="Owner's account" />
          </Group>
        ) : (
          <Group title="Live" footer={streaming ? 'Some choices cannot change while live.' : undefined}>
            <Row first icon="options-outline" colour="#6C4BD8" title="Go live to" sub={plan ? `YouTube: ${routeText(plan.youtube)} · Facebook: ${routeText(plan.facebook)}` : undefined} {...(streaming ? {} : { onPress: () => setWhereOpen(true) })} />
            {plan?.facebook === 'account' ? <Row icon="logo-facebook" colour="#1877F2" title="Facebook audience" below={<Choices<FbPrivacy> fill value={plan.fbPrivacy ?? 'EVERYONE'} disabled={streaming} options={[['EVERYONE', 'Public'], ['ALL_FRIENDS', 'Friends'], ['SELF', 'Only me']]} onChange={(v) => changePlan({ fbPrivacy: v })} />} /> : null}
            <Row icon="phone-landscape-outline" colour="#2F6FE4" title="Orientation" value="Landscape" />
            <Row icon="sparkles-outline" colour="#6C4BD8" title="Quality" right={<Choices value={String(quality)} disabled={streaming} options={[['1080', '1080p'], ['720', '720p']]} onChange={(v) => changePlan({ quality: v === '720' ? 720 : 1080 })} />} />
          </Group>
        )}

        <Group title="Two cameras" footer={TWO_CAMERAS_SHORT}>
          <Row
            first
            icon="videocam-outline"
            colour="#2F6FE4"
            title={isSecondCamera ? 'This phone is Camera 2' : 'This phone is Camera 1'}
            sub={
              isSecondCamera
                ? feedStatus === 'sending'
                  ? 'Sending its picture to Camera 1'
                  : feedStatus === 'failed'
                    ? 'No link to Camera 1 — check both phones are on the same WiFi or hotspot'
                    : 'Connecting to Camera 1…'
                : secondCamera
                  ? `Camera 2 is connected · ${feedQualityLabel[feedQualityState]}`
                  : 'No second camera yet — open the camera on a second phone with the same team code'
            }
          />
          {hasSecondCamera && !isSecondCamera ? (
            <Row icon="swap-horizontal-outline" colour="#2F6FE4" title="Live angle" sub={angle === 2 ? 'Camera 2 is live on the stream' : 'Camera 1 is live on the stream'} right={<Choices value={String(angle)} options={[['1', 'Cam 1'], ['2', 'Cam 2']]} onChange={(v) => switchAngle(v === '2' ? 2 : 1)} />} />
          ) : null}
          {lanIp ? null : <Row icon="wifi-outline" colour="#E08A1E" title="No WiFi / hotspot" sub="Two angles need both phones on the same WiFi or hotspot" />}
        </Group>

        {remote ? null : (
          <Group title="Recording" footer="The phone records clean camera video only — no scoreboard burned in (about 2 GB an hour at 1080p). The graphics version stays on YouTube when you stream there.">
            <Row first icon="play-back" colour={RED} title="Instant replay" sub="Records by itself" right={<Toggle value={plan?.record ?? true} onChange={(v) => changePlan({ record: v })} />} />
            <Row icon="download-outline" colour="#1E7A4C" title="Save full match video" sub="Clean camera video to the gallery when you leave" right={<Toggle value={!!plan?.saveFull} onChange={(v) => changePlan({ saveFull: v, ...(v ? { record: true } : {}) })} />} />
          </Group>
        )}

        <Group title="Camera">
          <Row first icon="refresh" colour="#2F6FE4" title="Restart camera" sub="If the picture is black or stuck" onPress={() => { setSettings(false); tries.current = 0; restartCamera(); }} />
        </Group>

        <Group title="Sound" footer="Commentary plays on the phone speaker; with the mic on, the live hears it too.">
          <Row first icon="mic-outline" colour="#1E7A4C" title="Microphone" right={<Toggle value={mic} onChange={(v) => changePlan({ mic: v })} />} />
          <Row icon="megaphone-outline" colour="#E08A1E" title="Commentary" right={<Toggle value={voice.on} onChange={(v) => setVoicePrefs({ on: v })} />} />
          {voice.on ? <Row icon="language-outline" colour="#2F6FE4" title="Language" right={<Choices value={voice.lang} options={[['ur', 'Urdu'], ['en', 'English']]} onChange={(v) => setVoicePrefs({ lang: v })} />} /> : null}
          {voice.on ? <Row icon="chatbubbles-outline" colour="#E08A1E" title="Style" right={<Choices value={voice.style === 'short' ? 'short' : 'full'} options={[['full', 'Full'], ['short', 'Short']]} onChange={(v) => setVoicePrefs({ style: v })} />} /> : null}
        </Group>

        <Group title="Share" footer="Only you see these, not the live video.">
          {watch[0] ? <Row first icon="logo-youtube" colour="#FF0000" title="YouTube live link" onPress={() => void Share.share({ message: watch[0] })} /> : null}
          {watch[1] ? <Row first={!watch[0]} icon="logo-facebook" colour="#1877F2" title="Facebook live link" onPress={() => void Share.share({ message: watch[1] })} /> : null}
          <Row first={!watch[0] && !watch[1]} icon="stats-chart" colour="#6C4BD8" title="Live score link" sub="Score only, no video" onPress={() => void Share.share({ message: `${match.setup.title}: live score ${liveUrl(match.liveCode)}` })} />
          {teamCode && !remote ? <Row icon="key-outline" colour="#B98A1E" title="Team code" sub={teamCode} onPress={() => void Share.share({ message: `${match.setup.title}: join with this code (your team only)\n${teamCode}` })} /> : null}
          {remote ? <Row icon="key-outline" colour="#B98A1E" title="Joined code" sub={remote.code} onPress={() => void Share.share({ message: remote.code })} /> : null}
        </Group>

        {remote ? null : (
          <Group title="Match">
            <Row first icon="create-outline" colour={RED} title="Edit match" sub="Overs, players, any ball" onPress={() => { setSettings(false); router.push(`/edit/${match.setup.id}` as never); }} />
            <Row icon="help-circle-outline" colour="#8A8A93" title="Facebook live is private?" sub="Set the app's visibility to Public" onPress={() => void Linking.openURL('https://www.facebook.com/settings/?tab=business_tools')} />
          </Group>
        )}
      </Sheet>

      <Modal visible={resumeAsk} transparent animationType="fade" supportedOrientations={['portrait', 'landscape']} onRequestClose={() => setResumeAsk(false)}>
        <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', justifyContent: 'center', alignItems: 'center', padding: 24 }}>
          <View style={{ backgroundColor: '#FFF', borderRadius: 22, padding: 20, width: '100%', maxWidth: 380, gap: 12 }}>
            <Text style={{ fontWeight: '900', fontSize: 18, color: '#111' }}>Resume previous live?</Text>
            <Text style={{ color: '#555', fontSize: 13, lineHeight: 19 }}>
              {message ?? 'Reconnect to the existing YouTube or Facebook live link, or start a new broadcast.'}
            </Text>
            <Pressable
              onPress={() => {
                setResumeAsk(false);
                void startFreshOrResumed('resume');
              }}
              style={{ backgroundColor: GREEN, paddingVertical: 13, borderRadius: 999, alignItems: 'center' }}
            >
              <Text style={{ color: '#FFF', fontWeight: '800', fontSize: 15 }}>Yes, resume same link</Text>
            </Pressable>
            <Pressable
              onPress={() => {
                setResumeAsk(false);
                void startFreshOrResumed('new');
              }}
              style={{ backgroundColor: '#F0EFEA', paddingVertical: 13, borderRadius: 999, alignItems: 'center' }}
            >
              <Text style={{ color: '#111', fontWeight: '800', fontSize: 15 }}>Start new live</Text>
            </Pressable>
            <Pressable onPress={() => setResumeAsk(false)} style={{ paddingVertical: 6, alignItems: 'center' }}>
              <Text style={{ color: '#777', fontWeight: '700' }}>Cancel</Text>
            </Pressable>
          </View>
        </View>
      </Modal>

      <Modal visible={stopAsk} transparent animationType="fade" supportedOrientations={['portrait', 'landscape']} onRequestClose={() => setStopAsk(false)}>
        <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', justifyContent: 'center', alignItems: 'center', padding: 24 }}>
          <View style={{ backgroundColor: '#FFF', borderRadius: 22, padding: 20, width: '100%', maxWidth: 380, gap: 12 }}>
            <Text style={{ fontWeight: '900', fontSize: 18, color: '#111' }}>Pause or end live?</Text>
            <Text style={{ color: '#555', fontSize: 13, lineHeight: 19 }}>
              Keep streaming the break slate so viewers can stay on this link, or end the broadcast.
            </Text>
            <Pressable
              onPress={() => {
                setStopAsk(false);
                toggleLiveBreak(!adsState.breakSlate);
              }}
              style={{ backgroundColor: '#101B3A', paddingVertical: 13, borderRadius: 999, alignItems: 'center' }}
            >
              <Text style={{ color: '#FFC93C', fontWeight: '800', fontSize: 15 }}>{adsState.breakSlate ? 'Continue match' : 'Pause and show break slate'}</Text>
            </Pressable>
            <Pressable
              onPress={() => {
                setStopAsk(false);
                finishLive();
              }}
              style={{ backgroundColor: RED, paddingVertical: 13, borderRadius: 999, alignItems: 'center' }}
            >
              <Text style={{ color: '#FFF', fontWeight: '800', fontSize: 15 }}>End match live</Text>
            </Pressable>
            <Pressable onPress={() => setStopAsk(false)} style={{ paddingVertical: 6, alignItems: 'center' }}>
              <Text style={{ color: '#777', fontWeight: '700' }}>Keep streaming</Text>
            </Pressable>
          </View>
        </View>
      </Modal>

      <Modal visible={whereOpen} transparent animationType="fade" supportedOrientations={['portrait', 'landscape']} onRequestClose={() => setWhereOpen(false)}>
        {keys && plan ? (
          <LiveSetup
            keys={keys}
            plan={plan}
            title={title}
            onClose={() => setWhereOpen(false)}
            onSave={async (k, pl, name) => {
              // saveLiveSetup saves the plan first and on its own, so a stream-key write the
              // phone refuses can no longer veto the destination (the old keys-first order
              // silently lost the whole save). A keys failure comes back as a warning line.
              const { keysWarning } = await saveLiveSetup(k, pl);
              setKeys(k);
              setPlan(pl);
              setTitle(name);
              setWhereOpen(false);
              if (keysWarning) setMessage(keysWarning);
            }}
          />
        ) : null}
      </Modal>
    </View>
  );
}


const routeText = (r: LivePlan['youtube']) => (r === 'account' ? 'account' : r === 'key' ? 'stream key' : 'off');

function Center({ children }: { children: ReactNode }) {
  return <View style={{ flex: 1, backgroundColor: '#000', alignItems: 'center', justifyContent: 'center', padding: 24 }}>{children}</View>;
}

function Round({ icon, label, onPress, tone, big }: { icon: keyof typeof Ionicons.glyphMap; label: string; onPress: () => void; tone?: string; big?: boolean }) {
  const s = big ? 50 : 42;
  return (
    <Pressable accessibilityLabel={label} hitSlop={6} onPress={onPress} style={({ pressed }) => ({ width: s, height: s, borderRadius: s / 2, alignItems: 'center', justifyContent: 'center', backgroundColor: tone ?? 'rgba(255,255,255,0.14)', opacity: pressed ? 0.7 : 1 })}>
      <Ionicons name={icon} size={big ? 24 : 21} color="#FFF" />
    </Pressable>
  );
}


const pill = { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: 'rgba(11,18,38,0.65)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.16)', paddingHorizontal: 10, height: 30, borderRadius: 15 } as const;
/** The status pills are short (30) and sit over the picture: taps get this much grace around them. */
const PILL_HITSLOP = { top: 10, bottom: 10, left: 8, right: 8 } as const;
const pillText = { color: '#FFF', fontWeight: '800', fontSize: 12 } as const;
const label = { color: '#FFF', fontWeight: '700', fontSize: 10, textShadowColor: 'rgba(0,0,0,0.6)', textShadowRadius: 4 } as const;

/** A thin divider between groups in a camera rail. */
function RailDivider() {
  return <View style={{ width: 28, height: 1, backgroundColor: 'rgba(255,255,255,0.2)' }} />;
}

/** A round control with its name under it. */
function Tool({ icon, text, label: name, onPress, tone, active }: { icon?: keyof typeof Ionicons.glyphMap; text?: string; label: string; onPress: () => void; tone?: string; active?: boolean }) {
  return (
    <Pressable accessibilityLabel={name} hitSlop={4} onPress={onPress} style={({ pressed }) => ({ alignItems: 'center', gap: 2, opacity: pressed ? 0.7 : 1 })}>
      <View style={{ width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: tone ?? (active ? '#FFC93C' : 'rgba(11,18,38,0.6)'), borderWidth: 1, borderColor: 'rgba(255,255,255,0.22)' }}>
        {icon ? <Ionicons name={icon} size={21} color={active && !tone ? '#111' : '#FFF'} /> : <Text style={{ color: active ? '#111' : '#FFF', fontWeight: '800', fontSize: 13 }}>{text}</Text>}
      </View>
      <Text style={label}>{name}</Text>
    </Pressable>
  );
}

/** A bottom sheet in the app's settings style, for the camera screen (works turned sideways). */
function Sheet({ visible, title, onClose, children }: { visible: boolean; title: string; onClose: () => void; children: ReactNode }) {
  const c = useColors();
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} transparent animationType="slide" supportedOrientations={['portrait', 'landscape']} onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'flex-end' }}>
        <Pressable accessibilityLabel="Close" onPress={onClose} style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }} />
        <View style={{ backgroundColor: c.bg, borderTopLeftRadius: 24, borderTopRightRadius: 24, maxHeight: '92%', width: '100%', maxWidth: 620, alignSelf: 'center', overflow: 'hidden' }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 18, paddingVertical: 14, backgroundColor: '#101B3A' }}>
            <Text style={{ flex: 1, fontWeight: '800', fontSize: 19, color: '#FFF' }}>{title}</Text>
            <Pressable accessibilityLabel="Close" onPress={onClose} hitSlop={10} style={{ width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.16)' }}>
              <Ionicons name="close" size={20} color="#FFF" />
            </Pressable>
          </View>
          <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: insets.bottom + 16 }}>{children}</ScrollView>
        </View>
      </View>
    </Modal>
  );
}

/** After the camera closes: the whole match (every recording piece) as one clean video in the gallery. */
async function saveFullVideo(matchId: string): Promise<void> {
  const m = getMatch(matchId);
  // The sole local recording is clean camera video — no scoreboard burned in.
  // (Legacy dual-recording matches keep their ordinary pieces here; see
  // recordingPieces in engine/storage.)
  const pieces = recordingPieces(m ?? { setup: { id: matchId, title: '' }, events: [] });
  if (!m || !pieces.length) return;
  const plan = pieces.map((r) => ({ path: r.path, segments: [[0, (r.end ?? r.start) - r.start]] as [number, number][] }));
  const first = pieces[0]?.path ?? '';
  const dir = first.slice(0, first.lastIndexOf('/'));
  const out = await makeHighlightsMany(plan, `${dir}/full-match-${String(Date.now())}.mp4`);
  const perm = await MediaLibrary.requestPermissionsAsync(true).catch(() => null);
  // saveToLibraryAsync was removed from the main entry in expo-media-library 58 (it throws);
  // Asset.create is the replacement.
  if (perm?.granted) await MediaLibrary.Asset.create(`file://${out}`);
}
