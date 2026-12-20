/**
 * Replay/highlights reliability helpers (FAISAL, 2026-12-14: "replay must
 * succeed every time, however many times shown, 100%").
 *
 * The native cutter/player now retry and fall back on their own; these pure
 * helpers give every JS caller the same discipline:
 *  - a cut that fails transiently (piece still finishing, corrupt cache file,
 *    muxer hiccup) is retried with a FRESH output name, so a half-written
 *    file from the failed attempt can never poison the retry;
 *  - a cut that hangs (native promise never settles) times out and frees the
 *    caller's busy flag instead of disabling the button forever;
 *  - a remote replay trigger whose ack is lost is re-sent, while a plain
 *    refusal (no Pro, camera closed) is shown at once and never retried.
 */

export interface RetryOptions {
  /** Total attempts, including the first. Default 3. */
  attempts?: number;
  /** Delay before attempt 2, 3, … in ms. Default 600, then 1500. */
  delaysMs?: readonly number[];
  /** Per-attempt timeout; a hung attempt counts as a failure. 0 = none. */
  timeoutMs?: number;
  /** Return false to stop retrying this error (a permanent refusal). */
  shouldRetry?: (error: unknown, attempt: number) => boolean;
  /**
   * Issue 37: a timeout does not cancel the underlying work (a native
   * highlights cut keeps muxing). Retrying at once ran several cuts
   * in parallel on a weak phone and left partial files. With this,
   * the retry waits for the timed-out attempt to actually settle
   * first — never two cuts at once.
   */
  waitForTimedOutAttempt?: boolean;
  /** Injectable for tests. */
  sleep?: (ms: number) => Promise<void>;
}

const realSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export class AttemptTimeoutError extends Error {
  constructor(ms: number) {
    super(`Timed out after ${String(ms)} ms`);
    this.name = 'AttemptTimeoutError';
  }
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  // A non-finite/negative timeout is no timeout, as 0 already
  // read: setTimeout(Infinity) fires at once, so every attempt
  // "timed out" instantly and the cut never landed (pass 47B).
  if (!Number.isFinite(ms) || ms <= 0) return p;
  // A finite timeout past setTimeout's 32-bit range overflows to an
  // instant timer (the Infinity shape, one magnitude down): every
  // attempt "timed out" before the cut could land. Clamp to the
  // largest wait a timer can actually hold.
  const wait = Math.min(ms, 2_147_483_647);
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new AttemptTimeoutError(ms)), wait);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e: unknown) => {
        clearTimeout(t);
        reject(e instanceof Error ? e : new Error(String(e)));
      },
    );
  });
}

/**
 * Runs `fn(attempt)` until it succeeds, the attempts run out, or
 * `shouldRetry` says the failure is permanent. The last error is rethrown.
 */
export async function withRetries<T>(fn: (attempt: number) => Promise<T>, opts: RetryOptions = {}): Promise<T> {
  // A non-finite attempt count is the default: NaN ran fn zero
  // times and threw 'undefined', Infinity retried a failing cut
  // forever and the busy flag never freed.
  // Capped too: a finite count in the billions is Infinity's
  // busy-flag lock in another shape (pass 51B, the last pass).
  const attempts = Number.isFinite(opts.attempts) ? Math.min(10, Math.max(1, Math.floor(opts.attempts as number))) : 3;
  const delays = opts.delaysMs ?? [600, 1500];
  const sleep = opts.sleep ?? realSleep;
  let last: unknown;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    let pending: Promise<T> | undefined;
    try {
      pending = fn(attempt);
      return await withTimeout(pending, opts.timeoutMs ?? 0);
    } catch (e) {
      if (opts.waitForTimedOutAttempt && e instanceof AttemptTimeoutError && pending) {
        // The timed-out work is still running underneath: let it
        // settle (its result is discarded) before any retry starts.
        await pending.catch(() => undefined);
      }
      last = e;
      if (attempt >= attempts || (opts.shouldRetry && !opts.shouldRetry(e, attempt))) throw e;
      const delay = delays[Math.min(attempt - 1, delays.length - 1)];
      // Clamped like the timeout above: a finite delay past
      // setTimeout's 32-bit range overflowed the real sleep to an
      // instant timer, so the retry ran at once instead of after
      // the wait the caller asked for.
      await sleep(Number.isFinite(delay) && (delay as number) >= 0 ? Math.min(delay as number, 2_147_483_647) : 600);
    }
  }
  throw last instanceof Error ? last : new Error(String(last));
}

