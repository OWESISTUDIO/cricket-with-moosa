import { parseJsonText } from '../live/inputLimits';
/**
 * AUTOMATIC ball-speed detection, from the replay video itself.
 *
 * The camera does not move — it sits on a tripod (FAISAL: "camera hilta to nhn") — so
 * the background is stable and frame differencing is a reliable motion signal. The
 * hard parts that remain are the ball itself: small, fast, sometimes blurred, and
 * lighting that changes. Nothing here pretends otherwise: the detector returns a
 * confidence band, and when it is unsure it says so instead of inventing a speed.
 *
 * How it works (see src/engine/ballSpeed.ts for the speed math — same 22-yard pitch,
 * same 1.08 release factor, same bounds):
 * - The native side (BallSpeedDetect.kt) pulls frames out of the replay clip with
 *   MediaMetadataRetriever, downscales them to a coarse luminance grid, and reports
 *   one MotionSample per ~100 ms: total motion, peak cell, motion centroid, compactness.
 * - This module finds the delivery in that series. A replay clip is 10 s ending just
 *   before the ball was scored, so the flight sits in the last ~3 s: bowler motion,
 *   then a short quiet-ish stretch while only the ball moves, then a big burst as
 *   the bat plays the shot. Release is the start of that quiet stretch, arrival is
 *   the start of the burst.
 * - Confidence comes from the shape of the signal: enough flight samples, the motion
 *   cluster advancing steadily along one axis (the pitch), the cluster staying
 *   compact (a ball, not a body), and the burst clearly bigger than the flight.
 *   High confidence auto-attaches to the next ball; medium is shown to the scorer
 *   to tap to use; low means "couldn't measure" and the manual taps are the fallback.
 * - A speed is NEVER shown unless the flight time (0.25–2.0 s) and the speed
 *   (40–200 km/h) are both plausible — otherwise the result is null with a reason.
 */

import { averageKmh, isValidSpeed, MAX_FLIGHT_SECONDS, MIN_FLIGHT_SECONDS, releaseKmh } from './ballSpeed';

/** One motion sample from the native frame sampler, ~100 ms apart. */
export interface MotionSample {
  /** ms from the start of the sampled window. */
  tMs: number;
  /** Mean |luminance change| vs the previous frame, 0..1. */
  total: number;
  /** Largest single-cell change, 0..1. */
  peak: number;
  /** Centroid x of the moving cells, 0..1, or null when nothing moves. */
  cx: number | null;
  /** Centroid y of the moving cells, 0..1, or null when nothing moves. */
  cy: number | null;
  /** Share of the motion in the brightest cell, 0..1 — high for a small ball. */
  compact: number;
}

/** How much the detector trusts its own answer. */
export type ConfidenceBand = 'high' | 'medium' | 'low';

export interface DetectedDelivery {
  releaseMs: number;
  arrivalMs: number;
  flightSeconds: number;
  speedKmh: number;
  /** 0..1, from the shape of the motion signal (see detectDelivery). */
  confidence: number;
  band: ConfidenceBand;
}

export type DetectResult =
  | { ok: true; delivery: DetectedDelivery }
  | { ok: false; reason: string };

/** Samples are taken this far apart by the native sampler. */
export const SAMPLE_STEP_MS = 100;
/** Only the tail of the replay clip holds the delivery — it ends at the scored moment. */
export const DETECTION_WINDOW_MS = 3000;
/** Below this total motion a frame counts as quiet. */
export const NOISE_FLOOR = 0.02;
/** At or above this total motion a frame is a big body movement (run-up, shot). */
export const BURST_MIN = 0.12;
/** Flight motion stays below this — the ball is small next to a swinging bat. */
export const FLIGHT_TOTAL_MAX = 0.1;
/** A flight cluster must be at least this compact (a ball, not a body). */
export const COMPACT_MIN = 0.25;
/** Fewer flight samples than this and the timing is a guess, not a measurement. */
export const MIN_FLIGHT_SAMPLES = 3;

