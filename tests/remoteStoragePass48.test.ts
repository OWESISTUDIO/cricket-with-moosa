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

// Fresh permutations beyond pass 47 (none of its fill-in keeper /
// tukda-part / suraj-chaand-roza / garment-plural / dun-bool / san-stamp
// / result-copy forms): 12th-man/substitute/impact-player squad roles,
// match-kholo / yahin-dekho / play-karo / chalao watch labels (prefix
// and suffix, Urdu too), left-right / bayein-dayein join labels
// (label-first and value-first; swapped labels and a lone secret beside
// bayein/dayein never invent a code), dopeher / subah-sawere /
// shaam-dhalte / chand-raat times, coat/kurta/shalwar/dupatta colours
// and gehra/halka shade colours with surkh, dein-ge / len-ge future
// booleans, ordinal beesvi/20vi and month-ki-day stamps, and spoken
// decimal-point numbers. Stored and backup copies heal; the public
// wire stays strict for phrase/text spellings; labels never launder an
// off-host link. One recording file named plain/encoded/localhost
// across matches is counted once.
const rules = { ballsPerOver: 6, wideRuns: 1, noBallRuns: 1, freeHit: true, lastManStands: false };
const setup = {
  id: 'm1', title: 'A v B', overs: 10, battingFirst: 0 as const, rules,
  teams: [
    { name: 'Alpha Aces', short: 'AA', players: [{ id: 'p1', name: 'Ali' }] },
    { name: 'Bravo', short: 'BR', players: [{ id: 'p2', name: 'Zain' }] },
  ],
};

