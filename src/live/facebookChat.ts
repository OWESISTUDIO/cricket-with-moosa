import AsyncStorage from '@react-native-async-storage/async-storage';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  FacebookApiError,
  facebookLiveVideo,
  findFacebookLive,
  isFbTargetExpired,
  listFacebookComments,
  postFacebookComment,
  type FbTarget,
} from '@/accounts/facebookApi';
import type { FbChatRelaySnapshot } from '@/team/protocol';
import { canonicalId, canonicalText , parseJsonText} from './inputLimits';
import { sanitizeYtChatPrefs, type YtChatPrefs } from './youtubeChat';

/**
 * The live's own Facebook comments, on the camera phone only — the Facebook twin of the
 * YouTube chat panel. The operator reads viewers' comments over the picture and can reply
 * as the Page/profile. It rides the app's existing Facebook account connection (the Page
 * or profile token that made, or can see, the live).
 *
 * Screen-only by construction, exactly like YouTube chat: the panel is ordinary app UI
 * over the camera picture, nothing here touches the overlay capture or the native
 * stream, so comments can never appear on the broadcast viewers watch.
 *
 * A stream key alone cannot read comments (no token, no video id). When the account is
 * connected but the live went out by key, the current live is found on the connected
 * Page/profile instead — that is the honest best possible, no pasted tokens.
 */

export interface FbChatMessage {
  id: string;
  author: string;
  text: string;
  /** When Facebook says the comment was posted (epoch ms; 0 when it gave no time). */
  at: number;
  /** Posted from this phone just now (the poll echo of it keeps this mark). */
  mine?: boolean;
}

/** Only recent lines are kept: the panel is for right now, not a log. */
export const MAX_FB_CHAT_MESSAGES = 100;
/** A sane reply length for the panel (Facebook itself allows far more). */
export const MAX_FB_CHAT_TEXT = 500;

/** Facebook gives no poll pace of its own; five seconds is fresh without hammering. */
export const FB_POLL_MS = 5000;
/**
 * Quiet-chat ladder: consecutive polls with no new comment step the pace
 * 5s -> 10s -> 20s -> 30s (a quiet innings used to cost 720 Graph calls an
 * hour at the fixed 5s; the ladder's floor is ~120). A poll that brings a
 * new comment resets straight to 5s, so an active chat stays responsive.
 */
export const FB_QUIET_POLL_STEPS_MS = [FB_POLL_MS, 10_000, 20_000, 30_000] as const;

/** Delay after a successful poll: quietStreak = consecutive quiet polls BEFORE this one (0 = it brought a new comment, or is the first quiet one). */
export function fbQuietPollDelay(quietStreak: number): number {
  const step = Math.max(0, Math.min(Math.floor(quietStreak) || 0, FB_QUIET_POLL_STEPS_MS.length - 1));
  return FB_QUIET_POLL_STEPS_MS[step] as number;
}
/** While the live is not found yet (not started, or key live not visible), ask rarely. */
export const FB_WAITING_POLL_MS = 15_000;
/** After a rate-limit refusal, back right off for a minute. */
export const FB_RATE_POLL_MS = 60_000;
/** After a plain failure (network, permission, sign-in), retry on this slower beat. */
export const FB_RETRY_POLL_MS = 30_000;
/**
 * Sign-in/permission/blocked cannot heal by polling — only reconnecting
 * Facebook fixes them, and a fresh token restarts the poller at once. Ask
 * rarely instead of demanding sign-in again and again through an innings
 * while the live itself runs fine (FAISAL, 2026-12-18).
 */
export const FB_AUTH_POLL_MS = 5 * 60_000;

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);

/**
 * One comment from Facebook, shaped into a message — or null when it carries no readable
 * text (stickers and the like). Author names need pages_read_user_content; without it
 * Facebook omits `from`, and the line honestly reads "Facebook viewer" instead of a
 * made-up name. The response is a network payload: every field is checked.
 */
