import { beforeEach, describe, expect, it, vi } from 'vitest';

const { disk } = vi.hoisted(() => ({ disk: new Map<string, string>() }));

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: (k: string) => Promise.resolve(disk.get(k) ?? null),
    setItem: (k: string, v: string) => { disk.set(k, v); return Promise.resolve(); },
    getAllKeys: () => Promise.resolve([...disk.keys()]),
    multiGet: (keys: string[]) => Promise.resolve(keys.map((k) => [k, disk.get(k) ?? null])),
    removeItem: (k: string) => { disk.delete(k); return Promise.resolve(); },
  },
}));
vi.mock('react-native', () => ({ Platform: { OS: 'web' } }));
vi.mock('expo-crypto', () => ({ getRandomBytes: (n: number) => new Uint8Array(n).fill(7) }));
vi.mock('expo-application', () => ({ getAndroidId: () => '' }));
vi.mock('expo-secure-store', () => ({
  getItemAsync: () => Promise.resolve(null),
  setItemAsync: () => Promise.resolve(),
}));
vi.mock('expo-file-system', () => ({
  Directory: class { uri = 'file:///doc/broadcast-ads'; create(): void {} },
  File: class {
    uri = '';
    constructor(...args: unknown[]) { this.uri = typeof args[0] === 'string' ? args[0] : `file:///doc/broadcast-ads/${String(args[1])}`; }
    copy(): void {}
    delete(): void {}
  },
  Paths: { document: {} },
}));
vi.mock('expo-image-picker', () => ({
  requestMediaLibraryPermissionsAsync: () => Promise.resolve({ granted: true }),
  launchImageLibraryAsync: () => Promise.resolve({ canceled: true, assets: [] }),
}));
vi.mock('../src/team/logoBgClean', () => ({
  cleanLogoBackground: () => Promise.resolve(''),
  cleanedNameFor: () => 'logo-x-clean.png',
}));

beforeEach(() => {
  disk.clear();
  vi.resetModules();
  vi.unstubAllGlobals();
});

// Canonical-identity variants beyond padding/case (pass 33): fullwidth forms,
// zero-width/BOM/NBSP inside an identity, NFD-vs-NFC names, separator and
// percent-encoding variants. The same identity typed/stored another way must
// land on the same code, key, topic, row and dedupe slot.
const FW = 'ＡＢＣ２３４'; // fullwidth ABC234
const FW_SECRET = 'ＡＢＣＤＥＦＧＨＪＫ';
const ZW = 'ABC\u200B234';
const NBSP = 'ABC\u00A0234';
const NFC = 'José Khan';
const NFD = 'Jose\u0301 Khan';

const rules = { ballsPerOver: 6, wideRuns: 1, noBallRuns: 1, freeHit: true, lastManStands: false };
const setup = {
  id: 'm1', title: 'A v B', overs: 10, battingFirst: 0 as const, rules,
  teams: [
    { name: 'Alpha Aces', short: 'AA', players: [{ id: 'p1', name: 'Ali' }] },
    { name: 'Bravo', short: 'BR', players: [{ id: 'p2', name: 'Zain' }] },
  ],
};

