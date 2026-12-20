package expo.modules.livestudio

import android.content.Context
import android.graphics.SurfaceTexture
import android.os.Handler
import android.os.Looper
import android.view.TextureView
import android.view.ViewGroup
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView

/**
 * The second camera phone's screen: its own camera, previewed so the operator can
 * aim it, and sent to the main phone over the local network when `sending` is on.
 * The main phone switches this picture into the one stream; this phone never
 * streams to YouTube or Facebook itself.
 *
 * Props from JS: `host` / `port` (the main phone's LAN address, from the owner's
 * order), `sending` (start/stop the feed). Reports back through `onFeedStatus`:
 * preview | connecting | sending | reconnecting | failed.
 */
class CameraFeedView(context: Context, appContext: AppContext) : ExpoView(context, appContext), TextureView.SurfaceTextureListener {
  private val onFeedStatus by EventDispatcher<Map<String, Any?>>()
  private val main = Handler(Looper.getMainLooper())

  private val textureView = TextureView(context).apply {
    layoutParams = ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
  }
  private val sender: CameraFeedSender = CameraFeedSender(context, object : CameraFeedSender.Callbacks {
    override fun onStatus(state: String, message: String?) {
      // Post-or-inline, each post on its own: these run on the sender's
      // threads with sending/preview already claimed, so a post throw
      // escaped into that thread (killing the send loop with sending
      // still claimed) and the first throw skipped the preview tail
      // below — wantSending stayed claimed and Camera 2 never started.
      postMainOrInline { try { onFeedStatus(mapOf("state" to state, "message" to message)) } catch (_: Throwable) {} }
      if (state == "preview") {
        postMainOrInline {
          // Guarded inside the post: postMainOrInline only guards
          // the post itself, so a transform/start throw here crashed
          // the main thread instead of just skipping this preview.
          try {
            // The camera is open now: the real sensor size/rotation are known, so
            // the preview's upright transform is exact (it was a guess before).
            if (textureView.width > 0 && textureView.height > 0) {
              textureView.setTransform(sender.previewTransform(textureView.width, textureView.height))
            }
            if (wantSending) startSendingNow()
          } catch (_: Exception) {
          }
        }
      }
    }

    override fun onSignal(json: String) {
      postMainOrInline { try { onFeedStatus(mapOf("state" to "signal", "message" to json)) } catch (_: Throwable) {} }
    }
  })

  private fun postMainOrInline(block: () -> Unit) {
    // Handler.post returns false on a dead looper instead of
    // throwing: the claimed-state callback simply never ran.
    val posted = try { main.post(block) } catch (_: Exception) { false }
    if (!posted) {
      try { block() } catch (_: Throwable) {}
    }
  }

  private var host = ""
  private var port = FEED_PORT
  private var wantSending = false
  private var previewReady = false
  private var released = false
  /** Endpoint the running send loop was started for: startSending
   *  no-ops while a loop runs, so a changed main-phone address
   *  (hotspot restarted, new LAN IP) was silently ignored and
   *  Camera 2 kept dialling the old address until toggled. */
  private var sendingHost = ""
  private var sendingPort = 0
  /** Join-secret-derived LAN feed key, and the one the running loop proved with. */
  private var auth = ""
  private var sendingAuth = ""

  init {
    // Guarded: a view-construction throw here was the app exit on
    // tapping "Open this phone as Camera 2" (FAISAL, 2026-12-15).
    try {
      addView(textureView)
      textureView.surfaceTextureListener = this
    } catch (_: Throwable) {
    }
  }

  /** WebRTC signalling from Camera 1 (via MQTT), for the internet road. */
  fun setSignal(json: String) {
    if (released) return
    try { sender.setSignal(json) } catch (_: Throwable) {}
  }

  /** The LAN feed key (issue 12): late arrival or a changed secret restarts the loop. */
  fun setAuth(value: String) {
    if (released) return
    auth = value.trim()
    try { sender.setAuthKey(auth) } catch (_: Throwable) {}
    if (host.isNotEmpty() && wantSending && previewReady) startSendingNow()
  }

  fun setHost(value: String) {
    if (released) return
    host = value.trim()
    // The address can arrive after sending was asked for (and failed
    // for want of it): retry now instead of waiting for a toggle.
    // A CHANGED address while sending restarts the loop onto it
    // (see sendingHost); the same address is a no-op.
    if (host.isNotEmpty() && wantSending && previewReady) startSendingNow()
  }

  fun setPort(value: Int) {
    if (released) return
    if (value > 0 && value <= 65535) {
      port = value
      // Same late/changed-endpoint retry as the host.
      if (host.isNotEmpty() && wantSending && previewReady) startSendingNow()
    }
  }

  fun setSending(on: Boolean) {
    if (released) return
    wantSending = on
    if (!on) {
      sendingHost = ""
      sendingPort = 0
      sendingAuth = ""
      try { sender.stopSending() } catch (_: Throwable) {}
      return
    }
    if (previewReady) startSendingNow()
    // Otherwise the preview callback above starts it as soon as the camera is up.
  }

  private fun startSendingNow() {
    if (released) return
    // No LAN address known (different internet): the sender takes
    // the WebRTC road instead of failing — both networks work.

    if (sendingHost.isNotEmpty() && (sendingHost != host || sendingPort != port || sendingAuth != auth)) {
      // Endpoint (or the feed key) changed under a running loop: stop
      // it first, or startSending no-ops and the old address — or a
      // proof under the old secret — keeps being used.
      try { sender.stopSending() } catch (_: Throwable) {}
    }
    sendingHost = host
    sendingPort = port
    sendingAuth = auth
    try { sender.startSending(host, port) } catch (_: Throwable) {
      try { onFeedStatus(mapOf("state" to "failed", "message" to "Camera 2 could not start on this phone")) } catch (_: Throwable) {}
    }
  }

  override fun onSurfaceTextureAvailable(texture: SurfaceTexture, width: Int, height: Int) {
    // The TextureView still owns this texture (destroyed hands it
    // over); just never reopen the camera on a released view.
    if (released) return
    // Guarded like the preview callback's post: a transform/start
    // throw here crashed main instead of skipping this surface.
    try { textureView.setTransform(sender.previewTransform(width, height)) } catch (_: Throwable) {}
    previewReady = true
    try { sender.startPreview(texture) } catch (_: Throwable) {}
  }

  override fun onSurfaceTextureSizeChanged(texture: SurfaceTexture, width: Int, height: Int) {
    try { textureView.setTransform(sender.previewTransform(width, height)) } catch (_: Throwable) {}
  }

  override fun onSurfaceTextureDestroyed(texture: SurfaceTexture): Boolean {
    previewReady = false
    // Returning true transfers the texture to us: the sender closes
    // the session drawing into it and releases it. Before, nobody
    // released it and the camera kept repeating into a dead texture.
    try { sender.detachPreview(texture) } catch (_: Exception) {
      try { texture.release() } catch (_: Throwable) {}
    }
    return true
  }

  override fun onSurfaceTextureUpdated(texture: SurfaceTexture) {}

  fun release() {
    // Terminal like the sender's own stop: a prop or surface landing
    // after destroy must not reopen the camera or restart sending
    // on a view nobody will ever release again.
    released = true
    wantSending = false
    previewReady = false
    sendingHost = ""
    sendingPort = 0
    sendingAuth = ""
    try { sender.stop() } catch (_: Throwable) {}
  }
}
