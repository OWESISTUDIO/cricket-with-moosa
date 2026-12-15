package expo.modules.livestudio

import android.content.Context
import android.opengl.EGL14
import android.opengl.EGLConfig
import android.opengl.EGLContext
import android.opengl.EGLDisplay
import android.opengl.EGLExt
import android.opengl.EGLSurface
import android.opengl.GLES20
import android.opengl.Matrix
import android.view.Surface
import com.pedro.encoder.input.gl.render.RenderMode
import com.pedro.encoder.input.gl.render.ScreenRender
import com.pedro.encoder.input.gl.render.filters.BaseFilterRender
import com.pedro.encoder.utils.gl.GlUtil
import java.nio.ByteBuffer
import java.nio.ByteOrder

/**
 * The sole local recording's eye on the camera picture.
 *
 * This filter sits FIRST in the GL chain — under the second camera's feed, the
 * grade filters, the replay, the sponsor ads and the scoreboard — so its input is
 * always the main camera's own texture, even while angle 2 is live on the stream.
 * Its own output is a plain pass-through of that input, so the stream chain below
 * it sees exactly the picture it saw before this filter existed.
 *
 * On every output-pass frame (RenderMode.OUTPUT keeps it out of the preview
 * pass) it runs the app's grade filters over its input on their
 * own — the same graded picture the stream gets, before any feed, ad or graphic
 * is laid over it — and draws the result into the CleanRecorder's encoder through
 * an EGL window surface on that encoder. The grade filters are borrowed and put
 * back untouched: only the first one's input pointer is swapped for the draw,
 * and the main chain re-draws all of them later in the same pass anyway.
 *
 * Everything here is guarded: any failure is reported to the CleanRecorder as a
 * recording failure and the tap goes quiet. It must never take the stream's
 * GL thread down with it.
 */
class CleanTapFilter : BaseFilterRender() {
  private val squareVertexDataFilter = floatArrayOf(
    // X, Y, Z, U, V
    -1f, -1f, 0f, 0f, 0f, // bottom left
    1f, -1f, 0f, 1f, 0f, // bottom right
    -1f, 1f, 0f, 0f, 1f, // top left
    1f, 1f, 0f, 1f, 1f, // top right
  )

  private var program = -1
  private var aPositionHandle = -1
  private var aTextureHandle = -1
  private var uMVPMatrixHandle = -1
  private var uSTMatrixHandle = -1
  private var uSamplerHandle = -1

  /** Where the encoded clean picture goes; set by the view, shared with the tee controller. */
  @Volatile
  var recorder: CleanRecorder? = null

  /** The view's grade filters, in chain order; re-pointed every time they are recreated. */
  @Volatile
  var gradeFilters: List<BaseFilterRender> = emptyList()

  /** The stream frame's way round at prepare time (the encoder draw needs it). */
  @Volatile
  var portraitFrame = false

  private var screenRender: ScreenRender? = null
  /** GL context the program/screenRender were created on. */
  private var initContext: EGLContext? = null
  private var encoderContext: EGLContext? = null
  private var windowSurface: EGLSurface? = null
  private var boundSurface: Surface? = null
  private var boundContext: EGLContext? = null
  /** Consecutive frames the encoder draw could not run at all; a long run means the
   *  piece is collecting sound with no picture, so it is failed honestly. */
  private var missedFrames = 0
  /** The encoder the missed count belongs to: a fresh piece's encoder starts
   *  with a clean count, instead of inheriting the previous piece's tail of
   *  misses and failing on its first hiccup. */
  private var missedEncoder: com.pedro.encoder.video.VideoEncoder? = null

  init {
    squareVertex = ByteBuffer.allocateDirect(squareVertexDataFilter.size * FLOAT_SIZE_BYTES)
      .order(ByteOrder.nativeOrder())
      .asFloatBuffer()
    squareVertex.put(squareVertexDataFilter).position(0)
    Matrix.setIdentityM(MVPMatrix, 0)
    Matrix.setIdentityM(STMatrix, 0)
    // Output pass only: the preview never pays for the second encode.
    setRenderMode(RenderMode.OUTPUT)
  }

