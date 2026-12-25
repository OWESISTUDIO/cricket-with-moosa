import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSyncExternalStore } from 'react';
import { applyCut } from '@/engine/dls';
import { editedEvents, sequenceProblem } from '@/engine/editBall';
import { oversText, problemWith, replay } from '@/engine/replay';
import { backfillPlan, inheritedPlayers, rosterChangeProblem } from '@/engine/roster';
import { battingFirstAfter } from '@/engine/summary';
import { DEFAULT_RULES, type MatchEvent, type MatchSetup, type MatchState, type Toss } from '@/engine/types';
import { CLOCK_SKEW_MS, LivePublisher, cleanMatchEvent, cleanWatchLinks, newLiveCode, type LiveSnapshot, type PublicCard, type SnapshotHighlight } from '@/live/sync';
import { matchLastScoringAt } from '@/live/staleness';
import { snapshotHighlights } from '@/live/highlightLinks';
import { getLiveAngle } from '@/live/cameraAngles';
import { newUid } from '@/live/random';
import { STALE_SCORE_MESSAGE, helperRoleFor, type OwnerRole } from '@/team/protocol';
import { allTeams, teamKey } from '@/team/teams';
import { teamCodeFor } from '@/live/teamPage';
import { sanitizeLogoUrl, sanitizeSetupLogos, sanitizedSetup } from '@/team/teamLogo';
import type { Recording } from '@/engine/clips';
import { recoverOpenPieces, recordingPaths, videosBlocked } from '@/engine/storage';
import { deleteJoinedVideos, deleteVideoFiles } from './videoFiles';
import { canonicalText, canonicalId, canonicalCode, canonicalEnum, canonicalTrim, canonicalTime, canonicalBool, canonicalNumber, canonicalStamp, healColour, nameKeyOf , parseJsonText} from '@/live/inputLimits';

/**
 * Matches live on the phone first: the app tries to save every ball as it is recorded, so a
 * closed app, a dead battery or no signal should not lose a score. Going live only mirrors
 * this record. A save can still fail (storage full, for example) — when it does, the scorer
 * is warned through the persist-error state below instead of being told all is well.
 */
export interface StoredMatch {
  setup: MatchSetup;
  events: MatchEvent[];
  liveCode: string;
  designId: string;
  teamColours: [string, string];
  createdAt: number;
  updatedAt: number;
  /** Set when a second phone is joined: the secret of the join code and this phone's part. */
  team?: { secret: string; ownerRole: OwnerRole };
  /** When each event was scored on this phone (ms), lined up with `events`; 0 where unknown. */
  times?: number[];
  /**
   * Recordings of this match made on this phone while live (for highlights,
   * replays and the saved match video): the sole clean camera-only pieces.
   * Older matches may also carry legacy dual-recording pieces (see Recording
   * in engine/clips).
   */
  recordings?: Recording[];
  /** Shown in the public list every app user sees (live score, and video links when live). */
  public?: boolean;
  /** Where the match is played, when the creator named a ground (Create Match wizard step 3). */
  venue?: string;
  /**
   * The tournament this match belongs to, when it was made from a tournament
   * fixture. The fixture itself keeps the authoritative link (fixture.matchId);
   * this copy is what lets Future Events and the match's own screens say which
   * tournament a scheduled match is for.
   */
  tournament?: { id: string; name: string };
  /**
   * The day the match is planned for, as ms at local midnight, when the creator picked
   * one (wizard step 3). A match carrying a future day waits in Future Events until it
   * is started; starting clears it — the match's day becomes the day it actually starts.
   */
  scheduledDay?: number;
  /** The planned start time as 'HH:MM' (24h), when one was picked with the day. */
  scheduledTime?: string;
  /** When the match was started (Start Now, or its first ball). A started match is live, never a future event. */
  startedAt?: number;
  /** Where the match is live on video (YouTube, Facebook), while it is. */
  watch?: [string, string];
  /** Saved live broadcast IDs/URLs so a paused or dropped live can be resumed on the same link. */
  liveSession?: {
    yt?: { id: string; url: string; watchUrl: string; liveChatId?: string };
    fb?: { id: string; url: string; watchUrl: string; targetId: string };
  };
  /**
   * The playing squads picked for the day (the team sheet): player ids per
   * side, in the order they were picked. Absent for a side = nobody has picked
   * yet, and the sheet shows the full roster. There is deliberately NO count
   * rule: the captain picks as many as he wants (FAISAL's ruling) — this is
   * the announced squad, never an XI the engine enforces.
   */
  squads?: [string[], string[]];
}

/** `times` the same length as `events` (older matches had none). */
const timesOf = (m: StoredMatch) => Array.from({ length: m.events.length }, (_, i) => m.times?.[i] ?? 0);

const INDEX_KEY = 'cwm:matches';
const keyFor = (id: string) => `cwm:match:${id}`;

let matches = new Map<string, StoredMatch>();
let loaded = false;
let loadPromise: Promise<void> | null = null;
const listeners = new Set<() => void>();
const publishers = new Map<string, LivePublisher>();
/**
 * Publishers whose final snapshot/card removal is still flushing after a match finished
 * (see broadcast): out of `publishers`, but alive until their queued publishes go out or
 * the grace timeout fires. A later save supersedes one — the fresh publisher sends the
 * newer state, so the retiring one's stale queue is discarded instead of re-sent.
 */
const retiring = new Map<string, LivePublisher>();

/**
 * Mutations are serialised through one queue (see `enqueue` below): two fast record() calls must
 * never read the same stale state and lose a ball. Every mutation runs inside the queue and
 * reads the match fresh at execution time, not when the caller invoked it. The queue serialises
 * only the in-memory state — storage writes run behind it, latest-wins (see schedulePersist),
 * so a slow AsyncStorage never delays the next ball.
 */
let writeQueue: Promise<void> = Promise.resolve();

/** Runs `work` after every earlier queued write has finished; a failure never blocks the queue. */
function enqueue<T>(work: () => Promise<T>): Promise<T> {
  const run = writeQueue.then(async () => {
    // No mutation runs against a half-loaded store: a create that landed
    // while loadMatches was still reading persisted an index holding only
    // itself (every saved match vanished from the list), and a delete in
    // that window found no victim, so its live code and recording files
    // were never cleared. The first mutation simply waits for the load;
    // if the load itself fails, the mutation still runs in memory, as
    // before — a storage read failure must not stop scoring.
    if (!loaded) await loadMatches().catch(() => undefined);
    return work();
  });
  writeQueue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

/** Shown to the scorer when a save to this phone's storage fails. */
export const PERSIST_ERROR_MESSAGE = 'Score not saved on this phone — check storage, then try again';

let lastPersistError: string | null = null;
const persistErrorListeners = new Set<() => void>();

function setPersistError(message: string | null): void {
  if (lastPersistError === message) return;
  lastPersistError = message;
  for (const l of persistErrorListeners) l();
}

function subscribePersistError(listener: () => void): () => void {
  persistErrorListeners.add(listener);
  return () => persistErrorListeners.delete(listener);
}

/** The current persist failure, if any (outside React). Null once a later save succeeds. */
export function getPersistError(): string | null {
  return lastPersistError;
}

/** The current persist failure, if any, for the scoring screen. */
export function usePersistError(): string | null {
  return useSyncExternalStore(subscribePersistError, () => lastPersistError);
}

/**
 * Issue 42: the live snapshot stopped reaching viewers (oversize) —
 * shown on the scoring screen like the persist error, cleared by the
 * next publish that lands. Silence here froze viewers mid-match
 * while the scorer scored on, unaware.
 */
let lastPublishError: string | null = null;
const publishErrorListeners = new Set<() => void>();
function setPublishError(message: string | null): void {
  if (lastPublishError === message) return;
  lastPublishError = message;
  for (const l of publishErrorListeners) l();
}
export function usePublishError(): string | null {
  return useSyncExternalStore(
    (l) => { publishErrorListeners.add(l); return () => publishErrorListeners.delete(l); },
    () => lastPublishError,
  );
}

function emit(): void {
  matches = new Map(matches); // new identity so subscribers re-render
  for (const l of listeners) l();
}

/**
 * Writes the index of match ids. When the store never loaded (the load
 * read failed and a queued mutation ran in memory anyway), the ids held
 * here are NOT the whole list: writing them alone truncated the index
 * and orphaned every saved match record. Merge with the index on disk
 * instead; a damaged disk index is left untouched, since loadMatches'
 * key scan recovers from exactly that.
 */
/** The index JSON last successfully written this session; null until the first write lands. */
let lastIndexJson: string | null = null;

async function writeIndex(removeId?: string): Promise<void> {
  let ids = [...matches.keys()];
  if (!loaded) {
    const raw = await AsyncStorage.getItem(INDEX_KEY);
    if (raw) {
      let parsed: unknown;
      try {
        parsed = parseJsonText(raw);
      } catch {
        return;
      }
      if (!Array.isArray(parsed)) return;
      ids = [...new Set([...parsed.filter((x): x is string => typeof x === 'string').map((x) => canonicalId(x)).filter(Boolean), ...ids])];
    }
  }
  if (removeId) ids = ids.filter((id) => canonicalId(id) !== canonicalId(removeId));
  const json = JSON.stringify(ids);
  // A ball changes no ids: the index on disk already says exactly this,
  // so writing it again on every ball was pure storage traffic. Only a
  // successful write is remembered — a failed one is retried by the
  // next persist, whose ids still differ from the remembered JSON.
  if (json === lastIndexJson) return;
  await AsyncStorage.setItem(INDEX_KEY, json);
  lastIndexJson = json;
}

async function persistRecord(m: StoredMatch): Promise<void> {
  // Record first, then the index. AsyncStorage has no atomic multi-key write (multiSet is
  // not atomic either), so a crash between the two is possible: the record is then an
  // orphan the index does not list, and loadMatches() recovers it by scanning `cwm:match:`
  // keys when the index is damaged. Writing the index first would be worse — it could
  // list a record that was never written.
  try {
    await AsyncStorage.setItem(keyFor(m.setup.id), JSON.stringify(m));
    await writeIndex();
  } catch (e) {
    // The in-memory score is already updated by save(); record the failure so the scorer
    // is warned, and let the caller decide whether the failure itself matters.
    setPersistError(PERSIST_ERROR_MESSAGE);
    throw e;
  }
  setPersistError(null);
}

/**
 * Persist runs in the background, latest-wins per match. The mutation
 * queue above serialises only the in-memory state, so the next ball
 * never waits for the previous ball's AsyncStorage write — but the
 * write itself starts immediately (same tick as the ball), so a crash
 * loses nothing that the old blocking save would have kept beyond a
 * write still in flight. Fast taps coalesce: while one write is in
 * flight, only the newest queued state of that match is written next,
 * never every intermediate ball. Jobs run one at a time, in order, so
 * a delete's storage removal (queued as a job) can never be overtaken
 * by an earlier save rewriting the record after it.
 */
type PersistWaiter = { resolve: () => void; reject: (e: unknown) => void };
type PersistJob =
  | { kind: 'save'; m: StoredMatch; waiters: PersistWaiter[] }
  | { kind: 'run'; run: () => Promise<void>; waiters: PersistWaiter[] };
const persistJobs: PersistJob[] = [];
const pendingSaveById = new Map<string, Extract<PersistJob, { kind: 'save' }>>();
let persistWorkerRunning = false;

function kickPersistWorker(): void {
  if (persistWorkerRunning) return;
  persistWorkerRunning = true;
  void (async () => {
    try {
      for (;;) {
        const job = persistJobs.shift();
        if (!job) break;
        if (job.kind === 'save' && pendingSaveById.get(job.m.setup.id) === job) {
          pendingSaveById.delete(job.m.setup.id);
        }
        try {
          if (job.kind === 'save') await persistRecord(job.m);
          else await job.run();
          for (const w of job.waiters) w.resolve();
        } catch (e) {
          // persistRecord already recorded the failure for the scorer;
          // only a caller that asked to wait (import, load recovery,
          // delete) hears about it here.
          for (const w of job.waiters) w.reject(e);
        }
      }
    } finally {
      persistWorkerRunning = false;
    }
  })();
}

/** Queue a background write of this match; a still-queued older state is replaced, not written. */
function schedulePersist(m: StoredMatch): void {
  const pending = pendingSaveById.get(m.setup.id);
  if (pending) {
    pending.m = m;
    return;
  }
  const job: Extract<PersistJob, { kind: 'save' }> = { kind: 'save', m, waiters: [] };
  pendingSaveById.set(m.setup.id, job);
  persistJobs.push(job);
  kickPersistWorker();
}

/**
 * Queue a write and wait for it — for the callers whose result depends
 * on the write landing (a backup import counts only records that were
 * written; load recovery). Coalesces with a queued background write of
 * the same match exactly like schedulePersist.
 */
function persistNow(m: StoredMatch): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const pending = pendingSaveById.get(m.setup.id);
    if (pending) {
      pending.m = m;
      pending.waiters.push({ resolve, reject });
      return;
    }
    const job: Extract<PersistJob, { kind: 'save' }> = { kind: 'save', m, waiters: [{ resolve, reject }] };
    pendingSaveById.set(m.setup.id, job);
    persistJobs.push(job);
    kickPersistWorker();
  });
}

