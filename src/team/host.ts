import { localDisplay, localReplay } from './localReplay';
import { useSyncExternalStore } from 'react';
import { getRandomBytes } from 'expo-crypto';
import { facebookSaved, youTubeAccount } from '@/accounts/auth';
import { hasDestination, loadPlan } from '@/accounts/plan';
import { endFailedWarning, endSavedSessions, platformsOfSaved, platformsOfSessions, prepareLive, resumePrepared, savedSessions, serializeSessions } from '@/accounts/prepare';
import type { LiveSession } from '@/accounts/youtubeApi';
import { FEED_PORT, clearLiveAngle, setLiveAngle, type CameraAngle } from '@/live/cameraAngles';
import { getBroadcastAds } from '@/store/broadcastAds';
import { allMatches, editEvent, getMatch, recordIfBase, setLiveSession, setWatch, stateOf, subscribeMatches, undoIfBase } from '@/store/matches';
import { loadStreamKeys } from '@/store/streamKeys';
import { applyCommand } from './apply';
import { noteAutoSpeedDropped, suggestAutoSpeed } from '@/live/autoSpeed';
import { speedKeyStillMatches } from '@/live/speedBall';
import { TeamHost, keysFor } from './link';
import { refreshPro } from '@/pro/license';
import { FacebookChat, resolveFbChatTarget } from '@/live/facebookChat';
import { assignCamera, type CameraPresence } from './cameraRoles';
import { fitsPayload, canonicalId, canonicalCode, canonicalEnum } from '@/live/inputLimits';
import { LatestReplayGate, cameraControlRoute, lockCameraAds, lockFbChatRelay, mergeCameraControl, openCameraAds, openFbChatSend, readCameraControl, type CameraAdCatalog, type CameraControl, type CamOrder, type FbChatRelaySnapshot } from './protocol';

/** What the owner's phone knows about the camera phone of a match. */
export interface CamState {
  /** Last time the helper phone was heard from. */
  seenAt?: number;
  /**
   * Last time a CAMERA screen was heard from (its ads catalog, a go-live
   * ask, or a two-angle announce). seenAt alone cannot tell the camera
   * from a scoring phone, and a lone camera on mobile data never
   * announces (no LAN address), so replay presence needs this signal.
   */
  cameraSeenAt?: number;
  /** The camera phone asked to go live / stop. */
  asked?: 'request' | 'stop';
  /** True while the owner's phone is preparing the live (making it on YouTube / Facebook). */
  preparing?: boolean;
  /** The order last sent to the camera phone (addresses never kept here). */
  live?: boolean;
  problems?: string[];
  ads?: CameraAdCatalog;
  catalogSeenAt?: number;
  localControl?: CameraControl;
  /** The camera phones of this match, first announced = Camera 1 (the streamer). */
  cameras?: CameraPresence[];
  /** Which angle is live now (1 = main camera, 2 = second camera). */
  angle?: CameraAngle;
  /** How the second camera's link is doing, as the main camera last reported it. */
  feed?: 'connected' | 'connecting' | 'lost' | 'off';
  /** The measured feed rate, when the main camera reports it. */
  feedFps?: number;
  feedKbps?: number;
}

export type { CameraPresence };

/**
 * A camera not heard from for this long has left; it stops being offered as an angle.
 * Cameras announce every 20 s while their screen is open, so 45 s is two missed
 * announcements — a closed camera frees its role quickly, but one slow announce
 * never flaps the roles mid-match.
 */
const CAMERA_STALE_MS = 45_000;

const localCameras = new Map<string, number>();
const localControlTimes = new Map<string, number>();
/** Newest replay show/hide per match: a slow async Replay check must not land after a Hide. */
const replayGates = new Map<string, LatestReplayGate>();
function replayGateFor(id: string): LatestReplayGate {
  id = canonicalId(id);
  let gate = replayGates.get(id);
  if (!gate) {
    gate = new LatestReplayGate();
    replayGates.set(id, gate);
  }
  return gate;
}

export function registerLocalCamera(id: string): () => void {
  id = canonicalId(id);
  // Refcounted: two camera screens for one match (a remount overlap)
  // must not unregister the survivor when the first one leaves.
  localCameras.set(id, (localCameras.get(id) ?? 0) + 1);
  const match = getMatch(id);
  const host = match?.team ? hosts.get(id)?.host : undefined;
  if (match?.team && host) {
    const state = getBroadcastAds();
    setCam(id, { ads: { ads: state.ads.map(({ id, name, kind }) => ({ id, name, kind })), active: state.activeAdId, breakSlate: state.breakSlate, endOfOver: state.endOfOverGraphic, breakHighlights: state.breakHighlights, tickerScores: state.tickerScores, pointsTable: !!match.tournament, ...(localReplay.has(id)?{replayFeedback:localReplay.get(id)!}:{}) } });
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const left = (localCameras.get(id) ?? 1) - 1;
    if (left > 0) {
      localCameras.set(id, left);
      return;
    }
    localCameras.delete(id);
    setCam(id, { localControl: undefined });
  };
}

/**
 * The owner's own phone filming is Camera 1 by definition. Called with its camera id
 * and LAN address once the camera screen opens; without a LAN address (no WiFi or
 * hotspot) two angles cannot work from this phone, and the single camera is unaffected.
 */
export function setLocalCameraFeed(id: string, cameraId: string, ip: string | null): void {
  // No LAN address still registers: Camera 2 then reaches this phone
  // over the internet (WebRTC) instead of the local network.
  noteCamera(canonicalId(id), { id: canonicalId(cameraId), ip: ip && canonicalId(ip) ? canonicalId(ip) : '', port: FEED_PORT, seenAt: Date.now(), local: true });
}

