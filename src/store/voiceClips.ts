import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSyncExternalStore } from 'react';
import { Platform } from 'react-native';
import { CLIP_KINDS, type ClipKind } from '@/engine/voice';
import { fitsPayload, canonicalEnum, canonicalTrim, nameKeyOf, canonicalNumber, parseJsonText} from '@/live/inputLimits';

/**
 * Commentary clips recorded on this phone: the commentator's own lines for each kind of moment
 * (several per kind, played in turn) and players saying their own names. Names are keyed by the
 * name itself (lower-case, trimmed), so a player recorded once is heard in every later match.
 */
export interface ClipStore {
  lines: Partial<Record<ClipKind, string[]>>;
  names: Record<string, string>;
}

const KEY = 'voice-clips-v1';
/** The cap sanitizeClipStore enforces on reload; writes must honour it too. */
const MAX_NAMES = 500;
// Name records are null-prototype: a player named "__proto__" (or
// "constructor") is an ordinary entry, never the prototype — a plain
// object read him back as Object.prototype and assignment dropped him.
const nameRecord = (src?: Record<string, string>): Record<string, string> =>
  Object.assign(Object.create(null) as Record<string, string>, src);
let store: ClipStore = { lines: {}, names: nameRecord() };
let loaded = false;
let loadPromise: Promise<void> | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

// Repeated spaces are one name everywhere else in the app; a clip
// recorded for "Ali Khan" must be found for "Ali  Khan" too.
export const nameKey = (name: string) => nameKeyOf(name);

const isRecord = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);

/** A clip uri this phone made: its own file, or a data:audio recording.
 *  A remote uri in a damaged/imported store was fetched/played as-is. */
const clipUriOk = (u: unknown): u is string =>
  typeof u === 'string' && canonicalTrim(u).length > 0 && canonicalTrim(u).length <= 16_000_000 &&
  /^(file:\/\/|content:\/\/|data:audio\/)/i.test(canonicalTrim(u));
const cleanClipUri = (u: string): string => canonicalTrim(u);

/** A stored/imported clip store shaped into something safe to render and play. */
function sanitizeClipStore(raw: unknown): ClipStore {
  const src = isRecord(raw) ? raw : {};
  const lines: ClipStore['lines'] = {};
  if (isRecord(src.lines)) {
    for (const kind of CLIP_KINDS) {
      const list = src.lines[kind] ??
        Object.entries(src.lines).find(([k]) => canonicalEnum(k) === kind)?.[1];
      if (Array.isArray(list)) {
        // Newest kept, like add/restore: slice(0) kept the oldest 200
        // and dropped the lines recorded most recently.
        const clean = [...new Set(list.filter(clipUriOk).map(cleanClipUri))].slice(-200);
        if (clean.length) lines[kind] = clean;
      }
    }
  }
  let names: Record<string, string> = nameRecord();
  if (isRecord(src.names)) {
    // Newest kept, like the lines above: stopping at the first 500 kept
    // the oldest names and dropped the ones recorded most recently in
    // an over-cap record. A re-recorded name (same key, later entry)
    // counts at its newest position.
    const byKey = new Map<string, string>();
    for (const [name, uri] of Object.entries(src.names)) {
      const key = nameKey(name).slice(0, 120);
      if (key && clipUriOk(uri)) {
        byKey.delete(key);
        byKey.set(key, cleanClipUri(uri as string));
      }
    }
    // fromEntries, not names[key] = : a player named "__proto__" set
    // the prototype instead of an entry and his clip vanished on load.
    names = nameRecord(Object.fromEntries([...byKey.entries()].slice(-MAX_NAMES)) as Record<string, string>);
  }
  return { lines, names };
}

/** Removals made while a load was failing, so the recovery merge honours them. */
const removedLines = new Set<string>();
const removedNames = new Set<string>();

