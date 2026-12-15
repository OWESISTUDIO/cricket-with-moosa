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

// Fresh permutations beyond pass 46: fill-in/temporary/main/second
// keeper roles and Urdu aarzi/uboori/asl/pehla keeper, video-dekho /
// sab-dekho / live-join-karo / tap-click / Urdu yahan-dekho watch
// labels (prefix and suffix), pehla-tukda / hissa-ek / part-one /
// shuru-akhir / aage-peeche join labels and part1/part2 query joins
// (swapped labelled parts still never invent a code), hote-hi /
// suraj-doobne-nikalne / chaand / roza times, gloves/helmet/shoes/
// moze garment colours, kar-dun / nahi-lagana / Urdu mat-lagao
// booleans, and san-prefixed word/numeric year stamps. Stored and
// backup copies heal; the public wire stays strict for phrase/text
// spellings; labels never launder an off-host link. Encoded/localhost
// size keys merge to the largest, and disagreeing result copies for
// one id keep the recorded result either order.
const rules = { ballsPerOver: 6, wideRuns: 1, noBallRuns: 1, freeHit: true, lastManStands: false };
const setup = {
  id: 'm1', title: 'A v B', overs: 10, battingFirst: 0 as const, rules,
  teams: [
    { name: 'Alpha Aces', short: 'AA', players: [{ id: 'p1', name: 'Ali' }] },
    { name: 'Bravo', short: 'BR', players: [{ id: 'p2', name: 'Zain' }] },
  ],
};