/** The cameras of a match that are still around, oldest first. */
function liveCameras(id: string): CameraPresence[] {
  const now = Date.now();
  return (cams.get(canonicalId(id))?.cameras ?? []).filter((c) => now - c.seenAt < CAMERA_STALE_MS);
}

/**
 * A camera phone announced itself: assignCamera (cameraRoles.ts) decides the
 * roles — first camera streams, second feeds, a third is a spare, and in
 * "Stream + score" a joined phone is never the streamer. A spare announce
 * changes nothing; any other announce re-publishes the tailored orders.
 */
function noteCamera(id: string, presence: Omit<CameraPresence, 'role'>): void {
  id = canonicalId(id);
  const now = Date.now();
  const list = assignCamera(liveCameras(id), presence, getMatch(id)?.team?.ownerRole, now);
  if (!list) return;
  setCam(id, { cameras: list, ...(presence.local ? {} : { cameraSeenAt: now }) });
  publishCameraOrders(id);
  if (!presence.local) syncRecordSetting(id);
}

/**
 * The owner's Instant-replay setting, pushed to the joined camera whenever
 * it announces and the order it holds disagrees. The toggle used to reach
 * the camera only from the Owner panel's Live-setup save and at go-live:
 * flipping it in Settings (or before any live order existed) left the
 * camera recording — and offering replays — against the owner's setting
 * for the whole match. Announce runs every 20 s, so this self-heals.
 */
const recordSyncing = new Set<string>();
function syncRecordSetting(id: string): void {
  if (getMatch(id)?.team?.ownerRole !== 'score' || recordSyncing.has(id)) return;
  recordSyncing.add(id);
  void loadPlan({ youtube: false, facebook: false })
    .then((plan) => {
      const want = plan.record ?? true;
      if (getMatch(id)?.team?.ownerRole === 'score' && lastOrders.get(id)?.record !== want) {
        sendCameraControl(id, { record: want });
      }
    })
    .catch(() => undefined)
    .finally(() => recordSyncing.delete(id));
}

/** Settings flipped Instant replay: every joined camera hears it now, not at the next announce. */
export function sendRecordSettingToCameras(record: boolean): void {
  for (const id of hosts.keys()) {
    if (getMatch(id)?.team?.ownerRole === 'score') sendCameraControl(id, { record });
  }
}

const hosts = new Map<string, { host: TeamHost; secret: string; liveCode: string }>();
/** Is this still the host a command arrived on? An async check (Pro, plan,
 *  Facebook relay setup) that resolves after the secret rotated must not
 *  apply the old helper's command through the new host. */
const hostCurrent = (id: string, liveCode: string, secret: string): boolean => {
  const h = hosts.get(canonicalId(id));
  return !!h && canonicalCode(h.liveCode) === canonicalCode(liveCode) &&
    canonicalCode(h.secret) === canonicalCode(secret);
};
const sessions = new Map<string, LiveSession[]>();
let cams = new Map<string, CamState>();
const camListeners = new Set<() => void>();

function setCam(id: string, patch: Partial<CamState>): void {
  id = canonicalId(id);
  cams = new Map(cams);
  cams.set(id, { ...cams.get(id), ...patch });
  for (const l of camListeners) l();
}

const lastOrders = new Map<string, Omit<CamOrder, 'at'>>();
const lastOrderTimes = new Map<string, number>();
const lastCatalogTimes = new Map<string, number>();

function publishOrder(id: string, order: Omit<CamOrder, 'at'>) {
  const at = Math.max(Date.now(), (lastOrderTimes.get(id) ?? 0) + 1);
  lastOrderTimes.set(id, at);
  hosts.get(id)?.host.sendCam({ ...order, at });
}

/**
 * The order, tailored per camera. Camera 1 gets the stream addresses and listens for
 * the feed; Camera 2 gets no addresses (it must never stream to YouTube itself) and
 * the main phone's LAN address to send its picture to. With no cameras known yet the
 * plain order goes out as before, so a camera joining later picks it up — and the
 * per-camera orders replace it as soon as the cameras announce.
 */
function publishCameraOrders(id: string): void {
  const held = lastOrders.get(id);
  if (!held) return;
  // A replay tap is an event, not state: once it is older than the
  // camera's freshness window it must stop riding every republish
  // (announce cycle, go-live, any later control), or a camera screen
  // reopening later inherits a retained order carrying a dead nonce —
  // and with clock skew it could still look fresh there and fire
  // unasked. The held order keeps the nonce so mergeCameraControl's
  // strictly-increasing guarantee survives a clock set backwards.
  const replayNonce = Math.max(held.replayAt ?? 0, held.replayStopAt ?? 0);
  const base = replayNonce && Date.now() - replayNonce > 60_000
    ? { ...held, replayAt: undefined, replayStopAt: undefined, replayBall: undefined }
    : held;
  const list = liveCameras(id);
  const cameras = list.map(({ id: cid, role }) => ({ id: cid, role }));
  if (!list.length) {
    publishOrder(id, { ...base, ...(cameras.length ? { cameras } : {}) });
    return;
  }
  const main = list.find((c) => c.role === 'main');
  // Camera 2's order first, Camera 1's LAST: both ride one retained topic, so
  // the retained copy is the last one published. It must be the main camera's
  // (stream addresses + graphic/ad state) — a main camera reconnecting used
  // to get Camera 2's feeder order retained, ignore it as not-for-me, and
  // miss graphics/ads until the next announce cycle. Camera 2 still receives
  // its order live on every publish/announce.
  for (const cam of [...list].sort((a, b) => (a.role === 'main' ? 1 : 0) - (b.role === 'main' ? 1 : 0))) {
    if (cam.role === 'main') {
      publishOrder(id, { ...base, forCamera: cam.id, feed: { role: 'main', listenPort: FEED_PORT }, cameras });
    } else {
      publishOrder(id, {
        ...base,
        // Replay is Camera 1's alone: Camera 2 receiving the same order
        // played the replay over its own feed as well.
        replayAt: undefined,
        replayStopAt: undefined,
        replayBall: undefined,
        forCamera: cam.id,
        urls: ['', ''] as [string, string],
        live: false,
        feed: main ? { role: 'second', to: { host: main.ip, port: main.port } } : { role: 'second' },
        cameras,
      });
    }
  }
}

