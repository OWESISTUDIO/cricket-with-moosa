import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSyncExternalStore } from 'react';
import { doubleRoundRobin, groupRoundRobin, roundRobin, seriesFixtures, type Fixture, type Tournament } from '@/engine/tournament';
import { newUid } from '@/live/random';
import { sanitizeLogoUrl } from '@/team/teamLogo';
import { canonicalText, canonicalId, canonicalEnum, canonicalNumber, canonicalBool, canonicalStamp, nameKeyOf , parseJsonText} from '@/live/inputLimits';

/** Tournaments kept on the phone. Small, so the whole list is one record. */
const KEY = 'cwm:tournaments';
/** Last good copy of the list, written after the main record on every save. */
const BACKUP_KEY = 'cwm:tournaments:backup';
let list: Tournament[] = [];
let loaded = false;
/** Deletes made while the saved list could not be read: honoured on recovery. */
const deletedBeforeLoad = new Set<string>();
let loadPromise: Promise<void> | null = null;
const listeners = new Set<() => void>();
const uid = newUid;

function emit(): void {
  list = [...list];
  for (const l of listeners) l();
}

/** A stored tournament whole enough to show; anything else is skipped, never shown. */
export function isUsableTournament(x: unknown): x is Tournament {
  const t = x as Partial<Tournament> | null;
  const str = (v: unknown, max: number): v is string => typeof v === 'string' && v.length > 0 && v.length <= max;
  // Ids: a spaces-only id is no id (names heal instead, below).
  const idStr = (v: unknown, max: number): v is string => str(v, max) && canonicalId(v).length > 0;
  return (
    !!t &&
    idStr(t.id, 128) &&
    str(t.name, 200) &&
    (t.kind === undefined || (typeof t.kind === 'string' && ['league', 'series'].includes(canonicalEnum(t.kind)))) &&
    (t.isPublic === undefined || canonicalBool(t.isPublic) !== undefined) &&
    (t.format === undefined || (typeof t.format === 'string' && ['league', 'double', 'groups'].includes(canonicalEnum(t.format)))) &&
    Number.isInteger(canonicalNumber(t.overs)) &&
    canonicalNumber(t.overs) >= 1 &&
    canonicalNumber(t.overs) <= 200 &&
    (t.createdAt === undefined || Number.isFinite(canonicalStamp(t.createdAt))) &&
    Array.isArray(t.teams) &&
    t.teams.length >= 2 &&
    t.teams.length <= 64 &&
    t.teams.every((tm) => idStr(tm?.id, 130) && str(tm?.name, 200) && typeof tm?.short === 'string' && canonicalId(tm.short).length <= 12) &&
    Array.isArray(t.fixtures) &&
    t.fixtures.length <= 5000 &&
    t.fixtures.every(
      (f) =>
        idStr(f?.id, 128) &&
        Number.isInteger(canonicalNumber(f?.round)) &&
        canonicalNumber(f?.round) >= 0 &&
        canonicalNumber(f?.round) <= 1000 &&
        idStr(f?.home, 128) &&
        idStr(f?.away, 128) &&
        (f?.matchId === undefined || idStr(f.matchId, 128)) &&
        (f?.stage === undefined || (typeof f.stage === 'string' && ['league', 'semi', 'final'].includes(canonicalEnum(f.stage)))) &&
        (f?.group === undefined || (typeof f.group === 'string' && canonicalId(f.group).length <= 2)),
    )
  );
}

/** Duplicate team/fixture ids collapsed (first wins), fixtures naming a
 *  team that is not there (or itself) dropped: linkFixture/delete hit
 *  both copies of a duplicate, and a dangling fixture rendered '?'. */
