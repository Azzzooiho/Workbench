// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect, useRef, useState } from 'react'
import { Problem, type Part, type Project } from '../api'
import { num, t } from '../lib/i18n'
import { Importer, isOdd, pickedFiles, type Found } from '../lib/importing'
import { likelyUnit, unlikely, UNITS, type Unit } from '../model/guess'
import { UnitChoice, Working } from './AddFiles'
import { Dialog, ErrorText, Field } from './bits'

const sizes = (s: number[]) => t('part:size', { x: num(s[0]!), y: num(s[1]!), z: num(s[2]!) })

/** Replaces a part's model. The old one stays in its history. */
export function NewVersion({ project, part, close, added }: { project: Project; part: Part; close: () => void; added: () => Promise<void> }) {
  const [found, setFound] = useState<Found[]>([])
  const [pick, setPick] = useState(0)
  const [unit, setUnit] = useState<Unit>('mm')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const importer = useRef<Importer | null>(null)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => () => importer.current?.close(), [])
  const old = part.versions[0]!
  const f = found[pick]
  // The same program most likely used the same unit as last time.
  const asBefore = !!f && !f.model.exact && old.scale !== 1 && !unlikely(f.model.size.map((v) => v * old.scale))
  const ask = !!f && !asBefore && isOdd(f)
  const scale = asBefore ? old.scale : ask ? UNITS[unit] : 1

  const open = async (list: FileList | null) => {
    if (!list?.length) return
    setBusy(true)
    setError(null)
    try {
      importer.current?.close()
      importer.current = new Importer()
      const { found: entries } = await importer.current.list(pickedFiles(list))
      if (!entries.length) throw new Problem('no_models')
      const r = await importer.current.read(entries.map((entry) => ({ entry, quantity: 1 })), () => {})
      if (!r.found.length) throw new Problem('unreadable')
      const at = r.found.findIndex((x) => x.model.name.toLowerCase() === part.name.toLowerCase())
      setPick(Math.max(0, at))
      setFound(r.found)
      setUnit(likelyUnit(r.found[Math.max(0, at)]!.model.size))
    } catch (e) {
      setError(e instanceof Problem ? e : new Problem('unreadable', String(e)))
    }
    setBusy(false)
  }
  const save = async (reprint: boolean) => {
    setBusy(true)
    setError(null)
    try {
      await importer.current!.replace(project.id, part.id, f!, scale, reprint)
      await added()
      close()
    } catch (e) {
      setError(e)
      setBusy(false)
    }
  }
  const started = part.printing + part.printed + part.fitted > 0
  return (
    <Dialog title={t('version:title', { name: part.name })} close={close} busy={busy}>
      {busy ? (
        <Working text={t('add:reading')} done={0} all={0} />
      ) : (
        <div className="body">
          {!f && <p>{t('version:hint')}</p>}
          {found.length > 1 && (
            <Field label={t('version:which')}>
              {(id) => (
                <select id={id} value={pick} onChange={(e) => setPick(+e.target.value)}>
                  {found.map((x, i) => (
                    <option key={i} value={i}>
                      {x.model.name}
                    </option>
                  ))}
                </select>
              )}
            </Field>
          )}
          {ask && <UnitChoice found={[f]} unit={unit} set={setUnit} />}
          {f && (
            <dl>
              <dt>{t('version:old')}</dt>
              <dd>{sizes(old.size)}</dd>
              <dt>{t('version:new')}</dt>
              <dd>{sizes(f.model.size.map((v) => v * scale))}</dd>
            </dl>
          )}
          <ErrorText error={error} />
          {f && started && <p>{t('version:ask')}</p>}
          <div className="acts">
            {!f ? (
              <button onClick={() => input.current?.click()}>{t('version:choose')}</button>
            ) : started ? (
              <>
                <button onClick={() => void save(true)}>{t('version:reprint')}</button>
                <button className="quiet" onClick={() => void save(false)}>
                  {t('version:keep')}
                </button>
              </>
            ) : (
              <button onClick={() => void save(true)}>{t('version:use')}</button>
            )}
          </div>
          <input ref={input} type="file" hidden onChange={(e) => void open(e.target.files)} />
        </div>
      )}
    </Dialog>
  )
}