function order(id: string, o: Omit<CamOrder, 'at'>): void {
  // Going live / stopping supersedes a replay command still in its async
  // Pro/setting check: it must not land on the new transport state.
  replayGateFor(id).begin();
  // A transport order (go live / stop) always carries real urls/live, even when
  // it inherits graphic state from a control-only order.
  const transport = { ...o, controlOnly: undefined, transportAt: Math.max(Date.now(), (lastOrders.get(id)?.transportAt ?? 0) + 1) };
  lastOrders.set(id, transport);
  publishCameraOrders(id);
  setCam(id, { live: o.live, problems: o.note ? [o.note] : [] });
}

/** Sends replay, graphic, break-slate, ticker or angle controls from the scoring phone to the camera phone. */
export function sendCameraControl(
  id: string,
  patch: CameraControl,
): void {
  id = canonicalId(id);
  // A replay tap from this phone supersedes a remote one still in its
  // async check on this host (the relay path checks before calling here).
  if (patch.replayAt || patch.replayStopAt) replayGateFor(id).begin();
  // No previous order (owner app restarted mid-live): mergeCameraControl makes
  // a control-only order, so the graphic/replay lands without a placeholder
  // live:false stopping the camera's stream.
  const next = mergeCameraControl(lastOrders.get(id), patch, Date.now(), !!cams.get(id)?.live);
  if (patch.angle === 1 || patch.angle === 2) {
    // The switch shows at once on this phone and in the public snapshot; the main
    // camera's own report (below) confirms it when it lands.
    setLiveAngle(id, patch.angle);
    setCam(id, { angle: patch.angle });
  }
  lastOrders.set(id, next);
  // Per-camera, never plain: a plain order carries the stream addresses to EVERY
  // camera phone, so the second phone would start streaming on it — and stop
  // again on the next tailored feeder order, flip-flopping between streaming and
  // "connecting…" on every control tap and announce cycle (FAISAL's two-phone
  // test). publishCameraOrders gives Camera 1 the addresses and Camera 2 the
  // feeder order; with no camera known yet it falls back to the plain order, so
  // a lone camera phone still picks controls up before it announces.
  publishCameraOrders(id);
}

/**
 * The owner's own camera phone reporting its angle and second-link state — the
 * same state a remote main camera reports over MQTT. Only the main camera calls
 * this; it is main by definition (its own phone is always Camera 1).
 */
export function noteLocalAngle(id: string, angle: CameraAngle, feed: 'connected' | 'connecting' | 'lost' | 'off', fps?: number, kbps?: number): void {
  id = canonicalId(id);
  setLiveAngle(id, angle);
  setCam(id, { angle, feed, feedFps: fps, feedKbps: kbps });
}

/**
 * Start/stop generation per match. Preparing a live and ending one both
 * await network work, and the two used to interleave freely: End tapped
 * during a reconnect-prepare was overridden when the prepare landed (the
 * live came back unasked), and Start tapped while an end was still running
 * resumed the very broadcast being ended, whose tail then cleared the new
 * live's saved session and watch links. Every start/stop begins a new
 * generation; an async continuation that is no longer the newest drops its
 * result instead of applying it. A stop also claims `preparing`, so the
 * panel's Start stays disabled until the end has actually finished.
 */
const transportGens = new Map<string, number>();
let transportSeq = 0;
function beginTransport(id: string): number {
  const gen = ++transportSeq;
  transportGens.set(id, gen);
  return gen;
}
const transportCurrent = (id: string, gen: number) => transportGens.get(id) === gen;
/** Matches with an end already running: a second End must not end twice. */
const stopping = new Set<string>();
/** When the camera phone last asked to go live / stop, per match. */
const lastAskAt = new Map<string, number>();

