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
// Canonical-identity variants beyond pass 35 (homoglyph/digit/accent/bidi/
// emoji/dash/link/BOM): small-capital and IPA/stroke Latin letters, the rest
// of the Greek/Cyrillic visual set, dingbat and remaining digit blocks,
// extra combining-mark blocks, name separator spellings, bare/trailing-dot/
// backslash watch links, embedded join codes, time spellings, colour forms
// and boolean/number-as-text storage. Same identity, one slot.
const SMALLCAP = '\u1d00\u0299\u1d04\u2781\u1093\u24f8'; // ᴀʙᴄ + dingbat/Shan/circled 234
const SMALLCAP_SECRET = '\u1d00\u0299\u1d04\u1d05\u1d07\ua730\u0262\u029c\u1d0a\u1d0b'; // ABCDEFGHJK
const rules = { ballsPerOver: 6, wideRuns: 1, noBallRuns: 1, freeHit: true, lastManStands: false };
const setup = {
  id: 'm1', title: 'A v B', overs: 10, battingFirst: 0 as const, rules,
  teams: [
    { name: 'Alpha Aces', short: 'AA', players: [{ id: 'p1', name: 'Ali' }] },
    { name: 'Bravo', short: 'BR', players: [{ id: 'p2', name: 'Zain' }] },
  ],
};