const HIGH_CONFIDENCE = 0.7;
const MEDIUM_CONFIDENCE = 0.45;

function bandOf(confidence: number): ConfidenceBand {
  if (confidence >= HIGH_CONFIDENCE) return 'high';
  if (confidence >= MEDIUM_CONFIDENCE) return 'medium';
  return 'low';
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] as number) + ((sorted[mid] as number) - (sorted[mid - 1] as number)) / 2 : (sorted[mid] as number);
}

/**
 * Parses the JSON the native sampler returns into motion samples, or null when it
 * is not a usable series (wrong shape, out-of-range numbers, too few samples).
 */
export function parseMotionSamples(json: string): MotionSample[] | null {
  let parsed: unknown;
  try {
    parsed = parseJsonText(json);
  } catch {
    return null;
  }
  const raw = (parsed as { samples?: unknown })?.samples;
  if (!Array.isArray(raw) || raw.length < 10) return null;
  const samples: MotionSample[] = [];
  for (const item of raw as Record<string, unknown>[]) {
    if (!item || typeof item !== 'object') return null;
    const tMs = item.tMs;
    const total = item.total;
    const peak = item.peak;
    const cx = item.cx;
    const cy = item.cy;
    const compact = item.compact;
    if (
      typeof tMs !== 'number' || !Number.isFinite(tMs) ||
      typeof total !== 'number' || !Number.isFinite(total) || total < 0 || total > 1 ||
      typeof peak !== 'number' || !Number.isFinite(peak) || peak < 0 || peak > 1 ||
      !(cx === null || (typeof cx === 'number' && Number.isFinite(cx) && cx >= 0 && cx <= 1)) ||
      !(cy === null || (typeof cy === 'number' && Number.isFinite(cy) && cy >= 0 && cy <= 1)) ||
      typeof compact !== 'number' || !Number.isFinite(compact) || compact < 0 || compact > 1
    ) {
      return null;
    }
    samples.push({ tMs, total, peak, cx, cy, compact });
  }
  samples.sort((a, b) => a.tMs - b.tMs);
  return samples;
}

/**
 * Finds the delivery in a motion series. Returns the flight and the estimated
 * release speed, or a reason why no speed can be trusted. Pure: same samples in,
 * same answer out — this is the unit-testable heart of automatic detection.
 */
