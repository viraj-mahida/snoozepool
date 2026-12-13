import { router } from 'expo-router'

/**
 * Leave a pushed screen. When the app was reopened straight onto it (a
 * deep link, a process restart restoring the route, a notification),
 * there is no history and `router.back()` silently does nothing, so the
 * user would be stuck with no way out but killing the app.
 */
export function goBack(fallback: '/' | '/pool' | '/settings' = '/') {
  if (router.canGoBack()) router.back()
  else router.replace(fallback)
}