/**
 * How long one cut attempt may run before it counts as hung. The
 * caller's floor suits a clip/reel, but a whole-match join is hours
 * of footage: at a fixed five minutes every attempt on a weak phone
 * "timed out" while the native muxer (which a timeout does not
 * cancel) was still copying, and the retries piled concurrent
 * muxers onto the same storage until all three had timed out and
 * Watch/Download failed over a join that was merely slow. The
 * allowance grows with the footage being copied (a quarter of its
 * length — the cutter copies samples, it does not re-encode),
 * capped so a genuinely hung cut still frees the busy flag.
 * A non-finite/zero floor is the caller's "no timeout", kept as-is.
 */
export function cutTimeoutMs(
  parts: readonly { segments: readonly (readonly [number, number])[] }[],
  floorMs: number,
): number {
  if (!Number.isFinite(floorMs) || floorMs <= 0) return floorMs;
  let totalMs = 0;
  for (const part of parts) {
    for (const [start, end] of part.segments) {
      // Clamped like the native cutter clamps segment times: a
      // corrupt entry near Infinity must not buy an endless wait.
      const clamp = (ms: number) => Math.min(Math.max(ms, 0), 7 * 24 * 60 * 60 * 1000);
      if (Number.isFinite(start) && Number.isFinite(end) && clamp(end) > clamp(start)) {
        totalMs += clamp(end) - clamp(start);
      }
    }
  }
  // The cap binds the floor too: a finite floor past it (a caller
  // asking an hour-plus) defeated the cap entirely, so a hung cut
  // held the busy flag for the whole ask instead of freeing it.
  return Math.min(45 * 60_000, Math.max(floorMs, Math.ceil(totalMs / 4)));
}

/**
 * Whether a highlights/replay cut error is worth another attempt. A missing
 * recording will still be missing in a second; everything else (extractor
 * not ready, incompatible pieces after the native subset fallback, a corrupt
 * cache output, a hang) gets its retries. Two failures are permanent in
 * the same way and retrying only made them worse: a full disk (each
 * retry wrote another partial copy onto it) and an output naming a
 * recording piece (the same plan refuses identically every time).
 * "Nothing in those moments" stays retryable: a piece stamped closed
 * while its muxer is still flushing can gain the moment's samples
 * between attempts.
 */
export function cutErrorRetryable(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error ?? '');
  if (/recording not found|no recording|not recorded|no finished recording/i.test(msg)) return false;
  if (/no space left|enospc|storage (is )?full|disk full|disk quota exceeded|edquot|output is a recording piece/i.test(msg)) return false;
  // An output the phone will not let the app write (permission
  // denied, a read-only file system) refuses identically on every
  // attempt — the same working folder is the only one on offer.
  // EPERM ("operation not permitted", the scoped-storage/SELinux
  // denial) and ENOTDIR (a component of the working folder's path
  // is a file) are the same folder-level refusal one errno over:
  // a fresh attempt name in that folder changes neither. ENAMETOOLONG
  // (the attempt name itself is past the file-name limit — every
  // fresh name is the same length) and ELOOP (a symlink loop in the
  // working folder's path) refuse that folder/name identically
  // (pass 51B). EFBIG stays retryable: a smaller single-piece cut
  // can land under a file-size limit the whole cut cannot.
  if (/permission denied|eacces|operation not permitted|eperm|read-only file system|erofs|not a directory|enotdir|file name too long|enametoolong|too many levels of symbolic links|eloop/i.test(msg)) return false;
  return true;
}

/**
 * Whether a remote camera-control ack failure is worth re-sending. Only a
 * lost/unanswered ack retries: an explicit refusal from the owner's phone
 * (Pro inactive, camera screen closed, ad gone) would refuse again, and
 * re-sending it would only delay the plain message.
 */
export function controlAckRetryable(why: string | null | undefined): boolean {
  if (!why) return false;
  return /not answering|not connected|connecting|no answer|did not accept|tap again|try again/i.test(why);
}

