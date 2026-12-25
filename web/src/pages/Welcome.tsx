// SPDX-License-Identifier: AGPL-3.0-or-later
import { useState, type FormEvent } from 'react'
import { call } from '../api'
import { ErrorText, Field } from '../components/bits'
import { Scene } from '../components/Scene'
import { RESET_PASSWORD } from '../lib/commands'
import { t } from '../lib/i18n'

export function Welcome({ setup, done }: { setup: boolean; done: () => void }) {
  const [code, setCode] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<unknown>(null)
  const [busy, setBusy] = useState(false)
  const send = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await call('POST', setup ? '/setup' : '/login', setup ? { code, password } : { password })
      done()
    } catch (err) {
      setError(err)
    }
    setBusy(false)
  }
  return (
    <main className="welcome">
      <Scene />
      <form className="say" onSubmit={send}>
        <h1>{setup ? t('welcome:hello') : t('common:app')}</h1>
        {setup && <p>{t('welcome:intro')}</p>}
        {setup && (
          <Field label={t('welcome:code')} hint={t('welcome:codeHint')}>
            {(id) => <input id={id} value={code} onChange={(e) => setCode(e.target.value)} autoComplete="off" autoCapitalize="characters" spellCheck={false} required />}
          </Field>
        )}
        {/* Password managers want a name next to a password. */}
        <input type="text" name="username" autoComplete="username" value="workbench" readOnly hidden />
        <Field label={setup ? t('welcome:newPassword') : t('welcome:password')} hint={setup ? t('welcome:newPasswordHint') : undefined}>
          {(id) => (
            <input id={id} type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete={setup ? 'new-password' : 'current-password'} minLength={setup ? 10 : undefined} required />
          )}
        </Field>
        <ErrorText error={error} />
        <button disabled={busy}>{setup ? t('welcome:start') : t('welcome:signIn')}</button>
        {!setup && (
          <details className="small">
            <summary>{t('welcome:forgot')}</summary>
            <p>{t('welcome:forgotHint')}</p>
            <code>{RESET_PASSWORD}</code>
          </details>
        )}
      </form>
    </main>
  )
}