function cleanTournament(t: Tournament): Tournament {
  const teamIds = new Set<string>();
  // Rebuilt known-fields-only at every level: an extra field on a damaged
  // or imported record rode into storage and back out in every backup.
  const seenTeamNames = new Set<string>();
  const teams = t.teams
    .filter((tm) => (teamIds.has(canonicalId(tm.id)) ? false : (teamIds.add(canonicalId(tm.id)), true)))
    .map((tm, teamIndex) => {
      // createTournament refuses same-named teams (space/case variants
      // included); an imported/damaged record kept both, and the table,
      // team-page lookup and ticker pairing could not tell them apart.
      // Collapse spaces and number the later copy, keeping its fixtures.
      // A spaces-only name passes isUsableTournament (length > 0) and
      // cleaned to '': the record then failed that same check on the
      // next launch and the whole tournament vanished. Heal it like a
      // stored match's empty team name.
      let name = canonicalText(tm.name).slice(0, 200).trimEnd() || `Team ${String(teamIndex + 1)}`;
      if (seenTeamNames.has(nameKeyOf(name))) {
        for (let n = 2; ; n++) {
          const suffix = ` ${String(n)}`;
          const candidate = `${name.slice(0, 200 - suffix.length).trimEnd()}${suffix}`;
          if (!seenTeamNames.has(nameKeyOf(candidate))) { name = candidate; break; }
        }
      }
      seenTeamNames.add(nameKeyOf(name));
      // Blank short heals like a stored match's: initials/first letters.
      const words = name.split(' ').filter(Boolean);
      const derivedShort = words.length > 1
        ? words.slice(0, 3).map((w) => w[0]?.toUpperCase() ?? '').join('')
        : (words[0] ?? 'T').slice(0, 3).toUpperCase();
      return { id: canonicalId(tm.id), name, short: canonicalText(tm.short).slice(0, 12).trimEnd() || derivedShort };
    });
  const fixtureIds = new Set<string>();
  const matchIds = new Set<string>();
  const fixtures = t.fixtures
    .filter(
      (f) => teamIds.has(canonicalId(f.home)) && teamIds.has(canonicalId(f.away)) && canonicalId(f.home) !== canonicalId(f.away) &&
        (fixtureIds.has(canonicalId(f.id)) ? false : (fixtureIds.add(canonicalId(f.id)), true)),
    )
    .map((f) => {
      const clean: Fixture = {
        id: canonicalId(f.id), round: canonicalNumber(f.round), home: canonicalId(f.home), away: canonicalId(f.away),
        ...(f.stage !== undefined ? { stage: canonicalEnum(f.stage) as Fixture['stage'] } : {}),
        // A spaces-only group rendered "Group  · Round 1" and split the
        // table from the real group; it is no group at all.
        ...(f.group !== undefined && canonicalId(f.group) ? { group: canonicalId(f.group) } : {}),
      };
      // One match cannot be two fixtures: the second link would double-count
      // its result in the table. Keep the fixture, drop the duplicate link.
      if (!f.matchId || !canonicalId(f.matchId)) return clean;
      if (matchIds.has(canonicalId(f.matchId))) return clean;
      matchIds.add(canonicalId(f.matchId));
      return { ...clean, matchId: canonicalId(f.matchId) };
    });
  const logoUrl = sanitizeLogoUrl(t.logoUrl);
  return {
    id: canonicalId(t.id), name: canonicalText(t.name).slice(0, 200).trimEnd() || 'Tournament', overs: canonicalNumber(t.overs), teams, fixtures,
    createdAt: Number.isFinite(canonicalStamp(t.createdAt)) && canonicalStamp(t.createdAt) > 0 ? canonicalStamp(t.createdAt) : 0,
    ...(t.kind !== undefined ? { kind: canonicalEnum(t.kind) as Tournament['kind'] } : {}),
    ...(t.format !== undefined ? { format: canonicalEnum(t.format) as Tournament['format'] } : {}),
    ...(logoUrl !== undefined ? { logoUrl } : {}),
    ...(t.isPublic !== undefined ? { isPublic: canonicalBool(t.isPublic) as boolean } : {}),
  };
}

