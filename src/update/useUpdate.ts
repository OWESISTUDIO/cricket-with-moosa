import Constants from 'expo-constants';
import * as Crypto from 'expo-crypto';
import { File, Paths } from 'expo-file-system';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Linking, Platform } from 'react-native';

/**
 * This build's number and version, read from the app config (app.json) — the single source of
 * truth. Never hardcode them here: a stale copy once told v1.0.21 users that v1.0.21 was a new
 * update, forever (the update loop bug).
 */
const expoConfig = Constants.expoConfig;
export const APP_BUILD: number =
  typeof expoConfig?.android?.versionCode === 'number'
    ? expoConfig.android.versionCode
    : Number(Constants.nativeBuildVersion ?? 0) || 0;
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

/**
 * Parse one version.json payload into an update, or null when it lists nothing newer than
 * this build (or is malformed). Pure — unit-tested in tests/update.test.ts.
 */
export function parseUpdateInfo(v: unknown, currentBuild: number = APP_BUILD): UpdateInfo | null {
  if (!v || typeof v !== 'object') return null;
  const r = v as Partial<UpdateInfo> & { hash?: unknown; sha256?: unknown };
  if (typeof r.build !== 'number' || r.build <= currentBuild) return null;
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

/** Fetch version.json; null when it lists nothing newer. Throws on network/HTTP/JSON failure. */
async function fetchUpdateInfo(): Promise<UpdateInfo | null> {
  const r = await fetch(`${VERSION_URL}?t=${String(Date.now())}`);
  if (!r.ok) throw new Error(`version.json HTTP ${String(r.status)}`);
  return parseUpdateInfo((await r.json()) as unknown);
}

export type CheckResult =
  | { status: 'update'; info: UpdateInfo }
  | { status: 'none'; info: null }
  | { status: 'error'; info: null };

/**
 * The latest release, if the website lists one (Android only). Checked once per app start,
 * and again whenever the caller runs `checkForUpdate()` — e.g. the "Check for update" action
 * on Home. A failed check is silent at start; a manual check reports it via CheckResult.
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
