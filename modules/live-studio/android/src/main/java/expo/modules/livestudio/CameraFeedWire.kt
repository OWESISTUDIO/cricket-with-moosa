package expo.modules.livestudio

import java.io.DataOutputStream
import java.io.IOException
import java.nio.ByteBuffer
import java.nio.ByteOrder
import org.json.JSONObject

/**
 * The second camera's feed, phone to phone over the local network (same WiFi, or one
 * phone's hotspot — see src/live/cameraAngles.ts for why the networks must match).
 *
 * Wire: a stream of records, each `[4-byte big-endian length][1-byte type][payload]`.
 * Type 'H' is a JSON header `{v:1, width, height, rotation}` — rotation is the degrees
 * clockwise to turn the picture upright (0/90/180/270). The sender sends it on connect
 * and again if anything about the picture changes. Type 'F' is one H.264 NAL unit
 * (Annex-B without start codes). SPS (type 7) and PPS (type 8) travel as 'F' records
 * before the first keyframe and before every keyframe after that, so the decoder can
 * start (or recover) at any keyframe. No audio travels: the stream's sound always
 * comes from the main phone's microphone.
 *
 * The link is TCP, not UDP: on a weak hotspot signal the sender slows down and drops
 * expendable frames instead of the picture freezing, and a dropped connection is
 * noticed at once (the stream falls back to Camera 1 by itself).
 */

/** Port the main phone listens on (same value as FEED_PORT in cameraAngles.ts). */
const val FEED_PORT = 19876

/** Longest a frame may wait in the sender's queue before it is dropped as stale. */
const val FEED_QUEUE_MAX_FRAMES = 90

object CameraFeedWire {
  const val HEADER: Byte = 'H'.code.toByte()
  const val FRAME: Byte = 'F'.code.toByte()

  fun writeRecord(out: DataOutputStream, type: Byte, payload: ByteArray) {
    out.writeInt(payload.size + 1)
    out.writeByte(type.toInt())
    out.write(payload)
  }

  /**
   * Stateful record reader for a socket with a read timeout. The old
   * one-shot read (readInt/readFully) lost its place when the timeout
   * fired mid-record — a large keyframe record fragmenting over a weak
   * hotspot, segments arriving more than the timeout apart — and the
   * receiver's timeout-retry then read the rest of that record as a new
   * length: stream desynced, picture dropped to a reconnect. Partial
   * header/payload bytes are retained here across timeouts, so a retry
   * resumes the same record. Throws IOException on end of stream or a
   * bad length; SocketTimeoutException propagates with state intact.
   */
  class RecordReader(private val input: java.io.InputStream) {
    private val header = ByteArray(5)
    private var headerFilled = 0
    private var payload: ByteArray? = null
    private var payloadFilled = 0

    @Throws(IOException::class)
    fun read(): Pair<Byte, ByteArray> {
      while (true) {
        val current = payload
        if (current == null) {
          val n = input.read(header, headerFilled, header.size - headerFilled)
          if (n < 0) throw java.io.EOFException("feed ended")
          headerFilled += n
          if (headerFilled < header.size) continue
          val length = ((header[0].toInt() and 0xFF) shl 24) or
            ((header[1].toInt() and 0xFF) shl 16) or
            ((header[2].toInt() and 0xFF) shl 8) or
            (header[3].toInt() and 0xFF)
          if (length < 1 || length > 8 * 1024 * 1024) throw IOException("bad feed record length $length")
          payload = ByteArray(length - 1)
          payloadFilled = 0
          if (length == 1) return finish()
        } else {
          val n = input.read(current, payloadFilled, current.size - payloadFilled)
          if (n < 0) throw java.io.EOFException("feed ended mid-record")
          payloadFilled += n
          if (payloadFilled >= current.size) return finish()
        }
      }
    }

    private fun finish(): Pair<Byte, ByteArray> {
      val record = Pair(header[4], payload ?: ByteArray(0))
      headerFilled = 0
      payload = null
      payloadFilled = 0
      return record
    }
  }

  fun headerJson(width: Int, height: Int, rotation: Int): ByteArray =
    JSONObject().apply {
      put("v", 1)
      put("width", width)
      put("height", height)
      put("rotation", rotation)
    }.toString().toByteArray(Charsets.UTF_8)

  /** The header the sender sent, or null when it is not one. */
  fun parseHeader(payload: ByteArray): Triple<Int, Int, Int>? {
    return try {
      val j = JSONObject(String(payload, Charsets.UTF_8))
      if (j.optInt("v", 0) != 1) return null
      val w = j.optInt("width", 0)
      val h = j.optInt("height", 0)
      val r = j.optInt("rotation", 0)
      // Bounded: an absurd size from a foreign/broken sender made
      // the receiver retry a doomed decoder configure on every
      // frame and ask GL for a giant texture buffer.
      // Area too: 8192x8192 passed the side bound and still made
      // the receiver retry a doomed giant decoder configure per
      // frame. The feed is 720p by design; 4K headroom is plenty.
      if (w <= 0 || h <= 0 || w > 4096 || h > 4096 || w.toLong() * h.toLong() > 4096L * 2160L ||
        (r != 0 && r != 90 && r != 180 && r != 270)) null else Triple(w, h, r)
    } catch (_: Exception) {
      null
    }
  }

  /**
   * Splits an Annex-B access unit into bare NAL units. Android's AVC
   * encoder output (and its csd-0/csd-1) is Annex-B: every NAL is
   * prefixed with a 00 00 01 / 00 00 00 01 start code, and one output
   * buffer can carry SPS+PPS+IDR together. Sent as-is, the receiver's
   * nalType read the start code's 0 — SPS/PPS were never cached, the
   * decoder never configured, keyframes read as expendable in the
   * sender queue, and Camera 2 stayed black while connected. A buffer
   * with no start code is already one bare NAL and passes through.
   */
  fun splitAnnexB(data: ByteArray): List<ByteArray> {
    val starts = ArrayList<Int>()
    var i = 0
    while (i + 2 < data.size) {
      if (data[i].toInt() == 0 && data[i + 1].toInt() == 0 && data[i + 2].toInt() == 1) {
        starts.add(i + 3)
        i += 3
      } else {
        i++
      }
    }
    if (starts.isEmpty()) return if (data.isEmpty()) emptyList() else listOf(data)
    val out = ArrayList<ByteArray>()
    for (n in starts.indices) {
      val from = starts[n]
      var to = if (n + 1 < starts.size) starts[n + 1] - 3 else data.size
      // A 4-byte start code leaves its extra zero at this NAL's tail.
      if (to > from && data[to - 1].toInt() == 0 && n + 1 < starts.size) to--
      if (to > from) out.add(data.copyOfRange(from, to))
    }
    return out
  }

  /** NAL unit type: the low 5 bits of the first byte. */
  fun nalType(nal: ByteArray): Int = if (nal.isEmpty()) -1 else nal[0].toInt() and 0x1F

  fun isParameterSet(nal: ByteArray): Boolean {
    val t = nalType(nal)
    return t == 7 || t == 8
  }

  fun isKeyFrame(nal: ByteArray): Boolean = nalType(nal) == 5

  fun intBytes(value: Int): ByteArray =
    ByteBuffer.allocate(4).order(ByteOrder.BIG_ENDIAN).putInt(value).array()
}
