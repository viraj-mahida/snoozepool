package expo.modules.wakepoolalarm

import android.content.Context
import android.graphics.PixelFormat
import android.os.Build
import android.provider.Settings
import android.view.View
import android.view.WindowManager

object AlarmOverlay {
  private var view: View? = null

  fun show(context: Context) {
    if (!Settings.canDrawOverlays(context)) return
    // Never stack above the ring activity: it would take the first tap.
    if (AlarmActivity.isShowing()) return
    hide(context)
    val app = context.applicationContext
    val layout = AlarmChrome.build(
      app,
      subtitle = AlarmScheduler.subtitle(app),
      showSnooze = false,
      // One tap starts the wake flow, same as the activity's button. (It
      // used to relaunch AlarmActivity, which with CLEAR_TOP recreated it and
      // restarted the tone: the "first tap lost" bug.)
      onAwake = {
        hide(app)
        AlarmActivity.finishShowing()
        val followUp = AlarmScheduler.ringKind(app) == AlarmScheduler.KIND_FOLLOWUP
        AlarmActivity.openWakeFlow(app, if (followUp) "followup" else null)
      },
      onSnooze = {},
    )
    val type = if (Build.VERSION.SDK_INT >= 26) {
      WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
    } else {
      @Suppress("DEPRECATION")
      WindowManager.LayoutParams.TYPE_SYSTEM_ALERT
    }
    val params = WindowManager.LayoutParams(
      WindowManager.LayoutParams.MATCH_PARENT,
      WindowManager.LayoutParams.MATCH_PARENT,
      type,
      WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON or
        WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN or
        WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or
        WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON,
      PixelFormat.TRANSLUCENT,
    )
    try {
      app.getSystemService(WindowManager::class.java).addView(layout, params)
      view = layout
    } catch (_: Throwable) {
    }
  }

  fun hide(context: Context) {
    val current = view ?: return
    view = null
    try {
      context.applicationContext.getSystemService(WindowManager::class.java).removeView(current)
    } catch (_: Throwable) {
    }
  }
}
