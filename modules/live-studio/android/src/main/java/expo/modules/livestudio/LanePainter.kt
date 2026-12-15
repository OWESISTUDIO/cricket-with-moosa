package expo.modules.livestudio

import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.graphics.Typeface
import kotlin.math.abs
import kotlin.math.sin

/**
 * The lane just above the scoreboard, where the celebrations travel: the decorated
 * milestone truck (a batsman's 50 / 100 / 150 written big on its side) and the duck
 * (a batsman out for 0, his name and the 0 riding with it). Drawn with shapes only —
 * no assets — mirroring src/design/LaneAnimations.tsx, which draws the same pair for
 * the app's own overlay picture. Coordinates are the stream frame's (1280×720 wide).
 */
object LanePainter {
  private val heavy = Typeface.create("sans-serif-condensed", Typeface.BOLD)
  private val paint = Paint(Paint.ANTI_ALIAS_FLAG)

  private fun fill(c: Int) {
    paint.reset()
    paint.isAntiAlias = true
    paint.color = c
  }

  private fun stroke(c: Int, width: Float) {
    paint.reset()
    paint.isAntiAlias = true
    paint.style = Paint.Style.STROKE
    paint.strokeWidth = width
    paint.color = c
  }

  private fun text(size: Float, c: Int, align: Paint.Align = Paint.Align.CENTER) {
    paint.reset()
    paint.isAntiAlias = true
    paint.textSize = size
    paint.typeface = heavy
    paint.color = c
    paint.textAlign = align
  }

  /** [lane] at progress t across a frame [w] wide. The truck drives ON the board:
   * its wheels rest exactly on [barTop]; the duck keeps its small gap above it. */
  fun draw(canvas: Canvas, lane: LaneFrame, w: Float, barTop: Float) {
    // Non-finite geometry drew NaN coordinates (and a huge name made
    // fit() quadratic): clamp progress, cap the name.
    if (!w.isFinite() || !barTop.isFinite() || w <= 0f) return
    val lane = lane.copy(
      t = if (lane.t.isFinite()) lane.t.coerceIn(0f, 1f) else 0f,
      name = lane.name.take(60),
      main = lane.main.take(12),
    )
    when (lane.kind) {
      "truck" -> truck(canvas, lane, w, barTop)
      "duck" -> duck(canvas, lane, w, barTop - 8f)
    }
  }

  private fun easeOutCubic(u: Float) = 1f - (1f - u) * (1f - u) * (1f - u)
  private fun easeInCubic(u: Float) = u * u * u

  /** The truck's journey as a fraction of its full travel: it rolls in decelerating,
   * parks at [pc] (centred on the board) for the middle stretch, then accelerates
   * away. The same curve the RN lane samples (LaneAnimations' truckPose). */
  private fun truckP(t: Float, pc: Float): Float = when {
    t < 0.34f -> pc * easeOutCubic(t / 0.34f)
    t < 0.56f -> pc
    else -> pc + (1f - pc) * easeInCubic((t - 0.56f) / 0.44f)
  }

  /** The rolling rumble: alive only while the wheels turn, settled while parked. */
  private fun truckBob(t: Float): Float = when {
    t < 0.34f -> {
      val u = t / 0.34f
      sin(u * Math.PI.toFloat()) * sin(u * 4f * Math.PI.toFloat()) * 2.2f
    }
    t < 0.56f -> 0f
    else -> {
      val v = (t - 0.56f) / 0.44f
      sin(v * Math.PI.toFloat()) * sin(v * 5f * Math.PI.toFloat()) * 2.2f
    }
  }

