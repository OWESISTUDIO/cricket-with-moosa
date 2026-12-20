import { describe, expect, it } from 'vitest';

import { STALE_AFTER_MS, cardLastScoringAt, isCardLive, isScoringFresh, matchLastScoringAt, scoringAgeMs } from '../src/live/staleness';
import { CLOCK_SKEW_MS, isCard, type PublicCard } from '../src/live/sync';

/**
 * FAISAL's abandoned-match rule (2026-12-08): if scoring is not happening, a
 * match leaves the Live list; when scoring resumes, it comes back. These
 * tests pin the pure decision logic every listing surface shares.
 */

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const T0 = 1_700_000_000_000;

const card = (over: Partial<PublicCard> = {}): PublicCard => ({
  v: 1,
  code: 'ABC123',
  title: 'Lahore vs Karachi',
  teams: [
    { name: 'Lahore', short: 'LHR', colour: '#111111' },
    { name: 'Karachi', short: 'KHI', colour: '#222222' },
  ],
  overs: 20,
  score: 'LHR 124/3 (14.2)',
  updatedAt: T0,
  ...over,
});

const ball = { type: 'ball' };
const batter = { type: 'batter' };
const openers = { type: 'openers' };

describe('matchLastScoringAt — the creator-side stamp', () => {
  it('is the latest ball event time', () => {
    expect(matchLastScoringAt({ events: [openers, ball, ball], times: [100, 200, 350], createdAt: 50 })).toBe(350);
  });

  it('is not extended by non-ball events recorded after the last ball', () => {
    // A new batter walking in is the scorer setting up, not a ball scored:
    // the hour runs from the last ball, as FAISAL's rule states it.
    expect(matchLastScoringAt({ events: [ball, batter], times: [200, 900], createdAt: 50 })).toBe(200);
  });

  it('uses the maximum ball time, not the last event position (edits keep their times)', () => {
    expect(matchLastScoringAt({ events: [ball, ball], times: [500, 300], createdAt: 50 })).toBe(500);
  });

  it('before the first ball, falls back to the start time', () => {
    expect(matchLastScoringAt({ events: [openers], times: [700], startedAt: 600, createdAt: 50 })).toBe(600);
  });

  it('before the first ball and never started, falls back to creation', () => {
    expect(matchLastScoringAt({ events: [], times: [], createdAt: 50 })).toBe(50);
  });

  it('a legacy record whose ball times were never kept falls back to start/creation', () => {
    expect(matchLastScoringAt({ events: [ball, ball], times: [0, 0], startedAt: 600, createdAt: 50 })).toBe(600);
    expect(matchLastScoringAt({ events: [ball], times: [0], createdAt: 50 })).toBe(50);
  });

  it('a missing time entry counts as unknown, never as a fresh ball', () => {
    expect(matchLastScoringAt({ events: [ball, ball], times: [250], createdAt: 50 })).toBe(250);
  });
});

describe('isScoringFresh / scoringAgeMs — the one-hour window', () => {
  it('is fresh inside the hour (innings breaks and short rain delays)', () => {
    expect(isScoringFresh(T0, T0 + 59 * MIN)).toBe(true);
    expect(isScoringFresh(T0, T0)).toBe(true);
  });

  it('is stale at and past the hour', () => {
    expect(isScoringFresh(T0, T0 + STALE_AFTER_MS)).toBe(false);
    expect(isScoringFresh(T0, T0 + 3 * HOUR)).toBe(false);
  });

  it('treats a future stamp as just-now (clock skew never hides a match)', () => {
    expect(scoringAgeMs(T0 + 5 * MIN, T0)).toBe(0);
    expect(isScoringFresh(T0 + 5 * MIN, T0)).toBe(true);
  });
});

describe('isCardLive — what the Live list applies', () => {
  it('a freshly republished card whose last ball is 3 hours old is NOT live', () => {
    // The tester's abandoned match: the card can be re-sent (poll, links,
    // anything) — only the ball stamp decides.
    const c = card({ updatedAt: T0 + 3 * HOUR, lastScoringAt: T0 });
    expect(isCardLive(c, T0 + 3 * HOUR)).toBe(false);
  });

  it('a card scored just now is live, and returns after a stale spell when a new ball lands', () => {
    expect(isCardLive(card({ updatedAt: T0 + 3 * HOUR, lastScoringAt: T0 + 3 * HOUR }), T0 + 3 * HOUR)).toBe(true);
  });

  it('the stamp wins over the publish time (cardLastScoringAt)', () => {
    expect(cardLastScoringAt(card({ updatedAt: 999, lastScoringAt: 123 }))).toBe(123);
  });

  it('a legacy card with no stamp falls back to its publish time, as the list always did', () => {
    expect(cardLastScoringAt(card({ updatedAt: 999 }))).toBe(999);
    expect(isCardLive(card({ updatedAt: T0 }), T0 + 30 * MIN)).toBe(true);
    expect(isCardLive(card({ updatedAt: T0 }), T0 + 2 * HOUR)).toBe(false);
  });

  it('a card stamped slightly in the future stays live (skew)', () => {
    expect(isCardLive(card({ updatedAt: T0, lastScoringAt: T0 + MIN }), T0)).toBe(true);
  });
});

describe('isCard — the stamp is validated like every other field', () => {
  it('accepts a card carrying a sane lastScoringAt', () => {
    expect(isCard(card({ updatedAt: Date.now(), lastScoringAt: Date.now() - HOUR }))).toBe(true);
  });

  it('rejects a far-future lastScoringAt; fast-clock stamp tolerated+clamped (issue 43)', () => {
    expect(isCard(card({ updatedAt: Date.now(), lastScoringAt: Date.now() + CLOCK_SKEW_MS + HOUR }))).toBe(true);
    expect(isCard(card({ updatedAt: Date.now(), lastScoringAt: Date.now() + 24 * HOUR }))).toBe(false);
  });

  it('rejects a non-numeric lastScoringAt', () => {
    expect(isCard({ ...card({ updatedAt: Date.now() }), lastScoringAt: 'just now' })).toBe(false);
  });
});
