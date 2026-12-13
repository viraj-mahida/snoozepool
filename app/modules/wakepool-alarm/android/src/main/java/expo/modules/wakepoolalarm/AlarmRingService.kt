package expo.modules.wakepoolalarm

import android.app.Notification
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager

class AlarmRingService : Service() {
  private var wakeLock: PowerManager.WakeLock? = null
  private val main = Handler(Looper.getMainLooper())
  private var expiry: Runnable? = null

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    val until = AlarmStore.prefs(this).getLong(AlarmStore.KEY_RING_OPEN_UNTIL, 0L)
    holdWakeLock(until)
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
    scheduleExpiry(until)
    return START_STICKY
  }

  /**
   * Stop ringing when the ring's answer window closes (10 minutes for a wake
   * ring), even if the wake screen was never opened. Before this, only the JS
   * wake screen ended the ring at the window's end, so a phone left on another
   * screen or in the background rang until the app was opened or force-stopped.
   * Past the window a check-in can't land anyway; the chain decides the outcome.
   */
  private fun scheduleExpiry(until: Long) {
    expiry?.let { main.removeCallbacks(it) }
    expiry = null
    if (until <= 0L) return
    val app = applicationContext
    val end = Runnable {
      // A newer ring may have replaced this one; only end the window we armed for.
      if (AlarmStore.prefs(app).getLong(AlarmStore.KEY_RING_OPEN_UNTIL, 0L) <= System.currentTimeMillis()) {
        AlarmScheduler.endWake(app)
      }
    }
    val delay = until - System.currentTimeMillis()
    if (delay <= 0L) {
      main.post(end)
      return
    }
    expiry = end
    main.postDelayed(end, delay + 1_000L)
  }

  override fun onDestroy() {
    running = false
    expiry?.let { main.removeCallbacks(it) }
    expiry = null
    AlarmOverlay.hide(this)
    AlarmScheduler.stopTone(this)
    wakeLock?.release()
    wakeLock = null
    super.onDestroy()
  }

  private fun holdWakeLock(until: Long) {
    // Hold the CPU until just past the window's end, so the expiry above
    // still runs in deep sleep. Never less than the old 10 minutes.
    val hold = maxOf(10 * 60 * 1000L, until - System.currentTimeMillis() + 60_000L)
    val power = getSystemService(PowerManager::class.java)
    val lock = wakeLock ?: power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "wakepool:ring").also {
      it.setReferenceCounted(false)
      wakeLock = it
    }
    lock.acquire(hold)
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
