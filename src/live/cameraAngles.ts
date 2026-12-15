import AsyncStorage from '@react-native-async-storage/async-storage';
import { randomBytes } from './random';
import { canonicalId, canonicalUpper } from './inputLimits';

/**
 * Two camera angles, one smooth stream.
 *
 * YouTube and Facebook take only ONE stream per live, so the second phone cannot stream
 * directly. Instead the second phone sends its camera to the main phone over the local
 * network, and the main phone switches which picture goes into the one stream — viewers
 * see one smooth live, no cut, no rebuffer. The switch is video-only: the sound always
 * comes from the main phone's microphone.
 *
 * SAME NETWORK (this is a hard requirement, not a preference): the video flows phone to
 * phone over the local network, so both phones MUST be on the same WiFi, or one phone's
 * hotspot with the other connected to it. On different networks there is no local route
 * between the phones (NAT) — the video simply cannot flow. The only ways then would be
 * a cloud relay server (the second phone uploads over mobile data, the main phone pulls
 * it down — extra latency, lots of data, server infrastructure the app does not have)
 * or switching which phone streams to YouTube (a 5–10 s cut in the live). Neither is in
 * this build; if the phones are on different networks, two angles do not work.
 *
 * RANGE: on a ground the link works up to about 20–30 m with a clear line of sight.
 * Walls, stands and crowds shorten it. Keep both phones up high with a clear view of
 * each other, and the second camera within ~20–30 m if possible. The feed degrades
 * gracefully when the link gets weak (lower bitrate, dropped frames — never a freeze),
 * and if it drops altogether the stream falls back to the main camera by itself, so
 * viewers never see a black or frozen picture.
 */

export type CameraAngle = 1 | 2;
export type CameraRole = 'main' | 'second';
/** What the scorer sees about the second camera's link, from the main phone's measurements. */
export type FeedQuality = 'good' | 'weak' | 'lost' | 'off';

/** The port the main phone listens on for the second camera's feed. */
export const FEED_PORT = 19876;

/** The second feed starts here and steps down when the link gets weak. */
export const FEED_BITRATE_STEPS_KBPS = [4000, 2500, 1500, 800, 500] as const;
/** Below this many frames a second, the link counts as weak; below this, lost. */
export const FEED_WEAK_FPS = 10;
/** No frame for this long means the feed is gone (the stream falls back to Camera 1). */
export const FEED_LOST_MS = 1500;

const CAMERA_ID_KEY = 'cwm:camera-id';
const CAMERA_ID_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

let cameraIdPromise: Promise<string> | null = null;
let cameraIdCache: string | null = null;

/** This phone's stable camera id ("CAM-AB12CD"), made once and kept. */
export function getCameraId(): Promise<string> {
  // Single-flight: two concurrent first calls each minted an id, and the
  // loser's announce named a camera the stored id (and every later order
  // addressed to it) never matched.
  cameraIdPromise ??= mintCameraId().finally(() => {
    cameraIdPromise = null;
  });
  return cameraIdPromise;
}

async function mintCameraId(): Promise<string> {
  // Cached for the session: when the save (or a later read) fails, each
  // call used to mint a NEW id, so announces named one camera and the
  // orders addressed to it another.
  if (cameraIdCache) return cameraIdCache;
  const existing = await AsyncStorage.getItem(CAMERA_ID_KEY).catch(() => null);
  const healed = existing ? canonicalUpper(existing) : undefined;
  if (healed && /^CAM-[A-Z0-9]{6}$/.test(healed)) {
    cameraIdCache = healed;
    if (healed !== existing) await AsyncStorage.setItem(CAMERA_ID_KEY, healed).catch(() => undefined);
    return healed;
  }
  const id = `CAM-${Array.from(randomBytes(6), (b) => CAMERA_ID_ALPHABET[b % CAMERA_ID_ALPHABET.length]).join('')}`;
  cameraIdCache = id;
  await AsyncStorage.setItem(CAMERA_ID_KEY, id).catch(() => undefined);
  return id;
}

export function isCameraId(value: unknown): value is string {
  return typeof value === 'string' && /^CAM-[A-Z0-9]{6}$/.test(value);
}

/** A camera id as orders address it (trimmed, upper-case), or '' when not one. */
export const cleanCameraId = (value: unknown): string => {
  const clean = typeof value === 'string' ? canonicalUpper(value) : '';
  return isCameraId(clean) ? clean : '';
};

