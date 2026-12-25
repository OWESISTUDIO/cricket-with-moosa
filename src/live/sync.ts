import type { MatchEvent, MatchSetup } from '@/engine/types';
import { BROKERS } from './brokers';
import { MqttClient } from './mqtt';
import { isCardLive } from './staleness';
import { randomId, randomInt } from './random';
import { sanitizeSetupLogos } from '@/team/teamLogo';
import { cleanWatchLinks, fitsPayload, isWatchLinks, keepNewest, canonicalText, canonicalId, canonicalCode, canonicalEnum, canonicalTrim, canonicalTime, canonicalNumber, canonicalBool, canonicalStamp, healColour, nameKeyOf , parseJsonText} from './inputLimits';

export { cleanWatchLinks } from './inputLimits';

export { randomId } from './random';

export { BROKERS } from './brokers';

/**
 * What a live link carries: everything a viewer needs to rebuild the scoreboard itself. The
 * viewer replays the events with the same engine as the scorer, so both always agree.
 */

/**
 * One highlight of a YouTube-streamed match, as the scorer's phone publishes
 * it inside the snapshot (item 93): a big moment (a four, a six, a wicket)
 * and, when the phone can honestly place it, the second of the YouTube
 * video it happens at. `t` is derived on the scorer's phone from the ball's
 * scored time against the stream recording's start — a moment scored before
 * the recording began, or a match with no recording times, carries no `t`
 * and simply opens the video. Viewers never compute timestamps themselves:
 * everything they need rides in this list.
 */
export interface SnapshotHighlight {
  kind: 'four' | 'six' | 'wicket';
  /** "12.3" — the over after the ball, as the scorer sees it. */
  over: string;
  /** One line: "Ahmed Raza hits Bilal Khan for six." */
  text: string;
  /** Seconds into the YouTube video, when honestly known. */
  t?: number;
}

export interface LiveSnapshot {
  v: 1;
  /**
   * Delta-protocol sequence number (see LiveDelta below): every state
   * message the scorer sends — full snapshot or small delta — takes the
   * next number, so a receiver can dedupe the two brokers' copies, spot
   * a gap, and ask for a full snapshot. Absent on snapshots from app
   * 1.0.63 and older, which receivers accept exactly as before; older
   * receivers ignore the field and keep reading full snapshots.
   */
  q?: number;
  setup: MatchSetup;
  events: MatchEvent[];
  scoreRevision?: string;
  designId: string;
  teamColours: [string, string];
  updatedAt: number;
  /**
   * When the latest ball was scored on the scorer's phone (see live/staleness):
   * the live page shows one plain line when it is over an hour old, instead of
   * faking a live pulse for a match nobody is scoring. Absent on snapshots
   * from older app versions, which simply show no such line.
   */
  lastScoringAt?: number;
  /** The big moments of a YouTube-streamed match (item 93), newest state of the list. */
  highlights?: SnapshotHighlight[];
  /** When a second phone is joined, what that phone does ('score' or 'camera'). */
  helper?: 'score' | 'camera';
  /** Which camera angle is live (1 = main camera, 2 = second camera), when two are joined. */
  angle?: 1 | 2;
  /** Where the match is live on video (YouTube, Facebook), when it is. */
  watch?: [string, string];
  /**
   * The day the match is planned for (ms at local midnight), as the scorer set it in
   * Create Match step 3. Display-only for viewers who join before the first ball (the
   * live screen's pre-start panel); it is not part of the scoring setup, so it never
   * reaches the engine. Starting the match clears it on the scorer's phone, so a
   * started match's newer snapshots stop carrying it.
   */
  scheduledDay?: number;
  /** The planned start time as 'HH:MM' (24h), when one was picked with the day. */
  scheduledTime?: string;
  /** Where the match is played, when the creator named a ground. */
  venue?: string;
}

/**
 * A match in the public list every app user sees: small, no personal data — the teams, the
 * score and, when the match is live on video, where to watch it.
 */
export interface PublicCard {
  v: 1;
  code: string;
  title: string;
  teams: [
    { name: string; short: string; colour: string; code?: string },
    { name: string; short: string; colour: string; code?: string },
  ];
  overs: number;
  /** The batting side's score, e.g. "LHR 124/3 (14.2)"; empty before the first ball. */
  score: string;
  watch?: [string, string];
  updatedAt: number;
  /**
   * When the latest ball was scored on the creator's phone (see live/staleness).
   * The Live list ages a card out on THIS, not on updatedAt: republishes (poll
   * votes, watch links, look changes) move updatedAt without a ball being
   * bowled, and must not keep an abandoned match listed. Absent on cards from
   * older app versions, which fall back to updatedAt as the list always did.
   */
  lastScoringAt?: number;
}

const publicTopic = (code: string) => `cricketwithmoosa/v1/public/${canonicalCode(code)}`;
const PUBLIC_ALL = 'cricketwithmoosa/v1/public/+';
/**
 * A conservative cap for a published live snapshot. Public brokers silently drop messages
 * over their size limit (and QoS 0 never tells us), so anything bigger is skipped rather
 * than published — see LivePublisher.publish. 200_000 bytes sits under the common limits
 * while leaving room for a long match's full event list.
 */
const MAX_SNAPSHOT_BYTES = 200_000;
export const MAX_DIRECTORY_CARDS = 500;
const MAX_CARD_BYTES = 8_192;

/** How often an open directory re-checks card staleness (see watchDirectory). */
const DIRECTORY_TICK_MS = 60 * 1000;

/**
 * Clock-skew window: how far ahead of this phone's clock a live timestamp may be before it is
 * treated as an attack, not skew. Phones' clocks drift, so a small window is needed — but a
 * snapshot or card dated far in the future used to win every "newest wins" comparison
 * forever, blocking all real updates for the rest of the session (issue #2), and a
 * future-dated card's negative age made it look fresh forever (issue #4). Both are rejected
 * past this window.
 *
 * This is NOT authentication. Anyone who knows the 6-letter live code can still publish a
 * fake snapshot or card with a *current* timestamp and it will be accepted — the public
 * brokers have no write access control and the payload carries no signature. A real fix
 * needs a separate write secret / owner key that the broker (or a server of ours) checks,
 * which is a breaking protocol change: every scorer and viewer would have to upgrade
 * together. This window only stops the far-future timestamp trick, the cheapest spoof.
 */
export const CLOCK_SKEW_MS = 2 * 60 * 1000;

/**
 * Issue 43: a scorer phone whose clock runs fast (automatic time off)
 * had every snapshot/card rejected past the 2-minute window — viewers
 * sat on "waiting" with no reason anywhere. A plausible clock error
 * (up to 12 h) is now tolerated and CLAMPED to the skew window on
 * read, so it cannot win newest-wins forever; only a far-future
 * stamp (the spoof shape) is still rejected outright.
 */
export const MAX_CLOCK_SKEW_MS = 12 * 3600_000;

/** A future stamp clamped into the skew window (issue 43). */
export const clampFutureStamp = (at: number, now: number = Date.now()): number =>
  Math.min(at, now + CLOCK_SKEW_MS);

/** One team on a public card: the directory renders name and colour unconditionally, so a
 * null or wrongly-typed team entry used to throw on render. Bounds mirror isTeam/isPlayer
 * (short ≤ 12, name ≤ 120); colour is a short string, not a validated colour — any string
 * the app itself wrote is one. Empty strings are allowed: they render as blank, never crash. */
function isCardTeam(x: unknown): boolean {
  return (
    isRecord(x) &&
    isStr(x.name) &&
    x.name.length <= 120 &&
    isStr(x.short) &&
    canonicalText(x.short).length > 0 &&
    x.short.length <= 12 &&
    isStr(x.colour) &&
    canonicalId(x.colour).length > 0 &&
    x.colour.length <= 64 &&
    // Issue 44: the followed team's stable code, when the publisher
    // knows it. Optional — older cards carry none.
    (x.code === undefined || (isStr(x.code) && /^[A-Z0-9]{6}$/.test(canonicalCode(x.code))))
  );
}

/**
 * A live code is 6 characters, as newLiveCode() makes them (its alphabet is a subset of
 * A-Z0-9; join.tsx likewise only checks length 6). Upper-cased first, as the topics are.
 */
