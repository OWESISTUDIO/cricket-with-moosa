import { describe, expect, it } from 'vitest';

import {
  applyVote,
  applyVoteToPoll,
  cleanPollInput,
  createPoll,
  endPoll,
  getPollSnapshot,
  isPollVote,
  pollPercentages,
  pollVoteTopic,
  startPoll,
  totalVotes,
  type PollVote,
} from '../src/live/poll';
import { isSnapshot, MAX_POLL_COUNT, type LiveSnapshot, type PollSnapshot } from '../src/live/sync';

/**
 * Live viewer polls: the host starts a poll, viewers vote on the poll-votes topic,
 * the host tallies (one vote per device, open poll only, capped counts) and the
 * results ride the snapshot. These tests pin the pure logic, the wire validator,
 * the host store, and the snapshot validator's poll rules.
 */

const CODE = 'ABC123';
const NOW = 1_700_000_000_000;

const poll = (over: Partial<PollSnapshot> = {}): PollSnapshot => ({
  id: 'poll-1',
  question: 'Kaun jeetega?',
  options: ['Lahore', 'Karachi'],
  counts: [0, 0],
  status: 'open',
  startedAt: NOW,
  updatedAt: NOW,
  ...over,
});

const vote = (over: Partial<PollVote> = {}): PollVote => ({
  v: 1,
  code: CODE,
  pollId: 'poll-1',
  voter: 'voter-1',
  option: 0,
  at: Date.now(),
  ...over,
});

describe('cleanPollInput — the host draft', () => {
  it('trims and accepts a good draft', () => {
    expect(cleanPollInput('  Kaun jeetega? ', [' Lahore ', 'Karachi'])).toEqual({ question: 'Kaun jeetega?', options: ['Lahore', 'Karachi'] });
  });
  it('rejects an empty or overlong question', () => {
    expect(typeof cleanPollInput('   ', ['A', 'B'])).toBe('string');
    expect(typeof cleanPollInput('x'.repeat(121), ['A', 'B'])).toBe('string');
  });
  it('rejects fewer than 2 or more than 4 options', () => {
    expect(typeof cleanPollInput('Q?', ['A'])).toBe('string');
    expect(typeof cleanPollInput('Q?', ['A', 'B', 'C', 'D', 'E'])).toBe('string');
    expect(cleanPollInput('Q?', ['A', 'B', 'C', 'D'])).not.toBeTypeOf('string');
  });
  it('rejects empty, overlong or duplicate options', () => {
    expect(typeof cleanPollInput('Q?', ['A', ' '])).toBe('string');
    expect(typeof cleanPollInput('Q?', ['A', 'x'.repeat(41)])).toBe('string');
    expect(typeof cleanPollInput('Q?', ['Lahore', 'lahore'])).toBe('string');
  });
});

describe('pollPercentages / totalVotes', () => {
  it('is all zeros with no votes (never NaN, never a fake leader)', () => {
    expect(pollPercentages([0, 0])).toEqual([0, 0]);
    expect(pollPercentages([0, 0, 0])).toEqual([0, 0, 0]);
    expect(totalVotes([0, 0])).toBe(0);
  });
  it('splits evenly and always adds up to exactly 100', () => {
    expect(pollPercentages([1, 1])).toEqual([50, 50]);
    expect(pollPercentages([1, 1, 1])).toEqual([34, 33, 33]);
    expect(pollPercentages([2, 1])).toEqual([67, 33]);
    expect(pollPercentages([10, 0])).toEqual([100, 0]);
    for (const counts of [[3, 5, 2], [7, 7, 7, 7], [1, 0, 0], [123, 456, 789, 12]]) {
      expect(pollPercentages(counts).reduce((a, b) => a + b, 0)).toBe(100);
    }
  });
  it('never produces negative or NaN shares from junk counts', () => {
    const out = pollPercentages([-5, Number.NaN, 10]);
    expect(out.every((n) => Number.isInteger(n) && n >= 0)).toBe(true);
    expect(totalVotes([-5, Number.NaN, 10])).toBe(10);
  });
});

