import { ReplayReceipts } from './replayReceipts';
import { getRandomBytes } from 'expo-crypto';
import { bytesToHex } from '@noble/hashes/utils';
import { MqttClient } from '@/live/mqtt';
import { BROKERS, randomId } from '@/live/sync';
import { fitsPayload, canonicalCode, canonicalId , parseJsonText} from '@/live/inputLimits';
import { CamOrderGate, CommandGate, camOrderExpired, lockCam, lockCameraAds, lockFbChatSend, openCam, openCameraAds, openFbChatRelay, signAck, signCommand, teamKeys, topics, verifyAck, type Ack, type CamOrder, type CameraAdCatalog, type Command, type CommandBody, type FbChatRelaySnapshot, type TeamKeys } from './protocol';

const keyCache = new Map<string, TeamKeys>();
/** The slow key step runs once per match; the cache is bounded (oldest out)
 *  so join secrets and derived keys do not accumulate for the whole session. */
export function keysFor(liveCode: string, secret: string): TeamKeys {
  // Join codes are case-insensitive (parseJoinCode upper-cases): the keys
  // must be too, or an owner record with a lower-case code/secret derived
  // different keys from the helper who typed the same code.
  liveCode = canonicalCode(liveCode);
  secret = canonicalCode(secret);
  // JSON, not a ':' join: a code/secret containing ':' collided with a
  // different pair and handed back the other match's keys.
  const id = JSON.stringify([liveCode, secret]);
  let k = keyCache.get(id);
  if (k) {
    keyCache.delete(id);
    keyCache.set(id, k);
    return k;
  }
  k = teamKeys(liveCode, secret);
  keyCache.set(id, k);
  while (keyCache.size > 8) keyCache.delete(keyCache.keys().next().value as string);
  return k;
}

/**
 * The owner's side: listens for the helper's signed commands, answers each one, and sends the
 * locked stream address to a camera helper.
 */
export class TeamHost {
  private closed = false;
  private readonly gate: CommandGate;
  private readonly t: ReturnType<typeof topics>;
  private readonly clients: MqttClient[];

  constructor(
    private readonly liveCode: string,
    secret: string,
    onCommand: (c: Command) => Promise<Omit<Ack, 'n'> & { volatile?: boolean }>,
  ) {
    const keys = keysFor(liveCode, secret);
    this.gate = new CommandGate(keys);
    this.keys = keys;
    this.t = topics(liveCode);
    const handled = new Map<string, number>();
    const receipts = new ReplayReceipts<Awaited<ReturnType<typeof onCommand>>>();
    this.clients = BROKERS.map(
      (url) =>
        new MqttClient({
          url,
          clientId: randomId('cwm-o'),
          onMessage: (_topic, payload) => {
            if (this.closed) return;
            // The biggest legit command is a locked ads catalog (~21k); a
            // watcher can publish megabytes to this public topic, and none
            // of it is parsed or signature-checked here.
            if (!fitsPayload(payload, 65_536)) return;
            let raw: unknown;
            try {
              raw = parseJsonText(payload);
            } catch {
              return;
            }
            // The helper sends to both brokers; the first copy is the one that counts.
            const n = (raw as { n?: unknown } | null)?.n;
            if (typeof n === 'string' && handled.has(canonicalId(n))) return;
            const verdict = this.gate.checkDetailed(raw);
            const c = verdict.command;
            if (!c) {
              // Issue 43: a signed command refused only for clock skew
              // gets a signed answer saying so — silence read as
              // "owner not answering" and nobody knew to fix the clock.
              if (verdict.why && verdict.nonce) {
                const plain: Ack = { n: verdict.nonce, ok: false, why: verdict.why };
                const ack: Ack = (raw as { ackMac?: unknown })?.ackMac ? signAck(this.keys, plain) : plain;
                for (const cl of this.clients) cl.publishOnce(this.t.ack, JSON.stringify(ack));
              }
              return;
            }
            // Pruned like the gate's own seen-map: an unpruned set grew
            // with every command (announces, chat polls) all match long.
            const now = Date.now();
            handled.set(c.n, now);
            for (const [seen, t] of handled) if (now - t > 300_000) handled.delete(seen);
            const replayId = c.op === 'camera-control' && (c.control?.replayAt || c.control?.replayStopAt)
              && typeof c.requestId === 'string' ? c.requestId : undefined;
            void receipts.deliver(replayId, () => onCommand(c))
              .catch((): Omit<Ack, 'n'> & { volatile?: boolean } => ({ ok: false, why: 'Something went wrong on the owner’s phone. Tap again.' }))
              .then((r) => {
                // Closed while the command ran (team turned off / match
                // deleted): its ack must not go out from an orphaned host.
                if (this.closed) return;
                const { volatile, ...rest } = r;
                const plain: Ack = { n: c.n, ...rest };
                const ack: Ack = c.ackMac ? signAck(this.keys, plain) : plain;
                // Chat snapshots are volatile: never retained on the public
                // broker, so no (even locked) copy of the comments lingers
                // there after the match. A dropped one costs nothing — the
                // camera phone asks again on its next poll.
                for (const cl of this.clients) {
                  // Never retained: a retained ack is replayed to a restarted
                  // helper, and a retained command (below) to a restarted
                  // owner — whose fresh nonce gate would run it again.
                  if (volatile) cl.publishVolatile(this.t.ack, JSON.stringify(ack));
                  else cl.publishOnce(this.t.ack, JSON.stringify(ack));
                }
              });
          },
        }),
    );
    for (const c of this.clients) c.subscribe(this.t.cmd);
  }

