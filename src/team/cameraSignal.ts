import { getRandomBytes } from 'expo-crypto';
import { MqttClient } from '@/live/mqtt';
import { BROKERS, randomId } from '@/live/sync';
import { keysFor } from './link';
import { lockSignal, openSignal, topics } from './protocol';

/**
 * Camera 2 over the internet: the two camera phones swap WebRTC
 * signalling (SDP/ICE) through the same public MQTT brokers as the
 * score, locked with the join secret like cam orders. The video itself
 * never touches the brokers — it flows phone to phone over WebRTC
 * (direct when the networks allow, through a free TURN relay when
 * they do not), so Camera 2 works on the same WiFi AND on completely
 * different internets, kilometres apart.
 */
export class CameraSignalChannel {
  private closed = false;
  private readonly clients: MqttClient[];
  private readonly seen = new Map<string, number>();

  constructor(
    liveCode: string,
    secret: string,
    private readonly me: string,
    onSignal: (from: string, signal: string) => void,
  ) {
    const keys = keysFor(liveCode, secret);
    const topic = topics(liveCode).signal;
    this.topic = topic;
    this.keys = keys;
    this.clients = BROKERS.map(
      (url) =>
        new MqttClient({
          url,
          clientId: randomId('cwm-2'),
          onMessage: (_topic, payload) => {
            if (this.closed) return;
            const msg = openSignal(keys, payload);
            if (!msg || msg.from === this.me) return;
            // Both brokers carry it; the first copy counts.
            if (this.seen.has(msg.id)) return;
            const now = Date.now();
            this.seen.set(msg.id, now);
            for (const [id, at] of this.seen) if (now - at > 300_000) this.seen.delete(id);
            try { onSignal(msg.from, msg.signal); } catch { /* a bad signal never kills the screen */ }
          },
        }),
    );
    for (const c of this.clients) c.subscribe(topic);
  }

  private readonly topic: string;
  private readonly keys: ReturnType<typeof keysFor>;

  send(signal: string): void {
    if (this.closed || !signal) return;
    const wire = lockSignal(this.keys, { id: randomId('sig'), from: this.me, signal }, getRandomBytes(24));
    for (const c of this.clients) c.publishVolatile(this.topic, wire);
  }

  close(): void {
    this.closed = true;
    for (const c of this.clients) c.close();
  }
}
