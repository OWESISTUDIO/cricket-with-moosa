/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { installUpdate, parseUpdateInfo, verifyDownloadedApk } from '../src/update/useUpdate';

// Mock implementations live in vi.hoisted: vi.mock factories run before this file's other
// top-level code, so plain consts are still uninitialised when the factories first run.
const mocks = vi.hoisted(() => {
  const arrayBuffer = vi.fn(() => Promise.resolve(new ArrayBuffer(0)));
  const deleteFile = vi.fn(() => undefined);
  const fakeFile = { arrayBuffer, delete: deleteFile };
  return {
    openURL: vi.fn((_url: string) => Promise.resolve()),
    digest: vi.fn((_algorithm: string, _data: unknown) => Promise.resolve(new ArrayBuffer(0))),
    arrayBuffer,
    deleteFile,
    fakeFile,
    downloadFileAsync: vi.fn((_url: string, _dest: unknown, _opts: unknown) => Promise.resolve(fakeFile)),
  };
});

// The app reads its own build/version from the app config (the #1 fix).
vi.mock('expo-constants', () => ({
  default: {
    expoConfig: { version: '1.0.21', android: { versionCode: 21 } },
    nativeBuildVersion: '21',
    nativeAppVersion: '1.0.21',
  },
}));

vi.mock('react-native', () => ({
  Platform: { OS: 'android' },
  Linking: { openURL: mocks.openURL },
}));

vi.mock('expo-crypto', () => ({
  CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
  digest: mocks.digest,
}));

vi.mock('expo-file-system', () => ({
  File: class {
    static downloadFileAsync = mocks.downloadFileAsync;
    constructor(..._args: unknown[]) {}
  },
  Paths: { cache: {} },
}));

const { openURL, digest, arrayBuffer, deleteFile, fakeFile, downloadFileAsync } = mocks;

function hexToBytes(hex: string): ArrayBuffer {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) bytes[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return bytes.buffer;
}

const URL = 'https://example.com/CricketWithMoosa.apk';
const GOOD_HASH = 'ab'.repeat(32);

beforeEach(() => {
  vi.clearAllMocks();
  downloadFileAsync.mockResolvedValue(fakeFile);
  arrayBuffer.mockResolvedValue(new ArrayBuffer(0));
  digest.mockResolvedValue(new ArrayBuffer(0));
  openURL.mockResolvedValue(undefined);
});

describe('parseUpdateInfo — version.json, incl. the optional checksum', () => {
  it('accepts a newer build over https, defaulting the version to the build', () => {
    expect(parseUpdateInfo({ build: 22, url: URL })).toEqual({ build: 22, version: '22', url: URL });
    expect(parseUpdateInfo({ build: 22, version: '1.0.22', url: URL, notes: 'Fixes' })).toEqual({
      build: 22,
      version: '1.0.22',
      url: URL,
      notes: 'Fixes',
    });
  });

  it('rejects anything that is not a newer build at an https URL', () => {
    expect(parseUpdateInfo(null)).toBeNull();
    expect(parseUpdateInfo('nope')).toBeNull();
    expect(parseUpdateInfo({})).toBeNull();
    expect(parseUpdateInfo({ build: 21, url: URL })).toBeNull(); // this build, not newer
    expect(parseUpdateInfo({ build: 20, url: URL })).toBeNull();
    expect(parseUpdateInfo({ build: 22 })).toBeNull();
    expect(parseUpdateInfo({ build: 22, url: 'http://example.com/a.apk' })).toBeNull();
    expect(parseUpdateInfo({ build: '22', url: URL })).toBeNull();
  });

  it('respects the current build passed in', () => {
    expect(parseUpdateInfo({ build: 21, url: URL }, 20)).not.toBeNull();
    expect(parseUpdateInfo({ build: 21, url: URL }, 21)).toBeNull();
  });

  it('never prompts a user to update to the release already installed', () => {
    // The 1.0.55 case: version.json published for build 55 must not prompt
    // the phones already running 1.0.55 (build 55), whatever the numbers say.
    expect(parseUpdateInfo({ build: 55, version: '1.0.55', url: URL }, 55, '1.0.55')).toBeNull();
    expect(parseUpdateInfo({ build: 54, version: '1.0.54', url: URL }, 55, '1.0.55')).toBeNull();
    // A higher build number carrying the installed (or an older) version is
    // a mis-published version.json, not an update.
    expect(parseUpdateInfo({ build: 56, version: '1.0.55', url: URL }, 55, '1.0.55')).toBeNull();
    expect(parseUpdateInfo({ build: 99, version: '1.0.21', url: URL }, 55, '1.0.55')).toBeNull();
    // A genuinely newer release still prompts.
    expect(parseUpdateInfo({ build: 56, version: '1.0.56', url: URL }, 55, '1.0.55')).not.toBeNull();
    expect(parseUpdateInfo({ build: 60, version: '1.1.0', url: URL }, 55, '1.0.55')).not.toBeNull();
  });

  it('app.json and gradle agree on version and versionCode', () => {
    // They drifted once (app.json 54, gradle 55 for the shipped 1.0.55), which
    // would have made the update check prompt 1.0.55 users to update to
    // themselves once version.json was published. Pin them together.
    const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
    const app = JSON.parse(read('app.json')) as { expo: { version: string; android: { versionCode: number } } };
    const gradle = read('android/app/build.gradle');
    const gradleCode = /versionCode\s+(\d+)/.exec(gradle)?.[1];
    const gradleName = /versionName\s+"([^"]+)"/.exec(gradle)?.[1];
    expect(app.expo.android.versionCode).toBe(Number(gradleCode));
    expect(app.expo.version).toBe(gradleName);
    // And the runtime build number takes the larger of config/native, so a
    // future drift can only suppress a prompt, never invent one.
    expect(read('src/update/useUpdate.ts')).toContain('Math.max(configBuild, nativeBuild)');
  });

  it('keeps a published sha256, normalised to lowercase without spaces', () => {
    const info = parseUpdateInfo({ build: 22, url: URL, sha256: `  ${GOOD_HASH.toUpperCase()} ` });
    expect(info?.sha256).toBe(GOOD_HASH);
  });

  it('accepts the shorter `hash` field when `sha256` is absent, preferring `sha256`', () => {
    expect(parseUpdateInfo({ build: 22, url: URL, hash: GOOD_HASH })?.sha256).toBe(GOOD_HASH);
    expect(
      parseUpdateInfo({ build: 22, url: URL, sha256: GOOD_HASH, hash: 'cd'.repeat(32) })?.sha256,
    ).toBe(GOOD_HASH);
  });

  it('ignores a malformed checksum instead of blocking the update', () => {
    expect(parseUpdateInfo({ build: 22, url: URL, sha256: 'ab'.repeat(31) })?.sha256).toBeUndefined();
    expect(parseUpdateInfo({ build: 22, url: URL, sha256: 'zz'.repeat(32) })?.sha256).toBeUndefined();
    expect(parseUpdateInfo({ build: 22, url: URL, sha256: 123 })?.sha256).toBeUndefined();
    expect(parseUpdateInfo({ build: 22, url: URL, hash: '' })?.sha256).toBeUndefined();
    // No checksum at all: still an update (the banner warns instead of blocking).
    expect(parseUpdateInfo({ build: 22, url: URL })).not.toHaveProperty('sha256');
  });
});

