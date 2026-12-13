import { I18nManager } from 'react-native'
import { currencyForLocales, type LocalCurrency } from '../../../convex/currencies'

/** The phone's locales, most trusted first. Either source may be missing. */
function deviceLocales(): string[] {
  const locales: string[] = []
  try {
    // Android's configuration locale, e.g. `de_DE` or `en_IN`.
    const id = I18nManager.getConstants().localeIdentifier
    if (id) locales.push(id)
  } catch {
    // Not available. Try Intl below.
  }
  try {
    // Hermes reports the system locale here too, e.g. `de-DE`.
    locales.push(Intl.DateTimeFormat().resolvedOptions().locale)
  } catch {
    // No Intl on this engine. USD only if nothing above had a region.
  }
  return locales
}

/**
 * The currency to show next to USD, from the phone's region. Null means USD
 * only: the region uses USD, isn't known, or CoinGecko doesn't quote it.
 */
export function localCurrency(): LocalCurrency | null {
  return currencyForLocales(deviceLocales())
}
