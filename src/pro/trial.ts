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
}

export const trialUntil = (startedAt: number) => startedAt + TRIAL_MS;

/** A trial record from a public relay is untrusted: shape and bounds first. */
export function parseTrialRecord(payload: string, device: string, now = Date.now()): TrialRecord | null {
  try {
    const v = parseJsonText(payload) as { v?: unknown; device?: unknown; startedAt?: unknown };
    if (!v || v.v !== 1) return null;
    if (typeof v.device !== 'string' || canonicalUpper(v.device) !== canonicalUpper(device)) return null;
    if (typeof v.startedAt !== 'number' || !Number.isFinite(v.startedAt)) return null;
    // A start before the app existed or far in the future is not a trial.
    if (v.startedAt < Date.UTC(2025, 0, 1) || v.startedAt > now + 300_000) return null;
    return { device: canonicalUpper(device), startedAt: Math.floor(v.startedAt) };
  } catch {
    return null;
  }
}

/** The earliest start wins: a later record never extends a trial. */
export function earliestTrial(records: (TrialRecord | null)[]): TrialRecord | null {
  let best: TrialRecord | null = null;
  for (const r of records) {
    if (r && (!best || r.startedAt < best.startedAt)) best = r;
  }
  return best;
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

export async function loadCachedTrial(device: string): Promise<TrialRecord | null> {
  try {
    const raw = await AsyncStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const v = parseJsonText(raw) as { device?: unknown; startedAt?: unknown };
    if (typeof v.device !== 'string' || canonicalUpper(v.device) !== canonicalUpper(device)) return null;
    if (typeof v.startedAt !== 'number' || !Number.isFinite(v.startedAt)) return null;
    return { device: canonicalUpper(device), startedAt: Math.floor(v.startedAt) };
  } catch {
    return null;
  }
}

async function saveCachedTrial(record: TrialRecord): Promise<void> {
  await AsyncStorage.setItem(CACHE_KEY, JSON.stringify(record));
}

// A socket connection alone does not establish a subscription. Require
// acknowledged subscriptions on both mirrors before treating silence as new.
export async function readRemoteTrial(device: string, windowMs = READ_WINDOW_MS, now = Date.now()) {
  const topic = trialTopic(device);
  let earliest: TrialRecord | null = null;
  const clients: MqttClient[] = [];
  try {
    for (const url of BROKERS) {
      const client = new MqttClient({
        url, clientId: randomId('cwm-t'),
        onMessage: (received, payload) => {
          if (received !== topic) return;
          earliest = earliestTrial([earliest, parseTrialRecord(payload, device, now)]);
        },
      });
      clients.push(client);
      client.subscribe(topic);
    }
    await new Promise(resolve => setTimeout(resolve, windowMs));
    const ready = clients.filter(client => client.isSubscribed(topic));
    const complete = ready.length > 0 && ready.length === clients.length;
    if (complete) await new Promise(resolve => setTimeout(resolve, 500));
    return { record: earliest as TrialRecord | null, reached: ready.length > 0,
      complete: complete && clients.every(client => client.isSubscribed(topic)) };
  } finally {
    for (const client of clients) client.close();
  }
}

function publishTrial(record: TrialRecord): void {
  const payload = JSON.stringify({ v: 1, device: record.device, startedAt: record.startedAt });
  for (const url of BROKERS) {
    const client = new MqttClient({ url, clientId: randomId('cwm-t') });
    client.publish(trialTopic(record.device), payload);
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
    const cached = await loadCachedTrial(device);
    let record = earliestTrial([remote.record, cached]);
    if (!record) {
      if (!remote.complete) return 'Trial history verify nahi hui. Internet check karke dobara try karen.';
      const proposed = {device: canonicalUpper(device), startedAt:now};
      publishTrial(proposed);
      const check = await readRemoteTrial(device, READ_WINDOW_MS, now);
      if (!check.record || check.record.startedAt > now) return 'Trial save confirm nahi hua. Dobara try karen.';
      record = check.record;
    }
    await saveCachedTrial(record);
    if (remote.complete && cached && (!remote.record || remote.record.startedAt > record.startedAt)) publishTrial(record);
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
    const cached = await loadCachedTrial(device);
    const remote = await readRemoteTrial(device, READ_WINDOW_MS, now);
    if (!remote.reached) lastSyncAt = tick - 270_000;
    const best = earliestTrial([remote.record, cached]);
    if (!best) return false;
    if (remote.complete && (!remote.record || remote.record.startedAt > best.startedAt)) publishTrial(best);
    if (cached?.startedAt !== best.startedAt) await saveCachedTrial(best);
    // Re-evaluate using the newly verified clock even when the record stayed the same.
    return true;
  });
}
