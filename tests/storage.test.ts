import { describe, expect, it } from 'vitest';
import {
  allRecordingPaths,
  clearableMatches,
  formatBytes,
  finishingPiecePaths,
  fullVideoPlan,
  hasOpenPiece,
  isAppOwnedPath,
  isJoinedVideoFor,
  joinedVideoName,
  joinedVideoStamp,
  joinedVideoStampKey,
  recordingPieces,
  matchDay,
  matchVideoBytes,
  piecesStamp,
  plainPath,
  rankVideoMatches,
  recordingPaths,
  recoverOpenPieces,
  totalVideoBytes,
  videosBlocked,
  type VideoCarrier,
} from '../src/engine/storage';

const PKG = 'com.owesistudio.cricketwithmoosa';
const MOVIES = `/storage/emulated/0/Android/data/${PKG}/files/Movies`;

const carrier = (id: string, title: string, paths: string[], extra: Partial<VideoCarrier> = {}): VideoCarrier => ({
  setup: { id, title },
  recordings: paths.map((path, i) => ({ path, start: i * 1000, end: i * 1000 + 900 })),
  events: [],
  ...extra,
});

describe('recording paths', () => {
  it('collects ordinary and legacy clean pieces, each once, blanks dropped', () => {
    const m: VideoCarrier = {
      setup: { id: 'a', title: 'A vs B' },
      events: [],
      recordings: [
        { path: `${MOVIES}/match-1.mp4`, start: 0, end: 10 },
        { path: `${MOVIES}/match-1-clean.mp4`, start: 0, end: 10, kind: 'clean' },
        { path: `${MOVIES}/match-1.mp4`, start: 20, end: 30 },
        { path: '', start: 40, end: 50 },
      ],
    };
    expect(recordingPaths(m)).toEqual([`${MOVIES}/match-1.mp4`, `${MOVIES}/match-1-clean.mp4`]);
    expect(recordingPaths({ setup: { id: 'x', title: 'X' }, events: [] })).toEqual([]);
  });

  it('gathers every path across matches, each once', () => {
    const a = carrier('a', 'A', ['/x/1.mp4', '/x/2.mp4']);
    const b = carrier('b', 'B', ['/x/2.mp4', '/x/3.mp4']);
    expect(allRecordingPaths([a, b])).toEqual(['/x/1.mp4', '/x/2.mp4', '/x/3.mp4']);
  });
});

describe('sizes', () => {
  const sizes = new Map([
    ['/x/1.mp4', 100],
    ['/x/2.mp4', 250],
  ]);

  it('sums real sizes; missing files count as 0', () => {
    const m = carrier('a', 'A', ['/x/1.mp4', '/x/gone.mp4', '/x/2.mp4']);
    expect(matchVideoBytes(m, sizes)).toBe(350);
    expect(matchVideoBytes(m, new Map())).toBe(0);
  });

  it('totals across matches', () => {
    const a = carrier('a', 'A', ['/x/1.mp4']);
    const b = carrier('b', 'B', ['/x/2.mp4', '/x/gone.mp4']);
    expect(totalVideoBytes([a, b], sizes)).toBe(350);
    expect(totalVideoBytes([], sizes)).toBe(0);
  });
});