export function parseFbComment(item: unknown): FbChatMessage | null {
  if (!isRecord(item)) return null;
  const from = isRecord(item.from) ? item.from : null;
  if (typeof item.id !== 'string' || !canonicalId(item.id) || item.id.length > 200) return null;
  if (typeof item.message !== 'string' || !canonicalText(item.message)) return null;
  const created = typeof item.created_time === 'string' ? Date.parse(item.created_time) : NaN;
  return {
    id: canonicalId(item.id),
    author: typeof from?.name === 'string' && canonicalText(from.name) ? canonicalText(from.name).slice(0, 80) : 'Facebook viewer',
    // The relay already caps a line at 500; the local panel took it whole.
    text: canonicalText(item.message).slice(0, MAX_FB_CHAT_TEXT),
    at: Number.isFinite(created) ? created : 0,
  };
}

/**
 * One comments page, oldest first for the panel. The edge is asked newest-first (so a
 * busy live's page is always the latest comments, never the first fifty), so the page
 * is turned around here.
 */
export function parseFbCommentsPage(json: unknown): FbChatMessage[] {
  if (!isRecord(json) || !Array.isArray(json.data)) return [];
  return json.data
    .map(parseFbComment)
    .filter((m): m is FbChatMessage => m !== null)
    .reverse();
}

/**
 * Old + new into one list: a comment id is kept once (pages overlap between polls, and
 * our own reply echoes back), first copy wins so the "mine" mark survives, newest
 * MAX_FB_CHAT_MESSAGES kept.
 */
export function mergeFbMessages(existing: readonly FbChatMessage[], incoming: readonly FbChatMessage[]): FbChatMessage[] {
  // Dedupe within each side too, not just across: a page (or relay
  // snapshot) carrying the same id twice rendered the line twice, and
  // an all-duplicates page returned an over-cap list uncapped.
  const seen = new Map<string, FbChatMessage>();
  const merged: FbChatMessage[] = [];
  for (const m of [...existing, ...incoming]) {
    const kept = seen.get(m.id);
    if (kept) {
      // A line first read while Facebook hid its author ("Facebook viewer")
      // must take the real name when a later page carries it — first-copy-
      // wins kept the placeholder forever (FAISAL, 2026-12-15).
      if (kept.author === 'Facebook viewer' && m.author !== 'Facebook viewer') kept.author = m.author;
      continue;
    }
    const copy = { ...m };
    seen.set(m.id, copy);
    merged.push(copy);
  }
  // A comment missed by one poll (busy live, full page) can surface in a later
  // one older than lines already shown; when every line carries its time, the
  // panel reads in time order. Stable sort keeps same-second lines as sent.
  if (merged.every((m) => m.at > 0)) merged.sort((a, b) => a.at - b.at);
  return merged.slice(-MAX_FB_CHAT_MESSAGES);
}

export type FbChatErrorKind = 'auth' | 'permission' | 'rate' | 'not-found' | 'blocked' | 'other';

/** Why a Graph call failed, from Meta's own code — never merged into one vague line. */
export function classifyFbChatError(status: number, code: number): FbChatErrorKind {
  if (code === 190 || code === 102 || status === 401) return 'auth';
  if (code === 4 || code === 17 || code === 32 || code === 613 || code === 80001) return 'rate';
  if (code === 368) return 'blocked';
  if (code === 10 || (code >= 200 && code < 300)) return 'permission';
  if (code === 100 || code === 803 || status === 404) return 'not-found';
  return 'other';
}

