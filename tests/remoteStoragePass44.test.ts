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

// Fresh permutations beyond pass 43: keeper-captain / keeper-batter /
// v-captain / Urdu aur-joined roles, dekhna-hai / jaldi-dekhen / kholo /
// lag-gaya watch labels, pehla-wala / chhota-bara / upar-neeche join
// labels and swapped-label joins that previously INVENTED a wrong code
// (Secret: ABC234 + live: ABCDEFGHJK became ABCDEF-GHJKABC234),
// foran-baad / thoda-pehle / iftar / sehri / jumma times, team/rang
// colour wrappers, kar-lo / hoga / chalega / repeated-emoji booleans,
// and word-year-plus-shaam / parenthesised-weekday stamps. Stored and
// backup copies heal; the public wire stays strict for phrase/text
// spellings; labels never launder an off-host link.
const rules = { ballsPerOver: 6, wideRuns: 1, noBallRuns: 1, freeHit: true, lastManStands: false };
const setup = {
  id: 'm1', title: 'A v B', overs: 10, battingFirst: 0 as const, rules,
  teams: [
    { name: 'Alpha Aces', short: 'AA', players: [{ id: 'p1', name: 'Ali' }] },
    { name: 'Bravo', short: 'BR', players: [{ id: 'p2', name: 'Zain' }] },
  ],
};

