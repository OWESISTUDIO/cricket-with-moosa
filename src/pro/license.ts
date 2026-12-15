import AsyncStorage from '@react-native-async-storage/async-storage';
import * as ed from '@noble/ed25519';
import { sha256, sha512 } from '@noble/hashes/sha2';
import * as Application from 'expo-application';
import { Platform } from 'react-native';
import { useSyncExternalStore } from 'react';
import { PRO_PUBLIC_KEY } from './publicConfig';
import { canonicalCode, canonicalId, canonicalUpper } from '@/live/inputLimits';
import { loadCachedTrial, syncTrial, trialNow, trialActiveAt, trialUntil } from './trial';

/*
 * Pro, and why it cannot be had for free:
 * - an activation code is a signature over this phone's code and an end date, made with a
 *   private key that lives only on the owner's laptop; the app holds only the public key, so it
 *   can check a code but nobody can make one;
 * - the phone's code comes from Android's own id for this app, so a code works on one phone
 *   only and survives reinstalling;
 * - a clock wound back is noticed (the latest time ever seen is kept).
 */

ed.etc.sha512Sync = (...m) => sha512(ed.etc.concatBytes(...m));

export { PRO_PUBLIC_KEY } from './publicConfig';

const KEY = 'cwm:pro';
const SEEN = 'cwm:pro-seen';
const INSTALL = 'cwm:install-id';
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
const fromHex = (s: string) => Uint8Array.from(s.match(/../g) ?? [], (h) => parseInt(h, 16));
const fromB64url = (s: string): Uint8Array => {
  const b = s.replace(/-/g, '+').replace(/_/g, '/');
  const bin = globalThis.atob(b + '='.repeat((4 - (b.length % 4)) % 4));
  return Uint8Array.from(bin, (ch) => ch.charCodeAt(0));
};

let deviceCodePromise: Promise<string> | null = null;

/** A short, readable code for this phone, e.g. "AB12-CD34-EF". */
export function deviceCode(): Promise<string> {
  // Single-flight: two first calls (refresh + activate) each minted an
  // install id, and the code shown for one was not the code stored.
  deviceCodePromise ??= mintDeviceCode().finally(() => {
    deviceCodePromise = null;
  });
  return deviceCodePromise;
}

async function mintDeviceCode(): Promise<string> {
  let id = '';
  try {
    if (Platform.OS === 'android') id = Application.getAndroidId();
  } catch {
    id = '';
  }
  if (!id) {
    id = (await AsyncStorage.getItem(INSTALL)) ?? '';
    if (!id) {
      id = hex(ed.utils.randomPrivateKey());
      await AsyncStorage.setItem(INSTALL, id);
    }
  }
  const h = sha256(new TextEncoder().encode(`cwm-device|${id}`));
  const chars = Array.from(h.slice(0, 10), (b) => ALPHABET[b % ALPHABET.length]).join('');
  return `${chars.slice(0, 4)}-${chars.slice(4, 8)}-${chars.slice(8, 10)}`;
}

export interface ProState {
  active: boolean;
  /** True when a paid activation code is what makes Pro active (not the trial). */
  paid?: boolean;
  /** True when the 3-day free trial is what makes Pro active. */
  trial?: boolean;
  /** End of the free trial (ms), when this phone has had one. */
  trialUntil?: number | null;
  /** End of Pro (ms), when active. */
  until: number | null;
  device: string;
  /** True when the owner has remotely revoked this device's Pro access. */
  revoked?: boolean;
}

let revokeCheck: (device: string) => boolean = () => false;

/** Registers the signed remote revocation check from pro/config without creating an import cycle. */
export function registerRevokeCheck(fn: (device: string) => boolean): void {
  revokeCheck = fn;
}

