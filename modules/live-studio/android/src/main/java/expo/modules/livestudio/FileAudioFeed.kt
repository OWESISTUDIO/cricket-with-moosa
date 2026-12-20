package expo.modules.livestudio

import android.content.res.AssetFileDescriptor
import android.content.res.AssetManager
import android.media.AudioFormat
import android.media.MediaCodec
import android.media.MediaExtractor
import android.media.MediaCodecList
import android.media.MediaFormat
import android.util.Log
import com.pedro.encoder.input.audio.CustomAudioEffect
import java.io.ByteArrayOutputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder

/**
 * A media file's own sound, fed into the live stream through the mic path.
 *
 * RootEncoder's audio encoder has no public "give me PCM" entry point (its AudioEncoder is
 * private to Camera2Base), but Camera2Base lets the app replace the mic's PCM with a
 * CustomAudioEffect. While a file's audio is active, the effect swaps the mic's samples for
 * the file's decoded PCM; the encoder's timestamps still come from the mic, so the sound stays
 * in step with the stream. The phone speaker stays silent (the MediaPlayer stays muted), so
 * nothing feeds back into the mic.
 *
 * The file is decoded to 44.1 kHz stereo 16-bit PCM — the format the stream's audio encoder
 * was prepared with — resampling and channel-converting on the way. A file with no audio track
 * simply has no sound: start() returns false and the caller keeps the old video-only
 * behaviour. Any decode error mid-file also degrades to silence, never to a crash or a
 * stopped video.
 */
class FileAudioFeed {

  companion object {
    private const val TAG = "FileAudioFeed"
    private const val OUT_SAMPLE_RATE = 44100
    private const val MAX_QUEUED_BYTES = 8 * 1024 * 1024
    /** External (mirror) PCM delay line: the tee copies sound as it is
     *  written to the player's AudioTrack, ~200 ms before its video
     *  frame is presented (MirrorPlayer pins that buffer), and the
     *  picture then passes the GL + encoder pipeline. Holding the
     *  newest 300 ms back puts sound on the picture instead of ahead
     *  of it ("video bad me aati hai, awaz pehle", FAISAL 2026-12-18).
     *  The queue cap is delay + 300 ms headroom: past that the oldest
     *  audio drops, so a burst or a preview before live can never
     *  leave the sound seconds behind the picture. */
    private const val EXTERNAL_DELAY_BYTES = OUT_SAMPLE_RATE * 4 * 3 / 10
    private const val EXTERNAL_MAX_BYTES = OUT_SAMPLE_RATE * 4 * 6 / 10
  }

  /** True while a file's audio is replacing the mic. LiveStudioView reads this to keep the mic live. */
  @Volatile
  var isActive = false
    private set

  // Keep mic samples out even while a decoder is being replaced or has failed.
  @Volatile var mirrorOnly = false
  private val lock = Object()
  private val queue = ArrayDeque<ByteArray>()
  private var queuedBytes = 0
  private var leftover: ByteArray? = null
  private var leftoverPos = 0

  @Volatile
  private var decodeThread: Thread? = null

  /** Bundled one-shot clips (whooshes, horn) decoded once into memory:
   *  name+gain -> 44.1 kHz stereo PCM. Playing from here skips the
   *  extractor/decoder spin-up that made the whoosh land late. */
  private val clipCache = HashMap<String, ByteArray>()
  /** Bytes of the playing clip not yet consumed by the mic path, and who
   *  to tell when they run out. Guarded by lock. */
  private var clipRemaining = 0L
  private var clipOnEnded: (() -> Unit)? = null
  private var clipGeneration = 0L

  private fun isCurrentWorker(): Boolean = decodeThread === Thread.currentThread()

  /** The effect LiveStudioView installs once with camera.setCustomAudioEffect(). */
  val effect = object : CustomAudioEffect() {
    override fun process(pcmBuffer: ByteArray): ByteArray {
      if (!isActive && !mirrorOnly) return pcmBuffer
      val out = ByteArray(pcmBuffer.size)
      var pos = 0
      var clipEnded: (() -> Unit)? = null
      synchronized(lock) {
        if (mirrorOnly && externalToken == null) return out
        // Mirror delay line (see EXTERNAL_DELAY_BYTES): drain only
        // what is older than the held-back tail. File/clip audio is
        // not delayed — its picture is the ad/replay filter itself.
        var budget = out.size
        if (externalToken != null) {
          val held = queuedBytes + (leftover?.let { it.size - leftoverPos } ?: 0)
          budget = minOf(out.size, maxOf(0, held - EXTERNAL_DELAY_BYTES))
        }
        while (pos < budget) {
          val chunk = leftover ?: queue.removeFirstOrNull()?.also {
            queuedBytes -= it.size
            lock.notifyAll()
            leftover = it
            leftoverPos = 0
          } ?: break
          val take = minOf(chunk.size - leftoverPos, budget - pos)
          chunk.copyInto(out, pos, leftoverPos, leftoverPos + take)
          leftoverPos += take
          pos += take
          if (leftoverPos >= chunk.size) leftover = null
        }
        if (clipRemaining > 0L) {
          clipRemaining -= pos
          if (clipRemaining <= 0L) {
            clipRemaining = 0L
            isActive = false
            clipEnded = clipOnEnded
            clipOnEnded = null
          }
        }
      }
      // The clip's last bytes are in this buffer; hand the mic back now
      // instead of waiting for a watcher to notice the queue drained.
      clipEnded?.let { ended ->
        Thread({ try { ended() } catch (_: Exception) {} }, "file-audio-clip-end").start()
      }
      return out
    }
  }