export function detectDelivery(samples: readonly MotionSample[]): DetectResult {
  if (samples.length < 10) return { ok: false, reason: 'too-few-samples' };
  const span = (samples[samples.length - 1] as MotionSample).tMs - (samples[0] as MotionSample).tMs;
  if (span < 1000) return { ok: false, reason: 'too-short' };

  // A stable tripod means a quiet background. If the frame never settles — a
  // lighting swing, the phone knocked — no frame can be trusted as "the ball".
  const baseline = median(samples.map((s) => s.total));
  if (baseline > 0.08) return { ok: false, reason: 'unstable' };
  const anyMotion = samples.some((s) => s.total >= NOISE_FLOOR);
  if (!anyMotion) return { ok: false, reason: 'no-motion' };

  // The shot: the last big-motion peak near the end of the window. The clip ends
  // just before the ball was scored, so the burst is the bat playing it — a big
  // motion earlier in the window is the bowler's run-up, not the arrival.
  const lastT = (samples[samples.length - 1] as MotionSample).tMs;
  let burstIdx = -1;
  for (let i = samples.length - 1; i >= 0; i--) {
    const s = samples[i] as MotionSample;
    if (s.tMs <= lastT - 1500) break;
    if (s.total >= BURST_MIN) {
      burstIdx = i;
      break;
    }
  }
  if (burstIdx < 0) return { ok: false, reason: 'no-arrival' };
  // Arrival is the start of the burst run, not its peak — the ball reaches the
  // bat as the burst begins.
  let arrivalIdx = burstIdx;
  while (arrivalIdx > 0 && (samples[arrivalIdx - 1] as MotionSample).total >= BURST_MIN * 0.5) arrivalIdx -= 1;

  // Walk back from the burst while the motion still looks like a ball in flight:
  // modest, compact, with a centroid that keeps advancing along one axis.
  const flight: MotionSample[] = [];
  for (let i = arrivalIdx - 1; i >= 0; i--) {
    const s = samples[i] as MotionSample;
    if (s.total < NOISE_FLOOR || s.total > FLIGHT_TOTAL_MAX || s.compact < COMPACT_MIN || s.cx === null || s.cy === null) break;
    flight.unshift(s);
  }
  if (flight.length < MIN_FLIGHT_SAMPLES) return { ok: false, reason: 'no-flight' };

  const first = flight[0] as MotionSample;
  const last = flight[flight.length - 1] as MotionSample;
  const arrival = samples[arrivalIdx] as MotionSample;
  const flightSeconds = (arrival.tMs - first.tMs) / 1000;
  if (flightSeconds < MIN_FLIGHT_SECONDS || flightSeconds > MAX_FLIGHT_SECONDS) {
    return { ok: false, reason: 'flight-out-of-range' };
  }
  const avg = averageKmh(flightSeconds);
  if (avg === null) return { ok: false, reason: 'flight-out-of-range' };
  const speedKmh = releaseKmh(flightSeconds);
  if (speedKmh === null || !isValidSpeed(speedKmh)) return { ok: false, reason: 'speed-out-of-range' };

  // Confidence from the shape of the signal, each part 0..1 weighted.
  const steps = flight.length - 1;
  let advancing = 0;
  // The pitch runs along one axis; the ball advances along it and barely moves on the other.
  const dx = (last.cx as number) - (first.cx as number);
  const dy = (last.cy as number) - (first.cy as number);
  const alongX = Math.abs(dx) >= Math.abs(dy);
  for (let i = 1; i < flight.length; i++) {
    const prev = flight[i - 1] as MotionSample;
    const cur = flight[i] as MotionSample;
    const step = alongX ? (cur.cx as number) - (prev.cx as number) : (cur.cy as number) - (prev.cy as number);
    const direction = alongX ? Math.sign(dx) : Math.sign(dy);
    if (direction === 0 || step * direction >= -0.02) advancing += 1;
  }
  const monotonic = steps > 0 ? advancing / steps : 0;
  const meanCompact = flight.reduce((sum, s) => sum + s.compact, 0) / flight.length;
  const burstTotal = (samples[burstIdx] as MotionSample).total;
  const flightMax = Math.max(...flight.map((s) => s.total));
  const separation = burstTotal >= 2 * flightMax ? 1 : burstTotal > flightMax ? 0.5 : 0;
  const touchesStart = first.tMs === (samples[0] as MotionSample).tMs;
  const nearBounds = flightSeconds < 0.35 || flightSeconds > 1.5;

  let confidence = 0.5;
  if (flight.length >= 5) confidence += 0.15;
  confidence += 0.1 * monotonic;
  // A ball advances steadily along the pitch. A centroid that jumps back and
  // forth is not a ball in flight — it is bodies moving, and the timing is not
  // to be trusted.
  if (monotonic < 0.8) confidence -= 0.25;
  if (meanCompact >= 0.4) confidence += 0.1;
  confidence += 0.1 * separation;
  if (touchesStart) confidence -= 0.15;
  if (nearBounds) confidence -= 0.1;
  confidence = Math.max(0, Math.min(1, confidence));

  return {
    ok: true,
    delivery: {
      releaseMs: first.tMs,
      arrivalMs: arrival.tMs,
      flightSeconds,
      speedKmh,
      confidence,
      band: bandOf(confidence),
    },
  };
}

/** Motion series straight to a speed, or null with the reason it cannot be trusted. */
export function detectBallSpeed(samples: readonly MotionSample[]): DetectResult {
  return detectDelivery(samples);
}
