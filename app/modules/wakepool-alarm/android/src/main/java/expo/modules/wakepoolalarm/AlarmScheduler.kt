package expo.modules.wakepoolalarm

import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.SystemClock
import android.provider.Settings

object AlarmScheduler {
  const val ACTION_FIRE = "expo.modules.wakepoolalarm.FIRE"
  const val ACTION_IDLE = "expo.modules.wakepoolalarm.IDLE"
  const val ACTION_RESUME = "expo.modules.wakepoolalarm.RESUME"
  private const val RESUME_CODE = 706
  const val CHANNEL = "wakepool-ring"
  private const val EXTRA_AT = "alarmTs"
  private const val EXTRA_KIND = "kind"
  private const val EXTRA_POOL = "pool"
  const val KIND_WAKE = "wake"
  const val KIND_FOLLOWUP = "followup"
  const val POOL_PRACTICE = "practice"
  const val POOL_STAKED = "staked"
  private const val IDLE_CODE = 705
  /** Re-ring after this much inactivity on the wake screen. */
  private const val IDLE_MS = 30_000L
  /** Must match FOLLOW_UP_WINDOW in the program. */
  private const val FOLLOW_UP_WINDOW_MS = 10 * 60_000L
  /** Check-in window (WAKE_WINDOW in the program). */
  private const val WAKE_WINDOW_MS = 10 * 60_000L
  private const val RING_AT_MAX_AGE_MS = 60 * 60_000L
  /** Must match MAX_RING_SKEW_SECONDS in src/wake/followup.ts (tested). */
  private const val MAX_RING_SKEW_MS = 2 * 60 * 60_000L
  /** Must match CLOCK_SET_MIN_MS in src/wake/followup.ts (tested). */
  private const val CLOCK_SET_MIN_MS = 1_000L
  @Volatile var appForeground = true

  fun schedule(context: Context, alarmTsMs: Long, title: String) {
    replace(context, listOf(alarmTsMs), title, clock = false, snooze = false)
  }

  /**
   * Replace one alarm set. Practice (`clock = true`) and staked alarms are
   * independent: syncing the free alarm clock must never cancel an alarm that
   * has SKR on it, and vice versa.
   */
  fun replace(context: Context, alarmTsMs: List<Long>, title: String, clock: Boolean = false, snooze: Boolean = false) {
    migrateLegacy(context)
    val pool = if (clock) POOL_PRACTICE else POOL_STAKED
    val next = alarmTsMs.filter { it > 0 }.distinct().sorted()
    for (old in stored(context, pool)) {
      if (old !in next) cancelOne(context, old, KIND_WAKE, pool)
    }
    cancelLegacy(context)
    val editor = AlarmStore.prefs(context).edit()
      .putString(keyFor(pool), next.joinToString(","))
      .putString(AlarmStore.KEY_TITLE, title)
      .remove(AlarmStore.KEY_AT)
    if (clock) editor.putBoolean(AlarmStore.KEY_SNOOZE, snooze)
    editor.apply()
    val now = System.currentTimeMillis()
    for (time in next) {
      val at = trigger(context, time, pool)
      if (at > now) arm(context, time, KIND_WAKE, pool, at)
    }
    AlarmResyncWorker.enqueue(context)
  }

  /**
   * Store the phone-minus-cluster skew and re-arm pending staked rings with
   * it. Staked alarm times are on-chain alarm_ts (cluster clock); the check-in
   * window opens at alarm_ts on the *cluster*, so a phone 2 min ahead must
   * ring 2 min later by its own clock or the user signs before the window and
   * the program rejects it. Mirrors stakedRingAtMs() in src/wake/followup.ts.
   */
  fun setStakedSkew(context: Context, skewMs: Long) {
    val prefs = AlarmStore.prefs(context)
    val before = stakedSkew(context)
    prefs.edit()
      .putLong(AlarmStore.KEY_STAKED_SKEW, skewMs)
      .putLong(AlarmStore.KEY_STAKED_SKEW_BASE, wallBaseMs())
      .putInt(AlarmStore.KEY_STAKED_SKEW_BOOT, bootCount(context))
      .apply()
    if (stakedSkew(context) == before) return
    val now = System.currentTimeMillis()
    for (time in stored(context, POOL_STAKED)) {
      val at = trigger(context, time, POOL_STAKED)
      if (at > now) arm(context, time, KIND_WAKE, POOL_STAKED, at)
    }
  }

