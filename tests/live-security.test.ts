import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { CLOCK_SKEW_MS, MAX_DIRECTORY_CARDS, isCard, isSnapshot, watchDirectory, watchLive, type LiveSnapshot, type PublicCard } from '../src/live/sync';

/**
 * Issues #2 and #4: a far-future timestamp must not win "newest wins" forever, and public
 * directory cards must not carry phishing watch links. The unit tests pin the validators;
 * the end-to-end tests play a fake broker so the newest-wins and stale rules are checked
 * where they actually run (watchDirectory / watchLive).
 */

const now = () => Date.now();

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
  updatedAt: now(),
  ...over,
});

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
  events: [{ type: 'openers', striker: 'p1', nonStriker: 'p2', bowler: 'p3' }],
  designId: 'broadcast',
  teamColours: ['#111111', '#222222'],
  updatedAt: now(),
  ...over,
});

describe('isCard — public directory cards', () => {
  it('accepts a valid card with YouTube/Facebook watch links', () => {
    expect(isCard(card({ watch: ['https://youtu.be/abc123', 'https://www.facebook.com/watch/?v=123'] }))).toBe(true);
    expect(isCard(card({ watch: ['https://www.youtube.com/watch?v=abc123', 'https://m.facebook.com/watch/?v=123'] }))).toBe(true);
    expect(isCard(card({ watch: ['https://youtu.be/abc123', 'https://fb.watch/xyz'] }))).toBe(true);
  });

  it('accepts a card with no watch links at all, and one with a single empty slot', () => {
    expect(isCard(card())).toBe(true);
    expect(isCard(card({ watch: ['https://youtu.be/abc123', ''] }))).toBe(true);
    expect(isCard(card({ watch: ['', 'https://www.facebook.com/watch/?v=1'] }))).toBe(true);
  });

  it('tolerates a fast scorer clock (issue 43), rejects far-future spoof', () => {
    // 1 h fast = a phone clock, clamped on read (batch4 pins the clamp).
    expect(isCard(card({ updatedAt: now() + 60 * 60 * 1000 }))).toBe(true);
    expect(isCard(card({ updatedAt: now() + 24 * 60 * 60 * 1000 }))).toBe(false);
    // A phone whose clock is a minute fast is fine.
    expect(isCard(card({ updatedAt: now() + 60 * 1000 }))).toBe(true);
    expect(CLOCK_SKEW_MS).toBe(2 * 60 * 1000);
  });

  it('rejects phishing, off-domain, http and javascript:/data: watch links', () => {
    const bad: Array<[string, string]> = [
      ['https://evil.com/live', ''],
      ['https://evil.com/watch?v=1', 'https://youtu.be/abc'],
      ['http://youtu.be/abc', ''],
      ['http://www.facebook.com/watch/?v=1', ''],
      ['javascript:alert(1)', ''],
      ['data:text/html,<script>alert(1)</script>', ''],
      ['https://youtube.com.evil.com/', ''],
      ['https://www.youtube.com@evil.com/', ''],
      ['https://notyoutube.com/', ''],
      ['https://youtu.be.evil.com/abc', ''],
      ['ftp://youtu.be/abc', ''],
      ['not-a-url', ''],
      ['https://evil.com\\@youtube.com/watch', ''],
      ['https://user:password@youtube.com/watch', ''],
      ['https://youtube.com:8443/watch', ''],
      ['https://you\ntube.com/watch', ''],
    ];
    for (const watch of bad) expect(isCard(card({ watch }))).toBe(false);
  });

  it('rejects a card with a non-numeric updatedAt', () => {
    expect(isCard(card({ updatedAt: Number.NaN }))).toBe(false);
    expect(isCard({ ...card(), updatedAt: 'yesterday' })).toBe(false);
  });

  it('rejects malformed cards that would crash the directory screen (B5)', () => {
    // The directory dereferences teams[0].name/.colour and calls score.replace(...)
    // with no error boundary, so these must never reach it.
    expect(isCard(card({ teams: [null, null] as never }))).toBe(false);
    expect(isCard(card({ teams: [{ name: 'Lahore', short: 'LHR', colour: '#111111' }, null] as never }))).toBe(false);
    expect(isCard(card({ teams: [{ name: 42, short: 'LHR', colour: '#111111' }, { name: 'Karachi', short: 'KHI', colour: '#222222' }] as never }))).toBe(false);
    expect(isCard(card({ teams: [{ name: 'Lahore', short: 'LHR', colour: 7 }, { name: 'Karachi', short: 'KHI', colour: '#222222' }] as never }))).toBe(false);
    expect(isCard(card({ teams: [{ name: 'Lahore', short: 'TOOLONGSHORTX', colour: '#111111' }, { name: 'Karachi', short: 'KHI', colour: '#222222' }] as never }))).toBe(false);
    expect(isCard(card({ score: 42 as never }))).toBe(false);
    expect(isCard(card({ title: 42 as never }))).toBe(false);
    expect(isCard(card({ overs: 0 }))).toBe(false);
    expect(isCard(card({ overs: 201 }))).toBe(false);
    expect(isCard(card({ overs: '20' as never }))).toBe(false);
    expect(isCard(card({ code: 'ABC12' }))).toBe(false);
    expect(isCard(card({ code: 'ABC1234' }))).toBe(false);
    expect(isCard(card({ code: '' }))).toBe(false);
  });

  it('accepts a valid card, including an empty score before the first ball (B5)', () => {
    expect(isCard(card())).toBe(true);
    expect(isCard(card({ score: '' }))).toBe(true);
    expect(isCard(card({ overs: 1 }))).toBe(true);
    expect(isCard(card({ overs: 200 }))).toBe(true);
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
  /** Delivers a broker PUBLISH packet (QoS 0) for the topic, as if it came off the wire. */
  deliver(topic: string, payload: string) {
    const enc = new TextEncoder();
    const topicBytes = enc.encode(topic);
    const payloadBytes = enc.encode(payload);
    const body = new Uint8Array(2 + topicBytes.length + payloadBytes.length);
    body[0] = topicBytes.length >> 8;
    body[1] = topicBytes.length & 255;
    body.set(topicBytes, 2);
    body.set(payloadBytes, 2 + topicBytes.length);
    const len: number[] = [];
    let n = body.length;
    do {
      let b = n % 128;
      n = Math.floor(n / 128);
      if (n > 0) b |= 128;
      len.push(b);
    } while (n > 0);
    const packet = new Uint8Array(1 + len.length + body.length);
    packet[0] = 0x30;
    packet.set(len, 1);
    packet.set(body, 1 + len.length);
    this.onmessage?.({ data: packet.buffer });
  }
}

describe('watchDirectory — end to end over a fake broker', () => {
  const cleanups: Array<() => void> = [];
  beforeEach(() => {
    FakeSocket.all = [];
    vi.stubGlobal('WebSocket', FakeSocket);
  });
  afterEach(() => {
    for (const fn of cleanups.splice(0)) fn();
    vi.unstubAllGlobals();
  });

  function connect() {
    const seen: PublicCard[][] = [];
    const stop = watchDirectory((cards) => seen.push(cards));
    cleanups.push(stop);
    for (const s of FakeSocket.all) s.accept();
    return { seen, socket: FakeSocket.all[0] as FakeSocket };
  }

  it('keeps the newest card and ignores an older re-delivery (newest-wins)', () => {
    const { seen, socket } = connect();
    const t = now();
    socket.deliver('cricketwithmoosa/v1/public/ABC123', JSON.stringify(card({ score: 'LHR 10/0 (2.0)', updatedAt: t })));
    expect(seen.at(-1)?.[0]?.score).toBe('LHR 10/0 (2.0)');
    socket.deliver('cricketwithmoosa/v1/public/ABC123', JSON.stringify(card({ score: 'LHR 50/1 (7.3)', updatedAt: t + 2000 })));
    expect(seen.at(-1)?.[0]?.score).toBe('LHR 50/1 (7.3)');
    // The older card arriving late must not roll the list back.
    socket.deliver('cricketwithmoosa/v1/public/ABC123', JSON.stringify(card({ score: 'LHR 10/0 (2.0)', updatedAt: t })));
    expect(seen.at(-1)?.[0]?.score).toBe('LHR 50/1 (7.3)');
  });

  it('never lists a far-future card; a fast-clock card lists clamped (issue 43)', () => {
    const { seen, socket } = connect();
    socket.deliver('cricketwithmoosa/v1/public/ABC123', JSON.stringify(card({ updatedAt: now() + 24 * 60 * 60 * 1000 })));
    expect(seen).toEqual([]);
    socket.deliver('cricketwithmoosa/v1/public/ABC123', JSON.stringify(card({ updatedAt: now() + 60 * 60 * 1000 })));
    expect(seen.at(-1)?.[0]?.updatedAt).toBeLessThanOrEqual(now() + CLOCK_SKEW_MS + 1000);
  });

  it('rejects mismatched topics, oversized cards and code impersonation', () => {
    const { seen, socket } = connect();
    socket.deliver('other/public/ABC123', JSON.stringify(card()));
    socket.deliver('cricketwithmoosa/v1/public/XYZ123', JSON.stringify(card()));
    socket.deliver('cricketwithmoosa/v1/public/ABC123', JSON.stringify({ ...card(), padding: 'x'.repeat(8192) }));
    expect(seen).toEqual([]);
    socket.deliver('cricketwithmoosa/v1/public/ABC123', JSON.stringify(card()));
    expect(seen.at(-1)?.[0]?.code).toBe('ABC123');
  });

  it('bounds directory memory and keeps newer cards when flooded', () => {
    const { seen, socket } = connect();
    const t = now();
    for (let i = 0; i < MAX_DIRECTORY_CARDS + 10; i++) {
      const code = String(i).padStart(6, '0');
      socket.deliver(`cricketwithmoosa/v1/public/${code}`, JSON.stringify(card({ code, updatedAt: t + i })));
    }
    expect(seen.at(-1)).toHaveLength(MAX_DIRECTORY_CARDS);
    expect(seen.at(-1)?.some((c) => c.code === '000000')).toBe(false);
    expect(seen.at(-1)?.[0]?.code).toBe(String(MAX_DIRECTORY_CARDS + 9).padStart(6, '0'));
  });

  it('never lists a card with a phishing watch link', () => {
    const { seen, socket } = connect();
    socket.deliver('cricketwithmoosa/v1/public/ABC123', JSON.stringify(card({ watch: ['https://evil.com/live', ''] })));
    expect(seen).toEqual([]);
  });

  it('never lists a malformed card with null teams or a non-string score (B5)', () => {
    const { seen, socket } = connect();
    socket.deliver('cricketwithmoosa/v1/public/ABC123', JSON.stringify({ ...card(), teams: [null, null] }));
    socket.deliver('cricketwithmoosa/v1/public/ABC123', JSON.stringify({ ...card(), score: 42 }));
    socket.deliver('cricketwithmoosa/v1/public/ABC123', JSON.stringify({ ...card(), title: 42 }));
    expect(seen).toEqual([]);
    // A well-formed card on the same topic still lists afterwards.
    socket.deliver('cricketwithmoosa/v1/public/ABC123', JSON.stringify(card()));
    expect(seen.at(-1)?.[0]?.code).toBe('ABC123');
  });

  it('filters out a card whose publish time is long past (legacy card, no scoring stamp)', () => {
    const { seen, socket } = connect();
    socket.deliver('cricketwithmoosa/v1/public/ABC123', JSON.stringify(card({ updatedAt: now() - 5 * 60 * 60 * 1000 })));
    expect(seen).toEqual([[]]);
  });

  it('never lists a freshly republished card whose last ball is hours old (abandoned match)', () => {
    const { seen, socket } = connect();
    // Republishes move updatedAt only; the scoring stamp is what the list ages on.
    socket.deliver('cricketwithmoosa/v1/public/ABC123', JSON.stringify(card({ updatedAt: now(), lastScoringAt: now() - 3 * 60 * 60 * 1000 })));
    expect(seen).toEqual([[]]);
    // A newer card for the same code, scored just now, lists as usual.
    socket.deliver('cricketwithmoosa/v1/public/ABC123', JSON.stringify(card({ updatedAt: now() + 1000, lastScoringAt: now() + 1000 })));
    expect(seen.at(-1)?.[0]?.code).toBe('ABC123');
  });

  it('drops a card from an open list when its scoring crosses the hour (timer re-check)', () => {
    vi.useFakeTimers();
    try {
      const { seen, socket } = connect();
      const t = now();
      socket.deliver('cricketwithmoosa/v1/public/ABC123', JSON.stringify(card({ updatedAt: t, lastScoringAt: t })));
      expect(seen.at(-1)?.length).toBe(1);
      vi.advanceTimersByTime(61 * 60 * 1000);
      expect(seen.at(-1)).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('watchLive — newest-wins still works, far-future snapshots blocked', () => {
  const cleanups: Array<() => void> = [];
  beforeEach(() => {
    FakeSocket.all = [];
    vi.stubGlobal('WebSocket', FakeSocket);
  });
  afterEach(() => {
    for (const fn of cleanups.splice(0)) fn();
    vi.unstubAllGlobals();
  });

  function connect() {
    const seen: LiveSnapshot[] = [];
    const stop = watchLive('ABC123', (s) => seen.push(s), () => {});
    cleanups.push(stop);
    for (const s of FakeSocket.all) s.accept();
    return { seen, socket: FakeSocket.all[0] as FakeSocket };
  }

  it('delivers newer snapshots and ignores older ones', () => {
    const { seen, socket } = connect();
    const t = now();
    const topic = 'cricketwithmoosa/v1/ABC123/state';
    socket.deliver(topic, JSON.stringify(snapshot({ updatedAt: t })));
    expect(seen).toHaveLength(1);
    socket.deliver(topic, JSON.stringify(snapshot({ updatedAt: t - 5000 })));
    expect(seen).toHaveLength(1);
    socket.deliver(topic, JSON.stringify(snapshot({ updatedAt: t + 1000 })));
    expect(seen).toHaveLength(2);
    expect(seen.at(-1)?.updatedAt).toBe(t + 1000);
  });

  it('rejects cross-topic and oversized snapshots without poisoning the next update', () => {
    const { seen, socket } = connect();
    socket.deliver('cricketwithmoosa/v1/XYZ123/state', JSON.stringify(snapshot()));
    socket.deliver('cricketwithmoosa/v1/ABC123/state', JSON.stringify({ ...snapshot(), padding: 'x'.repeat(200_000) }));
    expect(seen).toEqual([]);
    socket.deliver('cricketwithmoosa/v1/ABC123/state', JSON.stringify(snapshot()));
    expect(seen).toHaveLength(1);
  });

  it('does not connect using a wildcard as a match code', () => {
    const status = vi.fn();
    const stop = watchLive('ABC12+', vi.fn(), status);
    expect(FakeSocket.all).toHaveLength(0);
    expect(status).toHaveBeenCalledWith(false);
    stop();
  });

  it('ignores a far-future snapshot and keeps accepting real updates after it', () => {
    const { seen, socket } = connect();
    const t = now();
    const topic = 'cricketwithmoosa/v1/ABC123/state';
    socket.deliver(topic, JSON.stringify(snapshot({ updatedAt: t + 24 * 60 * 60 * 1000 })));
    expect(seen).toHaveLength(0);
    // The attack must not poison the session: a genuine current snapshot still flows.
    socket.deliver(topic, JSON.stringify(snapshot({ updatedAt: t })));
    expect(seen).toHaveLength(1);
    expect(seen[0]?.updatedAt).toBe(t);
  });

  it('rejects a far-future snapshot even when it is the first thing seen', () => {
    const { seen, socket } = connect();
    socket.deliver('cricketwithmoosa/v1/ABC123/state', JSON.stringify(snapshot({ updatedAt: now() + 24 * 60 * 60 * 1000 })));
    expect(isSnapshot(snapshot({ updatedAt: now() + 24 * 60 * 60 * 1000 }))).toBe(false);
    expect(seen).toHaveLength(0);
  });
});

describe('isSnapshot string bounds (pass 16D)', () => {
  it('rejects unbounded title, team name, setup id and team colours', () => {
    const base = snapshot();
    expect(isSnapshot(base)).toBe(true);
    expect(isSnapshot({ ...base, setup: { ...base.setup, title: 'x'.repeat(201) } })).toBe(false);
    expect(isSnapshot({ ...base, setup: { ...base.setup, id: 'x'.repeat(129) } })).toBe(false);
    const teams = [{ ...base.setup.teams[0], name: 'x'.repeat(121) }, base.setup.teams[1]] as typeof base.setup.teams;
    expect(isSnapshot({ ...base, setup: { ...base.setup, teams } })).toBe(false);
    expect(isSnapshot({ ...base, teamColours: ['x'.repeat(33), '#222222'] })).toBe(false);
  });
});
