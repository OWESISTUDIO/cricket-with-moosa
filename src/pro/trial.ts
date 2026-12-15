import AsyncStorage from '@react-native-async-storage/async-storage';
import { BROKERS } from '@/live/brokers';
import { MqttClient } from '@/live/mqtt';
import { randomId } from '@/live/random';
import { canonicalUpper, parseJsonText } from '@/live/inputLimits';

/**
 * The 3-day free trial (FAISAL, 2026-12-15), built to the suggestions he
 * approved:
 * - Clear data / uninstall-reinstall does not restart it: the trial is keyed
 *   by the phone code, which comes from Android's own id for this app
 *   (license.ts) — that id survives clear-data and reinstall. The start
 *   record itself lives OUTSIDE the phone, as a retained message on the
 *   same public relays the Pro config uses, so a fresh install reads back
 *   the original start instead of minting a new one.
 * - Phone date/time changes give no extra days: start and expiry are judged
 *   against server time (the Date header of the GitHub Pages site — the
 *   same one site that hosts the Pro admin and trial admin pages), and
 *   offline the latest-time-ever-seen guard in license.ts stops a wound-back
 *   clock reviving an expired trial.
 * - Internet off is not unlimited: with no cached record and no connection
 *   the trial does not start at all; with a cached record it runs only to
 *   its fixed expiry.
 * - Paid Pro is never disturbed: license.ts checks the paid code first and
 *   the trial only fills the gap when there is no paid Pro.
 * - No GitHub token or secret is in the APK: the relays are public, the
 *   site is read-only, and nothing here can sign anything.
 *
 * Honest limit: the relays are public, so someone who knows a phone code
 * AND this topic shape could overwrite that phone's trial record on both
 * relays and restart its trial. The earliest start seen on either relay
 * wins, which stops casual tampering, but this is a free trial, not a
 * bank vault — paid Pro remains signature-locked as before.
 */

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
export function parseTrialRecord(payload: string, device: string): TrialRecord | null {
  try {
    const v = parseJsonText(payload) as { v?: unknown; device?: unknown; startedAt?: unknown };
    if (!v || v.v !== 1) return null;
    if (typeof v.device !== 'string' || canonicalUpper(v.device) !== canonicalUpper(device)) return null;
    if (typeof v.startedAt !== 'number' || !Number.isFinite(v.startedAt)) return null;
    // A start before the app existed or far in the future is not a trial.
    if (v.startedAt < Date.UTC(2025, 0, 1) || v.startedAt > Date.now() + 24 * 3600_000) return null;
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
  try {
    const res = await fetchFn(url, { method: 'HEAD' });
    const date = res.headers.get('date');
    const t = date ? Date.parse(date) : NaN;
    return Number.isFinite(t) && t > 0 ? t : null;
  } catch {
    return null;
  }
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
  await AsyncStorage.setItem(CACHE_KEY, JSON.stringify(record)).catch(() => undefined);
}

/**
 * Reads the retained trial record from both relays. `record: null` with
 * `reached: true` means a relay answered and there is no trial yet;
 * `reached: false` means no relay could be asked, so nothing is known and
 * no new trial may be minted on that basis.
 */
export function readRemoteTrial(
  device: string,
  windowMs: number = READ_WINDOW_MS,
): Promise<{ record: TrialRecord | null; reached: boolean }> {
  return new Promise((resolve) => {
    const found: (TrialRecord | null)[] = [];
    let reached = false;
    const clients = BROKERS.map(
      (url) =>
        new MqttClient({
          url,
          clientId: randomId('cwm-t'),
          onStatus: (connected) => {
            if (connected) reached = true;
          },
          onMessage: (_topic, payload) => {
            const r = parseTrialRecord(payload, device);
            if (r) found.push(r);
          },
        }),
    );
    for (const c of clients) c.subscribe(trialTopic(device));
    setTimeout(() => {
      for (const c of clients) c.close();
      resolve({ record: earliestTrial(found), reached });
    }, windowMs);
  });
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
export async function startTrial(device: string): Promise<string | null> {
  const serverNow = await fetchServerTime();
  if (serverNow === null) return 'Trial shuru karne ke liye internet chahiye. Internet on karke dobara try karen.';
  const remote = await readRemoteTrial(device);
  if (!remote.reached) return 'Trial server tak nahi pohanch saka. Internet check karke dobara try karen.';
  const cached = await loadCachedTrial(device);
  const existing = earliestTrial([remote.record, cached]);
  if (existing) {
    await saveCachedTrial(existing);
    if (!remote.record || remote.record.startedAt !== existing.startedAt) publishTrial(existing);
    return trialActiveAt(existing, serverNow)
      ? null
      : 'Is phone ka free trial pehle hi khatam ho chuka hai.';
  }
  const record: TrialRecord = { device: canonicalUpper(device), startedAt: serverNow };
  publishTrial(record);
  await saveCachedTrial(record);
  return null;
}

/**
 * Background reconciliation on launch/foreground: if this phone ever had a
 * trial, make sure the cache holds the earliest start the relays know (a
 * reinstall recovers it here), and re-publish a cached start a relay lost.
 * Never starts a new trial — that is the button's job. Returns true when
 * the cached record changed, so the caller can refresh Pro state once.
 */
let lastSyncAt = 0;
export async function syncTrial(device: string): Promise<boolean> {
  // Foreground refreshes call this often; the relays only need asking
  // every few minutes, and a fresh install's first ask is never throttled.
  if (Date.now() - lastSyncAt < 5 * 60_000) return false;
  lastSyncAt = Date.now();
  const cached = await loadCachedTrial(device);
  const remote = await readRemoteTrial(device);
  if (!remote.reached) return false;
  const best = earliestTrial([remote.record, cached]);
  if (!best) return false;
  if (!remote.record || remote.record.startedAt !== best.startedAt) publishTrial(best);
  if (cached && cached.startedAt === best.startedAt) return false;
  await saveCachedTrial(best);
  return true;
}
