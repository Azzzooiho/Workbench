// SPDX-License-Identifier: AGPL-3.0-or-later
import { useCallback, useEffect, useRef, useState } from 'react'
import { call, upload, type Note, type Project, type Speech } from '../api'
import { SECURE_ADDRESS } from '../lib/commands'
import { clock, moment, t } from '../lib/i18n'
import { add, forget, newKey, send, useOutbox } from '../lib/outbox'
import { shrink } from '../lib/photo'
import { canRecord, record, type About } from '../lib/recorder'
import { corrected } from '../lib/words'
import { Dialog, ErrorText, Field, Link } from './bits'
import { useToast } from './useToast'

const changed = () => dispatchEvent(new Event('notes-changed'))

function Mic() {
  return (
    <svg viewBox="0 0 24 24" width="38" height="38" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
      <rect x="8.5" y="2.5" width="7" height="12" rx="3.5" fill="currentColor" />
      <path d="M5 11.5a7 7 0 0 0 14 0M12 18.5v3M8.5 21.5h7" />
    </svg>
  )
}

/** Makes notes: speaking first, because hands may be dirty. */
export function NoteMaker({ about }: { about: About }) {
  const say = useToast()
  const [writing, setWriting] = useState(false)
  const [text, setText] = useState('')
  const [photos, setPhotos] = useState<{ blob: Blob; url: string }[]>([])
  const [error, setError] = useState<unknown>(null)
  const sound = useRef<HTMLInputElement>(null)
  const photo = useRef<HTMLInputElement>(null)
  const secure = canRecord()

  const told = (sent: boolean) => say(t(sent ? 'notes:saved' : 'notes:kept'))
  const speak = () => {
    setError(null)
    record(about, told).catch(setError)
  }
  const draft = { ...about, seconds: 0, createdAt: 0 }
  const save = async () => {
    const d = { ...draft, key: newKey(), text: text.trim(), photos: photos.map((p) => p.blob), createdAt: Math.floor(Date.now() / 1000) }
    photos.forEach((p) => URL.revokeObjectURL(p.url))
    setText('')
    setPhotos([])
    setWriting(false)
    told(await add(d))
  }
  const addPhotos = async (files: File[]) => {
    setError(null)
    setWriting(true)
    for (const f of files.slice(0, 20 - photos.length)) {
      try {
        const blob = await shrink(f)
        setPhotos((l) => [...l, { blob, url: URL.createObjectURL(blob) }])
      } catch (e) {
        setError(e)
      }
    }
  }
  return (
    <section className="maker" aria-label={t('notes:new')}>
      <button className="speak" onClick={secure ? speak : () => sound.current?.click()}>
        <Mic />
        {secure ? t('notes:record') : t('notes:chooseRecording')}
      </button>
      {!secure && (
        <details>
          <summary>{t('notes:whyNoMic')}</summary>
          <p>{t('notes:secureHint')}</p>
          <code>{SECURE_ADDRESS}</code>
        </details>
      )}
      <div className="acts">
        <button className="quiet" aria-pressed={writing} onClick={() => setWriting(!writing)}>
          {t('notes:write')}
        </button>
        <button className="quiet" onClick={() => photo.current?.click()}>
          {t('notes:photo')}
        </button>
      </div>
      <input
        ref={sound}
        type="file"
        accept="audio/*"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0]
          e.target.value = ''
          if (f) void add({ ...draft, key: newKey(), text: '', photos: [], sound: f, createdAt: Math.floor(f.lastModified / 1000) }).then(told)
        }}
      />
      <input
        ref={photo}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={(e) => {
          const f = [...(e.target.files ?? [])]
          e.target.value = ''
          if (f.length) void addPhotos(f)
        }}
      />
      {writing && (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void save()
          }}
        >
          <Field label={t('notes:text')}>{(id) => <textarea id={id} rows={3} maxLength={20000} value={text} onChange={(e) => setText(e.target.value)} />}</Field>
          {photos.length > 0 && (
            <div className="photos">
              {photos.map((p, i) => (
                <button key={p.url} type="button" aria-label={t('notes:leaveOut', { n: i + 1 })} onClick={() => setPhotos(photos.filter((x) => x !== p))}>
                  <img src={p.url} alt="" />
                  <span aria-hidden="true">×</span>
                </button>
              ))}
            </div>
          )}
          <button disabled={!text.trim() && !photos.length}>{t('notes:save')}</button>
        </form>
      )}
      <ErrorText error={error} />
    </section>
  )
}