  /** Wall clock minus time since boot: changes only when the phone clock is set. */
  private fun wallBaseMs() = System.currentTimeMillis() - SystemClock.elapsedRealtime()

  private fun bootCount(context: Context) =
    try {
      Settings.Global.getInt(context.contentResolver, Settings.Global.BOOT_COUNT, -1)
    } catch (_: Exception) {
      -1
    }

  /**
   * The stored skew, carried across phone clock changes since it was measured
   * (same boot only; elapsedRealtime restarts at boot). Without this a skew
   * measured before the user fixed a wrong clock kept being applied: a phone
   * 30 min fast, then corrected, rang 30 min after alarm_ts, past the 10 min
   * check-in window. Mirrors carriedSkewMs() in src/wake/followup.ts.
   */
  private fun stakedSkew(context: Context): Long {
    val prefs = AlarmStore.prefs(context)
    val skew = prefs.getLong(AlarmStore.KEY_STAKED_SKEW, 0L)
    val base = if (prefs.contains(AlarmStore.KEY_STAKED_SKEW_BASE)) prefs.getLong(AlarmStore.KEY_STAKED_SKEW_BASE, 0L) else null
    val boot = prefs.getInt(AlarmStore.KEY_STAKED_SKEW_BOOT, -1)
    val now = bootCount(context)
    val moved = if (base != null && boot >= 0 && boot == now) wallBaseMs() - base else 0L
    // Under a second is read jitter / NTP slew, not a clock change.
    val carried = if (kotlin.math.abs(moved) >= CLOCK_SET_MIN_MS) skew + moved else skew
    return if (kotlin.math.abs(carried) > MAX_RING_SKEW_MS) 0L else carried
  }

  /** Phone-clock ring time for an alarm identified by [time]. */
  private fun trigger(context: Context, time: Long, pool: String) =
    if (pool == POOL_STAKED) time + stakedSkew(context) else time

  fun scheduleTest(context: Context, delayMs: Long) {
    val at = System.currentTimeMillis() + delayMs.coerceAtLeast(5_000L)
    AlarmStore.prefs(context).edit().putLong(AlarmStore.KEY_TEST_AT, at).apply()
    arm(context, at, KIND_WAKE, POOL_PRACTICE)
  }

  fun cancel(context: Context) {
    migrateLegacy(context)
    for (pool in listOf(POOL_PRACTICE, POOL_STAKED)) {
      for (time in stored(context, pool)) cancelOne(context, time, KIND_WAKE, pool)
    }
    cancelLegacy(context)
    AlarmStore.prefs(context).edit()
      .remove(AlarmStore.KEY_ALARMS_PRACTICE)
      .remove(AlarmStore.KEY_ALARMS_STAKED)
      .remove(AlarmStore.KEY_AT)
      .remove(AlarmStore.KEY_TITLE)
      .remove(AlarmStore.KEY_SNOOZE)
      .apply()
    endWake(context)
  }

  fun reschedule(context: Context) {
    migrateLegacy(context)
    val now = System.currentTimeMillis()
    for (pool in listOf(POOL_PRACTICE, POOL_STAKED)) {
      // A staked alarm missed while the phone was off still rings if its
      // check-in window is open: the stake is still winnable.
      val grace = if (pool == POOL_STAKED) WAKE_WINDOW_MS else 0L
      val keep = stored(context, pool).filter { trigger(context, it, pool) > now - grace }
      AlarmStore.prefs(context).edit().putString(keyFor(pool), keep.joinToString(",")).apply()
      for (time in keep) arm(context, time, KIND_WAKE, pool, maxOf(trigger(context, time, pool), now + 1_000L))
    }
    rearmFollowUps(context)
  }