const LIVE_CODE_PATTERN = /^[A-Z0-9]{6}$/;

export function isCard(value: unknown): value is PublicCard {
  const v = value as Partial<PublicCard> | null;
  if (!v || v.v !== 1 || typeof v.code !== 'string' || !LIVE_CODE_PATTERN.test(canonicalCode(v.code)) || !isNum(v.updatedAt) || !Array.isArray(v.teams) || v.teams.length !== 2) return false;
  // A card dated ahead of now is not "fresh": the old freshness check (age < 4h) treated a
  // negative age as fresh forever. Reject anything past the clock-skew window.
  if (v.updatedAt > Date.now() + MAX_CLOCK_SKEW_MS) return false;
  // The directory dereferences teams[0].name/.colour and calls score.replace(...) with no
  // error boundary, so every field it touches must be the right shape here: a card with
  // teams:[null,null] or a numeric score/title used to pass and crash the screen on render.
  if (v.updatedAt <= 0) return false;
  if (!v.teams.every(isCardTeam)) return false;
  const cardNames = v.teams.map((t) => nameKeyOf(t.name));
  // A blank side/title renders as an unnamed row nobody can tell apart;
  // the stored record heals both (normalizeMatch), so a blank one on the
  // wire is a spoof/damaged publisher, like a duplicate name.
  if (!cardNames[0] || !cardNames[1] || cardNames[0] === cardNames[1]) return false;
  if (!isStr(v.title) || !canonicalText(v.title) || v.title.length > 200) return false;
  if (!isStr(v.score) || v.score.length > 200) return false;
  if (!isIntIn(v.overs, 1, 200)) return false;
  if (v.watch !== undefined && !isWatchLinks(v.watch) && !(Array.isArray(v.watch) && (v.watch as unknown[]).length === 2 && (v.watch as unknown[]).every((w) => typeof w === 'string') && isWatchLinks((v.watch as string[]).map((w) => canonicalTrim(w))))) return false;
  // The staleness stamp gets the same far-future rejection as updatedAt: a
  // year-3000 stamp would otherwise read as "just scored" forever and defeat
  // the abandoned-match rule entirely.
  if (v.lastScoringAt !== undefined && (!isNum(v.lastScoringAt) || v.lastScoringAt < 0 || v.lastScoringAt > Date.now() + MAX_CLOCK_SKEW_MS)) return false;
  return true;
}

/** A card as the directory shows it: canonical code, trimmed display fields, healed watch pair. */
export function cleanPublicCard(card: PublicCard, code = canonicalCode(card.code)): PublicCard {
  card.v = 1;
  card.code = code;
  // Issue 43: clamp a fast-clock stamp into the skew window.
  card.updatedAt = clampFutureStamp(canonicalStamp(card.updatedAt));
  card.overs = canonicalNumber(card.overs);
  if (card.lastScoringAt !== undefined) card.lastScoringAt = clampFutureStamp(canonicalStamp(card.lastScoringAt));
  card.title = canonicalText(card.title);
  card.score = canonicalText(card.score);
  card.teams = card.teams.map((t) => ({
    name: canonicalText(t.name), short: canonicalText(t.short), colour: healColour(t.colour),
    ...(t.code ? { code: canonicalCode(t.code) } : {}),
  })) as PublicCard['teams'];
  const watch = cleanWatchLinks(card.watch);
  if (watch[0] || watch[1]) card.watch = watch;
  else delete card.watch;
  return card;
}

/**
 * Everyone's live matches, newest first, as they come and go. A card is only
 * listed while scoring is actually happening in its match (see live/staleness):
 * an abandoned match ages out an hour after its last ball even though its
 * retained card is still on the broker, and a fresh ball brings it straight
 * back. The visible list is re-checked on a timer, so a match that crosses
 * the hour while this list sits open drops off without a reload.
 */
export function watchDirectory(onCards: (cards: PublicCard[]) => void, onConnected?: (connected: boolean) => void): () => void {
  const cards = new Map<string, PublicCard>();
  const up = new Set<number>();
  let active = true;
  let lastSignature: string | null = null;
  const emit = () => {
    if (!active) return;
    for (const [code, card] of cards) if (!isCardLive(card, Date.now())) cards.delete(code);
    const list = [...cards.values()].sort((a, b) => b.updatedAt - a.updatedAt);
    // The timer below re-runs this every minute; only a real change in what
    // is listed (a card arriving, updated, removed, or aged out) is emitted.
    const signature = list.map((c) => `${c.code}:${String(c.updatedAt)}:${String(c.lastScoringAt ?? 0)}`).join('|');
    if (signature === lastSignature) return;
    lastSignature = signature;
    onCards(list);
  };
  const clients = BROKERS.map(
    (url, i) =>
      new MqttClient({
        url,
        clientId: randomId('cwm-d'),
        onStatus: (connected) => {
          if (!active) return;
          if (connected) up.add(i);
          else up.delete(i);
          onConnected?.(up.size > 0);
        },
        onMessage: (topic, payload) => {
          if (!active) return;
          const code = topic.split('/').pop() ?? '';
          if (!LIVE_CODE_PATTERN.test(code) || topic !== publicTopic(code) || !fitsPayload(payload, MAX_CARD_BYTES)) return;
          if (!payload) {
            if (cards.delete(code)) emit();
            return;
          }
          // Both brokers carry the same card: the second copy (and any
          // older one) is dropped on its cheap stamp alone, without a
          // full parse + validate of a payload already judged.
          const old = cards.get(code);
          if (old && isStaleStamp(payloadUpdatedAt(payload), old.updatedAt)) return;
          try {
            const parsed: unknown = parseJsonText(payload);
            if (!isCard(parsed) || canonicalCode(parsed.code) !== code) return;
            cleanPublicCard(parsed, code);
            if (!old || parsed.updatedAt > old.updatedAt) {
              if (!isCardLive(parsed, Date.now())) {
                cards.delete(code);
                emit();
                return;
              }
              if (keepNewest(cards, code, parsed, MAX_DIRECTORY_CARDS)) emit();
            }
          } catch {
            // Anything malformed on a public broker is ignored.
          }
        },
      }),
  );
  for (const c of clients) c.subscribe(PUBLIC_ALL);
  const tick = setInterval(emit, DIRECTORY_TICK_MS);
  return () => {
    active = false;
    clearInterval(tick);
    for (const c of clients) c.close();
  };
}

/** Two free public brokers; the scorer publishes to both, viewers read whichever is newer. */

const topicFor = (code: string) => `cricketwithmoosa/v1/${canonicalCode(code)}/state`;
/** Small per-ball deltas for new receivers; older apps never subscribe, so they never see one. */
const deltaTopicFor = (code: string) => `cricketwithmoosa/v1/${canonicalCode(code)}/delta`;
/** A receiver that spotted a sequence gap asks here for a fresh full snapshot. */
const requestTopicFor = (code: string) => `cricketwithmoosa/v1/${canonicalCode(code)}/req`;

/**
 * DELTA PROTOCOL (chosen over a protocol gate, so no feature breaks):
 * the retained `state` topic still carries the FULL snapshot exactly as
 * app 1.0.63 expects — it is just no longer sent on every ball. A ball
 * (or a batter/bowler pick, a speed stamp) goes out as one small delta
 * (~100-300 bytes) on the `delta` topic with the next sequence number.
 * The full snapshot is sent on: first publish (join), over end /
 * innings break, a ~20 s heartbeat while deltas have gone out since
 * the last full, finish, any design/colours/logo/watch/helper/angle/
 * schedule change, undo/edit (anything that is not a plain append),
 * a receiver's gap request, and reconnect. So a 1.0.63 viewer keeps
 * working with no update message — its score is at most one heartbeat
 * (~20 s, usually one over) behind — and a new viewer is instant.
 * A new receiver watching a 1.0.63 scorer simply gets full snapshots
 * with no `q`, accepted exactly as before.
 */
