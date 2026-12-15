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

// Fresh permutations beyond pass 50 (none of its squad/overseas roles /
// click-play watch labels / front-back join labels / sunrise-sunset-meal
// times / blazer-tie garment colours / set-ready bools / day-of-AD stamps
// / score numbers / backslash traversal): academy/domestic/international/
// franchise/contracted/registered player roles, tap-here/touch-karo/
// link-dabao watch labels (prefix and suffix, Urdu too), top-bottom /
// upper-lower / main-secondary / oopar-talay join labels (label-first and
// value-first; swapped labels and a lone secret beside top/bottom/main
// never invent a code), midday/brunch/tea-time/chai/school/office times,
// sherwani/angrakha/chunni/lungi/dhoti/pathani garment colours and
// anaabi/kafoori/gulnaar colour names, approved/cleared/ijazat booleans,
// dotted month-name stamps (20.Dec.2026 and its orders), and collective
// numbers (pair/couple/trio/quartet/baker's dozen/gross). Stored and
// backup copies heal; the public wire stays strict for phrase/text
// spellings; labels never launder an off-host link. A recording named
// through Unicode-slash dot-segments (plain and percent-encoded) is a
// traversal form and names no piece, while a lone Unicode slash inside a
// real file name stays a name.
const rules = { ballsPerOver: 6, wideRuns: 1, noBallRuns: 1, freeHit: true, lastManStands: false };
const setup = {
  id: 'm1', title: 'A v B', overs: 10, battingFirst: 0 as const, rules,
  teams: [
    { name: 'Alpha Aces', short: 'AA', players: [{ id: 'p1', name: 'Ali' }] },
    { name: 'Bravo', short: 'BR', players: [{ id: 'p2', name: 'Zain' }] },
  ],
};

