package expo.modules.wakepoolalarm

import android.content.Context
import android.content.SharedPreferences

object AlarmStore {
  private const val PREFS = "wakepool_alarm"
  const val KEY_AT = "alarmTs"
  /** Legacy single list (pre two-set). Migrated on first read. */
  const val KEY_ALARMS = "alarms"
  /** Practice (free alarm clock) times, comma list of epoch ms. */
  const val KEY_ALARMS_PRACTICE = "alarmsPractice"
  /** Staked (SKR on the line) times, comma list of epoch ms. */
  const val KEY_ALARMS_STAKED = "alarmsStaked"
  /** Pool of the alarm ringing now: "practice" or "staked". */
  const val KEY_RING_POOL = "ringPool"
  /** While a staked wake is unfinished (epoch ms), a free alarm can't take over the ring. */
  const val KEY_STAKED_UNTIL = "stakedRingUntil"
  /** Phone minus cluster clock (ms) applied to staked wake rings. */
  const val KEY_STAKED_SKEW = "stakedSkewMs"
  /**
   * Phone wall clock minus elapsedRealtime (ms) and the boot count when
   * KEY_STAKED_SKEW was measured: if the phone clock is changed later (the
   * user fixes it, auto time kicks in), the skew moves by the same amount.
   */
  const val KEY_STAKED_SKEW_BASE = "stakedSkewBaseMs"
  const val KEY_STAKED_SKEW_BOOT = "stakedSkewBoot"
  /** When the wake alarm ringing now fired (ms), until the wake flow ends. */
  const val KEY_RING_AT = "ringAt"
  /** Trigger time of the pending reliability test alarm, and whether the ring now is one. */
  const val KEY_TEST_AT = "testAt"
  const val KEY_RING_TEST = "ringTest"
  const val KEY_TITLE = "title"
  const val KEY_CLOCK = "clock"
  const val KEY_SNOOZE = "snooze"
  const val KEY_CHALLENGE = "challenge"
  const val KEY_CHALLENGE_UNTIL = "challengeUntil"
  /** Last free alarm that fired during an open wake mission and was absorbed. */
  const val KEY_LAST_ABSORBED_AT = "lastAbsorbedAt"
  const val KEY_SOUND_KIND = "soundKind"
  const val KEY_SOUND_ID = "soundId"
  const val KEY_CUSTOM_PATH = "customPath"
  const val KEY_CUSTOM_LABEL = "customLabel"
  const val KEY_VIBRATE = "vibrate"
  const val KEY_GRADUAL = "gradual"
  const val KEY_RAMP_SECONDS = "rampSeconds"
  const val KEY_VOLUME = "volume"
  /** "wake" for the main alarm, "followup" for the still-awake check. */
  const val KEY_RING_KIND = "ringKind"
  /** Comma list of "atMs:untilMs" follow-up checks to (re)arm. */
  const val KEY_FOLLOWUPS = "followUps"
  const val KEY_FOLLOWUP_UNTIL = "followUpUntil"
  /** Key ("owner/round") of the staked follow-up ringing now, or absent. */
  const val KEY_RING_FOLLOWUP_KEY = "ringFollowUpKey"
  /** Set when a follow-up fires; the first ring starts soft, re-rings don't. */
  const val KEY_FOLLOWUP_SOFT = "followUpSoft"
  /**
   * Epoch ms until which the ring that fired last is still open (its answer
   * window). Set by fire(), cleared by endWake(). Survives a reboot or an app
   * update, so a ring the process died in is resumed instead of lost.
   */
  const val KEY_RING_OPEN_UNTIL = "ringOpenUntil"
  /** The user's alarm-stream volume before a ring pinned it, until restored. */
  const val KEY_SAVED_ALARM_VOLUME = "savedAlarmVolume"
  /** Last rings as "due:fired:kind:afterBoot" (see RingLog.kt). */
  const val KEY_RING_LOG = "ringLog"
  /** Epoch ms the user last acted on a late-ring warning; older rings are ignored. */
  const val KEY_RING_LOG_ACK = "ringLogAck"

  fun prefs(context: Context): SharedPreferences {
    val device = context.createDeviceProtectedStorageContext()
    migrate(context, device)
    return device.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
  }

  private fun migrate(context: Context, device: Context) {
    // During LOCKED_BOOT_COMPLETED credential storage can't be read yet;
    // reading it throws. Migrate on a later call, once the user unlocks.
    if (context.isDeviceProtectedStorage ||
      !context.getSystemService(android.os.UserManager::class.java).isUserUnlocked
    ) return
    val credential = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    val source = credential.all
    if (source.isEmpty()) return
    val dest = device.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    if (dest.getString(KEY_ALARMS, null) != null || dest.getString(KEY_ALARMS_STAKED, null) != null ||
      dest.getString(KEY_ALARMS_PRACTICE, null) != null || dest.getLong(KEY_AT, 0L) > 0L
    ) {
      credential.edit().clear().apply()
      return
    }
    val editor = dest.edit()
    for ((key, value) in source) {
      when (value) {
        is String -> editor.putString(key, value)
        is Boolean -> editor.putBoolean(key, value)
        is Long -> editor.putLong(key, value)
        is Int -> editor.putInt(key, value)
        is Float -> editor.putFloat(key, value)
      }
    }
    editor.apply()
    credential.edit().clear().apply()
  }
}
