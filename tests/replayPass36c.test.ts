/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Pass 36C (JS UI): NEW fallthrough shapes past 35C's sweep.
 *
 * REVERSE scoring swap (the dangerous one): 35C guarded picker→pad and
 * sheet→pad, but a ball that ended an over/innings swapped the pad for
 * the batter/bowler picker (Super Over at a tie, Share at the break)
 * and the double tap's second tap picked that player / started the
 * super over / opened the share sheet. send()'s 400 ms bounce now
 * covers every event both directions (a Strike double tap cannot swap
 * twice; a bounce tap no longer clears the Redo offer), End innings
 * checks the same clock, and PickOpeners/ShareScoreButton absorb on
 * mount.
 *
 * OPENING absorb generalised: 35C gave the slide-in absorb to the
 * scoring sheet alone. Every other opening surface ate the opener's
 * second tap on its own options — CreateSheet Continue, team/date/
 * time/grounds pickers (generic BottomSheet), camera Graphics/Settings
 * sheets, match More/OBS/QR, TeamSheet roles, LiveSetup hosts,
 * ShareImages, colour picker, toss coin, video player, Adjust panel,
 * web relay ask, and worst, the camera Resume/Stop asks that appear
 * programmatically after a Go-live/Stop tap (second tap = Resume /
 * End match live) and the edit-ball sheet mounting over Delete this
 * ball. One shared OpenAbsorb (350 ms, mount-open included) now sits
 * on all of them.
 *
 * SAME-SPOT swap buttons: web Go live flips to Stop live at once
 * (double tap stopped the just-started live; native keeps Preparing
 * under its claim), camera Replay flips to Skip replay, poll start
 * swaps in Poll band karo, Record flips to Stop with its busy claim
 * released while recording. Shared/stamped claims now; a remote
 * scorer's replay Hide order stays unguarded. Camera Go live and web
 * live also absorb the Open-camera double tap on mount.
 *
 * MOUNT absorb: BroadcastControls mount under the "Also score" /
 * match-card double tap — dispatch (with optimistic revert + in-flight
 * free), camera angle and poll start/end ignore the first 400 ms.
 *
 * CLAIM RELEASED TOO EARLY: the Home/viewer update banners released
 * their busy ref synchronously after void Linking.openURL on the
 * no-checksum path, so a double tap opened the browser twice despite
 * the ref. The claim is now held a second after settle. (Settings'
 * update rows were already covered by the Row 1 s claim.)
 *
 * Dispositioned, no change: long-press release (Pressability cancels
 * onPress after a long press — verified in react-native source),
 * toggles/chat/graphic tiles flipping back (the control working),
 * Hide-replay tile (different spot/label from Replay), shares/pickers
 * that await their sheet before releasing, QR scan (done ref),
 * settings FB/YT rows (Row claim), auto-dismiss banners (no tap in
 * flight is aimed at them; intro auto-finish already dispositioned).
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');

