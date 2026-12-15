package expo.modules.livestudio

import android.media.MediaCodec
import android.media.MediaExtractor
import android.media.MediaFormat
import android.media.MediaMuxer
import java.io.File
import java.nio.ByteBuffer

/**
 * Cuts moments out of a recorded match and joins them into one video, without re-encoding:
 * each piece locks its start timestamp to the first video keyframe at/before startMs, drops
 * earlier audio samples so A/V stay aligned, enforces strictly monotonic PTS per track, and
 * advances outBase cleanly so players never freeze or skip.
 */
object Highlights {
  /** segments: [startMs, endMs] from the start of the recording, in order. Returns the output path. */
  fun make(input: String, segments: List<Pair<Long, Long>>, output: String): String = makeMany(listOf(Pair(input, segments)), output)

  /**
   * True when [path] is a finished recording an extractor can actually read video
   * from. A piece whose muxer is still writing — or never wrote, because its
   * encoder got no frames — leaves a file that exists but has no readable MP4
   * header, and opening it is what threw "Failed to instantiate extractor."
   */
  fun isReadable(path: String): Boolean {
    val file = File(path)
    if (!file.exists() || file.length() <= 0L) return false
    val ex = MediaExtractor()
    return try {
      ex.setDataSource(path)
      // A video track header with no samples (muxer stopped before the
      // encoder produced a frame) is not readable footage: accepting it
      // kept a dead piece in the cut — and as format source it could
      // crowd out the pieces that actually hold the moment.
      // mimeOf, not a raw getString: one track storing mime as
      // another type made a readable file read as dead.
      // ANY video track holding samples, not only the first: a
      // piece whose first video track is an empty shell (muxer
      // stopped before its encoder produced a frame) ahead of the
      // track holding the picture read as dead and was dropped
      // from the cut.
      for (i in 0 until ex.trackCount) {
        val mime = try { mimeOf(ex.getTrackFormat(i)) } catch (_: Exception) { null } ?: continue
        if (!mime.startsWith("video/")) continue
        try {
          ex.selectTrack(i)
          if (ex.sampleTrackIndex == i) return true
        } catch (_: Exception) {
        } finally {
          try { ex.unselectTrack(i) } catch (_: Exception) {}
        }
      }
      false
    } catch (e: Exception) {
      false
    } finally {
      try { ex.release() } catch (_: Exception) {}
    }
  }

  /**
   * Whether [track] holds any sample. Checked with only that track
   * selected (the isReadable shape): sampleTrackIndex names the
   * earliest sample among the SELECTED tracks, so checking while
   * another track stays selected can answer for that track instead.
   */
  private fun hasSamples(ex: MediaExtractor, track: Int): Boolean {
    return try {
      ex.selectTrack(track)
      ex.sampleTrackIndex == track
    } catch (_: Exception) {
      false
    } finally {
      try { ex.unselectTrack(track) } catch (_: Exception) {}
    }
  }

  /**
   * The first track of this kind that actually holds samples, else
   * the first of the kind, else -1. isReadable already accepts ANY
   * video track with samples (an empty shell ahead of the track
   * holding the picture), but the footage measure, the format probe
   * and the cut loop each took the FIRST track of the kind: such a
   * piece measured 0, lent the join the shell's format, and then
   * wrote nothing — dropped from a cut it could have carried.
   */
  private fun trackWithSamples(ex: MediaExtractor, prefix: String): Int {
    var first = -1
    for (i in 0 until ex.trackCount) {
      val mime = try { mimeOf(ex.getTrackFormat(i)) } catch (_: Exception) { null } ?: continue
      if (!mime.startsWith(prefix)) continue
      if (first < 0) first = i
      if (hasSamples(ex, i)) return i
    }
    return first
  }

  /** Duration in ms of the video track holding samples, or -1 when
   *  unknown/unreadable. The longest duration among ALL tracks lied:
   *  an empty shell ahead of the picture (or an audio track outliving
   *  a stalled encoder) claiming minutes made a near-empty replay
   *  cut pass the caller's sliver check and play as the moment. */
  fun durationMs(path: String): Long {
    val ex = MediaExtractor()
    return try {
      ex.setDataSource(path)
      val video = trackWithSamples(ex, "video/")
      // trackWithSamples falls back to the first shell when none
      // hold samples: that shell's claimed duration is not footage.
      if (video < 0 || !hasSamples(ex, video)) return -1L
      val f = ex.getTrackFormat(video)
      // Guarded: a duration stored as another numeric type is
      // unknown, never a crash in the verify that called this.
      try {
        if (f.containsKey(MediaFormat.KEY_DURATION)) {
          val ms = f.getLong(MediaFormat.KEY_DURATION) / 1000L
          // Past a week (clampSegmentMs' bound) the claimed
          // duration is corrupt metadata, not footage: handed to
          // the replay/ad playing watchdogs it armed them for
          // years (or overflowed the slow-motion doubling), so a
          // stalled player blocked every later replay instead of
          // ending on the unknown-duration bound.
          if (ms in 0L..(7L * 24 * 60 * 60 * 1000)) ms else -1L
        } else {
          -1L
        }
      } catch (_: Exception) {
        -1L
      }
    } catch (e: Exception) {
      -1L
    } finally {
      try { ex.release() } catch (_: Exception) {}
    }
  }

  private fun integer(format: MediaFormat, key: String, fallback: Int = 0): Int =
    // getInteger throws when a muxer stored the value as another numeric
    // type (frame rate as a float is the observed one): that must degrade
    // to the fallback, never kill every cut of an otherwise readable file.
    try {
      if (format.containsKey(key)) format.getInteger(key) else fallback
    } catch (_: Exception) {
      fallback
    }

