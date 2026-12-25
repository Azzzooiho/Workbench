// SPDX-License-Identifier: AGPL-3.0-or-later
import { useSyncExternalStore } from 'react'

export function go(path: string) {
  history.pushState(null, '', path)
  dispatchEvent(new Event('went'))
  scrollTo(0, 0)
}

const listen = (f: () => void) => {
  addEventListener('popstate', f)
  addEventListener('went', f)
  return () => {
    removeEventListener('popstate', f)
    removeEventListener('went', f)
  }
}
export const usePath = () => useSyncExternalStore(listen, () => location.pathname)
