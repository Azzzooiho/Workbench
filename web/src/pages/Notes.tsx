// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect, useState } from 'react'
import { call, type Project } from '../api'
import { Field, Link, Shell, Trouble, Wait } from '../components/bits'
import { NoteList, NoteMaker, PartPicker, Unsent } from '../components/Notes'
import { t } from '../lib/i18n'

export function Notes() {
  const [projects, setProjects] = useState<Project[] | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [about, setAbout] = useState({ project: 0, part: 0 })
  const [typed, setTyped] = useState('')
  const [words, setWords] = useState('')
  const [tries, setTries] = useState(0)
  useEffect(() => {
    call<Project[]>('GET', '/projects').then(
      (l) => {
        setProjects(l)
        setError(null)
        const first = l.find((p) => !p.archivedAt) ?? l[0]
        if (first) setAbout({ project: first.id, part: 0 })
      },
      (e: unknown) => setError(e),
    )
  }, [tries])
  useEffect(() => {
    const wait = setTimeout(() => setWords(typed.trim()), 250)
    return () => clearTimeout(wait)
  }, [typed])
  if (error) return <Trouble error={error} retry={() => setTries(tries + 1)} />
  if (!projects) return <Wait />
  const project = projects.find((p) => p.id === about.project)
  const part = project?.parts.find((p) => p.id === about.part)
  return (
    <Shell>
      <h1>{t('common:notes')}</h1>
      {project ? (
        <div className="notebook">
          <div className="newnote">
            <NoteMaker about={{ ...about, about: part ? `${project.name}, ${part.name}` : project.name }} />
            <Field label={t('notes:project')}>
              {(id) => (
                <select id={id} value={about.project} onChange={(e) => setAbout({ project: +e.target.value, part: 0 })}>
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              )}
            </Field>
            {project.parts.length > 0 && <PartPicker project={project} part={about.part} pick={(x) => setAbout({ ...about, part: x })} />}
          </div>
          <div className="found">
            <Unsent />
            <Field label={t('notes:search')} hint={t('notes:searchHint')}>
              {(id) => <input id={id} type="search" value={typed} onChange={(e) => setTyped(e.target.value)} />}
            </Field>
            <NoteList query={words ? `words=${encodeURIComponent(words)}` : ''} projects={projects} where="all" empty={words ? t('notes:nothingFound') : t('notes:none')} />
          </div>
        </div>
      ) : (
        <div className="empty">
          <p>{t('notes:projectFirst')}</p>
          <Link className="btn" to="/">
            {t('home:new')}
          </Link>
        </div>
      )}
    </Shell>
  )
}
