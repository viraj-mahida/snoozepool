package expo.modules.wakepoolalarm

import android.Manifest
import android.app.AlarmManager
import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import androidx.core.content.ContextCompat

object AlarmPermissions {
  fun status(context: Context): Map<String, Boolean> {
    return mapOf(
      "exactAlarms" to canScheduleExactAlarms(context),
      "notifications" to areNotificationsEnabled(context),
      "fullScreen" to canUseFullScreenIntent(context),
      "battery" to isIgnoringBatteryOptimizations(context),
      "overlay" to canDrawOverlays(context),
      "needsAutostartHint" to needsAutostartHint(),
      "dndBlocksAlarms" to dndBlocksAlarms(context),
    )
  }

  fun canScheduleExactAlarms(context: Context): Boolean {
    if (Build.VERSION.SDK_INT < 31) return true
    val alarmManager = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
    return alarmManager.canScheduleExactAlarms()
  }

  fun areNotificationsEnabled(context: Context): Boolean {
    val manager = context.getSystemService(NotificationManager::class.java)
    if (!manager.areNotificationsEnabled()) return false
    if (Build.VERSION.SDK_INT >= 33) {
      val granted = ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS)
      if (granted != PackageManager.PERMISSION_GRANTED) return false
    }
    return true
  }

  fun canUseFullScreenIntent(context: Context): Boolean {
    if (Build.VERSION.SDK_INT < 34) return true
    return context.getSystemService(NotificationManager::class.java).canUseFullScreenIntent()
  }

  fun isIgnoringBatteryOptimizations(context: Context): Boolean {
    val power = context.getSystemService(PowerManager::class.java)
    return power.isIgnoringBatteryOptimizations(context.packageName)
  }

  fun canDrawOverlays(context: Context): Boolean {
    return Settings.canDrawOverlays(context)
  }

  /**
   * Do Not Disturb set to "Total silence" mutes USAGE_ALARM streams, and no
   * app can override it. "Priority only" with the Alarms exception switched
   * off (API 28+) does the same. Reading the filter and policy needs no
   * permission. Mirrors dndBlocksAlarms() in src/wake/reliability.ts.
   */
  fun dndBlocksAlarms(context: Context): Boolean = try {
    val manager = context.getSystemService(NotificationManager::class.java)
    when (manager.currentInterruptionFilter) {
      NotificationManager.INTERRUPTION_FILTER_NONE -> true
      NotificationManager.INTERRUPTION_FILTER_PRIORITY ->
        Build.VERSION.SDK_INT >= 28 &&
          (manager.notificationPolicy.priorityCategories and NotificationManager.Policy.PRIORITY_CATEGORY_ALARMS) == 0
      else -> false
    }
  } catch (_: Throwable) {
    false
  }

  fun openDndSettings(context: Context) {
    try {
      start(context, Intent("android.settings.ZEN_MODE_SETTINGS"))
    } catch (_: Throwable) {
      start(context, Intent(Settings.ACTION_SOUND_SETTINGS))
    }
  }

  fun needsAutostartHint(): Boolean {
    val maker = Build.MANUFACTURER.lowercase()
    return listOf("xiaomi", "redmi", "poco", "oppo", "realme", "vivo", "iqoo", "huawei", "honor", "oneplus", "meizu", "asus", "transsion", "tecno", "infinix")
      .any { maker.contains(it) }
  }

  fun openExactAlarmSettings(context: Context) {
    if (Build.VERSION.SDK_INT < 31) return
    start(context, Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM).setData(packageUri(context)))
  }

  fun openFullScreenSettings(context: Context) {
    if (Build.VERSION.SDK_INT < 34) return
    start(context, Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT).setData(packageUri(context)))
  }

  fun requestIgnoreBatteryOptimizations(context: Context) {
    val direct = Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS).setData(packageUri(context))
    if (direct.resolveActivity(context.packageManager) != null) {
      start(context, direct)
      return
    }
    start(context, Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))
  }

  fun openOverlaySettings(context: Context) {
    start(context, Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION).setData(packageUri(context)))
  }

  fun openNotificationSettings(context: Context) {
    val intent = if (Build.VERSION.SDK_INT >= 26) {
      Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
        .putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
    } else {
      Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).setData(packageUri(context))
    }
    start(context, intent)
  }

  fun openAutostartSettings(context: Context) {
    val candidates = listOf(
      Intent().setClassName("com.miui.securitycenter", "com.miui.permcenter.autostart.AutoStartManagementActivity"),
      Intent().setClassName("com.miui.securitycenter", "com.miui.powercenter.PowerSettings"),
      Intent().setClassName("com.coloros.safecenter", "com.coloros.safecenter.startupapp.StartupAppListActivity"),
      Intent().setClassName("com.coloros.safecenter", "com.coloros.privacypermissionsentry.PermissionTopActivity"),
      Intent().setClassName("com.oppo.safe", "com.oppo.safe.permission.startup.StartupAppListActivity"),
      Intent().setClassName("com.iqoo.secure", "com.iqoo.secure.ui.phoneoptimize.AddWhiteListActivity"),
      Intent().setClassName("com.vivo.permissionmanager", "com.vivo.permissionmanager.activity.BgStartUpManagerActivity"),
      Intent().setClassName("com.huawei.systemmanager", "com.huawei.systemmanager.startupmgr.ui.StartupNormalAppListActivity"),
      Intent().setClassName("com.huawei.systemmanager", "com.huawei.systemmanager.appcontrol.activity.StartupAppControlActivity"),
      Intent().setClassName("com.oneplus.security", "com.oneplus.security.chainlaunch.view.ChainLaunchAppListActivity"),
      Intent().setClassName("com.samsung.android.lool", "com.samsung.android.sm.ui.battery.BatteryActivity"),
      Intent().setClassName("com.samsung.android.sm", "com.samsung.android.sm.ui.battery.BatteryActivity"),
      Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).setData(packageUri(context)),
    )
    for (intent in candidates) {
      if (intent.resolveActivity(context.packageManager) != null) {
        start(context, intent)
        return
      }
    }
  }

  fun openAppSettings(context: Context) {
    start(context, Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).setData(packageUri(context)))
  }

  private fun packageUri(context: Context) = Uri.parse("package:${context.packageName}")

  private fun start(context: Context, intent: Intent) {
    intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    context.startActivity(intent)
  }
}
