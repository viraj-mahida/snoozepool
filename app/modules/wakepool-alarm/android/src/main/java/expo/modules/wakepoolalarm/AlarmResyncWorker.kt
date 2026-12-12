package expo.modules.wakepoolalarm

import android.content.Context
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.Worker
import androidx.work.WorkerParameters
import androidx.work.WorkManager
import java.util.concurrent.TimeUnit

class AlarmResyncWorker(context: Context, params: WorkerParameters) : Worker(context, params) {
  override fun doWork(): Result {
    AlarmScheduler.reschedule(applicationContext)
    return Result.success()
  }

  companion object {
    private const val NAME = "wakepool-alarm-resync"

    fun enqueue(context: Context) {
      try {
        val request = PeriodicWorkRequestBuilder<AlarmResyncWorker>(6, TimeUnit.HOURS).build()
        WorkManager.getInstance(context.applicationContext).enqueueUniquePeriodicWork(
          NAME,
          ExistingPeriodicWorkPolicy.KEEP,
          request,
        )
      } catch (_: Throwable) {
      }
    }
  }
}