describe('verifyDownloadedApk — SHA-256 of the downloaded file', () => {
  it('matches when the downloaded bytes hash to the published checksum', async () => {
    digest.mockResolvedValue(hexToBytes(GOOD_HASH));
    await expect(verifyDownloadedApk(URL, GOOD_HASH)).resolves.toBe('match');
    expect(downloadFileAsync).toHaveBeenCalledWith(URL, expect.anything(), { idempotent: true });
    expect(deleteFile).toHaveBeenCalled();
  });

  it('reports a mismatch (and still cleans up) when the hash differs', async () => {
    digest.mockResolvedValue(hexToBytes('cd'.repeat(32)));
    await expect(verifyDownloadedApk(URL, GOOD_HASH)).resolves.toBe('mismatch');
    expect(deleteFile).toHaveBeenCalled();
  });

  it('reports an error when the download fails', async () => {
    downloadFileAsync.mockRejectedValueOnce(new Error('offline'));
    await expect(verifyDownloadedApk(URL, GOOD_HASH)).resolves.toBe('error');
  });

  it('reports an error when hashing fails, and still cleans up', async () => {
    digest.mockRejectedValueOnce(new Error('no secure origin'));
    await expect(verifyDownloadedApk(URL, GOOD_HASH)).resolves.toBe('error');
    expect(deleteFile).toHaveBeenCalled();
  });
});

describe('installUpdate — the checksum gates the install', () => {
  it('opens the URL straight away when no checksum was published', async () => {
    await expect(installUpdate({ build: 22, version: '1.0.22', url: URL })).resolves.toEqual({ status: 'opened' });
    expect(downloadFileAsync).not.toHaveBeenCalled();
    expect(openURL).toHaveBeenCalledWith(URL);
  });

  it('opens the URL when the downloaded APK matches the published checksum', async () => {
    digest.mockResolvedValue(hexToBytes(GOOD_HASH));
    await expect(installUpdate({ build: 22, version: '1.0.22', url: URL, sha256: GOOD_HASH })).resolves.toEqual({
      status: 'opened',
    });
    expect(openURL).toHaveBeenCalledWith(URL);
  });

  it('blocks the install (no open) on a checksum mismatch', async () => {
    digest.mockResolvedValue(hexToBytes('cd'.repeat(32)));
    await expect(installUpdate({ build: 22, version: '1.0.22', url: URL, sha256: GOOD_HASH })).resolves.toEqual({
      status: 'blocked',
      reason: 'mismatch',
    });
    expect(openURL).not.toHaveBeenCalled();
  });

  it('blocks the install when verification could not run at all', async () => {
    downloadFileAsync.mockRejectedValueOnce(new Error('offline'));
    await expect(installUpdate({ build: 22, version: '1.0.22', url: URL, sha256: GOOD_HASH })).resolves.toEqual({
      status: 'blocked',
      reason: 'unverified',
    });
    expect(openURL).not.toHaveBeenCalled();
  });
});
