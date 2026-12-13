package expo.modules.wakepoolalarm

import android.accessibilityservice.AccessibilityServiceInfo
import android.content.Context
import android.os.Build
import android.os.SystemClock
import android.provider.Settings
import android.view.accessibility.AccessibilityManager

/**
 * Device signals that matter when a stake rides on a tap:
 *
 * - Accessibility services that can perform gestures can tap through a wake
 *   mission for you (auto-clickers, macro apps, "Alarmy killer" helpers).
 *   Seed Vault still needs a physical confirmation to sign, but the app blocks
 *   check-in while such a service is on so the missions mean something.
 * - USB/wireless debugging allows `adb shell input` taps. Reported, not blocked.
 * - Automatic time off means the wall clock may be wrong. The program uses the
 *   Solana clock, so this only affects when the phone rings; the app compares
 *   the device clock to the chain and warns.
 */
object Integrity {
  fun report(context: Context): Map<String, Any> {
    val gestureServices = gestureServices(context)
    return mapOf(
      "gestureServices" to gestureServices,
      "adbEnabled" to (globalInt(context, Settings.Global.ADB_ENABLED) == 1),
      "developerOptions" to (globalInt(context, Settings.Global.DEVELOPMENT_SETTINGS_ENABLED) == 1),
      "autoTime" to (globalInt(context, Settings.Global.AUTO_TIME, 1) == 1),
      "autoTimeZone" to (globalInt(context, Settings.Global.AUTO_TIME_ZONE, 1) == 1),
      "emulator" to looksLikeEmulator(),
      "bootWallMs" to (System.currentTimeMillis() - SystemClock.elapsedRealtime()).toDouble(),
      "elapsedMs" to SystemClock.elapsedRealtime().toDouble(),
      "sdk" to Build.VERSION.SDK_INT,
      "model" to "${Build.MANUFACTURER} ${Build.MODEL}",
    )
  }

  /** Enabled third-party accessibility services that can dispatch gestures. */
  fun gestureServices(context: Context): List<String> {
    val manager = context.getSystemService(AccessibilityManager::class.java) ?: return emptyList()
    val enabled = try {
      manager.getEnabledAccessibilityServiceList(AccessibilityServiceInfo.FEEDBACK_ALL_MASK)
    } catch (_: Throwable) {
      return emptyList()
    }
    val out = ArrayList<String>()
    for (info in enabled) {
      val canGesture = Build.VERSION.SDK_INT >= 24 &&
        (info.capabilities and AccessibilityServiceInfo.CAPABILITY_CAN_PERFORM_GESTURES) != 0
      if (!canGesture) continue
      val pkg = info.resolveInfo?.serviceInfo?.packageName ?: continue
      if (pkg == context.packageName) continue
      val label = try {
        info.resolveInfo.loadLabel(context.packageManager)?.toString()
      } catch (_: Throwable) {
        null
      }
      out.add(if (label.isNullOrBlank()) pkg else "$label ($pkg)")
    }
    return out
  }

  private fun globalInt(context: Context, key: String, default: Int = 0): Int =
    try {
      Settings.Global.getInt(context.contentResolver, key, default)
    } catch (_: Throwable) {
      default
    }

  private fun looksLikeEmulator(): Boolean {
    val fp = Build.FINGERPRINT ?: ""
    val model = Build.MODEL ?: ""
    val product = Build.PRODUCT ?: ""
    return fp.startsWith("generic") || fp.contains("emulator") || model.contains("Emulator") ||
      model.contains("Android SDK built for") || product.contains("sdk_gphone") ||
      Build.HARDWARE.contains("ranchu") || Build.HARDWARE.contains("goldfish")
  }
}
