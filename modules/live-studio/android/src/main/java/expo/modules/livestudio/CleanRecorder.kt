package expo.modules.livestudio

import android.media.MediaCodec
import android.media.MediaFormat
import android.os.Handler
import android.os.Looper
import com.pedro.common.AudioCodec
import com.pedro.common.TimeUtils
import com.pedro.common.VideoCodec
import com.pedro.encoder.video.FormatVideoEncoder
import com.pedro.encoder.video.GetVideoData
import com.pedro.encoder.video.VideoEncoder
import com.pedro.library.base.recording.RecordController
import com.pedro.library.util.AndroidMuxerRecordController
import java.nio.ByteBuffer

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
 * and the camera's encoded audio are muxed by a stock
 * AndroidMuxerRecordController, one per piece. The tap is under the replay and
 * ad filters, so neither is burned into the local file. (The sound is the
 * stream's encoded sound, so an ad/replay sound can be heard over the clean
 * camera picture; separating mic-only audio would need another audio encoder.)
 *
 * Failure honesty: a piece that cannot start records why in
 * [takeStartFailure] (the controller turns it into a recording failure at
 * once), and one that dies mid-piece closes at the failure point and reports
 * through [onFailed]. There is no composited fallback recording to hide it.
 */
class CleanRecorder {
  /** The view turns these into the app's recording stopped/failed events. */
  @Volatile
  var onPieceClosed: ((path: String, end: Long) -> Unit)? = null

  @Volatile
  var onFailed: ((message: String) -> Unit)? = null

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

  private var muxer: AndroidMuxerRecordController? = null
  private var audioFormat: MediaFormat? = null
  private var videoCodec: VideoCodec = VideoCodec.H264
  private var audioCodec: AudioCodec = AudioCodec.AAC

  @Volatile
  private var activePath: String? = null

  private var failed = false

  @Volatile
  private var startFailure: String? = null

  /** The stream picture's settings, so the clean recording starts at full quality. Called before every start. */
  fun configure(width: Int, height: Int, fps: Int, bitrate: Int, rotation: Int) {
    config = Config(width, height, fps, bitrate, rotation)
  }

