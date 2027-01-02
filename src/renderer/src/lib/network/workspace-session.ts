// Re-login and a change of server start a new lifetime. Token refresh does not.
let lifetime = new AbortController()
export function resetWorkspaceSession() {
  const previous = lifetime
  lifetime = new AbortController()
  previous.abort()
}

export function workspaceSignal(signal?: AbortSignal) {
  return signal ? AbortSignal.any([signal, lifetime.signal]) : lifetime.signal
}

export async function workspaceRequest<T>(
  signal: AbortSignal,
  send: () => Promise<T>,
  retryable: (error: unknown) => boolean
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    signal.throwIfAborted()
    try {
      const result = await send()
      signal.throwIfAborted()
      return result
    } catch (error) {
      signal.throwIfAborted()
      if (attempt >= 2 || !retryable(error)) throw error
      await new Promise<void>((resolve, reject) => {
        const stop = () => {
          clearTimeout(timer)
          reject(signal.reason)
        }
        const timer = setTimeout(
          () => {
            signal.removeEventListener('abort', stop)
            resolve()
          },
          300 * 3 ** attempt
        )
        signal.addEventListener('abort', stop, { once: true })
      })
    }
  }
}
