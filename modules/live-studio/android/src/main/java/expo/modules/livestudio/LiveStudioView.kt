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
import android.view.Choreographer
import android.view.Surface
import android.view.SurfaceHolder
import android.view.animation.LinearInterpolator
import com.pedro.common.ConnectChecker
import com.pedro.encoder.input.gl.render.filters.`object`.ImageObjectFilterRender
import com.pedro.encoder.input.gl.render.filters.`object`.SurfaceFilterRender
import com.pedro.encoder.input.video.CameraHelper
import com.pedro.library.base.recording.RecordController
import com.pedro.library.multiple.MultiCamera2
import com.pedro.library.multiple.MultiType
import com.pedro.library.view.OpenGlView
import org.json.JSONObject

/**
 * Camera preview + one encoder + two RTMP connections (YouTube, Facebook), with the scoreboard
 * burned into the picture. Controlled entirely by props from JS:
 *   urls       – [youtubeUrl, facebookUrl]; an empty entry is skipped
 *   streaming  – true to go live, false to stop
 *   facing     – "back" | "front"
 *   zoomLevels – JSON {back, front}: remembered pinch zoom per camera, restored
 *                whenever a camera (re)opens (Pedro resets zoom to 1× on close)
 *   overlay    – JSON of the app's score model
 *   celebration– legacy prop, accepted and ignored: moments flip the scoreboard's own
 *                zone now (driven by the overlay model), never a full-screen sweep
 * and reports back through onStatus.
 */
internal class LiveSession(private val context: Context) : SurfaceHolder.Callback {
  var events: ((String, Map<String, Any?>) -> Unit)? = null
  // Look up the current sink at delivery time. A late event must not
  // hold a reference to the previous React Activity.
  private fun dispatcher(name: String): (Map<String, Any?>) -> Unit = { data ->
    events?.invoke(name, data)
  }

  var detached = false
    private set

  fun canDetach(): Boolean = !released && wantLive && try { camera.isStreaming } catch (_: Exception) { false }

  fun detach() {
    detached = true
    events = null
    // Removing the surface invokes the same offscreen GL handoff as Home.
    // Never leave the Activity tree reachable through the preview.
    (glView.parent as? android.view.ViewGroup)?.removeView(glView)
  }

  fun connectionLabel(): String = destinations.indices
    .filter { urls.getOrNull(it)?.isNotBlank() == true }
    .joinToString("   ") { destinations[it] + if (connected[it]) " connected" else " offline" }


  private val onStatus = dispatcher("onStatus")
  private val onZoom = dispatcher("onZoom")
  private val onExposure = dispatcher("onExposure")
  private val onFocusTap = dispatcher("onFocusTap")
  private val onRecord = dispatcher("onRecord")

  private val onReplay = dispatcher("onReplay")
  private val onFeed = dispatcher("onFeed")
  private val onLens = dispatcher("onLens")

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
  /**
   * Every finished piece this screen recorded, oldest first (path, start, end
   * on the wall clock). A replay window is cut across as many of these as it
   * spans: keeping only the last two truncated the run-up whenever pieces
   * were short (frequent replay taps, failure restarts) and made a moment
   * older than the previous piece unreachable, so its label played over the
   * latest action instead. Metadata only — the files are the match's
   * recordings either way — capped so a marathon match cannot grow it without
   * bound; the cap is far beyond any replay window.
   */
  @Volatile private var recordingProblem: String? = null
  private fun unavailable(): String = recordingProblem ?: pendingRecordFailure
    ?: if (cleanRecorder.currentPath() == null) "Recording has not started. Check camera preview and Instant replay."
       else "Recording started but has no finished video samples yet."
  private val pieceHistory = ArrayList<Triple<String, Long, Long>>()
  private var replaySeconds = 0
  private var replayGeneration = 0
  private var restartAfterReplayCancel = false
  private var restartAfterRecordingFailure = false
  /** A mid-piece recording failure being recovered by restarting a fresh piece.
   *  The app is only told (and warned) if the restart cannot get recording
   *  going again — a recovered hiccup must not flash a "recording failed"
   *  warning for a span that is, in fact, being recorded again. */
  private var pendingRecordFailure: String? = null
  /** Consecutive pieces that failed after recording only a short span.
   *  Recovery restarts each one and (by design) does not warn while a
   *  successor starts — but a piece that dies seconds in, over and over
   *  (dead lens, broken tap, dying storage), is not a recovered hiccup:
   *  every restart "started", every close was "recovering", and the
   *  scorer was never told the match was not being recorded. Three in a
   *  row warn honestly, once, while recovery keeps trying. */
  private var consecutiveShortRecordingFailures = 0
  private var replaySlow = true
  /** The latest replay ask that arrived while one was preparing/playing.
   *  It is shown as soon as the current one ends (FAISAL, 2026-12-14:
   *  replay every time, however many times) instead of being refused with
   *  "already preparing" or silently dropped while playing. Latest wins:
   *  ten taps during one replay queue one more showing, and tapping again
   *  during that one queues the next. */
  private var pendingReplayAsk: String? = null
  /** Bumped by every Hide/stop: a queued ask already taken by the drain
   *  (its start posted to main) must still die when Hide arrives before
   *  that post runs — pendingReplayAsk is already null by then, so
   *  clearing it alone let the hidden replay start anyway. */
  private var replayCancelEpoch = 0
  /** Player-stage retries for the current replay (fresh player/filter). */
  private var replayPlayAttempts = 0
  /** Whether the current replay already used its one re-cut after a play failure. */
  private var replayRecutDone = false
  /** Seconds of the current cut replay, so a play failure can re-cut it.
   *  Stamped with its generation on the main thread at the cut's call site:
   *  the cut thread used to write it, so a cut thread delayed past a Hide +
   *  fresh ask overwrote the new showing's seconds with the old moment's,
   *  and its re-cut then cut the wrong window. */
  @Volatile private var replayCutSeconds = 0
  @Volatile private var replayCutGeneration = -1

  private fun noteReplayCut(seconds: Int, generation: Int) {
    replayCutSeconds = seconds
    replayCutGeneration = generation
  }

  /** Every cut spawn through here: replayBusy (and usually the
   *  watchdog) is claimed before the spawn, so a thread-limit throw
   *  escaped pieceClosed/setReplayAsk/failReplay, skipped their tails
   *  and left the showing to die on its watchdog. Failing through
   *  failReplay spends the one re-cut retry, then ends plainly. */
  private fun spawnReplayCut(seconds: Int, generation: Int, endAt: Long) {
    try {
      Thread { cutAndPlay(seconds, generation, endAt) }.start()
    } catch (_: Exception) {
      failReplay("The replay could not be made.", generation)
    }
  }
  /** File-mode (break highlights reel): no recording piece to re-cut from. */
  private var replayFileMode = false
  /** The file the current replay is playing (or about to), for play retries. */
  private var replayCurrentPath: String? = null
  /** The piece whose closing a preparing replay is waiting on. */
  private var awaitingReplayPiece: String? = null
  /** True once the out-wipe has begun (completion or Hide with a player):
   *  a late prepared/error callback in that window must not start or
   *  retry a replay that is already leaving — Hide meant hide, and a
   *  finished replay must not restart itself. */
  private var replayEnding = false
  /** Start wall-clock of every piece started here, by path: a piece that
   *  closes late (after the next already started) still registers with its
   *  own start instead of being dropped by a recordPath mismatch. */
  private val pieceStarts = java.util.concurrent.ConcurrentHashMap<String, Long>()
  private var replayFilter: SurfaceFilterRender? = null
  private var replayPlayer: MediaPlayer? = null
  private var replaySurface: Surface? = null
  /** The texture the replay player is bound to: attachOverlay() re-chains
   *  the same filter on a new GL surface (screen back on, lens switch),
   *  surfaceReady fires again with a NEW texture, and a player left bound
   *  to the dead one plays the replay invisibly. */
  private var replayTexture: SurfaceTexture? = null
  /** True only while this replay owns the file-audio feed: teardown must
   *  not stop an ad's sound it never started. */
  private var replayAudioStarted = false
  private var replayTempPath: String? = null

  fun setRecord(on: Boolean) {
    recordOn = on
    if (!on) {
      stopRecordingAsync()
      // No piece/session is running to apply a deferred preview restart
      // later (its start failed, or it already closed): apply it now, or
      // the preview stays at the old quality/orientation indefinitely.
      // While a piece is closing this is a no-op and pieceClosed applies it.
      applyDeferredPreviewRestartIfIdle()
    } else if (recordOnly || wantLive) {
      // Turning recording back on mid-live/record-only must start a piece
      // now: nothing else would (no piece is closing, the preview and the
      // live are already up), so the rest of the match went unrecorded
      // while every screen said recording was on. restartRecording is a
      // no-op when a piece is already running, and retries through an
      // async stop still in flight via pieceClosed.
      restartRecording(15)
    }
  }

