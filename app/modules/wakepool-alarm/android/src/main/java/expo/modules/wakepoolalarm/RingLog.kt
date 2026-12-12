package expo.modules.wakepoolalarm

import android.content.Context
import android.os.SystemClock

/**
 * When each ring was due and when it actually fired, so the app can tell the
 * user "your phone held this alarm back by 4 minutes" (battery savers and
 * OEM task killers delay even exact alarms). Kept on the phone only; the last
 * [MAX] rings. Parsed and judged in src/wake/reliability.ts (tested there).
 */
object RingLog {
  private const val MAX = 12
  /** A ring right after boot was late because the phone was off, not delayed. */
  private const val BOOT_GRACE_MS = 3 * 60_000L

  fun record(context: Context, dueMs: Long, firedMs: Long, kind: String) {
    if (dueMs <= 0L) return
    val prefs = AlarmStore.prefs(context)
    val afterBoot = if (SystemClock.elapsedRealtime() < BOOT_GRACE_MS) 1 else 0
    val entry = "$dueMs:$firedMs:$kind:$afterBoot"
    val old = prefs.getString(AlarmStore.KEY_RING_LOG, "").orEmpty().split(",").filter { it.isNotBlank() }
    prefs.edit().putString(AlarmStore.KEY_RING_LOG, (old + entry).takeLast(MAX).joinToString(",")).apply()
  }

  fun read(context: Context): Map<String, Any> {
    val prefs = AlarmStore.prefs(context)
    return mapOf(
      "log" to prefs.getString(AlarmStore.KEY_RING_LOG, "").orEmpty(),
      "ackMs" to prefs.getLong(AlarmStore.KEY_RING_LOG_ACK, 0L).toDouble(),
    )
  }

  fun ack(context: Context, atMs: Long) {
    AlarmStore.prefs(context).edit().putLong(AlarmStore.KEY_RING_LOG_ACK, atMs).apply()
  }
}
