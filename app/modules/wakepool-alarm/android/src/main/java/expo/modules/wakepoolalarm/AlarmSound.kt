package expo.modules.wakepoolalarm

import android.content.ContentResolver
import android.content.Context
import android.media.MediaPlayer
import android.media.RingtoneManager
import android.net.Uri
import android.provider.OpenableColumns
import java.io.File

data class BundledTone(val id: String, val name: String, val raw: Int)

data class SoundSettings(
  val soundKind: String,
  val soundId: String,
  val soundLabel: String,
  val vibrate: Boolean,
  val gradual: Boolean,
  val rampSeconds: Int,
  val volume: Float,
  val customPath: String?,
  val fallback: Boolean = false,
) {
  fun toMap(): Map<String, Any?> = mapOf(
    "soundKind" to soundKind,
    "soundId" to soundId,
    "soundLabel" to soundLabel,
    "vibrate" to vibrate,
    "gradual" to gradual,
    "rampSeconds" to rampSeconds,
    "volume" to volume.toDouble(),
    "fallback" to fallback,
  )
}

object AlarmSound {
  val bundled = listOf(
    BundledTone("pulse", "Pulse", R.raw.pulse),
    BundledTone("bell", "Classic Bell", R.raw.bell),
    BundledTone("chime", "Early Light", R.raw.chime),
    BundledTone("klaxon", "Klaxon", R.raw.klaxon),
  )

  fun bundledMaps(): List<Map<String, String>> = bundled.map { mapOf("id" to it.id, "name" to it.name) }

  fun tone(id: String?): BundledTone = bundled.find { it.id == id } ?: bundled.first()

  fun read(context: Context, repair: Boolean = true): SoundSettings {
    val prefs = AlarmStore.prefs(context)
    var kind = prefs.getString(AlarmStore.KEY_SOUND_KIND, "bundled") ?: "bundled"
    var id = prefs.getString(AlarmStore.KEY_SOUND_ID, "pulse") ?: "pulse"
    val customPath = prefs.getString(AlarmStore.KEY_CUSTOM_PATH, null)
    val customLabel = prefs.getString(AlarmStore.KEY_CUSTOM_LABEL, null)
    var fallback = false
    if (kind == "custom") {
      val file = customPath?.let(::File)
      if (file == null || !file.isFile || file.length() <= 0L) {
        if (repair) {
          prefs.edit()
            .putString(AlarmStore.KEY_SOUND_KIND, "bundled")
            .putString(AlarmStore.KEY_SOUND_ID, "pulse")
            .apply()
        }
        kind = "bundled"
        id = "pulse"
        fallback = true
      }
    }
    val tone = tone(id)
    val label = if (kind == "custom") (customLabel?.ifBlank { null } ?: "Custom sound") else tone.name
    return SoundSettings(
      soundKind = kind,
      soundId = if (kind == "custom") "custom" else tone.id,
      soundLabel = label,
      vibrate = prefs.getBoolean(AlarmStore.KEY_VIBRATE, true),
      gradual = prefs.getBoolean(AlarmStore.KEY_GRADUAL, true),
      rampSeconds = coerceRamp(prefs.getInt(AlarmStore.KEY_RAMP_SECONDS, 30)),
      volume = prefs.getFloat(AlarmStore.KEY_VOLUME, 1f).coerceIn(0f, 1f),
      customPath = customPath,
      fallback = fallback,
    )
  }

  fun settingsMap(context: Context) = read(context).toMap()

  fun setBundled(context: Context, id: String) {
    val tone = tone(id)
    AlarmStore.prefs(context).edit()
      .putString(AlarmStore.KEY_SOUND_KIND, "bundled")
      .putString(AlarmStore.KEY_SOUND_ID, tone.id)
      .apply()
  }