/**
 * A deleted match's storage removal, as a persist job: a still-queued
 * save of the victim is dropped so it can never rewrite the record
 * after the removal, and an in-flight save finishes first (jobs are
 * serial). Both removals are attempted even if the first fails; a
 * failure is reported like any other persist failure and rejects, so
 * the caller can carry on with the file cleanup either way.
 */
function scheduleDeleteStorage(id: string): Promise<void> {
  const pending = pendingSaveById.get(id);
  if (pending) {
    pendingSaveById.delete(id);
    const at = persistJobs.indexOf(pending);
    if (at >= 0) persistJobs.splice(at, 1);
    // Superseded by the delete: the record is going away, so a waiter
    // on that write (load recovery) is done, not failed.
    for (const w of pending.waiters) w.resolve();
  }
  return new Promise<void>((resolve, reject) => {
    persistJobs.push({
      kind: 'run',
      waiters: [{ resolve, reject }],
      run: async () => {
        let storageFailed = false;
        try {
          await AsyncStorage.removeItem(keyFor(id));
        } catch {
          storageFailed = true;
        }
        try {
          await writeIndex(id);
        } catch {
          storageFailed = true;
        }
        if (storageFailed) {
          setPersistError(PERSIST_ERROR_MESSAGE);
          throw new Error('delete storage failed');
        }
      },
    });
    kickPersistWorker();
  });
}

/** A stored record good enough to show and replay; anything else is skipped, never shown. */
export function isUsable(m: unknown): m is StoredMatch {
  const x = m as Partial<StoredMatch> | null;
  // Every field the list/scorecard dereferences without a guard: a backup
  // record missing rules, team names, player names or event types used to
  // import cleanly and then crash replay/render on every open.
  return (
    !!x &&
    typeof x.setup?.id === 'string' &&
    canonicalId(x.setup.id).length > 0 &&
    x.setup.id.length <= 128 &&
    typeof x.setup.title === 'string' &&
    x.setup.title.length <= 500 &&
    Number.isFinite(canonicalNumber(x.setup.overs)) &&
    canonicalNumber(x.setup.overs) >= 1 &&
    canonicalNumber(x.setup.overs) <= 200 &&
    (canonicalNumber(x.setup.battingFirst) === 0 || canonicalNumber(x.setup.battingFirst) === 1) &&
    !!x.setup.rules &&
    typeof x.setup.rules === 'object' &&
    (x.setup.rules.ballsPerOver === undefined ||
      (Number.isInteger(canonicalNumber(x.setup.rules.ballsPerOver)) && canonicalNumber(x.setup.rules.ballsPerOver) >= 1 && canonicalNumber(x.setup.rules.ballsPerOver) <= 12)) &&
    Array.isArray(x.setup.teams) &&
    x.setup.teams.length === 2 &&
    x.setup.teams.every(
      (t) =>
        !!t &&
        typeof t.name === 'string' &&
        t.name.length <= 500 &&
        typeof t.short === 'string' &&
        t.short.length <= 64 &&
        Array.isArray(t.players) &&
        t.players.length <= 200 &&
        t.players.every((p) => !!p && typeof p.id === 'string' && canonicalId(p.id).length > 0 && p.id.length <= 128 && typeof p.name === 'string' && p.name.length <= 500),
    ) &&
    Array.isArray(x.events) &&
    x.events.length <= 10_000 &&
    // Full event shape, not just a type string: a backup/damaged record
    // with a bogus extra, wicket kind or speed imported cleanly, then
    // poisoned every published snapshot (viewers reject it wholesale).
    x.events.every((e) => cleanMatchEvent(e) !== null) &&
    typeof x.liveCode === 'string' &&
    x.liveCode.length <= 64 &&
    typeof x.designId === 'string' &&
    x.designId.length <= 64 &&
    Array.isArray(x.teamColours) &&
    x.teamColours.length === 2 &&
    x.teamColours.every((c) => typeof c === 'string' && c.length <= 64) &&
    Number.isFinite(canonicalStamp(x.createdAt)) &&
    Number.isFinite(canonicalStamp(x.updatedAt))
  );
}

