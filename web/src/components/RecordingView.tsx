// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect, useRef, useState } from 'react'
import { clock, t } from '../lib/i18n'
import { LONGEST, useRecording } from '../lib/recorder'

/** Fills the page while recording: one large button that is hard to miss. */
export function RecordingView() {
  const r = useRecording()
  const box = useRef<HTMLDialogElement>(null)
  const bar = useRef<HTMLElement>(null)
  const [seconds, setSeconds] = useState(0)
  const [sure, setSure] = useState(false)
  useEffect(() => {
    if (!r) return
    box.current?.showModal()
    let frame = 0
    const tick = () => {
      setSeconds(Math.floor((Date.now() - r.started) / 1000))
      if (bar.current) bar.current.style.width = `${Math.round(r.level() * 100)}%`
      frame = requestAnimationFrame(tick)
    }
    tick()
    const leaving = (e: Event) => e.preventDefault()
    addEventListener('beforeunload', leaving)
    return () => {
      cancelAnimationFrame(frame)
      removeEventListener('beforeunload', leaving)
      setSure(false)
    }
  }, [r])
  if (!r) return null
  return (
    <dialog ref={box} className="recording" aria-label={t('notes:recording')} onCancel={(e) => e.preventDefault()}>
      <div>
        <p>{t('notes:recording')}</p>
        <h2>{r.about}</h2>
        <p className="clock" role="timer">
          {clock(seconds)}
        </p>
        <div className="bar" aria-hidden="true">
          <i ref={bar} />
        </div>
        <p className="small">{seconds > LONGEST - 120 ? t('notes:almostFull') : t('notes:barHint')}</p>
      </div>
      <button className="stop" onClick={r.stop}>
        {t('notes:stop')}
      </button>
      <button className="quiet" onClick={() => (sure ? r.cancel() : setSure(true))}>
        {sure ? t('notes:throwSure') : t('notes:throwAway')}
      </button>
    </dialog>
  )
}
