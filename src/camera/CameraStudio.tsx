import { probeYouTube, ingestLabel, mergeIngest, youtubeStatusLabel, youtubeUiLive, type Ingest } from '@/accounts/ingest';
import { localDisplay, localReplay } from '@/team/localReplay';
import { Ionicons } from '@expo/vector-icons';
import * as DocumentPicker from 'expo-document-picker';
import { router, useFocusEffect } from 'expo-router';
import * as MediaLibrary from 'expo-media-library';
import * as ScreenOrientation from 'expo-screen-orientation';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentRef, type ReactNode } from 'react';
import { AppState, BackHandler, Linking, Modal, PanResponder, PermissionsAndroid, Platform, Pressable, ScrollView, Share, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { noteProblem } from '@/accounts/errors';
import { hasDestination, loadPlan, planFps, planProblem, savePlan, type FbPrivacy, type LivePlan } from '@/accounts/plan';
import { saveLiveSetup } from '@/accounts/saveSetup';
import {
  endFailedWarning,
  endRetryLabel,
  endSavedSessions,
  platformsOfSaved,
  platformsOfSessions,
  prepareLive,
  previousLiveWarning,
  probeSavedLive,
  resumePrepared,
  savedSessions,
  savedWithoutEnded,
  serializeSessions,
  type LivePlatform,
} from '@/accounts/prepare';
import { facebookSaved, youTubeToken } from '@/accounts/auth';
import type { FbTarget } from '@/accounts/facebookApi';
import { youTubeViewers, type LiveSession, type YouTubeThumbnailImage } from '@/accounts/youtubeApi';
import { MatchThumbnail, THUMB_H, THUMB_W } from '@/poster/Poster';
import { upcomingPosterData } from '@/poster/posterData';
import { claimBack, markBack, pushCameraBackOwner } from '@/ui/backClaim';
import { OpenAbsorb } from '@/ui/Sheet';
import { snapshot } from '@/ui/snapshot';
import { deliveries, replayCardFor, scoreModel } from '@/design/scoreModel';
import { setScoreboardSize, useScoreboardSize, type BoardBox, type ScoreboardSize } from '@/design/scoreboardSize';
import { DesignPicker } from '@/design/DesignPicker';
import { DESIGNS, designParts } from '@/design/themes';
import { AccountsGroup } from '@/team/AccountsCard';
import { detectBallSpeed, DETECTION_WINDOW_MS, parseMotionSamples, SAMPLE_STEP_MS } from '@/engine/ballSpeedDetect';
import { isAutoSpeedEnabled, loadAutoSpeedSetting, noteAutoSpeedDropped, noteAutoSpeedFailed, setAutoSpeedMeasuring, suggestAutoSpeed } from '@/live/autoSpeed';
import { ballSpeedKey, enqueueSpeedJob as queueSpeedJob, speedKeyStillMatches, takeNewestSpeedJob } from '@/live/speedBall';
import { liveUrl } from '@/live/links';
import { composeTicker, tournamentTickerScores } from '@/live/tickerScores';
import { useDirectory } from '@/live/useDirectory';
import { loadYtChatPrefs, saveYtChatPrefs, useYouTubeChat, type YtChatPrefs } from '@/live/youtubeChat';
import { loadFbChatPrefs, resolveFbChatTarget, saveFbChatPrefs, useFacebookChat, useRelayedFacebookChat, type FbChatPrefs, type FbChatRelayTransport } from '@/live/facebookChat';
import { ScoringPanel, type ScoreActions } from '@/scoring/ScoringPanel';
import { ScoreHeader } from '@/scoring/ScoreHeader';
import { GraphicTile } from '@/team/BroadcastControls';
import { setVoicePrefs, useVoiceCommentary, useVoicePrefs } from '@/scoring/Voice';
import { usePro } from '@/pro/license';
import { addBroadcastAd, getBroadcastAds, loadBroadcastAds, removeBroadcastAd, setActiveBroadcastAd, setBreakHighlights, setBreakSlate, setEndOfOverGraphic, setGraphicSoundsOn, setSponsorBug, setTicker, setTickerScores, useBroadcastAds } from '@/store/broadcastAds';
import { closeOpenRecordings, editEvent, forgetRecording, getMatch, noteRecording, setLiveSession, setWatch as saveWatch, stateOf, updateLook, useMatches, type StoredMatch } from '@/store/matches';
import { recordingBytesPerHour, recordingMinutesLeft, recordingTimeText, storageAction, storageLevel } from '@/engine/storageGuard';
import { batsmanForm } from '@/engine/history';
import { batsmanProfile } from '@/engine/profile';
import { usePlayerLinks } from '@/team/playerLinks';
import { pointsTable } from '@/engine/tournament';
import { atInningsBreak, breakReelMoments, cutPlan, type Recording } from '@/engine/clips';
import { replay as replayEvents } from '@/engine/replay';
import { alignEventTimes, changedEventIndices, nextReplayAskId, remoteReplayFresh, replayGate, replayPromptVisible, shiftedMomentIndex } from '@/engine/replayReliability';
import { finishingPiecePaths, fullVideoPlan, hasOpenRecordingPiece, piecesStamp, recordingPieces } from '@/engine/storage';
import { cacheDirectoryPath, deleteVideoFiles, fileUri, videoFileSizes, waitForReadableVideos } from '@/store/videoFiles';
import { canonicalId } from '@/live/inputLimits';
import { useFreeSpace } from '@/store/freeSpace';
import { useTournament } from '@/store/tournaments';
import { loadStreamKeys, type StreamKeys } from '@/store/streamKeys';
import { feedAuthKey, joinCode, parseJoinCode, type ReplayFeedback, type CamOrder, type CameraAdCatalog } from '@/team/protocol';
import { CameraSignalChannel } from '@/team/cameraSignal';
import { registerLocalCamera, noteLocalAngle, setLocalCameraFeed, useCamState } from '@/team/host';
import { Choices, Group, Row, RowButton, Toggle } from '@/ui/SettingsKit';
import { Text, TextInput } from '@/ui/Text';
import { useColors } from '@/ui/tokens';
import { LiveStudioView, minimizeLive, setImmersiveMode, CameraFeedView, getLanAddress, makeHighlightsReliable, sampleMotion, type LiveStatusEvent } from '../../modules/live-studio';
import { CAMERA2_SAME_NETWORK, FEED_PORT, TWO_CAMERAS_SHORT, feedQuality, feedQualityLabel, getCameraId, type CameraAngle, type FeedQuality } from '@/live/cameraAngles';
import { failureText } from './failureText';
import { cameraNotice } from './cameraNotice';
import { formatLog, loadMatchLog, logMatchNotice, matchLogFileUri } from '@/store/matchErrorLog';
import * as Sharing from 'expo-sharing';
import { readCameraMicPermissions } from './permissions';
import { ReplayBallPicker } from './ReplayBallPicker';
import { replayBallState } from './replayPicker';
import { shouldRenewMirror, parseMirrorLink, mirrorUrlExpiry, resolveMirrorLink } from './mirror';
import { DEFAULT_CAMERA_ZOOM, loadCameraZoom, mergeCameraZoom, saveCameraZoom, withCameraZoom, type CameraFacing, type CameraZoom } from './zoom';
import { AdjustPanel } from './AdjustPanel';
import { FacebookChatPanel, YouTubeChatPanel } from './LiveChatPanel';
import { DEFAULT_GRADE, applyGradeChange, gradeToNative, isNeutralGrade, loadGradeState, saveGradeState, type GradeValues } from './grade';
import { LiveSetup } from './LiveSetup';
import { ScoringSplit } from './ScoringSplit';
import { graphicSlotsFor } from './graphicSlots';
import { OverlayCapture, type Graphic } from './OverlayCapture';

type Dest = 'youtube' | 'facebook';
type DestState = LiveStatusEvent['state'] | 'off';
type Way = 'landscape';

function connectingDestinations(urls: [string, string]): Record<Dest, DestState> {
  return { youtube: urls[0] ? 'connecting' : 'off', facebook: urls[1] ? 'connecting' : 'off' };
}

/**
 * The goLive double-tap claim, taken at tap time (goLive runs only from
 * the LIVE button's onPress, never during render — the purity lint
 * flagged its inline Date.now() as a render impurity). One clock read:
 * a tap inside a second of the last claimed one is refused, and the
 * stamp lands before goLive's Pro/remote gates, exactly as before.
 */
function claimGoLiveTap(last: { current: number }): boolean {
  const now = Date.now();
  if (now - last.current < 1000) return false;
  last.current = now;
  return true;
}

const RED = '#D10F25';
/**
 * Newest remote replay nonce already acted on, per match, surviving a
 * camera-screen remount: the retained order still carries the nonce, and
 * a fresh screen (dedup ref at 0) fired the replay again unasked when
 * the operator reopened the camera inside the freshness window.
 */
const remoteReplaySeen = new Map<string, number>();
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
  /** An auto-measured ball speed from this camera phone, for the ball at eventIndex. */
  reportSpeed: (speedKmh: number, confidence: 'high' | 'medium' | 'low', ballIndex?: number, ballKey?: string) => Promise<string | null>;
  /** The join code this phone used (shown in its settings to pass on). */
  code: string;
  /** This phone's stable camera id (for two angles). */
  cameraId: string | null;
  /** Tell the owner "here I am" for two angles (LAN address from this screen). */
  announceCamera: (ip: string) => Promise<boolean>;
  /**
   * Facebook chat relayed through the owner's phone: this phone asks, the
   * owner (which holds the account) answers with comment lines and posts
   * replies. No Facebook token ever reaches this phone.
   */
  fbChat?: FbChatRelayTransport;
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
const closingMatches = new Set<string>();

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
  const model = useMemo(() => scoreModel(state, match.designId, match.teamColours, match.venue ?? null), [state, match.designId, match.teamColours, match.venue]);
  const voice = useVoicePrefs();
  const adsState = useBroadcastAds();
  // The scoreboard size (item 85): one factor for the captured overlay bar
  // and the native fallback painter alike.
  const boardSize = useScoreboardSize();
  // Picture grading (the Adjust panel): seven sliders, persisted, sent to the native
  // GL filters as one JSON. While the panel is open it is the only control on screen.
  // The adjustments can be LOCKED (persisted with them): while locked, changeGrade
  // refuses every change — sliders and Reset alike — until the operator unlocks.
  const [grade, setGradeState] = useState<GradeValues>(DEFAULT_GRADE);
  const [gradeLocked, setGradeLocked] = useState(false);
  const [adjustOpen, setAdjustOpen] = useState(false);
  const gradeJson = useMemo(() => JSON.stringify(gradeToNative(grade)), [grade]);
  // Applying is instant (state → the native filters), but the save is debounced:
  // a drag fires a change per move, and an AsyncStorage write for every one of
  // them floods the JS thread mid-drag, which made the Adjust sliders stutter.
  // The debounced save reads the refs, so it always writes the latest values
  // AND the latest lock — never a stale lock captured mid-drag.
  const gradeSaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const gradeRef = useRef(grade);
  const gradeLockedRef = useRef(false);
  // Set on the first deliberate change/lock: the stored state loads async, and
  // it must not land on top of a change the operator already made.
  const gradeTouchedRef = useRef(false);
  const changeGrade = useCallback((next: GradeValues) => {
    const applied = applyGradeChange(gradeRef.current, next, gradeLockedRef.current);
    if (applied === gradeRef.current) return; // locked: nothing may change
    gradeTouchedRef.current = true;
    gradeRef.current = applied;
    setGradeState(applied);
    if (gradeSaveTimer.current) clearTimeout(gradeSaveTimer.current);
    gradeSaveTimer.current = setTimeout(() => {
      gradeSaveTimer.current = null;
      void saveGradeState(gradeRef.current, gradeLockedRef.current);
    }, 350);
  }, []);
  const toggleGradeLock = useCallback(() => {
    const next = !gradeLockedRef.current;
    gradeTouchedRef.current = true;
    gradeLockedRef.current = next;
    setGradeLocked(next);
    // Saved at once, not debounced: locking is the deliberate act, and a pending
    // slider save must not overwrite it with the old lock state.
    if (gradeSaveTimer.current) {
      clearTimeout(gradeSaveTimer.current);
      gradeSaveTimer.current = null;
    }
    void saveGradeState(gradeRef.current, next);
  }, []);
  // The exposure slide's indicator: shown while the operator drags on the picture's
  // right side, then faded shortly after the drag ends.
  const [slideHud, setSlideHud] = useState<{ value: number; min: number; max: number } | null>(null);
  const slideHudTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [focusRing, setFocusRing] = useState<{ x: number; y: number } | null>(null);
  const focusTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const videoRef = useRef({ x: 0, y: 0, w: 0, h: 0 });
  const screenRef = useRef({ w: 0, h: 0 });
  const [resumeAsk, setResumeAsk] = useState(false);
  const [stopAsk, setStopAsk] = useState(false);
  const lastRemoteReplay = useRef(remoteReplaySeen.get(match.setup.id) ?? 0);
  // This phone's own recording pieces and when each ball reached this
  // screen. A joined camera's match is not in this phone's store, so
  // noteRecording/getMatch know nothing about it — break highlights cut
  // from these instead (they used to return early and never play at all
  // on a remote camera). Ball times are arrival times: a second or so
  // after the shot, the same basis the replay prompt uses.
  const localPieces = useRef<Recording[]>([]);
  const localEventTimes = useRef<number[]>([]);
  const localTimesSeeded = useRef(false);
  /** The recording-failure banner is shown once until a piece starts again. */
  const recordingNoteShown = useRef(false);
  const lastRemoteAd = useRef(0);
  const lastRemoteGraphic = useRef(0);
  const lastRemoteTransport = useRef('');
  const reportAds = remote?.reportAds;
  const reportSpeed = remote?.reportSpeed;
  useEffect(() => {
    void loadBroadcastAds();
    void loadAutoSpeedSetting();
    void loadGradeState().then((stored) => {
      if (gradeTouchedRef.current) return;
      gradeRef.current = stored.grade;
      gradeLockedRef.current = stored.locked;
      setGradeState(stored.grade);
      setGradeLocked(stored.locked);
    });
  }, []);
  useVoiceCommentary(match.setup, match.events);
  const [granted, setGranted] = useState(Platform.OS !== 'android');
  const [audioGranted, setAudioGranted] = useState(Platform.OS !== 'android');
  // Re-read BOTH permissions (issue 32): "Check again" checked only the
  // camera, so a mic granted in Settings stayed off — silent live —
  // until this screen was reopened. Returning to the app re-checks too,
  // which is the Settings round-trip itself.
  const recheckPermissions = useCallback(() => {
    void readCameraMicPermissions()
      .then(({ camera, mic }) => {
        setGranted(camera);
        setAudioGranted(mic);
      })
      .catch(() => undefined);
  }, []);
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') recheckPermissions();
    });
    return () => sub.remove();
  }, [recheckPermissions]);
  const [keys, setKeys] = useState<StreamKeys | null>(null);
  const [plan, setPlan] = useState<LivePlan | null>(null);
  const [title, setTitle] = useState(`${match.setup.teams[0].name} vs ${match.setup.teams[1].name}`);
  const [settings, setSettings] = useState(false);
  // The top status row is collapsed by default (FAISAL, 2026-12-07): only the
  // first pill — the LIVE button — shows; tapping it opens the rest of the row.
  const [statusOpen, setStatusOpen] = useState(false);
  const [whereOpen, setWhereOpen] = useState(false);
  // Scoreboard design picker, opened from Live settings (FAISAL, 2026-12-20).
  const [designOpen, setDesignOpen] = useState(false);
  const liveSetupBusyRef = useRef(false);
  // Pass 31C claims: one settings share, one add-ad picker, one
  // sheet navigation, one end-live at a time (below); Back uses
  // the app-wide claim in @/ui/backClaim.
  const shareBusyRef = useRef(false);
  const addAdBusyRef = useRef(false);
  // 43C: instant-delete list (42C poll/team shape): removing an ad
  // slides the next ad's trash into the same spot, so a double tap
  // deleted that ad too. One shared 400 ms stamp.
  const lastAdRemoveAt = useRef(0);
  const sheetNavAtRef = useRef(0);
  const rebuildingEnd = useRef(false);
  const usedTransport = useRef(false);
  const [transportId, setTransportId] = useState(0);
  const ingestEpoch = useRef(0);
  const [ingest, setIngest] = useState<Ingest>('checking');
  const [lastBroadcast, setLastBroadcast] = useState('');
  const endingLiveRef = useRef(false);
  // TV graphics on the live video: only when chosen, until removed (or for a few seconds).
  const [graphic, setGraphic] = useState<Graphic | null>(null);
  const [graphicsOpen, setGraphicsOpen] = useState(false);
  const [hideBar, setHideBar] = useState(false);
  const [buffering,setBuffering]=useState(false);
  const [recFailed,setRecFailed]=useState(false);
  const [lastFailure,setLastFailure]=useState<string|null>(null);
  const [endedReplay,setEndedReplay]=useState(false);
  const [hasUltra,setHasUltra]=useState<boolean|null>(null);
  const [recording, setRecording] = useState(false);
  // Instant replay: the last seconds again, slow, over the picture (screen, live and recording).
  const [replayAsk, setReplayAsk] = useState('');
  const [replayState, setReplayState] = useState<'preparing' | 'playing' | null>(null);
  // Synchronous mirrors for timer callbacks, which cannot read state:
  // the break-reel timer re-checks this at fire time, and a fast local
  // double tap is stopped by the ask stamp (state lands after render,
  // so the preparing guard alone passed both taps — the LIVE
  // double-tap lesson below).
  const replayStateRef = useRef<'preparing' | 'playing' | null>(null);
  const lastLocalReplayAsk = useRef(0);
  useEffect(() => {
    replayStateRef.current = replayState;
  }, [replayState]);
  // Declared here (not with the live controls below) so askReplay can
  // explain a refused replay instead of swallowing the tap.
  const [message, setMessage] = useState<string | null>(null);
  // Mirror live (FAISAL, 2026-12-15): this phone shows the other phone's
  // Facebook/YouTube live full-frame and re-streams it to the other
  // platform — one scoring, scoreboard already in the source picture,
  // so this phone draws no scoreboard/graphic/ad over it.
  const [mirrorLink, setMirrorLink] = useState('');
  const [mirror, setMirror] = useState<{ id: string; url: string; label: string; link: string; live: boolean; userAgent?: string; audioUrl?: string; resume?: boolean; road?: string } | null>(null);
  const [mirrorState, setMirrorState] = useState<'buffering' | 'playing' | 'reconnecting' | null>(null);
  const [mirrorBusy, setMirrorBusy] = useState(false);
  const mirrorRef = useRef<typeof mirror>(null);
  const requestNumber = useRef(0);
  const needsRefresh = useRef(false);
  // Player got a 401/403 on the current URL: re-resolve at once
  // through another road, never wait out the 45 s no-cut guard —
  // there is no picture to protect, the source refused this one.
  const mirrorRefused = useRef(false);
  // Roads the player itself refused (DRM/codec/rendition the probe
  // could not see): re-resolving excludes them, so the resolver
  // walks to a different road instead of handing the same one
  // back in a black-screen loop (hardening, 2026-12-23). Cleared
  // when a picture actually plays or the operator starts fresh.
  const mirrorRefusedRoads = useRef<string[]>([]);
  const mirrorRecoveringSince = useRef(0);
  const nextRefresh = useRef(0);
  const mirrorBusyRef = useRef(0);
  const canMirror = audioGranted && !remote?.feederOnly && remote?.cam?.feed?.role !== 'second';
  const stopMirror = useCallback(() => {
    requestNumber.current++;
    mirrorBusyRef.current = 0;
    needsRefresh.current = false;
    mirrorRefused.current = false;
    mirrorRefusedRoads.current = [];
    mirrorRecoveringSince.current = 0;
    nextRefresh.current = 0;
    mirrorRef.current = null;
    setMirrorBusy(false);
    setMirror(null);
    setMirrorState(null);
  }, []);
  useEffect(() => () => { requestNumber.current++; }, [canMirror, graphicsOpen, mirrorLink]);
  useEffect(() => {
    if (!canMirror && mirrorRef.current) stopMirror();
  }, [canMirror, stopMirror]);
  const startMirror = useCallback(async () => {
    if (mirrorBusyRef.current) return;
    const previous = mirrorRef.current;
    if (!canMirror) {
      setMessage(audioGranted ? 'Mirror Camera 1 par kholen.' : 'Source audio ke liye Android mic permission den. Mirror par local mic mute rahega.');
      return;
    }
    const seq = ++requestNumber.current;
    mirrorBusyRef.current = seq;
    setMirrorBusy(true);
    try {
      const targets = await facebookSaved().catch(() => []);
      if (seq !== requestNumber.current) return;
      const resolved = await resolveMirrorLink(mirrorLink, targets.map((t) => t.token).filter(Boolean));
      if (seq !== requestNumber.current) return;
      if (!resolved.ok) { setMessage(resolved.message); return; }
      if (previous !== mirrorRef.current) return;
      if (previous?.url === resolved.url) { setMessage('Ye link pehle se laga hua hai.'); return; }
      if (replayStateRef.current) { setMessage('Pehle replay band karen.'); return; }
      needsRefresh.current = false;
      mirrorRefused.current = false;
      mirrorRefusedRoads.current = [];
      nextRefresh.current = 0;
      setReplayAsk('');
      setGraphic(null);
      setActiveBroadcastAd(null);
      setBreakSlate(false);
      setMirrorState('buffering');
      const next = { id: `mirror-${Date.now()}-${seq}`, url: resolved.url, label: resolved.label, link: mirrorLink.trim(), live: resolved.live, userAgent: resolved.userAgent, audioUrl: resolved.audioUrl, road: resolved.road };
      mirrorRef.current = next;
      setMirror(next);
      setMirrorLink('');
      setMessage(resolved.warning ?? (previous ? 'Naya source jud raha hai.' : 'Mirror jud raha hai. Source picture check karke live shuru karen.'));
      return true;
    } catch {
      if (seq === requestNumber.current) setMessage('Mirror shuru nahi ho saka. Internet check karen.');
    } finally {
      if (mirrorBusyRef.current === seq) {
        mirrorBusyRef.current = 0;
        setMirrorBusy(false);
      }
    }
  }, [mirrorLink, canMirror, audioGranted]);
  function showOrSwitchMirror() {
    void startMirror().then((started) => {
      if (started && mirrorRef.current) { markBack(); setGraphicsOpen(false); }
    });
  }
  // Latch short reconnect events across buffering. A successful frame cancels
  // recovery, including a URL request already in flight.
  useEffect(() => {
    if (!mirror) return;
    let cancelled = false;
    let busy = false;
    let lastWarning = '';
    const direct = parseMirrorLink(mirror.link)?.source === 'direct';
    const expiry = mirrorUrlExpiry(mirror.url);
    const refresh = async () => {
      const recovering = needsRefresh.current;
      const expiring = expiry !== null && expiry - Date.now() < 120000;
      if (busy || mirrorBusyRef.current || Date.now() < nextRefresh.current || (!recovering && !expiring)) return;
      // A short reconnect must NOT renew the URL: renewing replaces
      // the source and, even with the native resume-offset guard,
      // risks a jump. The native player now retries the same URL
      // from the same ball. Only a recovery stuck for 45 s (or a
      // URL actually expiring) earns a fresh signed URL
      // (FAISAL, 2026-12-19: seconds were cutting out).
      if (recovering && !expiring &&
          Date.now() - mirrorRecoveringSince.current < 45_000) return;
      if (direct) {
        if (mirrorRefused.current) {
          stopMirror();
          setMessage('Is link ne is phone se video nahi kholi. Naya link lagayen.');
          return;
        }
        if (expiring && !lastWarning) {
          lastWarning = 'Direct link expire hone wala hai. Naya live link lagayen.';
          setMessage(lastWarning);
        }
        return;
      }
      busy = true;
      try {
        const targets = await facebookSaved().catch(() => []);
        if (cancelled) return;
        const result = await resolveMirrorLink(mirror.link, targets.map((t) => t.token).filter(Boolean), fetch, { excludeRoads: mirrorRefusedRoads.current });
        if (cancelled || mirrorBusyRef.current || mirrorRef.current !== mirror || (recovering && !needsRefresh.current)) return;
        if (!result.ok) {
          // Definitive refusal (private/geo/every road's media
          // refused): stop instead of looping on a black matte
          // with "jud raha hai" forever.
          if (recovering && result.fatal) {
            stopMirror();
            setMessage(result.message);
            return;
          }
          if (lastWarning !== result.message) setMessage(result.message);
          lastWarning = result.message;
          return;
        }
        if (mirrorRefused.current && result.url === mirror.url) {
          // Re-resolve handed back the very URL the player was
          // refused on: replaceUrl would no-op and the mirror
          // would sit dead. Stop plainly instead.
          stopMirror();
          setMessage('Source ne ye video is phone se nahi kholi. Thodi dair baad dobara Show dabayen, ya doosra link check karen.');
          return;
        }
        // Source has no input (frozen manifest): renewing restarts
        // the player into the same DVR window — freeze, replay,
        // freeze. Keep the last frame, say so plainly, and check
        // again on the next refresh tick; input returning clears it.
        if (result.sourceStalled && recovering && !expiring) {
          if (result.warning && lastWarning !== result.warning) setMessage(result.warning);
          lastWarning = result.warning ?? lastWarning;
          return;
        }
        if (!shouldRenewMirror(mirror.url, result.url, recovering, needsRefresh.current, Date.now())) return;
        const next = { ...mirror, id: `mirror-${Date.now()}`, url: result.url, live: result.live, userAgent: result.userAgent, audioUrl: result.audioUrl, road: result.road, resume: true };
        needsRefresh.current = false;
        mirrorRefused.current = false;
        mirrorRef.current = next;
        setMirrorState('buffering');
        setMirror(next);
      } finally {
        if (!cancelled) nextRefresh.current = Date.now() + 20000;
        busy = false;
      }
    };
    const timer = setInterval(() => void refresh(), 5000);
    return () => { cancelled = true; clearInterval(timer); };
  }, [mirror, stopMirror]);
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
  const [feedSignalIn, setFeedSignalIn] = useState('');
  const [localCamId, setLocalCamId] = useState<string | null>(null);
  const signalChannel = useRef<CameraSignalChannel | null>(null);
  const signalNonce = useRef(0);
  const lastAngleReport = useRef(0);
  const feedStateRef = useRef(feedState);
  useEffect(() => { feedStateRef.current = feedState; }, [feedState]);
  const switchAngle = useCallback((next: CameraAngle) => {
    // Angle 2 with no feed linked claimed the second picture on screen
    // and in every report while native held a pending switch over a
    // filter with no picture — the Use camera 2 tap read as a crash
    // (FAISAL, 2026-12-18). Refuse plainly until the feed is connected;
    // the connected report then lets the next tap switch at once.
    if (next === 2 && feedStateRef.current !== 'connected') {
      setMessage('Camera 2 abhi connect nahi hai — pehle dusre phone par Camera 2 kholen, link aane par Use camera 2 dabayen.');
      return;
    }
    setAngleAsk(`${String(next)}|${String(Date.now())}`);
    setAngle(next);
  }, []);
  const camState = useCamState(match.setup.id);
  const [suggest, setSuggest] = useState(false);
  // Over-balls replay picker: tap any ball of the last two overs to
  // replay exactly that delivery (FAISAL, 2026-12-18: easy managed
  // every over balls). Overlay over the video — the scoring split
  // keeps no THIS OVER row (2026-12-14 ruling), pad stays big.
  const [replayPickerOpen, setReplayPickerOpen] = useState(false);
  // Times/pieces snapshot at open (refs must not be read in render).
  const [pickerData, setPickerData] = useState<{ times: number[]; pieces: { start: number; end?: number }[] }>({ times: [], pieces: [] });
  const openReplayPicker = () => {
    setPickerData({
      times: match.events.map((_, i) => match.times?.[i] || localEventTimes.current[i] || 0),
      pieces: match.recordings?.length ? match.recordings : [...localPieces.current],
    });
    setReplayPickerOpen(true);
  };
  // The prompt's 12 s life lives in a ref, NOT in the moment effect's
  // cleanup: that effect re-runs on every state/palette/record change, and
  // its cleanup cancelled the timer while leaving suggest=true — the
  // "Show replay?" prompt then stayed on screen for the rest of the match
  // (and after an undo of the very ball it offered).
  const suggestTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Break-highlights cycle state (see the cycle effect below). Declared
  // here so a camera restart / replay event can reset its playing flag:
  // a remounted native view has no reel playing, and a stuck playing=true
  // stopped the cycle (and Skip) for the rest of the break.
  const breakHl = useRef<{ file: string | null; busy: boolean; playing: boolean; key: string; planKey: string; timer: ReturnType<typeof setTimeout> | null; fails: number; dead: boolean; partialRetries: number; gone: boolean }>({ file: null, busy: false, playing: false, key: '', planKey: '', timer: null, fails: 0, dead: false, partialRetries: 0, gone: false });
  // Leaving the camera screen owns the reel file's end too: the cycle
  // effect only drops it on slate-off / re-cut, so popping the screen
  // mid-break orphaned a whole reel in the recordings folder — and a
  // cut still in flight landed its file on a dead screen's ref, where
  // nothing ever deleted or played it. `gone` makes that landing
  // discard (and delete) instead; the cycle effect clears it on mount.
  useEffect(
    () => () => {
      const cyc = breakHl.current;
      cyc.gone = true;
      if (cyc.timer) clearTimeout(cyc.timer);
      cyc.timer = null;
      const stale = cyc.file;
      cyc.file = null;
      if (stale) void deleteVideoFiles([stale]).catch(() => undefined);
    },
    [],
  );
  const clearSuggest = () => {
    if (suggestTimer.current) clearTimeout(suggestTimer.current);
    suggestTimer.current = null;
    setSuggest(false);
  };
  // The last ball (every ball is replayable): when it was scored and its card, for the replay wipe.
  const lastMoment = useRef<{ at: number; count: number; eventIndex: number; label: string; colour: string; accent: string; sub: string; how: string; speedKey?: string; speedEpoch?: number } | null>(null);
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
  // Instant replay on/off for THIS camera: the owner's setting rides the
  // cam order on a joined camera; locally it is this phone's plan.
  // Wait for the owner's setting before creating a local video.
  const recordOn = remote ? remote.cam?.record === true : !!plan && (plan.record ?? true);
  // This phone is Camera 2 (feeder only, or ordered second): it renders the
  // feed view, which has no replay player — an ask here used to set state
  // nothing native ever read, so the tap vanished in silence. Replay is
  // Camera 1's alone; say so instead.
  const secondCameraPhone = !!remote?.feederOnly || remote?.cam?.feed?.role === 'second';
  // queue=true for a scorer's order arriving from another phone: it was
  // already acked "bhej diya", so it must queue behind a preparing replay
  // (the native side does exactly that) instead of being dropped by the
  // local anti-double-tap guard below.
  const askReplay = (queue = false) => {
    if (mirrorRef.current) {
      clearSuggest();
      setMessage('Mirror chal raha hai — replay doosre phone se chalega, wahi picture yahan dikhegi.');
      return;
    }
    if (secondCameraPhone) {
      clearSuggest();
      setMessage('Ye phone Camera 2 hai — replay Camera 1 (main camera) par chalta hai. Wahan Replay dabayen.');
      return;
    }
    // A second tap while the cut is being made queued a second showing of
    // the same moment. The Preparing pill is already the feedback; a tap
    // after it ends (or fails) asks again as before. The stamp covers
    // the gap before that pill renders: two taps in one frame both read
    // replayState as idle and queued the moment twice.
    if (!queue && Date.now() - lastLocalReplayAsk.current < 1000) return;
    // Stamp BEFORE the gates: stamping only on the success path left a
    // fast double tap with no Pro pushing the Pro screen twice (two
    // stacked copies to back out of), and record-off/Camera-2 refusals
    // re-firing on every tap of the pair.
    // 38C: stamp a queued (remote) ask too — it swaps Replay→Skip under
    // a local tap aimed at Replay, which then skipped it at once. The
    // guard above stays local-only, so the queued order still runs.
    lastLocalReplayAsk.current = Date.now();
    if (replayState === 'preparing' && !queue) return;
    const gate = replayGate({ remote: !!remote, proActive: pro.active, recordOn });
    if (gate === 'record-off') {
      // A scorer tapped Replay somewhere and nothing would happen: say
      // why on the camera screen instead of swallowing the tap.
      clearSuggest();
      setMessage('Instant replay off hai — owner ke phone par Live settings se Instant replay on karen, phir replay chalega.');
      return;
    }
    if (gate === 'pro') {
      clearSuggest();
      router.push('/pro' as never);
      return;
    }
    clearSuggest();
    // A stale "Replay did not play" banner must not sit over the new
    // Preparing pill — this ask supersedes that failure.
    setLastFailure(null);setEndedReplay(false);
    setMessage(null);
    // The last ball stays the replay's target until a newer ball
    // replaces it (or undo takes it back — see the deliveries effect):
    // Replay shows that delivery again, boundary or dot.
    const m = lastMoment.current;
    // Preparing feedback at once, not when the native event lands: a fast
    // second tap in that gap passed the preparing guard above and queued
    // the same moment twice. Only from idle — an ask queued behind a
    // PLAYING replay must not hide its Skip control.
    if (!replayState) setReplayState('preparing');
    // Ends just before the ball was scored, so the replay shows the shot, not the SIX graphic.
    setReplayAsk(JSON.stringify({ id: nextReplayAskId(), seconds: 10, slow: true, endAt: m?.at ?? Date.now(), label: m?.label ?? 'REPLAY', colour: m?.colour ?? '', accent: m?.accent ?? '', sub: m?.sub ?? '', how: m?.how ?? '' }));
  };
  const stopReplay = () => {
    // 38C: stamp every stop, not just a local Skip tap — a remote Hide
    // (or the graphics sheet's Hide tile, closing over the tool) flips
    // Skip back to Replay in the same spot, and the tap already aimed
    // there restarted the replay. A queued remote ask bypasses the
    // guard, so this never blocks the other phone's order.
    lastLocalReplayAsk.current = Date.now();
    // Hide means hide: a still-showing "Show replay?" prompt goes too.
    clearSuggest();
    setReplayAsk(JSON.stringify({ id: nextReplayAskId(), stop: true }));
  };
  // Replay→Skip swap (36C): the tool/chip/pill flips to Skip in the
  // same spot once playing, so a Replay double tap skipped the replay
  // it just asked for. Local Skip taps inside the ask claim are the
  // bounce; a remote scorer's Hide order still goes through stopReplay
  // directly, unguarded.
  const tapStopReplay = () => {
    if (Date.now() - lastLocalReplayAsk.current < 1000) return;
    // Reverse swap (37C): Skip flips back to Replay in the same spot,
    // and the ask stamp was long expired — a Skip double tap restarted
    // the replay it just skipped. Stamping here guards that direction
    // too; a remote Hide goes through stopReplay, which stamps since 38C.
    lastLocalReplayAsk.current = Date.now();
    stopReplay();
  };
  // UI taps pass no argument (a Pressable would hand askReplay its event,
  // which is truthy and would wrongly queue behind a preparing replay).
  const tapReplay = () => askReplay();
  const askReplayBall = (eventIndex: number, queue = false) => {
    // Issue 33: a picker tap while a replay is preparing used to
    // close the picker and vanish (askReplay's anti-double-tap guard
    // swallowed it, lastMoment already overwritten). Say so and keep
    // the picker open; a remote scorer's order still queues.
    if (!queue && replayState === 'preparing') {
      setMessage('Replay tayyar ho raha hai — ek lamha ruk kar ball phir chunen.');
      return;
    }
    const at = match.times?.[eventIndex] || localEventTimes.current[eventIndex] || 0;
    const pieces = match.recordings?.length ? match.recordings : localPieces.current;
    const ballState = replayBallState(at, pieces);
    if (ballState === 'before-recording') {
      setReplayPickerOpen(false);
      setMessage('Ye ball recording shuru hone se pehle ki hai — is ka video nahi hai, replay nahi chal sakta.');
      return;
    }
    if (ballState === 'no-time') {
      setReplayPickerOpen(false);
      // The message promises the last ball — actually play it
      // (issue 33: it promised and returned). No last ball either:
      // say that plainly instead.
      if (lastMoment.current) {
        setMessage('Is ball ka replay time is phone par nahi hai — aakhri ball ka replay chal raha hai.');
        askReplay(queue);
      } else {
        setMessage('Is ball ka replay time is phone par nahi hai — replay nahi chal sakta.');
      }
      return;
    }
    setReplayPickerOpen(false);
    const card = replayCardFor(replayEvents(match.setup, match.events.slice(0, eventIndex + 1)), model.palette);
    if (!card) {
      setMessage('Is ball ka replay nahi ban saka — dobara koshish karen.');
      return;
    }
    lastMoment.current = {
      at,
      count: match.events.slice(0, eventIndex + 1).filter((e) => e.type === 'ball').length,
      eventIndex,
      speedKey: ballSpeedKey(match.setup.id, match.events, eventIndex) ?? undefined,
      speedEpoch: speedEpoch.current,
      label: card.label,
      colour: card.colour,
      accent: card.accent,
      sub: card.sub,
      how: card.how ?? '',
    };
    askReplay(queue);
  };
  // Automatic ball speed, EVERY ball, in the background (FAISAL,
  // 2026-12-18: speed track every ball; replay any ball). Each fresh
  // delivery queues a silent measure: the native side cuts the same
  // 10 s clip a replay would (measureOnly — nothing shows on the live
  // picture), motion is sampled out of it here, and the speed attaches
  // to THAT ball (editEvent locally, reportSpeed with its index on a
  // joined camera) — never to the next ball, which is where the old
  // replay-only suggestion landed. Showing a replay still measures its
  // clip too, deduped by ball. High and medium confidence attach (the
  // split-screen scorer has no Use tap to give); low is "couldn't
  // measure" and the ball goes without. The switch (speed panel) turns
  // the whole thing off for low-end phones; default ON.
  // Identity (batch 2, 16/17): a job names its exact ball (key =
  // match|index|prefix fingerprint, speedBall.ts) and the epoch it
  // was queued in. Undo/edit bumps the epoch and changes the prefix,
  // so a queued speed for a ball that no longer stands is discarded
  // and accounted — never attached to the different ball that took
  // its number. Measured/consumed is by key, not index.
  interface SpeedJob { eventIndex: number; at: number; balls: number; innings: number; key: string; epoch: number; matchId: string }
  const speedQueue = useRef<SpeedJob[]>([]);
  const speedBusy = useRef(false);
  const speedMeasured = useRef<Set<string>>(new Set());
  const speedEpoch = useRef(0);
  const speedEventsRef = useRef(match.events);
  useEffect(() => { speedEventsRef.current = match.events; }, [match.events]);
  const speedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const measureWaiter = useRef<{ resolve: (path: string) => void; reject: (e: Error) => void } | null>(null);
  const recordOnRef = useRef(recordOn);
  const secondCameraRef = useRef(secondCameraPhone);
  useEffect(() => {
    recordOnRef.current = recordOn;
    secondCameraRef.current = secondCameraPhone;
  }, [recordOn, secondCameraPhone]);
  const speedContextOf = (job: SpeedJob) => `${match.setup.id}|${String(job.balls)}|${String(job.innings)}`;
  /** The exact ball still stands: same match, same epoch, same prefix fingerprint. */
  const speedJobStillValid = (job: SpeedJob) => {
    if (job.matchId !== match.setup.id || job.epoch !== speedEpoch.current) return false;
    const events = getMatch(job.matchId)?.events ?? speedEventsRef.current;
    return speedKeyStillMatches(job.key, job.matchId, events, job.eventIndex);
  };
  const discardStaleSpeed = (job: SpeedJob) => {
    noteAutoSpeedDropped(job.matchId, 1, 'ball changed before its speed landed');
    noteAutoSpeedFailed('That ball changed — its speed was discarded.', speedContextOf(job));
  };
  const attachSpeed = async (job: SpeedJob, speedKmh: number, band: 'high' | 'medium') => {
    if (speedMeasured.current.has(job.key)) return;
    speedMeasured.current.add(job.key);
    if (!speedJobStillValid(job)) { discardStaleSpeed(job); return; }
    if (reportSpeed) {
      const problem = await reportSpeed(speedKmh, band, job.eventIndex, job.key).catch(() => 'report failed');
      if (problem) { discardStaleSpeed(job); return; }
    } else {
      const m = getMatch(match.setup.id);
      const ev = m?.events[job.eventIndex];
      if (!m || ev?.type !== 'ball') { discardStaleSpeed(job); return; }
      if (ev.speedKmh === undefined) {
        const problem = await editEvent(match.setup.id, job.eventIndex, { ...ev, speedKmh }).catch(() => 'edit failed');
        if (problem) { discardStaleSpeed(job); return; }
      }
    }
    // Applied to that ball: display-only from here. The panel must
    // not offer Use, or the same speed lands on the next ball too
    // (issue 16); the identity is spent in the store as well.
    suggestAutoSpeed(speedKmh, band, Date.now(), speedContextOf(job), { key: job.key, applied: true });
  };
  const measureClip = async (clipPath: string, job: SpeedJob) => {
    const context = speedContextOf(job);
    try {
      await loadAutoSpeedSetting();
      if (!isAutoSpeedEnabled()) return;
      setAutoSpeedMeasuring(context);
      const raw = await sampleMotion(clipPath, DETECTION_WINDOW_MS, SAMPLE_STEP_MS);
      if (!isAutoSpeedEnabled()) return;
      const samples = parseMotionSamples(raw);
      const result = samples ? detectBallSpeed(samples) : null;
      if (!result?.ok || result.delivery.band === 'low') {
        noteAutoSpeedFailed(result?.ok ? 'low-confidence' : 'Could not read the ball video.', context);
        return;
      }
      await attachSpeed(job, result.delivery.speedKmh, result.delivery.band);
    } catch {
      noteAutoSpeedFailed('Could not read the ball video.', context);
    }
  };
  const pumpSpeedQueue = () => {
    if (speedBusy.current || !speedQueue.current.length) return;
    // A replay the scorer asked for always wins the native cutter; the
    // background measure waits its turn and retries. A sponsor VIDEO
    // ad also wins: it plays in full, then closes — the silent
    // measure a few seconds after a ball must never cut it short.
    // An image ad stays until Hide, so it never defers the measure;
    // the break slate owns the picture instead of the ad, so it
    // does not defer either.
    const ads = getBroadcastAds();
    const videoAdOn = !ads.breakSlate && ads.ads.some((ad) => ad.id === ads.activeAdId && ad.kind === 'video');
    if (replayStateRef.current || mirrorRef.current || secondCameraRef.current || !recordOnRef.current || videoAdOn) {
      if (speedTimer.current) clearTimeout(speedTimer.current);
      speedTimer.current = setTimeout(pumpSpeedQueue, 4_000);
      return;
    }
    // Newest ball first (issue 18): its speed is the one the
    // scoreboard can still show; older jobs wait behind it and any
    // that fall out of the cap are accounted at enqueue.
    const taken = takeNewestSpeedJob(speedQueue.current);
    speedQueue.current = taken.queue;
    const job = taken.job as SpeedJob;
    if (speedMeasured.current.has(job.key)) { pumpSpeedQueue(); return; }
    if (!speedJobStillValid(job)) { discardStaleSpeed(job); pumpSpeedQueue(); return; }
    speedBusy.current = true;
    void (async () => {
      try {
        await loadAutoSpeedSetting();
        if (!isAutoSpeedEnabled()) {
          if (speedQueue.current.length) noteAutoSpeedDropped(job.matchId, speedQueue.current.length, 'auto speed turned off');
          speedQueue.current = [];
          return;
        }
        setAutoSpeedMeasuring(speedContextOf(job));
        const clip = await new Promise<string>((resolve, reject) => {
          const timer = setTimeout(() => {
            if (measureWaiter.current) { measureWaiter.current = null; reject(new Error('measure timed out')); }
          }, 45_000);
          measureWaiter.current = {
            resolve: (path) => { clearTimeout(timer); resolve(path); },
            reject: (e) => { clearTimeout(timer); reject(e); },
          };
          setReplayAsk(JSON.stringify({ id: nextReplayAskId(), seconds: 10, slow: true, endAt: job.at, label: 'REPLAY', colour: '', accent: '', sub: '', how: '', measureOnly: true }));
        });
        try {
          await measureClip(clip, job);
        } finally {
          void deleteVideoFiles([clip]).catch(() => undefined);
        }
      } catch {
        noteAutoSpeedFailed('Could not measure this ball.', speedContextOf(job));
      } finally {
        speedBusy.current = false;
        if (speedQueue.current.length) {
          if (speedTimer.current) clearTimeout(speedTimer.current);
          speedTimer.current = setTimeout(pumpSpeedQueue, 1_000);
        }
      }
    })();
  };
  const enqueueSpeedJob = (job: SpeedJob) => {
    if (speedMeasured.current.has(job.key)) return;
    // Balls bowled faster than the cutter+sampler can drain: keep the
    // newest dozen rather than lag forever — but every ball pushed
    // out is counted in the panel, never silently dropped (issue 18).
    // No speed is promised for a skipped ball: the detector might not
    // have read it anyway.
    const queued = queueSpeedJob(speedQueue.current, job);
    speedQueue.current = queued.queue;
    if (queued.dropped.length) noteAutoSpeedDropped(job.matchId, queued.dropped.length, 'measure backlog');
    // Give a Replay tap on the prompt first claim on the cutter.
    if (speedTimer.current) clearTimeout(speedTimer.current);
    speedTimer.current = setTimeout(pumpSpeedQueue, 5_000);
  };
  // A shown replay's clip measures its ball too (same attach, deduped):
  // the scorer who replays a good ball gets its speed without waiting
  // for the background job, and the job then skips that ball.
  const autoSpeedRun = useRef<string | null>(null);
  const runAutoSpeed = async (clipPath: string) => {
    if (autoSpeedRun.current === clipPath) return;
    autoSpeedRun.current = clipPath;
    const m = lastMoment.current;
    if (!m) return;
    const key = m.speedKey ?? ballSpeedKey(match.setup.id, match.events, m.eventIndex);
    if (!key) return;
    await measureClip(clipPath, {
      eventIndex: m.eventIndex,
      at: m.at,
      balls: m.count,
      innings: state.innings.length,
      key,
      epoch: m.speedEpoch ?? speedEpoch.current,
      matchId: match.setup.id,
    });
  };
  useEffect(() => () => {
    if (focusTimer.current) clearTimeout(focusTimer.current);
    if (suggestTimer.current) clearTimeout(suggestTimer.current);
    // Flush a debounced grade save: closing the studio inside the debounce
    // window must not lose the last adjustment.
    if (gradeSaveTimer.current) {
      clearTimeout(gradeSaveTimer.current);
      gradeSaveTimer.current = null;
      void saveGradeState(gradeRef.current, gradeLockedRef.current);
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
  const graphicDeadline = useRef(0);
  const graphicPaused = useRef<{ id: Graphic; remainingMs: number } | null>(null);
  const showGraphic = (g: Graphic | null, seconds?: number) => {
    // The mirror owns the frame: a graphic asked for now (local tile,
    // remote scorer, end-of-over) must not queue up and pop over the
    // picture when the mirror stops, nor whoosh over its sound.
    if (g && mirrorRef.current) return;
    if (graphicTimer.current) clearTimeout(graphicTimer.current);
    graphicTimer.current = null;
    graphicPaused.current = null;
    setGraphic(g);
    if (g && seconds) {
      if (replayState) {
        // Pause here, not only in the effect below: re-showing the SAME
        // graphic timed (long-press again) changed neither replayState
        // nor graphic, so that effect never re-ran and the timer expired
        // unseen behind the replay.
        graphicPaused.current = { id: g, remainingMs: seconds * 1000 };
        return;
      }
      graphicDeadline.current = Date.now() + seconds * 1000;
      graphicTimer.current = setTimeout(() => {
        graphicTimer.current = null;
        setGraphic(null);
      }, seconds * 1000);
    }
  };
  // A timed graphic (end-of-over 6 s, long-press 10 s) is held back from
  // the stream while a replay prepares/plays — but its timer kept running,
  // so it expired unseen behind the replay and never showed at all. Pause
  // the countdown for the replay and resume what was left after it. A
  // graphic picked meanwhile (showGraphic clears the paused entry, and the
  // id check below) is never stomped by the resume.
  useEffect(() => {
    if (replayState) {
      if (graphicTimer.current && graphic) {
        clearTimeout(graphicTimer.current);
        graphicTimer.current = null;
        graphicPaused.current = { id: graphic, remainingMs: Math.max(0, graphicDeadline.current - Date.now()) };
      }
      return;
    }
    const paused = graphicPaused.current;
    if (!paused) return;
    graphicPaused.current = null;
    if (graphic !== paused.id) return;
    if (paused.remainingMs <= 0) {
      setGraphic(null);
      return;
    }
    graphicDeadline.current = Date.now() + paused.remainingMs;
    graphicTimer.current = setTimeout(() => {
      graphicTimer.current = null;
      setGraphic(null);
    }, paused.remainingMs);
  }, [replayState, graphic]);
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
  const localCameraMatch = granted && !remote && match.team?.ownerRole === 'both' ? match.setup.id : null;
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
            setLocalCamId(id);
            setLocalCameraFeed(localCameraMatch, id, ip);
            // Keep Camera 1 fresh: the owner re-announces it every 20 s, like a
            // remote camera does, so it is never pruned as stale while this screen
            // is open — otherwise a re-announcing Camera 2 could be promoted to
            // Camera 1 by mistake. When the screen closes the timer stops and the
            // entry goes stale on its own, as it should.
            timer = setInterval(() => setLocalCameraFeed(localCameraMatch, id, ip), 20_000);
          }).catch(() => undefined);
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
      if (!alive) return;
      if (ip) setLanIp(ip);
      // No LAN address (different internet): still announce — the
      // owner assigns Camera 2 and the picture comes over WebRTC.
      await announceCamera?.(ip ?? '').catch(() => undefined);
    };
    void announce();
    timer = setInterval(() => void announce(), 20_000);
    return () => {
      alive = false;
      if (timer) clearInterval(timer);
    };
  }, [remote, remoteCameraId, lanIp, announceCamera]);
  // Camera 2 over the internet: WebRTC signalling through MQTT, locked
  // with the join secret. Both camera phones open it — Camera 2 offers,
  // Camera 1 answers; the video itself flows phone to phone. Guarded:
  // a signalling failure must never crash the camera screen (the
  // Camera 2 tap exit, FAISAL 2026-12-15).
  const signalLiveCode = remote ? parseJoinCode(remote.code)?.liveCode ?? null : match.liveCode ?? null;
  const signalSecret = remote ? parseJoinCode(remote.code)?.secret ?? null : match.team?.secret ?? null;
  const signalMe = remote ? remoteCameraId : localCamId;
  // The LAN feed's authentication key (issue 12), from the same join
  // secret that locks the WebRTC signalling: Camera 1 challenges,
  // Camera 2 proves it holds the secret, a stranger on the WiFi is
  // rejected. No secret (second phone off) = no key = no LAN listener,
  // and no legit Camera 2 can exist without the join code anyway.
  const feedAuth = useMemo(
    () => (signalLiveCode && signalSecret ? feedAuthKey(signalLiveCode, signalSecret) : ''),
    [signalLiveCode, signalSecret],
  );
  useEffect(() => {
    if (!signalLiveCode || !signalSecret || !signalMe) return undefined;
    let channel: CameraSignalChannel | null = null;
    try {
      channel = new CameraSignalChannel(signalLiveCode, signalSecret, signalMe, (_from, signal) => {
        try {
          const parsed = JSON.parse(signal) as Record<string, unknown>;
          parsed._n = ++signalNonce.current;
          setFeedSignalIn(JSON.stringify(parsed));
        } catch {
          setFeedSignalIn(signal);
        }
      });
      signalChannel.current = channel;
    } catch {
      channel = null;
    }
    return () => {
      try { channel?.close(); } catch { /* already gone */ }
      if (signalChannel.current === channel) signalChannel.current = null;
    };
  }, [signalLiveCode, signalSecret, signalMe]);
  const sendFeedSignal = useCallback((json: string | undefined) => {
    if (!json) return;
    try { signalChannel.current?.send(json); } catch { /* retry comes with the next signal */ }
  }, []);
  // Each local-control delivery is a new command; applying it (replay, graphic, ad, slate,
  // ticker) is intentional sync of external state, once per delivery.
  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    if (!localCameraMatch || !localControl) return;
    if (localControl.replayStopAt) stopReplay();
    if (localControl.replayAt) {
      if (localControl.replayBall != null) askReplayBall(localControl.replayBall, true);
      else askReplay(true);
    }
    if (localControl.graphic !== undefined) showGraphic(localControl.graphic as Graphic | null, localControl.graphicSeconds);
    if (localControl.adPick && !mirrorRef.current) {
      if (localControl.adPick.id) setBreakSlate(false);
      setActiveBroadcastAd(localControl.adPick.id);
    }
    if (localControl.breakSlate !== undefined && !mirrorRef.current) {
      if (localControl.breakSlate) setActiveBroadcastAd(null);
      setBreakSlate(localControl.breakSlate);
    }
    if (localControl.ticker && !mirrorRef.current) {
      const { on, text, pos } = localControl.ticker;
      // An edge command (Top/Bottom) also clears any dragged spot: the edge wins.
      setTicker({ tickerOn: on, tickerText: text, tickerPos: pos, tickerSpot: null });
    }
    if (localControl.sponsorBug && !mirrorRef.current) {
      const bug = localControl.sponsorBug;
      if (bug.id === null || adsState.ads.some((ad) => ad.id === bug.id && ad.kind === 'image')) {
        setSponsorBug({ adId: bug.id, corner: bug.corner });
      }
    }
    if (localControl.graphicSounds !== undefined) setGraphicSoundsOn(localControl.graphicSounds);
    if (localControl.endOfOver !== undefined) setEndOfOverGraphic(localControl.endOfOver);
    if (localControl.breakHighlights !== undefined) setBreakHighlights(localControl.breakHighlights);
    if (localControl.tickerScores !== undefined) setTickerScores(localControl.tickerScores);
    if (localControl.angle) switchAngle(localControl.angle);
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
    if (remote?.feederOnly || cam.feed?.role === 'second') {
      // Camera 2 exclusion at the receiving end too: a plain order (no
      // cameras announced yet) reaches every helper, and the tailored
      // feeder order still carries graphic/slate/switch state. None of
      // it is this phone's to apply — it only feeds its picture, and
      // applying it leaked the owner's switches into this phone's own
      // persisted broadcast settings. The replay nonce is still marked
      // seen, so a later promotion to Camera 1 cannot fire it stale.
      if (replayAt > lastRemoteReplay.current) {
        lastRemoteReplay.current = replayAt;
        remoteReplaySeen.set(match.setup.id, replayAt);
      }
      clearSuggest();
      return;
    }
    if (replayAt > lastRemoteReplay.current) {
      lastRemoteReplay.current = replayAt;
      remoteReplaySeen.set(match.setup.id, replayAt);
      if (remoteReplayFresh(replayAt, Date.now())) {
        if (replayAt === cam.replayStopAt) stopReplay();
        else if (cam.replayBall != null) askReplayBall(cam.replayBall, true);
        else askReplay(true);
      }
    }
    if (cam.adPick && cam.adPick.at > lastRemoteAd.current) {
      if (cam.adPick.id === null || adsState.ads.some((ad) => ad.id === cam.adPick?.id)) {
        lastRemoteAd.current = cam.adPick.at;
        if (!mirrorRef.current) {
          if (cam.adPick.id) setBreakSlate(false);
          setActiveBroadcastAd(cam.adPick.id);
        }
      }
    }
    // A heartbeat or ticker update repeats the last graphic. Do not bring it
    // back after the operator has closed it directly on the camera.
    if (cam.graphic !== undefined && (!cam.graphicAt || cam.graphicAt > lastRemoteGraphic.current)) {
      if (cam.graphicAt) lastRemoteGraphic.current = cam.graphicAt;
      // Through showGraphic, not setGraphic: a timed graphic's pending
      // timer (or its replay-paused entry) must not clear this pick early.
      showGraphic(cam.graphic === 'scorecard' ? 'card' : (cam.graphic as Graphic | null), cam.graphicSeconds);
    }
    if (cam.breakSlate !== undefined && !mirrorRef.current) {
      setBreakSlate(cam.breakSlate);
    }
    if (cam.ticker && !mirrorRef.current) {
      setTicker({ tickerOn: cam.ticker.on, tickerText: cam.ticker.text, tickerPos: cam.ticker.pos, tickerSpot: null });
    }
    if (cam.sponsorBug && !mirrorRef.current) {
      const bug = cam.sponsorBug;
      if (bug.id === null || adsState.ads.some((ad) => ad.id === bug.id && ad.kind === 'image')) {
        setSponsorBug({ adId: bug.id, corner: bug.corner });
      }
    }
    if (cam.graphicSounds !== undefined) setGraphicSoundsOn(cam.graphicSounds);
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
  // Synchronous twin of `preparing`: state updates land after render, so a fast
  // double-tap on LIVE used to pass the state check twice and create TWO
  // YouTube broadcasts, orphaning the first.
  const preparingRef = useRef(false);
  // Same lesson for the paths preparingRef does not cover: the no-Pro
  // branch pushes the Pro screen before any guard, and the remote path
  // only sets state — a fast double-tap pushed Pro twice / sent the
  // go-live order twice.
  // Mount absorb (36C): stamped 600 ms back so the 1 s claim still
  // eats the first 400 ms — the Open-camera double tap must not go live.
  const lastGoLiveTap = useRef(Number.POSITIVE_INFINITY); // until the mount stamp below (37C: 0 read as long ago)
  // 38C: Infinity is truthy, so 37C's `if (!current)` never stamped and
  // now - Infinity stayed inside the claim forever — Go live was dead.
  useEffect(() => { if (!Number.isFinite(lastGoLiveTap.current)) lastGoLiveTap.current = Date.now() - 600; }, []);
  // The YouTube thumbnail (match poster, landscape): drawn off-screen only
  // while a fresh account live is being prepared, captured once, then
  // unmounted — it must never sit in the tree costing layout/heat all match.
  const thumbRef = useRef<ComponentRef<typeof View> | null>(null);
  const [thumbMounted, setThumbMounted] = useState(false);
  const sessions = useRef<LiveSession[]>([]);
  // Sessions whose end failed (or a previous live found still running after an
  // app restart): kept so the warning's retry button can end them for real.
  const endRetry = useRef<LiveSession[]>([]);
  const [endFailed, setEndFailed] = useState(false);
  // Which platform(s) the warning/button are about, so a Facebook failure is
  // never labelled (or sent to) YouTube.
  const [endFailedPlatforms, setEndFailedPlatforms] = useState<LivePlatform[]>([]);
  const [streaming, setStreaming] = useState(false);
  const minimizePending = useRef(false);
  const backgroundLive = useRef(false);
  useEffect(() => {
    backgroundLive.current = Platform.OS === 'android' && streaming;
  }, [streaming]);
  const minimizeRef = useRef(() => {});
  useEffect(() => {
    minimizeRef.current = () => {
      if (minimizePending.current || !claimBack()) return;
      minimizePending.current = true;
      void minimizeLive().then((moved) => {
        minimizePending.current = false;
        if (!moved && backgroundLive.current) {
          setMessage('Background live ready nahi hai. App khuli rakhein aur dobara koshish karen.');
        }
      });
    };
  }, []);
  // Facebook live comments over the picture, the same glass panel as YouTube's
  // (FAISAL): camera phone only, app UI only — never in the overlay capture, so
  // Facebook viewers never see it. It rides the connected Facebook account: the
  // live this screen made through the account, or — when the live went out by
  // stream key — the live currently running on the connected Page/profile. A
  // stream key alone carries no token and names no video, so with no account
  // connected the panel says exactly that instead of pretending. On a joined
  // camera phone the same panel is fed by relay through the owner's phone
  // (useRelayedFacebookChat): the account and its token stay there.
  const [fbPrefs, setFbPrefs] = useState<FbChatPrefs>({ on: false, opacity: 70 });
  useEffect(() => {
    let live = true;
    void loadFbChatPrefs().then((p) => {
      if (live) setFbPrefs(p);
    });
    return () => {
      live = false;
    };
  }, []);
  const [fbLive, setFbLive] = useState<{ id: string; targetId?: string } | null>(null);
  const [fbTargets, setFbTargets] = useState<FbTarget[] | null>(null);
  useEffect(() => {
    // A joined camera phone has no account of its own in this: its chat is
    // relayed by the owner, so its saved targets are never even loaded.
    if (!fbPrefs.on || remote) return;
    let live = true;
    const load = () => {
      void facebookSaved().then((list) => {
        if (live) setFbTargets(list);
      });
    };
    load();
    // The Facebook sign-in is short-lived and expires mid-innings; when the
    // scorer reconnects it in Live setup, pick the fresh token up on its own
    // (the chat poller restarts on the new token) instead of demanding
    // sign-in again and again while the live runs fine (FAISAL, 2026-12-18).
    const timer = setInterval(load, 30_000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [fbPrefs.on, streaming, remote]);
  const fbTarget = resolveFbChatTarget({
    savedTargetId: fbLive?.targetId,
    planFacebook: plan?.facebook,
    planTargetId: plan?.fbTargetId,
    targets: fbTargets ?? [],
  });
  const fbChatBlocked = remote
    ? remote.feederOnly || !remote.fbChat
      ? 'Facebook chat shows on the phone that started the live — that phone holds the account.'
      : null
    : plan?.facebook === 'off'
      ? 'Facebook is off in the live destination. Turn Facebook on and its comments can show here.'
      : fbTargets !== null && !fbTarget
        ? plan?.facebook === 'key'
          ? 'Facebook chat stream key se nahi chalta — key se comments nahi parhe ja sakte. Facebook account connect karen (Live setup mein), phir key wali live ke comments bhi yahan dikhenge.'
          : 'Facebook account connect karen aur Page/profile chunein (Live setup mein) — phir comments yahan dikhenge.'
        : null;
  const localFbChat = useFacebookChat({
    // With no account-made live id, discovery waits until this screen is actually
    // streaming, so the panel never attaches to some other live on the Page.
    enabled: !remote && fbPrefs.on && !fbChatBlocked && (!!fbLive || streaming),
    target: fbTarget,
    liveId: fbLive?.id ?? null,
  });
  // Joined camera phone: comments relayed from the owner's phone. The owner
  // gates discovery on its own live state, so this side may ask as soon as
  // the panel is on — before the live it answers "waiting", never another
  // live's comments.
  const relayedFbChat = useRelayedFacebookChat({
    enabled: !!remote && fbPrefs.on && !fbChatBlocked,
    transport: remote?.fbChat ?? null,
  });
  const fbChat = remote ? relayedFbChat : localFbChat;
  const applyFbPrefs = (next: FbChatPrefs) => {
    setFbPrefs(next);
    void saveFbChatPrefs(next);
  };
  const [resumeBreak, setResumeBreak] = useState(false);
  const connectedOnce = useRef(false);
  const [facing, setFacing] = useState<'back' | 'front'>('back');
  // Back-lens choice (FAISAL, 2026-12-14): his main camera is broken, the
  // ultra-wide works. Persisted on this phone. The Ultra Wide tool is ALWAYS
  // on the left rail (FAISAL, 2026-12-14 evening): gating it on native lens
  // detection hid it exactly on the phone that needed it, because detection
  // itself was what failed there. Native tries every other back lens.
  const [cameraLens, setCameraLens] = useState<'main' | 'ultrawide'>('main');
  useEffect(() => {
    let live = true;
    void import('@react-native-async-storage/async-storage').then(async (m) => {
      const v = await m.default.getItem('cwm:cameraLens').catch(() => null);
      if (live && v === 'ultrawide') setCameraLens('ultrawide');
    }).catch(() => undefined);
    return () => { live = false; };
  }, []);
  const toggleLens = () => {
    const next = cameraLens === 'ultrawide' ? 'main' : 'ultrawide';
    setCameraLens(next);
    void import('@react-native-async-storage/async-storage')
      .then((m) => m.default.setItem('cwm:cameraLens', next))
      .catch(() => undefined);
  };
  // Pinch zoom remembered for the whole match, separately per camera (FAISAL:
  // opening the front camera, or the camera going off and on, zoomed back
  // out). The native camera resets to 1× whenever it stops or switches, so
  // this screen owns the levels — loaded from storage for this match, passed
  // to the native view to restore on every start/flip, and updated from each
  // pinch report. The ref is the live copy: a pinch fires per finger-move,
  // and re-rendering the whole studio for every move would stutter the very
  // gesture being reported, so state (which a remounted native view reads
  // its prop from) and the save sync once the pinch settles.
  const [zoom, setZoomState] = useState<CameraZoom>(DEFAULT_CAMERA_ZOOM);
  const zoomRef = useRef<CameraZoom>(DEFAULT_CAMERA_ZOOM);
  const zoomLoadedRef = useRef(false);
  const zoomPinchedRef = useRef<Partial<CameraZoom>>({});
  const zoomSaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const zoomJson = useMemo(() => JSON.stringify(zoom), [zoom]);
  useEffect(() => {
    let live = true;
    void loadCameraZoom(match.setup.id).then((stored) => {
      if (!live) return;
      // A pinch that landed before the load finished wins for its camera.
      const merged = mergeCameraZoom(stored, zoomPinchedRef.current);
      zoomLoadedRef.current = true;
      zoomRef.current = merged;
      setZoomState(merged);
      if (Object.keys(zoomPinchedRef.current).length) void saveCameraZoom(match.setup.id, merged);
    });
    return () => {
      live = false;
    };
  }, [match.setup.id]);
  useEffect(
    () => () => {
      // Leaving the studio inside the debounce window must not lose the last
      // pinch: reopening the camera in this match restores from storage.
      if (zoomSaveTimer.current) {
        clearTimeout(zoomSaveTimer.current);
        zoomSaveTimer.current = null;
        if (zoomLoadedRef.current) void saveCameraZoom(match.setup.id, zoomRef.current);
      }
    },
    [match.setup.id],
  );
  const onZoomEvent = (nativeEvent: { zoom: number; facing: CameraFacing }) => {
    const next = withCameraZoom(zoomRef.current, nativeEvent.facing, nativeEvent.zoom);
    if (next === zoomRef.current) return;
    zoomRef.current = next;
    if (!zoomLoadedRef.current) {
      zoomPinchedRef.current = { ...zoomPinchedRef.current, [nativeEvent.facing]: next[nativeEvent.facing] };
      return;
    }
    if (zoomSaveTimer.current) clearTimeout(zoomSaveTimer.current);
    zoomSaveTimer.current = setTimeout(() => {
      zoomSaveTimer.current = null;
      setZoomState(zoomRef.current);
      void saveCameraZoom(match.setup.id, zoomRef.current);
    }, 350);
  };
  const [scoring, setScoring] = useState(false);
  const [dest, setDest] = useState<Record<Dest, DestState>>({ youtube: 'off', facebook: 'off' });
  const streamStates = useRef<Record<Dest, DestState>>({ youtube: 'off', facebook: 'off' });
  // Android hardware back (47C, the 42C-46C residual, scoped to this
  // screen): it bypassed every guard the in-screen Back tool has — it
  // popped the camera mid-prepare (the broadcast finished creating
  // into a screen already gone), popped it whole instead of closing
  // the Adjust panel / scoring split sitting on top, and never took
  // the app-wide claim, so a fast second press popped the screen
  // underneath too. Registered only while this screen is FOCUSED:
  // Pro/Edit/Videos pushed over the camera blur it, the handler comes
  // off, and their hardware back pops them as before — a plain
  // mount-lifetime BackHandler would have fired under them. The
  // Modal sheets/dialogs (graphics, settings, resume/stop/where
  // asks, the scoring wicket/extra sheets) already own Android back
  // through onRequestClose, busy locks included, so this handler
  // normally never fires while one is up; if it does (a closing
  // animation), it consumes the press rather than popping the camera
  // under the dialog. During Android streaming keep the route mounted.
  useFocusEffect(
    useCallback(() => {
      // 50C: note ownership for this handler's exact lifetime, so the
      // root handler falls through to it on ANY route — a joining
      // phone mounts this studio inline on /remote/[code], where the
      // root's pathname exemption never applied and its tick-later
      // re-registration after a push/pop landed on top of this one.
      const offOwner = pushCameraBackOwner();
      const sub = BackHandler.addEventListener('hardwareBackPress', () => {
        if (graphicsOpen || settings || resumeAsk || stopAsk || whereOpen || designOpen) return true;
        if (adjustOpen) { markBack(); setAdjustOpen(false); return true; }
        if (scoring) { markBack(); setScoring(false); return true; }
        if (preparingRef.current) {
          setMessage('Live is starting — please wait a moment.');
          return true;
        }
        if (backgroundLive.current) {
          minimizeRef.current();
          return true;
        }
        // Nothing behind this screen (deep link): let the system
        // default run instead of trapping the operator here.
        if (!router.canGoBack()) return false;
        if (!claimBack()) return true;
        router.back();
        return true;
      });
      return () => {
        offOwner();
        sub.remove();
      };
    }, [adjustOpen, scoring, graphicsOpen, settings, resumeAsk, stopAsk, whereOpen, designOpen]),
  );
  // FAISAL, 2026-12-20: no big error card on the camera screen. Every
  // message is a small pill that removes itself; the full wording goes
  // to this match's error log file (camera Settings -> Match error log).
  // While the resume dialog is open the message is its body text, so
  // the pill waits — the timer starts when the dialog closes.
  useEffect(() => {
    if (!message) return;
    const notice = cameraNotice(message);
    logMatchNotice(match.setup.id, match.setup.title, notice.kind, message);
    if (resumeAsk) return;
    const shown = message;
    const t = setTimeout(() => setMessage((cur) => (cur === shown ? null : cur)), notice.ms);
    return () => clearTimeout(t);
  }, [message, resumeAsk, match.setup.id, match.setup.title]);
  useEffect(() => {
    if (lastFailure) logMatchNotice(match.setup.id, match.setup.title, 'error', lastFailure);
  }, [lastFailure, match.setup.id, match.setup.title]);
  const [logCount, setLogCount] = useState<number | null>(null);
  useEffect(() => {
    if (settings) void loadMatchLog(match.setup.id).then((entries) => setLogCount(entries.length));
  }, [settings, match.setup.id]);
  // Replay preparing watchdog: native times every stage and retries/falls
  // back on its own (a queued ask behind a playing replay, a re-cut), so
  // this is only the last resort if no event ever arrives — long enough
  // not to declare failure over a replay that is still honestly preparing.
  useEffect(() => {
    if (replayState !== 'preparing') return;
    const t = setTimeout(() => {
      setReplayState(null);
      // If the stuck ask was the break reel, its playing flag must clear
      // too (as on a native failure): left set, the cycle returned
      // early forever and the slate sat out the whole break.
      if (breakHl.current.playing) {
        breakHl.current.playing = false;
        breakHl.current.fails += 1;
        if (breakHl.current.fails >= 2) breakHl.current.dead = true;
      }
      setLastFailure('Replay did not play. The replay took too long to prepare — tap Replay again.');
    }, 90000);
    return () => clearTimeout(t);
  }, [replayState]);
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
  // The measured board box in the captured picture (stream units): the
  // native lane rides it so the truck drives on the drawn board.
  const [boardBox, setBoardBox] = useState<BoardBox | null>(null);
  const onBoardBox = useCallback((box: BoardBox) => {
    setBoardBox((prev) =>
      prev && Math.abs(prev.x - box.x) < 1 && Math.abs(prev.y - box.y) < 1 && Math.abs(prev.w - box.w) < 1 && Math.abs(prev.h - box.h) < 1 ? prev : box,
    );
  }, []);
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
  const mic = !mirror && audioGranted && (plan?.mic ?? true);
  const quality = plan?.quality ?? 1080;
  const fps = planFps(plan);
  // Storage guard: the sole clean recording writes at the plan's quality
  // (≈2.0 GB/h at 1080p). Free space is read on entry and re-read every
  // 30 s. Issue 39: warning alone let the disk fill mid-match and the
  // recording/replay failed where it stood — now recording stops
  // itself with a reserve still free (live keeps going, pieces stay
  // whole) and resumes when real headroom returns.
  const recordOnly = !finished && !secondCameraPhone && recordOn && (!!remote || pro.active);
  const replayFeedback:ReplayFeedback = replayState ?? (!recordOn?'off':!recordOnly?'locked':recFailed||lastFailure?'failed':endedReplay?'ended':buffering?'recording':'starting');
  useEffect(()=>{
    if(remote)return;
    localReplay.set(match.setup.id,replayFeedback);
    return ()=>{localReplay.delete(match.setup.id);};
  },[remote,match.setup.id,replayFeedback]);
  useEffect(() => {
    if (!granted || secondCameraPhone) return;
    const catalog: CameraAdCatalog = {
      mirroring: !!mirror,
      angle,
      secondConnected: feedState === 'connected',
      graphic,
      graphicSounds: adsState.graphicSoundsOn,
      ticker: { on: adsState.tickerOn, text: adsState.tickerText, pos: adsState.tickerPos },
      sponsorBug: { id: adsState.sponsorBugAdId, corner: adsState.sponsorBugCorner },
      replayFeedback,
      ads: adsState.ads.slice(0, 50).map(({ id, name, kind }) => ({ id, name: name.slice(0, 96), kind })),
      active: adsState.activeAdId,
      breakSlate: adsState.breakSlate,
      endOfOver: adsState.endOfOverGraphic,
      breakHighlights: adsState.breakHighlights,
      tickerScores: adsState.tickerScores,
      pointsTable: !!tournament,
    };
    if (!reportAds) {
      if (!localCameraMatch) return;
      localDisplay.set(localCameraMatch, catalog);
      return () => { if (localDisplay.get(localCameraMatch) === catalog) localDisplay.delete(localCameraMatch); };
    }
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const publish = async () => {
      const ok = await reportAds(catalog).catch(() => false);
      if (!cancelled && !ok) timer = setTimeout(() => void publish(), 5000);
    };
    void publish();
    // Heartbeat: this catalog is also the owner's proof a camera screen
    // is open (a lone camera on mobile data never announces for two
    // angles). Without the repeat, replay presence went stale minutes
    // into the match and every remote replay was refused.
    const heartbeat = setInterval(() => void publish(), 20_000);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      clearInterval(heartbeat);
    };
  }, [granted, mirror, angle, feedState, localCameraMatch, secondCameraPhone, graphic, adsState.graphicSoundsOn, adsState.tickerOn, adsState.tickerText, adsState.tickerPos, adsState.sponsorBugAdId, adsState.sponsorBugCorner, replayFeedback, reportAds, adsState.ads, adsState.activeAdId, adsState.breakSlate, adsState.endOfOverGraphic, adsState.breakHighlights, adsState.tickerScores, tournament]);
  const willRecord = recordOnly;
  // Polled whenever recording is intended (not only while writing):
  // after a storage stop the resume check needs fresh readings too.
  const freeBytes = useFreeSpace(willRecord);
  const guardLevel = willRecord ? storageLevel(freeBytes) : 'ok';
  const guardMinutes = freeBytes != null ? recordingMinutesLeft(freeBytes, recordingBytesPerHour(quality)) : 0;
  const [storageStopped, setStorageStopped] = useState(false);
  const storageStoppedRef = useRef(false);
  useEffect(() => {
    if (!willRecord) return;
    const action = storageAction(freeBytes, quality, storageStoppedRef.current);
    if (action === 'stop' && !storageStoppedRef.current) {
      storageStoppedRef.current = true;
      setStorageStopped(true);
      setMessage('Storage bharne wala hai — Recording band kar di hai taake live na ruke. Videos se purani recordings delete karen, jagah bante hi recording khud dobara shuru ho jayegi.');
    } else if (action === 'record' && storageStoppedRef.current) {
      storageStoppedRef.current = false;
      setStorageStopped(false);
      setMessage('Jagah ban gayi hai — recording dobara shuru ho gayi hai.');
    }
  }, [freeBytes, quality, willRecord]);
  const effectiveRecord = recordOnly && !storageStopped;
  // Live viewer count (YouTube broadcasts only): read every 15 s while
  // streaming, and quietly — Facebook has no such number here, a broadcast
  // that is not live yet has none. YouTube omits concurrentViewers on some
  // reads even mid-live, so a missing number keeps the last known count
  // instead of making the pill vanish; it clears when the stream stops.
  // Nothing in this path may disturb the stream, so every failure is swallowed.
  const [viewers, setViewers] = useState<number | null>(null);
  const ytBroadcastId = ytBroadcast?.id ?? null;
  const joinedCamera = !!remote;
  const youtubeRequested = streaming && !!liveUrls[0];
  // One status rule for the main pill, platform chip, split/portrait camera
  // surfaces and live clock (FAISAL's every-surface rule): stream-key and
  // joined-camera lives have no broadcast id to probe, and a pending/failed
  // account-status read is still RTMP sending — neither is an
  // "unverified" error. Only definite starting/no-input/poor/ended states
  // stop the UI treating YouTube as live.
  const youtubeUi = { nativeLive: youtubeRequested && dest.youtube === 'live', broadcastId: ytBroadcastId, ingest };
  const youtubeConfirmed = youtubeUiLive(youtubeUi);
  const youtubeLabel = youtubeStatusLabel(youtubeUi);
  useEffect(() => {
    if (!streaming) return;
    let stop = false;
    const tick = async () => {
      const id = ytBroadcastId ?? sessions.current.find((s) => s.platform === 'youtube' && s.id)?.id;
      if (!id) return;
      try {
        const n = await youTubeViewers(id, await youTubeToken());
        if (!stop) setViewers(n);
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
  }, [streaming, ytBroadcastId, transportId]);

  const changePlan = (patch: Partial<LivePlan>) => {
    if (!plan) return;
    if (mirror && patch.mic) { setMessage('Mirror mein sirf source ki audio chalegi.'); return; }
    if (patch.mic && !audioGranted) {
      setMessage('Microphone access is off. Enable it in Android Settings, then reopen the camera.');
      return;
    }
    const prev = plan;
    const next = { ...plan, ...patch };
    setPlan(next);
    // A failed save used to leave the toggle showing the new choice (e.g.
    // Instant replay on) while the stored plan kept the old one — the next
    // open silently reverted it. Put the old choice back and say why.
    void savePlan(next).catch(() => {
      setPlan(prev);
      setMessage('Setting save nahi hui — dobara try karen.');
    });
  };

  // The screen locks sideways; the stream is prepared again once it has turned.
  useEffect(() => {
    if (Platform.OS === 'web') return;
    void ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.LANDSCAPE).catch(() => undefined);
  }, [way]);
  // Immersive camera (FAISAL, 2026-12-20): on phones with navigation
  // BUTTONS the system bar sat over the side rails (LIVE/Replay under
  // it). While this screen is focused both system bars hide, MX Player
  // style — a swipe from the edge where they live brings them back for
  // a moment, then they hide themselves. Leaving the camera (another
  // screen pushed over it, or closing it) restores them; coming back
  // re-hides. Sheets/modals inside the camera keep immersive on.
  useFocusEffect(
    useCallback(() => {
      if (Platform.OS !== 'android') return undefined;
      void setImmersiveMode(true);
      return () => {
        void setImmersiveMode(false);
      };
    }, []),
  );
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
    // A remounted native view gets its zoom only from the prop: flush the
    // latest pinch into state first, or the reopened camera starts at the
    // last settled level instead of the framing on screen a moment ago.
    setZoomState(zoomRef.current);
    setPreviewOk(false);
    setBuffering(false);
    setRecording(false);
    setReplayAsk('');
    // The remounted native view has no replay player: without this a
    // restart mid-replay (foreground return, preview watchdog, Settings)
    // left replayState stuck at playing/preparing — Skip forever, the
    // timed graphic paused forever, the break cycle dead. If the ask
    // replays on mount, its native event sets the state again honestly.
    setReplayState(null);
    breakHl.current.playing = false;
    setCamKey((k) => k + 1);
  }, []);
  // RootEncoder disconnect clears the per-client AVC headers asynchronously.
  // Record-only keeps the encoder running and a subsequent start requests
  // just an IDR. A fresh view owns new clients AND a fresh codec configuration.
  const beginTransport = useCallback((urls: [string, string]) => {
    if (usedTransport.current) restartCamera();
    usedTransport.current = true;
    ingestEpoch.current++;
    setIngest('checking');
    setViewers(null);
    setTransportId(n => n + 1);
    setLiveUrls(urls);
    updateDestinations(connectingDestinations(urls));
    setStreaming(true);
  }, [restartCamera]);

  useEffect(() => {
    if (!youtubeRequested || !ytBroadcastId || joinedCamera) return;
    let closed = false;
    let pending = false;
    let misses = 0;
    let recovered = false;
    let warned = false;
    let confirmedLive = false;
    let ended = false;
    let controller: AbortController | undefined;
    const started = Date.now();
    const tick = async () => {
      if (closed || pending || ended) return;
      const epoch = ingestEpoch.current;
      pending = true;
      const probe = new AbortController();
      controller = probe;
      let timeout: ReturnType<typeof setTimeout> | undefined;
      try {
        const checked = await Promise.race([
          probeYouTube(ytBroadcastId, youTubeToken, probe.signal),
          new Promise<Ingest>(resolve => {
            timeout = setTimeout(() => { probe.abort(); resolve('unknown'); }, 10000);
          }),
        ]);
        if (closed || epoch !== ingestEpoch.current) return;
        setIngest((previous) => mergeIngest(previous, checked));
        if (checked === 'live') { confirmedLive = true; warned = false; }
        if (checked === 'waiting' || checked === 'inactive' || checked === 'bad' || checked === 'ended') confirmedLive = false;
        if (checked === 'ended') {
          ended = true;
          setMessage('YouTube ended this broadcast. Stop and start a new live. Check YouTube Studio.');
          return;
        }
        misses = checked === 'inactive' ? misses + 1 : 0;
        if (checked === 'live') recovered = false;
        // A pending/failed status read (unknown/checking) is not a live
        // error and must not warn over a normal sending broadcast. Warn
        // only on a definite YouTube state, and never after this broadcast
        // was already confirmed live unless that definite state replaced it.
        if (!warned && !confirmedLive && Date.now() - started > 45000 &&
            (checked === 'waiting' || checked === 'inactive' || checked === 'bad')) {
          warned = true;
          setMessage(ingestLabel[checked] + ' · Check this broadcast in YouTube Studio before continuing. ID ' + ytBroadcastId);
        }
        // Allow auto-start to settle. Never rebuild on a quota/network error
        // or interrupt a parallel Facebook broadcast to fix YouTube.
        if (misses >= 2 && Date.now() - started >= 30000 && !recovered &&
            !liveUrls[1] && streamStates.current.youtube === 'live' && AppState.currentState === 'active') {
          recovered = true;
          ingestEpoch.current++;
          setIngest('checking');
          setMessage('YouTube is not receiving video. Reconnecting to the same broadcast…');
          updateDestinations(connectingDestinations(liveUrls));
          restartCamera();
        }
      } catch {
        if (!closed && epoch === ingestEpoch.current) {
          setIngest((previous) => mergeIngest(previous, 'unknown'));
          misses = 0;
        }
      } finally {
        clearTimeout(timeout);
        pending = false;
        if (!closed && epoch !== ingestEpoch.current && AppState.currentState === 'active') void tick();
      }
    };
    void tick();
    const timer = setInterval(() => void tick(), 15000);
    const sub = AppState.addEventListener('change', state => {
      if (state === 'active' && !ended) {
        ingestEpoch.current++;
        controller?.abort();
        setIngest((previous) => mergeIngest(previous, 'checking'));
        void tick();
      }
    });
    return () => { closed = true; clearInterval(timer); controller?.abort(); sub.remove(); };
  }, [youtubeRequested, ytBroadcastId, transportId, liveUrls, restartCamera, joinedCamera]);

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
      if (s === 'background') {
        const ads = getBroadcastAds();
        if (ads.ads.some(ad => ad.id === ads.activeAdId && ad.kind === 'video')) setActiveBroadcastAd(null);
      }
      // Mirror on: never remount the native view on return. The
      // remount created a second camera + mirror decoder while the
      // old ones were still tearing down — crash coming back from
      // WhatsApp (2026-12-16). Native suspends the mirror decoder
      // when the surface dies and resumes it on the fresh surface.
      if (s === 'active' && !streaming && !mirrorRef.current) {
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
  // Each event's record as last seen, so an edit-ball change can be
  // spotted even when the delivery count does not move. Full records,
  // not balls only: an edit that inserts/removes the batter event must
  // align by record, or every later ball looks changed and an old
  // moment is resurrected with a fresh prompt.
  const prevBallSig = useRef<string[]>([]);
  useEffect(() => {
    const jump = count - seen.current;
    const forward = jump > 0;
    const ballSig = match.events.map((e) => JSON.stringify(e));
    const prevSig = prevBallSig.current;
    prevBallSig.current = ballSig;
    // Records that are genuinely new/edited — never balls that merely
    // shifted behind an inserted/removed batter event, and correct
    // even when an edit and the next ball land in one snapshot (a
    // reconnecting camera's retained update), where the diff's changed
    // region runs to the end of the match.
    const changed = prevSig.length ? changedEventIndices(prevSig, ballSig) : [];
    // Speed epoch (issue 17): undo (the list shrank) or any existing
    // record changing content — edit-ball, an inserted/removed batter
    // event — invalidates every queued speed identity, even an
    // identical-content rescore after undo. Appended balls/picks and
    // speed-only edits (our own attach) do not.
    if (prevSig.length) {
      const stripSpeedSig = (sig: string | undefined) => {
        try { const o = JSON.parse(sig ?? '{}') as Record<string, unknown>; delete o.speedKmh; return JSON.stringify(o); }
        catch { return sig ?? ''; }
      };
      const contentChanged = changed.some((idx) => idx < prevSig.length && stripSpeedSig(prevSig[idx]) !== stripSpeedSig(ballSig[idx]));
      if (ballSig.length < prevSig.length || contentChanged) speedEpoch.current++;
    }
    // An edit before the moment that inserted/removed an event shifts
    // the moment with its record; deleting the moment ball itself
    // removes it (the count check below cannot see that when later
    // balls keep the total above the moment's own count).
    if (prevSig.length && lastMoment.current) {
      const shifted = shiftedMomentIndex(prevSig, ballSig, lastMoment.current.eventIndex);
      if (shifted == null) {
        lastMoment.current = null;
        if (suggestTimer.current) clearTimeout(suggestTimer.current);
        suggestTimer.current = null;
        setSuggest(false);
      } else if (shifted !== lastMoment.current.eventIndex) {
        lastMoment.current = { ...lastMoment.current, eventIndex: shifted };
      }
    }
    // Undo took the moment ball itself back (count fell below the moment's
    // own delivery count): the replay must not open with its animation, and
    // its prompt goes with it. Undoing a LATER ball (a dot after the six)
    // used to erase the moment and prompt too, though the six still stands.
    if (lastMoment.current && count < lastMoment.current.count) {
      lastMoment.current = null;
      if (suggestTimer.current) clearTimeout(suggestTimer.current);
      suggestTimer.current = null;
      setSuggest(false);
    } else if (lastMoment.current && (!forward || changed.includes(lastMoment.current.eventIndex))) {
      // The moment ball's record may have changed (edit-ball turned the
      // six into a dot, or a wicket into runs) or the palette with it —
      // however many later balls stand after it, and even when the edit
      // landed in the same snapshot as a new ball (forward). Re-derive
      // at the moment's own event, or the replay opens with an animation
      // for a ball that no longer happened that way. The original time
      // stands.
      const again = replayCardFor(replayEvents(match.setup, match.events.slice(0, lastMoment.current.eventIndex + 1)), model.palette);
      if (!again) {
        lastMoment.current = null;
        if (suggestTimer.current) clearTimeout(suggestTimer.current);
        suggestTimer.current = null;
        setSuggest(false);
      } else {
        lastMoment.current = { ...lastMoment.current, label: again.label, colour: again.colour, accent: again.accent, sub: again.sub, how: again.how ?? '' };
      }
    }
    seen.current = count;
    // Every ball that arrived since the last render, not just the newest:
    // a scorer's six and the dot after it can land in one snapshot, and
    // reading only the last ball lost the moment (and its prompt) and
    // left Replay showing the previous one. The latest moment among the
    // new balls wins, with its own delivery count, so undoing a later
    // ball still keeps it.
    let c: ReturnType<typeof replayCardFor> = null;
    let momentCount = count;
    let eventIndex = -1;
    let momentAt = 0;
    if (prevSig.length && changed.length) {
      // Edit-ball can CREATE a moment (a dot corrected to a six, runs to
      // a wicket): the re-derive above only fixes the old moment, so
      // Replay kept showing that older ball (or nothing) and no prompt
      // ever offered the corrected one. The latest changed ball that
      // now makes a moment, at or after the current moment, becomes the
      // moment — at its ORIGINAL time, not the edit time, so the replay
      // still cuts around the shot. This runs even when a new ball
      // landed in the same snapshot (forward): gating it on !forward
      // lost the corrected moment whenever the scorer edited and the
      // next ball arrived together. A fresher moment among the new
      // balls still wins below.
      const ballEvents = match.events.flatMap((e, i) => (e.type === 'ball' ? [i] : []));
      // Only genuinely changed records: balls after an inserted/removed
      // batter event merely shifted index, they were not edited.
      for (let k = changed.length - 1; k >= 0; k--) {
        const idx = changed[k] as number;
        if (match.events[idx]?.type !== 'ball') continue;
        // A speed-only edit (the background measurement attaching to
        // this ball) is not a new moment: prompting again for the ball
        // the scorer already passed would nag every delivery.
        const stripSpeed = (sig: string | undefined) => {
          try { const o = JSON.parse(sig ?? '{}') as Record<string, unknown>; delete o.speedKmh; return JSON.stringify(o); }
          catch { return sig ?? ''; }
        };
        if (stripSpeed(prevSig[idx]) === stripSpeed(ballSig[idx])) continue;
        if (lastMoment.current && idx < lastMoment.current.eventIndex) break;
        const m = replayCardFor(replayEvents(match.setup, match.events.slice(0, idx + 1)), model.palette);
        if (!m) continue;
        // No original time (a ball bowled before this camera joined,
        // edited into a moment): cutting at the edit time would show
        // whatever is happening now under a SIX/WICKET card. Keep the
        // previous moment instead of offering a wrong replay.
        const at = match.times?.[idx] || localEventTimes.current[idx] || 0;
        if (!at) continue;
        c = m;
        eventIndex = idx;
        momentCount = ballEvents.filter((i) => i <= idx).length;
        momentAt = at;
        break;
      }
    }
    if (forward) {
      const ballEvents = match.events.flatMap((e, i) => (e.type === 'ball' ? [i] : []));
      const fresh = ballEvents.slice(-jump);
      for (let k = 0; k < fresh.length; k++) {
        const idx = fresh[k] as number;
        // Every ball is speed-tracked in the background, boundary or
        // dot (FAISAL, 2026-12-18) — no replay needs to be shown.
        const speedKey = ballSpeedKey(match.setup.id, match.events, idx);
        if (speedKey) enqueueSpeedJob({
          eventIndex: idx,
          at: match.times?.[idx] || Date.now(),
          balls: count - (fresh.length - 1 - k),
          innings: state.innings.length,
          key: speedKey,
          epoch: speedEpoch.current,
          matchId: match.setup.id,
        });
        const m = replayCardFor(replayEvents(match.setup, match.events.slice(0, idx + 1)), model.palette);
        if (m) {
          // A fresh moment supersedes an edit-created one from the scan
          // above: its time is now, not the edited ball's original time
          // (unless the scan already found this same ball, whose exact
          // stored time beats the arrival guess).
          if (eventIndex !== idx) momentAt = 0;
          c = m;
          eventIndex = idx;
          momentCount = count - (fresh.length - 1 - k);
        }
      }
    }
    // Every ball: offer its replay for a few seconds. The target is
    // kept even with Instant replay off / on Camera 2 (the prompt's own
    // gate hides it there): turning replay on, or promotion to Camera 1,
    // must find this moment, not an older one or none.
    // No cleanup return: the timer is the ref's (see suggestTimer), so the
    // next ball / state change cannot cancel it and strand the prompt.
    if (c) {
      lastMoment.current = { at: momentAt || Date.now(), count: momentCount, eventIndex, label: c.label, colour: c.colour, accent: c.accent, sub: c.sub, how: c.how ?? '', speedKey: ballSpeedKey(match.setup.id, match.events, eventIndex) ?? undefined, speedEpoch: speedEpoch.current };
      setSuggest(true);
      if (suggestTimer.current) clearTimeout(suggestTimer.current);
      suggestTimer.current = setTimeout(() => {
        suggestTimer.current = null;
        setSuggest(false);
      }, 12_000);
    }
    return undefined;
    // enqueueSpeedJob is recreated every render by design (refs only);
    // adding it would re-run this effect on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [count, state, model.palette, recordOn, secondCameraPhone, match.events, match.setup, match.times]);

  // Stamp each new ball's arrival on this screen. The owner's own phone
  // has exact times in its store; a joined camera only has these —
  // close enough to cut break highlights around the moment. Aligned by
  // event diff, not by length: an edit that inserts/removes an event
  // mid-match used to shift every later stamp by one ball, so the
  // break reel cut around the wrong delivery for the rest of the match.
  const prevStampSig = useRef<string[]>([]);
  useEffect(() => {
    const sig = match.events.map((e) => JSON.stringify(e));
    // Events already in the match when this screen opened were NOT bowled
    // now: stamping them all with the open time mapped every earlier
    // 4/6/W into the first recording piece, so a camera joining
    // mid-innings cut a break reel of the same opening seconds over and
    // over. They get 0 (moments() skips them — this phone never saw
    // them); only balls arriving after the open get an arrival stamp.
    const stamp = localTimesSeeded.current ? Date.now() : 0;
    localEventTimes.current = alignEventTimes(prevStampSig.current, sig, localEventTimes.current, stamp);
    prevStampSig.current = sig;
    localTimesSeeded.current = true;
  }, [match.events]);

  const camOrder = remote?.cam ?? null;
  // Orders from the owner's phone (go live / stop, stream addresses, notes). Applying each
  // new transport is intentional sync of external state, once per delivery.
  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    if (!camOrder) return;
    // A control-only order (graphic/replay relayed with no live order behind
    // it) carries placeholder urls/live: the control effect above applies it,
    // and the stream must be left exactly as it is.
    if (camOrder.controlOnly) return;
    const transport = JSON.stringify([camOrder.transportAt, camOrder.live, camOrder.urls]);
    if (transport === lastRemoteTransport.current) return;
    lastRemoteTransport.current = transport;
    if (camOrder.note) setMessage(camOrder.note);
    if (camOrder.watch) setWatch(camOrder.watch);
    if (remote?.feederOnly || camOrder.feed?.role === 'second') {
      // Camera 2 never streams: whatever an order says (even a stale plain one
      // retained from before per-camera orders), this phone only feeds.
      setPreparing(false);
      setStreaming(false);
    } else if (camOrder.live && (camOrder.urls[0] || camOrder.urls[1])) {
      setPreparing(false);
      // A new transport stamp can reuse a stream key after a missed Stop.
      // Identical heartbeats were already filtered by lastRemoteTransport.
      beginTransport(camOrder.urls);
    } else if (!camOrder.live) {
      setPreparing(false);
      setResumeBreak(false);
      connectedOnce.current = false;
      setStreaming(false);
    }
  }, [camOrder, streaming, remote?.feederOnly, beginTransport, liveUrls]);
  /* eslint-enable react-hooks/set-state-in-effect */

  useEffect(() => {
    void loadStreamKeys()
      .then(async (k) => {
        setKeys(k);
        setPlan(await loadPlan({ youtube: !!k.youtube.trim(), facebook: !!k.facebook.trim() }));
      })
      .catch(() => {
        // A plan/keys read failure must not leave a dead black screen
        // (or an unhandled rejection on the Camera 2 tap): fall back
        // to an empty plan so the camera still opens.
        void loadPlan({ youtube: false, facebook: false }).then(setPlan).catch(() => undefined);
      });
    if (Platform.OS === 'android') {
      void PermissionsAndroid.requestMultiple([PermissionsAndroid.PERMISSIONS.CAMERA, PermissionsAndroid.PERMISSIONS.RECORD_AUDIO])
        .then((r) => {
          setAudioGranted(r[PermissionsAndroid.PERMISSIONS.RECORD_AUDIO] === PermissionsAndroid.RESULTS.GRANTED);
          setGranted(r[PermissionsAndroid.PERMISSIONS.CAMERA] === PermissionsAndroid.RESULTS.GRANTED);
        })
        .catch(() => setGranted(false));
      // Separate, so saying no to notifications never blocks the camera. Without it the stream
      // still runs; only the "Live chal raha hai" notice is hidden.
      if (typeof Platform.Version === 'number' && Platform.Version >= 33) {
        void PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS).catch(() => undefined);
      }
    }
  }, []);

  // App restarted (or crashed) while a live was running, or its end failed
  // last time: the saved session survived, so check YouTube AND Facebook
  // themselves (each on its own — a dead token on one must not hide the other
  // still sitting LIVE). If a broadcast is still live, say so loudly, naming
  // its platform, and offer the end button — it must never sit live for hours
  // because this screen forgot it (FAISAL). Platforms proven over are dropped
  // from the save; uncheckable ones keep it.
  useEffect(() => {
    if (remote) return;
    const saved = getMatch(match.setup.id)?.liveSession;
    if (!saved?.yt && !saved?.fb) return;
    let alive = true;
    void (async () => {
      const probe = await probeSavedLive(saved).catch(() => null);
      if (!alive || !probe) return;
      // The scorer resumed/started a live while the check ran, or the save now
      // points at a different broadcast: never warn over, or prune, that one.
      const current = getMatch(match.setup.id)?.liveSession;
      if (sessions.current.length || preparingRef.current) return;
      if (!current || current.yt?.id !== saved.yt?.id || current.fb?.id !== saved.fb?.id) return;
      if (probe.stillLive.length) {
        const rebuilt = await savedSessions(saved).catch(() => ({ sessions: [] as LiveSession[], problems: [] as string[] }));
        if (!alive || sessions.current.length) return;
        endRetry.current = rebuilt.sessions;
        setEndFailedPlatforms(probe.stillLive);
        setEndFailed(true);
        setMessage(`${previousLiveWarning(probe.stillLive)}${rebuilt.problems.length ? ` ${rebuilt.problems.join(' ')}` : ''}`);
      } else if (probe.ended.length) {
        await setLiveSession(match.setup.id, savedWithoutEnded(saved, probe.ended) ?? null);
      }
    })();
    return () => { alive = false; };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the camera screen opens
  }, []);

  /**
   * Renders the match thumbnail off-screen and captures it at 1280×720.
   * Started alongside prepareLive so the capture overlaps the broadcast
   * creation calls; any failure or slowness resolves null and the live
   * simply keeps YouTube's own frame — this can never block go-live.
   */
  function captureMatchThumbnail(): Promise<YouTubeThumbnailImage | null> {
    setThumbMounted(true);
    return (async () => {
      try {
        // Give the bundled stadium/team logos a beat to decode before the shot.
        await new Promise((r) => setTimeout(r, 450));
        // JPEG, not PNG: a photographic 1280×720 PNG can pass the 2 MiB
        // multipart cap and be refused; JPEG at 0.85 lands far under it.
        const uri = await Promise.race([
          snapshot(thumbRef.current, { width: THUMB_W, height: THUMB_H }, 2, 'jpg'),
          new Promise<null>((r) => setTimeout(() => r(null), 3000)),
        ]);
        return uri ? { uri, mimeType: 'image/jpeg' } : null;
      } catch {
        return null;
      } finally {
        setThumbMounted(false);
      }
    })();
  }

  async function startFreshOrResumed(mode: 'auto' | 'resume' | 'new') {
    if (endingLiveRef.current || rebuildingEnd.current || closingMatches.has(match.setup.id)) {
      setMessage('Ending previous live. Wait for confirmation, then start again.');
      return;
    }
    if (!plan || !keys || preparingRef.current) return;
    if (!hasDestination(plan)) {
      setWhereOpen(true);
      return;
    }
    const saved = getMatch(match.setup.id)?.liveSession;
    if (mode === 'auto' && saved && (saved.yt || saved.fb)) {
      setResumeAsk(true);
      return;
    }
    preparingRef.current = true;
    setPreparing(true);
    try {
      if (mode === 'new' && saved && (saved.yt || saved.fb)) {
        // End the previous broadcast BEFORE making a new one: overwriting the
        // save first orphaned it (it can sit LIVE for hours).
        // If it cannot be ended, stop here — the save and resume/end paths
        // stay intact instead of pointing at a second broadcast.
        const problems = await endSavedSessions(saved);
        if (problems.length) {
          setMessage(`WARNING: ${problems.join(' ')}`);
          setEndFailedPlatforms(platformsOfSaved(saved));
          setEndFailed(true);
          endRetry.current = (await savedSessions(saved).catch(() => ({ sessions: [] as LiveSession[] }))).sessions;
          return;
        }
        sessions.current = [];
        await setLiveSession(match.setup.id, null);
      }
      // Fresh YouTube account live only: a resumed broadcast already has its
      // thumbnail, and a stream-key live has no account rights to set one.
      const thumbnail = mode !== 'resume' && plan.youtube === 'account' && !remote ? captureMatchThumbnail() : undefined;
      const p = mode === 'resume' && saved ? await resumePrepared(saved, plan, keys) : await prepareLive(plan, keys, title, thumbnail);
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
      const fbSession = p.sessions.find((s) => s.platform === 'facebook' && s.id);
      setFbLive(fbSession?.id ? { id: fbSession.id, targetId: fbSession.targetId } : null);
      const serialized = serializeSessions(p.sessions);
      if (serialized || mode === 'new') {
        await setLiveSession(match.setup.id, mode === 'resume' ? { ...saved, ...serialized } : serialized ?? null);
      }
      await saveWatch(match.setup.id, p.watch);
      setWatch(p.watch);
      setResumeBreak(mode === 'resume' || (mode !== 'new' && resumeBreak));
      connectedOnce.current = false;
      if (p.watch[0]) setLastBroadcast(p.watch[0]);
      beginTransport(p.urls);
    } catch {
      setMessage('Could not prepare the live. Check the connection and try again.');
    } finally {
      preparingRef.current = false;
      setPreparing(false);
    }
  }

  async function goLive() {
    if (mirrorBusyRef.current || (mirrorRef.current && mirrorState !== 'playing')) {
      setMessage('Mirror ki picture aane ka intezar karen ya pehle Hide dabayen.');
      return;
    }
    if (!claimGoLiveTap(lastGoLiveTap)) return;
    // Going live is Pro (a joined camera phone follows the owner's phone, which checks it).
    if (!remote && !pro.active) {
      router.push('/pro' as never);
      return;
    }
    if (preparing || finished) return;
    if (closingMatches.has(match.setup.id)) {
      setMessage('Ending previous live. Wait for confirmation, then start again.');
      return;
    }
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
        beginTransport(remote.cam.urls);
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
    if (mirrorRef.current) { setMessage('Break source phone se lagayen.'); return; }
    setBreakSlate(paused);
    if (paused) setActiveBroadcastAd(null);
  }

  // Ends every session and only claims success when they all verified ended.
  // On failure the sessions stay in endRetry and the warning carries a retry
  // button; the saved session also stays, so even an app restart can end it.
  function endSessions(ending: LiveSession[], extraProblems: string[] = []) {
    // One end at a time: End-live double-tapped through the closing
    // dialog rebuilt the same saved sessions and ended them twice,
    // the two finishes racing over the saved session and warning.
    if (endingLiveRef.current) return;
    endingLiveRef.current = true;
    closingMatches.add(match.setup.id);
    setMessage('Live band ho raha hai…');
    void Promise.allSettled(ending.map((s) => s.end())).then(async (results) => {
      if (!extraProblems.length && results.every((r) => r.status === 'fulfilled')) {
        endRetry.current = [];
        setEndFailedPlatforms([]);
        setEndFailed(false);
        // 46C: a new live started (or is preparing) while this end
        // was in flight — its save is the current one now. Clearing
        // it orphaned the running broadcast (no resume/end after a
        // restart), and 'band ho gaya' sat over the new live.
        if (!sessions.current.length && !preparingRef.current) {
          const current = getMatch(match.setup.id)?.liveSession;
          const ids = new Set(ending.map(item => item.id));
          if ((current?.yt && !ids.has(current.yt.id)) || (current?.fb && !ids.has(current.fb.id))) return;
          await setLiveSession(match.setup.id, null);
          setMessage('Live band ho gaya hai.');
        }
      } else {
        endRetry.current = ending.filter((_, i) => results[i].status === 'rejected');
        // Name exactly what failed (plus the saved platforms behind any extra
        // problem, e.g. a Facebook Page no longer connected): a Facebook-only
        // failure must send the scorer to Facebook, not YouTube Studio.
        const failedPlatforms = [
          ...new Set([
            ...platformsOfSessions(endRetry.current),
            ...(extraProblems.length ? platformsOfSaved(getMatch(match.setup.id)?.liveSession) : []),
          ]),
        ];
        setEndFailedPlatforms(failedPlatforms);
        setEndFailed(true);
        setMessage(`${endFailedWarning(failedPlatforms)}${extraProblems.length ? ` ${extraProblems.join(' ')}` : ''}`);
      }
    }).then(
      () => { endingLiveRef.current = false; closingMatches.delete(match.setup.id); },
      () => { endingLiveRef.current = false; closingMatches.delete(match.setup.id); },
    );
  }

  function finishLive() {
    if (endingLiveRef.current || rebuildingEnd.current) return;
    setActiveBroadcastAd(null);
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
    setFbLive(null);
    setLiveUrls(['', '']);
    // The saved session is the guarantee, not this screen's memory: after an
    // app restart sessions.current is empty, and clearing the save without
    // ending it would leave YouTube live. Rebuild whatever is missing.
    const saved = getMatch(match.setup.id)?.liveSession;
    if (!saved) {
      if (ending.length) endSessions(ending);
      return;
    }
    const have = new Set(ending.map((s) => s.id).filter((x): x is string => !!x));
    rebuildingEnd.current = true;
    closingMatches.add(match.setup.id);
    void savedSessions(saved, have)
      .then(({ sessions: rebuilt, problems }) => {
        if (problems.length && !rebuilt.length && !ending.length) {
          setEndFailedPlatforms(platformsOfSaved(saved));
          setEndFailed(true);
          setMessage(`WARNING: ${problems.join(' ')}`);
          return;
        }
        endSessions([...ending, ...rebuilt], problems);
      })
      .catch(() => {
        if (ending.length) endSessions(ending);
        else {
          const savedPlatforms = platformsOfSaved(saved);
          setEndFailedPlatforms(savedPlatforms);
          setEndFailed(true);
          setMessage(endFailedWarning(savedPlatforms, 'dobara koshish karen'));
        }
      }).finally(() => { rebuildingEnd.current = false; if (!endingLiveRef.current) closingMatches.delete(match.setup.id); });
  }

  function stop() {
    setStopAsk(true);
  }

  // When the live really started, for the clock on screen.
  const [clock, setClock] = useState<{id:number; since:number} | null>(null);
  const liveSince = clock?.id === transportId ? clock.since : null;
  const isLive = youtubeRequested ? youtubeConfirmed : streaming && dest.facebook === 'live';
  // A brief outage hides the badge but must not restart the innings clock.
  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    if (!streaming) setClock(null);
    else if (isLive) {
      const since = Date.now();
      setClock(old => old?.id === transportId ? old : {id:transportId, since});
    }
  }, [streaming, isLive, transportId]);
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
    screenRef.current = { w: W, h: H };
  }, [video, W, H]);

  // The end-of-over graphic shows ITSELF: when the count of completed overs in
  // the current innings steps up while the stream is on air, the graphic goes
  // up for a few seconds — unless the setting is off (then never), a chosen
  // graphic is already up (never stomp the scorer's pick), the innings just
  // closed (the break graphics own that moment) or the match is over. The
  // count only ever fires on an increase, so an undo cannot retrigger it.
  // (These hooks sit above the permission early-return below, as hooks must;
  // recording, streaming and recordOnly are available here.)
  const oversDone = Math.floor(state.current.legalBalls / state.setup.rules.ballsPerOver) + state.innings.length * 1000;
  const lastOversDone = useRef(oversDone);
  const overGraphicOn = adsState.endOfOverGraphic;
  const onAirNow = streaming || recording || recordOnly;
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
  // (breakHl itself is declared with the replay state above.)
  // Bumped to re-run the break cycle after a failed/empty reel cut: without
  // it, busy=false with no state change meant the reel never retried.
  const [breakRetryTick, setBreakRetryTick] = useState(0);
  // At the break the engine has already opened the next innings (its
  // openers are not in yet), so current.closed is never true there.
  const atBreak = atInningsBreak(state);
  // Never on Camera 2 (it only feeds), and never with Instant replay off:
