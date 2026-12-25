import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  applyLiveDelta,
  DELTA_HEARTBEAT_MS,
  diffSnapshot,
  isLiveDelta,
  LivePublisher,
  overCompleted,
  PUBLISH_COALESCE_MS,
  watchLive,
  type LiveDelta,
  type LiveSnapshot,
} from '../src/live/sync';
import { signAck, signCommand, teamKeys } from '../src/team/protocol';
import { ScoreSendQueue } from '../src/team/scoreQueue';
import { DESIGNS } from '../src/design/themes';
import type { MatchEvent } from '../src/engine/types';

const base: LiveSnapshot = {
  v: 1,
  setup: {
    id: 'm1',
    title: 'Lahore Lions vs Karachi Kings',
    teams: [
      { name: 'Lahore Lions', short: 'LHR', players: [{ id: 'p1', name: 'Ali Raza' }, { id: 'p2', name: 'Moosa Khan' }] },
      { name: 'Karachi Kings', short: 'KHI', players: [{ id: 'p3', name: 'Ahmed Shah' }, { id: 'p4', name: 'Bilal Ahmed' }] },
    ],
    overs: 20,
    battingFirst: 0,
    rules: { ballsPerOver: 6, wideRuns: 1, noBallRuns: 1, freeHit: true, lastManStands: false },
  },
  events: [{ type: 'openers', striker: 'p1', nonStriker: 'p2', bowler: 'p3' }],
  designId: 'broadcast',
  teamColours: ['#111111', '#222222'],
  updatedAt: 1_700_000_000_000,
  lastScoringAt: 1_700_000_000_000,
};

const ball = (runs: number, extra?: Partial<Extract<MatchEvent, { type: 'ball' }>>): MatchEvent =>
  ({ type: 'ball', runs, ...extra }) as MatchEvent;
const withEvents = (events: MatchEvent[], updatedAt: number, rest?: Partial<LiveSnapshot>): LiveSnapshot =>
  ({ ...base, events, updatedAt, lastScoringAt: updatedAt, ...rest });
const bytes = (s: string) => new TextEncoder().encode(s).length;

/** A stand-in WebSocket recording publish packets per broker (same shape as syncPerf). */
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
  deliver(topic: string, payload: string) {
    const enc = new TextEncoder();
    const t = enc.encode(topic);
    const body = new Uint8Array(2 + t.length + enc.encode(payload).length);
    body[0] = t.length >> 8;
    body[1] = t.length & 255;
    body.set(t, 2);
    body.set(enc.encode(payload), 2 + t.length);
    const head: number[] = [0x30];
    let n = body.length;
    do {
      let byte = n % 128;
      n = Math.floor(n / 128);
      if (n > 0) byte |= 128;
      head.push(byte);
    } while (n > 0);
    const packet = new Uint8Array(head.length + body.length);
    packet.set(head, 0);
    packet.set(body, head.length);
    this.onmessage?.({ data: packet.buffer });
  }
  publishes(): { topic: string; payload: string }[] {
    const out: { topic: string; payload: string }[] = [];
    for (const p of this.sent) {
      if ((p[0] ?? 0) >> 4 !== 3) continue;
      let i = 1;
      let length = 0;
      let mult = 1;
      for (;;) {
        const byte = p[i++] as number;
        length += (byte & 127) * mult;
        mult *= 128;
        if (!(byte & 128)) break;
      }
      const body = p.subarray(i, i + length);
      const topicLength = ((body[0] ?? 0) << 8) | (body[1] ?? 0);
      out.push({
        topic: new TextDecoder().decode(body.subarray(2, 2 + topicLength)),
        payload: new TextDecoder().decode(body.subarray(2 + topicLength)),
      });
    }
    return out;
  }
}

const STATE = 'cricketwithmoosa/v1/ABC123/state';
const DELTA = 'cricketwithmoosa/v1/ABC123/delta';
const REQ = 'cricketwithmoosa/v1/ABC123/req';
const onTopic = (s: FakeSocket, topic: string) => s.publishes().filter((x) => x.topic === topic).map((x) => x.payload);

