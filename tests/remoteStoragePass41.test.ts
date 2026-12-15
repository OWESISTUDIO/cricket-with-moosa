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

// Fresh permutations beyond pass 40: Urdu-script/interim/co-captain roles,
// homoglyph/small-cap/emoji-letter role markers, a trailing emoji after a
// role, Urdu/emoji/emphasis/arrow link labels, emoji-arrow join labels, a
// lone secret beside a common alphabet-fitting word ("stream", "dekhen"),
// labelled/clock-emoji/Urdu-script/prayer-daypart times, Roman-Urdu and
// Urdu-script colour names, emoji colour circles, color-mix in the other
// interpolation spaces, the missing Roman-Urdu numbers 21-99 and fraction
// prefixes (aadha/dedh/dhai/saade/sawa/paune), kar-do/Urdu/emoji booleans
// and Roman-Urdu month stamps. Stored copies heal; the public wire stays
// strict for the new phrase/text-typed spellings.
const rules = { ballsPerOver: 6, wideRuns: 1, noBallRuns: 1, freeHit: true, lastManStands: false };
const setup = {
  id: 'm1', title: 'A v B', overs: 10, battingFirst: 0 as const, rules,
  teams: [
    { name: 'Alpha Aces', short: 'AA', players: [{ id: 'p1', name: 'Ali' }] },
    { name: 'Bravo', short: 'BR', players: [{ id: 'p2', name: 'Zain' }] },
  ],
};

