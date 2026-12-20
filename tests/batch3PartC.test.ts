import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('expo-crypto', () => ({
  getRandomBytes: (n: number) => Uint8Array.from({ length: n }, (_, i) => (i * 37 + 11) % 256),
}));

const permState = { camera: false, mic: false };
vi.mock('react-native', () => ({
  Platform: { OS: 'android' },
  PermissionsAndroid: {
    PERMISSIONS: { CAMERA: 'android.permission.CAMERA', RECORD_AUDIO: 'android.permission.RECORD_AUDIO' },
    check: async (p: string) => (p.endsWith('CAMERA') ? permState.camera : permState.mic),
  },
}));

const read = (p: string) => readFileSync(p, 'utf8');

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
  receive(bytes: Uint8Array) {
    const copy = bytes.slice();
    this.onmessage?.({ data: copy.buffer });
  }
  /** Retained publishes (header 0x31) as {topic, payload}. */
  retained(): { topic: string; payload: string }[] {
    const dec = new TextDecoder();
    const out: { topic: string; payload: string }[] = [];
    for (const p of this.sent) {
      if (p[0] !== 0x31) continue;
      let i = 1;
      let len = 0;
      let shift = 0;
      for (;;) {
        const b = p[i++] ?? 0;
        len |= (b & 0x7f) << shift;
        shift += 7;
        if (!(b & 0x80)) break;
      }
      const topicLen = ((p[i] ?? 0) << 8) | (p[i + 1] ?? 0);
      const topic = dec.decode(p.slice(i + 2, i + 2 + topicLen));
      const payload = dec.decode(p.slice(i + 2 + topicLen, i + len));
      out.push({ topic, payload });
    }
    return out;
  }
}

/** One retained MQTT publish packet, as the broker replays it to a new subscriber. */
function retainedPacket(topic: string, payload: string): Uint8Array {
  const enc = new TextEncoder();
  const t = enc.encode(topic);
  const body = new Uint8Array(2 + t.length + enc.encode(payload).length);
  body[0] = t.length >> 8;
  body[1] = t.length & 255;
  body.set(t, 2);
  body.set(enc.encode(payload), 2 + t.length);
  const head: number[] = [0x31];
  let n = body.length;
  do {
    let b = n % 128;
    n = Math.floor(n / 128);
    if (n > 0) b |= 128;
    head.push(b);
  } while (n > 0);
  const out = new Uint8Array(head.length + body.length);
  out.set(head, 0);
  out.set(body, head.length);
  return out;
}

