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

/**
 * While the match is live this service keeps the app "in use" for Android, so the camera and
 * microphone are not taken away when the screen turns off or the scorer switches apps. It only
 * shows a quiet notification; the streaming itself stays in LiveStudioView.
 */
class LiveService : Service() {
  companion object {
    private const val CHANNEL = "live-stream"
    private const val ID = 4207

    fun start(context: Context) {
      val intent = Intent(context, LiveService::class.java)
      try {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) context.startForegroundService(intent) else context.startService(intent)
      } catch (_: Exception) {
        // Without the service the stream still runs while the app is open.
      }
    }

    fun stop(context: Context) {
      try {
        context.stopService(Intent(context, LiveService::class.java))
      } catch (_: Exception) {
      }
    }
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
        PendingIntent.getActivity(this, 0, it, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
      }
      val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) Notification.Builder(this, CHANNEL) else @Suppress("DEPRECATION") Notification.Builder(this)
      val notification = builder
        .setContentTitle("You are live")
        .setContentText("Streaming to YouTube / Facebook. Tap to go back.")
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
    } catch (_: Exception) {
      try { stopSelf() } catch (_: Exception) {}
    }
    return START_NOT_STICKY
  }

  override fun onDestroy() {
    try { stopForeground(Service.STOP_FOREGROUND_REMOVE) } catch (_: Exception) {}
    super.onDestroy()
  }
}
