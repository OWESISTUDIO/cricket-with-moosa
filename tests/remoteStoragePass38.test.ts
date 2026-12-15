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

// Canonical-identity variants beyond pass 37 (negative-circled/decorated,
// wrapped links, labelled join, prefix/noon/baje time, modern CSS colour,
// ordinal/word/grouped number, enabled/check bool, slash/text/seconds
// stamp): Lisu fancy-text letters, role-marked/trademark names, markdown
// emphasis/spoiler and sentence-punctuated links, live/key/password and
// dash/pipe join labels, afternoon/Roman-Urdu dayparts, CSS-declaration
// and decimal colours, Roman-Urdu/mixed-fraction numbers, han/ji/nahi
// booleans and compact/microsecond/month-first stamps. Same identity,
// one slot. Wire validators stay type-strict: text-typed numbers/stamps
// on the wire are still refused, only stored copies heal.
const LISU = '\ua4ee\ua4d0\ua4da234'; // ꓮꓐꓚ234
const LISU_SECRET = '\ua4ee\ua4d0\ua4da\ua4d3\ua4f0\ua4e9\ua4d6\ua4e6\ua4d9\ua4d7';
const rules = { ballsPerOver: 6, wideRuns: 1, noBallRuns: 1, freeHit: true, lastManStands: false };
const setup = {
  id: 'm1', title: 'A v B', overs: 10, battingFirst: 0 as const, rules,
  teams: [
    { name: 'Alpha Aces', short: 'AA', players: [{ id: 'p1', name: 'Ali' }] },
    { name: 'Bravo', short: 'BR', players: [{ id: 'p2', name: 'Zain' }] },
  ],
};

