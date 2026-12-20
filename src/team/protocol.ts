import { xchacha20poly1305 } from '@noble/ciphers/chacha';
import { bytesToUtf8 } from '@noble/ciphers/utils';
import { hmac } from '@noble/hashes/hmac';
import { pbkdf2 } from '@noble/hashes/pbkdf2';
import { sha256 } from '@noble/hashes/sha2';
import { bytesToHex, hexToBytes, utf8ToBytes } from '@noble/hashes/utils';
import type { MatchEvent } from '@/engine/types';
import { cleanWatchLinks, fitsPayload, canonicalText, canonicalId, canonicalCode, canonicalEnum, canonicalUpper, canonicalBool, canonicalStamp, parseJsonText} from '@/live/inputLimits';

/**
 * Two phones on one match. The phone that made the match (the owner) keeps it and decides every
 * ball; a helper joins with a code "LIVECODE-SECRET". The live code alone only lets people watch.
 * The secret signs the helper's commands (so watchers cannot score) and locks the stream address
 * the owner sends to a helper's camera (so watchers cannot take the stream).
 */

/** What the owner's phone does; the helper does the rest. */
export type OwnerRole = 'both' | 'score';
/** The helper's part, as watchers and helpers see it. */
export type HelperRole = 'score' | 'camera';
export const helperRoleFor = (owner: OwnerRole): HelperRole =>
  (typeof owner === 'string' && canonicalEnum(owner) === 'both' ? 'score' : 'camera');

const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const SECRET_LENGTH = 10;

export function newSecret(random: (n: number) => Uint8Array): string {
  // Rejection sampling: 256 is not a multiple of the alphabet length, so
  // plain % made the first letters measurably likelier in every secret.
  const limit = Math.floor(256 / ALPHABET.length) * ALPHABET.length;
  let out = '';
  while (out.length < SECRET_LENGTH) {
    for (const b of random(SECRET_LENGTH - out.length)) {
      if (b < limit && out.length < SECRET_LENGTH) out += ALPHABET[b % ALPHABET.length];
    }
  }
  return out;
}

/** "K7M3PX-ABCDEFGHJK" (any case, spaces or dashes) → its parts, or null. */
export function parseJoinCode(text: string): { liveCode: string; secret: string } | null {
  const clean = canonicalCode(text);
  if (clean.length !== 6 + SECRET_LENGTH) return null;
  const all = [...clean].every((ch) => ALPHABET.includes(ch));
  return all ? { liveCode: clean.slice(0, 6), secret: clean.slice(6) } : null;
}

export const joinCode = (liveCode: string, secret: string) => `${canonicalCode(liveCode)}-${canonicalCode(secret)}`;

/** A remote ball/undo made against a score the owner no longer has. */
export const STALE_SCORE_MESSAGE = 'The score changed just now. Check it and tap again.';

export interface TeamKeys {
  mac: Uint8Array;
  box: Uint8Array;
}

/** Both keys from the secret, slowed down so a guessed secret costs real time. */
export function teamKeys(liveCode: string, secret: string): TeamKeys {
  const k = pbkdf2(sha256, utf8ToBytes(canonicalCode(secret)), utf8ToBytes(`cricketwithmoosa:${canonicalCode(liveCode)}`), { c: 4000, dkLen: 64 });
  return { mac: k.slice(0, 32), box: k.slice(32) };
}

/**
 * The key both camera phones use to authenticate the Camera 2 LAN feed
 * (issue 12): Camera 1 challenges, Camera 2 answers HMAC-SHA256 under this
 * key, so a stranger on the same WiFi/hotspot can neither inject a fake
 * picture nor hold the feed slot. Derived from the join secret like the
 * WebRTC signalling lock, but domain-separated from the command MAC key —
 * a LAN capture of the proof must never hand over MQTT signing.
 */
export function feedAuthKey(liveCode: string, secret: string): string {
  const { mac } = teamKeys(liveCode, secret);
  return bytesToHex(hmac(sha256, mac, utf8ToBytes('cricketwithmoosa:feed-auth:v1')));
}

export const topics = (liveCode: string) => {
  const base = `cricketwithmoosa/v1/${canonicalCode(liveCode)}`;
  return { cmd: `${base}/cmd`, ack: `${base}/ack`, cam: `${base}/cam`, signal: `${base}/cam2-signal` };
};

/* ---------------------------------------------------------------------------------------------
 * Helper → owner: signed commands.
 * ------------------------------------------------------------------------------------------- */

export type CommandBody =
  | { op: 'ball'; base: number; revision?: string; ev: MatchEvent }
  | { op: 'undo'; base: number; revision?: string }
  | { op: 'cam'; cam: 'request' | 'stop' }
  | { op: 'ads'; payload: string }
  | { op: 'camera-catalog' }
  | { op: 'camera-control'; control: CameraControl; requestId?: string }
  | { op: 'speed'; speedKmh: number; confidence: 'high' | 'medium' | 'low'; at: number; ballIndex?: number; ballKey?: string }
  /**
   * Facebook chat on a joined camera phone, relayed through the owner (see
   * FbChatRelaySnapshot below): the camera asks for the latest comments, or
   * asks the owner to post one reply. The reply text rides LOCKED in
   * `payload` — commands themselves are only signed, not encrypted, and the
   * broker is public, so no chat text ever crosses it in the clear. The
   * owner's Facebook token never leaves the owner's phone at all.
   */
  | { op: 'fb-chat' }
  | { op: 'fb-chat-send'; payload: string }
  | { op: 'hello' }
  /**
   * A camera phone announcing itself for two angles: its stable camera id, its LAN
   * address and the port it listens on for a second camera's feed. The owner assigns
   * the first camera Camera 1 (the streamer) and the second Camera 2 (the feeder).
   */
  | { op: 'cam-announce'; cameraId: string; ip: string; port: number }
  /**
   * The main camera phone reporting which angle is live and how the second camera's
   * link is doing, so the scorer always sees it. fps/kbps are the measured feed rate.
   */
  | { op: 'angle'; cameraId: string; angle: 1 | 2; feed: 'connected' | 'connecting' | 'lost' | 'off'; fps?: number; kbps?: number };

