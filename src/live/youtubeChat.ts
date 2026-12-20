import AsyncStorage from '@react-native-async-storage/async-storage';
import { useCallback, useEffect, useRef, useState } from 'react';
import { insertYouTubeChat, listYouTubeChat, youTubeLiveChatId, YouTubeApiError } from '@/accounts/youtubeApi';
import { canonicalId, canonicalText , parseJsonText} from './inputLimits';

/**
 * The broadcast's own YouTube live chat, on the camera phone only: the operator reads
 * viewers' comments over the picture and can reply as the channel. It rides the app's
 * existing YouTube account connection (the same token that made the broadcast) — there
 * is deliberately no path for stream-key lives, whose key carries no account rights.
 *
 * Screen-only by construction: the panel is ordinary app UI over the camera picture,
 * exactly like the private team chat — nothing here touches the overlay capture or the
 * native stream, so chat can never appear on the broadcast or slow it down. Polling
 * never runs faster than the interval YouTube itself returns with each page, and
 * usually slower: a chat list call costs 5 quota units against a 10,000/day pool
 * shared with making and (critically) ending lives, so polling at the API's own
 * few-second pace for a whole match could eat the day and leave nothing to end
 * the live with. The pace below stays responsive while comments are actually
 * arriving, stretches out while the chat is quiet, backs off hard on refusals,
 * and caps its own rate as the session's poll count grows.
 */

export interface YtChatMessage {
  id: string;
  author: string;
  text: string;
  /** When YouTube says the message was posted (epoch ms; 0 when it gave no time). */
  at: number;
  /** Posted from this phone just now (the poll echo of it keeps this mark). */
  mine?: boolean;
}

/** Only recent lines are kept: the panel is for right now, not a log. */
export const MAX_YT_CHAT_MESSAGES = 100;
/** YouTube's own limit for one live chat message. */
export const MAX_YT_CHAT_TEXT = 200;

/**
 * The pace when YouTube gives no interval, and the floor/cap whatever it gives.
 * The floor is deliberately well above the few seconds YouTube usually asks
 * for: at 5 units a list call, a 5s pace over a 3-hour match is ~10,800 units
 * — the whole day's pool. 10s while comments are arriving is still responsive
 * on a camera phone, and the quiet/budget stretching below does the rest.
 */
export const DEFAULT_POLL_MS = 15_000;
export const MIN_POLL_MS = 10_000;
export const MAX_POLL_MS = 120_000;
/** Quiet-chat stretching: consecutive pages with nothing new step up this ladder. */
export const QUIET_POLL_STEPS_MS = [15_000, 20_000, 30_000, 45_000, 60_000] as const;
/**
 * Session quota cap, in list calls (×5 units each): past each mark the floor
 * rises, so a very long live (or a chat left on all day) can never keep
 * spending at the active rate. 600 calls ≈ 3,000 units; even the last tier
 * keeps checking every couple of minutes instead of stopping outright, and
 * plenty of the day's pool stays reserved for ending lives.
 */
export const CHAT_POLL_BUDGET_TIERS = [
  { afterPolls: 1400, minDelayMs: 120_000 },
  { afterPolls: 1000, minDelayMs: 60_000 },
  { afterPolls: 600, minDelayMs: 30_000 },
] as const;
/** While the chat is not ready yet (broadcast made, live not started), ask rarely. */
export const WAITING_POLL_MS = 30_000;
/** Faster retry while the broadcast is still transitioning to live (first ~minute). */
export const WAITING_FAST_POLL_MS = 10_000;
export const WAITING_FAST_ATTEMPTS = 6;
/** After waiting this many tries with no live chat, ask at the slowest beat. */
export const WAITING_SLOW_ATTEMPTS = 20;
export const WAITING_SLOW_POLL_MS = 60_000;
/** First backoff after a quota refusal; each repeat doubles it (see quotaBackoffMillis). */
export const QUOTA_POLL_MS = 60_000;
export const QUOTA_MAX_POLL_MS = 300_000;
/** First backoff after a rate refusal — shorter than quota, it clears sooner. */
export const RATE_POLL_MS = 30_000;
export const RATE_MAX_POLL_MS = 180_000;
/** After a plain failure (network, sign-in), retry on this slower beat, doubling on repeats. */
export const RETRY_POLL_MS = 30_000;
export const RETRY_MAX_POLL_MS = 180_000;

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);

