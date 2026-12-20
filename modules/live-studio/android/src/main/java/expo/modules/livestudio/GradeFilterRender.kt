package expo.modules.livestudio

import android.content.Context
import android.opengl.EGL14
import android.opengl.EGLContext
import android.opengl.GLES20
import android.opengl.Matrix
import com.pedro.encoder.input.gl.render.filters.BaseFilterRender
import com.pedro.encoder.utils.gl.GlUtil
import java.nio.ByteBuffer
import java.nio.ByteOrder

/**
 * The whole camera grade (the Adjust panel) in ONE GL pass.
 *
 * Heat fix (2026-12-14): the grade used to be six separate full-frame
 * filters (brightness, exposure, contrast, highlights/shadows, saturation,
 * temperature). RootEncoder draws the filter chain twice per frame — once
 * for the preview, once for the encoder — and CleanTapFilter ran the same
 * six a third time to feed the clean recording, so the grade alone was
 * 18 full-frame 1080p passes per frame even when every slider sat at
 * neutral and the picture came out unchanged. That is GPU and memory
 * bandwidth burned for nothing, and a phone streaming + recording in the
 * sun feels it as heat. This filter applies the same six adjustments, in
 * the same order, with the same maths (the library's own shaders for
 * brightness/exposure/contrast/temperature, the app's tone and saturation
 * shaders), clamping between stages the way the old RGBA8 framebuffers
 * did — so the picture is the one the six filters produced, at a sixth
 * of the passes. Neutral sliders short-circuit to a plain copy.
 */
class GradeFilterRender : BaseFilterRender() {
  private val squareVertexDataFilter = floatArrayOf(
    // X, Y, Z, U, V
    -1f, -1f, 0f, 0f, 0f, // bottom left
    1f, -1f, 0f, 1f, 0f, // bottom right
    -1f, 1f, 0f, 0f, 1f, // top left
    1f, 1f, 0f, 1f, 1f, // top right
  )

  private var program = -1
  /** GL context the program was created on (see CleanTapFilter). */
  private var initContext: EGLContext? = null
  private var aPositionHandle = -1
  private var aTextureHandle = -1
  private var uMVPMatrixHandle = -1
  private var uSTMatrixHandle = -1
  private var uSamplerHandle = -1
  private var uNeutralHandle = -1
  private var uBrightnessHandle = -1
  private var uExposureHandle = -1
  private var uContrastHandle = -1
  private var uHighlightsHandle = -1
  private var uShadowsHandle = -1
  private var uSaturationHandle = -1
  private var uTemperatureHandle = -1

  /** Brightness offset added to each channel; 0 is neutral (the library's convention). */
  @Volatile private var brightness = 0f
  /** Exposure in stops; the shader multiplies by 2^stops. 0 is neutral. */
  @Volatile private var exposure = 0f
  /** Contrast multiplier around mid-grey; 1 is neutral. */
  @Volatile private var contrast = 1f
  /** Tone shifts -1..1; 0 is the picture as shot. */
  @Volatile private var highlights = 0f
  @Volatile private var shadows = 0f
  /** Saturation mix; 1 is as shot, 0 greyscale, 2 double colour. */
  @Volatile private var saturation = 1f
  /** Temperature as the library filter stored it: 2×input − 1, so 0 is neutral. */
  @Volatile private var temperature = 0f

  init {
    squareVertex = ByteBuffer.allocateDirect(squareVertexDataFilter.size * FLOAT_SIZE_BYTES)
      .order(ByteOrder.nativeOrder())
      .asFloatBuffer()
    squareVertex.put(squareVertexDataFilter).position(0)
    Matrix.setIdentityM(MVPMatrix, 0)
    Matrix.setIdentityM(STMatrix, 0)
  }

