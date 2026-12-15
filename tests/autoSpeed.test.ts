import { describe, expect, it, vi } from 'vitest';

// In-memory AsyncStorage, same pattern as tests/broadcastAds.test.ts.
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
  clearAutoSpeed,
  getAutoSpeedState,
  isAutoSpeedEnabled,
  loadAutoSpeedSetting,
  noteAutoSpeedFailed,
  setAutoSpeedEnabled,
  setAutoSpeedMeasuring,
  suggestAutoSpeed,
} from '@/live/autoSpeed';

describe('auto speed setting', () => {
  it('is ON by default, stays on when nothing is stored, and persists off', async () => {
    disk.clear();
    expect(isAutoSpeedEnabled()).toBe(true);
    await loadAutoSpeedSetting();
    expect(isAutoSpeedEnabled()).toBe(true);
    await setAutoSpeedEnabled(false);
    expect(isAutoSpeedEnabled()).toBe(false);
    expect(disk.get('cwm:auto-speed')).toBe('off');
    await setAutoSpeedEnabled(true);
    expect(disk.get('cwm:auto-speed')).toBe('on');
  });
});

describe('auto speed suggestion', () => {
  it('moves through measuring, measured and cleared', () => {
    clearAutoSpeed();
    expect(getAutoSpeedState().status).toBe('idle');
    setAutoSpeedMeasuring();
    expect(getAutoSpeedState().status).toBe('measuring');
    const at = Date.now();
    suggestAutoSpeed(132, 'high', at);
    expect(getAutoSpeedState()).toEqual({ status: 'measured', speedKmh: 132, confidence: 'high', at });
    clearAutoSpeed();
    expect(getAutoSpeedState().status).toBe('idle');
  });

  it('records a failure with its reason', () => {
    noteAutoSpeedFailed('no-motion');
    expect(getAutoSpeedState()).toEqual({ status: 'failed', reason: 'no-motion', at: expect.any(Number) });
    clearAutoSpeed();
  });
});
