/**
 * A minimal MQTT 3.1.1 client over WebSocket: connect, publish (QoS 0, retained), subscribe,
 * keep-alive, reconnect. Written here instead of pulling in mqtt.js because that library needs
 * Node polyfills that break on React Native; this file works unchanged on web and on phones,
 * which both provide WebSocket with binary frames.
 *
 * Retained messages are the whole trick: the broker keeps the latest scoreboard for a topic,
 * so a viewer who opens the link mid-match gets the current score at once — no server of ours.
 */

import { canonicalId, canonicalText } from './inputLimits';

const enc = new TextEncoder();
const dec = new TextDecoder();

function str(s: string): Uint8Array {
  const b = enc.encode(s);
  if (b.length > 65_535) throw new Error('MQTT string exceeds its UTF-8 byte limit');
  const out = new Uint8Array(b.length + 2);
  out[0] = b.length >> 8;
  out[1] = b.length & 255;
  out.set(b, 2);
  return out;
}

function remainingLength(n: number): number[] {
  const out: number[] = [];
  do {
    let byte = n % 128;
    n = Math.floor(n / 128);
    if (n > 0) byte |= 128;
    out.push(byte);
  } while (n > 0);
  return out;
}

function packet(header: number, ...parts: Uint8Array[]): Uint8Array {
  const body = parts.reduce((len, p) => len + p.length, 0);
  const head = [header, ...remainingLength(body)];
  const out = new Uint8Array(head.length + body);
  out.set(head, 0);
  let at = head.length;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

export interface MqttOptions {
  url: string;
  clientId: string;
  keepAliveSeconds?: number;
  onMessage?: (topic: string, payload: string) => void;
  onStatus?: (connected: boolean) => void;
  /** A subscribe that the broker refused, or that got no SUBACK in time. */
  onSubscribeFailed?: (topic: string, reason: string) => void;
  /** A protocol error (e.g. a malformed packet) that forced the connection to drop. */
  onError?: (error: Error) => void;
}

const CONNECT_TIMEOUT_MS = 10_000;
/** How long to wait for a SUBACK before reporting the subscribe as failed. */
const SUBACK_TIMEOUT_MS = 5_000;
/** MQTT spec maximum for the remaining-length field (256 MB − 1). */
const MAX_REMAINING_LENGTH = 268_435_455;
/** Mobile memory budget, deliberately below the MQTT protocol's 256 MB ceiling. */
export const MAX_MQTT_PACKET_BYTES = 8 * 1024 * 1024;
/** A queued publish older than this is stale: the scorer publishes fresh snapshots on every
 *  save, so resending it after a reconnect would only put an old score back. */
const PENDING_STALE_MS = 5 * 60 * 1000;
/** Commands/acks are events with a 9 s answer window and a 120 s signature
 *  window: one queued for minutes must not land after its sender gave up
 *  (a replay/poll/go-live from before a Hide/End, inverting the order). */
const PENDING_ONCE_STALE_MS = 30_000;

const utf8Bytes = (s: string): number => enc.encode(s).length;
/** A topic the broker accepts: non-empty, no NUL/wildcards (publish), and
 *  inside the 2-byte length field in BYTES — 40k Urdu chars are 80k bytes,
 *  and str() threw on every reconnect for a topic subscribe() had accepted
 *  by character count. Publish had no NUL/byte check at all: the throw was
 *  swallowed by sendPublish and the retained queue retried it forever. */
const publishTopicOk = (topic: string): boolean =>
  !!topic && !/[+#\u0000]/.test(topic) && (topic.length <= 21_845 || utf8Bytes(topic) <= 65_535);
/** A topic's canonical form: each level healed like any other identity, so
 *  a homoglyph/fullwidth code level names the same topic (wildcards kept). */
export const canonicalTopic = (topic: string): string =>
  // A control character is not a spelling variant: keep it so the topic
  // checks below still refuse the topic instead of healing it into one.
  /[\u0000-\u001f\u007f]/.test(topic)
    ? topic
    : topic.split('/').map((level) => (level === '+' || level === '#' ? level : canonicalId(level)))
        .filter((level) => level.length > 0).join('/');
const payloadOk = (payload: string): boolean =>
  payload.length <= MAX_MQTT_PACKET_BYTES &&
  (payload.length <= MAX_MQTT_PACKET_BYTES / 3 || utf8Bytes(payload) <= MAX_MQTT_PACKET_BYTES);

export class MqttClient {
  private socket: WebSocket | null = null;
  private buffer = new Uint8Array(0);
  private connected = false;
  private closed = false;
  private ping: ReturnType<typeof setInterval> | undefined;
  private retry: ReturnType<typeof setTimeout> | undefined;
  private attempts = 0;
  /** When anything last arrived from the broker; a silent link is a dead link. */
  private lastHeard = 0;
  private connectTimer: ReturnType<typeof setTimeout> | undefined;
  private packetId = 0;
  private readonly subscriptions = new Set<string>();
  /** Topics whose SUBACK has arrived on this connection (a reconnect forgets them). */
  private readonly acknowledged = new Set<string>();
  /** Subscribe requests still waiting for their SUBACK, by packet id. */
  private readonly pendingSubscribes = new Map<number, { topic: string; timer: ReturnType<typeof setTimeout> }>();
  /** Latest queued RETAINED message per topic, re-sent after a reconnect, with when it was
   *  queued. Retained entries stay queued: every reconnect re-sends the latest state. */
  private readonly pending = new Map<string, { payload: string; at: number; retain: boolean }>();
  /** Queued publishOnce messages, in order. These are commands and their acks — each one
   *  is its own event, so they queue as a LIST: latest-per-topic (the retained map above)
   *  silently overwrote an earlier queued command/ack on the same topic while offline,
   *  and its sender waited out the full ack timeout for a tap that never left the phone
   *  (or, owner-side, a ball that WAS applied whose ack never went out). Bounded: past
   *  the cap the oldest drops, as it is long past its ack timeout anyway. */
  private pendingOnce: { topic: string; payload: string; at: number }[] = [];
  /** Set when closeAfterFlush() is waiting for a connection to flush the queue. */
  private closeAfterConnect = false;
  /** Fires closeAfterFlush()'s grace timeout. */
  private flushCloseTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly options: MqttOptions) {
    this.open();
  }

  get isConnected(): boolean {
    return this.connected;
  }

  /** True once the broker has acknowledged this topic's subscription on this connection. */
  isSubscribed(topic: string): boolean {
    return this.acknowledged.has(canonicalTopic(topic));
  }

  private open(): void {
    if (this.closed) return;
    let socket: WebSocket;
    try {
      socket = new WebSocket(this.options.url, ['mqtt']);
    } catch {
      this.scheduleReconnect();
      return;
    }
    socket.binaryType = 'arraybuffer';
    this.socket = socket;
    // A connect that hangs (common on weak mobile data) is abandoned and retried.
    clearTimeout(this.connectTimer);
    this.connectTimer = setTimeout(() => {
      if (!this.connected && this.socket === socket) this.drop(socket);
    }, CONNECT_TIMEOUT_MS);
    socket.onopen = () => {
      const rawKeepAlive = this.options.keepAliveSeconds ?? 30;
      const keepAlive = Number.isFinite(rawKeepAlive) ? Math.min(65_535, Math.max(0, Math.floor(rawKeepAlive))) : 30;
      const variable = Uint8Array.of(...str('MQTT'), 4, 0x02, keepAlive >> 8, keepAlive & 255);
      // A blank/oversize client id is refused (or throws in str()) on
      // every reconnect; a trimmed, capped one connects.
      const clientId = canonicalText(this.options.clientId).split(' ').map((w) => canonicalId(w)).filter(Boolean).join('-').slice(0, 64) || 'cwm-client';
      socket.send(packet(0x10, variable, str(clientId)));
    };
    socket.onmessage = (event: MessageEvent) => {
      if (this.socket !== socket) return;
      this.lastHeard = Date.now();
      const data = event.data instanceof ArrayBuffer ? new Uint8Array(event.data) : enc.encode(String(event.data));
      if (this.buffer.length + data.length > MAX_MQTT_PACKET_BYTES) {
        this.protocolError(socket, 'MQTT receive buffer exceeds the mobile memory limit');
        return;
      }
      const merged = new Uint8Array(this.buffer.length + data.length);
      merged.set(this.buffer, 0);
      merged.set(data, this.buffer.length);
      this.buffer = merged;
      this.drain();
    };
    socket.onclose = () => {
      if (this.socket === socket) this.lost();
    };
    socket.onerror = () => {
      // onclose follows; reconnection happens there.
    };
  }

  /** Reads every complete packet in the buffer; keeps a partial one for the next frame. */
  private drain(): void {
    this.pruneStalePending();
    const socket = this.socket;
    // Walk an offset instead of slicing the buffer per packet: a frame
    // coalescing many small packets copied the whole remainder for each
    // one (quadratic in frame size on a public topic anyone can flood).
    let offset = 0;
    const done = () => {
      if (this.socket === socket) this.buffer = this.buffer.slice(offset);
    };
    for (;;) {
      if (this.buffer.length - offset < 2) { done(); return; }
      let multiplier = 1;
      let length = 0;
      let index = offset + 1;
      let byte = 0;
      let bytesRead = 0;
      let malformed = false;
      do {
        if (index >= this.buffer.length) { done(); return; }
        byte = this.buffer[index++] as number;
        bytesRead++;
        // The remaining length is at most 4 bytes, and the 4th byte must not carry a
        // continuation bit — anything else is a malformed packet, not a long one. The old
        // loop kept multiplying forever on such bytes and waited for a packet that could
        // never arrive, hanging the client.
        if (bytesRead > 4 || (bytesRead === 4 && (byte & 128) !== 0) || length > MAX_REMAINING_LENGTH) {
          malformed = true;
          break;
        }
        length += (byte & 127) * multiplier;
        multiplier *= 128;
      } while (byte & 128);
      if (malformed || length > MAX_REMAINING_LENGTH) {
        this.protocolError(socket, 'Malformed MQTT remaining length');
        return;
      }
      if (index - offset + length > MAX_MQTT_PACKET_BYTES) {
        this.protocolError(socket, 'MQTT packet exceeds the mobile memory limit');
        return;
      }
      if (this.buffer.length < index + length) { done(); return; }
      const type = (this.buffer[offset] as number) >> 4;
      const body = this.buffer.subarray(index, index + length);
      offset = index + length;
      this.handle(type, body);
      // handle() may have dropped the connection (e.g. a refused CONNACK); never keep
      // draining packets from a dead socket.
      if (this.socket !== socket) return;
    }
  }

  /** Drops the connection on a protocol error instead of hanging, and reports it. */
  private protocolError(socket: WebSocket | null, message: string): void {
    this.buffer = new Uint8Array(0);
    try { this.options.onError?.(new Error(message)); } catch { /* a throwing callback must not stop the drop */ }
    if (socket) this.drop(socket);
  }

  /** Drops queued publishes too old to be worth re-sending after a reconnect. */
  private pruneStalePending(): void {
    const now = Date.now();
    for (const [topic, entry] of this.pending) {
      if (now - entry.at > PENDING_STALE_MS) this.pending.delete(topic);
    }
    if (this.pendingOnce.some((e) => now - e.at > PENDING_ONCE_STALE_MS)) {
      this.pendingOnce = this.pendingOnce.filter((e) => now - e.at <= PENDING_ONCE_STALE_MS);
    }
  }

  /** Sends queued publishOnce messages in order; stops (keeping the rest) on a dead
   *  socket. True only when the queue actually emptied — a caller closing after the
   *  flush must not discard what a failed send left behind. */
  private flushPendingOnce(): boolean {
    this.pruneStalePending();
    while (this.pendingOnce.length) {
      const next = this.pendingOnce[0] as { topic: string; payload: string; at: number };
      if (!this.sendPublish(next.topic, next.payload, false)) return false;
      this.pendingOnce.shift();
    }
    return true;
  }

  /** Sends every queued retained publish; true only when all of them went out. */
  private flushPendingRetained(): boolean {
    this.pruneStalePending();
    let all = true;
    for (const [topic, entry] of this.pending) {
      if (!this.sendPublish(topic, entry.payload, entry.retain)) all = false;
    }
    return all;
  }

  private clearPendingSubscribes(): void {
    for (const { timer } of this.pendingSubscribes.values()) clearTimeout(timer);
    this.pendingSubscribes.clear();
  }

  private handle(type: number, body: Uint8Array): void {
    if (type === 2) {
      // A second CONNACK on one connection is not a new connection:
      // re-running this re-subscribed, re-flushed and double-reported
      // connected to status counters that then never balanced.
      if (this.connected) return;
      // CONNACK: 0 = accepted.
      if (body.length < 2 || body[1] !== 0) return this.socket?.close();
      this.connected = true;
      this.attempts = 0;
      clearTimeout(this.connectTimer);
      this.lastHeard = Date.now();
      // A new connection forgot every subscription, so each one needs a fresh
      // SUBACK — cleared before the status callback, so isSubscribed is honest
      // inside it and a subscribe it makes is the one that counts below.
      this.acknowledged.clear();
      try { this.options.onStatus?.(true); } catch { /* a throwing callback must not stop subscribes/flush */ }
      if (this.closed) return; // the status callback closed us; send nothing more
      for (const topic of this.subscriptions) {
        // The status callback may already have subscribed (it runs with
        // connected=true): asking again raced two SUBACKs for one topic,
        // the duplicate subscribe() itself now refuses.
        if (this.acknowledged.has(topic)) continue;
        let asked = false;
        for (const pending of this.pendingSubscribes.values()) if (pending.topic === topic) asked = true;
        if (!asked) this.sendSubscribe(topic);
      }
      const flushed = [this.flushPendingRetained(), this.flushPendingOnce()].every(Boolean);
      // The queue has just gone out: a closeAfterFlush() that was waiting on a connection
      // can close now instead of holding the socket open. A failed send keeps it waiting
      // (its grace timer still bounds the wait): closing here discarded the very clear
      // or final publish closeAfterFlush exists to deliver.
      if (this.closeAfterConnect && flushed) {
        this.closeAfterConnect = false;
        clearTimeout(this.flushCloseTimer);
        this.close();
        return;
      }
      clearInterval(this.ping);
      const rawKeepAliveMs = (this.options.keepAliveSeconds ?? 30) * 1000;
      const keepAliveMs = Number.isFinite(rawKeepAliveMs) && rawKeepAliveMs > 0 ? rawKeepAliveMs : 30_000;
      const socket = this.socket;
      this.ping = setInterval(() => {
        if (!socket || this.socket !== socket) return;
        // No reply to our pings for 1.5 keep-alives: the link died without telling us. Drop it
        // now and reconnect, instead of waiting minutes for the OS to notice.
        if (Date.now() - this.lastHeard > keepAliveMs * 1.5) return this.drop(socket);
        try {
          socket.send(Uint8Array.of(0xc0, 0));
        } catch {
          this.drop(socket);
        }
      }, keepAliveMs * 0.5);
    } else if (type === 3) {
      const topicLength = ((body[0] ?? 0) << 8) | (body[1] ?? 0);
      if (body.length < 2 || topicLength > body.length - 2) return;
      const topic = canonicalTopic(dec.decode(body.subarray(2, 2 + topicLength)));
      // A broker never delivers an empty/wildcard/NUL topic; one that
      // arrives is a crafted packet, not a message for a handler.
      if (!topic || /[+#\u0000]/.test(topic)) return;
      try { this.options.onMessage?.(topic, dec.decode(body.subarray(2 + topicLength))); } catch { /* one bad handler must not strand the packets behind it */ }
    } else if (type === 9) {
      // SUBACK: packet id, then one granted QoS per subscription — 0x80 means refused.
      // Until this arrives the subscription is not live, however "connected" the client is.
      if (body.length < 2) return;
      const id = ((body[0] ?? 0) << 8) | (body[1] ?? 0);
      const entry = this.pendingSubscribes.get(id);
      if (!entry) return;
      clearTimeout(entry.timer);
      this.pendingSubscribes.delete(id);
      // No granted QoS at all is a refusal, not an acknowledgement:
      // some() on an empty list read it as a live subscription.
      if (body.length < 3 || Array.from(body.subarray(2)).some((qos) => qos > 2)) {
        this.acknowledged.delete(entry.topic);
        try { this.options.onSubscribeFailed?.(entry.topic, 'Broker refused the subscription'); } catch { /* see onMessage */ }
      } else {
        this.acknowledged.add(entry.topic);
      }
    }
  }

  /** Forgets a socket that has gone quiet and reconnects at once on a fresh one. */
  private drop(socket: WebSocket): void {
    socket.onopen = null;
    socket.onmessage = null;
    socket.onclose = null;
    socket.onerror = null;
    try {
      socket.close();
    } catch {
      // Already gone.
    }
    if (this.socket === socket) this.socket = null;
    this.lost();
  }

  private lost(): void {
    const was = this.connected;
    this.connected = false;
    // A partial packet from the dead connection must not prefix the next
    // connection's bytes: the fresh CONNACK was swallowed as its body and
    // every reconnect after a mid-packet drop failed the same way.
    this.buffer = new Uint8Array(0);
    // Subscriptions die with the connection; isSubscribed must not keep
    // claiming a live subscription until the next CONNACK clears it.
    this.acknowledged.clear();
    clearInterval(this.ping);
    clearTimeout(this.connectTimer);
    // The connection is gone, so no SUBACK can arrive for these; the subscriptions
    // themselves are re-sent (and re-acknowledged) on the next CONNACK. Queued publishes
    // are deliberately kept here: they are what the reconnect re-sends — only stale ones
    // are dropped, when the next packet arrives (see pruneStalePending).
    this.clearPendingSubscribes();
    if (was) { try { this.options.onStatus?.(false); } catch { /* reconnect still happens below */ } }
    this.scheduleReconnect();
  }

  private scheduleReconnect(): void {
    if (this.closed) return;
    clearTimeout(this.retry);
    // 1s, 2s, 4s … up to 30s: quick after a blip, gentle on a dead network.
    const wait = Math.min(30_000, 1000 * 2 ** this.attempts++);
    this.retry = setTimeout(() => this.open(), wait);
  }

  private sendPublish(topic: string, payload: string, retain = true): boolean {
    try {
      if (!this.socket) return false;
      this.socket.send(packet(retain ? 0x31 : 0x30, str(topic), enc.encode(payload)));
      return true;
    } catch {
      // The socket died mid-send; the latest payload is kept and goes out after reconnecting.
      return false;
    }
  }

  private sendSubscribe(topic: string): void {
    // 1..65535, then back to 1: the old mask produced 1 twice in a row
    // at the wrap, and the second SUBACK matched the first's entry.
    this.packetId = (this.packetId % 0xffff) + 1;
    const id = this.packetId;
    const timer = setTimeout(() => {
      this.pendingSubscribes.delete(id);
      try { this.options.onSubscribeFailed?.(topic, 'SUBACK timeout'); } catch { /* see onMessage */ }
    }, SUBACK_TIMEOUT_MS);
    this.pendingSubscribes.set(id, { topic, timer });
    try {
      this.socket?.send(packet(0x82, Uint8Array.of(id >> 8, id & 255), str(topic), Uint8Array.of(0)));
    } catch {
      // Dead socket mid-subscribe: the SUBACK timer reports it, and the
      // reconnect re-sends every subscription. Throwing here escaped into
      // the CONNACK drain and skipped the queued publishes behind it.
    }
  }

  /** Publishes a retained message now, or as soon as the connection is up. */
  publish(topic: string, payload: string): void {
    if (this.closed) return; // a closed client never reconnects; queueing only leaks
    topic = canonicalTopic(topic);
    if (!publishTopicOk(topic) || !payloadOk(payload)) return;
    const queued = this.pending.get(topic);
    // The broker's retained copy already says exactly this: re-sending it
    // on every save was pure uplink (the whole snapshot, both brokers).
    // Only the queue entry is refreshed, so a reconnect still re-sends it
    // if the broker lost its retained copy. While disconnected the entry
    // is simply kept — it goes out when the connection returns.
    if (queued && queued.payload === payload && queued.retain) {
      queued.at = Date.now();
      return;
    }
    this.pending.set(topic, { payload, at: Date.now(), retain: true });
    if (this.connected) this.sendPublish(topic, payload);
  }

  /**
   * Publishes a NON-retained message exactly once: now if the connection is
   * up, otherwise queued (in order, each one kept) and sent when it comes up. For
   * commands and their answers — a retained command is replayed by the
   * broker to a restarted owner app, whose fresh nonce gate has never seen
   * it, so a ball/poll/replay/Facebook reply from two minutes ago ran again
   * unasked. Queuing (unlike publishVolatile) keeps a tap made during a
   * brief disconnect landing when the link returns.
   */
  publishOnce(topic: string, payload: string): void {
    if (this.closed) return;
    topic = canonicalTopic(topic);
    if (!publishTopicOk(topic) || !payloadOk(payload)) return;
    // Queue behind anything already waiting, then flush in order: sending a
    // fresh command past an older queued one would reorder taps.
    this.pendingOnce.push({ topic, payload, at: Date.now() });
    if (this.pendingOnce.length > 128) this.pendingOnce.splice(0, this.pendingOnce.length - 128);
    if (this.connected) this.flushPendingOnce();
    else this.pruneStalePending();
  }

  /**
   * Publishes a best-effort, non-retained message (QoS 0, retain flag clear — 0x30, not
   * 0x31) and never queues it: if no connection is up right now the message is dropped,
   * not re-sent after a reconnect. For the private team chat: a phone joining mid-match
   * must see nothing old, and a stale chat line must never come back after a reconnect.
   */
  publishVolatile(topic: string, payload: string): void {
    if (this.closed || !this.connected) return;
    topic = canonicalTopic(topic);
    if (!publishTopicOk(topic) || !payloadOk(payload)) return;
    try {
      this.socket?.send(packet(0x30, str(topic), enc.encode(payload)));
    } catch {
      // Best effort: the socket died mid-send and there is nothing to retry.
    }
  }

  subscribe(topic: string): void {
    if (this.closed) return;
    topic = canonicalTopic(topic);
    // Same topic sanity publish() applies, wildcard-aware: an empty
    // topic, a NUL, or a +/# inside a level is refused by the broker on
    // every reconnect and never delivers — refuse it here instead.
    if (!topic || (topic.length > 21_845 && utf8Bytes(topic) > 65_535) || topic.includes('\u0000') ||
      topic.split('/').some((level, i, all) =>
        (level.includes('+') && level !== '+') ||
        (level.includes('#') && !(level === '#' && i === all.length - 1)))) return;
    this.subscriptions.add(topic);
    // Already live (or already asked) on this connection: a second
    // SUBSCRIBE's SUBACK raced the first, and a refusal/timeout for one
    // deleted the acknowledgement the other had just earned.
    if (this.acknowledged.has(topic)) return;
    for (const pending of this.pendingSubscribes.values()) if (pending.topic === topic) return;
    if (this.connected) this.sendSubscribe(topic);
  }

  close(): void {
    this.closed = true;
    // isConnected must not keep claiming a live link until onclose lands:
    // a publish in that window sent on the closing socket, and one after
    // close() re-queued into a client that will never reconnect.
    this.connected = false;
    this.closeAfterConnect = false;
    clearTimeout(this.flushCloseTimer);
    clearInterval(this.ping);
    clearTimeout(this.retry);
    clearTimeout(this.connectTimer);
    this.clearPendingSubscribes();
    this.acknowledged.clear();
    this.buffer = new Uint8Array(0);
    // A closed client never reconnects, so anything queued here must not linger: the old
    // map kept payloads (and, via them, whole scoreboards) forever after close().
    this.pending.clear();
    this.pendingOnce = [];
    const socket = this.socket;
    this.socket = null;
    try {
      socket?.send(Uint8Array.of(0xe0, 0));
      socket?.close();
    } catch {
      // Already gone.
    }
  }

  /**
   * Close once the queued publishes have gone out — at once when connected, or as soon as
   * a connection comes up, and at the latest after `graceMs`. Plain close() discards the
   * queue, which silently drops a clear or final publish queued while offline: a deleted
   * match's retained snapshot, or a finished match's final snapshot and card removal,
   * never reached the broker. Use this after a clear or a final publish, never close().
   * Best effort only: if no connection comes up within the grace window the client
   * closes anyway and the queued publishes are lost with it.
   */
  closeAfterFlush(graceMs = 10_000): void {
    if (this.closed || this.closeAfterConnect) return;
    if (this.connected) {
      // Only close once everything actually went out. A send that throws
      // on a nominally-connected socket used to clear the retained queue
      // and close anyway, discarding the clear/final publish; now the
      // queue stays and the reconnect (or the grace timer) decides.
      if ([this.flushPendingRetained(), this.flushPendingOnce()].every(Boolean)) {
        this.pending.clear();
        this.close();
        return;
      }
    }
    this.closeAfterConnect = true;
    this.flushCloseTimer = setTimeout(() => this.close(), graceMs);
  }
}
