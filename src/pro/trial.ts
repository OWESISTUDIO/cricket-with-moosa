import AsyncStorage from '@react-native-async-storage/async-storage';
import { BROKERS } from '@/live/brokers';
import { MqttClient } from '@/live/mqtt';
import { randomId } from '@/live/random';
import { canonicalUpper, parseJsonText } from '@/live/inputLimits';

// Retained MQTT is best effort. A read-back proves that a relay returned
// the start, not that it will keep it forever. Permanent enforcement needs
// a trusted server holding a unique device record.
export const TRIAL_DAYS = 3;
export const TRIAL_MS = TRIAL_DAYS * 24 * 3600_000;
/** The one site: Pro admin, trial admin and server time all live here. */
export const SITE_URL = 'https://owesistudio.github.io/cricket-live/';

const CACHE_KEY = 'cwm:trial';
const READ_WINDOW_MS = 2500;

export const trialTopic = (device: string) =>
  `cricketwithmoosa/v1/trial/${canonicalUpper(device).replace(/[^A-Z0-9]/g, '')}`;

export interface TrialRecord {
  device: string;
  startedAt: number;
  /** Generation this start belongs to (issue 47). Old records have none = 0. */
  epoch?: number;
}

/**
 * One phone's trial state on a relay / in the cache (issue 47): either a
 * start record, or a RESET tombstone (`record: null`, `resetAt` set) the
 * trial-admin page publishes. The old reset just cleared the retained
 * message, so an installed phone republished its cached start and the
 * reset never won. Now every state carries an `epoch` (generation):
 * the highest epoch wins outright, and only within one epoch does the
 * earliest start win (clear-data still cannot restart a trial). A fresh
 * start after a reset takes epoch+1; ending a trial publishes an
 * already-expired start at a bumped epoch, so it beats the cache too.
 * No secret is involved: ending/resetting a FREE trial is not a paid-Pro
 * action, and paid Pro is never read or touched here.
 */
export interface TrialState {
  device: string;
  epoch: number;
  record: TrialRecord | null;
  resetAt?: number;
}

export const trialUntil = (startedAt: number) => startedAt + TRIAL_MS;

/** A trial record from a public relay is untrusted: shape and bounds first. */
export function parseTrialState(payload: string, device: string, now = Date.now()): TrialState | null {
  try {
    const v = parseJsonText(payload) as { v?: unknown; device?: unknown; startedAt?: unknown; resetAt?: unknown; epoch?: unknown };
    if (!v || v.v !== 1) return null;
    if (typeof v.device !== 'string' || canonicalUpper(v.device) !== canonicalUpper(device)) return null;
    const epoch = typeof v.epoch === 'number' && Number.isFinite(v.epoch) && v.epoch >= 0 && v.epoch <= now + 300_000
      ? Math.floor(v.epoch) : 0;
    if (typeof v.resetAt === 'number' && Number.isFinite(v.resetAt)) {
      // A tombstone without a real epoch cannot beat a cached start.
      if (epoch <= 0 || v.resetAt < Date.UTC(2025, 0, 1) || v.resetAt > now + 300_000) return null;
      return { device: canonicalUpper(device), epoch, record: null, resetAt: Math.floor(v.resetAt) };
    }
    if (typeof v.startedAt !== 'number' || !Number.isFinite(v.startedAt)) return null;
    // A start before the app existed or far in the future is not a trial.
    // An already-expired start (admin "end") may sit up to one trial before
    // the app era only via its epoch; keep the same floor for plain starts.
    if (v.startedAt < Date.UTC(2025, 0, 1) - TRIAL_MS || v.startedAt > now + 300_000) return null;
    if (v.startedAt < Date.UTC(2025, 0, 1) && epoch <= 0) return null;
    return {
      device: canonicalUpper(device),
      epoch,
      record: { device: canonicalUpper(device), startedAt: Math.floor(v.startedAt), ...(epoch ? { epoch } : {}) },
    };
  } catch {
    return null;
  }
}

export function parseTrialRecord(payload: string, device: string, now = Date.now()): TrialRecord | null {
  return parseTrialState(payload, device, now)?.record ?? null;
}

/**
 * Highest epoch wins; within one epoch the earliest start wins, so a
 * later record never extends a trial and clear-data cannot restart it.
 * A tombstone at the highest epoch means: no trial, whatever an older
 * cache says (issue 47).
 */
export function resolveTrialState(states: (TrialState | null)[]): TrialState | null {
  let best: TrialState | null = null;
  for (const st of states) {
    if (!st) continue;
    if (!best || st.epoch > best.epoch) { best = st; continue; }
    if (st.epoch === best.epoch) {
      // Same generation: a start beats a tombstone of the same epoch
      // (the start after that reset carries epoch+1, so this only
      // settles duplicate/echoed states), earliest start wins.
      if (st.record && (!best.record || st.record.startedAt < best.record.startedAt)) best = st;
    }
  }
  return best;
}

