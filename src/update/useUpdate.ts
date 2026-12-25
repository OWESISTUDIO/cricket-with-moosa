import Constants from 'expo-constants';
import * as Crypto from 'expo-crypto';
import { File, Paths } from 'expo-file-system';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Linking, Platform } from 'react-native';

/**
 * This build's number and version. Never hardcode them here: a stale copy once told v1.0.21
 * users that v1.0.21 was a new update, forever (the update loop bug).
 *
 * The build number is the LARGER of the app config (app.json versionCode) and the installed
 * APK's own versionCode (nativeBuildVersion, from android/app/build.gradle). The two drifted
 * once — app.json said 54 while the shipped 1.0.55 APK was build 55 — and trusting app.json
 * alone would have told every 1.0.55 user to "update" to 1.0.55 the moment version.json was
 * published. Taking the max means a stale copy on either side can only suppress a prompt,
 * never invent one. (tests/update.test.ts also pins app.json and gradle to the same numbers.)
 */
const expoConfig = Constants.expoConfig;
const configBuild = typeof expoConfig?.android?.versionCode === 'number' ? expoConfig.android.versionCode : 0;
const nativeBuild = Number(Constants.nativeBuildVersion ?? 0) || 0;
export const APP_BUILD: number = Math.max(configBuild, nativeBuild);
export const APP_VERSION: string = expoConfig?.version ?? Constants.nativeAppVersion ?? '';

const VERSION_URL = 'https://owesistudio.github.io/cricket-live/version.json';
/** Name of the APK copy kept in the cache while its checksum is verified. */
const UPDATE_APK_NAME = 'cwm-update.apk';

export interface UpdateInfo {
  build: number;
  version: string;
  url: string;
  notes?: string;
  /**
   * Lowercase hex SHA-256 of the APK, when the publisher included one in version.json
   * (`sha256`, or the shorter `hash`). Absent for older version.json files — the update is
   * still offered then, with a warning that it could not be integrity-checked.
   */
  sha256?: string;
}

/** A 64-hex-character SHA-256, normalised; anything else is not a usable checksum. */
function normalizeHash(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const hash = value.trim().toLowerCase();
  return /^[0-9a-f]{64}$/.test(hash) ? hash : null;
}

/** "1.0.55" -> [1, 0, 55]; null when the string is not a dotted number version. */
function parseVersion(value: unknown): number[] | null {
  if (typeof value !== 'string' || !/^\d+(\.\d+)*$/.test(value.trim())) return null;
  return value.trim().split('.').map(Number);
}

/** True when version `a` is the same as or older than version `b` (both dotted numbers). */
function versionNotNewer(a: number[], b: number[]): boolean {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (a[i] ?? 0) - (b[i] ?? 0);
    if (d !== 0) return d < 0;
  }
  return true;
}

/**
 * Parse one version.json payload into an update, or null when it lists nothing newer than
 * this build (or is malformed). Pure — unit-tested in tests/update.test.ts.
 *
 * Never prompts for the installed release itself: a remote build at or below the installed
 * build is rejected, and so is a remote version at or below the installed version even if
 * its build number is higher (a re-published or mis-numbered version.json must not send
 * users "updating" to the version already on their phone).
 */
export function parseUpdateInfo(
  v: unknown,
  currentBuild: number = APP_BUILD,
  currentVersion: string = APP_VERSION,
): UpdateInfo | null {
  if (!v || typeof v !== 'object') return null;
  const r = v as Partial<UpdateInfo> & { hash?: unknown; sha256?: unknown };
  if (typeof r.build !== 'number' || r.build <= currentBuild) return null;
  const remoteVersion = parseVersion(r.version);
  const installedVersion = parseVersion(currentVersion);
  if (remoteVersion && installedVersion && versionNotNewer(remoteVersion, installedVersion)) return null;
  if (typeof r.url !== 'string' || !r.url.startsWith('https://')) return null;
  const info: UpdateInfo = {
    build: r.build,
    version: typeof r.version === 'string' && r.version ? r.version : String(r.build),
    url: r.url,
  };
  if (typeof r.notes === 'string' && r.notes) info.notes = r.notes;
  const sha256 = normalizeHash(r.sha256 ?? r.hash);
  if (sha256) info.sha256 = sha256;
  return info;
}

/**
 * How long one version.json answer is reused. Home, the viewer home and
 * Settings (twice) each mount useUpdate, and every mount used to fetch —
 * with a `?t=Date.now()` cache-buster defeating HTTP caching on top. One
 * fetch an hour is plenty for "is there a new build"; a release published
 * inside the hour is simply offered on the next check after it.
 */
export const UPDATE_CACHE_MS = 60 * 60 * 1000;

let updateCache: { at: number; info: UpdateInfo | null } | null = null;
let updateInFlight: Promise<UpdateInfo | null> | null = null;

/** Forget the cached answer (tests; a future forced manual check). */
export function clearUpdateInfoCache(): void {
  updateCache = null;
  updateInFlight = null;
}

