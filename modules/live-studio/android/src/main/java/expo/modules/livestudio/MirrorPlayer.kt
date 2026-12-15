package expo.modules.livestudio

import android.content.Context
import android.view.Surface
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.VideoSize
import androidx.media3.common.audio.AudioProcessor
import androidx.media3.exoplayer.DefaultLoadControl
import androidx.media3.exoplayer.DefaultRenderersFactory
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.audio.AudioSink
import androidx.media3.exoplayer.audio.DefaultAudioSink
import androidx.media3.exoplayer.audio.TeeAudioProcessor
import androidx.media3.exoplayer.trackselection.DefaultTrackSelector
import java.nio.ByteBuffer
import java.nio.ByteOrder

/**
 * Mirror live player (FAISAL, 2026-12-15): plays the OTHER phone's
 * Facebook/YouTube live (HLS/DASH/progressive) full-frame into this
 * phone's stream, like a sponsor ad video that never ends. ExoPlayer
 * because MediaPlayer cannot be trusted with live HLS reconnects, and
 * its audio must reach the stream encoder, not the speaker: a
 * TeeAudioProcessor copies the decoded PCM into FileAudioFeed (which
 * replaces the mic), while the player's own volume stays 0 so nothing
 * bleeds back into the mic.
 *
 * Delay is kept as low as the source allows: small load-control
 * buffers, a 4 s live-edge target, and FileAudioFeed's short queue
 * dropping old audio instead of accumulating lag.
 *
 * Errors never end the mirror by themselves: a live source stalls,
 * restarts and expires, so playback retries with backoff for as long
 * as the operator keeps the mirror on, reporting "reconnecting"
 * instead of dying. Only stop() (operator Hide, view teardown) ends it.
 */
