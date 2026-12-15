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


const rules = { ballsPerOver: 6, wideRuns: 1, noBallRuns: 1, freeHit: true, lastManStands: false };
const setup = {
  id: 'm1', title: 'A v B', overs: 10, battingFirst: 0 as const, rules,
  teams: [
    { name: 'Alpha Aces', short: 'AA', players: [{ id: 'p1', name: 'Ali' }] },
    { name: 'Bravo', short: 'BR', players: [{ id: 'p2', name: 'Zain' }] },
  ],
};


describe('remote/storage pass 33D', () => {
  it('protocol: padded nonce/graphic/ticker, cased enums and mac hex heal', async () => {
    const protocol = await import('../src/team/protocol');
    const keys = protocol.teamKeys('ABC234', 'ABCDEFGHJK');
    const cmd = protocol.signCommand(keys, { op: 'hello' }, ' abc123 ', 1000);
    expect(cmd.n).toBe('abc123');
    const gate = new protocol.CommandGate(keys);
    const wire = { ...cmd, n: ' abc123 ', mac: cmd.mac.toUpperCase() };
    // Re-sign over the padded nonce, as a padded build would send it.
    const padded = protocol.signCommand(keys, { op: 'hello' }, 'abc123', 1000);
    expect(gate.check({ ...padded, mac: padded.mac.toUpperCase() }, 1000)?.n).toBe('abc123');
    expect(gate.check(padded, 1000)).toBeNull();
    void wire;
    const ack = protocol.signAck(keys, { n: ' abc123 ', ok: true, why: '  done ' });
    expect(protocol.verifyAck(keys, { ...ack, mac: (ack.mac as string).toUpperCase() }))
      .toEqual({ n: 'abc123', ok: true, why: 'done' });
    expect(protocol.readCameraControl({ graphic: ' scorecard ' } as never, 1)).toEqual({ graphic: 'scorecard' });
    expect(protocol.readCameraControl({ ticker: { on: true, text: '  Hi ', pos: 'TOP' } } as never, 1))
      .toEqual({ ticker: { on: true, text: 'Hi', pos: 'top' } });
    expect(protocol.readCameraControl({ sponsorBug: { id: ' a1 ', corner: ' TL ' } } as never, 1))
      .toEqual({ sponsorBug: { id: 'a1', corner: 'tl' } });
    const order = protocol.openCam(keys, protocol.lockCam(keys, {
      urls: ['', ''], live: false, at: 1000, graphic: ' summary ',
      ticker: { on: true, text: '  Yo ', pos: 'BOTTOM' },
      feed: { role: 'MAIN', to: { host: ' 192.168.1.5 ', port: 9000 } },
      cameras: [{ id: ' cam1 ', role: 'Main' }],
    } as never, new Uint8Array(24)));
    expect(order?.graphic).toBe('summary');
    expect(order?.ticker).toEqual({ on: true, text: 'Yo', pos: 'bottom' });
    expect(order?.feed).toEqual({ role: 'main', to: { host: '192.168.1.5', port: 9000 } });
    expect(order?.cameras).toEqual([{ id: 'cam1', role: 'main' }]);
    const gate2 = new protocol.CamOrderGate();
    expect(gate2.accept({ urls: ['', ''], live: true, at: 1, forCamera: ' cam1 ' })).toBeNull();
    expect(gate2.setCameraId('  ')).toBeNull();
    expect(gate2.setCameraId(' cam1 ')?.at).toBe(1);
    expect(gate2.accept({ urls: ['', ''], live: true, at: 2, forCamera: '   ' })?.at).toBe(2);
    const snap = protocol.sanitizeFbChatRelaySnapshot({ status: ' LIVE ', notice: '  hi ', messages: [], at: 1 });
    expect(snap).toMatchObject({ status: 'live', notice: 'hi' });
    const catalog = protocol.lockCameraAds(keys, {
      ads: [{ id: 'a1', name: 'Sponsor', kind: 'IMAGE' }], active: 'a1',
    } as never, new Uint8Array(24));
    expect(protocol.openCameraAds(keys, catalog)?.ads[0]?.kind).toBe('image');
  });

  it('sync: padded code topics, snapshot/card ids and enum case heal', async () => {
    const sync = await import('../src/live/sync');
    const snap = {
      v: 1, updatedAt: Date.now(), designId: ' stadium ', teamColours: [' #111 ', '#222'],
      venue: '  City   Ground ', scheduledTime: ' 19:30 ', helper: ' SCORE ',
      watch: [' https://youtu.be/abc123 ', ''],
      setup: {
        ...setup, id: ' m1 ', title: '  Alpha   v  Bravo ',
        toss: { winner: 0, chose: ' BAT ' },
        teams: [
          { name: ' Alpha  Aces ', short: ' AA ', players: [{ id: ' p1 ', name: ' Ali  Khan ' }] },
          setup.teams[1],
        ],
      },
      events: [
        { type: ' BOWLER ', player: ' p1 ' },
        { type: 'ball', runs: 1, extra: ' WIDE ', wicket: { kind: ' Caught ', out: ' p1 ', fielder: ' p2 ' } },
      ],
      poll: {
        id: ' poll1 ', question: ' Kaun? ', options: [' A ', 'B'], counts: [0, 0],
        status: ' OPEN ', startedAt: 1, updatedAt: 2,
      },
      highlights: [{ kind: ' SIX ', over: ' 1.1 ', text: '  Big  six ' }],
    };
    expect(sync.isSnapshot(snap)).toBe(true);
    const clean = sync.cleanLiveSnapshot(snap as never);
    expect(clean.setup.id).toBe('m1');
    expect(clean.setup.teams[0].players[0]?.id).toBe('p1');
    expect(clean.events[0]).toEqual({ type: 'bowler', player: 'p1' });
    expect(clean.events[1]).toMatchObject({ extra: 'wide', wicket: { kind: 'caught', out: 'p1', fielder: 'p2' } });
    expect(clean.helper).toBe('score');
    expect(clean.watch).toEqual(['https://youtu.be/abc123', '']);
    expect(clean.poll?.status).toBe('open');
    expect(clean.highlights?.[0]?.kind).toBe('six');
    expect(sync.cleanMatchEvent({ type: ' END-INNINGS ', reason: ' Declared ' }))
      .toEqual({ type: 'end-innings', reason: 'declared' });
    const card = {
      v: 1, code: ' abc234 ', title: ' A  v B ', score: ' AA 1/0 ', overs: 10, updatedAt: Date.now(),
      teams: [
        { name: ' Alpha ', short: ' AA ', colour: ' #111 ' },
        { name: 'Bravo', short: 'BR', colour: '#222' },
      ],
      watch: [' https://youtu.be/abc123 ', ''],
    };
    expect(sync.isCard(card)).toBe(true);
    expect(sync.cleanPublicCard(card as never)).toMatchObject({
      code: 'ABC234', title: 'A v B', score: 'AA 1/0', watch: ['https://youtu.be/abc123', ''],
    });
    const { cleanWatchLinks } = await import('../src/live/inputLimits');
    expect(cleanWatchLinks(['  https://youtu.be/abc123 ', '   '])).toEqual(['https://youtu.be/abc123', '']);
    expect(cleanWatchLinks(['HTTPS://YOUTUBE.COM/watch?v=x', ''])[0]).toContain('YOUTUBE.COM');
  });

  it('pages: padded identity keeps its code; cased kind/live codes heal', async () => {
    const teamPage = await import('../src/live/teamPage');
    expect(teamPage.teamCodeFor({ id: ' t1 ', name: ' Alpha   Aces ' }))
      .toBe(teamPage.teamCodeFor({ id: 't1', name: 'Alpha Aces' }));
    expect(teamPage.teamTopic(' abc234 ')).toBe('cricketwithmoosa/v1/team/ABC234');
    const built = teamPage.teamPageData(
      { id: 't1', name: 'Alpha', colour: '#111', players: [], updatedAt: 1 } as never,
      [], [{
        id: 'cup', name: ' Cup ', overs: 10, createdAt: 1,
        teams: [{ id: ' a ', name: 'Alpha', short: 'AL' }, { id: ' b ', name: 'Bravo', short: 'BR' }],
        fixtures: [{ id: 'f1', round: 1, home: ' a ', away: ' b ', stage: ' SEMI ' }],
      } as never],
    );
    expect(built.fixtures).toEqual(['v Bravo · Cup · Semi-final']);
    expect(teamPage.isTeamPage({ ...built, kind: ' TEAM ', code: ` ${built.code.toLowerCase()} ` })).toBe(true);

    const tp = await import('../src/live/tournamentPage');
    expect(tp.tournamentCodeFor({ id: ' c1 ', name: ' Ramadan  Cup ' }))
      .toBe(tp.tournamentCodeFor({ id: 'c1', name: 'Ramadan Cup' }));
    expect(tp.tournamentTopic(' abc234 ')).toBe('cricketwithmoosa/v1/tournaments/ABC234');
    const page = tp.tournamentPageData({
      id: 'cup1', name: 'Cup', overs: 10, createdAt: 1, kind: ' SERIES ', format: ' GROUPS ',
      teams: [{ id: 'a', name: 'Alpha', short: 'AL' }, { id: 'b', name: 'Bravo', short: 'BR' }],
      fixtures: [{ id: 'f1', round: 1, home: ' a ', away: ' b ', group: ' A ', matchId: ' m1 ' }],
    } as never,
    () => ({ setup: { teams: [{ short: 'AL' }, { short: 'BR' }] }, innings: [{ order: [1] }], result: null }) as never,
    () => ' abc234 ',
    () => Date.now());
    expect(page.series).toBe(true);
    expect(page.format).toBe('groups');
    expect(page.liveCodes).toEqual(['ABC234']);
    expect(tp.isTournamentPage({ ...page, kind: ' Tournament ', liveCodes: [' abc234 '] })).toBe(true);
    expect(tp.isTournamentPage({ ...page, liveCodes: ['ABC234', ' abc234 '] })).toBe(false);
    expect(tp.pageLiveCodes({ ...page, liveCodes: [' abc234 ', 'ABC234'], liveScoring: { ' abc234 ': Date.now() } }, Date.now()))
      .toEqual(['ABC234']);
  });

  it('poll/mqtt: blank code is no vote, padded topics and stored ids heal', async () => {
    const poll = await import('../src/live/poll');
    expect(poll.pollVoteTopic(' abc234 ')).toBe('cricketwithmoosa/v1/ABC234/poll-votes');
    expect(poll.isPollVote(
      { v: 1, code: '  ', pollId: 'p1', voter: 'v1', option: 0, at: Date.now() }, '  ',
    )).toBe(false);
    expect(poll.createPoll({ question: ' Kaun? ', options: [' A ', 'B'] }, 1, ' poll1 '))
      .toMatchObject({ id: 'poll1', question: 'Kaun?', options: ['A', 'B'] });
    disk.set('cwm:voter-id', ' voter-1 ');
    expect(await poll.loadVoterId()).toBe('voter-1');
    await poll.saveMyVote('abc234', ' poll1 ', 1);
    const key = [...disk.keys()].find((k) => k.startsWith('cwm:pollvote:')) as string;
    disk.set(key, ` ${disk.get(key)} `);
    expect(await poll.loadMyVote('ABC234', 'poll1')).toBe(1);

    const sent: Uint8Array[] = [];
    const sockets: FakeSocket[] = [];
    class FakeSocket {
      binaryType = '';
      onopen: (() => void) | null = null;
      onmessage: ((e: { data: ArrayBuffer }) => void) | null = null;
      onclose: unknown = null;
      onerror: unknown = null;
      constructor() { sockets.push(this); }
      send(data: Uint8Array): void { sent.push(data); }
      close(): void {}
    }
    vi.stubGlobal('WebSocket', FakeSocket);
    const { MqttClient } = await import('../src/live/mqtt');
    const client = new MqttClient({ url: 'wss://example.invalid', clientId: ' cwm test ' });
    client.publish(' cricketwithmoosa/v1/ABC234/state ', 'x');
    client.subscribe(' cricketwithmoosa/v1/ABC234/state ');
    sockets[0]?.onopen?.();
    sockets[0]?.onmessage?.({ data: Uint8Array.of(0x20, 2, 0, 0).buffer });
    expect(client.isSubscribed(' cricketwithmoosa/v1/ABC234/state ')).toBe(false);
    client.close();
    const text = sent.map((b) => new TextDecoder().decode(b)).join('|');
    expect(text).toContain('cricketwithmoosa/v1/ABC234/state');
    expect(text).not.toContain('state ');
    expect(text).toContain('cwm-test');
  });

  it('remote apply/camera: cased ops, padded camera id and angle match heal', async () => {
    const { applyCommand } = await import('../src/team/apply');
    const seen: unknown[] = [];
    const deps = {
      count: () => 0,
      record: () => Promise.resolve(null),
      undo: () => Promise.resolve(null),
      camera: (ask: string) => seen.push(ask),
      suggestSpeed: (kmh: number, conf: string) => seen.push([kmh, conf]),
      announceCamera: (id: string, ip: string) => seen.push([id, ip]),
      reportAngle: (id: string, angle: number, feed: string) => seen.push([id, angle, feed]),
      poll: (action: string) => { seen.push(action); return null; },
    };
    const base = { v: 1, n: 'n1', at: Date.now(), mac: 'x'.repeat(64) };
    expect((await applyCommand({ ...base, op: ' CAM-ANNOUNCE ', cameraId: ' cam-ab12cd ', ip: ' 192.168.1.5 ', port: 9000 } as never, deps as never)).ok).toBe(true);
    expect((await applyCommand({ ...base, op: 'angle', cameraId: 'cam-ab12cd', angle: 1, feed: ' CONNECTED ' } as never, deps as never)).ok).toBe(true);
    expect((await applyCommand({ ...base, op: 'cam', cam: ' REQUEST ' } as never, deps as never)).ok).toBe(true);
    expect((await applyCommand({ ...base, op: 'speed', speedKmh: 120, confidence: ' HIGH ', at: Date.now() } as never, deps as never)).ok).toBe(true);
    expect(seen).toEqual([
      ['CAM-AB12CD', '192.168.1.5'], ['CAM-AB12CD', 1, 'connected'], 'request', [120, 'high'],
    ]);
    const angles = await import('../src/live/cameraAngles');
    angles.setLiveAngle(' m1 ', 2);
    expect(angles.getLiveAngle('m1')).toBe(2);
    angles.clearLiveAngle(' m1 ');
    expect(angles.getLiveAngle('m1')).toBeUndefined();
    disk.set('cwm:camera-id', ' cam-xy34zw ');
    expect(await angles.getCameraId()).toBe('CAM-XY34ZW');
    expect(disk.get('cwm:camera-id')).toBe('CAM-XY34ZW');
    const { assignCamera } = await import('../src/team/cameraRoles');
    const list = assignCamera(
      [{ id: ' cam1 ', role: 'MAIN', ip: ' 192.168.1.2 ', port: 1, seenAt: 1 } as never],
      { id: ' cam1 ', ip: ' 192.168.1.2 ', port: 1, seenAt: 2 },
      ' BOTH ' as never, 2,
    );
    expect(list).toHaveLength(1);
    expect(list?.[0]).toMatchObject({ id: 'cam1', role: 'second' });
    const { joinTarget } = await import('../src/team/joinTarget');
    expect(joinTarget('https://x/REMOTE/abc234-abcdefghjk')).toBe('/remote/ABC234-ABCDEFGHJK');
  });

  it('matches: padded ids work everywhere; padded import cannot overwrite', async () => {
    const matches = await import('../src/store/matches');
    const made = await matches.createMatch(setup as never, {
      designId: '  ', teamColours: [' ', ' #222 '],
    });
    expect(made.designId).toBe('stadium');
    expect(made.teamColours).toEqual(['#D62828', '#222']);
    const id = made.setup.id;
    await matches.updateLook(` ${id} `, { designId: '  ', teamColours: [' ', ''] });
    expect(matches.getMatch(id)?.designId).toBe('stadium');
    await matches.recordToss(` ${id} `, { winner: 0, chose: ' BAT ' } as never);
    expect(matches.getMatch(id)?.setup.toss).toEqual({ winner: 0, chose: 'bat' });
    await matches.setSquad(` ${id} `, 0, [' p1 ', 'p1', '  ']);
    expect(matches.getMatch(id)?.squads?.[0]).toEqual(['p1']);
    expect(await matches.updatePlayers(` ${id} `, 0, [
      { id: ' p1 ', name: 'Ali' }, { id: '  ', name: 'New Guy' },
    ])).toBeNull();
    expect(matches.getMatch(id)?.setup.teams[0].players.map((p) => p.name)).toEqual(['Ali', 'New Guy']);
    expect(matches.getMatch(id)?.setup.teams[0].players[0]?.id).toBe('p1');
    await matches.noteRecording(` ${id} `, ' file:///x.mp4 ', 1000, ' STARTED ' as never);
    await matches.noteRecording(id, 'file:///x.mp4', 2000, 'stopped');
    expect(matches.getMatch(id)?.recordings).toEqual([{ path: 'file:///x.mp4', start: 1000, end: 2000 }]);
    await matches.forgetRecording(` ${id} `, ' file:///x.mp4 ');
    expect(matches.getMatch(id)?.recordings).toEqual([]);
    await matches.setTeam(` ${id} `, { secret: ' abcdefghjk ', ownerRole: ' BOTH ' } as never);
    expect(matches.getMatch(id)?.team).toEqual({ secret: 'ABCDEFGHJK', ownerRole: 'both' });
    const imported = await matches.importStoredMatches([{
      ...made, setup: { ...made.setup, id: ` ${id} `, title: 'Overwrite attempt' },
    } as never]);
    expect(imported).toBe(0);
    expect(matches.getMatch(id)?.setup.title).not.toBe('Overwrite attempt');
    await matches.deleteMatch(` ${id} `);
    expect(matches.getMatch(id)).toBeUndefined();
    expect(disk.has(`cwm:match:${id}`)).toBe(false);
  });

  it('matches: a padded storage key heals and does not resurrect', async () => {
    disk.set('cwm:match: m1 ', JSON.stringify({
      setup, events: [], liveCode: 'ABC234', designId: 'stadium',
      teamColours: ['#111', '#222'], createdAt: 1, updatedAt: 1,
      team: { secret: 'abcdefghjk', ownerRole: ' BOTH ' },
      recordings: [{ path: 'file:///x.mp4', start: 1, end: 2, kind: ' CLEAN ' }],
    }));
    disk.set('cwm:matches', JSON.stringify([' m1 ', 'm1', '  ']));
    const matches = await import('../src/store/matches');
    await matches.loadMatches();
    expect(matches.allMatches()).toHaveLength(1);
    expect(matches.getMatch('m1')?.team?.ownerRole).toBe('both');
    expect(matches.getMatch('m1')?.recordings?.[0]?.kind).toBe('clean');
    expect(disk.has('cwm:match: m1 ')).toBe(false);
    expect(disk.has('cwm:match:m1')).toBe(true);
  });

  it('tournaments/teams/ads: padded ids and cased enums heal', async () => {
    const tournaments = await import('../src/store/tournaments');
    const added = await tournaments.importStoredTournaments([{
      id: 't1', name: 'Cup', overs: 10, createdAt: 1, kind: ' LEAGUE ', format: ' GROUPS ',
      teams: [
        { id: 'a', name: 'Alpha', short: 'AL' },
        { id: 'b', name: 'Bravo', short: 'BR' },
      ],
      fixtures: [{ id: 'f1', round: 1, home: 'a', away: 'b', stage: ' SEMI ', group: ' A ' }],
    } as never]);
    expect(added).toBe(1);
    expect(tournaments.allTournaments()[0]).toMatchObject({ kind: 'league', format: 'groups' });
    expect(tournaments.allTournaments()[0]?.fixtures[0]).toMatchObject({ stage: 'semi', group: 'A' });
    await tournaments.addFixtures(' t1 ', [{
      id: ' f2 ', round: 2, home: ' a ', away: ' b ', stage: ' FINAL ', group: '  ', matchId: ' m9 ',
    } as never]);
    expect(tournaments.allTournaments()[0]?.fixtures[1])
      .toEqual({ id: 'f2', round: 2, home: 'a', away: 'b', stage: 'final', matchId: 'm9' });
    await tournaments.linkFixture(' t1 ', ' f1 ', ' m1 ');
    expect(tournaments.allTournaments()[0]?.fixtures[0]?.matchId).toBe('m1');
    await tournaments.setTournamentPublic(' t1 ', false);
    expect(tournaments.allTournaments()[0]?.isPublic).toBe(false);
    const made = await tournaments.createTournament('New Cup', 10, ['Alpha', 'Bravo'], ' DOUBLE ' as never);
    expect(made.format).toBe('double');
    await tournaments.deleteTournament(' t1 ');
    expect(tournaments.allTournaments().map((t) => t.id)).toEqual([made.id]);

    disk.set('cwm:teams', JSON.stringify([
      { id: 'tm1', name: 'Alpha', colour: '#111', players: ['Ali'], updatedAt: 1 },
    ]));
    const teams = await import('../src/team/teams');
    await teams.loadTeams();
    const updated = await teams.updateTeam(' tm1 ', { name: ' Alpha ', colour: ' #222 ', players: [' Ali '] });
    expect(updated.id).toBe('tm1');
    expect(teams.getTeam('tm1')?.colour).toBe('#222');
    await teams.deleteTeam(' tm1 ');
    expect(teams.allTeams()).toEqual([]);

    disk.set('cwm:broadcast-ads', JSON.stringify({
      tickerPos: ' TOP ', sponsorBugCorner: ' TL ', sponsorBugAdId: ' a1 ',
      ads: [{ id: 'a1', name: 'Sponsor', kind: ' IMAGE ', uri: ' FILE:///doc/broadcast-ads/a1.png ' }],
    }));
    const ads = await import('../src/store/broadcastAds');
    await ads.loadBroadcastAds();
    expect(ads.getBroadcastAds().tickerPos).toBe('top');
    expect(ads.getBroadcastAds().sponsorBugCorner).toBe('tl');
    expect(ads.getBroadcastAds().ads[0]?.kind).toBe('image');
    expect(ads.getBroadcastAds().sponsorBugAdId).toBe('a1');
    ads.setActiveBroadcastAd(' a1 ');
    expect(ads.getBroadcastAds().activeAdId).toBe('a1');
    ads.setTicker({ tickerPos: ' BOTTOM ' as never });
    expect(ads.getBroadcastAds().tickerPos).toBe('bottom');
    ads.removeBroadcastAd(' a1 ');
    expect(ads.getBroadcastAds().ads).toEqual([]);
    expect(ads.getBroadcastAds().activeAdId).toBeNull();
  });

  it('backup/role/voice/logo/storage: case and padding variants heal', async () => {
    const backup = await import('../src/store/backup');
    const result = await backup.importBackup(`\uFEFF${JSON.stringify({
      kind: ' Cricket-With-Moosa-Backup ', v: 1, exportedAt: 1, matches: [], tournaments: [],
    })}`);
    expect(result.importedMatches).toBe(0);

    disk.set('cwm:role', ' Viewer ');
    const role = await import('../src/store/role');
    await role.loadRole();
    expect(role.currentRole()).toBe('viewer');
    await role.setRole(' ORGANIZER ' as never);
    expect(role.currentRole()).toBe('organizer');
    expect(disk.get('cwm:role')).toBe('organizer');

    disk.set('voice-clips-v1', JSON.stringify({
      lines: { SIX: [' file:///voice/a.m4a ', 'file:///voice/a.m4a'] },
      names: { ' Ali  Khan ': ' DATA:AUDIO/MP4;base64,AAAA ' },
    }));
    const voice = await import('../src/store/voiceClips');
    expect(voice.clipsNow().lines).toEqual({});
    await new Promise((r) => setTimeout(r, 0));
    expect(voice.clipsNow().lines.six).toEqual(['file:///voice/a.m4a']);
    expect(voice.clipsNow().names['ali khan']).toBe('DATA:AUDIO/MP4;base64,AAAA');
    voice.removeLine(' SIX ' as never, ' file:///voice/a.m4a ');
    await new Promise((r) => setTimeout(r, 0));
    expect(voice.clipsNow().lines.six ?? []).toEqual([]);

    const logo = await import('../src/team/teamLogo');
    expect(logo.sanitizeLogoUrl(' DEFAULT:LION ')).toBe('default:lion');
    expect(logo.sanitizeLogoUrl(' FILE:///doc/logo.png ')).toBe('file:///doc/logo.png');
    expect(logo.sanitizeLogoUrl(' DATA:IMAGE/PNG;base64,AAAA ')).toBe('data:image/PNG;base64,AAAA');
    expect(logo.defaultLogoKey('default:FALCON')).toBe('falcon');

    const storage = await import('../src/engine/storage');
    expect(storage.hasOpenPiece({ setup: { id: 'm1', title: 'x' }, events: [], recordings: [{ path: '  ', start: 1 }] })).toBe(false);
    expect(storage.recordingPieces({
      setup: { id: 'm1', title: 'x' }, events: [],
      recordings: [
        { path: 'file:///a.mp4', start: 1, end: 2 },
        { path: 'file:///b.mp4', start: 1, end: 2, kind: ' CLEAN ' as never },
      ],
    }).map((r) => r.path)).toEqual(['/a.mp4']); // plain-ised in 43B (cutter/wait paths)
    expect(storage.finishingPiecePaths(
      [{ path: ' file:///a.mp4 ', start: 1, end: 2 }], ['file:///a.mp4'],
    )).toEqual(['/a.mp4']); // plain-ised in 43B
    expect(storage.joinedVideoName(' m1 ', ' 1-2-abc ')).toBe('cwm-full-m1-1-2-abc.mp4');
    expect(storage.isJoinedVideoFor(' cwm-full-m1-1-2-abc.MP4 ', ' m1 ')).toBe(true);
    expect(storage.joinedVideoStamp('cwm-full-m1-1-2-abc.MP4', 'm1')).toEqual([1, 2]);
    expect(storage.plainPath(' FILE:///data/x.mp4 ')).toBe('/data/x.mp4');
    const { fileUri } = await import('../src/store/videoFiles');
    expect(fileUri(' /data/x.mp4 ')).toBe('file:///data/x.mp4');
    expect(fileUri(' FILE:///data/x.mp4 ')).toBe('FILE:///data/x.mp4');
  });

  it('ticker/preStart: padded codes, shorts and times heal', async () => {
    const { tournamentTickerScores, composeTicker } = await import('../src/live/tickerScores');
    const tournament = {
      id: 'cup', name: 'Cup', overs: 10, createdAt: 1,
      teams: [{ id: ' a ', name: 'Alpha', short: 'AL' }, { id: ' b ', name: 'Bravo', short: 'BR' }],
      fixtures: [{ id: 'f1', round: 1, home: ' a ', away: ' b ' }],
    } as never;
    const card = {
      v: 1, code: ' xyz789 ', title: 'Alpha v Bravo', score: ' AL 10/0 ', overs: 10, updatedAt: 1,
      teams: [
        { name: 'Alpha', short: ' AL ', colour: '#111' },
        { name: 'Bravo', short: ' BR ', colour: '#222' },
      ],
    } as never;
    expect(tournamentTickerScores([card, card], tournament, ' ABC234 ')).toEqual(['AL 10/0 v BR']);
    expect(tournamentTickerScores([card], tournament, ' xyz789 ')).toEqual([]);
    expect(composeTicker(' Hi ', ['  there ', '  '])).toBe('Hi  •  there');
    const pre = await import('../src/live/preStart');
    expect(pre.scheduledTimeText(' 19 : 05 ')).toBe('7:05 PM');
    expect(pre.hasFirstBall([{ type: ' BALL ' } as never])).toBe(true);
  });
});
