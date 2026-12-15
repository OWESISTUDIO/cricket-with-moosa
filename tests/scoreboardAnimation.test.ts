import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// FAISAL, 2026-12-15: the scoreboard must animate in and out nicely with
// its whoosh, instead of popping. The animation is native (the board is a
// captured picture composited in LiveStudioView/ScorePainter), driven by
// the app's scoreBar prop; these assertions pin the wiring so a refactor
// cannot silently drop it back to a pop.
const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const view = read('modules/live-studio/android/src/main/java/expo/modules/livestudio/LiveStudioView.kt');
const painter = read('modules/live-studio/android/src/main/java/expo/modules/livestudio/ScorePainter.kt');
const studio = read('src/camera/CameraStudio.tsx');
const web = read('src/camera/CameraStudio.web.tsx');

describe('scoreboard entrance / exit animation + whoosh', () => {
  it('the app reports the board on air, held steady through a replay', () => {
    expect(studio).toContain('scoreBar={!hideBar && !graphic && !adsState.breakSlate && !activeAd && !mirror}');
  });

  it('a flip slides and fades the board, with the light whoosh', () => {
    expect(view).toContain('fun setScoreBar(on: Boolean)');
    expect(view).toContain('barAnimKind = "out"');
    expect(view).toContain('barAnimKind = "in"');
    expect(view).toContain('playStreamClip("whoosh-in.wav", WHOOSH_GAIN)');
    expect(view).toContain('playStreamClip("whoosh-out.wav", WHOOSH_GAIN)');
    // The entrance waits for the board's picture, so sound and slide land
    // with the board, not with the tap.
    expect(view).toContain('pendingBarEntrance');
  });

  it('a graphic flip does not double-whoosh', () => {
    // Both the entrance and the exit whoosh check the graphic's own
    // change time before sounding.
    expect(view.match(/graphicChangedAt > 600/g)?.length).toBeGreaterThanOrEqual(3);
  });

  it('the painter moves only the board strip and crossfades the replaced picture', () => {
    expect(painter).toContain('data class OverlayAnim');
    expect(painter).toContain('drawOverlayImage(anim.under');
    expect(painter).toContain('RectF(0f, clipTop + dy, W.toFloat(), H + dy)'); // strip-only draw, no full-frame clip redraw
    // A hidden board is never resurrected by the fallback painter.
    expect(painter).toContain('val barHidden = anim?.hideBar == true');
  });

  it('the web board slides in on its one entrance', () => {
    expect(web).toContain('boardBorn');
    expect(web).toContain('ctx.globalAlpha = be');
  });
});
