import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

/**
 * The Meta app secret, entered by FAISAL himself in Settings and kept ONLY in
 * this phone's secure store (Android Keystore / iOS Keychain). It is never
 * hardcoded, never in the repo/APK, never sent anywhere except to Meta's own
 * Graph API for the long-lived token exchange (facebookApi.ts).
 *
 * Why on-device at all: exchanging Facebook's 1-2 hour login token for a
 * ~60-day one needs the app secret. The server route (tokenService.ts) keeps
 * the secret off the phone, but FAISAL ruled 2026-12-20 that the app stays
 * with him and the exchange happens in the app. Entering it in Settings (not
 * baking it into the APK) keeps it out of every distributed file: a shared
 * APK carries no secret, and removing it here ends the exchange at once.
 * Web has no secure store, so the secret is never kept in a browser.
 */
const KEY = 'cwm.fbAppSecret';
const useSecure = Platform.OS !== 'web';

/** A pasted secret healed of copy noise: whitespace/quotes are never part of it. */
export const cleanFbAppSecret = (value: string): string => value.replace(/\s+/g, '').replace(/^["']+|["']+$/g, '');

/** Meta app secrets are 32 hex chars; accept a little slack, refuse obvious junk. */
export const looksLikeFbAppSecret = (value: string): boolean => /^[0-9a-fA-F]{16,64}$/.test(cleanFbAppSecret(value));

export async function facebookAppSecret(): Promise<string | null> {
  if (!useSecure) return null;
  try {
    const raw = await SecureStore.getItemAsync(KEY);
    const secret = raw ? cleanFbAppSecret(raw) : '';
    return looksLikeFbAppSecret(secret) ? secret : null;
  } catch {
    return null;
  }
}

export async function hasFacebookAppSecret(): Promise<boolean> {
  return (await facebookAppSecret()) !== null;
}

/** Saves the secret to secure storage. False when it does not look like one. */
export async function saveFacebookAppSecret(value: string): Promise<boolean> {
  const secret = cleanFbAppSecret(value);
  if (!useSecure || !looksLikeFbAppSecret(secret)) return false;
  await SecureStore.setItemAsync(KEY, secret);
  return true;
}

export async function clearFacebookAppSecret(): Promise<void> {
  if (!useSecure) return;
  await SecureStore.deleteItemAsync(KEY).catch(() => undefined);
}