describe('remote/storage pass 34D', () => {
  it('protocol: fullwidth/ZW/NBSP join identity derives the same keys and topics', async () => {
    const protocol = await import('../src/team/protocol');
    expect(protocol.parseJoinCode(`${FW}－${FW_SECRET}`))
      .toEqual({ liveCode: 'ABC234', secret: 'ABCDEFGHJK' });
    expect(protocol.parseJoinCode(`ABC\u200B234 ABCDEFGHJK`))
      .toEqual({ liveCode: 'ABC234', secret: 'ABCDEFGHJK' });
    expect(protocol.joinCode(FW, FW_SECRET)).toBe('ABC234-ABCDEFGHJK');
    expect(protocol.joinCode(ZW, 'ABCD\uFEFFEFGHJK')).toBe('ABC234-ABCDEFGHJK');
    const plain = protocol.teamKeys('ABC234', 'ABCDEFGHJK');
    const variant = protocol.teamKeys(NBSP, FW_SECRET);
    expect([...variant.mac]).toEqual([...plain.mac]);
    expect(protocol.topics(FW)).toEqual(protocol.topics('ABC234'));
    expect(protocol.topics(ZW).cmd).toBe('cricketwithmoosa/v1/ABC234/cmd');
    const { joinTarget } = await import('../src/team/joinTarget');
    expect(joinTarget(`https://x/remote/${FW}_${FW_SECRET}`)).toBe('/remote/ABC234-ABCDEFGHJK');
    expect(joinTarget('https://x/remote/ABC234%2DABCDEFGHJK')).toBe('/remote/ABC234-ABCDEFGHJK');
    expect(joinTarget('ABC234_ABCDEFGHJK')).toBe('/remote/ABC234-ABCDEFGHJK');
    const { keysFor } = await import('../src/team/link');
    expect(keysFor(FW, FW_SECRET)).toBe(keysFor('ABC234', 'ABCDEFGHJK'));
  });

  it('sync/poll/pages: variant codes heal to one topic, card and vote', async () => {
    const sync = await import('../src/live/sync');
    const card = {
      v: 1, code: FW, title: 'A v B', score: 'AA 1/0', overs: 10, updatedAt: Date.now(),
      teams: [
        { name: NFC, short: 'AA', colour: '#111' },
        { name: 'Bravo', short: 'BR', colour: '#222' },
      ],
      watch: ['https://ｙｏｕｔｕ．ｂｅ/abc123', ''],
    };
    expect(sync.isCard(card)).toBe(true);
    expect(sync.cleanPublicCard(card as never).code).toBe('ABC234');
    expect(sync.cleanPublicCard(card as never).watch?.[0]).toContain('youtu.be');
    // NFD twin of the same team name is a duplicate, not a second team.
    expect(sync.isCard({ ...card, code: 'ABC234', teams: [{ name: NFC, short: 'AA', colour: '#111' }, { name: NFD, short: 'BR', colour: '#222' }] })).toBe(false);
    const snap = {
      v: 1, updatedAt: Date.now(), designId: 'stadium', teamColours: ['#111', '#222'],
      helper: 'ｓｃｏｒｅ', setup, events: [{ type: 'ｂａｌｌ', runs: 1 }],
    };
    expect(sync.isSnapshot(snap)).toBe(true);
    expect(sync.cleanLiveSnapshot(snap as never).helper).toBe('score');
    expect(sync.cleanLiveSnapshot(snap as never).events[0]).toMatchObject({ type: 'ball' });

    const poll = await import('../src/live/poll');
    expect(poll.pollVoteTopic(FW)).toBe('cricketwithmoosa/v1/ABC234/poll-votes');
    expect(poll.isPollVote(
      { v: 1, code: ZW, pollId: 'p1', voter: 'v1', option: 0, at: Date.now() }, 'ABC234',
    )).toBe(true);
    await poll.saveMyVote(FW, 'ｐｏｌｌ１', 1);
    expect(await poll.loadMyVote('ABC234', 'poll1')).toBe(1);
    disk.set('cwm:voter-id', 'ｖｏｔｅｒ-１');
    expect(await poll.loadVoterId()).toBe('voter-1');

    const teamPage = await import('../src/live/teamPage');
    expect(teamPage.teamTopic(FW)).toBe('cricketwithmoosa/v1/team/ABC234');
    expect(teamPage.teamCodeFor({ id: 't1', name: NFD })).toBe(teamPage.teamCodeFor({ id: 't1', name: NFC }));
    const tp = await import('../src/live/tournamentPage');
    expect(tp.tournamentTopic(ZW)).toBe('cricketwithmoosa/v1/tournaments/ABC234');
    expect(tp.tournamentCodeFor({ id: 'c1', name: NFD })).toBe(tp.tournamentCodeFor({ id: 'c1', name: NFC }));
    const { liveUrl, overlayUrl } = await import('../src/live/links');
    expect(liveUrl(FW)).toContain('/live/ABC234');
    expect(overlayUrl(NBSP)).toContain('/overlay/ABC234');
    const { uniqueNames } = await import('../src/live/inputLimits');
    expect(uniqueNames([NFC, NFD])).toBe(false);
    expect(uniqueNames(['Ａｌｉ', 'Ali'])).toBe(false);
  });

  it('matches/storage: variant ids, secret and storage keys heal to one row', async () => {
    disk.set('cwm:match:ｍ１', JSON.stringify({
      setup, events: [], liveCode: FW, designId: 'stadium',
      teamColours: ['#111', '#222'], createdAt: 1, updatedAt: 1,
      team: { secret: FW_SECRET, ownerRole: 'ｂｏｔｈ' },
      recordings: [{ path: 'file:///x.mp4', start: 1, end: 2, kind: 'ｃｌｅａｎ' }],
    }));
    disk.set('cwm:matches', JSON.stringify(['ｍ１', 'm1']));
    const matches = await import('../src/store/matches');
    await matches.loadMatches();
    expect(matches.allMatches()).toHaveLength(1);
    expect(matches.getMatch('ｍ１')?.setup.id).toBe('m1');
    expect(matches.getMatch('m\u200B1')?.liveCode).toBe('ABC234');
    expect(matches.getMatch('m1')?.team).toEqual({ secret: 'ABCDEFGHJK', ownerRole: 'both' });
    expect(matches.getMatch('m1')?.recordings?.[0]?.kind).toBe('clean');
    expect(disk.has('cwm:match:ｍ１')).toBe(false);
    expect(disk.has('cwm:match:m1')).toBe(true);
    const imported = await matches.importStoredMatches([{
      ...matches.getMatch('m1'), setup: { ...setup, id: 'ｍ１', title: 'Overwrite attempt' },
    } as never]);
    expect(imported).toBe(0);
    await matches.deleteMatch('ｍ１');
    expect(matches.getMatch('m1')).toBeUndefined();
  });

  it('teams/tournaments/ads/voice/role: NFD and fullwidth identity dedupes', async () => {
    const teams = await import('../src/team/teams');
    expect(teams.teamKey(NFD)).toBe(teams.teamKey(NFC));
    expect(teams.cleanPlayers([NFC, NFD, 'Ａｌｉ', 'Ali'])).toEqual([NFC, 'Ali']);

    disk.set('cwm:teams', JSON.stringify([
      { id: 'ｔｍ１', name: NFC, colour: '#111', players: [NFD], updatedAt: 1 },
    ]));
    await teams.loadTeams();
    expect(teams.getTeam('tm1')?.id).toBe('tm1');
    await teams.deleteTeam('ｔｍ１');
    expect(teams.allTeams()).toEqual([]);

    const tournaments = await import('../src/store/tournaments');
    const added = await tournaments.importStoredTournaments([{
      id: 'ｔ１', name: 'Cup', overs: 10, createdAt: 1, kind: 'ｌｅａｇｕｅ', format: 'ｇｒｏｕｐｓ',
      teams: [
        { id: 'ａ', name: 'Alpha', short: 'AL' },
        { id: 'b', name: 'Bravo', short: 'BR' },
      ],
      fixtures: [{ id: 'ｆ１', round: 1, home: 'ａ', away: 'b', stage: 'ｓｅｍｉ' }],
    } as never]);
    expect(added).toBe(1);
    expect(tournaments.allTournaments()[0]).toMatchObject({ id: 't1', kind: 'league', format: 'groups' });
    expect(tournaments.allTournaments()[0]?.fixtures[0]).toMatchObject({ id: 'f1', home: 'a', stage: 'semi' });
    await tournaments.deleteTournament('ｔ１');
    expect(tournaments.allTournaments()).toEqual([]);

    disk.set('cwm:broadcast-ads', JSON.stringify({
      tickerPos: 'ｔｏｐ', sponsorBugCorner: 'ｔｌ', sponsorBugAdId: 'ａ１',
      ads: [{ id: 'a1', name: 'Sponsor', kind: 'ｉｍａｇｅ', uri: 'file:///doc/broadcast-ads/a1.png' }],
    }));
    const ads = await import('../src/store/broadcastAds');
    await ads.loadBroadcastAds();
    expect(ads.getBroadcastAds().tickerPos).toBe('top');
    expect(ads.getBroadcastAds().sponsorBugAdId).toBe('a1');
    ads.removeBroadcastAd('ａ１');
    expect(ads.getBroadcastAds().ads).toEqual([]);

    const voice = await import('../src/store/voiceClips');
    expect(voice.nameKey(NFD)).toBe(voice.nameKey(NFC));

    disk.set('cwm:role', 'ｖｉｅｗｅｒ');
    const role = await import('../src/store/role');
    await role.loadRole();
    expect(role.currentRole()).toBe('viewer');

    const backup = await import('../src/store/backup');
    const result = await backup.importBackup(JSON.stringify({
      kind: 'ｃｒｉｃｋｅｔ-ｗｉｔｈ-ｍｏｏｓａ-ｂａｃｋｕｐ', v: 1, exportedAt: 1, matches: [], tournaments: [],
    }));
    expect(result.importedMatches).toBe(0);
  });

  it('camera/pro/recent/storage paths: variant identity is one device, one file', async () => {
    const angles = await import('../src/live/cameraAngles');
    disk.set('cwm:camera-id', 'ｃａｍ-ｘｙ３４ｚｗ');
    expect(await angles.getCameraId()).toBe('CAM-XY34ZW');
    angles.setLiveAngle('ｍ１', 2);
    expect(angles.getLiveAngle('m1')).toBe(2);
    angles.clearLiveAngle('ｍ１');
    expect(angles.getLiveAngle('m1')).toBeUndefined();

    const { isDeviceRevoked } = await import('../src/pro/config');
    expect(isDeviceRevoked('ａｂｃ２３４', { revoked: ['ABC234'] } as never)).toBe(true);
    expect(isDeviceRevoked('ABC234', { revoked: ['ａｂｃ２３４'] } as never)).toBe(true);

    const recent = await import('../src/team/recent');
    await recent.rememberJoin(`${FW}-${FW_SECRET}`, NFD);
    const joins = await recent.loadRecentJoins();
    expect(joins[0]?.code).toBe('ABC234-ABCDEFGHJK');
    expect(joins[0]?.title).toBe(NFC);

    const storage = await import('../src/engine/storage');
    expect(storage.finishingPiecePaths(
      [{ path: 'file:///data/my%20match.mp4', start: 1, end: 2 }], ['file:///data/my match.mp4'],
    )).toEqual(['/data/my match.mp4']); // plain-ised in 43B
    expect(storage.isJoinedVideoFor('ｃｗｍ-full-m1-1-2-abc.mp4', 'm1')).toBe(true);
    expect(storage.plainPath('file:///data/my%20match.mp4')).toBe('/data/my match.mp4');
  });
});