  private readonly keys: TeamKeys;

  sendCam(order: CamOrder): void {
    if (this.closed) return;
    const wire = lockCam(this.keys, order, getRandomBytes(24));
    for (const c of this.clients) c.publish(this.t.cam, wire);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    // Clear the retained camera order before going (issue 11): the host
    // closes when the second phone is turned off, the match is deleted
    // or the secret rotates, and the retained "go live" order left on
    // the broker let an old helper reopen its camera and stream to the
    // owner's accounts again. An empty retained publish is the clear;
    // closeAfterFlush so a clear queued while offline still goes out
    // when a connection comes up (plain close() discards the queue).
    // Short grace: a secret rotation creates the next host on this same
    // topic at once, and a late clear from this retired host must not
    // wipe the new host's fresh retained order.
    for (const c of this.clients) {
      c.publish(this.t.cam, '');
      c.closeAfterFlush(2500);
    }
  }

  get code(): string {
    return canonicalCode(this.liveCode);
  }
}

/**
 * The helper's side: sends signed commands and waits for the owner's answer; hears the locked
 * stream address when it is a camera.
 */
export class TeamHelper {
  private closed = false;
  private readonly keys: TeamKeys;
  private readonly t: ReturnType<typeof topics>;
  private readonly clients: MqttClient[];
  private readonly waiting = new Map<string, (a: Ack) => void>();
  /** Once this owner has signed one ack, unsigned acks are forgeries. */
  private ownerSignsAcks = false;
  /** Decides which orders are this camera's (see CamOrderGate in protocol.ts). */
  private readonly orderGate = new CamOrderGate();
  private readonly onCam: (order: CamOrder) => void;

  /**
   * An order carrying `forCamera` for another camera is ignored, so two camera phones
   * on one match never both act on the other's order.
   */
  constructor(liveCode: string, secret: string, onCam: (order: CamOrder) => void) {
    this.onCam = onCam;
    this.keys = keysFor(liveCode, secret);
    this.t = topics(liveCode);
    this.clients = BROKERS.map(
      (url) =>
        new MqttClient({
          url,
          clientId: randomId('cwm-h'),
          onMessage: (topic, payload) => {
            // An orphaned helper (join code changed / screen left) must
            // never deliver its old match's order or ack into the new one.
            if (this.closed) return;
            // Locked orders and catalog acks are a few KB; anything huge on
            // these public topics is not ours to parse or decrypt.
            if (!fitsPayload(payload, 65_536)) return;
            if (topic === this.t.cam) {
              const opened = openCam(this.keys, payload);
              // A leftover retained "go live" order (issue 11): the owner
              // turned the second phone off / deleted the match / ended
              // the live and never cleared it, or this helper reopened
              // long after. Streaming needs a fresh order — the owner
              // republishes on every announce while it is alive, so a
              // legit order is never this old. Dropped before the gate,
              // so it does not advance the newest-seen mark either.
              const order = opened && camOrderExpired(opened, Date.now()) ? null : opened;
              // The gate holds an addressed order until this phone knows its
              // own camera id (a feeder order once stopped the main camera's
              // stream/graphics), ignores the other camera's, and dedupes the
              // two brokers' copies. setCameraId releases a held order.
              const accepted = order ? this.orderGate.accept(order) : null;
              if (accepted) onCam(accepted);
              return;
            }
            try {
              const raw: unknown = parseJsonText(payload);
              // Signed when the owner supports it (this helper always asks);
              // a present-but-wrong signature is a forgery, never an answer.
              // Unsigned is the pre-signing owner, accepted for compatibility.
              const signed = verifyAck(this.keys, raw);
              if (signed) this.ownerSignsAcks = true;
              const a = signed ?? (!this.ownerSignsAcks && (raw as Partial<Ack> | null)?.mac === undefined ? raw as Ack : null);
              if (!a || typeof a.n !== 'string' || typeof a.ok !== 'boolean' ||
                (a.why !== undefined && typeof a.why !== 'string') ||
                (a.payload !== undefined && typeof a.payload !== 'string')) return;
              // The refusal line is rendered on the helper's screen: cap it
              // like every other remote string before it gets there.
              if (a.why && a.why.length > 500) a.why = a.why.slice(0, 500);
              this.waiting.get(canonicalId(a.n))?.({ ...a, n: canonicalId(a.n) });
            } catch {
              // not ours
            }
          },
        }),
    );
    for (const c of this.clients) {
      c.subscribe(this.t.ack);
      c.subscribe(this.t.cam);
    }
  }