  /** Pre two-set builds kept one list plus a `clock` flag. Move it once. */
  private fun migrateLegacy(context: Context) {
    val prefs = AlarmStore.prefs(context)
    val raw = prefs.getString(AlarmStore.KEY_ALARMS, null)
    val legacyAt = prefs.getLong(AlarmStore.KEY_AT, 0L)
    if (raw == null && legacyAt <= 0L) return
    val times = (raw?.split(",")?.mapNotNull { it.toLongOrNull() } ?: emptyList()) +
      (if (legacyAt > 0L) listOf(legacyAt) else emptyList())
    val pool = if (prefs.getBoolean(AlarmStore.KEY_CLOCK, false)) POOL_PRACTICE else POOL_STAKED
    val alarmManager = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
    val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    for (time in times) {
      // Old builds used the bare seconds as request code.
      val old = Intent(context, AlarmReceiver::class.java).setAction(ACTION_FIRE)
      alarmManager.cancel(PendingIntent.getBroadcast(context, (time / 1000L).toInt(), old, flags))
    }
    val merged = (stored(context, pool) + times).filter { it > 0 }.distinct().sorted()
    prefs.edit()
      .putString(keyFor(pool), merged.joinToString(","))
      .remove(AlarmStore.KEY_ALARMS)
      .remove(AlarmStore.KEY_AT)
      .remove(AlarmStore.KEY_CLOCK)
      .apply()
    val now = System.currentTimeMillis()
    for (time in merged) {
      val at = trigger(context, time, pool)
      if (at > now) arm(context, time, KIND_WAKE, pool, at)
    }
  }

  private fun keyFor(pool: String) =
    if (pool == POOL_PRACTICE) AlarmStore.KEY_ALARMS_PRACTICE else AlarmStore.KEY_ALARMS_STAKED

  /**
   * Arm the "still awake?" check. It rings at [atMs] and the answer window
   * closes at [untilMs]. Survives reboot and app kill like a normal alarm.
   * [key] names the staked position ("owner/round"); "" means no key.
   */
  data class FollowUp(val at: Long, val until: Long, val staked: Boolean, val key: String = "")

  fun scheduleFollowUp(context: Context, atMs: Long, untilMs: Long, staked: Boolean) {
    // One follow-up per window: re-arming the same check with a slightly
    // different clock-skew estimate (the app re-arms on every Challenge tab
    // focus) used to add a second and third ring a second apart. An unkeyed
    // entry of the same pool whose window overlaps the new one is the same
    // check, so it is replaced and its PendingIntent cancelled. Mirrors
    // mergeFollowUp() in src/wake/followup.ts (tested there). Keyed entries
    // are never merged this way: they belong to a known position.
    val (drop, keep) = followUps(context).partition {
      it.key.isEmpty() && it.staked == staked && it.at < untilMs && atMs < it.until
    }
    storeFollowUp(context, drop, keep, FollowUp(atMs, untilMs, staked))
  }

  /**
   * Arm the staked follow-up for one position. It replaces only the earlier
   * entry for the same position, so two positions with close windows (two
   * wallets, or adjacent rounds) each keep their own ring. Mirrors
   * mergeKeyedFollowUp() in src/wake/followup.ts (tested there).
   */
  fun scheduleFollowUpFor(context: Context, key: String, atMs: Long, untilMs: Long) {
    val clean = cleanKey(key)
    if (clean.isEmpty()) return scheduleFollowUp(context, atMs, untilMs, true)
    val (drop, keep) = followUps(context).partition { it.key == clean }
    storeFollowUp(context, drop, keep, FollowUp(atMs, untilMs, true, clean))
  }

  private fun storeFollowUp(context: Context, drop: List<FollowUp>, keep: List<FollowUp>, entry: FollowUp) {
    val entries = keep + entry
    for (old in drop) cancelFollowUpIntent(context, old, entries)
    saveFollowUps(context, entries)
    if (entry.until > System.currentTimeMillis()) {
      arm(context, entry.at, KIND_FOLLOWUP, poolOf(entry.staked), maxOf(entry.at, System.currentTimeMillis() + 1_000L))
    }
  }

