import { beforeEach, describe, expect, it, vi } from 'vitest';

const { disk, readState } = vi.hoisted(() => ({
  disk: new Map<string, string>(),
  readState: { fail: false },
}));

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: (k: string) => (readState.fail ? Promise.reject(new Error('read failed')) : Promise.resolve(disk.get(k) ?? null)),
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

beforeEach(() => {
  disk.clear();
  readState.fail = false;
  vi.resetModules();
});

describe('remote/storage pass 17D', () => {
  it('match-setup upsert (no captain carried) does not wipe captain/keeper', async () => {
    const teams = await import('../src/team/teams');
    await teams.loadTeams();
    await teams.createTeam({ name: 'Royal XI', players: ['Moosa', 'Ali'], captain: 'Moosa', wicketKeeper: 'Ali' });
    const merged = await teams.upsertTeam({ name: 'royal xi', players: ['Moosa', 'Ali', 'Zain'] });
    expect(merged.captain).toBe('Moosa');
    expect(merged.wicketKeeper).toBe('Ali');
    // An explicitly given non-player still drops the stored captain.
    const dropped = teams.mergeTeams(merged, { name: 'Royal XI', players: ['Moosa'], captain: 'Nobody' });
    expect(dropped.captain).toBeUndefined();
    expect(dropped.wicketKeeper).toBe('Ali');
  });

  it('recording a player move before any load keeps saved links', async () => {
    disk.set('cwm:player-links', JSON.stringify([{ name: 'Ali', fromTeam: 'A', toTeam: 'B', at: 1 }]));
    const links = await import('../src/team/playerLinks');
    await links.recordPlayerMove('Zain', 'C', 'D');
    expect(links.allPlayerLinks().map((l) => l.name).sort()).toEqual(['Ali', 'Zain']);
    expect(JSON.parse(disk.get('cwm:player-links') ?? '[]')).toHaveLength(2);
  });

  it('a player move during a failing load is kept in memory, never written over the unread list, and merged on recovery', async () => {
    disk.set('cwm:player-links', JSON.stringify([{ name: 'Ali', fromTeam: 'A', toTeam: 'B', at: 1 }]));
    readState.fail = true;
    const links = await import('../src/team/playerLinks');
    await links.recordPlayerMove('Zain', 'C', 'D');
    expect(JSON.parse(disk.get('cwm:player-links') ?? '[]')).toHaveLength(1);
    readState.fail = false;
    await links.loadPlayerLinks();
    expect(links.allPlayerLinks().map((l) => l.name).sort()).toEqual(['Ali', 'Zain']);
    expect(JSON.parse(disk.get('cwm:player-links') ?? '[]')).toHaveLength(2);
  });

  it('remembering a ground during a failing read does not wipe saved grounds; concurrent remembers both survive', async () => {
    disk.set('cwm:grounds', JSON.stringify(['Old Ground']));
    readState.fail = true;
    const grounds = await import('../src/store/grounds');
    await grounds.rememberGround('New Ground');
    expect(JSON.parse(disk.get('cwm:grounds') ?? '[]')).toEqual(['Old Ground']);
    readState.fail = false;
    await Promise.all([grounds.rememberGround('New Ground'), grounds.rememberGround('Third Ground')]);
    expect(await grounds.loadGrounds()).toEqual(['Third Ground', 'New Ground', 'Old Ground']);
  });

  it('remembering a join during a failing read does not wipe saved rejoins', async () => {
    const now = Date.now();
    disk.set('cwm:recentJoins', JSON.stringify([{ code: 'AAAAAA-ABCDEFGHJK', title: 'Good', at: now - 1000 }]));
    readState.fail = true;
    const recent = await import('../src/team/recent');
    await recent.rememberJoin('BBBBBB-ABCDEFGHJK', 'Two');
    expect(JSON.parse(disk.get('cwm:recentJoins') ?? '[]')).toHaveLength(1);
  });

  it('viewer setters before load win their fields and keep the rest of the saved prefs', async () => {
    disk.set('cwm:viewer', JSON.stringify({ followCode: 'OLD123', myName: 'Moosa', followTournaments: ['CUP123'], liveAlerts: false }));
    const role = await import('../src/store/role');
    await role.setFollowTeam('NEW456', true);
    await role.loadViewerPrefs();
    expect(role.currentViewerPrefs()).toEqual({
      followCode: 'NEW456',
      myName: 'Moosa',
      followTournaments: ['CUP123'],
      liveAlerts: false,
    });
    expect(JSON.parse(disk.get('cwm:viewer') ?? '{}').followCode).toBe('NEW456');
  });

  it('a tournament logo that is a remote URL is dropped on load and on set', async () => {
    disk.set(
      'cwm:tournaments',
      JSON.stringify([
        {
          id: 'cup1',
          name: 'Cup',
          overs: 10,
          logoUrl: 'https://evil.example/logo.png',
          teams: [
            { id: 'a', name: 'A', short: 'A' },
            { id: 'b', name: 'B', short: 'B' },
          ],
          fixtures: [],
          createdAt: 1,
        },
      ]),
    );
    const tournaments = await import('../src/store/tournaments');
    await tournaments.loadTournaments();
    expect(tournaments.allTournaments()[0]?.logoUrl).toBeUndefined();
    await tournaments.setTournamentLogo('cup1', 'https://evil.example/logo.png');
    expect(tournaments.allTournaments()[0]?.logoUrl).toBeUndefined();
    await tournaments.setTournamentLogo('cup1', 'file:///logo.png');
    expect(tournaments.allTournaments()[0]?.logoUrl).toBe('file:///logo.png');
  });

  it('openCameraAds refuses an oversize payload without decrypting it', async () => {
    const { openCameraAds, teamKeys } = await import('../src/team/protocol');
    const keys = teamKeys('K7M3PX', 'ABCDEFGHJK');
    expect(openCameraAds(keys, 'x'.repeat(70_000))).toBeNull();
  });

  it('CamOrderGate holds at most four addressed orders before the camera id is known', async () => {
    const { CamOrderGate } = await import('../src/team/protocol');
    const gate = new CamOrderGate();
    for (let i = 1; i <= 10; i++) {
      gate.accept({ urls: ['', ''], live: false, at: i, forCamera: `cam-${String(i)}` });
    }
    // The oldest held orders were evicted; the newest is still released.
    expect(gate.setCameraId('cam-1')).toBeNull();
    const gate2 = new CamOrderGate();
    for (let i = 1; i <= 10; i++) {
      gate2.accept({ urls: ['', ''], live: false, at: i, forCamera: `cam-${String(i)}` });
    }
    expect(gate2.setCameraId('cam-10')?.at).toBe(10);
  });

  it('a poll snapshot with a far-future endedAt is rejected', async () => {
    const { isPollSnapshot } = await import('../src/live/sync');
    const now = Date.now();
    const base = {
      id: 'p1',
      question: 'Kaun?',
      options: ['A', 'B'],
      counts: [1, 2],
      status: 'closed' as const,
      startedAt: now - 1000,
      updatedAt: now,
    };
    expect(isPollSnapshot({ ...base, endedAt: now })).toBe(true);
    expect(isPollSnapshot({ ...base, endedAt: now + 365 * 24 * 3600_000 })).toBe(false);
    expect(isPollSnapshot({ ...base, status: 'open', startedAt: now + 365 * 24 * 3600_000, endedAt: undefined })).toBe(false);
  });

  it('concurrent first voter-id loads mint one id', async () => {
    const poll = await import('../src/live/poll');
    const [a, b] = await Promise.all([poll.loadVoterId(), poll.loadVoterId()]);
    expect(a).toBe(b);
    expect(disk.get('cwm:voter-id')).toBe(a);
  });
});
