// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect, useState, type FormEvent } from 'react'
import { call, type Speech, type Word } from '../api'
import { num, t } from '../lib/i18n'
import { Dialog, ErrorText, Field } from './bits'

const gb = (bytes: number) => num(bytes / 1e9)

/** Speech to text: what it costs before it is switched on, and how it goes. */
export function SpeechSettings() {
  const [s, setS] = useState<Speech | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [asking, setAsking] = useState<'' | 'on' | 'off'>('')
  const moving = s?.state === 'downloading' || (s?.waiting ?? 0) > 0
  useEffect(() => {
    const load = () => void call<Speech>('GET', '/speech').then(setS, setError)
    load()
    const again = moving ? setInterval(load, 2000) : 0
    return () => clearInterval(again)
  }, [moving])
  const turn = async (on: boolean) => {
    setAsking('')
    setError(null)
    try {
      setS(await call<Speech>('POST', '/speech', { on }))
    } catch (e) {
      setError(e)
    }
  }
  return (
    <section>
      <h2>{t('speech:title')}</h2>
      <p>{t('speech:hint')}</p>
      {s?.state === 'off' && <button onClick={() => setAsking('on')}>{t('speech:turnOn')}</button>}
      {s?.state === 'downloading' && (
        <>
          <p role="status">{t('speech:downloading', { done: num(s.done / 1e6), total: num(s.total / 1e6) })}</p>
          <progress max={s.total} value={s.done} aria-label={t('speech:title')} />
          <button className="quiet" onClick={() => void turn(false)}>
            {t('speech:stop')}
          </button>
        </>
      )}
      {s?.state === 'ready' && (
        <>
          <p role="status">
            <b>{s.tight ? t('speech:tight', { need: gb(s.needMemory), free: gb(s.freeMemory) }) : s.waiting ? t('speech:busy', { count: s.waiting }) : t('speech:ready')}</b>
          </p>
          <button className="quiet" onClick={() => setAsking('off')}>
            {t('speech:turnOff')}
          </button>
        </>
      )}
      {s?.state === 'failed' && (
        <>
          <div className="error" role="alert">
            <p>{t(`speech:failed_${s.error}`, { disk: gb(s.disk + 1e9), free: gb(s.freeDisk) })}</p>
            {s.detail && (
              <details>
                <summary>{t('errors:details')}</summary>
                <code>{s.detail}</code>
              </details>
            )}
          </div>
          <div className="acts">
            <button onClick={() => void turn(true)}>{t('common:tryAgain')}</button>
            <button className="quiet" onClick={() => void turn(false)}>
              {t('speech:leaveOff')}
            </button>
          </div>
        </>
      )}
      <ErrorText error={error} />
      {asking === 'on' && s && (
        <Dialog title={t('speech:turnOn')} close={() => setAsking('')}>
          <div className="body">
            <p>{t('speech:privacy')}</p>
            <dl>
              <dt>{t('speech:download')}</dt>
              <dd>{t('speech:downloadCost', { mb: num(s.total / 1e6) })}</dd>
              <dt>{t('speech:disk')}</dt>
              <dd>{t('speech:diskCost', { gb: gb(s.disk), free: gb(s.freeDisk) })}</dd>
              <dt>{t('speech:memory')}</dt>
              <dd>{t('speech:memoryCost', { free: gb(s.freeMemory) })}</dd>
            </dl>
            <p className="small">{t('speech:oneByOne', { need: gb(s.needMemory) })}</p>
            <p className="small">{t('speech:credit')}</p>
            <div className="acts">
              <button onClick={() => void turn(true)}>{t('speech:startDownload')}</button>
              <button className="quiet" onClick={() => setAsking('')}>
                {t('speech:leaveOff')}
              </button>
            </div>
          </div>
        </Dialog>
      )}
      {asking === 'off' && s && (
        <Dialog title={t('speech:turnOff')} close={() => setAsking('')}>
          <div className="body">
            <p>{t('speech:offHint', { gb: gb(s.disk) })}</p>
            <div className="acts">
              <button onClick={() => void turn(false)}>{t('speech:turnOff')}</button>
              <button className="quiet" onClick={() => setAsking('')}>
                {t('common:cancel')}
              </button>
            </div>
          </div>
        </Dialog>
      )}
    </section>
  )
}

/** The owner's own words, for what is always misheard. */
export function WordList() {
  const [list, setList] = useState<Word[]>([])
  const [heard, setHeard] = useState('')
  const [meant, setMeant] = useState('')
  const [error, setError] = useState<unknown>(null)
  useEffect(() => {
    call<Word[]>('GET', '/words').then(setList, setError)
  }, [])
  const set = async (w: Word) => {
    setError(null)
    try {
      setList(await call<Word[]>('POST', '/words', w))
      return true
    } catch (e) {
      setError(e)
      return false
    }
  }
  const save = async (e: FormEvent) => {
    e.preventDefault()
    if (await set({ heard, meant })) {
      setHeard('')
      setMeant('')
    }
  }
  return (
    <section>
      <h2>{t('speech:words')}</h2>
      <p>{t('speech:wordsHint')}</p>
      {list.length > 0 && (
        <ul className="plain">
          {list.map((w) => (
            <li key={w.heard} className="line">
              <span>{t('speech:word', { ...w })}</span>
              <button className="quiet" aria-label={t('speech:removeWord', { word: w.heard })} onClick={() => void set({ heard: w.heard, meant: '' })}>
                {t('speech:remove')}
              </button>
            </li>
          ))}
        </ul>
      )}
      <form onSubmit={(e) => void save(e)}>
        <div className="two">
          <Field label={t('speech:heard')}>{(id) => <input id={id} value={heard} required maxLength={80} onChange={(e) => setHeard(e.target.value)} />}</Field>
          <Field label={t('speech:meant')}>{(id) => <input id={id} value={meant} required maxLength={80} onChange={(e) => setMeant(e.target.value)} />}</Field>
        </div>
        <button className="quiet">{t('speech:addWord')}</button>
      </form>
      <ErrorText error={error} />
    </section>
  )
}