// there is no recording to cut, so the cycle only retried a doomed cut
  // every few seconds for the whole break.
  const breakCycleOn = !mirror && adsState.breakSlate && adsState.breakHighlights && atBreak && onAirNow && !secondCameraPhone && recordOn;
  useEffect(() => {
    const cyc = breakHl.current;
    cyc.gone = false;
    // The reel is a working file in the recordings folder, owned by
    // this cycle (native never deletes a file-mode reel): dropping the
    // reference without deleting it left a whole reel behind at every
    // break, re-cut and slate-off, invisible to the Videos screen and
    // never swept — the saveFullVideo join leak, one caller over.
    const dropBreakFile = () => {
      const stale = cyc.file;
      cyc.file = null;
      if (stale) void deleteVideoFiles([stale]).catch(() => undefined);
    };
    if (!breakCycleOn) {
      if (cyc.timer) clearTimeout(cyc.timer);
      cyc.timer = null;
      if (cyc.playing) {
        cyc.playing = false;
        stopReplay();
      }
      dropBreakFile();
      cyc.key = '';
      cyc.planKey = '';
      cyc.fails = 0;
      cyc.dead = false;
      cyc.partialRetries = 0;
      return;
    }
    const key = `${match.setup.id}:${String(state.innings.length)}`;
    if (cyc.key !== key) {
      cyc.key = key;
      // A reel still playing/queued keeps its file until it ends;
      // deleting it under a not-yet-opened player would fail the
      // showing and count against this break. Keep the reference too:
      // nulling it here orphaned the file for good — nothing else
      // knew its name. planKey is cleared below, so the first cycle
      // run after playback ends sees a plan mismatch, drops the old
      // reel's file and re-cuts for this break.
      if (!cyc.playing) dropBreakFile();
      cyc.planKey = '';
      cyc.fails = 0;
      cyc.dead = false;
      cyc.partialRetries = 0;
    }
    // The reel file failed to play twice: the slate stays for this break
    // instead of re-asking the same file every cycle, banner and all.
    if (cyc.dead) return;
    // A manual replay started while the reel's slate timer was pending:
    // drop the timer, or it fired mid-replay, queued the reel behind it
    // unasked, and a later slate-off then stopped the manual replay too.
    // The cycle reschedules itself when the replay ends (replayState dep).
    if (replayState && !cyc.playing && cyc.timer) {
      clearTimeout(cyc.timer);
      cyc.timer = null;
    }
    if (cyc.playing || replayState) return;
    // The finished innings' cut plan, from the owner's store (exact ball
    // times) or, on a joined camera whose match is not in its store, the
    // pieces and ball-arrival times this screen tracked. Returning early
    // for a remote camera meant break highlights NEVER played there —
    // the main "score only" setup.
    const breakPlan = () => {
      const m = getMatch(match.setup.id);
      const events = m?.events ?? match.events;
      const times = m?.times ?? localEventTimes.current;
      const recordings = m?.recordings ?? localPieces.current;
      // The finished innings' moments (at the break the next innings has
      // no openers event yet, so this cannot be "before the last openers").
      const ms = breakReelMoments(match.setup, events, times, state);
      return { plan: cutPlan(ms, recordings), recordings };
    };
    if (cyc.file && !cyc.busy && JSON.stringify(breakPlan().plan) !== cyc.planKey) {
      // The cached reel no longer matches the innings: a ball was edited
      // during the break, or the piece holding the last overs has since
      // closed and its moments are now cuttable. The first cut was often
      // partial (last piece still open) and then played unchanged for
      // the whole break, missing the finish. Re-cut before scheduling.
      if (cyc.timer) clearTimeout(cyc.timer);
      cyc.timer = null;
      dropBreakFile();
      cyc.planKey = '';
    }
    if (!cyc.file && !cyc.busy) {
      cyc.busy = true;
      const cutKey = key;
      const attempts: string[] = [];
      void (async () => {
        try {
          const { plan, recordings } = breakPlan();
          if (!plan.length) {
            // The piece holding the last overs may still be open; retry
            // shortly instead of giving up for the whole break.
            setTimeout(() => setBreakRetryTick((t) => t + 1), 6000);
            return;
          }
          // The piece holding the last overs may be stamped closed
          // while its muxer is still finishing: cutting now skipped
          // it, and the partial reel was cached under this plan for
          // the whole break. Wait for it to become readable first.
          const waitPaths = finishingPiecePaths(recordings, plan.map((x) => x.path));
          const unreadable = await waitForReadableVideos(plan.map((x) => x.path), 6_000, waitPaths);
          // Left the camera, turned the slate off, or the break moved
          // on during the wait: do not start the cut (up to 90 s a try,
          // heat and storage) for a reel nobody will play — its file
          // could only be discarded at the landing check below, which
          // is where `gone` used to be read for the first time (the
          // highlights screens' gone-screen guard, this twin). A new
          // break still needs its own cut, and busy clearing in the
          // finally changes no effect dependency, so bump the tick
          // like the landing path does. Deferred past the finally:
          // bumped inline, the tick's effect could run while busy was
          // still true, start no cut for the new break, and nothing
          // bumped it again once busy cleared.
          if (cyc.gone || cyc.key !== cutKey) {
            if (!cyc.gone) setTimeout(() => setBreakRetryTick((t) => t + 1), 0);
            return;
          }
          // 46C (45B flag): the reel's working file goes in the cache,
          // not beside the source piece — a readable piece in a folder
          // the app cannot write (imported DCIM recording, root-level
          // '/a.mp4' with dir '') failed every attempt, and a reel
          // landed there sat outside the app-owned delete guard, so
          // dropBreakFile leaked it. Source dir only as no-cache
          // fallback (the highlights screens' 45B shape). The cache
          // await is another gap the cycle can end in: re-check.
          const first = plan[0]?.path ?? '';
          const dir = (await cacheDirectoryPath()) || first.slice(0, first.lastIndexOf('/'));
          if (cyc.gone || cyc.key !== cutKey) {
            if (!cyc.gone) setTimeout(() => setBreakRetryTick((t) => t + 1), 0);
            return;
          }
          // Two cuts in the shared cache in one millisecond (this reel
          // and a saveFull join, or two breaks) must not share a name.
          const nonce = Math.random().toString(36).slice(2, 8);
          // Still unreadable after the wait, and it is a piece that
          // could still be finishing (the one holding the innings'
          // finish, on a weak phone — not always the plan's last piece:
          // a late-stamped predecessor resumes after its successor):
          // cutting now cached a partial reel under
          // this plan for the whole break — the plan does not change
          // when the piece becomes readable, so nothing ever re-cut it.
          // Retry a couple of times first; a piece dead for good then
          // still gets its partial reel instead of none. An older dead
          // piece never blocks the reel this way.
          if (unreadable.some((path) => waitPaths.includes(path)) && cyc.partialRetries < 2) {
            cyc.partialRetries++;
            throw new Error('break reel piece still finishing');
          }
          // Fresh name per attempt: a corrupt break-highlights file from a
          // killed cut is never reused or rejoined over.
          const made = await makeHighlightsReliable(
            plan,
            (attempt) => {
              const path = `${dir}/break-highlights-${String(state.innings.length)}-${String(Date.now())}-${nonce}-${String(attempt)}.mp4`;
              attempts.push(path);
              return path;
            },
            90_000,
          );
          // A timed-out attempt's file is orphaned by the retry's
          // success: delete every attempt but the reel itself.
          void deleteVideoFiles(attempts.filter((path) => path !== made)).catch(() => undefined);
          // The break this cut was for may be over — innings resumed and
          // a later break begun while the cutter worked (busy blocked
          // that break's own cut meanwhile). Landing the old file then
          // played the PREVIOUS innings' reel at the new break. Discard
          // it; the tick below starts the current break's cut.
          if (cyc.key === cutKey && !cyc.gone) {
            cyc.file = made;
            cyc.planKey = JSON.stringify(plan);
            cyc.partialRetries = 0;
          } else {
            // Discarded means deleted, not just forgotten.
            void deleteVideoFiles([made]).catch(() => undefined);
          }
          // The cut landing changes no effect dependency, so without this
          // bump nothing ever scheduled the reel: the slate sat for the
          // whole break unless a manual replay or a new ball happened to
          // re-run the cycle. If the cycle turned off (or the innings
          // moved on) while cutting, the re-run clears the stale file.
          // Deferred past the finally for the guard above's reason: a
          // discarded landing's re-run must see busy already cleared
          // before it can start the current break's cut.
          setTimeout(() => setBreakRetryTick((t) => t + 1), 0);
        } catch {
          // No reel this time — the slate stays up, and the cycle retries.
          // The failed attempts' files go with it (a timed-out cut may
          // still be writing its own; unlinking it frees it on close).
          void deleteVideoFiles(attempts).catch(() => undefined);
          setTimeout(() => setBreakRetryTick((t) => t + 1), 6000);
        } finally {
          cyc.busy = false;
        }
      })();
      return;
    }
    if (cyc.file && !cyc.timer) {
      const file = cyc.file;
      const timer = setTimeout(() => {
        // A superseded timer (cycle off/on, manual replay) must not fire
        // the reel into whatever replaced it.
        if (cyc.timer !== timer) return;
        cyc.timer = null;
        // A manual replay that started after this timer was scheduled
        // (its preparing event landing in the gap the effect could not
        // clear) must not get the reel queued behind it unasked; the
        // cycle reschedules when that replay ends.
        if (replayStateRef.current) return;
        cyc.playing = true;
        // 39C: stamp the swap like a remote ask (38C) — the reel starts
        // itself, flipping Replay to Skip under a local tap aimed at
        // Replay, which then skipped the reel it never asked for.
        lastLocalReplayAsk.current = Date.now();
        // Same optimistic Preparing as a manual ask: until the native
        // event lands a local Replay tap would queue behind the reel
        // without the screen ever saying a replay was on its way.
        setReplayState((prev) => prev ?? 'preparing');
        setReplayAsk(JSON.stringify({ id: nextReplayAskId(), file, label: 'HIGHLIGHTS', slow: false }));
      }, 7000);
      cyc.timer = timer;
    }
    // The helpers are re-created every render by design; the cycle state lives in the ref.
  }, [breakCycleOn, state, replayState, match.setup, match.events, breakRetryTick]);

  if (!granted) {
    return (
      <Center>
        <Text style={{ color: '#FFF', fontSize: 18, fontWeight: '800', textAlign: 'center' }}>Camera access needed</Text>
        <Pressable style={{padding:16}} onPress={()=>void Linking.openSettings()}><Text style={{color:'#91C9FF'}}>Open settings</Text></Pressable>
        <Pressable style={{padding:16}} onPress={recheckPermissions}><Text style={{color:'white'}}>Check again</Text></Pressable>
        <Text style={{ color: '#AAA', textAlign: 'center', marginTop: 8 }}>Phone Settings → Apps → Cricket with Moosa → Permissions.</Text>
      </Center>
    );
  }

  const anyLive = dest.youtube === 'live' || dest.facebook === 'live';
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
    if (s === 'live' && d === 'youtube' && !youtubeConfirmed) return { text: youtubeLabel, colour: '#FFC93C' };
    if (s === 'live') return { text: d==='facebook'?'Sending':'LIVE', colour: '#2EE07A' };
    if (s === 'connecting' || s === 'retrying') return { text: s === 'retrying' ? 'Reconnecting' : 'Connecting', colour: '#FFC93C' };
    if (s === 'failed') return { text: 'Problem', colour: '#FF5A5A' };
    return { text: 'Ready', colour: 'rgba(255,255,255,0.85)' };
  };
  const platforms = (['youtube', 'facebook'] as const).filter((d) => on(d));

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
        <View style={[pill, { backgroundColor: youtubeRequested && !youtubeConfirmed ? '#844200' : RED }]}>
          <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: '#FFF' }} />
          <Text style={pillText}>{youtubeRequested ? (dest.youtube === 'live' ? youtubeLabel : 'YT disconnected') : 'FB sending'} {isLive ? <LiveClock since={liveSince} /> : null}</Text>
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
        {youtubeConfirmed && viewers != null ? (
          <View style={pill}>
            <Ionicons name="eye" size={15} color="#FFF" />
            <Text style={pillText}>{viewers} watching</Text>
          </View>
        ) : null}
        {statusOpen ? (
          <>
            {platforms.map((d) => {
              const st = chipState(d);
              const isLive = d==='youtube' ? youtubeConfirmed : dest[d] === 'live';
              return (
                <Pressable
                  key={d}
                  accessibilityLabel={`${d === 'youtube' ? 'YouTube' : 'Facebook'}: ${st.text}`}
                  hitSlop={PILL_HITSLOP}
                  onPress={() => {
                    if (d === 'youtube' && dest[d] === 'live' && !youtubeConfirmed) {
                      setMessage(youtubeLabel + ' · ' + (ytBroadcastId ? 'Check video and stream health in YouTube Studio. Broadcast ID '+ytBroadcastId : 'Stream key or joined camera. Check the broadcast in YouTube Studio.'));
                      return;
                    }
                    if (dest[d] === 'failed') setMessage(`${d === 'youtube' ? 'YouTube' : 'Facebook'}: the live stopped or could not start. Check the internet, then tap LIVE again.`);
                    else if (!streaming && !remote && !preparingRef.current) setWhereOpen(true);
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
              <Pressable onPress={() => { if (!preparingRef.current) setWhereOpen(true); }} hitSlop={PILL_HITSLOP} style={({ pressed }) => [pill, { opacity: pressed ? 0.7 : 1 }]}>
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

  // Always shown (FAISAL: every tap plays or says why): hiding it until a
  // recording piece started left no button at all when Instant replay was
  // off, Pro was inactive, or recording had failed — exactly when the scorer
  // needed the explanation askReplay gives. While playing it is the Skip
  // control, like the split chip and the announcement stack.
  // Tap = last ball (every ball, dot or boundary — replayCardFor).
  // The visible ☰ badge beside it opens the ball chooser: FAISAL
  // (2026-12-19) found the chooser only on the prompt's hamburger,
  // which is gone once the prompt expires, so every Replay control
  // on every surface carries its own chooser entry — never
  // long-press-only, never prompt-only.
  const renderReplayTool = () => (
    <View style={{ position: 'relative' }}>
      <Tool
        icon={replayState === 'playing' ? 'play-skip-forward' : 'play-back'}
        label={replayState === 'playing' ? 'Skip replay' : replayState === 'preparing' ? 'Cancel' : !recordOn?'Replay off':!recordOnly?'Replay':recFailed?'Rec failed':buffering?'Replay · REC':'Starting…'}
        active={!!replayState}
        onPress={replayState ? tapStopReplay : tapReplay}
        onLongPress={() => openReplayPicker()}
      />
      {!mirror && !secondCameraPhone ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Choose a ball to replay"
          hitSlop={8}
          onPress={() => { markBack(); openReplayPicker(); }}
          style={({ pressed }) => ({ position: 'absolute', top: -4, right: -10, width: 24, height: 24, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: '#FFC93C', borderWidth: 1.5, borderColor: '#0A1F44', opacity: pressed ? 0.8 : 1 })}
        >
          <Ionicons name="list" size={14} color="#0A1F44" />
        </Pressable>
      ) : null}
    </View>
  );
  // The one picture-look control now: the Adjust panel (exposure, brightness,
  // highlights, shadows, contrast, saturation, warmth — lockable). Zoom is
  // pinch-only and exposure also slides on the picture's right side, so neither
  // has a button any more. A locked look shows the padlock right on the tool.
  const renderAdjustTool = () => (
    <Tool
      icon={gradeLocked ? 'lock-closed' : 'options'}
      label="Adjust"
      active={adjustOpen || gradeLocked || !isNeutralGrade(grade)}
      onPress={() => setAdjustOpen(true)}
    />
  );
  // Mirror: the source's audio IS on (local mic muted by design), so
  // the tool must not read mic-off/red, and the label must fit the
  // rail on one line — 'Source audio' wrapped and clipped at the
  // rail's edge over the black mirror matte (FAISAL, 2026-12-16).
  const renderMicTool = () => mirror
    ? <Tool icon="volume-high" label="Source" active onPress={() => changePlan({ mic: !mic })} />
    : <Tool icon={mic ? 'mic' : 'mic-off'} label={mic ? 'Mic on' : 'Mic off'} tone={mic ? undefined : RED} onPress={() => changePlan({ mic: !mic })} />;
  const renderFlipTool = () => <Tool icon="camera-reverse" label="Flip" onPress={() => setFacing((f) => (f === 'back' ? 'front' : 'back'))} />;
  const renderLensTool = () =>
    facing === 'back' && hasUltra!==false ? (
      <Tool text={cameraLens==='ultrawide'?zoom.back.toFixed(1)+'×':'UW'} label={cameraLens==='ultrawide'?'Ultra on':'Ultra Wide'} active={cameraLens === 'ultrawide'} onPress={toggleLens} />
    ) : null;
  // Two angles (main camera only): one tap switches the live picture between the
  // two phones. The stream never stops — only the feed filter flips.
  const renderAngleTool = () =>
    hasSecondCamera && !isSecondCamera ? (
      <Tool icon="videocam" label={angle === 2 ? 'Cam 2 live' : 'Cam 1 live'} active={angle === 2} onPress={() => switchAngle(angle === 2 ? 1 : 2)} />
    ) : null;
  // Back claims once and locks while a live is preparing: a double
  // tap popped two screens, and leaving mid-prepare let the broadcast
  // finish creating into a screen that was already gone.
  const renderBackTool = () => (
    <Tool
      icon={streaming && Platform.OS === 'android' ? 'arrow-down-outline' : 'chevron-back'}
      label={streaming && Platform.OS === 'android' ? 'Minimize' : 'Back'}
      onPress={() => {
        if (streaming && Platform.OS === 'android' && !preparingRef.current) {
          minimizeRef.current();
          return;
        }
        if (preparingRef.current || !claimBack()) return;
        if (router.canGoBack()) router.back(); else router.replace('/'); // 51C: deep-linked camera Back claimed and did nothing
      }}
    />
  );
  const shareLink = (message: string) => {
    if (shareBusyRef.current) return;
    shareBusyRef.current = true;
    void Share.share({ message }).then(
      () => { shareBusyRef.current = false; },
      () => { shareBusyRef.current = false; },
    );
  };
  const claimSheetNav = () => {
    if (Date.now() - sheetNavAtRef.current < 1000) return false;
    sheetNavAtRef.current = Date.now();
    return true;
  };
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
  /** Facebook chat: the same on/off switch; while on, the glass panel of Facebook
   *  comments sits over the picture (this phone only); off, it is gone. */
  const renderFbChatTool = () => <Tool icon="logo-facebook" label="FB Chat" active={fbPrefs.on} onPress={() => applyFbPrefs({ ...fbPrefs, on: !fbPrefs.on })} />;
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
  const feedListen = isSecondCamera || !feedAuth ? '' : JSON.stringify({ port: FEED_PORT, auth: feedAuth });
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
    e: { nativeEvent: { state: 'connected' | 'stats' | 'angle' | 'lost' | 'failed' | 'signal'; angle?: number; fps?: number; kbps?: number; gapMs?: number; message?: string } },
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
    } else if (s.state === 'signal') {
      sendFeedSignal(s.message);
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
            sending
            signal={feedSignalIn}
            auth={feedAuth}
            onFeedStatus={(e) => {
              const st = e.nativeEvent.state;
              if (st === 'signal') {
                sendFeedSignal(e.nativeEvent.message);
                return;
              }
              setFeedStatus(st);
              if (st === 'failed') setMessage(e.nativeEvent.message || CAMERA2_SAME_NETWORK);
              if (st === 'sending') setMessage((m) => (m === CAMERA2_SAME_NETWORK ? null : m));
            }}
          />
        ) : (
      <LiveStudioView
        key={camKey}
        style={videoStyle}
        urls={liveUrls}
        resumeBreak={resumeBreak}
        streaming={streaming}
        facing={facing}
        lens={cameraLens}
        onLens={({ nativeEvent }) => {
          // Native may switch lens by itself (dead main lens → ultra-wide
          // fallback, or pinch zoom crossing 1×): follow it and persist, so
          // the prop never fights it back and the next open starts there.
          setHasUltra(nativeEvent.ultrawide);
          if(nativeEvent.lens!==cameraLens && facing==='back')setMessage('Lens changed · '+(nativeEvent.lens==='main'?'Main':'Ultra-wide')+' active after zoom or camera fallback.');
          if (nativeEvent.lens !== cameraLens) {
            setCameraLens(nativeEvent.lens);
            void import('@react-native-async-storage/async-storage')
              .then((m) => m.default.setItem('cwm:cameraLens', nativeEvent.lens))
              .catch(() => undefined);
          }
        }}
        // Remembered zoom per camera: native restores the open camera's level
        // on start/flip and reports each pinch back to be persisted.
        zoomLevels={zoomJson}
        onZoom={({ nativeEvent }) => onZoomEvent(nativeEvent)}
        overlay={!mirror && (overlayImage || fallbackBar) ? JSON.stringify({ ...model, boardBox }) : ''}
        overlayImage={mirror ? '' : overlayImage ?? ''}
        // The graphic's show/hide whooshes: the native side watches this value for
        // changes (the same state every show/hide path funnels through) and plays
        // the bundled whoosh into the stream, unless the host turned them off.
        graphic={mirror ? '' : graphic ?? ''}
        graphicSounds={!mirror && adsState.graphicSoundsOn}
        // The scoreboard itself on air: its flips (Show score bar toggle,
        // a graphic/ad/slate taking the frame, the board returning after
        // one) animate slide-and-fade with the whoosh natively. Held
        // steady through a replay — the wipe owns that transition.
        scoreBar={!hideBar && !graphic && !adsState.breakSlate && !activeAd && !mirror}
        barScale={boardSize.factor}
        sponsorBug={!mirror && bugOnAir && bugAd ? JSON.stringify({ uri: bugAd.uri, corner: adsState.sponsorBugCorner }) : ''}
        grade={gradeJson}
        onExposure={({ nativeEvent }) => onExposureEvent(nativeEvent)}
        onFocusTap={({ nativeEvent }) => showFocusRing(nativeEvent.x, nativeEvent.y)}
        adVideo={!mirror && activeAd?.kind === 'video' ? JSON.stringify({ id: activeAd.id, uri: activeAd.uri }) : ''}
        mirror={mirror ? JSON.stringify({ id: mirror.id, url: mirror.url, loop: !mirror.live, userAgent: mirror.userAgent ?? '', audioUrl: mirror.audioUrl ?? '', resume: mirror.resume === true }) : ''}
        onMirror={(e) => {
          if (!mirrorRef.current || e.nativeEvent.id !== mirrorRef.current.id) return;
          const st = e.nativeEvent.state;
          if (st === 'reconnecting') {
            if (!needsRefresh.current) mirrorRecoveringSince.current = Date.now();
            needsRefresh.current = true;
          }
          if (st === 'refused') {
            // 401/403 on the current URL: the native player has
            // stopped retrying it. Re-resolve immediately (the
            // 45 s guard protects a playing picture from a cut;
            // a refused source has no picture to protect).
            mirrorRefused.current = true;
            const refusedRoad = mirrorRef.current.road;
            if (refusedRoad && !mirrorRefusedRoads.current.includes(refusedRoad)) {
              mirrorRefusedRoads.current = [...mirrorRefusedRoads.current, refusedRoad];
            }
            needsRefresh.current = true;
            mirrorRecoveringSince.current = Date.now() - 45_000;
            nextRefresh.current = 0;
          }
          if (st === 'playing' || st === 'noaudio') {
            needsRefresh.current = false;
            mirrorRefused.current = false;
            mirrorRefusedRoads.current = [];
            mirrorRecoveringSince.current = 0;
          }
          if (st === 'failed' || st === 'ended') {
            stopMirror();
            if (e.nativeEvent.message) setMessage(e.nativeEvent.message);
          } else {
            setMirrorState(st === 'noaudio' ? 'playing' : st === 'refused' ? 'reconnecting' : st);
            if (e.nativeEvent.message) setMessage(e.nativeEvent.message);
          }
        }}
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
        feedSignal={feedSignalIn}
        angle={angleAsk}
        onFeed={onFeed}
        quality={quality}
        fps={fps}
        orientation={upright ? 'portrait' : 'landscape'}
        mic={mic}
        // Always empty now: full-screen moments no longer fire live (see the moment
        // effect above); the prop stays because the native view requires it.
        celebration=""
        record={effectiveRecord}
        recordOnly={effectiveRecord}
        replayAsk={mirror ? '' : replayAsk}
        onReplay={(e) => {
          const r = e.nativeEvent;
          if (r.state === 'measure-clip' || r.state === 'measure-failed') {
            // Background speed cut: never a replay state, never a banner.
            const waiter = measureWaiter.current;
            measureWaiter.current = null;
            if (r.state === 'measure-clip' && r.path) waiter?.resolve(r.path);
            else waiter?.reject(new Error(r.message ?? 'measure failed'));
          } else if (r.state === 'noaudio') {
            // The replay keeps playing; only its sound could not be
            // read (the ad noaudio word, one caller over). It is not a
            // replay state: landing in the else below would set
            // replayState to 'noaudio' and break Skip/cycle tracking.
            if (r.message) setMessage(r.message);
          } else if (r.state === 'failed') {
            setReplayState(null);
            setLastFailure(`Replay did not play. ${r.message ?? ''}`.trim());
          } else {
            // 39C: a long prepare outlives the ask stamp, so the
            // Preparing→Skip flip landed unstamped — a tap aimed at
            // Preparing skipped the replay as it started.
            // 40C: 39C's >= 1000 condition left a near-boundary
            // prepare (flip at 999 ms) a 1 ms Skip window. Back-stamp
            // whenever less than 400 ms of the window remains, so the
            // flip always keeps 400 ms of cover; a fast prepare
            // (< 600 ms) keeps exactly its old window.
            if (r.state === 'playing' && Date.now() - lastLocalReplayAsk.current > 600) lastLocalReplayAsk.current = Date.now() - 600;
            setEndedReplay(r.state==='ended');
            if(r.state==='playing')setLastFailure(null);
            setReplayState(r.state === 'ended' ? null : r.state);
            // A replay that is preparing/playing again (the watchdog had
            // given up on it, or the break reel followed a failure) must
            // not sit under the stale "did not play" banner.
            if (r.state !== 'ended') setMessage((prev) => (prev?.startsWith('Replay did not play') ? null : prev));
          }
          // The break-highlights cycle (item 33) tracks its own playback here.
          if (r.state === 'ended' || r.state === 'failed') {
            if (breakHl.current.playing) {
              if (r.state === 'failed') {
                breakHl.current.fails += 1;
                if (breakHl.current.fails >= 2) breakHl.current.dead = true;
              } else breakHl.current.fails = 0;
            }
            breakHl.current.playing = false;
          }
          // 46C: the break reel plays through this same event — measuring
          // the highlights file tagged a speed from an old innings'
          // last window onto the next innings' first ball.
          if (r.state === 'playing' && r.path && r.path !== breakHl.current.file && !breakHl.current.playing) void runAutoSpeed(r.path);
        }}
        onRecord={(e) => {
          const r = e.nativeEvent;
          if(r.state==='buffering'){
            if(localPieces.current.some(x=>x.path===r.path&&x.end==null))setBuffering(true);
            return;
          }
          if(r.state==='started'){setBuffering(false);setRecFailed(false);}
          if(r.state==='failed'){setBuffering(false);setRecFailed(true);}
          if(r.state==='stopped'&&!localPieces.current.some(x=>x.end==null&&x.path!==r.path))setBuffering(false);
          // A late integrity verdict for an older file must not turn
          // off the active piece's prompt or storage monitoring.
          if (r.state === 'started') setRecording(true);
          else if (!localPieces.current.some((piece) => piece.end == null && piece.path !== r.path)) setRecording(false);
          // Track this phone's pieces locally too: a joined camera's match
          // is not in the store noteRecording writes to.
          if (r.state === 'started' && r.path) {
            localPieces.current = [...localPieces.current.map((x) => (x.end == null ? { ...x, end: r.at } : x)), { path: r.path, start: r.at }];
          } else if (r.state === 'stopped' && r.path) {
            // Only the LAST piece for that path, like noteRecording in
            // the store: stamping every piece rewrote an earlier
            // closed piece's end when a recorder reused its file
            // name, and the break reel's cut plan then claimed the
            // successor's span for the earlier piece.
            const last = localPieces.current.map((x) => x.path).lastIndexOf(r.path);
            localPieces.current = localPieces.current.map((x, i) => (i === last ? { ...x, end: Math.max(x.start, r.at) } : x));
          } else if (r.state === 'missing' && r.path) {
            localPieces.current = localPieces.current.filter((x) => x.path !== r.path);
          }
          if (r.state === 'started') recordingNoteShown.current = false;
          // A piece closing/opening during the break changes the reel's
          // cut plan (the last overs become cuttable), but no break-cycle
          // dependency moves: without this tick the partial cached reel
          // kept playing until a manual replay or a new ball.
          if (breakCycleOn && (r.state === 'started' || r.state === 'stopped' || r.state === 'missing')) {
            setBreakRetryTick((t) => t + 1);
          }
          if (r.state === 'failed') {
            noteProblem(`recording: ${r.message ?? ''}`);
            if (!recordingNoteShown.current) {
              recordingNoteShown.current = true;
              // This is the ONLY local recording now: say plainly that the
              // span is missing, with the native reason. The live stream
              // itself is a separate path and keeps running.
              const reason = r.message?.trim();
              setMessage(
                `Recording failed${reason ? ` (${reason})` : ''} — this part will not be available for replay or highlights. Check the live status separately.`,
              );
            }
          } else if (r.state === 'missing') {
            // The piece closed with no usable file: forget it so highlights
            // never promise moments from a recording that is not there.
            void forgetRecording(match.setup.id, r.path);
            if (!r.recovering && !recordingNoteShown.current) {
              recordingNoteShown.current = true;
              setMessage(r.message?.trim() || 'Recording file missing or unreadable. Check the live status separately.');
            }
          } else void noteRecording(match.setup.id, r.path, r.at, r.state);
        }}
        onStatus={(e) => {
          const s = e.nativeEvent;
          if (s.state === 'preview') {
            setPreviewOk(true);
            tries.current = 0;
          } else if (s.state === 'recovering') {
            // The native frozen-picture watchdog is reopening the
            // camera in place: the destinations never disconnected,
            // so their state (and the YouTube ingest check) must not
            // move — only the operator message does. A null message
            // is the picture moving again.
            if (s.message) setMessage(s.message);
            else setMessage(old => old?.startsWith('Camera picture') ? null : old);
          } else if (s.state === 'warning') {
            // The live keeps running; only the operator message moves
            // (mic silent / background protection lost). Destination
            // state and the ingest check must not move for a warning.
            if (s.message) noteProblem(`live warning: ${s.message}`);
            if (s.message) setMessage(s.message);
          } else {
            if (streaming && s.state === 'live') connectedOnce.current = true;
            if (s.destination === 'youtube' && s.state !== 'live') {
              ingestEpoch.current++;
              setIngest(previous => previous === 'ended' ? previous : mergeIngest(previous, 'checking'));
            }
            const next = { ...streamStates.current, [s.destination]: s.state };
            updateDestinations(next);
            const active = (['youtube', 'facebook'] as const).filter((_, i) => liveUrls[i]);
            // Every active destination failed/stopped — or none is
            // active at all (no stream key reached native): leave
            // Connecting with the failure message and LIVE to tap
            // again, never hang on it until Stop.
            if (streaming && (!active.length || active.every((platform) => next[platform] === 'failed' || next[platform] === 'stopped'))) {
              if (connectedOnce.current) setResumeBreak(true);
              setStreaming(false);
            }
          }
          if (s.state === 'failed' && s.message) {
            noteProblem(`${s.destination} stream: ${s.message}`);
            setMessage(`${s.destination === 'youtube' ? 'YouTube' : 'Facebook'}: ${failureText(s.message)}`);
          }
          if (s.state === 'live') setMessage(old => old?.startsWith('YouTube is not receiving') ? null : old);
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
        onBoardBox={onBoardBox}
        quality={quality}
        size={plan?.barSize ?? 'small'}
        barScale={boardSize.factor}
        graphic={adsState.breakSlate || activeAd || mirror ? null : graphic}
        hideBar={hideBar || replayState === 'playing' || activeAd?.kind === 'video' || !!mirror}
        ticker={!mirror && adsState.tickerOn && tickerText ? { text: tickerText, pos: adsState.tickerPos, spot: adsState.tickerSpot } : null}
        adImageUri={!mirror && activeAd?.kind === 'image' ? activeAd.uri : null}
        onAdImageError={onAdImageError}
        breakSlate={
          adsState.breakSlate && !mirror
            ? {
                title: match.setup.title,
                score: `${state.setup.teams[state.current.batting].short} ${state.current.runs}/${state.current.wickets}`,
              }
            : null
        }
        // Held back from "preparing", not just "playing": the capture is
        // a debounced snapshot, so clearing only once playing left a
        // graphic/ad/slate over the replay's first moments.
        replayPlaying={replayState !== null}
        sponsorBug={!mirror && bugOnAir && bugAd ? { uri: bugAd.uri, corner: adsState.sponsorBugCorner } : null}
        tournamentLogo={tournament?.logoUrl ?? null}
        batterForm={batterForm}
        pointsTable={tableData}
        profiles={profiles}
      />

      {/* The YouTube thumbnail, off-screen like the overlay capture and only
          while a fresh live is being prepared (see captureMatchThumbnail). */}
      {thumbMounted ? (
        <View pointerEvents="none" style={{ position: 'absolute', left: -10000, top: 0, width: THUMB_W, height: THUMB_H }}>
          <View
            ref={(v) => {
              thumbRef.current = v;
            }}
            collapsable={false}
          >
            <MatchThumbnail data={upcomingPosterData(match, tournament?.logoUrl, tournament?.name)} />
          </View>
        </View>
      ) : null}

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
          {/* Left edge: Ultra Wide on its own (FAISAL, 2026-12-14). */}
          <View style={{ position: 'absolute', left: insets.left + 10, top: insets.top + 110, alignItems: 'center', backgroundColor: NAVY_GLASS, borderWidth: 1, borderColor: NAVY_GLASS_BORDER, borderRadius: 20, paddingVertical: 10, paddingHorizontal: 6 }}>
            {renderLensTool()}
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
              {/* Match: scoring and the chat panels. */}
              <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 16 }}>
                {renderScoreTool()}
                {renderYtChatTool()}
                {renderFbChatTool()}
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
              {renderLensTool()}
              {renderMicTool()}
              {renderAdjustTool()}
            </View>
          </ScrollView>
          {/* Right rail: the live (with Graphics now — it is a broadcast
              control), then scoring and the chat panels. (Settings moved to the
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
                {renderFbChatTool()}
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
              ? { position: 'absolute', left: video.x + 8, top: video.y + 6, width: fbPrefs.on ? Math.max(150, (video.w - 108) / 2) : Math.min(320, video.w - 100), height: Math.max(150, video.h - 12) }
              : { position: 'absolute', left: video.x + 10, top: video.y + 54, width: fbPrefs.on ? Math.max(220, Math.min(330, (video.w - 30) / 2)) : 330, height: Math.max(170, video.h - 118) }
          }
        >
          <YouTubeChatPanel chat={ytChat} opacity={ytPrefs.opacity} onOpacityChange={(opacity) => applyYtPrefs({ ...ytPrefs, opacity })} blockedText={ytChatBlocked} />
        </View>
      ) : null}

      {/* Facebook live comments over the picture: app UI only, like YouTube chat —
          never in the overlay capture, so Facebook viewers never see it. Beside
          the YouTube panel when both are on, in its place when it is off. */}
      {fbPrefs.on && !scoring && !adjustOpen && !splitOpen ? (
        <View
          style={
            upright
              ? {
                  position: 'absolute',
                  left: video.x + 8 + (ytPrefs.on ? Math.max(150, (video.w - 108) / 2) + 8 : 0),
                  top: video.y + 6,
                  width: ytPrefs.on ? Math.max(150, (video.w - 108) / 2) : Math.min(320, video.w - 100),
                  height: Math.max(150, video.h - 12),
                }
              : {
                  position: 'absolute',
                  left: video.x + 10 + (ytPrefs.on ? Math.max(220, Math.min(330, (video.w - 30) / 2)) + 10 : 0),
                  top: video.y + 54,
                  width: ytPrefs.on ? Math.max(220, Math.min(330, (video.w - 30) / 2)) : 330,
                  height: Math.max(170, video.h - 118),
                }
          }
        >
          <FacebookChatPanel chat={fbChat} opacity={fbPrefs.opacity} onOpacityChange={(opacity) => applyFbPrefs({ ...fbPrefs, opacity })} blockedText={fbChatBlocked} />
        </View>
      ) : null}

      {/* The split's right pane: compact scorecard on top, the scoring pad below.
          The native view has already been resized into the left pane above; closing
          this restores it to full screen the same way. */}
      {splitOpen ? (
        <View style={{ position: 'absolute', top: 0, bottom: 0, right: 0, width: '46%', overflow: 'hidden' }}>
          <ScoringSplit match={match} state={state} streaming={streaming} onClose={() => setScoring(false)} replayState={replayState} onReplay={replayState ? tapStopReplay : tapReplay} onReplayBalls={() => openReplayPicker()} {...(remote ? { actions: remote.actions } : {})} />
        </View>
      ) : null}

      {scoring && !adjustOpen && !splitOpen ? (
        <View
          style={[
            { position: 'absolute', backgroundColor: '#F7F5EF' },
            panelSide
              ? { top: 0, bottom: 0, right: 0, width: '46%', borderTopLeftRadius: 20, borderBottomLeftRadius: 20, paddingTop: insets.top, paddingRight: insets.right }
              : { left: 0, right: 0, bottom: 0, height: '60%', borderTopLeftRadius: 22, borderTopRightRadius: 22, paddingBottom: insets.bottom },
          ]}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, paddingTop: 10 }}>
            <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: streaming ? '#D10F25' : '#1E7A4C', marginRight: 6 }} />
            <Text style={{ color: '#7A8699', fontWeight: '600', fontSize: 12, flex: 1 }}>{streaming ? 'Live' : 'Connected'}</Text>
            {/* Same Replay chip as the landscape split: in portrait the bottom
                bar (and its Replay tool) hides behind this sheet, so without
                it a portrait scorer had no replay button once the prompt
                expired. */}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={replayState === 'playing' ? 'Skip replay' : replayState?'Cancel preparation':'Show replay'}
              hitSlop={6}
              onPress={replayState ? tapStopReplay : tapReplay}
              onLongPress={() => openReplayPicker()}
              style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999, backgroundColor: replayState ? '#D10F25' : '#0A1F44', opacity: pressed ? 0.8 : 1, marginRight: 6 })}
            >
              <Ionicons name={replayState === 'playing' ? 'play-skip-forward' : 'play-back'} size={14} color="#FFFFFF" />
              <Text style={{ color: '#FFFFFF', fontWeight: '800', fontSize: 12 }}>
                {replayState === 'playing' ? 'Skip replay' : replayState === 'preparing' ? 'Cancel' : 'Replay'}
              </Text>
            </Pressable>
            {/* Visible chooser beside the chip (not long-press-only):
                same ☰ as the prompt, available after it expires. */}
            {!mirror && !secondCameraPhone ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Choose a ball to replay"
                hitSlop={6}
                onPress={() => { markBack(); openReplayPicker(); }}
                style={({ pressed }) => ({ width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center', backgroundColor: '#FFC93C', opacity: pressed ? 0.8 : 1, marginRight: 6 })}
              >
                <Ionicons name="list" size={16} color="#0A1F44" />
              </Pressable>
            ) : null}
            <Round icon={panelSide ? 'chevron-forward' : 'chevron-down'} label="Hide scoring" onPress={() => { markBack(); setScoring(false); }} />
          </View>
          <ScrollView style={{ flex: 1, minHeight: 0 }} contentContainerStyle={{ padding: 12, gap: 10 }}>
            <ScoreHeader match={match} state={state} compact />
            <ScoringPanel key={`${match.setup.id}-${state.result ? 'result' : state.current.needs ?? 'pad'}`} match={match} state={state} compact cameraOpen {...(remote ? { actions: remote.actions } : {})} />
          </ScrollView>
        </View>
      ) : null}

      {/* One announcement stack under the top bar: live notices pile up here in
          order instead of floating on magic-number positions that could overlap.
          Hidden only while the Adjust panel is open. In the scoring split it
          stays over the video pane: hiding it there hid the "Show replay?"
          prompt, Preparing/Skip and every error from the person scoring in
          landscape — replay simply never appeared for them. */}
      {!adjustOpen ? (
      <View pointerEvents="box-none" style={{ position: 'absolute', top: upright ? insets.top + 66 : video.y + 48, left: upright ? insets.left + 10 : video.x + 10, right: splitOpen ? W * 0.46 + 10 : upright ? insets.right + 10 : W - video.x - video.w + 10, alignItems: 'center', gap: 8 }}>
        {replayState === 'playing' ? (
          <View style={{flexDirection:"row",gap:8}}>
          <Pressable onPress={() => { markBack(); tapStopReplay(); }} style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: 'rgba(11,18,38,0.85)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.25)', paddingHorizontal: 16, paddingVertical: 9, borderRadius: 999, opacity: pressed ? 0.8 : 1 })}>
            <Ionicons name="play-skip-forward" size={16} color="#FFF" />
            <Text style={{ color: '#FFF', fontWeight: '800' }}>Skip replay</Text>
          </Pressable>
          <Pressable onPress={tapReplay} style={{backgroundColor:'#102548',padding:10,borderRadius:20}}><Text style={{color:'white',fontWeight:'700'}}>Queue replay</Text></Pressable>
          </View>
        ) : null}
        {/* The graphic / slate dismiss buttons used to sit in this centred stack,
            big, over the middle of the picture (FAISAL, 2026-12-07: the scorer
            could not see his own screen). They now live small in the corner —
            see the corner stack below the announcement stack. */}
        {/* Keep status in the controls and the replay picture clean. */}
        {replayPickerOpen && !mirror && !secondCameraPhone ? (
          <ReplayBallPicker
            match={match}
            state={state}
            times={pickerData.times}
            pieces={pickerData.pieces}
            onPick={(eventIndex) => askReplayBall(eventIndex)}
            onClose={() => setReplayPickerOpen(false)}
          />
        ) : null}
        {replayState === 'preparing' ? (
          <View style={{ width: 180, alignItems: 'center', backgroundColor: RED, paddingVertical: 8, borderRadius: 999 }}>
            <Text style={{ color: '#FFF', fontWeight: '900', letterSpacing: 2 }}>Preparing replay…</Text><Pressable style={{padding:10}} onPress={tapStopReplay}><Text style={{color:'white'}}>Cancel</Text></Pressable>
          </View>
        ) : !mirror && !secondCameraPhone && replayPromptVisible({ suggest, recording, remote: !!remote, proActive: pro.active, recordOn }) ? (
          // Sibling pressables, never nested: a close X inside the prompt's
          // own Pressable let the tap bubble on web, so dismissing the
          // prompt also fired the replay it was dismissing.
          <View style={{ width: 220, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, backgroundColor: 'rgba(0,0,0,0.75)', borderWidth: 1.5, borderColor: '#FFC93C', paddingVertical: 10, borderRadius: 999 }}>
            <Pressable accessibilityRole="button" accessibilityLabel="Show replay" onPress={tapReplay} style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 8, opacity: pressed ? 0.8 : 1 })}>
              <Ionicons name="play-circle" size={20} color="#FFC93C" />
              <Text style={{ color: '#FFF', fontWeight: '800' }}>Show replay?</Text>
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel="Choose a ball to replay" hitSlop={10} onPress={() => { markBack(); openReplayPicker(); }}>
              <Ionicons name="list" size={18} color="#FFC93C" />
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel="Dismiss replay prompt" hitSlop={10} onPress={() => { markBack(); clearSuggest(); }}>
              <Ionicons name="close" size={18} color="rgba(255,255,255,0.7)" />
            </Pressable>
          </View>
        ) : null}
        {lastFailure && !message ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: 'rgba(11,18,38,0.88)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.25)', paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999 }}>
            <Ionicons name="alert-circle" size={15} color="#FF6B6B" />
            <Text numberOfLines={1} style={{ color: '#FFF', fontWeight: '700', fontSize: 12.5 }}>Replay nahi chala</Text>
            <Pressable accessibilityRole="button" accessibilityLabel="Retry replay" hitSlop={8} onPress={tapReplay}><Text style={{ color: '#FFC93C', fontWeight: '800', fontSize: 12.5 }}>Retry</Text></Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel="Dismiss" hitSlop={8} onPress={() => { markBack(); setLastFailure(null); }}><Ionicons name="close" size={15} color="rgba(255,255,255,0.7)" /></Pressable>
          </View>
        ) : null}
        {message && !resumeAsk ? (() => {
          const notice = cameraNotice(message);
          return (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={message}
              onPress={() => { markBack(); setMessage(null); }}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 7, maxWidth: '92%', backgroundColor: 'rgba(11,18,38,0.88)', borderWidth: 1, borderColor: notice.kind === 'error' ? 'rgba(255,107,107,0.55)' : 'rgba(255,255,255,0.25)', paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999 }}
            >
              <Ionicons name={notice.kind === 'success' ? 'checkmark-circle' : notice.kind === 'info' ? 'information-circle' : 'alert-circle'} size={15} color={notice.kind === 'success' ? '#4ADE80' : notice.kind === 'info' ? '#7FB3FF' : '#FF6B6B'} />
              <Text numberOfLines={1} style={{ color: '#FFF', fontWeight: '700', fontSize: 12.5, flexShrink: 1 }}>{notice.pill}</Text>
            </Pressable>
          );
        })() : null}
        {endFailed && !streaming ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={endRetryLabel(endFailedPlatforms).replace('■ ', '')}
            onPress={() => {
              const retry = endRetry.current;
              if (retry.length) endSessions(retry);
              else finishLive();
            }}
            style={{ width: '100%', maxWidth: 460, alignItems: 'center', backgroundColor: RED, paddingVertical: 13, borderRadius: 999, shadowColor: '#000', shadowOpacity: 0.3, shadowRadius: 12, elevation: 8 }}
          >
            <Text style={{ color: '#FFF', fontWeight: '900', fontSize: 15 }}>{endRetryLabel(endFailedPlatforms)}</Text>
          </Pressable>
        ) : null}
        {guardLevel === 'low' || guardLevel === 'critical' ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Storage low — open Videos to free space"
            onPress={() => { if (claimSheetNav()) router.push('/videos' as never); }}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 7, backgroundColor: guardLevel === 'critical' ? 'rgba(176,0,32,0.92)' : 'rgba(138,100,0,0.92)', paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999 }}
          >
            <Ionicons name="warning" size={15} color="#FFF" />
            <Text numberOfLines={1} style={{ color: '#FFF', fontWeight: '800', fontSize: 12.5 }}>
              Storage {guardLevel === 'critical' ? 'bhar gaya' : 'bhar raha hai'} · {recordingTimeText(guardMinutes)} recording bachi
            </Text>
          </Pressable>
        ) : null}
      </View>
      ) : null}

      {/* Dismiss chips for whatever is on the live — small, parked in the top-right
          corner of the picture, so they never cover the action (FAISAL, 2026-12-07).
          One chip per thing on air: the graphic, the break slate / sponsor ad. */}
      {!adjustOpen && !splitOpen && (graphic || adsState.breakSlate || adsState.activeAdId || mirror) ? (
        <View
          pointerEvents="box-none"
          // Below any announcement message: both stacks share the same
          // top, and a wide message slid under this chip (the mirror
          // "jud raha hai" message + chip overlapped, 2026-12-16).
          style={{ position: 'absolute', top: (upright ? insets.top + 66 : video.y + 48) + (message ? 44 : 0), right: upright ? insets.right + 10 : W - video.x - video.w + 10, alignItems: 'flex-end', gap: 6 }}
        >
          {graphic ? (
            <Pressable
              onPress={() => { markBack(); showGraphic(null); }}
              accessibilityLabel="Hide graphic"
              style={{ flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: 'rgba(11,18,38,0.85)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.35)', paddingHorizontal: 9, paddingVertical: 5, borderRadius: 999 }}
            >
              <Ionicons name="easel" size={13} color="#FFF" />
              <Ionicons name="close" size={13} color="#FFF" />
            </Pressable>
          ) : null}
          {mirror ? (
            <Pressable
              onPress={() => { markBack(); stopMirror(); }}
              accessibilityLabel="Hide mirror live"
              style={{ flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: 'rgba(11,18,38,0.85)', borderWidth: 1, borderColor: '#FFC93C', paddingHorizontal: 9, paddingVertical: 5, borderRadius: 999 }}
            >
              <Ionicons name="copy-outline" size={13} color="#FFC93C" />
              <Text style={{ color: '#FFF', fontWeight: '800', fontSize: 11 }}>{mirrorState === 'playing' ? 'Mirror' : mirrorState === 'reconnecting' ? 'Mirror dobara jud raha hai' : 'Mirror jud raha hai'}</Text>
              <Ionicons name="close" size={13} color="#FFF" />
            </Pressable>
          ) : null}
          {adsState.breakSlate || adsState.activeAdId ? (
            <Pressable
              onPress={() => {
                markBack(); // 35C: chip-dismiss fallthrough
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
      {!adjustOpen && !splitOpen && !mirror && adsState.tickerOn && tickerText ? (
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
          {/* The composed text the stream shows (tournament scores
              included), wrapped in full — the old one-line chip cut a
              long ticker off with an ellipsis (issue 21). */}
          <Text style={{ color: '#FFFFFF', fontWeight: '800', fontSize: 14, flexShrink: 1 }}>
            {tickerText}
          </Text>
          <Ionicons name="move" size={14} color="#9FB0C9" />
        </View>
      ) : null}


      {/* The Adjust panel: while it is open, every other control above is hidden —
          the clean picture and this panel are all that is on screen. */}
      {adjustOpen ? <AdjustPanel grade={grade} locked={gradeLocked} onChange={changeGrade} onToggleLock={toggleGradeLock} onClose={() => setAdjustOpen(false)} /> : null}
      {/* 40C: screen-level, like the scoring sheet's modal-level absorb
          (39C) — inside the panel alone it left the picture above the
          panel exposed, so the Adjust tool's second tap landed there
          (a focus tap) instead of being eaten. */}
      <OpenAbsorb open={adjustOpen} />

      {/* 44C: absorbKey also carries the active ad / sponsor bug — a
          remote pick adds the bug row's 'On the live picture' sub-line,
          shifting every row below it unstamped. */}
      <Sheet visible={graphicsOpen} title="Graphics, Ads & Ticker" onClose={() => setGraphicsOpen(false)} absorbKey={`${graphicSlotsFor(state).map((g) => `${g.slot}${g.available ? '' : '!'}`).join(',')}|${tableData ? 'table' : ''}|${adsState.ads.map((a) => `${a.id}:${a.kind}:${a.name}`).join(',')}|${model.clashAdjusted ? 'clash' : ''}|${replayState ?? ''}|${adsState.activeAdId ?? ''}|${adsState.sponsorBugAdId ?? ''}|${mirror ? mirrorState ?? 'on' : ''}`}>
        <Group title="Graphics" footer="Tap to show on the live, tap again to hide. Long-press shows for 10 seconds.">
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, padding: 12 }}>
            {/* Fixed slots (FAISAL, 2026-12-18): same buttons, same
                places after every ball/wicket/over — unavailable
                graphics (and Points table outside a tournament) stay
                dimmed in their slot instead of vanishing and letting
                Replay jump up into the gap. */}
            {graphicSlotsFor(state, { tableAvailable: !!tableData }).map((g) => (
              <GraphicTile
                key={g.slot}
                icon={g.icon}
                label={g.label+' · hold for 10s'}
                active={graphic === g.id}
                disabled={!g.available}
                onPress={() => { showGraphic(graphic === g.id ? null : g.id); markBack(); setGraphicsOpen(false); }}
                onLongPress={() => { showGraphic(g.id, 10); markBack(); setGraphicsOpen(false); }}
              />
            ))}
            {/* Replay lives in Quick Graphics on every other surface; this
                sheet was the one place it was missing. Close first, so the
                Preparing pill / refusal message is not hidden behind it. */}
            {/* While playing this tile is Skip, like the rail/split/chip:
                it used to queue a second showing of the same moment behind
                the one on screen (active look, but askReplay only guards
                preparing), so the replay played twice unasked. */}
            <GraphicTile label={replayState === 'playing' ? 'Skip replay' : replayState === 'preparing' ? 'Cancel' : 'Replay'} active={!!replayState} onPress={() => { markBack(); setGraphicsOpen(false); if (replayState === 'preparing') tapStopReplay(); else if (replayState === 'playing') tapStopReplay(); else askReplay(); }} />
            <GraphicTile label="Hide replay" active={false} onPress={() => { markBack(); setGraphicsOpen(false); stopReplay(); }} />
            {/* Same fixed order as BroadcastControls/RemoteDesk
                (Replay, Hide replay, Replay ball): the chooser is
                on the graphics sheet too, not only on the prompt
                (FAISAL, 2026-12-19 — update every surface). Close
                the sheet first so the picker is not behind it. */}
            <GraphicTile label="Replay ball" active={replayPickerOpen} onPress={() => { markBack(); setGraphicsOpen(false); openReplayPicker(); }} />
          </View>
        </Group>
        <Group title="Score bar">
          <Row first icon="eye-outline" colour="#2F6FE4" title="Show score bar" right={<Toggle value={!hideBar} onChange={(v) => setHideBar(!v)} />} />
          <Row icon="albums-outline" colour="#E08A1E" title="Size" right={<Choices value={plan?.barSize ?? 'small'} options={[['small', 'Small'], ['medium', 'Medium']]} onChange={(v) => changePlan({ barSize: v })} />} />
          <Row icon="pause-circle-outline" colour="#101B3A" title="Match will be continued slate" sub="Show break screen on stream" right={<Toggle value={adsState.breakSlate} onChange={(v) => { if (v && mirror) setMessage('Mirror chal raha hai — break slate doosre phone se chalega.'); else setBreakSlate(v); }} />} />
          <Row icon="film-outline" colour="#101B3A" title="Break highlights" sub="During the break, the slate cycles into the finished innings' highlights" right={<Toggle value={adsState.breakHighlights} onChange={(v) => setBreakHighlights(v)} />} />
          <Row icon="newspaper-outline" colour="#101B3A" title="Tournament scores in ticker" sub="Other live matches of this tournament join the ticker's loop" right={<Toggle value={adsState.tickerScores} onChange={(v) => setTickerScores(v)} />} />
          {model.clashAdjusted ? (
            <Text style={{ color: '#8A6D1F', fontSize: 12, fontWeight: '600', paddingHorizontal: 4 }}>
              Kit clash: dono teams ke rang bohat qareeb hain — graphics par away colour adjust kar diya hai taake scoreboard saaf parha jaye. Teams ke apne rang nahi badle.
            </Text>
          ) : null}
          <Row icon="flag-outline" colour="#101B3A" title="End-of-over graphic" sub="Shows itself for a few seconds after every over" right={<Toggle value={adsState.endOfOverGraphic} onChange={(v) => setEndOfOverGraphic(v)} />} />
        </Group>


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

        <Group title="Mirror live / video (doosra phone)" footer="Ek phone live kare, ye phone usi live ko dikha kar apni live kare — Facebook se YouTube, YouTube se Facebook, ya wahi platform (YouTube se YouTube, Facebook se Facebook) bhi chalega. Reel, shorts ya recorded video ka link bhi chalega; video khatam ho kar dobara chalti rahegi, Hide se band hogi. Scoring ek hi jagah hogi, scoreboard usi picture mein hoga. Naya source lagane ke liye Switch source dabayen. Hide se local camera aur pehle wali mic setting wapas aayegi.">
          <Row
            first
            icon="copy-outline"
            colour="#1877F2"
            title={mirror ? mirror.label : 'Doosre phone ki live / video dikhayen'}
            sub={mirror ? (mirrorState === 'playing' ? 'Mirror chal raha hai' : mirrorState === 'reconnecting' ? 'Mirror ruk gaya hai — dobara jud raha hai' : 'Mirror jud raha hai…') : 'Facebook ya YouTube ki live, reel ya video ka link lagayen'}
            right={
              <RowButton
                tone={mirror ? 'plain' : 'primary'}
                label={mirror ? 'Hide' : mirrorBusy ? 'Jud raha hai…' : 'Show'}
                onPress={() => {
                  if (mirror) stopMirror();
                  else showOrSwitchMirror();
                }}
              />
            }
            below={
              <View style={{ gap: 8 }}>
                <TextInput
                  editable={!mirrorBusy}
                  value={mirrorLink}
                  onChangeText={setMirrorLink}
                  placeholder={mirror ? 'Naya live / reel / video link yahan lagayen' : 'https://www.facebook.com/… ya https://youtu.be/…'}
                  placeholderTextColor="#8A8A93"
                  autoCapitalize="none"
                  autoCorrect={false}
                  style={{ borderWidth: 1, borderColor: '#D6D4CC', borderRadius: 10, padding: 10, fontSize: 13, color: '#111', backgroundColor: '#FAF9F5' }}
                />
                {mirror ? (
                  <RowButton tone="primary" label={mirrorBusy ? 'Jud raha hai…' : 'Switch source'}
                    onPress={showOrSwitchMirror} />
                ) : null}
              </View>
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
              // One picker at a time: a double tap opened two and
              // added the same ad twice.
              if (addAdBusyRef.current) return;
              addAdBusyRef.current = true;
              void DocumentPicker.getDocumentAsync({ type: ['image/*', 'video/*'], copyToCacheDirectory: true }).then((res) => {
                if (res.canceled || !res.assets?.[0]) return;
                const asset = res.assets[0];
                const isVideo = (asset.mimeType ?? '').startsWith('video/') || /\.(mp4|mov|mkv|webm)$/i.test(asset.name ?? asset.uri);
                return addBroadcastAd({
                  name: asset.name || (isVideo ? 'Video Ad' : 'Image Ad'),
                  kind: isVideo ? 'video' : 'image',
                  uri: asset.uri,
                });
              }).catch(() => setMessage('Could not save this sponsor ad. Check the available storage.')).finally(() => { addAdBusyRef.current = false; });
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
                        if (!active && mirror) { setMessage('Mirror chal raha hai — ad doosre phone se chalega, wahi picture yahan dikhegi.'); return; }
                        setActiveBroadcastAd(active ? null : ad.id);
                        if (!active) { markBack(); setGraphicsOpen(false); }
                      }}
                    />
                    <Pressable hitSlop={8} accessibilityLabel={`Remove ${ad.name}`} onPress={() => { if (Date.now() - lastAdRemoveAt.current < 400) return; lastAdRemoveAt.current = Date.now(); removeBroadcastAd(ad.id); }} style={{ padding: 6 }}>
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

      {/* 42C: this sheet had no absorbKey at all — rows insert/remove
          while it is open (Camera 2 connects, WiFi appears, watch
          links land when the live starts, voice rows, streaming
          footer), shifting Restart camera and the toggles below
          under a tap aimed at the old spot. */}
      <Sheet visible={settings} title="Live settings" onClose={() => setSettings(false)} absorbKey={`${streaming ? 'live' : ''}|${plan?.facebook ?? ''}|${hasSecondCamera ? 'cam2' : ''}|${lanIp ? 'wifi' : ''}|${watch[0] ? 'yt' : ''}${watch[1] ? 'fb' : ''}|${voice.on ? 'voice' : ''}|${feedStatus}|${feedQualityState}|${isSecondCamera ? 'second' : ''}${secondCamera ? 'cam2on' : ''}|${remote ? 'remote' : ''}|${teamCode ?? ''}`}>
        {remote ? (
          <Group title="Live" footer="The owner's account. They can change it on their phone.">
            <Row first icon="radio-outline" colour={RED} title="Going live to" value="Owner's account" />
          </Group>
        ) : (
          <Group title="Live" footer={streaming ? 'Some choices cannot change while live.' : undefined}>
            <Row first icon="options-outline" colour="#6C4BD8" title="Go live to" sub={plan ? `YouTube: ${routeText(plan.youtube)} · Facebook: ${routeText(plan.facebook)}` : undefined} {...(streaming || preparing ? {} : { onPress: () => setWhereOpen(true) })} />
            {plan?.facebook === 'account' ? <Row icon="logo-facebook" colour="#1877F2" title="Facebook audience" below={<Choices<FbPrivacy> fill value={plan.fbPrivacy ?? 'EVERYONE'} disabled={streaming} options={[['EVERYONE', 'Public'], ['ALL_FRIENDS', 'Friends'], ['SELF', 'Only me']]} onChange={(v) => changePlan({ fbPrivacy: v })} />} /> : null}
            <Row icon="phone-landscape-outline" colour="#2F6FE4" title="Orientation" value="Landscape" />
            <Row icon="sparkles-outline" colour="#6C4BD8" title="Quality" right={<Choices value={String(quality)} disabled={streaming} options={[['1080', '1080p'], ['720', '720p']]} onChange={(v) => changePlan({ quality: v === '720' ? 720 : 1080 })} />} />
            {/* Frame rate lived only in main Settings (FAISAL, 2026-12-20):
                every live-related setting belongs in this sheet too. */}
            <Row icon="speedometer-outline" colour="#2F6FE4" title="Frame rate" sub="60 needs a strong phone; it drops to 30 by itself if the phone cannot keep up" below={<Choices fill value={String(fps)} disabled={streaming} options={[['30', '30 fps'], ['60', '60 fps']]} onChange={(v) => changePlan({ fps: v === '60' ? 60 : 30 })} />} />
          </Group>
        )}

        {/* Accounts + both long sign-ins, same group as main Settings
            (FAISAL, 2026-12-20) — owner phone only; a joined camera
            streams on the owner's account and holds no secrets. */}
        {remote ? null : <AccountsGroup hideGoLiveTo />}

        <Group title="Scoreboard" footer="Design is match ka hai — badalte hi stream par lag jayega.">
          {remote ? null : (
            <Row
              first
              icon="color-palette-outline"
              colour="#6C4BD8"
              title="Scoreboard design"
              sub="How the score looks on the stream"
              value={DESIGNS.find((d) => d.id === designParts(match.designId).style)?.name ?? 'Broadcast'}
              onPress={() => setDesignOpen(true)}
            />
          )}
          <Row
            first={!!remote}
            icon="expand-outline"
            colour="#E08A1E"
            title="Overall scoreboard scale"
            sub="How big the scoreboard itself sits, on the stream and the live page"
            below={<Choices<ScoreboardSize> fill value={boardSize.size} options={[['small', 'Chhota'], ['normal', 'Normal'], ['large', 'Bara']]} onChange={(v) => void setScoreboardSize(v)} />}
          />
          {/* Also in the Graphics sheet's Score bar group — duplicated
              here so Live settings holds every live choice (2026-12-20). */}
          <Row icon="albums-outline" colour="#E08A1E" title="Score bar height" sub="Small ▬  ·  Medium ▰" below={<Choices fill value={plan?.barSize ?? 'small'} options={[['small', 'Small'], ['medium', 'Medium']]} onChange={(v) => changePlan({ barSize: v })} />} />
        </Group>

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
                    ? 'No link to Camera 1 yet — check internet on both phones, or put both on the same WiFi/hotspot'
                    : 'Connecting to Camera 1…'
                : secondCamera
                  ? `Camera 2 is connected · ${feedQualityLabel[feedQualityState]}`
                  : 'No second camera yet — open the camera on a second phone with the same team code'
            }
          />
          {hasSecondCamera && !isSecondCamera ? (
            <Row icon="swap-horizontal-outline" colour="#2F6FE4" title="Live angle" sub={angle === 2 ? 'Camera 2 is live on the stream' : 'Camera 1 is live on the stream'} right={<Choices value={String(angle)} options={[['1', 'Cam 1'], ['2', 'Cam 2']]} onChange={(v) => switchAngle(v === '2' ? 2 : 1)} />} />
          ) : null}
          {lanIp ? null : <Row icon="wifi-outline" colour="#E08A1E" title="No WiFi / hotspot" sub="Camera 2 will use the internet road — same WiFi/hotspot is faster" />}
        </Group>

        {remote ? null : (
          <Group title="Recording" footer="The phone records clean camera video only — no scoreboard burned in (about 2 GB an hour at 1080p). The graphics version stays on YouTube when you stream there.">
            <Row first icon="play-back" colour={RED} title="Instant replay" sub="Records by itself" right={<Toggle value={plan?.record ?? true} onChange={(v) => changePlan({ record: v })} />} />
            <Row icon="download-outline" colour="#1E7A4C" title="Save full match video" sub="Clean camera video to the gallery when you leave" right={<Toggle value={!!plan?.saveFull} onChange={(v) => changePlan({ saveFull: v, ...(v ? { record: true } : {}) })} />} />
          </Group>
        )}

        <Group title="Camera">
          <Row first icon="refresh" colour="#2F6FE4" title="Restart camera" sub="If the picture is black or stuck" onPress={() => { markBack(); setSettings(false); tries.current = 0; restartCamera(); }} />
        </Group>

        <Group title="Sound" footer="Commentary plays on the phone speaker; with the mic on, the live hears it too.">
          <Row first icon="mic-outline" colour="#1E7A4C" title="Microphone" right={<Toggle value={mic} onChange={(v) => changePlan({ mic: v })} />} />
          <Row icon="megaphone-outline" colour="#E08A1E" title="Commentary" right={<Toggle value={voice.on} onChange={(v) => setVoicePrefs({ on: v })} />} />
          {voice.on ? <Row icon="language-outline" colour="#2F6FE4" title="Language" right={<Choices value={voice.lang} options={[['ur', 'Urdu'], ['en', 'English']]} onChange={(v) => setVoicePrefs({ lang: v })} />} /> : null}
          {voice.on ? <Row icon="chatbubbles-outline" colour="#E08A1E" title="Style" right={<Choices value={voice.style === 'short' ? 'short' : 'full'} options={[['full', 'Full'], ['short', 'Short']]} onChange={(v) => setVoicePrefs({ style: v })} />} /> : null}
          {voice.on ? <Row icon="list-outline" colour="#8A8A93" title="Every ball" right={<Toggle value={voice.everyBall} onChange={(v) => setVoicePrefs({ everyBall: v })} />} /> : null}
          {voice.on ? <Row icon="people-outline" colour="#E08A1E" title="Crowd sound" right={<Toggle value={voice.crowd} onChange={(v) => setVoicePrefs({ crowd: v })} />} /> : null}
          {/* Owner only: pushing a route over a joined camera risks its feed. */}
          {remote ? null : <Row icon="mic-circle-outline" colour="#6C4BD8" title="My voice clips" onPress={() => { if (!claimSheetNav()) return; setSettings(false); router.push('/voice' as never); }} />}
        </Group>

        <Group title="Share" footer="Only you see these, not the live video.">
          {!streaming && lastBroadcast ? <Row icon="logo-youtube" colour="#FF0000" title="Last YouTube broadcast" sub={lastBroadcast} onPress={()=>{shareLink(lastBroadcast);}} /> : null}
          {streaming && watch[0] ? <Row first icon="logo-youtube" colour="#FF0000" title="YouTube live link" onPress={() => shareLink(watch[0])} /> : null}
          {watch[1] ? <Row first={!watch[0]} icon="logo-facebook" colour="#1877F2" title="Facebook live link" onPress={() => shareLink(watch[1])} /> : null}
          <Row first={!watch[0] && !watch[1]} icon="stats-chart" colour="#6C4BD8" title="Live score link" sub="Score only, no video" onPress={() => shareLink(`${match.setup.title}: live score ${liveUrl(match.liveCode)}`)} />
          {teamCode && !remote ? <Row icon="key-outline" colour="#B98A1E" title="Team code" sub={teamCode} onPress={() => shareLink(`${match.setup.title}: join with this code (your team only)\n${teamCode}`)} /> : null}
          {remote ? <Row icon="key-outline" colour="#B98A1E" title="Joined code" sub={remote.code} onPress={() => shareLink(remote.code)} /> : null}
        </Group>

        <Group title="Error log" footer="Camera screen par sirf chhota pill aata hai — poori wajah is match ki log file mein likhi jati hai.">
          <Row
            first
            icon="list-outline"
            colour="#8A8A93"
            title="Match error log"
            sub={logCount === null ? 'Is match ke errors ki file' : logCount === 0 ? 'Abhi koi error nahi' : `${logCount} entries — share karne ke liye tap karen`}
            onPress={() => {
              void (async () => {
                const entries = await loadMatchLog(match.setup.id);
                const uri = await matchLogFileUri(match.setup.id).catch(() => null);
                if (uri && (await Sharing.isAvailableAsync().catch(() => false))) {
                  await Sharing.shareAsync(uri, { mimeType: 'text/plain', dialogTitle: 'Match error log' }).catch(() => undefined);
                } else {
                  shareLink(formatLog(match.setup.title, entries));
                }
              })();
            }}
          />
        </Group>

        {remote ? null : (
          <Group title="Match">
            <Row first icon="create-outline" colour={RED} title="Edit match" sub="Overs, players, any ball" onPress={() => { if (!claimSheetNav()) return; setSettings(false); router.push(`/edit/${match.setup.id}` as never); }} />
            <Row icon="film-outline" colour="#6C4BD8" title="Match videos" sub="Recordings on this phone — watch, share, delete" onPress={() => { if (!claimSheetNav()) return; setSettings(false); router.push('/videos' as never); }} />
            <Row icon="help-circle-outline" colour="#8A8A93" title="Facebook live is private?" sub="Set the app's visibility to Public" onPress={() => void Linking.openURL('https://www.facebook.com/settings/?tab=business_tools').catch(() => setMessage('Facebook settings could not be opened on this phone.'))} />
            <Row icon="logo-youtube" colour="#FF0000" title="Turn on YouTube live" sub="Channel par live streaming on karen" onPress={() => void Linking.openURL('https://www.youtube.com/features').catch(() => setMessage('YouTube settings could not be opened on this phone.'))} />
          </Group>
        )}
      </Sheet>

      {/* Scoreboard design for THIS match, from Live settings (FAISAL,
          2026-12-20): picking applies to the stream at once through the
          store (updateLook) — no leaving the camera. The standing design
          for new matches stays in main Settings → Scoreboard design. */}
      <Sheet visible={designOpen} title="Scoreboard design" onClose={() => setDesignOpen(false)}>
        <View style={{ height: Math.max(320, winH * 0.72) }}>
          <DesignPicker
            designId={match.designId}
            names={[match.setup.teams[0].name, match.setup.teams[1].name]}
            shorts={[match.setup.teams[0].short, match.setup.teams[1].short]}
            colours={match.teamColours}
            onChange={(id) => {
              void updateLook(match.setup.id, { designId: id }).catch(() => setMessage('Design save nahi hua — dobara try karen.'));
            }}
          />
        </View>
      </Sheet>

      <Modal visible={resumeAsk} transparent animationType="fade" supportedOrientations={['portrait', 'landscape']} onRequestClose={() => { markBack(); setResumeAsk(false); }}>
        <View pointerEvents={resumeAsk ? 'auto' : 'none'} style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', justifyContent: 'center', alignItems: 'center', padding: 24 }}>
          <View style={{ backgroundColor: '#FFF', borderRadius: 22, padding: 20, width: '100%', maxWidth: 380, gap: 12 }}>
            <Text style={{ fontWeight: '900', fontSize: 18, color: '#111' }}>Resume previous live?</Text>
            <Text style={{ color: '#555', fontSize: 13, lineHeight: 19 }}>
              {message ?? 'Reconnect to the existing YouTube or Facebook live link, or start a new broadcast.'}
            </Text>
            <Pressable
              onPress={() => {
                markBack(); setResumeAsk(false);
                void startFreshOrResumed('resume');
              }}
              style={{ backgroundColor: GREEN, paddingVertical: 13, borderRadius: 999, alignItems: 'center' }}
            >
              <Text style={{ color: '#FFF', fontWeight: '800', fontSize: 15 }}>Yes, resume same link</Text>
            </Pressable>
            <Pressable
              onPress={() => {
                markBack(); setResumeAsk(false);
                void startFreshOrResumed('new');
              }}
              style={{ backgroundColor: '#F0EFEA', paddingVertical: 13, borderRadius: 999, alignItems: 'center' }}
            >
              <Text style={{ color: '#111', fontWeight: '800', fontSize: 15 }}>Start new live</Text>
            </Pressable>
            <Pressable onPress={() => { markBack(); setResumeAsk(false); }} style={{ paddingVertical: 6, alignItems: 'center' }}>
              <Text style={{ color: '#777', fontWeight: '700' }}>Cancel</Text>
            </Pressable>
          </View>
          {/* 45C: the message line's height moves the buttons; a message landing while the dialog sits open re-arms the absorb. */}
          <OpenAbsorb key={message ?? ''} open={resumeAsk} />
        </View>
      </Modal>

      <Modal visible={stopAsk} transparent animationType="fade" supportedOrientations={['portrait', 'landscape']} onRequestClose={() => { markBack(); setStopAsk(false); }}>
        <View pointerEvents={stopAsk ? 'auto' : 'none'} style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', justifyContent: 'center', alignItems: 'center', padding: 24 }}>
          <View style={{ backgroundColor: '#FFF', borderRadius: 22, padding: 20, width: '100%', maxWidth: 380, gap: 12 }}>
            <Text style={{ fontWeight: '900', fontSize: 18, color: '#111' }}>Pause or end live?</Text>
            <Text style={{ color: '#555', fontSize: 13, lineHeight: 19 }}>
              Keep streaming the break slate so viewers can stay on this link, or end the broadcast.
            </Text>
            <Pressable
              onPress={() => {
                markBack(); setStopAsk(false);
                toggleLiveBreak(!adsState.breakSlate);
              }}
              style={{ backgroundColor: '#101B3A', paddingVertical: 13, borderRadius: 999, alignItems: 'center' }}
            >
              <Text style={{ color: '#FFC93C', fontWeight: '800', fontSize: 15 }}>{adsState.breakSlate ? 'Continue match' : 'Pause and show break slate'}</Text>
            </Pressable>
            <Pressable
              onPress={() => {
                markBack(); setStopAsk(false);
                finishLive();
              }}
              style={{ backgroundColor: RED, paddingVertical: 13, borderRadius: 999, alignItems: 'center' }}
            >
              <Text style={{ color: '#FFF', fontWeight: '800', fontSize: 15 }}>End match live</Text>
            </Pressable>
            <Pressable onPress={() => { markBack(); setStopAsk(false); }} style={{ paddingVertical: 6, alignItems: 'center' }}>
              <Text style={{ color: '#777', fontWeight: '700' }}>Keep streaming</Text>
            </Pressable>
          </View>
          {/* 45C: a remote slate toggle flips Pause/Continue in the same spot while this dialog sits open; the flip re-arms the absorb so a tap aimed at the old label is eaten. */}
          <OpenAbsorb key={adsState.breakSlate ? 'slate' : 'match'} open={stopAsk} />
        </View>
      </Modal>

      <Modal visible={whereOpen} transparent animationType="fade" supportedOrientations={['portrait', 'landscape']} onRequestClose={() => { if (!liveSetupBusyRef.current) { markBack(); setWhereOpen(false); } }}>
        {keys && plan ? (
          <View pointerEvents={whereOpen ? 'auto' : 'none'} style={{ flex: 1 }}>
          {/* 46C: keyed by open — the draft froze at first mount
              inside the closed Modal, so cancelled edits reopened
              armed and a Save overwrote plan changes made since
              (quality/mic/record) with the stale draft. */}
          <LiveSetup
            key={whereOpen ? 'open' : 'closed'}
            keys={keys}
            plan={plan}
            title={title}
            onClose={() => setWhereOpen(false)}
            onBusyChange={(b) => { liveSetupBusyRef.current = b; }}
            onSave={async (k, pl, name) => {
              // saveLiveSetup saves the plan first and on its own, so a stream-key write the
              // phone refuses can no longer veto the destination (the old keys-first order
              // silently lost the whole save). A keys failure comes back as a warning line.
              const { keysWarning } = await saveLiveSetup(k, pl);
              setKeys(k);
              setPlan(pl);
              setTitle(name);
              markBack(); setWhereOpen(false);
              if (keysWarning) setMessage(keysWarning);
            }}
          />
          <OpenAbsorb open={whereOpen} />
          </View>
        ) : null}
      </Modal>
    </View>
  );
}


