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

// Fresh permutations beyond pass 42: captain-keeper / batter-keeper /
// v.c. and Urdu naib-kaptaan / wk-batter roles, match-yahan-dekhen /
// dekh-lo / youtube-par watch labels, chhupa/gupt/wala/pehla-doosra join
// labels (one previously invented a wrong join) and lone-secret common
// words that fit the code alphabet (cheers/jeetay/quetta…), prayer
// se-pehle / daypart-mein / aadhi-raat / sehar / taraweeh times, wala
// and kit/jersey colour wrappers, Urdu sau fraction compounds (سوا سو
// was 100.25), darjan, kar-do-na / ho-gaya / Urdu booleans, and
// word-year / jumma-ko / Urdu-weekday stamps. Stored copies heal; the
// public wire stays strict for the new phrase/text-typed spellings.
const rules = { ballsPerOver: 6, wideRuns: 1, noBallRuns: 1, freeHit: true, lastManStands: false };
const setup = {
  id: 'm1', title: 'A v B', overs: 10, battingFirst: 0 as const, rules,
  teams: [
    { name: 'Alpha Aces', short: 'AA', players: [{ id: 'p1', name: 'Ali' }] },
    { name: 'Bravo', short: 'BR', players: [{ id: 'p2', name: 'Zain' }] },
  ],
};