describe('applyVoteToPoll — the tally rules', () => {
  it('counts a vote and returns a new poll (the old one is untouched)', () => {
    const voters = new Set<string>();
    const before = poll();
    const after = applyVoteToPoll(before, voters, vote(), NOW + 1);
    expect(after?.counts).toEqual([1, 0]);
    expect(before.counts).toEqual([0, 0]);
    expect(after?.updatedAt).toBeGreaterThan(before.updatedAt);
  });
  it('counts one vote per voter per poll — a second vote (even for another option) is turned away', () => {
    const voters = new Set<string>();
    const p1 = applyVoteToPoll(poll(), voters, vote(), NOW + 1);
    expect(p1).not.toBeNull();
    expect(applyVoteToPoll(p1 as PollSnapshot, voters, vote({ option: 1 }), NOW + 2)).toBeNull();
    // The same voter on a NEW poll may vote again: the voter set is per poll (the
    // host store makes a fresh one in startPoll), so a new poll gets a new set.
    const fresh = createPoll({ question: 'Q?', options: ['A', 'B'] }, NOW + 3, 'poll-2');
    expect(applyVoteToPoll(fresh, new Set<string>(), vote({ pollId: 'poll-2' }), NOW + 4)).not.toBeNull();
  });
  it('refuses votes for another poll, a closed poll, and out-of-range options', () => {
    const voters = new Set<string>();
    expect(applyVoteToPoll(poll(), voters, vote({ pollId: 'poll-9' }), NOW)).toBeNull();
    expect(applyVoteToPoll(poll({ status: 'closed', endedAt: NOW }), voters, vote(), NOW)).toBeNull();
    expect(applyVoteToPoll(poll(), voters, vote({ option: 2 }), NOW)).toBeNull();
    expect(applyVoteToPoll(poll(), voters, vote({ option: -1 }), NOW)).toBeNull();
    expect(voters.size).toBe(0);
  });
  it('never counts past the per-option cap', () => {
    const voters = new Set<string>();
    const capped = poll({ counts: [MAX_POLL_COUNT, 0] });
    expect(applyVoteToPoll(capped, voters, vote(), NOW)).toBeNull();
    expect(voters.has('voter-1')).toBe(false);
  });
});

describe('isPollVote — the wire validator', () => {
  it('accepts a well-formed vote and names the topic', () => {
    expect(isPollVote(vote(), CODE)).toBe(true);
    expect(isPollVote(vote({ code: 'abc123' }), CODE)).toBe(true);
    expect(pollVoteTopic('abc123')).toBe('cricketwithmoosa/v1/ABC123/poll-votes');
  });
  it('rejects votes for another match, bad shapes and far-future timestamps', () => {
    expect(isPollVote(vote({ code: 'ZZZ999' }), CODE)).toBe(false);
    expect(isPollVote(vote({ v: 2 as never }), CODE)).toBe(false);
    expect(isPollVote(vote({ pollId: '' }), CODE)).toBe(false);
    expect(isPollVote(vote({ voter: '' }), CODE)).toBe(false);
    expect(isPollVote(vote({ option: 4 }), CODE)).toBe(false);
    expect(isPollVote(vote({ option: 1.5 }), CODE)).toBe(false);
    expect(isPollVote(vote({ at: Date.now() + 10 * 60 * 1000 }), CODE)).toBe(false);
    expect(isPollVote(null, CODE)).toBe(false);
    expect(isPollVote('vote', CODE)).toBe(false);
  });
});

describe('host store — start, tally, end', () => {
  it('starts a poll, counts votes once per device, and freezes on end', () => {
    const id = 'match-poll-1';
    expect(startPoll(id, 'Kaun jeetega?', ['Lahore', 'Karachi'], NOW)).toBeNull();
    const started = getPollSnapshot(id);
    expect(started?.status).toBe('open');
    expect(started?.counts).toEqual([0, 0]);

    expect(applyVote(id, vote({ pollId: started?.id }), NOW + 1)).toBe(true);
    expect(applyVote(id, vote({ pollId: started?.id, option: 1 }), NOW + 2)).toBe(false); // same device again
    expect(applyVote(id, vote({ pollId: started?.id, voter: 'voter-2', option: 1 }), NOW + 3)).toBe(true);
    expect(getPollSnapshot(id)?.counts).toEqual([1, 1]);

    endPoll(id, NOW + 4);
    const closed = getPollSnapshot(id);
    expect(closed?.status).toBe('closed');
    expect(closed?.endedAt).toBe(NOW + 4);
    expect(applyVote(id, vote({ pollId: started?.id, voter: 'voter-3' }), NOW + 5)).toBe(false);
    expect(getPollSnapshot(id)?.counts).toEqual([1, 1]);
  });
  it('a new poll resets counts and voters', () => {
    const id = 'match-poll-2';
    startPoll(id, 'Q1?', ['A', 'B'], NOW);
    const first = getPollSnapshot(id);
    applyVote(id, vote({ pollId: first?.id }), NOW + 1);
    startPoll(id, 'Q2?', ['A', 'B'], NOW + 2);
    const second = getPollSnapshot(id);
    expect(second?.id).not.toBe(first?.id);
    expect(second?.counts).toEqual([0, 0]);
    expect(applyVote(id, vote({ pollId: second?.id }), NOW + 3)).toBe(true); // same device, new poll
  });
  it('refuses a bad draft and leaves no poll behind', () => {
    const id = 'match-poll-3';
    expect(startPoll(id, '', ['A', 'B'], NOW)).toBeTypeOf('string');
    expect(getPollSnapshot(id)).toBeNull();
  });
});

