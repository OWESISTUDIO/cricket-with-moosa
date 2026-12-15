import { describe, expect, it } from 'vitest';
import { atInningsBreak, breakReelMoments, cutPlan, inOpenPiece, moments, playerClips, reelPick, type Moment } from '../src/engine/clips';
import { replay } from '../src/engine/replay';
import { DEFAULT_RULES, type MatchEvent, type MatchSetup } from '../src/engine/types';

const team = (p: string) => ({ name: p, short: p, players: Array.from({ length: 6 }, (_, i) => ({ id: `${p}${String(i + 1)}`, name: `${p}${String(i + 1)}` })) });
const setup: MatchSetup = { id: 'c', title: 'A vs B', teams: [team('A'), team('B')], overs: 5, battingFirst: 0, rules: DEFAULT_RULES };
const events: MatchEvent[] = [
  { type: 'openers', striker: 'A1', nonStriker: 'A2', bowler: 'B1' },
  { type: 'ball', runs: 4, boundary: true },
  { type: 'ball', runs: 1 },
  { type: 'ball', runs: 6, boundary: true },
  { type: 'ball', runs: 0, wicket: { kind: 'bowled', out: 'A2' } },
];
const T0 = 1_000_000;
const times = [T0, T0 + 20_000, T0 + 40_000, T0 + 45_000, T0 + 90_000];

describe('highlight moments', () => {
  it('finds the four, the six and the wicket with their times', () => {
    const m = moments(setup, events, times);
    expect(m.map((x) => [x.kind, x.index, x.at])).toEqual([
      ['four', 1, T0 + 20_000],
      ['six', 3, T0 + 45_000],
      ['wicket', 4, T0 + 90_000],
    ]);
  });

  it('credits an innings-closing boundary to the batting team, not the next innings', () => {
    const oneOver: MatchSetup = { ...setup, overs: 1 };
    const ev: MatchEvent[] = [
      { type: 'openers', striker: 'A1', nonStriker: 'A2', bowler: 'B1' },
      { type: 'ball', runs: 0 }, { type: 'ball', runs: 0 }, { type: 'ball', runs: 0 },
      { type: 'ball', runs: 0 }, { type: 'ball', runs: 0 },
      { type: 'ball', runs: 4, boundary: true }, // last ball: closes innings 1
      { type: 'openers', striker: 'B1', nonStriker: 'B2', bowler: 'A1' },
      { type: 'ball', runs: 6, boundary: true },
    ];
    const ts = ev.map((_, i) => T0 + i * 20_000);
    expect(moments(oneOver, ev, ts).map((x) => [x.kind, x.team])).toEqual([['four', 0], ['six', 1]]);
  });

  it('has nothing without times (scored on another phone)', () => {
    expect(moments(setup, events, undefined)).toEqual([]);
  });
});