export type Command = CommandBody & {
  v: 1; n: string; at: number; mac: string;
  /** Helper capability: sign the ack (see Ack). Inside the command signature,
   *  so a watcher cannot strip it to downgrade to an unsigned ack. */
  ackMac?: true;
};

function signature(keys: TeamKeys, body: Omit<Command, 'mac'>): string {
  return bytesToHex(hmac(sha256, keys.mac, utf8ToBytes(JSON.stringify(body))));
}

export function signCommand(keys: TeamKeys, body: CommandBody & { ackMac?: true }, nonce: string, at = Date.now()): Command {
  const unsigned = { v: 1 as const, n: canonicalId(nonce), at, ...body };
  return { ...unsigned, mac: signature(keys, unsigned) };
}

/** Owner side: a command is accepted once, if signed with this match's secret and recent. */
export class CommandGate {
  private readonly seen = new Map<string, number>();
  constructor(private readonly keys: TeamKeys) {}

  check(raw: unknown, now = Date.now()): Command | null {
    return this.checkDetailed(raw, now).command;
  }

  /**
   * Issue 43: a phone clock more than 2 minutes off made every signed
   * command vanish silently — the joining scorer only ever saw
   * "owner not answering". Signature is verified FIRST; only a
   * genuinely signed command earns the clock explanation (unsigned
   * junk still gets silence, so strangers learn nothing). The owner
   * answers that ack and the helper shows the real reason.
   */
  checkDetailed(raw: unknown, now = Date.now()): { command: Command | null; why?: string; nonce?: string } {
    const c = raw as Partial<Command> | null;
    // Shape first, signature second: a nonce is 16 hex chars and a mac 64,
    // and a non-finite `at` would slip past the freshness window below
    // (every comparison with NaN is false).
    if (!c || c.v !== 1 || typeof c.n !== 'string' || !canonicalId(c.n) || c.n.length > 128 ||
      typeof c.at !== 'number' || !Number.isFinite(c.at) ||
      typeof c.mac !== 'string' || canonicalId(c.mac).length !== 64) return { command: null };
    const { mac, ...rest } = c as Command;
    const want = signature(this.keys, { ...rest, n: canonicalId(rest.n) });
    const macLower = canonicalId(mac).toLowerCase();
    if (want.length !== macLower.length) return { command: null };
    let diff = 0;
    for (let i = 0; i < want.length; i++) diff |= want.charCodeAt(i) ^ macLower.charCodeAt(i);
    if (diff !== 0) return { command: null };
    if (Math.abs(now - c.at) > 120_000) {
      const mins = Math.max(1, Math.round(Math.abs(now - c.at) / 60_000));
      return {
        command: null,
        nonce: canonicalId(c.n),
        why: `Phone ki ghari (clock) owner ke phone se taqreeban ${String(mins)} minute ${c.at > now ? 'aage' : 'peeche'} hai — dono phones par Settings mein Automatic date & time on karen, phir dobara koshish karen.`,
      };
    }
    if (this.seen.has(canonicalId(c.n))) return { command: null };
    this.seen.set(canonicalId(c.n), now);
    for (const [n, t] of this.seen) if (now - t > 300_000) this.seen.delete(n);
    // The ack echoes this nonce and the helper waits on the trimmed one it
    // signed with: a padded copy must answer under the same name.
    return { command: { ...(c as Command), n: canonicalId(c.n) } };
  }
}

/** Owner → helper: whether a command was taken, and why not. The command
 *  nonce is public (it rides the public cmd topic), so an unsigned ack was
 *  forgeable by any watcher who saw it: a fake ok stopped the replay retry
 *  loop and told a scorer his ball landed when it never reached the owner.
 *  New helpers ask for a signed ack via `ackMac` in the signed command; an
 *  owner that predates it answers unsigned and is still accepted by that
 *  helper only because it cannot tell old owner from forger — once the
 *  owner updates and has signed one ack, unsigned acks are refused. */
export interface Ack {
  n: string;
  ok: boolean;
  why?: string;
  payload?: string;
  mac?: string;
}

export function signAck(keys: TeamKeys, ack: Omit<Ack, 'mac'>): Ack {
  const body = { n: canonicalId(ack.n), ok: ack.ok, ...(ack.why !== undefined ? { why: ack.why } : {}), ...(ack.payload !== undefined ? { payload: ack.payload } : {}) };
  return { ...body, mac: bytesToHex(hmac(sha256, keys.mac, utf8ToBytes(JSON.stringify(body)))) };
}

/** The ack, rebuilt known-fields-only, or null when its signature is wrong. */
export function verifyAck(keys: TeamKeys, raw: unknown): Ack | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const a = raw as Partial<Ack>;
  if (typeof a.n !== 'string' || !canonicalId(a.n) || a.n.length > 64 || typeof a.ok !== 'boolean' ||
    (a.why !== undefined && typeof a.why !== 'string') ||
    (a.payload !== undefined && typeof a.payload !== 'string') ||
    typeof a.mac !== 'string' || canonicalId(a.mac).length !== 64) return null;
  const want = signAck(keys, { n: a.n, ok: a.ok, why: a.why, payload: a.payload }).mac as string;
  let diff = 0;
  const macLower = canonicalId(a.mac).toLowerCase();
  for (let i = 0; i < want.length; i++) diff |= want.charCodeAt(i) ^ macLower.charCodeAt(i);
  if (diff !== 0) return null;
  return { n: canonicalId(a.n), ok: a.ok, ...(a.why && canonicalText(a.why) ? { why: canonicalText(a.why).slice(0, 500) } : {}), ...(a.payload !== undefined ? { payload: a.payload } : {}) };
}

/* ---------------------------------------------------------------------------------------------
 * Owner → camera helper: the stream addresses, locked with the secret.
 * ------------------------------------------------------------------------------------------- */