  override fun initGlFilter(context: Context) {
    // A re-init on the SAME context (filter re-added to the chain)
    // overwrote the program and ScreenRender without releasing
    // either — a GL program and render leaked per re-add. On a
    // NEW context the old ids belong to the dead context and must
    // only be dropped, never deleted (the id may be reused here).
    val currentContext = try { EGL14.eglGetCurrentContext() } catch (_: Exception) { null }
    if (initContext != null && initContext == currentContext) {
      try { screenRender?.release() } catch (_: Exception) {}
      if (program != -1) try { GLES20.glDeleteProgram(program) } catch (_: Exception) {}
    }
    screenRender = null
    program = -1
    initContext = currentContext
    // Guarded like the ScreenRender init below: a createProgram throw
    // escaped into Pedro's GL thread and took the chain's init (and the
    // recording tap's) with it. Program -1 draws nothing pass-through,
    // but the screen render below still inits, so the clean recording
    // keeps collecting the camera picture.
    try {
      program = GlUtil.createProgram(VERTEX_SHADER, FRAGMENT_SHADER)
      aPositionHandle = GLES20.glGetAttribLocation(program, "aPosition")
      aTextureHandle = GLES20.glGetAttribLocation(program, "aTextureCoord")
      uMVPMatrixHandle = GLES20.glGetUniformLocation(program, "uMVPMatrix")
      uSTMatrixHandle = GLES20.glGetUniformLocation(program, "uSTMatrix")
      uSamplerHandle = GLES20.glGetUniformLocation(program, "uSampler")
    } catch (_: Exception) {
      program = -1
    }
    // Fresh every init, like the program above: initGlFilter runs again
    // on a new GL context (view replaced going to/from the background),
    // and a ScreenRender kept from the old context holds that context's
    // program/texture ids — every encoder draw then failed, the missed
    // count failed the piece, and its successor inherited the same dead
    // render. The window surface/config already key on the context
    // (see drawIntoEncoder); the render was the neighbour they missed.
    // Guarded: an init throw here escaped into Pedro's GL thread and
    // took the stream chain's init with it. Null instead — drawIntoEncoder
    // reports missed frames and the piece fails honestly, while this
    // filter's pass-through keeps the stream picture flowing.
    screenRender = try {
      ScreenRender().also { it.initGl(context) }
    } catch (_: Exception) {
      null
    }
  }

