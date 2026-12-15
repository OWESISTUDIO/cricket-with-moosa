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

// Canonical-identity variants beyond pass 39 (combined/skipper/dagger role
// markers, numbered/emoji/labelled links incl. the share text's own lines,
// value-first join labels, o'clock/half-seven/baj-kar/dedh-dhai times,
// rec2020/a98/prophoto + alpha + color-mix colours, currency/scale-word
// numbers, please/thanks/karo booleans, compact-separator and Urdu-month
// stamps) plus a NEW wire-strict sweep: the new phrase times and
// text-typed nested fields are refused on the public wire, never healed
// (stored copies and signed/locked helper channels still heal).
const rules = { ballsPerOver: 6, wideRuns: 1, noBallRuns: 1, freeHit: true, lastManStands: false };
const setup = {
  id: 'm1', title: 'A v B', overs: 10, battingFirst: 0 as const, rules,
  teams: [
    { name: 'Alpha Aces', short: 'AA', players: [{ id: 'p1', name: 'Ali' }] },
    { name: 'Bravo', short: 'BR', players: [{ id: 'p2', name: 'Zain' }] },
  ],
};

describe('remote/storage pass 40D', () => {
  it('name/link/join: C+WK/skipper/dagger roles, numbered/emoji/label links, value-first join', async () => {
    const { nameKeyOf, uniqueNames, cleanWatchLinks, isWatchLinks, canonicalTrim } = await import('../src/live/inputLimits');
    for (const n of ['Ali (C+WK)', 'Ali [C+WK]', '(C+WK) Ali', 'Ali (wk) †', 'Ali† (c)', 'Ali (c)†',
      'Captain Ali', 'WK Ali', 'Skipper Ali', 'Ali (skipper)', 'Ali - skipper', 'Ali | captain',
      'Ali: captain', 'Ali (stand-in captain)', 'Ali (acting captain)', 'Ali - acting captain',
      'Vice-captain Ali', 'Ali (c+vc+wk)']) {
      expect(nameKeyOf(n)).toBe(nameKeyOf('Ali'));
    }
    expect(uniqueNames(['Captain Ali', 'Ali'])).toBe(false);
    expect(nameKeyOf('Captain')).toBe('captain');

    for (const wrapped of [
      '1. https://youtube.com/watch?v=abc123',
      '1) https://youtube.com/watch?v=abc123',
      '👉 https://youtube.com/watch?v=abc123',
      'Stream: https://youtube.com/watch?v=abc123',
      'Live link: https://youtube.com/watch?v=abc123',
      'YouTube link: https://youtube.com/watch?v=abc123',
      'Watch here: https://youtube.com/watch?v=abc123',
      'Link - https://youtube.com/watch?v=abc123',
      'URL: https://youtube.com/watch?v=abc123',
      'Dekhen: https://youtube.com/watch?v=abc123',
      '▶️ Watch on YouTube: https://youtube.com/watch?v=abc123',
      '<a href=https://youtube.com/watch?v=abc123>Watch</a>',
      '<https://youtube.com/watch?v=abc123|Watch>',
      'https://youtube.com/watch?v=abc123 (YouTube)',
      '“https://youtube.com/watch?v=abc123”',
    ]) {
      expect(cleanWatchLinks([wrapped, ''])[0]).toBe('https://youtube.com/watch?v=abc123');
    }
    expect(isWatchLinks(['Stream: https://youtube.com/watch?v=abc123', ''])).toBe(true);
    expect(cleanWatchLinks(['', 'FB: https://fb.watch/abc123'])[1]).toBe('https://fb.watch/abc123');
    expect(cleanWatchLinks(['', 'Facebook link: https://fb.watch/abc123'])[1]).toBe('https://fb.watch/abc123');
    expect(cleanWatchLinks(['3) FB link: https://fb.watch/abc123', ''])).toEqual(['', 'https://fb.watch/abc123']);
    // The share text's live-score line copied back is that link.
    expect(canonicalTrim('📺 Live score: https://owesistudio.github.io/cricket-live/live/ABC234'))
      .toBe('https://owesistudio.github.io/cricket-live/live/ABC234');
    // Labels never launder an off-host link.
    expect(cleanWatchLinks(['Stream: https://youtube.com.evil.com/watch?v=abc123', ''])[0]).toBe('');
    expect(cleanWatchLinks(['1. https://evil-youtube.com/watch?v=abc123', ''])[0]).toBe('');
    expect(cleanWatchLinks(['<https://youtube.com.evil.com/watch?v=abc123|Watch>', ''])[0]).toBe('');

    const embed = await import('../src/live/youtubeEmbed');
    expect(embed.youTubeVideoId('1. https://youtu.be/abc123XYZ')).toBe('abc123XYZ');
    expect(embed.youTubeVideoId('▶️ Watch on YouTube: https://youtu.be/abc123XYZ')).toBe('abc123XYZ');

    const { joinTarget } = await import('../src/team/joinTarget');
    expect(joinTarget('ABC234 (live code), ABCDEFGHJK (secret)')).toBe('/remote/ABC234-ABCDEFGHJK');
    expect(joinTarget('ABCDEFGHJK (secret), ABC234 (live code)')).toBe('/remote/ABC234-ABCDEFGHJK');
    expect(joinTarget('Match: ABC234, Password: ABCDEFGHJK')).toBe('/remote/ABC234-ABCDEFGHJK');
    expect(joinTarget('Remote code: ABC234, Secret: ABCDEFGHJK')).toBe('/remote/ABC234-ABCDEFGHJK');
    // A label after the secret alone never invents a join out of it.
    expect(joinTarget('ABCDEFGHJK secret')).toBeNull();
    expect(joinTarget('ABCDEFGHJK (secret)')).toBeNull();
    expect(joinTarget('[ABC234] (live code) [ABCDEFGHJK] (secret)')).toBe('/remote/ABC234-ABCDEFGHJK');
    expect(joinTarget('Password: ABCDEFGHJK')).toBeNull();
    expect(joinTarget('(secret) ABCDEFGHJK')).toBeNull();
    expect(joinTarget('ABCDEFGHJK joined')).toBeNull();
    expect(joinTarget('Match: ABC234')).toBeNull();
    expect(joinTarget('**ABC234** (live code), **ABCDEFGHJK** (secret)')).toBe('/remote/ABC234-ABCDEFGHJK');
  });

  it('time/colour: o\'clock/half-seven/baj-kar/dedh-dhai, wide-gamut/alpha/color-mix', async () => {
    const { canonicalTime, canonicalColour, healColour } = await import('../src/live/inputLimits');
    expect(canonicalTime("7 o'clock pm")).toBe('19:00');
    expect(canonicalTime("seven o'clock in the evening")).toBe('19:00');
    expect(canonicalTime('half seven pm')).toBe('19:30');
    expect(canonicalTime('saat baj kar tees minute shaam')).toBe('19:30');
    expect(canonicalTime('7 baj kar 30 minute shaam')).toBe('19:30');
    expect(canonicalTime('saat bajne mein das minute shaam')).toBe('18:50');
    expect(canonicalTime('dedh baje dopahar')).toBe('13:30');
    expect(canonicalTime('dhai baje dopahar')).toBe('14:30');
    expect(canonicalTime('dedh baje raat')).toBe('1:30');
    expect(canonicalTime('1:30 raat')).toBe('1:30');
    expect(canonicalTime('2:30 رات')).toBe('2:30');
    expect(canonicalTime('9:30 رات')).toBe('21:30');
    expect(canonicalTime('sava saat shaam')).toBe('19:15');
    expect(canonicalTime('poune aath shaam')).toBe('19:45');
    expect(canonicalTime('sadhe saat shaam')).toBe('19:30');
    expect(canonicalTime('7:30 pm onwards')).toBe('19:30');
    expect(canonicalTime('7:30-ish pm')).toBe('19:30');
    expect(canonicalTime('sharp 7:30 pm')).toBe('19:30');

    const pre = await import('../src/live/preStart');
    expect(pre.scheduledTimeText('half seven pm')).toBe('7:30 PM');
    expect(pre.scheduledTimeText("seven o'clock in the evening")).toBe('7:00 PM');

    expect(canonicalColour('color(rec2020 1 0 0)')).toBe('#FF0000');
    expect(canonicalColour('color(a98-rgb 1 0 0)')).toBe('#FF0000');
    expect(canonicalColour('color(prophoto-rgb 1 0 0)')).toBe('#FF0000');
    expect(canonicalColour('color(rec2020 0 0 0)')).toBe('#000000');
    // Alpha-zero is transparent; a partial alpha is ignored (pass 37).
    expect(canonicalColour('rgba(255,0,0,0)')).toBe('#00000000');
    expect(canonicalColour('rgb(255 0 0 / 0%)')).toBe('#00000000');
    expect(canonicalColour('hsl(0 100% 50% / 0)')).toBe('#00000000');
    expect(canonicalColour('#ff000000')).toBe('#00000000');
    expect(canonicalColour('rgba(255,0,0,0.5)')).toBe('#FF0000');
    expect(canonicalColour('hsl(0 100% 50% / 50%)')).toBe('#FF0000');
    expect(canonicalColour('color-mix(in srgb, red 50%, blue)')).toBe('#800080');
    expect(canonicalColour('color-mix(in srgb, #ff0000, #0000ff)')).toBe('#800080');
    expect(canonicalColour('color-mix(in srgb, red 25%, blue)')).toBe('#4000BF');
    expect(healColour('color-mix(in srgb, red, blue)')).toBe('#800080');
    expect(healColour('color(rec2020 1 0 0)')).toBe('#FF0000');
    const clash = await import('../src/design/clash');
    expect(clash.coloursClash('color(rec2020 1 0 0)', 'red')).toBe(true);
    expect(clash.coloursClash('rgba(255,0,0,0.5)', 'red')).toBe(true);
    expect(clash.coloursClash('rgba(255,0,0,0)', 'black')).toBe(false);
    expect(clash.coloursClash('transparent', 'black')).toBe(false);
  });

  it('number/bool/stamp: currency/scale words, please/thanks/karo, compact/Urdu-month', async () => {
    const { canonicalNumber, canonicalBool, canonicalStamp } = await import('../src/live/inputLimits');
    expect(canonicalNumber('half a dozen')).toBe(6);
    expect(canonicalNumber('1.5 dozen')).toBe(18);
    expect(canonicalNumber('Rs100')).toBe(100);
    expect(canonicalNumber('Rs.100')).toBe(100);
    expect(canonicalNumber('PKR500')).toBe(500);
    expect(canonicalNumber('100rs')).toBe(100);
    expect(canonicalNumber('$100')).toBe(100);
    expect(canonicalNumber('10k+')).toBe(10_000);
    expect(canonicalNumber('10 thousand')).toBe(10_000);
    expect(canonicalNumber('2 hundred')).toBe(200);
    // The currency suffix must not eat the "rs" of "overs".
    expect(canonicalNumber('10 overs')).toBe(10);
    expect(canonicalNumber('das overs')).toBe(10);
    expect(canonicalNumber('2.5k overs')).toBe(2500);

    expect(canonicalBool('yes please')).toBe(true);
    expect(canonicalBool('haan zaroor')).toBe(true);
    expect(canonicalBool('done')).toBe(true);
    expect(canonicalBool('confirmed')).toBe(true);
    expect(canonicalBool('enable karo')).toBe(true);
    expect(canonicalBool('on karo')).toBe(true);
    expect(canonicalBool('chalu')).toBe(true);
    expect(canonicalBool('✅ yes')).toBe(true);
    expect(canonicalBool('no thanks')).toBe(false);
    expect(canonicalBool('nahi nahi')).toBe(false);
    expect(canonicalBool('sahi nahi hai')).toBe(false);
    expect(canonicalBool('theek nahi')).toBe(false);
    expect(canonicalBool('not allowed')).toBe(false);
    expect(canonicalBool('not enabled')).toBe(false);
    expect(canonicalBool('off karo')).toBe(false);
    expect(canonicalBool('band karo')).toBe(false);
    expect(canonicalBool('✖')).toBe(false);
    expect(canonicalBool('nahi, shukriya')).toBe(false);
    expect(canonicalBool('not done')).toBe(false);
    expect(canonicalBool('band hai')).toBe(false);
    expect(canonicalBool('chalu hai')).toBe(true);
    expect(canonicalBool('confirm karo')).toBe(true);
    expect(canonicalBool('ji, confirm karo')).toBe(true);
    expect(canonicalBool('mana karo')).toBe(false);
    expect(canonicalBool('nahi, bilkul nahi')).toBe(false);
    expect(canonicalBool('hai')).toBeUndefined();

    const evening = new Date(2026, 11, 20, 19, 30).getTime();
    expect(canonicalStamp('20261220_1930')).toBe(evening);
    expect(canonicalStamp('20261220-1930')).toBe(evening);
    expect(canonicalStamp('20261220T19:30')).toBe(evening);
    expect(canonicalStamp('20 دسمبر 2026')).toBe(new Date(2026, 11, 20).getTime());
    expect(canonicalStamp('20 دسمبر 2026, 7:30 pm')).toBe(evening);
    expect(canonicalStamp('20261220_2560')).toBeNaN();
  });

  it('storage: phrase/compact/labelled copies heal on load, colours to hex', async () => {
    disk.set('cwm:match:m1', JSON.stringify({
      setup: {
        ...setup, overs: 'half a dozen',
        rules: { ballsPerOver: '6', wideRuns: 1, noBallRuns: 1, freeHit: 'yes please', lastManStands: 'no thanks' },
      },
      events: [{ type: 'ball', runs: '4', boundary: '✅ yes' }],
      liveCode: 'ABC234', designId: 'stadium',
      teamColours: ['color-mix(in srgb, red, blue)', 'color(rec2020 1 0 0)'],
      createdAt: '20261210_1930', updatedAt: Date.now(),
      public: 'done', scheduledDay: '20261221', scheduledTime: 'half seven pm',
      watch: ['1. https://youtube.com/watch?v=abc123', 'FB: https://fb.watch/abc123'],
    }));
    disk.set('cwm:matches', JSON.stringify(['m1']));
    const matches = await import('../src/store/matches');
    await matches.loadMatches();
    const m = matches.getMatch('m1');
    expect(m?.setup.overs).toBe(6);
    expect(m?.setup.rules).toMatchObject({ ballsPerOver: 6, freeHit: true, lastManStands: false });
    expect(m?.events).toEqual([{ type: 'ball', runs: 4, boundary: true }]);
    expect(m?.teamColours).toEqual(['#800080', '#FF0000']);
    expect(m?.createdAt).toBe(new Date(2026, 11, 10, 19, 30).getTime());
    expect(m?.public).toBe(true);
    expect(m?.scheduledDay).toBe(new Date(2026, 11, 21).getTime());
    expect(m?.scheduledTime).toBe('19:30');
    expect(m?.watch).toEqual(['https://youtube.com/watch?v=abc123', 'https://fb.watch/abc123']);
  });

  it('wire strict: new phrase times and text-typed nested fields are refused', async () => {
    const sync = await import('../src/live/sync');
    const now = Date.now();
    const snap = {
      v: 1, updatedAt: now, designId: 'stadium', teamColours: ['#111', '#222'],
      setup, events: [],
    };
    expect(sync.isSnapshot(snap)).toBe(true);
    for (const t of ['19:30', '7.30 pm', '0730', '7pm', '7:30p']) {
      expect(sync.isSnapshot({ ...snap, scheduledTime: t })).toBe(true);
    }
    for (const t of ['half seven', "seven o'clock", 'dhai baje', '7ish', '7:30 onwards', 'saat baj kar tees']) {
      expect(sync.isSnapshot({ ...snap, scheduledTime: t })).toBe(false);
    }
    // A wide-gamut colour spelling on the wire cleans to its hex; a
    // color-mix longer than the wire colour cap is refused, not healed.
    expect(sync.isSnapshot({ ...snap, teamColours: ['color(rec2020 1 0 0)', '#222'] })).toBe(true);
    expect(sync.cleanLiveSnapshot({
      ...snap, teamColours: ['color(rec2020 1 0 0)', 'rgba(255,0,0,0.5)'],
    } as never).teamColours).toEqual(['#FF0000', '#FF0000']);
    expect(sync.isSnapshot({ ...snap, teamColours: ['color-mix(in srgb, red 50%, blue)', '#222'] })).toBe(false);
    // Duplicate players under the new role spellings are one player.
    const dupSetup = {
      ...setup,
      teams: [
        { name: 'Alpha Aces', short: 'AA', players: [{ id: 'p1', name: 'Captain Ali' }, { id: 'p3', name: 'Ali (C+WK)' }] },
        setup.teams[1],
      ],
    };
    expect(sync.isSnapshot({ ...snap, setup: dupSetup })).toBe(false);
    expect(sync.isSnapshot({ ...snap, setup: { ...setup, toss: { winner: '0', chose: 'bat' } } })).toBe(false);
    expect(sync.isSnapshot({ ...snap, setup: { ...setup, targetOverride: '180' } })).toBe(false);
    expect(sync.isSnapshot({ ...snap, events: [{ type: 'ball', runs: 4, speedKmh: '130' }] })).toBe(false);
    expect(sync.isSnapshot({ ...snap, events: [{ type: 'ball', runs: 4, boundary: 'yes please' }] })).toBe(false);
    expect(sync.isSnapshot({
      ...snap, highlights: [{ kind: 'four', over: '1.1', text: 'Four!', t: '60' }],
    })).toBe(false);
    expect(sync.isSnapshot({
      ...snap,
      poll: {
        id: 'p', question: 'Who?', options: ['Ali (C+WK)', 'Ali'], counts: [0, 0],
        status: 'open', startedAt: now, updatedAt: now,
      },
    })).toBe(false);
    // A labelled watch link heals on the wire; an off-host one refuses.
    expect(sync.isSnapshot({ ...snap, watch: ['Stream: https://youtube.com/watch?v=abc123', ''] })).toBe(true);
    expect(sync.isSnapshot({ ...snap, watch: ['Stream: https://youtube.com.evil.com/watch?v=abc123', ''] })).toBe(false);

    const card = {
      v: 1, code: 'ABC234', title: 'A v B', overs: 10, score: '', updatedAt: now,
      teams: [
        { name: 'Alpha', short: 'AA', colour: 'color-mix(in srgb, red, blue)' },
        { name: 'Bravo', short: 'BR', colour: 'color(rec2020 1 0 0)' },
      ],
    };
    expect(sync.isCard(card)).toBe(true);
    expect(sync.cleanPublicCard(JSON.parse(JSON.stringify(card))).teams.map((t) => t.colour))
      .toEqual(['#800080', '#FF0000']);
    expect(sync.isCard({ ...card, lastScoringAt: 'now' })).toBe(false);

    const teamPage = await import('../src/live/teamPage');
    const page = {
      v: 1, kind: 'team', code: 'ABC234', name: 'Alpha', colour: 'color-mix(in srgb, red, blue)',
      record: { played: 1, won: 1, lost: 0, tied: 0, noResult: 0 },
      topScorer: { name: 'Ali', runs: 50 },
      squad: ['Ali'], players: [], results: [], fixtures: [], updatedAt: now,
    };
    expect(teamPage.isTeamPage(page)).toBe(true);
    expect(teamPage.isTeamPage({ ...page, topScorer: { name: 'Ali', runs: '50' } })).toBe(false);
    expect(teamPage.cleanTeamPage(JSON.parse(JSON.stringify(page))).colour).toBe('#800080');

    const tourn = await import('../src/live/tournamentPage');
    const tpage = {
      v: 1, kind: 'tournament', code: 'ABC234', name: 'Cup', overs: 10, format: 'league',
      series: false, teams: [], results: [], fixtures: [], liveCodes: ['ABC234'],
      tables: [{
        group: null,
        rows: [{ name: 'Alpha', played: 1, won: 1, lost: 0, tied: 0, noResult: 0, points: 2, nrr: 0.5 }],
      }],
      liveScoring: { ABC234: now }, updatedAt: now,
    };
    expect(tourn.isTournamentPage(tpage)).toBe(true);
    const badRow = JSON.parse(JSON.stringify(tpage)) as typeof tpage;
    (badRow.tables[0]?.rows[0] as { points: unknown }).points = '2';
    expect(tourn.isTournamentPage(badRow)).toBe(false);
    const badNrr = JSON.parse(JSON.stringify(tpage)) as typeof tpage;
    (badNrr.tables[0]?.rows[0] as { nrr: unknown }).nrr = '0.5';
    expect(tourn.isTournamentPage(badNrr)).toBe(false);
    expect(tourn.isTournamentPage({ ...tpage, liveScoring: { ABC234: 'now' } })).toBe(false);

    const poll = await import('../src/live/poll');
    const vote = { v: 1, code: 'ABC234', pollId: 'p1', voter: 'v1', option: 1, at: now };
    expect(poll.isPollVote({ ...vote, option: true }, 'ABC234')).toBe(false);
    expect(poll.isPollVote({ ...vote, at: '20 Dec 2026' }, 'ABC234')).toBe(false);

    // A signed remote ball heals the new bool spelling like a stored copy.
    const { applyCommand } = await import('../src/team/apply');
    let recorded: unknown = null;
    const deps = {
      count: () => 0,
      record: (ev: unknown) => { recorded = ev; return Promise.resolve(null); },
      undo: () => Promise.resolve(null),
      camera: () => {}, suggestSpeed: () => {}, announceCamera: () => {}, reportAngle: () => {},
    };
    expect((await applyCommand({ op: 'ball', base: 0, ev: { type: 'ball', runs: '4', boundary: 'yes please' } } as never, deps as never)).ok).toBe(true);
    expect(recorded).toEqual({ type: 'ball', runs: 4, boundary: true });
  });

  it('wire strict: locked orders drop text-typed nested fields; relay text heals', async () => {
    const proto = await import('../src/team/protocol');
    const now = Date.now();
    const keys = proto.teamKeys('ABC234', 'ABCDEFGHJK');
    const nonce = new Uint8Array(24).fill(3);
    const order = proto.openCam(keys, proto.lockCam(keys, {
      urls: ['', ''], live: true, at: now,
      feed: { role: 'main', listenPort: '8080', width: '1920', height: 1080 },
      cameras: [{ id: 'cam1', role: 'main' }, { id: 'cam2', role: 'second' }],
      ticker: { on: 'yes please', text: 'Hi', pos: 'top' },
      sponsorBug: { id: 'ad1', corner: 'top-left' },
    } as never, nonce));
    expect(order?.feed).toEqual({ role: 'main', height: 1080 });
    expect(order?.ticker).toBeUndefined();
    expect(order?.sponsorBug).toBeUndefined();
    expect(order?.cameras).toEqual([{ id: 'cam1', role: 'main' }, { id: 'cam2', role: 'second' }]);
    expect(proto.readCameraControl({ ticker: { on: 'yes', text: 'Hi', pos: 'top' } } as never, now)).toBeNull();
    expect(proto.readCameraControl({ endOfOver: 'done' } as never, now)).toBeNull();
    expect(proto.openCameraAds(keys, proto.lockCameraAds(keys, {
      ads: [{ id: 'a1', name: 'Ad', kind: 'image' }], active: 'a1', endOfOver: 'done',
    } as never, nonce))).toEqual({ ads: [{ id: 'a1', name: 'Ad', kind: 'image' }], active: 'a1' });

    // Chat relay (locked, secret-holder channel): the new bool/stamp
    // spellings heal like a stored copy.
    const relay = proto.sanitizeFbChatRelaySnapshot({
      status: 'live', notice: null, at: '20261220_1930',
      messages: [{ id: '1', author: 'A', text: 'hi', at: '20 دسمبر 2026', mine: 'yes please' }],
    });
    expect(relay?.at).toBe(new Date(2026, 11, 20, 19, 30).getTime());
    expect(relay?.messages[0]?.at).toBe(new Date(2026, 11, 20).getTime());
    expect(relay?.messages[0]?.mine).toBe(true);
    // Fresh-permutation sweeps of every area above (storage load,
    // embed/preStart/clash, snapshot/card/poll/page fields, locked
    // orders, apply paths) kept finding variants until the final two
    // consecutive sweeps found nothing new (clean, clean).
  });
});