export interface CamOrder {
  /** YouTube and Facebook addresses ('' when that one is off). */
  urls: [string, string];
  /** True while the owner wants the camera phone streaming. */
  live: boolean;
  at: number;
  transportAt?: number;
  /**
   * A control-only order: graphic/replay/ad state with NO transport instruction.
   * Sent when the owner has no live order to merge into (e.g. its app restarted
   * while the camera kept streaming) — the camera must apply the control and
   * leave its stream exactly as it is, never read the placeholder urls/live
   * below as "stop".
   */
  controlOnly?: boolean;
  note?: string;
  /** Where people watch (YouTube, Facebook), to share from the camera phone. */
  watch?: [string, string];
  /** Remote graphic id (e.g. 'scorecard', 'summary') or null to hide. */
  graphic?: string | null;
  graphicAt?: number;
  /**
   * Show the graphic for this many seconds, then hide it (the camera
   * sheet's long-press, issue 22 — joining/web scorers had no way to ask
   * for it). Absent = stays until hidden, as before; an older camera
   * ignores the field and the graphic simply stays up.
   */
  graphicSeconds?: number;
  graphicSounds?: boolean;
  /** Timestamp nonce when the scoring phone triggers a replay on the camera phone. */
  replayAt?: number;
  /**
   * Issue 34: which ball to replay (index into match.events), chosen
   * in the ball picker on the joining/owner scorer's phone. Absent =
   * the last ball, as before. An older camera ignores it and replays
   * the last ball.
   */
  replayBall?: number;
  replayStopAt?: number;
  /**
   * The owner's Instant-replay setting. A joined camera records for replay
   * only while this is on — the toggle lives on the owner's phone, so it
   * must ride the order or turning it off there changed nothing on the
   * camera phone. Absent (old owner app) = on, as before.
   */
  record?: boolean;
  adPick?: { id: string | null; at: number };
  /** Remote break slate ("MATCH WILL BE CONTINUED SHORTLY") toggle. */
  breakSlate?: boolean;
  /** Remote ticker patti settings from the scoring phone. */
  ticker?: { on: boolean; text: string; pos: 'top' | 'bottom' };
  /** The persistent corner sponsor logo: an image ad's id (null = no bug) and its corner. */
  sponsorBug?: { id: string | null; corner: 'tl' | 'tr' };
  /** Whether the end-of-over graphic auto-appears on the camera phone's stream after each over. */
  endOfOver?: boolean;
  /** Whether the innings break cycles from the slate into the finished innings' highlights (item 33). */
  breakHighlights?: boolean;
  /** Whether the ticker also carries other live matches' scores from this tournament (item 51). */
  tickerScores?: boolean;
  /**
   * Which camera this order is for (its stable camera id). Absent means every camera
   * phone — the old orders never set it, so a single camera behaves exactly as before.
   */
  forCamera?: string;
  /**
   * Two angles: what this camera does about the second feed. The main camera listens
   * on `listenPort` for the second camera; the second camera sends its picture to
   * `to` (the main phone's LAN address). `width`/`height` are the feed size the main
   * phone's stream wants. Absent means one camera, as before.
   */
  feed?: { role: 'main' | 'second'; listenPort?: number; to?: { host: string; port: number }; width?: number; height?: number };
  /** Which angle is live now (1 = main camera, 2 = second camera). */
  angle?: 1 | 2;
  /** The cameras the owner knows about, so a remote scorer sees both too. */
  cameras?: { id: string; role: 'main' | 'second' }[];
}

export type ReplayFeedback = 'off'|'starting'|'recording'|'preparing'|'playing'|'ended'|'failed'|'locked';
export interface CameraAdCatalog {
  mirroring?: boolean;
  angle?: 1 | 2;
  secondConnected?: boolean;
  graphic?: string | null;
  graphicSounds?: boolean;
  ticker?: CamOrder['ticker'];
  sponsorBug?: CamOrder['sponsorBug'];
  replayFeedback?: ReplayFeedback;
  ads: { id: string; name: string; kind: 'image' | 'video' }[];
  active: string | null;
  /**
   * The camera's current broadcast switches, so a scorer panel that opens
   * (or reopens) shows the camera's real state instead of its own defaults
   * — break highlights turned on earlier showed OFF on a fresh panel, and
   * the first tap sent "on" again instead of turning it off. Optional:
   * an older camera app simply does not report them.
   */
  breakSlate?: boolean;
  endOfOver?: boolean;
  breakHighlights?: boolean;
  tickerScores?: boolean;
  /**
   * Whether the camera phone can show the tournament Points table for
   * this match (issue 22). Absent from an older camera: the scorer
   * surfaces fall back to the match's own tournament link.
   */
  pointsTable?: boolean;
}

// 'record' is owner-only: readCameraControl never accepts it from a
// joining scorer, only the owner's own panel sends it.
export type CameraControl = Pick<CamOrder, 'graphic' | 'graphicSeconds' | 'graphicSounds' | 'replayAt' | 'replayBall' | 'replayStopAt' | 'breakSlate' | 'ticker' | 'adPick' | 'angle' | 'sponsorBug' | 'endOfOver' | 'breakHighlights' | 'tickerScores' | 'record'>;

/** Normalize a scorer's command using the camera phone's clock. */
export function readCameraControl(input: CameraControl | undefined, at: number): CameraControl | null {
  if (!input || typeof input !== 'object') return null;
  if (input.angle === 1 || input.angle === 2) return { angle: input.angle };
  if (input.graphic === null || (typeof input.graphic === 'string' && /^[a-zA-Z][a-zA-Z0-9-]{0,39}$/.test(canonicalId(input.graphic)))) {
    const seconds = input.graphicSeconds;
    return {
      graphic: input.graphic === null ? null : canonicalId(input.graphic),
      // Only a sane timed show rides along; junk seconds are dropped,
      // never clamped into a timer nobody asked for.
      ...(input.graphic !== null && typeof seconds === 'number' && Number.isInteger(seconds) && seconds >= 1 && seconds <= 60
        ? { graphicSeconds: seconds }
        : {}),
    };
  }
  if (typeof input.replayStopAt === 'number' && Number.isFinite(input.replayStopAt)) return { replayStopAt: at };
  if (typeof input.replayAt === 'number' && Number.isFinite(input.replayAt)) {
    const ball = input.replayBall;
    return {
      replayAt: at,
      ...(typeof ball === 'number' && Number.isInteger(ball) && ball >= 0 && ball <= 10_000 ? { replayBall: ball } : {}),
    };
  }
  if (typeof input.graphicSounds === 'boolean') return { graphicSounds: input.graphicSounds };
  if (typeof input.breakSlate === 'boolean') return { breakSlate: input.breakSlate };
  if (typeof input.endOfOver === 'boolean') return { endOfOver: input.endOfOver };
  if (typeof input.breakHighlights === 'boolean') return { breakHighlights: input.breakHighlights };
  if (typeof input.tickerScores === 'boolean') return { tickerScores: input.tickerScores };
  const ticker = input.ticker;
  const tickerPos = typeof ticker?.pos === 'string' ? canonicalEnum(ticker.pos) : '';
  if (ticker && typeof ticker.on === 'boolean' && typeof ticker.text === 'string' && canonicalText(ticker.text) && (tickerPos === 'top' || tickerPos === 'bottom')) {
    return { ticker: { on: ticker.on, text: canonicalText(ticker.text).slice(0, 300), pos: tickerPos } };
  }
  const id = input.adPick?.id;
  if (id === null || (typeof id === 'string' && canonicalId(id).length > 0 && canonicalId(id).length <= 80)) return { adPick: { id: id === null ? null : canonicalId(id), at } };
  const bug = input.sponsorBug;
  const bugCorner = typeof bug?.corner === 'string' ? canonicalEnum(bug.corner) : '';
  if (bug && (bugCorner === 'tl' || bugCorner === 'tr') && (bug.id === null || (typeof bug.id === 'string' && canonicalId(bug.id).length > 0 && canonicalId(bug.id).length <= 80))) {
    return { sponsorBug: { id: bug.id === null ? null : canonicalId(bug.id), corner: bugCorner } };
  }
  return null;
}

