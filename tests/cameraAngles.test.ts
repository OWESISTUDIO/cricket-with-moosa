import { describe, expect, it, vi } from 'vitest';

// In-memory AsyncStorage, same pattern as tests/autoSpeed.test.ts.
const disk = new Map<string, string>();
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: (k: string) => Promise.resolve(disk.get(k) ?? null),
    setItem: (k: string, v: string) => {
      disk.set(k, v);
      return Promise.resolve();
    },
    removeItem: (k: string) => {
      disk.delete(k);
      return Promise.resolve();
    },
  },
}));

import {
  angleLabel,
  clearLiveAngle,
  FEED_PORT,
  feedQuality,
  feedQualityLabel,
  getCameraId,
  getLiveAngle,
  isCameraId,
  isFeedTarget,
  isLanIp,
  otherAngle,
  setLiveAngle,
  TWO_CAMERAS_HELP,
  TWO_CAMERAS_SHORT,
} from '@/live/cameraAngles';
import { applyCommand } from '@/team/apply';
import { lockCam, openCam, readCameraControl, signCommand, teamKeys, type CamOrder } from '@/team/protocol';

describe('feed quality', () => {
  it('is good when frames arrive fast with no big gap', () => {
    expect(feedQuality(30, 33)).toBe('good');
    expect(feedQuality(10, 100)).toBe('good');
  });

  it('is weak when frames are slow or the gap grows', () => {
    expect(feedQuality(5, 100)).toBe('weak');
    expect(feedQuality(25, 800)).toBe('weak');
  });

  it('is lost when nothing arrives, or the gap is past the fallback', () => {
    expect(feedQuality(0, 0)).toBe('lost');
    expect(feedQuality(30, 1500)).toBe('lost');
    expect(feedQuality(30, 5000)).toBe('lost');
  });

  it('has a label for every quality', () => {
    expect(feedQualityLabel.good).toBe('Good');
    expect(feedQualityLabel.weak).toBe('Weak');
    expect(feedQualityLabel.lost).toBe('Lost');
    expect(feedQualityLabel.off).toBe('Off');
  });
});

describe('camera ids and LAN addresses', () => {
  it('accepts only CAM-XXXXXX ids', () => {
    expect(isCameraId('CAM-AB12CD')).toBe(true);
    expect(isCameraId('CAM-abc123')).toBe(false);
    expect(isCameraId('CAM-AB12C')).toBe(false);
    expect(isCameraId('XYZ')).toBe(false);
    expect(isCameraId(null)).toBe(false);
  });

  it('keeps one stable camera id per phone', async () => {
    disk.clear();
    const first = await getCameraId();
    expect(isCameraId(first)).toBe(true);
    expect(await getCameraId()).toBe(first);
    expect(disk.get('cwm:camera-id')).toBe(first);
  });

  it('accepts only site-local LAN addresses — never a mobile-data or public one', () => {
    expect(isLanIp('192.168.1.20')).toBe(true);
    expect(isLanIp('10.0.0.5')).toBe(true);
    expect(isLanIp('172.16.0.1')).toBe(true);
    expect(isLanIp('172.31.255.255')).toBe(true);
    expect(isLanIp('172.32.0.1')).toBe(false);
    expect(isLanIp('8.8.8.8')).toBe(false);
    expect(isLanIp('100.64.1.2')).toBe(false);
    expect(isLanIp('192.168.1.300')).toBe(false);
    expect(isLanIp('localhost')).toBe(false);
    expect(isLanIp('')).toBe(false);
  });

  it('accepts only a LAN host with a real port as a feed target', () => {
    expect(isFeedTarget({ host: '192.168.1.5', port: FEED_PORT })).toBe(true);
    expect(isFeedTarget({ host: '8.8.8.8', port: FEED_PORT })).toBe(false);
    expect(isFeedTarget({ host: '192.168.1.5', port: 0 })).toBe(false);
    expect(isFeedTarget({ host: '192.168.1.5', port: 70000 })).toBe(false);
    expect(isFeedTarget(null)).toBe(false);
  });
});

