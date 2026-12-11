import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSyncExternalStore } from 'react';
import { applyCut } from '@/engine/dls';
import { editedEvents, sequenceProblem } from '@/engine/editBall';
import { oversText, problemWith, replay } from '@/engine/replay';
import { backfillPlan, inheritedPlayers, rosterChangeProblem } from '@/engine/roster';
import { battingFirstAfter } from '@/engine/summary';
import type { MatchEvent, MatchSetup, MatchState, Toss } from '@/engine/types';
import { LivePublisher, newLiveCode, type LiveSnapshot, type PollSnapshot, type PublicCard, type SnapshotHighlight } from '@/live/sync';
import { matchLastScoringAt } from '@/live/staleness';
import { snapshotHighlights } from '@/live/highlightLinks';
import { applyVote as applyPollVote, clearPoll, getPollSnapshot, PollVoteListener, subscribePollChanges } from '@/live/poll';
import { getLiveAngle } from '@/live/cameraAngles';
import { newUid } from '@/live/random';
import { helperRoleFor, type OwnerRole } from '@/team/protocol';
import { allTeams, teamKey } from '@/team/teams';
import { sanitizeSetupLogos, sanitizedSetup } from '@/team/teamLogo';
import type { Recording } from '@/engine/clips';
import { recordingPaths } from '@/engine/storage';
import { deleteJoinedVideos, deleteVideoFiles } from './videoFiles';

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
  /**
   * The current viewer poll, only on a helper phone's rebuilt copy of the match (from
   * its live snapshot — see useHelper). The owner's own record never carries it: on
   * the owner's phone the poll lives in live/poll's host store, not with the match.
   */
  poll?: PollSnapshot;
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
 * Writes are serialised through one queue (see `enqueue` below): two fast record() calls must
 * never read the same stale state and lose a ball. Every mutation runs inside the queue and
 * reads the match fresh at execution time, not when the caller invoked it.
 */
let writeQueue: Promise<void> = Promise.resolve();

