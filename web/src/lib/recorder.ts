// SPDX-License-Identifier: AGPL-3.0-or-later
import { useSyncExternalStore } from 'react'
import { Problem } from '../api'
import { addPiece, dropDraft, putDraft, type Draft } from './disk'
import { add, newKey } from './outbox'

/** What a new note is about. */
export interface About {
  project: number
  part: number
  about: string
}
interface Recording extends About {
  started: number
  /** How loud it is now, from 0 to 1. */
  level: () => number
  stop: () => void
  cancel: () => void
}

export const LONGEST = 30 * 60 // seconds

let now: Recording | null = null
let starting = false
const listeners = new Set<() => void>()
const set = (r: Recording | null) => {
  now = r
  listeners.forEach((f) => f())
}
const listen = (f: () => void) => {
  listeners.add(f)
  return () => listeners.delete(f)
}
export const useRecording = () => useSyncExternalStore(listen, () => now)

/** Browsers only give the microphone to pages on a secure address. */
export const canRecord = () => typeof MediaRecorder !== 'undefined' && !!(navigator.mediaDevices as MediaDevices | undefined)

export async function record(what: About, saved: (sent: boolean) => void) {
  if (now || starting) return
  starting = true
  try {
    await begin(what, saved)
  } finally {
    starting = false
  }
}

async function begin(what: About, saved: (sent: boolean) => void) {
  let stream: MediaStream
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true })
  } catch (e) {
    throw new Problem((e as Error).name === 'NotAllowedError' ? 'mic_refused' : 'mic_missing', String(e))
  }
  const type = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus'].find((t) => MediaRecorder.isTypeSupported(t))
  const rec = new MediaRecorder(stream, { ...(type && { mimeType: type }), audioBitsPerSecond: 48000 })
  const started = Date.now()
  const draft: Draft = { ...what, key: newKey(), text: '', seconds: 0, photos: [], createdAt: Math.floor(started / 1000), alive: started, type: rec.mimeType }
  const pieces: Blob[] = []
  let writing: Promise<unknown> = putDraft(draft).catch(() => undefined)
  let keep = true
  rec.ondataavailable = (e) => {
    if (!e.data.size) return
    pieces.push(e.data)
    writing = writing.then(() => Promise.all([addPiece(draft.key, e.data), putDraft({ ...draft, alive: Date.now(), seconds: (Date.now() - started) / 1000 })])).catch(() => undefined)
  }
  const sound = new AudioContext()
  const ear = sound.createAnalyser()
  ear.fftSize = 1024
  sound.createMediaStreamSource(stream).connect(ear)
  const wave = new Float32Array(ear.fftSize)
  // A phone that goes to sleep stops recording.
  const awake = 'wakeLock' in navigator ? navigator.wakeLock.request('screen').catch(() => null) : null
  const limit = setTimeout(() => rec.stop(), LONGEST * 1000)
  const stop = () => {
    if (rec.state !== 'inactive') rec.stop()
  }
  rec.onstop = () => {
    clearTimeout(limit)
    stream.getTracks().forEach((t) => t.stop())
    void sound.close()
    void awake?.then((l) => l?.release())
    set(null)
    void writing.then(async () => {
      if (!keep || !pieces.length) return dropDraft(draft.key).catch(() => undefined)
      delete draft.alive
      saved(await add({ ...draft, seconds: (Date.now() - started) / 1000, sound: new Blob(pieces, { type: rec.mimeType }) }))
    })
  }
  // A phone call or a pulled plug ends the recording; what was said is kept.
  stream.getAudioTracks().forEach((t) => (t.onended = stop))
  rec.start(3000)
  set({
    ...what,
    started,
    level: () => {
      ear.getFloatTimeDomainData(wave)
      return Math.min(1, Math.sqrt(wave.reduce((a, v) => a + v * v, 0) / wave.length) * 6)
    },
    stop,
    cancel: () => {
      keep = false
      stop()
    },
  })
}
