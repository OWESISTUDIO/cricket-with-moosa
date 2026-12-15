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

beforeEach(() => {
  disk.clear();
  vi.resetModules();
});

const rules = { ballsPerOver: 6, wideRuns: 1, noBallRuns: 1, freeHit: true, lastManStands: false };

describe('remote/storage pass 21D', () => {
  it('a highlight with two long names and an old anchor does not poison the snapshot', async () => {
    const { snapshotHighlights } = await import('../src/live/highlightLinks');
    const { isSnapshot } = await import('../src/live/sync');
    const longA = 'A'.repeat(120);
    const longB = 'B'.repeat(120);
    const setup = {
      id: 'm1',
      title: 'A v B',
      overs: 10,
      battingFirst: 0 as const,
      rules,
      teams: [
        { name: 'A', short: 'A', players: [{ id: 'p1', name: longA }, { id: 'p2', name: 'Two' }] },
        { name: 'B', short: 'B', players: [{ id: 'p3', name: longB }] },
      ],
    };
    const now = Date.now();
    const events = [
      { type: 'openers', striker: 'p1', nonStriker: 'p2', bowler: 'p3' },
      { type: 'ball', runs: 6, boundary: true },
    ] as never[];
    const highlights = snapshotHighlights({
      setup: setup as never,
      events,
      times: [now, now],
      // Anchor two days before the ball: t would be > 86400.
      recordings: [{ path: 'file:///x.mp4', start: now - 2 * 24 * 3600_000 }],
      watch: ['https://youtu.be/abcdefghijk', ''],
    });
    expect(highlights).toHaveLength(1);
    expect(highlights[0]?.text.length).toBeLessThanOrEqual(200);
    expect(highlights[0]?.t).toBeUndefined();
    expect(
      isSnapshot({
        v: 1,
        setup,
        events,
        designId: 'broadcast',
        teamColours: ['#111111', '#222222'],
        updatedAt: now,
        highlights,
      }),
    ).toBe(true);
  });

  it('a snapshot with more than 5000 events (stored cap is 10000) is accepted', async () => {
    const { isSnapshot } = await import('../src/live/sync');
    const setup = {
      id: 'm1',
      title: 'A v B',
      overs: 10,
      battingFirst: 0 as const,
      rules,
      teams: [
        { name: 'A', short: 'A', players: [{ id: 'p1', name: 'Ali' }] },
        { name: 'B', short: 'B', players: [{ id: 'p2', name: 'Zain' }] },
      ],
    };
    const events = Array.from({ length: 6000 }, () => ({ type: 'swap' }));
    expect(
      isSnapshot({ v: 1, setup, events, designId: 'broadcast', teamColours: ['#111111', '#222222'], updatedAt: Date.now() }),
    ).toBe(true);
  });

  it('a series with an over-long name is refused, not saved then vanished on reload', async () => {
    const tournaments = await import('../src/store/tournaments');
    await expect(tournaments.createSeries('S'.repeat(201), 10, 'A', 'B', 3)).rejects.toThrow();
    await expect(tournaments.createSeries('Cup', 10, 'A'.repeat(201), 'B', 3)).rejects.toThrow();
    const ok = await tournaments.createSeries('Cup', 10, 'A', 'B', 3);
    expect(tournaments.isUsableTournament(ok)).toBe(true);
  });

  it('duplicate tournament ids on disk load once', async () => {
    const t = {
      id: 'cup1',
      name: 'Cup',
      overs: 10,
      teams: [
        { id: 'a', name: 'A', short: 'A' },
        { id: 'b', name: 'B', short: 'B' },
      ],
      fixtures: [],
    };
    disk.set('cwm:tournaments', JSON.stringify([t, { ...t, name: 'Cup copy' }]));
    const tournaments = await import('../src/store/tournaments');
    await tournaments.loadTournaments();
    expect(tournaments.allTournaments()).toHaveLength(1);
  });

  it('two team names differing only past 200 chars cannot both be created', async () => {
    const teams = await import('../src/team/teams');
    await teams.loadTeams();
    await teams.createTeam({ name: `${'R'.repeat(200)}one`, players: ['Ali'] });
    await expect(teams.createTeam({ name: `${'R'.repeat(200)}two`, players: ['Zain'] })).rejects.toThrow(/already exists/);
    expect(teams.allTeams()).toHaveLength(1);
  });

  it('a team page with a 200-player squad still passes its own validator', async () => {
    const { teamPageData, isTeamPage } = await import('../src/live/teamPage');
    const team = {
      id: 't1',
      name: 'Royal',
      colour: '#111111',
      players: Array.from({ length: 200 }, (_, i) => `Player ${String(i)}`),
      updatedAt: 1,
    };
    const page = teamPageData(team as never, [], [], { text: 'x'.repeat(300), when: 'y'.repeat(200) });
    expect(isTeamPage(page)).toBe(true);
  });

  it('a tournament page with over 100 live fixtures still passes its validator', async () => {
    const { tournamentPageData, isTournamentPage } = await import('../src/live/tournamentPage');
    const fixtures = Array.from({ length: 150 }, (_, i) => ({
      id: `f${String(i)}`,
      round: 1,
      home: 'a',
      away: 'b',
      matchId: `m${String(i)}`,
    }));
    const t = {
      id: 'cup1',
      name: 'Cup',
      overs: 10,
      teams: [
        { id: 'a', name: 'A', short: 'A' },
        { id: 'b', name: 'B', short: 'B' },
      ],
      fixtures,
    };
    const state = { setup: { teams: [{ name: 'A', short: 'A' }, { name: 'B', short: 'B' }] }, innings: [{ order: ['p1'], runs: 1, wickets: 0, batting: 0 }], result: undefined };
    const page = tournamentPageData(
      t as never,
      () => state as never,
      (id) => `C${id.slice(1).padStart(5, '0')}`,
      () => Date.now(),
    );
    expect(page.liveCodes.length).toBeLessThanOrEqual(100);
    expect(isTournamentPage(page)).toBe(true);
  });

  it('createMatch heals an over-long roster/title so its snapshot is accepted at once', async () => {
    const matches = await import('../src/store/matches');
    const setup = {
      id: 'm1',
      title: 'T'.repeat(300),
      overs: 10,
      battingFirst: 0 as const,
      rules,
      teams: [
        {
          name: 'A'.repeat(300),
          short: 'S'.repeat(40),
          players: Array.from({ length: 40 }, (_, i) => ({ id: `p${String(i)}`, name: 'P'.repeat(300) })),
        },
        { name: 'B', short: 'B', players: [{ id: 'q1', name: 'Zain' }] },
      ],
    };
    const m = await matches.createMatch(setup as never, { designId: 'd'.repeat(100), teamColours: ['#111111', '#222222'] });
    const { isSnapshot } = await import('../src/live/sync');
    expect(
      isSnapshot({
        v: 1,
        setup: m.setup,
        events: m.events,
        designId: m.designId,
        teamColours: m.teamColours,
        updatedAt: m.updatedAt,
      }),
    ).toBe(true);
    expect(matches.isUsable(JSON.parse(disk.get('cwm:match:m1') ?? '{}'))).toBe(true);
  });
});
