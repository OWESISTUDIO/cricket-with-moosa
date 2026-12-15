/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { cutPlan, type Moment, type Recording } from '../src/engine/clips';
import {
  alignEventTimes,
  AttemptTimeoutError,
  changedEventIndices,
  eventDiff,
  shiftedMomentIndex,
  controlAckRetryable,
  cutErrorRetryable,
  nextReplayAskId,
  remoteReplayFresh,
  withRetries,
} from '../src/engine/replayReliability';

/**
 * FAISAL, 2026-12-14: "replay must succeed every time, however many times
 * shown, 100%". The native half cannot run here, so its guarantees are
 * pinned by source (the replayGraphics.test.ts pattern) and the pure JS
 * halves — cut planning across pieces, retry/timeout discipline, ask ids,
 * remote freshness — are exercised directly, including showing the same
 * moment again and again while every showing closes another piece.
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
const view = read('modules/live-studio/android/src/main/java/expo/modules/livestudio/LiveStudioView.kt');
const highlights = read('modules/live-studio/android/src/main/java/expo/modules/livestudio/Highlights.kt');
const studio = read('src/camera/CameraStudio.tsx');

const T0 = 1_000_000;
const sixAt = (at: number): Moment => ({ index: 3, kind: 'six', at, over: '0.4', label: '6', team: 0 });

describe('the same moment, shown however many times', () => {
  it('stays cuttable after every replay closes another piece', () => {
    // Six at +50s. The first replay closes piece 1 at +60s; each further
    // showing closes the then-current piece 10s later. After six showings
    // the moment is six pieces back — it must still cut whole.
    const moment = sixAt(T0 + 50_000);
    let pieces: Recording[] = [{ path: '/p0.mp4', start: T0, end: T0 + 60_000 }];
    for (let showing = 1; showing <= 6; showing++) {
      const plan = cutPlan([moment], pieces, 9000, 4000);
      // The run-up and tail always come from the moment's own piece.
      expect(plan).toEqual([{ path: '/p0.mp4', segments: [[41_000, 54_000]] }]);
      const last = pieces[pieces.length - 1]!;
      pieces = [
        ...pieces,
        { path: `/p${String(showing)}.mp4`, start: last.end!, end: last.end! + 10_000 },
      ];
    }
  });

  it('a moment spanning the boundary a replay just made cuts from both sides, every time', () => {
    // Six at +58s, replay tap closes the piece at +60s: the +4s tail lives
    // in the next piece. Shown again after more closes, same plan.
    const moment = sixAt(T0 + 58_000);
    const pieces: Recording[] = [
      { path: '/p0.mp4', start: T0, end: T0 + 60_000 },
      { path: '/p1.mp4', start: T0 + 60_000, end: T0 + 70_000 },
      { path: '/p2.mp4', start: T0 + 70_000, end: T0 + 80_000 },
      { path: '/p3.mp4', start: T0 + 80_000, end: T0 + 90_000 },
    ];
    for (let showing = 0; showing < 5; showing++) {
      expect(cutPlan([moment], pieces, 9000, 4000)).toEqual([
        { path: '/p0.mp4', segments: [[49_000, 60_000]] },
        { path: '/p1.mp4', segments: [[0, 2_000]] },
      ]);
    }
  });

  it('duplicate and unsorted recording entries never duplicate or reorder the cut', () => {
    const moment = sixAt(T0 + 50_000);
    const pieces: Recording[] = [
      { path: '/p1.mp4', start: T0 + 60_000, end: T0 + 90_000 },
      { path: '/p0.mp4', start: T0, end: T0 + 60_000 },
      { path: '/p0.mp4', start: T0, end: T0 + 60_000 },
    ];
    expect(cutPlan([moment], pieces, 9000, 4000)).toEqual([
      { path: '/p0.mp4', segments: [[41_000, 54_000]] },
    ]);
  });
});

describe('retry discipline', () => {
  const noSleep = async () => undefined;

  it('a cut that fails twice then succeeds is returned', async () => {
    let calls = 0;
    const out = await withRetries(
      async () => {
        calls++;
        if (calls < 3) throw new Error('Failed to instantiate extractor.');
        return '/replay.mp4';
      },
      { sleep: noSleep },
    );
    expect(out).toBe('/replay.mp4');
    expect(calls).toBe(3);
  });

  it('each attempt gets its own number, so callers can use a fresh file name', async () => {
    const attempts: number[] = [];
    await withRetries(
      async (attempt) => {
        attempts.push(attempt);
        if (attempt < 3) throw new Error('muxer hiccup');
        return attempt;
      },
      { sleep: noSleep },
    );
    expect(attempts).toEqual([1, 2, 3]);
  });

  it('a hung attempt times out and the next attempt runs (busy flag frees)', async () => {
    let calls = 0;
    const out = await withRetries(
      async () => {
        calls++;
        if (calls === 1) return new Promise<string>(() => undefined);
        return 'ok';
      },
      { sleep: noSleep, timeoutMs: 20 },
    );
    expect(out).toBe('ok');
    expect(calls).toBe(2);
  });

  it('permanent failures are not retried', async () => {
    let calls = 0;
    await expect(
      withRetries(
        async () => {
          calls++;
          throw new Error('recording not found');
        },
        { sleep: noSleep, shouldRetry: (e) => cutErrorRetryable(e) },
      ),
    ).rejects.toThrow('recording not found');
    expect(calls).toBe(1);
    expect(cutErrorRetryable(new Error('Failed to instantiate extractor.'))).toBe(true);
    expect(cutErrorRetryable(new AttemptTimeoutError(1000))).toBe(true);
  });

  it('remote replay: lost acks retry, plain refusals do not', () => {
    expect(controlAckRetryable('The owner’s phone is not answering. Its app must be open and online.')).toBe(true);
    expect(controlAckRetryable('Camera phone par Pro active nahi hai — replay Pro se chalta hai.')).toBe(false);
    expect(controlAckRetryable('Open Live camera on the camera phone first.')).toBe(false);
    expect(controlAckRetryable(null)).toBe(false);
  });

  it('ask ids never collide on a fast double tap', () => {
    const ids = new Set(Array.from({ length: 100 }, () => nextReplayAskId(T0)));
    expect(ids.size).toBe(100);
  });

  it('a remote replay order survives a broker reconnect / clock skew', () => {
    expect(remoteReplayFresh(T0, T0 + 45_000)).toBe(true);
    expect(remoteReplayFresh(T0 + 30_000, T0)).toBe(true);
    expect(remoteReplayFresh(T0, T0 + 5 * 60_000)).toBe(false);
  });
});

describe('native replay guarantees (pinned; Kotlin cannot run here)', () => {
  it('an ask during preparing/playing is queued, never refused or dropped', () => {
    expect(view).toContain('pendingReplayAsk = value');
    expect(view).toContain('drainPendingReplay()');
    expect(view).not.toContain('A replay is already being prepared');
  });

  it('not recording right now still replays from finished pieces', () => {
    expect(view).toContain('Cut from history, and get');
    expect(view).toContain('Nothing recorded yet — give the recording a few seconds, then tap Replay.');
    expect(view).not.toContain('Start recording (Live or Record) to show a replay.');
  });

  it('the cut has a fallback ladder and verifies its output before playing', () => {
    expect(view).toContain('fallback ladder');
    expect(view).toContain('Highlights.isReadable(out)');
    expect(view).toContain('replay-$generation-$attemptNo-');
  });

  it('player failures retry, then re-cut once, then fail plainly', () => {
    expect(view).toContain('private fun failReplay(');
    expect(view).toContain('replayPlayAttempts < 2');
    expect(view).toContain('replayRecutDone');
  });

  it('a stalled player is watchdog-ended instead of blocking every replay', () => {
    expect(view).toContain('armReplayWatchdog(generation, playingMs, playing = true)');
    expect(view).toContain('if (replayPlayer != null) endReplay()');
  });

  it('recording is watchdogged for the whole piece, not just its start', () => {
    expect(view).toContain('recording encoder stopped producing video frames');
    expect(view).toContain('main.postDelayed(watchdogTick, 5_000)');
  });

  it('a late-closing piece registers with its own start', () => {
    expect(view).toContain('pieceStarts.remove(path)');
  });

  it('the highlights cutter skips bad pieces and verifies the join', () => {
    expect(highlights).toContain('if (!compatible(formats.getValue(dest), format)) continue');
    expect(highlights).toContain('joined video could not be read');
    expect(highlights).toContain('File(output).delete()');
  });

  it('a hung player prepare retries instead of wedging replayBusy for the match', () => {
    // The preparing watchdog used to return untouched when a player
    // existed, so a prepare that never answered blocked every later tap.
    expect(view).toContain('failReplay("The replay took too long to prepare — tap Replay again.", generation)');
    expect(view).not.toContain('if (replayPlayer != null) return@Runnable');
  });

  it('a cancelled wipe never runs its cover callback (no second, invisible player)', () => {
    expect(view).toContain('override fun onAnimationCancel(animation: android.animation.Animator)');
    expect(view).toContain('if (replayPlayer != null) return');
    // A stale surface removes only its own filter, never the new showing's.
    expect(view).toContain('replayFilter !== filter');
    expect(view).toContain('camera.getGlInterface().removeFilter(filter)');
  });

  it('ending a replay retires its generation, so late callbacks cannot restart it', () => {
    const end = view.slice(view.indexOf('private fun endReplay('));
    expect(end.slice(0, 600)).toContain('replayGeneration++');
  });

  it('the cutter never clamps segments to container duration metadata', () => {
    expect(highlights).not.toContain('minOf(endMs, fileDurationMs)');
    // Sliver widening only for a lone JOINING segment (pass 19B),
    // never duplicating the next piece's opening inside a join.
    expect(highlights).toContain('soleSegment = run {');
    expect(highlights).toContain('if (info.size == 0)');
  });

  it('only the newest piece is waited on; a dead older piece does not delay every replay', () => {
    expect(view).toContain('else if (p.third == newestEnd || p.second == latestStart) still.add(p)');
  });

  it('a moment in a recording gap does not play under its SIX/WICKET label', () => {
    expect(view).toContain('val momentRecorded = endAt <= 0L || history.any {');
    expect(view).toContain('endAt <= it.third + 2_500');
  });

  it('a segment past the file end never writes the tail as the moment', () => {
    // Seeking past EOF lands on the last keyframe; without an in-window
    // video sample the segment is skipped, not filled with the tail.
    expect(highlights).toContain('var hasVideoInWindow = false');
    expect(highlights).toContain('scanT in startUs..endUs');
    expect(highlights).toContain('if (!hasVideoInWindow) continue');
  });

  it('a stale out-wipe cover never ends a newer showing', () => {
    expect(view).toContain('if (hideGeneration == replayGeneration) endReplay()');
    expect(view).not.toContain('runMoment(kind, true) { endReplay() }');
    expect(view).not.toContain('atCover = { endReplay() }');
  });

  it('format source and single-piece fallback rank by actual footage, not requested', () => {
    // A piece whose samples end before its wall-clock span requests a
    // full moment and holds a sliver; as format source it crowded out
    // the incompatible piece with the real action, and as the only
    // fallback piece it failed the whole cut while a valid piece sat
    // unused.
    expect(highlights).toContain('private fun actualFootageMs(');
    expect(highlights).toContain('val measured = usable.map { actualFootageMs(it.first, it.second) }');
    expect(highlights).toContain('.sortedByDescending { actualFootageMs(it.first, it.second).first }');
    expect(highlights).toContain('for (single in singles)');
    // Formats rank by TOTAL compatible footage, not the fullest single
    // piece: one 9s piece at the old encoder settings must not crowd
    // out two 8s pieces at the new ones, and one piece's mic rate must
    // not silence the pieces holding most of the footage between them.
    expect(highlights).toContain('fun groupFootage(');
    expect(highlights).toContain('groupFootage(videoFormats[it]!!, videoFormats, footage)');
    // Audio ranks by actual AUDIO footage: a piece whose mic was off
    // still carries an audio format, and ranking it by video footage
    // let its mic rate win and silence the pieces holding the sound.
    expect(highlights).toContain('groupFootage(joiningAudio[it]!!, joiningAudio, audioFootage)');
    expect(highlights).toContain('joiningAudio[it] != null && audioFootage[it] > 0L');
    // A segment overlapping what the join already wrote from its file
    // locks onto the next keyframe, never replaying the span.
    expect(highlights).toContain('writtenVideoEndByPath[inputKey]?.takeIf { it >= lockUs }');
  });

  it('replay spans keep window order when one file is interrupted by another', () => {
    // A piece stamped closed after its successor ended covers again once
    // the successor runs out; grouping all its spans by path played the
    // later span before the successor's middle span.
    expect(view).toContain('Consecutive spans from one file group into one entry');
    expect(view).not.toContain('byPath.getOrPut(piece.first)');
    // And a segment stops where the successor starts: claiming the
    // successor's span on the old piece's stamped end ran off its real
    // frames and lost the successor's action.
    expect(view).toContain('val to = minOf(end, piece.third, takeover)');
  });

  it('a timed-out whole-match join cannot corrupt its own retry', () => {
    // The native join is not cancelled by the JS timeout: writing every
    // attempt to the cache name let the retry delete/re-mux the file the
    // timed-out attempt was still writing. Attempts write working names
    // and only a finished join is moved onto the cache name.
    const matchVideo = read('src/store/matchVideo.ts');
    expect(matchVideo).toContain('-part${String(attempt)}-');
    expect(matchVideo).toContain('moveVideoFile(made, out)');
    expect(matchVideo).not.toContain('makeHighlightsReliable(fullVideoPlan(m), () => out)');
  });

  it('a large-but-unreadable joined video is rejoined, never reused forever', () => {
    const matchVideo = read('src/store/matchVideo.ts');
    const moduleKt = read('modules/live-studio/android/src/main/java/expo/modules/livestudio/LiveStudioModule.kt');
    expect(moduleKt).toContain('AsyncFunction("isReadableVideo")');
    expect(matchVideo).toContain('joinedReadable !== false');
    expect(matchVideo).toContain("readable(only.path)) === false");
  });

  it('the in-app player says when a video cannot be played, with a retry', () => {
    const player = read('src/scoring/VideoPlayer.tsx');
    expect(player).toContain("player.addListener('statusChange'");
    // Status is re-read after subscribing: an error emitted between the
    // first render and the effect was lost, leaving a spinner over a
    // dead player with no retry. A new path gets a fresh player/status,
    // and a double-tapped retry cannot race itself.
    expect(player).toContain('setStatus(player.status);');
    expect(player).toContain('<Player key={path} path={path} />');
    expect(player).toContain('if (retrying.current) return;');
    expect(player).toContain("status === 'error'");
    expect(player).toContain('replaceAsync(fileUri(path))');
    // A retry landing after the modal closed must not play a released
    // player or set state on the unmounted component.
    expect(player).toContain('if (!mounted.current) return;');
  });

  it('pass 17B: the cut lock seeks with only video selected', () => {
    // AAC samples are sync samples: seeking with audio selected can
    // land a breath before the segment start instead of on the video
    // keyframe at/before it, and the lock then waited for the NEXT
    // keyframe — cutting away the segment head (the shot itself in a
    // sliver segment). Land on the keyframe, then re-select audio.
    expect(highlights).toContain('ex.unselectTrack(audioTrack)');
    expect(highlights).toContain('val lockUs = ex.sampleTime');
    // Pass 18: the re-seek uses lockUs directly — a negative (EOF) lock
    // now skips the segment instead of re-seeking to 0.
    expect(highlights).toContain('ex.seekTo(lockUs, MediaExtractor.SEEK_TO_PREVIOUS_SYNC)');
  });

  it('pass 17B: audio footage measures late-joining and early-stopping mics', () => {
    // First scan cap covers a whole 13 s moment segment, audio found
    // only at the end still counts, and audio that stopped before the
    // final GOP is sought for instead of measuring as 1 ms — each of
    // these ranked a sounding piece silent in the audio-format choice.
    // (Pass 18 replaced the bounded probe-back walk with an audio-only
    // seek, which lands on the true last frame however early it stopped.)
    expect(highlights).toContain('t > startUs + 15_000_000L');
    expect(highlights).toContain('var sawAudioAtEnd = false');
    expect(highlights).toContain('if (t in firstAudio..endUs && t > lastAudio) lastAudio = t');
  });

  it('pass 18B: footage seeks per track, so neither track measures 1 ms', () => {
    // Audio outliving the video (encoder stalled, mic kept going) made
    // the both-tracks end seek land on an audio sync near the end: no
    // video frame was seen there and the piece measured 1 ms of video,
    // losing the format source to a fraction of the action. A mic
    // joining minutes into a long segment was credited only the final
    // GOP's span. Both now seek with only that track selected.
    expect(highlights).toContain('if (firstVideo >= 0L && lastVideo <= firstVideo)');
    expect(highlights).toContain('if (audio >= 0) ex.unselectTrack(audio)');
    expect(highlights).toContain('if (t <= endUs && t < firstAudio) firstAudio = t');
    expect(highlights).not.toContain('120_000_000L');
  });

  it('pass 18B: a lock seek with no keyframe skips, never writes from file start', () => {
    // An EOF lock (sampleTime -1) re-seeked audio to 0 and the segment
    // wrote the recording from its start under the moment's label; a
    // keyframe past the segment end means its frames cannot decode.
    expect(highlights).toContain('if (lockUs < 0L || lockUs > endUs)');
    expect(highlights).not.toContain('ex.seekTo(maxOf(0L, lockUs)');
    // A corrupt end-before-start entry is not widened into a sliver of
    // whatever followed, and the cutter never deletes its own input.
    expect(highlights).toContain('if (rawEndMs < startMs) continue');
    expect(highlights).toContain('requireOutputNotPiece(parts, output)');
  });

  it('pass 18B: a replay window of only sliver spans keeps them all', () => {
    // First+last alone (rapid piece restarts) was a half-second
    // jump-cut missing the shot's run-up from the middle.
    expect(view).toContain('if (spans.all { it.third - it.second <= 300 })');
  });

  it('pass 19B: a still-finishing last piece is waited for, never silently dropped', () => {
    // Closing the camera stamps the open piece closed while its muxer
    // may still be finishing: cuts made in that breath skipped it —
    // highlights lost the last moments with no word, the gallery
    // whole-match copy lost its ending, and a join missing its tail
    // was cached under the full piece set's stamp and reused forever.
    const videoFiles = read('src/store/videoFiles.ts');
    const matchVideo = read('src/store/matchVideo.ts');
    const videoHighlights = read('src/scoring/VideoHighlights.tsx');
    const playerVideos = read('src/scoring/PlayerVideos.tsx');
    expect(videoFiles).toContain('export async function waitForReadableVideos(');
    // Only the newest piece can still be finishing; older unreadable
    // pieces are reported at once so the cut is called partial.
    expect(videoFiles).toContain('const waiting = waitPaths?.length');
    // A partial join is handed out uncached; the next watch re-joins.
    expect(matchVideo).toContain('finishingPiecePaths(pieces, plan.map((x) => x.path))');
    expect(matchVideo).toContain('if (unreadable.length || missingPiece || vanished || nowUnreadable) return { path: made, partial: true };'); // 39B: partial now signalled, still uncached
    // Highlights say the cut is partial instead of presenting it whole.
    expect(videoHighlights).toContain('unreadable.length > 0');
    expect(playerVideos).toContain('unreadable.length > 0');
    expect(videoHighlights).toContain('Some recording files could not be read');
    // The gallery keeper joins with the same sweep plan as Watch:
    // joining every piece whole duplicated a late-stamped piece's
    // claimed overlap over its successor.
    expect(studio).toContain('const plan = fullVideoPlan(m);');
    expect(studio).toContain('finishingPiecePaths(pieces, plan.map((x) => x.path))');
    expect(studio).not.toContain('segments: [[0, (r.end ?? r.start) - r.start]]');
    // The break reel waits too: a partial reel cached under its plan
    // key played unchanged for the whole break.
    expect(studio).toContain('finishingPiecePaths(recordings, plan.map((x) => x.path))');
  });

  it('pass 19B: cutter output guards are canonical and the fallback temp cannot name a piece', () => {
    // String equality missed an output reaching a piece through a
    // symlinked dir or ./ segment; the single-piece fallback's temp
    // name could itself be a piece, which the fallback then deleted.
    expect(highlights).toContain('File(path).canonicalPath');
    expect(highlights).toContain('while (parts.any { canonical(it.first) == canonical(temp) })');
    // A lone joining sliver widens even when an incompatible piece
    // also carries a segment the cut was always going to skip.
    expect(highlights).toContain('if (videoFormats[index]?.let { v -> compatible(f, v) } != true) continue');
    expect(highlights).not.toContain('val soleSegment = usable.sumOf { it.second.size } == 1');
  });

  it('pass 20B: a join missing a deleted piece is never cached as the whole match', () => {
    // waitForReadableVideos only reports present-but-unreadable files:
    // a missing/zero-byte piece was skipped by the cutter and the
    // partial join still moved onto the cache name, reused forever.
    const matchVideo = read('src/store/matchVideo.ts');
    expect(matchVideo).toContain('const missingPiece = plan.some(');
    expect(matchVideo).toContain('if (unreadable.length || missingPiece || vanished || nowUnreadable) return { path: made, partial: true };'); // 39B: partial now signalled, still uncached
  });

  it('pass 20B: player highlights wait on the finishing match, not the first-appearing one', () => {
    // Plan groups by match; waitForReadableVideos waits on the plan's
    // last piece. First-appearance grouping put an older match last
    // whenever a resumed match's early moments came first, so the
    // still-finishing piece was never waited for.
    const playerVideos = read('src/scoring/PlayerVideos.tsx');
    expect(playerVideos).toContain('const matchOrder =');
    expect(playerVideos).toContain('const plan = matchOrder.flatMap(');
  });

  it('pass 20B: lone-sliver widening names one segment and ignores dead joining segments', () => {
    // A joining segment past its piece's real sample end held nothing
    // but still counted, leaving the lone sliver un-widened; and the
    // widening applied to every segment, resurrecting the dead
    // segment's following action.
    expect(highlights).toContain('actualFootageMs(usable[index].first, listOf(segment)).first <= 0L');
    expect(highlights).toContain('if (found != null) return@run null');
    expect(highlights).toContain('soleSegment == Pair(pieceIndex, segmentIndex)');
    // The cut buffer grows from the sample's own size: a too-small
    // buffer does not reliably throw BufferOverflowException.
    expect(highlights).toContain('val sampleBytes = ex.sampleSize');
  });

  it('pass 20B: a break reel whose last piece is still finishing retries, not caches partial', () => {
    // The plan does not change when the piece becomes readable, so a
    // partial reel cached under it played unchanged for the whole break.
    expect(studio).toContain('cyc.partialRetries < 2');
    expect(studio).toContain("throw new Error('break reel piece still finishing')");
  });

  it('pass 21B: the wait names the finishing pieces, not the plan last piece', () => {
    // A predecessor stamped closed after its successor ended resumes at
    // the plan's end: waiting on the last plan piece waited on it and
    // dropped the successor the camera just closed, in highlights, the
    // whole-match join, the gallery keeper and the break reel alike.
    // The native replay cut already waits on latest-start/latest-end.
    const videoFiles = read('src/store/videoFiles.ts');
    const videoHighlights = read('src/scoring/VideoHighlights.tsx');
    const playerVideos = read('src/scoring/PlayerVideos.tsx');
    expect(videoFiles).toContain('waitPaths?: readonly string[]');
    expect(videoHighlights).toContain('finishingPiecePaths(recordings, usable.map((x) => x.path))');
    expect(playerVideos).toContain('finishingPiecePaths([...recs.values()].flat(), usablePlan.map((x) => x.path))');
    // The break partial-retry asks about the finishing pieces too, not
    // the plan's last piece, or a partial reel was cached whole-break.
    expect(studio).toContain('unreadable.some((path) => waitPaths.includes(path))');
    expect(studio).not.toContain('unreadable.includes(plan[plan.length - 1]?.path');
  });

  it('pass 21B: sole-sliver widening is per segment, and opening audio is not clipped', () => {
    // One piece holding a live sliver plus a dead segment measured
    // footage as a piece, so both counted and the sliver never widened.
    expect(highlights).toContain('actualFootageMs(usable[index].first, listOf(segment))');
    // Audio stored ahead of the locking keyframe was skipped while
    // waiting for the lock, clipping every segment's opening sound.
    expect(highlights).toContain('val preLockAudio = ArrayList<Pair<Long, ByteArray>>()');
    // Pass 22B: the flush runs on the first write of either track, not
    // only after the locking keyframe (which a resume lock drops).
    expect(highlights).toContain('fun flushPreLockAudio()');
    expect(highlights).toContain('if (audioT < segStart) continue');
  });

  it('pass 21B: working join files are swept, never the one just handed out', () => {
    // A partial join handed out under its -part working name (and every
    // timed-out attempt) matched no stamp, so the stale sweep never saw
    // it and each partial Watch left a full-size copy in the cache.
    const matchVideo = read('src/store/matchVideo.ts');
    const videoFiles = read('src/store/videoFiles.ts');
    expect(matchVideo).toContain('deleteStaleJoinedVideos(m.setup.id, name, joined.path)'); // 39B: joined carries {path, partial}
    expect(videoFiles).toContain('joinedVideoStampKey(n, matchId) === keepKey');
    expect(videoFiles).toContain('canonicalTrim(n) === keepBase'); // 36B: keepBase/keepName and the listing name are all canonicalTrimmed (format chars + wider whitespace than trim) — stale pin, sweep behaviour unchanged-or-safer
    // A duplicate booking of one piece counted its file twice against
    // the reuse bar, so a whole join was re-made on every Watch.
    expect(matchVideo).toContain('[...new Set(pieces.map((p) => p.path))]');
  });

  it('pass 17B: replay window keeps its first and last sliver spans', () => {
    // Dropping every <=300 ms span truncated the replay just before
    // the shot when the final span was short, and a window of only
    // short spans (rapid restarts) cut nothing at all. Only interior
    // slivers drop now.
    expect(view).toContain('index == 0 || index == spans.lastIndex || span.third - span.second > 300');
    expect(view).not.toContain('if (to - t > 300)');
  });
});

describe('camera screen guarantees', () => {
  it('every replay ask carries a unique id', () => {
    expect(studio).toContain('id: nextReplayAskId()');
    expect(studio).not.toContain('id: Date.now(), seconds: 10');
  });

  it('an old piece closing never hides the Replay tool mid-recording', () => {
    expect(studio).toContain("if (r.state === 'started') setRecording(true);");
    expect(studio).not.toContain("setRecording(r.state === 'started')");
  });

  it('the break reel retries instead of giving up for the whole break', () => {
    expect(studio).toContain('setBreakRetryTick');
    expect(studio).toContain('makeHighlightsReliable(');
    // The break is detected from the next innings awaiting its openers
    // (current.closed is never true there) and the reel cuts the
    // finished innings' moments — both gates used to make it unplayable.
    expect(studio).toContain('const atBreak = atInningsBreak(state);');
    expect(studio).toContain('breakReelMoments(match.setup, events, times, state)');
    expect(studio).not.toContain('const atBreak = !state.result && state.current.closed;');
  });
});

describe('pass 16C: event alignment across edit-ball insert/remove', () => {
  it('diff aligns the shared suffix after an inserted batter event', () => {
    // Ball edited into a wicket: [dot, six] -> [wicket, batter, six].
    expect(eventDiff(['dot', 'six'], ['wicket', 'batter', 'six'])).toEqual({ prefix: 0, prevEnd: 1, nextEnd: 2 });
    // Wicket edited away: [wicket, batter, six] -> [runs, six].
    expect(eventDiff(['wicket', 'batter', 'six'], ['runs', 'six'])).toEqual({ prefix: 0, prevEnd: 2, nextEnd: 1 });
    // Plain append / undo.
    expect(eventDiff(['a'], ['a', 'b'])).toEqual({ prefix: 1, prevEnd: 1, nextEnd: 2 });
    expect(eventDiff(['a', 'b'], ['a'])).toEqual({ prefix: 1, prevEnd: 2, nextEnd: 1 });
  });
  it('moment index shifts with its record and dies only with its own ball', () => {
    expect(shiftedMomentIndex(['dot', 'six'], ['wicket', 'batter', 'six'], 1)).toBe(2); // the six moved right
    expect(shiftedMomentIndex(['dot', 'six'], ['wicket', 'batter', 'six'], 0)).toBe(0); // edited ball itself
    expect(shiftedMomentIndex(['wicket', 'batter', 'six'], ['runs', 'six'], 2)).toBe(1);
    expect(shiftedMomentIndex(['wicket', 'batter', 'six'], ['runs', 'six'], 0)).toBe(0); // wicket -> runs keeps index
    expect(shiftedMomentIndex(['six', 'dot'], ['dot'], 0)).toBeNull(); // moment ball deleted
    expect(shiftedMomentIndex(['six', 'dot'], ['dot'], 1)).toBe(0);
  });
  it('an edit and the next ball in ONE snapshot still align by record', () => {
    // A reconnecting camera gets only the retained latest snapshot: the
    // wicket->runs edit (batter removed) and a new ball arrive together.
    // The diff region then runs to the end, so the six kept its old index
    // (pointing at the new ball) and every stamp after the edit slid.
    const prev = ['wicket', 'batter', 'dot', 'six'];
    const next = ['runs', 'dot', 'six', 'ball2'];
    expect(changedEventIndices(prev, next)).toEqual([0, 3]);
    expect(shiftedMomentIndex(prev, next, 3)).toBe(2);
    expect(alignEventTimes(prev, next, [100, 100, 200, 300], 999)).toEqual([100, 200, 300, 999]);
    // Edit creating a moment coalesced with a new ball: the edited ball
    // is in the changed set even though the delivery count moved forward.
    expect(changedEventIndices(['dot', 'dot2'], ['six', 'dot2', 'dot3'])).toEqual([0, 2]);
    // A plain append changes only the appended record — no old moment
    // is resurrected by the scan.
    expect(changedEventIndices(['six', 'dot'], ['six', 'dot', 'dot2'])).toEqual([2]);
  });
  it('stamps keep original times across edits; only appends get the append stamp', () => {
    // Insert batter mid-match: later stamps do not shift by one ball.
    expect(alignEventTimes(['dot', 'six'], ['wicket', 'batter', 'six'], [100, 200], 999)).toEqual([100, 100, 200]);
    // Remove batter: the six keeps its own stamp.
    expect(alignEventTimes(['wicket', 'batter', 'six'], ['runs', 'six'], [100, 100, 200], 999)).toEqual([100, 200]);
    // Delete a ball before the six.
    expect(alignEventTimes(['dot', 'six'], ['six'], [100, 200], 999)).toEqual([200]);
    // Append (arrival stamp) and late-join seed (0).
    expect(alignEventTimes(['a'], ['a', 'b', 'c'], [100], 999)).toEqual([100, 999, 999]);
    expect(alignEventTimes([], ['a', 'b'], [], 0)).toEqual([0, 0]);
    // Edit + append coalesced: edited keeps its stamp, new ball is stamped now.
    expect(alignEventTimes(['a', 'b'], ['a', 'b2', 'c'], [100, 200], 999)).toEqual([100, 200, 999]);
    // Undo truncates.
    expect(alignEventTimes(['a', 'b'], ['a'], [100, 200], 999)).toEqual([100]);
  });
});
