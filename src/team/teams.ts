import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSyncExternalStore } from 'react';
import type { StoredMatch } from '@/store/matches';
import { newUid } from '@/live/random';
import { teamsFromMatches } from '@/team/myTeams';
import { sanitizeLogoUrl } from '@/team/teamLogo';
import { canonicalText, canonicalId, canonicalStamp, healColour, nameKeyOf , parseJsonText} from '@/live/inputLimits';

/**
 * My Teams: the phone's own saved teams, kept apart from matches.
 *
 * A team is created here (the Teams screen) or when a match is created with a team
 * name the phone has never seen (the match setup saves it, so the next match can
 * pick it with its players already filled in). Teams are keyed by name
 * (case-insensitive) — "Royal XI" and "royal xi" are one team, and the best-cased
 * spelling wins the display name (same rule as `teamsFromMatches`).
 */

/** A saved team. `colour` is the badge colour for the initials fallback; `logoUrl` is a gallery-picked local image, never a remote URL. */
export interface StoredTeam {
  id: string;
  name: string;
  colour: string;
  logoUrl?: string;
  /** Player names, in the order they were added. */
  players: string[];
  /** Optional, and always one of `players` — the store drops a name that is not a player. */
  captain?: string;
  wicketKeeper?: string;
  updatedAt: number;
}

export interface TeamInput {
  name: string;
  colour?: string;
  logoUrl?: string;
  players?: string[];
  captain?: string;
  wicketKeeper?: string;
}

const KEY = 'cwm:teams';
/** Last good copy of the list, written after the main record on every save. */
const BACKUP_KEY = 'cwm:teams:backup';
/** Set once the teams already in saved matches have been imported into this store. */
const MIGRATED_KEY = 'cwm:teams:migrated';

export const DEFAULT_TEAM_COLOUR = '#D62828';

let list: StoredTeam[] = [];
let loaded = false;
/** Deletes made while the saved list could not be read: honoured on recovery. */
const deletedBeforeLoad = new Set<string>();
let loadPromise: Promise<void> | null = null;
let migrationDone = false;
const listeners = new Set<() => void>();

function emit(): void {
  list = [...list];
  for (const l of listeners) l();
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export function useTeams(): StoredTeam[] {
  return useSyncExternalStore(subscribe, () => list);
}

export function useTeam(id: string | undefined): StoredTeam | undefined {
  const all = useSyncExternalStore(subscribe, () => list);
  return all.find((t) => t.id === canonicalId(id ?? ''));
}

export function allTeams(): StoredTeam[] {
  return [...list];
}

export function getTeam(id: string): StoredTeam | undefined {
  return list.find((t) => t.id === canonicalId(id));
}

/** "Royal XI" → "royal xi": the key a team is deduplicated on. */
export function teamKey(name: string): string {
  return nameKeyOf(name);
}

const cleanTeamName = (name: string): string => canonicalText(name).slice(0, 200).trimEnd();

/** How many capital letters a name has — the best-cased spelling wins the display name. */
const upper = (s: string) => [...s].filter((ch) => ch >= 'A' && ch <= 'Z').length;

/** Player names, trimmed, de-duplicated (case-insensitive, first spelling kept), empties dropped. */
export function cleanPlayers(names: readonly string[] | undefined): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const n of names ?? []) {
    // Cap before dedupe, matching load: a longer name persisted whole,
    // then truncated on reload into a different (possibly duplicate) one.
    const name = canonicalText(n).slice(0, 120).trimEnd();
    if (!name) continue;
    const key = nameKeyOf(name);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(name);
    if (out.length >= 200) break;
  }
  return out;
}

/**
 * Merge `incoming` into `existing` (same team, new information): the union of the
 * players, the better-cased name, and the newest colour/logo when given. Captain and
 * wicket keeper survive only when they are still players of the merged team.
 */
