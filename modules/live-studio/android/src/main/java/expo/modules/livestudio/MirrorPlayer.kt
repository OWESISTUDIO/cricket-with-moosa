package expo.modules.livestudio

import android.content.Context
import android.view.Surface
import android.os.SystemClock
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.Tracks
import androidx.media3.common.VideoSize
import androidx.media3.common.audio.AudioProcessor
import androidx.media3.exoplayer.DefaultLoadControl
import androidx.media3.exoplayer.DefaultRenderersFactory
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.audio.AudioSink
import androidx.media3.exoplayer.audio.DefaultAudioSink
import androidx.media3.exoplayer.audio.DefaultAudioTrackBufferSizeProvider
import androidx.media3.exoplayer.audio.TeeAudioProcessor
import androidx.media3.datasource.DefaultDataSource
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.datasource.HttpDataSource
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.exoplayer.source.MergingMediaSource
import androidx.media3.exoplayer.trackselection.AdaptiveTrackSelection
import androidx.media3.exoplayer.trackselection.DefaultTrackSelector
import androidx.media3.exoplayer.upstream.DefaultBandwidthMeter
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
 * No-cut rule (FAISAL, 2026-12-19): playback NEVER jumps forward to
 * the live edge — no catch-up seek, no reconnect-at-the-edge. A
 * freeze resumes from the same ball; the delay behind the source
 * may grow, the picture may not skip. (His "5 s peeche" cushion is
 * inside the 15 s target below: YouTube segments are 5 s, so a 5 s
 * total offset parks inside the last segment and freezes — proven
 * 2026-12-16/18. 15 s behind = three segments of cushion.)
 *
 * Delay is kept as low as stability allows: a 15 s live-edge target
 * (three 5 s segments — two proved too little headroom and the
 * picture froze, resumed, froze again on FAISAL's YouTube-to-YouTube
 * mirror, 2026-12-18), and FileAudioFeed's short queue dropping old
 * audio instead of accumulating lag.
 *
 * Audio/video sync (same report: "video bad me aati hai, awaz pehle"):
 * the tee copies PCM as it is WRITTEN to the AudioTrack, i.e. one
 * AudioTrack buffer (250-750 ms by default) BEFORE the matching
 * video frame is presented, while the video also passes the GL +
 * encoder pipeline. So the sink buffer is pinned to ~200 ms here and
 * FileAudioFeed holds the external PCM back by a matching delay line;
 * live playback speed is fixed at 1.0x because the old 0.97-1.03x
 * catch-up made audio production drift against the mic-path
 * consumption, and the queue then dropped chunks (audio jumps ahead)
 * or ran dry (silence gaps, audio falls behind) in a cycle.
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
  @Volatile private var audioToken: Any? = null
  private var surface: Surface? = null
  @Volatile private var wanted = false
  private var url = ""
  /** Separate audio track (YouTube VOD adaptive): merged with video. */
  @Volatile private var audioUrl = ""
  @Volatile private var userAgent = ""
  private var retries = 0
  @Volatile private var lastAudioAt = 0L
  @Volatile private var lastVideoAt = 0L
  private var firstFrame = false
  private var readyAt = 0L
  private var buildEpoch = 0
  private var noAudioReported = false
  private var sourceWaitReported = false
  private val main = android.os.Handler(android.os.Looper.getMainLooper())
  private var retryRunnable: Runnable? = null
  private var watchdogRunnable: Runnable? = null
  private var seekedToEdge = false
  /** Recorded reel/video/shorts: start at 0 and loop until Hide,
   *  instead of live-edge + reconnect-forever. */
  @Volatile private var loop = false
  private var finishedDuration = C.TIME_UNSET
  private var trackSelector: DefaultTrackSelector? = null
  /** Content point to return to after a full re-prepare, as offset
   *  behind the live edge when captured. A re-prepare otherwise
   *  starts at the target offset and CUTS every second between the
   *  freeze and the edge (bowler running -> suddenly six hit,
   *  FAISAL 2026-12-19). Only ever seek BACK to this point, never
   *  forward: delay may grow after an outage, a ball may not cut. */
  private var pendingResumeOffsetMs = C.TIME_UNSET
  private var pendingResumeAt = 0L

  private fun post(block: () -> Unit) {
    val posted = try { main.post(block) } catch (_: Exception) { false }
    if (!posted) try { block() } catch (_: Exception) {}
  }

  /** ExoPlayer must only be touched from its application looper
   *  (main). Props can land on another thread, and release() from
   *  there is an IllegalStateException / wedged-decoder shape —
   *  marshal every entry point (crash/ANR recheck, 2026-12-15). */
  private fun onMain(block: () -> Unit) {
    if (android.os.Looper.myLooper() === android.os.Looper.getMainLooper()) {
      try { block() } catch (_: Exception) {}
    } else {
      try { main.post(block) } catch (_: Exception) {}
    }
  }

  private fun report(state: String, message: String? = null) {
    try { callbacks.onState(state, message) } catch (_: Exception) {}
  }

  /** The tee sink: decoded PCM -> 44.1 kHz stereo PCM16 -> FileAudioFeed. */
  private inner class PcmSink(private val token: Any) : TeeAudioProcessor.AudioBufferSink {
    private var sampleRate = 44100
    private var channels = 2
    private var encoding = C.ENCODING_PCM_16BIT

    override fun flush(sampleRateHz: Int, channelCount: Int, encoding: Int) {
      audioFeed.clearExternal(token)
      sampleRate = sampleRateHz
      channels = channelCount
      this.encoding = encoding
    }

    override fun handleBuffer(buffer: ByteBuffer) {
      if (token !== audioToken || !wanted) return
      try {
        val pcm = convert(buffer) ?: return
        if (pcm.isNotEmpty()) {
          lastAudioAt = SystemClock.elapsedRealtime()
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
      if (channels !in 1..32 || sampleRate !in 8000..384000) return null
      if (sampleRate == 44100 && channels == 2 && bytesPerSample == 2) return ByteArray(dup.remaining()).also { dup.get(it) }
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

  fun start(url: String, surface: Surface, loop: Boolean = false, userAgent: String = "", audioUrl: String = "") =
    onMain { startOnMain(url, surface, loop, userAgent, audioUrl) }

  private fun startOnMain(url: String, surface: Surface, loop: Boolean, userAgent: String, audioUrl: String) {
    stopOnMain()
    wanted = true
    this.loop = loop
    finishedDuration = C.TIME_UNSET
    this.url = url
    this.audioUrl = audioUrl
    this.userAgent = userAgent
    this.surface = surface
    retries = 0
    pendingResumeOffsetMs = C.TIME_UNSET
    val epoch = ++buildEpoch
    post { if (epoch == buildEpoch) buildAndPlay() }
  }

  fun replaceUrl(next: String, nextLoop: Boolean = loop, nextUserAgent: String = userAgent, nextAudioUrl: String = audioUrl, resumePosition: Boolean = true) = onMain {
    if (!wanted || (next == url && nextLoop == loop && nextUserAgent == userAgent && nextAudioUrl == audioUrl)) return@onMain
    url = next
    audioUrl = nextAudioUrl
    loop = nextLoop
    userAgent = nextUserAgent
    buildEpoch++
    // Fresh signed URL for the SAME live: re-prepare, but return to
    // the same content point — renewing must not cut to the edge.
    // A manual Switch source is a DIFFERENT live: start at its
    // normal offset, never inherit the old source's grown delay.
    if (!resumePosition) pendingResumeOffsetMs = C.TIME_UNSET
    scheduleRetry(player, immediate = true, reprepare = resumePosition)
  }

  fun setSurface(surface: Surface) = onMain { setSurfaceOnMain(surface) }

  private fun setSurfaceOnMain(surface: Surface) {
    val old = this.surface
    this.surface = surface
    post {
      try {
        if (wanted && this.surface === surface) {
          firstFrame = false
          lastVideoAt = SystemClock.elapsedRealtime()
          player?.setVideoSurface(surface)
        }
      } catch (_: Exception) {
        if (wanted) scheduleRetry(player)
      } finally { old?.release() }
    }
  }

  private fun reportPlaying(exo: ExoPlayer) {
    if (player !== exo || !wanted || !firstFrame || !exo.isPlaying) return
    retries = 0
    report("playing")
  }

  private fun buildAndPlay() {
    if (!wanted) return
    seekedToEdge = false
    try {
      val token = audioFeed.startExternal()
      audioToken = token
      lastVideoAt = SystemClock.elapsedRealtime()
      lastAudioAt = 0L
      readyAt = 0L
      firstFrame = false
      noAudioReported = false
      val sink = PcmSink(token)
      val renderers = object : DefaultRenderersFactory(context) {
        override fun buildAudioSink(
          context: Context,
          enableFloatOutput: Boolean,
          enableAudioTrackPlaybackParams: Boolean,
        ): AudioSink = DefaultAudioSink.Builder(context)
          .setAudioProcessors(arrayOf<AudioProcessor>(TeeAudioProcessor(sink)))
          // Pin the AudioTrack buffer to ~200 ms: the tee hears PCM
          // one buffer before its video frame shows, and the default
          // 250-750 ms buffer was the audio running ahead of the
          // picture (FAISAL, 2026-12-18). FileAudioFeed's delay line
          // covers the remaining ~200 ms + GL/encoder video lag.
          .setAudioTrackBufferSizeProvider(
            DefaultAudioTrackBufferSizeProvider.Builder()
              .setMinPcmBufferDurationUs(200_000)
              .setMaxPcmBufferDurationUs(200_000)
              .setPcmBufferMultiplicationFactor(1)
              .build(),
          )
          .build()
      }
      // Buffers sized for live HLS segments, not for low delay alone:
      // YouTube live segments are 5 s, so a 5 s minimum buffer held
      // barely one segment and playback starved at every segment
      // boundary — first frame, then a frozen picture (FAISAL,
      // 2026-12-16). Two-plus segments of headroom keeps it moving.
      // Resume only with two full segments in hand, and start with
      // 7.5 s: resuming on 5 s (one segment) on a connection that is
      // also uploading this phone's own stream froze, resumed and
      // froze again in a cycle (FAISAL, 2026-12-18). The 15 s target
      // offset below is what makes that much buffer available.
      val loadControl = DefaultLoadControl.Builder()
        .setBufferDurationsMs(20_000, 40_000, 7_500, 10_000)
        .setPrioritizeTimeOverSizeThresholds(true)
        .build()
      // Fast down-switch, slow up-switch, low starting estimate:
      // this phone downloads the source WHILE uploading its own
      // Facebook/YouTube live, so the pipe is shared. The defaults
      // (start ~1 Mbps estimate is fine, but up to 25 s before a
      // quality DROP) held a too-heavy rendition until the buffer
      // drained and the picture froze (FAISAL, 2026-12-19). Drop
      // within 8 s of shrinking buffer; only climb after 20 s of
      // proven headroom.
      val selector = DefaultTrackSelector(
        context,
        AdaptiveTrackSelection.Factory(20_000, 8_000, 15_000, 0.75f),
      ).apply {
        // Width cap 1280, height cap 1920: a portrait reel/shorts/
        // phone live is 1080x1920 and a 1080 height cap excluded its
        // only video track — audio-only playback, black matte,
        // "jud raha hai" forever (FAISAL, 2026-12-16). The width cap
        // keeps landscape at 720p instead of 1080p60: this phone is
        // also encoding its own stream, and decoding 7 Mbps 1080p60
        // beside that encoder starved playback into a frozen frame.
        setParameters(buildUponParameters().setMaxVideoSize(1280, 1920))
      }
      trackSelector = selector
      // Fetch with the identity the resolver used to obtain this URL:
      // YouTube issues its HLS manifest to a named client, and segment
      // requests under ExoPlayer's default identity can be refused —
      // black matte, "jud raha hai", no picture (FAISAL's YouTube live,
      // 2026-12-16). Cross-protocol redirects: signed CDN URLs hop
      // hosts, and a refused redirect is the same black screen.
      val httpFactory = DefaultHttpDataSource.Factory()
        .setUserAgent(userAgent.ifBlank {
          "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36"
        })
        .setAllowCrossProtocolRedirects(true)
        .setConnectTimeoutMs(15_000)
        .setReadTimeoutMs(15_000)
      val dataSourceFactory = DefaultDataSource.Factory(context, httpFactory)
      val exo = ExoPlayer.Builder(context, renderers)
        .setMediaSourceFactory(DefaultMediaSourceFactory(dataSourceFactory))
        .setLoadControl(loadControl)
        .setTrackSelector(selector)
        .setBandwidthMeter(
          DefaultBandwidthMeter.Builder(context)
            .setInitialBitrateEstimate(800_000)
            .build(),
        )
        .build()
      player = exo
      exo.volume = 0f
      exo.repeatMode = if (loop) Player.REPEAT_MODE_ONE else Player.REPEAT_MODE_OFF
      exo.setAudioAttributes(
        AudioAttributes.Builder().setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_MOVIE).build(),
        false,
      )
      exo.setVideoSurface(surface)
      exo.setVideoFrameMetadataListener { _, _, _, _ ->
        if (audioToken === token) lastVideoAt = SystemClock.elapsedRealtime()
      }
      exo.addListener(object : Player.Listener {
        override fun onRenderedFirstFrame() {
          if (player !== exo || !wanted) return
          firstFrame = true
          lastVideoAt = SystemClock.elapsedRealtime()
          reportPlaying(exo)
        }

        override fun onIsPlayingChanged(isPlaying: Boolean) {
          if (isPlaying) reportPlaying(exo)
        }

        override fun onPlaybackStateChanged(state: Int) {
          if (player !== exo || !wanted) return
          when (state) {
            Player.STATE_READY -> {
              // An ended playlist or a static MP4 must not loop the last
              // play on every reconnect. A growing progressive file can resume.
              val path = android.net.Uri.parse(url).path.orEmpty()
              val playlist = path.endsWith(".m3u8", true) || path.endsWith(".mpd", true)
              val unchanged = finishedDuration != C.TIME_UNSET &&
                exo.duration != C.TIME_UNSET && exo.duration <= finishedDuration
              if (!loop && !exo.isCurrentMediaItemLive && (playlist || unchanged)) {
                report("reconnecting", "Source live nahi barh rahi. Nayi live ka link check karen.")
                scheduleRetry(exo, reprepare = true)
                return
              }
              readyAt = SystemClock.elapsedRealtime()
              // Return to the content point captured before the
              // re-prepare. Seek BACK only: if the player already
              // sits at or behind that point, leave it — a forward
              // seek here is exactly the cut FAISAL reported.
              if (pendingResumeOffsetMs != C.TIME_UNSET && exo.isCurrentMediaItemLive &&
                  exo.isCurrentMediaItemSeekable && exo.duration != C.TIME_UNSET) {
                val wantedOffset = pendingResumeOffsetMs +
                  (SystemClock.elapsedRealtime() - pendingResumeAt)
                val target = exo.duration - wantedOffset
                pendingResumeOffsetMs = C.TIME_UNSET
                if (target >= 0 && target < exo.currentPosition - 1_000) {
                  try { exo.seekTo(target) } catch (_: Exception) {}
                }
              } else if (pendingResumeOffsetMs != C.TIME_UNSET && !exo.isCurrentMediaItemLive) {
                pendingResumeOffsetMs = C.TIME_UNSET
              }
              // A progressive source (Facebook's live `source` MP4) is not
              // a live manifest: ExoPlayer starts it at position 0, i.e.
              // the START of the match, however long it has been live.
              // Jump to the live edge once; HLS/DASH lives already start
              // at their target offset and are left alone.
              if (!loop && !seekedToEdge) {
                seekedToEdge = true
                try {
                  val dur = exo.duration
                  if (!exo.isCurrentMediaItemLive && dur != C.TIME_UNSET && dur > 20_000 &&
                    exo.currentPosition < dur - 15_000) {
                    exo.seekTo(dur - 4_000)
                  }
                } catch (_: Exception) {}
              }
              reportPlaying(exo)
            }
            Player.STATE_BUFFERING -> report("buffering")
            Player.STATE_ENDED -> {
              if (loop) {
                // Repeat-one should already loop; belt-and-braces restart
                // so a reel never ends the mirror or flips Show back on.
                try { exo.seekTo(0); exo.play() } catch (_: Exception) { scheduleRetry(exo) }
                report("buffering")
                return
              }
              if (!exo.isCurrentMediaItemLive) finishedDuration = exo.duration
              // A live that ends (or a manifest that stops growing):
              // keep trying — the source may restart under the same link.
              report("reconnecting", "Mirror live ruk gaya hai — dobara jodne ki koshish ho rahi hai.")
              scheduleRetry(exo, reprepare = true)
            }
          }
        }

        override fun onTracksChanged(tracks: Tracks) {
          if (player !== exo || !wanted) return
          // Ready with no selected video track = black matte and
          // "jud raha hai" with no explanation (unsupported codec, or
          // a size cap excluding the only rendition — the portrait
          // reel bug). Say so plainly and retry; the JS side
          // re-resolves the link on reconnecting, which may hand us a
          // rendition this phone can decode.
          if (exo.playbackState != Player.STATE_READY || firstFrame) return
          val videoSelected = tracks.groups.any { it.type == C.TRACK_TYPE_VIDEO && it.isSelected }
          if (!videoSelected) {
            report("reconnecting", "Mirror ki video is phone par nahi chal rahi — doosra link ya source check karen.")
            scheduleRetry(exo, reprepare = true)
          }
        }

        override fun onPlayerError(error: PlaybackException) {
          if (player !== exo || !wanted) return
          var cause: Throwable? = error
          var httpCode = 0
          while (cause != null) {
            if (cause is HttpDataSource.InvalidResponseCodeException) { httpCode = cause.responseCode; break }
            cause = cause.cause
          }
          // 404/410/416 = this signed URL is dead (expired manifest
          // or segment window), DRM/unsupported-codec = this road's
          // rendition cannot play on this phone. All four used to
          // retry the same URL forever while JS waited out its
          // 45 s guard (hardening, 2026-12-23): treat them like a
          // refusal so JS re-resolves through a different road at
          // once, with this road excluded.
          val unplayableRoad = httpCode == 404 || httpCode == 410 || httpCode == 416 ||
            error.errorCode == PlaybackException.ERROR_CODE_DRM_LICENSE_ACQUISITION_FAILED ||
            error.errorCode == PlaybackException.ERROR_CODE_DRM_PROVISIONING_FAILED ||
            error.errorCode == PlaybackException.ERROR_CODE_DRM_SYSTEM_ERROR ||
            error.errorCode == PlaybackException.ERROR_CODE_DECODING_FORMAT_UNSUPPORTED ||
            error.errorCode == PlaybackException.ERROR_CODE_DECODING_FORMAT_EXCEEDS_CAPABILITIES
          if (httpCode == 401 || httpCode == 403 || unplayableRoad) {
            // The CDN refused THIS url/identity. Retrying the same
            // refused URL only loops on a black screen while the
            // message re-posts (FAISAL, 2026-12-23). Stop here and
            // tell JS at once: it re-resolves through a different
            // client/road (the resolver probes segments now) and
            // either hands a fresh URL to replaceUrl — last frame
            // stays up meanwhile — or stops the mirror plainly.
            retryRunnable?.let { try { main.removeCallbacks(it) } catch (_: Exception) {} }
            retryRunnable = null
            watchdogRunnable?.let { try { main.removeCallbacks(it) } catch (_: Exception) {} }
            watchdogRunnable = null
            try { exo.pause() } catch (_: Exception) {}
            report("refused", "Source ne video nahi kholi — doosra tareeqa try ho raha hai…")
            return
          }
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
      prepareSource(exo)
    } catch (e: Exception) {
      report("reconnecting", "Mirror live shuru nahi ho saka — dobara koshish ho rahi hai.")
      scheduleRetry(player)
    }
  }

  /** (Re)prepare the current url on [exo]. Shared by first build
   *  and in-place reconnect, so a reconnect keeps the same decoder
   *  and surface — and the last picture frame stays on screen
   *  instead of the black matte a released player left behind
   *  (source error -> reconnect -> black, FAISAL 2026-12-16). */
  private fun prepareSource(exo: ExoPlayer) {
    val httpFactory = DefaultHttpDataSource.Factory()
      .setUserAgent(userAgent.ifBlank {
        "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36"
      })
      .setAllowCrossProtocolRedirects(true)
      .setConnectTimeoutMs(15_000)
      .setReadTimeoutMs(15_000)
    val dataSourceFactory = DefaultDataSource.Factory(context, httpFactory)
      // Manifest URLs can be signed endpoints without a playlist extension.
      val item = MediaItem.Builder()
        .setUri(url)
        .apply {
          val path = android.net.Uri.parse(url).path.orEmpty()
          if (path.contains("/hls_variant/") || path.contains("/hls_playlist/")) {
            setMimeType(androidx.media3.common.MimeTypes.APPLICATION_M3U8)
          }
        }
        .setLiveConfiguration(
          // Target offset must exceed the segment duration: YouTube
          // live segments are 5 s, and a 4 s target parked playback
          // inside the last published segment — it played to the
          // edge, froze waiting for a segment that did not exist
          // yet, and never got moving (FAISAL's Windies live,
          // 2026-12-16: picture aaya, video chali nahi). Two segments
          // (10 s) still froze/resumed in a cycle when this phone was
          // also uploading its own stream, so the target is three
          // segments (15 s): a little more delay, stable — stability
          // is FAISAL's stated priority for the mirror.
          // Speed is pinned to 1.0x: 0.97-1.03x catch-up drifted the
          // tee audio against the mic-path consumption and the queue
          // dropped chunks / ran dry, so sound jumped ahead of and
          // fell behind the picture in turns (2026-12-18).
          MediaItem.LiveConfiguration.Builder()
            .setTargetOffsetMs(15_000)
            .setMinOffsetMs(12_000)
            // Max offset is NOT a catch-up trigger any more: after a
            // freeze the offset grows past 25 s and the old watchdog
            // seeked to the edge, cutting the missed balls. Allow
            // five minutes of grown delay; playback walks through
            // the backlog at 1.0x instead of skipping it.
            .setMaxOffsetMs(300_000)
            .setMinPlaybackSpeed(1.0f)
            .setMaxPlaybackSpeed(1.0f)
            .build(),
        )
        .build()
      if (!wanted || player !== exo) return
      // Always through this factory, never exo.setMediaItem: the
      // player's builder factory captured the User-Agent at build
      // time, and a reconnect/switch-source with a fresh identity
      // must fetch under the new one.
      val factory = DefaultMediaSourceFactory(dataSourceFactory)
      if (audioUrl.isBlank()) {
        exo.setMediaSource(factory.createMediaSource(item))
      } else {
        // YouTube VOD adaptive: video-only + audio-only tracks.
        // Merge them or the mirror is silent (or pictureless).
        val videoSource = factory.createMediaSource(item)
        val audioSource = factory.createMediaSource(MediaItem.fromUri(audioUrl))
        exo.setMediaSource(MergingMediaSource(videoSource, audioSource))
      }
      applyTrackCaps()
      exo.prepare()
      exo.play()
      if (player === exo) { report("buffering"); armWatchdog(exo) }
  }

  /**
   * Adaptive sources (YouTube HLS/DASH) are capped at 30 fps / 4 Mbps:
   * a 720p60 rendition decoded beside this phone's own stream encoder
   * starved playback into freeze-resume cycles and ABR oscillation
   * (FAISAL's YouTube-to-YouTube mirror, 2026-12-18). The caps are
   * applied per prepare, and ONLY to adaptive manifests: a progressive
   * Facebook source has a single rendition, and a hard cap above it
   * would select no video track at all — black matte. Switch-source
   * re-prepares through here, so caps follow the current source.
   */
  private fun applyTrackCaps() {
    val selector = trackSelector ?: return
    val path = android.net.Uri.parse(url).path.orEmpty().lowercase()
    val adaptive = path.contains("/hls_variant/") || path.contains("/hls_playlist/") ||
      path.endsWith(".m3u8") || path.endsWith(".mpd")
    try {
      selector.setParameters(
        selector.buildUponParameters()
          .setMaxVideoSize(1280, 1920)
          .setMaxVideoFrameRate(if (adaptive) 30 else Int.MAX_VALUE)
          .setMaxVideoBitrate(if (adaptive) 4_000_000 else Int.MAX_VALUE),
      )
    } catch (_: Exception) {}
  }

  /**
   * Stall watchdog: a live source can freeze without ever erroring
   * (manifest stops growing, a segment hangs). If the position has not
   * advanced for 20 s while we want playback, restart fresh — the
   * operator should never have to notice a frozen mirror.
   */
  private fun armWatchdog(exo: ExoPlayer) {
    watchdogRunnable?.let { try { main.removeCallbacks(it) } catch (_: Exception) {} }
    val r = object : Runnable {
      override fun run() {
        if (!wanted || player !== exo) return
        val now = SystemClock.elapsedRealtime()
        // Playback position also advances on audio-only stalls and jumps
        // backward on moving live windows. Watch decoded video instead.
        if (now - lastVideoAt < 20_000L) sourceWaitReported = false
        if (now - lastVideoAt >= 20_000L) {
          // Buffering at the live edge with a frame already shown is
          // usually the SOURCE not sending (YouTube "No input": the
          // manifest stops growing, fgMHQwiR5iM 2026-12-18). ExoPlayer
          // keeps reloading the playlist and continues by itself when
          // input returns — reconnecting here (and the JS re-resolve
          // it triggers) restarted into the same frozen DVR window:
          // freeze, replay the same seconds, freeze again. Wait at
          // the edge with a plain message; only a two-minute stall
          // (or a freeze while supposedly playing = wedged decoder)
          // earns a reconnect.
          if (firstFrame && exo.playbackState == Player.STATE_BUFFERING &&
              now - lastVideoAt < 120_000L) {
            if (!sourceWaitReported) {
              sourceWaitReported = true
              report("buffering", "Source live se video nahi aa rahi — source phone par live (No input) check karen. Mirror intezar kar raha hai.")
            }
            try { main.postDelayed(this, 5_000) } catch (_: Exception) {}
            return
          }
          report("reconnecting", "Mirror video freeze ho gaya. Dobara jud raha hai.")
          scheduleRetry(exo, reprepare = true)
          return
        }
        if (exo.isPlaying && firstFrame && readyAt > 0) {
          val silent = now - maxOf(readyAt, lastAudioAt) > 6_000L
          if (silent != noAudioReported) {
            noAudioReported = silent
            if (silent) report("noaudio", "Source live ki audio nahi mil rahi. Source check karen.")
            else reportPlaying(exo)
          }
          // NO catch-up seek here, ever: offset > 30 s after a
          // freeze used to seeked to the edge and cut every
          // missed second (bowler -> six, FAISAL 2026-12-19).
          // Grown delay is accepted; a cut ball is not.
        }
        try { main.postDelayed(this, 5_000) } catch (_: Exception) {}
      }
    }
    watchdogRunnable = r
    try { main.postDelayed(r, 5_000) } catch (_: Exception) {}
  }

  private fun scheduleRetry(failed: ExoPlayer?, immediate: Boolean = false, reprepare: Boolean = false) {
    if (android.os.Looper.myLooper() !== android.os.Looper.getMainLooper()) {
      onMain { scheduleRetry(failed, immediate, reprepare) }
      return
    }
    // Capture the content point before anything resets position.
    if (reprepare && failed != null && player === failed && !loop &&
        pendingResumeOffsetMs == C.TIME_UNSET) {
      try {
        if (failed.isCurrentMediaItemLive &&
            failed.currentLiveOffset != C.TIME_UNSET) {
          pendingResumeOffsetMs = failed.currentLiveOffset
          pendingResumeAt = SystemClock.elapsedRealtime()
        }
      } catch (_: Exception) {}
    }
    if (!wanted) return
    retryRunnable?.let { try { main.removeCallbacks(it) } catch (_: Exception) {} }
    // Disarm the stall watchdog: left armed, it fired every 5 s during a
    // long retry delay, each time removing the pending retry and pushing
    // it further out — the mirror never reconnected at all.
    watchdogRunnable?.let { try { main.removeCallbacks(it) } catch (_: Exception) {} }
    watchdogRunnable = null
    retries++
    val delayMs = if (immediate) 0L else minOf(30_000L, 3_000L * retries)
    // In-place reconnect first: a player that already showed a
    // frame keeps its decoder and surface, paused on the last
    // picture, and re-prepares the (possibly fresh) URL. Releasing
    // it disconnected the producer and the GL texture went black
    // for the whole reconnect — source error, then black screen
    // (FAISAL, 2026-12-16). Only a player that never showed a
    // frame, or one that already failed in place twice (wedged
    // decoder), is released for a fresh build.
    if (failed != null && player === failed && firstFrame && retries <= 4) {
      try { failed.pause() } catch (_: Exception) {}
      val r = Runnable {
        if (!wanted || player !== failed) return@Runnable
        lastVideoAt = SystemClock.elapsedRealtime()
        if (!reprepare) {
          // Transient player error (segment timeout, network blip):
          // prepare() on the SAME source resumes from the exact
          // position and keeps the buffer. The old path set a fresh
          // media source, which starts at the live edge — that jump
          // was the seconds cutting out of the match.
          try {
            failed.prepare()
            failed.play()
            report("buffering")
            armWatchdog(failed)
          } catch (_: Exception) { scheduleRetry(failed, reprepare = true) }
          return@Runnable
        }
        seekedToEdge = false
        firstFrame = false
        readyAt = 0L
        audioToken?.let { audioFeed.clearExternal(it) }
        try { prepareSource(failed) } catch (_: Exception) { scheduleRetry(failed, reprepare = true) }
      }
      retryRunnable = r
      try { main.postDelayed(r, delayMs) } catch (_: Exception) {}
      return
    }
    // Release the failed player now, not at retry time: a wedged decoder
    // held its codec (and the surface) for the whole backoff.
    audioToken?.let { audioFeed.stopExternal(it) }
    audioToken = null
    if (failed != null) {
      if (player === failed) player = null
      try { failed.release() } catch (_: Exception) {}
    }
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

  fun stop() = onMain { stopOnMain() }

  private fun stopOnMain() {
    wanted = false
    pendingResumeOffsetMs = C.TIME_UNSET
    buildEpoch++
    retryRunnable?.let { try { main.removeCallbacks(it) } catch (_: Exception) {} }
    retryRunnable = null
    watchdogRunnable?.let { try { main.removeCallbacks(it) } catch (_: Exception) {} }
    watchdogRunnable = null
    val exo = player
    player = null
    val oldSurface = surface
    // Release inline, never posted: stopOnMain already runs on the
    // main looper, and a posted release let the NEXT player (mirror
    // resume after a WhatsApp trip, JS view remount) start its
    // decoder while this one still held the codec and the dead
    // SurfaceTexture — two decoders racing on return crashed the
    // app (FAISAL, 2026-12-16).
    try { exo?.release() } catch (_: Exception) {}
    try { oldSurface?.release() } catch (_: Exception) {}
    audioToken?.let { audioFeed.stopExternal(it) }
    audioToken = null
    surface = null
  }
}