/**
 * Fetch version.json; null when it lists nothing newer. Throws on
 * network/HTTP/JSON failure (failures are not cached — the next mount or
 * manual check retries). Concurrent callers share one request, and a
 * successful answer is reused for UPDATE_CACHE_MS across every mount.
 */
export async function fetchUpdateInfo(now: number = Date.now()): Promise<UpdateInfo | null> {
  if (updateCache && now - updateCache.at < UPDATE_CACHE_MS) return updateCache.info;
  if (updateInFlight) return updateInFlight;
  updateInFlight = (async () => {
    const r = await fetch(VERSION_URL);
    if (!r.ok) throw new Error(`version.json HTTP ${String(r.status)}`);
    const info = parseUpdateInfo((await r.json()) as unknown);
    updateCache = { at: Date.now(), info };
    return info;
  })().finally(() => {
    updateInFlight = null;
  });
  return updateInFlight;
}

export type CheckResult =
  | { status: 'update'; info: UpdateInfo }
  | { status: 'none'; info: null }
  | { status: 'error'; info: null };

/**
 * The latest release, if the website lists one (Android only). Checked on mount and
 * whenever the caller runs `checkForUpdate()` — e.g. the "Check for update" action
 * on Home — with the answer cached module-wide for an hour (see fetchUpdateInfo), so
 * the several screens that mount this hook share one fetch. A failed check is silent
 * at start; a manual check reports it via CheckResult.
 */
export function useUpdate(): {
  update: UpdateInfo | null;
  checking: boolean;
  checkForUpdate: () => Promise<CheckResult>;
} {
  const [update, setUpdate] = useState<UpdateInfo | null>(null);
  const [checking, setChecking] = useState(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const checkForUpdate = useCallback(async (): Promise<CheckResult> => {
    if (Platform.OS !== 'android') return { status: 'none', info: null };
    if (alive.current) setChecking(true);
    try {
      const info = await fetchUpdateInfo();
      if (alive.current) setUpdate(info);
      return info ? { status: 'update', info } : { status: 'none', info: null };
    } catch {
      return { status: 'error', info: null };
    } finally {
      if (alive.current) setChecking(false);
    }
  }, []);

  // The mount check is deferred past the effect (a zero-delay timer) so the effect itself
  // never sets state synchronously — checkForUpdate calls setChecking(true) first thing,
  // which react-hooks/set-state-in-effect flags when invoked straight from an effect.
  // The check still runs once on mount and still reports `checking` while it runs.
  useEffect(() => {
    const timer = setTimeout(() => {
      void checkForUpdate();
    }, 0);
    return () => clearTimeout(timer);
  }, [checkForUpdate]);

  return { update, checking, checkForUpdate };
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Download the APK to the cache and compare its SHA-256 with the published checksum.
 * 'match' — the bytes at the URL are the published build. 'mismatch' — do not install.
 * 'error' — the download or the hash itself failed, so nothing could be verified. The copy
 * is deleted afterwards either way; installing still goes through the browser (the app
 * cannot install APKs itself), which re-downloads the same URL.
 */
export async function verifyDownloadedApk(url: string, expectedSha256: string): Promise<'match' | 'mismatch' | 'error'> {
  try {
    const file = await File.downloadFileAsync(url, new File(Paths.cache, UPDATE_APK_NAME), { idempotent: true });
    try {
      const digest = await Crypto.digest(Crypto.CryptoDigestAlgorithm.SHA256, await file.arrayBuffer());
      return toHex(new Uint8Array(digest)) === expectedSha256.toLowerCase() ? 'match' : 'mismatch';
    } finally {
      try {
        file.delete();
      } catch {
        // Cache cleanup is best-effort; the OS may clear the cache itself.
      }
    }
  } catch {
    return 'error';
  }
}

export type InstallResult = { status: 'opened' } | { status: 'blocked'; reason: 'mismatch' | 'unverified' };

/**
 * Install an update. Without a published checksum the existing behaviour stands: open the
 * APK URL straight away (the banner already warns it could not be integrity-checked). With
 * a checksum, the APK is downloaded and hashed first — it only opens when the hash matches.
 * A mismatch, or a verification that could not run at all, blocks the install instead.
 */
// One install at a time, shared by every caller (Home banner, viewer
// banner, both Settings rows): their `installing` state only lands after
// a render, so a fast double tap ran two downloads into the SAME cache
// file — one deleted it while the other was still hashing, and a good
// update reported itself blocked (or the browser opened twice).
let installInFlight: Promise<InstallResult> | null = null;

export function installUpdate(update: UpdateInfo): Promise<InstallResult> {
  if (installInFlight) return installInFlight;
  installInFlight = installUpdateOnce(update).finally(() => {
    installInFlight = null;
  });
  return installInFlight;
}

async function installUpdateOnce(update: UpdateInfo): Promise<InstallResult> {
  if (!update.sha256) {
    await Linking.openURL(update.url);
    return { status: 'opened' };
  }
  const verdict = await verifyDownloadedApk(update.url, update.sha256);
  if (verdict === 'match') {
    await Linking.openURL(update.url);
    return { status: 'opened' };
  }
  return { status: 'blocked', reason: verdict === 'mismatch' ? 'mismatch' : 'unverified' };
}
