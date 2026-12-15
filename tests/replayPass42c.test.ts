/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Pass 42C (JS UI): fresh permutations past 41C — refusal/stale-state
 * neighbours of the wicket-sheet fix, and shift inputs 41C's keys missed.
 *
 * REFUSED SEND, continued: send() cleared the Redo offer before the
 * await, so a refused ball lost it though the undone ball was still
 * the last event; and its pre-await bounce stamp silently ate the
 * deliberate retry after a fast refusal (nothing landed, no surface
 * swapped). The offer clears on landing; a problem un-stamps.
 *
 * STALE ARMED STATE across a remote event: the Redo bar outlived a
 * remote ball/undo (re-recording the undone ball on top of the remote
 * one), and a measured speed stayed armed through a remote ball to
 * attach to the following delivery. Both clear when the event/ball
 * count moves from the armed point. PickOpeners' picks outlived a
 * remote end-innings (first-innings openers armed for the second),
 * PickOne's On-strike choice outlived a remote wicket (picker stays
 * mounted, needs stays 'batter'), and the wicket sheet's choices
 * outlived a crease-pair swap. The edit-ball sheet held an index: a
 * remote undo/edit slid a different ball into it and Save/Delete
 * rewrote that ball. All reset/refuse visibly, choices kept on refusal.
 *
 * REMOVE→CONNECT same-spot swap: disconnect is a fast local delete,
 * so Remove flipped to Connect in the same spot with the busy claim
 * already released — a double tap opened OAuth. LiveSetup and
 * AccountsCard refuse Connect for 1 s after a remove lands.
 *
 * INSTANT-DELETE, continued: poll option ✕ slid the next typed
 * option's ✕ into the spot (41C voice/team shape). Teams/new move
 * removed a player without the remove stamp or edit-index adjustment
 * (Save Player renamed whoever slid in), and its panel outlived a
 * remove/rename of the moving player (ghost resurrection in target).
 *
 * SHIFT KEYS, continued: BroadcastControls' layoutKey missed the
 * connection-line wrap, ad-name wraps and the camera-feed line;
 * the camera graphics sheet missed the poll-position row, ad names
 * and poll-hidden; the camera settings sheet had no absorbKey at
 * all while rows insert/remove under it (Camera 2, WiFi, watch
 * links, voice, streaming).
 *
 * Dispositioned, no change: hardware-back bypassing busy locks —
 * no BackHandler/usePreventRemove exists anywhere; a per-screen
 * preventRemove sweep risks trapping the user when a busy state
 * outlives its async or blocking the programmatic back after a
 * save, and needs device proof, so it stays flagged, not half-built.
 * Follow/Unfollow and graphic toggles flipping back (the control
 * working); wizard Next→Create 1 s claim (32C's deliberate trade —
 * same footer spot, indistinguishable from the double tap).
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');

