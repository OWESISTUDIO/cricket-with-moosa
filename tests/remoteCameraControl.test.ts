/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  CamOrderGate,
  LatestReplayGate,
  cameraControlRoute,
  lockCameraAds,
  mergeCameraControl,
  openCameraAds,
  readCameraControl,
  teamKeys,
  type CamOrder,
} from '../src/team/protocol';
import { assignCamera, type CameraPresence } from '../src/team/cameraRoles';

/**
 * FAISAL: graphics and replay clicked on the remote scoring phone did not show
 * on the camera. The retained-order / ON AIR / profileNS fixes were already in;
 * the remaining breaks were in routing and order acceptance:
 *  1. "Score only" owner + separate camera phone: the host REJECTED a remote
 *     scorer's camera-control instead of relaying it to the camera.
 *  2. A slow Camera 2 order copy could overwrite the held Camera 1 order
 *     before the phone knew its camera id, losing the graphic/replay order.
 *  3. A control sent with no live order behind it carried placeholder
 *     live:false, which the camera read as "stop streaming".
 */
const order = (at: number, extra: Partial<CamOrder> = {}): CamOrder => ({
  urls: ['', ''],
  live: true,
  at,
  ...extra,
});

describe('remote scorer control routing', () => {
  it('relays to the joined camera phone when the owner only scores', () => {
    expect(cameraControlRoute('score', false)).toBe('relay');
    expect(cameraControlRoute('score', true)).toBe('relay');
  });

  it('applies locally only while the owner camera screen is open', () => {
    expect(cameraControlRoute('both', true)).toBe('local');
    expect(cameraControlRoute('both', false)).toBe('reject');
    expect(cameraControlRoute(undefined, true)).toBe('reject');
  });

  it('normalizes graphic and replay controls for the relay', () => {
    expect(readCameraControl({ graphic: 'card' }, 100)).toEqual({ graphic: 'card' });
    expect(readCameraControl({ graphic: 'profileNS' }, 100)).toEqual({ graphic: 'profileNS' });
    expect(readCameraControl({ replayAt: 1 }, 100)).toEqual({ replayAt: 100 });
    expect(readCameraControl({ replayStopAt: 1 }, 100)).toEqual({ replayStopAt: 100 });
  });
});

describe('camera order acceptance (two brokers, two cameras)', () => {
  it('a slow Camera 2 copy never overwrites the held Camera 1 order', () => {
    const gate = new CamOrderGate();
    // Published Camera 2 (at 10) then Camera 1 (at 11); the fast broker
    // delivers Camera 1 first, before this phone knows its camera id.
    expect(gate.accept(order(11, { forCamera: 'CAM-MAIN11', graphic: 'card' }))).toBeNull();
    expect(gate.accept(order(10, { forCamera: 'CAM-SECOND' }))).toBeNull();
    const released = gate.setCameraId('CAM-MAIN11');
    expect(released?.graphic).toBe('card');
    expect(released?.at).toBe(11);
  });

  it('holds the newest addressed order and releases it only to its camera', () => {
    const gate = new CamOrderGate();
    expect(gate.accept(order(10, { forCamera: 'CAM-SECOND' }))).toBeNull();
    expect(gate.accept(order(11, { forCamera: 'CAM-MAIN11', replayAt: 11 }))).toBeNull();
    expect(gate.setCameraId('CAM-MAIN11')?.replayAt).toBe(11);
  });

  it('ignores the other camera without swallowing a later order for this one', () => {
    const gate = new CamOrderGate();
    gate.setCameraId('CAM-MAIN11');
    expect(gate.accept(order(20, { forCamera: 'CAM-SECOND', graphic: 'card' }))).toBeNull();
    expect(gate.accept(order(19, { forCamera: 'CAM-MAIN11', graphic: 'summary' }))?.graphic).toBe('summary');
  });

  it('dedupes the second broker copy and drops stale orders', () => {
    const gate = new CamOrderGate();
    gate.setCameraId('CAM-MAIN11');
    expect(gate.accept(order(30, { forCamera: 'CAM-MAIN11', graphic: 'card' }))?.graphic).toBe('card');
    expect(gate.accept(order(30, { forCamera: 'CAM-MAIN11', graphic: 'card' }))).toBeNull();
    expect(gate.accept(order(29, { forCamera: 'CAM-MAIN11', graphic: 'summary' }))).toBeNull();
  });

  it('a next-cycle Camera 2 order does not overwrite the held Camera 1 order', () => {
    const gate = new CamOrderGate();
    // Camera 1's order (at 11) is held before the id is known; Camera 2's
    // order from the NEXT publish cycle (at 13) is newer, and holding a
    // single pending order let it replace — and lose — Camera 1's replay.
    expect(gate.accept(order(11, { forCamera: 'CAM-MAIN11', replayAt: 11 }))).toBeNull();
    expect(gate.accept(order(13, { forCamera: 'CAM-SECOND' }))).toBeNull();
    expect(gate.setCameraId('CAM-MAIN11')?.replayAt).toBe(11);
    // The second camera's own held order is released to it, not the main.
    const gate2 = new CamOrderGate();
    gate2.accept(order(11, { forCamera: 'CAM-MAIN11', replayAt: 11 }));
    gate2.accept(order(13, { forCamera: 'CAM-SECOND', graphic: 'card' }));
    expect(gate2.setCameraId('CAM-SECOND')?.graphic).toBe('card');
    // An id that has not loaded yet must not drop held orders.
    const gate3 = new CamOrderGate();
    gate3.accept(order(11, { forCamera: 'CAM-MAIN11', replayAt: 11 }));
    expect(gate3.setCameraId(null)).toBeNull();
    expect(gate3.setCameraId('CAM-MAIN11')?.replayAt).toBe(11);
  });

  it('a plain order still lands while a newer addressed order is held', () => {
    const gate = new CamOrderGate();
    expect(gate.accept(order(40, { forCamera: 'CAM-MAIN11', graphic: 'card' }))).toBeNull();
    expect(gate.accept(order(39, { graphic: null }))?.at).toBe(39);
    expect(gate.setCameraId('CAM-MAIN11')?.graphic).toBe('card');
  });
});

