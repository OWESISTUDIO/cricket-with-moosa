package expo.modules.livestudio

import android.graphics.Canvas
import android.graphics.Color
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RadialGradient
import android.graphics.RectF
import android.graphics.Shader
import android.graphics.Typeface
import java.util.Random
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.sin

/** One frame of a replay's moment animation: which one, coming in or going out, seconds in. */
data class MomentFrame(val kind: String, val out: Boolean, val t: Float, val colour: Int, val sub: String)

/** Lengths in seconds: in, when the screen is covered going in, out, when covered going out. */
object MomentTiming {
  /** Every moment plays this much slower than its drawn timeline (longer on screen). */
  const val SLOW = 1.5f

  fun of(kind: String): FloatArray = when (kind) {
    "six" -> floatArrayOf(1.6f, 0.95f, 0.8f, 0.4f)
    "wicket", "caught", "lbw", "runout", "stumped", "hitwicket" -> floatArrayOf(2.0f, 1.35f, 1.0f, 0.45f)
    else -> floatArrayOf(1.6f, 1.05f, 0.8f, 0.38f)
  }

  /** SIX / FOUR / WICKET labels from the app; anything else keeps the plain wipe. */
  fun kindOf(label: String, how: String = ""): String? = when (label.uppercase()) {
    "SIX", "SIX!", "6" -> "six"
    "FOUR", "FOUR!", "4" -> "four"
    "WICKET", "WICKET!", "OUT" -> when (how.lowercase()) {
      "caught" -> "caught"
      "lbw" -> "lbw"
      "runout" -> "runout"
      "stumped" -> "stumped"
      "hitwicket" -> "hitwicket"
      else -> "wicket"
    }
    else -> null
  }
}

/**
 * The broadcast moment animations (the same as the approved preview), drawn on the overlay:
 * SIX — the bat sends the ball through the screen, which closes along its line and splits open;
 * WICKET — the ball hits the stumps, bails fly, OUT!, the screen shatters and falls away;
 * FOUR — a burning ball races to the rope, the rope lights, a wave floods across.
 * The replay starts underneath while the screen is covered.
 */
class MomentPainter(private val W: Float, private val H: Float) {
  private val tall = H > W
  private val s = min(W, H) / 720f
  private val p = Paint(Paint.ANTI_ALIAS_FLAG)
  private val gold = Color.rgb(255, 201, 60)
  private val italic = Typeface.create("sans-serif-condensed", Typeface.BOLD_ITALIC)
  private val bold = Typeface.create("sans-serif-condensed", Typeface.BOLD)

  private class Shard(val tri: FloatArray, val cx: Float, val cy: Float, val vx: Float, val vy: Float, val w: Float, val shade: Float)
  private val shards: List<Shard>

  init {
    val r = Random(3)
    val cols = if (tall) 5 else 9
    val rows = if (tall) 9 else 5
    val cw = W / cols
    val rh = H / rows
    val pts = Array(rows + 1) { y -> Array(cols + 1) { x ->
      floatArrayOf(
        x * cw + if (x in 1 until cols) (r.nextFloat() - 0.5f) * cw * 0.6f else 0f,
        y * rh + if (y in 1 until rows) (r.nextFloat() - 0.5f) * rh * 0.6f else 0f,
      )
    } }
    val list = ArrayList<Shard>()
    for (y in 0 until rows) for (x in 0 until cols) {
      val a = pts[y][x]; val b = pts[y][x + 1]; val d = pts[y + 1][x + 1]; val e = pts[y + 1][x]
      for (t in listOf(arrayOf(a, b, d), arrayOf(a, d, e))) {
        val cx = (t[0][0] + t[1][0] + t[2][0]) / 3
        val cy = (t[0][1] + t[1][1] + t[2][1]) / 3
        val tri = floatArrayOf(t[0][0] - cx, t[0][1] - cy, t[1][0] - cx, t[1][1] - cy, t[2][0] - cx, t[2][1] - cy)
        list.add(Shard(tri, cx, cy, (cx - W / 2) * (0.6f + r.nextFloat()), -200f - r.nextFloat() * 300f, (r.nextFloat() - 0.5f) * 8f, r.nextFloat()))
      }
    }
    shards = list
  }