/**
 * One chat item from YouTube, shaped into a message — or null when it carries no
 * readable text (joins, polls and other event kinds have no displayMessage and are
 * not comments). The response is a network payload: every field is checked.
 */
export function parseChatMessage(item: unknown): YtChatMessage | null {
  if (!isRecord(item)) return null;
  const snippet = isRecord(item.snippet) ? item.snippet : null;
  const authorDetails = isRecord(item.authorDetails) ? item.authorDetails : null;
  // The insert response carries textMessageDetails.messageText and may have no
  // displayMessage/authorDetails (part=snippet only) — without this fallback a
  // message sent from this phone never appeared until the poll echo, unmarked.
  const textDetails = snippet && isRecord(snippet.textMessageDetails) ? snippet.textMessageDetails : null;
  const text = typeof snippet?.displayMessage === 'string' ? snippet.displayMessage : textDetails?.messageText;
  // Bounded like every other network string: an unbounded id/author/text
  // rode into the panel (and the relay) whole. A truncated id could
  // collide with another message's, so an over-long one is refused.
  if (typeof item.id !== 'string' || !canonicalId(item.id) || item.id.length > 200) return null;
  if (typeof text !== 'string' || !canonicalText(text)) return null;
  const published = typeof snippet?.publishedAt === 'string' ? Date.parse(snippet.publishedAt) : NaN;
  return {
    id: canonicalId(item.id),
    author: typeof authorDetails?.displayName === 'string' && canonicalText(authorDetails.displayName) ? canonicalText(authorDetails.displayName).slice(0, 80) : 'YouTube viewer',
    text: canonicalText(text).slice(0, 500),
    at: Number.isFinite(published) ? published : 0,
  };
}

/** One page of chat: the readable messages, where to continue, and YouTube's own pace. */
export function parseChatListPage(json: unknown): { messages: YtChatMessage[]; nextPageToken?: string; pollingIntervalMillis?: number } {
  if (!isRecord(json)) return { messages: [] };
  const items = Array.isArray(json.items) ? json.items : [];
  const messages = items.map(parseChatMessage).filter((m): m is YtChatMessage => m !== null);
  return {
    messages,
    nextPageToken: typeof json.nextPageToken === 'string' && canonicalId(json.nextPageToken) && json.nextPageToken.length <= 4096 ? canonicalId(json.nextPageToken) : undefined,
    pollingIntervalMillis: typeof json.pollingIntervalMillis === 'number' && Number.isFinite(json.pollingIntervalMillis) ? json.pollingIntervalMillis : undefined,
  };
}

/**
 * Old + new into one list: a message id is kept once (the same page can be re-read,
 * and our own post echoes back through the poll), first copy wins so a local mark
 * like "mine" survives, and only the newest MAX_YT_CHAT_MESSAGES are kept.
 */
export function mergeChatMessages(existing: readonly YtChatMessage[], incoming: readonly YtChatMessage[]): YtChatMessage[] {
  // Dedupe within each side too, not just across: a page carrying the
  // same id twice rendered the line twice (duplicate keys), and an
  // all-duplicates page returned an over-cap list uncapped.
  const seen = new Set<string>();
  const merged: YtChatMessage[] = [];
  for (const m of [...existing, ...incoming]) {
    if (seen.has(m.id)) continue;
    seen.add(m.id);
    merged.push(m);
  }
  return merged.slice(-MAX_YT_CHAT_MESSAGES);
}

/**
 * The base delay before the next poll: YouTube's own interval is a floor we
 * never poll inside, raised to our slower minimum and capped so a huge API
 * interval cannot freeze the panel for minutes.
 */
export function pollDelayMillis(apiMillis: unknown): number {
  if (typeof apiMillis !== 'number' || !Number.isFinite(apiMillis) || apiMillis <= 0) return DEFAULT_POLL_MS;
  return Math.min(MAX_POLL_MS, Math.max(MIN_POLL_MS, Math.round(apiMillis)));
}

