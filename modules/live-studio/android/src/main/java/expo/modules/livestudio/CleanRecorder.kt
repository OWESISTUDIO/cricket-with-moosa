package expo.modules.livestudio

import android.media.MediaCodec
import android.media.MediaFormat
import android.media.MediaMuxer
import android.os.Handler
import android.os.Looper
import com.pedro.common.AudioCodec
import com.pedro.common.TimeUtils
import com.pedro.common.VideoCodec
import com.pedro.encoder.video.FormatVideoEncoder
import com.pedro.encoder.video.GetVideoData
import com.pedro.encoder.video.VideoEncoder
import com.pedro.library.base.recording.RecordController
import java.io.File
import java.nio.ByteBuffer
import java.util.concurrent.atomic.AtomicInteger

/**
 * The phone's ONLY match recording: one MP4 per piece holding the main
 * camera's own graded picture — no scoreboard, no graphics, no sponsor-ad
 * picture and no second-angle feed baked in — plus the encoded sound handed
 * to CleanOnlyRecordController. The composited broadcast picture is streamed
 * but never recorded locally (FAISAL's option 2, 2026-12-11); when the match
 * is streamed to YouTube, that graphics version is YouTube's VOD. Replays,
 * highlights, ball-speed measurement and the saved match video all use these
 * clean pieces, so action covered by an ad on the stream still replays as the
 * action itself.
 *
 * How it is fed: a CleanTapFilter sits first in the GL chain and draws the
 * graded camera picture into this recorder's VideoEncoder; the encoded frames
 * and the camera's encoded audio are muxed here, one muxer per piece. The tap
 * is under the replay and ad filters, so neither is burned into the local
 * file, and nothing in the ad, graphic or replay paths pauses or replaces
 * this recording: it runs straight through them, so action an ad covered on
 * the stream is in the file at its true time. The one leak was sound — the
 * stream's encoded audio carries a sponsor ad's, a replay's or a graphic
 * whoosh's file audio in place of the mic — so while file audio is on the
 * stream those audio frames are dropped here (see [dropAudio]): the replay of
 * a wicket taken during an ad shows the wicket, with a silent span where the
 * ad's sound was, never the ad itself. The gap keeps its place on the piece
 * timeline (the next mic frame's PTS jumps by the dropped span), so picture
 * and sound stay aligned.
 *
 * Failure honesty: a piece that cannot start records why in
 * [takeStartFailure] (the controller turns it into a recording failure at
 * once), and one that dies mid-piece closes at the failure point and reports
 * through [onFailed]. There is no composited fallback recording to hide it.
 */
class CleanRecorder {
  /** The view turns these into the app's recording stopped/failed events.
   *  The piece's own start rides along, captured here at the close: a piece
   *  that fails during startRecord can close before the view has stamped
   *  its start anywhere, and registering it then used the PREVIOUS piece's
   *  start (or zero), poisoning its span in the replay history. */
  @Volatile
  var onPieceClosed: ((path: String, start: Long, end: Long, failed: Boolean) -> Unit)? = null

  /** The failed piece's own recorded span rides along, captured at its
   *  close: the view counted short failures from whichever piece had
   *  closed most recently when this landed on main, so a successor that
   *  started and closed in between lent the failure its duration — a
   *  long successor hid a run of short deaths, a short one counted a
   *  long piece's death toward the warning. */
  @Volatile
  var onFailed: ((message: String, pieceDurationMs: Long) -> Unit)? = null

  /** The camera library's record listener, forwarded muxer status/errors. */
  @Volatile
  var statusListener: RecordController.Listener? = null

  @Volatile
  private var stoppedReportedPath: String? = null

  private data class Config(val width: Int, val height: Int, val fps: Int, val bitrate: Int, val rotation: Int)

  @Volatile
  private var config: Config? = null

  /** The encoder the tap filter draws the camera picture into; null between pieces. */
  @Volatile
  var activeEncoder: VideoEncoder? = null
    private set

  /** The tap filter encodes only while a recording piece is meant to be running. */
  @Volatile
  var tapArmed = false
    private set

  private val main = Handler(Looper.getMainLooper())

  /** Serialises piece start/stop transitions. Sample writing uses [muxerLock]
   *  only, and [failPiece] never blocks on either lock (see there), so the
   *  encoder/audio/GL threads can never deadlock against a stop. */
  private val pieceLock = Any()

  /** True only between the piece timeline being stamped and the encoder
   *  being stopped. Samples outside that window are dropped, never muxed:
   *  audio arriving while the recording encoder is still being prepared
   *  used to be rebased against the PREVIOUS piece's timeline (or, on the
   *  first piece, against a zero start — a PTS hours into the file), which
   *  poisoned the piece: the muxer then rejected every later audio frame
   *  for going backwards, the container duration was absurd, and closing
   *  the muxer could fail outright, leaving an unreadable file and a
   *  replay that said the recording had not saved. */
  @Volatile
  private var accepting = false

  // Own muxer, video-first (FAISAL, 2026-12-14 evening: front camera +
  // instant replay ON still gave "Recording did not save" — root was not
  // the lens). The stock AndroidMuxerRecordController waits for BOTH
  // tracks' formats before writing a byte; with the mic off / audio
  // encoder not running, the audio format never arrives, the file stays
  // an empty shell and every piece is "missing", replay "not ready".
  // Here the video track alone starts the muxer. Audio joins when its
  // format is known — at piece start, or within a grace after the
  // video format (the stream audio encoder often reports its format a
  // beat after the recording encoder; starting the muxer instantly made
  // those pieces silently video-only). After the grace the piece is
  // honestly video-only rather than empty: a mic switched on minutes
  // later cannot join a started MP4 muxer, so that piece stays silent
  // and the next piece carries the sound.
  private var muxer: MediaMuxer? = null
  private val muxerLock = Any()
  private var videoTrack = -1
  private var audioTrack = -1
  @Volatile private var writtenVideo = 0L
  @Volatile private var submitted = 0L
  @Volatile private var reduceLoad = false

