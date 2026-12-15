import { describe, expect, it } from 'vitest';
import { applyCommand, STALE } from '../src/team/apply';
import { CommandGate, helperRoleFor, joinCode, lockCam, lockCameraAds, newSecret, openCam, openCameraAds, parseJoinCode, signCommand, teamKeys } from '../src/team/protocol';

const bytes = (n: number, seed = 1) => Uint8Array.from({ length: n }, (_, i) => (i * 37 + seed * 11) % 256);

describe('join code', () => {
  it('round-trips and forgives case, spaces and dashes', () => {
    const secret = newSecret((n) => bytes(n));
    expect(secret).toHaveLength(10);
    const code = joinCode('K7M3PX', secret);
    expect(parseJoinCode(code)).toEqual({ liveCode: 'K7M3PX', secret });
    expect(parseJoinCode(` ${code.toLowerCase().replace('-', ' ')} `)).toEqual({ liveCode: 'K7M3PX', secret });
  });

  it('refuses a watch code alone or junk', () => {
    expect(parseJoinCode('K7M3PX')).toBeNull();
    expect(parseJoinCode('K7M3PX-ABC')).toBeNull();
    expect(parseJoinCode('K7M3PX-ABCDEFGH0O')).toBeNull();
  });

  it('gives the helper the other part', () => {
    expect(helperRoleFor('both')).toBe('score');
    expect(helperRoleFor('score')).toBe('camera');
  });
});

describe('signed commands', () => {
  const keys = teamKeys('K7M3PX', 'ABCDEFGHJK');

  it('takes a good command once', () => {
    const gate = new CommandGate(keys);
    const c = signCommand(keys, { op: 'ball', base: 12, ev: { type: 'ball', runs: 4, boundary: true } }, 'n1', 1000);
    const wire = JSON.parse(JSON.stringify(c)) as unknown;
    expect(gate.check(wire, 1500)?.op).toBe('ball');
    expect(gate.check(wire, 1600)).toBeNull();
  });

  it('refuses a wrong secret, a changed ball and an old command', () => {
    const gate = new CommandGate(keys);
    const stranger = signCommand(teamKeys('K7M3PX', 'ZZZZZZZZZZ'), { op: 'undo', base: 3 }, 'n2', 1000);
    expect(gate.check(stranger, 1000)).toBeNull();
    const c = signCommand(keys, { op: 'ball', base: 3, ev: { type: 'ball', runs: 1 } }, 'n3', 1000);
    expect(gate.check({ ...c, ev: { type: 'ball', runs: 6 } }, 1000)).toBeNull();
    expect(gate.check(signCommand(keys, { op: 'hello' }, 'n4', 1000), 1000 + 10 * 60_000)).toBeNull();
  });
});

describe('command gate shape (pass 12D)', () => {
  const keys = teamKeys('K7M3PX', 'ABCDEFGHJK');
  it('refuses a non-finite timestamp and oversized nonce/mac before signature work', () => {
    const gate = new CommandGate(keys);
    const good = signCommand(keys, { op: 'hello' }, 'n1', 1000);
    expect(gate.check({ ...good, at: Number.NaN }, 1000)).toBeNull();
    expect(gate.check({ ...good, n: 'x'.repeat(65) }, 1000)).toBeNull();
    expect(gate.check({ ...good, mac: 'abcd' }, 1000)).toBeNull();
    expect(gate.check(good, 1000)).not.toBeNull();
  });

  it('an order without a finite timestamp never opens', () => {
    const locked = lockCam(keys, { urls: ['', ''], live: false, at: Number.NaN }, bytes(24));
    expect(openCam(keys, locked)).toBeNull();
    expect(openCam(keys, 'x'.repeat(70_000))).toBeNull();
  });
});