describe('remote/storage pass 41D', () => {
  it('name/link/join: Urdu/homoglyph roles, Urdu/emoji labels, lone-secret words', async () => {
    const { nameKeyOf, uniqueNames, cleanWatchLinks, isWatchLinks } = await import('../src/live/inputLimits');
    for (const n of ['Ali — کپتان', 'کپتان Ali', 'Ali کپتان', 'Ali (کپتان)', 'Ali (وکٹ کیپر)',
      'Ali (keeper-batter)', 'Ali (skip)', 'Ali (stand-in skipper)', 'Ali (interim captain)',
      'Ali (co-captain)', 'Co-captain Ali', 'Ali (deputy captain)', 'Ali (cap)', 'Ali (kpr)',
      'Ali (wkt-kpr)', 'Ali & captain', 'Ali (c)🏏', 'Ali (wk) ⭐', 'Ali - captain 🏏',
      'Ali (C) (WK) 🏏', 'Ali (с)', 'Ali (С)', 'Ali (ᴄ)', 'Ali (ᴡᴋ)', 'Ali (🅲)',
      '🏏 Captain Ali', 'Ali (C) (WK)']) {
      expect(nameKeyOf(n)).toBe(nameKeyOf('Ali'));
    }
    expect(uniqueNames(['Ali (کپتان)', 'Ali'])).toBe(false);
    expect(nameKeyOf('Captain')).toBe('captain');
    expect(nameKeyOf('C Ali')).toBe('c ali');

    for (const wrapped of [
      '🔗 https://youtube.com/watch?v=abc123',
      '👇 https://youtube.com/watch?v=abc123',
      'Link 👉 https://youtube.com/watch?v=abc123',
      'لنک: https://youtube.com/watch?v=abc123',
      'یوٹیوب لنک: https://youtube.com/watch?v=abc123',
      'دیکھیں: https://youtube.com/watch?v=abc123',
      'لائیو لنک: https://youtube.com/watch?v=abc123',
      'Watch live here 👉 https://youtube.com/watch?v=abc123',
      'Live dekhen: https://youtube.com/watch?v=abc123',
      '*Live:* https://youtube.com/watch?v=abc123',
      '_Link:_ https://youtube.com/watch?v=abc123',
      '1️⃣ https://youtube.com/watch?v=abc123',
      'https://youtube.com/watch?v=abc123 👈',
      'Stream link 👉 https://youtube.com/watch?v=abc123',
      'Lіnk: https://youtube.com/watch?v=abc123',
      'Dekho bhai: https://youtube.com/watch?v=abc123',
    ]) {
      expect(cleanWatchLinks([wrapped, ''])[0]).toBe('https://youtube.com/watch?v=abc123');
    }
    expect(isWatchLinks(['لنک: https://youtube.com/watch?v=abc123', ''])).toBe(true);
    // Labels never launder an off-host link.
    expect(cleanWatchLinks(['لنک: https://youtube.com.evil.com/watch?v=abc123', ''])[0]).toBe('');
    expect(cleanWatchLinks(['🔗 https://evil-youtube.com/watch?v=abc123', ''])[0]).toBe('');
    expect(cleanWatchLinks(['Link 👉 https://youtube.com@evil.com/watch?v=abc123', ''])[0]).toBe('');

    const { joinTarget } = await import('../src/team/joinTarget');
    expect(joinTarget('کوڈ: ABC234، سیکرٹ: ABCDEFGHJK')).toBe('/remote/ABC234-ABCDEFGHJK');
    expect(joinTarget('میچ کوڈ: ABC234، خفیہ کوڈ: ABCDEFGHJK')).toBe('/remote/ABC234-ABCDEFGHJK');
    expect(joinTarget('Live code 👉 ABC234, Secret 👉 ABCDEFGHJK')).toBe('/remote/ABC234-ABCDEFGHJK');
    expect(joinTarget('ABC234 👉 live code, ABCDEFGHJK 👉 secret')).toBe('/remote/ABC234-ABCDEFGHJK');
    expect(joinTarget('ABCDEFGHJK 👉 secret, ABC234 👉 live code')).toBe('/remote/ABC234-ABCDEFGHJK');
    // A lone secret beside a common alphabet-fitting word never invents a join.
    for (const lone of ['stream ABCDEFGHJK', 'ABCDEFGHJK stream', 'dekhen ABCDEFGHJK',
      'ABCDEFGHJK dekhen', 'keeper ABCDEFGHJK', 'ABCDEFGHJK keeper', '🔑 ABCDEFGHJK',
      'target ABCDEFGHJK', 'ABCDEFGHJK target']) {
      expect(joinTarget(lone)).toBeNull();
    }
    expect(joinTarget('ABC234 ABCDEFGHJK')).toBe('/remote/ABC234-ABCDEFGHJK');
  });

  it('time/colour: labelled/Urdu/prayer times, Roman-Urdu colours, color-mix spaces', async () => {
    const { canonicalTime, canonicalColour, healColour } = await import('../src/live/inputLimits');
    expect(canonicalTime('Time: 7:30 pm')).toBe('19:30');
    expect(canonicalTime('Match time: half seven pm')).toBe('19:30');
    expect(canonicalTime('⏰ 7:30 pm')).toBe('19:30');
    expect(canonicalTime('وقت: ۷:۳۰ شام')).toBe('19:30');
    expect(canonicalTime('سات بجے شام')).toBe('19:00');
    expect(canonicalTime('سات تیس شام')).toBe('19:30');
    expect(canonicalTime('سات بج کر پندرہ منٹ شام')).toBe('19:15');
    expect(canonicalTime('ساڑھے سات شام')).toBe('19:30');
    expect(canonicalTime('پونے آٹھ شام')).toBe('19:45');
    expect(canonicalTime('ڈیڑھ بجے دوپہر')).toBe('13:30');
    expect(canonicalTime('7 bajje shaam')).toBe('19:00');
    expect(canonicalTime('baarah baje raat')).toBe('0:00');
    expect(canonicalTime('maghrib 7:30')).toBe('19:30');
    expect(canonicalTime('7:30 maghrib')).toBe('19:30');
    expect(canonicalTime('ishaa 8:30')).toBe('20:30');
    expect(canonicalTime('fajr 5:30')).toBe('5:30');
    expect(canonicalTime('asar 4:30')).toBe('16:30');
    expect(canonicalTime('7:30 ke baad shaam')).toBe('19:30');
    expect(canonicalTime('7:30')).toBe('7:30');

    expect(canonicalColour('laal')).toBe('#FF0000');
    expect(canonicalColour('neela')).toBe('#0000FF');
    expect(canonicalColour('hara')).toBe('#008000');
    expect(canonicalColour('safed')).toBe('#FFFFFF');
    expect(canonicalColour('لال')).toBe('#FF0000');
    expect(canonicalColour('نیلا')).toBe('#0000FF');
    expect(canonicalColour('navy blue')).toBe('#000080');
    expect(canonicalColour('🔴')).toBe('#FF0000');
    expect(canonicalColour('🔵')).toBe('#0000FF');
    expect(canonicalColour('🟢')).toBe('#008000');
    expect(canonicalColour('🔴 red')).toBe('#FF0000');
    expect(canonicalColour('Team colour: blue')).toBe('#0000FF');
    expect(canonicalColour('Rang: laal')).toBe('#FF0000');
    expect(canonicalColour('color-mix(in hsl, red, blue)')).toBe('#FF00FF');
    expect(canonicalColour('color-mix(in hsl longer hue, red, blue)')).toBe('#00FF00');
    expect(canonicalColour('color-mix(in hsl longer hue, lime, red)')).toBe('#0000FF');
    expect(canonicalColour('color-mix(in oklab, red, blue)')).toBe('#8C53A2');
    expect(canonicalColour('color-mix(in lab, red, red)')).toBe('#FF0000');
    expect(canonicalColour('color-mix(in xyz, red, red)')).toBe('#FF0000');
    expect(healColour('laal')).toBe('#FF0000');
    const clash = await import('../src/design/clash');
    expect(clash.coloursClash('laal', 'red')).toBe(true);
    expect(clash.coloursClash('🔵', 'neela')).toBe(true);
    expect(clash.coloursClash('laal', 'neela')).toBe(false);
  });

  it('number/bool/stamp: Roman-Urdu numbers/fractions, kar-do bools, Roman months', async () => {
    const { canonicalNumber, canonicalBool, canonicalStamp } = await import('../src/live/inputLimits');
    expect(canonicalNumber('pachees overs')).toBe(25);
    expect(canonicalNumber('ikkis')).toBe(21);
    expect(canonicalNumber('paintis')).toBe(35);
    expect(canonicalNumber('paintalees')).toBeNaN();
    expect(canonicalNumber('paintaalees')).toBe(45);
    expect(canonicalNumber('پچیس')).toBe(25);
    expect(canonicalNumber('Overs:10')).toBe(10);
    expect(canonicalNumber('Score:180')).toBe(180);
    expect(canonicalNumber('Target: 180')).toBe(180);
    expect(canonicalNumber('aadha dozen')).toBe(6);
    expect(canonicalNumber('dedh dozen')).toBe(18);
    expect(canonicalNumber('dhai lakh')).toBe(250_000);
    expect(canonicalNumber('saade teen')).toBe(3.5);
    expect(canonicalNumber('sawa do')).toBe(2.25);
    expect(canonicalNumber('paune teen')).toBe(2.75);
    expect(canonicalNumber('sawa dozen')).toBe(15);
    expect(canonicalNumber('dozen and a half')).toBe(12.5);
    expect(canonicalNumber('lagbhag 10')).toBe(10);
    expect(canonicalNumber('10 ke qareeb')).toBe(10);
    expect(canonicalNumber('1.00.000')).toBe(100_000);
    expect(canonicalNumber('🔟')).toBe(10);
    expect(canonicalNumber('match 10 overs ka')).toBe(10);

    expect(canonicalBool('nahi, bilkul nahi hai')).toBe(false);
    expect(canonicalBool('theek hai bhai')).toBe(true);
    expect(canonicalBool('haan bhai')).toBe(true);
    expect(canonicalBool('chalu kar do')).toBe(true);
    expect(canonicalBool('band kar do')).toBe(false);
    expect(canonicalBool('shuru karo')).toBe(true);
    expect(canonicalBool('ہاں جی')).toBe(true);
    expect(canonicalBool('نہیں جی')).toBe(false);
    expect(canonicalBool('ٹھیک ہے')).toBe(true);
    expect(canonicalBool('بند ہے')).toBe(false);
    expect(canonicalBool('چالو ہے')).toBe(true);
    expect(canonicalBool('🟢')).toBe(true);
    expect(canonicalBool('🔴')).toBe(false);
    expect(canonicalBool('Free hit: yes')).toBe(true);
    expect(canonicalBool('Public: band hai')).toBe(false);
    expect(canonicalBool('hai')).toBeUndefined();

    const evening = new Date(2026, 11, 20, 19, 30).getTime();
    expect(canonicalStamp('20 disambar 2026')).toBe(new Date(2026, 11, 20).getTime());
    expect(canonicalStamp('20 janvari 2026')).toBe(new Date(2026, 0, 20).getTime());
    expect(canonicalStamp('Date: 20 Dec 2026, 7:30 pm')).toBe(evening);
    expect(canonicalStamp('تاریخ: 20 دسمبر 2026')).toBe(new Date(2026, 11, 20).getTime());
  });

  it('storage: Roman-Urdu/labelled copies heal on load, colours to hex', async () => {
    disk.set('cwm:match:m1', JSON.stringify({
      setup: {
        ...setup, overs: 'aadha dozen',
        rules: { ballsPerOver: '6', wideRuns: 1, noBallRuns: 1, freeHit: 'chalu kar do', lastManStands: 'band kar do' },
      },
      events: [{ type: 'ball', runs: '4', boundary: '🟢' }],
      liveCode: 'ABC234', designId: 'stadium',
      teamColours: ['laal', '🔵'],
      createdAt: '10 disambar 2026', updatedAt: Date.now(),
      public: 'ہاں جی', scheduledDay: '20261221', scheduledTime: 'Time: half seven pm',
      watch: ['لنک: https://youtube.com/watch?v=abc123', '🔗 https://fb.watch/abc123'],
    }));
    disk.set('cwm:matches', JSON.stringify(['m1']));
    const matches = await import('../src/store/matches');
    await matches.loadMatches();
    const m = matches.getMatch('m1');
    expect(m?.setup.overs).toBe(6);
    expect(m?.setup.rules).toMatchObject({ ballsPerOver: 6, freeHit: true, lastManStands: false });
    expect(m?.events).toEqual([{ type: 'ball', runs: 4, boundary: true }]);
    expect(m?.teamColours).toEqual(['#FF0000', '#0000FF']);
    expect(m?.createdAt).toBe(new Date(2026, 11, 10).getTime());
    expect(m?.public).toBe(true);
    expect(m?.scheduledTime).toBe('19:30');
    expect(m?.watch).toEqual(['https://youtube.com/watch?v=abc123', 'https://fb.watch/abc123']);
  });

  it('wire strict: new phrase times and text-typed fields are refused, not healed', async () => {
    const sync = await import('../src/live/sync');
    const now = Date.now();
    const snap = {
      v: 1, updatedAt: now, designId: 'stadium', teamColours: ['#111', '#222'],
      setup, events: [],
    };
    expect(sync.isSnapshot(snap)).toBe(true);
    for (const t of ['Time: 7:30 pm', '⏰ 7:30 pm', 'سات بجے شام', 'maghrib 7:30', '7:30 ke baad shaam']) {
      expect(sync.isSnapshot({ ...snap, scheduledTime: t })).toBe(false);
    }
    expect(sync.isSnapshot({ ...snap, setup: { ...setup, overs: 'aadha dozen' } })).toBe(false);
    expect(sync.isSnapshot({
      ...snap,
      setup: { ...setup, rules: { ...rules, freeHit: 'chalu kar do' } },
    })).toBe(false);
    expect(sync.isSnapshot({ ...snap, events: [{ type: 'ball', runs: 4, boundary: '🟢' }] })).toBe(false);
    // Duplicate players under the new role spellings are one player.
    const dupSetup = {
      ...setup,
      teams: [
        { name: 'Alpha Aces', short: 'AA', players: [{ id: 'p1', name: 'Ali (کپتان)' }, { id: 'p3', name: 'Ali (c) 🏏' }] },
        setup.teams[1],
      ],
    };
    expect(sync.isSnapshot({ ...snap, setup: dupSetup })).toBe(false);
    expect(sync.isSnapshot({
      ...snap,
      poll: {
        id: 'p', question: 'Who?', options: ['Ali (ᴄ)', 'Ali'], counts: [0, 0],
        status: 'open', startedAt: now, updatedAt: now,
      },
    })).toBe(false);
    // A labelled watch link heals on the wire; an off-host one refuses.
    expect(sync.isSnapshot({ ...snap, watch: ['لنک: https://youtube.com/watch?v=abc123', ''] })).toBe(true);
    expect(sync.isSnapshot({ ...snap, watch: ['لنک: https://youtube.com.evil.com/watch?v=abc123', ''] })).toBe(false);
    // A short Roman-Urdu colour name cleans to its hex like a named colour.
    expect(sync.isSnapshot({ ...snap, teamColours: ['laal', 'neela'] })).toBe(true);
    expect(sync.cleanLiveSnapshot({ ...snap, teamColours: ['laal', '🔵'] } as never).teamColours)
      .toEqual(['#FF0000', '#0000FF']);

    const poll = await import('../src/live/poll');
    expect(typeof poll.cleanPollInput('Kaun?', ['Ali (کپتان)', 'Ali'])).toBe('string');
    expect(typeof poll.cleanPollInput('Kaun?', ['Ali (c) 🏏', 'Ali'])).toBe('string');
    expect(poll.isPollVote(
      { v: 1, code: 'ABC234', pollId: 'p1', voter: '__proto__', option: 1, at: now }, 'ABC234',
    )).toBe(true);
    // Fresh-permutation sweeps of every area above (storage load,
    // snapshot/poll fields, clash, join labels) kept finding variants
    // until the final sweep found nothing new in this lane.
  });
});