  fun hasVideoSamples() = writtenVideo >= 2L
  fun tapSubmitted(encoder: VideoEncoder) {
    if (activeEncoder === encoder) submitted++
  }
  fun hasInput() = submitted > 0L || tapFailure != null

  @Volatile private var tapFailure: String? = null
  @Volatile var lastCloseError: String? = null
    private set

  fun noteTapFailure(encoder: VideoEncoder, reason: String) {
    if (encoder === activeEncoder) tapFailure = reason
  }

  private fun videoWritten() {
    writtenVideo++
    consecutiveVideoWriteFailures = 0
    tapFailure = null
  }
  @Volatile
  private var muxerStarted = false
  private val pendingSamples = ArrayList<Triple<Boolean, ByteArray, MediaCodec.BufferInfo>>()
  private var pendingBytes = 0L

  /** Caller holds muxerLock. */
  private fun clearPendingLocked() {
    pendingSamples.clear()
    pendingBytes = 0L
  }
  private var audioGrace: Runnable? = null

  /** Consecutive video samples the muxer refused. One bad sample must not
   *  kill the piece, but a run of them is the storage dying (disk full,
   *  card removed): swallowing those forever left a truncated file that
   *  was still reported as a finished recording, and replay/highlights
   *  only discovered the corruption at cut time. A run fails the piece
   *  honestly so the view restarts recording and warns with the reason. */
  private var consecutiveVideoWriteFailures = 0

  /** Writes one sample; true when it was muxed or buffered for the muxer
   *  start. The watchdog counts only accepted video frames, so a piece
   *  whose muxer is dead no longer looks healthy. */
  private fun writeSample(isAudio: Boolean, buffer: ByteBuffer, info: MediaCodec.BufferInfo): Boolean {
    var failure: String? = null
    var failurePath: String? = null
    var accepted = false
    synchronized(muxerLock) {
      val m = muxer
      val track = if (isAudio) audioTrack else videoTrack
      if (m != null && !(muxerStarted && track < 0)) {
        if (!muxerStarted) {
          // Count AND bytes: 600 pending frames before the muxer
          // starts (video format late, audio grace) at 1080p
          // sizes held hundreds of MB and OOMed — an Error the
          // catches here cannot turn into a failed piece. New
          // samples drop past the cap; the head (first keyframe)
          // is kept, and the muxer-not-started watchdog fails a
          // piece whose format never arrives.
          if (pendingSamples.size < 600 && pendingBytes + info.size <= 32L * 1024 * 1024) {
            // Guarded like the started-muxer write below: the copy's
            // position/limit/get threw on a malformed buffer straight
            // into the encoder/audio thread that delivered the sample,
            // where the started branch counts the same refusal toward
            // failing the piece honestly.
            try {
              // Bounded: a malformed huge size allocated at once and
              // OOMed (an Error the catch below cannot count).
              if (info.size < 0 || info.size > 32 * 1024 * 1024) throw IllegalArgumentException("sample too large")
              val copy = ByteArray(info.size)
              val dup = buffer.duplicate()
              dup.position(info.offset); dup.limit(info.offset + info.size); dup.get(copy)
              val bi = MediaCodec.BufferInfo()
              bi.set(0, info.size, info.presentationTimeUs, info.flags)
              pendingSamples.add(Triple(isAudio, copy, bi))
              pendingBytes += info.size
              if (isAudio && videoTrack >= 0 && audioFormat != null) {
                failure = startMuxerLocked()
                if (failure != null) failurePath = activePath
              }
              accepted = true
            } catch (e: Exception) {
              if (!isAudio && ++consecutiveVideoWriteFailures >= 30) {
                failure = "recording could not be written (storage full?): ${e.message?.takeIf { it.isNotBlank() } ?: e.javaClass.simpleName}"
                failurePath = activePath
              }
            }
          }
        } else {
          try {
            val dup = buffer.duplicate()
            dup.position(info.offset); dup.limit(info.offset + info.size)
            val bi = MediaCodec.BufferInfo()
            bi.set(0, info.size, info.presentationTimeUs, info.flags)
            m.writeSampleData(track, dup.slice(), bi)
            if (!isAudio) videoWritten()
            accepted = true
          } catch (e: Exception) {
            if (!isAudio && ++consecutiveVideoWriteFailures >= 30) {
              failure = "recording could not be written (storage full?): ${e.message?.takeIf { it.isNotBlank() } ?: e.javaClass.simpleName}"
              failurePath = activePath
            }
          }
        }
      }
    }
    // The piece is named from inside the lock, where the muxer that refused
    // the samples was still installed: by the time this runs that piece may
    // have closed for a replay and a successor started, and the failure must
    // not land on the successor. failPiece only claims and spawns its stop
    // thread, so entering it while a caller holds muxerLock (the sample
    // paths below) cannot deadlock — the stop waits for the lock.
    val failedPath = failurePath
    failure?.let { if (failedPath != null) failPiece(it, failedPath) }
    return accepted
  }

  /** Starts the muxer and flushes buffered samples. Caller holds
   *  [muxerLock]. Returns an error to fail the piece with, or null. */
  private fun startMuxerLocked(): String? {
    val m = muxer ?: return null
    if (muxerStarted || videoTrack < 0) return null
    return try {
      // A format alone does not guarantee any AAC packets (muted mic,
      // file audio suppressed). An empty track can break MP4 finalization.
      if (audioWanted && pendingSamples.any { it.first }) {
        audioFormat?.let { try { audioTrack = m.addTrack(it) } catch (_: Exception) { audioTrack = -1 } }
      }
      m.start()
      muxerStarted = true
      val pending = ArrayList(pendingSamples)
      clearPendingLocked()
      for ((isAudio, bytes, bi) in pending) {
        val track = if (isAudio) audioTrack else videoTrack
        if (track >= 0 && (bi.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG) == 0) {
          try {
            m.writeSampleData(track, ByteBuffer.wrap(bytes), bi)
            if (!isAudio) videoWritten()
          } catch (e: Exception) {
            if (!isAudio && ++consecutiveVideoWriteFailures >= 30) {
              return "recording could not be written (storage full?): ${e.message?.takeIf { it.isNotBlank() } ?: e.javaClass.simpleName}"
            }
          }
        }
      }
      null
    } catch (e: Exception) {
      "recording muxer could not start: ${e.message?.takeIf { it.isNotBlank() } ?: e.javaClass.simpleName}"
    }
  }

