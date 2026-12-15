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

// Fresh permutations beyond pass 48 (none of its 12th-man roles /
// watch-kholo-chalao / left-right join + code-doosra / dopeher-chand
// times / coat-kurta-gehra colours / bool dein-ge / ordinal stamps /
// spoken decimals): guest/loan/bench/playing-XI squad roles,
// screen-mobile-TV-par-dekho and button-dabao watch labels (prefix and
// suffix, Urdu too), zahir-poshida / public-private / open-hidden join
// labels (label-first and value-first; swapped labels and a lone secret
// beside public/hidden never invent a code), tahajjud / ishraq /
// chasht / qailula times, pagri-rumaal-saree-burqa garment colours and
// kesariya/badami/zaitooni/sharabi/pista colour names, taiyaar-mukammal
// / chal-khul-gaya and ruk-tham-gaya booleans, "20th of December" /
// apostrophe-year / dotted / Roman-numeral stamps, and aur/and fraction
// plus Roman-numeral numbers. Stored and backup copies heal; the public
// wire stays strict for phrase/text spellings; labels never launder an
// off-host link. A recording named through dot-segments (plain and
// percent-encoded) is a traversal form and names no piece.
const rules = { ballsPerOver: 6, wideRuns: 1, noBallRuns: 1, freeHit: true, lastManStands: false };
const setup = {
  id: 'm1', title: 'A v B', overs: 10, battingFirst: 0 as const, rules,
  teams: [
    { name: 'Alpha Aces', short: 'AA', players: [{ id: 'p1', name: 'Ali' }] },
    { name: 'Bravo', short: 'BR', players: [{ id: 'p2', name: 'Zain' }] },
  ],
};