/** "192.168.1.20" only — a hostname, a public address or junk is not a LAN feed target. */
const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
export function isLanIp(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const m = IPV4.exec(canonicalId(value));
  if (!m) return false;
  // Leading zeros: some native parsers read 010 as octal, so the address
  // checked here would not be the address the feed actually dials.
  if (m.slice(1).some((part) => part.length > 1 && part.startsWith('0'))) return false;
  const parts = m.slice(1).map(Number);
  if (parts.some((n) => n > 255)) return false;
  const [a, b] = parts as [number, number, number, number];
  // Site-local only: 10/8, 172.16/12, 192.168/16. A mobile-data address is not a LAN.
  if (a === 10) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  return false;
}

export interface FeedTarget {
  host: string;
  port: number;
}

export function isFeedTarget(value: unknown): value is FeedTarget {
  const v = value as Partial<FeedTarget> | null;
  return !!v && isLanIp(v.host) && typeof v.port === 'number' && Number.isInteger(v.port) && v.port > 0 && v.port <= 65535;
}

/**
 * Link quality from what the main phone actually measured: frames per second arriving
 * and the longest gap between frames. Good is a smooth picture; weak is soft or
 * stuttering but still moving; lost is no picture at all (fall back to Camera 1).
 */
export function feedQuality(fps: number, longestGapMs: number): FeedQuality {
  // NaN comparisons are all false, so an unmeasured feed read as 'good'
  // and the stream never fell back to Camera 1.
  if (!Number.isFinite(fps) || !Number.isFinite(longestGapMs) || fps <= 0 || longestGapMs >= FEED_LOST_MS) return 'lost';
  if (fps < FEED_WEAK_FPS || longestGapMs > 500) return 'weak';
  return 'good';
}

export const feedQualityLabel: Record<FeedQuality, string> = {
  good: 'Good',
  weak: 'Weak',
  lost: 'Lost',
  off: 'Off',
};

export function otherAngle(angle: CameraAngle): CameraAngle {
  return angle === 1 ? 2 : 1;
}

/** The angle the live is showing, for the scoreboard / snapshot / switch buttons. */
export function angleLabel(angle: CameraAngle): string {
  return angle === 1 ? 'Camera 1' : 'Camera 2';
}

/* ---------------------------------------------------------------------------------------------
 * Live angle, kept in memory (not stored): the owner's phone knows it from the main
 * camera's reports, and the public snapshot carries it so the web scorer sees it too.
 * ------------------------------------------------------------------------------------------- */

const liveAngles = new Map<string, CameraAngle>();

export function setLiveAngle(matchId: string, angle: CameraAngle): void {
  if (canonicalId(matchId)) liveAngles.set(canonicalId(matchId), angle);
}

export function getLiveAngle(matchId: string): CameraAngle | undefined {
  return liveAngles.get(canonicalId(matchId));
}

export function clearLiveAngle(matchId: string): void {
  liveAngles.delete(canonicalId(matchId));
}

/* ---------------------------------------------------------------------------------------------
 * Help text. One wording everywhere, so the scorer, the camera phones and the second-phone
 * sheet all say the same thing about the network and the range.
 * ------------------------------------------------------------------------------------------- */

/** Shown on Camera 2 itself when the main phone cannot be reached. */
export const CAMERA2_SAME_NETWORK =
  'Camera 2 connect nahi ho raha — dono phone par internet check karen, ya dono ko same WiFi / ek phone ke hotspot par le ayen.';

/** Short version, for the camera screen and the switch buttons. */
export const TWO_CAMERAS_SHORT =
  'Camera 2 works on the same WiFi/hotspot and on different internets too — same network is faster and uses no mobile data.';

/** Full version, for the Second phone sheet and the cameras section. */
export const TWO_CAMERAS_HELP =
  'Two angles work both ways: both camera phones on the same WiFi (or one phone’s hotspot), or on completely different internets, even kilometres apart. ' +
  'Same network is best on a ground — faster, no mobile data, and the link works up to about 20–30 m with a clear line of sight; walls, stands and crowds shorten it. ' +
  'On different internets Camera 2 uses mobile data and the picture adjusts to the connection. If the link gets weak the second picture goes soft instead of freezing, and if it drops the stream falls back to Camera 1 by itself.';