  @Volatile
  private var audioFormat: MediaFormat? = null
  private var videoCodec: VideoCodec = VideoCodec.H264
  private var audioCodec: AudioCodec = AudioCodec.AAC

  @Volatile
  private var activePath: String? = null

  /** Bumped for every piece (and on teardown). Each piece's encoder gets its
   *  own GetVideoData stamped with the generation: Pedro's encoder callbacks
   *  are async, so a stopped encoder can still deliver a late format/frame
   *  after its successor piece has started — without the stamp that stale
   *  format added the successor's video track (at the old piece's size,
   *  after a step-down) and the real format was then ignored, corrupting
   *  the file, and stale frames were muxed into the new piece. */
  @Volatile
  private var pieceGeneration = 0

  /** False for a VIDEO-only piece (the camera had no audio encoder): no
   *  audio track is added then, instead of an empty track no sample ever
   *  fills, which some extractors/players refuse. */
  @Volatile
  private var audioWanted = true

  /** Generation of the piece whose failure has already been claimed.
   *  A plain boolean reset at piece start was claimable by a delayed
   *  failure report for the PREVIOUS piece after its successor started:
   *  the successor's real failure then found the flag already set and was
   *  never stopped or reported. Stamping the claim with the generation
   *  makes a stale claim harmless to the next piece. */
  private val failedGeneration = AtomicInteger(-1)

  private fun claimFailure(generation: Int): Boolean {
    while (true) {
      val claimed = failedGeneration.get()
      // Never backwards: a stale report for an older piece, delayed
      // past its successor's start AND failure claim, CASed the claim
      // back to the old generation — the successor's close then read
      // as not-failed (its empty file warned as not recovering) even
      // though its failure was already being recovered.
      if (claimed >= generation) return false
      if (failedGeneration.compareAndSet(claimed, generation)) return true
    }
  }

  @Volatile
  private var startFailure: String? = null

  /*
   * Piece timeline (root cause, 2026-12-13): the clean video encoder restarts
   * for every piece, so its PTS restarts near zero, while the audio handed in
   * here comes from the stream audio encoder, whose PTS keeps counting from
   * whenever that encoder started — possibly an hour earlier. The stock muxer
   * rebases BOTH tracks against the first frame it sees and clamps negatives
   * to 0, so every piece after the first was muxed with one track pinned at 0
   * or offset by the whole stream age: wrong duration, frozen/seconds-long
   * files, and replay cuts that could not be read. Both tracks are therefore
   * shifted onto one piece timeline here, anchored by arrival wall-clock, and
   * kept strictly monotonic per track before the muxer ever sees them.
   *
   * The anchor is not one-shot (2026-12-15 audit): an encoder can restart
   * INSIDE a piece — live toggled off/on while record-only keeps the piece
   * running, the mic/audio encoder restarted, the camera reopened for a
   * lens switch. Its PTS then restarts near zero (or jumps), and the old
   * monotonic clamp crawled that track forward 1 ms per frame: minutes of
   * sound crushed into the piece's last second, A/V desync, interleaving
   * the muxer could refuse at close. A track whose PTS goes backwards, or
   * resumes seconds behind wall-clock after a matching arrival gap (a
   * paused encoder), or jumps seconds ahead of wall-clock, is therefore
   * re-anchored to wall-clock — the gap stays at its true place on the
   * piece timeline, exactly like a dropped ad-audio span.
   */
  @Volatile private var pieceStartWallUs = 0L
  /** [pieceStartWallUs] as wall-clock ms: the instant file time 0 stands for. */
  @Volatile private var pieceStartWallMs = 0L
  /** Wall-clock ms when the last video frame reached the muxer: where the
   *  piece's picture actually ends, whatever the muxer drain does after. */
  @Volatile private var lastVideoFrameWallMs = 0L
  @Volatile private var audioPtsOffsetUs: Long? = null
  @Volatile private var videoPtsOffsetUs: Long? = null
  @Volatile private var lastAudioPtsUs = -1L
  @Volatile private var lastVideoPtsUs = -1L
  @Volatile private var lastAudioArrivalUs = 0L
  @Volatile private var lastVideoArrivalUs = 0L

  private fun rebase(info: MediaCodec.BufferInfo, isAudio: Boolean): MediaCodec.BufferInfo {
    val copy = MediaCodec.BufferInfo()
    copy.set(info.offset, info.size, info.presentationTimeUs, info.flags)
    if ((info.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG) != 0) {
      copy.presentationTimeUs = 0L
      return copy
    }
    val nowUs = System.nanoTime() / 1000L
    val elapsedUs = (nowUs - pieceStartWallUs).coerceAtLeast(0L)
    val lastArrivalUs = if (isAudio) lastAudioArrivalUs else lastVideoArrivalUs
    val arrivalGapUs = if (lastArrivalUs == 0L) 0L else nowUs - lastArrivalUs
    if (isAudio) lastAudioArrivalUs = nowUs else lastVideoArrivalUs = nowUs
    var offset = if (isAudio) {
      audioPtsOffsetUs ?: (info.presentationTimeUs - elapsedUs).also { audioPtsOffsetUs = it }
    } else {
      videoPtsOffsetUs ?: (info.presentationTimeUs - elapsedUs).also { videoPtsOffsetUs = it }
    }
    var pts = info.presentationTimeUs - offset
    val last = if (isAudio) lastAudioPtsUs else lastVideoPtsUs
    val restarted = pts <= last - 500_000L
    val resumedAfterPause = elapsedUs - pts > 2_000_000L && arrivalGapUs > 2_000_000L
    val jumpedAhead = pts - elapsedUs > 2_000_000L
    if (restarted || resumedAfterPause || jumpedAhead) {
      offset = info.presentationTimeUs - elapsedUs
      if (isAudio) audioPtsOffsetUs = offset else videoPtsOffsetUs = offset
      pts = elapsedUs
    }
    pts = pts.coerceAtLeast(0L)
    if (pts <= last) pts = last + 1000L
    if (isAudio) lastAudioPtsUs = pts else lastVideoPtsUs = pts
    copy.presentationTimeUs = pts
    return copy
  }

