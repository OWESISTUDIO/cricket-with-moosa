import { randomBytes } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';

// Real public brokers, real signing and locking: an owner and a helper on one laptop.
vi.mock('expo-crypto', () => ({ getRandomBytes: (n: number) => new Uint8Array(randomBytes(n)) }));

describe('two phones over the real brokers', () => {
  it('a helper ball reaches the owner, is answered, and a locked camera order comes back', async () => {
    const { TeamHelper, TeamHost } = await import('../src/team/link');
    const { applyCommand } = await import('../src/team/apply');
    const live = `T${randomBytes(3).toString('hex').toUpperCase().slice(0, 5)}`.replace(/[01IOL]/g, 'X');
    const secret = 'ABCDEFGHJK';
    let count = 0;
    const got: string[] = [];
    const host = new TeamHost(live, secret, (c) =>
      applyCommand(c, {
        count: () => count,
        record: async (ev) => {
          got.push(JSON.stringify(ev));
          count += 1;
          return null;
        },
        undo: async () => {
          count -= 1;
          return null;
        },
        camera: () => host.sendCam({ urls: ['rtmp://example/live2/secret-key', ''], live: true, at: Date.now() }),
        suggestSpeed: (speedKmh: number, confidence: string, at: number) => {
          got.push(`speed ${String(speedKmh)} ${confidence} ${String(at)}`);
        },
        announceCamera: (cameraId: string, ip: string, port: number) => {
          got.push(`camera ${cameraId} ${ip}:${String(port)}`);
        },
        reportAngle: (cameraId: string, angle: number, feed: string, fps?: number, kbps?: number) => {
          got.push(`angle ${cameraId} ${String(angle)} ${feed} ${String(fps ?? '')} ${String(kbps ?? '')}`.trim());
        },
      }),
    );
    let order: unknown = null;
    const helper = new TeamHelper(live, secret, (o) => {
      order = o;
    });
    await new Promise((r) => setTimeout(r, 2500));
    const a1 = await helper.send({ op: 'ball', base: 0, ev: { type: 'ball', runs: 4, boundary: true } }, 15000);
    expect(a1.ok).toBe(true);
    const stale = await helper.send({ op: 'ball', base: 0, ev: { type: 'ball', runs: 4, boundary: true } }, 15000);
    expect(stale.ok).toBe(false);
    const cam = await helper.send({ op: 'cam', cam: 'request' }, 15000);
    expect(cam.ok).toBe(true);
    for (let i = 0; i < 30 && !order; i++) await new Promise((r) => setTimeout(r, 300));
    expect(order).toMatchObject({ live: true, urls: ['rtmp://example/live2/secret-key', ''] });
    expect(got).toEqual([JSON.stringify({ type: 'ball', runs: 4, boundary: true })]);
    host.close();
    helper.close();
  }, 90_000);
});