/**
 * A unique replay-ask id. Date.now() alone collides on a fast double tap
 * (same millisecond), and the native side dedupes identical ask strings —
 * the second tap would silently vanish. The counter makes every tap its
 * own ask, however fast they come.
 */
let askCounter = 0;
export function nextReplayAskId(now: number = Date.now()): string {
  askCounter = (askCounter + 1) % 1_000_000;
  return `${String(now)}-${String(askCounter)}`;
}

/**
 * How long a remote replay order stays fresh on the camera phone. It was
 * 20 s, which a broker reconnect — or ordinary clock skew between the two
 * phones — could exceed, silently dropping the scorer's tap. A replay a
 * little late is what FAISAL asked for (100%); dedupe by timestamp still
 * stops the same order showing twice.
 */
export const REMOTE_REPLAY_FRESH_MS = 60_000;

export function remoteReplayFresh(replayAt: number, now: number): boolean {
  return Math.abs(now - replayAt) < REMOTE_REPLAY_FRESH_MS;
}

/**
 * Who may trigger a replay on the camera phone, and whether the "Show
 * replay?" prompt may appear. One gate for every entry point (camera tool,
 * auto prompt, owner panel, joining scorer) so they can never disagree:
 *  - a REMOTE camera phone works for the owner: the owner's Pro and the
 *    owner's Instant-replay setting (carried in the cam order) decide —
 *    never this phone's own Pro/plan, which the camera operator may not
 *    have. Gating the prompt on the camera phone's own Pro hid it on
 *    every joined camera that had no Pro of its own.
 *  - the owner's own camera: Instant replay off = no replay; no Pro =
 *    the Pro page.
 */
export type ReplayGate = 'ok' | 'record-off' | 'pro';

export function replayGate(input: {
  remote: boolean;
  proActive: boolean;
  /** Instant replay setting: owner's plan locally, cam order remotely. */
  recordOn: boolean;
}): ReplayGate {
  if (!input.recordOn) return 'record-off';
  if (!input.remote && !input.proActive) return 'pro';
  return 'ok';
}

/** The auto prompt after a 4/6/wicket: only when a tap could actually play. */
export function replayPromptVisible(input: {
  suggest: boolean;
  recording: boolean;
  remote: boolean;
  proActive: boolean;
  recordOn: boolean;
}): boolean {
  return input.suggest && input.recording && replayGate(input) === 'ok';
}

/**
 * Where two event lists diverge: the shared prefix, then the changed
 * region in each list ([prefix, prevEnd) / [prefix, nextEnd)), then the
 * shared suffix. Edit-ball is not always a same-length replace — turning
 * a ball into a wicket INSERTS the incoming-batter event, editing a
 * wicket away or deleting a ball REMOVES events — so comparing index by
 * index after such an edit marks every later ball "changed": the replay
 * moment scan resurrected an old 4/6/W with a fresh prompt, the kept
 * moment's event index pointed at the wrong ball, and the joined
 * camera's per-event arrival stamps shifted by one for the rest of the
 * match (break reels then cut around the wrong ball). Align by the
 * shared prefix/suffix instead, like the owner's store splices its
 * exact times for the same edits.
 */
export interface EventDiff {
  prefix: number;
  prevEnd: number;
  nextEnd: number;
}

export function eventDiff(prev: readonly string[], next: readonly string[]): EventDiff {
  let prefix = 0;
  while (prefix < prev.length && prefix < next.length && prev[prefix] === next[prefix]) prefix++;
  let prevEnd = prev.length;
  let nextEnd = next.length;
  while (prevEnd > prefix && nextEnd > prefix && prev[prevEnd - 1] === next[nextEnd - 1]) {
    prevEnd--;
    nextEnd--;
  }
  return { prefix, prevEnd, nextEnd };
}

/**
 * Which previous event each next event IS, by record: the shared
 * prefix/suffix map to themselves, and inside the changed region a
 * record first matches the same index (an untouched ball between two
 * changes), then any still-unmatched identical record (a ball merely
 * shifted by an inserted/removed batter event). Null = genuinely new
 * or edited. The prefix/suffix diff alone over-approximates the
 * changed region when two changes land in ONE snapshot — an edit plus
 * the next ball, which a reconnecting camera receives as a single
 * retained update: the append stops the suffix from trimming, so the
 * region runs to the end of the match and every ball after the edit
 * looked changed, the kept moment kept its pre-edit index (pointing
 * at the wrong ball), and the arrival stamps slid by one.
 */
