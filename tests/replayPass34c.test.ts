/// <reference types="node" />
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Pass 34C (JS UI): neighbours of 33C's close/forward claims.
 *
 * 33C stamped touch closes of modals/sheets and claimed Settings/Home/
 * ViewerHome forward pushes. Sweeping the same two shapes app-wide:
 *
 * CLOSE fall-through, still open: (a) every Modal onRequestClose
 * (Android back) closed unstamped — back-then-Back popped through,
 * busy guards notwithstanding; (b) selection closes inside sheets
 * (new-match team/date/time/ground picks, camera graphic/ad/replay
 * tiles, Restart row, resume/stop confirm, LiveSetup save) and the
 * match more-sheet / CreateSheet X closes claimed nav or nothing but
 * not Back; (c) the launch intro's tap-skip removed the full-screen
 * overlay, so the second tap landed on the Home tile underneath.
 * All stamp markBack now (busy/lock guards first); the intro also
 * absorbs taps for 500 ms after a tap-skip (auto-finish does not).
 *
 * FORWARD double-push, still open: dashboard/highlights/tournament
 * cards, TournamentRow, stats/team/tournament player rows, team
 * live rows, Create/Edit/New/rankings/Today/directory buttons, edit
 * Players row, player stats-card, scorecard poster, toss team-sheet,
 * tournament posters, viewer live cards + stats card, camera storage
 * banner, LiveSetup privacy link, locked-design Pro push,
 * MatchPlayers rows and the Voice record chip all pushed unclaimed.
 * Each screen/component now shares one useOpenClaim (the claimTile/
 * claimNav shape); busy/disabled guards still run first.
 *
 * Dispositioned, no change: pushes already claimed by their wrapper
 * (Home tiles, match more-sheet rows, Settings Row, openFixture
 * caller, new-match Create-team, askReplay/go-live stamps, Pro-gate
 * stamps, header gear, CreateSheet wentRef) and the notification
 * deep link (system-delivered, not a tap surface). Nav tabs replace
 * (no stack to duplicate; the landed tab is active, so a second tap
 * is a no-op).
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');

function tsxFiles(dir: string): string[] {
  return readdirSync(join(__dirname, '..', dir)).flatMap((name) => {
    const rel = `${dir}/${name}`;
    return statSync(join(__dirname, '..', rel)).isDirectory()
      ? tsxFiles(rel)
      : name.endsWith('.tsx')
        ? [rel]
        : [];
  });
}