/** Owner side of "Sirf scoring": make the live with this phone's accounts, send it to the camera. */
export async function startCameraLive(id: string, startNew = false): Promise<void> {
  id = canonicalId(id);
  const m = getMatch(id);
  if (!m || cams.get(id)?.preparing) return;
  const gen = beginTransport(id);
  const current = () => transportCurrent(id, gen);
  setCam(id, { preparing: true, problems: [] });
  try {
    const keys = await loadStreamKeys();
    let plan = await loadPlan({ youtube: !!canonicalId(keys.youtube), facebook: !!canonicalId(keys.facebook) });
    if (!hasDestination(plan)) {
      // The destination trap: the plan says "nowhere" but an account IS
      // connected — the owner connected YouTube/Facebook and never picked it as
      // the destination, so preparing used to produce no address and no error.
      // Fall back to the connected account instead of failing in silence.
      const [ytAccount, fbTargets] = await Promise.all([
        youTubeAccount().catch(() => null),
        facebookSaved().catch(() => []),
      ]);
      plan = {
        ...plan,
        youtube: ytAccount ? 'account' : plan.youtube,
        facebook: fbTargets.length ? 'account' : plan.facebook,
        fbTargetId: plan.fbTargetId || (fbTargets[0]?.id ?? ''),
      };
    }
    if (!current()) return;
    // Fresh read: the saved session / team names may have moved while the
    // plan loaded, and a match deleted in between must not be resurrected.
    const fresh = getMatch(id);
    if (!fresh) return;
    if (startNew) stopFbChatRelay(id);
    if (startNew && fresh.liveSession && (fresh.liveSession.yt || fresh.liveSession.fb)) {
      // End the previous broadcast before replacing it (see endSavedSessions):
      // overwriting the save first orphaned a still-LIVE YouTube broadcast.
      const problems = await endSavedSessions(fresh.liveSession);
      if (!current()) return;
      if (problems.length) {
        setCam(id, { problems: problems.map((p) => `WARNING: ${p}`) });
        return;
      }
      sessions.delete(id);
      await setLiveSession(id, null);
      if (!current()) return;
    }
    const title = `${fresh.setup.teams[0].name} vs ${fresh.setup.teams[1].name}`;
    const p = fresh.liveSession && !startNew ? await resumePrepared(fresh.liveSession, plan, keys) : await prepareLive(plan, keys, title);
    if (!current()) {
      // Superseded by an End while preparing: the camera already holds the
      // stop order, so this broadcast must never be sent to it — end what
      // was prepared instead of leaving it orphaned on the account.
      await Promise.allSettled(p.sessions.map((session) => session.end()));
      return;
    }
    const any = !!(p.urls[0] || p.urls[1]);
    if (any) {
      sessions.set(id, p.sessions);
      const saved = serializeSessions(p.sessions);
      if (saved || startNew) await setLiveSession(id, startNew ? saved ?? null : { ...fresh.liveSession, ...saved });
      if (!current()) {
        // An End began while the save landed: it may have read the saved
        // session before this write, so ending and clearing is ours to do.
        if (sessions.get(id) === p.sessions) sessions.delete(id);
        await Promise.allSettled(p.sessions.map((session) => session.end()));
        await setLiveSession(id, null);
        await setWatch(id, ['', '']);
        return;
      }
      await setWatch(id, p.watch);
      if (!current()) return;
    }
    const note = p.problems.join('\n') || (any ? undefined : 'Choose where to go live (YouTube / Facebook) in Settings first.');
    const previous = lastOrders.get(id);
    order(id, { ...previous, urls: p.urls, live: any, watch: p.watch, note, record: plan.record ?? true });
  } catch {
    if (current()) setCam(id, { problems: ['Could not prepare the camera phone live. Try again.'] });
  } finally {
    // A superseded start leaves `preparing`/`asked` to the stop that
    // superseded it; clearing them here re-enabled Start mid-end.
    if (current()) setCam(id, { preparing: false, asked: undefined });
  }
}

export async function stopCameraLive(id: string): Promise<void> {
  id = canonicalId(id);
  if (stopping.has(id)) return;
  stopping.add(id);
  const gen = beginTransport(id);
  const current = () => transportCurrent(id, gen);
  const askAtStart = lastAskAt.get(id) ?? 0;
  // Claim preparing: Start stays disabled while the end runs, so nothing
  // resumes the broadcast being ended (see the generation note above).
  setCam(id, { preparing: true });
  try {
    stopFbChatRelay(id);
    const ending = sessions.get(id) ?? [];
    sessions.delete(id);
    order(id, { ...lastOrders.get(id), urls: ['', ''], live: false, watch: ['', ''], breakSlate: false, adPick: { id: null, at: Date.now() }, note: undefined });
    // Whatever this process remembers, the SAVED session is the guarantee: after
    // an app restart (or a plan change to stream key) the in-memory sessions are
    // gone, but the broadcast on YouTube must still end when FAISAL ends it here.
    const saved = getMatch(id)?.liveSession;
    const problems: string[] = [];
    if (saved) {
      const have = new Set(ending.map((s) => s.id).filter((x): x is string => !!x));
      const rebuilt = await savedSessions(saved, have).catch(() => ({ sessions: [], problems: ['Saved live could not be rebuilt to end it.'] }));
      ending.push(...rebuilt.sessions);
      problems.push(...rebuilt.problems);
    }
    const results = await Promise.allSettled(ending.map((session) => session.end()));
    if (!current()) return;
    if (!problems.length && results.every((r) => r.status === 'fulfilled')) {
      await setLiveSession(id, null);
      if (!current()) return;
      setCam(id, { problems: [] });
    } else {
      // Keep the saved session: the retry button (and the next app start) rebuild
      // the end from it. Never claim it ended. Name exactly what failed (plus the
      // saved platforms behind any rebuild problem): a Facebook-only failure must
      // send the scorer to Facebook, not YouTube Studio.
      const failedPlatforms = [
        ...new Set([
          ...platformsOfSessions(ending.filter((_, i) => results[i].status === 'rejected')),
          ...(problems.length ? platformsOfSaved(saved) : []),
        ]),
      ];
      setCam(id, { problems: [endFailedWarning(failedPlatforms, '"Live band karen (dobara)" dabayen'), ...problems] });
    }
    await setWatch(id, ['', '']);
  } finally {
    stopping.delete(id);
    if (current()) {
      // A go-live ask that arrived DURING the end was acked but could not
      // start (preparing was claimed): keep it visible instead of erasing
      // it, so the owner sees the camera still wants to go live.
      const askedDuring = cams.get(id)?.asked === 'request' && (lastAskAt.get(id) ?? 0) > askAtStart;
      setCam(id, { preparing: false, asked: askedDuring ? 'request' : undefined });
    }
  }
}