describe('angles', () => {
  it('flips between the two angles and labels them', () => {
    expect(otherAngle(1)).toBe(2);
    expect(otherAngle(2)).toBe(1);
    expect(angleLabel(1)).toBe('Camera 1');
    expect(angleLabel(2)).toBe('Camera 2');
  });

  it('keeps the live angle per match in memory', () => {
    setLiveAngle('m1', 2);
    expect(getLiveAngle('m1')).toBe(2);
    clearLiveAngle('m1');
    expect(getLiveAngle('m1')).toBeUndefined();
  });

  it('says the same-network and range facts in the help text', () => {
    expect(TWO_CAMERAS_SHORT).toContain('same WiFi or hotspot');
    expect(TWO_CAMERAS_SHORT).toContain('different networks');
    expect(TWO_CAMERAS_HELP).toContain('20–30 m');
    expect(TWO_CAMERAS_HELP).toContain('falls back to Camera 1');
  });
});

describe('two-camera orders and controls', () => {
  const keys = teamKeys('K7M3PX', 'ABCDEFGHJK');
  const bytes = (n: number, seed: number) => new Uint8Array(Array.from({ length: n }, (_, i) => (seed + i * 7) % 256));

  it('locks and opens an order carrying forCamera, feed, angle and cameras', () => {
    const order: CamOrder = {
      urls: ['rtmp://example/live2/secret-key', ''],
      live: false,
      at: Date.now(),
      forCamera: 'CAM-EF34GH',
      feed: { role: 'second', to: { host: '192.168.1.20', port: FEED_PORT } },
      angle: 2,
      cameras: [
        { id: 'CAM-AB12CD', role: 'main' },
        { id: 'CAM-EF34GH', role: 'second' },
      ],
    };
    const wire = lockCam(keys, order, bytes(24, 3));
    expect(openCam(keys, wire)).toEqual(order);
    expect(openCam(teamKeys('K7M3PX', 'ZZZZZZZZZZ'), wire)).toBeNull();
  });

  it('reads an angle switch from a control first', () => {
    expect(readCameraControl({ angle: 2 }, Date.now())).toEqual({ angle: 2 });
    expect(readCameraControl({ angle: 1 }, Date.now())).toEqual({ angle: 1 });
    expect(readCameraControl({ angle: 3 } as never, Date.now())).toBeNull();
  });
});

describe('owner applies two-camera commands', () => {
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
        reportAngle: (cameraId: string, angle: number, feed: string, fps?: number, kbps?: number) =>
          log.push(`angle ${cameraId} ${String(angle)} ${feed} ${String(fps ?? '')} ${String(kbps ?? '')}`.trim()),
      },
    };
  };

  it('takes a camera announcing itself on the LAN', async () => {
    const { log, deps } = setup();
    const ok = await applyCommand(signCommand(keys, { op: 'cam-announce', cameraId: 'CAM-AB12CD', ip: '192.168.1.20', port: FEED_PORT }, 'a'), deps);
    expect(ok.ok).toBe(true);
    expect(log).toEqual([`camera CAM-AB12CD 192.168.1.20:${String(FEED_PORT)}`]);
  });

  it('turns away an announce from a public or mobile-data address', async () => {
    const { log, deps } = setup();
    const badIp = await applyCommand(signCommand(keys, { op: 'cam-announce', cameraId: 'CAM-AB12CD', ip: '8.8.8.8', port: FEED_PORT }, 'b'), deps);
    expect(badIp.ok).toBe(false);
    const badId = await applyCommand(signCommand(keys, { op: 'cam-announce', cameraId: 'XYZ', ip: '192.168.1.20', port: FEED_PORT }, 'c'), deps);
    expect(badId.ok).toBe(false);
    expect(log).toEqual([]);
  });

  it('takes an angle report from the main camera, and turns away a bad one', async () => {
    const { log, deps } = setup();
    const ok = await applyCommand(signCommand(keys, { op: 'angle', cameraId: 'CAM-AB12CD', angle: 2, feed: 'connected', fps: 28, kbps: 3200 }, 'd'), deps);
    expect(ok.ok).toBe(true);
    expect(log).toEqual(['angle CAM-AB12CD 2 connected 28 3200']);
    const badAngle = await applyCommand(signCommand(keys, { op: 'angle', cameraId: 'CAM-AB12CD', angle: 3 as never, feed: 'connected' }, 'e'), deps);
    expect(badAngle.ok).toBe(false);
    const badFps = await applyCommand(signCommand(keys, { op: 'angle', cameraId: 'CAM-AB12CD', angle: 2, feed: 'connected', fps: 120 }, 'f'), deps);
    expect(badFps.ok).toBe(false);
    expect(log).toEqual(['angle CAM-AB12CD 2 connected 28 3200']);
  });
});
