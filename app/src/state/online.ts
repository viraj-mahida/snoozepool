/**
 * Convex mutations never fail when the phone is offline: they queue and wait
 * for the socket. A form that awaits one would show "Saving…" forever, and a
 * retry would queue a duplicate. Screens that save call `waitForServer` first
 * and tell the user instead.
 */
export type ConnectionSource = {
  connectionState(): { isWebSocketConnected: boolean }
  subscribeToConnectionState(cb: (state: { isWebSocketConnected: boolean }) => void): () => void
}

export const OFFLINE_MESSAGE =
  'Can’t reach SnoozePool right now. Check your internet connection and try again. Nothing was saved.'

/** Resolves true once the socket is connected, false after `ms` without a connection. */
export function waitForServer(client: ConnectionSource, ms = 4000): Promise<boolean> {
  if (client.connectionState().isWebSocketConnected) return Promise.resolve(true)
  return new Promise((resolve) => {
    let done = false
    const finish = (ok: boolean) => {
      if (done) return
      done = true
      clearTimeout(timer)
      unsubscribe()
      resolve(ok)
    }
    const timer = setTimeout(() => finish(false), ms)
    const unsubscribe = client.subscribeToConnectionState((state) => {
      if (state.isWebSocketConnected) finish(true)
    })
  })
}