/** The one plain line each failure kind shows in the panel. */
export function fbChatErrorText(kind: FbChatErrorKind, apiMessage?: string): string {
  switch (kind) {
    case 'auth':
      return 'Facebook sign-in expire ho gaya hai — live chal raha hai, sirf comments band hain. Live setup mein Facebook reconnect kar len, comments khud wapis aa jayenge.';
    case 'permission':
      return 'Facebook did not allow reading comments. Reconnect Facebook and allow everything — comment access needs the Page permissions.';
    case 'rate':
      return 'Facebook is limiting comment checks for a while. Comments will catch up on their own.';
    case 'not-found':
      return 'Facebook live not found yet — comments start when the live does.';
    case 'blocked':
      return 'Facebook has temporarily blocked this action on the account.';
    default:
      return apiMessage ? `Facebook chat: ${apiMessage}` : 'Facebook chat hit a problem. It will keep trying.';
  }
}

/* ---------------------------------------------------------------------------------------------
 * The panel's own memory: whether it was left on, and how strong its glass was set.
 * Same shape as the YouTube panel's, kept apart so the two toggles never fight.
 * ------------------------------------------------------------------------------------------- */

export type FbChatPrefs = YtChatPrefs;
export const DEFAULT_FB_CHAT_PREFS: FbChatPrefs = { on: false, opacity: 70 };

const PREFS_KEY = 'cwm:fbChatPrefs';

export async function loadFbChatPrefs(): Promise<FbChatPrefs> {
  try {
    const raw = await AsyncStorage.getItem(PREFS_KEY);
    return raw ? sanitizeYtChatPrefs(parseJsonText(raw)) : DEFAULT_FB_CHAT_PREFS;
  } catch {
    return DEFAULT_FB_CHAT_PREFS;
  }
}

export async function saveFbChatPrefs(prefs: FbChatPrefs): Promise<void> {
  await AsyncStorage.setItem(PREFS_KEY, JSON.stringify(sanitizeYtChatPrefs(prefs))).catch(() => undefined);
}

/* ---------------------------------------------------------------------------------------------
 * The poller: one live's comments. Pure network + timing, no UI — the hook below
 * mirrors it into React state, and the tests drive step() directly.
 * ------------------------------------------------------------------------------------------- */

export type FbChatStatus = 'idle' | 'waiting' | 'live' | 'ended' | 'disabled' | 'error';

export interface FacebookChatDeps {
  /** The connected Page/profile whose token reads (and replies to) the comments. */
  target: FbTarget;
  /**
   * The live this screen made through the account, when it made one. Null = find the
   * live currently running on the target (the stream-key route with account connected).
   */
  liveId?: string | null;
  fetch?: typeof fetch;
}

const ENDED_STATUSES = ['LIVE_STOPPED', 'PROCESSING', 'VOD', 'LIVE_DELETED', 'SCHEDULED_EXPIRED', 'SCHEDULED_CANCELED'];
/** Once comments are flowing, re-ask the live's own status about this often. Counted in
 *  accumulated poll delay, not polls: the quiet ladder stretches one poll to 30s, and a
 *  poll count would stretch ended-detection to ~5 minutes with it. */
const STATUS_RECHECK_MS = 60_000;

export class FacebookChat {
  private messages: FbChatMessage[] = [];
  private readonly ownIds = new Set<string>();
  private readonly listeners = new Set<() => void>();
  private liveId: string | null;
  private videoId: string | null = null;
  private otherStreak = 0;
  /** Comments have flowed at least once: one transient poll failure must not flash an error. */
  private confirmedLive = false;
  private transientStreak = 0;
  private msSinceStatusCheck = 0;
  /** Consecutive successful polls with no new comment — drives the quiet ladder. */
  private quietStreak = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private running = false;
  /** Bumped on stop and on (re)start: a poll that lands after either is dropped. */
  private generation = 0;
  status: FbChatStatus = 'idle';
  notice: string | null = null;
  sending = false;

  constructor(private readonly deps: FacebookChatDeps) {
    this.liveId = deps.liveId || null;
  }

  getMessages(): FbChatMessage[] {
    return [...this.messages];
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    for (const l of this.listeners) l();
  }

