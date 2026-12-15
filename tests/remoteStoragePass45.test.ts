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

// Fresh permutations beyond pass 44: wk-skipper / vice-keeper / naib
// roles and Urdu keeper-captain joined without aur, shuru-ho-gaya /
// on-hai / chal-raha-hai watch labels, pehle-doosre / chota-bada /
// lamba / asli-chhupaya join labels and swapped upar-neeche joins that
// previously INVENTED a wrong code (Upar wala: ABCDEFGHJK + neeche
// wala: ABC234 became ABCDEF-GHJKNEECHE), isha-hamza / eid /
// baad-wala / doubled-daypart times, uniform/dress/kapde colours,
// ho-sakta / rehne-do / Urdu do-form booleans, and the chhabis
// word-year stamp. Stored and backup copies heal; the public wire
// stays strict for phrase/text spellings; labels never launder an
// off-host link.
const rules = { ballsPerOver: 6, wideRuns: 1, noBallRuns: 1, freeHit: true, lastManStands: false };
const setup = {
  id: 'm1', title: 'A v B', overs: 10, battingFirst: 0 as const, rules,
  teams: [
    { name: 'Alpha Aces', short: 'AA', players: [{ id: 'p1', name: 'Ali' }] },
    { name: 'Bravo', short: 'BR', players: [{ id: 'p2', name: 'Zain' }] },
  ],
};

