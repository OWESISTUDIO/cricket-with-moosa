package expo.modules.livestudio

import android.content.Context
import android.graphics.Matrix
import android.graphics.SurfaceTexture
import android.hardware.camera2.CameraCaptureSession
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraDevice
import android.hardware.camera2.CameraManager
import android.hardware.camera2.CaptureRequest
import android.media.MediaCodec
import android.media.MediaCodecInfo
import android.media.MediaFormat
import android.os.Bundle
import android.os.Handler
import android.os.HandlerThread
import android.view.Surface
import android.view.TextureView
import android.view.WindowManager
import java.io.DataOutputStream
import java.io.IOException
import java.net.InetSocketAddress
import java.net.Socket
import java.util.ArrayDeque
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger

/**
 * The second phone's end of the two-angle feed: its own camera, encoded to H.264
 * and sent over the local network to the main phone, which switches it into the one
 * stream to YouTube/Facebook.
 *
 * It owns the camera itself (plain Camera2, no RootEncoder): RootEncoder's camera
 * exposes no continuous frame callback to re-encode from, and a second Camera2
 * session on the same camera would fight the one the streaming view owns. So this
 * phone does not run the streaming view at all — it runs this sender, with its own
 * preview, and nothing else.
 *
 * Weak hotspot signal, by design: the sender watches its own send queue. When the
 * link cannot keep up it steps the bitrate down (4 → 2.5 → 1.5 → 0.8 → 0.5 Mbps)
 * and drops expendable frames, so the picture goes soft instead of freezing; when
 * the link recovers it steps back up. A keyframe (and the SPS/PPS before it) is
 * never dropped on purpose — the next keyframe, at most a second away, recovers any
 * glitch. If the socket breaks, it reconnects by itself every 2 s.
 *
 * No audio travels: the stream's sound always comes from the main phone's mic.
 * Callbacks run on worker threads; the view posts them to the main thread.
 */