  private fun truck(canvas: Canvas, lane: LaneFrame, w: Float, floor: Float) {
    val truckW = 176f
    val startX = -truckW - 24f
    val span = w + truckW + 48f
    val pc = (w / 2f - truckW / 2f - startX) / span
    val x = startX + truckP(lane.t, pc) * span
    // 112 tall in all; the wheels' bottoms land exactly on the floor (the board's
    // top edge), and the bob lifts the body only while it is rolling.
    val top = floor - 112f - truckBob(lane.t)

    // The name board riding on the cargo roof: navy, gold-framed, the batsman's
    // name on the truck itself — no plate underneath any more.
    fill(Color.rgb(11, 20, 46))
    canvas.drawRoundRect(RectF(x + 1f, top + 2f, x + 117f, top + 20f), 4f, 4f, paint)
    stroke(Color.rgb(255, 201, 60), 2f)
    canvas.drawRoundRect(RectF(x + 2f, top + 3f, x + 116f, top + 19f), 3f, 3f, paint)
    // The name shrinks to fit the board before it ever truncates — the same
    // shrink-to-fit the RN board applies — and the baseline follows the size.
    var nameSize = 13f
    text(nameSize, Color.WHITE)
    while (paint.measureText(lane.name.uppercase()) > 104f && nameSize > 7f) {
      nameSize -= 0.5f
      paint.textSize = nameSize
    }
    canvas.drawText(fit(lane.name.uppercase(), 104f), x + 59f, top + 11f + nameSize * 0.35f, paint)

    // Cargo box: deep green with a gold frame, diamond rows, the number big on its
    // side. Every painted part is fully opaque — one solid truck, no ghost panels.
    fill(Color.rgb(14, 122, 79))
    canvas.drawRect(RectF(x, top + 24f, x + 118f, top + 88f), paint)
    stroke(Color.rgb(255, 201, 60), 3f)
    canvas.drawRect(RectF(x + 1.5f, top + 25.5f, x + 116.5f, top + 86.5f), paint)
    val diamond = { cx: Float, cy: Float, c: Int ->
      fill(c)
      canvas.save()
      canvas.translate(cx, cy)
      canvas.rotate(45f)
      canvas.drawRect(RectF(-5f, -5f, 5f, 5f), paint)
      canvas.restore()
    }
    for (i in 0 until 5) {
      diamond(x + 14f + i * 22f, top + 33f, if (i % 2 == 0) Color.rgb(255, 201, 60) else Color.rgb(215, 38, 61))
      diamond(x + 14f + i * 22f, top + 79f, if (i % 2 == 0) Color.rgb(215, 38, 61) else Color.rgb(255, 201, 60))
    }
    fill(Color.rgb(7, 80, 46))
    canvas.drawRect(RectF(x + 24f, top + 40f, x + 94f, top + 74f), paint)
    text(38f, Color.WHITE)
    canvas.drawText(lane.main, x + 59f, top + 68f, paint)

    // Cab: solid red, a solid pale window, a gold headlight and bumper; tassels
    // hanging under the cargo's front.
    fill(Color.rgb(215, 38, 61))
    canvas.drawPath(
      Path().apply {
        moveTo(x + 122f, top + 52f)
        lineTo(x + 150f, top + 52f)
        lineTo(x + 163f, top + 72f)
        lineTo(x + 163f, top + 94f)
        lineTo(x + 122f, top + 94f)
        close()
      },
      paint,
    )
    fill(Color.rgb(191, 227, 242))
    canvas.drawRect(RectF(x + 128f, top + 56f, x + 147f, top + 70f), paint)
    fill(Color.rgb(255, 201, 60))
    canvas.drawCircle(x + 156f, top + 80f, 4f, paint)
    canvas.drawRect(RectF(x + 158f, top + 86f, x + 170f, top + 94f), paint)
    stroke(Color.rgb(255, 201, 60), 2.5f)
    for (i in 0 until 3) {
      val tx = x + 104f + i * 6f
      canvas.drawLine(tx, top + 88f, tx, top + 96f, paint)
    }

    // Chassis and wheels — the wheels sit on the floor line itself.
    fill(Color.rgb(38, 50, 56))
    canvas.drawRect(RectF(x + 4f, top + 88f, x + 166f, top + 93f), paint)
    for (cx in floatArrayOf(x + 30f, x + 96f, x + 146f)) {
      fill(Color.rgb(20, 24, 31))
      canvas.drawCircle(cx, floor - 11f, 11f, paint)
      fill(Color.rgb(255, 201, 60))
      canvas.drawCircle(cx, floor - 11f, 4.5f, paint)
    }
  }

