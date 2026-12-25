// SPDX-License-Identifier: AGPL-3.0-or-later
import { useState, type FormEvent } from 'react'
import { call } from '../api'
import { ErrorText, Field, Shell } from '../components/bits'
import { SpeechSettings, WordList } from '../components/SpeechSettings'
import { useToast } from '../components/useToast'
import { RESTORE } from '../lib/commands'
import { t } from '../lib/i18n'
import { setTheme, theme, THEMES } from '../lib/theme'

function Password() {
  const say = useToast()
  const [current, setCurrent] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<unknown>(null)
  const send = async (e: FormEvent) => {
    e.preventDefault()
    setError(null)
    try {
      await call('POST', '/password', { current, password })
      setCurrent('')
      setPassword('')
      say(t('settings:passwordChanged'))
    } catch (err) {
      setError(err)
    }
  }
  return (
    <form onSubmit={send}>
      <input type="text" name="username" autoComplete="username" value="workbench" readOnly hidden />
      <Field label={t('settings:currentPassword')}>{(id) => <input id={id} type="password" autoComplete="current-password" required value={current} onChange={(e) => setCurrent(e.target.value)} />}</Field>
      <Field label={t('welcome:newPassword')} hint={t('settings:newPasswordHint')}>
        {(id) => <input id={id} type="password" autoComplete="new-password" minLength={10} required value={password} onChange={(e) => setPassword(e.target.value)} />}
      </Field>
      <ErrorText error={error} />
      <button>{t('settings:changePassword')}</button>
    </form>
  )
}

export function Settings({ version, signedOut }: { version: string; signedOut: () => void }) {
  const [look, setLook] = useState(theme())
  const say = useToast()
  return (
    <Shell>
      <h1>{t('common:settings')}</h1>
      <div className="cards">
        <section>
          <h2>{t('settings:backup')}</h2>
          <p>{t('settings:backupHint')}</p>
          <a className="btn" href="/api/backup" download>
            {t('settings:downloadBackup')}
          </a>
          <p className="small">{t('settings:restoreHint')}</p>
          <code>{RESTORE}</code>
        </section>
        <SpeechSettings />
        <WordList />
        <section>
          <h2>{t('settings:look')}</h2>
          <div className="choice" role="group" aria-label={t('settings:look')}>
            {THEMES.map((x) => (
              <button
                key={x}
                className="quiet"
                aria-pressed={x === look}
                onClick={() => {
                  setTheme(x)
                  setLook(x)
                }}
              >
                {t(`settings:theme_${x}`)}
              </button>
            ))}
          </div>
        </section>
        <section>
          <h2>{t('welcome:password')}</h2>
          <Password />
        </section>
        <section>
          <h2>{t('settings:about')}</h2>
          <p>{t('settings:version', { version })}</p>
          <p className="small">{t('settings:license')}</p>
          <button className="quiet" onClick={() => call('POST', '/logout').then(signedOut, say)}>
            {t('settings:signOut')}
          </button>
        </section>
      </div>
    </Shell>
  )
}