export interface LiveDelta {
  v: 2;
  /** Sequence number, shared with full snapshots (LiveSnapshot.q). */
  q: number;
  /** The snapshot's updatedAt after this delta. */
  at: number;
  /** Events appended since the previous state message. */
  e?: MatchEvent[];
  /** One event replaced in place — only ever a ball's speed stamp. */
  r?: { i: number; e: MatchEvent };
  /** lastScoringAt after this delta, when it moved. */
  ls?: number;
  /** scoreRevision after this delta, when it moved (joining scorer's base check). */
  sr?: string;
  /** Highlights appended since the previous state message. */
  h?: SnapshotHighlight[];
}

/** Full-snapshot heartbeat while deltas are flowing: bounds how far a 1.0.63 viewer can lag. */
export const DELTA_HEARTBEAT_MS = 20_000;
/** A delta bigger than this is not a delta: the full snapshot goes instead. */
export const DELTA_MAX_BYTES = 4_096;
const DELTA_MAX_EVENTS = 64;

const sameJson = (a: unknown, b: unknown): boolean => a === b || JSON.stringify(a) === JSON.stringify(b);

/** A ball that counts toward the over (wides and no-balls do not). */
const isLegalBall = (e: MatchEvent): boolean =>
  e.type === 'ball' && e.extra !== 'wide' && e.extra !== 'noball';

/**
 * The small change from `prev` to `next`, or null when the change is
 * not delta-shaped and the full snapshot must go: undo (events
 * shrank), an edit that is not a lone speed stamp, a design/colours/
 * logo/setup/watch/helper/angle/schedule change, highlights rewritten
 * rather than appended. Pure and exported for tests.
 */
export function diffSnapshot(prev: LiveSnapshot, next: LiveSnapshot): Omit<LiveDelta, 'v' | 'q' | 'at'> | null {
  if (
    !sameJson(prev.setup, next.setup) ||
    prev.designId !== next.designId ||
    !sameJson(prev.teamColours, next.teamColours) ||
    prev.helper !== next.helper ||
    prev.angle !== next.angle ||
    !sameJson(prev.watch, next.watch) ||
    prev.scheduledDay !== next.scheduledDay ||
    prev.scheduledTime !== next.scheduledTime ||
    prev.venue !== next.venue
  ) return null;
  if ((prev.lastScoringAt !== undefined && next.lastScoringAt === undefined) ||
      (prev.scoreRevision !== undefined && next.scoreRevision === undefined)) return null;

  const delta: Omit<LiveDelta, 'v' | 'q' | 'at'> = {};
  if (next.lastScoringAt !== undefined && next.lastScoringAt !== prev.lastScoringAt) delta.ls = next.lastScoringAt;
  if (next.scoreRevision !== undefined && next.scoreRevision !== prev.scoreRevision) delta.sr = next.scoreRevision;

  const prevH = prev.highlights ?? [];
  const nextH = next.highlights ?? [];
  if (nextH.length < prevH.length) return null;
  for (let i = 0; i < prevH.length; i++) if (!sameJson(prevH[i], nextH[i])) return null;
  if (nextH.length > prevH.length) delta.h = nextH.slice(prevH.length);

  const a = prev.events;
  const b = next.events;
  if (b.length < a.length) return null; // undo
  if (b.length === a.length) {
    let at = -1;
    for (let i = 0; i < a.length; i++) {
      if (a[i] === b[i] || sameJson(a[i], b[i])) continue;
      if (at >= 0) return null; // more than one event moved: an edit, full goes
      at = i;
    }
    if (at >= 0) {
      const before = a[at] as MatchEvent;
      const after = b[at] as MatchEvent;
      // The one in-place change a ball makes after the fact is its
      // speed stamp landing; anything else is an edit and goes full.
      if (before.type !== 'ball' || after.type !== 'ball') return null;
      const { speedKmh: _was, ...restBefore } = before;
      const { speedKmh: _now, ...restAfter } = after;
      if (!sameJson(restBefore, restAfter)) return null;
      delta.r = { i: at, e: after };
    }
    return delta;
  }
  if (b.length - a.length > DELTA_MAX_EVENTS) return null;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i] && !sameJson(a[i], b[i])) return null; // prefix rewritten: edit/undo+redo
  }
  delta.e = b.slice(a.length);
  return delta;
}

/**
 * True when the appended events close an over (or an innings): the
 * full snapshot goes then, so a 1.0.63 viewer is never more than an
 * over behind even inside the heartbeat window.
 */
export function overCompleted(prev: LiveSnapshot, next: LiveSnapshot): boolean {
  const appended = next.events.slice(prev.events.length);
  if (appended.some((e) => e.type === 'end-innings' || e.type === 'super-over' || e.type === 'openers')) return true;
  if (!appended.some(isLegalBall)) return false;
  const perOver = next.setup.rules.ballsPerOver;
  if (!Number.isInteger(perOver) || perOver < 1) return false;
  let legal = 0;
  for (let i = next.events.length - 1; i >= 0; i--) {
    const e = next.events[i] as MatchEvent;
    if (e.type === 'openers' || e.type === 'end-innings' || e.type === 'super-over') break;
    if (isLegalBall(e)) legal++;
  }
  return legal > 0 && legal % perOver === 0;
}

/** A delta off the public broker is untrusted like a snapshot: shape-check before applying. */
export function isLiveDelta(value: unknown): value is LiveDelta {
  const v = value as Partial<LiveDelta> | null;
  if (!v || v.v !== 2 || !isIntIn(v.q, 1, Number.MAX_SAFE_INTEGER) || !isNum(v.at)) return false;
  if (v.at <= 0 || v.at > Date.now() + MAX_CLOCK_SKEW_MS) return false;
  if (v.e !== undefined && (!Array.isArray(v.e) || v.e.length === 0 || v.e.length > DELTA_MAX_EVENTS || !v.e.every(isMatchEvent))) return false;
  if (v.r !== undefined && (!isRecord(v.r) || !isIntIn(v.r.i, 0, 10_000) || !isMatchEvent(v.r.e))) return false;
  if (v.e !== undefined && v.r !== undefined) return false;
  if (v.ls !== undefined && (!isNum(v.ls) || v.ls < 0 || v.ls > Date.now() + MAX_CLOCK_SKEW_MS)) return false;
  if (v.sr !== undefined && (!isStr(v.sr) || !canonicalId(v.sr) || v.sr.length > 100)) return false;
  if (v.h !== undefined && !isHighlights(v.h)) return false;
  return true;
}

/** The snapshot after a delta, or null when the delta does not fit it (wrong base). */
export function applyLiveDelta(snap: LiveSnapshot, delta: LiveDelta): LiveSnapshot | null {
  let events = snap.events;
  if (delta.e) {
    if (events.length + delta.e.length > 10_000) return null;
    const cleaned = delta.e.map((e) => cleanMatchEvent(e));
    if (cleaned.some((e) => e === null)) return null;
    events = [...events, ...(cleaned as MatchEvent[])];
  }
  if (delta.r) {
    if (delta.r.i >= events.length) return null;
    const cleaned = cleanMatchEvent(delta.r.e);
    if (!cleaned) return null;
    events = events.map((e, i) => (i === delta.r?.i ? cleaned : e));
  }
  const next: LiveSnapshot = {
    ...snap,
    q: delta.q,
    events,
    updatedAt: clampFutureStamp(canonicalStamp(delta.at)),
  };
  if (delta.ls !== undefined) next.lastScoringAt = clampFutureStamp(canonicalStamp(delta.ls));
  if (delta.sr !== undefined) next.scoreRevision = canonicalId(delta.sr);
  if (delta.h?.length) {
    const highlights = [...(snap.highlights ?? []), ...delta.h.map((h) => ({
      kind: canonicalEnum(String(h.kind)) as SnapshotHighlight['kind'],
      over: canonicalId(h.over),
      text: canonicalText(h.text),
      ...(h.t !== undefined ? { t: canonicalNumber(h.t) } : {}),
    }))];
    if (highlights.length > 80) return null;
    next.highlights = highlights;
  }
  return next;
}

/** Short, unambiguous match codes (no 0/O, 1/I/L). */
export function newLiveCode(): string {
  const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  return Array.from({ length: 6 }, () => alphabet[randomInt(alphabet.length)]).join('');
}

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const isStr = (x: unknown): x is string => typeof x === 'string';
const isNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const isIntIn = (x: unknown, min: number, max: number): boolean => typeof x === 'number' && Number.isInteger(x) && x >= min && x <= max;

