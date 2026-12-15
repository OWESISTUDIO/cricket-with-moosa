package expo.modules.livestudio

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Color
import android.graphics.Matrix
import android.util.Base64
import java.io.File
import java.io.FileOutputStream
import java.io.InputStream
import java.util.ArrayDeque
import kotlin.math.sqrt

/**
 * Logo background removal, the native half of src/team/logoBg.ts (FAISAL,
 * 2026-12-09: "Koi bhi bg ho nikal de app"). The same algorithm and the same
 * numbers as the TypeScript core — tolerance 36, feather to 1.5×, the 45%
 * border share, the 512px working cap — so a logo cleaned here comes out the
 * same as one cleaned on web. Returns the file:// URI of a cleaned PNG in
 * the cache dir, or null when there is nothing to clean, the background is
 * not one solid colour, or the image cannot be read. The caller moves the
 * file into the team's (or ad's) own folder; the cache copy is throwaway.
 */
object LogoBg {
  private const val TOLERANCE = 36.0
  private const val FEATHER = 1.5
  private const val MIN_BORDER_SHARE = 0.45
  private const val MAX_SIDE = 512

  fun removeBackground(uri: String, context: Context): String? {
    var decoded: Bitmap? = null
    var bitmap: Bitmap? = null
    var cleaned: Bitmap? = null
    var outFile: File? = null
    return try {
      decoded = decode(uri, context) ?: return null
      bitmap = if (decoded.config == Bitmap.Config.ARGB_8888) decoded else decoded.copy(Bitmap.Config.ARGB_8888, true)
      val source = bitmap ?: return null
      val w = source.width
      val h = source.height
      if (w < 3 || h < 3) return null
      val pixels = IntArray(w * h)
      source.getPixels(pixels, 0, w, 0, 0, w, h)
      // 1. Detect: the border's most common colour, or nothing when no one
      // colour owns the border (a photo-like background).
      val bg = detectBackground(pixels, w, h) ?: return null
      // 2. Flood-fill from every border pixel through background-close
      // pixels, so only edge-connected background goes — a white patch
      // INSIDE the logo survives.
      val removed = BooleanArray(w * h)
      val stack = ArrayDeque<Int>()
      fun push(x: Int, y: Int) {
        val at = y * w + x
        if (removed[at]) return
        val px = pixels[at]
        val isBg = Color.alpha(px) < 128 || distance(Color.red(px), Color.green(px), Color.blue(px), bg) <= TOLERANCE
        if (!isBg) return
        removed[at] = true
        stack.addLast(at)
      }
      for (x in 0 until w) {
        push(x, 0)
        push(x, h - 1)
      }
      for (y in 0 until h) {
        push(0, y)
        push(w - 1, y)
      }
      while (stack.isNotEmpty()) {
        val at = stack.removeLast()
        val x = at % w
        val y = at / w
        if (x > 0) push(x - 1, y)
        if (x < w - 1) push(x + 1, y)
        if (y > 0) push(x, y - 1)
        if (y < h - 1) push(x, y + 1)
      }
      // 3. Feather: a kept pixel touching cleared background, close to the
      // background colour, goes semi-transparent instead of leaving a fringe.
      val outPixels = pixels.copyOf()
      val featherLimit = TOLERANCE * FEATHER
      for (y in 0 until h) {
        for (x in 0 until w) {
          val at = y * w + x
          val px = pixels[at]
          if (removed[at]) {
            outPixels[at] = Color.TRANSPARENT
            continue
          }
          val touches =
            (x > 0 && removed[at - 1]) ||
            (x < w - 1 && removed[at + 1]) ||
            (y > 0 && removed[at - w]) ||
            (y < h - 1 && removed[at + w])
          if (touches && distance(Color.red(px), Color.green(px), Color.blue(px), bg) <= featherLimit) {
            outPixels[at] = Color.argb(minOf(Color.alpha(px), 140), Color.red(px), Color.green(px), Color.blue(px))
          }
        }
      }
      val cleanedBitmap = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
      cleaned = cleanedBitmap
      cleanedBitmap.setPixels(outPixels, 0, w, 0, 0, w, h)
      // nanoTime too: two cleans in the same millisecond shared one
      // cache name and overwrote each other's PNG before the caller
      // moved it into the team's folder.
      val out = File(context.cacheDir, "logo-clean-${System.currentTimeMillis()}-${System.nanoTime()}.png")
      outFile = out
      val written = FileOutputStream(out).use { stream -> cleanedBitmap.compress(Bitmap.CompressFormat.PNG, 100, stream) }
      if (!written) {
        // A failed compress left a truncated PNG in the cache on
        // every attempt, and the caller was handed null over it.
        try { out.delete() } catch (_: Exception) {}
        outFile = null
        return null
      }
      outFile = null
      "file://${out.absolutePath}"
    } catch (_: Exception) {
      try { outFile?.delete() } catch (_: Exception) {}
      null
    } finally {
      // None of these bitmaps outlives the call: the copy's source,
      // the working bitmap on every early return, and the cleaned
      // bitmap after compress all sat in native memory until GC.
      try { cleaned?.recycle() } catch (_: Exception) {}
      try { if (bitmap !== decoded) bitmap?.recycle() } catch (_: Exception) {}
      try { decoded?.recycle() } catch (_: Exception) {}
    }
  }

  /** A colour distance that reads the way eyes do: green counts most, blue least. */
  private fun distance(r: Int, g: Int, b: Int, bg: IntArray): Double {
    val dr = (r - bg[0]).toDouble()
    val dg = (g - bg[1]).toDouble()
    val db = (b - bg[2]).toDouble()
    return sqrt(0.3 * dr * dr + 0.59 * dg * dg + 0.11 * db * db)
  }

