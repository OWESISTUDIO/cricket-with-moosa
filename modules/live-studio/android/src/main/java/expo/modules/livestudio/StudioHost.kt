package expo.modules.livestudio

import android.content.Context
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView

/** Only the presentation belongs to React. The foreground service can
 * continue with the same encoder, GL filters and RTMP clients after removal. */
class LiveStudioView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  private val activity = java.lang.ref.WeakReference(appContext.currentActivity)
  private val engine = LiveSession(context.applicationContext)
  private var disposed = false
  internal val session: LiveSession?
    get() = if (disposed || engine.detached) null else engine

  private val onStatus by EventDispatcher<Map<String, Any?>>()
  private val onZoom by EventDispatcher<Map<String, Any?>>()
  private val onExposure by EventDispatcher<Map<String, Any?>>()
  private val onFocusTap by EventDispatcher<Map<String, Any?>>()
  private val onRecord by EventDispatcher<Map<String, Any?>>()
  private val onReplay by EventDispatcher<Map<String, Any?>>()
  private val onFeed by EventDispatcher<Map<String, Any?>>()
  private val onLens by EventDispatcher<Map<String, Any?>>()
  private val onAdVideo by EventDispatcher<Map<String, Any?>>()
  private val onMirror by EventDispatcher<Map<String, Any?>>()

  init {
    keepScreenOn = true
    addView(engine.glView, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
    engine.events = { name, payload ->
      when (name) {
        "onStatus" -> onStatus(payload)
        "onZoom" -> onZoom(payload)
        "onExposure" -> onExposure(payload)
        "onFocusTap" -> onFocusTap(payload)
        "onRecord" -> onRecord(payload)
        "onReplay" -> onReplay(payload)
        "onFeed" -> onFeed(payload)
        "onLens" -> onLens(payload)
        "onAdVideo" -> onAdVideo(payload)
        "onMirror" -> onMirror(payload)
        else -> Unit
      }
    }
  }

  fun release() {
    if (disposed) return
    disposed = true
    engine.events = null
    if (engine.detached) return
    val host = activity.get()
    LiveService.viewGone(engine, host == null || host.isFinishing || host.isDestroyed)
  }
}