  /** Cancel follow-ups of one pool (null = all). */
  fun cancelFollowUps(context: Context, staked: Boolean? = null) {
    val (drop, keep) = followUps(context).partition { staked == null || it.staked == staked }
    for (entry in drop) cancelFollowUpIntent(context, entry, keep)
    saveFollowUps(context, keep)
  }

  /** Cancel the staked follow-up of one position only. */
  fun cancelFollowUpFor(context: Context, key: String) {
    val clean = cleanKey(key)
    if (clean.isEmpty()) return
    val (drop, keep) = followUps(context).partition { it.key == clean }
    for (entry in drop) cancelFollowUpIntent(context, entry, keep)
    saveFollowUps(context, keep)
  }

  /** The PendingIntent is identified by time and pool; keep it if another entry still uses it. */
  private fun cancelFollowUpIntent(context: Context, entry: FollowUp, remaining: List<FollowUp>) {
    if (remaining.any { it.at == entry.at && it.staked == entry.staked }) return
    cancelOne(context, entry.at, KIND_FOLLOWUP, poolOf(entry.staked))
  }

  /** Keys go into a comma and colon separated list. */
  private fun cleanKey(key: String) = key.filter { it.isLetterOrDigit() || it == '/' }.take(80)

  private fun rearmFollowUps(context: Context) {
    val now = System.currentTimeMillis()
    val live = followUps(context).filter { it.until > now }
    saveFollowUps(context, live)
    // Keep the stored time as the identity so fire() finds the entry and its real `until`.
    for (entry in live) arm(context, entry.at, KIND_FOLLOWUP, poolOf(entry.staked), maxOf(entry.at, now + 1_000L))
  }

  private fun poolOf(staked: Boolean) = if (staked) POOL_STAKED else POOL_PRACTICE

  private fun followUps(context: Context): List<FollowUp> {
    val raw = AlarmStore.prefs(context).getString(AlarmStore.KEY_FOLLOWUPS, null) ?: return emptyList()
    return raw.split(",").mapNotNull { part ->
      val bits = part.split(":")
      val at = bits.getOrNull(0)?.toLongOrNull() ?: return@mapNotNull null
      val until = bits.getOrNull(1)?.toLongOrNull() ?: return@mapNotNull null
      // Entries written before the staked flag existed were staked-only.
      FollowUp(at, until, bits.getOrNull(2) != "p", bits.getOrNull(3) ?: "")
    }
  }

  private fun saveFollowUps(context: Context, entries: List<FollowUp>) {
    AlarmStore.prefs(context).edit()
      .putString(
        AlarmStore.KEY_FOLLOWUPS,
        entries.joinToString(",") {
          val base = "${it.at}:${it.until}:${if (it.staked) "s" else "p"}"
          if (it.key.isEmpty()) base else "$base:${it.key}"
        },
      )
      .apply()
  }

  /** Position key of the staked follow-up ringing now ("" if none or unkeyed). */
  fun ringFollowUpKey(context: Context): String =
    if (ringKind(context) != KIND_FOLLOWUP) "" else
      AlarmStore.prefs(context).getString(AlarmStore.KEY_RING_FOLLOWUP_KEY, "") ?: ""

  fun ringKind(context: Context): String =
    AlarmStore.prefs(context).getString(AlarmStore.KEY_RING_KIND, KIND_WAKE) ?: KIND_WAKE

  fun subtitle(context: Context): String =
    when {
      ringKind(context) == KIND_FOLLOWUP -> "This reminder has expired"
      isClock(context) -> "Do your activity to stop the alarm"
      else -> "SKR challenge: do one activity and sign once"
    }

  /** True when the alarm ringing now is a free practice alarm. */
  fun isClock(context: Context) = ringPool(context) == POOL_PRACTICE

  fun ringPool(context: Context): String =
    AlarmStore.prefs(context).getString(AlarmStore.KEY_RING_POOL, POOL_STAKED) ?: POOL_STAKED

