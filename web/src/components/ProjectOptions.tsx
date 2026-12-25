// SPDX-License-Identifier: AGPL-3.0-or-later
import { useState } from 'react'
import { call, type Project } from '../api'
import { t } from '../lib/i18n'
import { go } from '../lib/route'
import { Dialog, ErrorText, Field } from './bits'
import { useToast } from './useToast'

export function ProjectOptions({ project, close, changed }: { project: Project; close: () => void; changed: () => Promise<void> }) {
  const say = useToast()
  const [name, setName] = useState(project.name)
  const [typed, setTyped] = useState('')
  const [error, setError] = useState<unknown>(null)
  const run = async (f: () => Promise<unknown>) => {
    setError(null)
    try {
      await f()
    } catch (e) {
      setError(e)
    }
  }
  return (
    <Dialog title={t('project:options')} close={close}>
      <div className="body">
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void run(async () => {
              await call('PATCH', `/projects/${project.id}`, { name })
              await changed()
              close()
            })
          }}
        >
          <Field label={t('home:name')}>
            {(id) => (
              <div className="line">
                <input id={id} value={name} required maxLength={120} onChange={(e) => setName(e.target.value)} />
                <button disabled={!name.trim() || name === project.name}>{t('options:rename')}</button>
              </div>
            )}
          </Field>
        </form>
        <section>
          <h3>{t('options:download')}</h3>
          <p>{t('options:downloadHint')}</p>
          <a className="btn quiet" href={`/api/projects/${project.id}/download`} download>
            {t('options:downloadNow')}
          </a>
        </section>
        <section>
          <h3>{project.archivedAt ? t('options:reopen') : t('options:archive')}</h3>
          <p>{project.archivedAt ? t('options:reopenHint') : t('options:archiveHint')}</p>
          <button
            className="quiet"
            onClick={() =>
              void run(async () => {
                await call('PATCH', `/projects/${project.id}`, { archived: !project.archivedAt })
                say(t(project.archivedAt ? 'options:reopened' : 'options:archived', { name: project.name }))
                go('/')
              })
            }
          >
            {project.archivedAt ? t('options:reopenNow') : t('options:archiveNow')}
          </button>
        </section>
        <details>
          <summary>{t('options:delete')}</summary>
          <form
            className="danger"
            onSubmit={(e) => {
              e.preventDefault()
              void run(async () => {
                await call('DELETE', `/projects/${project.id}`, { name: typed })
                say(t('options:deleted', { name: project.name }))
                go('/')
              })
            }}
          >
            <p>{t('options:deleteHint', { count: project.parts.length })}</p>
            <Field label={t('options:typeName', { name: project.name })}>{(id) => <input id={id} value={typed} autoComplete="off" onChange={(e) => setTyped(e.target.value)} />}</Field>
            <button className="bad" disabled={typed !== project.name}>
              {t('options:deleteNow')}
            </button>
          </form>
        </details>
        <ErrorText error={error} />
      </div>
    </Dialog>
  )
}
