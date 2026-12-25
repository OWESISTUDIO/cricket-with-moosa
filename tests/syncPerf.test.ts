import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  isStaleStamp,
  LivePublisher,
  MAX_PUBLISHED_LOGO_CHARS,
  payloadUpdatedAt,
  PUBLISH_COALESCE_MS,
  snapshotForPublish,
  watchLive,
  type LiveSnapshot,
  type PublicCard,
} from '../src/live/sync';
import { FacebookChat, fbQuietPollDelay, relayPollDelay, FB_POLL_MS } from '../src/live/facebookChat';
import { clearUpdateInfoCache, fetchUpdateInfo, UPDATE_CACHE_MS } from '../src/update/useUpdate';
import type { FbTarget } from '../src/accounts/facebookApi';

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: { getItem: () => Promise.resolve(null), setItem: () => Promise.resolve() },
}));
vi.mock('expo-constants', () => ({
  default: {
    expoConfig: { version: '1.0.21', android: { versionCode: 21 } },
    nativeBuildVersion: '21',
    nativeAppVersion: '1.0.21',
  },
}));
vi.mock('react-native', () => ({ Platform: { OS: 'android' }, Linking: { openURL: () => Promise.resolve() } }));
vi.mock('expo-crypto', () => ({ CryptoDigestAlgorithm: { SHA256: 'SHA-256' }, digest: () => Promise.resolve(new ArrayBuffer(0)) }));
vi.mock('expo-file-system', () => ({
  File: class { static downloadFileAsync = () => Promise.reject(new Error('unused')); },
  Paths: { cache: '/tmp' },
}));

const base: LiveSnapshot = {
  v: 1,
  setup: {
    id: 'm1',
    title: 'A vs B',
    teams: [
      { name: 'A', short: 'A', players: [{ id: 'p1', name: 'Ali' }, { id: 'p2', name: 'Moosa' }] },
      { name: 'B', short: 'B', players: [{ id: 'p3', name: 'Ahmed' }, { id: 'p4', name: 'Bilal' }] },
    ],
    overs: 20,
    battingFirst: 0,
    rules: { ballsPerOver: 6, wideRuns: 1, noBallRuns: 1, freeHit: true, lastManStands: false },
  },
  events: [{ type: 'openers', striker: 'p1', nonStriker: 'p2', bowler: 'p3' }],
  designId: 'broadcast',
  teamColours: ['#111111', '#222222'],
  updatedAt: 1_700_000_000_000,
};

const withLogos = (a?: string, b?: string): LiveSnapshot => ({
  ...base,
  setup: {
    ...base.setup,
    teams: [
      { ...base.setup.teams[0], ...(a ? { logoUrl: a } : {}) },
      { ...base.setup.teams[1], ...(b ? { logoUrl: b } : {}) },
    ] as LiveSnapshot['setup']['teams'],
  },
});

const ball = (runs: number, updatedAt: number): LiveSnapshot => ({
  ...base,
  events: [...base.events, { type: 'ball', runs }],
  updatedAt,
});

const card = (score: string, updatedAt: number): PublicCard => ({
  v: 1,
  code: 'ABC123',
  title: 'A vs B',
  teams: [
    { name: 'A', short: 'A', colour: '#111111' },
    { name: 'B', short: 'B', colour: '#222222' },
  ],
  overs: 20,
  score,
  updatedAt,
});

/** A stand-in WebSocket recording publish packets (topic + payload) per broker. */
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

describe('snapshotForPublish — logos a viewer cannot use never ride a ball', () => {
  it('strips file/content/blob/ph/remote logos, keeps default markers and small data logos', () => {
    const small = `data:image/png;base64,${'A'.repeat(1000)}`;
    const out = snapshotForPublish(withLogos('file:///data/team-logos/a.png', 'default:lion'));
    expect(out.setup.teams[0].logoUrl).toBeUndefined();
    expect(out.setup.teams[1].logoUrl).toBe('default:lion');
    for (const dead of ['content://media/1', 'blob:https://x/1', 'ph://1', 'https://evil.example/logo.png']) {
      expect(snapshotForPublish(withLogos(dead)).setup.teams[0].logoUrl).toBeUndefined();
    }
    expect(snapshotForPublish(withLogos(small)).setup.teams[0].logoUrl).toBe(small);
  });

  it('strips a data logo past the cap, keeps one at it, and is a no-op when clean', () => {
    const atCap = `data:image/png;base64,${'A'.repeat(MAX_PUBLISHED_LOGO_CHARS - 22)}`;
    expect(atCap.length).toBe(MAX_PUBLISHED_LOGO_CHARS);
    expect(snapshotForPublish(withLogos(atCap)).setup.teams[0].logoUrl).toBe(atCap);
    expect(snapshotForPublish(withLogos(`${atCap}A`)).setup.teams[0].logoUrl).toBeUndefined();
    expect(snapshotForPublish(base)).toBe(base);
  });
});

