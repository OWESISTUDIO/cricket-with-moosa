/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { replayGate, replayPromptVisible } from '../src/engine/replayReliability';
import { mergeCameraControl, readCameraControl } from '../src/team/protocol';

/**
 * Replay entry points (owner camera, auto prompt, joining scorer, owner
 * panel, break highlights): every tap either plays or says why — never
 * silence. The UI halves are pinned by source, the gate by unit tests.
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
const studio = read('src/camera/CameraStudio.tsx');
const split = read('src/camera/ScoringSplit.tsx');
const host = read('src/team/host.ts');
const panel = read('src/team/OwnerLivePanel.tsx');
const controls = read('src/team/BroadcastControls.tsx');

describe('one replay gate for every entry point', () => {
  it('a joined camera does not need its own Pro — the owner paid', () => {
    expect(replayGate({ remote: true, proActive: false, recordOn: true })).toBe('ok');
    expect(replayPromptVisible({ suggest: true, recording: true, remote: true, proActive: false, recordOn: true })).toBe(true);
  });

  it("the owner's Instant-replay setting decides on a joined camera too", () => {
    expect(replayGate({ remote: true, proActive: true, recordOn: false })).toBe('record-off');
    expect(replayPromptVisible({ suggest: true, recording: true, remote: true, proActive: true, recordOn: false })).toBe(false);
  });

  it("the owner's own camera still needs Pro and Instant replay on", () => {
    expect(replayGate({ remote: false, proActive: false, recordOn: true })).toBe('pro');
    expect(replayGate({ remote: false, proActive: true, recordOn: false })).toBe('record-off');
    expect(replayGate({ remote: false, proActive: true, recordOn: true })).toBe('ok');
    expect(replayPromptVisible({ suggest: true, recording: false, remote: false, proActive: true, recordOn: true })).toBe(false);
  });

  it("the owner's record setting rides the cam order, scorer cannot set it", () => {
    const next = mergeCameraControl(undefined, { record: false }, 100);
    expect(next.record).toBe(false);
    expect(readCameraControl({ record: false }, 100)).toBeNull();
    expect(host).toContain('record: plan.record ?? true');
    expect(panel).toContain('sendCameraControl(matchId, { record: pl.record ?? true })');
    expect(studio).toContain('remote.cam?.record === true');
  });
});

describe('no silent replay taps', () => {
  it('camera screen explains Instant-replay-off instead of swallowing the tap', () => {
    expect(studio).toContain("gate === 'record-off'");
    expect(studio).toContain('Instant replay off hai');
    expect(studio).not.toContain('no prompt, no error');
  });

  it('owner panel refuses plainly when no camera is connected / replay is off', () => {
    expect(panel).toContain('Camera phone connected nahi hai');
    expect(panel).toContain('Instant replay off hai');
  });

  it('joining scorer gets a plain refusal, not a relayed ack into the void', () => {
    expect(host).toContain("cam.role === 'main' && !cam.local");
    expect(host).toContain('Camera phone connected nahi hai — wahan Live camera kholen, phir Replay dabayen.');
    expect(host).toContain('plan.record === false');
  });

  it('the Replay tile confirms the tap was sent', () => {
    expect(controls).toContain('Replay camera ko bhej diya ✓');
  });

  it('Camera 2 never receives a replay order to play over its feed', () => {
    expect(host).toContain('replayAt: undefined,\n        replayStopAt: undefined,');
  });
});

describe('landscape scoring split can trigger and see replay', () => {
  it('the split header carries a Replay / Skip chip', () => {
    expect(split).toContain("replayState === 'playing' ? 'Skip replay'");
    // Always passed, never recording-gated: off/no-Pro/Camera-2 taps explain.
    // 38B disposition: stale pin — Skip is tapStopReplay since 36C/37C
    // (same stop, plus the shared double-tap stamp both directions).
    expect(studio).toContain("onReplay={replayState ? tapStopReplay : tapReplay}");
  });

  it('the prompt/preparing/error stack stays visible over the split video pane', () => {
    expect(studio).toContain('right: splitOpen ? W * 0.46 + 10');
    expect(studio).toContain('replayPromptVisible({ suggest, recording, remote: !!remote, proActive: pro.active, recordOn })');
  });
});

describe('break highlights on a remote camera', () => {
  it('cuts from locally tracked pieces/times when the match is not in the store', () => {
    expect(studio).toContain('const recordings = m?.recordings ?? localPieces.current;');
    expect(studio).toContain('const times = m?.times ?? localEventTimes.current;');
    expect(studio).not.toContain('if (!m) return;\n          // The finished innings');
  });
});

describe('pass 5-6: every surface, no duplicate or silent taps', () => {
  const remote = read('src/team/RemoteDesk.tsx');
  it('camera Replay tool always exists and becomes Skip while playing', () => {
    expect(studio).toContain("label={replayState === 'playing' ? 'Skip replay'");
    expect(studio).not.toContain('recording ? <Tool icon="play-back" label="Replay"');
  });
  it('portrait scoring sheet and graphics sheet carry replay too', () => {
    expect(studio).toContain('Same Replay chip as the landscape split');
    expect(studio).toContain("label={replayState === 'playing' ? 'Skip replay'");
    // 38B disposition: stale pin — the Hide tile marks the back claim
    // first now; it still closes the sheet and stops, never queues.
    expect(studio).toContain('<GraphicTile label="Hide replay" active={false} onPress={() => { markBack(); setGraphicsOpen(false); stopReplay(); }} />');
  });
  it('Camera 2 ask explains instead of vanishing into the feed view', () => {
    expect(studio).toContain('secondCameraPhone');
    expect(studio).toContain('replay Camera 1 (main camera) par chalta hai');
  });
  it('duplicate taps while preparing / double tile taps send one order', () => {
    expect(studio).toContain("if (replayState === 'preparing' && !queue) return;");
    expect(controls).toContain('now - lastReplayTap.current < 1500');
    expect(controls).toContain('now - lastHideTap.current < 1500');
    expect(controls).toContain('dispatchSeq');
  });
  it('prompt dismiss X cannot also fire the replay (no nested pressable)', () => {
    expect(studio).toContain('accessibilityLabel="Dismiss replay prompt"');
    expect(studio).toContain('Sibling pressables, never nested');
  });
  it('owner panel gates plan-loading, Pro and Hide-while-disconnected', () => {
    expect(panel).toContain('Live settings load ho rahi hain');
    expect(panel).toContain('Replay Pro se chalta hai');
    expect(panel).toContain('(patch.replayAt || patch.replayStopAt) && !replayConnected');
  });
  it('remote scorer send failure settles as a shown problem', () => {
    expect(remote).toContain('Control failed. Tap again.');
  });
});

describe('pass 11C: prompt life, queued remote asks, timed graphics', () => {
  it('the Show-replay prompt timer cannot be cancelled by an unrelated effect re-run', () => {
    // The moment effect re-runs on every state change; its old cleanup
    // cancelled the 12 s timer and stranded suggest=true on screen.
    expect(studio).toContain('suggestTimer.current = setTimeout');
    expect(studio).not.toContain('const t = setTimeout(() => setSuggest(false), 12_000)');
    expect(studio).toContain('const clearSuggest = () => {');
  });
  it('an acked remote/owner replay queues behind a preparing replay instead of dropping', () => {
    expect(studio).toContain('if (localControl.replayBall != null) askReplayBall(localControl.replayBall, true);'); // issue 34, still queued
    expect(studio).toContain('else askReplay(true);');
    // Local taps never queue (and never pass their press event as the flag).
    expect(studio).toContain('const tapReplay = () => askReplay();');
  });
  it('a timed graphic pauses behind a replay instead of expiring unseen', () => {
    expect(studio).toContain('graphicPaused.current = { id: graphic, remainingMs:');
    expect(studio).toContain("showGraphic(cam.graphic === 'scorecard' ? 'card'");
    expect(studio).not.toContain('setGraphic(cam.graphic');
  });
  it('the break-reel slate timer cannot fire into a manual replay', () => {
    expect(studio).toContain('if (replayState && !cyc.playing && cyc.timer)');
  });
  it('the ads refresh cannot wipe a replay refusal, and a refused tap frees its guard', () => {
    expect(controls).toContain('const [catalogError, setCatalogError]');
    expect(controls).toContain('if (lastReplayTap.current === now) lastReplayTap.current = 0;');
    expect(controls).toContain('if (lastHideTap.current === now) lastHideTap.current = 0;');
  });
});

describe('pass 12C: optimistic preparing, stale acks, presence feedback', () => {
  it('a fast second Replay tap cannot queue the same moment twice', () => {
    // Preparing feedback is optimistic from idle; the native event used
    // to be the first sign, and a tap in that gap queued a duplicate.
    expect(studio).toContain("if (!replayState) setReplayState('preparing');");
    expect(studio).toContain("setReplayState((prev) => prev ?? 'preparing');");
  });
  it('re-showing the same graphic timed behind a replay still pauses it', () => {
    expect(studio).toContain('graphicPaused.current = { id: g, remainingMs: seconds * 1000 };');
  });
  it('a camera restart cannot strand replayState / the break cycle', () => {
    expect(studio).toContain('setReplayState(null);\n    breakHl.current.playing = false;');
  });
  it('a playing replay does not sit under a stale failure banner, and a dead reel stops cycling', () => {
    expect(studio).toContain("prev?.startsWith('Replay did not play') ? null : prev");
    expect(studio).toContain('if (cyc.dead) return;');
    expect(studio).toContain('breakHl.current.dead = true');
  });
  it('only the newest order per control may revert or report', () => {
    expect(controls).toContain("? 'replay' : (Object.keys(control)[0] ?? '')");
    expect(controls).toContain('const stale = () => seq !== dispatchSeq.current.get(key);');
  });
  it('Replay/Hide stay guarded until the ack settles, not just 1.5 s', () => {
    expect(controls).toContain('if (replayInFlight.current || now - lastReplayTap.current < 1500) return;');
    expect(controls).toContain('if (hideInFlight.current || now - lastHideTap.current < 1500) return;');
    expect(controls).toContain('onSettled?.();');
  });
  it('the sent confirmation is not suppressed by an ads-catalog error', () => {
    expect(controls).toContain('{replayNote ? <Text');
    expect(controls).not.toContain('!error && !catalogError && replayNote');
  });
  it('owner panel header/cameras show fresh camera presence, not any helper', () => {
    expect(panel).toContain('connected={replayConnected}');
    expect(panel).toContain('cameras={knownCameras}');
    expect(panel).not.toContain('connected={connected}');
  });
});

describe('pass 13C: sheet skip, undo/edit moment, cross-control feedback', () => {
  it('graphics-sheet Replay tile is Skip while playing, never a queued duplicate', () => {
    // 38B disposition: stale pin — Skip routes through tapStopReplay
    // (36C/37C stamp), never a queued duplicate ask.
    expect(studio).toContain("if (replayState === 'playing') tapStopReplay(); else askReplay();");
    expect(studio).not.toContain('<GraphicTile label="Replay" active={!!replayState} onPress={() => { setGraphicsOpen(false); askReplay(); }} />');
  });
  it('undoing a later ball keeps the moment; undoing/editing the moment ball clears or re-derives it', () => {
    expect(studio).toContain('count < lastMoment.current.count');
    expect(studio).toContain('lastMoment.current.eventIndex + 1');
    expect(studio).toContain('lastMoment.current = { at: momentAt || Date.now(), count: momentCount, eventIndex, label: c.label,');
    expect(studio).not.toContain('if (count < seen.current) {\n      lastMoment.current = null;');
  });
  it('another control cannot clear a replay refusal or its confirmation', () => {
    expect(controls).toContain('setError((prev) => (prev?.key === key ? null : prev));');
    expect(controls).toContain("if (key === 'replay') setReplayNote(null);");
    expect(controls).toContain('setError({ text: problem, key });');
  });
  it('a stale remote ack cannot overwrite the newest control status', () => {
    const remote = read('src/team/RemoteDesk.tsx');
    expect(remote).toContain('pending.current.set(key,item);');
    expect(remote).toContain('if (problem && pending.current.get(key) === item)');
  });
});

describe('pass 14C: break-reel scheduling, coalesced balls, gone files', () => {
  const highlights = read('src/scoring/VideoHighlights.tsx');
  it('a finished break-reel cut re-runs the cycle so the reel is scheduled', () => {
    // The async cut landing changed no effect dependency: the slate sat
    // for the whole break and the reel never played.
    expect(studio).toContain('The cut landing changes no effect dependency');
    expect(studio).toContain('setTimeout(() => setBreakRetryTick((t) => t + 1), 0);\n        } catch {'); // 37B: deferred past the busy-clearing finally
    expect(studio).toContain('if (cyc.timer !== timer) return;');
  });
  it('a six coalesced with the next ball still becomes the moment', () => {
    expect(studio).toContain('const fresh = ballEvents.slice(-jump);');
    expect(studio).toContain('momentCount = count - (fresh.length - 1 - k);');
    // Kept even with Instant replay off / on Camera 2; the prompt gate hides it.
    expect(studio).not.toContain('if (c && recordOn && !secondCameraPhone)');
  });
  it('editing the moment ball after later balls re-derives or clears it', () => {
    expect(studio).toContain('else if (lastMoment.current && (!forward || changed.includes(lastMoment.current.eventIndex))) {');
    expect(studio).not.toContain('count === lastMoment.current.count');
  });
  it('gone recording files hide the per-moment Clip buttons too', () => {
    expect(highlights).toContain('recorded(m, recordings) && !clipGone');
    expect(highlights).toContain("'File missing'");
  });
});

describe('pass 15C: superseded orders, edited moments, stale break reel, gone files', () => {
  const highlights = read('src/scoring/VideoHighlights.tsx');
  const playerVideos = read('src/scoring/PlayerVideos.tsx');
  const videos = read('src/app/videos.tsx');
  it('Replay → Hide → Replay is not swallowed by the first ack wait', () => {
    // Each tile's in-flight guard only blocked its own tile, so a
    // superseding order left the other tile dead until its ack settled.
    expect(controls).toContain('hideInFlight.current = 0;\n    lastHideTap.current = 0;'); // issue 34: shared sendReplay helper
    expect(controls).toContain('replayInFlight.current = 0;\n        lastReplayTap.current = 0;');
  });
  it('a refused sponsor-ad pick restores the break-slate row too', () => {
    expect(controls).toContain('setAdPick(adPick);');
    expect(controls).toContain('setBreakSlate(prevSlate);');
  });
  it('edit-ball creating a moment makes it the replay moment at its original time', () => {
    expect(studio).toContain('const prevBallSig = useRef<string[]>([]);');
    expect(studio).toContain('Edit-ball can CREATE a moment');
    expect(studio).toContain('const at = match.times?.[idx] || localEventTimes.current[idx] || 0;');
  });
  it('a camera joining mid-innings does not stamp past balls with the open time', () => {
    expect(studio).toContain('const stamp = localTimesSeeded.current ? Date.now() : 0;');
    expect(studio).not.toContain('while (times.length < match.events.length) times.push(Date.now());');
  });
  it('a break-reel cut landing after its break is discarded, not played at the next', () => {
    expect(studio).toContain('const cutKey = key;');
    // Pass 31B adds the unmounted-screen discard to the same gate.
    expect(studio).toContain('if (cyc.key === cutKey && !cyc.gone) {');
    expect(studio).not.toContain('cyc.file = await makeHighlightsReliable(');
  });
  it('a partial/stale break reel is re-cut when the plan changes', () => {
    expect(studio).toContain('JSON.stringify(breakPlan().plan) !== cyc.planKey');
    expect(studio).toContain('cyc.planKey = JSON.stringify(plan);');
  });
  it('one gone recording file hides only its own moments, not every clip', () => {
    expect(highlights).toContain('const [gonePaths, setGonePaths]');
    expect(highlights).toContain('const clipGone = momentFileGone(m);');
    expect(highlights).not.toContain('setFilesGone(true)');
    // The reel pick also skips moments whose file is gone.
    expect(highlights).toContain('!momentFileGone(m)');
  });
  it('no moments yet says so instead of blaming the recording', () => {
    expect(highlights).toContain('No 4s, 6s or wickets yet');
  });
  it('player videos side cannot switch mid-cut; share is never a silent dead button', () => {
    expect(playerVideos).toContain('onChange={(v) => { if (!busyRef.current) { setSide(v); setNote(null); } }}'); // 36B ref lock, 37B note clear
    expect(videos).toContain('Sharing is not available on this phone');
  });
});

describe('pass 16C: edit insert/remove alignment, gone player clips, slate revert', () => {
  const highlights = read('src/scoring/VideoHighlights.tsx');
  const playerVideos = read('src/scoring/PlayerVideos.tsx');
  it('edit scan only reads the diff changed region, never shifted balls', () => {
    // Inserting/removing the batter event shifts every later index;
    // index-by-index comparison resurrected an old moment with a prompt.
    expect(studio).toContain('const changed = prevSig.length ? changedEventIndices(prevSig, ballSig) : [];');
    expect(studio).toContain('const idx = changed[k] as number;');
    expect(studio).not.toContain('ballSig[idx] === prevSig[idx]');
  });
  it('the kept moment shifts with an insert/remove before it, and dies with its ball', () => {
    expect(studio).toContain('shiftedMomentIndex(prevSig, ballSig, lastMoment.current.eventIndex)');
  });
  it('an edited moment with no original time is not offered at the edit time', () => {
    expect(studio).toContain('if (!at) continue;');
    expect(studio).not.toContain('localEventTimes.current[idx] || Date.now()');
  });
  it('joined-camera stamps align by diff, not by length alone', () => {
    expect(studio).toContain('localEventTimes.current = alignEventTimes(prevStampSig.current, sig, localEventTimes.current, stamp);');
    expect(studio).not.toContain('while (times.length < match.events.length) times.push(stamp);');
  });
  it('a piece closing during the break re-runs the reel cycle', () => {
    expect(studio).toContain("if (breakCycleOn && (r.state === 'started' || r.state === 'stopped' || r.state === 'missing'))");
  });
  it('player videos hide gone clips and keep them out of the reel', () => {
    expect(playerVideos).toContain('const [gonePaths, setGonePaths]');
    expect(playerVideos).toContain('!clipFileGone(x)');
    expect(playerVideos).toContain("'File missing'");
  });
  it('a refused ad pick cannot clobber a newer break-slate toggle', () => {
    expect(controls).toContain("const slateSeq = dispatchSeq.current.get('breakSlate') ?? 0;");
    expect(controls).toContain("(dispatchSeq.current.get('breakSlate') ?? 0) === slateSeq");
  });
  it('a zero-length finished piece covers nothing anywhere', () => {
    // 50B disposition: stale pin — finite-stamp guards were inserted
    // into the same filter (45B/46B); the zero-length refusal itself
    // is unchanged and stronger. Unit-pinned in replayPass50b.
    expect(highlights).toContain('r.end != null && Number.isFinite(r.start) && Number.isFinite(r.end) && r.end > r.start && !!plainRecordingPath(r.path) && m.at >= r.start');
  });
});

describe('pass 17C: coalesced edit+ball, watchdog break cycle, double taps', () => {
  const highlights = read('src/scoring/VideoHighlights.tsx');
  const playerVideos = read('src/scoring/PlayerVideos.tsx');
  it('edit-created moment is found even when a new ball lands in the same snapshot', () => {
    expect(studio).toContain('if (prevSig.length && changed.length) {');
    expect(studio).not.toContain('if (!forward && prevSig.length) {');
    // A fresh moment superseding the edit-created one does not inherit
    // the edited ball's original time.
    expect(studio).toContain('if (eventIndex !== idx) momentAt = 0;');
  });
  it('the preparing watchdog clears the break reel playing flag', () => {
    expect(studio).toContain('if (breakHl.current.playing) {\n        breakHl.current.playing = false;\n        breakHl.current.fails += 1;');
  });
  it('the break-reel timer re-checks replay state at fire time', () => {
    expect(studio).toContain('if (replayStateRef.current) return;');
  });
  it('a fast local double tap queues the replay once', () => {
    expect(studio).toContain('if (!queue && Date.now() - lastLocalReplayAsk.current < 1000) return;');
    // 38B disposition: stale pin — 38C stamps queued (remote) asks too;
    // only the guard above stays local-only.
    expect(studio).not.toContain('if (!queue) lastLocalReplayAsk.current = Date.now();');
  });
  it('highlights cuts are guarded synchronously, not by busy state alone', () => {
    expect(highlights).toContain('if (busyRef.current) return;');
    expect(playerVideos).toContain('if (busyRef.current) return;');
  });
});

describe('pass 18C: double-tap stamps cover the refusal paths too', () => {
  it('the local replay stamp is set before the Pro/record-off gates', () => {
    // 38B disposition: stale pin — the ask stamp is unconditional since
    // 38C (queued asks stamp too), still before the gates.
    const stamp = studio.indexOf('lastLocalReplayAsk.current = Date.now();');
    expect(stamp).toBeGreaterThan(-1);
    expect(stamp).toBeLessThan(studio.indexOf("if (gate === 'pro')"));
    expect(stamp).toBeLessThan(studio.indexOf("if (gate === 'record-off')"));
    // 39C disposition: stale count — exactly five stamp sites now: the
    // ask stamp above, stopReplay's every-stop stamp (38C),
    // tapStopReplay's reverse-swap stamp (37C), the break-reel start
    // stamp and the long-prepare playing-flip stamp (39C), so neither
    // a Skip nor a Hide double tap can restart the replay it just
    // stopped. The ask success path still does not re-stamp.
    expect(studio.split('lastLocalReplayAsk.current = Date.now()')).toHaveLength(6);
    expect(studio).toContain('const tapStopReplay = () => {');
  });
  it('goLive is stamped before its Pro push', () => {
    // Pass 31B: the stamp moved into the module-level claimGoLiveTap
    // (tap time, not render — the purity lint's false positive), with
    // the same one-second window and stamp-before-gates order.
    const guard = studio.indexOf('if (!claimGoLiveTap(lastGoLiveTap)) return;');
    expect(guard).toBeGreaterThan(-1);
    expect(guard).toBeLessThan(studio.indexOf('async function goLive()') + 400);
    const claim = studio.slice(studio.indexOf('function claimGoLiveTap'), studio.indexOf('const RED'));
    expect(claim).toContain('if (now - last.current < 1000) return false;');
    expect(claim).toContain('last.current = now;');
  });
});