  /** The stream picture's settings, so the clean recording starts at full quality. Called before every start. */
  fun configure(width: Int, height: Int, fps: Int, bitrate: Int, rotation: Int) {
    config = Config(width, height, fps, bitrate, rotation)
    // A new attempt: any pending step from before this configure is
    // already reflected in the bitrate just configured (the view caps
    // it by the current thermal level), so it must not be re-applied;
    // a step landing AFTER this point is stashed for this piece.
    synchronized(bitrateLock) {
      pendingBitrate = 0
      starting = true
    }
  }

  /** Thermal step-down for the recording encoder, on the fly (same encoder,
   *  timestamps untouched); a no-op between pieces — the next piece is
   *  configured at the capped bitrate by the view. */
  /** Bitrate the running piece's encoder actually prepared at (a fallback
   *  rung is lower than the stream's). Thermal steps are computed from the
   *  stream size, so without this cap a 720p fallback recording encoder was
   *  stepped UP to the 1080p stream bitrate on the first thermal change —
   *  more heat from the encoder that was already the weak phone's limit. */
  @Volatile
  private var pieceBitrate = 0

  /** A thermal step that landed while a piece's encoder ladder was still
   *  preparing (pieceBitrate not yet known): applied, capped to the rung
   *  that actually prepared, once the encoder starts. Applying it at once
   *  was uncapped — a fallback rung stepped UP to the stream bitrate —
   *  and dropping it lost the step for the whole piece, because the view
   *  only calls this on a thermal level CHANGE. */
  @Volatile
  private var pendingBitrate = 0

  /** True from configure() until the piece's encoder has started (or the
   *  start failed): the window a thermal step must be stashed for. Keying
   *  the stash on activeEncoder alone lost a step landing between
   *  configure and the ladder's first candidate, or between rungs where
   *  activeEncoder is briefly null — and the view only calls on a thermal
   *  level CHANGE, so the piece then ran uncapped for its whole life. */
  @Volatile
  private var starting = false

  /** Serialises setBitrateOnFly against the pending step's consumption at
   *  encoder start: without it a cooling step applied directly (tapArmed
   *  just went true) could be overwritten a breath later by the older
   *  pending step-down the start thread was about to apply, leaving the
   *  piece stepped down with no later call to restore it. */
  private val bitrateLock = Any()

  fun setBitrateOnFly(bitrate: Int) {
    // A non-positive step is no step: stashed as pending it was
    // silently dropped at consume, applied directly it asked the
    // encoder for a negative rate.
    if (bitrate <= 0) return
    synchronized(bitrateLock) {
      val cap = pieceBitrate
      if (cap <= 0 || !tapArmed) {
        // Only the configure/ladder/start window needs the pending step
        // (tapArmed goes true once the encoder has started): between
        // pieces the next piece is configured at the capped rate by the
        // view, and a stale pending step must not step that piece down.
        if (activeEncoder != null || starting) pendingBitrate = bitrate
        return
      }
      try {
        activeEncoder?.setVideoBitrateOnFly(minOf(bitrate, cap))
      } catch (_: Exception) {
      }
    }
  }

  /** Whether the current piece's muxer has actually started writing:
   *  frames can flow into the pending queue while no video format ever
   *  arrives, and the view's watchdog must not read those as health. */
  fun isMuxerStarted(): Boolean = muxerStarted

  /** Encoded video frames accepted into the current piece (watchdog evidence). */
  @Volatile var videoFrames = 0L
    private set

  /** The file being written right now, or null when none is (never started, or failed). */
  fun currentPath(): String? = activePath

  /**
   * When the current piece's file timeline begins (wall-clock ms), for the
   * view to stamp the piece with. This is set where the encoder actually
   * starts, after its preparation — stamping the piece before preparation
   * (as the view used to) shifted every replay/highlight cut later into the
   * file by however long preparation took on that phone.
   */
  fun pieceStartMs(): Long = pieceStartWallMs

  /** True while file audio (sponsor ad, replay, graphic whoosh) is replacing
   *  the mic on the stream: those frames are not muxed into the clean file. */
  @Volatile
  var dropAudio: (() -> Boolean)? = null

  /** When file audio was last seen on the stream (nanoTime). Encoded frames
   *  lag the mic path by the audio source + codec pipeline, so the frames
   *  arriving just AFTER an ad/replay/whoosh ends still carry its sound:
   *  dropping only while the feed is active leaked that tail into the clean
   *  file, and a replay of action under the ad ended with a slice of the
   *  ad's audio. Frames are dropped for a short tail after the feed ends. */
  @Volatile
  private var lastFileAudioAtNs = 0L

  /** A start failure the view has not reported yet; reporting it clears it. */
  fun takeStartFailure(): String? {
    val failure = startFailure
    startFailure = null
    return failure
  }

  // ---- driven by the clean-only record controller, on the camera's own threads ------

  /** Starts the sole recording piece at [path]. Never throws itself: a failure is
   *  kept for [takeStartFailure], and the controller reports it as the recording
   *  failure it is. */
  fun start(path: String, tracks: RecordController.RecordTracks) {
    try {
      startInner(path, tracks)
    } catch (e: Exception) {
      // Guarded: a teardown throw here skipped the file delete and the
      // startFailure stash, so the controller saw no failure to report
      // and the piece died in silence.
      try { teardown() } catch (_: Exception) {}
      deleteUnreportedFile(path)
      // Never a blank reason: the app shows this in its warning, and a bare
      // "is off" is what hid this failure in the first place.
      startFailure = e.message?.takeIf { it.isNotBlank() }
        ?: "recording failed to start (${e.javaClass.simpleName})"
    }
  }