  /** Queues file opening and decoding off the caller/UI thread. True means queued;
   * unreadable/missing audio reports through onFailed on the worker. */
  fun start(path: String, onEnded: (() -> Unit)? = null, onFailed: (() -> Unit)? = null): Boolean =
    launch(null, null, path, onEnded, onFailed)

  fun startAsset(assets: AssetManager, name: String, onEnded: (() -> Unit)? = null, onFailed: (() -> Unit)? = null): Boolean =
    launch(assets, name, null, onEnded, onFailed)

  /**
   * Decodes a bundled WAV clip into memory at [gain] (the whooshes are
   * light: well under the mic), so playing it later is instant — no
   * extractor, no decoder spin-up, no sound delay behind the graphic.
   * Safe to call repeatedly; a clip that cannot be read simply is not
   * cached and playClip falls back to the decode path.
   */
  fun preloadClip(assets: AssetManager, name: String, gain: Float) {
    val key = "$name@$gain"
    synchronized(lock) { if (clipCache.containsKey(key)) return }
    val pcm = try {
      assets.open(name).use { decodeWavClip(it.readBytes(), gain) }
    } catch (_: Exception) {
      null
    } ?: return
    synchronized(lock) { clipCache[key] = pcm }
  }

  /**
   * Plays a preloaded clip into the stream at once. False when the clip
   * was not preloaded (caller falls back to startAsset) or the feed is
   * busy with an ad/replay — a one-shot never talks over them.
   */
  fun playClip(name: String, gain: Float, onEnded: (() -> Unit)? = null): Boolean {
    synchronized(lock) {
      if (isActive) return false
      val pcm = clipCache["$name@$gain"] ?: return false
      stop()
      queue.addLast(pcm)
      queuedBytes += pcm.size
      clipRemaining = pcm.size.toLong()
      clipOnEnded = onEnded
      isActive = true
      val generation = ++clipGeneration
      // If nothing consumes the clip (live not running, audio path idle),
      // hand the mic back after the clip's own length plus a grace —
      // otherwise isActive stuck true and every later sound was skipped.
      val clipMs = pcm.size * 1000L / (OUT_SAMPLE_RATE * 4)
      Thread({
        try { Thread.sleep(clipMs + 3000) } catch (_: InterruptedException) { return@Thread }
        var ended: (() -> Unit)? = null
        synchronized(lock) {
          if (clipGeneration == generation && clipRemaining > 0L) {
            clipRemaining = 0L
            isActive = false
            queue.clear()
            queuedBytes = 0
            leftover = null
            leftoverPos = 0
            ended = clipOnEnded
            clipOnEnded = null
          }
        }
        try { ended?.invoke() } catch (_: Exception) {}
      }, "file-audio-clip-watchdog").start()
      return true
    }
  }