describe('remote/storage pass 36D', () => {
  it('protocol: small-cap/IPA/Greek/Cyrillic/dingbat identity derives the same keys', async () => {
    const protocol = await import('../src/team/protocol');
    expect(protocol.parseJoinCode(`${SMALLCAP}-${SMALLCAP_SECRET}`))
      .toEqual({ liveCode: 'ABC234', secret: 'ABCDEFGHJK' });
    expect(protocol.topics(SMALLCAP).cmd).toBe('cricketwithmoosa/v1/ABC234/cmd');
    const plain = protocol.teamKeys('ABC234', 'ABCDEFGHJK');
    const variant = protocol.teamKeys(SMALLCAP, SMALLCAP_SECRET);
    expect([...variant.mac]).toEqual([...plain.mac]);
    // Greek visual set (Δ=A, Θ=O) and Cyrillic З=3, Ч=4, У=Y.
    const { canonicalCode, nameKeyOf, canonicalText, uniqueNames } = await import('../src/live/inputLimits');
    expect(canonicalCode('\u0394\u0398C\u0417\u04274')).toBe('AOC344');
    expect(canonicalCode('\u{1d504}\u{1d505}\u212d234')).toBe('ABC234'); // fraktur + ℭ
    expect(nameKeyOf('\u1d00\u029f\u026a')).toBe(nameKeyOf('Ali')); // ᴀʟɪ
    expect(nameKeyOf('\u0283ahid')).toBe(nameKeyOf('Shahid')); // ʃ
    expect(nameKeyOf('Si\u014bh')).toBe(nameKeyOf('Singh')); // ŋ
    expect(nameKeyOf('Abdul-Rehman')).toBe(nameKeyOf('Abdul Rehman'));
    expect(nameKeyOf('M. Ali')).toBe(nameKeyOf('M Ali'));
    expect(nameKeyOf("O'Neil")).toBe(nameKeyOf('ONeil'));
    expect(uniqueNames(['Abdul-Rehman', 'Abdul Rehman'])).toBe(false);
    // Extra combining-mark blocks and damaged-storage characters.
    expect(nameKeyOf('Ali\u05b0\u0483\u2de0')).toBe('ali');
    expect(canonicalText('Ali\ufffd\ufffcKhan')).toBe('AliKhan');
    expect(nameKeyOf('Ali\ud83d\udc4d\ud83c\udffd')).toBe(nameKeyOf('Ali\ud83d\udc4d'));
  });

  it('links: bare/trailing-dot/backslash/nocookie watch forms heal, lookalikes stay out', async () => {
    const { cleanWatchLinks, isWatchLinks } = await import('../src/live/inputLimits');
    expect(cleanWatchLinks(['youtube.com/watch?v=abc123', ''])[0]).toBe('https://youtube.com/watch?v=abc123');
    expect(cleanWatchLinks(['//youtu.be/abc123', ''])[0]).toBe('https://youtu.be/abc123');
    expect(cleanWatchLinks(['https://youtube.com./watch?v=abc123', ''])[0]).toContain('youtube.com/watch');
    expect(cleanWatchLinks(['https:\\\\youtube.com\\watch?v=abc123', ''])[0]).toBe('https://youtube.com/watch?v=abc123');
    expect(cleanWatchLinks(['https:\u2044\u2044youtube.com\u2044watch?v=abc123', ''])[0]).toBe('https://youtube.com/watch?v=abc123');
    expect(cleanWatchLinks(['', 'fb.com/somepage'])[1]).toBe('https://fb.com/somepage');
    expect(isWatchLinks(['youtube.com/watch?v=abc123', ''])).toBe(true);
    // Bare lookalikes and userinfo tricks are still not watch links.
    expect(cleanWatchLinks(['youtube.com.evil.com/watch?v=abc123', ''])[0]).toBe('');
    expect(cleanWatchLinks(['youtube.com@evil.com/watch?v=abc123', ''])[0]).toBe('');
    expect(cleanWatchLinks(['evil-youtube.com/watch?v=abc123', ''])[0]).toBe('');

    const embed = await import('../src/live/youtubeEmbed');
    expect(embed.youTubeVideoId('youtube.com/watch?v=abc123XYZ')).toBe('abc123XYZ');
    expect(embed.youTubeVideoId('https://music.youtube.com/watch?v=abc123XYZ')).toBe('abc123XYZ');
    expect(embed.youTubeVideoId('https://www.youtube-nocookie.com/embed/abc123XYZ')).toBe('abc123XYZ');
    expect(embed.youTubeVideoId('https://youtube.com/v/abc123XYZ')).toBe('abc123XYZ');
    expect(embed.isYouTubeEmbedNavigation('https://www.youtube.com./embed/abc123')).toBe(true);

    const { joinTarget } = await import('../src/team/joinTarget');
    expect(joinTarget('Join code: ABC234-ABCDEFGHJK please')).toBe('/remote/ABC234-ABCDEFGHJK');
    expect(joinTarget('https://x/join?code=ABC234-ABCDEFGHJK&x=1')).toBe('/remote/ABC234-ABCDEFGHJK');
    expect(joinTarget(`code: ${SMALLCAP}-${SMALLCAP_SECRET}`)).toBe('/remote/ABC234-ABCDEFGHJK');
  });

  it('time/colour: spellings heal to one identity', async () => {
    const { canonicalTime, canonicalColour } = await import('../src/live/inputLimits');
    for (const t of ['7:30', '7.30', '7h30', '0730', '730', '7:30 AM', '\u06f7:\u06f3\u06f0']) {
      expect(canonicalTime(t)).toBe('7:30');
    }
    for (const t of ['19:30', '7:30 PM', '7:30pm', '7.30 p.m.', '\u06f7:\u06f3\u06f0 \u0634\u0627\u0645', '7:30 \u0645']) {
      expect(canonicalTime(t)).toBe('19:30');
    }
    expect(canonicalTime('24:00')).toBe('');
    expect(canonicalTime('7:60')).toBe('');
    expect(canonicalTime('soon')).toBe('');

    const pre = await import('../src/live/preStart');
    expect(pre.scheduledTimeText('7.30 pm')).toBe('7:30 PM');
    expect(pre.scheduledTimeText('\u06f7:\u06f3\u06f0 \u0634\u0627\u0645')).toBe('7:30 PM');

    const sync = await import('../src/live/sync');
    const snap = {
      v: 1, updatedAt: Date.now(), designId: 'stadium', teamColours: ['#111', '#222'],
      scheduledTime: '7.30 pm', setup, events: [],
    };
    expect(sync.isSnapshot(snap)).toBe(true);
    expect(sync.cleanLiveSnapshot(snap as never).scheduledTime).toBe('19:30');

    expect(canonicalColour('#111')).toBe('#111111');
    expect(canonicalColour('rgb(17,17,17)')).toBe('#111111');
    expect(canonicalColour('black')).toBe('#000000');
    const clash = await import('../src/design/clash');
    expect(clash.coloursClash('#111', 'rgb(17,17,17)')).toBe(true);
    expect(clash.coloursClash('red', '#FF0000')).toBe(true);
    expect(clash.coloursClash('#111111', '#EEEEEE')).toBe(false);
  });

  it('storage: boolean/number-as-text and time spellings heal on load', async () => {
    disk.set('cwm:match:m1', JSON.stringify({
      setup: {
        ...setup,
        rules: { ballsPerOver: '\u06f6', wideRuns: '1', noBallRuns: 1, freeHit: 'yes', lastManStands: 'off' },
      },
      events: [], liveCode: 'ABC234', designId: 'stadium',
      teamColours: ['#111111', '#222222'], createdAt: 1, updatedAt: 1,
      public: 'true', scheduledDay: Date.now() + 86_400_000, scheduledTime: '7.30 pm',
    }));
    disk.set('cwm:matches', JSON.stringify(['m1']));
    const matches = await import('../src/store/matches');
    await matches.loadMatches();
    const m = matches.getMatch('m1');
    expect(m?.setup.rules).toMatchObject({ ballsPerOver: 6, wideRuns: 1, freeHit: true, lastManStands: false });
    expect(m?.public).toBe(true);
    expect(m?.scheduledTime).toBe('19:30');
  });

  it('sweep 2: numeric/boolean-as-text stored events heal; wire stays strict', async () => {
    const sync = await import('../src/live/sync');
    // The wire validator refuses text-typed numbers (app-generated JSON
    // carries real types); the stored-event rebuild heals the same copy.
    expect(sync.isSnapshot({
      v: 1, updatedAt: Date.now(), designId: 'stadium', teamColours: ['#111', '#222'],
      setup, events: [{ type: 'ball', runs: '4' }],
    })).toBe(false);
    expect(sync.cleanMatchEvent({ type: 'ball', runs: '\u06f4', boundary: 'yes', speedKmh: '132' }))
      .toEqual({ type: 'ball', runs: 4, boundary: true, speedKmh: 132 });
    expect(sync.cleanMatchEvent({ type: 'batter', player: 'p1', onStrike: 'on' }))
      .toEqual({ type: 'batter', player: 'p1', onStrike: true });
  });

  it('sweep 3: page cleaners/tournament numeric-text and license base64 forms', async () => {
    const now = Date.now();

    const teamPage = await import('../src/live/teamPage');
    const page = {
      v: '1', kind: 'team', code: 'ABC234', name: 'Alpha', colour: '#111',
      record: { played: '3', won: '۲', lost: 1, tied: 0, noResult: 0 },
      squad: ['Ali'], players: [{ name: 'Ali', matches: '3', runs: '120', wickets: 2, highest: '50', bestBowling: null, form: '' }],
      results: [], fixtures: [], updatedAt: String(now),
    };
    expect(teamPage.cleanTeamPage(page as never)).toMatchObject({
      v: 1, updatedAt: now, record: { played: 3, won: 2 },
    });
    expect(teamPage.cleanTeamPage(page as never).players[0]).toMatchObject({ matches: 3, runs: 120 });

    const tp = await import('../src/live/tournamentPage');
    const tpage = {
      v: '1', kind: 'tournament', code: 'ABC234', name: 'Cup', overs: '10', format: 'league',
      series: 'yes', teams: [{ name: 'Alpha', short: 'AA' }],
      tables: [{ group: null, rows: [{ name: 'Alpha', played: '2', won: 2, lost: 0, tied: 0, noResult: 0, points: '4', nrr: '+1.25' }] }],
      results: [], fixtures: [], liveCodes: [], updatedAt: String(now),
    };
    expect(tp.cleanTournamentPage(tpage as never)).toMatchObject({ v: 1, overs: 10, series: true, updatedAt: now });
    expect(tp.cleanTournamentPage(tpage as never).tables[0]?.rows[0]).toMatchObject({ played: 2, points: 4, nrr: 1.25 });

    const tournaments = await import('../src/store/tournaments');
    const added = await tournaments.importStoredTournaments([{
      id: 't1', name: 'Cup', overs: '10', createdAt: String(now), isPublic: 'yes',
      teams: [{ id: 'a', name: 'Alpha', short: 'AL' }, { id: 'b', name: 'Bravo', short: 'BR' }],
      fixtures: [{ id: 'f1', round: '۱', home: 'a', away: 'b' }],
    } as never]);
    expect(added).toBe(1);
    expect(tournaments.allTournaments()[0]).toMatchObject({ overs: 10, createdAt: now, isPublic: true });
    expect(tournaments.allTournaments()[0]?.fixtures[0]?.round).toBe(1);

    // License: standard-base64 signature (with padding), dashed date and a
    // small-cap device code are the same code.
    const ed = await import('@noble/ed25519');
    const { sha512 } = await import('@noble/hashes/sha2');
    ed.etc.sha512Sync = (...m: Uint8Array[]) => sha512(ed.etc.concatBytes(...m));
    const priv = ed.utils.randomPrivateKey();
    const pub = Buffer.from(ed.getPublicKey(priv)).toString('hex');
    const sig = Buffer.from(ed.sign(new TextEncoder().encode('cwm-pro|M4KQ-7X2R-9D|20991231'), priv)).toString('base64');
    const { checkCode } = await import('../src/pro/license');
    expect(checkCode(`CWM1.2099-12-31.${sig}`, 'M4KQ-7X2R-9D', pub)).toBe(Date.UTC(2099, 11, 31, 23, 59, 59));
  });

  it('sweep 4: fb relay sanitize and ads storage numeric/boolean text', async () => {
    const protocol = await import('../src/team/protocol');
    const now = Date.now();
    const snap = protocol.sanitizeFbChatRelaySnapshot({
      status: 'live', notice: null, at: String(now), epoch: String(now - 1000),
      messages: [{ id: 'm1', author: 'Ali', text: 'Great shot', at: String(now), mine: 'yes' }],
    });
    expect(snap).toMatchObject({ at: now, epoch: now - 1000 });
    expect(snap?.messages[0]).toMatchObject({ at: now, mine: true });

    disk.set('cwm:broadcast-ads', JSON.stringify({
      tickerOn: 'yes', graphicSoundsOn: 'off', endOfOverGraphic: 'no',
      tickerSpot: { x: '0.5', y: '\u06f0.\u06f2\u06f5' }, ads: [],
    }));
    const ads = await import('../src/store/broadcastAds');
    await ads.loadBroadcastAds();
    expect(ads.getBroadcastAds()).toMatchObject({
      tickerOn: true, graphicSoundsOn: false, endOfOverGraphic: false,
      tickerSpot: { x: 0.5, y: 0.25 },
    });
  });

  it('sweep 5: stored recent stamp numeric text; ball event heals in apply', async () => {
    const now = Date.now();
    disk.set('cwm:recentJoins', JSON.stringify([
      { code: 'ABC234-ABCDEFGHJK', title: 'A v B', at: String(now) },
    ]));
    const recent = await import('../src/team/recent');
    expect((await recent.loadRecentJoins())[0]?.at).toBe(now);

    const { applyCommand } = await import('../src/team/apply');
    const seen: unknown[] = [];
    const deps = {
      count: () => 3,
      record: (ev: unknown, base: number) => { seen.push(['record', ev, base]); return Promise.resolve(null); },
      undo: () => Promise.resolve(null),
      camera: () => {},
      suggestSpeed: () => {},
      announceCamera: () => {},
      reportAngle: () => {},
    };
    expect(await applyCommand(
      { op: 'ball', base: 3, ev: { type: 'ball', runs: '\u06f4' } } as never, deps as never,
    )).toEqual({ ok: true });
    expect(seen).toContainEqual(['record', { type: 'ball', runs: 4 }, 3]);
  });

  it('sweep 6: topic empty levels, braced id, quoted stream key', async () => {
    const { canonicalTopic } = await import('../src/live/mqtt');
    expect(canonicalTopic('/cricketwithmoosa//v1/ABC234/cmd/')).toBe('cricketwithmoosa/v1/ABC234/cmd');
    expect(canonicalTopic('cricketwithmoosa/v1/team/+')).toBe('cricketwithmoosa/v1/team/+');
    const { canonicalId } = await import('../src/live/inputLimits');
    expect(canonicalId('{m1}')).toBe('m1');
    const streamKeys = await import('../src/store/streamKeys');
    expect(streamKeys.ingestUrls({ youtube: '"abcd-1234/"', facebook: '' })[0])
      .toBe('rtmp://a.rtmp.youtube.com/live2/abcd-1234');
  });

  it('sweep 7: ISO stored stamps and unit-suffixed numbers', async () => {
    const { canonicalNumber, canonicalStamp } = await import('../src/live/inputLimits');
    expect(canonicalNumber('10 overs')).toBe(10);
    expect(canonicalNumber('132 km/h')).toBe(132);
    expect(canonicalNumber('50%')).toBe(50);
    expect(canonicalStamp('2026-12-20T17:30:00.000Z')).toBe(Date.UTC(2026, 11, 20, 17, 30));
    disk.set('cwm:match:m1', JSON.stringify({
      setup: { ...setup, overs: '10 overs' }, events: [], liveCode: 'ABC234', designId: 'stadium',
      teamColours: ['#111111', '#222222'],
      createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-02T00:00:00.000Z',
    }));
    disk.set('cwm:matches', JSON.stringify(['m1']));
    const matches = await import('../src/store/matches');
    await matches.loadMatches();
    expect(matches.getMatch('m1')?.setup.overs).toBe(10);
    expect(matches.getMatch('m1')?.createdAt).toBe(Date.UTC(2026, 11, 1));
  });

  it('sweep 8: backup/voice version-as-text files restore', async () => {
    const backup = await import('../src/store/backup');
    const result = await backup.importBackup(JSON.stringify({
      kind: 'cricket-with-moosa-backup', v: '\u06f1', exportedAt: 1, matches: [], tournaments: [],
    }));
    expect(result.importedMatches).toBe(0);
    const voice = await import('../src/store/voiceClips');
    const added = await voice.restoreFrom(JSON.stringify({
      kind: 'cricket-voice-clips', v: '1', lines: {}, names: { Ali: 'data:audio/mp4;base64,AAAA' },
    }));
    expect(added).toBe(1);
  });
});
