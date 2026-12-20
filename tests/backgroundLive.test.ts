import { expect, it, vi } from 'vitest';
import { minimizeLive } from '../modules/live-studio';

const bridge = vi.hoisted(() => vi.fn<() => Promise<boolean>>());
vi.mock('expo', () => ({
  requireNativeView: () => null,
  requireNativeModule: () => ({ minimizeLive: bridge }),
}));

it('reports when Android moved the live task successfully', async () => {
  bridge.mockResolvedValueOnce(true);
  expect(await minimizeLive()).toBe(true);
});

it('lets the operator stay on camera when the service is not ready', async () => {
  bridge.mockResolvedValueOnce(false);
  expect(await minimizeLive()).toBe(false);
});

it('handles an unavailable native method without leaving the camera route', async () => {
  bridge.mockRejectedValueOnce(new Error('Activity unavailable'));
  expect(await minimizeLive()).toBe(false);
});
