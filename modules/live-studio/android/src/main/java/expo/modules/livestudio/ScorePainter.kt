package expo.modules.livestudio

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.DashPathEffect
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.Path
import android.graphics.PorterDuff
import android.graphics.RectF
import android.graphics.Shader
import android.graphics.Typeface
import org.json.JSONArray
import org.json.JSONObject
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.roundToInt
import kotlin.math.sin

/** A big moment to sweep across the picture; `t` is its progress 0..1. */
data class Celebration(val label: String, val colour: String, val sub: String, val accent: String, val t: Float)

/** The replay wipe: a full-screen band sweeping across (t 0→1), covering everything at the middle. */
data class Stinger(val label: String, val sub: String, val colour: String, val accent: String, val t: Float)

/**
 * One frame of the scoreboard's entrance / exit (FAISAL, 2026-12-15: the
 * scoreboard must animate in and out nicely, with its whoosh, instead of
 * popping). The app-drawn picture is faded and slid as a whole, or only
 * below [imageClipTop] when the board alone moves — the ticker and the
 * sponsor bug above that line stay put. [under] is the picture being
 * replaced (a graphic leaving as the board returns, the board leaving as
 * a graphic arrives), crossfaded beneath. When there is no picture the
 * painter's own bar takes [barAlpha] / [barDy] instead. [hideBar] keeps
 * the painter's bar off while the scoreboard is hidden and the capture
 * picture is missing, so the fallback never resurrects a hidden board.
 */
data class OverlayAnim(
  val imageAlpha: Float = 1f,
  val imageDy: Float = 0f,
  val imageClipTop: Float = 0f,
  val under: Bitmap? = null,
  val underAlpha: Float = 0f,
  val underDy: Float = 0f,
  val underClipTop: Float = 0f,
  val barAlpha: Float = 1f,
  val barDy: Float = 0f,
  val hideBar: Boolean = false,
)

/** One frame of the lane above the scoreboard: the milestone truck or the duck,
 * `main` the number on its side (the milestone, or "0"), `name` the batsman's. */
data class LaneFrame(val kind: String, val main: String, val name: String, val t: Float)

/**
 * Paints the broadcast scoreboard into a transparent bitmap the size of the stream (1280×720 when
 * the phone is held sideways, 720×1280 when upright) that RootEncoder lays over the camera
 * picture. The bitmap always matches the stream's shape, so the bar is never stretched; an upright
 * stream gets a compact two-row bar that fits its width. The data comes ready-made from the app's
 * score model (same texts, same colours). Mirrors src/camera/drawScore.ts for the wide layout.
 */
/**
 * Draws in W×H units (1280×720 or 720×1280) onto a bitmap k times larger, so a Full HD stream gets
 * a sharp scoreboard without redrawing the layout.
 */
class ScorePainter(val W: Int = 1280, val H: Int = 720, private val k: Float = 1f) {

  /** The scoreboard size factor (item 85): 1 = Normal. The bar this painter
   *  draws itself is scaled about the frame's bottom-centre, matching the
   *  app-drawn overlay's treatment of the same choice. */
  var barScale: Float = 1f
  companion object {
    private const val SLANT = 22f
  }

  private val tall = H > W

  val bitmap: Bitmap = Bitmap.createBitmap((W * k).toInt(), (H * k).toInt(), Bitmap.Config.ARGB_8888)
  private val canvas = Canvas(bitmap)
  private val paint = Paint(Paint.ANTI_ALIAS_FLAG)
  // Roboto Condensed ships with Android as "sans-serif-condensed": the TV-graphics face.
  private val heavy = Typeface.create("sans-serif-condensed", Typeface.BOLD)
  private val heavyItalic = Typeface.create("sans-serif-condensed", Typeface.BOLD_ITALIC)
  private val normal = Typeface.create("sans-serif-condensed", Typeface.NORMAL)

  private fun color(hex: String?, fallback: Int = Color.WHITE): Int =
    try {
      if (hex.isNullOrBlank() || hex == "transparent" || hex == "null") fallback else Color.parseColor(hex)
    } catch (_: IllegalArgumentException) {
      fallback
    }

  /**
   * The batting side's gallery-picked logo, decoded once per file and reused: paint() runs
   * every frame, so decoding the file there would stall the stream. Only a local file is
   * ever decoded — the score model only carries local logos, and anything remote (or a
   * content:// URI this process cannot read) simply yields null and the short name is
   * drawn instead. Nothing here ever fetches a URL.
   */
  private val logoCache = mutableMapOf<String, Bitmap?>()

  // The sides' logos as resolved by the view (which has the context this
  // painter lacks): a built-in `default:` logo, a content:// or data: gallery
  // logo — kinds logoBitmap() below cannot decode from the model's raw value.
  // Set at the top of every paint(); a side's resolved bitmap wins over the raw
  // path, and initials are drawn only when both come up empty.
  private var logoTeamBmp: Bitmap? = null
  private var logoOppBmp: Bitmap? = null

  /** A badge's bitmap: the view-resolved logo when there is one, else the model's local file. */
  private fun badgeBitmap(path: String?, resolved: Bitmap?): Bitmap? = resolved ?: logoBitmap(path)

  private fun logoBitmap(path: String?): Bitmap? {
    if (path.isNullOrBlank() || path.length > 4096) return null
    if (!logoCache.containsKey(path)) {
      logoCache[path] = try {
        // Uri.path decodes %20 etc.: a logo in a folder with a space
        // never opened here (the view's decode already handled it).
        val file = if (path.startsWith("file://")) {
          try { android.net.Uri.parse(path).path } catch (_: Exception) { null } ?: path.removePrefix("file://")
        } else path
        if (file.startsWith("http") || file.startsWith("content://") || file.startsWith("blob:") || file.startsWith("data:")) null
        else {
          // Bounded like every other logo decode in the view: a
          // full-size gallery file decoded here at native size
          // (a 6000x4000 logo is ~96 MB) and cached forever.
          val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
          BitmapFactory.decodeFile(file, bounds)
          if (bounds.outWidth <= 0 || bounds.outHeight <= 0) null
          else {
            var sample = 1
            while (maxOf(bounds.outWidth, bounds.outHeight) / (sample * 2) >= 512) sample *= 2
            val decoded = BitmapFactory.decodeFile(file, BitmapFactory.Options().apply { inSampleSize = sample })
            // A decoder ignoring inSampleSize cached full size forever.
            if (decoded != null && maxOf(decoded.width, decoded.height) > 2048) {
              try { decoded.recycle() } catch (_: Exception) {}
              null
            } else if (decoded == null) null else {
              // EXIF orientation (BitmapFactory ignores it): a camera
              // JPEG badge drew sideways in the painter's own bar.
              val orientation = try {
                android.media.ExifInterface(file).getAttributeInt(
                  android.media.ExifInterface.TAG_ORIENTATION, android.media.ExifInterface.ORIENTATION_NORMAL)
              } catch (_: Exception) { android.media.ExifInterface.ORIENTATION_NORMAL }
              val matrix = android.graphics.Matrix()
              when (orientation) {
                android.media.ExifInterface.ORIENTATION_FLIP_HORIZONTAL -> matrix.postScale(-1f, 1f)
                android.media.ExifInterface.ORIENTATION_ROTATE_180 -> matrix.postRotate(180f)
                android.media.ExifInterface.ORIENTATION_FLIP_VERTICAL -> matrix.postScale(1f, -1f)
                android.media.ExifInterface.ORIENTATION_TRANSPOSE -> { matrix.postRotate(90f); matrix.postScale(-1f, 1f) }
                android.media.ExifInterface.ORIENTATION_ROTATE_90 -> matrix.postRotate(90f)
                android.media.ExifInterface.ORIENTATION_TRANSVERSE -> { matrix.postRotate(270f); matrix.postScale(-1f, 1f) }
                android.media.ExifInterface.ORIENTATION_ROTATE_270 -> matrix.postRotate(270f)
                else -> null
              }
              if (orientation == android.media.ExifInterface.ORIENTATION_NORMAL ||
                orientation == android.media.ExifInterface.ORIENTATION_UNDEFINED) decoded
              else try {
                val turned = Bitmap.createBitmap(decoded, 0, 0, decoded.width, decoded.height, matrix, true)
                if (turned !== decoded) try { decoded.recycle() } catch (_: Exception) {}
                turned
              } catch (_: Exception) { decoded }
            }
          }
        }
      } catch (_: Exception) {
        null
      }
      // Capped: every distinct logo path a long match/tournament
      // showed stayed cached for the painter's life. Eldest goes
      // first (insertion order); the two badges on screen are the
      // most recent, and a dropped bitmap is GC-reclaimed, never
      // recycled under a draw that may still be uploading it.
      while (logoCache.size > 8) {
        val eldest = logoCache.keys.firstOrNull { it != path } ?: break
        logoCache.remove(eldest)
      }
    }
    return logoCache[path]
  }

  /** A logo in a white circle, centred on (cx, cy); a missing logo is the caller's problem. */
  private fun drawLogo(bitmap: Bitmap, cx: Float, cy: Float, r: Float) {
    fill(Color.WHITE)
    canvas.drawCircle(cx, cy, r, paint)
    canvas.save()
    canvas.clipPath(Path().apply { addCircle(cx, cy, r, Path.Direction.CW) })
    paint.reset()
    paint.isAntiAlias = true
    paint.isFilterBitmap = true
    canvas.drawBitmap(bitmap, null, RectF(cx - r, cy - r, cx + r, cy + r), paint)
    canvas.restore()
  }

  /** Near-black or white, whichever contrasts more (WCAG) — same rule as the app's readableOn. */
  private fun readableOn(c: Int): Int {
    fun lin(v: Int): Double {
      val s = v / 255.0
      return if (s <= 0.03928) s / 12.92 else Math.pow((s + 0.055) / 1.055, 2.4)
    }
    val l = 0.2126 * lin(Color.red(c)) + 0.7152 * lin(Color.green(c)) + 0.0722 * lin(Color.blue(c))
    val onWhite = 1.05 / (l + 0.05)
    val onBlack = (l + 0.05) / (0.0056 + 0.05)
    return if (onBlack >= onWhite) Color.parseColor("#111111") else Color.WHITE
  }

  private fun text(size: Float, face: Typeface, c: Int, align: Paint.Align = Paint.Align.LEFT) {
    paint.reset()
    paint.isAntiAlias = true
    paint.textSize = size
    paint.typeface = face
    paint.color = c
    paint.textAlign = align
  }

  private fun fill(c: Int) {
    paint.reset()
    paint.isAntiAlias = true
    paint.color = c
  }

  /**
   * Fit `s` into `maxWidth` by SHRINKING the current text size first
   * (FAISAL, 2026-12-13: long names must fit, not cut to "MOHAMMAD
   * AMIRU…"). Callers set the size for this text and draw it right
   * after, so scaling paint.textSize here fixes every layout at once.
   * Ellipsis only below a readable floor (38% of the size, min 7).
   * Mirrors fitText in drawScore.ts.
   */
  private fun fit(s: String, maxWidth: Float): String {
    // NaN maxWidth slipped every comparison and returned the whole
    // string; a huge string made the dropLast loop quadratic on the
    // repaint path — cap before measuring.
    if (!maxWidth.isFinite() || maxWidth <= 0f) return ""
    val s = if (s.length > 200) s.take(200) else s
    val w = paint.measureText(s)
    if (w <= maxWidth) return s
    val size = paint.textSize
    val floor = max(7f, size * 0.38f)
    val shrunk = max(floor, size * maxWidth / w)
    if (shrunk < size) {
      paint.textSize = shrunk
      if (paint.measureText(s) <= maxWidth) return s
    }
    var t = s
    while (t.length > 1 && paint.measureText("$t…") > maxWidth) t = t.dropLast(1)
    return "$t…"
  }

  /** Clears and redraws: the app's own picture of the scoreboard if given, else the native bar. */
  private val moments by lazy { MomentPainter(W.toFloat(), H.toFloat()) }

  /** How far through the bowler-change highlight this frame is (0..1), or -1 when the
   * bowler has not just changed. Set by the view, which watches the model's bowler. */
  private var bowlerT = -1f

  /** How far through the in-bar event flip this frame is (0..1), or -1 when no flip
   * is running. Set by the view, which starts the window when a new ball lands. */
  private var flipT = -1f

  fun paint(model: JSONObject?, celebration: Celebration?, image: Bitmap? = null, stinger: Stinger? = null, moment: MomentFrame? = null, connectionBreak: Boolean = false, bowlerT: Float = -1f, flipT: Float = -1f, lane: LaneFrame? = null, bug: Bitmap? = null, bugCorner: String = "tr", teamLogo: Bitmap? = null, opponentLogo: Bitmap? = null, anim: OverlayAnim? = null) {
    logoTeamBmp = teamLogo
    logoOppBmp = opponentLogo
    this.bowlerT = bowlerT
    this.flipT = flipT
    canvas.drawColor(Color.TRANSPARENT, PorterDuff.Mode.CLEAR)
    // Restored to this count in finally: a draw throw (malformed
    // model arrays) left the save unbalanced, repaint caught it and
    // reused this painter — every later frame saved/scaled again on
    // top, distorting the scoreboard for the rest of the session.
    val saveCount = canvas.saveCount
    canvas.save()
    try {
    canvas.scale(k, k)
    if (connectionBreak) {
      drawConnectionBreak()
      return
    }
    // The picture being replaced crossfades beneath the new one (board
    // returning as a graphic leaves, and the other way round).
    if (anim?.under != null && anim.underAlpha > 0.01f) {
      drawOverlayImage(anim.under, anim.underAlpha, anim.underDy, anim.underClipTop)
    }
    if (image != null) {
      drawOverlayImage(image, anim?.imageAlpha ?: 1f, anim?.imageDy ?: 0f, anim?.imageClipTop ?: 0f)
      // FAISAL, 2026-12-15: the 50-truck / duck lane rides ABOVE this same
      // app-drawn scoreboard. It used to drop the picture and draw the
      // painter's own bar instead — a second, differently-sized scoreboard
      // swapping in for the animation ("double scoreboard, broken"). One
      // bar only: the resting picture stays, the lane crosses over it.
      if (lane != null && model != null) {
        // The lane drives on THIS picture's board, at this size setting:
        // the app-drawn bar spans 1100 x fitScale centred, its bottom
        // 28 x fitScale above the frame's bottom, its height the layout's
        // natural height x fitScale (barGeometry in scoreboardSize.ts).
        // The old floor was the layout's raw natural top, unscaled — at
        // Bara the wheels sank into the board, at Chhota they floated
        // above it (FAISAL, 2026-12-15 screenshot).
        val layout = model.optString("layout")
        val bounds = barBounds(layout)
        val surf = LanePainter.surface(layout)
        val fitScale = if (tall) {
          min(barScale, (W - 32f) / (W - 40f))
        } else {
          min(barScale * 1100f / 1256f, 1224f / 1256f)
        }
        // The measured board box from the capture (model.boardBox, stream
        // units): the lane rides the board actually drawn in the picture.
        // The painter's natural bounds are a taller, full-width drawing —
        // using them floated the truck above the tall designs and parked
        // it beside the corner/stack/minimal/bug boards (2026-12-15
        // recheck of all 65 designs). Fractions mirror laneFractions in
        // scoreboardSize.ts, RN drop overrides included.
        val box = model.optJSONObject("boardBox")
        val bx = box?.optDouble("x")?.toFloat() ?: Float.NaN
        val by = box?.optDouble("y")?.toFloat() ?: Float.NaN
        val bw = box?.optDouble("w")?.toFloat() ?: 0f
        val bh = box?.optDouble("h")?.toFloat() ?: 0f
        if (bx.isFinite() && by.isFinite() && bw > 50f && bh > 20f) {
          val leftFrac = (surf[0] - bounds[0]) / max(1f, bounds[2] - bounds[0])
          val rightFrac = (surf[1] - bounds[0]) / max(1f, bounds[2] - bounds[0])
          val dropFrac = when (layout) {
            "tab" -> 0.45f
            "ribbon" -> 0.46f
            "lowerthird" -> 0.37f
            else -> surf[2] / max(1f, bounds[3] - bounds[1])
          }
          val unit = if (tall) (W / 720f) * min(1f, 1.1f / surf[3]) else fitScale
          LanePainter.draw(
            canvas, lane, layout,
            bx + leftFrac * bw,
            bx + rightFrac * bw,
            by + dropFrac * bh,
            unit,
          )
        } else if (tall) {
          LanePainter.draw(canvas, lane, layout, 20f, W - 20f, H - 190f, (W / 720f) * min(1f, 1.1f / surf[3]))
        } else {
          val barLeft = W / 2f - 550f * fitScale
          val barTop = H - 28f * fitScale - (bounds[3] - bounds[1]) * fitScale
          LanePainter.draw(
            canvas, lane, layout,
            barLeft + (surf[0] - 40f) / 1200f * 1100f * fitScale,
            barLeft + (surf[1] - 40f) / 1200f * 1100f * fitScale,
            barTop + surf[2] * fitScale,
            fitScale,
          )
        }
      }
      // FAISAL, 2026-12-14 evening: the FOUR/SIX/WICKET word is IN this
      // picture, standing in the score's own slot (the app re-captures
      // the bar with the word where the score was, holds it, then the
      // score returns). Nothing is measured onto the picture here —
      // that separate zone is exactly what landed SIX below the score,
      // overlapping the names, however carefully it was mapped.
    } else if (model != null) {
      // The scoreboard's entrance / exit on this painter's own bar: the
      // whole bar fades and slides as one layer (the lane and the bug
      // stay outside it). A hidden board is not drawn at all.
      val barHidden = anim?.hideBar == true
      val barLayer = if (anim != null && (anim.barAlpha < 0.999f || anim.barDy != 0f)) {
        canvas.save()
        canvas.translate(0f, anim.barDy)
        canvas.saveLayerAlpha(RectF(0f, 0f, W.toFloat(), H.toFloat()), (anim.barAlpha.coerceIn(0f, 1f) * 255).toInt())
      } else -1
      // The bar at the chosen size (item 85), fit-scaled about the
      // bottom-centre of the frame. This painter's widest design (Arrow,
      // tips at x=14 and x=1270) spans 1256 of the 1280 frame — far wider
      // than the app-drawn bar (max 1100) it replaces while a flip runs,
      // so the scoreboard visibly GREW and clipped its badges the moment
      // a FOUR landed, and Bara's raw 1.2 scale pushed it clean out of
      // the frame (FAISAL, 2026-12-11). The fit scale normalises Normal
      // to the app bar's 1100 span, moves Chhota/Bara from there, and
      // caps every size at a safe 1224 span (28 a side). Upright, the
      // tall bar already spans W-40, so only the cap applies (16 a
      // side). Mirrors painterBarFitScale in scoreboardSize.ts.
      val fitScale = if (tall) {
        min(barScale, (W - 32f) / (W - 40f))
      } else {
        min(barScale * 1100f / 1256f, 1224f / 1256f)
      }
      // This flip bar's geometry is the one the resting RN bar now adopts
      // exactly (FAISAL, 2026-12-11: "jitna animation ke waqt hota hai,
      // wohi kar do") — span, height and bottom edge. Most layouts end
      // 28 above the frame's bottom; the few drawn with a different
      // bottom margin are translated onto that shared line so the
      // bottom edge never jumps. Mirrors painterBottomMargin in
      // scoreboardSize.ts.
      val dyNatural = if (tall) 0f else 28f - when (model.optString("layout")) {
        "arrow" -> 16f
        "psl" -> 40f
        "grand" -> 0f
        "probug" -> 12f
        "glassleague" -> 30f
        else -> 28f
      }
      val barTop = if (barHidden) {
        H.toFloat()
      } else if (fitScale != 1f || dyNatural != 0f) {
        canvas.save()
        canvas.translate(W / 2f, H.toFloat())
        canvas.scale(fitScale, fitScale)
        canvas.translate(-W / 2f, -H.toFloat() + dyNatural)
        val t = drawBar(model)
        drawBarFrame(model)
        canvas.restore()
        // drawBar's top, mapped back out of the scaled space about the bottom edge.
        H - (H - t) * fitScale + dyNatural * fitScale
      } else {
        val t = drawBar(model)
        drawBarFrame(model)
        t
      }
      // The lane rides above the native bar. The app's own picture is a still
      // and never carries the truck / duck — while a flip or a lane run is
      // live, the view hands over NO picture at all (see LiveStudioView's
      // repaint), so the moments always draw here, over this bar.
      if (lane != null && !barHidden) {
        // On this painter's own bar: the surface mapped through the same
        // fit-scale about the bottom-centre the bar was drawn with.
        val layout = model.optString("layout")
        val surf = LanePainter.surface(layout)
        if (tall) {
          LanePainter.draw(canvas, lane, layout, 20f, W - 20f, barTop, (W / 720f) * min(1f, 1.1f / surf[3]))
        } else {
          // Floor from the bounds table + drop, mapped like the bar —
          // drawBar's returned top is inconsistent per layout (tag top
          // on some, plate top on others) and double-counted the drop.
          val bounds = barBounds(layout)
          LanePainter.draw(
            canvas, lane, layout,
            W / 2f + (surf[0] - W / 2f) * fitScale,
            W / 2f + (surf[1] - W / 2f) * fitScale,
            H + (bounds[1] + surf[2] + dyNatural - H) * fitScale,
            fitScale,
          )
        }
      }
      if (barLayer >= 0) {
        canvas.restoreToCount(barLayer)
        canvas.restore()
      }
      // The sponsor logo bug is drawn only on the frames painted here: when the
      // app-drawn picture is in use, the bug already rides inside it.
      if (bug != null) drawBug(bug, bugCorner)
    }
    if (celebration != null) drawCelebration(celebration)
    if (stinger != null) drawStinger(stinger)
    if (moment != null) moments.draw(canvas, moment)
    } finally {
      canvas.restoreToCount(saveCount)
    }
  }

  /**
   * The app-drawn overlay picture, faded and slid for the scoreboard's
   * entrance / exit. With [clipTop] inside the frame only the part below
   * it moves — the board slides while the ticker and bug above stay put;
   * the static top is drawn first, then the moving bottom over it.
   */
  private fun drawOverlayImage(image: Bitmap, alpha: Float, dy: Float, clipTop: Float) {
    if (alpha <= 0.01f) return
    paint.reset()
    // 1:1 blit of a frame-sized picture: filtering/AA only cost time
    // every animation frame and change nothing at native size — that
    // cost was part of the laggy scoreboard slide (FAISAL, 2026-12-15).
    val native = image.width == W && image.height == H
    paint.isAntiAlias = !native
    paint.isFilterBitmap = !native
    if (clipTop > 1f && clipTop < H - 1f && (dy != 0f || alpha < 0.999f)) {
      // Only the pixels each half owns: the old code drew the WHOLE
      // frame twice under two clips every animation frame.
      val sy = image.height.toFloat() / H
      val clipSrc = (clipTop * sy).toInt().coerceIn(0, image.height)
      canvas.drawBitmap(
        image,
        android.graphics.Rect(0, 0, image.width, clipSrc),
        RectF(0f, 0f, W.toFloat(), clipTop),
        paint,
      )
      paint.alpha = (alpha.coerceIn(0f, 1f) * 255).toInt()
      canvas.drawBitmap(
        image,
        android.graphics.Rect(0, clipSrc, image.width, image.height),
        RectF(0f, clipTop + dy, W.toFloat(), H + dy),
        paint,
      )
    } else {
      paint.alpha = (alpha.coerceIn(0f, 1f) * 255).toInt()
      canvas.drawBitmap(image, null, RectF(0f, dy, W.toFloat(), H + dy), paint)
    }
    paint.alpha = 255
  }

  /** The persistent sponsor logo: a fixed, tasteful height in one top corner, aspect kept, like a TV channel bug. */
  private fun drawBug(bug: Bitmap, corner: String) {
    val height = 54f
    val width = minOf(height * bug.width / bug.height.coerceAtLeast(1), 168f)
    val left = if (corner == "tl") 20f else W - 20f - width
    paint.reset()
    paint.isAntiAlias = true
    paint.isFilterBitmap = true
    canvas.drawBitmap(bug, null, RectF(left, 20f, left + width, 20f + height), paint)
  }

  private fun drawConnectionBreak() {
    canvas.drawColor(Color.rgb(10, 16, 36))
    val x = W / 2f
    val y = H / 2f
    text(24f, heavy, Color.WHITE, Paint.Align.CENTER)
    canvas.drawText("LIVE BREAK", x, y - 78f, paint)
    text(46f, heavy, Color.rgb(255, 201, 60), Paint.Align.CENTER)
    canvas.drawText("MATCH WILL BE", x, y, paint)
    canvas.drawText("CONTINUED SHORTLY", x, y + 55f, paint)
  }

  /**
   * A broadcast replay wipe: an accent edge and a coloured band, wider than the frame and slanted,
   * cross from left to right. Between t 0.42 and 0.58 the frame is fully covered (the picture
   * underneath changes there), with the moment (SIX, WICKET…) big and REPLAY under it.
   */
  private fun drawStinger(s: Stinger) {
    val w = W.toFloat()
    val h = H.toFloat()
    val slant = h * 0.35f
    val band = w + slant * 2 + 40f
    // Ease in to cover, hold, ease out to the right.
    val x = when {
      s.t < 0.42f -> -band + (band + 0f) * easeOut(s.t / 0.42f) - slant
      s.t < 0.58f -> -slant - 20f
      else -> -slant - 20f + (w + slant + 60f) * easeIn((s.t - 0.58f) / 0.42f)
    }
    val colour = color(s.colour, Color.rgb(209, 15, 37))
    val accent = color(s.accent, Color.rgb(255, 201, 60))

    fill(accent)
    canvas.drawPath(Path().apply {
      moveTo(x + band - 10f, 0f)
      lineTo(x + band + 50f, 0f)
      lineTo(x + band + 50f - slant, h)
      lineTo(x + band - 10f - slant, h)
      close()
    }, paint)
    fill(colour)
    canvas.drawPath(Path().apply {
      moveTo(x, 0f)
      lineTo(x + band, 0f)
      lineTo(x + band - slant, h)
      lineTo(x - slant, h)
      close()
    }, paint)

    // The words ride with the band, so they arrive and leave with it.
    val cx = x + band / 2 - slant / 2
    val ink = readableOn(colour)
    text(if (tall) 150f else 190f, heavyItalic, ink, Paint.Align.CENTER)
    canvas.drawText(fit(s.label, w * 0.94f), cx, h / 2 + (if (tall) 40f else 50f), paint)
    if (s.sub.isNotBlank()) {
      text(if (tall) 40f else 46f, heavy, accent, Paint.Align.CENTER)
      paint.letterSpacing = 0.3f
      canvas.drawText(fit(s.sub, w * 0.94f), cx, h / 2 + (if (tall) 110f else 130f), paint)
      paint.letterSpacing = 0f
    }
  }


  /**
   * The free-hit gold frame / thriller red frame around the bar's own
   * bounds (BAR_BOUNDS in scoreboardSize.ts, measured 2026-12-13),
   * stroked only while the model flag stands — in this renderer too,
   * so on the stream the frame can never vanish for a flip and come
   * back, or linger past the delivery that clears it (FAISAL,
   * 2026-12-13: the yellow box stuck until the next boundary).
   * Wide frame only; the upright bar's geometry differs.
   */

  /** Each layout's outer bounds in natural 1280x720 coords (mirrors BAR_BOUNDS). */
  private fun barBounds(layout: String): FloatArray =
    when (layout) {
      "bar" -> floatArrayOf(40f, 578f, 1240f, 692f)
      "tvbug" -> floatArrayOf(40f, 578f, 1240f, 692f)
      "pills" -> floatArrayOf(40f, 584f, 1240f, 692f)
      "ticker" -> floatArrayOf(40f, 567f, 1240f, 692f)
      "angled" -> floatArrayOf(40f, 565f, 1232f, 692f)
      "corner" -> floatArrayOf(40f, 422f, 444f, 692f)
      "glass" -> floatArrayOf(40f, 576f, 1240f, 692f)
      "split" -> floatArrayOf(40f, 558f, 1240f, 692f)
      "stack" -> floatArrayOf(40f, 444f, 460f, 692f)
      "minimal" -> floatArrayOf(40f, 626f, 692f, 692f)
      "tab" -> floatArrayOf(40f, 528f, 1240f, 692f)
      "ribbon" -> floatArrayOf(40f, 528f, 1240f, 692f)
      "neonline" -> floatArrayOf(40f, 576f, 1240f, 692f)
      "blocks" -> floatArrayOf(40f, 612f, 1240f, 692f)
      "badge" -> floatArrayOf(40f, 584f, 1240f, 700f)
      "bug" -> floatArrayOf(366f, 588f, 914f, 692f)
      "lowerthird" -> floatArrayOf(40f, 540f, 1240f, 692f)
      "gradient" -> floatArrayOf(40f, 576f, 1240f, 692f)
      "probug" -> floatArrayOf(36f, 592f, 1244f, 708f)
      "glassleague" -> floatArrayOf(28f, 529f, 1252f, 688f)
      "grand" -> floatArrayOf(28f, 573f, 1252f, 720f)
      "psl" -> floatArrayOf(40f, 548f, 1240f, 688f)
      "depth3d" -> floatArrayOf(42f, 571f, 1238f, 696f)
      "glassstack" -> floatArrayOf(28f, 558f, 1252f, 700f)
      "metalshield" -> floatArrayOf(58f, 573f, 1222f, 700f)
      "clay" -> floatArrayOf(46f, 518f, 1234f, 702f)
      "anglesteps" -> floatArrayOf(40f, 566f, 1242f, 702f)
      "waves" -> floatArrayOf(40f, 560f, 1240f, 648f)
      "versus" -> floatArrayOf(40f, 556f, 1240f, 648f)
      "cardstack" -> floatArrayOf(40f, 462f, 1240f, 670f)
      "equation" -> floatArrayOf(40f, 560f, 1240f, 648f)
      "proud" -> floatArrayOf(40f, 550f, 1240f, 658f)
      "neumorph" -> floatArrayOf(39f, 533f, 1241f, 696f)
      "glassmorph" -> floatArrayOf(46f, 542f, 1234f, 688f)
      "skeuo" -> floatArrayOf(46f, 536f, 1234f, 694f)
      "brutal" -> floatArrayOf(46f, 536f, 1241f, 706f)
      "slim" -> floatArrayOf(46f, 590f, 1234f, 682f)
      "maximal" -> floatArrayOf(46f, 520f, 1246f, 668f)
      "bento" -> floatArrayOf(40f, 524f, 1240f, 700f)
      "y2k" -> floatArrayOf(40f, 530f, 1240f, 681f)
      "retrofuture" -> floatArrayOf(40f, 536f, 1240f, 694f)
      "swiss" -> floatArrayOf(46f, 542f, 1240f, 700f)
      "memphis" -> floatArrayOf(46f, 532f, 1234f, 700f)
      "cyberpunk" -> floatArrayOf(46f, 532f, 1234f, 700f)
      "flat3d" -> floatArrayOf(46f, 540f, 1234f, 700f)
      "isometric" -> floatArrayOf(46f, 535f, 1234f, 700f)
      "liquid" -> floatArrayOf(46f, 532f, 1234f, 700f)
      "organic" -> floatArrayOf(46f, 532f, 1234f, 700f)
      "holographic" -> floatArrayOf(46f, 532f, 1234f, 700f)
      "metallic3d" -> floatArrayOf(46f, 532f, 1234f, 700f)
      "hud" -> floatArrayOf(46f, 532f, 1234f, 700f)
      "material" -> floatArrayOf(46f, 532f, 1234f, 700f)
      "artdeco" -> floatArrayOf(46f, 528f, 1234f, 700f)
      "vaporwave" -> floatArrayOf(46f, 532f, 1234f, 700f)
      "synthwave" -> floatArrayOf(46f, 532f, 1234f, 700f)
      "neobrutal" -> floatArrayOf(46f, 532f, 1234f, 700f)
      "glassneon" -> floatArrayOf(46f, 532f, 1234f, 700f)
      "editorial" -> floatArrayOf(46f, 532f, 1234f, 700f)
      "retrobroadcast" -> floatArrayOf(46f, 532f, 1234f, 700f)
      "modernbroadcast" -> floatArrayOf(46f, 532f, 1234f, 700f)
      "led" -> floatArrayOf(46f, 532f, 1234f, 700f)
      "arrow" -> floatArrayOf(14f, 544f, 1270f, 700f)
      else -> floatArrayOf(40f, 540f, 1240f, 692f)
    }

  private fun drawBarFrame(m: JSONObject) {
    if (tall) return
    val colour = when {
      m.optBoolean("thriller") -> Color.rgb(225, 29, 46)
      m.optBoolean("freeHit") -> Color.rgb(255, 201, 60)
      else -> return
    }
    val b = barBounds(m.optString("layout"))
    paint.reset()
    paint.isAntiAlias = true
    paint.style = Paint.Style.STROKE
    paint.strokeWidth = 4f
    paint.color = colour
    canvas.drawRoundRect(RectF(b[0] - 5f, b[1] - 5f, b[2] + 5f, b[3] + 5f), 14f, 14f, paint)
  }

  /** Draws the bar for the model's layout; returns the bar's top edge, so the lane
   * (truck / duck) can ride just above whichever bar was drawn. */
  private fun drawBar(m: JSONObject): Float {
    if (!tall) {
      when (m.optString("layout")) {
        "tvbug" -> return drawTvBug(m)
        "probug" -> return drawProBug(m)
        "glassleague" -> return drawGlassLeague(m)
        "grand" -> return drawGrand(m)
        "psl" -> return drawPsl(m)
        "depth3d" -> return drawDepth3d(m)
        "glassstack" -> return drawGlassStack(m)
        "metalshield" -> return drawMetalShield(m)
        "clay" -> return drawClay(m)
        "neumorph" -> return drawNeumorph(m)
        "glassmorph" -> return drawGlassMorph(m)
        "skeuo" -> return drawSkeuo(m)
        "brutal" -> return drawBrutal(m)
        "slim" -> return drawSlim(m)
        "maximal" -> return drawMaximal(m)
        "bento" -> return drawBento(m)
        "y2k" -> return drawY2k(m)
        "retrofuture" -> return drawRetroFuture(m)
        "swiss" -> return drawSwiss(m)
        "memphis" -> return drawMemphis(m)
        "cyberpunk" -> return drawCyberpunk(m)
        "flat3d" -> return drawFlat3d(m)
        "isometric" -> return drawIsometric(m)
        "liquid" -> return drawLiquid(m)
        "organic" -> return drawOrganic(m)
        "holographic" -> return drawHolographic(m)
        "metallic3d" -> return drawMetallic3d(m)
        "hud" -> return drawHud(m)
        "material" -> return drawMaterial(m)
        "artdeco" -> return drawArtDeco(m)
        "vaporwave" -> return drawVaporwave(m)
        "synthwave" -> return drawSynthwave(m)
        "neobrutal" -> return drawNeobrutal(m)
        "glassneon" -> return drawGlassNeon(m)
        "editorial" -> return drawEditorial(m)
        "retrobroadcast" -> return drawRetroBroadcast(m)
        "modernbroadcast" -> return drawModernBroadcast(m)
        "led" -> return drawLed(m)
        "arrow" -> return drawArrow(m)
        "anglesteps" -> return drawAngleSteps(m)
        "waves" -> return drawWaves(m)
        "versus" -> return drawVersus(m)
        "cardstack" -> return drawCardStack(m)
        "equation" -> return drawEquation(m)
        "proud" -> return drawProud(m)
        // The legacy set (designs 1–25): bespoke painters too — the stream must
        // show the design the app shows, never the shared generic bar. "bar"
        // (Broadcast) IS the Wide construction, named explicitly so no
        // registered layout reaches the fallback below.
        "bar" -> return drawWide(m)
        "pills" -> return drawPills(m)
        "ticker" -> return drawTicker(m)
        "angled" -> return drawAngled(m)
        "corner" -> return drawCorner(m)
        "glass" -> return drawGlassBar(m)
        "split" -> return drawSplit(m)
        "stack" -> return drawStack(m)
        "minimal" -> return drawMinimal(m)
        "tab" -> return drawTab(m)
        "ribbon" -> return drawRibbon(m)
        "neonline" -> return drawNeonLine(m)
        "blocks" -> return drawBlocks(m)
        "badge" -> return drawBadge(m)
        "bug" -> return drawBugBar(m)
        "lowerthird" -> return drawLowerThird(m)
        "gradient" -> return drawGradient(m)
      }
    }
    return if (tall) drawTall(m) else drawWide(m)
  }

  /** The model's event while the flip window runs, else null. The model describes
   * the last ball for as long as it stands, so the window's timing — not the
   * model's content — decides how long the flip shows. */
  private fun flipEvent(m: JSONObject): JSONObject? =
    if (flipT < 0f || flipT > 1f || m.isNull("event")) null else m.optJSONObject("event")

  /** One frame of the flip's motion: word scale, sweep-out shift and fade, the
   * shine band's position and strength, the impact flash, and the zone fill's
   * strength. dx/shine are fractions of the zone's width. */
  private class FlipPose(val scale: Float, val dx: Float, val opacity: Float, val shine: Float, val shineAlpha: Float, val flash: Float, val fillAlpha: Float)

  private fun flipBackOut(u: Float): Float = 1f + 2.70158f * (u - 1f).pow(3) + 1.70158f * (u - 1f).pow(2)

  /** The flip's thrill at flipT — the mirror of flipPoseAt in ScoreBar.tsx: the
   * word slams in oversized, squashes on impact and rebounds while a shine sweeps
   * and a flash fires; it breathes through the hold; then it sweeps out to the
   * right, fading, the second shine leading it away. Never a plain cut. */
  private fun flipPose(): FlipPose {
    val t = flipT
    val scale = when {
      t < 0.15f -> 1.78f - 0.78f * flipBackOut(t / 0.15f)
      t < 0.78f -> {
        val u = (t - 0.15f) / 0.63f
        1f + 0.028f * sin(u * Math.PI.toFloat() * 3f) * (1f - u * 0.35f)
      }
      else -> {
        val u = (t - 0.78f) / 0.22f
        1f - 0.06f * u * u * u
      }
    }
    val dx = if (t < 0.78f) 0f else 0.6f * ((t - 0.78f) / 0.22f).pow(3)
    val opacity = if (t < 0.84f) 1f else 1f - (t - 0.84f) / 0.16f
    var shine = 1.3f
    var shineAlpha = 0f
    if (t >= 0.03f && t < 0.27f) {
      val u = (t - 0.03f) / 0.24f
      shine = -0.2f + 1.4f * (1f - (1f - u).pow(3))
      shineAlpha = 0.3f
    } else if (t >= 0.74f && t < 0.97f) {
      val u = (t - 0.74f) / 0.23f
      shine = -0.2f + 1.45f * u.pow(3)
      shineAlpha = 0.3f
    }
    val flash = if (t < 0.1f) 0.32f * (t / 0.1f) else max(0f, 0.32f * (1f - (t - 0.1f) / 0.14f))
    val fillAlpha = (if (t < 0.05f) t / 0.05f else 1f) * opacity
    return FlipPose(scale, dx, opacity, shine, shineAlpha, flash, fillAlpha)
  }

  /** The flip's flash and shine over a zone, clipped to it. */
  private fun drawFlipEnergy(zone: RectF, pose: FlipPose) {
    if (pose.flash > 0.01f) {
      fill(Color.WHITE)
      paint.alpha = (pose.flash * 255).toInt().coerceIn(0, 255)
      canvas.drawRect(zone, paint)
    }
    if (pose.shineAlpha > 0.01f) {
      canvas.save()
      canvas.clipRect(zone)
      val bw = zone.width() * 0.38f
      val cx = zone.left + pose.shine * zone.width()
      val skew = zone.height() * 0.28f
      fill(Color.WHITE)
      paint.alpha = (pose.shineAlpha * 255).toInt().coerceIn(0, 255)
      canvas.drawPath(
        Path().apply {
          moveTo(cx - bw / 2 + skew, zone.top - 6f)
          lineTo(cx + bw / 2 + skew, zone.top - 6f)
          lineTo(cx + bw / 2 - skew, zone.bottom + 6f)
          lineTo(cx - bw / 2 - skew, zone.bottom + 6f)
          close()
        },
        paint,
      )
      canvas.restore()
    }
  }

  /** Paints the event banner over a layout's score zone: the zone fills with the
   * event's colour and the word (FOUR / SIX / WICKET) rides the flip's full
   * motion. The strips and blocks around the zone stay exactly as they were. */
  private fun flipWord(zone: RectF, ev: JSONObject) {
    canvas.save()
    canvas.clipRect(zone)
    val colour = color(ev.optString("colour"), Color.rgb(215, 38, 61))
    val pose = flipPose()
    fill(colour)
    paint.alpha = (pose.fillAlpha * 255).toInt().coerceIn(0, 255)
    canvas.drawRect(zone, paint)
    drawFlipEnergy(zone, pose)
    val label = ev.optString("label")
    val byHeight = zone.height() * 0.6f
    val byWidth = if (label.isEmpty()) byHeight else zone.width() / label.length * 1.55f
    val size = min(byHeight, byWidth) * pose.scale
    text(size, heavyItalic, readableOn(colour), Paint.Align.CENTER)
    paint.alpha = (pose.opacity * 255).toInt().coerceIn(0, 255)
    val fm = paint.fontMetrics
    canvas.drawText(label, zone.centerX() + pose.dx * zone.width(), zone.centerY() - (fm.ascent + fm.descent) / 2f, paint)
    canvas.restore()
  }

  /** A model string that may be JSON null (venue, the rates): null and "" both read as absent. */
  private fun optStr(m: JSONObject, key: String): String? {
    if (m.isNull(key)) return null
    val s = m.optString(key, "")
    return if (s.isEmpty() || s == "null") null else s
  }

  /**
   * CSS colours from the TS palettes: rgba() included (the glass designs), which
   * Color.parseColor cannot read. Plain hex goes through the usual parser.
   */
  private fun colorCss(hex: String?, fallback: Int): Int {
    val s = hex?.trim().orEmpty()
    if (s.startsWith("rgba")) {
      val parts = s.removePrefix("rgba(").removeSuffix(")").split(",").map { it.trim() }
      if (parts.size == 4) {
        val r = parts[0].toIntOrNull()
        val g = parts[1].toIntOrNull()
        val b = parts[2].toIntOrNull()
        val a = parts[3].toFloatOrNull()
        if (r != null && g != null && b != null && a != null) {
          return Color.argb((a * 255).toInt().coerceIn(0, 255), r.coerceIn(0, 255), g.coerceIn(0, 255), b.coerceIn(0, 255))
        }
      }
      return fallback
    }
    return color(s, fallback)
  }

  /**
   * One ball of this over as a disc in the design's own colours: the palette's blue for
   * a four, its purple for a six, red for a wicket, gold for an extra, deep blue (or
   * translucent white on glass) for a plain ball; the latest ball gets a pale ring.
   */
  private fun ballDisc(c: JSONObject, cx: Float, cy: Float, r: Float, ring: Boolean, plain: Int, p: JSONObject) {
    val kind = c.optString("kind")
    val bgc = when (kind) {
      "four" -> color(p.optString("four"), Color.rgb(37, 99, 168))
      "six" -> color(p.optString("six"), Color.rgb(126, 63, 216))
      "wicket" -> color(p.optString("wicket"), Color.rgb(215, 38, 61))
      "extra" -> color(p.optString("accent"), Color.rgb(255, 201, 60))
      else -> plain
    }
    fill(bgc)
    canvas.drawCircle(cx, cy, r, paint)
    if (ring) {
      paint.reset()
      paint.isAntiAlias = true
      paint.style = Paint.Style.STROKE
      paint.strokeWidth = 2f
      paint.color = Color.argb(140, 255, 255, 255)
      canvas.drawCircle(cx, cy, r - 1f, paint)
    }
    text(max(7f, r * 0.92f), heavy, if (kind == "extra") readableOn(bgc) else Color.WHITE, Paint.Align.CENTER)
    // The label lives inside its disc ("Nb+2" bled over neighbours).
    canvas.drawText(fit(c.optString("label"), r * 1.72f), cx, cy + r * 0.33f, paint)
  }

  /**
   * A team's disc for the glass and grand designs: the gallery logo in its white circle
   * when there is one, else the colour chip with the short name; either way the pale
   * ring the demos draw around it.
   */
  private fun teamDisc(cx: Float, cy: Float, r: Float, colour: Int, short: String, logoPath: String?, resolved: Bitmap? = null) {
    val bmp = badgeBitmap(logoPath, resolved)
    if (bmp != null) drawLogo(bmp, cx, cy, r) else {
      fill(colour)
      canvas.drawCircle(cx, cy, r, paint)
      text(r * 0.62f, heavy, readableOn(colour), Paint.Align.CENTER)
      canvas.drawText(fit(short.uppercase(), r * 1.66f), cx, cy + r * 0.22f, paint)
    }
    paint.reset()
    paint.isAntiAlias = true
    paint.style = Paint.Style.STROKE
    paint.strokeWidth = 3f
    paint.color = Color.argb(217, 255, 255, 255)
    canvas.drawCircle(cx, cy, r + 2f, paint)
  }

  /** Width of one strip fact ("CRR 8.00") drawn by drawFact at the given size. */
  private fun factW(s: String, size: Float): Float {
    text(size, heavy, Color.WHITE)
    var w = paint.measureText(s.substringBefore(' ').uppercase())
    if (s.contains(' ')) w += paint.measureText(" " + s.substringAfter(' '))
    return w
  }

  /**
   * The rotating broadcast facts for this frame: the model's `facts` list (built by the
   * app's score model, in show order) windowed by the wall clock — `slots` at a time,
   * a new window every four seconds, the same order and timing as the app's own bar.
   * An urgent fact (a wicket has just fallen, a free hit is live) holds the window on
   * itself. Null when the model carries no facts, so callers fall back to the strip.
   */
  private fun rotFacts(m: JSONObject, slots: Int): JSONArray? {
    val facts = m.optJSONArray("facts") ?: return null
    val n = facts.length()
    if (n == 0) return null
    if (n <= slots) return facts
    var start = ((System.currentTimeMillis() / 4000L) * slots % n).toInt()
    for (i in 0 until n) {
      if (facts.getJSONObject(i).optBoolean("urgent")) {
        start = i
        break
      }
    }
    val out = JSONArray()
    for (i in 0 until slots) out.put(facts.getJSONObject((start + i) % n))
    return out
  }

  /** A strip-shaped view of a fact window, for the generic bars: hot on the chase
   * equation and on anything urgent, as the app's strip renders them. */
  private fun factsAsStrip(m: JSONObject, slots: Int): JSONArray? {
    val win = rotFacts(m, slots) ?: return null
    val out = JSONArray()
    for (i in 0 until win.length()) {
      val f = win.getJSONObject(i)
      out.put(JSONObject().put("text", f.optString("text")).put("hot", f.optString("key") == "need" || f.optBoolean("urgent")))
    }
    return out
  }

  /**
   * The bowler-change highlight behind a bowler's name: an accent wash that fades as
   * the change settles. The caller also offsets the name itself by (1 - t) while it
   * runs. Nothing is drawn once the change is a moment old (t outside 0..1).
   */
  private fun bowlerPulse(x: Float, y: Float, w: Float, h: Float, accent: Int) {
    val t = bowlerT
    if (t < 0f || t >= 1f) return
    fill(Color.argb(((1f - t) * 110).toInt(), Color.red(accent), Color.green(accent), Color.blue(accent)))
    canvas.drawRoundRect(RectF(x, y, x + w, y + h), 5f, 5f, paint)
  }

  /** One strip fact with its label pale and its value in the second colour. */
  private fun drawFact(s: String, x: Float, y: Float, size: Float, labelC: Int, valueC: Int) {
    val head = s.substringBefore(' ').uppercase()
    text(size, heavy, labelC)
    canvas.drawText(head, x, y, paint)
    if (s.contains(' ')) {
      val hw = paint.measureText(head)
      text(size, heavy, valueC)
      canvas.drawText(" " + s.substringAfter(' '), x + hw, y, paint)
    }
  }

  /* -------------------------------------------------------------------------------------------
   * The 3D set (2026-12-09): five designs built as physical objects. Shared depth
   * helpers first — light from above on every face, a shaded foot, a shadow per
   * surface — then the five painters, mirroring the RN bars in ScoreBar.tsx.
   * ----------------------------------------------------------------------------------------- */

  /** A rounded rect filled with light from above: a lifted top, the base tone, a shaded foot. */
  private fun gradRoundRect(r: RectF, radius: Float, top: Int, mid: Int, bot: Int) {
    paint.reset()
    paint.isAntiAlias = true
    paint.shader = LinearGradient(r.left, r.top, r.left, r.bottom, intArrayOf(top, mid, bot), floatArrayOf(0f, 0.52f, 1f), Shader.TileMode.CLAMP)
    canvas.drawRoundRect(r, radius, radius, paint)
    paint.shader = null
  }

  /** A stroked rounded rect (plate rims, glass edges). */
  private fun strokeRoundRect(r: RectF, radius: Float, colour: Int, width: Float) {
    paint.reset()
    paint.isAntiAlias = true
    paint.style = Paint.Style.STROKE
    paint.strokeWidth = width
    paint.color = colour
    canvas.drawRoundRect(r, radius, radius, paint)
  }

  /** The bevel of a raised surface: a lit line along the top inner edge, shade along the bottom. */
  private fun bevelLines(r: RectF, radius: Float) {
    fill(Color.argb(71, 255, 255, 255))
    canvas.drawRect(RectF(r.left + radius, r.top, r.right - radius, r.top + 2f), paint)
    fill(Color.argb(89, 0, 0, 0))
    canvas.drawRect(RectF(r.left + radius, r.bottom - 2f, r.right - radius, r.bottom), paint)
  }

  /** A glass plate's chrome edge: light along the top, fading out at both ends. */
  private fun chromeLine(x0: Float, x1: Float, y: Float) {
    paint.reset()
    paint.isAntiAlias = true
    paint.shader = LinearGradient(x0, y, x1, y, intArrayOf(Color.argb(0, 255, 255, 255), Color.argb(166, 255, 255, 255), Color.argb(0, 255, 255, 255)), null, Shader.TileMode.CLAMP)
    canvas.drawRect(RectF(x0, y, x1, y + 2f), paint)
    paint.shader = null
  }

  /** The recess lines of a sunken well, drawn over whatever fills it (the score, or
   * the flip): darkness pooled along the top inner edge, light caught on the bottom. */
  private fun wellLines(r: RectF, radius: Float) {
    canvas.save()
    canvas.clipPath(Path().apply { addRoundRect(r, radius, radius, Path.Direction.CW) })
    paint.reset()
    paint.isAntiAlias = true
    paint.shader = LinearGradient(r.left, r.top, r.left, r.top + 14f, intArrayOf(Color.argb(140, 0, 0, 0), Color.argb(0, 0, 0, 0)), null, Shader.TileMode.CLAMP)
    canvas.drawRect(RectF(r.left, r.top, r.right, r.top + 14f), paint)
    paint.shader = null
    fill(Color.argb(33, 255, 255, 255))
    canvas.drawRect(RectF(r.left + 8f, r.bottom - 2f, r.right - 8f, r.bottom), paint)
    canvas.restore()
  }

  /**
   * An extruded team disc: a darker side wall dropped below the face (the offset is
   * the thickness), the face lit from above under a gloss pool, a pale ring closing
   * it, and a shadow of its own. The logo sits in its white medallion; initials
   * otherwise. Mirrors DepthDisc in ScoreBar.tsx.
   */
  private fun disc3d(cx: Float, cy: Float, r: Float, colour: Int, short: String, logoPath: String?, resolved: Bitmap?) {
    fill(shade(colour, -0.42f))
    paint.setShadowLayer(13f, 0f, 6f, Color.argb(125, 0, 0, 0))
    canvas.drawCircle(cx, cy + r * 0.09f, r, paint)
    paint.clearShadowLayer()
    paint.reset()
    paint.isAntiAlias = true
    paint.shader = LinearGradient(cx, cy - r, cx, cy + r, intArrayOf(shade(colour, 0.30f), colour, shade(colour, -0.13f)), null, Shader.TileMode.CLAMP)
    canvas.drawCircle(cx, cy, r - 2f, paint)
    paint.shader = null
    fill(Color.argb(46, 255, 255, 255))
    canvas.drawOval(RectF(cx - r * 0.62f, cy - r * 0.88f, cx + r * 0.62f, cy - r * 0.16f), paint)
    val bmp = badgeBitmap(logoPath, resolved)
    if (bmp != null) drawLogo(bmp, cx, cy, r * 0.72f) else {
      text(r * 0.56f, heavy, readableOn(colour), Paint.Align.CENTER)
      canvas.drawText(fit(short.uppercase(), r * 1.6f), cx, cy + r * 0.20f, paint)
    }
    paint.reset()
    paint.isAntiAlias = true
    paint.style = Paint.Style.STROKE
    paint.strokeWidth = 3f
    paint.color = Color.argb(217, 255, 255, 255)
    canvas.drawCircle(cx, cy, r - 1f, paint)
  }

  /** A shield silhouette: rounded shoulders, sides curving into the bottom point. */
  private fun shieldPath(cx: Float, top: Float, w: Float, h: Float): Path {
    val shoulder = w * 0.16f
    return Path().apply {
      moveTo(cx - w / 2 + shoulder, top)
      lineTo(cx + w / 2 - shoulder, top)
      quadTo(cx + w / 2, top, cx + w / 2, top + shoulder)
      lineTo(cx + w / 2, top + h * 0.52f)
      quadTo(cx + w / 2, top + h * 0.80f, cx, top + h)
      quadTo(cx - w / 2, top + h * 0.80f, cx - w / 2, top + h * 0.52f)
      lineTo(cx - w / 2, top + shoulder)
      quadTo(cx - w / 2, top, cx - w / 2 + shoulder, top)
      close()
    }
  }

  /** A Metal Shield badge: a steel rim (lit grey gradient, its own shadow) around a
   * team-colour face under the same light; the logo on its white plate or the
   * initials, the short name beneath. Mirrors ShieldBadge in ScoreBar.tsx. */
  private fun shield3d(cx: Float, top: Float, w: Float, h: Float, colour: Int, short: String, logoPath: String?, resolved: Bitmap?) {
    paint.reset()
    paint.isAntiAlias = true
    paint.setShadowLayer(15f, 0f, 7f, Color.argb(120, 0, 0, 0))
    paint.shader = LinearGradient(cx, top, cx, top + h, intArrayOf(Color.rgb(215, 222, 235), Color.rgb(152, 161, 179), Color.rgb(95, 103, 116)), null, Shader.TileMode.CLAMP)
    canvas.drawPath(shieldPath(cx, top, w, h), paint)
    paint.shader = null
    paint.clearShadowLayer()
    val iw = w - 13f
    val ih = h - 15f
    val itop = top + 6f
    paint.reset()
    paint.isAntiAlias = true
    paint.shader = LinearGradient(cx, itop, cx, itop + ih, intArrayOf(shade(colour, 0.30f), colour, shade(colour, -0.15f)), null, Shader.TileMode.CLAMP)
    canvas.drawPath(shieldPath(cx, itop, iw, ih), paint)
    paint.shader = null
    val bmp = badgeBitmap(logoPath, resolved)
    if (bmp != null) {
      drawLogo(bmp, cx, top + h * 0.30f, w * 0.29f)
    } else {
      text(w * 0.30f, heavy, readableOn(colour), Paint.Align.CENTER)
      canvas.drawText(fit(short.uppercase(), w * 0.8f), cx, top + h * 0.30f + w * 0.10f, paint)
    }
    text(w * 0.115f, heavy, readableOn(colour), Paint.Align.CENTER)
    paint.letterSpacing = 0.08f
    canvas.drawText(short.uppercase(), cx, top + h * 0.30f + w * 0.29f + 14f, paint)
  }

  /** The two batters in the 3D designs' shared measure (as Glass League's): names
   * left, runs and balls in right-aligned columns. Returns the columns' right edge.
   * The sizes are parameters so a design can run a larger measure (Glass Stack
   * does — FAISAL, 2026-12-09: its names and figures stepped up ~25% while the
   * score stayed as designed); the defaults are the shared measure. */
  private fun batters3d(m: JSONObject, x: Float, firstBaseline: Float, accent: Int, nameSize: Float = 19f, runsSize: Float = 20f, ballsSize: Float = 14f, rowStep: Float = 30f): Float {
    val batters = m.optJSONArray("batters") ?: return x
    var nameW = 0f
    var runsW = 0f
    var ballsW = 0f
    for (i in 0 until batters.length()) {
      val b = batters.getJSONObject(i)
      text(nameSize, heavy, Color.WHITE)
      nameW = max(nameW, paint.measureText(b.optString("name").uppercase()) + if (b.optBoolean("onStrike")) 14f else 0f)
      text(runsSize, heavy, Color.WHITE)
      runsW = max(runsW, paint.measureText(b.optInt("runs").toString()))
      text(ballsSize, normal, Color.WHITE)
      ballsW = max(ballsW, paint.measureText("(${b.optInt("balls")})"))
    }
    val right = x + nameW + 10f + runsW + 8f + ballsW
    for (i in 0 until batters.length()) {
      val b = batters.getJSONObject(i)
      val y = firstBaseline + i * rowStep
      val onStrike = b.optBoolean("onStrike")
      text(ballsSize, normal, Color.rgb(147, 166, 196), Paint.Align.RIGHT)
      canvas.drawText("(${b.optInt("balls")})", right, y, paint)
      text(runsSize, heavy, Color.WHITE, Paint.Align.RIGHT)
      canvas.drawText(b.optInt("runs").toString(), right - ballsW - 8f, y, paint)
      text(nameSize, if (onStrike) heavy else normal, if (onStrike) Color.WHITE else Color.rgb(199, 210, 228))
      val nm = fit(b.optString("name").uppercase(), nameW)
      canvas.drawText(nm, x, y, paint)
      if (onStrike) {
        val nw = paint.measureText(nm)
        text(nameSize, heavy, accent)
        canvas.drawText("*", x + nw + 4f, y, paint)
      }
    }
    return right
  }

  /** The bowler block's width, measured before it is drawn (name, figures, balls). */
  private fun bowlerWidth(m: JSONObject, nameSize: Float = 19f, figuresSize: Float = 16f): Float {
    val bowler = m.optJSONObject("bowler")
    val bowlerName = (bowler?.optString("name") ?: optStr(m, "opponentName") ?: "").uppercase()
    val figures = bowler?.optString("figures") ?: ""
    val n = m.optJSONArray("chips")?.length() ?: 0
    val shown = min(n, 6)
    text(nameSize, heavy, Color.WHITE)
    var w = paint.measureText(bowlerName)
    if (figures.isNotEmpty()) {
      text(figuresSize, heavy, Color.WHITE)
      w = max(w, paint.measureText(figures))
    }
    return max(w, shown * 31f - 5f)
  }

  /** The bowler block: micro-label, the name (with the change pulse and slide), the
   * figures, this over as glass beads. `top` is the label's line above it. */
  private fun bowler3d(m: JSONObject, x: Float, top: Float, accent: Int, p: JSONObject, labelColour: Int, labelSize: Float = 11f, nameSize: Float = 19f, figuresSize: Float = 16f) {
    val bowler = m.optJSONObject("bowler")
    val bowlerName = (bowler?.optString("name") ?: optStr(m, "opponentName") ?: "").uppercase()
    val figures = bowler?.optString("figures") ?: ""
    val w = bowlerWidth(m, nameSize, figuresSize)
    text(labelSize, heavy, labelColour)
    paint.letterSpacing = 0.18f
    canvas.drawText("BOWLING", x, top + 11f, paint)
    val slide = if (bowlerT >= 0f && bowlerT < 1f) (1f - bowlerT) * 26f else 0f
    bowlerPulse(x - 6f + slide, top + 16f, w + 12f, 44f, accent)
    text(nameSize, heavy, Color.WHITE)
    canvas.drawText(fit(bowlerName, w), x + slide, top + 36f, paint)
    if (figures.isNotEmpty()) {
      text(figuresSize, heavy, accent)
      canvas.drawText(figures, x, top + 58f, paint)
    }
    val chips = m.optJSONArray("chips")
    val n = chips?.length() ?: 0
    val shown = min(n, 6)
    var cx = x + 12f
    val from = max(0, n - shown)
    for (i in from until n) {
      ballDisc(chips!!.getJSONObject(i), cx, top + 76f, 12f, i == n - 1, Color.argb(41, 255, 255, 255), p)
      cx += 31f
    }
  }

  /** Up to `slots` rotating facts on one line from (x, baseline) — label pale, value
   * in the value colour — stopping before limitX. */
  private fun factLine(m: JSONObject, slots: Int, x: Float, baseline: Float, size: Float, labelC: Int, valueC: Int, limitX: Float) {
    val facts = rotFacts(m, slots) ?: factsAsStrip(m, slots) ?: return
    var fx = x
    for (i in 0 until facts.length()) {
      val t = facts.getJSONObject(i).optString("text")
      if (t.isEmpty()) continue
      val w = factW(t, size)
      if (fx > x && fx + w > limitX) break
      // Even the first fact must end by limitX (the bar's edge): a long toss
      // line is fitted inside instead of running past the bar.
      val shown = if (fx + w > limitX) {
        text(size, heavy, valueC)
        fit(t, (limitX - fx).coerceAtLeast(0f))
      } else t
      drawFact(shown, fx, baseline, size, labelC, valueC)
      fx += w + 20f
    }
  }

  /** One floating chip: a dark fill, a lit top edge, its own soft shadow. */
  private fun chipPill(x: Float, y: Float, h: Float, w: Float, fillColour: Int) {
    fill(fillColour)
    paint.setShadowLayer(9f, 0f, 4f, Color.argb(100, 0, 0, 0))
    canvas.drawRoundRect(RectF(x, y, x + w, y + h), h / 2, h / 2, paint)
    paint.clearShadowLayer()
    fill(Color.argb(46, 255, 255, 255))
    canvas.drawRect(RectF(x + h / 2, y, x + w - h / 2, y + 1.5f), paint)
  }

  /** A batsman as a floating pill (name, the strike star in the accent, runs, balls).
   * Returns the pill's width. */
  private fun batterPill(b: JSONObject, x: Float, y: Float, accent: Int): Float {
    val onStrike = b.optBoolean("onStrike")
    val name = b.optString("name").uppercase()
    text(17f, heavy, Color.WHITE)
    val nw = paint.measureText(name)
    val starW = if (onStrike) paint.measureText(" *") else 0f
    text(18f, heavy, Color.WHITE)
    val rw = paint.measureText(b.optInt("runs").toString())
    text(14f, normal, Color.WHITE)
    val bw = paint.measureText("(${b.optInt("balls")})")
    val w = 34f + nw + starW + 9f + rw + 7f + bw
    chipPill(x, y, 34f, w, Color.rgb(11, 21, 49))
    var tx = x + 17f
    val base = y + 22.5f
    text(17f, if (onStrike) heavy else normal, if (onStrike) Color.WHITE else Color.rgb(199, 210, 228))
    canvas.drawText(name, tx, base, paint)
    tx += nw
    if (onStrike) {
      text(17f, heavy, accent)
      canvas.drawText(" *", tx, base, paint)
      tx += starW
    }
    tx += 9f
    text(18f, heavy, Color.WHITE)
    canvas.drawText(b.optInt("runs").toString(), tx, base, paint)
    tx += rw + 7f
    text(14f, normal, Color.rgb(147, 166, 196))
    canvas.drawText("(${b.optInt("balls")})", tx, base, paint)
    return w
  }

  /** The hanging row's right side, ending at limitX: the fielding side's chip, with
   * the banner chip (the chase line, the result, FREE HIT) in the accent to its left. */
  private fun sideChips(m: JSONObject, y: Float, limitX: Float, accent: Int, muted: Int) {
    val oppName = (optStr(m, "opponentName") ?: "").uppercase()
    val oppScore = optStr(m, "opponentScore")
    val oppState = if (oppScore != null) "$oppScore (${optStr(m, "opponentOvers") ?: ""})" else "YET TO BAT"
    text(14f, heavy, Color.WHITE)
    val nw = paint.measureText(oppName)
    text(14f, heavy, muted)
    val sw = paint.measureText(" $oppState")
    val w = 30f + nw + sw
    var x = limitX - w
    chipPill(x, y, 30f, w, Color.argb(217, 8, 12, 24))
    text(14f, heavy, Color.WHITE)
    canvas.drawText(oppName, x + 15f, y + 20f, paint)
    text(14f, heavy, muted)
    canvas.drawText(" $oppState", x + 15f + nw, y + 20f, paint)
    val banner = optStr(m, "banner")
    if (banner != null) {
      text(14f, heavy, readableOn(accent))
      val bw = paint.measureText(banner.uppercase())
      val pw = 30f + bw
      x -= pw + 10f
      chipPill(x, y, 30f, pw, accent)
      text(14f, heavy, readableOn(accent))
      canvas.drawText(banner.uppercase(), x + 15f, y + 20f, paint)
    }
  }

  /**
   * TV score bug: a white bar, round batting badge left and bowling badge right, the two
   * batters, a black centre block (team v team, the big score, the overs — no powerplay
   * marker) with the orange line under it for the chase, the rates, or the result. The
   * bowler's figures drop their brackets ("0-9 1.3"), and the batters show runs and balls
   * with no brackets, as in the photo. Coordinates are the 1280×720 wide frame.
   */
  private fun drawTvBug(m: JSONObject): Float {
    val p = m.optJSONObject("palette") ?: return 0f
    val bg = color(p.optString("bg"), Color.WHITE)
    val ink = color(p.optString("text"), Color.BLACK)
    val muted = color(p.optString("muted"), Color.GRAY)
    val accent = color(p.optString("accent"), Color.rgb(255, 122, 0))
    val bugStrip = m.optString("bugStrip", "")
    val stripH = if (bugStrip.isNotBlank()) 30f else 0f
    val corner = min(m.optDouble("corner", 8.0).toFloat(), 8f)

    val barH = 84f
    val x0 = 40f
    val w = W - 80f
    val y0 = H - 28f - stripH - barH
    val bar = RectF(x0, y0, x0 + w, y0 + barH)

    fill(bg)
    paint.setShadowLayer(22f, 0f, 4f, Color.argb(115, 0, 0, 0))
    canvas.drawRoundRect(bar, corner, corner, paint)
    paint.clearShadowLayer()
    canvas.save()
    canvas.clipPath(Path().apply { addRoundRect(bar, corner, corner, Path.Direction.CW) })

    val team = m.optJSONObject("team")
    val teamColour = color(team?.optString("colour"), Color.RED)
    val oppColour = color(m.optString("opponentColour"), Color.RED)

    // Round badges at each end: short code over BATTING / BOWLING.
    fun badge(cx: Float, colour: Int, short: String, label: String) {
      fill(colour)
      canvas.drawCircle(cx, y0 + barH / 2, 40f, paint)
      val badgeInk = readableOn(colour)
      text(26f, heavy, badgeInk, Paint.Align.CENTER)
      canvas.drawText(short.uppercase(), cx, y0 + barH / 2 - 6f, paint)
      text(11f, heavy, badgeInk, Paint.Align.CENTER)
      canvas.drawText(label, cx, y0 + barH / 2 + 18f, paint)
    }
    badge(x0 + 46f, teamColour, team?.optString("short") ?: "", "BATTING")

    // Batters: striker marked ›, name, runs and balls with no brackets.
    val centreW = 360f
    val centreX = x0 + (w - centreW) / 2
    val batX = x0 + 96f
    val batW = centreX - batX - 10f
    val batters = m.optJSONArray("batters")
    for (i in 0 until (batters?.length() ?: 0)) {
      val b = batters!!.getJSONObject(i)
      val y = y0 + 34f + i * 30f
      val onStrike = b.optBoolean("onStrike")
      if (onStrike) {
        text(22f, heavy, accent)
        canvas.drawText("›", batX, y, paint)
      }
      val balls = b.optInt("balls").toString()
      text(18f, normal, muted, Paint.Align.RIGHT)
      val ballsW = paint.measureText(balls)
      canvas.drawText(balls, batX + batW - 6f, y, paint)
      val runs = b.optInt("runs").toString()
      text(24f, heavy, ink, Paint.Align.RIGHT)
      canvas.drawText(runs, batX + batW - 12f - ballsW, y, paint)
      val figW = paint.measureText(runs) + ballsW + 10f
      text(22f, if (onStrike) heavy else normal, ink)
      canvas.drawText(fit(b.optString("name").uppercase(), batW - figW - 36f), batX + 22f, y, paint)
    }

    // Black centre block: team v team, the big score, the overs.
    fill(Color.rgb(17, 19, 24))
    canvas.drawRect(centreX, y0, centreX + centreW, y0 + barH, paint)
    text(15f, heavy, Color.rgb(185, 190, 201))
    canvas.drawText("${(team?.optString("short") ?: "").uppercase()} v ${m.optString("opponent").uppercase()}", centreX + 16f, y0 + 24f, paint)
    text(46f, heavy, Color.WHITE)
    canvas.drawText(m.optString("score"), centreX + 16f, y0 + 62f, paint)
    text(22f, heavy, Color.WHITE, Paint.Align.RIGHT)
    canvas.drawText(m.optString("overs").substringBefore(" / "), centreX + centreW - 16f, y0 + 62f, paint)
    // The flip: the black centre block itself becomes the event banner.
    flipEvent(m)?.let { flipWord(RectF(centreX, y0, centreX + centreW, y0 + barH), it) }

    // Bowler + this over, right of the centre block.
    val bx = centreX + centreW + 18f
    val bowler = m.optJSONObject("bowler")
    val bowlerName = (if (bowler != null) bowler.optString("name") else m.optString("opponent")).uppercase()
    val figures = (bowler?.optString("figures") ?: "").replace("(", "").replace(")", "")
    val vSlide = if (bowlerT >= 0f && bowlerT < 1f) (1f - bowlerT) * 26f else 0f
    bowlerPulse(bx - 6f + vSlide, y0 + 8f, w - (bx - x0) - 104f, 30f, accent)
    text(19f, heavy, accent)
    val figW = if (figures.isNotEmpty()) paint.measureText(figures) + 10f else 0f
    text(19f, heavy, ink)
    val shown = fit(bowlerName, w - (bx - x0) - 110f - figW)
    canvas.drawText(shown, bx + vSlide, y0 + 30f, paint)
    if (figures.isNotEmpty()) {
      val nameW = paint.measureText(shown)
      text(19f, heavy, accent)
      canvas.drawText(figures, bx + vSlide + nameW + 10f, y0 + 30f, paint)
    }
    var cx = bx
    val chips = m.optJSONArray("chips")
    val n = chips?.length() ?: 0
    val from = max(0, n - 6)
    for (i in from until n) {
      val size = if (i == n - 1) 32f else 30f
      cx += chip(chips!!.getJSONObject(i), cx, y0 + 44f - (size - 30f) / 2f, size) + 6f
    }

    badge(x0 + w - 46f, oppColour, m.optString("opponent"), "BOWLING")
    canvas.restore()

    // Orange line under the centre block only, hanging below the bar like the photo.
    if (bugStrip.isNotBlank()) {
      fill(accent)
      canvas.drawRect(centreX, y0 + barH, centreX + centreW, y0 + barH + stripH, paint)
      text(16f, heavy, readableOn(accent))
      canvas.drawText(fit(bugStrip, centreW - 28f), centreX + 14f, y0 + barH + stripH / 2 + 6f, paint)
    }
    return y0
  }

  /**
   * Pro Bug: a compact bug at the bottom-left — the batting side's colour block with a
   * slanted seam (short name, the big score, overs and the other side's name), a navy
   * batters segment, the bowler and this over on deeper navy, a thin gold line on top
   * and the rates as dark chips underneath. Flat — no gradients, no shadows.
   */
  private fun drawProBug(m: JSONObject): Float {
    val p = m.optJSONObject("palette") ?: return 0f
    val bg = colorCss(p.optString("bg"), Color.rgb(16, 27, 58))
    val accent = color(p.optString("accent"), Color.rgb(255, 201, 60))
    val team = m.optJSONObject("team")
    val teamColour = color(team?.optString("colour"), Color.RED)
    val teamInk = readableOn(teamColour)
    val strip = m.optJSONArray("strip")
    val stripCount = strip?.length() ?: 0
    val subH = if (stripCount > 0 || (m.optJSONArray("facts")?.length() ?: 0) > 0) 24f else 0f
    val barH = 92f
    val x0 = 36f
    val y0 = H - 12f - subH - barH

    val scoreText = m.optString("score").replace('-', '/')
    val oversLine = "${m.optString("overs").substringBefore(" / ")} OV v ${(optStr(m, "opponentName") ?: m.optString("opponent")).uppercase()}"
    text(30f, heavy, teamInk)
    val shortW = paint.measureText((team?.optString("short") ?: "").uppercase())
    text(40f, heavy, teamInk)
    val scoreW = paint.measureText(scoreText)
    text(13f, heavy, teamInk)
    val oversW = paint.measureText(oversLine)
    val teamW = 18f + shortW + 16f + max(scoreW, oversW) + 30f

    // Batters segment width: the name column plus runs and balls at their drawn sizes.
    val batters = m.optJSONArray("batters")
    var nameW = 0f
    for (i in 0 until (batters?.length() ?: 0)) {
      val b = batters!!.getJSONObject(i)
      text(20f, heavy, Color.WHITE)
      nameW = max(nameW, paint.measureText(b.optString("name").uppercase()) + if (b.optBoolean("onStrike")) 14f else 0f)
    }
    val batW = max(252f, nameW + 90f)
    // Bowler segment: the wider of the bowler row and the this-over row.
    val bowler = m.optJSONObject("bowler")
    val bowlerName = (bowler?.optString("name") ?: optStr(m, "opponentName") ?: "").uppercase()
    val figures = bowler?.optString("figures") ?: ""
    text(18f, heavy, Color.WHITE)
    var bowlW = paint.measureText(bowlerName)
    if (figures.isNotEmpty()) {
      text(19f, heavy, accent)
      bowlW += 14f + paint.measureText(figures)
    }
    text(12f, heavy, Color.WHITE)
    val labelW = paint.measureText("THIS OVER")
    val chips = m.optJSONArray("chips")
    val n = chips?.length() ?: 0
    val shown = min(n, 6)
    bowlW = max(bowlW, labelW + 12f + shown * 30f)
    bowlW = max(238f, bowlW + 30f)

    val batX = x0 + teamW - 14f
    val bowlX = batX + batW
    val totalW = teamW - 14f + batW + bowlW

    // Segments (the batters rect tucks under the team block's slanted edge).
    fill(bg)
    canvas.drawRect(batX, y0, bowlX, y0 + barH, paint)
    fill(Color.rgb(11, 20, 46))
    canvas.drawRect(bowlX, y0, x0 + totalW, y0 + barH, paint)
    fill(teamColour)
    canvas.drawPath(Path().apply {
      moveTo(x0, y0)
      lineTo(x0 + teamW, y0)
      lineTo(x0 + teamW - 14f, y0 + barH)
      lineTo(x0, y0 + barH)
      close()
    }, paint)
    fill(accent)
    canvas.drawRect(x0, y0, x0 + totalW, y0 + 3f, paint)
    fill(Color.argb(36, 255, 255, 255))
    canvas.drawRect(bowlX, y0, bowlX + 1.5f, y0 + barH, paint)

    // Team block texts.
    text(30f, heavy, teamInk)
    canvas.drawText((team?.optString("short") ?: "").uppercase(), x0 + 18f, y0 + 58f, paint)
    val sx = x0 + 18f + shortW + 16f
    text(40f, heavy, teamInk)
    canvas.drawText(scoreText, sx, y0 + 52f, paint)
    text(13f, heavy, Color.argb(209, Color.red(teamInk), Color.green(teamInk), Color.blue(teamInk)))
    canvas.drawText(oversLine, sx, y0 + 74f, paint)

    // The flip: the slanted team block itself turns into the event banner, with
    // the same slam, shine and sweep as every other zone.
    flipEvent(m)?.let { ev ->
      val colour = color(ev.optString("colour"), Color.rgb(215, 38, 61))
      val pose = flipPose()
      val slant = Path().apply {
        moveTo(x0, y0)
        lineTo(x0 + teamW, y0)
        lineTo(x0 + teamW - 14f, y0 + barH)
        lineTo(x0, y0 + barH)
        close()
      }
      fill(colour)
      paint.alpha = (pose.fillAlpha * 255).toInt().coerceIn(0, 255)
      canvas.drawPath(slant, paint)
      canvas.save()
      canvas.clipPath(slant)
      drawFlipEnergy(RectF(x0, y0, x0 + teamW, y0 + barH), pose)
      canvas.restore()
      val size = 38f * pose.scale
      text(size, heavyItalic, readableOn(colour), Paint.Align.CENTER)
      paint.alpha = (pose.opacity * 255).toInt().coerceIn(0, 255)
      canvas.drawText(ev.optString("label"), x0 + teamW / 2 - 7f + pose.dx * teamW, y0 + barH / 2 + size * 0.36f, paint)
    }

    // Batters.
    val batRight = bowlX - 16f
    for (i in 0 until (batters?.length() ?: 0)) {
      val b = batters!!.getJSONObject(i)
      val y = y0 + 38f + i * 30f
      val onStrike = b.optBoolean("onStrike")
      val balls = b.optInt("balls").toString()
      text(15f, normal, color(p.optString("muted"), Color.LTGRAY), Paint.Align.RIGHT)
      val bw = paint.measureText(balls)
      canvas.drawText(balls, batRight, y, paint)
      val runs = b.optInt("runs").toString()
      text(21f, heavy, Color.WHITE, Paint.Align.RIGHT)
      canvas.drawText(runs, batRight - 8f - bw, y, paint)
      val figW = paint.measureText(runs) + bw + 14f
      text(20f, if (onStrike) heavy else normal, if (onStrike) Color.WHITE else Color.rgb(199, 210, 228))
      val nm = fit(b.optString("name").uppercase(), batW - figW - 24f)
      canvas.drawText(nm, batX + 20f, y, paint)
      if (onStrike) {
        val nw = paint.measureText(nm)
        text(20f, heavy, accent)
        canvas.drawText("*", batX + 20f + nw + 4f, y, paint)
      }
    }

    // Bowler + this over. A just-changed bowler slides in over a fading accent wash.
    val bSlide = if (bowlerT >= 0f && bowlerT < 1f) (1f - bowlerT) * 26f else 0f
    bowlerPulse(bowlX + 10f + bSlide, y0 + 12f, bowlW - 20f, 34f, accent)
    text(19f, heavy, accent, Paint.Align.RIGHT)
    val figW2 = if (figures.isNotEmpty()) paint.measureText(figures) else 0f
    if (figures.isNotEmpty()) canvas.drawText(figures, x0 + totalW - 14f, y0 + 36f, paint)
    text(18f, heavy, Color.rgb(232, 238, 248))
    canvas.drawText(fit(bowlerName, bowlW - 44f - figW2), bowlX + 16f + bSlide, y0 + 36f, paint)
    text(12f, heavy, Color.rgb(143, 163, 196))
    canvas.drawText("THIS OVER", bowlX + 16f, y0 + 70f, paint)
    var cx = bowlX + 16f + labelW + 12f + 12f
    val from = max(0, n - shown)
    for (i in from until n) {
      ballDisc(chips!!.getJSONObject(i), cx, y0 + 66f, 12f, i == n - 1, Color.rgb(34, 51, 92), p)
      cx += 30f
    }

    // Rate chips underneath: the rotating facts when the model carries them, else the strip.
    val chipFacts = rotFacts(m, 3) ?: strip
    val chipCount = chipFacts?.length() ?: 0
    if (chipCount > 0 && chipFacts != null) {
      var fx = x0
      val sy = y0 + barH + 6f
      for (i in 0 until min(3, chipCount)) {
        val t = chipFacts.getJSONObject(i).optString("text")
        val wChip = factW(t, 13f) + 16f
        fill(Color.argb(209, 10, 16, 34))
        canvas.drawRoundRect(RectF(fx, sy, fx + wChip, sy + 18f), 3f, 3f, paint)
        drawFact(t, fx + 8f, sy + 13.5f, 13f, Color.rgb(232, 238, 248), accent)
        fx += wChip + 6f
      }
    }
    return y0
  }

  /**
   * Glass League: one full-width dark-glass bar, rounded, with ringed team discs, a
   * huge score, the batters in the middle, the fielding side and the bowler on the
   * right, and the rates and match title as pills along the bottom. FAISAL asked for
   * it slimmer than the first demo, so the vertical padding is trimmed (10 at the top
   * and bottom, the pills hugging the row above) while the content keeps its size.
   * Flat — no gradients, no shadows.
   */
  private fun drawGlassLeague(m: JSONObject): Float {
    val p = m.optJSONObject("palette") ?: return 0f
    val bg = colorCss(p.optString("bg"), Color.argb(199, 9, 15, 33))
    val panel = colorCss(p.optString("panel"), Color.argb(23, 255, 255, 255))
    val ink = color(p.optString("text"))
    val muted = color(p.optString("muted"), Color.LTGRAY)
    val accent = color(p.optString("accent"), Color.rgb(255, 201, 60))
    val team = m.optJSONObject("team")
    val teamColour = color(team?.optString("colour"), Color.RED)
    val oppColour = color(m.optString("opponentColour"), Color.RED)
    val strip = m.optJSONArray("strip")
    val stripCount = strip?.length() ?: 0
    val title = optStr(m, "title") ?: ""
    val hasPills = stripCount > 0 || (m.optJSONArray("facts")?.length() ?: 0) > 0 || title.isNotBlank()

    val padX = 30f
    val padTop = 10f
    val contentH = 96f
    val pillsH = if (hasPills) 43f else 0f
    val totalH = padTop + contentH + pillsH + 10f
    val x0 = 28f
    val w = W - 56f
    val y0 = H - 30f - totalH
    val top = y0 + padTop

    fill(bg)
    canvas.drawRoundRect(RectF(x0, y0, x0 + w, y0 + totalH), 18f, 18f, paint)
    paint.reset()
    paint.isAntiAlias = true
    paint.style = Paint.Style.STROKE
    paint.strokeWidth = 1f
    paint.color = Color.argb(33, 255, 255, 255)
    canvas.drawRoundRect(RectF(x0, y0, x0 + w, y0 + totalH), 18f, 18f, paint)

    // Batting disc + name + huge score.
    val cy = top + 48f
    teamDisc(x0 + padX + 31f, cy, 31f, teamColour, team?.optString("short") ?: "", team?.optString("logo"), logoTeamBmp)
    val scoreX = x0 + padX + 62f + 20f
    text(14f, heavy, Color.rgb(185, 199, 222))
    paint.letterSpacing = 0.12f
    canvas.drawText(fit((team?.optString("name") ?: "").uppercase(), 300f), scoreX, top + 22f, paint)
    val scoreText = m.optString("score").replace('-', '/')
    text(54f, heavy, ink)
    canvas.drawText(scoreText, scoreX, top + 76f, paint)
    val scoreW = paint.measureText(scoreText)
    val oversPart = "${m.optString("overs").substringBefore(" / ")} ov"
    text(20f, heavy, muted)
    canvas.drawText(oversPart, scoreX + scoreW + 10f, top + 76f, paint)
    val oversW = paint.measureText(oversPart)
    // The flip: the score zone (name, score, overs) becomes the event banner.
    flipEvent(m)?.let { flipWord(RectF(scoreX - 12f, top - 4f, scoreX + scoreW + oversW + 26f, top + contentH + 4f), it) }

    // Batters.
    val batters = m.optJSONArray("batters")
    var nameW = 0f
    var runsW = 0f
    var ballsW = 0f
    for (i in 0 until (batters?.length() ?: 0)) {
      val b = batters!!.getJSONObject(i)
      text(19f, heavy, Color.WHITE)
      nameW = max(nameW, paint.measureText(b.optString("name").uppercase()) + if (b.optBoolean("onStrike")) 14f else 0f)
      text(20f, heavy, Color.WHITE)
      runsW = max(runsW, paint.measureText(b.optInt("runs").toString()))
      text(14f, normal, Color.WHITE)
      ballsW = max(ballsW, paint.measureText("(${b.optInt("balls")})"))
    }
    val batsX = scoreX + scoreW + oversW + 10f + 64f
    val batsRight = batsX + nameW + 10f + runsW + 8f + ballsW
    for (i in 0 until (batters?.length() ?: 0)) {
      val b = batters!!.getJSONObject(i)
      val y = top + 38f + i * 32f
      val onStrike = b.optBoolean("onStrike")
      text(14f, normal, Color.rgb(147, 166, 196), Paint.Align.RIGHT)
      canvas.drawText("(${b.optInt("balls")})", batsRight, y, paint)
      text(20f, heavy, Color.WHITE, Paint.Align.RIGHT)
      canvas.drawText(b.optInt("runs").toString(), batsRight - ballsW - 8f, y, paint)
      text(19f, if (onStrike) heavy else normal, if (onStrike) Color.WHITE else Color.rgb(199, 210, 228))
      val nm = fit(b.optString("name").uppercase(), nameW)
      canvas.drawText(nm, batsX, y, paint)
      if (onStrike) {
        val nw = paint.measureText(nm)
        text(19f, heavy, accent)
        canvas.drawText("*", batsX + nw + 4f, y, paint)
      }
    }

    // Bowler block (right) — sized first so the fielding block can sit left of it.
    val bowler = m.optJSONObject("bowler")
    val bowlerName = (bowler?.optString("name") ?: optStr(m, "opponentName") ?: "").uppercase()
    val figures = (bowler?.optString("figures") ?: "").replace(")", " ov)")
    val chips = m.optJSONArray("chips")
    val n = chips?.length() ?: 0
    val shown = min(n, 6)
    text(18f, heavy, Color.WHITE)
    var bowlW = paint.measureText(bowlerName)
    if (figures.isNotEmpty()) {
      text(15f, heavy, accent)
      bowlW = max(bowlW, paint.measureText(figures))
    }
    bowlW = max(bowlW, shown * 32f - 6f)
    val bowlX = x0 + w - padX - bowlW
    text(11f, heavy, Color.rgb(126, 146, 180))
    paint.letterSpacing = 0.18f
    canvas.drawText("BOWLING", bowlX, top + 11f, paint)
    val gSlide = if (bowlerT >= 0f && bowlerT < 1f) (1f - bowlerT) * 26f else 0f
    bowlerPulse(bowlX - 6f + gSlide, top + 16f, bowlW + 12f, 46f, accent)
    text(18f, heavy, Color.WHITE)
    canvas.drawText(fit(bowlerName, bowlW), bowlX + gSlide, top + 34f, paint)
    if (figures.isNotEmpty()) {
      text(15f, heavy, accent)
      canvas.drawText(figures, bowlX, top + 55f, paint)
    }
    var cx = bowlX + 13f
    val from = max(0, n - shown)
    for (i in from until n) {
      ballDisc(chips!!.getJSONObject(i), cx, top + 80f, 13f, i == n - 1, Color.argb(41, 255, 255, 255), p)
      cx += 32f
    }

    // Fielding side: name + state right-aligned against its disc, left of the bowler.
    val oppScore = optStr(m, "opponentScore")
    val oppState = if (oppScore != null) "$oppScore (${optStr(m, "opponentOvers") ?: ""})" else "YET TO BAT"
    val vsDiscX = bowlX - 56f - 23f
    teamDisc(vsDiscX, cy, 23f, oppColour, m.optString("opponent"), m.optString("opponentLogo"), logoOppBmp)
    text(15f, heavy, Color.rgb(185, 199, 222), Paint.Align.RIGHT)
    paint.letterSpacing = 0.08f
    canvas.drawText(fit((optStr(m, "opponentName") ?: "").uppercase(), vsDiscX - batsRight - 40f), vsDiscX - 14f, top + 42f, paint)
    text(13f, heavy, Color.rgb(126, 146, 180), Paint.Align.RIGHT)
    canvas.drawText(oppState, vsDiscX - 14f, top + 62f, paint)

    // Pills along the bottom: the rates, then the match title outlined on the right.
    if (hasPills) {
      val divY = top + contentH + 8f
      fill(Color.argb(26, 255, 255, 255))
      canvas.drawRect(x0 + padX, divY, x0 + w - padX, divY + 1f, paint)
      val py = divY + 8f
      var fx = x0 + padX
      val pillFacts = rotFacts(m, 2) ?: strip
      val pillCount = pillFacts?.length() ?: 0
      if (pillFacts != null) {
        for (i in 0 until min(2, pillCount)) {
          val t = pillFacts.getJSONObject(i).optString("text")
          val pw = factW(t, 13f) + 22f
          fill(panel)
          canvas.drawRoundRect(RectF(fx, py, fx + pw, py + 26f), 13f, 13f, paint)
          drawFact(t, fx + 11f, py + 17.5f, 13f, Color.rgb(220, 230, 245), accent)
          fx += pw + 8f
        }
      }
      if (title.isNotBlank()) {
        text(12.5f, heavy, muted)
        val tw = min(paint.measureText(title.uppercase()), 320f)
        val tx = x0 + w - padX - tw - 22f
        paint.reset()
        paint.isAntiAlias = true
        paint.style = Paint.Style.STROKE
        paint.strokeWidth = 1f
        paint.color = Color.argb(41, 255, 255, 255)
        canvas.drawRoundRect(RectF(tx, py, tx + tw + 22f, py + 26f), 13f, 13f, paint)
        text(12.5f, heavy, muted)
        canvas.drawText(fit(title.uppercase(), 320f), tx + 11f, py + 17f, paint)
      }
    }
    return y0
  }

  /**
   * Grand Broadcast: the full TV strap, edge to edge in two tiers — the match strip
   * (both teams with their discs, the title and venue centred, a red rule under it)
   * over the play tier (big score and overs, batters, bowler, this over, the rates).
   * Flat — no gradients, no shadows.
   */
  private fun drawGrand(m: JSONObject): Float {
    val p = m.optJSONObject("palette") ?: return 0f
    val bg = colorCss(p.optString("bg"), Color.rgb(13, 23, 48))
    val panel = colorCss(p.optString("panel"), Color.rgb(19, 31, 66))
    val ink = color(p.optString("text"))
    val accent = color(p.optString("accent"), Color.rgb(255, 201, 60))
    val team = m.optJSONObject("team")
    val teamColour = color(team?.optString("colour"), Color.RED)
    val oppColour = color(m.optString("opponentColour"), Color.RED)
    val title = optStr(m, "title") ?: ""
    val venue = optStr(m, "venue") ?: ""

    val stripH = 62f
    val playH = 82f
    val y0 = H - (stripH + 3f + playH)
    val w = W.toFloat()

    // Match strip.
    fill(bg)
    canvas.drawRect(0f, y0, w, y0 + stripH, paint)
    val scy = y0 + stripH / 2
    teamDisc(54f, scy, 20f, teamColour, team?.optString("short") ?: "", team?.optString("logo"), logoTeamBmp)
    text(18f, heavy, ink)
    canvas.drawText(fit((team?.optString("name") ?: "").uppercase(), 300f), 86f, y0 + 28f, paint)
    val scoreText = m.optString("score").replace('-', '/')
    text(17f, heavy, accent)
    canvas.drawText(scoreText, 86f, y0 + 50f, paint)
    val sw = paint.measureText(scoreText)
    text(12.5f, heavy, Color.rgb(159, 176, 201))
    canvas.drawText("(${m.optString("overs").substringBefore(" / ")} ov)", 86f + sw + 8f, y0 + 50f, paint)
    if (title.isNotBlank()) {
      text(17f, heavy, ink, Paint.Align.CENTER)
      paint.letterSpacing = 0.22f
      canvas.drawText(fit(title.uppercase(), 440f), w / 2, y0 + 30f, paint)
    }
    if (venue.isNotBlank()) {
      text(12.5f, heavy, Color.rgb(143, 163, 196), Paint.Align.CENTER)
      paint.letterSpacing = 0.12f
      canvas.drawText(fit(venue.uppercase(), 440f), w / 2, y0 + 52f, paint)
    }
    val oppScore = optStr(m, "opponentScore")
    val oppState = if (oppScore != null) "$oppScore (${optStr(m, "opponentOvers") ?: ""})" else "YET TO BAT"
    teamDisc(w - 54f, scy, 20f, oppColour, m.optString("opponent"), m.optString("opponentLogo"), logoOppBmp)
    text(18f, heavy, ink, Paint.Align.RIGHT)
    canvas.drawText(fit((optStr(m, "opponentName") ?: "").uppercase(), 300f), w - 86f, y0 + 28f, paint)
    text(12.5f, heavy, if (oppScore != null) accent else Color.rgb(143, 163, 196), Paint.Align.RIGHT)
    canvas.drawText(oppState, w - 86f, y0 + 50f, paint)
    fill(Color.rgb(209, 15, 37))
    canvas.drawRect(0f, y0 + stripH, w, y0 + stripH + 3f, paint)

    // Play tier.
    val py = y0 + stripH + 3f
    fill(panel)
    canvas.drawRect(0f, py, w, py + playH, paint)
    val cy = py + playH / 2
    text(44f, heavy, ink)
    canvas.drawText(scoreText, 34f, cy + 16f, paint)
    val bigW = paint.measureText(scoreText)
    val metaX = 34f + bigW + 18f
    text(13f, heavy, Color.rgb(185, 199, 222))
    canvas.drawText("OVERS", metaX, cy - 4f, paint)
    text(15f, heavy, accent)
    canvas.drawText(m.optString("overs"), metaX, cy + 16f, paint)
    val metaW = paint.measureText(m.optString("overs"))
    var divX = metaX + metaW + 24f
    // The flip: the play tier's score zone becomes the event banner.
    flipEvent(m)?.let { flipWord(RectF(16f, py, divX - 10f, py + playH), it) }
    fill(Color.argb(36, 255, 255, 255))
    canvas.drawRect(divX, py + 14f, divX + 1.5f, py + playH - 14f, paint)

    // Batters.
    val batters = m.optJSONArray("batters")
    var nameW = 0f
    var runsW = 0f
    var ballsW = 0f
    for (i in 0 until (batters?.length() ?: 0)) {
      val b = batters!!.getJSONObject(i)
      text(20f, heavy, Color.WHITE)
      nameW = max(nameW, paint.measureText(b.optString("name").uppercase()) + if (b.optBoolean("onStrike")) 14f else 0f)
      text(21f, heavy, Color.WHITE)
      runsW = max(runsW, paint.measureText(b.optInt("runs").toString()))
      text(15f, normal, Color.WHITE)
      ballsW = max(ballsW, paint.measureText("(${b.optInt("balls")})"))
    }
    val batsX = divX + 24f
    val batsRight = batsX + nameW + 10f + runsW + 8f + ballsW
    for (i in 0 until (batters?.length() ?: 0)) {
      val b = batters!!.getJSONObject(i)
      val y = cy - 8f + i * 30f
      val onStrike = b.optBoolean("onStrike")
      text(15f, normal, Color.rgb(147, 166, 196), Paint.Align.RIGHT)
      canvas.drawText("(${b.optInt("balls")})", batsRight, y, paint)
      text(21f, heavy, Color.WHITE, Paint.Align.RIGHT)
      canvas.drawText(b.optInt("runs").toString(), batsRight - ballsW - 8f, y, paint)
      text(20f, if (onStrike) heavy else normal, if (onStrike) Color.WHITE else Color.rgb(199, 210, 228))
      val nm = fit(b.optString("name").uppercase(), nameW)
      canvas.drawText(nm, batsX, y, paint)
      if (onStrike) {
        val nw = paint.measureText(nm)
        text(20f, heavy, accent)
        canvas.drawText("*", batsX + nw + 4f, y, paint)
      }
    }
    divX = batsRight + 24f
    fill(Color.argb(36, 255, 255, 255))
    canvas.drawRect(divX, py + 14f, divX + 1.5f, py + playH - 14f, paint)

    // Bowler.
    val bowler = m.optJSONObject("bowler")
    val bowlerName = (bowler?.optString("name") ?: optStr(m, "opponentName") ?: "").uppercase()
    val figures = bowler?.optString("figures") ?: ""
    val bowlX = divX + 24f
    text(11f, heavy, Color.rgb(126, 146, 180))
    paint.letterSpacing = 0.18f
    canvas.drawText("BOWLING", bowlX, py + 24f, paint)
    val dSlide = if (bowlerT >= 0f && bowlerT < 1f) (1f - bowlerT) * 26f else 0f
    bowlerPulse(bowlX - 6f + dSlide, py + 30f, 222f, 46f, accent)
    text(19f, heavy, Color.WHITE)
    canvas.drawText(fit(bowlerName, 210f), bowlX + dSlide, py + 48f, paint)
    if (figures.isNotEmpty()) {
      text(16f, heavy, accent)
      canvas.drawText(figures, bowlX, py + 70f, paint)
    }

    // This over + the rates, right-aligned.
    text(11f, heavy, Color.rgb(126, 146, 180), Paint.Align.RIGHT)
    paint.letterSpacing = 0.18f
    canvas.drawText("THIS OVER", w - 34f, py + 24f, paint)
    val chips = m.optJSONArray("chips")
    val n = chips?.length() ?: 0
    val shown = min(n, 6)
    var cx = w - 34f - (shown * 32f - 6f) + 13f
    val from = max(0, n - shown)
    for (i in from until n) {
      ballDisc(chips!!.getJSONObject(i), cx, py + 44f, 13f, i == n - 1, Color.rgb(34, 51, 92), p)
      cx += 32f
    }
    val crr = optStr(m, "crr")
    val pship = optStr(m, "partnership")
    val grandFacts = rotFacts(m, 2)
    if (grandFacts != null) {
      // The rotating pair, in the rates line's style: labels pale, values white.
      val parts = mutableListOf<Pair<String, Boolean>>()
      for (i in 0 until grandFacts.length()) {
        val f = grandFacts.getJSONObject(i)
        if (i > 0) parts.add("  ·  " to false)
        parts.add("${f.optString("label")} " to false)
        parts.add(f.optString("value") to true)
      }
      var total = 0f
      for ((t, bold) in parts) {
        text(14f, if (bold) heavy else normal, Color.WHITE)
        total += paint.measureText(t)
      }
      var rx = w - 34f - total
      for ((t, bold) in parts) {
        text(14f, if (bold) heavy else normal, if (bold) Color.WHITE else Color.rgb(185, 199, 222))
        canvas.drawText(t, rx, py + 72f, paint)
        rx += paint.measureText(t)
      }
    } else if (crr != null || pship != null) {
      // "CRR 8.00 · P'SHIP 56 (34)": labels pale, values white, right-aligned as one line.
      val parts = mutableListOf<Pair<String, Boolean>>()
      if (crr != null) {
        parts.add("CRR " to false)
        parts.add(crr to true)
      }
      if (crr != null && pship != null) parts.add("  ·  " to false)
      if (pship != null) {
        parts.add("P'SHIP " to false)
        parts.add(pship to true)
      }
      var total = 0f
      for ((t, bold) in parts) {
        text(14f, if (bold) heavy else normal, Color.WHITE)
        total += paint.measureText(t)
      }
      var rx = w - 34f - total
      for ((t, bold) in parts) {
        text(14f, if (bold) heavy else normal, if (bold) Color.WHITE else Color.rgb(185, 199, 222))
        canvas.drawText(t, rx, py + 72f, paint)
        rx += paint.measureText(t)
      }
    } else {
      val strip = m.optJSONArray("strip")
      if ((strip?.length() ?: 0) > 0) {
        text(14f, heavy, Color.rgb(185, 199, 222), Paint.Align.RIGHT)
        canvas.drawText(fit(strip!!.getJSONObject(0).optString("text").uppercase(), 340f), w - 34f, py + 72f, paint)
      }
    }
    return y0
  }

  /**
   * The broadcast-bold team colour for the PSL bar: hue untouched, saturation
   * raised to at least 0.52 (a true grey stays grey), lightness pulled into
   * 0.40…0.56 — the identical math to broadcastColour in src/design/themes.ts,
   * so this bar and the app's bar agree on the colour they show. Render-time
   * only: the team's stored colour is never rewritten.
   */
  /**
   * 3D Depth: a raised slab lit from above, the score sunk in a recessed well, a
   * shallow raised plate for the title and facts, the bowler on the slab's face,
   * extruded discs standing proud at both ends, and the batsmen on floating pills
   * hung under the slab. Mirrors Depth3d in ScoreBar.tsx.
   */
  private fun drawDepth3d(m: JSONObject): Float {
    val p = m.optJSONObject("palette") ?: return 0f
    val bg = color(p.optString("bg"), Color.rgb(16, 30, 60))
    val panel = color(p.optString("panel"), Color.rgb(10, 19, 40))
    val ink = color(p.optString("text"))
    val muted = color(p.optString("muted"), Color.rgb(169, 186, 214))
    val accent = color(p.optString("accent"), Color.rgb(255, 201, 60))
    val team = m.optJSONObject("team")
    val teamColour = color(team?.optString("colour"), Color.RED)
    val oppColour = color(m.optString("opponentColour"), Color.RED)

    // The slab: light from above, a shaded foot, its own soft shadow on the picture.
    val slab = RectF(58f, 578f, 1222f, 670f)
    fill(bg)
    paint.setShadowLayer(24f, 0f, 10f, Color.argb(128, 0, 0, 0))
    canvas.drawRoundRect(slab, 16f, 16f, paint)
    paint.clearShadowLayer()
    gradRoundRect(slab, 16f, shade(bg, 0.13f), bg, shade(bg, -0.10f))
    bevelLines(slab, 16f)

    // The recessed score well; the flip fills it and the recess lines stay over it.
    val well = RectF(168f, 589f, 448f, 659f)
    val ev = flipEvent(m)
    if (ev != null) {
      canvas.save()
      canvas.clipPath(Path().apply { addRoundRect(well, 12f, 12f, Path.Direction.CW) })
      flipWord(well, ev)
      canvas.restore()
    } else {
      fill(panel)
      canvas.drawRoundRect(well, 12f, 12f, paint)
      text(13.5f, heavy, muted)
      paint.letterSpacing = 0.14f
      canvas.drawText(fit((team?.optString("name") ?: "").uppercase(), 250f), 184f, 614f, paint)
      val scoreText = m.optString("score").replace('-', '/')
      text(46f, heavy, ink)
      canvas.drawText(scoreText, 184f, 652f, paint)
      val sw = paint.measureText(scoreText)
      text(18f, heavy, muted)
      canvas.drawText("${m.optString("overs").substringBefore(" / ")} ov", 184f + sw + 10f, 652f, paint)
    }
    wellLines(well, 12f)

    // The raised centre plate: the title and the rotating facts.
    val plate = RectF(464f, 592f, 724f, 656f)
    fill(Color.argb(13, 255, 255, 255))
    canvas.drawRoundRect(plate, 10f, 10f, paint)
    strokeRoundRect(plate, 10f, Color.argb(23, 255, 255, 255), 1f)
    val title = optStr(m, "title")
    if (title != null) {
      text(15f, heavy, ink)
      paint.letterSpacing = 0.14f
      canvas.drawText(fit(title.uppercase(), 232f), 478f, 618f, paint)
      factLine(m, 2, 478f, 642f, 14.5f, muted, Color.WHITE, 710f)
    } else {
      factLine(m, 2, 478f, 632f, 15f, muted, Color.WHITE, 710f)
    }

    // The bowler on the slab's face.
    bowler3d(m, 740f, 592f, accent, p, Color.rgb(126, 146, 180))

    // The extruded discs closing both ends.
    disc3d(96f, 624f, 54f, teamColour, team?.optString("short") ?: "", team?.optString("logo"), logoTeamBmp)
    disc3d(1184f, 624f, 54f, oppColour, m.optString("opponent"), m.optString("opponentLogo"), logoOppBmp)

    // The batsmen on floating pills under the slab; the side chips at the right.
    val batters = m.optJSONArray("batters")
    var px = 168f
    for (i in 0 until (batters?.length() ?: 0)) {
      px += batterPill(batters!!.getJSONObject(i), px, 662f, accent) + 10f
    }
    sideChips(m, 664f, 1112f, accent, muted)
    return 570f
  }

  /**
   * Glass Stack: three translucent glass plates with air between them — a back
   * plate peeking above, the front plate carrying the play, and the score on its
   * own smaller plate lifted in front of both, each with its own shadow and a
   * chrome light line along its top. Mirrors GlassStack in ScoreBar.tsx.
   */
  private fun drawGlassStack(m: JSONObject): Float {
    val p = m.optJSONObject("palette") ?: return 0f
    val ink = color(p.optString("text"))
    val muted = color(p.optString("muted"), Color.rgb(199, 208, 224))
    val accent = color(p.optString("accent"), Color.rgb(255, 201, 60))
    val team = m.optJSONObject("team")
    val teamColour = color(team?.optString("colour"), Color.RED)
    val oppColour = color(m.optString("opponentColour"), Color.RED)

    // The back plate, peeking above the front one: the SAME navy glass as
    // the front plate, one modest step lighter and fainter (FAISAL,
    // 2026-12-09: a pale blue-grey back plate read as a new card pasted
    // behind, not as depth — the depth is the offset, the shadow it casts
    // and its lit top edge, not a colour jump). The RN bar and the web
    // canvas carry the same step.
    val back = RectF(44f, 562f, 1236f, 646f)
    fill(Color.argb(110, 33, 48, 80))
    paint.setShadowLayer(14f, 0f, 6f, Color.argb(90, 0, 0, 0))
    canvas.drawRoundRect(back, 16f, 16f, paint)
    paint.clearShadowLayer()
    gradRoundRect(back, 16f, Color.argb(135, 48, 66, 108), Color.argb(110, 33, 48, 80), Color.argb(92, 26, 39, 66))
    strokeRoundRect(back, 16f, Color.argb(77, 255, 255, 255), 1f)
    chromeLine(110f, 1170f, 563f)

    // The front plate: the deep step of the three, so the pale back plate
    // above it and the lifted score plate in front both separate from it.
    val front = RectF(28f, 574f, 1252f, 674f)
    fill(Color.argb(216, 8, 13, 28))
    paint.setShadowLayer(20f, 0f, 9f, Color.argb(115, 0, 0, 0))
    canvas.drawRoundRect(front, 16f, 16f, paint)
    paint.clearShadowLayer()
    paint.reset()
    paint.isAntiAlias = true
    paint.shader = LinearGradient(0f, 574f, 0f, 674f, intArrayOf(Color.argb(235, 13, 20, 40), Color.argb(222, 5, 8, 18)), null, Shader.TileMode.CLAMP)
    canvas.drawRoundRect(front, 16f, 16f, paint)
    paint.shader = null
    strokeRoundRect(front, 16f, Color.argb(66, 255, 255, 255), 1f)
    chromeLine(90f, 1190f, 575f)
    bevelLines(front, 16f)

    // The play on the front plate — at the stepped-up measure (FAISAL,
    // 2026-12-09: the names and figures grow ~25% so they read at stream
    // scale; the score plate below keeps its designed sizes).
    val batsRight = batters3d(m, 286f, 610f, accent, 24f, 25f, 17f, 37f)
    val bowlX = 1252f - 28f - bowlerWidth(m, 24f, 20f)
    bowler3d(m, bowlX, 582f, accent, p, Color.rgb(140, 158, 189), 13f, 24f, 20f)
    val oppDiscX = bowlX - 52f
    disc3d(oppDiscX, 624f, 27f, oppColour, m.optString("opponent"), m.optString("opponentLogo"), logoOppBmp)
    val oppName = (optStr(m, "opponentName") ?: "").uppercase()
    val oppScore = optStr(m, "opponentScore")
    val oppState = if (oppScore != null) "$oppScore (${optStr(m, "opponentOvers") ?: ""})" else "YET TO BAT"
    // The fielding side's name rides on a chip in its own colour, bold — the
    // team names are the anchors of their plates (FAISAL, 2026-12-09).
    val oppFitted = fit(oppName, oppDiscX - 40f - batsRight - 30f)
    text(18f, heavy, Color.WHITE)
    val oppNameW = paint.measureText(oppFitted)
    val oppChipC = broadcast(oppColour)
    fill(oppChipC)
    canvas.drawRoundRect(RectF(oppDiscX - 48f - oppNameW, 596f, oppDiscX - 32f, 625f), 14f, 14f, paint)
    text(18f, heavy, readableOn(oppChipC), Paint.Align.RIGHT)
    canvas.drawText(oppFitted, oppDiscX - 40f, 618f, paint)
    text(15.5f, heavy, muted, Paint.Align.RIGHT)
    canvas.drawText(oppState, oppDiscX - 40f, 644f, paint)

    // The score plate, lifted in front of the other two on its own shadow.
    val plate = RectF(28f, 558f, 262f, 678f)
    fill(Color.rgb(22, 35, 63))
    paint.setShadowLayer(24f, 0f, 11f, Color.argb(140, 0, 0, 0))
    canvas.drawRoundRect(plate, 14f, 14f, paint)
    paint.clearShadowLayer()
    gradRoundRect(plate, 14f, Color.rgb(31, 47, 80), Color.rgb(22, 35, 63), Color.rgb(13, 21, 40))
    strokeRoundRect(plate, 14f, Color.argb(64, 255, 255, 255), 1f)
    chromeLine(70f, 220f, 559f)
    disc3d(70f, 592f, 21f, teamColour, team?.optString("short") ?: "", team?.optString("logo"), logoTeamBmp)
    val ev = flipEvent(m)
    if (ev != null) {
      // Only the score line flips; logo + name chip stay (all-designs audit).
      val teamFitted = fit((team?.optString("name") ?: "").uppercase(), 132f)
      text(17.5f, heavy, Color.WHITE)
      paint.letterSpacing = 0.1f
      val teamNameW = paint.measureText(teamFitted)
      val teamChipC = broadcast(teamColour)
      fill(teamChipC)
      canvas.drawRoundRect(RectF(96f, 578f, 96f + teamNameW + 18f, 604f), 13f, 13f, paint)
      text(17.5f, heavy, readableOn(teamChipC))
      paint.letterSpacing = 0.1f
      canvas.drawText(teamFitted, 105f, 600f, paint)
      val zone = RectF(36f, 612f, 254f, 670f)
      canvas.save()
      canvas.clipPath(Path().apply { addRoundRect(RectF(36f, 566f, 254f, 670f), 12f, 12f, Path.Direction.CW) })
      flipWord(zone, ev)
      canvas.restore()
    } else {
      // The batting side's name on a chip in its own colour, bold — the
      // plate's anchor (FAISAL, 2026-12-09). The score beside/below it keeps
      // its designed size.
      val teamFitted = fit((team?.optString("name") ?: "").uppercase(), 132f)
      text(17.5f, heavy, Color.WHITE)
      paint.letterSpacing = 0.1f
      val teamNameW = paint.measureText(teamFitted)
      val teamChipC = broadcast(teamColour)
      fill(teamChipC)
      canvas.drawRoundRect(RectF(96f, 578f, 96f + teamNameW + 18f, 604f), 13f, 13f, paint)
      text(17.5f, heavy, readableOn(teamChipC))
      paint.letterSpacing = 0.1f
      canvas.drawText(teamFitted, 105f, 600f, paint)
      val scoreText = m.optString("score").replace('-', '/')
      text(46f, heavy, ink)
      canvas.drawText(scoreText, 44f, 654f, paint)
      val sw = paint.measureText(scoreText)
      text(17f, heavy, muted)
      canvas.drawText("${m.optString("overs").substringBefore(" / ")} ov", 44f + sw + 9f, 654f, paint)
    }

    // The fact pills floating below, the title pill closing the row.
    val facts = rotFacts(m, 2) ?: factsAsStrip(m, 2)
    if (facts != null) {
      var fx = 28f
      for (i in 0 until facts.length()) {
        val t = facts.getJSONObject(i).optString("text")
        if (t.isEmpty()) continue
        val w = factW(t, 14.5f) + 22f
        fill(Color.argb(26, 255, 255, 255))
        canvas.drawRoundRect(RectF(fx, 690f, fx + w, 716f), 13f, 13f, paint)
        strokeRoundRect(RectF(fx, 690f, fx + w, 716f), 13f, Color.argb(41, 255, 255, 255), 1f)
        drawFact(t, fx + 11f, 707.5f, 14.5f, Color.rgb(220, 230, 245), accent)
        fx += w + 8f
      }
    }
    val title = optStr(m, "title")
    if (title != null) {
      text(14.5f, heavy, Color.rgb(230, 238, 250), Paint.Align.RIGHT)
      paint.letterSpacing = 0.16f
      val tw = paint.measureText(title.uppercase()) + 22f
      val tx = 1252f - tw
      fill(Color.argb(20, 255, 255, 255))
      canvas.drawRoundRect(RectF(tx, 690f, 1252f, 716f), 13f, 13f, paint)
      strokeRoundRect(RectF(tx, 690f, 1252f, 716f), 13f, Color.argb(41, 255, 255, 255), 1f)
      canvas.drawText(fit(title.uppercase(), tw - 22f), 1252f - 11f, 707.5f, paint)
    }
    return 558f
  }

  /**
   * Metal Shield: a brushed-steel slab with a team-colour inlay stripe along its
   * top, the score engraved in a steel-rimmed recess, the play on the metal face,
   * and true shield badges — steel rim, team-colour face — standing proud at both
   * ends. Mirrors MetalShield in ScoreBar.tsx.
   */
  private fun drawMetalShield(m: JSONObject): Float {
    val p = m.optJSONObject("palette") ?: return 0f
    val bg = color(p.optString("bg"), Color.rgb(46, 52, 64))
    val panel = color(p.optString("panel"), Color.rgb(28, 33, 43))
    val ink = color(p.optString("text"))
    val muted = color(p.optString("muted"), Color.rgb(185, 194, 208))
    val accent = color(p.optString("accent"), Color.rgb(255, 201, 60))
    val team = m.optJSONObject("team")
    val teamColour = color(team?.optString("colour"), Color.RED)
    val oppColour = color(m.optString("opponentColour"), Color.RED)

    // The steel slab.
    val slab = RectF(58f, 584f, 1222f, 676f)
    fill(bg)
    paint.setShadowLayer(22f, 0f, 9f, Color.argb(122, 0, 0, 0))
    canvas.drawRoundRect(slab, 14f, 14f, paint)
    paint.clearShadowLayer()
    gradRoundRect(slab, 14f, shade(bg, 0.26f), bg, shade(bg, -0.16f))
    bevelLines(slab, 14f)
    // The team-colour inlay stripe and the light line under it.
    fill(broadcast(teamColour))
    canvas.drawRect(RectF(150f, 584f, 1130f, 589f), paint)
    fill(Color.argb(89, 255, 255, 255))
    canvas.drawRect(RectF(150f, 589f, 1130f, 590.5f), paint)

    // The engraved score plate: a steel rim around the recess.
    val rim = RectF(166f, 595f, 446f, 665f)
    fill(shade(bg, -0.28f))
    canvas.drawRoundRect(rim, 10f, 10f, paint)
    strokeRoundRect(rim, 10f, Color.argb(51, 255, 255, 255), 1f)
    val well = RectF(169f, 598f, 443f, 662f)
    val ev = flipEvent(m)
    if (ev != null) {
      canvas.save()
      canvas.clipPath(Path().apply { addRoundRect(well, 8f, 8f, Path.Direction.CW) })
      flipWord(well, ev)
      canvas.restore()
    } else {
      fill(panel)
      canvas.drawRoundRect(well, 8f, 8f, paint)
      text(13.5f, heavy, muted)
      paint.letterSpacing = 0.14f
      canvas.drawText(fit((team?.optString("name") ?: "").uppercase(), 240f), 185f, 623f, paint)
      val scoreText = m.optString("score").replace('-', '/')
      text(46f, heavy, ink)
      canvas.drawText(scoreText, 185f, 655f, paint)
      val sw = paint.measureText(scoreText)
      text(18f, heavy, muted)
      canvas.drawText("${m.optString("overs").substringBefore(" / ")} ov", 185f + sw + 10f, 655f, paint)
    }
    wellLines(well, 8f)
    // The rim's rivets.
    fill(Color.argb(89, 255, 255, 255))
    canvas.drawCircle(456f, 602f, 3f, paint)
    canvas.drawCircle(456f, 658f, 3f, paint)

    // The play on the metal face.
    batters3d(m, 470f, 620f, accent)
    bowler3d(m, 824f, 586f, accent, p, Color.rgb(138, 148, 166))

    // The shields standing proud at both ends.
    shield3d(104f, 573f, 92f, 122f, teamColour, team?.optString("short") ?: "", team?.optString("logo"), logoTeamBmp)
    shield3d(1176f, 573f, 92f, 122f, oppColour, m.optString("opponent"), m.optString("opponentLogo"), logoOppBmp)

    // The fact chips and the side chips in the hanging row.
    val facts = rotFacts(m, 3) ?: factsAsStrip(m, 3)
    if (facts != null) {
      var fx = 166f
      for (i in 0 until facts.length()) {
        val t = facts.getJSONObject(i).optString("text")
        if (t.isEmpty()) continue
        val w = factW(t, 13.5f) + 16f
        fill(Color.argb(217, 10, 16, 34))
        canvas.drawRoundRect(RectF(fx, 684f, fx + w, 710f), 4f, 4f, paint)
        drawFact(t, fx + 8f, 701f, 13.5f, Color.rgb(232, 238, 248), accent)
        fx += w + 8f
      }
    }
    sideChips(m, 682f, 1112f, accent, muted)
    return 573f
  }

  /** A clay disc, mirroring ClayDisc in ScoreBar.tsx: a soft socket shade
   * behind the face (the pressed-in seat), the face a pastel-stepped gradient
   * lit from above, then the logo or the initials, and a gloss pool at the top. */
  private fun clayDisc(cx: Float, cy: Float, r: Float, colour: Int, short: String, logoPath: String?, resolved: Bitmap?) {
    val c = broadcast(colour)
    fill(Color.argb(51, 0, 0, 0))
    canvas.drawCircle(cx, cy + 3f, r + 5f, paint)
    paint.reset()
    paint.isAntiAlias = true
    paint.setShadowLayer(10f, 0f, 4f, Color.argb(89, 0, 0, 0))
    paint.shader = LinearGradient(cx, cy - r, cx, cy + r, intArrayOf(shade(c, 0.24f), c, shade(c, -0.10f)), null, Shader.TileMode.CLAMP)
    canvas.drawCircle(cx, cy, r, paint)
    paint.shader = null
    paint.clearShadowLayer()
    val bmp = badgeBitmap(logoPath, resolved)
    if (bmp != null) drawLogo(bmp, cx, cy, r * 0.72f) else {
      text(r * 0.56f, heavy, readableOn(c), Paint.Align.CENTER)
      canvas.drawText(fit(short.uppercase(), r * 1.6f), cx, cy + r * 0.20f, paint)
    }
    paint.reset()
    paint.isAntiAlias = true
    fill(Color.argb(77, 255, 255, 255))
    canvas.drawOval(RectF(cx - r * 0.60f, cy - r * 0.78f, cx + r * 0.60f, cy - r * 0.26f), paint)
    paint.reset()
    paint.isAntiAlias = true
  }

  /** One batter on a clay capsule, mirroring the Clay capsules in ScoreBar.tsx:
   * a plump pastel pill that grows with the name — never a cut name. Returns
   * the capsule's width. */
  private fun clayBatter(b: JSONObject, x: Float, y: Float, colour: Int): Float {
    val c = broadcast(colour)
    val ink = readableOn(shade(c, 0.28f))
    val onStrike = b.optBoolean("onStrike")
    val name = b.optString("name").uppercase()
    text(22f, heavy, ink)
    val nw = paint.measureText(name)
    val starW = if (onStrike) paint.measureText(" *") else 0f
    text(24f, heavy, ink)
    val rw = paint.measureText(b.optInt("runs").toString())
    text(16f, heavy, ink)
    val bw = paint.measureText("(${b.optInt("balls")})")
    val w = 40f + nw + starW + 10f + rw + 8f + bw
    val rect = RectF(x, y, x + w, y + 40f)
    fill(shade(c, 0.29f))
    paint.setShadowLayer(10f, 0f, 5f, Color.argb(128, 0, 0, 0))
    canvas.drawRoundRect(rect, 20f, 20f, paint)
    paint.clearShadowLayer()
    gradRoundRect(rect, 20f, shade(c, 0.40f), shade(c, 0.29f), shade(c, 0.19f))
    fill(Color.argb(102, 255, 255, 255))
    canvas.drawRoundRect(RectF(x + 16f, y + 3f, x + w - 16f, y + 8f), 2.5f, 2.5f, paint)
    var tx = x + 20f
    val base = y + 27f
    text(22f, heavy, ink)
    canvas.drawText(name, tx, base, paint)
    tx += nw
    if (onStrike) {
      text(22f, heavy, shade(c, -0.30f))
      canvas.drawText(" *", tx, base, paint)
      tx += starW
    }
    tx += 10f
    text(24f, heavy, ink)
    canvas.drawText(b.optInt("runs").toString(), tx, base, paint)
    tx += rw + 8f
    text(16f, heavy, ink)
    paint.alpha = 158
    canvas.drawText("(${b.optInt("balls")})", tx, base, paint)
    paint.alpha = 255
    return w
  }

  /**
   * Clay: a claymorphism bar — the replacement for the Prism FAISAL rejected
   * (2026-12-09), built to his word: a clay scoreboard with the text big. The
   * bar is one chunky, generously rounded clay slab in the batting team's
   * colour softened a pastel step, lit by a bright inner highlight along its
   * top edge and a soft deep shade along its foot. The team badges are thick
   * clay discs pressed into the slab's ends; the score rides a popped-out
   * clay panel in the full team colour at the left (the flip zone — the clay
   * shading stays over the flip); the facts ride the slab's face in big type;
   * the fielding side closes the right end. The batters and the bowler hang
   * below on clay capsules tucked under the slab, the chase banner on a clay
   * tablet in the capsules row. Mirrors Clay in ScoreBar.tsx.
   */
  private fun drawClay(m: JSONObject): Float {
    val p = m.optJSONObject("palette") ?: return 0f
    val accent = color(p.optString("accent"), Color.rgb(255, 201, 60))
    val team = m.optJSONObject("team")
    val teamColour = color(team?.optString("colour"), Color.RED)
    val oppColour = color(m.optString("opponentColour"), Color.RED)
    val tc = broadcast(teamColour)
    val oc = broadcast(oppColour)
    val slabInk = readableOn(shade(tc, 0.27f))
    val bowlInk = readableOn(shade(oc, 0.28f))

    // The capsules hang below the slab, drawn first: the popped-out score
    // panel tucks over their tops.
    val batters = m.optJSONArray("batters")
    var px = 196f
    for (i in 0 until (batters?.length() ?: 0)) {
      px += clayBatter(batters!!.getJSONObject(i), px, 656f, teamColour) + 12f
    }
    // The bowler capsule at the right: label and name over the over's balls.
    val bowler = m.optJSONObject("bowler")
    val bName = (bowler?.optString("name") ?: optStr(m, "opponentName") ?: "").uppercase()
    val bFig = bowler?.optString("figures") ?: ""
    text(22f, heavy, bowlInk)
    val bnw = paint.measureText(bName)
    text(20f, heavy, bowlInk)
    val bfw = if (bFig.isNotEmpty()) paint.measureText(bFig) + 12f else 0f
    text(10.5f, heavy, bowlInk)
    val blw = paint.measureText("BOWLING") + 10f
    val chips = m.optJSONArray("chips")
    val nChips = chips?.length() ?: 0
    val shown = min(nChips, 6)
    val ballsW = if (shown > 0) shown * 27f - 5f else 0f
    val capW = max(blw + bnw + bfw, ballsW) + 36f
    val bx = 1234f - capW
    val capRect = RectF(bx, 646f, 1234f, 702f)
    fill(shade(oc, 0.29f))
    paint.setShadowLayer(10f, 0f, 5f, Color.argb(128, 0, 0, 0))
    canvas.drawRoundRect(capRect, 28f, 28f, paint)
    paint.clearShadowLayer()
    gradRoundRect(capRect, 28f, shade(oc, 0.40f), shade(oc, 0.29f), shade(oc, 0.19f))
    fill(Color.argb(102, 255, 255, 255))
    canvas.drawRoundRect(RectF(bx + 16f, 649f, 1234f - 16f, 654f), 2.5f, 2.5f, paint)
    var btx = bx + 18f
    text(10.5f, heavy, bowlInk)
    paint.alpha = 179
    canvas.drawText("BOWLING", btx, 671f, paint)
    paint.alpha = 255
    btx += blw
    text(22f, heavy, bowlInk)
    canvas.drawText(bName, btx, 671f, paint)
    if (bFig.isNotEmpty()) {
      text(20f, heavy, bowlInk)
      canvas.drawText(bFig, btx + bnw + 12f, 671f, paint)
    }
    var ccx = bx + 29f
    for (i in max(0, nChips - shown) until nChips) {
      ballDisc(chips!!.getJSONObject(i), ccx, 688f, 11f, i == nChips - 1, Color.argb(41, 255, 255, 255), p)
      ccx += 27f
    }

    // The clay slab: a chunky rounded lump in the batting colour's pastel
    // step, bright along the top, soft shade along the foot.
    val slab = RectF(46f, 540f, 1234f, 644f)
    fill(shade(tc, 0.28f))
    paint.setShadowLayer(26f, 0f, 12f, Color.argb(128, 0, 0, 0))
    canvas.drawRoundRect(slab, 28f, 28f, paint)
    paint.clearShadowLayer()
    gradRoundRect(slab, 28f, shade(tc, 0.37f), shade(tc, 0.28f), shade(tc, 0.18f))
    canvas.save()
    canvas.clipPath(Path().apply { addRoundRect(slab, 28f, 28f, Path.Direction.CW) })
    fill(Color.argb(38, 0, 0, 0))
    canvas.drawRect(RectF(46f, 618f, 1234f, 644f), paint)
    canvas.restore()
    fill(Color.argb(82, 255, 255, 255))
    canvas.drawRoundRect(RectF(72f, 548f, 1208f, 560f), 6f, 6f, paint)

    // The facts on the slab's face, big; the title above them when there is one.
    val title = optStr(m, "title")
    if (title != null) {
      text(14.5f, heavy, slabInk)
      paint.alpha = 217
      canvas.drawText(fit(title.uppercase(), 380f), 572f, 580f, paint)
      paint.alpha = 255
      factLine(m, 2, 572f, 620f, 19f, slabInk, slabInk, 950f)
    } else {
      factLine(m, 2, 572f, 606f, 19f, slabInk, slabInk, 950f)
    }

    // The fielding side closing the slab's right end.
    val oppState = if (!m.isNull("opponentScore")) "${m.optString("opponentScore")} (${optStr(m, "opponentOvers") ?: ""})" else "YET TO BAT"
    text(20f, heavy, slabInk, Paint.Align.RIGHT)
    canvas.drawText(fit((optStr(m, "opponentName") ?: "").uppercase(), 210f), 1086f, 584f, paint)
    text(15.5f, heavy, slabInk, Paint.Align.RIGHT)
    paint.alpha = 204
    canvas.drawText(oppState, 1086f, 610f, paint)
    paint.alpha = 255

    // The clay discs pressed into the slab's ends.
    clayDisc(126f, 592f, 57f, teamColour, team?.optString("short") ?: "", team?.optString("logo"), logoTeamBmp)
    clayDisc(1156f, 592f, 44f, oppColour, m.optString("opponent"), optStr(m, "opponentLogo"), logoOppBmp)

    // The popped-out score panel in the full team colour; on a moment it
    // fills with the event colour and the word rides the flip inside it.
    val panel = RectF(208f, 518f, 540f, 666f)
    fill(tc)
    paint.setShadowLayer(22f, 0f, 10f, Color.argb(128, 0, 0, 0))
    canvas.drawRoundRect(RectF(208f, 524f, 540f, 672f), 26f, 26f, paint)
    paint.clearShadowLayer()
    val ev = flipEvent(m)
    if (ev != null) {
      canvas.save()
      canvas.clipPath(Path().apply { addRoundRect(panel, 26f, 26f, Path.Direction.CW) })
      flipWord(panel, ev)
      canvas.restore()
    } else {
      gradRoundRect(panel, 26f, shade(tc, 0.20f), tc, shade(tc, -0.15f))
      val ink = readableOn(tc)
      text(17f, heavy, ink)
      paint.alpha = 224
      canvas.drawText(fit((team?.optString("name") ?: "").uppercase(), 290f), 232f, 568f, paint)
      paint.alpha = 255
      val scoreText = m.optString("score").replace('-', '/')
      text(66f, heavy, ink)
      canvas.drawText(scoreText, 230f, 636f, paint)
      val sw = paint.measureText(scoreText)
      text(21f, heavy, ink)
      paint.alpha = 217
      canvas.drawText("${m.optString("overs").substringBefore(" / ")} ov", 230f + sw + 12f, 636f, paint)
      paint.alpha = 255
    }
    // The clay shading stays over the panel, flip or not.
    canvas.save()
    canvas.clipPath(Path().apply { addRoundRect(panel, 26f, 26f, Path.Direction.CW) })
    fill(Color.argb(46, 0, 0, 0))
    canvas.drawRect(RectF(208f, 642f, 540f, 666f), paint)
    canvas.restore()
    fill(Color.argb(77, 255, 255, 255))
    canvas.drawRoundRect(RectF(226f, 527f, 522f, 538f), 5.5f, 5.5f, paint)

    // The chase banner as a clay tablet in the capsules row.
    val banner = optStr(m, "banner")
    if (banner != null) {
      val bannerUp = banner.uppercase()
      text(15f, heavy, readableOn(accent))
      val tw = paint.measureText(bannerUp) + 30f
      val tx = min(px + 14f, 1234f - capW - tw - 16f)
      if (tx > px) {
        fill(accent)
        paint.setShadowLayer(9f, 0f, 4f, Color.argb(100, 0, 0, 0))
        canvas.drawRoundRect(RectF(tx, 660f, tx + tw, 692f), 12f, 12f, paint)
        paint.clearShadowLayer()
        text(15f, heavy, readableOn(accent))
        canvas.drawText(bannerUp, tx + 15f, 681f, paint)
      }
    }
    return 518f
  }

  /**
   * Angle Steps: four slanted segments stepped down across the frame over a
   * receding back plate — the team-colour badge block, the score segment, the
   * batters, the bowler — each at its own height with its own shadow and a lit top
   * edge; the fact chips and side chips in a row underneath. Mirrors AngleSteps in
   * ScoreBar.tsx.
   */
  private fun drawAngleSteps(m: JSONObject): Float {
    val p = m.optJSONObject("palette") ?: return 0f
    val bg = color(p.optString("bg"), Color.rgb(14, 34, 51))
    val panel = color(p.optString("panel"), Color.rgb(23, 51, 74))
    val ink = color(p.optString("text"))
    val muted = color(p.optString("muted"), Color.rgb(156, 201, 222))
    val accent = color(p.optString("accent"), Color.rgb(77, 232, 194))
    val team = m.optJSONObject("team")
    val teamColour = color(team?.optString("colour"), Color.RED)

    // The receding back plate, peeking above the segments. Shifted right
    // (FAISAL's pencil marks, 2026-12-09): it used to lag behind the last
    // segment at the right end while sitting close at the start.
    slantSeg(74f, 566f, 1140f, 88f, shade(bg, -0.06f), shade(bg, -0.06f), shade(bg, -0.06f), shadow = false)

    // Segment 1: the badge block in the batting side's colour.
    slantSeg(40f, 584f, 110f, 84f, shade(teamColour, 0.26f), teamColour, shade(teamColour, -0.11f), shadow = true)
    val bmp = badgeBitmap(team?.optString("logo"), logoTeamBmp)
    if (bmp != null) drawLogo(bmp, 104f, 618f, 26f) else {
      text(24f, heavy, readableOn(teamColour), Paint.Align.CENTER)
      canvas.drawText(fit((team?.optString("short") ?: "").uppercase(), 62f), 104f, 618f + 9f, paint)
    }
    text(14f, heavy, readableOn(teamColour), Paint.Align.CENTER)
    paint.letterSpacing = 0.1f
    canvas.drawText((team?.optString("short") ?: "").uppercase(), 104f, 656f, paint)

    // Segment 2: the score, on the lightest panel; the flip fills it and the
    // parallelogram clip keeps its slanted shape. The staircase is the tight
    // cascade FAISAL asked for (2026-12-09): steps of 4, 2, 2 down from the
    // badge block, and every joint a clean 6px gap — no segment rides over
    // its neighbour (his pencil marks) — the RN bar and the web canvas match.
    val ev = flipEvent(m)
    if (ev != null) {
      canvas.save()
      canvas.clipPath(slantPath(156f, 588f, 311f, 84f, 19f))
      flipWord(RectF(156f, 588f, 486f, 672f), ev)
      canvas.restore()
      slantTopEdge(156f, 588f, 311f, 19f)
    } else {
      slantSeg(156f, 588f, 311f, 84f, shade(panel, 0.22f), shade(panel, 0.08f), panel, shadow = true)
      text(13f, heavy, muted)
      paint.letterSpacing = 0.14f
      canvas.drawText(fit((team?.optString("name") ?: "").uppercase(), 250f), 188f, 614f, paint)
      val scoreText = m.optString("score").replace('-', '/')
      text(44f, heavy, ink)
      canvas.drawText(scoreText, 188f, 649f, paint)
      val sw = paint.measureText(scoreText)
      text(17f, heavy, muted)
      canvas.drawText("${m.optString("overs").substringBefore(" / ")} ov", 188f + sw + 9f, 649f, paint)
    }

    // Segment 3: the batters.
    slantSeg(476f, 591f, 324f, 84f, shade(bg, 0.13f), bg, shade(bg, -0.08f), shadow = true)
    batters3d(m, 506f, 621f, accent)

    // Segment 4: the bowler, compact.
    slantSeg(812f, 594f, 411f, 84f, shade(panel, 0.13f), shade(panel, 0.03f), shade(panel, -0.10f), shadow = true)
    val bowler = m.optJSONObject("bowler")
    val bowlerName = (bowler?.optString("name") ?: optStr(m, "opponentName") ?: "").uppercase()
    val figures = bowler?.optString("figures") ?: ""
    text(10.5f, heavy, Color.rgb(120, 152, 178))
    paint.letterSpacing = 0.18f
    canvas.drawText("BOWLING", 842f, 616f, paint)
    text(18f, heavy, ink)
    val nameFit = fit(bowlerName, 190f)
    canvas.drawText(nameFit, 842f, 640f, paint)
    val nw = paint.measureText(nameFit)
    if (figures.isNotEmpty()) {
      text(15f, heavy, accent)
      canvas.drawText(figures, 842f + nw + 8f, 640f, paint)
    }
    val chips = m.optJSONArray("chips")
    val n = chips?.length() ?: 0
    val shown = min(n, 6)
    var cx = 853f
    val from = max(0, n - shown)
    for (i in from until n) {
      ballDisc(chips!!.getJSONObject(i), cx, 659f, 11f, i == n - 1, Color.argb(41, 255, 255, 255), p)
      cx += 27f
    }

    // The fact chips and the side chips underneath.
    val facts = rotFacts(m, 3) ?: factsAsStrip(m, 3)
    if (facts != null) {
      var fx = 40f
      for (i in 0 until facts.length()) {
        val t = facts.getJSONObject(i).optString("text")
        if (t.isEmpty()) continue
        val w = factW(t, 13.5f) + 16f
        fill(Color.argb(217, 8, 14, 22))
        canvas.drawRoundRect(RectF(fx, 690f, fx + w, 716f), 4f, 4f, paint)
        drawFact(t, fx + 8f, 707f, 13.5f, Color.rgb(232, 238, 248), accent)
        fx += w + 8f
      }
    }
    sideChips(m, 688f, 1240f, accent, muted)
    return 566f
  }

  /** A parallelogram segment: (x, y) is its bottom-left corner's top — the top edge
   * leans right by `s` — lit from above, with its own shadow when asked, and a lit
   * strip along the top edge. */
  private fun slantPath(x: Float, y: Float, w: Float, h: Float, s: Float): Path = Path().apply {
    moveTo(x + s, y)
    lineTo(x + w + s, y)
    lineTo(x + w, y + h)
    lineTo(x, y + h)
    close()
  }

  private fun slantSeg(x: Float, y: Float, w: Float, h: Float, top: Int, mid: Int, bot: Int, shadow: Boolean) {
    if (shadow) {
      fill(mid)
      paint.setShadowLayer(8f, 0f, 5f, Color.argb(100, 0, 0, 0))
      canvas.drawPath(slantPath(x, y, w, h, 19f), paint)
      paint.clearShadowLayer()
    }
    paint.reset()
    paint.isAntiAlias = true
    paint.shader = LinearGradient(x, y, x, y + h, intArrayOf(top, mid, bot), floatArrayOf(0f, 0.52f, 1f), Shader.TileMode.CLAMP)
    canvas.drawPath(slantPath(x, y, w, h, 19f), paint)
    paint.shader = null
    slantTopEdge(x, y, w, 19f)
  }

  /** The lit strip along a segment's slanted top edge. */
  private fun slantTopEdge(x: Float, y: Float, w: Float, s: Float) {
    fill(Color.argb(64, 255, 255, 255))
    canvas.drawPath(
      Path().apply {
        moveTo(x + s, y)
        lineTo(x + w + s, y)
        lineTo(x + w + s - 1f, y + 2f)
        lineTo(x + s + 1f, y + 2f)
        close()
      },
      paint,
    )
  }

  private fun broadcast(c: Int): Int {
    val r = Color.red(c) / 255f
    val g = Color.green(c) / 255f
    val b = Color.blue(c) / 255f
    val mx = maxOf(r, g, b)
    val mn = minOf(r, g, b)
    val l = (mx + mn) / 2f
    var h = 0f
    var s = 0f
    if (mx != mn) {
      val d = mx - mn
      s = if (l > 0.5f) d / (2f - mx - mn) else d / (mx + mn)
      h = when (mx) {
        r -> (g - b) / d + if (g < b) 6f else 0f
        g -> (b - r) / d + 2f
        else -> (r - g) / d + 4f
      }
      h *= 60f
    }
    val sat = if (s < 0.08f) s else min(1f, max(s, 0.52f))
    val lig = min(0.56f, max(0.40f, l))
    fun f(n: Float): Int {
      val k = (n + h / 30f) % 12f
      val a = sat * min(lig, 1f - lig)
      val v = lig - a * max(-1f, min(k - 3f, min(9f - k, 1f)))
      return (v * 255f).roundToInt().coerceIn(0, 255)
    }
    return Color.rgb(f(0f), f(8f), f(4f))
  }

  /** A colour mixed toward white (dl > 0) or black (dl < 0): the painter's shadeHex,
   * for the PSL bar's gloss gradient and its darkened flip state. */
  private fun shade(c: Int, dl: Float): Int {
    val t = if (dl >= 0f) Color.WHITE else Color.BLACK
    val f = (if (dl >= 0f) dl else -dl).coerceIn(0f, 1f)
    return Color.rgb(
      (Color.red(c) + (Color.red(t) - Color.red(c)) * f).toInt(),
      (Color.green(c) + (Color.green(t) - Color.green(c)) * f).toInt(),
      (Color.blue(c) + (Color.blue(t) - Color.blue(c)) * f).toInt(),
    )
  }

  /**
   * PSL v3, faithful to FAISAL's HK v PZ photo (v1's flat rectangle was rejected;
   * v3 re-proportions v2 after his phone comparison, 2026-12-08): shield BADGES
   * taller than the bar at both ends, standing proud of it above and below; a
   * ROUNDED main bar in the batting team's colour made broadcast-bold (see
   * broadcast()) under a gloss gradient — fixture at the left, the score huge
   * in the centre, the overs big and the filled circled P at the bar's right
   * end; the two batsmen in DARK pills hanging under the bar (PSL_PILL in
   * ScoreBar.tsx — the dark set is active, the gold set waits there for the
   * flip); the FIXED navy block with its slanted title tab, TARGET in gold
   * (CRR when there is no chase), the bowler on a pill, and THIS OVER as
   * outlined boxes. While the flip window runs the bar darkens and the word
   * rides the flip's full energy inside it. Mirrors the RN PslBar.
   */
  private fun drawPsl(m: JSONObject): Float {
    val p = m.optJSONObject("palette") ?: return 0f
    // The right block's navy is FIXED (PSL_NAVY / PSL_NAVY_TAB in ScoreBar.tsx):
    // never the palette's — with a colour theme on the design it took the
    // theme's dark green and read as a plain team-coloured box. Its inks are
    // fixed with it (gold value, pale label), as in the reference.
    val bg = Color.rgb(11, 27, 63)
    val panel = Color.rgb(30, 74, 148)
    val ink = color(p.optString("text"))
    val muted = Color.rgb(159, 176, 201)
    val accent = Color.rgb(255, 201, 60)
    val team = m.optJSONObject("team")
    // The teams' colours made broadcast-bold (see broadcast()): a pale stored
    // colour rendered almost white in v2; the reference bar is saturated.
    val teamColour = broadcast(color(team?.optString("colour"), Color.RED))
    val teamInk = readableOn(teamColour)
    val oppColour = broadcast(color(m.optString("opponentColour"), Color.RED))

    val x0 = 40f
    val w = W - 80f
    val badgeW = 104f
    val badgeUp = 16f
    val badgeDown = 20f
    val spacerW = 78f
    val mainH = 74f
    val pillH = 40f
    val pillOverlap = 6f
    val navW = 356f
    val tabH = 26f
    val row2H = 52f
    val row3H = 30f
    val navyH = tabH + row2H + row3H + 8f
    val centreH = mainH + pillH - pillOverlap
    val assemblyH = max(centreH, navyH)
    // Room for the rotating-fact chip under the assembly when the model carries facts.
    val factH = if ((m.optJSONArray("facts")?.length() ?: 0) > 0) 28f else 0f
    val totalH = badgeUp + assemblyH + factH
    // The whole assembly — fact chip included — ends 40 above the frame's
    // bottom edge (24 in v2), so the chip sits fully inside the visible zone
    // even where the phone's preview crops the frame's edges.
    val y0 = H - 40f - totalH
    val barTop = y0 + badgeUp
    val assemblyBottom = barTop + assemblyH
    val mainX = x0 + spacerW
    val navX = x0 + w - spacerW - navW
    val mainW = navX - mainX

    // Main bar — or the same bar darkened, with the event word riding the flip's
    // full energy inside it, while the flip window runs.
    val ev = flipEvent(m)
    val barRect = RectF(mainX, barTop, mainX + mainW, barTop + mainH)
    paint.reset()
    paint.isAntiAlias = true
    paint.shader = LinearGradient(
      mainX, barTop, mainX, barTop + mainH,
      if (ev != null) intArrayOf(shade(teamColour, -0.18f), shade(teamColour, -0.30f), shade(teamColour, -0.36f))
      else intArrayOf(shade(teamColour, 0.13f), teamColour, shade(teamColour, -0.06f)),
      null,
      Shader.TileMode.CLAMP,
    )
    canvas.drawRoundRect(barRect, 12f, 12f, paint)
    paint.shader = null
    if (ev != null) {
      val pose = flipPose()
      drawFlipEnergy(barRect, pose)
      val label = ev.optString("label")
      val wordC = if (label == "WICKET") Color.rgb(255, 107, 91) else shade(teamColour, 0.38f)
      val size = 48f * pose.scale
      text(size, heavyItalic, wordC)
      paint.alpha = (pose.opacity * 255).toInt().coerceIn(0, 255)
      canvas.drawText(label, mainX + 30f + pose.dx * mainW, barTop + mainH / 2 + size * 0.36f, paint)
    } else {
      // The gloss sweep across the bar's face, clipped to its rounded shape.
      canvas.save()
      canvas.clipPath(Path().apply { addRoundRect(barRect, 12f, 12f, Path.Direction.CW) })
      paint.reset()
      paint.isAntiAlias = true
      paint.shader = LinearGradient(
        mainX + mainW * 0.10f, barTop + mainH, mainX + mainW * 0.42f, barTop,
        intArrayOf(Color.argb(0, 255, 255, 255), Color.argb(26, 255, 255, 255), Color.argb(0, 255, 255, 255)),
        floatArrayOf(0f, 0.5f, 1f),
        Shader.TileMode.CLAMP,
      )
      canvas.drawRect(barRect, paint)
      paint.shader = null
      canvas.restore()
      text(22f, heavy, teamInk)
      val fixture = "${team?.optString("short") ?: ""} v ${m.optString("opponent")}".uppercase()
      canvas.drawText(fit(fixture, mainW * 0.30f), mainX + 30f, barTop + 46f, paint)
      text(54f, heavy, teamInk, Paint.Align.CENTER)
      canvas.drawText(m.optString("score").replace('-', '–'), mainX + mainW / 2, barTop + 60f, paint)
      text(28f, heavy, teamInk, Paint.Align.RIGHT)
      canvas.drawText(m.optString("overs").substringBefore(" / "), mainX + mainW - 60f, barTop + 60f, paint)
      if (m.optBoolean("powerplay")) {
        val px = mainX + mainW - 30f
        val py = barTop + mainH / 2
        fill(teamInk)
        canvas.drawCircle(px, py, 16f, paint)
        text(19f, heavy, teamColour, Paint.Align.CENTER)
        canvas.drawText("P", px, py + 7f, paint)
      }
    }

    // Batsmen: two dark pills hanging under the bar, tucked against its bottom edge.
    val batters = m.optJSONArray("batters")
    val pillY = barTop + mainH - pillOverlap
    val pillW = (mainW - 8f) / 2
    for (i in 0 until min(2, batters?.length() ?: 0)) {
      val b = batters!!.getJSONObject(i)
      val px = mainX + i * (pillW + 8f)
      val pillRect = RectF(px, pillY, px + pillW, pillY + pillH)
      fill(Color.rgb(10, 18, 48))
      canvas.drawRoundRect(pillRect, pillH / 2, pillH / 2, paint)
      paint.reset()
      paint.isAntiAlias = true
      paint.style = Paint.Style.STROKE
      paint.strokeWidth = 1.5f
      paint.color = Color.argb(41, 255, 255, 255)
      canvas.drawRoundRect(pillRect, pillH / 2, pillH / 2, paint)
      var tx = px + 14f
      if (b.optBoolean("onStrike")) {
        // The little slanted bat before the striker's name.
        canvas.save()
        canvas.translate(tx + 2f, pillY + pillH / 2)
        canvas.rotate(24f)
        fill(Color.rgb(255, 201, 60))
        canvas.drawRect(-2f, -9f, 2f, 9f, paint)
        canvas.restore()
        tx += 12f
      }
      text(21f, heavyItalic, Color.WHITE)
      canvas.drawText(fit(b.optString("name").uppercase(), pillW - 116f), tx, pillY + 27f, paint)
      text(18f, heavy, Color.argb(158, 255, 255, 255), Paint.Align.RIGHT)
      val ballsText = b.optInt("balls").toString()
      canvas.drawText(ballsText, px + pillW - 14f, pillY + 26f, paint)
      val ballsW = paint.measureText(ballsText)
      text(24f, heavy, Color.WHITE, Paint.Align.RIGHT)
      canvas.drawText(b.optInt("runs").toString(), px + pillW - 22f - ballsW, pillY + 27f, paint)
    }

    // Navy block: slanted title tab, TARGET (or CRR) in gold, the bowler on a
    // pill, THIS OVER as outlined boxes. Its left edge squares where it joins
    // the bar; the right end rounds and slides under the badge.
    val navRect = RectF(navX, barTop, navX + navW, barTop + navyH)
    fill(bg)
    canvas.drawRoundRect(navRect, 12f, 12f, paint)
    fill(bg)
    canvas.drawRect(navX, barTop, navX + 12f, barTop + navyH, paint)
    val tab = Path().apply {
      moveTo(navX, barTop)
      lineTo(navX + navW - 64f, barTop)
      lineTo(navX + navW - 88f, barTop + tabH)
      lineTo(navX, barTop + tabH)
      close()
    }
    fill(panel)
    canvas.drawPath(tab, paint)
    text(14f, heavyItalic, Color.rgb(232, 238, 249))
    canvas.drawText(fit((optStr(m, "title") ?: "LIVE MATCH").uppercase(), navW - 130f), navX + 14f, barTop + 17f, paint)
    val target = if (m.isNull("target")) 0 else m.optInt("target")
    text(13f, heavy, muted)
    canvas.drawText(if (target > 0) "TARGET" else "CRR", navX + 14f, barTop + tabH + 17f, paint)
    text(29f, heavy, accent)
    canvas.drawText(if (target > 0) target.toString() else (optStr(m, "crr") ?: "—"), navX + 14f, barTop + tabH + 48f, paint)
    // The bowler on his own dark pill, the ball before his name.
    val bowler = m.optJSONObject("bowler")
    val pillX = navX + 112f
    val pillR = navX + navW - 30f
    val pillCy = barTop + tabH + 26f
    val pSlide = if (bowlerT >= 0f && bowlerT < 1f) (1f - bowlerT) * 26f else 0f
    bowlerPulse(pillX + pSlide, pillCy - 18f, pillR - pillX, 36f, accent)
    paint.reset()
    paint.isAntiAlias = true
    paint.color = Color.argb(140, 3, 8, 24)
    canvas.drawRoundRect(RectF(pillX + pSlide, pillCy - 18f, pillR, pillCy + 18f), 18f, 18f, paint)
    fill(Color.rgb(244, 244, 244))
    canvas.drawCircle(pillX + pSlide + 17f, pillCy, 8f, paint)
    paint.reset()
    paint.isAntiAlias = true
    paint.style = Paint.Style.STROKE
    paint.strokeWidth = 1.5f
    paint.color = Color.rgb(200, 16, 46)
    canvas.drawCircle(pillX + pSlide + 17f, pillCy, 8f, paint)
    val bowlerName = (bowler?.optString("name") ?: m.optString("opponent")).uppercase()
    val figures = (bowler?.optString("figures") ?: "").replace("(", "").replace(")", "")
    text(18f, heavy, ink, Paint.Align.RIGHT)
    if (figures.isNotEmpty()) canvas.drawText(figures, pillR - 10f, pillCy + 6f, paint)
    val figW = if (figures.isNotEmpty()) paint.measureText(figures) + 12f else 0f
    text(18f, heavy, ink)
    canvas.drawText(fit(bowlerName, pillR - pillX - 44f - figW), pillX + pSlide + 32f, pillCy + 6f, paint)
    // THIS OVER: outlined rounded boxes, filled per ball as they come.
    val row3Y = barTop + tabH + row2H
    text(13f, heavy, Color.WHITE)
    canvas.drawText("THIS OVER", navX + 14f, row3Y + 19f, paint)
    val chips = m.optJSONArray("chips")
    val nAll = chips?.length() ?: 0
    val from = max(0, nAll - 8)
    val nBowled = nAll - from
    val slots = max(6, nBowled)
    val boxS = if (nBowled > 6) 18f else 21f
    var bx = navX + 100f
    for (i in 0 until slots) {
      val boxRect = RectF(bx, row3Y + 4f, bx + boxS, row3Y + 4f + boxS)
      if (i < nBowled) {
        val c = chips!!.getJSONObject(from + i)
        val kind = c.optString("kind")
        val bgc = when (kind) {
          "four" -> color(p.optString("four"), Color.rgb(37, 99, 168))
          "six" -> color(p.optString("six"), Color.rgb(126, 63, 216))
          "wicket" -> color(p.optString("wicket"), Color.rgb(215, 38, 61))
          "extra" -> accent
          else -> Color.argb(38, 255, 255, 255)
        }
        fill(bgc)
        canvas.drawRoundRect(boxRect, 5f, 5f, paint)
        text(boxS * 0.52f, heavy, if (kind == "extra") readableOn(bgc) else Color.WHITE, Paint.Align.CENTER)
        canvas.drawText(c.optString("label"), bx + boxS / 2, row3Y + 4f + boxS * 0.72f, paint)
      } else {
        paint.reset()
        paint.isAntiAlias = true
        paint.style = Paint.Style.STROKE
        paint.strokeWidth = 1.5f
        paint.color = Color.argb(128, 255, 255, 255)
        canvas.drawRoundRect(boxRect, 5f, 5f, paint)
      }
      bx += boxS + 5f
    }

    // Badges last, over the joints: shields in each side's own colour, taller
    // than the whole assembly — the gallery logo large on a white plate, the
    // short name beneath; with no logo, the short name stands big instead.
    fun badge(x: Float, colour: Int, short: String, logoPath: String?, resolved: Bitmap?) {
      val rect = RectF(x, y0, x + badgeW, assemblyBottom + badgeDown)
      fill(colour)
      canvas.drawRoundRect(rect, 11f, 11f, paint)
      paint.reset()
      paint.isAntiAlias = true
      paint.style = Paint.Style.STROKE
      paint.strokeWidth = 1.5f
      paint.color = Color.argb(102, 255, 255, 255)
      canvas.drawRoundRect(rect, 11f, 11f, paint)
      val bmp = badgeBitmap(logoPath, resolved)
      if (bmp != null) {
        val iw = badgeW * 0.76f
        val plate = RectF(x + (badgeW - iw) / 2, barTop + 6f, x + (badgeW + iw) / 2, barTop + 6f + iw)
        fill(Color.WHITE)
        canvas.drawRoundRect(plate, 6f, 6f, paint)
        canvas.save()
        canvas.clipRect(plate)
        paint.reset()
        paint.isAntiAlias = true
        paint.isFilterBitmap = true
        canvas.drawBitmap(bmp, null, plate, paint)
        canvas.restore()
        text(13f, heavy, readableOn(colour), Paint.Align.CENTER)
        canvas.drawText(fit(short.uppercase(), badgeW - 8f), x + badgeW / 2, assemblyBottom + badgeDown - 7f, paint)
      } else {
        text(30f, heavyItalic, readableOn(colour), Paint.Align.CENTER)
        canvas.drawText(fit(short.uppercase(), badgeW - 10f), x + badgeW / 2, barTop + mainH / 2 + 10f, paint)
      }
    }
    badge(x0, teamColour, team?.optString("short") ?: "", team?.optString("logo"), logoTeamBmp)
    badge(x0 + w - badgeW, oppColour, m.optString("opponent"), m.optString("opponentLogo"), logoOppBmp)

    // One rotating fact under the assembly, when the model carries facts.
    val fact = rotFacts(m, 1)
    if (fact != null && fact.length() > 0) {
      val t = fact.getJSONObject(0).optString("text")
      val fy = assemblyBottom + 8f
      text(13f, heavy, Color.WHITE)
      val fw = factW(t, 13f) + 18f
      fill(Color.argb(217, 10, 16, 34))
      canvas.drawRoundRect(RectF(mainX, fy, mainX + fw, fy + 20f), 4f, 4f, paint)
      drawFact(t, mainX + 9f, fy + 14.5f, 13f, Color.rgb(232, 238, 248), accent)
    }
    return y0
  }

  /* -------------------------------------------------------------------------------------------
   * The 2026-12-09 set (31–35): Waves, Versus, Card Stack, Equation, Proud — five designs
   * from FAISAL's reference photos, mirroring the RN bars in ScoreBar.tsx. No fact chips
   * or side chips under these five: the RN bars show none either. Two shared helpers
   * first — one batter row, this over as outlined boxes — then the five painters.
   * ----------------------------------------------------------------------------------------- */

  /**
   * One batter row, shared by the five designs: an optional marker before the name
   * (1 = the accent bar, 2 = ▶, 3 = ✓ — always reserving its space, drawn in the
   * accent only for the striker), the name, then runs and (balls) right-aligned.
   * The striker's name is heavy; a star after it when asked.
   */
  private fun batterRow(b: JSONObject, x: Float, y: Float, right: Float, nameSize: Float, runsSize: Float, ballsSize: Float, ink: Int, sub: Int, accent: Int, marker: Int, star: Boolean = false) {
    val onStrike = b.optBoolean("onStrike")
    var nx = x
    when (marker) {
      1 -> {
        if (onStrike) {
          fill(accent)
          canvas.drawRect(RectF(nx, y - nameSize, nx + 3f, y + nameSize * 0.15f), paint)
        }
        nx += 7f
      }
      2 -> {
        text(12f, heavy, if (onStrike) accent else Color.TRANSPARENT)
        canvas.drawText("▶", nx, y, paint)
        nx += 14f
      }
      3 -> {
        text(13f, heavy, if (onStrike) accent else Color.TRANSPARENT)
        canvas.drawText("✓", nx, y, paint)
        nx += 14f
      }
    }
    val ballsText = "(${b.optInt("balls")})"
    text(ballsSize, heavy, sub)
    val ballsW = paint.measureText(ballsText)
    val runsText = b.optInt("runs").toString()
    text(runsSize, heavy, ink)
    val runsW = paint.measureText(runsText)
    text(nameSize, if (onStrike) heavy else normal, ink)
    val starW = if (star && onStrike) 12f else 0f
    val nm = fit(b.optString("name").uppercase(), right - ballsW - 7f - runsW - 7f - nx - starW)
    canvas.drawText(nm, nx, y, paint)
    if (star && onStrike) {
      val nw = paint.measureText(nm)
      text(nameSize, heavy, accent)
      canvas.drawText("*", nx + nw + 4f, y, paint)
    }
    text(ballsSize, heavy, sub, Paint.Align.RIGHT)
    canvas.drawText(ballsText, right, y, paint)
    text(runsSize, heavy, ink, Paint.Align.RIGHT)
    canvas.drawText(runsText, right - ballsW - 7f, y, paint)
  }

  /**
   * This over as the PSL photo draws it (PslOverBoxes in ScoreBar.tsx): outlined
   * rounded boxes, one per ball — an unbowled slot just its outline, a bowled ball
   * filled in its kind's colour — padded with outlines to the over's six. Draws
   * from (x, y); returns the right edge.
   */
  private fun overBoxes(m: JSONObject, x: Float, y: Float, size: Float, p: JSONObject): Float {
    val chips = m.optJSONArray("chips")
    val nAll = chips?.length() ?: 0
    val from = max(0, nAll - 8)
    val nBowled = nAll - from
    val slots = max(6, nBowled)
    val boxS = if (nBowled > 6) size - 3f else size
    var bx = x
    for (i in 0 until slots) {
      val boxRect = RectF(bx, y, bx + boxS, y + boxS)
      if (i < nBowled) {
        val c = chips!!.getJSONObject(from + i)
        val kind = c.optString("kind")
        val bgc = when (kind) {
          "four" -> color(p.optString("four"), Color.rgb(37, 99, 168))
          "six" -> color(p.optString("six"), Color.rgb(126, 63, 216))
          "wicket" -> color(p.optString("wicket"), Color.rgb(215, 38, 61))
          "extra" -> color(p.optString("accent"), Color.rgb(255, 201, 60))
          else -> Color.argb(38, 255, 255, 255)
        }
        fill(bgc)
        canvas.drawRoundRect(boxRect, 5f, 5f, paint)
        text(boxS * 0.52f, heavy, if (kind == "extra") readableOn(bgc) else Color.WHITE, Paint.Align.CENTER)
        canvas.drawText(c.optString("label"), bx + boxS / 2, y + boxS * 0.72f, paint)
      } else {
        paint.reset()
        paint.isAntiAlias = true
        paint.style = Paint.Style.STROKE
        paint.strokeWidth = 1.5f
        paint.color = Color.argb(128, 255, 255, 255)
        canvas.drawRoundRect(boxRect, 5f, 5f, paint)
      }
      bx += boxS + 5f
    }
    return bx
  }

  /**
   * Waves: batters on the batting side's colour left, a white centre plate with
   * the team and the big score, overs and run rate, the bowler on the bowling
   * side's colour right — the zones parted by wave curves, not straight cuts.
   * The centre plate is the flip zone. Mirrors Waves in ScoreBar.tsx.
   */
  private fun drawWaves(m: JSONObject): Float {
    val p = m.optJSONObject("palette") ?: return 0f
    val accent = color(p.optString("accent"), Color.rgb(10, 102, 194))
    val team = m.optJSONObject("team")
    val bat = broadcast(color(team?.optString("colour"), Color.RED))
    val bowl = broadcast(color(m.optString("opponentColour"), Color.RED))
    val batInk = readableOn(bat)
    val bowlInk = readableOn(bowl)
    val sub = Color.argb(166, 255, 255, 255)
    val dark = Color.rgb(17, 19, 24)
    val muted = Color.rgb(93, 102, 117)

    // The zones, clipped to the bar's rounded shape: batters left, the white
    // centre plate, the bowler right, parted by the two S-curve dividers.
    val bar = RectF(40f, 560f, 1240f, 648f)
    canvas.save()
    canvas.clipPath(Path().apply { addRoundRect(bar, 10f, 10f, Path.Direction.CW) })
    fill(Color.WHITE)
    canvas.drawRect(bar, paint)
    fill(bat)
    canvas.drawRect(RectF(40f, 560f, 370f, 648f), paint)
    fill(bowl)
    canvas.drawRect(RectF(944f, 560f, 1240f, 648f), paint)
    // Divider 1: the white S-curve sweeping into the batting colour.
    fill(Color.WHITE)
    canvas.drawPath(Path().apply {
      moveTo(342f, 560f)
      cubicTo(366f, 588f, 340f, 620f, 364f, 648f)
      lineTo(370f, 648f)
      lineTo(370f, 560f)
      close()
    }, paint)
    // Divider 2 (mirrored): the bowling colour's S-curve sweeping into the white.
    fill(bowl)
    canvas.drawPath(Path().apply {
      moveTo(938f, 560f)
      cubicTo(914f, 588f, 940f, 620f, 916f, 648f)
      lineTo(944f, 648f)
      lineTo(944f, 560f)
      close()
    }, paint)
    canvas.restore()

    // The batters on the batting colour, the striker marked with the accent bar.
    val batters = m.optJSONArray("batters")
    if (batters != null) {
      for (i in 0 until min(2, batters.length())) {
        batterRow(batters.getJSONObject(i), 56f, 598f + i * 32f, 320f, 14f, 15f, 11.5f, batInk, sub, accent, 1)
      }
    }

    // The centre plate — or the event, filling it.
    val ev = flipEvent(m)
    if (ev != null) {
      flipWord(RectF(370f, 560f, 910f, 648f), ev)
    } else {
      val overs = m.optString("overs").substringBefore(" / ")
      val total = m.optString("overs").substringAfter(" / ", "")
      val scoreText = m.optString("score").replace('-', '/')
      val oversText = if (total.isEmpty()) overs else "$overs / $total"
      val shortText = (team?.optString("short") ?: "").uppercase()
      text(13f, heavy, bat)
      val shortW = paint.measureText(shortText)
      text(33f, heavy, dark)
      val scoreW = paint.measureText(scoreText)
      text(13f, heavy, muted)
      val oversW = paint.measureText(oversText)
      var cx = 640f - (shortW + 8f + scoreW + 8f + oversW) / 2
      text(13f, heavy, bat)
      canvas.drawText(shortText, cx, 601f, paint)
      cx += shortW + 8f
      text(33f, heavy, dark)
      canvas.drawText(scoreText, cx, 601f, paint)
      cx += scoreW + 8f
      text(13f, heavy, muted)
      canvas.drawText(oversText, cx, 601f, paint)
      val crr = optStr(m, "crr") ?: "—"
      text(11.5f, heavy, muted)
      paint.letterSpacing = 0.16f
      val rrW = paint.measureText("RUN RATE ")
      text(11.5f, heavy, dark)
      val crrW = paint.measureText(crr)
      var rx = 640f - (rrW + crrW) / 2
      text(11.5f, heavy, muted)
      paint.letterSpacing = 0.16f
      canvas.drawText("RUN RATE ", rx, 627f, paint)
      rx += rrW
      text(11.5f, heavy, dark)
      canvas.drawText(crr, rx, 627f, paint)
    }

    // The bowler on the bowling colour: label, name and figures, this over as discs.
    text(8.5f, heavy, bowlInk)
    paint.letterSpacing = 0.23f
    paint.alpha = 191
    canvas.drawText("BOWLER", 960f, 588f, paint)
    paint.alpha = 255
    val bowler = m.optJSONObject("bowler")
    val bowlerName = (bowler?.optString("name") ?: optStr(m, "opponentName") ?: "").uppercase()
    val figures = bowler?.optString("figures") ?: ""
    text(13.5f, heavy, accent)
    val figW = if (figures.isNotEmpty()) paint.measureText(figures) else 0f
    text(14.5f, heavy, bowlInk)
    canvas.drawText(fit(bowlerName, 1224f - 960f - figW - 9f), 960f, 607f, paint)
    if (figures.isNotEmpty()) {
      text(13.5f, heavy, accent, Paint.Align.RIGHT)
      canvas.drawText(figures, 1224f, 607f, paint)
    }
    val chips = m.optJSONArray("chips")
    val n = chips?.length() ?: 0
    val from = max(0, n - 8)
    var cx = 960f + 9f
    for (i in from until n) {
      ballDisc(chips!!.getJSONObject(i), cx, 621f, 9f, i == n - 1, Color.rgb(34, 51, 92), p)
      cx += 24f
    }
    return 560f
  }

  /**
   * Versus: a split bar — the batting side's colour left with the team, the big
   * score, "v opponent" and the overs plus both batters; a black TARGET block
   * in the centre; the bowling side's colour right with the bowler and
   * this-over boxes. The left block is the flip zone (the batters stay visible
   * on it, as in the RN bar). Mirrors Versus in ScoreBar.tsx.
   */
  private fun drawVersus(m: JSONObject): Float {
    val p = m.optJSONObject("palette") ?: return 0f
    val bg = color(p.optString("bg"), Color.rgb(11, 13, 16))
    val accent = color(p.optString("accent"), Color.rgb(255, 201, 60))
    val team = m.optJSONObject("team")
    val bat = broadcast(color(team?.optString("colour"), Color.RED))
    val bowl = broadcast(color(m.optString("opponentColour"), Color.RED))
    val batInk = readableOn(bat)
    val bowlInk = readableOn(bowl)
    val sub = Color.argb(166, 255, 255, 255)

    // The split bar, clipped to its rounded shape: the left block in the
    // batting colour (or the event's, while the flip runs), the black centre
    // block, the bowling colour right.
    val bar = RectF(40f, 556f, 1240f, 648f)
    val ev = flipEvent(m)
    canvas.save()
    canvas.clipPath(Path().apply { addRoundRect(bar, 6f, 6f, Path.Direction.CW) })
    fill(if (ev != null) color(ev.optString("colour"), Color.rgb(215, 38, 61)) else bat)
    canvas.drawRect(RectF(40f, 556f, 640f, 648f), paint)
    fill(bg)
    canvas.drawRect(RectF(640f, 556f, 788f, 648f), paint)
    fill(bowl)
    canvas.drawRect(RectF(788f, 556f, 1240f, 648f), paint)
    canvas.restore()

    // The team and the big score — or the event word, centred in the score zone.
    if (ev != null) {
      flipWord(RectF(56f, 556f, 330f, 648f), ev)
    } else {
      fill(Color.WHITE)
      canvas.drawRect(RectF(136f, 560f, 352f, 648f), paint)
      val overs = m.optString("overs").substringBefore(" / ")
      val shortText = (team?.optString("short") ?: "").uppercase()
      val scoreText = m.optString("score").replace('-', '/')
      text(15f, heavy, batInk)
      canvas.drawText(shortText, 56f, 601f, paint)
      val shortW = paint.measureText(shortText)
      text(31f, heavy, batInk)
      canvas.drawText(scoreText, 56f + shortW + 8f, 601f, paint)
      text(12f, heavy, batInk)
      paint.alpha = 217
      canvas.drawText("v ${m.optString("opponent").uppercase()} · $overs ov", 56f, 625f, paint)
      paint.alpha = 255
    }

    // The batters, behind their pale divider from the score.
    fill(Color.argb(64, 255, 255, 255))
    canvas.drawRect(RectF(322f, 570f, 323.5f, 634f), paint)
    val batters = m.optJSONArray("batters")
    if (batters != null) {
      for (i in 0 until min(2, batters.length())) {
        batterRow(batters.getJSONObject(i), 336f, 596f + i * 30f, 624f, 13.5f, 14f, 11f, batInk, sub, accent, 2)
      }
    }

    // The black TARGET (or CRR) block.
    val target = if (m.isNull("target")) 0 else m.optInt("target")
    val crr = optStr(m, "crr") ?: "—"
    text(10f, heavy, accent, Paint.Align.CENTER)
    paint.letterSpacing = 0.25f
    canvas.drawText(if (target > 0) "TARGET" else "CRR", 714f, 592f, paint)
    text(30f, heavy, Color.WHITE, Paint.Align.CENTER)
    canvas.drawText(if (target > 0) target.toString() else crr, 714f, 624f, paint)

    // The bowler and this over as outlined boxes, on the bowling colour.
    val bowler = m.optJSONObject("bowler")
    val bowlerName = (bowler?.optString("name") ?: optStr(m, "opponentName") ?: "").uppercase()
    val figures = bowler?.optString("figures") ?: ""
    text(13.5f, heavy, accent)
    val figW = if (figures.isNotEmpty()) paint.measureText(figures) else 0f
    text(14.5f, heavy, bowlInk)
    canvas.drawText(fit(bowlerName, 1224f - 804f - figW - 9f), 804f, 598f, paint)
    if (figures.isNotEmpty()) {
      text(13.5f, heavy, accent, Paint.Align.RIGHT)
      canvas.drawText(figures, 1224f, 598f, paint)
    }
    overBoxes(m, 804f, 610f, 19f, p)
    return 556f
  }

  /**
   * Card Stack: one long card on top with the teams, the big score and the total
   * overs; below it two cards for the two players; on the right one long card
   * with the bowler's name and figures; below that This Over; below everything
   * a centred dark strip with RUN RATE. The cards sit in the batting side's
   * colour; the strip stays dark. The top card's score is the flip zone — the
   * word rides its own flip-coloured card over the score area, the teams and
   * overs staying visible around it. Mirrors CardStack in ScoreBar.tsx.
   */
  private fun drawCardStack(m: JSONObject): Float {
    val p = m.optJSONObject("palette") ?: return 0f
    val bg = color(p.optString("bg"), Color.rgb(16, 24, 46))
    val muted = color(p.optString("muted"), Color.rgb(159, 176, 201))
    val accent = color(p.optString("accent"), Color.rgb(255, 201, 60))
    val team = m.optJSONObject("team")
    val bat = broadcast(color(team?.optString("colour"), Color.RED))
    val ink = readableOn(bat)
    val sub = Color.argb(166, 255, 255, 255)
    val overs = m.optString("overs").substringBefore(" / ")
    val total = m.optString("overs").substringAfter(" / ", "")

    // Row 1: the teams, the big score and the total overs on one long card.
    val row1 = RectF(40f, 462f, 1240f, 520f)
    fill(bat)
    canvas.drawRoundRect(row1, 8f, 8f, paint)
    text(14f, heavy, ink)
    canvas.drawText("${(team?.optString("short") ?: "").uppercase()} v ${m.optString("opponent").uppercase()}", 56f, 497f, paint)
    if (total.isNotEmpty()) {
      text(12f, heavy, sub, Paint.Align.RIGHT)
      canvas.drawText(" / $total", 1224f, 497f, paint)
      val totalW = paint.measureText(" / $total")
      text(17f, heavy, ink, Paint.Align.RIGHT)
      canvas.drawText(overs, 1224f - totalW, 497f, paint)
    } else {
      text(17f, heavy, ink, Paint.Align.RIGHT)
      canvas.drawText(overs, 1224f, 497f, paint)
    }
    val ev = flipEvent(m)
    if (ev != null) {
      val zone = RectF(520f, 466f, 760f, 516f)
      canvas.save()
      canvas.clipPath(Path().apply { addRoundRect(zone, 8f, 8f, Path.Direction.CW) })
      flipWord(zone, ev)
      canvas.restore()
    } else {
      text(30f, heavy, ink, Paint.Align.CENTER)
      canvas.drawText(m.optString("score").replace('-', '/'), 640f, 501f, paint)
    }

    // Row 2: the two batter cards and the bowler card.
    val batters = m.optJSONArray("batters")
    if (batters != null) {
      for (i in 0 until min(2, batters.length())) {
        val b = batters.getJSONObject(i)
        val card = RectF(40f + i * 371f, 526f, 40f + i * 371f + 365f, 588f)
        fill(bat)
        canvas.drawRoundRect(card, 8f, 8f, paint)
        batterRow(b, card.left + 14f, 556f, card.right - 14f, 13.5f, 16f, 11.5f, ink, sub, accent, 0, star = true)
        text(9f, heavy, sub)
        paint.letterSpacing = 0.2f
        canvas.drawText(if (b.optBoolean("onStrike")) "ON STRIKE" else "BATTER", card.left + 14f, 575f, paint)
      }
    }
    val bowlerCard = RectF(782f, 526f, 1240f, 588f)
    fill(bat)
    canvas.drawRoundRect(bowlerCard, 8f, 8f, paint)
    text(8.5f, heavy, sub)
    paint.letterSpacing = 0.23f
    canvas.drawText("BOWLING", 796f, 552f, paint)
    val bowler = m.optJSONObject("bowler")
    val bowlerName = (bowler?.optString("name") ?: optStr(m, "opponentName") ?: "").uppercase()
    val figures = bowler?.optString("figures") ?: ""
    text(13.5f, heavy, accent)
    val figW = if (figures.isNotEmpty()) paint.measureText(figures) else 0f
    text(14f, heavy, ink)
    canvas.drawText(fit(bowlerName, 1226f - 796f - figW - 9f), 796f, 573f, paint)
    if (figures.isNotEmpty()) {
      text(13.5f, heavy, accent, Paint.Align.RIGHT)
      canvas.drawText(figures, 1226f, 573f, paint)
    }

    // Row 3: This Over under the bowler card.
    val overCard = RectF(782f, 594f, 1240f, 636f)
    fill(bat)
    canvas.drawRoundRect(overCard, 8f, 8f, paint)
    text(8.5f, heavy, sub)
    paint.letterSpacing = 0.23f
    canvas.drawText("THIS OVER", 796f, 609f, paint)
    overBoxes(m, 796f, 614f, 18f, p)

    // Row 4: the centred dark RUN RATE strip.
    val crr = optStr(m, "crr") ?: "—"
    text(11f, heavy, muted)
    paint.letterSpacing = 0.16f
    val rrW = paint.measureText("RUN RATE ")
    text(13.5f, heavy, Color.WHITE)
    val crrW = paint.measureText(crr)
    val stripW = rrW + crrW + 40f
    val strip = RectF(640f - stripW / 2, 644f, 640f + stripW / 2, 670f)
    fill(bg)
    canvas.drawRoundRect(strip, 13f, 13f, paint)
    text(11f, heavy, muted)
    paint.letterSpacing = 0.16f
    canvas.drawText("RUN RATE ", strip.left + 20f, 662f, paint)
    text(13.5f, heavy, Color.WHITE)
    canvas.drawText(crr, strip.left + 20f + rrW, 662f, paint)
    return 462f
  }

  /**
   * Equation: the first batter plain, the striker in a dark pill, a dark centre
   * block with the team, the big score and the overs, a gold line under it with
   * the equation, round discs with the real team badges at both edges, and the
   * bowler with figures plus the venue on the right. The centre block is the
   * flip zone. Mirrors Equation in ScoreBar.tsx.
   */
  private fun drawEquation(m: JSONObject): Float {
    val p = m.optJSONObject("palette") ?: return 0f
    val bg = color(p.optString("bg"), Color.rgb(15, 22, 38))
    val muted = color(p.optString("muted"), Color.rgb(159, 176, 201))
    val accent = color(p.optString("accent"), Color.rgb(255, 201, 60))
    val team = m.optJSONObject("team")
    val bat = broadcast(color(team?.optString("colour"), Color.RED))
    val oppColour = broadcast(color(m.optString("opponentColour"), Color.RED))
    val ink = readableOn(bat)
    val sub = Color.argb(166, 255, 255, 255)

    // The whole bar sits in the batting colour; the discs stand at its ends.
    val bar = RectF(40f, 560f, 1240f, 648f)
    fill(bat)
    canvas.drawRoundRect(bar, 8f, 8f, paint)
    teamDisc(94f, 604f, 27f, bat, team?.optString("short") ?: "", team?.optString("logo"), logoTeamBmp)
    teamDisc(1186f, 604f, 27f, oppColour, m.optString("opponent"), m.optString("opponentLogo"), logoOppBmp)

    // The batters: the striker in a dark pill, the other plain with runs and
    // (balls) right-aligned at the zone's edge.
    val batters = m.optJSONArray("batters")
    if (batters != null) {
      for (i in 0 until min(2, batters.length())) {
        val b = batters.getJSONObject(i)
        val y = 594f + i * 32f
        val onStrike = b.optBoolean("onStrike")
        val ballsText = "(${b.optInt("balls")})"
        val runsText = b.optInt("runs").toString()
        text(13.5f, if (onStrike) heavy else normal, if (onStrike) Color.WHITE else ink)
        val nm = fit(b.optString("name").uppercase(), 160f)
        val nw = paint.measureText(nm)
        text(14f, heavy, if (onStrike) Color.WHITE else ink)
        val rw = paint.measureText(runsText)
        text(11f, heavy, Color.argb(153, 255, 255, 255))
        val bw = paint.measureText(ballsText)
        if (onStrike) {
          val contentW = nw + 7f + rw + 7f + bw
          fill(bg)
          canvas.drawRoundRect(RectF(140f, y - 19f, 140f + contentW + 20f, y + 8f), 13f, 13f, paint)
          text(13.5f, heavy, Color.WHITE)
          canvas.drawText(nm, 150f, y, paint)
          text(14f, heavy, Color.WHITE)
          canvas.drawText(runsText, 150f + nw + 7f, y, paint)
          text(11f, heavy, Color.argb(153, 255, 255, 255))
          canvas.drawText(ballsText, 150f + nw + 7f + rw + 7f, y, paint)
        } else {
          text(13.5f, normal, ink)
          canvas.drawText(nm, 150f, y, paint)
          text(14f, heavy, ink, Paint.Align.RIGHT)
          canvas.drawText(runsText, 390f - bw - 7f, y, paint)
          text(11f, heavy, sub, Paint.Align.RIGHT)
          canvas.drawText(ballsText, 390f, y, paint)
        }
      }
    }

    // The dark centre block: team, score and overs, a gold rule, the equation —
    // or the event, filling the block.
    val centre = RectF(390f, 560f, 690f, 648f)
    val ev = flipEvent(m)
    if (ev != null) {
      flipWord(centre, ev)
    } else {
      fill(bg)
      canvas.drawRect(centre, paint)
      val overs = m.optString("overs").substringBefore(" / ")
      val shortText = (team?.optString("short") ?: "").uppercase()
      val scoreText = m.optString("score").replace('-', '/')
      text(13f, heavy, Color.WHITE)
      val shortW = paint.measureText(shortText)
      text(30f, heavy, Color.WHITE)
      val scoreW = paint.measureText(scoreText)
      text(13f, heavy, muted)
      val oversW = paint.measureText("$overs ov")
      var cx = 540f - (shortW + 8f + scoreW + 8f + oversW) / 2
      text(13f, heavy, Color.WHITE)
      canvas.drawText(shortText, cx, 598f, paint)
      cx += shortW + 8f
      text(30f, heavy, Color.WHITE)
      canvas.drawText(scoreText, cx, 598f, paint)
      cx += scoreW + 8f
      text(13f, heavy, muted)
      canvas.drawText("$overs ov", cx, 598f, paint)
      val banner = optStr(m, "banner")
      val eq = if (banner != null) banner.uppercase() else optStr(m, "crr")?.let { "RUN RATE $it" } ?: ""
      if (eq.isNotEmpty()) {
        fill(accent)
        canvas.drawRect(RectF(540f - 108f, 610f, 540f + 108f, 612f), paint)
        text(12.5f, heavy, accent, Paint.Align.CENTER)
        canvas.drawText(fit(eq, 280f), 540f, 630f, paint)
      }
    }

    // The bowler, with the venue (or the title) under him.
    val bowler = m.optJSONObject("bowler")
    val bowlerName = (bowler?.optString("name") ?: optStr(m, "opponentName") ?: "").uppercase()
    val figures = bowler?.optString("figures") ?: ""
    text(13.5f, heavy, accent)
    val figW = if (figures.isNotEmpty()) paint.measureText(figures) else 0f
    text(14f, heavy, ink)
    canvas.drawText(fit(bowlerName, 1080f - 710f - figW - 9f), 710f, 598f, paint)
    if (figures.isNotEmpty()) {
      text(13.5f, heavy, accent, Paint.Align.RIGHT)
      canvas.drawText(figures, 1080f, 598f, paint)
    }
    val venue = (optStr(m, "venue") ?: optStr(m, "title") ?: "").uppercase()
    if (venue.isNotEmpty()) {
      text(11f, heavy, sub)
      paint.letterSpacing = 0.11f
      canvas.drawText(fit(venue, 370f), 710f, 622f, paint)
    }
    return 560f
  }

  /**
   * Proud: big logos PROTRUDING out of the bar at both edges — the design's
   * signature — the score on a light plate on the left, a "v opponent + venue"
   * strip under it, the batters with a tick on the striker, TARGET in the
   * middle, the bowler with the balls boxes under him on the right. A four or
   * a six scrolls a band with the word repeated UNDERNEATH the card (the card
   * stays on top); a wicket flips the plate instead. Mirrors Proud in
   * ScoreBar.tsx.
   */
  private fun drawProud(m: JSONObject): Float {
    val p = m.optJSONObject("palette") ?: return 0f
    val bg = color(p.optString("bg"), Color.rgb(16, 24, 46))
    val accent = color(p.optString("accent"), Color.rgb(255, 201, 60))
    val team = m.optJSONObject("team")
    val bat = broadcast(color(team?.optString("colour"), Color.RED))
    val bowl = broadcast(color(m.optString("opponentColour"), Color.RED))
    val ink = readableOn(bat)
    val bowlInk = readableOn(bowl)
    val sub = Color.argb(166, 255, 255, 255)
    val dark = Color.rgb(17, 19, 24)
    val muted = Color.rgb(93, 102, 117)

    val ev = flipEvent(m)
    // FAISAL, 2026-12-14 (all-designs audit): no band beyond the bar —
    // the animation must not grow the scoreboard. Every event flips
    // the score plate below, inside the resting bar's exact bounds.
    // The bar: batting colour, bowling block right, TARGET block middle.
    fill(bat)
    paint.setShadowLayer(22f, 0f, 4f, Color.argb(115, 0, 0, 0))
    canvas.drawRoundRect(RectF(40f, 560f, 1240f, 648f), 8f, 8f, paint)
    paint.clearShadowLayer()
    fill(shade(bowl, -0.05f))
    canvas.drawRect(RectF(828f, 560f, 1144f, 648f), paint)
    fill(bg)
    canvas.drawRect(RectF(700f, 560f, 828f, 648f), paint)
    // The plate — or the event word filling it.
    if (ev != null) {
      flipWord(RectF(136f, 560f, 352f, 648f), ev)
    } else {
      val overs = m.optString("overs").substringBefore(" / ")
      val shortText = (team?.optString("short") ?: "").uppercase()
      val scoreText = m.optString("score").replace('-', '/')
      text(13f, heavy, bat)
      val shortW = paint.measureText(shortText)
      text(30f, heavy, dark)
      val scoreW = paint.measureText(scoreText)
      text(12.5f, heavy, muted)
      val oversW = paint.measureText("$overs ov")
      var cx = 244f - (shortW + 7f + scoreW + 7f + oversW) / 2
      text(13f, heavy, bat)
      canvas.drawText(shortText, cx, 600f, paint)
      cx += shortW + 7f
      text(30f, heavy, dark)
      canvas.drawText(scoreText, cx, 600f, paint)
      cx += scoreW + 7f
      text(12.5f, heavy, muted)
      canvas.drawText("$overs ov", cx, 600f, paint)
      // The strip under the plate: the opponent and the venue, on the batting colour.
      fill(bat)
      canvas.drawRect(RectF(136f, 624f, 352f, 648f), paint)
      val venue = optStr(m, "venue")
      val stripText = "v ${m.optString("opponent").uppercase()}" + if (venue != null) " · ${venue.uppercase()}" else ""
      text(10.5f, heavy, ink, Paint.Align.CENTER)
      paint.letterSpacing = 0.11f
      canvas.drawText(fit(stripText, 200f), 244f, 640f, paint)
    }

    // The batters, the striker ticked in gold.
    val batters = m.optJSONArray("batters")
    if (batters != null) {
      for (i in 0 until min(2, batters.length())) {
        batterRow(batters.getJSONObject(i), 368f, 596f + i * 32f, 686f, 13.5f, 14f, 11f, ink, sub, accent, 3)
      }
    }

    // The TARGET (or CRR) block.
    val target = if (m.isNull("target")) 0 else m.optInt("target")
    val crr = optStr(m, "crr") ?: "—"
    text(9.5f, heavy, accent, Paint.Align.CENTER)
    paint.letterSpacing = 0.23f
    canvas.drawText(if (target > 0) "TARGET" else "CRR", 764f, 594f, paint)
    text(27f, heavy, Color.WHITE, Paint.Align.CENTER)
    canvas.drawText(if (target > 0) target.toString() else crr, 764f, 622f, paint)

    // The bowler, with this over as outlined boxes under him.
    val bowler = m.optJSONObject("bowler")
    val bowlerName = (bowler?.optString("name") ?: optStr(m, "opponentName") ?: "").uppercase()
    val figures = bowler?.optString("figures") ?: ""
    text(13f, heavy, accent)
    val figW = if (figures.isNotEmpty()) paint.measureText(figures) else 0f
    text(13.5f, heavy, bowlInk)
    canvas.drawText(fit(bowlerName, 1130f - 842f - figW - 9f), 842f, 596f, paint)
    if (figures.isNotEmpty()) {
      text(13f, heavy, accent, Paint.Align.RIGHT)
      canvas.drawText(figures, 1130f, 596f, paint)
    }
    overBoxes(m, 842f, 608f, 18f, p)

    // The badges last, standing proud of the bar above and below it — the
    // gallery logo large on a white plate with the short name beneath, or the
    // short name big where the logo would be. Mirrors the PSL badge.
    fun badge(x: Float, colour: Int, short: String, logoPath: String?, resolved: Bitmap?) {
      val rect = RectF(x, 550f, x + 88f, 658f)
      fill(colour)
      canvas.drawRoundRect(rect, 11f, 11f, paint)
      paint.reset()
      paint.isAntiAlias = true
      paint.style = Paint.Style.STROKE
      paint.strokeWidth = 1.5f
      paint.color = Color.argb(102, 255, 255, 255)
      canvas.drawRoundRect(rect, 11f, 11f, paint)
      val bmp = badgeBitmap(logoPath, resolved)
      if (bmp != null) {
        val iw = 88f * 0.72f
        val plate = RectF(x + (88f - iw) / 2, 566f, x + (88f + iw) / 2, 566f + iw)
        fill(Color.WHITE)
        canvas.drawRoundRect(plate, 8f, 8f, paint)
        canvas.save()
        canvas.clipRect(plate)
        paint.reset()
        paint.isAntiAlias = true
        paint.isFilterBitmap = true
        canvas.drawBitmap(bmp, null, plate, paint)
        canvas.restore()
        text(10.5f, heavy, readableOn(colour), Paint.Align.CENTER)
        canvas.drawText(fit(short.uppercase(), 80f), x + 44f, 646f, paint)
      } else {
        text(26f, heavy, readableOn(colour), Paint.Align.CENTER)
        canvas.drawText(fit(short.uppercase(), 78f), x + 44f, 612f, paint)
        text(10.5f, heavy, readableOn(colour), Paint.Align.CENTER)
        canvas.drawText(fit(short.uppercase(), 80f), x + 44f, 646f, paint)
      }
    }
    badge(40f, bat, team?.optString("short") ?: "", team?.optString("logo"), logoTeamBmp)
    badge(1152f, bowl, m.optString("opponent"), m.optString("opponentLogo"), logoOppBmp)
    return 550f
  }

  /** Upright stream (720 wide): team + score + this over on top, batters and bowler below, strip under. */
  private fun drawTall(m: JSONObject): Float {
    val p = m.optJSONObject("palette") ?: return 0f
    val bg = color(p.optString("bg"), Color.BLACK)
    val panel = color(p.optString("panel"), Color.DKGRAY)
    val ink = color(p.optString("text"))
    val muted = color(p.optString("muted"), Color.LTGRAY)
    val accent = color(p.optString("accent"), Color.YELLOW)
    val strip = m.optJSONArray("strip")
    val stripCount = strip?.length() ?: 0
    val corner = 8f

    val x0 = 20f
    val w = W - 40f
    val topH = 70f
    val lowH = 74f
    val barH = topH + lowH
    val stripH = if (stripCount > 0 || (m.optJSONArray("facts")?.length() ?: 0) > 0) 30f else 0f
    val y0 = H - 40f - stripH - barH
    val bar = RectF(x0, y0, x0 + w, y0 + barH)

    fill(bg)
    paint.setShadowLayer(22f, 0f, 4f, Color.argb(115, 0, 0, 0))
    canvas.drawRoundRect(bar, corner, corner, paint)
    paint.clearShadowLayer()
    canvas.save()
    canvas.clipPath(Path().apply { addRoundRect(bar, corner, corner, Path.Direction.CW) })

    // Top row: slanted team block, score, this over
    val team = m.optJSONObject("team")
    val teamColour = color(team?.optString("colour"), Color.RED)
    val teamW = 104f
    fill(teamColour)
    canvas.drawPath(Path().apply {
      moveTo(x0, y0)
      lineTo(x0 + teamW, y0)
      lineTo(x0 + teamW - SLANT, y0 + topH)
      lineTo(x0, y0 + topH)
      close()
    }, paint)
    val tallLogo = badgeBitmap(team?.optString("logo"), logoTeamBmp)
    if (tallLogo != null) drawLogo(tallLogo, x0 + (teamW - SLANT) / 2, y0 + topH / 2, 22f)
    else {
      text(30f, heavyItalic, readableOn(teamColour), Paint.Align.CENTER)
      canvas.drawText((team?.optString("short") ?: "").uppercase(), x0 + (teamW - SLANT) / 2, y0 + topH / 2 + 11f, paint)
    }

    val sx = x0 + teamW + 10f
    val score = m.optString("score")
    text(40f, heavy, ink)
    canvas.drawText(score, sx, y0 + 42f, paint)
    val scoreW = paint.measureText(score)
    text(15f, heavy, muted)
    canvas.drawText("${m.optString("overs")} OV", sx, y0 + 62f, paint)

    val chips = m.optJSONArray("chips")
    val n = chips?.length() ?: 0
    val from = max(0, n - 6)
    var chipsW = 0f
    for (i in from until n) chipsW += chipWidth(chips!!.getJSONObject(i), if (i == n - 1) 28f else 26f) + 5f
    var cx = max(sx + scoreW + 16f, x0 + w - 12f - chipsW)
    for (i in from until n) {
      val size = if (i == n - 1) 28f else 26f
      cx += chip(chips!!.getJSONObject(i), cx, y0 + topH / 2 - size / 2, size) + 5f
    }
    // The flip: the top row's score zone becomes the event banner.
    flipEvent(m)?.let { flipWord(RectF(x0 + teamW, y0, x0 + w, y0 + topH), it) }

    // Lower row on the panel: two batters left, bowler right
    val ly = y0 + topH
    fill(panel)
    canvas.drawRect(x0, ly, x0 + w, ly + lowH, paint)
    val batW = w * 0.6f
    val batters = m.optJSONArray("batters")
    for (i in 0 until (batters?.length() ?: 0)) {
      val b = batters!!.getJSONObject(i)
      val y = ly + 30f + i * 28f
      val onStrike = b.optBoolean("onStrike")
      if (onStrike) {
        fill(accent)
        canvas.drawRect(x0 + 10f, y - 17f, x0 + 14f, y + 4f, paint)
      }
      val fig = "${b.optInt("runs")} (${b.optInt("balls")})"
      text(19f, heavy, ink, Paint.Align.RIGHT)
      canvas.drawText(fig, x0 + batW - 10f, y, paint)
      val figW = paint.measureText(fig)
      text(19f, if (onStrike) heavy else normal, ink)
      canvas.drawText(fit(b.optString("name").uppercase(), batW - figW - 40f), x0 + 22f, y, paint)
    }
    val bx = x0 + batW + 12f
    fill(bg)
    canvas.drawRect(x0 + batW, ly + 10f, x0 + batW + 1.5f, ly + lowH - 10f, paint)
    val bowler = m.optJSONObject("bowler")
    val tSlide = if (bowlerT >= 0f && bowlerT < 1f) (1f - bowlerT) * 26f else 0f
    bowlerPulse(bx - 6f + tSlide, ly + 8f, w - batW - 12f, 58f, accent)
    text(17f, heavy, ink)
    val bowlerName = (if (bowler != null) bowler.optString("name") else m.optString("opponent")).uppercase()
    canvas.drawText(fit(bowlerName, w - batW - 24f), bx + tSlide, ly + 30f, paint)
    if (bowler != null) {
      text(19f, heavy, accent)
      canvas.drawText(bowler.optString("figures"), bx + tSlide, ly + 58f, paint)
    }

    fill(teamColour)
    canvas.drawRect(x0, y0, x0 + w, y0 + 4f, paint)
    canvas.restore()

    val tallFacts = factsAsStrip(m, 3)
    drawStrip(tallFacts ?: strip, tallFacts?.length() ?: stripCount, x0, y0 + barH + 6f, stripH - 6f, w, bg, panel, ink, accent)
    return y0
  }

  /** The information strip; on a narrow frame only what fits is shown, most important first. */
  private fun drawStrip(
    strip: org.json.JSONArray?,
    count: Int,
    x0: Float,
    sy: Float,
    h: Float,
    maxW: Float,
    bg: Int,
    panel: Int,
    ink: Int,
    accent: Int,
  ) {
    if (count == 0 || strip == null) return
    text(17f, heavy, ink)
    val widths = FloatArray(count) { paint.measureText(strip.getJSONObject(it).optString("text")) + 28f }
    var shown = count
    while (shown > 1 && widths.take(shown).sum() > maxW) shown--
    fill(bg)
    canvas.drawRoundRect(RectF(x0, sy, x0 + widths.take(shown).sum(), sy + h), 4f, 4f, paint)
    var sx = x0
    var prevHot = false
    for (i in 0 until shown) {
      val s = strip.getJSONObject(i)
      val hot = s.optBoolean("hot")
      val sw = widths[i]
      if (hot) {
        fill(accent)
        canvas.drawRect(sx, sy, sx + sw, sy + h, paint)
      } else if (i > 0 && !prevHot) {
        fill(panel)
        canvas.drawRect(sx, sy + 5f, sx + 1.5f, sy + h - 5f, paint)
      }
      text(17f, heavy, if (hot) readableOn(accent) else ink)
      canvas.drawText(s.optString("text"), sx + 14f, sy + h / 2f + 6f, paint)
      sx += sw
      prevHot = hot
    }
  }

  private fun drawWide(m: JSONObject): Float {
    val p = m.optJSONObject("palette") ?: return 0f
    val bg = color(p.optString("bg"), Color.BLACK)
    val panel = color(p.optString("panel"), Color.DKGRAY)
    val ink = color(p.optString("text"))
    val muted = color(p.optString("muted"), Color.LTGRAY)
    val accent = color(p.optString("accent"), Color.YELLOW)
    val strip = m.optJSONArray("strip")
    val stripCount = strip?.length() ?: 0
    val corner = min(m.optDouble("corner", 8.0).toFloat(), 8f)

    val barH = 84f
    val stripH = if (stripCount > 0 || (m.optJSONArray("facts")?.length() ?: 0) > 0) 30f else 0f
    val x0 = 40f
    val w = W - 80f
    val y0 = H - 28f - stripH - barH
    val bar = RectF(x0, y0, x0 + w, y0 + barH)

    // Shadow + background (depth pass, 2026-12-09 — FAISAL's no-flat rule:
    // a stronger cast shadow, a lit line under the top edge and a shade
    // line along the bottom, so the generic bar reads as a raised plate).
    fill(bg)
    paint.setShadowLayer(26f, 0f, 7f, Color.argb(140, 0, 0, 0))
    canvas.drawRoundRect(bar, corner, corner, paint)
    paint.clearShadowLayer()

    canvas.save()
    val clip = Path().apply { addRoundRect(bar, corner, corner, Path.Direction.CW) }
    canvas.clipPath(clip)
    fill(Color.argb(51, 255, 255, 255))
    canvas.drawRect(RectF(x0, y0 + 3f, x0 + w, y0 + 4.5f), paint)
    fill(Color.argb(46, 0, 0, 0))
    canvas.drawRect(RectF(x0, y0 + barH - 2.5f, x0 + w, y0 + barH), paint)

    // Team block with a slanted right edge
    val team = m.optJSONObject("team")
    val teamColour = color(team?.optString("colour"), Color.RED)
    val teamW = 132f
    fill(teamColour)
    val slant = Path().apply {
      moveTo(x0, y0)
      lineTo(x0 + teamW, y0)
      lineTo(x0 + teamW - SLANT, y0 + barH)
      lineTo(x0, y0 + barH)
      close()
    }
    canvas.drawPath(slant, paint)
    val wideLogo = badgeBitmap(team?.optString("logo"), logoTeamBmp)
    if (wideLogo != null) drawLogo(wideLogo, x0 + (teamW - SLANT) / 2, y0 + barH / 2, 26f)
    else {
      text(36f, heavyItalic, readableOn(teamColour), Paint.Align.CENTER)
      canvas.drawText((team?.optString("short") ?: "").uppercase(), x0 + (teamW - SLANT) / 2, y0 + barH / 2 + 13f, paint)
    }

    // Score and overs
    var x = x0 + teamW + 14f
    val score = m.optString("score")
    text(48f, heavy, ink)
    canvas.drawText(score, x, y0 + 50f, paint)
    val scoreW = paint.measureText(score)
    text(17f, heavy, muted)
    val overs = "${m.optString("overs")} OV · v ${m.optString("opponent").uppercase()}"
    canvas.drawText(overs, x, y0 + 72f, paint)
    x += max(scoreW, paint.measureText(overs)) + 26f

    // The flip: the score zone itself becomes the event banner (the light-from-above
    // wash below still passes over it, as it does over the score).
    flipEvent(m)?.let { flipWord(RectF(x0 + teamW, y0, x - 16f, y0 + barH), it) }

    // Batters panel
    val bowlerW = 340f
    val batW = x0 + w - bowlerW - x
    fill(panel)
    canvas.drawRect(x, y0, x + batW, y0 + barH, paint)
    val batters = m.optJSONArray("batters")
    for (i in 0 until (batters?.length() ?: 0)) {
      val b = batters!!.getJSONObject(i)
      val y = y0 + 34f + i * 30f
      val onStrike = b.optBoolean("onStrike")
      if (onStrike) {
        fill(accent)
        canvas.drawRect(x + 12f, y - 19f, x + 16f, y + 5f, paint)
      }
      val balls = b.optInt("balls").toString()
      text(18f, normal, muted, Paint.Align.RIGHT)
      val ballsW = paint.measureText(balls)
      canvas.drawText(balls, x + batW - 16f, y, paint)
      val runs = b.optInt("runs").toString()
      text(24f, heavy, ink, Paint.Align.RIGHT)
      canvas.drawText(runs, x + batW - 22f - ballsW, y, paint)
      val figW = paint.measureText(runs) + ballsW + 10f
      text(22f, if (onStrike) heavy else normal, ink)
      canvas.drawText(fit(b.optString("name").uppercase(), batW - figW - 50f), x + 26f, y, paint)
    }

    // Bowler + this over
    val bx = x0 + w - bowlerW + 18f
    val bowler = m.optJSONObject("bowler")
    val bowlerName = (if (bowler != null) bowler.optString("name") else m.optString("opponent")).uppercase()
    val figures = bowler?.optString("figures") ?: ""
    val wSlide = if (bowlerT >= 0f && bowlerT < 1f) (1f - bowlerT) * 26f else 0f
    bowlerPulse(bx - 6f + wSlide, y0 + 8f, bowlerW - 24f, 30f, accent)
    text(19f, heavy, accent)
    val figW = if (figures.isNotEmpty()) paint.measureText(figures) + 10f else 0f
    text(19f, heavy, ink)
    val shown = fit(bowlerName, bowlerW - 36f - figW)
    canvas.drawText(shown, bx + wSlide, y0 + 30f, paint)
    if (figures.isNotEmpty()) {
      val nameW = paint.measureText(shown)
      text(19f, heavy, accent)
      canvas.drawText(figures, bx + wSlide + nameW + 10f, y0 + 30f, paint)
    }
    var cx = bx
    val chips = m.optJSONArray("chips")
    val n = chips?.length() ?: 0
    val from = max(0, n - 8)
    for (i in from until n) {
      val size = if (i == n - 1) 32f else 30f
      cx += chip(chips!!.getJSONObject(i), cx, y0 + 44f - (size - 30f) / 2f, size) + 6f
    }

    // Light from above, team colour along the top edge
    paint.reset()
    paint.shader = LinearGradient(
      0f, y0, 0f, y0 + barH,
      intArrayOf(Color.argb(26, 255, 255, 255), Color.argb(0, 255, 255, 255), Color.argb(46, 0, 0, 0)),
      floatArrayOf(0f, 0.5f, 1f),
      Shader.TileMode.CLAMP,
    )
    canvas.drawRect(bar, paint)
    paint.shader = null
    fill(teamColour)
    canvas.drawRect(x0, y0, x0 + w, y0 + 4f, paint)
    canvas.restore()

    val wideFacts = factsAsStrip(m, 3)
    drawStrip(wideFacts ?: strip, wideFacts?.length() ?: stripCount, x0, y0 + barH + 6f, stripH - 6f, w, bg, panel, ink, accent)
    return y0
  }

  private fun chipWidth(c: JSONObject, size: Float): Float {
    text(size * 0.5f, heavy, Color.WHITE, Paint.Align.CENTER)
    return max(size, paint.measureText(c.optString("label")) + size * 0.5f)
  }

  private fun chip(c: JSONObject, x: Float, y: Float, size: Float): Float {
    val label = c.optString("label")
    text(size * 0.5f, heavy, color(c.optString("fg")), Paint.Align.CENTER)
    val w = max(size, paint.measureText(label) + size * 0.5f)
    val r = RectF(x, y, x + w, y + size)
    val bg = c.optString("bg")
    if (bg != "transparent") {
      fill(color(bg))
      canvas.drawRoundRect(r, size / 2, size / 2, paint)
    }
    val border = c.optString("border", "")
    if (border.isNotBlank() && border != "null") {
      fill(color(border))
      paint.style = Paint.Style.STROKE
      paint.strokeWidth = 2f
      canvas.drawRoundRect(r, size / 2, size / 2, paint)
    }
    text(size * 0.5f, heavy, color(c.optString("fg")), Paint.Align.CENTER)
    canvas.drawText(label, x + w / 2, y + size / 2 + size * 0.18f, paint)
    return w
  }

  private fun easeOut(t: Float) = 1f - (1f - t).pow(3)
  private fun easeIn(t: Float) = t.pow(3)

  /** Full-width sweep: accent stripe and colour band in from the left, hold with a glint, out right. */
  private fun drawCelebration(c: Celebration) {
    val t = c.t
    val inEnd = 0.16f
    val outStart = 0.84f
    val w = W.toFloat()
    val offset = when {
      t < inEnd -> -w * (1f - easeOut(t / inEnd))
      t > outStart -> w * easeIn((t - outStart) / (1f - outStart))
      else -> 0f
    }
    val lag = if (t < inEnd) -w * (1f - easeOut(min(1f, t / (inEnd * 0.8f)))) else offset
    val cy = H * (if (tall) 0.45f else 0.4f)
    val h = if (tall) 130f else 150f
    val colour = color(c.colour, Color.BLUE)
    val accent = color(c.accent, Color.YELLOW)

    fill(accent)
    paint.alpha = 242
    canvas.drawPath(Path().apply {
      moveTo(lag - 10f, cy - h / 2 - 10f)
      lineTo(lag + w + 30f, cy - h / 2 - 10f)
      lineTo(lag + w - 30f, cy + h / 2 + 10f)
      lineTo(lag - 70f, cy + h / 2 + 10f)
      close()
    }, paint)

    fill(colour)
    paint.setShadowLayer(30f, 0f, 6f, Color.argb(115, 0, 0, 0))
    canvas.drawPath(Path().apply {
      moveTo(offset - 20f, cy - h / 2)
      lineTo(offset + w + 100f, cy - h / 2)
      lineTo(offset + w + 20f, cy + h / 2)
      lineTo(offset - 100f, cy + h / 2)
      close()
    }, paint)
    paint.clearShadowLayer()

    if (t > inEnd && t < outStart) {
      val g = (t - inEnd) / (outStart - inEnd)
      val gx = offset - 200f + g * (w + 400f)
      paint.reset()
      paint.shader = LinearGradient(
        gx - 120f, 0f, gx + 120f, 0f,
        intArrayOf(Color.argb(0, 255, 255, 255), Color.argb(56, 255, 255, 255), Color.argb(0, 255, 255, 255)),
        null,
        Shader.TileMode.CLAMP,
      )
      canvas.drawRect(offset, cy - h / 2, offset + w, cy + h / 2, paint)
      paint.shader = null
    }

    val ink = readableOn(colour)
    val hasSub = c.sub.isNotBlank()
    text(if (tall) 84f else 104f, heavyItalic, ink, Paint.Align.CENTER)
    // A long label/sub ran off both edges (the moment sub-line's
    // shape, one painter over): shrink to the frame.
    canvas.drawText(fit(c.label, w * 0.94f), offset + w / 2, cy + 36f - (if (hasSub) 14f else 0f), paint)
    if (hasSub) {
      text(if (tall) 22f else 26f, heavy, ink, Paint.Align.CENTER)
      paint.alpha = 235
      canvas.drawText(fit(c.sub, w * 0.94f), offset + w / 2, cy + 59f, paint)
    }
  }
  /** A neumorphic badge, mirroring NeuDisc in ScoreBar.tsx: a disc of the bar's
   * own matte stuff raised by the dual light, the team colour seated inside. */
  private fun neuDisc(cx: Float, cy: Float, r: Float, colour: Int, short: String, bg: Int, logoPath: String?, resolved: Bitmap?) {
    val c = broadcast(colour)
    fill(bg)
    paint.setShadowLayer(10f, 5f, 5f, Color.argb(89, 58, 64, 85))
    canvas.drawCircle(cx, cy, r, paint)
    paint.clearShadowLayer()
    paint.reset()
    paint.isAntiAlias = true
    paint.style = Paint.Style.STROKE
    paint.strokeWidth = 1.5f
    paint.color = Color.argb(230, 255, 255, 255)
    canvas.drawCircle(cx - r * 0.06f, cy - r * 0.06f, r - 1f, paint)
    paint.style = Paint.Style.FILL
    val ir = r * 0.76f
    paint.shader = LinearGradient(cx, cy - ir, cx, cy + ir, intArrayOf(shade(c, 0.18f), c, shade(c, -0.06f)), null, Shader.TileMode.CLAMP)
    canvas.drawCircle(cx, cy, ir, paint)
    paint.shader = null
    val bmp = badgeBitmap(logoPath, resolved)
    if (bmp != null) drawLogo(bmp, cx, cy, ir * 0.76f) else {
      text(ir * 0.56f, heavy, readableOn(c), Paint.Align.CENTER)
      canvas.drawText(fit(short.uppercase(), ir * 1.6f), cx, cy + ir * 0.20f, paint)
    }
    paint.reset()
    paint.isAntiAlias = true
    fill(Color.argb(64, 255, 255, 255))
    canvas.drawOval(RectF(cx - ir * 0.60f, cy - ir * 0.78f, cx + ir * 0.60f, cy - ir * 0.26f), paint)
    paint.reset()
    paint.isAntiAlias = true
  }

  /** A raised neumorphic pill outline: soft dark shade below-right, the matte
   * fill, a pale line caught along the top. */
  private fun neuPill(x: Float, y: Float, w: Float, h: Float, bg: Int) {
    fill(Color.argb(56, 58, 64, 85))
    canvas.drawRoundRect(RectF(x + 4f, y + 4f, x + w + 4f, y + h + 4f), h / 2, h / 2, paint)
    fill(bg)
    canvas.drawRoundRect(RectF(x, y, x + w, y + h), h / 2, h / 2, paint)
    fill(Color.argb(242, 255, 255, 255))
    canvas.drawRect(RectF(x + h / 2, y + 1f, x + w - h / 2, y + 3f), paint)
  }

  /**
   * Neumorphism (30-design batch, 2026-12-09): a matte embossed strip in one
   * soft neutral stuff. Nothing on the bar has a colour of its own except the
   * play: sections are only raised out of the slab or pressed into it, told
   * apart by the dual light — pale above-left, soft shade below-right. The
   * score sits in a recessed well in the batting colour; the badges are
   * raised discs with the team colours seated inside; batters and bowler
   * ride raised pills underneath. Mirrors Neumorph in ScoreBar.tsx.
   */
  private fun drawNeumorph(m: JSONObject): Float {
    val p = m.optJSONObject("palette") ?: return 0f
    val bg = color(p.optString("bg"), Color.rgb(228, 231, 239))
    val ink = color(p.optString("text"), Color.rgb(35, 41, 70))
    val muted = color(p.optString("muted"), Color.rgb(90, 96, 118))
    val accent = color(p.optString("accent"), Color.rgb(185, 138, 28))
    val team = m.optJSONObject("team")
    val teamColour = color(team?.optString("colour"), Color.RED)
    val oppColour = color(m.optString("opponentColour"), Color.RED)
    val tc = broadcast(teamColour)
    val oc = broadcast(oppColour)

    // The matte slab, raised by the dual light.
    fill(Color.argb(71, 58, 64, 85))
    canvas.drawRoundRect(RectF(53f, 548f, 1241f, 652f), 24f, 24f, paint)
    fill(Color.argb(115, 255, 255, 255))
    canvas.drawRoundRect(RectF(39f, 533f, 1227f, 637f), 24f, 24f, paint)
    fill(bg)
    canvas.drawRoundRect(RectF(46f, 540f, 1234f, 644f), 24f, 24f, paint)

    // The recessed score well; the flip fills it, the recess lines stay over it.
    val well = RectF(204f, 556f, 520f, 628f)
    val ev = flipEvent(m)
    if (ev != null) {
      canvas.save()
      canvas.clipPath(Path().apply { addRoundRect(well, 16f, 16f, Path.Direction.CW) })
      flipWord(well, ev)
      canvas.restore()
    } else {
      fill(shade(bg, -0.05f))
      canvas.drawRoundRect(well, 16f, 16f, paint)
      text(12.5f, heavy, muted)
      canvas.drawText(fit((team?.optString("name") ?: "").uppercase(), 280f), 222f, 584f, paint)
      val scoreText = m.optString("score").replace('-', '/')
      text(44f, heavy, tc)
      canvas.drawText(scoreText, 220f, 620f, paint)
      val sw = paint.measureText(scoreText)
      text(16f, heavy, ink)
      canvas.drawText("${m.optString("overs").substringBefore(" / ")} ov", 220f + sw + 10f, 620f, paint)
    }
    fill(Color.argb(41, 58, 64, 85))
    canvas.drawRect(RectF(216f, 556f, 508f, 559f), paint)
    fill(Color.argb(230, 255, 255, 255))
    canvas.drawRect(RectF(216f, 625f, 508f, 628f), paint)

    // The facts embossed on the slab's face.
    val title = optStr(m, "title")
    if (title != null) {
      text(13f, heavy, muted)
      canvas.drawText(fit(title.uppercase(), 380f), 548f, 580f, paint)
      factLine(m, 2, 548f, 612f, 16.5f, muted, ink, 950f)
    } else {
      factLine(m, 2, 548f, 606f, 16.5f, muted, ink, 950f)
    }

    // The fielding side at the right.
    val oppState = if (!m.isNull("opponentScore")) "${m.optString("opponentScore")} (${optStr(m, "opponentOvers") ?: ""})" else "YET TO BAT"
    text(17f, heavy, ink, Paint.Align.RIGHT)
    canvas.drawText(fit((optStr(m, "opponentName") ?: "").uppercase(), 200f), 1086f, 584f, paint)
    text(13.5f, heavy, muted, Paint.Align.RIGHT)
    canvas.drawText(oppState, 1086f, 608f, paint)

    neuDisc(126f, 592f, 54f, teamColour, team?.optString("short") ?: "", bg, team?.optString("logo"), logoTeamBmp)
    neuDisc(1156f, 592f, 40f, oppColour, m.optString("opponent"), bg, optStr(m, "opponentLogo"), logoOppBmp)

    // The players on raised pills underneath.
    val batters = m.optJSONArray("batters")
    var px = 196f
    for (i in 0 until (batters?.length() ?: 0)) {
      val b = batters!!.getJSONObject(i)
      val onStrike = b.optBoolean("onStrike")
      val name = b.optString("name").uppercase()
      text(20f, heavy, ink)
      val nw = paint.measureText(name)
      val starW = if (onStrike) paint.measureText(" *") else 0f
      text(22f, heavy, tc)
      val rw = paint.measureText(b.optInt("runs").toString())
      text(15f, heavy, muted)
      val bw = paint.measureText("(${b.optInt("balls")})")
      val w = 32f + nw + starW + 8f + rw + 7f + bw
      neuPill(px, 656f, w, 36f, bg)
      var tx = px + 16f
      text(20f, heavy, ink)
      canvas.drawText(name, tx, 680f, paint)
      tx += nw
      if (onStrike) {
        text(20f, heavy, tc)
        canvas.drawText(" *", tx, 680f, paint)
        tx += starW
      }
      tx += 8f
      text(22f, heavy, tc)
      canvas.drawText(b.optInt("runs").toString(), tx, 680f, paint)
      tx += rw + 7f
      text(15f, heavy, muted)
      canvas.drawText("(${b.optInt("balls")})", tx, 680f, paint)
      px += w + 12f
    }
    // The bowler pill at the right, this over inline.
    val bowler = m.optJSONObject("bowler")
    val bName = (bowler?.optString("name") ?: optStr(m, "opponentName") ?: "").uppercase()
    val bFig = bowler?.optString("figures") ?: ""
    text(9f, heavy, muted)
    val lw = paint.measureText("BOWLING")
    text(20f, heavy, ink)
    val bnw = paint.measureText(bName)
    text(18f, heavy, oc)
    val bfw = if (bFig.isNotEmpty()) paint.measureText(bFig) else 0f
    val chips = m.optJSONArray("chips")
    val nChips = chips?.length() ?: 0
    val shown = min(nChips, 6)
    val cw = if (shown > 0) shown * 22f - 3f else 0f
    val bw2 = 30f + lw + 10f + bnw + (if (bFig.isNotEmpty()) 9f + bfw else 0f) + (if (cw > 0) 10f + cw else 0f)
    val bx = 1234f - bw2
    neuPill(bx, 656f, bw2, 36f, bg)
    var btx = bx + 15f
    text(9f, heavy, muted)
    canvas.drawText("BOWLING", btx, 680f, paint)
    btx += lw + 10f
    text(20f, heavy, ink)
    canvas.drawText(bName, btx, 680f, paint)
    btx += bnw
    if (bFig.isNotEmpty()) {
      btx += 9f
      text(18f, heavy, oc)
      canvas.drawText(bFig, btx, 680f, paint)
      btx += bfw
    }
    var ccx = btx + 10f + 9.5f
    for (i in max(0, nChips - shown) until nChips) {
      ballDisc(chips!!.getJSONObject(i), ccx, 674f, 9.5f, i == nChips - 1, Color.argb(30, 35, 41, 70), p)
      ccx += 22f
    }
    // The chase banner on a raised accent pill.
    val banner = optStr(m, "banner")
    if (banner != null) {
      val bannerUp = banner.uppercase()
      text(13f, heavy, readableOn(accent))
      val tw = paint.measureText(bannerUp) + 26f
      if (px + 14f + tw < bx - 10f) {
        fill(accent)
        paint.setShadowLayer(6f, 3f, 3f, Color.argb(64, 58, 64, 85))
        canvas.drawRoundRect(RectF(px + 14f, 660f, px + 14f + tw, 688f), 14f, 14f, paint)
        paint.clearShadowLayer()
        text(13f, heavy, readableOn(accent))
        canvas.drawText(bannerUp, px + 27f, 679f, paint)
      }
    }
    return 540f
  }

  /** One floating glass pane of the Glassmorphism strip (native). */
  private fun glassPane(r: RectF) {
    fill(Color.argb(26, 255, 255, 255))
    canvas.drawRoundRect(r, 14f, 14f, paint)
    strokeRoundRect(r, 14f, Color.argb(71, 255, 255, 255), 1f)
    fill(Color.argb(89, 255, 255, 255))
    canvas.drawRect(RectF(r.left + 10f, r.top, r.right - 10f, r.top + 1.5f), paint)
  }

  /**
   * Glassmorphism (30-design batch, 2026-12-09): one translucent frosted-glass
   * strip floating over the picture — a thick bright glass rim, and the play
   * floating inside it as separate glass sections: the score pane, the
   * batters pane, the bowler pane and the fielding pane. The rotating facts
   * ride as small glass tablets underneath. NO reflection wash anywhere:
   * the diagonal glare band was removed at FAISAL's word (2026-12-09).
   * Mirrors GlassMorph in ScoreBar.tsx.
   */
  private fun drawGlassMorph(m: JSONObject): Float {
    val p = m.optJSONObject("palette") ?: return 0f
    val accent = color(p.optString("accent"), Color.rgb(126, 208, 255))
    val team = m.optJSONObject("team")
    val teamColour = color(team?.optString("colour"), Color.RED)
    val oppColour = color(m.optString("opponentColour"), Color.RED)

    // The frosted strip.
    val strip = RectF(46f, 542f, 1234f, 650f)
    paint.reset()
    paint.isAntiAlias = true
    paint.setShadowLayer(16f, 0f, 9f, Color.argb(128, 0, 0, 0))
    paint.shader = LinearGradient(0f, 542f, 0f, 650f, intArrayOf(Color.argb(199, 42, 64, 104), Color.argb(214, 20, 32, 58), Color.argb(224, 13, 21, 40)), null, Shader.TileMode.CLAMP)
    canvas.drawRoundRect(strip, 20f, 20f, paint)
    paint.shader = null
    paint.clearShadowLayer()
    strokeRoundRect(strip, 20f, Color.argb(102, 255, 255, 255), 3f)
    strokeRoundRect(RectF(50f, 546f, 1230f, 646f), 17f, Color.argb(38, 255, 255, 255), 1f)
    // NO reflection wash — the diagonal glare band was removed at FAISAL's
    // word (2026-12-09; it ate the team name and score).

    // The score pane; the flip fills it, the glass rim stays.
    val pane = RectF(62f, 554f, 348f, 638f)
    fill(Color.argb(33, 255, 255, 255))
    canvas.drawRoundRect(pane, 14f, 14f, paint)
    strokeRoundRect(pane, 14f, Color.argb(82, 255, 255, 255), 1f)
    disc3d(102f, 596f, 27f, teamColour, team?.optString("short") ?: "", team?.optString("logo"), logoTeamBmp)
    text(12.5f, heavy, Color.WHITE)
    canvas.drawText(fit((team?.optString("name") ?: "").uppercase(), 190f), 142f, 584f, paint)
    val ev = flipEvent(m)
    if (ev != null) {
      // Only the score line flips; logo + name stay (all-designs audit).
      canvas.save()
      canvas.clipPath(Path().apply { addRoundRect(pane, 14f, 14f, Path.Direction.CW) })
      flipWord(RectF(134f, 588f, 340f, 632f), ev)
      canvas.restore()
    } else {
      val scoreText = m.optString("score").replace('-', '/')
      text(40f, heavy, Color.WHITE)
      canvas.drawText(scoreText, 140f, 624f, paint)
      val sw = paint.measureText(scoreText)
      text(14f, heavy, Color.rgb(199, 214, 242))
      canvas.drawText("${m.optString("overs").substringBefore(" / ")} ov", 140f + sw + 9f, 624f, paint)
    }
    // The batters and bowler panes.
    glassPane(RectF(364f, 554f, 764f, 638f))
    batters3d(m, 382f, 586f, accent, 19f, 20f, 14f, 30f)
    glassPane(RectF(780f, 554f, 1016f, 638f))
    bowler3d(m, 796f, 558f, accent, p, Color.rgb(143, 165, 204), 10.5f, 18f, 15.5f)
    // The fielding pane.
    glassPane(RectF(1032f, 554f, 1218f, 638f))
    disc3d(1066f, 596f, 24f, oppColour, m.optString("opponent"), optStr(m, "opponentLogo"), logoOppBmp)
    text(14.5f, heavy, Color.WHITE, Paint.Align.RIGHT)
    canvas.drawText(fit((optStr(m, "opponentName") ?: "").uppercase(), 118f), 1204f, 588f, paint)
    text(12f, heavy, Color.rgb(159, 176, 201), Paint.Align.RIGHT)
    canvas.drawText(if (!m.isNull("opponentScore")) "${m.optString("opponentScore")} (${optStr(m, "opponentOvers") ?: ""})" else "YET TO BAT", 1204f, 610f, paint)

    // The facts as glass tablets underneath; the banner at the right.
    val tablets = rotFacts(m, 2) ?: factsAsStrip(m, 2)
    var fx = 60f
    if (tablets != null) {
      for (i in 0 until tablets.length()) {
        val t = tablets.getJSONObject(i).optString("text")
        if (t.isEmpty()) continue
        val w = factW(t, 13f) + 20f
        fill(Color.argb(140, 10, 16, 34))
        canvas.drawRoundRect(RectF(fx, 662f, fx + w, 688f), 9f, 9f, paint)
        strokeRoundRect(RectF(fx, 662f, fx + w, 688f), 9f, Color.argb(64, 255, 255, 255), 1f)
        drawFact(t, fx + 10f, 679f, 13f, Color.rgb(220, 230, 245), accent)
        fx += w + 8f
      }
    }
    val banner = optStr(m, "banner")
    if (banner != null) {
      val bannerUp = banner.uppercase()
      text(12.5f, heavy, readableOn(accent))
      val tw = paint.measureText(bannerUp) + 22f
      fill(accent)
      canvas.drawRoundRect(RectF(1218f - tw, 662f, 1218f, 688f), 9f, 9f, paint)
      text(12.5f, heavy, readableOn(accent))
      canvas.drawText(bannerUp, 1218f - tw + 11f, 679f, paint)
    }
    return 542f
  }

  /** A skeuomorphic badge, mirroring SkeuoDisc in ScoreBar.tsx: a brushed-steel
   * ring with the team's colour enamelled inside it. */
  private fun skeuoDisc(cx: Float, cy: Float, r: Float, colour: Int, short: String, logoPath: String?, resolved: Bitmap?) {
    val c = broadcast(colour)
    paint.reset()
    paint.isAntiAlias = true
    paint.setShadowLayer(10f, 0f, 5f, Color.argb(115, 0, 0, 0))
    paint.shader = LinearGradient(cx, cy - r, cx, cy + r, intArrayOf(Color.rgb(226, 231, 238), Color.rgb(152, 161, 177), Color.rgb(201, 209, 221), Color.rgb(126, 135, 152)), null, Shader.TileMode.CLAMP)
    canvas.drawCircle(cx, cy, r, paint)
    paint.shader = null
    paint.clearShadowLayer()
    val ir = r * 0.74f
    paint.shader = LinearGradient(cx, cy - ir, cx, cy + ir, intArrayOf(shade(c, 0.16f), c, shade(c, -0.08f)), null, Shader.TileMode.CLAMP)
    canvas.drawCircle(cx, cy, ir, paint)
    paint.shader = null
    val bmp = badgeBitmap(logoPath, resolved)
    if (bmp != null) drawLogo(bmp, cx, cy, ir * 0.78f) else {
      text(ir * 0.56f, heavy, readableOn(c), Paint.Align.CENTER)
      canvas.drawText(fit(short.uppercase(), ir * 1.6f), cx, cy + ir * 0.20f, paint)
    }
    paint.reset()
    paint.isAntiAlias = true
    fill(Color.argb(56, 255, 255, 255))
    canvas.drawOval(RectF(cx - ir * 0.60f, cy - ir * 0.78f, cx + ir * 0.60f, cy - ir * 0.26f), paint)
    paint.reset()
    paint.isAntiAlias = true
  }

  /**
   * Skeuomorphism (30-design batch, 2026-12-09): a physical scoreboard — a
   * dark leather body with a stitched seam, a brushed-steel rail across the
   * top carrying the match title between two screws, the score engraved on a
   * brass plate, steel-ringed enamel badges, and the players on riveted
   * leather tabs hanging below. Mirrors Skeuo in ScoreBar.tsx.
   */
  private fun drawSkeuo(m: JSONObject): Float {
    val p = m.optJSONObject("palette") ?: return 0f
    val bg = color(p.optString("bg"), Color.rgb(46, 29, 20))
    val panel = color(p.optString("panel"), Color.rgb(74, 50, 38))
    val ink = color(p.optString("text"), Color.rgb(245, 233, 211))
    val muted = color(p.optString("muted"), Color.rgb(201, 174, 140))
    val accent = color(p.optString("accent"), Color.rgb(232, 201, 106))
    val team = m.optJSONObject("team")
    val teamColour = color(team?.optString("colour"), Color.RED)
    val oppColour = color(m.optString("opponentColour"), Color.RED)

    // The leather body and its stitched seam.
    val body = RectF(46f, 536f, 1234f, 648f)
    fill(bg)
    paint.setShadowLayer(24f, 0f, 10f, Color.argb(128, 0, 0, 0))
    canvas.drawRoundRect(body, 14f, 14f, paint)
    paint.clearShadowLayer()
    gradRoundRect(body, 14f, Color.rgb(80, 54, 38), Color.rgb(58, 36, 23), bg)
    paint.reset()
    paint.isAntiAlias = true
    paint.style = Paint.Style.STROKE
    paint.strokeWidth = 1.5f
    paint.color = Color.argb(140, 201, 174, 140)
    paint.pathEffect = DashPathEffect(floatArrayOf(7f, 5f), 0f)
    canvas.drawRoundRect(RectF(54f, 544f, 1226f, 640f), 10f, 10f, paint)
    paint.pathEffect = null
    paint.style = Paint.Style.FILL

    // The brushed-steel rail: title engraved between two screws.
    val rail = RectF(58f, 546f, 1222f, 572f)
    gradRoundRect(rail, 6f, Color.rgb(215, 220, 228), Color.rgb(154, 163, 178), Color.rgb(198, 205, 216))
    for (sx in floatArrayOf(72f, 1208f)) {
      fill(Color.rgb(107, 114, 128))
      canvas.drawCircle(sx, 559f, 3.5f, paint)
      fill(Color.argb(179, 255, 255, 255))
      canvas.drawCircle(sx - 1f, 558f, 1.2f, paint)
    }
    text(12.5f, heavy, Color.rgb(51, 58, 71))
    canvas.drawText(fit((optStr(m, "title") ?: "LIVE MATCH").uppercase(), 900f), 88f, 564f, paint)

    // The brass score plate; the flip fills it.
    val plate = RectF(176f, 580f, 484f, 644f)
    val ev = flipEvent(m)
    if (ev != null) {
      canvas.save()
      canvas.clipPath(Path().apply { addRoundRect(plate, 8f, 8f, Path.Direction.CW) })
      flipWord(plate, ev)
      canvas.restore()
    } else {
      fill(Color.rgb(185, 138, 28))
      paint.setShadowLayer(12f, 0f, 5f, Color.argb(115, 0, 0, 0))
      canvas.drawRoundRect(plate, 8f, 8f, paint)
      paint.clearShadowLayer()
      gradRoundRect(plate, 8f, Color.rgb(240, 212, 126), Color.rgb(217, 174, 60), Color.rgb(185, 138, 28))
      text(12f, heavy, Color.rgb(74, 50, 0))
      canvas.drawText(fit((team?.optString("name") ?: "").uppercase(), 270f), 192f, 603f, paint)
      val scoreText = m.optString("score").replace('-', '/')
      text(36f, heavy, Color.rgb(46, 29, 20))
      canvas.drawText(scoreText, 190f, 635f, paint)
      val sw = paint.measureText(scoreText)
      text(14f, heavy, Color.rgb(74, 50, 0))
      canvas.drawText("${m.optString("overs").substringBefore(" / ")} ov", 190f + sw + 9f, 635f, paint)
    }
    fill(Color.argb(140, 255, 255, 255))
    canvas.drawRect(RectF(182f, 580f, 478f, 582f), paint)
    fill(Color.argb(89, 46, 29, 20))
    canvas.drawRect(RectF(182f, 642f, 478f, 644f), paint)

    // The fact on its own riveted brass plate (FAISAL, 2026-12-09 — the
    // facts were ghosts on the bare leather): dark engraved letters on
    // polished brass, like the score plate. In a chase the plate pins
    // the equation.
    run {
      val plateF = RectF(500f, 580f, 884f, 644f)
      fill(Color.rgb(185, 138, 28))
      paint.setShadowLayer(12f, 0f, 5f, Color.argb(115, 0, 0, 0))
      canvas.drawRoundRect(plateF, 8f, 8f, paint)
      paint.clearShadowLayer()
      gradRoundRect(plateF, 8f, Color.rgb(240, 212, 126), Color.rgb(217, 174, 60), Color.rgb(185, 138, 28))
      fill(Color.argb(140, 255, 255, 255))
      canvas.drawRect(RectF(506f, 580f, 878f, 582f), paint)
      fill(Color.argb(89, 46, 29, 20))
      canvas.drawRect(RectF(506f, 642f, 878f, 644f), paint)
      for ((rx, ry) in listOf(510f to 590f, 874f to 590f, 510f to 634f, 874f to 634f)) {
        fill(Color.rgb(138, 100, 16))
        canvas.drawCircle(rx, ry, 3f, paint)
        fill(Color.argb(166, 255, 255, 255))
        canvas.drawCircle(rx - 0.8f, ry - 0.8f, 1.1f, paint)
      }
      var label = ""
      var value = ""
      var sub: String? = null
      val bannerS = optStr(m, "banner")
      if (!m.isNull("target") && bannerS != null) {
        label = "TARGET ${m.optInt("target")}"
        value = bannerS.uppercase()
        val facts = m.optJSONArray("facts")
        if (facts != null) {
          for (i in 0 until facts.length()) {
            val fj = facts.getJSONObject(i)
            if (fj.optString("key") == "rrr") {
              sub = "RRR ${fj.optString("value")}"
              break
            }
          }
        }
      } else {
        val winF = rotFacts(m, 1)
        val f0 = if (winF != null && winF.length() > 0) winF.getJSONObject(0) else null
        if (f0 != null) {
          label = f0.optString("label").uppercase()
          value = f0.optString("value").uppercase()
        } else {
          val strip = m.optJSONArray("strip")
          val s0 = if (strip != null && strip.length() > 0) strip.getJSONObject(0).optString("text") else ""
          if (s0.isNotEmpty()) {
            label = "LIVE"
            value = s0.uppercase()
          } else {
            label = "MATCH"
            value = "${(team?.optString("short") ?: "").uppercase()} v ${m.optString("opponent").uppercase()}"
          }
        }
      }
      text(10.5f, heavy, Color.rgb(74, 50, 0))
      canvas.drawText(fit(label, 200f), 518f, 601f, paint)
      if (sub != null) {
        text(10.5f, heavy, Color.argb(166, 46, 29, 20), Paint.Align.RIGHT)
        canvas.drawText(fit(sub, 120f), 866f, 601f, paint)
      }
      var vs = 34f
      text(vs, heavy, Color.rgb(46, 29, 20))
      while (vs > 16f && paint.measureText(value) > 348f) {
        vs -= 1.5f
        text(vs, heavy, Color.rgb(46, 29, 20))
      }
      canvas.drawText(fit(value, 348f), 518f, 632f, paint)
    }

    // The fielding side.
    text(15.5f, heavy, ink, Paint.Align.RIGHT)
    canvas.drawText(fit((optStr(m, "opponentName") ?: "").uppercase(), 190f), 1090f, 606f, paint)
    text(12.5f, heavy, muted, Paint.Align.RIGHT)
    canvas.drawText(if (!m.isNull("opponentScore")) "${m.optString("opponentScore")} (${optStr(m, "opponentOvers") ?: ""})" else "YET TO BAT", 1090f, 628f, paint)

    skeuoDisc(118f, 610f, 42f, teamColour, team?.optString("short") ?: "", team?.optString("logo"), logoTeamBmp)
    skeuoDisc(1158f, 610f, 34f, oppColour, m.optString("opponent"), optStr(m, "opponentLogo"), logoOppBmp)

    // The players on riveted leather tabs.
    val batters = m.optJSONArray("batters")
    var px = 176f
    for (i in 0 until (batters?.length() ?: 0)) {
      val b = batters!!.getJSONObject(i)
      val onStrike = b.optBoolean("onStrike")
      val name = b.optString("name").uppercase()
      text(19f, heavy, ink)
      val nw = paint.measureText(name)
      val starW = if (onStrike) paint.measureText(" *") else 0f
      text(21f, heavy, accent)
      val rw = paint.measureText(b.optInt("runs").toString())
      text(14f, heavy, muted)
      val bw = paint.measureText("(${b.optInt("balls")})")
      val w = 30f + nw + starW + 8f + rw + 7f + bw
      fill(panel)
      paint.setShadowLayer(9f, 0f, 4f, Color.argb(115, 0, 0, 0))
      canvas.drawRoundRect(RectF(px, 656f, px + w, 694f), 7f, 7f, paint)
      paint.clearShadowLayer()
      fill(accent)
      canvas.drawCircle(px + 9f, 664f, 2.5f, paint)
      canvas.drawCircle(px + w - 9f, 664f, 2.5f, paint)
      var tx = px + 15f
      text(19f, heavy, ink)
      canvas.drawText(name, tx, 681f, paint)
      tx += nw
      if (onStrike) {
        text(19f, heavy, accent)
        canvas.drawText(" *", tx, 681f, paint)
        tx += starW
      }
      tx += 8f
      text(21f, heavy, accent)
      canvas.drawText(b.optInt("runs").toString(), tx, 681f, paint)
      tx += rw + 7f
      text(14f, heavy, muted)
      canvas.drawText("(${b.optInt("balls")})", tx, 681f, paint)
      px += w + 12f
    }
    // The bowler tab at the right, this over inline.
    val bowler = m.optJSONObject("bowler")
    val bName = (bowler?.optString("name") ?: optStr(m, "opponentName") ?: "").uppercase()
    val bFig = bowler?.optString("figures") ?: ""
    text(9f, heavy, muted)
    val lw = paint.measureText("BOWLING")
    text(19f, heavy, ink)
    val bnw = paint.measureText(bName)
    text(17.5f, heavy, accent)
    val bfw = if (bFig.isNotEmpty()) paint.measureText(bFig) else 0f
    val chips = m.optJSONArray("chips")
    val nChips = chips?.length() ?: 0
    val shown = min(nChips, 6)
    val cw = if (shown > 0) shown * 21f - 2f else 0f
    val bw2 = 30f + lw + 10f + bnw + (if (bFig.isNotEmpty()) 9f + bfw else 0f) + (if (cw > 0) 10f + cw else 0f)
    val bx = 1234f - bw2
    fill(panel)
    paint.setShadowLayer(9f, 0f, 4f, Color.argb(115, 0, 0, 0))
    canvas.drawRoundRect(RectF(bx, 656f, 1234f, 694f), 7f, 7f, paint)
    paint.clearShadowLayer()
    fill(accent)
    canvas.drawCircle(bx + 9f, 664f, 2.5f, paint)
    canvas.drawCircle(1234f - 9f, 664f, 2.5f, paint)
    var btx = bx + 15f
    text(9f, heavy, muted)
    canvas.drawText("BOWLING", btx, 681f, paint)
    btx += lw + 10f
    text(19f, heavy, ink)
    canvas.drawText(bName, btx, 681f, paint)
    btx += bnw
    if (bFig.isNotEmpty()) {
      btx += 9f
      text(17.5f, heavy, accent)
      canvas.drawText(bFig, btx, 681f, paint)
      btx += bfw
    }
    var ccx = btx + 10f + 9f
    for (i in max(0, nChips - shown) until nChips) {
      ballDisc(chips!!.getJSONObject(i), ccx, 675f, 9f, i == nChips - 1, Color.argb(41, 255, 255, 255), p)
      ccx += 21f
    }
    // The chase banner on a brass pill in the tabs row.
    val banner = optStr(m, "banner")
    if (banner != null) {
      val bannerUp = banner.uppercase()
      text(12.5f, heavy, readableOn(accent))
      val tw = paint.measureText(bannerUp) + 24f
      if (px + 14f + tw < bx - 10f) {
        fill(accent)
        paint.setShadowLayer(8f, 0f, 3f, Color.argb(115, 0, 0, 0))
        canvas.drawRoundRect(RectF(px + 14f, 661f, px + 14f + tw, 689f), 7f, 7f, paint)
        paint.clearShadowLayer()
        text(12.5f, heavy, readableOn(accent))
        canvas.drawText(bannerUp, px + 26f, 679f, paint)
      }
    }
    return 536f
  }

  /** One brutalist block (native): hard offset shadow, flat fill, thick frame. */
  private fun brutalBlock(x: Float, y: Float, w: Float, h: Float, fillColour: Int) {
    fill(Color.argb(140, 10, 10, 10))
    canvas.drawRect(RectF(x + 7f, y + 7f, x + w + 7f, y + h + 7f), paint)
    fill(fillColour)
    canvas.drawRect(RectF(x, y, x + w, y + h), paint)
    paint.reset()
    paint.isAntiAlias = true
    paint.style = Paint.Style.STROKE
    paint.strokeWidth = 7f
    paint.color = Color.rgb(10, 10, 10)
    canvas.drawRect(RectF(x, y, x + w, y + h), paint)
    paint.style = Paint.Style.FILL
  }

  /** A brutalist badge (native): the team colour in a thick black square frame. */
  private fun brutalBadge(x: Float, y: Float, size: Float, colour: Int, short: String, logoPath: String?, resolved: Bitmap?) {
    val c = broadcast(colour)
    fill(Color.argb(140, 10, 10, 10))
    canvas.drawRect(RectF(x + 6f, y + 6f, x + size + 6f, y + size + 6f), paint)
    fill(c)
    canvas.drawRect(RectF(x, y, x + size, y + size), paint)
    val bmp = badgeBitmap(logoPath, resolved)
    if (bmp != null) {
      val inset = size * 0.1f
      fill(Color.WHITE)
      canvas.drawRect(RectF(x + inset, y + inset, x + size - inset, y + size - inset), paint)
      canvas.save()
      canvas.clipPath(Path().apply { addRect(RectF(x + inset, y + inset, x + size - inset, y + size - inset), Path.Direction.CW) })
      paint.reset()
      paint.isAntiAlias = true
      paint.isFilterBitmap = true
      canvas.drawBitmap(bmp, null, RectF(x + inset, y + inset, x + size - inset, y + size - inset), paint)
      canvas.restore()
    } else {
      text(size * 0.32f, heavy, readableOn(c), Paint.Align.CENTER)
      canvas.drawText(fit(short.uppercase(), size * 0.9f), x + size / 2, y + size * 0.62f, paint)
    }
    paint.reset()
    paint.isAntiAlias = true
    paint.style = Paint.Style.STROKE
    paint.strokeWidth = 7f
    paint.color = Color.rgb(10, 10, 10)
    canvas.drawRect(RectF(x, y, x + size, y + size), paint)
    paint.style = Paint.Style.FILL
  }

  /**
   * Brutalism (30-design batch, 2026-12-09): chunky rectangular blocks in
   * thick black frames with hard offset shadows and oversized extruded
   * numbers. The score block shouts in the batting colour; the batters sit
   * in a white block in black type; the bowler in a black block with the
   * figures in loud yellow; the facts in the yellow block; the fielding side
   * in the second team's colour. Mirrors Brutal in ScoreBar.tsx.
   */
  private fun drawBrutal(m: JSONObject): Float {
    val p = m.optJSONObject("palette") ?: return 0f
    val accent = color(p.optString("accent"), Color.rgb(255, 210, 31))
    val team = m.optJSONObject("team")
    val teamColour = color(team?.optString("colour"), Color.RED)
    val oppColour = color(m.optString("opponentColour"), Color.RED)
    val tc = broadcast(teamColour)
    val oc = broadcast(oppColour)
    val inkTc = readableOn(tc)
    val black = Color.rgb(10, 10, 10)

    // The banner block takes its width off the facts block in the top row.
    // In a chase the yellow block carries the equation itself, so the red
    // banner block stands down.
    val banner = optStr(m, "banner")
    val bannerBlock = if (m.isNull("target")) banner else null
    var bannerW = 0f
    if (bannerBlock != null) {
      text(15f, heavy, Color.WHITE)
      bannerW = paint.measureText(bannerBlock.uppercase()) + 28f
    }
    val factsW = 1234f - 468f - (if (bannerW > 0) bannerW + 11f else 0f) - 11f - 178f - 11f - 94f
    val oppX = 468f + factsW + 11f

    // Top row of blocks (y 536, h 90).
    brutalBadge(46f, 536f, 90f, teamColour, team?.optString("short") ?: "", team?.optString("logo"), logoTeamBmp)
    val ev = flipEvent(m)
    if (ev != null) {
      val evColour = color(ev.optString("colour"), Color.rgb(215, 38, 61))
      brutalBlock(151f, 536f, 306f, 90f, evColour)
      val zone = RectF(155f, 540f, 453f, 622f)
      canvas.save()
      canvas.clipPath(Path().apply { addRect(zone, Path.Direction.CW) })
      flipWord(zone, ev)
      canvas.restore()
    } else {
      brutalBlock(151f, 536f, 306f, 90f, tc)
      text(12.5f, heavy, inkTc)
      canvas.drawText(fit((team?.optString("name") ?: "").uppercase(), 270f), 167f, 568f, paint)
      val scoreText = m.optString("score").replace('-', '/')
      text(45f, heavy, Color.argb(217, 10, 10, 10))
      canvas.drawText(scoreText, 170f, 615f, paint)
      text(45f, heavy, inkTc)
      canvas.drawText(scoreText, 167f, 612f, paint)
      val sw = paint.measureText(scoreText)
      text(15f, heavy, inkTc)
      canvas.drawText("${m.optString("overs").substringBefore(" / ")} OV", 167f + sw + 10f, 612f, paint)
    }
    brutalBlock(468f, 536f, factsW, 90f, accent)
    // The yellow block is FILLED (FAISAL, 2026-12-09): the fact rendered BIG —
    // label small on the top line, the title riding at its right, the value
    // in oversized extruded type shrunk only until it fits. In a chase the
    // block pins the equation instead of rotating.
    run {
      val maxV = factsW - 32f
      var label = ""
      var value = ""
      var sub: String? = null
      if (!m.isNull("target") && banner != null) {
        label = "TARGET ${m.optInt("target")}"
        value = banner.uppercase()
        val facts = m.optJSONArray("facts")
        if (facts != null) {
          for (i in 0 until facts.length()) {
            val fj = facts.getJSONObject(i)
            if (fj.optString("key") == "rrr") {
              sub = "RRR ${fj.optString("value")}"
              break
            }
          }
        }
      } else {
        val win = rotFacts(m, 1)
        val f0 = if (win != null && win.length() > 0) win.getJSONObject(0) else null
        if (f0 != null) {
          label = f0.optString("label").uppercase()
          value = f0.optString("value").uppercase()
          sub = optStr(m, "title")?.uppercase()
        } else {
          val strip = m.optJSONArray("strip")
          val s0 = if (strip != null && strip.length() > 0) strip.getJSONObject(0).optString("text") else ""
          label = (optStr(m, "title") ?: if (s0.isNotEmpty()) "LIVE" else "MATCH").uppercase()
          value = if (s0.isNotEmpty()) s0.uppercase() else "${(team?.optString("short") ?: "").uppercase()} v ${m.optString("opponent").uppercase()}"
        }
      }
      text(11f, heavy, black)
      canvas.drawText(fit(label, maxV * 0.55f), 484f, 561f, paint)
      if (sub != null) {
        text(10.5f, heavy, Color.argb(158, 10, 10, 10), Paint.Align.RIGHT)
        canvas.drawText(fit(sub, maxV * 0.45f), 468f + factsW - 16f, 561f, paint)
      }
      var vs = 46f
      text(vs, heavy, black)
      while (vs > 18f && paint.measureText(value) > maxV) {
        vs -= 2f
        text(vs, heavy, black)
      }
      val shownV = fit(value, maxV)
      text(vs, heavy, Color.WHITE)
      paint.alpha = 217
      canvas.drawText(shownV, 487f, 617f, paint)
      paint.alpha = 255
      text(vs, heavy, black)
      canvas.drawText(shownV, 484f, 614f, paint)
    }
    if (bannerBlock != null) {
      brutalBlock(oppX, 536f, bannerW, 90f, Color.rgb(215, 38, 61))
      text(15f, heavy, Color.WHITE)
      canvas.drawText(fit(bannerBlock.uppercase(), bannerW - 24f), oppX + 14f, 536f + 56f, paint)
    }
    val oppBlockX = oppX + (if (bannerW > 0) bannerW + 11f else 0f)
    brutalBlock(oppBlockX, 536f, 178f, 90f, oc)
    text(16f, heavy, readableOn(oc))
    canvas.drawText(fit((optStr(m, "opponentName") ?: "").uppercase(), 150f), oppBlockX + 14f, 580f, paint)
    text(12.5f, heavy, readableOn(oc))
    canvas.drawText(if (!m.isNull("opponentScore")) "${m.optString("opponentScore")} (${optStr(m, "opponentOvers") ?: ""})" else "YET TO BAT", oppBlockX + 14f, 604f, paint)
    brutalBadge(1140f, 536f, 90f, oppColour, m.optString("opponent"), optStr(m, "opponentLogo"), logoOppBmp)

    // The bottom row (y 635, h 80): ONE white block per batsman (FAISAL,
    // 2026-12-09 — separate khaanas, bigger names), the black bowler block.
    val batters = m.optJSONArray("batters")
    for (i in 0 until (batters?.length() ?: 0)) {
      val b = batters!!.getJSONObject(i)
      val bx = if (i == 0) 46f else 390f
      val bw2 = if (i == 0) 333f else 332f
      brutalBlock(bx, 635f, bw2, 80f, Color.WHITE)
      val y = 686f
      val ns = if (b.optString("name").length > 18) 17f else if (b.optString("name").length > 13) 19f else 21f
      val nm = fit(b.optString("name").uppercase(), bw2 - 130f)
      text(ns, heavy, black)
      canvas.drawText(nm, bx + 16f, y, paint)
      val nw = paint.measureText(nm)
      if (b.optBoolean("onStrike")) {
        text(ns, heavy, Color.rgb(215, 38, 61))
        canvas.drawText(" *", bx + 16f + nw, y, paint)
      }
      text(15.5f, heavy, Color.rgb(90, 90, 90), Paint.Align.RIGHT)
      canvas.drawText("(${b.optInt("balls")})", bx + bw2 - 16f, y, paint)
      val bw = paint.measureText("(${b.optInt("balls")})")
      text(ns + 2f, heavy, black, Paint.Align.RIGHT)
      canvas.drawText(b.optInt("runs").toString(), bx + bw2 - 16f - bw - 8f, y, paint)
    }
    brutalBlock(733f, 635f, 501f, 80f, black)
    text(9f, heavy, accent)
    canvas.drawText("BOWLING", 749f, 658f, paint)
    val bowler = m.optJSONObject("bowler")
    text(22f, heavy, Color.WHITE)
    canvas.drawText(fit((bowler?.optString("name") ?: optStr(m, "opponentName") ?: "").uppercase(), 300f), 749f, 684f, paint)
    if (bowler != null) {
      text(18f, heavy, accent, Paint.Align.RIGHT)
      canvas.drawText(bowler.optString("figures"), 1218f, 684f, paint)
    }
    val chips = m.optJSONArray("chips")
    val nChips = chips?.length() ?: 0
    val shown = min(nChips, 6)
    var ccx = 757.5f
    for (i in max(0, nChips - shown) until nChips) {
      ballDisc(chips!!.getJSONObject(i), ccx, 701f, 8.5f, i == nChips - 1, Color.argb(41, 255, 255, 255), p)
      ccx += 20f
    }
    return 536f
  }

  /** A minimalist badge (native): a hairline ring in the team's colour, the
   * logo or initials floating inside it. */
  private fun slimDisc(cx: Float, cy: Float, r: Float, colour: Int, short: String, logoPath: String?, resolved: Bitmap?) {
    val c = broadcast(colour)
    fill(Color.argb(166, 255, 255, 255))
    canvas.drawCircle(cx, cy, r, paint)
    paint.reset()
    paint.isAntiAlias = true
    paint.style = Paint.Style.STROKE
    paint.strokeWidth = 2.5f
    paint.color = c
    canvas.drawCircle(cx, cy, r, paint)
    paint.style = Paint.Style.FILL
    val bmp = badgeBitmap(logoPath, resolved)
    if (bmp != null) {
      canvas.save()
      canvas.clipPath(Path().apply { addCircle(cx, cy, r * 0.8f, Path.Direction.CW) })
      paint.reset()
      paint.isAntiAlias = true
      paint.isFilterBitmap = true
      canvas.drawBitmap(bmp, null, RectF(cx - r * 0.8f, cy - r * 0.8f, cx + r * 0.8f, cy + r * 0.8f), paint)
      canvas.restore()
    } else {
      text(r * 0.62f, heavy, c, Paint.Align.CENTER)
      canvas.drawText(fit(short.uppercase(), r * 1.7f), cx, cy + r * 0.22f, paint)
    }
    paint.reset()
    paint.isAntiAlias = true
  }

  /**
   * Minimalism (30-design batch, 2026-12-09): a slim premium strip — one
   * off-white pill of a bar, hairline dividers, small-caps whispers for
   * labels and the numbers floating on the strip with almost no decoration
   * at all. The team colours appear only as hairline rings around the
   * badges and the single stroke under the score. Mirrors Slim in
   * ScoreBar.tsx.
   */
  private fun drawSlim(m: JSONObject): Float {
    val p = m.optJSONObject("palette") ?: return 0f
    val bg = color(p.optString("bg"), Color.rgb(250, 250, 247))
    val ink = color(p.optString("text"), Color.rgb(22, 24, 29))
    val muted = color(p.optString("muted"), Color.rgb(122, 126, 135))
    val team = m.optJSONObject("team")
    val teamColour = color(team?.optString("colour"), Color.RED)
    val oppColour = color(m.optString("opponentColour"), Color.RED)
    val tc = broadcast(teamColour)

    // The slim strip.
    val strip = RectF(46f, 590f, 1234f, 648f)
    fill(bg)
    paint.setShadowLayer(13f, 0f, 5f, Color.argb(41, 22, 24, 29))
    canvas.drawRoundRect(strip, 29f, 29f, paint)
    paint.clearShadowLayer()
    slimDisc(84f, 619f, 20f, teamColour, team?.optString("short") ?: "", team?.optString("logo"), logoTeamBmp)

    // The score segment; the flip fills it.
    val zone = RectF(108f, 595f, 438f, 643f)
    val ev = flipEvent(m)
    if (ev != null) {
      canvas.save()
      canvas.clipPath(Path().apply { addRoundRect(zone, 22f, 22f, Path.Direction.CW) })
      flipWord(zone, ev)
      canvas.restore()
    } else {
      text(10f, heavy, muted)
      canvas.drawText(fit((team?.optString("name") ?: "").uppercase(), 300f), 118f, 614f, paint)
      val scoreText = m.optString("score").replace('-', '/')
      text(32f, heavy, ink)
      canvas.drawText(scoreText, 116f, 643f, paint)
      val sw = paint.measureText(scoreText)
      text(13f, heavy, muted)
      canvas.drawText("${m.optString("overs").substringBefore(" / ")} ov", 116f + sw + 8f, 643f, paint)
      fill(tc)
      canvas.drawRect(RectF(118f, 645f, 268f, 647.5f), paint)
    }
    // Hairline dividers.
    fill(Color.argb(31, 22, 24, 29))
    canvas.drawRect(RectF(470f, 602f, 471f, 636f), paint)
    canvas.drawRect(RectF(900f, 602f, 901f, 636f), paint)

    // The batters on one floating line.
    val batters = m.optJSONArray("batters")
    var tx = 492f
    for (i in 0 until (batters?.length() ?: 0)) {
      val b = batters!!.getJSONObject(i)
      if (i > 0) {
        text(16.5f, heavy, muted)
        canvas.drawText("  ·  ", tx, 627f, paint)
        tx += paint.measureText("  ·  ")
      }
      text(16.5f, heavy, ink)
      canvas.drawText(b.optString("name").uppercase(), tx, 627f, paint)
      tx += paint.measureText(b.optString("name").uppercase())
      if (b.optBoolean("onStrike")) {
        canvas.drawText(" *", tx, 627f, paint)
        tx += paint.measureText(" *")
      }
      text(16.5f, heavy, ink)
      canvas.drawText(" ${b.optInt("runs")}", tx, 627f, paint)
      tx += paint.measureText(" ${b.optInt("runs")}")
      text(14.5f, heavy, muted)
      canvas.drawText(" (${b.optInt("balls")})", tx, 627f, paint)
      tx += paint.measureText(" (${b.optInt("balls")})")
    }
    // The bowler line.
    val bowler = m.optJSONObject("bowler")
    var bx = 922f
    val bName = fit((bowler?.optString("name") ?: optStr(m, "opponentName") ?: "").uppercase(), 170f)
    text(16.5f, heavy, ink)
    canvas.drawText(bName, bx, 627f, paint)
    bx += paint.measureText(bName)
    if (bowler != null) {
      text(16.5f, heavy, ink)
      canvas.drawText("  ${bowler.optString("figures")}", bx, 627f, paint)
      bx += paint.measureText("  ${bowler.optString("figures")}")
    }
    val chips = m.optJSONArray("chips")
    val nChips = chips?.length() ?: 0
    val shown = min(nChips, 6)
    var ccx = bx + 12f + 8f
    for (i in max(0, nChips - shown) until nChips) {
      ballDisc(chips!!.getJSONObject(i), ccx, 619f, 8f, i == nChips - 1, Color.argb(20, 22, 24, 29), p)
      ccx += 19f
    }
    // The fielding side: name and a miniature ring.
    text(13.5f, heavy, ink, Paint.Align.RIGHT)
    canvas.drawText(fit((optStr(m, "opponentName") ?: "").uppercase(), 130f), 1180f, 626f, paint)
    slimDisc(1208f, 619f, 14f, oppColour, m.optString("opponent"), optStr(m, "opponentLogo"), logoOppBmp)

    // The facts whisper underneath — on their own slim off-white pill
    // (audit fix, 2026-12-09: the dark whisper text floated on the bare
    // picture and vanished on real footage). The banner rides the pill.
    fill(bg)
    canvas.drawRoundRect(RectF(46f, 654f, 1234f, 682f), 14f, 14f, paint)
    factLine(m, 2, 64f, 674f, 12f, Color.rgb(95, 100, 110), ink, 980f)
    val banner = optStr(m, "banner")
    if (banner != null) {
      text(12f, heavy, Color.rgb(138, 100, 16), Paint.Align.RIGHT)
      canvas.drawText(banner.uppercase(), 1216f, 674f, paint)
    }
    return 592f
  }

  /**
   * Maximalism (30-design batch, 2026-12-09): the opposite of the slim
   * strip — a hazard-striped crown in the batting colour, a glowing
   * deep-violet bar packed with zones, and a facts band underneath carrying
   * three facts at once. Rich and loud, but every zone has its own frame so
   * the density stays organised. Mirrors Maximal in ScoreBar.tsx.
   */
  private fun drawMaximal(m: JSONObject): Float {
    val p = m.optJSONObject("palette") ?: return 0f
    val panel = color(p.optString("panel"), Color.rgb(36, 16, 64))
    val accent = color(p.optString("accent"), Color.rgb(255, 46, 136))
    val muted = color(p.optString("muted"), Color.rgb(196, 176, 232))
    val white = color(p.optString("text"), Color.WHITE)
    val team = m.optJSONObject("team")
    val teamColour = color(team?.optString("colour"), Color.RED)
    val oppColour = color(m.optString("opponentColour"), Color.RED)
    val tc = broadcast(teamColour)
    val oc = broadcast(oppColour)
    val inkTc = readableOn(tc)
    val inkOc = readableOn(oc)

    // The hazard crown.
    var hx = 46f
    var hi = 0
    while (hx < 1234f) {
      fill(if (hi % 2 == 0) tc else shade(tc, -0.3f))
      canvas.drawRect(RectF(hx, 520f, hx + 16f, 530f), paint)
      hx += 16f
      hi++
    }
    // The glowing bar.
    fill(panel)
    paint.setShadowLayer(15f, 0f, 0f, accent)
    canvas.drawRoundRect(RectF(46f, 530f, 1234f, 626f), 18f, 18f, paint)
    paint.clearShadowLayer()
    disc3d(100f, 578f, 40f, teamColour, team?.optString("short") ?: "", team?.optString("logo"), logoTeamBmp)
    paint.reset()
    paint.isAntiAlias = true
    paint.style = Paint.Style.STROKE
    paint.strokeWidth = 3f
    paint.color = accent
    canvas.drawCircle(100f, 578f, 41.5f, paint)
    paint.style = Paint.Style.FILL
    // The score panel.
    fill(tc)
    canvas.drawRoundRect(RectF(156f, 544f, 456f, 612f), 12f, 12f, paint)
    paint.reset()
    paint.isAntiAlias = true
    paint.style = Paint.Style.STROKE
    paint.strokeWidth = 2.5f
    paint.color = accent
    canvas.drawRoundRect(RectF(156f, 544f, 456f, 612f), 12f, 12f, paint)
    paint.style = Paint.Style.FILL
    val zone = RectF(158f, 546f, 454f, 610f)
    val ev = flipEvent(m)
    if (ev != null) {
      canvas.save()
      canvas.clipPath(Path().apply { addRoundRect(zone, 11f, 11f, Path.Direction.CW) })
      flipWord(zone, ev)
      canvas.restore()
    } else {
      text(12.5f, heavy, inkTc)
      paint.alpha = 217
      canvas.drawText(fit((team?.optString("name") ?: "").uppercase(), 264f), 172f, 572f, paint)
      paint.alpha = 255
      val scoreText = m.optString("score").replace('-', '/')
      text(40f, heavy, inkTc)
      canvas.drawText(scoreText, 170f, 604f, paint)
      val sw = paint.measureText(scoreText)
      text(14f, heavy, inkTc)
      paint.alpha = 217
      canvas.drawText("${m.optString("overs").substringBefore(" / ")} OV", 170f + sw + 9f, 604f, paint)
      paint.alpha = 255
    }
    batters3d(m, 480f, 570f, accent, 16.5f, 18.5f, 13f, 27f)
    // The glowing divider and the bowler zone.
    fill(accent)
    paint.alpha = 140
    canvas.drawRect(RectF(836f, 552f, 838f, 604f), paint)
    paint.alpha = 255
    // The bowler block is drawn in place, not via bowler3d: the helper's
    // built-in chips (r12, step 31 — a 179-wide row) cannot fit this zone
    // (856..990, the opponent panel is the hard right edge), and a second
    // chips row would collide with the RN design's small row kept below
    // (r9, step 21, as the canvas mirror draws it). So the label, name and
    // figures are drawn here at the canvas mirror's measure, with the same
    // change pulse and slide bowler3d gives the other designs, the name
    // fitted to the zone.
    val bowler = m.optJSONObject("bowler")
    val bowlerName = (bowler?.optString("name") ?: optStr(m, "opponentName") ?: "").uppercase()
    val figures = bowler?.optString("figures") ?: ""
    text(10f, heavy, muted)
    paint.letterSpacing = 0.18f
    canvas.drawText("BOWLING", 856f, 552f, paint)
    val slide = if (bowlerT >= 0f && bowlerT < 1f) (1f - bowlerT) * 26f else 0f
    bowlerPulse(850f + slide, 558f, 140f, 40f, accent)
    text(16.5f, heavy, Color.WHITE)
    canvas.drawText(fit(bowlerName, 128f), 856f + slide, 580f, paint)
    if (figures.isNotEmpty()) {
      text(15.5f, heavy, accent)
      canvas.drawText(figures, 856f, 602f, paint)
    }
    val chips = m.optJSONArray("chips")
    val nChips = chips?.length() ?: 0
    val shown = min(nChips, 6)
    var ccx = 865f
    for (i in max(0, nChips - shown) until nChips) {
      ballDisc(chips!!.getJSONObject(i), ccx, 613f, 9f, i == nChips - 1, Color.argb(38, 255, 255, 255), p)
      ccx += 21f
    }
    // The opponent panel and disc.
    fill(oc)
    canvas.drawRoundRect(RectF(990f, 544f, 1180f, 612f), 12f, 12f, paint)
    text(13f, heavy, inkOc)
    canvas.drawText(fit((optStr(m, "opponentName") ?: "").uppercase(), 162f), 1004f, 576f, paint)
    text(12.5f, heavy, inkOc)
    paint.alpha = 224
    canvas.drawText(if (!m.isNull("opponentScore")) "${m.optString("opponentScore")} (${optStr(m, "opponentOvers") ?: ""})" else "YET TO BAT", 1004f, 600f, paint)
    paint.alpha = 255
    disc3d(1206f, 578f, 27f, oppColour, m.optString("opponent"), optStr(m, "opponentLogo"), logoOppBmp)
    // The facts band.
    fill(Color.rgb(27, 11, 48))
    canvas.drawRoundRect(RectF(46f, 634f, 1234f, 668f), 10f, 10f, paint)
    paint.reset()
    paint.isAntiAlias = true
    paint.style = Paint.Style.STROKE
    paint.strokeWidth = 1.5f
    paint.color = accent
    canvas.drawRoundRect(RectF(46f, 634f, 1234f, 668f), 10f, 10f, paint)
    paint.style = Paint.Style.FILL
    val title = optStr(m, "title")
    if (title != null) {
      text(12f, heavy, accent)
      canvas.drawText(fit(title.uppercase(), 170f), 62f, 657f, paint)
    }
    factLine(m, 3, if (title != null) 246f else 62f, 657f, 14.5f, muted, white, 1050f)
    val banner = optStr(m, "banner")
    if (banner != null) {
      text(12f, heavy, readableOn(accent))
      val bw = paint.measureText(banner.uppercase()) + 20f
      fill(accent)
      canvas.drawRoundRect(RectF(1222f - bw, 641f, 1222f, 661f), 6f, 6f, paint)
      canvas.drawText(banner.uppercase(), 1222f - bw + 10f, 655f, paint)
    }
    return 520f
  }

  /** One bento compartment (native): a rounded tile with a soft shadow. */
  private fun bentoTile(x: Float, y: Float, w: Float, h: Float, fillColour: Int) {
    fill(Color.argb(41, 16, 24, 40))
    canvas.drawRoundRect(RectF(x, y + 3f, x + w, y + h + 3f), 13f, 13f, paint)
    fill(fillColour)
    canvas.drawRoundRect(RectF(x, y, x + w, y + h), 13f, 13f, paint)
  }

  /** A bento badge tile (native): the team colour as a rounded tile, the
   * logo in a white circle or the initials in the middle. */
  private fun bentoBadge(x: Float, y: Float, size: Float, colour: Int, short: String, logoPath: String?, resolved: Bitmap?) {
    val c = broadcast(colour)
    bentoTile(x, y, size, size, c)
    val bmp = badgeBitmap(logoPath, resolved)
    if (bmp != null) {
      drawLogo(bmp, x + size / 2, y + size / 2, size * 0.345f)
    } else {
      text(size * 0.3f, heavy, readableOn(c), Paint.Align.CENTER)
      canvas.drawText(fit(short.uppercase(), size * 0.88f), x + size / 2, y + size * 0.6f, paint)
    }
    paint.reset()
    paint.isAntiAlias = true
  }

  /**
   * Bento Grid (30-design batch, 2026-12-09): compact individual 3D
   * compartments on one connected backing plate — badge tile, score tile,
   * a target tile in a chase (a rotating-fact tile otherwise), the
   * fielding tile and badge, then a wide batters tile and the bowler
   * tile underneath. Mirrors Bento in ScoreBar.tsx.
   */
  /** A Flat-3D slab (native): three offset layers stepping down-right in
   * deepening shades, the face on top — an unmistakable extrusion. */
  private fun flatStack(x: Float, y: Float, w: Float, h: Float, bg: Int, r: Float = 14f) {
    for ((off, f) in listOf(9f to -0.34f, 6f to -0.22f, 3f to -0.11f)) {
      fill(shade(bg, f))
      canvas.drawRoundRect(RectF(x + off, y + off, x + w + off, y + h + off), r, r, paint)
    }
    fill(bg)
    canvas.drawRoundRect(RectF(x, y, x + w, y + h), r, r, paint)
  }

  /**
   * Flat Design 3D (30-design batch, 2026-12-09): flat-design colour
   * blocks with an unmistakable stepped extrusion — score slab in the
   * batting colour, fact slab in gold, players on slate slabs, badges
   * on white slabs. Big raised type throughout. Mirrors Flat3d in
   * ScoreBar.tsx.
   */
  private fun drawFlat3d(m: JSONObject): Float {
    val p = m.optJSONObject("palette") ?: return 0f
    val panel = color(p.optString("panel"), Color.rgb(58, 81, 115))
    val muted = color(p.optString("muted"), Color.rgb(185, 198, 218))
    val accent = color(p.optString("accent"), Color.rgb(255, 209, 102))
    val team = m.optJSONObject("team")
    val teamColour = color(team?.optString("colour"), Color.RED)
    val oppColour = color(m.optString("opponentColour"), Color.RED)
    val tc = broadcast(teamColour)
    val oc = broadcast(oppColour)

    // Top row slabs: badge | score | fact | fielding | badge.
    flatStack(46f, 540f, 88f, 90f, Color.WHITE)
    disc3d(90f, 585f, 32f, teamColour, team?.optString("short") ?: "", team?.optString("logo"), logoTeamBmp)
    val zone = RectF(154f, 540f, 534f, 630f)
    val ev = flipEvent(m)
    if (ev != null) {
      canvas.save()
      canvas.clipPath(Path().apply { addRoundRect(zone, 14f, 14f, Path.Direction.CW) })
      flipWord(zone, ev)
      canvas.restore()
    } else {
      flatStack(154f, 540f, 380f, 90f, tc)
      val inkTc = readableOn(tc)
      text(12f, heavy, inkTc)
      canvas.drawText(fit((team?.optString("name") ?: "").uppercase(), 340f), 170f, 570f, paint)
      val scoreText = m.optString("score").replace('-', '/')
      text(45f, heavy, Color.argb(82, 0, 0, 0))
      canvas.drawText(scoreText, 170f, 615.5f, paint)
      text(45f, heavy, inkTc)
      canvas.drawText(scoreText, 170f, 613f, paint)
      val sw = paint.measureText(scoreText)
      text(14f, heavy, inkTc)
      canvas.drawText("${m.optString("overs").substringBefore(" / ")} OV", 170f + sw + 8f, 613f, paint)
    }
    // The gold fact slab.
    flatStack(554f, 540f, 320f, 90f, Color.rgb(255, 209, 102))
    run {
      var label = ""
      var value = ""
      var sub: String? = null
      val bannerS = optStr(m, "banner")
      if (!m.isNull("target") && bannerS != null) {
        label = "TARGET ${m.optInt("target")}"
        value = bannerS.uppercase()
        val facts = m.optJSONArray("facts")
        if (facts != null) {
          for (i in 0 until facts.length()) {
            val fj = facts.getJSONObject(i)
            if (fj.optString("key") == "rrr") {
              sub = "RRR ${fj.optString("value")}"
              break
            }
          }
        }
      } else {
        val winF = rotFacts(m, 1)
        val f0 = if (winF != null && winF.length() > 0) winF.getJSONObject(0) else null
        if (f0 != null) {
          label = f0.optString("label").uppercase()
          value = f0.optString("value").uppercase()
        } else {
          val strip = m.optJSONArray("strip")
          val s0 = if (strip != null && strip.length() > 0) strip.getJSONObject(0).optString("text") else ""
          if (s0.isNotEmpty()) {
            label = "LIVE"
            value = s0.uppercase()
          } else {
            label = "MATCH"
            value = "${(team?.optString("short") ?: "").uppercase()} v ${m.optString("opponent").uppercase()}"
          }
        }
      }
      text(11f, heavy, Color.argb(191, 36, 26, 0))
      val lf = fit(label, 170f)
      canvas.drawText(lf, 570f, 570f, paint)
      if (sub != null) {
        text(11f, heavy, Color.argb(166, 36, 26, 0))
        canvas.drawText(fit(sub, 110f), 570f + paint.measureText(lf) + 10f, 570f, paint)
      }
      var vs = 38f
      text(vs, heavy, Color.rgb(36, 26, 0))
      while (vs > 18f && paint.measureText(value) > 288f) {
        vs -= 1.5f
        text(vs, heavy, Color.rgb(36, 26, 0))
      }
      val vf = fit(value, 288f)
      text(vs, heavy, Color.argb(166, 255, 255, 255))
      canvas.drawText(vf, 572.5f, 615.5f, paint)
      text(vs, heavy, Color.rgb(36, 26, 0))
      canvas.drawText(vf, 570f, 613f, paint)
    }
    flatStack(894f, 540f, 176f, 90f, panel)
    text(15f, heavy, Color.WHITE)
    canvas.drawText(fit((optStr(m, "opponentName") ?: "").uppercase(), 148f), 908f, 580f, paint)
    text(12f, heavy, muted)
    val oppScore = optStr(m, "opponentScore")
    canvas.drawText(if (oppScore != null) "$oppScore (${optStr(m, "opponentOvers") ?: ""})" else "YET TO BAT", 908f, 602f, paint)
    flatStack(1090f, 540f, 88f, 90f, Color.WHITE)
    disc3d(1134f, 585f, 32f, oc, m.optString("opponent"), optStr(m, "opponentLogo"), logoOppBmp)
    // Bottom row slabs: batters | bowler.
    flatStack(46f, 650f, 660f, 62f, panel)
    val batters = m.optJSONArray("batters")
    for (i in 0 until (batters?.length() ?: 0)) {
      val b = batters!!.getJSONObject(i)
      val y = 678f + i * 24f
      text(16.5f, heavy, Color.WHITE)
      val nm = b.optString("name").uppercase() + if (b.optBoolean("onStrike")) " *" else ""
      canvas.drawText(fit(nm, 400f), 62f, y, paint)
      text(12.5f, heavy, muted, Paint.Align.RIGHT)
      canvas.drawText("(${b.optInt("balls")})", 690f, y, paint)
      val bw = paint.measureText("(${b.optInt("balls")})")
      text(17.5f, heavy, Color.WHITE, Paint.Align.RIGHT)
      canvas.drawText(b.optInt("runs").toString(), 690f - bw - 8f, y, paint)
    }
    flatStack(726f, 650f, 452f, 62f, panel)
    text(9f, heavy, accent)
    canvas.drawText("BOWLING", 742f, 670f, paint)
    val bowler = m.optJSONObject("bowler")
    val bn = fit((bowler?.optString("name") ?: optStr(m, "opponentName") ?: "").uppercase(), 280f)
    text(16.5f, heavy, Color.WHITE)
    canvas.drawText(bn, 742f, 694f, paint)
    if (bowler != null) {
      val bw2 = paint.measureText(bn)
      text(15.5f, heavy, accent)
      canvas.drawText(bowler.optString("figures"), 742f + bw2 + 10f, 694f, paint)
    }
    val chips = m.optJSONArray("chips")
    val nChips = chips?.length() ?: 0
    val shown = min(nChips, 6)
    var ccx = 1020f
    for (i in max(0, nChips - shown) until nChips) {
      ballDisc(chips!!.getJSONObject(i), ccx, 686f, 8.5f, i == nChips - 1, Color.argb(41, 255, 255, 255), p)
      ccx += 20f
    }
    return 540f
  }

  /** An isometric box (native): front face, lit top face, shaded right
   * face — exact polygons. */
  private fun isoBox(x: Float, y: Float, w: Float, h: Float, bg: Int) {
    fill(shade(bg, -0.22f))
    canvas.drawPath(Path().apply {
      moveTo(x + w, y)
      lineTo(x + w + 9f, y - 9f)
      lineTo(x + w + 9f, y + h - 9f)
      lineTo(x + w, y + h)
      close()
    }, paint)
    fill(shade(bg, 0.20f))
    canvas.drawPath(Path().apply {
      moveTo(x, y)
      lineTo(x + 9f, y - 9f)
      lineTo(x + w + 9f, y - 9f)
      lineTo(x + w, y)
      close()
    }, paint)
    fill(bg)
    canvas.drawRect(RectF(x, y, x + w, y + h), paint)
  }

  /**
   * Isometric Design (30-design batch, 2026-12-09): the bar as a row of
   * isometric blocks — lit top faces, shaded right faces — score in the
   * batting colour, the fact in mint, players on slate blocks, badges
   * on white blocks. Big raised type throughout. Mirrors Isometric in
   * ScoreBar.tsx.
   */
  private fun drawIsometric(m: JSONObject): Float {
    val p = m.optJSONObject("palette") ?: return 0f
    val panel = color(p.optString("panel"), Color.rgb(42, 58, 78))
    val muted = color(p.optString("muted"), Color.rgb(167, 184, 200))
    val accent = color(p.optString("accent"), Color.rgb(77, 232, 194))
    val team = m.optJSONObject("team")
    val teamColour = color(team?.optString("colour"), Color.RED)
    val oppColour = color(m.optString("opponentColour"), Color.RED)
    val tc = broadcast(teamColour)
    val oc = broadcast(oppColour)

    // Top row boxes: badge | score | fact | fielding | badge.
    isoBox(46f, 544f, 88f, 88f, Color.WHITE)
    disc3d(90f, 588f, 32f, teamColour, team?.optString("short") ?: "", team?.optString("logo"), logoTeamBmp)
    val zone = RectF(154f, 544f, 534f, 632f)
    val ev = flipEvent(m)
    if (ev != null) {
      canvas.save()
      canvas.clipPath(Path().apply { addRect(zone, Path.Direction.CW) })
      flipWord(zone, ev)
      canvas.restore()
      // The iso faces stay around the flip.
      fill(shade(tc, -0.22f))
      canvas.drawPath(Path().apply {
        moveTo(534f, 544f)
        lineTo(543f, 535f)
        lineTo(543f, 623f)
        lineTo(534f, 632f)
        close()
      }, paint)
      fill(shade(tc, 0.20f))
      canvas.drawPath(Path().apply {
        moveTo(154f, 544f)
        lineTo(163f, 535f)
        lineTo(543f, 535f)
        lineTo(534f, 544f)
        close()
      }, paint)
    } else {
      isoBox(154f, 544f, 380f, 88f, tc)
      val inkTc = readableOn(tc)
      text(12f, heavy, inkTc)
      canvas.drawText(fit((team?.optString("name") ?: "").uppercase(), 340f), 170f, 574f, paint)
      val scoreText = m.optString("score").replace('-', '/')
      text(45f, heavy, Color.argb(82, 0, 0, 0))
      canvas.drawText(scoreText, 170f, 619.5f, paint)
      text(45f, heavy, inkTc)
      canvas.drawText(scoreText, 170f, 617f, paint)
      val sw = paint.measureText(scoreText)
      text(14f, heavy, inkTc)
      canvas.drawText("${m.optString("overs").substringBefore(" / ")} OV", 170f + sw + 8f, 617f, paint)
    }
    // The mint fact box.
    isoBox(554f, 544f, 320f, 88f, Color.rgb(77, 232, 194))
    run {
      var label = ""
      var value = ""
      var sub: String? = null
      val bannerS = optStr(m, "banner")
      if (!m.isNull("target") && bannerS != null) {
        label = "TARGET ${m.optInt("target")}"
        value = bannerS.uppercase()
        val facts = m.optJSONArray("facts")
        if (facts != null) {
          for (i in 0 until facts.length()) {
            val fj = facts.getJSONObject(i)
            if (fj.optString("key") == "rrr") {
              sub = "RRR ${fj.optString("value")}"
              break
            }
          }
        }
      } else {
        val winF = rotFacts(m, 1)
        val f0 = if (winF != null && winF.length() > 0) winF.getJSONObject(0) else null
        if (f0 != null) {
          label = f0.optString("label").uppercase()
          value = f0.optString("value").uppercase()
        } else {
          val strip = m.optJSONArray("strip")
          val s0 = if (strip != null && strip.length() > 0) strip.getJSONObject(0).optString("text") else ""
          if (s0.isNotEmpty()) {
            label = "LIVE"
            value = s0.uppercase()
          } else {
            label = "MATCH"
            value = "${(team?.optString("short") ?: "").uppercase()} v ${m.optString("opponent").uppercase()}"
          }
        }
      }
      text(11f, heavy, Color.argb(199, 6, 43, 35))
      val lf = fit(label, 170f)
      canvas.drawText(lf, 570f, 574f, paint)
      if (sub != null) {
        text(11f, heavy, Color.argb(173, 6, 43, 35))
        canvas.drawText(fit(sub, 110f), 570f + paint.measureText(lf) + 10f, 574f, paint)
      }
      var vs = 38f
      text(vs, heavy, Color.rgb(6, 43, 35))
      while (vs > 18f && paint.measureText(value) > 288f) {
        vs -= 1.5f
        text(vs, heavy, Color.rgb(6, 43, 35))
      }
      val vf = fit(value, 288f)
      text(vs, heavy, Color.argb(153, 255, 255, 255))
      canvas.drawText(vf, 572.5f, 619.5f, paint)
      text(vs, heavy, Color.rgb(6, 43, 35))
      canvas.drawText(vf, 570f, 617f, paint)
    }
    isoBox(894f, 544f, 176f, 88f, panel)
    text(15f, heavy, Color.WHITE)
    canvas.drawText(fit((optStr(m, "opponentName") ?: "").uppercase(), 148f), 908f, 584f, paint)
    text(12f, heavy, muted)
    val oppScore = optStr(m, "opponentScore")
    canvas.drawText(if (oppScore != null) "$oppScore (${optStr(m, "opponentOvers") ?: ""})" else "YET TO BAT", 908f, 606f, paint)
    isoBox(1090f, 544f, 88f, 88f, Color.WHITE)
    disc3d(1134f, 588f, 32f, oc, m.optString("opponent"), optStr(m, "opponentLogo"), logoOppBmp)
    // Bottom row boxes: batters | bowler.
    isoBox(46f, 650f, 660f, 58f, panel)
    val batters = m.optJSONArray("batters")
    for (i in 0 until (batters?.length() ?: 0)) {
      val b = batters!!.getJSONObject(i)
      val y = 676f + i * 23f
      text(16.5f, heavy, Color.WHITE)
      val nm = b.optString("name").uppercase() + if (b.optBoolean("onStrike")) " *" else ""
      canvas.drawText(fit(nm, 400f), 62f, y, paint)
      text(12.5f, heavy, muted, Paint.Align.RIGHT)
      canvas.drawText("(${b.optInt("balls")})", 690f, y, paint)
      val bw = paint.measureText("(${b.optInt("balls")})")
      text(17.5f, heavy, Color.WHITE, Paint.Align.RIGHT)
      canvas.drawText(b.optInt("runs").toString(), 690f - bw - 8f, y, paint)
    }
    isoBox(726f, 650f, 452f, 58f, panel)
    text(9f, heavy, accent)
    canvas.drawText("BOWLING", 742f, 670f, paint)
    val bowler = m.optJSONObject("bowler")
    val bn = fit((bowler?.optString("name") ?: optStr(m, "opponentName") ?: "").uppercase(), 280f)
    text(16.5f, heavy, Color.WHITE)
    canvas.drawText(bn, 742f, 694f, paint)
    if (bowler != null) {
      val bw2 = paint.measureText(bn)
      text(15.5f, heavy, accent)
      canvas.drawText(bowler.optString("figures"), 742f + bw2 + 10f, 694f, paint)
    }
    val chips = m.optJSONArray("chips")
    val nChips = chips?.length() ?: 0
    val shown = min(nChips, 6)
    var ccx = 1020f
    for (i in max(0, nChips - shown) until nChips) {
      ballDisc(chips!!.getJSONObject(i), ccx, 686f, 8.5f, i == nChips - 1, Color.argb(41, 255, 255, 255), p)
      ccx += 20f
    }
    return 535f
  }

  /** A liquid cell (native): translucent glass, wet top edge. */
  private fun liquidCell(x: Float, y: Float, w: Float, h: Float) {
    fill(Color.argb(18, 255, 255, 255))
    canvas.drawRoundRect(RectF(x, y, x + w, y + h), 20f, 20f, paint)
    strokeRoundRect(RectF(x, y, x + w, y + h), 20f, Color.argb(51, 255, 255, 255), 1f)
    fill(Color.argb(102, 255, 255, 255))
    canvas.drawRect(RectF(x + 14f, y, x + w - 14f, y + 1.5f), paint)
  }

  /**
   * Liquid Design (30-design batch, 2026-12-09): deep-violet liquid
   * glass — soft colour blobs behind rounded glass cells, wet top
   * edges, the play floating in the liquid. Big glowing type
   * throughout. Mirrors Liquid in ScoreBar.tsx.
   */
  private fun drawLiquid(m: JSONObject): Float {
    val p = m.optJSONObject("palette") ?: return 0f
    val panel = color(p.optString("panel"), Color.rgb(42, 27, 82))
    val bgC = color(p.optString("bg"), Color.rgb(27, 16, 53))
    val muted = color(p.optString("muted"), Color.rgb(189, 176, 232))
    val cyan = Color.rgb(77, 232, 255)
    val pink = Color.rgb(255, 113, 206)
    val team = m.optJSONObject("team")
    val teamColour = color(team?.optString("colour"), Color.RED)
    val oppColour = color(m.optString("opponentColour"), Color.RED)
    val tc = broadcast(teamColour)
    val oc = broadcast(oppColour)

    // The violet liquid body.
    paint.shader = LinearGradient(0f, 532f, 0f, 708f, panel, bgC, Shader.TileMode.CLAMP)
    paint.setShadowLayer(18f, 0f, 9f, Color.argb(128, 0, 0, 0))
    canvas.drawRoundRect(RectF(46f, 532f, 1234f, 708f), 26f, 26f, paint)
    paint.shader = null
    paint.clearShadowLayer()
    // The blobs behind the cells.
    canvas.save()
    canvas.clipPath(Path().apply { addRoundRect(RectF(46f, 532f, 1234f, 708f), 26f, 26f, Path.Direction.CW) })
    fill(Color.argb(41, Color.red(tc), Color.green(tc), Color.blue(tc)))
    canvas.drawCircle(152f, 462f, 95f, paint)
    fill(Color.argb(26, 255, 113, 206))
    canvas.drawCircle(1094f, 798f, 105f, paint)
    fill(Color.argb(26, 77, 232, 255))
    canvas.drawCircle(900f, 492f, 65f, paint)
    canvas.restore()
    // Top row cells: badge | score | fact | fielding | badge.
    liquidCell(58f, 544f, 86f, 88f)
    disc3d(101f, 588f, 31f, teamColour, team?.optString("short") ?: "", team?.optString("logo"), logoTeamBmp)
    val zone = RectF(157f, 544f, 537f, 632f)
    val ev = flipEvent(m)
    if (ev != null) {
      canvas.save()
      canvas.clipPath(Path().apply { addRoundRect(zone, 20f, 20f, Path.Direction.CW) })
      flipWord(zone, ev)
      canvas.restore()
      strokeRoundRect(zone, 20f, Color.argb(51, 255, 255, 255), 1f)
    } else {
      liquidCell(157f, 544f, 380f, 88f)
      text(12f, heavy, cyan)
      canvas.drawText(fit((team?.optString("name") ?: "").uppercase(), 340f), 173f, 574f, paint)
      val scoreText = m.optString("score").replace('-', '/')
      text(45f, heavy, Color.WHITE)
      paint.setShadowLayer(12f, 0f, 0f, Color.argb(140, 77, 232, 255))
      canvas.drawText(scoreText, 173f, 617f, paint)
      paint.clearShadowLayer()
      val sw = paint.measureText(scoreText)
      text(14f, heavy, muted)
      canvas.drawText("${m.optString("overs").substringBefore(" / ")} OV", 173f + sw + 8f, 617f, paint)
    }
    // The fact cell.
    liquidCell(548f, 544f, 320f, 88f)
    run {
      var label = ""
      var value = ""
      var sub: String? = null
      val bannerS = optStr(m, "banner")
      if (!m.isNull("target") && bannerS != null) {
        label = "TARGET ${m.optInt("target")}"
        value = bannerS.uppercase()
        val facts = m.optJSONArray("facts")
        if (facts != null) {
          for (i in 0 until facts.length()) {
            val fj = facts.getJSONObject(i)
            if (fj.optString("key") == "rrr") {
              sub = "RRR ${fj.optString("value")}"
              break
            }
          }
        }
      } else {
        val winF = rotFacts(m, 1)
        val f0 = if (winF != null && winF.length() > 0) winF.getJSONObject(0) else null
        if (f0 != null) {
          label = f0.optString("label").uppercase()
          value = f0.optString("value").uppercase()
        } else {
          val strip = m.optJSONArray("strip")
          val s0 = if (strip != null && strip.length() > 0) strip.getJSONObject(0).optString("text") else ""
          if (s0.isNotEmpty()) {
            label = "LIVE"
            value = s0.uppercase()
          } else {
            label = "MATCH"
            value = "${(team?.optString("short") ?: "").uppercase()} v ${m.optString("opponent").uppercase()}"
          }
        }
      }
      text(11f, heavy, cyan)
      val lf = fit(label, 170f)
      canvas.drawText(lf, 564f, 574f, paint)
      if (sub != null) {
        text(11f, heavy, pink)
        canvas.drawText(fit(sub, 110f), 564f + paint.measureText(lf) + 10f, 574f, paint)
      }
      var vs = 38f
      text(vs, heavy, Color.WHITE)
      while (vs > 18f && paint.measureText(value) > 288f) {
        vs -= 1.5f
        text(vs, heavy, Color.WHITE)
      }
      val vf = fit(value, 288f)
      paint.setShadowLayer(11f, 0f, 0f, Color.argb(128, 77, 232, 255))
      canvas.drawText(vf, 564f, 617f, paint)
      paint.clearShadowLayer()
    }
    liquidCell(879f, 544f, 176f, 88f)
    text(15f, heavy, Color.WHITE)
    canvas.drawText(fit((optStr(m, "opponentName") ?: "").uppercase(), 148f), 893f, 584f, paint)
    text(12f, heavy, muted)
    val oppScore = optStr(m, "opponentScore")
    canvas.drawText(if (oppScore != null) "$oppScore (${optStr(m, "opponentOvers") ?: ""})" else "YET TO BAT", 893f, 606f, paint)
    liquidCell(1066f, 544f, 86f, 88f)
    disc3d(1109f, 588f, 31f, oc, m.optString("opponent"), optStr(m, "opponentLogo"), logoOppBmp)
    // Bottom row cells: batters | bowler.
    liquidCell(58f, 643f, 640f, 56f)
    val batters = m.optJSONArray("batters")
    for (i in 0 until (batters?.length() ?: 0)) {
      val b = batters!!.getJSONObject(i)
      val y = 668f + i * 24f
      text(16.5f, heavy, Color.WHITE)
      val nm = b.optString("name").uppercase() + if (b.optBoolean("onStrike")) " *" else ""
      canvas.drawText(fit(nm, 400f), 74f, y, paint)
      text(12.5f, heavy, muted, Paint.Align.RIGHT)
      canvas.drawText("(${b.optInt("balls")})", 682f, y, paint)
      val bw = paint.measureText("(${b.optInt("balls")})")
      text(17.5f, heavy, Color.WHITE, Paint.Align.RIGHT)
      canvas.drawText(b.optInt("runs").toString(), 682f - bw - 8f, y, paint)
    }
    liquidCell(709f, 643f, 511f, 56f)
    text(9f, heavy, pink)
    canvas.drawText("BOWLING", 725f, 662f, paint)
    val bowler = m.optJSONObject("bowler")
    val bn = fit((bowler?.optString("name") ?: optStr(m, "opponentName") ?: "").uppercase(), 300f)
    text(16.5f, heavy, Color.WHITE)
    canvas.drawText(bn, 725f, 686f, paint)
    if (bowler != null) {
      val bw2 = paint.measureText(bn)
      text(15.5f, heavy, cyan)
      canvas.drawText(bowler.optString("figures"), 725f + bw2 + 10f, 686f, paint)
    }
    val chips = m.optJSONArray("chips")
    val nChips = chips?.length() ?: 0
    val shown = min(nChips, 6)
    var ccx = 1020f
    for (i in max(0, nChips - shown) until nChips) {
      ballDisc(chips!!.getJSONObject(i), ccx, 678f, 8.5f, i == nChips - 1, Color.argb(41, 255, 255, 255), p)
      ccx += 20f
    }
    return 532f
  }

  /** An organic cell (native): a sculpted pebble of leaf-green with a
   * warm light along its top. */
  private fun organicCell(x: Float, y: Float, w: Float, h: Float, panel: Int) {
    fill(shade(panel, 0.05f))
    paint.setShadowLayer(7f, 0f, 4f, Color.argb(89, 0, 0, 0))
    canvas.drawRoundRect(RectF(x, y, x + w, y + h), 26f, 26f, paint)
    paint.clearShadowLayer()
    strokeRoundRect(RectF(x, y, x + w, y + h), 26f, Color.argb(36, 247, 242, 223), 1f)
    fill(Color.argb(71, 247, 242, 223))
    canvas.drawRect(RectF(x + 20f, y, x + w - 20f, y + 2f), paint)
  }

  /**
   * Organic Design (30-design batch, 2026-12-09): a sculpted bar of
   * deep moss and leaf — pebble cells with big flowing rounding, soft
   * leaf light behind them, the play in warm bone-white type with an
   * ochre glow. Big raised type throughout. Mirrors Organic in
   * ScoreBar.tsx.
   */
  private fun drawOrganic(m: JSONObject): Float {
    val p = m.optJSONObject("palette") ?: return 0f
    val panel = color(p.optString("panel"), Color.rgb(49, 72, 42))
    val bgC = color(p.optString("bg"), Color.rgb(34, 51, 28))
    val muted = color(p.optString("muted"), Color.rgb(188, 199, 164))
    val bone = Color.rgb(247, 242, 223)
    val ochre = Color.rgb(227, 179, 65)
    val leaf = Color.rgb(156, 193, 132)
    val team = m.optJSONObject("team")
    val teamColour = color(team?.optString("colour"), Color.RED)
    val oppColour = color(m.optString("opponentColour"), Color.RED)
    val oc = broadcast(oppColour)

    // The moss body.
    paint.shader = LinearGradient(0f, 532f, 0f, 708f, panel, bgC, Shader.TileMode.CLAMP)
    paint.setShadowLayer(18f, 0f, 9f, Color.argb(128, 0, 0, 0))
    canvas.drawRoundRect(RectF(46f, 532f, 1234f, 708f), 34f, 34f, paint)
    paint.shader = null
    paint.clearShadowLayer()
    // Soft leaf light drifting behind the cells.
    canvas.save()
    canvas.clipPath(Path().apply { addRoundRect(RectF(46f, 532f, 1234f, 708f), 34f, 34f, Path.Direction.CW) })
    fill(Color.argb(89, 74, 107, 53))
    canvas.drawCircle(172f, 452f, 100f, paint)
    fill(Color.argb(20, 227, 179, 65))
    canvas.drawCircle(1034f, 808f, 110f, paint)
    fill(Color.argb(41, 127, 168, 92))
    canvas.drawCircle(860f, 482f, 65f, paint)
    canvas.restore()
    // Top row cells: badge | score | fact | fielding | badge.
    organicCell(58f, 544f, 86f, 88f, panel)
    paint.reset()
    paint.isAntiAlias = true
    paint.style = Paint.Style.STROKE
    paint.strokeWidth = 3f
    paint.color = teamColour
    canvas.drawCircle(101f, 588f, 35f, paint)
    disc3d(101f, 588f, 31f, teamColour, team?.optString("short") ?: "", team?.optString("logo"), logoTeamBmp)
    val zone = RectF(157f, 544f, 537f, 632f)
    val ev = flipEvent(m)
    if (ev != null) {
      canvas.save()
      canvas.clipPath(Path().apply { addRoundRect(zone, 26f, 26f, Path.Direction.CW) })
      flipWord(zone, ev)
      canvas.restore()
      strokeRoundRect(zone, 26f, Color.argb(36, 247, 242, 223), 1f)
    } else {
      organicCell(157f, 544f, 380f, 88f, panel)
      text(12f, heavy, ochre)
      canvas.drawText(fit((team?.optString("name") ?: "").uppercase(), 340f), 173f, 574f, paint)
      val scoreText = m.optString("score").replace('-', '/')
      text(45f, heavy, bone)
      paint.setShadowLayer(6f, 0f, 2f, Color.argb(115, 227, 179, 65))
      canvas.drawText(scoreText, 173f, 617f, paint)
      paint.clearShadowLayer()
      val sw = paint.measureText(scoreText)
      text(14f, heavy, muted)
      canvas.drawText("${m.optString("overs").substringBefore(" / ")} OV", 173f + sw + 8f, 617f, paint)
    }
    // The fact cell.
    organicCell(548f, 544f, 320f, 88f, panel)
    run {
      var label = ""
      var value = ""
      var sub: String? = null
      val bannerS = optStr(m, "banner")
      if (!m.isNull("target") && bannerS != null) {
        label = "TARGET ${m.optInt("target")}"
        value = bannerS.uppercase()
        val facts = m.optJSONArray("facts")
        if (facts != null) {
          for (i in 0 until facts.length()) {
            val fj = facts.getJSONObject(i)
            if (fj.optString("key") == "rrr") {
              sub = "RRR ${fj.optString("value")}"
              break
            }
          }
        }
      } else {
        val winF = rotFacts(m, 1)
        val f0 = if (winF != null && winF.length() > 0) winF.getJSONObject(0) else null
        if (f0 != null) {
          label = f0.optString("label").uppercase()
          value = f0.optString("value").uppercase()
        } else {
          val strip = m.optJSONArray("strip")
          val s0 = if (strip != null && strip.length() > 0) strip.getJSONObject(0).optString("text") else ""
          if (s0.isNotEmpty()) {
            label = "LIVE"
            value = s0.uppercase()
          } else {
            label = "MATCH"
            value = "${(team?.optString("short") ?: "").uppercase()} v ${m.optString("opponent").uppercase()}"
          }
        }
      }
      text(11f, heavy, ochre)
      val lf = fit(label, 170f)
      canvas.drawText(lf, 564f, 574f, paint)
      if (sub != null) {
        text(11f, heavy, leaf)
        canvas.drawText(fit(sub, 110f), 564f + paint.measureText(lf) + 10f, 574f, paint)
      }
      var vs = 38f
      text(vs, heavy, bone)
      while (vs > 18f && paint.measureText(value) > 288f) {
        vs -= 1.5f
        text(vs, heavy, bone)
      }
      val vf = fit(value, 288f)
      paint.setShadowLayer(6f, 0f, 2f, Color.argb(102, 227, 179, 65))
      canvas.drawText(vf, 564f, 617f, paint)
      paint.clearShadowLayer()
    }
    organicCell(879f, 544f, 176f, 88f, panel)
    text(15f, heavy, bone)
    canvas.drawText(fit((optStr(m, "opponentName") ?: "").uppercase(), 148f), 893f, 584f, paint)
    text(12f, heavy, muted)
    val oppScore = optStr(m, "opponentScore")
    canvas.drawText(if (oppScore != null) "$oppScore (${optStr(m, "opponentOvers") ?: ""})" else "YET TO BAT", 893f, 606f, paint)
    organicCell(1066f, 544f, 86f, 88f, panel)
    paint.reset()
    paint.isAntiAlias = true
    paint.style = Paint.Style.STROKE
    paint.strokeWidth = 3f
    paint.color = oc
    canvas.drawCircle(1109f, 588f, 35f, paint)
    disc3d(1109f, 588f, 31f, oc, m.optString("opponent"), optStr(m, "opponentLogo"), logoOppBmp)
    // Bottom row cells: batters | bowler.
    organicCell(58f, 643f, 640f, 56f, panel)
    val batters = m.optJSONArray("batters")
    for (i in 0 until (batters?.length() ?: 0)) {
      val b = batters!!.getJSONObject(i)
      val y = 668f + i * 24f
      text(16.5f, heavy, bone)
      val nm = b.optString("name").uppercase() + if (b.optBoolean("onStrike")) " *" else ""
      canvas.drawText(fit(nm, 400f), 74f, y, paint)
      text(12.5f, heavy, muted, Paint.Align.RIGHT)
      canvas.drawText("(${b.optInt("balls")})", 682f, y, paint)
      val bw = paint.measureText("(${b.optInt("balls")})")
      text(17.5f, heavy, bone, Paint.Align.RIGHT)
      canvas.drawText(b.optInt("runs").toString(), 682f - bw - 8f, y, paint)
    }
    organicCell(709f, 643f, 511f, 56f, panel)
    text(9f, heavy, leaf)
    canvas.drawText("BOWLING", 725f, 662f, paint)
    val bowler = m.optJSONObject("bowler")
    val bn = fit((bowler?.optString("name") ?: optStr(m, "opponentName") ?: "").uppercase(), 300f)
    text(16.5f, heavy, bone)
    canvas.drawText(bn, 725f, 686f, paint)
    if (bowler != null) {
      val bw2 = paint.measureText(bn)
      text(15.5f, heavy, ochre)
      canvas.drawText(bowler.optString("figures"), 725f + bw2 + 10f, 686f, paint)
    }
    val chips = m.optJSONArray("chips")
    val nChips = chips?.length() ?: 0
    val shown = min(nChips, 6)
    var ccx = 1020f
    for (i in max(0, nChips - shown) until nChips) {
      ballDisc(chips!!.getJSONObject(i), ccx, 678f, 8.5f, i == nChips - 1, Color.argb(41, 255, 255, 255), p)
      ccx += 20f
    }
    return 532f
  }

  /** The holographic spectrum (native), as opaque colours. */
  private fun spectrum(alpha: Int): IntArray = intArrayOf(
    Color.argb(alpha, 255, 92, 92), Color.argb(alpha, 255, 179, 71), Color.argb(alpha, 255, 210, 31),
    Color.argb(alpha, 46, 230, 168), Color.argb(alpha, 77, 232, 255), Color.argb(alpha, 183, 107, 255),
    Color.argb(alpha, 255, 113, 206),
  )

  /** A spectrum light strip (native) across [x0, x1] at height y. */
  private fun spectrumStrip(x0: Float, x1: Float, y: Float, h: Float, alpha: Int) {
    paint.reset()
    paint.isAntiAlias = true
    paint.shader = LinearGradient(x0, y, x1, y, spectrum(alpha), null, Shader.TileMode.CLAMP)
    canvas.drawRect(RectF(x0, y, x1, y + h), paint)
    paint.shader = null
  }

  /** A holographic cell (native): dark glass edged in one spectrum hue,
   * a prismatic strip along its top. */
  private fun holoCell(x: Float, y: Float, w: Float, h: Float, edge: Int) {
    fill(Color.argb(13, 255, 255, 255))
    paint.setShadowLayer(7f, 0f, 4f, Color.argb(102, 0, 0, 0))
    canvas.drawRoundRect(RectF(x, y, x + w, y + h), 16f, 16f, paint)
    paint.clearShadowLayer()
    strokeRoundRect(RectF(x, y, x + w, y + h), 16f, edge, 1f)
    canvas.save()
    canvas.clipPath(Path().apply { addRoundRect(RectF(x, y, x + w, y + h), 16f, 16f, Path.Direction.CW) })
    spectrumStrip(x, x + w, y, 2.5f, 217)
    canvas.restore()
  }

  /**
   * Holographic Design (30-design batch, 2026-12-09): iridescent
   * panels on near-black indigo — a rainbow sheen across the bar,
   * prismatic strips on every cell, holographic badge rings, the
   * score in bright prismatic type. Big raised type throughout.
   * Mirrors Holographic in ScoreBar.tsx.
   */
  private fun drawHolographic(m: JSONObject): Float {
    val p = m.optJSONObject("palette") ?: return 0f
    val panel = color(p.optString("panel"), Color.rgb(23, 23, 48))
    val bgC = color(p.optString("bg"), Color.rgb(12, 12, 29))
    val muted = color(p.optString("muted"), Color.rgb(185, 185, 217))
    val cyan = Color.rgb(125, 249, 255)
    val pink = Color.rgb(255, 113, 206)
    val violet = Color.rgb(183, 107, 255)
    val team = m.optJSONObject("team")
    val teamColour = color(team?.optString("colour"), Color.RED)
    val oppColour = color(m.optString("opponentColour"), Color.RED)
    val oc = broadcast(oppColour)

    // The indigo body with its rainbow sheen.
    paint.shader = LinearGradient(0f, 532f, 0f, 708f, panel, bgC, Shader.TileMode.CLAMP)
    paint.setShadowLayer(18f, 0f, 9f, Color.argb(128, 0, 0, 0))
    canvas.drawRoundRect(RectF(46f, 532f, 1234f, 708f), 20f, 20f, paint)
    paint.shader = null
    paint.clearShadowLayer()
    canvas.save()
    canvas.clipPath(Path().apply { addRoundRect(RectF(46f, 532f, 1234f, 708f), 20f, 20f, Path.Direction.CW) })
    paint.reset()
    paint.isAntiAlias = true
    paint.shader = LinearGradient(46f, 532f, 1234f, 708f, spectrum(30), null, Shader.TileMode.CLAMP)
    canvas.drawRect(RectF(46f, 532f, 1234f, 708f), paint)
    paint.shader = null
    spectrumStrip(46f, 1234f, 532f, 3f, 255)
    canvas.restore()
    // Top row cells: badge | score | fact | fielding | badge.
    holoCell(58f, 544f, 86f, 88f, Color.argb(140, 125, 249, 255))
    disc3d(101f, 588f, 31f, teamColour, team?.optString("short") ?: "", team?.optString("logo"), logoTeamBmp)
    val zone = RectF(157f, 544f, 537f, 632f)
    val ev = flipEvent(m)
    if (ev != null) {
      canvas.save()
      canvas.clipPath(Path().apply { addRoundRect(zone, 16f, 16f, Path.Direction.CW) })
      flipWord(zone, ev)
      canvas.restore()
      strokeRoundRect(zone, 16f, Color.argb(140, 125, 249, 255), 1f)
    } else {
      holoCell(157f, 544f, 380f, 88f, Color.argb(140, 125, 249, 255))
      text(12f, heavy, cyan)
      canvas.drawText(fit((team?.optString("name") ?: "").uppercase(), 340f), 173f, 574f, paint)
      val scoreText = m.optString("score").replace('-', '/')
      text(45f, heavy, Color.WHITE)
      paint.setShadowLayer(8f, 0f, 2f, Color.argb(153, 255, 113, 206))
      canvas.drawText(scoreText, 173f, 614f, paint)
      paint.clearShadowLayer()
      val sw = paint.measureText(scoreText)
      text(14f, heavy, muted)
      canvas.drawText("${m.optString("overs").substringBefore(" / ")} OV", 173f + sw + 8f, 614f, paint)
      spectrumStrip(173f, 521f, 620f, 3f, 255)
    }
    // The fact cell.
    holoCell(548f, 544f, 320f, 88f, Color.argb(128, 255, 113, 206))
    run {
      var label = ""
      var value = ""
      var sub: String? = null
      val bannerS = optStr(m, "banner")
      if (!m.isNull("target") && bannerS != null) {
        label = "TARGET ${m.optInt("target")}"
        value = bannerS.uppercase()
        val facts = m.optJSONArray("facts")
        if (facts != null) {
          for (i in 0 until facts.length()) {
            val fj = facts.getJSONObject(i)
            if (fj.optString("key") == "rrr") {
              sub = "RRR ${fj.optString("value")}"
              break
            }
          }
        }
      } else {
        val winF = rotFacts(m, 1)
        val f0 = if (winF != null && winF.length() > 0) winF.getJSONObject(0) else null
        if (f0 != null) {
          label = f0.optString("label").uppercase()
          value = f0.optString("value").uppercase()
        } else {
          val strip = m.optJSONArray("strip")
          val s0 = if (strip != null && strip.length() > 0) strip.getJSONObject(0).optString("text") else ""
          if (s0.isNotEmpty()) {
            label = "LIVE"
            value = s0.uppercase()
          } else {
            label = "MATCH"
            value = "${(team?.optString("short") ?: "").uppercase()} v ${m.optString("opponent").uppercase()}"
          }
        }
      }
      text(11f, heavy, pink)
      val lf = fit(label, 170f)
      canvas.drawText(lf, 564f, 574f, paint)
      if (sub != null) {
        text(11f, heavy, cyan)
        canvas.drawText(fit(sub, 110f), 564f + paint.measureText(lf) + 10f, 574f, paint)
      }
      var vs = 38f
      text(vs, heavy, Color.WHITE)
      while (vs > 18f && paint.measureText(value) > 288f) {
        vs -= 1.5f
        text(vs, heavy, Color.WHITE)
      }
      val vf = fit(value, 288f)
      paint.setShadowLayer(8f, 0f, 2f, Color.argb(140, 77, 232, 255))
      canvas.drawText(vf, 564f, 617f, paint)
      paint.clearShadowLayer()
    }
    holoCell(879f, 544f, 176f, 88f, Color.argb(115, 255, 210, 31))
    text(15f, heavy, Color.WHITE)
    canvas.drawText(fit((optStr(m, "opponentName") ?: "").uppercase(), 148f), 893f, 584f, paint)
    text(12f, heavy, muted)
    val oppScore = optStr(m, "opponentScore")
    canvas.drawText(if (oppScore != null) "$oppScore (${optStr(m, "opponentOvers") ?: ""})" else "YET TO BAT", 893f, 606f, paint)
    holoCell(1066f, 544f, 86f, 88f, Color.argb(140, 255, 113, 206))
    disc3d(1109f, 588f, 31f, oc, m.optString("opponent"), optStr(m, "opponentLogo"), logoOppBmp)
    // Bottom row cells: batters | bowler.
    holoCell(58f, 643f, 640f, 56f, Color.argb(115, 46, 230, 168))
    val batters = m.optJSONArray("batters")
    for (i in 0 until (batters?.length() ?: 0)) {
      val b = batters!!.getJSONObject(i)
      val y = 668f + i * 24f
      text(16.5f, heavy, Color.WHITE)
      val nm = b.optString("name").uppercase() + if (b.optBoolean("onStrike")) " *" else ""
      canvas.drawText(fit(nm, 400f), 74f, y, paint)
      text(12.5f, heavy, muted, Paint.Align.RIGHT)
      canvas.drawText("(${b.optInt("balls")})", 682f, y, paint)
      val bw = paint.measureText("(${b.optInt("balls")})")
      text(17.5f, heavy, Color.WHITE, Paint.Align.RIGHT)
      canvas.drawText(b.optInt("runs").toString(), 682f - bw - 8f, y, paint)
    }
    holoCell(709f, 643f, 511f, 56f, Color.argb(128, 183, 107, 255))
    text(9f, heavy, violet)
    canvas.drawText("BOWLING", 725f, 662f, paint)
    val bowler = m.optJSONObject("bowler")
    val bn = fit((bowler?.optString("name") ?: optStr(m, "opponentName") ?: "").uppercase(), 300f)
    text(16.5f, heavy, Color.WHITE)
    canvas.drawText(bn, 725f, 686f, paint)
    if (bowler != null) {
      val bw2 = paint.measureText(bn)
      text(15.5f, heavy, cyan)
      canvas.drawText(bowler.optString("figures"), 725f + bw2 + 10f, 686f, paint)
    }
    val chips = m.optJSONArray("chips")
    val nChips = chips?.length() ?: 0
    val shown = min(nChips, 6)
    var ccx = 1020f
    for (i in max(0, nChips - shown) until nChips) {
      ballDisc(chips!!.getJSONObject(i), ccx, 678f, 8.5f, i == nChips - 1, Color.argb(41, 255, 255, 255), p)
      ccx += 20f
    }
    return 532f
  }

  /** A metallic plate (native): black glass rimmed in chrome. */
  private fun metalPlate(x: Float, y: Float, w: Float, h: Float) {
    fill(Color.rgb(25, 29, 35))
    paint.setShadowLayer(6f, 0f, 3f, Color.argb(115, 0, 0, 0))
    canvas.drawRoundRect(RectF(x, y, x + w, y + h), 10f, 10f, paint)
    paint.clearShadowLayer()
    strokeRoundRect(RectF(x, y, x + w, y + h), 10f, Color.rgb(201, 210, 222), 1.5f)
    fill(Color.argb(191, 255, 255, 255))
    canvas.drawRect(RectF(x + 10f, y, x + w - 10f, y + 2f), paint)
    fill(Color.argb(204, 0, 0, 0))
    canvas.drawRect(RectF(x + 10f, y + h - 2f, x + w - 10f, y + h), paint)
  }

  /** Text extruded the metal way (native): two hard black steps under
   * the face, so the glyph stands off the plate. */
  private fun extrudedText(s: String, x: Float, y: Float, size: Float, face: Typeface, faceColour: Int) {
    text(size, face, Color.argb(242, 0, 0, 0))
    canvas.drawText(s, x + size * 0.055f, y + size * 0.065f, paint)
    canvas.drawText(s, x + size * 0.028f, y + size * 0.033f, paint)
    text(size, face, faceColour)
    canvas.drawText(s, x, y, paint)
  }

  /**
   * Metallic 3D (30-design batch, 2026-12-09): heavy polished chrome —
   * a bright mirror-metal slab bolted at the corners, the play on
   * black-glass plates rimmed in chrome, the numerals extruded with a
   * hard metal shadow. Big raised type throughout. Mirrors Metallic3d
   * in ScoreBar.tsx.
   */
  private fun drawMetallic3d(m: JSONObject): Float {
    val p = m.optJSONObject("palette") ?: return 0f
    val muted = color(p.optString("muted"), Color.rgb(195, 202, 212))
    val gold = Color.rgb(255, 201, 60)
    val chromeInk = Color.rgb(217, 223, 232)
    val team = m.optJSONObject("team")
    val teamColour = color(team?.optString("colour"), Color.RED)
    val oppColour = color(m.optString("opponentColour"), Color.RED)
    val tc = broadcast(teamColour)
    val oc = broadcast(oppColour)

    // The chrome slab.
    paint.reset()
    paint.isAntiAlias = true
    paint.shader = LinearGradient(0f, 532f, 0f, 708f, intArrayOf(Color.rgb(232, 237, 244), Color.rgb(174, 183, 196), Color.rgb(121, 130, 143)), floatArrayOf(0f, 0.55f, 1f), Shader.TileMode.CLAMP)
    paint.setShadowLayer(18f, 0f, 9f, Color.argb(128, 0, 0, 0))
    canvas.drawRoundRect(RectF(46f, 532f, 1234f, 708f), 14f, 14f, paint)
    paint.shader = null
    paint.clearShadowLayer()
    // Corner bolts.
    for ((bx, by) in listOf(57f to 543f, 1223f to 543f, 57f to 697f, 1223f to 697f)) {
      fill(Color.rgb(138, 148, 161))
      canvas.drawCircle(bx, by, 5.5f, paint)
      fill(chromeInk)
      canvas.drawCircle(bx, by, 3f, paint)
    }
    // Top row plates: badge | score | fact | fielding | badge.
    metalPlate(58f, 544f, 86f, 88f)
    paint.reset()
    paint.isAntiAlias = true
    paint.style = Paint.Style.STROKE
    paint.strokeWidth = 2.5f
    paint.color = Color.rgb(232, 237, 244)
    canvas.drawCircle(101f, 588f, 34f, paint)
    disc3d(101f, 588f, 31f, teamColour, team?.optString("short") ?: "", team?.optString("logo"), logoTeamBmp)
    val zone = RectF(157f, 544f, 537f, 632f)
    val ev = flipEvent(m)
    if (ev != null) {
      canvas.save()
      canvas.clipPath(Path().apply { addRoundRect(zone, 10f, 10f, Path.Direction.CW) })
      flipWord(zone, ev)
      canvas.restore()
      strokeRoundRect(zone, 10f, Color.rgb(201, 210, 222), 1.5f)
    } else {
      metalPlate(157f, 544f, 380f, 88f)
      text(12f, heavy, chromeInk)
      canvas.drawText(fit((team?.optString("name") ?: "").uppercase(), 340f), 173f, 574f, paint)
      val scoreText = m.optString("score").replace('-', '/')
      extrudedText(scoreText, 173f, 614f, 45f, heavy, Color.WHITE)
      text(45f, heavy, Color.WHITE)
      val sw = paint.measureText(scoreText)
      text(14f, heavy, gold)
      canvas.drawText("${m.optString("overs").substringBefore(" / ")} OV", 173f + sw + 8f, 614f, paint)
      fill(tc)
      canvas.drawRect(RectF(173f, 620f, 521f, 623f), paint)
    }
    // The fact plate.
    metalPlate(548f, 544f, 320f, 88f)
    run {
      var label = ""
      var value = ""
      var sub: String? = null
      val bannerS = optStr(m, "banner")
      if (!m.isNull("target") && bannerS != null) {
        label = "TARGET ${m.optInt("target")}"
        value = bannerS.uppercase()
        val facts = m.optJSONArray("facts")
        if (facts != null) {
          for (i in 0 until facts.length()) {
            val fj = facts.getJSONObject(i)
            if (fj.optString("key") == "rrr") {
              sub = "RRR ${fj.optString("value")}"
              break
            }
          }
        }
      } else {
        val winF = rotFacts(m, 1)
        val f0 = if (winF != null && winF.length() > 0) winF.getJSONObject(0) else null
        if (f0 != null) {
          label = f0.optString("label").uppercase()
          value = f0.optString("value").uppercase()
        } else {
          val strip = m.optJSONArray("strip")
          val s0 = if (strip != null && strip.length() > 0) strip.getJSONObject(0).optString("text") else ""
          if (s0.isNotEmpty()) {
            label = "LIVE"
            value = s0.uppercase()
          } else {
            label = "MATCH"
            value = "${(team?.optString("short") ?: "").uppercase()} v ${m.optString("opponent").uppercase()}"
          }
        }
      }
      text(11f, heavy, gold)
      val lf = fit(label, 170f)
      canvas.drawText(lf, 564f, 574f, paint)
      if (sub != null) {
        text(11f, heavy, chromeInk)
        canvas.drawText(fit(sub, 110f), 564f + paint.measureText(lf) + 10f, 574f, paint)
      }
      var vs = 38f
      text(vs, heavy, Color.WHITE)
      while (vs > 18f && paint.measureText(value) > 288f) {
        vs -= 1.5f
        text(vs, heavy, Color.WHITE)
      }
      extrudedText(fit(value, 288f), 564f, 617f, vs, heavy, Color.WHITE)
    }
    metalPlate(879f, 544f, 176f, 88f)
    text(15f, heavy, Color.WHITE)
    canvas.drawText(fit((optStr(m, "opponentName") ?: "").uppercase(), 148f), 893f, 584f, paint)
    text(12f, heavy, muted)
    val oppScore = optStr(m, "opponentScore")
    canvas.drawText(if (oppScore != null) "$oppScore (${optStr(m, "opponentOvers") ?: ""})" else "YET TO BAT", 893f, 606f, paint)
    metalPlate(1066f, 544f, 86f, 88f)
    paint.reset()
    paint.isAntiAlias = true
    paint.style = Paint.Style.STROKE
    paint.strokeWidth = 2.5f
    paint.color = Color.rgb(232, 237, 244)
    canvas.drawCircle(1109f, 588f, 34f, paint)
    disc3d(1109f, 588f, 31f, oc, m.optString("opponent"), optStr(m, "opponentLogo"), logoOppBmp)
    // Bottom row plates: batters | bowler.
    metalPlate(58f, 643f, 640f, 56f)
    val batters = m.optJSONArray("batters")
    for (i in 0 until (batters?.length() ?: 0)) {
      val b = batters!!.getJSONObject(i)
      val y = 668f + i * 24f
      text(16.5f, heavy, Color.WHITE)
      val nm = b.optString("name").uppercase() + if (b.optBoolean("onStrike")) " *" else ""
      canvas.drawText(fit(nm, 400f), 74f, y, paint)
      text(12.5f, heavy, muted, Paint.Align.RIGHT)
      canvas.drawText("(${b.optInt("balls")})", 682f, y, paint)
      val bw = paint.measureText("(${b.optInt("balls")})")
      text(17.5f, heavy, Color.WHITE, Paint.Align.RIGHT)
      canvas.drawText(b.optInt("runs").toString(), 682f - bw - 8f, y, paint)
    }
    metalPlate(709f, 643f, 511f, 56f)
    text(9f, heavy, gold)
    canvas.drawText("BOWLING", 725f, 662f, paint)
    val bowler = m.optJSONObject("bowler")
    val bn = fit((bowler?.optString("name") ?: optStr(m, "opponentName") ?: "").uppercase(), 300f)
    text(16.5f, heavy, Color.WHITE)
    canvas.drawText(bn, 725f, 686f, paint)
    if (bowler != null) {
      val bw2 = paint.measureText(bn)
      text(15.5f, heavy, gold)
      canvas.drawText(bowler.optString("figures"), 725f + bw2 + 10f, 686f, paint)
    }
    val chips = m.optJSONArray("chips")
    val nChips = chips?.length() ?: 0
    val shown = min(nChips, 6)
    var ccx = 1020f
    for (i in max(0, nChips - shown) until nChips) {
      ballDisc(chips!!.getJSONObject(i), ccx, 678f, 8.5f, i == nChips - 1, Color.argb(41, 255, 255, 255), p)
      ccx += 20f
    }
    return 532f
  }

  /** A HUD panel (native): deep-space glass framed by targeting
   * corner brackets. */
  private fun hudCell(x: Float, y: Float, w: Float, h: Float) {
    val cyan = Color.rgb(56, 225, 255)
    fill(Color.argb(224, 11, 33, 54))
    paint.setShadowLayer(7f, 0f, 4f, Color.argb(115, 0, 0, 0))
    canvas.drawRect(RectF(x, y, x + w, y + h), paint)
    paint.clearShadowLayer()
    paint.reset()
    paint.isAntiAlias = true
    paint.style = Paint.Style.STROKE
    paint.strokeWidth = 1f
    paint.color = Color.argb(72, 56, 225, 255)
    canvas.drawRect(RectF(x, y, x + w, y + h), paint)
    // Targeting brackets.
    paint.strokeWidth = 2f
    paint.color = cyan
    val i = 3f
    val l = 10f
    canvas.drawLine(x + i, y + i + l, x + i, y + i, paint)
    canvas.drawLine(x + i, y + i, x + i + l, y + i, paint)
    canvas.drawLine(x + w - i - l, y + i, x + w - i, y + i, paint)
    canvas.drawLine(x + w - i, y + i, x + w - i, y + i + l, paint)
    canvas.drawLine(x + i, y + h - i - l, x + i, y + h - i, paint)
    canvas.drawLine(x + i, y + h - i, x + i + l, y + h - i, paint)
    canvas.drawLine(x + w - i - l, y + h - i, x + w - i, y + h - i, paint)
    canvas.drawLine(x + w - i, y + h - i - l, x + w - i, y + h - i, paint)
    paint.style = Paint.Style.FILL
  }

  /** A tick ring (native) around a badge: 12 ticks, HUD style. */
  private fun hudRing(cx: Float, cy: Float, r: Float) {
    val cyan = Color.rgb(56, 225, 255)
    paint.reset()
    paint.isAntiAlias = true
    paint.style = Paint.Style.STROKE
    paint.strokeWidth = 1.5f
    paint.color = cyan
    canvas.drawCircle(cx, cy, r, paint)
    paint.strokeWidth = 2f
    for (k in 0 until 12) {
      val a = Math.toRadians((k * 30).toDouble())
      val x0 = cx + (r + 3f) * Math.cos(a).toFloat()
      val y0 = cy + (r + 3f) * Math.sin(a).toFloat()
      val x1 = cx + (r + 8f) * Math.cos(a).toFloat()
      val y1 = cy + (r + 8f) * Math.sin(a).toFloat()
      canvas.drawLine(x0, y0, x1, y1, paint)
    }
    paint.style = Paint.Style.FILL
  }

  /**
   * Futuristic HUD (30-design batch, 2026-12-09): sci-fi data panels —
   * deep-space translucent cells framed by targeting corner brackets,
   * tick-ringed badges, a data-tick scanline under the score, glowing
   * cyan statistics. Big raised type throughout. Mirrors Hud in
   * ScoreBar.tsx.
   */
  private fun drawHud(m: JSONObject): Float {
    val p = m.optJSONObject("palette") ?: return 0f
    val panel = color(p.optString("panel"), Color.rgb(11, 33, 54))
    val bgC = color(p.optString("bg"), Color.rgb(6, 18, 31))
    val muted = color(p.optString("muted"), Color.rgb(143, 184, 204))
    val ink = Color.rgb(232, 251, 255)
    val cyan = Color.rgb(56, 225, 255)
    val amber = Color.rgb(255, 179, 71)
    val team = m.optJSONObject("team")
    val teamColour = color(team?.optString("colour"), Color.RED)
    val oppColour = color(m.optString("opponentColour"), Color.RED)
    val oc = broadcast(oppColour)

    // The deep-space body.
    paint.shader = LinearGradient(0f, 532f, 0f, 708f, panel, bgC, Shader.TileMode.CLAMP)
    paint.setShadowLayer(18f, 0f, 9f, Color.argb(128, 0, 0, 0))
    canvas.drawRect(RectF(46f, 532f, 1234f, 708f), paint)
    paint.shader = null
    paint.clearShadowLayer()
    strokeRoundRect(RectF(46f, 532f, 1234f, 708f), 2f, Color.argb(72, 56, 225, 255), 1f)
    // Top row panels: badge | score | fact | fielding | badge.
    hudCell(58f, 544f, 86f, 88f)
    hudRing(101f, 588f, 33.5f)
    disc3d(101f, 588f, 31f, teamColour, team?.optString("short") ?: "", team?.optString("logo"), logoTeamBmp)
    val zone = RectF(157f, 544f, 537f, 632f)
    val ev = flipEvent(m)
    if (ev != null) {
      canvas.save()
      canvas.clipPath(Path().apply { addRect(zone, Path.Direction.CW) })
      flipWord(zone, ev)
      canvas.restore()
      strokeRoundRect(zone, 2f, Color.argb(72, 56, 225, 255), 1f)
    } else {
      hudCell(157f, 544f, 380f, 88f)
      text(12f, heavy, cyan)
      canvas.drawText(fit((team?.optString("name") ?: "").uppercase(), 340f), 173f, 574f, paint)
      val scoreText = m.optString("score").replace('-', '/')
      text(45f, heavy, ink)
      paint.setShadowLayer(9f, 0f, 2f, Color.argb(166, 56, 225, 255))
      canvas.drawText(scoreText, 173f, 612f, paint)
      paint.clearShadowLayer()
      val sw = paint.measureText(scoreText)
      text(14f, heavy, muted)
      canvas.drawText("${m.optString("overs").substringBefore(" / ")} OV", 173f + sw + 8f, 612f, paint)
      // Data ticks.
      for (k in 0 until 26) {
        fill(if (k < 17) cyan else Color.argb(56, 56, 225, 255))
        canvas.drawRect(RectF(173f + k * 9.5f, 620f, 180f + k * 9.5f, 623f), paint)
      }
    }
    // The fact panel.
    hudCell(548f, 544f, 320f, 88f)
    run {
      var label = ""
      var value = ""
      var sub: String? = null
      val bannerS = optStr(m, "banner")
      if (!m.isNull("target") && bannerS != null) {
        label = "TARGET ${m.optInt("target")}"
        value = bannerS.uppercase()
        val facts = m.optJSONArray("facts")
        if (facts != null) {
          for (i in 0 until facts.length()) {
            val fj = facts.getJSONObject(i)
            if (fj.optString("key") == "rrr") {
              sub = "RRR ${fj.optString("value")}"
              break
            }
          }
        }
      } else {
        val winF = rotFacts(m, 1)
        val f0 = if (winF != null && winF.length() > 0) winF.getJSONObject(0) else null
        if (f0 != null) {
          label = f0.optString("label").uppercase()
          value = f0.optString("value").uppercase()
        } else {
          val strip = m.optJSONArray("strip")
          val s0 = if (strip != null && strip.length() > 0) strip.getJSONObject(0).optString("text") else ""
          if (s0.isNotEmpty()) {
            label = "LIVE"
            value = s0.uppercase()
          } else {
            label = "MATCH"
            value = "${(team?.optString("short") ?: "").uppercase()} v ${m.optString("opponent").uppercase()}"
          }
        }
      }
      text(11f, heavy, cyan)
      val lf = fit(label, 170f)
      canvas.drawText(lf, 564f, 574f, paint)
      if (sub != null) {
        text(11f, heavy, amber)
        canvas.drawText(fit(sub, 110f), 564f + paint.measureText(lf) + 10f, 574f, paint)
      }
      var vs = 38f
      text(vs, heavy, ink)
      while (vs > 18f && paint.measureText(value) > 288f) {
        vs -= 1.5f
        text(vs, heavy, ink)
      }
      val vf = fit(value, 288f)
      paint.setShadowLayer(9f, 0f, 2f, Color.argb(153, 56, 225, 255))
      canvas.drawText(vf, 564f, 617f, paint)
      paint.clearShadowLayer()
    }
    hudCell(879f, 544f, 176f, 88f)
    text(15f, heavy, ink)
    canvas.drawText(fit((optStr(m, "opponentName") ?: "").uppercase(), 148f), 893f, 584f, paint)
    text(12f, heavy, muted)
    val oppScore = optStr(m, "opponentScore")
    canvas.drawText(if (oppScore != null) "$oppScore (${optStr(m, "opponentOvers") ?: ""})" else "YET TO BAT", 893f, 606f, paint)
    hudCell(1066f, 544f, 86f, 88f)
    hudRing(1109f, 588f, 33.5f)
    disc3d(1109f, 588f, 31f, oc, m.optString("opponent"), optStr(m, "opponentLogo"), logoOppBmp)
    // Bottom row panels: batters | bowler.
    hudCell(58f, 643f, 640f, 56f)
    val batters = m.optJSONArray("batters")
    for (i in 0 until (batters?.length() ?: 0)) {
      val b = batters!!.getJSONObject(i)
      val y = 668f + i * 24f
      text(16.5f, heavy, ink)
      val nm = b.optString("name").uppercase() + if (b.optBoolean("onStrike")) " *" else ""
      canvas.drawText(fit(nm, 400f), 74f, y, paint)
      text(12.5f, heavy, muted, Paint.Align.RIGHT)
      canvas.drawText("(${b.optInt("balls")})", 682f, y, paint)
      val bw = paint.measureText("(${b.optInt("balls")})")
      text(17.5f, heavy, ink, Paint.Align.RIGHT)
      canvas.drawText(b.optInt("runs").toString(), 682f - bw - 8f, y, paint)
    }
    hudCell(709f, 643f, 511f, 56f)
    text(9f, heavy, cyan)
    canvas.drawText("BOWLING", 725f, 662f, paint)
    val bowler = m.optJSONObject("bowler")
    val bn = fit((bowler?.optString("name") ?: optStr(m, "opponentName") ?: "").uppercase(), 300f)
    text(16.5f, heavy, ink)
    canvas.drawText(bn, 725f, 686f, paint)
    if (bowler != null) {
      val bw2 = paint.measureText(bn)
      text(15.5f, heavy, cyan)
      canvas.drawText(bowler.optString("figures"), 725f + bw2 + 10f, 686f, paint)
    }
    val chips = m.optJSONArray("chips")
    val nChips = chips?.length() ?: 0
    val shown = min(nChips, 6)
    var ccx = 1020f
    for (i in max(0, nChips - shown) until nChips) {
      ballDisc(chips!!.getJSONObject(i), ccx, 678f, 8.5f, i == nChips - 1, Color.argb(41, 255, 255, 255), p)
      ccx += 20f
    }
    return 532f
  }

  /** A Material card (native): white, rounded, its own elevation
   * shadow. */
  private fun materialCard(x: Float, y: Float, w: Float, h: Float) {
    fill(Color.WHITE)
    paint.setShadowLayer(6f, 0f, 3f, Color.argb(71, 0, 0, 0))
    canvas.drawRoundRect(RectF(x, y, x + w, y + h), 10f, 10f, paint)
    paint.clearShadowLayer()
  }

  /**
   * Material Design (30-design batch, 2026-12-09): Google Material —
   * a primary surface in the batting side's colour carrying elevated
   * white cards: the score huge in the primary colour, tracked grey
   * labels, the facts as their own card. Big raised type throughout.
   * Mirrors Material in ScoreBar.tsx.
   */
  private fun drawMaterial(m: JSONObject): Float {
    val p = m.optJSONObject("palette") ?: return 0f
    val muted = color(p.optString("muted"), Color.rgb(92, 98, 112))
    val ink = Color.rgb(23, 24, 28)
    val team = m.optJSONObject("team")
    val teamColour = color(team?.optString("colour"), Color.RED)
    val oppColour = color(m.optString("opponentColour"), Color.RED)
    val surface = broadcast(teamColour)
    val oc = broadcast(oppColour)

    // The primary surface.
    fill(surface)
    paint.setShadowLayer(18f, 0f, 9f, Color.argb(128, 0, 0, 0))
    canvas.drawRoundRect(RectF(46f, 532f, 1234f, 708f), 16f, 16f, paint)
    paint.clearShadowLayer()
    // Top row cards: badge | score | fact | fielding | badge.
    materialCard(58f, 544f, 86f, 88f)
    disc3d(101f, 588f, 31f, teamColour, team?.optString("short") ?: "", team?.optString("logo"), logoTeamBmp)
    val zone = RectF(157f, 544f, 537f, 632f)
    val ev = flipEvent(m)
    if (ev != null) {
      canvas.save()
      canvas.clipPath(Path().apply { addRoundRect(zone, 10f, 10f, Path.Direction.CW) })
      flipWord(zone, ev)
      canvas.restore()
    } else {
      materialCard(157f, 544f, 380f, 88f)
      text(11.5f, heavy, muted)
      canvas.drawText(fit((team?.optString("name") ?: "").uppercase(), 340f), 173f, 574f, paint)
      val scoreText = m.optString("score").replace('-', '/')
      text(46f, heavy, surface)
      paint.setShadowLayer(2f, 0f, 2f, Color.argb(46, 0, 0, 0))
      canvas.drawText(scoreText, 173f, 618f, paint)
      paint.clearShadowLayer()
      val sw = paint.measureText(scoreText)
      text(14f, heavy, muted)
      canvas.drawText("${m.optString("overs").substringBefore(" / ")} OV", 173f + sw + 8f, 618f, paint)
    }
    // The fact card.
    materialCard(548f, 544f, 320f, 88f)
    run {
      var label = ""
      var value = ""
      var sub: String? = null
      val bannerS = optStr(m, "banner")
      if (!m.isNull("target") && bannerS != null) {
        label = "TARGET ${m.optInt("target")}"
        value = bannerS.uppercase()
        val facts = m.optJSONArray("facts")
        if (facts != null) {
          for (i in 0 until facts.length()) {
            val fj = facts.getJSONObject(i)
            if (fj.optString("key") == "rrr") {
              sub = "RRR ${fj.optString("value")}"
              break
            }
          }
        }
      } else {
        val winF = rotFacts(m, 1)
        val f0 = if (winF != null && winF.length() > 0) winF.getJSONObject(0) else null
        if (f0 != null) {
          label = f0.optString("label").uppercase()
          value = f0.optString("value").uppercase()
        } else {
          val strip = m.optJSONArray("strip")
          val s0 = if (strip != null && strip.length() > 0) strip.getJSONObject(0).optString("text") else ""
          if (s0.isNotEmpty()) {
            label = "LIVE"
            value = s0.uppercase()
          } else {
            label = "MATCH"
            value = "${(team?.optString("short") ?: "").uppercase()} v ${m.optString("opponent").uppercase()}"
          }
        }
      }
      text(11f, heavy, surface)
      val lf = fit(label, 170f)
      canvas.drawText(lf, 564f, 574f, paint)
      if (sub != null) {
        text(11f, heavy, muted)
        canvas.drawText(fit(sub, 110f), 564f + paint.measureText(lf) + 10f, 574f, paint)
      }
      var vs = 38f
      text(vs, heavy, ink)
      while (vs > 18f && paint.measureText(value) > 288f) {
        vs -= 1.5f
        text(vs, heavy, ink)
      }
      val vf = fit(value, 288f)
      paint.setShadowLayer(2f, 0f, 2f, Color.argb(36, 0, 0, 0))
      canvas.drawText(vf, 564f, 617f, paint)
      paint.clearShadowLayer()
    }
    materialCard(879f, 544f, 176f, 88f)
    text(15f, heavy, ink)
    canvas.drawText(fit((optStr(m, "opponentName") ?: "").uppercase(), 148f), 893f, 584f, paint)
    text(12f, heavy, muted)
    val oppScore = optStr(m, "opponentScore")
    canvas.drawText(if (oppScore != null) "$oppScore (${optStr(m, "opponentOvers") ?: ""})" else "YET TO BAT", 893f, 606f, paint)
    materialCard(1066f, 544f, 86f, 88f)
    disc3d(1109f, 588f, 31f, oc, m.optString("opponent"), optStr(m, "opponentLogo"), logoOppBmp)
    // Bottom row cards: batters | bowler.
    materialCard(58f, 643f, 640f, 56f)
    val batters = m.optJSONArray("batters")
    for (i in 0 until (batters?.length() ?: 0)) {
      val b = batters!!.getJSONObject(i)
      val y = 668f + i * 24f
      text(16.5f, heavy, ink)
      val nm = b.optString("name").uppercase() + if (b.optBoolean("onStrike")) " *" else ""
      canvas.drawText(fit(nm, 400f), 74f, y, paint)
      text(12.5f, heavy, muted, Paint.Align.RIGHT)
      canvas.drawText("(${b.optInt("balls")})", 682f, y, paint)
      val bw = paint.measureText("(${b.optInt("balls")})")
      text(17.5f, heavy, ink, Paint.Align.RIGHT)
      canvas.drawText(b.optInt("runs").toString(), 682f - bw - 8f, y, paint)
    }
    materialCard(709f, 643f, 511f, 56f)
    text(9.5f, heavy, surface)
    canvas.drawText("BOWLING", 725f, 662f, paint)
    val bowler = m.optJSONObject("bowler")
    val bn = fit((bowler?.optString("name") ?: optStr(m, "opponentName") ?: "").uppercase(), 300f)
    text(16.5f, heavy, ink)
    canvas.drawText(bn, 725f, 686f, paint)
    if (bowler != null) {
      val bw2 = paint.measureText(bn)
      text(15.5f, heavy, surface)
      canvas.drawText(bowler.optString("figures"), 725f + bw2 + 10f, 686f, paint)
    }
    val chips = m.optJSONArray("chips")
    val nChips = chips?.length() ?: 0
    val shown = min(nChips, 6)
    var ccx = 1020f
    for (i in max(0, nChips - shown) until nChips) {
      ballDisc(chips!!.getJSONObject(i), ccx, 678f, 8.5f, i == nChips - 1, Color.argb(41, 0, 0, 0), p)
      ccx += 20f
    }
    return 532f
  }

  /** A deco panel (native): dark glass in a double gold frame. */
  private fun decoCell(x: Float, y: Float, w: Float, h: Float, panel: Int) {
    fill(panel)
    paint.setShadowLayer(7f, 0f, 4f, Color.argb(128, 0, 0, 0))
    canvas.drawRect(RectF(x, y, x + w, y + h), paint)
    paint.clearShadowLayer()
    strokeRoundRect(RectF(x, y, x + w, y + h), 0f, Color.rgb(212, 175, 55), 1.5f)
    strokeRoundRect(RectF(x + 3f, y + 3f, x + w - 3f, y + h - 3f), 0f, Color.argb(108, 212, 175, 55), 1f)
  }

  /** The deco sunburst fan (native): gold rays from a diamond. */
  private fun decoFan(cx: Float, baseY: Float, up: Boolean) {
    val gold = Color.rgb(212, 175, 55)
    fill(gold)
    paint.style = Paint.Style.STROKE
    paint.strokeWidth = 1.6f
    paint.color = gold
    val dir = if (up) -1f else 1f
    val ends = arrayOf(
      floatArrayOf(cx - 21f, baseY + dir * 13f),
      floatArrayOf(cx - 12f, baseY + dir * 16f),
      floatArrayOf(cx, baseY + dir * 18f),
      floatArrayOf(cx + 12f, baseY + dir * 16f),
      floatArrayOf(cx + 21f, baseY + dir * 13f),
    )
    for (e in ends) canvas.drawLine(cx, baseY, e[0], e[1], paint)
    paint.style = Paint.Style.FILL
    val dy = baseY + dir * 6f
    val dPath = Path()
    dPath.moveTo(cx, dy - 3.5f)
    dPath.lineTo(cx + 3.5f, dy)
    dPath.lineTo(cx, dy + 3.5f)
    dPath.lineTo(cx - 3.5f, dy)
    dPath.close()
    canvas.drawPath(dPath, paint)
  }

  /**
   * Art Deco (30-design batch, 2026-12-09): gold geometric framing
   * on near-black green — double gold rules, sunburst fans at the
   * centre, double-framed symmetrical panels, champagne type with
   * wide tracking. Big raised type throughout. Mirrors ArtDeco in
   * ScoreBar.tsx.
   */
  private fun drawArtDeco(m: JSONObject): Float {
    val p = m.optJSONObject("palette") ?: return 0f
    val bg = color(p.optString("bg"), Color.rgb(12, 18, 16))
    val panel = color(p.optString("panel"), Color.rgb(22, 33, 28))
    val muted = color(p.optString("muted"), Color.rgb(184, 168, 136))
    val champagne = Color.rgb(245, 233, 200)
    val gold = Color.rgb(212, 175, 55)
    val team = m.optJSONObject("team")
    val teamColour = color(team?.optString("colour"), Color.RED)
    val oppColour = color(m.optString("opponentColour"), Color.RED)
    val oc = broadcast(oppColour)

    // The near-black green body.
    fill(bg)
    paint.shader = LinearGradient(0f, 532f, 0f, 708f, panel, bg, Shader.TileMode.CLAMP)
    paint.setShadowLayer(18f, 0f, 9f, Color.argb(128, 0, 0, 0))
    canvas.drawRect(RectF(46f, 532f, 1234f, 708f), paint)
    paint.clearShadowLayer()
    paint.shader = null
    // Double gold rules + fans.
    fill(gold)
    canvas.drawRect(RectF(46f, 532f, 1234f, 534f), paint)
    canvas.drawRect(RectF(46f, 706f, 1234f, 708f), paint)
    fill(Color.argb(140, 212, 175, 55))
    canvas.drawRect(RectF(46f, 536f, 1234f, 537f), paint)
    canvas.drawRect(RectF(46f, 703f, 1234f, 704f), paint)
    decoFan(640f, 532f, true)
    decoFan(640f, 708f, false)
    // Top row panels: badge | score | fact | fielding | badge.
    decoCell(58f, 544f, 86f, 88f, panel)
    disc3d(101f, 588f, 31f, teamColour, team?.optString("short") ?: "", team?.optString("logo"), logoTeamBmp)
    strokeRoundRect(RectF(101f - 36.5f, 588f - 36.5f, 101f + 36.5f, 588f + 36.5f), 36.5f, gold, 2f)
    strokeRoundRect(RectF(101f - 33f, 588f - 33f, 101f + 33f, 588f + 33f), 33f, Color.argb(128, 212, 175, 55), 1f)
    val zone = RectF(157f, 544f, 537f, 632f)
    val ev = flipEvent(m)
    if (ev != null) {
      canvas.save()
      canvas.clipRect(zone)
      flipWord(zone, ev)
      canvas.restore()
      strokeRoundRect(zone, 0f, gold, 1.5f)
    } else {
      decoCell(157f, 544f, 380f, 88f, panel)
      text(12f, heavy, gold)
      paint.letterSpacing = 0.25f
      canvas.drawText(fit((team?.optString("name") ?: "").uppercase(), 340f), 173f, 574f, paint)
      paint.letterSpacing = 0f
      val scoreText = m.optString("score").replace('-', '/')
      text(45f, heavy, champagne)
      paint.setShadowLayer(5f, 0f, 2f, Color.argb(115, 212, 175, 55))
      canvas.drawText(scoreText, 173f, 617f, paint)
      paint.clearShadowLayer()
      val sw = paint.measureText(scoreText)
      text(14f, heavy, muted)
      canvas.drawText("${m.optString("overs").substringBefore(" / ")} OV", 173f + sw + 8f, 617f, paint)
    }
    // The fact panel.
    decoCell(548f, 544f, 320f, 88f, panel)
    run {
      var label = ""
      var value = ""
      var sub: String? = null
      val bannerS = optStr(m, "banner")
      if (!m.isNull("target") && bannerS != null) {
        label = "TARGET ${m.optInt("target")}"
        value = bannerS.uppercase()
        val facts = m.optJSONArray("facts")
        if (facts != null) {
          for (i in 0 until facts.length()) {
            val fj = facts.getJSONObject(i)
            if (fj.optString("key") == "rrr") {
              sub = "RRR ${fj.optString("value")}"
              break
            }
          }
        }
      } else {
        val winF = rotFacts(m, 1)
        val f0 = if (winF != null && winF.length() > 0) winF.getJSONObject(0) else null
        if (f0 != null) {
          label = f0.optString("label").uppercase()
          value = f0.optString("value").uppercase()
        } else {
          val strip = m.optJSONArray("strip")
          val s0 = if (strip != null && strip.length() > 0) strip.getJSONObject(0).optString("text") else ""
          if (s0.isNotEmpty()) {
            label = "LIVE"
            value = s0.uppercase()
          } else {
            label = "MATCH"
            value = "${(team?.optString("short") ?: "").uppercase()} v ${m.optString("opponent").uppercase()}"
          }
        }
      }
      text(11f, heavy, gold)
      val lf = fit(label, 170f)
      canvas.drawText(lf, 564f, 574f, paint)
      if (sub != null) {
        text(11f, heavy, champagne)
        canvas.drawText(fit(sub, 110f), 564f + paint.measureText(lf) + 10f, 574f, paint)
      }
      var vs = 38f
      text(vs, heavy, champagne)
      while (vs > 18f && paint.measureText(value) > 288f) {
        vs -= 1.5f
        text(vs, heavy, champagne)
      }
      val vf = fit(value, 288f)
      paint.setShadowLayer(5f, 0f, 2f, Color.argb(115, 212, 175, 55))
      canvas.drawText(vf, 564f, 617f, paint)
      paint.clearShadowLayer()
    }
    decoCell(879f, 544f, 176f, 88f, panel)
    text(15f, heavy, champagne)
    canvas.drawText(fit((optStr(m, "opponentName") ?: "").uppercase(), 148f), 893f, 584f, paint)
    text(12f, heavy, muted)
    val oppScore = optStr(m, "opponentScore")
    canvas.drawText(if (oppScore != null) "$oppScore (${optStr(m, "opponentOvers") ?: ""})" else "YET TO BAT", 893f, 606f, paint)
    decoCell(1066f, 544f, 86f, 88f, panel)
    disc3d(1109f, 588f, 31f, oc, m.optString("opponent"), optStr(m, "opponentLogo"), logoOppBmp)
    strokeRoundRect(RectF(1109f - 36.5f, 588f - 36.5f, 1109f + 36.5f, 588f + 36.5f), 36.5f, gold, 2f)
    strokeRoundRect(RectF(1109f - 33f, 588f - 33f, 1109f + 33f, 588f + 33f), 33f, Color.argb(128, 212, 175, 55), 1f)
    // Bottom row panels: batters | bowler.
    decoCell(58f, 643f, 640f, 56f, panel)
    val batters = m.optJSONArray("batters")
    for (i in 0 until (batters?.length() ?: 0)) {
      val b = batters!!.getJSONObject(i)
      val y = 668f + i * 24f
      text(16.5f, heavy, champagne)
      val nm = b.optString("name").uppercase() + if (b.optBoolean("onStrike")) " ◆" else ""
      canvas.drawText(fit(nm, 400f), 74f, y, paint)
      text(12.5f, heavy, muted, Paint.Align.RIGHT)
      canvas.drawText("(${b.optInt("balls")})", 682f, y, paint)
      val bw = paint.measureText("(${b.optInt("balls")})")
      text(17.5f, heavy, champagne, Paint.Align.RIGHT)
      canvas.drawText(b.optInt("runs").toString(), 682f - bw - 8f, y, paint)
    }
    decoCell(709f, 643f, 511f, 56f, panel)
    text(9f, heavy, gold)
    canvas.drawText("BOWLING", 725f, 662f, paint)
    val bowler = m.optJSONObject("bowler")
    val bn = fit((bowler?.optString("name") ?: optStr(m, "opponentName") ?: "").uppercase(), 300f)
    text(16.5f, heavy, champagne)
    canvas.drawText(bn, 725f, 686f, paint)
    if (bowler != null) {
      val bw2 = paint.measureText(bn)
      text(15.5f, heavy, gold)
      canvas.drawText(bowler.optString("figures"), 725f + bw2 + 10f, 686f, paint)
    }
    val chips = m.optJSONArray("chips")
    val nChips = chips?.length() ?: 0
    val shown = min(nChips, 6)
    var ccx = 1020f
    for (i in max(0, nChips - shown) until nChips) {
      ballDisc(chips!!.getJSONObject(i), ccx, 678f, 8.5f, i == nChips - 1, Color.argb(41, 0, 0, 0), p)
      ccx += 20f
    }
    return 532f
  }

  /** A vaporwave panel (native): dusk glass framed in neon. */
  private fun vaporCell(x: Float, y: Float, w: Float, h: Float, edge: Int) {
    fill(Color.argb(224, 43, 16, 85))
    paint.setShadowLayer(7f, 0f, 3f, Color.argb(140, 0, 0, 0))
    canvas.drawRoundRect(RectF(x, y, x + w, y + h), 12f, 12f, paint)
    paint.clearShadowLayer()
    strokeRoundRect(RectF(x, y, x + w, y + h), 12f, edge, 1.5f)
  }

  /**
   * Vaporwave (30-design batch, 2026-12-09): a dusk-indigo body
   * under a sunset strip (pink, amber, cyan), panels framed in neon
   * pink and cyan, chrome-white type with a cyan glow. Big raised
   * type throughout. Mirrors Vaporwave in ScoreBar.tsx.
   */
  private fun drawVaporwave(m: JSONObject): Float {
    val p = m.optJSONObject("palette") ?: return 0f
    val bg = color(p.optString("bg"), Color.rgb(27, 16, 53))
    val panel = color(p.optString("panel"), Color.rgb(43, 16, 85))
    val muted = color(p.optString("muted"), Color.rgb(196, 181, 253))
    val pink = Color.rgb(255, 113, 206)
    val cyan = Color.rgb(1, 205, 254)
    val amber = Color.rgb(255, 184, 107)
    val white = Color.WHITE
    val team = m.optJSONObject("team")
    val teamColour = color(team?.optString("colour"), Color.RED)
    val oppColour = color(m.optString("opponentColour"), Color.RED)
    val oc = broadcast(oppColour)

    // The dusk body.
    gradRoundRect(RectF(46f, 532f, 1234f, 708f), 14f, panel, bg, shade(bg, -0.04f))
    // The sunset strip across the top.
    paint.shader = LinearGradient(46f, 0f, 1234f, 0f, intArrayOf(pink, amber, cyan), null, Shader.TileMode.CLAMP)
    canvas.drawRect(RectF(46f, 532f, 1234f, 536f), paint)
    paint.shader = null
    // Top row panels: badge | score | fact | fielding | badge.
    vaporCell(58f, 544f, 86f, 88f, pink)
    disc3d(101f, 588f, 31f, teamColour, team?.optString("short") ?: "", team?.optString("logo"), logoTeamBmp)
    val zone = RectF(157f, 544f, 537f, 632f)
    val ev = flipEvent(m)
    if (ev != null) {
      canvas.save()
      canvas.clipPath(Path().apply { addRoundRect(zone, 12f, 12f, Path.Direction.CW) })
      flipWord(zone, ev)
      canvas.restore()
      strokeRoundRect(zone, 12f, pink, 1.5f)
    } else {
      vaporCell(157f, 544f, 380f, 88f, pink)
      text(12f, heavy, pink)
      canvas.drawText(fit((team?.optString("name") ?: "").uppercase(), 340f), 173f, 574f, paint)
      val scoreText = m.optString("score").replace('-', '/')
      text(45f, heavy, white)
      paint.setShadowLayer(7f, 0f, 2f, Color.argb(191, 1, 205, 254))
      canvas.drawText(scoreText, 173f, 617f, paint)
      paint.clearShadowLayer()
      val sw = paint.measureText(scoreText)
      text(14f, heavy, muted)
      canvas.drawText("${m.optString("overs").substringBefore(" / ")} OV", 173f + sw + 8f, 617f, paint)
    }
    // The fact panel.
    vaporCell(548f, 544f, 320f, 88f, cyan)
    run {
      var label = ""
      var value = ""
      var sub: String? = null
      val bannerS = optStr(m, "banner")
      if (!m.isNull("target") && bannerS != null) {
        label = "TARGET ${m.optInt("target")}"
        value = bannerS.uppercase()
        val facts = m.optJSONArray("facts")
        if (facts != null) {
          for (i in 0 until facts.length()) {
            val fj = facts.getJSONObject(i)
            if (fj.optString("key") == "rrr") {
              sub = "RRR ${fj.optString("value")}"
              break
            }
          }
        }
      } else {
        val winF = rotFacts(m, 1)
        val f0 = if (winF != null && winF.length() > 0) winF.getJSONObject(0) else null
        if (f0 != null) {
          label = f0.optString("label").uppercase()
          value = f0.optString("value").uppercase()
        } else {
          val strip = m.optJSONArray("strip")
          val s0 = if (strip != null && strip.length() > 0) strip.getJSONObject(0).optString("text") else ""
          if (s0.isNotEmpty()) {
            label = "LIVE"
            value = s0.uppercase()
          } else {
            label = "MATCH"
            value = "${(team?.optString("short") ?: "").uppercase()} v ${m.optString("opponent").uppercase()}"
          }
        }
      }
      text(11f, heavy, cyan)
      val lf = fit(label, 170f)
      canvas.drawText(lf, 564f, 574f, paint)
      if (sub != null) {
        text(11f, heavy, amber)
        canvas.drawText(fit(sub, 110f), 564f + paint.measureText(lf) + 10f, 574f, paint)
      }
      var vs = 38f
      text(vs, heavy, white)
      while (vs > 18f && paint.measureText(value) > 288f) {
        vs -= 1.5f
        text(vs, heavy, white)
      }
      val vf = fit(value, 288f)
      paint.setShadowLayer(6f, 0f, 2f, Color.argb(153, 255, 113, 206))
      canvas.drawText(vf, 564f, 617f, paint)
      paint.clearShadowLayer()
    }
    vaporCell(879f, 544f, 176f, 88f, pink)
    text(15f, heavy, white)
    canvas.drawText(fit((optStr(m, "opponentName") ?: "").uppercase(), 148f), 893f, 584f, paint)
    text(12f, heavy, muted)
    val oppScore = optStr(m, "opponentScore")
    canvas.drawText(if (oppScore != null) "$oppScore (${optStr(m, "opponentOvers") ?: ""})" else "YET TO BAT", 893f, 606f, paint)
    vaporCell(1066f, 544f, 86f, 88f, cyan)
    disc3d(1109f, 588f, 31f, oc, m.optString("opponent"), optStr(m, "opponentLogo"), logoOppBmp)
    // Bottom row panels: batters | bowler.
    vaporCell(58f, 643f, 640f, 56f, pink)
    val batters = m.optJSONArray("batters")
    for (i in 0 until (batters?.length() ?: 0)) {
      val b = batters!!.getJSONObject(i)
      val y = 668f + i * 24f
      text(16.5f, heavy, white)
      val nm = b.optString("name").uppercase() + if (b.optBoolean("onStrike")) " *" else ""
      canvas.drawText(fit(nm, 400f), 74f, y, paint)
      text(12.5f, heavy, muted, Paint.Align.RIGHT)
      canvas.drawText("(${b.optInt("balls")})", 682f, y, paint)
      val bw = paint.measureText("(${b.optInt("balls")})")
      text(17.5f, heavy, white, Paint.Align.RIGHT)
      canvas.drawText(b.optInt("runs").toString(), 682f - bw - 8f, y, paint)
    }
    vaporCell(709f, 643f, 511f, 56f, cyan)
    text(9f, heavy, cyan)
    canvas.drawText("BOWLING", 725f, 662f, paint)
    val bowler = m.optJSONObject("bowler")
    val bn = fit((bowler?.optString("name") ?: optStr(m, "opponentName") ?: "").uppercase(), 300f)
    text(16.5f, heavy, white)
    canvas.drawText(bn, 725f, 686f, paint)
    if (bowler != null) {
      val bw2 = paint.measureText(bn)
      text(15.5f, heavy, pink)
      canvas.drawText(bowler.optString("figures"), 725f + bw2 + 10f, 686f, paint)
    }
    val chips = m.optJSONArray("chips")
    val nChips = chips?.length() ?: 0
    val shown = min(nChips, 6)
    var ccx = 1020f
    for (i in max(0, nChips - shown) until nChips) {
      ballDisc(chips!!.getJSONObject(i), ccx, 678f, 8.5f, i == nChips - 1, Color.argb(41, 0, 0, 0), p)
      ccx += 20f
    }
    return 532f
  }

  /** A synthwave panel (native): deep violet glass, magenta edge. */
  private fun synthCell(x: Float, y: Float, w: Float, h: Float) {
    fill(Color.argb(235, 27, 11, 56))
    paint.setShadowLayer(7f, 0f, 4f, Color.argb(140, 0, 0, 0))
    canvas.drawRoundRect(RectF(x, y, x + w, y + h), 10f, 10f, paint)
    paint.clearShadowLayer()
    strokeRoundRect(RectF(x, y, x + w, y + h), 10f, Color.argb(140, 255, 41, 117), 1f)
  }

  /** The slatted outrun sun (native), clipped to its disc. */
  private fun synthSun(cx: Float, cy: Float, r: Float, panel: Int) {
    canvas.save()
    val clip = Path()
    clip.addCircle(cx, cy, r, Path.Direction.CW)
    canvas.clipPath(clip)
    fill(Color.WHITE)
    paint.shader = LinearGradient(cx, cy - r, cx, cy + r, Color.rgb(255, 211, 25), Color.rgb(255, 41, 117), Shader.TileMode.CLAMP)
    canvas.drawCircle(cx, cy, r, paint)
    paint.shader = null
    fill(panel)
    val fr = floatArrayOf(0.52f, 0.66f, 0.82f)
    for (i in fr.indices) {
      val sy = cy + (fr[i] - 0.5f) * 2f * r
      canvas.drawRect(RectF(cx - r, sy, cx + r, sy + 2.5f + i), paint)
    }
    canvas.restore()
  }

  /** The perspective grid floor (native) along the body's bottom. */
  private fun synthGrid() {
    fill(Color.argb(102, 255, 41, 117))
    paint.style = Paint.Style.STROKE
    paint.strokeWidth = 0.8f
    paint.color = Color.argb(102, 255, 41, 117)
    for (yy in floatArrayOf(700f, 703.5f, 706.5f)) canvas.drawLine(52f, yy, 1228f, yy, paint)
    val tops = floatArrayOf(420f, 520f, 600f, 672f, 740f, 830f)
    val bots = floatArrayOf(140f, 330f, 520f, 700f, 900f, 1090f)
    for (i in tops.indices) canvas.drawLine(bots[i], 708f, tops[i], 695f, paint)
    paint.style = Paint.Style.FILL
  }

  /**
   * Synthwave (30-design batch, 2026-12-09): outrun chrome — a
   * near-black violet body with a perspective grid floor, italic
   * chrome type with a magenta misregistration shadow, and a slatted
   * sun disc glowing in the score panel. Big raised type throughout.
   * Mirrors Synthwave in ScoreBar.tsx.
   */
  private fun drawSynthwave(m: JSONObject): Float {
    val p = m.optJSONObject("palette") ?: return 0f
    val bg = color(p.optString("bg"), Color.rgb(13, 2, 33))
    val panel = color(p.optString("panel"), Color.rgb(27, 11, 56))
    val muted = color(p.optString("muted"), Color.rgb(184, 169, 232))
    val magenta = Color.rgb(255, 41, 117)
    val yellow = Color.rgb(255, 211, 25)
    val white = Color.WHITE
    val team = m.optJSONObject("team")
    val teamColour = color(team?.optString("colour"), Color.RED)
    val oppColour = color(m.optString("opponentColour"), Color.RED)
    val oc = broadcast(oppColour)

    // The near-black violet body.
    gradRoundRect(RectF(46f, 532f, 1234f, 708f), 12f, panel, bg, shade(bg, -0.04f))
    synthGrid()
    // Top row panels: badge | score | fact | fielding | badge.
    synthCell(58f, 544f, 86f, 88f)
    disc3d(101f, 588f, 31f, teamColour, team?.optString("short") ?: "", team?.optString("logo"), logoTeamBmp)
    val zone = RectF(157f, 544f, 537f, 632f)
    val ev = flipEvent(m)
    if (ev != null) {
      canvas.save()
      canvas.clipPath(Path().apply { addRoundRect(zone, 10f, 10f, Path.Direction.CW) })
      flipWord(zone, ev)
      canvas.restore()
      strokeRoundRect(zone, 10f, Color.argb(140, 255, 41, 117), 1f)
    } else {
      synthCell(157f, 544f, 380f, 88f)
      synthSun(493f, 588f, 28f, panel)
      text(12f, heavy, magenta)
      canvas.drawText(fit((team?.optString("name") ?: "").uppercase(), 300f), 173f, 574f, paint)
      val scoreText = m.optString("score").replace('-', '/')
      text(45f, heavy, magenta)
      canvas.drawText(scoreText, 175.5f, 619.5f, paint)
      text(45f, heavy, white)
      canvas.drawText(scoreText, 173f, 617f, paint)
      val sw = paint.measureText(scoreText)
      text(14f, heavy, muted)
      canvas.drawText("${m.optString("overs").substringBefore(" / ")} OV", 173f + sw + 8f, 617f, paint)
    }
    // The fact panel.
    synthCell(548f, 544f, 320f, 88f)
    run {
      var label = ""
      var value = ""
      var sub: String? = null
      val bannerS = optStr(m, "banner")
      if (!m.isNull("target") && bannerS != null) {
        label = "TARGET ${m.optInt("target")}"
        value = bannerS.uppercase()
        val facts = m.optJSONArray("facts")
        if (facts != null) {
          for (i in 0 until facts.length()) {
            val fj = facts.getJSONObject(i)
            if (fj.optString("key") == "rrr") {
              sub = "RRR ${fj.optString("value")}"
              break
            }
          }
        }
      } else {
        val winF = rotFacts(m, 1)
        val f0 = if (winF != null && winF.length() > 0) winF.getJSONObject(0) else null
        if (f0 != null) {
          label = f0.optString("label").uppercase()
          value = f0.optString("value").uppercase()
        } else {
          val strip = m.optJSONArray("strip")
          val s0 = if (strip != null && strip.length() > 0) strip.getJSONObject(0).optString("text") else ""
          if (s0.isNotEmpty()) {
            label = "LIVE"
            value = s0.uppercase()
          } else {
            label = "MATCH"
            value = "${(team?.optString("short") ?: "").uppercase()} v ${m.optString("opponent").uppercase()}"
          }
        }
      }
      text(11f, heavy, yellow)
      val lf = fit(label, 170f)
      canvas.drawText(lf, 564f, 574f, paint)
      if (sub != null) {
        text(11f, heavy, magenta)
        canvas.drawText(fit(sub, 110f), 564f + paint.measureText(lf) + 10f, 574f, paint)
      }
      var vs = 38f
      text(vs, heavy, white)
      while (vs > 18f && paint.measureText(value) > 288f) {
        vs -= 1.5f
        text(vs, heavy, white)
      }
      val vf = fit(value, 288f)
      text(vs, heavy, magenta)
      canvas.drawText(vf, 566f, 619f, paint)
      text(vs, heavy, white)
      canvas.drawText(vf, 564f, 617f, paint)
    }
    synthCell(879f, 544f, 176f, 88f)
    text(15f, heavy, white)
    canvas.drawText(fit((optStr(m, "opponentName") ?: "").uppercase(), 148f), 893f, 584f, paint)
    text(12f, heavy, muted)
    val oppScore = optStr(m, "opponentScore")
    canvas.drawText(if (oppScore != null) "$oppScore (${optStr(m, "opponentOvers") ?: ""})" else "YET TO BAT", 893f, 606f, paint)
    synthCell(1066f, 544f, 86f, 88f)
    disc3d(1109f, 588f, 31f, oc, m.optString("opponent"), optStr(m, "opponentLogo"), logoOppBmp)
    // Bottom row panels: batters | bowler.
    synthCell(58f, 643f, 640f, 56f)
    val batters = m.optJSONArray("batters")
    for (i in 0 until (batters?.length() ?: 0)) {
      val b = batters!!.getJSONObject(i)
      val y = 668f + i * 24f
      text(16.5f, heavy, white)
      val nm = b.optString("name").uppercase() + if (b.optBoolean("onStrike")) " *" else ""
      canvas.drawText(fit(nm, 400f), 74f, y, paint)
      text(12.5f, heavy, muted, Paint.Align.RIGHT)
      canvas.drawText("(${b.optInt("balls")})", 682f, y, paint)
      val bw = paint.measureText("(${b.optInt("balls")})")
      text(17.5f, heavy, white, Paint.Align.RIGHT)
      canvas.drawText(b.optInt("runs").toString(), 682f - bw - 8f, y, paint)
    }
    synthCell(709f, 643f, 511f, 56f)
    text(9f, heavy, yellow)
    canvas.drawText("BOWLING", 725f, 662f, paint)
    val bowler = m.optJSONObject("bowler")
    val bn = fit((bowler?.optString("name") ?: optStr(m, "opponentName") ?: "").uppercase(), 300f)
    text(16.5f, heavy, white)
    canvas.drawText(bn, 725f, 686f, paint)
    if (bowler != null) {
      val bw2 = paint.measureText(bn)
      text(15.5f, heavy, magenta)
      canvas.drawText(bowler.optString("figures"), 725f + bw2 + 10f, 686f, paint)
    }
    val chips = m.optJSONArray("chips")
    val nChips = chips?.length() ?: 0
    val shown = min(nChips, 6)
    var ccx = 1020f
    for (i in max(0, nChips - shown) until nChips) {
      ballDisc(chips!!.getJSONObject(i), ccx, 678f, 8.5f, i == nChips - 1, Color.argb(41, 0, 0, 0), p)
      ccx += 20f
    }
    return 532f
  }

  /** A neobrutalist block (native): a candy fill in a thick black
   * border with a hard offset shadow. */
  private fun neoBlock(x: Float, y: Float, w: Float, h: Float, fillColour: Int) {
    fill(Color.rgb(17, 17, 17))
    canvas.drawRect(RectF(x + 4f, y + 4f, x + w + 4f, y + h + 4f), paint)
    fill(fillColour)
    canvas.drawRect(RectF(x, y, x + w, y + h), paint)
    strokeRoundRect(RectF(x, y, x + w, y + h), 0f, Color.rgb(17, 17, 17), 2.5f)
  }

  /**
   * Neobrutalism (30-design batch, 2026-12-09): cream paper, thick
   * black borders, hard offset shadows with no blur, and clashing
   * candy blocks — yellow score, cyan fact, pink bowler — with
   * chunky black type. Big raised type throughout. Mirrors Neobrutal
   * in ScoreBar.tsx.
   */
  private fun drawNeobrutal(m: JSONObject): Float {
    val p = m.optJSONObject("palette") ?: return 0f
    val cream = color(p.optString("bg"), Color.rgb(255, 246, 233))
    val muted = color(p.optString("muted"), Color.rgb(74, 74, 68))
    val black = Color.rgb(17, 17, 17)
    val yellow = Color.rgb(255, 220, 88)
    val cyan = Color.rgb(127, 219, 255)
    val pink = Color.rgb(255, 144, 232)
    val mint = Color.rgb(177, 241, 204)
    val team = m.optJSONObject("team")
    val teamColour = color(team?.optString("colour"), Color.RED)
    val oppColour = color(m.optString("opponentColour"), Color.RED)
    val tc = broadcast(teamColour)
    val oc = broadcast(oppColour)

    // The cream body with its thick black border.
    fill(black)
    paint.setShadowLayer(16f, 0f, 8f, Color.argb(110, 0, 0, 0))
    canvas.drawRect(RectF(50f, 536f, 1238f, 712f), paint)
    paint.clearShadowLayer()
    fill(cream)
    canvas.drawRect(RectF(46f, 532f, 1234f, 708f), paint)
    strokeRoundRect(RectF(46f, 532f, 1234f, 708f), 0f, black, 3f)
    // Top row blocks: badge | score | fact | fielding | badge.
    neoBlock(58f, 544f, 86f, 88f, tc)
    disc3d(101f, 588f, 31f, teamColour, team?.optString("short") ?: "", team?.optString("logo"), logoTeamBmp)
    val zone = RectF(157f, 544f, 537f, 632f)
    val ev = flipEvent(m)
    if (ev != null) {
      canvas.save()
      canvas.clipRect(zone)
      flipWord(zone, ev)
      canvas.restore()
      strokeRoundRect(zone, 0f, black, 2.5f)
    } else {
      neoBlock(157f, 544f, 380f, 88f, yellow)
      text(12f, heavy, black)
      canvas.drawText(fit((team?.optString("name") ?: "").uppercase(), 340f), 172f, 574f, paint)
      val scoreText = m.optString("score").replace('-', '/')
      text(47f, heavy, black)
      canvas.drawText(scoreText, 172f, 618f, paint)
      val sw = paint.measureText(scoreText)
      text(14f, heavy, muted)
      canvas.drawText("${m.optString("overs").substringBefore(" / ")} OV", 172f + sw + 8f, 618f, paint)
    }
    // The fact block.
    neoBlock(548f, 544f, 320f, 88f, cyan)
    run {
      var label = ""
      var value = ""
      var sub: String? = null
      val bannerS = optStr(m, "banner")
      if (!m.isNull("target") && bannerS != null) {
        label = "TARGET ${m.optInt("target")}"
        value = bannerS.uppercase()
        val facts = m.optJSONArray("facts")
        if (facts != null) {
          for (i in 0 until facts.length()) {
            val fj = facts.getJSONObject(i)
            if (fj.optString("key") == "rrr") {
              sub = "RRR ${fj.optString("value")}"
              break
            }
          }
        }
      } else {
        val winF = rotFacts(m, 1)
        val f0 = if (winF != null && winF.length() > 0) winF.getJSONObject(0) else null
        if (f0 != null) {
          label = f0.optString("label").uppercase()
          value = f0.optString("value").uppercase()
        } else {
          val strip = m.optJSONArray("strip")
          val s0 = if (strip != null && strip.length() > 0) strip.getJSONObject(0).optString("text") else ""
          if (s0.isNotEmpty()) {
            label = "LIVE"
            value = s0.uppercase()
          } else {
            label = "MATCH"
            value = "${(team?.optString("short") ?: "").uppercase()} v ${m.optString("opponent").uppercase()}"
          }
        }
      }
      text(11f, heavy, black)
      val lf = fit(label, 170f)
      canvas.drawText(lf, 563f, 574f, paint)
      if (sub != null) {
        text(11f, heavy, muted)
        canvas.drawText(fit(sub, 110f), 563f + paint.measureText(lf) + 10f, 574f, paint)
      }
      var vs = 38f
      text(vs, heavy, black)
      while (vs > 18f && paint.measureText(value) > 288f) {
        vs -= 1.5f
        text(vs, heavy, black)
      }
      canvas.drawText(fit(value, 288f), 563f, 617f, paint)
    }
    neoBlock(879f, 544f, 176f, 88f, mint)
    text(15f, heavy, black)
    canvas.drawText(fit((optStr(m, "opponentName") ?: "").uppercase(), 148f), 892f, 584f, paint)
    text(12f, heavy, muted)
    val oppScore = optStr(m, "opponentScore")
    canvas.drawText(if (oppScore != null) "$oppScore (${optStr(m, "opponentOvers") ?: ""})" else "YET TO BAT", 892f, 606f, paint)
    neoBlock(1066f, 544f, 86f, 88f, oc)
    disc3d(1109f, 588f, 31f, oc, m.optString("opponent"), optStr(m, "opponentLogo"), logoOppBmp)
    // Bottom row blocks: batters | bowler.
    neoBlock(58f, 643f, 640f, 56f, Color.WHITE)
    val batters = m.optJSONArray("batters")
    for (i in 0 until (batters?.length() ?: 0)) {
      val b = batters!!.getJSONObject(i)
      val y = 668f + i * 24f
      text(16.5f, heavy, black)
      val nm = b.optString("name").uppercase() + if (b.optBoolean("onStrike")) " *" else ""
      canvas.drawText(fit(nm, 400f), 72f, y, paint)
      text(12.5f, heavy, muted, Paint.Align.RIGHT)
      canvas.drawText("(${b.optInt("balls")})", 684f, y, paint)
      val bw = paint.measureText("(${b.optInt("balls")})")
      text(17.5f, heavy, black, Paint.Align.RIGHT)
      canvas.drawText(b.optInt("runs").toString(), 684f - bw - 8f, y, paint)
    }
    neoBlock(709f, 643f, 511f, 56f, pink)
    text(9f, heavy, black)
    canvas.drawText("BOWLING", 723f, 662f, paint)
    val bowler = m.optJSONObject("bowler")
    val bn = fit((bowler?.optString("name") ?: optStr(m, "opponentName") ?: "").uppercase(), 300f)
    text(16.5f, heavy, black)
    canvas.drawText(bn, 723f, 686f, paint)
    if (bowler != null) {
      val bw2 = paint.measureText(bn)
      text(15.5f, heavy, black)
      canvas.drawText(bowler.optString("figures"), 723f + bw2 + 10f, 686f, paint)
    }
    val chips = m.optJSONArray("chips")
    val nChips = chips?.length() ?: 0
    val shown = min(nChips, 6)
    var ccx = 1020f
    for (i in max(0, nChips - shown) until nChips) {
      ballDisc(chips!!.getJSONObject(i), ccx, 678f, 8.5f, i == nChips - 1, Color.argb(41, 0, 0, 0), p)
      ccx += 20f
    }
    return 532f
  }

  /** A glass-neon panel (native): barely-there glass, neon outline. */
  private fun glassNeonCell(x: Float, y: Float, w: Float, h: Float, edge: Int) {
    fill(Color.argb(18, 255, 255, 255))
    canvas.drawRoundRect(RectF(x, y, x + w, y + h), 14f, 14f, paint)
    strokeRoundRect(RectF(x, y, x + w, y + h), 14f, edge, 1.5f)
  }

  /**
   * Glass Neon (30-design batch, 2026-12-09): transparent glass —
   * the panels barely tint what's behind them, each outlined in a
   * different neon (cyan score, magenta fact, green batters, violet
   * bowler) with glowing white type. Big raised type throughout.
   * Mirrors GlassNeon in ScoreBar.tsx.
   */
  private fun drawGlassNeon(m: JSONObject): Float {
    val p = m.optJSONObject("palette") ?: return 0f
    val muted = color(p.optString("muted"), Color.rgb(201, 201, 232))
    val cyan = Color.rgb(0, 245, 255)
    val magenta = Color.rgb(255, 0, 229)
    val green = Color.rgb(124, 255, 79)
    val violet = Color.rgb(191, 0, 255)
    val yellow = Color.rgb(255, 211, 25)
    val white = Color.WHITE
    val team = m.optJSONObject("team")
    val teamColour = color(team?.optString("colour"), Color.RED)
    val oppColour = color(m.optString("opponentColour"), Color.RED)
    val tc = broadcast(teamColour)
    val oc = broadcast(oppColour)

    // The barely-there glass body.
    fill(Color.argb(107, 10, 10, 20))
    paint.setShadowLayer(16f, 0f, 8f, Color.argb(110, 0, 0, 0))
    canvas.drawRoundRect(RectF(46f, 532f, 1234f, 708f), 16f, 16f, paint)
    paint.clearShadowLayer()
    strokeRoundRect(RectF(46f, 532f, 1234f, 708f), 16f, Color.argb(89, 255, 255, 255), 1f)
    // Top row panels: badge | score | fact | fielding | badge.
    glassNeonCell(58f, 544f, 86f, 88f, tc)
    disc3d(101f, 588f, 31f, teamColour, team?.optString("short") ?: "", team?.optString("logo"), logoTeamBmp)
    val zone = RectF(157f, 544f, 537f, 632f)
    val ev = flipEvent(m)
    if (ev != null) {
      canvas.save()
      canvas.clipPath(Path().apply { addRoundRect(zone, 14f, 14f, Path.Direction.CW) })
      flipWord(zone, ev)
      canvas.restore()
      strokeRoundRect(zone, 14f, cyan, 1.5f)
    } else {
      glassNeonCell(157f, 544f, 380f, 88f, cyan)
      text(12f, heavy, cyan)
      paint.setShadowLayer(7f, 0f, 0f, Color.argb(204, 0, 245, 255))
      canvas.drawText(fit((team?.optString("name") ?: "").uppercase(), 340f), 173f, 574f, paint)
      paint.clearShadowLayer()
      val scoreText = m.optString("score").replace('-', '/')
      text(45f, heavy, white)
      paint.setShadowLayer(9f, 0f, 0f, Color.argb(217, 0, 245, 255))
      canvas.drawText(scoreText, 173f, 617f, paint)
      paint.clearShadowLayer()
      val sw = paint.measureText(scoreText)
      text(14f, heavy, muted)
      canvas.drawText("${m.optString("overs").substringBefore(" / ")} OV", 173f + sw + 8f, 617f, paint)
    }
    // The fact panel.
    glassNeonCell(548f, 544f, 320f, 88f, magenta)
    run {
      var label = ""
      var value = ""
      var sub: String? = null
      val bannerS = optStr(m, "banner")
      if (!m.isNull("target") && bannerS != null) {
        label = "TARGET ${m.optInt("target")}"
        value = bannerS.uppercase()
        val facts = m.optJSONArray("facts")
        if (facts != null) {
          for (i in 0 until facts.length()) {
            val fj = facts.getJSONObject(i)
            if (fj.optString("key") == "rrr") {
              sub = "RRR ${fj.optString("value")}"
              break
            }
          }
        }
      } else {
        val winF = rotFacts(m, 1)
        val f0 = if (winF != null && winF.length() > 0) winF.getJSONObject(0) else null
        if (f0 != null) {
          label = f0.optString("label").uppercase()
          value = f0.optString("value").uppercase()
        } else {
          val strip = m.optJSONArray("strip")
          val s0 = if (strip != null && strip.length() > 0) strip.getJSONObject(0).optString("text") else ""
          if (s0.isNotEmpty()) {
            label = "LIVE"
            value = s0.uppercase()
          } else {
            label = "MATCH"
            value = "${(team?.optString("short") ?: "").uppercase()} v ${m.optString("opponent").uppercase()}"
          }
        }
      }
      text(11f, heavy, magenta)
      paint.setShadowLayer(7f, 0f, 0f, Color.argb(204, 255, 0, 229))
      val lf = fit(label, 170f)
      canvas.drawText(lf, 564f, 574f, paint)
      paint.clearShadowLayer()
      if (sub != null) {
        text(11f, heavy, yellow)
        canvas.drawText(fit(sub, 110f), 564f + paint.measureText(lf) + 10f, 574f, paint)
      }
      var vs = 38f
      text(vs, heavy, white)
      while (vs > 18f && paint.measureText(value) > 288f) {
        vs -= 1.5f
        text(vs, heavy, white)
      }
      val vf = fit(value, 288f)
      paint.setShadowLayer(8f, 0f, 0f, Color.argb(191, 255, 0, 229))
      canvas.drawText(vf, 564f, 617f, paint)
      paint.clearShadowLayer()
    }
    glassNeonCell(879f, 544f, 176f, 88f, yellow)
    text(15f, heavy, white)
    canvas.drawText(fit((optStr(m, "opponentName") ?: "").uppercase(), 148f), 893f, 584f, paint)
    text(12f, heavy, muted)
    val oppScore = optStr(m, "opponentScore")
    canvas.drawText(if (oppScore != null) "$oppScore (${optStr(m, "opponentOvers") ?: ""})" else "YET TO BAT", 893f, 606f, paint)
    glassNeonCell(1066f, 544f, 86f, 88f, oc)
    disc3d(1109f, 588f, 31f, oc, m.optString("opponent"), optStr(m, "opponentLogo"), logoOppBmp)
    // Bottom row panels: batters | bowler.
    glassNeonCell(58f, 643f, 640f, 56f, green)
    val batters = m.optJSONArray("batters")
    for (i in 0 until (batters?.length() ?: 0)) {
      val b = batters!!.getJSONObject(i)
      val y = 668f + i * 24f
      text(16.5f, heavy, white)
      val nm = b.optString("name").uppercase() + if (b.optBoolean("onStrike")) " *" else ""
      canvas.drawText(fit(nm, 400f), 74f, y, paint)
      text(12.5f, heavy, muted, Paint.Align.RIGHT)
      canvas.drawText("(${b.optInt("balls")})", 682f, y, paint)
      val bw = paint.measureText("(${b.optInt("balls")})")
      text(17.5f, heavy, white, Paint.Align.RIGHT)
      canvas.drawText(b.optInt("runs").toString(), 682f - bw - 8f, y, paint)
    }
    glassNeonCell(709f, 643f, 511f, 56f, violet)
    text(9f, heavy, violet)
    canvas.drawText("BOWLING", 725f, 662f, paint)
    val bowler = m.optJSONObject("bowler")
    val bn = fit((bowler?.optString("name") ?: optStr(m, "opponentName") ?: "").uppercase(), 300f)
    text(16.5f, heavy, white)
    canvas.drawText(bn, 725f, 686f, paint)
    if (bowler != null) {
      val bw2 = paint.measureText(bn)
      text(15.5f, heavy, violet)
      canvas.drawText(bowler.optString("figures"), 725f + bw2 + 10f, 686f, paint)
    }
    val chips = m.optJSONArray("chips")
    val nChips = chips?.length() ?: 0
    val shown = min(nChips, 6)
    var ccx = 1020f
    for (i in max(0, nChips - shown) until nChips) {
      ballDisc(chips!!.getJSONObject(i), ccx, 678f, 8.5f, i == nChips - 1, Color.argb(41, 0, 0, 0), p)
      ccx += 20f
    }
    return 532f
  }

  /** An editorial panel (native): white paper in a black double
   * rule. */
  private fun editorialCell(x: Float, y: Float, w: Float, h: Float, ink: Int) {
    fill(Color.WHITE)
    paint.setShadowLayer(5f, 0f, 3f, Color.argb(56, 0, 0, 0))
    canvas.drawRect(RectF(x, y, x + w, y + h), paint)
    paint.clearShadowLayer()
    strokeRoundRect(RectF(x, y, x + w, y + h), 0f, ink, 2f)
    strokeRoundRect(RectF(x + 2.5f, y + 2.5f, x + w - 2.5f, y + h - 2.5f), 0f, Color.argb(140, 20, 19, 16), 0.75f)
  }

  /**
   * Editorial (30-design batch, 2026-12-09): newspaper style —
   * newsprint white, headline type, black hairline rules and
   * double-ruled panels, one spot red. Big raised type throughout.
   * Mirrors Editorial in ScoreBar.tsx.
   */
  private fun drawEditorial(m: JSONObject): Float {
    val p = m.optJSONObject("palette") ?: return 0f
    val paper = color(p.optString("bg"), Color.rgb(250, 247, 240))
    val muted = color(p.optString("muted"), Color.rgb(90, 87, 78))
    val ink = Color.rgb(20, 19, 16)
    val red = Color.rgb(176, 58, 46)
    val team = m.optJSONObject("team")
    val teamColour = color(team?.optString("colour"), Color.RED)
    val oppColour = color(m.optString("opponentColour"), Color.RED)
    val oc = broadcast(oppColour)

    // The newsprint body with masthead rules.
    fill(paper)
    paint.setShadowLayer(16f, 0f, 8f, Color.argb(110, 0, 0, 0))
    canvas.drawRect(RectF(46f, 532f, 1234f, 708f), paint)
    paint.clearShadowLayer()
    fill(ink)
    canvas.drawRect(RectF(46f, 532f, 1234f, 535f), paint)
    canvas.drawRect(RectF(46f, 537f, 1234f, 538f), paint)
    canvas.drawRect(RectF(46f, 705f, 1234f, 708f), paint)
    canvas.drawRect(RectF(46f, 702f, 1234f, 703f), paint)
    // Top row panels: badge | score | fact | fielding | badge.
    editorialCell(58f, 544f, 86f, 88f, ink)
    disc3d(101f, 588f, 31f, teamColour, team?.optString("short") ?: "", team?.optString("logo"), logoTeamBmp)
    val zone = RectF(157f, 544f, 537f, 632f)
    val ev = flipEvent(m)
    if (ev != null) {
      canvas.save()
      canvas.clipRect(zone)
      flipWord(zone, ev)
      canvas.restore()
      strokeRoundRect(zone, 0f, ink, 2f)
    } else {
      editorialCell(157f, 544f, 380f, 88f, ink)
      text(12.5f, heavy, red)
      canvas.drawText(fit((team?.optString("name") ?: "").uppercase(), 300f), 173f, 574f, paint)
      val scoreText = m.optString("score").replace('-', '/')
      text(47f, heavy, ink)
      paint.setShadowLayer(2f, 0f, 2f, Color.argb(41, 0, 0, 0))
      canvas.drawText(scoreText, 173f, 618f, paint)
      paint.clearShadowLayer()
      val sw = paint.measureText(scoreText)
      text(13.5f, heavy, muted)
      canvas.drawText("· ${m.optString("overs").substringBefore(" / ")} overs", 173f + sw + 8f, 618f, paint)
    }
    // The fact panel.
    editorialCell(548f, 544f, 320f, 88f, ink)
    run {
      var label = ""
      var value = ""
      var sub: String? = null
      val bannerS = optStr(m, "banner")
      if (!m.isNull("target") && bannerS != null) {
        label = "TARGET ${m.optInt("target")}"
        value = bannerS.uppercase()
        val facts = m.optJSONArray("facts")
        if (facts != null) {
          for (i in 0 until facts.length()) {
            val fj = facts.getJSONObject(i)
            if (fj.optString("key") == "rrr") {
              sub = "RRR ${fj.optString("value")}"
              break
            }
          }
        }
      } else {
        val winF = rotFacts(m, 1)
        val f0 = if (winF != null && winF.length() > 0) winF.getJSONObject(0) else null
        if (f0 != null) {
          label = f0.optString("label").uppercase()
          value = f0.optString("value").uppercase()
        } else {
          val strip = m.optJSONArray("strip")
          val s0 = if (strip != null && strip.length() > 0) strip.getJSONObject(0).optString("text") else ""
          if (s0.isNotEmpty()) {
            label = "LIVE"
            value = s0.uppercase()
          } else {
            label = "MATCH"
            value = "${(team?.optString("short") ?: "").uppercase()} v ${m.optString("opponent").uppercase()}"
          }
        }
      }
      text(11f, heavy, red)
      val lf = fit(label, 170f)
      canvas.drawText(lf, 564f, 574f, paint)
      if (sub != null) {
        text(11f, heavy, muted)
        canvas.drawText(fit(sub, 110f), 564f + paint.measureText(lf) + 10f, 574f, paint)
      }
      var vs = 37f
      text(vs, heavy, ink)
      while (vs > 17f && paint.measureText(value) > 288f) {
        vs -= 1.5f
        text(vs, heavy, ink)
      }
      val vf = fit(value, 288f)
      paint.setShadowLayer(2f, 0f, 2f, Color.argb(33, 0, 0, 0))
      canvas.drawText(vf, 564f, 617f, paint)
      paint.clearShadowLayer()
    }
    editorialCell(879f, 544f, 176f, 88f, ink)
    text(15f, heavy, ink)
    canvas.drawText(fit((optStr(m, "opponentName") ?: "").uppercase(), 148f), 893f, 584f, paint)
    text(12f, heavy, muted)
    val oppScore = optStr(m, "opponentScore")
    canvas.drawText(if (oppScore != null) "$oppScore (${optStr(m, "opponentOvers") ?: ""})" else "YET TO BAT", 893f, 606f, paint)
    editorialCell(1066f, 544f, 86f, 88f, ink)
    disc3d(1109f, 588f, 31f, oc, m.optString("opponent"), optStr(m, "opponentLogo"), logoOppBmp)
    // Bottom row panels: batters | bowler.
    editorialCell(58f, 643f, 640f, 56f, ink)
    val batters = m.optJSONArray("batters")
    for (i in 0 until (batters?.length() ?: 0)) {
      val b = batters!!.getJSONObject(i)
      val y = 668f + i * 24f
      text(16.5f, heavy, ink)
      val nm = b.optString("name").uppercase() + if (b.optBoolean("onStrike")) " *" else ""
      canvas.drawText(fit(nm, 400f), 74f, y, paint)
      text(12.5f, heavy, muted, Paint.Align.RIGHT)
      canvas.drawText("(${b.optInt("balls")})", 682f, y, paint)
      val bw = paint.measureText("(${b.optInt("balls")})")
      text(17.5f, heavy, ink, Paint.Align.RIGHT)
      canvas.drawText(b.optInt("runs").toString(), 682f - bw - 8f, y, paint)
    }
    editorialCell(709f, 643f, 511f, 56f, ink)
    text(9f, heavy, red)
    canvas.drawText("BOWLING", 725f, 662f, paint)
    val bowler = m.optJSONObject("bowler")
    val bn = fit((bowler?.optString("name") ?: optStr(m, "opponentName") ?: "").uppercase(), 300f)
    text(16.5f, heavy, ink)
    canvas.drawText(bn, 725f, 686f, paint)
    if (bowler != null) {
      val bw2 = paint.measureText(bn)
      text(15.5f, heavy, ink)
      canvas.drawText(bowler.optString("figures"), 725f + bw2 + 10f, 686f, paint)
    }
    val chips = m.optJSONArray("chips")
    val nChips = chips?.length() ?: 0
    val shown = min(nChips, 6)
    var ccx = 1020f
    for (i in max(0, nChips - shown) until nChips) {
      ballDisc(chips!!.getJSONObject(i), ccx, 678f, 8.5f, i == nChips - 1, Color.argb(41, 0, 0, 0), p)
      ccx += 20f
    }
    return 532f
  }

  /** A retro broadcast block (native): a bold primary fill with a
   * thick white keyline. */
  private fun retroBlock(x: Float, y: Float, w: Float, h: Float, fillColour: Int) {
    fill(fillColour)
    paint.setShadowLayer(6f, 0f, 4f, Color.argb(115, 0, 0, 0))
    canvas.drawRoundRect(RectF(x, y, x + w, y + h), 4f, 4f, paint)
    paint.clearShadowLayer()
    strokeRoundRect(RectF(x, y, x + w, y + h), 4f, Color.WHITE, 2f)
  }

  /**
   * Retro Sports Broadcast (30-design batch, 2026-12-09): 80s/90s
   * TV — bold primary blocks (royal blue score, red fact, yellow
   * bowler) with thick white keylines on a navy body under a
   * three-stripe rainbow band, chrome italic type. Big raised type
   * throughout. Mirrors RetroBroadcast in ScoreBar.tsx.
   */
  private fun drawRetroBroadcast(m: JSONObject): Float {
    val p = m.optJSONObject("palette") ?: return 0f
    val bg = color(p.optString("bg"), Color.rgb(16, 30, 60))
    val panel = color(p.optString("panel"), Color.rgb(29, 52, 97))
    val royal = Color.rgb(20, 71, 200)
    val red = Color.rgb(215, 38, 61)
    val yellow = Color.rgb(255, 210, 63)
    val navyText = Color.rgb(16, 30, 60)
    val deepNavy = Color.rgb(10, 36, 99)
    val white = Color.WHITE
    val team = m.optJSONObject("team")
    val teamColour = color(team?.optString("colour"), Color.RED)
    val oppColour = color(m.optString("opponentColour"), Color.RED)
    val tc = broadcast(teamColour)
    val oc = broadcast(oppColour)

    // The navy body + the rainbow band.
    gradRoundRect(RectF(46f, 532f, 1234f, 708f), 6f, panel, bg, shade(bg, -0.04f))
    fill(royal)
    canvas.drawRect(RectF(52f, 538f, 1228f, 541f), paint)
    fill(red)
    canvas.drawRect(RectF(52f, 541f, 1228f, 544f), paint)
    fill(yellow)
    canvas.drawRect(RectF(52f, 544f, 1228f, 547f), paint)
    // Top row blocks: badge | score | fact | fielding | badge.
    retroBlock(58f, 550f, 86f, 82f, tc)
    disc3d(101f, 591f, 29f, teamColour, team?.optString("short") ?: "", team?.optString("logo"), logoTeamBmp)
    val zone = RectF(157f, 550f, 537f, 632f)
    val ev = flipEvent(m)
    if (ev != null) {
      canvas.save()
      canvas.clipPath(Path().apply { addRoundRect(zone, 4f, 4f, Path.Direction.CW) })
      flipWord(zone, ev)
      canvas.restore()
      strokeRoundRect(zone, 4f, white, 2f)
    } else {
      retroBlock(157f, 550f, 380f, 82f, royal)
      text(12f, heavy, yellow)
      canvas.drawText(fit((team?.optString("name") ?: "").uppercase(), 340f), 173f, 578f, paint)
      val scoreText = m.optString("score").replace('-', '/')
      text(46f, heavy, white)
      paint.setShadowLayer(0.5f, 2.5f, 3f, deepNavy)
      canvas.drawText(scoreText, 173f, 620f, paint)
      paint.clearShadowLayer()
      val sw = paint.measureText(scoreText)
      text(14f, heavy, Color.rgb(185, 200, 232))
      canvas.drawText("${m.optString("overs").substringBefore(" / ")} OV", 173f + sw + 8f, 620f, paint)
    }
    // The fact block.
    retroBlock(548f, 550f, 320f, 82f, red)
    run {
      var label = ""
      var value = ""
      var sub: String? = null
      val bannerS = optStr(m, "banner")
      if (!m.isNull("target") && bannerS != null) {
        label = "TARGET ${m.optInt("target")}"
        value = bannerS.uppercase()
        val facts = m.optJSONArray("facts")
        if (facts != null) {
          for (i in 0 until facts.length()) {
            val fj = facts.getJSONObject(i)
            if (fj.optString("key") == "rrr") {
              sub = "RRR ${fj.optString("value")}"
              break
            }
          }
        }
      } else {
        val winF = rotFacts(m, 1)
        val f0 = if (winF != null && winF.length() > 0) winF.getJSONObject(0) else null
        if (f0 != null) {
          label = f0.optString("label").uppercase()
          value = f0.optString("value").uppercase()
        } else {
          val strip = m.optJSONArray("strip")
          val s0 = if (strip != null && strip.length() > 0) strip.getJSONObject(0).optString("text") else ""
          if (s0.isNotEmpty()) {
            label = "LIVE"
            value = s0.uppercase()
          } else {
            label = "MATCH"
            value = "${(team?.optString("short") ?: "").uppercase()} v ${m.optString("opponent").uppercase()}"
          }
        }
      }
      text(11f, heavy, yellow)
      val lf = fit(label, 170f)
      canvas.drawText(lf, 564f, 578f, paint)
      if (sub != null) {
        text(11f, heavy, white)
        canvas.drawText(fit(sub, 110f), 564f + paint.measureText(lf) + 10f, 578f, paint)
      }
      var vs = 38f
      text(vs, heavy, white)
      while (vs > 18f && paint.measureText(value) > 288f) {
        vs -= 1.5f
        text(vs, heavy, white)
      }
      val vf = fit(value, 288f)
      paint.setShadowLayer(0.5f, 2f, 2.5f, Color.argb(166, 10, 36, 99))
      canvas.drawText(vf, 564f, 619f, paint)
      paint.clearShadowLayer()
    }
    retroBlock(879f, 550f, 176f, 82f, white)
    text(15f, heavy, royal)
    canvas.drawText(fit((optStr(m, "opponentName") ?: "").uppercase(), 148f), 893f, 586f, paint)
    text(12f, heavy, Color.rgb(90, 110, 153))
    val oppScore = optStr(m, "opponentScore")
    canvas.drawText(if (oppScore != null) "$oppScore (${optStr(m, "opponentOvers") ?: ""})" else "YET TO BAT", 893f, 608f, paint)
    retroBlock(1066f, 550f, 86f, 82f, oc)
    disc3d(1109f, 591f, 29f, oc, m.optString("opponent"), optStr(m, "opponentLogo"), logoOppBmp)
    // Bottom row blocks: batters | bowler.
    retroBlock(58f, 643f, 640f, 56f, white)
    val batters = m.optJSONArray("batters")
    for (i in 0 until (batters?.length() ?: 0)) {
      val b = batters!!.getJSONObject(i)
      val y = 668f + i * 24f
      text(16.5f, heavy, royal)
      val nm = b.optString("name").uppercase() + if (b.optBoolean("onStrike")) " *" else ""
      canvas.drawText(fit(nm, 400f), 74f, y, paint)
      text(12.5f, heavy, Color.rgb(90, 110, 153), Paint.Align.RIGHT)
      canvas.drawText("(${b.optInt("balls")})", 682f, y, paint)
      val bw = paint.measureText("(${b.optInt("balls")})")
      text(17.5f, heavy, navyText, Paint.Align.RIGHT)
      canvas.drawText(b.optInt("runs").toString(), 682f - bw - 8f, y, paint)
    }
    retroBlock(709f, 643f, 511f, 56f, yellow)
    text(9f, heavy, navyText)
    canvas.drawText("BOWLING", 725f, 662f, paint)
    val bowler = m.optJSONObject("bowler")
    val bn = fit((bowler?.optString("name") ?: optStr(m, "opponentName") ?: "").uppercase(), 300f)
    text(16.5f, heavy, navyText)
    canvas.drawText(bn, 725f, 686f, paint)
    if (bowler != null) {
      val bw2 = paint.measureText(bn)
      text(15.5f, heavy, navyText)
      canvas.drawText(bowler.optString("figures"), 725f + bw2 + 10f, 686f, paint)
    }
    val chips = m.optJSONArray("chips")
    val nChips = chips?.length() ?: 0
    val shown = min(nChips, 6)
    var ccx = 1020f
    for (i in max(0, nChips - shown) until nChips) {
      ballDisc(chips!!.getJSONObject(i), ccx, 678f, 8.5f, i == nChips - 1, Color.argb(41, 0, 0, 0), p)
      ccx += 20f
    }
    return 532f
  }

  /** A modern broadcast panel (native): charcoal glass with a lit
   * top edge and a coloured underline. */
  private fun modernCell(x: Float, y: Float, w: Float, h: Float, line: Int) {
    fill(Color.argb(240, 26, 32, 39))
    paint.setShadowLayer(7f, 0f, 4f, Color.argb(128, 0, 0, 0))
    canvas.drawRoundRect(RectF(x, y, x + w, y + h), 6f, 6f, paint)
    paint.clearShadowLayer()
    fill(Color.argb(56, 255, 255, 255))
    canvas.drawRect(RectF(x + 6f, y, x + w - 6f, y + 1f), paint)
    fill(line)
    canvas.drawRect(RectF(x + 6f, y + h - 3f, x + w - 6f, y + h), paint)
  }

  /** A skewed accent tab (native) down a panel's left edge. */
  private fun modernTab(x: Float, y: Float, h: Float, colour: Int) {
    fill(colour)
    val tab = Path()
    tab.moveTo(x + 7f, y)
    tab.lineTo(x + 16f, y)
    tab.lineTo(x + 9f, y + h)
    tab.lineTo(x, y + h)
    tab.close()
    canvas.drawPath(tab, paint)
  }

  /**
   * Modern Sports Broadcast (30-design batch, 2026-12-09): sleek
   * charcoal glass panels with coloured underlines and skewed
   * accent tabs, a team-colour gradient hairline, dynamic
   * contemporary type. Big raised type throughout. Mirrors
   * ModernBroadcast in ScoreBar.tsx.
   */
  private fun drawModernBroadcast(m: JSONObject): Float {
    val p = m.optJSONObject("palette") ?: return 0f
    val bg = color(p.optString("bg"), Color.rgb(14, 17, 22))
    val panel = color(p.optString("panel"), Color.rgb(26, 32, 39))
    val muted = color(p.optString("muted"), Color.rgb(167, 176, 188))
    val accent = Color.rgb(255, 77, 46)
    val amber = Color.rgb(255, 176, 58)
    val white = Color.WHITE
    val team = m.optJSONObject("team")
    val teamColour = color(team?.optString("colour"), Color.RED)
    val oppColour = color(m.optString("opponentColour"), Color.RED)
    val tc = broadcast(teamColour)
    val oc = broadcast(oppColour)

    // The charcoal body + the gradient hairline.
    gradRoundRect(RectF(46f, 532f, 1234f, 708f), 8f, panel, bg, shade(bg, -0.04f))
    paint.shader = LinearGradient(46f, 0f, 1234f, 0f, intArrayOf(tc, accent, Color.argb(0, 255, 77, 46)), null, Shader.TileMode.CLAMP)
    canvas.drawRect(RectF(46f, 532f, 1234f, 534.5f), paint)
    paint.shader = null
    // Top row panels: badge | score | fact | fielding | badge.
    modernCell(58f, 544f, 86f, 88f, tc)
    disc3d(101f, 588f, 31f, teamColour, team?.optString("short") ?: "", team?.optString("logo"), logoTeamBmp)
    val zone = RectF(157f, 544f, 537f, 632f)
    val ev = flipEvent(m)
    if (ev != null) {
      canvas.save()
      canvas.clipPath(Path().apply { addRoundRect(zone, 6f, 6f, Path.Direction.CW) })
      flipWord(zone, ev)
      canvas.restore()
    } else {
      modernCell(157f, 544f, 380f, 88f, tc)
      modernTab(155f, 544f, 88f, tc)
      text(12f, heavy, tc)
      canvas.drawText(fit((team?.optString("name") ?: "").uppercase(), 320f), 175f, 574f, paint)
      val scoreText = m.optString("score").replace('-', '/')
      text(46f, heavy, white)
      paint.setShadowLayer(3f, 0f, 2f, Color.argb(102, 0, 0, 0))
      canvas.drawText(scoreText, 175f, 617f, paint)
      paint.clearShadowLayer()
      val sw = paint.measureText(scoreText)
      text(14f, heavy, muted)
      canvas.drawText("${m.optString("overs").substringBefore(" / ")} OV", 175f + sw + 8f, 617f, paint)
    }
    // The fact panel.
    modernCell(548f, 544f, 320f, 88f, accent)
    run {
      var label = ""
      var value = ""
      var sub: String? = null
      val bannerS = optStr(m, "banner")
      if (!m.isNull("target") && bannerS != null) {
        label = "TARGET ${m.optInt("target")}"
        value = bannerS.uppercase()
        val facts = m.optJSONArray("facts")
        if (facts != null) {
          for (i in 0 until facts.length()) {
            val fj = facts.getJSONObject(i)
            if (fj.optString("key") == "rrr") {
              sub = "RRR ${fj.optString("value")}"
              break
            }
          }
        }
      } else {
        val winF = rotFacts(m, 1)
        val f0 = if (winF != null && winF.length() > 0) winF.getJSONObject(0) else null
        if (f0 != null) {
          label = f0.optString("label").uppercase()
          value = f0.optString("value").uppercase()
        } else {
          val strip = m.optJSONArray("strip")
          val s0 = if (strip != null && strip.length() > 0) strip.getJSONObject(0).optString("text") else ""
          if (s0.isNotEmpty()) {
            label = "LIVE"
            value = s0.uppercase()
          } else {
            label = "MATCH"
            value = "${(team?.optString("short") ?: "").uppercase()} v ${m.optString("opponent").uppercase()}"
          }
        }
      }
      text(11f, heavy, accent)
      val lf = fit(label, 170f)
      canvas.drawText(lf, 564f, 574f, paint)
      if (sub != null) {
        text(11f, heavy, amber)
        canvas.drawText(fit(sub, 110f), 564f + paint.measureText(lf) + 10f, 574f, paint)
      }
      var vs = 38f
      text(vs, heavy, white)
      while (vs > 18f && paint.measureText(value) > 288f) {
        vs -= 1.5f
        text(vs, heavy, white)
      }
      val vf = fit(value, 288f)
      paint.setShadowLayer(3f, 0f, 2f, Color.argb(102, 0, 0, 0))
      canvas.drawText(vf, 564f, 617f, paint)
      paint.clearShadowLayer()
    }
    modernCell(879f, 544f, 176f, 88f, oc)
    text(15f, heavy, white)
    canvas.drawText(fit((optStr(m, "opponentName") ?: "").uppercase(), 148f), 893f, 584f, paint)
    text(12f, heavy, muted)
    val oppScore = optStr(m, "opponentScore")
    canvas.drawText(if (oppScore != null) "$oppScore (${optStr(m, "opponentOvers") ?: ""})" else "YET TO BAT", 893f, 606f, paint)
    modernCell(1066f, 544f, 86f, 88f, oc)
    disc3d(1109f, 588f, 31f, oc, m.optString("opponent"), optStr(m, "opponentLogo"), logoOppBmp)
    // Bottom row panels: batters | bowler.
    modernCell(58f, 643f, 640f, 56f, tc)
    val batters = m.optJSONArray("batters")
    for (i in 0 until (batters?.length() ?: 0)) {
      val b = batters!!.getJSONObject(i)
      val y = 668f + i * 24f
      text(16.5f, heavy, white)
      val nm = b.optString("name").uppercase() + if (b.optBoolean("onStrike")) " *" else ""
      canvas.drawText(fit(nm, 400f), 74f, y, paint)
      text(12.5f, heavy, muted, Paint.Align.RIGHT)
      canvas.drawText("(${b.optInt("balls")})", 682f, y, paint)
      val bw = paint.measureText("(${b.optInt("balls")})")
      text(17.5f, heavy, white, Paint.Align.RIGHT)
      canvas.drawText(b.optInt("runs").toString(), 682f - bw - 8f, y, paint)
    }
    modernCell(709f, 643f, 511f, 56f, oc)
    text(9f, heavy, oc)
    canvas.drawText("BOWLING", 725f, 662f, paint)
    val bowler = m.optJSONObject("bowler")
    val bn = fit((bowler?.optString("name") ?: optStr(m, "opponentName") ?: "").uppercase(), 300f)
    text(16.5f, heavy, white)
    canvas.drawText(bn, 725f, 686f, paint)
    if (bowler != null) {
      val bw2 = paint.measureText(bn)
      text(15.5f, heavy, oc)
      canvas.drawText(bowler.optString("figures"), 725f + bw2 + 10f, 686f, paint)
    }
    val chips = m.optJSONArray("chips")
    val nChips = chips?.length() ?: 0
    val shown = min(nChips, 6)
    var ccx = 1020f
    for (i in max(0, nChips - shown) until nChips) {
      ballDisc(chips!!.getJSONObject(i), ccx, 678f, 8.5f, i == nChips - 1, Color.argb(41, 0, 0, 0), p)
      ccx += 20f
    }
    return 532f
  }

  /** An LED panel (native): near-black glass with a steel edge and
   * dot-matrix rows along its top and bottom. */
  private fun ledCell(x: Float, y: Float, w: Float, h: Float, dots: Int?) {
    fill(Color.rgb(11, 15, 20))
    paint.setShadowLayer(7f, 0f, 4f, Color.argb(153, 0, 0, 0))
    canvas.drawRoundRect(RectF(x, y, x + w, y + h), 4f, 4f, paint)
    paint.clearShadowLayer()
    strokeRoundRect(RectF(x, y, x + w, y + h), 4f, Color.rgb(34, 48, 58), 1f)
    if (dots != null) {
      var i = 0
      var dx = x + 10f
      while (dx < x + w - 8f) {
        val lit = i % 5 == 2
        fill(if (lit) dots else Color.argb(33, 255, 255, 255))
        if (lit) paint.alpha = 191
        canvas.drawCircle(dx, y + 5f, 1.1f, paint)
        canvas.drawCircle(dx, y + h - 5f, 1.1f, paint)
        paint.alpha = 255
        dx += (w - 18f) / 29f
        i++
      }
    }
  }

  /**
   * LED Stadium Display (30-design batch, 2026-12-09): a stadium
   * LED board — near-black panels textured with a dot matrix, type
   * glowing in LED green, amber and cyan. Big raised type
   * throughout. Mirrors LedStadium in ScoreBar.tsx.
   */
  private fun drawLed(m: JSONObject): Float {
    val p = m.optJSONObject("palette") ?: return 0f
    val bg = color(p.optString("bg"), Color.rgb(5, 7, 10))
    val muted = color(p.optString("muted"), Color.rgb(159, 180, 192))
    val green = Color.rgb(57, 255, 106)
    val amber = Color.rgb(255, 179, 0)
    val cyan = Color.rgb(125, 249, 255)
    val white = Color.WHITE
    val team = m.optJSONObject("team")
    val teamColour = color(team?.optString("colour"), Color.RED)
    val oppColour = color(m.optString("opponentColour"), Color.RED)
    val oc = broadcast(oppColour)

    // The near-black body.
    fill(bg)
    paint.setShadowLayer(16f, 0f, 8f, Color.argb(110, 0, 0, 0))
    canvas.drawRoundRect(RectF(46f, 532f, 1234f, 708f), 6f, 6f, paint)
    paint.clearShadowLayer()
    strokeRoundRect(RectF(46f, 532f, 1234f, 708f), 6f, Color.rgb(34, 48, 58), 1f)
    // Top row panels: badge | score | fact | fielding | badge.
    ledCell(58f, 544f, 86f, 88f, null)
    disc3d(101f, 588f, 31f, teamColour, team?.optString("short") ?: "", team?.optString("logo"), logoTeamBmp)
    val zone = RectF(157f, 544f, 537f, 632f)
    val ev = flipEvent(m)
    if (ev != null) {
      canvas.save()
      canvas.clipPath(Path().apply { addRoundRect(zone, 4f, 4f, Path.Direction.CW) })
      flipWord(zone, ev)
      canvas.restore()
      strokeRoundRect(zone, 4f, Color.rgb(34, 48, 58), 1f)
    } else {
      ledCell(157f, 544f, 380f, 88f, green)
      text(12f, heavy, green)
      paint.setShadowLayer(7f, 0f, 0f, Color.argb(204, 57, 255, 106))
      canvas.drawText(fit((team?.optString("name") ?: "").uppercase(), 340f), 173f, 574f, paint)
      paint.clearShadowLayer()
      val scoreText = m.optString("score").replace('-', '/')
      text(46f, heavy, Color.rgb(239, 255, 242))
      paint.setShadowLayer(9f, 0f, 0f, Color.argb(230, 57, 255, 106))
      canvas.drawText(scoreText, 173f, 617f, paint)
      paint.clearShadowLayer()
      val sw = paint.measureText(scoreText)
      text(14f, heavy, muted)
      canvas.drawText("${m.optString("overs").substringBefore(" / ")} OV", 173f + sw + 8f, 617f, paint)
    }
    // The fact panel.
    ledCell(548f, 544f, 320f, 88f, amber)
    run {
      var label = ""
      var value = ""
      var sub: String? = null
      val bannerS = optStr(m, "banner")
      if (!m.isNull("target") && bannerS != null) {
        label = "TARGET ${m.optInt("target")}"
        value = bannerS.uppercase()
        val facts = m.optJSONArray("facts")
        if (facts != null) {
          for (i in 0 until facts.length()) {
            val fj = facts.getJSONObject(i)
            if (fj.optString("key") == "rrr") {
              sub = "RRR ${fj.optString("value")}"
              break
            }
          }
        }
      } else {
        val winF = rotFacts(m, 1)
        val f0 = if (winF != null && winF.length() > 0) winF.getJSONObject(0) else null
        if (f0 != null) {
          label = f0.optString("label").uppercase()
          value = f0.optString("value").uppercase()
        } else {
          val strip = m.optJSONArray("strip")
          val s0 = if (strip != null && strip.length() > 0) strip.getJSONObject(0).optString("text") else ""
          if (s0.isNotEmpty()) {
            label = "LIVE"
            value = s0.uppercase()
          } else {
            label = "MATCH"
            value = "${(team?.optString("short") ?: "").uppercase()} v ${m.optString("opponent").uppercase()}"
          }
        }
      }
      text(11f, heavy, amber)
      paint.setShadowLayer(7f, 0f, 0f, Color.argb(204, 255, 179, 0))
      val lf = fit(label, 170f)
      canvas.drawText(lf, 564f, 574f, paint)
      paint.clearShadowLayer()
      if (sub != null) {
        text(11f, heavy, green)
        canvas.drawText(fit(sub, 110f), 564f + paint.measureText(lf) + 10f, 574f, paint)
      }
      var vs = 38f
      text(vs, heavy, white)
      while (vs > 18f && paint.measureText(value) > 288f) {
        vs -= 1.5f
        text(vs, heavy, white)
      }
      val vf = fit(value, 288f)
      paint.setShadowLayer(8f, 0f, 0f, Color.argb(179, 255, 179, 0))
      canvas.drawText(vf, 564f, 617f, paint)
      paint.clearShadowLayer()
    }
    ledCell(879f, 544f, 176f, 88f, null)
    text(15f, heavy, white)
    canvas.drawText(fit((optStr(m, "opponentName") ?: "").uppercase(), 148f), 893f, 584f, paint)
    text(12f, heavy, muted)
    val oppScore = optStr(m, "opponentScore")
    canvas.drawText(if (oppScore != null) "$oppScore (${optStr(m, "opponentOvers") ?: ""})" else "YET TO BAT", 893f, 606f, paint)
    ledCell(1066f, 544f, 86f, 88f, null)
    disc3d(1109f, 588f, 31f, oc, m.optString("opponent"), optStr(m, "opponentLogo"), logoOppBmp)
    // Bottom row panels: batters | bowler.
    ledCell(58f, 643f, 640f, 56f, null)
    val batters = m.optJSONArray("batters")
    for (i in 0 until (batters?.length() ?: 0)) {
      val b = batters!!.getJSONObject(i)
      val y = 668f + i * 24f
      text(16.5f, heavy, cyan)
      paint.setShadowLayer(5f, 0f, 0f, Color.argb(115, 125, 249, 255))
      val nm = b.optString("name").uppercase() + if (b.optBoolean("onStrike")) " *" else ""
      canvas.drawText(fit(nm, 400f), 74f, y, paint)
      paint.clearShadowLayer()
      text(12.5f, heavy, muted, Paint.Align.RIGHT)
      canvas.drawText("(${b.optInt("balls")})", 682f, y, paint)
      val bw = paint.measureText("(${b.optInt("balls")})")
      text(17.5f, heavy, white, Paint.Align.RIGHT)
      canvas.drawText(b.optInt("runs").toString(), 682f - bw - 8f, y, paint)
    }
    ledCell(709f, 643f, 511f, 56f, null)
    text(9f, heavy, amber)
    canvas.drawText("BOWLING", 725f, 662f, paint)
    val bowler = m.optJSONObject("bowler")
    val bn = fit((bowler?.optString("name") ?: optStr(m, "opponentName") ?: "").uppercase(), 300f)
    text(16.5f, heavy, cyan)
    canvas.drawText(bn, 725f, 686f, paint)
    if (bowler != null) {
      val bw2 = paint.measureText(bn)
      text(15.5f, heavy, amber)
      canvas.drawText(bowler.optString("figures"), 725f + bw2 + 10f, 686f, paint)
    }
    val chips = m.optJSONArray("chips")
    val nChips = chips?.length() ?: 0
    val shown = min(nChips, 6)
    var ccx = 1020f
    for (i in max(0, nChips - shown) until nChips) {
      ballDisc(chips!!.getJSONObject(i), ccx, 678f, 8.5f, i == nChips - 1, Color.argb(41, 0, 0, 0), p)
      ccx += 20f
    }
    return 532f
  }

  /** An Arrow end-cap (native): a pointed hexagon in the team's
   * colour with a glossy gradient, a gold edge and a bevel facet. */
  private fun arrowCap(cx: Float, side: Int, colour: Int) {
    // side: -1 = left (point at left), +1 = right (point at right).
    val gold = Color.rgb(227, 179, 65)
    val tipX = cx + side * 98f
    val shoulderX = cx + side * 66f
    val farX = cx - side * 58f
    val path = Path()
    path.moveTo(tipX, 624f)
    path.lineTo(shoulderX, 574f)
    path.lineTo(farX, 574f)
    path.lineTo(farX, 674f)
    path.lineTo(shoulderX, 674f)
    path.close()
    fill(colour)
    paint.shader = LinearGradient(0f, 574f, 0f, 674f, intArrayOf(shade(colour, 0.28f), colour, shade(colour, -0.3f)), null, Shader.TileMode.CLAMP)
    paint.setShadowLayer(8f, 0f, 4f, Color.argb(120, 0, 0, 0))
    canvas.drawPath(path, paint)
    paint.clearShadowLayer()
    paint.shader = null
    paint.style = Paint.Style.STROKE
    paint.strokeWidth = 1.5f
    paint.color = gold
    canvas.drawPath(path, paint)
    // The bevel facet.
    paint.color = Color.argb(89, 255, 255, 255)
    paint.strokeWidth = 1.2f
    val fx = cx + side * 50f
    val facet = Path()
    facet.moveTo(cx + side * 84f, 624f)
    facet.lineTo(fx, 588f)
    facet.lineTo(fx, 660f)
    canvas.drawPath(facet, paint)
    paint.style = Paint.Style.FILL
  }

  /**
   * Arrow (FAISAL's reference photo, 2026-12-09, built EXACTLY like
   * it): one angular bar with pointed hexagonal end-caps in the two
   * teams' colours (logo + short code), glossy bevels and gold
   * pinstripes; the big score and overs; two batter rows with the
   * striker's ▶; a raised "This Over" tab on the top edge with the
   * over's balls beneath it; the bowler block with its logo dot;
   * CRR and RRR cells at the right; and a gold Target tab hanging
   * below the centre (the rotating fact when there is no chase).
   * Mirrors Arrow in ScoreBar.tsx.
   */
  private fun drawArrow(m: JSONObject): Float {
    val p = m.optJSONObject("palette") ?: return 0f
    val bg = color(p.optString("bg"), Color.rgb(10, 20, 32))
    val panel = color(p.optString("panel"), Color.rgb(16, 30, 48))
    val muted = color(p.optString("muted"), Color.rgb(169, 188, 212))
    val gold = Color.rgb(227, 179, 65)
    val white = Color.WHITE
    val team = m.optJSONObject("team")
    val teamColour = color(team?.optString("colour"), Color.RED)
    val oppColour = color(m.optString("opponentColour"), Color.RED)
    val tc = broadcast(teamColour)
    val oc = broadcast(oppColour)

    // Facts for the rate cells and the hanging tab.
    var crrV: String? = null
    var rrrV: String? = null
    val facts = m.optJSONArray("facts")
    if (facts != null) {
      for (i in 0 until facts.length()) {
        val fj = facts.getJSONObject(i)
        if (fj.optString("key") == "crr") crrV = fj.optString("value")
        if (fj.optString("key") == "rrr") rrrV = fj.optString("value")
      }
    }
    val winF = rotFacts(m, 2)
    fun factAt(idx: Int): Pair<String, String>? {
      if (winF == null || winF.length() <= idx) return null
      val fj = winF.getJSONObject(idx)
      return fj.optString("label").uppercase() to fj.optString("value").uppercase()
    }
    val strip = m.optJSONArray("strip")
    val stripText = if (strip != null && strip.length() > 0) strip.getJSONObject(0).optString("text") else ""
    val fallback = factAt(0) ?: if (stripText.isNotEmpty()) ("LIVE" to stripText.uppercase()) else ("MATCH" to "${(team?.optString("short") ?: "").uppercase()} v ${m.optString("opponent").uppercase()}")
    val crrLabel = if (crrV != null) "CRR" else fallback.first
    val crrValue = crrV ?: fallback.second
    val chase = !m.isNull("target") && rrrV != null
    // The rate cells are narrow: their fallback fact must FIT.
    var fitFact: Pair<String, String>? = null
    if (facts != null) {
      for (i in 0 until facts.length()) {
        val fj = facts.getJSONObject(i)
        val k = fj.optString("key")
        val lb = fj.optString("label")
        val vl = fj.optString("value")
        if (k != "crr" && k != "rrr" && lb.length <= 6 && vl.length <= 7 && lb.uppercase() != fallback.first) {
          fitFact = lb.uppercase() to vl.uppercase()
          break
        }
      }
    }
    val rrrLabel = if (chase) "RRR" else (fitFact?.first ?: factAt(1)?.first ?: fallback.first)
    val rrrValue = if (chase) rrrV!! else (fitFact?.second ?: factAt(1)?.second ?: fallback.second)
    val hangText = if (!m.isNull("target")) "TARGET ${m.optInt("target")}" else "${fallback.first}  ${fallback.second}"

    // The dark body between the caps.
    fill(bg)
    paint.shader = LinearGradient(0f, 570f, 0f, 678f, panel, bg, Shader.TileMode.CLAMP)
    paint.setShadowLayer(16f, 0f, 8f, Color.argb(110, 0, 0, 0))
    canvas.drawRect(RectF(120f, 570f, 1150f, 678f), paint)
    paint.clearShadowLayer()
    paint.shader = null
    // Top light + gold pinstripe along the bottom.
    fill(Color.argb(89, 255, 255, 255))
    canvas.drawRect(RectF(170f, 570f, 1110f, 571f), paint)
    paint.shader = LinearGradient(170f, 0f, 1110f, 0f, intArrayOf(Color.argb(0, 227, 179, 65), gold, Color.argb(0, 227, 179, 65)), null, Shader.TileMode.CLAMP)
    canvas.drawRect(RectF(170f, 675.5f, 1110f, 678f), paint)
    paint.shader = null
    // The caps.
    arrowCap(112f, -1, tc)
    arrowCap(1172f, 1, oc)
    disc3d(112f, 606f, 21f, teamColour, team?.optString("short") ?: "", team?.optString("logo"), logoTeamBmp)
    text(16f, heavy, white, Paint.Align.CENTER)
    paint.setShadowLayer(2f, 0f, 1.5f, Color.argb(115, 0, 0, 0))
    canvas.drawText((team?.optString("short") ?: "").uppercase(), 112f, 658f, paint)
    paint.clearShadowLayer()
    disc3d(1172f, 606f, 21f, oc, m.optString("opponent"), optStr(m, "opponentLogo"), logoOppBmp)
    canvas.drawText(m.optString("opponent").uppercase(), 1172f, 658f, paint)
    // The score block (flip zone).
    val zone = RectF(182f, 574f, 336f, 674f)
    val ev = flipEvent(m)
    if (ev != null) {
      canvas.save()
      canvas.clipRect(zone)
      flipWord(zone, ev)
      canvas.restore()
    } else {
      val scoreText = m.optString("score").replace('-', '/')
      text(52f, heavy, white)
      paint.setShadowLayer(3f, 0f, 2.5f, Color.argb(128, 0, 0, 0))
      canvas.drawText(scoreText, 190f, 626f, paint)
      paint.clearShadowLayer()
      text(14f, heavy, muted)
      canvas.drawText("${m.optString("overs").substringBefore(" / ")} Overs", 190f, 654f, paint)
    }
    // Gold dividers.
    fill(Color.argb(102, 227, 179, 65))
    for (dx in floatArrayOf(344f, 608f, 868f, 1012f, 1068f)) {
      canvas.drawRect(RectF(dx, 586f, dx + 1f, 662f), paint)
    }
    // The batters.
    val batters = m.optJSONArray("batters")
    for (i in 0 until (batters?.length() ?: 0)) {
      val b = batters!!.getJSONObject(i)
      val y = 610f + i * 38f
      if (b.optBoolean("onStrike")) {
        fill(tc)
        val tri = Path()
        tri.moveTo(356f, y - 9f)
        tri.lineTo(356f, y - 1f)
        tri.lineTo(363f, y - 5f)
        tri.close()
        canvas.drawPath(tri, paint)
      }
      text(17f, heavy, white)
      val nm = b.optString("name").uppercase()
      canvas.drawText(fit(nm, 168f), 374f, y, paint)
      text(12.5f, heavy, muted, Paint.Align.RIGHT)
      canvas.drawText("(${b.optInt("balls")})", 600f, y, paint)
      val bw = paint.measureText("(${b.optInt("balls")})")
      text(17.5f, heavy, white, Paint.Align.RIGHT)
      canvas.drawText(b.optInt("runs").toString(), 600f - bw - 7f, y, paint)
      if (i == 0 && (batters?.length() ?: 0) > 1) {
        fill(Color.argb(36, 255, 255, 255))
        canvas.drawRect(RectF(356f, 626f, 600f, 627f), paint)
      }
    }
    // The raised This Over tab + the over's balls.
    fill(tc)
    paint.shader = LinearGradient(0f, 544f, 0f, 574f, shade(tc, 0.15f), tc, Shader.TileMode.CLAMP)
    canvas.drawRoundRect(RectF(682f, 544f, 818f, 576f), 9f, 9f, paint)
    paint.shader = null
    fill(gold)
    canvas.drawRect(RectF(682f, 572f, 818f, 574f), paint)
    text(15f, heavy, white, Paint.Align.CENTER)
    canvas.drawText("THIS OVER", 750f, 566f, paint)
    val chips = m.optJSONArray("chips")
    val nChips = chips?.length() ?: 0
    if (nChips > 0) {
      // Every ball of the over (wides included), one row inside the zone:
      // spacing and disc shrink as the over stretches.
      val spacing = if (nChips > 1) min(37f, 208f / (nChips - 1)) else 37f
      val radius = min(16f, spacing / 2f - 2f).coerceAtLeast(9f)
      var ccx = 750f - (nChips - 1) * spacing / 2f
      for (i in 0 until nChips) {
        ballDisc(chips!!.getJSONObject(i), ccx, 628f, radius, i == nChips - 1, Color.argb(41, 0, 0, 0), p)
        ccx += spacing
      }
    }
    // The bowler block.
    val bowler = m.optJSONObject("bowler")
    disc3d(892f, 600f, 10f, oc, m.optString("opponent"), optStr(m, "opponentLogo"), logoOppBmp)
    text(15.5f, heavy, white)
    canvas.drawText(fit((bowler?.optString("name") ?: optStr(m, "opponentName") ?: "").uppercase(), 94f), 910f, 608f, paint)
    if (bowler != null) {
      text(15f, heavy, white)
      canvas.drawText(bowler.optString("figures"), 880f, 646f, paint)
    }
    // CRR + RRR cells.
    text(10f, heavy, muted, Paint.Align.CENTER)
    canvas.drawText(crrLabel, 1041f, 604f, paint)
    text(17f, heavy, white, Paint.Align.CENTER)
    canvas.drawText(fit(crrValue, 46f), 1041f, 634f, paint)
    text(10f, heavy, gold, Paint.Align.CENTER)
    canvas.drawText(rrrLabel, 1094f, 604f, paint)
    text(17f, heavy, white, Paint.Align.CENTER)
    canvas.drawText(fit(rrrValue, 40f), 1094f, 634f, paint)
    // The hanging Target tab. It grows with its text (a long toss line) but
    // never past the bar's span, and the text shrinks to fit inside it
    // instead of spilling out of both sides (FAISAL, 2026-12-11).
    text(16f, heavy, gold, Paint.Align.CENTER)
    val hangTextW = paint.measureText(hangText)
    val hangW = (hangTextW + 44f).coerceIn(164f, 700f)
    val hangX = 750f - hangW / 2f
    val hang = Path()
    hang.moveTo(hangX, 678f)
    hang.lineTo(hangX + hangW, 678f)
    hang.lineTo(hangX + hangW - 18f, 704f)
    hang.lineTo(hangX + 18f, 704f)
    hang.close()
    fill(Color.rgb(10, 15, 22))
    canvas.drawPath(hang, paint)
    paint.style = Paint.Style.STROKE
    paint.strokeWidth = 1.4f
    paint.color = gold
    canvas.drawPath(hang, paint)
    paint.style = Paint.Style.FILL
    if (hangTextW > hangW - 44f && hangTextW > 0f) {
      text(16f * (hangW - 44f) / hangTextW, heavy, gold, Paint.Align.CENTER)
    }
    canvas.drawText(fit(hangText, hangW - 40f), 750f, 698f, paint)
    return 532f
  }

  /** A Cyberpunk end plate (native): a skewed parallelogram in the team
   * colour, ringed with neon, the badge at its centre. */
  private fun cyberPlate(x: Float, y: Float, colour: Int, neon: Int, short: String, logo: String?, bmp: Bitmap?) {
    fill(colour)
    val path = Path().apply {
      moveTo(x + 12f, y)
      lineTo(x + 84f, y)
      lineTo(x + 72f, y + 88f)
      lineTo(x, y + 88f)
      close()
    }
    canvas.drawPath(path, paint)
    paint.style = Paint.Style.STROKE
    paint.strokeWidth = 2f
    fill(neon)
    canvas.drawPath(path, paint)
    paint.style = Paint.Style.FILL
    disc3d(x + 42f, y + 44f, 27f, colour, short, logo, bmp)
  }

  /**
   * Cyberpunk (30-design batch, 2026-12-09): a dark gunmetal bar lit by
   * neon — cyan borders and glowing numerals, pink under-rules and chase
   * lighting, angular plates at the ends in the teams' colours ringed
   * with neon. The score and fact values are drawn RAISED (dark offset
   * underlay + glow) per FAISAL's big-and-raised type rule. Mirrors
   * Cyberpunk in ScoreBar.tsx.
   */
  private fun drawCyberpunk(m: JSONObject): Float {
    val p = m.optJSONObject("palette") ?: return 0f
    val muted = color(p.optString("muted"), Color.rgb(155, 163, 180))
    val cyan = Color.rgb(0, 240, 255)
    val pink = Color.rgb(255, 46, 136)
    val team = m.optJSONObject("team")
    val teamColour = color(team?.optString("colour"), Color.RED)
    val oppColour = color(m.optString("opponentColour"), Color.RED)
    val tc = broadcast(teamColour)
    val oc = broadcast(oppColour)

    // The gunmetal bar with a neon cast glow.
    fill(color(p.optString("bg"), Color.rgb(11, 11, 18)))
    paint.setShadowLayer(22f, 0f, 6f, Color.argb(102, 0, 240, 255))
    canvas.drawRoundRect(RectF(46f, 532f, 1234f, 708f), 8f, 8f, paint)
    paint.clearShadowLayer()
    strokeRoundRect(RectF(46f, 532f, 1234f, 708f), 8f, Color.argb(128, 0, 240, 255), 1.5f)
    // Top row: plate | score | fact | fielding | plate.
    cyberPlate(58f, 544f, tc, cyan, team?.optString("short") ?: "", team?.optString("logo"), logoTeamBmp)
    val zone = RectF(156f, 544f, 516f, 632f)
    val ev = flipEvent(m)
    if (ev != null) {
      canvas.save()
      canvas.clipPath(Path().apply { addRoundRect(zone, 4f, 4f, Path.Direction.CW) })
      flipWord(zone, ev)
      canvas.restore()
    } else {
      fill(Color.rgb(22, 22, 31))
      canvas.drawRect(zone, paint)
      fill(cyan)
      canvas.drawRect(RectF(156f, 544f, 158f, 632f), paint)
      text(11f, heavy, cyan)
      canvas.drawText(fit((team?.optString("name") ?: "").uppercase(), 320f), 172f, 574f, paint)
      val scoreText = m.optString("score").replace('-', '/')
      // Raised: a dark underlay offset below, the glowing white on top.
      text(44f, heavy, Color.argb(153, 0, 0, 0))
      canvas.drawText(scoreText, 172f, 618f, paint)
      text(44f, heavy, Color.WHITE)
      paint.setShadowLayer(13f, 0f, 0f, Color.argb(191, 0, 240, 255))
      canvas.drawText(scoreText, 172f, 616f, paint)
      paint.clearShadowLayer()
      val sw = paint.measureText(scoreText)
      text(13.5f, heavy, pink)
      canvas.drawText("${m.optString("overs").substringBefore(" / ")} OV", 172f + sw + 8f, 616f, paint)
      fill(pink)
      paint.setShadowLayer(6f, 0f, 0f, pink)
      canvas.drawRect(RectF(172f, 624f, 472f, 626.5f), paint)
      paint.clearShadowLayer()
    }
    // The neon fact cell.
    val bannerS = optStr(m, "banner")
    val chase = !m.isNull("target") && bannerS != null
    fill(Color.rgb(16, 16, 24))
    canvas.drawRect(RectF(532f, 544f, 852f, 632f), paint)
    strokeRoundRect(RectF(532f, 544f, 852f, 632f), 0f, if (chase) Color.argb(140, 255, 46, 136) else Color.argb(102, 0, 240, 255), 1f)
    run {
      var label = ""
      var value = ""
      var sub: String? = null
      if (chase) {
        label = "TARGET ${m.optInt("target")}"
        value = bannerS!!.uppercase()
        val facts = m.optJSONArray("facts")
        if (facts != null) {
          for (i in 0 until facts.length()) {
            val fj = facts.getJSONObject(i)
            if (fj.optString("key") == "rrr") {
              sub = "RRR ${fj.optString("value")}"
              break
            }
          }
        }
      } else {
        val winF = rotFacts(m, 1)
        val f0 = if (winF != null && winF.length() > 0) winF.getJSONObject(0) else null
        if (f0 != null) {
          label = f0.optString("label").uppercase()
          value = f0.optString("value").uppercase()
        } else {
          val strip = m.optJSONArray("strip")
          val s0 = if (strip != null && strip.length() > 0) strip.getJSONObject(0).optString("text") else ""
          if (s0.isNotEmpty()) {
            label = "LIVE"
            value = s0.uppercase()
          } else {
            label = "MATCH"
            value = "${(team?.optString("short") ?: "").uppercase()} v ${m.optString("opponent").uppercase()}"
          }
        }
      }
      text(10.5f, heavy, if (chase) pink else cyan)
      val lf = fit(label, 170f)
      canvas.drawText(lf, 548f, 574f, paint)
      if (sub != null) {
        text(10.5f, heavy, pink)
        canvas.drawText(fit(sub, 110f), 548f + paint.measureText(lf) + 10f, 574f, paint)
      }
      var vs = 36f
      text(vs, heavy, Color.WHITE)
      while (vs > 17f && paint.measureText(value) > 288f) {
        vs -= 1.5f
        text(vs, heavy, Color.WHITE)
      }
      text(vs, heavy, Color.argb(153, 0, 0, 0))
      canvas.drawText(fit(value, 288f), 548f, 618f, paint)
      text(vs, heavy, Color.WHITE)
      paint.setShadowLayer(11f, 0f, 0f, if (chase) Color.argb(166, 255, 46, 136) else Color.argb(153, 0, 240, 255))
      canvas.drawText(fit(value, 288f), 548f, 616f, paint)
      paint.clearShadowLayer()
    }
    text(14f, heavy, Color.WHITE)
    canvas.drawText(fit((optStr(m, "opponentName") ?: "").uppercase(), 150f), 868f, 584f, paint)
    text(11.5f, heavy, muted)
    val oppScore = optStr(m, "opponentScore")
    canvas.drawText(if (oppScore != null) "$oppScore (${optStr(m, "opponentOvers") ?: ""})" else "YET TO BAT", 868f, 606f, paint)
    cyberPlate(1056f, 544f, oc, pink, m.optString("opponent"), optStr(m, "opponentLogo"), logoOppBmp)
    // The neon divider and the bottom row.
    fill(Color.argb(77, 0, 240, 255))
    canvas.drawRect(RectF(58f, 643f, 1222f, 644f), paint)
    val batters = m.optJSONArray("batters")
    for (i in 0 until (batters?.length() ?: 0)) {
      val b = batters!!.getJSONObject(i)
      val y = 676f + i * 23f
      text(15.5f, heavy, Color.WHITE)
      val nm = b.optString("name").uppercase() + if (b.optBoolean("onStrike")) " *" else ""
      canvas.drawText(fit(nm, 380f), 62f, y, paint)
      text(12f, heavy, muted, Paint.Align.RIGHT)
      canvas.drawText("(${b.optInt("balls")})", 690f, y, paint)
      val bw = paint.measureText("(${b.optInt("balls")})")
      text(16.5f, heavy, Color.WHITE, Paint.Align.RIGHT)
      canvas.drawText(b.optInt("runs").toString(), 690f - bw - 8f, y, paint)
    }
    fill(Color.argb(89, 255, 46, 136))
    canvas.drawRect(RectF(706f, 656f, 707f, 696f), paint)
    text(8.5f, heavy, pink)
    canvas.drawText("BOWLING", 722f, 666f, paint)
    val bowler = m.optJSONObject("bowler")
    val bn = fit((bowler?.optString("name") ?: optStr(m, "opponentName") ?: "").uppercase(), 300f)
    text(15.5f, heavy, Color.WHITE)
    canvas.drawText(bn, 722f, 690f, paint)
    if (bowler != null) {
      val bw2 = paint.measureText(bn)
      text(14.5f, heavy, cyan)
      canvas.drawText(bowler.optString("figures"), 722f + bw2 + 10f, 690f, paint)
    }
    val chips = m.optJSONArray("chips")
    val nChips = chips?.length() ?: 0
    val shown = min(nChips, 6)
    var ccx = 1080f
    for (i in max(0, nChips - shown) until nChips) {
      ballDisc(chips!!.getJSONObject(i), ccx, 678f, 8.5f, i == nChips - 1, Color.argb(41, 255, 255, 255), p)
      ccx += 20f
    }
    return 532f
  }

  /** A Memphis block (native): solid black twin offset down-right, the
   * colour block with a black edge on top. */
  private fun memphisBlock(x: Float, y: Float, w: Float, h: Float, bg: Int) {
    fill(Color.rgb(29, 29, 27))
    canvas.drawRoundRect(RectF(x + 5f, y + 5f, x + w + 5f, y + h + 5f), 13f, 13f, paint)
    fill(bg)
    canvas.drawRoundRect(RectF(x, y, x + w, y + h), 13f, 13f, paint)
    strokeRoundRect(RectF(x, y, x + w, y + h), 13f, Color.rgb(29, 29, 27), 2.5f)
  }

  /**
   * Memphis Design (30-design batch, 2026-12-09): a warm cream stage with
   * confetti geometry in the gaps, the play in bold blocks with black
   * edges and hard offset shadows — score in the batting colour, the
   * fact in coral, the players in white blocks. Mirrors Memphis in
   * ScoreBar.tsx.
   */
  private fun drawMemphis(m: JSONObject): Float {
    val p = m.optJSONObject("palette") ?: return 0f
    val ink = color(p.optString("text"), Color.rgb(29, 29, 27))
    val muted = color(p.optString("muted"), Color.rgb(107, 98, 89))
    val coral = Color.rgb(255, 89, 100)
    val team = m.optJSONObject("team")
    val teamColour = color(team?.optString("colour"), Color.RED)
    val oppColour = color(m.optString("opponentColour"), Color.RED)
    val tc = broadcast(teamColour)
    val oc = broadcast(oppColour)

    // The cream stage.
    fill(color(p.optString("bg"), Color.rgb(255, 243, 224)))
    paint.setShadowLayer(18f, 0f, 9f, Color.argb(128, 0, 0, 0))
    canvas.drawRoundRect(RectF(46f, 532f, 1234f, 708f), 18f, 18f, paint)
    paint.clearShadowLayer()
    // Confetti in the stage's gaps.
    fun dot(x: Float, y: Float, r: Float, c: Int) {
      fill(c)
      canvas.drawCircle(x, y, r, paint)
    }
    fun ringC(x: Float, y: Float, r: Float, c: Int) {
      paint.style = Paint.Style.STROKE
      paint.strokeWidth = 3f
      fill(c)
      canvas.drawCircle(x, y, r, paint)
      paint.style = Paint.Style.FILL
    }
    fun triC(x: Float, y: Float, c: Int) {
      fill(c)
      val path = Path().apply {
        moveTo(x, y - 8f)
        lineTo(x + 8f, y + 6f)
        lineTo(x - 8f, y + 6f)
        close()
      }
      canvas.drawPath(path, paint)
    }
    dot(880f, 539f, 6.5f, Color.rgb(46, 196, 182))
    dot(560f, 541f, 4.5f, Color.rgb(255, 197, 61))
    ringC(300f, 540f, 8f, coral)
    triC(700f, 541f, Color.rgb(37, 99, 168))
    dot(240f, 702f, 4f, coral)
    ringC(1010f, 701f, 6.5f, Color.rgb(46, 196, 182))
    triC(620f, 702f, Color.rgb(255, 197, 61))
    // Top row blocks.
    memphisBlock(58f, 544f, 88f, 88f, Color.WHITE)
    disc3d(102f, 588f, 30f, teamColour, team?.optString("short") ?: "", team?.optString("logo"), logoTeamBmp)
    val zone = RectF(159f, 544f, 519f, 632f)
    val ev = flipEvent(m)
    if (ev != null) {
      canvas.save()
      canvas.clipPath(Path().apply { addRoundRect(zone, 13f, 13f, Path.Direction.CW) })
      flipWord(zone, ev)
      canvas.restore()
      strokeRoundRect(zone, 13f, Color.rgb(29, 29, 27), 2.5f)
    } else {
      memphisBlock(159f, 544f, 360f, 88f, tc)
      val inkTc = readableOn(tc)
      text(11.5f, heavy, inkTc)
      canvas.drawText(fit((team?.optString("name") ?: "").uppercase(), 320f), 175f, 574f, paint)
      val scoreText = m.optString("score").replace('-', '/')
      text(44f, heavy, inkTc)
      canvas.drawText(scoreText, 175f, 616f, paint)
      val sw = paint.measureText(scoreText)
      text(13.5f, heavy, inkTc)
      canvas.drawText("${m.optString("overs").substringBefore(" / ")} OV", 175f + sw + 8f, 616f, paint)
    }
    // The coral fact block.
    memphisBlock(532f, 544f, 320f, 88f, coral)
    run {
      var label = ""
      var value = ""
      var sub: String? = null
      val bannerS = optStr(m, "banner")
      if (!m.isNull("target") && bannerS != null) {
        label = "TARGET ${m.optInt("target")}"
        value = bannerS.uppercase()
        val facts = m.optJSONArray("facts")
        if (facts != null) {
          for (i in 0 until facts.length()) {
            val fj = facts.getJSONObject(i)
            if (fj.optString("key") == "rrr") {
              sub = "RRR ${fj.optString("value")}"
              break
            }
          }
        }
      } else {
        val winF = rotFacts(m, 1)
        val f0 = if (winF != null && winF.length() > 0) winF.getJSONObject(0) else null
        if (f0 != null) {
          label = f0.optString("label").uppercase()
          value = f0.optString("value").uppercase()
        } else {
          val strip = m.optJSONArray("strip")
          val s0 = if (strip != null && strip.length() > 0) strip.getJSONObject(0).optString("text") else ""
          if (s0.isNotEmpty()) {
            label = "LIVE"
            value = s0.uppercase()
          } else {
            label = "MATCH"
            value = "${(team?.optString("short") ?: "").uppercase()} v ${m.optString("opponent").uppercase()}"
          }
        }
      }
      text(10.5f, heavy, Color.argb(217, 255, 255, 255))
      val lf = fit(label, 170f)
      canvas.drawText(lf, 548f, 574f, paint)
      if (sub != null) {
        text(10.5f, heavy, Color.argb(191, 255, 255, 255))
        canvas.drawText(fit(sub, 110f), 548f + paint.measureText(lf) + 10f, 574f, paint)
      }
      var vs = 38f
      text(vs, heavy, Color.WHITE)
      while (vs > 18f && paint.measureText(value) > 288f) {
        vs -= 1.5f
        text(vs, heavy, Color.WHITE)
      }
      canvas.drawText(fit(value, 288f), 548f, 616f, paint)
    }
    memphisBlock(865f, 544f, 178f, 88f, Color.WHITE)
    text(14.5f, heavy, ink)
    canvas.drawText(fit((optStr(m, "opponentName") ?: "").uppercase(), 148f), 879f, 584f, paint)
    text(11.5f, heavy, muted)
    val oppScore = optStr(m, "opponentScore")
    canvas.drawText(if (oppScore != null) "$oppScore (${optStr(m, "opponentOvers") ?: ""})" else "YET TO BAT", 879f, 606f, paint)
    memphisBlock(1056f, 544f, 88f, 88f, Color.WHITE)
    disc3d(1100f, 588f, 30f, oc, m.optString("opponent"), optStr(m, "opponentLogo"), logoOppBmp)
    // Bottom row: batters and bowler in white blocks.
    memphisBlock(58f, 645f, 640f, 56f, Color.WHITE)
    val batters = m.optJSONArray("batters")
    for (i in 0 until (batters?.length() ?: 0)) {
      val b = batters!!.getJSONObject(i)
      val y = 668f + i * 24f
      text(15.5f, heavy, ink)
      val nm = b.optString("name").uppercase() + if (b.optBoolean("onStrike")) " *" else ""
      canvas.drawText(fit(nm, 380f), 74f, y, paint)
      text(12f, heavy, muted, Paint.Align.RIGHT)
      canvas.drawText("(${b.optInt("balls")})", 682f, y, paint)
      val bw = paint.measureText("(${b.optInt("balls")})")
      text(16.5f, heavy, ink, Paint.Align.RIGHT)
      canvas.drawText(b.optInt("runs").toString(), 682f - bw - 8f, y, paint)
    }
    memphisBlock(711f, 645f, 509f, 56f, Color.WHITE)
    text(8.5f, heavy, coral)
    canvas.drawText("BOWLING", 727f, 662f, paint)
    val bowler = m.optJSONObject("bowler")
    val bn = fit((bowler?.optString("name") ?: optStr(m, "opponentName") ?: "").uppercase(), 300f)
    text(15.5f, heavy, ink)
    canvas.drawText(bn, 727f, 684f, paint)
    if (bowler != null) {
      val bw2 = paint.measureText(bn)
      text(14.5f, heavy, coral)
      canvas.drawText(bowler.optString("figures"), 727f + bw2 + 10f, 684f, paint)
    }
    val chips = m.optJSONArray("chips")
    val nChips = chips?.length() ?: 0
    val shown = min(nChips, 6)
    var ccx = 1020f
    for (i in max(0, nChips - shown) until nChips) {
      ballDisc(chips!!.getJSONObject(i), ccx, 676f, 8.5f, i == nChips - 1, Color.argb(41, 29, 29, 27), p)
      ccx += 20f
    }
    return 532f
  }

  /**
   * Swiss Style (30-design batch, 2026-12-09): a precise grid — a white
   * slab raised on a grey backing plate, hairline rules dividing badge,
   * score, fact and fielding blocks over a batters/bowler row, black
   * grotesque type, red only where it means something. Mirrors Swiss in
   * ScoreBar.tsx.
   */
  private fun drawSwiss(m: JSONObject): Float {
    val team = m.optJSONObject("team")
    val teamColour = color(team?.optString("colour"), Color.RED)
    val oppColour = color(m.optString("opponentColour"), Color.RED)
    val ink = Color.rgb(17, 17, 17)
    val muted = Color.rgb(90, 90, 90)
    val red = Color.rgb(227, 6, 19)
    val hair = Color.argb(41, 17, 17, 17)

    // The grey backing plate, offset down-right; the white slab on it.
    fill(Color.rgb(216, 216, 210))
    canvas.drawRoundRect(RectF(52f, 549f, 1240f, 699f), 3f, 3f, paint)
    fill(Color.WHITE)
    paint.setShadowLayer(16f, 0f, 8f, Color.argb(128, 0, 0, 0))
    canvas.drawRoundRect(RectF(46f, 542f, 1234f, 692f), 3f, 3f, paint)
    paint.clearShadowLayer()
    // Top row: badge frame | score | fact | fielding.
    strokeRoundRect(RectF(62f, 566f, 126f, 630f), 0f, hair, 1f)
    disc3d(94f, 598f, 27f, teamColour, team?.optString("short") ?: "", team?.optString("logo"), logoTeamBmp)
    fill(hair)
    canvas.drawRect(RectF(140f, 554f, 141f, 642f), paint)
    val zone = RectF(156f, 554f, 486f, 642f)
    val ev = flipEvent(m)
    if (ev != null) {
      canvas.save()
      canvas.clipPath(Path().apply { addRoundRect(zone, 2f, 2f, Path.Direction.CW) })
      flipWord(zone, ev)
      canvas.restore()
    } else {
      text(11.5f, heavy, ink)
      canvas.drawText(fit((team?.optString("name") ?: "").uppercase(), 300f), 156f, 574f, paint)
      val scoreText = m.optString("score").replace('-', '/')
      text(44f, heavy, ink)
      canvas.drawText(scoreText, 156f, 616f, paint)
      val sw = paint.measureText(scoreText)
      text(13.5f, heavy, muted)
      canvas.drawText("${m.optString("overs").substringBefore(" / ")} OV", 156f + sw + 8f, 616f, paint)
      fill(red)
      canvas.drawRect(RectF(156f, 624f, 456f, 628f), paint)
    }
    fill(hair)
    canvas.drawRect(RectF(502f, 554f, 503f, 642f), paint)
    // The fact block.
    run {
      var label = ""
      var value = ""
      var sub: String? = null
      val bannerS = optStr(m, "banner")
      if (!m.isNull("target") && bannerS != null) {
        label = "TARGET ${m.optInt("target")}"
        value = bannerS.uppercase()
        val facts = m.optJSONArray("facts")
        if (facts != null) {
          for (i in 0 until facts.length()) {
            val fj = facts.getJSONObject(i)
            if (fj.optString("key") == "rrr") {
              sub = "RRR ${fj.optString("value")}"
              break
            }
          }
        }
      } else {
        val winF = rotFacts(m, 1)
        val f0 = if (winF != null && winF.length() > 0) winF.getJSONObject(0) else null
        if (f0 != null) {
          label = f0.optString("label").uppercase()
          value = f0.optString("value").uppercase()
        } else {
          val strip = m.optJSONArray("strip")
          val s0 = if (strip != null && strip.length() > 0) strip.getJSONObject(0).optString("text") else ""
          if (s0.isNotEmpty()) {
            label = "LIVE"
            value = s0.uppercase()
          } else {
            label = "MATCH"
            value = "${(team?.optString("short") ?: "").uppercase()} v ${m.optString("opponent").uppercase()}"
          }
        }
      }
      text(10.5f, heavy, red)
      var lx = 518f
      val lf = fit(label, 170f)
      canvas.drawText(lf, lx, 574f, paint)
      lx += paint.measureText(lf) + 10f
      if (sub != null) {
        val sf = fit(sub, 110f)
        canvas.drawText(sf, lx, 574f, paint)
        lx += paint.measureText(sf) + 10f
      }
      val title = optStr(m, "title")
      if (title != null) {
        text(10.5f, heavy, muted)
        canvas.drawText(fit(title.uppercase(), 130f), lx, 574f, paint)
      }
      var vs = 36f
      text(vs, heavy, ink)
      while (vs > 17f && paint.measureText(value) > 320f) {
        vs -= 1.5f
        text(vs, heavy, ink)
      }
      canvas.drawText(fit(value, 320f), 518f, 616f, paint)
    }
    fill(hair)
    canvas.drawRect(RectF(862f, 554f, 863f, 642f), paint)
    text(13f, heavy, ink, Paint.Align.RIGHT)
    canvas.drawText(fit((optStr(m, "opponentName") ?: "").uppercase(), 130f), 1150f, 588f, paint)
    text(11.5f, heavy, muted, Paint.Align.RIGHT)
    val oppScore = optStr(m, "opponentScore")
    canvas.drawText(if (oppScore != null) "$oppScore (${optStr(m, "opponentOvers") ?: ""})" else "YET TO BAT", 1150f, 608f, paint)
    strokeRoundRect(RectF(1162f, 570f, 1218f, 626f), 0f, hair, 1f)
    disc3d(1190f, 598f, 24f, oppColour, m.optString("opponent"), optStr(m, "opponentLogo"), logoOppBmp)
    // The rule between the rows.
    fill(hair)
    canvas.drawRect(RectF(62f, 652f, 1218f, 653f), paint)
    // Bottom row: batters | bowler.
    val batters = m.optJSONArray("batters")
    for (i in 0 until (batters?.length() ?: 0)) {
      val b = batters!!.getJSONObject(i)
      val y = 678f + i * 24f
      val onStrike = b.optBoolean("onStrike")
      text(15.5f, heavy, ink)
      val nm = b.optString("name").uppercase() + if (onStrike) " *" else ""
      val nmf = fit(nm, 300f)
      canvas.drawText(nmf, 62f, y, paint)
      val nw = paint.measureText(nmf)
      text(16.5f, heavy, ink)
      val runsS = b.optInt("runs").toString()
      canvas.drawText(runsS, 62f + nw + 10f, y, paint)
      val rw = paint.measureText(runsS)
      text(12f, heavy, muted)
      canvas.drawText("(${b.optInt("balls")})", 62f + nw + 10f + rw + 6f, y, paint)
    }
    fill(hair)
    canvas.drawRect(RectF(700f, 662f, 701f, 692f), paint)
    text(8.5f, heavy, red)
    canvas.drawText("B O W L I N G", 716f, 672f, paint)
    val bowler = m.optJSONObject("bowler")
    val bn = fit((bowler?.optString("name") ?: optStr(m, "opponentName") ?: "").uppercase(), 300f)
    text(15.5f, heavy, ink)
    canvas.drawText(bn, 716f, 692f, paint)
    if (bowler != null) {
      val bw = paint.measureText(bn)
      text(14.5f, heavy, ink)
      canvas.drawText(bowler.optString("figures"), 716f + bw + 10f, 692f, paint)
    }
    return 542f
  }

  private fun drawBento(m: JSONObject): Float {
    val p = m.optJSONObject("palette") ?: return 0f
    val bg = colorCss(p.optString("bg"), Color.rgb(233, 235, 239))
    val ink = color(p.optString("text"), Color.rgb(23, 26, 33))
    val muted = color(p.optString("muted"), Color.rgb(92, 98, 112))
    val accent = color(p.optString("accent"), Color.rgb(194, 78, 2))
    val team = m.optJSONObject("team")
    val teamColour = color(team?.optString("colour"), Color.RED)
    val oppColour = color(m.optString("opponentColour"), Color.RED)
    val tc = broadcast(teamColour)
    val oc = broadcast(oppColour)
    val inkTc = readableOn(tc)
    val white = Color.WHITE

    // The backing plate.
    fill(Color.argb(90, 0, 0, 0))
    canvas.drawRoundRect(RectF(40f, 531f, 1240f, 719f), 18f, 18f, paint)
    fill(bg)
    canvas.drawRoundRect(RectF(40f, 524f, 1240f, 712f), 18f, 18f, paint)

    bentoBadge(52f, 536f, 84f, teamColour, team?.optString("short") ?: "", team?.optString("logo"), logoTeamBmp)
    val ev = flipEvent(m)
    if (ev != null) {
      bentoTile(144f, 536f, 300f, 84f, color(ev.optString("colour"), Color.rgb(215, 38, 61)))
      val zone = RectF(144f, 536f, 444f, 620f)
      canvas.save()
      canvas.clipPath(Path().apply { addRoundRect(zone, 13f, 13f, Path.Direction.CW) })
      flipWord(zone, ev)
      canvas.restore()
    } else {
      bentoTile(144f, 536f, 300f, 84f, tc)
      text(12f, heavy, inkTc)
      paint.alpha = 217
      canvas.drawText(fit((team?.optString("name") ?: "").uppercase(), 268f), 160f, 564f, paint)
      paint.alpha = 255
      val scoreText = m.optString("score").replace('-', '/')
      text(44f, heavy, inkTc)
      canvas.drawText(scoreText, 158f, 610f, paint)
      val sw = paint.measureText(scoreText)
      text(13.5f, heavy, inkTc)
      canvas.drawText("${m.optString("overs").substringBefore(" / ")} OV", 160f + sw + 8f, 610f, paint)
    }
    // The info tile: TARGET in a chase, a rotating fact otherwise.
    bentoTile(452f, 536f, 388f, 84f, white)
    if (!m.isNull("target")) {
      text(10.5f, heavy, muted)
      canvas.drawText("TARGET", 468f, 562f, paint)
      val targetText = m.optInt("target").toString()
      text(37f, heavy, ink)
      canvas.drawText(targetText, 466f, 604f, paint)
      val tw = paint.measureText(targetText)
      val facts = m.optJSONArray("facts")
      if (facts != null) {
        for (i in 0 until facts.length()) {
          val f = facts.getJSONObject(i)
          if (f.optString("key") == "need") {
            text(15.5f, heavy, accent)
            canvas.drawText(fit(f.optString("text"), 824f - (482f + tw)), 482f + tw, 578f, paint)
            break
          }
        }
      }
      val crr = optStr(m, "crr")
      if (crr != null) {
        text(12.5f, heavy, muted)
        canvas.drawText("CRR $crr", 482f + tw, 602f, paint)
      }
    } else {
      val title = optStr(m, "title")
      if (title != null) {
        text(10.5f, heavy, muted)
        canvas.drawText(fit(title.uppercase(), 356f), 468f, 560f, paint)
        factLine(m, 1, 468f, 598f, 20f, ink, ink, 824f)
      } else {
        factLine(m, 1, 468f, 592f, 20f, ink, ink, 824f)
      }
      val banner = optStr(m, "banner")
      if (banner != null) {
        text(11.5f, heavy, accent)
        canvas.drawText(fit(banner.uppercase(), 356f), 468f, 617f, paint)
      }
    }
    // The fielding tile and badge.
    bentoTile(848f, 536f, 288f, 84f, white)
    text(9.5f, heavy, muted)
    canvas.drawText("FIELDING", 864f, 560f, paint)
    text(17f, heavy, ink)
    canvas.drawText(fit((optStr(m, "opponentName") ?: "").uppercase(), 256f), 864f, 584f, paint)
    text(12.5f, heavy, muted)
    canvas.drawText(if (!m.isNull("opponentScore")) "${m.optString("opponentScore")} (${optStr(m, "opponentOvers") ?: ""})" else "YET TO BAT", 864f, 606f, paint)
    bentoBadge(1144f, 536f, 84f, oppColour, m.optString("opponent"), optStr(m, "opponentLogo"), logoOppBmp)
    // The bottom tiles: batters, bowler.
    bentoTile(52f, 628f, 690f, 72f, white)
    val batters = m.optJSONArray("batters")
    for (i in 0 until (batters?.length() ?: 0)) {
      val b = batters!!.getJSONObject(i)
      val y = 657f + i * 26f
      val nm = fit(b.optString("name").uppercase(), 470f)
      text(18f, heavy, ink)
      canvas.drawText(nm, 68f, y, paint)
      val nw = paint.measureText(nm)
      if (b.optBoolean("onStrike")) {
        text(18f, heavy, accent)
        canvas.drawText(" *", 68f + nw, y, paint)
      }
      text(14f, heavy, muted, Paint.Align.RIGHT)
      canvas.drawText("(${b.optInt("balls")})", 726f, y, paint)
      val bw = paint.measureText("(${b.optInt("balls")})")
      text(19f, heavy, ink, Paint.Align.RIGHT)
      canvas.drawText(b.optInt("runs").toString(), 726f - bw - 8f, y, paint)
    }
    bentoTile(750f, 628f, 478f, 72f, white)
    text(9f, heavy, accent)
    canvas.drawText("BOWLING", 766f, 652f, paint)
    val bowler = m.optJSONObject("bowler")
    text(18f, heavy, ink)
    canvas.drawText(fit((bowler?.optString("name") ?: optStr(m, "opponentName") ?: "").uppercase(), 280f), 766f, 679f, paint)
    if (bowler != null) {
      text(17f, heavy, accent, Paint.Align.RIGHT)
      canvas.drawText(bowler.optString("figures"), 1212f, 679f, paint)
    }
    val chips = m.optJSONArray("chips")
    val nChips = chips?.length() ?: 0
    val shown = min(nChips, 6)
    var ccx = 774f
    for (i in max(0, nChips - shown) until nChips) {
      ballDisc(chips!!.getJSONObject(i), ccx, 692f, 8f, i == nChips - 1, Color.argb(41, 23, 26, 33), p)
      ccx += 20f
    }
    return 524f
  }

  /** A Y2K badge (native): the logo or initials in a chrome ring. */
  private fun chromeDisc(cx: Float, cy: Float, r: Float, colour: Int, short: String, logoPath: String?, resolved: Bitmap?) {
    gradRoundRect(RectF(cx - r, cy - r, cx + r, cy + r), r, Color.rgb(248, 250, 255), Color.rgb(154, 167, 189), Color.rgb(124, 138, 160))
    val ir = r - 3.5f
    val bmp = badgeBitmap(logoPath, resolved)
    if (bmp != null) {
      drawLogo(bmp, cx, cy, ir)
    } else {
      fill(colour)
      canvas.drawCircle(cx, cy, ir, paint)
      text(ir * 0.62f, heavy, readableOn(colour), Paint.Align.CENTER)
      canvas.drawText(fit(short.uppercase(), ir * 1.7f), cx, cy + ir * 0.24f, paint)
    }
    paint.reset()
    paint.isAntiAlias = true
  }

  /**
   * Y2K (30-design batch, 2026-12-09): a chrome frame around deep
   * space-blue glossy panels — silvered names and numbers, chrome-ringed
   * badges, an iridescent strip between the bar and the facts line.
   * Mirrors Y2k in ScoreBar.tsx.
   */
  private fun drawY2k(m: JSONObject): Float {
    val p = m.optJSONObject("palette") ?: return 0f
    val bg = colorCss(p.optString("bg"), Color.rgb(16, 19, 31))
    val panel = color(p.optString("panel"), Color.rgb(27, 33, 56))
    val ink = color(p.optString("text"), Color.WHITE)
    val muted = color(p.optString("muted"), Color.rgb(185, 194, 220))
    val accent = color(p.optString("accent"), Color.rgb(125, 249, 255))
    val team = m.optJSONObject("team")
    val teamColour = color(team?.optString("colour"), Color.RED)
    val oppColour = color(m.optString("opponentColour"), Color.RED)
    val oc = broadcast(oppColour)

    // The chrome frame and the space-blue inside.
    fill(Color.argb(115, 0, 0, 0))
    canvas.drawRoundRect(RectF(40f, 537f, 1240f, 655f), 14f, 14f, paint)
    gradRoundRect(RectF(40f, 530f, 1240f, 648f), 14f, Color.rgb(248, 250, 255), Color.rgb(154, 167, 189), Color.rgb(124, 138, 160))
    fill(bg)
    canvas.drawRoundRect(RectF(46f, 536f, 1234f, 642f), 11f, 11f, paint)
    chromeDisc(106f, 589f, 31f, teamColour, team?.optString("short") ?: "", team?.optString("logo"), logoTeamBmp)
    // The glossy score panel; the flip fills it.
    val ev = flipEvent(m)
    if (ev != null) {
      val zone = RectF(148f, 552f, 428f, 626f)
      fill(color(ev.optString("colour"), Color.rgb(215, 38, 61)))
      canvas.drawRoundRect(zone, 10f, 10f, paint)
      canvas.save()
      canvas.clipPath(Path().apply { addRoundRect(zone, 10f, 10f, Path.Direction.CW) })
      flipWord(zone, ev)
      canvas.restore()
    } else {
      fill(panel)
      canvas.drawRoundRect(RectF(148f, 552f, 428f, 626f), 10f, 10f, paint)
      canvas.save()
      canvas.clipPath(Path().apply { addRoundRect(RectF(148f, 552f, 428f, 626f), 10f, 10f, Path.Direction.CW) })
      fill(Color.argb(26, 255, 255, 255))
      canvas.drawRect(RectF(148f, 552f, 428f, 585f), paint)
      canvas.restore()
      strokeRoundRect(RectF(148f, 552f, 428f, 626f), 10f, Color.argb(102, 200, 215, 240), 1f)
      text(12f, heavy, Color.rgb(201, 214, 238))
      canvas.drawText(fit((team?.optString("name") ?: "").uppercase(), 250f), 164f, 578f, paint)
      val scoreText = m.optString("score").replace('-', '/')
      text(38f, heavy, Color.rgb(244, 248, 255))
      canvas.drawText(scoreText, 162f, 618f, paint)
      val sw = paint.measureText(scoreText)
      text(12.5f, heavy, muted)
      canvas.drawText("${m.optString("overs").substringBefore(" / ")} OV", 164f + sw + 8f, 618f, paint)
    }
    // The batters.
    val batters = m.optJSONArray("batters")
    for (i in 0 until (batters?.length() ?: 0)) {
      val b = batters!!.getJSONObject(i)
      val y = 584f + i * 28f
      var tx = 458f
      val nm = fit(b.optString("name").uppercase(), 240f)
      text(16f, heavy, if (b.optBoolean("onStrike")) ink else muted)
      canvas.drawText(nm, tx, y, paint)
      tx += paint.measureText(nm)
      if (b.optBoolean("onStrike")) {
        text(16f, heavy, accent)
        canvas.drawText(" *", tx, y, paint)
        tx += paint.measureText(" *")
      }
      text(17f, heavy, ink)
      canvas.drawText(" ${b.optInt("runs")}", tx, y, paint)
      tx += paint.measureText(" ${b.optInt("runs")}")
      text(13f, heavy, muted)
      canvas.drawText(" (${b.optInt("balls")})", tx, y, paint)
    }
    // Divider, bowler, opponent panel and disc.
    fill(Color.argb(89, 200, 215, 240))
    canvas.drawRect(RectF(828f, 562f, 829.5f, 614f), paint)
    val bowler = m.optJSONObject("bowler")
    text(16f, heavy, ink)
    canvas.drawText(fit((bowler?.optString("name") ?: optStr(m, "opponentName") ?: "").uppercase(), 190f), 846f, 584f, paint)
    if (bowler != null) {
      text(15.5f, heavy, accent)
      canvas.drawText(bowler.optString("figures"), 846f, 610f, paint)
    }
    val chips = m.optJSONArray("chips")
    val nChips = chips?.length() ?: 0
    val shown = min(nChips, 6)
    var ccx = 970f
    for (i in max(0, nChips - shown) until nChips) {
      ballDisc(chips!!.getJSONObject(i), ccx, 602f, 8f, i == nChips - 1, Color.argb(41, 255, 255, 255), p)
      ccx += 19f
    }
    fill(oc)
    canvas.drawRoundRect(RectF(1058f, 552f, 1162f, 626f), 10f, 10f, paint)
    text(12f, heavy, readableOn(oc))
    canvas.drawText(fit((optStr(m, "opponentName") ?: "").uppercase(), 82f), 1069f, 582f, paint)
    text(11.5f, heavy, readableOn(oc))
    paint.alpha = 230
    canvas.drawText(fit(if (!m.isNull("opponentScore")) "${m.optString("opponentScore")} (${optStr(m, "opponentOvers") ?: ""})" else "YET TO BAT", 84f), 1069f, 604f, paint)
    paint.alpha = 255
    chromeDisc(1198f, 589f, 23f, oppColour, m.optString("opponent"), optStr(m, "opponentLogo"), logoOppBmp)
    // The iridescent strip and the facts line.
    val rainbow = intArrayOf(Color.rgb(255, 113, 206), Color.rgb(255, 184, 107), Color.rgb(249, 248, 113), Color.rgb(107, 241, 120), Color.rgb(77, 232, 255), Color.rgb(185, 103, 255))
    for (i in 0 until 24) {
      fill(rainbow[i % rainbow.size])
      canvas.drawRect(RectF(46f + i * 49.5f, 652f, 46f + (i + 1) * 49.5f, 655f), paint)
    }
    factLine(m, 1, 50f, 678f, 13.5f, muted, ink, 920f)
    val banner = optStr(m, "banner")
    if (banner != null) {
      text(12.5f, heavy, accent, Paint.Align.RIGHT)
      canvas.drawText(banner.uppercase(), 1230f, 678f, paint)
    }
    return 530f
  }

  /** A retro-future badge (native): the logo or initials inside a double
   * ring — cream outside, teal inside. */
  private fun retroDisc(cx: Float, cy: Float, r: Float, colour: Int, short: String, logoPath: String?, resolved: Bitmap?) {
    fill(colour)
    canvas.drawCircle(cx, cy, r, paint)
    paint.reset()
    paint.isAntiAlias = true
    paint.style = Paint.Style.STROKE
    paint.strokeWidth = 3f
    paint.color = Color.rgb(255, 246, 229)
    canvas.drawCircle(cx, cy, r - 1.5f, paint)
    paint.strokeWidth = 2f
    paint.color = Color.rgb(27, 74, 71)
    canvas.drawCircle(cx, cy, r - 5.5f, paint)
    paint.style = Paint.Style.FILL
    val ir = r - 9f
    val bmp = badgeBitmap(logoPath, resolved)
    if (bmp != null) {
      drawLogo(bmp, cx, cy, ir)
    } else {
      text(ir * 0.66f, heavy, readableOn(colour), Paint.Align.CENTER)
      canvas.drawText(fit(short.uppercase(), ir * 1.75f), cx, cy + ir * 0.25f, paint)
    }
    paint.reset()
    paint.isAntiAlias = true
  }

  /**
   * Retrofuturism (30-design batch, 2026-12-09): a deep-teal capsule with
   * cream pinstripes and double-ringed badges — vintage-future broadcast
   * furniture — the score in glowing amber digital lettering, the facts
   * read out in a dark digital window, and a curved strip underneath for
   * the players. Mirrors RetroFuture in ScoreBar.tsx.
   */
  private fun drawRetroFuture(m: JSONObject): Float {
    val p = m.optJSONObject("palette") ?: return 0f
    val bg = colorCss(p.optString("bg"), Color.rgb(18, 51, 50))
    val panel = color(p.optString("panel"), Color.rgb(27, 74, 71))
    val ink = color(p.optString("text"), Color.rgb(255, 246, 229))
    val muted = color(p.optString("muted"), Color.rgb(168, 200, 190))
    val accent = color(p.optString("accent"), Color.rgb(255, 179, 71))
    val team = m.optJSONObject("team")
    val teamColour = color(team?.optString("colour"), Color.RED)
    val oppColour = color(m.optString("opponentColour"), Color.RED)

    // The teal capsule with its cream pinstripes.
    fill(Color.argb(102, 0, 0, 0))
    canvas.drawRoundRect(RectF(40f, 543f, 1240f, 635f), 46f, 46f, paint)
    gradRoundRect(RectF(40f, 536f, 1240f, 628f), 46f, panel, bg, shade(bg, -0.04f))
    fill(Color.argb(128, 255, 246, 229))
    canvas.drawRect(RectF(88f, 545f, 1192f, 546.5f), paint)
    canvas.drawRect(RectF(88f, 618f, 1192f, 619.5f), paint)
    retroDisc(112f, 582f, 33f, teamColour, team?.optString("short") ?: "", team?.optString("logo"), logoTeamBmp)
    // The score zone; the flip fills it.
    val ev = flipEvent(m)
    if (ev != null) {
      val zone = RectF(160f, 550f, 450f, 614f)
      fill(color(ev.optString("colour"), Color.rgb(215, 38, 61)))
      canvas.drawRoundRect(zone, 12f, 12f, paint)
      canvas.save()
      canvas.clipPath(Path().apply { addRoundRect(zone, 12f, 12f, Path.Direction.CW) })
      flipWord(zone, ev)
      canvas.restore()
    } else {
      text(12f, heavy, ink)
      canvas.drawText(fit((team?.optString("name") ?: "").uppercase(), 262f), 168f, 568f, paint)
      val scoreText = m.optString("score").replace('-', '/')
      text(42f, heavy, accent)
      paint.setShadowLayer(9f, 0f, 0f, Color.argb(140, 255, 179, 71))
      canvas.drawText(scoreText, 166f, 614f, paint)
      paint.clearShadowLayer()
      val sw = paint.measureText(scoreText)
      text(13f, heavy, ink)
      canvas.drawText("${m.optString("overs").substringBefore(" / ")} OV", 168f + sw + 9f, 614f, paint)
    }
    // The digital window with the facts in amber.
    fill(Color.rgb(10, 36, 34))
    canvas.drawRoundRect(RectF(478f, 556f, 838f, 608f), 9f, 9f, paint)
    wellLines(RectF(478f, 556f, 838f, 608f), 9f)
    factLine(m, 1, 494f, 589f, 16f, accent, accent, 824f)
    // The fielding side and its badge.
    text(15f, heavy, ink, Paint.Align.RIGHT)
    canvas.drawText(fit((optStr(m, "opponentName") ?: "").uppercase(), 240f), 1128f, 578f, paint)
    text(12.5f, heavy, muted, Paint.Align.RIGHT)
    canvas.drawText(if (!m.isNull("opponentScore")) "${m.optString("opponentScore")} (${optStr(m, "opponentOvers") ?: ""})" else "YET TO BAT", 1128f, 600f, paint)
    retroDisc(1184f, 582f, 27f, oppColour, m.optString("opponent"), optStr(m, "opponentLogo"), logoOppBmp)
    // The curved strip underneath: batters on one line, the bowler after.
    fill(Color.argb(90, 0, 0, 0))
    canvas.drawRoundRect(RectF(40f, 641f, 1240f, 699f), 29f, 29f, paint)
    fill(panel)
    canvas.drawRoundRect(RectF(40f, 636f, 1240f, 694f), 29f, 29f, paint)
    var tx = 70f
    val batters = m.optJSONArray("batters")
    for (i in 0 until (batters?.length() ?: 0)) {
      val b = batters!!.getJSONObject(i)
      if (i > 0) {
        text(14.5f, heavy, muted)
        canvas.drawText("  ·  ", tx, 672f, paint)
        tx += paint.measureText("  ·  ")
      }
      text(15.5f, heavy, if (b.optBoolean("onStrike")) ink else muted)
      canvas.drawText(b.optString("name").uppercase(), tx, 672f, paint)
      tx += paint.measureText(b.optString("name").uppercase())
      if (b.optBoolean("onStrike")) {
        text(15.5f, heavy, accent)
        canvas.drawText(" *", tx, 672f, paint)
        tx += paint.measureText(" *")
      }
      text(16.5f, heavy, ink)
      canvas.drawText(" ${b.optInt("runs")}", tx, 672f, paint)
      tx += paint.measureText(" ${b.optInt("runs")}")
      text(13f, heavy, muted)
      canvas.drawText(" (${b.optInt("balls")})", tx, 672f, paint)
      tx += paint.measureText(" (${b.optInt("balls")})")
    }
    var bx = tx + 34f
    val bowler = m.optJSONObject("bowler")
    val bname = fit((bowler?.optString("name") ?: optStr(m, "opponentName") ?: "").uppercase(), 200f)
    text(15.5f, heavy, ink)
    canvas.drawText(bname, bx, 672f, paint)
    bx += paint.measureText(bname)
    if (bowler != null) {
      text(15.5f, heavy, accent)
      canvas.drawText("  ${bowler.optString("figures")}", bx, 672f, paint)
      bx += paint.measureText("  ${bowler.optString("figures")}")
    }
    val chips = m.optJSONArray("chips")
    val nChips = chips?.length() ?: 0
    val shown = min(nChips, 6)
    var ccx = bx + 16f
    for (i in max(0, nChips - shown) until nChips) {
      ballDisc(chips!!.getJSONObject(i), ccx, 665f, 8.5f, i == nChips - 1, Color.argb(41, 255, 255, 255), p)
      ccx += 20f
    }
    return 536f
  }

  /* ---------------------------------------------------------------------------------------
   * The legacy set (designs 1–25, 2026-12-09 stream-parity fix): Kotlin mirrors of the
   * RN bars in ScoreBar.tsx, in the same 1280×720 geometry as the canvas mirrors in
   * drawScore.ts. Until now these layouts fell through to the generic bar on the
   * stream, so viewers saw a different design from the one the app showed. Palette
   * colours go through colorCss (the glass designs carry rgba), team colours through
   * broadcast() — the established render-time deepening.
   * ------------------------------------------------------------------------------------- */

  /** A team disc the RN TeamLogo way: the logo in its white circle when there is one,
   * else the colour disc with the short name. */
  private fun legacyDisc(cx: Float, cy: Float, r: Float, colour: Int, short: String, bmp: Bitmap?) {
    if (bmp != null) drawLogo(bmp, cx, cy, r) else {
      fill(colour)
      canvas.drawCircle(cx, cy, r, paint)
      text(r * 0.62f, heavy, readableOn(colour), Paint.Align.CENTER)
      canvas.drawText(fit(short.uppercase(), r * 1.66f), cx, cy + r * 0.62f * 0.36f, paint)
    }
  }

  /** Text width at a size and face, measured on a scratch paint. */
  private fun measureLegacy(s: String, size: Float, face: Typeface): Float {
    val tp = Paint()
    tp.isAntiAlias = true
    tp.textSize = size
    tp.typeface = face
    return tp.measureText(s)
  }

  /** The RN Batters rows in a known width: the striker's accent tick, the name, then
   * runs (heavy) and balls (muted) right-aligned at the width's edge. */
  private fun battersLegacy(
    m: JSONObject, x: Float, w: Float, firstBase: Float,
    nameSize: Float = 20f, runsSize: Float = 21f, ballsSize: Float = 16f, step: Float = 29f,
  ) {
    val p = m.getJSONObject("palette")
    val ink = colorCss(p.optString("text"), Color.WHITE)
    val muted = colorCss(p.optString("muted"), Color.LTGRAY)
    val accent = colorCss(p.optString("accent"), Color.rgb(255, 193, 7))
    val batters = m.optJSONArray("batters") ?: return
    for (i in 0 until batters.length()) {
      val b = batters.getJSONObject(i)
      val y = firstBase + i * step
      val onStrike = b.optBoolean("onStrike")
      if (onStrike) {
        fill(accent)
        canvas.drawRect(x, y - nameSize * 0.82f, x + 3.5f, y + nameSize * 0.3f, paint)
      }
      val balls = " " + b.optInt("balls")
      val ballsW = measureLegacy(balls, ballsSize, Typeface.DEFAULT)
      val runs = b.optInt("runs").toString()
      val runsW = measureLegacy(runs, runsSize, heavy)
      text(ballsSize, Typeface.DEFAULT, muted, Paint.Align.RIGHT)
      canvas.drawText(balls, x + w, y, paint)
      text(runsSize, heavy, ink, Paint.Align.RIGHT)
      canvas.drawText(runs, x + w - ballsW - 2f, y, paint)
      text(nameSize, if (onStrike) Typeface.DEFAULT_BOLD else Typeface.DEFAULT, ink)
      canvas.drawText(fit(b.optString("name").uppercase(), w - runsW - ballsW - 26f), x + 13f, y, paint)
    }
  }

  /** The RN bowler line: the name, the figures in the accent. Returns the end x. */
  private fun bowlerLineLegacy(
    m: JSONObject, x: Float, baseline: Float, size: Float = 18f,
    ink: Int? = null, accent: Int? = null, italic: Boolean = false, maxW: Float = 0f,
  ): Float {
    val p = m.getJSONObject("palette")
    val inkC = ink ?: colorCss(p.optString("text"), Color.WHITE)
    val accC = accent ?: colorCss(p.optString("accent"), Color.rgb(255, 193, 7))
    val bowler = if (m.isNull("bowler")) null else m.optJSONObject("bowler")
    val name = (bowler?.optString("name") ?: m.optString("opponent")).uppercase()
    // With a width budget the name shrinks to end before the figures
    // instead of running under the balls (mirrors bowlerLineLegacyC).
    var figW = 0f
    if (maxW > 0f && bowler != null) {
      text(size, if (italic) heavyItalic else heavy, accC)
      figW = paint.measureText(" " + bowler.optString("figures"))
    }
    text(size, if (italic) heavyItalic else Typeface.DEFAULT_BOLD, inkC)
    val shown = if (maxW > 0f) fit(name, max(30f, maxW - figW)) else name
    canvas.drawText(shown, x, baseline, paint)
    var end = x + paint.measureText(shown)
    if (bowler != null) {
      val fig = " " + bowler.optString("figures")
      text(size, if (italic) heavyItalic else heavy, accC)
      canvas.drawText(fig, end, baseline, paint)
      end += paint.measureText(fig)
    }
    return end
  }

  /** This over's chips right-aligned to end at rightX (top edge y). */
  private fun chipsWidthLegacy(m: JSONObject, size: Float): Float {
    val chips = m.optJSONArray("chips") ?: return 0f
    if (chips.length() == 0) return 0f
    var total = 0f
    for (i in 0 until chips.length()) total += chipWidth(chips.getJSONObject(i), size) + 5f
    return total - 5f
  }

  private fun chipsRightLegacy(m: JSONObject, rightX: Float, y: Float, size: Float = 26f, minX: Float = 0f) {
    val chips = m.optJSONArray("chips") ?: return
    if (chips.length() == 0) return
    // The row shrinks to its budget instead of marching left over the
    // bowler's name when an over stretches with extras.
    var eff = size
    while (eff > 14f && minX > 0f && chipsWidthLegacy(m, eff) > rightX - minX) eff -= 2f
    var cx = rightX - chipsWidthLegacy(m, eff)
    for (i in 0 until chips.length()) cx += chip(chips.getJSONObject(i), cx, y + (size - eff) / 2f, eff) + 5f
  }

  /** The information strip under a legacy bar: the rotating facts three at a time
   * when the model carries them, the classic strip otherwise. */
  private fun stripLegacy(m: JSONObject, x0: Float, y: Float, maxW: Float) {
    val p = m.getJSONObject("palette")
    val bg = colorCss(p.optString("bg"), Color.rgb(16, 24, 40))
    val panel = colorCss(p.optString("panel"), Color.rgb(27, 38, 59))
    val ink = colorCss(p.optString("text"), Color.WHITE)
    val accent = colorCss(p.optString("accent"), Color.rgb(255, 193, 7))
    val strip = m.optJSONArray("strip")
    val facts = factsAsStrip(m, 3)
    drawStrip(facts ?: strip, facts?.length() ?: (strip?.length() ?: 0), x0, y, 24f, maxW, bg, panel, ink, accent)
  }

  /** A soft drop shadow under a filled shape: set the shadow, draw, clear it. */
  private fun shadowLegacy(blur: Float, dy: Float) {
    paint.setShadowLayer(blur, 0f, dy, Color.argb(110, 0, 0, 0))
  }

  /** Floating capsules (Stadium / Neon Pills): team + score, batters, bowler + over —
   * each its own pill with air between, the strip underneath. Mirrors RN Pills. */
  private fun drawPills(m: JSONObject): Float {
    val p = m.getJSONObject("palette")
    val bg = colorCss(p.optString("bg"), Color.rgb(16, 24, 40))
    val panel = colorCss(p.optString("panel"), Color.rgb(27, 38, 59))
    val ink = colorCss(p.optString("text"), Color.WHITE)
    val muted = colorCss(p.optString("muted"), Color.LTGRAY)
    val team = m.getJSONObject("team")
    val tc = broadcast(colorCss(team.optString("colour"), Color.GRAY))
    val hasStrip = (m.optJSONArray("strip")?.length() ?: 0) > 0 || (m.optJSONArray("facts")?.length() ?: 0) > 0
    val capH = 78f
    val y0 = 720f - 28f - (if (hasStrip) 30f else 0f) - capH

    val scoreW = measureLegacy(m.optString("score"), 38f, heavy)
    val oversW = measureLegacy(m.optString("overs"), 17f, Typeface.DEFAULT_BOLD)
    val cap1W = 12f + 54f + 12f + scoreW + 10f + oversW + 22f
    fill(bg)
    shadowLegacy(14f, 5f)
    canvas.drawRoundRect(RectF(40f, y0, 40f + cap1W, y0 + capH), capH / 2, capH / 2, paint)
    paint.clearShadowLayer()
    strokeRoundRect(RectF(40f, y0, 40f + cap1W, y0 + capH), capH / 2, panel, 1.5f)
    legacyDisc(40f + 12f + 27f, y0 + capH / 2, 27f, tc, team.optString("short"), logoTeamBmp)
    val ev = flipEvent(m)
    if (ev != null) {
      // Only the score+overs area flips; the logo disc stays (all-designs audit).
      canvas.save()
      canvas.clipPath(Path().apply { addRoundRect(RectF(40f, y0, 40f + cap1W, y0 + capH), capH / 2, capH / 2, Path.Direction.CW) })
      flipWord(RectF(112f, y0 + 8f, 32f + cap1W, y0 + capH - 8f), ev)
      paint.alpha = 255
      canvas.restore()
    } else {
      text(38f, heavy, ink)
      canvas.drawText(m.optString("score"), 40f + 12f + 54f + 12f, y0 + 52f, paint)
      text(17f, Typeface.DEFAULT_BOLD, muted)
      canvas.drawText(m.optString("overs"), 40f + 12f + 54f + 12f + scoreW + 10f, y0 + 52f, paint)
    }

    val cap2X = 40f + cap1W + 10f
    val cap2W = 430f
    fill(panel)
    shadowLegacy(14f, 5f)
    canvas.drawRoundRect(RectF(cap2X, y0, cap2X + cap2W, y0 + capH), capH / 2, capH / 2, paint)
    paint.clearShadowLayer()
    strokeRoundRect(RectF(cap2X, y0, cap2X + cap2W, y0 + capH), capH / 2, panel, 1.5f)
    battersLegacy(m, cap2X + 20f, cap2W - 40f, y0 + 33f)

    val cap3X = cap2X + cap2W + 10f
    val cap3W = 1240f - cap3X
    fill(bg)
    shadowLegacy(14f, 5f)
    canvas.drawRoundRect(RectF(cap3X, y0, cap3X + cap3W, y0 + capH), capH / 2, capH / 2, paint)
    paint.clearShadowLayer()
    strokeRoundRect(RectF(cap3X, y0, cap3X + cap3W, y0 + capH), capH / 2, panel, 1.5f)
    var pillsChipSize = 28f
    while (pillsChipSize > 18f && chipsWidthLegacy(m, pillsChipSize) > cap3W - 250f) pillsChipSize -= 2f
    bowlerLineLegacy(m, cap3X + 22f, y0 + 48f, 18f, maxW = 1224f - chipsWidthLegacy(m, pillsChipSize) - 14f - (cap3X + 22f))
    chipsRightLegacy(m, 1224f, y0 + capH / 2 - 14f, pillsChipSize, cap3X + 22f)

    if (hasStrip) stripLegacy(m, 40f, y0 + capH + 6f, 1200f)
    return y0
  }

  /** Classic two-row TV ticker (Green Park): names and score on top, play below.
   * The facts ride the top row's right end — there is no separate strip. Mirrors RN Ticker. */
  private fun drawTicker(m: JSONObject): Float {
    val p = m.getJSONObject("palette")
    val bg = colorCss(p.optString("bg"), Color.rgb(6, 26, 16))
    val panel = colorCss(p.optString("panel"), Color.rgb(10, 42, 26))
    val ink = colorCss(p.optString("text"), Color.WHITE)
    val muted = colorCss(p.optString("muted"), Color.LTGRAY)
    val accent = colorCss(p.optString("accent"), Color.rgb(32, 192, 110))
    val team = m.getJSONObject("team")
    val tc = broadcast(colorCss(team.optString("colour"), Color.GRAY))
    val y0 = 720f - 28f - 125f
    fill(bg)
    shadowLegacy(12f, 6f)
    canvas.drawRoundRect(RectF(40f, y0, 1240f, y0 + 125f), 3f, 3f, paint)
    paint.clearShadowLayer()
    fill(tc)
    canvas.drawRect(40f, y0, 50f, y0 + 64f, paint)
    var tx = 66f
    if (logoTeamBmp != null) {
      legacyDisc(tx + 20f, y0 + 32f, 20f, tc, team.optString("short"), logoTeamBmp)
      tx += 48f
    }
    text(25f, heavy, ink)
    val short = team.optString("short").uppercase()
    canvas.drawText(short, tx, y0 + 41f, paint)
    tx += paint.measureText(short)
    text(19f, Typeface.DEFAULT, muted)
    val vs = " v " + m.optString("opponent").uppercase()
    canvas.drawText(vs, tx, y0 + 41f, paint)
    tx += paint.measureText(vs) + 18f
    val scoreW = measureLegacy(m.optString("score"), 36f, heavy)
    val blockW = scoreW + 38f
    val ev = flipEvent(m)
    if (ev != null) {
      flipWord(RectF(tx, y0, tx + blockW, y0 + 64f), ev)
      paint.alpha = 255
    } else {
      fill(accent)
      canvas.drawRect(tx, y0, tx + blockW, y0 + 64f, paint)
      text(36f, heavy, readableOn(accent), Paint.Align.CENTER)
      canvas.drawText(m.optString("score"), tx + blockW / 2, y0 + 43f, paint)
    }
    tx += blockW + 16f
    text(20f, Typeface.DEFAULT_BOLD, ink)
    canvas.drawText(m.optString("overs") + " OV", tx, y0 + 41f, paint)
    // Two facts at the right end.
    val facts = rotFacts(m, 2)
    val factItems = mutableListOf<Pair<String, Boolean>>()
    if (facts != null) {
      for (i in 0 until facts.length()) {
        val f = facts.getJSONObject(i)
        factItems.add(f.optString("text") to (f.optString("key") == "need" || f.optBoolean("urgent")))
      }
    } else {
      val strip = m.optJSONArray("strip")
      if (strip != null) for (i in 0 until min(2, strip.length())) {
        val s = strip.getJSONObject(i)
        factItems.add(s.optString("text") to s.optBoolean("hot"))
      }
    }
    var fx = 1224f
    for (i in factItems.indices.reversed()) {
      val (s, hot) = factItems[i]
      val w = measureLegacy(s, 16f, heavy)
      fx -= w
      text(16f, heavy, if (hot) accent else muted)
      canvas.drawText(s, fx, y0 + 40f, paint)
      fx -= 20f
    }
    fill(accent)
    canvas.drawRect(40f, y0 + 64f, 1240f, y0 + 67f, paint)
    fill(panel)
    canvas.drawRect(40f, y0 + 67f, 1240f, y0 + 125f, paint)
    var px = 56f
    val base = y0 + 67f + 37f
    val batters = m.optJSONArray("batters")
    if (batters != null) for (i in 0 until batters.length()) {
      val b = batters.getJSONObject(i)
      val onStrike = b.optBoolean("onStrike")
      text(20f, if (onStrike) Typeface.DEFAULT_BOLD else Typeface.DEFAULT, ink)
      val name = (if (onStrike) "▸ " else "") + b.optString("name").uppercase() + " "
      canvas.drawText(name, px, base, paint)
      px += paint.measureText(name)
      text(20f, heavy, ink)
      val runs = b.optInt("runs").toString()
      canvas.drawText(runs, px, base, paint)
      px += paint.measureText(runs)
      text(20f, Typeface.DEFAULT, muted)
      val balls = " (" + b.optInt("balls") + ")"
      canvas.drawText(balls, px, base, paint)
      px += paint.measureText(balls) + 18f
    }
    if (!m.isNull("bowler")) {
      val bowler = m.getJSONObject("bowler")
      text(20f, Typeface.DEFAULT_BOLD, muted)
      val bn = bowler.optString("name").uppercase()
      canvas.drawText(bn, px, base, paint)
      px += paint.measureText(bn)
      text(20f, heavy, accent)
      canvas.drawText(" " + bowler.optString("figures"), px, base, paint)
    }
    chipsRightLegacy(m, 1224f, y0 + 67f + 16f, 26f)
    return y0
  }

  /** One slanted segment of the Angled bar: a parallelogram leaning like the RN skew. */
  private fun slantFillLegacy(x: Float, y: Float, w: Float, h: Float, slant: Float, colour: Int) {
    fill(colour)
    canvas.drawPath(Path().apply {
      moveTo(x + slant, y)
      lineTo(x + w, y)
      lineTo(x + w - slant, y + h)
      lineTo(x, y + h)
      close()
    }, paint)
  }

  /** Sport (Sunset / Desert): slanted segments with gaps, a team-colour stripe and
   * heavy italic figures, the strip underneath. Mirrors RN Angled. */
  private fun drawAngled(m: JSONObject): Float {
    val p = m.getJSONObject("palette")
    val bg = colorCss(p.optString("bg"), Color.rgb(38, 16, 34))
    val panel = colorCss(p.optString("panel"), Color.rgb(56, 24, 48))
    val ink = colorCss(p.optString("text"), Color.WHITE)
    val accent = colorCss(p.optString("accent"), Color.rgb(255, 122, 26))
    val team = m.getJSONObject("team")
    val tc = broadcast(colorCss(team.optString("colour"), Color.GRAY))
    val teamText = colorCss(team.optString("text"), Color.WHITE)
    val hasStrip = (m.optJSONArray("strip")?.length() ?: 0) > 0 || (m.optJSONArray("facts")?.length() ?: 0) > 0
    val segH = 86f
    val y0 = 720f - 28f - (if (hasStrip) 30f else 0f) - 5f - 6f - segH
    val slant = 25f

    val shortW = measureLegacy(team.optString("short").uppercase(), 32f, heavyItalic)
    val logoW = if (logoTeamBmp != null) 58f else 0f
    val seg1W = 34f + logoW + shortW + 36f
    slantFillLegacy(48f, y0, seg1W, segH, slant, tc)
    if (logoTeamBmp != null) legacyDisc(48f + 34f + 23f, y0 + segH / 2, 23f, tc, team.optString("short"), logoTeamBmp)
    text(32f, heavyItalic, teamText)
    canvas.drawText(team.optString("short").uppercase(), 48f + 34f + logoW, y0 + 57f, paint)

    val seg2X = 48f + seg1W + 8f
    val scoreW = measureLegacy(m.optString("score"), 43f, heavyItalic)
    val seg2W = scoreW + 68f
    val ev = flipEvent(m)
    if (ev != null) {
      canvas.save()
      canvas.clipPath(Path().apply {
        moveTo(seg2X + slant, y0)
        lineTo(seg2X + seg2W, y0)
        lineTo(seg2X + seg2W - slant, y0 + segH)
        lineTo(seg2X, y0 + segH)
        close()
      })
      flipWord(RectF(seg2X, y0, seg2X + seg2W, y0 + segH), ev)
      paint.alpha = 255
      canvas.restore()
    } else {
      slantFillLegacy(seg2X, y0, seg2W, segH, slant, bg)
      text(43f, heavyItalic, ink)
      canvas.drawText(m.optString("score"), seg2X + 36f, y0 + 52f, paint)
      text(16f, heavy, accent)
      canvas.drawText(m.optString("overs") + " OV", seg2X + 36f, y0 + 74f, paint)
    }

    val seg3X = seg2X + seg2W + 8f
    val seg3W = 424f
    slantFillLegacy(seg3X, y0, seg3W, segH, slant, panel)
    battersLegacy(m, seg3X + 36f, seg3W - 66f, y0 + 35f)

    val seg4X = seg3X + seg3W + 8f
    val seg4W = 1232f - seg4X
    slantFillLegacy(seg4X, y0, seg4W, segH, slant, bg)
    if (!m.isNull("bowler")) {
      val bowler = m.getJSONObject("bowler")
      val fig = " " + bowler.optString("figures")
      val figW = measureLegacy(fig, 18f, heavyItalic)
      text(18f, heavyItalic, accent, Paint.Align.RIGHT)
      canvas.drawText(fig, seg4X + seg4W - 34f, y0 + 34f, paint)
      text(18f, heavyItalic, ink, Paint.Align.RIGHT)
      canvas.drawText(fit(bowler.optString("name").uppercase(), seg4W - 68f - figW), seg4X + seg4W - 34f - figW, y0 + 34f, paint)
    } else {
      text(18f, heavyItalic, ink, Paint.Align.RIGHT)
      canvas.drawText(m.optString("opponent").uppercase(), seg4X + seg4W - 34f, y0 + 34f, paint)
    }
    chipsRightLegacy(m, seg4X + seg4W - 34f, y0 + 48f, 26f)

    slantFillLegacy(54f, y0 + segH + 6f, 1172f, 5f, 3f, tc)
    if (hasStrip) stripLegacy(m, 40f, y0 + segH + 17f, 1200f)
    return y0
  }

  /** Compact corner box (Clean White): a small card that leaves the picture clear —
   * a team-colour header, the play, and a facts footer. No separate strip. Mirrors RN Corner. */
  private fun drawCorner(m: JSONObject): Float {
    val p = m.getJSONObject("palette")
    val bg = colorCss(p.optString("bg"), Color.WHITE)
    val panel = colorCss(p.optString("panel"), Color.rgb(238, 241, 245))
    val ink = colorCss(p.optString("text"), Color.rgb(16, 24, 40))
    val muted = colorCss(p.optString("muted"), Color.GRAY)
    val accent = colorCss(p.optString("accent"), Color.rgb(11, 107, 203))
    val team = m.getJSONObject("team")
    val tc = broadcast(colorCss(team.optString("colour"), Color.GRAY))
    val cardW = 404f
    val x0 = 40f
    val facts = rotFacts(m, 2)
    val footItems = mutableListOf<Pair<String, Boolean>>()
    if (facts != null) {
      for (i in 0 until facts.length()) {
        val f = facts.getJSONObject(i)
        footItems.add(f.optString("text") to (f.optString("key") == "need" || f.optBoolean("urgent")))
      }
    } else {
      val strip = m.optJSONArray("strip")
      if (strip != null) for (i in 0 until strip.length()) {
        val s = strip.getJSONObject(i)
        footItems.add(s.optString("text") to s.optBoolean("hot"))
      }
    }
    val footH = if (footItems.isNotEmpty()) 36f else 0f
    val bodyH = 188f
    val cardH = 46f + bodyH + footH
    val y0 = 720f - 28f - cardH
    fill(bg)
    shadowLegacy(16f, 7f)
    canvas.drawRoundRect(RectF(x0, y0, x0 + cardW, y0 + cardH), 16f, 16f, paint)
    paint.clearShadowLayer()
    canvas.save()
    canvas.clipPath(Path().apply { addRoundRect(RectF(x0, y0, x0 + cardW, y0 + cardH), 16f, 16f, Path.Direction.CW) })
    fill(tc)
    canvas.drawRect(x0, y0, x0 + cardW, y0 + 46f, paint)
    fill(Color.argb(46, 0, 0, 0))
    canvas.drawRect(x0, y0 + 43.5f, x0 + cardW, y0 + 46f, paint)
    canvas.restore()
    var hx = x0 + 16f
    if (logoTeamBmp != null) {
      legacyDisc(hx + 17f, y0 + 23f, 17f, tc, team.optString("short"), logoTeamBmp)
      hx += 42f
    }
    text(19f, heavy, readableOn(tc))
    canvas.drawText(team.optString("short").uppercase() + " v " + m.optString("opponent").uppercase(), hx, y0 + 30f, paint)
    fill(readableOn(tc))
    paint.alpha = 217
    canvas.drawCircle(x0 + cardW - 18f, y0 + 23f, 4.5f, paint)
    paint.alpha = 255

    val bodyY = y0 + 46f
    val ev = flipEvent(m)
    val scoreW = measureLegacy(m.optString("score"), 40f, heavy)
    if (ev != null) {
      flipWord(RectF(x0 + 10f, bodyY + 6f, x0 + 10f + scoreW + 130f, bodyY + 54f), ev)
      paint.alpha = 255
    } else {
      text(40f, heavy, ink)
      canvas.drawText(m.optString("score"), x0 + 16f, bodyY + 46f, paint)
      text(17f, Typeface.DEFAULT_BOLD, muted)
      canvas.drawText(m.optString("overs") + " OV", x0 + 16f + scoreW + 10f, bodyY + 46f, paint)
    }
    battersLegacy(m, x0 + 16f, cardW - 32f, bodyY + 82f, 19f, 20f, 15f, 27f)
    if (!m.isNull("bowler")) {
      val bowler = m.getJSONObject("bowler")
      text(16f, Typeface.DEFAULT_BOLD, muted)
      val bn = bowler.optString("name").uppercase()
      canvas.drawText(bn, x0 + 16f, bodyY + 131f, paint)
      val bnW = paint.measureText(bn)
      text(16f, heavy, accent)
      canvas.drawText(" " + bowler.optString("figures"), x0 + 16f + bnW, bodyY + 131f, paint)
    }
    var cx = x0 + 16f
    val chips = m.optJSONArray("chips")
    if (chips != null) for (i in 0 until chips.length()) cx += chip(chips.getJSONObject(i), cx, bodyY + bodyH - 40f, 26f) + 5f

    if (footH > 0f) {
      canvas.save()
      canvas.clipPath(Path().apply { addRoundRect(RectF(x0, y0, x0 + cardW, y0 + cardH), 16f, 16f, Path.Direction.CW) })
      fill(panel)
      canvas.drawRect(x0, y0 + cardH - footH, x0 + cardW, y0 + cardH, paint)
      canvas.restore()
      canvas.save()
      canvas.clipPath(Path().apply { addRoundRect(RectF(x0, y0, x0 + cardW, y0 + cardH), 16f, 16f, Path.Direction.CW) })
      var fx = x0 + 16f
      for ((s, hot) in footItems) {
        text(15f, heavy, if (hot) accent else ink)
        canvas.drawText(s, fx, y0 + cardH - 13f, paint)
        fx += paint.measureText(s) + 14f
      }
      canvas.restore()
    }
    return y0
  }

  /** Frosted glass (Glass / Frost): one soft translucent bar with a thin light edge —
   * badge, score, batters, bowler + over between hairline dividers, the strip
   * underneath. Mirrors RN Glass. */
  private fun drawGlassBar(m: JSONObject): Float {
    val p = m.getJSONObject("palette")
    val bg = colorCss(p.optString("bg"), Color.argb(140, 10, 16, 28))
    val panel = colorCss(p.optString("panel"), Color.argb(46, 255, 255, 255))
    val ink = colorCss(p.optString("text"), Color.WHITE)
    val muted = colorCss(p.optString("muted"), Color.LTGRAY)
    val team = m.getJSONObject("team")
    val tc = broadcast(colorCss(team.optString("colour"), Color.GRAY))
    val hasStrip = (m.optJSONArray("strip")?.length() ?: 0) > 0 || (m.optJSONArray("facts")?.length() ?: 0) > 0
    val barH = 86f
    val y0 = 720f - 28f - (if (hasStrip) 30f else 0f) - barH
    val r = min(m.optDouble("corner").toFloat(), 22f)
    fill(bg)
    shadowLegacy(12f, 6f)
    canvas.drawRoundRect(RectF(40f, y0, 1240f, y0 + barH), r, r, paint)
    paint.clearShadowLayer()
    strokeRoundRect(RectF(40f, y0, 1240f, y0 + barH), r, Color.argb(71, 255, 255, 255), 1.5f)

    legacyDisc(40f + 14f + 26f, y0 + barH / 2, 26f, tc, team.optString("short"), logoTeamBmp)
    val ev = flipEvent(m)
    if (ev != null) {
      flipWord(RectF(108f, y0 + 6f, 332f, y0 + barH - 6f), ev)
      paint.alpha = 255
    } else {
      text(37f, heavy, ink)
      canvas.drawText(m.optString("score"), 118f, y0 + 49f, paint)
      text(15f, Typeface.DEFAULT_BOLD, muted)
      canvas.drawText(m.optString("overs") + " OV", 118f, y0 + 71f, paint)
    }
    fill(panel)
    canvas.drawRect(344f, y0 + 10f, 345.5f, y0 + barH - 10f, paint)
    battersLegacy(m, 368f, 470f, y0 + 35f)
    fill(panel)
    canvas.drawRect(862f, y0 + 10f, 863.5f, y0 + barH - 10f, paint)
    bowlerLineLegacy(m, 890f, y0 + 36f, 17f, maxW = 1224f - 890f)
    chipsRightLegacy(m, 1224f, y0 + 50f, 26f)

    if (hasStrip) stripLegacy(m, 40f, y0 + barH + 6f, 1200f)
    return y0
  }

  /** Split: the batting side's colour holds team and score; the dark half holds the
   * play, with the rotating fact filling its right end. Mirrors RN Split. */
  private fun drawSplit(m: JSONObject): Float {
    val p = m.getJSONObject("palette")
    val bg = colorCss(p.optString("bg"), Color.rgb(13, 17, 23))
    val ink = colorCss(p.optString("text"), Color.WHITE)
    val muted = colorCss(p.optString("muted"), Color.LTGRAY)
    val accent = colorCss(p.optString("accent"), Color.rgb(240, 180, 41))
    val team = m.getJSONObject("team")
    val tc = broadcast(colorCss(team.optString("colour"), Color.GRAY))
    val hasStrip = (m.optJSONArray("strip")?.length() ?: 0) > 0 || (m.optJSONArray("facts")?.length() ?: 0) > 0
    val barH = 104f
    val y0 = 720f - 28f - (if (hasStrip) 30f else 0f) - barH
    val leftW = 216f
    fill(bg)
    shadowLegacy(12f, 6f)
    canvas.drawRoundRect(RectF(40f, y0, 1240f, y0 + barH), 6f, 6f, paint)
    paint.clearShadowLayer()
    canvas.save()
    canvas.clipPath(Path().apply { addRoundRect(RectF(40f, y0, 1240f, y0 + barH), 6f, 6f, Path.Direction.CW) })
    fill(tc)
    canvas.drawPath(Path().apply {
      moveTo(40f, y0)
      lineTo(40f + leftW, y0)
      lineTo(40f + leftW - 32f, y0 + barH)
      lineTo(40f, y0 + barH)
      close()
    }, paint)
    canvas.restore()

    if (logoTeamBmp != null) legacyDisc(40f + 20f + 24f, y0 + 26f, 24f, tc, team.optString("short"), logoTeamBmp)
    val onTc = readableOn(tc)
    text(16f, Typeface.DEFAULT_BOLD, onTc)
    paint.alpha = 235
    canvas.drawText(team.optString("short").uppercase(), 62f, y0 + 68f, paint)
    paint.alpha = 255
    val ev = flipEvent(m)
    if (ev != null) {
      // Only the score line flips; logo + short stay (all-designs audit).
      canvas.save()
      canvas.clipPath(Path().apply {
        moveTo(40f, y0)
        lineTo(40f + leftW, y0)
        lineTo(40f + leftW - 32f, y0 + barH)
        lineTo(40f, y0 + barH)
        close()
      })
      flipWord(RectF(54f, y0 + 56f, 24f + leftW, y0 + barH - 6f), ev)
      paint.alpha = 255
      canvas.restore()
    } else {
      text(40f, heavy, onTc)
      canvas.drawText(m.optString("score"), 62f, y0 + 98f, paint)
    }

    val rx = 40f + leftW + 26f
    var bx = rx
    val base1 = y0 + 40f
    val batters = m.optJSONArray("batters")
    if (batters != null) for (i in 0 until batters.length()) {
      val b = batters.getJSONObject(i)
      val onStrike = b.optBoolean("onStrike")
      text(20f, if (onStrike) Typeface.DEFAULT_BOLD else Typeface.DEFAULT, ink)
      val name = (if (onStrike) "▸ " else "") + b.optString("name").uppercase() + " "
      canvas.drawText(name, bx, base1, paint)
      bx += paint.measureText(name)
      text(20f, heavy, accent)
      val runs = b.optInt("runs").toString()
      canvas.drawText(runs, bx, base1, paint)
      bx += paint.measureText(runs)
      text(16f, Typeface.DEFAULT, muted)
      val balls = " (" + b.optInt("balls") + ")"
      canvas.drawText(balls, bx, base1, paint)
      bx += paint.measureText(balls) + 18f
    }
    text(17f, Typeface.DEFAULT_BOLD, muted)
    canvas.drawText(m.optString("overs") + " OV", bx, base1, paint)
    val facts = rotFacts(m, 1)
    if (facts != null && facts.length() > 0) {
      val f = facts.getJSONObject(0)
      val hot = f.optString("key") == "need" || f.optBoolean("urgent")
      text(20f, heavy, if (hot) accent else ink, Paint.Align.RIGHT)
      canvas.drawText(f.optString("text"), 1224f, base1, paint)
    }
    bowlerLineLegacy(m, rx, y0 + 78f, 17f)
    chipsRightLegacy(m, 1224f, y0 + 62f, 26f)

    if (hasStrip) stripLegacy(m, 40f, y0 + barH + 6f, 1200f)
    return y0
  }

  /** Stack: an upright card in the corner, one fact per line, the picture left clear.
   * No separate strip — the fact closes the card. Mirrors RN Stack. */
  private fun drawStack(m: JSONObject): Float {
    val p = m.getJSONObject("palette")
    val bg = colorCss(p.optString("bg"), Color.rgb(7, 20, 38))
    val panel = colorCss(p.optString("panel"), Color.rgb(13, 35, 64))
    val ink = colorCss(p.optString("text"), Color.WHITE)
    val muted = colorCss(p.optString("muted"), Color.LTGRAY)
    val accent = colorCss(p.optString("accent"), Color.rgb(240, 180, 41))
    val team = m.getJSONObject("team")
    val tc = broadcast(colorCss(team.optString("colour"), Color.GRAY))
    val cardW = 420f
    val x0 = 40f
    val headerH = 74f
    val bandH = 68f
    val lowerH = 96f
    val cardH = headerH + bandH + lowerH
    val y0 = 720f - 28f - cardH
    fill(bg)
    shadowLegacy(12f, 6f)
    canvas.drawRoundRect(RectF(x0, y0, x0 + cardW, y0 + cardH), 16f, 16f, paint)
    paint.clearShadowLayer()
    canvas.save()
    canvas.clipPath(Path().apply { addRoundRect(RectF(x0, y0, x0 + cardW, y0 + cardH), 16f, 16f, Path.Direction.CW) })
    fill(tc)
    canvas.drawRect(x0, y0, x0 + 8f, y0 + cardH, paint)
    fill(panel)
    canvas.drawRect(x0, y0 + headerH, x0 + cardW, y0 + headerH + bandH, paint)
    canvas.restore()

    var hx = x0 + 18f
    if (logoTeamBmp != null) {
      legacyDisc(hx + 22f, y0 + 37f, 22f, tc, team.optString("short"), logoTeamBmp)
      hx += 52f
    }
    text(17f, heavy, muted)
    val shortText = team.optString("short").uppercase()
    canvas.drawText(shortText, hx, y0 + 42f, paint)
    val shortW = paint.measureText(shortText)
    val ev = flipEvent(m)
    val scoreW = measureLegacy(m.optString("score"), 48f, heavy)
    if (ev != null) {
      flipWord(RectF(hx + shortW + 6f, y0 + 34f, hx + shortW + 6f + scoreW + 96f, y0 + 72f), ev)
      paint.alpha = 255
    } else {
      text(48f, heavy, ink)
      canvas.drawText(m.optString("score"), hx + shortW + 10f, y0 + 58f, paint)
      text(18f, heavy, accent)
      canvas.drawText(m.optString("overs"), hx + shortW + 10f + scoreW + 10f, y0 + 58f, paint)
    }
    battersLegacy(m, x0 + 18f, cardW - 36f, y0 + headerH + 30f)
    bowlerLineLegacy(m, x0 + 18f, y0 + headerH + bandH + 32f, 17f)
    var cx = x0 + 18f
    val chips = m.optJSONArray("chips")
    if (chips != null) for (i in 0 until chips.length()) cx += chip(chips.getJSONObject(i), cx, y0 + headerH + bandH + 44f, 26f) + 5f
    val facts = rotFacts(m, 1)
    var factText: String? = null
    var factHot = false
    if (facts != null && facts.length() > 0) {
      val f = facts.getJSONObject(0)
      factText = f.optString("text")
      factHot = f.optString("key") == "need" || f.optBoolean("urgent")
    } else {
      val strip = m.optJSONArray("strip")
      if (strip != null && strip.length() > 0) {
        val parts = mutableListOf<String>()
        for (i in 0 until strip.length()) parts.add(strip.getJSONObject(i).optString("text"))
        factText = parts.joinToString("  ·  ")
      }
    }
    if (factText != null) {
      text(15f, Typeface.DEFAULT_BOLD, if (factHot) accent else muted)
      canvas.drawText(fit(factText, cardW - 36f), x0 + 18f, y0 + cardH - 12f, paint)
    }
    return y0
  }

  /** Minimal: one quiet pill on a soft shade; the video stays the hero. No strip. */
  private fun drawMinimal(m: JSONObject): Float {
    val p = m.getJSONObject("palette")
    val bg = colorCss(p.optString("bg"), Color.rgb(17, 19, 24))
    val ink = colorCss(p.optString("text"), Color.WHITE)
    val muted = colorCss(p.optString("muted"), Color.LTGRAY)
    val team = m.getJSONObject("team")
    val tc = broadcast(colorCss(team.optString("colour"), Color.GRAY))
    val pillH = 66f
    val y0 = 720f - 28f - pillH
    val head = team.optString("short").uppercase() + " " + m.optString("score")
    val headW = measureLegacy(head, 36f, heavy)
    val oversPart = " (" + m.optString("overs").substringBefore(' ') + ")"
    val oversW = measureLegacy(oversPart, 20f, Typeface.DEFAULT_BOLD)
    val batters = m.optJSONArray("batters")
    var striker: JSONObject? = null
    if (batters != null) for (i in 0 until batters.length()) {
      val b = batters.getJSONObject(i)
      if (b.optBoolean("onStrike")) striker = b
    }
    val strikerText = striker?.let { it.optString("name").uppercase() + " " + it.optInt("runs") + "*" } ?: ""
    val strikerW = if (striker != null) measureLegacy(strikerText, 23f, Typeface.DEFAULT_BOLD) else 0f
    val chips = m.optJSONArray("chips")
    val chipCount = if (chips != null) min(3, chips.length()) else 0
    var chipsW = 0f
    if (chips != null) for (i in chips.length() - chipCount until chips.length()) {
      if (i >= 0) chipsW += chipWidth(chips.getJSONObject(i), 26f) + 5f
    }
    if (chipCount > 0) chipsW -= 5f
    val logoW = if (logoTeamBmp != null) 42f else 13f
    val pillW = 24f + logoW + 16f + headW + oversW +
      (if (striker != null) 18f + strikerW else 0f) +
      (if (chipCount > 0) 16f + chipsW else 0f) + 24f
    fill(bg)
    shadowLegacy(16f, 7f)
    canvas.drawRoundRect(RectF(40f, y0, 40f + pillW, y0 + pillH), pillH / 2, pillH / 2, paint)
    paint.clearShadowLayer()
    fill(Color.argb(89, 255, 255, 255))
    canvas.drawRect(40f + 24f, y0, 40f + pillW - 24f, y0 + 1.5f, paint)
    fill(Color.argb(46, 0, 0, 0))
    canvas.drawRect(40f + 24f, y0 + pillH - 2f, 40f + pillW - 24f, y0 + pillH, paint)

    var tx = 40f + 24f
    if (logoTeamBmp != null) {
      legacyDisc(tx + 21f, y0 + pillH / 2, 21f, tc, team.optString("short"), logoTeamBmp)
      tx += 42f
    } else {
      fill(tc)
      canvas.drawCircle(tx + 6.5f, y0 + pillH / 2, 6.5f, paint)
      tx += 13f
    }
    tx += 16f
    val ev = flipEvent(m)
    if (ev != null) {
      flipWord(RectF(tx - 6f, y0 + 8f, tx - 6f + headW + oversW + 12f, y0 + pillH - 8f), ev)
      paint.alpha = 255
    } else {
      text(36f, heavy, ink)
      canvas.drawText(head, tx, y0 + 45f, paint)
      text(20f, Typeface.DEFAULT_BOLD, muted)
      canvas.drawText(oversPart, tx + headW, y0 + 45f, paint)
    }
    tx += headW + oversW
    if (striker != null) {
      tx += 18f
      text(23f, Typeface.DEFAULT_BOLD, ink)
      canvas.drawText(strikerText, tx, y0 + 43f, paint)
      tx += strikerW
    }
    if (chipCount > 0 && chips != null) {
      tx += 16f
      for (i in chips.length() - chipCount until chips.length()) {
        if (i >= 0) tx += chip(chips.getJSONObject(i), tx, y0 + pillH / 2 - 13f, 26f) + 5f
      }
    }
    return y0
  }

  /** Tab: a slim full-width strip with the score standing up from it like a folder tab,
   * the strip underneath. Mirrors RN Tab. */
  private fun drawTab(m: JSONObject): Float {
    val p = m.getJSONObject("palette")
    val bg = colorCss(p.optString("bg"), Color.rgb(15, 23, 42))
    val ink = colorCss(p.optString("text"), Color.WHITE)
    val accent = colorCss(p.optString("accent"), Color.rgb(56, 189, 248))
    val team = m.getJSONObject("team")
    val tc = broadcast(colorCss(team.optString("colour"), Color.GRAY))
    val hasStrip = (m.optJSONArray("strip")?.length() ?: 0) > 0 || (m.optJSONArray("facts")?.length() ?: 0) > 0
    val bodyH = 80f
    val tagH = 54f
    val y0 = 720f - 28f - (if (hasStrip) 30f else 0f) - bodyH - tagH
    val scoreW = measureLegacy(m.optString("score"), 40f, heavy)
    val oversW = measureLegacy(m.optString("overs") + " OV", 17f, heavy)
    val shortW = measureLegacy(team.optString("short").uppercase(), 21f, heavy)
    val logoW = if (logoTeamBmp != null) 44f else 0f
    val tagW = 20f + logoW + shortW + 14f + scoreW + 12f + oversW + 20f

    fill(bg)
    shadowLegacy(16f, 7f)
    canvas.drawRoundRect(RectF(40f, y0 + tagH, 1240f, y0 + tagH + bodyH), 12f, 12f, paint)
    paint.clearShadowLayer()
    fill(bg)
    canvas.drawRect(40f, y0 + tagH, 52f, y0 + tagH + 12f, paint)
    battersLegacy(m, 60f, 700f, y0 + tagH + 33f)
    bowlerLineLegacy(m, 800f, y0 + tagH + 30f, 17f, maxW = 1224f - 800f)
    chipsRightLegacy(m, 1224f, y0 + tagH + 44f, 26f)

    // The tag, its top edge in the team colour.
    fill(bg)
    shadowLegacy(12f, 5f)
    canvas.drawRoundRect(RectF(40f, y0, 40f + tagW, y0 + tagH + 8f), 12f, 12f, paint)
    paint.clearShadowLayer()
    fill(bg)
    canvas.drawRect(40f, y0 + tagH - 4f, 40f + tagW, y0 + tagH + 8f, paint)
    fill(tc)
    canvas.drawRect(40f, y0, 40f + tagW, y0 + 5f, paint)
    var tx = 40f + 20f
    if (logoTeamBmp != null) {
      legacyDisc(tx + 17f, y0 + tagH / 2 + 3f, 17f, tc, team.optString("short"), logoTeamBmp)
      tx += 44f
    }
    val ev = flipEvent(m)
    if (ev != null) {
      flipWord(RectF(tx - 4f, y0 + 8f, 40f + tagW - 12f, y0 + tagH - 4f), ev)
      paint.alpha = 255
    } else {
      text(21f, heavy, ink)
      canvas.drawText(team.optString("short").uppercase(), tx, y0 + 37f, paint)
      tx += shortW + 14f
      text(40f, heavy, ink)
      canvas.drawText(m.optString("score"), tx, y0 + 42f, paint)
      tx += scoreW + 12f
      text(17f, heavy, accent)
      canvas.drawText(m.optString("overs") + " OV", tx, y0 + 42f, paint)
    }

    if (hasStrip) stripLegacy(m, 40f, y0 + tagH + bodyH + 6f, 1200f)
    return y0
  }

  /** Gold ribbon: a notched gold banner with team and score over a dark plate,
   * the strip underneath. Mirrors RN Ribbon. */
  private fun drawRibbon(m: JSONObject): Float {
    val p = m.getJSONObject("palette")
    val bg = colorCss(p.optString("bg"), Color.rgb(20, 16, 8))
    val accent = colorCss(p.optString("accent"), Color.rgb(212, 160, 32))
    val team = m.getJSONObject("team")
    val tc = broadcast(colorCss(team.optString("colour"), Color.GRAY))
    val hasStrip = (m.optJSONArray("strip")?.length() ?: 0) > 0 || (m.optJSONArray("facts")?.length() ?: 0) > 0
    val plateH = 84f
    val banH = 58f
    val y0 = 720f - 28f - (if (hasStrip) 30f else 0f) - plateH + 8f - banH
    fill(bg)
    shadowLegacy(16f, 7f)
    canvas.drawRoundRect(RectF(40f, y0 + banH - 8f, 1240f, y0 + banH - 8f + plateH), 6f, 6f, paint)
    paint.clearShadowLayer()
    fill(accent)
    canvas.drawRect(40f, y0 + banH - 8f + plateH - 4f, 1240f, y0 + banH - 8f + plateH, paint)
    battersLegacy(m, 60f, 700f, y0 + banH - 8f + 40f)
    bowlerLineLegacy(m, 800f, y0 + banH - 8f + 36f, 17f, maxW = 1224f - 800f)
    chipsRightLegacy(m, 1224f, y0 + banH - 8f + 50f, 26f)

    val scoreW = measureLegacy(m.optString("score"), 37f, heavy)
    val shortW = measureLegacy(team.optString("short").uppercase(), 24f, heavy)
    val oversW = measureLegacy(m.optString("overs"), 17f, heavy)
    val logoW = if (logoTeamBmp != null) 46f else 28f
    val banW = 24f + logoW + shortW + 16f + scoreW + 14f + oversW + 24f
    val banX = 52f
    val goldDark = Color.rgb(184, 134, 11)
    paint.reset()
    paint.isAntiAlias = true
    paint.setShadowLayer(14f, 0f, 6f, Color.argb(115, 0, 0, 0))
    gradRoundRect(RectF(banX + 18f, y0, banX + 18f + banW, y0 + banH), 0f, accent, accent, goldDark)
    paint.clearShadowLayer()
    fill(accent)
    canvas.drawPath(Path().apply {
      moveTo(banX + 18f, y0)
      lineTo(banX, y0 + banH / 2)
      lineTo(banX + 18f, y0 + banH)
      close()
    }, paint)
    canvas.drawPath(Path().apply {
      moveTo(banX + 18f + banW, y0)
      lineTo(banX + 18f + banW + 18f, y0 + banH / 2)
      lineTo(banX + 18f + banW, y0 + banH)
      close()
    }, paint)
    var tx = banX + 18f + 24f
    if (logoTeamBmp != null) {
      legacyDisc(tx + 18f, y0 + banH / 2, 18f, tc, team.optString("short"), logoTeamBmp)
      tx += 46f
    } else {
      fill(tc)
      canvas.drawCircle(tx + 9f, y0 + banH / 2, 9f, paint)
      strokeRoundRect(RectF(tx, y0 + banH / 2 - 9f, tx + 18f, y0 + banH / 2 + 9f), 9f, Color.WHITE, 2.5f)
      tx += 28f
    }
    val ev = flipEvent(m)
    if (ev != null) {
      flipWord(RectF(tx - 4f, y0 + 6f, banX + 18f + banW - 16f, y0 + banH - 6f), ev)
      paint.alpha = 255
    } else {
      text(24f, heavy, Color.rgb(26, 18, 5))
      canvas.drawText(team.optString("short").uppercase(), tx, y0 + 38f, paint)
      tx += shortW + 16f
      text(37f, heavy, Color.rgb(26, 18, 5))
      canvas.drawText(m.optString("score"), tx, y0 + 41f, paint)
      tx += scoreW + 14f
      text(17f, heavy, Color.rgb(58, 42, 0))
      canvas.drawText(m.optString("overs"), tx, y0 + 41f, paint)
    }

    if (hasStrip) stripLegacy(m, 40f, y0 + banH - 8f + plateH + 6f, 1200f)
    return y0
  }

  /** Neon line: black glass edged with a glowing line and the team colour under
   * the score, the strip underneath. Mirrors RN NeonLine. */
  private fun drawNeonLine(m: JSONObject): Float {
    val p = m.getJSONObject("palette")
    val bg = colorCss(p.optString("bg"), Color.argb(230, 5, 8, 14))
    val ink = colorCss(p.optString("text"), Color.WHITE)
    val muted = colorCss(p.optString("muted"), Color.LTGRAY)
    val accent = colorCss(p.optString("accent"), Color.rgb(0, 229, 255))
    val team = m.getJSONObject("team")
    val tc = broadcast(colorCss(team.optString("colour"), Color.GRAY))
    val hasStrip = (m.optJSONArray("strip")?.length() ?: 0) > 0 || (m.optJSONArray("facts")?.length() ?: 0) > 0
    val barH = 86f
    val y0 = 720f - 28f - (if (hasStrip) 30f else 0f) - barH
    val r = min(m.optDouble("corner").toFloat(), 16f)
    fill(bg)
    paint.setShadowLayer(20f, 0f, 0f, accent)
    canvas.drawRoundRect(RectF(40f, y0, 1240f, y0 + barH), r, r, paint)
    paint.clearShadowLayer()
    strokeRoundRect(RectF(40f, y0, 1240f, y0 + barH), r, accent, 2.5f)

    var tx = 58f
    if (logoTeamBmp != null) {
      legacyDisc(tx + 21f, y0 + barH / 2, 21f, tc, team.optString("short"), logoTeamBmp)
      tx += 52f
    }
    text(24f, heavy, accent)
    val short = team.optString("short").uppercase()
    canvas.drawText(short, tx, y0 + 52f, paint)
    tx += paint.measureText(short) + 14f
    val ev = flipEvent(m)
    val scoreW = measureLegacy(m.optString("score"), 40f, heavy)
    if (ev != null) {
      flipWord(RectF(tx - 4f, y0 + 8f, tx - 4f + scoreW + 90f, y0 + barH - 8f), ev)
      paint.alpha = 255
    } else {
      text(40f, heavy, ink)
      canvas.drawText(m.optString("score"), tx, y0 + 50f, paint)
      fill(tc)
      canvas.drawRoundRect(RectF(tx, y0 + 58f, tx + scoreW, y0 + 62f), 2f, 2f, paint)
      text(17f, Typeface.DEFAULT_BOLD, muted)
      canvas.drawText(m.optString("overs"), tx + scoreW + 12f, y0 + 50f, paint)
    }
    tx += scoreW + 110f
    battersLegacy(m, tx, 400f, y0 + 35f)
    bowlerLineLegacy(m, 880f, y0 + 33f, 17f, maxW = 1224f - 880f)
    chipsRightLegacy(m, 1224f, y0 + 48f, 26f)

    if (hasStrip) stripLegacy(m, 40f, y0 + barH + 6f, 1200f)
    return y0
  }

  /** Blocks: square tiles side by side, each with a small label over its figure,
   * bevelled top and bottom edges. No strip. Mirrors RN Blocks. */
  private fun drawBlocks(m: JSONObject): Float {
    val p = m.getJSONObject("palette")
    val bg = colorCss(p.optString("bg"), Color.rgb(16, 20, 28))
    val panel = colorCss(p.optString("panel"), Color.rgb(24, 30, 40))
    val ink = colorCss(p.optString("text"), Color.WHITE)
    val accent = colorCss(p.optString("accent"), Color.rgb(255, 122, 26))
    val team = m.getJSONObject("team")
    val tc = broadcast(colorCss(team.optString("colour"), Color.GRAY))
    val tileH = 80f
    val y0 = 720f - 28f - tileH
    fun tile(x: Float, w: Float, tileBg: Int, label: String, fg: Int) {
      fill(tileBg)
      shadowLegacy(16f, 7f)
      canvas.drawRect(x, y0, x + w, y0 + tileH, paint)
      paint.clearShadowLayer()
      fill(Color.argb(51, 255, 255, 255))
      canvas.drawRect(x, y0, x + w, y0 + 2.5f, paint)
      fill(Color.argb(71, 0, 0, 0))
      canvas.drawRect(x, y0 + tileH - 2.5f, x + w, y0 + tileH, paint)
      text(13f, heavy, fg)
      paint.alpha = 179
      canvas.drawText(label, x + 16f, y0 + 24f, paint)
      paint.alpha = 255
    }
    var tx = 40f
    val shortW = measureLegacy(team.optString("short").uppercase(), 30f, heavy)
    val teamTileW = max(150f, 16f + (if (logoTeamBmp != null) 48f else 0f) + shortW + 18f)
    tile(tx, teamTileW, tc, "TEAM", readableOn(tc))
    if (logoTeamBmp != null) legacyDisc(tx + 16f + 19f, y0 + 52f, 19f, tc, team.optString("short"), logoTeamBmp)
    text(30f, heavy, readableOn(tc))
    canvas.drawText(team.optString("short").uppercase(), tx + 16f + (if (logoTeamBmp != null) 48f else 0f), y0 + 62f, paint)
    tx += teamTileW + 5f
    val scoreW = measureLegacy(m.optString("score"), 30f, heavy)
    val scoreTileW = max(130f, scoreW + 34f)
    tile(tx, scoreTileW, bg, "SCORE", ink)
    val ev = flipEvent(m)
    if (ev != null) {
      flipWord(RectF(tx + 3f, y0 + 28f, tx + scoreTileW - 3f, y0 + tileH - 6f), ev)
      paint.alpha = 255
    } else {
      text(30f, heavy, ink)
      canvas.drawText(m.optString("score"), tx + 16f, y0 + 62f, paint)
    }
    tx += scoreTileW + 5f
    val oversText = m.optString("overs").substringBefore(' ')
    val oversW = measureLegacy(oversText, 30f, heavy)
    val oversTileW = max(110f, oversW + 34f)
    tile(tx, oversTileW, bg, "OVERS", ink)
    text(30f, heavy, accent)
    canvas.drawText(oversText, tx + 16f, y0 + 62f, paint)
    tx += oversTileW + 5f
    val batters = m.optJSONArray("batters")
    if (batters != null) for (i in 0 until batters.length()) {
      val b = batters.getJSONObject(i)
      val onStrike = b.optBoolean("onStrike")
      val line = b.optString("name").uppercase() + " " + b.optInt("runs") + " (" + b.optInt("balls") + ")"
      val w = max(195f, measureLegacy(line, 21f, if (onStrike) Typeface.DEFAULT_BOLD else Typeface.DEFAULT) + 34f)
      tile(tx, w, panel, if (i == 0 || onStrike) "ON STRIKE" else "BATTER", ink)
      text(21f, if (onStrike) Typeface.DEFAULT_BOLD else Typeface.DEFAULT, ink)
      canvas.drawText(line, tx + 16f, y0 + 58f, paint)
      tx += w + 5f
    }
    var chipsW = 0f
    val chips = m.optJSONArray("chips")
    if (chips != null) {
      for (i in 0 until chips.length()) chipsW += chipWidth(chips.getJSONObject(i), 26f) + 5f
      if (chips.length() > 0) chipsW -= 5f
    }
    val overTileW = max(195f, chipsW + 34f)
    tile(tx, overTileW, bg, "THIS OVER", ink)
    var cx = tx + 16f
    if (chips != null) for (i in 0 until chips.length()) cx += chip(chips.getJSONObject(i), cx, y0 + 40f, 26f) + 5f
    return y0
  }

  /** Badge: a big round team badge with the score, overlapping a rounded info bar.
   * No strip. Mirrors RN Badge. */
  private fun drawBadge(m: JSONObject): Float {
    val p = m.getJSONObject("palette")
    val bg = colorCss(p.optString("bg"), Color.rgb(15, 23, 42))
    val accent = colorCss(p.optString("accent"), Color.rgb(245, 197, 66))
    val team = m.getJSONObject("team")
    val tc = broadcast(colorCss(team.optString("colour"), Color.GRAY))
    val barH = 84f
    val barY = 720f - 28f - barH
    val discR = 66f
    val discCx = 40f + discR
    val discCy = barY + barH / 2
    val barX = discCx + discR - 40f
    fill(bg)
    shadowLegacy(12f, 6f)
    canvas.drawRoundRect(RectF(barX, barY, 1240f, barY + barH), barH / 2, barH / 2, paint)
    paint.clearShadowLayer()
    battersLegacy(m, barX + 56f, 620f, barY + 34f)
    bowlerLineLegacy(m, 900f, barY + 32f, 17f, maxW = 1224f - 900f)
    chipsRightLegacy(m, 1224f, barY + 46f, 24f)

    fill(tc)
    paint.setShadowLayer(12f, 0f, 6f, Color.argb(89, 0, 0, 0))
    canvas.drawCircle(discCx, discCy, discR, paint)
    paint.clearShadowLayer()
    paint.reset()
    paint.isAntiAlias = true
    paint.style = Paint.Style.STROKE
    paint.strokeWidth = 5f
    paint.color = accent
    canvas.drawCircle(discCx, discCy, discR, paint)
    val onTc = readableOn(tc)
    if (logoTeamBmp != null) {
      legacyDisc(discCx, discCy - 24f, 30f, tc, team.optString("short"), logoTeamBmp)
    } else {
      text(17f, heavy, onTc, Paint.Align.CENTER)
      canvas.drawText(team.optString("short").uppercase(), discCx, discCy - 16f, paint)
    }
    val ev = flipEvent(m)
    if (ev != null) {
      // Only the score+overs half flips; the logo stays (all-designs audit).
      canvas.save()
      canvas.clipPath(Path().apply { addCircle(discCx, discCy, discR - 4f, Path.Direction.CW) })
      flipWord(RectF(discCx - 54f, discCy + 4f, discCx + 54f, discCy + 48f), ev)
      paint.alpha = 255
      canvas.restore()
    } else {
      text(34f, heavy, onTc, Paint.Align.CENTER)
      canvas.drawText(m.optString("score"), discCx, discCy + 24f, paint)
      text(15f, Typeface.DEFAULT_BOLD, onTc, Paint.Align.CENTER)
      paint.alpha = 217
      canvas.drawText(m.optString("overs").substringBefore(' '), discCx, discCy + 44f, paint)
      paint.alpha = 255
    }
    return barY
  }

  /** Score bug: a small centred bug, team v team with the score between, the
   * batters and this over on a line underneath. No strip. Mirrors RN Bug. */
  private fun drawBugBar(m: JSONObject): Float {
    val p = m.getJSONObject("palette")
    val bg = colorCss(p.optString("bg"), Color.rgb(10, 12, 16))
    val panel = colorCss(p.optString("panel"), Color.rgb(20, 24, 32))
    val ink = colorCss(p.optString("text"), Color.WHITE)
    val muted = colorCss(p.optString("muted"), Color.LTGRAY)
    val accent = colorCss(p.optString("accent"), Color.rgb(46, 204, 113))
    val team = m.getJSONObject("team")
    val tc = broadcast(colorCss(team.optString("colour"), Color.GRAY))
    val oc = broadcast(colorCss(m.optString("opponentColour"), Color.GRAY))
    val topH = 66f
    val lineH = 38f
    val y0 = 720f - 28f - topH - lineH
    val shortW = measureLegacy(team.optString("short").uppercase(), 24f, heavy)
    val cell1W = 20f + (if (logoTeamBmp != null) 48f else 0f) + shortW + 20f
    val scoreW = measureLegacy(m.optString("score"), 40f, heavy)
    val cell2W = scoreW + 44f
    val vsText = "v " + m.optString("opponent").uppercase()
    val vsW = measureLegacy(vsText, 21f, Typeface.DEFAULT_BOLD)
    val hasOppLogo = !m.isNull("opponentLogo") && m.optString("opponentLogo").isNotEmpty()
    val cell3W = 20f + (if (hasOppLogo) 42f else 0f) + vsW + 20f
    val totalW = cell1W + cell2W + cell3W
    val x0 = (1280f - totalW) / 2
    fill(bg)
    shadowLegacy(12f, 6f)
    canvas.drawRoundRect(RectF(x0, y0, x0 + totalW, y0 + topH), 13f, 13f, paint)
    paint.clearShadowLayer()
    canvas.save()
    canvas.clipPath(Path().apply { addRoundRect(RectF(x0, y0, x0 + totalW, y0 + topH), 13f, 13f, Path.Direction.CW) })
    fill(tc)
    canvas.drawRect(x0, y0, x0 + cell1W, y0 + topH, paint)
    fill(panel)
    canvas.drawRect(x0 + cell1W + cell2W, y0, x0 + totalW, y0 + topH, paint)
    fill(Color.argb(71, 255, 255, 255))
    canvas.drawRect(x0, y0, x0 + totalW, y0 + 2f, paint)
    canvas.restore()
    var tx = x0 + 20f
    if (logoTeamBmp != null) {
      legacyDisc(tx + 19f, y0 + topH / 2, 19f, tc, team.optString("short"), logoTeamBmp)
      tx += 48f
    }
    text(24f, heavy, readableOn(tc))
    canvas.drawText(team.optString("short").uppercase(), tx, y0 + 42f, paint)
    val ev = flipEvent(m)
    if (ev != null) {
      flipWord(RectF(x0 + cell1W + 3f, y0 + 4f, x0 + cell1W + cell2W - 3f, y0 + topH - 4f), ev)
      paint.alpha = 255
    } else {
      text(40f, heavy, ink, Paint.Align.CENTER)
      canvas.drawText(m.optString("score"), x0 + cell1W + cell2W / 2, y0 + 41f, paint)
      text(15f, heavy, accent, Paint.Align.CENTER)
      canvas.drawText(m.optString("overs") + " OV", x0 + cell1W + cell2W / 2, y0 + 59f, paint)
    }
    var ox = x0 + cell1W + cell2W + 20f
    if (hasOppLogo) {
      // The native renderer resolves the fielding badge too (logoOppBmp).
      legacyDisc(ox + 16f, y0 + topH / 2, 16f, oc, m.optString("opponent"), logoOppBmp)
      ox += 42f
    }
    text(21f, Typeface.DEFAULT_BOLD, muted)
    canvas.drawText(vsText, ox, y0 + 42f, paint)

    val batters = m.optJSONArray("batters")
    val batSegs = mutableListOf<String>()
    if (batters != null) for (i in 0 until batters.length()) {
      val b = batters.getJSONObject(i)
      batSegs.add(b.optString("name").uppercase() + " " + b.optInt("runs") + (if (b.optBoolean("onStrike")) "*" else ""))
    }
    var batW = 0f
    for (s in batSegs) batW += measureLegacy(s, 18f, Typeface.DEFAULT_BOLD)
    if (batSegs.size > 1) batW += (batSegs.size - 1) * 14f
    val chips = m.optJSONArray("chips")
    val chipCount = if (chips != null) min(4, chips.length()) else 0
    var chipsW = 0f
    if (chips != null) for (i in chips.length() - chipCount until chips.length()) {
      if (i >= 0) chipsW += chipWidth(chips.getJSONObject(i), 24f) + 5f
    }
    if (chipCount > 0) chipsW -= 5f
    val lineW = 18f + batW + (if (chipCount > 0) 14f + chipsW else 0f) + 18f
    val lineX = (1280f - lineW) / 2
    fill(bg)
    paint.alpha = 242
    canvas.drawRoundRect(RectF(lineX, y0 + topH, lineX + lineW, y0 + topH + lineH), 10f, 10f, paint)
    paint.alpha = 255
    fill(bg)
    canvas.drawRect(lineX, y0 + topH, lineX + lineW, y0 + topH + 10f, paint)
    var lx = lineX + 18f
    if (batters != null) for (i in 0 until batters.length()) {
      val b = batters.getJSONObject(i)
      text(18f, if (b.optBoolean("onStrike")) Typeface.DEFAULT_BOLD else Typeface.DEFAULT, ink)
      canvas.drawText(batSegs[i], lx, y0 + topH + 26f, paint)
      lx += paint.measureText(batSegs[i]) + 14f
    }
    if (chipCount > 0 && chips != null) {
      for (i in chips.length() - chipCount until chips.length()) {
        if (i >= 0) lx += chip(chips.getJSONObject(i), lx, y0 + topH + 7f, 24f) + 5f
      }
    }
    return y0
  }

  /** Lower third: a light plate with a dark tag on top and a red edge, like a news
   * strap, the strip underneath. Mirrors RN LowerThird. */
  private fun drawLowerThird(m: JSONObject): Float {
    val p = m.getJSONObject("palette")
    val bg = colorCss(p.optString("bg"), Color.WHITE)
    val ink = colorCss(p.optString("text"), Color.rgb(16, 24, 40))
    val muted = colorCss(p.optString("muted"), Color.GRAY)
    val accent = colorCss(p.optString("accent"), Color.rgb(214, 40, 57))
    val team = m.getJSONObject("team")
    val tc = broadcast(colorCss(team.optString("colour"), Color.GRAY))
    val hasStrip = (m.optJSONArray("strip")?.length() ?: 0) > 0 || (m.optJSONArray("facts")?.length() ?: 0) > 0
    val plateH = 84f
    val tagH = 38f
    val y0 = 720f - 28f - (if (hasStrip) 30f else 0f) - plateH - tagH
    fill(bg)
    shadowLegacy(12f, 6f)
    canvas.drawRect(40f, y0 + tagH, 1240f, y0 + tagH + plateH, paint)
    paint.clearShadowLayer()
    fill(accent)
    canvas.drawRect(40f, y0 + tagH, 50f, y0 + tagH + plateH, paint)
    val ev = flipEvent(m)
    val scoreW = measureLegacy(m.optString("score"), 42f, heavy)
    if (ev != null) {
      flipWord(RectF(60f, y0 + tagH + 8f, 60f + scoreW + 110f, y0 + tagH + plateH - 8f), ev)
      paint.alpha = 255
    } else {
      text(42f, heavy, ink)
      canvas.drawText(m.optString("score"), 68f, y0 + tagH + 54f, paint)
      text(18f, Typeface.DEFAULT_BOLD, muted)
      canvas.drawText(m.optString("overs") + " OV", 68f + scoreW + 10f, y0 + tagH + 54f, paint)
    }
    battersLegacy(m, 68f + scoreW + 130f, 380f, y0 + tagH + 35f)
    bowlerLineLegacy(m, 900f, y0 + tagH + 33f, 17f, maxW = 1224f - 900f)
    chipsRightLegacy(m, 1224f, y0 + tagH + 48f, 26f)

    val tagText = "LIVE · " + team.optString("short").uppercase() + " v " + m.optString("opponent").uppercase()
    val tagTextW = measureLegacy(tagText, 16f, Typeface.DEFAULT_BOLD)
    val logoW = if (logoTeamBmp != null) 36f else 16f
    val tagW = 16f + logoW + tagTextW + 16f
    fill(Color.rgb(16, 27, 58))
    canvas.drawRect(40f, y0, 40f + tagW, y0 + tagH, paint)
    var tx = 56f
    if (logoTeamBmp != null) {
      legacyDisc(tx + 14f, y0 + tagH / 2, 14f, tc, team.optString("short"), logoTeamBmp)
      tx += 36f
    } else {
      fill(accent)
      canvas.drawCircle(tx + 5f, y0 + tagH / 2, 5f, paint)
      tx += 16f
    }
    text(16f, Typeface.DEFAULT_BOLD, Color.WHITE)
    canvas.drawText(tagText, tx, y0 + 25f, paint)

    if (hasStrip) stripLegacy(m, 40f, y0 + tagH + plateH + 6f, 1200f)
    return y0
  }

  /** Pro gradient: a rich gradient bar with a gold edge and a slanted team block,
   * the strip underneath. Mirrors RN Gradient (TeamBlock + Score + play). */
  private fun drawGradient(m: JSONObject): Float {
    val p = m.getJSONObject("palette")
    val bg = colorCss(p.optString("bg"), Color.rgb(26, 16, 51))
    val panel = colorCss(p.optString("panel"), Color.rgb(43, 27, 82))
    val ink = colorCss(p.optString("text"), Color.WHITE)
    val muted = colorCss(p.optString("muted"), Color.LTGRAY)
    val accent = colorCss(p.optString("accent"), Color.rgb(240, 180, 41))
    val team = m.getJSONObject("team")
    val tc = broadcast(colorCss(team.optString("colour"), Color.GRAY))
    val hasStrip = (m.optJSONArray("strip")?.length() ?: 0) > 0 || (m.optJSONArray("facts")?.length() ?: 0) > 0
    val barH = 86f
    val y0 = 720f - 28f - (if (hasStrip) 30f else 0f) - barH
    val r = min(m.optDouble("corner").toFloat(), 12f)
    paint.reset()
    paint.isAntiAlias = true
    paint.style = Paint.Style.FILL
    paint.setShadowLayer(12f, 0f, 6f, Color.argb(89, 0, 0, 0))
    paint.shader = LinearGradient(40f, 0f, 1240f, 0f, bg, panel, Shader.TileMode.CLAMP)
    canvas.drawRoundRect(RectF(40f, y0, 1240f, y0 + barH), r, r, paint)
    paint.clearShadowLayer()
    paint.shader = null
    canvas.save()
    canvas.clipPath(Path().apply { addRoundRect(RectF(40f, y0, 1240f, y0 + barH), r, r, Path.Direction.CW) })
    fill(accent)
    canvas.drawRect(40f, y0 + barH - 4f, 1240f, y0 + barH, paint)
    val teamW = 168f
    fill(tc)
    canvas.drawPath(Path().apply {
      moveTo(40f, y0)
      lineTo(40f + teamW, y0)
      lineTo(40f + teamW - 22f, y0 + barH)
      lineTo(40f, y0 + barH)
      close()
    }, paint)
    var tx = 60f
    if (logoTeamBmp != null) {
      legacyDisc(tx + 22f, y0 + barH / 2, 22f, tc, team.optString("short"), logoTeamBmp)
      tx += 52f
    }
    text(30f, heavyItalic, readableOn(tc))
    canvas.drawText(team.optString("short").uppercase(), tx, y0 + barH / 2 + 11f, paint)
    val sx = 40f + teamW + 18f
    val ev = flipEvent(m)
    val scoreW = measureLegacy(m.optString("score"), 40f, heavy)
    if (ev != null) {
      flipWord(RectF(sx - 8f, y0 + 6f, sx - 8f + scoreW + 150f, y0 + barH - 6f), ev)
      paint.alpha = 255
    } else {
      text(40f, heavy, ink)
      canvas.drawText(m.optString("score"), sx, y0 + 50f, paint)
      text(15f, Typeface.DEFAULT_BOLD, muted)
      canvas.drawText(m.optString("overs") + " OV · v " + m.optString("opponent").uppercase(), sx, y0 + 72f, paint)
    }
    canvas.restore()
    battersLegacy(m, sx + scoreW + 170f, 380f, y0 + 35f)
    bowlerLineLegacy(m, 920f, y0 + 33f, 17f, maxW = 1224f - 920f)
    chipsRightLegacy(m, 1224f, y0 + 48f, 26f)

    if (hasStrip) stripLegacy(m, 40f, y0 + barH + 6f, 1200f)
    return y0
  }

}
