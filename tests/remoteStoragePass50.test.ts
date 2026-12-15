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
// Fresh permutations beyond pass 49 (none of its guest/loan roles /
// screen-par watch / zahir-poshida join / tahajjud-qailula times /
// pagri-saree colours / taiyaar bools / of-December stamps / aur-fraction
// numbers): squad/overseas/local/emerging/marquee/trial squad roles,
// yahan-click-karo / play-dabao / video-chalao / live-dekho-yahan watch
// labels (prefix and suffix, Urdu too), front-back / outer-inner /
// bahar-andar / visible join labels (label-first and value-first;
// swapped labels and a lone secret beside front/back never invent a
// code), sunrise/sunset/dawn/dusk, breakfast/lunch/dinner/nashta and
// asr/dhuhr/zuhr times, blazer/tie/scarf/muffler/dastar/amama garment
// colours and rupahla/mehndi/jamuni/ferozi/aabi/dhani/kaasni/anguri
// colour names, set/ready/complete/finish/lag-gaya and
// na-manzoor/radd booleans, day-of-December / December-the-20th / AD-CE
// / dotted dd.mm.yy stamps, and score (=20) numbers. Stored and backup
// copies heal; the public wire stays strict for phrase/text spellings;
// labels never launder an off-host link. A recording named through
// backslash dot-segments (plain and percent-encoded) is a traversal
// form and names no piece, while a lone backslash in a real file name
// stays a name.
const rules = { ballsPerOver: 6, wideRuns: 1, noBallRuns: 1, freeHit: true, lastManStands: false };
const setup = {
  id: 'm1', title: 'A v B', overs: 10, battingFirst: 0 as const, rules,
  teams: [
    { name: 'Alpha Aces', short: 'AA', players: [{ id: 'p1', name: 'Ali' }] },
    { name: 'Bravo', short: 'BR', players: [{ id: 'p2', name: 'Zain' }] },
  ],
};

