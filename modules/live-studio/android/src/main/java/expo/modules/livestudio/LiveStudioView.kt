package expo.modules.livestudio

import android.animation.ValueAnimator
import android.content.Context
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.SurfaceTexture
import android.media.MediaPlayer
import android.media.PlaybackParams
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.view.Surface
import android.view.SurfaceHolder
import android.view.animation.LinearInterpolator
import com.pedro.common.ConnectChecker
import com.pedro.encoder.input.gl.render.filters.BrightnessFilterRender
import com.pedro.encoder.input.gl.render.filters.ContrastFilterRender
import com.pedro.encoder.input.gl.render.filters.ExposureFilterRender
import com.pedro.encoder.input.gl.render.filters.TemperatureFilterRender
import com.pedro.encoder.input.gl.render.filters.`object`.ImageObjectFilterRender
import com.pedro.encoder.input.gl.render.filters.`object`.SurfaceFilterRender
import com.pedro.encoder.input.video.CameraHelper
import com.pedro.library.base.recording.RecordController
import com.pedro.library.multiple.MultiCamera2
import com.pedro.library.multiple.MultiType
import com.pedro.library.view.OpenGlView
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView
import org.json.JSONObject

/**
 * Camera preview + one encoder + two RTMP connections (YouTube, Facebook), with the scoreboard
 * burned into the picture. Controlled entirely by props from JS:
 *   urls       – [youtubeUrl, facebookUrl]; an empty entry is skipped
 *   streaming  – true to go live, false to stop
 *   facing     – "back" | "front"
 *   overlay    – JSON of the app's score model
 *   celebration– legacy prop, accepted and ignored: moments flip the scoreboard's own
 *                zone now (driven by the overlay model), never a full-screen sweep
 * and reports back through onStatus.
 */
class LiveStudioView(context: Context, appContext: AppContext) : ExpoView(context, appContext), SurfaceHolder.Callback {
  private val onStatus by EventDispatcher<Map<String, Any?>>()
  private val onZoom by EventDispatcher<Map<String, Any?>>()
  private val onExposure by EventDispatcher<Map<String, Any?>>()
  private val onFocusTap by EventDispatcher<Map<String, Any?>>()
  private val onRecord by EventDispatcher<Map<String, Any?>>()

  private val onReplay by EventDispatcher<Map<String, Any?>>()
  private val onFeed by EventDispatcher<Map<String, Any?>>()

  /*
   * Recording: ONE clean camera-only recording goes to the phone while live, or
   * on its own with the Record button. The scoreboard/graphics picture is only
   * streamed, never recorded locally. The clean recording is written in pieces:
   * asking for a replay closes the current piece (so it can be read) and starts
   * the next one at once.
   */
  private var recordOn = true
  private var recordOnly = false
  private var recordPath = ""
  private var recordStart = 0L
  /** The last finished piece, so a replay just after a new piece starts can reach back into it. */
  private var lastPiece: Triple<String, Long, Long>? = null
  private var replaySeconds = 0
  private var replayGeneration = 0
  private var restartAfterReplayCancel = false
  private var restartAfterRecordingFailure = false
  /** A mid-piece recording failure being recovered by restarting a fresh piece.
   *  The app is only told (and warned) if the restart cannot get recording
   *  going again — a recovered hiccup must not flash a "recording failed"
   *  warning for a span that is, in fact, being recorded again. */
  private var pendingRecordFailure: String? = null
  private var replaySlow = true
  private var replayFilter: SurfaceFilterRender? = null
  private var replayPlayer: MediaPlayer? = null
  private var replaySurface: Surface? = null
  private var replayTempPath: String? = null

  fun setRecord(on: Boolean) {
    recordOn = on
    if (!on) stopRecordingAsync()
  }

  /** The Record button: record without going live. */
  fun setRecordOnly(on: Boolean) {
    recordOnly = on
    if (on) startRecording() else if (!wantLive) stopRecordingAsync()
  }

  /*
   * The sole local recording (see CleanRecorder): the camera's single
   * record-controller slot discards the composited stream frames, and a tap
   * filter at the bottom of the GL chain feeds the recording encoder the main
   * camera's own graded picture. There is no second/composited recording.
   */
  private val cleanRecorder = CleanRecorder()
  private val cleanOnlyRecorder = CleanOnlyRecordController(cleanRecorder)
  private var tapFilter: CleanTapFilter? = null

  private fun startRecording() {
    if (released) return
    if (!recordOn || camera.isRecording || !camera.isOnPreview) return
    // After a piece closed while not live, the library had shut the encoders: prepare them again.
    if (!camera.isStreaming && !prepare()) {
      // During failure recovery the restart loop owns the warning (it emits
      // once, only if every attempt fails); don't warn per attempt.
      if (pendingRecordFailure == null) {
        onRecord(mapOf("state" to "failed", "path" to "", "at" to System.currentTimeMillis().toDouble(), "message" to "encoder"))
      }
      return
    }
    try {
      val dir = context.getExternalFilesDir(Environment.DIRECTORY_MOVIES) ?: context.filesDir
      dir.mkdirs()
      val path = java.io.File(dir, "match-${System.currentTimeMillis()}.mp4").absolutePath
      // Full stream quality first: same size, achieved frame rate and bitrate
      // class as the picture the camera was actually prepared with (see
      // prepareVideo). CleanRecorder keeps a smaller-size fallback only for a
      // phone that refuses the recording encoder at full size.
      cleanRecorder.configure(size.first, size.second, preparedFps, if (size.first >= 1920) 4_500_000 else 2_500_000, CameraHelper.getCameraOrientation(context))
      recordPath = path
      recordStart = System.currentTimeMillis()
      // Throws with the native reason if the sole recording cannot start; the
      // catch below reports that as a recording failure, honestly.
      camera.startRecord(path, null as RecordController.Listener?)
      // Recording is running again: any failure being recovered is over.
      pendingRecordFailure = null
      onRecord(mapOf("state" to "started", "path" to path, "at" to recordStart.toDouble()))
    } catch (e: Exception) {
      if (pendingRecordFailure == null) {
        onRecord(mapOf("state" to "failed", "path" to "", "at" to System.currentTimeMillis().toDouble(), "message" to (e.message ?: "")))
      }
    }
  }

  /** Tap-path stop: muxer drain off the main thread (ANR guard, 2026-12-10). */
  private fun stopRecordingAsync() {
    if (!camera.isRecording) return
    replaySeconds = 0
    Thread {
      try {
        camera.stopRecord()
      } catch (_: Exception) {
      }
    }.start()
  }

  private fun stopRecording() {
    if (!camera.isRecording) return
    replaySeconds = 0
    try {
      camera.stopRecord()
    } catch (_: Exception) {
    }
  }

  /** A piece is written and closed: tell the app, and if a replay was asked, carry on with it. */
  private fun pieceClosed(path: String, end: Long) {
    if (path != recordPath) return
    val start = recordStart
    val prev = lastPiece
    if (prev != null && prev.first != path) previousPiece = prev
    lastPiece = Triple(path, start, end)
    // Not live: closing the recording also shut the video and audio encoders (RootEncoder's
    // stopRecord → stopStream). They must be prepared again before the next piece or a live,
    // which is why only the first replay used to play.
    if (!camera.isStreaming) prepared = false
    onRecord(mapOf("state" to "stopped", "path" to path, "at" to end.toDouble()))
    val seconds = replaySeconds
    replaySeconds = 0
    if (seconds > 0) {
      // The next piece starts as soon as the recorder lets go of the last one, then the cut.
      restartRecording(15)
      val generation = replayGeneration
      Thread { cutAndPlay(seconds, generation) }.start()
    } else if (restartAfterReplayCancel) {
      restartAfterReplayCancel = false
      if (recordOnly || wantLive) restartRecording(15)
    } else if (restartAfterRecordingFailure) {
      restartAfterRecordingFailure = false
      // Restart a fresh piece after a mid-piece failure, retrying while the
      // preview/encoders settle (coming back from the background, the preview
      // may not be up yet — a single attempt then used to give up and leave
      // the rest of the match unrecorded). The warning is emitted by the
      // restart loop only if recording truly cannot resume.
      if (recordOn && (recordOnly || wantLive)) restartRecording(25)
      else pendingRecordFailure = null
    }
  }
  private var previousPiece: Triple<String, Long, Long>? = null

  private val restartInFlight = java.util.concurrent.atomic.AtomicBoolean(false)

  private fun restartRecording(triesLeft: Int) {
    if (released || (!recordOnly && !wantLive)) {
      pendingRecordFailure = null
      return
    }
    if (camera.isRecording) {
      pendingRecordFailure = null
      return
    }
    if (!restartInFlight.compareAndSet(false, true)) {
      // Another restart is already running; check back instead of dropping
      // this one (a dropped recovery restart left recording dead).
      if (triesLeft > 0) main.postDelayed({ restartRecording(triesLeft - 1) }, 200)
      return
    }
    // Preparing encoders and starting the muxers can block for seconds on a
    // busy phone; on the main thread that is an ANR (FAISAL, 2026-12-10:
    // Replay tap froze the app). The retry clock stays on main.
    Thread {
      try {
        startRecording()
      } finally {
        restartInFlight.set(false)
      }
      if (camera.isRecording) {
        pendingRecordFailure = null
      } else if (triesLeft > 0 && !released) {
        main.postDelayed({ restartRecording(triesLeft - 1) }, 200)
      } else {
        // Recovery truly failed: now the app gets the honest warning, once,
        // with the original reason.
        val pending = pendingRecordFailure
        pendingRecordFailure = null
        if (pending != null && !released) {
          main.post {
            onRecord(mapOf("state" to "failed", "path" to "", "at" to System.currentTimeMillis().toDouble(), "message" to pending))
          }
        }
      }
    }.start()
  }