/** The earliest start wins within one generation (kept for old callers/tests). */
export function earliestTrial(records: (TrialRecord | null)[]): TrialRecord | null {
  let best: TrialRecord | null = null;
  for (const r of records) {
    if (r && (!best || (r.epoch ?? 0) > (best.epoch ?? 0) || ((r.epoch ?? 0) === (best.epoch ?? 0) && r.startedAt < best.startedAt))) best = r;
  }
  return best;
}

/** Wire form of a trial state (start or reset tombstone). */
export function trialStateWire(state: TrialState): string {
  return state.record
    ? JSON.stringify({ v: 1, device: state.device, startedAt: state.record.startedAt, ...(state.epoch ? { epoch: state.epoch } : {}) })
    : JSON.stringify({ v: 1, device: state.device, resetAt: state.resetAt ?? state.epoch, epoch: state.epoch });
}

/** Is the trial live at `now` (server time when known, guarded local time offline)? */
export function trialActiveAt(record: TrialRecord | null, now: number): boolean {
  return !!record && now >= record.startedAt - 5 * 60_000 && now < trialUntil(record.startedAt);
}

/**
 * Server time from the site's Date header, or null offline. The phone's own
 * clock is never trusted for starting or expiring a trial when this works.
 */
export async function fetchServerTime(
  fetchFn: typeof fetch = fetch,
  url: string = SITE_URL,
): Promise<number | null> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetchFn(url, { method: 'HEAD', cache: 'no-store', signal: controller.signal });
    if (res.ok === false) return null;
    const date = res.headers.get('date');
    const t = date ? Date.parse(date) : NaN;
    return Number.isFinite(t) && t >= Date.UTC(2025, 0, 1) ? t : null;
  } catch {
    return null;
  } finally { clearTimeout(timeout); }
}

export async function loadCachedTrialState(device: string): Promise<TrialState | null> {
  try {
    const raw = await AsyncStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const v = parseJsonText(raw) as { device?: unknown; startedAt?: unknown; resetAt?: unknown; epoch?: unknown };
    if (typeof v.device !== 'string' || canonicalUpper(v.device) !== canonicalUpper(device)) return null;
    const epoch = typeof v.epoch === 'number' && Number.isFinite(v.epoch) && v.epoch >= 0 ? Math.floor(v.epoch) : 0;
    if (typeof v.resetAt === 'number' && Number.isFinite(v.resetAt) && epoch > 0) {
      return { device: canonicalUpper(device), epoch, record: null, resetAt: Math.floor(v.resetAt) };
    }
    if (typeof v.startedAt !== 'number' || !Number.isFinite(v.startedAt)) return null;
    return {
      device: canonicalUpper(device), epoch,
      record: { device: canonicalUpper(device), startedAt: Math.floor(v.startedAt), ...(epoch ? { epoch } : {}) },
    };
  } catch {
    return null;
  }
}

export async function loadCachedTrial(device: string): Promise<TrialRecord | null> {
  return (await loadCachedTrialState(device))?.record ?? null;
}

async function saveCachedTrialState(state: TrialState): Promise<void> {
  await AsyncStorage.setItem(CACHE_KEY, trialStateWire(state));
}

// A socket connection alone does not establish a subscription. Require
// acknowledged subscriptions on both mirrors before treating silence as new.
export async function readRemoteTrial(device: string, windowMs = READ_WINDOW_MS, now = Date.now()) {
  const topic = trialTopic(device);
  let resolved: TrialState | null = null;
  const clients: MqttClient[] = [];
  try {
    for (const url of BROKERS) {
      const client = new MqttClient({
        url, clientId: randomId('cwm-t'),
        onMessage: (received, payload) => {
          if (received !== topic) return;
          resolved = resolveTrialState([resolved, parseTrialState(payload, device, now)]);
        },
      });
      clients.push(client);
      client.subscribe(topic);
    }
    await new Promise(resolve => setTimeout(resolve, windowMs));
    const ready = clients.filter(client => client.isSubscribed(topic));
    const complete = ready.length > 0 && ready.length === clients.length;
    if (complete) await new Promise(resolve => setTimeout(resolve, 500));
    const state = resolved as TrialState | null;
    return { state, record: state?.record ?? null, reached: ready.length > 0,
      complete: complete && clients.every(client => client.isSubscribed(topic)) };
  } finally {
    for (const client of clients) client.close();
  }
}