describe('remote/storage pass 50D', () => {
  it('name/link/join: squad/overseas roles, click/play labels, front/back joins, swapped never invent', async () => {
    const { nameKeyOf, uniqueNames, cleanWatchLinks, isWatchLinks } = await import('../src/live/inputLimits');
    for (const n of ['Ali (squad player)', 'Ali (overseas player)', 'Ali (local player)',
      'Ali (emerging player)', 'Ali (marquee player)', 'Ali (trial player)',
      'Ali (مقامی کھلاڑی)', 'Ali (غیر ملکی کھلاڑی)', 'Squad Player Ali', 'Overseas Player: Ali']) {
      expect(nameKeyOf(n)).toBe(nameKeyOf('Ali'));
    }
    expect(uniqueNames(['Ali (squad player)', 'Ali'])).toBe(false);
    expect(nameKeyOf('Ali (bowler)')).not.toBe(nameKeyOf('Ali'));

    for (const wrapped of [
      'Yahan click karo: https://youtube.com/watch?v=abc123',
      'Play dabao: https://youtube.com/watch?v=abc123',
      'Video chalao: https://youtube.com/watch?v=abc123',
      'Live dekho yahan: https://youtube.com/watch?v=abc123',
      'یہاں کلک کرو: https://youtube.com/watch?v=abc123',
      'https://youtube.com/watch?v=abc123 yahan click karo',
      'https://youtube.com/watch?v=abc123 play dabao',
      'https://youtube.com/watch?v=abc123 video chalao',
      'https://youtube.com/watch?v=abc123 live dekho yahan',
    ]) {
      expect(cleanWatchLinks([wrapped, ''])[0]).toBe('https://youtube.com/watch?v=abc123');
    }
    expect(isWatchLinks(['Yahan click karo: https://youtube.com/watch?v=abc123', ''])).toBe(true);
    expect(cleanWatchLinks(['Play dabao: https://youtube.com.evil.com/watch?v=abc123', ''])[0]).toBe('');
    expect(cleanWatchLinks(['Video chalao: https://evil-youtube.com/watch?v=abc123', ''])[0]).toBe('');

    const { joinTarget } = await import('../src/team/joinTarget');
    for (const text of [
      'Front code: ABC234, back code: ABCDEFGHJK',
      'Front: ABC234, back: ABCDEFGHJK',
      'Outer: ABC234, inner: ABCDEFGHJK',
      'Bahar wala: ABC234, andar wala: ABCDEFGHJK',
      'Visible: ABC234, secret: ABCDEFGHJK',
      'Back: ABCDEFGHJK, front: ABC234',
      'Inner: ABCDEFGHJK, outer: ABC234',
      'Andar wala: ABCDEFGHJK, bahar wala: ABC234',
      'ABC234 front hai, ABCDEFGHJK back hai',
      'ABC234 bahar hai, ABCDEFGHJK andar hai',
      'ABCDEFGHJK (back), ABC234 (front)',
      'ABCDEFGHJK (andar), ABC234 (bahar)',
    ]) {
      expect(joinTarget(text)).toBe('/remote/ABC234-ABCDEFGHJK');
    }
    expect(joinTarget('Front: ABCDEFGHJK, back: ABC234')).toBeNull();
    expect(joinTarget('Outer: ABCDEFGHJK, inner: ABC234')).toBeNull();
    expect(joinTarget('Bahar: ABCDEFGHJK, andar: ABC234')).toBeNull();
    expect(joinTarget('ABCDEFGHJK front hai, ABC234 back hai')).toBeNull();
    expect(joinTarget('front ABCDEFGHJK')).toBeNull();
    expect(joinTarget('ABCDEFGHJK back')).toBeNull();
    expect(joinTarget('visible ABCDEFGHJK')).toBeNull();
    expect(joinTarget('ABCDEFGHJK andar')).toBeNull();
  });

  it('time/colour: sunrise/sunset/meal times, blazer/tie garments and rupahla colours', async () => {
    const { canonicalTime, canonicalColour, healColour } = await import('../src/live/inputLimits');
    expect(canonicalTime('sunrise 6:30')).toBe('6:30');
    expect(canonicalTime('6:30 sunrise')).toBe('6:30');
    expect(canonicalTime('sunset 6:30')).toBe('18:30');
    expect(canonicalTime('7:30 sunset')).toBe('19:30');
    expect(canonicalTime('dawn 5:30')).toBe('5:30');
    expect(canonicalTime('dusk 6:30')).toBe('18:30');
    expect(canonicalTime('طلوع آفتاب 6:30')).toBe('6:30');
    expect(canonicalTime('غروب آفتاب 6:30')).toBe('18:30');
    expect(canonicalTime('asr 4:30')).toBe('16:30');
    expect(canonicalTime('dhuhr 1:30')).toBe('13:30');
    expect(canonicalTime('zuhr 1:30')).toBe('13:30');
    expect(canonicalTime('breakfast 8:00')).toBe('8:00');
    expect(canonicalTime('nashta 8:00')).toBe('8:00');
    expect(canonicalTime('lunch 1:30')).toBe('13:30');
    expect(canonicalTime('dinner 8:30')).toBe('20:30');
    expect(canonicalTime('raat ka khana 8:30')).toBe('20:30');
    expect(canonicalTime('8:30 raat ka khana')).toBe('20:30');
    expect(canonicalTime('7:30')).toBe('7:30');

    for (const c of ['blazer laal', 'laal blazer', 'tie laal', 'scarf laal',
      'muffler laal', 'dastar laal', 'amama laal',
      'بلیزر لال', 'ٹائی لال', 'اسکارف لال', 'مفلر لال', 'دستار لال', 'عمامہ لال']) {
      expect(canonicalColour(c)).toBe('#FF0000');
    }
    expect(canonicalColour('rupahla')).toBe('#C0C0C0');
    expect(canonicalColour('mehndi')).toBe('#556B2F');
    expect(canonicalColour('مہندی')).toBe('#556B2F');
    expect(canonicalColour('jamuni')).toBe('#800080');
    expect(canonicalColour('ferozi')).toBe('#40E0D0');
    expect(canonicalColour('aabi')).toBe('#ADD8E6');
    expect(canonicalColour('dhani')).toBe('#90EE90');
    expect(canonicalColour('kaasni')).toBe('#EE82EE');
    expect(canonicalColour('anguri')).toBe('#93C572');
    expect(canonicalColour('سنہری')).toBe('#FFD700');
    expect(healColour('blazer laal')).toBe('#FF0000');
    const clash = await import('../src/design/clash');
    expect(clash.coloursClash('blazer laal', 'tie laal')).toBe(true);
    expect(clash.coloursClash('blazer laal', 'neela scarf')).toBe(false);
  });

  it('bool/stamp/number: set/ready bools, day-of/AD stamps, score numbers', async () => {
    const { canonicalBool, canonicalStamp, canonicalNumber } = await import('../src/live/inputLimits');
    for (const b of ['set hai', 'ready hai', 'complete hai', 'finish ho gaya',
      'lag gaya', 'ریڈی ہے', 'سیٹ ہے']) {
      expect(canonicalBool(b)).toBe(true);
    }
    for (const b of ['done nahi', 'ready nahi', 'set nahi', 'na-manzoor hai',
      'radd hai', 'نامنظور ہے', 'رد ہے']) {
      expect(canonicalBool(b)).toBe(false);
    }
    expect(canonicalBool('shayad')).toBeUndefined();

    const day = new Date(2026, 11, 20).getTime();
    expect(canonicalStamp('20th day of December 2026')).toBe(day);
    expect(canonicalStamp('December the 20th, 2026')).toBe(day);
    expect(canonicalStamp('20 December 2026 AD')).toBe(day);
    expect(canonicalStamp('20 Dec 2026 CE')).toBe(day);
    expect(canonicalStamp('20.12.26')).toBe(day);
    expect(canonicalStamp('20 Dec 2026')).toBe(day);

    expect(canonicalNumber('a score')).toBe(20);
    expect(canonicalNumber('score overs')).toBe(20);
    expect(canonicalNumber('a score overs')).toBe(20);
    expect(canonicalNumber('half a score')).toBe(10);
    expect(canonicalNumber('score: 20')).toBe(20);
    expect(canonicalNumber('two score')).toBe(40);
  });

  it('storage/backup/mqtt: new copies heal, backslash traversal names no piece', async () => {
    disk.set('cwm:match:m1', JSON.stringify({
      setup: {
        ...setup, overs: 'a score',
        rules: { ballsPerOver: '6', wideRuns: 1, noBallRuns: 1, freeHit: 'ready hai', lastManStands: 'na-manzoor hai' },
      },
      events: [{ type: 'ball', runs: '4', boundary: 'سیٹ ہے' }],
      liveCode: 'ABC234', designId: 'stadium',
      teamColours: ['blazer laal', 'neela scarf'],
      createdAt: '10th day of December 2026', updatedAt: Date.now(),
      public: 'ready hai', scheduledDay: '20261221', scheduledTime: 'sunset 6:30',
      watch: ['Yahan click karo: https://youtube.com/watch?v=abc123', 'Play dabao: https://fb.watch/abc123'],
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
    expect(m?.scheduledTime).toBe('18:30');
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

    // A recording named through backslash dot-segments, plain and
    // percent-encoded, is traversal: it names no piece. A lone
    // backslash inside a real file name is still that file.
    const storage = await import('../src/engine/storage');
    const carrier = (id: string, path: string) => ({
      setup: { id, title: id }, events: [],
      recordings: [{ path, start: 1, end: 2 }],
    });
    const carriers = [
      carrier('a', '/x\\..\\same file.mp4'),
      carrier('b', 'file:///x/%5c..%5csame%20file.mp4'),
      carrier('c', '/same file.mp4'),
      carrier('d', '/x/same\\file.mp4'),
    ];
    expect(storage.allRecordingPaths(carriers)).toEqual(['/same file.mp4', '/x/same\\file.mp4']);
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
    for (const t of ['sunset 6:30', 'dinner 8:30', 'asr 4:30']) {
      expect(sync.isSnapshot({ ...snap, scheduledTime: t })).toBe(false);
    }
    expect(sync.isSnapshot({
      ...snap,
      setup: { ...setup, rules: { ...rules, freeHit: 'ready hai' } },
    })).toBe(false);
    expect(sync.isSnapshot({ ...snap, events: [{ type: 'ball', runs: 4, boundary: 'سیٹ ہے' }] })).toBe(false);
    const dupSetup = {
      ...setup,
      teams: [
        { name: 'Alpha Aces', short: 'AA', players: [{ id: 'p1', name: 'Ali (squad player)' }, { id: 'p3', name: 'Ali (overseas player)' }] },
        setup.teams[1],
      ],
    };
    expect(sync.isSnapshot({ ...snap, setup: dupSetup })).toBe(false);
    expect(sync.isSnapshot({
      ...snap,
      poll: {
        id: 'p', question: 'Who?', options: ['Ali (squad player)', 'Ali'], counts: [0, 0],
        status: 'open', startedAt: now, updatedAt: now,
      },
    })).toBe(false);
    expect(sync.isSnapshot({ ...snap, watch: ['Yahan click karo: https://youtube.com/watch?v=abc123', ''] })).toBe(true);
    expect(sync.isSnapshot({ ...snap, watch: ['Play dabao: https://youtube.com.evil.com/watch?v=abc123', ''] })).toBe(false);
    expect(sync.isSnapshot({ ...snap, teamColours: ['blazer laal', 'neela scarf'] })).toBe(true);
    expect(sync.cleanLiveSnapshot({ ...snap, teamColours: ['blazer laal', 'neela scarf'] } as never).teamColours)
      .toEqual(['#FF0000', '#0000FF']);

    const poll = await import('../src/live/poll');
    expect(typeof poll.cleanPollInput('Kaun?', ['Ali (squad player)', 'Ali'])).toBe('string');
  });
});