  /** A start that failed never reports a piece close, so its file is in
   *  no history and nothing will ever cut from it — delete it whatever
   *  its size. Only empty files were deleted before: an encoder whose
   *  start threw after the muxer had taken audio left a non-empty orphan
   *  in the movies folder on every such failure. */
  private fun deleteUnreportedFile(path: String) {
    try {
      File(path).delete()
    } catch (_: Exception) {
    }
  }

  private fun startInner(path: String, tracks: RecordController.RecordTracks) {
    synchronized(pieceLock) {
      // This attempt's failure is its own: a stale reason from an earlier
      // attempt must never be reported for a piece that started (and may
      // already have closed and recovered) in this one.
      startFailure = null
      // Never two recording pieces at once: close a leftover before starting the next.
      if (activePath != null) stopPiece(activePath)
      val cfg = config
      if (cfg == null || cfg.width <= 0 || cfg.height <= 0 || cfg.fps <= 0 || cfg.bitrate <= 0) {
        starting = false
        startFailure = "recording was not configured"
        return
      }
      // A piece started onto a nearly-full phone is a corrupt file waiting
      // to happen; refuse it at once with the real reason instead. (0 from
      // usableSpace means the filesystem would not say — never refuse then.)
      val usable = try {
        File(path).parentFile?.usableSpace ?: 0L
      } catch (_: Exception) {
        0L
      }
      if (usable in 1 until 50L * 1024 * 1024) {
        starting = false
        startFailure = "not enough storage left to record (${usable / (1024 * 1024)} MB free)"
        return
      }
      // Reset every piece-timeline field BEFORE the muxer exists and keep
      // accepting=false until the timeline is stamped below, so no sample
      // can be rebased against the previous piece (see [accepting]).
      accepting = false
      pieceGeneration++
      val generation = pieceGeneration
      val m = MediaMuxer(path, MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4)
      synchronized(muxerLock) {
        // The timeline reset rides under muxerLock with the muxer install:
        // sample callbacks rebase+write under the same lock (see
        // getVideoData/recordAudio), so a stale frame from the previous
        // piece either finishes before this reset — and is wiped by it —
        // or arrives after and is dropped by its generation stamp. Reset
        // outside the lock let that frame rebase against the fresh
        // timeline and poison lastVideoPtsUs for the successor's real
        // first frames, even though the frame itself was then dropped.
        audioWanted = tracks != RecordController.RecordTracks.VIDEO
        stoppedReportedPath = null
        audioPtsOffsetUs = null
        videoPtsOffsetUs = null
        lastAudioPtsUs = -1L
        lastVideoPtsUs = -1L
        lastAudioArrivalUs = 0L
        lastVideoArrivalUs = 0L
        lastVideoFrameWallMs = 0L
        videoFrames = 0L
        consecutiveVideoWriteFailures = 0
        muxer = m
        videoTrack = -1
        audioTrack = -1
        muxerStarted = false
        clearPendingLocked()
        // Audio joins only if its format is already known; never wait for
        // it beyond the grace after the video format (see above).
        submitted = 0L
        writtenVideo = 0L
        tapFailure = null
      }
      // Full stream quality first: this is the only local recording. It is still
      // a second hardware video encoder beside the stream encoder, which weaker
      // phones can refuse while streaming (FAISAL, 2026-12-11), so keep the
      // honest step-down fallback — 720p30, then 540p30 — rather than losing
      // the recording altogether. Only a phone that refuses all three fails.
      // The ladder must continue BELOW the configured size: at a 540p/480p
      // stream rung (the weakest phones) the old list filtered down to the
      // configured size alone, so a phone that refused a second encoder at
      // that size got no recording at all instead of a smaller one. Rung
      // bitrates never exceed the configured (possibly thermal-capped) rate.
      val attempts = listOf(
        Triple(cfg.width, cfg.height, cfg.fps) to cfg.bitrate,
        Triple(1280, 720, minOf(cfg.fps, 30)) to minOf(cfg.bitrate, 2_500_000),
        Triple(960, 540, minOf(cfg.fps, 30)) to minOf(cfg.bitrate, 1_500_000),
        Triple(854, 480, minOf(cfg.fps, 30)) to minOf(cfg.bitrate, 1_200_000),
        Triple(640, 360, minOf(cfg.fps, 30)) to minOf(cfg.bitrate, 800_000),
      ).filter { (dims, _) -> dims.first <= cfg.width && dims.second <= cfg.height }
        // Distinct by size AND rate: at 720p60 the 720p30 rung is a real
        // fallback for a phone that refuses a second 60 fps encoder, and
        // distinct-by-size alone silently dropped it.
        .distinctBy { it.first }
        // Some codecs accept configure/start but produce no output with
        // the stream encoder and sponsor decoder running simultaneously.
        .let { rungs ->
          if (!reduceLoad) rungs
          else rungs.filter { it.first.first <= 960 && it.first.third <= 30 }.ifEmpty { rungs.takeLast(1) }
        }
      // pendingBitrate is NOT cleared here: a thermal step stashed
      // since configure() belongs to this piece (see starting).
      pieceBitrate = 0
      var enc: VideoEncoder? = null
      for ((dims, bitrate) in attempts) {
        // A rung that THROWS is a refused rung, like one that returns
        // false: some phones' codecs throw out of prepare instead, and
        // letting that escape start() lost the whole recording on a phone
        // whose next-smaller rung would have worked (the stream ladder in
        // the view already treats prepare that way). Construction is
        // inside the try too: a codec allocation that throws there is
        // the same refused rung, not a lost recording.
        var candidate: VideoEncoder? = null
        val prepared = try {
          val created = VideoEncoder(videoDataFor(generation))
          candidate = created
          activeEncoder = created
          created.prepareVideoEncoder(dims.first, dims.second, dims.third, bitrate, cfg.rotation, 2, FormatVideoEncoder.SURFACE, -1, -1)
        } catch (_: Exception) {
          false
        }
        val chosen = candidate
        if (prepared && chosen != null) {
          enc = chosen
          // Cap for thermal steps: this rung's nominal rate, not the
          // (possibly thermal-capped) rate it prepared at, so cooling can
          // step the recording back up — but never above its own rung.
          pieceBitrate = when {
            dims.first >= 1920 -> 4_500_000
            dims.first >= 1280 -> 2_500_000
            dims.first >= 960 -> 1_500_000
            dims.first >= 854 -> 1_200_000
            else -> 800_000
          }
          break
        }
        try {
          candidate?.stop()
        } catch (_: Exception) {
        }
        activeEncoder = null
      }
      val encoder = enc
      if (encoder == null) {
        // Guarded like start()'s catch: a teardown throw here replaced
        // the real encoder reason below with its own message (and the
        // delete/stash then ran under start()'s catch, not this branch).
        try { teardown() } catch (_: Exception) {}
        deleteUnreportedFile(path)
        val tried = attempts.joinToString(", ") { (dims, _) -> "${dims.first}x${dims.second}@${dims.third}" }
        startFailure = "this phone could not start the recording encoder (tried $tried)"
        return
      }
      pieceStartWallUs = System.nanoTime() / 1000L
      pieceStartWallMs = System.currentTimeMillis()
      // Named before the encoder starts, so a failure inside start() is a
      // piece failure the recovery path can see — not a phantom recording
      // the controller believes is running.
      activePath = path
      accepting = true
      // Muxer starts on the video format (see onVideoFormat); no track gating.
      encoder.start(TimeUtils.getCurrentTimeMicro())
      // Arm and consume any pending thermal step under bitrateLock, so
      // a step landing in this breath either stashes before the consume
      // (and is the one applied) or applies directly after it — never
      // both, with the older pending overwriting the newer step.
      synchronized(bitrateLock) {
        tapArmed = true
        starting = false
        val pending = pendingBitrate
        pendingBitrate = 0
        if (pending > 0) setBitrateOnFly(pending)
      }
    }
  }