describe('blocked and clearable', () => {
  const finished = carrier('f', 'Finished', ['/x/1.mp4'], { startedAt: 5, events: [{}] });
  const live = carrier('l', 'Live', ['/x/2.mp4'], { startedAt: 5, events: [{}] });
  const scheduled = carrier('s', 'Scheduled', ['/x/3.mp4']);
  const openPiece: VideoCarrier = {
    setup: { id: 'o', title: 'Open' },
    events: [],
    recordings: [{ path: '/x/4.mp4', start: 0 }],
  };
  const results = new Map([
    ['f', true],
    ['l', false],
    ['s', false],
    ['o', true],
  ]);

  it('spots an open piece', () => {
    expect(hasOpenPiece(openPiece)).toBe(true);
    expect(hasOpenPiece(finished)).toBe(false);
  });

  it('blocks live matches and open pieces, allows finished and untouched ones', () => {
    expect(videosBlocked(live, false)).toBe(true);
    expect(videosBlocked(openPiece, true)).toBe(true); // still being written, result or not
    expect(videosBlocked(finished, true)).toBe(false);
    expect(videosBlocked(scheduled, false)).toBe(false);
    expect(videosBlocked(carrier('e', 'E', ['/x/9.mp4'], { events: [{}] }), false)).toBe(true); // balls bowled = live
  });

  it('clearable takes only the unblocked matches that hold files', () => {
    const bare = carrier('n', 'No videos', []);
    expect(clearableMatches([finished, live, scheduled, openPiece, bare], results).map((m) => m.setup.id)).toEqual(['f', 's']);
  });

  it('ranks biggest first, flags blocked, honours the limit', () => {
    const sizes = new Map([
      ['/x/1.mp4', 900],
      ['/x/2.mp4', 5000],
      ['/x/3.mp4', 100],
      ['/x/4.mp4', 50],
    ]);
    const ranked = rankVideoMatches([finished, live, scheduled, openPiece], sizes, results, 2);
    expect(ranked.map((r) => [r.match.setup.id, r.bytes, r.blocked])).toEqual([
      ['l', 5000, true],
      ['f', 900, false],
    ]);
    const all = rankVideoMatches([finished, live, scheduled, openPiece], sizes, results, 10);
    expect(all.map((r) => r.match.setup.id)).toEqual(['l', 'f', 's', 'o']);
  });
});

describe('restart recovery of open pieces', () => {
  it('closes a piece left open by a dead process at load time, finished pieces untouched', () => {
    expect(
      recoverOpenPieces(
        [
          { path: '/a.mp4', start: 1000 },
          { path: '/b.mp4', start: 2000, end: 3000 },
          { path: '/c-clean.mp4', start: 1100, kind: 'clean' },
        ],
        9000,
      ),
    ).toEqual([
      { path: '/a.mp4', start: 1000, end: 9000 },
      { path: '/b.mp4', start: 2000, end: 3000 },
      { path: '/c-clean.mp4', start: 1100, end: 9000, kind: 'clean' },
    ]);
  });

  it('never ends a piece before it started, and leaves a closed set alone', () => {
    expect(recoverOpenPieces([{ path: '/a.mp4', start: 5000 }], 4000)).toEqual([{ path: '/a.mp4', start: 5000, end: 5000 }]);
    const closed = [{ path: '/b.mp4', start: 2000, end: 3000 }];
    expect(recoverOpenPieces(closed, 9000)).toEqual(closed);
    expect(recoverOpenPieces(undefined, 9000)).toBeUndefined();
  });

  it('a recovered finished match is no longer blocked from deleting its videos', () => {
    const m: VideoCarrier = {
      setup: { id: 'r', title: 'Recovered' },
      events: [{}],
      startedAt: 5,
      recordings: recoverOpenPieces([{ path: '/a.mp4', start: 1000 }], 9000),
    };
    expect(hasOpenPiece(m)).toBe(false);
    expect(videosBlocked(m, true)).toBe(false);
  });
});

describe('formatBytes', () => {
  it('reads the way a person expects', () => {
    expect(formatBytes(0)).toBe('0 MB');
    expect(formatBytes(-5)).toBe('0 MB');
    expect(formatBytes(Number.NaN)).toBe('0 MB');
    expect(formatBytes(500)).toBe('500 B');
    expect(formatBytes(1024)).toBe('1 KB');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(850 * 1024 * 1024)).toBe('850 MB');
    expect(formatBytes(2.4 * 1024 * 1024 * 1024)).toBe('2.4 GB');
    expect(formatBytes(60 * 1024 * 1024 * 1024)).toBe('60 GB');
    expect(formatBytes(100 * 1024 * 1024)).toBe('100 MB');
  });
});