  private setStatus(status: FbChatStatus, notice: string | null): void {
    if (this.status === status && this.notice === notice) return;
    this.status = status;
    this.notice = notice;
    this.emit();
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.generation += 1;
    void this.run();
  }

  stop(): void {
    this.running = false;
    this.generation += 1;
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    this.setStatus('idle', null);
  }

  private async run(): Promise<void> {
    const delay = await this.step();
    if (!this.running || delay <= 0) return;
    this.timer = setTimeout(() => void this.run(), delay);
  }

  /**
   * Same rule as YouTube chat (FAISAL, 2026-12-19: comments, then an error,
   * then comments again): once comments have flowed, the first two
   * consecutive transient failures keep the panel Live with no error line
   * and retry soon; only a persistent failure is shown. The owner-side
   * relay snapshot carries this same status, so the joined camera phone
   * gets the identical behaviour with no second rule.
   */
  private transientFailure(notice: string, delay: number, status: FbChatStatus = 'error', retryCapMs = FB_WAITING_POLL_MS): number {
    if (this.confirmedLive) {
      this.transientStreak += 1;
      if (this.transientStreak <= 2) {
        this.setStatus('live', null);
        return Math.min(delay, retryCapMs);
      }
    }
    this.setStatus(status, notice);
    return delay;
  }

  private waiting(detail: string): number {
    this.setStatus('waiting', detail);
    return FB_WAITING_POLL_MS;
  }

