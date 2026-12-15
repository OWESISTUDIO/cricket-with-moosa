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

// Canonical-identity variants beyond pass 36 (small-cap/IPA letters, bare
// links, embedded join codes, time/colour spellings, boolean/number/stamp
// text): negative-circled letters, the remaining decimal digit blocks,
// decorated names, wrapped/markdown watch links, /join/ and labelled join
// codes, prefix/noon/baje times, modern CSS colour syntax, ordinal/word/
// grouped numbers, enabled/check booleans and slash/text/seconds stamps.
// Same identity, one slot. Wire validators stay type-strict: text-typed
// numbers/stamps on the wire are still refused, only stored copies heal.
const NEGCIRC = '\u{1f150}\u{1f151}\u{1f152}234'; // 🅐🅑🅒234
const NEGCIRC_SECRET = '\u{1f150}\u{1f151}\u{1f152}\u{1f153}\u{1f154}\u{1f155}\u{1f156}\u{1f157}\u{1f159}\u{1f15a}';
const rules = { ballsPerOver: 6, wideRuns: 1, noBallRuns: 1, freeHit: true, lastManStands: false };
const setup = {
  id: 'm1', title: 'A v B', overs: 10, battingFirst: 0 as const, rules,
  teams: [
    { name: 'Alpha Aces', short: 'AA', players: [{ id: 'p1', name: 'Ali' }] },
    { name: 'Bravo', short: 'BR', players: [{ id: 'p2', name: 'Zain' }] },
  ],
};

