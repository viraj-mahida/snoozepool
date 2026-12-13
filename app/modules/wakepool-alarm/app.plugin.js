const { AndroidConfig, withAndroidManifest } = require('@expo/config-plugins')

const PERMISSIONS = [
  'android.permission.SCHEDULE_EXACT_ALARM',
  'android.permission.USE_EXACT_ALARM',
  'android.permission.USE_FULL_SCREEN_INTENT',
  'android.permission.RECEIVE_BOOT_COMPLETED',
  'android.permission.VIBRATE',
  'android.permission.WAKE_LOCK',
  'android.permission.POST_NOTIFICATIONS',
  'android.permission.SYSTEM_ALERT_WINDOW',
  'android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS',
  'android.permission.FOREGROUND_SERVICE',
  'android.permission.FOREGROUND_SERVICE_MEDIA_PLAYBACK',
  'android.permission.FOREGROUND_SERVICE_SYSTEM_EXEMPTED',
]

function withWakePoolAlarm(config) {
  return withAndroidManifest(config, (config) => {
    const manifest = config.modResults
    AndroidConfig.Manifest.ensureToolsAvailable(manifest)
    for (const permission of PERMISSIONS) {
      if (!AndroidConfig.Permissions.getPermissions(manifest).includes(permission)) {
        AndroidConfig.Permissions.addPermission(manifest, permission)
      }
    }
    return config
  })
}

module.exports = withWakePoolAlarm