  // ---- maths --------------------------------------------------------------------------------
  private fun seg(t: Float, a: Float, b: Float) = ((t - a) / (b - a)).coerceIn(0f, 1f)
  private fun eOut(t: Float) = 1f - (1f - t).pow(3)
  private fun eIn(t: Float) = t * t * t
  private fun eInOut(t: Float) = if (t < 0.5f) 4f * t * t * t else 1f - (-2f * t + 2f).pow(3) / 2f
  private fun back(t: Float): Float { val c1 = 1.9f; val c3 = c1 + 1f; return 1f + c3 * (t - 1f).pow(3) + c1 * (t - 1f).pow(2) }
  private fun darker(c: Int, k: Float) = Color.rgb((Color.red(c) * k).toInt(), (Color.green(c) * k).toInt(), (Color.blue(c) * k).toInt())

  // ---- pieces ---------------------------------------------------------------------------------
  private fun fill(c: Int, alpha: Float = 1f) {
    p.reset(); p.isAntiAlias = true; p.style = Paint.Style.FILL; p.color = c; p.alpha = (alpha.coerceIn(0f, 1f) * Color.alpha(c)).toInt()
  }

  private fun poly(c: Canvas, pts: FloatArray, colour: Int, alpha: Float = 1f) {
    val path = Path()
    path.moveTo(pts[0], pts[1])
    var i = 2
    while (i < pts.size) { path.lineTo(pts[i], pts[i + 1]); i += 2 }
    path.close()
    fill(colour, alpha)
    c.drawPath(path, p)
  }

  private fun ball(c: Canvas, x: Float, y: Float, r: Float, spin: Float) {
    c.save(); c.translate(x, y); c.rotate(spin * 57.3f)
    fill(Color.WHITE)
    p.setShadowLayer(r * 0.5f, 0f, r * 0.15f, Color.argb(115, 0, 0, 0))
    c.drawCircle(0f, 0f, r, p)
    p.clearShadowLayer()
    p.style = Paint.Style.STROKE; p.color = Color.rgb(209, 15, 37); p.strokeWidth = max(1.5f, r * 0.07f)
    for (o in floatArrayOf(-0.1f, 0.1f)) {
      val path = Path(); path.moveTo(-r, o * r); path.quadTo(0f, o * r + r * 0.18f, r, o * r); c.drawPath(path, p)
    }
    c.restore()
  }

  private fun bat(c: Canvas, x: Float, y: Float, k: Float, angleRad: Float) {
    c.save(); c.translate(x, y); c.rotate(angleRad * 57.2958f); c.scale(k * s, k * s)
    fill(Color.rgb(30, 30, 34)); c.drawRoundRect(RectF(-9f, -70f, 9f, 2f), 9f, 9f, p)
    fill(Color.rgb(242, 214, 160)); c.drawRoundRect(RectF(-26f, -270f, 26f, -65f), 20f, 20f, p)
    p.style = Paint.Style.STROKE; p.strokeWidth = 4f; p.color = Color.rgb(196, 150, 88); c.drawRoundRect(RectF(-26f, -270f, 26f, -65f), 20f, 20f, p)
    p.color = Color.rgb(214, 176, 116); c.drawLine(0f, -255f, 0f, -85f, p)
    c.restore()
  }

  private fun bigText(c: Canvas, txt: String, x: Float, y: Float, size: Float, colour: Int, stroke: Int?, scale: Float = 1f, alpha: Float = 1f, slanted: Boolean = true) {
    if (!alpha.isFinite() || !scale.isFinite() || alpha <= 0f || scale <= 0f) return
    val alpha = alpha.coerceIn(0f, 1f)
    c.save(); c.translate(x, y); c.scale(scale, scale)
    p.reset(); p.isAntiAlias = true; p.textAlign = Paint.Align.CENTER; p.typeface = if (slanted) italic else bold; p.textSize = size * s
    // A long name (the sub line) ran off both edges at full size:
    // shrink to the frame instead of clipping it.
    val textWidth = p.measureText(txt) * scale
    if (textWidth > W * 0.94f && textWidth > 0f) p.textSize *= (W * 0.94f) / textWidth
    val base = p.textSize * 0.36f
    if (stroke != null) {
      p.style = Paint.Style.STROKE; p.strokeWidth = p.textSize * 0.08f; p.strokeJoin = Paint.Join.ROUND; p.color = stroke; p.alpha = (alpha * 255).toInt()
      c.drawText(txt, 0f, base, p)
    }
    p.style = Paint.Style.FILL; p.color = colour; p.alpha = (alpha * 255).toInt()
    c.drawText(txt, 0f, base, p)
    c.restore()
  }

