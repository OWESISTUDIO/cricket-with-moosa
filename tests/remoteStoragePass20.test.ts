import { beforeEach, describe, expect, it, vi } from 'vitest';

const { disk } = vi.hoisted(() => ({ disk: new Map<string, string>() }));

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: (k: string) => Promise.resolve(disk.get(k) ?? null),
    setItem: (k: string, v: string) => {
      disk.set(k, v);
      return Promise.resolve();
    },
    getAllKeys: () => Promise.resolve([...disk.keys()]),
    multiGet: (keys: string[]) => Promise.resolve(keys.map((k) => [k, disk.get(k) ?? null])),
    removeItem: (k: string) => {
      disk.delete(k);
      return Promise.resolve();
    },
  },
}));

vi.mock('react-native', () => ({ Platform: { OS: 'web' } }));
vi.mock('expo-file-system', () => ({
  Directory: class {
    uri = 'file:///doc/broadcast-ads';
    create(): void {}
  },
  File: class {
    uri = '';
    copy(): void {}
    delete(): void {}
  },
  Paths: { document: {} },
}));

beforeEach(() => {
  disk.clear();
  vi.resetModules();
});

const setup = {
  id: 'm1',
  title: 'A v B',
  overs: 10,
  battingFirst: 0 as const,
  rules: { ballsPerOver: 6, wideRuns: 1, noBallRuns: 1, freeHit: true, lastManStands: false },
  teams: [
    { name: 'A', short: 'A', players: [{ id: 'p1', name: 'Ali' }] },
    { name: 'B', short: 'B', players: [{ id: 'p2', name: 'Zain' }] },
  ],
};

describe('remote/storage pass 20D', () => {
  it('a stored match that passes isUsable publishes a snapshot viewers accept', async () => {
    const future = Date.now() + 365 * 24 * 3600_000;
    const match = {
      setup: {
        ...setup,
        title: 'T'.repeat(300),
        overs: 10.5,
        teams: [
          {
            name: 'A'.repeat(300),
            short: 'S'.repeat(40),
            players: [
              { id: 'p1', name: 'P'.repeat(300) },
              { id: 'p1', name: 'Duplicate' },
            ],
          },
          { name: 'B', short: 'B', players: [] },
        ],
      },
      events: [{ type: 'ball', runs: 1 }],
      times: [future],
      liveCode: 'bad/code!',
      designId: 'broadcast',
      teamColours: ['#'.repeat(60), '#222222'],
      createdAt: future,
      updatedAt: future,
      startedAt: future,
      scheduledDay: 9_999_999_999_999,
      venue: 'V'.repeat(150),
    };
    disk.set('cwm:match:m1', JSON.stringify(match));
    const matches = await import('../src/store/matches');
    await matches.loadMatches();
    const loaded = matches.getMatch('m1');
    expect(loaded).toBeDefined();
    expect(loaded?.liveCode).toMatch(/^[A-Z0-9]{6}$/);
    const { isSnapshot } = await import('../src/live/sync');
    expect(
      isSnapshot({
        v: 1,
        setup: loaded?.setup,
        events: loaded?.events,
        designId: loaded?.designId,
        teamColours: loaded?.teamColours,
        updatedAt: loaded?.updatedAt,
        lastScoringAt: loaded ? matches.lastScoringAtOf(loaded) : 0,
        ...(loaded?.venue ? { venue: loaded.venue } : {}),
        ...(loaded?.scheduledDay != null ? { scheduledDay: loaded.scheduledDay } : {}),
      }),
    ).toBe(true);
    // The healed record is persisted, so the live code does not change
    // again on the next launch.
    const onDisk = JSON.parse(disk.get('cwm:match:m1') ?? '{}') as { liveCode?: string };
    expect(onDisk.liveCode).toBe(loaded?.liveCode);
  });

  it('broadcast ads stored as JSON null recover instead of blocking saves forever', async () => {
    disk.set('cwm:broadcast-ads', 'null');
    const ads = await import('../src/store/broadcastAds');
    await ads.loadBroadcastAds();
    ads.setTicker({ tickerText: 'Final today' });
    await vi.waitFor(() => {
      const saved = JSON.parse(disk.get('cwm:broadcast-ads') ?? '{}') as { tickerText?: string };
      expect(saved.tickerText).toBe('Final today');
    });
  });

  it('a backup carries no live-session state, on export or on import', async () => {
    const live = {
      setup,
      events: [],
      liveCode: 'ABCDEF',
      designId: 'broadcast',
      teamColours: ['#111111', '#222222'],
      createdAt: 1,
      updatedAt: 1,
      watch: ['https://youtu.be/oldlive', ''],
      liveSession: { yt: { id: 'yt-live-id', url: 'rtmp://x/key', watchUrl: 'https://youtu.be/oldlive', liveChatId: 'chat1' } },
      poll: { id: 'poll1', question: 'Kaun?', options: ['A', 'B'], counts: [1, 2], status: 'open', startedAt: 1, updatedAt: 1 },
    };
    disk.set('cwm:match:m1', JSON.stringify(live));
    const matches = await import('../src/store/matches');
    await matches.loadMatches();
    const backup = await import('../src/store/backup');
    const text = backup.exportBackup();
    expect(text).not.toContain('yt-live-id');
    expect(text).not.toContain('oldlive');
    const exported = (JSON.parse(text) as { matches: Record<string, unknown>[] }).matches[0];
    expect(exported).not.toHaveProperty('liveSession');
    expect(exported).not.toHaveProperty('watch');
    expect(exported).not.toHaveProperty('poll');

    // A legacy/edited backup still carrying them must not restore them.
    disk.clear();
    vi.resetModules();
    const freshMatches = await import('../src/store/matches');
    await freshMatches.loadMatches();
    const freshBackup = await import('../src/store/backup');
    const legacy = JSON.stringify({
      kind: 'cricket-with-moosa-backup',
      v: 1,
      exportedAt: 1,
      matches: [live],
      tournaments: [],
    });
    await freshBackup.importBackup(legacy);
    const restored = freshMatches.getMatch('m1');
    expect(restored?.liveSession).toBeUndefined();
    expect(restored?.watch).toBeUndefined();
    expect(restored?.poll).toBeUndefined();
  });
});