describe('diffSnapshot / applyLiveDelta — encode, decode, full-needed cases', () => {
  const t = base.updatedAt;
  it('a ball appends as a tiny delta and applies back to the same snapshot', () => {
    const next = withEvents([...base.events, ball(4, { boundary: true })], t + 1000);
    const diff = diffSnapshot(base, next);
    expect(diff).not.toBeNull();
    const delta: LiveDelta = { v: 2, q: 2, at: next.updatedAt, ...diff };
    expect(bytes(JSON.stringify(delta))).toBeLessThan(300);
    const applied = applyLiveDelta(base, delta);
    expect(applied?.events).toEqual(next.events);
    expect(applied?.updatedAt).toBe(next.updatedAt);
    expect(applied?.lastScoringAt).toBe(next.lastScoringAt);
    expect(applied?.q).toBe(2);
  });

  it('a wicket ball carries its appended highlight in the same delta', () => {
    const hl = { kind: 'wicket' as const, over: '0.1', text: 'Ali Raza is bowled by Ahmed Shah.', t: 812 };
    const next = withEvents(
      [...base.events, ball(0, { wicket: { kind: 'bowled', out: 'p1' } })],
      t + 1000,
      { highlights: [hl] },
    );
    const diff = diffSnapshot(base, next);
    expect(diff?.h).toEqual([hl]);
    expect(applyLiveDelta(base, { v: 2, q: 2, at: next.updatedAt, ...diff })?.highlights).toEqual([hl]);
  });

  it('a lone speed stamp is a replace delta; any other edit is full', () => {
    const scored = withEvents([...base.events, ball(1)], t + 1000);
    const stamped = withEvents([...base.events, ball(1, { speedKmh: 132 })], t + 2000);
    const diff = diffSnapshot(scored, stamped);
    expect(diff?.r).toEqual({ i: 1, e: ball(1, { speedKmh: 132 }) });
    expect(applyLiveDelta(scored, { v: 2, q: 3, at: stamped.updatedAt, ...diff })?.events[1]).toEqual(ball(1, { speedKmh: 132 }));
    const edited = withEvents([...base.events, ball(2, { speedKmh: 132 })], t + 3000);
    expect(diffSnapshot(scored, edited)).toBeNull();
  });

  it('undo, design, colours, logo/setup, watch and helper changes are all full', () => {
    const scored = withEvents([...base.events, ball(1)], t + 1000);
    expect(diffSnapshot(scored, withEvents(base.events, t + 2000))).toBeNull(); // undo
    expect(diffSnapshot(base, { ...scored, designId: 'stadium' })).toBeNull();
    expect(diffSnapshot(base, { ...scored, teamColours: ['#FF0000', '#222222'] })).toBeNull();
    expect(diffSnapshot(base, { ...scored, watch: ['https://youtu.be/abc', ''] })).toBeNull();
    expect(diffSnapshot(base, { ...scored, helper: 'score' })).toBeNull();
    expect(diffSnapshot(base, { ...scored, angle: 2 })).toBeNull();
    const logo: LiveSnapshot = {
      ...scored,
      setup: { ...base.setup, teams: [{ ...base.setup.teams[0], logoUrl: 'default:lion' }, base.setup.teams[1]] as LiveSnapshot['setup']['teams'] },
    };
    expect(diffSnapshot(base, logo)).toBeNull();
    // Undo followed by a different ball rewrites the prefix: full.
    const redone = withEvents([...base.events, ball(6, { boundary: true })], t + 2000);
    expect(diffSnapshot(scored, redone)).toBeNull();
  });

  it('over end and innings breaks are full; a wide does not complete an over', () => {
    const five = withEvents([...base.events, ball(1), ball(0), ball(2), ball(1), ball(0)], t + 1000);
    const six = withEvents([...five.events, ball(1)], t + 2000);
    expect(overCompleted(five, six)).toBe(true);
    const wide = withEvents([...five.events, ball(0, { extra: 'wide' })], t + 2000);
    expect(overCompleted(five, wide)).toBe(false);
    const ended = withEvents([...five.events, { type: 'end-innings', reason: 'declared' }], t + 2000);
    expect(overCompleted(five, ended)).toBe(true);
    const mid = withEvents([...base.events, ball(1)], t + 1000);
    expect(overCompleted(base, mid)).toBe(false);
  });

  it('isLiveDelta rejects malformed wire deltas', () => {
    const now = Date.now();
    expect(isLiveDelta({ v: 2, q: 2, at: now, e: [ball(1)] })).toBe(true);
    expect(isLiveDelta({ v: 2, q: 0, at: now, e: [ball(1)] })).toBe(false);
    expect(isLiveDelta({ v: 2, q: 2, at: now, e: [{ type: 'nope' }] })).toBe(false);
    expect(isLiveDelta({ v: 2, q: 2, at: now + 24 * 3600_000, e: [ball(1)] })).toBe(false);
    expect(isLiveDelta({ v: 1, q: 2, at: now })).toBe(false);
    expect(isLiveDelta(null)).toBe(false);
  });
});

