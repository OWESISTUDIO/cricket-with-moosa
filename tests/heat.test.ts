import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Phone-heat fixes (2026-12-14). The native half cannot run in Vitest, so
 * the safeguards are pinned by source, like streamStability.test.ts:
 *  1. The camera grade is ONE combined GL pass. Six separate full-frame
 *     filters were drawn for preview + encoder + the recording tap =
 *     18 full-frame passes per frame, even at neutral sliders.
 *  2. The Camera-2 feed filter joins the GL chain only while a sender is
 *     connected; listening alone must not draw an alpha-0 full frame.
 *  3. The overlay ticker does not repaint every second for rotating facts
 *     that are already inside the app-drawn picture (and the native facts
 *     window only changes every four seconds).
 *  4. Thermal step-down is two-stage with hysteresis, covers the recording
 *     encoder too, and runs while record-only (not just while live).
 *  5. The LIVE clock's one-second tick re-renders only the clock text,
 *     not the whole camera studio screen.
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
const view = read('modules/live-studio/android/src/main/java/expo/modules/livestudio/LiveStudioView.kt');
const grade = read('modules/live-studio/android/src/main/java/expo/modules/livestudio/GradeFilterRender.kt');
const clean = read('modules/live-studio/android/src/main/java/expo/modules/livestudio/CleanRecorder.kt');
const studio = read('src/camera/CameraStudio.tsx');

describe('grade is one combined GL pass', () => {
  it('the six separate grade filters are gone from the chain', () => {
    for (const gone of ['BrightnessFilterRender', 'ExposureFilterRender', 'ContrastFilterRender', 'TemperatureFilterRender', 'GradeToneFilter', 'GradeSaturationFilter']) {
      expect(view).not.toContain(gone);
    }
    expect(existsSync(join(__dirname, '..', 'modules/live-studio/android/src/main/java/expo/modules/livestudio/GradeToneFilter.kt'))).toBe(false);
    expect(existsSync(join(__dirname, '..', 'modules/live-studio/android/src/main/java/expo/modules/livestudio/GradeSaturationFilter.kt'))).toBe(false);
    expect(view).toContain('tap.gradeFilters = listOf(gradeFilter)');
    expect(view).toContain('const val GRADE_FILTERS = 1');
  });

  it('the combined shader keeps the six stages in chain order with clamps', () => {
    const order = ['rgb + vec3(uBrightness)', 'pow(2.0, uExposure)', '(rgb - vec3(0.5)) * uContrast', 'uShadows * shadowWeight', 'mix(vec3(grey), rgb, uSaturation)', 'rgb.r * (1.0 - rgb.r) * uTemperature'];
    let at = -1;
    for (const stage of order) {
      const next = grade.indexOf(stage, grade.indexOf('FRAGMENT_SHADER'));
      expect(next).toBeGreaterThan(at);
      at = next;
    }
    expect(grade).toContain('if (uNeutral > 0.5)');
  });
});

describe('camera-2 feed filter only while connected', () => {
  it('listening does not chain the filter; connecting does, losing removes it', () => {
    expect(view).toContain('ensureFeedFilterInChain()');
    expect(view).toContain('removeFeedFilterFromChain()');
    // Explicit index 1 in attachOverlay: filtersCount() is stale until the
    // GL queue drains after clearFilters(), and index 0 would put the feed
    // under the recording tap.
    expect(view).toContain('if (feedConnected) ensureFeedFilterInChain(1)');
    // graphicInsertIndex must count the feed only when it is really chained
    expect(view).toContain('1 + (if (feedInChain) 1 else 0) + GRADE_FILTERS');
  });
});

describe('overlay ticker does not repaint identical frames', () => {
  it('rotating facts only tick the native painter, on the 4 s window', () => {
    expect(view).toContain('val rotating = overlayBitmap == null');
    expect(view).toContain('4000L - (now % 4000L) + 50L');
  });
});

describe('thermal step-down', () => {
  it('two stages with hysteresis, recording encoder included', () => {
    expect(view).toContain('thermal >= 3 -> 2');
    expect(view).toContain('thermal <= 1 -> 0');
    expect(view).toContain('cleanRecorder.setBitrateOnFly(minOf(base, thermalBitrateCap()))');
    expect(clean).toContain('fun setBitrateOnFly(bitrate: Int)');
    // new recording pieces start capped too
    expect(view).toContain('minOf(streamBitrateFor(size.first), thermalBitrateCap())');
  });

  it('the thermal ticker also runs for record-only', () => {
    expect(view).toContain('if (released || (!wantLive && !recordOnly))');
    expect(view.match(/armThermalTicker\(\)/g)?.length).toBeGreaterThanOrEqual(3);
  });
});

describe('live clock tick is isolated', () => {
  it('CameraStudio itself holds no one-second now state', () => {
    expect(studio).toContain('function LiveClock({ since }');
    expect(studio).toContain('<LiveClock since={liveSince} />');
    const studioBody = studio.slice(studio.indexOf('export function CameraStudio'), studio.indexOf('function LiveClock'));
    expect(studioBody).not.toContain('setInterval(() => setNow');
  });
});