  private fun detectBackground(pixels: IntArray, w: Int, h: Int): IntArray? {
    // key -> [count, rSum, gSum, bSum]; 4 bits a channel, so near-identical
    // shades land in one bucket and a photo's colours scatter.
    val buckets = HashMap<Int, IntArray>()
    var sampled = 0
    fun take(at: Int) {
      val px = pixels[at]
      if (Color.alpha(px) < 128) return
      val key = ((Color.red(px) shr 4) shl 8) or ((Color.green(px) shr 4) shl 4) or (Color.blue(px) shr 4)
      val slot = buckets.getOrPut(key) { intArrayOf(0, 0, 0, 0) }
      slot[0] += 1
      slot[1] += Color.red(px)
      slot[2] += Color.green(px)
      slot[3] += Color.blue(px)
      sampled += 1
    }
    for (x in 0 until w) {
      take(x)
      take((h - 1) * w + x)
    }
    for (y in 1 until h - 1) {
      take(y * w)
      take(y * w + w - 1)
    }
    if (sampled == 0) return null
    val best = buckets.values.maxByOrNull { it[0] } ?: return null
    if (best[0].toDouble() / sampled < MIN_BORDER_SHARE) return null
    return intArrayOf(best[1] / best[0], best[2] / best[0], best[3] / best[0])
  }

  /** Decodes the image at most 512px on its longest side, from a file://,
   * content:// or data:image/ URI. */
  private fun decode(uri: String, context: Context): Bitmap? {
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    decodeWith(uri, context) { stream -> BitmapFactory.decodeStream(stream, null, bounds) }
    if (bounds.outWidth < 1 || bounds.outHeight < 1) return null
    var sample = 1
    while (maxOf(bounds.outWidth, bounds.outHeight) / sample > MAX_SIDE) sample *= 2
    val opts = BitmapFactory.Options().apply {
      inSampleSize = sample
      inPreferredConfig = Bitmap.Config.ARGB_8888
    }
    val decoded = decodeWith(uri, context) { stream -> BitmapFactory.decodeStream(stream, null, opts) }
    // A decoder ignoring inSampleSize handed back the full-size
    // bitmap and the pixel arrays below OOMed (an Error, uncaught).
    if (decoded != null && maxOf(decoded.width, decoded.height) > MAX_SIDE * 2) {
      try { decoded.recycle() } catch (_: Exception) {}
      return null
    }
    if (decoded == null) return null
    // EXIF orientation: BitmapFactory ignores it, so a camera JPEG
    // logo cleaned sideways while the app showed the original
    // upright — the cleaned PNG then replaced it turned.
    val orientation = try {
      decodeWith(uri, context) { stream ->
        android.media.ExifInterface(stream).getAttributeInt(
          android.media.ExifInterface.TAG_ORIENTATION, android.media.ExifInterface.ORIENTATION_NORMAL)
      } ?: android.media.ExifInterface.ORIENTATION_NORMAL
    } catch (_: Exception) { android.media.ExifInterface.ORIENTATION_NORMAL }
    val matrix = Matrix()
    when (orientation) {
      android.media.ExifInterface.ORIENTATION_FLIP_HORIZONTAL -> matrix.postScale(-1f, 1f)
      android.media.ExifInterface.ORIENTATION_ROTATE_180 -> matrix.postRotate(180f)
      android.media.ExifInterface.ORIENTATION_FLIP_VERTICAL -> matrix.postScale(1f, -1f)
      android.media.ExifInterface.ORIENTATION_TRANSPOSE -> { matrix.postRotate(90f); matrix.postScale(-1f, 1f) }
      android.media.ExifInterface.ORIENTATION_ROTATE_90 -> matrix.postRotate(90f)
      android.media.ExifInterface.ORIENTATION_TRANSVERSE -> { matrix.postRotate(270f); matrix.postScale(-1f, 1f) }
      android.media.ExifInterface.ORIENTATION_ROTATE_270 -> matrix.postRotate(270f)
      else -> return decoded
    }
    return try {
      val turned = Bitmap.createBitmap(decoded, 0, 0, decoded.width, decoded.height, matrix, true)
      if (turned !== decoded) try { decoded.recycle() } catch (_: Exception) {}
      turned
    } catch (_: Exception) {
      decoded
    }
  }

  private fun <T> decodeWith(uri: String, context: Context, read: (InputStream) -> T?): T? {
    val stream = when {
      uri.startsWith("file://") -> {
        // Uri.path decodes %20 etc.: the raw remainder kept the
        // escapes and a logo in a folder with a space never opened.
        val path = android.net.Uri.parse(uri).path
        val file = if (path.isNullOrEmpty()) null else File(path)
        if (file == null || !file.exists()) null else file.inputStream()
      }
      uri.startsWith("content://") -> context.contentResolver.openInputStream(android.net.Uri.parse(uri))
      uri.startsWith("data:image/") -> {
        val base64 = uri.substringAfter(",", "")
        // Bounded before decoding: an unbounded data URI allocated
        // its whole payload at once and an OOM there is an Error the
        // caller's catch (Exception) cannot turn into a null.
        if (base64.isEmpty() || base64.length > 24 * 1024 * 1024) null
        else Base64.decode(base64, Base64.DEFAULT).inputStream()
      }
      else -> null
    } ?: return null
    // Close guarded apart from the read: .use let a close throw replace
    // the decoded bitmap, and removeBackground's catch then returned
    // null — the logo kept its background over a stream already read.
    // (The output stream in removeBackground keeps .use: a close/flush
    // failure there can mean a truncated PNG, so null is the safe side.)
    try {
      return read(stream)
    } finally {
      try { stream.close() } catch (_: Exception) {}
    }
  }
}
