import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_CAMERA_ZOOM,
  loadCameraZoom,
  mergeCameraZoom,
  sanitizeCameraZoom,
  sanitizeZoomValue,
  saveCameraZoom,
  withCameraZoom,
} from '@/camera/zoom';

// In-memory AsyncStorage, same pattern as tests/cameraGrade.test.ts (vi.mock
// is hoisted by vitest, so the imports above still get the mock).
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

describe('zoom values', () => {
  it('keeps a real pinch level, including below 1× for an ultrawide', () => {
    expect(sanitizeZoomValue(1)).toBe(1);
    expect(sanitizeZoomValue(2.5)).toBe(2.5);
    expect(sanitizeZoomValue(0.6)).toBe(0.6);
  });

  it('clamps extremes and rounds float noise away', () => {
    expect(sanitizeZoomValue(0)).toBe(0.1);
    expect(sanitizeZoomValue(-3)).toBe(0.1);
    expect(sanitizeZoomValue(500)).toBe(100);
    expect(sanitizeZoomValue(2.4999999)).toBe(2.5);
  });

  it('reads non-numbers as 1×', () => {
    expect(sanitizeZoomValue('2')).toBe(1);
    expect(sanitizeZoomValue(null)).toBe(1);
    expect(sanitizeZoomValue(undefined)).toBe(1);
    expect(sanitizeZoomValue(Number.NaN)).toBe(1);
    expect(sanitizeZoomValue(Number.POSITIVE_INFINITY)).toBe(1);
  });

  it('sanitizes any stored shape into the back/front pair', () => {
    expect(sanitizeCameraZoom(null)).toEqual(DEFAULT_CAMERA_ZOOM);
    expect(sanitizeCameraZoom('junk')).toEqual(DEFAULT_CAMERA_ZOOM);
    expect(sanitizeCameraZoom({ back: 3 })).toEqual({ back: 3, front: 1 });
    expect(sanitizeCameraZoom({ back: 'wide', front: 1.8, extra: 9 })).toEqual({ back: 1, front: 1.8 });
  });
});

describe('per-camera zoom', () => {
  it('changes only the pinched camera, never the other one', () => {
    const zoom = withCameraZoom({ back: 3, front: 1.5 }, 'front', 2);
    expect(zoom).toEqual({ back: 3, front: 2 });
    expect(withCameraZoom(zoom, 'back', 0.6)).toEqual({ back: 0.6, front: 2 });
  });

  it('returns the same object when nothing changes', () => {
    const zoom = { back: 3, front: 1.5 };
    expect(withCameraZoom(zoom, 'back', 3)).toBe(zoom);
    expect(withCameraZoom(zoom, 'front', 1.5000001)).toBe(zoom);
  });

  it('a pinch before the stored zoom loads wins for that camera only', () => {
    expect(mergeCameraZoom({ back: 3, front: 1.5 }, { front: 2 })).toEqual({ back: 3, front: 2 });
    expect(mergeCameraZoom({ back: 3, front: 1.5 }, {})).toEqual({ back: 3, front: 1.5 });
  });
});

describe('zoom persistence', () => {
  it('round-trips per match, front and back separately', async () => {
    disk.clear();
    await saveCameraZoom('match-1', { back: 3.2, front: 1.4 });
    await expect(loadCameraZoom('match-1')).resolves.toEqual({ back: 3.2, front: 1.4 });
  });

  it('a different match starts at 1× on both cameras', async () => {
    disk.clear();
    await saveCameraZoom('match-1', { back: 3.2, front: 1.4 });
    await expect(loadCameraZoom('match-2')).resolves.toEqual(DEFAULT_CAMERA_ZOOM);
  });

  it('saves the sanitized pair, not the raw input', async () => {
    disk.clear();
    await saveCameraZoom('match-1', { back: 500, front: Number.NaN });
    await expect(loadCameraZoom('match-1')).resolves.toEqual({ back: 100, front: 1 });
  });

  it('reads a corrupt stored value back as 1×', async () => {
    disk.clear();
    disk.set('cwm:cameraZoom:match-1', '{not json');
    await expect(loadCameraZoom('match-1')).resolves.toEqual(DEFAULT_CAMERA_ZOOM);
    disk.set('cwm:cameraZoom:match-1', JSON.stringify({ back: 'wide' }));
    await expect(loadCameraZoom('match-1')).resolves.toEqual(DEFAULT_CAMERA_ZOOM);
  });
});