  /**
   * When the wake alarm ringing now fired, or 0. Lets the app run the wake
   * flow from the phone alone when the server is unreachable or never knew
   * about this alarm (the reliability test alarm).
   */
  fun ringAt(context: Context): Long {
    val at = AlarmStore.prefs(context).getLong(AlarmStore.KEY_RING_AT, 0L)
    if (at <= 0L || ringKind(context) != KIND_WAKE) return 0L
    return if (System.currentTimeMillis() - at > RING_AT_MAX_AGE_MS) 0L else at
  }

  /** True when the ring now is the reliability test alarm, not a real wake-up. */
  fun ringIsTest(context: Context) =
    ringAt(context) > 0L && AlarmStore.prefs(context).getBoolean(AlarmStore.KEY_RING_TEST, false)

  fun allowSnooze(context: Context) =
    AlarmStore.prefs(context).getBoolean(AlarmStore.KEY_SNOOZE, false)

  fun fire(context: Context, intent: Intent) {
    migrateLegacy(context)
    val alarmTsMs = intent.getLongExtra(EXTRA_AT, 0L)
    val kind = intent.getStringExtra(EXTRA_KIND) ?: KIND_WAKE
    val pool = intent.getStringExtra(EXTRA_POOL) ?: POOL_STAKED
    if (kind == KIND_FOLLOWUP) {
      val wantStaked = pool != POOL_PRACTICE
      // Every entry that shares this PendingIntent rings now, as one ring.
      val (due, rest) = followUps(context).partition { it.at == alarmTsMs && it.staked == wantStaked }
      saveFollowUps(context, rest)
      val entry = due.maxByOrNull { it.until }
      val until = entry?.until ?: (alarmTsMs + FOLLOW_UP_WINDOW_MS)
      if (until <= System.currentTimeMillis()) return
      RingLog.record(context, alarmTsMs, System.currentTimeMillis(), KIND_FOLLOWUP)
      AlarmStore.prefs(context).edit()
        .putString(AlarmStore.KEY_RING_KIND, KIND_FOLLOWUP)
        .putString(AlarmStore.KEY_RING_FOLLOWUP_KEY, entry?.key ?: "")
        .putString(AlarmStore.KEY_RING_POOL, if (entry?.staked == false) POOL_PRACTICE else pool)
        .putLong(AlarmStore.KEY_FOLLOWUP_UNTIL, until)
        .putBoolean(AlarmStore.KEY_FOLLOWUP_SOFT, true)
        .putLong(AlarmStore.KEY_RING_OPEN_UNTIL, until)
        .apply()
      AlarmRingService.start(context)
      return
    }
    val prefs = AlarmStore.prefs(context)
    val now = System.currentTimeMillis()
    // A free alarm that fires while the user is already in a wake mission
    // (walk / sums of another alarm, or its follow-up) is absorbed: the user
    // is demonstrably up, and stealing the screen would restart their ring.
    // A staked alarm is never absorbed. Mirrors freeRingAbsorbed() in
    // src/wake/followup.ts (tested there).
    val missionOpen = prefs.getBoolean(AlarmStore.KEY_CHALLENGE, false) &&
      prefs.getLong(AlarmStore.KEY_CHALLENGE_UNTIL, 0L) > now
    if (pool == POOL_PRACTICE && missionOpen) {
      val editor = prefs.edit().putLong(AlarmStore.KEY_LAST_ABSORBED_AT, if (alarmTsMs > 0) alarmTsMs else now)
      if (alarmTsMs > 0) {
        editor.putString(keyFor(pool), stored(context, pool).filter { it != alarmTsMs }.joinToString(","))
      }
      editor.apply()
      android.util.Log.i("WakePoolAlarm", "free alarm $alarmTsMs absorbed by the open wake mission")
      return
    }
    // A free alarm at the same time as a staked one must not turn the ring
    // into a practice ring: the user would stop it and lose the stake.
    val stakedPending = prefs.getLong(AlarmStore.KEY_STAKED_UNTIL, 0L) > now
    val ringPool = if (pool == POOL_PRACTICE && stakedPending) POOL_STAKED else pool
    // A new wake ring starts a fresh wake: clear any challenge left over from
    // an abandoned flow so its expiry can't end this ring (see armChallengeFallback).
    cancelIdle(context)
    val editor = prefs.edit()
      .putBoolean(AlarmStore.KEY_CHALLENGE, false)
      .remove(AlarmStore.KEY_CHALLENGE_UNTIL)
      .putString(AlarmStore.KEY_RING_KIND, KIND_WAKE)
      .putString(AlarmStore.KEY_RING_POOL, ringPool)
      .putLong(AlarmStore.KEY_RING_AT, if (alarmTsMs > 0) alarmTsMs else now)
      .putBoolean(AlarmStore.KEY_RING_TEST, pool == POOL_PRACTICE && alarmTsMs > 0 && alarmTsMs == prefs.getLong(AlarmStore.KEY_TEST_AT, 0L))
      .putLong(AlarmStore.KEY_RING_OPEN_UNTIL, wakeOpenUntil(if (alarmTsMs > 0) trigger(context, alarmTsMs, pool) else now))
    if (pool == POOL_STAKED) {
      editor.putLong(AlarmStore.KEY_STAKED_UNTIL, maxOf(trigger(context, alarmTsMs, pool), now) + WAKE_WINDOW_MS)
    }
    if (alarmTsMs > 0) {
      editor.putString(keyFor(pool), stored(context, pool).filter { it != alarmTsMs }.joinToString(","))
    }
    editor.apply()
    if (alarmTsMs > 0) RingLog.record(context, trigger(context, alarmTsMs, pool), now, KIND_WAKE)
    AlarmRingService.start(context)
  }

