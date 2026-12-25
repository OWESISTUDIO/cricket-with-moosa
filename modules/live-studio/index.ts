import { requireNativeModule, requireNativeView } from 'expo';
import { cutErrorRetryable, cutTimeoutMs, withRetries } from '../../src/engine/replayReliability';
import type { ComponentType } from 'react';
import type { ViewProps } from 'react-native';

export interface LiveStatusEvent {
  // 'recovering': the frozen-picture watchdog is reopening the camera
  // in place; destinations stay connected, only the message moves.
  // 'warning': the live keeps running but something the operator must
  // know degraded (mic silent, background protection lost) — same
  // message-only handling, destination state untouched.
  state: 'preview' | 'connecting' | 'live' | 'retrying' | 'failed' | 'stopped' | 'recovering' | 'warning';
  destination: 'youtube' | 'facebook';
  message: string | null;
}

export interface LiveStudioViewProps extends ViewProps {
  /** [YouTube RTMP URL, Facebook RTMPS URL]; an empty string skips that destination. */
  urls: [string, string];
  streaming: boolean;
  /** Hold a break slate briefly while a saved broadcast reconnects. */
  resumeBreak?: boolean;
  facing: 'back' | 'front';
  /**
   * JSON {back, front} of the remembered pinch zoom for each camera (see
   * src/camera/zoom.ts). The native camera resets to 1× whenever it stops or
   * switches, so the view restores the open camera's level from this on every
   * start and flip; a pinch updates the native copy immediately and reports
   * through onZoom for the app to persist.
   */
  zoomLevels?: string;
  /** JSON of the score model (src/design/scoreModel.ts) — drawn natively if no image is given. */
  overlay: string;
  /**
   * A PNG (file:// uri) of the scoreboard drawn by the app in the match's design, the size of the
   * stream frame with a transparent background. When set it is laid over the picture as is.
   */
  overlayImage?: string;
  /**
   * The manual graphic on the stream now (a Graphic id from src/camera/Graphics, or
   * '' when none). Only a change matters: a graphic arriving plays the in-whoosh in
   * the stream and it leaving plays the out-whoosh, through the same file-audio
   * feed as the truck's horn — the phone itself stays silent.
   */
  graphic?: string;
  /** Graphic show/hide whooshes in the stream (default on). */
  graphicSounds?: boolean;
  /**
   * The scoreboard itself is the thing on air (no graphic, ad, break slate
   * or hidden bar). A flip animates the board in/out — slide and fade —
   * with the light whoosh, unless a graphic is the other half of the flip
   * and its whoosh already sounded. Held steady through a replay, whose
   * wipe owns that transition.
   */
  scoreBar?: boolean;
  /**
   * The scoreboard size factor (item 85): 1 is Normal, 0.85 Chhota, 1.2 Bara.
   * Scales the bar the NATIVE fallback painter draws (about its bottom edge);
   * the app-drawn overlay image already carries the same factor inside it.
   */
  barScale?: number;
  /**
   * JSON {uri, corner: 'tl' | 'tr'} of the persistent sponsor logo (a TV
   * channel-style bug) the native painter draws in a top corner when it paints
   * the fallback bar itself, or "" for none. When the app-drawn overlay image
   * is in use the bug already rides inside that picture.
   */
  sponsorBug?: string;
  /** Stream height: 1080 (Full HD, default) or 720. Read when the camera is prepared. */
  quality?: 720 | 1080;
  /** Stream frame rate: 30 (default) or 60. If the phone cannot sustain 60 at the chosen
   * quality, the native side falls back to 30 instead of failing to start. */
  fps?: 30 | 60;
  /** The screen's way round, sent after it turns; the stream is prepared again to match. */
  orientation?: 'portrait' | 'landscape';
  /** Phone microphone in the stream (default on). */
  mic?: boolean;
  /** JSON {id,label,colour}; a new id plays the celebration once. */
  celebration: string;
  onStatus?: (event: { nativeEvent: LiveStatusEvent }) => void;
  /** Record without going live (the Record button). */
  recordOnly?: boolean;
  /** JSON {id, seconds, slow, endAt, label, colour, accent}: a new id replays a moment with a wipe. */
  replayAsk?: string;
  onReplay?: (event: { nativeEvent: { state: 'preparing' | 'playing' | 'ended' | 'failed' | 'noaudio' | 'measure-clip' | 'measure-failed'; message?: string; path?: string } }) => void;
  /** Record the match to the phone while live (default on). */
  record?: boolean;
  /**
   * The sole local recording started / stopped / failed, with the file path
   * and the time (ms). It is clean camera-only video (no scoreboard, graphics
   * or sponsor-ad picture burned in); the composited broadcast picture is
   * streamed but never recorded on the phone. A 'failed' means that span has
   * no local recording for replay/highlights — the stream is unaffected.
   */
  onRecord?: (event: { nativeEvent: { state: 'buffering' | 'started' | 'stopped' | 'failed' | 'missing'; path: string; at: number; message?: string; recovering?: boolean } }) => void;
  /** The camera's zoom now, its most, and which camera it is — after a pinch only
   * (never on a start/switch, so a restored or reset zoom is never recorded as the
   * operator's choice). Pinch is the only way to zoom — there is no zoom button —
   * and it is handled natively; the app only remembers the result per camera. */
  onZoom?: (event: { nativeEvent: { zoom: number; max: number; facing: 'back' | 'front' } }) => void;
  /**
   * JSON of the Adjust panel's native grade values {brightness, exposure, highlights,
   * shadows, contrast, saturation, temperature} (see gradeToNative in
   * src/camera/grade.ts). The grade is
   * applied to the camera picture in the GL chain, under the score graphics and ads.
   */
  grade?: string;
  /**
   * The camera's exposure compensation range and current value. `sliding` is true
   * while the operator's right-side drag on the picture is changing it, so the app
   * can show the exposure indicator and fade it when the drag ends.
   */
  onExposure?: (event: { nativeEvent: { min: number; max: number; value: number; sliding: boolean } }) => void;
  /** A tap on the picture focused there; x/y are 0..1 across the picture, for the focus ring. */
  onFocusTap?: (event: { nativeEvent: { x: number; y: number } }) => void;
  /** "normX,normY|id" to trigger tap-to-focus on the camera feed. */
  focusAt?: string;
  /** JSON {id, uri} to play a sponsor video ad on stream, or "" to stop. */
  adVideo?: string;
  onAdVideo?: (event: { nativeEvent: { state: 'playing' | 'ended' | 'failed' | 'noaudio'; message?: string; recovering?: boolean } }) => void;
  /**
   * JSON {id, url, loop} to mirror the other phone's Facebook/YouTube live
   * (loop=false) or recorded reel/video (loop=true) full-frame into this phone's stream (scoreboard already burned into
   * the source picture), or "" to stop. A new id restarts with a fresh
   * resolved URL. Ads/replays refuse while the mirror owns the frame.
   */
  mirror?: string;
  onMirror?: (event: { nativeEvent: { id: string; state: 'playing' | 'buffering' | 'reconnecting' | 'refused' | 'ended' | 'failed' | 'noaudio'; message?: string } }) => void;
  /**
   * Two angles (main camera only): JSON {port, auth} to listen on the LAN for the
   * second camera's feed, or "" to stop listening. `auth` is the join-secret-derived
   * feed key (feedAuthKey): the sender must answer the challenge or it is rejected.
   * The feed is drawn under the scoreboard.
   */
  feedListen?: string;
  /** WebRTC signalling from Camera 2 (via MQTT), for the internet road. */
  feedSignal?: string;
  /** "1|id" / "2|id": which camera angle is live (a new id applies it once). */
  angle?: string;
  /**
   * Second-camera feed events: connected (a sender arrived), stats (measured
   * frames/s, kilobits/s, longest gap), angle (the live angle changed), lost (the
   * feed died — the stream already fell back to Camera 1), failed.
   */
  /** "main" | "ultrawide": which back lens opens. Ultra-wide only where the phone has one. */
  lens?: 'main' | 'ultrawide';
  /** Whether this phone has an ultra-wide back lens, and which lens is open. */
  onLens?: (event: { nativeEvent: { ultrawide: boolean; lens: 'main' | 'ultrawide' } }) => void;
  onFeed?: (event: { nativeEvent: { state: 'connected' | 'stats' | 'angle' | 'lost' | 'failed' | 'signal'; angle?: number; fps?: number; kbps?: number; gapMs?: number; message?: string; recovering?: boolean } }) => void;
}

