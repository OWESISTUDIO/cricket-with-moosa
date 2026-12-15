/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Pass 24A (recording/native): Pass 23 fixed the restart loop waiting
 * out a single-shot starter, both warnings rechecking at delivery, the
 * claim CAS going backwards, and the short-failure counter's span.
 * Sweeping those neighbours found:
 *  - the async toggle stop and the replay stop were the last unbound
 *    recording actions: a late stop thread killed the healthy
 *    successor piece that had already replaced the intended one;
 *  - an empty/missing piece still entered the native piece history
 *    (and an unreadable one stayed there): its span counted a moment
 *    inside it as recorded, a history of only empty pieces read as
 *    "has history", and empty failure pieces evicted real pieces at
 *    the history cap — while the app already forgot missing pieces;
 *  - a start failure with a blank message stashed "" — non-null, so it
 *    blocked every later real reason and warned with no reason;
 *  - a thermal step landing during the recording encoder ladder was
 *    applied uncapped to a fallback rung (stepping it UP), or lost
 *    for the whole piece if it threw before the encoder started,
 *    since the view only calls on a thermal level change;
 *  - a failed start deleted only an empty file, leaving a non-empty
 *    orphan (muxer had taken audio before the encoder start threw)
 *    in the movies folder on every such failure.
 * Native code cannot compile in this repo's tests, so the invariants
 * are pinned here like the earlier passes.
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
const view = read('modules/live-studio/android/src/main/java/expo/modules/livestudio/LiveStudioView.kt');
const clean = read('modules/live-studio/android/src/main/java/expo/modules/livestudio/CleanRecorder.kt');

describe('pass 24A recording/native', () => {
  it('pass 23 invariants still hold', () => {
    expect(view).toContain('postRestartRetry(triesLeft)');
    expect(view).toContain('pendingRecordFailure = message');
    expect(view).toContain('pendingRecordFailure == null &&');
    expect(clean).toContain('if (claimed >= generation) return false');
    expect(view).toContain('if (pieceDurationMs < 20_000L) {');
  });

  it('the async stop is bound to the piece open when it was asked for', () => {
    const fn = view.slice(
      view.indexOf('private fun stopRecordingAsync()'),
      view.indexOf('private fun stopRecording()'),
    );
    expect(fn).toContain('val intendedPath = cleanRecorder.currentPath()');
    expect(fn).toContain('if (openPath != null && openPath != intendedPath) return@Thread');
    // The binding check runs before the stop it guards.
    expect(fn.indexOf('openPath != intendedPath')).toBeLessThan(fn.indexOf('camera.stopRecord()'));
  });

  it('the replay stop is bound to the awaited piece', () => {
    const ask = view.slice(view.indexOf('awaitingReplayPiece = recordingPath'));
    expect(ask).toContain('if (cleanRecorder.currentPath() != recordingPath) return@Thread');
    expect(ask.indexOf('currentPath() != recordingPath')).toBeLessThan(
      ask.indexOf('camera.stopRecord()'),
    );
  });

  it('an empty piece never enters the history, an unreadable one leaves it', () => {
    const closed = view.slice(
      view.indexOf('private fun pieceClosed('),
      view.indexOf('// A preparing replay cuts when ITS piece closes'),
    );
    expect(closed).toContain('val usable = pieceFile.exists() && pieceFile.length() > 0L');
    expect(closed).toContain('if (usable) {\n      synchronized(pieceHistory) {');
    expect(closed.indexOf('if (usable) {')).toBeLessThan(closed.indexOf('pieceHistory.add'));
    expect(closed).toContain('if (!usable) {');
    // The integrity check removes an unreadable piece from the history,
    // not just reports it missing.
    expect(closed).toContain('pieceHistory.removeAll { it.first == path }');
  });

  it('a blank start-failure reason is never stashed', () => {
    const fn = view.slice(
      view.indexOf('private fun noteStartFailure'),
      view.indexOf('private fun startRecording()'),
    );
    expect(fn).toContain('val message = rawMessage.ifBlank { "recording failed to start" }');
    expect(view).not.toContain('noteStartFailure("encoder")');
    expect(view).toContain('noteStartFailure("the video encoder could not be prepared")');
  });

  it('a thermal step during the encoder ladder is pending, then capped', () => {
    const fn = clean.slice(
      clean.indexOf('fun setBitrateOnFly'),
      clean.indexOf('/** Encoded video frames accepted'),
    );
    expect(fn).toContain('if (cap <= 0 || !tapArmed) {');
    // Pass 25 widened the stash to the whole configure-to-start window.
    expect(fn).toContain('if (activeEncoder != null || starting) pendingBitrate = bitrate');
    expect(fn).toContain('activeEncoder?.setVideoBitrateOnFly(minOf(bitrate, cap))');
    // No uncapped application remains.
    expect(clean).not.toContain('else bitrate)');
    // Cleared for each ladder, applied after the encoder starts.
    expect(clean).toContain('pieceBitrate = 0\n      pendingBitrate = 0');
    const started = clean.indexOf('tapArmed = true');
    expect(clean.indexOf('if (pending > 0) setBitrateOnFly(pending)')).toBeGreaterThan(started);
  });

  it('a failed start deletes its unreported file whatever its size', () => {
    expect(clean).toContain('private fun deleteUnreportedFile(path: String)');
    expect(clean.match(/deleteUnreportedFile\(path\)/g)).toHaveLength(2);
    expect(clean).not.toContain('deleteEmptyFile');
    const fn = clean.slice(
      clean.indexOf('private fun deleteUnreportedFile'),
      clean.indexOf('private fun startInner'),
    );
    expect(fn).toContain('File(path).delete()');
    expect(fn).not.toContain('length() <= 0L');
  });
});