  /**
   * When a wake ring that started at [ringStartMs] (phone clock) stops being
   * answerable: the 10-minute check-in window. Mirrors wakeOpenUntilMs() in
   * src/wake/followup.ts (tested there).
   */
  private fun wakeOpenUntil(ringStartMs: Long) = ringStartMs + WAKE_WINDOW_MS

  /**
   * After a reboot, a low-battery shutdown or an app update the process that
   * was ringing is gone: the foreground service, the tone and the 30 s idle
   * re-ring alarm all die with it, and fire() already took the alarm off the
   * stored list, so reschedule() can't bring it back. Without this, turning
   * the phone off and on (or a Play Store update at 6 am) silenced the alarm
   * for good, an escape for a free alarm and a lost stake for an honest user
   * whose phone crashed. If the ring's answer window is still open, ring
   * again from the start; an expired leftover is cleaned up.
   * Mirrors ringToResume() in src/wake/followup.ts (tested there).
   */
  fun resumeOpenRing(context: Context, fromBoot: Boolean = false): Boolean {
    val prefs = AlarmStore.prefs(context)
    val until = prefs.getLong(AlarmStore.KEY_RING_OPEN_UNTIL, 0L)
    if (until <= 0L) return false
    if (until <= System.currentTimeMillis()) {
      endWake(context)
      return false
    }
    if (AlarmRingService.running) return true
    // Android 15 doesn't let a BOOT_COMPLETED receiver start a media
    // playback foreground service (the app would crash). An exact alarm a
    // second from now may start it, so resume from there (ACTION_RESUME).
    if (fromBoot && Build.VERSION.SDK_INT >= 35 && canScheduleExactAlarms(context)) {
      val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
      val resume = PendingIntent.getBroadcast(
        context,
        RESUME_CODE,
        Intent(context, AlarmReceiver::class.java).setAction(ACTION_RESUME),
        flags,
      )
      val show = PendingIntent.getActivity(context, 1, activityIntent(context), flags)
      (context.getSystemService(Context.ALARM_SERVICE) as AlarmManager)
        .setAlarmClock(AlarmManager.AlarmClockInfo(System.currentTimeMillis() + 1_000L, show), resume)
      return true
    }
    // The old wake screen is gone: the next "I'm awake" starts a fresh flow.
    cancelIdle(context)
    prefs.edit()
      .putBoolean(AlarmStore.KEY_CHALLENGE, false)
      .remove(AlarmStore.KEY_CHALLENGE_UNTIL)
      .apply()
    AlarmRingService.start(context)
    return true
  }

  fun startRinging(context: Context) {
    AlarmPlayer.startRinging(context)
  }

