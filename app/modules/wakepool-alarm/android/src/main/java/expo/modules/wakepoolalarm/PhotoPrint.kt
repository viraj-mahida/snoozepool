package expo.modules.wakepoolalarm

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.media.ExifInterface
import java.io.File

/**
 * "Photo of a place" mission: turns a camera photo into a tiny 20x20 RGB grid
 * of the centre square. The matching itself (lighting-normalised correlation,
 * small shifts and zooms) is plain TypeScript in src/wake/photo.ts so it can
 * be unit-tested. The full photo never leaves the phone.
 */
object PhotoPrint {
  const val GRID = 20
  private const val WORK = 160 // centre square is scaled to this, then averaged in 8x8 blocks

  private fun pathOf(uri: String) = if (uri.startsWith("file://")) uri.removePrefix("file://") else uri

  fun fingerprint(uri: String): Map<String, Any> {
    val path = pathOf(uri)
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeFile(path, bounds)
    if (bounds.outWidth <= 0 || bounds.outHeight <= 0) throw Exception("Can't read the photo")
    var sample = 1
    while (minOf(bounds.outWidth, bounds.outHeight) / (sample * 2) >= WORK * 2) sample *= 2
    val decoded = BitmapFactory.decodeFile(path, BitmapFactory.Options().apply { inSampleSize = sample })
      ?: throw Exception("Can't decode the photo")
    val rotation = try {
      when (ExifInterface(path).getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL)) {
        ExifInterface.ORIENTATION_ROTATE_90 -> 90f
        ExifInterface.ORIENTATION_ROTATE_180 -> 180f
        ExifInterface.ORIENTATION_ROTATE_270 -> 270f
        else -> 0f
      }
    } catch (_: Exception) {
      0f
    }
    val side = minOf(decoded.width, decoded.height)
    val matrix = Matrix().apply { if (rotation != 0f) postRotate(rotation) }
    val square = Bitmap.createBitmap(
      decoded, (decoded.width - side) / 2, (decoded.height - side) / 2, side, side, matrix, true,
    )
    val work = Bitmap.createScaledBitmap(square, WORK, WORK, true)
    val block = WORK / GRID
    val r = IntArray(GRID * GRID)
    val g = IntArray(GRID * GRID)
    val b = IntArray(GRID * GRID)
    val pixels = IntArray(WORK * WORK)
    work.getPixels(pixels, 0, WORK, 0, 0, WORK, WORK)
    for (gy in 0 until GRID) for (gx in 0 until GRID) {
      var sr = 0; var sg = 0; var sb = 0
      for (y in gy * block until (gy + 1) * block) for (x in gx * block until (gx + 1) * block) {
        val p = pixels[y * WORK + x]
        sr += (p shr 16) and 0xff; sg += (p shr 8) and 0xff; sb += p and 0xff
      }
      val n = block * block
      val i = gy * GRID + gx
      r[i] = sr / n; g[i] = sg / n; b[i] = sb / n
    }
    if (work !== square) work.recycle()
    if (square !== decoded) square.recycle()
    decoded.recycle()
    return mapOf("size" to GRID, "r" to r.toList(), "g" to g.toList(), "b" to b.toList())
  }

  private fun inside(file: File, dir: File): Boolean {
    val root = dir.canonicalPath + File.separator
    return try {
      file.canonicalPath.startsWith(root)
    } catch (_: Exception) {
      false
    }
  }

  private fun photoDir(context: Context) = File(context.filesDir, "wake-photo")

  /**
   * Keeps the reference photo in app storage (not the cache) so Settings can
   * show what to look for. Only camera shots from the app's own cache are
   * accepted. The new copy is written before older references are removed, so
   * a failed copy leaves the current reference alone.
   */
  fun keep(context: Context, uri: String): String {
    val source = File(pathOf(uri))
    if (!inside(source, context.cacheDir)) throw Exception("Not a camera photo")
    val dir = photoDir(context).apply { mkdirs() }
    val target = File(dir, "place-${System.currentTimeMillis()}.jpg")
    source.copyTo(target, overwrite = true)
    dir.listFiles()?.forEach { if (it.name != target.name) it.delete() }
    source.delete()
    return "file://" + target.absolutePath
  }

  /** Deletes one photo, but only a camera shot in the cache or a kept reference. */
  fun discard(context: Context, uri: String?) {
    if (uri == null) return
    val file = File(pathOf(uri))
    if (inside(file, context.cacheDir) || inside(file, photoDir(context))) file.delete()
  }

  fun deleteTemp(context: Context, uri: String) {
    val file = File(pathOf(uri))
    if (inside(file, context.cacheDir)) file.delete()
  }
}
