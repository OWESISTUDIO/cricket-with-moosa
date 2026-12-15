/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Pass 33C (JS UI): neighbours of 32C's shared Back claim, plus the
 * disposition of the 11 pre-existing exact-string failures.
 *
 * The 11 were all stale pins, no regressions: 22A/23A decrement count
 * 1->2 (postDelayed-throw settle, mutually exclusive), 23A onFailed
 * try/catch-wrapped, 25A blank-safe sites 4->5, 22C overs local
 * capture + Voice goBack guard, 23C Poster nav claim, 26C delete
 * guard, 28C toss flying lock + settled-cancel/onDismiss dialogs.
 * Each pin was updated in place with its justification.
 *
 * NEW found sweeping double/dialog/share/back: dialog and share
 * surfaces were already settled/claimed, but in-screen Modal/sheet
 * closes did not stamp the Back claim — a backdrop/Close double tap's
 * second tap fell through to the Back (or tool) underneath and popped
 * the screen the user meant to stay on (the 32C scan-view shape, one
 * surface over). Every such close now markBack()s, busy guards first.
 * Forward neighbours: Settings rows, the AppHeader gear, and the
 * Home/ViewerHome tiles + live cards pushed unclaimed, so a double
 * tap stacked the same screen twice.
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');

describe('pass 33C JS UI', () => {
  it('sheet/modal closes stamp the Back claim so the second tap cannot fall through', () => {
    expect(read('src/ui/Sheet.tsx')).toContain('onPress={() => { markBack(); onClose(); }}');
    expect(read('src/scoring/ScoringPanel.tsx')).toContain('onPress={() => { markBack(); onClose(); }}');
    const match = read('src/app/match/[id].tsx');
    // 2 touch closes here; 34C added the onRequestClose stamp (3rd).
    expect(match.match(/markBack\(\); setObsOpen\(false\)/g)).toHaveLength(3);
    expect(match.match(/markBack\(\); setQrOpen\(false\)/g)).toHaveLength(3);
    const edit = read('src/app/edit/[id].tsx');
    expect(edit).toContain('if (!savingRef.current) { markBack(); onClose(); }');
    expect(edit).toContain('title="Cancel" tone="secondary" disabled={saving} onPress={() => { markBack(); onClose(); }}');
    const cam = read('src/camera/CameraStudio.tsx');
    // 2 touch closes here; 34C added the sheet onRequestClose stamp (3rd).
    expect(cam.match(/markBack\(\); onClose\(\)/g)).toHaveLength(3);
    expect(cam).toContain('onPress={() => { markBack(); setResumeAsk(false); }}');
    expect(cam).toContain('onPress={() => { markBack(); setStopAsk(false); }}');
    expect(read('src/scoring/ShareImage.tsx')).toContain('disabled={busy} onPress={() => { markBack(); onClose(); }}');
    expect(read('src/scoring/VideoPlayer.tsx')).toContain('onPress={() => { markBack(); onClose(); }}');
    expect(read('src/team/QrScanner.tsx')).toContain('onPress={() => { markBack(); onClose(); }}');
    expect(read('src/camera/LiveSetup.tsx')).toContain('disabled={saving || !!busy} onPress={() => { markBack(); onClose(); }}');
    expect(read('src/camera/AdjustPanel.tsx')).toContain('onPress={() => { markBack(); onClose(); }}');
    expect(read('src/camera/ScoringSplit.tsx')).toContain('onPress={() => { markBack(); onClose(); }}');
    const picker = read('src/ui/ColorPicker.tsx');
    expect(picker).toContain('onPress={() => { markBack(); setOpen(false); }}');
    expect(picker).toContain('onChange(current);\n                  markBack();');
  });

  it('busy-locked closes stamp only on a real close (lock first)', () => {
    expect(read('src/team/TeamSheet.tsx')).toContain('const close = () => { if (!busyRef.current) { markBack(); onClose(); } };');
    expect(read('src/scoring/TossCoin.tsx')).toContain('const close = () => { if (!flyingRef.current) { markBack(); onClose(); } };');
  });

  it('Settings rows, header gear and home tiles claim before pushing', () => {
    const kit = read('src/ui/SettingsKit.tsx');
    expect(kit).toContain('const lastTapRef = useRef(0);');
    expect(kit).toContain('accessibilityLabel={title} onPress={press}');
    const header = read('src/ui/AppHeader.tsx');
    expect(header).toContain('const gearAtRef = useRef(0);');
    expect(header).not.toContain("onPress={() => router.push('/settings')}");
    const home = read('src/app/index.tsx');
    expect(home).toContain('const claimTile = useOpenClaim();');
    expect(home).toContain('onPress={() => { if (claimTile()) t.go(); }}');
    const viewer = read('src/viewer/ViewerHome.tsx');
    expect(viewer).toContain('const claimTile = useOpenClaim();');
    expect(viewer.match(/if \(claimTile\(\)\) router\.(push|replace)/g)).toHaveLength(5);
    expect(viewer).toContain('onPress={() => { if (claimTile()) t.go(); }}');
  });

  it('dialog/share neighbours were already settled/claimed (no change needed)', () => {
    // Every confirm dialog settles once with onDismiss; shares hold a busy ref.
    for (const f of ['src/app/matches.tsx', 'src/app/teams.tsx', 'src/app/teams/[id].tsx', 'src/app/videos.tsx', 'src/ui/MatchCards.tsx']) {
      expect(read(f), f).toContain('onDismiss:');
    }
    for (const f of ['src/app/highlights/[id].tsx', 'src/app/live/[code].tsx', 'src/app/scorecard/[id].tsx']) {
      expect(read(f), f).toContain('if (shareBusyRef.current) return;');
    }
  });
});