  /**
   * One poll cycle; returns how long to wait before the next (0 = stop for good: the
   * live ended). A failed cycle never throws — the stream screen must not feel chat.
   * Every await is followed by a generation check so a late cycle is dropped.
   */
  async step(): Promise<number> {
    const gen = this.generation;
    const f = this.deps.fetch ?? fetch;
    const target = this.deps.target;
    if (isFbTargetExpired(target)) {
      this.setStatus('error', fbChatErrorText('auth'));
      return FB_AUTH_POLL_MS;
    }
    try {
      if (!this.liveId) {
        const found = await findFacebookLive(target, f);
        if (gen !== this.generation) return 0;
        if (!found) return this.waiting('No Facebook live found on this Page/profile yet — comments appear here once the live starts.');
        this.liveId = found.liveId;
        this.videoId = found.videoId;
      }
      if (!this.videoId) {
        const info = await facebookLiveVideo(this.liveId, target, f);
        if (gen !== this.generation) return 0;
        if (info.status && ENDED_STATUSES.includes(info.status)) {
          this.setStatus('ended', "This live's comments have ended.");
          return 0;
        }
        if (!info.videoId) return this.waiting('Facebook has not opened this live for comments yet — it starts when the live does.');
        this.videoId = info.videoId;
        this.msSinceStatusCheck = 0;
      } else if (this.msSinceStatusCheck >= STATUS_RECHECK_MS) {
        // The comments edge keeps answering after the live ends, so without
        // this the panel said "live" and polled every 5s for a finished live
        // (e.g. ended in the Facebook app, or the stream dropped for good).
        const info = await facebookLiveVideo(this.liveId, target, f);
        if (gen !== this.generation) return 0;
        this.msSinceStatusCheck = 0;
        if (info.status && ENDED_STATUSES.includes(info.status)) {
          this.setStatus('ended', "This live's comments have ended.");
          return 0;
        }
      }
      const page = parseFbCommentsPage(await listFacebookComments(this.videoId, target, f));
      if (gen !== this.generation) return 0;
      let fresh = 0;
      if (page.length) {
        const marked = page.map((m) => (this.ownIds.has(m.id) ? { ...m, mine: true } : m));
        const known = new Map(this.messages.map((m) => [m.id, m.author]));
        fresh = marked.filter((m) => !known.has(m.id)).length;
        // A known line whose author was hidden and now is not changed too,
        // even though the count did not — the panel must re-render for it.
        const renamed = marked.some((m) => known.get(m.id) === 'Facebook viewer' && m.author !== 'Facebook viewer');
        this.messages = mergeFbMessages(this.messages, marked);
        if (fresh || renamed) this.emit();
      }
      // A successful read means comments are open, even when nobody has written yet.
      this.otherStreak = 0;
      this.confirmedLive = true;
      this.transientStreak = 0;
      // Quiet ladder: a new comment snaps the pace back to 5s; each
      // consecutive quiet poll steps it 5 -> 10 -> 20 -> 30s.
      const delay = fresh ? FB_POLL_MS : fbQuietPollDelay(this.quietStreak);
      this.quietStreak = fresh ? 0 : this.quietStreak + 1;
      this.msSinceStatusCheck += delay;
      // Comments arriving with every author hidden means Facebook is not
      // giving names (pages_read_user_content missing from the Meta login
      // configuration, or a profile live): say so plainly instead of a
      // panel full of "Facebook viewer" (FAISAL, 2026-12-15).
      const viewers = this.messages.filter((m) => !m.mine);
      const namesHidden = viewers.length > 0 && viewers.every((m) => m.author === 'Facebook viewer');
      this.setStatus(
        'live',
        namesHidden
          ? 'Facebook is hiding commenter names. Add pages_read_user_content in the Meta app login configuration, then disconnect and reconnect Facebook.'
          : null,
      );
      return delay;
    } catch (e) {
      if (gen !== this.generation) return 0;
      if (e instanceof FacebookApiError) {
        const kind = classifyFbChatError(e.status, e.code);
        switch (kind) {
          case 'rate':
            return this.confirmedLive && this.transientStreak < 2
              ? this.transientFailure(fbChatErrorText('rate'), FB_RATE_POLL_MS, 'live', FB_RATE_POLL_MS)
              : (this.setStatus(this.status === 'live' ? 'live' : 'error', fbChatErrorText('rate')), FB_RATE_POLL_MS);
          case 'not-found':
            // After comments have flowed this can be a momentary Graph
            // inconsistency: keep the ids and stay Live for two tries.
            if (this.confirmedLive && this.transientStreak < 2) {
              return this.transientFailure(fbChatErrorText('not-found'), FB_WAITING_POLL_MS, 'waiting');
            }
            // The ids we hold no longer resolve (live deleted, wrong Page): forget
            // them and look again, saying so instead of spinning on "Starting…".
            this.confirmedLive = false;
            this.transientStreak = 0;
            this.quietStreak = 0;
            this.liveId = this.deps.liveId || null;
            this.videoId = null;
            return this.waiting(fbChatErrorText('not-found'));
          case 'auth':
          case 'permission':
          case 'blocked':
            // A genuine expiry/permission problem still shows (second
            // consecutive failure, then the rare retry); a single
            // transient Graph refusal no longer flashes over live comments.
            if (this.confirmedLive && this.transientStreak < 1) {
              return this.transientFailure(fbChatErrorText(kind), FB_WAITING_POLL_MS);
            }
            this.setStatus('error', fbChatErrorText(kind));
            return FB_AUTH_POLL_MS;
          default: {
            const detail = `Facebook error ${String(e.status)}${e.code ? ` (${String(e.code)})` : ''}${e.message ? `: ${e.message}` : ''}`;
            this.otherStreak += 1;
            if (this.otherStreak >= 3) {
              this.otherStreak = 0;
              this.liveId = this.deps.liveId || null;
              this.videoId = null;
              this.setStatus('error', `${fbChatErrorText('other', detail)} Checking the live again…`);
              return FB_WAITING_POLL_MS;
            }
            return this.transientFailure(fbChatErrorText('other', detail), FB_RETRY_POLL_MS);
          }
        }
      }
      return this.transientFailure('Could not reach Facebook. Chat will keep trying.', FB_RETRY_POLL_MS);
    }
  }