  fun patch(context: Context, options: Map<String, Any>) {
    val editor = AlarmStore.prefs(context).edit()
    val soundId = options["soundId"] as? String
    if (!soundId.isNullOrBlank() && soundId != "custom") {
      editor.putString(AlarmStore.KEY_SOUND_KIND, "bundled")
      editor.putString(AlarmStore.KEY_SOUND_ID, tone(soundId).id)
    }
    bool(options["vibrate"])?.let { editor.putBoolean(AlarmStore.KEY_VIBRATE, it) }
    bool(options["gradual"])?.let { editor.putBoolean(AlarmStore.KEY_GRADUAL, it) }
    int(options["rampSeconds"])?.let { editor.putInt(AlarmStore.KEY_RAMP_SECONDS, coerceRamp(it)) }
    num(options["volume"])?.let { editor.putFloat(AlarmStore.KEY_VOLUME, it.toFloat().coerceIn(0f, 1f)) }
    editor.apply()
  }

  fun importCustom(context: Context, uri: Uri) {
    val resolver = context.contentResolver
    val label = displayName(resolver, uri)
    val dir = File(context.createDeviceProtectedStorageContext().filesDir, "alarms")
    if (!dir.exists()) dir.mkdirs()
    val dest = File(dir, "custom")
    val tmp = File(dir, "custom.tmp")
    resolver.openInputStream(uri)?.use { input ->
      tmp.outputStream().use { output ->
        val buf = ByteArray(64 * 1024)
        var total = 0L
        while (true) {
          val n = input.read(buf)
          if (n <= 0) break
          total += n
          if (total > 20L * 1024 * 1024) {
            tmp.delete()
            throw IllegalArgumentException("Choose a sound smaller than 20 MB")
          }
          output.write(buf, 0, n)
        }
        if (total <= 0L) {
          tmp.delete()
          throw IllegalArgumentException("That file is empty")
        }
      }
    } ?: throw IllegalArgumentException("Could not read that file")
    if (dest.exists()) dest.delete()
    if (!tmp.renameTo(dest)) {
      tmp.copyTo(dest, overwrite = true)
      tmp.delete()
    }
    AlarmStore.prefs(context).edit()
      .putString(AlarmStore.KEY_SOUND_KIND, "custom")
      .putString(AlarmStore.KEY_CUSTOM_PATH, dest.absolutePath)
      .putString(AlarmStore.KEY_CUSTOM_LABEL, label)
      .apply()
  }

  fun applySource(player: MediaPlayer, context: Context, settings: SoundSettings): Boolean {
    val attempts = mutableListOf<() -> Unit>()
    if (settings.soundKind == "custom") {
      val path = settings.customPath
      if (path != null && File(path).isFile) {
        attempts.add { player.setDataSource(path) }
      }
    }
    val raw = tone(if (settings.soundKind == "custom") "pulse" else settings.soundId).raw
    attempts.add {
      context.resources.openRawResourceFd(raw).use { afd ->
        player.setDataSource(afd.fileDescriptor, afd.startOffset, afd.length)
      }
    }
    attempts.add {
      val uri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM)
        ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE)
        ?: throw IllegalStateException("No system alarm sound")
      player.setDataSource(context, uri)
    }
    for (attempt in attempts) {
      try {
        player.reset()
        AlarmPlayer.configure(player)
        attempt()
        player.prepare()
        return true
      } catch (_: Throwable) {
      }
    }
    return false
  }

  private fun coerceRamp(value: Int) = when {
    value <= 20 -> 15
    value <= 45 -> 30
    else -> 60
  }

  private fun displayName(resolver: ContentResolver, uri: Uri): String {
    resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { cursor ->
      if (cursor.moveToFirst()) {
        val index = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
        if (index >= 0) {
          val name = cursor.getString(index)
          if (!name.isNullOrBlank()) return name
        }
      }
    }
    return "Custom sound"
  }

  private fun bool(value: Any?) = when (value) {
    is Boolean -> value
    else -> null
  }

  private fun int(value: Any?) = when (value) {
    is Number -> value.toInt()
    else -> null
  }

  private fun num(value: Any?) = when (value) {
    is Number -> value.toDouble()
    else -> null
  }
}