/** Fill rule defaults a legacy/partial record lacks, instead of hiding the match. */
function normalizeMatch(m: StoredMatch): StoredMatch {
  const r = m.setup.rules as Partial<typeof DEFAULT_RULES>;
  const intIn = (v: unknown, min: number, max: number, fallback: number) => {
    const n = canonicalNumber(v);
    return Number.isInteger(n) && n >= min && n <= max ? n : fallback;
  };
  const str = (v: unknown, max: number): string | undefined =>
    typeof v === 'string' && canonicalTrim(v).length > 0 && canonicalTrim(v).length <= max ? canonicalTrim(v) : undefined;
  const num = (v: unknown): number | undefined => {
    const n = canonicalStamp(v);
    return Number.isFinite(n) ? n : undefined;
  };
  // Optional fields are rebuilt, never trusted: a damaged/backup record
  // with recordings:"x", squads:[null], a numeric venue or a malformed
  // liveSession passed isUsable, then crashed noteRecording/setSquad/
  // render/resume on every open. Anything malformed is dropped; the
  // score itself (setup + events, validated by isUsable) is untouched.
  const seenPlayerIds = new Set<string>();
  // Rebuilt field by field, never spread: an extra field on a damaged or
  // imported record (setup/team/player/top-level) rode into storage and
  // out again inside every published snapshot.
  const setup: MatchSetup = {
    id: canonicalId(m.setup.id),
    battingFirst: canonicalNumber(m.setup.battingFirst) as 0 | 1,
    // isUsable allows a fractional overs count, an empty roster and
    // duplicate player ids; the snapshot validator allows none of them,
    // so such a record published a score no viewer could ever open.
    overs: Math.min(200, Math.max(1, Math.round(canonicalNumber(m.setup.overs)))),
    // Names past the snapshot validator's bounds (title 200, team/player
    // 120, short 12, roster 30) are cut to them: isUsable allows far
    // longer, and every viewer rejected the whole snapshot over one
    // over-long name. The app's own inputs cap well below these.
    // Title/team/short collapse repeated spaces like player/venue do:
    // "Royal  XI" was a different team to stats/search than "Royal XI".
    // Blank heals below, once the team names are known.
    title: canonicalText(m.setup.title).slice(0, 200).trimEnd(),
    teams: (() => {
      const seenTeamNames = new Set<string>();
      // updatePlayers refuses two same-named players on a side and the
      // wizard refuses same-named teams, but creation/import could still
      // store both (space/case variants especially): stats merged the
      // two people and My Teams merged the two sides. The later copy
      // gets a numbered name instead of losing the player/team.
      const unique = (name: string, seen: Set<string>): string => {
        if (!seen.has(nameKeyOf(name))) { seen.add(nameKeyOf(name)); return name; }
        for (let n = 2; ; n++) {
          const suffix = ` ${String(n)}`;
          const candidate = `${name.slice(0, 120 - suffix.length).trimEnd()}${suffix}`;
          if (!seen.has(nameKeyOf(candidate))) { seen.add(nameKeyOf(candidate)); return candidate; }
        }
      };
      return m.setup.teams.map((t, teamIndex) => {
        const seenPlayerNames = new Set<string>();
        const players = t.players
          .slice(0, 30)
          .map((pl, playerIndex) => {
            // Duplicate ids (within or across sides) resolve to the wrong
            // player in engine lookups and fail snapshot validation; the
            // later copy gets a fresh id instead of losing the player.
            const id = seenPlayerIds.has(canonicalId(pl.id)) ? newUid() : canonicalId(pl.id);
            seenPlayerIds.add(id);
            // Repeated spaces are one name everywhere else (stats, voice
            // clips, team search): a stored "Ali  Khan" never matched them.
            const cleaned = canonicalText(pl.name).slice(0, 120).trimEnd();
            return { id, name: unique(cleaned || `Player ${String(playerIndex + 1)}`, seenPlayerNames) };
          });
        const teamName = canonicalText(t.name).slice(0, 120).trimEnd();
        const name = unique(teamName || (teamIndex === 0 ? 'Team A' : 'Team B'), seenTeamNames);
        // A blank short is a blank scoreboard side; derive it the way
        // creation does (initials / first three letters).
        const words = name.split(' ').filter(Boolean);
        const derivedShort = words.length > 1
          ? words.slice(0, 3).map((w) => w[0]?.toUpperCase() ?? '').join('')
          : (words[0] ?? 'T').slice(0, 3).toUpperCase();
        return {
          name,
          short: canonicalText(t.short).slice(0, 12).trimEnd() || derivedShort,
          ...(sanitizeLogoUrl(t.logoUrl) ? { logoUrl: sanitizeLogoUrl(t.logoUrl) } : {}),
          players: players.length ? players : [{ id: newUid(), name: 'Player 1' }],
        };
      });
    })() as MatchSetup['teams'],
    rules: {
      ballsPerOver: intIn(r.ballsPerOver, 1, 12, DEFAULT_RULES.ballsPerOver),
      wideRuns: intIn(r.wideRuns, 0, 10, DEFAULT_RULES.wideRuns),
      noBallRuns: intIn(r.noBallRuns, 0, 10, DEFAULT_RULES.noBallRuns),
      freeHit: canonicalBool(r.freeHit) ?? DEFAULT_RULES.freeHit,
      lastManStands: canonicalBool(r.lastManStands) ?? DEFAULT_RULES.lastManStands,
    },
  };
  // A spaces-only title cleaned to '' and published a card/snapshot the
  // validators now refuse; name it after its teams, like creation does.
  if (!setup.title) setup.title = `${setup.teams[0].name} v ${setup.teams[1].name}`.slice(0, 200).trimEnd();
  const toss = m.setup.toss;
  const chose = typeof toss?.chose === 'string' ? canonicalEnum(toss.chose) : '';
  if (toss && (canonicalNumber(toss.winner) === 0 || canonicalNumber(toss.winner) === 1) && (chose === 'bat' || chose === 'bowl')) {
    setup.toss = { winner: canonicalNumber(toss.winner) as 0 | 1, chose: chose as 'bat' | 'bowl' };
  }
  if (Number.isInteger(canonicalNumber(m.setup.targetOverride)) &&
    canonicalNumber(m.setup.targetOverride) >= 1 && canonicalNumber(m.setup.targetOverride) <= 100_000) {
    setup.targetOverride = canonicalNumber(m.setup.targetOverride);
  }
  const dls = m.setup.dls;
  if (dls && Number.isInteger(canonicalNumber(dls.innings1Overs)) && canonicalNumber(dls.innings1Overs) >= 1 && canonicalNumber(dls.innings1Overs) <= 200 &&
    Number.isFinite(canonicalNumber(dls.team2Resource)) && canonicalNumber(dls.team2Resource) >= 0 && canonicalNumber(dls.team2Resource) <= 100) {
    setup.dls = { innings1Overs: canonicalNumber(dls.innings1Overs), team2Resource: canonicalNumber(dls.team2Resource) };
  }
  // A far-future stamp poisons every snapshot/card this match publishes:
  // viewers reject updatedAt/lastScoringAt past their clock-skew window,
  // and record() only ever moves updatedAt forward from it, so the match
  // could never go live again. Clamp to now (the honest latest it can be);
  // a future ball time is simply unknown, like a legacy record's.
  const now = Date.now();
  const stamp = (v: number): number => (v < 0 ? 0 : v > now + CLOCK_SKEW_MS ? now : v);
  const createdAt = stamp(canonicalStamp(m.createdAt)) || stamp(canonicalStamp(m.updatedAt)) || now;
  // A join secret is exactly the 10 unambiguous letters parseJoinCode
  // accepts; anything else stored a join code no helper could ever type.
  const rawSecret = typeof m.team?.secret === 'string' ? canonicalCode(m.team.secret) : '';
  const secret = /^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{10}$/.test(rawSecret) ? rawSecret : undefined;
  const ownerRole = typeof m.team?.ownerRole === 'string' ? canonicalEnum(m.team.ownerRole) : '';
  const team = secret && (ownerRole === 'both' || ownerRole === 'score')
    ? { secret, ownerRole: ownerRole as OwnerRole } : undefined;
  const out: StoredMatch = {
    setup,
    events: m.events.map((e) => cleanMatchEvent(e) ?? e),
    // A live code that is not 6 letters/digits names no topic a viewer can
    // open (and one carrying '/' or MQTT wildcards publishes onto topic
    // levels nobody subscribes to): mint a fresh code instead of a dead link.
    // With a join secret the code is half the join code, whose alphabet
    // excludes 0/1/I/L/O: a code carrying one (imported/damaged record)
    // made a join code parseJoinCode could never accept.
    liveCode: (team ? /^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{6}$/i : /^[A-Za-z0-9]{6}$/).test(canonicalId(m.liveCode))
      ? canonicalCode(m.liveCode) : newLiveCode(),
    // isUsable/snapshot both cap designId at 64: longer dropped the match.
    // Blank design/colour render as no design / invisible badge; heal to
    // the creation defaults (first design, slots' colours in new.tsx).
    designId: canonicalId(m.designId).slice(0, 64) || 'stadium',
    teamColours: [
      healColour(m.teamColours[0]).slice(0, 32) || '#D62828',
      healColour(m.teamColours[1]).slice(0, 32) || '#118AB2',
    ],
    createdAt,
    // A zero/negative updatedAt published a snapshot every viewer
    // rejected (updatedAt must be positive) until the next save.
    updatedAt: stamp(canonicalStamp(m.updatedAt)) || createdAt,
  };
  const times = Array.isArray(m.times)
    ? m.times.slice(0, m.events.length).map((t) => { const n = canonicalNumber(t); return Number.isFinite(n) && n >= 0 && n <= now + CLOCK_SKEW_MS ? n : 0; })
    : undefined;
  if (times?.length) out.times = times;
  const seenPieces = new Set<string>();
  const recordings = Array.isArray(m.recordings)
    ? m.recordings.flatMap((rec) => {
        // Same stamps noteRecording enforces: a negative/future start or
        // an end before its start poisoned highlights and the join plan.
        const path = str(rec?.path, 4096);
        const start = num(rec?.start);
        if (!path || start === undefined || start < 0 || start > now + CLOCK_SKEW_MS) return [];
        const rawEnd = rec.end === undefined ? undefined : num(rec.end);
        if (rec.end !== undefined && (rawEnd === undefined || rawEnd < start)) return [];
        const end = rawEnd === undefined ? undefined : Math.min(rawEnd, now + CLOCK_SKEW_MS);
        const piece = { path, start, ...(end !== undefined ? { end } : {}), ...(typeof rec.kind === 'string' && canonicalEnum(rec.kind) === 'clean' ? { kind: 'clean' as const } : {}) };
        // JSON, not a '|' join: a path containing '|' collided with a
        // different piece's key and that recording was dropped as a dupe.
        const key = JSON.stringify([path, start, end ?? null, piece.kind ?? null]);
        if (seenPieces.has(key)) return [];
        seenPieces.add(key);
        return [piece];
      }).slice(-500)
    : undefined;
  if (recordings?.length) out.recordings = recordings;
  const publicFlag = canonicalBool(m.public);
  if (publicFlag !== undefined) out.public = publicFlag;
  const venue = typeof m.venue === 'string' && canonicalText(m.venue) ? canonicalText(m.venue).slice(0, 120).trimEnd() : undefined;
  if (venue) out.venue = venue;
  const tournamentId = str(m.tournament?.id, 128);
  const tournamentName = str(m.tournament?.name, 200);
  if (tournamentId && tournamentName) out.tournament = { id: tournamentId, name: tournamentName };
  // Outside the snapshot's own day range the whole snapshot is rejected.
  // A zero/negative day or start stamp is not a real moment: kept, it
  // read as "started in 1970" everywhere (startMatch/toss skipped, the
  // card's last-scoring stamp 0 aged the match out of the Live list).
  const startedAt = num(m.startedAt);
  if (startedAt !== undefined && startedAt > 0) out.startedAt = stamp(startedAt);
  // A started match has left Future Events (startMatch/record drop the
  // plan): a damaged/imported record carrying both kept publishing its
  // planned day to viewers for the whole match. A time with no day is
  // likewise not a plan.
  const scheduledDay = num(m.scheduledDay);
  if (!out.startedAt && scheduledDay !== undefined && scheduledDay > 0 && scheduledDay <= 4_102_444_800_000) {
    out.scheduledDay = scheduledDay;
    const scheduledTime = typeof m.scheduledTime === 'string' ? canonicalTime(m.scheduledTime) : '';
    if (scheduledTime) out.scheduledTime = scheduledTime;
  }
  const watch = cleanWatchLinks(m.watch);
  if (watch[0] || watch[1]) out.watch = watch;
  const squads = Array.isArray(m.squads) && m.squads.length === 2 && m.squads.every((side) => Array.isArray(side))
    ? m.squads.map((side, i) => {
        const roster = new Set(setup.teams[i]?.players.map((pl) => pl.id));
        return [...new Set((side as unknown[]).filter((id): id is string => typeof id === 'string' && roster.has(canonicalId(id))).map((id) => canonicalId(id as string)))];
      }) as [string[], string[]]
    : undefined;
  if (squads) out.squads = squads;
  if (team) out.team = team;
  const session = (v: unknown, extra: string): Record<string, string> | undefined => {
    if (!v || typeof v !== 'object') return undefined;
    const o = v as Record<string, unknown>;
    const id = str(o.id, 256);
    const url = str(o.url, 4096);
    const watchUrl = str(o.watchUrl, 4096);
    if (!id || !url || !watchUrl) return undefined;
    const extraVal = str(o[extra], 256);
    return { id, url, watchUrl, ...(extraVal ? { [extra]: extraVal } : {}) };
  };
  const yt = session(m.liveSession?.yt, 'liveChatId');
  const fbRaw = session(m.liveSession?.fb, 'targetId');
  const fb = fbRaw?.targetId ? fbRaw : undefined;
  if (yt || fb) out.liveSession = { ...(yt ? { yt: yt as NonNullable<StoredMatch['liveSession']>['yt'] } : {}), ...(fb ? { fb: fb as NonNullable<StoredMatch['liveSession']>['fb'] } : {}) };
  return out;
}

