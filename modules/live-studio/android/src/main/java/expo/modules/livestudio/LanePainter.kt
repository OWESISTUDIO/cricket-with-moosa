package expo.modules.livestudio

import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.graphics.Typeface
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sin

/**
 * The lane ON the scoreboard, where the celebrations travel: the decorated
 * milestone truck (a batsman's 50 / 100 / 150 written big on its side) and
 * the duck (a batsman out for 0, his name and the 0 riding with it). Drawn
 * with shapes only — no assets — mirroring src/design/LaneAnimations.tsx.
 *
 * FAISAL, 2026-12-15: set per scoreboard design, so it looks like the truck
 * is driving on the scoreboard itself, part of it like the SIX animation.
 * Each layout has its own running surface (LANE_SURFACE in
 * scoreboardSize.ts, mirrored below): the board's own top edge from end to
 * end, dropped below any raised piece, characters sized to the board. The
 * truck rolls in from the board's left end, parks centred on the board,
 * drives off its right end; wheels and duck feet rest exactly on the
 * surface with a contact shadow. The caller hands over that surface in
 * stream coordinates (left, right, floor) plus the stream-units-per-natural
 * -unit scale, for whichever bar is underneath (app picture or native).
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

  /** Each layout's lane surface in natural 1280x720 coords:
   * [left, right, drop below the topmost point, character scale].
   * Mirrors LANE_SURFACE in scoreboardSize.ts — keep the two in step. */
  fun surface(layout: String): FloatArray =
    when (layout) {
      "bar" -> floatArrayOf(50f, 1230f, 0f, 1.15f)
      "tvbug" -> floatArrayOf(50f, 1230f, 0f, 1.15f)
      "pills" -> floatArrayOf(46f, 1234f, 0f, 1.15f)
      "ticker" -> floatArrayOf(50f, 1230f, 0f, 1.15f)
      "angled" -> floatArrayOf(66f, 1206f, 0f, 1.15f)
      "corner" -> floatArrayOf(48f, 436f, 0f, 1.05f)
      "glass" -> floatArrayOf(50f, 1230f, 0f, 1.15f)
      "split" -> floatArrayOf(50f, 1230f, 0f, 1.05f)
      "stack" -> floatArrayOf(48f, 452f, 0f, 1.05f)
      "minimal" -> floatArrayOf(66f, 682f, 0f, 0.95f)
      "tab" -> floatArrayOf(50f, 1230f, 54f, 1.1f)
      "ribbon" -> floatArrayOf(50f, 1230f, 50f, 1.1f)
      "neonline" -> floatArrayOf(52f, 1228f, 0f, 1.15f)
      "blocks" -> floatArrayOf(50f, 1230f, 0f, 1.0f)
      "badge" -> floatArrayOf(70f, 1210f, 24f, 1.1f)
      "bug" -> floatArrayOf(486f, 794f, 0f, 1.0f)
      "lowerthird" -> floatArrayOf(50f, 1230f, 38f, 1.1f)
      "gradient" -> floatArrayOf(50f, 1230f, 0f, 1.15f)
      "probug" -> floatArrayOf(60f, 1004f, 0f, 1.1f)
      "glassleague" -> floatArrayOf(44f, 1236f, 1f, 1.1f)
      "grand" -> floatArrayOf(42f, 1238f, 0f, 1.15f)
      "psl" -> floatArrayOf(52f, 1228f, 16f, 1.1f)
      "depth3d" -> floatArrayOf(58f, 1222f, 7f, 1.05f)
      "glassstack" -> floatArrayOf(44f, 1236f, 3f, 1.1f)
      "metalshield" -> floatArrayOf(92f, 1188f, 11f, 1.15f)
      "clay" -> floatArrayOf(64f, 1216f, 22f, 1.15f)
      "anglesteps" -> floatArrayOf(66f, 1216f, 0f, 1.15f)
      "waves" -> floatArrayOf(70f, 1210f, 0f, 1.05f)
      "versus" -> floatArrayOf(70f, 1210f, 0f, 1.05f)
      "cardstack" -> floatArrayOf(50f, 1230f, 0f, 1.15f)
      "equation" -> floatArrayOf(60f, 1220f, 0f, 1.05f)
      "proud" -> floatArrayOf(60f, 1220f, 10f, 1.1f)
      "neumorph" -> floatArrayOf(53f, 1227f, 0f, 1.1f)
      "glassmorph" -> floatArrayOf(60f, 1220f, 0f, 1.18f)
      "skeuo" -> floatArrayOf(60f, 1220f, 0f, 1.18f)
      "brutal" -> floatArrayOf(60f, 1227f, 0f, 1.18f)
      "slim" -> floatArrayOf(58f, 1222f, 0f, 0.95f)
      "maximal" -> floatArrayOf(60f, 1232f, 0f, 1.15f)
      "bento" -> floatArrayOf(52f, 1228f, 0f, 1.15f)
      "y2k" -> floatArrayOf(54f, 1226f, 0f, 1.18f)
      "retrofuture" -> floatArrayOf(54f, 1226f, 0f, 1.18f)
      "swiss" -> floatArrayOf(60f, 1226f, 0f, 1.18f)
      "memphis" -> floatArrayOf(60f, 1220f, 0f, 1.18f)
      "cyberpunk" -> floatArrayOf(60f, 1220f, 0f, 1.18f)
      "flat3d" -> floatArrayOf(60f, 1168f, 0f, 1.18f)
      "isometric" -> floatArrayOf(60f, 1168f, 0f, 1.18f)
      "liquid" -> floatArrayOf(60f, 1220f, 0f, 1.18f)
      "organic" -> floatArrayOf(60f, 1220f, 0f, 1.18f)
      "holographic" -> floatArrayOf(60f, 1220f, 0f, 1.18f)
      "metallic3d" -> floatArrayOf(60f, 1220f, 0f, 1.18f)
      "hud" -> floatArrayOf(60f, 1220f, 0f, 1.18f)
      "material" -> floatArrayOf(60f, 1220f, 0f, 1.18f)
      "artdeco" -> floatArrayOf(60f, 1220f, 4f, 1.18f)
      "vaporwave" -> floatArrayOf(60f, 1220f, 0f, 1.18f)
      "synthwave" -> floatArrayOf(60f, 1220f, 0f, 1.18f)
      "neobrutal" -> floatArrayOf(60f, 1220f, 0f, 1.18f)
      "glassneon" -> floatArrayOf(60f, 1220f, 0f, 1.18f)
      "editorial" -> floatArrayOf(60f, 1220f, 0f, 1.18f)
      "retrobroadcast" -> floatArrayOf(60f, 1220f, 0f, 1.18f)
      "modernbroadcast" -> floatArrayOf(60f, 1220f, 0f, 1.18f)
      "led" -> floatArrayOf(60f, 1220f, 0f, 1.18f)
      "arrow" -> floatArrayOf(84f, 1200f, 26f, 1.2f)
      else -> floatArrayOf(50f, 1230f, 0f, 1.15f)
    }

  /**
   * [lane] at progress t, driving on the surface [left]..[right] whose top
   * edge is [floor] (stream coordinates). [unit] is stream units per
   * natural unit, so the characters grow/shrink with the board's size
   * setting instead of staying one size on every board.
   */
  fun draw(canvas: Canvas, lane: LaneFrame, layout: String, left: Float, right: Float, floor: Float, unit: Float) {
    if (!left.isFinite() || !right.isFinite() || !floor.isFinite() || right <= left) return
    val lane = lane.copy(
      t = if (lane.t.isFinite()) lane.t.coerceIn(0f, 1f) else 0f,
      name = lane.name.take(60),
      main = lane.main.take(12),
    )
    val scale = surface(layout)[3] * if (unit.isFinite() && unit > 0f) unit else 1f
    when (lane.kind) {
      "truck" -> truck(canvas, lane, left, right, floor, scale)
      "duck" -> duck(canvas, lane, left, right, floor, scale)
    }
  }

  private fun easeOutCubic(u: Float) = 1f - (1f - u) * (1f - u) * (1f - u)
  private fun easeInCubic(u: Float) = u * u * u

  /** The truck's journey as a fraction of its travel along the surface: it
   * rolls in decelerating, parks at [pc] (centred on the board) for the
   * middle stretch, then accelerates off the board's end. The same curve
   * the RN lane samples (LaneAnimations' truckPose). */
  private fun truckP(t: Float, pc: Float): Float = when {
    t < 0.34f -> pc * easeOutCubic(t / 0.34f)
    t < 0.56f -> pc
    else -> pc + (1f - pc) * easeInCubic((t - 0.56f) / 0.44f)
  }

  /** The rolling rumble: alive only while the wheels turn, settled parked. */
  private fun truckBob(t: Float): Float = when {
    t < 0.34f -> {
      val u = t / 0.34f
      sin(u * Math.PI.toFloat()) * sin(u * 4f * Math.PI.toFloat()) * 1.6f
    }
    t < 0.56f -> 0f
    else -> {
      val v = (t - 0.56f) / 0.44f
      sin(v * Math.PI.toFloat()) * sin(v * 5f * Math.PI.toFloat()) * 1.6f
    }
  }

  /** The contact shadow where wheels/feet meet the board. */
  private fun contactShadow(canvas: Canvas, x: Float, floor: Float, width: Float) {
    fill(Color.argb(82, 0, 0, 0))
    canvas.drawOval(RectF(x + width * 0.06f, floor - 4f, x + width * 0.94f, floor + 5f), paint)
  }

  private fun truck(canvas: Canvas, lane: LaneFrame, left: Float, right: Float, floor: Float, s: Float) {
    val truckW = 176f * s
    val startX = left - truckW - 12f * s
    val endX = right + 12f * s
    val span = endX - startX
    val parkX = max(left, min(right - truckW, (left + right) / 2f - truckW / 2f))
    val pc = (parkX - startX) / span
    val x = startX + truckP(lane.t, pc) * span
    contactShadow(canvas, x, floor, truckW)
    canvas.save()
    canvas.translate(x, floor - truckBob(lane.t) * s)
    canvas.scale(s, s)
    // Local coords: wheels' bottoms on y=0 (the board's top edge), 112 tall.
    val top = -112f

    // The name board riding on the cargo roof: navy, gold-framed.
    fill(Color.rgb(11, 20, 46))
    canvas.drawRoundRect(RectF(1f, top + 2f, 117f, top + 20f), 4f, 4f, paint)
    stroke(Color.rgb(255, 201, 60), 2f)
    canvas.drawRoundRect(RectF(2f, top + 3f, 116f, top + 19f), 3f, 3f, paint)
    var nameSize = 13f
    text(nameSize, Color.WHITE)
    while (paint.measureText(lane.name.uppercase()) > 104f && nameSize > 7f) {
      nameSize -= 0.5f
      paint.textSize = nameSize
    }
    canvas.drawText(fit(lane.name.uppercase(), 104f), 59f, top + 11f + nameSize * 0.35f, paint)

    // Cargo box: deep green, gold frame, diamond rows, number big on its side.
    fill(Color.rgb(14, 122, 79))
    canvas.drawRect(RectF(0f, top + 24f, 118f, top + 88f), paint)
    stroke(Color.rgb(255, 201, 60), 3f)
    canvas.drawRect(RectF(1.5f, top + 25.5f, 116.5f, top + 86.5f), paint)
    val diamond = { cx: Float, cy: Float, c: Int ->
      fill(c)
      canvas.save()
      canvas.translate(cx, cy)
      canvas.rotate(45f)
      canvas.drawRect(RectF(-5f, -5f, 5f, 5f), paint)
      canvas.restore()
    }
    for (i in 0 until 5) {
      diamond(14f + i * 22f, top + 33f, if (i % 2 == 0) Color.rgb(255, 201, 60) else Color.rgb(215, 38, 61))
      diamond(14f + i * 22f, top + 79f, if (i % 2 == 0) Color.rgb(215, 38, 61) else Color.rgb(255, 201, 60))
    }
    fill(Color.rgb(7, 80, 46))
    canvas.drawRect(RectF(24f, top + 40f, 94f, top + 74f), paint)
    text(38f, Color.WHITE)
    canvas.drawText(lane.main, 59f, top + 68f, paint)

    // Cab: solid red, pale window, gold headlight and bumper, tassels.
    fill(Color.rgb(215, 38, 61))
    canvas.drawPath(
      Path().apply {
        moveTo(122f, top + 52f)
        lineTo(150f, top + 52f)
        lineTo(163f, top + 72f)
        lineTo(163f, top + 94f)
        lineTo(122f, top + 94f)
        close()
      },
      paint,
    )
    fill(Color.rgb(191, 227, 242))
    canvas.drawRect(RectF(128f, top + 56f, 147f, top + 70f), paint)
    fill(Color.rgb(255, 201, 60))
    canvas.drawCircle(156f, top + 80f, 4f, paint)
    canvas.drawRect(RectF(158f, top + 86f, 170f, top + 94f), paint)
    stroke(Color.rgb(255, 201, 60), 2.5f)
    for (i in 0 until 3) {
      val tx = 104f + i * 6f
      canvas.drawLine(tx, top + 88f, tx, top + 96f, paint)
    }

    // Chassis and wheels — the wheels sit on the floor line itself.
    fill(Color.rgb(38, 50, 56))
    canvas.drawRect(RectF(4f, top + 88f, 166f, top + 93f), paint)
    for (cx in floatArrayOf(30f, 96f, 146f)) {
      fill(Color.rgb(20, 24, 31))
      canvas.drawCircle(cx, -11f, 11f, paint)
      fill(Color.rgb(255, 201, 60))
      canvas.drawCircle(cx, -11f, 4.5f, paint)
    }
    canvas.restore()
  }

  private fun duck(canvas: Canvas, lane: LaneFrame, left: Float, right: Float, floor: Float, s: Float) {
    // The name plate rides ahead of the duck: start with duck+plate whole
    // off the board's left end (the plate used to stand on the board
    // while the duck was still in the air beside it), end duck-off-right.
    val label0 = "${lane.name.uppercase()} · 0"
    var labelSize0 = 14f * s
    text(labelSize0, Color.rgb(16, 27, 58))
    while (paint.measureText(label0) > min(360f * s, (right - left) * 0.6f) && labelSize0 > 8f * s) {
      labelSize0 -= 0.5f * s
      paint.textSize = labelSize0
    }
    val totalW = 112f * s + 12f * s + paint.measureText(label0)
    val x = left - totalW - 12f * s + lane.t * (right - left + totalW + 24f * s)
    val step = sin(lane.t * Math.PI.toFloat() * 7f)
    val bob = -abs(step) * 2.5f * s
    contactShadow(canvas, x, floor, 96f * s)
    canvas.save()
    canvas.translate(x, floor + bob)
    canvas.scale(s, s)
    canvas.rotate(step * 2.5f)
    // Local coords: feet on y=0 (the board's top edge).
    val base = 0f
    fill(Color.rgb(242, 194, 48))
    canvas.drawPath(
      Path().apply {
        moveTo(10f, base - 38f)
        lineTo(-4f, base - 52f)
        lineTo(16f, base - 24f)
        close()
      },
      paint,
    )
    fill(Color.rgb(255, 217, 59))
    canvas.drawOval(RectF(6f, base - 52f, 84f, base - 10f), paint)
    fill(Color.rgb(242, 194, 48))
    canvas.drawOval(RectF(26f, base - 42f, 64f, base - 20f), paint)
    fill(Color.rgb(255, 217, 59))
    canvas.drawCircle(88f, base - 60f, 17f, paint)
    fill(Color.rgb(245, 158, 11))
    canvas.drawPath(
      Path().apply {
        moveTo(101f, base - 65f)
        lineTo(118f, base - 58f)
        lineTo(101f, base - 51f)
        close()
      },
      paint,
    )
    fill(Color.rgb(27, 27, 31))
    canvas.drawCircle(92f, base - 64f, 2.6f, paint)
    stroke(Color.rgb(245, 158, 11), 3f)
    canvas.drawLine(34f, base - 9f, 34f, base, paint)
    canvas.drawLine(56f, base - 9f, 56f, base, paint)
    canvas.restore()

    // The name plate beside the duck's head: NAME · 0 — white plate, navy
    // text (FAISAL's no-dark rule), feet stay the lowest point.
    val label = "${lane.name.uppercase()} · 0"
    var labelSize = 14f * s
    text(labelSize, Color.rgb(16, 27, 58))
    while (paint.measureText(label) > min(360f * s, (right - left) * 0.6f) && labelSize > 8f * s) {
      labelSize -= 0.5f * s
      paint.textSize = labelSize
    }
    val tw = paint.measureText(label)
    val plateX = x + 112f * s
    val plateY = floor + bob - 82f * s
    fill(Color.argb(240, 255, 255, 255))
    canvas.drawRoundRect(RectF(plateX, plateY, plateX + 12f * s + tw, plateY + 24f * s), 7f * s, 7f * s, paint)
    stroke(Color.argb(38, 16, 27, 58), 1f)
    canvas.drawRoundRect(RectF(plateX, plateY, plateX + 12f * s + tw, plateY + 24f * s), 7f * s, 7f * s, paint)
    text(labelSize, Color.rgb(16, 27, 58))
    canvas.drawText(label, plateX + 6f * s + tw / 2, plateY + 17f * s, paint)
  }

  private fun fit(s: String, maxWidth: Float): String {
    if (paint.measureText(s) <= maxWidth) return s
    var t = s
    while (t.length > 1 && paint.measureText("$t…") > maxWidth) t = t.dropLast(1)
    return "$t…"
  }
}