  /** Stops the piece; its file is finished by the muxer, which reports STOPPED. */
  fun stop() {
    stopPiece(null)
  }

  /** The closed piece's recorded span when this call actually closed
   *  the named piece, else -1. */
  private fun stopPiece(expectedPath: String?): Long {
    synchronized(pieceLock) {
      val path = activePath ?: return -1L
      if (expectedPath != null && path != expectedPath) return -1L
      tapArmed = false
      audioGrace?.let { try { main.removeCallbacks(it) } catch (_: Exception) {} }
      audioGrace = null
      try {
        // accepting stays true through the encoder stop so its final
        // drained frames still land in the file; the tap is already
        // disarmed, so no new picture enters.
        activeEncoder?.stop()
      } catch (_: Exception) {
      }
      activeEncoder = null
      accepting = false
      var failure: String? = null
      synchronized(muxerLock) {
        // Stopped inside the audio grace (or before any sample forced the
        // start): flush what was buffered rather than discarding a short
        // but real piece.
        if (!muxerStarted && videoTrack >= 0 && pendingSamples.isNotEmpty()) {
          failure = startMuxerLocked()
        }
        try { if (muxerStarted) muxer?.stop() } catch (e: Exception) {
          failure = "MP4 finalize failed: ${e.message?.takeIf { it.isNotBlank() } ?: e.javaClass.simpleName}"
        }
        lastCloseError = when {
          writtenVideo == 0L -> tapFailure ?: failure ?: when {
            videoTrack < 0 -> "Encoder returned no video format or frames."
            videoFrames == 0L -> "Encoder produced no video frames."
            else -> "MP4 writer saved zero video samples ($videoFrames received)."
          }
          else -> failure
        }
        try { muxer?.release() } catch (_: Exception) {}
        muxerStarted = false
        muxer = null
        videoTrack = -1
        audioTrack = -1
        clearPendingLocked()
      }
      stoppedReportedPath = path
      try { statusListener?.onStatusChange(RecordController.Status.STOPPED) } catch (_: Exception) {}
      // Claim a flush failure BEFORE the close is reported, and carry
      // "this piece failed" with the close itself: the view posts the
      // close ahead of onFailed, so a failed piece whose file is empty
      // or unreadable was reported missing as NOT recovering — warning
      // "Recording did not save" over the recovery that followed, and
      // swallowing the real failure reason if recovery then failed.
      // failPiece claims the generation before its stop thread runs, so
      // that path is covered by the same check inside pieceClosed.
      val reportFailure = failure?.takeIf { claimFailure(pieceGeneration) }
      val durationMs = pieceClosed(path)
      // A flush that hit dead storage is still a failure to report, even
      // though the piece is already closed (the view's integrity check
      // marks the file missing; this carries the reason and the restart).
      // Guarded like the status report above: a throw here lost the
      // duration return, and failPiece's own onFailed with it.
      reportFailure?.let { message -> try { onFailed?.invoke(message, durationMs.coerceAtLeast(0L)) } catch (_: Exception) {} }
      return durationMs
    }
  }

  private fun teardown() {
    synchronized(pieceLock) {
      tapArmed = false
      accepting = false
      starting = false
      pieceBitrate = 0
      pendingBitrate = 0
      // Invalidate the dead encoder's callbacks (see pieceGeneration).
      pieceGeneration++
      audioGrace?.let { try { main.removeCallbacks(it) } catch (_: Exception) {} }
      audioGrace = null
      try {
        activeEncoder?.stop()
      } catch (_: Exception) {
      }
      activeEncoder = null
      synchronized(muxerLock) {
        try { if (muxerStarted) muxer?.stop() } catch (_: Exception) {}
        try { muxer?.release() } catch (_: Exception) {}
        muxerStarted = false
        muxer = null
        videoTrack = -1
        audioTrack = -1
        clearPendingLocked()
      }
      // A failed start must not leave a phantom piece behind: the
      // controller reads currentPath() to decide whether recording runs.
      activePath = null
    }
  }

