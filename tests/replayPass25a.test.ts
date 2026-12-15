/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Pass 25A (recording/native): Pass 24 fixed the unbound stops, the
 * empty piece entering history, the blank start-failure reason, the
 * thermal step during the encoder ladder, and the orphan file. Sweeping
 * those neighbours found:
 *  - the thermal stash was keyed on activeEncoder alone, so a step
 *    landing between configure() and the ladder's first candidate — or
 *    between rungs, where activeEncoder is briefly null — was lost for
 *    the whole piece (the view only calls on a level CHANGE), the
 *    ladder's pendingBitrate clear wiped a step stashed since
 *    configure, and a cooling step applied directly at encoder start
 *    could be overwritten by the older pending step-down;
 *  - frames flowing into the pending queue counted as watchdog health
 *    while the muxer never started (no video format ever arrived), so
 *    a dead piece survived until the pending cap filled and the stall
 *    check fired ~20 s later;
 *  - blank exception messages still reached the scorer through
 *    failReplay and as trailing-blank muxer/tap failure reasons.
 * Native code cannot compile in this repo's tests, so the invariants
 * are pinned here like the earlier passes.
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
const view = read('modules/live-studio/android/src/main/java/expo/modules/livestudio/LiveStudioView.kt');
const clean = read('modules/live-studio/android/src/main/java/expo/modules/livestudio/CleanRecorder.kt');
const tap = read('modules/live-studio/android/src/main/java/expo/modules/livestudio/CleanTapFilter.kt');

describe('pass 25A recording/native', () => {
  it('pass 24 invariants still hold', () => {
    expect(view).toContain('if (openPath != null && openPath != intendedPath) return@Thread');
    expect(view).toContain('val usable = pieceFile.exists() && pieceFile.length() > 0L');
    expect(view).toContain('val message = rawMessage.ifBlank { "recording failed to start" }');
    expect(clean).toContain('activeEncoder?.setVideoBitrateOnFly(minOf(bitrate, cap))');
    expect(clean).toContain('private fun deleteUnreportedFile(path: String)');
  });

  it('a thermal step is stashed for the whole configure-to-start window', () => {
    const configure = clean.slice(
      clean.indexOf('fun configure('),
      clean.indexOf('/** Thermal step-down'),
    );
    expect(configure).toContain('pendingBitrate = 0');
    expect(configure).toContain('starting = true');
    const fn = clean.slice(
      clean.indexOf('fun setBitrateOnFly'),
      clean.indexOf('/** Whether the current piece'),
    );
    expect(fn).toContain('if (activeEncoder != null || starting) pendingBitrate = bitrate');
    // The ladder must not wipe a step stashed since configure.
    expect(clean).not.toContain('pieceBitrate = 0\n      pendingBitrate = 0\n      var enc');
    // A failed start closes the window so no stale step is stashed.
    const teardown = clean.slice(
      clean.indexOf('private fun teardown()'),
      clean.indexOf('/** The recording died mid-match'),
    );
    expect(teardown).toContain('starting = false');
  });

  it('the pending step is consumed atomically with arming the tap', () => {
    const started = clean.slice(clean.indexOf('encoder.start(TimeUtils.getCurrentTimeMicro())'));
    const lockAt = started.indexOf('synchronized(bitrateLock) {');
    expect(lockAt).toBeGreaterThanOrEqual(0);
    expect(started.indexOf('tapArmed = true')).toBeGreaterThan(lockAt);
    expect(started.indexOf('val pending = pendingBitrate')).toBeGreaterThan(lockAt);
    expect(started.indexOf('if (pending > 0) setBitrateOnFly(pending)')).toBeGreaterThan(lockAt);
    // setBitrateOnFly itself runs under the same lock.
    const fn = clean.slice(clean.indexOf('fun setBitrateOnFly'));
    expect(fn.indexOf('synchronized(bitrateLock) {')).toBeLessThan(
      fn.indexOf('activeEncoder?.setVideoBitrateOnFly'),
    );
  });

  it('the view re-applies the current thermal cap once a piece runs', () => {
    const start = view.slice(
      view.indexOf('private fun startRecordingInner()'),
      view.indexOf('/** Tap-path stop'),
    );
    expect(start).toContain(
      'cleanRecorder.setBitrateOnFly(minOf(streamBitrateFor(size.first), thermalBitrateCap()))',
    );
    // Only after the piece is confirmed running, never for a dead one.
    expect(start.indexOf('cleanRecorder.currentPath() != path')).toBeLessThan(
      start.indexOf('cleanRecorder.setBitrateOnFly'),
    );
  });

  it('the watchdog fails a piece whose muxer never started', () => {
    expect(clean).toContain('fun isMuxerStarted(): Boolean = muxerStarted');
    expect(clean).toContain('@Volatile\n  private var muxerStarted = false');
    const watchdog = view.slice(
      view.indexOf('val watchdogPath = path'),
      view.indexOf('/** Tap-path stop'),
    );
    expect(watchdog).toContain(
      'if (frames > 0L && !cleanRecorder.isMuxerStarted() && now - watchdogStart > 8_000)',
    );
    expect(watchdog).toContain(
      'cleanRecorder.failPiece("recording muxer did not start", watchdogPath)',
    );
  });

  it('no blank failure reason reaches the scorer', () => {
    const fail = view.slice(
      view.indexOf('private fun failReplay('),
      view.indexOf('/** Stops the replay'),
    );
    expect(fail).toContain('val message = rawMessage.ifBlank { "The replay could not be made." }');
    expect(fail).toContain('endReplay("Replay player failed: $message")');
    // Muxer/tap reasons name the exception class when its message is blank.
    expect(clean).not.toContain('e.message ?: e.javaClass.simpleName');
    // Include MP4 finalization in the checks for a
    // blank-safe reason; every site still names the exception class.
    expect(clean.match(/takeIf \{ it\.isNotBlank\(\) \} \?: e\.javaClass\.simpleName/g)).toHaveLength(6);
    expect(tap).toContain('e.message?.takeIf { it.isNotBlank() } ?: "gl tap failed"');
  });
});
