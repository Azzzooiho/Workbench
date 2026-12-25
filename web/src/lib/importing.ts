// SPDX-License-Identifier: AGPL-3.0-or-later
import { call, upload, type NewPart, type NewVersion, type Project } from '../api'
import { inPlace, nameFrom, unlikely, type Box } from '../model/guess'
import type { Entry, ImportApi } from '../model/import.worker'
import { IDENTITY, type Model, type Soup } from '../model/mesh'
import { connect } from '../model/rpc'
import type { StepApi } from '../model/step.worker'

type Sized = Model & { size: number[] }
export interface Chosen {
  entry: Entry
  quantity: number
}
export interface Found {
  entry: Entry
  quantity: number
  model: Sized
}
export interface Failed {
  path: string
}

/** Reads files in the background; close it when done to free the memory. */
export class Importer {
  private worker = new Worker(new URL('../model/import.worker.ts', import.meta.url), { type: 'module' })
  private api = connect<ImportApi>(this.worker)
  private stepWorker: Worker | null = null

  list = (files: { file: File; path: string }[]) => this.api.list(files)

  private async step(entry: Entry): Promise<Sized[]> {
    const bytes = await this.api.bytes(entry.key)
    this.stepWorker ??= new Worker(new URL('../model/step.worker.ts', import.meta.url), { type: 'module' })
    const list = await connect<StepApi>(this.stepWorker).step(bytes)
    return list.map((m) => ({ ...m, name: m.name || nameFrom(entry.path) }))
  }

  async read(chosen: Chosen[], progress: (done: number) => void) {
    const found: Found[] = []
    const failed: Failed[] = []
    for (const [i, { entry, quantity }] of chosen.entries()) {
      try {
        const models = await (/\.(stp|step)$/i.test(entry.path) ? this.step(entry) : this.api.models(entry.key, entry.path))
        for (const model of models) {
          model.name ||= nameFrom(entry.path)
          found.push({ entry, model, quantity: Math.max(models.length === 1 ? quantity : 1, model.places.length) })
        }
      } catch {
        failed.push({ path: entry.path })
      }
      progress(i + 1)
    }
    return { found, failed }
  }

  /** Uploads the original and the light copy of one model. */
  private async store(project: number, f: Found, soup: Soup, scale: number, originals: Map<string, number>) {
    const made = await this.api.make(soup, scale)
    let fileId = originals.get(f.entry.key)
    if (!fileId) {
      const bytes = await this.api.bytes(f.entry.key)
      fileId = await upload(project, 'original', f.entry.path.split('/').pop() ?? 'file', new Blob([bytes as Uint8Array<ArrayBuffer>]))
      originals.set(f.entry.key, fileId)
    }
    const viewId = await upload(project, 'view', 'view', new Blob([made.view]))
    const version: NewVersion = { fileId, viewId, scale, size: made.size, volume: made.volume, holes: made.holes }
    return { version, box: { lo: made.lo, hi: made.hi } }
  }

  /** Adds everything to the project. Returns how many parts still need a place. */
  async add(project: Project, found: Found[], unit: number, progress: (done: number) => void): Promise<number> {
    const originals = new Map<string, number>()
    const parts: { part: NewPart; box: Box; model: Model }[] = []
    for (const [i, f] of found.entries()) {
      const { version, box } = await this.store(project.id, f, f.model.soup, scaleOf(f, unit), originals)
      parts.push({ box, model: f.model, part: { name: f.model.name.slice(0, 120), material: 'PLA', quantity: Math.min(500, f.quantity), placements: [], versions: [version] } })
      progress(i + 1)
    }
    const loose = parts.filter((p) => !p.model.placed)
    for (const p of parts) if (p.model.placed) p.part.placements = p.model.places.slice(0, p.part.quantity)
    if (inPlace(loose.map((p) => p.box))) for (const p of loose) p.part.placements = p.model.places.slice(0, 1)
    // Something has to be first: the largest part stays where it is, and the rest is put on it.
    if (!project.parts.some((p) => p.placements.length) && !parts.some((p) => p.part.placements.length)) {
      const largest = [...parts].sort((a, b) => b.part.versions[0]!.volume - a.part.versions[0]!.volume)[0]
      if (largest) largest.part.placements = largest.model.places.slice(0, 1)
    }
    for (let i = 0; i < parts.length; i += 100) await call('POST', `/projects/${project.id}/parts`, parts.slice(i, i + 100).map((p) => p.part))
    return parts.filter((p) => p.part.placements.length < p.part.quantity).length
  }

  /** Keeps new parts where their files have them, for a design exported in place. */
  async keepPlaces(before: Project) {
    const now = await call<Project>('GET', `/projects/${before.id}`)
    const old = new Set(before.parts.map((p) => p.id))
    for (const p of now.parts) if (!old.has(p.id) && !p.placements.length) await call('PATCH', `/parts/${p.id}`, { placements: [IDENTITY] })
  }

  async replace(project: number, part: number, f: Found, scale: number, reprint: boolean) {
    const { version } = await this.store(project, f, f.model.soup, scale, new Map())
    await call('POST', `/parts/${part}/versions`, { version, reprint })
  }

  close() {
    this.worker.terminate()
    this.stepWorker?.terminate()
  }
}

export const isOdd = (f: Found) => !f.model.exact && unlikely(f.model.size)
const scaleOf = (f: Found, unit: number) => (isOdd(f) ? unit : 1)

export const pickedFiles = (list: FileList | null) => [...(list ?? [])].map((file) => ({ file, path: file.webkitRelativePath || file.name }))

/** Everything in a drop, folders included. */
export async function dropped(e: DataTransfer): Promise<{ file: File; path: string }[]> {
  const out: { file: File; path: string }[] = []
  const walk = async (x: FileSystemEntry): Promise<void> => {
    if (x.isFile) {
      const file = await new Promise<File>((ok, no) => (x as FileSystemFileEntry).file(ok, no))
      out.push({ file, path: x.fullPath.slice(1) })
    } else {
      const reader = (x as FileSystemDirectoryEntry).createReader()
      for (;;) {
        const some = await new Promise<FileSystemEntry[]>((ok, no) => reader.readEntries(ok, no))
        if (!some.length) break
        for (const s of some) await walk(s)
      }
    }
  }
  const entries = [...e.items].map((i) => i.webkitGetAsEntry())
  const files = [...e.files]
  if (entries.every((x) => !x)) return files.map((file) => ({ file, path: file.name }))
  for (const x of entries) if (x) await walk(x)
  return out
}