describe('pass 42C JS UI', () => {
  it('a refused send keeps the Redo offer and lets the retry land', () => {
    const panel = read('src/scoring/ScoringPanel.tsx');
    const send = panel.slice(panel.indexOf('const send = async'), panel.indexOf('const undoOnce'));
    expect(send).toContain('lastBallAt.current = Date.now() - 400;');
    // The offer clears only after the problem check, never before the await.
    expect(send.indexOf('setUndone(null)')).toBeGreaterThan(send.indexOf('if (problem)'));
    expect(send).not.toContain('lastBallAt.current = now;\n    setUndone(null);');
  });

  it('Redo and measured speed clear when a remote event moves the count', () => {
    const panel = read('src/scoring/ScoringPanel.tsx');
    expect(panel).toContain('const undoneAtLength = useRef(-1);');
    expect(panel).toContain('match.events.length !== undoneAtLength.current');
    expect(panel).toContain('undoneAtLength.current = match.events.length - 1;');
    expect(panel).toContain('const speedAtBalls = useRef(-1);');
    expect(panel).toContain('ballCount !== speedAtBalls.current');
    // 43C superseded: onMeasured also records the innings (speed dies with it).
    expect(panel).toContain('speedAtBalls.current = ballCount; speedAtInnings.current = state.innings.length; setPendingSpeed(v);');
  });

  it('picker and sheet choices do not outlive the pair/innings they were made for', () => {
    const panel = read('src/scoring/ScoringPanel.tsx');
    expect(panel).toContain("key={`${inn.order.length}-${inn.striker ?? ''}-${inn.nonStriker ?? ''}`}");
    const wicket = panel.slice(panel.indexOf('function WicketSheet'));
    expect(wicket).toContain('const crease = `${inn.striker ?? \'\'}|${inn.nonStriker ?? \'\'}`;');
    expect(wicket).toContain('open && prevCrease !== crease');
    const openers = panel.slice(panel.indexOf('function PickOpeners'));
    expect(openers).toContain('const inningsKey = `${state.innings.length}|${inn.batting}`;');
    expect(openers).toContain("setStriker('');\n    setNonStriker('');\n    setBowler('');");
  });

  it('the edit-ball sheet refuses when its index slid to another ball', () => {
    const edit = read('src/app/edit/[id].tsx');
    expect(edit).toContain('JSON.stringify(match.events[editing.index]) !== JSON.stringify(editing.ev)');
    expect(edit).toContain("return 'This ball changed on another phone — close and open it again.';");
  });

  it('Remove cannot flip into Connect under the double tap', () => {
    const setup = read('src/camera/LiveSetup.tsx');
    expect(setup).toContain('Date.now() - removedAt.current.yt < 1000');
    expect(setup).toContain('Date.now() - removedAt.current.fb < 1000');
    expect(setup).toContain('removedAt.current.yt = Date.now();');
    expect(setup).toContain('removedAt.current.fb = Date.now();');
    const card = read('src/team/AccountsCard.tsx');
    expect(card).toContain('if (!removing && Date.now() - removedAt.current[which] < 1000) return;');
    expect(card).toContain('if (removing) removedAt.current[which] = Date.now();');
    expect(card.match(/, true\)\)\}/g)).toHaveLength(2);
  });

  it('poll option remove stamps against the shifted-up option', () => {
    const poll = read('src/live/PollControls.tsx');
    expect(poll).toContain('const lastOptionRemoveAt = useRef(0);');
    expect(poll).toContain('if (Date.now() - lastOptionRemoveAt.current < 400) return; lastOptionRemoveAt.current = Date.now(); setOptions(options.filter');
  });

  it('team move shares the remove stamp and keeps edit/move state honest', () => {
    const teams = read('src/app/teams/new.tsx');
    expect(teams).toContain('if (moving === gone) setMoving(null);');
    expect(teams).toContain('if (moving === old) setMoving(n);');
    const move = teams.slice(teams.indexOf('const idx = players.indexOf(moving);'));
    expect(teams.indexOf('lastRemoveAt.current = Date.now();\n                  const idx')).toBeGreaterThan(-1);
    expect(move).toContain('else if (idx < editing) setEditing(editing - 1);');
  });

  it('shift keys carry connection, ad names, feed, poll spot and settings rows', () => {
    const bc = read('src/team/BroadcastControls.tsx');
    const key = bc.slice(bc.indexOf('const layoutKey'), bc.indexOf('useEffect(() => { shiftedAt.current'));
    expect(key).toContain('a.name');
    expect(key).toContain("status ?? (connected ? 'on' : 'off')");
    expect(key).toContain("feed ?? ''");
    const cam = read('src/camera/CameraStudio.tsx');
    expect(cam).toContain("adsState.ads.map((a) => `${a.id}:${a.kind}:${a.name}`)");
    expect(cam).toContain("adsState.pollSpot ? 'spot' : ''");
    expect(cam).toContain('title="Live settings" onClose={() => setSettings(false)} absorbKey=');
    const settings = cam.slice(cam.indexOf('title="Live settings"'));
    expect(settings).toContain('hasSecondCamera');
    expect(settings).toContain('voice.on');
  });
});
