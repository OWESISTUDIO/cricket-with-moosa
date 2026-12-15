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

// Fresh permutations beyond pass 41: Roman-Urdu kaptaan/naib-kaptaan and
// wk-batter/vice-capt/joint-captain roles, comma-joined and emoji-separated
// role brackets, prefix-colon roles, yahan-dekhen/live-match/click-here and
// Urdu watch labels with repeated arrow emoji, khufia/hai/camel/hyphen join
// labels, a lone secret beside new common words ("mehman", "family"),
// prayer-phrase and din-daypart times, emoji colour squares and rang
// wrappers, sau number compounds, on-hai/ho-gaya/Urdu booleans and
// word-day/ko/jumma stamps. Stored copies heal; the public wire stays
// strict for the new phrase/text-typed spellings.
const rules = { ballsPerOver: 6, wideRuns: 1, noBallRuns: 1, freeHit: true, lastManStands: false };
const setup = {
  id: 'm1', title: 'A v B', overs: 10, battingFirst: 0 as const, rules,
  teams: [
    { name: 'Alpha Aces', short: 'AA', players: [{ id: 'p1', name: 'Ali' }] },
    { name: 'Bravo', short: 'BR', players: [{ id: 'p2', name: 'Zain' }] },
  ],
};

describe('remote/storage pass 42D', () => {
  it('name/link/join: kaptaan roles, dekhen labels, khufia labels, lone-secret words', async () => {
    const { nameKeyOf, uniqueNames, cleanWatchLinks, isWatchLinks } = await import('../src/live/inputLimits');
    for (const n of ['Ali (kaptaan)', 'Kaptaan Ali', 'Ali - kaptaan', 'Ali kaptaan',
      'Ali (naib kaptaan)', 'Naib Kaptaan Ali', 'Ali (vice kaptaan)', 'Ali (wk-batter)',
      'Ali (wicketkeeper-batter)', 'Ali (wk/batter)', 'Ali (c, wk)', 'Ali (captain, keeper)',
      'Ali (C) 🏏 (WK)', 'Ali (captain) ⭐ (keeper)', 'Captain: Ali', 'WK: Ali', 'کپتان: Ali',
      'Ali (vice-capt)', 'Ali (v/c)', 'Ali (wk-captain)', 'Ali (joint captain)',
      'Ali (assistant captain)', 'Ali (sub captain)', 'Ali (kaptaan aur keeper)',
      'Ali (کپتان و وکٹ کیپر)']) {
      expect(nameKeyOf(n)).toBe(nameKeyOf('Ali'));
    }
    expect(uniqueNames(['Ali (kaptaan)', 'Ali'])).toBe(false);
    expect(nameKeyOf('Kaptaan')).toBe('kaptaan');
    expect(nameKeyOf('C: Ali')).toBe('c ali');

    for (const wrapped of [
      'Yahan dekhen: https://youtube.com/watch?v=abc123',
      'Idhar dekhen 👉 https://youtube.com/watch?v=abc123',
      'Match dekhen: https://youtube.com/watch?v=abc123',
      'Live match 👉 https://youtube.com/watch?v=abc123',
      'Video link: https://youtube.com/watch?v=abc123',
      'Stream dekhen: https://youtube.com/watch?v=abc123',
      'LIVE 🔴 https://youtube.com/watch?v=abc123',
      'Click here: https://youtube.com/watch?v=abc123',
      'Yahan click karen: https://youtube.com/watch?v=abc123',
      'یہاں دیکھیں: https://youtube.com/watch?v=abc123',
      'میچ دیکھیں: https://youtube.com/watch?v=abc123',
      'Link = https://youtube.com/watch?v=abc123',
      'Dekhen 👇👇 https://youtube.com/watch?v=abc123',
      'Match live hai: https://youtube.com/watch?v=abc123',
      'Live chal raha hai 👉 https://youtube.com/watch?v=abc123',
      'Abhi dekhen: https://youtube.com/watch?v=abc123',
      'https://youtube.com/watch?v=abc123 (watch live)',
      'https://youtube.com/watch?v=abc123 - dekhen',
      'Dekho yahan: https://youtube.com/watch?v=abc123',
      'Yahan se dekhen: https://youtube.com/watch?v=abc123',
      'Match live dekhen: https://youtube.com/watch?v=abc123',
    ]) {
      expect(cleanWatchLinks([wrapped, ''])[0]).toBe('https://youtube.com/watch?v=abc123');
    }
    expect(isWatchLinks(['Yahan dekhen: https://youtube.com/watch?v=abc123', ''])).toBe(true);
    // Labels never launder an off-host link.
    expect(cleanWatchLinks(['Yahan dekhen: https://youtube.com.evil.com/watch?v=abc123', ''])[0]).toBe('');
    expect(cleanWatchLinks(['Live match 👉 https://evil-youtube.com/watch?v=abc123', ''])[0]).toBe('');
    expect(cleanWatchLinks(['میچ دیکھیں: https://youtube.com@evil.com/watch?v=abc123', ''])[0]).toBe('');

    const { joinTarget } = await import('../src/team/joinTarget');
    expect(joinTarget('Live code hai ABC234, secret hai ABCDEFGHJK')).toBe('/remote/ABC234-ABCDEFGHJK');
    expect(joinTarget('Code ye hai: ABC234, secret ye hai: ABCDEFGHJK')).toBe('/remote/ABC234-ABCDEFGHJK');
    expect(joinTarget('Scoring code: ABC234, khufia code: ABCDEFGHJK')).toBe('/remote/ABC234-ABCDEFGHJK');
    expect(joinTarget('ABC234 (code) ABCDEFGHJK (khufia)')).toBe('/remote/ABC234-ABCDEFGHJK');
    expect(joinTarget('LiveCode: ABC234 SecretCode: ABCDEFGHJK')).toBe('/remote/ABC234-ABCDEFGHJK');
    expect(joinTarget('live-code: ABC234, secret-code: ABCDEFGHJK')).toBe('/remote/ABC234-ABCDEFGHJK');
    // A lone secret beside a common alphabet-fitting word never invents a join.
    for (const lone of ['mehman ABCDEFGHJK', 'ABCDEFGHJK mehman', 'salaam ABCDEFGHJK',
      'family ABCDEFGHJK', 'ABCDEFGHJK family', 'player ABCDEFGHJK', 'purple ABCDEFGHJK',
      'ABCDEFGHJK purple', 'khelna ABCDEFGHJK', 'monday ABCDEFGHJK']) {
      expect(joinTarget(lone)).toBeNull();
    }
    expect(joinTarget('ABC234 code hai, ABCDEFGHJK secret hai')).toBe('/remote/ABC234-ABCDEFGHJK');
    expect(joinTarget('ABC234 ABCDEFGHJK')).toBe('/remote/ABC234-ABCDEFGHJK');
  });

  it('time/colour: prayer-phrase/din times, emoji squares, rang wrappers', async () => {
    const { canonicalTime, canonicalColour, healColour } = await import('../src/live/inputLimits');
    expect(canonicalTime('maghrib ke waqt 7:30')).toBe('19:30');
    expect(canonicalTime('isha ki namaz ke baad 8:30')).toBe('20:30');
    expect(canonicalTime('وقت شام سات بجے')).toBe('19:00');
    expect(canonicalTime('din ke 2 baje')).toBe('14:00');
    expect(canonicalTime('din ke 11 baje')).toBe('11:00');
    expect(canonicalTime('din ke 12 baje')).toBe('12:00');
    expect(canonicalTime('2 baje din')).toBe('14:00');
    expect(canonicalTime('7:30')).toBe('7:30');

    expect(canonicalColour('🟥')).toBe('#FF0000');
    expect(canonicalColour('🟦')).toBe('#0000FF');
    expect(canonicalColour('🟩')).toBe('#008000');
    expect(canonicalColour('🟨')).toBe('#FFFF00');
    expect(canonicalColour('⬛')).toBe('#000000');
    expect(canonicalColour('⬜')).toBe('#FFFFFF');
    expect(canonicalColour('🟥 laal')).toBe('#FF0000');
    expect(canonicalColour('laal rang')).toBe('#FF0000');
    expect(canonicalColour('neelay rang')).toBe('#0000FF');
    expect(canonicalColour('rang neela')).toBe('#0000FF');
    expect(canonicalColour('laal rang hai')).toBe('#FF0000');
    expect(healColour('🟥')).toBe('#FF0000');
    const clash = await import('../src/design/clash');
    expect(clash.coloursClash('🟥', 'laal rang')).toBe(true);
    expect(clash.coloursClash('🟦', 'neelay rang')).toBe(true);
    expect(clash.coloursClash('🟥', '🟦')).toBe(false);
  });

  it('number/bool/stamp: sau compounds, on-hai bools, word-day stamps', async () => {
    const { canonicalNumber, canonicalBool, canonicalStamp } = await import('../src/live/inputLimits');
    expect(canonicalNumber('ek sau assi')).toBe(180);
    expect(canonicalNumber('do sau')).toBe(200);
    expect(canonicalNumber('teen sau pachaas')).toBe(350);
    expect(canonicalNumber('saade chaar sau')).toBe(450);
    expect(canonicalNumber('dedh sau')).toBe(150);
    expect(canonicalNumber('dhai sau')).toBe(250);
    expect(canonicalNumber('sawa sau')).toBe(125);
    expect(canonicalNumber('aadha sau')).toBe(50);
    expect(canonicalNumber('do hazaar paanch sau')).toBe(2500);
    expect(canonicalNumber('sau')).toBe(100);
    expect(canonicalNumber('1.5 sau')).toBe(150);

    expect(canonicalBool('on hai')).toBe(true);
    expect(canonicalBool('off hai')).toBe(false);
    expect(canonicalBool('chalu karo')).toBe(true);
    expect(canonicalBool('chalu karo bhai')).toBe(true);
    expect(canonicalBool('mat karo')).toBe(false);
    expect(canonicalBool('nahi karo')).toBe(false);
    expect(canonicalBool('kar do bhai')).toBe(true);
    expect(canonicalBool('ho gaya')).toBe(true);
    expect(canonicalBool('ho gaya hai')).toBe(true);
    expect(canonicalBool('nahi hua')).toBe(false);
    expect(canonicalBool('manzoor hai')).toBe(true);
    expect(canonicalBool('na-manzoor')).toBe(false);
    expect(canonicalBool('confirm hai')).toBe(true);
    expect(canonicalBool('✅ done')).toBe(true);
    expect(canonicalBool('done ✅')).toBe(true);
    expect(canonicalBool('❌ band')).toBe(false);
    expect(canonicalBool('band ❌')).toBe(false);
    expect(canonicalBool('چالو کرو')).toBe(true);
    expect(canonicalBool('بند کرو')).toBe(false);
    expect(canonicalBool('ہو گیا')).toBe(true);
    expect(canonicalBool('نہیں ہوا')).toBe(false);
    expect(canonicalBool('منظور ہے')).toBe(true);
    expect(canonicalBool('ٹھیک ہے بھائی')).toBe(true);
    expect(canonicalBool('hai')).toBeUndefined();

    expect(canonicalStamp('20 December 2026 ko')).toBe(new Date(2026, 11, 20).getTime());
    expect(canonicalStamp('bees disambar 2026')).toBe(new Date(2026, 11, 20).getTime());
    expect(canonicalStamp('تاریخ 20 دسمبر 2026')).toBe(new Date(2026, 11, 20).getTime());
    expect(canonicalStamp('jumma 20 disambar 2026')).toBe(new Date(2026, 11, 20).getTime());
  });

  it('storage: sau/on-hai/square copies heal on load, colours to hex', async () => {
    disk.set('cwm:match:m1', JSON.stringify({
      setup: {
        ...setup, overs: 'das',
        rules: { ballsPerOver: '6', wideRuns: 1, noBallRuns: 1, freeHit: 'on hai', lastManStands: 'off hai' },
      },
      events: [{ type: 'ball', runs: '4', boundary: '✅ done' }],
      liveCode: 'ABC234', designId: 'stadium',
      teamColours: ['🟥', 'neelay rang'],
      createdAt: 'das disambar 2026', updatedAt: Date.now(),
      public: 'ho gaya', scheduledDay: '20261221', scheduledTime: 'maghrib ke waqt 7:30',
      watch: ['Yahan dekhen: https://youtube.com/watch?v=abc123', 'Live match 👉 https://fb.watch/abc123'],
    }));
    disk.set('cwm:matches', JSON.stringify(['m1']));
    const matches = await import('../src/store/matches');
    await matches.loadMatches();
    const m = matches.getMatch('m1');
    expect(m?.setup.overs).toBe(10);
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
    for (const t of ['maghrib ke waqt 7:30', 'isha ki namaz ke baad 8:30', 'din ke 2 baje', 'وقت شام سات بجے']) {
      expect(sync.isSnapshot({ ...snap, scheduledTime: t })).toBe(false);
    }
    expect(sync.isSnapshot({ ...snap, setup: { ...setup, overs: 'ek sau assi' } })).toBe(false);
    expect(sync.isSnapshot({
      ...snap,
      setup: { ...setup, rules: { ...rules, freeHit: 'on hai' } },
    })).toBe(false);
    expect(sync.isSnapshot({ ...snap, events: [{ type: 'ball', runs: 4, boundary: '✅ done' }] })).toBe(false);
    // Duplicate players under the new role spellings are one player.
    const dupSetup = {
      ...setup,
      teams: [
        { name: 'Alpha Aces', short: 'AA', players: [{ id: 'p1', name: 'Ali (kaptaan)' }, { id: 'p3', name: 'Ali (C) 🏏 (WK)' }] },
        setup.teams[1],
      ],
    };
    expect(sync.isSnapshot({ ...snap, setup: dupSetup })).toBe(false);
    expect(sync.isSnapshot({
      ...snap,
      poll: {
        id: 'p', question: 'Who?', options: ['Ali (kaptaan)', 'Ali'], counts: [0, 0],
        status: 'open', startedAt: now, updatedAt: now,
      },
    })).toBe(false);
    // A labelled watch link heals on the wire; an off-host one refuses.
    expect(sync.isSnapshot({ ...snap, watch: ['Yahan dekhen: https://youtube.com/watch?v=abc123', ''] })).toBe(true);
    expect(sync.isSnapshot({ ...snap, watch: ['Yahan dekhen: https://youtube.com.evil.com/watch?v=abc123', ''] })).toBe(false);
    // An emoji square / rang colour cleans to its hex like a named colour.
    expect(sync.isSnapshot({ ...snap, teamColours: ['🟥', 'neelay rang'] })).toBe(true);
    expect(sync.cleanLiveSnapshot({ ...snap, teamColours: ['🟥', 'neelay rang'] } as never).teamColours)
      .toEqual(['#FF0000', '#0000FF']);

    const poll = await import('../src/live/poll');
    expect(typeof poll.cleanPollInput('Kaun?', ['Ali (kaptaan)', 'Ali'])).toBe('string');
    expect(typeof poll.cleanPollInput('Kaun?', ['Ali (C) 🏏 (WK)', 'Ali'])).toBe('string');
  });
});