const routeText = (r: LivePlan['youtube']) => (r === 'account' ? 'account' : r === 'key' ? 'stream key' : 'off');

/**
 * The LIVE pill's elapsed clock. Its one-second tick lives in here, not in
 * CameraStudio: the tick used to re-render the whole studio screen (scoring
 * split, overlay capture, sheets) every second of a live for one text node —
 * steady JS-thread work and heat for nothing.
 */
function LiveClock({ since }: { since: number | null }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!since) return undefined;
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(tick);
  }, [since]);
  const elapsed = since ? Math.max(0, Math.floor((now - since) / 1000)) : 0;
  return <>{`${String(Math.floor(elapsed / 60))}:${String(elapsed % 60).padStart(2, '0')}`}</>;
}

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
function Tool({ icon, text, label: name, onPress, onLongPress, tone, active }: { icon?: keyof typeof Ionicons.glyphMap; text?: string; label: string; onPress: () => void; onLongPress?: () => void; tone?: string; active?: boolean }) {
  return (
    <Pressable accessibilityLabel={name} hitSlop={4} onPress={onPress} onLongPress={onLongPress} style={({ pressed }) => ({ alignItems: 'center', gap: 2, opacity: pressed ? 0.7 : 1 })}>
      <View style={{ width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: tone ?? (active ? '#FFC93C' : 'rgba(11,18,38,0.6)'), borderWidth: 1, borderColor: 'rgba(255,255,255,0.22)' }}>
        {icon ? <Ionicons name={icon} size={21} color={active && !tone ? '#111' : '#FFF'} /> : <Text style={{ color: active ? '#111' : '#FFF', fontWeight: '800', fontSize: 13 }}>{text}</Text>}
      </View>
      <Text style={label}>{name}</Text>
    </Pressable>
  );
}

