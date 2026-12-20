/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Background ball-speed measure cut a sponsor video ad mid-play
 * (audit batch 1, issue 3): every ball queues a silent measureOnly
 * replay ask a few seconds later, and the native replay ask ended
 * any showing video ad unconditionally — so an ad the scorer had
 * just started died seconds in, against the standing rule that a
 * sponsor video ad plays in FULL, then closes (image ads stay until
 * Hide). The measure now defers in the app while a video ad is
 * active (same retry as behind a shown replay), and native never
 * ends an ad for a silent measure even if one races in — the clean
 * recording it cuts is camera-only, under the ad, so the clip needs
 * nothing from the ad. A replay the scorer actually asks for still
 * ends the ad: no ad sits on top of a shown replay.
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
const view = read('modules/live-studio/android/src/main/java/expo/modules/livestudio/LiveStudioView.kt');
const studio = read('src/camera/CameraStudio.tsx');

describe('the speed measure waits for a sponsor video ad', () => {
  it('the app pump defers while a video ad is active, then retries', () => {
    const pump = studio.slice(studio.indexOf('const pumpSpeedQueue'), studio.indexOf('const enqueueSpeedJob'));
    expect(pump).toContain('const ads = getBroadcastAds();');
    // Video only: an image ad stays until Hide, so deferring behind
    // it would stall every measure for the rest of the match. The
    // break slate owns the picture instead of the ad (its adVideo
    // prop is blank), so it does not defer either.
    expect(pump).toContain("!ads.breakSlate && ads.ads.some((ad) => ad.id === ads.activeAdId && ad.kind === 'video')");
    expect(pump).toContain('speedTimer.current = setTimeout(pumpSpeedQueue, 4_000);');
  });

  it('native never ends the ad for a silent measure, on either cut path', () => {
    const ask = view.slice(view.indexOf('fun setReplayAsk'), view.indexOf('private var replayBusy'));
    // History cut and recording-piece cut: both guarded.
    const guarded = ask.match(/if \(!replayMeasureOnly && \(adVideoFilter != null \|\| lastAdVideoId\.isNotEmpty\(\)\)\) endAdVideo\(\)/g);
    expect(guarded).toHaveLength(2);
    // The file-mode branch is a SHOWN reel (break highlights), never
    // a measure: it still ends the ad, like a shown replay does.
    expect(ask).toContain('if (adVideoFilter != null || lastAdVideoId.isNotEmpty()) endAdVideo()\n      replayFileMode = true');
  });
});
