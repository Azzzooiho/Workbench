// SPDX-License-Identifier: AGPL-3.0-or-later
import { Fragment, useCallback, useEffect, useRef, useState, type DragEvent, type ReactNode } from 'react'
import { call, Problem, upload, type Part, type Project } from '../api'
import { Bar, Dialog, ErrorText, Icon, Link, Shell, Trouble, Wait } from '../components/bits'
import { AddFiles } from '../components/AddFiles'
import { ProjectNotes } from '../components/Notes'
import { PartPanel } from '../components/PartPanel'
import { PlaceBar } from '../components/PlaceBar'
import { ProjectOptions } from '../components/ProjectOptions'
import { useToast } from '../components/useToast'
import { num, t, time } from '../lib/i18n'
import { dropped } from '../lib/importing'
import { cost, counts, isSolid, moveOne, nextPart, summary, type StateName } from '../lib/progress'
import { onTheme } from '../lib/theme'
import { Ghost } from '../scene/Ghost'

type Dropped = { file: File; path: string }[]

function NextStep({ project, save }: { project: Project; save: (text: string) => Promise<void> }) {
  const [text, setText] = useState(project.nextStep)
  const changed = text.trim() !== project.nextStep
  return (
    <form
      className="step"
      onSubmit={(e) => {
        e.preventDefault()
        void save(text)
      }}
    >
      <label className="small" htmlFor="step">
        {t('project:nextStep')}
      </label>
      <div className="line">
        <input id="step" value={text} maxLength={300} placeholder={t('project:nextStepPlaceholder')} onChange={(e) => setText(e.target.value)} />
        {changed && <button>{t('common:save')}</button>}
      </div>
    </form>
  )
}

const GROUPS: StateName[] = ['printing', 'todo', 'printed', 'fitted']
/** A part stands where its least finished piece is; one that is printing comes first. */
function group(p: Part): StateName {
  const c = counts(p)
  return GROUPS.find((g) => c[g] > 0) ?? 'todo'
}

function PartList({ parts, selected, pick }: { parts: Part[]; selected: number; pick: (id: number) => void }) {
  return GROUPS.map((g) => {
    const list = parts.filter((p) => group(p) === g)
    if (!list.length) return null
    return (
      <section key={g}>
        <h3>{t(`project:group_${g}`)}</h3>
        {list.map((p) => {
          const c = counts(p)
          return (
            <button key={p.id} id={`part-${p.id}`} className="row" aria-pressed={p.id === selected} onClick={() => pick(p.id)}>
              <Icon state={g} />
              <span>
                {p.name}
                {p.placements.length < p.quantity && <em>{t('project:noPlace')}</em>}
              </span>
              <span>{p.quantity > 1 ? t('project:someOf', { solid: c.printed + c.fitted, all: p.quantity }) : p.material}</span>
            </button>
          )
        })}
      </section>
    )
  })
}

