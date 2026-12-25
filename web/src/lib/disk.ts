// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * What this device keeps until the server has it. A recording is written away
 * every few seconds, so that a flat battery does not cost the note.
 */
export interface Draft {
  key: string
  project: number
  part: number
  about: string
  text: string
  sound?: Blob
  seconds: number
  photos: Blob[]
  createdAt: number
  /** While recording: the last sign of life. */
  alive?: number
  type?: string
}

let open: Promise<IDBDatabase> | undefined
const db = () =>
  (open ??= new Promise((ok, no) => {
    const r = indexedDB.open('workbench', 1)
    r.onupgradeneeded = () => {
      r.result.createObjectStore('drafts', { keyPath: 'key' })
      r.result.createObjectStore('pieces', { autoIncrement: true }).createIndex('key', 'key')
    }
    r.onsuccess = () => ok(r.result)
    r.onerror = () => no(r.error)
  }))

async function run<T>(mode: IDBTransactionMode, f: (drafts: IDBObjectStore, pieces: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const t = (await db()).transaction(['drafts', 'pieces'], mode)
  const r = f(t.objectStore('drafts'), t.objectStore('pieces'))
  return new Promise((ok, no) => {
    t.oncomplete = () => ok(r.result)
    t.onabort = t.onerror = () => no(t.error ?? r.error)
  })
}

export const allDrafts = () => run<Draft[]>('readonly', (d) => d.getAll() as IDBRequest<Draft[]>)
export const putDraft = (draft: Draft) => run('readwrite', (d) => d.put(draft))
export const addPiece = (key: string, piece: Blob) => run('readwrite', (_, p) => p.add({ key, piece }))
export const piecesOf = async (key: string) => (await run<{ piece: Blob }[]>('readonly', (_, p) => p.index('key').getAll(key) as IDBRequest<{ piece: Blob }[]>)).map((x) => x.piece)
export const dropDraft = (key: string) =>
  run('readwrite', (d, p) => {
    const r = p.index('key').openKeyCursor(key)
    r.onsuccess = () => {
      if (!r.result) return
      p.delete(r.result.primaryKey)
      r.result.continue()
    }
    return d.delete(key)
  })