function isPlayer(x: unknown): boolean {
  return isRecord(x) && isStr(x.id) && canonicalId(x.id).length > 0 && x.id.length <= 128 && isStr(x.name) && x.name.length <= 120;
}

function isTeam(x: unknown): boolean {
  if (!isRecord(x) || !isStr(x.name) || x.name.length > 120 || !isStr(x.short) || !canonicalText(x.short) || x.short.length > 12 || !Array.isArray(x.players)) return false;
  if (x.players.length === 0 || x.players.length > 30 || !x.players.every(isPlayer)) return false;
  const ids = new Set<string>();
  const names = new Set<string>();
  for (const p of x.players as { id: string; name: string }[]) {
    if (ids.has(canonicalId(p.id))) return false;
    ids.add(canonicalId(p.id));
    // Same rule updatePlayers enforces on the owner's phone: two
    // same-named players on a side (space/case variants) merge in
    // stats/graphics into one person.
    const key = nameKeyOf(p.name);
    if (!key || names.has(key)) return false;
    names.add(key);
  }
  if (x.logoUrl !== undefined && !isStr(x.logoUrl)) return false; // length bounded by payload cap + sanitizeSetupLogos
  return true;
}

function isRules(x: unknown): boolean {
  return (
    isRecord(x) &&
    isIntIn(x.ballsPerOver, 1, 12) &&
    isIntIn(x.wideRuns, 0, 10) &&
    isIntIn(x.noBallRuns, 0, 10) &&
    typeof x.freeHit === 'boolean' &&
    typeof x.lastManStands === 'boolean'
  );
}

function isSetup(x: unknown): boolean {
  if (
    !isRecord(x) ||
    !isStr(x.id) ||
    canonicalId(x.id).length === 0 ||
    x.id.length > 128 ||
    !isStr(x.title) ||
    x.title.length > 200 ||
    !Array.isArray(x.teams) ||
    x.teams.length !== 2 ||
    !x.teams.every(isTeam) ||
    !isIntIn(x.overs, 1, 200) ||
    (x.battingFirst !== 0 && x.battingFirst !== 1) ||
    !isRules(x.rules)
  ) {
    return false;
  }
  // Player ids are global in the engine's lookups: the same id on both
  // sides made a batter/bowler resolve to the wrong team's player.
  const teamNames = (x.teams as { name: string }[]).map((t) => nameKeyOf(t.name));
  if (!teamNames[0] || !teamNames[1] || teamNames[0] === teamNames[1]) return false;
  if (!canonicalText(x.title as string)) return false;
  const allIds = new Set<string>();
  for (const t of x.teams as { players: { id: string }[] }[]) {
    for (const pl of t.players) {
      if (allIds.has(canonicalId(pl.id))) return false;
      allIds.add(canonicalId(pl.id));
    }
  }
  if (x.toss !== undefined) {
    const choseRaw = (x.toss as { chose?: unknown } | null)?.chose;
    const chose = typeof choseRaw === 'string' ? canonicalEnum(choseRaw) : '';
    if (!isRecord(x.toss) || (x.toss.winner !== 0 && x.toss.winner !== 1) || (chose !== 'bat' && chose !== 'bowl')) return false;
  }
  // The rain-revision fields reach replay arithmetic unchecked otherwise:
  // a string/huge targetOverride or dls quota from a spoofed snapshot
  // poisoned the chase equation (NaN target, innings never closing).
  if (x.targetOverride !== undefined && !isIntIn(x.targetOverride, 1, 100_000)) return false;
  if (x.dls !== undefined) {
    if (!isRecord(x.dls) || !isIntIn(x.dls.innings1Overs, 1, 200)) return false;
    if (!isNum(x.dls.team2Resource) || x.dls.team2Resource < 0 || x.dls.team2Resource > 100) return false;
  }
  return true;
}

const EXTRAS = new Set(['wide', 'noball', 'bye', 'legbye']);
const DISMISSALS = new Set(['bowled', 'caught', 'lbw', 'stumped', 'runout', 'hitwicket', 'obstructing', 'handled', 'retired']);

function isWicket(x: unknown): boolean {
  return (
    isRecord(x) &&
    isStr(x.kind) &&
    DISMISSALS.has(canonicalEnum(x.kind)) &&
    isStr(x.out) && canonicalId(x.out).length > 0 && x.out.length <= 128 &&
    (x.fielder === undefined || (isStr(x.fielder) && canonicalId(x.fielder).length > 0 && x.fielder.length <= 128))
  );
}

const isId = (x: unknown): x is string => isStr(x) && canonicalId(x).length > 0 && x.length <= 128;

export function isMatchEvent(x: unknown): boolean {
  if (!isRecord(x) || !isStr(x.type)) return false;
  switch (canonicalEnum(x.type)) {
    case 'openers':
      return isId(x.striker) && isId(x.nonStriker) && isId(x.bowler);
    case 'batter':
      return isId(x.player) && typeof x.onStrike === 'boolean';
    case 'bowler':
      return isId(x.player);
    case 'swap':
    case 'super-over':
      // Super Over was missing here: once one started, every snapshot
      // carrying it failed validation and viewers/helpers froze on the
      // tied score for the rest of the match.
      return true;
    case 'end-innings':
      return typeof x.reason === 'string' && ['declared', 'abandoned'].includes(canonicalEnum(x.reason));
    case 'ball':
      if (!isIntIn(x.runs, 0, 100)) return false;
      if (x.speedKmh !== undefined && !isIntIn(x.speedKmh, 40, 200)) return false;
      if (x.extra !== undefined && (!isStr(x.extra) || !EXTRAS.has(canonicalEnum(x.extra)))) return false;
      if (x.noBallRunsFrom !== undefined && (typeof x.noBallRunsFrom !== 'string' || !['bat', 'bye', 'legbye'].includes(canonicalEnum(x.noBallRunsFrom)))) return false;
      if (x.boundary !== undefined && typeof x.boundary !== 'boolean') return false;
      if (x.wicket !== undefined && !isWicket(x.wicket)) return false;
      return true;
    default:
      return false;
  }
}

/**
 * A remote/stored event rebuilt with only its known fields, or null when
 * malformed. The owner's record path used to store a helper's event as
 * sent: an unknown type, a bogus extra/wicket kind, an out-of-range
 * speedKmh or a huge extra field was persisted, then every snapshot
 * carrying it failed isSnapshot on viewers (or blew the publish cap) —
 * one bad ball froze the live score until it was undone.
 */
export function cleanMatchEvent(x: unknown): MatchEvent | null {
  // Stored/backup events may carry numbers/booleans as text; the wire
  // validator (isMatchEvent/isSnapshot) stays type-strict, this rebuild
  // heals the stored copy to the same event.
  if (isRecord(x) && canonicalEnum(String(x.type)) === 'ball') {
    x = {
      ...x,
      runs: canonicalNumber(x.runs),
      ...(x.speedKmh !== undefined ? { speedKmh: canonicalNumber(x.speedKmh) } : {}),
      ...(x.boundary !== undefined ? { boundary: canonicalBool(x.boundary) } : {}),
    };
  } else if (isRecord(x) && canonicalEnum(String(x.type)) === 'batter') {
    x = { ...x, onStrike: canonicalBool(x.onStrike) };
  }
  if (!isMatchEvent(x)) return null;
  const e = x as MatchEvent & Record<string, unknown>;
  switch (canonicalEnum(String(e.type))) {
    case 'openers':
      return { type: 'openers', striker: canonicalId(e.striker as string), nonStriker: canonicalId(e.nonStriker as string), bowler: canonicalId(e.bowler as string) };
    case 'batter':
      return { type: 'batter', player: canonicalId(e.player as string), onStrike: canonicalBool(e.onStrike) as boolean };
    case 'bowler':
      return { type: 'bowler', player: canonicalId(e.player as string) };
    case 'swap':
      return { type: 'swap' };
    case 'super-over':
      return { type: 'super-over' };
    case 'end-innings':
      return { type: 'end-innings', reason: canonicalEnum(String(e.reason)) as 'declared' | 'abandoned' };
    case 'ball': {
      const ball: Extract<MatchEvent, { type: 'ball' }> = { type: 'ball', runs: canonicalNumber(e.runs) };
      if (e.extra !== undefined) ball.extra = canonicalEnum(String(e.extra)) as Extract<MatchEvent, { type: 'ball' }>['extra'];
      if (e.noBallRunsFrom !== undefined) ball.noBallRunsFrom = canonicalEnum(String(e.noBallRunsFrom)) as Extract<MatchEvent, { type: 'ball' }>['noBallRunsFrom'];
      if (e.boundary !== undefined) ball.boundary = canonicalBool(e.boundary);
      if (e.speedKmh !== undefined) ball.speedKmh = canonicalNumber(e.speedKmh);
      if (e.wicket !== undefined) {
        const w = e.wicket as { kind: string; out: string; fielder?: string };
        ball.wicket = { kind: canonicalEnum(w.kind) as never, out: canonicalId(w.out), ...(w.fielder && canonicalId(w.fielder) ? { fielder: canonicalId(w.fielder) } : {}) };
      }
      return ball;
    }
    default:
      return null;
  }
}