describe('app-owned paths', () => {
  it('normalises URIs to plain paths', () => {
    expect(plainPath(`file://${MOVIES}/match-1.mp4`)).toBe(`${MOVIES}/match-1.mp4`);
    expect(plainPath(`${MOVIES}/match-1.mp4`)).toBe(`${MOVIES}/match-1.mp4`);
    expect(plainPath('content://media/external/video/1')).toBe('');
    expect(plainPath('Movies/match-1.mp4')).toBe('');
  });

  it('accepts the app Movies folder, the internal files dir and given roots', () => {
    expect(isAppOwnedPath(`${MOVIES}/match-1.mp4`, PKG, [])).toBe(true);
    expect(isAppOwnedPath(`file://${MOVIES}/match-1-clean.mp4`, PKG, [])).toBe(true);
    expect(isAppOwnedPath(`/data/user/0/${PKG}/files/match-1.mp4`, PKG, [])).toBe(true);
    expect(isAppOwnedPath(`/data/data/${PKG}/files/match-1.mp4`, PKG, [])).toBe(true);
    const iosRoot = '/var/mobile/Containers/Data/Application/ABC-123/Documents';
    expect(isAppOwnedPath(`${iosRoot}/Movies/match-1.mp4`, PKG, [`file://${iosRoot}`])).toBe(true);
    // expo-file-system reports its directories with a trailing slash: the
    // prefix check must not demand a double slash (on iOS that made every
    // recording undeletable).
    expect(isAppOwnedPath(`${iosRoot}/Movies/match-1.mp4`, PKG, [`file://${iosRoot}/`])).toBe(true);
    expect(isAppOwnedPath(`${iosRoot}2/Movies/match-1.mp4`, PKG, [`file://${iosRoot}/`])).toBe(false);
  });

  it('refuses the gallery, other apps and traversal tricks', () => {
    expect(isAppOwnedPath('/storage/emulated/0/DCIM/Camera/VID_0001.mp4', PKG, [])).toBe(false);
    expect(isAppOwnedPath('/storage/emulated/0/Android/data/com.other.app/files/x.mp4', PKG, [])).toBe(false);
    expect(isAppOwnedPath(`${MOVIES}/../../DCIM/Camera/x.mp4`, PKG, [])).toBe(false);
    expect(isAppOwnedPath('content://media/external/video/1', PKG, [])).toBe(false);
    expect(isAppOwnedPath('', PKG, [])).toBe(false);
    // The document/cache root itself is a directory: deleting it would
    // wipe everything the app holds, so only paths strictly under it pass.
    const iosRoot = '/var/mobile/Containers/Data/Application/ABC-123/Documents';
    expect(isAppOwnedPath(iosRoot, PKG, [`file://${iosRoot}/`])).toBe(false);
    expect(isAppOwnedPath(`${iosRoot}/`, PKG, [`file://${iosRoot}/`])).toBe(false);
    // A lookalike Android/data/<package> folder nested in Downloads is
    // the user's folder, not the app-specific one at the volume root.
    expect(isAppOwnedPath(`/storage/emulated/0/Download/Android/data/${PKG}/x.mp4`, PKG, [])).toBe(false);
    // SD-card volumes and secondary Android users are still ours.
    expect(isAppOwnedPath(`/storage/1234-5678/Android/data/${PKG}/files/Movies/x.mp4`, PKG, [])).toBe(true);
    expect(isAppOwnedPath(`/data/user/10/${PKG}/files/x.mp4`, PKG, [])).toBe(true);
    expect(isAppOwnedPath(`${MOVIES}/match-1.mp4`, '', [])).toBe(false);
  });
});