describe('remote/storage pass 49D', () => {
  it('name/link/join: guest/loan roles, screen-par labels, zahir/poshida joins, swapped never invent', async () => {
    const { nameKeyOf, uniqueNames, cleanWatchLinks, isWatchLinks } = await import('../src/live/inputLimits');
    for (const n of ['Ali (guest player)', 'Ali (loan player)', 'Ali (bench player)',
      'Ali (playing XI)', 'Ali (starting XI)', 'Ali (guest)',
      'Ali (مہمان کھلاڑی)', 'Ali (ادھار کھلاڑی)', 'Guest Player Ali', 'Bench: Ali']) {
      expect(nameKeyOf(n)).toBe(nameKeyOf('Ali'));
    }
    expect(uniqueNames(['Ali (guest player)', 'Ali'])).toBe(false);
    expect(nameKeyOf('Ali (bowler)')).not.toBe(nameKeyOf('Ali'));

    for (const wrapped of [
      'Screen par dekho: https://youtube.com/watch?v=abc123',
      'Mobile par dekho: https://youtube.com/watch?v=abc123',
      'TV par dekho: https://youtube.com/watch?v=abc123',
      'Button dabao: https://youtube.com/watch?v=abc123',
      'Dabao aur dekho: https://youtube.com/watch?v=abc123',
      'اسکرین پر دیکھو: https://youtube.com/watch?v=abc123',
      'موبائل پر دیکھو: https://youtube.com/watch?v=abc123',
      'بٹن دباؤ: https://youtube.com/watch?v=abc123',
      'https://youtube.com/watch?v=abc123 screen par dekho',
      'https://youtube.com/watch?v=abc123 mobile par dekho',
      'https://youtube.com/watch?v=abc123 button dabao',
      'https://youtube.com/watch?v=abc123 dabao aur dekho',
    ]) {
      expect(cleanWatchLinks([wrapped, ''])[0]).toBe('https://youtube.com/watch?v=abc123');
    }
    expect(isWatchLinks(['Screen par dekho: https://youtube.com/watch?v=abc123', ''])).toBe(true);
    expect(cleanWatchLinks(['Screen par dekho: https://youtube.com.evil.com/watch?v=abc123', ''])[0]).toBe('');
    expect(cleanWatchLinks(['Button dabao: https://evil-youtube.com/watch?v=abc123', ''])[0]).toBe('');

    const { joinTarget } = await import('../src/team/joinTarget');
    for (const text of [
      'Zahir wala: ABC234, poshida wala: ABCDEFGHJK',
      'Zahir: ABC234, poshida: ABCDEFGHJK',
      'Public code: ABC234, private code: ABCDEFGHJK',
      'Public: ABC234, private: ABCDEFGHJK',
      'Open code: ABC234, hidden code: ABCDEFGHJK',
      'Open: ABC234, hidden: ABCDEFGHJK',
      'Poshida wala: ABCDEFGHJK, zahir wala: ABC234',
      'Private: ABCDEFGHJK, public: ABC234',
      'Hidden: ABCDEFGHJK, open: ABC234',
      'ABC234 zahir hai, ABCDEFGHJK poshida hai',
      'ABC234 public hai, ABCDEFGHJK private hai',
      'ABC234 (zahir), ABCDEFGHJK (poshida)',
      'ABCDEFGHJK (hidden), ABC234 (open)',
    ]) {
      expect(joinTarget(text)).toBe('/remote/ABC234-ABCDEFGHJK');
    }
    expect(joinTarget('Zahir: ABCDEFGHJK, poshida: ABC234')).toBeNull();
    expect(joinTarget('Public: ABCDEFGHJK, private: ABC234')).toBeNull();
    expect(joinTarget('Open: ABCDEFGHJK, hidden: ABC234')).toBeNull();
    expect(joinTarget('ABCDEFGHJK zahir hai, ABC234 poshida hai')).toBeNull();
    expect(joinTarget('public ABCDEFGHJK')).toBeNull();
    expect(joinTarget('ABCDEFGHJK hidden')).toBeNull();
    expect(joinTarget('ABCDEFGHJK public')).toBeNull();
  });

  it('time/colour: tahajjud/ishraq/chasht/qailula times, pagri/rumaal and kesariya colours', async () => {
    const { canonicalTime, canonicalColour, healColour } = await import('../src/live/inputLimits');
    expect(canonicalTime('tahajjud 3:30')).toBe('3:30');
    expect(canonicalTime('3:30 tahajjud')).toBe('3:30');
    expect(canonicalTime('تہجد 3:30')).toBe('3:30');
    expect(canonicalTime('ishraq 6:30')).toBe('6:30');
    expect(canonicalTime('اشراق 6:30')).toBe('6:30');
    expect(canonicalTime('chasht 10:30')).toBe('10:30');
    expect(canonicalTime('چاشت 10:30')).toBe('10:30');
    expect(canonicalTime('qailula 2:30')).toBe('14:30');
    expect(canonicalTime('2:30 qailula')).toBe('14:30');
    expect(canonicalTime('قیلولہ 2:30')).toBe('14:30');
    expect(canonicalTime('7:30')).toBe('7:30');

    for (const c of ['pagri laal', 'laal pagri', 'rumaal laal', 'saree laal',
      'sari laal', 'burqa laal', 'hijab laal', 'waistcoat laal',
      'shervani laal', 'gharara laal', 'lehenga laal', 'chunri laal',
      'odhni laal', 'پگڑی لال', 'رومال لال', 'ساڑی لال', 'برقع لال', 'حجاب لال']) {
      expect(canonicalColour(c)).toBe('#FF0000');
    }
    expect(canonicalColour('kesariya')).toBe('#FF9933');
    expect(canonicalColour('badami')).toBe('#EADDCA');
    expect(canonicalColour('zaitooni')).toBe('#808000');
    expect(canonicalColour('زیتونی')).toBe('#808000');
    expect(canonicalColour('sharabi')).toBe('#722F37');
    expect(canonicalColour('شرابی')).toBe('#722F37');
    expect(canonicalColour('pista')).toBe('#93C572');
    expect(healColour('pagri laal')).toBe('#FF0000');
    const clash = await import('../src/design/clash');
    expect(clash.coloursClash('pagri laal', 'saree laal')).toBe(true);
    expect(clash.coloursClash('pagri laal', 'neela rumaal')).toBe(false);
  });

  it('bool/stamp/number: taiyaar/mukammal bools, of-December stamps, aur-fraction numbers', async () => {
    const { canonicalBool, canonicalStamp, canonicalNumber } = await import('../src/live/inputLimits');
    for (const b of ['taiyaar hai', 'tayyar hai', 'taiyaar', 'mukammal hai',
      'mukammal', 'poora ho gaya', 'chal gaya', 'khul gaya',
      'تیار ہے', 'مکمل ہے', 'پورا ہو گیا', 'چل گیا', 'کھل گیا']) {
      expect(canonicalBool(b)).toBe(true);
    }
    for (const b of ['ruk gaya', 'tham gaya', 'adhura hai', 'taiyaar nahi',
      'nahi taiyaar', 'رک گیا', 'تھم گیا', 'ادھورا ہے', 'تیار نہیں']) {
      expect(canonicalBool(b)).toBe(false);
    }
    expect(canonicalBool('shayad')).toBeUndefined();

    const day = new Date(2026, 11, 20).getTime();
    expect(canonicalStamp('20th of December 2026')).toBe(day);
    expect(canonicalStamp('the 20th of December 2026')).toBe(day);
    expect(canonicalStamp("20 Dec '26")).toBe(day);
    expect(canonicalStamp('20.12.2026')).toBe(day);
    expect(canonicalStamp('XX Dec MMXXVI')).toBe(day);
    expect(canonicalStamp('20 Dec 2026')).toBe(day);

    expect(canonicalNumber('do aur aadha')).toBe(2.5);
    expect(canonicalNumber('teen aur pauna')).toBe(3.75);
    expect(canonicalNumber('ek aur sawa')).toBe(1.25);
    expect(canonicalNumber('two and a quarter')).toBe(2.25);
    expect(canonicalNumber('three and three quarters')).toBe(3.75);
    expect(canonicalNumber('دو اور آدھا')).toBe(2.5);
    expect(canonicalNumber('XX')).toBe(20);
    expect(canonicalNumber('XL overs')).toBe(40);
  });

  it('storage/backup/mqtt: new copies heal, dot-segment traversal names no piece', async () => {
    disk.set('cwm:match:m1', JSON.stringify({
      setup: {
        ...setup, overs: 'XX',
        rules: { ballsPerOver: '6', wideRuns: 1, noBallRuns: 1, freeHit: 'taiyaar hai', lastManStands: 'ruk gaya' },
      },
      events: [{ type: 'ball', runs: '4', boundary: 'مکمل ہے' }],
      liveCode: 'ABC234', designId: 'stadium',
      teamColours: ['pagri laal', 'neela rumaal'],
      createdAt: '10th of December 2026', updatedAt: Date.now(),
      public: 'تیار ہے', scheduledDay: '20261221', scheduledTime: 'qailula 2:30',
      watch: ['Screen par dekho: https://youtube.com/watch?v=abc123', 'Button dabao: https://fb.watch/abc123'],
    }));
    disk.set('cwm:matches', JSON.stringify(['m1']));
    const matches = await import('../src/store/matches');
    await matches.loadMatches();
    const m = matches.getMatch('m1');
    expect(m?.setup.overs).toBe(20);
    expect(m?.setup.rules).toMatchObject({ ballsPerOver: 6, freeHit: true, lastManStands: false });
    expect(m?.events).toEqual([{ type: 'ball', runs: 4, boundary: true }]);
    expect(m?.teamColours).toEqual(['#FF0000', '#0000FF']);
    expect(m?.createdAt).toBe(new Date(2026, 11, 10).getTime());
    expect(m?.public).toBe(true);
    expect(m?.scheduledTime).toBe('14:30');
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

    // A recording named through dot-segments, plain and
    // percent-encoded, is traversal: it names no piece, so only the
    // plain copy of the file is counted.
    const storage = await import('../src/engine/storage');
    const carrier = (id: string, path: string) => ({
      setup: { id, title: id }, events: [],
      recordings: [{ path, start: 1, end: 2 }],
    });
    const carriers = [
      carrier('a', '/x/y/../../same file.mp4'),
      carrier('b', 'file:///x/%2e%2e/same%20file.mp4'),
      carrier('c', '/same file.mp4'),
    ];
    expect(storage.allRecordingPaths(carriers)).toEqual(['/same file.mp4']);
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
    for (const t of ['tahajjud 3:30', 'qailula 2:30', 'ishraq 6:30']) {
      expect(sync.isSnapshot({ ...snap, scheduledTime: t })).toBe(false);
    }
    expect(sync.isSnapshot({
      ...snap,
      setup: { ...setup, rules: { ...rules, freeHit: 'taiyaar hai' } },
    })).toBe(false);
    expect(sync.isSnapshot({ ...snap, events: [{ type: 'ball', runs: 4, boundary: 'مکمل ہے' }] })).toBe(false);
    const dupSetup = {
      ...setup,
      teams: [
        { name: 'Alpha Aces', short: 'AA', players: [{ id: 'p1', name: 'Ali (guest player)' }, { id: 'p3', name: 'Ali (loan player)' }] },
        setup.teams[1],
      ],
    };
    expect(sync.isSnapshot({ ...snap, setup: dupSetup })).toBe(false);
    expect(sync.isSnapshot({
      ...snap,
      poll: {
        id: 'p', question: 'Who?', options: ['Ali (guest player)', 'Ali'], counts: [0, 0],
        status: 'open', startedAt: now, updatedAt: now,
      },
    })).toBe(false);
    expect(sync.isSnapshot({ ...snap, watch: ['Screen par dekho: https://youtube.com/watch?v=abc123', ''] })).toBe(true);
    expect(sync.isSnapshot({ ...snap, watch: ['Screen par dekho: https://youtube.com.evil.com/watch?v=abc123', ''] })).toBe(false);
    expect(sync.isSnapshot({ ...snap, teamColours: ['pagri laal', 'neela rumaal'] })).toBe(true);
    expect(sync.cleanLiveSnapshot({ ...snap, teamColours: ['pagri laal', 'neela rumaal'] } as never).teamColours)
      .toEqual(['#FF0000', '#0000FF']);

    const poll = await import('../src/live/poll');
    expect(typeof poll.cleanPollInput('Kaun?', ['Ali (guest player)', 'Ali'])).toBe('string');
  });
});