/* ---------------------------------------------------------------------------------------------
 * Facebook chat relay (owner side). A joined camera phone asks for comments;
 * THIS phone — the one holding the Facebook account — polls Graph with the
 * same FacebookChat the local camera screen uses and answers with a locked
 * snapshot. The token, the live id and the video id never leave this phone:
 * the camera phone receives comment lines only, and its replies come back
 * locked for this phone to post as the Page/profile. The poller runs only
 * while a camera phone is actually asking (it stops itself when the asks
 * stop), so an owner who never opens chat on the camera pays no Graph calls.
 * ------------------------------------------------------------------------------------------- */

interface FbChatRelay {
  chat: FacebookChat;
  /** Target + live + token fingerprint: any change rebuilds the poller. */
  key: string;
  epoch: number;
  lastAskAt: number;
  lastSendAt: number;
  timer: ReturnType<typeof setTimeout> | undefined;
}

const fbRelays = new Map<string, FbChatRelay>();
/** No ask from the camera phone for this long = its panel is off; stop polling Graph. */
const FB_RELAY_IDLE_MS = 20_000;
/** Replies from the camera phone are paced, whatever it asks: this posts as the Page. */
const FB_RELAY_SEND_GAP_MS = 1_500;

function stopFbChatRelay(id: string): void {
  const relay = fbRelays.get(id);
  if (!relay) return;
  fbRelays.delete(id);
  if (relay.timer) clearTimeout(relay.timer);
  relay.chat.stop();
}

function scheduleFbChatRelayIdleCheck(id: string, relay: FbChatRelay): void {
  relay.timer = setTimeout(() => {
    if (fbRelays.get(id) !== relay) return;
    if (Date.now() - relay.lastAskAt >= FB_RELAY_IDLE_MS) stopFbChatRelay(id);
    else scheduleFbChatRelayIdleCheck(id, relay);
  }, FB_RELAY_IDLE_MS);
}

type FbRelayReady = { relay: FbChatRelay } | { problem: string } | { waiting: string };

/** In-flight relay setup per match: two asks racing both built a poller,
 *  the second stopped the first, and the first ask then read/posted
 *  through the stopped one. */
const fbRelayEnsuring = new Map<string, Promise<FbRelayReady>>();

function ensureFbChatRelay(id: string): Promise<FbRelayReady> {
  let pending = fbRelayEnsuring.get(id);
  if (!pending) {
    pending = ensureFbChatRelayInner(id).finally(() => {
      if (fbRelayEnsuring.get(id) === pending) fbRelayEnsuring.delete(id);
    });
    fbRelayEnsuring.set(id, pending);
  }
  return pending;
}

async function ensureFbChatRelayInner(id: string): Promise<FbRelayReady> {
  const m = getMatch(id);
  if (!m) return { problem: 'This match is no longer on the owner’s phone.' };
  if (m.team?.ownerRole !== 'score') {
    // "Stream + score": the owner's own camera screen is the streamer and
    // already shows chat locally; a joined phone there is only Camera 2.
    // Relaying too would double the Graph polling for the same comments.
    return { problem: 'Facebook chat shows on the phone that started the live — that phone holds the account.' };
  }
  const saved = m.liveSession?.fb;
  const keys = await loadStreamKeys().catch(() => ({ youtube: '', facebook: '' }));
  const plan = await loadPlan({ youtube: !!canonicalId(keys.youtube), facebook: !!canonicalId(keys.facebook) });
  if (plan.facebook === 'off' && !saved) {
    return { problem: 'Facebook is off in the live destination on the owner’s phone. Turn Facebook on there and its comments can show here.' };
  }
  const targets = await facebookSaved().catch(() => []);
  const target = resolveFbChatTarget({ savedTargetId: saved?.targetId, planFacebook: plan.facebook, planTargetId: plan.fbTargetId, targets });
  if (!target) {
    return {
      problem:
        plan.facebook === 'key'
          ? 'Facebook chat stream key se nahi chalta — owner ke phone par Facebook account connect karen (Live setup mein), phir key wali live ke comments bhi yahan dikhenge.'
          : 'Facebook account owner ke phone par connect karen aur Page/profile chunein (Live setup mein) — phir comments yahan dikhenge.',
    };
  }
  const liveId = saved?.id ?? null;
  if (!liveId && !cams.get(id)?.live && !m.watch?.[1]) {
    // Stream-key route, nothing streaming yet: discovery must not attach to
    // some other live running on the Page (the local screen gates the same
    // way on its own streaming state).
    return { waiting: 'Comments will appear here once the live starts on Facebook.' };
  }
  // Token fingerprint (in-memory only, never sent anywhere): reconnecting
  // Facebook on this phone rebuilds the poller with the fresh token instead
  // of serving the expired one's error until the idle stop.
  let fingerprint = 0;
  for (let i = 0; i < target.token.length; i++) fingerprint = (fingerprint * 31 + target.token.charCodeAt(i)) | 0;
  const key = JSON.stringify([target.id, liveId ?? 'discover', fingerprint]);
  const existing = fbRelays.get(id);
  if (existing && existing.key === key) {
    existing.lastAskAt = Date.now();
    return { relay: existing };
  }
  stopFbChatRelay(id);
  const chat = new FacebookChat({ target, liveId });
  const relay: FbChatRelay = { chat, key, epoch: Date.now(), lastAskAt: Date.now(), lastSendAt: 0, timer: undefined };
  fbRelays.set(id, relay);
  chat.start();
  scheduleFbChatRelayIdleCheck(id, relay);
  return { relay };
}

function fbRelaySnapshot(relay: FbChatRelay): FbChatRelaySnapshot {
  const status = relay.chat.status === 'idle' ? 'waiting' : relay.chat.status;
  return { status, notice: relay.chat.notice, messages: relay.chat.getMessages(), at: Date.now(), epoch: relay.epoch };
}

