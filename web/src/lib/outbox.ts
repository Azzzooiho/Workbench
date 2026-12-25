// SPDX-License-Identifier: AGPL-3.0-or-later
import { useSyncExternalStore } from 'react'
import { call, Problem, upload, type Speech } from '../api'
import { allDrafts, dropDraft, piecesOf, putDraft, type Draft } from './disk'
import { decode } from './wav'

export interface Waiting extends Draft {
  sending: boolean
  error?: unknown
}

let list: Waiting[] = []
const listeners = new Set<() => void>()
const show = (next: Waiting[]) => {
  list = next
  listeners.forEach((f) => f())
}
const mark = (key: string, fields: Partial<Waiting>) => show(list.map((d) => (d.key === key ? { ...d, ...fields } : d)))
const listen = (f: () => void) => {
  listeners.add(f)
  return () => listeners.delete(f)
}
export const useOutbox = () => useSyncExternalStore(listen, () => list)

/** Works on plain http too, unlike crypto.randomUUID. */
export const newKey = () => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('')

async function deliver(d: Draft) {
  let sound = 0
  let speech = 0
  let seconds = d.seconds
  if (d.sound) {
    const s = await call<Speech>('GET', '/speech')
    if (s.state !== 'off' || !seconds) {
      // Without this the note is saved all the same, only without its text.
      const made = await decode(d.sound).catch(() => null)
      seconds = made?.seconds ?? seconds
      if (made && s.state !== 'off') speech = await upload(d.project, 'speech', 'speech.wav', made.wav)
    }
    const end = /(?:mp4|webm|ogg)/.exec(d.sound.type)?.[0].replace('mp4', 'm4a') ?? 'sound'
    sound = await upload(d.project, 'sound', d.sound instanceof File ? d.sound.name : `note.${end}`, d.sound)
  }
  const photos: number[] = []
  for (const p of d.photos) photos.push(await upload(d.project, 'photo', 'photo.jpg', p))
  await call('POST', `/projects/${d.project}/notes`, { key: d.key, part: d.part, text: d.text, sound, speech, seconds, photos, createdAt: d.createdAt })
}

/** Sends one note. It stays on this device until the server says it has it. */
export async function send(key: string): Promise<boolean> {
  const d = list.find((x) => x.key === key)
  if (!d || d.sending) return false
  mark(key, { sending: true, error: undefined })
  try {
    await deliver(d)
  } catch (e) {
    mark(key, { sending: false, error: e })
    return false
  }
  show(list.filter((x) => x.key !== key))
  await dropDraft(key).catch(() => undefined)
  dispatchEvent(new Event('notes-changed'))
  return true
}

export async function add(d: Draft): Promise<boolean> {
  show([{ ...d, sending: false }, ...list])
  // A full or forbidden disk must not stop the note from being sent.
  await putDraft(d).catch(() => undefined)
  return send(d.key)
}

export async function forget(key: string) {
  show(list.filter((x) => x.key !== key))
  await dropDraft(key).catch(() => undefined)
}

/** Finds what an earlier visit could not send, also a recording that broke off. */
async function recover() {
  const found = await allDrafts().catch(() => [])
  for (const d of found) {
    if (list.some((x) => x.key === d.key)) continue
    if (d.alive !== undefined) {
      if (Date.now() - d.alive < 20000) continue // still being recorded, in another tab
      const pieces = await piecesOf(d.key)
      if (!pieces.length) {
        await dropDraft(d.key)
        continue
      }
      d.sound = new Blob(pieces, { type: d.type })
      delete d.alive
      await putDraft(d)
    }
    show([...list, { ...d, sending: false }])
  }
}

export async function sendAll() {
  await recover()
  for (const d of list) {
    if (d.error instanceof Problem && !['offline', 'signed_out', 'server', 'disk_full'].includes(d.error.code)) continue
    await send(d.key)
  }
}