  /** The recording died mid-match (muxer error, storage death, or the tap
   *  filter's encode path broke): close it at the failure point and say so.
   *  That span has no local recording; there is no composited fallback to
   *  pretend otherwise. Never blocks the caller — it is called from the GL,
   *  encoder and watchdog threads, some holding the sample lock — and the
   *  stop runs on its own thread so a muxer drain never stalls the GL
   *  thread or the main thread. The piece is named by the caller from
   *  where the failure was observed, so a failure reported for a piece
   *  that has already been replaced cannot stop its successor — and if
   *  the named piece closed normally first (a replay tap beat the failure
   *  thread to it), nothing is reported at all: pieceClosed already
   *  restarted recording, and warning then was the spurious
   *  "recording failed" over a recording that had recovered. */
  fun failPiece(reason: String, expectedPath: String) {
    // Generation read BEFORE the active check: a successor starting in
    // between then claims only the old generation, never its own.
    val generation = pieceGeneration
    if (activePath != expectedPath) return
    if (!claimFailure(generation)) return
    val detail = if (reason == "recording encoder produced no video frames") {
      reduceLoad = true
      tapFailure ?: if (submitted == 0L) "No camera frames reached the clean recording surface."
      else "Encoder received $submitted camera frames but returned no video. Retrying at reduced resolution."
    } else reason
    val report = Runnable {
      val reason = detail
      val durationMs = stopPiece(expectedPath)
      // Guarded like stopPiece's own failure report: a callback throw
      // on this thread is an uncaught crash, not a recovery.
      if (durationMs >= 0L) try { onFailed?.invoke(reason, durationMs) } catch (_: Exception) {}
    }
    try {
      Thread(report).start()
    } catch (_: Exception) {
      // Spawn failed AFTER the failure was claimed: dropping it left
      // the dead piece open forever (claim consumed, watchdog's later
      // failPiece for the same piece refused). Run it on main instead
      // — the drain may block briefly, only when no thread could be had.
      try { main.post(report) } catch (_: Exception) {
        // The post threw too: swallowing it dropped the claimed
        // failure outright — dead piece open forever, every later
        // failPiece for it refused. Run the report inline.
        try { report.run() } catch (_: Exception) {}
      }
    }
  }

  /** Fail the piece only if [encoder] is still its encoder, naming the
   *  piece atomically under pieceLock. The tap filter used to check
   *  activeEncoder and then read currentPath() as two steps: a successor
   *  starting between them handed it the successor's path, and the stale
   *  missed-frame run failed the healthy successor — the binding in
   *  [failPiece] cannot help when the path itself was captured wrong. */
  fun failPieceIfEncoder(encoder: VideoEncoder, reason: String) {
    synchronized(pieceLock) {
      if (activeEncoder !== encoder) return
      val path = activePath ?: return
      failPiece(reason, path)
    }
  }

  fun recordAudio(buffer: ByteBuffer, info: MediaCodec.BufferInfo) {
    // Stamped with the piece active at arrival: a frame delayed past a
    // close+successor start must not rebase into the successor (see the
    // timeline reset in startInner).
    val generation = pieceGeneration
    if (!accepting || !audioWanted) return
    // An empty/EOS buffer is not a sample: muxing it can throw and, in the
    // pending queue, it occupied a slot ahead of real frames.
    if (info.size <= 0) return
    // File audio on the stream (ad/replay/whoosh) never enters the clean
    // file. Codec-config frames still pass: the muxer needs them to open
    // the audio track even when a piece starts mid-ad.
    val isConfig = (info.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG) != 0
    if (!isConfig) {
      val nowNs = System.nanoTime()
      // Guarded: a throw from the drop check escaped into the audio
      // encoder thread that delivered the frame. Drop the frame on a
      // throw — leaking file audio into the clean file is the worse side.
      if (try { dropAudio?.invoke() == true } catch (_: Exception) { true }) {
        lastFileAudioAtNs = nowNs
        return
      }
      val lastFileAudio = lastFileAudioAtNs
      if (lastFileAudio != 0L && nowNs - lastFileAudio < 350_000_000L) return
    }
    if (!isConfig) {
      synchronized(muxerLock) {
        if (!accepting || generation != pieceGeneration) return
        writeSample(true, buffer, rebase(info, isAudio = true))
      }
    }
  }

  fun setAudioFormat(format: MediaFormat) {
    val hadStoredFormat = audioFormat != null
    audioFormat = format
    var failure: String? = null
    var failurePath: String? = null
    synchronized(muxerLock) {
      val m = muxer
      if (m != null && audioWanted && !muxerStarted && audioTrack < 0) {
        if (pendingSamples.any { it.first } && videoTrack >= 0) {
          // The format the grace was waiting for: start now.
          audioGrace?.let { try { main.removeCallbacks(it) } catch (_: Exception) {} }
          audioGrace = null
          failure = startMuxerLocked()
        }
      } else if (m != null && audioWanted && muxerStarted && audioTrack < 0 &&
        accepting && tapArmed && !hadStoredFormat
      ) {
        // The audio format arrived after the grace expired and the muxer
        // started video-only: every sound frame of this piece would be
        // dropped silently, for as long as the piece runs (a whole match
        // with no replay tap). Fail the piece instead — it closes and is
        // kept, and the recovery piece adds the now-stored format at its
        // start, so sound returns within seconds. Guarded to a format that
        // was not already stored at piece start, so a format the muxer
        // refuses at addTrack cannot loop piece after piece; and to a live
        // piece (tapArmed), so a format landing while a piece is already
        // closing for a replay cannot fail that close.
        failure = "recording sound started late; restarting recording with sound"
      }
      if (failure != null) failurePath = activePath
    }
    // Named inside the lock (see writeSample): this format landing while a
    // replay close + successor start raced past it must not fail the
    // successor piece, which starts WITH the stored format.
    val failedPath = failurePath
    failure?.let { if (failedPath != null) failPiece(it, failedPath) }
  }

  fun setVideoCodec(codec: VideoCodec) {
    videoCodec = codec
  }

  fun setAudioCodec(codec: AudioCodec) {
    audioCodec = codec
  }

  fun updateInfo(video: VideoCodec, audio: AudioCodec) {
    videoCodec = video
    audioCodec = audio
  }