  override fun initGlFilter(context: Context) {
    // Same-context re-init released nothing before overwriting the
    // program; a new context's ids must only be dropped. Guarded
    // like CleanTapFilter's init: a createProgram throw escaped
    // into Pedro's GL thread and took the chain's init with it.
    val currentContext = try { EGL14.eglGetCurrentContext() } catch (_: Exception) { null }
    if (initContext != null && initContext == currentContext && program != -1) {
      try { GLES20.glDeleteProgram(program) } catch (_: Exception) {}
    }
    program = -1
    initContext = currentContext
    // A re-init is a new picture: a stale blankWhite verdict from
    // the previous surface judged the lens before any new sample.
    blankSamples = 0
    blankWhite = false
    // Same rule for the frozen-picture hash: a hash from the old
    // surface must never judge the new one.
    pictureHash = 0L
    pictureHashAt = 0L
    pictureChangedAt = 0L
    pictureDetailed = false
    hashCountdown = 0
    lastSampleAt = 0L
    // Not 0: the first sample reads the framebuffer BEFORE this
    // picture's first frame lands in it — the previous surface's
    // white counted toward this lens's blank verdict.
    sampleCountdown = 20
    try {
      program = GlUtil.createProgram(VERTEX_SHADER, FRAGMENT_SHADER)
    } catch (_: Exception) {
      program = -1
      return
    }
    // Guarded like the create above (and CleanTapFilter's init): a
    // location throw escaped into Pedro's GL thread.
    try {
    aPositionHandle = GLES20.glGetAttribLocation(program, "aPosition")
    aTextureHandle = GLES20.glGetAttribLocation(program, "aTextureCoord")
    uMVPMatrixHandle = GLES20.glGetUniformLocation(program, "uMVPMatrix")
    uSTMatrixHandle = GLES20.glGetUniformLocation(program, "uSTMatrix")
    uSamplerHandle = GLES20.glGetUniformLocation(program, "uSampler")
    uNeutralHandle = GLES20.glGetUniformLocation(program, "uNeutral")
    uBrightnessHandle = GLES20.glGetUniformLocation(program, "uBrightness")
    uExposureHandle = GLES20.glGetUniformLocation(program, "uExposure")
    uContrastHandle = GLES20.glGetUniformLocation(program, "uContrast")
    uHighlightsHandle = GLES20.glGetUniformLocation(program, "uHighlights")
    uShadowsHandle = GLES20.glGetUniformLocation(program, "uShadows")
    uSaturationHandle = GLES20.glGetUniformLocation(program, "uSaturation")
    uTemperatureHandle = GLES20.glGetUniformLocation(program, "uTemperature")
    } catch (_: Exception) {
      try { GLES20.glDeleteProgram(program) } catch (_: Exception) {}
      program = -1
    }
  }

  /** Frames drawn through this filter: the view's evidence the camera is
   *  actually delivering pictures (a dead lens draws nothing — white preview,
   *  FAISAL 2026-12-14). Read by the no-frames lens fallback. */
  @Volatile var framesDrawn = 0L
    private set

  /** True when recent sampled frames are a uniform near-white picture: a
   *  dead lens still gets GL draws (the chain renders a white texture at
   *  full frame rate), so counting draws alone NEVER detected FAISAL's
   *  white preview and the ultra-wide fallback never fired (2026-12-14).
   *  Sampling the actual pixels is the only honest evidence. */
  @Volatile var blankWhite = false
    private set

  /** Frozen-picture evidence for the stream watchdog (FAISAL,
   *  2026-12-18: YouTube duration kept advancing over one standing
   *  frame). A camera that stops delivering frames does NOT stop
   *  the GL chain or the encoder: the same texture is drawn and
   *  encoded at full rate, sent-frame counters keep rising, and
   *  every counter-based watchdog reads health over a frozen
   *  picture. The sampled pixels are the only honest evidence —
   *  the same lesson blankWhite already taught. [pictureHash] is
   *  an exact hash of the five sampled patches; a live camera,
   *  even on a still scene, never repeats 1,280 sampled pixels
   *  byte-for-byte (sensor noise), while a frozen texture does,
   *  every sample. [pictureChangedAt] is when the hash last
   *  differed; [pictureHashAt] when it was last sampled (stale =
   *  the GL chain itself stopped drawing). [pictureDetailed] is
   *  false for a uniform picture (lens covered, frame clipped to
   *  black/white): identical samples there prove nothing, so the
   *  watchdog must not judge by them. */
  @Volatile var pictureHash = 0L
    private set
  @Volatile var pictureHashAt = 0L
    private set
  @Volatile var pictureChangedAt = 0L
    private set
  @Volatile var pictureDetailed = false
    private set
  private var hashCountdown = 0
  private var sampleCountdown = 20
  /** When pixels were last sampled (GL thread only). Sampling was
   *  frame-count driven (every 20 draws, hash every 80): on a weak
   *  phone whose GL chain crawls at a few fps the hash landed every
   *  ~16 s, older than the watchdog's freshness gate, so the frozen
   *  check went blind exactly under load (issue 30). The wall clock
   *  now also makes a sample/hash due, so evidence stays ~1 s fresh
   *  however slow the chain draws; on a fast phone the countdowns
   *  still fire first and the readback cost is unchanged. */
  private var lastSampleAt = 0L
  private var blankSamples = 0
  private val sampleBuffer = ByteBuffer.allocateDirect(16 * 16 * 4).order(ByteOrder.nativeOrder())
  private val viewport = IntArray(4)

