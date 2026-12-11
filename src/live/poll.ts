import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { BROKERS } from './brokers';
import { MqttClient } from './mqtt';
import { randomId } from './random';
import { CLOCK_SKEW_MS, MAX_POLL_COUNT, type PollSnapshot } from './sync';

/**
 * Live viewer polls for one match: the host asks a question ("Kaun jeetega?"), viewers
 * vote, and everyone watches the same results.
 *
 * How it flows, end to end:
 *  - The host (match owner's phone — directly, or a remote scorer through the signed
 *    team command channel) starts/ends the poll in this module's host store.
 *  - The poll rides INSIDE the live snapshot (see LiveSnapshot.poll in sync.ts), so
 *    viewers get the question and the tallied counts with the score, from the host —
 *    the host is the single tally authority and every viewer sees the same numbers.
 *  - A viewer's vote travels back on its own topic (pollVoteTopic), as a small
 *    volatile (non-retained) message, validated by isPollVote before it is counted.
 *  - The host counts at most one vote per voter id per poll, only while that poll is
 *    open, and caps each option at MAX_POLL_COUNT — the same bounded, fail-closed
 *    treatment the snapshot and team chat get on these public brokers.
 *
 * Trust model — the same one sync.ts documents for the snapshot itself: the brokers
 * have no write access control, so anyone who knows the 6-letter live code could
 * publish a fake vote with a fresh voter id. Dedupe is per device, not per person.
 * A poll is engagement, not an election; no stronger claim is made.
 */

export const MAX_POLL_QUESTION = 120;
export const MAX_POLL_OPTION = 40;
export const MIN_POLL_OPTIONS = 2;
export const MAX_POLL_OPTIONS = 4;
/** The default one-tap poll's question. */
export const DEFAULT_POLL_QUESTION = 'Kaun jeetega?';

/* ---------------------------------------------------------------------------------------------
 * Pure poll logic (unit-tested in tests/poll.test.ts).
 * ------------------------------------------------------------------------------------------- */

/**
 * Cleans a host's poll draft, or says why it cannot run: a trimmed question of
 * 1..120 chars and 2..4 trimmed options of 1..40 chars, no two the same (ignoring
 * case) — a poll with two identical options can never be tallied honestly.
 */
export function cleanPollInput(question: string, options: string[]): { question: string; options: string[] } | string {
  const q = typeof question === 'string' ? question.trim() : '';
  if (q.length === 0) return 'Poll ka sawal likhein.';
  if (q.length > MAX_POLL_QUESTION) return `Sawal ${String(MAX_POLL_QUESTION)} characters se lamba hai.`;
  if (!Array.isArray(options)) return 'Poll options theek nahi hain.';
  const opts = options.map((o) => (typeof o === 'string' ? o.trim() : ''));
  if (opts.length < MIN_POLL_OPTIONS || opts.length > MAX_POLL_OPTIONS) return 'Poll ke 2 se 4 options dein.';
  if (opts.some((o) => o.length === 0)) return 'Har option likhein, koi khali na chhorein.';
  if (opts.some((o) => o.length > MAX_POLL_OPTION)) return `Har option ${String(MAX_POLL_OPTION)} characters se chhota rakhein.`;
  const lower = opts.map((o) => o.toLowerCase());
  if (new Set(lower).size !== lower.length) return 'Options alag alag rakhein.';
  return { question: q, options: opts };
}

/** A fresh, open poll with zero counts. `cleaned` must come from cleanPollInput. */
/** How long a closed poll's final card stays on the stream after it ends. */
export const POLL_OVERLAY_AFTER_MS = 30_000;

/**
 * Whether the poll belongs on the stream picture right now: always while it is
 * open, and for a short while after it closes so viewers see the final result —
 * then it is gone, like the other broadcast graphics.
 */
export function pollOverlayVisible(poll: PollSnapshot | null, now: number): boolean {
  if (!poll) return false;
  if (poll.status === 'open') return true;
  return poll.endedAt !== undefined && now - poll.endedAt <= POLL_OVERLAY_AFTER_MS;
}