function load(): Promise<void> {
  if (loaded) return Promise.resolve();
  // Single-flight, and only a successful read counts as loaded: the old
  // code marked loaded before reading, so a clip added/removed before the
  // read landed persisted a store holding only that change over every
  // saved clip — and the late read then overwrote the change in memory.
  loadPromise ??= (async () => {
    const raw = await AsyncStorage.getItem(KEY);
    // Damaged JSON recovers empty; treating it as a failed read left
    // loaded=false and no clip change ever persisted again.
    let parsed: unknown = null;
    if (raw) {
      try { parsed = parseJsonText(raw) as unknown; } catch { parsed = null; }
    }
    const disk = sanitizeClipStore(parsed);
    // Changes made while an earlier load was failing live only in memory:
    // merge them over the disk store instead of the load dropping them.
    const lines: ClipStore['lines'] = { ...disk.lines };
    for (const kind of CLIP_KINDS) {
      const memory = store.lines[kind] ?? [];
      const merged = [...new Set([...(disk.lines[kind] ?? []), ...memory])].filter((u) => !removedLines.has(u)).slice(-200);
      if (merged.length) lines[kind] = merged;
      else delete lines[kind];
    }
    const names = nameRecord({ ...disk.names, ...store.names });
    for (const name of removedNames) delete names[name];
    // Memory additions over a full disk store pushed past the reload cap,
    // and the newest names vanished on the next launch. Oldest disk-only
    // names go first; a name recorded this session is never the one cut.
    while (Object.keys(names).length > MAX_NAMES) {
      const oldest = Object.keys(names).find((n) => !(n in store.names));
      if (!oldest) break;
      delete names[oldest];
    }
    store = { lines, names };
    loaded = true;
    const hadMemoryChanges = JSON.stringify(store) !== JSON.stringify(disk);
    removedLines.clear();
    removedNames.clear();
    emit();
    if (hadMemoryChanges) void AsyncStorage.setItem(KEY, JSON.stringify(store)).catch(() => undefined);
  })().finally(() => {
    loadPromise = null;
  });
  return loadPromise;
}

function save(next: ClipStore): void {
  store = { ...next, names: nameRecord(next.names) };
  emit();
  // Never write over a store that was never read (see load).
  if (!loaded) return;
  void AsyncStorage.setItem(KEY, JSON.stringify(store)).catch(() => undefined);
}

/** Mutations serialise and wait for the load, like the other stores. */
let writeQueue: Promise<void> = Promise.resolve();
function enqueue<T>(work: () => Promise<T>): Promise<T> {
  const run = writeQueue.then(async () => {
    if (!loaded) await load().catch(() => undefined);
    return work();
  });
  writeQueue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

export function useClips(): ClipStore {
  void load().catch(() => undefined);
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => store,
  );
}

export function clipsNow(): ClipStore {
  void load().catch(() => undefined);
  return store;
}

/**
 * Moves a fresh recording somewhere it will last: the app's own documents folder on a phone (the
 * recorder writes to a cache that may be cleared), or a data URI on the web (blob links die with
 * the page).
 */
/** Moves every kept/restored clip onto its own file name, even in one millisecond. */
let fileSeq = 0;

async function keep(tmpUri: string, tag: string): Promise<string> {
  if (Platform.OS === 'web') {
    const blob = await (await fetch(tmpUri)).blob();
    return await new Promise<string>((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result));
      r.onerror = () => reject(new Error('read failed'));
      r.readAsDataURL(blob);
    });
  }
  const FS = await import('expo-file-system/legacy');
  const dir = `${FS.documentDirectory ?? ''}voice/`;
  await FS.makeDirectoryAsync(dir, { intermediates: true }).catch(() => undefined);
  const rawExt = canonicalEnum(tmpUri.split('.').pop() ?? '');
  const ext = /^[a-z0-9]{1,8}$/.test(rawExt) ? rawExt : 'm4a';
  const to = `${dir}${tag.replace(/[^a-z0-9_-]+/gi, '_')}-${String(Date.now())}-${String(++fileSeq)}.${ext}`;
  await FS.copyAsync({ from: tmpUri, to });
  return to;
}

/** Deletes a clip file this store owns (under documents/voice/), once
 *  nothing references it: removed/replaced/capped-out clips used to leave
 *  their files behind forever. Data URIs and outside paths are not ours. */
async function deleteClipFile(uri: string): Promise<void> {
  if (Platform.OS === 'web' || uri.startsWith('data:')) return;
  const referenced = Object.values(store.lines).some((list) => list?.includes(uri)) ||
    Object.values(store.names).includes(uri);
  if (referenced) return;
  try {
    const FS = await import('expo-file-system/legacy');
    const dir = `${FS.documentDirectory ?? ''}voice/`;
    let decoded = uri;
    try { decoded = decodeURIComponent(uri); } catch { /* keep raw */ }
    if (!uri.startsWith(dir) || decoded.split('/').includes('..')) return;
    await FS.deleteAsync(uri, { idempotent: true });
  } catch {
    // Already gone is fine.
  }
}