/**
 * A live snapshot from a public broker is untrusted: anyone who knows the code can publish to
 * its topic. Validate the whole shape before `replay()` ever touches it — a malformed setup or
 * event used to reach the engine and crash the viewer's app. Shape-valid but rule-breaking
 * events are still refused by the engine's own checks where they apply.
 */
export function isSnapshot(value: unknown): value is LiveSnapshot {
  const v = value as Partial<LiveSnapshot> | null;
  if (!v || v.v !== 1 || !isNum(v.updatedAt) || !isSetup(v.setup)) return false;
  // Far-future timestamps are the spoof in issue #2: watchLive only accepts newer snapshots,
  // so one far-future fake would block every real update for the rest of the session. A small
  // clock-skew window is allowed; anything past it is rejected. (This stops the timestamp
  // trick only — see the CLOCK_SKEW_MS comment: a current-timestamp fake is still accepted,
  // because the payload carries no signature.)
  if (v.updatedAt <= 0 || v.updatedAt > Date.now() + MAX_CLOCK_SKEW_MS) return false;
  // 10,000, the stored-match cap (isUsable): at 5,000 a long stored match
  // published a snapshot every viewer rejected wholesale. The payload byte
  // cap in watchLive/LivePublisher remains the real size bound.
  if (!Array.isArray(v.events) || v.events.length > 10_000 || !v.events.every(isMatchEvent)) return false;
  if (!isStr(v.designId) || !canonicalId(v.designId) || v.designId.length > 64) return false;
  if (!Array.isArray(v.teamColours) || v.teamColours.length !== 2 || !v.teamColours.every((c) => isStr(c) && canonicalId(c).length > 0 && c.length <= 32)) return false;
  if (v.helper !== undefined && (typeof v.helper !== 'string' || (canonicalEnum(v.helper) !== 'score' && canonicalEnum(v.helper) !== 'camera'))) return false;
  if (v.angle !== undefined && v.angle !== 1 && v.angle !== 2) return false;
  // Viewers open these links from the live screen, so the same allowlist as cards applies.
  if (v.watch !== undefined && !isWatchLinks(v.watch) && !(Array.isArray(v.watch) && (v.watch as unknown[]).length === 2 && (v.watch as unknown[]).every((w) => typeof w === 'string') && isWatchLinks((v.watch as string[]).map((w) => canonicalTrim(w))))) return false;
  // The schedule is display-only, but it still comes from an untrusted publisher: a
  // non-string venue or a non-finite day must not reach the viewer's screen.
  if (v.scheduledDay !== undefined && (!isNum(v.scheduledDay) || v.scheduledDay < 0 || v.scheduledDay > 4_102_444_800_000)) return false;
  // Wire stays strict: a clock-shaped spelling ("7.30 pm", Urdu digits)
  // heals, a phrase ("shaam 7:30", "half past 7") is stored-copy healing
  // only, never wire — length alone let the short phrases through.
  if (v.scheduledTime !== undefined && (!isStr(v.scheduledTime) || !canonicalTime(v.scheduledTime) || v.scheduledTime.length > 12 ||
    !/^(\d{1,2}[:.;h\-_,]\d{1,2}(:\d{1,2})?|\d{3,4}|\d{1,2}h?)([ap]\.?m\.?|[ap])?$/i.test(canonicalId(v.scheduledTime)))) return false;
  if (v.venue !== undefined && (!isStr(v.venue) || !canonicalText(v.venue) || v.venue.length > 120)) return false;
  if (v.highlights !== undefined && !isHighlights(v.highlights)) return false;
  if (v.q !== undefined && !isIntIn(v.q, 1, Number.MAX_SAFE_INTEGER)) return false;
  if (v.lastScoringAt !== undefined && (!isNum(v.lastScoringAt) || v.lastScoringAt < 0 || v.lastScoringAt > Date.now() + MAX_CLOCK_SKEW_MS)) return false;
  return true;
}

/** A highlights list from a public broker is untrusted like the rest of the snapshot: kinds, lengths and the timestamp bound are all checked before a screen renders a row or opens a link with it. */
function isHighlights(x: unknown): x is SnapshotHighlight[] {
  if (!Array.isArray(x) || x.length > 80) return false;
  return x.every(
    (h) =>
      isRecord(h) &&
      typeof h.kind === 'string' && ['four', 'six', 'wicket'].includes(canonicalEnum(h.kind)) &&
      isStr(h.over) &&
      canonicalId(h.over).length > 0 &&
      h.over.length <= 8 &&
      isStr(h.text) &&
      canonicalText(h.text).length > 0 &&
      h.text.length <= 200 &&
      (h.t === undefined || (isIntIn(h.t, 0, 86_400) && typeof h.t === 'number')),
  );
}


/** A snapshot as viewers/helpers use it: padded ids/names/design trimmed so
 *  event player ids match the roster they name, enum case canonical, watch
 *  pair healed. isSnapshot shape-checks first; this only trims. */
export function cleanLiveSnapshot(snap: LiveSnapshot): LiveSnapshot {
  const clean = (v: string) => canonicalText(v);
  snap.v = 1;
  delete (snap as { poll?: unknown }).poll;
  snap.updatedAt = clampFutureStamp(canonicalStamp(snap.updatedAt));
  if (snap.angle !== undefined) snap.angle = canonicalNumber(snap.angle) as 1 | 2;
  if (snap.scheduledDay !== undefined) snap.scheduledDay = canonicalStamp(snap.scheduledDay);
  if (snap.lastScoringAt !== undefined) snap.lastScoringAt = clampFutureStamp(canonicalStamp(snap.lastScoringAt));
  snap.setup = {
    ...snap.setup,
    overs: canonicalNumber(snap.setup.overs),
    battingFirst: canonicalNumber(snap.setup.battingFirst) as 0 | 1,
    rules: {
      ballsPerOver: canonicalNumber(snap.setup.rules.ballsPerOver),
      wideRuns: canonicalNumber(snap.setup.rules.wideRuns),
      noBallRuns: canonicalNumber(snap.setup.rules.noBallRuns),
      freeHit: canonicalBool(snap.setup.rules.freeHit) as boolean,
      lastManStands: canonicalBool(snap.setup.rules.lastManStands) as boolean,
    },
    ...(snap.setup.targetOverride !== undefined ? { targetOverride: canonicalNumber(snap.setup.targetOverride) } : {}),
    ...(snap.setup.dls ? { dls: { innings1Overs: canonicalNumber(snap.setup.dls.innings1Overs), team2Resource: canonicalNumber(snap.setup.dls.team2Resource) } } : {}),
    id: canonicalId(snap.setup.id),
    title: clean(snap.setup.title),
    teams: snap.setup.teams.map((t) => ({
      ...t,
      name: clean(t.name),
      short: clean(t.short),
      players: t.players.map((pl) => ({ ...pl, id: canonicalId(pl.id), name: clean(pl.name) })),
    })) as LiveSnapshot['setup']['teams'],
    ...(snap.setup.toss
      ? { toss: { winner: canonicalNumber(snap.setup.toss.winner) as 0 | 1, chose: canonicalEnum(String(snap.setup.toss.chose)) as 'bat' | 'bowl' } }
      : {}),
  };
  snap.events = snap.events.map((e) => cleanMatchEvent(e) ?? e);
  snap.designId = canonicalId(snap.designId);
  snap.teamColours = [healColour(snap.teamColours[0]), healColour(snap.teamColours[1])];
  if (snap.helper) snap.helper = canonicalEnum(String(snap.helper)) as 'score' | 'camera';
  const watch = cleanWatchLinks(snap.watch);
  if (watch[0] || watch[1]) snap.watch = watch;
  else delete snap.watch;
  if (snap.scheduledTime !== undefined) {
    const time = canonicalTime(snap.scheduledTime);
    if (time) snap.scheduledTime = time;
    else delete snap.scheduledTime;
  }
  if (snap.venue !== undefined) snap.venue = clean(snap.venue);
  if (snap.highlights) {
    snap.highlights = snap.highlights.map((h) => ({
      ...h,
      kind: canonicalEnum(String(h.kind)) as SnapshotHighlight['kind'],
      over: canonicalId(h.over),
      ...(h.t !== undefined ? { t: canonicalNumber(h.t) } : {}),
      text: clean(h.text),
    }));
  }
  return snap;
}

