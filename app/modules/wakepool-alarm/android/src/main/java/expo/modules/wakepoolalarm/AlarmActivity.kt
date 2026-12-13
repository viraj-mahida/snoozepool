package expo.modules.wakepoolalarm

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.view.KeyEvent

class AlarmActivity : Activity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    if (Build.VERSION.SDK_INT >= 27) {
      setShowWhenLocked(true)
      setTurnScreenOn(true)
    }
    AlarmScheduler.startRinging(this)

    val followUp = AlarmScheduler.ringKind(this) == AlarmScheduler.KIND_FOLLOWUP
    val clock = AlarmScheduler.isClock(this)
    val snooze = clock && !followUp && AlarmScheduler.allowSnooze(this)
    setContentView(
      AlarmChrome.build(
        this,
        subtitle = AlarmScheduler.subtitle(this),
        showSnooze = snooze,
        onAwake = { go(if (followUp) "followup" else null) },
        onSnooze = { go("snooze") },
      ),
    )
    AlarmChrome.styleWindow(window)
  }

  /** Back does nothing while ringing; the only way out is the wake flow. */
  @Deprecated("Deprecated in Java")
  override fun onBackPressed() {}

  /** Volume keys must not silence a ringing stake alarm. */
  override fun onKeyDown(keyCode: Int, event: KeyEvent?): Boolean {
    if (keyCode == KeyEvent.KEYCODE_VOLUME_DOWN || keyCode == KeyEvent.KEYCODE_VOLUME_UP ||
      keyCode == KeyEvent.KEYCODE_VOLUME_MUTE
    ) {
      return true
    }
    return super.onKeyDown(keyCode, event)
  }

  override fun onResume() {
    super.onResume()
    visible = this
    // The ring service also draws the overlay (fallback for when the system
    // blocks the activity launch, and to cover the Home button). While this
    // activity is in front the overlay is redundant, and because it sits
    // above every activity it swallowed the first "I'm awake" tap: the
    // overlay button relaunched this activity instead of starting the wake
    // flow, so users had to tap twice.
    AlarmOverlay.hide(this)
  }

  override fun onStop() {
    super.onStop()
    if (visible === this) visible = null
    // Left with Home / recents while still ringing: put the overlay back so
    // the alarm cannot be hidden behind the launcher.
    if (!leaving && !isFinishing && AlarmRingService.running) AlarmOverlay.show(this)
  }

  override fun onDestroy() {
    if (visible === this) visible = null
    super.onDestroy()
  }

  private var leaving = false

  private fun go(act: String?) {
    leaving = true
    openWakeFlow(this, act)
    finish()
  }

  companion object {
    @Volatile private var visible: AlarmActivity? = null

    fun isShowing() = visible != null

    /** Finish the ring activity if it is showing (the overlay answered instead). */
    fun finishShowing() {
      visible?.let {
        it.leaving = true
        it.finish()
      }
    }

    /**
     * "I'm awake" from either ring surface (this activity or the overlay).
     * Only the tone stops here; the foreground service and idle re-ring stay
     * armed until the JS wake flow calls silenceForWake/endWake.
     */
    fun openWakeFlow(context: Context, act: String?) {
      AlarmPlayer.stop(context)
      AlarmScheduler.armChallengeFallback(context)
      // The route carries which pool rang, so the app never treats a staked
      // alarm as a practice one (or the reverse) based on the last tab used.
      val pool = if (AlarmScheduler.isClock(context)) "mock" else "real"
      val uri = when (act) {
        null, "" -> Uri.parse("wakepool://ring?pool=$pool")
        "followup" -> Uri.parse("wakepool://ring?stage=followup&pool=$pool")
        else -> Uri.parse("wakepool://ring?act=$act&pool=$pool")
      }
      val launch = Intent(Intent.ACTION_VIEW, uri).apply {
        setPackage(context.packageName)
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
      }
      context.startActivity(launch)
    }
  }
}