export function mergeTeams(existing: StoredTeam, incoming: TeamInput): StoredTeam {
  const players = cleanPlayers([...existing.players, ...(incoming.players ?? [])]);
  const incomingName = cleanTeamName(incoming.name);
  const existingName = cleanTeamName(existing.name);
  const name = upper(incomingName) > upper(existingName) ? incomingName : existingName;
  const colour = healColour(incoming.colour ?? '').slice(0, 64) || healColour(existing.colour).slice(0, 64) || DEFAULT_TEAM_COLOUR;
  const logo = sanitizeLogoUrl(incoming.logoUrl) ?? existing.logoUrl;
  const captain = incoming.captain ? canonicalText(incoming.captain) : undefined;
  const wicketKeeper = incoming.wicketKeeper ? canonicalText(incoming.wicketKeeper) : undefined;
  const next: StoredTeam = {
    ...existing,
    id: canonicalId(existing.id),
    name,
    colour,
    players,
    updatedAt: Date.now(),
  };
  if (logo) next.logoUrl = logo;
  else delete next.logoUrl;
  // An omitted captain/keeper means "no new information" (the match-setup
  // upsert never carries them), not "clear them": only an explicitly given
  // name replaces the stored one, and only a given name that is not a
  // player drops it. Clearing on omission wiped the captain every time a
  // saved team was picked for a match.
  const pick = (given: string | undefined, stored: string | undefined) => {
    const want = given ?? stored;
    // Player names are capped at 120: a longer captain name must be
    // capped the same way before comparing, or it never matches.
    const capped = want ? canonicalText(want).slice(0, 120).trimEnd() : '';
    return capped ? players.find((p) => nameKeyOf(p) === nameKeyOf(capped)) : undefined;
  };
  const cap = pick(captain, existing.captain);
  const wk = pick(wicketKeeper, existing.wicketKeeper);
  if (cap) next.captain = cap;
  else delete next.captain;
  if (wk) next.wicketKeeper = wk;
  else delete next.wicketKeeper;
  return next;
}

/** A stored team whole enough to show; anything else is skipped, never shown. */
export function isUsableTeam(x: unknown): x is StoredTeam {
  const t = x as Partial<StoredTeam> | null;
  return (
    !!t &&
    typeof t.id === 'string' &&
    canonicalId(t.id).length > 0 &&
    t.id.length <= 128 &&
    typeof t.name === 'string' &&
    canonicalText(t.name).length > 0 &&
    typeof t.colour === 'string' &&
    Array.isArray(t.players) &&
    t.players.length <= 200 &&
    t.players.every((p) => typeof p === 'string')
  );
}

/** The usable teams in a saved JSON list, or null when the text is unreadable. */
function parseTeams(raw: string | null): StoredTeam[] | null {
  if (raw === null) return null;
  try {
    const parsed: unknown = parseJsonText(raw);
    if (!Array.isArray(parsed)) return null;
    const seenIds = new Set<string>();
    const seenNames = new Set<string>();
    return parsed.filter(isUsableTeam).flatMap((t) => {
      const name = cleanTeamName(t.name);
      // Duplicate ids/names in a damaged record rendered duplicate rows
      // and made update/delete hit both copies.
      if (!name || seenIds.has(canonicalId(t.id)) || seenNames.has(teamKey(name))) return [];
      seenIds.add(canonicalId(t.id));
      seenNames.add(teamKey(name));
      const players = cleanPlayers(t.players).map((p) => p.slice(0, 120));
      // A non-string captain in a damaged record threw here
      // (42.toLowerCase), and the catch below then discarded the WHOLE
      // saved list as unreadable.
      const pick = (given: unknown) =>
        typeof given === 'string'
          ? players.find((p) => nameKeyOf(p) === nameKeyOf(canonicalText(given).slice(0, 120).trimEnd()))
          : undefined;
      return [{
        id: canonicalId(t.id),
        name,
        // A blank colour is an invisible initials badge (and a blank
        // team-page colour); creation defaults it, load heals it.
        colour: healColour(t.colour).slice(0, 64) || DEFAULT_TEAM_COLOUR,
        players,
        logoUrl: sanitizeLogoUrl(t.logoUrl),
        captain: pick(t.captain),
        wicketKeeper: pick(t.wicketKeeper),
        updatedAt: Number.isFinite(canonicalStamp(t.updatedAt)) ? canonicalStamp(t.updatedAt) : 0,
      }];
    });
  } catch {
    return null;
  }
}

