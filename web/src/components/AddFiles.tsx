// SPDX-License-Identifier: AGPL-3.0-or-later
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Problem, type Project } from '../api'
import { num, t } from '../lib/i18n'
import { Importer, isOdd, pickedFiles, type Failed, type Found } from '../lib/importing'
import { likelyUnit, nameFrom, quantityIn, UNITS, type Unit } from '../model/guess'
import type { Entry } from '../model/import.worker'
import { Dialog, ErrorText } from './bits'

type Files = { file: File; path: string }[]
type Step =
  | { at: 'pick' }
  | { at: 'busy'; text: string; done: number; all: number }
  | { at: 'choose'; entries: Entry[]; other: number }
  | { at: 'unit'; found: Found[]; failed: Failed[] }
  | { at: 'done'; added: number; loose: number; failed: Failed[] }

const folder = (path: string) => path.split('/').slice(0, -1).join(' / ')

/** Which unit an STL file was drawn in, shown as the size it gives. */
export function UnitChoice({ found, unit, set }: { found: Found[]; unit: Unit; set: (u: Unit) => void }) {
  const first = found[0]!
  return (
    <>
      <p>{t('add:oddSize', { count: found.length, name: first.model.name, size: num(Math.max(...first.model.size)) })}</p>
      <fieldset>
        <legend>{t('add:whichUnit')}</legend>
        {(Object.keys(UNITS) as Unit[]).map((u) => (
          <label key={u} className="check">
            <input type="radio" name="unit" checked={u === unit} onChange={() => set(u)} />
            <span>{t(`add:unit_${u}`, { size: num(Math.max(...first.model.size) * UNITS[u]) })}</span>
          </label>
        ))}
      </fieldset>
    </>
  )
}

export const Working = ({ text, done, all }: { text: string; done: number; all: number }) => (
  <div className="body" role="status">
    <p>{text}</p>
    <progress value={done} max={all || 1} />
    <p className="small">{all > 0 && t('add:count', { done, all })}</p>
  </div>
)

