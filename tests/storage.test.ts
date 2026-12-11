import { describe, expect, it } from 'vitest';
import {
  allRecordingPaths,
  clearableMatches,
  formatBytes,
  fullVideoPlan,
  hasOpenPiece,
  isAppOwnedPath,
  isJoinedVideoFor,
  joinedVideoName,
  recordingPieces,
  matchDay,
  matchVideoBytes,
  piecesStamp,
  plainPath,
  rankVideoMatches,
  recordingPaths,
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
  });

  it('refuses the gallery, other apps and traversal tricks', () => {
    expect(isAppOwnedPath('/storage/emulated/0/DCIM/Camera/VID_0001.mp4', PKG, [])).toBe(false);
    expect(isAppOwnedPath('/storage/emulated/0/Android/data/com.other.app/files/x.mp4', PKG, [])).toBe(false);
    expect(isAppOwnedPath(`${MOVIES}/../../DCIM/Camera/x.mp4`, PKG, [])).toBe(false);
    expect(isAppOwnedPath('content://media/external/video/1', PKG, [])).toBe(false);
    expect(isAppOwnedPath('', PKG, [])).toBe(false);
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

  it('stamps the piece set so a changed set never reuses an old join', () => {
    expect(piecesStamp(mixed)).toBe('2-9000');
    expect(piecesStamp({ setup: { id: 'x', title: 'X' }, events: [] })).toBe('0-0');
    const grown: VideoCarrier = { ...mixed, recordings: [...(mixed.recordings ?? []), { path: `${MOVIES}/m-3.mp4`, start: 9000, end: 12000 }] };
    expect(piecesStamp(grown)).toBe('3-12000');
  });

  it('names joined videos so a match’s own files can be swept by name', () => {
    expect(joinedVideoName('m', '2-9000')).toBe('cwm-full-m-2-9000.mp4');
    expect(isJoinedVideoFor('cwm-full-m-2-9000.mp4', 'm')).toBe(true);
    expect(isJoinedVideoFor('cwm-full-m-9-1.mp4', 'm')).toBe(true); // any stamp of this match
    expect(isJoinedVideoFor('cwm-full-m2-2-9000.mp4', 'm')).toBe(false);
    expect(isJoinedVideoFor('match-1.mp4', 'm')).toBe(false);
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
