import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

/**
 * FAISAL, 2026-12-20, two rulings pinned:
 * 1. Camera screen immersive — on button-navigation phones the system
 *    bar sat over the side rails (LIVE/Replay under it). Both bars hide
 *    MX Player style: edge swipe brings them back for a moment, then
 *    they hide themselves. Only while the camera screen is focused.
 * 2. Every live-related main-Settings item also lives in the camera's
 *    Live settings sheet, so nothing live needs leaving the camera.
 */
const studio = readFileSync('src/camera/CameraStudio.tsx', 'utf8');
const moduleKt = readFileSync(
  'modules/live-studio/android/src/main/java/expo/modules/livestudio/LiveStudioModule.kt',
  'utf8',
);
const bridge = readFileSync('modules/live-studio/index.ts', 'utf8');
const accounts = readFileSync('src/team/AccountsCard.tsx', 'utf8');

describe('camera immersive mode (hide nav buttons, swipe reveals)', () => {
  it('native hides both bars transient-by-swipe and restores them', () => {
    expect(moduleKt).toContain('AsyncFunction("setImmersiveMode")');
    expect(moduleKt).toContain('BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE');
    expect(moduleKt).toContain('WindowInsetsCompat.Type.systemBars()');
    expect(moduleKt).toContain('SYSTEM_UI_FLAG_IMMERSIVE_STICKY');
    expect(moduleKt).toContain('SYSTEM_UI_FLAG_HIDE_NAVIGATION');
    // Edge-to-edge while immersive so the rails get the bar's strip,
    // normal fit restored when it turns off.
    expect(moduleKt).toContain('setDecorFitsSystemWindows(window, !enabled)');
  });

  it('JS bridge is a quiet no-op where the module is missing', () => {
    expect(bridge).toContain('export async function setImmersiveMode');
    expect(bridge).toContain("requireNativeModule<{ setImmersiveMode:");
  });

  it('camera screen turns it on while focused and off on leaving', () => {
    expect(studio).toContain('void setImmersiveMode(true)');
    expect(studio).toContain('void setImmersiveMode(false)');
    // Focus-scoped, Android-only: pushing Edit/Videos over the camera
    // restores the bars, coming back re-hides them.
    const at = studio.indexOf('void setImmersiveMode(true)');
    const around = studio.slice(Math.max(0, at - 400), at + 300);
    expect(around).toContain('useFocusEffect');
    expect(around).toContain("Platform.OS !== 'android'");
  });
});

describe('camera Live settings holds every live-related setting', () => {
  const sheet = studio.slice(studio.indexOf('title="Live settings"'));

  it('frame rate sits with quality in the Live group', () => {
    expect(sheet).toContain('title="Frame rate"');
    expect(sheet).toContain("changePlan({ fps: v === '60' ? 60 : 30 })");
  });

  it('accounts and both long sign-ins are in the sheet, owner only', () => {
    expect(sheet).toContain('<AccountsGroup hideGoLiveTo />');
    expect(accounts).toContain('title="Facebook long sign-in"');
    expect(accounts).toContain('title="YouTube long sign-in"');
    // The camera sheet keeps its own plan-wired "Go live to" row.
    expect(accounts).toContain('hideGoLiveTo ? null');
  });

  it('scoreboard design, scale and bar height are in the sheet', () => {
    expect(sheet).toContain('title="Scoreboard design"');
    expect(sheet).toContain('title="Overall scoreboard scale"');
    expect(sheet).toContain('title="Score bar height"');
    // Picking a design applies to THIS match at once, no leaving camera.
    expect(studio).toContain('updateLook(match.setup.id, { designId: id })');
    expect(studio).toContain('<DesignPicker');
  });

  it('commentary every-ball, crowd sound and voice clips are in Sound', () => {
    expect(sheet).toContain('title="Every ball"');
    expect(sheet).toContain('title="Crowd sound"');
    expect(sheet).toContain('title="My voice clips"');
  });

  it('match videos and YouTube-live help are reachable too', () => {
    expect(sheet).toContain('title="Match videos"');
    expect(sheet).toContain('title="Turn on YouTube live"');
  });
});