describe('LivePublisher — delta on the wire, full when it must', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    FakeSocket.all = [];
    vi.stubGlobal('WebSocket', FakeSocket);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const connected = () => {
    const p = new LivePublisher('ABC123');
    for (const s of FakeSocket.all) s.accept();
    return p;
  };
  const publish = (p: LivePublisher, snap: LiveSnapshot, opts?: { full?: boolean }) => {
    p.publish(snap, opts);
    vi.advanceTimersByTime(PUBLISH_COALESCE_MS);
  };

  it('first publish is the full retained snapshot (join); each ball after is a small delta on both brokers', () => {
    const p = connected();
    const t0 = Date.now();
    publish(p, withEvents(base.events, t0));
    for (const s of FakeSocket.all) {
      const full = onTopic(s, STATE);
      expect(full).toHaveLength(1);
      expect(JSON.parse(full[0] as string).q).toBe(1);
      expect(onTopic(s, DELTA)).toHaveLength(0);
    }
    publish(p, withEvents([...base.events, ball(4, { boundary: true })], t0 + 1000));
    publish(p, withEvents([...base.events, ball(4, { boundary: true }), ball(1)], t0 + 2000));
    for (const s of FakeSocket.all) {
      expect(onTopic(s, STATE)).toHaveLength(1); // no full per ball
      const deltas = onTopic(s, DELTA);
      expect(deltas).toHaveLength(2);
      expect(JSON.parse(deltas[0] as string)).toMatchObject({ v: 2, q: 2 });
      expect(JSON.parse(deltas[1] as string)).toMatchObject({ v: 2, q: 3 });
      for (const d of deltas) expect(bytes(d)).toBeLessThan(300);
    }
    p.close();
  });

  it('over end, undo and design change each send the full snapshot', () => {
    const p = connected();
    const t0 = Date.now();
    const five = [...base.events, ball(1), ball(0), ball(2), ball(1), ball(0)];
    publish(p, withEvents(five, t0));
    publish(p, withEvents([...five, ball(1)], t0 + 1000)); // over complete
    for (const s of FakeSocket.all) {
      expect(onTopic(s, STATE)).toHaveLength(2);
      expect(onTopic(s, DELTA)).toHaveLength(0);
    }
    publish(p, withEvents(five, t0 + 2000)); // undo
    publish(p, withEvents([...five, ball(2)], t0 + 3000, { designId: 'stadium' })); // design
    for (const s of FakeSocket.all) expect(onTopic(s, STATE)).toHaveLength(4);
    p.close();
  });

  it('heartbeat: a 1.0.63 viewer reading only full snapshots catches up within ~20 s', () => {
    const p = connected();
    const t0 = Date.now();
    publish(p, withEvents(base.events, t0));
    publish(p, withEvents([...base.events, ball(6, { boundary: true })], t0 + 1000));
    publish(p, withEvents([...base.events, ball(6, { boundary: true }), ball(1)], t0 + 2000));
    // Old app sees only the retained full: still the pre-ball state.
    for (const s of FakeSocket.all) expect(onTopic(s, STATE)).toHaveLength(1);
    vi.advanceTimersByTime(DELTA_HEARTBEAT_MS);
    for (const s of FakeSocket.all) {
      const fulls = onTopic(s, STATE);
      expect(fulls).toHaveLength(2);
      const latest = JSON.parse(fulls[1] as string) as LiveSnapshot;
      expect(latest.events).toHaveLength(3); // both balls, for the old viewer
      expect(latest.q).toBe(4);
    }
    // Nothing changed since: the next heartbeat sends nothing.
    vi.advanceTimersByTime(DELTA_HEARTBEAT_MS * 2);
    for (const s of FakeSocket.all) expect(onTopic(s, STATE)).toHaveLength(2);
    p.close();
  });

  it('finish goes full: the final state is a full snapshot, not a delta', () => {
    const p = connected();
    const t0 = Date.now();
    publish(p, withEvents(base.events, t0));
    publish(p, withEvents([...base.events, ball(1)], t0 + 1000)); // delta
    publish(p, withEvents([...base.events, ball(1), ball(4, { boundary: true })], t0 + 2000), { full: true });
    for (const s of FakeSocket.all) {
      const fulls = onTopic(s, STATE);
      expect(fulls).toHaveLength(2);
      expect((JSON.parse(fulls[1] as string) as LiveSnapshot).events).toHaveLength(3);
    }
    p.closeAfterFlush();
    p.close();
  });

  it('a gap request answers with a full snapshot, rate-limited', () => {
    const p = connected();
    const t0 = Date.now();
    publish(p, withEvents(base.events, t0));
    publish(p, withEvents([...base.events, ball(1)], t0 + 1000)); // delta q2
    for (const s of FakeSocket.all) s.deliver(REQ, JSON.stringify({ v: 2, q: 1 }));
    for (const s of FakeSocket.all) {
      const fulls = onTopic(s, STATE);
      expect(fulls).toHaveLength(2);
      expect((JSON.parse(fulls[1] as string) as LiveSnapshot).events).toHaveLength(2);
    }
    // A second ask inside the rate limit (both brokers, or a spammer) sends nothing more.
    for (const s of FakeSocket.all) s.deliver(REQ, JSON.stringify({ v: 2, q: 1 }));
    for (const s of FakeSocket.all) expect(onTopic(s, STATE)).toHaveLength(2);
    p.close();
  });

  it('clearState clears the retained delta with the snapshot', () => {
    const p = connected();
    const t0 = Date.now();
    publish(p, withEvents(base.events, t0));
    publish(p, withEvents([...base.events, ball(1)], t0 + 1000));
    p.clearState();
    for (const s of FakeSocket.all) {
      expect(onTopic(s, STATE).at(-1)).toBe('');
      expect(onTopic(s, DELTA).at(-1)).toBe('');
    }
    p.close();
  });
});