  private fun csd(format: MediaFormat, index: Int): ByteBuffer? =
    // ByteBuffer.equals compares only the REMAINING bytes: normalise the
    // position first, or identical codec config at a different position
    // reads as incompatible and the piece is silently dropped. Guarded
    // like integer(): a csd stored as another type threw out of
    // compatible() in the format ranking — outside every probe try —
    // and killed the cut, retries and single-piece fallback alike.
    try {
      format.getByteBuffer("csd-$index")?.duplicate()?.apply { rewind() }
    } catch (_: Exception) {
      null
    }

  private fun mimeOf(format: MediaFormat): String? =
    try { format.getString(MediaFormat.KEY_MIME) } catch (_: Exception) { null }

  private fun compatible(a: MediaFormat, b: MediaFormat): Boolean {
    if (mimeOf(a) != mimeOf(b)) return false
    val keys = listOf(MediaFormat.KEY_WIDTH, MediaFormat.KEY_HEIGHT, MediaFormat.KEY_SAMPLE_RATE, MediaFormat.KEY_CHANNEL_COUNT, MediaFormat.KEY_ROTATION)
    return keys.all { integer(a, it) == integer(b, it) } &&
      (0..2).all { csd(a, it) == csd(b, it) }
  }

  /**
   * How much of the requested segments a piece ACTUALLY holds, in ms, as
   * (video, audio): the span between the first and last samples of each
   * track inside each segment window (metadata only — two seeks and a GOP
   * scan per segment, never a walk over the segment). Requested length
   * alone lied: a piece whose sample timeline ends well before its
   * wall-clock span (encoder start delay, a truncated tail) can request
   * the most footage and hold almost none, and choosing it as format
   * source / fallback then dropped or failed the pieces holding the real
   * action. Audio is measured separately for the same reason: a piece
   * whose mic was off/dropped still carries an audio FORMAT, and ranking
   * the audio format by video footage let that silent piece's mic rate
   * win and silence every piece that actually held sound. A probe failure
   * falls back to the requested length, so a transient extractor hiccup
   * here never demotes a piece the cut itself could have read.
   */
  private fun actualFootageMs(path: String, segments: List<Pair<Long, Long>>): Pair<Long, Long> {
    // Clamped per segment: extreme times overflowed the sum negative.
    val requested = segments.sumOf { (clampSegmentMs(it.second) - clampSegmentMs(it.first)).coerceAtLeast(0L) }
    val ex = MediaExtractor()
    return try {
      ex.setDataSource(path)
      // The track holding samples, not merely the first of its kind
      // (see trackWithSamples): an empty shell measured the piece
      // as holding nothing and demoted it out of the cut.
      val video = trackWithSamples(ex, "video/")
      if (video < 0) return Pair(0L, 0L)
      val audio = trackWithSamples(ex, "audio/")
      ex.selectTrack(video)
      if (audio >= 0) ex.selectTrack(audio)
      var videoTotal = 0L
      var audioTotal = 0L
      for ((rawStartMs, rawEndMs) in segments) {
        val startUs = clampSegmentMs(rawStartMs) * 1000L
        val endUs = clampSegmentMs(rawEndMs) * 1000L
        if (endUs <= startUs) continue
        ex.seekTo(startUs, MediaExtractor.SEEK_TO_PREVIOUS_SYNC)
        var firstVideo = -1L
        var firstAudio = -1L
        while (true) {
          val t = ex.sampleTime
          if (t < 0 || t > endUs + 5_000_000L) break
          // The video is found and no audio has appeared near the start:
          // the mic was off for this span — do not walk the whole segment
          // (a whole-match piece is minutes long) looking for it. The cap
          // must still cover a whole moment segment (13 s): at 10 s a mic
          // that only joined for the last seconds of the moment measured
          // as no audio at all, and the piece was treated as silent.
          if (firstVideo >= 0L && firstAudio < 0L && t > startUs + 15_000_000L) break
          if (t in startUs..endUs) {
            if (ex.sampleTrackIndex == video && firstVideo < 0L) firstVideo = t
            if (ex.sampleTrackIndex == audio && firstAudio < 0L) firstAudio = t
            if (firstVideo >= 0L && (audio < 0 || firstAudio >= 0L)) break
          }
          if (!ex.advance()) break
        }
        if (firstVideo < 0L && firstAudio < 0L) continue
        ex.seekTo(endUs, MediaExtractor.SEEK_TO_PREVIOUS_SYNC)
        var lastVideo = firstVideo
        var lastAudio = firstAudio
        var sawAudioAtEnd = false
        var endAudio = -1L
        while (true) {
          val t = ex.sampleTime
          if (t < 0 || t > endUs + 5_000_000L) break
          if (ex.sampleTrackIndex == video && firstVideo >= 0L && t in firstVideo..endUs && t > lastVideo) lastVideo = t
          if (ex.sampleTrackIndex == audio && t in startUs..endUs) {
            sawAudioAtEnd = true
            if (endAudio < 0L) endAudio = t
            if (firstAudio >= 0L && t >= firstAudio && t > lastAudio) lastAudio = t
          }
          if (!ex.advance()) break
        }
        if (audio >= 0 && firstAudio < 0L && sawAudioAtEnd && endAudio >= 0L) {
          // Audio only near the end (the mic joined late, past the first
          // scan's cap): it is still real sound — credit it instead of
          // ranking the piece silent and dropping its audio track.
          firstAudio = endAudio
          lastAudio = maxOf(lastAudio, endAudio)
          // Crediting only the final GOP's span still under-ranks a mic
          // that joined minutes into a long (full-match) segment: a
          // piece with a minute of sound at another rate could win the
          // audio format and silence this one. Seek with ONLY audio
          // selected (every AAC frame is a sync sample, so this lands
          // on the last frame at/before the start) and step to the
          // true first frame inside the window.
          ex.unselectTrack(video)
          ex.seekTo(startUs, MediaExtractor.SEEK_TO_PREVIOUS_SYNC)
          var steps = 0
          while (steps++ < 500) {
            val t = ex.sampleTime
            if (t < 0L) break
            if (t >= startUs) {
              if (t <= endUs && t < firstAudio) firstAudio = t
              break
            }
            if (!ex.advance()) break
          }
          ex.selectTrack(video)
        }
        if (audio >= 0 && firstAudio >= 0L && !sawAudioAtEnd && lastAudio <= firstAudio) {
          // No audio in the final GOP scan: the mic may have stopped
          // before it (audio held most of the segment, then went off),
          // which used to measure the whole segment's sound as 1 ms and
          // let a nearly-silent piece's mic rate win the audio format.
          // Seek with ONLY audio selected: it lands exactly on the
          // last audio frame at/before the end, however long before
          // the end the mic stopped (a bounded probe-back walk still
          // measured 1 ms when it stopped earlier than the probe).
          ex.unselectTrack(video)
          ex.seekTo(endUs, MediaExtractor.SEEK_TO_PREVIOUS_SYNC)
          val t = ex.sampleTime
          if (t in firstAudio..endUs && t > lastAudio) lastAudio = t
          ex.selectTrack(video)
        }
        if (firstVideo >= 0L && lastVideo <= firstVideo) {
          // The mirror image for video: the end scan seeks with both
          // tracks selected, so when audio outlives the video (encoder
          // stalled under heat, mic kept going) it lands on an audio
          // sync sample near the end and never sees a video frame —
          // the piece measured 1 ms of video and lost the format
          // source / fallback to a piece holding a fraction of the
          // action. Seek with ONLY video selected: it lands on the
          // last keyframe at/before the end, and a bounded scan from
          // there finds the real last frame (the bound only bites on
          // a pathological keyframe gap, where the span found is
          // already far past 1 ms).
          if (audio >= 0) ex.unselectTrack(audio)
          ex.seekTo(endUs, MediaExtractor.SEEK_TO_PREVIOUS_SYNC)
          var steps = 0
          while (steps++ < 900) {
            val t = ex.sampleTime
            if (t < 0L || t > endUs) break
            if (t > lastVideo) lastVideo = t
            if (!ex.advance()) break
          }
          if (audio >= 0) ex.selectTrack(audio)
        }
        // At least 1ms for a segment holding even one sample, so it always
        // outranks a segment holding nothing.
        if (firstVideo >= 0L) videoTotal += maxOf(1L, (lastVideo - firstVideo) / 1000L)
        if (firstAudio >= 0L) audioTotal += maxOf(1L, (lastAudio - firstAudio) / 1000L)
      }
      Pair(videoTotal, audioTotal)
    } catch (_: Exception) {
      Pair(requested, requested)
    } finally {
      try { ex.release() } catch (_: Exception) {}
    }
  }

