// SPDX-License-Identifier: AGPL-3.0-or-later

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- any function can be called from the page
type Api = Record<string, (...args: any[]) => Promise<unknown>>
interface Call {
  id: number
  name: string
  args: unknown[]
}

/** Inside a worker: answer calls from the page, one after another. */
export function serve(api: Api) {
  let queue = Promise.resolve()
  addEventListener('message', (e: MessageEvent<Call>) => {
    const { id, name, args } = e.data
    queue = queue.then(async () => {
      try {
        postMessage({ id, value: await api[name]!(...args) })
      } catch (err) {
        postMessage({ id, error: err instanceof Error ? err.message : String(err) })
      }
    })
  })
}

/** On the page: call the functions of a worker as if they were here. */
export function connect<T extends Api>(worker: Worker): T {
  let last = 0
  const waiting = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>()
  worker.onmessage = (e: MessageEvent<{ id: number; value?: unknown; error?: string }>) => {
    const w = waiting.get(e.data.id)
    waiting.delete(e.data.id)
    if (e.data.error !== undefined) w?.reject(new Error(e.data.error))
    else w?.resolve(e.data.value)
  }
  worker.onerror = (e) => {
    for (const w of waiting.values()) w.reject(new Error(e.message || 'worker'))
    waiting.clear()
  }
  return new Proxy({} as T, {
    get: (_, name: string) => (...args: unknown[]) =>
      new Promise((resolve, reject) => {
        waiting.set(++last, { resolve, reject })
        worker.postMessage({ id: last, name, args } satisfies Call)
      }),
  })
}