/** The usable tournaments in a saved JSON list, or null when the text is unreadable. */
function parseTournaments(raw: string | null): Tournament[] | null {
  if (raw === null) return null;
  try {
    const parsed: unknown = parseJsonText(raw);
    if (!Array.isArray(parsed)) return null;
    // Keep only tournaments whole enough to show; a half-written one is skipped, not shown.
    // The logo is rendered straight into an Image: a remote URL in a damaged
    // or imported record must never be fetched, so it is dropped here.
    // Duplicate ids in a damaged record rendered duplicate rows and made
    // delete/link hit both copies (teams already dedupe this way).
    const seen = new Set<string>();
    const linkedMatches = new Set<string>();
    return parsed.filter(isUsableTournament).filter((t) => (seen.has(canonicalId(t.id)) ? false : (seen.add(canonicalId(t.id)), true))).flatMap((t) => {
      const clean = cleanTournament(t);
      // Duplicate team ids can collapse a two-team record to one team,
      // which isUsableTournament then rejects on the NEXT launch.
      if (clean.teams.length < 2) return [];
      // One match, one tournament: a match linked into two tournaments
      // double-counted its result in both tables.
      const fixtures = clean.fixtures.map((f) => {
        if (!f.matchId) return f;
        if (linkedMatches.has(f.matchId)) return { ...f, matchId: undefined };
        linkedMatches.add(f.matchId);
        return f;
      });
      const deduped = { ...clean, fixtures };
      const logoUrl = sanitizeLogoUrl(deduped.logoUrl);
      return [logoUrl === deduped.logoUrl ? deduped : { ...deduped, logoUrl }];
    });
  } catch {
    return null;
  }
}

/**
 * Mutations are serialised and wait for the load, like the match store:
 * a create that landed while loadTournaments was still reading persisted
 * a list holding only itself (every saved tournament vanished), and the
 * load then overwrote the new one in memory. If the load itself fails,
 * the mutation still runs in memory and persist() writes nothing — a
 * whole-list write over a list that was never read would erase it; the
 * next successful load merges the in-memory creations back in.
 */