describe('locked stream address', () => {
  const keys = teamKeys('K7M3PX', 'ABCDEFGHJK');
  const order = { urls: ['rtmp://a.rtmp.youtube.com/live2/key', ''] as [string, string], live: true, at: 5 };

  it('opens with the same secret only', () => {
    const wire = lockCam(keys, order, bytes(24, 3));
    expect(wire).not.toContain('youtube');
    expect(openCam(keys, wire)).toEqual(order);
    expect(openCam(teamKeys('K7M3PX', 'ZZZZZZZZZZ'), wire)).toBeNull();
    expect(openCam(teamKeys('AAAAAA', 'ABCDEFGHJK'), wire)).toBeNull();
    expect(openCam(keys, 'not json')).toBeNull();
  });
});

describe('owner applies helper commands', () => {
  const keys = teamKeys('K7M3PX', 'ABCDEFGHJK');
  const setup = () => {
    const log: string[] = [];
    let n = 5;
    return {
      log,
      deps: {
        count: () => n,
        record: async (ev: { type: string }) => {
          log.push(`record ${ev.type}`);
          n += 1;
          return null;
        },
        undo: async () => {
          log.push('undo');
          n -= 1;
          return null;
        },
        camera: (ask: string) => log.push(`cam ${ask}`),
        suggestSpeed: (speedKmh: number, confidence: string, at: number) => log.push(`speed ${String(speedKmh)} ${confidence} ${String(at)}`),
        announceCamera: (cameraId: string, ip: string, port: number) => log.push(`camera ${cameraId} ${ip}:${String(port)}`),
        reportAngle: (cameraId: string, angle: number, feed: string, fps?: number, kbps?: number) => log.push(`angle ${cameraId} ${String(angle)} ${feed} ${String(fps ?? '')} ${String(kbps ?? '')}`.trim()),
      },
    };
  };

  it('takes a ball made on the same score, and turns away a stale one', async () => {
    const { log, deps } = setup();
    const ok = await applyCommand(signCommand(keys, { op: 'ball', base: 5, ev: { type: 'ball', runs: 1 } }, 'a'), deps);
    expect(ok.ok).toBe(true);
    const stale = await applyCommand(signCommand(keys, { op: 'ball', base: 5, ev: { type: 'ball', runs: 1 } }, 'b'), deps);
    expect(stale).toEqual({ ok: false, why: STALE });
    expect(log).toEqual(['record ball']);
  });

  it('undoes only on the same score, and passes camera asks on', async () => {
    const { log, deps } = setup();
    expect((await applyCommand(signCommand(keys, { op: 'undo', base: 4 }, 'c'), deps)).ok).toBe(false);
    expect((await applyCommand(signCommand(keys, { op: 'undo', base: 5 }, 'd'), deps)).ok).toBe(true);
    await applyCommand(signCommand(keys, { op: 'cam', cam: 'request' }, 'e'), deps);
    expect(log).toEqual(['undo', 'cam request']);
  });

  it('says so when the match is gone', async () => {
    const { deps } = setup();
    const r = await applyCommand(signCommand(keys, { op: 'hello' }, 'f'), { ...deps, count: () => null });
    expect(r.ok).toBe(false);
  });

  it('refuses a malformed camera ask instead of treating it as stop, and answers unknown commands', async () => {
    const { log, deps } = setup();
    const badAsk = await applyCommand(signCommand(keys, { op: 'cam', cam: 'pause' as never }, 'i'), deps);
    expect(badAsk.ok).toBe(false);
    const unknown = await applyCommand(signCommand(keys, { op: 'future-op' } as never, 'j'), deps);
    expect(unknown.ok).toBe(false);
    expect(unknown.why).toContain('Update');
    expect(log).toEqual([]);
  });

  it('passes an auto-measured speed on, and turns away an implausible one', async () => {
    const { log, deps } = setup();
    const ok = await applyCommand(signCommand(keys, { op: 'speed', speedKmh: 132, confidence: 'high', at: Date.now() }, 'g'), deps);
    expect(ok.ok).toBe(true);
    expect(log).toEqual([expect.stringMatching(/^speed 132 high /)]);
    const bad = await applyCommand(signCommand(keys, { op: 'speed', speedKmh: 250, confidence: 'high', at: Date.now() }, 'h'), deps);
    expect(bad.ok).toBe(false);
  });
});