/**
 * The adaptive delay: the base pace, stretched while the chat is quiet
 * (quietStreak = consecutive pages with no new message) and floored higher
 * as this session's poll count passes each budget tier. A page with new
 * comments resets the streak, so an active chat is back at the responsive
 * base pace on the very next poll. Never faster than YouTube's interval.
 */
export function adaptivePollDelayMillis(apiMillis: unknown, quietStreak: number, pollsUsed: number): number {
  let delay = pollDelayMillis(apiMillis);
  if (quietStreak > 0) {
    const step = QUIET_POLL_STEPS_MS[Math.min(quietStreak, QUIET_POLL_STEPS_MS.length) - 1];
    delay = Math.max(delay, step);
  }
  for (const tier of CHAT_POLL_BUDGET_TIERS) {
    if (pollsUsed >= tier.afterPolls) {
      delay = Math.max(delay, tier.minDelayMs);
      break;
    }
  }
  return Math.min(MAX_POLL_MS, delay);
}

/**
 * Backoff after a refusal/failure: streak is how many in a row (1 = first).
 * Quota refusals start at a minute and double to five — hammering a spent
 * quota only spends the reserve the end-live calls need. Rate refusals and
 * plain failures start lower and cap lower; all reset on the next success.
 */
export function quotaBackoffMillis(kind: 'quota' | 'rate' | 'retry', streak: number): number {
  const [first, cap] =
    kind === 'quota' ? [QUOTA_POLL_MS, QUOTA_MAX_POLL_MS] : kind === 'rate' ? [RATE_POLL_MS, RATE_MAX_POLL_MS] : [RETRY_POLL_MS, RETRY_MAX_POLL_MS];
  const doublings = Math.max(0, Math.min(10, Math.floor(streak) - 1));
  return Math.min(cap, first * 2 ** doublings);
}

export type ChatErrorKind = 'chat-disabled' | 'chat-ended' | 'not-live' | 'quota' | 'rate' | 'auth' | 'invalid' | 'other';

/**
 * Why a chat call failed, from YouTube's own reason — the panel must tell "chat is
 * off" apart from "not live yet" and "too fast", so the reasons are never merged.
 */
export function classifyChatError(status: number, reason: string): ChatErrorKind {
  if (status === 401 || reason === 'authError') return 'auth';
  // Only a 404 that actually SAYS liveChatNotFound means "chat not live yet".
  // A bare 404 with no reason is not that: it is what Google returns for a
  // wrong endpoint path (our /liveChatMessages bug, FAISAL 2026-12-10/11), and
  // treating it as "not ready" hid the real failure behind "Starting…" for
  // minutes. Bare 404s fall through to 'other' so the panel shows the truth.
  switch (reason) {
    case 'liveChatDisabled':
      return 'chat-disabled';
    case 'liveChatEnded':
      return 'chat-ended';
    case 'liveChatNotFound':
      return 'not-live';
    case 'quotaExceeded':
    case 'dailyLimitExceeded':
      return 'quota';
    case 'rateLimitExceeded':
    case 'userRateLimitExceeded':
      return 'rate';
    case 'messageTextTooLong':
    case 'messageTextInvalid':
    case 'messageTextEmpty':
      return 'invalid';
    default:
      return 'other';
  }
}

/** The one plain line each failure kind shows in the panel. */
export function chatErrorText(kind: ChatErrorKind, apiMessage?: string): string {
  switch (kind) {
    case 'chat-disabled':
      return 'Chat is off for this live on YouTube. Turn on live chat in YouTube Studio to see comments here.';
    case 'chat-ended':
      return "This live's chat has ended.";
    case 'not-live':
      return 'YouTube chat is not ready yet — it starts when the live does.';
    case 'quota':
      return 'YouTube is limiting chat checks for a while. Comments will catch up on their own.';
    case 'rate':
      return 'Too fast for this chat — wait a few seconds.';
    case 'auth':
      return 'YouTube sign-in has expired. Reconnect YouTube in Settings, then turn chat off and on.';
    case 'invalid':
      return 'That message could not be posted.';
    default:
      return apiMessage ? `YouTube chat: ${apiMessage}` : 'YouTube chat hit a problem. It will keep trying.';
  }
}