describe('LivePublisher — coalesce, same-payload skip, final flush', () => {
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
  const statePayloads = (s: FakeSocket) => s.publishes().filter((x) => x.topic.endsWith('/state')).map((x) => x.payload);
  const cardPayloads = (s: FakeSocket) => s.publishes().filter((x) => x.topic.includes('/public/')).map((x) => x.payload);

  it('a lone ball goes at once; a burst inside the window collapses latest-wins to one trailing send', () => {
    const p = connected();
    p.publish(ball(1, 1000));
    for (const s of FakeSocket.all) expect(statePayloads(s)).toHaveLength(1);
    p.publish(ball(2, 1001));
    p.publish(ball(4, 1002));
    p.publish(ball(6, 1003));
    for (const s of FakeSocket.all) expect(statePayloads(s)).toHaveLength(1);
    vi.advanceTimersByTime(PUBLISH_COALESCE_MS);
    for (const s of FakeSocket.all) {
      const sent = statePayloads(s);
      expect(sent).toHaveLength(2);
      expect(sent[1]).toContain('"runs":6');
      expect(sent[1]).not.toContain('"runs":2');
    }
    // Window idle again: the next ball is immediate, no added latency.
    vi.advanceTimersByTime(PUBLISH_COALESCE_MS);
    p.publish(ball(0, 1004));
    for (const s of FakeSocket.all) expect(statePayloads(s)).toHaveLength(3);
    p.close();
  });

  it('the same payload with only a newer stamp is not re-sent; a real change is', () => {
    const p = connected();
    p.publish(ball(4, 1000));
    vi.advanceTimersByTime(PUBLISH_COALESCE_MS * 2);
    p.publish(ball(4, 999_999)); // same score, stamp only
    for (const s of FakeSocket.all) expect(statePayloads(s)).toHaveLength(1);
    p.publish(ball(1, 1_000_000));
    for (const s of FakeSocket.all) expect(statePayloads(s)).toHaveLength(2);
    p.close();
  });

  it('an undo back to the retained state inside the window cancels the trailing send', () => {
    const p = connected();
    p.publish(ball(4, 1000));
    p.publish(ball(6, 1001)); // pending
    p.publish(ball(4, 1002)); // back to what the brokers already hold
    vi.advanceTimersByTime(PUBLISH_COALESCE_MS * 2);
    for (const s of FakeSocket.all) expect(statePayloads(s)).toHaveLength(1);
    p.close();
  });

  it('card re-sends only when what it shows changes, and coalesces the same way', () => {
    const p = connected();
    p.card(card('A 10/0 (1.0)', 1000));
    vi.advanceTimersByTime(PUBLISH_COALESCE_MS * 2);
    p.card(card('A 10/0 (1.0)', 2000)); // stamp only
    for (const s of FakeSocket.all) expect(cardPayloads(s)).toHaveLength(1);
    p.card(card('A 14/0 (1.1)', 2001));
    p.card(card('A 15/0 (1.2)', 2002)); // collapses into the trailing send
    for (const s of FakeSocket.all) expect(cardPayloads(s)).toHaveLength(2);
    vi.advanceTimersByTime(PUBLISH_COALESCE_MS);
    for (const s of FakeSocket.all) {
      const sent = cardPayloads(s);
      expect(sent).toHaveLength(3);
      expect(sent[2]).toContain('A 15/0');
    }
    p.close();
  });

  it('closeAfterFlush flushes the final snapshot and card removal at once, in order', () => {
    const p = connected();
    p.card(card('A 99/9 (19.5)', 1000));
    p.publish(ball(1, 1000));
    p.publish(ball(4, 1001)); // final ball, inside the window
    p.card(null); // finished: out of the public list, also inside its window
    for (const s of FakeSocket.all) {
      expect(statePayloads(s)).toHaveLength(1);
      expect(cardPayloads(s)).toHaveLength(1);
    }
    p.closeAfterFlush();
    for (const s of FakeSocket.all) {
      const all = s.publishes();
      // MqttClient.closeAfterFlush re-sends the retained queue once as a
      // delivery retry (pinned in mqtt.test.ts), so the final snapshot
      // may appear twice; what matters is it went out, last, before close.
      expect(statePayloads(s).length).toBeGreaterThanOrEqual(2);
      expect(statePayloads(s).at(-1)).toContain('"runs":4');
      expect(cardPayloads(s).at(-1)).toBe('');
      expect(cardPayloads(s)[0]).toContain('A 99/9');
      // Final state lands before the card removal, and the socket closed after.
      expect(all.findIndex((x) => x.payload.includes('"runs":4'))).toBeLessThan(all.findIndex((x) => x.payload === ''));
      expect(s.closed).toBe(true);
    }
    const counts = FakeSocket.all.map((s) => statePayloads(s).length);
    vi.advanceTimersByTime(PUBLISH_COALESCE_MS * 4);
    for (const [i, s] of FakeSocket.all.entries()) expect(statePayloads(s)).toHaveLength(counts[i] as number);
  });

  it('clearState cancels a coalesced snapshot so it cannot resurrect a deleted match', () => {
    const p = connected();
    p.publish(ball(4, 1000));
    p.publish(ball(6, 1001)); // pending
    p.clearState();
    vi.advanceTimersByTime(PUBLISH_COALESCE_MS * 4);
    for (const s of FakeSocket.all) {
      const sent = statePayloads(s);
      expect(sent).toHaveLength(2);
      expect(sent[1]).toBe('');
    }
    // Publishing again after a clear is a fresh send, not a same-payload skip.
    p.publish(ball(4, 1002));
    for (const s of FakeSocket.all) expect(statePayloads(s)).toHaveLength(3);
    p.close();
  });

  it('a file:// logo never reaches the wire', () => {
    const p = connected();
    p.publish({ ...withLogos('file:///data/team-logos/a.png', 'content://media/9'), updatedAt: 1000 });
    for (const s of FakeSocket.all) {
      expect(statePayloads(s)[0]).not.toContain('file://');
      expect(statePayloads(s)[0]).not.toContain('content://');
      expect(statePayloads(s)[0]).not.toContain('logoUrl');
    }
    p.close();
  });
});