describe('remote/storage pass 38D', () => {
  it('letters/name: Lisu fancy text, trademark and role-marked names', async () => {
    const protocol = await import('../src/team/protocol');
    expect(protocol.parseJoinCode(`${LISU}-${LISU_SECRET}`))
      .toEqual({ liveCode: 'ABC234', secret: 'ABCDEFGHJK' });
    expect(protocol.topics(LISU).cmd).toBe('cricketwithmoosa/v1/ABC234/cmd');
    const plain = protocol.teamKeys('ABC234', 'ABCDEFGHJK');
    const variant = protocol.teamKeys(LISU, LISU_SECRET);
    expect([...variant.mac]).toEqual([...plain.mac]);

    const { nameKeyOf, uniqueNames } = await import('../src/live/inputLimits');
    expect(nameKeyOf('Ali\u2122')).toBe(nameKeyOf('Ali'));
    expect(nameKeyOf('Ali\u2120')).toBe(nameKeyOf('Ali'));
    expect(nameKeyOf('Ali (c)')).toBe(nameKeyOf('Ali'));
    expect(nameKeyOf('Ali (wk)')).toBe(nameKeyOf('Ali'));
    expect(nameKeyOf('Ali [captain]')).toBe(nameKeyOf('Ali'));
    expect(uniqueNames(['Ali (c)', 'Ali'])).toBe(false);
    expect(nameKeyOf('__proto__')).toBe('__proto__');
  });

  it('link/join: emphasis/spoiler/punctuated links heal, lookalikes stay out; live/key labels join', async () => {
    const { cleanWatchLinks, isWatchLinks } = await import('../src/live/inputLimits');
    for (const wrapped of [
      '**https://youtube.com/watch?v=abc123**',
      '*https://youtube.com/watch?v=abc123*',
      '__https://youtube.com/watch?v=abc123__',
      '~~https://youtube.com/watch?v=abc123~~',
      '||https://youtube.com/watch?v=abc123||',
      '[https://youtube.com/watch?v=abc123]',
      '{https://youtube.com/watch?v=abc123}',
      'https://youtube.com/watch?v=abc123.',
      'https://youtube.com/watch?v=abc123,',
      'https://youtube.com/watch?v=abc123)',
      '"https://youtube.com/watch?v=abc123",',
    ]) {
      expect(cleanWatchLinks([wrapped, ''])[0]).toBe('https://youtube.com/watch?v=abc123');
    }
    expect(isWatchLinks(['**https://youtube.com/watch?v=abc123**', ''])).toBe(true);
    expect(cleanWatchLinks(['**https://youtube.com.evil.com/watch?v=abc123**', ''])[0]).toBe('');
    expect(cleanWatchLinks(['||https://evil-youtube.com/watch?v=abc123||', ''])[0]).toBe('');

    const embed = await import('../src/live/youtubeEmbed');
    expect(embed.youTubeVideoId('**https://youtu.be/abc123XYZ**')).toBe('abc123XYZ');
    expect(embed.youTubeVideoId('https://youtu.be/abc123XYZ.')).toBe('abc123XYZ');

    const { joinTarget } = await import('../src/team/joinTarget');
    expect(joinTarget('https://x/join?live=ABC234&key=ABCDEFGHJK')).toBe('/remote/ABC234-ABCDEFGHJK');
    expect(joinTarget('Live code: ABC234\nSecret code: ABCDEFGHJK')).toBe('/remote/ABC234-ABCDEFGHJK');
    expect(joinTarget('Join code ABC234, password ABCDEFGHJK')).toBe('/remote/ABC234-ABCDEFGHJK');
    expect(joinTarget('Live: ABC234 Secret: ABCDEFGHJK')).toBe('/remote/ABC234-ABCDEFGHJK');
    expect(joinTarget('Match code ABC234, key ABCDEFGHJK')).toBe('/remote/ABC234-ABCDEFGHJK');
    expect(joinTarget('Code - ABC234, Secret - ABCDEFGHJK')).toBe('/remote/ABC234-ABCDEFGHJK');
    expect(joinTarget('Secret - ABCDEFGHJK, Live - ABC234')).toBe('/remote/ABC234-ABCDEFGHJK');
    expect(joinTarget('Code | ABC234 | Secret | ABCDEFGHJK')).toBe('/remote/ABC234-ABCDEFGHJK');
    expect(joinTarget('Match join: ABC234 - ABCDEFGHJK')).toBe('/remote/ABC234-ABCDEFGHJK');
    expect(joinTarget('ABC234, ABCDEFGHJK')).toBe('/remote/ABC234-ABCDEFGHJK');
    // A watch code / secret alone still never joins.
    expect(joinTarget('Live: ABC234')).toBeNull();
    expect(joinTarget('Secret ABCDEFGHJK')).toBeNull();
    expect(joinTarget('key: ABCDEFGHJK')).toBeNull();
    expect(joinTarget('thanks ABCDEFGHJK')).toBeNull();
  });

  it('time/colour: afternoon/Roman-Urdu dayparts and CSS-declaration/decimal colours heal', async () => {
    const { canonicalTime, canonicalColour } = await import('../src/live/inputLimits');
    for (const t of ['at 7:30 pm', '~7:30 pm', 'approx 7:30 pm', '7:30 PM (PKT)', '7:30 in the evening',
      'evening at 7:30', '7_30 pm', '7,30 pm', 'shaam 7:30 baje', '7:30 baje sham']) {
      expect(canonicalTime(t)).toBe('19:30');
    }
    expect(canonicalTime('afternoon 3:30')).toBe('15:30');
    expect(canonicalTime('3:30 in afternoon')).toBe('15:30');
    expect(canonicalTime('dopahar 3:30')).toBe('15:30');
    expect(canonicalTime('subah 7:30')).toBe('7:30');
    expect(canonicalTime('raat 9:30')).toBe('21:30');
    expect(canonicalTime('19h')).toBe('19:00');
    expect(canonicalTime('7h pm')).toBe('19:00');
    expect(canonicalTime('2026-12-20')).toBe('');

    const pre = await import('../src/live/preStart');
    expect(pre.scheduledTimeText('shaam 7:30 baje')).toBe('7:30 PM');

    expect(canonicalColour('dark-blue')).toBe('#00008B');
    expect(canonicalColour('dark_blue')).toBe('#00008B');
    expect(canonicalColour('color: #111111 !important;')).toBe('#111111');
    expect(canonicalColour('background:#111111')).toBe('#111111');
    expect(canonicalColour('"#111111"')).toBe('#111111');
    expect(canonicalColour('(#111111)')).toBe('#111111');
    expect(canonicalColour('rgb(17.0, 17, 17)')).toBe('#111111');
    expect(canonicalColour('rgb(6.7%, 6.7%, 6.7%)')).toBe('#111111');
    expect(canonicalColour('hsl(.5turn 100% 50%)')).toBe('#00FFFF');
    expect(canonicalColour('color(srgb 0.0667 0.0667 0.0667)')).toBe('#111111');
    const clash = await import('../src/design/clash');
    expect(clash.coloursClash('dark-blue', '#00008B')).toBe(true);
    expect(clash.coloursClash('rgb(17.0,17,17)', '#111111')).toBe(true);
  });

  it('number/bool/stamp: Roman-Urdu/mixed-fraction numbers, han/ji booleans, compact/micro stamps', async () => {
    const { canonicalNumber, canonicalBool, canonicalStamp } = await import('../src/live/inputLimits');
    expect(canonicalNumber('das')).toBe(10);
    expect(canonicalNumber('bees')).toBe(20);
    expect(canonicalNumber('\u062f\u0633')).toBe(10);
    expect(canonicalNumber('first')).toBe(1);
    expect(canonicalNumber('a hundred')).toBe(100);
    expect(canonicalNumber('dozen')).toBe(12);
    expect(canonicalNumber('10 overs.')).toBe(10);
    expect(canonicalNumber('10 ov.')).toBe(10);
    expect(canonicalNumber('10-over')).toBe(10);
    expect(canonicalNumber('10 over match')).toBe(10);
    expect(canonicalNumber('[10]')).toBe(10);
    expect(canonicalNumber('"10"')).toBe(10);
    expect(canonicalNumber('~10')).toBe(10);
    expect(canonicalNumber('50 percent')).toBe(50);
    expect(canonicalNumber('1\u00bd')).toBe(1.5);
    expect(canonicalNumber('1 1/2')).toBe(1.5);
    expect(canonicalNumber('1 000,50')).toBe(1000.5);
    expect(canonicalNumber('(10)')).toBe(-10);
    expect(canonicalNumber('banana')).toBeNaN();

    expect(canonicalBool('han')).toBe(true);
    expect(canonicalBool('ji')).toBe(true);
    expect(canonicalBool('ji haan')).toBe(true);
    expect(canonicalBool('\u062c\u06cc \u06c1\u0627\u06ba')).toBe(true);
    expect(canonicalBool('nahi')).toBe(false);
    expect(canonicalBool('nahin')).toBe(false);
    expect(canonicalBool('yep')).toBe(true);
    expect(canonicalBool('nope')).toBe(false);
    expect(canonicalBool('\u2612')).toBe(false);
    expect(canonicalBool('01')).toBe(true);
    expect(canonicalBool('1.00')).toBe(true);
    expect(canonicalBool('*true*')).toBe(true);
    expect(canonicalBool('maybe')).toBeUndefined();

    const day = new Date(2026, 11, 20).getTime();
    expect(canonicalStamp('20261220')).toBe(day);
    expect(canonicalStamp('12/20/2026')).toBe(day);
    expect(canonicalStamp('20 Dec 26')).toBe(day);
    expect(canonicalStamp('Dec. 20, 2026')).toBe(day);
    expect(canonicalStamp('20 Dec, 2026')).toBe(day);
    expect(canonicalStamp('2026/Dec/20')).toBe(day);
    expect(canonicalStamp('Dec/20/2026')).toBe(day);
    expect(canonicalStamp('20 Dec 2026, 7:30 pm')).toBe(new Date(2026, 11, 20, 19, 30).getTime());
    expect(canonicalStamp('31/02/2026')).toBeNaN();
    const ms = Date.now();
    expect(canonicalStamp(ms * 1000)).toBe(ms);
    expect(canonicalStamp(String(ms * 1000))).toBe(ms);
    expect(canonicalStamp(1)).toBe(1);
  });

  it('storage: Roman-Urdu/compact/micro copies heal on load; wire stays type-strict', async () => {
    const ms = Date.now();
    disk.set('cwm:match:m1', JSON.stringify({
      setup: {
        ...setup, overs: 'das',
        rules: { ballsPerOver: 'chhe', wideRuns: 'first', noBallRuns: 1, freeHit: 'ji haan', lastManStands: 'nahi' },
      },
      events: [], liveCode: LISU, designId: 'stadium',
      teamColours: ['#111111', '#222222'],
      createdAt: '10 Dec 26', updatedAt: ms * 1000,
      public: 'yep', scheduledDay: '20261221', scheduledTime: 'shaam 7:30 baje',
    }));
    disk.set('cwm:matches', JSON.stringify(['m1']));
    const matches = await import('../src/store/matches');
    await matches.loadMatches();
    const m = matches.getMatch('m1');
    expect(m?.setup.overs).toBe(10);
    expect(m?.setup.rules).toMatchObject({ ballsPerOver: 6, wideRuns: 1, freeHit: true, lastManStands: false });
    expect(m?.liveCode).toBe('ABC234');
    expect(m?.public).toBe(true);
    expect(m?.scheduledTime).toBe('19:30');
    expect(m?.createdAt).toBe(new Date(2026, 11, 10).getTime());
    expect(m?.updatedAt).toBe(ms);

    const tournaments = await import('../src/store/tournaments');
    const added = await tournaments.importStoredTournaments([{
      id: 't1', name: 'Cup', overs: 'bees', createdAt: ms * 1000, isPublic: 'han',
      teams: [{ id: 'a', name: 'Alpha', short: 'AL' }, { id: 'b', name: 'Bravo', short: 'BR' }],
      fixtures: [{ id: 'f1', round: 'first', home: 'a', away: 'b' }],
    } as never]);
    expect(added).toBe(1);
    expect(tournaments.allTournaments()[0]).toMatchObject({ overs: 20, createdAt: ms, isPublic: true });
    expect(tournaments.allTournaments()[0]?.fixtures[0]?.round).toBe(1);

    disk.set('cwm:recentJoins', JSON.stringify([
      { code: 'ABC234-ABCDEFGHJK', title: 'A v B', at: ms * 1000 },
    ]));
    const recent = await import('../src/team/recent');
    expect((await recent.loadRecentJoins())[0]?.at).toBe(ms);

    // Wire: the same spellings as text-typed fields are still refused —
    // app-generated JSON carries real types (pass 36 ruling).
    const sync = await import('../src/live/sync');
    const snap = {
      v: 1, updatedAt: Date.now(), designId: 'stadium', teamColours: ['#111', '#222'],
      setup, events: [],
    };
    expect(sync.isSnapshot(snap)).toBe(true);
    expect(sync.isSnapshot({ ...snap, updatedAt: '20 Dec 26' })).toBe(false);
    expect(sync.isSnapshot({ ...snap, scheduledDay: '20261221' })).toBe(false);
    expect(sync.isSnapshot({ ...snap, setup: { ...setup, overs: 'das' } })).toBe(false);
    expect(sync.isSnapshot({ ...snap, scheduledTime: '5:30 in the evening' })).toBe(false);
    // The stored-copy cleaner heals those same fields, microseconds included.
    const cleaned = sync.cleanLiveSnapshot({
      ...snap, updatedAt: ms * 1000, scheduledDay: '20261221', scheduledTime: 'shaam 7:30 baje',
      watch: ['**https://youtube.com/watch?v=abc123**', ''],
    } as never);
    expect(cleaned.updatedAt).toBe(ms);
    expect(cleaned.scheduledDay).toBe(new Date(2026, 11, 21).getTime());
    expect(cleaned.scheduledTime).toBe('19:30');
    expect(cleaned.watch?.[0]).toBe('https://youtube.com/watch?v=abc123');
  });

  it('sweep 2: combined roles, ko/half-past times, lab/oklch, labelled numbers, weekday stamps, port/title links', async () => {
    const {
      nameKeyOf, canonicalTime, canonicalColour, canonicalNumber, canonicalBool,
      canonicalStamp, cleanWatchLinks,
    } = await import('../src/live/inputLimits');
    expect(nameKeyOf('Ali (C) & (WK)')).toBe(nameKeyOf('Ali'));
    expect(nameKeyOf('Ali (captain & wk)')).toBe(nameKeyOf('Ali'));

    expect(canonicalTime('shaam ko 7:30')).toBe('19:30');
    expect(canonicalTime('7:30 shaam ko')).toBe('19:30');
    expect(canonicalTime('12 raat')).toBe('0:00');
    expect(canonicalTime('12:30 raat')).toBe('0:30');
    expect(canonicalTime('half past 7 pm')).toBe('19:30');
    expect(canonicalTime('half past seven in evening')).toBe('19:30');
    expect(canonicalTime('quarter to 8 pm')).toBe('19:45');

    expect(canonicalColour('lab(0% 0 0)')).toBe('#000000');
    expect(canonicalColour('lab(100% 0 0)')).toBe('#FFFFFF');
    expect(canonicalColour('oklch(100% 0 0)')).toBe('#FFFFFF');
    expect(canonicalColour('oklch(0.627955 0.257683 29.233885)')).toBe('#FF0000');
    expect(canonicalColour('colour: #111111')).toBe('#111111');
    expect(canonicalColour('--team: #111111')).toBe('#111111');
    expect(canonicalColour('rgb(none none none)')).toBe('#000000');
    expect(canonicalColour('hsl(none 0% 7%)')).toBe('#121212');

    expect(canonicalNumber('overs: 10')).toBe(10);
    expect(canonicalNumber('10 overs ka match')).toBe(10);
    expect(canonicalNumber('bees over ka match')).toBe(20);
    expect(canonicalNumber('total 10')).toBe(10);
    expect(canonicalBool('bilkul')).toBe(true);
    expect(canonicalBool('theek hai')).toBe(true);
    expect(canonicalBool('kabhi nahi')).toBe(false);
    expect(canonicalBool('not true')).toBe(false);

    const day = new Date(2026, 11, 20).getTime();
    expect(canonicalStamp('Sunday, 20 December 2026')).toBe(day);
    expect(canonicalStamp('20 Dec 2026 (Sunday)')).toBe(day);
    expect(canonicalStamp('20/12/2026, 7:30 pm')).toBe(new Date(2026, 11, 20, 19, 30).getTime());
    const ms = Date.now();
    expect(canonicalStamp(1797306868346 * 1_000_000)).toBe(1797306868346);
    expect(canonicalStamp(ms * 1_000_000)).toBe(ms);

    expect(cleanWatchLinks(['https://youtube.com:0443/watch?v=abc123', ''])[0])
      .toBe('https://youtube.com/watch?v=abc123');
    expect(cleanWatchLinks(['https://.youtube.com/watch?v=abc123', ''])[0]).toBe('');
    expect(cleanWatchLinks(['[Watch](https://youtube.com/watch?v=abc123 "Live")', ''])[0])
      .toBe('https://youtube.com/watch?v=abc123');
    expect(cleanWatchLinks(['https://youtube.com/watch?v=abc123**', ''])[0])
      .toBe('https://youtube.com/watch?v=abc123');
  });

  it('sweep 3: bajay/word-hour times, display-p3, lakh/crore numbers, Roman-Urdu bool combos', async () => {
    const {
      canonicalTime, canonicalColour, canonicalNumber, canonicalBool,
    } = await import('../src/live/inputLimits');
    expect(canonicalTime('7:30 bajay shaam')).toBe('19:30');
    expect(canonicalTime('saat baje shaam')).toBe('19:00');
    expect(canonicalTime('half past 12 raat')).toBe('0:30');
    expect(canonicalColour('color(display-p3 1 0 0)')).toBe('#FF0000');
    expect(canonicalColour('lab(50% 0 0)')).toBe('#777777');
    expect(canonicalNumber('1 lakh')).toBe(100_000);
    expect(canonicalNumber('ek lakh')).toBe(100_000);
    expect(canonicalNumber('2 crore')).toBe(20_000_000);
    expect(canonicalNumber('das hazar')).toBe(10_000);
    expect(canonicalNumber('7 overs ka')).toBe(7);
    expect(canonicalBool('haan ji bilkul')).toBe(true);
    expect(canonicalBool('bilkul nahi')).toBe(false);

    const { joinTarget } = await import('../src/team/joinTarget');
    expect(joinTarget('Code:\nABC234\nSecret:\nABCDEFGHJK')).toBe('/remote/ABC234-ABCDEFGHJK');
    expect(joinTarget('live code - ABC234, secret code - ABCDEFGHJK')).toBe('/remote/ABC234-ABCDEFGHJK');
  });

  it('sweep 4: slash roles, ke/Urdu spoken times, bool combos, weekday-in-date stamps', async () => {
    const {
      nameKeyOf, canonicalTime, canonicalBool, canonicalStamp,
    } = await import('../src/live/inputLimits');
    expect(nameKeyOf('Ali (wk/c)')).toBe(nameKeyOf('Ali'));
    expect(canonicalTime('7:30 shaam ke')).toBe('19:30');
    expect(canonicalTime('half past saat shaam')).toBe('19:30');
    expect(canonicalBool('ji theek hai')).toBe(true);
    expect(canonicalBool('nahi ji')).toBe(false);
    expect(canonicalStamp('20 Dec 2026 Sunday 7:30 pm'))
      .toBe(new Date(2026, 11, 20, 19, 30).getTime());
    // Sweep 5: bool modifier combos. Sweeps 6-7 probed fresh permutations
    // of every area above and found nothing new (clean, clean).
    expect(canonicalBool('ji bilkul sahi')).toBe(true);
    expect(canonicalBool('haan sahi hai')).toBe(true);
    expect(canonicalTime('gyarah baje raat')).toBe('23:00');
    expect(canonicalTime('barah bajay dopahar ko')).toBe('12:00');
  });
});