describe('pass 36C JS UI', () => {
  it('scoring bounce guards every event, both swap directions', () => {
    const panel = read('src/scoring/ScoringPanel.tsx');
    // 41C: the deliberate End-innings confirm bypasses the bounce
    // (a remote stamp swallowed it silently); every other event keeps it.
    // 42C: the Redo offer clears on landing, not before the await (a refusal kept it).\n    expect(panel).toContain('const now = Date.now();\n    if (!confirmed && now - lastBallAt.current < 400) return false;\n    lastBallAt.current = now;');
    // 43C superseded: the End guard also honours the layout-shift stamp.
    expect(panel).toContain('if (endingRef.current || Date.now() - lastBallAt.current < 400 || Date.now() - layoutShiftAt.current < 400) return;');
    // PickOpeners + ShareScoreButton mount absorb.
    expect(panel).toContain('useEffect(() => { lastPickAt.current = Date.now(); }, []);');
    expect(panel).toContain('if (busyRef.current || Date.now() - mountedAt.current < 400) return;');
  });

  it('one shared OpenAbsorb sits on every opening surface', () => {
    const sheet = read('src/ui/Sheet.tsx');
    expect(sheet).toContain('export function OpenAbsorb({ open }: { open: boolean })');
    expect(sheet).toContain('const [absorb, setAbsorb] = useState(open);'); // mount-open absorbs
    expect(sheet).toContain('<OpenAbsorb open={visible} />'); // generic BottomSheet: create + pickers
    // 44C superseded: the More absorb is keyed by its row set.
    expect(read('src/app/match/[id].tsx').match(/<OpenAbsorb (key=|open=)/g)).toHaveLength(3); // more/obs/qr
    expect(read('src/app/edit/[id].tsx')).toContain('<OpenAbsorb open />'); // Delete-this-ball sheet
    expect(read('src/team/TeamSheet.tsx')).toContain('<OpenAbsorb open={visible} />');
    expect(read('src/team/AccountsCard.tsx')).toContain('<OpenAbsorb open={edit} />');
    expect(read('src/team/OwnerLivePanel.tsx')).toContain('<OpenAbsorb open={edit} />');
    expect(read('src/scoring/ShareImage.tsx')).toContain('<OpenAbsorb open={visible} />');
    expect(read('src/ui/ColorPicker.tsx')).toContain('<OpenAbsorb open={open} />');
    expect(read('src/scoring/TossCoin.tsx')).toContain('<OpenAbsorb open={open} />');
    expect(read('src/scoring/VideoPlayer.tsx')).toContain('<OpenAbsorb open={!!path} />');
    // 40C disposition: stale pin — the Adjust absorb moved to screen
    // level in CameraStudio (panel-level left the picture exposed).
    expect(read('src/camera/AdjustPanel.tsx')).not.toContain('OpenAbsorb');
    expect(read('src/camera/CameraStudio.tsx')).toContain('<OpenAbsorb open={adjustOpen} />');
    expect(read('src/camera/CameraStudio.web.tsx')).toContain('<OpenAbsorb open />'); // relay ask
    const cam = read('src/camera/CameraStudio.tsx');
    // 41C: keyed by absorbKey so a tile/ad layout shift re-arms it.
    expect(cam).toContain('<OpenAbsorb key={absorbKey} open={visible} />'); // graphics/settings Sheet
    // 50C disposition: stale pins — both absorbs were keyed by their
    // ask's identity in a later pass (a message/slate swap re-arms
    // the absorb); the invariant only strengthened.
    expect(cam).toContain("<OpenAbsorb key={message ?? ''} open={resumeAsk} />");
    expect(cam).toContain("<OpenAbsorb key={adsState.breakSlate ? 'slate' : 'match'} open={stopAsk} />");
    expect(cam).toContain('<OpenAbsorb open={whereOpen} />');
  });

  it('same-spot swap buttons share a claim', () => {
    const web = read('src/camera/CameraStudio.web.tsx');
    expect(web.match(/if \(!claimLiveTap\(\)\) return;/g)).toHaveLength(2); // start + stop
    expect(web).toContain('lastLiveTap.current = Date.now();'); // relay save stamps too
    const cam = read('src/camera/CameraStudio.tsx');
    expect(cam).toContain('const tapStopReplay = () => {\n    if (Date.now() - lastLocalReplayAsk.current < 1000) return;');
    expect(cam.match(/tapStopReplay/g)?.length).toBeGreaterThanOrEqual(6); // tool/split/chip/pill/tile + def
    expect(cam).toContain('lastGoLiveTap.current = Date.now() - 600;'); // mount absorb
    const poll = read('src/live/PollControls.tsx');
    expect(poll).toContain('startedAt.current = Date.now();');
    expect(poll).toContain('Date.now() - startedAt.current >= 1000');
    const rec = read('src/scoring/RecordButton.tsx');
    expect(rec).toContain('if (recording && Date.now() - startedAt.current < 1000) return;');
    expect(rec).toContain('startedAt.current = Date.now();');
  });

  it('broadcast controls absorb the mounting double tap', () => {
    const bc = read('src/team/BroadcastControls.tsx');
    expect(bc).toContain('useEffect(() => { mountedAt.current = Date.now(); }, []);');
    // 41C: absorbed() = mount OR tile-set shift stamp, same 400 ms.
    expect(bc).toContain('if (absorbed()) {\n      revert?.();\n      onSettled?.();');
    expect(bc).toContain('if (!absorbed()) onAngle?.(n)');
    expect(bc).toContain('pollUi.onEnd()');
  });

  it('update banners hold their claim past the open', () => {
    for (const f of ['src/app/index.tsx', 'src/viewer/ViewerHome.tsx']) {
      expect(read(f), f).toContain('setTimeout(() => { installingRef.current = false; }, 1000);');
    }
  });
});
