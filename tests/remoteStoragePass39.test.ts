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

// Canonical-identity variants beyond pass 38 (Lisu/role names, wrapped
// links, labelled join, daypart time, CSS colour, word number, Roman-Urdu
// bool, compact stamp) plus a NEW wire-strict sweep: role markers in
// dash/comma/brace spellings, blockquote/bullet/label/anchor links,
// helper/scorer/camera + PIN join labels, spoken times (seven thirty,
// saade/sawa/paune), the rest of the CSS named colours and
// oklab/lch/color(xyz|srgb-linear), Rs/k/half-dozen numbers, yup/never/
// thumbs booleans and compact-datetime/time-first stamps. Stored copies
// heal to one identity; the PUBLIC wire stays type-strict — a snapshot
// phrase time and text-typed card/poll/page/vote fields are refused,
// never healed (signed/locked helper channels still heal, pass 36).
const rules = { ballsPerOver: 6, wideRuns: 1, noBallRuns: 1, freeHit: true, lastManStands: false };
const setup = {
  id: 'm1', title: 'A v B', overs: 10, battingFirst: 0 as const, rules,
  teams: [
    { name: 'Alpha Aces', short: 'AA', players: [{ id: 'p1', name: 'Ali' }] },
    { name: 'Bravo', short: 'BR', players: [{ id: 'p2', name: 'Zain' }] },
  ],
};

