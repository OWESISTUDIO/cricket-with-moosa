package expo.modules.livestudio

import java.io.DataOutputStream
import java.io.IOException
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.security.MessageDigest
import java.security.SecureRandom
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec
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
  /** Authentication handshake on the LAN road (issue 12), before any header/frame. */
  const val AUTH: Byte = 'A'.code.toByte()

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

  /* -----------------------------------------------------------------------------------------
   * LAN authentication (issue 12). The feed port used to accept any sender on the
   * WiFi/hotspot: a stranger could inject a fake picture or hold the one sender
   * slot so the real Camera 2 never connected. Now Camera 1 challenges with a
   * fresh nonce and Camera 2 answers HMAC-SHA256 under the join-secret-derived
   * key (feedAuthKey in protocol.ts — the same secret that locks the WebRTC
   * signalling). The key itself never crosses the LAN, and a captured proof
   * cannot be replayed against the next connection's nonce.
   * --------------------------------------------------------------------------------------- */

  private fun hex(bytes: ByteArray): String =
    bytes.joinToString("") { "%02x".format(it.toInt() and 0xFF) }

  private fun unhex(text: String): ByteArray? {
    if (text.length % 2 != 0 || text.isEmpty()) return null
    val out = ByteArray(text.length / 2)
    for (i in out.indices) {
      val hi = Character.digit(text[2 * i], 16)
      val lo = Character.digit(text[2 * i + 1], 16)
      if (hi < 0 || lo < 0) return null
      out[i] = ((hi shl 4) or lo).toByte()
    }
    return out
  }

  /** The 32-byte feed key from its hex form, or null when absent/malformed (fail closed). */
  fun authKeyBytes(authKeyHex: String): ByteArray? =
    unhex(authKeyHex.trim().lowercase())?.takeIf { it.size == 32 }

  /** A fresh challenge for one connection: JSON {v:1, nonce} plus the nonce itself. */
  fun authChallenge(): Pair<ByteArray, ByteArray> {
    val nonce = ByteArray(32)
    SecureRandom().nextBytes(nonce)
    val json = JSONObject().apply {
      put("v", 1)
      put("nonce", hex(nonce))
    }.toString().toByteArray(Charsets.UTF_8)
    return Pair(json, nonce)
  }

  /** The nonce Camera 1 challenged with, or null when the record is not a challenge. */
  fun parseAuthChallenge(payload: ByteArray): ByteArray? {
    return try {
      val j = JSONObject(String(payload, Charsets.UTF_8))
      if (j.optInt("v", 0) != 1) return null
      unhex(j.optString("nonce", "").lowercase())?.takeIf { it.size == 32 }
    } catch (_: Exception) {
      null
    }
  }

  private fun proofBytes(key: ByteArray, nonce: ByteArray): ByteArray {
    val mac = Mac.getInstance("HmacSHA256")
    mac.init(SecretKeySpec(key, "HmacSHA256"))
    mac.update("cricketwithmoosa:feed-auth-proof:v1:".toByteArray(Charsets.UTF_8))
    return mac.doFinal(nonce)
  }

  /** Camera 2's answer: JSON {v:1, proof}, or null when this phone holds no key. */
  fun authProof(authKeyHex: String, nonce: ByteArray): ByteArray? {
    val key = authKeyBytes(authKeyHex) ?: return null
    return JSONObject().apply {
      put("v", 1)
      put("proof", hex(proofBytes(key, nonce)))
    }.toString().toByteArray(Charsets.UTF_8)
  }

  /**
   * Reads the one handshake record with a TOTAL deadline and a small size
   * cap. A plain soTimeout is per-read: a trickling stranger (a byte every
   * 2.9 s) held the accept loop — and the real Camera 2 — indefinitely.
   * Exact reads only, so the stream resumes cleanly for the next reader.
   * Null on timeout, oversize, or a broken stream.
   */
  fun readAuthRecord(socket: java.net.Socket, timeoutMs: Long = 3000): Pair<Byte, ByteArray>? {
    val deadline = System.currentTimeMillis() + timeoutMs
    val input = socket.getInputStream()
    fun readExact(count: Int): ByteArray? {
      val buf = ByteArray(count)
      var filled = 0
      while (filled < count) {
        val remaining = deadline - System.currentTimeMillis()
        if (remaining <= 0) return null
        socket.soTimeout = remaining.toInt().coerceAtLeast(1)
        val n = try {
          input.read(buf, filled, count - filled)
        } catch (_: Exception) {
          return null
        }
        if (n < 0) return null
        filled += n
      }
      return buf
    }
    val header = readExact(5) ?: return null
    val length = ((header[0].toInt() and 0xFF) shl 24) or
      ((header[1].toInt() and 0xFF) shl 16) or
      ((header[2].toInt() and 0xFF) shl 8) or
      (header[3].toInt() and 0xFF)
    // Challenge/proof JSON is ~100 bytes; anything bigger is not a handshake.
    if (length < 1 || length > 512) return null
    val payload = readExact(length - 1) ?: return null
    return Pair(header[4], payload)
  }

  /** True only when the answer proves the join secret for THIS connection's nonce. */
  fun verifyAuthProof(authKeyHex: String, nonce: ByteArray, payload: ByteArray): Boolean {
    val key = authKeyBytes(authKeyHex) ?: return false
    return try {
      val j = JSONObject(String(payload, Charsets.UTF_8))
      if (j.optInt("v", 0) != 1) return false
      val given = unhex(j.optString("proof", "").lowercase()) ?: return false
      MessageDigest.isEqual(proofBytes(key, nonce), given)
    } catch (_: Exception) {
      false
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