  private fun sampleBlank() {
    try {
      GLES20.glGetIntegerv(GLES20.GL_VIEWPORT, viewport, 0)
      val w = viewport[2]; val h = viewport[3]
      if (w < 32 || h < 32) {
        // Too small to judge is not evidence either way: leaving a
        // stale blankWhite set let the lens watch act on a verdict
        // from a previous surface size.
        blankSamples = 0
        blankWhite = false
        return
      }
      val nowMs = System.currentTimeMillis()
      lastSampleAt = nowMs
      // The frozen-picture hash rides this sampling about once a
      // second (every 4th sample, or by the wall clock when draws
      // crawl — see lastSampleAt): it needs all five patches read,
      // where the blank verdict below may break out on the first
      // non-blank one. Between hash samples the readback cost is
      // exactly what it was.
      val hashDue = --hashCountdown <= 0 || pictureHashAt == 0L ||
        nowMs - pictureHashAt >= 1_000
      if (hashDue) hashCountdown = 4
      var hash = -3750763034362895579L // FNV-1a 64 offset basis
      var detailed = false
      // Five patches (centre + quadrant centres), ALL uniform
      // near-white before it counts: a dead lens whites the whole
      // frame, but a bright sky or white sightscreen filling only
      // the centre patch was judged a dead lens and the watch
      // switched a working lens unasked.
      var allBlank = true
      for ((px, py) in listOf(w / 2 to h / 2, w / 4 to h / 4, 3 * w / 4 to h / 4, w / 4 to 3 * h / 4, 3 * w / 4 to 3 * h / 4)) {
        sampleBuffer.clear()
        // Reads the previous frame still in this filter's framebuffer.
        // Viewport origin included: a letterboxed viewport offset
        // the patches outside the picture, reading black/undefined
        // pixels that could never read blank.
        GLES20.glReadPixels(viewport[0] + px - 8, viewport[1] + py - 8, 16, 16, GLES20.GL_RGBA, GLES20.GL_UNSIGNED_BYTE, sampleBuffer)
        var sum = 0.0; var sumSq = 0.0; var n = 0
        var rSum = 0.0; var gSum = 0.0; var bSum = 0.0
        var i = 0
        while (i < 16 * 16 * 4) {
          val r = sampleBuffer.get(i).toInt() and 0xFF
          val g = sampleBuffer.get(i + 1).toInt() and 0xFF
          val b = sampleBuffer.get(i + 2).toInt() and 0xFF
          val lum = r * 0.299 + g * 0.587 + b * 0.114
          sum += lum; sumSq += lum * lum; n++; i += 4
          rSum += r; gSum += g; bSum += b
        }
        val mean = sum / n
        val std = kotlin.math.sqrt((sumSq / n - mean * mean).coerceAtLeast(0.0))
        // Near-exact, neutral white only: a dead lens draws a
        // uniform 255 texture, but a real white sightscreen/sky
        // filling the frame sits lower, varies more, and carries
        // a colour cast — at mean >244 / std <5 it read as a dead
        // lens and the watch switched a working lens unasked. A
        // scene clipped to exact neutral 255 in every patch is
        // still indistinguishable from the dead texture.
        val spread = maxOf(rSum, gSum, bSum) / n - minOf(rSum, gSum, bSum) / n
        if (hashDue) {
          // Detail = real picture content in the patch. A uniform
          // patch (covered lens, clipped sky) repeats byte-for-byte
          // on a healthy camera, so it cannot evidence a freeze.
          if (std > 4.0) detailed = true
          var j = 0
          while (j < 16 * 16 * 4) {
            hash = (hash xor (sampleBuffer.get(j).toLong() and 0xFF)) * 1099511628211L
            j++
          }
        }
        if (!(mean > 250.0 && std < 2.5 && spread <= 4.0)) {
          allBlank = false
          // The blank verdict is settled; only a due hash still
          // needs the remaining patches.
          if (!hashDue) break
        }
      }
      if (allBlank) blankSamples++ else blankSamples = 0
      blankWhite = blankSamples >= 3
      if (hashDue) {
        val now = nowMs
        if (hash != pictureHash) {
          pictureHash = hash
          pictureChangedAt = now
        }
        pictureHashAt = now
        pictureDetailed = detailed
      }
    } catch (_: Exception) { /* sampling must never break the picture */ }
  }