export function AddFiles({ project, files, close, added }: { project: Project; files: Files | null; close: () => void; added: () => Promise<void> }) {
  const [step, setStep] = useState<Step>({ at: 'pick' })
  const [error, setError] = useState<unknown>(null)
  const [ticked, setTicked] = useState<Record<string, boolean>>({})
  const [amount, setAmount] = useState<Record<string, number>>({})
  const [filter, setFilter] = useState('')
  const [unit, setUnit] = useState<Unit>('mm')
  const importer = useRef<Importer | null>(null)
  const before = useRef(project)
  const one = useRef<HTMLInputElement>(null)
  const dir = useRef<HTMLInputElement>(null)
  useEffect(() => () => importer.current?.close(), [])

  const open = useCallback(async (list: Files) => {
    if (!list.length) return
    setError(null)
    setStep({ at: 'busy', text: t('add:looking'), done: 0, all: 0 })
    try {
      importer.current?.close()
      importer.current = new Importer()
      const { found, other } = await importer.current.list(list)
      if (!found.length) throw new Problem('no_models')
      // A few files were picked on purpose; a large kit holds choices.
      setTicked(Object.fromEntries(found.map((f) => [f.key, found.length <= 20])))
      setAmount(Object.fromEntries(found.map((f) => [f.key, quantityIn(f.path)])))
      setStep({ at: 'choose', entries: found, other })
    } catch (e) {
      setError(e instanceof Problem ? e : new Problem('unreadable', String(e)))
      setStep({ at: 'pick' })
    }
  }, [])
  const opened = useRef(false)
  useEffect(() => {
    if (!files || opened.current) return
    opened.current = true
    void open(files)
  }, [files, open])

  const save = async (found: Found[], failed: Failed[], u: number) => {
    setStep({ at: 'busy', text: t('add:saving'), done: 0, all: found.length })
    before.current = project
    try {
      const loose = await importer.current!.add(project, found, u, (done) => setStep({ at: 'busy', text: t('add:saving'), done, all: found.length }))
      await added()
      setStep({ at: 'done', added: found.length, loose, failed })
    } catch (e) {
      setError(e)
      setStep({ at: 'pick' })
    }
  }
  const keep = async () => {
    try {
      await importer.current!.keepPlaces(before.current)
      await added()
      close()
    } catch (e) {
      setError(e)
    }
  }
  const read = async (entries: Entry[]) => {
    const chosen = entries.filter((e) => ticked[e.key]).map((entry) => ({ entry, quantity: amount[entry.key] ?? 1 }))
    const text = t('add:reading')
    setStep({ at: 'busy', text, done: 0, all: chosen.length })
    const { found, failed } = await importer.current!.read(chosen, (done) => setStep({ at: 'busy', text, done, all: chosen.length }))
    if (!found.length) {
      setError(new Problem('unreadable', failed.map((f) => f.path).join(', ')))
      return setStep({ at: 'pick' })
    }
    const odd = found.filter(isOdd)
    if (odd.length) {
      setUnit(likelyUnit(odd[0]!.model.size))
      return setStep({ at: 'unit', found, failed })
    }
    await save(found, failed, 1)
  }

  const entries = step.at === 'choose' ? step.entries : null
  const groups = useMemo(() => {
    const out = new Map<string, Entry[]>()
    for (const e of entries ?? []) {
      if (filter && !e.path.toLowerCase().includes(filter.toLowerCase())) continue
      const f = folder(e.path)
      out.set(f, [...(out.get(f) ?? []), e])
    }
    return [...out]
  }, [entries, filter])
  const chosen = entries?.filter((e) => ticked[e.key]).length ?? 0

  return (
    <Dialog title={t('add:title')} close={close} busy={step.at === 'busy'}>
      {step.at === 'pick' && (
        <div className="body">
          <p>{t('add:hint')}</p>
          <p className="small">{t('add:stepHint')}</p>
          <ErrorText error={error} />
          <div className="acts">
            <button onClick={() => one.current?.click()}>{t('add:chooseFiles')}</button>
            <button className="quiet" onClick={() => dir.current?.click()}>
              {t('add:chooseFolder')}
            </button>
          </div>
          {/* No "accept": phones hide STL files behind it. */}
          <input ref={one} type="file" multiple hidden onChange={(e) => void open(pickedFiles(e.target.files))} />
          <input ref={dir} type="file" multiple hidden {...{ webkitdirectory: '' }} onChange={(e) => void open(pickedFiles(e.target.files))} />
        </div>
      )}
      {step.at === 'busy' && <Working {...step} />}
      {step.at === 'choose' && (
        <>
          <div className="body">
            <p>
              {t('add:tick')} {step.other > 0 && <span className="small">{t('add:other', { count: step.other })}</span>}
            </p>
            {step.entries.length > 20 && <input type="search" aria-label={t('add:search')} placeholder={t('add:search')} value={filter} onChange={(e) => setFilter(e.target.value)} />}
          </div>
          <div className="files">
            {groups.map(([name, list]) => (
              <fieldset key={name}>
                <legend className="check">
                  <label>
                    <input type="checkbox" checked={list.every((e) => ticked[e.key])} onChange={(ev) => setTicked({ ...ticked, ...Object.fromEntries(list.map((e) => [e.key, ev.target.checked])) })} />
                    <span>{name || t('add:allFiles')}</span>
                  </label>
                </legend>
                {list.map((e) => (
                  <div key={e.key} className="line">
                    <label className="check">
                      <input type="checkbox" checked={!!ticked[e.key]} onChange={(ev) => setTicked({ ...ticked, [e.key]: ev.target.checked })} />
                      <span>{e.path.split('/').pop()}</span>
                    </label>
                    {ticked[e.key] && (
                      <input
                        type="number"
                        inputMode="numeric"
                        min={1}
                        max={500}
                        aria-label={t('add:howMany', { name: nameFrom(e.path) })}
                        value={amount[e.key] || ''}
                        onChange={(ev) => setAmount({ ...amount, [e.key]: Math.min(500, Math.max(0, Math.round(+ev.target.value))) })}
                      />
                    )}
                  </div>
                ))}
              </fieldset>
            ))}
          </div>
          <div className="body acts">
            <button disabled={!chosen || step.entries.some((e) => ticked[e.key] && !amount[e.key])} onClick={() => void read(step.entries)}>
              {chosen ? t('add:addThese', { count: chosen }) : t('add:tickFirst')}
            </button>
          </div>
        </>
      )}
      {step.at === 'unit' && (
        <div className="body">
          <UnitChoice found={step.found.filter(isOdd)} unit={unit} set={setUnit} />
          <div className="acts">
            <button onClick={() => void save(step.found, step.failed, UNITS[unit])}>{t('add:useUnit')}</button>
          </div>
        </div>
      )}
      {step.at === 'done' && (
        <div className="body">
          <p>{t('add:done', { count: step.added })}</p>
          {step.loose > 0 && <p>{t('add:loose', { count: step.loose })}</p>}
          {step.loose > 1 && (
            <details>
              <summary>{t('add:knowsPlace')}</summary>
              <p>{t('add:knowsPlaceHint')}</p>
              <button className="quiet" onClick={() => void keep()}>
                {t('add:keepPlaces')}
              </button>
            </details>
          )}
          <ErrorText error={error} />
          {step.failed.length > 0 && (
            <div className="error">
              <p>{t('add:failed', { count: step.failed.length })}</p>
              <ul>
                {step.failed.map((f) => (
                  <li key={f.path}>{f.path}</li>
                ))}
              </ul>
            </div>
          )}
          <div className="acts">
            <button onClick={close}>{t('add:show')}</button>
          </div>
        </div>
      )}
    </Dialog>
  )
}