/** Checks a code ("CWM1.<yyyymmdd>.<signature>") against this phone; returns the end date or null. */
export function checkCode(code: string, device: string, publicKey = PRO_PUBLIC_KEY): number | null {
  // A code copied through WhatsApp can arrive fullwidth, homoglyph or with
  // invisible format characters inside it; it is still the same code. The
  // signature itself is checked exactly, over the healed device/date.
  const parts = canonicalId(code).split('.');
  if (parts.length !== 3 || canonicalUpper(parts[0]) !== 'CWM1' || !/^\d{8}$/.test(canonicalCode(parts[1]))) return null;
  const end = canonicalCode(parts[1]);
  const healedDevice = canonicalUpper(device);
  try {
    const ok = ed.verify(fromB64url(canonicalId(parts[2] ?? '')), new TextEncoder().encode(`cwm-pro|${healedDevice}|${end}`), fromHex(publicKey));
    if (!ok) return null;
  } catch {
    return null;
  }
  const until = Date.UTC(Number(end.slice(0, 4)), Number(end.slice(4, 6)) - 1, Number(end.slice(6, 8)), 23, 59, 59);
  return until;
}

let state: ProState = { active: false, until: null, device: '' };
let latestSeen = 0;
let expiryTimer: ReturnType<typeof setTimeout> | undefined;
let refreshQueue = Promise.resolve();
const listeners = new Set<() => void>();
const emit = () => {
  for (const l of listeners) l();
};

async function checkedTime(): Promise<number> {
  const stored = Number(await AsyncStorage.getItem(SEEN));
  latestSeen = Math.max(Date.now(), latestSeen, Number.isFinite(stored) ? stored : 0);
  await AsyncStorage.setItem(SEEN, String(latestSeen));
  return latestSeen;
}

/** Reads the saved code and decides; call at start and after activating. */
export function refreshPro(): Promise<ProState> {
  const result = refreshQueue.then(readEntitlement);
  refreshQueue = result.then(() => undefined, () => undefined);
  return result;
}

async function readEntitlement(): Promise<ProState> {
  const device = await deviceCode();
  const code = (await AsyncStorage.getItem(KEY)) ?? '';
  // The latest time ever seen: a clock set back does not bring an old code back to life.
  const now = await checkedTime();
  const until = code ? checkCode(code, device) : null;
  const revoked = revokeCheck(device);
  const paid = !revoked && !!until && until > now;
  // The free trial only fills the gap when there is no paid Pro, and a
  // paused (revoked) phone gets neither. The cached record is judged
  // against the guarded clock, so offline use runs to the fixed expiry
  // and no further; the background sync recovers the original start
  // after a reinstall and re-checks against the relays.
  const trialRecord = paid || revoked ? null : await loadCachedTrial(device);
  const trialClock = trialRecord ? await trialNow(now) : now;
  const trial = trialActiveAt(trialRecord, trialClock);
  clearTimeout(expiryTimer);
  if (trial && trialRecord) {
    expiryTimer = setTimeout(() => { void refreshPro().catch(() => undefined); },
      Math.max(1, trialUntil(trialRecord.startedAt) - trialClock + 1));
  }
  state = {
    active: paid || trial,
    paid,
    trial,
    trialUntil: trialRecord ? trialUntil(trialRecord.startedAt) : null,
    until: paid ? until : trial && trialRecord ? trialUntil(trialRecord.startedAt) : until,
    device,
    revoked,
  };
  emit();
  if (!paid && !revoked) {
    void syncTrial(device)
      .then((changed) => {
        if (changed) void refreshPro().catch(() => undefined);
      })
      .catch(() => undefined);
  }
  return state;
}

/** Saves a code if it is valid for this phone and not past its date; returns why not otherwise. */
export async function activate(code: string): Promise<string | null> {
  const device = await deviceCode();
  if (revokeCheck(device)) return 'This phone access has been paused by the owner. Contact support.';
  const until = checkCode(code, device);
  if (!until) return 'This code is not for this phone. Check it, or send your phone code to get one.';
  const now = await checkedTime();
  if (until <= now) return 'This code has ended. Get a new one to continue.';
  await AsyncStorage.setItem(KEY, canonicalId(code));
  await refreshPro();
  return null;
}

export function usePro(): ProState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
  );
}
