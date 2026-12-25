// SPDX-License-Identifier: AGPL-3.0-or-later
import { useRef, useState } from 'react'
import { call, Problem, type Part, type Project } from '../api'
import { day, num, t, time } from '../lib/i18n'
import { counts, STATES, type StateName } from '../lib/progress'
import { MATERIALS } from '../model/guess'
import type { Plate } from '../model/sliced'
import { Dialog, ErrorText, Field, Icon } from './bits'
import { NewVersion } from './NewVersion'
import { useToast } from './useToast'

interface Props {
  project: Project
  part: Part
  cost: { hours: number; grams: number; guess: boolean }
  isNext: boolean
  move: (to: StateName) => void
  change: (f: Partial<Part>) => Promise<void>
  makeNext: () => void
  notes: () => void
  place: ((i: number) => void) | null
  reload: () => Promise<void>
}

/** The selected part: its state in one click, the rest behind "Details". */
export function PartPanel({ project, part, cost, isNext, move, change, makeNext, notes, place, reload }: Props) {
  const [open, setOpen] = useState(false)
  const [version, setVersion] = useState(false)
  const c = counts(part)
  const many = part.quantity > 1
  const loose = part.quantity - part.placements.length
  const sums = { material: part.material, time: time(cost.hours), grams: num(cost.grams) }
  return (
    <section className="detail" aria-label={part.name}>
      <div>
        <h2>{part.name}</h2>
        <p className="small">
          {many && t('part:some', { solid: c.printed + c.fitted, all: part.quantity })} {t(cost.guess ? (many ? 'part:guessEach' : 'part:guess') : many ? 'part:costEach' : 'part:cost', sums)}
        </p>
      </div>
      <div className="states" role="group" aria-label={t('part:state')}>
        {STATES.map((s) => (
          <button key={s} aria-pressed={many ? undefined : c[s] > 0} onClick={() => move(s)}>
            <Icon state={s} />
            <span>{t(`part:state_${s}`)}</span>
            {many && <b>{c[s]}</b>}
          </button>
        ))}
      </div>
      {many && <p className="small">{t('part:oneAtATime')}</p>}
      <div className="acts">
        <button className="quiet" onClick={notes}>
          {t('notes:count', { n: part.notes })}
        </button>
        {c.todo > 0 && !isNext && (
          <button className="quiet" onClick={makeNext}>
            {t('part:printNext')}
          </button>
        )}
        {place && loose > 0 && (
          <button className="quiet" onClick={() => place(part.placements.length)}>
            {many ? t('part:placeOne', { count: loose }) : t('part:place')}
          </button>
        )}
        <button className="quiet" onClick={() => setOpen(true)}>
          {t('part:details')}
        </button>
      </div>
      {open && (
        <Details
          project={project}
          part={part}
          guess={cost}
          close={() => setOpen(false)}
          change={change}
          reload={reload}
          newVersion={() => {
            setOpen(false)
            setVersion(true)
          }}
          place={
            place &&
            ((i) => {
              setOpen(false)
              place(i)
            })
          }
        />
      )}
      {version && <NewVersion project={project} part={part} close={() => setVersion(false)} added={reload} />}
    </section>
  )
}

interface DetailsProps extends Pick<Props, 'project' | 'part' | 'change' | 'reload' | 'place'> {
  guess: Props['cost']
  close: () => void
  newVersion: () => void
}

const typed = (s: string) => Math.max(0, parseFloat(s.replace(',', '.')) || 0)
const shown = (n: number) => (n ? String(+n.toFixed(2)) : '')