describe('receiver dedupe — cheap stamp before full parse', () => {
  it('payloadUpdatedAt reads the real stamp, not a nested look-alike or a string', () => {
    expect(payloadUpdatedAt(JSON.stringify(ball(4, 123_456)))).toBe(123_456);
    expect(payloadUpdatedAt('{"setup":{"updatedAt":1},"updatedAt":222}')).toBe(222);
    expect(payloadUpdatedAt('{"title":"\\"updatedAt\\":999","updatedAt":222}')).toBe(222);
    expect(payloadUpdatedAt('{"updatedAt":"soon"}')).toBeNull();
    expect(payloadUpdatedAt('not json')).toBeNull();
    expect(payloadUpdatedAt('')).toBeNull();
  });

  it('isStaleStamp drops duplicates/older/far-future, passes newer and unreadable stamps', () => {
    const now = 1_700_000_000_000;
    expect(isStaleStamp(now, now, now)).toBe(true); // the other broker's copy
    expect(isStaleStamp(now - 1, now, now)).toBe(true);
    expect(isStaleStamp(now + 1, now, now)).toBe(false);
    expect(isStaleStamp(now + 24 * 3600_000, 0, now)).toBe(true); // spoof bound
    expect(isStaleStamp(0, 0, now)).toBe(true);
    expect(isStaleStamp(null, now, now)).toBe(false); // unreadable: full parse decides
    // Fast-clock scorer: accepted clamped to now+2min; its duplicate copy
    // (raw stamp an hour ahead) clamps to the same value and is dropped.
    expect(isStaleStamp(now + 3600_000, now + 120_000, now)).toBe(true);
  });

  it('watchLive delivers one copy of a snapshot both brokers carry', () => {
    FakeSocket.all = [];
    vi.stubGlobal('WebSocket', FakeSocket);
    const seen: LiveSnapshot[] = [];
    const stop = watchLive('ABC123', (s) => seen.push(s), () => {});
    for (const s of FakeSocket.all) s.accept();
    const payload = JSON.stringify(ball(4, Date.now()));
    for (const s of FakeSocket.all) s.deliver('cricketwithmoosa/v1/ABC123/state', payload);
    expect(seen).toHaveLength(1);
    const older = JSON.stringify(ball(1, Date.now() - 60_000));
    for (const s of FakeSocket.all) s.deliver('cricketwithmoosa/v1/ABC123/state', older);
    expect(seen).toHaveLength(1);
    stop();
    vi.unstubAllGlobals();
  });
});