describe('what to cut', () => {
  const list = moments(setup, events, times);

  it('cuts each moment from its own recording, joining pieces that overlap', () => {
    const plan = cutPlan(list, [{ path: '/r1.mp4', start: T0 + 10_000, end: T0 + 60_000 }, { path: '/r2.mp4', start: T0 + 70_000, end: T0 + 100_000 }], 9000, 4000);
    expect(plan).toEqual([
      // four at 10s and six at 35s into r1: separate pieces.
      { path: '/r1.mp4', segments: [[1_000, 14_000], [26_000, 39_000]] },
      // wicket 20s into r2.
      { path: '/r2.mp4', segments: [[11_000, 24_000]] },
    ]);
  });

  it('joins moments close together into one piece and never starts before the recording', () => {
    const close: Moment[] = [
      { index: 1, kind: 'four', at: T0 + 2_000, over: '0.1', label: '4', team: 0 },
      { index: 2, kind: 'six', at: T0 + 8_000, over: '0.2', label: '6', team: 0 },
    ];
    expect(cutPlan(close, [{ path: '/r.mp4', start: T0, end: T0 + 20_000 }], 9000, 4000)).toEqual([{ path: '/r.mp4', segments: [[0, 12_000]] }]);
  });

  it('never cuts from a recording still being written (no end): its moments wait for the piece to close', () => {
    // The six at 35s sits in the finished first piece; the wicket at 80s is only in the open one.
    const plan = cutPlan(list, [{ path: '/r1.mp4', start: T0 + 10_000, end: T0 + 60_000 }, { path: '/r2.mp4', start: T0 + 70_000 }], 9000, 4000);
    expect(plan).toEqual([{ path: '/r1.mp4', segments: [[1_000, 14_000], [26_000, 39_000]] }]);
    expect(cutPlan(list, [{ path: '/r2.mp4', start: T0 + 70_000 }], 9000, 4000)).toEqual([]);
  });

  it('a moment only in an open piece is flagged, and one in a finished piece is not', () => {
    const open = [{ path: '/r2.mp4', start: T0 + 70_000 }];
    const closed = [{ path: '/r1.mp4', start: T0 + 10_000, end: T0 + 60_000 }];
    const wicket = list[2]!;
    const six = list[1]!;
    expect(inOpenPiece(wicket, [...closed, ...open])).toBe(true);
    expect(inOpenPiece(six, [...closed, ...open])).toBe(false);
    expect(inOpenPiece(wicket, closed)).toBe(false);
  });

  describe('legacy clean recording pieces', () => {
    const main = { path: '/m.mp4', start: T0, end: T0 + 100_000 };
    const clean = { path: '/m-clean.mp4', start: T0, end: T0 + 100_000, kind: 'clean' as const };

    it('cuts every moment from the clean piece when it covers them (no ads baked in)', () => {
      expect(cutPlan(list, [main, clean], 9000, 4000)).toEqual([
        { path: '/m-clean.mp4', segments: [[11_000, 24_000], [36_000, 49_000], [81_000, 94_000]] },
      ]);
    });

    it('falls back to the legacy composited piece for moments clean does not cover', () => {
      // The legacy clean recording stopped at 60s: the wicket at 90s is cut
      // from the old composited recording, earlier moments still from clean.
      const shortClean = { ...clean, end: T0 + 60_000 };
      // Parts are chronological, so the joined video plays in match order.
      expect(cutPlan(list, [main, shortClean], 9000, 4000)).toEqual([
        { path: '/m-clean.mp4', segments: [[11_000, 24_000], [36_000, 49_000]] },
        { path: '/m.mp4', segments: [[81_000, 94_000]] },
      ]);
    });

    it('clamps a moment window to the clean piece that covers the moment', () => {
      // Clean started 10s after the main piece: the four (at +20s) is 10s into it,
      // and its 9s-before window is clamped to the clean piece's start.
      const lateClean = { ...clean, start: T0 + 10_000 };
      const four = list[0]!;
      expect(cutPlan([four], [main, lateClean], 9000, 4000)).toEqual([{ path: '/m-clean.mp4', segments: [[1_000, 14_000]] }]);
      // A moment before the clean piece started falls back to the main piece.
      const early: Moment = { index: 0, kind: 'four', at: T0 + 5_000, over: '0.0', label: '4', team: 0 };
      expect(cutPlan([early], [main, lateClean], 9000, 4000)).toEqual([{ path: '/m.mp4', segments: [[0, 9_000]] }]);
    });

    it('never cuts from a legacy clean piece still being written: its moments use the composited piece', () => {
      const openClean = { path: '/m-clean.mp4', start: T0, kind: 'clean' as const };
      expect(cutPlan(list, [main, openClean], 9000, 4000)).toEqual([
        { path: '/m.mp4', segments: [[11_000, 24_000], [36_000, 49_000], [81_000, 94_000]] },
      ]);
    });

    it('keeps match order when clean covers only the middle moments', () => {
      // Clean ran only +40s..+60s: the middle moment cuts from clean, the
      // moments either side from the composited piece. Grouping the
      // composited segments into one entry played +80s before +50s.
      const midClean = { path: '/m-clean.mp4', start: T0 + 40_000, end: T0 + 60_000, kind: 'clean' as const };
      const at = (sec: number): Moment => ({ index: sec, kind: 'six', at: T0 + sec * 1000, over: '', label: '', team: 0 });
      expect(cutPlan([at(20), at(50), at(80)], [main, midClean], 9000, 4000)).toEqual([
        { path: '/m.mp4', segments: [[11_000, 24_000]] },
        { path: '/m-clean.mp4', segments: [[1_000, 14_000]] },
        { path: '/m.mp4', segments: [[71_000, 84_000]] },
      ]);
    });

    it('a current sole clean recording (ordinary piece) cuts directly', () => {
      expect(cutPlan(list, [main], 9000, 4000)).toEqual([
        { path: '/m.mp4', segments: [[11_000, 24_000], [36_000, 49_000], [81_000, 94_000]] },
      ]);
    });
  });

  describe('a window spanning recording pieces (replay tap / restart / reconnect)', () => {
    const wicketAt = (at: number): Moment => ({ index: 4, kind: 'wicket', at, over: '0.4', label: 'W', team: 0 });

    it('keeps the run-up from the previous piece when the moment lands just after a restart', () => {
      // Piece 1 closed at +30s (a replay tap), piece 2 started at once; the
      // wicket at +34s needs 9s before it, 5s of which live in piece 1.
      const pieces = [
        { path: '/p1.mp4', start: T0, end: T0 + 30_000 },
        { path: '/p2.mp4', start: T0 + 30_000, end: T0 + 90_000 },
      ];
      expect(cutPlan([wicketAt(T0 + 34_000)], pieces, 9000, 4000)).toEqual([
        { path: '/p1.mp4', segments: [[25_000, 30_000]] },
        { path: '/p2.mp4', segments: [[0, 8_000]] },
      ]);
    });

    it('keeps the seconds after the moment when a replay tap closed its piece early', () => {
      // Wicket at +28s, piece closed at +30s for its replay; the +4s tail
      // continues in the next piece instead of being cut at 2s.
      const pieces = [
        { path: '/p1.mp4', start: T0, end: T0 + 30_000 },
        { path: '/p2.mp4', start: T0 + 31_000, end: T0 + 90_000 },
      ];
      expect(cutPlan([wicketAt(T0 + 28_000)], pieces, 9000, 4000)).toEqual([
        { path: '/p1.mp4', segments: [[19_000, 30_000]] },
        { path: '/p2.mp4', segments: [[0, 1_000]] },
      ]);
    });

    it('a wicket during a sponsor ad cuts the clean action at its true place in the window', () => {
      // The ad covered the stream from +20s to +35s; the clean pieces ran
      // straight through it (closing only for an earlier replay at +25s), so
      // the wicket at +30s is cut whole, run-up and tail, from clean pieces.
      const pieces = [
        { path: '/p1.mp4', start: T0, end: T0 + 25_000 },
        { path: '/p2.mp4', start: T0 + 25_000, end: T0 + 90_000 },
      ];
      expect(cutPlan([wicketAt(T0 + 30_000)], pieces, 9000, 4000)).toEqual([
        { path: '/p1.mp4', segments: [[21_000, 25_000]] },
        { path: '/p2.mp4', segments: [[0, 9_000]] },
      ]);
    });

    it('never cuts a moment that fell in a recording gap, even with pieces either side', () => {
      const pieces = [
        { path: '/p1.mp4', start: T0, end: T0 + 30_000 },
        { path: '/p2.mp4', start: T0 + 40_000, end: T0 + 90_000 },
      ];
      expect(cutPlan([wicketAt(T0 + 35_000)], pieces, 9000, 4000)).toEqual([]);
    });

    it('joins across a short restart gap inside the window without inventing the gap', () => {
      const pieces = [
        { path: '/p1.mp4', start: T0, end: T0 + 30_000 },
        { path: '/p2.mp4', start: T0 + 32_000, end: T0 + 90_000 },
      ];
      expect(cutPlan([wicketAt(T0 + 36_000)], pieces, 9000, 4000)).toEqual([
        { path: '/p1.mp4', segments: [[27_000, 30_000]] },
        { path: '/p2.mp4', segments: [[0, 8_000]] },
      ]);
    });

    it('a piece stamped closed after its successor started does not claim the successor span', () => {
      // Piece 1's 'stopped' landed late, stamping it closed at +90s
      // although its file really ends where piece 2 began (+30s). The
      // window starts in piece 1: cutting it whole from piece 1 ran off
      // its real frames and lost the wicket in piece 2.
      const pieces = [
        { path: '/p1.mp4', start: T0, end: T0 + 90_000 },
        { path: '/p2.mp4', start: T0 + 30_000, end: T0 + 60_000 },
      ];
      expect(cutPlan([wicketAt(T0 + 34_000)], pieces, 9000, 4000)).toEqual([
        { path: '/p1.mp4', segments: [[25_000, 30_000]] },
        { path: '/p2.mp4', segments: [[0, 8_000]] },
      ]);
      // Once the successor runs out the older piece covers again.
      expect(cutPlan([wicketAt(T0 + 65_000)], pieces, 9000, 4000)).toEqual([
        { path: '/p2.mp4', segments: [[26_000, 30_000]] },
        { path: '/p1.mp4', segments: [[60_000, 69_000]] },
      ]);
    });

    it('switches to a legacy clean piece that starts mid-window', () => {
      // The window begins before the clean piece started: span-by-span
      // preference means the moment itself still cuts from clean, not
      // from the composited piece claiming the whole window.
      const main = { path: '/m.mp4', start: T0, end: T0 + 100_000 };
      const lateClean = { path: '/m-clean.mp4', start: T0 + 10_000, end: T0 + 100_000, kind: 'clean' as const };
      expect(cutPlan([wicketAt(T0 + 14_000)], [main, lateClean], 9000, 4000)).toEqual([
        { path: '/m.mp4', segments: [[5_000, 10_000]] },
        { path: '/m-clean.mp4', segments: [[0, 8_000]] },
      ]);
    });

    it('spans three short pieces and stays chronological when pieces arrive unsorted', () => {
      const pieces = [
        { path: '/p3.mp4', start: T0 + 40_000, end: T0 + 90_000 },
        { path: '/p1.mp4', start: T0, end: T0 + 20_000 },
        { path: '/p2.mp4', start: T0 + 20_000, end: T0 + 40_000 },
      ];
      expect(cutPlan([wicketAt(T0 + 42_000)], pieces, 25_000, 4000)).toEqual([
        { path: '/p1.mp4', segments: [[17_000, 20_000]] },
        { path: '/p2.mp4', segments: [[0, 20_000]] },
        { path: '/p3.mp4', segments: [[0, 6_000]] },
      ]);
    });
  });

  it('a legacy clean piece stamped closed late does not claim the composited successor span', () => {
    // Clean stopped at +30s (no clean successor followed) but its
    // 'stopped' landed late, stamping it closed at +90s; the composited
    // successor from +30s holds the wicket at +34s. Preferring clean on
    // its stamped end cut an empty clean segment and lost the moment.
    const pieces = [
      { path: '/m-clean.mp4', start: T0, end: T0 + 90_000, kind: 'clean' as const },
      { path: '/m.mp4', start: T0, end: T0 + 30_000 },
      { path: '/m2.mp4', start: T0 + 30_000, end: T0 + 90_000 },
    ];
    expect(cutPlan([{ index: 4, kind: 'wicket', at: T0 + 34_000, over: '0.4', label: 'W', team: 0 }], pieces, 9000, 4000)).toEqual([
      { path: '/m-clean.mp4', segments: [[25_000, 30_000]] },
      { path: '/m2.mp4', segments: [[0, 8_000]] },
    ]);
  });

  it('joins same-piece cuts separated by less than a keyframe interval', () => {
    // Moments 14s apart: windows [11s,24s] and [25s,38s] leave a 1s gap.
    // Cut separately, the second cut starts at the keyframe at/before
    // 25s and replays the first cut's tail; joined, it plays through.
    const close: Moment[] = [
      { index: 1, kind: 'four', at: T0 + 20_000, over: '0.1', label: '4', team: 0 },
      { index: 2, kind: 'six', at: T0 + 34_000, over: '0.2', label: '6', team: 0 },
    ];
    expect(cutPlan(close, [{ path: '/r.mp4', start: T0, end: T0 + 90_000 }], 9000, 4000))
      .toEqual([{ path: '/r.mp4', segments: [[11_000, 38_000]] }]);
    // A wider gap stays two cuts: no run-up is invented between moments.
    const apart: Moment[] = [close[0]!, { ...close[1]!, at: T0 + 40_000 }];
    expect(cutPlan(apart, [{ path: '/r.mp4', start: T0, end: T0 + 90_000 }], 9000, 4000))
      .toEqual([{ path: '/r.mp4', segments: [[11_000, 24_000], [31_000, 44_000]] }]);
  });

  it('picks sixes, then wickets, then fours for a reel, in match order', () => {
    const many: Moment[] = [
      { index: 1, kind: 'four', at: 1, over: '', label: '', team: 0 },
      { index: 2, kind: 'six', at: 2, over: '', label: '', team: 0 },
      { index: 3, kind: 'wicket', at: 3, over: '', label: '', team: 1 },
      { index: 4, kind: 'four', at: 4, over: '', label: '', team: 1 },
    ];
    expect(reelPick(many, 2).map((m) => m.kind)).toEqual(['six', 'wicket']);
  });
});