  fun stopTone(context: Context) {
    AlarmPlayer.stop(context)
    context.getSystemService(NotificationManager::class.java).cancel(AlarmRingService.NOTIF_ID)
  }

  fun stop(context: Context) {
    stopTone(context)
    AlarmRingService.stop(context)
  }

  fun silenceForWake(context: Context, untilMs: Long) {
    stop(context)
    AlarmStore.prefs(context).edit()
      .putBoolean(AlarmStore.KEY_CHALLENGE, true)
      .putLong(AlarmStore.KEY_CHALLENGE_UNTIL, untilMs)
      .apply()
    scheduleIdle(context)
  }

  /**
   * Called when the user taps "I'm awake" on the native screen. The tone
   * pauses, but if the wake flow does not show signs of life within the idle
   * window (JS slow to boot, user puts the phone down), it rings again.
   */
  fun armChallengeFallback(context: Context) {
    val prefs = AlarmStore.prefs(context)
    val now = System.currentTimeMillis()
    val until = if (ringKind(context) == KIND_FOLLOWUP) {
      prefs.getLong(AlarmStore.KEY_FOLLOWUP_UNTIL, now + FOLLOW_UP_WINDOW_MS)
    } else {
      now + 10 * 60_000L
    }
    // Read the flag directly: challengeActive() ends an expired wake, and an
    // expired one here is a leftover from an abandoned flow (app killed,
    // phone died). Ending it would wipe the ring that is open right now.
    val active = prefs.getBoolean(AlarmStore.KEY_CHALLENGE, false) &&
      prefs.getLong(AlarmStore.KEY_CHALLENGE_UNTIL, 0L).let { it <= 0L || it > now }
    if (!active) {
      prefs.edit()
        .putBoolean(AlarmStore.KEY_CHALLENGE, true)
        .putLong(AlarmStore.KEY_CHALLENGE_UNTIL, until)
        .apply()
    }
    scheduleIdle(context)
  }

  fun noteWakeActivity(context: Context) {
    if (!challengeActive(context)) return
    stopTone(context)
    scheduleIdle(context)
  }

  fun resumeChallengeRinging(context: Context) {
    if (!challengeActive(context)) return
    if (appForeground) startRinging(context)
    else AlarmRingService.start(context)
  }

  fun onIdle(context: Context) {
    resumeChallengeRinging(context)
  }

  fun endWake(context: Context) {
    AlarmStore.prefs(context).edit()
      .putBoolean(AlarmStore.KEY_CHALLENGE, false)
      .remove(AlarmStore.KEY_RING_OPEN_UNTIL)
      .remove(AlarmStore.KEY_STAKED_UNTIL)
      .remove(AlarmStore.KEY_CHALLENGE_UNTIL)
      .remove(AlarmStore.KEY_RING_AT)
      .remove(AlarmStore.KEY_RING_TEST)
      .remove(AlarmStore.KEY_RING_FOLLOWUP_KEY)
      .apply()
    cancelIdle(context)
    stop(context)
  }

  private fun challengeActive(context: Context): Boolean {
    val prefs = AlarmStore.prefs(context)
    if (!prefs.getBoolean(AlarmStore.KEY_CHALLENGE, false)) return false
    val until = prefs.getLong(AlarmStore.KEY_CHALLENGE_UNTIL, 0L)
    if (until > 0 && System.currentTimeMillis() > until) {
      endWake(context)
      return false
    }
    return true
  }