describe('remote/storage pass 37D', () => {
  it('letters/digits/name: negative-circled, remaining digit blocks, decorated names', async () => {
    const protocol = await import('../src/team/protocol');
    expect(protocol.parseJoinCode(`${NEGCIRC}-${NEGCIRC_SECRET}`))
      .toEqual({ liveCode: 'ABC234', secret: 'ABCDEFGHJK' });
    expect(protocol.topics(NEGCIRC).cmd).toBe('cricketwithmoosa/v1/ABC234/cmd');
    const plain = protocol.teamKeys('ABC234', 'ABCDEFGHJK');
    const variant = protocol.teamKeys(NEGCIRC, NEGCIRC_SECRET);
    expect([...variant.mac]).toEqual([...plain.mac]);

    const { canonicalCode, nameKeyOf, uniqueNames } = await import('../src/live/inputLimits');
    // Sinhala / Myanmar Tai Laing / Khudawadi / Nag Mundari / Adlam digits.
    for (const zero of [0x0de6, 0xa9f0, 0x112f0, 0x1e4f0, 0x1e950]) {
      const digits = String.fromCodePoint(zero + 2, zero + 3, zero + 4);
      expect(canonicalCode(`ABC${digits}`)).toBe('ABC234');
    }
    // Decorated copy-paste names are the same player/team.
    expect(nameKeyOf('\u2605Ali\u2605')).toBe(nameKeyOf('Ali'));
    expect(nameKeyOf('[Ali Khan]')).toBe(nameKeyOf('Ali Khan'));
    expect(nameKeyOf('\ua9c1Ali\ua9c2')).toBe(nameKeyOf('Ali'));
    expect(nameKeyOf('Ali \u{1f3cf}')).toBe(nameKeyOf('Ali'));
    expect(nameKeyOf('"Ali"')).toBe(nameKeyOf('Ali'));
    expect(nameKeyOf('M.Ali')).toBe(nameKeyOf('M Ali'));
    expect(nameKeyOf('Ali.Khan')).toBe(nameKeyOf('Ali Khan'));
    expect(uniqueNames(['\u2605Ali\u2605', 'Ali'])).toBe(false);
    // Underscores still stay (stored-key safety, pass 36 ruling).
    expect(nameKeyOf('__proto__')).toBe('__proto__');
  });

  it('link/join: wrapped watch links heal, lookalikes stay out; /join/ and labelled codes join', async () => {
    const { cleanWatchLinks, isWatchLinks } = await import('../src/live/inputLimits');
    expect(cleanWatchLinks(['<https://youtube.com/watch?v=abc123>', ''])[0])
      .toBe('https://youtube.com/watch?v=abc123');
    expect(cleanWatchLinks(['[Watch live](https://youtube.com/watch?v=abc123)', ''])[0])
      .toBe('https://youtube.com/watch?v=abc123');
    expect(cleanWatchLinks(['"https://youtu.be/abc123"', ''])[0]).toBe('https://youtu.be/abc123');
    expect(cleanWatchLinks(['(https://youtube.com/watch?v=abc123)', ''])[0])
      .toBe('https://youtube.com/watch?v=abc123');
    expect(cleanWatchLinks(['HTTPS://youtube.com:443/watch?v=abc123', ''])[0])
      .toBe('https://youtube.com/watch?v=abc123');
    expect(isWatchLinks(['<https://youtube.com/watch?v=abc123>', ''])).toBe(true);
    expect(cleanWatchLinks(['<https://youtube.com.evil.com/watch?v=abc123>', ''])[0]).toBe('');
    expect(cleanWatchLinks(['[Watch](https://evil-youtube.com/watch?v=abc123)', ''])[0]).toBe('');

    const embed = await import('../src/live/youtubeEmbed');
    expect(embed.youTubeVideoId('https://youtube.com/attribution_link?a=x&u=/watch%3Fv%3Dabc123XYZ'))
      .toBe('abc123XYZ');
    expect(embed.youTubeVideoId('https://youtube.com/e/abc123XYZ')).toBe('abc123XYZ');
    expect(embed.youTubeVideoId('<https://youtu.be/abc123XYZ>')).toBe('abc123XYZ');

    const { joinTarget } = await import('../src/team/joinTarget');
    expect(joinTarget('https://x/join/ABC234-ABCDEFGHJK')).toBe('/remote/ABC234-ABCDEFGHJK');
    expect(joinTarget('https://x/remote/ABC234/ABCDEFGHJK')).toBe('/remote/ABC234-ABCDEFGHJK');
    expect(joinTarget('Live code: ABC234, Secret: ABCDEFGHJK')).toBe('/remote/ABC234-ABCDEFGHJK');
    expect(joinTarget('Secret ABCDEFGHJK, code ABC234')).toBe('/remote/ABC234-ABCDEFGHJK');
    expect(joinTarget(`code: ${NEGCIRC}-${NEGCIRC_SECRET}`)).toBe('/remote/ABC234-ABCDEFGHJK');
    // A watch code alone still never joins.
    expect(joinTarget('https://x/join/ABC234')).toBeNull();
    expect(joinTarget('Live code: ABC234')).toBeNull();
  });

  it('time/colour: prefix/noon/baje times and modern CSS colours heal', async () => {
    const { canonicalTime, canonicalColour } = await import('../src/live/inputLimits');
    for (const t of ['7-30 pm', '7h30m pm', '7h 30min pm', 'PM 7:30', 'evening 7:30', '\u0634\u0627\u0645 7:30', '7:30 \u0628\u062c\u06d2 \u0634\u0627\u0645', '7:30 PKT pm']) {
      expect(canonicalTime(t)).toBe('19:30');
    }
    expect(canonicalTime('12 noon')).toBe('12:00');
    expect(canonicalTime('noon')).toBe('12:00');
    expect(canonicalTime('12 midnight')).toBe('0:00');
    expect(canonicalTime('19h30')).toBe('19:30');
    expect(canonicalTime('7h30m')).toBe('7:30');
    expect(canonicalTime('2026-12-20')).toBe('');

    const pre = await import('../src/live/preStart');
    expect(pre.scheduledTimeText('evening 7:30')).toBe('7:30 PM');

    expect(canonicalColour('rgb(17 17 17)')).toBe('#111111');
    expect(canonicalColour('rgb(17 17 17 / 50%)')).toBe('#111111');
    expect(canonicalColour('hsl(0deg, 0%, 7%)')).toBe('#121212');
    expect(canonicalColour('hsl(240 100% 50%)')).toBe('#0000FF');
    expect(canonicalColour('hwb(0 0% 0%)')).toBe('#FF0000');
    expect(canonicalColour('0x111111')).toBe('#111111');
    expect(canonicalColour('dark blue')).toBe('#00008B');
    expect(canonicalColour('crimson')).toBe('#DC143C');
    const clash = await import('../src/design/clash');
    expect(clash.coloursClash('rgb(220 20 60)', 'crimson')).toBe(true);
    expect(clash.coloursClash('dark blue', '#00008B')).toBe(true);
  });

  it('number/bool/stamp: ordinal/word/grouped numbers, enabled/check booleans, slash/text/seconds stamps', async () => {
    const { canonicalNumber, canonicalBool, canonicalStamp } = await import('../src/live/inputLimits');
    expect(canonicalNumber('1st')).toBe(1);
    expect(canonicalNumber('2nd')).toBe(2);
    expect(canonicalNumber('ten overs')).toBe(10);
    expect(canonicalNumber('twenty')).toBe(20);
    expect(canonicalNumber('twenty five')).toBe(25);
    expect(canonicalNumber('1 000')).toBe(1000);
    expect(canonicalNumber('1_000')).toBe(1000);
    expect(canonicalNumber('4-')).toBe(-4);
    expect(canonicalNumber('1,5')).toBe(1.5);
    expect(canonicalNumber('1,500')).toBe(1500);
    expect(canonicalNumber('132 kph')).toBe(132);
    expect(canonicalNumber('\u00bd')).toBe(0.5);
    expect(canonicalNumber('banana')).toBeNaN();

    expect(canonicalBool('t')).toBe(true);
    expect(canonicalBool('f')).toBe(false);
    expect(canonicalBool('enabled')).toBe(true);
    expect(canonicalBool('disabled')).toBe(false);
    expect(canonicalBool('\u2713')).toBe(true);
    expect(canonicalBool('\u2717')).toBe(false);
    expect(canonicalBool('haan')).toBe(true);
    expect(canonicalBool('na')).toBe(false);
    expect(canonicalBool('1.0')).toBe(true);
    expect(canonicalBool('maybe')).toBeUndefined();

    const day = new Date(2026, 11, 20).getTime();
    expect(canonicalStamp('20/12/2026')).toBe(day);
    expect(canonicalStamp('20-12-2026')).toBe(day);
    expect(canonicalStamp('2026/12/20')).toBe(day);
    expect(canonicalStamp('20 Dec 2026')).toBe(day);
    expect(canonicalStamp('Dec 20, 2026')).toBe(day);
    expect(canonicalStamp('31/02/2026')).toBeNaN();
    const sec = Math.floor(Date.now() / 1000);
    expect(canonicalStamp(sec)).toBe(sec * 1000);
    expect(canonicalStamp(String(sec))).toBe(sec * 1000);
    expect(canonicalStamp(1)).toBe(1);
  });

  it('storage: word/ordinal/enabled/slash-date copies heal on load; wire stays type-strict', async () => {
    const sec = Math.floor(Date.now() / 1000);
    disk.set('cwm:match:m1', JSON.stringify({
      setup: {
        ...setup, overs: 'ten',
        rules: { ballsPerOver: 'six', wideRuns: '1st', noBallRuns: 1, freeHit: 'enabled', lastManStands: '\u2717' },
      },
      events: [], liveCode: NEGCIRC, designId: 'stadium',
      teamColours: ['#111111', '#222222'],
      createdAt: '10/12/2026', updatedAt: sec,
      public: 't', scheduledDay: '21 Dec 2026', scheduledTime: 'evening 7:30',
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
    expect(m?.updatedAt).toBe(sec * 1000);

    const tournaments = await import('../src/store/tournaments');
    const added = await tournaments.importStoredTournaments([{
      id: 't1', name: 'Cup', overs: 'twenty', createdAt: sec, isPublic: 'enabled',
      teams: [{ id: 'a', name: 'Alpha', short: 'AL' }, { id: 'b', name: 'Bravo', short: 'BR' }],
      fixtures: [{ id: 'f1', round: '1st', home: 'a', away: 'b' }],
    } as never]);
    expect(added).toBe(1);
    expect(tournaments.allTournaments()[0]).toMatchObject({ overs: 20, createdAt: sec * 1000, isPublic: true });
    expect(tournaments.allTournaments()[0]?.fixtures[0]?.round).toBe(1);

    disk.set('cwm:recentJoins', JSON.stringify([
      { code: 'ABC234-ABCDEFGHJK', title: 'A v B', at: sec },
    ]));
    const recent = await import('../src/team/recent');
    expect((await recent.loadRecentJoins())[0]?.at).toBe(sec * 1000);

    // Wire: the same spellings as text-typed fields are still refused —
    // app-generated JSON carries real types (pass 36 ruling).
    const sync = await import('../src/live/sync');
    const snap = {
      v: 1, updatedAt: Date.now(), designId: 'stadium', teamColours: ['#111', '#222'],
      setup, events: [],
    };
    expect(sync.isSnapshot(snap)).toBe(true);
    expect(sync.isSnapshot({ ...snap, updatedAt: '20/12/2026' })).toBe(false);
    expect(sync.isSnapshot({ ...snap, scheduledDay: '21 Dec 2026' })).toBe(false);
    expect(sync.isSnapshot({ ...snap, setup: { ...setup, overs: 'ten' } })).toBe(false);
    // The stored-copy cleaner heals those same fields, seconds included.
    const cleaned = sync.cleanLiveSnapshot({
      ...snap, updatedAt: sec, scheduledDay: '21 Dec 2026', scheduledTime: 'evening 7:30',
    } as never);
    expect(cleaned.updatedAt).toBe(sec * 1000);
    expect(cleaned.scheduledDay).toBe(new Date(2026, 11, 21).getTime());
    expect(cleaned.scheduledTime).toBe('19:30');

    const teamPage = await import('../src/live/teamPage');
    const page = {
      v: 1, kind: 'team', code: 'ABC234', name: 'Alpha', colour: '#111',
      record: { played: 3, won: 2, lost: 1, tied: 0, noResult: 0 },
      squad: ['Ali'], players: [], results: [], fixtures: [], updatedAt: sec,
    };
    expect(teamPage.cleanTeamPage(page as never).updatedAt).toBe(sec * 1000);
  });

  it('sweep 2: WhatsApp-bold labels, punctuated time, CSS-semicolon colour, short/dashed stamps', async () => {
    const { joinTarget } = await import('../src/team/joinTarget');
    expect(joinTarget('*Code:* ABC234 *Secret:* ABCDEFGHJK')).toBe('/remote/ABC234-ABCDEFGHJK');
    expect(joinTarget('Join karo: *ABC234-ABCDEFGHJK*')).toBe('/remote/ABC234-ABCDEFGHJK');

    const { canonicalTime, canonicalColour, canonicalStamp } = await import('../src/live/inputLimits');
    expect(canonicalTime('(7:30 pm)')).toBe('19:30');
    expect(canonicalTime('7:30pm!')).toBe('19:30');
    expect(canonicalColour('#111111;')).toBe('#111111');
    expect(canonicalColour('rgb(17, 17, 17);')).toBe('#111111');
    const day = new Date(2026, 11, 20).getTime();
    expect(canonicalStamp('20/12/26')).toBe(day);
    expect(canonicalStamp('20-Dec-2026')).toBe(day);
    expect(canonicalStamp('2026-12-20 7:30 PM')).toBe(new Date(2026, 11, 20, 19, 30).getTime());
  });
});