/** A bottom sheet in the app's settings style, for the camera screen (works turned sideways). */
function Sheet({ visible, title, onClose, absorbKey, children }: { visible: boolean; title: string; onClose: () => void; absorbKey?: string; children: ReactNode }) {
  const c = useColors();
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} transparent animationType="slide" supportedOrientations={['portrait', 'landscape']} onRequestClose={() => { markBack(); onClose(); }}>
      <View pointerEvents={visible ? 'auto' : 'none'} style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'flex-end' }}>
        <Pressable accessibilityLabel="Close" onPress={() => { markBack(); onClose(); }} style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }} />
        <View style={{ backgroundColor: c.bg, borderTopLeftRadius: 24, borderTopRightRadius: 24, maxHeight: '92%', width: '100%', maxWidth: 620, alignSelf: 'center', overflow: 'hidden' }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 18, paddingVertical: 14, backgroundColor: '#101B3A' }}>
            <Text style={{ flex: 1, fontWeight: '800', fontSize: 19, color: '#FFF' }}>{title}</Text>
            <Pressable accessibilityLabel="Close" onPress={() => { markBack(); onClose(); }} hitSlop={10} style={{ width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.16)' }}>
              <Ionicons name="close" size={20} color="#FFF" />
            </Pressable>
          </View>
          <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: insets.bottom + 16 }}>{children}</ScrollView>
        </View>
        {/* 41C: absorbKey re-arms the absorb when the sheet's own
            layout shifts under an open sheet (graphic tiles derive
            from match state, ad rows from the catalog, rows
            — a tap aimed at the old spot landed
            on Replay/an ad Show that had slid into it. Remounting
            OpenAbsorb mount-open absorbs 350 ms; closed, it stays
            inert, so the next opening still absorbs via `open`. */}
        <OpenAbsorb key={absorbKey} open={visible} />
      </View>
    </Modal>
  );
}