  /**
   * Posts one line as the Page/profile. Returns null when it went out, else the one
   * plain line to show — a failed post is always explained, never swallowed. Replying
   * needs pages_manage_engagement; without it Facebook refuses and the panel says so.
   */
  async send(rawText: string): Promise<string | null> {
    const text = canonicalText(rawText);
    if (!text) return 'Type a message first.';
    if (text.length > MAX_FB_CHAT_TEXT) return `Keep it under ${String(MAX_FB_CHAT_TEXT)} letters.`;
    if (!this.videoId) return 'Chat is not ready yet — it starts when the live does.';
    if (this.status === 'ended') return "This live's comments have ended.";
    if (this.sending) return 'One message at a time — sending…';
    this.sending = true;
    this.emit();
    try {
      const id = await postFacebookComment(this.videoId, this.deps.target, text, this.deps.fetch ?? fetch);
      if (id) {
        this.quietStreak = 0; // a reply is likely; poll at the fresh pace again
        this.ownIds.add(id);
        this.messages = mergeFbMessages(this.messages, [{ id, author: this.deps.target.name, text, at: Date.now(), mine: true }]);
      }
      return null;
    } catch (e) {
      if (e instanceof FacebookApiError) {
        const kind = classifyFbChatError(e.status, e.code);
        if (kind === 'permission') {
          return 'Facebook did not allow replying as this Page/profile. Reconnect Facebook and allow everything (comment permission), then try again.';
        }
        return fbChatErrorText(kind, e.message);
      }
      return 'Could not reach Facebook. Check the connection and send again.';
    } finally {
      this.sending = false;
      this.emit();
    }
  }
}

export interface FacebookChatHandle {
  messages: FbChatMessage[];
  status: FbChatStatus;
  notice: string | null;
  sending: boolean;
  send: (text: string) => Promise<string | null>;
}

/**
 * One live's Facebook comments for the camera screen. The poller runs only while
 * `enabled` (the operator's toggle) and a connected target exists; a new target/live
 * drops the old lines instead of flashing the previous live's.
 */
export function useFacebookChat(opts: { enabled: boolean; target: FbTarget | null; liveId?: string | null }): FacebookChatHandle {
  const { enabled, target, liveId } = opts;
  const chatRef = useRef<FacebookChat | null>(null);
  // JSON, not a ':' join: an id containing ':' collided with another
  // target/live pair and kept the previous live's lines.
  const key = enabled && target ? JSON.stringify([target.id, liveId ?? 'discover']) : '';
  const [prevKey, setPrevKey] = useState(key);
  const [messages, setMessages] = useState<FbChatMessage[]>([]);
  const [status, setStatus] = useState<FbChatStatus>('idle');
  const [notice, setNotice] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  if (prevKey !== key) {
    setPrevKey(key);
    setMessages([]);
    setStatus('idle');
    setNotice(null);
    setSending(false);
  }

  // The poller is keyed by Page/profile id + live id + token fingerprint, not
  // by the target object: the camera screen reloads the saved targets (fresh
  // objects, same token) when streaming toggles, and restarting on identity
  // wiped the shown comments mid-live. But a genuine reconnect mid-innings
  // (the sign-in expired, the scorer reconnected in Live setup) MUST restart
  // the poller with the fresh token at once — before, it kept serving the
  // expired token's error until chat was toggled off and on, so sign-in was
  // demanded again and again while the live ran fine (FAISAL, 2026-12-18).
  // The reset key above excludes the token, so shown comments survive.
  const targetRef = useRef<FbTarget | null>(target);
  useEffect(() => {
    targetRef.current = target;
  });
  const targetId = target?.id ?? null;
  let tokenFingerprint = 0;
  if (target) for (let i = 0; i < target.token.length; i++) tokenFingerprint = (tokenFingerprint * 31 + target.token.charCodeAt(i)) | 0;
  useEffect(() => {
    const t = targetRef.current;
    if (!enabled || !t || t.id !== targetId) return;
    const c = new FacebookChat({ target: t, liveId: liveId ?? null });
    chatRef.current = c;
    const sync = () => {
      setMessages(c.getMessages());
      setStatus(c.status);
      setNotice(c.notice);
      setSending(c.sending);
    };
    const unsub = c.subscribe(sync);
    c.start();
    return () => {
      unsub();
      c.stop();
      chatRef.current = null;
    };
  }, [enabled, targetId, liveId, tokenFingerprint]);

  const send = useCallback(async (text: string): Promise<string | null> => {
    const c = chatRef.current;
    if (!c) return 'Chat is not on.';
    return c.send(text);
  }, []);

  return { messages, status, notice, send, sending };
}