export function loadMatches(): Promise<void> {
  if (loaded) return Promise.resolve();
  // Single-flight: two callers (the layout effect and the first queued
  // mutation) used to read twice, and the slower read could land after
  // the faster one had already let mutations run, overwriting them with
  // the stale disk copy.
  loadPromise ??= doLoadMatches().finally(() => {
    loadPromise = null;
  });
  return loadPromise;
}

async function doLoadMatches(): Promise<void> {
  // The index is only a list of ids. If it is damaged, the matches themselves are still there:
  // find every match record by its key instead of showing an empty list.
  let ids: string[];
  try {
    const parsed: unknown = parseJsonText((await AsyncStorage.getItem(INDEX_KEY)) ?? '[]');
    if (!Array.isArray(parsed)) throw new Error('index is not a list');
    ids = [...new Set(parsed.filter((x): x is string => typeof x === 'string').map((x) => canonicalId(x)).filter((x) => x.length > 0 && x.length <= 128))];
  } catch {
    ids = [];
  }
  // Union with a key scan, always: a crash between writing a record and
  // writing the index leaves a VALID index that simply lacks the new
  // match — scanning only a damaged index hid that match forever.
  try {
    const keys = await AsyncStorage.getAllKeys();
    const scanned = keys
      .filter((k) => k.startsWith('cwm:match:'))
      .map((k) => canonicalId(k.slice('cwm:match:'.length)))
      .filter((id) => id.length > 0 && id.length <= 128);
    ids = [...new Set([...ids, ...scanned])];
  } catch {
    // The index alone still loads what it lists.
  }
  // A record saved under a padded key ('cwm:match: m1 ') is the same match:
  // read the actual keys, heal to the trimmed key below, drop the padded one.
  let actualKeys = ids.map(keyFor);
  try {
    const all = await AsyncStorage.getAllKeys();
    actualKeys = [...new Set([...actualKeys, ...all.filter((k) => k.startsWith('cwm:match:') && ids.includes(canonicalId(k.slice('cwm:match:'.length))))])];
  } catch { /* trimmed keys alone */ }
  const entries = await AsyncStorage.multiGet(actualKeys);
  const recoveredMatches: StoredMatch[] = [];
  // Live codes already owned by a different match (memory or an earlier
  // record): two matches on one code publish over each other forever.
  const codeOwner = new Map([...matches.values()].map((m) => [m.liveCode, m.setup.id]));
  const seenKeyIds = new Set<string>();
  const staleKeys: string[] = [];
  for (const [key, raw] of entries) {
    if (!raw) continue;
    try {
      const m: unknown = parseJsonText(raw);
      // Legacy matches may carry a pasted remote logo URL: drop it on load so it is
      // never shown or published again (the match itself is untouched otherwise).
      if (isUsable(m)) {
        const usable = normalizeMatch(m);
        // The storage key is the record's identity: a record whose setup
        // id disagrees with its key collided with the match that id
        // belonged to, and deleting it left this key behind to resurrect.
        const keyId = canonicalId(key.slice('cwm:match:'.length));
        if (!keyId || seenKeyIds.has(keyId)) { if (key !== keyFor(keyId)) staleKeys.push(key); continue; }
        seenKeyIds.add(keyId);
        if (key !== keyFor(keyId)) staleKeys.push(key);
        if (usable.setup.id !== keyId) usable.setup = { ...usable.setup, id: keyId };
        const owner = codeOwner.get(usable.liveCode);
        if (owner && owner !== usable.setup.id) {
          let fresh = newLiveCode();
          while (codeOwner.has(fresh)) fresh = newLiveCode();
          usable.liveCode = fresh;
        }
        codeOwner.set(usable.liveCode, usable.setup.id);
        sanitizeSetupLogos(usable.setup);
        // A piece still open in the saved record was left by a dead process
        // (see recoverOpenPieces): close it now, or a finished match's
        // videos could never be deleted and its last moments never cut.
        const recovered = recoverOpenPieces(usable.recordings, Date.now());
        const changed =
          (recovered !== usable.recordings && usable.recordings?.some((r) => r.end == null)) ||
          usable.setup.id !== m.setup.id ||
          usable.liveCode !== m.liveCode ||
          usable.createdAt !== m.createdAt ||
          usable.updatedAt !== m.updatedAt ||
          JSON.stringify(usable.setup.teams.map((t) => t.players.map((pl) => pl.id))) !==
            JSON.stringify(m.setup.teams.map((t) => t.players.map((pl) => pl.id)));
        const loadedMatch = changed ? { ...usable, recordings: recovered } : usable;
        // A match created/scored while an earlier load was failing lives
        // only in memory and is newer than its disk copy: the recovery
        // load must not roll the score back.
        const memory = matches.get(usable.setup.id);
        if (!memory || loadedMatch.updatedAt >= memory.updatedAt) {
          matches.set(usable.setup.id, loadedMatch);
          if (changed) recoveredMatches.push(loadedMatch);
        }
      }
    } catch {
      // A damaged record is skipped rather than taking the whole list down.
    }
  }
  loaded = true;
  emit();
  // Persist recoveries only once every match is in: persistNow() also writes
  // the index from the matches held, so writing mid-load would truncate it.
  // A failed write (storage full — the very case recovery unblocks) keeps
  // the in-memory recovery and never fails the load.
  for (const m of recoveredMatches) {
    try {
      await persistNow(m);
    } catch {
      // persistRecord() already recorded the error for the scorer.
    }
  }
  // Padded duplicate keys would resurrect the match (with a reminted live
  // code) on the next load; the trimmed record above is the match now.
  for (const key of staleKeys) await AsyncStorage.removeItem(key).catch(() => undefined);
  if (staleKeys.length && !recoveredMatches.length) {
    for (const id of seenKeyIds) {
      const m = matches.get(canonicalId(id));
      if (m) await persistNow(m).catch(() => undefined);
    }
  }
  republishAfterLoad();
}

/**
 * Issue 40: owner app restart ke baad score dobara publish nahi hota
 * tha — viewers "waiting" par atke rehte jab tak agli ball na ho
 * (broker ka retained snapshot gaya ho to). Load ke baad har
 * unfinished, recent match ka snapshot fresh stamp ke sath dobara
 * jata hai. Finished matches nahi (unka final state retire ho chuka),
 * aur card ka lastScoringAt purana hi rehta hai, to abandoned match
 * Live list mein wapis nahi aata.
 */
function republishAfterLoad(): void {
  const recent = Date.now() - 30 * 24 * 3600_000;
  // Started matches only, newest few: each republish holds broker
  // sockets open, and a phone full of old fixtures must not open
  // dozens on every app start.
  const candidates = [...matches.values()]
    .filter((m) => m.updatedAt > recent && (m.startedAt || m.events.length > 0))
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, 10);
  for (const m of candidates) {
    try {
      if (stateOf(m).result) continue;
    } catch {
      continue;
    }
    broadcast(m, Math.max(Date.now(), m.updatedAt + 1));
  }
}

