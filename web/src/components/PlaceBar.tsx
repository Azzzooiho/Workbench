// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect, useRef, useState } from 'react'
import { Matrix4, Vector3 } from 'three'
import type { Part } from '../api'
import { t } from '../lib/i18n'
import type { Ghost, Picked } from '../scene/Ghost'
import { flip, join, lineUp, spin, type End } from '../scene/place'

const STEPS = [0.1, 1, 10]
const MOVES = [
  ['left', -1, 0, 0],
  ['right', 1, 0, 0],
  ['front', 0, -1, 0],
  ['back', 0, 1, 0],
  ['down', 0, 0, -1],
  ['up', 0, 0, 1],
] as const

/** Puts one piece in its place: by its screw holes, or by hand. */
export function PlaceBar({ ghost, part, i, close }: { ghost: Ghost; part: Part; i: number; close: (placements: number[][] | null) => void }) {
  const [m, setM] = useState<Matrix4 | null>(null)
  const [own, setOwn] = useState<End | null>(null)
  const [axis, setAxis] = useState<{ end: End; depth: number } | null>(null)
  const [hand, setHand] = useState<'translate' | 'rotate' | null>(null)
  const [step, setStep] = useState(1)
  const start = useRef<Matrix4 | null>(null)
  const holes = part.versions[0]?.holes.length ?? 0

  useEffect(() => {
    const now = ghost.hold({ part: part.id, i })
    start.current = now
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the scene decides where the piece starts
    setM(now)
    return () => {
      ghost.hold(null)
    }
  }, [ghost, part.id, i])

  const to = (x: Matrix4) => {
    setM(x)
    ghost.hold({ part: part.id, i }, x)
  }

  useEffect(() => {
    ghost.handles(hand)
    ghost.holes(hand ? null : own ? 'other' : 'own', own?.r)
  }, [ghost, hand, own])

  useEffect(() => {
    const onMoved = (x: Matrix4) => {
      setM(x)
      setAxis(null)
      setOwn(null)
    }
    const onHole = (h: Picked) => {
      if (h.own) return setOwn(h)
      if (!own || !m) return
      if (axis) to(spin(m, axis.end, lineUp(axis.end, own.at, h.at)))
      else {
        to(join(m, own, h))
        setAxis({ end: h, depth: own.depth })
      }
      setOwn(null)
    }
    ghost.listen({ onMoved, onHole })
  })

  const nudge = (x: number, y: number, z: number) => {
    if (!m) return
    to(new Matrix4().makeTranslation(x * step, y * step, z * step).multiply(m))
    setAxis(axis && { ...axis, end: { ...axis.end, at: axis.end.at.clone().add(new Vector3(x, y, z).multiplyScalar(step)) } })
    setOwn(null)
  }
  const turn = (n: [number, number, number], angle: number) => {
    if (!m) return
    const mid = new Vector3(0, 0, 0)
    const s = part.versions[0]
    if (s?.holes[0]) mid.fromArray(s.holes[0].lo)
    to(spin(m, { at: mid.applyMatrix4(m), out: new Vector3(...n), depth: 0, r: 0 }, angle))
    setAxis(null)
    setOwn(null)
  }

  return (
    <div className="place">
      <h2>{part.quantity > 1 ? t('place:titleMany', { name: part.name, n: i + 1 }) : t('place:title', { name: part.name })}</h2>
      <div className="choice" role="group" aria-label={t('place:how')}>
        <button className="quiet" aria-pressed={!hand} onClick={() => setHand(null)}>
          {t('place:byHoles')}
        </button>
        <button
          className="quiet"
          aria-pressed={!!hand}
          onClick={() => {
            setHand('translate')
            setOwn(null)
          }}
        >
          {t('place:byHand')}
        </button>
      </div>
      {!hand ? (
        <>
          <p className="say-step" role="status">
            {!holes ? t('place:noHoles') : own ? t(axis ? 'place:secondTarget' : 'place:target') : axis ? t('place:snapped') : t('place:own')}
          </p>
          {own && (
            <button className="quiet" onClick={() => setOwn(null)}>
              {t('place:otherHole')}
            </button>
          )}
          {axis && m && (
            <div className="acts">
              <button
                onClick={() => {
                  to(flip(m, axis.end, axis.depth))
                  setAxis(axis)
                }}
              >
                {t('place:flip')}
              </button>
              <button className="quiet" onClick={() => to(spin(m, axis.end, Math.PI / 12))}>
                {t('place:turn')}
              </button>
              <button className="quiet" onClick={() => to(spin(m, axis.end, Math.PI / 2))}>
                {t('place:quarter')}
              </button>
            </div>
          )}
        </>
      ) : (
        <>
          <p>{t('place:handHint')}</p>
          <div className="choice" role="group" aria-label={t('place:handles')}>
            <button className="quiet" aria-pressed={hand === 'translate'} onClick={() => setHand('translate')}>
              {t('place:move')}
            </button>
            <button className="quiet" aria-pressed={hand === 'rotate'} onClick={() => setHand('rotate')}>
              {t('place:rotate')}
            </button>
          </div>
          {hand === 'translate' ? (
            <>
              <div className="choice" role="group" aria-label={t('place:step')}>
                {STEPS.map((s) => (
                  <button key={s} className="quiet" aria-pressed={s === step} onClick={() => setStep(s)}>
                    {t('place:mm', { mm: s })}
                  </button>
                ))}
              </div>
              <div className="pad">
                {MOVES.map(([name, x, y, z]) => (
                  <button key={name} className="quiet" onClick={() => nudge(x, y, z)}>
                    {t(`place:go_${name}`)}
                  </button>
                ))}
              </div>
            </>
          ) : (
            <div className="pad">
              <button className="quiet" onClick={() => turn([0, 0, 1], Math.PI / 2)}>
                {t('place:round')}
              </button>
              <button className="quiet" onClick={() => turn([1, 0, 0], Math.PI / 2)}>
                {t('place:tipBack')}
              </button>
              <button className="quiet" onClick={() => turn([0, 1, 0], Math.PI / 2)}>
                {t('place:tipSide')}
              </button>
            </div>
          )}
        </>
      )}
      <div className="acts end">
        <button
          disabled={!m}
          onClick={() => {
            const places = [...part.placements]
            places[i] = m!.toArray().map((v) => +v.toFixed(5))
            close(places)
          }}
        >
          {t('place:save')}
        </button>
        <button
          className="quiet"
          onClick={() => {
            if (start.current) to(start.current)
            setAxis(null)
            setOwn(null)
          }}
        >
          {t('place:again')}
        </button>
        <button className="quiet" onClick={() => close(null)}>
          {t('common:cancel')}
        </button>
      </div>
    </div>
  )
}