beforeEach(() => {
  FakeSocket.all = [];
  vi.resetModules();
  vi.stubGlobal('WebSocket', FakeSocket);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('issue 32 — permission re-check reads camera AND mic', () => {
  it('readCameraMicPermissions returns both current states', async () => {
    const { readCameraMicPermissions } = await import('../src/camera/permissions');
    permState.camera = true;
    permState.mic = true;
    await expect(readCameraMicPermissions()).resolves.toEqual({ camera: true, mic: true });
    permState.mic = false;
    await expect(readCameraMicPermissions()).resolves.toEqual({ camera: true, mic: false });
    permState.camera = false;
    permState.mic = true;
    await expect(readCameraMicPermissions()).resolves.toEqual({ camera: false, mic: true });
  });

  it('"Check again" and returning to the app both re-check mic too', () => {
    const studio = read('src/camera/CameraStudio.tsx');
    // The old button only re-checked CAMERA, so a mic granted in
    // Settings stayed off until the screen was reopened.
    expect(studio).not.toContain('PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.CAMERA).then(setGranted)');
    expect(studio).toContain('readCameraMicPermissions');
    expect(studio).toMatch(/Check again[\s\S]{0,200}recheckPermissions|recheckPermissions[\s\S]{0,200}Check again/);
    // Coming back from Settings (app foreground) re-reads both.
    expect(studio).toContain("s === 'active'");
    expect(studio).toMatch(/'active'[\s\S]{0,400}recheckPermissions|recheckPermissions[\s\S]{0,400}'active'/);
  });
});

describe('issue 11 — a retained camera order cannot stream again after off/delete/live-end', () => {
  it('TeamHost.close clears the retained cam order on every broker', async () => {
    const { TeamHost } = await import('../src/team/link');
    const { topics } = await import('../src/team/protocol');
    const host = new TeamHost('K7M3PX', 'ABCDEFGHJK', async () => ({ ok: true }));
    for (const s of FakeSocket.all) s.accept();
    host.sendCam({ urls: ['rtmp://a.example/live/key', ''], live: true, at: Date.now() });
    const camTopic = topics('K7M3PX').cam;
    for (const s of FakeSocket.all) {
      expect(s.retained().some((r) => r.topic === camTopic && r.payload.length > 0)).toBe(true);
    }
    // Second phone turned off / match deleted / secret rotated: sync()
    // closes the host. The retained order must be cleared, not left on
    // the broker for an old helper to pick up and stream again.
    host.close();
    for (const s of FakeSocket.all) {
      const retained = s.retained().filter((r) => r.topic === camTopic);
      expect(retained[retained.length - 1]?.payload).toBe('');
    }
    // Idempotent: a second close must not throw or re-clear.
    host.close();
  });

  it('helper ignores a stale retained live order but accepts a fresh one', async () => {
    const { TeamHelper, keysFor } = await import('../src/team/link');
    const { lockCam, topics, CAM_ORDER_MAX_AGE_MS } = await import('../src/team/protocol');
    const orders: unknown[] = [];
    const helper = new TeamHelper('K7M3PX', 'ABCDEFGHJK', (o) => orders.push(o));
    for (const s of FakeSocket.all) s.accept();
    const keys = keysFor('K7M3PX', 'ABCDEFGHJK');
    const camTopic = topics('K7M3PX').cam;
    const stale = lockCam(
      keys,
      { urls: ['rtmp://a.example/live/key', ''], live: true, at: Date.now() - CAM_ORDER_MAX_AGE_MS - 60_000 },
      new Uint8Array(24).fill(3),
    );
    FakeSocket.all[0]?.receive(retainedPacket(camTopic, stale));
    expect(orders).toHaveLength(0);
    const fresh = lockCam(
      keys,
      { urls: ['rtmp://a.example/live/key', ''], live: true, at: Date.now() },
      new Uint8Array(24).fill(4),
    );
    FakeSocket.all[0]?.receive(retainedPacket(camTopic, fresh));
    expect(orders).toHaveLength(1);
    helper.close();
  });

  it('a stale stop/control order still lands (only streaming needs a fresh order)', async () => {
    const { camOrderExpired } = await import('../src/team/protocol');
    const now = Date.now();
    const old = now - 48 * 3600_000;
    expect(camOrderExpired({ urls: ['rtmp://a/k', ''], live: true, at: old }, now)).toBe(true);
    expect(camOrderExpired({ urls: ['', ''], live: false, at: old }, now)).toBe(false);
    expect(camOrderExpired({ urls: ['rtmp://a/k', ''], live: true, controlOnly: true, at: old }, now)).toBe(false);
    expect(camOrderExpired({ urls: ['rtmp://a/k', ''], live: true, at: now }, now)).toBe(false);
    // Feeder order (no addresses, live false) is never a stream start.
    expect(camOrderExpired({ urls: ['', ''], live: false, feed: { role: 'second' }, at: old }, now)).toBe(false);
  });
});

describe('issue 12 — Camera 2 LAN feed is authenticated with the join secret', () => {
  it('feedAuthKey is stable for the pair and different for another secret/code', async () => {
    const { feedAuthKey, teamKeys } = await import('../src/team/protocol');
    const a = feedAuthKey('K7M3PX', 'ABCDEFGHJK');
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(feedAuthKey('k7m3px', 'abcdefghjk')).toBe(a); // join codes are case-insensitive
    expect(feedAuthKey('K7M3PX', 'ZZZZZZZZZZ')).not.toBe(a);
    expect(feedAuthKey('ABC123', 'ABCDEFGHJK')).not.toBe(a);
    // Not the raw command-signing key: a LAN capture must not hand over MQTT signing.
    const macHex = [...teamKeys('K7M3PX', 'ABCDEFGHJK').mac].map((b) => b.toString(16).padStart(2, '0')).join('');
    expect(a).not.toBe(macHex);
  });

  it('receiver challenges and rejects unauthenticated senders before the read loop', () => {
    const receiver = read('modules/live-studio/android/src/main/java/expo/modules/livestudio/CameraFeedReceiver.kt');
    const acceptAt = receiver.indexOf('listener.accept()');
    const authAt = receiver.indexOf('authenticate(socket)');
    const readAt = receiver.indexOf('readLoop(socket)');
    expect(acceptAt).toBeGreaterThan(-1);
    expect(authAt).toBeGreaterThan(acceptAt);
    expect(readAt).toBeGreaterThan(authAt);
    // Fail closed: no/invalid key, no LAN listening.
    expect(receiver).toContain('CameraFeedWire.authKeyBytes(authKeyHex) ?: return');
    const wire = read('modules/live-studio/android/src/main/java/expo/modules/livestudio/CameraFeedWire.kt');
    expect(wire).toContain('MessageDigest.isEqual');
    expect(wire).toContain('HmacSHA256');
    // Total handshake deadline, not per-read: a trickling stranger
    // cannot hold the accept loop past it.
    expect(wire).toContain('fun readAuthRecord');
    expect(receiver).toContain('CameraFeedWire.readAuthRecord(socket)');
  });

  it('sender presents the proof, and JS hands both phones the same key', () => {
    const sender = read('modules/live-studio/android/src/main/java/expo/modules/livestudio/CameraFeedSender.kt');
    expect(sender).toContain('CameraFeedWire.authProof');
    expect(sender).toContain('authKeyHex');
    const studio = read('src/camera/CameraStudio.tsx');
    expect(studio).toContain('feedAuthKey');
    expect(studio).toContain('auth: feedAuth');
    expect(studio).toContain('auth={feedAuth');
    // No secret (second phone off) = no LAN listener at all.
    expect(studio).toMatch(/feedListen = isSecondCamera \|\| !feedAuth \? ''/);
    const moduleKt = read('modules/live-studio/android/src/main/java/expo/modules/livestudio/LiveStudioModule.kt');
    expect(moduleKt).toContain('Prop("auth")');
    const view = read('modules/live-studio/android/src/main/java/expo/modules/livestudio/LiveStudioView.kt');
    expect(view).toContain('optString("auth"');
  });
});