function Details({ part, guess, close, change, reload, newVersion, place }: DetailsProps) {
  const say = useToast()
  const [name, setName] = useState(part.name)
  const [material, setMaterial] = useState(part.material)
  const [color, setColor] = useState(part.color)
  const [quantity, setQuantity] = useState(String(part.quantity))
  const [hours, setHours] = useState(shown(part.hours))
  const [grams, setGrams] = useState(shown(part.grams))
  const [source, setSource] = useState(part.source)
  const [plates, setPlates] = useState<Plate[]>([])
  const [error, setError] = useState<unknown>(null)
  const [deleting, setDeleting] = useState(false)
  const file = useRef<HTMLInputElement>(null)
  const n = Math.max(1, Math.min(500, Math.round(+quantity) || 1))
  const busy = part.printing + part.printed + part.fitted

  const readFile = async (f: File) => {
    setError(null)
    setPlates([])
    try {
      const { readSliced } = await import('../model/sliced')
      const found = readSliced(new Uint8Array(await f.arrayBuffer()))
      if (!found.length) throw new Problem('no_slice_info')
      setPlates(found)
    } catch (e) {
      setError(e instanceof Problem ? e : new Problem('unreadable', String(e)))
    }
  }
  const usePlate = (p: Plate, pieces: number) => {
    setHours(shown(p.hours / pieces))
    setGrams(shown(p.grams / pieces))
    if (p.material) setMaterial(MATERIALS.find((m) => m.toLowerCase() === p.material.toLowerCase()) ?? p.material.slice(0, 40))
    setSource('sliced')
    setPlates([])
  }
  const save = async () => {
    const h = typed(hours)
    const g = typed(grams)
    await change({ name, material, color, quantity: n, hours: h, grams: g, source: h || g ? source || 'typed' : '', placements: part.placements.slice(0, n) })
    close()
  }
  const remove = async () => {
    try {
      await call('DELETE', `/parts/${part.id}`)
      close()
      await reload()
      say(t('part:deleted', { name: part.name }))
    } catch (e) {
      setError(e)
    }
  }

  return (
    <Dialog title={part.name} close={close}>
      <form
        className="body"
        onSubmit={(e) => {
          e.preventDefault()
          void save()
        }}
      >
        <Field label={t('part:name')}>{(id) => <input id={id} value={name} required maxLength={120} onChange={(e) => setName(e.target.value)} />}</Field>
        <div className="two">
          <Field label={t('part:quantity')} hint={n < busy ? t('part:tooFew', { count: busy }) : undefined}>
            {(id) => <input id={id} type="number" inputMode="numeric" min={Math.max(1, busy)} max={500} required value={quantity} onChange={(e) => setQuantity(e.target.value)} />}
          </Field>
          <Field label={t('part:material')}>
            {(id) => (
              <select id={id} value={material} onChange={(e) => setMaterial(e.target.value)}>
                {[...new Set([...MATERIALS, material])].map((m) => (
                  <option key={m}>{m}</option>
                ))}
              </select>
            )}
          </Field>
        </div>
        <Field label={t('part:color')} hint={color ? undefined : t('part:colorHint')}>
          {(id) => (
            <div className="line">
              <input id={id} type="color" value={color || '#8a8f98'} onChange={(e) => setColor(e.target.value)} />
              {color && (
                <button type="button" className="quiet" onClick={() => setColor('')}>
                  {t('part:colorReset')}
                </button>
              )}
            </div>
          )}
        </Field>
        <fieldset>
          <legend>{t('part:onePiece')}</legend>
          <div className="two">
            <Field label={t('part:hours')}>
              {(id) => (
                <input
                  id={id}
                  inputMode="decimal"
                  value={hours}
                  placeholder={guess.guess ? num(guess.hours) : ''}
                  onChange={(e) => {
                    setHours(e.target.value)
                    setSource('typed')
                  }}
                />
              )}
            </Field>
            <Field label={t('part:grams')}>
              {(id) => (
                <input
                  id={id}
                  inputMode="decimal"
                  value={grams}
                  placeholder={guess.guess ? num(guess.grams) : ''}
                  onChange={(e) => {
                    setGrams(e.target.value)
                    setSource('typed')
                  }}
                />
              )}
            </Field>
          </div>
          <p className="small">{!typed(hours) && !typed(grams) ? t('part:source_') : t(`part:source_${source || 'typed'}`)}</p>
          <button type="button" className="quiet" onClick={() => file.current?.click()}>
            {t('part:readSliced')}
          </button>
          <input
            ref={file}
            type="file"
            accept=".3mf,.gcode,.g,.gco"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0]
              e.target.value = ''
              if (f) void readFile(f)
            }}
          />
          {plates.map((p) => (
            <PlateRow key={p.plate} plate={p} single={plates.length === 1} use={usePlate} />
          ))}
        </fieldset>
        <ErrorText error={error} />
        <div className="acts">
          <button disabled={n < busy || !name.trim()}>{t('common:save')}</button>
          <button type="button" className="quiet" onClick={close}>
            {t('common:cancel')}
          </button>
        </div>
      </form>
      <div className="body more">
        {place && (
          <details>
            <summary>{t('part:places')}</summary>
            <ul className="plain">
              {part.placements.map((_, i) => (
                <li key={i} className="line">
                  <span>{part.quantity > 1 ? t('part:piece', { n: i + 1 }) : part.name}</span>
                  <button className="quiet" onClick={() => place(i)}>
                    {t('part:moveIt')}
                  </button>
                  <button className="quiet" onClick={() => void change({ placements: part.placements.filter((_, k) => k !== i) })}>
                    {t('part:takeOff')}
                  </button>
                </li>
              ))}
            </ul>
            {part.placements.length === 0 && <p className="small">{t('part:noPlaces')}</p>}
          </details>
        )}
        <details>
          <summary>{t('part:history', { count: part.versions.length })}</summary>
          <ul className="plain">
            {part.versions.map((v) => (
              <li key={v.id} className="line">
                <span>
                  {t('part:version', { n: v.number, date: day(v.createdAt) })}
                  <br />
                  <span className="small">{t('part:size', { x: num(v.size[0]!), y: num(v.size[1]!), z: num(v.size[2]!) })}</span>
                </span>
                <a className="btn quiet" href={`/api/files/${v.fileId}`} download={v.fileName}>
                  {t('part:download')}
                </a>
              </li>
            ))}
          </ul>
          <button className="quiet" onClick={newVersion}>
            {t('part:newVersion')}
          </button>
        </details>
        {deleting ? (
          <div className="danger">
            <p>{t('part:deleteHint', { name: part.name, count: part.versions.length })}</p>
            <div className="acts">
              <button className="bad" onClick={() => void remove()}>
                {t('part:deleteNow')}
              </button>
              <button className="quiet" onClick={() => setDeleting(false)}>
                {t('part:keep')}
              </button>
            </div>
          </div>
        ) : (
          <button className="link" onClick={() => setDeleting(true)}>
            {t('part:delete')}
          </button>
        )}
      </div>
    </Dialog>
  )
}

function PlateRow({ plate, single, use }: { plate: Plate; single: boolean; use: (p: Plate, pieces: number) => void }) {
  const [pieces, setPieces] = useState('1')
  const n = Math.max(1, Math.round(+pieces) || 1)
  return (
    <div className="plate">
      <p>
        <b>{single ? t('part:found') : t('part:plate', { n: plate.plate })}</b> {t('part:plateSays', { time: plate.hours ? time(plate.hours) : '?', grams: plate.grams ? num(plate.grams) : '?' })}
      </p>
      <Field label={t('part:onPlate')} hint={t('part:onPlateHint')}>
        {(id) => <input id={id} type="number" inputMode="numeric" min={1} max={500} value={pieces} onChange={(e) => setPieces(e.target.value)} />}
      </Field>
      <button type="button" onClick={() => use(plate, n)}>
        {t('part:usePlate')}
      </button>
    </div>
  )
}