describe('remote/storage pass 45D', () => {
  it('name/link/join: wk-skipper roles, shuru-ho-gaya labels, pehle-doosre joins, swapped upar-neeche never invent', async () => {
    const { nameKeyOf, uniqueNames, cleanWatchLinks, isWatchLinks } = await import('../src/live/inputLimits');
    for (const n of ['Ali (wk-skipper)', 'Ali (vice-keeper)', 'Ali (deputy keeper)',
      'Ali (acting keeper)', 'Ali (stand-in keeper)', 'Ali (naib skipper)',
      'Ali (نائب کیپر)', 'Ali (وکٹ کیپر کپتان)', 'Ali (کپتان وکٹ کیپر)', 'Vice Keeper Ali']) {
      expect(nameKeyOf(n)).toBe(nameKeyOf('Ali'));
    }
    expect(uniqueNames(['Ali (wk-skipper)', 'Ali'])).toBe(false);
    // A playing role that is not captain/keeper stays part of the name.
    expect(nameKeyOf('Ali (all-rounder)')).not.toBe(nameKeyOf('Ali'));

    for (const wrapped of [
      'Match shuru ho gaya: https://youtube.com/watch?v=abc123',
      'Khel shuru ho gaya: https://youtube.com/watch?v=abc123',
      'Stream on hai: https://youtube.com/watch?v=abc123',
      'Live on hai: https://youtube.com/watch?v=abc123',
      'Chal raha hai match: https://youtube.com/watch?v=abc123',
      'Match chal raha hai: https://youtube.com/watch?v=abc123',
      'Abhi live hai: https://youtube.com/watch?v=abc123',
      'Abhi dekho: https://youtube.com/watch?v=abc123',
      'لائیو دیکھ لو: https://youtube.com/watch?v=abc123',
      'میچ شروع ہو گیا: https://youtube.com/watch?v=abc123',
      'https://youtube.com/watch?v=abc123 live dekh lo',
      'https://youtube.com/watch?v=abc123 shuru ho gaya hai',
    ]) {
      expect(cleanWatchLinks([wrapped, ''])[0]).toBe('https://youtube.com/watch?v=abc123');
    }
    expect(isWatchLinks(['Match shuru ho gaya: https://youtube.com/watch?v=abc123', ''])).toBe(true);
    // Labels never launder an off-host link.
    expect(cleanWatchLinks(['Match shuru ho gaya: https://youtube.com.evil.com/watch?v=abc123', ''])[0]).toBe('');
    expect(cleanWatchLinks(['Stream on hai: https://evil-youtube.com/watch?v=abc123', ''])[0]).toBe('');

    const { joinTarget } = await import('../src/team/joinTarget');
    for (const text of [
      'Pehle code: ABC234, doosre code: ABCDEFGHJK',
      'Neechay wala code: ABCDEFGHJK, upar wala code: ABC234',
      'Chota code: ABC234, bada code: ABCDEFGHJK',
      'Chota wala: ABC234, bada wala: ABCDEFGHJK',
      'Lamba code: ABCDEFGHJK, chhota code: ABC234',
      'Lamba wala: ABCDEFGHJK, chhota wala: ABC234',
      'Asli wala: ABC234, chhupaya wala: ABCDEFGHJK',
      'Chhupaya wala: ABCDEFGHJK, asli wala: ABC234',
      'Scoring wala: ABC234, khufia wala: ABCDEFGHJK',
      'ABC234 upar wala hai, ABCDEFGHJK neeche wala hai',
      'ABC234 live wala hai, ABCDEFGHJK secret wala hai',
      'ABC234 (live wala), ABCDEFGHJK (secret wala)',
    ]) {
      expect(joinTarget(text)).toBe('/remote/ABC234-ABCDEFGHJK');
    }
    // Swapped labelled parts are not a join: concatenating them
    // invented /remote/ABCDEF-GHJKNEECHE.
    expect(joinTarget('Upar wala: ABCDEFGHJK, neeche wala: ABC234')).toBeNull();
    expect(joinTarget('Upar: ABCDEFGHJK, neeche: ABC234')).toBeNull();
    expect(joinTarget('ABCDEFGHJK upar wala hai, ABC234 neeche wala hai')).toBeNull();
    // Query glue is not a value: join?live=… must not capture '?live=ABC234'.
    expect(joinTarget('https://x/join?live=ABC234&key=ABCDEFGHJK')).toBe('/remote/ABC234-ABCDEFGHJK');
  });

  it('time/colour: isha-hamza/eid/baad-wala/doubled-daypart times, uniform/dress colours', async () => {
    const { canonicalTime, canonicalColour, healColour } = await import('../src/live/inputLimits');
    expect(canonicalTime('عشاء کے بعد 9:30')).toBe('21:30');
    expect(canonicalTime('eid ki namaz ke baad 8:30')).toBe('8:30');
    expect(canonicalTime('maghrib ke baad wala 7:30')).toBe('19:30');
    expect(canonicalTime('iftar ke baad wala match 7:30')).toBe('19:30');
    expect(canonicalTime('shaam maghrib ke baad 7:30')).toBe('19:30');
    expect(canonicalTime('raat isha ke baad 9:30')).toBe('21:30');
    expect(canonicalTime('subah fajr ke baad 5:30')).toBe('5:30');
    expect(canonicalTime('dopahar jumma ke baad 2:30')).toBe('14:30');
    expect(canonicalTime('7:30 shaam maghrib ke baad')).toBe('19:30');
    expect(canonicalTime('7:30')).toBe('7:30');

    expect(canonicalColour('uniform laal')).toBe('#FF0000');
    expect(canonicalColour('laal uniform')).toBe('#FF0000');
    expect(canonicalColour('dress laal')).toBe('#FF0000');
    expect(canonicalColour('laal dress')).toBe('#FF0000');
    expect(canonicalColour('kapde laal')).toBe('#FF0000');
    expect(canonicalColour('team ki kit laal')).toBe('#FF0000');
    expect(canonicalColour('colour laal hai')).toBe('#FF0000');
    expect(canonicalColour('لال رنگ کی کٹ')).toBe('#FF0000');
    expect(canonicalColour('کٹ لال ہے')).toBe('#FF0000');
    expect(canonicalColour('laal shirt wali team')).toBe('#FF0000');
    expect(healColour('uniform laal')).toBe('#FF0000');
    const clash = await import('../src/design/clash');
    expect(clash.coloursClash('uniform laal', 'laal dress')).toBe(true);
    expect(clash.coloursClash('uniform laal', 'neeli uniform')).toBe(false);
  });

  it('bool/stamp: ho-sakta/rehne-do/Urdu do-form bools, chhabis word-year stamp', async () => {
    const { canonicalBool, canonicalStamp } = await import('../src/live/inputLimits');
    expect(canonicalBool('ho sakta hai')).toBe(true);
    expect(canonicalBool('nahi ho sakta')).toBe(false);
    expect(canonicalBool('rehne do')).toBe(false);
    expect(canonicalBool('لگا دو')).toBe(true);
    expect(canonicalBool('ہٹا دو')).toBe(false);
    // Folded spelling: جائے folds to جایے, the list must carry that form.
    expect(canonicalBool('ہو جائے گا')).toBe(true);
    expect(canonicalBool('رہنے دو')).toBe(false);
    expect(canonicalBool('hai')).toBeUndefined();

    const day = new Date(2026, 11, 20).getTime();
    expect(canonicalStamp('20 disambar do hazaar chhabis')).toBe(day);
    expect(canonicalStamp('bees disambar do hazaar chhabis shaam ko')).toBe(day);
  });

  it('storage/backup/mqtt: new copies heal, backup duplicate ids collide, topic/vote keys fold', async () => {
    disk.set('cwm:match:m1', JSON.stringify({
      setup: {
        ...setup, overs: 'das',
        rules: { ballsPerOver: '6', wideRuns: 1, noBallRuns: 1, freeHit: 'ho sakta hai', lastManStands: 'rehne do' },
      },
      events: [{ type: 'ball', runs: '4', boundary: 'لگا دو' }],
      liveCode: 'ABC234', designId: 'stadium',
      teamColours: ['uniform laal', 'neeli uniform'],
      createdAt: 'das disambar do hazaar chhabis', updatedAt: Date.now(),
      public: 'ہو جائے گا', scheduledDay: '20261221', scheduledTime: 'shaam maghrib ke baad 7:30',
      watch: ['Match shuru ho gaya: https://youtube.com/watch?v=abc123', 'Stream on hai: https://fb.watch/abc123'],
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
      matches: [record('m2'), record('{m2}'), record('ｍ２')], tournaments: [],
    }));
    expect(result.importedMatches).toBe(1);
    expect(result.duplicateMatches).toBe(2);

    const mqtt = await import('../src/live/mqtt');
    expect(mqtt.canonicalTopic('cricketwithmoosa/v1/АBC۲۳۴/cmd'))
      .toBe('cricketwithmoosa/v1/ABC234/cmd');

    // Sizes keyed by the file:// form name the same plain recording paths.
    const storage = await import('../src/engine/storage');
    const carrier = (id: string) => ({
      setup: { id, title: id }, events: [],
      recordings: [{ path: 'file:///same.mp4', start: 1, end: 2 }],
    });
    expect(storage.totalVideoBytes([carrier('a'), carrier('b')], new Map([['file:///same.mp4', 100]]))).toBe(100);
    expect(storage.matchVideoBytes(carrier('a'), new Map([['/same.mp4', 100]]))).toBe(100);

    const poll = await import('../src/live/poll');
    await poll.saveMyVote('АBC234', 'p:1', 2);
    expect(await poll.loadMyVote('ABC234', 'p:1')).toBe(2);
    expect(await poll.loadMyVote('ABC234', 'p')).toBeNull();
  });

  it('wire strict: new phrase times and text-typed fields are refused, not healed', async () => {
    const sync = await import('../src/live/sync');
    const now = Date.now();
    const snap = {
      v: 1, updatedAt: now, designId: 'stadium', teamColours: ['#111', '#222'],
      setup, events: [],
    };
    expect(sync.isSnapshot(snap)).toBe(true);
    for (const t of ['shaam maghrib ke baad 7:30', 'maghrib ke baad wala 7:30', 'eid ki namaz ke baad 8:30']) {
      expect(sync.isSnapshot({ ...snap, scheduledTime: t })).toBe(false);
    }
    expect(sync.isSnapshot({
      ...snap,
      setup: { ...setup, rules: { ...rules, freeHit: 'ho sakta hai' } },
    })).toBe(false);
    expect(sync.isSnapshot({ ...snap, events: [{ type: 'ball', runs: 4, boundary: 'لگا دو' }] })).toBe(false);
    const dupSetup = {
      ...setup,
      teams: [
        { name: 'Alpha Aces', short: 'AA', players: [{ id: 'p1', name: 'Ali (wk-skipper)' }, { id: 'p3', name: 'Ali (vice-keeper)' }] },
        setup.teams[1],
      ],
    };
    expect(sync.isSnapshot({ ...snap, setup: dupSetup })).toBe(false);
    expect(sync.isSnapshot({
      ...snap,
      poll: {
        id: 'p', question: 'Who?', options: ['Ali (wk-skipper)', 'Ali'], counts: [0, 0],
        status: 'open', startedAt: now, updatedAt: now,
      },
    })).toBe(false);
    expect(sync.isSnapshot({ ...snap, watch: ['Match shuru ho gaya: https://youtube.com/watch?v=abc123', ''] })).toBe(true);
    expect(sync.isSnapshot({ ...snap, watch: ['Match shuru ho gaya: https://youtube.com.evil.com/watch?v=abc123', ''] })).toBe(false);
    expect(sync.isSnapshot({ ...snap, teamColours: ['uniform laal', 'neeli uniform'] })).toBe(true);
    expect(sync.cleanLiveSnapshot({ ...snap, teamColours: ['uniform laal', 'neeli uniform'] } as never).teamColours)
      .toEqual(['#FF0000', '#0000FF']);

    const poll = await import('../src/live/poll');
    expect(typeof poll.cleanPollInput('Kaun?', ['Ali (wk-skipper)', 'Ali'])).toBe('string');
  });
});