/**
 * Mutations are serialised and wait for the load, like the match store:
 * an upsert that landed while loadTeams was still reading (match setup
 * saving its teams on a cold start) persisted a list holding only those
 * teams — every saved team vanished — and the load then overwrote the
 * new ones in memory. If the load itself fails, the mutation still runs
 * in memory and persist() writes nothing: a whole-list write over a list
 * that was never read would erase it; the next successful load merges
 * the in-memory creations back in.
 */
let writeQueue: Promise<void> = Promise.resolve();
function enqueue<T>(work: () => Promise<T>): Promise<T> {
  const run = writeQueue.then(async () => {
    if (!loaded) await loadTeams().catch(() => undefined);
    return work();
  });
  writeQueue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

async function persist(): Promise<void> {
  if (!loaded) return; // never write over a list that was never read
  // Same pattern as tournaments: the backup key holds the last good list, so a crash
  // mid-write falls back to it instead of losing every team.
  const text = JSON.stringify(list);
  await AsyncStorage.setItem(KEY, text);
  await AsyncStorage.setItem(BACKUP_KEY, text);
}

export async function loadTeams(matches?: StoredMatch[]): Promise<void> {
  if (!loaded) {
    // Single-flight: two callers used to read twice, and the slower read
    // could land after a mutation the faster one had already let run.
    loadPromise ??= doLoadTeams().finally(() => {
      loadPromise = null;
    });
    await loadPromise;
  }
  // The migration runs through the write queue like any mutation, and
  // only when matches are handed in: a mutation that triggered the load
  // first must not mark the migration done before the layout's
  // loadTeams(allMatches()) gets its chance.
  if (matches && !migrationDone) {
    await enqueue(async () => {
      if (migrationDone) return;
      await migrateFromMatches(matches);
    });
  }
}

async function doLoadTeams(): Promise<void> {
  void AsyncStorage.getAllKeys().then((keys) => Promise.all(keys.filter((k) => k.startsWith(`${KEY}:damaged:`)).map((k) => AsyncStorage.removeItem(k).catch(() => undefined)))).catch(() => undefined);
  const raw = await AsyncStorage.getItem(KEY);
  const parsed = parseTeams(raw);
  let diskList: StoredTeam[];
  if (parsed) {
    diskList = parsed;
  } else {
    // Missing main key too, not only damaged: the backup exists for it.
    const fromBackup = parseTeams(await AsyncStorage.getItem(BACKUP_KEY));
    if (fromBackup) {
      diskList = fromBackup;
    } else {
      if (raw) await AsyncStorage.setItem(`${KEY}:damaged`, raw).catch(() => undefined);
      diskList = [];
    }
  }
  if (deletedBeforeLoad.size) {
    diskList = diskList.filter((t) => !deletedBeforeLoad.has(t.id));
    deletedBeforeLoad.clear();
  }
  // Creations made while an earlier load was failing live only in memory:
  // merge them over the disk list instead of the load dropping them. Same
  // id = the in-memory copy wins; same name under a different id (created
  // blind, not knowing the disk team existed) merges players into it.
  const merged = [...diskList];
  let memoryOnly = false;
  for (const team of list) {
    const byId = merged.findIndex((t) => t.id === team.id);
    if (byId >= 0) {
      merged[byId] = team;
      continue;
    }
    const byName = merged.findIndex((t) => teamKey(t.name) === teamKey(team.name));
    if (byName >= 0) {
      merged[byName] = mergeTeams(merged[byName] as StoredTeam, team);
    } else {
      merged.push(team);
    }
    memoryOnly = true;
  }
  list = merged;
  loaded = true;
  emit();
  if (memoryOnly) await persist();
}

async function migrateFromMatches(matches: StoredMatch[]): Promise<void> {
  // First run with matches on the phone: import the teams already in those matches,
  // so a user with matches does not start with an empty Teams screen. A stored team
  // is never overwritten by a migrated one — the stored one wins, the match's players
  // are merged in.
  const migrated = await AsyncStorage.getItem(MIGRATED_KEY);
  if (migrated) {
    migrationDone = true;
    return;
  }
  const fromMatches = teamsFromMatches(matches).map((t) => ({
    name: t.name,
    colour: t.colour,
    logoUrl: t.logoUrl ?? undefined,
    players: t.players,
  }));
  let changed = false;
  for (const input of fromMatches) {
    const key = teamKey(input.name);
    const existing = list.find((t) => teamKey(t.name) === key);
    if (existing) {
      const merged = mergeTeams(existing, input);
      // mergeTeams always returns a new object, so compare the fields that matter.
      const changedFields =
        merged.name !== existing.name ||
        merged.colour !== existing.colour ||
        merged.logoUrl !== existing.logoUrl ||
        merged.players.length !== existing.players.length ||
        merged.players.some((p, i) => p !== existing.players[i]);
      if (changedFields) {
        list = list.map((t) => (t === existing ? merged : t));
        changed = true;
      }
    } else {
      list = [...list, { id: newUid(), ...input, players: cleanPlayers(input.players), updatedAt: Date.now() }];
      changed = true;
    }
  }
  if (changed) {
    emit();
    // Persist BEFORE marking the migration done: the flag used to be
    // written first, so a failed save (or a load that never succeeded,
    // making persist() a no-op) marked the import done forever and the
    // migrated teams vanished on the next launch.
    if (!loaded) return;
    await persist();
  }
  await AsyncStorage.setItem(MIGRATED_KEY, '1');
  migrationDone = true;
}

/** The teams in `matches`, as stored teams (the migration, pure — no storage). */
export function teamsFromMatchesForMigration(matches: StoredMatch[]): TeamInput[] {
  return teamsFromMatches(matches).map((t) => ({
    name: t.name,
    colour: t.colour,
    logoUrl: t.logoUrl ?? undefined,
    players: t.players,
  }));
}

function buildTeam(input: TeamInput): StoredTeam {
  const players = cleanPlayers(input.players);
  const team: StoredTeam = {
    id: newUid(),
    name: cleanTeamName(input.name),
    colour: healColour(input.colour ?? '').slice(0, 64) || DEFAULT_TEAM_COLOUR,
    players,
    updatedAt: Date.now(),
  };
  const logo = sanitizeLogoUrl(input.logoUrl);
  if (logo) team.logoUrl = logo;
  const cap = input.captain ? canonicalText(input.captain).slice(0, 120).trimEnd() : '';
  if (cap) team.captain = players.find((p) => nameKeyOf(p) === nameKeyOf(cap));
  const wk = input.wicketKeeper ? canonicalText(input.wicketKeeper).slice(0, 120).trimEnd() : '';
  if (wk) team.wicketKeeper = players.find((p) => nameKeyOf(p) === nameKeyOf(wk));
  return team;
}

/** Create a team. The name must not be blank and must not already be a team (case-insensitive). */
export async function createTeam(input: TeamInput): Promise<StoredTeam> {
  return enqueue(async () => {
    const name = cleanTeamName(input.name);
    if (!name) throw new Error('Team name is required.');
    // Check the name as stored (truncated): two names differing only past
    // 200 chars both saved as the same team, and reload dropped one.
    if (list.some((t) => teamKey(t.name) === teamKey(name))) throw new Error('A team with this name already exists.');
    const team = buildTeam({ ...input, name });
    list = [...list, team];
    emit();
    await persist();
    return team;
  });
}

/** Replace a team's fields. The name must not be blank and must not collide with another team. */
async function commitRosters(next: StoredTeam[]) {
  const text=JSON.stringify(next);
  if(loaded) await AsyncStorage.setItem(KEY,text);
  list=next;
  emit();
  if(loaded) await AsyncStorage.setItem(BACKUP_KEY,text).catch(()=>undefined);
}
export async function transferPlayer(source:string,target:string,player:string){
  return enqueue(async()=>{
    const a=list.find(t=>t.id===source), b=list.find(t=>t.id===target);
    if(!loaded||!a||!b||a===b||!a.players.includes(player))throw new Error('Save the source team first and retry.');
    if(b.players.some(p=>p.toLowerCase()===player.toLowerCase()))throw new Error('A player with this name already exists on the destination team.');
    const from=buildTeam({...a,players:a.players.filter(p=>p!==player),captain:a.captain===player?undefined:a.captain,wicketKeeper:a.wicketKeeper===player?undefined:a.wicketKeeper});
    const to=buildTeam({...b,players:[...b.players,player]});
    if(!to.players.includes(player))throw new Error('Destination roster is full.');
    await commitRosters(list.map(t=>t===a?{...from,id:a.id}:t===b?{...to,id:b.id}:t));
  });
}

export async function updateTeam(id: string, input: TeamInput): Promise<StoredTeam> {
  id = canonicalId(id);
  return enqueue(async () => {
    const existing = list.find((t) => t.id === id);
    if (!existing) throw new Error('Team not found.');
    const name = cleanTeamName(input.name);
    if (!name) throw new Error('Team name is required.');
    if (list.some((t) => t.id !== id && teamKey(t.name) === teamKey(name))) throw new Error('A team with this name already exists.');
    const next = buildTeam({ ...input, name });
    next.id = id;
    next.updatedAt = Date.now();
    list = list.map((t) => (t.id === id ? next : t));
    emit();
    await persist();
    return next;
  });
}

export async function deleteTeam(id: string): Promise<void> {
  id = canonicalId(id);
  return enqueue(async () => {
    // Deleted blind (the saved list never read): without a tombstone the
    // recovery load merged the disk copy straight back in.
    if (!loaded) deletedBeforeLoad.add(id);
    if (!list.some((t) => t.id === id)) return;
    await commitRosters(list.filter(t=>t.id!==id));
  });
}

/**
 * The match-setup path: a team typed or picked while creating a match. An existing
 * team (same name) gets the new players merged in and its logo/colour refreshed; a
 * new name is saved as a team. Returns the stored team.
 */
export async function upsertTeam(input: TeamInput): Promise<StoredTeam> {
  return enqueue(async () => {
    const name = cleanTeamName(input.name);
    if (!name) throw new Error('Team name is required.');
    const existing = list.find((t) => teamKey(t.name) === teamKey(name));
    if (existing) {
      const merged = mergeTeams(existing, input);
      list = list.map((t) => (t.id === existing.id ? merged : t));
      emit();
      await persist();
      return merged;
    }
    const team = buildTeam({ ...input, name });
    list = [...list, team];
    emit();
    await persist();
    return team;
  });
}

/** Sets (or clears) only a team's logo, leaving players/colour/captain exactly as they are. */
export async function setTeamLogo(id: string, logoUrl: string | null): Promise<void> {
  id = canonicalId(id);
  return enqueue(async () => {
    if (!list.some((t) => t.id === id)) return;
    const logo = sanitizeLogoUrl(logoUrl ?? undefined);
    list = list.map((t) => {
      if (t.id !== id) return t;
      const next: StoredTeam = { ...t, updatedAt: Date.now() };
      if (logo) next.logoUrl = logo;
      else delete next.logoUrl;
      return next;
    });
    emit();
    await persist();
  });
}

/** What the match setup fills in when a saved team is picked: name, players, logo, colour. */
export function prefillFromTeam(team: StoredTeam): { name: string; playersText: string; logoUrl: string; colour: string } {
  return {
    name: canonicalText(team.name),
    playersText: cleanPlayers(team.players).join('\n'),
    logoUrl: sanitizeLogoUrl(team.logoUrl) ?? '',
    colour: healColour(team.colour) || DEFAULT_TEAM_COLOUR,
  };
}

/** The teams whose name matches the search, as typed (case-insensitive, substring). */
export function filterTeams(teams: readonly StoredTeam[], query: string): StoredTeam[] {
  const needle = teamKey(query);
  if (!needle) return [...teams];
  return teams.filter((t) => teamKey(t.name).includes(needle));
}