describe('remote/storage pass 47D', () => {
  it('name/link/join: fill-in keeper roles, video-dekho labels, tukda/part joins, swapped labels never invent', async () => {
    const { nameKeyOf, uniqueNames, cleanWatchLinks, isWatchLinks } = await import('../src/live/inputLimits');
    for (const n of ['Ali (fill-in keeper)', 'Ali (temporary keeper)', 'Ali (makeshift keeper)',
      'Ali (main keeper)', 'Ali (regular keeper)', 'Ali (first-choice keeper)',
      'Ali (starting keeper)', 'Ali (designated keeper)', 'Ali (second keeper)',
      'Ali (عارضی کیپر)', 'Ali (عبوری کپتان)', 'Ali (اصل کیپر)', 'Ali (پہلا کیپر)',
      'Ali (دوسرا کیپر)', 'Fill-in Keeper Ali']) {
      expect(nameKeyOf(n)).toBe(nameKeyOf('Ali'));
    }
    expect(uniqueNames(['Ali (fill-in keeper)', 'Ali'])).toBe(false);
    expect(nameKeyOf('Ali (all-rounder)')).not.toBe(nameKeyOf('Ali'));

    for (const wrapped of [
      'Video dekho: https://youtube.com/watch?v=abc123',
      'Sab dekho: https://youtube.com/watch?v=abc123',
      'Live join karo: https://youtube.com/watch?v=abc123',
      'Tap karo dekho: https://youtube.com/watch?v=abc123',
      'Click karo: https://youtube.com/watch?v=abc123',
      'یہاں دیکھو: https://youtube.com/watch?v=abc123',
      'لنک کھولو: https://youtube.com/watch?v=abc123',
      'لائیو جوائن کرو: https://youtube.com/watch?v=abc123',
      'https://youtube.com/watch?v=abc123 link kholo',
      'https://youtube.com/watch?v=abc123 yahan dekho',
      'https://youtube.com/watch?v=abc123 video dekho',
      'https://youtube.com/watch?v=abc123 live join karo',
    ]) {
      expect(cleanWatchLinks([wrapped, ''])[0]).toBe('https://youtube.com/watch?v=abc123');
    }
    expect(isWatchLinks(['Video dekho: https://youtube.com/watch?v=abc123', ''])).toBe(true);
    expect(cleanWatchLinks(['Video dekho: https://youtube.com.evil.com/watch?v=abc123', ''])[0]).toBe('');
    expect(cleanWatchLinks(['Live join karo: https://evil-youtube.com/watch?v=abc123', ''])[0]).toBe('');

    const { joinTarget } = await import('../src/team/joinTarget');
    for (const text of [
      'Pehla tukda: ABC234, doosra tukda: ABCDEFGHJK',
      'Hissa ek: ABC234, hissa do: ABCDEFGHJK',
      'Part one: ABC234, part two: ABCDEFGHJK',
      'First part: ABC234, second part: ABCDEFGHJK',
      'Code ek: ABC234, code do: ABCDEFGHJK',
      'Ek number code: ABC234, do number code: ABCDEFGHJK',
      'Shuru wala: ABC234, akhir wala: ABCDEFGHJK',
      'Aage wala: ABC234, peeche wala: ABCDEFGHJK',
      'Samne wala: ABC234, peeche wala: ABCDEFGHJK',
      'ABC234 pehla tukda hai, ABCDEFGHJK doosra tukda hai',
      'ABC234 (shuru wala), ABCDEFGHJK (akhir wala)',
      'https://x/join?part1=ABC234&part2=ABCDEFGHJK',
      'https://x/join?first=ABC234&second=ABCDEFGHJK',
      'https://x/join?part2=ABCDEFGHJK&part1=ABC234',
    ]) {
      expect(joinTarget(text)).toBe('/remote/ABC234-ABCDEFGHJK');
    }
    expect(joinTarget('Pehla tukda: ABCDEFGHJK, doosra tukda: ABC234')).toBeNull();
    expect(joinTarget('Shuru wala: ABCDEFGHJK, akhir wala: ABC234')).toBeNull();
    expect(joinTarget('Aage wala: ABCDEFGHJK, peeche wala: ABC234')).toBeNull();
    expect(joinTarget('Part one: ABCDEFGHJK, part two: ABC234')).toBeNull();
    expect(joinTarget('https://x/join?part1=ABCDEFGHJK&part2=ABC234')).toBeNull();
  });

  it('time/colour: hote-hi/suraj/chaand/roza times, gloves/shoes colours', async () => {
    const { canonicalTime, canonicalColour, healColour } = await import('../src/live/inputLimits');
    expect(canonicalTime('maghrib hote hi 7:30')).toBe('19:30');
    expect(canonicalTime('isha hote hi 9:30')).toBe('21:30');
    expect(canonicalTime('fajr hote hi 5:30')).toBe('5:30');
    expect(canonicalTime('suraj doobne ke baad 7:30')).toBe('19:30');
    expect(canonicalTime('suraj nikalne ke baad 6:30')).toBe('6:30');
    expect(canonicalTime('سورج ڈوبنے کے بعد 7:30')).toBe('19:30');
    expect(canonicalTime('سورج نکلنے کے بعد 6:30')).toBe('6:30');
    expect(canonicalTime('chaand nikalne ke baad 8:30')).toBe('20:30');
    expect(canonicalTime('roza kholne ke baad 7:30')).toBe('19:30');
    expect(canonicalTime('roza band karne se pehle 5:30')).toBe('5:30');
    expect(canonicalTime('7:30')).toBe('7:30');

    for (const c of ['gloves laal', 'laal gloves', 'helmet laal', 'laal helmet',
      'pads laal', 'shoes laal', 'laal shoes', 'socks laal', 'moze laal', 'laal moze',
      'joote laal', 'hoodie laal', 'vest laal', 'bib laal',
      'دستانے لال', 'جوتے لال', 'موزے لال', 'laal gloves wali team']) {
      expect(canonicalColour(c)).toBe('#FF0000');
    }
    expect(healColour('gloves laal')).toBe('#FF0000');
    const clash = await import('../src/design/clash');
    expect(clash.coloursClash('gloves laal', 'laal shoes')).toBe(true);
    expect(clash.coloursClash('gloves laal', 'neele moze')).toBe(false);
  });

  it('bool/stamp: kar-dun/nahi-lagana bools, san year stamps', async () => {
    const { canonicalBool, canonicalStamp } = await import('../src/live/inputLimits');
    expect(canonicalBool('kar dun')).toBe(true);
    expect(canonicalBool('kar doon')).toBe(true);
    expect(canonicalBool('laga dun')).toBe(true);
    expect(canonicalBool('rakh dun')).toBe(true);
    expect(canonicalBool('shuru kar dun')).toBe(true);
    expect(canonicalBool('kar doon ga')).toBe(true);
    expect(canonicalBool('laga doon ga')).toBe(true);
    expect(canonicalBool('کر دوں')).toBe(true);
    expect(canonicalBool('لگا دوں')).toBe(true);
    expect(canonicalBool('band kar dun')).toBe(false);
    expect(canonicalBool('hata dun')).toBe(false);
    expect(canonicalBool('nahi lagana')).toBe(false);
    expect(canonicalBool('nahi lagaon ga')).toBe(false);
    expect(canonicalBool('مت لگاؤ')).toBe(false);
    expect(canonicalBool('کبھی نہیں')).toBe(false);
    expect(canonicalBool('بند کر دوں')).toBe(false);
    expect(canonicalBool('ہٹا دوں')).toBe(false);
    expect(canonicalBool('hai')).toBeUndefined();

    const day = new Date(2026, 11, 20).getTime();
    expect(canonicalStamp('bees disambar san do hazaar chhabis')).toBe(day);
    expect(canonicalStamp('20 disambar san 2026')).toBe(day);
    expect(canonicalStamp('20 disambar san do hazaar chhabis')).toBe(day);
    expect(canonicalStamp('bees disambar سن 2026')).toBe(day);
  });

  it('storage/backup/mqtt: new copies heal, size keys merge largest, result copies merge', async () => {
    disk.set('cwm:match:m1', JSON.stringify({
      setup: {
        ...setup, overs: 'das',
        rules: { ballsPerOver: '6', wideRuns: 1, noBallRuns: 1, freeHit: 'kar dun', lastManStands: 'nahi lagana' },
      },
      events: [{ type: 'ball', runs: '4', boundary: 'لگا دوں' }],
      liveCode: 'ABC234', designId: 'stadium',
      teamColours: ['gloves laal', 'neele moze'],
      createdAt: 'das disambar san do hazaar chhabis', updatedAt: Date.now(),
      public: 'کر دوں', scheduledDay: '20261221', scheduledTime: 'maghrib hote hi 7:30',
      watch: ['Video dekho: https://youtube.com/watch?v=abc123', 'Live join karo: https://fb.watch/abc123'],
    }));
    disk.set('cwm:matches', JSON.stringify(['m1']));
    const matches = await import('../src/store/matches');
    await matches.loadMatches();
    const m = matches.getMatch('m1');
    expect(m?.setup.rules).toMatchObject({ ballsPerOver: 6, freeHit: true, lastManStands: false });
    expect(m?.events).toEqual([{ type: 'ball', runs: 4, boundary: true }]);
    expect(m?.teamColours).toEqual(['#FF0000', '#0000FF']);
    expect(m?.createdAt).toBe(new Date(2026, 11, 10).getTime());
    expect(m?.public).toBe(true);
    expect(m?.scheduledTime).toBe('19:30');
    expect(m?.watch).toEqual(['https://youtube.com/watch?v=abc123', 'https://fb.watch/abc123']);

    const backup = await import('../src/store/backup');
    const record = (id: string) => ({
      setup: { ...setup, id }, events: [], liveCode: 'ABC234', designId: 'stadium',
      teamColours: ['#FF0000', '#0000FF'], createdAt: Date.now(), updatedAt: Date.now(),
    });
    const result = await backup.importBackup(JSON.stringify({
      kind: 'Cricket With Moosa Backup', v: 'ek',
      matches: [record('m2'), record('{ m2 }'), record('m2 ')], tournaments: [],
    }));
    expect(result.importedMatches).toBe(1);
    expect(result.duplicateMatches).toBe(2);

    const mqtt = await import('../src/live/mqtt');
    expect(mqtt.canonicalTopic('cricketwithmoosa//v1/{ABC234}/cmd/'))
      .toBe('cricketwithmoosa/v1/ABC234/cmd');

    // Encoded / localhost / plain size keys for one file disagreeing
    // keep the largest real size in either map order.
    const storage = await import('../src/engine/storage');
    const carrier = (id: string) => ({
      setup: { id, title: id }, events: [],
      recordings: [{ path: 'file:///same%20file.mp4', start: 1, end: 2 }],
    });
    expect(storage.totalVideoBytes([carrier('a'), carrier('b')],
      new Map([['/same file.mp4', 100], ['FILE:///same%20file.mp4', 0]]))).toBe(100);
    expect(storage.totalVideoBytes([carrier('a')],
      new Map([['file://localhost/same%20file.mp4', 0], ['/same file.mp4', 100]]))).toBe(100);
    expect(storage.matchVideoBytes(carrier('a'),
      new Map([['/same file.mp4', 50], ['file:///same%20file.mp4?x=1', 100]]))).toBe(100);

    // Disagreeing result copies for one id: the recorded result wins
    // either order, so a finished match's videos are not blocked.
    const done = { setup: { id: 'm9', title: 'Done' }, events: [{ type: 'ball' }],
      recordings: [{ path: '/done.mp4', start: 1, end: 2 }] };
    for (const results of [
      new Map([['m9', true], ['{m9}', false]]),
      new Map([['{m9}', false], [' m9 ', true]]),
    ]) {
      expect(storage.rankVideoMatches([done], new Map([['/done.mp4', 10]]), results)[0]?.blocked).toBe(false);
      expect(storage.clearableMatches([done], results)).toHaveLength(1);
    }

    const poll = await import('../src/live/poll');
    await poll.saveMyVote('АBC234', '{p:1}', 2);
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
    for (const t of ['maghrib hote hi 7:30', 'suraj doobne ke baad 7:30', 'roza kholne ke baad 7:30']) {
      expect(sync.isSnapshot({ ...snap, scheduledTime: t })).toBe(false);
    }
    expect(sync.isSnapshot({
      ...snap,
      setup: { ...setup, rules: { ...rules, freeHit: 'kar dun' } },
    })).toBe(false);
    expect(sync.isSnapshot({ ...snap, events: [{ type: 'ball', runs: 4, boundary: 'لگا دوں' }] })).toBe(false);
    const dupSetup = {
      ...setup,
      teams: [
        { name: 'Alpha Aces', short: 'AA', players: [{ id: 'p1', name: 'Ali (fill-in keeper)' }, { id: 'p3', name: 'Ali (second keeper)' }] },
        setup.teams[1],
      ],
    };
    expect(sync.isSnapshot({ ...snap, setup: dupSetup })).toBe(false);
    expect(sync.isSnapshot({
      ...snap,
      poll: {
        id: 'p', question: 'Who?', options: ['Ali (fill-in keeper)', 'Ali'], counts: [0, 0],
        status: 'open', startedAt: now, updatedAt: now,
      },
    })).toBe(false);
    expect(sync.isSnapshot({ ...snap, watch: ['Video dekho: https://youtube.com/watch?v=abc123', ''] })).toBe(true);
    expect(sync.isSnapshot({ ...snap, watch: ['Video dekho: https://youtube.com.evil.com/watch?v=abc123', ''] })).toBe(false);
    expect(sync.isSnapshot({ ...snap, teamColours: ['gloves laal', 'neele moze'] })).toBe(true);
    expect(sync.cleanLiveSnapshot({ ...snap, teamColours: ['gloves laal', 'neele moze'] } as never).teamColours)
      .toEqual(['#FF0000', '#0000FF']);

    const poll = await import('../src/live/poll');
    expect(typeof poll.cleanPollInput('Kaun?', ['Ali (fill-in keeper)', 'Ali'])).toBe('string');
  });
});