/** One signed chat ask from the joined camera phone, answered locked + volatile. */
async function answerFbChat(id: string, liveCode: string, secret: string, sendPayload?: string): Promise<{ ok: boolean; why?: string; payload?: string; volatile: boolean }> {
  const ready = await ensureFbChatRelay(id).catch(() => ({ problem: 'Facebook chat could not start on the owner’s phone. It will keep trying.' }) as FbRelayReady);
  if (!hostCurrent(id, liveCode, secret)) return { ok: false, why: 'This join was closed.', volatile: true };
  if ('problem' in ready) return { ok: false, why: ready.problem, volatile: true };
  if ('waiting' in ready) {
    if (sendPayload !== undefined) return { ok: false, why: 'Chat is not ready yet — it starts when the live does.', volatile: true };
    const snapshot: FbChatRelaySnapshot = { status: 'waiting', notice: ready.waiting, messages: [], at: Date.now() };
    return { ok: true, payload: lockFbChatRelay(keysFor(liveCode, secret), snapshot, getRandomBytes(24)), volatile: true };
  }
  const { relay } = ready;
  relay.lastAskAt = Date.now();
  if (sendPayload !== undefined) {
    const text = openFbChatSend(keysFor(liveCode, secret), sendPayload);
    if (!text) return { ok: false, why: 'That reply could not be read. Type it again.', volatile: true };
    if (Date.now() - relay.lastSendAt < FB_RELAY_SEND_GAP_MS) {
      return { ok: false, why: 'One message at a time — sending…', volatile: true };
    }
    relay.lastSendAt = Date.now();
    const problem = await relay.chat.send(text).catch(() => 'Could not reach Facebook from the owner’s phone. Send again.');
    // The ack's `why` crosses the public broker in the clear (only the
    // payload is locked), so a raw Graph error message never rides it.
    const safe = problem?.startsWith('Facebook chat: ') ? 'Facebook chat hit a problem on the owner’s phone. Send again.' : problem;
    return safe ? { ok: false, why: safe, volatile: true } : { ok: true, volatile: true };
  }
  return { ok: true, payload: lockFbChatRelay(keysFor(liveCode, secret), fbRelaySnapshot(relay), getRandomBytes(24)), volatile: true };
}

