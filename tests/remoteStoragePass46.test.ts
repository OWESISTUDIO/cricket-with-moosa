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

// Fresh permutations beyond pass 45: reserve/backup/emergency keeper
// and madadgar/Urdu-substitute roles, chalo-dekho / aa-gaya /
// chal-padi / shuru-kar-diya watch labels, awal-doem / pehle-dusre /
// chhote-bade / uper-neechay / pehla-doosra-hissa / khula-band join
// labels (swapped labelled parts still never invent a code) and
// query-glue joins, taraveeh / namaz-ke-foran-baad / kuch / ke-waqt
// times, pajama/trouser/cap/topi garment colours, dein/lena/karna
// booleans, and year-first / numeric word-year stamps. Stored and
// backup copies heal; the public wire stays strict for phrase/text
// spellings; labels never launder an off-host link. A sizes map whose
// plain and file:// keys disagree keeps the real size either order.
const rules = { ballsPerOver: 6, wideRuns: 1, noBallRuns: 1, freeHit: true, lastManStands: false };
const setup = {
  id: 'm1', title: 'A v B', overs: 10, battingFirst: 0 as const, rules,
  teams: [
    { name: 'Alpha Aces', short: 'AA', players: [{ id: 'p1', name: 'Ali' }] },
    { name: 'Bravo', short: 'BR', players: [{ id: 'p2', name: 'Zain' }] },
  ],
};

