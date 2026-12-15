/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Pass 35C (JS UI): NEW fallthrough/push shapes past 34C's sweep.
 *
 * 34C stamped Modal onRequestClose, sheet selection closes and the
 * intro, and claimed the remaining forward pushes. Sweeping the
 * neighbours it did not cover:
 *
 * SCORING fallthrough (the dangerous one): (a) a batter/bowler/openers
 * pick swaps the picker for the keypad and a sheet ball closes the
 * sheet over the pad — the second tap of a double tap landed on a pad
 * key and recorded a phantom ball (the 400 ms bounce guard only ran
 * from a ball's start, and a slow remote ack closed the sheet after it
 * expired). Every successful send now stamps the bounce clock at
 * completion; Undo/Redo ignore taps inside it (sheet confirm sits over
 * Undo; the Redo bar appears under the Undo double tap). (b) The panel
 * mounting under a double tap (card into match, remote "Also score",
 * camera Score tool) ate the second tap as a ball — mount absorb.
 * (c) PickOpeners' three question grids share one spot: a double tap
 * picked the same-spot player for the next question, then Start —
 * picks/changes/Start bounce-guarded. (d) A double tap on Wide/No
 * ball/OUT put the second tap on the sheet's own options as it slid
 * up — the scoring BottomSheet absorbs taps for its slide-in.
 *
 * EXTERNAL double-open: live Watch YouTube/Facebook + moment rows,
 * VideoHighlights Watch, LiveSetup get-a-key link all opened unclaimed;
 * ShareScoreButton was the last unclaimed share. Claimed/busy now.
 *
 * CLOSE/REPLACE stamps still missing: LiveSetup save (only the camera
 * host stamped; Accounts/Owner hosts did not — stamped in LiveSetup
 * before onSave), programmatic replaces (role pick, tournament create,
 * new-match Start Now, toss proceed + auto-replace), every Alert
 * settle (delete/end confirmations and info-only OKs — dismiss tap
 * fell through to Back underneath), camera dismiss chips/banner/
 * Hide-scoring (native + web), matches Cancel-selection, viewer/team
 * view swaps, teams/new Cancel-move.
 *
 * Dispositioned, no change: pushes already claimed by wrappers
 * (Settings/Camera Row, match more-sheet rows, openFixture caller,
 * new-match Create-team, Pro-gate stamps, CreateSheet wentRef, header
 * gear, Home/Viewer tiles), Nav tab replaces, notification deep link,
 * toggles/tiles that stay in place (graphic/ad/ticker/voice — a second
 * tap toggling back is the control working), poll vote (vote-once
 * ref), poll start (busy), in-app moment seek (idempotent), shares
 * already busy-guarded. Forward fallthrough onto a list card after an
 * alert/bar dismiss remains: markBack only claims Back, and a global
 * forward claim would block legit fast navigation app-wide.
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');

