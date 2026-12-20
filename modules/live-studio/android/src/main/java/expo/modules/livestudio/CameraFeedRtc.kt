package expo.modules.livestudio

import android.content.Context
import java.nio.ByteBuffer
import java.util.concurrent.atomic.AtomicBoolean
import org.json.JSONObject
import org.webrtc.DataChannel
import org.webrtc.IceCandidate
import org.webrtc.MediaConstraints
import org.webrtc.PeerConnection
import org.webrtc.PeerConnectionFactory
import org.webrtc.SdpObserver
import org.webrtc.SessionDescription

/**
 * Camera 2 over the internet (FAISAL, 2026-12-15: same WiFi AND
 * different internet must both work). The LAN socket stays the first
 * choice on one network; this is the second road — a WebRTC data
 * channel carrying the very same feed records (header + H.264 NALs),
 * so the sender's encoder and the receiver's decoder never change.
 * Signalling (SDP/ICE) rides the app's MQTT channel, locked with the
 * join secret; the video flows phone to phone, direct when the
 * networks allow and through a free TURN relay when NAT blocks the
 * direct road. No server of ours, nothing to pay for.
 *
 * Every entry point is Throwable-guarded: a WebRTC native failure
 * must report "failed", never take the app down with it (the Camera 2
 * click crash, 2026-12-15).
 */
