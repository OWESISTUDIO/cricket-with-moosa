import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useState } from 'react';
import { canonicalText, nameKeyOf , parseJsonText} from '@/live/inputLimits';

/**
 * Grounds (the match "venue", renamed Ground Name in the creation flow): a ground
 * typed once is remembered, so the next match can pick it from the list instead of
 * typing it again. Newest first, names deduplicated ignoring case, kept on this
 * phone only — the same simple pattern as the recent-joins list.
 */
const KEY = 'cwm:grounds';
const MAX = 30;

async function readGrounds(): Promise<string[]> {
  const raw = await AsyncStorage.getItem(KEY);
  // Damaged JSON recovers empty; a failed READ still throws above, so
  // rememberGround never writes over a list it merely could not read.
  let list: unknown = [];
  if (raw) {
    try { list = parseJsonText(raw) as unknown; } catch { list = []; }
  }
  if (!Array.isArray(list)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const g of list) {
    if (typeof g !== 'string') continue;
    const clean = canonicalText(g).slice(0, 120).trimEnd();
    if (!clean || seen.has(nameKeyOf(clean))) continue;
    seen.add(nameKeyOf(clean));
    out.push(clean);
    if (out.length >= MAX) break;
  }
  return out;
}

export async function loadGrounds(): Promise<string[]> {
  try {
    return await readGrounds();
  } catch {
    return [];
  }
}

/** Serialised: two grounds remembered together must not read-modify-write
 *  over each other, and a failed read must not be treated as an empty list
 *  (writing [new] over it wiped every saved ground). */
let writeQueue: Promise<void> = Promise.resolve();

/** Remember a ground name (no-op for blanks; a saved name moves back to the front). */
export function rememberGround(name: string): Promise<void> {
  const clean = canonicalText(name).slice(0, 120).trimEnd();
  if (!clean) return Promise.resolve();
  const run = writeQueue.then(async () => {
    let list: string[];
    try {
      list = await readGrounds();
    } catch {
      return; // unread list: remembering one ground is not worth erasing the rest
    }
    // Newest first means most recently USED first: a ground picked again
    // but left in its old slot fell off the cap while grounds nobody
    // picks any more stayed. Re-remembering bumps it (keeping the saved
    // spelling), like rememberJoin.
    const saved = list.find((g) => nameKeyOf(g) === nameKeyOf(clean));
    const rest = list.filter((g) => nameKeyOf(g) !== nameKeyOf(clean));
    await AsyncStorage.setItem(KEY, JSON.stringify([saved ?? clean, ...rest].slice(0, MAX))).catch(() => undefined);
  });
  writeQueue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

export function useGrounds(): string[] {
  const [list, setList] = useState<string[]>([]);
  useEffect(() => {
    void loadGrounds().then(setList);
  }, []);
  return list;
}
