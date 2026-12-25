// SPDX-License-Identifier: AGPL-3.0-or-later
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { call, type Project } from '../api'
import { Bar, ErrorText, Link, Top, Trouble, Wait } from '../components/bits'
import { Scene } from '../components/Scene'
import { t } from '../lib/i18n'
import { nextPart, summary } from '../lib/progress'
import { go } from '../lib/route'

function NewProject() {
  const [name, setName] = useState('')
  const [error, setError] = useState<unknown>(null)
  const [busy, setBusy] = useState(false)
  const file = useRef<HTMLInputElement>(null)
  const make = async (f: () => Promise<{ id: number }>) => {
    setBusy(true)
    setError(null)
    try {
      go(`/project/${(await f()).id}`)
    } catch (e) {
      setError(e)
      setBusy(false)
    }
  }
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (name.trim()) void make(() => call('POST', '/projects', { name }))
  }
  return (
    <section className="newp" aria-label={t('home:new')}>
      <h2>{t('home:new')}</h2>
      <form onSubmit={submit}>
        <input aria-label={t('home:name')} placeholder={t('home:namePlaceholder')} value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
        <button disabled={busy || !name.trim()}>{t('home:create')}</button>
      </form>
      <button className="link" disabled={busy} onClick={() => file.current?.click()}>
        {busy ? t('home:opening') : t('home:openFile')}
      </button>
      <input
        ref={file}
        type="file"
        accept=".zip"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0]
          e.target.value = ''
          if (f) void make(() => call('POST', '/projects/import', undefined, f))
        }}
      />
      <ErrorText error={error} />
    </section>
  )
}

/** The next thing to do, in the owner's own words or else from the parts. */
function Next({ p }: { p: Project }) {
  const s = summary(p.parts)
  const n = nextPart(p)
  if (p.nextStep) return <>{p.nextStep}</>
  if (n) return <>{t('home:printNext', { name: n.name })}</>
  if (s.left) return <>{t('home:lastPrinting')}</>
  return <>{s.all ? t('home:allPrinted') : t('home:nothingYet')}</>
}

function Picture({ p }: { p: Project }) {
  const { light, dark } = p.pictures
  if (!light || !dark) return <span className="initial" aria-hidden="true">{[...p.name][0]?.toUpperCase()}</span>
  return (
    <>
      <img className="on-light" alt="" src={`/api/files/${light}`} />
      <img className="on-dark" alt="" src={`/api/files/${dark}`} />
    </>
  )
}

function Progress({ p }: { p: Project }) {
  const s = summary(p.parts)
  if (!s.all) return null
  return (
    <>
      <Bar percent={s.percent} />
      <p>{t('common:printedOf', { solid: s.solid, count: s.all })}</p>
    </>
  )
}

const Card = ({ p }: { p: Project }) => (
  <Link className="pcard" to={`/project/${p.id}`}>
    <div className="pic">
      <Picture p={p} />
    </div>
    <div className="t">
      <h2>{p.name}</h2>
      <Progress p={p} />
      <p className="small">
        <Next p={p} />
      </p>
    </div>
  </Link>
)

export function Home() {
  const [list, setList] = useState<Project[] | null>(null)
  const [error, setError] = useState<unknown>(null)
  const load = useCallback(() => {
    call<Project[]>('GET', '/projects').then(
      (l) => {
        setList(l)
        setError(null)
      },
      (e: unknown) => setError(e),
    )
  }, [])
  useEffect(load, [load])
  if (error) return <Trouble error={error} retry={load} />
  if (!list) return <Wait />
  const active = list.filter((p) => !p.archivedAt)
  const archived = list.filter((p) => p.archivedAt)
  const [first, ...rest] = active
  return (
    <>
      <div className="bench">
        <Scene />
        <Top />
        {first && (
          <div className="hero" aria-hidden="true" onClick={() => go(`/project/${first.id}`)}>
            <Picture p={first} />
          </div>
        )}
        <div className="say">
          <h1>{first ? first.name : t('home:empty')}</h1>
          {first ? (
            <>
              <Progress p={first} />
              <p>
                <span className="small">{t('home:next')}</span>
                <br />
                <b>
                  <Next p={first} />
                </b>
              </p>
              <Link className="btn" to={`/project/${first.id}`}>
                {t('home:continue')}
              </Link>
            </>
          ) : (
            <p>{t('home:emptyHint')}</p>
          )}
        </div>
      </div>
      <main className="wrap">
        <div className="shelf">
          {rest.map((p) => (
            <Card key={p.id} p={p} />
          ))}
          <NewProject />
        </div>
        {archived.length > 0 && (
          <details className="archive">
            <summary>{t('home:archived', { count: archived.length })}</summary>
            <div className="shelf">
              {archived.map((p) => (
                <Card key={p.id} p={p} />
              ))}
            </div>
          </details>
        )}
      </main>
    </>
  )
}
