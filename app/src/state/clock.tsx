import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import AsyncStorage from '@react-native-async-storage/async-storage'

const KEY = 'wakepool.use24Hour'

type ClockFormat = {
  use24Hour: boolean
  ready: boolean
  setUse24Hour: (value: boolean) => void
}

const ClockFormatContext = createContext<ClockFormat>({
  use24Hour: false,
  ready: false,
  setUse24Hour: () => undefined,
})

export function ClockFormatProvider({ children }: { children: ReactNode }) {
  const [use24Hour, setUse24HourState] = useState(false)
  const [ready, setReady] = useState(false)

  useEffect(() => {
    let alive = true
    AsyncStorage.getItem(KEY)
      .then((value) => {
        if (!alive) return
        setUse24HourState(value === '1')
      })
      .finally(() => {
        if (alive) setReady(true)
      })
    return () => {
      alive = false
    }
  }, [])

  function setUse24Hour(value: boolean) {
    setUse24HourState(value)
    AsyncStorage.setItem(KEY, value ? '1' : '0').catch(() => undefined)
  }

  return (
    <ClockFormatContext.Provider value={{ use24Hour, ready, setUse24Hour }}>{children}</ClockFormatContext.Provider>
  )
}

export function useClockFormat() {
  return useContext(ClockFormatContext)
}
