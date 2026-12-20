import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useState } from 'react';
import { joinCode, parseJoinCode } from './protocol';
import { canonicalText, canonicalStamp , parseJsonText} from '@/live/inputLimits';

/** Matches this phone joined with a code, newest first, so a restart is one tap back in. */
export interface RecentJoin {
  code: string;
  title: string;
  at: number;
}

const KEY = 'cwm:recentJoins';
// Issue 40: rejoin row 2 din mein gayab ho jati thi; match 30 din tak rejoin ho sakta hai.
const KEEP_MS = 30 * 24 * 3600_000;

export async function loadRecentJoins(): Promise<RecentJoin[]> {
  try {
    return await readRecentJoins();
  } catch {
    return [];
  }
}

async function readRecentJoins(): Promise<RecentJoin[]> {
    const raw = await AsyncStorage.getItem(KEY);
    let parsed: unknown = [];
    if (raw) {
      try { parsed = parseJsonText(raw) as unknown; } catch { parsed = []; }
    }
    if (!Array.isArray(parsed)) return [];
    const now = Date.now();
    // Entry by entry: one damaged row (or a far-future stamp that would
    // never age out) must not take the whole list down with it. Codes are
    // normalised to the canonical LIVECODE-SECRET form (the route param
    // may arrive lower-case or dashless), duplicates collapse to the
    // newest row, titles are capped, and the list never exceeds the
    // five rows rememberJoin keeps — a damaged record must not render
    // an unbounded Rejoin list with duplicate keys.
    const candidates: RecentJoin[] = [];
    for (const r of parsed as Partial<RecentJoin>[]) {
      if (!r || typeof r !== 'object' || typeof r.code !== 'string' || typeof r.title !== 'string' ||
        !Number.isFinite(canonicalStamp(r.at)) ||
        now - canonicalStamp(r.at) >= KEEP_MS || canonicalStamp(r.at) > now + 60_000) continue;
      const parsedCode = parseJoinCode(r.code);
      if (!parsedCode) continue;
      const code = joinCode(parsedCode.liveCode, parsedCode.secret);
      const title = canonicalText(r.title).slice(0, 200).trimEnd();
      candidates.push({ code, title: title || 'Joined match', at: canonicalStamp(r.at) });
    }
    // Newest first before dedupe/cap: an out-of-order saved list kept its
    // oldest five and dropped the match joined most recently.
    candidates.sort((a, b) => b.at - a.at);
    const seen = new Set<string>();
    return candidates.filter((r) => (seen.has(r.code) ? false : (seen.add(r.code), true))).slice(0, 5);
}

/** Serialised: two joins remembered together must not read-modify-write over each other. */
let writeQueue: Promise<void> = Promise.resolve();

export function rememberJoin(code: string, title: string): Promise<void> {
  const parsedCode = parseJoinCode(code);
  if (!parsedCode) return Promise.resolve();
  const canonical = joinCode(parsedCode.liveCode, parsedCode.secret);
  const run = writeQueue.then(async () => {
    // A failed read is not an empty list: writing [new] over it wiped
    // every saved rejoin row. Skip remembering this one instead.
    let saved: RecentJoin[];
    try {
      saved = await readRecentJoins();
    } catch {
      return;
    }
    const list = saved.filter((r) => r.code !== canonical);
    // The title comes from the owner's snapshot: cap it like every other
    // remote string before it is persisted on this phone.
    const cleanTitle = canonicalText(title).slice(0, 200).trimEnd();
    await AsyncStorage.setItem(KEY, JSON.stringify([{ code: canonical, title: cleanTitle || 'Joined match', at: Date.now() }, ...list].slice(0, 5))).catch(() => undefined);
  });
  writeQueue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

export function useRecentJoins(): RecentJoin[] {
  const [list, setList] = useState<RecentJoin[]>([]);
  useEffect(() => {
    let alive = true;
    void loadRecentJoins().then((joins) => {
      if (alive) setList(joins);
    });
    return () => {
      alive = false;
    };
  }, []);
  return list;
}