export function createPoll(cleaned: { question: string; options: string[] }, now: number, id: string): PollSnapshot {
  return {
    id,
    question: cleaned.question,
    options: cleaned.options,
    counts: cleaned.options.map(() => 0),
    status: 'open',
    startedAt: now,
    updatedAt: now,
  };
}

/** Total votes across every option. Counts are validated non-negative integers. */
export function totalVotes(counts: readonly number[]): number {
  return counts.reduce((sum, n) => sum + (Number.isFinite(n) && n > 0 ? Math.floor(n) : 0), 0);
}

/**
 * Each option's share of the vote as whole percentages that add up to exactly 100
 * (largest remainder, so 1/1/1 shows 34/33/33, never 99 or 102). No votes yet → all
 * zeros: a poll with no votes has no leader, and 0% everywhere is the honest picture.
 */
export function pollPercentages(counts: readonly number[]): number[] {
  const total = totalVotes(counts);
  if (total <= 0) return counts.map(() => 0);
  const exact = counts.map((n) => ((Number.isFinite(n) && n > 0 ? n : 0) / total) * 100);
  const out = exact.map((x) => Math.floor(x));
  let left = 100 - out.reduce((a, b) => a + b, 0);
  const byRemainder = exact
    .map((x, i) => ({ i, r: x - Math.floor(x) }))
    .sort((a, b) => b.r - a.r);
  for (const { i } of byRemainder) {
    if (left <= 0) break;
    out[i] = (out[i] ?? 0) + 1;
    left--;
  }
  return out;
}

/* ---------------------------------------------------------------------------------------------
 * Votes: the wire shape viewers send back to the host.
 * ------------------------------------------------------------------------------------------- */

export interface PollVote {
  v: 1;
  code: string;
  pollId: string;
  /** The voting device's stable id (see loadVoterId) — one vote per id per poll. */
  voter: string;
  option: number;
  at: number;
}

export const pollVoteTopic = (code: string) => `cricketwithmoosa/v1/${code.toUpperCase()}/poll-votes`;

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);

/**
 * A vote from a public broker is untrusted: validate the whole shape before the host
 * counts it. Invalid votes are dropped silently. The timestamp rule mirrors the
 * snapshot's (sync.ts): far ahead of this phone's clock is a spoof, not skew. The
 * option is only range-checked against the poll itself in applyVoteToPoll, where
 * the poll's option count is known.
 */
export function isPollVote(value: unknown, code: string): value is PollVote {
  const v = value as Partial<PollVote> | null;
  if (!isRecord(v)) return false;
  if (v.v !== 1) return false;
  if (typeof v.code !== 'string' || v.code.toUpperCase() !== code.toUpperCase()) return false;
  if (typeof v.pollId !== 'string' || v.pollId.length === 0 || v.pollId.length > 64) return false;
  if (typeof v.voter !== 'string' || v.voter.length === 0 || v.voter.length > 64) return false;
  if (typeof v.option !== 'number' || !Number.isInteger(v.option) || v.option < 0 || v.option >= MAX_POLL_OPTIONS) return false;
  if (typeof v.at !== 'number' || !Number.isFinite(v.at) || v.at <= 0) return false;
  if (v.at > Date.now() + CLOCK_SKEW_MS) return false;
  return true;
}

/**
 * Counts one vote, or returns null when it must not count: the poll is closed, the
 * vote names another poll, the option is out of range, this voter already voted on
 * this poll, or the option is already at the cap. On success the voter is added to
 * `voters` and a NEW poll object is returned (the old one is never mutated, so
 * snapshot publishers and React stores see a clean change). `voters` is THIS poll's
 * set — the host store creates a fresh one per poll, which is what makes "one vote
 * per poll, but a new poll may be voted on again" work.
 */
export function applyVoteToPoll(poll: PollSnapshot, voters: Set<string>, vote: PollVote, now: number): PollSnapshot | null {
  if (poll.status !== 'open') return null;
  if (vote.pollId !== poll.id) return null;
  if (!Number.isInteger(vote.option) || vote.option < 0 || vote.option >= poll.options.length) return null;
  if (voters.has(vote.voter)) return null;
  const current = poll.counts[vote.option] ?? 0;
  if (current >= MAX_POLL_COUNT) return null;
  voters.add(vote.voter);
  const counts = poll.counts.map((n, i) => (i === vote.option ? n + 1 : n));
  return { ...poll, counts, updatedAt: Math.max(now, poll.updatedAt + 1) };
}