  private fun duck(canvas: Canvas, lane: LaneFrame, w: Float, floor: Float) {
    val duckW = 118f
    val x = -duckW - 170f + lane.t * (w + duckW + 200f)
    val step = sin(lane.t * Math.PI.toFloat() * 7f)
    val bob = -abs(step) * 3f
    val base = floor + bob

    canvas.save()
    canvas.translate(x + 50f, base)
    canvas.rotate(step * 5f)
    canvas.translate(-(x + 50f), -base)

    // Tail, body, wing, head, beak, eye, feet — a cartoon duck from shapes.
    fill(Color.rgb(242, 194, 48))
    canvas.drawPath(
      Path().apply {
        moveTo(x + 10f, base - 44f)
        lineTo(x - 4f, base - 58f)
        lineTo(x + 16f, base - 30f)
        close()
      },
      paint,
    )
    fill(Color.rgb(255, 217, 59))
    canvas.drawOval(RectF(x + 6f, base - 58f, x + 84f, base - 16f), paint)
    fill(Color.rgb(242, 194, 48))
    canvas.drawOval(RectF(x + 26f, base - 48f, x + 64f, base - 26f), paint)
    fill(Color.rgb(255, 217, 59))
    canvas.drawCircle(x + 88f, base - 66f, 17f, paint)
    fill(Color.rgb(245, 158, 11))
    canvas.drawPath(
      Path().apply {
        moveTo(x + 101f, base - 71f)
        lineTo(x + 118f, base - 64f)
        lineTo(x + 101f, base - 57f)
        close()
      },
      paint,
    )
    fill(Color.rgb(27, 27, 31))
    canvas.drawCircle(x + 92f, base - 70f, 2.6f, paint)
    stroke(Color.rgb(245, 158, 11), 3f)
    canvas.drawLine(x + 34f, base - 15f, x + 34f, base - 6f, paint)
    canvas.drawLine(x + 56f, base - 15f, x + 56f, base - 6f, paint)
    canvas.restore()

    // The name plate riding at the duck's head height: NAME · 0 — light, like
    // the RN DuckWithName (FAISAL's no-dark rule, 2026-12-08): a white plate,
    // navy text, a thin pale edge.
    val label = "${lane.name.uppercase()} · 0"
    text(14f, Color.rgb(16, 27, 58))
    // A long name made a plate wider than the frame: shrink first.
    var labelSize = 14f
    while (paint.measureText(label) > minOf(360f, w * 0.6f) && labelSize > 8f) {
      labelSize -= 0.5f
      paint.textSize = labelSize
    }
    val tw = paint.measureText(label)
    fill(Color.argb(240, 255, 255, 255))
    canvas.drawRoundRect(RectF(x + 112f, base - 88f, x + 124f + tw, base - 64f), 7f, 7f, paint)
    stroke(Color.argb(38, 16, 27, 58), 1f)
    canvas.drawRoundRect(RectF(x + 112f, base - 88f, x + 124f + tw, base - 64f), 7f, 7f, paint)
    text(labelSize, Color.rgb(16, 27, 58))
    canvas.drawText(label, x + 118f + tw / 2, base - 71f, paint)
  }

  private fun fit(s: String, maxWidth: Float): String {
    if (paint.measureText(s) <= maxWidth) return s
    var t = s
    while (t.length > 1 && paint.measureText("$t…") > maxWidth) t = t.dropLast(1)
    return "$t…"
  }
}