/* ---------------------------------------------------------------------------------------------
 * Facebook chat on a JOINED camera phone, relayed through the owner's phone.
 *
 * The camera phone never holds the Facebook token (it must not cross the
 * public MQTT brokers, locked or not — a locked token is still a token the
 * joined phone could unlock with the join secret and keep). Instead the
 * owner's phone polls Graph with its own account and answers this phone's
 * signed asks with a locked snapshot of comments; a reply goes back locked
 * and the owner posts it. See protocol.ts (FbChatRelaySnapshot) and host.ts.
 * ------------------------------------------------------------------------------------------- */

/**
 * Which connected Page/profile reads the comments: the one that made the
 * saved live, else the plan's pick, else — stream-key live with an account
 * connected — the first connected target, whose current live is then found.
 * One rule for the local camera screen and the owner's relay, so the two
 * phones can never disagree about whose comments these are.
 */
export function resolveFbChatTarget(opts: {
  savedTargetId?: string | null;
  planFacebook?: string | null;
  planTargetId?: string | null;
  targets: readonly FbTarget[];
}): FbTarget | null {
  return (
    opts.targets.find((t) => t.id === opts.savedTargetId) ??
    opts.targets.find((t) => t.id === opts.planTargetId) ??
    (opts.planFacebook === 'key' ? (opts.targets[0] ?? null) : null)
  );
}

/** How the joined camera phone talks to the owner about Facebook chat. */
export interface FbChatRelayTransport {
  poll: () => Promise<{ snapshot: FbChatRelaySnapshot } | { problem: string }>;
  /** Resolves null when the owner posted it, else the plain line to show. */
  send: (text: string) => Promise<string | null>;
}

/** Next relay poll delay; 0 = stop (the live's comments have ended). */
export function relayPollDelay(status: FbChatStatus, answered: boolean, quietStreak = 0): number {
  if (!answered) return FB_WAITING_POLL_MS;
  if (status === 'ended') return 0;
  if (status === 'error') return FB_RETRY_POLL_MS;
  // Same quiet ladder as the owner's own poller: each relay answer is a
  // full snapshot over MQTT, so a quiet chat must not ask every 5s.
  return fbQuietPollDelay(quietStreak);
}

/**
 * The relayed twin of useFacebookChat for a joined camera phone: same handle
 * shape, so the panel cannot tell (and does not need to) which phone holds
 * the account. Polls the owner only while enabled; a failed ask keeps the
 * last lines on screen and says why, then keeps trying on a slower beat.
 */
