import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MAX_MQTT_PACKET_BYTES, MqttClient } from '../src/live/mqtt';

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
  /** Broker side. */
  accept() {
    this.onopen?.();
    this.onmessage?.({ data: Uint8Array.of(0x20, 2, 0, 0).buffer });
  }
  /** Broker side: SUBACK for a SUBSCRIBE the client sent (granted QoS, 0x80 = refused). */
  suback(packetId: number, grantedQoS = 0) {
    this.onmessage?.({ data: Uint8Array.of(0x90, 3, packetId >> 8, packetId & 255, grantedQoS).buffer });
  }
  /** Broker side: feed raw bytes to the client as one frame. */
  receive(bytes: Uint8Array) {
    const copy = bytes.slice();
    this.onmessage?.({ data: copy.buffer });
  }
  /** Packet id of the SUBSCRIBE this socket was sent, if any. */
  subscribePacketId() {
    const p = this.sent.find((q) => (q[0] ?? 0) >> 4 === 8);
    return p ? (((p[2] ?? 0) << 8) | (p[3] ?? 0)) : 0;
  }
  pong() {
    this.onmessage?.({ data: Uint8Array.of(0xd0, 0).buffer });
  }
  published(text: string) {
    const dec = new TextDecoder();
    return this.sent.some((p) => (p[0] ?? 0) >> 4 === 3 && dec.decode(p).includes(text));
  }
}

beforeEach(() => {
  vi.useFakeTimers();
  FakeSocket.all = [];
  vi.stubGlobal('WebSocket', FakeSocket);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('live link on a weak signal', () => {
  it('rejects an oversized advertised packet before buffering its body', () => {
    const error = vi.fn();
    const c = new MqttClient({ url: 'wss://x', clientId: 't', onError: error });
    const socket = FakeSocket.all[0]!;
    socket.accept();
    // MQTT remaining length 8 MiB; the header makes the packet exceed our budget.
    socket.receive(Uint8Array.of(0x30, 0x80, 0x80, 0x80, 0x04));
    expect(error).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining('memory limit') }));
    expect(socket.closed).toBe(true);
    c.close();
  });

  it('rejects an oversized WebSocket frame before merging receive buffers', () => {
    const c = new MqttClient({ url: 'wss://x', clientId: 't' });
    const socket = FakeSocket.all[0]!;
    socket.accept();
    socket.receive(new Uint8Array(MAX_MQTT_PACKET_BYTES + 1));
    expect(socket.closed).toBe(true);
    c.close();
  });
  it('a link that goes silent is dropped and the latest score goes out on a fresh one', () => {
    const c = new MqttClient({ url: 'wss://x', clientId: 't', keepAliveSeconds: 30 });
    FakeSocket.all[0]?.accept();
    c.publish('t/state', '{"over":"1.1"}');
    c.publish('t/state', '{"over":"1.2"}');
    vi.advanceTimersByTime(60_000); // no pings answered: dropped within two keep-alives
    expect(FakeSocket.all[0]?.closed).toBe(true);
    vi.advanceTimersByTime(1_000);
    expect(FakeSocket.all).toHaveLength(2);
    const fresh = FakeSocket.all[1];
    fresh?.accept();
    expect(fresh?.published('"over":"1.2"')).toBe(true);
    expect(fresh?.published('"over":"1.1"')).toBe(false);
    c.close();
  });

  it('a connect that hangs is given up after 10 seconds and tried again', () => {
    const c = new MqttClient({ url: 'wss://x', clientId: 't' });
    vi.advanceTimersByTime(10_000);
    expect(FakeSocket.all[0]?.closed).toBe(true);
    vi.advanceTimersByTime(1_000);
    expect(FakeSocket.all).toHaveLength(2);
    c.close();
  });

  it('a link that answers its pings stays up', () => {
    const c = new MqttClient({ url: 'wss://x', clientId: 't', keepAliveSeconds: 30 });
    const s = FakeSocket.all[0];
    s?.accept();
    for (let i = 0; i < 10; i++) {
      vi.advanceTimersByTime(15_000);
      s?.pong();
    }
    expect(FakeSocket.all).toHaveLength(1);
    expect(c.isConnected).toBe(true);
    c.close();
  });
});