/* ---------------------------------------------------------------------------------------------
 * Host store: the current poll per match, on the owner's phone. In-memory only — a
 * poll is a live moment, like the team chat; it is not saved with the match, and
 * clearPoll (on match delete) takes it out of the snapshot with the rest of the
 * match's live state.
 * ------------------------------------------------------------------------------------------- */

interface PollEntry {
  poll: PollSnapshot;
  voters: Set<string>;
}

const entries = new Map<string, PollEntry>();
const listeners = new Set<() => void>();
const changeListeners = new Set<(matchId: string) => void>();

function emit(matchId: string): void {
  for (const l of listeners) l();
  for (const l of changeListeners) l(matchId);
}

/** Told about every poll change (start, vote counted, end, clear) — matches.ts
 *  subscribes so the new poll state is re-published inside the live snapshot. */
export function subscribePollChanges(listener: (matchId: string) => void): () => void {
  changeListeners.add(listener);
  return () => {
    changeListeners.delete(listener);
  };
}

export function getPollSnapshot(matchId: string): PollSnapshot | null {
  return entries.get(matchId)?.poll ?? null;
}

/** The current poll of a match, for host screens. */
export function usePoll(matchId: string | undefined): PollSnapshot | null {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => (matchId ? getPollSnapshot(matchId) : null),
    () => null,
  );
}

/**
 * Starts a poll on a match, replacing any poll already there (a new poll resets the
 * counts and the voter set — a device that voted on the old poll may vote on this
 * one). Returns a problem string, or null when the poll is live.
 */
export function startPoll(matchId: string, question: string, options: string[], now = Date.now()): string | null {
  const cleaned = cleanPollInput(question, options);
  if (typeof cleaned === 'string') return cleaned;
  entries.set(matchId, { poll: createPoll(cleaned, now, randomId('poll')), voters: new Set() });
  emit(matchId);
  return null;
}

/** Ends the match's open poll: counts freeze, the end time is stamped. */
export function endPoll(matchId: string, now = Date.now()): void {
  const entry = entries.get(matchId);
  if (!entry || entry.poll.status !== 'open') return;
  entry.poll = { ...entry.poll, status: 'closed', endedAt: now, updatedAt: Math.max(now, entry.poll.updatedAt + 1) };
  emit(matchId);
}

/** Removes a match's poll entirely (match deleted): nothing polls in its snapshot. */
export function clearPoll(matchId: string): void {
  if (!entries.delete(matchId)) return;
  emit(matchId);
}

/** Counts one validated vote against the match's current poll. True when it counted. */
export function applyVote(matchId: string, vote: PollVote, now = Date.now()): boolean {
  const entry = entries.get(matchId);
  if (!entry) return false;
  const next = applyVoteToPoll(entry.poll, entry.voters, vote, now);
  if (!next) return false;
  entry.poll = next;
  emit(matchId);
  return true;
}

/* ---------------------------------------------------------------------------------------------
 * Host side transport: listens for votes on the match's poll-votes topic.
 * ------------------------------------------------------------------------------------------- */

/**
 * One match's vote inbox on the owner's phone. Votes are volatile (never retained),
 * so a phone that joins late hears only new votes — the tally it publishes in the
 * snapshot is the record. The same vote arriving from both brokers is counted once:
 * applyVote's voter set turns the second copy away.
 */
export class PollVoteListener {
  private readonly clients: MqttClient[];

  constructor(
    private readonly code: string,
    onVote: (vote: PollVote) => void,
  ) {
    const topic = pollVoteTopic(code);
    this.clients = BROKERS.map(
      (url) =>
        new MqttClient({
          url,
          clientId: randomId('cwm-p'),
          onMessage: (receivedTopic, payload) => {
            if (receivedTopic !== topic || payload.length > 2048) return;
            try {
              const parsed: unknown = JSON.parse(payload);
              if (isPollVote(parsed, code)) onVote(parsed);
            } catch {
              // A malformed message on a public broker is simply ignored.
            }
          },
        }),
    );
    for (const c of this.clients) c.subscribe(topic);
  }