/**
 * Where a remote scorer's camera control goes. "Stream + score" (both): the
 * owner's own camera screen applies it locally, and only while that screen is
 * open. "Score only" (score): the camera is a joined phone, so the owner must
 * RELAY the control to it as a camera order — rejecting it here (the old
 * behaviour) silently killed every graphic/replay click from a remote scoring
 * phone whenever the camera was a separate phone.
 */
export type CameraControlRoute = 'local' | 'relay' | 'reject';

export function cameraControlRoute(ownerRole: OwnerRole | undefined, localCameraOpen: boolean): CameraControlRoute {
  const role = typeof ownerRole === 'string' ? canonicalEnum(ownerRole) : '';
  if (role === 'score') return 'relay';
  if (role === 'both' && localCameraOpen) return 'local';
  return 'reject';
}

/**
 * The owner's next camera order after a scorer control. With no previous order
 * (owner app restarted, live never started from this session) the result is
 * control-only: it carries the graphic/replay state but no transport
 * instruction, so a camera that is already streaming is never told to stop by
 * a placeholder live:false.
 */
export function mergeCameraControl(
  prev: Omit<CamOrder, 'at'> | undefined,
  patch: CameraControl,
  at: number,
  liveFallback = false,
): Omit<CamOrder, 'at'> {
  const base = prev ?? { urls: ['', ''] as [string, string], live: liveFallback, controlOnly: true };
  const next: Omit<CamOrder, 'at'> = { ...base, ...patch };
  // Replay show/hide are timestamp nonces the camera dedupes by "newer
  // than the last one seen": two taps inside one millisecond (or a tap
  // right after a retry's future-dated nonce) carried the same value
  // and the second tap silently vanished. Keep them strictly increasing
  // across both fields, so the newest command always wins the dedupe.
  if (patch.graphic !== undefined) next.graphicAt = Math.max(at, (prev?.graphicAt ?? 0) + 1);
  // A new graphic order carries its own timer or none: a plain show (or a
  // hide) after a timed one must not inherit the old countdown and vanish
  // early. Unrelated controls leave a timed graphic's seconds untouched.
  if (patch.graphic !== undefined) {
    if (patch.graphic && patch.graphicSeconds) next.graphicSeconds = patch.graphicSeconds;
    else delete next.graphicSeconds;
  }
  const lastReplayNonce = Math.max(prev?.replayAt ?? 0, prev?.replayStopAt ?? 0);
  if (patch.replayAt != null) next.replayAt = Math.max(patch.replayAt, at, lastReplayNonce + 1);
  if (patch.replayStopAt != null) next.replayStopAt = Math.max(patch.replayStopAt, at, lastReplayNonce + 1);
  // Issue 34: the chosen ball belongs to ITS replay ask. A plain
  // Replay (or a Hide) after a ball replay must not inherit the old
  // ball and show it again instead of the last ball.
  if (patch.replayAt != null || patch.replayStopAt != null) {
    if (patch.replayAt != null && patch.replayBall != null) next.replayBall = patch.replayBall;
    else delete next.replayBall;
  }
  // The camera dedupes ad picks by the same "newer than last seen" rule:
  // two picks inside one millisecond carried the same stamp and the
  // second sponsor ad never showed.
  if (patch.adPick) next.adPick = { id: patch.adPick.id && canonicalId(patch.adPick.id) ? canonicalId(patch.adPick.id) : null, at: Math.max(patch.adPick.at, at, (prev?.adPick?.at ?? 0) + 1) };
  if (patch.adPick?.id) next.breakSlate = false;
  if (patch.breakSlate) next.adPick = { id: null, at: Math.max(at, (prev?.adPick?.at ?? 0) + 1) };
  return next;
}

/**
 * Which replay show/hide command may still land. A Replay command is gated
 * on async checks on the owner (Pro, the Instant-replay setting) while a
 * Hide applies at once, so Replay-then-Hide used to invert: the Hide landed,
 * then the slow Replay check resolved and the replay came back unasked.
 * Every show/hide begins a new generation; an async check that resolves
 * after a newer tap began must drop its command instead of applying it.
 */
export class LatestReplayGate {
  private current = 0;

  /** A new show/hide tap (or a transport order that supersedes both). */
  begin(): number {
    return ++this.current;
  }

  isCurrent(seq: number): boolean {
    return seq === this.current;
  }
}

/**
 * How old a retained "go live" order may be and still start a stream
 * (issue 11). While the owner is alive the order is republished on every
 * camera announce (~20 s), so a fresh copy is always seconds old; twelve
 * hours only covers an owner app restart mid-match (held order lost, the
 * retained copy is the camera's way back) and clock skew between phones.
 * Past it, the order is a leftover — second phone turned off, match
 * deleted, live ended while the owner never came back to clear it — and
 * an old helper reopening its camera must not stream to the owner's
 * accounts again on a same stream key.
 */