/* ---------------------------------------------------------------------------------------------
 * The panel's own memory: whether it was left on, and how strong its glass was set.
 * ------------------------------------------------------------------------------------------- */

export interface YtChatPrefs {
  on: boolean;
  /** Glass strength 0–100: 0 = comments float on the picture, 100 = solid panel. */
  opacity: number;
}

export const DEFAULT_YT_CHAT_PREFS: YtChatPrefs = { on: false, opacity: 70 };

/** A stored opacity, made safe: a finite number rounded into 0–100; anything else is the default. */
export function clampOpacity(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_YT_CHAT_PREFS.opacity;
  return Math.min(100, Math.max(0, Math.round(value)));
}

/** Any parsed JSON (or garbage) shaped into valid chat prefs. */
export function sanitizeYtChatPrefs(raw: unknown): YtChatPrefs {
  const src = (isRecord(raw) ? raw : {}) as { on?: unknown; opacity?: unknown };
  return { on: src.on === true, opacity: clampOpacity(src.opacity) };
}

/** The panel background's alpha for a glass strength: the slider IS the opacity. */
export function glassAlpha(opacity: number): number {
  return clampOpacity(opacity) / 100;
}

const PREFS_KEY = 'cwm:ytChatPrefs';

export async function loadYtChatPrefs(): Promise<YtChatPrefs> {
  try {
    const raw = await AsyncStorage.getItem(PREFS_KEY);
    return raw ? sanitizeYtChatPrefs(parseJsonText(raw)) : DEFAULT_YT_CHAT_PREFS;
  } catch {
    return DEFAULT_YT_CHAT_PREFS;
  }
}

export async function saveYtChatPrefs(prefs: YtChatPrefs): Promise<void> {
  await AsyncStorage.setItem(PREFS_KEY, JSON.stringify(sanitizeYtChatPrefs(prefs))).catch(() => undefined);
}

/* ---------------------------------------------------------------------------------------------
 * The poller: one broadcast's chat. Pure network + timing, no UI — the hook below
 * mirrors it into React state, and the tests drive step() directly.
 * ------------------------------------------------------------------------------------------- */

export type YtChatStatus = 'idle' | 'waiting' | 'live' | 'ended' | 'disabled' | 'error';

export interface YouTubeChatDeps {
  broadcastId: string;
  /** The chat id when the session already carries one; otherwise it is read from YouTube. */
  liveChatId?: string | null;
  /** A fresh YouTube account token (the app's own connection); forceRefresh after a 401. */
  getToken: (forceRefresh?: boolean) => Promise<string>;
  fetch?: typeof fetch;
}

export class YouTubeChat {
  private messages: YtChatMessage[] = [];
  private readonly ownIds = new Set<string>();
  private readonly listeners = new Set<() => void>();
  private chatId: string | null;
  private pageToken: string | undefined;
  private token: string | null = null;
  /** After a 401 the next token must be forced fresh — the cached copy can be handed back dead. */
  private forceFreshToken = false;
  private notLiveStreak = 0;
  private otherStreak = 0;
  /** Consecutive pages with no new message — drives the quiet stretching. */
  private quietStreak = 0;
  /** List calls made this session — drives the budget-tier floors. */
  private pollsUsed = 0;
  /** Consecutive refusals/failures of each kind — drives the doubling backoffs. */
  private quotaStreak = 0;
  private rateStreak = 0;
  private retryStreak = 0;
  /** Comments have flowed at least once: one transient poll failure must not flash an error. */
  private confirmedLive = false;
  private transientStreak = 0;
  /** The last concrete reason chat could not connect, shown in the panel once waiting drags on. */
  private lastDetail: string | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private running = false;
  /** Bumped on stop and on (re)start: a poll that lands after either is dropped. */
  private generation = 0;
  status: YtChatStatus = 'idle';
  notice: string | null = null;
  sending = false;

  constructor(private readonly deps: YouTubeChatDeps) {
    this.chatId = deps.liveChatId || null;
  }