  private fun flash(c: Canvas, x: Float, y: Float, r: Float, a: Float) {
    if (a <= 0f) return
    p.reset(); p.isAntiAlias = true
    p.shader = RadialGradient(x, y, r * s, Color.argb((a * 255).toInt().coerceIn(0, 255), 255, 255, 255), Color.argb(0, 255, 255, 255), Shader.TileMode.CLAMP)
    c.drawCircle(x, y, r * s, p)
    p.shader = null
  }

  private fun sparks(c: Canvas, x: Float, y: Float, t: Float, n: Int, seed: Long, colour: Int, speed: Float = 900f) {
    if (t <= 0f || t >= 1f) return
    val r = Random(seed)
    p.reset(); p.isAntiAlias = true; p.style = Paint.Style.STROKE; p.strokeCap = Paint.Cap.ROUND; p.color = colour
    p.alpha = ((1f - t) * 255).toInt(); p.strokeWidth = (4f * (1f - t) + 1f) * s
    for (i in 0 until n) {
      val a = r.nextFloat() * 2f * PI.toFloat()
      val d = speed * s * (0.4f + r.nextFloat() * 0.6f) * eOut(t) * 0.6f
      val px = x + cos(a) * d
      val py = y + sin(a) * d + 300f * s * t * t
      c.drawLine(px, py, px - cos(a) * 26f * s * (1 - t), py - sin(a) * 26f * s * (1 - t), p)
    }
  }

  // ---- SIX ------------------------------------------------------------------------------------
  private fun sixPanels(c: Canvas, closed: Float, seam: Float, colour: Int) {
    val len = hypot(W, H)
    val nx = H / len
    val ny = W / len
    val off = (1 - closed) * len * 0.75f
    c.save(); c.translate(-nx * off, -ny * off)
    poly(c, floatArrayOf(0f, 0f, W + 40, 0f, 0f, H + 40), colour)
    poly(c, floatArrayOf(0f, 0f, W, 0f, 0f, H * 0.5f), Color.WHITE, 0.12f)
    c.restore()
    c.save(); c.translate(nx * off, ny * off)
    poly(c, floatArrayOf(W + 40, -40f, W, H, -40f, H + 40), darker(colour, 0.72f))
    c.restore()
    if (seam > 0f) {
      p.reset(); p.isAntiAlias = true; p.style = Paint.Style.STROKE; p.color = gold; p.strokeWidth = 10f * s * seam
      p.setShadowLayer(30f * s, 0f, 0f, gold)
      c.drawLine(-20f, H + 20, W + 20, -20f, p)
      p.clearShadowLayer()
    }
  }

  private fun sixIn(c: Canvas, t: Float, colour: Int, sub: String) {
    val hitT = 0.32f
    val hx = W * 0.24f
    val hy = H * 0.74f
    if (t < 0.62f) {
      val sw = seg(t, 0f, hitT + 0.08f)
      c.saveLayerAlpha(null, ((1 - seg(t, 0.45f, 0.62f)) * 255).toInt())
      bat(c, W * 0.17f, H * 0.97f, 1f, -1.35f + eInOut(sw) * 1.9f)
      c.restore()
    }
    if (t < hitT) {
      val k = eIn(seg(t, 0f, hitT))
      ball(c, W * 0.55f + (hx - W * 0.55f) * k, H * 0.42f + (hy - H * 0.42f) * k, (8f + 22f * k) * s, t * 20)
    }
    flash(c, hx, hy, 420f, if (t > hitT) 1 - seg(t, hitT, hitT + 0.2f) else 0f)
    sparks(c, hx, hy, seg(t, hitT, hitT + 0.5f), 26, 7, gold)
    val f = seg(t, hitT, 0.8f)
    val bx = hx + (W + 200 - hx) * eIn(f)
    val by = hy + (-200 - hy) * eIn(f)
    if (f > 0f && f < 1f) {
      p.reset(); p.isAntiAlias = true; p.style = Paint.Style.STROKE; p.strokeCap = Paint.Cap.ROUND; p.strokeWidth = 14f * s
      p.shader = LinearGradient(hx, hy, bx, by, Color.argb(0, 255, 201, 60), gold, Shader.TileMode.CLAMP)
      c.drawLine(hx, hy, bx, by, p)
      p.shader = null
    }
    val closing = eOut(seg(t, 0.5f, 0.95f))
    if (closing > 0f && t < 1.15f) sixPanels(c, closing, 1f, colour)
    if (f > 0f && f < 1f) ball(c, bx, by, (30f + 150f * eIn(f)) * s, t * 30)
    val st = seg(t, 0.72f, 1.05f)
    if (st > 0f) {
      val open = eInOut(seg(t, 1.15f, 1.55f))
      if (open > 0f) sixPanels(c, 1 - open, 1 - open, colour)
      val sc = back(min(1f, st * 1.2f)) * (1 - open * 0.55f)
      val y = H * 0.46f - open * 140f * s
      sparks(c, W / 2, H * 0.46f, seg(t, 0.78f, 1.3f), 40, 11, Color.WHITE, 1200f)
      bigText(c, "6", W / 2, y - 30f * s, 360f, gold, darker(colour, 0.4f), sc, 1 - open)
      bigText(c, "S I X", W / 2, y + 150f * s, 80f, Color.WHITE, null, sc, 1 - open, false)
      if (sub.isNotBlank()) bigText(c, sub, W / 2, y + 225f * s, 40f, gold, null, sc, 1 - open, false)
    }
  }