describe('control merge', () => {
  it('with no live order behind it, a graphic/replay control is control-only', () => {
    const next = mergeCameraControl(undefined, { graphic: 'card' }, 100, true);
    expect(next.controlOnly).toBe(true);
    expect(next.graphic).toBe('card');
    const replay = mergeCameraControl(undefined, { replayAt: 100 }, 100);
    expect(replay.controlOnly).toBe(true);
    expect(replay.replayAt).toBe(100);
  });

  it('merging into a live order keeps its transport and state', () => {
    const prev = { urls: ['rtmp://a', ''] as [string, string], live: true, transportAt: 5, graphic: 'summary' };
    const next = mergeCameraControl(prev, { replayAt: 100 }, 100);
    expect(next.live).toBe(true);
    expect(next.urls).toEqual(['rtmp://a', '']);
    expect(next.transportAt).toBe(5);
    expect(next.graphic).toBe('summary');
    expect(next.controlOnly).toBeUndefined();
  });

  it('repeat replay taps inside one millisecond still advance the nonce', () => {
    // The camera dedupes replay show/hide by "newer than last seen":
    // a same-ms repeat carried the same nonce and silently vanished.
    const first = mergeCameraControl(undefined, { replayAt: 100 }, 100);
    const second = mergeCameraControl(first, { replayAt: 100 }, 100);
    expect(second.replayAt).toBe(101);
    const hide = mergeCameraControl(second, { replayStopAt: 100 }, 100);
    expect(hide.replayStopAt).toBe(102);
    const again = mergeCameraControl(hide, { replayAt: 100 }, 100);
    expect(again.replayAt).toBe(103);
  });

  it('an ad pick clears the break slate and vice versa', () => {
    const prev = { urls: ['', ''] as [string, string], live: true, breakSlate: true };
    expect(mergeCameraControl(prev, { adPick: { id: 'ad1', at: 100 } }, 100).breakSlate).toBe(false);
    const slated = mergeCameraControl(prev, { breakSlate: true }, 100);
    expect(slated.adPick?.id).toBeNull();
  });
});

describe('wiring (host/link/studio cannot be imported in tests)', () => {
  const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');

  it('the host relays a remote scorer control instead of rejecting it', () => {
    const host = read('src/team/host.ts');
    expect(host).toContain("cameraControlRoute(getMatch(id)?.team?.ownerRole, localCameras.has(id))");
    expect(host).toContain("if (route === 'relay')");
    expect(host).toContain('sendCameraControl(id, control);');
    // Camera 1's order is still published last (retained copy is the main one).
    expect(host).toContain("(a.role === 'main' ? 1 : 0) - (b.role === 'main' ? 1 : 0)");
  });

  it('a recreated helper learns the camera id at once', () => {
    const useHelper = read('src/team/useHelper.ts');
    expect(useHelper).toContain('h.setCameraId(cameraIdRef.current);');
  });

  it('the camera never treats a control-only order as a transport stop', () => {
    const studio = read('src/camera/CameraStudio.tsx');
    expect(studio).toContain('if (camOrder.controlOnly) return;');
  });

  it('the scorer panel reverts its optimistic ON AIR row on a refusal', () => {
    const panel = read('src/team/BroadcastControls.tsx');
    expect(panel).toContain('seconds ? { graphic: next, graphicSeconds: 10 } : { graphic: next }');
    expect(panel).toContain('() => setGraphic(graphic)');
    expect(panel).toContain('dispatch({ replayAt: now, ...(replayBall != null ? { replayBall } : {}) },'); // issue 34 shared send
  });
});


