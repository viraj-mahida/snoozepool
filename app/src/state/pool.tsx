import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import AsyncStorage from '@react-native-async-storage/async-storage'

const KEY = 'wakepool.pool'

export type Pool = 'mock' | 'real'

export function modeLabel(pool: Pool) {
  return pool === 'real' ? 'Pool' : 'Alarms'
}

type PoolState = {
  pool: Pool
  ready: boolean
  setPool: (pool: Pool) => void
}

const PoolContext = createContext<PoolState>({
  pool: 'mock',
  ready: false,
  setPool: () => undefined,
})

export function PoolProvider({ children }: { children: ReactNode }) {
  const [pool, setPoolState] = useState<Pool>('mock')
  const [ready, setReady] = useState(false)

  useEffect(() => {
    let alive = true
    AsyncStorage.getItem(KEY)
      .then((value) => {
        if (!alive) return
        if (value === 'mock' || value === 'real') setPoolState(value)
      })
      .finally(() => {
        if (alive) setReady(true)
      })
    return () => {
      alive = false
    }
  }, [])

  const setPool = useCallback((value: Pool) => {
    setPoolState(value)
    AsyncStorage.setItem(KEY, value).catch(() => undefined)
  }, [])

  return <PoolContext.Provider value={{ pool, ready, setPool }}>{children}</PoolContext.Provider>
}

export function usePool() {
  return useContext(PoolContext)
}