describe('remote/storage pass 48D', () => {
  it('name/link/join: 12th-man roles, kholo/chalao labels, left/right joins, swapped never invent', async () => {
    const { nameKeyOf, uniqueNames, cleanWatchLinks, isWatchLinks } = await import('../src/live/inputLimits');
    for (const n of ['Ali (12th man)', 'Ali (twelfth man)', 'Ali (substitute)',
      'Ali (impact player)', 'Ali (super sub)', 'Ali (extra player)',
      'Ali (بارہواں کھلاڑی)', 'Ali (متبادل کھلاڑی)', '12th Man Ali', 'Substitute: Ali']) {
      expect(nameKeyOf(n)).toBe(nameKeyOf('Ali'));
    }
    expect(uniqueNames(['Ali (12th man)', 'Ali'])).toBe(false);
    expect(nameKeyOf('Ali (opener)')).not.toBe(nameKeyOf('Ali'));
    expect(nameKeyOf('Ali (finisher)')).not.toBe(nameKeyOf('Ali'));

    for (const wrapped of [
      'Match kholo: https://youtube.com/watch?v=abc123',
      'Stream kholo: https://youtube.com/watch?v=abc123',
      'Yahin dekho: https://youtube.com/watch?v=abc123',
      'Idhar dekho: https://youtube.com/watch?v=abc123',
      'Play karo: https://youtube.com/watch?v=abc123',
      'Chalao: https://youtube.com/watch?v=abc123',
      'ادھر دیکھو: https://youtube.com/watch?v=abc123',
      'یہیں دیکھو: https://youtube.com/watch?v=abc123',
      'چلاؤ: https://youtube.com/watch?v=abc123',
      'میچ کھولو: https://youtube.com/watch?v=abc123',
      'https://youtube.com/watch?v=abc123 idhar dekho',
      'https://youtube.com/watch?v=abc123 yahin dekho',
      'https://youtube.com/watch?v=abc123 play karo',
      'https://youtube.com/watch?v=abc123 chalao',
      'https://youtube.com/watch?v=abc123 match kholo',
    ]) {
      expect(cleanWatchLinks([wrapped, ''])[0]).toBe('https://youtube.com/watch?v=abc123');
    }
    expect(isWatchLinks(['Match kholo: https://youtube.com/watch?v=abc123', ''])).toBe(true);
    expect(cleanWatchLinks(['Match kholo: https://youtube.com.evil.com/watch?v=abc123', ''])[0]).toBe('');
    expect(cleanWatchLinks(['Chalao: https://evil-youtube.com/watch?v=abc123', ''])[0]).toBe('');

    const { joinTarget } = await import('../src/team/joinTarget');
    for (const text of [
      'Left code: ABC234, right code: ABCDEFGHJK',
      'Left: ABC234, right: ABCDEFGHJK',
      'Bayein wala: ABC234, dayein wala: ABCDEFGHJK',
      'Bayein wala code: ABC234, dayein wala code: ABCDEFGHJK',
      'Right: ABCDEFGHJK, left: ABC234',
      'Dayein wala: ABCDEFGHJK, bayein wala: ABC234',
      'ABC234 left hai, ABCDEFGHJK right hai',
      'ABC234 bayein wala hai, ABCDEFGHJK dayein wala hai',
      'ABC234 (left), ABCDEFGHJK (right)',
      'ABCDEFGHJK (right), ABC234 (left)',
      // Regression: 'code do' must not eat the head of 'code doosra'.
      'Code pehla ABC234, code doosra ABCDEFGHJK',
    ]) {
      expect(joinTarget(text)).toBe('/remote/ABC234-ABCDEFGHJK');
    }
    expect(joinTarget('Left: ABCDEFGHJK, right: ABC234')).toBeNull();
    expect(joinTarget('Bayein wala: ABCDEFGHJK, dayein wala: ABC234')).toBeNull();
    expect(joinTarget('ABCDEFGHJK left hai, ABC234 right hai')).toBeNull();
    expect(joinTarget('bayein ABCDEFGHJK')).toBeNull();
    expect(joinTarget('ABCDEFGHJK dayein')).toBeNull();
  });

  it('time/colour: dopeher/sawere/dhalte/chand-raat times, coat/kurta and gehra/halka colours', async () => {
    const { canonicalTime, canonicalColour, healColour } = await import('../src/live/inputLimits');
    expect(canonicalTime('dopeher ke baad 2:30')).toBe('14:30');
    expect(canonicalTime('dopehar 2:30')).toBe('14:30');
    expect(canonicalTime('dopeher mein 2:30')).toBe('14:30');
    expect(canonicalTime('2:30 dopeher ke baad')).toBe('14:30');
    expect(canonicalTime('دوپہر کے بعد 2:30')).toBe('14:30');
    expect(canonicalTime('subah sawere 5:30')).toBe('5:30');
    expect(canonicalTime('sawere 5:30')).toBe('5:30');
    expect(canonicalTime('صبح سویرے 5:30')).toBe('5:30');
    expect(canonicalTime('shaam dhalte 7:30')).toBe('19:30');
    expect(canonicalTime('dhalte shaam 7:30')).toBe('19:30');
    expect(canonicalTime('شام ڈھلتے 7:30')).toBe('19:30');
    expect(canonicalTime('chand raat 8:30')).toBe('20:30');
    expect(canonicalTime('chaand raat 8:30')).toBe('20:30');
    expect(canonicalTime('چاند رات 8:30')).toBe('20:30');
    expect(canonicalTime('7:30')).toBe('7:30');

    for (const c of ['coat laal', 'laal coat', 'kurta laal', 'laal kurta',
      'shalwar laal', 'dupatta laal', 'chadar laal', 'surkh', 'سرخ',
      'جیکٹ لال', 'کرتا لال', 'شلوار لال', 'دوپٹہ لال']) {
      expect(canonicalColour(c)).toBe('#FF0000');
    }
    expect(canonicalColour('gehra laal')).toBe('#8B0000');
    expect(canonicalColour('gehra neela')).toBe('#00008B');
    expect(canonicalColour('گہرا نیلا')).toBe('#00008B');
    expect(canonicalColour('halka neela')).toBe('#ADD8E6');
    expect(canonicalColour('ہلکا نیلا')).toBe('#ADD8E6');
    expect(canonicalColour('halka hara')).toBe('#90EE90');
    expect(healColour('coat laal')).toBe('#FF0000');
    const clash = await import('../src/design/clash');
    expect(clash.coloursClash('coat laal', 'laal kurta')).toBe(true);
    expect(clash.coloursClash('coat laal', 'neela kurta')).toBe(false);
  });

  it('bool/stamp/number: dein-ge bools, ordinal stamps, spoken decimals', async () => {
    const { canonicalBool, canonicalStamp, canonicalNumber } = await import('../src/live/inputLimits');
    for (const b of ['kar dein ge', 'kar dein gay', 'laga dein ge', 'rakh dein ge',
      'kar len ge', 'laga len ge', 'kar lenge', 'laga lenge', 'kar denge',
      'ho jaye ga', 'کر دیں گے', 'لگا دیں گے']) {
      expect(canonicalBool(b)).toBe(true);
    }
    for (const b of ['nahi karen ge', 'nahi karenge', 'band kar dein ge',
      'hata dein ge', 'band kar denge', 'نہیں کریں گے', 'بند کر دیں گے', 'ہٹا دیں گے']) {
      expect(canonicalBool(b)).toBe(false);
    }
    expect(canonicalBool('hai')).toBeUndefined();

    const day = new Date(2026, 11, 20).getTime();
    expect(canonicalStamp('beesvi disambar 2026')).toBe(day);
    expect(canonicalStamp('20vi disambar 2026')).toBe(day);
    expect(canonicalStamp('beesvi tareekh disambar 2026')).toBe(day);
    expect(canonicalStamp('bees tareekh ko disambar 2026')).toBe(day);
    expect(canonicalStamp('disambar ki bees 2026')).toBe(day);
    expect(canonicalStamp('disambar bees 2026')).toBe(day);
    expect(canonicalStamp('20 disambar 2026')).toBe(day);

    expect(canonicalNumber('do point paanch')).toBe(2.5);
    expect(canonicalNumber('das point paanch')).toBe(10.5);
    expect(canonicalNumber('do point paanch paanch')).toBe(2.55);
    expect(canonicalNumber('do point sifar paanch')).toBe(2.05);
    expect(canonicalNumber('دو پوائنٹ پانچ')).toBe(2.5);
    expect(canonicalNumber('2.5')).toBe(2.5);
  });

  it('storage/backup/mqtt: new copies heal, one file across matches counted once', async () => {
    disk.set('cwm:match:m1', JSON.stringify({
      setup: {
        ...setup, overs: 'das',
        rules: { ballsPerOver: '6', wideRuns: 1, noBallRuns: 1, freeHit: 'kar dein ge', lastManStands: 'nahi karen ge' },
      },
      events: [{ type: 'ball', runs: '4', boundary: 'لگا دیں گے' }],
      liveCode: 'ABC234', designId: 'stadium',
      teamColours: ['coat laal', 'neela kurta'],
      createdAt: 'dasvi disambar 2026', updatedAt: Date.now(),
      public: 'کر دیں گے', scheduledDay: '20261221', scheduledTime: 'shaam dhalte 7:30',
      watch: ['Match kholo: https://youtube.com/watch?v=abc123', 'Chalao: https://fb.watch/abc123'],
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
      matches: [record('m2'), record('ｍ2'), record(' m2 ')], tournaments: [],
    }));
    expect(result.importedMatches).toBe(1);
    expect(result.duplicateMatches).toBe(2);

    const mqtt = await import('../src/live/mqtt');
    expect(mqtt.canonicalTopic('cricketwithmoosa//v1/{ABC234}/cmd/'))
      .toBe('cricketwithmoosa/v1/ABC234/cmd');

    // One recording file named plain, encoded and localhost across
    // matches is one file on disk, counted once in the total.
    const storage = await import('../src/engine/storage');
    const carrier = (id: string, path: string) => ({
      setup: { id, title: id }, events: [],
      recordings: [{ path, start: 1, end: 2 }],
    });
    const carriers = [
      carrier('a', 'file:///same%20file.mp4'),
      carrier('b', '/same file.mp4'),
      carrier('c', 'file://localhost/same%20file.mp4'),
    ];
    expect(storage.allRecordingPaths(carriers)).toEqual(['/same file.mp4']);
    expect(storage.totalVideoBytes(carriers, new Map([['/same file.mp4', 100]]))).toBe(100);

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
    for (const t of ['dopeher ke baad 2:30', 'shaam dhalte 7:30', 'chand raat 8:30']) {
      expect(sync.isSnapshot({ ...snap, scheduledTime: t })).toBe(false);
    }
    expect(sync.isSnapshot({
      ...snap,
      setup: { ...setup, rules: { ...rules, freeHit: 'kar dein ge' } },
    })).toBe(false);
    expect(sync.isSnapshot({ ...snap, events: [{ type: 'ball', runs: 4, boundary: 'لگا دیں گے' }] })).toBe(false);
    const dupSetup = {
      ...setup,
      teams: [
        { name: 'Alpha Aces', short: 'AA', players: [{ id: 'p1', name: 'Ali (12th man)' }, { id: 'p3', name: 'Ali (substitute)' }] },
        setup.teams[1],
      ],
    };
    expect(sync.isSnapshot({ ...snap, setup: dupSetup })).toBe(false);
    expect(sync.isSnapshot({
      ...snap,
      poll: {
        id: 'p', question: 'Who?', options: ['Ali (12th man)', 'Ali'], counts: [0, 0],
        status: 'open', startedAt: now, updatedAt: now,
      },
    })).toBe(false);
    expect(sync.isSnapshot({ ...snap, watch: ['Match kholo: https://youtube.com/watch?v=abc123', ''] })).toBe(true);
    expect(sync.isSnapshot({ ...snap, watch: ['Match kholo: https://youtube.com.evil.com/watch?v=abc123', ''] })).toBe(false);
    expect(sync.isSnapshot({ ...snap, teamColours: ['coat laal', 'neela kurta'] })).toBe(true);
    expect(sync.cleanLiveSnapshot({ ...snap, teamColours: ['coat laal', 'neela kurta'] } as never).teamColours)
      .toEqual(['#FF0000', '#0000FF']);

    const poll = await import('../src/live/poll');
    expect(typeof poll.cleanPollInput('Kaun?', ['Ali (12th man)', 'Ali'])).toBe('string');
  });
});
