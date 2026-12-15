import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('expo-crypto', () => ({
  getRandomBytes: (n: number) => Uint8Array.from({ length: n }, (_, i) => (i * 37 + 11) % 256),
}));

class FakeSocket {
  static all: FakeSocket[] = [];
  binaryType = '';
  closed = false;
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: ArrayBuffer }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(public url: string) {
    FakeSocket.all.push(this);
  }
  send() {}
  close() {
    this.closed = true;
  }
}

beforeEach(() => {
  FakeSocket.all = [];
  vi.resetModules();
  vi.stubGlobal('WebSocket', FakeSocket);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('orphaned join helper (pass 15D)', () => {
  it('close settles waiting sends at once and later sends fail closed', async () => {
    const { TeamHelper } = await import('../src/team/link');
    const helper = new TeamHelper('K7M3PX', 'ABCDEFGHJK', () => undefined);
    const waiting = helper.send({ op: 'hello' }, 60_000);
    helper.close();
    await expect(waiting).resolves.toMatchObject({ ok: false, why: 'This join was closed.' });
    await expect(helper.send({ op: 'hello' })).resolves.toMatchObject({ ok: false, why: 'This join was closed.' });
    // Idempotent: a second close (cleanup racing) must not throw.
    helper.close();
  });
});