export default function ProjectPage({ id, first }: { id: number; first: number }) {
  const say = useToast()
  const [project, setProject] = useState<Project | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [noView, setNoView] = useState<unknown>(null)
  const [selected, setSelected] = useState(first)
  const [notes, setNotes] = useState<number | null>(null)
  const [adding, setAdding] = useState<Dropped | true | null>(null)
  const [placing, setPlacing] = useState<{ part: number; i: number } | null>(null)
  const [options, setOptions] = useState(false)
  const [over, setOver] = useState(false)
  const [ghost, setGhost] = useState<Ghost | null>(null)
  const pictured = useRef('')

  const load = useCallback(async () => {
    try {
      const p = await call<Project>('GET', `/projects/${id}`)
      setProject(p)
      setError(null)
      setSelected((s) => (p.parts.some((x) => x.id === s) ? s : (nextPart(p)?.id ?? p.parts[0]?.id ?? 0)))
    } catch (e) {
      setError(e)
    }
  }, [id])
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the state is set once the server has answered
    void load()
    // Another device may have changed something in the meantime.
    const back = () => {
      if (document.visibilityState === 'visible') void load()
    }
    document.addEventListener('visibilitychange', back)
    return () => document.removeEventListener('visibilitychange', back)
  }, [load])

  const stage = useCallback((el: HTMLDivElement | null) => {
    if (!el) return
    let g: Ghost
    try {
      g = new Ghost(el)
    } catch (e) {
      setNoView(new Problem('no_webgl', String(e)))
      return
    }
    setGhost(g)
    const stop = onTheme(() => g.repaint())
    return () => {
      stop()
      setGhost(null)
      g.dispose()
    }
  }, [])

  useEffect(() => {
    if (!ghost) return
    ghost.listen({
      onPick: (part) => {
        setSelected(part)
        document.getElementById(`part-${part}`)?.scrollIntoView({ block: 'nearest' })
      },
    })
  }, [ghost])

  // Show the parts, and once nothing changes for a moment, take the pictures for the home page.
  useEffect(() => {
    if (!ghost || !project) return
    let live = true
    let timer = 0
    ghost.show(project.parts, selected).then(
      () => {
        const key = JSON.stringify(project.parts.map((p) => [p.printing, p.printed, p.fitted, p.quantity, p.color, p.material, p.placements, p.versions[0]?.viewId]))
        const fresh = pictured.current === '' && project.pictures.dark !== undefined
        if (fresh) pictured.current = key
        if (!live || pictured.current === key) return
        timer = window.setTimeout(() => {
          const pics = ghost.pictures()
          if (!pics) return
          pictured.current = key
          void Promise.all([upload(id, 'picture', 'light', pics.light), upload(id, 'picture', 'dark', pics.dark)]).catch(() => (pictured.current = '-'))
        }, 1500)
      },
      (e: unknown) => live && setNoView(e),
    )
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [ghost, project, selected, id])

  /** Shows a change at once, then saves it; when that fails, goes back to what is saved. */
  const change = useCallback(
    async (part: Part, fields: Partial<Part>) => {
      setProject((p) => p && { ...p, parts: p.parts.map((x) => (x.id === part.id ? { ...x, ...fields } : x)) })
      try {
        await call('PATCH', `/parts/${part.id}`, fields)
      } catch (e) {
        say(e)
        await load()
      }
    },
    [load, say],
  )
  const changeProject = async (fields: { nextStep?: string; nextPart?: number }) => {
    try {
      await call('PATCH', `/projects/${id}`, fields)
      setProject((p) => p && { ...p, ...fields })
    } catch (e) {
      say(e)
    }
  }

  if (error && !project) return <Trouble error={error} retry={() => void load()} />
  if (!project) return <Wait />

  const s = summary(project.parts)
  const next = nextPart(project)
  const part = project.parts.find((p) => p.id === selected)

  const move = (to: StateName) => {
    const after = part && moveOne(part, to)
    if (!after) return
    const old = { printing: part.printing, printed: part.printed, fitted: part.fitted }
    void change(part, { printing: after.printing, printed: after.printed, fitted: after.fitted })
    const now = summary(project.parts.map((p) => (p.id === part.id ? after : p)))
    const all = now.left === 0 && s.left > 0 && isSolid(to)
    say(all ? t('project:allDone', { name: project.name }) : t(part.quantity > 1 ? `project:movedOne_${to}` : `project:moved_${to}`, { name: part.name }), () => void change(after, old))
  }

  const drop = {
    onDragOver: (e: DragEvent) => {
      if (!e.dataTransfer.types.includes('Files')) return
      e.preventDefault()
      setOver(true)
    },
    onDragLeave: (e: DragEvent) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false)
    },
    onDrop: (e: DragEvent) => {
      e.preventDefault()
      setOver(false)
      if (!adding && !placing) dropped(e.dataTransfer).then(setAdding, say)
    },
  }
  // The dialogs stay in one spot of the page: adding the first files changes
  // everything around them, and they must keep what they were doing.
  const page = (className: string, content: ReactNode) => (
    <div {...drop} className={className}>
      <Fragment key={className}>{content}</Fragment>
      {over && <div className="over">{t('project:dropHere')}</div>}
      {adding && <AddFiles project={project} files={adding === true ? null : adding} close={() => setAdding(null)} added={load} />}
      {notes !== null && (
        <Dialog title={project.parts.find((p) => p.id === notes)?.name ?? t('notes:count', { n: project.notes })} close={() => setNotes(null)}>
          <div className="body">
            <ProjectNotes project={project} part={notes} reload={load} />
          </div>
        </Dialog>
      )}
      {options && <ProjectOptions project={project} close={() => setOptions(false)} changed={load} />}
    </div>
  )

  if (!project.parts.length)
    return page(
      'page',
      <Shell>
          <div className="title">
            <h1>{project.name}</h1>
            <button className="quiet" onClick={() => setOptions(true)}>
              {t('project:options')}
            </button>
          </div>
          <NextStep project={project} save={(nextStep) => changeProject({ nextStep: nextStep.trim() })} />
          <section className="dropzone">
            <h2>{t('project:noFiles')}</h2>
            <p>{t('project:noFilesHint')}</p>
            <button className="quiet" onClick={() => setAdding(true)}>{t('project:add')}</button>
          </section>
          <section className="newnote">
            <h2>{t('common:notes')}</h2>
            <ProjectNotes project={project} part={0} reload={load} />
          </section>
      </Shell>,
    )

  return page(
    'stage',
    <>
      <main className="view" ref={stage} aria-label={t('project:view')}>
        <div className="head">
          <Link className="btn" to="/">
            {t('project:back')}
          </Link>
          <h1>{project.name}</h1>
          <p>{t('common:printedOf', { solid: s.solid, count: s.all })}</p>
        </div>
        {noView ? (
          <div className="noview">
            <ErrorText error={noView} />
          </div>
        ) : (
          !placing && (
            <div className="tip">
              <span>{t('project:tip')}</span>
              <button className="link" onClick={() => ghost?.aim()}>
                {t('project:showAll')}
              </button>
            </div>
          )
        )}
      </main>
      <aside className="side">
        {placing && ghost ? (
          <PlaceBar
            ghost={ghost}
            part={project.parts.find((p) => p.id === placing.part)!}
            i={placing.i}
            close={(placements) => {
              const p = project.parts.find((x) => x.id === placing.part)!
              setPlacing(null)
              if (placements) void change(p, { placements })
            }}
          />
        ) : (
          <>
            <div className="next">
              <p className="small">{t('project:printNext')}</p>
              <h2>{next ? next.name : s.left ? t('home:lastPrinting') : t('home:allPrinted')}</h2>
              {next && next.id !== selected && (
                <button className="link" onClick={() => setSelected(next.id)}>
                  {t('project:showPart')}
                </button>
              )}
              <Bar percent={s.percent} />
              <p className="small">
                {s.left ? t(s.guess ? 'project:leftGuess' : 'project:left', { count: s.left, time: time(s.hours), grams: num(s.grams) }) : t('project:nothingLeft')}
              </p>
            </div>
            <div className="list">
              <PartList parts={project.parts} selected={selected} pick={setSelected} />
              <div className="acts">
                <button className="quiet" onClick={() => setNotes(0)}>
                  {t('notes:count', { n: project.notes })}
                </button>
                <button className="quiet" onClick={() => setAdding(true)}>
                  {t('project:add')}
                </button>
                <button className="quiet" onClick={() => setOptions(true)}>
                  {t('project:options')}
                </button>
              </div>
              <NextStep project={project} save={(nextStep) => changeProject({ nextStep: nextStep.trim() })} />
            </div>
            {part && (
              <PartPanel
                key={part.id}
                project={project}
                part={part}
                cost={cost(part)}
                isNext={next?.id === part.id}
                move={move}
                notes={() => setNotes(part.id)}
                change={(f) => change(part, f)}
                makeNext={() => void changeProject({ nextPart: part.id }).then(() => say(t('project:isNext', { name: part.name })))}
                place={ghost ? (i) => setPlacing({ part: part.id, i }) : null}
                reload={load}
              />
            )}
          </>
        )}
      </aside>
    </>,
  )
}
