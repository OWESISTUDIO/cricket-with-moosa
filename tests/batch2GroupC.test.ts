import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { graphicSlotsFor } from '../src/camera/graphicSlots';
import { paginateTicker, tickerCapacity } from '../src/camera/tickerPages';
import { replay } from '../src/engine/replay';
import { DEFAULT_RULES, type MatchEvent, type MatchSetup } from '../src/engine/types';
import {
  lockCam,
  lockCameraAds,
  mergeCameraControl,
  openCam,
  openCameraAds,
  readCameraControl,
  teamKeys,
} from '../src/team/protocol';

const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
const team = (prefix: string) => ({
  name: `Team ${prefix}`,
  short: prefix,
  players: Array.from({ length: 11 }, (_, i) => ({ id: `${prefix}${String(i + 1)}`, name: `${prefix} ${String(i + 1)}` })),
});
const setup = (): MatchSetup => ({ id: 'm1', title: 'Test', teams: [team('A'), team('B')], overs: 2, battingFirst: 0, rules: DEFAULT_RULES });
const open: MatchEvent = { type: 'openers', striker: 'A1', nonStriker: 'A2', bowler: 'B1' };
const live = replay(setup(), [open, { type: 'ball', runs: 1 }]);

describe('21 — long ticker text pages instead of truncating', () => {
  it('short text is one page, unchanged', () => {
    expect(paginateTicker('Live cricket match', tickerCapacity(1280))).toEqual(['Live cricket match']);
  });

  it('tournament scores all survive paging, in order, none cut', () => {
    const text = [
      'Welcome to the final',
      'CK 124/3 (14.2) v DD',
      'RR 98/7 (12.0) v MI',
      'KK 201/5 (20.0) v LQ',
      'QG 45/1 (5.3) v PZ',
      'IU 167/8 (19.4) v MS',
      'Contact 0300 1234567 for live streaming of your tournament matches',
    ].join('  •  ');
    for (const frame of [1280, 720]) {
      const capacity = tickerCapacity(frame);
      const pages = paginateTicker(text, capacity);
      expect(pages.length).toBeGreaterThan(1);
      for (const page of pages) expect(page.length).toBeLessThanOrEqual(capacity);
      // Every segment appears whole on some page — nothing is ellipsised away.
      for (const segment of text.split('  •  ')) {
        if (segment.length <= capacity) expect(pages.some((p) => p.includes(segment))).toBe(true);
      }
      expect(pages.join(' ')).toContain('IU 167/8 (19.4) v MS');
    }
  });

  it('a single over-long word is hard-split, never dropped', () => {
    const word = 'x'.repeat(95);
    const pages = paginateTicker(word, 40);
    expect(pages.join('')).toBe(word);
    for (const page of pages) expect(page.length).toBeLessThanOrEqual(40);
  });

  it('every ticker renderer pages or wraps — none truncates the patti', () => {
    const capture = read('src/camera/OverlayCapture.tsx');
    expect(capture).toContain('paginateTicker');
    // The web camera stream carries the ticker too (it passed none before).
    expect(read('src/camera/CameraStudio.web.tsx')).toContain('ticker={adsState.tickerOn');
    // The camera preview chip shows the same composed text (tournament
    // scores included) and wraps instead of cutting it with an ellipsis.
    const studio = read('src/camera/CameraStudio.tsx');
    expect(studio).toContain('adsState.tickerOn && tickerText ?');
    expect(studio).not.toContain('{adsState.tickerText.trim()}');
  });
});

describe('22 — Points table + 10-second graphic on every scoring surface', () => {
  it('the table is a fixed slot, dimmed outside a tournament, never vanishing', () => {
    const without = graphicSlotsFor(live);
    const withTable = graphicSlotsFor(live, { tableAvailable: true });
    expect(without.map((g) => g.slot)).toEqual(withTable.map((g) => g.slot));
    expect(without.at(-1)).toMatchObject({ slot: 'table', id: 'table', label: 'Points table', available: false });
    expect(withTable.at(-1)).toMatchObject({ slot: 'table', available: true });
  });

  it('a timed graphic order survives sanitising, merging and the cam order round trip', () => {
    expect(readCameraControl({ graphic: 'table', graphicSeconds: 10 }, 5)).toEqual({ graphic: 'table', graphicSeconds: 10 });
    // A plain show / hide after a timed one must not inherit its timer.
    const timed = mergeCameraControl(undefined, { graphic: 'table', graphicSeconds: 10 }, 100);
    expect(timed.graphicSeconds).toBe(10);
    expect(mergeCameraControl(timed, { graphic: 'card' }, 101).graphicSeconds).toBeUndefined();
    expect(mergeCameraControl(timed, { graphic: null }, 101).graphicSeconds).toBeUndefined();
    // An unrelated control keeps the timed graphic as it was.
    expect(mergeCameraControl(timed, { graphicSounds: true }, 101).graphicSeconds).toBe(10);
    // Junk seconds never reach the camera.
    expect(readCameraControl({ graphic: 'card', graphicSeconds: 9999 }, 5)?.graphicSeconds).toBeUndefined();
    expect(readCameraControl({ graphic: null, graphicSeconds: 10 }, 5)).toEqual({ graphic: null });
    const keys = teamKeys('ABC123', '0123456789');
    const delivered = openCam(keys, lockCam(keys, { ...timed, at: 100 }, new Uint8Array(24)));
    expect(delivered).toMatchObject({ graphic: 'table', graphicSeconds: 10 });
  });

  it('the camera reports points-table availability; an older camera simply omits it', () => {
    const keys = teamKeys('ABC123', '0123456789');
    const report = openCameraAds(keys, lockCameraAds(keys, { ads: [], active: null, pointsTable: true }, new Uint8Array(24)));
    expect(report?.pointsTable).toBe(true);
    const old = openCameraAds(keys, lockCameraAds(keys, { ads: [], active: null }, new Uint8Array(24)));
    expect(old?.pointsTable).toBeUndefined();
  });

  it('joining, owner and camera surfaces all offer the slot and the 10-second hold', () => {
    for (const file of ['src/team/BroadcastControls.tsx', 'src/team/RemoteDesk.tsx']) {
      const src = read(file);
      expect(src).toContain('onLongPress');
      expect(src).toContain('graphicSeconds: 10');
      expect(src).toContain('tableAvailable');
      expect(src).not.toContain('>ON AIR<');
    }
    const studio = read('src/camera/CameraStudio.tsx');
    // The camera sheet uses the shared slot, not its own appended copy.
    expect(studio).toContain('graphicSlotsFor(state, { tableAvailable: !!tableData })');
    expect(studio).not.toContain("slot: 'table'");
    // Remote timed orders reach showGraphic with their seconds.
    expect(studio).toContain('localControl.graphicSeconds');
    expect(studio).toContain('cam.graphicSeconds');
    expect(studio).toContain('pointsTable: !!tournament');
  });
});
