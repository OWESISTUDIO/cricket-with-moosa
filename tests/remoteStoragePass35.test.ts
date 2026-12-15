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

// Canonical-identity variants beyond pass 34 (fullwidth / zero-width / NFD /
// separator / single percent): homoglyph letters (Cyrillic/Greek lookalikes),
// non-Latin digits (Urdu/Arabic-Indic/Devanagari), accented letters, bidi and
// tag/variation format characters, emoji letter forms, dash/colon variants,
// double percent-encoding and HTML entities. The same identity typed, pasted
// or stored another way must land on the same code, key, topic, row and
// dedupe slot — display text keeps its spelling, only identity folds.
const HOMO = '\u0410\u0412\u0421\u06F2\u06F3\u06F4'; // Cyrillic АВС + Urdu ۲۳۴ = ABC234
const HOMO_SECRET = '\u0410\u0412\u0421D\u0415FG\u041dJ\u041a'; // ABCDEFGHJK
const ACCENT = '\u00c1B\u00c7234'; // ÁBÇ234
const BIDI = 'ABC\u202e234\u2066'; // bidi override + isolate
const TAG = 'ABC\udb40\udc41\ufe0f\u034f234'; // tag char + variation selector + grapheme joiner
const EMOJI = '\ud83c\udde6\ud83c\udde7\ud83c\udde82\ufe0f\u20e334'; // regional A B C + keycap 2 + 34
const SQUARED = '\ud83c\udd70\ud83c\udd71\ud83c\udd72234'; // negative squared A B C + 234

const rules = { ballsPerOver: 6, wideRuns: 1, noBallRuns: 1, freeHit: true, lastManStands: false };
const setup = {
  id: 'm1', title: 'A v B', overs: 10, battingFirst: 0 as const, rules,
  teams: [
    { name: 'Alpha Aces', short: 'AA', players: [{ id: 'p1', name: 'Ali' }] },
    { name: 'Bravo', short: 'BR', players: [{ id: 'p2', name: 'Zain' }] },
  ],
};