/**
 * One background gallery save per match at a time, and never the same
 * piece set twice: leaving, reopening and leaving again while the
 * first whole-match join was still running started a second join of
 * the same pieces — two muxers heating the phone and two identical
 * gallery copies. A close that lands mid-save is queued, not dropped:
 * it re-reads the match afterwards, so a tail recorded in between
 * still reaches the gallery, while an unchanged piece set (the stamp
 * of the last successful save) is skipped instead of duplicated. A
 * failed save records no stamp, so the queued close retries it.
 */
const saveFullInFlight = new Map<string, Promise<void>>();
const saveFullPending = new Set<string>();
const saveFullSavedStamp = new Map<string, string>();

function saveFullVideo(matchId: string): Promise<void> {
  // Canonical key, as matchVideo's in-flight join keys it (45B):
  // id forms of one match (' m1 ' / 'm1') claimed different slots
  // and joined concurrently, landing two gallery copies (46B).
  matchId = canonicalId(matchId);
  const running = saveFullInFlight.get(matchId);
  if (running) {
    saveFullPending.add(matchId);
    return running;
  }
  const work = (async () => {
    try {
      await saveFullVideoOnce(matchId);
    } finally {
      saveFullInFlight.delete(matchId);
      if (saveFullPending.delete(matchId)) void saveFullVideo(matchId).catch(() => undefined);
    }
  })();
  saveFullInFlight.set(matchId, work);
  return work;
}