export const LiveStudioView: ComponentType<LiveStudioViewProps> = requireNativeView('LiveStudio');

export interface CameraFeedViewProps extends ViewProps {
  /** The main phone's LAN address (from the owner's order). */
  host: string;
  /** The main phone's feed port. */
  port: number;
  /** Send this camera to the main phone. */
  sending: boolean;
  /** WebRTC signalling from Camera 1 (via MQTT), for the internet road. */
  signal?: string;
  /** Join-secret-derived feed key: proves this sender to Camera 1 on the LAN road. */
  auth?: string;
  /** preview | connecting | sending | reconnecting | failed | signal. */
  onFeedStatus?: (event: { nativeEvent: { state: 'preview' | 'connecting' | 'sending' | 'reconnecting' | 'failed' | 'signal'; message?: string; recovering?: boolean } }) => void;
}

/**
 * The second camera phone's screen: its own camera, previewed so the operator can
 * aim it, and sent to the main phone over the local network while `sending` is on.
 * This phone never streams to YouTube or Facebook itself.
 */
export const CameraFeedView: ComponentType<CameraFeedViewProps> = requireNativeView('CameraFeed');

/**
 * This phone's LAN address (WiFi or hotspot), for the second camera's feed.
 * Null when there is no local network — Camera 2 then uses the internet
 * (WebRTC) road instead. Android only.
 */
export function getLanAddress(): Promise<string | null> {
  const m = requireNativeModule<{ getLanAddress: () => Promise<string | null> }>('LiveStudio');
  return m.getLanAddress();
}