let writeQueue: Promise<void> = Promise.resolve();
function enqueue<T>(work: () => Promise<T>): Promise<T> {
  const run = writeQueue.then(async () => {
    if (!loaded) await loadTournaments().catch(() => undefined);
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
  // The list is a single record, so there is no index to fall out of step with it — but a
  // crash mid-write can still leave torn JSON behind. The backup key holds the last good
  // list written, so loadTournaments() can fall back to it instead of losing everything.
  // (AsyncStorage multiSet is not atomic either, so no true transaction is possible here.)
  const text = JSON.stringify(list);
  await AsyncStorage.setItem(KEY, text);
  await AsyncStorage.setItem(BACKUP_KEY, text);
}

export function allTournaments(): Tournament[] {
  return [...list];
}

/**
 * Adds already-validated tournaments from a backup. Callers must validate with
 * isUsableTournament() first; tournaments already here are never overwritten.
 */
export async function importStoredTournaments(records: Tournament[]): Promise<number> {
  return enqueue(async () => {
    const seen = new Set(list.map((x) => canonicalId(x.id)));
    const linkedMatches = new Set(list.flatMap((x) => x.fixtures.map((f) => f.matchId).filter(Boolean)));
    const fresh = records
      .filter((t) => (seen.has(canonicalId(t.id)) ? false : (seen.add(canonicalId(t.id)), true)))
      .map((t) => {
        const clean = cleanTournament(t);
        const fixtures = clean.fixtures.map((f) => {
          if (!f.matchId) return f;
          if (linkedMatches.has(f.matchId)) return { ...f, matchId: undefined };
          linkedMatches.add(f.matchId);
          return f;
        });
        const deduped = { ...clean, fixtures };
        const logoUrl = sanitizeLogoUrl(deduped.logoUrl);
        return logoUrl === deduped.logoUrl ? deduped : { ...deduped, logoUrl };
      })
      .filter((t) => t.teams.length >= 2);
    if (fresh.length === 0) return 0;
    list = [...fresh, ...list];
    emit();
    await persist();
    return fresh.length;
  });
}

export function loadTournaments(): Promise<void> {
  if (loaded) return Promise.resolve();
  // Single-flight: two callers used to read twice, and the slower read
  // could land after a mutation the faster one had already let run.
  loadPromise ??= doLoadTournaments().finally(() => {
    loadPromise = null;
  });
  return loadPromise;
}

async function doLoadTournaments(): Promise<void> {
  // One fixed quarantine key (below); sweep the per-launch copies older builds left.
  void AsyncStorage.getAllKeys().then((keys) => Promise.all(keys.filter((k) => k.startsWith(`${KEY}:damaged:`)).map((k) => AsyncStorage.removeItem(k).catch(() => undefined)))).catch(() => undefined);
  const raw = await AsyncStorage.getItem(KEY);
  const parsed = parseTournaments(raw);
  let diskList: Tournament[];
  if (parsed) {
    diskList = parsed;
  } else {
    // Unreadable OR missing main record: try the last good copy before
    // giving up on the list (a main key lost on its own used to ignore
    // the backup that exists for exactly that).
    const fromBackup = parseTournaments(await AsyncStorage.getItem(BACKUP_KEY));
    if (fromBackup) {
      diskList = fromBackup;
    } else {
      if (raw) {
        // Unreadable: set the old text aside before the next save writes over it, so it can be
        // recovered by hand instead of being lost for good.
        await AsyncStorage.setItem(`${KEY}:damaged`, raw).catch(() => undefined);
      }
      diskList = [];
    }
  }
  if (deletedBeforeLoad.size) {
    diskList = diskList.filter((t) => !deletedBeforeLoad.has(t.id));
    deletedBeforeLoad.clear();
  }
  // Creations made while an earlier load was failing live only in memory:
  // merge them over the disk list (same id = the in-memory copy wins)
  // instead of the load silently dropping them.
  const diskIds = new Set(diskList.map((t) => t.id));
  const memoryOnly = list.filter((t) => !diskIds.has(t.id));
  const memoryById = new Map(list.map((t) => [t.id, t]));
  list = [...memoryOnly, ...diskList.map((t) => memoryById.get(t.id) ?? t)];
  loaded = true;
  emit();
  if (memoryOnly.length > 0) await persist();
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export function useTournaments(): Tournament[] {
  return useSyncExternalStore(subscribe, () => list);
}

export function useTournament(id: string | undefined): Tournament | undefined {
  const all = useSyncExternalStore(subscribe, () => list);
  return all.find((t) => t.id === canonicalId(id ?? ''));
}

function shortName(name: string): string {
  const words = canonicalText(name).split(' ').filter(Boolean);
  if (words.length > 1) return words.slice(0, 3).map((w) => w[0]?.toUpperCase() ?? '').join('');
  return (words[0] ?? 'T').slice(0, 3).toUpperCase();
}

/** Sets (or clears) the tournament's own logo — a gallery-picked local image URI, or null to remove it. */
export async function setTournamentLogo(tournamentId: string, logoUrl: string | null): Promise<void> {
  tournamentId = canonicalId(tournamentId);
  return enqueue(async () => {
    const clean = sanitizeLogoUrl(logoUrl ?? undefined);
    list = list.map((t) => (t.id === tournamentId ? { ...t, logoUrl: clean } : t));
    emit();
    await persist();
  });
}

/** The directory off switch (item 82): false takes the tournament's public page down. */
export async function setTournamentPublic(tournamentId: string, isPublic: boolean): Promise<void> {
  tournamentId = canonicalId(tournamentId);
  return enqueue(async () => {
    if(!loaded||!list.some(t=>t.id===tournamentId))throw new Error('Tournament unavailable.');
    const next=list.map(t=>t.id===tournamentId?{...t,isPublic}:t);
    const text=JSON.stringify(next);
    await AsyncStorage.setItem(KEY,text);
    list=next;emit();
    await AsyncStorage.setItem(BACKUP_KEY,text).catch(()=>undefined);
  });
}

export async function createTournament(
  name: string,
  overs: number,
  teamNames: string[],
  format: 'league' | 'double' | 'groups' = 'league',
): Promise<Tournament> {
  format = (typeof format === 'string' ? canonicalEnum(format) : format) as typeof format;
  if (format !== 'league' && format !== 'double' && format !== 'groups') format = 'league';
  return enqueue(async () => {
    const clean = (n: string) => canonicalText(n);
    if (!clean(name) || clean(name).length > 200) throw new Error('Give the tournament a name.');
    if (!Number.isInteger(overs) || overs < 1 || overs > 100) throw new Error('Overs must be between 1 and 100.');
    const teams = teamNames.map((n) => clean(n));
    if (teams.length < 2) throw new Error('A tournament needs at least two teams.');
    // Fixture generation is quadratic in team count.
    if (teams.length > 64 || teams.some((n) => n.length > 200)) throw new Error('Too many teams, or a team name is too long.');
    if (teams.some((n) => !n)) throw new Error('Every team needs a name.');
    const seen = new Set<string>();
    for (const n of teams) {
      const k = nameKeyOf(n);
      if (seen.has(k)) throw new Error(`Two teams are called "${n}". Team names must be different.`);
      seen.add(k);
    }
    const made = teams.map((n) => ({ id: uid(), name: n, short: shortName(n) }));
    const ids = made.map((x) => x.id);
    const fixtures =
      format === 'double' ? doubleRoundRobin(ids, uid) : format === 'groups' ? groupRoundRobin(ids, uid).fixtures : roundRobin(ids, uid);
    const t: Tournament = { id: uid(), name: clean(name), overs, teams: made, fixtures, createdAt: Date.now(), ...(format === 'league' ? {} : { format }) };
    list = [t, ...list];
    emit();
    await persist();
    return t;
  });
}

/** A series: two teams, a fixed number of matches, the winner the side with more wins when it ends. */
export async function createSeries(name: string, overs: number, teamA: string, teamB: string, matchCount: number): Promise<Tournament> {
  return enqueue(async () => {
    const clean = (n: string) => canonicalText(n);
    // Same 200-char bound isUsableTournament enforces on reload: a longer
    // name/team persisted happily, then the whole series vanished.
    if (!clean(name) || clean(name).length > 200) throw new Error('Give the series a name.');
    if (!Number.isInteger(overs) || overs < 1 || overs > 100) throw new Error('Overs must be between 1 and 100.');
    if (!clean(teamA) || !clean(teamB) || clean(teamA).length > 200 || clean(teamB).length > 200) throw new Error('Both teams need a name.');
    if (nameKeyOf(teamA) === nameKeyOf(teamB)) throw new Error('The two teams must be different.');
    if (!Number.isInteger(matchCount) || matchCount < 1 || matchCount > 15) throw new Error('A series is between 1 and 15 matches.');
    const teams = [clean(teamA), clean(teamB)].map((n) => ({ id: uid(), name: n, short: shortName(n) }));
    const t: Tournament = {
      id: uid(),
      name: clean(name),
      overs,
      teams,
      fixtures: seriesFixtures(teams[0]?.id ?? '', teams[1]?.id ?? '', matchCount, uid),
      createdAt: Date.now(),
      kind: 'series',
    };
    list = [t, ...list];
    emit();
    await persist();
    return t;
  });
}

/** Adds fixtures to a tournament (the playoffs: semi-finals, then the final). Ids already present are never duplicated. */
export async function addFixtures(tournamentId: string, fixtures: Fixture[]): Promise<void> {
  tournamentId = canonicalId(tournamentId);
  return enqueue(async () => {
    if (fixtures.length === 0) return;
    list = list.map((t) => {
      if (t.id !== tournamentId) return t;
      // Same shape/caps isUsableTournament enforces on reload: a
      // malformed or over-cap fixture persisted, then the whole
      // tournament vanished on the next launch.
      const teamIds = new Set(t.teams.map((tm) => tm.id));
      const have = new Set(t.fixtures.map((f) => f.id));
      const haveMatches = new Set(t.fixtures.map((f) => f.matchId).filter(Boolean));
      const room = Math.max(0, 5000 - t.fixtures.length);
      const fresh = fixtures
        .map((f) => (f && typeof f.id === 'string' && typeof f.home === 'string' && typeof f.away === 'string'
          ? {
              ...f,
              id: canonicalId(f.id), round: canonicalNumber(f.round), home: canonicalId(f.home), away: canonicalId(f.away),
              ...(typeof f.matchId === 'string' && canonicalId(f.matchId) ? { matchId: canonicalId(f.matchId) } : { matchId: undefined }),
              ...(typeof f.stage === 'string' && canonicalId(f.stage) ? { stage: canonicalEnum(f.stage) as Fixture['stage'] } : { stage: undefined }),
              ...(typeof f.group === 'string' && canonicalId(f.group) ? { group: canonicalId(f.group) } : { group: undefined }),
            }
          : f))
        .filter((f) => f && typeof f.id === 'string' && f.id.length > 0 && f.id.length <= 128 &&
          Number.isInteger(f.round) && f.round >= 0 && f.round <= 1000 &&
          teamIds.has(f.home) && teamIds.has(f.away) && f.home !== f.away &&
          (f.matchId === undefined || (typeof f.matchId === 'string' && f.matchId.length > 0 && f.matchId.length <= 128)) &&
          (f.stage === undefined || f.stage === 'league' || f.stage === 'semi' || f.stage === 'final') &&
          (f.group === undefined || (typeof f.group === 'string' && f.group.length <= 2)))
        .filter((f) => (have.has(f.id) ? false : (have.add(f.id), true)))
        .filter((f) => !f.matchId || (haveMatches.has(f.matchId) ? false : (haveMatches.add(f.matchId), true)))
        .slice(0, room)
        .map((f): Fixture => ({
          id: f.id, round: f.round, home: f.home, away: f.away,
          ...(f.matchId !== undefined ? { matchId: f.matchId } : {}),
          ...(f.stage !== undefined ? { stage: f.stage } : {}),
          ...(f.group !== undefined ? { group: f.group } : {}),
        }));
      return fresh.length ? { ...t, fixtures: [...t.fixtures, ...fresh] } : t;
    });
    emit();
    await persist();
  });
}

export async function linkFixture(tournamentId: string, fixtureId: string, matchId: string): Promise<void> {
  tournamentId = canonicalId(tournamentId);
  fixtureId = canonicalId(fixtureId);
  matchId = typeof matchId === 'string' ? canonicalId(matchId) : matchId;
  return enqueue(async () => {
    // An over-long match id failed isUsableTournament on reload and
    // took the whole tournament with it.
    if (typeof matchId !== 'string' || !matchId || matchId.length > 128) return;
    // One match, one fixture in one tournament (see cleanTournament).
    if (list.some((t) => t.fixtures.some((f) => !(t.id === tournamentId && f.id === fixtureId) && f.matchId === matchId))) return;
    list = list.map((t) =>
      t.id === tournamentId ? { ...t, fixtures: t.fixtures.map((f) => (f.id === fixtureId ? { ...f, matchId } : f)) } : t,
    );
    emit();
    await persist();
  });
}

export async function deleteTournament(id: string): Promise<void> {
  id = canonicalId(id);
  return enqueue(async () => {
    // Deleted blind (the saved list never read): without a tombstone the
    // recovery load merged the disk copy straight back in.
    if (!loaded) deletedBeforeLoad.add(id);
    list = list.filter((t) => t.id !== id);
    emit();
    await persist();
  });
}