function hostFor(id: string, liveCode: string, secret: string): TeamHost {
  return new TeamHost(liveCode, secret, (c) => {
    setCam(id, { seenAt: Date.now() });
    // Enum identity like applyCommand: a padded/cased op ("FB-CHAT",
    // "camera_control") is that command on every dispatch path, not only
    // the ones applyCommand happens to own.
    if (typeof c.op === 'string') c = { ...c, op: canonicalEnum(c.op) } as typeof c;
    if (c.op === 'fb-chat' || c.op === 'fb-chat-send') {
      // Facebook chat for the joined camera phone, relayed through this
      // phone's account (see answerFbChat). Signed like every command, so a
      // watcher with only the live code can neither read nor post.
      return answerFbChat(id, liveCode, secret, c.op === 'fb-chat-send' ? c.payload : undefined);
    }
    if (c.op === 'camera-catalog' || c.op === 'camera-control') {
      // A remote scorer's control goes to wherever the camera actually is:
      // this phone's own camera screen ("Stream + score"), or relayed as a
      // camera order to the joined camera phone ("Score only"). Rejecting the
      // relay case killed every graphic/replay click from a scoring phone
      // whenever the camera was a separate phone.
      const route = cameraControlRoute(getMatch(id)?.team?.ownerRole, localCameras.has(id));
      if (route === 'reject') {
        return Promise.resolve({ ok: false, why: 'Open Live camera on the camera phone first.' });
      }
      const camera = cams.get(id);
      const catalog = route === 'local' ? localDisplay.get(id)
        : Date.now() - (camera?.catalogSeenAt ?? 0) < 60_000 ? camera?.ads : undefined;
      if (c.op === 'camera-catalog') {
        if (!catalog) {
          return Promise.resolve({ ok: false, why: 'Camera phone se ads list abhi nahi mili. Camera screen khuli aur online rakhein.' });
        }
        const payload = lockCameraAds(keysFor(liveCode, secret), catalog, getRandomBytes(24));
        return Promise.resolve({ ok: true, payload });
      }
      const at = Math.max(Date.now(), (localControlTimes.get(id) ?? 0) + 1);
      const control = readCameraControl(c.control, at);
      if (!control) return Promise.resolve({ ok: false, why: 'Invalid camera control.' });
      if (catalog?.mirroring) return Promise.resolve({ ok: false, why: 'Mirror chal raha hai. Controls source phone par istemal karen.' });
      // Replay show/hide generation: Hide applies at once below while a
      // Replay waits on async Pro/setting checks, so without this the
      // Replay landed AFTER the Hide and the replay came back unasked.
      const replayGate = replayGateFor(id);
      const replaySeq = control.replayAt || control.replayStopAt ? replayGate.begin() : 0;
      const replaySuperseded = () => replaySeq !== 0 && !replayGate.isCurrent(replaySeq);
      if (control.graphic && (catalog?.active || catalog?.breakSlate || catalog?.replayFeedback === 'playing')) {
        return Promise.resolve({ ok: false, why: 'Stop the ad, break or replay first, then show the graphic.' });
      }
      if (control.graphic === 'table' && catalog?.pointsTable === false) {
        return Promise.resolve({ ok: false, why: 'Points table is match ke tournament ki nahi hai — camera phone par tournament match kholen.' });
      }
      if (route === 'relay' && !catalog && control.graphic) {
        return Promise.resolve({ ok: false, why: 'Main camera has not checked in. Open its camera screen and retry.' });
      }
      const adId = control.adPick?.id;
      if (adId && !catalog) {
        return Promise.resolve({ ok: false, why: 'Camera phone se ads list abhi nahi mili. Camera screen khuli aur online rakhein.' });
      }
      if (adId && catalog && !catalog.ads.some((ad) => ad.id === adId)) {
        return Promise.resolve({ ok: false, why: 'This sponsor ad is no longer on the camera phone.' });
      }
      const bugId = control.sponsorBug?.id;
      if (bugId && !catalog) {
        return Promise.resolve({ ok: false, why: 'Camera phone se ads list abhi nahi mili. Camera screen khuli aur online rakhein.' });
      }
      if (bugId && catalog && !catalog.ads.some((ad) => ad.id === bugId && ad.kind === 'image')) {
        return Promise.resolve({ ok: false, why: 'This sponsor logo is no longer on the camera phone.' });
      }
      if (route === 'relay') {
        if (control.replayAt) {
          // Acking a replay no camera can play left the scorer staring at
          // "bhej diya" while nothing happened. Refuse plainly instead —
          // the same gates the local route applies: the owner's Pro and
          // the owner's Instant-replay setting (read fresh, not from a
          // possibly stale held order), and a camera actually present.
          // Presence: an announced main camera, or — a lone camera on
          // mobile data never announces, having no LAN address — its
          // camera screen heard from recently (ads catalog heartbeat).
          // When cameras ARE known and none is a remote main, an ads
          // heartbeat from Camera 2 must not pass for the main camera.
          return Promise.all([refreshPro(), loadPlan({ youtube: false, facebook: false }).catch(() => null)]).then(([pro, plan]) => {
            if (replaySuperseded()) return { ok: true }; // a newer Hide/Replay already landed
            if (!hostCurrent(id, liveCode, secret)) return { ok: true }; // the join rotated under it
            if (!pro.active) return { ok: false, why: 'Owner ke phone par Pro active nahi hai — replay Pro se chalta hai.' };
            if (plan && plan.record === false) return { ok: false, why: 'Instant replay off hai — owner ke phone par Live settings se on karen.' };
            const known = liveCameras(id);
            const mainKnown = known.some((cam) => cam.role === 'main' && !cam.local);
            const cameraHeard = Date.now() - (cams.get(id)?.cameraSeenAt ?? 0) < 60_000;
            if (!mainKnown && (known.length > 0 || !cameraHeard)) {
              return { ok: false, why: 'Camera phone connected nahi hai — wahan Live camera kholen, phir Replay dabayen.' };
            }
            sendCameraControl(id, control);
            return { ok: true };
          });
        }
        // On to the camera phone as an order (graphic, replay, ad, angle…).
        // The ack means "relayed", and the scorer's screen says exactly that.
        sendCameraControl(id, control);
        return Promise.resolve({ ok: true });
      }
      const applyLocal = () => {
        localControlTimes.set(id, at);
        setCam(id, { localControl: control });
        if (control.angle === 1 || control.angle === 2) {
          // The scorer's angle switch: the owner's own camera reads the switch off
          // camState.angle (its local-control effect), the same bookkeeping
          // sendCameraControl does for a remote main camera.
          setLiveAngle(id, control.angle);
          setCam(id, { angle: control.angle });
        }
        return { ok: true };
      };
      if (control.replayAt) {
        // Replay on this phone is Pro and needs Instant replay on
        // (askReplay would silently drop it otherwise): tell the scorer
        // plainly instead of acking a replay that will never show.
        // Graphics are not Pro-gated and pass straight through.
        return Promise.all([refreshPro(), loadPlan({ youtube: false, facebook: false }).catch(() => null)]).then(([pro, plan]) => {
          if (replaySuperseded()) return { ok: true }; // a newer Hide/Replay already landed
          if (!hostCurrent(id, liveCode, secret)) return { ok: true }; // the join rotated under it
          if (!pro.active) return { ok: false, why: 'Camera phone par Pro active nahi hai — replay Pro se chalta hai.' };
          if (plan && plan.record === false) return { ok: false, why: 'Instant replay off hai — camera phone par Live settings se on karen.' };
          return applyLocal();
        });
      }
      return Promise.resolve(applyLocal());
    }
    if (c.op === 'ads') {
      if (typeof c.payload !== 'string' || !fitsPayload(c.payload, 20_000)) return Promise.resolve({ ok: false, why: 'Invalid sponsor ad list.' });
      const ads = openCameraAds(keysFor(liveCode, secret), c.payload);
      if (!ads) return Promise.resolve({ ok: false, why: 'Could not read the camera phone’s sponsor ads.' });
      if (c.at >= (lastCatalogTimes.get(id) ?? 0)) {
        lastCatalogTimes.set(id, c.at);
        setCam(id, { ads, cameraSeenAt: Date.now(), catalogSeenAt: Date.now() });
      }
      return Promise.resolve({ ok: true });
    }
    return applyCommand(c, {
      count: () => getMatch(id)?.events.length ?? null,
      record: (ev, base) => recordIfBase(id, ev, base, c.op === 'ball' ? c.revision : undefined),
      undo: (base) => undoIfBase(id, base, c.op === 'undo' ? c.revision : undefined),
      camera: (ask) => {
        lastAskAt.set(id, Date.now());
        setCam(id, { cameraSeenAt: Date.now() });
        if (getMatch(id)?.team?.ownerRole === 'both') {
          // "Stream + score": this phone streams from its own camera screen, and
          // a joined phone is only the second angle — its go-live ask can never
          // start a live here. (Its camera screen explains this; see remote/.)
          return;
        }
        setCam(id, { asked: ask });
        // The camera phone asks; this phone (which has the accounts) makes the live and answers.
        if (ask === 'request') void startCameraLive(id);
        else void stopCameraLive(id);
      },
      // The camera phone measured a ball speed off its replay; it lands in the
      // same suggestion store the scorer's SpeedTimer reads.
      // 44C: tagged with this match's delivery context at arrival, so
      // it cannot attach after a remote ball / innings end / match
      // swap (see autoSpeed.ts). A suggestion delayed past the next
      // ball still tags the new count — the wire carries no count of
      // its own, so that last permutation needs a protocol field.
      suggestSpeed: (speedKmh, confidence, at, ballIndex, ballKey) => {
        const m = getMatch(id);
        const context = m ? `${id}|${String(m.events.filter((e) => e.type === 'ball').length)}|${String(stateOf(m).innings.length)}` : id;
        // Background measure: the speed belongs to that exact ball,
        // not the next one scored. Identity first (issue 17): the key
        // must still match the ball standing at that index — undo/edit
        // and a different ball at the same number discards it, counted
        // in the panel, never re-homed. An older camera that sends no
        // key cannot prove its ball, so nothing attaches by index
        // alone; its suggestion stays for the scorer's single Use tap.
        if (m && ballIndex !== undefined && ballKey !== undefined && confidence !== 'low') {
          if (!speedKeyStillMatches(ballKey, id, m.events, ballIndex)) {
            noteAutoSpeedDropped(id, 1, 'ball changed before its speed landed');
            return;
          }
          const ev = m.events[ballIndex];
          if (ev?.type !== 'ball') { noteAutoSpeedDropped(id, 1, 'ball changed before its speed landed'); return; }
          if (ev.speedKmh !== undefined) {
            // Already attached (a repeated report): display-only, spent.
            suggestAutoSpeed(speedKmh, confidence, at, context, { key: ballKey, applied: true });
            return;
          }
          void editEvent(id, ballIndex, { ...ev, speedKmh }).then((problem) => {
            if (problem) { noteAutoSpeedDropped(id, 1, 'speed could not be attached'); return; }
            // Applied: the panel shows it on that ball and offers no
            // Use — the same speed must not land twice (issue 16).
            suggestAutoSpeed(speedKmh, confidence, Date.now(), context, { key: ballKey, applied: true });
          }).catch(() => noteAutoSpeedDropped(id, 1, 'speed could not be attached'));
          return;
        }
        suggestAutoSpeed(speedKmh, confidence, at, context, ballKey !== undefined ? { key: ballKey } : undefined);
      },
      // Two angles: a camera phone saying "here I am" (first = Camera 1, second = Camera 2).
      announceCamera: (cameraId, ip, port) => noteCamera(id, { id: cameraId, ip, port, seenAt: Date.now() }),
      // The main camera reporting which angle is live and how the second link is doing.
      // Only the main camera's report counts; a second camera never sends one.
      reportAngle: (cameraId, angle, feed, fps, kbps) => {
        const main = liveCameras(id).find((cam) => cam.role === 'main');
        if (!main || canonicalId(main.id) !== canonicalId(cameraId)) return;
        setLiveAngle(id, angle);
        setCam(id, { angle, feed, feedFps: fps, feedKbps: kbps });
      },
    });
  });
}

