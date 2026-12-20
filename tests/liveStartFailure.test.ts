/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Go Live stuck on "Connecting" (audit batch 1, issue 1): a camera /
 * encoder start failure was emitted as destination 0 (YouTube) no
 * matter which destinations were configured. Facebook-only kept
 * Facebook "connecting" forever, and YouTube+Facebook kept Facebook
 * connecting — the app only leaves Connecting when EVERY active
 * destination has failed/stopped, so only Stop recovered. A start
 * failure that never reached a destination must fail every
 * configured, not-yet-connected destination (message on the first,
 * so the scorer is told once, naming a platform actually in use),
 * and startLive's failure exits must clear wantLive so the next
 * LIVE tap is a fresh start, not a no-op against a stale claim.
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
const view = read('modules/live-studio/android/src/main/java/expo/modules/livestudio/LiveStudioView.kt');
const studio = read('src/camera/CameraStudio.tsx');

const slice = (from: string, to: string) => {
  const a = view.indexOf(from);
  const b = view.indexOf(to, a);
  expect(a).toBeGreaterThanOrEqual(0);
  expect(b).toBeGreaterThan(a);
  return view.slice(a, b);
};

describe('a live start failure fails every configured destination', () => {
  it('emitStartFailed targets configured, unconnected destinations only', () => {
    const helper = slice('private fun emitStartFailed', '// ---- props');
    // Facebook-only: urls[0] blank, so only index 1 is failed — the
    // app then sees its one active destination failed and leaves
    // Connecting. YouTube+Facebook: both. A destination already live
    // is never marked failed by a shared start problem.
    expect(helper).toContain('urls.indices.filter { urls[it].isNotBlank() && !connected[it] }');
    // The words ride on the first target only: one message, naming a
    // platform actually configured, not one per destination.
    expect(helper).toContain('if (n == 0) message else null');
    // Nothing configured (preview-only failure): the old single
    // destination-0 report stands.
    expect(helper).toContain('emit("failed", 0, message)');
  });

  it('camera/encoder preparation failures use it, not destination 0', () => {
    const prepare = slice('private fun prepare(): Boolean', 'private fun prepareVideo');
    expect(prepare).toContain('emitStartFailed("Camera preparation failed: ${e.message}")');
    expect(prepare).toContain('emitStartFailed("This phone could not start the video encoder")');
    expect(prepare).not.toContain('emit("failed", 0');
  });

  it('camera-open failures use it, not destination 0', () => {
    const preview = slice('private fun startPreview()', 'private fun attachOverlay()');
    expect(preview).toContain('emitStartFailed("A live is running in the background.');
    expect(preview).toContain('emitStartFailed("Camera did not open: ${e.message}")');
    expect(preview).not.toContain('emit("failed", 0');
  });

  it('startLive failures use it and clear wantLive for a clean retry', () => {
    const start = slice('private fun startLive()', 'private fun stopLive()');
    expect(start).toContain('emitStartFailed("Live could not start: ${e.message}")');
    expect(start).not.toContain('emit("failed", 0');
    // Preview/prepare already emitted the failure to every
    // destination; clearing wantLive makes the next LIVE tap start
    // again instead of matching a stale claim. The surface-not-ready
    // deferral keeps wantLive: surfaceChanged retries the start.
    expect(start).toContain('if (surfaceReady) wantLive = false');
    expect(start).toContain('if (!released) wantLive = false');
    // One destination's start throw still fails only that
    // destination — the other live carries on.
    expect(start).toContain('emit("failed", i, "Live could not start: ${e.message}")');
  });

  it('the app leaves Connecting when every active destination failed (or none is active)', () => {
    // The native half now fails each configured destination; this is
    // the app half that turns that into streaming=false + LIVE again.
    // No active destination at all (no stream key reached native)
    // must also end Connecting instead of hanging on it.
    expect(studio).toContain(
      "if (streaming && (!active.length || active.every((platform) => next[platform] === 'failed' || next[platform] === 'stopped')))",
    );
  });
});
