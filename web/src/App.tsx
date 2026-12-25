// SPDX-License-Identifier: AGPL-3.0-or-later
import { lazy, Suspense, useCallback, useEffect, useState } from 'react'
import { call, type State } from './api'
import { Shell, Trouble, Wait } from './components/bits'
import { RecordingView } from './components/RecordingView'
import { ToastProvider } from './components/Toast'
import { t } from './lib/i18n'
import { sendAll } from './lib/outbox'
import { NewsContext } from './lib/news'
import { usePath } from './lib/route'
import { Home } from './pages/Home'
import { Notes } from './pages/Notes'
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

  // Notes that could not be sent earlier go out as soon as that is possible.
  const signedIn = state?.signedIn
  useEffect(() => {
    if (!signedIn) return
    const go = () => void sendAll()
    go()
    const again = setInterval(go, 30000)
    addEventListener('online', go)
    return () => {
      clearInterval(again)
      removeEventListener('online', go)
    }
  }, [signedIn])

  if (error) return <Trouble error={error} retry={load} />
  if (!state) return <Wait />
  if (!state.signedIn) return <Welcome setup={state.setup} done={load} />
  const [, id, part] = /^\/project\/(\d+)(?:\/(\d+))?$/.exec(path) ?? []
  return (
    <NewsContext value={state.newVersion ?? false}>
      <ToastProvider>
        {id ? (
          <Suspense fallback={<Wait />}>
            <ProjectPage key={`${id}/${part}`} id={+id} first={+(part ?? 0)} />
          </Suspense>
        ) : path === '/settings' ? (
          <Settings signedOut={load} />
        ) : path === '/notes' ? (
          <Notes />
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
        <RecordingView />
      </ToastProvider>
    </NewsContext>
  )
}