  private fun sixOut(c: Canvas, t: Float, colour: Int) {
    val oc = 0.4f
    val closed = if (t < oc) eOut(t / oc) else 1 - eInOut(seg(t, oc + 0.1f, 0.8f))
    sixPanels(c, closed, closed, colour)
    if (t < oc + 0.1f && t > oc * 0.6f) bigText(c, "6", W / 2, H / 2, 200f, gold, darker(colour, 0.4f), 1f, seg(t, oc * 0.6f, oc))
  }

  // ---- WICKET ---------------------------------------------------------------------------------
  private fun shatter(c: Canvas, cover: Float, fall: Float, colour: Int) {
    val ix = W / 2
    val iy = H * 0.55f
    val maxD = hypot(W, H) * 0.6f
    for (sh in shards) {
      val d = hypot(sh.cx - ix, sh.cy - iy) / maxD
      val a = ((cover - d * 0.5f) / 0.5f).coerceIn(0f, 1f)
      if (a <= 0f) continue
      val ft = (fall * 1.6f - d * 0.6f).coerceIn(0f, 1f)
      val ty = sh.vy * s * ft + 1800f * s * ft * ft
      if (ty > H + 300) continue
      c.save(); c.translate(sh.cx + sh.vx * ft, sh.cy + ty); c.rotate(sh.w * ft * 57.3f)
      val k = 0.6f + 0.4f * eOut(a); c.scale(k, k)
      val shade = 0.62f + sh.shade * 0.25f
      poly(c, sh.tri, darker(colour, shade), min(1f, a * 2))
      p.style = Paint.Style.STROKE; p.strokeWidth = 2f; p.color = Color.argb(140, 255, 255, 255)
      val path = Path(); path.moveTo(sh.tri[0], sh.tri[1]); path.lineTo(sh.tri[2], sh.tri[3]); path.lineTo(sh.tri[4], sh.tri[5]); path.close(); c.drawPath(path, p)
      c.restore()
    }
  }

  private fun stumps(c: Canvas, t: Float) {
    val base = H * 0.86f
    val gap = 46f * s
    val hgt = 330f * s
    val k = eOut(t.coerceIn(0f, 1f))
    val tilt = floatArrayOf(-0.5f * k, 0.9f * k, 0.45f * k)
    for (i in 0..2) {
      c.save(); c.translate(W / 2 + (i - 1) * gap, base); c.rotate(tilt[i] * 57.3f); if (i == 1) c.scale(1f, 1 - 0.35f * k)
      p.reset(); p.isAntiAlias = true
      p.shader = LinearGradient(-9f * s, 0f, 9f * s, 0f, intArrayOf(Color.rgb(217, 185, 138), Color.rgb(255, 241, 214), Color.rgb(184, 145, 92)), null, Shader.TileMode.CLAMP)
      c.drawRoundRect(RectF(-9f * s, -hgt, 9f * s, 0f), 8f * s, 8f * s, p)
      p.shader = null
      c.restore()
    }
  }

  private fun bails(c: Canvas, t: Float) {
    val top = H * 0.86f - 338f * s
    for ((i, dir) in listOf(0 to -1f, 1 to 1f)) {
      val bx = W / 2 + (if (i == 1) 23f else -23f) * s + dir * 520f * s * t
      val by = top - 900f * s * t + 1500f * s * t * t
      c.save(); c.translate(bx, by); c.rotate(dir * t * 14f * 57.3f)
      fill(Color.rgb(255, 246, 224)); c.drawRoundRect(RectF(-30f * s, -7f * s, 30f * s, 7f * s), 7f * s, 7f * s, p)
      c.restore()
    }
  }

