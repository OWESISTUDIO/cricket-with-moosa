/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Pass 31C (JS UI): neighbours of 30C's locks. Confirm dialogs that
 * claimed before showing had no onDismiss, so Android back left the
 * screen locked forever (bulk match delete, team delete) — and the
 * end-match/end-innings dialogs released their claim in go(), so a
 * second dialog queued while the first record was in flight. Single
 * match/team deletes had only the 1 s open claim. Every Modal stayed
 * tappable through its closing animation, so Close-then-a-row did
 * what was just cancelled; the scoring extra/wicket sheet could be
 * closed mid-send by backdrop/Android back. Highlights/scorecard/
 * live/camera-settings/new-match shares were unclaimed (voided
 * promises released Button's claim at once) with Back live. LiveSetup
 * could be opened mid-OAuth/mid-prepare from its hosts, the camera
 * end-live/add-ad/settings rows were unclaimed, toss flip guarded on
 * state only with Back live mid-flight, and join/header/Settings/
 * edit-overs Back could double-pop or leave mid-save.
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');

describe('pass 31C JS UI', () => {
  it('confirm dialogs settle once: dismiss releases, confirm holds through the async', () => {
    const matches = read('src/app/matches.tsx');
    expect(matches).toContain('let settled = false;');
    expect(matches).toContain("Alert.alert('Delete?', text, [{ text: 'Cancel', style: 'cancel', onPress: cancel }, { text: 'Delete', style: 'destructive', onPress: go }], { onDismiss: cancel });");
    expect(matches).toContain('const goBack = () => { if (deletingRef.current) return;');
    expect(matches).toContain('disabled={deleting} onPress={goBack}');

    const team = read('src/app/teams/[id].tsx');
    expect(team).toContain('let settled = false;');
    expect(team).toContain('], { onDismiss: cancel });');
    expect(team).not.toContain("{ text: 'Cancel', style: 'cancel', onPress: release }");

    const match = read('src/app/match/[id].tsx');
    expect(match).toContain("void record(match.setup.id, { type: 'end-innings', reason: 'abandoned' }).then(release, release);");
    expect(match).toContain('{ onDismiss: cancel }');
    expect(match).not.toContain('const go = () => { release();');

    const panel = read('src/scoring/ScoringPanel.tsx');
    // 41C: confirmed send + refusal message; claim still held to settle.
    expect(panel).toContain("void send({ type: 'end-innings', reason: 'declared' }, true).then(");
    expect(panel).toContain('{ onDismiss: cancel }');
    expect(panel).not.toContain('const end = () => { release();');
  });

  it('single match/team deletes claim past the 1 s open claim', () => {
    const cards = read('src/ui/MatchCards.tsx');
    expect(cards).toContain('const deletingIds = new Set<string>();');
    expect(cards).toContain('if (deletingIds.has(id)) return;');
    expect(cards).toContain('], { onDismiss: cancel });');

    const teams = read('src/app/teams.tsx');
    expect(teams).toContain('const deletingRef = useRef(false);');
    expect(teams).toContain('if (deletingRef.current || !claimOpen()) return;');
    expect(teams).toContain('], { onDismiss: cancelOnce });');
    expect(teams).toContain('disabled={deleting} onPress={onPress}');
  });

  it('closing Modals take no taps; scoring sheet locks close mid-send', () => {
    expect(read('src/ui/Sheet.tsx')).toContain("pointerEvents={visible ? 'auto' : 'none'}");
    expect(read('src/team/TeamSheet.tsx')).toContain("pointerEvents={visible ? 'auto' : 'none'}");
    expect(read('src/scoring/ShareImage.tsx')).toContain("pointerEvents={visible ? 'auto' : 'none'}");
    expect(read('src/ui/ColorPicker.tsx')).toContain("pointerEvents={open ? 'auto' : 'none'}");
    expect(read('src/scoring/VideoPlayer.tsx')).toContain("pointerEvents={path ? 'auto' : 'none'}");
    expect(read('src/scoring/TossCoin.tsx')).toContain("pointerEvents={open ? 'auto' : 'none'}");
    for (const f of ['src/team/AccountsCard.tsx', 'src/team/OwnerLivePanel.tsx']) {
      expect(read(f), f).toContain("pointerEvents={edit ? 'auto' : 'none'}");
    }
    const cam = read('src/camera/CameraStudio.tsx');
    expect(cam).toContain("pointerEvents={visible ? 'auto' : 'none'}");
    expect(cam).toContain("pointerEvents={resumeAsk ? 'auto' : 'none'}");
    expect(cam).toContain("pointerEvents={stopAsk ? 'auto' : 'none'}");
    expect(cam).toContain("pointerEvents={whereOpen ? 'auto' : 'none'}");

    const match = read('src/app/match/[id].tsx');
    expect(match).toContain("pointerEvents={moreOpen ? 'auto' : 'none'}");
    expect(match).toContain("pointerEvents={obsOpen ? 'auto' : 'none'}");
    expect(match).toContain("pointerEvents={qrOpen ? 'auto' : 'none'}");
    expect(match).toContain('onRequestClose={() => { claimNav(); markBack(); setMoreOpen(false); }}');
    expect(match).toContain('if (!schedulingRef.current) setMoreOpen(true)');

    const panel = read('src/scoring/ScoringPanel.tsx');
    expect(panel.match(/onClose=\{\(\) => \{ if \(!actingRef\.current\) setSheet\(null\); \}\}/g)).toHaveLength(2);
    expect(panel).toContain("pointerEvents={open ? 'auto' : 'none'}");
    expect(panel).toContain('if (!open || !outPlayer) return;');

    const create = read('src/ui/CreateSheet.tsx');
    const closeAt = create.indexOf('const close = () => {');
    expect(create.indexOf('wentRef.current = true;', closeAt)).toBeGreaterThan(closeAt);
  });

  it('unclaimed shares claim; Back locks while they run', () => {
    for (const f of ['src/app/highlights/[id].tsx', 'src/app/scorecard/[id].tsx', 'src/app/live/[code].tsx']) {
      const t = read(f);
      expect(t, f).toContain('const shareBusyRef = useRef(false);');
      expect(t, f).toContain('const goBack = () => { if (shareBusyRef.current) return;');
      expect(t, f).toContain('disabled={shareBusy} onPress={goBack}');
      expect(t, f).not.toContain('void Share.share');
    }
    const cam = read('src/camera/CameraStudio.tsx');
    expect(cam).toContain('const shareLink = (message: string) => {');
    expect(cam.match(/onPress=\{\(\) => shareLink\(/g)).toHaveLength(5);
    expect(cam.match(/void Share\.share/g)).toHaveLength(1); // the claimed helper only

    const match = read('src/app/match/[id].tsx');
    expect(match).toContain('const shareBusyRef = useRef(false);');
    expect(match.match(/shareText/g)).toHaveLength(3); // helper + two direct rows
    expect(match).not.toContain('void Share.share');

    const fresh = read('src/app/new.tsx');
    expect(fresh).toContain('const copyBusyRef = useRef(false);');
    expect(fresh).toContain('if (!done || copyBusyRef.current || startingRef.current) return;');
    expect(fresh).toContain('const claimNav = useOpenClaim();');
    expect(fresh).toContain('if (!claimNav()) return;');
  });

  it('LiveSetup hosts do not open it mid-OAuth or mid-prepare', () => {
    expect(read('src/team/AccountsCard.tsx')).toContain('onPress={() => { if (!busyRef.current) setEdit(true); }}');
    expect(read('src/team/OwnerLivePanel.tsx')).toContain('disabled={cam.preparing} onPress={() => { if (!cam.preparing) setEdit(true); }}');
    const cam = read('src/camera/CameraStudio.tsx');
    expect(cam).toContain('else if (!streaming && !remote && !preparingRef.current) setWhereOpen(true);');
    expect(cam).toContain('onPress={() => { if (!preparingRef.current) setWhereOpen(true); }}');
    expect(cam).toContain('streaming || preparing ? {} : { onPress: () => setWhereOpen(true) }');
  });

  it('camera end-live, add-ad, settings edit and Back claim once', () => {
    const cam = read('src/camera/CameraStudio.tsx');
    expect(cam).toContain('const endingLiveRef = useRef(false);');
    expect(cam).toContain('if (endingLiveRef.current) return;\n    endingLiveRef.current = true;');
    expect(cam).toContain('function finishLive() {\n    if (endingLiveRef.current || rebuildingEnd.current) return;');
    expect(cam).toContain('if (addAdBusyRef.current) return;');
    expect(cam).toContain('.finally(() => { addAdBusyRef.current = false; });');
    expect(cam).toContain('if (!claimSheetNav()) return; setSettings(false);');
    expect(cam).toContain('if (preparingRef.current || !claimBack()) return;'); // shared claim since 32C
  });

  it('toss flip claims synchronously; Back/Close lock mid-flight', () => {
    const toss = read('src/app/toss/[id].tsx');
    expect(toss).toContain('const flyingRef = useRef(false);');
    expect(toss).toContain('if (flyingRef.current || winner !== null) return;');
    expect(toss).toContain('const goBack = () => { if (proceedingRef.current || flyingRef.current) return;');
    expect(toss).toContain('disabled={proceeding || flying} onPress={goBack}');

    const coin = read('src/scoring/TossCoin.tsx');
    expect(coin).toContain('const flyingRef = useRef(false);');
    expect(coin).toContain('const close = () => { if (!flyingRef.current) { markBack(); onClose(); } };'); // 33C stamp
    expect(coin).toContain('onRequestClose={close}');
    expect(coin).toContain('disabled={flying} onPress={close}');
  });

  it('join, header, Settings and edit-overs Back claim/lock', () => {
    const join = read('src/app/join.tsx');
    expect(join).toContain('const wentRef = useRef(false);');
    expect(join.match(/onBack=\{goBack\}/g)).toHaveLength(2);
    expect(join).toContain('if (claimNav()) router.replace(to as never);');
    expect(join).not.toContain('onBack={() => router.back()}');

    const layout = read('src/app/_layout.tsx');
    expect(layout).toContain('if (!claimBack()) return;'); // shared claim since 32C

    const settings = read('src/app/settings.tsx');
    expect(settings).toContain('if (backupBusyRef.current || updateBusyRef.current) return;');
    expect(settings).toContain('const goBack = () => { if (updateBusyRef.current) return;');
    expect(settings).toContain('disabled={backupBusy || installing} onPress={goBack}');
    expect(settings).toContain('disabled={installing} onPress={goBack}');

    const edit = read('src/app/edit/[id].tsx');
    expect(edit).toContain('const savingOversRef = useRef(false);');
    expect(edit).toContain('const goBack = () => { if (savingOversRef.current) return;');
    expect(edit).toContain('disabled={savingOvers} onPress={goBack}');
  });
});