export const CAM_ORDER_MAX_AGE_MS = 12 * 3600_000;

/**
 * True only for a stream-starting order too old to trust. Stop, feeder
 * and control-only orders never expire: they cannot start a stream, and
 * a stale stop landing late is still the safe direction.
 */
export function camOrderExpired(order: CamOrder, now: number): boolean {
  if (order.controlOnly || !order.live || !(order.urls[0] || order.urls[1])) return false;
  return now - order.at > CAM_ORDER_MAX_AGE_MS;
}

/**
 * Which camera orders a helper phone acts on. Orders ride two brokers and are
 * published Camera 2 first, Camera 1 last (so the retained copy is Camera 1's),
 * which means the two copies can arrive in either order, twice. An order for
 * another camera is ignored WITHOUT advancing the newest-seen mark, and an
 * order that arrives before this phone knows its own camera id is held — the
 * newest held order PER CAMERA: a Camera 2 order from the NEXT publish cycle
 * is newer than the held Camera 1 order, and holding only one order let it
 * overwrite (and lose) the main camera's graphic/replay order until the
 * next announce cycle, by when a replay is stale.
 */
export class CamOrderGate {
  private cameraId: string | null = null;
  private readonly pending = new Map<string, CamOrder>();
  private newestAt = 0;

  /** The order to act on now, or null (duplicate, stale, another camera's, or held). */
  accept(order: CamOrder): CamOrder | null {
    if (order.at <= this.newestAt) return null;
    // A padded address is the same camera; a blank one addresses everyone
    // (openCam drops it, a direct caller must not hold it forever).
    if (order.forCamera !== undefined) {
      const forCamera = canonicalId(order.forCamera);
      order = { ...order };
      if (forCamera) order.forCamera = forCamera;
      else delete order.forCamera;
    }
    if (order.forCamera && !this.cameraId) {
      const held = this.pending.get(canonicalUpper(order.forCamera));
      if (!held || order.at > held.at) {
        // Refresh insertion order: eviction below takes the oldest held,
        // and a just-updated order must not be evicted as if it were old.
        this.pending.delete(canonicalUpper(order.forCamera));
        this.pending.set(canonicalUpper(order.forCamera), order);
      }
      // Bounded like the cameras list itself (openCam caps it at 4): a
      // stream of orders addressed to ever-new camera ids must not grow
      // this map for the whole session. Oldest held goes first.
      while (this.pending.size > 4) {
        const oldest = this.pending.keys().next().value as string;
        this.pending.delete(oldest);
      }
      return null;
    }
    if (order.forCamera && canonicalUpper(order.forCamera) !== canonicalUpper(this.cameraId)) return null;
    this.newestAt = order.at;
    for (const [camera, held] of this.pending) {
      if (held.at <= this.newestAt) this.pending.delete(camera);
    }
    return order;
  }

  /** This phone's camera id is known: release the held order if it is ours. */
  setCameraId(id: string | null): CamOrder | null {
    this.cameraId = id && canonicalId(id) ? canonicalId(id) : null;
    id = this.cameraId;
    if (!id) return null; // id not loaded yet: held orders stay held
    const pending = this.pending.get(canonicalUpper(id));
    // Only this camera's held order is spent: clearing the map also
    // dropped another camera's held order, which a later id switch
    // (re-announce under a fresh id) then never released.
    this.pending.delete(canonicalUpper(id));
    if (pending && pending.at > this.newestAt) {
      this.newestAt = pending.at;
      return pending;
    }
    return null;
  }
}

function lockPayload(keys: TeamKeys, value: unknown, nonce24: Uint8Array): string {
  const box = xchacha20poly1305(keys.box, nonce24).encrypt(utf8ToBytes(JSON.stringify(value)));
  return JSON.stringify({ v: 1, iv: bytesToHex(nonce24), box: bytesToHex(box) });
}

function openPayload(keys: TeamKeys, payload: string): unknown {
  try {
    const p = parseJsonText(payload) as { v?: number; iv?: string; box?: string };
    if (p.v !== 1 || !p.iv || !p.box) return null;
    const plain = xchacha20poly1305(keys.box, hexToBytes(p.iv)).decrypt(hexToBytes(p.box));
    return parseJsonText(bytesToUtf8(plain)) as unknown;
  } catch {
    return null;
  }
}

/** Camera 2 internet (WebRTC) signalling, locked like cam orders: SDP/ICE
 *  carry both phones' network addresses, so they never travel in clear. */
export interface CameraSignal { id: string; from: string; signal: string }
export function lockSignal(keys: TeamKeys, value: CameraSignal, nonce24: Uint8Array): string {
  return lockPayload(keys, value, nonce24);
}
export function openSignal(keys: TeamKeys, payload: string): CameraSignal | null {
  if (typeof payload !== 'string' || !fitsPayload(payload, 65_536)) return null;
  const o = openPayload(keys, payload) as Partial<CameraSignal> | null;
  if (!o || typeof o.id !== 'string' || typeof o.from !== 'string' || typeof o.signal !== 'string') return null;
  if (!o.id || o.id.length > 64 || !o.from || o.from.length > 64 || !o.signal || o.signal.length > 32_768) return null;
  return { id: o.id, from: o.from, signal: o.signal };
}

export function lockCam(keys: TeamKeys, order: CamOrder, nonce24: Uint8Array): string {
  return lockPayload(keys, order, nonce24);
}

