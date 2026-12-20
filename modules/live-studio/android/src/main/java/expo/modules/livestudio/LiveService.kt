package expo.modules.livestudio

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.os.Handler
import android.os.Looper
import android.os.PowerManager

/**
 * While the match is live this service keeps the app "in use" for Android, so the camera and
 * microphone are not taken away when the screen turns off or the scorer switches apps. It only
 * retains an active native session after a Recents swipe while its notification is available.
 */
class LiveService : Service() {
  companion object {
    private const val CHANNEL = "live-stream"
    private const val ID = 4207
    // Issue 28: one wording for every way the foreground protection
    // can be lost, so the session dedupes repeat reports of it.
    private const val PROTECTION_WARNING =
      "Background protection could not start — keep this app open and the screen on; " +
        "Android may stop the live if you switch apps." 
    @Volatile var ready = false
      private set

    // Service, surface and Expo prop callbacks are all on Android's main queue.
    private var owner: LiveSession? = null
    private var instance: LiveService? = null
    internal fun background(): LiveSession? = owner?.takeIf { it.detached }
    internal fun occupiedByOther(session: LiveSession) = owner != null && owner !== session

    internal fun monitorIntent(context: Context) = Intent(context, LiveMonitorActivity::class.java)
      .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)

    internal fun start(context: Context, session: LiveSession) {
      check(!occupiedByOther(session)) { "Another live session is already active" }
      owner = session
      val intent = Intent(context, LiveService::class.java)
      try {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) context.startForegroundService(intent) else context.startService(intent)
      } catch (_: Exception) {
        // A failed foreground start never authorizes unattended capture.
        // Issue 28: it also must not be silent — the live still starts,
        // but unprotected, and the operator has to know to stay put.
        ready = false
        try { session.backgroundProtectionFailed(PROTECTION_WARNING) } catch (_: Exception) {}
      }
    }

    internal fun stop(context: Context, session: LiveSession) {
      if (owner !== session) return
      owner = null
      ready = false
      try { context.stopService(Intent(context, LiveService::class.java)) } catch (_: Exception) {}
    }

    internal fun viewGone(session: LiveSession, finishing: Boolean) {
      if (session.detached) return
      val service = instance
      if (owner !== session || service == null || !ready || !session.canDetach() ||
          (!finishing && session.glView.isShown)) {
        session.release()
        return
      }
      // Android can destroy the Activity before delivering onTaskRemoved.
      // Only that explicit signal authorizes continued capture. A route
      // change or Activity recreation without a swipe must still release.
      service.handler.postDelayed({
        if (!session.detached) session.release()
      }, 4000L)
    }
  }

  override fun onCreate() {
    super.onCreate()
    instance = this
  }

  override fun onTaskRemoved(rootIntent: Intent?) {
    super.onTaskRemoved(rootIntent)
    val session = owner ?: return
    if (session.detached || rootIntent?.component?.className == LiveMonitorActivity::class.java.name) return
    try {
      val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
      val visible = manager.areNotificationsEnabled() && (Build.VERSION.SDK_INT < 26 ||
        (manager.getNotificationChannel(CHANNEL)?.importance ?: 0) > NotificationManager.IMPORTANCE_NONE)
      if (!ready || !visible || !session.canDetach()) {
        session.release()
        return
      }
      session.detach()
      // Losing the surface can synchronously fail the offscreen move.
      // Never post a stale active-camera notification in that case.
      if (owner !== session || !ready || !session.canDetach()) {
        session.release()
        return
      }
      val open = PendingIntent.getActivity(this, 51, monitorIntent(this),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
      val builder = if (Build.VERSION.SDK_INT >= 26) Notification.Builder(this, CHANNEL)
        else @Suppress("DEPRECATION") Notification.Builder(this)
      manager.notify(ID, builder.setContentTitle("Background live • Camera active")
        .setContentText("Tap to check picture, connection or stop sending.")
        .setContentIntent(open).setOngoing(true).setOnlyAlertOnce(true)
        .setSmallIcon(android.R.drawable.presence_video_online).build())
    } catch (_: Exception) {
      // Do not keep camera or microphone active without a reachable stop control.
      session.release()
    }
  }

  // A foreground notification alone does not keep the CPU awake. Renew
  // only during this live, with a timeout in case the main loop stalls.
  private val handler = Handler(Looper.getMainLooper())
  private var cpu: PowerManager.WakeLock? = null
  private val renew = object : Runnable {
    override fun run() {
      if (!ready) return
      try {
        val lock = cpu ?: (getSystemService(Context.POWER_SERVICE) as PowerManager)
          .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "CricketWithMoosa:LiveStream")
          .apply { setReferenceCounted(false) }.also { cpu = it }
        lock.acquire(15 * 60_000L)
      } catch (_: Exception) {
        // A power policy failure should never tear down a working
        // stream — but it must not be silent either (issue 28): with
        // no wake lock the CPU can sleep under a background live.
        try {
          owner?.backgroundProtectionFailed(
            "Phone could not stay awake for the live — keep this app open and the screen on."
          )
        } catch (_: Exception) {}
      }
      handler.postDelayed(this, 10 * 60_000L)
    }
  }

  private fun releaseCpu() {
    ready = false
    handler.removeCallbacks(renew)
    try { cpu?.let { if (it.isHeld) it.release() } } catch (_: Exception) {}
    cpu = null
  }

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    // Guarded whole, not only startForeground: a throw building the
    // notification (manager cast, channel, pending intent) escaped
    // before startForeground was ever called, and a foreground
    // service that never foregrounds is killed by the system with
    // the stream's protection gone. Stop cleanly instead.
    try {
      val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        manager.createNotificationChannel(NotificationChannel(CHANNEL, "Live stream", NotificationManager.IMPORTANCE_LOW))
      }
      val open = packageManager.getLaunchIntentForPackage(packageName)?.let {
        it.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_REORDER_TO_FRONT)
        PendingIntent.getActivity(this, 0, it, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
      }
      val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) Notification.Builder(this, CHANNEL) else @Suppress("DEPRECATION") Notification.Builder(this)
      val notification = builder
        .setContentTitle("You are live")
        .setContentText("Live camera active. Tap to return or end the stream.")
        .setSmallIcon(android.R.drawable.presence_video_online)
        .setOngoing(true)
        .apply { if (open != null) setContentIntent(open) }
        .build()
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
        try {
          startForeground(ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_CAMERA or ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE)
        } catch (_: Exception) {
          // The microphone type needs RECORD_AUDIO granted (and on
          // newer Android an eligible start): without it this threw
          // and the catch below stopped the service outright, so a
          // camera-only live (mic denied/off) lost ALL foreground
          // protection. Camera-only still keeps the picture alive.
          startForeground(ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_CAMERA)
        }
      } else {
        startForeground(ID, notification)
      }
      ready = true
      handler.removeCallbacks(renew)
      renew.run()
    } catch (_: Exception) {
      releaseCpu()
      // Issue 28: foregrounding failed, so this live has no background
      // protection. The stream keeps running; the operator is warned
      // instead of discovering it when Android kills the live.
      try { owner?.backgroundProtectionFailed(PROTECTION_WARNING) } catch (_: Exception) {}
      try { stopSelf() } catch (_: Exception) {}
    }
    return START_NOT_STICKY
  }

  override fun onDestroy() {
    // Destroyed while a session still owns it and stop() was never
    // called (owner is cleared there first): protection is gone
    // mid-live. Same wording as the start failures, so a service
    // that already warned does not warn twice (issue 28).
    try {
      val session = owner
      if (session != null && !session.detached) session.backgroundProtectionFailed(PROTECTION_WARNING)
    } catch (_: Exception) {}
    releaseCpu()
    try { stopForeground(Service.STOP_FOREGROUND_REMOVE) } catch (_: Exception) {}
    if (instance === this) {
      instance = null
      background()?.let { session ->
        owner = null
        try { session.release() } catch (_: Exception) {}
      }
    }
    super.onDestroy()
  }
}