class MirrorPlayer(
  private val context: Context,
  private val audioFeed: FileAudioFeed,
  private val callbacks: Callbacks,
) {
  interface Callbacks {
    /** playing | buffering | reconnecting | noaudio */
    fun onState(state: String, message: String?)
    fun onVideoSize(width: Int, height: Int)
  }

  private var player: ExoPlayer? = null
  private var audioToken: Any? = null
  private var surface: Surface? = null
  @Volatile private var wanted = false
  private var url = ""
  private var retries = 0
  private var sawAudio = false
  private var noAudioReported = false
  private val main = android.os.Handler(android.os.Looper.getMainLooper())
  private var retryRunnable: Runnable? = null
  private var watchdogRunnable: Runnable? = null
  private var lastPositionMs = -1L
  private var lastProgressAt = 0L
  private var seekedToEdge = false

  private fun post(block: () -> Unit) {
    val posted = try { main.post(block) } catch (_: Exception) { false }
    if (!posted) try { block() } catch (_: Exception) {}
  }

  private fun report(state: String, message: String? = null) {
    try { callbacks.onState(state, message) } catch (_: Exception) {}
  }

  /** The tee sink: decoded PCM -> 44.1 kHz stereo PCM16 -> FileAudioFeed. */
  private inner class PcmSink : TeeAudioProcessor.AudioBufferSink {
    private var sampleRate = 44100
    private var channels = 2
    private var encoding = C.ENCODING_PCM_16BIT

    override fun flush(sampleRateHz: Int, channelCount: Int, encoding: Int) {
      sampleRate = sampleRateHz
      channels = channelCount
      this.encoding = encoding
    }

    override fun handleBuffer(buffer: ByteBuffer) {
      val token = audioToken ?: return
      try {
        val pcm = convert(buffer) ?: return
        if (pcm.isNotEmpty()) {
          sawAudio = true
          audioFeed.pushExternal(token, pcm)
        }
      } catch (_: Exception) {
        // One bad buffer is silence for a frame, never a crash.
      }
    }

    /** Any PCM format ExoPlayer hands us -> 44.1 kHz stereo PCM16. */
    private fun convert(buffer: ByteBuffer): ByteArray? {
      val dup = buffer.duplicate().order(ByteOrder.LITTLE_ENDIAN)
      val bytesPerSample = when (encoding) {
        C.ENCODING_PCM_16BIT -> 2
        C.ENCODING_PCM_32BIT, C.ENCODING_PCM_FLOAT -> 4
        C.ENCODING_PCM_24BIT -> 3
        C.ENCODING_PCM_8BIT -> 1
        else -> return null
      }
      if (channels <= 0 || sampleRate <= 0) return null
      val frames = dup.remaining() / (bytesPerSample * channels)
      if (frames <= 0) return null
      fun sample(frame: Int, channel: Int): Float {
        val at = dup.position() + (frame * channels + channel.coerceAtMost(channels - 1)) * bytesPerSample
        return when (encoding) {
          C.ENCODING_PCM_16BIT -> dup.getShort(at) / 32768f
          C.ENCODING_PCM_32BIT -> dup.getInt(at) / 2147483648f
          C.ENCODING_PCM_FLOAT -> dup.getFloat(at)
          C.ENCODING_PCM_24BIT -> {
            val v = (dup.get(at).toInt() and 0xff) or ((dup.get(at + 1).toInt() and 0xff) shl 8) or (dup.get(at + 2).toInt() shl 16)
            v / 8388608f
          }
          else -> ((dup.get(at).toInt() and 0xff) - 128) / 128f
        }
      }
      val outFrames = (frames.toLong() * 44100L / sampleRate.coerceAtLeast(1)).toInt().coerceAtLeast(1)
      val out = ByteBuffer.allocate(outFrames * 4).order(ByteOrder.LITTLE_ENDIAN)
      for (i in 0 until outFrames) {
        val src = (i.toLong() * sampleRate / 44100L).toInt().coerceAtMost(frames - 1)
        for (ch in 0..1) {
          val v = (sample(src, ch) * 32767f).toInt().coerceIn(-32768, 32767)
          out.putShort(v.toShort())
        }
      }
      return out.array()
    }
  }

  fun start(url: String, surface: Surface) {
    stop()
    wanted = true
    this.url = url
    this.surface = surface
    retries = 0
    sawAudio = false
    noAudioReported = false
    post { buildAndPlay() }
  }

  /** A re-chained GL filter gave a new texture: move the picture, keep playing. */
  fun setSurface(surface: Surface) {
    this.surface = surface
    post { try { player?.setVideoSurface(surface) } catch (_: Exception) {} }
  }

  private fun buildAndPlay() {
    if (!wanted) return
    seekedToEdge = false
    try {
      audioToken = audioFeed.startExternal()
      val sink = PcmSink()
      val renderers = object : DefaultRenderersFactory(context) {
        override fun buildAudioSink(
          context: Context,
          enableFloatOutput: Boolean,
          enableAudioTrackPlaybackParams: Boolean,
        ): AudioSink = DefaultAudioSink.Builder(context)
          .setAudioProcessors(arrayOf<AudioProcessor>(TeeAudioProcessor(sink)))
          .build()
      }
      val loadControl = DefaultLoadControl.Builder()
        .setBufferDurationsMs(5_000, 15_000, 1_000, 2_000)
        .setPrioritizeTimeOverSizeThresholds(true)
        .build()
      val trackSelector = DefaultTrackSelector(context).apply {
        setParameters(buildUponParameters().setMaxVideoSize(1920, 1080))
      }
      val exo = ExoPlayer.Builder(context, renderers)
        .setLoadControl(loadControl)
        .setTrackSelector(trackSelector)
        .build()
      player = exo
      exo.volume = 0f
      exo.setAudioAttributes(
        AudioAttributes.Builder().setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_MOVIE).build(),
        false,
      )
      exo.setVideoSurface(surface)
      exo.addListener(object : Player.Listener {
        override fun onPlaybackStateChanged(state: Int) {
          if (player !== exo || !wanted) return
          when (state) {
            Player.STATE_READY -> {
              retries = 0
              // A progressive source (Facebook's live `source` MP4) is not
              // a live manifest: ExoPlayer starts it at position 0, i.e.
              // the START of the match, however long it has been live.
              // Jump to the live edge once; HLS/DASH lives already start
              // at their target offset and are left alone.
              if (!seekedToEdge) {
                seekedToEdge = true
                try {
                  val dur = exo.duration
                  if (!exo.isCurrentMediaItemLive && dur != C.TIME_UNSET && dur > 20_000 &&
                    exo.currentPosition < dur - 15_000) {
                    exo.seekTo(dur - 4_000)
                  }
                } catch (_: Exception) {}
              }
              report("playing")
              if (!sawAudio && !noAudioReported) {
                // Give the tee a moment: audio can land just after READY.
                post {
                  main.postDelayed({
                    if (wanted && player === exo && !sawAudio && !noAudioReported) {
                      noAudioReported = true
                      report("noaudio", "Mirror chal raha hai lekin uski awaaz nahi aa rahi — source live ki awaaz check karen.")
                    }
                  }, 3_000)
                }
              }
            }
            Player.STATE_BUFFERING -> report("buffering")
            Player.STATE_ENDED -> {
              // A live that ends (or a manifest that stops growing):
              // keep trying — the source may restart under the same link.
              report("reconnecting", "Mirror live ruk gaya hai — dobara jodne ki koshish ho rahi hai.")
              scheduleRetry(exo)
            }
          }
        }

        override fun onPlayerError(error: PlaybackException) {
          if (player !== exo || !wanted) return
          report("reconnecting", "Mirror live ruk gaya hai — dobara jodne ki koshish ho rahi hai.")
          scheduleRetry(exo)
        }

        override fun onVideoSizeChanged(videoSize: VideoSize) {
          if (player !== exo) return
          val rotated = videoSize.unappliedRotationDegrees == 90 || videoSize.unappliedRotationDegrees == 270
          val w = if (rotated) videoSize.height else videoSize.width
          val h = if (rotated) videoSize.width else videoSize.height
          if (w > 0 && h > 0) try { callbacks.onVideoSize(w, h) } catch (_: Exception) {}
        }
      })
      val item = MediaItem.Builder()
        .setUri(url)
        .setLiveConfiguration(
          MediaItem.LiveConfiguration.Builder()
            .setTargetOffsetMs(4_000)
            .setMinPlaybackSpeed(0.97f)
            .setMaxPlaybackSpeed(1.03f)
            .build(),
        )
        .build()
      exo.setMediaItem(item)
      exo.prepare()
      exo.play()
      report("buffering")
      armWatchdog(exo)
    } catch (e: Exception) {
      report("reconnecting", "Mirror live shuru nahi ho saka — dobara koshish ho rahi hai.")
      scheduleRetry(null)
    }
  }

  /**
   * Stall watchdog: a live source can freeze without ever erroring
   * (manifest stops growing, a segment hangs). If the position has not
   * advanced for 20 s while we want playback, restart fresh — the
   * operator should never have to notice a frozen mirror.
   */
  private fun armWatchdog(exo: ExoPlayer) {
    watchdogRunnable?.let { try { main.removeCallbacks(it) } catch (_: Exception) {} }
    lastPositionMs = -1L
    lastProgressAt = System.currentTimeMillis()
    val r = object : Runnable {
      override fun run() {
        if (!wanted || player !== exo) return
        val now = System.currentTimeMillis()
        val pos = try { exo.currentPosition } catch (_: Exception) { -1L }
        if (pos > lastPositionMs) {
          lastPositionMs = pos
          lastProgressAt = now
        } else if (now - lastProgressAt >= 20_000L) {
          report("reconnecting", "Mirror live ruk gaya hai — dobara jodne ki koshish ho rahi hai.")
          scheduleRetry(exo)
          return
        }
        try { main.postDelayed(this, 5_000) } catch (_: Exception) {}
      }
    }
    watchdogRunnable = r
    try { main.postDelayed(r, 5_000) } catch (_: Exception) {}
  }

  private fun scheduleRetry(failed: ExoPlayer?) {
    if (!wanted) return
    retryRunnable?.let { try { main.removeCallbacks(it) } catch (_: Exception) {} }
    // Disarm the stall watchdog: left armed, it fired every 5 s during a
    // long retry delay, each time removing the pending retry and pushing
    // it further out — the mirror never reconnected at all.
    watchdogRunnable?.let { try { main.removeCallbacks(it) } catch (_: Exception) {} }
    watchdogRunnable = null
    // Release the failed player now, not at retry time: a wedged decoder
    // held its codec (and the surface) for the whole backoff.
    if (failed != null) {
      if (player === failed) player = null
      try { failed.release() } catch (_: Exception) {}
    }
    retries++
    val delayMs = minOf(30_000L, 3_000L * retries)
    val r = Runnable {
      if (!wanted) return@Runnable
      // Fresh player + fresh audio token: a wedged decoder or an
      // expired manifest segment must not poison the retry. The JS
      // side re-resolves the link periodically and restarts us with a
      // new URL when the old one has expired.
      buildAndPlay()
    }
    retryRunnable = r
    try { main.postDelayed(r, delayMs) } catch (_: Exception) {}
  }

  fun stop() {
    wanted = false
    retryRunnable?.let { try { main.removeCallbacks(it) } catch (_: Exception) {} }
    retryRunnable = null
    watchdogRunnable?.let { try { main.removeCallbacks(it) } catch (_: Exception) {} }
    watchdogRunnable = null
    val exo = player
    player = null
    if (exo != null) post { try { exo.release() } catch (_: Exception) {} }
    audioToken?.let { audioFeed.stopExternal(it) }
    audioToken = null
    surface = null
  }
}