  override fun drawFilter() {
    // BaseFilterRender.draw() bound this filter's framebuffer just before calling
    // this; remember it, because the encode detour leaves the default one bound
    // (the grade filters unbind to it, and the encoder draw switches surfaces).
    val binding = IntArray(1)
    GLES20.glGetIntegerv(GLES20.GL_FRAMEBUFFER_BINDING, binding, 0)
    // Guarded here, not only inside encodeClean: its missed-frame
    // failure report (and the grades-empty path before its own try)
    // could throw out of encodeClean, skipping the framebuffer
    // restore and this filter's pass-through draw — the stream chain
    // below then drew into the wrong target that frame. The tap must
    // never take the stream's GL thread down with it (see class doc).
    try { encodeClean() } catch (_: Exception) {}
    GLES20.glBindFramebuffer(GLES20.GL_FRAMEBUFFER, binding[0])
    GLES20.glViewport(0, 0, getWidth(), getHeight())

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

    GLES20.glUniform1i(uSamplerHandle, 0)
    GLES20.glActiveTexture(GLES20.GL_TEXTURE0)
    GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, previousTexId)
  }

  override fun disableResources() {
    // Guarded: a throw escaped into Pedro's release chain and skipped
    // the filters after this one.
    try { GlUtil.disableResources(aTextureHandle, aPositionHandle) } catch (_: Exception) {}
  }

  override fun release() {
    try {
      val display = EGL14.eglGetCurrentDisplay()
      if (display != null && display != EGL14.EGL_NO_DISPLAY) destroyWindowSurface(display)
    } catch (_: Exception) {
    }
    // Same-context only, like the program below: ScreenRender.release
    // deletes ITS program id, which on a new context may name a live
    // program of that context.
    val releaseContext = try { EGL14.eglGetCurrentContext() } catch (_: Exception) { null }
    if (initContext != null && initContext == releaseContext) {
      try { screenRender?.release() } catch (_: Exception) {}
    }
    screenRender = null
    // Same-context only, like GradeFilterRender.release: on a new
    // context this id may name a live program of that context.
    val currentContext = try { EGL14.eglGetCurrentContext() } catch (_: Exception) { null }
    if (program != -1 && initContext != null && initContext == currentContext) {
      try { GLES20.glDeleteProgram(program) } catch (_: Exception) {}
    }
    program = -1
    initContext = null
  }

  /** A frame that could not be encoded at all. A long run fails the piece
   *  honestly instead of leaving an audio-only file the replay cutter then
   *  silently skips — every silent return below used to hide exactly that. */
  private fun missed(rec: CleanRecorder, reason: String) {
    // ~4-8 s of frames: long enough for the GL surface to be rebuilt after the
    // app comes back from the background (FAISAL, 2026-12-11: he popped over to
    // YouTube mid-live and the recording died on return), short enough that a
    // truly dead encoder still fails the piece honestly instead of writing
    // minutes of sound with no picture. The view restarts a fresh piece after
    // a failure, so this only bounds the gap.
    missedEncoder?.let { rec.noteTapFailure(it, reason) }
    if (++missedFrames >= 240) {
      missedFrames = 0
      // Only the piece whose encoder missed these frames may be failed:
      // if it already closed (replay) and a successor is recording on a
      // fresh encoder, this stale run must not fail the successor. The
      // encoder check and the piece naming are one atomic step in the
      // recorder — reading currentPath() after a separate encoder check
      // could name the successor that started in between.
      val encoder = missedEncoder ?: return
      rec.failPieceIfEncoder(encoder, reason)
    }
  }

  /** One frame of the graded camera picture into the recording encoder, if it is running. */
  private fun encodeClean() {
    val rec = recorder ?: return
    if (!rec.tapArmed) return
    val encoder = rec.activeEncoder
    if (encoder == null) {
      // Armed with no encoder is only the race window between pieces
      // (the encoder is set before arming and cleared after disarming),
      // never a persistent state: counting it let misses from a closing
      // piece accumulate against its successor.
      missedFrames = 0
      missedEncoder = null
      return
    }
    if (encoder !== missedEncoder) {
      missedEncoder = encoder
      missedFrames = 0
    }
    val grades = gradeFilters
    if (grades.isEmpty()) {
      missed(rec, "recording stopped: the grade filters were not attached")
      return
    }
    try {
      val surface = encoder.inputSurface
      if (surface == null) {
        missed(rec, "recording stopped: the recording encoder gave no input surface")
        return
      }
      // Grade the camera picture on its own. In the main chain the first grade
      // filter reads the feed (or this filter's pass-through); here it must read
      // the raw camera texture. The rest of the grade chain is already linked
      // filter-to-filter, so only that one input pointer is swapped, then restored.
      val first = grades[0]
      val saved = first.previousTexId
      first.previousTexId = previousTexId
      try {
        for (g in grades) g.draw()
      } finally {
        // Restored even when a grade draw throws: leaving the raw camera
        // texture as the grade's input stuck the MAIN chain on it too
        // (the second-angle feed vanished from the stream until the
        // filters were rebuilt), because every later frame saved and
        // restored the wrong pointer.
        first.previousTexId = saved
      }
      if (drawIntoEncoder(surface, grades[grades.size - 1].texId, encoder.width, encoder.height)) {
        rec.tapSubmitted(encoder)
        missedFrames = 0
      } else {
        missed(rec, "recording stopped: the recording encoder could not be drawn to")
      }
    } catch (e: Exception) {
      // One bad frame (surface being rebuilt, context swap) must not kill the
      // piece: count it like any other missed frame and let a long run fail.
      dropWindowSurface()
      missed(rec, "recording stopped: ${e.message?.takeIf { it.isNotBlank() } ?: "gl tap failed"}")
    } finally {
      // The detour must not leak GL errors into the main chain's own checks.
      try {
        // Bounded: a context answering an error forever spun the
        // GL thread here and froze stream and preview together.
        var drained = 0
        while (drained++ < 32 && GLES20.glGetError() != GLES20.GL_NO_ERROR) {
          // drained
        }
      } catch (_: Exception) {
      }
    }
  }

  /** Draws [texId] into the encoder's input surface, on a shared recording context.
   *  False when the draw could not run at all (no context, no surface, no swap). */
  private fun drawIntoEncoder(surface: Surface, texId: Int, width: Int, height: Int): Boolean {
    val render = screenRender ?: return false
    val display = EGL14.eglGetCurrentDisplay()
    if (display == null || display == EGL14.EGL_NO_DISPLAY) return false
    val context: EGLContext = EGL14.eglGetCurrentContext() ?: return false
    if (context == EGL14.EGL_NO_CONTEXT) return false
    // A new GL context (the view was replaced going to/from the background)
    // invalidates the cached config and window surface: both belong to the
    // old context, and drawing through them fails every frame from then on.
    // EGL14 can return a fresh Java wrapper for the same native handle.
    // A preview config need not accept MediaCodec windows. Share textures
    // with a recordable ES2 context, keeping one window for this encoder.
    if (boundContext != context || boundSurface !== surface || windowSurface == null) {
      destroyWindowSurface(display)
      val config = recordingConfig(display)
      val attrs = intArrayOf(EGL14.EGL_CONTEXT_CLIENT_VERSION, 2, EGL14.EGL_NONE)
      val shared = EGL14.eglCreateContext(display, config, context, attrs, 0)
      check(shared != null && shared != EGL14.EGL_NO_CONTEXT) { eglFailure("create shared context") }
      encoderContext = shared
      boundContext = context
      val win = EGL14.eglCreateWindowSurface(display, config, surface, intArrayOf(EGL14.EGL_NONE), 0)
      check(win != null && win != EGL14.EGL_NO_SURFACE) { eglFailure("create encoder window") }
      windowSurface = win
      boundSurface = surface
    }
    val win = windowSurface ?: return false
    val shared = encoderContext ?: return false
    GLES20.glFlush()
    val prevDraw = EGL14.eglGetCurrentSurface(EGL14.EGL_DRAW)
    val prevRead = EGL14.eglGetCurrentSurface(EGL14.EGL_READ)
    check(EGL14.eglMakeCurrent(display, win, win, shared)) { eglFailure("bind encoder window") }
    try {
      render.setTexId(texId)
      render.drawEncoder(width, height, portraitFrame, 0, false, false, null)
      EGLExt.eglPresentationTimeANDROID(display, win, System.nanoTime())
      val swapped = EGL14.eglSwapBuffers(display, win)
      check(swapped) { eglFailure("submit encoder frame") }
      return swapped
    } finally {
      // Guarded: a restore throw replaced the swapped result (or the
      // draw's own exception), and encodeClean then counted a frame
      // that had in fact landed as missed and dropped the surface.
      try { EGL14.eglMakeCurrent(display, prevDraw, prevRead, context) } catch (_: Exception) {}
    }
  }

  /** Drops the cached encoder window surface (best effort, any thread state). */
  private fun dropWindowSurface() {
    try {
      val display = EGL14.eglGetCurrentDisplay()
      if (display != null && display != EGL14.EGL_NO_DISPLAY) destroyWindowSurface(display)
    } catch (_: Exception) {
    }
    windowSurface = null
    boundSurface = null
    boundContext = null
    encoderContext = null
  }

  private fun eglFailure(stage: String) = "$stage (EGL 0x${EGL14.eglGetError().toString(16)})"

  private fun recordingConfig(display: EGLDisplay): EGLConfig {
    val attrs = intArrayOf(
      EGL14.EGL_RED_SIZE, 8, EGL14.EGL_GREEN_SIZE, 8, EGL14.EGL_BLUE_SIZE, 8,
      EGL14.EGL_RENDERABLE_TYPE, EGL14.EGL_OPENGL_ES2_BIT,
      EGL14.EGL_SURFACE_TYPE, EGL14.EGL_WINDOW_BIT,
      0x3142, 1, // EGL_RECORDABLE_ANDROID
      EGL14.EGL_NONE,
    )
    val configs = arrayOfNulls<EGLConfig>(1)
    val count = IntArray(1)
    check(EGL14.eglChooseConfig(display, attrs, 0, configs, 0, 1, count, 0) && count[0] > 0) {
      eglFailure("select recording config")
    }
    return checkNotNull(configs[0])
  }

  private fun destroyWindowSurface(display: EGLDisplay) {
    windowSurface?.let {
      try {
        EGL14.eglDestroySurface(display, it)
      } catch (_: Exception) {
      }
    }
    encoderContext?.let { try { EGL14.eglDestroyContext(display, it) } catch (_: Exception) {} }
    encoderContext = null
    windowSurface = null
    boundSurface = null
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

    private const val FRAGMENT_SHADER = """
precision mediump float;
uniform sampler2D uSampler;
varying vec2 vTextureCoord;
void main() {
  gl_FragColor = texture2D(uSampler, vTextureCoord);
}
"""
  }
}
