package expo.modules.livestudio

import android.content.Context
import android.media.MediaCodec
import android.media.MediaFormat
import android.graphics.SurfaceTexture
import android.view.Surface
import java.io.IOException
import java.net.InetSocketAddress
import java.net.ServerSocket
import java.net.Socket
import java.nio.ByteBuffer
import java.util.concurrent.atomic.AtomicBoolean

/**
 * The main phone's end of the second camera's feed: listens on the LAN for one
 * sender, decodes its H.264 into the Surface of a GL filter (so the picture can be
 * switched into the one stream to YouTube/Facebook without touching the RTMP
 * connections), and watches the link so a dead feed never leaves viewers with a
 * black or frozen picture.
 *
 * Everything decoder-related runs on the reader thread; the view only hands it a new
 * Surface (when the GL surface is recreated) and reads the callbacks. Callbacks run
 * on the reader thread — the view posts them to the main thread.
 *
 * Weak link, by design: the sender slows itself down and drops expendable frames
 * when the hotspot signal fades, so the picture goes soft instead of freezing. If
 * no frame arrives for 1.5 s the feed counts as lost and the caller must fall back
 * to Camera 1 (the receiver never draws anything itself — it only reports).
 */
class CameraFeedReceiver(
  private val callbacks: Callbacks,
) {
  interface Callbacks {
    /** A sender connected and the first header arrived (width, height, rotation). */
    fun onFeedConnected(width: Int, height: Int, rotation: Int)
    /** Every ~2 s while frames arrive: measured frames/s, kilobits/s, longest gap. */
    fun onFeedStats(fps: Int, kbps: Int, longestGapMs: Long)
    /** No frame for 1.5 s, or the sender went away: treat the feed as gone. */
    fun onFeedLost(message: String)
    /** Something unrecoverable about the listener itself (e.g. the port is taken). */
    fun onFeedError(message: String)
    /** WebRTC signalling for the internet road, to Camera 2 via MQTT. */
    fun onFeedSignal(json: String)
  }

  /** Guarded callback: connected/stats are claimed before these
   *  reports, and a throw escaped the reader thread — its finally
   *  reported lost, that throw killed the accept thread with
   *  running/feedListenPort still claimed, and listening never
   *  restarted for the same port. */
  private fun notify(block: () -> Unit) {
    try { block() } catch (_: Throwable) {}
  }

  @Volatile
  var connected = false
    private set

  /** Terminal once stop() runs: a surfaceReady post landing after
   *  it must release its Surface instead of attaching it to a dead
   *  receiver nobody will ever stop again. */
  @Volatile
  private var stopped = false

  /** Bumped on start/stop: a retired accept thread's finally must
   *  not close a restarted receiver's listener/client. */
  @Volatile
  private var startGeneration = 0

  private var server: ServerSocket? = null
  private var client: Socket? = null
  private var acceptThread: Thread? = null
  /** The internet road (WebRTC answerer), beside the LAN listener. */
  @Volatile private var rtc: CameraFeedRtc? = null
  private val pendingSignals = ArrayList<String>()
  @Volatile private var rtcContext: Context? = null
  private val running = AtomicBoolean(false)

  /**
   * Guards the hand-over of the bound socket between the accept thread and
   * stop(): stop() must never miss a socket that was bound a moment earlier
   * (a leaked listener holds the port for the life of the process, and the
   * process often outlives the camera screen, so the failure looked permanent).
   */
  private val bindLock = Object()

  /** The Surface the decoder renders into; replaced when the GL surface is recreated. */
  @Volatile
  private var surface: Surface? = null

  @Volatile
  private var surfaceDirty = false

  /** Serialises decoder use: stop() releases it off the reader
   *  thread while queueFrame/configureDecoder run on it, and
   *  MediaCodec is not thread-safe — the race could crash the
   *  process instead of merely dropping the feed. No callback
   *  runs under this lock, so it cannot deadlock against the view. */
  private val decoderLock = Object()
  private var decoder: MediaCodec? = null
  private var decoderConfigured = false
  // A freshly configured decoder has no reference picture: P-frames
  // fed to it before the first IDR decode as artifacts/black and
  // could error the codec into a release/reconfigure churn. Hold
  // everything but the IDR that starts the picture (the sender's
  // keyframe interval is 1 s, so the wait is bounded).
  private var decoderNeedsKeyframe = true
  private var sps: ByteArray? = null
  private var pps: ByteArray? = null
  // attachSurface (GL/main thread) reads the size to fit the
  // texture; the reader thread writes it on every header.
  @Volatile private var feedWidth = 0
  @Volatile private var feedHeight = 0
  @Volatile private var feedRotation = 0

  private var lastPtsUs = 0L
  private var lastFrameAt = 0L
  /** Last picture NAL actually queued into the decoder. Arrival
   *  alone fed the watchdog while configure kept failing (dead
   *  Surface after a GL recreation): frames arrived, nothing
   *  decoded, angle 2 stayed black and "connected" for good. */
  private var lastQueuedAt = 0L
  /** Last decoder configure failure: retrying a doomed configure on
   *  every incoming frame created+released a codec 30x a second. */
  private var lastConfigureFailAt = 0L
  private var framesInWindow = 0
  private var bytesInWindow = 0L
  private var windowStart = 0L
  private var longestGapMs = 0L

  /** The decoder renders into this Surface; a new one arrives when the GL surface is recreated. */
  fun attachSurface(surface: Surface?, texture: SurfaceTexture?) {
    synchronized(bindLock) {
      if (stopped) {
        try { surface?.release() } catch (_: Exception) {}
        return
      }
      val old = this.surface
      this.surface = surface
      // This receiver owns the Surface the view creates for it: replacing
    // it without releasing the old one leaked a native window reference
    // on every GL recreation. Assign first, then release the old client
    // reference — a decoder still configured on it holds its own native
      // reference until the reader reconfigures onto the new surface.
      if (old !== surface) try { old?.release() } catch (_: Exception) {}
    }
    if (texture != null && feedWidth > 0 && feedHeight > 0) {
      // The texture's buffer is the feed's own size, not the stream's.
      try {
        texture.setDefaultBufferSize(feedWidth, feedHeight)
      } catch (_: Exception) {
      }
    }
    surfaceDirty = true
  }

  fun start(port: Int) {
    // An out-of-range port threw IllegalArgumentException out of
    // bind — not the IOException the retry loop catches — killing
    // the accept thread with running/feedListenPort still claimed
    // and no error reported, so the same port never retried.
    if (port !in 1..65535) {
      notify { callbacks.onFeedError("Could not listen for Camera 2 — reopen the camera screen to try again.") }
      return
    }
    if (running.getAndSet(true)) return
    stopped = false
    val generation = ++startGeneration
    val thread = Thread({
      // Declared outside the try: the finally below reads it, and
      // a try-scoped declaration did not compile.
      var acceptFailed = false
      try {
        // Bind with SO_REUSEADDR, retrying quietly for a few seconds first. The
        // port can still be held by the previous session's connection winding
        // down (TIME_WAIT on the accepted socket) or by a receiver that has
        // not finished closing; the old code bound a plain ServerSocket, so
        // that state failed the bind outright with EADDRINUSE — and because
        // the app process usually survives the camera screen, the error
        // looked permanent, surviving "restarts" of the app. A rebind is
        // recoverable, so it is retried here and only a port that stays busy
        // for the whole window is reported.
        var bound: ServerSocket? = null
        var attempts = 0
        var bindFailure: Exception? = null
        while (running.get() && bound == null) {
          val candidate = ServerSocket()
          try {
            candidate.reuseAddress = true
            candidate.bind(InetSocketAddress(port))
            bound = candidate
          } catch (e: Exception) {
            // Not only IOException: a SecurityException from bind
            // killed the accept thread with running still claimed
            // and no error reported (the invalid-port shape).
            // A failed bind leaked its socket: eight retries against a
            // busy port left eight unclosed ServerSockets behind.
            try { candidate.close() } catch (_: Exception) {}
            bindFailure = e
            attempts++
            if (attempts >= BIND_ATTEMPTS || !running.get()) break
            try {
              Thread.sleep(BIND_RETRY_MS)
            } catch (_: InterruptedException) {
              break
            }
          }
        }
        val listener = bound
        if (listener == null) {
          if (running.get() && bindFailure != null) {
            notify { callbacks.onFeedError("Could not listen for Camera 2 — the port stayed busy. Reopen the camera screen to try again.") }
          }
        } else {
          // Hand the socket to stop() under the lock: if stop() already ran
          // while the bind was retrying it could not close a socket that did
          // not exist yet, so close it here instead of leaking the port.
          val leaked = synchronized(bindLock) {
            // Generation, not just running: stop+start during the bind
            // retry left running true again, and this retired listener
            // installed itself over the new receiver's.
            if (running.get() && generation == startGeneration) {
              server = listener
              false
            } else {
              true
            }
          }
          if (leaked) {
            try {
              listener.close()
            } catch (_: Exception) {
            }
          } else {
            while (running.get()) {
              val socket = try {
                listener.accept()
              } catch (_: Exception) {
                // Not only IOException: a SecurityException from accept
                // killed the thread with no error reported (the bind
                // shape, one call later).
                // An accept failure while still running (not stop()'s
                // close) must not strand the bound listener: the
                // finally below closes it and reports, instead of
                // holding the port for the life of the process.
                if (running.get()) acceptFailed = true
                null
              } ?: break
              // One sender at a time: a new connection replaces a stale one.
              try {
                client?.close()
              } catch (_: Exception) {
              }
              client = socket
              readLoop(socket)
              if (!running.get()) break
            }
          }
        }
      } finally {
        if (generation == startGeneration) {
          val wasRunning = running.getAndSet(false)
          synchronized(bindLock) {
            try { server?.close() } catch (_: Exception) {}
            server = null
          }
          try { client?.close() } catch (_: Exception) {}
          client = null
          connected = false
          if (acceptFailed && wasRunning && !stopped) {
            notify { callbacks.onFeedError("Could not listen for Camera 2 — reopen the camera screen to try again.") }
          }
        }
      }
    }, "camera-feed-accept")
    thread.isDaemon = true
    acceptThread = thread
    // running is claimed before the spawn: a thread-limit throw left
    // it claimed with no listener, and every later start() no-opped.
    try {
      thread.start()
    } catch (_: Exception) {
      running.set(false)
      if (acceptThread === thread) acceptThread = null
      notify { callbacks.onFeedError("Could not listen for Camera 2 — reopen the camera screen to try again.") }
    }
  }

  /**
   * The internet road: answer Camera 2's WebRTC offer (signalling via
   * MQTT) and feed its records into the same decoder as the LAN
   * socket. Started beside the LAN listener; whichever road delivers
   * frames is the feed. Guarded throughout — a WebRTC failure must
   * never take the main camera down.
   */
  fun startRtc(context: Context) {
    rtcContext = context.applicationContext
    if (stopped || rtc != null) return
    try {
      val created = CameraFeedRtc(
        context,
        offerer = false,
        onSignal = { json -> notify { callbacks.onFeedSignal(json) } },
        onRecord = { record -> handleRecordBytes(record) },
        onState = { state, message ->
          if (state == "failed" && message != null) notify { callbacks.onFeedError(message) }
          if (state == "disconnected" || state == "closed") {
            if (connected) markLost("Camera 2 disconnected")
          }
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
      // Silence watchdog for the internet road (the LAN socket has
      // its own in readLoop): a frozen WebRTC feed with no disconnect
      // event must not stay claimed as connected forever.
      Thread({
        while (!stopped) {
          try { Thread.sleep(2000) } catch (_: Throwable) { break }
          try {
            if (connected && lastFrameAt > 0 && System.currentTimeMillis() - lastFrameAt > 10_000) {
              markLost("Camera 2 picture stopped")
            }
          } catch (_: Throwable) {
          }
        }
      }, "cam2-rtc-watchdog").apply { isDaemon = true }.start()
    } catch (_: Throwable) {
      rtc = null
    }
  }

  fun setSignal(json: String) {
    val current = rtc
    if (current != null) {
      try { current.setSignal(json) } catch (_: Throwable) {}
    } else {
      synchronized(pendingSignals) { if (pendingSignals.size < 64) pendingSignals.add(json) }
      // An offer arriving before startRtc (screen still opening):
      // start the answerer now if a context is known.
      rtcContext?.let { startRtc(it) }
    }
  }

  /** One whole feed record from the internet road (LAN wire bytes). */
  private fun handleRecordBytes(record: ByteArray) {
    try {
      if (record.size < 5) return
      val length = ((record[0].toInt() and 0xFF) shl 24) or ((record[1].toInt() and 0xFF) shl 16) or
        ((record[2].toInt() and 0xFF) shl 8) or (record[3].toInt() and 0xFF)
      if (length < 1 || length > 8 * 1024 * 1024 || record.size < 4 + length) return
      val type = record[4]
      val payload = record.copyOfRange(5, 4 + length)
      handleRecord(type, payload)
    } catch (_: Throwable) {
    }
  }

  fun stop() {
    try { rtc?.close() } catch (_: Throwable) {}
    rtc = null
    // Under the same lock as the bind hand-over, so a socket bound a moment
    // ago is always the one closed here — never missed, never leaked.
    synchronized(bindLock) {
      stopped = true
      startGeneration++
      running.set(false)
      try {
        server?.close()
      } catch (_: Exception) {
      }
      server = null
    }
    try {
      client?.close()
    } catch (_: Exception) {
    }
    client = null
    try { acceptThread?.interrupt() } catch (_: Exception) {}
    acceptThread = null
    try { releaseDecoder() } catch (_: Exception) {}
    // The decoder is gone; the Surface it rendered into is this
    // receiver's to release too — stop() is terminal (a new receiver
    // is created for the next listen), so holding it only leaked it.
    // Under bindLock with attachSurface: an attach racing this stop
    // either lands before (released here) or after (released there).
    synchronized(bindLock) {
      try { surface?.release() } catch (_: Exception) {}
      surface = null
    }
    connected = false
  }

  private fun releaseDecoder() = synchronized(decoderLock) {
    try {
      decoder?.stop()
    } catch (_: Exception) {
    }
    try {
      decoder?.release()
    } catch (_: Exception) {
    }
    decoder = null
    decoderConfigured = false
    decoderNeedsKeyframe = true
  }

  /** (Re)configures the decoder for the cached parameter sets and the current Surface. */
  private fun configureDecoder(): Boolean = synchronized(decoderLock) {
    if (stopped || !running.get()) return false
    val spsBytes = sps ?: return false
    val ppsBytes = pps ?: return false
    val target = surface ?: return false
    if (System.currentTimeMillis() - lastConfigureFailAt < 500) return false
    releaseDecoder()
    var codec: MediaCodec? = null
    return try {
      val format = MediaFormat.createVideoFormat(MediaFormat.MIMETYPE_VIDEO_AVC, feedWidth, feedHeight)
      // The wire carries bare NALs; the decoder is fed Annex-B, the
      // shape the sender's encoder produced (start codes restored).
      format.setByteBuffer("csd-0", ByteBuffer.wrap(byteArrayOf(0, 0, 0, 1) + spsBytes))
      format.setByteBuffer("csd-1", ByteBuffer.wrap(byteArrayOf(0, 0, 0, 1) + ppsBytes))
      val created = MediaCodec.createDecoderByType(MediaFormat.MIMETYPE_VIDEO_AVC)
      codec = created
      created.configure(format, target, null, 0)
      created.start()
      // stop() ran while configuring and already released past a
      // null decoder: installing this one leaked it (readLoop's
      // finally only released through markLost, which stop() had
      // already disarmed by clearing connected).
      if (stopped || !running.get()) {
        try { created.release() } catch (_: Exception) {}
        return false
      }
      decoder = created
      decoderConfigured = true
      lastPtsUs = 0L
      true
    } catch (_: Exception) {
      // A configure/start throw leaked the codec — and this is retried
      // on every incoming frame while unconfigured, so a bad surface
      // leaked a decoder per frame until the phone ran out of codecs.
      try { codec?.release() } catch (_: Exception) {}
      decoder = null
      decoderConfigured = false
      lastConfigureFailAt = System.currentTimeMillis()
      false
    }
  }

  private fun markLost(message: String) {
    if (!connected) return
    connected = false
    releaseDecoder()
    notify { callbacks.onFeedLost(message) }
  }

  private fun readLoop(socket: Socket) {
    val input = try {
      // The read must wake up regularly: without a timeout a sender that stops
      // sending but holds the socket open would block the watchdog forever.
      socket.soTimeout = 500
      // Stateful across those timeouts: a timeout mid-record must resume
      // the same record, not desync the stream (see RecordReader).
      CameraFeedWire.RecordReader(socket.getInputStream())
    } catch (_: IOException) {
      return
    }
    val loopStartedAt = System.currentTimeMillis()
    // A new socket is a new sender session: parameter sets cached
    // from the previous sender (possibly a different phone at the
    // same size, so the header reads unchanged) configured the
    // decoder for the wrong picture before the fresh SPS/PPS —
    // which the protocol sends before every keyframe — arrived.
    sps = null
    pps = null
    // The size is the previous sender's too: frames arriving before
    // this connection's header claimed connected fitted to the old
    // picture and configured the decoder at its size. The protocol
    // sends the header first, so this only waits for the truth.
    feedWidth = 0
    feedHeight = 0
    feedRotation = 0
    lastFrameAt = 0L
    lastQueuedAt = 0L
    windowStart = System.currentTimeMillis()
    framesInWindow = 0
    bytesInWindow = 0L
    longestGapMs = 0L
    try {
      while (running.get() && !socket.isClosed) {
        // The GL surface was recreated: the decoder must render into the new one.
        if (surfaceDirty) {
          surfaceDirty = false
          if (decoderConfigured) {
            // A new Surface needs a fresh configure; the sender re-sends SPS/PPS
            // before every keyframe, so the picture is back within about a second.
            decoderConfigured = false
            releaseDecoder()
          }
        }
        // Watchdog: a feed that stops arriving is lost — the caller falls back.
        if (connected && lastFrameAt > 0 && System.currentTimeMillis() - lastFrameAt > 1500) {
          markLost("Camera 2 stopped sending")
        } else if (connected && lastQueuedAt > 0 && System.currentTimeMillis() - lastQueuedAt > 3000) {
          // Frames still arrive but none has reached the decoder
          // for 3 s (configure refusing, gate shut with no IDR):
          // three missed keyframes is a black picture, not a weak
          // link — fall back instead of claiming it. A queued IDR
          // re-claims the feed when the decoder recovers.
          markLost("Camera 2 picture stopped")
          // Keep reading for a while: the sender reconnects by itself, and
          // the feed can come back on this socket.
        }
        // But not forever: a sender that died without closing (battery,
        // network partition) or a foreign connect that never sends held
        // this socket — and the accept loop behind it — for the rest of
        // the match, so a restarted Camera 2 could never reconnect.
        // Ten seconds without a frame closes it and accepts the next.
        val silenceBase = if (lastFrameAt > 0) lastFrameAt else loopStartedAt
        if (System.currentTimeMillis() - silenceBase > 10_000) break
        val record = try {
          input.read()
        } catch (_: java.net.SocketTimeoutException) {
          continue
        } catch (_: IOException) {
          break
        }
        val (type, payload) = record
        handleRecord(type, payload)
      }
    } finally {
      try {
        socket.close()
      } catch (_: Exception) {}
      if (client === socket) client = null
      try { releaseDecoder() } catch (_: Exception) {}
      if (connected) markLost("Camera 2 disconnected")
    }
  }

  /** One feed record, from either road (LAN socket or internet). */
  private fun handleRecord(type: Byte, payload: ByteArray) {
if (type == CameraFeedWire.HEADER) {
  val header = CameraFeedWire.parseHeader(payload) ?: return
  val (w, h, r) = header
  val sizeChanged = w != feedWidth || h != feedHeight
  val rotationChanged = r != feedRotation
  feedWidth = w
  feedHeight = h
  feedRotation = r
  if (rotationChanged && !sizeChanged && connected) {
    // Rotation is the view's fit, not the decoder's size:
    // releasing the decoder for a phone turn blacked
    // angle 2 until the next IDR for a picture that was
    // decoding fine. Refit only.
    notify { callbacks.onFeedConnected(feedWidth, feedHeight, feedRotation) }
  }
  if (sizeChanged) {
    decoderConfigured = false
    releaseDecoder()
    // The cached parameter sets describe the OLD size: kept,
    // configureDecoder rebuilt the decoder from them at the
    // new size before the sender's fresh SPS/PPS arrived,
    // and the real sets then queued into a decoder already
    // configured wrong. Wait for the fresh pair instead.
    sps = null
    pps = null
    // The view fits the picture from the connected report:
    // a size/rotation change mid-connection (encoder
    // fallback, phone turned) never re-fired it, so the
    // feed stayed fitted to the old picture.
    if (connected) notify { callbacks.onFeedConnected(feedWidth, feedHeight, feedRotation) }
  }
  return
}
if (type != CameraFeedWire.FRAME) return
if (payload.isEmpty()) return
// An older sender build sent Annex-B access units whole:
// split them here too, or its SPS/PPS read as type 0 and
// this phone never configured a decoder for it.
for (nal in CameraFeedWire.splitAnnexB(payload)) {
  handleFrame(nal)
  if (stopped) break
}
  }

  /** One bare NAL unit from the sender (see splitAnnexB in readLoop). */
  private fun handleFrame(payload: ByteArray) {
    val now = System.currentTimeMillis()
    val nalType = CameraFeedWire.nalType(payload)
    // Picture NALs feed the watchdog/silence clocks, like the
    // connected claim and the fps count: SPS/PPS/SEI spam from a
    // sender that stopped sending pictures kept a frozen feed
    // "connected" forever and held this socket against the
    // restarted Camera 2 behind it.
    if (nalType == 1 || nalType == 5) {
      if (lastFrameAt > 0) longestGapMs = maxOf(longestGapMs, now - lastFrameAt)
      lastFrameAt = now
    }
    bytesInWindow += payload.size
    // Picture NALs only: SPS/PPS/SEI counted too and the reported
    // fps read well over the feed's real rate.
    if (nalType == 1 || nalType == 5) framesInWindow++
    if (nalType == 7) sps = payload
    if (nalType == 8) pps = payload
    // Frames before any header (a foreign/broken sender): the
    // size is still 0x0, so claiming connected fitted the view
    // to nothing and configureDecoder retried a doomed 0x0
    // configure on every frame. Cache the parameter sets and
    // wait for the header that names the picture.
    if (feedWidth <= 0 || feedHeight <= 0) return
    if (!decoderConfigured) {
      if (!configureDecoder()) {
        // No parameter sets yet, or no Surface: hold the frame and wait.
        // (45A extracted this into handleFrame and left a `continue`
        // here — outside any loop, so the module did not compile.)
        return
      }
    }
    val queued = queueFrame(payload)
    if (queued && (nalType == 1 || nalType == 5)) lastQueuedAt = System.currentTimeMillis()
    if (!connected && queued && nalType == 5 && sps != null && pps != null) {
      // First DECODABLE picture after a loss (or the very first):
      // the feed is back. Claiming it on SPS/PPS/SEI alone switched
      // angle 2 to a black filter for a sender that never sent a
      // picture (and its parameter-set spam kept the watchdog fed).
      // A bare P-frame claimed it too: stale P-frames queued on the
      // sender across a reconnect, or frames resuming after a gap,
      // have no reference picture on this side — angle 2 switched
      // to black/artifacts while every state said connected, until
      // the next IDR (1 s) actually brought the picture. An IDR
      // that never reached the decoder claimed it too (no Surface
      // yet, configure refused, no input buffer, output side dead
      // on the same frame): every state said connected over a
      // black angle 2 while frames kept the watchdog fed. Only an
      // IDR actually queued claims it now.
      connected = true
      notify { callbacks.onFeedConnected(feedWidth, feedHeight, feedRotation) }
    }
    val nowMs = System.currentTimeMillis()
    if (nowMs - windowStart >= 2000) {
      val seconds = (nowMs - windowStart) / 1000.0
      notify {
        callbacks.onFeedStats(
          (framesInWindow / seconds).toInt(),
          ((bytesInWindow * 8) / seconds / 1000).toInt(),
          longestGapMs,
        )
      }
      framesInWindow = 0
      bytesInWindow = 0L
      longestGapMs = 0L
      windowStart = nowMs
    }
  }

  /** True only when the frame was actually queued into the decoder
   *  (and its output side survived the drain): the connected claim
   *  in handleFrame rides on this, not on the frame's arrival. */
  private fun queueFrame(nal: ByteArray) = synchronized(decoderLock) {
    val codec = decoder ?: return@synchronized false
    val nalType = CameraFeedWire.nalType(nal)
    // Cleared only once the IDR is actually queued below: an IDR
    // dropped for want of an input buffer must not open the gate
    // for the P-frames behind it.
    if (decoderNeedsKeyframe && nalType != 5) return@synchronized false
    try {
      val inIndex = codec.dequeueInputBuffer(10_000)
      if (inIndex < 0) return@synchronized false
      val buffer = codec.getInputBuffer(inIndex)
      if (buffer == null) {
        // Return the dequeued buffer or the decoder runs out of input
        // buffers and the second-angle feed freezes for good.
        try { codec.queueInputBuffer(inIndex, 0, 0, 0L, 0) } catch (_: Exception) {}
        return@synchronized false
      }
      buffer.clear()
      if (buffer.remaining() < nal.size + 4) {
        try { codec.queueInputBuffer(inIndex, 0, 0, 0L, 0) } catch (_: Exception) {}
        return@synchronized false
      }
      // Restore the Annex-B start code the wire stripped.
      buffer.put(byteArrayOf(0, 0, 0, 1))
      buffer.put(nal)
      val nowUs = System.nanoTime() / 1000
      val pts = maxOf(nowUs, lastPtsUs + 1000)
      lastPtsUs = pts
      codec.queueInputBuffer(inIndex, 0, nal.size + 4, pts, 0)
      if (nalType == 5) decoderNeedsKeyframe = false
      if (!drainOutput(codec)) {
        // Output-side death was swallowed inside drainOutput while
        // decoderConfigured stayed true: frames kept arriving (the
        // watchdog read health) over a frozen picture forever.
        decoderConfigured = false
        releaseDecoder()
        return@synchronized false
      }
      true
    } catch (_: Exception) {
      // A bad frame must not kill the feed: the next keyframe recovers it.
      try {
        decoderConfigured = false
        releaseDecoder()
      } catch (_: Exception) {
      }
      false
    }
  }

  /** False when the decoder's output side threw: the caller resets it. */
  private fun drainOutput(codec: MediaCodec): Boolean {
    val info = MediaCodec.BufferInfo()
    // Bounded: a codec answering format-changed (or handing back
    // buffers) forever spun here holding decoderLock, so stop()'s
    // releaseDecoder blocked behind it and the feed never tore down.
    var drained = 0
    while (drained++ < 64) {
      val outIndex = try {
        codec.dequeueOutputBuffer(info, 0)
      } catch (_: Exception) {
        return false
      }
      // A format change is not the end of the drain: returning here
      // left the rendered frame behind it unshown until the next
      // input frame — and forever if the sender then paused.
      if (outIndex == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) continue
      if (outIndex < 0) return true
      try {
        codec.releaseOutputBuffer(outIndex, true)
      } catch (_: Exception) {
        return false
      }
    }
    return true
  }

  companion object {
    /** Quiet bind retries before a busy port is reported (8 × 400 ms ≈ 3 s). */
    private const val BIND_ATTEMPTS = 8
    private const val BIND_RETRY_MS = 400L
  }
}
