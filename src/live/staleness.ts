import { useEffect, useState } from 'react';
import type { PublicCard } from './sync';

/**
 * A clock that ticks once a minute, for surfaces that show the rule's
 * verdict (a LIVE badge, a paused pill): the verdict changes as time
 * passes even when nothing republishes, so the surface re-renders on the
 * minute just like the directory's own re-check.
 */
export function useMinuteNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);
  return now;
}

/**
 * Abandoned-match staleness (FAISAL's rule, 2026-12-08): a match lives on its
 * creator's phone, and only that phone can end it — a creator who walks away
 * or uninstalls leaves the match "LIVE" in everyone's list forever (his
 * tester's match sat at 25/0 indefinitely). So the list applies the rule
 * itself: if scoring is not happening, the match leaves the Live list; when
 * scoring resumes, it comes back. Nothing is deleted — the retained card
 * stays on the broker, and the next ball republishes it fresh.
 *
 * "Scoring" means actual match progress — a ball scored — never a mere
 * republish: watch links, graphics and settings changes all
 * re-send the card, and none of them may keep a dead match alive. The
 * creator's phone stamps each card (and snapshot) with the time its latest
 * ball was scored (`lastScoringAt`); cards from older app versions carry no
 * stamp and fall back to their publish time, as the list always worked.
 *
 * One hour: long enough to cover an innings break and a short rain delay,
 * short enough that a forgotten match clears the same day.
 */
export const STALE_AFTER_MS = 60 * 60 * 1000;

/** When scoring last happened for a card: the ball stamp when present, else its publish time. */
export function cardLastScoringAt(card: Pick<PublicCard, 'lastScoringAt' | 'updatedAt'>): number {
  return card.lastScoringAt ?? card.updatedAt;
}

/**
 * How long since scoring last happened, in ms. A stamp ahead of this
 * phone's clock (clock skew — the tolerance sync.ts documents) counts as
 * just-now: a fast clock must never hide a match.
 */
export function scoringAgeMs(lastScoringAt: number, now: number): number {
  return Math.max(0, now - lastScoringAt);
}

/** Is scoring still happening (the last ball fell inside the window)? */
export function isScoringFresh(lastScoringAt: number, now: number): boolean {
  return scoringAgeMs(lastScoringAt, now) < STALE_AFTER_MS;
}

/** Should this card sit in a Live list right now? */
export function isCardLive(card: Pick<PublicCard, 'lastScoringAt' | 'updatedAt'>, now: number): boolean {
  return isScoringFresh(cardLastScoringAt(card), now);
}

/**
 * The creator-side stamp: the time the match's latest ball was scored.
 * `times` lines up with `events` (the ms each event was scored on the
 * phone; 0 where unknown). Only `ball` events count — the other event
 * kinds are the scorer setting up around the balls, and the republish
 * triggers that are not events at all (links, look) never reach
 * this. Before the first ball — or on a legacy record whose ball times
 * were never kept — the match's own start (or creation) is the freshest
 * honest moment: a fresh match is never hidden before its first ball,
 * and it gets the same hour from its start as a scored match gets from
 * its last ball.
 */
export function matchLastScoringAt(input: {
  events: readonly { type: string }[];
  times: readonly number[];
  startedAt?: number;
  createdAt: number;
}): number {
  let last = 0;
  input.events.forEach((e, i) => {
    if (e.type !== 'ball') return;
    const t = input.times[i] ?? 0;
    if (t > last) last = t;
  });
  if (last > 0) return last;
  return input.startedAt ?? input.createdAt;
}