/**
 * The `updatedAt` stamp read straight off the wire text, without parsing
 * the payload: the LAST `"updatedAt":<number>` in the JSON (a string value
 * cannot contain it unescaped, and our publishers put the real stamp after
 * setup/events, so a nested look-alike earlier in the payload loses). Null
 * when there is no plain numeric stamp — the caller then falls through to
 * the full parse + validate, exactly as before.
 */
export function payloadUpdatedAt(payload: string): number | null {
  const key = '"updatedAt":';
  const at = payload.lastIndexOf(key);
  if (at < 0) return null;
  const m = /^-?\d+(?:\.\d+)?/.exec(payload.slice(at + key.length, at + key.length + 24));
  if (!m) return null;
  const stamp = Number(m[0]);
  return Number.isFinite(stamp) ? stamp : null;
}

/**
 * True when a cheap stamp proves the payload cannot win newest-wins, so
 * the receiver drops it without parsing: at/older than what was already
 * accepted, non-positive, or past the far-future spoof bound isSnapshot
 * enforces. The stamp is clamped into the skew window first (issue 43),
 * matching cleanLiveSnapshot: a fast-clock scorer's duplicate copy clamps
 * to the same value already accepted and is dropped, while a stamp that
 * merely looks old raw but clamps newer still gets its full parse.
 */
export function isStaleStamp(stamp: number | null, newestAccepted: number, now: number = Date.now()): boolean {
  if (stamp === null) return false;
  if (stamp <= 0 || stamp > now + MAX_CLOCK_SKEW_MS) return true;
  return clampFutureStamp(stamp, now) <= newestAccepted;
}

/**
 * A data: logo bigger than this never rides a snapshot. It is re-sent with
 * EVERY ball to BOTH brokers (a 90–180 KB logo dwarfed the ~12 KB score
 * itself); past the cap the viewer shows the coloured-initials fallback it
 * already has. A small web logo (≤30 KB) still shows.
 */
export const MAX_PUBLISHED_LOGO_CHARS = 30_000;

/**
 * The snapshot as it may leave this phone, logo-wise. Only two logo shapes
 * are usable by a viewer: a built-in `default:<key>` marker (resolved from
 * the viewer's own bundle, a few bytes) and a small `data:image/` URI from
 * the web picker. A `file://` / `content://` / `ph://` / `blob:` logo names
 * a file on the SCORER's phone — dead weight on every ball for every
 * viewer, who could never open it. Anything else (remote URL included) is
 * stripped the same way. Returns the snapshot itself when nothing strips.
 */
export function snapshotForPublish(snapshot: LiveSnapshot): LiveSnapshot {
  const keep = (logo: string | undefined): boolean =>
    logo !== undefined &&
    (logo.startsWith('default:') ||
      (logo.toLowerCase().startsWith('data:image/') && logo.length <= MAX_PUBLISHED_LOGO_CHARS));
  if (snapshot.setup.teams.every((t) => t.logoUrl === undefined || keep(t.logoUrl))) return snapshot;
  return {
    ...snapshot,
    setup: {
      ...snapshot.setup,
      teams: snapshot.setup.teams.map((t) => {
        if (t.logoUrl === undefined || keep(t.logoUrl)) return t;
        const copy = { ...t };
        delete copy.logoUrl;
        return copy;
      }) as LiveSnapshot['setup']['teams'],
    },
  };
}

/**
 * A payload's identity ignoring its `updatedAt` stamp: two publishes that
 * differ only by the stamp carry the same score, and re-sending one to
 * both brokers buys viewers nothing (the retained copy already says it).
 */
function payloadSignature(payload: string): string {
  const key = '"updatedAt":';
  const at = payload.lastIndexOf(key);
  if (at < 0) return payload;
  const rest = payload.slice(at + key.length);
  const m = /^-?\d+(?:\.\d+)?/.exec(rest);
  if (!m) return payload;
  return `${payload.slice(0, at + key.length)}0${rest.slice(m[0].length)}`;
}

/**
 * Publish coalescing window. A ball, its speed stamp, a graphics toggle
 * and an undo can land inside a few hundred ms; each used to send the
 * whole snapshot to both brokers. The first publish of a burst goes at
 * once (no added latency for a lone ball), the rest collapse latest-wins
 * into one trailing send at the window's end.
 */
export const PUBLISH_COALESCE_MS = 250;

interface Coalesced {
  payload: string;
  signature: string;
}

/** Scorer side: full snapshot on join/over/heartbeat/finish/big change, small delta per ball. */
export class LivePublisher {
  private readonly clients: MqttClient[];
  private readonly code: string;
  /** False when the latest publish() was skipped (oversize); true after a normal publish. */
  lastPublishOk = true;
  /** Why the latest publish() was skipped, when it was. */
  publishError: string | undefined;
  /** Last card actually handed to the brokers, and when (coalesce + same-payload skip). */
  private sentCard: Coalesced | null = null;
  private sentCardAt = 0;
  private pendingCard: Coalesced | null = null;
  private cardTimer: ReturnType<typeof setTimeout> | undefined;
  /** Delta state: sequence, what receivers hold, and what is waiting out the coalesce window. */
  private seq = 0;
  private sentSnap: LiveSnapshot | null = null;
  private sentSignature: string | null = null;
  private sentWire: { topic: string; payload: string } | null = null;
  private sentStateAt = 0;
  private lastFullAt = 0;
  private deltasSinceFull = false;
  private latest: LiveSnapshot | null = null;
  private pendingSnap: LiveSnapshot | null = null;
  private pendingFull = false;
  private stateTimer: ReturnType<typeof setTimeout> | undefined;
  private heartbeat: ReturnType<typeof setInterval> | undefined;
  private lastRequestFullAt = 0;
  private everConnected = false;
  private cleared = false;
  private closed = false;

  constructor(code: string) {
    this.code = canonicalCode(code);
    this.clients = BROKERS.map(
      (url) =>
        new MqttClient({
          url,
          clientId: randomId('cwm-s'),
          onStatus: (connected) => {
            if (!connected || this.closed) return;
            // A reconnect after deltas went out (some may have queued
            // latest-only while offline, leaving a sequence gap): the
            // full snapshot re-bases every receiver at once. The first
            // connect needs none — the retained queue already carries it.
            if (this.everConnected && this.deltasSinceFull) this.flushState(true);
            this.everConnected = true;
          },
          onMessage: (topic, payload) => {
            // A receiver spotted a gap and asked for the full snapshot.
            // Anyone can publish to this public topic, so the answer is
            // rate-limited and only ever the snapshot already public.
            if (this.closed || this.cleared || topic !== requestTopicFor(this.code)) return;
            if (!payload || !fitsPayload(payload, 256)) return;
            const now = Date.now();
            if (now - this.lastRequestFullAt < 2_000) return;
            if (!this.deltasSinceFull && now - this.lastFullAt < DELTA_HEARTBEAT_MS) return;
            this.lastRequestFullAt = now;
            this.flushState(true);
          },
        }),
    );
    for (const c of this.clients) c.subscribe(requestTopicFor(this.code));
  }

