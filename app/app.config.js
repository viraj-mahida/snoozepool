// Two build variants, picked by APP_VARIANT:
//   prod (default): SnoozePool, com.wakepool.app, Convex prod little-ptarmigan-418
//   dev:            SnoozePool Dev, com.wakepool.app.dev, Convex dev glorious-gnat-149
// Each variant sets EXPO_PUBLIC_CONVEX_URL itself, so a build always matches its variant.
const base = {
  name: 'SnoozePool',
  slug: 'wakepool',
  scheme: 'wakepool',
  version: '1.0.0',
  orientation: 'default',
  userInterfaceStyle: 'light',
  backgroundColor: '#F2F0EC',
  icon: './assets/icon.png',
  splash: {
    image: './assets/splash-icon.png',
    resizeMode: 'contain',
    backgroundColor: '#0B0A09',
  },
  ios: {
    supportsTablet: false,
    bundleIdentifier: 'com.wakepool.app',
  },
  android: {
    package: 'com.wakepool.app',
    versionCode: 1,
    adaptiveIcon: {
      foregroundImage: './assets/adaptive-icon.png',
      backgroundColor: '#0B0A09',
    },
    permissions: [
      'android.permission.SCHEDULE_EXACT_ALARM',
      'android.permission.USE_EXACT_ALARM',
      'android.permission.USE_FULL_SCREEN_INTENT',
      'android.permission.POST_NOTIFICATIONS',
      'android.permission.RECEIVE_BOOT_COMPLETED',
      'android.permission.VIBRATE',
      'android.permission.WAKE_LOCK',
      'android.permission.SYSTEM_ALERT_WINDOW',
      'android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS',
      'android.permission.FOREGROUND_SERVICE',
      'android.permission.FOREGROUND_SERVICE_MEDIA_PLAYBACK',
      'android.permission.FOREGROUND_SERVICE_SYSTEM_EXEMPTED',
    ],
    intentFilters: [
      {
        action: 'VIEW',
        autoVerify: false,
        data: [
          {
            scheme: 'wakepool',
          },
        ],
        category: ['BROWSABLE', 'DEFAULT'],
      },
    ],
  },
  web: {
    output: 'static',
    favicon: './assets/favicon.png',
  },
  plugins: [
    'expo-router',
    './modules/wakepool-alarm/app.plugin.js',
    [
      'expo-notifications',
      {
        icon: './assets/icon.png',
        color: '#E7A35A',
        defaultChannel: 'wakepool',
        enableBackgroundRemoteNotifications: true,
      },
    ],
    [
      'expo-camera',
      {
        cameraPermission:
          'SnoozePool uses the camera only to read the wake-up code you registered. Nothing is recorded or uploaded.',
        recordAudioAndroid: false,
        barcodeScannerEnabled: true,
      },
    ],
  ],
}

const VARIANTS = {
  prod: { url: 'https://little-ptarmigan-418.convex.cloud' },
  dev: {
    url: 'https://glorious-gnat-149.convex.cloud',
    name: 'SnoozePool Dev',
    pkg: 'com.wakepool.app.dev',
    scheme: 'wakepool-dev',
  },
}

module.exports = () => {
  const variant = process.env.APP_VARIANT === 'dev' ? 'dev' : 'prod'
  const v = VARIANTS[variant]
  process.env.EXPO_PUBLIC_CONVEX_URL = v.url
  const config = JSON.parse(JSON.stringify(base))
  if (variant === 'dev') {
    config.name = v.name
    config.scheme = v.scheme
    config.android.package = v.pkg
    if (config.ios) config.ios.bundleIdentifier = v.pkg
    for (const f of config.android.intentFilters ?? []) {
      for (const d of f.data ?? []) if (d.scheme === 'wakepool') d.scheme = v.scheme
    }
  }
  return config
}