  private var replayAsk = ""

  private var replayLabel = "REPLAY"
  private var replaySub = ""
  private var replayHow = ""
  private var replayColour = ""
  private var replayAccent = ""
  /** When the moment happened (ms); the replay ends just before it, so its graphic is not in it. */
  private var replayEndAt = 0L

  /** JSON {id, seconds, slow, endAt, label, colour, accent} from the app: replay a moment. */
  fun setReplayAsk(value: String) {
    if (value == replayAsk) return
    replayAsk = value
    if (value.isEmpty()) return
    val j = try {
      JSONObject(value)
    } catch (_: Exception) {
      return
    }
    // Skip: the person ends the replay early; the way out plays and the camera comes back.
    if (j.optBoolean("stop", false)) {
      val player = replayPlayer
      if (player == null) {
        if (replayBusy) {
          restartAfterReplayCancel = replaySeconds > 0
          replaySeconds = 0
          replayGeneration++
          stingerAnim?.cancel()
          momentAnim?.cancel()
          stinger = null
          moment = null
          endReplay()
        }
        return
      }
      try {
        player.pause()
      } catch (_: Exception) {
      }
      val kind = MomentTiming.kindOf(replayLabel, replayHow)
      if (kind != null) runMoment(kind, true) { endReplay() } else endReplay()
      return
    }
    val seconds = j.optInt("seconds", 10)
    replaySlow = j.optBoolean("slow", true)
    replayEndAt = j.optLong("endAt", 0L)
    replayLabel = j.optString("label", "REPLAY").ifBlank { "REPLAY" }
    replayColour = j.optString("colour", "")
    replayAccent = j.optString("accent", "")
    replaySub = j.optString("sub", "")
    replayHow = j.optString("how", "")
    if (replayPlayer != null || replayBusy) return
    if (!camera.isRecording) {
      onReplay(mapOf("state" to "failed", "message" to "Start recording (Live or Record) to show a replay."))
      return
    }
    // File mode (break highlights, item 33): the app has already cut the reel
    // with the highlights cutter, so there is nothing to cut and the recording
    // does NOT stop — the file plays over the picture through the same play()
    // path a cut replay uses. The clean recording underneath keeps only the
    // camera picture — the slate/reel graphics are stream-only, never local.
    val file = j.optString("file", "")
    if (file.isNotEmpty()) {
      if (adVideoFilter != null || lastAdVideoId.isNotEmpty()) endAdVideo()
      replaySeconds = 0
      replayBusy = true
      replayGeneration++
      onReplay(mapOf("state" to "preparing"))
      val generation = replayGeneration
      main.post {
        if (generation == replayGeneration) play(file, generation)
        else replayBusy = false
      }
      return
    }
    // A sponsor ad never sits on top of a replay: end any showing ad now. Ending with notify
    // clears it in the scorer UI too, and the blank ad prop that follows clears lastAdVideoId,
    // so the same ad can be picked again once the replay ends. Nothing restarts it by itself.
    if (adVideoFilter != null || lastAdVideoId.isNotEmpty()) endAdVideo()
    replayBusy = true
    replayGeneration++
    onReplay(mapOf("state" to "preparing"))
    replaySeconds = seconds.coerceIn(3, 30)
    // stopRecord drains the recording muxer and (not live) tears the encoders down;
    // synchronously on the main thread it froze the app into an ANR on the
    // Replay tap (FAISAL, 2026-12-10). The piece-closed callback already
    // posts back to main, so nothing downstream changes thread.
    Thread {
      try {
        camera.stopRecord()
      } catch (e: Exception) {
        main.post {
          replaySeconds = 0
          replayBusy = false
          onReplay(mapOf("state" to "failed", "message" to (e.message ?: "")))
        }
      }
    }.start()
  }
  private var replayBusy = false

  /**
   * The replay window as cut ranges from the sole clean recording. A span with
   * no clean piece (recording failed or was off) is simply absent — there is
   * no composited recording to fall back to and burn graphics into the replay.
   * Returns (path, [from, to] offsets into that file) in window order.
   */
  private fun sourceParts(start: Long, end: Long, pieces: List<Triple<String, Long, Long>>): List<Pair<String, List<Pair<Long, Long>>>> {
    val starts = HashMap<String, Long>()
    for (p in pieces) starts.putIfAbsent(p.first, p.second)
    val byPath = LinkedHashMap<String, MutableList<Pair<Long, Long>>>()
    var t = start
    while (t < end) {
      val piece = pieces.firstOrNull { t >= it.second && t < it.third }
      if (piece == null) {
        // A gap in the recording: jump to the next piece that starts, or give up.
        val next = pieces.map { it.second }.filter { it > t }.minOrNull() ?: break
        t = next
        continue
      }
      val to = minOf(end, piece.third)
      if (to - t > 300) {
        val base = starts[piece.first] ?: piece.second
        byPath.getOrPut(piece.first) { ArrayList() }.add(Pair(t - base, to - base))
      }
      t = to
    }
    return byPath.map { (path, ranges) -> Pair(path, ranges.toList()) }
  }

  /** Marker for "the recording for that moment cannot be read yet" — the scorer sees plain words, never this. */
  private val replayNotReady = "replay-not-ready"

  /**
   * The pieces an extractor can actually read, waiting a little for any still
   * being finished: a muxer can report a piece closed a breath before its file
   * is a complete MP4, and a piece that never got frames stays an empty shell
   * forever. Pieces that never become readable are dropped; their spans are
   * absent from the replay rather than replaced by a graphics recording.
   */
  private fun readablePieces(pieces: List<Triple<String, Long, Long>>, waitMs: Long): List<Triple<String, Long, Long>> {
    val deadline = System.currentTimeMillis() + waitMs
    val ready = ArrayList<Triple<String, Long, Long>>()
    var pending = pieces
    while (true) {
      val still = ArrayList<Triple<String, Long, Long>>()
      for (p in pending) {
        if (Highlights.isReadable(p.first)) ready.add(p) else still.add(p)
      }
      if (still.isEmpty() || System.currentTimeMillis() >= deadline) return ready
      pending = still
      try {
        Thread.sleep(150)
      } catch (_: InterruptedException) {
        return ready
      }
    }
  }

  /** What the scorer is told when a replay cannot be made: plain words for the
   *  recording-not-ready cases (the raw one was "Failed to instantiate extractor."). */
  private fun replayFailureMessage(e: Exception): String {
    val raw = e.message ?: ""
    val notReady = raw == replayNotReady ||
      raw.contains("extractor", ignoreCase = true) ||
      raw.contains("recording not found", ignoreCase = true) ||
      raw.contains("no video", ignoreCase = true) ||
      raw.contains("nothing in those moments", ignoreCase = true) ||
      raw.contains("nothing recorded", ignoreCase = true)
    return if (notReady) {
      "The replay is not ready yet — give it a few seconds and tap Replay again."
    } else {
      raw.ifBlank { "The replay could not be made." }
    }
  }

  private fun cutAndPlay(seconds: Int, generation: Int) {
    try {
      val piece = lastPiece ?: throw IllegalStateException("no recording")
      val end = if (replayEndAt in (piece.second - 60_000)..piece.third) replayEndAt - 400 else piece.third
      val start = end - seconds * 1000L
      // The sole clean recording is the replay source, so a moment an ad
      // covered live replays as the action itself. Pieces are waited on and
      // filtered to files an extractor can open (see readablePieces); an
      // unreadable piece's span is absent, never replaced by graphics.
      val pieces = readablePieces(listOfNotNull(previousPiece, piece), 2500)
      val parts = sourceParts(start, end, pieces)
      if (parts.isEmpty()) throw IllegalStateException(replayNotReady)
      val out = java.io.File(context.cacheDir, "replay-${System.currentTimeMillis()}.mp4").absolutePath
      Highlights.makeMany(parts, out)
      main.post {
        if (generation == replayGeneration) {
          replayTempPath = out
          play(out, generation)
        }
        else java.io.File(out).delete()
      }
    } catch (e: Exception) {
      main.post {
        if (generation != replayGeneration) return@post
        replayBusy = false
        onReplay(mapOf("state" to "failed", "message" to replayFailureMessage(e)))
      }
    }
  }

  /** Plays the replay over the camera picture (on screen and in the live; the clean local recording keeps the camera picture underneath). */
  private fun play(path: String, generation: Int) {
    val atCover: () -> Unit = {
      if (generation == replayGeneration) startReplayVideo(path, generation)
      else java.io.File(path).delete()
    }
    val kind = MomentTiming.kindOf(replayLabel, replayHow)
    if (kind != null) runMoment(kind, false, atCover = atCover)
    else runStinger(replayLabel, "REPLAY", replayColour, replayAccent, atCover = atCover)
  }