  override fun drawFilter() {
    framesDrawn++
    if (--sampleCountdown <= 0 ||
      (lastSampleAt > 0 && System.currentTimeMillis() - lastSampleAt >= 1_000)
    ) { sampleCountdown = 20; sampleBlank() }
    GLES20.glUseProgram(program)

    squareVertex.position(SQUARE_VERTEX_DATA_POS_OFFSET)
    GLES20.glVertexAttribPointer(
      aPositionHandle, 3, GLES20.GL_FLOAT, false,
      SQUARE_VERTEX_DATA_STRIDE_BYTES, squareVertex,
    )
    GLES20.glEnableVertexAttribArray(aPositionHandle)

    squareVertex.position(SQUARE_VERTEX_DATA_UV_OFFSET)
    GLES20.glVertexAttribPointer(
      aTextureHandle, 2, GLES20.GL_FLOAT, false,
      SQUARE_VERTEX_DATA_STRIDE_BYTES, squareVertex,
    )
    GLES20.glEnableVertexAttribArray(aTextureHandle)

    GLES20.glUniformMatrix4fv(uMVPMatrixHandle, 1, false, MVPMatrix, 0)
    GLES20.glUniformMatrix4fv(uSTMatrixHandle, 1, false, STMatrix, 0)
    GLES20.glUniform1f(uNeutralHandle, if (isNeutral()) 1f else 0f)
    GLES20.glUniform1f(uBrightnessHandle, brightness)
    GLES20.glUniform1f(uExposureHandle, exposure)
    GLES20.glUniform1f(uContrastHandle, contrast)
    GLES20.glUniform1f(uHighlightsHandle, highlights)
    GLES20.glUniform1f(uShadowsHandle, shadows)
    GLES20.glUniform1f(uSaturationHandle, saturation)
    GLES20.glUniform1f(uTemperatureHandle, temperature)

    GLES20.glUniform1i(uSamplerHandle, 0)
    GLES20.glActiveTexture(GLES20.GL_TEXTURE0)
    GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, previousTexId)
  }

  override fun disableResources() {
    // Guarded like CleanTapFilter's: a throw escaped into Pedro's
    // release chain and skipped the filters after this one.
    try { GlUtil.disableResources(aTextureHandle, aPositionHandle) } catch (_: Exception) {}
  }

  override fun release() {
    // Only delete on the context that created it: released after a
    // context swap, the id may name a live program of the new
    // context and deleting it broke that chain's drawing.
    val currentContext = try { EGL14.eglGetCurrentContext() } catch (_: Exception) { null }
    if (program != -1 && initContext != null && initContext == currentContext) {
      try { GLES20.glDeleteProgram(program) } catch (_: Exception) {}
    }
    program = -1
    initContext = null
    blankSamples = 0
    blankWhite = false
    pictureHash = 0L
    pictureHashAt = 0L
    pictureChangedAt = 0L
    pictureDetailed = false
    lastSampleAt = 0L
  }

  private fun isNeutral(): Boolean =
    brightness == 0f && exposure == 0f && contrast == 1f &&
      highlights == 0f && shadows == 0f && saturation == 1f && temperature == 0f

  // A NaN slider value (malformed prop JSON) coerced to NaN and the
  // shader turned the whole stream/recording picture black: non-finite
  // values keep the previous setting instead.
  fun setBrightness(offset: Float) {
    if (offset.isFinite()) brightness = offset.coerceIn(-0.5f, 0.5f)
  }

  fun setExposure(stops: Float) {
    if (stops.isFinite()) exposure = stops.coerceIn(-2f, 2f)
  }

  fun setContrast(value: Float) {
    if (value.isFinite()) contrast = value.coerceIn(0f, 2f)
  }

  fun setHighlights(value: Float) {
    if (value.isFinite()) highlights = value.coerceIn(-1f, 1f)
  }

  fun setShadows(value: Float) {
    if (value.isFinite()) shadows = value.coerceIn(-1f, 1f)
  }

  fun setSaturation(value: Float) {
    if (value.isFinite()) saturation = value.coerceIn(0f, 2f)
  }

  /** The app sends 0..1 with 0.5 neutral, exactly as it did to the library filter. */
  fun setTemperature(value: Float) {
    if (value.isFinite()) temperature = value.coerceIn(0f, 1f) * 2f - 1f
  }

  companion object {
    // The library's simple_vertex shader, verbatim — custom filters supply their own.
    private const val VERTEX_SHADER = """
attribute vec4 aPosition;
attribute vec4 aTextureCoord;
uniform mat4 uMVPMatrix;
uniform mat4 uSTMatrix;
varying vec2 vTextureCoord;
void main() {
  gl_Position = uMVPMatrix * aPosition;
  vTextureCoord = (uSTMatrix * aTextureCoord).xy;
}
"""

    // The six old filters in chain order, each stage clamped to 0..1 the way
    // its RGBA8 framebuffer clamped it. Tone and saturation keep their own
    // shaders' maths (see the files this replaced); temperature keeps the
    // library's, including its renormalise-if-over-1 ending.
    private const val FRAGMENT_SHADER = """
precision mediump float;
uniform sampler2D uSampler;
uniform float uNeutral;
uniform float uBrightness;
uniform float uExposure;
uniform float uContrast;
uniform float uHighlights;
uniform float uShadows;
uniform float uSaturation;
uniform float uTemperature;
varying vec2 vTextureCoord;
void main() {
  vec4 pixel = texture2D(uSampler, vTextureCoord);
  if (uNeutral > 0.5) {
    gl_FragColor = pixel;
    return;
  }
  vec3 rgb = clamp(pixel.rgb + vec3(uBrightness), 0.0, 1.0);
  rgb = clamp(rgb * pow(2.0, uExposure), 0.0, 1.0);
  rgb = clamp((rgb - vec3(0.5)) * uContrast + vec3(0.5), 0.0, 1.0);
  float luma = dot(rgb, vec3(0.299, 0.587, 0.114));
  float shadowWeight = 1.0 - smoothstep(0.0, 0.5, luma);
  float highlightWeight = smoothstep(0.5, 1.0, luma);
  float shift = 0.25 * (uShadows * shadowWeight + uHighlights * highlightWeight);
  rgb = clamp(rgb + shift, 0.0, 1.0);
  float grey = dot(rgb, vec3(0.299, 0.587, 0.114));
  rgb = clamp(mix(vec3(grey), rgb, uSaturation), 0.0, 1.0);
  rgb.r = rgb.r + rgb.r * (1.0 - rgb.r) * uTemperature;
  rgb.b = rgb.b - rgb.b * (1.0 - rgb.b) * uTemperature;
  if (uTemperature > 0.0) rgb.g = rgb.g + rgb.g * (1.0 - rgb.g) * uTemperature * 0.25;
  float value = max(rgb.r, max(rgb.g, rgb.b));
  if (value > 1.0) rgb /= value;
  gl_FragColor = vec4(rgb, pixel.a);
}
"""
  }
}