  /** Segment times clamped to a week: a corrupt plan entry near
   *  Long.MAX_VALUE overflowed endMs * 1000 negative and the segment
   *  (or the sole-sliver widening's +1500) silently vanished. */
  private fun clampSegmentMs(ms: Long): Long = ms.coerceIn(0L, 7L * 24 * 60 * 60 * 1000)

  private fun canonical(path: String): String =
    try {
      File(path).canonicalPath
    } catch (_: Exception) {
      path
    }

  private fun requireOutputNotPiece(parts: List<Pair<String, List<Pair<Long, Long>>>>, output: String) {
    // Canonical, not string equality: an output reaching a piece through
    // a symlinked directory or a ./ segment is the same file, and the
    // cutter deletes its output before muxing.
    val out = canonical(output)
    require(parts.none { canonical(it.first) == out }) { "output is a recording piece" }
  }

  /**
   * A failure no retry or single-piece fallback can change: the disk
   * is full (each further attempt writes another partial copy onto
   * it) or the output folder will not take the file (permission
   * denied / read-only — every attempt and every single-piece temp
   * lands in that same folder). The JS cutter already refuses to
   * retry these; the native repeat/fallback below ran them anyway,
   * up to seven partial writes on a full disk before the plain
   * free-space line ever reached the scorer.
   */
  private fun permanentCutFailure(e: Throwable): Boolean {
    val msg = (e.message ?: "").lowercase()
    return listOf(
      "no space left", "enospc", "storage is full", "storage full", "disk full", "disk quota exceeded", "edquot",
      "permission denied", "read-only file system", "eacces", "erofs",
      // EPERM (scoped-storage/SELinux denial) and ENOTDIR (a path
      // component of the output folder is a file) refuse the same
      // folder identically; the single-piece temp lands there too.
      "operation not permitted", "eperm", "not a directory", "enotdir",
      // ENAMETOOLONG (every fresh attempt name is the same length)
      // and ELOOP (a symlink loop in the folder's path) refuse the
      // same folder/name on every repeat and single-piece temp.
      "file name too long", "enametoolong", "too many levels of symbolic links", "eloop",
    ).any { msg.contains(it) }
  }

