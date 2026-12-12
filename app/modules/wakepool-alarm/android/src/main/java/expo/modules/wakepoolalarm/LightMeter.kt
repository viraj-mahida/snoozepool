package expo.modules.wakepoolalarm

import android.content.Context
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.os.SystemClock

/**
 * Ambient light sensor for the "Lights on" mission. TYPE_LIGHT needs no
 * permission and reports lux on change. JS polls [snapshot]; the rules for
 * what counts as "the light came on" are pure TypeScript (src/wake/light.ts).
 */
class LightMeter(context: Context) : SensorEventListener {
  private val sensors = context.getSystemService(SensorManager::class.java)
  private var lux = -1f
  private var samples = 0L
  private var changedAt = 0L

  val available: Boolean
    get() = sensors?.getDefaultSensor(Sensor.TYPE_LIGHT) != null

  fun start(): Boolean {
    val light = sensors?.getDefaultSensor(Sensor.TYPE_LIGHT) ?: return false
    lux = -1f
    samples = 0
    changedAt = 0
    return sensors.registerListener(this, light, SensorManager.SENSOR_DELAY_UI)
  }

  fun stop() {
    try {
      sensors?.unregisterListener(this)
    } catch (_: Throwable) {
    }
  }

  /** lux < 0 until the first reading arrives. */
  fun snapshot(): Map<String, Any> =
    mapOf("lux" to lux.toDouble(), "samples" to samples.toDouble(), "changedAt" to changedAt.toDouble())

  override fun onSensorChanged(event: SensorEvent) {
    if (event.sensor.type != Sensor.TYPE_LIGHT || event.values.isEmpty()) return
    val next = event.values[0]
    if (!next.isFinite() || next < 0f) return
    lux = next
    samples += 1
    changedAt = SystemClock.elapsedRealtime()
  }

  override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) {}
}