/**
 * Cuts moments ([startMs, endMs] from the start of a recording) out of a recorded match and joins
 * them into one MP4 at `output` (plain paths, no file://). Android only.
 */
export function makeHighlightsMany(parts: { path: string; segments: [number, number][] }[], output: string): Promise<string> {
  const m = requireNativeModule<{ makeHighlightsMany: (p: { path: string; segments: [number, number][] }[], o: string) => Promise<string> }>('LiveStudio');
  return m.makeHighlightsMany(parts, output);
}

/**
 * makeHighlightsMany with the replay-reliability discipline (FAISAL,
 * 2026-12-14: 100%, however many times): transient failures retry with a
 * FRESH output name from `makeOutput(attempt)` — a half-written file from
 * a failed/killed cut can never poison the retry — and a hung native cut
 * times out so the caller's busy flag frees instead of disabling the
 * button forever. A missing recording fails at once, plainly.
 */
// Issue 37: one native cut at a time, app-wide. Two screens (or a
// break reel beside a highlights tap) starting cuts together heated
// weak phones and starved each other; they queue here instead.
let cutQueue: Promise<unknown> = Promise.resolve();

export function makeHighlightsReliable(
  parts: { path: string; segments: [number, number][] }[],
  makeOutput: (attempt: number) => string,
  timeoutMs = 300_000,
): Promise<string> {
  const run = () => withRetries((attempt) => makeHighlightsMany(parts, makeOutput(attempt)), {
    attempts: 3,
    // The caller's timeout is a floor, grown with the footage in
    // the plan: a whole-match join is hours of copying and a
    // clip-sized cap timed every attempt out mid-copy.
    timeoutMs: cutTimeoutMs(parts, timeoutMs),
    // Issue 37: timeout par retry foran chal padta tha jabke purana
    // native cut abhi chal raha hota — kai cuts ek sath, aadhi files.
    // Retry purane cut ke khatam hone ka intezar karega.
    waitForTimedOutAttempt: true,
    shouldRetry: (e) => cutErrorRetryable(e),
  });
  const result = cutQueue.then(run, run);
  cutQueue = result.catch(() => undefined);
  return result;
}

/**
 * Whether a video file can actually be read (header + a video sample).
 * Null when the native module is not there (web/iOS) or the check itself
 * failed — the caller then falls back to its size checks instead of
 * treating an unknown as a dead file. Android only.
 */
export async function isReadableVideo(path: string): Promise<boolean | null> {
  try {
    const m = requireNativeModule<{ isReadableVideo: (p: string) => Promise<boolean> }>('LiveStudio');
    return await m.isReadableVideo(path);
  } catch {
    return null;
  }
}

export function makeHighlights(input: string, segments: [number, number][], output: string): Promise<string> {
  const m = requireNativeModule<{ makeHighlights: (i: string, s: [number, number][], o: string) => Promise<string> }>('LiveStudio');
  return m.makeHighlights(input, segments, output);
}

/**
 * Motion samples out of the last windowMs of a replay clip, every stepMs, for
 * automatic ball-speed detection. Android only; the JSON is parsed by
 * parseMotionSamples in src/engine/ballSpeedDetect.ts. Throws when the clip
 * cannot be opened — the caller treats that as "couldn't measure".
 */
export function sampleMotion(path: string, windowMs = 3000, stepMs = 100): Promise<string> {
  const m = requireNativeModule<{ sampleMotion: (p: string, w: number, s: number) => Promise<string> }>('LiveStudio');
  return m.sampleMotion(path, windowMs, stepMs);
}

/**
 * Removes a solid-colour background from a logo at import time (LogoBg.kt):
 * a file:// PNG with the background transparent, or null when there is
 * nothing to clean, the background is not one solid colour, or the image
 * cannot be read. Android only; the caller keeps the original logo when the
 * module is missing (web, iOS) or returns null.
 */
export function removeLogoBackground(uri: string): Promise<string | null> {
  const m = requireNativeModule<{ removeLogoBackground: (uri: string) => Promise<string | null> }>('LiveStudio');
  return m.removeLogoBackground(uri);
}

/**
 * Camera-screen immersive mode (FAISAL, 2026-12-20): hide the phone's
 * status + navigation bars while the camera screen is open, MX Player
 * style — a swipe from the edge where the bars live brings them back
 * for a moment, then they hide themselves. On button-navigation phones
 * the bar otherwise sits over the camera's side rails. Android only;
 * a missing module (web/iOS/old build) is a quiet no-op.
 */
export async function setImmersiveMode(enabled: boolean): Promise<boolean> {
  try {
    return await requireNativeModule<{ setImmersiveMode: (e: boolean) => Promise<boolean> }>('LiveStudio').setImmersiveMode(enabled);
  } catch {
    return false;
  }
}

/** Minimize only once Android has accepted the live foreground service. */
export async function minimizeLive(): Promise<boolean> {
  try {
    return await requireNativeModule<{ minimizeLive: () => Promise<boolean> }>('LiveStudio').minimizeLive();
  } catch {
    return false;
  }
}