describe('subscribe acknowledgement', () => {
  it('a subscription counts only once its SUBACK arrives', () => {
    const failed = vi.fn();
    const c = new MqttClient({ url: 'wss://x', clientId: 't', onSubscribeFailed: failed });
    const s = FakeSocket.all[0];
    s?.accept();
    c.subscribe('t/state');
    expect(c.isSubscribed('t/state')).toBe(false);
    s?.suback(s.subscribePacketId(), 0);
    expect(c.isSubscribed('t/state')).toBe(true);
    expect(failed).not.toHaveBeenCalled();
    c.close();
  });

  it('a refused subscription is reported instead of looking connected', () => {
    const failed = vi.fn();
    const c = new MqttClient({ url: 'wss://x', clientId: 't', onSubscribeFailed: failed });
    const s = FakeSocket.all[0];
    s?.accept();
    c.subscribe('t/state');
    s?.suback(s.subscribePacketId(), 0x80);
    expect(c.isSubscribed('t/state')).toBe(false);
    expect(failed).toHaveBeenCalledWith('t/state', expect.stringContaining('refused'));
    c.close();
  });

  it('a SUBACK that never arrives is reported after 5 seconds', () => {
    const failed = vi.fn();
    const c = new MqttClient({ url: 'wss://x', clientId: 't', onSubscribeFailed: failed });
    FakeSocket.all[0]?.accept();
    c.subscribe('t/state');
    vi.advanceTimersByTime(4_999);
    expect(failed).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(failed).toHaveBeenCalledWith('t/state', expect.stringContaining('timeout'));
    expect(c.isSubscribed('t/state')).toBe(false);
    c.close();
  });
});

describe('malformed packets and queued publishes', () => {
  it('a malformed remaining length closes the connection instead of hanging', () => {
    const onError = vi.fn();
    const c = new MqttClient({ url: 'wss://x', clientId: 't', onError });
    const s = FakeSocket.all[0];
    s?.accept();
    // PUBLISH header, then a remaining length with a continuation bit on the 4th byte.
    s?.receive(Uint8Array.of(0x30, 0x80, 0x80, 0x80, 0x80, 0x01));
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining('remaining length') }));
    expect(s?.closed).toBe(true);
    vi.advanceTimersByTime(1_000); // reconnect on a fresh socket
    expect(FakeSocket.all).toHaveLength(2);
    c.close();
  });

  it('closing clears queued publishes', () => {
    const c = new MqttClient({ url: 'wss://x', clientId: 't' });
    c.publish('t/state', '{"over":"1.1"}'); // never connected: queued, not sent
    c.close();
    // White-box: a closed client never reconnects, so the queue is unobservable from
    // outside — assert the map itself is empty.
    expect((c as unknown as { pending: Map<string, unknown> }).pending.size).toBe(0);
    vi.advanceTimersByTime(60_000);
    expect(FakeSocket.all).toHaveLength(1);
  });

  it('a stale queued publish is not re-sent after a reconnect', () => {
    const c = new MqttClient({ url: 'wss://x', clientId: 't', keepAliveSeconds: 30 });
    const s = FakeSocket.all[0];
    s?.accept();
    c.publish('t/state', '{"over":"1.1"}');
    s?.onclose?.(); // link drops; the publish stays queued for the reconnect
    vi.advanceTimersByTime(6 * 60_000); // reconnect attempts come and go
    const fresh = FakeSocket.all[FakeSocket.all.length - 1];
    fresh?.accept();
    expect(fresh?.published('{"over":"1.1"}')).toBe(false);
    c.publish('t/state', '{"over":"1.2"}');
    expect(fresh?.published('{"over":"1.2"}')).toBe(true);
    c.close();
  });
});

describe('closeAfterFlush — a queued clear is not discarded by closing (B3)', () => {
  const publishCount = (s: FakeSocket | undefined) => s?.sent.filter((p) => (p[0] ?? 0) >> 4 === 3).length ?? 0;

  it('sends the queued publish at once when connected, then closes', () => {
    const c = new MqttClient({ url: 'wss://x', clientId: 't' });
    const s = FakeSocket.all[0];
    s?.accept();
    c.publish('t/state', ''); // sent at once while connected
    expect(publishCount(s)).toBe(1);
    c.closeAfterFlush();
    expect(s?.closed).toBe(true);
  });

  it('waits for a connection when offline, sends the queued publish, then closes', () => {
    const c = new MqttClient({ url: 'wss://x', clientId: 't' });
    c.publish('t/state', ''); // queued, never connected
    c.closeAfterFlush();
    const s = FakeSocket.all[0];
    expect(s?.closed).toBe(false);
    expect(publishCount(s)).toBe(0);
    s?.accept();
    expect(publishCount(s)).toBe(1);
    expect(s?.closed).toBe(true);
  });

  it('gives up after the grace timeout and closes without a connection', () => {
    const c = new MqttClient({ url: 'wss://x', clientId: 't' });
    c.publish('t/state', '');
    c.closeAfterFlush(5_000);
    vi.advanceTimersByTime(4_999);
    expect(FakeSocket.all[0]?.closed).toBe(false);
    vi.advanceTimersByTime(1);
    expect(FakeSocket.all[0]?.closed).toBe(true);
    expect(FakeSocket.all).toHaveLength(1); // never reconnected after giving up
  });
});