export async function addLine(kind: ClipKind, tmpUri: string): Promise<void> {
  kind = (typeof kind === 'string' ? canonicalEnum(kind) : kind) as ClipKind;
  if (!CLIP_KINDS.includes(kind)) return;
  const uri = await keep(canonicalTrim(tmpUri), kind);
  return enqueue(async () => {
    removedLines.delete(uri);
    const cur = store.lines[kind] ?? [];
    const next = [...cur.filter((u) => u !== uri), uri].slice(-200);
    save({ ...store, lines: { ...store.lines, [kind]: next } });
    for (const gone of cur.filter((u) => !next.includes(u))) void deleteClipFile(gone);
  });
}

export function removeLine(kind: ClipKind, uri: string): void {
  kind = (typeof kind === 'string' ? canonicalEnum(kind) : kind) as ClipKind;
  uri = typeof uri === 'string' ? canonicalTrim(uri) : uri;
  void enqueue(async () => {
    if (!loaded) removedLines.add(uri);
    const cur = store.lines[kind] ?? [];
    save({ ...store, lines: { ...store.lines, [kind]: cur.filter((u) => u !== uri) } });
    void deleteClipFile(uri);
  });
}

export async function setName(name: string, tmpUri: string): Promise<void> {
  const key0 = nameKey(name).slice(0, 120);
  // Past the reload cap the new name persisted, then vanished on the
  // next launch; refuse it up front instead of recording into a void.
  if (!key0 || (!(key0 in store.names) && Object.keys(store.names).length >= MAX_NAMES)) return;
  const uri = await keep(canonicalTrim(tmpUri), `name-${nameKey(name).replace(/[^a-z0-9]+/g, '_')}`);
  return enqueue(async () => {
    const key = key0;
    if (!(key in store.names) && Object.keys(store.names).length >= MAX_NAMES) {
      void deleteClipFile(uri);
      return;
    }
    removedNames.delete(key);
    const replaced = store.names[key];
    save({ ...store, names: { ...store.names, [key]: uri } });
    if (replaced && replaced !== uri) void deleteClipFile(replaced);
  });
}

export function removeName(name: string): void {
  void enqueue(async () => {
    const key = nameKey(name).slice(0, 120);
    if (!loaded) removedNames.add(key);
    const names = nameRecord(store.names);
    const gone = names[key];
    delete names[key];
    save({ ...store, names });
    if (gone) void deleteClipFile(gone);
  });
}

/* ---------------------------------------------------------------------------------------------
 * Backup: every clip in one JSON file (audio as data URIs), to carry the voice to another phone.
 * ------------------------------------------------------------------------------------------- */

interface Backup {
  kind: 'cricket-voice-clips';
  v: 1;
  lines: Partial<Record<ClipKind, string[]>>;
  names: Record<string, string>;
}

async function asDataUri(uri: string): Promise<string> {
  if (uri.startsWith('data:')) return uri;
  const FS = await import('expo-file-system/legacy');
  const b64 = await FS.readAsStringAsync(uri, { encoding: FS.EncodingType.Base64 });
  const ext = canonicalEnum(uri.split('.').pop() ?? '') || 'm4a';
  return `data:audio/${ext === 'webm' ? 'webm' : ext === 'wav' ? 'wav' : 'mp4'};base64,${b64}`;
}

/** Builds the backup text (JSON). */
export async function backupText(): Promise<string> {
  // Exporting before the saved clips were read produced an empty backup
  // that looked like a real one.
  await load().catch(() => undefined);
  // One clip file deleted outside the app must not make the whole
  // backup impossible: unreadable clips are left out, the rest export.
  const lines: Backup['lines'] = {};
  for (const [k, list] of Object.entries(store.lines) as [ClipKind, string[]][]) {
    const kept = await Promise.all(list.map((u) => asDataUri(u).catch(() => null)));
    lines[k] = kept.filter((u): u is string => u !== null);
  }
  let names: Record<string, string> = nameRecord();
  for (const [n, uri] of Object.entries(store.names)) {
    const data = await asDataUri(uri).catch(() => null);
    if (data) names[n] = data;
  }
  const b: Backup = { kind: 'cricket-voice-clips', v: 1, lines, names };
  return JSON.stringify(b);
}