  /**
   * Publishes the match state. A plain ball append goes as a small
   * delta; `full: true` (finish) and every big change go as the full
   * retained snapshot a 1.0.63 viewer reads.
   */
  publish(snapshot: LiveSnapshot, opts?: { full?: boolean }): void {
    // Logos a viewer cannot use never enter the payload at all (see
    // snapshotForPublish) — before stringify, so they cost no bytes on
    // either broker on any ball.
    const publishable = snapshotForPublish(snapshot);
    let next: LiveSnapshot = publishable;
    let payload = JSON.stringify(publishable);
    let bytes = new TextEncoder().encode(payload).length;
    if (bytes > MAX_SNAPSHOT_BYTES) {
      // A big data: logo (the web picker allows 2 MB) must not freeze the
      // live score: drop the logos, then the highlights, and publish the
      // score itself. Only a snapshot still oversize after that is skipped.
      const noLogos: LiveSnapshot = {
        ...publishable,
        setup: { ...publishable.setup, teams: publishable.setup.teams.map((t) => { const c = { ...t }; delete c.logoUrl; return c; }) as LiveSnapshot['setup']['teams'] },
      };
      next = noLogos;
      payload = JSON.stringify(noLogos);
      bytes = new TextEncoder().encode(payload).length;
      if (bytes > MAX_SNAPSHOT_BYTES) {
        // Issue 42: trim every extra before giving up — highlights,
        // venue/plan, watch links, ball speeds. The score itself
        // (setup + events) is the last thing standing.
        const bare: LiveSnapshot = {
          ...noLogos,
          events: noLogos.events.map((e) => {
            if (e.type !== 'ball' || e.speedKmh === undefined) return e;
            const { speedKmh: _dropped, ...rest } = e;
            return rest;
          }),
        };
        delete bare.highlights;
        delete bare.venue;
        delete bare.scheduledDay;
        delete bare.scheduledTime;
        delete bare.watch;
        next = bare;
        payload = JSON.stringify(bare);
        bytes = new TextEncoder().encode(payload).length;
      }
    }
    if (bytes > MAX_SNAPSHOT_BYTES) {
      // QoS 0 gives no acknowledgement, and public brokers silently drop messages over
      // their size limit — publishing this would look fine while viewers see nothing, and
      // queuing it as retained would also replace the good snapshot. So skip it, keep the
      // last successfully published snapshot in place, and say so instead of failing silently.
      // A coalesced good snapshot already waiting still goes out on its timer.
      this.lastPublishOk = false;
      // Plain words for the scorer (issue 42): this reaches his
      // scoring screen via usePublishError — silence here left
      // viewers frozen while he scored on, unaware.
      this.publishError = 'Live score viewers tak nahi ja raha — match ka data bohat bara ho gaya hai. Scoring is phone par chalti rahegi; naya match shuru karne se live score wapis chalega.';
      console.warn(this.publishError);
      return;
    }
    this.lastPublishOk = true;
    this.publishError = undefined;
    if (this.closed) return;
    this.cleared = false;
    this.latest = next;
    this.startHeartbeat();
    const signature = payloadSignature(payload);
    if (!opts?.full && this.sentSnap && signature === this.sentSignature) {
      // Back to exactly what receivers already hold (e.g. an undo
      // inside the window): any different trailing send is cancelled,
      // the retained copy stands. Re-offering it is a wire no-op while
      // connected but refreshes each client's reconnect queue.
      this.cancelPendingState();
      if (this.sentWire) for (const c of this.clients) c.publish(this.sentWire.topic, this.sentWire.payload);
      return;
    }
    const wait = this.sentStateAt + PUBLISH_COALESCE_MS - Date.now();
    if (wait > 0 && this.sentSnap) {
      // Inside the coalesce window: latest wins, and the delta is
      // worked out at send time against what receivers actually hold,
      // so a burst still leaves as one small message.
      this.pendingSnap = next;
      this.pendingFull = this.pendingFull || !!opts?.full;
      if (!this.stateTimer) {
        this.stateTimer = setTimeout(() => {
          this.stateTimer = undefined;
          this.flushState(this.pendingFull);
        }, wait);
      }
      return;
    }
    this.cancelPendingState();
    this.sendState(next, signature, !!opts?.full);
  }

  /** One state message on the wire: delta when the change is small, full otherwise. */
  private sendState(next: LiveSnapshot, signature: string, forceFull: boolean): void {
    const now = Date.now();
    const prev = this.sentSnap;
    let full = forceFull || !prev || this.cleared;
    if (!full && prev) {
      if (this.deltasSinceFull && now - this.lastFullAt >= DELTA_HEARTBEAT_MS) full = true;
      else if (overCompleted(prev, next)) full = true;
    }
    this.seq += 1;
    if (!full && prev) {
      const diff = diffSnapshot(prev, next);
      if (diff) {
        const delta: LiveDelta = { v: 2, q: this.seq, at: next.updatedAt, ...diff };
        const wire = JSON.stringify(delta);
        if (new TextEncoder().encode(wire).length <= DELTA_MAX_BYTES) {
          const topic = deltaTopicFor(this.code);
          // Retained, like the snapshot: a receiver reconnecting gets
          // the latest delta beside the retained full and can apply it
          // when the sequence lines up, or ask for a full when it does not.
          for (const c of this.clients) c.publish(topic, wire);
          this.sentSnap = next;
          this.sentSignature = signature;
          this.sentWire = { topic, payload: wire };
          this.sentStateAt = now;
          this.deltasSinceFull = true;
          return;
        }
      }
    }
    const wire = JSON.stringify({ ...next, q: this.seq });
    const topic = topicFor(this.code);
    for (const c of this.clients) c.publish(topic, wire);
    this.sentSnap = next;
    this.sentSignature = signature;
    this.sentWire = { topic, payload: wire };
    this.sentStateAt = now;
    this.lastFullAt = now;
    this.deltasSinceFull = false;
  }

  /** Sends whatever is pending (or the latest state) now, full when asked. */
  private flushState(forceFull: boolean): void {
    if (this.closed || this.cleared) return;
    if (this.stateTimer) clearTimeout(this.stateTimer);
    this.stateTimer = undefined;
    const next = this.pendingSnap ?? this.latest;
    const full = forceFull || this.pendingFull;
    this.pendingSnap = null;
    this.pendingFull = false;
    if (!next) return;
    if (!full && this.sentSnap && next === this.sentSnap) return;
    // A forced full of the state receivers already hold is still sent:
    // it is how a gapped receiver and a 1.0.63 viewer catch up.
    this.sendState(next, payloadSignature(JSON.stringify(next)), full);
  }

  private cancelPendingState(): void {
    this.pendingSnap = null;
    this.pendingFull = false;
    if (this.stateTimer) clearTimeout(this.stateTimer);
    this.stateTimer = undefined;
  }

  /**
   * The ~20 s heartbeat: while deltas have gone out since the last
   * full snapshot, the full one follows, so a 1.0.63 viewer (which
   * only reads full snapshots) is never more than ~20 s — usually one
   * over — behind. Nothing changed, nothing sent.
   */
  private startHeartbeat(): void {
    if (this.heartbeat || this.closed) return;
    this.heartbeat = setInterval(() => {
      if (this.deltasSinceFull) this.flushState(true);
    }, DELTA_HEARTBEAT_MS);
  }

  private stopHeartbeat(): void {
    if (this.heartbeat) clearInterval(this.heartbeat);
    this.heartbeat = undefined;
  }

  /** Puts the match in the public list, or (null) takes it out. */
  card(card: PublicCard | null): void {
    // Same rule as the snapshot: a card whose score/watch (or anything
    // else it shows) did not change is not re-sent just because its
    // stamp moved, and a burst collapses latest-wins.
    this.offerCard(card ? JSON.stringify(card) : '');
  }

  private offerCard(payload: string): void {
    if (this.closed) return;
    const entry: Coalesced = { payload, signature: payloadSignature(payload) };
    if (this.sentCard && this.sentCard.signature === entry.signature) {
      this.cancelPendingCard();
      for (const c of this.clients) c.publish(publicTopic(this.code), this.sentCard.payload);
      return;
    }
    const wait = this.sentCardAt + PUBLISH_COALESCE_MS - Date.now();
    if (wait <= 0) {
      this.cancelPendingCard();
      this.sendCard(entry);
      return;
    }
    this.pendingCard = entry;
    if (!this.cardTimer) {
      this.cardTimer = setTimeout(() => {
        this.cardTimer = undefined;
        if (this.pendingCard) this.sendCard(this.pendingCard);
      }, wait);
    }
  }