  getMessages(): YtChatMessage[] {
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

  private setStatus(status: YtChatStatus, notice: string | null): void {
    if (this.status === status && this.notice === notice) return;
    this.status = status;
    this.notice = notice;
    this.emit();
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    // A (re)start invalidates any step still in flight from a previous run, so
    // its late result can never land in the new run's list.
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

  private async tokenNow(gen: number): Promise<string | null> {
    if (this.token) return this.token;
    try {
      const token = await this.deps.getToken(this.forceFreshToken);
      this.forceFreshToken = false;
      if (gen !== this.generation) return null;
      this.token = token;
      return token;
    } catch {
      return null;
    }
  }

  /**
   * One poll cycle; returns how long to wait before the next one (0 = stop for good:
   * the chat ended or is off). A failed cycle never throws and never ends the loop
   * except for those two final states — the stream screen must not feel chat at all.
   * Every await is followed by a generation check: stop() (and a restart) bumps the
   * generation, so a cycle that lands late is dropped instead of applied.
   */
  /**
   * Calm connecting state while the chat is not provisioned/live yet — but never
   * a bare "Starting…" with no information: once waiting drags past a few tries,
   * the panel shows the concrete reason (no chat id from the broadcast yet, or
   * YouTube's own error) in a small second line.
   */
  private waitingStep(detail?: string): number {
    if (detail) this.lastDetail = detail;
    this.notLiveStreak += 1;
    const base =
      this.notLiveStreak > WAITING_SLOW_ATTEMPTS
        ? "Chat still isn't ready — check the live is running on YouTube. It will keep trying."
        : chatErrorText('not-live');
    const notice = this.notLiveStreak >= 4 && this.lastDetail ? `${base}\n(${this.lastDetail})` : base;
    this.setStatus('waiting', notice);
    // Each waiting try can cost a list call (5 units): quick only while the
    // broadcast is plausibly still transitioning, then slower and slower.
    if (this.notLiveStreak <= WAITING_FAST_ATTEMPTS) return WAITING_FAST_POLL_MS;
    return this.notLiveStreak <= WAITING_SLOW_ATTEMPTS ? WAITING_POLL_MS : WAITING_SLOW_POLL_MS;
  }

  /**
   * FAISAL, 2026-12-19: comments arrived, an error flashed, then comments
   * arrived again. Once chat has confirmed live, the first two consecutive
   * transient failures (network, a stale-token 401 that refresh could not
   * heal in-cycle, quota/rate, a momentary not-live read) keep the panel
   * Live with no error line and retry soon; only a persistent failure
   * (third in a row) is shown, truthfully. Before first success, failures
   * show at once as before.
   */
  private transientFailure(notice: string, delay: number, status: YtChatStatus = 'error', retryCapMs = 15_000): number {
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

  async step(): Promise<number> {
    const gen = this.generation;
    const f = this.deps.fetch ?? fetch;
    const token = await this.tokenNow(gen);
    if (gen !== this.generation) return 0;
    if (!token) {
      this.retryStreak += 1;
      return this.transientFailure(chatErrorText('auth'), quotaBackoffMillis('retry', this.retryStreak));
    }

    if (!this.chatId) {
      const found = await youTubeLiveChatId(this.deps.broadcastId, token, f).catch(() => null);
      if (gen !== this.generation) return 0;
      if (!found) return this.waitingStep('YouTube has not given a chat id for this broadcast yet — the broadcast may not be live on YouTube.');
      this.chatId = found;
    }

    let currentToken = token;
    let authRetried = false;
    for (;;) try {
      // Counted before the call: a refused list call still costs quota.
      this.pollsUsed += 1;
      const page = parseChatListPage(await listYouTubeChat(currentToken, this.chatId, this.pageToken, f));
      if (gen !== this.generation) return 0;
      this.pageToken = page.nextPageToken;
      let fresh = 0;
      if (page.messages.length) {
        const marked = page.messages.map((m) => (this.ownIds.has(m.id) ? { ...m, mine: true } : m));
        const known = new Set(this.messages.map((m) => m.id));
        fresh = marked.filter((m) => !known.has(m.id)).length;
        if (fresh) {
          this.messages = mergeChatMessages(this.messages, marked);
          this.emit();
        }
      }
      // A successful read means the chat is open, even when it is quiet right now.
      // New comments reset the pace to responsive; an empty (or all-duplicate)
      // page stretches it, and the budget tiers floor it as polls add up.
      this.quietStreak = fresh ? 0 : this.quietStreak + 1;
      this.notLiveStreak = 0;
      this.otherStreak = 0;
      this.quotaStreak = 0;
      this.rateStreak = 0;
      this.retryStreak = 0;
      this.confirmedLive = true;
      this.transientStreak = 0;
      this.lastDetail = null;
      this.setStatus('live', null);
      return adaptivePollDelayMillis(page.pollingIntervalMillis, this.quietStreak, this.pollsUsed);
    } catch (e) {
      if (gen !== this.generation) return 0;
      if (e instanceof YouTubeApiError) {
        const kind = classifyChatError(e.status, e.reason);
        switch (kind) {
          case 'not-live':
            // The broadcast's chat is not live yet. Keep the chat id: it came
            // from this broadcast's own snippet and does not change when the
            // live starts, so re-resolving it every try would just spend an
            // extra API call per waiting cycle. Only the page token resets.
            this.pageToken = undefined;
            if (this.confirmedLive && this.transientStreak < 2) {
              return this.transientFailure(chatErrorText('not-live'), WAITING_FAST_POLL_MS, 'waiting');
            }
            this.confirmedLive = false;
            this.transientStreak = 0;
            return this.waitingStep(`YouTube: ${String(e.status)} ${e.reason} — broadcast chat is not live yet.`);
          case 'chat-ended':
            this.setStatus('ended', chatErrorText('chat-ended'));
            return 0;
          case 'chat-disabled':
            this.setStatus('disabled', chatErrorText('chat-disabled'));
            return 0;
          case 'auth': {
            // The common intermittent case: the cached token expired
            // mid-match. Refresh and retry THIS poll at once instead of
            // flashing "sign-in expired" for 30s and then recovering.
            this.token = null;
            this.forceFreshToken = true;
            if (!authRetried) {
              authRetried = true;
              const fresh = await this.tokenNow(gen);
              if (gen !== this.generation) return 0;
              if (fresh) {
                currentToken = fresh;
                continue;
              }
            }
            this.retryStreak += 1;
            return this.transientFailure(chatErrorText('auth'), quotaBackoffMillis('retry', this.retryStreak));
          }
          case 'quota': {
            this.quotaStreak += 1;
            const delay = quotaBackoffMillis('quota', this.quotaStreak);
            // Backoff is never shortened (quota), only the error flash is held.
            return this.confirmedLive && this.transientStreak < 2
              ? this.transientFailure(chatErrorText('quota'), delay, 'live', delay)
              : (this.setStatus(this.status === 'live' ? 'live' : 'error', chatErrorText('quota')), delay);
          }
          case 'rate': {
            this.rateStreak += 1;
            const delay = quotaBackoffMillis('rate', this.rateStreak);
            return this.confirmedLive && this.transientStreak < 2
              ? this.transientFailure(chatErrorText('quota'), delay, 'live', delay)
              : (this.setStatus(this.status === 'live' ? 'live' : 'error', chatErrorText('quota')), delay);
          }
          default: {
            // Unclassified failure (including a bare 404 with no reason): show
            // YouTube's actual status/reason at once — never dress it up as
            // "not ready yet". After a few in a row the id we hold may be
            // stale, so forget it and re-resolve, still showing the reason.
            const detail = `YouTube error ${String(e.status)}${e.reason ? ` ${e.reason}` : ''}${e.message && e.message !== e.reason && !e.message.startsWith('YouTube error') ? `: ${e.message}` : ''}`;
            this.lastDetail = detail;
            this.otherStreak += 1;
            if (this.otherStreak >= 3) {
              this.otherStreak = 0;
              this.chatId = null;
              this.pageToken = undefined;
              this.setStatus('error', `${chatErrorText('other', detail)} Checking the chat id again…`);
              return WAITING_FAST_POLL_MS;
            }
            this.retryStreak += 1;
            return this.transientFailure(chatErrorText('other', detail), quotaBackoffMillis('retry', this.retryStreak));
          }
        }
      }
      this.retryStreak += 1;
      return this.transientFailure('Could not reach YouTube. Chat will keep trying.', quotaBackoffMillis('retry', this.retryStreak));
    }
  }

  /**
   * Posts one line as the channel. Returns null when it went out, else the one plain
   * line to show — a failed post is always explained, never swallowed.
   */
  async send(rawText: string): Promise<string | null> {
    const text = canonicalText(rawText);
    if (!text) return 'Type a message first.';
    if (text.length > MAX_YT_CHAT_TEXT) return `Keep it under ${String(MAX_YT_CHAT_TEXT)} letters — that is YouTube's own limit.`;
    if (!this.chatId) return 'Chat is not ready yet — it starts when the live does.';
    if (this.status === 'ended') return chatErrorText('chat-ended');
    if (this.status === 'disabled') return chatErrorText('chat-disabled');
    if (this.sending) return 'One message at a time — sending…';
    const gen = this.generation;
    const token = await this.tokenNow(gen);
    if (!token) return chatErrorText('auth');
    this.sending = true;
    this.emit();
    try {
      const created = parseChatMessage(await insertYouTubeChat(token, this.chatId, text, this.deps.fetch ?? fetch));
      if (created) {
        this.ownIds.add(created.id);
        this.messages = mergeChatMessages(this.messages, [{ ...created, mine: true }]);
      }
      return null;
    } catch (e) {
      if (e instanceof YouTubeApiError) {
        const kind = classifyChatError(e.status, e.reason);
        if (kind === 'chat-ended') this.setStatus('ended', chatErrorText('chat-ended'));
        if (kind === 'chat-disabled') this.setStatus('disabled', chatErrorText('chat-disabled'));
        if (kind === 'auth') { this.token = null; this.forceFreshToken = true; }
        return chatErrorText(kind, e.message);
      }
      return 'Could not reach YouTube. Check the connection and send again.';
    } finally {
      this.sending = false;
      this.emit();
    }
  }
}

export interface YouTubeChatHandle {
  messages: YtChatMessage[];
  status: YtChatStatus;
  /** The current plain line about chat itself (waiting, ended, a failure), when there is one. */
  notice: string | null;
  sending: boolean;
  /** Posts a line; resolves to the line to show when it did not go out, else null. */
  send: (text: string) => Promise<string | null>;
}

/**
 * One broadcast's chat for the camera screen. The poller lives in a ref keyed by the
 * broadcast and runs only while `enabled` (the operator's toggle) and a broadcast
 * exists; state is only ever set from its subscription, never in the effect body.
 */
export function useYouTubeChat(opts: { enabled: boolean; broadcastId: string | null; liveChatId?: string | null; getToken: (forceRefresh?: boolean) => Promise<string> }): YouTubeChatHandle {
  const { enabled, broadcastId, liveChatId } = opts;
  const getTokenRef = useRef(opts.getToken);
  useEffect(() => {
    getTokenRef.current = opts.getToken;
  }, [opts.getToken]);
  const chatRef = useRef<YouTubeChat | null>(null);
  const key = enabled && broadcastId ? broadcastId : '';
  const [prevKey, setPrevKey] = useState(key);
  const [messages, setMessages] = useState<YtChatMessage[]>([]);
  const [status, setStatus] = useState<YtChatStatus>('idle');
  const [notice, setNotice] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  // A new broadcast (or the toggle going off) means a new chat: drop the old lines
  // while rendering, like the team chat does, instead of flashing the previous live's.
  if (prevKey !== key) {
    setPrevKey(key);
    setMessages([]);
    setStatus('idle');
    setNotice(null);
    setSending(false);
  }

  useEffect(() => {
    if (!enabled || !broadcastId) return;
    const c = new YouTubeChat({ broadcastId, liveChatId: liveChatId ?? null, getToken: (force) => getTokenRef.current(force) });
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
  }, [enabled, broadcastId, liveChatId]);

  const send = useCallback(async (text: string): Promise<string | null> => {
    const c = chatRef.current;
    if (!c) return 'Chat is not on.';
    return c.send(text);
  }, []);

  return { messages, status, notice, send, sending };
}