describe('replay remote/protocol review (passes 7-8)', () => {
  it('a joining scorer can never send the owner-only record toggle', () => {
    expect(readCameraControl({ record: false }, 100)).toBeNull();
    expect(readCameraControl({ graphic: 'card', record: false }, 100)).toEqual({ graphic: 'card' });
    expect(readCameraControl({ breakHighlights: true }, 100)).toEqual({ breakHighlights: true });
    expect(readCameraControl({ breakHighlights: false }, 100)).toEqual({ breakHighlights: false });
  });

  it('the camera catalog carries its broadcast switches to the scorer panel', () => {
    const keys = teamKeys('ABC123', 'SECRETSECRET'.slice(0, 10));
    const wire = lockCameraAds(keys, {
      ads: [{ id: 'ad1', name: 'Ad', kind: 'image' }],
      active: null,
      breakSlate: true,
      endOfOver: false,
      breakHighlights: true,
      tickerScores: false,
    }, new Uint8Array(24));
    expect(openCameraAds(keys, wire)).toEqual({
      ads: [{ id: 'ad1', name: 'Ad', kind: 'image' }],
      active: null,
      breakSlate: true,
      endOfOver: false,
      breakHighlights: true,
      tickerScores: false,
    });
    // An older camera that reports no switches still opens cleanly.
    const old = lockCameraAds(keys, { ads: [], active: null }, new Uint8Array(24));
    expect(openCameraAds(keys, old)).toEqual({ ads: [], active: null });
  });

  it('wiring: toggle propagation, camera presence, Camera 2 exclusion, retry supersede', () => {
    const read = (path: string) => readFileSync(join(__dirname, '..', path), 'utf8');
    const host = read('src/team/host.ts');
    // Settings toggle reaches joined cameras; announce self-heals it.
    expect(read('src/app/settings.tsx')).toContain('sendRecordSettingToCameras(patch.record)');
    expect(host).toContain('if (!presence.local) syncRecordSetting(id);');
    // Relay replay: owner Pro + fresh record setting + camera presence
    // that also works for a lone camera with no LAN announce.
    expect(host).toContain("why: 'Owner ke phone par Pro active nahi hai");
    expect(host).toContain('const cameraHeard = Date.now() - (cams.get(id)?.cameraSeenAt ?? 0) < 60_000;');
    // A stale replay nonce stops riding republished/retained orders.
    expect(host).toContain('Date.now() - replayNonce > 60_000');
    const studio = read('src/camera/CameraStudio.tsx');
    // Camera 2 never applies main-camera controls, and the replay dedup
    // survives a camera-screen remount.
    expect(studio).toContain("if (remote?.feederOnly || cam.feed?.role === 'second')");
    expect(studio).toContain('remoteReplaySeen.set(match.setup.id, replayAt);');
    expect(studio).toContain('const heartbeat = setInterval(() => void publish(), 20_000);');
    expect(studio).toContain('!secondCameraPhone && recordOn');
    // A newer Replay/Hide tap supersedes an older retry loop, and a new
    // join code drops the previous match's order.
    const helper = read('src/team/useHelper.ts');
    expect(helper).toContain('const gen = ++replayGen.current;');
    expect(helper).toContain('setCam(null);');
    // The scorer panel syncs its switches from the camera catalog.
    expect(read('src/team/BroadcastControls.tsx')).toContain('catalog.breakHighlights !== prev.breakHighlights');
    // Owner panel replay presence is the camera, not any helper.
    expect(read('src/team/OwnerLivePanel.tsx')).toContain('!replayConnected');
  });
});


describe('replay pass 11D: show/hide ordering on the owner', () => {
  it('a Hide begun during a Replay check supersedes that Replay', () => {
    const gate = new LatestReplayGate();
    const replay = gate.begin(); // Replay tap: async Pro/setting check starts
    const hide = gate.begin(); // Hide tap: applies at once
    expect(gate.isCurrent(replay)).toBe(false); // slow check must drop it
    expect(gate.isCurrent(hide)).toBe(true);
    const again = gate.begin(); // a fresh Replay after the Hide still lands
    expect(gate.isCurrent(again)).toBe(true);
    expect(gate.isCurrent(hide)).toBe(false);
  });

  it('wiring: host checks supersede before relaying/applying a replay', () => {
    const host = readFileSync(join(__dirname, '..', 'src/team/host.ts'), 'utf8');
    expect(host).toContain('const replaySeq = control.replayAt || control.replayStopAt ? replayGate.begin() : 0;');
    expect(host.match(/if \(replaySuperseded\(\)\) return \{ ok: true \};/g)).toHaveLength(2);
    // Owner-panel taps and transport orders supersede pending remote replays too.
    expect(host).toContain('if (patch.replayAt || patch.replayStopAt) replayGateFor(id).begin();');
  });
});