  private fun startReplayVideo(path: String, generation: Int) {
    // A replay covers the picture: hide the second angle while it plays (it is
    // drawn at the same level), and bring it back when the replay ends.
    if (feedFilter?.alpha == 1f) {
      feedFilter?.alpha = 0f
      restoreFeedAfterReplay = true
    }
    try {
      val filter = SurfaceFilterRender(object : SurfaceFilterRender.SurfaceReadyCallback {
        override fun surfaceReady(texture: SurfaceTexture) {
        main.post {
          if (generation != replayGeneration) return@post
          try {
            val player = MediaPlayer()
            replayPlayer = player
            val surface = Surface(texture)
            replaySurface = surface
            player.setSurface(surface)
            player.setDataSource(path)
            player.setVolume(0f, 0f)
            player.setOnPreparedListener { ready ->
              if (generation != replayGeneration || replayPlayer !== ready) {
                try { ready.release() } catch (_: Exception) {}
                return@setOnPreparedListener
              }
              try {
                if (replaySlow) ready.playbackParams = PlaybackParams().setSpeed(0.5f)
                ready.start()
                if (!replaySlow && fileAudio.start(path, onEnded = {
                  main.post { if (!released && replayPlayer === ready) applyMic() }
                }, onFailed = {
                  main.post {
                    if (!released && replayPlayer === ready) applyMic()
                  }
                })) applyMic()
                onReplay(mapOf("state" to "playing", "path" to path))
              } catch (e: Exception) {
                endReplay(e.message ?: "Replay video could not be started.")
              }
            }
            // At the end the wipe comes back, and the camera returns under it.
            player.setOnCompletionListener {
              if (generation != replayGeneration || replayPlayer !== it) return@setOnCompletionListener
              val kind = MomentTiming.kindOf(replayLabel, replayHow)
              if (kind != null) runMoment(kind, true) { endReplay() }
              else runStinger(replayLabel, "", replayColour, replayAccent, atCover = { endReplay() })
            }
            player.setOnErrorListener { _, what, extra ->
              if (generation == replayGeneration && replayPlayer === player) {
                endReplay("Replay video could not be played (error $what/$extra).")
              }
              true
            }
            player.prepareAsync()
          } catch (e: Exception) {
            endReplay(e.message ?: "Replay video could not be prepared.")
          }
        }
        }
      })
      replayFilter = filter
      // Above the grade filters (a replay is a recording of the already-graded
      // camera picture, so grading it again would double the effect) and under the
      // scoreboard filter, so the score (and the REPLAY tag) stay on top.
      // The +1 is the recording tap at the bottom of the chain.
      camera.getGlInterface().addFilter(GRADE_FILTERS + 1 + if (feedFilter != null) 1 else 0, filter)
      filter.setScale(100f, 100f)
      filter.setPosition(0f, 0f)
    } catch (e: Exception) {
      endReplay(e.message ?: "Replay video could not be started.")
    }
  }

  private fun endReplay(failure: String? = null) {
    try {
      replayPlayer?.release()
    } catch (_: Exception) {
    }
    replayPlayer = null
    try {
      replaySurface?.release()
    } catch (_: Exception) {
    }
    replaySurface = null
    val tempPath = replayTempPath
    replayTempPath = null
    if (tempPath != null) main.postDelayed({ java.io.File(tempPath).delete() }, 10_000)
    fileAudio.stop()
    applyMic()
    if (restoreFeedAfterReplay && feedAngle == 2 && feedConnected) feedFilter?.alpha = 1f
    restoreFeedAfterReplay = false
    replayFilter?.let {
      try {
        camera.getGlInterface().removeFilter(it)
      } catch (_: Exception) {
      }
    }
    replayFilter = null
    replayBusy = false
    if (failure == null) onReplay(mapOf("state" to "ended"))
    else onReplay(mapOf("state" to "failed", "message" to failure))
  }
  private var brightnessFilter = BrightnessFilterRender()
  private var brightnessOffset = 0f

  /*
   * The rest of the camera grade (the app's Adjust panel), applied to the camera
   * picture only: these filters sit in the chain right after brightness and well
   * under the replay / sponsor-ad / scoreboard filters, so grading the picture
   * never washes out the graphics laid over it. The stored values are the
   * filters' own (already mapped from the panel's sliders by the app); they are
   * re-applied every time attachOverlay() recreates the filters.
   * The library defaults are NOT neutral (exposure starts at 0.5 stops, contrast
   * at 0.5×), so every filter is always set explicitly — here and in setGrade().
   */
  private var exposureFilter = ExposureFilterRender()
  private var contrastFilter = ContrastFilterRender()
  private var saturationFilter = GradeSaturationFilter()
  private var temperatureFilter = TemperatureFilterRender()
  private var gradeExposure = 0f
  private var gradeContrast = 1f
  private var gradeSaturation = 1f
  private var gradeTemperature = 0.5f

  /**
   * JSON of the native grade values {brightness, exposure, contrast, saturation,
   * temperature} from the app's Adjust panel; brightness rides the same path as
   * the old brightness prop. Applies live, while streaming too.
   */
  fun setGrade(json: String) {
    val j = try {
      JSONObject(json)
    } catch (_: Exception) {
      return
    }
    if (j.has("brightness")) setBrightness(j.optDouble("brightness", 1.0).toFloat())
    gradeExposure = j.optDouble("exposure", 0.0).toFloat().coerceIn(-2f, 2f)
    gradeContrast = j.optDouble("contrast", 1.0).toFloat().coerceIn(0f, 2f)
    gradeSaturation = j.optDouble("saturation", 1.0).toFloat().coerceIn(0f, 2f)
    gradeTemperature = j.optDouble("temperature", 0.5).toFloat().coerceIn(0f, 1f)
    exposureFilter.setExposure(gradeExposure)
    contrastFilter.setContrast(gradeContrast)
    saturationFilter.setSaturation(gradeSaturation)
    temperatureFilter.setTemperature(gradeTemperature)
  }
  private val onAdVideo by EventDispatcher<Map<String, Any?>>()
  private var adVideoPlayer: MediaPlayer? = null
  private var adVideoFilter: SurfaceFilterRender? = null
  private var adBackdrop: ImageObjectFilterRender? = null
  private var adVideoGeneration = 0
  private var lastAdVideoId = ""
  /** A sponsor ad's or replay's own sound, decoded and fed into the stream (see FileAudioFeed). */
  private val fileAudio = FileAudioFeed()

  /* ---- second camera angle ---------------------------------------------------------------
   * The second phone sends its camera to this phone over the LAN (CameraFeedReceiver);
   * the decoded picture is drawn by a GL filter under the scoreboard, and switching
   * angles only flips that filter's alpha — the encoder and the RTMP connections
   * never stop, so viewers see one smooth stream. Sound always stays on this
   * phone's microphone. If the feed dies while it is live, the stream falls back
   * to this camera by itself: viewers never see a black or frozen picture.
   */
  private var feedReceiver: CameraFeedReceiver? = null
  private var feedFilter: SurfaceFilterRender? = null
  private var feedListenPort = 0
  private var feedAngle = 1
  private var feedConnected = false
  private var feedWidth = 0
  private var feedHeight = 0
  private var feedRotation = 0
  private var feedAngleAsk = ""
  private var pendingAngle2 = false
  private var restoreFeedAfterReplay = false
  private var lastFeedStatsAt = 0L

  /** "1|id" / "2|id" from the app: which camera angle is live (a new id applies it once). */
  fun setAngle(value: String) {
    if (value == feedAngleAsk) return
    feedAngleAsk = value
    val angle = value.substringBefore('|').toIntOrNull() ?: return
    if (angle != 1 && angle != 2) return
    if (angle == 2) {
      if (feedConnected) {
        applyFeedAngle(2)
      } else {
        // The feed is not here yet: remember the ask and switch when it arrives.
        pendingAngle2 = true
        onFeed(mapOf("state" to "failed", "angle" to 1, "message" to "Camera 2 is not connected yet"))
      }
      return
    }
    pendingAngle2 = false
    applyFeedAngle(1)
  }

  private fun applyFeedAngle(angle: Int) {
    feedAngle = angle
    feedFilter?.alpha = if (angle == 2 && feedConnected) 1f else 0f
    onFeed(mapOf("state" to "angle", "angle" to angle))
  }

  /** JSON {port}: listen on the LAN for the second camera's feed (main camera only). */
  fun setFeedListen(json: String) {
    val port = try {
      JSONObject(json).optInt("port", 0)
    } catch (_: Exception) {
      0
    }
    if (port == feedListenPort) return
    feedListenPort = port
    stopFeedReceiver()
    if (port <= 0) return
    val receiver = CameraFeedReceiver(object : CameraFeedReceiver.Callbacks {
      override fun onFeedConnected(width: Int, height: Int, rotation: Int) {
        main.post {
          feedWidth = width
          feedHeight = height
          feedRotation = rotation
          feedConnected = true
          fitFeed()
          if (pendingAngle2) {
            pendingAngle2 = false
            applyFeedAngle(2)
          }
          onFeed(mapOf("state" to "connected", "angle" to feedAngle))
        }
      }

      override fun onFeedStats(fps: Int, kbps: Int, longestGapMs: Long) {
        main.post {
          val now = System.currentTimeMillis()
          if (now - lastFeedStatsAt < 2000) return@post
          lastFeedStatsAt = now
          onFeed(mapOf("state" to "stats", "angle" to feedAngle, "fps" to fps, "kbps" to kbps, "gapMs" to longestGapMs))
        }
      }

      override fun onFeedLost(message: String) {
        main.post {
          feedConnected = false
          // The feed is gone while it is live: back to this camera at once.
          // Viewers see the main angle, never a black or frozen picture.
          if (feedAngle == 2) applyFeedAngle(1)
          feedFilter?.alpha = 0f
          onFeed(mapOf("state" to "lost", "angle" to 1, "message" to message))
        }
      }

      override fun onFeedError(message: String) {
        main.post { onFeed(mapOf("state" to "failed", "angle" to feedAngle, "message" to message)) }
      }
    })
    feedReceiver = receiver
    val filter = SurfaceFilterRender(object : SurfaceFilterRender.SurfaceReadyCallback {
      override fun surfaceReady(texture: SurfaceTexture) {
        main.post {
          try {
            receiver.attachSurface(Surface(texture), texture)
          } catch (_: Exception) {
          }
        }
      }
    })
    feedFilter = filter
    try {
      // Index 1: above the recording tap (index 0, whose input must stay the
      // main camera's own picture), under the grade filters. If the chain is not
      // built yet the tap is not there either; attachOverlay() rebuilds the chain
      // in the right order when the preview starts.
      val gl = camera.getGlInterface()
      gl.addFilter(if (gl.filtersCount() > 0) 1 else 0, filter)
      filter.setScale(100f, 100f)
      filter.setPosition(0f, 0f)
      filter.alpha = 0f
    } catch (_: Exception) {
      // The camera is not previewing yet: attachOverlay() adds the filter (and
      // its Surface) when the preview starts, so the feed still comes up.
    }
    receiver.start(port)
  }