/** Saves a data URI as a real file on a phone (players stream files, not giant strings). */
async function fromDataUri(data: string, tag: string): Promise<string> {
  if (Platform.OS === 'web') return data;
  const FS = await import('expo-file-system/legacy');
  const dir = `${FS.documentDirectory ?? ''}voice/`;
  await FS.makeDirectoryAsync(dir, { intermediates: true }).catch(() => undefined);
  const m = /^data:audio\/([a-z0-9]+);base64,(.*)$/is.exec(canonicalTrim(data));
  const ext = canonicalEnum(m?.[1]) === 'webm' ? 'webm' : canonicalEnum(m?.[1]) === 'wav' ? 'wav' : 'm4a';
  const to = `${dir}${tag}-${String(Date.now())}-${String(++fileSeq)}.${ext}`;
  await FS.writeAsStringAsync(to, m?.[2] ?? '', { encoding: FS.EncodingType.Base64 });
  return to;
}

/**
 * Adds the clips from a backup to this phone's clips (nothing already here is removed; a name in
 * the backup replaces the same name here). Returns how many clips were added, or null if the
 * text is not a clip backup.
 */
export async function restoreFrom(text: string): Promise<number | null> {
  // Count was capped but each clip's size was not: 500 huge data URIs
  // wrote unbounded files/storage from one picked backup file.
  if (typeof text !== 'string' || !fitsPayload(text, 64_000_000)) return null;
  let parsed: unknown;
  try {
    parsed = parseJsonText(text) as unknown;
  } catch {
    return null;
  }
  // Shape first: `null`, a null lines record, or a non-list kind used to
  // throw out of here instead of answering "not a backup", and an
  // unbounded file could write unbounded clips into storage.
  if (!isRecord(parsed) || typeof parsed.kind !== 'string' || canonicalEnum(parsed.kind) !== 'cricket-voice-clips' || canonicalNumber(parsed.v) !== 1) return null;
  if (!isRecord(parsed.lines) || (parsed.names !== undefined && !isRecord(parsed.names))) return null;
  const isDataUri = (d: unknown): d is string => {
    if (typeof d !== 'string') return false;
    const trimmed = canonicalTrim(d);
    return trimmed.length <= 12_000_000 && /^data:audio\/[a-z0-9]+;base64,/i.test(trimmed);
  };
  const lineEntries: [ClipKind, string[]][] = [];
  let total = 0;
  for (const kind of CLIP_KINDS) {
    const list = parsed.lines[kind] ??
      Object.entries(parsed.lines).find(([k]) => canonicalEnum(k) === kind)?.[1];
    if (list === undefined) continue;
    if (!Array.isArray(list) || !list.every(isDataUri)) return null;
    // The same clip twice in one list is one clip on reload
    // (sanitizeClipStore dedupes); count and write it once.
    const unique = [...new Set(list.map((d) => canonicalTrim(d)))];
    total += unique.length;
    if (total > 500) return null;
    lineEntries.push([kind, unique]);
  }
  const nameMap = new Map<string, string>();
  for (const [name, uri] of Object.entries(parsed.names ?? {})) {
    if (!isDataUri(uri)) return null;
    const key = nameKey(name).slice(0, 120);
    // Two names differing only past 120 chars are one stored name;
    // writing both counted two added and kept one.
    if (key && !nameMap.has(key)) {
      total += 1;
      if (total > 500) return null;
    }
    if (key) nameMap.set(key, canonicalTrim(uri as string));
  }
  const nameEntries: [string, string][] = [...nameMap.entries()];
  return enqueue(async () => {
    let added = 0;
    const lines = { ...store.lines };
    const droppedFiles: string[] = [];
    for (const [k, list] of lineEntries) {
      // Only the last 200 can survive the cap: writing all 500 first
      // left the dropped 300 as orphan files nothing ever deletes.
      const kept = await Promise.all(list.slice(-200).map((d) => fromDataUri(d, k)));
      const merged = [...(lines[k] ?? []), ...kept];
      lines[k] = merged.slice(-200);
      droppedFiles.push(...merged.slice(0, Math.max(0, merged.length - 200)));
      added += kept.filter((u) => lines[k]?.includes(u)).length;
    }
    const names = nameRecord(store.names);
    for (const [n, d] of nameEntries) {
      // Existing names plus restored ones past the reload cap vanished
      // on the next launch while the count claimed they were added.
      if (!(n in names) && Object.keys(names).length >= MAX_NAMES) continue;
      const replaced = names[n];
      names[n] = await fromDataUri(d, `name-${n.replace(/[^a-z0-9]+/g, '_')}`);
      if (replaced && replaced !== names[n]) droppedFiles.push(replaced);
      added += 1;
    }
    save({ lines, names });
    for (const gone of droppedFiles) void deleteClipFile(gone);
    return added;
  });
}
