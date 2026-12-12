package expo.modules.wakepoolalarm

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

class AlarmReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    when (intent.action) {
      Intent.ACTION_BOOT_COMPLETED,
      Intent.ACTION_LOCKED_BOOT_COMPLETED,
      Intent.ACTION_MY_PACKAGE_REPLACED -> {
        // The process restarted: anything that was ringing died with it.
        AlarmScheduler.reschedule(context)
        if (!AlarmScheduler.resumeOpenRing(context, fromBoot = true)) AlarmPlayer.restoreLeftoverVolume(context)
        AlarmResyncWorker.enqueue(context)
      }
      Intent.ACTION_TIME_CHANGED,
      Intent.ACTION_TIMEZONE_CHANGED -> {
        AlarmScheduler.reschedule(context)
        AlarmResyncWorker.enqueue(context)
      }
      AlarmScheduler.ACTION_FIRE -> AlarmScheduler.fire(context, intent)
      AlarmScheduler.ACTION_RESUME -> AlarmScheduler.resumeOpenRing(context)
      AlarmScheduler.ACTION_IDLE -> AlarmScheduler.onIdle(context)
    }
  }
}