describe('pass 34C JS UI', () => {
  it('every Modal onRequestClose stamps the Back claim (busy guard first)', () => {
    for (const f of tsxFiles('src')) {
      for (const line of read(f).split('\n')) {
        if (!line.includes('onRequestClose=') || line.includes('onRequestClose?:')) continue;
        // TossCoin/TeamSheet route through close(), which stamps (33C).
        const stamped = line.includes('markBack()') || line.includes('onRequestClose={close}');
        expect(stamped, `${f}: ${line.trim()}`).toBe(true);
      }
    }
    expect(read('src/app/edit/[id].tsx')).toContain(
      'onRequestClose={() => { if (!savingRef.current) { markBack(); onClose(); } }}',
    );
    expect(read('src/scoring/ShareImage.tsx')).toContain(
      'onRequestClose={() => { if (!busyRef.current) { markBack(); onClose(); } }}',
    );
    for (const f of ['src/team/AccountsCard.tsx', 'src/team/OwnerLivePanel.tsx', 'src/camera/CameraStudio.tsx']) {
      expect(read(f), f).toContain('if (!liveSetupBusyRef.current) { markBack();');
    }
  });

  it('selection and X closes inside sheets stamp before closing', () => {
    const fresh = read('src/app/new.tsx');
    expect(fresh.match(/markBack\(\); setPickerFor\(null\)/g)).toHaveLength(2);
    expect(fresh.match(/markBack\(\); setDateOpen\(false\)/g)).toHaveLength(2);
    expect(fresh.match(/markBack\(\); setTimeOpen\(false\)/g)).toHaveLength(2);
    expect(fresh).toContain('onPick={(g) => { onVenue(g); markBack(); setGroundsOpen(false); }}');

    const cam = read('src/camera/CameraStudio.tsx');
    expect(cam.match(/markBack\(\); setGraphicsOpen\(false\)/g)).toHaveLength(7); // + mirror Show close, + Replay ball chooser tile (2026-12-19)
    expect(cam).toContain('markBack(); setSettings(false); tries.current = 0; restartCamera();');
    expect(cam.match(/markBack\(\); setResumeAsk\(false\)/g)).toHaveLength(4); // 2 confirm + Cancel + onRequestClose
    expect(cam.match(/markBack\(\); setStopAsk\(false\)/g)).toHaveLength(4); // 2 confirm + Keep + onRequestClose
    expect(cam).toContain('markBack(); setWhereOpen(false);');

    const match = read('src/app/match/[id].tsx');
    expect(match.match(/claimNav\(\); markBack\(\); setMoreOpen\(false\)/g)).toHaveLength(3);
    expect(read('src/ui/CreateSheet.tsx')).toContain('markBack(); // 34C: X-close');
  });

  it('launch intro tap-skip absorbs the second tap instead of hitting Home', () => {
    const intro = read('src/ui/LaunchIntro.tsx');
    expect(intro).toContain('markBack(); setAbsorb(true); setShow(false);');
    expect(intro).toContain('setTimeout(() => setAbsorb(false), 500)');
    expect(intro).toContain('accessibilityLabel="Intro dismissed"');
  });

  it('remaining forward pushes claim before pushing', () => {
    const claimed: [string, number][] = [
      ['src/app/dashboard.tsx', 2],
      ['src/app/edit/[id].tsx', 1],
      ['src/app/highlights/index.tsx', 1],
      ['src/app/player/[name].tsx', 1],
      ['src/app/scorecard/[id].tsx', 1],
      ['src/app/stats.tsx', 2],
      ['src/app/teams.tsx', 3], // Create x2 + rankings (rows already claimed)
      ['src/app/teams/[id].tsx', 3],
      ['src/app/toss/[id].tsx', 1],
      ['src/app/tournaments/[id].tsx', 3],
      ['src/app/tournaments/index.tsx', 4], // card + Today + directory + New
      ['src/app/viewer/index.tsx', 1],
      ['src/app/viewer/team.tsx', 1],
      ['src/design/DesignPicker.tsx', 1],
      ['src/scoring/MatchPlayers.tsx', 1],
      ['src/scoring/Voice.tsx', 1],
      ['src/ui/TournamentRow.tsx', 1],
      ['src/camera/LiveSetup.tsx', 1],
    ];
    for (const [f, n] of claimed) {
      const src = read(f);
      expect(src, f).toContain('const claimOpen = useOpenClaim();');
      expect(src.match(/claimOpen\(\)/g)?.length, f).toBeGreaterThanOrEqual(n);
      // No bare tap-push left in these files.
      expect(src, f).not.toMatch(/onPress=\{\(\) => router\.push/);
    }
    // Camera storage banner reuses the existing sheet-nav claim.
    expect(read('src/camera/CameraStudio.tsx')).toContain(
      "onPress={() => { if (claimSheetNav()) router.push('/videos' as never); }}",
    );
    // Busy/disabled guards still run before the claim is consumed.
    expect(read('src/camera/LiveSetup.tsx')).toContain(
      'if (!savingRef.current && !busyRef.current && claimOpen())',
    );
    expect(read('src/app/toss/[id].tsx')).toContain('disabled={proceeding || flying}');
  });

  it('already-claimed wrappers were left as they were', () => {
    expect(read('src/app/index.tsx')).toContain('onPress={() => { if (claimTile()) t.go(); }}');
    expect(read('src/ui/SettingsKit.tsx')).toContain('const lastTapRef = useRef(0);');
    expect(read('src/app/tournaments/[id].tsx')).toContain('openFixtureClaimed');
    expect(read('src/ui/CreateSheet.tsx')).toContain('if (wentRef.current) return;');
    expect(read('src/ui/Nav.tsx')).toContain('onPress={() => !on && go(t.href)}');
  });
});