describe('pass 35C JS UI', () => {
  it('scoring swaps cannot eat the second tap as a ball/undo/redo', () => {
    const panel = read('src/scoring/ScoringPanel.tsx');
    expect(panel).toContain('useEffect(() => { lastBallAt.current = Date.now(); }, []);');
    // 41C: dedented with send()'s landed-report; stamp+close stay paired.
    expect(panel).toContain('lastBallAt.current = Date.now();\n      setSheet(null);');
    expect(panel).toContain('now - lastBallAt.current < 400'); // ball bounce
    expect(panel.match(/Date\.now\(\) - lastBallAt\.current < 400/g)).toHaveLength(4); // undo + redo + end-innings + quick-tap feedback
    expect(panel).toContain('Quick tap ignored. Check the last entry.');
    // 42C: undo arms the stale-Redo length tracker.
    // 44C superseded: the Redo offer also arms its exact context.
    expect(panel).toContain('undoneAtLength.current = match.events.length - 1; undoneAtContext.current =');
    // 42C: redo also disarms the stale-Redo length tracker.
    expect(panel).toContain('undoneAtLength.current = -1; undoneAtContext.current = null; setUndone(null);');
  });

  it('openers questions and the extra/wicket sheet absorb the bounce', () => {
    const panel = read('src/scoring/ScoringPanel.tsx');
    expect(panel).toContain('onPick={(id) => pick(setStriker, id)}');
    expect(panel).toContain('onPick={(id) => pick(setNonStriker, id)}');
    expect(panel).toContain('onPick={(id) => pick(setBowler, id)}');
    expect(panel.match(/Date\.now\(\) - lastPickAt\.current < 400/g)).toHaveLength(4); // pick + remove-chip + Change + Start
    expect(panel).toContain('setTimeout(() => setAbsorb(false), 350)');
    // 39C disposition: stale pin — 38C hid the absorb layer from
    // accessibility like OpenAbsorb; it no longer announces itself.
    expect(panel).not.toContain('accessibilityLabel="Sheet opening"');
    expect(panel).toContain('importantForAccessibility="no-hide-descendants"');
    // ShareScoreButton busy claim.
    expect(panel).toContain('busyRef.current = true;\n        void Share.share'); // + mount absorb (36C)
  });

  it('external opens claim before opening', () => {
    const live = read('src/app/live/[code].tsx');
    expect(live).toContain('const claimOpen = useOpenClaim(); // 35C');
    expect(live.match(/if \(claimOpen\(\)\) void Linking\.openURL/g)).toHaveLength(3);
    expect(read('src/scoring/VideoHighlights.tsx')).toContain(
      "if (claimOpen()) void Linking.openURL(ytUrl)",
    );
    const setup = read('src/camera/LiveSetup.tsx');
    expect(setup).toContain('if (claimOpen()) void Linking.openURL(link)');
    // Save stamps before the host closes, whichever host it is.
    expect(setup).toContain('markBack();\n    try {\n      await onSave(');
  });

  it('programmatic replaces stamp the Back claim', () => {
    for (const f of ['src/app/role.tsx', 'src/app/tournaments/new.tsx', 'src/app/new.tsx']) {
      expect(read(f), f).toContain('markBack(); // 35C: replace fallthrough');
    }
    expect(read('src/app/toss/[id].tsx').match(/markBack\(\); \/\/ 35C: replace fallthrough/g)).toHaveLength(2);
  });

  it('every Alert settle stamps, info-only OKs included', () => {
    for (const f of [
      'src/ui/MatchCards.tsx',
      'src/app/matches.tsx',
      'src/app/teams.tsx',
      'src/app/teams/[id].tsx',
      'src/app/videos.tsx',
      'src/app/match/[id].tsx',
      'src/scoring/ScoringPanel.tsx',
    ]) {
      expect(read(f), f).toContain('35C: alert-dismiss fallthrough');
    }
    expect(read('src/app/settings.tsx').match(/35C: alert-dismiss fallthrough/g)).toHaveLength(2);
    for (const f of ['src/app/index.tsx', 'src/viewer/ViewerHome.tsx', 'src/app/teams/new.tsx', 'src/app/tournaments/new.tsx']) {
      expect(read(f), f).toContain("{ text: 'OK', onPress: () => markBack() }");
    }
  });

  it('camera dismisses and view-swap bars stamp before unmounting', () => {
    const cam = read('src/camera/CameraStudio.tsx');
    expect(cam).toContain('onPress={() => { markBack(); setScoring(false); }}');
    expect(cam).toContain('onPress={() => { markBack(); setMessage(null); }}');
    expect(cam).toContain('onPress={() => { markBack(); clearSuggest(); }}');
    expect(cam).toContain('onPress={() => { markBack(); tapStopReplay(); }}'); // guarded Skip (36C)
    expect(cam).toContain('onPress={() => { markBack(); showGraphic(null); }}');
    expect(cam).toContain('markBack(); // 35C: chip-dismiss fallthrough');
    expect(read('src/camera/CameraStudio.web.tsx')).toContain('onPress={() => { markBack(); setScoring(false); }}');
    expect(read('src/app/matches.tsx')).toContain('onPress={() => { markBack(); setPicked(null); }}');
    expect(read('src/app/viewer/team.tsx').match(/markBack\(\); setPreviewCode\(null\)/g)).toHaveLength(2);
    expect(read('src/app/viewer/team.tsx').match(/35C: view-swap fallthrough/g)).toHaveLength(4);
    expect(read('src/app/teams/new.tsx')).toContain('onPress={() => { markBack(); setMoving(null); }}');
  });

  it('already-claimed wrappers were left as they were', () => {
    expect(read('src/ui/SettingsKit.tsx')).toContain('const lastTapRef = useRef(0);');
    expect(read('src/app/tournaments/[id].tsx')).toContain('openFixtureClaimed');
    expect(read('src/ui/CreateSheet.tsx')).toContain('if (wentRef.current) return;');
    expect(read('src/ui/Nav.tsx')).toContain('onPress={() => !on && go(t.href)}');
  });
});