  private fun scheduleIdle(context: Context) {
    cancelIdle(context)
    val until = AlarmStore.prefs(context).getLong(AlarmStore.KEY_CHALLENGE_UNTIL, 0L)
    val delay = minOf(IDLE_MS, maxOf(1L, until - System.currentTimeMillis()))
    if (until > 0 && System.currentTimeMillis() >= until) {
      endWake(context)
      return
    }
    val alarmManager = context.getSystemService(AlarmManager::class.java)
    val at = System.currentTimeMillis() + delay
    if (Build.VERSION.SDK_INT >= 23) {
      alarmManager.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, idlePending(context))
    } else {
      alarmManager.setExact(AlarmManager.RTC_WAKEUP, at, idlePending(context))
    }
  }

  private fun cancelIdle(context: Context) {
    context.getSystemService(AlarmManager::class.java).cancel(idlePending(context))
  }

  private fun idlePending(context: Context) =
    PendingIntent.getBroadcast(
      context,
      IDLE_CODE,
      Intent(context, AlarmReceiver::class.java).setAction(ACTION_IDLE),
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )

  fun canScheduleExactAlarms(context: Context) = AlarmPermissions.canScheduleExactAlarms(context)

  fun openExactAlarmSettings(context: Context) = AlarmPermissions.openExactAlarmSettings(context)

  fun openFullScreenSettings(context: Context) = AlarmPermissions.openFullScreenSettings(context)

  fun ensureChannel(context: Context) {
    if (Build.VERSION.SDK_INT < 26) return
    val manager = context.getSystemService(NotificationManager::class.java)
    val channel = NotificationChannel(CHANNEL, "SnoozePool ringing", NotificationManager.IMPORTANCE_HIGH).apply {
      description = "On-screen alarm while it rings"
      setBypassDnd(true)
      lockscreenVisibility = Notification.VISIBILITY_PUBLIC
      setSound(null, null)
      enableVibration(false)
    }
    manager.createNotificationChannel(channel)
  }

  fun activityIntent(context: Context) = Intent(context, AlarmActivity::class.java)

  private fun stored(context: Context, pool: String): List<Long> {
    val raw = AlarmStore.prefs(context).getString(keyFor(pool), null) ?: return emptyList()
    return raw.split(",").mapNotNull { it.toLongOrNull() }.filter { it > 0 }
  }

  /**
   * `alarmTsMs` identifies the alarm (request code, extra, stored lists);
   * `triggerMs` is when it rings (phone clock). They differ when a staked
   * alarm is shifted by the cluster clock skew, or a missed alarm is rung
   * late after a reboot.
   */
  private fun arm(context: Context, alarmTsMs: Long, kind: String, pool: String, triggerMs: Long = alarmTsMs) {
    val alarmManager = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
    val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    val fire = PendingIntent.getBroadcast(
      context,
      requestCode(alarmTsMs, kind, pool),
      fireIntent(context, alarmTsMs, kind, pool),
      flags,
    )
    val show = PendingIntent.getActivity(context, 1, activityIntent(context), flags)
    alarmManager.setAlarmClock(AlarmManager.AlarmClockInfo(triggerMs, show), fire)
  }

  private fun cancelOne(context: Context, alarmTsMs: Long, kind: String, pool: String) {
    val alarmManager = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
    val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    alarmManager.cancel(
      PendingIntent.getBroadcast(
        context,
        requestCode(alarmTsMs, kind, pool),
        fireIntent(context, alarmTsMs, kind, pool),
        flags,
      ),
    )
  }

  private fun cancelLegacy(context: Context) {
    val alarmManager = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
    val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    val legacy = Intent(context, AlarmReceiver::class.java).setAction(ACTION_FIRE)
    alarmManager.cancel(PendingIntent.getBroadcast(context, 0, legacy, flags))
  }

  /**
   * Distinct request codes per (kind, pool) so a practice alarm and a staked
   * alarm at the same minute are two separate alarms, not one overwriting
   * the other. Staked wake keeps the old code so upgrades find old alarms.
   */
  private fun requestCode(alarmTsMs: Long, kind: String, pool: String): Int {
    val base = (alarmTsMs / 1000L).toInt()
    return when {
      kind == KIND_FOLLOWUP && pool == POOL_PRACTICE -> base xor 0x6000_0000
      kind == KIND_FOLLOWUP -> base xor 0x4000_0000
      pool == POOL_PRACTICE -> base xor 0x2000_0000
      else -> base
    }
  }

  private fun fireIntent(context: Context, alarmTsMs: Long, kind: String, pool: String) =
    Intent(context, AlarmReceiver::class.java)
      .setAction(ACTION_FIRE)
      .putExtra(EXTRA_AT, alarmTsMs)
      .putExtra(EXTRA_KIND, kind)
      .putExtra(EXTRA_POOL, pool)
}