  /**
   * Pieces from several recordings joined in order into one video, with
   * fallbacks so one bad piece never fails the whole cut (FAISAL,
   * 2026-12-14: replay/highlights 100%):
   *  1. every usable piece (incompatible/unreadable pieces are skipped
   *     inside, not fatal);
   *  2. the same again — a transient extractor/muxer failure, or an output
   *     file left corrupt by a killed cut, must not poison the retry;
   *  3. single pieces alone, most actual footage first.
   * Only when no piece can be cut at all does this throw.
   */
  fun makeMany(parts: List<Pair<String, List<Pair<Long, Long>>>>, output: String): String {
    // The cutter deletes the output before muxing: an output naming a
    // recording piece would destroy that piece (and the single-piece
    // fallback would rename over it). Refuse outright, no fallback.
    requireOutputNotPiece(parts, output)
    var last: Throwable? = null
    repeat(2) {
      try {
        return makeManyOnce(parts, output)
      } catch (e: Throwable) {
        last = e
        try { File(output).delete() } catch (_: Exception) {}
        if (permanentCutFailure(e)) throw e
      }
    }
    // Single pieces, most ACTUAL footage first (same rule as the format
    // source below): a piece holding one long moment must win over a
    // piece holding several slivers, or the fallback "succeeds" with a
    // fraction of the action — and if that piece still cannot be cut,
    // the next one gets its turn instead of the whole highlights
    // failing while a valid piece sat unused. Bounded to the five
    // fullest pieces so a many-piece match cannot turn one failure
    // into dozens of doomed cuts; a piece holding real footage ranks
    // above the empty ones, so the bound cannot crowd it out.
    if (parts.size > 1) {
      val singles = parts.filter { it.second.isNotEmpty() && isReadable(it.first) }
        .sortedByDescending { actualFootageMs(it.first, it.second).first }
        .take(5)
      for (single in singles) {
        // The working name must not name a piece either: makeManyOnce
        // deletes its output first, and the catch below deletes the
        // temp — a piece called "<output>.part.mp4" was destroyed by
        // the fallback that was meant to save the cut.
        var temp = "$output.part.mp4"
        var tempNo = 0
        while (parts.any { canonical(it.first) == canonical(temp) }) {
          tempNo++
          temp = "$output.part$tempNo.mp4"
        }
        try {
          makeManyOnce(listOf(single), temp)
          try { File(output).delete() } catch (_: Exception) {}
          if (!File(temp).renameTo(File(output))) {
            File(temp).copyTo(File(output), overwrite = true)
            try { File(temp).delete() } catch (_: Exception) {}
          }
          return output
        } catch (e: Throwable) {
          last = e
          try { File(temp).delete() } catch (_: Exception) {}
          try { File(output).delete() } catch (_: Exception) {}
          if (permanentCutFailure(e)) throw e
        }
      }
    }
    throw last ?: IllegalStateException("recording not found")
  }

  // Match highlights can skip incompatible inputs. A live replay must
  // contain the requested ball, even if another piece is much longer.
  fun makeReplay(parts: List<Pair<String, List<Pair<Long, Long>>>>, output: String, path: String, atMs: Long) =
    makeManyOnce(parts, output, path to atMs)