/** Notes that are only on this device so far. */
export function Unsent({ project }: { project?: number }) {
  const list = useOutbox().filter((d) => !project || d.project === project)
  const [sure, setSure] = useState('')
  if (!list.length) return null
  return (
    <section className="unsent" aria-label={t('notes:unsent')}>
      <h3>{t('notes:unsent')}</h3>
      {list.map((d) => (
        <div key={d.key} className="note">
          <p className="small">
            {d.about}, {moment(d.createdAt)}
          </p>
          {d.text && <p>{d.text}</p>}
          {d.sound && <Local blob={d.sound} />}
          {d.sending ? (
            <p role="status">{t('notes:sending')}</p>
          ) : (
            <>
              {d.error ? <ErrorText error={d.error} /> : null}
              <div className="acts">
                <button onClick={() => void send(d.key)}>{t('notes:sendAgain')}</button>
                <button className="quiet" onClick={() => (sure === d.key ? void forget(d.key) : setSure(d.key))}>
                  {sure === d.key ? t('notes:throwSure') : t('notes:throwAway')}
                </button>
              </div>
            </>
          )}
        </div>
      ))}
    </section>
  )
}

function Local({ blob }: { blob: Blob }) {
  const ref = useRef<HTMLAudioElement>(null)
  useEffect(() => {
    const url = URL.createObjectURL(blob)
    if (ref.current) ref.current.src = url
    return () => URL.revokeObjectURL(url)
  }, [blob])
  return <audio ref={ref} controls />
}

/** Loads notes, and again whenever something may have changed. */
function useNotes(query: string) {
  const [notes, setNotes] = useState<Note[] | null>(null)
  const [speech, setSpeech] = useState<Speech | null>(null)
  const [error, setError] = useState<unknown>(null)
  const waiting = notes?.some((n) => n.speech === 'waiting') ?? false
  useEffect(() => {
    let live = true
    const load = () => {
      Promise.all([call<Note[]>('GET', `/notes?${query}`), call<Speech>('GET', '/speech')]).then(
        ([n, s]) => {
          if (!live) return
          setNotes(n)
          setSpeech(s)
          setError(null)
        },
        (e: unknown) => live && setError(e),
      )
    }
    const first = setTimeout(load, 0)
    const again = waiting ? setInterval(load, 3000) : 0
    addEventListener('notes-changed', load)
    return () => {
      live = false
      clearTimeout(first)
      clearInterval(again)
      removeEventListener('notes-changed', load)
    }
  }, [query, waiting])
  return { notes, speech, error }
}

/** What is known about the text of a recording. */
function SpeechState({ note, speech, edit }: { note: Note; speech: Speech; edit: () => void }) {
  const say = useToast()
  const [busy, setBusy] = useState(false)
  if (note.text || !note.sound) return null
  const again = async () => {
    setBusy(true)
    try {
      const { decode } = await import('../lib/wav')
      const r = await fetch(`/api/files/${note.sound}`)
      const { wav } = await decode(await r.blob())
      await call('PATCH', `/notes/${note.id}`, { speech: await upload(note.project, 'speech', 'speech.wav', wav) })
      changed()
    } catch (e) {
      say(e)
    }
    setBusy(false)
  }
  const waiting = note.speech === 'waiting'
  const key = !waiting ? note.speech || 'none' : speech.state === 'off' ? 'off' : speech.working === note.id ? 'working' : speech.state !== 'ready' ? 'notReady' : speech.tight ? 'tight' : 'waiting'
  return (
    <div className="heard">
      <p className="small" role="status">
        {t(`notes:speech_${key}`)}
      </p>
      {!waiting && (
        <div className="acts">
          {speech.state !== 'off' && (
            <button className="quiet" disabled={busy} onClick={() => void again()}>
              {t('notes:toText')}
            </button>
          )}
          <button className="quiet" onClick={edit}>
            {t('notes:typeIt')}
          </button>
        </div>
      )}
    </div>
  )
}

