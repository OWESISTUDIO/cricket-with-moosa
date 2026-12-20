import { beforeEach, describe, expect, it, vi } from 'vitest';

const { disk } = vi.hoisted(() => ({ disk: new Map<string, string>() }));

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: (k: string) => Promise.resolve(disk.get(k) ?? null),
    setItem: (k: string, v: string) => {
      disk.set(k, v);
      return Promise.resolve();
    },
  },
}));

beforeEach(() => {
  disk.clear();
  vi.resetModules();
});

describe('recent joins (pass 15D)', () => {
  it('one damaged or far-future row does not take the whole list down', async () => {
    const now = Date.now();
    disk.set(
      'cwm:recentJoins',
      JSON.stringify([
        { code: 'AAAAAA-ABCDEFGHJK', title: 'Good', at: now - 1000 },
        null,
        { code: 42, title: 'Bad', at: now },
        { code: 'BBBBBB-ABCDEFGHJK', title: 'Future', at: now + 365 * 24 * 3600_000 },
        { code: 'CCCCCC-ABCDEFGHJK', title: 'Old', at: now - 3 * 24 * 3600_000 },
      ]),
    );
    const { loadRecentJoins } = await import('../src/team/recent');
    // Issue 40: the 3-day-old row now survives (30-day rejoin window).
    await expect(loadRecentJoins()).resolves.toEqual([
      { code: 'AAAAAA-ABCDEFGHJK', title: 'Good', at: now - 1000 },
      { code: 'CCCCCC-ABCDEFGHJK', title: 'Old', at: now - 3 * 24 * 3600_000 },
    ]);
  });

  it('two joins remembered together both survive', async () => {
    const { loadRecentJoins, rememberJoin } = await import('../src/team/recent');
    await Promise.all([rememberJoin('AAAAAA-ABCDEFGHJK', 'One'), rememberJoin('BBBBBB-ABCDEFGHJK', 'Two')]);
    const list = await loadRecentJoins();
    expect(list.map((r) => r.code).sort()).toEqual(['AAAAAA-ABCDEFGHJK', 'BBBBBB-ABCDEFGHJK']);
  });
});

describe('recent joins normalisation (pass 16D)', () => {
  it('canonicalises codes, collapses duplicates, caps titles and the list length', async () => {
    const now = Date.now();
    disk.set(
      'cwm:recentJoins',
      JSON.stringify([
        { code: 'aaaaaaabcdefghjk', title: 'x'.repeat(500), at: now - 1000 },
        { code: 'AAAAAA-ABCDEFGHJK', title: 'Duplicate', at: now - 2000 },
        { code: 'not-a-code', title: 'Bad', at: now },
        ...['BBBBBB', 'CCCCCC', 'DDDDDD', 'EEEEEE', 'FFFFFF', 'GGGGGG'].map((c, i) => ({
          code: `${c}-ABCDEFGHJK`,
          title: c,
          at: now - 3000 - i,
        })),
      ]),
    );
    const { loadRecentJoins, rememberJoin } = await import('../src/team/recent');
    const list = await loadRecentJoins();
    expect(list).toHaveLength(5);
    expect(list[0]?.code).toBe('AAAAAA-ABCDEFGHJK');
    expect(list[0]?.title).toHaveLength(200);
    expect(new Set(list.map((r) => r.code)).size).toBe(5);
    // A dashless/lower-case rejoin replaces the same row, not a second one.
    await rememberJoin('aaaaaaabcdefghjk', 'Again');
    const after = await loadRecentJoins();
    expect(after.filter((r) => r.code === 'AAAAAA-ABCDEFGHJK')).toHaveLength(1);
    expect(after[0]?.title).toBe('Again');
  });
});