  /** Two gloves cupped together (a fielder's hands, or the keeper's). */
  private fun gloves(c: Canvas, x: Float, y: Float, k: Float, tint: Int) {
    for (side in intArrayOf(-1, 1)) {
      c.save(); c.translate(x + side * 34f * s * k, y); c.rotate(side * -18f)
      fill(tint); c.drawRoundRect(RectF(-30f * s * k, -46f * s * k, 30f * s * k, 46f * s * k), 26f * s * k, 26f * s * k, p)
      p.style = Paint.Style.STROKE; p.strokeWidth = 3f * s; p.color = Color.argb(120, 0, 0, 0)
      for (f in 0..2) { val fx = (-16f + f * 16f) * s * k; c.drawLine(fx, -40f * s * k, fx, -12f * s * k, p) }
      c.restore()
    }
  }

  /** A batter's leg pad, upright. */
  private fun pad(c: Canvas, x: Float, y: Float) {
    fill(Color.rgb(248, 248, 244)); c.drawRoundRect(RectF(x - 46f * s, y - 150f * s, x + 46f * s, y + 150f * s), 40f * s, 40f * s, p)
    p.style = Paint.Style.STROKE; p.strokeWidth = 4f * s; p.color = Color.rgb(200, 200, 196)
    for (k in 0..3) { val ly = y - 110f * s + k * 70f * s; c.drawLine(x - 40f * s, ly, x + 40f * s, ly, p) }
    c.drawLine(x, y - 140f * s, x, y + 140f * s, p)
  }