describe('remote/storage pass 43D', () => {
  it('name/link/join: captain-keeper roles, dekh-lo labels, chhupa labels, lone-secret words', async () => {
    const { nameKeyOf, uniqueNames, cleanWatchLinks, isWatchLinks } = await import('../src/live/inputLimits');
    for (const n of ['Ali (captain-keeper)', 'Ali (kaptaan-keeper)', 'Ali (batter-keeper)',
      'Ali (batsman-keeper)', 'Ali (batsman/wk)', 'Ali (v.c.)', 'Ali (V.C.)', 'Ali (v c)',
      'Ali (v-c)', 'Ali (نائب کپتان)', 'نائب کپتان Ali', 'Ali (وکٹ کیپر بلے باز)',
      'Ali (بلے باز وکٹ کیپر)']) {
      expect(nameKeyOf(n)).toBe(nameKeyOf('Ali'));
    }
    expect(uniqueNames(['Ali (captain-keeper)', 'Ali'])).toBe(false);
    expect(uniqueNames(['Ali (نائب کپتان)', 'Ali'])).toBe(false);

    for (const wrapped of [
      'Match yahan dekhen: https://youtube.com/watch?v=abc123',
      'Live dekhen bhai: https://youtube.com/watch?v=abc123',
      'Video dekhen: https://youtube.com/watch?v=abc123',
      'Stream yahan: https://youtube.com/watch?v=abc123',
      'Yahan live: https://youtube.com/watch?v=abc123',
      'Live hai bhai 👉 https://youtube.com/watch?v=abc123',
      'Bhai dekhen: https://youtube.com/watch?v=abc123',
      'Match shuru hai: https://youtube.com/watch?v=abc123',
      'Live shuru: https://youtube.com/watch?v=abc123',
      'Ab live hai: https://youtube.com/watch?v=abc123',
      'YouTube par dekhen: https://youtube.com/watch?v=abc123',
      'YouTube pe dekhen: https://youtube.com/watch?v=abc123',
      'Watch karo: https://youtube.com/watch?v=abc123',
      'Dekh lo: https://youtube.com/watch?v=abc123',
      'Dekh lo bhai 👉 https://youtube.com/watch?v=abc123',
      'یوٹیوب پر دیکھیں: https://youtube.com/watch?v=abc123',
      'میچ لائیو ہے: https://youtube.com/watch?v=abc123',
      '🔴 LIVE https://youtube.com/watch?v=abc123',
      'Live streaming: https://youtube.com/watch?v=abc123',
      'Streaming live: https://youtube.com/watch?v=abc123',
      'https://youtube.com/watch?v=abc123 dekhen bhai',
      'https://youtube.com/watch?v=abc123 (live hai)',
    ]) {
      expect(cleanWatchLinks([wrapped, ''])[0]).toBe('https://youtube.com/watch?v=abc123');
    }
    expect(cleanWatchLinks(['', 'Facebook par dekhen: https://fb.watch/abc123'])[1])
      .toBe('https://fb.watch/abc123');
    expect(isWatchLinks(['Dekh lo: https://youtube.com/watch?v=abc123', ''])).toBe(true);
    // Labels never launder an off-host link.
    expect(cleanWatchLinks(['Dekh lo: https://youtube.com.evil.com/watch?v=abc123', ''])[0]).toBe('');
    expect(cleanWatchLinks(['YouTube par dekhen: https://evil-youtube.com/watch?v=abc123', ''])[0]).toBe('');
    expect(cleanWatchLinks(['میچ لائیو ہے: https://youtube.com@evil.com/watch?v=abc123', ''])[0]).toBe('');

    const { joinTarget } = await import('../src/team/joinTarget');
    expect(joinTarget('Joining code: ABC234, chhupa code: ABCDEFGHJK')).toBe('/remote/ABC234-ABCDEFGHJK');
    expect(joinTarget('Chhupa code: ABCDEFGHJK, live code: ABC234')).toBe('/remote/ABC234-ABCDEFGHJK');
    expect(joinTarget('Gupt code: ABCDEFGHJK, live: ABC234')).toBe('/remote/ABC234-ABCDEFGHJK');
    expect(joinTarget('Scoring: ABC234, secret: ABCDEFGHJK')).toBe('/remote/ABC234-ABCDEFGHJK');
    // This previously invented /remote/ABCDEF-GHJKCHHUPA.
    expect(joinTarget('ABC234 (joining code) ABCDEFGHJK (chhupa code)')).toBe('/remote/ABC234-ABCDEFGHJK');
    expect(joinTarget('live wala code: ABC234, secret wala code: ABCDEFGHJK')).toBe('/remote/ABC234-ABCDEFGHJK');
    expect(joinTarget('pehla code: ABC234, doosra code: ABCDEFGHJK')).toBe('/remote/ABC234-ABCDEFGHJK');
    expect(joinTarget('ABC234 hai code, ABCDEFGHJK hai secret')).toBe('/remote/ABC234-ABCDEFGHJK');
    // A lone secret beside a common alphabet-fitting word never invents a join.
    for (const lone of ['cheers ABCDEFGHJK', 'ABCDEFGHJK cheers', 'jeetay ABCDEFGHJK',
      'haaray ABCDEFGHJK', 'maaray ABCDEFGHJK', 'bhejay ABCDEFGHJK', 'rakhay ABCDEFGHJK',
      'quetta ABCDEFGHJK', 'ABCDEFGHJK quetta', 'sukkur ABCDEFGHJK', 'gujrat ABCDEFGHJK',
      'chhupa ABCDEFGHJK', 'ABCDEFGHJK chhupa']) {
      expect(joinTarget(lone)).toBeNull();
    }
    expect(joinTarget('ABC234 ABCDEFGHJK')).toBe('/remote/ABC234-ABCDEFGHJK');
  });

  it('time/colour: se-pehle/mein/aadhi-raat times, wala/kit colours', async () => {
    const { canonicalTime, canonicalColour, healColour } = await import('../src/live/inputLimits');
    expect(canonicalTime('maghrib se pehle 6:30')).toBe('18:30');
    expect(canonicalTime('isha se pehle 8:30')).toBe('20:30');
    expect(canonicalTime('fajr se pehle 4:30')).toBe('4:30');
    expect(canonicalTime('فجر کے بعد 5:30')).toBe('5:30');
    expect(canonicalTime('مغرب کے وقت 7:30')).toBe('19:30');
    expect(canonicalTime('عشا کے بعد 9:30')).toBe('21:30');
    expect(canonicalTime('din mein 2 baje')).toBe('14:00');
    expect(canonicalTime('raat mein 9 baje')).toBe('21:00');
    expect(canonicalTime('subah mein 7 baje')).toBe('7:00');
    expect(canonicalTime('aadhi raat 12:30')).toBe('0:30');
    expect(canonicalTime('aadhi raat ko 12:30')).toBe('0:30');
    expect(canonicalTime('aadhi raat')).toBe('0:00');
    expect(canonicalTime('sehar 4:30')).toBe('4:30');
    expect(canonicalTime('sehar ke waqt 4:30')).toBe('4:30');
    expect(canonicalTime('taraweeh ke baad 10:30')).toBe('22:30');
    expect(canonicalTime('7:30')).toBe('7:30');

    expect(canonicalColour('laal wala')).toBe('#FF0000');
    expect(canonicalColour('neela wala rang')).toBe('#0000FF');
    expect(canonicalColour('neeli wali')).toBe('#0000FF');
    expect(canonicalColour('kala wala hai')).toBe('#000000');
    expect(canonicalColour('rang laal wala')).toBe('#FF0000');
    expect(canonicalColour('kit laal')).toBe('#FF0000');
    expect(canonicalColour('laal kit')).toBe('#FF0000');
    expect(canonicalColour('jersey laal')).toBe('#FF0000');
    expect(canonicalColour('shirt neeli')).toBe('#0000FF');
    expect(canonicalColour('neeli shirt')).toBe('#0000FF');
    expect(canonicalColour('kit ka rang laal')).toBe('#FF0000');
    expect(canonicalColour('laal rang ki kit')).toBe('#FF0000');
    expect(healColour('laal wala')).toBe('#FF0000');
    const clash = await import('../src/design/clash');
    expect(clash.coloursClash('laal wala', 'kit laal')).toBe(true);
    expect(clash.coloursClash('laal wala', 'neela wala')).toBe(false);
  });

  it('number/bool/stamp: Urdu sau fractions, darjan, kar-do-na bools, word-year stamps', async () => {
    const { canonicalNumber, canonicalBool, canonicalStamp } = await import('../src/live/inputLimits');
    // سوا سو was 100.25, ساڑھے سو 100.5, پونے سو 99.75, ڈھائی سو NaN.
    expect(canonicalNumber('سوا سو')).toBe(125);
    expect(canonicalNumber('ساڑھے سو')).toBe(150);
    expect(canonicalNumber('پونے سو')).toBe(75);
    expect(canonicalNumber('ڈھائی سو')).toBe(250);
    expect(canonicalNumber('saade sau')).toBe(150);
    expect(canonicalNumber('paune sau')).toBe(75);
    expect(canonicalNumber('ninyanve')).toBe(99);
    expect(canonicalNumber('ek darjan')).toBe(12);
    expect(canonicalNumber('do darjan')).toBe(24);
    expect(canonicalNumber('half a hundred')).toBe(50);
    expect(canonicalNumber('aadha sau')).toBe(50);

    expect(canonicalBool('kar do na')).toBe(true);
    expect(canonicalBool('chalu kar do na')).toBe(true);
    expect(canonicalBool('band kar do na')).toBe(false);
    expect(canonicalBool('lagaa do')).toBe(true);
    expect(canonicalBool('rakh do')).toBe(true);
    expect(canonicalBool('hata do')).toBe(false);
    expect(canonicalBool('band ho gaya')).toBe(false);
    expect(canonicalBool('chalu ho gaya')).toBe(true);
    expect(canonicalBool('on ho gaya')).toBe(true);
    expect(canonicalBool('off ho gaya')).toBe(false);
    expect(canonicalBool('confirm ho gaya')).toBe(true);
    expect(canonicalBool('manzoor kar lo')).toBe(true);
    expect(canonicalBool('theek kar do')).toBe(true);
    expect(canonicalBool('sahi nahi hai bhai')).toBe(false);
    expect(canonicalBool('nahi bilkul galat')).toBe(false);
    expect(canonicalBool('کر دو')).toBe(true);
    expect(canonicalBool('چالو کر دو')).toBe(true);
    expect(canonicalBool('بند کر دو')).toBe(false);
    expect(canonicalBool('بند ہو گیا')).toBe(false);
    expect(canonicalBool('چالو ہو گیا')).toBe(true);
    expect(canonicalBool('غلط ہے')).toBe(false);
    expect(canonicalBool('صحیح نہیں ہے')).toBe(false);
    expect(canonicalBool('👍 theek hai')).toBe(true);
    expect(canonicalBool('theek hai 👍')).toBe(true);
    expect(canonicalBool('👎 galat')).toBe(false);
    expect(canonicalBool('🟢 on')).toBe(true);
    expect(canonicalBool('off 🔴')).toBe(false);
    expect(canonicalBool('na')).toBe(false);
    expect(canonicalBool('hai')).toBeUndefined();

    expect(canonicalStamp('bees disambar do hazaar chhabbees')).toBe(new Date(2026, 11, 20).getTime());
    expect(canonicalStamp('jumma ko 20 disambar 2026')).toBe(new Date(2026, 11, 20).getTime());
    expect(canonicalStamp('20 disambar 2026 jumma ko')).toBe(new Date(2026, 11, 20).getTime());
    expect(canonicalStamp('جمعہ 20 دسمبر 2026')).toBe(new Date(2026, 11, 20).getTime());
    expect(canonicalStamp('پیر 21 دسمبر 2026')).toBe(new Date(2026, 11, 21).getTime());
    expect(canonicalStamp('منگل 22 دسمبر 2026')).toBe(new Date(2026, 11, 22).getTime());
    expect(canonicalStamp('20 Dec 2026 shaam ko')).toBe(new Date(2026, 11, 20).getTime());
    expect(canonicalStamp('Dec 20 2026 evening')).toBe(new Date(2026, 11, 20).getTime());
  });

  it('storage: wala/kar-do-na/se-pehle copies heal on load, colours to hex', async () => {
    disk.set('cwm:match:m1', JSON.stringify({
      setup: {
        ...setup, overs: 'das',
        rules: { ballsPerOver: '6', wideRuns: 1, noBallRuns: 1, freeHit: 'chalu kar do na', lastManStands: 'band ho gaya' },
      },
      events: [{ type: 'ball', runs: '4', boundary: '👍 theek hai' }],
      liveCode: 'ABC234', designId: 'stadium',
      teamColours: ['laal wala', 'kit neela'],
      createdAt: 'das disambar do hazaar chhabbees', updatedAt: Date.now(),
      public: 'confirm ho gaya', scheduledDay: '20261221', scheduledTime: 'maghrib se pehle 6:30',
      watch: ['Dekh lo: https://youtube.com/watch?v=abc123', 'Facebook par dekhen: https://fb.watch/abc123'],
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
    expect(m?.scheduledTime).toBe('18:30');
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
    for (const t of ['maghrib se pehle 6:30', 'din mein 2 baje', 'aadhi raat 12:30', 'taraweeh ke baad 10:30']) {
      expect(sync.isSnapshot({ ...snap, scheduledTime: t })).toBe(false);
    }
    expect(sync.isSnapshot({ ...snap, setup: { ...setup, overs: 'سوا سو' } })).toBe(false);
    expect(sync.isSnapshot({
      ...snap,
      setup: { ...setup, rules: { ...rules, freeHit: 'chalu kar do na' } },
    })).toBe(false);
    expect(sync.isSnapshot({ ...snap, events: [{ type: 'ball', runs: 4, boundary: '👍 theek hai' }] })).toBe(false);
    // Duplicate players under the new role spellings are one player.
    const dupSetup = {
      ...setup,
      teams: [
        { name: 'Alpha Aces', short: 'AA', players: [{ id: 'p1', name: 'Ali (captain-keeper)' }, { id: 'p3', name: 'Ali (نائب کپتان)' }] },
        setup.teams[1],
      ],
    };
    expect(sync.isSnapshot({ ...snap, setup: dupSetup })).toBe(false);
    expect(sync.isSnapshot({
      ...snap,
      poll: {
        id: 'p', question: 'Who?', options: ['Ali (v.c.)', 'Ali'], counts: [0, 0],
        status: 'open', startedAt: now, updatedAt: now,
      },
    })).toBe(false);
    // A labelled watch link heals on the wire; an off-host one refuses.
    expect(sync.isSnapshot({ ...snap, watch: ['Dekh lo: https://youtube.com/watch?v=abc123', ''] })).toBe(true);
    expect(sync.isSnapshot({ ...snap, watch: ['Dekh lo: https://youtube.com.evil.com/watch?v=abc123', ''] })).toBe(false);
    // A wala/kit colour cleans to its hex like a named colour.
    expect(sync.isSnapshot({ ...snap, teamColours: ['laal wala', 'kit neela'] })).toBe(true);
    expect(sync.cleanLiveSnapshot({ ...snap, teamColours: ['laal wala', 'kit neela'] } as never).teamColours)
      .toEqual(['#FF0000', '#0000FF']);

    const poll = await import('../src/live/poll');
    expect(typeof poll.cleanPollInput('Kaun?', ['Ali (captain-keeper)', 'Ali'])).toBe('string');
    expect(typeof poll.cleanPollInput('Kaun?', ['Ali (v.c.)', 'Ali'])).toBe('string');
  });
});
