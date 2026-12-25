// SPDX-License-Identifier: AGPL-3.0-or-later
import { lazy, Suspense, useCallback, useEffect, useState } from 'react'
import { call, type State } from './api'
import { Shell, Trouble, Wait } from './components/bits'
import { ToastProvider } from './components/Toast'
import { t } from './lib/i18n'
import { usePath } from './lib/route'
import { Home } from './pages/Home'
import { Settings } from './pages/Settings'
import { Welcome } from './pages/Welcome'

// The 3D code is large, so it only loads with a project.
const ProjectPage = lazy(() => import('./pages/ProjectPage'))

export function App() {
  const [state, setState] = useState<State | null>(null)
  const [error, setError] = useState<unknown>(null)
  const path = usePath()
  const load = useCallback(() => {
    call<State>('GET', '/state').then(
      (s) => {
        setState(s)
        setError(null)
      },
      (e: unknown) => setError(e),
    )
  }, [])
  useEffect(() => {
    load()
    const out = () => setState((s) => s && { ...s, signedIn: false })
    addEventListener('signed-out', out)
    return () => removeEventListener('signed-out', out)
  }, [load])

  if (error) return <Trouble error={error} retry={load} />
  if (!state) return <Wait />
  if (!state.signedIn) return <Welcome setup={state.setup} done={load} />
  const id = /^\/project\/(\d+)$/.exec(path)?.[1]
  return (
    <ToastProvider>
      {id ? (
        <Suspense fallback={<Wait />}>
          <ProjectPage key={id} id={+id} />
        </Suspense>
      ) : path === '/settings' ? (
        <Settings version={state.version ?? ''} signedOut={load} />
      ) : path === '/' ? (
        <Home />
      ) : (
        <Shell>
          <div className="empty">
            <h1>{t('common:noPage')}</h1>
            <p>{t('common:noPageHint')}</p>
          </div>
        </Shell>
      )}
    </ToastProvider>
  )
}
