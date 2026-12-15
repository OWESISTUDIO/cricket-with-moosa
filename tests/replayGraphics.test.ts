/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * FAISAL, 2026-12-11: graphics over the replay. Two causes, both pinned here
 * because the native half cannot be compiled in this repo's tests:
 *  1. The overlay capture kept drawing an on-air graphic/poll/ticker/bug over
 *     a playing replay — only the bar was hidden.
 *  2. Clean recording failed on device and the warning hid why, so replays
 *     fell back to the composited recording with graphics burned in. Option 2
 *     removes that fallback entirely: one clean local recording only.
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
const capture = read('src/camera/OverlayCapture.tsx');
const studio = read('src/camera/CameraStudio.tsx');
const clean = read('modules/live-studio/android/src/main/java/expo/modules/livestudio/CleanRecorder.kt');
const tap = read('modules/live-studio/android/src/main/java/expo/modules/livestudio/CleanTapFilter.kt');
const controller = read('modules/live-studio/android/src/main/java/expo/modules/livestudio/CleanOnlyRecordController.kt');
const view = read('modules/live-studio/android/src/main/java/expo/modules/livestudio/LiveStudioView.kt');

describe('replay plays clean of on-air graphics', () => {
  it('the capture holds graphic, poll, ticker and bug back while a replay plays', () => {
    expect(capture).toContain('const graphic = replayPlaying ? null : graphicProp;');
    expect(capture).toContain('const poll = replayPlaying ? null : pollProp;');
    expect(capture).toContain('const ticker = replayPlaying ? null : tickerProp;');
    expect(capture).toContain('const sponsorBug = replayPlaying ? null : sponsorBugProp;');
  });

  it('the capture also holds the sponsor image ad and break slate back (the break reel played under its slate)', () => {
    expect(capture).toContain('const adImageUri = replayPlaying ? null : adImageUriProp;');
    expect(capture).toContain('const breakSlate = replayPlaying ? null : breakSlateProp;');
  });

  it('the studio tells the capture from "preparing" (state itself untouched, so it restores)', () => {
    expect(studio).toContain('replayPlaying={replayState !== null}');
  });
});

describe('one clean local recording only', () => {
  it('the record controller discards composited frames and muxes no second file', () => {
    expect(controller).toContain('The composited stream picture: streamed, never recorded locally.');
    expect(controller).not.toContain('AndroidMuxerRecordController');
    expect(view).toContain('camera.setRecordController(cleanOnlyRecorder)');
    expect(view).not.toContain('TeeRecordController');
    expect(clean).not.toContain('-clean.mp4');
  });

  it('replay has no composited fallback span', () => {
    expect(view).toContain('val parts = sourceParts(window.first, window.second, pieces)');
    expect(view).not.toContain('mainPieces');
  });

  it('the warning carries the native reason and admits the span is missing', () => {
    expect(studio).toContain('Recording failed${reason ? ` (${reason})` : \'\'}');
    expect(studio).toContain('this part will not be available for replay or highlights');
    expect(studio).not.toContain('Clean recording is off');
  });

  it('the recording encoder tries full quality, then steps down before giving up', () => {
    expect(clean).toContain('Triple(cfg.width, cfg.height, cfg.fps) to cfg.bitrate');
    expect(clean).toContain('Triple(1280, 720, minOf(cfg.fps, 30))');
    expect(clean).toContain('Triple(960, 540, minOf(cfg.fps, 30))');
    expect(clean).toContain('could not start the recording encoder (tried $tried)');
  });

  it('frames that never reach the recording encoder fail the piece with a reason', () => {
    expect(tap).toContain('Armed with no encoder is only the race window between pieces');
    expect(tap).toContain('gave no input surface');
    expect(tap).toContain('grade filters were not attached');
  });
});