class CameraFeedSender(
  private val context: Context,
  private val callbacks: Callbacks,
) {
  interface Callbacks {
    /** preview | connecting | sending | reconnecting | failed */
    fun onStatus(state: String, message: String?)
    /** WebRTC signalling for the internet road, to the other phone via MQTT. */
    fun onSignal(json: String)
  }

  /** Guarded status report: several sites claim state (sending, the
   *  preview) before reporting, or sit in the send loop's tail, so a
   *  callback throw wedged sending claimed with no loop, or killed
   *  the loop it was only meant to describe. */
  private fun notifyStatus(state: String, message: String?) {
    try { callbacks.onStatus(state, message) } catch (_: Throwable) {}
  }

  /** Posts to the camera thread, running inline when the post is
   *  refused (thread quit by stop()) as well as when it throws:
   *  Handler.post returns false on a dead looper instead of
   *  throwing, and cleanup posted that way simply never ran. */
  private fun postCamera(block: () -> Unit) {
    val posted = try { cameraHandler.post(block) } catch (_: Throwable) { false }
    if (!posted) {
      try { block() } catch (_: Throwable) {}
    }
  }

  private val cameraThread = HandlerThread("camera-feed-camera")
  @Volatile private var cameraThreadFailed = false
  private val cameraHandler: Handler

  init {
    // A thread that cannot start (the click crash shape) must fail
    // the preview honestly, not take the app down in the constructor.
    cameraHandler = try {
      cameraThread.start()
      Handler(cameraThread.looper)
    } catch (_: Throwable) {
      cameraThreadFailed = true
      Handler(android.os.Looper.getMainLooper())
    }
  }

  private var cameraManager: CameraManager? = null
  private var cameraDevice: CameraDevice? = null
  private var session: CameraCaptureSession? = null
  private var previewTexture: SurfaceTexture? = null
  private var previewSurface: Surface? = null
  // Written on the camera thread at open, read on the send thread
  // (header rotation) and main (preview transform): volatile, or
  // those readers can keep the back-camera defaults on a
  // front-only phone.
  @Volatile private var sensorOrientation = 90
  @Volatile private var sensorFacing = CameraCharacteristics.LENS_FACING_BACK
  // Read by the send thread (header), written by the camera thread
  // (open/encoder fallback): volatile, or the header check below can
  // keep seeing the pre-fallback size it first sent.
  @Volatile private var feedWidth = 1280
  @Volatile private var feedHeight = 720
  /** The preview/camera size chosen at open. The encoder fallback rung
   *  writes feedWidth/feedHeight (what the header reports); it must not
   *  shrink these, or the preview texture and every later encoder
   *  attempt's ladder were permanently based on the fallback size and
   *  the full size was never retried on a reconnect. */
  private var previewWidth = 1280
  private var previewHeight = 720
  @Volatile private var feedRotation = 90

  // Volatile: the drain thread identity-checks it in enqueue
  // against the codec it is draining (see there).
  @Volatile private var encoder: MediaCodec? = null
  private var encoderSurface: Surface? = null
  private var sps: ByteArray? = null
  private var pps: ByteArray? = null

  private val previewRunning = AtomicBoolean(false)
  private val sending = AtomicBoolean(false)
  /** Terminal: stop() quits the camera thread, so nothing may reopen
   *  the camera, restart a session or respawn the send loop after it. */
  @Volatile
  private var stopped = false
  /** An openCamera is in flight: a second surface arriving meanwhile
   *  must reuse its device (the callback reads the latest texture),
   *  never open a second device over the first. Camera thread only. */
  private var cameraOpening = false
  /** Bumped on every session restart/detach/stop: a configure callback
   *  for a superseded session closes that session instead of
   *  installing it over the live one. */
  private val sessionGeneration = AtomicInteger(0)
  /** Bumped on every send start/stop: a send loop retired by
   *  stopSending must not revive when a quick restart flips
   *  [sending] back on — two loops then fought over the socket. */
  private val sendGeneration = AtomicInteger(0)
  private var sendThread: Thread? = null
  private var encodeThread: Thread? = null
  private var socket: Socket? = null
  /** Join-secret-derived LAN feed key (hex): proves this sender to Camera 1 (issue 12). */
  @Volatile private var authKeyHex: String = ""

  fun setAuthKey(value: String) {
    authKeyHex = value.trim()
  }

  /** The internet road (WebRTC), when the LAN cannot reach Camera 1. */
  @Volatile private var rtc: CameraFeedRtc? = null
  private val pendingSignals = ArrayList<String>()
  /** Signalling application and native dispose run here, never on
   *  the UI/prop thread that delivers MQTT signals or taps Stop:
   *  both touch libjingle and can block (ANR recheck, 2026-12-15).
   *  Creation stays on the send thread (streamRtc), which is
   *  already off the UI thread; CameraFeedRtc's native lock
   *  serialises the two. */
  private val rtcLock = Object()
  private var rtcThread: HandlerThread? = null
  private var rtcHandler: Handler? = null

  private fun postRtc(block: () -> Unit) {
    val handler = synchronized(rtcLock) {
      if (rtcHandler == null) {
        try {
          val thread = HandlerThread("cam2-rtc-sender").apply { isDaemon = true; start() }
          rtcThread = thread
          rtcHandler = Handler(thread.looper)
        } catch (_: Throwable) {
          return
        }
      }
      rtcHandler
    } ?: return
    try { handler.post(block) } catch (_: Throwable) {}
  }

  /** Frames waiting to go out; guarded by its own monitor. */
  private val sendQueue = ArrayDeque<ByteArray>()
  /** Bytes held in [sendQueue], guarded by its monitor: the count
   *  cap alone let 90 keyframes (the frames never dropped) hold
   *  tens of MB on a weak link. */
  private var queueBytes = 0L
  private var queueDrops = 0L

  /** No keyframe has been queued since the queue was last cleared
   *  (connect, encoder restart) or an IDR was shed from it: P-frames
   *  queued in that window have no reference picture on the receiver
   *  (its decoder gate only holds until ITS first IDR — once open, a
   *  broken chain draws artifacts). They are dropped at enqueue;
   *  SPS/PPS and the IDR itself pass. */
  @Volatile private var awaitingKeyframe = true

  /** Caller holds the sendQueue monitor. */
  private fun clearQueueLocked() {
    sendQueue.clear()
    queueBytes = 0L
    awaitingKeyframe = true
  }
  private var bitrateStep = 0
  private var lastAdaptAt = 0L
  private var lastDropAt = 0L

  companion object {
    private val BITRATE_STEPS_KBPS = intArrayOf(4000, 2500, 1500, 800, 500)
    private const val KEYFRAME_INTERVAL_S = 1
  }

  /** Opens the back camera and shows it in the view's TextureView. */
  fun startPreview(texture: SurfaceTexture) {
    if (stopped) return
    if (cameraThreadFailed) {
      notifyStatus("failed", "Camera did not open on this phone")
      return
    }
    previewTexture = texture
    // Guarded: a post throw escaped the caller with the texture
    // claimed and no camera ever opening or failing honestly.
    // A recreated surface (view detached and reattached) reuses the
    // open device / in-flight open: opening again overwrote
    // cameraDevice/session and leaked the first device and session.
    postCamera {
      if (stopped || previewTexture !== texture) return@postCamera
      try {
        if (cameraDevice != null) restartSession(previewOnly = !sending.get())
        else if (!cameraOpening) openCamera()
      } catch (e: Throwable) {
        cameraOpening = false
        notifyStatus("failed", "Camera did not open: ${e.message ?: "unknown"}")
      }
    }
  }

  /** The TextureView's surface is gone and the view returned true
   *  from onSurfaceTextureDestroyed, so ownership of [texture]
   *  transferred here: close the session drawing into it, release
   *  the preview Surface, then release the texture itself — before,
   *  nobody released it and the camera kept repeating into a dead
   *  texture until the whole sender stopped. */
  fun detachPreview(texture: SurfaceTexture) {
    postCamera {
      // A stale detach (a newer surface already took over) must only
      // release its own texture: closing the session/surface here
      // tore down the live preview that replaced it. The generation
      // bump likewise belongs only to the current texture's detach.
      if (previewTexture !== texture) {
        try { texture.release() } catch (_: Exception) {}
        return@postCamera
      }
      sessionGeneration.incrementAndGet()
      try { session?.close() } catch (_: Exception) {}
      session = null
      previewTexture = null
      val surfaceToRelease = previewSurface
      previewSurface = null
      try { surfaceToRelease?.release() } catch (_: Exception) {}
      try { texture.release() } catch (_: Exception) {}
    }
  }

  /** WebRTC signalling from Camera 1 (via MQTT); queued until the
   *  internet road starts, so an early answer is never lost. */
  fun setSignal(json: String) {
    if (stopped) return
    val current = rtc
    if (current != null) {
      postRtc { try { current.setSignal(json) } catch (_: Throwable) {} }
    } else {
      synchronized(pendingSignals) { if (pendingSignals.size < 64) pendingSignals.add(json) }
    }
  }

  private fun startRtc(): CameraFeedRtc {
    rtc?.let { return it }
    val created = CameraFeedRtc(
      context,
      offerer = true,
      onSignal = { json -> try { callbacks.onSignal(json) } catch (_: Throwable) {} },
      onRecord = {},
      onState = { state, message ->
        if (state == "failed" && message != null) notifyStatus("failed", message)
      },
    )
    rtc = created
    val queued = synchronized(pendingSignals) {
      val copy = ArrayList(pendingSignals)
      pendingSignals.clear()
      copy
    }
    for (json in queued) try { created.setSignal(json) } catch (_: Throwable) {}
    try { created.start() } catch (_: Throwable) {}
    return created
  }

  private fun closeRtc() {
    // Capture-and-clear first: a fresh startRtc may install a new
    // peer before this close runs, and only the captured one dies.
    val current = rtc ?: return
    if (rtc === current) rtc = null
    postRtc { try { current.close() } catch (_: Throwable) {} }
  }

  /** Starts sending the camera to the main phone at `host:port`.
   *  A blank host means no LAN address is known (different internet):
   *  the WebRTC road is used from the start. With a host, the LAN is
   *  tried first and the internet road takes over when it cannot
   *  reach Camera 1 — both networks work (FAISAL, 2026-12-15). */
  fun startSending(host: String, port: Int) {
    // An out-of-range port / blank host threw out of every connect
    // attempt and the loop reported "reconnecting" forever instead
    // of failing plainly once.
    if (port !in 1..65535) {
      notifyStatus("failed", "Camera 2 address is not valid")
      return
    }
    if (stopped) {
      notifyStatus("failed", "Camera 2 is closed")
      return
    }
    if (sending.getAndSet(true)) return
    val generation = sendGeneration.incrementAndGet()
    // Frames queued by a previous session (its loop died in the
    // reconnect sleep, so streamTo's finally never cleared them)
    // would open this connection with a stale picture and a broken
    // P-frame chain ahead of the fresh keyframe.
    synchronized(sendQueue) { clearQueueLocked() }
    notifyStatus("connecting", null)
    val thread = Thread({
      var lanFailures = 0
      while (sending.get() && sendGeneration.get() == generation) {
        try {
          if (host.isBlank() || lanFailures >= 2) {
            // No LAN road (different internet), or it kept failing:
            // the internet road carries the same records.
            streamRtc(generation)
            lanFailures = 0
          } else {
            streamTo(host, port, generation)
            lanFailures = 0
          }
        } catch (_: InterruptedException) {
          break
        } catch (_: Throwable) {
          // The link broke: try again in a moment, for as long as
          // sending is on. Throwable, not Exception: an Error in
          // this thread used to kill the whole app.
          if (host.isNotBlank()) lanFailures++
          closeRtc()
        }
        if (!sending.get() || sendGeneration.get() != generation) break
        notifyStatus("reconnecting", null)
        try {
          Thread.sleep(2000)
        } catch (_: InterruptedException) {
          break
        }
      }
    }, "camera-feed-send")
    thread.isDaemon = true
    sendThread = thread
    // sending is claimed before the spawn: a thread-limit throw left
    // it claimed with no send loop, and every later start no-opped.
    try {
      thread.start()
    } catch (_: Exception) {
      sending.set(false)
      if (sendThread === thread) sendThread = null
      notifyStatus("failed", "Could not start sending Camera 2")
    }
  }

  fun stopSending() {
    closeRtc()
    sending.set(false)
    sendGeneration.incrementAndGet()
    synchronized(sendQueue) { clearQueueLocked() }
    try {
      socket?.close()
    } catch (_: Exception) {
    }
    try { sendThread?.interrupt() } catch (_: Exception) {}
    // Guarded: a post throw skipped the encoder stop, leaving it
    // encoding into a dead socket after sending was turned off.
    postCamera {
      try { stopEncoder() } catch (_: Exception) {}
      if (!stopped) restartSession(previewOnly = true)
    }
  }

  fun stop() {
    closeRtc()
    stopped = true
    sessionGeneration.incrementAndGet()
    sending.set(false)
    sendGeneration.incrementAndGet()
    previewRunning.set(false)
    try {
      socket?.close()
    } catch (_: Exception) {
    }
    try { sendThread?.interrupt() } catch (_: Exception) {}
    try { encodeThread?.interrupt() } catch (_: Exception) {}
    val cleanup = {
      try {
        session?.close()
      } catch (_: Exception) {
      }
      try {
        cameraDevice?.close()
      } catch (_: Exception) {
      }
      try { stopEncoder() } catch (_: Exception) {}
      // The preview Surface was only ever released when restartSession
      // replaced it: stop() closed the session/device/encoder and left
      // it (and the texture reference) held for the life of the sender.
      try { previewSurface?.release() } catch (_: Exception) {}
      previewSurface = null
      previewTexture = null
      session = null
      cameraDevice = null
    }
    // sending/previewRunning are already cleared above: a post throw
    // swallowed here leaked the camera/encoder with quitSafely right
    // behind it. Clean up inline in the degenerate case.
    postCamera(cleanup)
    try { cameraThread.quitSafely() } catch (_: Exception) {}
    // The close posted by closeRtc() above runs before this quit.
    synchronized(rtcLock) {
      try { rtcThread?.quitSafely() } catch (_: Throwable) {}
      rtcThread = null
      rtcHandler = null
    }
  }

  // ---- camera ------------------------------------------------------------------------------

  private fun openCamera() {
    val manager = context.getSystemService(Context.CAMERA_SERVICE) as CameraManager
    cameraManager = manager
    // Per-id guard: one camera whose characteristics throw (a lens
    // the HAL lists but cannot describe) killed the whole open even
    // when a working back camera sat next in the list.
    val id = manager.cameraIdList.firstOrNull { camId ->
      try {
        manager.getCameraCharacteristics(camId).get(CameraCharacteristics.LENS_FACING) == CameraCharacteristics.LENS_FACING_BACK
      } catch (_: Exception) {
        false
      }
    } ?: manager.cameraIdList.firstOrNull() ?: throw IllegalStateException("no camera")
    val chars = manager.getCameraCharacteristics(id)
    sensorOrientation = chars.get(CameraCharacteristics.SENSOR_ORIENTATION) ?: 90
    sensorFacing = chars.get(CameraCharacteristics.LENS_FACING) ?: CameraCharacteristics.LENS_FACING_BACK
    val map = chars.get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP)
    val sizes = map?.getOutputSizes(SurfaceTexture::class.java) ?: emptyArray()
    val chosen = sizes.firstOrNull { it.width == 1280 && it.height == 720 }
      // Landscape only while one exists: a portrait size in the
      // list (1080x1920) out-area'd every landscape rung and the
      // feed encoded a tall picture the header then turned again.
      ?: sizes.filter { it.width <= 1280 && it.height <= it.width }.maxByOrNull { it.width * it.height }
      ?: sizes.filter { it.width <= 1280 }.maxByOrNull { it.width * it.height }
      ?: sizes.firstOrNull()
    if (chosen != null) {
      feedWidth = chosen.width
      feedHeight = chosen.height
      previewWidth = chosen.width
      previewHeight = chosen.height
    }
    feedRotation = computeRotation()
    previewRunning.set(true)
    cameraOpening = true
    try {
      manager.openCamera(id, object : CameraDevice.StateCallback() {
        override fun onOpened(device: CameraDevice) {
          cameraOpening = false
          // Stopped (or surface detached) while the open was in
          // flight: nobody else will ever close this device — the
          // stop cleanup already ran past a null cameraDevice.
          if (stopped || previewTexture == null) {
            try { device.close() } catch (_: Exception) {}
            return
          }
          cameraDevice = device
          try { restartSession(previewOnly = !sending.get()) } catch (_: Throwable) {
            notifyStatus("failed", "Could not start the camera")
          }
          notifyStatus("preview", null)
        }

        override fun onDisconnected(device: CameraDevice) {
          cameraOpening = false
          val wasCurrent = cameraDevice === device
          try {
            device.close()
          } catch (_: Exception) {
          }
          if (wasCurrent) {
            cameraDevice = null
            // The session/encoder/preview surface belonged to the
            // dead device: closing only the device left them held
            // (and the encoder encoding) until a full stop.
            try { session?.close() } catch (_: Exception) {}
            session = null
            try { stopEncoder() } catch (_: Exception) {}
            val surfaceToRelease = previewSurface
            previewSurface = null
            try { surfaceToRelease?.release() } catch (_: Exception) {}
          }
          if (!stopped) notifyStatus("failed", "Camera disconnected")
        }

        override fun onError(device: CameraDevice, error: Int) {
          cameraOpening = false
          val wasCurrent = cameraDevice === device
          try {
            device.close()
          } catch (_: Exception) {
          }
          if (wasCurrent) {
            cameraDevice = null
            try { session?.close() } catch (_: Exception) {}
            session = null
            try { stopEncoder() } catch (_: Exception) {}
            val surfaceToRelease = previewSurface
            previewSurface = null
            try { surfaceToRelease?.release() } catch (_: Exception) {}
          }
          if (!stopped) notifyStatus("failed", "Camera error $error")
        }
      }, cameraHandler)
    } catch (e: SecurityException) {
      cameraOpening = false
      throw IllegalStateException("camera permission: ${e.message}")
    } catch (e: Exception) {
      cameraOpening = false
      throw e
    }
  }

  /** Degrees clockwise to turn this camera's picture upright, for the stream header. */
  private fun computeRotation(): Int {
    val display = (context.getSystemService(Context.WINDOW_SERVICE) as WindowManager).defaultDisplay
    val degrees = when (display.rotation) {
      android.view.Surface.ROTATION_0 -> 0
      android.view.Surface.ROTATION_90 -> 90
      android.view.Surface.ROTATION_180 -> 180
      else -> 270
    }
    // The standard Android formulas (Camera.CameraInfo.orientation):
    // back is sensor minus display rotation, front is sensor plus.
    // The front-only fallback above (no back camera) used the back
    // formula and turned its picture the wrong way in landscape.
    // Normalised to the quarter turns the header allows: a HAL
    // reporting -90 (or 45) produced a negative/off-quarter rotation
    // the receiver's header parser rejects, so every header was
    // dropped and the feed never claimed connected.
    val raw = if (sensorFacing == CameraCharacteristics.LENS_FACING_FRONT) {
      sensorOrientation + degrees
    } else {
      sensorOrientation - degrees
    }
    return ((Math.round(raw / 90f) * 90) % 360 + 360) % 360
  }

  private fun restartSession(previewOnly: Boolean) {
    if (stopped) return
    val device = cameraDevice ?: return
    val texture = previewTexture ?: return
    val generation = sessionGeneration.incrementAndGet()
    try {
      session?.close()
    } catch (_: Exception) {
    }
    session = null
    try {
      texture.setDefaultBufferSize(previewWidth, previewHeight)
    } catch (_: Exception) {
    }
    val outputs = ArrayList<Surface>()
    try { previewSurface?.release() } catch (_: Exception) {}
    previewSurface = try {
      Surface(texture)
    } catch (_: Exception) {
      notifyStatus("failed", "Could not start the camera")
      return
    }
    outputs.add(previewSurface!!)
    if (!previewOnly) {
      // An encoder that refuses every rung threw out of here into
      // the camera thread, killing its looper: every later post
      // (stop cleanup included) queued forever and the camera,
      // session and surface leaked. Preview-only instead — the
      // send loop's no-frames reconnect retries the encoder.
      try {
        startEncoder()
        encoderSurface?.let { outputs.add(it) }
      } catch (_: Exception) {
        notifyStatus("failed", "Could not start the Camera 2 encoder")
      }
    }
    try {
      device.createCaptureSession(outputs, object : CameraCaptureSession.StateCallback() {
        override fun onConfigured(captureSession: CameraCaptureSession) {
          // Superseded while configuring (detach/stop/newer
          // restart): installing this session overwrote the live
          // one and leaked both it and this one.
          if (stopped || generation != sessionGeneration.get() || previewTexture !== texture) {
            try { captureSession.close() } catch (_: Exception) {}
            return
          }
          session = captureSession
          try {
            val request = device.createCaptureRequest(CameraDevice.TEMPLATE_RECORD).apply {
              addTarget(previewSurface!!)
              if (!previewOnly) encoderSurface?.let { addTarget(it) }
              set(CaptureRequest.CONTROL_MODE, CaptureRequest.CONTROL_MODE_AUTO)
            }.build()
            captureSession.setRepeatingRequest(request, null, cameraHandler)
          } catch (_: Exception) {
            try { captureSession.close() } catch (_: Exception) {}
            if (session === captureSession) session = null
            notifyStatus("failed", "Could not start the camera")
          }
        }

        override fun onConfigureFailed(captureSession: CameraCaptureSession) {
          try { captureSession.close() } catch (_: Exception) {}
          if (session === captureSession) session = null
          if (!stopped && generation == sessionGeneration.get()) {
            notifyStatus("failed", "Could not start the camera")
          }
        }
      }, cameraHandler)
    } catch (_: Exception) {
      notifyStatus("failed", "Could not start the camera")
    }
  }

  // ---- encoder + socket ----------------------------------------------------------------------

  private fun stopEncoder() {
    try {
      encoder?.stop()
    } catch (_: Exception) {
    }
    try {
      encoder?.release()
    } catch (_: Exception) {
    }
    encoder = null
    try {
      encoderSurface?.release()
    } catch (_: Exception) {
    }
    encoderSurface = null
  }

  private fun startEncoder() {
    try { stopEncoder() } catch (_: Exception) {}
    // The old encoder's queued frames belong to its picture: left
    // in the queue they were written ahead of the new encoder's
    // keyframe on a session restart mid-connection (surface
    // recreated while sending), P-frames first into a decoder
    // whose gate was already open. The new keyframe leads.
    // Parameter sets nulled under the same lock the drain thread
    // caches them under (identity-checked there): outside it, the
    // old drain could restore its sets after this null and the new
    // keyframe enqueued them ahead of its own picture.
    synchronized(sendQueue) {
      clearQueueLocked()
      sps = null
      pps = null
    }
    // bitrateStep is the caller's road choice (LAN starts at the top,
    // internet lower); restarting the encoder must not reset it.
    // Encoder fallback for low-end phones: chosen size first, then smaller
    // rungs (same aspect, even dimensions) before giving up — a second-angle
    // phone with no H.264 encoder at the chosen size still sends a picture.
    // An odd preview size at/below every rung scaled to itself and
    // the AVC encoder refused all attempts: the even twin is a rung.
    val evenPreview = maxOf(2, previewWidth / 2 * 2) to maxOf(2, previewHeight / 2 * 2)
    val attempts = listOf(previewWidth to previewHeight, evenPreview, scaledFeed(960), scaledFeed(854), scaledFeed(640))
      .distinct()
    var lastError: Exception? = null
    for ((w, h) in attempts) {
      var codec: MediaCodec? = null
      try {
        val format = MediaFormat.createVideoFormat(MediaFormat.MIMETYPE_VIDEO_AVC, w, h)
        format.setInteger(MediaFormat.KEY_COLOR_FORMAT, MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface)
        format.setInteger(MediaFormat.KEY_BIT_RATE, BITRATE_STEPS_KBPS[bitrateStep.coerceIn(0, BITRATE_STEPS_KBPS.size - 1)] * 1000)
        format.setInteger(MediaFormat.KEY_FRAME_RATE, 30)
        format.setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, KEYFRAME_INTERVAL_S)
        codec = MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_VIDEO_AVC)
        codec.configure(format, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
        encoderSurface = codec.createInputSurface()
        codec.start()
        feedWidth = w
        feedHeight = h
        encoder = codec
        encodeThread = Thread({ drainEncoder(codec) }, "camera-feed-encode").apply { isDaemon = true; start() }
        return
      } catch (e: Exception) {
        lastError = e
        // encoder is claimed before the drain-thread spawn: a spawn
        // throw released the codec but left encoder pointing at it,
        // so the next attempt's stopEncoder worked a dead codec and
        // a stale drain guard could match it.
        if (encoder === codec) encoder = null
        try { codec?.release() } catch (_: Exception) {}
        try { encoderSurface?.release() } catch (_: Exception) {}
        encoderSurface = null
      }
    }
    throw lastError ?: IllegalStateException("no H.264 encoder on this phone")
  }

  private fun scaledFeed(maxLongSide: Int): Pair<Int, Int> {
    val longSide = maxOf(previewWidth, previewHeight)
    if (longSide <= maxLongSide) return previewWidth to previewHeight
    val scale = maxLongSide.toFloat() / longSide
    fun even(v: Float) = maxOf(2, (v / 2).toInt() * 2)
    return even(previewWidth * scale) to even(previewHeight * scale)
  }

  private fun drainEncoder(codec: MediaCodec) {
    val info = MediaCodec.BufferInfo()
    // Identity guard: a restarted encoder's old drain thread must not drain
    // (or release buffers from) the new codec.
    while (sending.get() && encoder === codec) {
      val index = try {
        codec.dequeueOutputBuffer(info, 100_000)
      } catch (_: Exception) {
        return
      }
      if (index == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
        // Guarded like the frame body below: an outputFormat/csd
        // throw here killed this drain thread mid-stream, the same
        // frozen-feed death the malformed-buffer guard closed.
        try {
          val format = codec.outputFormat
          val csd0 = format.getByteBuffer("csd-0")
          val csd1 = format.getByteBuffer("csd-1")
          // csd buffers are Annex-B too: strip the start code or the
          // receiver never recognises them as SPS/PPS (see splitAnnexB).
          val newSps = if (csd0 != null) CameraFeedWire.splitAnnexB(ByteArray(csd0.remaining()).also { csd0.get(it) }).firstOrNull() else null
          val newPps = if (csd1 != null) CameraFeedWire.splitAnnexB(ByteArray(csd1.remaining()).also { csd1.get(it) }).firstOrNull() else null
          // Identity-checked under the queue lock, like enqueue: a
          // retired drain restoring its sets after startEncoder
          // nulled them put the old size's sets ahead of the new
          // encoder's keyframe.
          synchronized(sendQueue) {
            if (encoder === codec) {
              if (newSps != null) sps = newSps
              if (newPps != null) pps = newPps
            }
          }
        } catch (_: Exception) {
        }
        continue
      }
      if (index < 0) continue
      try {
        val buffer = codec.getOutputBuffer(index) ?: continue
        // A malformed BufferInfo (negative/overflowing offset+size)
        // threw out of the position/limit/get below and killed this
        // drain thread mid-stream: the encoder stayed claimed, no
        // frame ever queued again, and the send loop — past its
        // no-frames-at-connect check — held a frozen feed open
        // forever. Skip the bad buffer; the finally returns it.
        if (info.offset < 0 || info.size < 0 ||
          info.offset.toLong() + info.size.toLong() > buffer.capacity()
        ) continue
        val bytes = ByteArray(info.size)
        buffer.position(info.offset)
        buffer.limit(info.offset + info.size)
        buffer.get(bytes)
        val isKey = info.flags and MediaCodec.BUFFER_FLAG_KEY_FRAME != 0
        val isConfig = info.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG != 0
        // One encoder buffer is an Annex-B access unit (maybe
        // SPS+PPS+IDR, maybe AUD+slice): each NAL travels as its own
        // record, bare, as the wire promises. Parameter sets inside
        // it refresh the cache and go out ahead of the keyframe.
        synchronized(sendQueue) {
          if (encoder === codec) {
            for (nal in CameraFeedWire.splitAnnexB(bytes)) {
              when (CameraFeedWire.nalType(nal)) {
                7 -> sps = nal
                8 -> pps = nal
              }
            }
          }
        }
        if (!isConfig) {
          if (isKey) {
            // The decoder can start (or recover) at any keyframe: parameter sets first.
            sps?.let { enqueue(it, keep = true, codec) }
            pps?.let { enqueue(it, keep = true, codec) }
          }
          for (nal in CameraFeedWire.splitAnnexB(bytes)) {
            val type = CameraFeedWire.nalType(nal)
            if (type == 7 || type == 8) continue // already sent above on a keyframe
            enqueue(nal, keep = isKey || type == 5, codec)
          }
        }
      } catch (_: Exception) {
        // getOutputBuffer/enqueue against a stopping encoder threw
        // out of the loop and killed the drain thread with the
        // encoder still claimed — no frame ever queued again. Skip
        // the buffer; a dead codec's next dequeue returns above.
      } finally {
        try {
          codec.releaseOutputBuffer(index, false)
        } catch (_: Exception) {
        }
      }
    }
  }

  /** Queues a frame to send; when the link cannot keep up, expendable frames go first. */
  private fun enqueue(frame: ByteArray, keep: Boolean, codec: MediaCodec) {
    val frameType = CameraFeedWire.nalType(frame)
    // Past the receiver's record cap this frame would desync the
    // wire (bad length, disconnect, reconnect loop): drop it here;
    // the next keyframe recovers the picture on the same socket.
    // An oversize IDR is still a shed keyframe, though: without
    // the gate the P-frames behind it queued into the receiver's
    // already-open decoder with no reference picture.
    if (frame.size + 1 > 8 * 1024 * 1024) {
      if (frameType == 5) synchronized(sendQueue) { if (encoder === codec) awaitingKeyframe = true }
      return
    }
    synchronized(sendQueue) {
      // A retired encoder's drain thread, mid-buffer when
      // startEncoder cleared the queue, enqueued its old picture
      // AFTER the clear — ahead of the new keyframe, into a
      // decoder whose gate was already open (the clear alone
      // could not stop it; the loop-top identity check had
      // already passed). Checked under the queue lock against
      // the clear: either this lands before the clear (wiped)
      // or after it (identity already moved on, dropped).
      if (encoder !== codec) return
      // Broken-chain frames never reach the wire (see
      // awaitingKeyframe): the still-running old encoder kept
      // queueing P-frames between the connect clear and the
      // session restart landing on the camera thread.
      if (awaitingKeyframe && frameType != 5 && frameType != 7 && frameType != 8) return
      // Count AND bytes (see queueBytes): shed expendable frames
      // until the new one fits either cap.
      while (sendQueue.size >= 90 || queueBytes + frame.size > 8L * 1024 * 1024) {
        // Full: drop the oldest expendable frame (never a keyframe or parameter set).
        val iterator = sendQueue.iterator()
        var dropped = false
        while (iterator.hasNext()) {
          val queued = iterator.next()
          val type = CameraFeedWire.nalType(queued)
          if (type != 5 && type != 7 && type != 8) {
            iterator.remove()
            queueBytes -= queued.size
            dropped = true
            break
          }
        }
        if (!dropped && !keep) return
        if (!dropped && keep) {
          // Everything queued matters: drop the oldest anyway — a stall is worse.
          val oldest = sendQueue.pollFirst() ?: break
          queueBytes -= oldest.size
          // Shedding the IDR breaks the chain behind it: P-frames
          // queued after it (this one included, rechecked below)
          // have no reference until the next keyframe.
          if (CameraFeedWire.nalType(oldest) == 5) {
            // The P-frames already queued behind it are broken
            // too, not only the ones still to arrive — up to the
            // next queued IDR, which restores the chain (frames
            // behind THAT one are valid and stay).
            var chainRestored = false
            val queued = sendQueue.iterator()
            while (queued.hasNext()) {
              val q = queued.next()
              val qType = CameraFeedWire.nalType(q)
              if (qType == 5) chainRestored = true
              else if (!chainRestored && qType == 1) {
                queued.remove()
                queueBytes -= q.size
              }
            }
            if (!chainRestored) awaitingKeyframe = true
          }
        }
        queueDrops++
        lastDropAt = System.currentTimeMillis()
      }
      if (awaitingKeyframe && frameType != 5 && frameType != 7 && frameType != 8) return
      sendQueue.addLast(frame)
      queueBytes += frame.size
      if (frameType == 5) awaitingKeyframe = false
      (sendQueue as Object).notifyAll()
    }
  }

  private fun recordBytes(type: Byte, payload: ByteArray): ByteArray {
    val out = ByteArray(5 + payload.size)
    val length = payload.size + 1
    out[0] = (length ushr 24).toByte(); out[1] = (length ushr 16).toByte()
    out[2] = (length ushr 8).toByte(); out[3] = length.toByte()
    out[4] = type
    System.arraycopy(payload, 0, out, 5, payload.size)
    return out
  }

  /**
   * The frame pump both roads share: header first, encoder restarted
   * so a keyframe leads, then queued NALs written as records until
   * the road dies or frames stop. [write] returns false when the
   * road is gone; [buffered] is its backlog for bitrate stepping.
   */
  private fun pumpFrames(
    generation: Int,
    write: (ByteArray) -> Boolean,
    buffered: () -> Long,
  ) {
    try { feedRotation = computeRotation() } catch (_: Throwable) {}
    var headerWidth = feedWidth
    var headerHeight = feedHeight
    var headerRotation = feedRotation
    if (!write(recordBytes(CameraFeedWire.HEADER, CameraFeedWire.headerJson(headerWidth, headerHeight, headerRotation)))) {
      throw IOException("Camera 2 link closed")
    }
    synchronized(sendQueue) { clearQueueLocked() }
    postCamera { restartSession(previewOnly = false) }
    notifyStatus("sending", null)
    lastAdaptAt = System.currentTimeMillis()
    var lastFrameSentAt = System.currentTimeMillis()
    while (sending.get() && sendGeneration.get() == generation) {
      if (System.currentTimeMillis() - lastFrameSentAt > 5000) {
        throw IOException("no frames from the camera")
      }
      val frame = synchronized(sendQueue) {
        while (sendQueue.isEmpty() && sending.get() && sendGeneration.get() == generation) {
          (sendQueue as Object).wait(500)
        }
        sendQueue.pollFirst()?.also { queueBytes -= it.size }
      } ?: continue
      if (feedWidth != headerWidth || feedHeight != headerHeight || feedRotation != headerRotation) {
        headerWidth = feedWidth
        headerHeight = feedHeight
        headerRotation = feedRotation
        if (!write(recordBytes(CameraFeedWire.HEADER, CameraFeedWire.headerJson(headerWidth, headerHeight, headerRotation)))) {
          throw IOException("Camera 2 link closed")
        }
      }
      if (!write(recordBytes(CameraFeedWire.FRAME, frame))) throw IOException("Camera 2 link closed")
      lastFrameSentAt = System.currentTimeMillis()
      val now = System.currentTimeMillis()
      if (now - lastAdaptAt >= 2000) {
        val depth = synchronized(sendQueue) { sendQueue.size }
        val backlog = buffered()
        val codec = encoder
        if ((depth > 45 || backlog > 1024 * 1024) && bitrateStep < BITRATE_STEPS_KBPS.size - 1) {
          bitrateStep++
          try { codec?.setParameters(Bundle().apply { putInt(MediaCodec.PARAMETER_KEY_VIDEO_BITRATE, BITRATE_STEPS_KBPS[bitrateStep] * 1000) }) } catch (_: Throwable) {}
          synchronized(sendQueue) {
            val iterator = sendQueue.iterator()
            while (iterator.hasNext()) {
              val queued = iterator.next()
              val type = CameraFeedWire.nalType(queued)
              if (type != 5 && type != 7 && type != 8) {
                iterator.remove()
                queueBytes -= queued.size
              }
            }
          }
        } else if (depth == 0 && backlog == 0L && bitrateStep > 0 && now - lastDropAt > 10_000) {
          bitrateStep--
          try { codec?.setParameters(Bundle().apply { putInt(MediaCodec.PARAMETER_KEY_VIDEO_BITRATE, BITRATE_STEPS_KBPS[bitrateStep] * 1000) }) } catch (_: Throwable) {}
        }
        lastAdaptAt = now
      }
    }
  }

  /** The LAN road: direct socket to Camera 1 on the same network. */
  private fun streamTo(host: String, port: Int, generation: Int) {
    val sock = Socket()
    socket = sock
    try {
      sock.tcpNoDelay = true
      sock.connect(InetSocketAddress(host, port), 5000)
      if (!sending.get() || sendGeneration.get() != generation) return
      bitrateStep = 0
      val out = DataOutputStream(sock.getOutputStream())
      // Prove the join secret before any picture (issue 12): Camera 1
      // challenges, this phone answers HMAC under the derived key. No
      // key, no challenge (an old Camera 1), or a bad answer fails the
      // LAN road — the loop then takes the internet road, whose
      // signalling is locked with the same secret.
      val (challengeType, challengePayload) =
        CameraFeedWire.readAuthRecord(sock)
          ?: throw IOException("Camera 2 link was not authenticated")
      val nonce = if (challengeType == CameraFeedWire.AUTH) {
        CameraFeedWire.parseAuthChallenge(challengePayload)
      } else {
        null
      } ?: throw IOException("Camera 2 link was not authenticated")
      val proof = CameraFeedWire.authProof(authKeyHex, nonce)
        ?: throw IOException("Camera 2 link was not authenticated")
      CameraFeedWire.writeRecord(out, CameraFeedWire.AUTH, proof)
      out.flush()
      sock.soTimeout = 0
      pumpFrames(generation, write = { record ->
        try {
          out.write(record)
          true
        } catch (_: Throwable) {
          false
        }
      }, buffered = { 0L })
    } finally {
      try { sock.close() } catch (_: Throwable) {}
      if (socket === sock) socket = null
      if (sendGeneration.get() == generation) synchronized(sendQueue) { clearQueueLocked() }
    }
  }

  /**
   * The internet road: WebRTC to Camera 1, wherever it is. Starts
   * lower (1.5 Mbps) than the LAN — mobile data and TURN relays are
   * not a hotspot — and the pump steps it to what the link carries.
   */
  private fun streamRtc(generation: Int) {
    val transport = startRtc()
    val deadline = System.currentTimeMillis() + 25_000
    while (!transport.open && sending.get() && sendGeneration.get() == generation) {
      if (System.currentTimeMillis() > deadline) throw IOException("Camera 2 internet link did not connect")
      Thread.sleep(200)
    }
    if (!sending.get() || sendGeneration.get() != generation) return
    if (bitrateStep < 2) bitrateStep = 2
    try {
      pumpFrames(generation, write = { record -> transport.open && transport.sendRecord(record) },
        buffered = { transport.bufferedAmount() })
    } finally {
      if (sendGeneration.get() == generation) synchronized(sendQueue) { clearQueueLocked() }
    }
  }

  /**
   * The preview's upright transform for a TextureView of this size: rotate the
   * sensor's sideways picture upright, then scale to fill (cropping the overflow).
   * The picture arrives stretched to the view, so a quarter turn swaps its sides
   * and fill needs the larger of the two side ratios; no turn needs no scale.
   */
  fun previewTransform(viewWidth: Int, viewHeight: Int): Matrix {
    val matrix = Matrix()
    if (viewWidth <= 0 || viewHeight <= 0) return matrix
    // Fresh rotation, like streamTo's header: this runs on the
    // size change a phone turn causes, and the open-time rotation
    // turned the preview sideways after the turn.
    try { feedRotation = computeRotation() } catch (_: Exception) {}
    val degrees = feedRotation.toFloat()
    val viewAspect = viewWidth.toFloat() / viewHeight.toFloat()
    val scale = if (degrees == 90f || degrees == 270f) maxOf(viewAspect, 1f / viewAspect) else 1f
    matrix.postScale(scale, scale, viewWidth / 2f, viewHeight / 2f)
    matrix.postRotate(degrees, viewWidth / 2f, viewHeight / 2f)
    // Front-only fallback: mirror the PREVIEW like a selfie view.
    // The TextureView transform is preview-only, so the encoded
    // feed to the main phone stays unmirrored and correct for
    // viewers. Postconcatenated last, the mirror is in upright
    // display space at every rotation. (The main camera's front
    // preview cannot do this: Pedro's preview flip mirrors the
    // whole composited picture, scoreboard text included, and
    // its camera flip would mirror stream and recording too.)
    if (sensorFacing == CameraCharacteristics.LENS_FACING_FRONT) {
      matrix.postScale(-1f, 1f, viewWidth / 2f, viewHeight / 2f)
    }
    return matrix
  }
}
