package expo.modules.wakepoolalarm

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.os.Build
import android.view.WindowManager
import androidx.core.app.ActivityCompat
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class WakePoolAlarmModule : Module() {
  private var pickPromise: Promise? = null
  private var motion: MotionMeter? = null
  private var light: LightMeter? = null

  override fun definition() = ModuleDefinition {
    Name("WakePoolAlarm")

    Events("onMotion")

    OnCreate {
      val context = appContext.reactContext ?: return@OnCreate
      AlarmScheduler.ensureChannel(context)
      AlarmResyncWorker.enqueue(context)
    }

    OnActivityEntersForeground {
      AlarmScheduler.appForeground = true
    }

    OnActivityEntersBackground {
      AlarmScheduler.appForeground = false
    }

    OnDestroy {
      motion?.stop()
      motion = null
      light?.stop()
      light = null
      pickPromise?.reject("CANCELLED", "Module destroyed", null)
      pickPromise = null
    }

    AsyncFunction("schedule") { alarmTsMs: Double, title: String ->
      val context = appContext.reactContext ?: throw Exception("No Android context")
      AlarmScheduler.schedule(context, alarmTsMs.toLong(), title)
    }

    AsyncFunction("replace") { alarmTsMs: List<Double>, title: String, clock: Boolean, snooze: Boolean ->
      val context = appContext.reactContext ?: throw Exception("No Android context")
      AlarmScheduler.replace(context, alarmTsMs.map { it.toLong() }, title, clock, snooze)
    }

    AsyncFunction("setStakedSkew") { skewMs: Double ->
      val context = appContext.reactContext ?: throw Exception("No Android context")
      AlarmScheduler.setStakedSkew(context, skewMs.toLong())
    }

    AsyncFunction("scheduleTest") { delayMs: Double ->
      val context = appContext.reactContext ?: throw Exception("No Android context")
      AlarmScheduler.scheduleTest(context, delayMs.toLong())
    }

    AsyncFunction("cancel") {
      val context = appContext.reactContext ?: return@AsyncFunction null
      AlarmScheduler.cancel(context)
      null
    }

    Function("dismiss") {
      val context = appContext.reactContext ?: return@Function null
      AlarmScheduler.stop(context)
      null
    }

    Function("silenceForWake") { untilMs: Double ->
      val context = appContext.reactContext ?: return@Function null
      AlarmScheduler.silenceForWake(context, untilMs.toLong())
      null
    }

    Function("noteWakeActivity") {
      val context = appContext.reactContext ?: return@Function null
      AlarmScheduler.noteWakeActivity(context)
      null
    }

    Function("resumeRinging") {
      val context = appContext.reactContext ?: return@Function null
      AlarmScheduler.resumeChallengeRinging(context)
      null
    }

    Function("endWake") {
      val context = appContext.reactContext ?: return@Function null
      AlarmScheduler.endWake(context)
      null
    }

    Function("scheduleFollowUp") { atMs: Double, untilMs: Double, staked: Boolean ->
      val context = appContext.reactContext ?: return@Function null
      AlarmScheduler.scheduleFollowUp(context, atMs.toLong(), untilMs.toLong(), staked)
      null
    }

    Function("cancelFollowUps") { staked: Boolean ->
      val context = appContext.reactContext ?: return@Function null
      AlarmScheduler.cancelFollowUps(context, staked)
      null
    }

    Function("scheduleFollowUpFor") { key: String, atMs: Double, untilMs: Double ->
      val context = appContext.reactContext ?: return@Function null
      AlarmScheduler.scheduleFollowUpFor(context, key, atMs.toLong(), untilMs.toLong())
      null
    }

    Function("cancelFollowUpFor") { key: String ->
      val context = appContext.reactContext ?: return@Function null
      AlarmScheduler.cancelFollowUpFor(context, key)
      null
    }

    Function("ringFollowUpKey") {
      val context = appContext.reactContext ?: return@Function ""
      AlarmScheduler.ringFollowUpKey(context)
    }

    Function("ringPool") {
      val context = appContext.reactContext ?: return@Function "staked"
      AlarmScheduler.ringPool(context)
    }

    Function("ringKind") {
      val context = appContext.reactContext ?: return@Function "wake"
      AlarmScheduler.ringKind(context)
    }

    Function("startMotion") {
      val context = appContext.reactContext ?: return@Function false
      motion?.stop()
      val meter = MotionMeter(context) { snapshot -> sendEvent("onMotion", snapshot) }
      motion = meter
      meter.start()
    }

    Function("stopMotion") {
      val snapshot = motion?.snapshot() ?: emptyMap<String, Any>()
      motion?.stop()
      motion = null
      snapshot
    }

    Function("motionAvailable") {
      val context = appContext.reactContext ?: return@Function false
      MotionMeter(context) {}.available
    }

    Function("lightAvailable") {
      val context = appContext.reactContext ?: return@Function false
      LightMeter(context).available
    }

    Function("startLight") {
      val context = appContext.reactContext ?: return@Function false
      light?.stop()
      val meter = LightMeter(context)
      light = meter
      meter.start()
    }

    Function("getLight") {
      light?.snapshot() ?: emptyMap<String, Any>()
    }

    Function("stopLight") {
      light?.stop()
      light = null
    }

    Function("ringAt") {
      val context = appContext.reactContext ?: return@Function 0.0
      AlarmScheduler.ringAt(context).toDouble()
    }

    Function("ringIsTest") {
      val context = appContext.reactContext ?: return@Function false
      AlarmScheduler.ringIsTest(context)
    }

    Function("followUpUntil") {
      val context = appContext.reactContext ?: return@Function 0.0
      AlarmStore.prefs(context).getLong(AlarmStore.KEY_FOLLOWUP_UNTIL, 0L).toDouble()
    }

    Function("getMotion") {
      motion?.snapshot() ?: emptyMap<String, Any>()
    }

    Function("getIntegrity") {
      val context = appContext.reactContext ?: return@Function emptyMap<String, Any>()
      Integrity.report(context)
    }

    AsyncFunction("photoFingerprint") { uri: String, deleteAfter: Boolean ->
      try {
        PhotoPrint.fingerprint(uri)
      } finally {
        val context = appContext.reactContext
        if (deleteAfter && context != null) PhotoPrint.deleteTemp(context, uri)
      }
    }

    AsyncFunction("keepPhoto") { uri: String ->
      val context = appContext.reactContext ?: throw Exception("No Android context")
      PhotoPrint.keep(context, uri)
    }

    Function("getRingLog") {
      val context = appContext.reactContext ?: return@Function emptyMap<String, Any>()
      RingLog.read(context)
    }

    Function("ackRingLog") { atMs: Double ->
      val context = appContext.reactContext ?: return@Function null
      RingLog.ack(context, atMs.toLong())
      null
    }

    Function("discardPhoto") { uri: String? ->
      val context = appContext.reactContext ?: return@Function null
      PhotoPrint.discard(context, uri)
      null
    }

    Function("setKeepAwake") { on: Boolean ->
      val activity = appContext.currentActivity ?: return@Function null
      activity.runOnUiThread {
        val window = activity.window ?: return@runOnUiThread
        if (on) window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        else window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
      }
      null
    }

    Function("canScheduleExactAlarms") {
      val context = appContext.reactContext ?: return@Function false
      AlarmPermissions.canScheduleExactAlarms(context)
    }

    Function("getPermissionStatus") {
      val context = appContext.reactContext ?: return@Function emptyMap<String, Boolean>()
      AlarmPermissions.status(context)
    }

    Function("getSoundSettings") {
      val context = appContext.reactContext ?: return@Function emptyMap<String, Any?>()
      AlarmSound.settingsMap(context)
    }

    Function("bundledSounds") {
      AlarmSound.bundledMaps()
    }

    AsyncFunction("setSoundSettings") { options: Map<String, Any> ->
      val context = appContext.reactContext ?: throw Exception("No Android context")
      AlarmSound.patch(context, options)
      AlarmSound.settingsMap(context)
    }

    AsyncFunction("setBundledSound") { id: String ->
      val context = appContext.reactContext ?: throw Exception("No Android context")
      AlarmSound.setBundled(context, id)
      AlarmSound.settingsMap(context)
    }

    AsyncFunction("pickCustomSound") { promise: Promise ->
      val activity = appContext.currentActivity
      if (activity == null) {
        promise.reject("NO_ACTIVITY", "No Android activity", null)
        return@AsyncFunction
      }
      pickPromise?.reject("CANCELLED", "Replaced by a new picker", null)
      pickPromise = promise
      val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
        addCategory(Intent.CATEGORY_OPENABLE)
        type = "audio/*"
        putExtra(
          Intent.EXTRA_MIME_TYPES,
          arrayOf("audio/*", "audio/mpeg", "audio/mp4", "audio/wav", "audio/x-wav", "audio/ogg", "audio/aac"),
        )
        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
      }
      try {
        activity.startActivityForResult(intent, REQ_PICK)
      } catch (error: Throwable) {
        pickPromise = null
        promise.reject("PICK_FAILED", error.message, error)
      }
    }

    Function("playPreview") {
      val context = appContext.reactContext ?: return@Function null
      AlarmPlayer.playPreview(context)
      null
    }

    Function("stopPreview") {
      AlarmPlayer.stopPreview()
    }

    Function("openExactAlarmSettings") {
      val context = appContext.reactContext ?: return@Function null
      AlarmPermissions.openExactAlarmSettings(context)
      null
    }

    Function("openFullScreenSettings") {
      val context = appContext.reactContext ?: return@Function null
      AlarmPermissions.openFullScreenSettings(context)
      null
    }

    Function("requestIgnoreBatteryOptimizations") {
      val context = appContext.reactContext ?: return@Function null
      AlarmPermissions.requestIgnoreBatteryOptimizations(context)
      null
    }

    Function("openOverlaySettings") {
      val context = appContext.reactContext ?: return@Function null
      AlarmPermissions.openOverlaySettings(context)
      null
    }

    Function("openNotificationSettings") {
      val context = appContext.reactContext ?: return@Function null
      AlarmPermissions.openNotificationSettings(context)
      null
    }

    Function("openDndSettings") {
      val context = appContext.reactContext ?: return@Function null
      AlarmPermissions.openDndSettings(context)
      null
    }

    Function("openAutostartSettings") {
      val context = appContext.reactContext ?: return@Function null
      AlarmPermissions.openAutostartSettings(context)
      null
    }

    Function("openAccessibilitySettings") {
      val context = appContext.reactContext ?: return@Function null
      try {
        context.startActivity(
          Intent(android.provider.Settings.ACTION_ACCESSIBILITY_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
        )
      } catch (_: Throwable) {
        AlarmPermissions.openAppSettings(context)
      }
      null
    }

    Function("openAppSettings") {
      val context = appContext.reactContext ?: return@Function null
      AlarmPermissions.openAppSettings(context)
      null
    }

    Function("requestNotifications") {
      if (Build.VERSION.SDK_INT < 33) return@Function true
      val activity = appContext.currentActivity ?: return@Function false
      ActivityCompat.requestPermissions(activity, arrayOf(Manifest.permission.POST_NOTIFICATIONS), 7041)
      true
    }

    OnActivityResult { activity, payload ->
      if (payload.requestCode != REQ_PICK) return@OnActivityResult
      val promise = pickPromise ?: return@OnActivityResult
      pickPromise = null
      val uri = payload.data?.data
      if (payload.resultCode != Activity.RESULT_OK || uri == null) {
        promise.reject("CANCELLED", "No sound selected", null)
        return@OnActivityResult
      }
      Thread {
        try {
          AlarmSound.importCustom(activity, uri)
          val settings = AlarmSound.settingsMap(activity)
          activity.runOnUiThread { promise.resolve(settings) }
        } catch (error: Throwable) {
          activity.runOnUiThread {
            promise.reject("IMPORT_FAILED", error.message, error)
          }
        }
      }.start()
    }
  }

  companion object {
    private const val REQ_PICK = 7042
  }
}
