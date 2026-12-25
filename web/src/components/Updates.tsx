// SPDX-License-Identifier: AGPL-3.0-or-later
import { useCallback, useEffect, useState } from 'react'
import { call, type Release, type Update } from '../api'
import { UPDATE_STATUS } from '../lib/commands'
import { day, moment, t } from '../lib/i18n'
import { Dialog, ErrorText } from './bits'

const running = (u: Update) => u.asked || (u.last.phase !== '' && u.last.finished === 0)
const SLOW = 5 * 60 * 1000

/** Release notes are a short list in Markdown. */
function News({ release }: { release: Release }) {
  const lines = release.notes.split('\n').map((l) => l.replace(/`|\*\*/g, '').trim())
  return (
    <>
      <h3>{t('update:news', { version: release.version, date: release.date && day(Date.parse(release.date) / 1000) })}</h3>
      {lines.filter((l) => l && !/^[-#]/.test(l)).map((l) => <p key={l}>{l}</p>)}
      <ul>
        {lines.filter((l) => l.startsWith('- ')).map((l) => <li key={l}>{l.slice(2)}</li>)}
      </ul>
    </>
  )
}

/** The version, what is new, and the button that installs it. */
export function Updates() {
  const [u, setU] = useState<Update | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [asking, setAsking] = useState(false)
  const [checking, setChecking] = useState(false)
  const [waiting, setWaiting] = useState(0) // since when
  const [slow, setSlow] = useState(false)

  const show = useCallback((v: Update) => {
    setU(v)
    if (running(v)) setWaiting((w) => w || Date.now())
  }, [])
  useEffect(() => {
    call<Update>('GET', '/update').then(show, setError)
  }, [show])
  useEffect(() => {
    if (!waiting) return
    const again = setInterval(() => {
      setSlow(Date.now() - waiting > SLOW)
      call<Update>('GET', '/update').then(
        (v) => {
          setU(v)
          if (running(v)) return
          // The new version brings its own pages.
          if (v.last.phase === 'done') location.reload()
          setWaiting(0)
        },
        () => {}, // away for a moment, that is part of it
      )
    }, 1500)
    return () => clearInterval(again)
  }, [waiting])

  const send = async (path: string, body?: unknown) => {
    setError(null)
    try {
      show(await call<Update>('POST', path, body))
    } catch (e) {
      setError(e)
    }
  }
  const check = async () => {
    setChecking(true)
    await send('/update/check')
    setChecking(false)
  }
  const start = async (version: string) => {
    setAsking(false)
    setError(null)
    try {
      await call('POST', '/update', { version })
      setSlow(false)
      setWaiting(Date.now())
    } catch (e) {
      setError(e)
    }
  }
  if (!u) return <ErrorText error={error} />
  const { last } = u
  return (
    <>
      <p>{t('update:version', { version: u.current })}</p>
      {last.finished > 0 && last.phase !== 'done' && (
        <div className="error" role="alert">
          <p>
            <b>{t(last.problem === 'stuck' ? 'update:stuck' : last.phase === 'went_back' ? 'update:wentBack' : 'update:failed', { from: last.from, to: last.to })}</b> {t(`update:why_${last.problem}`)}
          </p>
          <p className="small">{moment(last.finished)}</p>
          {last.detail && (
            <details>
              <summary>{t('errors:details')}</summary>
              <code>{last.detail}</code>
            </details>
          )}
        </div>
      )}
      {last.phase === 'done' && last.to === u.current && <p className="small">{t('update:lastDone', { from: last.from, when: moment(last.finished) })}</p>}
      <p role="status">
        <b>{u.failed ? t('update:checkFailed') : u.latest ? t('update:ready', { version: u.latest }) : u.checked ? t('update:newest') : t('update:notChecked')}</b>
        {u.checked > 0 && <span className="small"> {t('update:checked', { when: moment(u.checked) })}</span>}
      </p>
      {u.news.map((r) => (
        <News key={r.version} release={r} />
      ))}
      {!u.canUpdate && <p className="small">{t('update:notHere')}</p>}
      <div className="acts">
        {u.latest && u.canUpdate && <button onClick={() => setAsking(true)}>{t('update:now')}</button>}
        <button className="quiet" disabled={checking} onClick={() => void check()}>
          {t(checking ? 'update:checking' : 'update:check')}
        </button>
      </div>
      <ErrorText error={error} />
      <div>
        <label className="check">
          <input type="checkbox" checked={u.auto} onChange={(e) => void send('/update/options', { auto: e.target.checked })} />
          <span>{t('update:auto')}</span>
        </label>
        <label className="check">
          <input type="checkbox" checked={u.test} onChange={(e) => void send('/update/options', { test: e.target.checked })} />
          <span>{t('update:test')}</span>
        </label>
      </div>
      {asking && (
        <Dialog title={t('update:ask', { version: u.latest })} close={() => setAsking(false)}>
          <div className="body">
            <p>{t('update:askHint')}</p>
            <p>{t('update:askSafe', { version: u.current })}</p>
            <div className="acts">
              <button onClick={() => void start(u.latest)}>{t('update:now')}</button>
              <button className="quiet" onClick={() => setAsking(false)}>
                {t('update:later')}
              </button>
            </div>
          </div>
        </Dialog>
      )}
      {waiting > 0 && (
        <Dialog title={t('update:busy')} close={() => {}} busy>
          <div className="body">
            <p role="status">{t(`update:phase_${running(u) && !u.asked ? last.phase : 'asked'}`)}</p>
            <progress aria-label={t('update:busy')} />
            <p className="small">{t('update:wait')}</p>
            {slow && (
              <>
                <p>{t('update:slow')}</p>
                <code>{UPDATE_STATUS}</code>
                <button className="quiet" onClick={() => location.reload()}>
                  {t('update:reload')}
                </button>
              </>
            )}
          </div>
        </Dialog>
      )}
    </>
  )
}