describe("a player's own clips", () => {
  const ms = [{ setup, events, times }];
  const kinds = (name: string, side: 'bat' | 'bowl') => playerClips(ms, name, side).map((x) => x.moment.kind);

  it('gives a batter the boundaries they hit and the ball they were out', () => {
    expect(kinds('A1', 'bat')).toEqual(['four']);
    expect(kinds('a2 ', 'bat')).toEqual(['six', 'wicket']);
  });

  it('gives a bowler the wickets they took', () => {
    expect(kinds('B1', 'bowl')).toEqual(['wicket']);
    expect(kinds('B2', 'bowl')).toEqual([]);
  });
});

describe('the innings-break reel', () => {
  const oneOver: MatchSetup = { ...setup, overs: 1 };
  const firstInnings: MatchEvent[] = [
    { type: 'openers', striker: 'A1', nonStriker: 'A2', bowler: 'B1' },
    { type: 'ball', runs: 4, boundary: true },
    { type: 'ball', runs: 0 }, { type: 'ball', runs: 0 },
    { type: 'ball', runs: 0 }, { type: 'ball', runs: 0 },
    { type: 'ball', runs: 6, boundary: true }, // last ball closes innings 1
  ];
  const ts = firstInnings.map((_, i) => T0 + i * 20_000);

  it('is at the break once the innings closes, before the next openers are in', () => {
    const state = replay(oneOver, firstInnings);
    // The engine has already opened innings 2: current.closed is false
    // and gating the reel on it meant it could never play.
    expect(state.current.closed).toBe(false);
    expect(atInningsBreak(state)).toBe(true);
    expect(atInningsBreak(replay(oneOver, firstInnings.slice(0, 3)))).toBe(false);
    const resumed = replay(oneOver, [...firstInnings, { type: 'openers', striker: 'B1', nonStriker: 'B2', bowler: 'A1' }]);
    expect(atInningsBreak(resumed)).toBe(false);
  });

  it('reels the finished innings moments at the break, not nothing', () => {
    const state = replay(oneOver, firstInnings);
    expect(breakReelMoments(oneOver, firstInnings, ts, state).map((m) => m.kind)).toEqual(['four', 'six']);
    // After the next openers, the finished innings is still the reel's.
    const ev2: MatchEvent[] = [...firstInnings,
      { type: 'openers', striker: 'B1', nonStriker: 'B2', bowler: 'A1' },
      { type: 'ball', runs: 4, boundary: true }];
    const ts2 = ev2.map((_, i) => T0 + i * 20_000);
    expect(breakReelMoments(oneOver, ev2, ts2, replay(oneOver, ev2)).map((m) => [m.kind, m.team]))
      .toEqual([['four', 0], ['six', 0]]);
  });
});
