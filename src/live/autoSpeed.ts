import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSyncExternalStore } from 'react';
import type { ConfidenceBand } from '@/engine/ballSpeedDetect';

/**
 * Automatic ball speed: what the detector found for the last delivery, and the
 * switch that turns it off.
 *
 * Auto is ON BY DEFAULT (FAISAL's decision: "by default auto ho"). The detector
 * runs on the camera phone for every replay; a high-confidence speed attaches to
 * the next ball on its own, a medium one is shown to the scorer to tap to use,
 * and when the detector is unsure it says so and the ball goes unmeasured
 * (auto is the only mode — the manual taps are gone). The switch exists for
 * low-end phones — sampling frames costs CPU
 * while a replay plays — and it is persisted, so it stays as the scorer left it.
 *
 * The suggestion is per delivery: it is cleared when a ball is recorded (see
 * ScoringPanel) and it expires on its own after a minute, so a speed can never
 * leak onto the wrong ball.
 */

const SETTING_KEY = 'cwm:auto-speed';
/** A suggestion from a replay older than this is not the ball being scored now. */
export const SUGGESTION_FRESH_MS = 60_000;

export type AutoSpeedState =
  | { status: 'idle' }
  // 45C: measuring/failed carry the same delivery context as the
  // measurement (44C tagged only 'measured'). Untagged, a failure or
  // a still-measuring line from the previous match/ball showed in
  // this panel as this delivery's — and measuring had no expiry at
  // all, so a hung sampler left "measuring…" up for the session.
  | { status: 'measuring'; at: number; context?: string }
  // 44C: `context` names the exact delivery the speed was measured
  // for (match|ball count|innings, built by the caller). The store is
  // global, so an untagged suggestion outlived a remote ball, an
  // innings end and a match swap inside its fresh minute and attached
  // to the following delivery — the pendingSpeed lesson (42C/43C) on
  // the auto path, which no panel effect cleared. Consumers attach /
  // offer it only while their context still matches.
  | { status: 'measured'; speedKmh: number; confidence: ConfidenceBand; at: number; context?: string }
  | { status: 'failed'; reason: string; at: number; context?: string };

let enabled = true; // Default ON — see the module comment.
let settingLoaded = false;
let settingLoadPromise: Promise<void> | null = null;
/** A toggle made while the saved setting was still reading wins over it. */
let changedBeforeLoad = false;
let state: AutoSpeedState = { status: 'idle' };
let expiryTimer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<() => void>();

function emit(): void {
  for (const l of listeners) l();
}

/**
 * A suggestion is only for the delivery just played: it expires after a minute
 * on its own, so no screen has to check freshness at render time and a speed
 * can never leak onto a later ball.
 */
function armExpiry(at: number): void {
  if (expiryTimer !== null) clearTimeout(expiryTimer);
  expiryTimer = setTimeout(() => {
    expiryTimer = null;
    if (state.status !== 'idle' && state.at === at) {
      state = { status: 'idle' };
      emit();
    }
    // Age counts from the measurement, not from when a delayed remote
    // suggestion happened to land here.
  }, Math.max(0, SUGGESTION_FRESH_MS - (Date.now() - at)));
}

export function loadAutoSpeedSetting(): Promise<void> {
  if (settingLoaded) return Promise.resolve();
  settingLoadPromise ??= (async () => {
    try {
      const raw = await AsyncStorage.getItem(SETTING_KEY);
      // A toggle that landed while this read was in flight is newer than
      // the saved value: the load must not revert it (its save already ran).
      if (!changedBeforeLoad) {
        if (raw === 'off') enabled = false;
        else if (raw === 'on') enabled = true;
      }
      // Anything else (including nothing stored yet) keeps the default: ON.
      settingLoaded = true;
      emit();
    } catch {
      // Keep the default; a failed read retries on the next load call.
    }
  })().finally(() => {
    settingLoadPromise = null;
  });
  return settingLoadPromise;
}

/** Whether automatic detection runs. True until the setting is loaded or turned off. */
export function isAutoSpeedEnabled(): boolean {
  return enabled;
}

export function useAutoSpeedEnabled(): boolean {
  return useSyncExternalStore(
    (onChange) => {
      listeners.add(onChange);
      return () => {
        listeners.delete(onChange);
      };
    },
    () => enabled,
  );
}

export async function setAutoSpeedEnabled(value: boolean): Promise<void> {
  enabled = value;
  // 46C: switching off forgets the standing suggestion — the panel
  // hid it while send still attached the high-confidence speed to
  // the next ball, so the ball carried a speed the scorer had just
  // turned off. (A run still sampling re-checks the switch.)
  if (!value) clearAutoSpeed();
  if (!settingLoaded) changedBeforeLoad = true;
  settingLoaded = true;
  emit();
  try {
    await AsyncStorage.setItem(SETTING_KEY, value ? 'on' : 'off');
  } catch {
    // The in-memory switch still applies for this session.
  }
}

export function useAutoSpeed(): AutoSpeedState {
  return useSyncExternalStore(
    (onChange) => {
      listeners.add(onChange);
      return () => {
        listeners.delete(onChange);
      };
    },
    () => state,
  );
}

/** The current suggestion state, for non-React callers (tests, event handlers). */
export function getAutoSpeedState(): AutoSpeedState {
  return state;
}

/** A detection run started for the replay now playing. */
export function setAutoSpeedMeasuring(context?: string): void {
  const at = Date.now();
  state = { status: 'measuring', at, ...(context ? { context } : {}) };
  // 45C: measuring expires like every other state — a sampler that
  // never answers must not pin the panel on "measuring…" forever.
  armExpiry(at);
  emit();
}

/** The detector measured a speed for the last delivery. */
export function suggestAutoSpeed(speedKmh: number, confidence: ConfidenceBand, at = Date.now(), context?: string): void {
  // Only a plausible, fresh measurement may attach to the next ball: a
  // stale or out-of-range one (a delayed remote suggestion) would either
  // leak onto the wrong delivery or be refused by the engine at record.
  if (!Number.isInteger(speedKmh) || speedKmh < 40 || speedKmh > 200) return;
  if (confidence !== 'high' && confidence !== 'medium' && confidence !== 'low') return;
  if (!Number.isFinite(at) || at < 0 || Date.now() - at > SUGGESTION_FRESH_MS) return;
  // A future stamp (camera clock ahead) kept the suggestion alive far
  // past its minute; clamp to now. Staleness of a REMOTE suggestion is
  // refused in apply.ts, where the command arrives.
  const effectiveAt = Math.min(at, Date.now());
  state = { status: 'measured', speedKmh, confidence, at: effectiveAt, ...(context ? { context } : {}) };
  armExpiry(effectiveAt);
  emit();
}

/** The detector could not measure this delivery — it goes without a speed. */
export function noteAutoSpeedFailed(reason: string, context?: string): void {
  const at = Date.now();
  state = { status: 'failed', reason, at, ...(context ? { context } : {}) };
  armExpiry(at);
  emit();
}

/** The ball was recorded (or the suggestion was dismissed): forget this delivery. */
export function clearAutoSpeed(): void {
  if (state.status === 'idle') return;
  if (expiryTimer !== null) {
    clearTimeout(expiryTimer);
    expiryTimer = null;
  }
  state = { status: 'idle' };
  emit();
}
