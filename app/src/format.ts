import { formatDuration, roundEnd, roundId } from '../../convex/rules'

export { formatDuration }

export function pad2(value: number) {
  return value.toString().padStart(2, '0')
}

export function startOfDay(date: Date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate())
}

export function addDays(date: Date, count: number) {
  const next = new Date(date)
  next.setDate(next.getDate() + count)
  return next
}

export function dayOffset(date: Date, today = startOfDay(new Date())) {
  return Math.round((startOfDay(date).getTime() - today.getTime()) / 86_400_000)
}

export function formatDayLabel(unixSeconds: number) {
  const offset = dayOffset(new Date(unixSeconds * 1000))
  if (offset === 0) return 'Today'
  if (offset === 1) return 'Tomorrow'
  if (offset === 2) return 'In two days'
  return new Date(unixSeconds * 1000).toLocaleDateString([], {
    weekday: 'long',
    month: 'short',
    day: 'numeric',
  })
}

export function formatDayChoice(offset: number) {
  if (offset === 0) return 'Today'
  if (offset === 1) return 'Tomorrow'
  const date = addDays(startOfDay(new Date()), offset)
  return `${date.toLocaleDateString([], { weekday: 'short' })} ${date.getDate()}`
}

export function splitTime(unixSeconds: number, use24Hour: boolean) {
  const date = new Date(unixSeconds * 1000)
  const hour = date.getHours()
  const minute = pad2(date.getMinutes())
  if (use24Hour) return { hour: pad2(hour), minute, period: null as string | null }
  return { hour: String(hour % 12 || 12), minute, period: hour >= 12 ? 'PM' : 'AM' }
}

export function formatClock(unixSeconds: number, use24Hour: boolean) {
  const parts = splitTime(unixSeconds, use24Hour)
  return parts.period ? `${parts.hour}:${parts.minute} ${parts.period}` : `${parts.hour}:${parts.minute}`
}

export function shortenAddress(address: string) {
  return `${address.slice(0, 4)}…${address.slice(-4)}`
}

export function formatRoundHint(now: number) {
  return `This round ends in ${formatDuration(roundEnd(roundId(now)) - now)}`
}
