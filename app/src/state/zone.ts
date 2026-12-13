/** The phone's time zone, sent with alarms so the server books them in local time. */
export function deviceZone(): { timeZone?: string; tzOffset: number } {
  const tzOffset = new Date().getTimezoneOffset()
  try {
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone
    return timeZone ? { timeZone, tzOffset } : { tzOffset }
  } catch {
    return { tzOffset }
  }
}