describe('replay pass 12D: camera roles, retained commands, transport race', () => {
  const cam = (id: string, role: 'main' | 'second', extra: Partial<CameraPresence> = {}): CameraPresence => ({
    id, role, ip: '192.168.1.20', port: 19876, seenAt: 1000, ...extra,
  });
  const announce = (id: string) => ({ id, ip: '192.168.1.21', port: 19876, seenAt: 2000 });

  it('Stream + score: a remote streamer re-announcing is demoted even when Camera 2 is taken', () => {
    // Score-only era: A streams, B feeds it. Owner switches to Stream + score
    // (owner phone films): A must become Camera 2 and receive the feeder
    // order that stops it streaming — the old code returned early and left
    // A recorded as Camera 1.
    const list = assignCamera([cam('A', 'main'), cam('B', 'second')], announce('A'), 'both', 2000);
    expect(list?.map((c) => [c.id, c.role])).toEqual([['A', 'second']]);
  });

  it('Stream + score: Camera 2 re-announcing demotes the remote streamer and is itself the spare', () => {
    const list = assignCamera([cam('A', 'main'), cam('B', 'second')], announce('B'), 'both', 2000);
    expect(list?.map((c) => [c.id, c.role])).toEqual([['A', 'second']]);
  });

  it('Stream + score: a joined phone is only ever Camera 2, and a third is a spare', () => {
    expect(assignCamera([], announce('A'), 'both', 2000)?.map((c) => c.role)).toEqual(['second']);
    const withLocal = [cam('L', 'main', { local: true }), cam('A', 'second')];
    expect(assignCamera(withLocal, announce('C'), 'both', 2000)).toBeNull();
    expect(assignCamera(withLocal, announce('A'), 'both', 2000)?.map((c) => [c.id, c.role]))
      .toEqual([['L', 'main'], ['A', 'second']]);
  });

  it('Score only: first camera streams, second feeds, third is a spare; owner phone takes Camera 1', () => {
    expect(assignCamera([], announce('A'), 'score', 2000)?.map((c) => c.role)).toEqual(['main']);
    expect(assignCamera([cam('A', 'main')], announce('B'), 'score', 2000)?.map((c) => [c.id, c.role]))
      .toEqual([['A', 'main'], ['B', 'second']]);
    expect(assignCamera([cam('A', 'main'), cam('B', 'second')], announce('C'), 'score', 2000)).toBeNull();
    const local = assignCamera([cam('A', 'main'), cam('B', 'second')],
      { id: 'L', ip: '192.168.1.10', port: 19876, seenAt: 2000, local: true }, 'both', 2000);
    expect(local?.map((c) => [c.id, c.role])).toEqual([['L', 'main'], ['A', 'second']]);
  });

  it('wiring: commands and acks are never retained; hello heartbeat never stops; transport is generation-gated', () => {
    const link = readFileSync(join(__dirname, '..', 'src/team/link.ts'), 'utf8');
    expect(link).toContain('c.publishOnce(this.t.cmd, wire)');
    expect(link).toContain('cl.publishOnce(this.t.ack, JSON.stringify(ack))');
    expect(link).not.toContain('.publish(this.t.cmd');
    expect(link).not.toContain('.publish(this.t.ack');
    const helper = readFileSync(join(__dirname, '..', 'src/team/useHelper.ts'), 'utf8');
    expect(helper).toContain('setOwnerHeard(a.ok);');
    expect(helper).toContain('a.ok ? 20_000 : 4000');
    const host = readFileSync(join(__dirname, '..', 'src/team/host.ts'), 'utf8');
    expect(host).toContain('const gen = beginTransport(id);');
    expect(host).toContain('if (stopping.has(id)) return;');
    // A superseded prepare ends its broadcast instead of ordering it live.
    expect(host).toContain('await Promise.allSettled(p.sessions.map((session) => session.end()));');
    const matches = readFileSync(join(__dirname, '..', 'src/store/matches.ts'), 'utf8');
    expect(matches).toContain("if (videosBlocked(m, !!stateOf(m).result)) return 'blocked';"); // issue 38 result type
  });
});