class CameraFeedRtc(
  private val context: Context,
  private val offerer: Boolean,
  private val onSignal: (String) -> Unit,
  private val onRecord: (ByteArray) -> Unit,
  private val onState: (String, String?) -> Unit,
) {
  @Volatile private var pc: PeerConnection? = null
  @Volatile private var channel: DataChannel? = null
  @Volatile private var closed = false
  @Volatile var open = false
    private set
  private val started = AtomicBoolean(false)
  /** Serialises every native PeerConnection/DataChannel touch:
   *  signalling arrives on the UI/prop thread, records leave on the
   *  send thread and close can come from either — concurrent
   *  setRemoteDescription vs dispose is a native crash shape, and
   *  no Throwable guard catches a native abort. Callbacks may
   *  re-enter (Java monitors are reentrant). */
  private val nativeLock = Object()
  private var remoteSet = false
  private val pendingIce = ArrayList<IceCandidate>()
  private var session = ""
  /** Issue 36: bumped whenever a fresh offer replaces the peer (and on
   * close). Every native callback captures the generation it was
   * created for; a retired peer/channel reporting closed/disconnected
   * — or delivering late records — must not kill or corrupt the new
   * session that replaced it. */
  @Volatile private var peerGeneration = 0
  private var sendSeq = 0
  // Reassembly of chunked records (see sendRecord).
  private var rxSeq = -1
  private var rxParts: Array<ByteArray?> = emptyArray()
  private var rxGot = 0

  init {
    session = if (offerer) System.currentTimeMillis().toString(36) else ""
    pc = createPeer(peerGeneration)
    if (pc == null) try { onState("failed", "Camera 2 internet link could not start on this phone") } catch (_: Throwable) {}
  }

  private fun createPeer(generation: Int): PeerConnection? = try {
    ensureFactory(context)
    val config = PeerConnection.RTCConfiguration(iceServers()).apply {
      sdpSemantics = PeerConnection.SdpSemantics.UNIFIED_PLAN
      continualGatheringPolicy = PeerConnection.ContinualGatheringPolicy.GATHER_CONTINUALLY
    }
    factory?.createPeerConnection(config, peerObserver(generation))
  } catch (_: Throwable) {
    null
  }

  private fun isCurrent(generation: Int): Boolean = !closed && generation == peerGeneration

  /** Offerer: create the channel and send the offer. Answerer: wait for it. */
  fun start() = synchronized(nativeLock) { startLocked() }

  private fun startLocked() {
    if (closed || !started.compareAndSet(false, true)) return
    val peer = pc ?: return
    if (!offerer) return
    try {
      val init = DataChannel.Init().apply {
        ordered = false
        maxRetransmits = 0
      }
      val dc = peer.createDataChannel("cam2", init)
      if (dc != null) attach(dc, peerGeneration)
      val generation = peerGeneration
      peer.createOffer(sdpObserver(generation) { desc ->
        if (!isCurrent(generation) || pc !== peer) return@sdpObserver
        try {
          peer.setLocalDescription(sdpObserver(generation) {}, desc)
          signal(JSONObject().put("kind", "offer").put("session", session).put("sdp", desc.description))
        } catch (_: Throwable) {
        }
      }, MediaConstraints())
    } catch (_: Throwable) {
      try { onState("failed", "Camera 2 internet link could not start on this phone") } catch (_: Throwable) {}
    }
  }

  /** A signalling message from the other phone (JSON, via MQTT). */
  fun setSignal(json: String) = synchronized(nativeLock) { setSignalLocked(json) }

  private fun setSignalLocked(json: String) {
    if (closed) return
    try {
      val o = JSONObject(json)
      when (o.optString("kind")) {
        "offer" -> {
          if (offerer) return
          val incoming = o.optString("session")
          if (incoming.isEmpty()) return
          if (session.isNotEmpty() && session != incoming) {
            // Camera 2 retried with a fresh session (its loop closes
            // and re-offers after a failure): reset this answerer
            // onto a new peer connection instead of rejecting the
            // retry forever.
            val oldChannel = channel
            val oldPeer = pc
            channel = null
            open = false
            // Retire the old peer's callbacks before disposing it:
            // its closed/disconnected reports land async and used to
            // mark the NEW session lost (issue 36).
            val generation = ++peerGeneration
            pc = createPeer(generation)
            // Dispose off this lock (see close()): native callbacks
            // take nativeLock, so disposing under it can deadlock.
            Thread {
              try { oldChannel?.close() } catch (_: Throwable) {}
              try { oldPeer?.close() } catch (_: Throwable) {}
              try { oldPeer?.dispose() } catch (_: Throwable) {}
            }.apply { isDaemon = true }.start()
            remoteSet = false
            synchronized(pendingIce) { pendingIce.clear() }
            synchronized(this) { rxSeq = -1; rxParts = emptyArray(); rxGot = 0 }
          }
          session = incoming
          val peer = pc ?: return
          val generation = peerGeneration
          val desc = SessionDescription(SessionDescription.Type.OFFER, o.optString("sdp"))
          peer.setRemoteDescription(sdpObserver(generation) {
            if (!isCurrent(generation) || pc !== peer) return@sdpObserver
            remoteSet = true
            flushIce()
            try {
              peer.createAnswer(sdpObserver(generation) { answer ->
                if (!isCurrent(generation) || pc !== peer) return@sdpObserver
                try {
                  peer.setLocalDescription(sdpObserver(generation) {}, answer)
                  signal(JSONObject().put("kind", "answer").put("session", session).put("sdp", answer.description))
                } catch (_: Throwable) {
                }
              }, MediaConstraints())
            } catch (_: Throwable) {
            }
          }, desc)
        }
        "answer" -> {
          if (!offerer || o.optString("session") != session) return
          val peer = pc ?: return
          val generation = peerGeneration
          val desc = SessionDescription(SessionDescription.Type.ANSWER, o.optString("sdp"))
          peer.setRemoteDescription(sdpObserver(generation) {
            if (!isCurrent(generation) || pc !== peer) return@sdpObserver
            remoteSet = true
            flushIce()
          }, desc)
        }
        "ice" -> {
          if (session.isNotEmpty() && o.optString("session") != session) return
          val c = o.optJSONObject("candidate") ?: return
          val candidate = IceCandidate(
            c.optString("sdpMid"),
            c.optInt("sdpMLineIndex", 0),
            c.optString("candidate"),
          )
          if (remoteSet) {
            try { pc?.addIceCandidate(candidate) } catch (_: Throwable) {}
          } else {
            synchronized(pendingIce) { if (pendingIce.size < 64) pendingIce.add(candidate) }
          }
        }
      }
    } catch (_: Throwable) {
      // A malformed signal is ignored, never fatal.
    }
  }

  private fun flushIce() {
    val peer = pc ?: return
    val queued = synchronized(pendingIce) {
      val copy = ArrayList(pendingIce)
      pendingIce.clear()
      copy
    }
    for (candidate in queued) {
      try { peer.addIceCandidate(candidate) } catch (_: Throwable) {}
    }
  }

  private fun signal(o: JSONObject) {
    try { onSignal(o.toString()) } catch (_: Throwable) {}
  }

  private fun attach(dc: DataChannel, generation: Int) = synchronized(nativeLock) { attachLocked(dc, generation) }

  private fun attachLocked(dc: DataChannel, generation: Int) {
    if (!isCurrent(generation)) {
      // A retired peer's channel arriving late: never install it over
      // the new session's channel (issue 36).
      try { dc.close() } catch (_: Throwable) {}
      return
    }
    channel = dc
    try {
      dc.registerObserver(object : DataChannel.Observer {
        override fun onBufferedAmountChange(previousAmount: Long) {}
        override fun onStateChange() {
          // Only the CURRENT channel may move open/state: the old
          // channel's async CLOSED set open=false and reported the
          // new session closed (issue 36).
          if (channel !== dc || !isCurrent(generation)) return
          try {
            val state = dc.state()
            open = state == DataChannel.State.OPEN
            if (open) onState("open", null)
            else if (state == DataChannel.State.CLOSED) onState("closed", null)
          } catch (_: Throwable) {
          }
        }
        override fun onMessage(buffer: DataChannel.Buffer) {
          if (channel !== dc || !isCurrent(generation)) return
          try {
            val data = buffer.data
            val bytes = ByteArray(data.remaining())
            data.get(bytes)
            receiveChunk(bytes)
          } catch (_: Throwable) {
          }
        }
      })
    } catch (_: Throwable) {
    }
  }

  /**
   * One feed record (the LAN wire bytes) over the channel, chunked:
   * a keyframe record can be hundreds of KB, and one giant SCTP
   * message stalls everything behind it. Chunk header:
   * [seq int][index short][count short]. Unreliable/unordered by
   * design — a lost chunk drops its record, the next keyframe (1 s)
   * recovers the picture, exactly like the LAN queue shedding.
   */
  fun sendRecord(record: ByteArray): Boolean {
    // Snapshot under the lock, send outside it: a keyframe is hundreds
    // of KB in 16 KB chunks, and holding nativeLock through the whole
    // send blocked signalling/close behind it — a tap-time ANR/crash
    // shape on a weak phone (FAISAL, 2026-12-18).
    val dc: DataChannel
    val seq: Int
    synchronized(nativeLock) {
      dc = channel ?: return false
      if (!open || closed) return false
      seq = ++sendSeq
    }
    return try {
      val count = maxOf(1, (record.size + CHUNK - 1) / CHUNK)
      for (i in 0 until count) {
        val from = i * CHUNK
        val len = minOf(CHUNK, record.size - from)
        val chunk = ByteArray(8 + len)
        chunk[0] = (seq ushr 24).toByte(); chunk[1] = (seq ushr 16).toByte()
        chunk[2] = (seq ushr 8).toByte(); chunk[3] = seq.toByte()
        chunk[4] = (i ushr 8).toByte(); chunk[5] = i.toByte()
        chunk[6] = (count ushr 8).toByte(); chunk[7] = count.toByte()
        System.arraycopy(record, from, chunk, 8, len)
        val sent = dc.send(DataChannel.Buffer(ByteBuffer.wrap(chunk), true))
        if (!sent) return false
      }
      true
    } catch (_: Throwable) {
      false
    }
  }

  private fun receiveChunk(bytes: ByteArray) {
    if (bytes.size < 8) return
    val seq = ((bytes[0].toInt() and 0xFF) shl 24) or ((bytes[1].toInt() and 0xFF) shl 16) or
      ((bytes[2].toInt() and 0xFF) shl 8) or (bytes[3].toInt() and 0xFF)
    val index = ((bytes[4].toInt() and 0xFF) shl 8) or (bytes[5].toInt() and 0xFF)
    val count = ((bytes[6].toInt() and 0xFF) shl 8) or (bytes[7].toInt() and 0xFF)
    if (count < 1 || count > 1024 || index >= count) return
    synchronized(this) {
      if (seq != rxSeq) {
        if (seq < rxSeq) return // a late chunk of a record already given up on
        rxSeq = seq
        rxParts = arrayOfNulls(count)
        rxGot = 0
      }
      if (rxParts.size != count) return
      if (rxParts[index] == null) {
        rxParts[index] = bytes.copyOfRange(8, bytes.size)
        rxGot++
      }
      if (rxGot < count) return
      var total = 0
      for (part in rxParts) total += part?.size ?: 0
      val record = ByteArray(total)
      var at = 0
      for (part in rxParts) {
        if (part != null) {
          System.arraycopy(part, 0, record, at, part.size)
          at += part.size
        }
      }
      rxParts = emptyArray()
      rxGot = 0
      try { onRecord(record) } catch (_: Throwable) {}
    }
  }

  fun bufferedAmount(): Long = synchronized(nativeLock) {
    try { channel?.bufferedAmount() ?: 0L } catch (_: Throwable) { 0L }
  }

  fun close() {
    // Capture under the lock, dispose outside it: dispose can wait on
    // native callback threads, and those callbacks (onDataChannel ->
    // attach) take nativeLock — disposing under the lock deadlocked
    // the two and the app died on the tap (FAISAL, 2026-12-18).
    val dc: DataChannel?
    val peer: PeerConnection?
    synchronized(nativeLock) {
      closed = true
      peerGeneration++
      open = false
      dc = channel
      channel = null
      peer = pc
      pc = null
    }
    try { dc?.unregisterObserver() } catch (_: Throwable) {}
    try { dc?.close() } catch (_: Throwable) {}
    try { peer?.close() } catch (_: Throwable) {}
    try { peer?.dispose() } catch (_: Throwable) {}
  }

  private fun sdpObserver(generation: Int, onSuccess: (SessionDescription) -> Unit): SdpObserver = object : SdpObserver {
    override fun onCreateSuccess(desc: SessionDescription?) {
      if (desc != null && isCurrent(generation)) try { onSuccess(desc) } catch (_: Throwable) {}
    }
    override fun onSetSuccess() {}
    override fun onCreateFailure(error: String?) {
      if (isCurrent(generation)) try { onState("failed", "Camera 2 internet link could not start on this phone") } catch (_: Throwable) {}
    }
    override fun onSetFailure(error: String?) {}
  }

  private fun peerObserver(generation: Int) = object : PeerConnection.Observer {
    override fun onSignalingChange(state: PeerConnection.SignalingState?) {}
    override fun onIceConnectionChange(state: PeerConnection.IceConnectionState?) {
      if (!isCurrent(generation)) return
      try {
        when (state) {
          PeerConnection.IceConnectionState.CONNECTED,
          PeerConnection.IceConnectionState.COMPLETED -> onState("connected", null)
          PeerConnection.IceConnectionState.DISCONNECTED -> onState("disconnected", null)
          PeerConnection.IceConnectionState.FAILED -> onState("failed", "Camera 2 internet link failed — check both phones' internet and try again")
          PeerConnection.IceConnectionState.CLOSED -> onState("closed", null)
          else -> {}
        }
      } catch (_: Throwable) {
      }
    }
    override fun onIceConnectionReceivingChange(receiving: Boolean) {}
    override fun onIceGatheringChange(state: PeerConnection.IceGatheringState?) {}
    override fun onIceCandidate(candidate: IceCandidate?) {
      if (candidate == null || !isCurrent(generation)) return
      try {
        signal(
          JSONObject().put("kind", "ice").put("session", session).put(
            "candidate",
            JSONObject()
              .put("sdpMid", candidate.sdpMid)
              .put("sdpMLineIndex", candidate.sdpMLineIndex)
              .put("candidate", candidate.sdp),
          ),
        )
      } catch (_: Throwable) {
      }
    }
    override fun onIceCandidatesRemoved(candidates: Array<out IceCandidate>?) {}
    override fun onAddStream(stream: org.webrtc.MediaStream?) {}
    override fun onRemoveStream(stream: org.webrtc.MediaStream?) {}
    override fun onDataChannel(dc: DataChannel?) {
      if (dc != null) attach(dc, generation)
    }
    override fun onRenegotiationNeeded() {}
    override fun onAddTrack(receiver: org.webrtc.RtpReceiver?, streams: Array<out org.webrtc.MediaStream>?) {}
  }

  companion object {
    private const val CHUNK = 16 * 1024
    @Volatile private var factory: PeerConnectionFactory? = null
    private val factoryLock = Object()

    private fun ensureFactory(context: Context) {
      if (factory != null) return
      synchronized(factoryLock) {
        if (factory != null) return
        PeerConnectionFactory.initialize(
          PeerConnectionFactory.InitializationOptions.builder(context.applicationContext)
            .createInitializationOptions(),
        )
        factory = PeerConnectionFactory.builder().createPeerConnectionFactory()
      }
    }

    private fun iceServers(): List<PeerConnection.IceServer> = listOf(
      PeerConnection.IceServer.builder("stun:stun.l.google.com:19302").createIceServer(),
      PeerConnection.IceServer.builder("stun:stun.cloudflare.com:3478").createIceServer(),
      // Free TURN relay (Open Relay Project): the road for networks
      // whose NAT blocks a direct phone-to-phone path. Ports 80/443
      // pass most firewalls; the picture is DTLS-encrypted either way.
      PeerConnection.IceServer.builder("turn:openrelay.metered.ca:80")
        .setUsername("openrelayproject").setPassword("openrelayproject").createIceServer(),
      PeerConnection.IceServer.builder("turn:openrelay.metered.ca:443")
        .setUsername("openrelayproject").setPassword("openrelayproject").createIceServer(),
      PeerConnection.IceServer.builder("turn:openrelay.metered.ca:443?transport=tcp")
        .setUsername("openrelayproject").setPassword("openrelayproject").createIceServer(),
      PeerConnection.IceServer.builder("turns:openrelay.metered.ca:443?transport=tcp")
        .setUsername("openrelayproject").setPassword("openrelayproject").createIceServer(),
    )
  }
}
