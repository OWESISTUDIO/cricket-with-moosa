import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { isSnapshot, LivePublisher, type LiveSnapshot } from '../src/live/sync';

const valid: LiveSnapshot = {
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
  events: [{ type: 'openers', striker: 'p1', nonStriker: 'p2', bowler: 'p3' }],
  designId: 'broadcast',
  teamColours: ['#111111', '#222222'],
  updatedAt: 1700000000000,
};

describe('isSnapshot — untrusted live snapshots', () => {
  it('accepts a well-formed snapshot', () => {
    expect(isSnapshot(valid)).toBe(true);
  });

  it('rejects snapshots whose setup would crash replay', () => {
    expect(isSnapshot({ ...valid, setup: { ...valid.setup, teams: [] } })).toBe(false);
    expect(isSnapshot({ ...valid, setup: { ...valid.setup, teams: [{ name: 'A', short: 'A', players: [] }, valid.setup.teams[1]] } })).toBe(false);
    expect(isSnapshot({ ...valid, setup: { ...valid.setup, rules: { ...valid.setup.rules, ballsPerOver: 0 } } })).toBe(false);
    expect(isSnapshot({ ...valid, setup: null })).toBe(false);
    expect(isSnapshot({ ...valid, setup: 'not-an-object' })).toBe(false);
  });

  it('rejects malformed or oversized event lists', () => {
    expect(isSnapshot({ ...valid, events: [{ type: 'ball', runs: '4' }] })).toBe(false);
    expect(isSnapshot({ ...valid, events: [{ type: 'ball', runs: 4, extra: 'nope' }] })).toBe(false);
    expect(isSnapshot({ ...valid, events: [{ type: 'unknown' }] })).toBe(false);
    expect(isSnapshot({ ...valid, events: [{ type: 'ball', runs: 4, wicket: { kind: 'bowled' } }] })).toBe(false);
    expect(isSnapshot({ ...valid, events: Array.from({ length: 10_001 }, () => ({ type: 'swap' })) })).toBe(false);
    expect(isSnapshot({ ...valid, updatedAt: Number.NaN })).toBe(false);
  });

  it('accepts an 8-run overthrow ball: the snapshot cap is already 0-100, so no change was needed', () => {
    expect(isSnapshot({ ...valid, events: [...valid.events, { type: 'ball', runs: 8 }] })).toBe(true);
    expect(isSnapshot({ ...valid, events: [...valid.events, { type: 'ball', runs: 101 }] })).toBe(false);
  });

  it('rejects a snapshot dated far in the future, but allows small clock skew', () => {
    // A far-future fake would win every newest-wins comparison and block real updates.
    // Issue 43: an hour-fast scorer clock is tolerated (clamped on
    // read); a day-plus stamp is the spoof shape and still rejected.
    expect(isSnapshot({ ...valid, updatedAt: Date.now() + 60 * 60 * 1000 })).toBe(true);
    expect(isSnapshot({ ...valid, updatedAt: Date.now() + 24 * 60 * 60 * 1000 })).toBe(false);
    // A scorer whose clock is a minute fast is fine.
    expect(isSnapshot({ ...valid, updatedAt: Date.now() + 60 * 1000 })).toBe(true);
    expect(isSnapshot({ ...valid, updatedAt: Date.now() })).toBe(true);
  });

  it('rejects a snapshot whose watch links point off-domain', () => {
    expect(isSnapshot({ ...valid, watch: ['https://youtu.be/abc', 'https://www.facebook.com/watch/?v=1'] })).toBe(true);
    expect(isSnapshot({ ...valid, watch: ['https://evil.com/live', ''] })).toBe(false);
    expect(isSnapshot({ ...valid, watch: ['http://youtu.be/abc', ''] })).toBe(false);
    expect(isSnapshot({ ...valid, watch: ['javascript:alert(1)', ''] })).toBe(false);
  });

  it('accepts a planned match schedule, and rejects a malformed one', () => {
    // The live screen's pre-start panel shows these to a viewer who joins before the
    // first ball; each field is optional on its own, and old snapshots carry none.
    expect(isSnapshot({ ...valid, scheduledDay: 1796784000000, scheduledTime: '17:30', venue: 'National Cricket Ground' })).toBe(true);
    expect(isSnapshot({ ...valid, venue: 'National Cricket Ground' })).toBe(true);
    expect(isSnapshot({ ...valid, scheduledDay: 1796784000000 })).toBe(true);
    expect(isSnapshot({ ...valid, scheduledDay: Number.NaN })).toBe(false);
    expect(isSnapshot({ ...valid, scheduledDay: 'tomorrow' })).toBe(false);
    expect(isSnapshot({ ...valid, scheduledTime: 1730 })).toBe(false);
    expect(isSnapshot({ ...valid, scheduledTime: '5:30 in the evening' })).toBe(false);
    expect(isSnapshot({ ...valid, venue: 42 })).toBe(false);
    expect(isSnapshot({ ...valid, venue: 'x'.repeat(121) })).toBe(false);
  });
});