describe('remote/storage pass 44D', () => {
  it('name/link/join: keeper-captain roles, dekhna-hai labels, pehla-wala joins, swapped labels never invent', async () => {
    const { nameKeyOf, uniqueNames, cleanWatchLinks, isWatchLinks } = await import('../src/live/inputLimits');
    for (const n of ['Ali (keeper-captain)', 'Ali (keeper kaptaan)', 'Ali (keeper/batter)',
      'Ali (v-captain)', 'Ali (v. capt.)', 'Ali (کپتان اور کیپر)']) {
      expect(nameKeyOf(n)).toBe(nameKeyOf('Ali'));
    }
    expect(uniqueNames(['Ali (keeper-captain)', 'Ali'])).toBe(false);

    for (const wrapped of [
      'Match dekhna hai: https://youtube.com/watch?v=abc123',
      'Live dekhna hai: https://youtube.com/watch?v=abc123',
      'Jaldi dekhen: https://youtube.com/watch?v=abc123',
      'Link kholo: https://youtube.com/watch?v=abc123',
      'Video kholo: https://youtube.com/watch?v=abc123',
      'YouTube kholo: https://youtube.com/watch?v=abc123',
      'Match lag gaya hai: https://youtube.com/watch?v=abc123',
      'Live lag gaya: https://youtube.com/watch?v=abc123',
      'Stream lag gayi hai: https://youtube.com/watch?v=abc123',
      'ابھی دیکھیں: https://youtube.com/watch?v=abc123',
      'لائیو چل رہا ہے: https://youtube.com/watch?v=abc123',
      'میچ دیکھیں بھائی: https://youtube.com/watch?v=abc123',
      'https://youtube.com/watch?v=abc123 jaldi dekhen',
      'https://youtube.com/watch?v=abc123 (dekh lo)',
      'https://youtube.com/watch?v=abc123 dekh lo bhai',
    ]) {
      expect(cleanWatchLinks([wrapped, ''])[0]).toBe('https://youtube.com/watch?v=abc123');
    }
    expect(cleanWatchLinks(['', 'FB par live hai: https://fb.watch/abc123'])[1])
      .toBe('https://fb.watch/abc123');
    expect(isWatchLinks(['Match dekhna hai: https://youtube.com/watch?v=abc123', ''])).toBe(true);
    // Labels never launder an off-host link.
    expect(cleanWatchLinks(['Jaldi dekhen: https://youtube.com.evil.com/watch?v=abc123', ''])[0]).toBe('');
    expect(cleanWatchLinks(['Link kholo: https://evil-youtube.com/watch?v=abc123', ''])[0]).toBe('');
    expect(cleanWatchLinks(['Match lag gaya hai: https://youtube.com@evil.com/watch?v=abc123', ''])[0]).toBe('');

    const { joinTarget } = await import('../src/team/joinTarget');
    for (const text of [
      'Pehla wala code: ABC234, doosra wala code: ABCDEFGHJK',
      'Upar wala code: ABC234, neeche wala code: ABCDEFGHJK',
      'Chhota code: ABC234, bara code: ABCDEFGHJK',
      'Bara code: ABCDEFGHJK, chhota code: ABC234',
      'Asli code: ABC234, chhupa wala code: ABCDEFGHJK',
      'Live code: ABC234, gupt wala code: ABCDEFGHJK',
      'Live code: ABC234, secret wala: ABCDEFGHJK',
      'ABC234 (pehla code) ABCDEFGHJK (doosra code)',
      'ABC234 pehla code hai, ABCDEFGHJK doosra code hai',
      'ABC234 (chhota code), ABCDEFGHJK (bara code)',
      'ABC234 (live wala code), ABCDEFGHJK (secret wala code)',
      'Pehla: ABC234, doosra: ABCDEFGHJK',
      'Code pehla ABC234, code doosra ABCDEFGHJK',
      'Khufia wala: ABCDEFGHJK, live wala: ABC234',
      'join ABC234 secret ABCDEFGHJK',
      'ABC234 join, ABCDEFGHJK secret',
      'Scoring ke liye: ABC234, khufia ke liye: ABCDEFGHJK',
      'Live wala: ABC234, secret wala: ABCDEFGHJK',
    ]) {
      expect(joinTarget(text)).toBe('/remote/ABC234-ABCDEFGHJK');
    }
    // Swapped/short labelled parts are not a join: concatenating them
    // invented /remote/ABCDEF-GHJKABC234 (and ABC234-5ABCDEFGHJ below).
    expect(joinTarget('Secret: ABC234, live code: ABCDEFGHJK')).toBeNull();
    expect(joinTarget('Live code: ABCDEFGHJK, secret: ABC234')).toBeNull();
    expect(joinTarget('Live code: ABC2345, secret: ABCDEFGHJ')).toBeNull();
    expect(joinTarget('ABC234 (secret), ABCDEFGHJK (live code)')).toBeNull();
  });

  it('time/colour: foran/thoda/iftar/sehri times, team/rang colours', async () => {
    const { canonicalTime, canonicalColour, healColour } = await import('../src/live/inputLimits');
    expect(canonicalTime('maghrib ke foran baad 7:30')).toBe('19:30');
    expect(canonicalTime('isha ke foran baad 9:30')).toBe('21:30');
    expect(canonicalTime('fajr ke foran baad 5:30')).toBe('5:30');
    expect(canonicalTime('مغرب کے فوراً بعد 7:30')).toBe('19:30');
    expect(canonicalTime('maghrib se thoda pehle 6:30')).toBe('18:30');
    expect(canonicalTime('isha se thoda pehle 8:30')).toBe('20:30');
    expect(canonicalTime('iftar ke baad 7:30')).toBe('19:30');
    expect(canonicalTime('iftari ke baad 7:30')).toBe('19:30');
    expect(canonicalTime('iftar 7:30')).toBe('19:30');
    expect(canonicalTime('sehri ke waqt 4:30')).toBe('4:30');
    expect(canonicalTime('sehri 4:30')).toBe('4:30');
    expect(canonicalTime('jumma ke baad 2:30')).toBe('14:30');
    expect(canonicalTime('maghrib wali namaz ke baad 7:30')).toBe('19:30');
    expect(canonicalTime('رات کو 9 بجے')).toBe('21:00');
    expect(canonicalTime('شام کو 7 بجے')).toBe('19:00');
    expect(canonicalTime('7:30')).toBe('7:30');

    expect(canonicalColour('rang hai laal')).toBe('#FF0000');
    expect(canonicalColour('kit ka laal rang')).toBe('#FF0000');
    expect(canonicalColour('laal rang wali kit')).toBe('#FF0000');
    expect(canonicalColour('team laal')).toBe('#FF0000');
    expect(canonicalColour('laal team')).toBe('#FF0000');
    expect(canonicalColour('team ka rang laal')).toBe('#FF0000');
    expect(canonicalColour('laal team ki kit')).toBe('#FF0000');
    expect(canonicalColour('لال والی کٹ')).toBe('#FF0000');
    expect(canonicalColour('کٹ کا رنگ لال')).toBe('#FF0000');
    expect(canonicalColour('laal-colour')).toBe('#FF0000');
    expect(healColour('team ka rang laal')).toBe('#FF0000');
    const clash = await import('../src/design/clash');
    expect(clash.coloursClash('rang hai laal', 'team ka rang laal')).toBe(true);
    expect(clash.coloursClash('rang hai laal', 'neeli wali jersey')).toBe(false);
  });

  it('bool/stamp: kar-lo/hoga/chalega bools, word-year-shaam stamps', async () => {
    const { canonicalBool, canonicalStamp } = await import('../src/live/inputLimits');
    expect(canonicalBool('qabool hai bhai')).toBe(true);
    expect(canonicalBool('hoga')).toBe(true);
    expect(canonicalBool('chalega')).toBe(true);
    expect(canonicalBool('chal jayega')).toBe(true);
    expect(canonicalBool('nahi hoga')).toBe(false);
    expect(canonicalBool('nahi chalega')).toBe(false);
    expect(canonicalBool('rakh lo')).toBe(true);
    expect(canonicalBool('lagaa lo')).toBe(true);
    expect(canonicalBool('chalu kar lo')).toBe(true);
    expect(canonicalBool('on kar lo')).toBe(true);
    expect(canonicalBool('hata lo')).toBe(false);
    expect(canonicalBool('band kar lo')).toBe(false);
    expect(canonicalBool('off kar lo')).toBe(false);
    expect(canonicalBool('ٹھیک ہے نا')).toBe(true);
    expect(canonicalBool('نہیں ہوگا')).toBe(false);
    expect(canonicalBool('چلے گا')).toBe(true);
    expect(canonicalBool('رکھ لو')).toBe(true);
    expect(canonicalBool('ہٹا لو')).toBe(false);
    expect(canonicalBool('👍👍')).toBe(true);
    expect(canonicalBool('👎👎')).toBe(false);
    expect(canonicalBool('✅✅')).toBe(true);
    expect(canonicalBool('❌❌')).toBe(false);
    expect(canonicalBool('theek 👍👍')).toBe(true);
    expect(canonicalBool('hai')).toBeUndefined();

    const day = new Date(2026, 11, 20).getTime();
    expect(canonicalStamp('20 disambar do hazaar chhabbees shaam ko')).toBe(day);
    expect(canonicalStamp('shaam ko 20 disambar 2026')).toBe(day);
    expect(canonicalStamp('20 Dec 2026 (jumma)')).toBe(day);
    expect(canonicalStamp('(jumma) 20 Dec 2026')).toBe(day);
    expect(canonicalStamp('(fri) 20 Dec 2026')).toBe(day);
  });

  it('storage/backup/mqtt: new copies heal, backup duplicate ids collide, topic/vote keys fold', async () => {
    disk.set('cwm:match:m1', JSON.stringify({
      setup: {
        ...setup, overs: 'das',
        rules: { ballsPerOver: '6', wideRuns: 1, noBallRuns: 1, freeHit: 'chalega', lastManStands: 'nahi hoga' },
      },
      events: [{ type: 'ball', runs: '4', boundary: '👍👍' }],
      liveCode: 'ABC234', designId: 'stadium',
      teamColours: ['rang hai laal', 'neeli wali jersey'],
      createdAt: 'das disambar do hazaar chhabbees shaam ko', updatedAt: Date.now(),
      public: 'qabool hai bhai', scheduledDay: '20261221', scheduledTime: 'iftar ke baad 7:30',
      watch: ['Match dekhna hai: https://youtube.com/watch?v=abc123', 'FB par live hai: https://fb.watch/abc123'],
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

    // Backup header spellings heal; a braced/fullwidth twin id is the
    // same match, counted duplicate, never a second copy.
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
    for (const t of ['iftar ke baad 7:30', 'maghrib ke foran baad 7:30', 'sehri 4:30']) {
      expect(sync.isSnapshot({ ...snap, scheduledTime: t })).toBe(false);
    }
    expect(sync.isSnapshot({
      ...snap,
      setup: { ...setup, rules: { ...rules, freeHit: 'chalega' } },
    })).toBe(false);
    expect(sync.isSnapshot({ ...snap, events: [{ type: 'ball', runs: 4, boundary: '👍👍' }] })).toBe(false);
    const dupSetup = {
      ...setup,
      teams: [
        { name: 'Alpha Aces', short: 'AA', players: [{ id: 'p1', name: 'Ali (keeper-captain)' }, { id: 'p3', name: 'Ali (v-captain)' }] },
        setup.teams[1],
      ],
    };
    expect(sync.isSnapshot({ ...snap, setup: dupSetup })).toBe(false);
    expect(sync.isSnapshot({
      ...snap,
      poll: {
        id: 'p', question: 'Who?', options: ['Ali (keeper-captain)', 'Ali'], counts: [0, 0],
        status: 'open', startedAt: now, updatedAt: now,
      },
    })).toBe(false);
    expect(sync.isSnapshot({ ...snap, watch: ['Jaldi dekhen: https://youtube.com/watch?v=abc123', ''] })).toBe(true);
    expect(sync.isSnapshot({ ...snap, watch: ['Jaldi dekhen: https://youtube.com.evil.com/watch?v=abc123', ''] })).toBe(false);
    expect(sync.isSnapshot({ ...snap, teamColours: ['rang hai laal', 'team ka rang neela'] })).toBe(true);
    expect(sync.cleanLiveSnapshot({ ...snap, teamColours: ['rang hai laal', 'team ka rang neela'] } as never).teamColours)
      .toEqual(['#FF0000', '#0000FF']);

    const poll = await import('../src/live/poll');
    expect(typeof poll.cleanPollInput('Kaun?', ['Ali (keeper-captain)', 'Ali'])).toBe('string');
  });
});