  /** WAV (PCM16, mono/stereo, 44.1 kHz) -> stereo PCM16 at [gain], or null. */
  private fun decodeWavClip(bytes: ByteArray, gain: Float): ByteArray? {
    if (bytes.size < 44) return null
    val buf = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN)
    fun tag(at: Int) = String(bytes, at, 4, Charsets.US_ASCII)
    if (tag(0) != "RIFF" || tag(8) != "WAVE") return null
    var channels = 0
    var sampleRate = 0
    var bits = 0
    var dataAt = -1
    var dataSize = 0
    var at = 12
    while (at + 8 <= bytes.size) {
      val size = buf.getInt(at + 4)
      if (size < 0 || at + 8 + size > bytes.size) return null
      when (tag(at)) {
        "fmt " -> {
          if (buf.getShort(at + 8).toInt() != 1) return null // PCM only
          channels = buf.getShort(at + 10).toInt()
          sampleRate = buf.getInt(at + 12)
          bits = buf.getShort(at + 22).toInt()
        }
        "data" -> {
          dataAt = at + 8
          dataSize = size
        }
      }
      at += 8 + size + (size % 2)
    }
    if (dataAt < 0 || bits != 16 || sampleRate != OUT_SAMPLE_RATE || channels !in 1..2) return null
    val frames = dataSize / (2 * channels)
    val out = ByteArrayOutputStream(frames * 4)
    val g = gain.coerceIn(0f, 1f)
    for (f in 0 until frames) {
      val base = dataAt + f * 2 * channels
      val left = (buf.getShort(base) * g).toInt().coerceIn(-32768, 32767)
      val right = if (channels == 2) (buf.getShort(base + 2) * g).toInt().coerceIn(-32768, 32767) else left
      out.write(left and 0xff); out.write((left shr 8) and 0xff)
      out.write(right and 0xff); out.write((right shr 8) and 0xff)
    }
    return out.toByteArray().takeIf { it.isNotEmpty() }
  }

  private fun launch(assets: AssetManager?, name: String?, path: String?, onEnded: (() -> Unit)?, onFailed: (() -> Unit)?): Boolean {
    stop()
    val thread = Thread({
      var extractor: MediaExtractor? = null
      var afd: AssetFileDescriptor? = null
      var handedToDecoder = false
      try {
        if (isCurrentWorker()) {
          val opened = MediaExtractor()
          extractor = opened
          if (assets != null && name != null) {
            val descriptor = assets.openFd(name)
            afd = descriptor
            opened.setDataSource(descriptor.fileDescriptor, descriptor.startOffset, descriptor.length)
          } else {
            opened.setDataSource(requireNotNull(path))
          }
          var track = -1
          var mime: String? = null
          val audioTracks = ArrayList<Pair<Int, String>>()
          for (i in 0 until opened.trackCount) {
            // Per-track guard (the BallSpeed twin): one track whose
            // format/mime read throws failed the whole clip instead
            // of skipping to the audio track.
            val candidate = try {
              opened.getTrackFormat(i).getString(MediaFormat.KEY_MIME)
            } catch (_: Exception) {
              null
            } ?: continue
            if (candidate.startsWith("audio/")) audioTracks.add(Pair(i, candidate))
          }
          // First track this phone can actually decode: a file whose
          // first audio track is a codec the phone lacks (TrueHD/DTS
          // ahead of the AAC track) reported no-audio instead of
          // playing the track it could read.
          val chosen = audioTracks.firstOrNull { (index, _) ->
            try {
              MediaCodecList(MediaCodecList.REGULAR_CODECS)
                .findDecoderForFormat(opened.getTrackFormat(index)) != null
            } catch (_: Exception) {
              false
            }
          } ?: audioTracks.firstOrNull()
          if (chosen != null) {
            track = chosen.first
            mime = chosen.second
          }
          if (track < 0) {
            // No audio track at all is a silent file, not a failure:
            // reporting onFailed here told the scorer a video-only
            // sponsor ad was "playing without its sound — this phone
            // could not read the ad's audio" on every showing, when
            // there was never any sound to read. Hand the mic back
            // through the ended path; a track that exists but cannot
            // be decoded still reports onFailed below.
            synchronized(lock) {
              if (isCurrentWorker()) {
                isActive = false
                try { onEnded?.invoke() } catch (_: Exception) {}
              }
            }
          } else if (isCurrentWorker()) {
            require(mime != null) { "No readable audio track" }
            handedToDecoder = true
            decodeLoop(opened, track, requireNotNull(mime), afd, onEnded, onFailed)
          }
        }
      } catch (e: Exception) {
        Log.i(TAG, "audio open/decode failed: ${e.message}")
        synchronized(lock) {
          if (isCurrentWorker()) {
            isActive = false
            try { onFailed?.invoke() } catch (_: Exception) {}
          }
        }
      } finally {
        if (!handedToDecoder) {
          try { extractor?.release() } catch (_: Exception) {}
          try { afd?.close() } catch (_: Exception) {}
        }
      }
    }, "file-audio-feed").apply { priority = Thread.MAX_PRIORITY - 1 }
    synchronized(lock) {
      isActive = true
      decodeThread = thread
    }
    try {
      thread.start()
    } catch (e: Exception) {
      // Only retire our own claim: a newer launch may already have
      // replaced decodeThread, and stop() would kill its sound.
      synchronized(lock) {
        if (decodeThread === thread) {
          decodeThread = null
          isActive = false
          queue.clear()
          queuedBytes = 0
          leftover = null
          leftoverPos = 0
          lock.notifyAll()
        }
      }
      return false
    }
    return true
  }

  /**
   * External PCM mode (mirror live): another player (ExoPlayer) decodes
   * the source live and pushes 44.1 kHz stereo PCM16 here; it replaces
   * the mic exactly like a file's sound. The queue is kept short
   * (EXTERNAL_MAX_BYTES) and drops the OLDEST audio past that, so a
   * stall can never build up delay — and the newest
   * EXTERNAL_DELAY_BYTES are held back in process() so the sound
   * lands on the picture, not ahead of it. Returns a token:
   * pushes/stops with a stale token (a retired
   * mirror session) are ignored, so they cannot silence or feed over a
   * newer sound.
   */
  private var externalToken: Any? = null

  fun startExternal(): Any {
    stop()
    val token = Any()
    synchronized(lock) {
      externalToken = token
      isActive = true
    }
    return token
  }

  // Discard preview samples at live start and audio from before a seek.
  fun clearExternal(token: Any? = null) {
    synchronized(lock) {
      if (externalToken == null || (token != null && token !== externalToken)) return
      queue.clear()
      queuedBytes = 0
      leftover = null
      leftoverPos = 0
    }
  }

  fun pushExternal(token: Any, pcm: ByteArray) {
    if (pcm.isEmpty()) return
    synchronized(lock) {
      if (externalToken !== token) return
      queue.addLast(pcm)
      queuedBytes += pcm.size
      val cap = EXTERNAL_MAX_BYTES
      while (queuedBytes > cap && queue.size > 1) {
        val dropped = queue.removeFirst()
        queuedBytes -= dropped.size
        if (leftover === dropped) {
          leftover = null
          leftoverPos = 0
        }
      }
    }
  }

  fun stopExternal(token: Any) {
    synchronized(lock) {
      if (externalToken !== token) return
      stop()
    }
  }

  /** Stops any feeding, releases the decoder and hands the mic back. Safe to call repeatedly. */
  fun stop() {
    synchronized(lock) {
      // Retire this worker immediately. It releases its own codec in finally;
      // the UI must not wait for a codec thread to finish during a replay switch.
      decodeThread = null
      externalToken = null
      isActive = false
      clipRemaining = 0L
      clipOnEnded = null
      queue.clear()
      queuedBytes = 0
      leftover = null
      leftoverPos = 0
      lock.notifyAll()
    }
  }

  /** False when the PCM was abandoned: this worker was retired, or the
   *  queue stayed full with nobody draining it (see below). */
  private fun offer(bytes: ByteArray): Boolean {
    if (bytes.isEmpty()) return true
    synchronized(lock) {
      // A retired decoder may finish a buffer after a new file has started.
      if (!isCurrentWorker()) return false
      // Decode ahead only up to the buffer budget. Dropping the oldest PCM
      // skips the beginning of long clips when decoding outruns playback.
      // The wait is bounded by drain progress, like the decode loop and
      // the drain after it: if the consumer goes away mid-clip (the live
      // ends under a long ad, whose teardown nobody runs), the queue
      // never empties and this wait never ended — isActive stayed true,
      // the mic stayed replaced, the clean recorder dropped all its
      // audio, and the stale queued sound drained into the NEXT live.
      // A live consumer drains in real time, so the queue shrinking is
      // progress; ten seconds of no shrink is nobody listening.
      var lastQueuedBytes = queuedBytes
      var lastOfferProgressAt = System.currentTimeMillis()
      while (isCurrentWorker() && queuedBytes > 0 && queuedBytes.toLong() + bytes.size > MAX_QUEUED_BYTES) {
        try { lock.wait(100) } catch (_: InterruptedException) { return false }
        val now = System.currentTimeMillis()
        if (queuedBytes < lastQueuedBytes) {
          lastQueuedBytes = queuedBytes
          lastOfferProgressAt = now
        } else if (now - lastOfferProgressAt > 10_000L) {
          Log.i(TAG, "audio queue not draining; handing the mic back")
          return false
        }
      }
      if (!isCurrentWorker()) return false
      queue.addLast(bytes)
      queuedBytes += bytes.size
      return true
    }
  }

  private fun decodeLoop(extractor: MediaExtractor, audioTrack: Int, mime: String, afd: AssetFileDescriptor?, onEnded: (() -> Unit)?, onFailed: (() -> Unit)?) {
    val decoder: MediaCodec
    var preparingDecoder: MediaCodec? = null
    try {
      extractor.selectTrack(audioTrack)
      decoder = MediaCodec.createDecoderByType(mime)
      preparingDecoder = decoder
      decoder.configure(extractor.getTrackFormat(audioTrack), null, null, 0)
      decoder.start()
    } catch (e: Exception) {
      Log.i(TAG, "audio decode failed to start: ${e.message}")
      try {
        preparingDecoder?.release()
      } catch (_: Exception) {
      }
      try {
        extractor.release()
      } catch (_: Exception) {
      }
      try {
        afd?.close()
      } catch (_: Exception) {
      }
      // The file has an audio track but this phone could not decode it (a codec
      // it lacks, or the ad's own player holding the only decoder): say so,
      // instead of the feed dying in silence after start() promised sound.
      synchronized(lock) {
        if (!isCurrentWorker()) return
        isActive = false
        try {
          onFailed?.invoke()
        } catch (_: Exception) {
        }
      }
      return
    }
    val converter = PcmConverter()
    var outputEos = false
    var decodeStalled = false
    // How much sound actually reached the queue: a feed that ends (or dies)
    // having produced nothing is a failure the caller should hear about.
    var offeredBytes = 0L
    try {
      converter.setFormat(extractor.getTrackFormat(audioTrack))
      val info = MediaCodec.BufferInfo()
      var inputEos = false
      // A codec that wedges without an error or EOS (heat) looped here
      // forever: isActive stayed true, the mic stayed replaced by
      // silence, every later whoosh/horn was skipped as "feed busy" and
      // the clean recorder dropped ALL its audio — the drain bound
      // below never got a chance to run because decoding never ended.
      // The ownerless sting has no teardown to rescue it. No input
      // taken and no output produced for a few seconds is a hung
      // decoder, not a slow one (a live consumer keeps offer()
      // returning, which also counts as progress below).
      var lastDecodeProgressAt = System.currentTimeMillis()
      var inputExhausted = false
      while (isCurrentWorker() && !outputEos) {
        var progressed = false
        var offerAbandoned = false
        if (!inputEos) {
          val inIndex = decoder.dequeueInputBuffer(10_000)
          if (inIndex >= 0) {
            val inBuf = decoder.getInputBuffer(inIndex)
            if (inBuf == null) {
              // A null input buffer NPEd out of the decode loop: the
              // clip truncated and (once some PCM had offered) reported
              // as ended. Return the slot empty and let the stall
              // bound judge a codec that keeps doing it.
              try { decoder.queueInputBuffer(inIndex, 0, 0, 0, 0) } catch (_: Exception) {}
            } else {
            // advance() said there is no next sample: queue EOS next
            // instead of trusting readSampleData to start returning -1.
            // A corrupt file whose extractor stays on one sample was
            // re-queued forever — genuine input/output progress the
            // stall bound below can never catch, the same clip looping
            // into the stream with the mic never handed back.
            // A sample bigger than the decoder's input buffer threw
            // out of readSampleData and truncated the clip (the
            // BallSpeedDetect twin): skip it, queue the slot empty.
            var skippedOversize = false
            val sampleSize = if (inputExhausted) -1
              else if (extractor.sampleSize > inBuf.capacity()) {
                if (!extractor.advance()) inputExhausted = true
                skippedOversize = true
                0
              } else try {
                extractor.readSampleData(inBuf, 0)
              } catch (_: java.nio.BufferOverflowException) {
                // Declared size fit, real sample did not: the
                // oversize skip above, one lie later — unguarded
                // it truncated the clip instead of skipping one
                // sample.
                if (!extractor.advance()) inputExhausted = true
                skippedOversize = true
                0
              }
            if (sampleSize < 0) {
              decoder.queueInputBuffer(inIndex, 0, 0, 0, MediaCodec.BUFFER_FLAG_END_OF_STREAM)
              inputEos = true
              progressed = true
            } else if (sampleSize == 0) {
              // The skipped oversize sample above: return the buffer
              // empty (advance already ran; sampleTime is the next
              // sample's, not this one's). A genuine zero-size sample
              // read as 0 too, but advance had NOT run for it: the
              // same empty sample was re-read until the stall bound
              // killed the clip and handed the mic back mid-ad.
              if (!skippedOversize && !extractor.advance()) inputExhausted = true
              try { decoder.queueInputBuffer(inIndex, 0, 0, 0, 0) } catch (_: Exception) {}
            } else {
              decoder.queueInputBuffer(inIndex, 0, sampleSize, extractor.sampleTime, 0)
              if (!extractor.advance()) inputExhausted = true
              // An empty sample is not progress either (the input twin
              // of the empty output buffer below): a corrupt file
              // handing back 0-size samples while advance() keeps
              // saying yes fed the decoder nothing forever, resetting
              // the stall bound on every empty feed.
              if (sampleSize > 0) progressed = true
            }
            }
          }
        }
        val outIndex = decoder.dequeueOutputBuffer(info, 10_000)
        when {
          outIndex >= 0 -> {
            val outBuf = decoder.getOutputBuffer(outIndex)
            var producedPcm = false
            // A null buffer or malformed offset/size threw out of the
            // loop and truncated the clip (reported ended once some
            // PCM had offered): skip the bad buffer, release below.
            if (outBuf != null && info.size > 0 && info.offset >= 0 &&
              info.offset.toLong() + info.size.toLong() <= outBuf.capacity()
            ) {
              val bytes = ByteArray(info.size)
              outBuf.position(info.offset)
              outBuf.limit(info.offset + info.size)
              outBuf.get(bytes)
              val pcm = converter.convert(bytes)
              if (pcm.isNotEmpty()) {
                producedPcm = true
                if (offer(pcm)) offeredBytes += pcm.size else offerAbandoned = true
              }
            }
            if (info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0) outputEos = true
            // Guarded: a throw ended the decode mid-clip (the tail flush
            // skipped, the sound truncated) instead of releasing on.
            try { decoder.releaseOutputBuffer(outIndex, false) } catch (_: Exception) {}
            // An empty output buffer is not progress: a wedged codec
            // handing back empty buffers (no EOS, no sound) reset the
            // stall bound forever, so the pass-27 bound never fired
            // and the mic stayed replaced by silence. Sound that
            // actually reached the queue (or the EOS itself) is
            // progress — a non-empty buffer converting to no PCM at
            // all (codec-config, sub-frame scraps) rides on the real
            // input/output progress around it, like the empty buffer.
            if (producedPcm || outputEos) progressed = true
          }
          outIndex == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED -> {
            // Not progress on its own: a wedged codec alternating
            // format changes reset the stall bound forever with no
            // sound ever produced. A real format change is followed
            // by real input/output, which counts.
            converter.setFormat(decoder.outputFormat)
          }
          // INFO_TRY_AGAIN_LATER: loop again.
        }
        if (offerAbandoned) {
          // Nobody is draining the queue (see offer): stop decoding and
          // hand the mic back through the drain/report path below,
          // instead of decoding a whole ad into a queue nobody hears.
          decodeStalled = true
          break
        }
        if (progressed) {
          lastDecodeProgressAt = System.currentTimeMillis()
        } else if (System.currentTimeMillis() - lastDecodeProgressAt > 10_000L) {
          Log.i(TAG, "audio decode stalled; handing the mic back")
          decodeStalled = true
          break
        }
      }
      // A stalled decoder's converter tail is a few frames at most;
      // offering it could block on a full queue nobody is draining,
      // re-wedging the feed the stall break just freed.
      val tail = if (decodeStalled) ByteArray(0) else converter.flush()
      if (tail.isNotEmpty() && offer(tail)) {
        offeredBytes += tail.size
      }
    } catch (e: Exception) {
      Log.i(TAG, "audio decode stopped: ${e.message}")
    } finally {
      try {
        decoder.stop()
      } catch (_: Exception) {
      }
      try {
        decoder.release()
      } catch (_: Exception) {
      }
      try {
        extractor.release()
      } catch (_: Exception) {
      }
      try {
        afd?.close()
      } catch (_: Exception) {
      }
    }
    // The clip played out on its own (not stopped, not failed): tell the caller, so a
    // one-shot sound (the horn) can hand the mic back instead of holding silence.
    // Decoding may finish well before the mic consumes the queued PCM. Do not
    // report completion (or return to microphone audio) until it has drained —
    // but only while it IS draining. If the consumer goes away mid-clip (the
    // live ends under a graphic whoosh, which has no player teardown to stop
    // this feed), the queue never empties: isActive stayed true for the rest
    // of the match, every later whoosh/horn was skipped as "feed busy", and
    // the clean recorder dropped ALL its audio (dropAudio reads isActive),
    // so every replay cut afterwards was silent. No consumption for a few
    // seconds means nobody is listening: hand the mic back.
    var lastRemaining = Long.MAX_VALUE
    var lastProgressAt = System.currentTimeMillis()
    while (isCurrentWorker() && offeredBytes > 0L) {
      val remaining = synchronized(lock) {
        queuedBytes.toLong() + (leftover?.let { it.size - leftoverPos } ?: 0)
      }
      if (remaining <= 0L) break
      val now = System.currentTimeMillis()
      if (remaining < lastRemaining) {
        lastRemaining = remaining
        lastProgressAt = now
      } else if (now - lastProgressAt > 3_000L) {
        break
      }
      try { Thread.sleep(20) } catch (_: InterruptedException) { break }
    }
    synchronized(lock) {
    if (!isCurrentWorker()) return
    isActive = false
    // Discard any undrained remainder (the no-consumer break above): it
    // must not surface if a later clip re-activates the feed.
    queue.clear()
    queuedBytes = 0
    leftover = null
    leftoverPos = 0
    if (offeredBytes > 0L) {
      try {
        onEnded?.invoke()
      } catch (_: Exception) {
      }
    } else {
      // The track existed but not one frame of sound came out of it (the decode
      // died on the way, every sample was unreadable, or the track was
      // empty and simply reached EOS): the caller is told, where before
      // an EOS with no PCM reported "ended" and a sponsor ad whose audio
      // track held nothing played silently with no word to the scorer —
      // the silent-file case is the no-track branch in launch(), not this.
      try {
        onFailed?.invoke()
      } catch (_: Exception) {
      }
    }
    }
  }

  /**
   * Decoded PCM (any sample rate, mono/stereo/multi-channel, 16-bit or float) to 44.1 kHz
   * stereo 16-bit PCM, in the order the decoder produces it. Sample-rate conversion is
   * linear interpolation between neighbouring frames, with the tail carried over so the
   * stream stays continuous across decoder chunks.
   */
  private class PcmConverter {
    private var inRate = OUT_SAMPLE_RATE
    private var inChannels = 2
    private var inEncoding = AudioFormat.ENCODING_PCM_16BIT
    private var floatPcm = false
    private var eightBitPcm = false
    private var thirtyTwoBitPcm = false
    private var twentyFourBitPcm = false

    // Leftover stereo frames (interleaved L,R) not yet consumed by the resampler.
    private var carry = ShortArray(0)
    private var carryFrames = 0
    private var readPos = 0.0

    fun setFormat(format: MediaFormat) {
      // A value stored as another numeric type threw out of
      // getInteger — at decode start that failed the whole clip, at
      // a format change it truncated it. Keep the previous values.
      try { setFormatInner(format) } catch (_: Exception) {}
    }

    private fun setFormatInner(format: MediaFormat) {
      // Read every value before assigning any: a later value stored
      // as another numeric type threw after the rate had already
      // landed, leaving the new rate paired with the old channel
      // count/encoding — resampled at one format, framed as
      // another, for the rest of the clip. The catch in setFormat
      // keeps the previous format whole instead.
      // Bounded to real audio rates: a malformed huge rate made
      // the resampler's drop jump past the carry buffer and
      // throw mid-clip, truncating the sound (and a rate under
      // any real file only stretches it).
      val rate = if (format.containsKey(MediaFormat.KEY_SAMPLE_RATE)) {
        format.getInteger(MediaFormat.KEY_SAMPLE_RATE).coerceIn(4_000, 192_000)
      } else {
        inRate
      }
      // Bounded likewise: an absurd channel count made every
      // chunk convert to zero frames — the whole clip decoded
      // in silence and only then reported failed.
      val channels = if (format.containsKey(MediaFormat.KEY_CHANNEL_COUNT)) {
        format.getInteger(MediaFormat.KEY_CHANNEL_COUNT).coerceIn(1, 8)
      } else {
        inChannels
      }
      // Absent keeps the previous encoding, like rate/channels
      // above: a format change omitting the key reset a float
      // clip to 16-bit mid-stream — noise at double speed.
      val encoding = if (format.containsKey(MediaFormat.KEY_PCM_ENCODING)) {
        format.getInteger(MediaFormat.KEY_PCM_ENCODING)
      } else {
        inEncoding
      }
      inRate = rate
      inChannels = channels
      inEncoding = encoding
      // Anything but 16-bit was read AS 16-bit: an 8-bit clip played
      // at double speed as noise, a 32-bit one at half speed.
      floatPcm = encoding == AudioFormat.ENCODING_PCM_FLOAT
      eightBitPcm = encoding == AudioFormat.ENCODING_PCM_8BIT
      thirtyTwoBitPcm = encoding == AudioFormat.ENCODING_PCM_32BIT
      // 24-bit packed (API 31+) read as 16-bit was the same noise at
      // 1.5x speed. Constant value, not the API-31 field, for minSdk.
      twentyFourBitPcm = encoding == 21 // AudioFormat.ENCODING_PCM_24BIT_PACKED
    }

    /** Converts one decoded chunk; returns 44.1 kHz stereo 16-bit PCM (possibly empty). */
    fun convert(bytes: ByteArray): ByteArray {
      val frames = toStereoFrames(bytes)
      appendFrames(frames)
      return emit()
    }

    /** Emits whatever is left at end of stream. */
    fun flush(): ByteArray {
      val out = ByteArrayOutputStream()
      val from = readPos.toInt().coerceIn(0, carryFrames)
      for (f in from until carryFrames) {
        writeFrame(out, carry[f * 2], carry[f * 2 + 1])
      }
      carryFrames = 0
      readPos = 0.0
      return out.toByteArray()
    }

    private fun toStereoFrames(bytes: ByteArray): ShortArray {
      val perSample = when {
        floatPcm || thirtyTwoBitPcm -> 4
        twentyFourBitPcm -> 3
        eightBitPcm -> 1
        else -> 2
      }
      val framesIn = bytes.size / perSample / inChannels
      val out = ShortArray(framesIn * 2)
      val buf = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN)
      if (twentyFourBitPcm) {
        // 24-bit little-endian packed, top 16 bits are the sample.
        fun sample24(at: Int): Short {
          val i = at * 3
          val v = (bytes[i].toInt() and 0xFF) or ((bytes[i + 1].toInt() and 0xFF) shl 8) or (bytes[i + 2].toInt() shl 16)
          return (v shr 8).toShort()
        }
        for (f in 0 until framesIn) {
          out[f * 2] = sample24(f * inChannels)
          out[f * 2 + 1] = if (inChannels > 1) sample24(f * inChannels + 1) else out[f * 2]
        }
      } else if (eightBitPcm) {
        // 8-bit PCM is unsigned, centred on 128.
        for (f in 0 until framesIn) {
          val l = ((bytes[f * inChannels].toInt() and 0xFF) - 128) * 256
          val r = if (inChannels > 1) ((bytes[f * inChannels + 1].toInt() and 0xFF) - 128) * 256 else l
          out[f * 2] = l.coerceIn(-32768, 32767).toShort()
          out[f * 2 + 1] = r.coerceIn(-32768, 32767).toShort()
        }
      } else if (thirtyTwoBitPcm) {
        val ints = buf.asIntBuffer()
        for (f in 0 until framesIn) {
          out[f * 2] = (ints.get(f * inChannels) shr 16).toShort()
          out[f * 2 + 1] = if (inChannels > 1) (ints.get(f * inChannels + 1) shr 16).toShort() else out[f * 2]
        }
      } else if (floatPcm) {
        val floats = buf.asFloatBuffer()
        for (f in 0 until framesIn) {
          val l = floats.get(f * inChannels).coerceIn(-1f, 1f)
          val r = if (inChannels > 1) floats.get(f * inChannels + 1).coerceIn(-1f, 1f) else l
          out[f * 2] = (l * 32767f).toInt().toShort()
          out[f * 2 + 1] = (r * 32767f).toInt().toShort()
        }
      } else {
        val shorts = buf.asShortBuffer()
        for (f in 0 until framesIn) {
          out[f * 2] = shorts.get(f * inChannels)
          out[f * 2 + 1] = if (inChannels > 1) shorts.get(f * inChannels + 1) else out[f * 2]
        }
      }
      return out
    }

    private fun appendFrames(frames: ShortArray) {
      val need = (carryFrames + frames.size / 2) * 2
      if (carry.size < need) {
        val grown = ShortArray(maxOf(need, carry.size * 2, 4096))
        carry.copyInto(grown, 0, 0, carryFrames * 2)
        carry = grown
      }
      frames.copyInto(carry, carryFrames * 2)
      carryFrames += frames.size / 2
    }

    private fun emit(): ByteArray {
      if (carryFrames == 0) return ByteArray(0)
      if (inRate == OUT_SAMPLE_RATE) {
        val out = ByteArrayOutputStream()
        val from = readPos.toInt().coerceIn(0, carryFrames)
        for (f in from until carryFrames) writeFrame(out, carry[f * 2], carry[f * 2 + 1])
        carryFrames = 0
        readPos = 0.0
        return out.toByteArray()
      }
      val out = ByteArrayOutputStream()
      val step = inRate.toDouble() / OUT_SAMPLE_RATE.toDouble()
      while (readPos + 1.0 < carryFrames) {
        val i = readPos.toInt()
        val frac = (readPos - i).toFloat()
        for (ch in 0..1) {
          val a = carry[i * 2 + ch].toInt()
          val b = carry[(i + 1) * 2 + ch].toInt()
          writeFrameSample(out, (a + (b - a) * frac).toInt().coerceIn(-32768, 32767))
        }
        readPos += step
      }
      // At a high input rate the step jumps readPos PAST the carry
      // end (192 kHz: step 4.35, drop 513 of 512 frames): copyInto
      // with start past end threw mid-clip and truncated the sound.
      // Drop only what is held; the excess readPos is the skip into
      // the next chunk, exactly what it already meant.
      val drop = minOf(readPos.toInt(), carryFrames)
      if (drop > 0) {
        carry.copyInto(carry, 0, drop * 2, carryFrames * 2)
        carryFrames -= drop
        readPos -= drop
      }
      return out.toByteArray()
    }

    private fun writeFrame(out: ByteArrayOutputStream, l: Short, r: Short) {
      writeFrameSample(out, l.toInt())
      writeFrameSample(out, r.toInt())
    }

    private fun writeFrameSample(out: ByteArrayOutputStream, v: Int) {
      out.write(v and 0xFF)
      out.write((v shr 8) and 0xFF)
    }
  }
}