  private fun stopFeedReceiver() {
    try {
      feedReceiver?.stop()
    } catch (_: Exception) {
    }
    feedReceiver = null
    feedFilter?.let {
      try {
        camera.getGlInterface().removeFilter(it)
      } catch (_: Exception) {
      }
    }
    feedFilter = null
    feedConnected = false
    pendingAngle2 = false
    if (feedAngle == 2) feedAngle = 1
  }

  /**
   * Fits the second picture into the stream frame, turned upright — the same
   * fit the sponsor ad video uses, with the feed's turned size. Both phones held
   * the same way round fill the frame exactly; anything else is cropped to fill.
   */
  private fun fitFeed() {
    val filter = feedFilter ?: return
    if (feedWidth <= 0 || feedHeight <= 0) return
    val rotated = feedRotation == 90 || feedRotation == 270
    val w = if (rotated) feedHeight else feedWidth
    val h = if (rotated) feedWidth else feedHeight
    val frameWidth = if (frameUpright) size.second else size.first
    val frameHeight = if (frameUpright) size.first else size.second
    val scale = maxOf(frameWidth.toFloat() / w, frameHeight.toFloat() / h)
    val scaleX = 100f * w * scale / frameWidth
    val scaleY = 100f * h * scale / frameHeight
    filter.setScale(scaleX, scaleY)
    filter.setPosition((100f - scaleX) / 2f, (100f - scaleY) / 2f)
    filter.rotation = feedRotation
    filter.alpha = if (feedAngle == 2 && feedConnected) 1f else 0f
  }

  private fun fitAdVideo(width: Int, height: Int) {
    if (width <= 0 || height <= 0) return
    val filter = adVideoFilter ?: return
    val frameWidth = if (frameUpright) size.second else size.first
    val frameHeight = if (frameUpright) size.first else size.second
    val scale = minOf(frameWidth.toFloat() / width, frameHeight.toFloat() / height)
    val scaleX = 100f * width * scale / frameWidth
    val scaleY = 100f * height * scale / frameHeight
    filter.setScale(scaleX, scaleY)
    filter.setPosition((100f - scaleX) / 2f, (100f - scaleY) / 2f)
    filter.alpha = 1f
  }

  private fun attachAdFilters(video: SurfaceFilterRender, atIndex: Int) {
    // Pixels outside the fitted video should be black instead of showing the camera.
    val matte = ImageObjectFilterRender()
    matte.setScale(100f, 100f)
    matte.setPosition(0f, 0f)
    matte.setImage(Bitmap.createBitmap(1, 1, Bitmap.Config.ARGB_8888).apply { eraseColor(Color.BLACK) })
    adBackdrop = matte
    camera.getGlInterface().addFilter(atIndex, matte)
    camera.getGlInterface().addFilter(atIndex + 1, video)
  }

  private fun startAdVideo(uri: String) {
    endAdVideo(notify = false)
    val generation = adVideoGeneration
    try {
      val path = uri.removePrefix("file://")
      val filter = SurfaceFilterRender(object : SurfaceFilterRender.SurfaceReadyCallback {
        override fun surfaceReady(texture: SurfaceTexture) {
          main.post {
            if (generation != adVideoGeneration) return@post
            try {
              val player = MediaPlayer()
              adVideoPlayer = player
              val surface = Surface(texture)
              player.setSurface(surface)
              surface.release()
              player.setDataSource(path)
              // The encoder is fed by the mic. Keep local playback from bleeding into it.
              player.setVolume(0f, 0f)
              player.setOnVideoSizeChangedListener { current, width, height ->
                if (current === adVideoPlayer) fitAdVideo(width, height)
              }
              player.setOnPreparedListener {
                if (!released && player === adVideoPlayer) {
                  try {
                  fitAdVideo(player.videoWidth, player.videoHeight)
                  player.start()
                  // The ad's own sound goes into the stream (not the phone speaker, which stays
                  // silent); a video-only ad simply has no sound, as before. An ad whose audio
                  // track exists but cannot be decoded on this phone is NOT silent by nature:
                  // the feed says so (onFailed), the mic is handed back, and the scorer is told
                  // the ad is running without its sound — before this, that failure was
                  // invisible and the stream just never got the sound (FAISAL, 2026-12-08).
                  val audioStarted = fileAudio.start(path, onEnded = {
                    main.post { if (!released && player === adVideoPlayer) applyMic() }
                  }, onFailed = {
                    main.post {
                      if (player === adVideoPlayer) {
                        fileAudio.stop()
                        applyMic()
                        onAdVideo(mapOf("state" to "noaudio", "message" to "The ad is playing without its sound — this phone could not read the ad's audio."))
                      }
                    }
                  })
                  if (audioStarted) applyMic()
                  onAdVideo(mapOf("state" to "playing"))
                  } catch (e: Exception) {
                    endAdVideo(notify = false)
                    onAdVideo(mapOf("state" to "failed", "message" to (e.message ?: "Could not start video ad")))
                  }
                }
              }
              player.setOnCompletionListener {
                if (player === adVideoPlayer) endAdVideo(notify = true)
              }
              player.setOnErrorListener { _, _, _ ->
                if (player === adVideoPlayer) {
                  endAdVideo(notify = false)
                  onAdVideo(mapOf("state" to "failed", "message" to "Could not play video ad"))
                }
                true
              }
              player.prepareAsync()
            } catch (e: Exception) {
              endAdVideo(notify = false)
              onAdVideo(mapOf("state" to "failed", "message" to (e.message ?: "")))
            }
          }
        }
      })
      filter.alpha = 0f
      adVideoFilter = filter
      // Just under the scoreboard (the last filter in the steady-state chain), so
      // the ad covers the graded picture but never the graphics.
      attachAdFilters(filter, (camera.getGlInterface().filtersCount() - 1).coerceAtLeast(0))
    } catch (e: Exception) {
      endAdVideo(notify = false)
      onAdVideo(mapOf("state" to "failed", "message" to (e.message ?: "")))
    }
  }

  private fun endAdVideo(notify: Boolean = true) {
    adVideoGeneration++
    fileAudio.stop()
    applyMic()
    try {
      adVideoPlayer?.release()
    } catch (_: Exception) {
    }
    adVideoPlayer = null
    adVideoFilter?.let {
      try {
        camera.getGlInterface().removeFilter(it)
      } catch (_: Exception) {
      }
    }
    adVideoFilter = null
    adBackdrop?.let {
      try {
        camera.getGlInterface().removeFilter(it)
      } catch (_: Exception) {
      }
    }
    adBackdrop = null
    if (notify) onAdVideo(mapOf("state" to "ended"))
  }

  fun setBrightness(level: Float) {
    // RootEncoder adds this offset to each color channel. Its neutral value is zero.
    brightnessOffset = (level - 1f).coerceIn(-0.5f, 0.5f)
    brightnessFilter.setBrightness(brightnessOffset)
  }

  private var exposureCompensation = 0
  private var focusAsk = ""

  fun setExposureCompensation(value: Int) {
    exposureCompensation = value
    applyExposure()
  }

  private fun applyExposure() {
    if (!camera.isOnPreview) return
    val min = camera.minExposure
    val max = camera.maxExposure
    // The lock control is gone with the old brightness bar: never leave a lock on.
    if (camera.isExposureLockEnabled) camera.disableExposureLock()
    if (min < max) {
      camera.exposure = exposureCompensation.coerceIn(min, max)
    }
    onExposure(
      mapOf(
        "min" to min,
        "max" to max,
        "value" to exposureCompensation.coerceIn(min, max),
        "sliding" to slideActive,
      ),
    )
  }

  private fun applyCameraControls() {
    try {
      if (!camera.enableVideoStabilization()) camera.enableOpticalVideoStabilization()
    } catch (_: Exception) {
      // Some cameras support neither stabilization mode.
    }
    applyExposure()
  }

  fun setFocusAt(value: String) {
    if (value.isBlank() || value == focusAsk) return
    focusAsk = value
    val coords = value.substringBefore('|').split(',')
    if (coords.size != 2) return
    val nx = coords[0].toFloatOrNull() ?: return
    val ny = coords[1].toFloatOrNull() ?: return
    focusAtPoint(nx, ny)
  }

  /** Tap-to-focus at a point of the picture (0..1 across the view), however it was asked for. */
  private fun focusAtPoint(nx: Float, ny: Float) {
    if (glView.width <= 0 || glView.height <= 0) return
    try {
      val now = android.os.SystemClock.uptimeMillis()
      val ev = android.view.MotionEvent.obtain(
        now,
        now,
        android.view.MotionEvent.ACTION_DOWN,
        nx.coerceIn(0f, 1f) * glView.width,
        ny.coerceIn(0f, 1f) * glView.height,
        0,
      )
      camera.tapToFocus(glView, ev)
      ev.recycle()
    } catch (_: Exception) {
    }
  }

  fun setAdVideo(json: String) {
    if (json.isBlank()) {
      if (lastAdVideoId.isNotEmpty() || adVideoFilter != null) {
        lastAdVideoId = ""
        endAdVideo(notify = false)
      }
      return
    }
    val obj = try {
      JSONObject(json)
    } catch (_: Exception) {
      null
    } ?: return
    val id = obj.optString("id")
    val uri = obj.optString("uri")
    if (id.isBlank() || uri.isBlank() || id == lastAdVideoId) return
    // No ad on top of a replay: refuse, and tell the scorer UI so the pick clears and the
    // same ad can be chosen again once the replay ends. lastAdVideoId is left untouched.
    if (replayPlayer != null || replayBusy) {
      onAdVideo(mapOf("state" to "failed", "message" to "Replay is playing — the ad will not start now."))
      return
    }
    lastAdVideoId = id
    startAdVideo(uri)
  }