export function useRelayedFacebookChat(opts: { enabled: boolean; transport: FbChatRelayTransport | null }): FacebookChatHandle {
  const { enabled, transport } = opts;
  const [messages, setMessages] = useState<FbChatMessage[]>([]);
  const [status, setStatus] = useState<FbChatStatus>('idle');
  const [notice, setNotice] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const epochRef = useRef<number>(0);
  const confirmedLiveRef = useRef(false);
  const transportFailureStreakRef = useRef(0);
  /** Ids already seen + consecutive quiet answers, for the relay quiet ladder. */
  const seenIdsRef = useRef<Set<string>>(new Set());
  const quietStreakRef = useRef(0);
  const transportRef = useRef<FbChatRelayTransport | null>(transport);
  useEffect(() => {
    transportRef.current = transport;
  });
  // A different match's transport must never show the previous match's lines.
  const [prevTransport, setPrevTransport] = useState(transport);
  if (prevTransport !== transport) {
    setPrevTransport(transport);
    setMessages([]);
    setStatus('idle');
    setNotice(null);
    setSending(false);
  }

  const [prevEnabled, setPrevEnabled] = useState(enabled);
  if (prevEnabled !== enabled) {
    setPrevEnabled(enabled);
    setStatus(enabled ? 'waiting' : 'idle');
    if (!enabled) setNotice(null);
  }

  useEffect(() => {
    confirmedLiveRef.current = false;
    transportFailureStreakRef.current = 0;
    seenIdsRef.current = new Set();
    quietStreakRef.current = 0;
    if (!enabled || !transport) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      const t = transportRef.current;
      if (!alive || !t) return;
      const answer = await t.poll().catch(() => ({ problem: 'The owner’s phone is not answering. Its app must be open and online.' }));
      if (!alive) return;
      let delay: number;
      if ('snapshot' in answer) {
        const snap = answer.snapshot;
        // A new owner poller (new live, owner app restarted) starts a new
        // epoch: its lines replace, never merge into, the old live's.
        const newEpoch = !!(snap.epoch && epochRef.current && snap.epoch !== epochRef.current);
        if (newEpoch) {
          setMessages([...snap.messages]);
          seenIdsRef.current = new Set();
          quietStreakRef.current = 0;
        } else setMessages((prev) => mergeFbMessages(prev, snap.messages));
        if (snap.epoch) epochRef.current = snap.epoch;
        const fresh = snap.messages.some((m) => !seenIdsRef.current.has(m.id));
        for (const m of snap.messages) seenIdsRef.current.add(m.id);
        if (seenIdsRef.current.size > 500) seenIdsRef.current = new Set(snap.messages.map((m) => m.id));
        const streak = fresh ? 0 : quietStreakRef.current;
        quietStreakRef.current = fresh ? 0 : quietStreakRef.current + 1;
        if (snap.status === 'live') {
          confirmedLiveRef.current = true;
          transportFailureStreakRef.current = 0;
        }
        setStatus(snap.status);
        setNotice(snap.notice);
        delay = relayPollDelay(snap.status, true, streak);
      } else {
        // Joined camera: a momentary owner/MQTT miss must not flash an
        // error over comments that were flowing (same rule as local).
        transportFailureStreakRef.current += 1;
        if (confirmedLiveRef.current && transportFailureStreakRef.current <= 2) {
          setStatus('live');
          setNotice(null);
        } else {
          setStatus((prev) => (prev === 'live' ? 'live' : 'error'));
          setNotice(answer.problem);
        }
        delay = relayPollDelay('error', false);
      }
      if (alive && delay > 0) timer = setTimeout(() => void poll(), delay);
    };
    void poll();
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
    };
  }, [enabled, transport]);

  const send = useCallback(async (text: string): Promise<string | null> => {
    const t = transportRef.current;
    if (!t) return 'Chat is not on.';
    const clean = canonicalText(text);
    if (!clean) return 'Type a message first.';
    if (clean.length > MAX_FB_CHAT_TEXT) return `Keep it under ${String(MAX_FB_CHAT_TEXT)} letters.`;
    setSending(true);
    try {
      // The posted line comes back in the owner's next snapshot (marked
      // "mine" there), so nothing is invented locally; the poll loop picks
      // it up within a few seconds.
      return await t.send(clean);
    } catch {
      return 'Could not reach the owner’s phone. Check the connection and send again.';
    } finally {
      setSending(false);
    }
  }, []);

  return { messages, status, notice, send, sending };
}
