package expo.modules.livestudio

import android.app.Activity
import android.app.AlertDialog
import android.graphics.Color
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.Gravity
import android.view.ViewGroup
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView

/** A fresh Activity can monitor the existing stream without a second
 * camera/encoder, restored account credentials or a React navigation tree. */
class LiveMonitorActivity : Activity() {
  private val handler = Handler(Looper.getMainLooper())
  private var current: LiveSession? = null
  private lateinit var status: TextView
  private val tick = object : Runnable {
    override fun run() {
      val session = current
      if (session == null || session !== LiveService.background()) {
        finish()
        return
      }
      status.text = "Background stream  •  " + session.connectionLabel()
      handler.postDelayed(this, 1500)
    }
  }

  override fun onCreate(state: Bundle?) {
    super.onCreate(state)
    val session = LiveService.background() ?: run { finish(); return }
    current = session
    val content = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      setBackgroundColor(Color.rgb(12, 22, 45))
      setOnApplyWindowInsetsListener { view, insets ->
        @Suppress("DEPRECATION")
        view.setPadding(insets.systemWindowInsetLeft, insets.systemWindowInsetTop,
          insets.systemWindowInsetRight, insets.systemWindowInsetBottom)
        insets
      }
    }
    status = TextView(this).apply {
      setTextColor(Color.WHITE)
      gravity = Gravity.CENTER
      setPadding(12, 18, 12, 18)
    }
    content.addView(status)
    val preview = FrameLayout(this)
    content.addView(preview, LinearLayout.LayoutParams(-1, 0, 1f))
    val controls = LinearLayout(this)
    fun button(label: String, act: () -> Unit) {
      val button = Button(this).apply { text = label; setOnClickListener { act() } }
      controls.addView(button, LinearLayout.LayoutParams(0, -2, 1f))
    }
    button("Minimize") { finish() }
    button("Stop sending") {
      AlertDialog.Builder(this)
        .setTitle("Stop sending video and audio?")
        .setMessage("This stops the camera and stream on this phone. Check YouTube or Facebook to confirm the broadcast ended.")
        .setNegativeButton("Cancel", null)
        .setPositiveButton("Stop") { _, _ ->
          if (session === LiveService.background()) session.release()
          finish()
        }.show()
    }
    content.addView(controls)
    (session.glView.parent as? ViewGroup)?.removeView(session.glView)
    preview.addView(session.glView, FrameLayout.LayoutParams(-1, -1))
    setContentView(content)
    content.requestApplyInsets()
  }

  override fun onStart() {
    super.onStart()
    if (current != null) tick.run()
  }

  override fun onStop() {
    handler.removeCallbacks(tick)
    super.onStop()
  }

  override fun onDestroy() {
    handler.removeCallbacks(tick)
    current?.glView?.let { view ->
      if (view.rootView === window.decorView) (view.parent as? ViewGroup)?.removeView(view)
    }
    current = null
    super.onDestroy()
  }
}