  private val main = Handler(Looper.getMainLooper())

  private val glView = OpenGlView(context)
  private val destinations = arrayOf("youtube", "facebook")
  private val connected = BooleanArray(2)
  private var connectedOnce = false
  private var showConnectionBreak = false
  private var resumeBreak = false
  private val endConnectionBreak = Runnable {
    if (wantLive && connected.any { it }) setConnectionBreak(false)
  }
  private val camera: MultiCamera2
  // A new GL surface (screen back on) needs its own filter, so this is replaced, not reused.
  private var overlayFilter = ImageObjectFilterRender()
  // Sized to the stream when the camera is prepared (upright phone → 720×1280).
  private var painters = arrayOf(ScorePainter(), ScorePainter())
  private var front = 0

  private var urls: List<String> = listOf("", "")
  private var wantLive = false
  private var facing = CameraHelper.Facing.BACK
  private var model: JSONObject? = null
  /** The bowler the last overlay named, and when it last changed: the painter plays a
   * short highlight for a new bowler, and the ticker below keeps the frames coming
   * while it plays (and while the scoreboard's facts rotate). */
  private var lastBowlerKey: String? = null
  private var bowlerSeen = false
  private var bowlerChangedAt = 0L
  /** The in-bar flip and the lane (truck / duck): started when the model's delivery
   * count grows onto a ball the model flags as an event, a milestone or a duck.
   * The painter draws them while their windows run and the ticker below keeps the
   * frames coming. Full-screen moments no longer play on the live — they open the
   * replay instead (see setCelebration). */
  private var lastDeliveries = -1
  private var flipStartedAt = 0L
  private var laneKind: String? = null
  private var laneMain = ""
  private var laneName = ""
  private var laneStartedAt = 0L
  /** Whether this truck run has sounded its horn yet (it honks once, as it parks). */
  private var laneHornFired = false
  /** The manual graphic the app says is on the stream ("" = none), and whether its
   * show/hide whooshes are on: only a change of the graphic plays a sound. */
  private var graphicOnAir = ""
  private var graphicSoundsOn = true
  private val overlayTicker = Runnable { tickOverlay() }
  /** The scoreboard as the app drew it (any design); null falls back to the native painter. */
  private var overlayBitmap: android.graphics.Bitmap? = null
  private var celebration: Celebration? = null
  private var lastCelebrationId: String? = null
  private var animator: ValueAnimator? = null
  private var stinger: Stinger? = null
  private var moment: MomentFrame? = null
  private var momentAnim: ValueAnimator? = null
  private var stingerAnim: ValueAnimator? = null
  private var surfaceReady = false
  private var prepared = false
  private var released = false