/** Keeps one listener per match that has a second phone, while the app runs. */
function sync(): void {
  // Issue 40: 2 din se purana match rejoin nahi hota tha — host hi
  // band ho jata tha. Unfinished team match 30 din tak host rehta hai
  // (finished match ka updatedAt purana hote hi host band, pehle jaisa).
  const recent = Date.now() - 30 * 24 * 3600_000;
  const want = new Map(allMatches().filter((m) => m.team && m.updatedAt > recent).map((m) => [canonicalId(m.setup.id), m]));
  for (const [id, h] of hosts) {
    const m = want.get(id);
    if (!m?.team || canonicalCode(m.team.secret) !== canonicalCode(h.secret) || canonicalCode(m.liveCode) !== canonicalCode(h.liveCode)) {
      h.host.close();
      hosts.delete(id);
      // Saved-session objects carry ingest addresses: they must not
      // outlive the host that owned them.
      sessions.delete(id);
      stopFbChatRelay(id);
      lastCatalogTimes.delete(id);
      // The held order carries stream addresses and the last replay
      // nonce: it must not outlive its host and be republished if the
      // same match id ever hosts again under a new secret.
      lastOrders.delete(id);
      lastOrderTimes.delete(id);
      localControlTimes.delete(id);
      replayGates.delete(id);
      // Invalidate any start/stop still awaiting network work for the old
      // host: its continuation must not publish under a new secret, and the
      // stale preparing/asked/problems must not greet the next host (a
      // leftover preparing:true blocked Start for good).
      beginTransport(id);
      lastAskAt.delete(id);
      clearLiveAngle(id);
      setCam(id, { ads: undefined, cameras: undefined, angle: undefined, feed: undefined, feedFps: undefined, feedKbps: undefined, cameraSeenAt: undefined, seenAt: undefined, live: undefined, localControl: undefined, preparing: false, asked: undefined, problems: [] });
    }
  }
  for (const [id, m] of want) {
    if (!hosts.has(id) && m.team) hosts.set(id, { host: hostFor(id, canonicalCode(m.liveCode), canonicalCode(m.team.secret)), secret: canonicalCode(m.team.secret), liveCode: canonicalCode(m.liveCode) });
  }
}

let started = false;
export function startTeamHosts(): void {
  if (started) return;
  started = true;
  sync();
  subscribeMatches(sync);
}

export function useCamState(id: string): CamState {
  return useSyncExternalStore(
    (l) => {
      camListeners.add(l);
      return () => camListeners.delete(l);
    },
    () => cams.get(canonicalId(id)) ?? EMPTY,
    () => EMPTY,
  );
}
const EMPTY: CamState = {};