describe('watchLive — sequence merge across both brokers', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    FakeSocket.all = [];
    vi.stubGlobal('WebSocket', FakeSocket);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const watcher = () => {
    const seen: LiveSnapshot[] = [];
    const stop = watchLive('ABC123', (s) => seen.push(s), () => {});
    for (const s of FakeSocket.all) s.accept();
    return { seen, stop };
  };
  const fullWire = (events: MatchEvent[], at: number, q?: number) =>
    JSON.stringify({ ...withEvents(events, at), ...(q !== undefined ? { q } : {}) });
  const deltaWire = (q: number, at: number, e: MatchEvent[]) =>
    JSON.stringify({ v: 2, q, at, e, ls: at } satisfies LiveDelta);

  it('applies deltas after the retained full; the second broker copy is a duplicate', () => {
    const { seen, stop } = watcher();
    const t0 = Date.now();
    for (const s of FakeSocket.all) s.deliver(STATE, fullWire(base.events, t0, 1));
    expect(seen).toHaveLength(1);
    for (const s of FakeSocket.all) s.deliver(DELTA, deltaWire(2, t0 + 1000, [ball(4, { boundary: true })]));
    expect(seen).toHaveLength(2);
    expect(seen[1]?.events).toHaveLength(2);
    stop();
  });

  it('a retained delta that beats the retained full on join still applies', () => {
    const { seen, stop } = watcher();
    const t0 = Date.now();
    FakeSocket.all[0]?.deliver(DELTA, deltaWire(2, t0 + 1000, [ball(1)]));
    expect(seen).toHaveLength(0);
    FakeSocket.all[0]?.deliver(STATE, fullWire(base.events, t0, 1));
    expect(seen.map((s) => s.events.length)).toEqual([1, 2]);
    stop();
  });

  it('out-of-order deltas buffer and drain in sequence', () => {
    const { seen, stop } = watcher();
    const t0 = Date.now();
    FakeSocket.all[0]?.deliver(STATE, fullWire(base.events, t0, 1));
    FakeSocket.all[0]?.deliver(DELTA, deltaWire(3, t0 + 2000, [ball(1)]));
    expect(seen).toHaveLength(1); // q3 held: q2 missing
    FakeSocket.all[1]?.deliver(DELTA, deltaWire(2, t0 + 1000, [ball(4, { boundary: true })]));
    expect(seen.map((s) => s.events.length)).toEqual([1, 2, 3]);
    stop();
  });

  it('a gap asks the scorer for a full snapshot and recovers from it', () => {
    const { seen, stop } = watcher();
    const t0 = Date.now();
    FakeSocket.all[0]?.deliver(STATE, fullWire(base.events, t0, 1));
    FakeSocket.all[0]?.deliver(DELTA, deltaWire(4, t0 + 3000, [ball(1)])); // q2, q3 lost
    expect(seen).toHaveLength(1);
    const asks = FakeSocket.all.flatMap((s) => onTopic(s, REQ));
    expect(asks.length).toBeGreaterThan(0);
    expect(JSON.parse(asks[0] as string)).toMatchObject({ v: 2, q: 1 });
    // The scorer answers with the full snapshot at q5.
    const events = [...base.events, ball(4, { boundary: true }), ball(1), ball(0), ball(2)];
    FakeSocket.all[0]?.deliver(STATE, fullWire(events, t0 + 4000, 5));
    expect(seen.at(-1)?.events).toHaveLength(5);
    // The buffered q4 is now behind: a late copy changes nothing.
    FakeSocket.all[0]?.deliver(DELTA, deltaWire(4, t0 + 3000, [ball(1)]));
    expect(seen.at(-1)?.events).toHaveLength(5);
    stop();
  });

  it('a 1.0.63 scorer (full snapshots, no sequence) works exactly as before', () => {
    const { seen, stop } = watcher();
    const t0 = Date.now();
    for (const s of FakeSocket.all) s.deliver(STATE, fullWire(base.events, t0));
    for (const s of FakeSocket.all) s.deliver(STATE, fullWire([...base.events, ball(6, { boundary: true })], t0 + 1000));
    expect(seen.map((s) => s.events.length)).toEqual([1, 2]);
    stop();
  });

  it('an older retained full never regresses a delta-applied score', () => {
    const { seen, stop } = watcher();
    const t0 = Date.now();
    FakeSocket.all[0]?.deliver(STATE, fullWire(base.events, t0, 1));
    FakeSocket.all[0]?.deliver(DELTA, deltaWire(2, t0 + 1000, [ball(1)]));
    FakeSocket.all[1]?.deliver(STATE, fullWire(base.events, t0, 1)); // stale retained copy
    expect(seen).toHaveLength(2);
    expect(seen.at(-1)?.events).toHaveLength(2);
    stop();
  });
});