function matchEvents(prev: readonly string[], next: readonly string[]): (number | null)[] {
  const diff = eventDiff(prev, next);
  const map: (number | null)[] = new Array<number | null>(next.length).fill(null);
  for (let i = 0; i < diff.prefix; i++) map[i] = i;
  for (let i = diff.nextEnd; i < next.length; i++) map[i] = diff.prevEnd + (i - diff.nextEnd);
  const usedPrev = new Set<number>();
  for (let i = diff.prefix; i < diff.nextEnd; i++) {
    if (i < diff.prevEnd && prev[i] === next[i]) {
      map[i] = i;
      usedPrev.add(i);
    }
  }
  const waiting = new Map<string, number[]>();
  for (let i = diff.prefix; i < diff.prevEnd; i++) {
    if (usedPrev.has(i)) continue;
    const q = waiting.get(prev[i] as string);
    if (q) q.push(i);
    else waiting.set(prev[i] as string, [i]);
  }
  for (let i = diff.prefix; i < diff.nextEnd; i++) {
    if (map[i] != null) continue;
    const q = waiting.get(next[i] as string);
    if (q?.length) map[i] = q.shift() as number;
  }
  return map;
}

/** Next-list indices that are new or edited records — never balls that
 *  merely shifted index behind an inserted/removed event. */
export function changedEventIndices(prev: readonly string[], next: readonly string[]): number[] {
  const map = matchEvents(prev, next);
  const out: number[] = [];
  for (let i = 0; i < map.length; i++) if (map[i] == null) out.push(i);
  return out;
}

/**
 * The kept replay moment's event index after an edit, or null when the
 * edit removed the moment ball itself. An insert/remove before it shifts
 * it with its record; a replace of the ball itself (or a wicket edited
 * to runs, which also drops the batter event after it) keeps its index
 * so the caller re-derives its label from the corrected record.
 */
export function shiftedMomentIndex(prev: readonly string[], next: readonly string[], index: number): number | null {
  const map = matchEvents(prev, next);
  const moved = map.indexOf(index);
  if (moved >= 0) return moved;
  // The moment record is gone: a changed record standing at its index
  // is the edited ball itself (keep the index, re-derive the label);
  // anything else there means the ball was deleted and later balls
  // slid into its place.
  if (index < next.length && map[index] == null) return index;
  return null;
}

/**
 * Per-event arrival stamps carried across an event-list change: shared
 * prefix/suffix keep theirs, a replaced event keeps the original stamp
 * (an edit must not move the shot), an event inserted mid-match (the
 * incoming batter) takes the edited ball's stamp like the owner's
 * store, and only genuinely appended events get the append stamp
 * (arrival now, or 0 for the pre-existing events a late-joining camera
 * never saw — see the stamp effect in CameraStudio).
 */
export function alignEventTimes(
  prev: readonly string[],
  next: readonly string[],
  times: readonly number[],
  appendStamp: number,
): number[] {
  const map = matchEvents(prev, next);
  const matchedPrev = new Set(map.filter((m): m is number => m != null));
  let lastMatched = -1;
  for (let i = 0; i < map.length; i++) if (map[i] != null) lastMatched = i;
  const out: number[] = [];
  for (let i = 0; i < next.length; i++) {
    const from = map[i];
    if (from != null) out.push(times[from] ?? 0);
    // A replaced record keeps the stamp of the event it replaced: an
    // edit must not move the shot.
    else if (i < prev.length && !matchedPrev.has(i)) out.push(times[i] ?? 0);
    // Genuinely appended events (nothing matched after them) get the
    // append stamp — including when an edit earlier in the same
    // snapshot removed an event, so the new ball sits at an old index.
    else if (i > lastMatched) out.push(appendStamp);
    // Inserted mid-match (the incoming batter): the edited ball's stamp.
    else out.push(out[i - 1] ?? appendStamp);
  }
  return out;
}
