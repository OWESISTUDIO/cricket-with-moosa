import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useSyncExternalStore } from 'react';
import { canonicalText, canonicalStamp, nameKeyOf , parseJsonText} from '@/live/inputLimits';

/**
 * Player identity links (item 71). Players are identified in match data by
 * (team name, player name) — a match mints its own player ids, and My Teams
 * stores plain names — so a player who changes teams would normally start a
 * second, separate career in the rankings. The honest link is an EXPLICIT
 * one: when the organizer moves a player to another team from the team
 * editor ("player ko doosri team mein bhejo"), the move is recorded here as
 * a link between the (from team, name) and (to team, name) identities, and
 * career aggregates (rankings, the player stats card) merge the linked rows
 * into one person. Per-team stats (team history) never merge — they stay
 * about matches played FOR that team.
 *
 * The limit, stated plainly: a player typed FRESH into a second team (never
 * moved through the editor) is not linked — same-name matching alone would
 * merge different people who happen to share a name, which is worse.
 */
export interface PlayerLink {
  name: string;
  fromTeam: string;
  toTeam: string;
  at: number;
}

const KEY = 'cwm:player-links';
let links: PlayerLink[] = [];
let loaded = false;
let loadPromise: Promise<void> | null = null;
const listeners = new Set<() => void>();

function emit(): void {
  links = [...links];
  for (const l of listeners) l();
}

const norm = (s: string) => canonicalText(s);
// JSON, not a '|' join: a name/team containing '|' collided with a
// different link's key and the second move was dropped as a duplicate.
const linkKey = (l: PlayerLink) =>
  JSON.stringify([nameKeyOf(l.name), nameKeyOf(l.fromTeam), nameKeyOf(l.toTeam)]);

function cleanLink(x: unknown): PlayerLink | null {
  if (!x || typeof x !== 'object') return null;
  const l = x as Partial<PlayerLink>;
  if (typeof l.name !== 'string' || typeof l.fromTeam !== 'string' || typeof l.toTeam !== 'string') return null;
  const name = norm(l.name).slice(0, 120).trimEnd();
  // Team names cap at 200 in the team store; capping them at 120 here
  // truncated the identity so it never matched the team it came from.
  const fromTeam = norm(l.fromTeam).slice(0, 200).trimEnd();
  const toTeam = norm(l.toTeam).slice(0, 200).trimEnd();
  if (!name || !fromTeam || !toTeam || nameKeyOf(fromTeam) === nameKeyOf(toTeam)) return null;
  return { name, fromTeam, toTeam, at: Number.isFinite(canonicalStamp(l.at)) ? canonicalStamp(l.at) : 0 };
}

async function persist(): Promise<void> {
  // Never write over a list that was never read (see recordPlayerMove).
  if (!loaded) return;
  try {
    await AsyncStorage.setItem(KEY, JSON.stringify(links));
  } catch {
    // A failed save loses the newest link, never the app.
  }
}

export function loadPlayerLinks(): Promise<void> {
  if (loaded) return Promise.resolve();
  // Single-flight, and only a successful read counts as loaded: the old
  // code marked loaded before reading, so a failed read (or a move recorded
  // while the read was in flight — nothing preloads this store) persisted a
  // list holding only the newest link over every saved one.
  loadPromise ??= doLoadPlayerLinks().finally(() => {
    loadPromise = null;
  });
  return loadPromise;
}

async function doLoadPlayerLinks(): Promise<void> {
  const raw = await AsyncStorage.getItem(KEY);
  // Damaged JSON will never parse: recover empty, or loaded stayed
  // false and no link ever persisted again.
  let parsed: unknown = [];
  if (raw) {
    try { parsed = parseJsonText(raw) as unknown; } catch { parsed = []; }
  }
  const disk: PlayerLink[] = [];
  if (Array.isArray(parsed)) {
    const seen = new Set<string>();
    // Filter/dedupe before the cap: 1000 damaged rows ahead of a valid
    // link used to push the valid one past the slice and lose it. The
    // cap keeps the NEWEST 1000 (the list is append-ordered, like the
    // record path's slice(-999)): stopping at the first 1000 kept the
    // oldest links and dropped every recent move in an over-cap record.
    for (const x of parsed) {
      const link = cleanLink(x);
      if (!link || seen.has(linkKey(link))) continue;
      seen.add(linkKey(link));
      disk.push(link);
    }
    if (disk.length > 1000) disk.splice(0, disk.length - 1000);
  }
  // Links recorded while an earlier load was failing live only in memory:
  // merge them over the disk list instead of the load dropping them.
  const diskKeys = new Set(disk.map(linkKey));
  const memoryOnly = links.filter((l) => !diskKeys.has(linkKey(l)));
  links = [...disk, ...memoryOnly].slice(-1000);
  loaded = true;
  emit();
  if (memoryOnly.length) await persist();
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export function usePlayerLinks(): PlayerLink[] {
  // Nothing else preloads this store: without this, saved links stayed
  // invisible (careers unmerged) until a move was recorded this session.
  useEffect(() => {
    void loadPlayerLinks().catch(() => undefined);
  }, []);
  return useSyncExternalStore(subscribe, () => links);
}

export function allPlayerLinks(): PlayerLink[] {
  return links;
}

/** Serialised, and waits for the load: a move recorded before the saved
 *  links were read must not persist over them. If the load fails the move
 *  still counts in memory and persist() writes nothing; the next successful
 *  load merges it back in. */
let writeQueue: Promise<void> = Promise.resolve();

/** Records a move; returns the updated list. Duplicate moves are ignored. */
export function recordPlayerMove(name: string, fromTeam: string, toTeam: string): Promise<void> {
  const run = writeQueue.then(async () => {
    if (!loaded) await loadPlayerLinks().catch(() => undefined);
    const clean = (s: string, max: number) => canonicalText(s).slice(0, max).trimEnd();
    const link: PlayerLink = { name: clean(name, 120), fromTeam: clean(fromTeam, 200), toTeam: clean(toTeam, 200), at: Date.now() };
    if (!link.name || !link.fromTeam || !link.toTeam || nameKeyOf(link.fromTeam) === nameKeyOf(link.toTeam)) return;
    if (links.some((l) => linkKey(l) === linkKey(link))) return;
    // The reload cap is 1000 (first 1000 read): past it the newest link
    // vanished on relaunch. Oldest out, like every other capped list.
    links = [...links.slice(-999), link];
    emit();
    await persist();
  });
  writeQueue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}