describe('the playable recording', () => {
  const mixed: VideoCarrier = {
    setup: { id: 'm', title: 'M' },
    events: [],
    recordings: [
      { path: `${MOVIES}/m-2.mp4`, start: 5000, end: 9000 },
      { path: `${MOVIES}/m-1.mp4`, start: 0, end: 5000 },
      { path: `${MOVIES}/m-1-clean.mp4`, start: 0, end: 5000, kind: 'clean' },
      { path: `${MOVIES}/m-3.mp4`, start: 9000 }, // still being written
      { path: `${MOVIES}/m-0.mp4`, start: 0, end: 0 }, // never really ran
    ],
  };

  it('takes the closed ordinary pieces in recording order, never duplicating a legacy dual span', () => {
    expect(recordingPieces(mixed).map((r) => r.path)).toEqual([`${MOVIES}/m-1.mp4`, `${MOVIES}/m-2.mp4`]);
    expect(recordingPieces({ setup: { id: 'x', title: 'X' }, events: [] })).toEqual([]);
  });

  it('uses legacy clean pieces when they are all a match has', () => {
    const cleanOnly: VideoCarrier = {
      setup: { id: 'c', title: 'C' },
      events: [],
      recordings: [{ path: `${MOVIES}/m-1-clean.mp4`, start: 0, end: 5000, kind: 'clean' }],
    };
    expect(recordingPieces(cleanOnly).map((r) => r.path)).toEqual([`${MOVIES}/m-1-clean.mp4`]);
  });

  it('plans each piece whole, the way saveFullVideo joins them', () => {
    expect(fullVideoPlan(mixed)).toEqual([
      { path: `${MOVIES}/m-1.mp4`, segments: [[0, 5000]] },
      { path: `${MOVIES}/m-2.mp4`, segments: [[0, 4000]] },
    ]);
  });

  it('never duplicates an overlap a late-stamped piece claims over its successor', () => {
    // Piece 1 stamped closed at 90s after piece 2 (30–60s) had already
    // run: joining both whole duplicated 30–60s (or ran off piece 1's
    // real frames). The successor holds its span; piece 1 resumes after.
    const overlapped: VideoCarrier = {
      setup: { id: 'o', title: 'O' },
      events: [],
      recordings: [
        { path: `${MOVIES}/o-1.mp4`, start: 0, end: 90_000 },
        { path: `${MOVIES}/o-2.mp4`, start: 30_000, end: 60_000 },
        { path: `${MOVIES}/o-2.mp4`, start: 30_000, end: 60_000 },
      ],
    };
    expect(fullVideoPlan(overlapped)).toEqual([
      { path: `${MOVIES}/o-1.mp4`, segments: [[0, 30_000]] },
      { path: `${MOVIES}/o-2.mp4`, segments: [[0, 30_000]] },
      { path: `${MOVIES}/o-1.mp4`, segments: [[60_000, 90_000]] },
    ]);
  });

  it('stamps the piece set so a changed set never reuses an old join', () => {
    expect(piecesStamp(mixed)).toMatch(/^2-9000-[a-z0-9]+$/);
    expect(piecesStamp({ setup: { id: 'x', title: 'X' }, events: [] })).toMatch(/^0-0-[a-z0-9]+$/);
    const grown: VideoCarrier = { ...mixed, recordings: [...(mixed.recordings ?? []), { path: `${MOVIES}/m-3.mp4`, start: 9000, end: 12000 }] };
    expect(piecesStamp(grown)).toMatch(/^3-12000-[a-z0-9]+$/);
    // Same count and same final end, different pieces (one forgotten, one
    // added): the stamp must still differ, or the old join is reused.
    const swapped: VideoCarrier = {
      ...mixed,
      recordings: [
        { path: `${MOVIES}/other-1.mp4`, start: 0, end: 5000 },
        { path: `${MOVIES}/m-2.mp4`, start: 5000, end: 9000 },
      ],
    };
    expect(piecesStamp(swapped)).not.toBe(piecesStamp(mixed));
    expect(joinedVideoStamp(joinedVideoName('m', piecesStamp(mixed)), 'm')).toEqual([2, 9000]);
  });

  it('names joined videos so a match’s own files can be swept by name', () => {
    expect(joinedVideoName('m', '2-9000')).toBe('cwm-full-m-2-9000.mp4');
    expect(isJoinedVideoFor('cwm-full-m-2-9000.mp4', 'm')).toBe(true);
    expect(isJoinedVideoFor('cwm-full-m-9-1.mp4', 'm')).toBe(true); // any stamp of this match
    expect(isJoinedVideoFor('cwm-full-m2-2-9000.mp4', 'm')).toBe(false);
    expect(isJoinedVideoFor('match-1.mp4', 'm')).toBe(false);
    // Stamps compare so the stale sweep never deletes a newer join.
    expect(joinedVideoStamp('cwm-full-m-2-9000.mp4', 'm')).toEqual([2, 9000]);
    expect(joinedVideoStamp('cwm-full-m2-2-9000.mp4', 'm')).toBeNull();
    expect(joinedVideoStamp('cwm-full-m-x-y.mp4', 'm')).toBeNull();
    // Working files carry the stamp plus -part<attempt>-<when>: they
    // parse, so the stale sweep can take old partial/timed-out joins.
    expect(joinedVideoStamp('cwm-full-m-2-9000-abc-part1-123.mp4', 'm')).toEqual([2, 9000]);
    expect(joinedVideoStampKey('cwm-full-m-2-9000-abc-part1-123.mp4', 'm')).toBe('2-9000-abc');
    expect(joinedVideoStampKey('cwm-full-m-2-9000-abc.mp4', 'm')).toBe('2-9000-abc');
    expect(joinedVideoStampKey('cwm-full-m-x-y.mp4', 'm')).toBeNull();
  });

  it('pass 21B: finishing pieces are latest-start/latest-end, not plan order', () => {
    // Predecessor stamped closed after its successor ended resumes at
    // the plan's end; the successor is the piece still finishing.
    const recordings = [
      { path: '/a.mp4', start: 0, end: 90_000 },
      { path: '/b.mp4', start: 30_000, end: 60_000 },
      { path: '/old.mp4', start: -90_000, end: -60_000 },
      { path: '/open.mp4', start: 95_000 },
    ];
    expect(finishingPiecePaths(recordings, ['/a.mp4', '/b.mp4', '/a.mp4']).sort()).toEqual(['/a.mp4', '/b.mp4']);
    expect(finishingPiecePaths(recordings, ['/b.mp4'])).toEqual(['/b.mp4']);
    expect(finishingPiecePaths(recordings, ['/open.mp4'])).toEqual([]);
    expect(finishingPiecePaths(recordings, [])).toEqual([]);
  });

  it('belongs to the day it started, else the day it was made', () => {
    expect(matchDay({ setup: { id: 'a', title: 'A' }, events: [], startedAt: 100, createdAt: 50 })).toBe(100);
    expect(matchDay({ setup: { id: 'a', title: 'A' }, events: [], createdAt: 50 })).toBe(50);
    expect(matchDay({ setup: { id: 'a', title: 'A' }, events: [] })).toBe(0);
  });

  it('ranks every match when no limit is given', () => {
    const sizes = new Map([
      ['/x/1.mp4', 900],
      ['/x/2.mp4', 5000],
      ['/x/3.mp4', 100],
    ]);
    const a = carrier('a', 'A', ['/x/1.mp4']);
    const b = carrier('b', 'B', ['/x/2.mp4']);
    const cc = carrier('c', 'C', ['/x/3.mp4']);
    expect(rankVideoMatches([a, b, cc], sizes, new Map()).map((r) => r.match.setup.id)).toEqual(['b', 'a', 'c']);
  });
});