/** The match as stored right now (outside React). */
export function getMatch(id: string): StoredMatch | undefined {
  return matches.get(canonicalId(id));
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * The sorted list, cached on the matches map's identity: one sort per
 * store change however many screens ask, and a stable array identity
 * between changes so downstream memos keyed on it actually hold.
 * Callers must not mutate the returned array (filter/map first, as
 * every screen already does).
 */
let sortedCache: { map: Map<string, StoredMatch>; list: StoredMatch[] } | null = null;
function sortedMatches(): StoredMatch[] {
  if (sortedCache?.map !== matches) {
    sortedCache = { map: matches, list: [...matches.values()].sort((a, b) => b.updatedAt - a.updatedAt) };
  }
  return sortedCache.list;
}

export function useMatches(): StoredMatch[] {
  return useSyncExternalStore(subscribe, sortedMatches);
}

export function useMatch(id: string | undefined): StoredMatch | undefined {
  const cid = id ? canonicalId(id) : '';
  // The snapshot is this match's object itself: a ball in another match
  // wakes the subscriber, React compares the snapshot, and this screen
  // does not re-render.
  return useSyncExternalStore(subscribe, () => (cid ? matches.get(cid) : undefined));
}

const stateCache = new WeakMap<StoredMatch, MatchState>();

/** The match's state, worked out once per version of the match (lists ask for it often). */
export function stateOf(m: StoredMatch): MatchState {
  let st = stateCache.get(m);
  if (!st) {
    st = replay(m.setup, m.events);
    stateCache.set(m, st);
  }
  return st;
}

/**
 * The match's viewer highlights (item 93), computed once per stored version:
 * the moments list replays every event, and a snapshot is rebuilt on every
 * ball change, so the result is cached on the match object itself
 * (a save replaces the object, which naturally invalidates the cache).
 */
const highlightsCache = new WeakMap<StoredMatch, SnapshotHighlight[]>();
function highlightsOf(m: StoredMatch): SnapshotHighlight[] {
  let h = highlightsCache.get(m);
  if (!h) {
    h = snapshotHighlights({ setup: m.setup, events: m.events, times: m.times, recordings: m.recordings, watch: m.watch });
    highlightsCache.set(m, h);
  }
  return h;
}

/**
 * When scoring last happened in this match — the latest ball's scored time
 * (see live/staleness). Stamped on the snapshot and the public card so every
 * viewer ages an abandoned match out on scoring, never on republishes.
 */
export function lastScoringAtOf(m: StoredMatch): number {
  return matchLastScoringAt({ events: m.events, times: timesOf(m), startedAt: m.startedAt, createdAt: m.createdAt });
}

// Count alone cannot distinguish an edited ball or undo followed by replacement.
// Do not use updatedAt, since watch links and recording changes also advance it.
const revisions = new WeakMap<MatchEvent[], string>();
export function scoreRevision(events: MatchEvent[]): string {
  let revision = revisions.get(events);
  if (!revision) {
    revision = newUid();
    revisions.set(events, revision);
  }
  return revision;
}

function snapshot(m: StoredMatch, freshStamp?: number): LiveSnapshot {
  const watch = cleanWatchLinks(m.watch);
  return {
    v: 1,
    // Only gallery-picked local logos ever leave this phone: a legacy stored match
    // carrying a pasted remote URL must not publish it to viewers.
    setup: sanitizedSetup(m.setup),
    events: m.events,
    ...(m.team ? { scoreRevision: scoreRevision(m.events) } : {}),
    designId: m.designId,
    teamColours: m.teamColours,
    updatedAt: freshStamp ?? m.updatedAt,
    lastScoringAt: lastScoringAtOf(m),
    ...(m.team ? { helper: helperRoleFor(m.team.ownerRole) } : {}),
    ...(getLiveAngle(m.setup.id) ? { angle: getLiveAngle(m.setup.id) } : {}),
    ...(watch[0] || watch[1] ? { watch } : {}),
    // The planned day/time/venue travel with the snapshot (never with the scoring setup),
    // so a viewer who joins before the first ball sees when and where it starts. A match
    // is published on creation, so this is already live before scoring begins. Starting
    // clears the day/time on the stored match, so later snapshots stop carrying them.
    ...(m.scheduledDay != null ? { scheduledDay: m.scheduledDay } : {}),
    ...(m.scheduledTime ? { scheduledTime: m.scheduledTime } : {}),
    ...(m.venue ? { venue: m.venue } : {}),
    // Viewer highlights (item 93): the big moments with their YouTube
    // seconds, computed here — this phone is the only one holding the ball
    // times and the stream recordings the seconds are derived from.
    ...(highlightsOf(m).length ? { highlights: highlightsOf(m) } : {}),
  };
}

/** The match as it appears in everyone's public list. */
function cardFor(m: StoredMatch): PublicCard {
  const st = stateOf(m);
  const watch = cleanWatchLinks(m.watch);
  const inn = st.current;
  const team = (i: 0 | 1) => {
    // Issue 44: carry the followed team's stable code when this side
    // is a saved My Team (exactly one by name), so followers match by
    // identity — a same-named stranger team is not theirs, and a
    // rename keeps them. Ambiguous/no saved team: no code, name only.
    const saved = allTeams().filter((t) => teamKey(t.name) === teamKey(m.setup.teams[i].name));
    return {
      name: m.setup.teams[i].name, short: m.setup.teams[i].short, colour: m.teamColours[i],
      ...(saved.length === 1 ? { code: teamCodeFor(saved[0]) } : {}),
    };
  };
  return {
    v: 1,
    code: m.liveCode,
    title: m.setup.title,
    teams: [team(0), team(1)],
    overs: m.setup.overs,
    score: inn.order.length ? `${m.setup.teams[inn.batting].short} ${String(inn.runs)}/${String(inn.wickets)} (${oversText(inn.legalBalls, m.setup.rules.ballsPerOver)})` : '',
    ...(watch[0] || watch[1] ? { watch } : {}),
    // Monotonic with the match: saves inside one millisecond bump
    // m.updatedAt past the clock, and a card stamped plain Date.now()
    // then read as not-newer in the directory and was dropped.
    updatedAt: Math.max(Date.now(), m.updatedAt),
    lastScoringAt: lastScoringAtOf(m),
  };
}

/** Mirrors the match to its live link. Cheap to call on every change. */
function broadcast(m: StoredMatch, freshStamp?: number): void {
  let p = publishers.get(m.setup.id);
  if (!p) {
    p = new LivePublisher(m.liveCode);
    publishers.set(m.setup.id, p);
    // A publisher still flushing a finished match's final state is superseded: the fresh
    // publisher sends the newer state, so discard the stale queue rather than re-sending it
    // over the top after the newer snapshot (retained messages have no newest-wins).
    retiring.get(m.setup.id)?.close();
    retiring.delete(m.setup.id);
  }
  const finished = stateOf(m).result !== null;
  // Delta protocol: a ball goes as a small delta, but the final state
  // always goes as the full snapshot every viewer (1.0.63 included)
  // ends on. Over-end, heartbeat and big changes force full inside
  // the publisher itself.
  p.publish(snapshot(m, freshStamp), finished ? { full: true } : undefined);
  setPublishError(p.lastPublishOk ? null : (p.publishError ?? null));
  // In the public list while it is being played; out of it once there is a result.
  if (m.public) p.card(finished ? null : cardFor(m));
  if (finished) {
    // The final snapshot and card removal are already queued, and no more balls can come —
    // so stop holding the two MQTT sockets open forever for a finished match. A later save
    // (e.g. an edit) simply creates a fresh publisher. Not close(): that discards the
    // queue, so an offline finish's final snapshot and card removal would never go out —
    // closeAfterFlush() waits for a connection (or a short grace timeout) and then closes.
    p.closeAfterFlush();
    publishers.delete(m.setup.id);
    retiring.set(m.setup.id, p);
  }
}

function save(m: StoredMatch): void {
  matches.set(m.setup.id, m);
  emit();
  broadcast(m);
  // Background, latest-wins (see schedulePersist): the ball is on screen
  // and mirrored live now, the write starts this same tick, and the
  // next mutation does not wait for storage. A failed write still
  // reaches the scorer through the persist-error state, exactly as
  // when save() awaited it.
  schedulePersist(m);
}

/** The saved team (My Teams) a match side belongs to — teams are keyed by name there. */
function savedTeamFor(name: string) {
  return allTeams().find((t) => teamKey(t.name) === teamKey(name));
}

/**
 * Roster inheritance at creation: a side that arrives carrying no players of its
 * own — a tournament fixture's generated "Player 1..N", a wizard side whose team
 * was typed but never picked from My Teams — takes the saved team's players when
 * My Teams holds a team of that name with players. A side carrying real names
 * keeps them untouched (see inheritedPlayers in engine/roster). Every creation
 * path goes through createMatch, so the inheritance lives here, once.
 */
function withInheritedRosters(setup: MatchSetup): MatchSetup {
  if (allTeams().length === 0) return setup;
  let changed = false;
  const teams = setup.teams.map((t) => {
    const inherited = inheritedPlayers(t.players, savedTeamFor(t.name));
    if (!inherited) return t;
    changed = true;
    return { ...t, players: inherited.map((name) => ({ id: newUid(), name })) };
  }) as MatchSetup['teams'];
  return changed ? { ...setup, teams } : setup;
}

export async function createMatch(
  setup: MatchSetup,
  look: { designId: string; teamColours: [string, string]; public?: boolean; venue?: string; scheduledDay?: number; scheduledTime?: string; tournament?: { id: string; name: string } },
): Promise<StoredMatch> {
  return enqueue(async () => {
    const now = Date.now();
    // Defence in depth: the new-match flow only ever sets gallery-picked local logos,
    // but nothing else may smuggle a remote URL into a stored match either.
    const { venue, scheduledDay, scheduledTime, tournament, ...rest } = look;
    const takenCodes = new Set([...matches.values()].map((x) => x.liveCode));
    let liveCode = newLiveCode();
    while (takenCodes.has(liveCode)) liveCode = newLiveCode();
    const raw: StoredMatch = {
      setup: sanitizedSetup(withInheritedRosters(setup)),
      events: [],
      liveCode,
      ...rest,
      ...(venue ? { venue } : {}),
      ...(tournament ? { tournament } : {}),
      ...(scheduledDay != null ? { scheduledDay } : {}),
      ...(scheduledTime ? { scheduledTime } : {}),
      createdAt: now,
      updatedAt: now,
    };
    // Heal at creation like load does: an over-long title/name, a >30
    // roster or duplicate player ids from any creation path otherwise
    // published a snapshot viewers reject until the next app restart.
    const m = normalizeMatch(raw);
    // A setup id already on this phone (a double-tap, a reused fixture
    // setup) must never overwrite that match's score/recordings: the new
    // match gets a fresh id and the caller reads it off the result.
    if (!canonicalId(m.setup.id) || m.setup.id.length > 128 || matches.has(canonicalId(m.setup.id))) {
      let fresh = newUid();
      while (matches.has(fresh)) fresh = newUid();
      m.setup = { ...m.setup, id: fresh };
    }
    sanitizeSetupLogos(m.setup);
    save(m);
    return m;
  });
}

/**
 * Starts a match: stamps it started now and drops its planned day/time — a started
 * match leaves Future Events, counts as live, and its day is the day it started,
 * whatever day it was created for. Safe to call on a match already started.
 */
export async function startMatch(id: string): Promise<void> {
  return enqueue(async () => {
    const m = matches.get(canonicalId(id));
    if (!m || m.startedAt != null) return;
    const next: StoredMatch = { ...m, startedAt: Date.now(), updatedAt: Math.max(Date.now(), m.updatedAt + 1) };
    delete next.scheduledDay;
    delete next.scheduledTime;
    save(next);
  });
}

async function recordEvent(m: StoredMatch, rawEvent: MatchEvent): Promise<string | null> {
  // Store only the known fields, like the remote path: a malformed local
  // event persisted as sent poisoned every snapshot and the reload.
  const event = cleanMatchEvent(rawEvent);
  if (!event) return 'That ball could not be read.';
  if (m.events.length >= 10_000) return 'This match has too many balls recorded.';
  const problem = problemWith(stateOf(m), event);
  if (problem) return problem;
  // The first ball starts the match, however it was opened: stamp it started and
  // drop any planned day, so it leaves Future Events at the same moment.
  const first = m.events.length === 0 && m.startedAt == null;
  const base: StoredMatch = first ? { ...m, startedAt: Date.now() } : m;
  if (first) {
    delete base.scheduledDay;
    delete base.scheduledTime;
  }
  // Updated time must always move forward, so viewers never take an older score for newer.
  save({ ...base, events: [...m.events, event], times: [...timesOf(m), Date.now()], updatedAt: Math.max(Date.now(), m.updatedAt + 1) });
  return null;
}

/** Adds an event if the rules allow it; returns the reason if not. */
export async function record(id: string, event: MatchEvent): Promise<string | null> {
  return enqueue(async () => {
    const m = matches.get(canonicalId(id));
    if (!m) return 'Match not found.';
    return recordEvent(m, event);
  });
}

/**
 * A remote helper's ball, taken only if the event count is still `base`
 * when this write runs inside the queue. Checking `base` before queueing
 * (as applyCommand also does, for a fast refusal) was not enough: two
 * commands arriving in one MQTT drain both read the old count before
 * either queued write ran, both passed, and the same ball was recorded
 * twice — the exact stacking `base` exists to prevent.
 */
export async function recordIfBase(id: string, event: MatchEvent, base: number, revision?: string): Promise<string | null> {
  return enqueue(async () => {
    const m = matches.get(canonicalId(id));
    if (!m) return 'Match not found.';
    if (m.events.length !== base || (revision !== undefined && revision !== scoreRevision(m.events))) return STALE_SCORE_MESSAGE;
    return recordEvent(m, event);
  });
}

async function undoEvent(m: StoredMatch): Promise<void> {
  save({ ...m, events: m.events.slice(0, -1), times: timesOf(m).slice(0, -1), updatedAt: Math.max(Date.now(), m.updatedAt + 1) });
}

export async function undo(id: string): Promise<void> {
  return enqueue(async () => {
    const m = matches.get(canonicalId(id));
    if (!m || m.events.length === 0) return;
    await undoEvent(m);
  });
}

/** A remote helper's undo, with the same in-queue `base` check as recordIfBase. */
export async function undoIfBase(id: string, base: number, revision?: string): Promise<string | null> {
  return enqueue(async () => {
    const m = matches.get(canonicalId(id));
    if (!m) return 'Match not found.';
    if (m.events.length !== base || (revision !== undefined && revision !== scoreRevision(m.events))) return STALE_SCORE_MESSAGE;
    if (m.events.length === 0) return 'There is no ball to undo.';
    await undoEvent(m);
    return null;
  });
}

/**
 * Records the toss on a match: who won it, what they chose, and — from the two —
 * who bats first. Only the first recording counts; a toss already on the setup
 * (or a match that has vanished) is left exactly as it is.
 */
export async function recordToss(id: string, toss: Toss): Promise<void> {
  return enqueue(async () => {
    const m = matches.get(canonicalId(id));
    if (!m || m.setup.toss) return;
    const chose = typeof toss?.chose === 'string' ? canonicalEnum(toss.chose) : '';
    if ((toss?.winner !== 0 && toss?.winner !== 1) || (chose !== 'bat' && chose !== 'bowl')) return;
    const cleanToss: Toss = { winner: toss.winner, chose: chose as Toss['chose'] };
    const setup: MatchSetup = { ...m.setup, toss: cleanToss, battingFirst: battingFirstAfter(cleanToss) };
    save({ ...m, setup, updatedAt: Math.max(Date.now(), m.updatedAt + 1) });
  });
}

export async function updateLook(id: string, look: Partial<Pick<StoredMatch, 'designId' | 'teamColours'>>): Promise<void> {
  return enqueue(async () => {
    const m = matches.get(canonicalId(id));
    if (!m) return;
    // Same bounds normalizeMatch heals on reload: an over-long design id
    // or colour poisoned every snapshot until the next restart.
    const clean: Partial<Pick<StoredMatch, 'designId' | 'teamColours'>> = {};
    if (typeof look.designId === 'string') clean.designId = canonicalId(look.designId).slice(0, 64) || 'stadium';
    if (Array.isArray(look.teamColours) && look.teamColours.length === 2 && look.teamColours.every((c) => typeof c === 'string')) {
      clean.teamColours = [
        healColour(look.teamColours[0]).slice(0, 32) || '#D62828',
        healColour(look.teamColours[1]).slice(0, 32) || '#118AB2',
      ];
    }
    save({ ...m, ...clean, updatedAt: Math.max(Date.now(), m.updatedAt + 1) });
  });
}

/**
 * The first problem in a whole run of events (each checked against the state before it), or null
 * when every one is allowed. One replay pass: each step's state checks the next event.
 */
export { sequenceProblem } from '@/engine/editBall';

/**
 * Replaces one recorded event (a ball fixed after the fact), or removes it when `next` is null.
 * Every later ball is checked again; if the change would make any of them wrong, nothing changes
 * and the reason is returned.
 */
export async function editEvent(id: string, index: number, next: MatchEvent | null): Promise<string | null> {
  return enqueue(async () => {
    const m = matches.get(canonicalId(id));
    if (!m) return 'Match not found.';
    if (index < 0 || index >= m.events.length) return 'Ball not found.';
    const target = m.events[index];
    if (!target || target.type !== 'ball') return 'Only a ball can be changed here.';
    // The pure editor (engine/editBall) makes the dependent batter-event
    // adjustments a wicket change needs, then revalidates the whole match.
    const r = editedEvents(m.setup, m.events, index, next as Extract<MatchEvent, { type: 'ball' }> | null);
    if ('error' in r) return `This change is not possible: ${r.error}`;
    const times = timesOf(m);
    for (const i of [...r.removed].sort((a, b) => b - a)) times.splice(i, 1);
    if (r.insertedAt != null) times.splice(r.insertedAt, 0, timesOf(m)[index] ?? 0);
    save({ ...m, events: r.events, times, updatedAt: Math.max(Date.now(), m.updatedAt + 1) });
    return null;
  });
}

/** Changes the overs of a match already started; never fewer than are already bowled. */
export async function setOvers(id: string, overs: number): Promise<string | null> {
  return enqueue(async () => {
    const m = matches.get(canonicalId(id));
    if (!m) return 'Match not found.';
    if (!Number.isInteger(overs) || overs < 1 || overs > 100) return 'Overs must be 1 to 100.';
    const setup = { ...m.setup, overs };
    const bpo = setup.rules.ballsPerOver;
    const st = stateOf(m);
    // Each innings is checked against its OWN quota: a completed first innings
    // keeps the overs it was played under (the current setup, or the recorded
    // rain allocation), an unfinished one takes the new figure like the chase.
    const quotaFor = (idx: number) => (idx === 0 ? (m.setup.dls?.innings1Overs ?? (st.innings[0]?.closed ? m.setup.overs : overs)) : overs);
    const most = Math.max(0, ...st.innings.map((inn, idx) => (inn.legalBalls > quotaFor(idx) * bpo ? inn.legalBalls : 0)));
    if (most > 0) return `${String(Math.ceil(most / bpo))} overs are already bowled. It cannot be less.`;
    // Rain revision: changing the overs once the first innings is complete
    // makes the chase a different length from the innings it chases, so the
    // target is revised by the simplified par-score model (src/engine/dls.ts —
    // a guide, not official DLS). A change during the first innings cuts both
    // sides equally and needs no revision; giving overs back returns resource
    // the same way, and a chase made whole again loses its revision entirely.
    let nextSetup = setup;
    const first = st.innings[0];
    if (first?.closed && !st.result && overs !== m.setup.overs) {
      const outcome = applyCut({
        firstRuns: first.runs,
        fromOvers: m.setup.overs,
        toOvers: overs,
        ballsBowled: st.innings[1]?.legalBalls ?? 0,
        wicketsLost: st.innings[1]?.wickets ?? 0,
        ballsPerOver: bpo,
        ...(m.setup.dls ? { prior: m.setup.dls } : {}),
      });
      nextSetup =
        outcome.team2Resource >= 100
          ? { ...setup, targetOverride: undefined, dls: undefined }
          : {
              ...setup,
              targetOverride: outcome.target,
              dls: { innings1Overs: m.setup.dls?.innings1Overs ?? m.setup.overs, team2Resource: outcome.team2Resource },
            };
    }
    const problem = sequenceProblem(nextSetup, m.events);
    if (problem) return `Overs not changed: ${problem}`;
    save({ ...m, setup: nextSetup, updatedAt: Math.max(Date.now(), m.updatedAt + 1) });
    return null;
  });
}

/** A recording of the match started (or stopped) on this phone. */
export async function noteRecording(id: string, path: string, at: number, state: 'started' | 'stopped'): Promise<void> {
  return enqueue(async () => {
    const m = matches.get(canonicalId(id));
    path = typeof path === 'string' ? canonicalTrim(path) : path;
    if (!m || typeof path !== 'string' || !path || path.length > 4096) return;
    if (typeof at !== 'number' || !Number.isFinite(at) || at < 0 || at > Date.now() + CLOCK_SKEW_MS) return;
    state = (typeof state === 'string' ? canonicalEnum(state) : state) as typeof state;
    if (state !== 'started' && state !== 'stopped') return;
    const now = m.recordings ?? [];
    if (state === 'started' && now.some((x) => x.path === path && x.end == null)) return;
    // One recording runs at a time: a new piece can only start once the last
    // one closed. If its 'stopped' never arrived (the camera screen went away
    // first), close it here at the new piece's start — or its moments could
    // never be cut, and every highlights attempt would point the cutter at a
    // file that may not even be finished. (This also closes any legacy
    // dual-recording piece left open by an older app version.)
    // 'stopped' stamps only the LAST piece for that path (the open one,
    // or the one closeOpenRecordings just stamped — the native exact end
    // still wins): stamping every piece rewrote an earlier closed
    // piece's end when a recorder reused its file name. Ends never
    // precede their start, and
    // the list honours the 500-piece reload cap (newest kept).
    const lastMatch = now.map((x) => x.path).lastIndexOf(path);
    const list = (
      state === 'started'
        ? [...now.map((x) => (x.end == null ? { ...x, end: Math.max(x.start, at) } : x)), { path, start: at }]
        : now.map((x, i) => (i === lastMatch ? { ...x, end: Math.max(x.start, at) } : x))
    ).slice(-500);
    save({ ...m, recordings: list, updatedAt: Math.max(Date.now(), m.updatedAt + 1) });
  });
}

/**
 * The camera screen went away: close any piece still open at `at`. The recorder is stopping
 * around now, so the piece's true end is about now — and the native 'stopped' event, if it
 * still arrives, stamps the exact time over this. Without this, a 'stopped' lost while the
 * view was being destroyed left the piece open forever: the cutter kept failing on it, hours
 * later, long after the camera was closed.
 */
export async function closeOpenRecordings(id: string, at: number): Promise<void> {
  return enqueue(async () => {
    const m = matches.get(canonicalId(id));
    if (!m) return;
    if (typeof at !== 'number' || !Number.isFinite(at) || at < 0) return;
    const now = m.recordings ?? [];
    if (!now.some((x) => x.end == null)) return;
    save({ ...m, recordings: now.map((x) => (x.end == null ? { ...x, end: Math.max(x.start, at) } : x)), updatedAt: Math.max(Date.now(), m.updatedAt + 1) });
  });
}

/**
 * A recording piece closed with no usable file (missing/empty on disk): forget
 * it, so its moments are never counted as recorded and highlights never point
 * the cutter at a file that is not there.
 */
export async function forgetRecording(id: string, path: string): Promise<void> {
  return enqueue(async () => {
    const m = matches.get(canonicalId(id));
    path = typeof path === 'string' ? canonicalTrim(path) : path;
    if (!m || !path) return;
    const now = m.recordings ?? [];
    if (!now.some((x) => x.path === path)) return;
    save({ ...m, recordings: now.filter((x) => x.path !== path), updatedAt: Math.max(Date.now(), m.updatedAt + 1) });
  });
}

/** Turns a second phone on (with this phone's part) or off for a match. */
export async function setTeam(id: string, team: StoredMatch['team'] | null): Promise<void> {
  id = canonicalId(id);
  return enqueue(async () => {
    const m = matches.get(id);
    if (!m) return;
    const next: StoredMatch = { ...m, updatedAt: Math.max(Date.now(), m.updatedAt + 1) };
    const secret = typeof team?.secret === 'string' ? canonicalCode(team.secret) : '';
    const ownerRole = typeof team?.ownerRole === 'string' ? canonicalEnum(team.ownerRole) : '';
    if (team && /^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{10}$/.test(secret) &&
      (ownerRole === 'both' || ownerRole === 'score')) {
      next.team = { secret, ownerRole: ownerRole as OwnerRole };
      if (!/^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{6}$/.test(m.liveCode)) {
        // The stored code is outside the join alphabet (see normalizeMatch):
        // mint one a helper can type, and retire the old code's publisher
        // so nothing keeps publishing under it.
        const taken = new Set([...matches.values()].map((x) => x.liveCode));
        let fresh = newLiveCode();
        while (taken.has(fresh)) fresh = newLiveCode();
        next.liveCode = fresh;
        const old = publishers.get(id);
        publishers.delete(id);
        retiring.get(id)?.close();
        retiring.delete(id);
        // A finished match's publisher already retired (or the app
        // restarted): with no publisher in hand the old code's retained
        // snapshot/card were never cleared and stayed viewable forever.
        const clearing = old ?? new LivePublisher(m.liveCode);
        clearing.card(null);
        clearing.clearState();
        clearing.closeAfterFlush();
      }
    } else if (team) return; // a malformed join state is dropped on reload; never store it
    else delete next.team;
    save(next);
  });
}

/**
 * Picks a side's playing squad for the day (the team sheet). Any count is
 * allowed — there is no XI check anywhere, by the captain's ruling. Ids that
 * are not in the side's roster are dropped, so a stale pick cannot haunt the
 * sheet after a roster edit.
 */
export async function setSquad(id: string, side: 0 | 1, playerIds: string[]): Promise<void> {
  return enqueue(async () => {
    const m = matches.get(canonicalId(id));
    if (!m) return;
    const roster = new Set(m.setup.teams[side].players.map((p) => p.id));
    const clean = [...new Set(playerIds.map((p) => (typeof p === 'string' ? canonicalId(p) : p)).filter((p) => roster.has(p)))];
    const squads: [string[], string[]] = m.squads ? [[...m.squads[0]], [...m.squads[1]]] : [m.setup.teams[0].players.map(p=>p.id),m.setup.teams[1].players.map(p=>p.id)];
    squads[side] = clean;
    save({ ...m, squads, updatedAt: Math.max(Date.now(), m.updatedAt + 1) });
  });
}

/** For code outside React that follows the matches (the owner's helper link). */
export function subscribeMatches(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function allMatches(): StoredMatch[] {
  return [...matches.values()];
}

/**
 * Adds already-validated matches from a backup. Unlike save(), this does not broadcast:
 * an imported match must not go live or open MQTT publishers just because it was restored.
 * Callers must validate with isUsable() first; records already here are never overwritten.
 */
export async function importStoredMatches(records: StoredMatch[]): Promise<number> {
  // Through the write queue like every other mutation: importing beside an
  // in-flight save let the two persists interleave their index writes, and
  // the loser's index silently dropped the winner's match from the list.
  return enqueue(async () => {
  let imported = 0;
  const takenCodes = new Set([...matches.values()].map((x) => x.liveCode));
  for (const record of records) {
    if (matches.has(canonicalId(record.setup.id))) continue;
    const m = normalizeMatch(record);
    if (matches.has(canonicalId(m.setup.id))) continue;
    // A backup merged from another phone can carry a live code already
    // in use here: the imported match gets a fresh one rather than
    // publishing over the existing match's topic.
    if (takenCodes.has(m.liveCode)) {
      let fresh = newLiveCode();
      while (takenCodes.has(fresh)) fresh = newLiveCode();
      m.liveCode = fresh;
    }
    takenCodes.add(m.liveCode);
    // A backup made by an older build may carry a pasted remote logo URL.
    sanitizeSetupLogos(m.setup);
    matches.set(m.setup.id, m);
    emit();
    try {
      await persistNow(m);
      imported += 1;
    } catch {
      // One record that cannot be written must not abort the rest of the
      // restore (or be counted as imported): drop it back out.
      matches.delete(m.setup.id);
      emit();
    }
  }
  return imported;
  });
}

/** Where the match is live on video now (or empty when the live ends); goes to viewers too. */
export async function setWatch(id: string, watch: [string, string]): Promise<void> {
  return enqueue(async () => {
    const m = matches.get(canonicalId(id));
    const clean = cleanWatchLinks(watch);
    if (!m || (m.watch?.[0] === clean[0] && m.watch?.[1] === clean[1])) return;
    save({ ...m, watch: clean, updatedAt: Math.max(Date.now(), m.updatedAt + 1) });
  });
}

/** Saves or clears the active YouTube/Facebook broadcast session for resuming on the same link. */
export async function setLiveSession(id: string, liveSession: StoredMatch['liveSession'] | null): Promise<void> {
  return enqueue(async () => {
    const m = matches.get(canonicalId(id));
    if (!m) return;
    const next: StoredMatch = { ...m, updatedAt: Math.max(Date.now(), m.updatedAt + 1) };
    // Same rebuild normalizeMatch applies on reload: a malformed session
    // stored as sent crashed resume before any reload could heal it, and
    // extra fields (a token) must never ride into storage.
    const cleaned = liveSession ? normalizeMatch({ ...m, liveSession }).liveSession : undefined;
    if (cleaned) next.liveSession = cleaned;
    else delete next.liveSession;
    save(next);
  });
}

export async function deleteMatch(id: string): Promise<void> {
  id = canonicalId(id);
  // Through the write queue like every other mutation: deleting beside an
  // in-flight save (a remote ball landing as the owner deletes) let the
  // save's persist rewrite the record/index after the delete removed them
  // — an orphan record whose files were already deleted, resurrecting if
  // the index was ever rebuilt. Queued mutations after the delete read
  // fresh state and no-op on the missing match.
  return enqueue(async () => {
  // The live code is needed to clear the broker after the record is gone — and the
  // publisher is in-memory only: a finished match (broadcast already retired it) or any
  // match after an app restart has no publisher left, so one is created just for the clear.
  const victim = matches.get(id);
  const liveCode = victim?.liveCode;
  matches.delete(id);
  // Clear both retained copies before closing: the public card and the live snapshot itself.
  // Clearing only the card left a deleted match's whole scoreboard viewable by its live code.
  let p = publishers.get(id);
  if (!p && liveCode) p = new LivePublisher(liveCode);
  // A publisher still flushing a finished match's final state is superseded by the delete:
  // its stale snapshot must not be re-sent after the clears.
  retiring.get(id)?.close();
  retiring.delete(id);
  p?.card(null);
  p?.clearState();
  // Not close(): that discards the queue, so an offline delete's clears would never go out.
  // closeAfterFlush() waits for a connection (or a short grace timeout) and then closes.
  p?.closeAfterFlush();
  publishers.delete(id);
  emit();
  // Both storage writes are attempted even if the first fails, and a
  // failure no longer throws past the file cleanup below: the old order
  // left the recording files on disk AND (when the record removal was
  // the one that failed) resurrected the match on the next launch with
  // no warning shown. Either write landing keeps it out of the list;
  // both failing is reported like any other persist failure. The
  // removal runs as a persist job (scheduleDeleteStorage): a queued
  // background save of the victim is dropped, an in-flight one lands
  // first and is then removed — never rewritten after the delete.
  await scheduleDeleteStorage(id).catch(() => undefined);
  // The recording files go with the record. Leaving them behind filled phones with
  // gigabytes of video for matches that no longer exist (the 60 GB phone). Best-effort
  // per file, and only files under this app's own directories are touched. Any joined
  // whole-match video the Videos screen cached for it goes too.
  if (victim) {
    // A file another match still points at (an imported duplicate booking
    // sharing the piece) is that match's video too: deleting it here left
    // the survivor with recordings of a file that no longer exists.
    const stillUsed = new Set([...matches.values()].flatMap((x) => recordingPaths(x)));
    await deleteVideoFiles(recordingPaths(victim).filter((path) => !stillUsed.has(path)));
    await deleteJoinedVideos(id);
  }
  });
}

/**
 * Deletes a match's recording files and forgets the recordings; the match itself —
 * scorecard, result, everything that was scored — stays exactly as it is. Highlights
 * and replays for it then behave like a match that was never recorded (every reader
 * already works from `recordings ?? []`). The Settings storage screen's way of
 * freeing space without losing a single score.
 */
export type ClearRecordingsResult = 'deleted' | 'blocked' | 'partial';

export async function clearMatchRecordings(id: string): Promise<ClearRecordingsResult> {
  return enqueue(async () => {
    const m = matches.get(canonicalId(id));
    if (!m || !(m.recordings?.length)) return 'blocked';
    // Re-checked here, inside the queue, not only where the button was
    // drawn: a recording piece that opened (or a ball that started the
    // match) after the confirm dialog appeared must not have its file
    // deleted from under the recorder by a stale tap.
    if (videosBlocked(m, !!stateOf(m).result)) return 'blocked';
    const stillUsed = new Set(
      [...matches.values()].filter((x) => x.setup.id !== canonicalId(id)).flatMap((x) => recordingPaths(x)),
    );
    const remaining = await deleteVideoFiles(recordingPaths(m).filter((path) => !stillUsed.has(path)));
    await deleteJoinedVideos(canonicalId(id));
    // Issue 38: files that could not be deleted stay BOOKED, so the
    // Videos screen keeps showing them (and their size) instead of
    // claiming "deleted completely" over gigabytes still on disk.
    const remainingSet = new Set(remaining);
    const kept = (m.recordings ?? []).filter((r) => recordingPaths({ ...m, recordings: [r] }).some((path) => remainingSet.has(path) || stillUsed.has(path)));
    save({ ...m, recordings: kept, updatedAt: Math.max(Date.now(), m.updatedAt + 1) });
    return remaining.length ? 'partial' : 'deleted';
  });
}

/**
 * Fix a name or add a late player during a match. Ids never change, so every ball already
 * recorded stays with the right person; a player cannot be removed once added.
 */
export async function updatePlayers(id: string, team: 0 | 1, players: { id: string | null; name: string }[]): Promise<string | null> {
  return enqueue(async () => {
    const m = matches.get(canonicalId(id));
    if (!m) return 'Match not found.';
    // Cap like normalizeMatch does on reload: a >120-char name (or a
    // >30 roster below) poisoned every published snapshot until restart,
    // when the reload silently truncated/dropped players instead.
    const cleaned = players
      .map((p) => ({ id: typeof p.id === 'string' && canonicalId(p.id) ? canonicalId(p.id) : null, name: canonicalText(p.name).slice(0, 120).trimEnd() }))
      .filter((p) => p.name || p.id);
    if (cleaned.length > 30) return 'A team can have at most 30 players here.';
    // Duplicate/blank/over-long ids: the snapshot validator rejects the
    // whole match over them, and a blank id vanished it on reload.
    const givenIds = cleaned.map((p) => p.id).filter((x): x is string => x !== null);
    if (givenIds.some((x) => x.length > 128) || new Set(givenIds).size !== givenIds.length) return 'A player could not be read. Try again.';
    if (cleaned.some((p) => !p.name)) return 'Every player needs a name.';
    const lower = cleaned.map((p) => nameKeyOf(p.name));
    if (new Set(lower).size !== lower.length) return 'Two players have the same name.';
    const otherIds = new Set(m.setup.teams[team === 0 ? 1 : 0].players.map((p) => p.id));
    if (givenIds.some((x) => otherIds.has(x))) return 'A player could not be read. Try again.';
    const existing = m.setup.teams[team].players;
    if (existing.some((e) => !cleaned.find((p) => p.id === e.id))) return 'A player cannot be removed.';
    const next = cleaned.map((p) => ({ id: p.id ?? newUid(), name: p.name }));
    const problem = rosterChangeProblem(m.setup, m.events, team, next);
    if (problem) return problem;
    const teams = [...m.setup.teams] as typeof m.setup.teams;
    teams[team] = { ...teams[team], players: next };
    save({ ...m, setup: { ...m.setup, teams }, updatedAt: Math.max(Date.now(), m.updatedAt + 1) });
    return null;
  });
}

/**
 * Heals a side that still shows only the generated "Player 1..N" placeholders —
 * a match made before roster inheritance, typically from a tournament fixture —
 * by pulling in the saved team's players. Eligibility is decided fresh inside
 * the queue (see backfillPlan in engine/roster): only an untouched placeholder
 * side with a same-named saved team that has players is filled in, and a name
 * anyone typed is never overwritten. With no balls recorded the list is swapped
 * outright; with balls recorded the ids stay and only names change, under the
 * same roster-change guard as a manual edit. Returns whether anything changed.
 */
export async function backfillPlayers(id: string, team: 0 | 1): Promise<boolean> {
  return enqueue(async () => {
    const m = matches.get(canonicalId(id));
    if (!m) return false;
    const plan = backfillPlan(m.setup.teams[team].players, m.events.length > 0, savedTeamFor(m.setup.teams[team].name));
    if (!plan) return false;
    const teams = [...m.setup.teams] as MatchSetup['teams'];
    if (plan.kind === 'replace') {
      // Same roster/name caps the snapshot validator enforces: a saved
      // team can hold 200 players, and backfilling them all published a
      // snapshot every viewer rejected until the next restart.
      teams[team] = { ...teams[team], players: plan.players.slice(0, 30).map((name) => ({ id: newUid(), name: canonicalText(name).slice(0, 120).trimEnd() })) };
    } else {
      const next = plan.players.slice(0, 30).map((p) => ({ id: p.id ?? newUid(), name: canonicalText(p.name).slice(0, 120).trimEnd() }));
      if (rosterChangeProblem(m.setup, m.events, team, next)) return false;
      teams[team] = { ...teams[team], players: next };
    }
    save({ ...m, setup: { ...m.setup, teams }, updatedAt: Math.max(Date.now(), m.updatedAt + 1) });
    return true;
  });
}