  /**
   * Every wicket: its own action first — bowled (the stumps go), caught (the ball up and into a
   * fielder's hands), lbw (the ball on the pad and the tracking line to the stumps), run out (a
   * throw from the side, the bat short of the crease), stumped (the keeper's gloves), hit wicket
   * (the bat itself falls back onto the stumps) — then the plate with its name and the screen
   * shattering, the same for all.
   */
  private fun wicketIn(c: Canvas, t: Float, colour: Int, sub: String, how: String = "wicket") {
    val cover = 1.35f
    if (t >= cover) { shatter(c, 1f, seg(t, cover + 0.1f, 2.0f), colour); return }
    val hitT = 0.55f
    val shake = if (t > hitT && t < hitT + 0.4f) sin(t * 90f) * 18f * s * (1 - seg(t, hitT, hitT + 0.4f)) else 0f
    c.save(); c.translate(shake, shake * 0.4f)
    fill(Color.BLACK, 0.55f * eOut(seg(t, 0f, 0.25f))); c.drawRect(-40f, -40f, W + 40, H + 40, p)
    val rise = (1 - eOut(seg(t, 0f, 0.3f))) * 500f * s
    var hitX = W / 2
    var hitY = H * 0.66f
    when (how) {
      "caught" -> {
        // The ball goes up from the bat, hangs, and drops into the hands rising to meet it.
        hitX = W / 2; hitY = H * 0.6f
        val up = seg(t, 0.05f, hitT)
        val bx = W * 0.2f + (hitX - W * 0.2f) * up
        val by = H * 0.92f - sin(up * PI.toFloat()) * H * 0.75f * (1 - up * 0.2f) + (hitY - H * 0.92f) * up * up
        gloves(c, hitX, hitY + 40f * s + rise + (1 - eOut(seg(t, 0.15f, 0.5f))) * 400f * s, 1.2f, Color.rgb(245, 222, 179))
        if (t < hitT + 0.1f) ball(c, if (t < hitT) bx else hitX, if (t < hitT) by else hitY, 24f * s, t * 30)
      }
      "lbw" -> {
        // The ball thuds into the pad; a red line tracks on to the stumps behind.
        hitX = W * 0.44f; hitY = H * 0.62f
        c.saveLayerAlpha(null, 120)
        c.save(); c.translate(W * 0.12f, rise); stumps(c, 0f); c.restore()
        c.restore()
        c.save(); c.translate(0f, rise); pad(c, hitX + 50f * s, hitY); c.restore()
        if (t < hitT) {
          val k = eIn(seg(t, 0.2f, hitT))
          ball(c, W * 0.05f + (hitX - W * 0.05f) * k, H * 0.5f + (hitY - H * 0.5f) * k, (14f + 14f * k) * s, t * 25)
        }
        val tr = eOut(seg(t, 0.6f, 0.9f))
        if (tr > 0f) {
          val tx = hitX + (W * 0.62f - hitX) * tr
          val ty = hitY + (H * 0.66f - hitY) * tr
          p.reset(); p.isAntiAlias = true; p.style = Paint.Style.STROKE; p.strokeWidth = 14f * s; p.strokeCap = Paint.Cap.ROUND; p.color = Color.argb(200, 230, 30, 40)
          c.drawLine(hitX, hitY, tx, ty, p)
          fill(Color.argb(220, 230, 30, 40)); c.drawCircle(tx, ty, 22f * s, p)
          bigText(c, "HITTING", W * 0.62f, H * 0.66f - 220f * s, 34f, Color.WHITE, Color.argb(160, 200, 20, 30), 1f, tr, false)
        }
      }
      "runout" -> {
        // A throw from the side breaks the stumps; the bat slides in, short of the crease.
        c.save(); c.translate(0f, rise)
        stumps(c, seg(t, hitT, hitT + 0.35f))
        p.reset(); p.isAntiAlias = true; p.style = Paint.Style.STROKE; p.strokeWidth = 6f * s; p.color = Color.argb(220, 255, 255, 255)
        c.drawLine(W / 2 - 160f * s, H * 0.86f + 6f * s, W / 2 + 160f * s, H * 0.86f + 6f * s, p)
        val slide = eOut(seg(t, 0.2f, 0.75f))
        c.save(); c.translate(W * 0.12f + (W / 2 - 230f * s - W * 0.12f) * slide, H * 0.86f - 20f * s); c.rotate(-80f)
        fill(Color.rgb(242, 214, 160)); c.drawRoundRect(RectF(-24f * s, -120f * s, 24f * s, 60f * s), 18f * s, 18f * s, p)
        c.restore()
        c.restore()
        if (t < hitT) {
          val k = eIn(seg(t, 0.3f, hitT))
          val bx = W + 40f + (hitX - W - 40f) * k
          val by = H * 0.5f + (hitY - H * 0.5f) * k
          p.reset(); p.isAntiAlias = true; p.style = Paint.Style.STROKE; p.strokeWidth = 5f * s; p.color = Color.argb(150, 255, 255, 255)
          for (i in 1..3) c.drawLine(bx + i * 40f * s, by - (i - 2) * 10f * s, bx + i * 40f * s + 90f * s, by - (i - 2) * 10f * s, p)
          ball(c, bx, by, 22f * s, t * 40)
        }
        if (t > hitT) bails(c, seg(t, hitT, hitT + 0.9f) * 0.9f)
      }
      "stumped" -> {
        // The keeper's gloves come in from behind and take the bails off.
        c.save(); c.translate(0f, rise)
        stumps(c, seg(t, hitT, hitT + 0.35f) * 0.4f)
        c.restore()
        val sweep = eIn(seg(t, 0.25f, hitT))
        val gx = W * 0.8f + (W / 2 + 70f * s - W * 0.8f) * sweep
        gloves(c, if (t < hitT + 0.3f) gx else W / 2 + 70f * s, H * 0.86f - 300f * s + rise, 1f, Color.rgb(250, 250, 250))
        if (t > hitT) bails(c, seg(t, hitT, hitT + 0.9f) * 0.9f)
        hitY = H * 0.86f - 330f * s
      }
      "hitwicket" -> {
        // No ball near the stumps: the bat itself comes down on them — the
        // batsman overbalances as he plays and his bat falls back across the
        // tops, breaking his own wicket.
        c.save(); c.translate(0f, rise)
        stumps(c, seg(t, hitT, hitT + 0.35f))
        if (t < hitT + 0.02f) {
          val top = H * 0.86f - 338f * s
          fill(Color.rgb(255, 246, 224)); c.drawRect(W / 2 - 53f * s, top, W / 2 - 3f * s, top + 12f * s, p); c.drawRect(W / 2 + 3f * s, top, W / 2 + 53f * s, top + 12f * s, p)
        }
        c.restore()
        val fall = eIn(seg(t, 0.15f, hitT))
        val gripX = W / 2 + 170f * s - 60f * s * fall
        val gripY = H * 0.86f - 400f * s + rise + 90f * s * fall
        // The bat stays where it fell, lying across the broken stumps, until
        // the shatter takes the screen — it never pops out of existence.
        bat(c, gripX, gripY, 1f, 0.9f + fall * 1.75f)
        if (t > hitT) bails(c, seg(t, hitT, hitT + 0.9f) * 0.9f)
      }
      else -> {
        c.save(); c.translate(0f, rise)
        stumps(c, seg(t, hitT, hitT + 0.35f))
        if (t < hitT + 0.02f) {
          val top = H * 0.86f - 338f * s
          fill(Color.rgb(255, 246, 224)); c.drawRect(W / 2 - 53f * s, top, W / 2 - 3f * s, top + 12f * s, p); c.drawRect(W / 2 + 3f * s, top, W / 2 + 53f * s, top + 12f * s, p)
        }
        c.restore()
        if (t > hitT) bails(c, seg(t, hitT, hitT + 0.9f) * 0.9f)
        if (t < hitT) {
          val k = eIn(seg(t, 0.25f, hitT))
          ball(c, -60f + (W / 2 - 10 + 60) * k, H * 0.45f + (H * 0.66f - H * 0.45f) * k, (14f + 18f * k) * s, t * 25)
        }
      }
    }
    flash(c, hitX, hitY, 520f, if (t > hitT) 1 - seg(t, hitT, hitT + 0.25f) else 0f)
    sparks(c, hitX, hitY, seg(t, hitT, hitT + 0.6f), 34, 5, if (how == "caught") gold else Color.WHITE, 1100f)
    val word = when (how) { "caught" -> "CAUGHT!"; "lbw" -> "LBW!"; "runout" -> "RUN OUT!"; "stumped" -> "STUMPED!"; "hitwicket" -> "HIT WICKET!"; else -> "OUT!" }
    val o = seg(t, 0.72f, 1.0f)
    if (o > 0f) {
      val b = back(o)
      val half = if (word.length > 5) 330f else 250f
      c.save(); c.translate(W / 2, H * 0.3f); c.rotate(-3.4f); c.scale(b, b)
      fill(Color.WHITE); c.drawRoundRect(RectF(-half * s, -95f * s, half * s, 95f * s), 24f * s, 24f * s, p)
      fill(colour); c.drawRect(-half * s, 70f * s, half * s, 95f * s, p)
      c.restore()
      bigText(c, word, W / 2, H * 0.3f - 8f * s, if (word.length > 5) 130f else 170f, colour, null, b)
      if (sub.isNotBlank()) bigText(c, sub, W / 2, H * 0.3f + 135f * s, 40f, Color.WHITE, Color.argb(160, 0, 0, 0), b, 1f, false)
    }
    c.restore()
    val cv = seg(t, 1.0f, cover)
    if (cv > 0f) shatter(c, cv, 0f, colour)
  }