  /** This phone's stable camera id, so orders for the other camera are ignored. */
  setCameraId(id: string | null): void {
    if (this.closed) return;
    const released = this.orderGate.setCameraId(id);
    if (released) this.onCam(released);
  }

  /** Sends a command; resolves with the owner's answer, or a plain "no answer" after a while. */
  sendAds(catalog: CameraAdCatalog): Promise<Ack> {
    return this.send({ op: 'ads', payload: lockCameraAds(this.keys, catalog, getRandomBytes(24)) });
  }

  async cameraCatalog(): Promise<CameraAdCatalog | null> {
    const ack = await this.send({ op: 'camera-catalog' });
    return ack.ok && typeof ack.payload === 'string' ? openCameraAds(this.keys, ack.payload) : null;
  }

  /**
   * Facebook chat via the owner: ask for the latest locked snapshot. The
   * answer carries comments only — never a token or a live/video id — and a
   * refusal comes back as the plain line to show in the panel.
   */
  async fbChatSnapshot(): Promise<{ snapshot: FbChatRelaySnapshot } | { problem: string }> {
    const ack = await this.send({ op: 'fb-chat' });
    if (!ack.ok) return { problem: ack.why ?? 'Facebook chat is not available from the owner’s phone.' };
    const snapshot = typeof ack.payload === 'string' ? openFbChatRelay(this.keys, ack.payload) : null;
    return snapshot ? { snapshot } : { problem: 'Could not read Facebook chat from the owner’s phone. It will keep trying.' };
  }

  /** Ask the owner to post one reply as the Page/profile; the text crosses locked. */
  async fbChatSend(text: string): Promise<string | null> {
    const payload = lockFbChatSend(this.keys, text, getRandomBytes(24));
    if (!payload) return 'Type a message first (keep it short).';
    const ack = await this.send({ op: 'fb-chat-send', payload });
    return ack.ok ? null : (ack.why ?? 'The owner’s phone could not post that reply.');
  }

  send(body: CommandBody, timeoutMs = 9000): Promise<Ack> {
    const n = bytesToHex(getRandomBytes(8));
    if (this.closed) return Promise.resolve({ n, ok: false, why: 'This join was closed.' });
    const wire = JSON.stringify(signCommand(this.keys, { ...body, ackMac: true as const }, n));
    return new Promise((resolve) => {
      const done = (a: Ack) => {
        clearTimeout(timer);
        this.waiting.delete(n);
        resolve(a);
      };
      const timer = setTimeout(() => done({ n, ok: false, why: 'The owner’s phone is not answering. Its app must be open and online.' }), timeoutMs);
      this.waiting.set(n, done);
      for (const c of this.clients) c.publishOnce(this.t.cmd, wire);
    });
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    for (const c of this.clients) c.close();
    // Settle every waiter now: an orphaned send otherwise hung until its
    // full timeout (and a replay retry loop could then re-send through
    // the NEXT join's helper). The wording is deliberately not one the
    // replay retry treats as retryable.
    const waiting = [...this.waiting.entries()];
    this.waiting.clear();
    for (const [n, done] of waiting) done({ n, ok: false, why: 'This join was closed.' });
  }
}
