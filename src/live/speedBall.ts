import type { MatchEvent } from '@/engine/types';

/**
 * Ball identity for automatic speed (batch 2, issues 16/17/18).
 *
 * A speed belongs to ONE delivery. The old identity was the ball's
 * number / event index alone: undo or edit-ball, then a different
 * delivery at the same number, inherited the queued measurement —
 * and a medium speed the background had already attached could be
 * "Used" onto the following ball as well.
 *
 * The key binds the match, the event index and a fingerprint of the
 * exact event prefix up to and including that ball (its own speedKmh
 * excluded, so attaching the speed never invalidates its own key;
 * later balls appending never do either). Any undo/edit that changes
 * that prefix — a different ball at the same number included — makes
 * the key stale and the measurement is discarded, never re-homed.
 * Canonical (sorted-key) serialisation, so the same events rebuilt
 * in a different field order on another phone key identically.
 * CameraStudio additionally epochs jobs on any shrink/content change
 * it observes, which catches even an identical-content rescore after
 * undo on that phone.
 */

function canonical(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  const rec = value as Record<string, unknown>;
  const keys = Object.keys(rec).filter((k) => rec[k] !== undefined).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonical(rec[k])}`).join(',')}}`;
}

/** FNV-1a over the canonical prefix; two seeds keep collisions negligible for one match. */
function fingerprint(text: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193);
    h2 = Math.imul(h2 ^ (c + i), 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(36)}.${(h2 >>> 0).toString(36)}`;
}

/** Identity of the ball at eventIndex, or null when that event is not a ball. */
export function ballSpeedKey(matchId: string, events: readonly MatchEvent[], eventIndex: number): string | null {
  const ev = events[eventIndex];
  if (!ev || ev.type !== 'ball') return null;
  const prefix = events.slice(0, eventIndex + 1).map((e) => {
    if (e.type !== 'ball' || e.speedKmh === undefined) return e;
    const { speedKmh: _speed, ...rest } = e;
    return rest;
  });
  return `${matchId}|${String(eventIndex)}|${fingerprint(canonical(prefix))}`;
}

/** True only while the exact ball the key was minted for still stands at that index. */
export function speedKeyStillMatches(
  key: string,
  matchId: string,
  events: readonly MatchEvent[],
  eventIndex: number,
): boolean {
  return ballSpeedKey(matchId, events, eventIndex) === key;
}

/** Balls waiting to be measured; beyond this the oldest are dropped AND accounted (issue 18). */
export const SPEED_QUEUE_CAP = 12;

export interface SpeedQueueResult<T> {
  queue: T[];
  /** Jobs pushed out by the cap — the caller must surface these, never drop them silently. */
  dropped: T[];
  duplicate: boolean;
}

/**
 * Queue a measure job by ball identity. Newest balls keep their place;
 * when the backlog exceeds the cap the OLDEST unmeasured jobs fall out
 * and are returned in `dropped` for visible accounting — the queue
 * itself never silently swallows a ball.
 */
export function enqueueSpeedJob<T extends { key: string }>(
  queue: readonly T[],
  job: T,
  cap: number = SPEED_QUEUE_CAP,
): SpeedQueueResult<T> {
  if (queue.some((j) => j.key === job.key)) return { queue: [...queue], dropped: [], duplicate: true };
  const next = [...queue, job];
  const dropped = next.length > cap ? next.splice(0, next.length - cap) : [];
  return { queue: next, dropped, duplicate: false };
}

/**
 * The freshest ball measures first: its speed is the one the
 * scoreboard can still show. Older jobs stay queued behind it and,
 * if the backlog outgrows the cap, fall out through enqueue's
 * accounted `dropped` — not silently.
 */
export function takeNewestSpeedJob<T>(queue: readonly T[]): { job: T | null; queue: T[] } {
  if (!queue.length) return { job: null, queue: [] };
  return { job: queue[queue.length - 1] as T, queue: queue.slice(0, -1) };
}