  /** The file being written right now, or null when none is (never started, or failed). */
  fun currentPath(): String? = activePath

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
      teardown()
      // Never a blank reason: the app shows this in its warning, and a bare
      // "is off" is what hid this failure in the first place.
      startFailure = e.message?.takeIf { it.isNotBlank() }
        ?: "recording failed to start (${e.javaClass.simpleName})"
    }
  }

  private fun startInner(path: String, tracks: RecordController.RecordTracks) {
    // Never two recording pieces at once: close a leftover before starting the next.
    if (activePath != null) stop()
    val cfg = config
    if (cfg == null) {
      startFailure = "recording was not configured"
      return
    }
    val m = AndroidMuxerRecordController()
    m.updateInfo(videoCodec, audioCodec)
    // The camera's audio format was handed over when its encoder started; a fresh
    // muxer per piece needs it again, the way the stock controller keeps it across pieces.
    audioFormat?.let { m.setAudioFormat(it) }
    // Own the muxer before preparation, which may allocate a codec and then fail.
    muxer = m
    // Full stream quality first: this is the only local recording. It is still
    // a second hardware video encoder beside the stream encoder, which weaker
    // phones can refuse while streaming (FAISAL, 2026-12-11), so keep the
    // honest step-down fallback — 720p30, then 540p30 — rather than losing
    // the recording altogether. Only a phone that refuses all three fails.
    val attempts = listOf(
      Triple(cfg.width, cfg.height, cfg.fps) to cfg.bitrate,
      Triple(1280, 720, minOf(cfg.fps, 30)) to 2_500_000,
      Triple(960, 540, minOf(cfg.fps, 30)) to 1_500_000,
    ).filter { (dims, _) -> dims.first <= cfg.width && dims.second <= cfg.height }
      .distinctBy { it.first }
    var enc: VideoEncoder? = null
    for ((dims, bitrate) in attempts) {
      val candidate = VideoEncoder(videoData)
      activeEncoder = candidate
      if (candidate.prepareVideoEncoder(dims.first, dims.second, dims.third, bitrate, cfg.rotation, 2, FormatVideoEncoder.SURFACE, -1, -1)) {
        enc = candidate
        break
      }
      try {
        candidate.stop()
      } catch (_: Exception) {
      }
      activeEncoder = null
    }
    val encoder = enc
    if (encoder == null) {
      teardown()
      val tried = attempts.joinToString(", ") { (dims, _) -> "${dims.first}x${dims.second}@${dims.third}" }
      startFailure = "this phone could not start the recording encoder (tried $tried)"
      return
    }
    m.setRequestKeyFrame {
      try {
        encoder.requestKeyframe()
      } catch (_: Exception) {
      }
    }
    stoppedReportedPath = null
    val listener = object : RecordController.Listener {
      override fun onStatusChange(status: RecordController.Status) {
        if (status == RecordController.Status.STOPPED) stoppedReportedPath = path
        try {
          statusListener?.onStatusChange(status)
        } catch (_: Exception) {
        }
        if (status == RecordController.Status.STOPPED) pieceClosed(path)
      }

      override fun onError(e: Exception?) {
        try {
          statusListener?.onError(e)
        } catch (_: Exception) {
        }
        if (activePath == path) failPiece(e?.message ?: "recording write error")
      }
    }
    failed = false
    m.startRecord(path, listener, tracks)
    encoder.start(TimeUtils.getCurrentTimeMicro())
    activePath = path
    tapArmed = true
  }

  /** Stops the piece; its file is finished by the muxer, which reports STOPPED. */
  fun stop() {
    tapArmed = false
    try {
      activeEncoder?.stop()
    } catch (_: Exception) {
    }
    activeEncoder = null
    try {
      muxer?.stopRecord()
    } catch (_: Exception) {
    }
    // The muxer reference is dropped in pieceClosed(), when its STOPPED arrives. If a
    // dead muxer never reports it, close the piece here so nothing waits on it forever.
    val path = activePath
    if (path != null) {
      main.postDelayed({
        if (activePath == path) pieceClosed(path)
      }, 1500)
    }
  }

  private fun teardown() {
    tapArmed = false
    try {
      activeEncoder?.stop()
    } catch (_: Exception) {
    }
    activeEncoder = null
    try {
      muxer?.stopRecord()
    } catch (_: Exception) {
    }
    muxer = null
  }

  /** The recording died mid-match (muxer error, or the tap filter's encode path
   *  broke): close it at the failure point and say so. That span has no local
   *  recording; there is no composited fallback to pretend otherwise. */
  fun failPiece(reason: String) {
    if (activePath == null || failed) return
    failed = true
    stop()
    onFailed?.invoke(reason)
  }

  fun recordAudio(buffer: ByteBuffer, info: MediaCodec.BufferInfo) {
    val m = muxer ?: return
    try {
      m.recordAudio(buffer, info)
    } catch (_: Exception) {
    }
  }

  fun setAudioFormat(format: MediaFormat) {
    audioFormat = format
    try {
      muxer?.setAudioFormat(format)
    } catch (_: Exception) {
    }
  }

  fun setVideoCodec(codec: VideoCodec) {
    videoCodec = codec
    try {
      muxer?.setVideoCodec(codec)
    } catch (_: Exception) {
    }
  }

  fun setAudioCodec(codec: AudioCodec) {
    audioCodec = codec
    try {
      muxer?.setAudioCodec(codec)
    } catch (_: Exception) {
    }
  }

  fun updateInfo(video: VideoCodec, audio: AudioCodec) {
    videoCodec = video
    audioCodec = audio
    try {
      muxer?.updateInfo(video, audio)
    } catch (_: Exception) {
    }
  }

  fun resetFormats() {
    // The camera calls this when its encoders stop; the stored audio format goes
    // with them. A fresh one arrives with the next encoder start, before any
    // new muxer has frames to write.
    audioFormat = null
    try {
      muxer?.resetFormats()
    } catch (_: Exception) {
    }
  }

  fun pause() {
    try {
      muxer?.pauseRecord()
    } catch (_: Exception) {
    }
  }

  fun resume() {
    try {
      muxer?.resumeRecord()
    } catch (_: Exception) {
    }
  }

  fun isRunning(): Boolean = muxer?.isRunning() ?: false

  fun isRecording(): Boolean = activePath != null && (muxer?.isRecording() ?: false)

  fun status(): RecordController.Status = muxer?.getStatus() ?: RecordController.Status.STOPPED

  fun videoCodec(): VideoCodec = videoCodec

  fun audioCodec(): AudioCodec = audioCodec

  private fun pieceClosed(path: String) {
    if (activePath != path) return
    val end = System.currentTimeMillis()
    activePath = null
    muxer = null
    if (stoppedReportedPath != path) {
      // The muxer never reported STOPPED (dead-muxer fallback in stop()):
      // the camera library still gets the status it is waiting for.
      stoppedReportedPath = path
      try {
        statusListener?.onStatusChange(RecordController.Status.STOPPED)
      } catch (_: Exception) {
      }
    }
    onPieceClosed?.invoke(path, end)
  }

  /** This piece's encoded video, from the tap filter's encoder into its muxer. */
  private val videoData = object : GetVideoData {
    override fun getVideoData(buffer: ByteBuffer, info: MediaCodec.BufferInfo) {
      try {
        muxer?.recordVideo(buffer, info)
      } catch (_: Exception) {
      }
    }

    override fun onVideoFormat(format: MediaFormat) {
      try {
        muxer?.setVideoFormat(format)
      } catch (_: Exception) {
      }
    }

    override fun onVideoInfo(sps: ByteBuffer, pps: ByteBuffer?, vps: ByteBuffer?) {
      // The muxer takes what it needs from onVideoFormat; nothing else uses the SPS/PPS.
    }
  }

}