/** A stand-in WebSocket: records what is sent and lets the test play the broker. */
class FakeSocket {
  static all: FakeSocket[] = [];
  binaryType = '';
  sent: Uint8Array[] = [];
  closed = false;
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: ArrayBuffer }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(public url: string) {
    FakeSocket.all.push(this);
  }
  send(d: Uint8Array) {
    this.sent.push(d);
  }
  close() {
    this.closed = true;
  }
  accept() {
    this.onopen?.();
    this.onmessage?.({ data: Uint8Array.of(0x20, 2, 0, 0).buffer });
  }
  sentPublish() {
    return this.sent.some((p) => (p[0] ?? 0) >> 4 === 3);
  }
}

describe('LivePublisher — oversized snapshots', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    FakeSocket.all = [];
    vi.stubGlobal('WebSocket', FakeSocket);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('skips a snapshot over the broker limit and keeps the last good one in place', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const p = new LivePublisher('ABC123');
    for (const s of FakeSocket.all) s.accept();
    p.publish(valid);
    expect(p.lastPublishOk).toBe(true);
    expect(FakeSocket.all.every((s) => s.sentPublish())).toBe(true);

    const huge: LiveSnapshot = { ...valid, events: Array.from({ length: 12_000 }, () => ({ type: 'ball', runs: 0 }) as const) };
    expect(JSON.stringify(huge).length).toBeGreaterThan(200_000);
    const sentBefore = FakeSocket.all.map((s) => s.sent.length);
    p.publish(huge);
    expect(p.lastPublishOk).toBe(false);
    // Issue 42: plain words for the scorer, not byte counts.
    expect(p.publishError).toContain('viewers tak nahi ja raha');
    expect(warn).toHaveBeenCalled();
    // Nothing went out on either broker: the last good snapshot stays retained.
    expect(FakeSocket.all.map((s) => s.sent.length)).toEqual(sentBefore);
    warn.mockRestore();
    p.close();
  });

  it('publishes the score without logos when a huge data logo busts the limit', () => {
    const p = new LivePublisher('ABC123');
    for (const s of FakeSocket.all) s.accept();
    const withLogo: LiveSnapshot = {
      ...valid,
      setup: {
        ...valid.setup,
        teams: [
          { ...valid.setup.teams[0], logoUrl: `data:image/png;base64,${'A'.repeat(300_000)}` },
          valid.setup.teams[1],
        ] as LiveSnapshot['setup']['teams'],
      },
    };
    p.publish(withLogo);
    expect(p.lastPublishOk).toBe(true);
    expect(FakeSocket.all.every((s) => s.sentPublish())).toBe(true);
    p.close();
  });

  it('reports success again after a normal publish follows a skipped one', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const p = new LivePublisher('ABC123');
    for (const s of FakeSocket.all) s.accept();
    const huge: LiveSnapshot = { ...valid, events: Array.from({ length: 12_000 }, () => ({ type: 'ball', runs: 0 }) as const) };
    p.publish(huge);
    expect(p.lastPublishOk).toBe(false);
    p.publish(valid);
    expect(p.lastPublishOk).toBe(true);
    expect(p.publishError).toBeUndefined();
    warn.mockRestore();
    p.close();
  });
});
