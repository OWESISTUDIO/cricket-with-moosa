import { expect, it, vi } from 'vitest';
import { ReplayReceipts } from '../src/team/replayReceipts';

it('lost replies do not queue duplicate replay or undo a newer hide', async () => {
  const receipts = new ReplayReceipts<string>();
  const run = vi.fn(async () => 'played');
  const first = receipts.deliver('tap1', run);
  expect(receipts.deliver('tap1', run)).toBe(first);
  await receipts.deliver('tap2', async () => 'hidden');
  await receipts.deliver('tap1',run);
  expect(run).toHaveBeenCalledTimes(1);
  await receipts.deliver('tap3',run);
  expect(run).toHaveBeenCalledTimes(2);
});