function publishTrialState(state: TrialState): void {
  const payload = trialStateWire(state);
  for (const url of BROKERS) {
    const client = new MqttClient({ url, clientId: randomId('cwm-t') });
    client.publish(trialTopic(state.device), payload);
    client.closeAfterFlush(8000);
  }
}

/**
 * Starts the trial (or reads back the one this phone already had, however
 * long ago). Returns a problem to show, or null when the trial state is
 * settled in the cache. Needs internet: server time plus a relay answer,
 * so an offline tap can never mint a trial the relays do not know about.
 */
// Serialize foreground recovery and taps so stale reads cannot replace an
// earlier start. Do not grant new access on an unconfirmed write.
let queue = Promise.resolve();
function serialize<T>(job: () => Promise<T>): Promise<T> {
  const result = queue.then(job);
  queue = result.then(() => undefined, () => undefined);
  return result;
}

const timeKey = 'cwm:trial:server';
let anchor: {time:number; tick:number} | undefined;

async function serverTime(): Promise<number | null> {
  const time = await fetchServerTime();
  if (!time) return null;
  const previous = Number(await AsyncStorage.getItem(timeKey));
  const safe = Math.max(time, Number.isFinite(previous) ? previous : 0);
  anchor = { time:safe, tick:performance.now() };
  await AsyncStorage.setItem(timeKey, String(safe));
  return safe;
}

export async function trialNow(local: number): Promise<number> {
  if (anchor) return anchor.time + Math.max(0, performance.now() - anchor.tick);
  const last = Number(await AsyncStorage.getItem(timeKey));
  if (!Number.isFinite(last)) return local;
  // After a restart with the clock behind the last server observation,
  // require a fresh online check rather than granting frozen offline days.
  return local < last - 300_000 ? Infinity : Math.max(local,last);
}

export function startTrial(device: string): Promise<string | null> {
  return serialize(async () => {
    if (!canonicalUpper(device)) return 'Phone code unavailable. Try again.';
    const now = await serverTime();
    if (!now) return 'Server time nahi mila. Internet check karke dobara try karen.';
    const remote = await readRemoteTrial(device, READ_WINDOW_MS, now);
    const cached = await loadCachedTrialState(device);
    let state = resolveTrialState([remote.state, cached]);
    if (!state?.record) {
      if (!remote.complete) return 'Trial history verify nahi hui. Internet check karke dobara try karen.';
      // Fresh start: first ever (epoch 0) or the generation after a reset
      // tombstone, so the reset stays beaten and this start is the new truth.
      const epoch = state ? state.epoch + 1 : 0;
      const proposed: TrialState = { device: canonicalUpper(device), epoch, record: { device: canonicalUpper(device), startedAt: now, ...(epoch ? { epoch } : {}) } };
      publishTrialState(proposed);
      const check = await readRemoteTrial(device, READ_WINDOW_MS, now);
      const checked = resolveTrialState([check.state, proposed]);
      if (!check.state?.record || check.state.epoch < epoch || checked?.record?.startedAt === undefined || checked.record.startedAt > now) return 'Trial save confirm nahi hua. Dobara try karen.';
      state = checked;
    }
    await saveCachedTrialState(state);
    // Heal a relay that still holds an older generation (e.g. an old app
    // republished its cache over the reset tombstone): republish the
    // winning state, never a superseded one.
    if (remote.complete && (!remote.state || remote.state.epoch < state.epoch || (remote.state.record && state.record && remote.state.record.startedAt > state.record.startedAt))) publishTrialState(state);
    const record = state.record;
    return trialActiveAt(record, now) ? null : 'Is phone ka free trial pehle hi khatam ho chuka hai.';
  });
}

let lastSyncAt = -Infinity;
export function syncTrial(device: string): Promise<boolean> {
  return serialize(async () => {
    const tick = performance.now();
    if (tick - lastSyncAt < 300_000) return false;
    lastSyncAt = tick;
    const now = await serverTime();
    if (!now) { lastSyncAt = tick - 270_000; return false; }
    const cached = await loadCachedTrialState(device);
    const remote = await readRemoteTrial(device, READ_WINDOW_MS, now);
    if (!remote.reached) lastSyncAt = tick - 270_000;
    const best = resolveTrialState([remote.state, cached]);
    if (!best) return false;
    if (remote.complete && (!remote.state || remote.state.epoch < best.epoch || (remote.state.record && best.record && remote.state.record.startedAt > best.record.startedAt))) publishTrialState(best);
    if (cached?.epoch !== best.epoch || cached?.record?.startedAt !== best.record?.startedAt || cached?.resetAt !== best.resetAt) await saveCachedTrialState(best);
    // Re-evaluate using the newly verified clock even when the record stayed the same.
    return true;
  });
}
