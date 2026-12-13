package expo.modules.wakepoolalarm

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.media.MediaPlayer
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.os.VibrationEffect
import android.os.Vibrator

object AlarmPlayer {
  private val main = Handler(Looper.getMainLooper())
  private val lock = Any()
  private var player: MediaPlayer? = null
  private var preview: MediaPlayer? = null
  private var rampTick: Runnable? = null
  private var vibeTick: Runnable? = null
  private var previewStop: Runnable? = null
  private var savedAlarmVolume: Int? = null
  private var volumeGuard: Runnable? = null
  private var targetVolumeIndex: Int = -1
  private var focusRequest: AudioFocusRequest? = null
  private var audioManager: AudioManager? = null

  val alarmAttrs: AudioAttributes = AudioAttributes.Builder()
    .setUsage(AudioAttributes.USAGE_ALARM)
    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
    .build()

  fun configure(player: MediaPlayer) {
    player.setAudioAttributes(alarmAttrs)
    player.isLooping = true
  }

  fun startRinging(context: Context) {
    val app = context.applicationContext
    onMain { startRingingOnMain(app) }
  }

  fun playPreview(context: Context) {
    val app = context.applicationContext
    onMain { playPreviewOnMain(app) }
  }

  fun stopPreview() {
    onMain { synchronized(lock) { stopPreviewLocked() } }
  }

  fun stop(context: Context) {
    val app = context.applicationContext
    onMain { stopOnMain(app) }
  }

  private fun startRingingOnMain(app: Context) {
    synchronized(lock) {
      if (player?.isPlaying == true) return
      stopPreviewLocked()
      val settings = AlarmSound.read(app)
      val next = MediaPlayer()
      if (!AlarmSound.applySource(next, app, settings)) {
        // No playable sound at all (broken media stack): never ring silently.
        next.release()
        startVibrate(app)
        return
      }
      val prefs = AlarmStore.prefs(app)
      val followUp = AlarmScheduler.ringKind(app) == AlarmScheduler.KIND_FOLLOWUP &&
        prefs.getBoolean(AlarmStore.KEY_FOLLOWUP_SOFT, false)
      if (followUp) prefs.edit().putBoolean(AlarmStore.KEY_FOLLOWUP_SOFT, false).apply()
      pinAlarmVolume(app, settings.volume)
      requestFocus(app)
      // Follow-up checks start gentle (an awake person hears it, a sleeper
      // may not) and escalate to full volume after 45 s.
      val start = when {
        followUp -> 0.25f
        settings.gradual -> 0.02f
        else -> 1f
      }
      next.setVolume(start, start)
      next.start()
      player = next
      if (followUp) {
        val hold = Runnable { startRamp(next, 30, from = 0.25f) }
        rampTick = hold
        main.postDelayed(hold, 45_000L)
      } else if (settings.gradual) {
        startRamp(next, settings.rampSeconds)
      }
      startVolumeGuard(app)
      if (settings.vibrate) {
        val delay = if (settings.gradual) (settings.rampSeconds * 1000L) / 3 else 0L
        val tick = Runnable { startVibrate(app) }
        vibeTick = tick
        if (delay <= 0L) tick.run() else main.postDelayed(tick, delay)
      }
    }
  }

  private fun playPreviewOnMain(app: Context) {
    synchronized(lock) {
      if (player?.isPlaying == true) return
      stopPreviewLocked()
      val settings = AlarmSound.read(app)
      val next = MediaPlayer()
      if (!AlarmSound.applySource(next, app, settings)) {
        next.release()
        return
      }
      val volume = settings.volume.coerceIn(0.15f, 1f)
      next.setVolume(volume, volume)
      next.start()
      preview = next
      val stop = Runnable { stopPreview() }
      previewStop = stop
      main.postDelayed(stop, 4_000L)
    }
  }

  private fun stopOnMain(app: Context) {
    synchronized(lock) {
      cancelCallbacks()
      stopPreviewLocked()
      try {
        player?.stop()
      } catch (_: Throwable) {
      }
      try {
        player?.release()
      } catch (_: Throwable) {
      }
      player = null
      app.getSystemService(Vibrator::class.java)?.cancel()
      abandonFocus()
      restoreAlarmVolume(app)
    }
  }

  private fun onMain(block: () -> Unit) {
    if (Looper.myLooper() == Looper.getMainLooper()) block()
    else main.post(block)
  }

  /**
   * While ringing, put the alarm stream back to the chosen level every few
   * seconds, so holding volume-down (or a "silence" automation) cannot mute it.
   */
  private fun startVolumeGuard(context: Context) {
    volumeGuard?.let { main.removeCallbacks(it) }
    val manager = context.getSystemService(AudioManager::class.java) ?: return
    val tick = object : Runnable {
      override fun run() {
        synchronized(lock) {
          if (player == null || targetVolumeIndex < 0) return
          try {
            if (manager.getStreamVolume(AudioManager.STREAM_ALARM) < targetVolumeIndex) {
              manager.setStreamVolume(AudioManager.STREAM_ALARM, targetVolumeIndex, 0)
            }
          } catch (_: Throwable) {
          }
          volumeGuard = this
          main.postDelayed(this, 2_000L)
        }
      }
    }
    volumeGuard = tick
    main.postDelayed(tick, 2_000L)
  }