  close(): void {
    for (const c of this.clients) c.close();
  }
}

/* ---------------------------------------------------------------------------------------------
 * Viewer side: this device's voter id, its remembered vote, and sending a vote.
 * ------------------------------------------------------------------------------------------- */

const VOTER_KEY = 'cwm:voter-id';
let voterIdCache: string | null = null;

/**
 * This device's stable voter id, made once and kept in AsyncStorage (on web that is
 * localStorage). It is how the host counts one vote per device per poll — a device
 * id, not a person: clearing app data makes a new one.
 */
export async function loadVoterId(): Promise<string> {
  if (voterIdCache) return voterIdCache;
  try {
    const saved = await AsyncStorage.getItem(VOTER_KEY);
    if (saved) {
      voterIdCache = saved;
      return saved;
    }
  } catch {
    // Storage unavailable: fall through and use a session-only id.
  }
  const fresh = randomId('voter');
  voterIdCache = fresh;
  try {
    await AsyncStorage.setItem(VOTER_KEY, fresh);
  } catch {
    // Session-only id it is.
  }
  return fresh;
}

/** The voter id once loaded (null while loading), for the live viewer screen. */
export function useVoterId(): string | null {
  const [id, setId] = useState<string | null>(voterIdCache);
  useEffect(() => {
    let alive = true;
    void loadVoterId().then((v) => {
      if (alive) setId(v);
    });
    return () => {
      alive = false;
    };
  }, []);
  return id;
}

const myVoteKey = (code: string, pollId: string) => `cwm:pollvote:${code.toUpperCase()}:${pollId}`;

/** The option this device voted for on this poll, remembered across screens/restarts. */
export async function loadMyVote(code: string, pollId: string): Promise<number | null> {
  try {
    const raw = await AsyncStorage.getItem(myVoteKey(code, pollId));
    if (raw === null) return null;
    const n = Number(raw);
    return Number.isInteger(n) && n >= 0 && n < MAX_POLL_OPTIONS ? n : null;
  } catch {
    return null;
  }
}

export async function saveMyVote(code: string, pollId: string, option: number): Promise<void> {
  try {
    await AsyncStorage.setItem(myVoteKey(code, pollId), String(option));
  } catch {
    // The vote itself already went out; only the on-device memory failed.
  }
}

/**
 * Sends votes to the host. A vote cast before a broker connects is held and sent
 * the moment one does (the same one vote, never a stream of retries): the live
 * screen is usually still connecting when the viewer taps.
 */
export class PollVoteSender {
  private readonly clients: MqttClient[];
  private pending: PollVote | null = null;
  private connectedCount = 0;

  constructor(private readonly code: string) {
    this.clients = BROKERS.map(
      (url) =>
        new MqttClient({
          url,
          clientId: randomId('cwm-vote'),
          onStatus: (connected) => {
            this.connectedCount += connected ? 1 : -1;
            if (this.connectedCount < 0) this.connectedCount = 0;
            if (connected) this.flush();
          },
        }),
    );
  }

  private flush(): void {
    if (!this.pending || this.connectedCount <= 0) return;
    const vote = this.pending;
    this.pending = null;
    for (const c of this.clients) c.publishVolatile(pollVoteTopic(this.code), JSON.stringify(vote));
  }

  castVote(vote: PollVote): void {
    this.pending = vote;
    this.flush();
  }

  close(): void {
    for (const c of this.clients) c.close();
  }
}

/** A vote sender for the live viewer screen, alive while the screen is. */
export function usePollVoteSender(code: string | undefined): { castVote: (pollId: string, option: number, voter: string) => void } {
  const senderRef = useRef<PollVoteSender | null>(null);
  useEffect(() => {
    if (!code) return;
    const s = new PollVoteSender(code);
    senderRef.current = s;
    return () => {
      s.close();
      senderRef.current = null;
    };
  }, [code]);
  return {
    castVote: (pollId: string, option: number, voter: string) => {
      if (!code) return;
      const vote: PollVote = { v: 1, code: code.toUpperCase(), pollId, voter, option, at: Date.now() };
      senderRef.current?.castVote(vote);
    },
  };
}