describe('isSnapshot — poll validation', () => {
  const snapshot = (over: Partial<LiveSnapshot> = {}): LiveSnapshot => ({
    v: 1,
    setup: {
      id: 'm1',
      title: 'A vs B',
      teams: [
        { name: 'A', short: 'A', players: [{ id: 'p1', name: 'Ali' }, { id: 'p2', name: 'Moosa' }] },
        { name: 'B', short: 'B', players: [{ id: 'p3', name: 'Ahmed' }, { id: 'p4', name: 'Bilal' }] },
      ],
      overs: 5,
      battingFirst: 0,
      rules: { ballsPerOver: 6, wideRuns: 1, noBallRuns: 1, freeHit: true, lastManStands: false },
    },
    events: [],
    designId: 'broadcast',
    teamColours: ['#111111', '#222222'],
    updatedAt: Date.now(),
    ...over,
  });
  const freshPoll = (): PollSnapshot => ({ ...poll(), startedAt: Date.now(), updatedAt: Date.now() });

  it('accepts a snapshot with a valid poll, and one with no poll at all', () => {
    expect(isSnapshot(snapshot({ poll: freshPoll() }))).toBe(true);
    expect(isSnapshot(snapshot())).toBe(true);
  });
  it('rejects malformed polls: bad counts, mismatched lengths, absurd totals', () => {
    expect(isSnapshot(snapshot({ poll: { ...freshPoll(), counts: [1] } }))).toBe(false);
    expect(isSnapshot(snapshot({ poll: { ...freshPoll(), counts: [MAX_POLL_COUNT + 1, 0] } }))).toBe(false);
    expect(isSnapshot(snapshot({ poll: { ...freshPoll(), counts: [-1, 0] } }))).toBe(false);
    expect(isSnapshot(snapshot({ poll: { ...freshPoll(), counts: [Number.NaN, 0] } }))).toBe(false);
    expect(isSnapshot(snapshot({ poll: { ...freshPoll(), options: ['Only'] } }))).toBe(false);
    expect(isSnapshot(snapshot({ poll: { ...freshPoll(), question: '' } }))).toBe(false);
    expect(isSnapshot(snapshot({ poll: { ...freshPoll(), status: 'closed' } }))).toBe(false); // closed without endedAt
    expect(isSnapshot(snapshot({ poll: { ...freshPoll(), updatedAt: Date.now() + 10 * 60 * 1000 } }))).toBe(false);
  });
});

describe('poll overlay visibility (stream card + hide chip)', () => {
  it('shows while open, briefly after closing, then not at all', async () => {
    const { pollOverlayVisible, POLL_OVERLAY_AFTER_MS } = await import('../src/live/poll');
    const open = poll({ status: 'open' });
    expect(pollOverlayVisible(open, NOW)).toBe(true);
    expect(pollOverlayVisible(null, NOW)).toBe(false);
    const closed = poll({ status: 'closed', endedAt: NOW });
    expect(pollOverlayVisible(closed, NOW + POLL_OVERLAY_AFTER_MS)).toBe(true);
    expect(pollOverlayVisible(closed, NOW + POLL_OVERLAY_AFTER_MS + 1)).toBe(false);
    expect(pollOverlayVisible(poll({ status: 'closed' }), NOW)).toBe(false);
  });
});