export function openCam(keys: TeamKeys, payload: string): CamOrder | null {
  if (typeof payload !== 'string' || !fitsPayload(payload, 65_536)) return null;
  const o = openPayload(keys, payload) as Partial<CamOrder> | null;
  // The gate that orders these compares `at`: an order without a finite one
  // poisoned it (newestAt became undefined and every duplicate landed).
  // The rest of the shape is rebuilt field by field, like the chat relay
  // snapshot: the lock proves the sender holds the secret, not that the
  // order is well-formed (an old/buggy owner build, or a helper crafting
  // one) — a missing `urls` with live:true crashed the camera screen's
  // transport effect on urls[0], and a non-string ticker text was
  // persisted into the camera phone's own broadcast settings.
  // `at` is also bounded to a sane epoch range: one absurd future stamp
  // (a buggy owner clock, a crafted order) poisoned CamOrderGate's
  // newest-seen mark and every real order after it read as stale.
  if (!o || typeof o !== 'object' || typeof o.at !== 'number' || !Number.isFinite(o.at) ||
    o.at < 0 || o.at > 4_102_444_800_000) return null; // 2100-01-01
  const pair = (v: unknown): [string, string] | null =>
    Array.isArray(v) && v.length === 2 && v.every((x) => typeof x === 'string' && x.length <= 4096)
      ? [canonicalId(v[0] as string), canonicalId(v[1] as string)]
      : null;
  const urls = pair(o.urls);
  if (!urls || typeof o.live !== 'boolean') return null;
  const num = (v: unknown): number | undefined =>
    typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 4_102_444_800_000 ? v : undefined;
  const bool = (v: unknown): boolean | undefined => (typeof v === 'boolean' ? v : undefined);
  const idOrNull = (v: unknown): string | null | undefined =>
    v === null ? null : typeof v === 'string' && canonicalId(v).length > 0 && canonicalId(v).length <= 80 ? canonicalId(v) : undefined;
  const order: CamOrder = { urls, live: o.live, at: o.at };
  const transportAt = num(o.transportAt);
  if (transportAt !== undefined) order.transportAt = transportAt;
  if (o.controlOnly === true) order.controlOnly = true;
  if (typeof o.note === 'string' && canonicalText(o.note)) order.note = canonicalText(o.note).slice(0, 300);
  // Same slot allowlist as the public snapshot: the camera phone shares
  // these as its YouTube/Facebook links, so a swapped or off-host pair
  // from a buggy owner build must not ride through as labelled links.
  const watch = cleanWatchLinks(o.watch);
  if (watch[0] || watch[1]) order.watch = watch;
  if (o.graphic === null || (typeof o.graphic === 'string' && /^[a-zA-Z][a-zA-Z0-9-]{0,39}$/.test(canonicalId(o.graphic)))) {
    order.graphic = o.graphic === null ? null : canonicalId(o.graphic);
    const graphicAt = num(o.graphicAt);
    if (graphicAt !== undefined) order.graphicAt = graphicAt;
    const seconds = o.graphicSeconds;
    if (order.graphic && typeof seconds === 'number' && Number.isInteger(seconds) && seconds >= 1 && seconds <= 60) {
      order.graphicSeconds = seconds;
    }
  }
  const replayAt = num(o.replayAt);
  if (replayAt !== undefined) order.replayAt = replayAt;
  const replayStopAt = num(o.replayStopAt);
  if (replayStopAt !== undefined) order.replayStopAt = replayStopAt;
  if (typeof o.replayBall === 'number' && Number.isInteger(o.replayBall) && o.replayBall >= 0 && o.replayBall <= 10_000) {
    order.replayBall = o.replayBall;
  }
  const record = bool(o.record);
  if (record !== undefined) order.record = record;
  const adId = idOrNull(o.adPick?.id);
  const adAt = num(o.adPick?.at);
  if (adId !== undefined && adAt !== undefined) order.adPick = { id: adId, at: adAt };
  for (const k of ['graphicSounds', 'breakSlate', 'endOfOver', 'breakHighlights', 'tickerScores'] as const) {
    const v = bool(o[k]);
    if (v !== undefined) order[k] = v;
  }
  const t = o.ticker;
  const tPos = typeof t?.pos === 'string' ? canonicalEnum(t.pos) : '';
  if (t && typeof t.on === 'boolean' && typeof t.text === 'string' && canonicalText(t.text) && (tPos === 'top' || tPos === 'bottom')) {
    order.ticker = { on: t.on, text: canonicalText(t.text).slice(0, 300), pos: tPos };
  }
  const bugId = idOrNull(o.sponsorBug?.id);
  const bugCorner = typeof o.sponsorBug?.corner === 'string' ? canonicalEnum(o.sponsorBug.corner) : '';
  if (bugId !== undefined && (bugCorner === 'tl' || bugCorner === 'tr')) {
    order.sponsorBug = { id: bugId, corner: bugCorner };
  }
  if (typeof o.forCamera === 'string' && canonicalId(o.forCamera).length > 0 && canonicalId(o.forCamera).length <= 80) {
    order.forCamera = canonicalId(o.forCamera);
  }
  const f = o.feed;
  const feedRole = typeof f?.role === 'string' ? canonicalEnum(f.role) : '';
  if (f && (feedRole === 'main' || feedRole === 'second')) {
    const port = (v: unknown): number | undefined =>
      typeof v === 'number' && Number.isInteger(v) && v > 0 && v <= 65535 ? v : undefined;
    const feed: NonNullable<CamOrder['feed']> = { role: feedRole };
    const listenPort = port(f.listenPort);
    if (listenPort !== undefined) feed.listenPort = listenPort;
    const toPort = port(f.to?.port);
    if (typeof f.to?.host === 'string' && canonicalId(f.to.host).length > 0 && canonicalId(f.to.host).length <= 255 &&
      !/[\s\u0000-\u001f\u007f]/.test(canonicalId(f.to.host)) && toPort !== undefined) {
      feed.to = { host: canonicalId(f.to.host), port: toPort };
    }
    const width = num(f.width);
    if (width !== undefined && Number.isInteger(width) && width > 0 && width <= 7680) feed.width = width;
    const height = num(f.height);
    if (height !== undefined && Number.isInteger(height) && height > 0 && height <= 7680) feed.height = height;
    order.feed = feed;
  }
  if (o.angle === 1 || o.angle === 2) order.angle = o.angle;
  if (Array.isArray(o.cameras)) {
    const seenCameraIds = new Set<string>();
    const seenCameraRoles = new Set<string>();
    const cameras = o.cameras
      .map((c) => (c && typeof c.id === 'string' && typeof c.role === 'string'
        ? { id: canonicalId(c.id), role: canonicalEnum(c.role) as 'main' | 'second' } : null))
      .filter((c): c is { id: string; role: 'main' | 'second' } => !!c && c.id.length > 0 && c.id.length <= 80 && (c.role === 'main' || c.role === 'second'))
      .filter((c) => {
        // One main, one second: two of a role left the scorer panel
        // showing both as Camera 1 (or 2) with no way to tell them apart.
        if (seenCameraIds.has(c.id) || seenCameraRoles.has(c.role)) return false;
        seenCameraIds.add(c.id);
        seenCameraRoles.add(c.role);
        return true;
      })
      .slice(0, 4);
    if (cameras.length) order.cameras = cameras;
  }
  return order;
}

