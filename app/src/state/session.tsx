import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import AsyncStorage from '@react-native-async-storage/async-storage'

const KEY = 'wakepool.session'

const SessionContext = createContext<{
  session: string | null
  ready: boolean
  setSession: (value: string | null) => Promise<void>
}>({ session: null, ready: false, setSession: async () => undefined })

export function SessionProvider({ children }: { children: ReactNode }) {
  const [session, setSessionState] = useState<string | null>(null)
  const [ready, setReady] = useState(false)

  useEffect(() => {
    let alive = true
    AsyncStorage.getItem(KEY)
      .then((value) => {
        if (alive) setSessionState(value)
      })
      .finally(() => {
        if (alive) setReady(true)
      })
    return () => {
      alive = false
    }
  }, [])

  async function setSession(value: string | null) {
    if (value) await AsyncStorage.setItem(KEY, value)
    else await AsyncStorage.removeItem(KEY)
    setSessionState(value)
  }

  return <SessionContext.Provider value={{ session, ready, setSession }}>{children}</SessionContext.Provider>
}

export function useSession() {
  return useContext(SessionContext)
}

/** Must match convex/siws.ts. The backend and the app ship together. */
const LOGIN_DOMAIN = 'wakepool.app'

export function loginMessage(owner: string, nonce: string) {
  return `SnoozePool login\nDomain: ${LOGIN_DOMAIN}\nAddress: ${owner}\nNonce: ${nonce}`
}
