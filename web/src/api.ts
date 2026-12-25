// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Hole } from './model/mesh'

export interface Version {
  id: number
  number: number
  fileId: number
  fileName: string
  viewId: number
  scale: number
  size: number[]
  volume: number
  holes: Hole[]
  createdAt: number
}
export interface Part {
  id: number
  name: string
  material: string
  color: string
  quantity: number
  printing: number
  printed: number
  fitted: number
  hours: number
  grams: number
  source: '' | 'typed' | 'sliced'
  placements: number[][]
  versions: Version[]
  notes: number
}
export interface Project {
  id: number
  name: string
  nextStep: string
  nextPart: number
  archivedAt: number
  updatedAt: number
  pictures: { light?: number; dark?: number }
  parts: Part[]
  notes: number
}
export interface Note {
  id: number
  project: number
  projectName: string
  part: number
  partName: string
  text: string
  sound: number
  soundName: string
  seconds: number
  speech: '' | 'waiting' | 'done' | 'empty' | 'failed'
  photos: number[]
  createdAt: number
}
export interface Speech {
  state: 'off' | 'downloading' | 'ready' | 'failed'
  error: '' | 'disk_full' | 'download' | 'no_program'
  detail: string
  done: number
  total: number
  disk: number
  freeDisk: number
  freeMemory: number
  needMemory: number
  waiting: number
  working: number
  tight: boolean
}
export interface Word {
  heard: string
  meant: string
}
export interface Release {
  version: string
  notes: string
  date: string
  test: boolean
}
export interface Update {
  current: string
  latest: string
  news: Release[]
  checked: number
  failed: string
  canUpdate: boolean
  auto: boolean
  test: boolean
  asked: boolean
  last: { phase: string; from: string; to: string; problem: string; detail: string; started: number; finished: number }
}
export interface State {
  setup: boolean
  signedIn: boolean
  newVersion?: boolean
}
export type NewVersion = Omit<Version, 'id' | 'number' | 'fileName' | 'createdAt'>
export type NewPart = Pick<Part, 'name' | 'material' | 'quantity' | 'placements'> & { versions: NewVersion[] }

/** An error with a code that locales/en/errors.json explains. */
export class Problem extends Error {
  constructor(
    public code: string,
    public detail = '',
  ) {
    super(code)
  }
}

export async function call<T = unknown>(method: string, path: string, body?: unknown, raw?: BodyInit): Promise<T> {
  let r: Response
  try {
    r = await fetch(`/api${path}`, {
      method,
      body: raw ?? (body === undefined ? null : JSON.stringify(body)),
      headers: raw || body === undefined ? {} : { 'Content-Type': 'application/json' },
    })
  } catch (e) {
    throw new Problem('offline', String(e))
  }
  const v = (await r.json().catch(() => ({}))) as { code?: string; detail?: string }
  if (!r.ok) {
    if (r.status === 401) dispatchEvent(new Event('signed-out'))
    throw new Problem(v.code ?? 'server', v.detail ?? `${r.status}`)
  }
  return v as T
}

export const upload = async (project: number, kind: 'original' | 'view' | 'picture' | 'sound' | 'speech' | 'photo', name: string, data: BodyInit) =>
  (await call<{ id: number }>('POST', `/projects/${project}/files/${kind}?name=${encodeURIComponent(name)}`, undefined, data)).id

export async function fetchView(id: number): Promise<ArrayBuffer> {
  const r = await fetch(`/api/files/${id}`).catch((e: unknown) => {
    throw new Problem('offline', String(e))
  })
  if (!r.ok) throw new Problem('server', `view ${id}: ${r.status}`)
  return r.arrayBuffer()
}