/** Runs `work` after every earlier queued write has finished; a failure never blocks the queue. */
function enqueue<T>(work: () => Promise<T>): Promise<T> {
  const run = writeQueue.then(work);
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

function emit(): void {
  matches = new Map(matches); // new identity so subscribers re-render
  for (const l of listeners) l();
}

async function persist(m: StoredMatch): Promise<void> {
  // Record first, then the index. AsyncStorage has no atomic multi-key write (multiSet is
  // not atomic either), so a crash between the two is possible: the record is then an
  // orphan the index does not list, and loadMatches() recovers it by scanning `cwm:match:`
  // keys when the index is damaged. Writing the index first would be worse — it could
  // list a record that was never written.
  try {
    await AsyncStorage.setItem(keyFor(m.setup.id), JSON.stringify(m));
    await AsyncStorage.setItem(INDEX_KEY, JSON.stringify([...matches.keys()]));
  } catch (e) {
    // The in-memory score is already updated by save(); record the failure so the scorer
    // is warned, and let the caller decide whether the failure itself matters.
    setPersistError(PERSIST_ERROR_MESSAGE);
    throw e;
  }
  setPersistError(null);
}

/** A stored record good enough to show and replay; anything else is skipped, never shown. */
export function isUsable(m: unknown): m is StoredMatch {
  const x = m as Partial<StoredMatch> | null;
  return (
    !!x &&
    typeof x.setup?.id === 'string' &&
    Array.isArray(x.setup.teams) &&
    x.setup.teams.length === 2 &&
    x.setup.teams.every((t) => Array.isArray(t?.players)) &&
    Array.isArray(x.events)
  );
}

export async function loadMatches(): Promise<void> {
  if (loaded) return;
  // The index is only a list of ids. If it is damaged, the matches themselves are still there:
  // find every match record by its key instead of showing an empty list.
  let ids: string[];
  try {
    const parsed: unknown = JSON.parse((await AsyncStorage.getItem(INDEX_KEY)) ?? '[]');
    if (!Array.isArray(parsed)) throw new Error('index is not a list');
    ids = parsed.filter((x): x is string => typeof x === 'string');
  } catch {
    const keys = await AsyncStorage.getAllKeys();
    ids = keys.filter((k) => k.startsWith('cwm:match:')).map((k) => k.slice('cwm:match:'.length));
  }
  const entries = await AsyncStorage.multiGet(ids.map(keyFor));
  for (const [, raw] of entries) {
    if (!raw) continue;
    try {
      const m: unknown = JSON.parse(raw);
      // Legacy matches may carry a pasted remote logo URL: drop it on load so it is
      // never shown or published again (the match itself is untouched otherwise).
      if (isUsable(m)) {
        sanitizeSetupLogos(m.setup);
        matches.set(m.setup.id, m);
      }
    } catch {
      // A damaged record is skipped rather than taking the whole list down.
    }
  }
  loaded = true;
  emit();
}

/** The match as stored right now (outside React). */
export function getMatch(id: string): StoredMatch | undefined {
  return matches.get(id);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useMatches(): StoredMatch[] {
  const map = useSyncExternalStore(subscribe, () => matches);
  return [...map.values()].sort((a, b) => b.updatedAt - a.updatedAt);
}

export function useMatch(id: string | undefined): StoredMatch | undefined {
  const map = useSyncExternalStore(subscribe, () => matches);
  return id ? map.get(id) : undefined;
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
 * ball and poll change, so the result is cached on the match object itself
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

function snapshot(m: StoredMatch): LiveSnapshot {
  // The current viewer poll rides inside the snapshot (question + the host's tallied
  // counts), and its own update time can move the snapshot's: viewers only accept a
  // snapshot newer than the last, and a vote changes no ball — without this, fresh
  // poll results would be dropped as "not newer" until the next ball was scored.
  const poll = getPollSnapshot(m.setup.id);
  return {
    v: 1,
    // Only gallery-picked local logos ever leave this phone: a legacy stored match
    // carrying a pasted remote URL must not publish it to viewers.
    setup: sanitizedSetup(m.setup),
    events: m.events,
    designId: m.designId,
    teamColours: m.teamColours,
    updatedAt: Math.max(m.updatedAt, poll?.updatedAt ?? 0),
    lastScoringAt: lastScoringAtOf(m),
    ...(poll ? { poll } : {}),
    ...(m.team ? { helper: helperRoleFor(m.team.ownerRole) } : {}),
    ...(getLiveAngle(m.setup.id) ? { angle: getLiveAngle(m.setup.id) } : {}),
    ...(m.watch && (m.watch[0] || m.watch[1]) ? { watch: m.watch } : {}),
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
  const inn = st.current;
  const team = (i: 0 | 1) => ({ name: m.setup.teams[i].name, short: m.setup.teams[i].short, colour: m.teamColours[i] });
  return {
    v: 1,
    code: m.liveCode,
    title: m.setup.title,
    teams: [team(0), team(1)],
    overs: m.setup.overs,
    score: inn.order.length ? `${m.setup.teams[inn.batting].short} ${String(inn.runs)}/${String(inn.wickets)} (${oversText(inn.legalBalls, m.setup.rules.ballsPerOver)})` : '',
    ...(m.watch && (m.watch[0] || m.watch[1]) ? { watch: m.watch } : {}),
    updatedAt: Date.now(),
    lastScoringAt: lastScoringAtOf(m),
  };
}

/** One vote inbox per live match, on the owner's phone (see live/poll). */
const pollListeners = new Map<string, PollVoteListener>();

/**
 * Starts hearing viewer votes for a match — lazily, when its first poll starts,
 * so a match that never polls opens no extra broker connections. The listener
 * then lives as long as the match does on this phone; deleteMatch closes it.
 * Votes only ever count through live/poll's tally (one per device, open poll only).
 */
function ensurePollListener(m: StoredMatch): void {
  const id = m.setup.id;
  if (pollListeners.has(id)) return;
  pollListeners.set(
    id,
    new PollVoteListener(m.liveCode, (vote) => {
      applyPollVote(id, vote);
    }),
  );
}

/** Mirrors the match to its live link. Cheap to call on every change. */
function broadcast(m: StoredMatch): void {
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
  p.publish(snapshot(m));
  const finished = stateOf(m).result !== null;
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

/**
 * A poll change (started, a vote counted, ended, cleared) re-publishes the match's
 * snapshot so viewers see it with the score. Votes can arrive in a rush, and every
 * snapshot carries the whole event list, so re-publishes are throttled to about
 * one per 1.5 s per match with a trailing one — the tally itself is never throttled,
 * only how often it is mirrored.
 */
const pollMirrorAt = new Map<string, number>();
const pollMirrorTimers = new Map<string, ReturnType<typeof setTimeout>>();
const POLL_MIRROR_MS = 1500;

function mirrorPollChange(matchId: string): void {
  const m = matches.get(matchId);
  if (!m) return;
  const wait = POLL_MIRROR_MS - (Date.now() - (pollMirrorAt.get(matchId) ?? 0));
  if (wait <= 0) {
    pollMirrorAt.set(matchId, Date.now());
    broadcast(m);
    return;
  }
  if (pollMirrorTimers.has(matchId)) return;
  pollMirrorTimers.set(
    matchId,
    setTimeout(() => {
      pollMirrorTimers.delete(matchId);
      pollMirrorAt.set(matchId, Date.now());
      const latest = matches.get(matchId);
      if (latest) broadcast(latest);
    }, wait),
  );
}

subscribePollChanges((matchId) => {
  // A poll that just started needs its vote inbox before the first vote arrives.
  const m = matches.get(matchId);
  if (m && getPollSnapshot(matchId)) ensurePollListener(m);
  mirrorPollChange(matchId);
});

async function save(m: StoredMatch): Promise<void> {
  matches.set(m.setup.id, m);
  emit();
  broadcast(m);
  try {
    await persist(m);
  } catch {
    // The ball is already in memory and mirrored live; only the on-phone save failed.
    // persist() has recorded the error for the scorer — do not turn it into a rejection
    // that would drop the ball from the caller's point of view.
  }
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
    const m: StoredMatch = {
      setup: sanitizedSetup(withInheritedRosters(setup)),
      events: [],
      liveCode: newLiveCode(),
      ...rest,
      ...(venue ? { venue } : {}),
      ...(tournament ? { tournament } : {}),
      ...(scheduledDay != null ? { scheduledDay } : {}),
      ...(scheduledTime ? { scheduledTime } : {}),
      createdAt: now,
      updatedAt: now,
    };
    await save(m);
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
    const m = matches.get(id);
    if (!m || m.startedAt != null) return;
    const next: StoredMatch = { ...m, startedAt: Date.now(), updatedAt: Math.max(Date.now(), m.updatedAt + 1) };
    delete next.scheduledDay;
    delete next.scheduledTime;
    await save(next);
  });
}

/** Adds an event if the rules allow it; returns the reason if not. */
export async function record(id: string, event: MatchEvent): Promise<string | null> {
  return enqueue(async () => {
    const m = matches.get(id);
    if (!m) return 'Match not found.';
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
    await save({ ...base, events: [...m.events, event], times: [...timesOf(m), Date.now()], updatedAt: Math.max(Date.now(), m.updatedAt + 1) });
    return null;
  });
}

export async function undo(id: string): Promise<void> {
  return enqueue(async () => {
    const m = matches.get(id);
    if (!m || m.events.length === 0) return;
    await save({ ...m, events: m.events.slice(0, -1), times: timesOf(m).slice(0, -1), updatedAt: Math.max(Date.now(), m.updatedAt + 1) });
  });
}

/**
 * Records the toss on a match: who won it, what they chose, and — from the two —
 * who bats first. Only the first recording counts; a toss already on the setup
 * (or a match that has vanished) is left exactly as it is.
 */
export async function recordToss(id: string, toss: Toss): Promise<void> {
  return enqueue(async () => {
    const m = matches.get(id);
    if (!m || m.setup.toss) return;
    const setup: MatchSetup = { ...m.setup, toss, battingFirst: battingFirstAfter(toss) };
    await save({ ...m, setup, updatedAt: Math.max(Date.now(), m.updatedAt + 1) });
  });
}

export async function updateLook(id: string, look: Partial<Pick<StoredMatch, 'designId' | 'teamColours'>>): Promise<void> {
  return enqueue(async () => {
    const m = matches.get(id);
    if (!m) return;
    await save({ ...m, ...look, updatedAt: Math.max(Date.now(), m.updatedAt + 1) });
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
    const m = matches.get(id);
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
    await save({ ...m, events: r.events, times, updatedAt: Math.max(Date.now(), m.updatedAt + 1) });
    return null;
  });
}

/** Changes the overs of a match already started; never fewer than are already bowled. */
export async function setOvers(id: string, overs: number): Promise<string | null> {
  return enqueue(async () => {
    const m = matches.get(id);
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
    await save({ ...m, setup: nextSetup, updatedAt: Math.max(Date.now(), m.updatedAt + 1) });
    return null;
  });
}

/** A recording of the match started (or stopped) on this phone. */
export async function noteRecording(id: string, path: string, at: number, state: 'started' | 'stopped'): Promise<void> {
  return enqueue(async () => {
    const m = matches.get(id);
    if (!m || !path) return;
    const now = m.recordings ?? [];
    // One recording runs at a time: a new piece can only start once the last
    // one closed. If its 'stopped' never arrived (the camera screen went away
    // first), close it here at the new piece's start — or its moments could
    // never be cut, and every highlights attempt would point the cutter at a
    // file that may not even be finished. (This also closes any legacy
    // dual-recording piece left open by an older app version.)
    const list =
      state === 'started'
        ? [...now.map((x) => (x.end == null ? { ...x, end: at } : x)), { path, start: at }]
        : now.map((x) => (x.path === path ? { ...x, end: at } : x));
    await save({ ...m, recordings: list });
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
    const m = matches.get(id);
    if (!m) return;
    const now = m.recordings ?? [];
    if (!now.some((x) => x.end == null)) return;
    await save({ ...m, recordings: now.map((x) => (x.end == null ? { ...x, end: at } : x)) });
  });
}

/** Turns a second phone on (with this phone's part) or off for a match. */
export async function setTeam(id: string, team: StoredMatch['team'] | null): Promise<void> {
  return enqueue(async () => {
    const m = matches.get(id);
    if (!m) return;
    const next: StoredMatch = { ...m, updatedAt: Math.max(Date.now(), m.updatedAt + 1) };
    if (team) next.team = team;
    else delete next.team;
    await save(next);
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
    const m = matches.get(id);
    if (!m) return;
    const roster = new Set(m.setup.teams[side].players.map((p) => p.id));
    const clean = playerIds.filter((p) => roster.has(p));
    const squads: [string[], string[]] = m.squads ? [[...m.squads[0]], [...m.squads[1]]] : [[], []];
    squads[side] = clean;
    await save({ ...m, squads, updatedAt: Math.max(Date.now(), m.updatedAt + 1) });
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
export async function importStoredMatches(records: StoredMatch[]): Promise<void> {
  for (const m of records) {
    if (matches.has(m.setup.id)) continue;
    // A backup made by an older build may carry a pasted remote logo URL.
    sanitizeSetupLogos(m.setup);
    matches.set(m.setup.id, m);
    emit();
    await persist(m);
  }
}

/** Where the match is live on video now (or empty when the live ends); goes to viewers too. */
export async function setWatch(id: string, watch: [string, string]): Promise<void> {
  return enqueue(async () => {
    const m = matches.get(id);
    if (!m || (m.watch?.[0] === watch[0] && m.watch?.[1] === watch[1])) return;
    await save({ ...m, watch, updatedAt: Math.max(Date.now(), m.updatedAt + 1) });
  });
}

/** Saves or clears the active YouTube/Facebook broadcast session for resuming on the same link. */
export async function setLiveSession(id: string, liveSession: StoredMatch['liveSession'] | null): Promise<void> {
  return enqueue(async () => {
    const m = matches.get(id);
    if (!m) return;
    const next: StoredMatch = { ...m, updatedAt: Math.max(Date.now(), m.updatedAt + 1) };
    if (liveSession && (liveSession.yt || liveSession.fb)) next.liveSession = liveSession;
    else delete next.liveSession;
    await save(next);
  });
}

export async function deleteMatch(id: string): Promise<void> {
  // The live code is needed to clear the broker after the record is gone — and the
  // publisher is in-memory only: a finished match (broadcast already retired it) or any
  // match after an app restart has no publisher left, so one is created just for the clear.
  const victim = matches.get(id);
  const liveCode = victim?.liveCode;
  matches.delete(id);
  // The poll goes with the match: stop hearing its votes and drop its poll, so the
  // cleared snapshot below is the last word (a late vote must not re-publish a poll
  // for a match that no longer exists — mirrorPollChange already finds no match).
  pollListeners.get(id)?.close();
  pollListeners.delete(id);
  const mirrorTimer = pollMirrorTimers.get(id);
  if (mirrorTimer) clearTimeout(mirrorTimer);
  pollMirrorTimers.delete(id);
  pollMirrorAt.delete(id);
  clearPoll(id);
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
  await AsyncStorage.removeItem(keyFor(id));
  await AsyncStorage.setItem(INDEX_KEY, JSON.stringify([...matches.keys()]));
  // The recording files go with the record. Leaving them behind filled phones with
  // gigabytes of video for matches that no longer exist (the 60 GB phone). Best-effort
  // per file, and only files under this app's own directories are touched. Any joined
  // whole-match video the Videos screen cached for it goes too.
  if (victim) {
    await deleteVideoFiles(recordingPaths(victim));
    await deleteJoinedVideos(id);
  }
}

/**
 * Deletes a match's recording files and forgets the recordings; the match itself —
 * scorecard, result, everything that was scored — stays exactly as it is. Highlights
 * and replays for it then behave like a match that was never recorded (every reader
 * already works from `recordings ?? []`). The Settings storage screen's way of
 * freeing space without losing a single score.
 */
export async function clearMatchRecordings(id: string): Promise<void> {
  return enqueue(async () => {
    const m = matches.get(id);
    if (!m || !(m.recordings?.length)) return;
    await deleteVideoFiles(recordingPaths(m));
    await deleteJoinedVideos(id);
    await save({ ...m, recordings: [], updatedAt: Math.max(Date.now(), m.updatedAt + 1) });
  });
}

/**
 * Fix a name or add a late player during a match. Ids never change, so every ball already
 * recorded stays with the right person; a player cannot be removed once added.
 */
export async function updatePlayers(id: string, team: 0 | 1, players: { id: string | null; name: string }[]): Promise<string | null> {
  return enqueue(async () => {
    const m = matches.get(id);
    if (!m) return 'Match not found.';
    const cleaned = players.map((p) => ({ ...p, name: p.name.trim() })).filter((p) => p.name || p.id);
    if (cleaned.some((p) => !p.name)) return 'Every player needs a name.';
    const lower = cleaned.map((p) => p.name.toLowerCase());
    if (new Set(lower).size !== lower.length) return 'Two players have the same name.';
    const existing = m.setup.teams[team].players;
    if (existing.some((e) => !cleaned.find((p) => p.id === e.id))) return 'A player cannot be removed.';
    const next = cleaned.map((p) => ({ id: p.id ?? newUid(), name: p.name }));
    const problem = rosterChangeProblem(m.setup, m.events, team, next);
    if (problem) return problem;
    const teams = [...m.setup.teams] as typeof m.setup.teams;
    teams[team] = { ...teams[team], players: next };
    await save({ ...m, setup: { ...m.setup, teams }, updatedAt: Math.max(Date.now(), m.updatedAt + 1) });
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
    const m = matches.get(id);
    if (!m) return false;
    const plan = backfillPlan(m.setup.teams[team].players, m.events.length > 0, savedTeamFor(m.setup.teams[team].name));
    if (!plan) return false;
    const teams = [...m.setup.teams] as MatchSetup['teams'];
    if (plan.kind === 'replace') {
      teams[team] = { ...teams[team], players: plan.players.map((name) => ({ id: newUid(), name })) };
    } else {
      const next = plan.players.map((p) => ({ id: p.id ?? newUid(), name: p.name }));
      if (rosterChangeProblem(m.setup, m.events, team, next)) return false;
      teams[team] = { ...teams[team], players: next };
    }
    await save({ ...m, setup: { ...m.setup, teams }, updatedAt: Math.max(Date.now(), m.updatedAt + 1) });
    return true;
  });
}
