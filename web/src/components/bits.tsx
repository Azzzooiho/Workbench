// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect, useId, useRef, type ReactNode } from 'react'
import { Problem } from '../api'
import { t } from '../lib/i18n'
import { useNews } from '../lib/news'
import type { StateName } from '../lib/progress'
import { go, usePath } from '../lib/route'

export function Link({ to, children, ...rest }: { to: string; children: ReactNode; className?: string }) {
  const here = usePath() === to
  return (
    <a
      href={to}
      aria-current={here ? 'page' : undefined}
      onClick={(e) => {
        if (e.ctrlKey || e.metaKey || e.shiftKey || e.button) return
        e.preventDefault()
        go(to)
      }}
      {...rest}
    >
      {children}
    </a>
  )
}

export function Top() {
  const news = useNews()
  return (
    <header className="top">
      <Link to="/" className="brand">
        <svg width="30" height="26" viewBox="0 0 30 26" aria-hidden="true">
          <path d="M1 8h28v5H1z" fill="var(--accent)" />
          <path d="M4 13h4v12H4zm18 0h4v12h-4z" fill="currentColor" />
          <path d="M9 8V4h6v4zm9 0V1h3v7z" fill="currentColor" opacity=".7" />
        </svg>
        <span>{t('common:app')}</span>
      </Link>
      <nav>
        <Link to="/">{t('common:projects')}</Link>
        <Link to="/notes">{t('common:notes')}</Link>
        <Link to="/settings">
          {t('common:settings')}
          {news && <i className="mark" role="img" aria-label={t('common:newVersion')} title={t('common:newVersion')} />}
        </Link>
      </nav>
    </header>
  )
}

export const Shell = ({ children }: { children: ReactNode }) => (
  <>
    <Top />
    <main className="wrap">{children}</main>
  </>
)

export const Wait = () => (
  <p className="wait" role="status">
    {t('common:loading')}
  </p>
)

/** What went wrong, and what to do; the technical part is one click away. */
export function ErrorText({ error }: { error: unknown }) {
  if (!error) return null
  const p = error instanceof Problem ? error : new Problem('page', String(error))
  const words = t(`errors:e_${p.code}`)
  return (
    <div className="error" role="alert">
      <p>{words.startsWith('e_') ? t('errors:e_server') : words}</p>
      {p.detail && (
        <details>
          <summary>{t('errors:details')}</summary>
          <code>{p.detail}</code>
        </details>
      )}
    </div>
  )
}

export const Trouble = ({ error, retry }: { error: unknown; retry: () => void }) => (
  <div className="empty">
    <ErrorText error={error} />
    <button onClick={retry}>{t('common:tryAgain')}</button>
  </div>
)

export function Bar({ percent }: { percent: number }) {
  return (
    <div className="bar" role="img" aria-label={t('common:percent', { percent })}>
      <i style={{ width: `${percent}%` }} />
    </div>
  )
}

export function Icon({ state }: { state: StateName }) {
  const box = <rect x="2.6" y="2.6" width="16.8" height="16.8" rx="3.5" fill="currentColor" />
  const frame = (dash?: string) => <rect x="3.5" y="3.5" width="15" height="15" rx="3" fill="none" stroke="currentColor" strokeWidth="1.8" strokeDasharray={dash} />
  return (
    <svg className="s" viewBox="0 0 22 22" aria-hidden="true">
      {state === 'todo' && frame('3.4 2.6')}
      {state === 'printing' && (
        <>
          {frame()}
          <path d="M4 12h14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z" fill="currentColor" />
        </>
      )}
      {state === 'printed' && box}
      {state === 'fitted' && (
        <>
          {box}
          <path d="M6.5 11.3l3 3 6-6.5" fill="none" stroke="var(--tick)" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
        </>
      )}
    </svg>
  )
}

export function Dialog({ title, close, children, busy }: { title: string; close: () => void; children: ReactNode; busy?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null)
  const id = useId()
  useEffect(() => {
    const d = ref.current
    if (d && !d.open) d.showModal()
  }, [])
  return (
    <dialog
      ref={ref}
      aria-labelledby={id}
      onCancel={(e) => {
        if (e.target !== ref.current) return // a file picker inside was closed
        e.preventDefault()
        if (!busy) close()
      }}
    >
      <header>
        <h2 id={id}>{title}</h2>
        {!busy && (
          <button type="button" className="quiet" onClick={close}>
            {t('common:close')}
          </button>
        )}
      </header>
      {children}
    </dialog>
  )
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: (id: string) => ReactNode }) {
  const id = useId()
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {children(id)}
      {hint && <p className="small">{hint}</p>}
    </div>
  )
}