  /** The Record button: record without going live. */
  fun setRecordOnly(on: Boolean) {
    recordOnly = on
    if (on) {
      armThermalTicker()
      // Through the restart loop, not a bare startRecording on the prop
      // thread: encoder preparation can block for seconds (ANR), and a
      // transient not-ready (preview settling, previous piece's async
      // stop) is retried instead of silently leaving recording off.
      restartRecording(25)
    } else {
      if (!wantLive) stopRecordingAsync()
      applyDeferredPreviewRestartIfIdle()
    }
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

  /** One start at a time: startRecording is reached from the main thread
   *  (props, live, preview) and from the restart thread, and two starters
   *  racing past the isRecording check each started a piece — the second
   *  closed the first (empty) inside CleanRecorder, recordPath/recordStart
   *  raced, and the empty piece reported missing. A starter that finds
   *  another in flight simply returns: the restart loop retries, and
   *  pieceClosed restarts if the in-flight start's piece closes. */
  private val startInFlight = java.util.concurrent.atomic.AtomicBoolean(false)

  /** A surfaceDestroyed teardown (stop live, drain the piece, stop
   *  the preview) running on its own thread (issue 29): the muxer
   *  drain in the surface callback froze the WhatsApp switch on a
   *  weak phone. While it runs, no successor piece may start and a
   *  quick surface return waits for it (surfaceReturnPending)
   *  instead of preparing/opening against a camera still closing. */
  @Volatile private var surfaceTeardownInFlight = false
  @Volatile private var surfaceReturnPending = false

  /** True while the restart loop is making an attempt: its failure is
   *  stashed in pendingRecordFailure instead of warned at once, and the
   *  loop warns once only if every retry fails. Warning per attempt
   *  flashed "Recording failed" for a transient not-ready (preview
   *  settling, encoders re-preparing) that the next retry, seconds
   *  later, recovered from — the scorer was told a span was lost while
   *  it was in fact being recorded again. */
  @Volatile private var startFailureDeferred = false

  /** A start attempt failed: stash it for the restart loop, or warn now
   *  for a single-shot start. Silent when recording is no longer wanted
   *  (toggled off / session ended while the encoder prepared). */
  private fun noteStartFailure(rawMessage: String) {
    // Never stash a blank reason: a library exception with no message
    // stashed "" — non-null, so it blocked every later real reason
    // (the stash only fills when empty) and the eventual warning
    // carried no reason at all.
    val message = rawMessage.ifBlank { "recording failed to start" }
    recordingProblem = "Recording start failed: $message"
    // A single-shot start (preview/live opening) racing a recovery loop
    // is part of that recovery, not a separate verdict: the loop thread
    // clears startFailureDeferred when its own attempt returns — which
    // can be while this starter still holds startInFlight and is still
    // preparing — so keying only on the flag warned "Recording failed"
    // at once even though the loop's posted retry then got recording
    // going seconds later. While a loop is in flight or a retry is
    // pending, stash like a loop attempt; the loop warns once, with
    // this reason, only if every retry fails.
    if (startFailureDeferred || restartInFlight.get() || pendingRestartRetries.get() > 0) {
      if (pendingRecordFailure == null) pendingRecordFailure = message
    } else if (pendingRecordFailure == null && !released && recordOn && (recordOnly || wantLive)) {
      // Stash first, warn on main after a recheck: between the checks
      // above and a direct warning, a recovery loop could claim (a
      // pieceClose/onFailed landing meanwhile) and then succeed — the
      // scorer was bannered "Recording failed" over a recording that
      // had in fact resumed. With the reason stashed, that loop owns
      // it: success clears it, exhaustion warns with it, and this
      // post then finds the stash gone or a recovery running and
      // stays silent. Only a stash still sitting here with nothing
      // recovering and nothing recording is this start's own verdict.
      pendingRecordFailure = message
      // A starter still preparing when this verdict lands is not a loop
      // (no restartInFlight, no pending retry) yet may get recording
      // going seconds later: warning then bannered "Recording failed"
      // over the piece it started. Wait that starter out, bounded —
      // its success clears the stash, and its failure finds the stash
      // already filled, so this post still owes the warning then.
      var waits = 0
      lateinit var verdict: Runnable
      verdict = Runnable {
        if (pendingRecordFailure == message && startInFlight.get() &&
          !restartInFlight.get() && pendingRestartRetries.get() == 0 && waits < 75
        ) {
          waits++
          // A repost throw must not consume the stash: fall through to
          // the verdict decision below instead of dying with
          // pendingRecordFailure claimed forever (every later start
          // failure then found the stash filled and never warned).
          try {
            main.postDelayed(verdict, 200)
            return@Runnable
          } catch (_: Exception) {
          }
        }
        if (pendingRecordFailure == message && !startFailureDeferred &&
          !restartInFlight.get() && pendingRestartRetries.get() == 0 &&
          !restartAfterRecordingFailure && !restartAfterReplayCancel
        ) {
          pendingRecordFailure = null
          if (!released && recordOn && (recordOnly || wantLive) && !camera.isRecording) {
            try { onRecord(mapOf("state" to "failed", "path" to "", "at" to System.currentTimeMillis().toDouble(), "message" to message)) } catch (_: Exception) {}
          }
        }
      }
      // Same claim: the stash above is this verdict's to settle, so a
      // post throw runs it inline rather than leaving it claimed.
      try { main.post(verdict) } catch (_: Exception) {
        try { verdict.run() } catch (_: Exception) {}
      }
    }
  }

  // Camera2Base.stopRecord closes our MP4, then tears down its own
  // encoders. The posted close callback can otherwise prepare a new
  // piece while that second step is still releasing the same resources.
  private val recordTransition = Any()

  private fun startRecording() {
    if (!startInFlight.compareAndSet(false, true)) return
    try {
      synchronized(recordTransition) { startRecordingInner() }
    } finally {
      startInFlight.set(false)
    }
  }

  private fun startRecordingInner() {
    if (released) return
    if (surfaceTeardownInFlight) {
      // The surface is going away and its teardown owns the
      // camera: a piece started now would be closed by that
      // teardown or left recording against a stopped preview.
      // Same deferred reason as preview-not-ready, so the restart
      // loop retries (its head defers while the teardown runs)
      // and warns only if recording truly cannot resume.
      if (startFailureDeferred && recordOn) {
        noteStartFailure("camera preview is not ready")
      }
      return
    }
    if (!recordOn || camera.isRecording || !camera.isOnPreview) {
      // A restart-loop attempt that cannot even start (preview not back
      // yet) still owes the loop a reason: exhausting the retries with
      // nothing stashed left recording silently dead, no warning at all.
      if (startFailureDeferred && recordOn && !camera.isRecording && !camera.isOnPreview) {
        noteStartFailure("camera preview is not ready")
      }
      return
    }
    // After a piece closed while not live, the library had shut the encoders: prepare them again.
    if (!camera.isStreaming && !prepare()) {
      noteStartFailure("the video encoder could not be prepared")
      return
    }
    try {
      val dir = context.getExternalFilesDir(Environment.DIRECTORY_MOVIES) ?: context.filesDir
      dir.mkdirs()
      // Unique even if the wall clock jumps backwards (NTP/manual change)
      // onto an earlier piece's name: MediaMuxer truncates an existing
      // file, which would destroy that piece still in the replay history.
      val path = java.io.File(dir, "match-${System.currentTimeMillis()}-${System.nanoTime()}.mp4").absolutePath
      // Full stream quality first: same size, achieved frame rate and bitrate
      // class as the picture the camera was actually prepared with (see
      // prepareVideo). CleanRecorder keeps a smaller-size fallback only for a
      // phone that refuses the recording encoder at full size.
      cleanRecorder.configure(size.first, size.second, preparedFps, minOf(streamBitrateFor(size.first), thermalBitrateCap()), preparedRotation)
      recordPath = path
      // Throws with the native reason if the sole recording cannot start; the
      // catch below reports that as a recording failure, honestly.
      try {
        camera.startRecord(path, null as RecordController.Listener?)
      } catch (e: Exception) {
        // RootEncoder starts the controller before its stream encoders.
        // If the latter throw there is no watchdog yet. Close the orphan
        // so its running flag cannot suppress every subsequent start.
        val reason = e.message?.takeIf { it.isNotBlank() } ?: e.javaClass.simpleName
        if (cleanRecorder.currentPath() == path) {
          recordingProblem = "Recording start failed: $reason"
          try { camera.stopRecord() } catch (_: Exception) {}
          if (cleanRecorder.currentPath() == path) cleanRecorder.failPiece(reason, path)
        }
        throw IllegalStateException(reason, e)
      }
      // Stamp the piece where its file timeline actually begins — after the
      // recording encoder was prepared and started inside startRecord.
      // Stamping before it shifted every cut later into the file by the
      // preparation time, which on a weak phone is seconds of run-up lost.
      recordStart = cleanRecorder.pieceStartMs().takeIf { it > 0L } ?: System.currentTimeMillis()
      pieceStarts[path] = recordStart
      if (cleanRecorder.currentPath() != path) {
        // The piece already failed and closed inside startRecord (muxer
        // refused its first format) — or a recovery successor is already
        // recording. pieceClosed/onFailed own the recovery and the
        // warning; carrying on here emitted "started" for a dead piece,
        // cleared the pending failure that recovery still needed, armed
        // a watchdog for a path that will never record, and the
        // desire-ended stop below could stop the successor instead.
        pieceStarts.remove(path)
        return
      }
      if (released || !recordOn || (!recordOnly && !wantLive)) {
        // The desire to record ended while the encoder was preparing
        // (record toggled off, live stopped, view released): the stop
        // calls then found nothing recording yet and no-opped, so without
        // this recheck the piece ran on against the toggle — or, after
        // release, forever with no view to close it. Close it now; it
        // registers through pieceClosed like any short piece.
        stopRecordingAsync()
        return
      }
      // Re-apply the CURRENT thermal cap now the piece is running: a
      // thermal step landing between configure()'s bitrate being
      // computed and the encoder starting could still slip past the
      // recorder's pending-step stash, and the view only calls on a
      // level CHANGE — without this the piece ran uncapped throughout.
      cleanRecorder.setBitrateOnFly(minOf(streamBitrateFor(size.first), thermalBitrateCap()))
      // Recording is running again: any failure being recovered is over.
      pendingRecordFailure = null
      // Guarded: the watchdog arm below is this piece's only stall
      // protection, and a dispatcher throw here landed in the catch as
      // a start failure over a piece that is in fact recording.
      try { onRecord(mapOf("state" to "started", "path" to path, "at" to recordStart.toDouble())) } catch (_: Exception) {}
      // Recording watchdog (FAISAL, 2026-12-14: recording silently not
      // happening, moments "Not recorded"): a piece that collects no
      // encoded video frames in its first seconds is dead — fail it so
      // the recovery path restarts a fresh piece at once, instead of
      // discovering an empty file at replay time. It keeps watching for
      // the piece's whole life: an encoder that stalls mid-piece (heat,
      // a wedged codec) used to leave the rest of the match unrecorded
      // while every screen still said recording.
      val watchdogPath = path
      val watchdogStart = recordStart
      var bufferReported = false
      var lastFrames = -1L
      var lastFrameChangeAt = System.currentTimeMillis()
      lateinit var watchdogTick: Runnable
      watchdogTick = Runnable {
        if (released || cleanRecorder.currentPath() != watchdogPath) return@Runnable
        val frames = cleanRecorder.videoFrames
        // Re-checked after the frame read: the piece may have closed for a
        // replay and its successor started (resetting the frame count to
        // zero) while this tick ran — failing then killed the healthy
        // successor as "produced no video frames".
        if (cleanRecorder.currentPath() != watchdogPath) return@Runnable
        val now = System.currentTimeMillis()
        if (!bufferReported && frames > 1L && cleanRecorder.hasVideoSamples() && cleanRecorder.isMuxerStarted() && cleanRecorder.currentPath() == watchdogPath) {
          try { onRecord(mapOf("state" to "buffering", "path" to watchdogPath, "at" to now.toDouble()))
            bufferReported = true
          } catch (_: Exception) {}
        }
        if (frames == 0L && now - watchdogStart > 8_000) {
          // A working lens can still have a stalled second encoder. Only
          // attempt a lens rescue if the tap saw no camera input at all.
          if (!cleanRecorder.hasInput() && facing == CameraHelper.Facing.BACK && lens == "main" && ultrawideCameraId() != null) {
            lensAutoFellBack = true
            // Restore the remembered effective zoom on the rescue lens,
            // like the lens-watch fallback does: the switch alone left
            // the ultra-wide at its own 1x (~0.6x framing) while the app
            // still showed the operator's zoom, until some later
            // controls apply happened to restore it.
            try {
              switchLensInternal("ultrawide")
              applyCameraControls()
            } catch (_: Exception) {}
          }
          if (!cleanRecorder.hasInput() && surfaceReady && replayPlayer == null) {
            if (adVideoFilter != null) endAdVideo()
            try { attachOverlay() } catch (_: Exception) {}
          }
          cleanRecorder.failPiece("recording encoder produced no video frames", watchdogPath)
          return@Runnable
        }
        if (frames > 0L && !cleanRecorder.isMuxerStarted() && now - watchdogStart > 8_000) {
          // Frames are flowing into the pending queue but the muxer
          // never started (no video format ever arrived): those frames
          // counted as watchdog health while nothing was being written,
          // and the piece only died when the pending cap filled and
          // the stall check finally fired, ~20 s later. The audio
          // grace is 1.5 s, so a muxer still unstarted at 8 s is dead.
          cleanRecorder.failPiece("recording muxer did not start", watchdogPath)
          return@Runnable
        }
        if (frames != lastFrames) {
          lastFrames = frames
          lastFrameChangeAt = now
        } else if (now - lastFrameChangeAt > 15_000) {
          cleanRecorder.failPiece("recording encoder stopped producing video frames", watchdogPath)
          return@Runnable
        }
        try { main.postDelayed(watchdogTick, 5_000) } catch (_: Exception) {}
      }
      // Guarded apart from the start try: an arm throw there read as a
      // start failure over a piece that is recording (and stashed a
      // reason recovery then had to clear).
      try { main.postDelayed(watchdogTick, 8_000) } catch (_: Exception) {}
    } catch (e: Exception) {
      noteStartFailure(e.message ?: "")
    }
  }

  /** Tap-path stop: muxer drain off the main thread (ANR guard, 2026-12-10).
   *  Bound to the piece open when the stop was asked for, like every other
   *  recording action (failPiece, the watchdog, the tap): the stop thread
   *  can run late, after that piece closed for a replay/failure and a
   *  successor started, and an unbound stopRecord then killed the healthy
   *  successor — a short piece, a recording gap, and a restart the scorer
   *  never asked for. A different piece open means the intended one is
   *  already closed and its pieceClosed owns what happens next; no piece
   *  open still stops, so the camera library tears its encoders down. */
  private fun stopRecordingAsync() {
    // Guarded head: a getter throw escaped into setRecord/setRecordOnly
    // and skipped their deferred-preview tails.
    if (!try { camera.isRecording } catch (_: Exception) { false }) return
    val intendedPath = cleanRecorder.currentPath()
    // A preparing replay survives this stop: pieceClosed cuts it from the
    // piece that just closed. Clearing replaySeconds here silently killed
    // the replay and left replayBusy wedged until the watchdog. (release()
    // is the one place that cancels a replay outright.)
    // A spawn throw (thread limit on a weak phone) must not skip the
    // caller's tail or leave the piece running against the toggle:
    // stop inline instead — the drain may block, but only in the
    // already-degenerate case where no thread could be had.
    try {
      Thread {
        synchronized(recordTransition) {
          val openPath = cleanRecorder.currentPath()
          if (openPath != null && openPath != intendedPath) return@Thread
          try { camera.stopRecord() } catch (_: Exception) {}
        }
      }.start()
    } catch (_: Exception) {
      stopRecording()
    }
  }

  private fun stopRecording() {
    if (!try { camera.isRecording } catch (_: Exception) { false }) return
    // See stopRecordingAsync: a preparing replay cuts from the closed piece.
    // Under recordTransition like every other stop/start: the
    // surface teardown thread and a starter must not stop/start
    // the same encoders in the same breath (issue 29).
    synchronized(recordTransition) {
      try {
        camera.stopRecord()
      } catch (_: Exception) {
      }
    }
  }

  /** A piece is written and closed: tell the app, and if a replay was asked, carry on with it. */
  private fun pieceClosed(path: String, pieceStart: Long, end: Long, failed: Boolean) {
    // A piece closing late, after the next already started, registers with
    // its own start; only a piece this screen never started is ignored.
    // (Dropping it on a recordPath mismatch lost its span from every later
    // replay and left a preparing replay waiting on a close that had
    // already happened.) The recorder's own start, captured at the close,
    // wins: a piece that failed during startRecord closes before this
    // screen stamps pieceStarts, and the old fallback then registered it
    // with the previous piece's start (or zero).
    val stamped = pieceStarts.remove(path)
    val start = if (pieceStart > 0L) pieceStart else stamped ?: if (path == recordPath) recordStart else return
    val durationMs = (end - start).coerceAtLeast(0L)
    // A piece that recorded a real span without failing breaks any run
    // of short failures (see consecutiveShortRecordingFailures).
    if (!failed && durationMs >= 20_000L) consecutiveShortRecordingFailures = 0
    // A piece whose file is missing or empty never recorded anything usable
    // (encoder got no frames, storage died): say so instead of registering
    // it as a finished recording, or highlights later promise moments from
    // a file that is not there ("recording file is missing"). It must not
    // enter the piece history either: its span made a moment inside it
    // count as recorded (the cut then played either side of the gap under
    // the moment's label), a history of only empty pieces read as "has
    // history", and a run of empty failure pieces evicted real pieces at
    // the history cap. The app already forgets a missing piece; the
    // native history now agrees.
    val pieceFile = java.io.File(path)
    val usable = pieceFile.exists() && pieceFile.length() > 0L
    if (usable) {
      synchronized(pieceHistory) {
        if (pieceHistory.none { it.first == path }) {
          pieceHistory.add(Triple(path, start, end))
          pieceHistory.sortBy { it.second }
          while (pieceHistory.size > 200) pieceHistory.removeAt(0)
        }
      }
    }
    // Not live: closing the recording also shut the video and audio encoders (RootEncoder's
    // stopRecord → stopStream). They must be prepared again before the next piece or a live,
    // which is why only the first replay used to play.
    if (!camera.isStreaming) prepared = false
    if (!usable) {
      val state = if (pieceFile.exists()) "Recording file is empty." else "Recording file is missing."
      recordingProblem = listOfNotNull(state, recordingProblem).joinToString(" ")

      // While failure recovery is restarting a fresh piece, this empty
      // piece is not yet a lost recording to warn about: the restart loop
      // warns once, honestly, only if recording cannot resume. Warning here
      // too showed "Recording did not save" even when the next piece (on
      // the ultra-wide lens, after a dead-main fallback) recorded fine.
      // `failed` rides with the close: onFailed is posted after it, so
      // pending/restart flags are not set yet for a piece that just died.
      val recovering = failed || pendingRecordFailure != null || restartAfterRecordingFailure
      // Guarded like the started emit: the restart/replay tails below
      // own what happens next, and a dispatcher throw skipped them.
      try { onRecord(mapOf("state" to "missing", "message" to recordingProblem.orEmpty(), "path" to path, "at" to end.toDouble(), "recovering" to recovering)) } catch (_: Exception) {}
    } else {
      try { onRecord(mapOf("state" to "stopped", "path" to path, "at" to end.toDouble())) } catch (_: Exception) {}
      // Integrity check off the main thread: a piece that exists but has no
      // readable video track, or whose duration is a tiny fraction of the
      // wall-clock span it claims (muxer/PTS failure), is reported missing
      // instead of silently poisoning replay/highlights later.
      // Spawn guarded: a thread-limit throw here skipped the
      // restart/replay tails below this branch entirely.
      try { Thread {
        // Only an unreadable file is "missing" (FAISAL, 2026-12-14: at LIVE
        // 0:48 a replay said "Recording did not save" — the piece existed
        // but its container duration was a fraction of the wall span, a
        // PTS/metadata quirk, and this check threw away a playable file
        // and broke the replay with it). A readable piece is kept; the
        // replay cut clamps to the file's real duration.
        val ok = Highlights.isReadable(path)
        if (!ok) {
          // Out of the history too, not just reported missing: left in,
          // its span counted a moment inside it as recorded and it held
          // a cap slot a real piece needed (see the empty-piece note).
          if (recordingProblem == null) recordingProblem = "MP4 has no readable video samples (${pieceFile.length()} bytes)."
          synchronized(pieceHistory) { pieceHistory.removeAll { it.first == path } }
        }
        if (!ok && !released) {
          // Guarded: a post throw on this spawn thread is an uncaught
          // crash, and the history removal above already stands.
          try { main.post {
            // Same recovering rule as the empty-file path above: a failed
            // piece's unreadable file must not warn ahead of its recovery
            // (this check used to omit the flag entirely).
            val recovering = failed || pendingRecordFailure != null || restartAfterRecordingFailure
            try { onRecord(mapOf("state" to "missing", "message" to recordingProblem.orEmpty(), "path" to path, "at" to end.toDouble(), "recovering" to recovering)) } catch (_: Exception) {}
          } } catch (_: Exception) {}
        }
      }.start() } catch (_: Exception) {}
    }
    // A preparing replay cuts when ITS piece closes (or when recording has
    // stopped altogether); an unrelated late close must not cut early from
    // history that is still missing the moment's own piece.
    val seconds = if (replaySeconds > 0 && (path == awaitingReplayPiece || !camera.isRecording)) replaySeconds else 0
    if (seconds > 0) {
      replaySeconds = 0
      awaitingReplayPiece = null
      // This restart is also the failure recovery if one was pending: the
      // flag must not survive to claim a later, unrelated piece close.
      // Same for a cancel flag left by an earlier hidden replay: this
      // close is claimed by the replay that is actually showing, and a
      // stale cancel claiming the NEXT close cleared its failure flag.
      restartAfterRecordingFailure = false
      restartAfterReplayCancel = false
      // The next piece starts as soon as the recorder lets go of the last one, then the cut.
      restartRecording(15)
      val generation = replayGeneration
      noteReplayCut(seconds, generation)
      spawnReplayCut(seconds, generation, replayEndAt)
    } else if (restartAfterReplayCancel) {
      restartAfterReplayCancel = false
      restartAfterRecordingFailure = false
      // Mirrors the failure branch below: when recording is no longer
      // wanted the stashed failure dies with the session — leaving it
      // suppressed the next session's first start-failure warning
      // (noteStartFailure warns only with nothing stashed) and marked
      // its first empty piece "recovering" over nothing.
      if (recordOn && (recordOnly || wantLive)) restartRecording(15)
      else pendingRecordFailure = null
    } else if (restartAfterRecordingFailure) {
      restartAfterRecordingFailure = false
      // Restart a fresh piece after a mid-piece failure, retrying while the
      // preview/encoders settle (coming back from the background, the preview
      // may not be up yet — a single attempt then used to give up and leave
      // the rest of the match unrecorded). The warning is emitted by the
      // restart loop only if recording truly cannot resume.
      if (recordOn && (recordOnly || wantLive)) restartRecording(25)
      else pendingRecordFailure = null
    } else if (!released && recordOn && (recordOnly || wantLive) && !camera.isRecording) {
      // No branch claimed this close — a replay that timed out or was
      // cancelled while its piece was still closing, or a stopRecord that
      // threw after the piece had in fact closed. Recording must still
      // resume, or every later moment goes unrecorded and replay only
      // ever shows this stale history.
      restartRecording(15)
    }
    // Recording is ending for good (not restarting into a successor piece):
    // a deferred quality/fps/orientation change can finally restart the
    // preview at the new settings. While a successor is wanted the change
    // stays deferred — that piece prepares at the new settings itself.
    // Not while the surface teardown owns the camera either
    // (issue 29): restarting the preview here raced its
    // stopPreview; the surface return applies the change.
    if (previewRestartDeferred && !released && !surfaceTeardownInFlight &&
      !camera.isStreaming && !camera.isRecording &&
      !(recordOn && (recordOnly || wantLive))
    ) {
      restartPreview()
    }
  }

  private val restartInFlight = java.util.concurrent.atomic.AtomicBoolean(false)

  /** Restart retries already posted to main and not yet run. A loop that
   *  exhausts its tries while a NEWER recovery's retry is still pending
   *  must not warn or clear the stash: that recovery may succeed seconds
   *  later, and warning then flashed "Recording failed" over a recording
   *  that had in fact resumed (and cleared the reason the newer loop
   *  still owed the scorer if it too exhausted). */
  private val pendingRestartRetries = java.util.concurrent.atomic.AtomicInteger(0)

  private fun postRestartRetry(triesLeft: Int, teardownWaits: Int = 0) {
    pendingRestartRetries.incrementAndGet()
    // The retry stays counted while it runs its checks and is settled
    // inside restartRecording once ownership resolves (see there):
    // decrementing here, before it ran, opened a window where an
    // exhausting loop read zero — retry uncounted, not yet re-posted
    // or claimed — and warned and cleared the stash over the very
    // recovery this retry was about to make.
    try {
      main.postDelayed({ restartRecording(triesLeft, countedRetry = true, teardownWaits = teardownWaits) }, 200)
    } catch (_: Exception) {
      // The retry will never run: settle its count now, or
      // pendingRestartRetries stays positive forever and every later
      // loop defers its warning to a retry that does not exist.
      pendingRestartRetries.decrementAndGet()
    }
  }

  private fun restartRecording(triesLeft: Int, countedRetry: Boolean = false, teardownWaits: Int = 0) {
    // A counted retry settles its pendingRestartRetries count exactly
    // once, at the moment ownership resolves: an early exit (nothing
    // owed), a re-post (the new retry counted first, so the count
    // never touches zero in between), or claiming restartInFlight
    // (this loop now owns the attempt and any warning, and its own
    // count must be gone before its thread decides — settling after
    // restartRecording returned let a fast-failing attempt read its
    // own count, skip the warning, and leave nobody to warn).
    var counted = countedRetry
    fun settleCountedRetry() {
      if (counted) {
        counted = false
        pendingRestartRetries.decrementAndGet()
      }
    }
    // recordOn too: a replay closing a piece must not resurrect recording
    // the scorer turned off (or the match ending turned off) mid-prepare.
    if (released || !recordOn || (!recordOnly && !wantLive)) {
      settleCountedRetry()
      pendingRecordFailure = null
      // The session this restart was for has ended: a deferred preview
      // restart has no piece close left to apply it (the start it was
      // deferred for never produced a piece), so apply it while idle.
      applyDeferredPreviewRestartIfIdle()
      return
    }
    // Guarded read: a getter throw escaped into pieceClosed/setRecord
    // and skipped their tails; treat it as not recording and let the
    // loop's attempt fail (or succeed) honestly.
    if (try { camera.isRecording } catch (_: Exception) { false }) {
      settleCountedRetry()
      pendingRecordFailure = null
      return
    }
    if (surfaceTeardownInFlight && teardownWaits < 150) {
      // The WhatsApp-switch teardown owns the camera (issue 29):
      // wait it out at the same triesLeft, like the startInFlight
      // wait in the loop below — counting the drain against the
      // tries exhausted the loop and warned over the piece the
      // return then started. Bounded (~30 s): a wedged teardown
      // must not re-post forever; after that the attempt proceeds
      // and fails/warns honestly like any other.
      postRestartRetry(triesLeft, teardownWaits + 1)
      settleCountedRetry()
      return
    }
    if (!restartInFlight.compareAndSet(false, true)) {
      // Another restart is already running; check back instead of dropping
      // this one (a dropped recovery restart left recording dead). Even
      // with no tries left: this retry was counted in
      // pendingRestartRetries, so the running loop may already have
      // deferred its warning to it — dropping it then left nobody to
      // attempt or warn. Re-posting at zero waits out the running
      // attempt (its thread always releases restartInFlight) and then
      // makes this recovery's own attempt; the early exits above stop
      // the wait the moment recording runs or stops being wanted.
      postRestartRetry(if (triesLeft > 0) triesLeft - 1 else 0)
      settleCountedRetry()
      return
    }
    settleCountedRetry()
    // Preparing encoders and starting the muxers can block for seconds on a
    // busy phone; on the main thread that is an ANR (FAISAL, 2026-12-10:
    // Replay tap froze the app). The retry clock stays on main.
    try { Thread {
      try {
        startFailureDeferred = true
        // Guarded apart: startRecording's early reads (isRecording /
        // isOnPreview / prepare) sit outside its own try, and a throw
        // there killed this thread with no retry and no warning —
        // recording silently dead. As a failed attempt it retries and
        // warns through the decision below like any other.
        try {
          startRecording()
        } catch (e: Exception) {
          noteStartFailure(e.message ?: "")
        }
        // Same guarded read as the head: a throw here killed the loop
        // thread before any retry/warning decision ran.
        if (try { camera.isRecording } catch (_: Exception) { false }) {
          pendingRecordFailure = null
        } else if (startInFlight.get()) {
          // Another starter (preview/live opening) still holds
          // startInFlight preparing its piece: this attempt either
          // no-opped on that claim or failed just before it began, and
          // either way that starter may get recording going seconds
          // later. Counting the wait against the tries exhausted the
          // loop while it prepared — warning "Recording failed" with
          // the stashed reason over the piece it then started. Wait it
          // out at the same triesLeft (its finally always releases the
          // claim; the retry's early exits stop the wait the moment
          // recording runs or stops being wanted), then attempt again.
          postRestartRetry(triesLeft)
        } else if (triesLeft > 0 && !released) {
          postRestartRetry(triesLeft - 1)
        } else if (pendingRestartRetries.get() == 0) {
          // Recovery truly failed: now the app gets the honest warning, once,
          // with the original reason — unless recording stopped being wanted
          // while the attempts ran (toggled off, session ended): warning
          // then blamed a failure for a stop the scorer chose. A newer
          // recovery still pending owns the stash and the warning instead
          // (see pendingRestartRetries).
          val pending = pendingRecordFailure
          pendingRecordFailure = null
          if (pending != null && !released && recordOn && (recordOnly || wantLive)) {
            val warn = Runnable {
              // Rechecked at delivery, not just at the decision: main
              // can be busy while a single-shot starter or a newer
              // recovery gets a piece recording (or the scorer turns
              // recording off), and the queued warning then bannered
              // "Recording failed" over that resumed recording. A
              // recovery/starter still running at delivery owns the
              // verdict instead — its own failure stashes a reason and
              // warns, its success is the recovery this warning would
              // have contradicted. A newer stash sitting in
              // pendingRecordFailure is that verdict already forming:
              // warning here too said it twice.
              if (!released && recordOn && (recordOnly || wantLive) && !camera.isRecording &&
                pendingRecordFailure == null &&
                !restartAfterRecordingFailure && !restartAfterReplayCancel &&
                !restartInFlight.get() && pendingRestartRetries.get() == 0 && !startInFlight.get()
              ) {
                try { onRecord(mapOf("state" to "failed", "path" to "", "at" to System.currentTimeMillis().toDouble(), "message" to pending)) } catch (_: Exception) {}
              }
            }
            // The stash was already cleared above: a post throw lost
            // the only warning. Run the rechecked verdict inline.
            try { main.post(warn) } catch (_: Exception) {
              try { warn.run() } catch (_: Exception) {}
            }
          }
        }
      } finally {
        startFailureDeferred = false
        // Released only after the decision above: freeing it in the same
        // breath as the attempt let a newer recovery start (and still be
        // preparing, isRecording false) while this loop read the stash
        // and warned over it.
        restartInFlight.set(false)
      }
    }.start() } catch (_: Exception) {
      // Spawn failed after claiming restartInFlight: left claimed, every
      // later restart only re-posted behind a loop that does not exist.
      // Release and retry through the counted path instead.
      startFailureDeferred = false
      restartInFlight.set(false)
      // Even at zero tries: the retry makes one last attempt and its
      // decision warns with the stash; warning from here could not
      // (the stash is already filled with the original reason).
      postRestartRetry(if (triesLeft > 0) triesLeft - 1 else 0)
    }
  }

  private var replayAsk = ""

  private var replayLabel = "REPLAY"
  private var replaySub = ""
  private var replayHow = ""
  private var replayColour = ""
  private var replayAccent = ""
  /** When the moment happened (ms); anchor cuts to this delivery even on repeats. */
  private var replayEndAt = 0L
  /** Background ball-speed measure (FAISAL, 2026-12-18: speed every
   *  ball, no replay shown): cut the same clip a replay would, hand
   *  its path to the app (measure-clip) instead of playing it. No
   *  preparing/ended/failed replay events — the scorer sees nothing. */
  private var replayMeasureOnly = false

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
      // A queued ask is cancelled too: Hide means hide, not "show the next one".
      pendingReplayAsk = null
      replayCancelEpoch++
      val player = replayPlayer
      if (player == null) {
        if (replayBusy) {
          restartAfterReplayCancel = replaySeconds > 0
          replaySeconds = 0
          awaitingReplayPiece = null
          replayGeneration++
          try { stingerAnim?.cancel() } catch (_: Exception) {}
          try { momentAnim?.cancel() } catch (_: Exception) {}
          stinger = null
          moment = null
          // A cancelled background measure must free the app's queue
          // at once, not on its 45 s timeout.
          endReplay(if (replayMeasureOnly) "cancelled" else null)
        }
        return
      }
      replayEnding = true
      try {
        player.pause()
      } catch (_: Exception) {
      }
      // The picture pauses but the file-audio feed kept playing over
      // the out-wipe — and for the whole 6 s watchdog when the wipe
      // never covered. Hide means the replay's sound stops too.
      stopReplayAudio()
      // The way out is timed like the completion way out: a wipe that
      // never covers must not leave the paused replay (and its queue)
      // sitting until the long playing watchdog.
      armReplayWatchdog(replayGeneration, 6_000, playing = true)
      val kind = MomentTiming.kindOf(replayLabel, replayHow)
      // Generation-guarded like the in-wipe: if this showing already
      // ended another way (player error during the wipe, the watchdog)
      // and a fresh replay has started since, this stale cover must not
      // endReplay() the new showing out from under it.
      val hideGeneration = replayGeneration
      if (kind != null) runMoment(kind, true) {
        if (hideGeneration == replayGeneration) endReplay()
      } else endReplay()
      return
    }
    if (mirrorFilter != null) {
      // The source phone's replay is already in the mirrored picture;
      // a local replay would fight the mirror for the frame and the
      // clean recording here is only this phone's camera anyway.
      if (j.optBoolean("measureOnly", false)) {
        try { onReplay(mapOf("state" to "measure-failed", "message" to "mirror")) } catch (_: Exception) {}
      } else {
        try { onReplay(mapOf("state" to "failed", "message" to "Mirror chal raha hai — replay doosre phone se chalega, wahi picture yahan dikhegi.")) } catch (_: Exception) {}
      }
      return
    }
    if (replayPlayer != null || replayBusy) {
      // Queue it, never refuse it (FAISAL, 2026-12-14: however many times):
      // the latest ask shows as soon as the current replay ends or fails.
      // The prepare/playing watchdogs guarantee the current one always
      // ends, so the queued ask always gets its turn. Queued BEFORE the
      // fields below are assigned, so it cannot clobber the current
      // replay's label/speed/moment; drain re-parses it then.
      pendingReplayAsk = value
      return
    }
    // A fresh showing supersedes an earlier Hide's restart flag: left
    // set, it claimed this showing's successor close (a history cut
    // never passes through the pieceClosed replay branch that clears
    // it) and cleared that close's failure-recovery flag.
    restartAfterReplayCancel = false
    val seconds = j.optInt("seconds", 10)
    replaySlow = j.optBoolean("slow", true)
    replayEndAt = j.optLong("endAt", 0L)
    replayLabel = j.optString("label", "REPLAY").ifBlank { "REPLAY" }
    replayColour = j.optString("colour", "")
    replayAccent = j.optString("accent", "")
    replaySub = j.optString("sub", "")
    replayHow = j.optString("how", "")
    replayMeasureOnly = j.optBoolean("measureOnly", false)
    replayPlayAttempts = 0
    replayRecutDone = false
    replayCurrentPath = null
    replayEnding = false
    // File mode (break highlights, item 33): the app has already cut the reel
    // with the highlights cutter, so there is nothing to cut and the recording
    // does NOT stop — the file plays over the picture through the same play()
    // path a cut replay uses. The clean recording underneath keeps only the
    // camera picture — the slate/reel graphics are stream-only, never local.
    val file = j.optString("file", "")
    if (file.isNotEmpty()) {
      if (!java.io.File(file).exists()) {
        // Truly impossible: the reel file is gone. Plain words, no wedge.
        try { onReplay(mapOf("state" to "failed", "message" to "The highlights video is not ready yet.")) } catch (_: Exception) {}
        return
      }
      if (adVideoFilter != null || lastAdVideoId.isNotEmpty()) endAdVideo()
      replayFileMode = true
      replaySeconds = 0
      replayBusy = true
      replayGeneration++
      // Guarded: replayBusy is claimed and the watchdog not yet armed,
      // so an emit throw here wedged every later replay for good.
      if (!replayMeasureOnly) try { onReplay(mapOf("state" to "preparing")) } catch (_: Exception) {}
      val generation = replayGeneration
      armReplayWatchdog(generation, 15_000)
      val playFile = Runnable {
        // A stale post (Hide already ended this showing) must do nothing:
        // endReplay() here emitted a second "ended", tore down whatever
        // replay had started since, and stopped an ad's sound.
        if (generation == replayGeneration) play(file, generation)
      }
      // replayBusy/watchdog are already claimed: a post throw left the
      // showing to die on its watchdog instead of playing.
      try { main.post(playFile) } catch (_: Exception) {
        try { playFile.run() } catch (_: Exception) {}
      }
      return
    }
    replayFileMode = false
    // The piece actually recording, not recordPath: during a failure
    // recovery the successor is still preparing (recordPath already names
    // it, the camera still reports recording) while no piece is open —
    // awaiting that successor's close meant the replay never cut (the
    // predecessor's close did not match, the successor runs on) and the
    // watchdog failed it 20 s later. No open piece = cut from history.
    val recordingPath = cleanRecorder.currentPath()
    // Recut a completed moment without interrupting the next delivery.
    val savedMoment = replayEndAt > 0 && replayEndAt < cleanRecorder.pieceStartMs() &&
      synchronized(pieceHistory) { ReplayTiming.holder(pieceHistory, replayEndAt) != null }
    if (!camera.isRecording || recordingPath == null || savedMoment) {
      // Not recording right now is not "no replay": a finished piece from
      // earlier in the match still holds the moment (recording restarted,
      // live just ended, record toggled off). Cut from history, and get
      // recording going again for the next moment if it should be on.
      val hasHistory = synchronized(pieceHistory) { pieceHistory.isNotEmpty() }
      if (!hasHistory) {
        // Truly impossible: nothing has been recorded yet on this screen.
        try { onReplay(mapOf("state" to "failed", "message" to unavailable())) } catch (_: Exception) {}
        return
      }
      // A silent speed measure never ends a sponsor video ad: it
      // plays in full, then closes. The measure cuts the camera-only
      // clean recording under the ad, so it needs nothing from it.
      if (!replayMeasureOnly && (adVideoFilter != null || lastAdVideoId.isNotEmpty())) endAdVideo()
      replayBusy = true
      replayGeneration++
      // Guarded: replayBusy is claimed and the watchdog not yet armed,
      // so an emit throw here wedged every later replay for good.
      if (!replayMeasureOnly) try { onReplay(mapOf("state" to "preparing")) } catch (_: Exception) {}
      armReplayWatchdog(replayGeneration, 20_000)
      if (!savedMoment && recordOn && (recordOnly || wantLive)) restartRecording(15)
      val generation = replayGeneration
      val secs = seconds.coerceIn(3, 30)
      noteReplayCut(secs, generation)
      spawnReplayCut(secs, generation, replayEndAt)
      return
    }
    // A sponsor ad never sits on top of a SHOWN replay: end any showing ad now. Ending with
    // notify clears it in the scorer UI too, and the blank ad prop that follows clears
    // lastAdVideoId, so the same ad can be picked again once the replay ends. Nothing
    // restarts it by itself. A silent speed measure shows nothing and must never cut the
    // ad short — it plays in full, then closes (the app also defers the measure behind it).
    if (!replayMeasureOnly && (adVideoFilter != null || lastAdVideoId.isNotEmpty())) endAdVideo()
    replayBusy = true
    replayGeneration++
    // Guarded like the branches above: claimed, watchdog not yet armed.
    if (!replayMeasureOnly) try { onReplay(mapOf("state" to "preparing")) } catch (_: Exception) {}
    armReplayWatchdog(replayGeneration, 20_000)
    replaySeconds = seconds.coerceIn(3, 30)
    awaitingReplayPiece = recordingPath
    // stopRecord drains the recording muxer and (not live) tears the encoders down;
    // synchronously on the main thread it froze the app into an ANR on the
    // Replay tap (FAISAL, 2026-12-10). The piece-closed callback already
    // posts back to main, so nothing downstream changes thread.
    val stopGeneration = replayGeneration
    val stopSeconds = replaySeconds
    val stopThread = Thread {
      // A tap during encoder warm-up used to close the first MP4 before
      // its first keyframe. Wait off the UI thread, bounded even on a
      // broken camera. A cancelled ask must not rotate a later piece.
      val deadline = android.os.SystemClock.elapsedRealtime() + 2_000L
      while (cleanRecorder.currentPath() == recordingPath &&
        (cleanRecorder.videoFrames < 2L || System.currentTimeMillis() - cleanRecorder.pieceStartMs() < 1_000L) &&
        android.os.SystemClock.elapsedRealtime() < deadline && stopGeneration == replayGeneration) {
        try { Thread.sleep(50) } catch (_: InterruptedException) { break }
      }
      // Bound to the awaited piece: if it already closed (failure, a
      // toggle stop) and a successor is recording, pieceClosed cuts
      // this replay from the awaited piece — stopping here would kill
      // the successor instead. No piece open is the same already-closed
      // case; the restart pieceClosed armed must not be torn down.
      try {
        synchronized(recordTransition) {
          if (cleanRecorder.currentPath() != recordingPath) return@Thread
          if (stopGeneration != replayGeneration) {
            restartAfterReplayCancel = false
            return@Thread
          }
          camera.stopRecord()
        }
      } catch (e: Exception) {
        // The piece would not close: cut from the finished pieces instead
        // of failing the replay outright. Only with no history at all is
        // this truly impossible, and then the words are plain.
        val cutFromHistory = Runnable {
          if (stopGeneration != replayGeneration) return@Runnable
          replaySeconds = 0
          awaitingReplayPiece = null
          val hasHistory = synchronized(pieceHistory) { pieceHistory.isNotEmpty() }
          if (hasHistory) {
            noteReplayCut(stopSeconds, stopGeneration)
            spawnReplayCut(stopSeconds, stopGeneration, replayEndAt)
          } else {
            endReplay(unavailable())
          }
        }
        // replaySeconds/awaitingReplayPiece stay claimed until this
        // runs: a post throw wedged the showing on its watchdog.
        try { main.post(cutFromHistory) } catch (_: Exception) {
          try { cutFromHistory.run() } catch (_: Exception) {}
        }
      }
    }
    // Spawn guarded like the cut spawns: replayBusy, replaySeconds and
    // the watchdog are already claimed, and a thread-limit throw here
    // escaped setReplayAsk leaving the piece running and the replay
    // to die on its watchdog. Stop inline instead (degenerate only).
    try { stopThread.start() } catch (_: Exception) {
      if (cleanRecorder.currentPath() == recordingPath) {
        try {
          camera.stopRecord()
        } catch (_: Exception) {
          if (stopGeneration == replayGeneration) {
            replaySeconds = 0
            awaitingReplayPiece = null
            val hasHistory = synchronized(pieceHistory) { pieceHistory.isNotEmpty() }
            if (hasHistory) {
              noteReplayCut(stopSeconds, stopGeneration)
              spawnReplayCut(stopSeconds, stopGeneration, replayEndAt)
            } else {
              endReplay(unavailable())
            }
          }
        }
      }
    }
  }
  private var replayBusy = false
  private var replayWatchdog: Runnable? = null

  /** A replay must never wedge replayBusy: every stage is timed, and a
   *  stage that never answers is retried or fails cleanly (and frees the
   *  queued ask) instead of silently swallowing every later Replay tap.
   *  Preparing (player == null): a stalled surface/prepare retries the
   *  play stage; a stalled cut fails. Playing: a player that stalls
   *  without completing or erroring is ended like a finished replay —
   *  before this, one stalled player blocked every replay for the match. */
  private fun armReplayWatchdog(generation: Int, timeoutMs: Long, playing: Boolean = false) {
    replayWatchdog?.let { try { main.removeCallbacks(it) } catch (_: Exception) {} }
    val r = Runnable {
      if (generation != replayGeneration || !replayBusy) return@Runnable
      if (playing) {
        if (replayPlayer != null) endReplay()
        return@Runnable
      }
      if (replayPlayer != null) {
        // A player exists but never reached "playing" (its prepare hung
        // without an error): reaching playing re-arms this watchdog as a
        // playing one, so a preparing watchdog firing over a player is
        // exactly the hung prepare. Retry it — returning here wedged
        // replayBusy for the rest of the match, queue and all.
        failReplay("The replay took too long to prepare — tap Replay again.", generation)
        return@Runnable
      }
      if (replayCurrentPath != null) {
        // The cut exists; only the surface/player stage stalled. Retry it.
        failReplay("The replay took too long to prepare — tap Replay again.", generation)
        return@Runnable
      }
      replayGeneration++
      // If the piece is still closing, pieceClosed restarts recording;
      // without this the close claimed no branch and recording stayed
      // dead for the rest of the match.
      if (replaySeconds > 0) restartAfterReplayCancel = true
      replaySeconds = 0
      awaitingReplayPiece = null
      try { stingerAnim?.cancel() } catch (_: Exception) {}
      try { momentAnim?.cancel() } catch (_: Exception) {}
      stinger = null
      moment = null
      if (recordOn && (recordOnly || wantLive) && !camera.isRecording) restartRecording(15)
      endReplay("The replay took too long to prepare — tap Replay again.")
    }
    replayWatchdog = r
    // Best-effort arm like the thermal ticker: a post throw escaped
    // setReplayAsk/play/failReplay after replayBusy was claimed and
    // skipped the cut/play/retry tail; clearing the claim at least
    // lets the next stage re-arm instead of trusting a dead watchdog.
    try {
      main.postDelayed(r, timeoutMs)
    } catch (_: Exception) {
      if (replayWatchdog === r) replayWatchdog = null
    }
  }

  /** A play-stage failure: retry with a fresh player/filter, then (for a
   *  cut replay) re-cut once in case the temp file was corrupt, and only
   *  then tell the scorer plainly. Never leaves replayBusy set. */
  private fun failReplay(rawMessage: String, generation: Int) {
    if (generation != replayGeneration) return
    // Never a blank reason: a player exception with no message reached
    // the app as a failed replay with nothing to show the scorer.
    val message = rawMessage.ifBlank { "The replay could not be made." }
    // An error during the out-wipe ends the showing; retrying here
    // restarted a finished replay — or resurrected a hidden one.
    if (replayEnding) {
      endReplay()
      return
    }
    val path = replayCurrentPath
    if (path != null && replayPlayAttempts < 2 && !released) {
      replayPlayAttempts++
      // A wipe that never covered must not sit over the retry — cancel
      // the animators too, or the retry's wipe cancelling them fired
      // their cover callback and started a second, invisible player.
      try { stingerAnim?.cancel() } catch (_: Exception) {}
      try { momentAnim?.cancel() } catch (_: Exception) {}
      stinger = null
      moment = null
      try { teardownReplayPlayer() } catch (_: Exception) {}
      armReplayWatchdog(generation, 10_000)
      // Attempt already counted: a post throw skipped the retry it
      // paid for. Start inline instead.
      try {
        main.postDelayed({
          if (generation == replayGeneration && replayBusy) startReplayVideo(path, generation)
        }, 300)
      } catch (_: Exception) {
        if (generation == replayGeneration && replayBusy) startReplayVideo(path, generation)
      }
      return
    }
    if (!replayFileMode && !replayRecutDone && replayCutSeconds > 0 &&
      replayCutGeneration == generation && !released) {
      replayRecutDone = true
      replayPlayAttempts = 0
      replayCurrentPath = null
      try { stingerAnim?.cancel() } catch (_: Exception) {}
      try { momentAnim?.cancel() } catch (_: Exception) {}
      stinger = null
      moment = null
      try { teardownReplayPlayer() } catch (_: Exception) {}
      val tempPath = replayTempPath
      replayTempPath = null
      // Guarded: a delete-spawn throw here skipped the re-cut arm and
      // spawn below with no watchdog left running — replayBusy wedged.
      if (tempPath != null) {
        try { Thread { java.io.File(tempPath).delete() }.start() } catch (_: Exception) {
          try { java.io.File(tempPath).delete() } catch (_: Exception) {}
        }
      }
      armReplayWatchdog(generation, 25_000)
      val secs = replayCutSeconds
      spawnReplayCut(secs, generation, replayEndAt)
      return
    }
    endReplay("Replay player failed: $message")
  }

  /** Stops the replay's own file-audio feed (never an ad's or a graphic
   *  sound's: the flag is cleared the moment this replay's audio ends
   *  on its own, so a later sound is not this replay's to stop). */
  private fun stopReplayAudio() {
    if (replayAudioStarted) {
      replayAudioStarted = false
      try { fileAudio.stop() } catch (_: Exception) {}
    }
    applyMic()
  }

  /** Player/filter/surface teardown shared by endReplay and play retries. */
  private fun teardownReplayPlayer() {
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
    replayTexture = null
    try { stopReplayAudio() } catch (_: Exception) {}
    if (restoreFeedAfterReplay && feedAngle == 2 && feedConnected) try { feedFilter?.alpha = 1f } catch (_: Exception) {}
    restoreFeedAfterReplay = false
    replayFilter?.let {
      try {
        camera.getGlInterface().removeFilter(it)
      } catch (_: Exception) {
      }
    }
    replayFilter = null
  }

  private fun disarmReplayWatchdog() {
    replayWatchdog?.let { try { main.removeCallbacks(it) } catch (_: Exception) {} }
    replayWatchdog = null
  }

  /**
   * The replay window as cut ranges from the sole clean recording. A span with
   * no clean piece (recording failed or was off) is simply absent — there is
   * no composited recording to fall back to and burn graphics into the replay.
   * Returns (path, [from, to] offsets into that file) in window order.
   */
  private fun sourceParts(start: Long, end: Long, pieces: List<Triple<String, Long, Long>>): List<Pair<String, List<Pair<Long, Long>>>> {
    val starts = HashMap<String, Long>()
    for (p in pieces) starts.putIfAbsent(p.first, p.second)
    // Consecutive spans from one file group into one entry, but a file
    // whose spans are interrupted by another file's span appears again
    // later: grouping every span by path played the later span before
    // the interrupting one (a piece stamped closed after its successor
    // had already ended covers again once the successor runs out).
    val spans = ArrayList<Triple<String, Long, Long>>()
    var t = start
    while (t < end) {
      // Overlapping spans (a piece stamped closed after its successor
      // started): the latest-starting covering piece is the one whose
      // file actually holds t — the earlier one's offset runs past its
      // real frames and the successor's footage was skipped entirely.
      val piece = pieces.filter { t >= it.second && t < it.third }.maxByOrNull { it.second }
      if (piece == null) {
        // A gap in the recording: jump to the next piece that starts, or give up.
        val next = pieces.map { it.second }.filter { it > t }.minOrNull() ?: break
        t = next
        continue
      }
      // Stop where the next piece starts, not only at this piece's stamped
      // end: a piece stamped closed after its successor started would
      // otherwise claim the successor's whole span on paper, and the cut
      // ran off its real frames and lost the successor's action. Once the
      // successor runs out, this piece covers again (the loop re-picks it).
      val takeover = pieces.map { it.second }.filter { it > t }.minOrNull() ?: Long.MAX_VALUE
      val to = minOf(end, piece.third, takeover)
      if (to > t) spans.add(Triple(piece.first, t, to))
      t = to
    }
    // Interior slivers (<=300 ms) are dropped: cutting one replays its
    // keyframe pre-roll over the neighbouring span. The FIRST and LAST
    // spans are kept however short — dropping the last one truncated
    // the replay just before the shot it was showing. A window made
    // ONLY of short spans (rapid piece restarts) keeps every span:
    // first+last alone was a half-second jump-cut with the shot's
    // run-up missing from the middle.
    val kept = if (spans.all { it.third - it.second <= 300 }) {
      spans
    } else {
      spans.filterIndexed { index, span ->
        index == 0 || index == spans.lastIndex || span.third - span.second > 300
      }
    }
    val out = ArrayList<Pair<String, MutableList<Pair<Long, Long>>>>()
    for (span in kept) {
      val base = starts[span.first] ?: span.second
      val last = out.lastOrNull()
      if (last != null && last.first == span.first) {
        last.second.add(Pair(span.second - base, span.third - base))
      } else {
        out.add(Pair(span.first, arrayListOf(Pair(span.second - base, span.third - base))))
      }
    }
    return out.map { (path, ranges) -> Pair(path, ranges.toList()) }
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
    // Only the newest piece can still be finishing its muxer — it is the
    // one this replay just closed. An older unreadable piece is dead for
    // good; waiting the full waitMs for it on every attempt delayed
    // every replay by seconds whenever one bad piece sat in the window.
    // "Newest" is the latest end OR the latest start: a predecessor
    // stamped closed after its successor ended carries the latest end
    // on paper, and waiting only for it dropped the successor — the
    // piece this replay actually just closed, still finishing — from
    // the cut without any wait at all.
    val newestEnd = pieces.maxOfOrNull { it.third } ?: return ready
    val latestStart = pieces.maxOf { it.second }
    var pending = pieces
    // The waited-for piece becomes readable last and was appended after
    // pieces that were ready at once: the returned order no longer
    // matched the history, and sourceParts' per-path base (first entry
    // wins) and same-start tie-breaks read that order. Hand back the
    // ready pieces in the order they were given.
    fun inGivenOrder(): List<Triple<String, Long, Long>> {
      val readySet = java.util.Collections.newSetFromMap(
        java.util.IdentityHashMap<Triple<String, Long, Long>, Boolean>(),
      )
      readySet.addAll(ready)
      return pieces.filter { it in readySet }
    }
    while (true) {
      val still = ArrayList<Triple<String, Long, Long>>()
      for (p in pending) {
        if (Highlights.isReadable(p.first)) ready.add(p)
        else if (p.third == newestEnd || p.second == latestStart) still.add(p)
      }
      if (still.isEmpty() || System.currentTimeMillis() >= deadline) return inGivenOrder()
      pending = still
      try {
        Thread.sleep(150)
      } catch (_: InterruptedException) {
        return inGivenOrder()
      }
    }
  }

  private fun replayFailureMessage(e: Exception): String {
    val reason = e.message?.takeIf { it.isNotBlank() } ?: e.javaClass.simpleName
    return if (reason == replayNotReady) "Replay cut failed: no playable video in the requested interval."
      else "Replay cut failed: $reason"
  }

  /** Retry shorter cuts only around the requested play. Never substitute a later delivery. */
  private fun cutAndPlay(seconds: Int, generation: Int, endAt: Long) {
    // endAt is a snapshot taken on the main thread: this cut runs on a
    // background thread, and a Hide + fresh ask in the meantime rewrites
    // the shared replay* fields — reading them here cut the new moment
    // under the old generation, and writing the plain-label reset here
    // erased the new showing's SIX/WICKET label. (The re-cut seconds are
    // stamped by the call site on main — see noteReplayCut.)
    // The ladder (waits for finishing pieces, retries, fallbacks) can
    // honestly take longer than the ask's first prepare window on a weak
    // phone: give the cut its own generous bound instead of the watchdog
    // failing a replay that was about to succeed.
    // Guarded: this post sits before the cut's try, so a throw killed
    // the cut thread with replayBusy claimed and no failure reported.
    try {
      main.post {
        if (generation == replayGeneration && replayBusy && replayPlayer == null) {
          armReplayWatchdog(generation, 45_000)
        }
      }
    } catch (_: Exception) {
    }
    var lastError: Exception? = null
    try {
      // Sweep stale replay temps (a killed app leaves them; the cache must
      // not fill with old cuts until the next cut cannot write).
      try {
        val cutoff = System.currentTimeMillis() - 3_600_000
        context.cacheDir.listFiles { f -> f.name.startsWith("replay-") && f.lastModified() < cutoff }
          ?.forEach { it.delete() }
      } catch (_: Exception) {
      }
      val history = synchronized(pieceHistory) { ArrayList(pieceHistory) }
      val piece = history.lastOrNull() ?: throw IllegalStateException(unavailable())
      val earliest = history.first().second
      val target = if (endAt > 0L) endAt else piece.third
      // Allow a small encoder tail at a live tap. Include the event itself:
      // the clean camera feed contains no graphic to trim away.
      val holder = ReplayTiming.holder(history, target)
        ?: throw IllegalStateException(recordingProblem ?: "This moment falls outside the saved camera footage.")
      var end = ReplayTiming.end(holder, target)
      var start = end - seconds * 1000L
      // A moment near the recording's start: extend forward (never past a
      // few seconds after the ball) so the clip is watchable, not a sliver
      // the player rejects.
      if (end - start < 3_000 || start < earliest) {
        val forwardCap = minOf(holder.third, target + 3_000L)
        end = maxOf(end, minOf(forwardCap, maxOf(start, earliest) + 3_000))
        start = minOf(start, end - 1_000)
      }
      val attempts = ArrayList<Pair<Pair<Long, Long>, Long>>()
      fun addAttempt(a: Long, b: Long, waitMs: Long) {
        if (b - a < 400) return
        if (attempts.none { it.first.first == a && it.first.second == b && it.second == waitMs }) {
          attempts.add(Pair(a, b) to waitMs)
        }
      }
      addAttempt(start, end, 2_500)
      addAttempt(start, end, 4_500)
      addAttempt(maxOf(start, holder.second), minOf(end, holder.third), 2_500)
      addAttempt(end - 5_000, end, 2_500)
      var attemptNo = 0
      for ((window, waitMs) in attempts) {
        attemptNo++
        if (generation != replayGeneration) return
        // The duplicate full-window attempt is the wait-and-retry: give a
        // finishing muxer its breath before re-reading the pieces.
        if (attemptNo == 2) {
          try {
            Thread.sleep(700)
          } catch (_: InterruptedException) {
            return
          }
        }
        val overlapping = history.filter { it.third > window.first && it.second < window.second }
        val pieces = readablePieces(overlapping, waitMs)
        if (holder !in pieces) {
          val file = java.io.File(holder.first)
          lastError = IllegalStateException(when {
            !file.exists() -> "Recording file is missing."
            file.length() == 0L -> "Recording file is empty."
            else -> recordingProblem ?: "Android could not read the MP4 video track."
          })
          continue
        }
        val parts = sourceParts(window.first, window.second, pieces)
        if (parts.isEmpty()) {
          lastError = IllegalStateException(replayNotReady)
          continue
        }
        val out = java.io.File(
          context.cacheDir,
          "replay-$generation-$attemptNo-${System.nanoTime()}.mp4",
        ).absolutePath
        try {
          Highlights.makeReplay(parts, out, holder.first, target - holder.second)
          // Verify before playing: a cut that produced an unreadable or
          // near-empty file is a failed attempt, not a replay.
          val outFile = java.io.File(out)
          val duration = Highlights.durationMs(out)
          if (!outFile.exists() || outFile.length() <= 0L || !Highlights.isReadable(out) ||
            (duration in 0..300)
          ) {
            throw IllegalStateException(replayNotReady)
          }
        } catch (e: Exception) {
          lastError = e
          try { java.io.File(out).delete() } catch (_: Exception) {}
          continue
        }
        val showCut = Runnable {
          if (generation == replayGeneration && replayMeasureOnly) {
            // The app samples motion out of the clip and deletes it;
            // the stale-temp sweep owns it if the app never does.
            replayTempPath = null
            try { onReplay(mapOf("state" to "measure-clip", "path" to out)) } catch (_: Exception) {}
            endReplay()
          } else if (generation == replayGeneration) {
            replayTempPath = out
            play(out, generation)
          } else {
            try { java.io.File(out).delete() } catch (_: Exception) {}
          }
        }
        // A post throw here fell into the cut's catch and reported a
        // good cut as failed (or died there): show it inline instead.
        try { main.post(showCut) } catch (_: Exception) {
          try { showCut.run() } catch (_: Exception) {}
        }
        return
      }
      throw lastError ?: IllegalStateException(replayNotReady)
    } catch (e: Exception) {
      val failCut = Runnable {
        if (generation != replayGeneration) return@Runnable
        endReplay(replayFailureMessage(e))
      }
      // The failure report is the only thing that frees replayBusy
      // before the watchdog: a post throw must not swallow it.
      try { main.post(failCut) } catch (_: Exception) {
        try { failCut.run() } catch (_: Exception) {}
      }
    }
  }

  /** Plays the replay over the camera picture (on screen and in the live; the clean local recording keeps the camera picture underneath). */
  private fun play(path: String, generation: Int) {
    replayCurrentPath = path
    replayEnding = false
    // The wipe/moment animation is timed too: if it never reaches its
    // cover point, the watchdog retries the play stage instead of the
    // replay sitting in "preparing" until the long prepare timeout.
    armReplayWatchdog(generation, 8_000)
    val atCover: () -> Unit = {
      if (generation == replayGeneration) startReplayVideo(path, generation)
      else if (path == replayTempPath) try { java.io.File(path).delete() } catch (_: Exception) {}
      // A file-mode reel belongs to JS and is replayed in a cycle: never delete it.
    }
    val kind = MomentTiming.kindOf(replayLabel, replayHow)
    if (kind != null) runMoment(kind, false, atCover = atCover)
    else runStinger(replayLabel, "REPLAY", replayColour, replayAccent, atCover = atCover)
  }

  /** Fits the replay picture into the stream frame, cropped to fill: a
   *  piece recorded after an encoder step-down (or a highlights reel cut
   *  from one) is a different size/aspect than the frame now, and a plain
   *  100×100 stretch distorted it. Same aspect = exactly 100×100. */
  private fun fitReplayVideo(width: Int, height: Int) {
    if (width <= 0 || height <= 0) return
    val filter = replayFilter ?: return
    val frameWidth = if (frameUpright) size.second else size.first
    val frameHeight = if (frameUpright) size.first else size.second
    if (frameWidth <= 0 || frameHeight <= 0) return
    val scale = maxOf(frameWidth.toFloat() / width, frameHeight.toFloat() / height)
    val scaleX = 100f * width * scale / frameWidth
    val scaleY = 100f * height * scale / frameHeight
    filter.setScale(scaleX, scaleY)
    filter.setPosition((100f - scaleX) / 2f, (100f - scaleY) / 2f)
  }

  private fun startReplayVideo(path: String, generation: Int) {
    if (generation != replayGeneration || released) return
    // One player per showing: a duplicate start (a wipe cover callback
    // arriving twice) must not orphan the first player/filter pair.
    if (replayPlayer != null) return
    replayFilter?.let {
      try {
        camera.getGlInterface().removeFilter(it)
      } catch (_: Exception) {
      }
    }
    replayFilter = null
    // Surface-ready and MediaPlayer prepare are both timed: if either never
    // answers (GL chain stalled, unreadable file), the watchdog fails the
    // replay cleanly instead of leaving replayBusy stuck forever.
    armReplayWatchdog(generation, 10_000)
    // A replay covers the picture: hide the second angle while it plays (it is
    // drawn at the same level), and bring it back when the replay ends.
    if (feedFilter?.alpha == 1f) {
      feedFilter?.alpha = 0f
      restoreFeedAfterReplay = true
    }
    try {
      lateinit var filter: SurfaceFilterRender
      filter = SurfaceFilterRender(object : SurfaceFilterRender.SurfaceReadyCallback {
        override fun surfaceReady(texture: SurfaceTexture) {
        postMainOrInline {
          if (generation != replayGeneration || replayFilter !== filter) {
            // Stale surface (a retry/repeat already replaced this filter):
            // remove THIS filter only. Removing replayFilter here took
            // the new showing's filter out of the chain, and binding a
            // player to this orphaned texture played the replay
            // invisibly while every state said "playing".
            try { camera.getGlInterface().removeFilter(filter) } catch (_: Exception) {}
            return@postMainOrInline
          }
          val existing = replayPlayer
          if (existing != null) {
            // Same filter re-chained on a new GL surface: rebind the
            // playing player to the live texture instead of leaving it
            // drawing into the dead one (invisible replay, state said
            // "playing", until the playing watchdog ended it).
            if (texture !== replayTexture) {
              val surface = Surface(texture)
              try {
                existing.setSurface(surface)
                try { replaySurface?.release() } catch (_: Exception) {}
                replaySurface = surface
                replayTexture = texture
              } catch (_: Exception) {
                // setSurface threw: the old surface stays installed and
                // the new one was nobody's to release — it leaked.
                if (replaySurface !== surface) try { surface.release() } catch (_: Exception) {}
              }
            }
            return@postMainOrInline
          }
          try {
            val player = MediaPlayer()
            replayPlayer = player
            val surface = Surface(texture)
            replaySurface = surface
            replayTexture = texture
            player.setSurface(surface)
            player.setDataSource(path)
            player.setVolume(0f, 0f)
            player.setOnVideoSizeChangedListener { current, width, height ->
              if (current === replayPlayer) fitReplayVideo(width, height)
            }
            player.setOnPreparedListener { ready ->
              if (generation != replayGeneration || replayPlayer !== ready) {
                try { ready.release() } catch (_: Exception) {}
                return@setOnPreparedListener
              }
              // Hide arrived while preparing: the out-wipe (timed by its
              // watchdog) owns the ending — starting here flashed the
              // hidden replay and its sound before teardown.
              if (replayEnding) return@setOnPreparedListener
              try {
                fitReplayVideo(ready.videoWidth, ready.videoHeight)
                // A phone whose decoder refuses 0.5x must still show the
                // replay at normal speed, not fail it three times over.
                var slowApplied = false
                if (replaySlow) {
                  try {
                    ready.playbackParams = PlaybackParams().setSpeed(0.5f)
                    slowApplied = true
                  } catch (_: Exception) {
                  }
                }
                repaint()
                ready.start()
                // The replay's sound failing is told, like an ad's: a
                // recording whose audio track exists but cannot be
                // decoded (onFailed), or a feed that would not start,
                // played silently with no word — the scorer believed
                // viewers heard it. A recording with no audio track at
                // all reports through onEnded (silent by nature), and
                // slow motion is silent by design: neither warns.
                val replayAudioStartedFeed = !slowApplied && fileAudio.start(path, onEnded = {
                  postMainOrInline {
                    if (!released && replayPlayer === ready) {
                      // This replay's audio is over: clear the flag, or
                      // teardown later stopped whatever sound (a graphic
                      // sting, an ad) had taken the feed since.
                      replayAudioStarted = false
                      applyMic()
                    }
                  }
                }, onFailed = {
                  postMainOrInline {
                    if (!released && replayPlayer === ready) {
                      replayAudioStarted = false
                      applyMic()
                      try { onReplay(mapOf("state" to "noaudio", "message" to "This video is playing without its sound — this phone could not read the recording's audio.")) } catch (_: Exception) {}
                    }
                  }
                })
                if (replayAudioStartedFeed) {
                  replayAudioStarted = true
                  applyMic()
                } else {
                  // No feed of this replay's (slow motion, or the feed
                  // would not start): starting it already retired any
                  // sting that held the mic path open, so re-apply the
                  // mic choice — otherwise a mic-off scorer's mic stayed
                  // enabled and leaked into the stream and the clean file.
                  applyMic()
                  // Guarded (like "playing" below): these emits sit inside
                  // the prepared try, so a dispatcher throw was caught as a
                  // player failure and failReplay tore down a replay that
                  // was already playing.
                  if (!slowApplied) {
                    try { onReplay(mapOf("state" to "noaudio", "message" to "This video is playing without its sound — this phone could not read the recording's audio.")) } catch (_: Exception) {}
                  }
                }
                // Playing watchdog: duration at the replay's speed plus a
                // generous margin. A player that stalls without completing
                // or erroring is ended (and the queued ask shown) instead
                // of blocking every later replay.
                var durationMs = try { ready.duration.toLong() } catch (_: Exception) { -1L }
                if (durationMs <= 0) durationMs = Highlights.durationMs(path)
                val playingMs = if (durationMs > 0) {
                  (durationMs * if (slowApplied) 2 else 1) + 10_000
                } else if (replayFileMode) {
                  // A break-highlights reel can run minutes; an unknown
                  // duration must not cut it at an arbitrary two minutes.
                  900_000L
                } else {
                  120_000L
                }
                armReplayWatchdog(generation, playingMs, playing = true)
                try { onReplay(mapOf("state" to "playing", "path" to path)) } catch (_: Exception) {}
              } catch (e: Exception) {
                failReplay(e.message ?: "Replay video could not be started.", generation)
              }
            }
            // At the end the wipe comes back, and the camera returns under it.
            player.setOnCompletionListener {
              if (generation != replayGeneration || replayPlayer !== it) return@setOnCompletionListener
              replayEnding = true
              // The video is done; its audio tail must not play on over
              // the out-wipe (or the watchdog when the wipe stalls).
              stopReplayAudio()
              // The out-wipe is timed: if it never covers, end anyway.
              armReplayWatchdog(generation, 6_000, playing = true)
              val kind = MomentTiming.kindOf(replayLabel, replayHow)
              // Generation-guarded (see the Hide path): a stale out-wipe
              // cover must never end a newer showing.
              if (kind != null) runMoment(kind, true) {
                if (generation == replayGeneration) endReplay()
              } else runStinger(replayLabel, "", replayColour, replayAccent, atCover = {
                if (generation == replayGeneration) endReplay()
              })
            }
            player.setOnErrorListener { _, what, extra ->
              if (generation == replayGeneration && replayPlayer === player) {
                failReplay("Replay video could not be played (error $what/$extra).", generation)
              }
              true
            }
            player.prepareAsync()
          } catch (e: Exception) {
            failReplay(e.message ?: "Replay video could not be prepared.", generation)
          }
        }
        }
      })
      replayFilter = filter
      // Above the grade filters (a replay is a recording of the already-graded
      // camera picture, so grading it again would double the effect) and under the
      // scoreboard filter, so the score (and the REPLAY tag) stay on top.
      // The +1 is the recording tap at the bottom of the chain.
      camera.getGlInterface().addFilter(graphicInsertIndex(), filter)
      filter.setScale(100f, 100f)
      filter.setPosition(0f, 0f)
    } catch (e: Exception) {
      failReplay(e.message ?: "Replay video could not be started.", generation)
    }
  }

  private fun endReplay(failure: String? = null) {
    // Terminal for this showing: bump the generation so a late wipe
    // cover, cut or surface callback from it can never start a player
    // after "ended"/"failed" already went to the app. (The out-wipe
    // animation itself keeps drawing its reveal; only its callbacks
    // are retired.) The queued ask, if any, starts a fresh generation.
    replayGeneration++
    try { disarmReplayWatchdog() } catch (_: Exception) {}
    try { teardownReplayPlayer() } catch (_: Exception) {}
    val tempPath = replayTempPath
    replayTempPath = null
    // Guarded: this post sat before replayBusy=false, the emit and
    // the queued-ask drain — a throw wedged every later replay.
    if (tempPath != null) {
      try {
        main.postDelayed({ java.io.File(tempPath).delete() }, 10_000)
      } catch (_: Exception) {
        try { java.io.File(tempPath).delete() } catch (_: Exception) {}
      }
    }
    replayCurrentPath = null
    replayBusy = false
    // A cancelled wipe leaves its last frame in the overlay bitmap and
    // the ticker may already have stopped: repaint so the scoreboard
    // picture comes back at once. (A still-running out-wipe keeps
    // repainting itself over this.)
    try { repaint() } catch (_: Exception) {}
    // Guarded like the record emits: a dispatcher throw here skipped
    // the queued ask's drain and lost it.
    if (failure != null) try { android.util.Log.w("MoosaReplay", failure) } catch (_: Exception) {}
    val measureOnly = replayMeasureOnly
    replayMeasureOnly = false
    try {
      if (measureOnly) {
        if (failure != null) onReplay(mapOf("state" to "measure-failed", "message" to failure))
      } else if (failure == null) onReplay(mapOf("state" to "ended"))
      else onReplay(mapOf("state" to "failed", "message" to failure))
    } catch (_: Exception) {
    }
    drainPendingReplay()
  }

  /** Shows the queued ask, if any: a tap during preparing/playing is
   *  honoured as soon as the current replay ends or fails. */
  private fun drainPendingReplay() {
    val pending = pendingReplayAsk ?: return
    pendingReplayAsk = null
    if (released) return
    val epoch = replayCancelEpoch
    val drain = Runnable {
      // Hide arrived after the drain took the ask: it stays hidden.
      if (epoch != replayCancelEpoch) return@Runnable
      if (released || replayBusy || replayPlayer != null) {
        // Something else started in between: keep it queued for its end.
        if (pendingReplayAsk == null) pendingReplayAsk = pending
        return@Runnable
      }
      // The ask string is already the prop's value; clear the dedupe mark
      // so applying it is not mistaken for a re-delivery.
      replayAsk = ""
      setReplayAsk(pending)
    }
    // The ask was already taken out of pendingReplayAsk above: a post
    // throw lost the queued replay outright. Run it inline instead.
    try { main.post(drain) } catch (_: Exception) {
      try { drain.run() } catch (_: Exception) {}
    }
  }

  private var brightnessOffset = 0f

  /*
   * The camera grade (the app's Adjust panel), applied to the camera picture
   * only: ONE combined filter (GradeFilterRender — six separate full-frame
   * filters, drawn for preview, encoder and the recording tap, were a major
   * heat source) sitting well under the replay / sponsor-ad / scoreboard
   * filters, so grading the picture never washes out the graphics laid over
   * it. The stored values are already mapped from the panel's sliders by the
   * app; they are re-applied every time attachOverlay() recreates the filter.
   */
  private var gradeFilter = GradeFilterRender()
  private var gradeExposure = 0f
  private var gradeContrast = 1f
  private var gradeHighlights = 0f
  private var gradeShadows = 0f
  private var gradeSaturation = 1f
  private var gradeTemperature = 0.5f

  /**
   * JSON of the native grade values {brightness, exposure, highlights, shadows,
   * contrast, saturation, temperature} from the app's Adjust panel; brightness
   * rides the same path as the old brightness prop. Applies live, while streaming too.
   */
  fun setGrade(json: String) {
    val j = try {
      JSONObject(json)
    } catch (_: Exception) {
      return
    }
    if (j.has("brightness")) setBrightness(j.optDouble("brightness", 1.0).toFloat())
    // Non-finite keeps the previous value: coerceIn(NaN) is NaN, and
    // storing it meant every later applyGrade re-offered NaN (the
    // filter's own guard kept the picture, the stored grade was lost).
    fun gradeValue(key: String, fallback: Double, lo: Float, hi: Float, previous: Float): Float {
      val v = j.optDouble(key, fallback).toFloat()
      return if (v.isFinite()) v.coerceIn(lo, hi) else previous
    }
    gradeExposure = gradeValue("exposure", 0.0, -2f, 2f, gradeExposure)
    gradeContrast = gradeValue("contrast", 1.0, 0f, 2f, gradeContrast)
    gradeHighlights = gradeValue("highlights", 0.0, -1f, 1f, gradeHighlights)
    gradeShadows = gradeValue("shadows", 0.0, -1f, 1f, gradeShadows)
    gradeSaturation = gradeValue("saturation", 1.0, 0f, 2f, gradeSaturation)
    gradeTemperature = gradeValue("temperature", 0.5, 0f, 1f, gradeTemperature)
    applyGrade()
  }
  /** Pushes every stored grade value into the combined filter. */
  private fun applyGrade() {
    gradeFilter.setBrightness(brightnessOffset)
    gradeFilter.setExposure(gradeExposure)
    gradeFilter.setContrast(gradeContrast)
    gradeFilter.setHighlights(gradeHighlights)
    gradeFilter.setShadows(gradeShadows)
    gradeFilter.setSaturation(gradeSaturation)
    gradeFilter.setTemperature(gradeTemperature)
  }

  private val onAdVideo = dispatcher("onAdVideo")
  private var adVideoPlayer: MediaPlayer? = null
  private var adVideoFilter: SurfaceFilterRender? = null
  private var adBackdrop: ImageObjectFilterRender? = null
  private var adVideoGeneration = 0
  private var lastAdVideoId = ""
  /** Texture the ad player is bound to (see replayTexture): a re-chained
   *  ad filter gets a new texture, and creating a second player for it
   *  orphaned the first (still playing, still feeding its sound). */
  private var adTexture: SurfaceTexture? = null
  /** True only while this ad owns the file-audio feed (see
   *  replayAudioStarted): ad teardown must not stop a replay's or a
   *  graphic sting's sound it never started. */
  private var adAudioStarted = false
  private var adWatchdog: Runnable? = null

  /* ---- mirror live ---------------------------------------------------------------------
   * The other phone's Facebook/YouTube live shown full-frame on this
   * phone's stream (FAISAL, 2026-12-15), like a sponsor ad video that
   * never ends: one scoring on the source phone, this phone only
   * re-streams the picture (scoreboard already burned in) to the other
   * platform. Mirror owns the frame while it is on: ads and replays
   * refuse with a plain message instead of fighting it, and its sound
   * replaces the mic through FileAudioFeed's external mode.
   */
  private val onMirror = dispatcher("onMirror")
  private var mirrorPlayer: MirrorPlayer? = null
  private var mirrorFilter: SurfaceFilterRender? = null
  private var mirrorBackdrop: ImageObjectFilterRender? = null
  private var mirrorTexture: SurfaceTexture? = null
  private var mirrorGeneration = 0
  private var lastMirrorId = ""
  /** Last mirror video size: a re-chained filter / frame-size change
   *  re-fits from this instead of waiting for a size change that may
   *  never come (the picture stayed stretched after a quality flip). */
  private var mirrorVideoW = 0
  private var mirrorVideoH = 0
  private var mirrorSurfaceTimeout: Runnable? = null
  /** Last mirror ask, kept so a WhatsApp trip can resume the same
   *  mirror on return without the app re-sending the prop. */
  private var mirrorUrl = ""
  private var mirrorLoop = false
  private var mirrorUserAgent = ""
  private var mirrorAudioUrl = ""
  /** Mirror decoder stopped because the surface died while NOT
   *  streaming (app backgrounded): resume on the next surface. */
  private var mirrorSuspended = false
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
  /** Bumped whenever the receiver is stopped/replaced: a retired
   *  receiver's posted callbacks (its lost/connected landing after a
   *  port change) must not claim or drop the new receiver's feed —
   *  a stale "lost" removed the live filter and nothing re-fired
   *  "connected" until the sender dropped and returned. */
  private var feedGeneration = 0
  private var feedFilter: SurfaceFilterRender? = null
  /** True only while the feed filter is actually in the GL chain (a sender is connected). */
  private var feedInChain = false
  private var feedListenPort = 0
  /** The LAN feed key the current receiver challenges with (issue 12). */
  private var feedListenAuth = ""
  private var feedAngle = 1
  private var feedConnected = false
  private var feedWidth = 0
  private var feedHeight = 0
  private var feedRotation = 0
  private var feedAngleAsk = ""
  private var pendingAngle2 = false
  private var restoreFeedAfterReplay = false
  private var lastFeedStatsAt = 0L
  /** Signalling that arrived before the receiver existed. */
  private val pendingFeedSignals = ArrayList<String>()

  /** WebRTC signalling from Camera 2 (via MQTT), for the internet road. */
  fun setFeedSignal(json: String) {
    try {
      val receiver = feedReceiver
      if (receiver != null) receiver.setSignal(json)
      else if (pendingFeedSignals.size < 64) pendingFeedSignals.add(json)
    } catch (_: Throwable) {
    }
  }

  /** "1|id" / "2|id" from the app: which camera angle is live (a new id applies it once). */
  fun setAngle(value: String) {
    // Throwable, not Exception: a GL/native Error on the Use camera 2
    // tap must report, never take the app down (FAISAL, 2026-12-18).
    try { setAngleGuarded(value) } catch (_: Throwable) {
      try { onFeed(mapOf("state" to "failed", "angle" to feedAngle, "message" to "Camera 2 switch nahi hua — dobara try karen")) } catch (_: Throwable) {}
    }
  }

  private fun setAngleGuarded(value: String) {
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
        try { onFeed(mapOf("state" to "failed", "angle" to 1, "message" to "Camera 2 is not connected yet")) } catch (_: Exception) {}
      }
      return
    }
    pendingAngle2 = false
    applyFeedAngle(1)
  }

  // feedAngle (and the caller's feedAngleAsk/pendingAngle2 claim) is
  // taken before this emit: a dispatcher throw escaped setAngle and,
  // in onFeedLost, skipped removing the feed filter from the chain.
  // Every onFeed emit is guarded for the same reason.
  private fun applyFeedAngle(angle: Int) {
    feedAngle = angle
    // Alpha only on a filter actually in the GL chain: touching a
    // released/not-yet-chained filter on the switch tap is a native
    // crash shape, and alpha 1 over no picture is black either way.
    try { feedFilter?.alpha = if (angle == 2 && feedConnected && feedInChain) 1f else 0f } catch (_: Throwable) {}
    try { onFeed(mapOf("state" to "angle", "angle" to angle)) } catch (_: Throwable) {}
  }

  /** JSON {port, auth}: listen on the LAN for the second camera's feed (main camera only). */
  fun setFeedListen(json: String) {
    val parsed = try {
      JSONObject(json)
    } catch (_: Exception) {
      null
    }
    val port = parsed?.optInt("port", 0) ?: 0
    // The join-secret-derived feed key (issue 12): a changed secret
    // restarts the receiver so it challenges under the new key, and no
    // key means the receiver never opens the LAN port (fail closed).
    val auth = parsed?.optString("auth", "")?.trim() ?: ""
    if (port == feedListenPort && auth == feedListenAuth) return
    // Out-of-range claimed the port and the receiver's error left it
    // claimed, so the same prop never retried: treat as no listen.
    feedListenPort = if (port in 1..65535) port else 0
    feedListenAuth = auth
    try { stopFeedReceiver() } catch (_: Exception) {}
    if (feedListenPort <= 0) return
    val generation = feedGeneration
    val receiver = CameraFeedReceiver(object : CameraFeedReceiver.Callbacks {
      override fun onFeedConnected(width: Int, height: Int, rotation: Int) {
        postMainOrInline {
          if (generation != feedGeneration) return@postMainOrInline
          feedWidth = width
          feedHeight = height
          feedRotation = rotation
          feedConnected = true
          // The filter joins the chain only now that a sender is really
          // here: listening alone must not cost a full-frame GL pass twice
          // per frame (preview + encoder) for the whole match.
          ensureFeedFilterInChain()
          fitFeed()
          if (pendingAngle2) {
            pendingAngle2 = false
            applyFeedAngle(2)
          }
          try { onFeed(mapOf("state" to "connected", "angle" to feedAngle)) } catch (_: Exception) {}
        }
      }

      override fun onFeedStats(fps: Int, kbps: Int, longestGapMs: Long) {
        postMainOrInline {
          if (generation != feedGeneration) return@postMainOrInline
          // The connect-time chain add can fail (camera not
          // previewing yet, a transient GL refusal) and nothing
          // retried it: feedConnected stayed claimed, angle 2
          // selected, and the main picture showed under its name
          // until the sender dropped and returned. Stats prove
          // frames are still arriving — re-ensure the chain.
          if (feedConnected && !feedInChain) {
            ensureFeedFilterInChain()
            fitFeed()
          }
          val now = System.currentTimeMillis()
          if (now - lastFeedStatsAt < 2000) return@postMainOrInline
          lastFeedStatsAt = now
          try { onFeed(mapOf("state" to "stats", "angle" to feedAngle, "fps" to fps, "kbps" to kbps, "gapMs" to longestGapMs)) } catch (_: Exception) {}
        }
      }

      override fun onFeedLost(message: String) {
        postMainOrInline {
          if (generation != feedGeneration) return@postMainOrInline
          feedConnected = false
          // The feed is gone while it is live: back to this camera at once.
          // Viewers see the main angle, never a black or frozen picture.
          if (feedAngle == 2) try { applyFeedAngle(1) } catch (_: Exception) {}
          // Out of the chain until a sender returns (see onFeedConnected).
          removeFeedFilterFromChain()
          try { onFeed(mapOf("state" to "lost", "angle" to 1, "message" to message)) } catch (_: Exception) {}
        }
      }

      override fun onFeedError(message: String) {
        postMainOrInline { if (generation == feedGeneration) try { onFeed(mapOf("state" to "failed", "angle" to feedAngle, "message" to message)) } catch (_: Throwable) {} }
      }

      override fun onFeedSignal(json: String) {
        postMainOrInline { if (generation == feedGeneration) try { onFeed(mapOf("state" to "signal", "angle" to feedAngle, "message" to json)) } catch (_: Throwable) {} }
      }
    }, auth)
    feedReceiver = receiver
    // The internet road beside the LAN listener: Camera 2 on a
    // different network reaches this phone over WebRTC instead.
    // Lazy — only the context is remembered here; the native WebRTC
    // library loads when Camera 2's first signal arrives (setSignal
    // below replays anything queued), never on camera open.
    try { receiver.prepareRtc(context) } catch (_: Throwable) {}
    for (json in pendingFeedSignals) try { receiver.setSignal(json) } catch (_: Throwable) {}
    pendingFeedSignals.clear()
    // No GL filter yet: it is created and chained when a sender connects
    // (ensureFeedFilterInChain), so a match with no second camera pays
    // nothing for the feature beyond the listening socket.
    receiver.start(port)
  }

  /** Creates the feed filter (fresh, so its Surface binds cleanly) and puts it
   *  at index 1: above the recording tap (index 0, whose input must stay the
   *  main camera's own picture), under the grade filter. The decoder gets its
   *  Surface from the surfaceReady callback and reconfigures onto it; the
   *  sender's next keyframe (SPS/PPS re-sent before it) brings the picture up. */
  private fun ensureFeedFilterInChain(atIndex: Int? = null) {
    if (feedInChain) return
    val receiver = feedReceiver ?: return
    // Reuse a filter whose addFilter failed last time: creating a
    // fresh one overwrote it unremoved, and its surfaceReady could
    // still attach an orphan texture to the receiver over the
    // live one. (attachOverlay nulls feedFilter after clearFilters
    // releases it, so a cleared filter is never reused here.)
    val existingFilter = feedFilter
    if (existingFilter != null) {
      try {
        val gl = camera.getGlInterface()
        gl.addFilter(atIndex ?: if (gl.filtersCount() > 0) 1 else 0, existingFilter)
        existingFilter.setScale(100f, 100f)
        existingFilter.setPosition(0f, 0f)
        existingFilter.alpha = if (feedAngle == 2 && feedConnected) 1f else 0f
        feedInChain = true
      } catch (_: Exception) {
      }
      return
    }
    lateinit var filter: SurfaceFilterRender
    filter = SurfaceFilterRender(object : SurfaceFilterRender.SurfaceReadyCallback {
      override fun surfaceReady(texture: SurfaceTexture) {
        postMainOrInline {
          // Identity, like the replay/ad filters: a retired filter's
          // late surfaceReady (feed lost, then a sender returned and a
          // fresh filter chained) attached its dead texture over the
          // live filter's Surface — the decoder rendered into a filter
          // no longer in the chain and Camera 2 stayed black while
          // every state said connected. A replaced receiver likewise.
          if (feedFilter !== filter || feedReceiver !== receiver) return@postMainOrInline
          try {
            receiver.attachSurface(Surface(texture), texture)
          } catch (_: Exception) {
          }
        }
      }
    })
    feedFilter = filter
    try {
      val gl = camera.getGlInterface()
      gl.addFilter(atIndex ?: if (gl.filtersCount() > 0) 1 else 0, filter)
      filter.setScale(100f, 100f)
      filter.setPosition(0f, 0f)
      filter.alpha = if (feedAngle == 2 && feedConnected) 1f else 0f
      feedInChain = true
    } catch (_: Exception) {
      // The camera is not previewing yet: attachOverlay() chains the filter
      // (and its Surface) when the preview starts, so the feed still comes up.
    }
  }

  private fun removeFeedFilterFromChain() {
    feedFilter?.let {
      try { it.alpha = 0f } catch (_: Exception) {}
      try {
        camera.getGlInterface().removeFilter(it)
      } catch (_: Exception) {
      }
    }
    feedFilter = null
    feedInChain = false
  }

  private fun stopFeedReceiver() {
    feedGeneration++
    try {
      feedReceiver?.stop()
    } catch (_: Exception) {
    }
    feedReceiver = null
    removeFeedFilterFromChain()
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
    try {
      filter.setScale(scaleX, scaleY)
      filter.setPosition((100f - scaleX) / 2f, (100f - scaleY) / 2f)
      filter.rotation = feedRotation
      filter.alpha = if (feedAngle == 2 && feedConnected && feedInChain) 1f else 0f
    } catch (_: Throwable) {
    }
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

  /** An ad must never wedge on stream: its black matte joins the chain
   *  at once, so a surface/prepare that never answers (the replay
   *  player's hung-prepare case) left a black picture over the camera
   *  for the rest of the match, and a player that stalls without
   *  completing or erroring froze the ad there the same way — the ad
   *  path had no watchdog at all, in native or in the app. Preparing
   *  fails plainly; playing ends like a finished ad. */
  private fun armAdWatchdog(generation: Int, timeoutMs: Long, playing: Boolean = false) {
    adWatchdog?.let { try { main.removeCallbacks(it) } catch (_: Exception) {} }
    val r = Runnable {
      if (generation != adVideoGeneration || released) return@Runnable
      if (playing) {
        endAdVideo(notify = true)
      } else {
        endAdVideo(notify = false)
        try { onAdVideo(mapOf("state" to "failed", "message" to "Could not play video ad")) } catch (_: Exception) {}
      }
    }
    adWatchdog = r
    // Best-effort arm like the thermal ticker: startAdVideo arms
    // before its try, so a post throw escaped the prop with the ad
    // never started and a dead watchdog claimed.
    try {
      main.postDelayed(r, timeoutMs)
    } catch (_: Exception) {
      if (adWatchdog === r) adWatchdog = null
    }
  }

  private fun watchAdProgress(generation: Int, player: MediaPlayer) {
    var position = -1
    var lastProgress = android.os.SystemClock.elapsedRealtime()
    val check = object : Runnable {
      override fun run() {
        if (released || generation != adVideoGeneration || player !== adVideoPlayer) return
        val now = android.os.SystemClock.elapsedRealtime()
        val next = try { player.currentPosition } catch (_: Exception) { -1 }
        if (next > position) {
          lastProgress = now
          position = next
        } else if (now - lastProgress >= 6_000) {
          endAdVideo()
          return
        }
        try { main.postDelayed(this, 2_000) } catch (_: Exception) {}
      }
    }
    try { main.postDelayed(check, 2_000) } catch (_: Exception) {}
  }

  private fun startAdVideo(uri: String) {
    endAdVideo(notify = false)
    val generation = adVideoGeneration
    armAdWatchdog(generation, 10_000)
    try {
      // Uri.path decodes %20 etc. (every other path here already
      // did): an ad in a folder with a space never opened, for the
      // player or its file-audio feed.
      val path = if (uri.startsWith("file://")) android.net.Uri.parse(uri).path ?: uri.removePrefix("file://") else uri
      lateinit var filter: SurfaceFilterRender
      filter = SurfaceFilterRender(object : SurfaceFilterRender.SurfaceReadyCallback {
        override fun surfaceReady(texture: SurfaceTexture) {
          postMainOrInline {
            if (generation != adVideoGeneration || adVideoFilter !== filter) return@postMainOrInline
            val existing = adVideoPlayer
            if (existing != null) {
              if (texture !== adTexture) {
                try {
                  val surface = Surface(texture)
                  // Released in finally: a setSurface throw skipped the
                  // release after it and leaked the new surface.
                  try { existing.setSurface(surface) } finally { try { surface.release() } catch (_: Exception) {} }
                  adTexture = texture
                } catch (_: Exception) {
                  endAdVideo()
                }
              }
              return@postMainOrInline
            }
            try {
              val player = MediaPlayer()
              adVideoPlayer = player
              adTexture = texture
              val surface = Surface(texture)
              // Released in finally, like the rebind above: a setSurface
              // throw skipped the release and leaked the surface.
              try { player.setSurface(surface) } finally { try { surface.release() } catch (_: Exception) {} }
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
                    postMainOrInline {
                      if (!released && player === adVideoPlayer) {
                        // This ad's audio is over: clear the flag, or
                        // teardown later stopped whatever sound (a
                        // graphic sting, a replay) had taken the feed.
                        adAudioStarted = false
                        applyMic()
                      }
                    }
                  }, onFailed = {
                    postMainOrInline {
                      if (player === adVideoPlayer) {
                        // The feed already handed the mic back on
                        // failure; stopping it here only killed a
                        // sound that had taken the feed since.
                        adAudioStarted = false
                        applyMic()
                        try { onAdVideo(mapOf("state" to "noaudio", "message" to "The ad is playing without its sound — this phone could not read the ad's audio.")) } catch (_: Exception) {}
                      }
                    }
                  })
                  if (audioStarted) {
                    adAudioStarted = true
                    applyMic()
                  } else {
                    // The feed would not start, but starting it already
                    // retired any sting that held the mic path open:
                    // re-apply the mic choice, or a mic-off scorer's mic
                    // stayed enabled and leaked into the stream. And say
                    // so, like onFailed does: this branch alone ran the
                    // ad silently with no word to the scorer.
                    applyMic()
                    try { onAdVideo(mapOf("state" to "noaudio", "message" to "The ad is playing without its sound — this phone could not read the ad's audio.")) } catch (_: Exception) {}
                  }
                  // Playing watchdog: the ad's own duration plus a
                  // generous margin (unknown duration gets the break
                  // reel's long bound, never an arbitrary cut).
                  var adDurationMs = try { player.duration.toLong() } catch (_: Exception) { -1L }
                  if (adDurationMs <= 0) adDurationMs = Highlights.durationMs(path)
                  watchAdProgress(generation, player)
                  armAdWatchdog(
                    generation,
                    if (adDurationMs > 0) adDurationMs + 10_000 else 900_000L,
                    playing = true,
                  )
                  try { onAdVideo(mapOf("state" to "playing")) } catch (_: Exception) {}
                  } catch (e: Exception) {
                    endAdVideo(notify = false)
                    try { onAdVideo(mapOf("state" to "failed", "message" to (e.message ?: "Could not start video ad"))) } catch (_: Exception) {}
                  }
                }
              }
              player.setOnCompletionListener {
                if (player === adVideoPlayer) endAdVideo(notify = true)
              }
              player.setOnErrorListener { _, _, _ ->
                if (player === adVideoPlayer) {
                  endAdVideo(notify = false)
                  try { onAdVideo(mapOf("state" to "failed", "message" to "Could not play video ad")) } catch (_: Exception) {}
                }
                true
              }
              player.prepareAsync()
            } catch (e: Exception) {
              endAdVideo(notify = false)
              try { onAdVideo(mapOf("state" to "failed", "message" to (e.message ?: ""))) } catch (_: Exception) {}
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
      try { onAdVideo(mapOf("state" to "failed", "message" to (e.message ?: ""))) } catch (_: Exception) {}
    }
  }

  private fun endAdVideo(notify: Boolean = true) {
    adVideoGeneration++
    adWatchdog?.let { try { main.removeCallbacks(it) } catch (_: Exception) {} }
    adWatchdog = null
    // Only the ad's own sound is this teardown's to stop. Ending an ad
    // is not always ending THE showing sound: a replay ask ends the ad
    // and the blank ad prop that follows ends it again — by then the
    // replay's audio may own the feed, and the unconditional stop
    // silenced the replay. A sting that started after the ad's audio
    // ended died the same way at ad completion / break slate.
    if (adAudioStarted) {
      adAudioStarted = false
      try { fileAudio.stop() } catch (_: Exception) {}
    }
    applyMic()
    try {
      adVideoPlayer?.release()
    } catch (_: Exception) {
    }
    adVideoPlayer = null
    adTexture = null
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
    // Guarded: the generation/teardown are already claimed above, so
    // a dispatcher throw here escaped into the caller's tail (a replay
    // ask that had just ended the ad never claimed replayBusy, an ad
    // start never armed its watchdog). Same for every onAdVideo emit:
    // the playing/noaudio ones sat inside the prepared try, whose
    // catch ended a playing ad as "failed".
    if (notify) try { onAdVideo(mapOf("state" to "ended")) } catch (_: Exception) {}
  }

  fun setBrightness(level: Float) {
    // RootEncoder adds this offset to each color channel. Its neutral value is zero.
    if (!level.isFinite()) return
    brightnessOffset = (level - 1f).coerceIn(-0.5f, 0.5f)
    gradeFilter.setBrightness(brightnessOffset)
  }

  private var exposureCompensation = 0
  private var focusAsk = ""

  fun setExposureCompensation(value: Int) {
    exposureCompensation = value
    applyExposure()
  }

  private fun applyExposure() {
    // Best-effort in itself, not only in applyCameraControls: the
    // exposure slide and the prop setter call this directly, and a
    // throw from a settling camera there escaped into the touch
    // handler / prop thread instead of just skipping one update.
    try {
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
          // coerceIn throws when min > max (a settling camera can
          // report that pair): the emit died inside the catch and
          // the slide never learned the range.
          "value" to if (min <= max) exposureCompensation.coerceIn(min, max) else exposureCompensation,
          "sliding" to slideActive,
        ),
      )
    } catch (_: Exception) {
    }
  }

  private fun applyCameraControls() {
    try {
      if (!camera.enableVideoStabilization()) camera.enableOpticalVideoStabilization()
    } catch (_: Exception) {
      // Some cameras support neither stabilization mode.
    }
    // Best-effort, like the two either side of it: an exposure read
    // throwing on a camera still settling used to escape into every
    // caller — startPreview reported "Camera did not open" over a
    // working preview and never attached the overlay, armed the lens
    // watch or started recording; a lens switch skipped its watch and
    // recording restart the same way.
    try { applyExposure() } catch (_: Exception) {}
    applyRememberedZoom()
  }

  /** The remembered zoom of the camera that is open now. */
  private fun rememberedZoom(): Float =
    if (facing == CameraHelper.Facing.FRONT) frontZoom else backZoom

  private fun rememberZoom(value: Float) {
    if (facing == CameraHelper.Facing.FRONT) frontZoom = value else backZoom = value
  }

  /**
   * Puts the current camera back at its remembered zoom. Only once the
   * preview is up: Pedro's setZoom(float) is a silent no-op before the camera
   * has opened (no capture-request builder yet, and it does not store the
   * value for later), and it clamps to this lens's real range, so a level
   * remembered on a wider-ranging camera can never ask for the impossible.
   * applyCameraControls runs right after startPreview/switchCamera return —
   * Pedro blocks those until the camera has opened — so the restore lands on
   * the fresh camera before its first frames matter. Already there (the
   * echo of a pinch coming back through the prop) is a no-op, so this never
   * fights the operator's fingers.
   */
  /** The zoom the operator sees: one effective scale across the back lenses.
   *  The ultra-wide at its own 1× shows ≈0.6× of the main lens's framing, so
   *  effective = camera zoom × ultraRatio while it is open (FAISAL,
   *  2026-12-14: pinch out past 1× goes to the 0.6× ultra-wide). */
  private fun effectiveZoom(): Float =
    if (facing == CameraHelper.Facing.BACK && lens == "ultrawide") camera.zoom * ultraRatio else camera.zoom

  private fun applyEffectiveZoom(effective: Float) {
    val cameraZoom = if (facing == CameraHelper.Facing.BACK && lens == "ultrawide") {
      effective / ultraRatio
    } else effective
    if (kotlin.math.abs(camera.zoom - cameraZoom) > 0.001f) camera.setZoom(cameraZoom)
  }

  private fun applyRememberedZoom() {
    try {
      // Inside the guard: the preview check itself is a settling-camera
      // read, and throwing there escaped applyCameraControls into every
      // lens/preview tail (and the zoomLevels prop) the guarded body
      // was meant to protect.
      if (!camera.isOnPreview) return
      val target = rememberedZoom()
      // A remembered sub-1× framing lives on the ultra-wide lens: open it
      // rather than clamping to the main lens's 1× floor. Not after an
      // auto-fallback exhausted the ultra-wide candidates and settled
      // on the main lens at sub-1× optical zoom (lensAutoFellBack with
      // lens main is only that settle): reopening a white candidate on
      // every controls apply undid the settle. An explicit Lens tap or
      // pinch crossing clears the flag and may try again.
      if (facing == CameraHelper.Facing.BACK && target < 0.95f && lens == "main" &&
        !lensAutoFellBack && ultrawideCameraId() != null) {
        switchLensInternal("ultrawide")
      }
      applyEffectiveZoom(target)
    } catch (_: Exception) {
      // Camera not ready yet; the next start/switch applies it again.
    }
  }

  /** Switch the back lens in place (preview/stream/recording keep running;
   *  Pedro reopens the camera under the same encoders). */
  private fun switchLensInternal(next: String) {
    if (next == lens) return
    val previous = lens
    lens = next
    try {
      if (lens == "ultrawide") {
        // A fresh switch tries the candidates from the best one again:
        // a walk that exhausted them once (every candidate threw while
        // the camera was busy) left the index past the end, and every
        // later pinch crossing then failed without trying a lens at all.
        ultraCandidateIndex = 0
        if (!openUltrawideCandidate()) openMainAtUltraZoom()
      } else {
        openMainLens()
      }
    } catch (e: Exception) {
      // The camera never left the previous lens: saying otherwise left
      // native and the app disagreeing about which lens was open (zoom
      // maths, the persisted choice, the next switch all wrong).
      lens = previous
      emitLens()
      throw e
    }
    // The lens DID switch: the frame watch arms even if re-chaining the
    // overlay throws, or a white lens opened by a pinch crossing (whose
    // caller swallows the throw) was never advanced past or fallen
    // back from — setLens/setFacing arm from their catch for the same
    // reason; this switch had no catch around its post-steps at all.
    // The attach throw is also swallowed here, not just watched past:
    // propagating it skipped the pinch's applyEffectiveZoom and the
    // remembered-zoom restore after a successful switch.
    try {
      try { attachOverlay() } catch (_: Exception) {}
      emitLens()
    } finally {
      armLensFrameWatch()
    }
  }

  /**
   * JSON {back, front}: the match's remembered zoom for each camera, from
   * the app. Stored for the next start/switch, and applied at once when the
   * preview is already up (the app reads it from storage asynchronously, so
   * it can arrive after the camera opened at 1×).
   */
  fun setZoomLevels(json: String) {
    if (json.isBlank()) return
    val obj = try {
      JSONObject(json)
    } catch (_: Exception) {
      null
    } ?: return
    backZoom = sanitizeZoom(obj.optDouble("back", backZoom.toDouble()))
    frontZoom = sanitizeZoom(obj.optDouble("front", frontZoom.toDouble()))
    applyRememberedZoom()
  }

  private fun sanitizeZoom(value: Double): Float =
    if (value.isFinite()) value.toFloat().coerceIn(0.1f, 100f) else 1f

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
    if (!nx.isFinite() || !ny.isFinite()) return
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
      try { camera.tapToFocus(glView, ev) } finally { try { ev.recycle() } catch (_: Exception) {} }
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
      try { onAdVideo(mapOf("state" to "failed", "message" to "Replay is playing — the ad will not start now.")) } catch (_: Exception) {}
      return
    }
    if (mirrorFilter != null) {
      try { onAdVideo(mapOf("state" to "failed", "message" to "Mirror chal raha hai — ad doosre phone se chalega, wahi picture yahan dikhegi.")) } catch (_: Exception) {}
      return
    }
    lastAdVideoId = id
    startAdVideo(uri)
  }

  /** JSON {id, url, loop} to mirror the other phone's live (loop=false) or a
   *  recorded reel/video (loop=true), or "" to stop. A new id restarts
   *  (the app re-resolves an expiring manifest URL and sends the fresh one). */
  fun setMirror(json: String) {
    if (json.isBlank()) {
      if (lastMirrorId.isNotEmpty() || mirrorFilter != null) {
        lastMirrorId = ""
        mirrorUrl = ""
        mirrorSuspended = false
        endMirror(notify = false)
      }
      return
    }
    val obj = try {
      JSONObject(json)
    } catch (_: Exception) {
      null
    } ?: return
    val id = obj.optString("id")
    val url = obj.optString("url")
    val loop = obj.optBoolean("loop", false)
    val userAgent = obj.optString("userAgent")
    val audioUrl = obj.optString("audioUrl")
    // Renewal of the same live resumes the same ball; a manual
    // Switch source starts fresh at the normal offset.
    val resume = obj.optBoolean("resume", false)
    if (id.isBlank() || url.isBlank() || id == lastMirrorId) return
    if (!url.startsWith("https://") && !url.startsWith("http://")) {
      try { onMirror(mapOf("id" to id, "state" to "failed", "message" to "Mirror link theek nahi hai.")) } catch (_: Exception) {}
      return
    }
    if (replayPlayer != null || replayBusy) {
      try { onMirror(mapOf("id" to id, "state" to "failed", "message" to "Replay chal raha hai — mirror abhi shuru nahi hoga.")) } catch (_: Exception) {}
      return
    }
    lastMirrorId = id
    mirrorUrl = url
    mirrorLoop = loop
    mirrorUserAgent = userAgent
    mirrorAudioUrl = audioUrl
    mirrorSuspended = false
    fileAudio.mirrorOnly = true
    val current = mirrorPlayer
    if (current != null && mirrorFilter != null) {
      // Refresh the signed URL in place. Never uncover the local camera between players.
      current.replaceUrl(url, loop, userAgent, audioUrl, resumePosition = resume)
      return
    }
    startMirror(url, loop, userAgent, audioUrl)
  }

  private fun startMirror(url: String, loop: Boolean = false, userAgent: String = "", audioUrl: String = "") {
    endMirror(notify = false, replacing = true)
    if (adVideoFilter != null || lastAdVideoId.isNotEmpty()) endAdVideo(notify = false)
    val generation = mirrorGeneration
    try {
      lateinit var filter: SurfaceFilterRender
      filter = SurfaceFilterRender(object : SurfaceFilterRender.SurfaceReadyCallback {
        override fun surfaceReady(texture: SurfaceTexture) {
          postMainOrInline {
            if (generation != mirrorGeneration || mirrorFilter !== filter) return@postMainOrInline
            val existing = mirrorPlayer
            if (existing != null) {
              if (texture !== mirrorTexture) {
                mirrorTexture = texture
                try { existing.setSurface(Surface(texture)) } catch (_: Exception) { endMirror() }
              }
              return@postMainOrInline
            }
            try {
              lateinit var player: MirrorPlayer
              player = MirrorPlayer(context, fileAudio, object : MirrorPlayer.Callbacks {
                override fun onState(state: String, message: String?) {
                  postMainOrInline {
                    if (generation != mirrorGeneration || mirrorPlayer !== player) return@postMainOrInline
                    // The mirror's sound owns the mic path while it plays;
                    // re-apply so the encoder keeps its audio input open
                    // even with the operator's mic off.
                    applyMic()
                    try { onMirror(mapOf("id" to lastMirrorId, "state" to state, "message" to message)) } catch (_: Exception) {}
                  }
                }

                override fun onVideoSize(width: Int, height: Int) {
                  postMainOrInline {
                    if (generation == mirrorGeneration && mirrorPlayer === player) fitMirror(width, height)
                  }
                }
              })
              mirrorSurfaceTimeout?.let { try { main.removeCallbacks(it) } catch (_: Exception) {} }
              mirrorSurfaceTimeout = null
              mirrorPlayer = player
              mirrorTexture = texture
              player.start(url, Surface(texture), loop, userAgent, audioUrl)
              applyMic()
            } catch (e: Exception) {
              endMirror(notify = false)
              try { onMirror(mapOf("id" to lastMirrorId, "state" to "failed", "message" to "Mirror shuru nahi ho saka — dobara koshish karen.")) } catch (_: Exception) {}
            }
          }
        }
      })
      filter.alpha = 0f
      mirrorFilter = filter
      repaint()
      // Same slot as the ad video: above the graded camera, below the
      // scoreboard (which the app hides while mirroring — the source
      // picture already carries its own).
      val matte = ImageObjectFilterRender()
      matte.setScale(100f, 100f)
      matte.setPosition(0f, 0f)
      matte.setImage(Bitmap.createBitmap(1, 1, Bitmap.Config.ARGB_8888).apply { eraseColor(Color.BLACK) })
      mirrorBackdrop = matte
      val at = graphicInsertIndex()
      camera.getGlInterface().addFilter(at, matte)
      camera.getGlInterface().addFilter(at + 1, filter)
      // If the GL surface never arrives (preview not running, chain
      // wedged) the black matte would sit over the camera forever with
      // only "buffering" to show for it. Fail plainly instead.
      val timeout = Runnable {
        if (generation == mirrorGeneration && mirrorPlayer == null) {
          endMirror(notify = false)
          try { onMirror(mapOf("id" to lastMirrorId, "state" to "failed", "message" to "Mirror shuru nahi ho saka — camera preview chala kar dobara koshish karen.")) } catch (_: Exception) {}
        }
      }
      mirrorSurfaceTimeout = timeout
      try { main.postDelayed(timeout, 10_000) } catch (_: Exception) {}
      try { onMirror(mapOf("id" to lastMirrorId, "state" to "buffering")) } catch (_: Exception) {}
    } catch (e: Exception) {
      endMirror(notify = false)
      try { onMirror(mapOf("id" to lastMirrorId, "state" to "failed", "message" to "Mirror shuru nahi ho saka — dobara koshish karen.")) } catch (_: Exception) {}
    }
  }

  private fun fitMirror(width: Int, height: Int) {
    if (width <= 0 || height <= 0) return
    mirrorVideoW = width
    mirrorVideoH = height
    val filter = mirrorFilter ?: return
    val frameWidth = if (frameUpright) size.second else size.first
    val frameHeight = if (frameUpright) size.first else size.second
    // Fit, never crop: the source scoreboard sits at the picture's
    // edges, and cropping to fill would cut it off.
    val scale = minOf(frameWidth.toFloat() / width, frameHeight.toFloat() / height)
    val scaleX = 100f * width * scale / frameWidth
    val scaleY = 100f * height * scale / frameHeight
    filter.setScale(scaleX, scaleY)
    filter.setPosition((100f - scaleX) / 2f, (100f - scaleY) / 2f)
    filter.alpha = 1f
  }

  /** Surface died while not streaming (WhatsApp trip): stop the
   *  mirror decoder NOW instead of letting it render into a dead
   *  SurfaceTexture for the whole trip. The ad path already ended
   *  for exactly this reason; the mirror was left running, and on
   *  return its wedged decoder raced the fresh player/camera the
   *  remount created — app crashed coming back (FAISAL,
   *  2026-12-16). Params stay, so surfaceChanged resumes it. */
  private fun suspendMirror() {
    if (mirrorFilter == null && mirrorPlayer == null) return
    mirrorSuspended = mirrorUrl.isNotBlank()
    mirrorGeneration++
    mirrorSurfaceTimeout?.let { try { main.removeCallbacks(it) } catch (_: Exception) {} }
    mirrorSurfaceTimeout = null
    try { mirrorPlayer?.stop() } catch (_: Exception) {}
    mirrorPlayer = null
    mirrorTexture = null
    mirrorFilter?.let {
      try { camera.getGlInterface().removeFilter(it) } catch (_: Exception) {}
    }
    mirrorFilter = null
    mirrorBackdrop?.let {
      try { camera.getGlInterface().removeFilter(it) } catch (_: Exception) {}
    }
    mirrorBackdrop = null
  }

  private fun endMirror(notify: Boolean = true, replacing: Boolean = false) {
    mirrorSuspended = false
    mirrorGeneration++
    mirrorSurfaceTimeout?.let { try { main.removeCallbacks(it) } catch (_: Exception) {} }
    mirrorSurfaceTimeout = null
    mirrorVideoW = 0
    mirrorVideoH = 0
    try { mirrorPlayer?.stop() } catch (_: Exception) {}
    mirrorPlayer = null
    mirrorTexture = null
    mirrorFilter?.let {
      try { camera.getGlInterface().removeFilter(it) } catch (_: Exception) {}
    }
    mirrorFilter = null
    mirrorBackdrop?.let {
      try { camera.getGlInterface().removeFilter(it) } catch (_: Exception) {}
    }
    mirrorBackdrop = null
    if (!replacing) fileAudio.mirrorOnly = false
    applyMic()
    if (!released) repaint()
    if (notify) try { onMirror(mapOf("id" to lastMirrorId, "state" to "ended")) } catch (_: Exception) {}
  }

  private val main = Handler(Looper.getMainLooper())

  /** Post to main, or run inline if the post itself throws: the
   *  callback posts below carry claimed state (connected/feed flags,
   *  audio-started flags, a surface the player/feed waits on), and a
   *  post throw into the RTMP/GL/receiver/audio thread both crashed
   *  that thread and left the claim stale for the session. Inline is
   *  only the degenerate path. */
  private fun postMainOrInline(block: () -> Unit) {
    // Handler.post returns false on a dead looper instead of
    // throwing: the claimed-state callback simply never ran.
    val posted = try { main.post(block) } catch (_: Exception) { false }
    if (!posted) {
      try { block() } catch (_: Exception) {}
    }
  }

  val glView = OpenGlView(context)
  private val destinations = arrayOf("youtube", "facebook")
  private val connected = BooleanArray(2)
  private var connectedOnce = false
  private var liveStartedAt = 0L
  private val lastSentVideoFrames = longArrayOf(-1L, -1L)
  private val lastFrameProgressAt = longArrayOf(0L, 0L)
  private val lastWatchdogRetryAt = longArrayOf(0L, 0L)
  /** Auth was refused (wrong key / broadcast already ended): retrying can never fix it. */
  private val authFailed = BooleanArray(2)
  /** Consecutive reconnect attempts per destination, for retry backoff
   *  (issue 31): a dead network used to be retried every flat 3 s for
   *  hours — heat and battery for nothing. Reset on a live connection
   *  and at a fresh live; see nextRetryDelayMs. */
  private val retryAttempts = IntArray(2)
  /** Bumped on every destination status emit: a disconnect's rescue
   *  reconnect (see checker) only fires if no newer status arrived,
   *  i.e. the library is not already handling the reconnect itself. */
  private val statusSeq = IntArray(2)
  /** Background-protection warnings already shown this live (issue 28):
   *  the service start, its foreground failure and its destroy can all
   *  report the same loss — the operator is told once. */
  private val protectionWarnings = mutableSetOf<String>()
  /** prepare() could not start the microphone/audio encoder (issue 27):
   *  the live goes on video-only silent instead of not at all. */
  private var micUnavailable = false
  private var micWarningShown = false
  private val lastStatusAt = longArrayOf(0L, 0L)
  private var streamWatchdog: Runnable? = null
  /** Frozen-source watch (see checkSourcePicture): the grade filter
   *  being judged (attachOverlay replaces it, and a replaced filter's
   *  counters/hash start over — baselines must too), its last drawn
   *  count and when that last advanced, and the recovery ladder's
   *  stage/cooldown/healthy clocks. */
  private var frozenWatchFilter: GradeFilterRender? = null
  private var lastDrawnFrames = -1L
  private var lastDrawnProgressAt = 0L
  private var frozenRecoveryStage = 0
  /** Pre-freeze load shed: drawn-rate baseline + consecutive slow ticks. */
  private var lastDrawnRateFrames = -1L
  private var lastDrawnRateAt = 0L
  private var slowDrawTicks = 0
  private var lastFrozenRecoveryAt = 0L
  /** When the camera picture was last actually judged (the guards
   *  below return unjudged while mirror/replay/ad/angle-2 own the
   *  frame) and since when it has been judged continuously: after
   *  a long guard the hash clocks still describe the pre-guard
   *  picture, so judging resumes from a fresh baseline and the
   *  8 s evidence window runs from there (issue 30). */
  private var frozenLastJudgedAt = 0L
  private var frozenJudgeSince = 0L
  private var frozenHealthySince = 0L
  private var frozenMessageShown = false

  /**
   * Live watchdog (2026-12-13): the RTMP library retries on connection
   * failure, but nothing noticed a connection that stayed "live" while no
   * frames were actually sent (encoder stall / half-dead socket), or a
   * destination that quietly stopped retrying. Every 5 s while live is
   * wanted: a connected destination with no sent-frame progress for 20 s, or
   * a disconnected one silent for 30 s, is reconnected through the library's
   * reTry — which keeps the SAME encoders running, so encoder timestamps
   * continue across the reconnect instead of restarting near zero (a restart
   * into the same YouTube broadcast is how a long live can collapse to a
   * seconds-long VOD). A saturated send cache is cleared so the stream
   * resumes near real time instead of bursting stale frames with a huge
   * timestamp jump. Retries are rate-limited; encoders are never restarted
   * by the watchdog.
   */
  private fun armStreamWatchdog() {
    disarmStreamWatchdog()
    val r = object : Runnable {
      override fun run() {
        if (released || !wantLive) return
        val now = System.currentTimeMillis()
        // Thermal step-down lives in applyThermalStep (its own ticker, so
        // record-only is covered too); this watchdog minds the network
        // and the source picture. Guarded apart: a recovery throw must
        // not skip the destinations' checks below (or the re-arm).
        try { checkSourcePicture(now) } catch (_: Throwable) {}

        var anyCongestion = false
        var maxCache = 0
        for (i in 0..1) {
          if (urls.getOrElse(i) { "" }.isBlank()) continue
          // A refused key/broadcast stays refused: the watchdog used to
          // resurrect it every 30 s forever, flipping failed/reconnecting
          // and keeping the encoder hot for a live that can never start.
          if (authFailed[i]) continue
          try {
            val client = camera.getStreamClient(MultiType.RTMP, i)
            // Guarded like startLive's clear: a throw here skipped this
            // destination's congestion/stall checks for the tick, and a
            // persistently throwing clear meant its reconnect never ran.
            // 120 items ≈ 4 s of video at 30 fps: clearing at 300 let
            // ~10 s of stale frames burst into YouTube at once — the
            // viewer froze, then jumped. Drop stale early, stay live.
            val cache = try { client.getItemsInCache() } catch (_: Exception) { 0 }
            if (cache > maxCache) maxCache = cache
            if (cache > 120) try { client.clearCache() } catch (_: Exception) {}
            if (connected[i] && client.hasCongestion()) {
              anyCongestion = true
              if (now - lastBitrateStepAt > 30_000 && currentStreamBitrate > 800_000) {
                // Weak network: a smaller bitrate that arrives beats a big one
                // that queues, drops and jumps timestamps. Through the
                // congestion cap, so heat changes cannot wipe it.
                lastBitrateStepAt = now
                congestionCap = maxOf(800_000, currentStreamBitrate * 3 / 4)
                applyStreamBitrate()
              }
            }
            if (connected[i]) {
              val sent = client.getSentVideoFrames()
              if (sent != lastSentVideoFrames[i]) {
                lastSentVideoFrames[i] = sent
                lastFrameProgressAt[i] = now
              } else if (lastFrameProgressAt[i] > 0 && now - lastFrameProgressAt[i] > 20_000 &&
                now - lastWatchdogRetryAt[i] > 20_000
              ) {
                lastWatchdogRetryAt[i] = now
                // Guarded: the retry stamp is already claimed, so a clear
                // throw skipped the reTry/emit and still spent the rate limit.
                try { client.clearCache() } catch (_: Exception) {}
                if (client.reTry(nextRetryDelayMs(i, 1000), "watchdog: no frames sent")) {
                  emit("retrying", i, "Connection stalled — reconnecting")
                } else {
                  // The library refused this retry: stay "retrying", never
                  // "failed" — JS ends the whole live on failed/stopped,
                  // and a refused retry is transient. The watchdog tries
                  // again on its next pass while the scorer wants live;
                  // only the scorer's Stop (or a refused key) ends it.
                  emit("retrying", i, "Connection stalled — reconnecting")
                }
              }
            } else if (now - liveStartedAt > 30_000 && now - lastStatusAt[i] > 30_000 &&
              now - lastWatchdogRetryAt[i] > 30_000
            ) {
              lastWatchdogRetryAt[i] = now
              try { client.clearCache() } catch (_: Exception) {}
              if (client.reTry(nextRetryDelayMs(i, 3000), "watchdog: destination silent")) {
                emit("retrying", i, "Reconnecting")
              } else {
                // As above: a refused retry is not the end of the live.
                emit("retrying", i, "Reconnecting")
              }
            }
          } catch (_: Exception) {
          }
        }
        // Congestion recovery: a clean network (no congestion, small
        // cache) for a full minute earns one step back up, so one bad
        // minute no longer degrades the whole match — and the step is
        // small enough not to re-trigger the queue it came from.
        if (!anyCongestion && maxCache < 30 && congestionCap != Int.MAX_VALUE) {
          if (lastCongestionCleanAt == 0L) lastCongestionCleanAt = now
          else if (now - lastCongestionCleanAt > 60_000 && now - lastBitrateStepAt > 60_000) {
            lastBitrateStepAt = now
            lastCongestionCleanAt = now
            congestionCap = if (congestionCap >= streamBitrateFor(size.first)) Int.MAX_VALUE
              else congestionCap * 5 / 4
            applyStreamBitrate()
          }
        } else {
          lastCongestionCleanAt = 0L
        }
        // A re-arm throw silently ended stall detection for the rest
        // of the live with the watchdog still claimed.
        try {
          main.postDelayed(this, 5000)
        } catch (_: Exception) {
          if (streamWatchdog === this) streamWatchdog = null
        }
      }
    }
    streamWatchdog = r
    try {
      main.postDelayed(r, 5000)
    } catch (_: Exception) {
      if (streamWatchdog === r) streamWatchdog = null
    }
  }

  private fun disarmStreamWatchdog() {
    streamWatchdog?.let { try { main.removeCallbacks(it) } catch (_: Exception) {} }
    streamWatchdog = null
  }

  /**
   * Frozen source picture (FAISAL, 2026-12-18): the YouTube duration
   * kept advancing over one standing frame and Studio said "No
   * input", while this phone believed it was live. That is a camera
   * that stopped delivering frames: the GL chain keeps drawing the
   * last texture and the encoder keeps encoding it, so sent-frame
   * counters rise and the network watchdog above reads health —
   * reconnecting RTMP can never fix it, and nothing reopened the
   * camera. The grade filter now hashes its sampled pixels (see
   * GradeFilterRender.pictureHash): byte-identical detailed samples
   * for 8 s while frames draw is a frozen texture, and no draws at
   * all for 8 s is a wedged GL/camera path. Either way the recovery
   * is in place — reopen the same camera, then rebuild the GL
   * surface, alternating — with the encoders and RTMP untouched, so
   * timestamps continue into the same broadcast (the rule the
   * network watchdog already follows). A uniform picture (covered
   * lens, clipped black/white) is never judged: identical samples
   * there are a healthy camera. Mirror/replay/ad own the frame
   * while they run and angle 2's feed has its own watchdog, so the
   * camera picture is only judged while it is what is on air.
   */
  private fun checkSourcePicture(now: Long) {
    if (!connected.any { it }) return
    if (now - liveStartedAt < 15_000) return
    if (mirrorFilter != null || replayPlayer != null || adVideoFilter != null) return
    if (feedAngle == 2 && feedConnected) return
    val filter = gradeFilter
    if (filter !== frozenWatchFilter) {
      // attachOverlay replaced the filter (lens switch, surface
      // return, our own recovery): its counters and hash start
      // over, so the baselines do too — judging the new filter by
      // the old one's clocks froze-recovered a healthy picture.
      frozenWatchFilter = filter
      lastDrawnFrames = filter.framesDrawn
      lastDrawnProgressAt = now
      frozenLastJudgedAt = now
      frozenJudgeSince = now
      return
    }
    val drawn = filter.framesDrawn
    if (frozenLastJudgedAt == 0L || now - frozenLastJudgedAt > 10_000) {
      // First judged tick, or back from mirror/replay/ad/angle-2
      // (or a main-thread stall): the hash/drawn clocks may still
      // describe the picture from before the gap, and reading
      // them as a freeze recovered a healthy camera the moment a
      // long replay ended. Re-baseline; evidence counts from here.
      frozenJudgeSince = now
      lastDrawnFrames = drawn
      lastDrawnProgressAt = now
      lastDrawnRateFrames = drawn
      lastDrawnRateAt = now
    }
    frozenLastJudgedAt = now
    if (drawn != lastDrawnFrames) {
      lastDrawnFrames = drawn
      lastDrawnProgressAt = now
    }
    // Prevention, not just recovery (FAISAL, 2026-12-18): a camera/GL
    // path heading for a freeze first slows — drawn rate collapses
    // while frames still move. Two consecutive slow ticks shed load
    // through the congestion cap (smaller encode = less GPU/encoder/
    // network pressure) BEFORE the picture stands still; the frozen
    // recovery below stays the last resort. The chain draws preview
    // + encoder, so healthy is ~2×preparedFps; half of preparedFps
    // is already a quarter of healthy — no false shed on a still
    // scene, which draws at full rate regardless of content.
    if (lastDrawnRateAt > 0 && now - lastDrawnRateAt >= 4_000) {
      val rate = (drawn - lastDrawnRateFrames) * 1000 / (now - lastDrawnRateAt)
      if (rate >= 1 && rate < maxOf(5, preparedFps / 2)) {
        slowDrawTicks++
        if (slowDrawTicks >= 2 && now - lastBitrateStepAt > 30_000 &&
          currentStreamBitrate > 800_000
        ) {
          lastBitrateStepAt = now
          congestionCap = maxOf(800_000, currentStreamBitrate * 3 / 4)
          applyStreamBitrate()
          try { camera.requestKeyFrame() } catch (_: Throwable) {}
          slowDrawTicks = 0
        }
      } else if (rate >= preparedFps / 2) {
        slowDrawTicks = 0
      }
      lastDrawnRateFrames = drawn
      lastDrawnRateAt = now
    } else if (lastDrawnRateAt == 0L) {
      lastDrawnRateFrames = drawn
      lastDrawnRateAt = now
    }
    val glStalled = lastDrawnProgressAt > 0 && now - lastDrawnProgressAt > 8_000
    // Evidence only counts after 8 s of continuous judging (see
    // frozenJudgeSince): a hash unchanged since before a replay
    // is not a frozen camera.
    val judgedLongEnough = frozenJudgeSince > 0 && now - frozenJudgeSince > 8_000
    // Fresh and stale are complementary, with no blind gap
    // between them (issue 30): the old 4 s freshness gate meant
    // a weak phone sampling slower than that — exactly when the
    // GL chain is struggling — never satisfied pictureFrozen,
    // and a drawn counter still creeping forward never satisfied
    // glStalled either.
    val hashFresh = filter.pictureHashAt > 0 && now - filter.pictureHashAt <= 8_000
    val pictureFrozen = judgedLongEnough && hashFresh && filter.pictureDetailed &&
      filter.pictureChangedAt > 0 && now - filter.pictureChangedAt > 8_000
    // A lens that dies mid-live draws exact white (the blankWhite
    // evidence): same recovery, and the lens watch armed after it
    // walks to the ultra-wide if the reopened lens stays white.
    val whiteDead = judgedLongEnough && hashFresh && filter.blankWhite
    // Staleness itself is evidence: sampling is wall-clock driven
    // now, so a detailed (or blank-white) picture whose hash has
    // not even been sampled for 8 s means the GL chain stopped
    // delivering pictures to judge — recover on that, instead of
    // waiting for a fresh sample that may never come. A covered
    // lens is neither detailed nor blank-white, and a still scene
    // keeps changing its hash while samples land, so neither is
    // judged by this.
    val hashStale = judgedLongEnough && filter.pictureHashAt > 0 &&
      now - filter.pictureHashAt > 8_000 &&
      (filter.pictureDetailed || filter.blankWhite) &&
      filter.pictureChangedAt > 0 && now - filter.pictureChangedAt > 8_000
    if (!glStalled && !pictureFrozen && !whiteDead && !hashStale) {
      if (frozenRecoveryStage > 0) {
        if (frozenMessageShown && filter.pictureChangedAt > lastFrozenRecoveryAt) {
          frozenMessageShown = false
          val index = connected.indexOfFirst { it }.coerceAtLeast(0)
          emit("recovering", index, null)
        }
        if (frozenHealthySince == 0L) frozenHealthySince = now
        else if (now - frozenHealthySince > 30_000) {
          frozenRecoveryStage = 0
          frozenHealthySince = 0L
        }
      }
      return
    }
    frozenHealthySince = 0L
    // Give the last recovery time to land and be judged on fresh
    // evidence before climbing the ladder.
    if (now - lastFrozenRecoveryAt < 15_000) return
    lastFrozenRecoveryAt = now
    frozenRecoveryStage++
    recoverFrozenSource(frozenRecoveryStage)
    // Judge the next stage on post-recovery evidence only.
    frozenWatchFilter = gradeFilter
    lastDrawnFrames = gradeFilter.framesDrawn
    lastDrawnProgressAt = now
    frozenJudgeSince = now
  }

  /** One recovery step, encoders and RTMP untouched. Odd stages
   *  reopen the same camera (a wedged camera session), even stages
   *  rebuild the GL surface (a wedged GL chain); it alternates
   *  until the picture moves again instead of giving up on a live
   *  that is still sending sound. */
  private fun recoverFrozenSource(stage: Int) {
    val index = connected.indexOfFirst { it }.coerceAtLeast(0)
    frozenMessageShown = true
    emit(
      "recovering", index,
      if (stage >= 3) "Camera picture phir ruk gayi hai — dobara theek kar raha hoon, live band na karen"
      else "Camera picture ruk gayi thi — khud theek kar raha hoon",
    )
    try {
      if (stage % 2 == 1) reopenCameraInPlace() else rebuildGlSurface()
    } catch (_: Throwable) {
      // Throwable, like setAngle: a GL/native Error on the recovery
      // must not take the app (or this watchdog) down with it.
      try { rebuildGlSurface() } catch (_: Throwable) {}
    }
    try { camera.requestKeyFrame() } catch (_: Throwable) {}
    armLensFrameWatch()
  }

  /** Close and reopen the camera that is already open — same
   *  facing, same lens, same framing. Pedro's switchCamera(id)
   *  reOpenCamera()s even the current id while streaming (verified
   *  in the 2.8.1 bytecode), and a lens switch mid-live already
   *  proves the encoders/RTMP/recording ride through it. Never the
   *  no-arg switchCamera(): that flips front/back. */
  private fun reopenCameraInPlace() {
    if (facing == CameraHelper.Facing.BACK && lens == "ultrawide" &&
      ultrawideCandidateIds().isNotEmpty()
    ) {
      val id = ultrawideCameraId()
      val parent = id?.let { physicalParents[it] }
      if (physicalPinned) {
        camera.openPhysicalCamera(null)
        physicalPinned = false
      }
      val device = parent ?: id ?: camera.currentCameraId ?: return
      camera.switchCamera(device)
      if (parent != null && id != null) {
        try {
          camera.openPhysicalCamera(id)
          physicalPinned = true
        } catch (_: Throwable) {
          // The pin did not take on the reopened camera: walk the
          // candidates through their correct door rather than
          // streaming the main lens under an ultra-wide claim.
          if (!openUltrawideCandidate()) {
            lens = "main"
            lensAutoFellBack = true
            emitLens()
          }
        }
      }
    } else {
      val id = camera.currentCameraId
        ?: if (facing == CameraHelper.Facing.BACK) mainCameraId() else null
        ?: return
      camera.switchCamera(id)
      unpinPhysicalIfMain()
    }
    applyCameraControls()
    try { attachOverlay() } catch (_: Throwable) {}
  }

  /** Rebuild the GL surface under the running stream — the same
   *  move the screen-return path makes — for a GL chain that
   *  stopped drawing while the camera itself may be fine. */
  private fun rebuildGlSurface() {
    if (surfaceReady) camera.replaceView(glView) else camera.replaceView(context)
    try { attachOverlay() } catch (_: Throwable) {}
  }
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
  // Remembered pinch zoom per camera. The app owns the values (persisted per
  // match) and mirrors them here through the zoomLevels prop; a pinch updates
  // the current camera's copy at once. This mirror is what gets restored
  // whenever a camera (re)opens: Pedro's closeCamera() resets its zoom level
  // to 1 on every stop and every switch, so without it a flip to the front
  // camera — or the camera going off and on — always zoomed back out.
  private var backZoom = 1f
  private var frontZoom = 1f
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
  /** When the graphic last changed: a scoreboard entrance/exit in the same
   * moment is the graphic's other half, and its whoosh already sounded —
   * the board must not whoosh over it. */
  private var graphicChangedAt = 0L
  /** Whether the scoreboard itself is the thing on air (the app's scoreBar
   * prop: no graphic, ad, break slate or hidden bar). Null until the first
   * prop lands. Its flips drive the board's entrance / exit animation and
   * whoosh (FAISAL, 2026-12-15). */
  private var scoreBarOnAir: Boolean? = null
  /** The board animation running now: "in" (slide up + fade), "out" (slide
   * down + fade, held at alpha 0 until the replacement picture lands) or
   * "cross" (the replacement picture crossfading over the held board). */
  private var barAnimKind: String? = null
  private var barAnimStartedAt = 0L
  private var barAnimDur = 300L
  /** The picture being replaced, held for the crossfade; recycled when the
   * animation ends, never while it is still being drawn. */
  private var animFromBitmap: android.graphics.Bitmap? = null
  private var animFromWasBar = true
  /** The board is coming back but its picture has not landed yet: the
   * entrance starts on the swap, so the slide and the whoosh land with
   * the board itself, not with the tap. */
  private var pendingBarEntrance = false
  private var pendingBarWhoosh = false
  private val barAnimTicker = Runnable { tickBarAnim() }
  private var barExitWhoosh: Runnable? = null
  private var barEntranceTimeout: Runnable? = null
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
  private var surfaceWasDestroyed = false
  private var prepared = false
  private var released = false

  init {
    camera = MultiCamera2(glView, arrayOf(checker(0), checker(1)), null, null, null)
    // One local recording only: the clean camera-only MP4. The composited
    // stream picture is discarded by the record controller, never muxed.
    camera.setRecordController(cleanOnlyRecorder)
    cleanRecorder.onPieceClosed = { path, start, end, failed ->
      recordingProblem = cleanRecorder.lastCloseError
      recordingProblem?.let { android.util.Log.w("MoosaReplay", "Piece closed: $it") }
      // pieceClosed owns the restart/replay tails: a post throw lost
      // them (recording dead, replay wedged). Inline only degenerate.
      try {
        main.post { pieceClosed(path, start, end, failed) }
      } catch (_: Exception) {
        try { pieceClosed(path, start, end, failed) } catch (_: Exception) {}
      }
    }
    cleanRecorder.onFailed = { message, pieceDurationMs ->
      val recover = Runnable {
        // A failure landing while a replay is preparing recovers exactly
        // like any other: pieceClosed (posted ahead of this) claims the
        // replay and restarts, or a successor is already recording. The
        // old replay-pending branch warned "recording failed" at once in
        // precisely that already-recovered case — and armed no restart
        // in the case where recording really was down.
        if (!released && recordOn && (recordOnly || wantLive)) {
          // Three short pieces failing in a row is a recording that is
          // not happening, however cleanly each successor starts: warn
          // once with the reason, then keep recovering (see
          // consecutiveShortRecordingFailures).
          // The failed piece's own span, carried with the failure: the
          // most recent close on main may be a successor's, and counting
          // from that lent this failure the wrong duration.
          if (pieceDurationMs < 20_000L) {
            consecutiveShortRecordingFailures++
            if (consecutiveShortRecordingFailures >= 3) {
              consecutiveShortRecordingFailures = 0
              // Guarded like every record emit: the recovery arming
              // below is this failure's only restart, and a dispatcher
              // throw here skipped it — recording stayed dead.
              try {
                onRecord(
                  mapOf(
                    "state" to "failed", "path" to "",
                    "at" to System.currentTimeMillis().toDouble(),
                    "message" to "recording keeps stopping ($message)",
                  ),
                )
              } catch (_: Exception) {}
            }
          } else {
            consecutiveShortRecordingFailures = 1
          }
          if (camera.isRecording) {
            // pieceClosed is posted ahead of this failure and its restart
            // already got a successor piece recording: recovery is done.
            // Arming the pending failure now left it stale for that whole
            // piece — suppressing its own start-failure warning and letting
            // the flag claim its close as a failure restart.
            restartAfterRecordingFailure = false
            pendingRecordFailure = null
          } else {
            // Recover first: pieceClosed restarts a fresh piece, and the app is
            // warned only if that cannot get recording running again.
            restartAfterRecordingFailure = true
            pendingRecordFailure = message
            // If the piece already closed before this ran, pieceClosed will not
            // come again to trigger the restart — start it here.
            if (cleanRecorder.currentPath() == null) {
              restartAfterRecordingFailure = false
              restartRecording(25)
            }
          }
        }
        // Released / recording turned off: not news — warning then showed
        // "recording failed" for a recording the scorer had just stopped
        // on purpose.
      }
      // This post is the failure's only recovery arming: a throw lost
      // the restart and left the stash/flags for a later close to trip
      // over. Inline only in the degenerate case.
      try { main.post(recover) } catch (_: Exception) {
        try { recover.run() } catch (_: Exception) {}
      }
    }
    // A file's own sound (ad video, replay) reaches the stream through the mic path — see FileAudioFeed.
    camera.setCustomAudioEffect(fileAudio.effect)
    // Whooshes/horn decoded into memory now, so a graphic's sound has no
    // decoder spin-up delay when it is shown or hidden mid-live.
    Thread({
      fileAudio.preloadClip(context.assets, "whoosh-in.wav", WHOOSH_GAIN)
      fileAudio.preloadClip(context.assets, "whoosh-out.wav", WHOOSH_GAIN)
      fileAudio.preloadClip(context.assets, "horn.wav", 1f)
    }, "clip-preload").start()
    // …but never the clean recording: while file audio replaces the mic on
    // the stream, the clean file drops those frames, so a replay/highlight
    // of action an ad covered carries neither the ad's picture nor its sound.
    cleanRecorder.dropAudio = { fileAudio.isActive }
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
      android.view.MotionEvent.ACTION_POINTER_UP -> pinchStartSpan = 0f
      android.view.MotionEvent.ACTION_UP -> {
        pinchStartSpan = 0f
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
            try { onFocusTap(mapOf("x" to nx.toDouble(), "y" to ny.toDouble())) } catch (_: Exception) {}
          }
        }
        slideActive = false
      }
      android.view.MotionEvent.ACTION_CANCEL -> { pinchStartSpan = 0f; endSlide() }
    }
    return true
  }

  private var pinchStartSpan = 0f
  private var pinchStartZoom = 1f
  private var lensSwitchAt = 0L

  private fun pinchSpan(e: android.view.MotionEvent): Float =
    if (e.pointerCount >= 2) kotlin.math.hypot(e.getX(0) - e.getX(1), e.getY(0) - e.getY(1)) else 0f

  /**
   * Pinch zoom on one effective scale, applied on the gesture event itself.
   * Pedro's own pinch clamps at the open lens's floor, so pinching out at 1×
   * could never reach the ultra-wide: span is tracked here instead, and
   * crossing below ≈0.95× switches to the ultra-wide lens (its 1× ≈ 0.6×
   * effective), crossing back above ≈1.05× returns to the main lens — the
   * hysteresis keeps a pinch hovering at 1× from flapping lenses. The
   * effective zoom is continuous across the switch, so the framing the
   * fingers asked for is the framing shown (FAISAL, 2026-12-14).
   */
  private fun pinchZoom(e: android.view.MotionEvent) {
    try {
      val span = pinchSpan(e)
      if (span <= 0f) return
      if (pinchStartSpan <= 0f || e.actionMasked == android.view.MotionEvent.ACTION_POINTER_DOWN) {
        pinchStartSpan = span
        pinchStartZoom = effectiveZoom()
        return
      }
      val ultraAvailable = facing == CameraHelper.Facing.BACK && ultrawideCameraId() != null
      val minZoom = if (ultraAvailable) ultraRatio else 1f
      val maxZoom = try { camera.zoomRange.upper } catch (_: Exception) { 10f }
      var effective = (pinchStartZoom * span / pinchStartSpan).coerceIn(minZoom, maxZoom)
      if (ultraAvailable && System.currentTimeMillis() - lensSwitchAt > 600) {
        if (lens == "main" && effective < 0.95f) {
          lensSwitchAt = System.currentTimeMillis()
          switchLensInternal("ultrawide")
          // Re-anchor the gesture on the new lens so the rest of this pinch
          // scales from the framing at the crossing, not the old lens's.
          pinchStartSpan = span
          pinchStartZoom = effective
        } else if (lens == "ultrawide" && effective > 1.05f) {
          lensSwitchAt = System.currentTimeMillis()
          lensAutoFellBack = false
          switchLensInternal("main")
          pinchStartSpan = span
          pinchStartZoom = effective
        }
      }
      effective = effective.coerceIn(minZoom, maxZoom)
      applyEffectiveZoom(effective)
      // This camera's remembered zoom follows the fingers at once, so a flip
      // away and back — or the camera going off and on — restores exactly
      // this framing, even before the app has saved the report below.
      rememberZoom(effectiveZoom())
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
    // Best-effort like applyExposure itself (pass 30A): the slide reads
    // the same settling-camera exposure limits BEFORE calling it, so a
    // throw here still escaped into the touch handler mid-drag.
    try {
      if (!camera.isOnPreview || glView.height <= 0) return
      val min = camera.minExposure
      val max = camera.maxExposure
      if (min >= max) return
      val steps = ((touchStartY - y) / glView.height * (max - min)).toInt()
      val next = (touchStartExposure + steps).coerceIn(min, max)
      if (next != exposureCompensation) setExposureCompensation(next)
      else if (slideActive) applyExposure() // keep the indicator's "sliding" flag fresh
    } catch (_: Exception) {
    }
  }

  private fun endSlide() {
    if (!slideActive) return
    slideActive = false
    // One last report with sliding=false, so the app fades the indicator out.
    applyExposure()
  }

  /**
   * A pinch's result, for the app to persist against this camera. Reported
   * ONLY from a pinch — never on a camera start or switch: those moments the
   * zoom is whatever the restore just set (or a reset 1× before it), and
   * recording that as the operator's choice is how a remembered zoom would
   * get overwritten by its own reopening.
   */
  private fun reportZoom() {
    try {
      onZoom(
        mapOf(
          "zoom" to effectiveZoom().toDouble(),
          "max" to camera.zoomRange.upper.toDouble(),
          "facing" to if (facing == CameraHelper.Facing.FRONT) "front" else "back",
        ),
      )
    } catch (_: Exception) {
    }
  }

  /** Retry delay with backoff (issue 31): the first retry is as fast
   *  as it always was (baseMs — 3 s after a failure, 1 s after a stall),
   *  then it doubles per consecutive failure to a 30 s cap, so a dead
   *  network is probed twice a minute instead of every 3 s. Reset by
   *  emit("live") and by a fresh startLive. */
  private fun nextRetryDelayMs(index: Int, baseMs: Long): Long {
    val attempt = retryAttempts[index]
    retryAttempts[index] = attempt + 1
    return retryDelayMs(baseMs, attempt)
  }

  /** The delay for a given attempt without consuming it: the disconnect
   *  rescue schedules by it but only spends the attempt if it fires —
   *  a rescue cancelled by the library's own reconnect must not push
   *  the next real failure to a longer delay. */
  private fun retryDelayMs(baseMs: Long, attempt: Int): Long {
    var delay = baseMs
    repeat(minOf(attempt, 5)) { delay *= 2 }
    return minOf(delay, 30_000L)
  }

  private fun checker(index: Int) = object : ConnectChecker {
    override fun onConnectionStarted(url: String) = emit("connecting", index, null)
    override fun onConnectionSuccess() {
      if (!released && wantLive) {
        try { camera.requestKeyFrame() } catch (_: Exception) {}
        emit("live", index, null)
      }
    }
    override fun onConnectionFailed(reason: String) {
      // Weak signal on the ground is normal: keep retrying while the scorer wants to be live.
      // Guarded like the watchdog's retry: a throw here escaped into the
      // library's thread and the failure was never reported. A refused
      // key stays refused (see authFailed): retrying it from here looped
      // forever even though the watchdog already left it alone.
      try {
        if (wantLive && !authFailed[index] &&
          camera.getStreamClient(MultiType.RTMP, index).reTry(nextRetryDelayMs(index, 3000), reason)
        ) {
          // Retry scheduled; the emit below reports it either way.
        }
      } catch (_: Exception) {
      }
      // Even when reTry itself was refused/threw: while the scorer wants
      // live this stays "retrying" and the watchdog keeps reconnecting
      // the same broadcast. Emitting "failed" here made JS stop the
      // whole live over a transient hiccup (issue 2).
      if (wantLive && !authFailed[index]) emit("retrying", index, reason)
      else emit("failed", index, reason)
    }
    override fun onDisconnect() {
      // Issue 2: this used to emit "stopped" unconditionally. JS reads
      // every active destination stopped/failed as end-of-live and sets
      // streaming=false, which disarmed the watchdog and killed the
      // retry loop — a network hiccup ended the broadcast for good.
      // Only the scorer's own Stop (wantLive already false, set before
      // stopLive runs) is "stopped"; a refused key is terminal
      // "failed"; anything else while live is wanted is a transient
      // drop and reconnects into the SAME broadcast.
      if (!wantLive) {
        emit("stopped", index, null)
        return
      }
      if (authFailed[index]) {
        emit("failed", index, "Stream key ghalat hai ya live band ho chuki hai")
        return
      }
      emit("retrying", index, "Connection lost — reconnecting")
      // Rescue: if the library neither reconnects nor reports a failure
      // after this drop (a clean server-side close can end there), the
      // watchdog would only notice ~30 s later. Schedule our own
      // reconnect at the backoff delay — but only if no newer status
      // arrived meanwhile (statusSeq), which means the library's own
      // retry/connecting/live already owns the reconnect and a second
      // reTry would fight it. The emit above is queued on main before
      // this block, so the captured sequence includes it.
      postMainOrInline {
        val seq = statusSeq[index]
        val session = liveStartedAt
        val delay = retryDelayMs(3000, retryAttempts[index])
        try {
          main.postDelayed({
            if (!released && wantLive && liveStartedAt == session && !connected[index] &&
              !authFailed[index] && statusSeq[index] == seq
            ) {
              // The rescue is the retry now: spend the attempt it
              // scheduled by, so a further failure backs off from here.
              nextRetryDelayMs(index, 3000)
              try {
                camera.getStreamClient(MultiType.RTMP, index)
                  .reTry(0, "disconnect rescue: no reconnect followed the drop")
              } catch (_: Exception) {
              }
              emit("retrying", index, "Connection lost — reconnecting")
            }
          }, delay)
        } catch (_: Exception) {
          // The watchdog's silent-destination pass is the backstop.
        }
      }
    }
    override fun onAuthError() {
      authFailed[index] = true
      emit("failed", index, "Stream key ghalat hai ya live band ho chuki hai")
    }
    override fun onAuthSuccess() {}
  }

  private fun emit(state: String, index: Int, message: String?) {
    postMainOrInline {
      if (released) return@postMainOrInline
      if (state == "connecting" || state == "live" || state == "retrying" ||
        state == "failed" || state == "stopped"
      ) statusSeq[index]++
      lastStatusAt[index] = System.currentTimeMillis()
      if (state == "live") lastFrameProgressAt[index] = lastStatusAt[index]
      if (wantLive) {
        when (state) {
          "live" -> {
            val wasOffline = connected.none { it }
            authFailed[index] = false
            // Connected again: the next hiccup retries fast, not at the
            // backed-off delay the dead network had earned (issue 31).
            retryAttempts[index] = 0
            connected[index] = true
            connectedOnce = true
            if (wasOffline && showConnectionBreak) {
              try { main.removeCallbacks(endConnectionBreak) } catch (_: Exception) {}
              // A post throw left the break slate up over the recovered
              // live and skipped the status emit below.
              try {
                main.postDelayed(endConnectionBreak, 3000)
              } catch (_: Exception) {
                setConnectionBreak(false)
              }
            }
          }
          "retrying", "stopped", "failed" -> {
            connected[index] = false
            if (connectedOnce && connected.none { it }) {
              try { main.removeCallbacks(endConnectionBreak) } catch (_: Exception) {}
              setConnectionBreak(true)
            }
          }
        }
      }
      // Guarded: connected/authFailed are claimed above inside this
      // posted block, so a dispatcher throw escaped onto main.
      try { onStatus(mapOf("state" to state, "destination" to destinations[index], "message" to message)) } catch (_: Exception) {}
    }
  }

  /** A warning the operator must see while the live keeps running
   *  (mic silent, background protection lost): moves only the app's
   *  message, never destination state — the "recovering" pattern.
   *  Destination is the first configured one; JS ignores it here. */
  fun emitWarning(message: String) {
    postMainOrInline {
      if (released) return@postMainOrInline
      val index = urls.indexOfFirst { it.isNotBlank() }.let { if (it < 0) 0 else it }
      try { onStatus(mapOf("state" to "warning", "destination" to destinations[index], "message" to message)) } catch (_: Exception) {}
    }
  }

  /** LiveService could not protect this live in the background
   *  (issue 28): the stream may look fine while Android is free to
   *  kill it on a switch-away. Tell the operator once per live per
   *  distinct loss; never while the scorer has already stopped. */
  fun backgroundProtectionFailed(message: String) {
    postMainOrInline {
      if (released || !wantLive) return@postMainOrInline
      if (protectionWarnings.add(message)) emitWarning(message)
    }
  }

  /** A start failure that never reached a destination (camera or
   *  encoder would not start): fail EVERY configured destination
   *  that is not already live. Reporting destination 0 alone left
   *  Facebook "connecting" forever on a Facebook-only or
   *  YouTube+Facebook live — the app only leaves Connecting when
   *  every active destination has failed, so only Stop recovered.
   *  The words ride on the first target only: one message, naming a
   *  platform actually configured. Nothing configured (a
   *  preview-only failure) keeps the old destination-0 report. */
  private fun emitStartFailed(message: String) {
    val targets = urls.indices.filter { urls[it].isNotBlank() && !connected[it] }
    if (targets.isEmpty()) {
      emit("failed", 0, message)
      return
    }
    targets.forEachIndexed { n, i -> emit("failed", i, if (n == 0) message else null) }
  }

  // ---- props -------------------------------------------------------------------------------

  fun setUrls(list: List<String>) {
    urls = listOf(list.getOrElse(0) { "" }.trim(), list.getOrElse(1) { "" }.trim())
  }

  fun setStreaming(on: Boolean) {
    if (released) return
    if (on == wantLive) return
    wantLive = on
    try { main.removeCallbacks(endConnectionBreak) } catch (_: Exception) {}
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
    // Only the app's two choices: anything else restarted the
    // preview (and deferred under a live) for a size prepare()
    // then read as plain 720 anyway.
    if (value != 720 && value != 1080) return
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
    // NaN coerces to NaN: the painter's fit scale went NaN and the
    // native bar vanished for the session (the grade setters' rule).
    if (!value.isFinite()) return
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
  /** The rotation prepare() actually prepared the encoders with. A piece
   *  starting while streaming (the successor after a replay close) must
   *  configure its encoder with THIS, not a fresh orientation read: an
   *  orientation change during the live is deferred until the session
   *  ends, so the stream and the tap still run at the prepared rotation
   *  — a fresh read paired the new rotation metadata with the old
   *  picture and the piece played back turned. */
  private var preparedRotation = 90
  private var currentStreamBitrate = 2_500_000
  /** 0 = full bitrate, 1 = warm cap, 2 = severe cap (see applyThermalStep). */
  private var thermalLevel = 0
  private var lastBitrateStepAt = 0L
  private var thermalTicker: Runnable? = null
  /** Network/load cap, independent of heat (FAISAL, 2026-12-18: frame
   *  must not freeze, live must stay stable). Congestion used to step
   *  currentStreamBitrate down directly — then a thermal transition
   *  recomputed it from base and silently wiped the congestion step,
   *  bursting a full-bitrate queue into a weak network (the freeze /
   *  timestamp-jump cycle), and nothing ever stepped it back up, so
   *  one bad minute degraded the whole match. Two caps, one governor:
   *  effective = min(base, thermal, congestion); congestion recovers
   *  gradually once the network is clean again. */
  private var congestionCap = Int.MAX_VALUE
  private var lastCongestionCleanAt = 0L

  private fun applyStreamBitrate() {
    val next = minOf(streamBitrateFor(size.first), thermalBitrateCap(), congestionCap)
    if (next == currentStreamBitrate) return
    currentStreamBitrate = next
    try { camera.setVideoBitrateOnFly(currentStreamBitrate) } catch (_: Exception) {}
  }

  /** The bitrate cap for the current thermal level; Int.MAX_VALUE when cool. */
  private fun thermalBitrateCap(): Int = when (thermalLevel) {
    2 -> 1_800_000
    1 -> 3_200_000
    else -> Int.MAX_VALUE
  }

  /**
   * Thermal step-down, checked every 5 s while live or record-only is on.
   * MODERATE (2) caps the encoders at 3.2 Mbps, SEVERE (3+) at 1.8 Mbps —
   * on the fly, same encoders, timestamps untouched — and full bitrate only
   * returns at LIGHT (1) or below, so the cap cannot flap on the boundary
   * the way restoring at MODERATE did. The clean-recording encoder steps
   * with the stream encoder: it is half the encode load, and leaving it at
   * full bitrate left half the heat in place. Resolution/fps cannot change
   * mid-encoder; those are capped at prepare() from the same status.
   */
  private fun applyThermalStep() {
    try {
      val thermal = thermalStatus()
      val next = when {
        thermal >= 3 -> 2
        thermal == 2 && thermalLevel == 0 -> 1
        thermal <= 1 -> 0
        else -> thermalLevel
      }
      if (next == thermalLevel) return
      thermalLevel = next
      val base = streamBitrateFor(size.first)
      // Through the governor: a thermal change must not wipe the
      // congestion cap (see congestionCap).
      applyStreamBitrate()
      cleanRecorder.setBitrateOnFly(minOf(base, thermalBitrateCap()))
    } catch (_: Exception) {
    }
  }

  private fun armThermalTicker() {
    if (thermalTicker != null) return
    val r = object : Runnable {
      override fun run() {
        if (released || (!wantLive && !recordOnly)) {
          thermalTicker = null
          return
        }
        applyThermalStep()
        try {
          main.postDelayed(this, 5000)
        } catch (_: Exception) {
          // Dead ticker must not stay claimed: armThermalTicker would
          // never re-arm and the heat cap would silently stop applying
          // to both encoders for the rest of the session.
          thermalTicker = null
        }
      }
    }
    thermalTicker = r
    try {
      main.postDelayed(r, 5000)
    } catch (_: Exception) {
      // Best-effort arm: a throw here escaped setRecordOnly and skipped
      // its restartRecording tail; clearing lets the next arm retry.
      thermalTicker = null
    }
  }

  private fun streamBitrateFor(width: Int): Int = when {
    width >= 1920 -> 4_500_000
    width >= 1280 -> 2_500_000
    width >= 960 -> 1_500_000
    else -> 1_000_000
  }

  /** Low-RAM / small-heap / 32-bit-only phones: cap the stream at 720p30 so
   *  the encoder + GL chain + recording fit instead of OOM/ANR mid-live.
   *  minSdk is 24; every API used here exists at 24. */
  private fun isLowEndDevice(): Boolean = try {
    val am = context.getSystemService(Context.ACTIVITY_SERVICE) as android.app.ActivityManager
    am.isLowRamDevice || am.memoryClass <= 192 ||
      android.os.Build.SUPPORTED_ABIS.none { it.contains("64") }
  } catch (_: Exception) {
    false
  }

  /** Thermal status (API 29+; 0 = none/unknown on older Android). */
  private fun thermalStatus(): Int = try {
    if (android.os.Build.VERSION.SDK_INT >= 29) {
      val pm = context.getSystemService(Context.POWER_SERVICE) as android.os.PowerManager
      pm.currentThermalStatus
    } else {
      0
    }
  } catch (_: Exception) {
    0
  }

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
    // Only the app's two values: anything else restarted the
    // preview for a way prepare() never reads (it measures the
    // real orientation itself).
    if (value != "portrait" && value != "landscape") return
    if (value == screenWay) return
    val first = screenWay.isEmpty()
    screenWay = value
    if (!first) restartPreview()
  }

  private var micOn = true

  /** Phone microphone into the stream, or silence. */
  fun setMic(on: Boolean) {
    micOn = on
    // Turning the mic on when prepare() could not start it must say so,
    // not silently stay silent (issue 27).
    if (on && micUnavailable && !micWarningShown) {
      micWarningShown = true
      emitWarning(MIC_UNAVAILABLE_WARNING)
    }
    applyMic()
  }

  private fun applyMic() {
    try {
      // The file-audio feed rides the mic path: its effect only runs while the mic is live,
      // so an ad or replay with sound keeps the mic un-muted, and the scorer's choice is
      // restored when it ends. The mic's own samples are replaced, never mixed in.
      if (!micUnavailable && ((micOn && !fileAudio.mirrorOnly) || fileAudio.isActive)) camera.enableAudio() else camera.disableAudio()
    } catch (_: Exception) {
      // Audio not prepared yet; applied again once it is.
    }
  }

  /** A quality/fps/orientation change arrived while streaming or recording:
   *  it applies when that session ends, not under it (see restartPreview). */
  private var previewRestartDeferred = false

  /** Applies a deferred preview restart once nothing is streaming,
   *  recording, or starting to record. The start-in-flight check matters
   *  as much as isRecording: between a replay closing a piece and its
   *  successor's encoder starting, isRecording is false while the
   *  restart thread is already configuring that successor at the old
   *  size/rotation — restarting the preview in that window re-prepared
   *  the encoders and flipped the tap's portrait flag under the piece
   *  being born, the same distortion pass 18 deferred for a running
   *  piece. */
  private fun applyDeferredPreviewRestartIfIdle() {
    if (previewRestartDeferred && !released && !surfaceTeardownInFlight &&
      !camera.isStreaming && !camera.isRecording && !startInFlight.get()
    ) {
      restartPreview()
    }
  }

  /** Prepares again with the current size and way round; only while neither
   *  streaming nor recording. A record-only piece is a session like a live:
   *  restarting the preview under it re-prepared the stream/audio encoders
   *  the piece was feeding from and flipped the tap's portrait flag against
   *  the piece encoder's own size/rotation, so rotating the phone (or a
   *  quality/fps change) mid-record-only distorted the clean recording for
   *  the rest of the piece — the whole match, if no replay closed it. The
   *  change is deferred instead: the next piece prepares at the new
   *  settings, and the preview itself restarts once recording/live ends. */
  private fun restartPreview() {
    if (camera.isStreaming || camera.isRecording || startInFlight.get()) {
      previewRestartDeferred = true
      return
    }
    previewRestartDeferred = false
    val was = camera.isOnPreview
    // Guarded like surfaceDestroyed/release: a stopPreview throw here
    // skipped prepared=false and the startPreview tail, and the
    // deferred flag was already cleared — the preview stayed dead at
    // the old settings with nothing left to retry it.
    if (was) try { camera.stopPreview() } catch (_: Exception) {}
    prepared = false
    if (was && surfaceReady) startPreview()
  }


  // Back-lens choice (FAISAL, 2026-12-14): his main camera is broken and
  // the ultra-wide lens is the one that works, but the app always opened
  // the first back camera Pedro finds — the broken main — and the preview
  // was white. "ultrawide" opens the shortest-focal-length back lens
  // instead (a separate logical camera, or a physical lens of the logical
  // main camera). Phones with no ultra-wide simply stay on main and the
  // app hides the Lens tool (onLens reports availability).
  private var lens = "main"
  private var ultrawideCandidates: List<String>? = null
  /** Candidate ids that are PHYSICAL lenses of a logical camera. These must
   *  NOT be opened with switchCamera/startPreview(id) — Android only opens
   *  logical cameras that way, so a physical ultra-wide id opened directly
   *  throws or draws white (FAISAL 2026-12-14 23:58, 1.0.42: Ultra Wide
   *  selected, white screen, "camera could not start", recording empty).
   *  Pedro's openPhysicalCamera(id) is the right door: it keeps the logical
   *  camera open and pins its stream to that physical lens. */
  private var physicalParents: Map<String, String> = emptyMap()
  /** A physical lens is currently pinned; returning to Main must unpin it
   *  (switchCamera(mainId) alone reopens the logical camera with the
   *  physical pin still set, so "Main" kept showing the ultra-wide). */
  private var physicalPinned = false
  /** Which candidate the Ultra Wide button is on: if one still draws white,
   *  the frame watch advances to the next back lens instead of giving up. */
  private var ultraCandidateIndex = 0
  /** Ultra-wide focal / main focal (≈0.6): the effective zoom the ultra-wide
   *  lens shows at its own 1×. Pinch zoom is one effective scale across both
   *  lenses (FAISAL, 2026-12-14: pinch out past 1× goes to 0.6× ultra-wide). */
  private var ultraRatio = 0.6f
  /** The main lens gave no frames and the ultra-wide took over by itself:
   *  never fight the operator's later explicit Lens choice, and never loop. */
  private var lensAutoFellBack = false
  /** Bumped by every armLensFrameWatch: only the latest watch may judge
   *  the open lens. Watches were told apart only by lens + candidate
   *  index, so a watch armed before a flip away and back (or a pinch
   *  crossing out and back) to the same lens/index fired on its old
   *  clock — half a second after the camera reopened, too few frames
   *  drawn yet — and advanced past a working candidate. */
  private var lensWatchGeneration = 0

  /** Every other back lens, best ultra-wide guess first. Enumeration is
   *  deliberately exhaustive (FAISAL, 2026-12-14 evening: detection failed
   *  on his phone, the Lens tool never appeared and the white preview
   *  stayed): every back logical camera AND every physical lens of every
   *  back logical camera, not just the first one's. Known short focal
   *  lengths sort first; lenses whose focal length the phone will not
   *  report are still candidates, tried after — a button that tries the
   *  wrong lens beats no button at all. */
  private fun ultrawideCandidateIds(): List<String> {
    ultrawideCandidates?.let { return it }
    val result = try {
      val manager = context.getSystemService(Context.CAMERA_SERVICE) as android.hardware.camera2.CameraManager
      fun chars(id: String) = try { manager.getCameraCharacteristics(id) } catch (_: Exception) { null }
      fun focal(id: String): Float? = chars(id)
        ?.get(android.hardware.camera2.CameraCharacteristics.LENS_INFO_AVAILABLE_FOCAL_LENGTHS)
        ?.minOrNull()
      fun sensorArea(id: String): Float = chars(id)
        ?.get(android.hardware.camera2.CameraCharacteristics.SENSOR_INFO_PHYSICAL_SIZE)
        ?.let { it.width * it.height } ?: 0f
      fun isBack(id: String): Boolean =
        chars(id)?.get(android.hardware.camera2.CameraCharacteristics.LENS_FACING) ==
          android.hardware.camera2.CameraCharacteristics.LENS_FACING_BACK
      val backIds = manager.cameraIdList.filter { isBack(it) }
      val mainId = backIds.firstOrNull()
      val parents = mutableMapOf<String, String>()
      val physical = if (android.os.Build.VERSION.SDK_INT >= 28) {
        backIds.flatMap { id ->
          try { manager.getCameraCharacteristics(id).physicalCameraIds.onEach { parents.putIfAbsent(it, id) }.toList() } catch (_: Exception) { emptyList() }
        }
      } else emptyList()
      // The main lens reference: among physical lenses the main one has the
      // largest sensor; with no physical list, the first back camera's
      // SHORTEST focal length may itself be the ultra-wide's (logical
      // cameras report every lens), so only trust it when nothing else exists.
      val mainPhysical = physical.maxByOrNull { sensorArea(it) }
      val mainFocal = mainPhysical?.let { focal(it) } ?: mainId?.let { focal(it) }
      val all = (backIds + physical).distinct()
        .filter { it != mainId && it != mainPhysical }
        .map { it to focal(it) }
      val knownUltra = all
        .filter { it.second != null && (mainFocal == null || it.second!! < mainFocal * 0.85f) }
        .sortedBy { it.second }
      val rest = all.filter { it !in knownUltra }
        .sortedBy { it.second ?: Float.MAX_VALUE }
      val ordered = knownUltra + rest
      val best = knownUltra.firstOrNull()
      if (best?.second != null && mainFocal != null && mainFocal > 0f) {
        ultraRatio = (best.second!! / mainFocal).coerceIn(0.4f, 0.85f)
      }
      // Public IDs can be opened directly even with a broken main sensor.
      physicalParents = parents.filterKeys { it !in backIds }
      ordered.map { it.first }
    } catch (_: Exception) { emptyList() }
    // Only a found list is cached: an empty one may be a transient
    // enumeration failure (camera service busy at first open), and
    // caching it hid the Lens tool and disarmed every white-lens
    // fallback for the life of the view.
    if (result.isNotEmpty()) ultrawideCandidates = result
    return result
  }

  private fun ultrawideCameraId(): String? {
    val ids = ultrawideCandidateIds()
    if (ids.isEmpty()) return null
    return ids[ultraCandidateIndex.coerceIn(0, ids.size - 1)]
  }

  /** Open the ultra-wide candidate at [ultraCandidateIndex], walking to the
   *  next back lens whenever the switch itself throws. False = none opened. */
  private fun openUltrawideCandidate(): Boolean {
    val ids = ultrawideCandidateIds()
    while (ultraCandidateIndex < ids.size) {
      val id = ids[ultraCandidateIndex]
      try {
        val parent = physicalParents[id]
        val device = parent ?: id
        if (physicalPinned && (parent == null || camera.currentCameraId != device)) {
          camera.openPhysicalCamera(null)
          physicalPinned = false
        }
        if (!camera.isOnPreview) {
          // switchCamera(id) alone only sets an ID before preview.
          camera.startPreview(device, size.first, size.second, CameraHelper.getCameraOrientation(context))
        } else if (camera.currentCameraId != device) {
          camera.switchCamera(device)
        }
        if (parent != null) {
          camera.openPhysicalCamera(id)
          physicalPinned = true
        }
        return true
      } catch (_: Exception) {
        ultraCandidateIndex++
      }
    }
    return false
  }

  /** Back to the plain main lens, unpinning any physical lens first. */
  private fun openMainLens() {
    if (physicalPinned) {
      // Android uses null to clear a physical camera selection.
      // The pin is only forgotten once the unpin actually happened: a
      // throw here left the camera still pinned to the ultra-wide while
      // physicalPinned read false, so the next "Main" took the plain
      // switchCamera path and reopened the logical camera with the pin
      // still set — Main kept showing the ultra-wide.
      camera.openPhysicalCamera(null)
      physicalPinned = false
      if (camera.currentCameraId == mainCameraId()) return
    }
    val id = mainCameraId()
    if (id != null) camera.switchCamera(id) else camera.switchCamera()
  }

  /** The back camera has just (re)opened claiming the main lens while a
   *  physical ultra-wide pin from an earlier session is still set in
   *  Pedro (the pin survives switchCamera/stopPreview — see
   *  openMainLens): unpin it, or "Main" keeps showing the ultra-wide
   *  while zoom maths and the persisted choice describe the main lens.
   *  Best-effort: the flag is only forgotten once the unpin happened,
   *  so a later Main switch retries it through openMainLens. */
  private fun unpinPhysicalIfMain() {
    if (facing != CameraHelper.Facing.BACK || lens != "main" || !physicalPinned) return
    try {
      camera.openPhysicalCamera(null)
      physicalPinned = false
    } catch (_: Exception) {
    }
  }

  /** Every ultra-wide candidate failed the watch (drew white, or threw
   *  on the switch): the logical main camera at sub-1x optical zoom —
   *  on logical multi-cameras the HAL itself switches to the ultra-wide
   *  below 1x. Never just leave the white screen (and its empty
   *  recording) standing. The main lens is CLAIMED as main: leaving
   *  lens reading "ultrawide" over the open main camera skewed every
   *  effective-zoom computation by ultraRatio, persisted a lens that
   *  was not open, and disarmed the recording watchdog's own fallback.
   *  lensAutoFellBack marks the settle so the watch and the remembered
   *  sub-1x zoom do not reopen the exhausted candidates. */
  private fun openMainAtUltraZoom() {
    openMainLens()
    lens = "main"
    lensAutoFellBack = true
    // setOpticalZoom expects a focal length in mm, not a zoom ratio.
    backZoom = ultraRatio
    applyCameraControls()
    // Guarded like switchLensInternal: an attach throw here skipped
    // the lens/preview emits and the recording restart below, leaving
    // the settle lens open with recording still dead.
    try { attachOverlay() } catch (_: Exception) {}
    emitLens()
    emit("preview", 0, null)
    if (recordOn && (recordOnly || wantLive) && !camera.isRecording) restartRecording(25)
  }

  /**
   * No-frames lens fallback (FAISAL, 2026-12-14): the preview is white and
   * the recording piece collects no frames because the main lens is dead,
   * while the ultra-wide works. If the open back lens draws no frames in
   * the first seconds, switch to the ultra-wide by itself, tell the app
   * (onLens, so the choice is persisted), and let recording restart on the
   * working lens instead of failing piece after piece on the dead one.
   */
  private fun armLensFrameWatch() {
    // Every arm supersedes the watches before it, including an arm that
    // then decides no watch is needed (flipped to front): a stale watch
    // must not judge a lens opened after it was armed.
    val generation = ++lensWatchGeneration
    // Best-effort in itself (the generation bump above stays outside, so
    // a failed arm still supersedes stale watches): the arm sits before
    // the recording restart in setLens and before startRecording in
    // startPreview, and in switchLensInternal's finally before the pinch
    // applies its zoom — a throw here skipped those tails or reported a
    // working preview/lens as failed.
    try {
      if (facing != CameraHelper.Facing.BACK) return
      if (lens == "main" && lensAutoFellBack) return
      if (ultrawideCandidateIds().isEmpty()) return
      val watchLens = lens
      val watchIndex = ultraCandidateIndex
      val watchFilter = gradeFilter
      val startFrames = watchFilter.framesDrawn
      main.postDelayed({
        if (generation != lensWatchGeneration) return@postDelayed
        if (released || !camera.isOnPreview || facing != CameraHelper.Facing.BACK) return@postDelayed
        if (lens != watchLens || ultraCandidateIndex != watchIndex) return@postDelayed
        val drawn = (watchFilter.framesDrawn - startFrames) +
          if (gradeFilter !== watchFilter) gradeFilter.framesDrawn else 0L
        // A dead lens still draws GL frames — a uniform white texture at full
        // rate — so "frames drawn" alone never fired this fallback on
        // FAISAL's phone. The sampled pixels are the evidence.
        // Current filter only: a replaced watchFilter keeps its
        // last blankWhite forever, and judging by it switched a
        // lens whose new filter was drawing a real picture.
        val blank = gradeFilter.blankWhite
        if (drawn > 5L && !blank) return@postDelayed
        // No frames and no white evidence while the surface is gone
        // (screen off / backgrounded within the watch window) is no
        // evidence at all: the GL chain simply is not drawing. Judging
        // it switched a working main lens to the ultra-wide unasked
        // and persisted that choice. White evidence still judges —
        // the off-screen live draws the encoder pass.
        if (!blank && !surfaceReady) return@postDelayed
        if (watchLens == "ultrawide") {
          // This candidate is white too: try the next back lens, if any.
          if (ultraCandidateIndex + 1 >= ultrawideCandidateIds().size) {
            // Every candidate drew white: last resort (see there).
            try { openMainAtUltraZoom() } catch (_: Exception) {}
            return@postDelayed
          }
          ultraCandidateIndex++
        } else {
          lensAutoFellBack = true
          lens = "ultrawide"
          // A fresh walk from the best candidate, like every other switch
          // to the ultra-wide: a walk that exhausted the candidates while
          // the preview was opening (each switch threw, camera busy) left
          // the index past the end, and this fallback then tried no lens
          // at all before giving up on the white main lens.
          ultraCandidateIndex = 0
        }
        try {
          if (!openUltrawideCandidate()) {
            if (watchLens == "main") {
              // Still on the main lens: do not claim the ultra-wide, or the
              // zero-frame watchdog's own lens fallback becomes a no-op
              // (lens already "ultrawide") and pieces fail in silence.
              lens = "main"
              emitLens()
              emit("failed", 0, "Camera did not switch to the ultra-wide lens")
            } else {
              // The remaining candidates exhausted by THROWING on the
              // switch, not by drawing white: the camera is still on
              // the white candidate with no watch armed over it, so it
              // stayed white for the session. Same last resort as the
              // white-exhausted walk above.
              openMainAtUltraZoom()
            }
            return@postDelayed
          }
          applyCameraControls()
          // Guarded: an attach throw skipped the emits, the recording
          // restart AND the watch arm below (the catch only emitted
          // failed), so the candidate just opened went unwatched.
          try { attachOverlay() } catch (_: Exception) {}
          emitLens()
          emit("preview", 0, null)
          if (recordOn && (recordOnly || wantLive) && !camera.isRecording) restartRecording(25)
          armLensFrameWatch()
        } catch (e: Exception) {
          emit("failed", 0, "Camera did not switch to the ultra-wide lens: ${e.message}")
        }
      }, 3_500)
    } catch (_: Exception) {
    }
  }

  /** The main back camera's id: switching back to it must name it — Pedro's
   *  no-arg switchCamera() flips front/back, so "Lens: Main" used to flip
   *  to the front camera instead of returning to the main lens. */
  private fun mainCameraId(): String? = try {
    val manager = context.getSystemService(Context.CAMERA_SERVICE) as android.hardware.camera2.CameraManager
    manager.cameraIdList.firstOrNull { id ->
      try {
        manager.getCameraCharacteristics(id)
          .get(android.hardware.camera2.CameraCharacteristics.LENS_FACING) ==
          android.hardware.camera2.CameraCharacteristics.LENS_FACING_BACK
      } catch (_: Exception) { false }
    }
  } catch (_: Exception) { null }

  private fun emitLens() {
    // Best-effort in itself: it sits BEFORE the watch arm / recording
    // restart in startPreview, the lens-watch fallback and the settle,
    // and mid-try in setFacing before flipped=true — a dispatcher throw
    // skipped those tails, or reverted a flip that had happened.
    try {
      onLens(mapOf("ultrawide" to (ultrawideCameraId() != null), "lens" to lens))
    } catch (_: Exception) {
    }
  }

  /** "main" | "ultrawide": which back lens opens. Applies at once on preview. */
  fun setLens(value: String) {
    val next = if (value == "ultrawide") "ultrawide" else "main"
    if (next == lens) { emitLens(); return }
    // The Lens tool means the framing, not just the hardware: Ultra shows
    // the wide ≈0.6× picture, Main shows at least 1×. (Pinch crossing calls
    // switchLensInternal directly and keeps its continuous effective zoom.)
    val previousBackZoom = backZoom
    val previousAutoFellBack = lensAutoFellBack
    if (next == "ultrawide") {
      if (backZoom >= 0.95f) backZoom = ultraRatio
    } else {
      lensAutoFellBack = false
      if (backZoom < 1f) backZoom = 1f
    }
    val previousLens = lens
    lens = next
    if (next == "ultrawide") ultraCandidateIndex = 0
    if (camera.isOnPreview && facing == CameraHelper.Facing.BACK) {
      var switched = false
      try {
        if (lens == "ultrawide") {
          if (!openUltrawideCandidate()) openMainAtUltraZoom()
        } else {
          openMainLens()
        }
        switched = true
        applyCameraControls()
        // Guarded: an attach throw landed in the catch below, which
        // armed the watch but reported "Lens did not switch" over a
        // lens that had, and skipped the recording restart.
        try { attachOverlay() } catch (_: Exception) {}
        armLensFrameWatch()
        reportZoom()
        // A piece recording on the dead/white lens collects no frames and
        // ends as "Recording did not save": close it via the failure path
        // is overkill — if recording is not running, start a fresh piece
        // on the lens just opened.
        if (recordOn && (recordOnly || wantLive) && !camera.isRecording) restartRecording(25)
      } catch (e: Exception) {
        if (!switched) {
          // The switch never happened: revert, or the app persists a lens
          // that is not open and the Lens tool needs two taps to retry.
          // The framing/fallback state set above reverts with it: a
          // failed Ultra left backZoom sub-1x on the main lens (the next
          // zoom restore then switched lenses unasked), and a failed
          // Main left it at 1x on the ultra-wide (framing jumped) with
          // the auto-fallback re-armed over a lens already fallen back.
          lens = previousLens
          backZoom = previousBackZoom
          lensAutoFellBack = previousAutoFellBack
        } else {
          // The lens DID switch; a later step threw. Reverting claimed
          // the old lens while the new one was open (zoom maths, the
          // persisted choice and the next switch all wrong), and the
          // throw skipped the frame watch — arm it here so a white
          // lens is still advanced past or fallen back from.
          try { armLensFrameWatch() } catch (_: Exception) {}
        }
        emit("failed", 0, "Lens did not switch: ${e.message}")
      }
    }
    emitLens()
  }

  fun setFacing(value: String) {
    val next = if (value == "front") CameraHelper.Facing.FRONT else CameraHelper.Facing.BACK
    if (next == facing) return
    val previousFacing = facing
    facing = next
    if (camera.isOnPreview) {
      var flipped = false
      try {
        if (next == CameraHelper.Facing.FRONT && physicalPinned) {
          camera.openPhysicalCamera(null)
          physicalPinned = false
        }
        if (facing == CameraHelper.Facing.BACK && lens == "ultrawide" && ultrawideCandidateIds().isNotEmpty()) {
          ultraCandidateIndex = 0
          if (!openUltrawideCandidate()) {
            // Flipped back to the plain back camera, not the ultra-wide:
            // claim main, or zoom maths and the persisted lens choice
            // describe a lens that is not open.
            openMainLens()
            lens = "main"
            emitLens()
          }
        } else {
          camera.switchCamera()
          if (facing == CameraHelper.Facing.BACK && lens == "ultrawide") {
            lens = "main"
            emitLens()
          }
        }
        flipped = true
        // Flipping back to a claimed main lens with an ultra-wide pin
        // still set from before the front flip shows the ultra-wide
        // under a "main" claim (see unpinPhysicalIfMain).
        unpinPhysicalIfMain()
        // Restores this camera's remembered zoom (Pedro reset it to 1× when
        // the other camera closed) — see applyRememberedZoom.
        applyCameraControls()
        // Flipping back reopens a back lens (candidate walk reset to the
        // first ultra-wide above): without the frame watch a white lens
        // here was never advanced past or fallen back from — it draws
        // white frames at full rate, so the recording watchdog reads
        // health while the piece records white. Every other lens open
        // arms this watch; the flip was the one that did not.
        armLensFrameWatch()
        // Like the Lens tap: a flip opens a fresh lens, so a recording
        // that died on the old camera restarts on this one instead of
        // staying dead until some unrelated close. No-op while a piece
        // is running (the flip keeps it recording).
        if (recordOn && (recordOnly || wantLive) && !camera.isRecording) restartRecording(25)
      } catch (e: Exception) {
        if (!flipped) {
          // The camera never flipped: claim the facing that is actually
          // open, like the lens switches revert. Keeping the new facing
          // made the next flip a no-op (next == facing) or flipped the
          // wrong way, and zoom/watch maths described a camera not open.
          facing = previousFacing
        } else {
          // The camera DID flip; a later step threw before the frame
          // watch armed. Reverting claimed the old facing while the new
          // camera was open, so the next flip flipped the wrong way —
          // and the reopened back lens went unwatched. Arm it here.
          try { armLensFrameWatch() } catch (_: Exception) {}
        }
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
      playStreamClip("horn.wav", 1f)
    }
    // Rotating facts exist only in the native painter's own bar, and their
    // window changes every four seconds (ScorePainter.rotFacts). With the
    // app-drawn picture on air they are already inside it, so repainting
    // every second was a full-frame bitmap redraw + GL texture upload that
    // changed nothing — heat and main-thread work for an identical frame.
    val rotating = overlayBitmap == null && (m.optJSONArray("facts")?.length() ?: 0) > 1
    if (!bowlerLive && !flipping && !laning && !rotating) {
      // One last frame as the ticker stops: if a flip or a lane run just
      // ended, this is the frame that hands the bar back to the app's own
      // picture (repaint() draws the painter's bar only while a moment runs).
      repaint()
      return
    }
    repaint()
    // Facts-only: wake just after the next four-second window starts.
    val factsDelay = 4000L - (now % 4000L) + 50L
    // Guarded: a re-arm throw froze the flip/lane mid-animation (the
    // next model update re-arms through armOverlayTicker).
    try {
      main.postDelayed(overlayTicker, if (flipping || laning) 50 else if (bowlerLive) 100 else factsDelay)
    } catch (_: Exception) {
    }
  }

  private fun armOverlayTicker() {
    try { main.removeCallbacks(overlayTicker) } catch (_: Exception) {}
    // Best-effort: the arm sits at setModel's tail, and a post throw
    // escaped into the prop after the model was already claimed.
    try { main.postDelayed(overlayTicker, 100) } catch (_: Exception) {}
  }

  fun setOverlayImage(uri: String?) {
    loadImage("overlay", {
      // Uri.path decodes %20 etc. (the team-logo path already did):
      // an overlay in a folder with a space never opened.
      if (uri.isNullOrBlank()) null else decodeFileBounded(
        if (uri.startsWith("file://")) android.net.Uri.parse(uri).path ?: uri.removePrefix("file://") else uri, 1920)
    }) { next ->
      val old = overlayBitmap
      when {
        // The board's picture landed: its entrance starts now, crossfading
        // over whatever was showing (a graphic, a slate, an ad).
        pendingBarEntrance -> {
          overlayBitmap = next
          startBarEntrance(old)
        }
        // The replacement picture landed while the board was sliding out:
        // crossfade it in over the held board instead of popping.
        barAnimKind == "out" -> {
          overlayBitmap = next
          animFromBitmap = old
          animFromWasBar = true
          barAnimKind = "cross"
          barAnimDur = 260L
          barAnimStartedAt = System.currentTimeMillis()
          armBarAnimTicker()
        }
        // A graphic arriving or leaving while the board stays hidden (or
        // one graphic replacing another): crossfade its picture too, so
        // no broadcast graphic pops. The whoosh is setGraphic's.
        barAnimKind == null && old != null && next != null &&
          System.currentTimeMillis() - graphicChangedAt < 1500 -> {
          overlayBitmap = next
          animFromBitmap = old
          animFromWasBar = false
          barAnimKind = "cross"
          barAnimDur = 260L
          barAnimStartedAt = System.currentTimeMillis()
          armBarAnimTicker()
        }
        else -> {
          overlayBitmap = next
          if (old !== next && old !== animFromBitmap) old?.recycle()
        }
      }
    }
  }

  /** Decode with a hard size cap: a huge gallery/logo file must never OOM the live. */
  private fun sampleSize(w: Int, h: Int, maxDim: Int): Int {
    var sample = 1
    while (w / (sample * 2) >= maxDim || h / (sample * 2) >= maxDim) sample *= 2
    return sample
  }

  /** EXIF orientation applied: BitmapFactory ignores it, so a
   *  camera JPEG logo (sideways in the file, upright in the app's
   *  own Image) drew turned on the stream. */
  private fun applyExif(bitmap: android.graphics.Bitmap?, orientation: Int): android.graphics.Bitmap? {
    if (bitmap == null) return null
    val matrix = android.graphics.Matrix()
    when (orientation) {
      android.media.ExifInterface.ORIENTATION_FLIP_HORIZONTAL -> matrix.postScale(-1f, 1f)
      android.media.ExifInterface.ORIENTATION_ROTATE_180 -> matrix.postRotate(180f)
      android.media.ExifInterface.ORIENTATION_FLIP_VERTICAL -> matrix.postScale(1f, -1f)
      android.media.ExifInterface.ORIENTATION_TRANSPOSE -> { matrix.postRotate(90f); matrix.postScale(-1f, 1f) }
      android.media.ExifInterface.ORIENTATION_ROTATE_90 -> matrix.postRotate(90f)
      android.media.ExifInterface.ORIENTATION_TRANSVERSE -> { matrix.postRotate(270f); matrix.postScale(-1f, 1f) }
      android.media.ExifInterface.ORIENTATION_ROTATE_270 -> matrix.postRotate(270f)
      else -> return bitmap
    }
    return try {
      val turned = android.graphics.Bitmap.createBitmap(bitmap, 0, 0, bitmap.width, bitmap.height, matrix, true)
      if (turned !== bitmap) try { bitmap.recycle() } catch (_: Exception) {}
      turned
    } catch (_: Exception) {
      bitmap
    }
  }

  private fun exifOrientationFile(path: String): Int = try {
    android.media.ExifInterface(path).getAttributeInt(
      android.media.ExifInterface.TAG_ORIENTATION, android.media.ExifInterface.ORIENTATION_NORMAL)
  } catch (_: Exception) { android.media.ExifInterface.ORIENTATION_NORMAL }

  private fun decodeFileBounded(path: String, maxDim: Int): android.graphics.Bitmap? {
    val bounds = android.graphics.BitmapFactory.Options().apply { inJustDecodeBounds = true }
    android.graphics.BitmapFactory.decodeFile(path, bounds)
    if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null
    val opts = android.graphics.BitmapFactory.Options().apply {
      inSampleSize = sampleSize(bounds.outWidth, bounds.outHeight, maxDim)
    }
    val decoded = android.graphics.BitmapFactory.decodeFile(path, opts)
    // A decoder ignoring inSampleSize handed back full size.
    if (decoded != null && maxOf(decoded.width, decoded.height) > maxDim * 2) {
      try { decoded.recycle() } catch (_: Exception) {}
      return null
    }
    return applyExif(decoded, exifOrientationFile(path))
  }

  private fun decodeStreamBounded(open: () -> java.io.InputStream?, maxDim: Int): android.graphics.Bitmap? {
    val bounds = android.graphics.BitmapFactory.Options().apply { inJustDecodeBounds = true }
    // Close guarded apart from the decode: .use let a close throw replace
    // the decoded bitmap, and the caller's guard turned a good logo/
    // overlay into initials/blank over a stream that had already read.
    val boundsStream = open() ?: return null
    try {
      android.graphics.BitmapFactory.decodeStream(boundsStream, null, bounds)
    } finally {
      try { boundsStream.close() } catch (_: Exception) {}
    }
    if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null
    val opts = android.graphics.BitmapFactory.Options().apply {
      inSampleSize = sampleSize(bounds.outWidth, bounds.outHeight, maxDim)
    }
    var orientation = android.media.ExifInterface.ORIENTATION_NORMAL
    val exifStream = try { open() } catch (_: Exception) { null }
    if (exifStream != null) {
      try {
        orientation = android.media.ExifInterface(exifStream).getAttributeInt(
          android.media.ExifInterface.TAG_ORIENTATION, android.media.ExifInterface.ORIENTATION_NORMAL)
      } catch (_: Exception) {
      } finally {
        try { exifStream.close() } catch (_: Exception) {}
      }
    }
    val stream = open() ?: return null
    try {
      val decoded = android.graphics.BitmapFactory.decodeStream(stream, null, opts)
      if (decoded != null && maxOf(decoded.width, decoded.height) > maxDim * 2) {
        try { decoded.recycle() } catch (_: Exception) {}
        return null
      }
      return applyExif(decoded, orientation)
    } finally {
      try { stream.close() } catch (_: Exception) {}
    }
  }

  private fun decodeBytesBounded(bytes: ByteArray, maxDim: Int): android.graphics.Bitmap? {
    val bounds = android.graphics.BitmapFactory.Options().apply { inJustDecodeBounds = true }
    android.graphics.BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
    if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null
    val opts = android.graphics.BitmapFactory.Options().apply {
      inSampleSize = sampleSize(bounds.outWidth, bounds.outHeight, maxDim)
    }
    val decoded = android.graphics.BitmapFactory.decodeByteArray(bytes, 0, bytes.size, opts)
    if (decoded != null && maxOf(decoded.width, decoded.height) > maxDim * 2) {
      try { decoded.recycle() } catch (_: Exception) {}
      return null
    }
    val orientation = try {
      android.media.ExifInterface(java.io.ByteArrayInputStream(bytes)).getAttributeInt(
        android.media.ExifInterface.TAG_ORIENTATION, android.media.ExifInterface.ORIENTATION_NORMAL)
    } catch (_: Exception) { android.media.ExifInterface.ORIENTATION_NORMAL }
    return applyExif(decoded, orientation)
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
    imageJobs.remove(key)?.let { try { imageWorker.removeCallbacks(it) } catch (_: Exception) {} }
    val job = Runnable {
      val bitmap = try { decode() } catch (_: Exception) { null }
      val deliver = Runnable {
        if (released || imageVersions[key] != version) {
          try { bitmap?.recycle() } catch (_: Exception) {}
        } else {
          imageJobs.remove(key)
          // Guarded: apply claims the bitmap (assigns, recycles the
          // old) before repaint — a throw skipped the repaint, escaped
          // onto main, and in the inline fallback below recycled the
          // bitmap apply had just installed.
          try { apply(bitmap) } catch (_: Exception) {}
          repaint()
        }
      }
      // A post throw left the job claimed in imageJobs and the bitmap
      // unrecycled; deliver inline (or recycle) instead.
      try { main.post(deliver) } catch (_: Exception) {
        try { deliver.run() } catch (_: Exception) { try { bitmap?.recycle() } catch (_: Exception) {} }
      }
    }
    imageJobs[key] = job
    // The slot (and the caller's claimed value, e.g. a logo) is taken
    // before this post: a throw escaped the prop and the image never
    // loaded or retried. Fall back to main, then give the slot back.
    try {
      imageWorker.post(job)
    } catch (_: Exception) {
      try {
        main.post(job)
      } catch (_: Exception) {
        if (imageJobs[key] === job) imageJobs.remove(key)
      }
    }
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
    graphicChangedAt = System.currentTimeMillis()
    if (!graphicSoundsOn || mirrorFilter != null) return
    // Light whoosh (FAISAL, 2026-12-15): well under the mic, and from
    // memory so it lands with the graphic, not after it.
    playStreamClip(if (arriving) "whoosh-in.wav" else "whoosh-out.wav", WHOOSH_GAIN)
  }

  /**
   * The scoreboard itself is on air or not (the app's scoreBar prop). A
   * flip is the board's real entrance or exit — the Show score bar toggle,
   * a graphic / ad / break slate taking the frame, or the board returning
   * after one — so it gets the broadcast treatment FAISAL asked for
   * (2026-12-15): a slide-and-fade animation with the light whoosh, in
   * step with the picture. When a graphic is the other half of the flip
   * its whoosh already sounded, so the board stays silent and only
   * animates. A replay never flips this (the app holds it steady), so
   * the wipe owns that transition alone.
   */
  fun setScoreBar(on: Boolean) {
    if (scoreBarOnAir == on) return
    val prev = scoreBarOnAir
    scoreBarOnAir = on
    if (released) return
    if (prev == null) {
      // First prop: the board's first picture slides in when it lands,
      // silently — nobody asked for a sound yet.
      if (on) pendingBarEntrance = true
      return
    }
    if (replayPlayer != null || replayBusy) {
      pendingBarEntrance = false
      return
    }
    val now = System.currentTimeMillis()
    if (on) {
      pendingBarEntrance = true
      pendingBarWhoosh = graphicSoundsOn && now - graphicChangedAt > 600
      if (overlayBitmap == null && model != null && barAnimKind == null) {
        // The fallback painter draws the board itself: nothing to wait for.
        startBarEntrance(null)
      } else {
        // If the capture never lands, do not animate a stale picture late.
        barEntranceTimeout?.let { try { main.removeCallbacks(it) } catch (_: Exception) {} }
        val timeout = Runnable { pendingBarEntrance = false; pendingBarWhoosh = false }
        barEntranceTimeout = timeout
        try { main.postDelayed(timeout, 1500) } catch (_: Exception) {}
      }
    } else {
      pendingBarEntrance = false
      pendingBarWhoosh = false
      barEntranceTimeout?.let { try { main.removeCallbacks(it) } catch (_: Exception) {} }
      // Slide the showing board out now; the replacement picture
      // crossfades over it when it lands (setOverlayImage).
      if (animFromBitmap !== overlayBitmap) animFromBitmap?.recycle()
      animFromBitmap = null
      barAnimKind = "out"
      barAnimDur = 240L
      barAnimStartedAt = now
      armBarAnimTicker()
      repaint()
      // The exit whoosh waits a beat: if a graphic is arriving in the
      // same render its in-whoosh is the sound, not two at once. An ad
      // taking the frame owns the audio itself.
      barExitWhoosh?.let { try { main.removeCallbacks(it) } catch (_: Exception) {} }
      val whoosh = Runnable {
        if (!released && scoreBarOnAir == false && graphicSoundsOn &&
          System.currentTimeMillis() - graphicChangedAt > 600 && adVideoFilter == null && mirrorFilter == null) {
          playStreamClip("whoosh-out.wav", WHOOSH_GAIN)
        }
      }
      barExitWhoosh = whoosh
      try { main.postDelayed(whoosh, 140) } catch (_: Exception) {}
    }
  }

  /** Starts the board's entrance over [from], the picture it replaces. */
  private fun startBarEntrance(from: android.graphics.Bitmap?) {
    pendingBarEntrance = false
    barEntranceTimeout?.let { try { main.removeCallbacks(it) } catch (_: Exception) {} }
    if (animFromBitmap !== from && animFromBitmap !== overlayBitmap) animFromBitmap?.recycle()
    animFromBitmap = from
    animFromWasBar = false
    barAnimKind = "in"
    barAnimDur = 300L
    barAnimStartedAt = System.currentTimeMillis()
    if (pendingBarWhoosh && graphicSoundsOn &&
      barAnimStartedAt - graphicChangedAt > 600) {
      playStreamClip("whoosh-in.wav", WHOOSH_GAIN)
    }
    pendingBarWhoosh = false
    armBarAnimTicker()
    repaint()
  }

  private fun armBarAnimTicker() {
    // Vsync-driven, not a 33 ms timer: the timer capped the board at
    // ~30 fps and drifted against the display, which read as laggy /
    // not smooth (FAISAL, 2026-12-15). Choreographer lands each frame
    // on the display's own beat; durations are short (300/240 ms) so
    // the board feels fast, not floaty.
    try {
      Choreographer.getInstance().postFrameCallback { tickBarAnim() }
    } catch (_: Throwable) {
      try { main.postDelayed(barAnimTicker, 16) } catch (_: Exception) {}
    }
  }

  private fun tickBarAnim() {
    val kind = barAnimKind ?: return
    repaint()
    val t = (System.currentTimeMillis() - barAnimStartedAt).toFloat() / barAnimDur
    if (t < 1f) {
      armBarAnimTicker()
    } else if (kind != "out") {
      // "out" holds at alpha 0 until the replacement picture lands and
      // crossfades; finishing here would flash the held board back.
      barAnimKind = null
      if (animFromBitmap !== overlayBitmap) animFromBitmap?.recycle()
      animFromBitmap = null
      repaint()
    }
  }

  /** Where the board's top edge sits in the frame, from the measured
   * board box: only the picture below it slides, so the ticker and the
   * sponsor bug above stay put while the board moves. */
  private fun boardClipTop(): Float {
    val box = model?.optJSONObject("boardBox")
    val y = box?.optDouble("y")?.toFloat() ?: Float.NaN
    val h = painters[front].H.toFloat()
    return if (y.isFinite() && y > 40f && y < h - 40f) y - 12f else h * 0.66f
  }

  /** This frame of the board animation, for the painter. */
  private fun currentOverlayAnim(now: Long): OverlayAnim? {
    val hide = scoreBarOnAir == false
    val kind = barAnimKind ?: return if (hide) OverlayAnim(hideBar = true) else null
    val t = ((now - barAnimStartedAt).toFloat() / barAnimDur).coerceIn(0f, 1f)
    val clip = boardClipTop()
    val dyMax = 64f * painters[front].H / 720f
    return when (kind) {
      "in" -> {
        val e = 1f - (1f - t) * (1f - t) * (1f - t)
        OverlayAnim(
          imageAlpha = e, imageDy = (1f - e) * dyMax, imageClipTop = clip,
          under = animFromBitmap, underAlpha = 1f - e, underDy = e * dyMax * 0.5f,
          underClipTop = if (animFromWasBar) clip else 0f,
          barAlpha = e, barDy = (1f - e) * dyMax,
        )
      }
      "out" -> {
        val e = t * t * t
        OverlayAnim(
          imageAlpha = 1f - e, imageDy = e * dyMax, imageClipTop = clip,
          barAlpha = 1f - e, barDy = e * dyMax,
        )
      }
      else -> {
        val e = t * t * (3f - 2f * t)
        OverlayAnim(
          imageAlpha = e, imageDy = (1f - e) * dyMax * 0.45f,
          under = animFromBitmap, underAlpha = 1f - e, underDy = e * dyMax * 0.75f,
          underClipTop = if (animFromWasBar) clip else 0f,
          barAlpha = e, barDy = (1f - e) * dyMax, hideBar = hide,
        )
      }
    }
  }

  /**
   * A bundled one-shot clip into the stream through the file-audio feed — the
   * horn's path, shared with the graphic whooshes. The feed hands the mic back
   * when the clip plays out; if an ad or replay already owns the feed, the clip
   * is skipped — a one-shot sound never talks over them.
   */
  private fun playStreamClip(asset: String, gain: Float) {
    // The mirror's sound owns the feed; a one-shot starting in the gap
    // before its audio token landed was stopped by it — or worse,
    // replaced it and the mirror stayed silent.
    if (mirrorFilter != null) return
    if (fileAudio.isActive) return
    // Not live: the stream audio feed has no consumer, so the whoosh was
    // never heard at all (FAISAL, 2026-12-15: "graphics sound was not
    // coming"). Play it on the phone speaker instead; while live it
    // rides the stream feed only, so the mic never hears it twice.
    if (!try { camera.isStreaming } catch (_: Exception) { false }) {
      playClipOnSpeaker(asset, gain)
      return
    }
    // Decode on demand if the preload thread has not landed yet: the
    // startAsset fallback cannot decode these WAVs on every phone, so a
    // graphic shown right after the camera opened stayed silent.
    try { fileAudio.preloadClip(context.assets, asset, gain) } catch (_: Exception) {}
    // Preloaded clips play instantly; the decode path is only a fallback
    // for a clip that could not be preloaded.
    val instant = try {
      fileAudio.playClip(asset, gain, onEnded = {
        postMainOrInline {
          if (!released) applyMic()
        }
      })
    } catch (e: Exception) {
      false
    }
    if (instant) {
      applyMic()
      return
    }
    val started = try {
      fileAudio.startAsset(context.assets, asset, onEnded = {
        postMainOrInline {
          if (!released) applyMic()
        }
      }, onFailed = { postMainOrInline { if (!released) applyMic() } })
    } catch (e: Exception) {
      false
    }
    // Either way: a feed that would not start already retired whatever
    // held the mic path open between the isActive check above and the
    // launch (an ad/replay sting starting on another thread), so the
    // mic choice is re-applied like the ad/replay starts do — or a
    // mic-off scorer's mic stayed enabled and leaked into the stream.
    applyMic()
  }

  /** A bundled one-shot clip on the phone speaker (not-live preview). */
  private fun playClipOnSpeaker(asset: String, gain: Float) {
    try {
      val afd = context.assets.openFd(asset)
      val player = MediaPlayer()
      player.setDataSource(afd.fileDescriptor, afd.startOffset, afd.length)
      afd.close()
      player.setVolume(gain, gain)
      player.setOnCompletionListener { try { it.release() } catch (_: Exception) {} }
      player.setOnErrorListener { p, _, _ ->
        try { p.release() } catch (_: Exception) {}
        true
      }
      player.prepare()
      player.start()
    } catch (_: Exception) {
      // Sound is a nicety; the graphic still shows without it.
    }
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
      loadImage("team", { decodeTeamLogo(team) }) { next ->
        val old = teamLogoBitmap
        teamLogoBitmap = next
        if (old !== next) old?.recycle()
      }
    }
    if (opponent != opponentLogoValue) {
      opponentLogoValue = opponent
      loadImage("opponent", { decodeTeamLogo(opponent) }) { next ->
        val old = opponentLogoBitmap
        opponentLogoBitmap = next
        if (old !== next) old?.recycle()
      }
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
        value.startsWith("default:") -> {
          // Key whitelist: a crafted value walked out of logos/ with ../
          val key = value.removePrefix("default:")
          if (key.isEmpty() || !key.all { it.isLetterOrDigit() || it == '-' || it == '_' }) null
          else decodeStreamBounded({ context.assets.open("logos/logo-default-$key.png") }, 512)
        }
        value.startsWith("content://") ->
          decodeStreamBounded({ context.contentResolver.openInputStream(android.net.Uri.parse(value)) }, 512)
        value.startsWith("data:image/") -> {
          if (value.length > 8_000_000) null
          else decodeBytesBounded(
            android.util.Base64.decode(value.substringAfter(",", ""), android.util.Base64.DEFAULT), 512,
          )
        }
        value.startsWith("file://") ->
          decodeFileBounded(android.net.Uri.parse(value).path ?: value.removePrefix("file://"), 512)
        value.startsWith("ph://") ->
          decodeStreamBounded({ context.contentResolver.openInputStream(android.net.Uri.parse(value)) }, 512)
        // A plain absolute path (some gallery pickers store it bare): the
        // painter fell back to initials for these during a flip.
        value.startsWith("/") -> decodeFileBounded(value, 512)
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
      // Same kinds as a team logo: a bug stored as content:/data:
      // (the cleaned-image form) decoded as a file path and the
      // bug vanished from every native-painted frame.
      decodeTeamLogo(uri)
    }) { next ->
      val old = bugBitmap
      bugBitmap = next
      if (old !== next) old?.recycle()
    }
  }

  private fun runStinger(label: String, sub: String, colour: String, accent: String, atCover: () -> Unit, atEnd: () -> Unit = {}) {
    try { stingerAnim?.cancel() } catch (_: Exception) {}
    var covered = false
    var cancelled = false
    val anim = ValueAnimator.ofFloat(0f, 1f).apply {
      duration = 1100
      interpolator = LinearInterpolator()
      // Listener callbacks guarded like the start-failure path below:
      // covered is claimed before atCover, and in onAnimationEnd a
      // cover throw skipped atEnd (replay never ended until its
      // watchdog) while either throw escaped the frame callback.
      addUpdateListener {
        val v = it.animatedValue as Float
        stinger = Stinger(label, sub, colour, accent, v)
        if (!covered && v >= 0.45f) {
          covered = true
          try { atCover() } catch (_: Exception) {}
        }
        repaint()
      }
      addListener(object : android.animation.AnimatorListenerAdapter() {
        // cancel() also fires onAnimationEnd: a superseded wipe (Skip, a
        // retry, the next replay) must never run its cover callback —
        // that started a second player under the new showing.
        override fun onAnimationCancel(animation: android.animation.Animator) {
          cancelled = true
          covered = true
        }
        override fun onAnimationEnd(animation: android.animation.Animator) {
          if (cancelled) return
          stinger = null
          repaint()
          if (!covered) {
            covered = true
            try { atCover() } catch (_: Exception) {}
          }
          try { atEnd() } catch (_: Exception) {}
        }
      })
    }
    stingerAnim = anim
    // The animator is claimed before its start (a frame-callback
    // post): a start throw escaped play()/Hide/completion with
    // atCover/atEnd still owed — the replay never started, or never
    // ended until its watchdog. Cover and end inline instead.
    try {
      anim.start()
    } catch (_: Exception) {
      if (stingerAnim === anim) stingerAnim = null
      stinger = null
      if (!covered) {
        covered = true
        try { atCover() } catch (_: Exception) {}
      }
      try { atEnd() } catch (_: Exception) {}
    }
  }

  /** A SIX / FOUR / WICKET animation, in or out; calls back once when the screen is covered. */
  private fun runMoment(kind: String, out: Boolean, colourHex: String = replayColour, sub: String = replaySub, atCover: () -> Unit) {
    try { momentAnim?.cancel() } catch (_: Exception) {}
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
    var cancelled = false
    val anim = ValueAnimator.ofFloat(0f, dur).apply {
      duration = (dur * 1000).toLong()
      interpolator = LinearInterpolator()
      addUpdateListener {
        val v = it.animatedValue as Float
        moment = MomentFrame(kind, out, v / MomentTiming.SLOW, colour, if (out) "" else sub)
        if (!covered && v >= cover) {
          covered = true
          try { atCover() } catch (_: Exception) {}
        }
        repaint()
      }
      addListener(object : android.animation.AnimatorListenerAdapter() {
        // See runStinger: cancel() fires onAnimationEnd too, and a
        // superseded moment must never run its cover callback.
        override fun onAnimationCancel(animation: android.animation.Animator) {
          cancelled = true
          covered = true
        }
        override fun onAnimationEnd(animation: android.animation.Animator) {
          if (cancelled) return
          moment = null
          repaint()
          if (!covered) {
            covered = true
            try { atCover() } catch (_: Exception) {}
          }
        }
      })
    }
    momentAnim = anim
    // Same claim-before-start as runStinger: a start throw left
    // atCover owed (replay never started/ended). Cover inline.
    try {
      anim.start()
    } catch (_: Exception) {
      if (momentAnim === anim) momentAnim = null
      moment = null
      if (!covered) {
        covered = true
        try { atCover() } catch (_: Exception) {}
      }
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
    // Best-effort in itself: repaint sits before the recording restart
    // on a surface size change, before prepare() reports its result, and
    // before tickOverlay re-arms itself — a painter/setImage throw (a
    // recycled bitmap mid-switch) skipped those tails and, on the ticker,
    // froze the animation it was repainting. One skipped frame is repainted
    // by the next tick; front only flips after a whole frame lands.
    try {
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
      // The app's scoreboard picture is never dropped for a moment: a
      // FOUR/SIX/WICKET flip animates the word inside the scoreboard's own
      // score zone over it (FAISAL, 2026-12-13/14 — dropping the picture
      // made the painter's bar slightly bigger and logos fell back to
      // initials), and a lane run (the truck, the duck) rides over it too
      // (2026-12-15 — swapping in the painter's own bar doubled the
      // scoreboard during the animation).
      // A graphic on air, a sponsor ad or a replay owns the frame instead: a
      // moment never covers them (the graphic's picture IS the frame then),
      // so the word is suppressed there too.
      val frameOwned = graphicOnAir.isNotEmpty() || adVideoFilter != null || replayPlayer != null || replayBusy || mirrorFilter != null
      // The lane (50-truck / duck) rides over the app's own scoreboard
      // picture — never drop it for the painter's bar, or two different
      // scoreboards swap/double during the animation (FAISAL, 2026-12-15).
      // Only a frame-owning graphic/ad/replay suppresses the lane.
      // Keep only the entry/exit wipe above a replay. This also masks
      // app-captured graphics and sponsor bugs arriving during playback.
      if (mirrorFilter != null) {
        // No RN capture (including stale frames), stinger, logo or local connection slate.
        back.paint(null, null)
      } else if (replayPlayer != null) {
        back.paint(null, null, stinger = stinger, moment = moment)
      } else back.paint(model, celebration, overlayBitmap, stinger, moment, showConnectionBreak, bowlerT, if (frameOwned) -1f else flipT, if (frameOwned || barAnimKind != null) null else lane, bugBitmap, bugCorner, teamLogoBitmap, opponentLogoBitmap, currentOverlayAnim(now))
      overlayFilter.setImage(back.bitmap)
      front = 1 - front
    } catch (_: Exception) {
    }
  }

  // ---- camera / stream lifecycle ---------------------------------------------------------------

  /** prepare() is reached from the main thread (preview, live) and from
   *  the recording restart thread (next piece). Two preparations racing
   *  ran the encoder ladder twice over the same encoders and raced
   *  size/preparedFps/painters/tap orientation — a piece could then be
   *  configured at one preparation's size with the other's rotation.
   *  Serialised; the second caller finds prepared already true. */
  private val prepareLock = Any()

  private fun prepare(): Boolean {
    if (released) return false
    return synchronized(prepareLock) {
      try {
        prepareInternal()
      } catch (e: Exception) {
        prepared = false
        emitStartFailed("Camera preparation failed: ${e.message}")
        false
      }
    }
  }

  private fun prepareInternal(): Boolean {
    if (prepared) return true
    val rotation = CameraHelper.getCameraOrientation(context)
    preparedRotation = rotation
    val upright = rotation == 90 || rotation == 270
    frameUpright = upright
    // The tap's portrait flag is set when attachOverlay builds it; a
    // deferred orientation change reaches prepare() at the next piece
    // without a preview restart, and the new piece's encoder rotation
    // must pair with the matching flag or its picture is drawn turned.
    tapFilter?.portraitFrame = upright
    // Encoder ladder for EVERY phone, not just a flagship: asked size/fps
    // first, then same size at 30, then 720p, 540p, 480p — a phone with no
    // hardware H.264 encoder at 1080p (or a low-RAM/32-bit/thermally
    // throttled one) degrades to a smaller live instead of failing to start
    // or dying minutes in. Low-end and severe-thermal cap at 720p30;
    // critical thermal caps at 540p30.
    val thermal = thermalStatus()
    // The level is settled BEFORE the ladder, and prepareVideo caps its
    // bitrate by it: the encoder used to prepare at the full rate while
    // thermalLevel already read stepped-down, so the ticker saw no level
    // change and never applied the cap — a hot phone prepared (and kept)
    // a 4.5 Mbps stream encoder under a 3.2 Mbps cap, and the clean
    // recorder alone stepped down.
    thermalLevel = when {
      thermal >= 3 -> 2
      thermal == 2 -> 1
      else -> 0
    }
    val maxWidth = when {
      thermal >= 4 -> 960
      thermal >= 3 || isLowEndDevice() -> 1280
      quality >= 1080 -> 1920
      else -> 1280
    }
    val maxRate = if (thermal >= 3 || isLowEndDevice()) 30 else fps
    val rungs = listOf(
      Triple(1920, 1080, maxRate),
      Triple(1920, 1080, 30),
      Triple(1280, 720, maxRate),
      Triple(1280, 720, 30),
      Triple(960, 540, 30),
      Triple(854, 480, 30),
    ).filter { it.first <= maxWidth }.distinct()
    var video = false
    var chosen = rungs.last()
    for (rung in rungs) {
      if (prepareVideo(rung.first, rung.second, rung.third, rotation)) {
        video = true
        chosen = rung
        break
      }
    }
    preparedFps = chosen.third
    size = Pair(chosen.first, chosen.second)
    currentStreamBitrate = minOf(streamBitrateFor(chosen.first), thermalBitrateCap(), congestionCap)
    val k = chosen.first / 1280f
    // Reuse the painters when size/scale are unchanged: prepare() runs again
    // after every record-only piece and preview restart, and two fresh
    // full-frame bitmaps each time (~16 MB at 1080p) was pure native-memory
    // churn during a long live. Old painters are not recycled on a size
    // change — the GL thread may still be uploading one; GC reclaims them.
    val pw = if (upright) 720 else 1280
    val ph = if (upright) 1280 else 720
    val bw = (pw * k).toInt()
    val bh = (ph * k).toInt()
    if (painters.size != 2 || painters.any { it.W != pw || it.H != ph || it.bitmap.width != bw || it.bitmap.height != bh }) {
      painters = arrayOf(ScorePainter(pw, ph, k), ScorePainter(pw, ph, k))
    }
    for (p in painters) p.barScale = barScale
    val canUseMic = context.checkSelfPermission(android.Manifest.permission.RECORD_AUDIO) ==
      android.content.pm.PackageManager.PERMISSION_GRANTED
    val audioReady = video && canUseMic && try { camera.prepareAudio(128 * 1024, 44100, true) } catch (_: Exception) { false }
    // Issue 27: a mic that cannot start (permission denied, another app
    // holding it, audio encoder refused) used to fail the WHOLE
    // preparation — no live at all — under the wrong words ("video
    // encoder"). The picture is the match: go live video-only silent
    // and tell the operator plainly. This is the same no-audio-track
    // state a mic-off live with no permission already streamed in.
    micUnavailable = video && !audioReady
    if (audioReady) micWarningShown = false
    if (micUnavailable && micOn && !micWarningShown) {
      micWarningShown = true
      emitWarning(MIC_UNAVAILABLE_WARNING)
    }
    prepared = video
    if (prepared) applyMic()
    // New painters start blank: draw the scoreboard into them again.
    if (prepared && camera.isOnPreview) repaint()
    if (!video) emitStartFailed("This phone could not start the video encoder")
    return prepared
  }

  /** One rung of prepare()'s ladder: the encoder at this size and frame rate, or false. */
  private fun prepareVideo(width: Int, height: Int, rate: Int, rotation: Int): Boolean = try {
    camera.prepareVideo(width, height, rate, minOf(streamBitrateFor(width), thermalBitrateCap()), rotation)
  } catch (_: Exception) { false }

  private fun startPreview() {
    if (released) return
    if (LiveService.occupiedByOther(this)) {
      emitStartFailed("A live is running in the background. Open its notification before using another camera.")
      return
    }
    if (!surfaceReady || camera.isOnPreview) return
    if (!prepare()) return
    try {
      if (facing == CameraHelper.Facing.BACK && lens == "ultrawide") {
        // Fresh preview, fresh candidate walk (see switchLensInternal).
        ultraCandidateIndex = 0
        // Try each ultra-wide candidate through its correct door; a
        // candidate that throws must fall through to the next lens (and
        // finally the main camera), never surface as "camera could not
        // start" with a white preview (FAISAL 2026-12-14 23:58).
        if (!openUltrawideCandidate()) {
          lens = "main"
          lensAutoFellBack = true
          backZoom = ultraRatio
          // A physical candidate opens the main preview first and pins
          // second: when every pin then threw, that main preview is
          // already running, and starting it again threw "camera could
          // not start" over a working preview — recording never began.
          if (!camera.isOnPreview) {
            camera.startPreview(facing, size.first, size.second, CameraHelper.getCameraOrientation(context))
          }
        }
      } else {
        camera.startPreview(facing, size.first, size.second, CameraHelper.getCameraOrientation(context))
      }
      // This preview opened at the current quality/fps/orientation, so a
      // deferred change is applied, not still pending: leaving the flag
      // set (background return during record-only, where pieceClosed
      // rightly kept it deferred) restarted the preview again at the
      // next session end for a change already in effect.
      previewRestartDeferred = false
      // A preview reopened claiming the main lens with an ultra-wide
      // pin still set from the last session shows the ultra-wide
      // under a "main" claim (see unpinPhysicalIfMain).
      unpinPhysicalIfMain()
      emitLens()
      // Restores this camera's remembered zoom — a reopened camera starts at
      // 1× in Pedro, whatever framing the operator had set before it closed.
      applyCameraControls()
      // Guarded: an attach throw reported "Camera did not open" over
      // a working preview and skipped the lens watch and the
      // recording start below — the applyExposure shape, one step on.
      try { attachOverlay() } catch (_: Exception) {}
      emit("preview", 0, null)
      armLensFrameWatch()
      // Through the restart loop, not inline: preparing the
      // recording encoder + muxer on the main thread froze the
      // WhatsApp return on a weak phone (issue 29), and the loop
      // retries a transient not-ready instead of leaving the
      // rest of the match unrecorded. recordOn off stays the old
      // silent no-op (the loop's head would apply a deferred
      // preview restart from inside startPreview and recurse).
      if (recordOn && (recordOnly || wantLive)) restartRecording(15)
    } catch (e: Exception) {
      emitStartFailed("Camera did not open: ${e.message}")
    }
  }

  /**
   * Puts the grade filter and score overlay on whatever the camera is drawing into now.
   * Chain order (first drawn = bottom): the recording tap, the second camera's
   * feed (only while a sender is actually connected — an alpha-0 full-frame
   * filter drawn twice per frame for a camera that may never join was pure
   * heat), the one combined grade filter, the replay, a sponsor ad (matte,
   * then video), and the scoreboard last — on top, ungraded. The tap sits
   * under everything so its input is always the main camera's own picture
   * (see CleanTapFilter); the feed sits under the grade so both angles get
   * the same look; a replay sits above it because it is a recording of the
   * already-graded stream.
   */
  private fun attachOverlay() {
    gradeFilter = GradeFilterRender()
    applyGrade()
    overlayFilter = ImageObjectFilterRender()
    val tap = CleanTapFilter()
    tap.recorder = cleanRecorder
    tap.gradeFilters = listOf(gradeFilter)
    tap.portraitFrame = frameUpright
    tapFilter = tap
    // Pedro's setFilter replaces ONLY index 0 (verified in the 2.8.1
    // bytecode: SET -> setFilter(0, filter)), it does not clear the chain.
    // Re-attaching on the same GL interface (every lens switch, including
    // pinch crossings, screen return) therefore appended a fresh grade +
    // scoreboard each time while the old ones kept drawing: double grade,
    // double scoreboard, a duplicated ad/replay filter object, and heat
    // growing with every switch. Clear first — the queue runs in order on
    // the GL thread, releasing the old filters — then build the one chain.
    // A re-added ad/replay filter re-inits and its surfaceReady rebinds the
    // player to the new texture, exactly as the re-chain already relied on.
    val gl = camera.getGlInterface()
    gl.clearFilters()
    // Reset before addFilter(tap), not after: clearFilters has
    // already released the old feed filter, so an addFilter throw
    // left feedInChain claimed over a released filter and the
    // stats re-ensure (which trusts feedInChain) never retried —
    // angle 2 black while every state said connected.
    feedInChain = false
    feedFilter = null
    gl.addFilter(tap)
    // A connected sender gets a fresh filter chained at index 1 (its Surface
    // rebinds the decoder, which reconfigures onto it); no sender, no filter.
    // The index is explicit: filtersCount() still reads the pre-clear chain
    // until the GL thread drains the queue, so counting it here could put
    // the feed at index 0, under the tap, and the clean recording would
    // take the second angle's picture instead of the main camera's.
    if (feedConnected) ensureFeedFilterInChain(1)
    gl.addFilter(gradeFilter)
    gl.addFilter(overlayFilter)
    adVideoFilter?.let { attachAdFilters(it, graphicInsertIndex()) }
    mirrorFilter?.let {
      // Re-chain matte + mirror like the ad pair; surfaceReady rebinds
      // the player to the fresh texture without restarting playback.
      val matte = ImageObjectFilterRender()
      matte.setScale(100f, 100f)
      matte.setPosition(0f, 0f)
      matte.setImage(Bitmap.createBitmap(1, 1, Bitmap.Config.ARGB_8888).apply { eraseColor(Color.BLACK) })
      mirrorBackdrop = matte
      val at = graphicInsertIndex()
      gl.addFilter(at, matte)
      gl.addFilter(at + 1, it)
      if (mirrorVideoW > 0 && mirrorVideoH > 0) fitMirror(mirrorVideoW, mirrorVideoH)
    }
    replayFilter?.let { gl.addFilter(graphicInsertIndex(), it) }
    overlayFilter.setScale(100f, 100f)
    overlayFilter.setPosition(0f, 0f)
    repaint()
  }

  /** Where a replay / ad filter belongs: above tap + feed + grade, below the scoreboard. */
  private fun graphicInsertIndex(): Int = 1 + (if (feedInChain) 1 else 0) + GRADE_FILTERS

  private fun startLive() {
    if (released || !surfaceReady) return
    if (!camera.isOnPreview) startPreview()
    if (!camera.isOnPreview) {
      // startPreview already reported the failure to every
      // configured destination (emitStartFailed); clear the claim
      // so the next LIVE tap starts fresh instead of matching a
      // stale wantLive. Surface gone mid-start keeps the claim:
      // surfaceChanged retries the start on the fresh surface.
      if (surfaceReady) wantLive = false
      return
    }
    if (!prepare()) {
      // prepare() reported the encoder failure the same way.
      if (!released) wantLive = false
      return
    }
    // The same URL in both slots (one key pasted twice) started two
    // RTMP clients into one broadcast, each kicking the other off.
    val targets = urls.withIndex().filter { it.value.isNotBlank() }.distinctBy { it.value }
    if (targets.isEmpty()) {
      wantLive = false
      emitStartFailed("Add a stream key for YouTube or Facebook in Settings first")
      return
    }
    try {
    fileAudio.clearExternal()
    protectionWarnings.clear()
    LiveService.start(context, this)
    liveStartedAt = System.currentTimeMillis()
    // A fresh live judges its picture from scratch: a recovery
    // stage/cooldown carried over from the last live delayed the
    // first recovery of this one.
    frozenWatchFilter = null
    lastDrawnFrames = -1L
    lastDrawnProgressAt = 0L
    frozenRecoveryStage = 0
    lastFrozenRecoveryAt = 0L
    frozenLastJudgedAt = 0L
    frozenJudgeSince = 0L
    frozenHealthySince = 0L
    frozenMessageShown = false
    // Same fresh start for the bitrate governor: last live's weak
    // network must not cap this one from the first frame.
    congestionCap = Int.MAX_VALUE
    lastCongestionCleanAt = 0L
    slowDrawTicks = 0
    lastDrawnRateFrames = -1L
    lastDrawnRateAt = 0L
    for (i in 0..1) {
      lastSentVideoFrames[i] = -1L
      lastFrameProgressAt[i] = liveStartedAt
      lastWatchdogRetryAt[i] = 0L
      authFailed[i] = false
      retryAttempts[i] = 0
      lastStatusAt[i] = liveStartedAt
    }
    var startedAny = false
    var lastStartError: Exception? = null
    for ((i, url) in targets) {
      // Per-target: one destination's start throw (a malformed
      // Facebook URL) used to land in the catch below, which
      // stopped the YouTube live that had already started.
      try {
        val client = camera.getStreamClient(MultiType.RTMP, i)
        client.setReTries(1000)
        // Drop any frames queued by a previous session: sending them now would
        // open this broadcast with stale timestamps.
        try { client.clearCache() } catch (_: Exception) {}
        camera.startStream(MultiType.RTMP, i, url)
        startedAny = true
      } catch (e: Exception) {
        lastStartError = e
        emit("failed", i, "Live could not start: ${e.message}")
      }
    }
    if (!startedAny) throw lastStartError ?: Exception("no destination could start")
    armStreamWatchdog()
    armThermalTicker()
    // Off the main thread through the restart loop (issue 29):
    // the recording encoder ladder blocking the Go Live tap was
    // the freeze/ANR on weak phones. The stream is already up;
    // the piece stamps its own real start when it begins, and a
    // start failure retries/warns through the loop like every
    // other recovery. recordOn off: no piece, as before.
    if (recordOn) restartRecording(15)
    } catch (e: Exception) {
      wantLive = false
      stopLive()
      emitStartFailed("Live could not start: ${e.message}")
    }
  }

  private fun stopLive() {
    try { disarmStreamWatchdog() } catch (_: Exception) {}
    // Async drain, not the sync stopRecording: stopRecord drains
    // the muxer and froze the End Live tap on main (the replay
    // tap's ANR, one caller over). Ordering still holds: the
    // stream stops below while the piece drains — Pedro's
    // stopStream leaves the encoders up while recording, and the
    // drain's own stopRecord tears them down once streaming is
    // false. pieceClosed is posted before that teardown, so a
    // quick relive either lands first (streaming true again, no
    // teardown, pieceClosed restarts recording) or after it
    // (pieceClosed already cleared prepared, prepare() re-runs).
    // The deferred preview restart likewise applies in
    // pieceClosed when the drain finishes. Teardown callers
    // (surfaceDestroyed/release) still stopRecording sync after
    // this, bound-safe: the async stop no-ops on a piece that
    // has already closed or been replaced.
    if (!recordOnly) try { stopRecordingAsync() } catch (_: Exception) {}
    for (i in 0..1) {
      try {
        camera.stopStream(MultiType.RTMP, i)
      } catch (_: Exception) {
      }
      connected[i] = false
    }
    // RootEncoder 2.8.1 MultiCamera2.stopStream(type, index) only stops the
    // encoders when NO client is streaming — but it checks before the async
    // disconnect, and the client being stopped still counts, so the encoders,
    // microphone and GL encoder surface kept running after every live (heat,
    // battery, stale isStreaming, and a later start restarting encoders over
    // running ones). The no-arg stopStream() is the encoder stop; it leaves a
    // running record-only recording alone, which is exactly right here.
    try {
      camera.stopStream()
    } catch (_: Exception) {
    }
    if (!try { camera.isRecording } catch (_: Exception) { false }) prepared = false
    try { LiveService.stop(context, this) } catch (_: Exception) {}
    // Live ended and no record-only piece is carrying on: apply a deferred
    // quality/fps/orientation change to the preview now (see restartPreview).
    if (previewRestartDeferred && !released && !surfaceTeardownInFlight && !try { camera.isRecording } catch (_: Exception) { true }) try { restartPreview() } catch (_: Exception) {}
  }

  override fun surfaceCreated(holder: SurfaceHolder) {}

  override fun surfaceChanged(holder: SurfaceHolder, format: Int, width: Int, height: Int) {
    if (released) return
    surfaceReady = true
    if (surfaceTeardownInFlight) {
      // Back before the WhatsApp-switch teardown finished
      // draining: preparing/opening now races the camera still
      // closing. The teardown replays this return on main when
      // it lands (issue 29).
      surfaceReturnPending = true
      return
    }
    if (camera.isStreaming) {
      if (!surfaceWasDestroyed) {
        // A mere size change (scoring split opening/closing, rotation of the
        // preview area): the stream and GL chain are untouched. replaceView
        // here used to close/reopen the camera and rebuild every filter
        // mid-live — a frame gap and timestamp discontinuity for nothing.
        repaint()
        if (recordOn && wantLive && replaySeconds == 0 && !camera.isRecording) {
          restartRecording(25)
        }
        return
      }
      surfaceWasDestroyed = false
      // Screen back on while live: show the picture again without touching the stream.
      try {
        if (adVideoFilter != null) endAdVideo()
        camera.replaceView(glView)
        try { camera.requestKeyFrame() } catch (_: Exception) {}
        try { attachOverlay() } catch (_: Exception) {}
        // The picture reopened on a fresh GL surface: judge it like
        // every other lens open. A lens drawing white after the
        // background return otherwise recorded white for the rest of
        // the piece — frames flow, so the recording watchdog reads
        // health, and no watch was armed over this reopen.
        armLensFrameWatch()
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
    // Back from WhatsApp/another app with a mirror suspended on the
    // way out: resume the same mirror on the fresh surface instead
    // of leaving the black matte (or crashing on the old decoder).
    if (mirrorSuspended && mirrorUrl.isNotBlank()) {
      mirrorSuspended = false
      try { startMirror(mirrorUrl, mirrorLoop, mirrorUserAgent, mirrorAudioUrl) } catch (_: Exception) {}
    }
    // Back on screen while the live was meant to be on (it dropped in the background): carry on
    // to the same addresses, so YouTube / Facebook keep the same live instead of a new one.
    if (wantLive && !camera.isStreaming) startLive()
  }

  /** The surface-gone teardown on its own thread (issue 29):
   *  stop the live if it was streaming, drain/close the piece,
   *  stop the preview, prepared=false — the exact order the
   *  surface callback used to run synchronously, where the muxer
   *  drain froze the WhatsApp switch (ANR on a weak phone).
   *  pieceClosed still posts to main and its restart defers
   *  while this runs, so no successor starts against a closing
   *  camera; a surface return in the meantime is replayed after.
   *  A second surfaceDestroyed while one is in flight is owned
   *  by the first: it is already stopping the same live/piece/
   *  preview. Spawn failure stops inline — degenerate only,
   *  never leaves the piece running against a gone surface. */
  private fun stopSurfaceTeardownAsync(stopLiveFirst: Boolean) {
    if (surfaceTeardownInFlight) return
    surfaceTeardownInFlight = true
    val teardown = Runnable {
      try {
        if (stopLiveFirst) try { stopLive() } catch (_: Exception) {}
        // Instant replay records while the camera is open: close
        // that recording first, or the camera could not be opened
        // again on return (black screen). It starts again with
        // the preview.
        try { stopRecording() } catch (_: Exception) {}
        try { if (camera.isOnPreview) camera.stopPreview() } catch (e: Exception) {
          emit("failed", 0, "Camera preview could not stop: ${e.message}")
        }
        prepared = false
      } finally {
        surfaceTeardownInFlight = false
        if (surfaceReturnPending) {
          surfaceReturnPending = false
          // Guarded: a post throw lost the return entirely —
          // preview dead until the next surface change. Run it
          // inline only in that degenerate case.
          val back = Runnable {
            if (!released && surfaceReady) {
              surfaceChanged(glView.holder, 0, glView.width, glView.height)
            }
          }
          try { main.post(back) } catch (_: Exception) {
            try { back.run() } catch (_: Exception) {}
          }
        }
      }
    }
    try { Thread(teardown).start() } catch (_: Exception) {
      try { teardown.run() } catch (_: Exception) {}
    }
  }

  override fun surfaceDestroyed(holder: SurfaceHolder) {
    surfaceReady = false
    surfaceWasDestroyed = true
    // Never reuse a decoder bound to a destroyed SurfaceTexture. Keep the
    // live transport, mic and clean camera running on the background GL view.
    if (!released && adVideoFilter != null) {
      lastAdVideoId = ""
      endAdVideo()
    }
    // Guarded like the same read below: a getter throw here escaped
    // the surface callback and skipped the whole stop-cleanly tail
    // (stopLive/stopRecording/stopPreview/prepared=false). Unknown
    // reads as not streaming, so the tail below still runs.
    if (wantLive && try { camera.isStreaming } catch (_: Exception) { false }) {
      // Screen off or app in the background while live: keep streaming off-screen.
      try {
        camera.replaceView(context)
        try { camera.requestKeyFrame() } catch (_: Exception) {}
        // Guarded apart from the move (the surfaceChanged return
        // already did): an attach throw after the off-screen move
        // had succeeded fell through and stopped the live it was
        // meant to keep running in the background.
        try { attachOverlay() } catch (_: Exception) {}
        return
      } catch (_: Exception) {
        // Could not move off-screen; fall through and stop cleanly.
      }
    }
    val wasStreaming = try { camera.isStreaming } catch (_: Exception) { false }
    // Not streaming: no decoder may keep rendering into the dying
    // SurfaceTexture while the app is in WhatsApp. Mirror suspends
    // (resumes on return), replay ends like the ad above. Left
    // running, both wedged and the return raced a fresh decoder/
    // camera against them — crash on coming back (2026-12-16).
    if (!released) {
      try { suspendMirror() } catch (_: Exception) {}
      if (replayPlayer != null || replayBusy) try { endReplay() } catch (_: Exception) {}
    }
    // Stop live / drain the piece / stop preview off the main
    // thread, in that order (issue 29 — see stopSurfaceTeardownAsync).
    surfaceReturnPending = false
    stopSurfaceTeardownAsync(wasStreaming)
  }

  fun release() {
    if (released) return
    released = true
    surfaceReady = false
    // The holder kept this view (and its camera) reachable and
    // kept delivering surface callbacks into the released view.
    try { glView.holder.removeCallback(this) } catch (_: Exception) {}
    // Handler/thread cancels guarded like the animator cancels
    // below: released is claimed, so a cancel throw lost the whole
    // teardown and a second release() no-opped.
    try { imageWorker.removeCallbacksAndMessages(null) } catch (_: Exception) {}
    imageJobs.clear()
    try { imageThread.quitSafely() } catch (_: Exception) {}
    replayGeneration++
    // The one outright replay cancel: nothing queued or preparing may
    // resurrect on a released view.
    pendingReplayAsk = null
    replaySeconds = 0
    awaitingReplayPiece = null
    try { animator?.cancel() } catch (_: Exception) {}
    try { momentAnim?.cancel() } catch (_: Exception) {}
    try { stingerAnim?.cancel() } catch (_: Exception) {}
    try { endReplay() } catch (_: Exception) {}
    try { endAdVideo(notify = false) } catch (_: Exception) {}
    try { endMirror(notify = false) } catch (_: Exception) {}
    // Every remaining teardown step guarded like the two above:
    // released is claimed, so one bare throw (file-audio stop, feed
    // stop, a disarm, stopLive/stopRecording) lost every step after
    // it and a second release() no-opped.
    try { fileAudio.stop() } catch (_: Exception) {}
    try { stopFeedReceiver() } catch (_: Exception) {}
    wantLive = false
    thermalTicker?.let { try { main.removeCallbacks(it) } catch (_: Exception) {} }
    thermalTicker = null
    try { disarmStreamWatchdog() } catch (_: Exception) {}
    try { disarmReplayWatchdog() } catch (_: Exception) {}
    try { main.removeCallbacks(endConnectionBreak) } catch (_: Exception) {}
    try { main.removeCallbacks(overlayTicker) } catch (_: Exception) {}
    try { main.removeCallbacks(barAnimTicker) } catch (_: Exception) {}
    barExitWhoosh?.let { try { main.removeCallbacks(it) } catch (_: Exception) {} }
    barEntranceTimeout?.let { try { main.removeCallbacks(it) } catch (_: Exception) {} }
    surfaceReturnPending = false
    if (surfaceTeardownInFlight) {
      // The WhatsApp-switch teardown thread already owns stop
      // live / drain piece / stop preview in that order (issue
      // 29): running them here too raced it on the same encoders
      // and blocked main on its drain. released=true above keeps
      // pieceClosed from restarting anything after it lands.
    } else {
      try { stopLive() } catch (_: Exception) {}
      // The view is going away: stop the recording outright. stopLive() above only stops it
      // when record-only is off, so with recording on (the default) the recorder used to keep
      // running with no view — its piece never closed, so the last moments could never be cut
      // into highlights. stopRecording() is a no-op when nothing is recording.
      try { stopRecording() } catch (_: Exception) {}
      try { if (camera.isOnPreview) camera.stopPreview() } catch (_: Exception) {}
      prepared = false
    }
  }

  companion object {
    /** Filters grading the camera picture: one combined pass (see GradeFilterRender). */
    const val GRADE_FILTERS = 1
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
    /** Graphic whoosh volume: light, under the mic (FAISAL, 2026-12-15). */
    const val WHOOSH_GAIN = 0.4f
    /** Issue 27: said once when the mic cannot start; the live itself
     *  goes on video-only instead of failing with encoder words. */
    const val MIC_UNAVAILABLE_WARNING =
      "Microphone could not start — live will go on without sound. " +
        "Check the mic permission, or another app using the mic." 
  }
}