  private fun wicketOut(c: Canvas, t: Float, colour: Int) {
    shatter(c, seg(t, 0f, 0.45f) * 2f, seg(t, 0.55f, 1.0f), colour)
  }

  // ---- FOUR -----------------------------------------------------------------------------------
  private fun rope(c: Canvas, glow: Float) {
    p.reset(); p.isAntiAlias = true; p.style = Paint.Style.STROKE; p.strokeWidth = 12f * s
    p.color = if (glow > 0f) Color.rgb(255, (255 - 55 * glow).toInt(), (255 - 195 * glow).toInt()) else Color.WHITE
    if (glow > 0f) p.setShadowLayer(50f * s * glow, 0f, 0f, gold)
    val path = Path()
    if (tall) { path.moveTo(-20f, H * 0.9f); path.quadTo(W * 0.5f, H * 0.8f, W + 20, H * 0.9f) } else { path.moveTo(W * 0.86f, -20f); path.quadTo(W * 0.74f, H * 0.5f, W * 0.86f, H + 20) }
    c.drawPath(path, p)
    p.clearShadowLayer()
  }

  private fun wave(c: Canvas, pr: Float, fromRight: Boolean, colour: Int) {
    val x = if (fromRight) W * 1.15f - pr * W * 1.45f else -W * 0.15f + pr * W * 1.45f
    val path = Path()
    val bend = 160f * s
    if (fromRight) {
      path.moveTo(W + 10, -10f); path.lineTo(x, -10f); path.cubicTo(x - bend, H * 0.35f, x + bend, H * 0.65f, x, H + 10); path.lineTo(W + 10, H + 10)
    } else {
      path.moveTo(-10f, -10f); path.lineTo(x, -10f); path.cubicTo(x + bend, H * 0.35f, x - bend, H * 0.65f, x, H + 10); path.lineTo(-10f, H + 10)
    }
    path.close()
    fill(colour); c.drawPath(path, p)
    c.save(); c.clipPath(path)
    fill(Color.WHITE, 0.18f)
    for (i in 0 until 6) {
      val sx = x + (if (fromRight) 1 else -1) * (60f + i * 140f) * s
      c.drawRect(sx, 0f, sx + 50f * s, H, p)
    }
    c.restore()
  }