  private sendCard(entry: Coalesced): void {
    this.pendingCard = null;
    this.sentCard = entry;
    this.sentCardAt = Date.now();
    for (const c of this.clients) c.publish(publicTopic(this.code), entry.payload);
  }

  private cancelPendingCard(): void {
    this.pendingCard = null;
    if (this.cardTimer) clearTimeout(this.cardTimer);
    this.cardTimer = undefined;
  }

  /**
   * Clears the retained live snapshot (publishing an empty retained message). A deleted match
   * must not stay viewable by its code: the broker keeps the last snapshot until told otherwise.
   * Best effort when offline — the empty message is queued and goes out on the next connection —
   * so pair this with closeAfterFlush(), not close(): close() discards the queue, and a clear
   * queued while offline would never reach the broker.
   */
  clearState(): void {
    // A coalesced snapshot must not land after the clear and resurrect
    // the deleted match; the clear itself is never coalesced. The
    // retained delta is cleared with the snapshot, or a joining
    // receiver would hold a delta for a match that no longer exists.
    this.cancelPendingState();
    this.stopHeartbeat();
    this.cleared = true;
    this.sentSnap = null;
    this.sentSignature = null;
    this.sentWire = null;
    this.latest = null;
    this.sentStateAt = 0;
    this.deltasSinceFull = false;
    for (const c of this.clients) {
      c.publish(topicFor(this.code), '');
      c.publish(deltaTopicFor(this.code), '');
    }
  }

  /**
   * Close once the queued publishes have gone out (or a short grace timeout) — see
   * MqttClient.closeAfterFlush. Use after a clear or a final publish so an offline
   * delete/finish is not silently dropped by an immediate close(). The final
   * state goes as a FULL snapshot (finish), before the card removal, so
   * every viewer — new or 1.0.63 — ends on the final score.
   */
  closeAfterFlush(graceMs?: number): void {
    this.stopHeartbeat();
    if (!this.cleared && (this.pendingSnap || this.deltasSinceFull)) this.flushState(true);
    else this.cancelPendingState();
    if (this.cardTimer) clearTimeout(this.cardTimer);
    this.cardTimer = undefined;
    if (this.pendingCard) this.sendCard(this.pendingCard);
    for (const c of this.clients) c.closeAfterFlush(graceMs);
  }

  close(): void {
    this.closed = true;
    this.stopHeartbeat();
    this.cancelPendingState();
    this.cancelPendingCard();
    for (const c of this.clients) c.close();
  }
}

/**
 * Viewer side: calls back with each newer snapshot and with connection
 * state. Full snapshots (retained `state`) and per-ball deltas
 * (`delta`) merge into one sequence: duplicates from the second
 * broker and out-of-order deltas are absorbed, a gap buffers and asks
 * the scorer for a full snapshot. A 1.0.63 scorer sends only full
 * snapshots with no sequence — accepted exactly as before. This one
 * function feeds the viewer, overlay, camera and joining-scorer
 * surfaces on phone and web alike.
 */
export function watchLive(
  code: string,
  onSnapshot: (s: LiveSnapshot) => void,
  onConnected: (connected: boolean) => void,
): () => void {
  code = canonicalCode(code);
  if (!LIVE_CODE_PATTERN.test(code)) {
    onConnected(false);
    return () => {};
  }
  let active = true;
  let newest = 0;
  let current: LiveSnapshot | null = null;
  let appliedSeq: number | null = null;
  const buffered = new Map<number, LiveDelta>();
  let lastRequestAt = 0;
  let requestTimer: ReturnType<typeof setTimeout> | undefined;
  const up = new Set<number>();

  const requestFull = () => {
    if (!active) return;
    const now = Date.now();
    if (now - lastRequestAt < 3_000) return;
    lastRequestAt = now;
    const wire = JSON.stringify({ v: 2, q: appliedSeq ?? 0 });
    for (const c of clients) c.publishOnce(requestTopicFor(code), wire);
  };
  const armRequest = () => {
    // A retained delta can beat the retained full here on join; give
    // the full a moment to land before asking the scorer for another.
    if (requestTimer) return;
    requestTimer = setTimeout(() => {
      requestTimer = undefined;
      if (buffered.size > 0) requestFull();
    }, 2_500);
  };
  const emit = (snap: LiveSnapshot) => {
    current = snap;
    newest = Math.max(newest, snap.updatedAt);
    sanitizeSetupLogos(snap.setup);
    onSnapshot(snap);
  };
  const drain = () => {
    if (!current || appliedSeq === null) return;
    for (const q of [...buffered.keys()]) if (q <= appliedSeq) buffered.delete(q);
    let next = buffered.get(appliedSeq + 1);
    while (next) {
      buffered.delete(next.q);
      const applied = applyLiveDelta(current, next);
      if (!applied) {
        buffered.clear();
        requestFull();
        return;
      }
      appliedSeq = next.q;
      emit(applied);
      next = buffered.get(appliedSeq + 1);
    }
    if (buffered.size > 0) requestFull();
  };

  const clients = BROKERS.map(
    (url, i) =>
      new MqttClient({
        url,
        clientId: randomId('cwm-v'),
        onStatus: (connected) => {
          if (!active) return;
          if (connected) up.add(i);
          else up.delete(i);
          onConnected(up.size > 0);
        },
        onMessage: (topic, payload) => {
          if (!active || !payload) return;
          if (topic === deltaTopicFor(code)) {
            if (!fitsPayload(payload, DELTA_MAX_BYTES)) return;
            try {
              const parsed: unknown = parseJsonText(payload);
              if (!isLiveDelta(parsed)) return;
              // The second broker's copy, and anything already applied.
              if (appliedSeq !== null && parsed.q <= appliedSeq) return;
              if (current && appliedSeq !== null && parsed.q === appliedSeq + 1) {
                const applied = applyLiveDelta(current, parsed);
                if (!applied) {
                  requestFull();
                  return;
                }
                appliedSeq = parsed.q;
                emit(applied);
                drain();
                return;
              }
              // Ahead of what we hold (gap, or the retained full has
              // not landed yet): buffer it and ask for a full snapshot.
              if (buffered.size >= 64) buffered.clear();
              buffered.set(parsed.q, parsed);
              if (current) requestFull();
              else armRequest();
            } catch {
              // A malformed message on a public broker is simply ignored.
            }
            return;
          }
          if (topic !== topicFor(code) || !fitsPayload(payload, MAX_SNAPSHOT_BYTES)) return;
          // Both brokers carry the same snapshot: the second copy (and
          // any older one) dies on its cheap stamp alone — no full
          // parse + validate of a 12 KB payload already judged. A full
          // whose stamp equals the delta-applied state is that state.
          if (isStaleStamp(payloadUpdatedAt(payload), newest)) return;
          try {
            const parsed: unknown = parseJsonText(payload);
            if (!isSnapshot(parsed)) return;
            // Clean (and clamp a fast clock, issue 43) BEFORE the
            // newest-wins compare: the raw future stamp as `newest`
            // blocked every real update after the scorer fixed his
            // clock and stamps came back to earth.
            cleanLiveSnapshot(parsed);
            if (parsed.updatedAt <= newest) return;
            if (parsed.q !== undefined) {
              // A fresh full always re-bases, even when its sequence is
              // lower than ours (the scorer's app restarted and its
              // sequence began again) — the newer stamp is the proof.
              appliedSeq = parsed.q;
              emit(parsed);
              drain();
            } else {
              // A 1.0.63 scorer: no sequence, newest stamp wins, as before.
              appliedSeq = null;
              buffered.clear();
              emit(parsed);
            }
          } catch {
            // A malformed message on a public broker is simply ignored.
          }
        },
      }),
  );
  for (const c of clients) {
    c.subscribe(topicFor(code));
    c.subscribe(deltaTopicFor(code));
  }
  return () => {
    active = false;
    if (requestTimer) clearTimeout(requestTimer);
    for (const c of clients) c.close();
  };
}