describe('paired sponsor and replay controls', () => {
  const keys = teamKeys('K7M3PX', 'ABCDEFGHJK');

  it('sends private ad labels and the active selection without exposing a file URI to the scoring phone', () => {
    const media = { id: 'ad-1', name: 'Sponsor Lahore', kind: 'video' as const, uri: 'file:///private/clip.mp4' };
    const wire = lockCameraAds(keys, { ads: [media], active: 'ad-1' }, bytes(24, 6));
    expect(wire).not.toContain(media.name);
    expect(JSON.stringify(openCam(keys, wire))).not.toContain(media.uri);
    expect(openCameraAds(keys, wire)).toEqual({ ads: [{ id: media.id, name: media.name, kind: media.kind }], active: media.id });
    expect(openCameraAds(teamKeys('K7M3PX', 'ZZZZZZZZZZ'), wire)).toBeNull();
  });

  it('preserves ad hide and replay stop without sending a new connection order', () => {
    const order = { urls: ['', ''] as [string, string], live: true, at: 10, transportAt: 6, replayAt: 7, replayStopAt: 9, adPick: { id: null, at: 10 } };
    expect(openCam(keys, lockCam(keys, order, bytes(24, 7)))).toEqual(order);
  });
});

describe('cam order shape (pass 13D)', () => {
  const keys = teamKeys('K7M3PX', 'ABCDEFGHJK');
  const bytes = (n: number, seed = 1) => new Uint8Array(Array.from({ length: n }, (_, i) => (seed + i * 7) % 256));

  it('refuses an order with no urls pair or non-boolean live', () => {
    expect(openCam(keys, lockCam(keys, { live: true, at: 5 } as never, bytes(24)))).toBeNull();
    expect(openCam(keys, lockCam(keys, { urls: ['rtmp://x'], live: true, at: 5 } as never, bytes(24)))).toBeNull();
    expect(openCam(keys, lockCam(keys, { urls: ['', ''], live: 'yes', at: 5 } as never, bytes(24)))).toBeNull();
  });

  it('drops malformed optional fields instead of passing them to the camera screen', () => {
    const wire = lockCam(keys, {
      urls: ['', ''], live: false, at: 5,
      ticker: { on: true, text: 42, pos: 'bottom' },
      graphic: 'x;drop',
      replayAt: 'now',
      adPick: { id: 'ad-1', at: 'soon' },
      angle: 3,
      cameras: [{ id: 'CAM-1', role: 'main' }, { id: 7, role: 'second' }],
      feed: { role: 'second', to: { host: '192.168.1.2', port: 99999 } },
      extra: 'nope',
    } as never, bytes(24));
    expect(openCam(keys, wire)).toEqual({
      urls: ['', ''], live: false, at: 5,
      cameras: [{ id: 'CAM-1', role: 'main' }],
      feed: { role: 'second' },
    });
  });

  it('refuses an absurd future stamp and drops empty feed hosts / camera ids (pass 14D)', () => {
    expect(openCam(keys, lockCam(keys, { urls: ['', ''], live: false, at: 9_999_999_999_999 } as never, bytes(24)))).toBeNull();
    expect(openCam(keys, lockCam(keys, { urls: ['', ''], live: false, at: -5 } as never, bytes(24)))).toBeNull();
    const wire = lockCam(keys, {
      urls: ['', ''], live: false, at: 5,
      feed: { role: 'second', to: { host: '', port: 5000 }, width: 1280.5, height: 720 },
      cameras: [
        { id: '', role: 'main' },
        { id: 'CAM-1', role: 'main' },
        { id: 'CAM-1', role: 'second' },
      ],
    } as never, bytes(24));
    expect(openCam(keys, wire)).toEqual({
      urls: ['', ''], live: false, at: 5,
      feed: { role: 'second', height: 720 },
      cameras: [{ id: 'CAM-1', role: 'main' }],
    });
  });
});