/** After the camera closes: the whole match (every recording piece) as one clean video in the gallery. */
async function saveFullVideoOnce(matchId: string): Promise<void> {
  matchId = canonicalId(matchId); // saved-stamp key, as saveFullVideo keys it
  const m = getMatch(matchId);
  // The sole local recording is clean camera video — no scoreboard burned in.
  // (Legacy dual-recording matches keep their ordinary pieces here; see
  // recordingPieces in engine/storage.)
  const pieces = recordingPieces(m ?? { setup: { id: matchId, title: '' }, events: [] });
  if (!m || !pieces.length) return;
  // This exact piece set is already in the gallery (see saveFullVideo).
  const stamp = piecesStamp(m);
  if (saveFullSavedStamp.get(matchId) === stamp) return;
  // The tail is still being written (the camera was reopened inside
  // the close delay, or the close stamp never landed): the closed
  // pieces alone are only part of the match, and saving them now
  // put a partial copy in the gallery as the full match — then the
  // next close saved the whole thing beside it. Skip without a
  // stamp; the close that ends the tail saves the whole set once.
  if (hasOpenRecordingPiece(m)) return;
  // The same sweep plan the Videos screen joins with: joining every
  // piece whole duplicated the span a late-stamped piece claims over
  // its successor (or ran off its real frames) in the gallery keeper.
  const plan = fullVideoPlan(m);
  // Permission before the join, not after: this runs in the background
  // after leaving the camera, so asking only once a whole-match join
  // (minutes, gigabytes of working file) had finished popped the
  // dialog over whatever screen the scorer had moved to — and a
  // refusal threw the join away. Asked up front, a refusal costs
  // nothing; the pieces remain and Videos can save it in context.
  const perm = await MediaLibrary.requestPermissionsAsync(true).catch(() => null);
  if (!perm?.granted) return;
  // The last piece was stamped closed as the camera closed; its muxer
  // may still be finishing, and cutting now silently dropped the
  // match's ending from the gallery copy. This runs in the background,
  // so it can afford to wait for the file to become readable.
  const unreadable = await waitForReadableVideos(plan.map((x) => x.path), 15_000, finishingPiecePaths(pieces, plan.map((x) => x.path)));
  // A missing/unreadable piece is skipped by the cutter, not fatal:
  // joining anyway saved a partial copy as the full match and the
  // stamp below then blocked every retry, even once the piece
  // finished saving. This background save has no note to warn with,
  // so it does not land a partial at all and records no stamp —
  // the next camera close retries the whole set, and Videos
  // Download still hands out the partial with its warning.
  const planSizes = await videoFileSizes(plan.map((x) => x.path));
  if (unreadable.length || plan.some((x) => !((planSizes.get(x.path) ?? 0) > 0))) return;
  // 46C (45B flag): the join's working file goes in the cache, not
  // beside the source piece — a readable piece in a folder the app
  // cannot write (imported DCIM recording, root-level '/a.mp4' with
  // dir '') failed every attempt, and a join landed there sat
  // outside the app-owned delete guard, so the finally leaked a
  // whole-match file. Source dir only as no-cache fallback (the
  // highlights screens' 45B shape). A set change during this await
  // is caught by the post-join recheck below, like the join itself.
  const first = pieces[0]?.path ?? '';
  const dir = (await cacheDirectoryPath()) || first.slice(0, first.lastIndexOf('/'));
  // Two matches' joins in the shared cache in one millisecond must
  // not share a working name and mux over each other.
  const nonce = Math.random().toString(36).slice(2, 8);
  // The join is a working copy for the gallery, nothing references it
  // afterwards: left behind, every camera close added another
  // whole-match file (gigabytes) beside the pieces, invisible to the
  // Videos screen and never swept — including a timed-out attempt's
  // file, which the retry's success orphaned the same way. Delete
  // every attempt's file once the gallery has its copy (or cannot
  // take one: the pieces remain, and Videos can join again).
  const attempts: string[] = [];
  try {
    const out = await makeHighlightsReliable(plan, (attempt) => {
      const path = `${dir}/full-match-${String(Date.now())}-${nonce}-${String(attempt)}.mp4`;
      attempts.push(path);
      return path;
    });
    // The join took minutes: re-read the match before this copy is
    // stamped the full match. The camera reopened meanwhile (a new
    // tail open, or a new piece closed into the set), a piece was
    // deleted under the cutter (skipped, so the join is partial), or
    // the match itself went — landing the copy now put a partial in
    // the gallery as the whole match and the stamp then blocked the
    // retry, the pre-join checks' race one step later. Discard with
    // no stamp: the close that ends the new tail (queued behind this
    // save if it already landed) saves the whole set once.
    const afterSizes = await videoFileSizes(plan.map((x) => x.path));
    if (plan.some((x) => !((afterSizes.get(x.path) ?? 0) > 0))) return;
    if ((await waitForReadableVideos(plan.map((x) => x.path), 0)).length) return;
    // Last, with no await between it and the copy: the set check.
    const now = getMatch(matchId);
    if (!now || hasOpenRecordingPiece(now) || piecesStamp(now) !== stamp) return;
    // saveToLibraryAsync was removed from the main entry in expo-media-library 58 (it throws);
    // Asset.create is the replacement. Permission was settled above.
    // 45C (44B flag): through fileUri, like every other gallery save —
    // a raw `file://${out}` resolved a '%'/'#' in the folder name to a
    // different or truncated name, so the gallery copy never landed.
    await MediaLibrary.Asset.create(fileUri(out));
    // Only a landed gallery copy counts as saved: a refusal or a
    // failed join above leaves the stamp unset, so the next camera
    // close tries again instead of skipping a save that never landed.
    saveFullSavedStamp.set(matchId, stamp);
  } finally {
    await deleteVideoFiles(attempts).catch(() => undefined);
  }
}