// Keep only validated display state. Never send file paths or stream keys.
function cameraDisplay(c: Partial<CameraAdCatalog>) {
  return {
    ...(c.angle === 1 || c.angle === 2 ? {angle:c.angle} : {}),
    ...(typeof c.secondConnected === 'boolean' ? {secondConnected:c.secondConnected} : {}),
    ...(typeof c.mirroring === 'boolean' ? { mirroring: c.mirroring } : {}),
    ...(readCameraControl({ graphic: c.graphic }, 0) ?? {}),
    ...(readCameraControl({ graphicSounds: c.graphicSounds }, 0) ?? {}),
    ...(readCameraControl({ ticker: c.ticker }, 0) ?? {}),
    ...(readCameraControl({ sponsorBug: c.sponsorBug }, 0) ?? {}),
  };
}

export function lockCameraAds(keys: TeamKeys, catalog: CameraAdCatalog, nonce24: Uint8Array): string {
  // Deduped/capped like openCameraAds demands: a duplicate id in the
  // catalog made the scorer reject the WHOLE catalog, switches included.
  const seenAdIds = new Set<string>();
  const ads = catalog.ads
    .map((ad) => (ad && typeof ad.kind === 'string' ? { ...ad, kind: canonicalEnum(ad.kind) as 'image' | 'video' } : ad))
    .filter((ad) => ad && typeof ad.id === 'string' && canonicalId(ad.id).length > 0 && canonicalId(ad.id).length <= 80 &&
      typeof ad.name === 'string' && (ad.kind === 'image' || ad.kind === 'video') &&
      !seenAdIds.has(canonicalId(ad.id)) && (seenAdIds.add(canonicalId(ad.id)), true))
    .slice(0, 50).map(({ id, name, kind }) => ({ id: canonicalId(id), name: canonicalText(name) ? canonicalText(name).slice(0, 96) : 'Sponsor ad', kind }));
  const switches = {
    ...cameraDisplay(catalog),
    ...(typeof catalog.breakSlate === 'boolean' ? { breakSlate: catalog.breakSlate } : {}),
    ...(typeof catalog.endOfOver === 'boolean' ? { endOfOver: catalog.endOfOver } : {}),
    ...(typeof catalog.breakHighlights === 'boolean' ? { breakHighlights: catalog.breakHighlights } : {}),
    ...(typeof catalog.replayFeedback==='string' && ['off','starting','recording','preparing','playing','ended','failed','locked'].includes(catalog.replayFeedback) ? {replayFeedback:catalog.replayFeedback}:{}),
    ...(typeof catalog.tickerScores === 'boolean' ? { tickerScores: catalog.tickerScores } : {}),
    ...(typeof catalog.pointsTable === 'boolean' ? { pointsTable: catalog.pointsTable } : {}),
  };
  return lockPayload(keys, { ads, active: ads.some((ad) => canonicalId(ad.id) === canonicalId(catalog.active ?? '')) ? canonicalId(catalog.active as string) : null, ...switches }, nonce24);
}

export function openCameraAds(keys: TeamKeys, payload: string): CameraAdCatalog | null {
  // Same cap as openCam: the biggest legit catalog (50 ads) locks to well
  // under this, and nothing huge is decrypted or parsed here.
  if (typeof payload !== 'string' || !fitsPayload(payload, 65_536)) return null;
  const catalog = openPayload(keys, payload) as Partial<CameraAdCatalog> | null;
  if (!catalog || !Array.isArray(catalog.ads) || catalog.ads.length > 50) return null;
  const ads = catalog.ads;
  if (ads.some((ad) => !ad || typeof ad.id !== 'string' || !canonicalId(ad.id) || canonicalId(ad.id).length > 80 ||
    typeof ad.name !== 'string' || !canonicalText(ad.name) || canonicalText(ad.name).length > 96 ||
    typeof ad.kind !== 'string' || (canonicalEnum(ad.kind) !== 'image' && canonicalEnum(ad.kind) !== 'video'))) return null;
  // Duplicate ids rendered duplicate rows and an ad pick hit both copies.
  if (new Set(ads.map((ad) => canonicalId(ad.id))).size !== ads.length) return null;
  return {
    ads: ads.map(({ id, name, kind }) => ({ id: canonicalId(id), name: canonicalText(name), kind: canonicalEnum(kind) as 'image' | 'video' })),
    active: ads.some((ad) => canonicalId(ad.id) === canonicalId(catalog.active ?? '')) ? canonicalId(catalog.active as string) : null,
    ...cameraDisplay(catalog),
    ...(typeof catalog.breakSlate === 'boolean' ? { breakSlate: catalog.breakSlate } : {}),
    ...(typeof catalog.endOfOver === 'boolean' ? { endOfOver: catalog.endOfOver } : {}),
    ...(typeof catalog.breakHighlights === 'boolean' ? { breakHighlights: catalog.breakHighlights } : {}),
    ...(typeof catalog.replayFeedback==='string' && ['off','starting','recording','preparing','playing','ended','failed','locked'].includes(catalog.replayFeedback) ? {replayFeedback:catalog.replayFeedback}:{}),
    ...(typeof catalog.tickerScores === 'boolean' ? { tickerScores: catalog.tickerScores } : {}),
    ...(typeof catalog.pointsTable === 'boolean' ? { pointsTable: catalog.pointsTable } : {}),
  };
}

/* ---------------------------------------------------------------------------------------------
 * Facebook chat relay: owner phone ⇄ joined camera phone, token never moves.
 *
 * The owner's phone holds the Facebook account, so IT polls Graph (the same
 * FacebookChat the local camera screen uses) and answers the camera phone's
 * signed 'fb-chat' asks with a locked snapshot; a reply comes back as a
 * signed 'fb-chat-send' whose text is locked, and the owner posts it as the
 * Page/profile. Both directions ride the secret's box key (XChaCha20-Poly1305,
 * the same lock as the stream addresses), so on the public brokers a watcher
 * with only the live code sees ciphertext, and even the joined phone — which
 * can read the comments it asked for — never receives anything it could use
 * against the account later: no token, no live/video id, nothing to replay
 * once the match (and its secret) is over.
 * ------------------------------------------------------------------------------------------- */