  private fun fourIn(c: Canvas, t: Float, colour: Int, sub: String) {
    val hitT = 0.6f
    val cover = 1.05f
    val gy = if (tall) H * 0.86f else H * 0.8f
    val endX = if (tall) W * 0.5f else W * 0.8f
    val k = eIn(seg(t, 0.05f, hitT))
    val bx = -60f + (endX + 60f) * k
    rope(c, seg(t, hitT, hitT + 0.15f) * (1 - seg(t, hitT + 0.3f, hitT + 0.6f) * 0.4f))
    if (t < hitT + 0.05f) {
      val r = Random(9)
      for (i in 0 until 40) {
        val backD = r.nextFloat() * 360f * s * k
        val a = 1 - backD / (360f * s)
        fill(Color.rgb(255, (120 + 120 * r.nextFloat()).toInt(), 40), a * 0.8f)
        c.drawCircle(bx - backD, gy - r.nextFloat() * 40f * s * a + 10f * s, (6f + 16f * a * r.nextFloat()) * s, p)
      }
      ball(c, bx, gy, 22f * s, t * 40)
    }
    flash(c, endX, gy, 400f, if (t > hitT) 1 - seg(t, hitT, hitT + 0.25f) else 0f)
    sparks(c, endX, gy, seg(t, hitT, hitT + 0.5f), 30, 13, gold)
    val pr = eInOut(seg(t, hitT + 0.1f, cover))
    if (pr > 0f && t < cover + 0.05f) wave(c, pr, true, colour)
    if (t >= cover) wave(c, 1 - eInOut(seg(t, cover + 0.15f, 1.6f)), true, colour)
    val tx = seg(t, hitT + 0.15f, hitT + 0.5f)
    if (tx > 0f) {
      val gone = 1 - seg(t, cover + 0.15f, cover + 0.45f)
      val ink = darker(colour, 0.35f)
      if (tall) {
        bigText(c, "4", W / 2, H * 0.4f, 300f, gold, ink, back(tx), gone)
        bigText(c, "FOUR", W / 2, H * 0.4f + 230f * s, 150f, Color.WHITE, ink, back(tx), gone)
      } else {
        bigText(c, "4", W / 2 - 330f * s, H / 2, 300f, gold, ink, back(tx), gone)
        bigText(c, "FOUR", W / 2 + 110f * s, H / 2 + 10f * s, 190f, Color.WHITE, ink, back(tx), gone)
      }
      if (sub.isNotBlank()) bigText(c, sub, W / 2, if (tall) H * 0.4f + 340f * s else H / 2 + 150f * s, 40f, gold, null, back(tx), gone, false)
    }
  }

  private fun fourOut(c: Canvas, t: Float, colour: Int) {
    val oc = 0.38f
    val pr = if (t < oc) eInOut(t / oc) else 1 - eInOut(seg(t, oc + 0.1f, 0.8f))
    wave(c, pr, false, colour)
  }

  fun draw(c: Canvas, f: MomentFrame) {
    // Zero/NaN frame size or progress: gradients with radius <= 0
    // throw, NaN t drew NaN geometry. Skip / clamp.
    if (!W.isFinite() || !H.isFinite() || W <= 0f || H <= 0f) return
    val f = f.copy(t = if (f.t.isFinite()) f.t.coerceAtLeast(0f) else 0f, sub = f.sub.take(80))
    when (f.kind) {
      "six" -> if (f.out) sixOut(c, f.t, f.colour) else sixIn(c, f.t, f.colour, f.sub)
      "wicket", "caught", "lbw", "runout", "stumped", "hitwicket" -> if (f.out) wicketOut(c, f.t, f.colour) else wicketIn(c, f.t, f.colour, f.sub, f.kind)
      else -> if (f.out) fourOut(c, f.t, f.colour) else fourIn(c, f.t, f.colour, f.sub)
    }
  }

}