  private fun makeManyOnce(
    parts: List<Pair<String, List<Pair<Long, Long>>>>,
    output: String,
    requiredMoment: Pair<String, Long>? = null,
  ): String {
    requireOutputNotPiece(parts, output)
    // Only files an extractor can actually open: a piece that is still being
    // finished (or never got frames) exists on disk but cannot be read, and one
    // such file used to kill the whole cut with the extractor's raw error. Its
    // moments are dropped; the rest of the cut still happens.
    val usable = parts.filter { it.second.isNotEmpty() && isReadable(it.first) }
    require(usable.isNotEmpty()) { "recording not found" }
    // A corrupt/partial file at the output (killed cut, reused cache name)
    // is removed first: the muxer must start from nothing, every time.
    try { File(output).delete() } catch (_: Exception) {}
    val muxer = MediaMuxer(output, MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4)
    var videoOut = -1
    var audioOut = -1
    val formats = HashMap<Int, MediaFormat>()
    var maxInput = 4 * 1024 * 1024
    var started = false
    var released = false
    var wrote = false
    try {
      // Actual footage per usable piece, computed once: the video format
      // source ranks by video footage, the audio source by audio footage.
      val measured = usable.map { actualFootageMs(it.first, it.second) }
      val footage = measured.map { it.first }
      val audioFootage = measured.map { it.second }
      // First video/audio format of every usable piece, probed once.
      val videoFormats = arrayOfNulls<MediaFormat>(usable.size)
      val audioFormats = arrayOfNulls<MediaFormat>(usable.size)
      for (index in usable.indices) {
        val probe = MediaExtractor()
        try {
          probe.setDataSource(usable[index].first)
          // The format of the track holding samples (see
          // trackWithSamples), not an empty shell ahead of it.
          val videoTrack = trackWithSamples(probe, "video/")
          val audioTrack = trackWithSamples(probe, "audio/")
          for (i in 0 until probe.trackCount) {
            val f = try { probe.getTrackFormat(i) } catch (_: Exception) { continue }
            if (i == videoTrack) videoFormats[index] = f
            if (i == audioTrack) audioFormats[index] = f
            // Via integer(): a muxer storing this as another numeric type
            // threw here and killed every cut of a readable file, retries
            // and single-piece fallback included (same read each time).
            // Only the tracks that can actually be cut: an unrelated
            // track (subtitle/data, an empty shell) claiming a huge
            // max input sized the cut buffer for nothing.
            if (i == videoTrack || i == audioTrack) {
              maxInput = maxOf(maxInput, integer(f, MediaFormat.KEY_MAX_INPUT_SIZE).coerceIn(0, 16 * 1024 * 1024))
            }
          }
        } catch (_: Exception) {
          // Passed isReadable but will not open now: it contributes no
          // format and the cut loop below skips it the same way.
        } finally {
          try { probe.release() } catch (_: Exception) {}
        }
      }
      // The video format is the one carrying the most ACTUAL footage IN
      // TOTAL across every piece that can join it — not merely the
      // fullest single piece. After an encoder step-down the pieces sit
      // at different settings and only same-format pieces can join:
      // one 9s piece at the old settings outranked two 8s pieces at the
      // new ones piece-by-piece, so the cut "succeeded" with 9s and
      // silently dropped 16s of the moment (no fallback ever fired).
      // Requested length was not enough either: a piece whose samples
      // end before its wall-clock span requests a full moment and holds
      // a sliver, and as format source it crowded out the incompatible
      // piece holding the real action the same way.
      fun groupFootage(rep: MediaFormat, candidates: Array<MediaFormat?>, amounts: List<Long>): Long =
        candidates.indices.sumOf { if (candidates[it]?.let { f -> compatible(rep, f) } == true) amounts[it] else 0L }
      var soleSegment: Pair<Int, Int>? = null
      var momentWritten = requiredMoment == null
      val videoSource = usable.indices.filter {
        videoFormats[it] != null && (requiredMoment == null || usable[it].first == requiredMoment.first)
      }
        .maxWithOrNull(compareBy({ groupFootage(videoFormats[it]!!, videoFormats, footage) }, { footage[it] }))
      if (videoSource != null) {
        val f = videoFormats[videoSource]!!
        // A lone sliver is widened below so the player gets a clip it
        // accepts — lone among the segments that can actually JOIN AND
        // hold footage. Counting every usable segment left the one
        // joining sliver un-widened whenever an incompatible piece
        // (encoder step-down) also carried a segment the cut was always
        // going to skip, or a segment sat past its piece's real sample
        // end (wall-clock span longer than the samples) and held
        // nothing. The widening names that one segment: widening every
        // segment under a lone-sliver flag resurrected the dead
        // segment's following action inside the join.
        // Per segment, not per piece: a piece holding one live sliver
        // and one dead segment (past its real sample end) measured
        // footage > 0 as a piece, so both segments counted and the
        // live sliver was never widened. Stop at the second segment
        // that holds footage — past that there is no sole segment.
        soleSegment = run {
          var found: Pair<Int, Int>? = null
          for (index in usable.indices) {
            if (videoFormats[index]?.let { v -> compatible(f, v) } != true) continue
            for (seg in usable[index].second.indices) {
              val segment = usable[index].second[seg]
              if (segment.second < maxOf(0L, segment.first)) continue
              if (actualFootageMs(usable[index].first, listOf(segment)).first <= 0L) continue
              if (found != null) return@run null
              found = Pair(index, seg)
            }
          }
          found
        }
        videoOut = muxer.addTrack(f)
        formats[videoOut] = f
        // setOrientationHint throws on anything but 0/90/180/270: a
        // piece storing another rotation killed every cut attempt.
        val rotation = integer(f, MediaFormat.KEY_ROTATION)
        if (rotation == 0 || rotation == 90 || rotation == 180 || rotation == 270) {
          muxer.setOrientationHint(rotation)
        }
        // Audio ranks the same way, over the pieces whose video can
        // actually join: taking the video source's own audio format (or
        // the first piece's) let one piece at a different mic rate (a
        // Bluetooth mic joining mid-match) silence every other piece
        // whose audio no longer matched it, even when they held most
        // of the footage between them. Pieces without compatible audio
        // simply contribute no samples; if no joining piece has audio
        // SAMPLES in the cut (a format alone is a mic that was off), no
        // audio track is added at all (an empty track only risks the
        // player rejecting the join).
        val joiningAudio = Array<MediaFormat?>(usable.size) {
          if (videoFormats[it]?.let { v -> compatible(f, v) } == true) audioFormats[it] else null
        }
        val audioSource = usable.indices.filter { joiningAudio[it] != null && audioFootage[it] > 0L }
          .maxWithOrNull(compareBy({ groupFootage(joiningAudio[it]!!, joiningAudio, audioFootage) }, { audioFootage[it] }))
        if (audioSource != null) {
          val af = joiningAudio[audioSource]!!
          try {
            audioOut = muxer.addTrack(af)
            formats[audioOut] = af
          } catch (_: Exception) {
            // A muxer refusing this audio format must not kill a cut
            // whose video is fine: it cuts silent instead.
            audioOut = -1
          }
        }
      }
      require(videoOut >= 0) { "no video in recording" }
      // Capped start, grown on demand below: a stored max-input of
      // 16 MB allocated that much up front on a weak phone already
      // recording/streaming, though real samples are far smaller.
      var buf = ByteBuffer.allocate(minOf(maxInput, 8 * 1024 * 1024))
      val info = MediaCodec.BufferInfo()
      // A stored frame rate of 0 (or an absurd timescale value) must fall
      // back to 30: 0 made frameDurationUs a full second of gap between
      // every joined segment.
      val frameRate = integer(formats.getValue(videoOut), MediaFormat.KEY_FRAME_RATE, 30)
        .let { if (it in 1..240) it else 30 }
      val frameDurationUs = 1_000_000L / frameRate
      muxer.start()
      started = true
      var outBase = 0L
      val lastPts = HashMap<Int, Long>()
      // Last video source timestamp written per input file. A later
      // segment of the same file that overlaps what the join already
      // wrote from it (a duplicated/overlapping span in the plan) seeks
      // back to the keyframe at/before its start and replayed that span
      // a second time; it must resume just after the already-written
      // end instead (see the lock below). (Disjoint resume spans keep
      // their keyframe pre-roll: losing the action after the resume
      // point would be worse than the short repeat.)
      val writtenVideoEndByPath = HashMap<String, Long>()
      // The same for audio: a segment's sound routinely runs past its
      // last video frame (AAC frames to the segment end; a stalled
      // encoder leaves seconds of it), so resuming after the written
      // VIDEO end alone rewrote that audio tail a second time in an
      // overlapping segment — duplicated sound over the new action,
      // and outBase advanced for a segment that held nothing new.
      val writtenAudioEndByPath = HashMap<String, Long>()
      // The file whose video frames the join wrote most recently. A
      // resume segment's non-key frames decode against that file's
      // earlier GOP, so resuming is only safe while nothing else's
      // video has been written since — after another file's segment
      // intervenes, the decoder's references are that file's frames
      // and the resumed P-frames corrupt until the next keyframe.
      // Such a segment locks onto its keyframe instead (its short
      // pre-roll repeats, cleanly); its already-written AUDIO is
      // still dropped below, AAC frames needing no references.
      var lastVideoKey: String? = null
      for ((pieceIndex, part) in usable.withIndex()) {
        val (input, segments) = part
        // Canonical, like the output check: the same piece reached
        // through a symlinked directory or a ./ segment is one file,
        // and keying the written ends by the raw string let its
        // already-written span be written again under the alias.
        val inputKey = canonical(input)
        val ex = MediaExtractor()
        try {
          try {
            ex.setDataSource(input)
          } catch (e: Exception) {
            // Passed the readiness check but still will not open (it changed
            // underneath us): skip this file's moments, keep the rest.
            continue
          }
          // Compatible tracks per destination, then the first of
          // each that actually holds samples (see trackWithSamples):
          // mapping the first compatible track mapped an empty shell
          // ahead of the picture and the piece wrote nothing. Every
          // hasSamples check runs before any track is selected for
          // the cut — sampleTrackIndex answers for the earliest
          // sample among the selected tracks, so checking audio
          // while video stayed selected could answer "no samples"
          // for sound that is there.
          val candidates = HashMap<Int, MutableList<Int>>()
          for (i in 0 until ex.trackCount) {
            // A mime type throw here escaped the cut loop and killed
            // every retry/fallback on the same track.
            val format = try { ex.getTrackFormat(i) } catch (_: Exception) { continue }
            val mime = mimeOf(format) ?: continue
            val dest = when {
              mime.startsWith("video/") -> videoOut
              mime.startsWith("audio/") && audioOut >= 0 -> audioOut
              else -> continue
            }
            // A piece recorded at different settings (encoder stepped down
            // mid-match) cannot join this muxer: skip that track — for
            // audio, the piece still cuts silent; for video, the piece is
            // skipped below — instead of failing every moment in the cut.
            if (!compatible(formats.getValue(dest), format)) continue
            candidates.getOrPut(dest) { mutableListOf() }.add(i)
          }
          val map = HashMap<Int, Int>()
          val chosenByDest = HashMap<Int, Int>()
          for ((dest, tracks) in candidates) {
            chosenByDest[dest] = tracks.firstOrNull { hasSamples(ex, it) } ?: tracks.first()
          }
          for ((dest, chosen) in chosenByDest) {
            map[chosen] = dest
            ex.selectTrack(chosen)
          }
          if (!map.containsValue(videoOut)) continue
          // A sliver among other joining segments is NOT widened —
          // widening it duplicated the next piece's opening action
          // inside the join (see soleSegment above).
          for ((segmentIndex, segment) in segments.withIndex()) {
            val (rawStartMs, rawEndMs) = segment
            // Never clamp to the container's duration metadata: a piece
            // whose metadata duration is a fraction of its real span
            // (observed on device, 2026-12-14) had every segment past
            // that fraction clamped to nothing — "nothing in those
            // moments" over a playable file. Samples past the real end
            // simply do not exist; the loop below ends at EOF.
            val startMs = clampSegmentMs(rawStartMs)
            // An end before the start is a corrupt plan entry, not a
            // sliver: widening it below resurrected it as 1.5 s of
            // whatever followed the moment.
            if (rawEndMs < startMs) continue
            val endMs = if (soleSegment == Pair(pieceIndex, segmentIndex)) maxOf(clampSegmentMs(rawEndMs), startMs + 1_500) else clampSegmentMs(rawEndMs)
            if (endMs <= startMs) continue
            val endUs = endMs * 1000
            val startUs = startMs * 1000
            // The segment must hold a video sample of its own. A segment
            // past the file's real end (wall-clock span longer than the
            // sample timeline — encoder start delay, dropped frames)
            // seeks back to the last keyframe and used to write that
            // tail as if it were the moment: highlights duplicated the
            // closing action for every out-of-range moment, and a replay
            // played the tail under the moment's label instead of falling
            // to the next attempt. Scan (metadata only, at most the
            // segment) for a video sample inside the window first.
            ex.seekTo(startUs, MediaExtractor.SEEK_TO_PREVIOUS_SYNC)
            var hasVideoInWindow = false
            while (true) {
              val scanTrack = ex.sampleTrackIndex
              if (scanTrack < 0) break
              val scanT = ex.sampleTime
              if (scanT < 0 || scanT > endUs + 5_000_000L) break
              if (map[scanTrack] == videoOut && scanT in startUs..endUs) {
                hasVideoInWindow = true
                break
              }
              if (!ex.advance()) break
            }
            if (!hasVideoInWindow) continue
            // Seek for the lock with ONLY the video track selected: AAC
            // samples are sync samples too, so a seek with audio selected
            // can land on an audio sample a breath before startUs instead
            // of the video keyframe at/before it — the lock scan then
            // waited for the NEXT keyframe and cut away the segment's
            // head (the whole shot, in a sliver segment that starts just
            // before it). Land on the keyframe first, then re-select
            // audio and seek to that keyframe so both tracks start there.
            val audioTrack = map.entries.firstOrNull { it.value == audioOut }?.key
            if (audioTrack != null) ex.unselectTrack(audioTrack)
            ex.seekTo(startUs, MediaExtractor.SEEK_TO_PREVIOUS_SYNC)
            val lockUs = ex.sampleTime
            if (lockUs < 0L || lockUs > endUs) {
              // No keyframe at/before the segment end (the window's
              // frames have nothing to decode from, or the seek ran off
              // the file): skip the segment. Re-seeking audio to 0 on
              // an EOF lock wrote the file from its start under this
              // moment's label instead.
              if (audioTrack != null) ex.selectTrack(audioTrack)
              continue
            }
            if (audioTrack != null) {
              ex.selectTrack(audioTrack)
              ex.seekTo(lockUs, MediaExtractor.SEEK_TO_PREVIOUS_SYNC)
            }
            // Gated on the locking keyframe, not the segment start: a
            // segment starting just after the written end (a dropped
            // interior sliver, a gap shorter than the GOP) still locks
            // back to a keyframe inside the already-written span, and
            // gating on startUs replayed that pre-roll a second time.
            // The audio end is gated the same way and independently:
            // sound running past the written video end (or past a
            // keyframe-locked resume after another file intervened)
            // was rewritten whenever the video resume did not fire.
            val resumeAfter = if (lastVideoKey == inputKey) {
              writtenVideoEndByPath[inputKey]?.takeIf { it >= lockUs }
            } else {
              null
            }
            val resumeAudioAfter = writtenAudioEndByPath[inputKey]?.takeIf { it >= lockUs }
            // Audio timestamped at/after the locking keyframe but stored
            // BEFORE it in the file (the muxer interleaved an audio chunk
            // ahead of the delayed keyframe) was skipped while waiting
            // for the lock, clipping the segment's opening sound. Hold
            // it and flush it once the keyframe is written.
            val preLockAudio = ArrayList<Pair<Long, ByteArray>>()
            var preLockBytes = 0
            var segStart = -1L
            var segVideoEnd = -1L
            var segAudioEnd = -1L
            var segDuration = -1L
            var segWrote = false
            var videoDone = false
            var audioDone = !map.containsValue(audioOut)
            // Flush the held audio in timestamp order, dropping what
            // belongs before the lock. Called after the segment's first
            // video write (the keyframe normally, so the muxer still
            // sees it first) or before its first audio write, whichever
            // comes first: flushing only after the keyframe lost the
            // held audio whenever that keyframe was itself dropped as
            // already-written (the resume lock below).
            fun flushPreLockAudio() {
              for ((audioT, bytes) in preLockAudio.sortedBy { it.first }) {
                if (audioT < segStart) continue
                if (resumeAudioAfter != null && audioT <= resumeAudioAfter) continue
                var audioPts = outBase + (audioT - segStart)
                val prevAudio = lastPts[audioOut]
                if (prevAudio != null && audioPts <= prevAudio) audioPts = prevAudio + 1L
                info.offset = 0
                info.size = bytes.size
                info.presentationTimeUs = audioPts
                info.flags = MediaCodec.BUFFER_FLAG_KEY_FRAME
                muxer.writeSampleData(audioOut, ByteBuffer.wrap(bytes), info)
                segAudioEnd = maxOf(segAudioEnd, audioT)
                lastPts[audioOut] = audioPts
                segDuration = maxOf(segDuration, audioPts - outBase)
              }
              preLockAudio.clear()
              preLockBytes = 0
            }
            while (true) {
              val track = ex.sampleTrackIndex
              if (track < 0) break
              val t = ex.sampleTime
              if (t < 0) break
              // Samples are stored roughly chronologically, so once we are
              // well past the segment end nothing belonging to it remains.
              // Without this bound, a track that ended or gapped before
              // endUs (mic off, audio dropped under an ad) never marked
              // itself done and the loop advanced through the rest of the
              // file — per segment, on a long piece.
              if (t > endUs + 5_000_000L) break
              val dst = map[track]
              if (dst != null) {
                val isVideo = dst == videoOut
                val isSync = (ex.sampleFlags and MediaExtractor.SAMPLE_FLAG_SYNC) != 0
                // Lock segment start to the first video keyframe so audio/video start cleanly together.
                if (segStart < 0) {
                  if (isVideo && isSync) {
                    // The first keyframe is already past the segment's end
                    // (a sliver inside one GOP): no video can be cut here.
                    if (t > endUs) break
                    // Already shown from this file earlier in the join:
                    // resume just after the written end, dropping only
                    // the frames already written (the t < segStart skip
                    // below). Locking onto the NEXT keyframe instead
                    // also dropped every new frame between the written
                    // end and that keyframe — up to a whole GOP of the
                    // moment. Those frames decode against the GOP the
                    // earlier segment already wrote, so they are safe
                    // to keep; +1 keeps the written end itself out.
                    segStart = if (resumeAfter != null && t <= resumeAfter) resumeAfter + 1 else t
                  } else {
                    // Hold audio that could belong to the segment once
                    // it locks (see preLockAudio above); anything at or
                    // before the already-written end, or past this
                    // segment's end, can never be flushed.
                    if (!isVideo && t <= endUs && (resumeAfter == null || t > resumeAfter) &&
                      (resumeAudioAfter == null || t > resumeAudioAfter)) {
                      val sampleBytes = ex.sampleSize
                      // Held audio is capped at 8 MB in total below:
                      // a single sample past that was grown for,
                      // read and copied, then evicted by its own
                      // size — the allocation bought nothing.
                      if (sampleBytes in (buf.capacity() + 1)..(8L * 1024 * 1024)) {
                        buf = ByteBuffer.allocate(
                          minOf(maxOf(sampleBytes, buf.capacity() * 2L), 32L * 1024 * 1024).toInt(),
                        )
                      }
                      val size = if (sampleBytes > 8L * 1024 * 1024) -1 else try {
                        ex.readSampleData(buf, 0)
                      } catch (_: java.nio.BufferOverflowException) {
                        -1
                      }
                      if (size > 0) {
                        val bytes = ByteArray(size)
                        buf.position(0)
                        buf.get(bytes)
                        preLockAudio.add(Pair(t, bytes))
                        preLockBytes += size
                        // One GOP of audio is the honest bound; a
                        // pathological file must not grow this without
                        // limit while no keyframe arrives. Oldest goes
                        // first — the frames nearest the lock matter.
                        while (preLockBytes > 8 * 1024 * 1024 && preLockAudio.isNotEmpty()) {
                          preLockBytes -= preLockAudio.removeAt(0).second.size
                        }
                      }
                    }
                    if (!ex.advance()) break
                    continue
                  }
                }
                if (t > endUs) {
                  if (isVideo) videoDone = true else audioDone = true
                  if (videoDone && audioDone) break
                  if (!ex.advance()) break
                  continue
                }
                // Audio timestamped before the keyframe but stored after it
                // belongs to before the segment: clamping it to segStart
                // collapsed several AAC frames onto the opening instant.
                if (t < segStart) {
                  if (!ex.advance()) break
                  continue
                }
                // Sound this file already contributed to the join (its
                // tail past the last written video frame) is not new
                // action: writing it again duplicated it (see
                // writtenAudioEndByPath above).
                if (!isVideo && resumeAudioAfter != null && t <= resumeAudioAfter) {
                  if (!ex.advance()) break
                  continue
                }
                val rel = t - segStart
                var pts = outBase + rel
                val prev = lastPts[dst]
                if (prev != null && pts <= prev) {
                  pts = prev + 1L
                }
                info.offset = 0
                // Grow from the sample's own size first: readSampleData
                // on a too-small buffer does not reliably throw
                // BufferOverflowException (the native side can fail the
                // read another way), and that failure killed the whole
                // cut, retries and fallback included, on the same frame.
                val sampleBytes = ex.sampleSize
                // Past the cap the sample is skipped below without
                // being read: growing first allocated the full
                // 32 MB for a sample that was never going to be
                // read, on the weak phone the cap exists for.
                if (sampleBytes in (buf.capacity() + 1)..(32L * 1024 * 1024)) {
                  buf = ByteBuffer.allocate(
                    minOf(maxOf(sampleBytes, buf.capacity() * 2L), 32L * 1024 * 1024).toInt(),
                  )
                }
                info.size = if (sampleBytes > 32L * 1024 * 1024) {
                  // Past the buffer cap: reading it threw and killed
                  // the whole cut (retries included, same sample).
                  // Report it empty — the skip below drops it and
                  // un-locks an opening keyframe.
                  0
                } else try {
                  ex.readSampleData(buf, 0)
                } catch (overflow: java.nio.BufferOverflowException) {
                  // A keyframe bigger than the declared max input size:
                  // grow and re-read the same sample instead of dying.
                  if (buf.capacity() >= 32 * 1024 * 1024) 0 else {
                    // Straight to the cap, and guarded: doubling
                    // could still undershoot a sample whose real
                    // size outran its declared one, and the retry
                    // read then threw out of the whole cut.
                    buf = ByteBuffer.allocate(32 * 1024 * 1024)
                    try { ex.readSampleData(buf, 0) } catch (_: java.nio.BufferOverflowException) { 0 }
                  }
                }
                if (info.size < 0) break
                if (info.size == 0) {
                  // An empty sample must not reach the muxer (it throws and
                  // kills the whole cut, retries included): skip it. An
                  // empty opening keyframe also un-locks the segment, or
                  // the following non-sync frames were written with no
                  // keyframe to decode from (black until the next IDR).
                  if (isVideo && isSync && !segWrote) segStart = -1L
                  if (!ex.advance()) break
                  continue
                }
                if (!isVideo && preLockAudio.isNotEmpty()) {
                  // An audio sample is this segment's first write (the
                  // locking keyframe was dropped as already-written):
                  // the held audio goes in first, or it would land
                  // behind this sample and be bumped onto its instant.
                  val sampleSize = info.size
                  flushPreLockAudio()
                  info.offset = 0
                  info.size = sampleSize
                  val prevAfterFlush = lastPts[dst]
                  if (prevAfterFlush != null && pts <= prevAfterFlush) pts = prevAfterFlush + 1L
                }
                info.presentationTimeUs = pts
                info.flags = if (isSync) MediaCodec.BUFFER_FLAG_KEY_FRAME else 0
                muxer.writeSampleData(dst, buf, info)
                if (isVideo && requiredMoment != null && input == requiredMoment.first &&
                  kotlin.math.abs(t / 1000L - requiredMoment.second) <= ReplayTiming.TAIL_MS) momentWritten = true
                lastPts[dst] = pts
                wrote = true
                segWrote = true
                if (isVideo) segVideoEnd = maxOf(segVideoEnd, t) else segAudioEnd = maxOf(segAudioEnd, t)
                segDuration = maxOf(segDuration, pts - outBase)
                if (isVideo && preLockAudio.isNotEmpty()) flushPreLockAudio()
              }
              if (!ex.advance()) break
            }
            if (segVideoEnd >= 0L) {
              writtenVideoEndByPath[inputKey] = maxOf(writtenVideoEndByPath[inputKey] ?: -1L, segVideoEnd)
              lastVideoKey = inputKey
            }
            if (segAudioEnd >= 0L) {
              writtenAudioEndByPath[inputKey] = maxOf(writtenAudioEndByPath[inputKey] ?: -1L, segAudioEnd)
            }
            if (segDuration >= 0L) {
              outBase += segDuration + frameDurationUs
            }
          }
        } finally {
          try { ex.release() } catch (_: Exception) {}
        }
      }
      if (wrote) try { muxer.stop() } catch (_: Exception) {}
      try { muxer.release() } catch (_: Exception) {}
      released = true
      require(wrote) { "nothing in those moments" }
      require(momentWritten) { "No video sample near the requested play." }
      // Verify the joined file before handing it to a player/share sheet:
      // a corrupt join must trigger the caller's fallback/rejoin, never be
      // reused from cache as if it were the video.
      val outFile = File(output)
      require(outFile.exists() && outFile.length() > 0L && isReadable(output)) {
        "joined video could not be read"
      }
      return output
    } catch (e: Throwable) {
      if (!released) {
        try {
          if (started && wrote) muxer.stop()
        } catch (_: Exception) {
        }
        try {
          muxer.release()
        } catch (_: Exception) {
        }
      }
      try { File(output).delete() } catch (_: Exception) {}
      throw e
    }
  }
}