describe('publishOnce (commands must never replay)', () => {
  const headerOf = (s: FakeSocket, text: string) => {
    const dec = new TextDecoder();
    return s.sent.find((p) => (p[0] ?? 0) >> 4 === 3 && dec.decode(p).includes(text))?.[0];
  };

  it('sends non-retained while connected, unlike publish', () => {
    const c = new MqttClient({ url: 'wss://x', clientId: 't' });
    const s = FakeSocket.all[0]!;
    s.accept();
    c.publishOnce('t/cmd', '{"op":"ball"}');
    c.publish('t/state', '{"over":"1.1"}');
    expect(headerOf(s, '"op":"ball"')).toBe(0x30); // retain flag clear
    expect(headerOf(s, '"over":"1.1"')).toBe(0x31); // retained state
    c.close();
  });

  it('queues while offline, sends once on connect, and never re-sends on reconnect', () => {
    const c = new MqttClient({ url: 'wss://x', clientId: 't' });
    const first = FakeSocket.all[0]!;
    c.publishOnce('t/cmd', '{"op":"poll-start"}'); // not connected yet
    first.accept();
    expect(first.published('"op":"poll-start"')).toBe(true);
    expect(headerOf(first, '"op":"poll-start"')).toBe(0x30);
    // Link drops and reconnects: the command must not go out again (a
    // restarted owner would run it a second time), while retained state does.
    c.publish('t/state', '{"over":"2.0"}');
    first.onclose?.();
    vi.advanceTimersByTime(1_000);
    const second = FakeSocket.all[1]!;
    second.accept();
    expect(second.published('"op":"poll-start"')).toBe(false);
    expect(second.published('"over":"2.0"')).toBe(true);
    c.close();
  });
});

describe('publishOnce queue keeps every command (pass 13D)', () => {
  it('two commands queued offline on one topic both go out, in order', () => {
    const c = new MqttClient({ url: 'wss://x', clientId: 't' });
    const s = FakeSocket.all[0]!;
    c.publishOnce('t/cmd', '{"op":"hello"}');
    c.publishOnce('t/cmd', '{"op":"ball"}');
    c.publishOnce('t/cmd', '{"op":"undo"}');
    s.accept();
    const dec = new TextDecoder();
    const sent = s.sent.filter((p) => (p[0] ?? 0) >> 4 === 3).map((p) => dec.decode(p));
    expect(sent).toHaveLength(3);
    expect(sent[0]).toContain('"op":"hello"');
    expect(sent[1]).toContain('"op":"ball"');
    expect(sent[2]).toContain('"op":"undo"');
    // And none of them replays on a reconnect.
    s.onclose?.();
    vi.advanceTimersByTime(1_000);
    const second = FakeSocket.all[1]!;
    second.accept();
    expect(second.published('"op":"ball"')).toBe(false);
    c.close();
  });
});

describe('flush failure and closed client (pass 14D)', () => {
  it('closeAfterFlush keeps the queue when the send throws, and delivers on reconnect', () => {
    const c = new MqttClient({ url: 'wss://x', clientId: 't' });
    const first = FakeSocket.all[0]!;
    first.accept();
    c.publish('t/state', '');
    const realSend = first.send.bind(first);
    first.send = (d: Uint8Array) => {
      if ((d[0] ?? 0) >> 4 === 3) throw new Error('socket died mid-send');
      realSend(d);
    };
    c.closeAfterFlush(60_000);
    expect(first.closed).toBe(false); // not closed over an undelivered clear
    first.onclose?.();
    vi.advanceTimersByTime(1_000);
    const second = FakeSocket.all[1]!;
    second.accept();
    expect(second.published('t/state')).toBe(true);
    expect(second.closed).toBe(true);
  });

  it('a closed client reports disconnected and queues nothing more', () => {
    const c = new MqttClient({ url: 'wss://x', clientId: 't' });
    const s = FakeSocket.all[0]!;
    s.accept();
    expect(c.isConnected).toBe(true);
    c.close();
    expect(c.isConnected).toBe(false);
    const sentBefore = s.sent.length;
    c.publish('t/state', 'x');
    c.publishOnce('t/cmd', 'y');
    c.publishVolatile('t/cmd', 'z');
    c.subscribe('t/cmd');
    expect(s.sent.length).toBe(sentBefore);
    vi.advanceTimersByTime(60_000);
    expect(FakeSocket.all).toHaveLength(1); // never reconnects
  });
});