describe('remote/storage pass 46D', () => {
  it('name/link/join: reserve-keeper roles, aa-gaya labels, awal-doem/hissa joins, swapped labels never invent', async () => {
    const { nameKeyOf, uniqueNames, cleanWatchLinks, isWatchLinks } = await import('../src/live/inputLimits');
    for (const n of ['Ali (reserve keeper)', 'Ali (backup keeper)', 'Ali (emergency keeper)',
      'Ali (part-time keeper)', 'Ali (occasional keeper)', 'Ali (madadgar kaptaan)',
      'Ali (قائم مقام کپتان)', 'Ali (متبادل کیپر)', 'Ali (اضافی کیپر)', 'Reserve Keeper Ali']) {
      expect(nameKeyOf(n)).toBe(nameKeyOf('Ali'));
    }
    expect(uniqueNames(['Ali (reserve keeper)', 'Ali'])).toBe(false);
    expect(nameKeyOf('Ali (all-rounder)')).not.toBe(nameKeyOf('Ali'));

    for (const wrapped of [
      'Chalo dekho: https://youtube.com/watch?v=abc123',
      'Aao dekho: https://youtube.com/watch?v=abc123',
      'Live aa gaya: https://youtube.com/watch?v=abc123',
      'Match aa gaya hai: https://youtube.com/watch?v=abc123',
      'Stream aa gayi hai: https://youtube.com/watch?v=abc123',
      'Live chal padi hai: https://youtube.com/watch?v=abc123',
      'Stream chal padi: https://youtube.com/watch?v=abc123',
      'Shuru kar diya hai: https://youtube.com/watch?v=abc123',
      'Match shuru kar diya: https://youtube.com/watch?v=abc123',
      'Dekhna shuru karo: https://youtube.com/watch?v=abc123',
      'Dekhna shuru kar do: https://youtube.com/watch?v=abc123',
      'Live ho gaya hai: https://youtube.com/watch?v=abc123',
      'Match live ho gaya: https://youtube.com/watch?v=abc123',
      'Stream live ho gayi: https://youtube.com/watch?v=abc123',
      'چلو دیکھو: https://youtube.com/watch?v=abc123',
      'لائیو آ گیا ہے: https://youtube.com/watch?v=abc123',
      'میچ شروع کر دیا ہے: https://youtube.com/watch?v=abc123',
      'https://youtube.com/watch?v=abc123 chalo dekho',
      'https://youtube.com/watch?v=abc123 live aa gaya hai',
      'https://youtube.com/watch?v=abc123 dekhna shuru karo',
    ]) {
      expect(cleanWatchLinks([wrapped, ''])[0]).toBe('https://youtube.com/watch?v=abc123');
    }
    expect(isWatchLinks(['Live aa gaya: https://youtube.com/watch?v=abc123', ''])).toBe(true);
    expect(cleanWatchLinks(['Live aa gaya: https://youtube.com.evil.com/watch?v=abc123', ''])[0]).toBe('');
    expect(cleanWatchLinks(['Chalo dekho: https://evil-youtube.com/watch?v=abc123', ''])[0]).toBe('');

    const { joinTarget } = await import('../src/team/joinTarget');
    for (const text of [
      'Awal code: ABC234, doem code: ABCDEFGHJK',
      'Awal wala: ABC234, doem wala: ABCDEFGHJK',
      'Pehle wala code: ABC234, dusre wala code: ABCDEFGHJK',
      'Pehle wala: ABC234, dusre wala: ABCDEFGHJK',
      'Chhote wala: ABC234, bade wala: ABCDEFGHJK',
      'Chhote code: ABC234, bade code: ABCDEFGHJK',
      'Uper wala: ABC234, neechay wala: ABCDEFGHJK',
      'Uper: ABC234, neechay: ABCDEFGHJK',
      'Ooper wala: ABC234, neeche wala: ABCDEFGHJK',
      'Pehla hissa: ABC234, doosra hissa: ABCDEFGHJK',
      'Pehla hissa ABC234, doosra hissa ABCDEFGHJK',
      'Live wala hissa: ABC234, secret wala hissa: ABCDEFGHJK',
      'Khula wala: ABC234, band wala: ABCDEFGHJK',
      'Dikhne wala: ABC234, chhupne wala: ABCDEFGHJK',
      'ABC234 pehla hissa hai, ABCDEFGHJK doosra hissa hai',
      'ABC234 (pehla hissa), ABCDEFGHJK (doosra hissa)',
      'ABC234 (awal code), ABCDEFGHJK (doem code)',
      'ABC234 awal code hai, ABCDEFGHJK doem code hai',
      'https://x/join?code=ABC234&secret=ABCDEFGHJK',
      'https://x/join?livecode=ABC234&secretcode=ABCDEFGHJK',
      'https://x/remote?live=ABC234&key=ABCDEFGHJK',
      'join?live=ABC234&key=ABCDEFGHJK',
      'https://x/join?secret=ABCDEFGHJK&live=ABC234',
    ]) {
      expect(joinTarget(text)).toBe('/remote/ABC234-ABCDEFGHJK');
    }
    // Swapped labelled parts are not a join, in any of the new labels.
    expect(joinTarget('Uper wala: ABCDEFGHJK, neechay wala: ABC234')).toBeNull();
    expect(joinTarget('Pehla hissa: ABCDEFGHJK, doosra hissa: ABC234')).toBeNull();
    expect(joinTarget('Chhote wala: ABCDEFGHJK, bade wala: ABC234')).toBeNull();
    expect(joinTarget('Khula wala: ABCDEFGHJK, band wala: ABC234')).toBeNull();
    expect(joinTarget('Awal code: ABCDEFGHJK, doem code: ABC234')).toBeNull();
    expect(joinTarget('https://x/join?live=ABCDEFGHJK&key=ABC234')).toBeNull();
  });

  it('time/colour: taraveeh/namaz-foran/kuch/ke-waqt times, garment colours', async () => {
    const { canonicalTime, canonicalColour, healColour } = await import('../src/live/inputLimits');
    expect(canonicalTime('taraveeh ke baad 9:30')).toBe('21:30');
    expect(canonicalTime('tarawih ke baad 9:30')).toBe('21:30');
    expect(canonicalTime('isha ki namaz ke foran baad 9:30')).toBe('21:30');
    expect(canonicalTime('maghrib ki namaz ke foran baad 7:30')).toBe('19:30');
    expect(canonicalTime('fajr ki namaz ke foran baad 5:30')).toBe('5:30');
    expect(canonicalTime('jumma ki namaz ke foran baad 2:30')).toBe('14:30');
    expect(canonicalTime('eid ki namaz ke foran baad 8:30')).toBe('8:30');
    expect(canonicalTime('maghrib se kuch pehle 6:30')).toBe('18:30');
    expect(canonicalTime('isha se kuch pehle 8:30')).toBe('20:30');
    expect(canonicalTime('maghrib ke kuch baad 7:30')).toBe('19:30');
    expect(canonicalTime('shaam ke waqt 7:30')).toBe('19:30');
    expect(canonicalTime('raat ke waqt 9:30')).toBe('21:30');
    expect(canonicalTime('subah ke waqt 5:30')).toBe('5:30');
    expect(canonicalTime('dopahar ke waqt 2:30')).toBe('14:30');
    expect(canonicalTime('عشاء کی نماز کے فوراً بعد 9:30')).toBe('21:30');
    expect(canonicalTime('مغرب کی نماز کے فوراً بعد 7:30')).toBe('19:30');
    expect(canonicalTime('7:30 taraveeh ke baad')).toBe('19:30');
    expect(canonicalTime('7:30')).toBe('7:30');

    for (const c of ['pajama laal', 'laal pajama', 'trouser laal', 'laal trouser',
      'shorts laal', 'laal shorts', 'cap laal', 'laal cap', 'topi laal', 'laal topi',
      'jacket laal', 'laal jacket', 'sweater laal', 'laal sweater',
      'tracksuit laal', 'laal tracksuit', 'لال ٹوپی', 'ٹوپی لال ہے',
      'laal pajama wali team', 'kapdon ka rang laal', 'kit ka colour laal hai']) {
      expect(canonicalColour(c)).toBe('#FF0000');
    }
    expect(healColour('pajama laal')).toBe('#FF0000');
    const clash = await import('../src/design/clash');
    expect(clash.coloursClash('pajama laal', 'laal cap')).toBe(true);
    expect(clash.coloursClash('pajama laal', 'neeli topi')).toBe(false);
  });

  it('bool/stamp: dein/lena/karna bools, year-first word stamps', async () => {
    const { canonicalBool, canonicalStamp } = await import('../src/live/inputLimits');
    expect(canonicalBool('kar dein')).toBe(true);
    expect(canonicalBool('kar dijiye')).toBe(true);
    expect(canonicalBool('kar denge')).toBe(true);
    expect(canonicalBool('laga dein')).toBe(true);
    expect(canonicalBool('rakh dein')).toBe(true);
    expect(canonicalBool('chalu kar dein')).toBe(true);
    expect(canonicalBool('laga lena')).toBe(true);
    expect(canonicalBool('rakh lena')).toBe(true);
    expect(canonicalBool('karna hai')).toBe(true);
    expect(canonicalBool('theek ho jayega')).toBe(true);
    expect(canonicalBool('کر دیں')).toBe(true);
    expect(canonicalBool('لگا دیں')).toBe(true);
    expect(canonicalBool('کرنا ہے')).toBe(true);
    expect(canonicalBool('band kar dein')).toBe(false);
    expect(canonicalBool('hata dein')).toBe(false);
    expect(canonicalBool('band kar lena')).toBe(false);
    expect(canonicalBool('hata lena')).toBe(false);
    expect(canonicalBool('nahi karna')).toBe(false);
    expect(canonicalBool('nahi karna hai')).toBe(false);
    expect(canonicalBool('بند کر دیں')).toBe(false);
    expect(canonicalBool('ہٹا دیں')).toBe(false);
    expect(canonicalBool('رہنے دیں')).toBe(false);
    expect(canonicalBool('نہیں کرنا')).toBe(false);
    expect(canonicalBool('hai')).toBeUndefined();

    const day = new Date(2026, 11, 20).getTime();
    expect(canonicalStamp('do hazaar chhabis disambar bees')).toBe(day);
    expect(canonicalStamp('do hazaar chhabis bees disambar')).toBe(day);
    expect(canonicalStamp('2026 disambar bees')).toBe(day);
    expect(canonicalStamp('20/12/do hazaar chhabis')).toBe(day);
    expect(canonicalStamp('bees/12/do hazaar chhabis')).toBe(day);
    expect(canonicalStamp('20-12-do hazaar chhabis')).toBe(day);
  });

  it('storage/backup/mqtt: new copies heal, backup duplicate ids collide, topic/vote keys fold, size keys merge', async () => {
    disk.set('cwm:match:m1', JSON.stringify({
      setup: {
        ...setup, overs: 'das',
        rules: { ballsPerOver: '6', wideRuns: 1, noBallRuns: 1, freeHit: 'kar dein', lastManStands: 'nahi karna' },
      },
      events: [{ type: 'ball', runs: '4', boundary: 'لگا دیں' }],
      liveCode: 'ABC234', designId: 'stadium',
      teamColours: ['pajama laal', 'neeli topi'],
      createdAt: 'do hazaar chhabis disambar das', updatedAt: Date.now(),
      public: 'کرنا ہے', scheduledDay: '20261221', scheduledTime: 'taraveeh ke baad 9:30',
      watch: ['Live aa gaya: https://youtube.com/watch?v=abc123', 'Chalo dekho: https://fb.watch/abc123'],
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
    expect(m?.scheduledTime).toBe('21:30');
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
    expect(mqtt.canonicalTopic('/cricketwithmoosa/v1/ABC 234/cmd'))
      .toBe('cricketwithmoosa/v1/ABC234/cmd');

    // Plain and file:// size keys for one file disagreeing (stale 0
    // beside the real size) keep the real size in either map order.
    const storage = await import('../src/engine/storage');
    const carrier = (id: string) => ({
      setup: { id, title: id }, events: [],
      recordings: [{ path: 'file:///same.mp4', start: 1, end: 2 }],
    });
    expect(storage.totalVideoBytes([carrier('a'), carrier('b')],
      new Map([['/same.mp4', 100], ['file:///same.mp4', 0]]))).toBe(100);
    expect(storage.totalVideoBytes([carrier('a')],
      new Map([['file:///same.mp4', 0], ['/same.mp4', 100]]))).toBe(100);
    expect(storage.matchVideoBytes(carrier('a'),
      new Map([['/same.mp4', 50], ['file:///same.mp4', 100]]))).toBe(100);

    const poll = await import('../src/live/poll');
    await poll.saveMyVote('АBC234', '{p:1}', 2);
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
    for (const t of ['taraveeh ke baad 9:30', 'isha ki namaz ke foran baad 9:30', 'shaam ke waqt 7:30']) {
      expect(sync.isSnapshot({ ...snap, scheduledTime: t })).toBe(false);
    }
    expect(sync.isSnapshot({
      ...snap,
      setup: { ...setup, rules: { ...rules, freeHit: 'kar dein' } },
    })).toBe(false);
    expect(sync.isSnapshot({ ...snap, events: [{ type: 'ball', runs: 4, boundary: 'لگا دیں' }] })).toBe(false);
    const dupSetup = {
      ...setup,
      teams: [
        { name: 'Alpha Aces', short: 'AA', players: [{ id: 'p1', name: 'Ali (reserve keeper)' }, { id: 'p3', name: 'Ali (backup keeper)' }] },
        setup.teams[1],
      ],
    };
    expect(sync.isSnapshot({ ...snap, setup: dupSetup })).toBe(false);
    expect(sync.isSnapshot({
      ...snap,
      poll: {
        id: 'p', question: 'Who?', options: ['Ali (reserve keeper)', 'Ali'], counts: [0, 0],
        status: 'open', startedAt: now, updatedAt: now,
      },
    })).toBe(false);
    expect(sync.isSnapshot({ ...snap, watch: ['Live aa gaya: https://youtube.com/watch?v=abc123', ''] })).toBe(true);
    expect(sync.isSnapshot({ ...snap, watch: ['Live aa gaya: https://youtube.com.evil.com/watch?v=abc123', ''] })).toBe(false);
    expect(sync.isSnapshot({ ...snap, teamColours: ['pajama laal', 'neeli topi'] })).toBe(true);
    expect(sync.cleanLiveSnapshot({ ...snap, teamColours: ['pajama laal', 'neeli topi'] } as never).teamColours)
      .toEqual(['#FF0000', '#0000FF']);

    const poll = await import('../src/live/poll');
    expect(typeof poll.cleanPollInput('Kaun?', ['Ali (reserve keeper)', 'Ali'])).toBe('string');
  });
});
