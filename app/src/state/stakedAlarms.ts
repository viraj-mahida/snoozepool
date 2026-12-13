import AsyncStorage from '@react-native-async-storage/async-storage'
import type { ConvexReactClient } from 'convex/react'
import { alarmModuleAvailable, syncScheduledAlarms } from 'wakepool-alarm'
import { api } from '../convex-api'
import { mergeOwnerTimes, ownerOfRing, parseStakedMap } from '../wake/stakedSet'

const KEY = 'wakepool.stakedByOwner'

type Sync = {
  owner: string
  /** Staked alarm times for this wallet, seconds (on-chain alarm_ts). */
  times: number[]
  session: string
  deviceId: string
  /** Phone minus cluster clock; leave out to keep the last one. */
  skewSec?: number | null
}

// One sync at a time, so a slow older sync can't overwrite a newer one.
let queue: Promise<unknown> = Promise.resolve()

/**
 * Arm this wallet's staked alarms without touching other wallets' alarms
 * (issue 2), then tell the server which times this phone armed. The server
 * only books those (issue 1).
 */
export function syncStakedAlarms(client: ConvexReactClient, sync: Sync) {
  const run = async () => {
    const nowSec = Math.floor(Date.now() / 1000)
    const stored = parseStakedMap(await AsyncStorage.getItem(KEY))
    const { map, all } = mergeOwnerTimes(stored, sync.owner, sync.times, nowSec)
    await syncScheduledAlarms(all, sync.skewSec === undefined ? undefined : { skewSec: sync.skewSec })
    await AsyncStorage.setItem(KEY, JSON.stringify(map))
    const armed = alarmModuleAvailable() ? (map[sync.owner] ?? []).filter((ts) => ts > nowSec) : []
    // If this fails, the next sync reports again; bookings wait until then.
    await client
      .mutation(api.live.acknowledge, { session: sync.session, deviceId: sync.deviceId, times: armed })
      .catch(() => undefined)
  }
  const result = queue.then(run)
  queue = result.catch(() => undefined)
  return result
}

/** The wallet a ringing staked alarm belongs to, if this phone knows it. */
export async function stakedOwnerOf(ringTs: number) {
  try {
    return ownerOfRing(parseStakedMap(await AsyncStorage.getItem(KEY)), ringTs)
  } catch {
    return null
  }
}