  init {
    // The studio screen never dims or locks by itself while it is open.
    keepScreenOn = true
    addView(glView, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
    camera = MultiCamera2(glView, arrayOf(checker(0), checker(1)), null, null, null)
    // One local recording only: the clean camera-only MP4. The composited
    // stream picture is discarded by the record controller, never muxed.
    camera.setRecordController(cleanOnlyRecorder)
    cleanRecorder.onPieceClosed = { path, end ->
      main.post { pieceClosed(path, end) }
    }
    cleanRecorder.onFailed = { message ->
      main.post {
        if (!released && recordOn && (recordOnly || wantLive) && replaySeconds == 0) {
          // Recover first: pieceClosed restarts a fresh piece, and the app is
          // warned only if that cannot get recording running again.
          restartAfterRecordingFailure = true
          pendingRecordFailure = message
          // If the piece already closed before this ran, pieceClosed will not
          // come again to trigger the restart — start it here.
          if (cleanRecorder.currentPath() == null && !camera.isRecording) {
            restartAfterRecordingFailure = false
            restartRecording(25)
          }
        } else {
          onRecord(mapOf("state" to "failed", "path" to "", "at" to System.currentTimeMillis().toDouble(), "message" to message))
        }
      }
    }
    // A file's own sound (ad video, replay) reaches the stream through the mic path — see FileAudioFeed.
    camera.setCustomAudioEffect(fileAudio.effect)
    glView.holder.addCallback(this)
    // Every gesture on the picture is handled here, natively, so nothing waits on
    // a round trip through the app: two fingers pinch-zoom (straight into the
    // camera on every move event — no easing, no throttle), a vertical drag that
    // starts on the right side of the picture slides the exposure (MX Player
    // style), and a plain tap focuses. The app only draws the feedback (the
    // focus ring, the exposure indicator) from the events these dispatch.
    glView.setOnTouchListener { _, e -> onPictureTouch(e) }
  }

  // ---- picture gestures ----------------------------------------------------------------------

  private var touchStartX = 0f
  private var touchStartY = 0f
  private var touchStartAt = 0L
  private var touchStartExposure = 0
  /** True once the current gesture became a pinch, so its last finger lifting is not read as a tap. */
  private var pinched = false
  /** True while a right-side vertical drag is sliding the exposure. */
  private var slideActive = false

  private fun onPictureTouch(e: android.view.MotionEvent): Boolean {
    when (e.actionMasked) {
      android.view.MotionEvent.ACTION_DOWN -> {
        touchStartX = e.x
        touchStartY = e.y
        touchStartAt = android.os.SystemClock.uptimeMillis()
        touchStartExposure = exposureCompensation
        pinched = false
      }
      android.view.MotionEvent.ACTION_POINTER_DOWN -> {
        // A second finger means a pinch, never an exposure slide.
        pinched = true
        endSlide()
        pinchZoom(e)
      }
      android.view.MotionEvent.ACTION_MOVE -> {
        if (e.pointerCount > 1) {
          pinched = true
          pinchZoom(e)
        } else if (slideActive) {
          slideExposureTo(e.y)
        } else if (isSlideStart(e)) {
          slideActive = true
          slideExposureTo(e.y)
        }
      }
      android.view.MotionEvent.ACTION_UP -> {
        if (slideActive) {
          endSlide()
        } else if (!pinched && e.pointerCount == 1 &&
          android.os.SystemClock.uptimeMillis() - touchStartAt < TAP_MAX_MS &&
          kotlin.math.hypot(e.x - touchStartX, e.y - touchStartY) < TAP_SLOP_PX
        ) {
          // A plain tap: focus there, and tell the app where to draw the ring.
          if (glView.width > 0 && glView.height > 0) {
            val nx = (e.x / glView.width).coerceIn(0f, 1f)
            val ny = (e.y / glView.height).coerceIn(0f, 1f)
            focusAtPoint(nx, ny)
            onFocusTap(mapOf("x" to nx.toDouble(), "y" to ny.toDouble()))
          }
        }
        slideActive = false
      }
      android.view.MotionEvent.ACTION_CANCEL -> endSlide()
    }
    return true
  }

  /** Pinch zoom, applied to the camera on the gesture event itself — zero added lag. */
  private fun pinchZoom(e: android.view.MotionEvent) {
    try {
      camera.setZoom(e)
      reportZoom()
    } catch (_: Exception) {
      // camera not ready yet
    }
  }

  /**
   * A one-finger drag becomes the exposure slide when it starts on the right
   * side of the picture and moves mostly up or down. (The rails with the buttons
   * are separate views over the bands beside the picture, so a drag that starts
   * on a button never reaches this view at all.)
   */
  private fun isSlideStart(e: android.view.MotionEvent): Boolean {
    if (glView.width <= 0 || glView.height <= 0) return false
    val dx = e.x - touchStartX
    val dy = e.y - touchStartY
    return touchStartX > glView.width * SLIDE_ZONE_START &&
      kotlin.math.abs(dy) > SLIDE_SLOP_PX &&
      kotlin.math.abs(dy) > kotlin.math.abs(dx) * 1.2f
  }

  /** The slide's position → an exposure step: a full-height drag spans the camera's whole range. */
  private fun slideExposureTo(y: Float) {
    if (!camera.isOnPreview || glView.height <= 0) return
    val min = camera.minExposure
    val max = camera.maxExposure
    if (min >= max) return
    val steps = ((touchStartY - y) / glView.height * (max - min)).toInt()
    val next = (touchStartExposure + steps).coerceIn(min, max)
    if (next != exposureCompensation) setExposureCompensation(next)
    else if (slideActive) applyExposure() // keep the indicator's "sliding" flag fresh
  }

  private fun endSlide() {
    if (!slideActive) return
    slideActive = false
    // One last report with sliding=false, so the app fades the indicator out.
    applyExposure()
  }

  private fun reportZoom() {
    try {
      onZoom(mapOf("zoom" to camera.zoom.toDouble(), "max" to camera.zoomRange.upper.toDouble()))
    } catch (_: Exception) {
    }
  }

  private fun checker(index: Int) = object : ConnectChecker {
    override fun onConnectionStarted(url: String) = emit("connecting", index, null)
    override fun onConnectionSuccess() = emit("live", index, null)
    override fun onConnectionFailed(reason: String) {
      // Weak signal on the ground is normal: keep retrying while the scorer wants to be live.
      val client = camera.getStreamClient(MultiType.RTMP, index)
      if (wantLive && client.reTry(3000, reason)) emit("retrying", index, reason)
      else emit("failed", index, reason)
    }
    override fun onDisconnect() = emit("stopped", index, null)
    override fun onAuthError() = emit("failed", index, "Stream key ghalat hai")
    override fun onAuthSuccess() {}
  }

  private fun emit(state: String, index: Int, message: String?) {
    main.post {
      if (released) return@post
      if (wantLive) {
        when (state) {
          "live" -> {
            val wasOffline = connected.none { it }
            connected[index] = true
            connectedOnce = true
            if (wasOffline && showConnectionBreak) {
              main.removeCallbacks(endConnectionBreak)
              main.postDelayed(endConnectionBreak, 3000)
            }
          }
          "retrying", "stopped", "failed" -> {
            connected[index] = false
            if (connectedOnce && connected.none { it }) {
              main.removeCallbacks(endConnectionBreak)
              setConnectionBreak(true)
            }
          }
        }
      }
      onStatus(mapOf("state" to state, "destination" to destinations[index], "message" to message))
    }
  }

  // ---- props -------------------------------------------------------------------------------

  fun setUrls(list: List<String>) {
    urls = listOf(list.getOrElse(0) { "" }.trim(), list.getOrElse(1) { "" }.trim())
  }

  fun setStreaming(on: Boolean) {
    if (released) return
    if (on == wantLive) return
    wantLive = on
    main.removeCallbacks(endConnectionBreak)
    if (on) {
      connectedOnce = false
      connected.fill(false)
      setConnectionBreak(resumeBreak)
      startLive()
    } else {
      if (!resumeBreak) setConnectionBreak(false)
      stopLive()
    }
  }

  fun setResumeBreak(on: Boolean) {
    if (resumeBreak == on) return
    resumeBreak = on
    if (!on || connected.none { it }) setConnectionBreak(on)
  }

  private fun setConnectionBreak(on: Boolean) {
    if (showConnectionBreak == on) return
    showConnectionBreak = on
    if (on && adVideoFilter != null) endAdVideo()
    repaint()
  }

  private var quality = 1080
  private var size = Pair(1280, 720)
  private var frameUpright = false

  /** 1080 or 720. Takes effect now if the camera is only previewing, else at the next start. */
  fun setQuality(value: Int) {
    if (value == quality) return
    quality = value
    restartPreview()
  }

  /** The scoreboard size factor (item 85): 1 = Normal. Applied to the
   *  fallback painter's own bar; the app-drawn overlay image already
   *  carries the factor inside it, so this only matters on the frames the
   *  painter draws itself. Clamped to the app's own choice range. */
  private var barScale = 1f

  fun setBarScale(value: Float) {
    val next = value.coerceIn(0.5f, 1.5f)
    if (next == barScale) return
    barScale = next
    for (p in painters) p.barScale = next
    repaint()
  }

  private var fps = 30

  /** The frame rate prepare() actually achieved — the asked rate, or the fallback
   *  rung that worked. The recording is configured with this, never with the
   *  asked rate: on a phone that fell back to 30, a recording encoder started
   *  at 60 would fail (or mislabel its frames) and the recording would be lost. */
  private var preparedFps = 30

  /** 30 or 60 frames per second (the app's Settings choice). Same rule as quality:
   * applies now while only previewing, else at the next start. If the phone cannot
   * sustain 60 at the chosen size, prepare() falls back to 30 rather than failing. */
  fun setFps(value: Int) {
    val next = if (value == 60) 60 else 30
    if (next == fps) return
    fps = next
    restartPreview()
  }

  private var screenWay = ""

  /**
   * "portrait" or "landscape": the app sends it after the screen has turned, so the stream (and the
   * scoreboard) is prepared again the right way round and fills the screen.
   */
  fun setScreenWay(value: String) {
    if (value == screenWay) return
    val first = screenWay.isEmpty()
    screenWay = value
    if (!first) restartPreview()
  }

  private var micOn = true

  /** Phone microphone into the stream, or silence. */
  fun setMic(on: Boolean) {
    micOn = on
    applyMic()
  }

  private fun applyMic() {
    try {
      // The file-audio feed rides the mic path: its effect only runs while the mic is live,
      // so an ad or replay with sound keeps the mic un-muted, and the scorer's choice is
      // restored when it ends. The mic's own samples are replaced, never mixed in.
      if (micOn || fileAudio.isActive) camera.enableAudio() else camera.disableAudio()
    } catch (_: Exception) {
      // Audio not prepared yet; applied again once it is.
    }
  }

  /** Prepares again with the current size and way round; only while not streaming. */
  private fun restartPreview() {
    if (camera.isStreaming) return
    val was = camera.isOnPreview
    if (was) camera.stopPreview()
    prepared = false
    if (was && surfaceReady) startPreview()
  }

  fun setFacing(value: String) {
    val next = if (value == "front") CameraHelper.Facing.FRONT else CameraHelper.Facing.BACK
    if (next == facing) return
    facing = next
    if (camera.isOnPreview) {
      try {
        camera.switchCamera()
        applyCameraControls()
        reportZoom()
      } catch (e: Exception) {
        emit("failed", 0, "Camera did not switch: ${e.message}")
      }
    }
  }

  fun setOverlay(json: String?) {
    model = try {
      if (json.isNullOrBlank()) null else JSONObject(json)
    } catch (_: Exception) {
      null
    }
    resolveTeamLogos()
    // A new bowler (by player id, the name as fallback) starts the painter's highlight.
    // The first overlay a view ever gets just sets the baseline — nothing changed yet.
    val key = model?.optJSONObject("bowler")?.let { it.optString("id").ifEmpty { it.optString("name") } }
    if (!bowlerSeen) {
      bowlerSeen = true
      lastBowlerKey = key
    } else if (key != lastBowlerKey) {
      lastBowlerKey = key
      bowlerChangedAt = System.currentTimeMillis()
    }
    // A genuinely new ball (the count only ever grows, and only forward) can start
    // the flip and the lane runs the model flags on it. The first overlay a view
    // gets just sets the baseline, like the bowler above.
    val count = model?.optInt("deliveries", -1) ?: -1
    if (count >= 0) {
      if (lastDeliveries >= 0 && count > lastDeliveries) {
        val now = System.currentTimeMillis()
        if (model?.isNull("event") == false) flipStartedAt = now
        val ms = model?.optJSONObject("milestone")
        val dk = model?.optJSONObject("duck")
        if (ms != null) {
          laneKind = "truck"
          laneMain = ms.optInt("runs").toString()
          laneName = ms.optString("name")
          laneStartedAt = now
          laneHornFired = false
        } else if (dk != null) {
          laneKind = "duck"
          laneMain = "0"
          laneName = dk.optString("name")
          laneStartedAt = now
        }
      }
      lastDeliveries = count
    }
    repaint()
    armOverlayTicker()
  }

  /** Repaints on a timer while anything on the overlay moves by itself: the bowler
   * highlight (fast, until it settles) and the rotating facts (a frame a second is
   * plenty — the painter picks the window from the wall clock). Stops on its own
   * when neither is live, and whenever the overlay goes away. */
  private fun tickOverlay() {
    val m = model ?: return
    val now = System.currentTimeMillis()
    val bowlerLive = bowlerChangedAt > 0 && now - bowlerChangedAt < 800
    val flipping = flipStartedAt > 0 && now - flipStartedAt < 2400
    val laneMs = if (laneKind == "truck") TRUCK_LANE_MS else 3000L
    val laning = laneKind != null && now - laneStartedAt < laneMs
    // The truck honks as it parks on the board: the bundled horn clip goes into the
    // stream through the same file-audio feed an ad's sound uses (the phone speaker
    // stays silent), and the feed hands the mic back when the clip plays out. If an
    // ad or replay already owns the feed at that moment, the honk is skipped — the
    // truck never talks over them.
    if (laneKind == "truck" && !laneHornFired && now - laneStartedAt >= TRUCK_HORN_AT_MS) {
      laneHornFired = true
      playStreamClip("horn.wav")
    }
    val rotating = (m.optJSONArray("facts")?.length() ?: 0) > 1
    if (!bowlerLive && !flipping && !laning && !rotating) {
      // One last frame as the ticker stops: if a flip or a lane run just
      // ended, this is the frame that hands the bar back to the app's own
      // picture (repaint() draws the painter's bar only while a moment runs).
      repaint()
      return
    }
    repaint()
    main.postDelayed(overlayTicker, if (flipping || laning) 50 else if (bowlerLive) 100 else 1000)
  }

  private fun armOverlayTicker() {
    main.removeCallbacks(overlayTicker)
    main.postDelayed(overlayTicker, 100)
  }

  fun setOverlayImage(uri: String?) {
    loadImage("overlay", {
      if (uri.isNullOrBlank()) null else android.graphics.BitmapFactory.decodeFile(uri.removePrefix("file://"))
    }) { overlayBitmap = it }
  }

  private val imageThread = android.os.HandlerThread("studio-images").apply { start() }
  private val imageWorker = Handler(imageThread.looper)
  private val imageJobs = HashMap<String, Runnable>()
  private val imageVersions = HashMap<String, Int>()

  /** Coalesce each image slot so slow storage cannot queue every score update. */
  private fun loadImage(key: String, decode: () -> android.graphics.Bitmap?, apply: (android.graphics.Bitmap?) -> Unit) {
    if (released) return
    val version = (imageVersions[key] ?: 0) + 1
    imageVersions[key] = version
    imageJobs.remove(key)?.let { imageWorker.removeCallbacks(it) }
    val job = Runnable {
      val bitmap = try { decode() } catch (_: Exception) { null }
      main.post {
        if (released || imageVersions[key] != version) {
          bitmap?.recycle()
        } else {
          imageJobs.remove(key)
          apply(bitmap)
          repaint()
        }
      }
    }
    imageJobs[key] = job
    imageWorker.post(job)
  }

  /** Graphic show/hide whooshes on or off (the host's Broadcast Controls choice). */
  fun setGraphicSounds(on: Boolean) {
    graphicSoundsOn = on
  }

  /**
   * The manual graphic now on the stream ("" = none). A change is the graphic's
   * real entrance or exit — the same state change that puts its picture on the
   * stream or takes it off, however it was asked for (the camera screen's own
   * graphics sheet, the scorer's controls, the 10-second auto-hide) — so it gets
   * the broadcast whoosh: in as a graphic arrives, out as it leaves. A re-send
   * of the value already on air changes nothing and stays silent.
   */
  fun setGraphic(name: String) {
    if (name == graphicOnAir) return
    val arriving = name.isNotEmpty()
    graphicOnAir = name
    if (!graphicSoundsOn) return
    playStreamClip(if (arriving) "whoosh-in.wav" else "whoosh-out.wav")
  }

  /**
   * A bundled one-shot clip into the stream through the file-audio feed — the
   * horn's path, shared with the graphic whooshes. The feed hands the mic back
   * when the clip plays out; if an ad or replay already owns the feed, the clip
   * is skipped — a one-shot sound never talks over them.
   */
  private fun playStreamClip(asset: String) {
    if (fileAudio.isActive) return
    val started = try {
      fileAudio.startAsset(context.assets, asset, onEnded = {
        main.post {
          if (!released) applyMic()
        }
      }, onFailed = { main.post { if (!released) applyMic() } })
    } catch (e: Exception) {
      false
    }
    if (started) applyMic()
  }

  // The two sides' logos, resolved from the score model for the frames this view
  // paints itself (the in-bar flip, the truck/duck lane, the fallback bar). The
  // model carries only the stored logo VALUE — a gallery file, a content:// URI,
  // a data: URI, or a `default:<key>` marker for a bundled logo — and the painter
  // can only decode plain files, so during a flip the badges fell back to
  // initials for every other kind (FAISAL's photo: "SW"/"LC" discs mid-SIX).
  // Resolved here, once per value — this view has the context the painter
  // lacks — and handed to the painter like the sponsor bug. Never a fetch: a
  // value this phone cannot read locally simply stays initials.
  private var teamLogoBitmap: android.graphics.Bitmap? = null
  private var opponentLogoBitmap: android.graphics.Bitmap? = null
  private var teamLogoValue: String? = null
  private var opponentLogoValue: String? = null

  private fun resolveTeamLogos() {
    val team = model?.optJSONObject("team")?.optString("logo")?.takeIf { it.isNotBlank() && it != "null" }
    val opponent = model?.optString("opponentLogo")?.takeIf { it.isNotBlank() && it != "null" }
    if (team != teamLogoValue) {
      teamLogoValue = team
      loadImage("team", { decodeTeamLogo(team) }) { teamLogoBitmap = it }
    }
    if (opponent != opponentLogoValue) {
      opponentLogoValue = opponent
      loadImage("opponent", { decodeTeamLogo(opponent) }) { opponentLogoBitmap = it }
    }
  }

  /** Any stored logo value → a bitmap, or null (the painter draws initials instead). */
  private fun decodeTeamLogo(value: String?): android.graphics.Bitmap? {
    if (value.isNullOrBlank()) return null
    return try {
      when {
        // A built-in logo: the same twelve PNGs the app bundles, carried in this
        // module's assets (modules/live-studio/android/src/main/assets/logos —
        // keep them in step with src/team/defaultLogos.ts).
        value.startsWith("default:") ->
          context.assets.open("logos/logo-default-${value.removePrefix("default:")}.png").use { android.graphics.BitmapFactory.decodeStream(it) }
        value.startsWith("content://") ->
          context.contentResolver.openInputStream(android.net.Uri.parse(value))?.use { android.graphics.BitmapFactory.decodeStream(it) }
        value.startsWith("data:image/") -> {
          val bytes = android.util.Base64.decode(value.substringAfter(",", ""), android.util.Base64.DEFAULT)
          android.graphics.BitmapFactory.decodeByteArray(bytes, 0, bytes.size)
        }
        value.startsWith("file://") -> android.graphics.BitmapFactory.decodeFile(value.removePrefix("file://"))
        else -> null
      }
    } catch (_: Exception) {
      null
    }
  }

  /** The persistent corner sponsor logo, for the frames this painter draws itself. */
  private var bugBitmap: android.graphics.Bitmap? = null
  private var bugCorner: String = "tr"

  /**
   * JSON {uri, corner} of the sponsor logo bug, or blank for none. Only the
   * native-painted frames need it: when the app-drawn overlay picture is in
   * use, the bug already rides inside that picture.
   */
  fun setSponsorBug(json: String?) {
    val parsed = try {
      if (json.isNullOrBlank()) null else JSONObject(json)
    } catch (_: Exception) {
      null
    }
    bugCorner = if (parsed?.optString("corner") == "tl") "tl" else "tr"
    val uri = parsed?.optString("uri")?.takeIf { it.isNotBlank() }
    loadImage("sponsor", {
      if (uri == null) null else android.graphics.BitmapFactory.decodeFile(uri.removePrefix("file://"))
    }) { bugBitmap = it }
  }

  private fun runStinger(label: String, sub: String, colour: String, accent: String, atCover: () -> Unit, atEnd: () -> Unit = {}) {
    stingerAnim?.cancel()
    var covered = false
    stingerAnim = ValueAnimator.ofFloat(0f, 1f).apply {
      duration = 1100
      interpolator = LinearInterpolator()
      addUpdateListener {
        val v = it.animatedValue as Float
        stinger = Stinger(label, sub, colour, accent, v)
        if (!covered && v >= 0.45f) {
          covered = true
          atCover()
        }
        repaint()
      }
      addListener(object : android.animation.AnimatorListenerAdapter() {
        override fun onAnimationEnd(animation: android.animation.Animator) {
          stinger = null
          repaint()
          atEnd()
        }
      })
      start()
    }
  }

  /** A SIX / FOUR / WICKET animation, in or out; calls back once when the screen is covered. */
  private fun runMoment(kind: String, out: Boolean, colourHex: String = replayColour, sub: String = replaySub, atCover: () -> Unit) {
    momentAnim?.cancel()
    val timing = MomentTiming.of(kind)
    val dur = timing[if (out) 2 else 0] * MomentTiming.SLOW
    val cover = timing[if (out) 3 else 1] * MomentTiming.SLOW
    val colour = try {
      android.graphics.Color.parseColor(colourHex)
    } catch (_: Exception) {
      when (kind) {
        "six" -> android.graphics.Color.rgb(106, 31, 176)
        "four" -> android.graphics.Color.rgb(13, 91, 181)
        else -> android.graphics.Color.rgb(176, 13, 35)
      }
    }
    var covered = false
    momentAnim = ValueAnimator.ofFloat(0f, dur).apply {
      duration = (dur * 1000).toLong()
      interpolator = LinearInterpolator()
      addUpdateListener {
        val v = it.animatedValue as Float
        moment = MomentFrame(kind, out, v / MomentTiming.SLOW, colour, if (out) "" else sub)
        if (!covered && v >= cover) {
          covered = true
          atCover()
        }
        repaint()
      }
      addListener(object : android.animation.AnimatorListenerAdapter() {
        override fun onAnimationEnd(animation: android.animation.Animator) {
          moment = null
          repaint()
          if (!covered) {
            covered = true
            atCover()
          }
        }
      })
      start()
    }
  }

  fun setCelebration(json: String?) {
    // Full-screen moments no longer play on the live (FAISAL, 2026-12-07): a FOUR /
    // SIX / WICKET flips the scoreboard's own zone and the truck / duck ride the
    // lane above it — both driven from the overlay model in setOverlay — and the
    // full-screen card now opens the replay instead (play() runs it there). The
    // prop is still accepted (the app sends an empty string); anything that does
    // arrive is recorded and deliberately not played, so an older app version
    // cannot resurrect the live sweep.
    val c = try {
      if (json.isNullOrBlank()) null else JSONObject(json)
    } catch (_: Exception) {
      null
    } ?: return
    val id = c.optString("id")
    if (id.isBlank() || id == lastCelebrationId) return
    lastCelebrationId = id
  }

  // ---- drawing -------------------------------------------------------------------------------

  /** Double-buffered: paint the hidden bitmap, hand it to the GL thread, swap. */
  private fun repaint() {
    val back = painters[1 - front]
    val now = System.currentTimeMillis()
    val bowlerT = if (bowlerChangedAt > 0) {
      val t = (now - bowlerChangedAt) / 700f
      if (t < 1f) t else -1f
    } else {
      -1f
    }
    val flipT = if (flipStartedAt > 0) {
      val t = (now - flipStartedAt) / 2400f
      if (t < 1f) t else -1f
    } else {
      -1f
    }
    val lane = laneKind?.let { kind ->
      val dur = if (kind == "truck") TRUCK_LANE_MS.toFloat() else 3000f
      val t = (now - laneStartedAt) / dur
      if (t < 1f) LaneFrame(kind, laneMain, laneName, t) else null
    }
    // While a moment runs (the in-bar flip, the truck, the duck), the painter
    // draws its OWN bar and drops the app's picture: the picture is a still —
    // OverlayCapture renders its bar `still`, so the flip and the lane can
    // never be inside it — while the painter mirrors the same designs with
    // the flip and the lane drawn frame by frame. The moment the window ends,
    // the ticker's last repaint hands the bar back to the app's picture.
    // A graphic on air, a sponsor ad or a replay owns the frame instead: a
    // moment never covers them (the graphic's picture IS the frame then).
    val momentLive = (flipT >= 0f || lane != null) &&
      graphicOnAir.isEmpty() && adVideoFilter == null && replayPlayer == null && !replayBusy
    back.paint(model, celebration, if (momentLive) null else overlayBitmap, stinger, moment, showConnectionBreak, bowlerT, flipT, lane, bugBitmap, bugCorner, teamLogoBitmap, opponentLogoBitmap)
    overlayFilter.setImage(back.bitmap)
    front = 1 - front
  }

  // ---- camera / stream lifecycle ---------------------------------------------------------------

  private fun prepare(): Boolean {
    if (released) return false
    return try {
      prepareInternal()
    } catch (e: Exception) {
      prepared = false
      emit("failed", 0, "Camera preparation failed: ${e.message}")
      false
    }
  }

  private fun prepareInternal(): Boolean {
    if (prepared) return true
    val rotation = CameraHelper.getCameraOrientation(context)
    val upright = rotation == 90 || rotation == 270
    frameUpright = upright
    // Full HD when asked and the phone's encoder takes it; otherwise HD.
    var hd = quality >= 1080
    // Frame rate: try what was asked first. A phone whose camera or encoder
    // cannot sustain 60 fps at this size falls back to 30 at the SAME size
    // instead of failing to start — the stream matters more than the frame
    // rate — and only then to the smaller size, as before.
    var rate = fps
    var video = prepareVideo(hd, rate, rotation)
    if (!video && rate != 30) {
      rate = 30
      video = prepareVideo(hd, rate, rotation)
    }
    if (!video && hd) {
      hd = false
      rate = 30
      video = prepareVideo(false, rate, rotation)
    }
    preparedFps = rate
    size = if (hd) Pair(1920, 1080) else Pair(1280, 720)
    val k = if (hd) 1.5f else 1f
    painters = if (upright) arrayOf(ScorePainter(720, 1280, k), ScorePainter(720, 1280, k)) else arrayOf(ScorePainter(1280, 720, k), ScorePainter(1280, 720, k))
    for (p in painters) p.barScale = barScale
    prepared = video && camera.prepareAudio(128 * 1024, 44100, true)
    if (prepared) applyMic()
    // New painters start blank: draw the scoreboard into them again.
    if (prepared && camera.isOnPreview) repaint()
    if (!prepared) emit("failed", 0, "This phone could not start the video encoder")
    return prepared
  }

  /** One rung of prepare()'s ladder: the encoder at this size and frame rate, or false. */
  private fun prepareVideo(hd: Boolean, rate: Int, rotation: Int): Boolean = try {
    if (hd) camera.prepareVideo(1920, 1080, rate, 4_500_000, rotation)
    else camera.prepareVideo(1280, 720, rate, 2_500_000, rotation)
  } catch (_: Exception) { false }

  private fun startPreview() {
    if (released) return
    if (!surfaceReady || camera.isOnPreview) return
    if (!prepare()) return
    try {
      camera.startPreview(facing, size.first, size.second, CameraHelper.getCameraOrientation(context))
      applyCameraControls()
      attachOverlay()
      reportZoom()
      emit("preview", 0, null)
      if (recordOnly || wantLive) startRecording()
    } catch (e: Exception) {
      emit("failed", 0, "Camera did not open: ${e.message}")
    }
  }

  /**
   * Puts the grade filters and score overlay on whatever the camera is drawing into now.
   * Chain order (first drawn = bottom): the recording tap, the second camera's
   * feed, the five grade filters (brightness, exposure, contrast, saturation,
   * temperature), the replay, a sponsor ad (matte, then video), and the scoreboard
   * last — on top, ungraded. The tap sits under everything so its input is always
   * the main camera's own picture (see CleanTapFilter); the feed sits under the
   * grades so both angles get the same look; a replay sits above them because it
   * is a recording of the already-graded stream.
   */
  private fun attachOverlay() {
    brightnessFilter = BrightnessFilterRender().apply { setBrightness(brightnessOffset) }
    exposureFilter = ExposureFilterRender().apply { setExposure(gradeExposure) }
    contrastFilter = ContrastFilterRender().apply { setContrast(gradeContrast) }
    saturationFilter = GradeSaturationFilter().apply { setSaturation(gradeSaturation) }
    temperatureFilter = TemperatureFilterRender().apply { setTemperature(gradeTemperature) }
    overlayFilter = ImageObjectFilterRender()
    val tap = CleanTapFilter()
    tap.recorder = cleanRecorder
    tap.gradeFilters = listOf(brightnessFilter, exposureFilter, contrastFilter, saturationFilter, temperatureFilter)
    tap.portraitFrame = frameUpright
    tapFilter = tap
    // setFilter replaces every filter: re-attaching after a restart, a turn of the screen or a
    // screen-off/on used to add a second scoreboard (the old filter kept its old picture).
    val gl = camera.getGlInterface()
    gl.setFilter(tap)
    gl.addFilter(brightnessFilter)
    gl.addFilter(exposureFilter)
    gl.addFilter(contrastFilter)
    gl.addFilter(saturationFilter)
    gl.addFilter(temperatureFilter)
    gl.addFilter(overlayFilter)
    adVideoFilter?.let { attachAdFilters(it, GRADE_FILTERS + 1) }
    replayFilter?.let { gl.addFilter(GRADE_FILTERS + 1, it) }
    feedFilter?.let {
      gl.addFilter(1, it)
      it.alpha = if (feedAngle == 2 && feedConnected) 1f else 0f
    }
    overlayFilter.setScale(100f, 100f)
    overlayFilter.setPosition(0f, 0f)
    repaint()
  }

  private fun startLive() {
    if (released || !surfaceReady) return
    if (!camera.isOnPreview) startPreview()
    if (!camera.isOnPreview) return
    if (!prepare()) return
    val targets = urls.withIndex().filter { it.value.isNotBlank() }
    if (targets.isEmpty()) {
      wantLive = false
      emit("failed", 0, "Add a stream key for YouTube or Facebook in Settings first")
      return
    }
    try {
    LiveService.start(context)
    for ((i, url) in targets) {
      camera.getStreamClient(MultiType.RTMP, i).setReTries(1000)
      camera.startStream(MultiType.RTMP, i, url)
    }
    startRecording()
    } catch (e: Exception) {
      wantLive = false
      stopLive()
      emit("failed", 0, "Live could not start: ${e.message}")
    }
  }

  private fun stopLive() {
    if (!recordOnly) stopRecording()
    for (i in 0..1) {
      try {
        camera.stopStream(MultiType.RTMP, i)
      } catch (_: Exception) {
      }
      connected[i] = false
    }
    try { LiveService.stop(context) } catch (_: Exception) {}
  }

  override fun surfaceCreated(holder: SurfaceHolder) {}

  override fun surfaceChanged(holder: SurfaceHolder, format: Int, width: Int, height: Int) {
    if (released) return
    surfaceReady = true
    if (camera.isStreaming) {
      // Screen back on while live: show the picture again without touching the stream.
      try {
        camera.replaceView(glView)
        attachOverlay()
      } catch (e: Exception) {
        emit("failed", 0, "Preview did not come back: ${e.message}")
      }
      // Back from the background (e.g. a quick trip to the YouTube app): if
      // the recording died while away, get a fresh piece going instead of
      // leaving the rest of the match unrecorded.
      if (recordOn && wantLive && replaySeconds == 0 && !camera.isRecording) {
        restartRecording(25)
      }
      return
    }
    startPreview()
    // Back on screen while the live was meant to be on (it dropped in the background): carry on
    // to the same addresses, so YouTube / Facebook keep the same live instead of a new one.
    if (wantLive && !camera.isStreaming) startLive()
  }

  override fun surfaceDestroyed(holder: SurfaceHolder) {
    surfaceReady = false
    if (wantLive && camera.isStreaming) {
      // Screen off or app in the background while live: keep streaming off-screen.
      try {
        camera.replaceView(context)
        attachOverlay()
        return
      } catch (_: Exception) {
        // Could not move off-screen; fall through and stop cleanly.
      }
    }
    if (camera.isStreaming) stopLive()
    // Instant replay records while the camera is open: close that recording first, or the
    // camera could not be opened again on return (black screen). It starts again with the preview.
    stopRecording()
    try { if (camera.isOnPreview) camera.stopPreview() } catch (e: Exception) {
      emit("failed", 0, "Camera preview could not stop: ${e.message}")
    }
    prepared = false
  }

  fun release() {
    if (released) return
    released = true
    surfaceReady = false
    imageWorker.removeCallbacksAndMessages(null)
    imageJobs.clear()
    imageThread.quitSafely()
    replayGeneration++
    animator?.cancel()
    momentAnim?.cancel()
    stingerAnim?.cancel()
    try { endReplay() } catch (_: Exception) {}
    try { endAdVideo(notify = false) } catch (_: Exception) {}
    fileAudio.stop()
    stopFeedReceiver()
    wantLive = false
    main.removeCallbacks(endConnectionBreak)
    main.removeCallbacks(overlayTicker)
    stopLive()
    // The view is going away: stop the recording outright. stopLive() above only stops it
    // when record-only is off, so with recording on (the default) the recorder used to keep
    // running with no view — its piece never closed, so the last moments could never be cut
    // into highlights. stopRecording() is a no-op when nothing is recording.
    stopRecording()
    try { if (camera.isOnPreview) camera.stopPreview() } catch (_: Exception) {}
    prepared = false
  }

  companion object {
    /** How many filters grade the camera picture (brightness … temperature), in chain order. */
    const val GRADE_FILTERS = 5
    /** The exposure slide starts in the right-hand part of the picture (fraction of its width). */
    const val SLIDE_ZONE_START = 0.62f
    /** A drag must move this far (px) before it counts as the exposure slide. */
    const val SLIDE_SLOP_PX = 24f
    /** A tap is a press shorter than this (ms) that barely moves (px). */
    const val TAP_MAX_MS = 350L
    const val TAP_SLOP_PX = 24f
    /** The truck's full journey: roll in, park on the board, honk, roll off. Matches
     * the RN lane's timeline (LaneAnimations' TRUCK_MS) so both pictures agree. */
    const val TRUCK_LANE_MS = 5200L
    /** When the parked truck honks: the moment its roll-in ends (0.34 of the journey). */
    const val TRUCK_HORN_AT_MS = 1768L
  }
}

