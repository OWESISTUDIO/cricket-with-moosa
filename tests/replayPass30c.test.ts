/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Pass 30C (JS UI): neighbours of 29C's locks. LiveSetup's Close locked
 * during OAuth/save but every host Modal's Android-back onRequestClose
 * closed it anyway. TeamSheet's role pick/share/turn-off were unclaimed
 * (two secrets minted, an ended code resurrected, two share sheets) and
 * its Close stayed live. Settings/Voice backup locked share-vs-restore
 * but not Back. The update tap/check guarded only on state, so a fast
 * double tap opened the no-checksum URL twice and stacked alerts. Pro's
 * phone-code share was unclaimed and Back stayed live mid-activation.
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');

describe('pass 30C JS UI', () => {
  it('host Modals honour LiveSetup busy on Android back', () => {
    const t = read('src/camera/LiveSetup.tsx');
    expect(t).toContain('onBusyChange?: (busy: boolean) => void;');
    expect(t).toContain('onBusyChange?.(saving || !!busy);');
    for (const f of ['src/team/AccountsCard.tsx', 'src/team/OwnerLivePanel.tsx', 'src/camera/CameraStudio.tsx']) {
      const s = read(f);
      expect(s, f).toContain('const liveSetupBusyRef = useRef(false);');
      expect(s, f).toContain('onBusyChange={(b) => { liveSetupBusyRef.current = b; }}');
      expect(s, f).toMatch(/onRequestClose=\{\(\) => \{ if \(!liveSetupBusyRef\.current\) \{ markBack\(\); set\w+\(false\); \} \}\}/); // stamp added 34C
    }
  });

  it('TeamSheet one claim for role/share/turn-off; Close locks', () => {
    const t = read('src/team/TeamSheet.tsx');
    expect(t).toContain('const busyRef = useRef(false);');
    expect(t).toContain('const run = async (job: () => Promise<void>) => {');
    // 33C: a real close also stamps the Back claim.
    expect(t).toContain('const close = () => { if (!busyRef.current) { markBack(); onClose(); } };');
    expect(t).toContain('onRequestClose={close}');
    expect(t).toContain('disabled={busy} onPress={() => choose(r.role)}');
    expect(t).toContain('disabled={busy} onPress={share}');
    expect(t).toContain('void run(() => setTeam(match.setup.id, null))');
    expect(t).not.toContain('onPress={() => void share()}');
    expect(t).not.toContain('onPress={() => void setTeam(match.setup.id, null)}');
  });

  it('Settings and Voice lock Back while a backup/restore runs', () => {
    for (const f of ['src/app/settings.tsx', 'src/app/voice.tsx']) {
      const t = read(f);
      // 31C: Settings Back also locks while an update installs.
      if (f === 'src/app/settings.tsx') {
        expect(t, f).toContain('const goBack = () => { if (backupBusyRef.current || updateBusyRef.current) return;');
        expect(t, f).toContain('disabled={backupBusy || installing} onPress={goBack}');
      } else {
        expect(t, f).toContain('const goBack = () => { if (backupBusyRef.current) return;');
        expect(t, f).toContain('disabled={backupBusy} onPress={goBack}');
      }
      expect(t.match(/setBackupBusy\(true\);/g), f).toHaveLength(2);
      expect(t.match(/setBackupBusy\(false\);/g), f).toHaveLength(2);
    }
  });

  it('update tap/check claim synchronously on every surface', () => {
    for (const f of ['src/app/index.tsx', 'src/viewer/ViewerHome.tsx']) {
      const t = read(f);
      expect(t, f).toContain('const installingRef = useRef(false);');
      expect(t, f).toContain('if (!update || installingRef.current) return;');
      expect(t, f).not.toContain('if (!update || installing) return;');
    }
    const s = read('src/app/settings.tsx');
    expect(s.match(/const updateBusyRef = useRef\(false\);/g)).toHaveLength(2);
    expect(s.match(/if \(updateBusyRef\.current\) return;/g)).toHaveLength(3); // 31C viewer Back lock
    expect(s.match(/updateBusyRef\.current = false;/g)).toHaveLength(2);
    expect(s).not.toContain('if (installing) return;');
  });

  it('Pro phone-code share claims; Back locks mid-activation', () => {
    const t = read('src/app/pro.tsx');
    expect(t).toContain('const shareBusyRef = useRef(false);');
    expect(t).toContain('onPress={shareCode}');
    expect(t).toContain('const goBack = () => { if (busyRef.current) return;');
    expect(t).toContain('disabled={busy} onPress={goBack}');
    expect(t).toContain('if (busyRef.current) return;\n                    busyRef.current = true;');
  });
});