describe('payload size — a realistic 20-over match, before vs now', () => {
  it('full snapshot is kilobytes; one ball delta is ~100-300 bytes', () => {
    const names = ['Ali Raza', 'Moosa Khan', 'Usman Tariq', 'Hamza Sheikh', 'Saad Ahmed', 'Zain Ul Abidin', 'Fahad Mustafa', 'Bilal Ahmed', 'Asad Shafiq', 'Imran Nazir', 'Kashif Mehmood'];
    const team = (label: string, short: string, prefix: string) => ({
      name: label,
      short,
      players: names.map((name, i) => ({ id: `${prefix}${i}`, name })),
    });
    const events: MatchEvent[] = [{ type: 'openers', striker: 'a0', nonStriker: 'a1', bowler: 'b0' }];
    const runs = [1, 0, 4, 1, 2, 6, 0, 1, 1, 4, 0, 2];
    for (let over = 0; over < 20; over++) {
      for (let b = 0; b < 6; b++) events.push(ball(runs[(over * 6 + b) % runs.length] as number, { speedKmh: 128 }));
      if (over < 19) events.push({ type: 'bowler', player: `b${(over % 5) + 1}` });
    }
    const snap: LiveSnapshot = {
      ...base,
      setup: { ...base.setup, teams: [team('Lahore Lions', 'LHR', 'a'), team('Karachi Kings', 'KHI', 'b')] as LiveSnapshot['setup']['teams'] },
      events,
      highlights: Array.from({ length: 30 }, (_, i) => ({
        kind: 'four' as const,
        over: `${Math.floor(i / 2)}.${(i % 6) + 1}`,
        text: 'Ali Raza hits Ahmed Shah for four.',
        t: 600 + i * 95,
      })),
      scoreRevision: 'rev-1234567890',
    };
    const fullBytes = bytes(JSON.stringify({ ...snap, q: 140 }));
    const next = { ...snap, events: [...events, ball(1)], updatedAt: snap.updatedAt + 1000, lastScoringAt: snap.updatedAt + 1000, scoreRevision: 'rev-1234567891' };
    const diff = diffSnapshot(snap, next);
    const deltaBytes = bytes(JSON.stringify({ v: 2, q: 141, at: next.updatedAt, ...diff }));
    // Numbers are reported in the delivery message; the pins are the budget.
    console.info(`payload: full=${fullBytes}B delta=${deltaBytes}B ratio=${(fullBytes / deltaBytes).toFixed(1)}x`);
    expect(fullBytes).toBeGreaterThan(8_000);
    expect(deltaBytes).toBeLessThanOrEqual(300);
    expect(fullBytes / deltaBytes).toBeGreaterThan(30);
    // With two small team logos riding the snapshot (the ~24 KB shape
    // measured on the phone), the full grows — the ball delta does not,
    // because the logos only ever ride the full snapshot now.
    const logo = `data:image/png;base64,${'A'.repeat(7_000)}`;
    const withLogos: LiveSnapshot = {
      ...snap,
      setup: {
        ...snap.setup,
        teams: snap.setup.teams.map((t) => ({ ...t, logoUrl: logo })) as LiveSnapshot['setup']['teams'],
      },
    };
    const logoFullBytes = bytes(JSON.stringify({ ...withLogos, q: 140 }));
    const logoNext = { ...withLogos, events: [...events, ball(1)], updatedAt: snap.updatedAt + 1000, lastScoringAt: snap.updatedAt + 1000, scoreRevision: 'rev-1234567891' };
    const logoDeltaBytes = bytes(JSON.stringify({ v: 2, q: 141, at: logoNext.updatedAt, ...diffSnapshot(withLogos, logoNext) }));
    console.info(`payload with logos: full=${logoFullBytes}B delta=${logoDeltaBytes}B ratio=${(logoFullBytes / logoDeltaBytes).toFixed(1)}x`);
    expect(logoFullBytes).toBeGreaterThan(20_000);
    expect(logoDeltaBytes).toBeLessThanOrEqual(300);
  });

  it('joining scorer: one ball command and its ack are both light', () => {
    const keys = teamKeys('ABC123', 'ABCDEFGHJK');
    const cmd = signCommand(keys, { op: 'ball', base: 87, revision: 'rev-1234567890', ev: ball(4, { boundary: true }), ackMac: true }, '0123456789abcdef', Date.now());
    const ack = signAck(keys, { n: cmd.n, ok: true });
    console.info(`helper: command=${bytes(JSON.stringify(cmd))}B ack=${bytes(JSON.stringify(ack))}B`);
    expect(bytes(JSON.stringify(cmd))).toBeLessThan(400);
    expect(bytes(JSON.stringify(ack))).toBeLessThan(160);
  });
});

