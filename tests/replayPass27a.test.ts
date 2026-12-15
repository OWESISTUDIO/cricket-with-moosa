/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Pass 27A (recording/native): pass 26B bounded the ownerless sting
 * feed's drain and pass 25 gave the ad/replay their ownership flags.
 * Sweeping those neighbours found the same shapes still live:
 * a feed that would not start had already retired the sting holding
 * the mic path open, leaving a mic-off scorer's mic enabled and
 * leaking; the single-shot start-failure verdict warned over a
 * starter still preparing (the restart loop's verdict already waits
 * that starter out); returning to Main forgot the physical pin
 * before the unpin succeeded, so a throw left Main showing the
 * ultra-wide forever; the frame watch's main-to-ultra fallback never
 * reset an exhausted candidate walk, so it tried no lens at all;
 * and flipping facing armed no frame watch (a white back lens draws
 * frames at full rate, so the recording watchdog reads health while
 * the piece records white) and never reverted facing on a throw, so
 * the next flip no-opped or flipped the wrong way.
 * Native code cannot compile in this repo's tests, so the native
 * invariants are pinned here like the earlier passes.
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
const view = read('modules/live-studio/android/src/main/java/expo/modules/livestudio/LiveStudioView.kt');
const feed = read('modules/live-studio/android/src/main/java/expo/modules/livestudio/FileAudioFeed.kt');

describe('pass 27A recording/native', () => {
  it('pass 26B invariants still hold', () => {
    expect(feed).toContain('else if (now - lastProgressAt > 3_000L)');
    expect(view).toContain('private var adAudioStarted = false');
    expect(view).toContain('private var replayAudioStarted = false');
    expect(view).toContain('cleanRecorder.dropAudio = { fileAudio.isActive }');
  });

  it('a feed that would not start hands the mic choice back', () => {
    const replay = view.slice(
      view.indexOf('ready.start()'),
      view.indexOf('// Playing watchdog'),
    );
    expect(replay).toContain('replayAudioStarted = true\n                  applyMic()\n                } else {');
    expect(replay).toContain('applyMic()\n                }');
    const ad = view.slice(
      view.indexOf('val audioStarted = fileAudio.start(path'),
      view.indexOf('// Playing watchdog: the ad'),
    );
    expect(ad).toContain('adAudioStarted = true\n                    applyMic()\n                  } else {');
    expect(ad).toContain('applyMic()\n                  }');
  });

  it('the single-shot failure verdict waits out a preparing starter', () => {
    const note = view.slice(
      view.indexOf('private fun noteStartFailure'),
      view.indexOf('private fun startRecording()'),
    );
    // Bounded wait while another starter holds startInFlight and no
    // recovery loop owns the stash; the warning itself is unchanged.
    expect(note).toContain('pendingRecordFailure == message && startInFlight.get()');
    expect(note).toContain('waits < 75');
    expect(note).toContain('main.postDelayed(verdict, 200)');
    expect(note.indexOf('main.postDelayed(verdict, 200)')).toBeLessThan(
      note.indexOf('"state" to "failed"'),
    );
  });

  it('the physical pin is forgotten only after the unpin succeeds', () => {
    const main = view.slice(
      view.indexOf('private fun openMainLens()'),
      view.indexOf('private fun armLensFrameWatch()'),
    );
    expect(main.indexOf('camera.openPhysicalCamera(null)')).toBeLessThan(
      main.indexOf('physicalPinned = false'),
    );
    expect(main).not.toContain('physicalPinned = false\n      // Empty pin');
  });

  it('the frame-watch fallback restarts an exhausted candidate walk', () => {
    const watch = view.slice(
      view.indexOf('private fun armLensFrameWatch()'),
      view.indexOf('private fun mainCameraId()'),
    );
    const fallback = watch.slice(watch.indexOf('lensAutoFellBack = true'));
    expect(fallback).toContain('lens = "ultrawide"');
    expect(fallback.indexOf('ultraCandidateIndex = 0')).toBeLessThan(
      fallback.indexOf('openUltrawideCandidate()'),
    );
  });

  it('flipping facing arms the frame watch and reverts on a throw', () => {
    const facing = view.slice(
      view.indexOf('fun setFacing(value: String)'),
      view.indexOf('fun setOverlay(json: String?)'),
    );
    expect(facing).toContain('val previousFacing = facing');
    expect(facing).toContain('armLensFrameWatch()');
    expect(facing.indexOf('armLensFrameWatch()')).toBeLessThan(
      facing.indexOf('} catch (e: Exception) {'),
    );
    expect(facing).toContain('facing = previousFacing');
  });
});