export type FbChatRelayStatus = 'waiting' | 'live' | 'ended' | 'disabled' | 'error';

export interface FbChatRelayMessage {
  id: string;
  author: string;
  text: string;
  at: number;
  mine?: boolean;
}

export interface FbChatRelaySnapshot {
  status: FbChatRelayStatus;
  notice: string | null;
  messages: FbChatRelayMessage[];
  /** When the owner made this snapshot (epoch ms). */
  at: number;
  /**
   * Which owner-side poller made it (its start time). A new live or a
   * restarted owner poller is a new epoch, so the camera phone drops the
   * previous live's lines instead of mixing them in. Carries no identity.
   */
  epoch?: number;
}

/** The panel is for right now: the relay carries the newest lines only. */
export const MAX_FB_RELAY_MESSAGES = 50;
/** One relayed comment/reply line, capped so a snapshot stays a small MQTT message. */
export const MAX_FB_RELAY_TEXT = 500;
/** Whole-snapshot budget before locking (the lock hex-encodes, roughly doubling it). */
export const MAX_FB_RELAY_SNAPSHOT_CHARS = 24_000;

const RELAY_STATUSES: readonly string[] = ['waiting', 'live', 'ended', 'disabled', 'error'];

/**
 * A snapshot reduced to exactly what may cross to the camera phone: known
 * fields only (a stray token/id on the input object can never ride along),
 * every line capped, oldest lines dropped until the whole thing fits the
 * MQTT budget. Applied on lock AND on open, so neither side trusts the other.
 */
export function sanitizeFbChatRelaySnapshot(input: unknown): FbChatRelaySnapshot | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const s = input as Partial<FbChatRelaySnapshot>;
  const status = typeof s.status === 'string' ? canonicalEnum(s.status) : '';
  if (!RELAY_STATUSES.includes(status)) return null;
  if (!Array.isArray(s.messages)) return null;
  // Filter first, cap after: slicing the last 50 first let 50 damaged
  // lines push every valid older line out of the snapshot. Duplicate ids
  // collapse to their newest copy: the panel keys rows by id, and a
  // repeated line rendered twice (and ate a slot of the 50).
  const byId = new Map<string, FbChatRelayMessage>();
  for (const m of s.messages) {
    if (!m || typeof m !== 'object') continue;
    const line = m as Partial<FbChatRelayMessage>;
    if (typeof line.id !== 'string' || !canonicalId(line.id) || canonicalId(line.id).length > 80) continue;
    if (typeof line.text !== 'string' || !canonicalText(line.text)) continue;
    byId.delete(canonicalId(line.id));
    byId.set(canonicalId(line.id), {
      id: canonicalId(line.id),
      author: typeof line.author === 'string' && canonicalText(line.author) ? canonicalText(line.author).slice(0, 80) : 'Facebook viewer',
      text: canonicalText(line.text).slice(0, MAX_FB_RELAY_TEXT),
      at: Number.isFinite(canonicalStamp(line.at)) && canonicalStamp(line.at) > 0 ? canonicalStamp(line.at) : 0,
      ...(canonicalBool(line.mine) === true ? { mine: true } : {}),
    });
  }
  const messages = [...byId.values()];
  const snapshot: FbChatRelaySnapshot = {
    status: status as FbChatRelayStatus,
    notice: typeof s.notice === 'string' && canonicalText(s.notice) ? canonicalText(s.notice).slice(0, 300) : null,
    messages: messages.slice(-MAX_FB_RELAY_MESSAGES),
    at: Number.isFinite(canonicalStamp(s.at)) ? canonicalStamp(s.at) : 0,
    ...(Number.isFinite(canonicalStamp(s.epoch)) && canonicalStamp(s.epoch) > 0 ? { epoch: canonicalStamp(s.epoch) } : {}),
  };
  // Bytes, not characters: 500 Urdu/emoji chars are 1000+ UTF-8 bytes and
  // the lock hex-encodes them, so a char-counted budget locked a snapshot
  // openFbChatRelay's own cap then refused — the relay died on exactly the
  // comments this audience writes.
  while (snapshot.messages.length > 1 &&
    new TextEncoder().encode(JSON.stringify(snapshot)).byteLength > MAX_FB_RELAY_SNAPSHOT_CHARS) {
    snapshot.messages.shift();
  }
  return snapshot;
}

export function lockFbChatRelay(keys: TeamKeys, snapshot: FbChatRelaySnapshot, nonce24: Uint8Array): string {
  // Sanitize before locking too: what crosses is capped by construction,
  // not by the caller remembering to cap it.
  return lockPayload(keys, sanitizeFbChatRelaySnapshot(snapshot) ?? { status: 'error', notice: null, messages: [], at: snapshot.at }, nonce24);
}

export function openFbChatRelay(keys: TeamKeys, payload: string): FbChatRelaySnapshot | null {
  if (typeof payload !== 'string' || !fitsPayload(payload, MAX_FB_RELAY_SNAPSHOT_CHARS * 3)) return null;
  return sanitizeFbChatRelaySnapshot(openPayload(keys, payload));
}

/** One reply from the camera phone, locked for the owner to post. Null when it is not a sane line. */
export function lockFbChatSend(keys: TeamKeys, text: string, nonce24: Uint8Array): string | null {
  const clean = canonicalText(text);
  if (!clean || clean.length > MAX_FB_RELAY_TEXT) return null;
  return lockPayload(keys, { text: clean }, nonce24);
}

export function openFbChatSend(keys: TeamKeys, payload: string): string | null {
  if (typeof payload !== 'string' || !fitsPayload(payload, 4_000)) return null;
  const opened = openPayload(keys, payload) as { text?: unknown } | null;
  if (!opened || typeof opened.text !== 'string') return null;
  const clean = canonicalText(opened.text);
  return clean && clean.length <= MAX_FB_RELAY_TEXT ? clean : null;
}
