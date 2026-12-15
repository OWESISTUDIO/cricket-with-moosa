import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import { canonicalId , parseJsonText} from '@/live/inputLimits';

/** YouTube and Facebook stream keys, kept only on this phone. */
export interface StreamKeys {
  youtube: string;
  facebook: string;
}

const KEY = 'cwm:streamKeys';

/** A pasted key healed to the key itself: whitespace, invisible/bidi format
 *  characters, fullwidth and homoglyph letters are copy noise, never part
 *  of a YouTube/Facebook key (both are plain ASCII). */
const cleanKey = (value: string): string =>
  canonicalId(value).replace(/^["']+|["']+$/g, '').replace(/\/+$/, '');

/**
 * Stream keys are live-streaming credentials, so on phones they live in the OS secure store
 * (Keychain / Keystore), not plain AsyncStorage. Older installs saved them in AsyncStorage:
 * the first load migrates that copy into SecureStore and deletes the plain one.
 * Web has no SecureStore, so the browser build keeps the AsyncStorage copy (a stream key used
 * in a browser is only ever on that machine, and the web scorer cannot stream by itself).
 */
const useSecure = Platform.OS !== 'web';

/** The keys in a stored record, or null when the record itself is damaged. */
function usableKeys(raw: string | null): StreamKeys | null {
  if (!raw) return null;
  try {
    const v = parseJsonText(raw) as Partial<StreamKeys> | null;
    if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
    if ((v.youtube !== undefined && typeof v.youtube !== 'string') ||
      (v.facebook !== undefined && typeof v.facebook !== 'string')) return null;
    return { youtube: cleanKey(v.youtube ?? ''), facebook: cleanKey(v.facebook ?? '') };
  } catch {
    return null;
  }
}

async function readRaw(): Promise<string | null> {
  if (useSecure) {
    try {
      const secure = await SecureStore.getItemAsync(KEY);
      if (secure && usableKeys(secure)) {
        // A plain copy beside a secure one is a credential left in the
        // open: migration only removed it on the load that created the
        // secure copy, so one left by any other path stayed forever.
        await AsyncStorage.removeItem(KEY).catch(() => undefined);
        return secure;
      }
      // A damaged secure copy is not authoritative: deleting the plain
      // copy beside it destroyed the only good keys. Fall through and
      // let the migration below move the plain copy over it.
    } catch {
      // Fall through to the legacy copy below.
    }
    const legacy = await AsyncStorage.getItem(KEY);
    if (legacy) {
      // One-time migration: move it into the secure store, then remove the plain copy.
      try {
        await SecureStore.setItemAsync(KEY, legacy);
        await AsyncStorage.removeItem(KEY);
      } catch {
        // Migration is best-effort; the legacy copy still works for this load.
      }
    }
    return legacy;
  }
  return AsyncStorage.getItem(KEY);
}

async function writeRaw(value: string): Promise<void> {
  if (useSecure) {
    await SecureStore.setItemAsync(KEY, value);
    // Make sure no older plain copy is left behind.
    await AsyncStorage.removeItem(KEY).catch(() => undefined);
    return;
  }
  await AsyncStorage.setItem(KEY, value);
}

/**
 * Loads and saves are serialised: a load still migrating the legacy plain
 * copy must not land after a save and resurrect the old keys over the new
 * ones (in SecureStore, and by deleting the plain copy the save left).
 */
let queue: Promise<unknown> = Promise.resolve();
function enqueue<T>(work: () => Promise<T>): Promise<T> {
  const run = queue.then(work, work);
  queue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

export function loadStreamKeys(): Promise<StreamKeys> {
  return enqueue(async () => {
    try {
      // A damaged record's non-string key crashed ingestUrls (.replace on a
      // number) on every go-live; only strings are keys.
      return usableKeys(await readRaw()) ?? { youtube: '', facebook: '' };
    } catch {
      return { youtube: '', facebook: '' };
    }
  });
}

export function saveStreamKeys(keys: StreamKeys): Promise<void> {
  return enqueue(() =>
    writeRaw(
      JSON.stringify({
        youtube: typeof keys.youtube === 'string' ? cleanKey(keys.youtube) : '',
        facebook: typeof keys.facebook === 'string' ? cleanKey(keys.facebook) : '',
      }),
    ),
  );
}

/** A pasted key or a full URL both work; a bare key becomes the platform's ingest URL. */
export function ingestUrls(keys: StreamKeys): [string, string] {
  // A pasted key/URL often carries a newline or spaces from the copy (Studio's
  // key box, WhatsApp). Neither a key nor an RTMP URL can contain whitespace,
  // so strip it all — an inner space used to fail auth as "wrong key".
  const yt = cleanKey(keys.youtube);
  const fb = cleanKey(keys.facebook);
  return [
    yt ? (/^rtmps?:\/\//i.test(yt) ? yt : `rtmp://a.rtmp.youtube.com/live2/${yt}`) : '',
    fb ? (/^rtmps?:\/\//i.test(fb) ? fb : `rtmps://live-api-s.facebook.com:443/rtmp/${fb}`) : '',
  ];
}
