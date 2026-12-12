package expo.modules.wakepoolalarm

import android.app.Notification
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.os.PowerManager

class AlarmRingService : Service() {
  private var wakeLock: PowerManager.WakeLock? = null

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    holdWakeLock()
    val notification = ringingNotification()
    if (Build.VERSION.SDK_INT >= 34) {
      startForeground(
        NOTIF_ID,
        notification,
        ServiceInfo.FOREGROUND_SERVICE_TYPE_SYSTEM_EXEMPTED or ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK,
      )
    } else if (Build.VERSION.SDK_INT >= 29) {
      startForeground(NOTIF_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK)
    } else {
      startForeground(NOTIF_ID, notification)
    }
    running = true
    AlarmScheduler.startRinging(this)
    launchActivity()
    // Fallback surface when the activity launch is blocked. AlarmActivity
    // hides it in onResume, so the two never stack (first-tap-lost bug).
    AlarmOverlay.show(this)
    return START_STICKY
  }

  override fun onDestroy() {
    running = false
    AlarmOverlay.hide(this)
    AlarmScheduler.stopTone(this)
    wakeLock?.release()
    wakeLock = null
    super.onDestroy()
  }

  private fun holdWakeLock() {
    if (wakeLock?.isHeld == true) return
    val power = getSystemService(PowerManager::class.java)
    wakeLock = power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "wakepool:ring").also {
      it.setReferenceCounted(false)
      it.acquire(10 * 60 * 1000L)
    }
  }

  private fun ringingNotification(): Notification {
    AlarmScheduler.ensureChannel(this)
    val fullScreen = PendingIntent.getActivity(
      this,
      1,
      AlarmScheduler.activityIntent(this),
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )
    return Notification.Builder(this, AlarmScheduler.CHANNEL)
      .setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
      .setContentTitle("SnoozePool")
      .setContentText(AlarmScheduler.subtitle(this))
      .setCategory(Notification.CATEGORY_ALARM)
      .setFullScreenIntent(fullScreen, true)
      .setContentIntent(fullScreen)
      .setOngoing(true)
      .setAutoCancel(false)
      .setVisibility(Notification.VISIBILITY_PUBLIC)
      .build()
  }

  private fun launchActivity() {
    try {
      startActivity(AlarmScheduler.activityIntent(this).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    } catch (_: Throwable) {
    }
  }

  companion object {
    const val NOTIF_ID = 704
    @Volatile var running = false

    fun start(context: Context) {
      val intent = Intent(context, AlarmRingService::class.java)
      try {
        if (Build.VERSION.SDK_INT >= 26) context.startForegroundService(intent)
        else context.startService(intent)
      } catch (_: Throwable) {
        AlarmScheduler.startRinging(context)
        try {
          context.startActivity(AlarmScheduler.activityIntent(context).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        } catch (_: Throwable) {
        }
        AlarmOverlay.show(context)
      }
    }

    fun stop(context: Context) {
      AlarmOverlay.hide(context)
      context.stopService(Intent(context, AlarmRingService::class.java))
    }
  }
}