describe('remote/storage pass 51D', () => {
  it('name/link/join: academy roles, tap-here labels, top/bottom joins, swapped never invent', async () => {
    const { nameKeyOf, uniqueNames, cleanWatchLinks, isWatchLinks } = await import('../src/live/inputLimits');
    for (const n of ['Ali (academy player)', 'Ali (domestic player)', 'Ali (international player)',
      'Ali (franchise player)', 'Ali (contracted player)', 'Ali (registered player)',
      'Ali (اکیڈمی کھلاڑی)', 'Ali (بین الاقوامی کھلاڑی)', 'Academy Player Ali', 'Domestic Player: Ali']) {
      expect(nameKeyOf(n)).toBe(nameKeyOf('Ali'));
    }
    expect(uniqueNames(['Ali (academy player)', 'Ali'])).toBe(false);
    expect(nameKeyOf('Ali (bowler)')).not.toBe(nameKeyOf('Ali'));

    for (const wrapped of [
      'Tap here: https://youtube.com/watch?v=abc123',
      'Touch karo: https://youtube.com/watch?v=abc123',
      'Link dabao: https://youtube.com/watch?v=abc123',
      'Screen chhoo: https://youtube.com/watch?v=abc123',
      'یہاں ٹیپ کرو: https://youtube.com/watch?v=abc123',
      'لنک دباؤ: https://youtube.com/watch?v=abc123',
      'https://youtube.com/watch?v=abc123 tap here',
      'https://youtube.com/watch?v=abc123 touch karo',
      'https://youtube.com/watch?v=abc123 link dabao',
      'https://youtube.com/watch?v=abc123 screen chhoo',
    ]) {
      expect(cleanWatchLinks([wrapped, ''])[0]).toBe('https://youtube.com/watch?v=abc123');
    }
    expect(isWatchLinks(['Tap here: https://youtube.com/watch?v=abc123', ''])).toBe(true);
    expect(cleanWatchLinks(['Tap here: https://youtube.com.evil.com/watch?v=abc123', ''])[0]).toBe('');
    expect(cleanWatchLinks(['Link dabao: https://evil-youtube.com/watch?v=abc123', ''])[0]).toBe('');

    const { joinTarget } = await import('../src/team/joinTarget');
    for (const text of [
      'Top code: ABC234, bottom code: ABCDEFGHJK',
      'Top: ABC234, bottom: ABCDEFGHJK',
      'Upper: ABC234, lower: ABCDEFGHJK',
      'Main code: ABC234, secondary code: ABCDEFGHJK',
      'Main: ABC234, secondary: ABCDEFGHJK',
      'Oopar wala: ABC234, talay wala: ABCDEFGHJK',
      'Bottom: ABCDEFGHJK, top: ABC234',
      'Lower: ABCDEFGHJK, upper: ABC234',
      'Secondary: ABCDEFGHJK, main: ABC234',
      'Talay wala: ABCDEFGHJK, oopar wala: ABC234',
      'ABC234 top hai, ABCDEFGHJK bottom hai',
      'ABC234 main hai, ABCDEFGHJK secondary hai',
      'ABC234 (top), ABCDEFGHJK (bottom)',
      'ABCDEFGHJK (lower), ABC234 (upper)',
      'ABCDEFGHJK (secondary), ABC234 (main)',
    ]) {
      expect(joinTarget(text)).toBe('/remote/ABC234-ABCDEFGHJK');
    }
    expect(joinTarget('Top: ABCDEFGHJK, bottom: ABC234')).toBeNull();
    expect(joinTarget('Upper: ABCDEFGHJK, lower: ABC234')).toBeNull();
    expect(joinTarget('Main: ABCDEFGHJK, secondary: ABC234')).toBeNull();
    expect(joinTarget('Oopar: ABCDEFGHJK, talay: ABC234')).toBeNull();
    expect(joinTarget('ABCDEFGHJK top hai, ABC234 bottom hai')).toBeNull();
    expect(joinTarget('top ABCDEFGHJK')).toBeNull();
    expect(joinTarget('ABCDEFGHJK bottom')).toBeNull();
    expect(joinTarget('main ABCDEFGHJK')).toBeNull();
    expect(joinTarget('ABCDEFGHJK secondary')).toBeNull();
  });

  it('time/colour: midday/brunch/tea times, sherwani garments and anaabi colours', async () => {
    const { canonicalTime, canonicalColour, healColour } = await import('../src/live/inputLimits');
    expect(canonicalTime('midday 12:30')).toBe('12:30');
    expect(canonicalTime('12:30 midday')).toBe('12:30');
    expect(canonicalTime('brunch 11:30')).toBe('11:30');
    expect(canonicalTime('11:30 brunch')).toBe('11:30');
    expect(canonicalTime('tea time 5:30')).toBe('17:30');
    expect(canonicalTime('5:30 tea time')).toBe('17:30');
    expect(canonicalTime('chai ka waqt 5:30')).toBe('17:30');
    expect(canonicalTime('5:30 chai ka waqt')).toBe('17:30');
    expect(canonicalTime('چائے کا وقت 5:30')).toBe('17:30');
    expect(canonicalTime('school time 8:00')).toBe('8:00');
    expect(canonicalTime('8:00 school time')).toBe('8:00');
    expect(canonicalTime('office time 9:00')).toBe('9:00');
    expect(canonicalTime('daftar ka waqt 9:00')).toBe('9:00');
    expect(canonicalTime('tea-time 5:30')).toBe('17:30');
    expect(canonicalTime('mid-day 12:30')).toBe('12:30');
    expect(canonicalTime('7:30')).toBe('7:30');

    for (const c of ['sherwani laal', 'laal sherwani', 'angrakha laal', 'chunni laal',
      'lungi laal', 'dhoti laal', 'pathani laal',
      'شیروانی لال', 'انگرکھا لال', 'چنی لال', 'لنگی لال', 'دھوتی لال']) {
      expect(canonicalColour(c)).toBe('#FF0000');
    }
    expect(canonicalColour('anaabi')).toBe('#800000');
    expect(canonicalColour('عنابی')).toBe('#800000');
    expect(canonicalColour('kafoori')).toBe('#F5F5F5');
    expect(canonicalColour('gulnaar')).toBe('#E0115F');
    expect(canonicalColour('گلنار')).toBe('#E0115F');
    expect(healColour('sherwani laal')).toBe('#FF0000');
    const clash = await import('../src/design/clash');
    expect(clash.coloursClash('sherwani laal', 'lungi laal')).toBe(true);
    expect(clash.coloursClash('sherwani laal', 'neeli chunni')).toBe(false);
  });

  it('bool/stamp/number: approved/ijazat bools, dotted month stamps, collective numbers', async () => {
    const { canonicalBool, canonicalStamp, canonicalNumber } = await import('../src/live/inputLimits');
    for (const b of ['approved hai', 'cleared hai', 'ijazat hai', 'allowed hai',
      'permitted hai', 'اجازت ہے', 'منظور شدہ ہے']) {
      expect(canonicalBool(b)).toBe(true);
    }
    for (const b of ['approved nahi', 'ijazat nahi', 'disapproved hai',
      'not approved', 'fail hai', 'اجازت نہیں', 'نامنظور شدہ ہے']) {
      expect(canonicalBool(b)).toBe(false);
    }
    expect(canonicalBool('shayad')).toBeUndefined();

    const day = new Date(2026, 11, 20).getTime();
    expect(canonicalStamp('20.Dec.2026')).toBe(day);
    expect(canonicalStamp('Dec.20.2026')).toBe(day);
    expect(canonicalStamp('2026.Dec.20')).toBe(day);
    expect(canonicalStamp('20.دسمبر.2026')).toBe(day);
    expect(canonicalStamp('20.December.2026')).toBe(day);
    expect(canonicalStamp('20.Dec.2026 7:30 pm')).toBe(new Date(2026, 11, 20, 19, 30).getTime());
    expect(canonicalStamp('20 Dec 2026')).toBe(day);

    expect(canonicalNumber('a pair')).toBe(2);
    expect(canonicalNumber('pair overs')).toBe(2);
    expect(canonicalNumber('a couple')).toBe(2);
    expect(canonicalNumber('couple overs')).toBe(2);
    expect(canonicalNumber('trio')).toBe(3);
    expect(canonicalNumber('quartet')).toBe(4);
    expect(canonicalNumber('quintet')).toBe(5);
    expect(canonicalNumber('sextet')).toBe(6);
    expect(canonicalNumber("baker's dozen")).toBe(13);
    expect(canonicalNumber("baker's dozen overs")).toBe(13);
    expect(canonicalNumber('a gross')).toBe(144);
    expect(canonicalNumber('half a gross')).toBe(72);
    expect(canonicalNumber('two gross')).toBe(288);
    expect(canonicalNumber('a pair of overs')).toBe(2);
    expect(canonicalNumber('a couple of overs')).toBe(2);
    expect(canonicalNumber("baker’s dozen")).toBe(13);
  });

  it('storage/backup/mqtt: new copies heal, unicode-slash traversal names no piece', async () => {
    disk.set('cwm:match:m1', JSON.stringify({
      setup: {
        ...setup, overs: "baker's dozen",
        rules: { ballsPerOver: '6', wideRuns: 1, noBallRuns: 1, freeHit: 'approved hai', lastManStands: 'ijazat nahi' },
      },
      events: [{ type: 'ball', runs: '4', boundary: 'اجازت ہے' }],
      liveCode: 'ABC234', designId: 'stadium',
      teamColours: ['sherwani laal', 'neeli chunni'],
      createdAt: '10.Dec.2026', updatedAt: Date.now(),
      public: 'approved hai', scheduledDay: '20261221', scheduledTime: 'tea time 5:30',
      watch: ['Tap here: https://youtube.com/watch?v=abc123', 'Link dabao: https://fb.watch/abc123'],
    }));
    disk.set('cwm:matches', JSON.stringify(['m1']));
    const matches = await import('../src/store/matches');
    await matches.loadMatches();
    const m = matches.getMatch('m1');
    expect(m?.setup.overs).toBe(13);
    expect(m?.setup.rules).toMatchObject({ ballsPerOver: 6, freeHit: true, lastManStands: false });
    expect(m?.events).toEqual([{ type: 'ball', runs: 4, boundary: true }]);
    expect(m?.teamColours).toEqual(['#FF0000', '#0000FF']);
    expect(m?.createdAt).toBe(new Date(2026, 11, 10).getTime());
    expect(m?.public).toBe(true);
    expect(m?.scheduledTime).toBe('17:30');
    expect(m?.watch).toEqual(['https://youtube.com/watch?v=abc123', 'https://fb.watch/abc123']);

    const backup = await import('../src/store/backup');
    const record = (id: string) => ({
      setup: { ...setup, id }, events: [], liveCode: 'ABC234', designId: 'stadium',
      teamColours: ['#FF0000', '#0000FF'], createdAt: Date.now(), updatedAt: Date.now(),
    });
    const result = await backup.importBackup(JSON.stringify({
      kind: 'Cricket With Moosa Backup', v: 'ek',
      matches: [record('m2'), record('{m2}'), record('ｍ2')], tournaments: [],
    }));
    expect(result.importedMatches).toBe(1);
    expect(result.duplicateMatches).toBe(2);

    const mqtt = await import('../src/live/mqtt');
    expect(mqtt.canonicalTopic('cricketwithmoosa / v1 / ABC234 / cmd'))
      .toBe('cricketwithmoosa/v1/ABC234/cmd');

    // A recording named through Unicode-slash dot-segments, plain and
    // percent-encoded, is traversal: it names no piece. A two-dot leader
    // inside a real file name is still that file.
    const storage = await import('../src/engine/storage');
    const carrier = (id: string, path: string) => ({
      setup: { id, title: id }, events: [],
      recordings: [{ path, start: 1, end: 2 }],
    });
    const carriers = [
      carrier('a', '/x∕..∕same file.mp4'),
      carrier('b', 'file:///x/%E2%88%95..%E2%88%95same%20file.mp4'),
      carrier('c', '/same file.mp4'),
      carrier('d', '/x/same∕file.mp4'),
    ];
    expect(storage.allRecordingPaths(carriers)).toEqual(['/same file.mp4', '/x/same∕file.mp4']);
    expect(storage.totalVideoBytes(carriers, new Map([['/same file.mp4', 100]]))).toBe(100);

    const poll = await import('../src/live/poll');
    await poll.saveMyVote('abc234', 'p:1', 2);
    expect(await poll.loadMyVote('ABC234', 'p:1')).toBe(2);
  });

  it('wire strict: new phrase times and text-typed fields are refused, not healed', async () => {
    const sync = await import('../src/live/sync');
    const now = Date.now();
    const snap = {
      v: 1, updatedAt: now, designId: 'stadium', teamColours: ['#111', '#222'],
      setup, events: [],
    };
    expect(sync.isSnapshot(snap)).toBe(true);
    for (const t of ['tea time 5:30', 'brunch 11:30', 'midday 12:30']) {
      expect(sync.isSnapshot({ ...snap, scheduledTime: t })).toBe(false);
    }
    expect(sync.isSnapshot({
      ...snap,
      setup: { ...setup, rules: { ...rules, freeHit: 'approved hai' } },
    })).toBe(false);
    expect(sync.isSnapshot({ ...snap, events: [{ type: 'ball', runs: 4, boundary: 'اجازت ہے' }] })).toBe(false);
    const dupSetup = {
      ...setup,
      teams: [
        { name: 'Alpha Aces', short: 'AA', players: [{ id: 'p1', name: 'Ali (academy player)' }, { id: 'p3', name: 'Ali (domestic player)' }] },
        setup.teams[1],
      ],
    };
    expect(sync.isSnapshot({ ...snap, setup: dupSetup })).toBe(false);
    expect(sync.isSnapshot({
      ...snap,
      poll: {
        id: 'p', question: 'Who?', options: ['Ali (academy player)', 'Ali'], counts: [0, 0],
        status: 'open', startedAt: now, updatedAt: now,
      },
    })).toBe(false);
    expect(sync.isSnapshot({ ...snap, watch: ['Tap here: https://youtube.com/watch?v=abc123', ''] })).toBe(true);
    expect(sync.isSnapshot({ ...snap, watch: ['Link dabao: https://youtube.com.evil.com/watch?v=abc123', ''] })).toBe(false);
    expect(sync.isSnapshot({ ...snap, teamColours: ['sherwani laal', 'neeli chunni'] })).toBe(true);
    expect(sync.cleanLiveSnapshot({ ...snap, teamColours: ['sherwani laal', 'neeli chunni'] } as never).teamColours)
      .toEqual(['#FF0000', '#0000FF']);

    const poll = await import('../src/live/poll');
    expect(typeof poll.cleanPollInput('Kaun?', ['Ali (academy player)', 'Ali'])).toBe('string');
  });
});
