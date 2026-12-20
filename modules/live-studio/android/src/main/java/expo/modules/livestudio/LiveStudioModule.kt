package expo.modules.livestudio

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.ModuleDefinition

class LiveStudioModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("LiveStudio")

    AsyncFunction("hasDetachedLive") {
      LiveService.background() != null
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("openDetachedLive") {
      val activity = appContext.currentActivity
      if (activity != null && LiveService.background() != null) {
        activity.startActivity(LiveService.monitorIntent(activity))
        true
      } else false
    }.runOnQueue(Queues.MAIN)

    // Camera-screen immersive mode (FAISAL, 2026-12-20): on phones with
    // navigation BUTTONS (no gesture bar) the system bar sat over the
    // camera's side rails and swallowed taps meant for LIVE/Replay.
    // Hiding both system bars the MX Player way — a swipe from the edge
    // where they live brings them back for a moment, then they hide
    // themselves again (BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE / the
    // legacy IMMERSIVE_STICKY flags). Content draws edge-to-edge while
    // immersive so the rails get the bar's strip; turning it off (the
    // camera screen closing) restores the bars and the normal fit.
    AsyncFunction("setImmersiveMode") { enabled: Boolean ->
      val activity = appContext.currentActivity
      if (activity == null || activity.isFinishing || activity.isDestroyed) {
        false
      } else {
        val window = activity.window
        if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.R) {
          androidx.core.view.WindowCompat.setDecorFitsSystemWindows(window, !enabled)
          val controller = androidx.core.view.WindowCompat.getInsetsController(window, window.decorView)
          if (enabled) {
            controller.systemBarsBehavior =
              androidx.core.view.WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            controller.hide(androidx.core.view.WindowInsetsCompat.Type.systemBars())
          } else {
            controller.show(androidx.core.view.WindowInsetsCompat.Type.systemBars())
          }
        } else {
          @Suppress("DEPRECATION")
          window.decorView.systemUiVisibility = if (enabled) {
            android.view.View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY or
              android.view.View.SYSTEM_UI_FLAG_FULLSCREEN or
              android.view.View.SYSTEM_UI_FLAG_HIDE_NAVIGATION or
              android.view.View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN or
              android.view.View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION or
              android.view.View.SYSTEM_UI_FLAG_LAYOUT_STABLE
          } else {
            android.view.View.SYSTEM_UI_FLAG_VISIBLE
          }
        }
        true
      }
    }.runOnQueue(Queues.MAIN)

    // Keep the current task and its encoder view mounted. Popping the
    // route calls OnViewDestroys and shuts down all publishing clients.
    AsyncFunction("minimizeLive") {
      val activity = appContext.currentActivity
      if (!LiveService.ready || activity == null || activity.isFinishing || activity.isDestroyed) {
        false
      } else {
        activity.moveTaskToBack(true)
      }
    }.runOnQueue(Queues.MAIN)

    // Cuts the 4s, 6s and wickets out of a recorded match into one video (no re-encode).
    AsyncFunction("makeHighlights") { input: String, segments: List<List<Double>>, output: String ->
      // A short segment entry indexed past its end and rejected the
      // whole cut; drop the malformed entry, keep the rest.
      // Non-finite doubles: NaN.toLong() is 0 and Infinity is
      // Long.MAX_VALUE — a corrupt segment cut from the file's
      // start / to its end instead of being dropped.
      Highlights.make(input, segments.filter { it.size >= 2 && it[0].isFinite() && it[1].isFinite() }.map { Pair(it[0].toLong(), it[1].toLong()) }, output)
    }

    // Several recorded pieces of a match into one video: [[path, [[startMs, endMs], ...]], ...].
    AsyncFunction("makeHighlightsMany") { parts: List<Map<String, Any?>>, output: String ->
      Highlights.makeMany(
        parts.mapNotNull { p ->
          // Nested values are unchecked-cast: a segment holding a
          // string/int instead of doubles class-cast-threw and
          // rejected the whole join. Read numbers, drop the rest.
          val segs = (p["segments"] as? List<*>).orEmpty().mapNotNull { entry ->
            val pair = entry as? List<*> ?: return@mapNotNull null
            val start = (pair.getOrNull(0) as? Number)?.toDouble()?.takeIf { it.isFinite() }?.toLong() ?: return@mapNotNull null
            val end = (pair.getOrNull(1) as? Number)?.toDouble()?.takeIf { it.isFinite() }?.toLong() ?: return@mapNotNull null
            Pair(start, end)
          }
          // A part with no string path cast-threw and rejected the
          // whole join over one malformed entry.
          (p["path"] as? String)?.let { Pair(it, segs) }
        },
        output,
      )
    }

    // Whether a video file can actually be read (header + a video sample),
    // for the Videos screen: a joined cache file left large-but-headerless
    // by a killed join passed every size check and was reused forever.
    AsyncFunction("isReadableVideo") { path: String ->
      Highlights.isReadable(path)
    }

    // Motion samples out of the last windowMs of a replay clip, every stepMs, for
    // automatic ball-speed detection (BallSpeedDetect.kt). Returns a JSON string.
    AsyncFunction("sampleMotion") { path: String, windowMs: Double, stepMs: Double ->
      BallSpeedDetect.sampleMotion(path, windowMs.toLong(), stepMs.toLong())
    }

    // Removes a solid-colour background from a logo at import time (LogoBg.kt):
    // a file:// PNG with the background transparent, or null when there is
    // nothing to clean, the background is not one solid colour, or the image
    // cannot be read. Android only — iOS has no such module yet, so the TS
    // caller keeps the original logo there instead of failing the pick.
    AsyncFunction("removeLogoBackground") { uri: String ->
      appContext.reactContext?.let { LogoBg.removeBackground(uri, it) }
    }

    // This phone's LAN address (WiFi or hotspot), for the second camera's feed.
    // Null when there is no local network — on mobile data alone the two camera
    // phones cannot reach each other, so two angles do not work.
    AsyncFunction("getLanAddress") {
      var found: String? = null
      try {
        val interfaces = java.net.NetworkInterface.getNetworkInterfaces()
        while (interfaces.hasMoreElements()) {
          val nic = interfaces.nextElement()
          // Per-interface guard: one NIC whose isUp/addresses throw
          // aborted the scan before the WiFi interface was reached.
          val addresses = try {
            // Virtual/point-to-point is a VPN tunnel: its site-local
            // address read as the LAN address on mobile data + VPN,
            // and Camera 2 dialled an address no local phone holds.
            if (!nic.isUp || nic.isLoopback || nic.isVirtual || nic.isPointToPoint) continue
            nic.inetAddresses
          } catch (_: Exception) {
            continue
          }
          for (address in addresses) {
            // Per-address guard like the per-interface one above:
            // a name/address read throwing here aborted the scan
            // before the WiFi interface was reached.
            val host = try {
              if (address is java.net.Inet4Address && address.isSiteLocalAddress) {
                address.hostAddress
              } else {
                null
              }
            } catch (_: Exception) {
              null
            } ?: continue
            // Prefer the WiFi interface (wlan0 / the hotspot's ap0) over others.
            val nicName = try { nic.name ?: "" } catch (_: Exception) { "" }
            if (nicName.startsWith("wlan") || nicName.startsWith("ap")) return@AsyncFunction host
            if (found == null) found = host
          }
        }
      } catch (_: Exception) {
      }
      found
    }

    View(LiveStudioView::class) {
      Events("onStatus", "onZoom", "onExposure", "onFocusTap", "onRecord", "onReplay", "onAdVideo", "onMirror", "onFeed", "onLens")

      Prop("urls") { view: LiveStudioView, urls: List<String>? -> view.session?.setUrls(urls ?: emptyList()) }
      Prop("resumeBreak") { view: LiveStudioView, on: Boolean? -> view.session?.setResumeBreak(on == true) }
      Prop("streaming") { view: LiveStudioView, on: Boolean? -> view.session?.setStreaming(on == true) }
      Prop("facing") { view: LiveStudioView, facing: String? -> view.session?.setFacing(facing ?: "back") }
      /** "main" | "ultrawide": which back lens opens (ultra-wide where the phone has one). */
      Prop("lens") { view: LiveStudioView, lens: String? -> view.session?.setLens(lens ?: "main") }
      /** JSON {back, front}: remembered pinch zoom per camera, restored on start/switch. */
      Prop("zoomLevels") { view: LiveStudioView, v: String? -> view.session?.setZoomLevels(v ?: "") }
      Prop("overlay") { view: LiveStudioView, json: String? -> view.session?.setOverlay(json) }
      Prop("overlayImage") { view: LiveStudioView, uri: String? -> view.session?.setOverlayImage(uri) }
      /** The manual graphic on the stream ("" = none): a change plays its whoosh. */
      Prop("graphic") { view: LiveStudioView, g: String? -> view.session?.setGraphic(g ?: "") }
      /** Graphic show/hide whooshes in the stream (default on). */
      Prop("graphicSounds") { view: LiveStudioView, on: Boolean? -> view.session?.setGraphicSounds(on != false) }
      /** The scoreboard itself is on air: a flip animates it in/out with its whoosh. */
      Prop("scoreBar") { view: LiveStudioView, on: Boolean? -> view.session?.setScoreBar(on == true) }
      /** The scoreboard size factor (item 85) for the fallback painter's own bar. */
      Prop("barScale") { view: LiveStudioView, v: Double? -> view.session?.setBarScale(v?.toFloat() ?: 1f) }
      /** JSON {uri, corner} of the persistent corner sponsor logo, or "" for none. */
      Prop("sponsorBug") { view: LiveStudioView, json: String? -> view.session?.setSponsorBug(json) }
      Prop("orientation") { view: LiveStudioView, o: String? -> view.session?.setScreenWay(o ?: "") }
      Prop("mic") { view: LiveStudioView, on: Boolean? -> view.session?.setMic(on != false) }
      Prop("quality") { view: LiveStudioView, q: Int? -> view.session?.setQuality(q ?: 1080) }
      /** Stream frame rate: 30 or 60 (60 falls back to 30 natively when the phone cannot sustain it). */
      Prop("fps") { view: LiveStudioView, f: Int? -> view.session?.setFps(f ?: 30) }
      Prop("recordOnly") { view: LiveStudioView, on: Boolean? -> view.session?.setRecordOnly(on == true) }
      Prop("replayAsk") { view: LiveStudioView, v: String? -> view.session?.setReplayAsk(v ?: "") }
      Prop("record") { view: LiveStudioView, on: Boolean? -> view.session?.setRecord(on != false) }
      /** JSON of the Adjust panel's native grade values; brightness rides along inside it. */
      Prop("grade") { view: LiveStudioView, json: String? -> view.session?.setGrade(json ?: "") }
      Prop("focusAt") { view: LiveStudioView, f: String? -> view.session?.setFocusAt(f ?: "") }
      Prop("adVideo") { view: LiveStudioView, v: String? -> view.session?.setAdVideo(v ?: "") }
      Prop("mirror") { view: LiveStudioView, v: String? -> view.session?.setMirror(v ?: "") }
      Prop("celebration") { view: LiveStudioView, json: String? -> view.session?.setCelebration(json) }
      /** JSON {port}: listen on the LAN for the second camera's feed (main camera). */
      Prop("feedListen") { view: LiveStudioView, json: String? -> view.session?.setFeedListen(json ?: "") }
      /** WebRTC signalling from Camera 2 (via MQTT), for the internet road. */
      Prop("feedSignal") { view: LiveStudioView, json: String? -> if (!json.isNullOrEmpty()) view.session?.setFeedSignal(json) }
      /** "1|id" / "2|id": which camera angle is live (a new id applies it once). */
      Prop("angle") { view: LiveStudioView, v: String? -> view.session?.setAngle(v ?: "") }

      // Guarded: a release throw escaped the destroy callback into
      // Expo's own view teardown.
      OnViewDestroys { view: LiveStudioView -> try { view.release() } catch (_: Throwable) {} }
    }

    View(CameraFeedView::class) {
      Events("onFeedStatus")

      Prop("host") { view: CameraFeedView, host: String? -> view.setHost(host ?: "") }
      Prop("port") { view: CameraFeedView, port: Int? -> view.setPort(port ?: FEED_PORT) }
      Prop("sending") { view: CameraFeedView, on: Boolean? -> view.setSending(on == true) }
      /** WebRTC signalling from Camera 1 (via MQTT), for the internet road. */
      Prop("signal") { view: CameraFeedView, json: String? -> if (!json.isNullOrEmpty()) view.setSignal(json) }
      /** Join-secret-derived LAN feed key: proves this sender to Camera 1. */
      Prop("auth") { view: CameraFeedView, auth: String? -> view.setAuth(auth ?: "") }

      OnViewDestroys { view: CameraFeedView -> try { view.release() } catch (_: Throwable) {} }
    }
  }
}