function NoteCard({ note, speech, projects, where }: { note: Note; speech: Speech; projects: Project[]; where: 'all' | 'project' | 'part' }) {
  const say = useToast()
  const [edit, setEdit] = useState(false)
  const [learn, setLearn] = useState<{ heard: string; meant: string } | null>(null)
  const place = [where === 'all' ? note.projectName : '', where === 'part' ? '' : note.partName].filter(Boolean).join(', ')
  return (
    <article className="note">
      <p className="small">
        {where === 'all' ? <Link to={`/project/${note.project}${note.part ? `/${note.part}` : ''}`}>{place}</Link> : place}
        {place && ' · '}
        <time dateTime={new Date(note.createdAt * 1000).toISOString()}>{moment(note.createdAt)}</time>
      </p>
      {note.text && <p className="words">{note.text}</p>}
      <SpeechState note={note} speech={speech} edit={() => setEdit(true)} />
      {learn && (
        <div className="learn">
          <p>{t('notes:learn', learn)}</p>
          <div className="acts">
            <button
              onClick={() => {
                setLearn(null)
                call('POST', '/words', learn).then(() => say(t('notes:learned')), say)
              }}
            >
              {t('notes:learnYes')}
            </button>
            <button className="quiet" onClick={() => setLearn(null)}>
              {t('notes:learnNo')}
            </button>
          </div>
        </div>
      )}
      {note.sound > 0 && <audio controls preload="none" src={`/api/files/${note.sound}`} aria-label={t('notes:play', { time: clock(note.seconds) })} />}
      {note.photos.length > 0 && (
        <div className="photos">
          {note.photos.map((p, i) => (
            <a key={p} href={`/api/files/${p}`} target="_blank" rel="noreferrer">
              <img src={`/api/files/${p}`} alt={t('notes:photoN', { n: i + 1 })} loading="lazy" />
            </a>
          ))}
        </div>
      )}
      <button className="link" onClick={() => setEdit(true)}>
        {t('notes:change')}
      </button>
      {edit && <EditNote note={note} project={projects.find((p) => p.id === note.project)} close={() => setEdit(false)} learn={setLearn} />}
    </article>
  )
}

function EditNote({ note, project, close, learn }: { note: Note; project: Project | undefined; close: () => void; learn: (w: { heard: string; meant: string } | null) => void }) {
  const [text, setText] = useState(note.text)
  const [part, setPart] = useState(note.part)
  const [error, setError] = useState<unknown>(null)
  const [deleting, setDeleting] = useState(false)
  const run = async (f: () => Promise<unknown>) => {
    setError(null)
    try {
      await f()
      changed()
      close()
    } catch (e) {
      setError(e)
    }
  }
  return (
    <Dialog title={t('notes:change')} close={close}>
      <form
        className="body"
        onSubmit={(e) => {
          e.preventDefault()
          void run(async () => {
            await call('PATCH', `/notes/${note.id}`, { text, part })
            if (note.speech === 'done') learn(corrected(note.text, text))
          })
        }}
      >
        <Field label={t('notes:text')}>{(id) => <textarea id={id} rows={6} maxLength={20000} value={text} onChange={(e) => setText(e.target.value)} />}</Field>
        {project && project.parts.length > 0 && <PartPicker project={project} part={part} pick={setPart} />}
        <ErrorText error={error} />
        {deleting ? (
          <div className="danger">
            <p>{t('notes:deleteHint')}</p>
            <div className="acts">
              <button type="button" className="bad" onClick={() => void run(() => call('DELETE', `/notes/${note.id}`))}>
                {t('notes:deleteNow')}
              </button>
              <button type="button" className="quiet" onClick={() => setDeleting(false)}>
                {t('part:keep')}
              </button>
            </div>
          </div>
        ) : (
          <div className="acts">
            <button>{t('common:save')}</button>
            <button type="button" className="quiet" onClick={() => setDeleting(true)}>
              {t('notes:delete')}
            </button>
          </div>
        )}
      </form>
    </Dialog>
  )
}

export function PartPicker({ project, part, pick }: { project: Project; part: number; pick: (id: number) => void }) {
  return (
    <Field label={t('notes:part')}>
      {(id) => (
        <select id={id} value={part} onChange={(e) => pick(+e.target.value)}>
          <option value={0}>{t('notes:wholeProject')}</option>
          {project.parts.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      )}
    </Field>
  )
}

export function NoteList({ query, projects, where, empty }: { query: string; projects: Project[]; where: 'all' | 'project' | 'part'; empty: string }) {
  const { notes, speech, error } = useNotes(query)
  if (error && !notes) return <ErrorText error={error} />
  if (!notes || !speech) return <p role="status">{t('common:loading')}</p>
  if (!notes.length) return <p>{empty}</p>
  return (
    <div className="notes">
      {notes.map((n) => (
        <NoteCard key={n.id} note={n} speech={speech} projects={projects} where={where} />
      ))}
    </div>
  )
}

/** The notes of a project, or of one of its parts. */
export function ProjectNotes({ project, part, reload }: { project: Project; part: number; reload: () => Promise<void> }) {
  const p = project.parts.find((x) => x.id === part)
  const refresh = useCallback(() => void reload(), [reload])
  useEffect(() => {
    addEventListener('notes-changed', refresh)
    return () => removeEventListener('notes-changed', refresh)
  }, [refresh])
  return (
    <>
      <NoteMaker about={{ project: project.id, part, about: p ? `${project.name}, ${p.name}` : project.name }} />
      <Unsent project={project.id} />
      <NoteList query={p ? `part=${part}` : `project=${project.id}`} projects={[project]} where={p ? 'part' : 'project'} empty={p ? t('notes:nonePart', { name: p.name }) : t('notes:noneProject')} />
    </>
  )
}
