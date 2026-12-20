/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Issue 29 (batch 3): Go Live and a WhatsApp switch froze weak
 * phones because recording start/stop ran on the main thread —
 * startLive/startPreview called startRecording() inline (the
 * CleanRecorder encoder ladder + muxer create can block for
 * seconds), and surfaceDestroyed drained the muxer and stopped
 * the preview synchronously in the surface callback. The restart
 * loop and stopRecordingAsync already moved the replay/toggle
 * paths off main; these pins keep the live/preview/lifecycle
 * paths on the same roads, with the teardown order (stop live,
 * close piece, stop preview) and the return path preserved.
 * Native code cannot run in Vitest, so the contract is pinned by
 * source, like frozenSourceWatchdog.test.ts.
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
const view = read('modules/live-studio/android/src/main/java/expo/modules/livestudio/LiveStudioView.kt');
const slice = (from: string, to: string) => view.slice(view.indexOf(from), view.indexOf(to, view.indexOf(from)));

describe('recording starts off the main thread', () => {
  it('Go Live starts the piece through the restart loop, not inline', () => {
    const startLive = slice('private fun startLive()', 'private fun stopLive()');
    expect(startLive).not.toContain('startRecording()');
    expect(startLive).toContain('restartRecording(15)');
  });

  it('preview open (WhatsApp return) starts the piece through the restart loop', () => {
    const startPreview = slice('private fun startPreview()', 'private fun attachOverlay()');
    expect(startPreview).not.toContain('startRecording()');
    expect(startPreview).toContain('restartRecording(15)');
    // recordOn off must stay the old silent no-op: the restart
    // loop's head applies a deferred preview restart, which from
    // inside startPreview would recurse.
    expect(startPreview).toContain('if (recordOn && (recordOnly || wantLive)) restartRecording(15)');
  });
});

describe('WhatsApp-switch teardown drains off the main thread', () => {
  const destroyed = slice('override fun surfaceDestroyed', 'fun release()');

  it('surfaceDestroyed itself neither drains the muxer nor stops the preview', () => {
    expect(destroyed).not.toContain('try { stopRecording() }');
    expect(destroyed).not.toContain('camera.stopPreview()');
    expect(destroyed).toContain('stopSurfaceTeardownAsync(');
  });

  it('the teardown thread keeps the old order: live, piece, preview, prepared', () => {
    const teardown = slice('private fun stopSurfaceTeardownAsync', 'override fun surfaceDestroyed');
    expect(teardown).toContain('Thread');
    expect(teardown.indexOf('stopLive()')).toBeLessThan(teardown.indexOf('stopRecording()'));
    expect(teardown.indexOf('stopRecording()')).toBeLessThan(teardown.indexOf('camera.stopPreview()'));
    expect(teardown.indexOf('camera.stopPreview()')).toBeLessThan(teardown.indexOf('prepared = false'));
    // A spawn failure still stops cleanly inline (degenerate only),
    // never leaves the piece running against the surface going away.
    expect(teardown).toContain('catch (_: Exception)');
  });

  it('a quick return waits for the teardown instead of racing it', () => {
    const changed = slice('override fun surfaceChanged', 'override fun surfaceDestroyed');
    expect(changed).toContain('surfaceTeardownInFlight');
    expect(changed).toContain('surfaceReturnPending = true');
    const teardown = slice('private fun stopSurfaceTeardownAsync', 'override fun surfaceDestroyed');
    expect(teardown).toContain('surfaceReturnPending');
    expect(teardown).toContain('main.post');
  });

  it('no successor piece starts while the teardown owns the camera', () => {
    const restart = slice('private fun restartRecording(', 'private var replayAsk');
    expect(restart).toContain('surfaceTeardownInFlight');
    const inner = slice('private fun startRecordingInner()', 'private fun stopRecordingAsync()');
    expect(inner).toContain('surfaceTeardownInFlight');
  });
});

describe('deferred preview restart cannot race the teardown', () => {
  it('all three deferred-restart sites wait for the teardown', () => {
    const sites = view.match(/previewRestartDeferred && !released && !surfaceTeardownInFlight/g) ?? [];
    expect(sites).toHaveLength(3);
  });
});