describe('remote/storage pass 35D', () => {
  it('protocol: homoglyph/accent/bidi/emoji join identity derives the same keys and topics', async () => {
    const protocol = await import('../src/team/protocol');
    for (const code of [HOMO, ACCENT, BIDI, TAG, EMOJI, SQUARED, '\u0391\u0392\u03a9\u0662\u0663\u0664'.replace('\u03a9', '\u0421')]) {
      expect(protocol.parseJoinCode(`${code}-${HOMO_SECRET}`))
        .toEqual({ liveCode: 'ABC234', secret: 'ABCDEFGHJK' });
      expect(protocol.topics(code).cmd).toBe('cricketwithmoosa/v1/ABC234/cmd');
    }
    expect(protocol.joinCode(HOMO, HOMO_SECRET)).toBe('ABC234-ABCDEFGHJK');
    const plain = protocol.teamKeys('ABC234', 'ABCDEFGHJK');
    const variant = protocol.teamKeys(HOMO, HOMO_SECRET);
    expect([...variant.mac]).toEqual([...plain.mac]);
    expect([...variant.box]).toEqual([...plain.box]);

    const { joinTarget } = await import('../src/team/joinTarget');
    // Double percent-encoding and HTML-entity forms of the same code.
    expect(joinTarget('https://x/remote/%2541BC234%252DABCDEFGHJK')).toBe('/remote/ABC234-ABCDEFGHJK');
    expect(joinTarget('&#65;BC234-ABCDEFGHJK')).toBe('/remote/ABC234-ABCDEFGHJK');
    expect(joinTarget('&#x41;BC234&#45;ABCDEFGHJK')).toBe('/remote/ABC234-ABCDEFGHJK');
    expect(joinTarget(`https://x/remote/${HOMO}-${HOMO_SECRET}`)).toBe('/remote/ABC234-ABCDEFGHJK');

    const { keysFor } = await import('../src/team/link');
    expect(keysFor(HOMO, HOMO_SECRET)).toBe(keysFor('ABC234', 'ABCDEFGHJK'));
  });

  it('sync/poll/pages: variant codes, names, enums and times heal to one identity', async () => {
    const sync = await import('../src/live/sync');
    const card = {
      v: 1, code: HOMO, title: 'A v B', score: 'AA 1/0', overs: 10, updatedAt: Date.now(),
      teams: [
        { name: 'Jos\u00e9 Khan', short: 'AA', colour: '#111' },
        { name: 'Bravo', short: 'BR', colour: '#222' },
      ],
      watch: ['https://youtub\u0435.com/watch?v=abc123', ''],
    };
    expect(sync.isCard(card)).toBe(true);
    expect(sync.cleanPublicCard(card as never).code).toBe('ABC234');
    expect(sync.cleanPublicCard(card as never).watch?.[0]).toContain('youtube.com');
    // Accent-less / homoglyph twins of a team name are duplicates.
    expect(sync.isCard({ ...card, code: 'ABC234', teams: [{ name: 'Jos\u00e9 Khan', short: 'AA', colour: '#111' }, { name: 'Jose Khan', short: 'BR', colour: '#222' }] })).toBe(false);
    expect(sync.isCard({ ...card, code: 'ABC234', teams: [{ name: '\u0410li', short: 'AA', colour: '#111' }, { name: 'Ali', short: 'BR', colour: '#222' }] })).toBe(false);
    const snap = {
      v: 1, updatedAt: Date.now(), designId: 'stadium', teamColours: ['#111', '#222'],
      helper: 's\u0441ore', scheduledTime: '\u06f7\uff1a\u06f3\u06f0', setup,
      events: [{ type: 'b\u0430ll', runs: 1 }, { type: 'end\u2013innings', reason: 'declared' }],
    };
    expect(sync.isSnapshot(snap)).toBe(true);
    const cleaned = sync.cleanLiveSnapshot(snap as never);
    expect(cleaned.helper).toBe('score');
    expect(cleaned.scheduledTime).toBe('7:30');
    expect(cleaned.events[0]).toMatchObject({ type: 'ball' });
    expect(cleaned.events[1]).toMatchObject({ type: 'end-innings' });

    const poll = await import('../src/live/poll');
    expect(poll.pollVoteTopic(HOMO)).toBe('cricketwithmoosa/v1/ABC234/poll-votes');
    expect(poll.isPollVote(
      { v: 1, code: BIDI, pollId: 'p\u06f1', voter: 'v\u06f1', option: 0, at: Date.now() }, 'ABC234',
    )).toBe(true);
    await poll.saveMyVote(HOMO, 'poll\u20131', 1);
    expect(await poll.loadMyVote('ABC234', 'poll-1')).toBe(1);
    expect(typeof poll.cleanPollInput('Who wins?', ['Jos\u00e9', 'Jose'])).toBe('string');

    const teamPage = await import('../src/live/teamPage');
    expect(teamPage.teamTopic(HOMO)).toBe('cricketwithmoosa/v1/team/ABC234');
    expect(teamPage.teamCodeFor({ id: 't1', name: 'Jos\u00e9 XI' }))
      .toBe(teamPage.teamCodeFor({ id: 't1', name: 'Jose XI' }));
    const tp = await import('../src/live/tournamentPage');
    expect(tp.tournamentTopic(TAG)).toBe('cricketwithmoosa/v1/tournaments/ABC234');
    expect(tp.tournamentCodeFor({ id: 'c1', name: 'Stra\u00dfe Cup' }))
      .toBe(tp.tournamentCodeFor({ id: 'c1', name: 'Strasse Cup' }));
    const { liveUrl, overlayUrl } = await import('../src/live/links');
    expect(liveUrl(HOMO)).toContain('/live/ABC234');
    expect(overlayUrl(ACCENT)).toContain('/overlay/ABC234');
    const { uniqueNames, nameKeyOf, canonicalText } = await import('../src/live/inputLimits');
    expect(uniqueNames(['Jos\u00e9', 'Jose'])).toBe(false);
    expect(uniqueNames(['O\u2019Neil', "O'Neil"])).toBe(false);
    expect(uniqueNames(['Ali\u2800Khan', 'Ali Khan'])).toBe(false);
    expect(nameKeyOf('\u00c6ther')).toBe(nameKeyOf('Aether'));
    // Display text keeps its spelling; only identity folds.
    expect(canonicalText('Jos\u00e9\u202e Khan')).toBe('Jos\u00e9 Khan');

    const pre = await import('../src/live/preStart');
    expect(pre.scheduledTimeText('\u06f7\uff1a\u06f3\u06f0')).toBe('7:30 AM');
    expect(pre.hasFirstBall([{ type: 'b\u0430ll' } as never])).toBe(true);
  });

  it('matches/storage: variant ids, secret, role and storage keys heal to one row', async () => {
    disk.set('cwm:match:m\u06f1', JSON.stringify({
      setup, events: [], liveCode: HOMO, designId: 'stadium',
      teamColours: ['#111', '#222'], createdAt: 1, updatedAt: 1,
      team: { secret: HOMO_SECRET, ownerRole: 'b\u043eth' },
      recordings: [{ path: 'file:///x.mp4', start: 1, end: 2, kind: 'cl\u0435an' }],
    }));
    disk.set('cwm:matches', JSON.stringify(['m\u06f1', 'm1']));
    const matches = await import('../src/store/matches');
    await matches.loadMatches();
    expect(matches.allMatches()).toHaveLength(1);
    expect(matches.getMatch('m\u06f1')?.setup.id).toBe('m1');
    expect(matches.getMatch('m1')?.liveCode).toBe('ABC234');
    expect(matches.getMatch('m1')?.team).toEqual({ secret: 'ABCDEFGHJK', ownerRole: 'both' });
    expect(matches.getMatch('m1')?.recordings?.[0]?.kind).toBe('clean');
    expect(disk.has('cwm:match:m\u06f1')).toBe(false);
    expect(disk.has('cwm:match:m1')).toBe(true);
    await matches.deleteMatch('m\u20131'.replace('-', '') === 'm1' ? 'm\u06f1' : 'm1');
    expect(matches.getMatch('m1')).toBeUndefined();
  });

  it('teams/tournaments/ads/voice/role/grounds: variant identity dedupes', async () => {
    const teams = await import('../src/team/teams');
    expect(teams.teamKey('Jos\u00e9 XI')).toBe(teams.teamKey('Jose XI'));
    expect(teams.cleanPlayers(['Jos\u00e9', 'Jose', '\u0410li', 'Ali'])).toEqual(['Jos\u00e9', '\u0410li']);

    disk.set('cwm:teams', JSON.stringify([
      { id: 'tm\u06f1', name: 'Alpha', colour: '#111', players: ['Jos\u00e9'], captain: 'Jose', updatedAt: 1 },
    ]));
    await teams.loadTeams();
    expect(teams.getTeam('tm1')?.id).toBe('tm1');
    expect(teams.getTeam('tm1')?.captain).toBe('Jos\u00e9');
    await teams.deleteTeam('tm\u06f1');
    expect(teams.allTeams()).toEqual([]);

    const tournaments = await import('../src/store/tournaments');
    const added = await tournaments.importStoredTournaments([{
      id: 't\u06f1', name: 'Cup', overs: 10, createdAt: 1, kind: 'l\u0435ague', format: 'groups',
      teams: [
        { id: 'a', name: 'Alpha', short: 'AL' },
        { id: 'b', name: 'Bravo', short: 'BR' },
      ],
      fixtures: [{ id: 'f\u06f1', round: 1, home: '\u0430', away: 'b', stage: 's\u0435mi' }],
    } as never]);
    expect(added).toBe(1);
    expect(tournaments.allTournaments()[0]).toMatchObject({ id: 't1', kind: 'league' });
    expect(tournaments.allTournaments()[0]?.fixtures[0]).toMatchObject({ id: 'f1', home: 'a', stage: 'semi' });
    await tournaments.deleteTournament('t\u06f1');
    expect(tournaments.allTournaments()).toEqual([]);

    disk.set('cwm:broadcast-ads', JSON.stringify({
      tickerPos: 't\u043ep', sponsorBugCorner: 'tl', sponsorBugAdId: '\u04301',
      ads: [{ id: 'a1', name: 'Sponsor', kind: 'im\u0430ge', uri: '\uff46\uff49\uff4c\uff45\uff1a//doc/broadcast-ads/a1.png' }],
    }));
    const ads = await import('../src/store/broadcastAds');
    await ads.loadBroadcastAds();
    expect(ads.getBroadcastAds().tickerPos).toBe('top');
    expect(ads.getBroadcastAds().ads).toHaveLength(1);
    expect(ads.getBroadcastAds().ads[0]?.uri).toContain('file://');
    ads.removeBroadcastAd('\u04301');
    expect(ads.getBroadcastAds().ads).toEqual([]);

    const voice = await import('../src/store/voiceClips');
    expect(voice.nameKey('Jos\u00e9')).toBe(voice.nameKey('Jose'));

    const role = await import('../src/store/role');
    await role.setFollowTeam(HOMO);
    expect(role.currentViewerPrefs().followCode).toBe('ABC234');
    await role.setFollowTournament(ACCENT, true);
    expect(role.currentViewerPrefs().followTournaments).toContain('ABC234');

    const grounds = await import('../src/store/grounds');
    await grounds.rememberGround('Jos\u00e9 Stadium');
    await grounds.rememberGround('Jose Stadium');
    expect(await grounds.loadGrounds()).toEqual(['Jos\u00e9 Stadium']);

    const backup = await import('../src/store/backup');
    const result = await backup.importBackup(`\u202e\u200b${JSON.stringify({
      kind: 'cricket\u2013with\u2013moosa\u2013backup', v: 1, exportedAt: 1, matches: [], tournaments: [],
    })}`);
    expect(result.importedMatches).toBe(0);

    const logo = await import('../src/team/teamLogo');
    expect(logo.sanitizeLogoUrl('\uff44\uff45\uff46\uff41\uff55\uff4c\uff54\uff1a\uff4c\uff49\uff4f\uff4e')).toBe('default:lion');
    expect(logo.sanitizeLogoUrl('default:li\u043en')).toBe('default:lion');
    expect(logo.sanitizeLogoUrl('fil\u0435:///doc/logo.png')).toBe('file:///doc/logo.png');
  });

  it('camera/pro/recent/storage/stream paths: variant identity is one device, one file, one key', async () => {
    const angles = await import('../src/live/cameraAngles');
    disk.set('cwm:camera-id', 'CAM-XY\u06f3\u06f4ZW');
    expect(await angles.getCameraId()).toBe('CAM-XY34ZW');
    angles.setLiveAngle('m\u06f1', 2);
    expect(angles.getLiveAngle('m1')).toBe(2);
    angles.clearLiveAngle('m\u06f1');
    expect(angles.getLiveAngle('m1')).toBeUndefined();

    const { isDeviceRevoked } = await import('../src/pro/config');
    expect(isDeviceRevoked(HOMO, { revoked: ['ABC234'] } as never)).toBe(true);
    expect(isDeviceRevoked('ABC234', { revoked: [HOMO] } as never)).toBe(true);

    const recent = await import('../src/team/recent');
    await recent.rememberJoin(`${HOMO}-${HOMO_SECRET}`, 'A v B');
    const joins = await recent.loadRecentJoins();
    expect(joins[0]?.code).toBe('ABC234-ABCDEFGHJK');

    const storage = await import('../src/engine/storage');
    expect(storage.isJoinedVideoFor('cwm-full-m\u06f1-1-2-abc.mp4', 'm1')).toBe(true);
    expect(storage.plainPath('file:///data/\u202emy%20match.mp4')).toBe('/data/my match.mp4');
    expect(storage.finishingPiecePaths(
      [{ path: 'file:///data/my%20match.mp4', start: 1, end: 2 }], ['file:///data/\u202emy match.mp4'],
    )).toEqual(['/data/my match.mp4']); // plain-ised in 43B

    const streamKeys = await import('../src/store/streamKeys');
    const [yt] = streamKeys.ingestUrls({ youtube: 'abcd\u200b\u202e-efgh', facebook: '' });
    expect(yt).toBe('rtmp://a.rtmp.youtube.com/live2/abcd-efgh');
    await streamKeys.saveStreamKeys({ youtube: '\uff41\uff42\uff43\uff44-1234', facebook: '' });
    expect((await streamKeys.loadStreamKeys()).youtube).toBe('abcd-1234');
  });

  it('sweep 2: mac hex, mqtt topic, license code, enum separators, stored vote', async () => {
    const protocol = await import('../src/team/protocol');
    const keys = protocol.teamKeys('ABC234', 'ABCDEFGHJK');
    const hexVariant = (hex: string) => hex
      .replace(/a/g, '\u0430').replace(/c/g, '\u0441').replace(/e/g, '\u0435')
      .replace(/2/g, '\u06f2').replace(/3/g, '\u06f3');
    const cmd = protocol.signCommand(keys, { op: 'undo', base: 1 }, 'nonce-1');
    const gate = new protocol.CommandGate(keys);
    expect(gate.check({ ...cmd, n: 'nonce\u20131', mac: hexVariant(cmd.mac) })?.n).toBe('nonce-1');
    const ack = protocol.signAck(keys, { n: 'nonce-1', ok: true });
    expect(protocol.verifyAck(keys, { ...ack, mac: hexVariant(ack.mac as string) })?.ok).toBe(true);

    const { canonicalTopic } = await import('../src/live/mqtt');
    expect(canonicalTopic(`cricketwithmoosa/v1/${HOMO}/cmd`)).toBe('cricketwithmoosa/v1/ABC234/cmd');
    expect(canonicalTopic('cricketwithmoosa\uff0fv1\uff0fABC234\uff0fcmd')).toBe('cricketwithmoosa/v1/ABC234/cmd');
    expect(canonicalTopic('cricketwithmoosa/v1/tournaments/+')).toBe('cricketwithmoosa/v1/tournaments/+');

    const sync = await import('../src/live/sync');
    const snap = {
      v: 1, updatedAt: Date.now(), designId: 'stadium', teamColours: ['#111', '#222'], setup,
      events: [
        { type: 'ball', runs: 0, extra: 'no-ball', wicket: { kind: 'run-out', out: 'p1' } },
        { type: 'super over' },
        { type: 'end innings', reason: 'declared' },
      ],
    };
    expect(sync.isSnapshot(snap)).toBe(true);
    const cleaned = sync.cleanLiveSnapshot(snap as never);
    expect(cleaned.events[0]).toMatchObject({ extra: 'noball', wicket: { kind: 'runout' } });
    expect(cleaned.events[1]).toMatchObject({ type: 'super-over' });
    expect(cleaned.events[2]).toMatchObject({ type: 'end-innings' });

    const poll = await import('../src/live/poll');
    await poll.saveMyVote('ABC234', 'poll1', 1);
    const voteKey = [...disk.keys()].find((k) => k.includes('pollvote')) as string;
    disk.set(voteKey, '\u06f1');
    expect(await poll.loadMyVote('ABC234', 'poll1')).toBe(1);

    const ed = await import('@noble/ed25519');
    const { sha512 } = await import('@noble/hashes/sha2');
    ed.etc.sha512Sync = (...m: Uint8Array[]) => sha512(ed.etc.concatBytes(...m));
    const priv = ed.utils.randomPrivateKey();
    const pub = Buffer.from(ed.getPublicKey(priv)).toString('hex');
    const sig = Buffer.from(ed.sign(new TextEncoder().encode('cwm-pro|M4KQ-7X2R-9D|20991231'), priv))
      .toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    const { checkCode } = await import('../src/pro/license');
    const variantCode = `\uff23\uff37\uff2d\uff11\u00b7\u06f2\u06f0\u06f9\u06f9\u06f1\u06f2\u06f3\u06f1\u00b7${sig}`;
    expect(checkCode(variantCode, 'M4KQ\u20137X2R\u20139D', pub)).toBe(Date.UTC(2099, 11, 31, 23, 59, 59));
  });

  it('sweep 3: percent/entity identities, Urdu keyboard spellings, host dots', async () => {
    const protocol = await import('../src/team/protocol');
    expect(protocol.parseJoinCode('&#65;BC234-ABCDEFGHJK'))
      .toEqual({ liveCode: 'ABC234', secret: 'ABCDEFGHJK' });
    expect(protocol.parseJoinCode('ABC%32%33%34-ABCDEFGHJK'))
      .toEqual({ liveCode: 'ABC234', secret: 'ABCDEFGHJK' });
    const recent = await import('../src/team/recent');
    disk.set('cwm:recentJoins', JSON.stringify([
      { code: 'ABC%32%33%34-ABCDEFGHJK', title: 'A v B', at: Date.now() },
    ]));
    expect((await recent.loadRecentJoins())[0]?.code).toBe('ABC234-ABCDEFGHJK');

    const { canonicalId, cleanWatchLinks, nameKeyOf } = await import('../src/live/inputLimits');
    expect(canonicalId('m%31')).toBe('m1');
    expect(canonicalId('m&#49;')).toBe('m1');
    // Arabic ي/ك/ه spellings of an Urdu name are the same player.
    expect(nameKeyOf('\u0639\u0644\u064a')).toBe(nameKeyOf('\u0639\u0644\u06cc'));
    expect(nameKeyOf('\u0643\u0631\u0627\u0686\u064a')).toBe(nameKeyOf('\u06a9\u0631\u0627\u0686\u06cc'));
    expect(cleanWatchLinks(['https://youtube\u3002com/watch?v=abc123', ''])[0])
      .toContain('youtube.com');
  });

  it('sweep 4: youtube link/chat identity variants', async () => {
    const embed = await import('../src/live/youtubeEmbed');
    expect(embed.youTubeVideoId('https://youtub\u0435.com/watch?v=abc123XYZ_-')).toBe('abc123XYZ_-');
    expect(embed.youTubeVideoId('https://youtu.be/abc123XYZ%5F-')).toBe('abc123XYZ_-');
    expect(embed.isYouTubeEmbedNavigation('https://www.youtub\u0435.com/embed/abc123')).toBe(true);
    const chat = await import('../src/live/youtubeChat');
    const msg = chat.parseChatMessage({
      id: 'msg\u06f1',
      snippet: { displayMessage: '  Great\u202e shot  ', publishedAt: new Date().toISOString() },
      authorDetails: { displayName: '  Jos\u00e9  ' },
    });
    expect(msg).toMatchObject({ id: 'msg1', author: 'Jos\u00e9', text: 'Great shot' });

    const teams = await import('../src/team/teams');
    disk.set('cwm:teams', `\u202e\ufeff${JSON.stringify([
      { id: 'tm1', name: 'Alpha', colour: '#111', players: ['Ali'], updatedAt: 1 },
    ])}`);
    await teams.loadTeams();
    expect(teams.getTeam('tm1')?.name).toBe('Alpha');
  });
});