describe('ScoreSendQueue — joining scorer taps never wait on the ack', () => {
  it('taps return at once, commands go one by one with predicted bases', async () => {
    const sent: { base: number; revision?: string }[] = [];
    const resolvers: ((a: { ok: boolean }) => void)[] = [];
    const queue = new ScoreSendQueue({
      send: (body) => {
        sent.push(body as { base: number; revision?: string });
        return new Promise((r) => resolvers.push(r));
      },
      base: () => ({ count: 10, revision: 'rev-1' }),
      onProblem: () => {},
    });
    // Three taps land while no ack has come back: none of them waits.
    await expect(queue.record(ball(1))).resolves.toBeNull();
    await expect(queue.record(ball(4, { boundary: true }))).resolves.toBeNull();
    await expect(queue.undo()).resolves.toBeNull();
    expect(queue.pending).toBe(3);
    // Only the first command is on the wire; the rest queue behind it.
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ base: 10, revision: 'rev-1' });
    resolvers[0]?.({ ok: true });
    await vi.waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[1]?.base).toBe(11);
    expect(sent[1]?.revision).toBeUndefined();
    resolvers[1]?.({ ok: true });
    await vi.waitFor(() => expect(sent).toHaveLength(3));
    expect(sent[2]?.base).toBe(12); // undo against the count after both balls
    resolvers[2]?.({ ok: true });
    await vi.waitFor(() => expect(queue.pending).toBe(0));
  });

  it('a refused tap drops the queue behind it and surfaces the problem', async () => {
    const problems: string[] = [];
    let calls = 0;
    const queue = new ScoreSendQueue({
      send: () => {
        calls += 1;
        return Promise.resolve(calls === 1 ? { ok: false, why: 'The score changed just now. Check it and tap again.' } : { ok: true });
      },
      base: () => ({ count: 5, revision: 'rev-1' }),
      onProblem: (why) => problems.push(why),
    });
    await queue.record(ball(1));
    await queue.record(ball(2));
    await vi.waitFor(() => expect(problems).toHaveLength(1));
    expect(calls).toBe(1); // the second tap never went out on a wrong base
    expect(queue.pending).toBe(0);
  });
});

describe('DesignPicker — 55 styles, virtualized', () => {
  it('there are 55 designs and the picker mounts them through a windowed FlatList', () => {
    expect(DESIGNS).toHaveLength(55);
    const src = readFileSync('src/design/DesignPicker.tsx', 'utf8');
    expect(src).toContain('FlatList');
    expect(src).toContain('initialNumToRender={6}');
    expect(src).toContain('maxToRenderPerBatch={4}');
    expect(src).toContain('windowSize={3}');
    expect(src).toContain('removeClippedSubviews');
    expect(src).toContain('memo(function DesignTile');
    // The old shape — every design mapped into one ScrollView — is gone.
    expect(src).not.toContain('flexWrap');
  });

  it('the launch intro is untouched at 3.95 s', () => {
    const src = readFileSync('src/ui/LaunchIntro.tsx', 'utf8');
    expect(src).toContain('const TOTAL = 3.95;');
  });
});