  fun resetFormats() {
    // The camera calls this when its encoders stop. The stored audio format
    // is KEPT: the app always prepares the same audio encoder (AAC, 44.1 kHz
    // stereo), so the next piece can add its audio track at once instead of
    // racing the restarted encoder's first format against the grace — the
    // race that made record-only pieces silently video-only, and that would
    // have made the late-format recovery below loop (fail, restart, format
    // cleared again, late again). A fresh format still replaces it on the
    // next encoder start; if a piece is running through the stop (live
    // toggled while record-only), its audio track stays and the restarted
    // encoder's PTS is re-anchored in rebase().
  }

  fun pause() { /* timestamps rebase monotonically; a pause is a gap, not a stop */ }

  fun resume() { }

  fun isRunning(): Boolean = activePath != null

  fun isRecording(): Boolean = activePath != null

  fun status(): RecordController.Status =
    if (activePath != null) RecordController.Status.STARTED else RecordController.Status.STOPPED

  fun videoCodec(): VideoCodec = videoCodec

  fun audioCodec(): AudioCodec = audioCodec

  /** Reports the close; returns the piece's recorded span, or -1 when
   *  this piece was already replaced and nothing was reported. */
  private fun pieceClosed(path: String): Long {
    if (activePath != path) return -1L
    // The piece ends where its picture ends — the last frame muxed — not
    // when the muxer finished draining (or the dead-muxer fallback fired,
    // 1.5 s later). Stamping the drain time claimed action the file does
    // not hold: a moment in that span counted as recorded, and cuts ran
    // past the file's real end. A piece that never got a frame ends at its
    // start, so it covers no moment at all.
    val end = if (lastVideoFrameWallMs > pieceStartWallMs) lastVideoFrameWallMs else pieceStartWallMs
    activePath = null
    if (stoppedReportedPath != path) {
      // The muxer never reported STOPPED (dead-muxer fallback in stop()):
      // the camera library still gets the status it is waiting for.
      stoppedReportedPath = path
      try {
        statusListener?.onStatusChange(RecordController.Status.STOPPED)
      } catch (_: Exception) {
      }
    }
    val start = pieceStartWallMs
    // Guarded like the STOPPED report above: a throw here skipped the
    // span return (and, in stopPiece, the failure report after it).
    try { onPieceClosed?.invoke(path, start, end, failedGeneration.get() == pieceGeneration) } catch (_: Exception) {}
    return (end - start).coerceAtLeast(0L)
  }

  /** One piece's encoded video, from the tap filter's encoder into its
   *  muxer, stamped with the piece generation (see [pieceGeneration]). */
  private fun videoDataFor(generation: Int) = object : GetVideoData {
    override fun getVideoData(buffer: ByteBuffer, info: MediaCodec.BufferInfo) {
      if ((info.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG) != 0 || info.size <= 0) return
      // Generation re-checked, and rebase+write done, under muxerLock —
      // the same lock the successor's timeline reset and muxer install
      // take. Checking only before rebase let a frame delayed past a
      // close+successor start rebase against the successor's fresh
      // timeline (poisoning its last-PTS) and then mux a stale,
      // non-keyframe sample into the successor's file.
      synchronized(muxerLock) {
        if (!accepting || generation != pieceGeneration) return
        if (writeSample(false, buffer, rebase(info, isAudio = false))) {
          videoFrames++
          lastVideoFrameWallMs = System.currentTimeMillis()
        }
      }
    }

    override fun onVideoFormat(format: MediaFormat) {
      if (generation != pieceGeneration) return
      var failure: String? = null
      var failurePath: String? = null
      synchronized(muxerLock) {
        // Re-checked inside the lock: a piece replaced between the check
        // above and here must not take this stale format as its video
        // track (the successor's real format would then be ignored).
        if (generation != pieceGeneration) return
        val m = muxer ?: return
        if (!muxerStarted && videoTrack < 0) {
          try {
            videoTrack = m.addTrack(format)
          } catch (e: Exception) {
            failure = "recording muxer could not start: ${e.message?.takeIf { it.isNotBlank() } ?: e.javaClass.simpleName}"
          }
          if (failure == null) {
            if (!audioWanted || (audioFormat != null && pendingSamples.any { it.first })) {
              failure = startMuxerLocked()
            } else {
              // Grace for the stream audio format (see the muxer note
              // above); samples buffer meanwhile with their true
              // piece-timeline PTS, so the wait costs no timeline. 1.5 s,
              // not a beat: on a weak phone the audio encoder's first
              // format can land well after the recording encoder's, and
              // expiring early made the WHOLE piece silently video-only.
              // Buffered samples stay far under the pending cap.
              val graceMuxer = m
              lateinit var grace: Runnable
              grace = Runnable {
                var graceFailure: String? = null
                var graceFailurePath: String? = null
                synchronized(muxerLock) {
                  if (audioGrace === grace) audioGrace = null
                  // Only ever start the muxer this grace was armed for: a
                  // late firing must not touch a successor piece's muxer.
                  if (muxer === graceMuxer && !muxerStarted) {
                    graceFailure = startMuxerLocked()
                    if (graceFailure != null) graceFailurePath = activePath
                  }
                }
                val failedPath = graceFailurePath
                graceFailure?.let { if (failedPath != null) failPiece(it, failedPath) }
              }
              audioGrace = grace
              // Claimed before the post: a throw escaped onVideoFormat
              // into the encoder thread with the grace dead — the muxer
              // never started and samples piled into the pending queue
              // until the piece failed. Expire the grace now instead
              // (video-only start, exactly its own expiry path).
              try {
                main.postDelayed(grace, 1_500)
              } catch (_: Exception) {
                if (audioGrace === grace) audioGrace = null
                failure = startMuxerLocked()
              }
            }
          }
        }
        if (failure != null) failurePath = activePath
      }
      val failedPath = failurePath
      failure?.let { if (failedPath != null) failPiece(it, failedPath) }
    }

    override fun onVideoInfo(sps: ByteBuffer, pps: ByteBuffer?, vps: ByteBuffer?) {
      // The muxer takes what it needs from onVideoFormat; nothing else uses the SPS/PPS.
    }
  }
}