describe('remote/storage pass 39D', () => {
  it('name/link/join: dash/comma/brace roles, quoted/labelled/anchor links, helper+PIN labels', async () => {
    const { nameKeyOf, uniqueNames, cleanWatchLinks, isWatchLinks } = await import('../src/live/inputLimits');
    for (const n of ['Ali - captain', 'Ali (w/k)', 'Ali {c}', 'Ali (capt.)', 'Ali (keeper)',
      '(c) Ali', '[wk] Ali', 'Ali, captain', 'Ali – WK', 'Ali (C) wk', 'Ali (vice-captain)',
      'Ali / wk', 'Ali (vc) - wk']) {
      expect(nameKeyOf(n)).toBe(nameKeyOf('Ali'));
    }
    expect(uniqueNames(['Ali - captain', 'Ali'])).toBe(false);

    for (const wrapped of [
      '> https://youtube.com/watch?v=abc123',
      '- https://youtube.com/watch?v=abc123',
      '• https://youtube.com/watch?v=abc123',
      'Watch: https://youtube.com/watch?v=abc123',
      'Watch on YouTube: https://youtube.com/watch?v=abc123',
      '<a href="https://youtube.com/watch?v=abc123">Watch</a>',
      '[Watch](<https://youtube.com/watch?v=abc123>)',
      '- [Watch](https://youtube.com/watch?v=abc123)',
      '> **https://youtube.com/watch?v=abc123**',
    ]) {
      expect(cleanWatchLinks([wrapped, ''])[0]).toBe('https://youtube.com/watch?v=abc123');
    }
    expect(isWatchLinks(['Watch: https://youtube.com/watch?v=abc123', ''])).toBe(true);
    expect(cleanWatchLinks(['Watch: https://youtube.com.evil.com/watch?v=abc123', ''])[0]).toBe('');
    expect(cleanWatchLinks(['> https://evil-youtube.com/watch?v=abc123', ''])[0]).toBe('');
    expect(cleanWatchLinks(['', 'Facebook: https://fb.watch/abc123'])[1]).toBe('https://fb.watch/abc123');

    const embed = await import('../src/live/youtubeEmbed');
    expect(embed.youTubeVideoId('Watch: https://youtu.be/abc123XYZ')).toBe('abc123XYZ');
    expect(embed.youTubeVideoId('<a href="https://youtu.be/abc123XYZ">x</a>')).toBe('abc123XYZ');

    const { joinTarget } = await import('../src/team/joinTarget');
    expect(joinTarget('Helper code: ABC234, PIN: ABCDEFGHJK')).toBe('/remote/ABC234-ABCDEFGHJK');
    expect(joinTarget('PIN: ABCDEFGHJK, helper code: ABC234')).toBe('/remote/ABC234-ABCDEFGHJK');
    expect(joinTarget('Scorer code - ABC234, pin - ABCDEFGHJK')).toBe('/remote/ABC234-ABCDEFGHJK');
    expect(joinTarget('Camera code | ABC234 | PIN | ABCDEFGHJK')).toBe('/remote/ABC234-ABCDEFGHJK');
    // A PIN / helper code alone still never joins.
    expect(joinTarget('PIN: ABCDEFGHJK')).toBeNull();
    expect(joinTarget('Helper code: ABC234')).toBeNull();
  });

  it('time/colour: spoken times, rest of CSS named colours, oklab/lch/xyz; colours heal to hex', async () => {
    const { canonicalTime, canonicalColour, healColour } = await import('../src/live/inputLimits');
    expect(canonicalTime('7:30p')).toBe('19:30');
    expect(canonicalTime('7:30a')).toBe('7:30');
    expect(canonicalTime('12:30p')).toBe('12:30');
    expect(canonicalTime('12:30a')).toBe('0:30');
    expect(canonicalTime('seven thirty pm')).toBe('19:30');
    expect(canonicalTime('seven-thirty pm')).toBe('19:30');
    expect(canonicalTime('seven forty-five pm')).toBe('19:45');
    expect(canonicalTime('twenty-five past seven pm')).toBe('19:25');
    expect(canonicalTime('twenty to 8 pm')).toBe('19:40');
    expect(canonicalTime('five to eight pm')).toBe('19:55');
    expect(canonicalTime('saat tees shaam')).toBe('19:30');
    expect(canonicalTime('saade saat baje shaam')).toBe('19:30');
    expect(canonicalTime('sawa saat shaam')).toBe('19:15');
    expect(canonicalTime('paune aath shaam')).toBe('19:45');
    expect(canonicalTime('paune barah raat')).toBe('23:45');
    expect(canonicalTime('sawa barah dopahar')).toBe('12:15');

    const pre = await import('../src/live/preStart');
    expect(pre.scheduledTimeText('seven thirty pm')).toBe('7:30 PM');
    expect(pre.scheduledTimeText('saade saat shaam')).toBe('7:30 PM');

    expect(canonicalColour('aliceblue')).toBe('#F0F8FF');
    expect(canonicalColour('aquamarine')).toBe('#7FFFD4');
    expect(canonicalColour('chartreuse')).toBe('#7FFF00');
    expect(canonicalColour('dark-olive-green')).toBe('#556B2F');
    expect(canonicalColour('light_goldenrod_yellow')).toBe('#FAFAD2');
    expect(canonicalColour('saddlebrown')).toBe('#8B4513');
    expect(canonicalColour('transparent')).toBe('#00000000');
    expect(canonicalColour('oklab(0% 0 0)')).toBe('#000000');
    expect(canonicalColour('oklab(100% 0 0)')).toBe('#FFFFFF');
    expect(canonicalColour('lch(100% 0 0)')).toBe('#FFFFFF');
    expect(canonicalColour('lch(50% 0 0)')).toBe('#777777');
    expect(canonicalColour('color(srgb-linear 1 0 0)')).toBe('#FF0000');
    expect(canonicalColour('color(xyz 0.4124 0.2126 0.0193)')).toBe('#FF0000');
    expect(canonicalColour('color(xyz-d50 0.4360657 0.2224885 0.013916)')).toBe('#FF0000');
    const clash = await import('../src/design/clash');
    expect(clash.coloursClash('aliceblue', '#F0F8FF')).toBe(true);
    expect(clash.coloursClash('oklab(0% 0 0)', 'black')).toBe(true);
    // Recognised spellings heal to a renderable hex; a plain hex keeps its
    // written case and an unknown name keeps its identity form.
    expect(healColour('dark-blue')).toBe('#00008B');
    expect(healColour('rgb(17,17,17)')).toBe('#111111');
    expect(healColour('#ffffff')).toBe('#ffffff');
    expect(healColour('brandblue')).toBe('brandblue');
  });

  it('number/bool/stamp: Rs/k/half-dozen, yup/never/thumbs, compact-datetime/time-first', async () => {
    const { canonicalNumber, canonicalBool, canonicalStamp } = await import('../src/live/inputLimits');
    expect(canonicalNumber('100/-')).toBe(100);
    expect(canonicalNumber('Rs 100')).toBe(100);
    expect(canonicalNumber('Rs. 1,000/-')).toBe(1000);
    expect(canonicalNumber('PKR 500')).toBe(500);
    expect(canonicalNumber('500 rupees')).toBe(500);
    expect(canonicalNumber('10k')).toBe(10_000);
    expect(canonicalNumber('1.5k')).toBe(1500);
    expect(canonicalNumber('half dozen')).toBe(6);
    expect(canonicalNumber('quarter dozen')).toBe(3);
    expect(canonicalNumber('دس اوور')).toBe(10);
    expect(canonicalNumber('bees اوور')).toBe(20);

    expect(canonicalBool('ji haan bilkul')).toBe(true);
    expect(canonicalBool('bilkul hai')).toBe(true);
    expect(canonicalBool('yup')).toBe(true);
    expect(canonicalBool('affirmative')).toBe(true);
    expect(canonicalBool('always')).toBe(true);
    expect(canonicalBool('checked')).toBe(true);
    expect(canonicalBool('👍')).toBe(true);
    expect(canonicalBool('haan 👍')).toBe(true);
    expect(canonicalBool('never')).toBe(false);
    expect(canonicalBool('not at all')).toBe(false);
    expect(canonicalBool('negative')).toBe(false);
    expect(canonicalBool('unchecked')).toBe(false);
    expect(canonicalBool('👎')).toBe(false);
    expect(canonicalBool('hai')).toBeUndefined();

    const evening = new Date(2026, 11, 20, 19, 30).getTime();
    expect(canonicalStamp('20261220T193000')).toBe(evening);
    expect(canonicalStamp('20261220 1930')).toBe(evening);
    expect(canonicalStamp('7:30 pm, 20 Dec 2026')).toBe(evening);
    expect(canonicalStamp('half past 7 pm, 20 Dec 2026')).toBe(evening);
    expect(canonicalStamp('seven thirty pm, 20 Dec 2026')).toBe(evening);
    expect(canonicalStamp('20261320T193000')).toBeNaN();
    expect(canonicalStamp('20261220T256000')).toBeNaN();
  });

  it('storage: spoken/compact/labelled copies heal on load, colours to hex', async () => {
    disk.set('cwm:match:m1', JSON.stringify({
      setup: {
        ...setup, overs: 'half dozen',
        rules: { ballsPerOver: '6', wideRuns: 1, noBallRuns: 1, freeHit: 'yup', lastManStands: 'never' },
      },
      events: [{ type: 'ball', runs: '4', boundary: 'haan 👍' }],
      liveCode: 'ABC234', designId: 'stadium',
      teamColours: ['dark-blue', 'rgb(17,17,17)'],
      createdAt: '20261210T193000', updatedAt: Date.now(),
      public: '👍', scheduledDay: '20261221', scheduledTime: 'seven thirty pm',
      watch: ['Watch: https://youtube.com/watch?v=abc123', ''],
    }));
    disk.set('cwm:matches', JSON.stringify(['m1']));
    const matches = await import('../src/store/matches');
    await matches.loadMatches();
    const m = matches.getMatch('m1');
    expect(m?.setup.overs).toBe(6);
    expect(m?.setup.rules).toMatchObject({ ballsPerOver: 6, freeHit: true, lastManStands: false });
    expect(m?.events).toEqual([{ type: 'ball', runs: 4, boundary: true }]);
    expect(m?.teamColours).toEqual(['#00008B', '#111111']);
    expect(m?.createdAt).toBe(new Date(2026, 11, 10, 19, 30).getTime());
    expect(m?.public).toBe(true);
    expect(m?.scheduledDay).toBe(new Date(2026, 11, 21).getTime());
    expect(m?.scheduledTime).toBe('19:30');
    expect(m?.watch?.[0]).toBe('https://youtube.com/watch?v=abc123');

    // A joined-video file name is percent-encoded identity: reading it
    // back must not percent-decode the prefix, or an evil-id join never
    // matches its own match and its cache file is never swept.
    const storage = await import('../src/engine/storage');
    const evil = storage.joinedVideoName('../../evil', '2-9000-abc');
    expect(evil).not.toContain('/');
    expect(storage.isJoinedVideoFor(evil, '../../evil')).toBe(true);
    expect(storage.joinedVideoStamp(evil, '../../evil')).toEqual([2, 9000]);
    expect(storage.isJoinedVideoFor(storage.joinedVideoName('a-1-2', '3-9000-abc'), 'a')).toBe(false);
  });

  it('wire strict: public phrase times and text-typed fields are refused, not healed', async () => {
    const sync = await import('../src/live/sync');
    const now = Date.now();
    const snap = {
      v: 1, updatedAt: now, designId: 'stadium', teamColours: ['#111', '#222'],
      setup, events: [],
    };
    expect(sync.isSnapshot(snap)).toBe(true);
    // Clock-shaped spellings heal on the wire; phrases are stored-only.
    for (const t of ['19:30', '7.30 pm', '0730', '7pm', '19h', '7:30p']) {
      expect(sync.isSnapshot({ ...snap, scheduledTime: t })).toBe(true);
    }
    for (const t of ['shaam 7:30', 'half past 7', 'seven thirty', 'evening 7:30', '5:30 in the evening']) {
      expect(sync.isSnapshot({ ...snap, scheduledTime: t })).toBe(false);
    }
    expect(sync.isSnapshot({ ...snap, setup: { ...setup, overs: '10' } })).toBe(false);
    expect(sync.isSnapshot({ ...snap, setup: { ...setup, battingFirst: '0' } })).toBe(false);
    expect(sync.isSnapshot({ ...snap, setup: { ...setup, rules: { ...rules, freeHit: 'yes' } } })).toBe(false);
    expect(sync.isSnapshot({ ...snap, events: [{ type: 'ball', runs: '4' }] })).toBe(false);
    expect(sync.isSnapshot({ ...snap, angle: '2' })).toBe(false);
    expect(sync.isSnapshot({ ...snap, scheduledDay: '20261221' })).toBe(false);
    expect(sync.isSnapshot({
      ...snap,
      poll: { id: 'p', question: 'Q?', options: ['A', 'B'], counts: ['1', 0], status: 'open', startedAt: now, updatedAt: now },
    })).toBe(false);
    // A recognised colour spelling on the wire cleans to its hex.
    const cleaned = sync.cleanLiveSnapshot({
      ...snap, teamColours: ['aliceblue', 'oklab(0% 0 0)'],
    } as never);
    expect(cleaned.teamColours).toEqual(['#F0F8FF', '#000000']);

    const card = {
      v: 1, code: 'ABC234', title: 'A v B', overs: 10, score: '', updatedAt: now,
      teams: [
        { name: 'Alpha', short: 'AA', colour: 'dark-blue' },
        { name: 'Bravo', short: 'BR', colour: 'rgb(17,17,17)' },
      ],
    };
    expect(sync.isCard(card)).toBe(true);
    expect(sync.isCard({ ...card, overs: '10' })).toBe(false);
    expect(sync.isCard({ ...card, updatedAt: '20 Dec 2026' })).toBe(false);
    expect(sync.cleanPublicCard(JSON.parse(JSON.stringify(card))).teams.map((t) => t.colour))
      .toEqual(['#00008B', '#111111']);

    const poll = await import('../src/live/poll');
    const vote = { v: 1, code: 'ABC234', pollId: 'p1', voter: 'v1', option: 1, at: now };
    expect(poll.isPollVote(vote, 'ABC234')).toBe(true);
    expect(poll.isPollVote({ ...vote, option: '1' }, 'ABC234')).toBe(false);
    expect(poll.isPollVote({ ...vote, at: 'now' }, 'ABC234')).toBe(false);

    const teamPage = await import('../src/live/teamPage');
    const page = {
      v: 1, kind: 'team', code: 'ABC234', name: 'Alpha', colour: 'dark-blue',
      record: { played: 1, won: 1, lost: 0, tied: 0, noResult: 0 },
      squad: ['Ali'], players: [], results: [], fixtures: [], updatedAt: now,
    };
    expect(teamPage.isTeamPage(page)).toBe(true);
    expect(teamPage.isTeamPage({ ...page, record: { ...page.record, won: '1' } })).toBe(false);
    expect(teamPage.isTeamPage({ ...page, updatedAt: '20 Dec 2026' })).toBe(false);
    expect(teamPage.cleanTeamPage(JSON.parse(JSON.stringify(page))).colour).toBe('#00008B');

    const tourn = await import('../src/live/tournamentPage');
    const tpage = {
      v: 1, kind: 'tournament', code: 'ABC234', name: 'Cup', overs: 10, format: 'league',
      series: false, teams: [], tables: [], results: [], fixtures: [], liveCodes: [], updatedAt: now,
    };
    expect(tourn.isTournamentPage(tpage)).toBe(true);
    expect(tourn.isTournamentPage({ ...tpage, overs: '10' })).toBe(false);
    expect(tourn.isTournamentPage({ ...tpage, series: 'no' })).toBe(false);
    expect(tourn.isTournamentPage({ ...tpage, updatedAt: '20 Dec 2026' })).toBe(false);

    // A signed remote ball heals text-typed fields like a stored copy
    // (pass 36); only the public validators above are type-strict.
    const { applyCommand } = await import('../src/team/apply');
    let recorded: unknown = null;
    const deps = {
      count: () => 0,
      record: (ev: unknown) => { recorded = ev; return Promise.resolve(null); },
      undo: () => Promise.resolve(null),
      camera: () => {}, suggestSpeed: () => {}, announceCamera: () => {}, reportAngle: () => {},
    };
    expect((await applyCommand({ op: 'ball', base: 0, ev: { type: 'ball', runs: '4', boundary: 'haan 👍' } } as never, deps as never)).ok).toBe(true);
    expect(recorded).toEqual({ type: 'ball', runs: 4, boundary: true });
    expect(sync.cleanMatchEvent({ type: 'ball', runs: '4', boundary: 'yes' }))
      .toEqual({ type: 'ball', runs: 4, boundary: true });
  });

  it('wire strict: locked orders drop malformed fields; relay text heals', async () => {
    const proto = await import('../src/team/protocol');
    const now = Date.now();
    const keys = proto.teamKeys('ABC234', 'ABCDEFGHJK');
    const nonce = new Uint8Array(24).fill(3);
    expect(proto.openCam(keys, proto.lockCam(keys, { urls: ['', ''], live: 'yes', at: now } as never, nonce))).toBeNull();
    expect(proto.openCam(keys, proto.lockCam(keys, { urls: ['', ''], live: true, at: 'now' } as never, nonce))).toBeNull();
    const order = proto.openCam(keys, proto.lockCam(keys, {
      urls: ['', ''], live: true, at: now, angle: '2', breakSlate: 'yes', record: 'yes',
      ticker: { on: 'yes', text: 'Hi', pos: 'top' },
    } as never, nonce));
    expect(order).toEqual({ urls: ['', ''], live: true, at: now });
    expect(proto.openCameraAds(keys, proto.lockCameraAds(keys, {
      ads: [], active: null, breakSlate: 'yes',
    } as never, nonce))).toEqual({ ads: [], active: null });
    expect(proto.readCameraControl({ angle: '2' } as never, now)).toBeNull();
    expect(proto.readCameraControl({ breakSlate: 'yes' } as never, now)).toBeNull();
    expect(proto.readCameraControl({ replayAt: NaN } as never, now)).toBeNull();
    expect(proto.readCameraControl({ replayAt: Infinity } as never, now)).toBeNull();

    // Chat relay (locked, secret-holder channel): a text stamp/bool
    // heals like a stored copy, as does a numeric seconds stamp.
    const relay = proto.sanitizeFbChatRelaySnapshot({
      status: 'live', notice: null, at: '20 Dec 2026',
      messages: [{ id: '1', author: 'A', text: 'hi', at: '20 Dec 2026', mine: 'yup' }],
    });
    expect(relay?.at).toBe(new Date(2026, 11, 20).getTime());
    expect(relay?.messages[0]?.at).toBe(new Date(2026, 11, 20).getTime());
    expect(relay?.messages[0]?.mine).toBe(true);
    const relaySec = proto.sanitizeFbChatRelaySnapshot({
      status: 'live', notice: null, at: Math.floor(now / 1000),
      messages: [{ id: '1', author: 'A', text: 'hi', at: Math.floor(now / 1000), mine: true }],
    });
    expect(relaySec?.at).toBe(Math.floor(now / 1000) * 1000);
    expect(relaySec?.messages[0]?.mine).toBe(true);

    expect(proto.verifyAck(keys, { n: 'abc', ok: 'yes', mac: 'x'.repeat(64) })).toBeNull();
    const gate2 = new proto.CommandGate(keys);
    const trueAck = proto.signCommand(keys, { op: 'hello', ackMac: true }, 'nonce1234567890ac', now);
    expect(gate2.check(trueAck, now)?.ackMac).toBe(true);
    expect(new proto.CommandGate(keys).check({ ...trueAck, at: 'now' }, now)).toBeNull();
    // Sweeps 3-4 probed fresh permutations of every area above (storage
    // load, embed/preStart/clash, snapshot/card/poll/page fields, locked
    // orders, apply paths) and found nothing new (clean, clean).
  });
});