describe('Facebook chat quiet ladder', () => {
  it('steps 5 -> 10 -> 20 -> 30 and holds; relay asks follow the same ladder', () => {
    expect([0, 1, 2, 3, 4, 99].map(fbQuietPollDelay)).toEqual([5_000, 10_000, 20_000, 30_000, 30_000, 30_000]);
    expect(relayPollDelay('live', true)).toBe(FB_POLL_MS);
    expect(relayPollDelay('live', true, 2)).toBe(20_000);
    expect(relayPollDelay('live', true, 9)).toBe(30_000);
    expect(relayPollDelay('ended', true, 0)).toBe(0);
  });

  it('the poller stretches while quiet and snaps back to 5s on a new comment', async () => {
    const target: FbTarget = { id: 'PAGE1', name: 'Cricket Page', kind: 'page', token: 'page-token' };
    let comments: unknown[] = [];
    const f = ((url: string) => {
      const json = String(url).includes('/VID1/comments')
        ? { data: comments }
        : { status: 'LIVE', video: { id: 'VID1' } };
      return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(json) });
    }) as unknown as typeof fetch;
    const chat = new FacebookChat({ target, liveId: 'LIVE1', fetch: f });
    const delays: number[] = [];
    for (let i = 0; i < 5; i++) delays.push(await chat.step());
    expect(delays).toEqual([5_000, 10_000, 20_000, 30_000, 30_000]);
    comments = [{ id: 'c1', from: { id: 'u1', name: 'Ahmed' }, message: 'Great shot!', created_time: '2026-12-12T10:00:00+0000' }];
    expect(await chat.step()).toBe(FB_POLL_MS);
    expect(chat.getMessages()).toHaveLength(1);
    // Same page again (no new comment): ladder starts over from 5s.
    expect(await chat.step()).toBe(5_000);
    expect(await chat.step()).toBe(10_000);
    chat.stop();
  });
});

describe('version check cache', () => {
  afterEach(() => {
    clearUpdateInfoCache();
    vi.unstubAllGlobals();
  });

  it('one fetch serves every mount for an hour, with no cache-buster', async () => {
    const urls: string[] = [];
    vi.stubGlobal('fetch', (url: string) => {
      urls.push(String(url));
      return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ build: 21, version: '1.0.21', url: 'https://example.com/a.apk' }) });
    });
    clearUpdateInfoCache();
    const [a, b] = await Promise.all([fetchUpdateInfo(), fetchUpdateInfo()]);
    expect(a).toBeNull();
    expect(b).toBeNull();
    await fetchUpdateInfo();
    expect(urls).toHaveLength(1);
    expect(urls[0]).not.toContain('?t=');
    await fetchUpdateInfo(Date.now() + UPDATE_CACHE_MS + 1);
    expect(urls).toHaveLength(2);
  });

  it('a failed check is not cached', async () => {
    let calls = 0;
    vi.stubGlobal('fetch', () => {
      calls += 1;
      return calls === 1
        ? Promise.resolve({ ok: false, status: 500, json: () => Promise.resolve({}) })
        : Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ build: 21, version: '1.0.21', url: 'https://example.com/a.apk' }) });
    });
    clearUpdateInfoCache();
    await expect(fetchUpdateInfo()).rejects.toThrow('HTTP 500');
    await expect(fetchUpdateInfo()).resolves.toBeNull();
    expect(calls).toBe(2);
  });
});