  private fun startRamp(target: MediaPlayer, rampSeconds: Int, from: Float = 0.02f) {
    val duration = rampSeconds.coerceAtLeast(1) * 1000L
    val started = SystemClock.uptimeMillis()
    val tick = object : Runnable {
      override fun run() {
        synchronized(lock) {
          val current = player ?: return
          if (current !== target) return
          val t = ((SystemClock.uptimeMillis() - started).toFloat() / duration).coerceIn(0f, 1f)
          val volume = from + (1f - from) * t
          try {
            current.setVolume(volume, volume)
          } catch (_: Throwable) {
          }
          if (t < 1f) {
            rampTick = this
            main.postDelayed(this, 200L)
          } else {
            rampTick = null
          }
        }
      }
    }
    rampTick = tick
    main.postDelayed(tick, 200L)
  }

  private fun startVibrate(context: Context) {
    val vibrator = context.getSystemService(Vibrator::class.java) ?: return
    if (Build.VERSION.SDK_INT >= 26) {
      vibrator.vibrate(VibrationEffect.createWaveform(longArrayOf(0, 500, 400), 0))
    } else {
      @Suppress("DEPRECATION")
      vibrator.vibrate(longArrayOf(0, 500, 400), 0)
    }
  }

  private fun pinAlarmVolume(context: Context, fraction: Float) {
    val manager = context.getSystemService(AudioManager::class.java) ?: return
    audioManager = manager
    val max = manager.getStreamMaxVolume(AudioManager.STREAM_ALARM)
    if (max <= 0) return
    if (savedAlarmVolume == null) {
      // A ring the process died in (reboot, app update) left the pinned level
      // behind; the user's own level is the one saved before that ring.
      val prefs = AlarmStore.prefs(context)
      val stored = prefs.getInt(AlarmStore.KEY_SAVED_ALARM_VOLUME, -1)
      savedAlarmVolume = if (stored >= 0) stored else manager.getStreamVolume(AudioManager.STREAM_ALARM)
      prefs.edit().putInt(AlarmStore.KEY_SAVED_ALARM_VOLUME, savedAlarmVolume!!).apply()
    }
    // Never below 60% of max while a stake is on the line; practice alarms
    // respect the chosen volume.
    val floor = if (AlarmScheduler.isClock(context)) 0.05f else 0.6f
    val target = (max * fraction.coerceAtLeast(floor)).toInt().coerceIn(1, max)
    targetVolumeIndex = target
    try {
      manager.setStreamVolume(AudioManager.STREAM_ALARM, target, 0)
    } catch (_: Throwable) {
    }
  }

  private fun restoreAlarmVolume(context: Context) {
    val manager = audioManager ?: context.getSystemService(AudioManager::class.java) ?: return
    val prefs = AlarmStore.prefs(context)
    val previous = savedAlarmVolume ?: prefs.getInt(AlarmStore.KEY_SAVED_ALARM_VOLUME, -1).takeIf { it >= 0 } ?: return
    try {
      manager.setStreamVolume(AudioManager.STREAM_ALARM, previous, 0)
    } catch (_: Throwable) {
    }
    savedAlarmVolume = null
    prefs.edit().remove(AlarmStore.KEY_SAVED_ALARM_VOLUME).apply()
  }

  /**
   * The process died mid-ring and nothing is ringing now: put the user's
   * alarm volume back (a pinned 100% would otherwise stick until the next
   * ring ended).
   */
  fun restoreLeftoverVolume(context: Context) {
    val app = context.applicationContext
    onMain { synchronized(lock) { if (player == null) restoreAlarmVolume(app) } }
  }

  private fun requestFocus(context: Context) {
    val manager = context.getSystemService(AudioManager::class.java) ?: return
    audioManager = manager
    if (Build.VERSION.SDK_INT >= 26) {
      val request = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
        .setAudioAttributes(alarmAttrs)
        .setOnAudioFocusChangeListener { }
        .build()
      focusRequest = request
      try {
        manager.requestAudioFocus(request)
      } catch (_: Throwable) {
      }
    } else {
      @Suppress("DEPRECATION")
      try {
        manager.requestAudioFocus(null, AudioManager.STREAM_ALARM, AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
      } catch (_: Throwable) {
      }
    }
  }

  private fun abandonFocus() {
    val manager = audioManager ?: return
    if (Build.VERSION.SDK_INT >= 26) {
      val request = focusRequest
      if (request != null) {
        try {
          manager.abandonAudioFocusRequest(request)
        } catch (_: Throwable) {
        }
      }
    } else {
      @Suppress("DEPRECATION")
      try {
        manager.abandonAudioFocus(null)
      } catch (_: Throwable) {
      }
    }
    focusRequest = null
  }

  private fun stopPreviewLocked() {
    previewStop?.let { main.removeCallbacks(it) }
    previewStop = null
    try {
      preview?.stop()
    } catch (_: Throwable) {
    }
    try {
      preview?.release()
    } catch (_: Throwable) {
    }
    preview = null
  }

  private fun cancelCallbacks() {
    volumeGuard?.let { main.removeCallbacks(it) }
    volumeGuard = null
    targetVolumeIndex = -1
    rampTick?.let { main.removeCallbacks(it) }
    vibeTick?.let { main.removeCallbacks(it) }
    rampTick = null
    vibeTick = null
  }
}
