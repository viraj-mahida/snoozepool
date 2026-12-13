package expo.modules.wakepoolalarm

import android.content.Context
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.os.SystemClock
import kotlin.math.sqrt

/**
 * Accelerometer-only step counter for the "get out of bed" mission.
 *
 * Why not TYPE_STEP_COUNTER: it needs the ACTIVITY_RECOGNITION runtime
 * permission and batches with seconds of latency on many phones. Raw
 * accelerometer needs no permission and reacts instantly.
 *
 * Detection: gravity is removed with a slow low-pass filter, the remaining
 * magnitude is smoothed, and a step is a peak above a threshold followed by a
 * trough, at a human cadence (0.28–2.0 s apart). Steps only count while the
 * cadence is regular: a burst of shaking (peaks < 280 ms apart) is tallied as
 * `shakes` and does not add steps, which makes "shake the phone in bed" much
 * less effective than walking. It is a heuristic, not proof: a determined
 * user can still swing the phone rhythmically. See docs/ANTI_CHEAT.md.
 */
class MotionMeter(private val context: Context, private val onUpdate: (Map<String, Any>) -> Unit) :
  SensorEventListener {
  private val sensors = context.getSystemService(SensorManager::class.java)
  private var gravity = FloatArray(3)
  private var smooth = 0f
  private var armed = false
  private var lastPeakAt = 0L
  private var lastEmitAt = 0L
  private var startedAt = 0L
  private var hasGravity = false

  var steps = 0
    private set
  var shakes = 0
    private set
  private var regular = 0
  private var energy = 0.0
  private var samples = 0L
  private var maxMagnitude = 0f
  private val intervals = ArrayList<Long>()

  val available: Boolean
    get() = sensors?.getDefaultSensor(Sensor.TYPE_ACCELEROMETER) != null

  fun start(): Boolean {
    val accel = sensors?.getDefaultSensor(Sensor.TYPE_ACCELEROMETER) ?: return false
    reset()
    startedAt = SystemClock.elapsedRealtime()
    return sensors.registerListener(this, accel, SensorManager.SENSOR_DELAY_GAME)
  }

  fun stop() {
    try {
      sensors?.unregisterListener(this)
    } catch (_: Throwable) {
    }
  }

  fun reset() {
    gravity = FloatArray(3)
    hasGravity = false
    smooth = 0f
    armed = false
    lastPeakAt = 0L
    steps = 0
    shakes = 0
    regular = 0
    energy = 0.0
    samples = 0
    maxMagnitude = 0f
    intervals.clear()
  }

  fun snapshot(): Map<String, Any> {
    val sorted = intervals.sorted()
    val median = if (sorted.isEmpty()) 0L else sorted[sorted.size / 2]
    return mapOf(
      "steps" to steps,
      "shakes" to shakes,
      "medianStepMs" to median.toDouble(),
      "energy" to (if (samples == 0L) 0.0 else energy / samples),
      "peak" to maxMagnitude.toDouble(),
      "elapsedMs" to (if (startedAt == 0L) 0.0 else (SystemClock.elapsedRealtime() - startedAt).toDouble()),
      "available" to available,
    )
  }

  override fun onSensorChanged(event: SensorEvent) {
    if (event.sensor.type != Sensor.TYPE_ACCELEROMETER) return
    val alpha = 0.9f
    if (!hasGravity) {
      gravity[0] = event.values[0]
      gravity[1] = event.values[1]
      gravity[2] = event.values[2]
      hasGravity = true
      return
    }
    for (i in 0..2) gravity[i] = alpha * gravity[i] + (1 - alpha) * event.values[i]
    val x = event.values[0] - gravity[0]
    val y = event.values[1] - gravity[1]
    val z = event.values[2] - gravity[2]
    val magnitude = sqrt(x * x + y * y + z * z)
    smooth = 0.7f * smooth + 0.3f * magnitude
    samples += 1
    energy += magnitude.toDouble()
    if (magnitude > maxMagnitude) maxMagnitude = magnitude

    val now = SystemClock.elapsedRealtime()
    if (!armed && smooth > PEAK) {
      armed = true
      val gap = if (lastPeakAt == 0L) Long.MAX_VALUE else now - lastPeakAt
      lastPeakAt = now
      when {
        gap < MIN_STEP_MS -> {
          shakes += 1
          regular = 0
        }
        gap <= MAX_STEP_MS -> {
          regular += 1
          intervals.add(gap)
          if (intervals.size > 64) intervals.removeAt(0)
          // The first two peaks of a walk only establish the rhythm.
          if (regular >= 2) steps += if (regular == 2) 2 else 1
        }
        else -> regular = 0
      }
    } else if (armed && smooth < TROUGH) {
      armed = false
    }
    if (now - lastEmitAt > 250) {
      lastEmitAt = now
      onUpdate(snapshot())
    }
  }

  override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) {}

  companion object {
    private const val PEAK = 1.6f
    private const val TROUGH = 0.7f
    private const val MIN_STEP_MS = 280L
    private const val MAX_STEP_MS = 2_000L
  }
}
