// SPDX-License-Identifier: AGPL-3.0-or-later
import { unzipSync } from 'fflate'
import { findHoles } from './holes'
import { lighten } from './light'
import { bounds, IDENTITY, volume, weld, type Model, type Soup } from './mesh'
import { nameFrom } from './guess'
import { serve } from './rpc'
import { readStl } from './stl'
import { read3mf } from './threemf'
import { encodeView } from './view'

// Heavy work happens here, so that the page stays smooth.

export interface Entry {
  key: string
  path: string
  size: number
}

type Place = { file: File; inside?: string }
const places = new Map<string, Place>()
const model3d = /\.(stl|3mf|stp|step)$/i
const junk = /(^|\/)(__MACOSX|\.)/
let open: { file: File; bytes: Uint8Array } | null = null

async function zipBytes(file: File) {
  if (open?.file !== file) open = { file, bytes: new Uint8Array(await file.arrayBuffer()) }
  return open.bytes
}

async function bytes(key: string): Promise<Uint8Array> {
  const p = places.get(key)
  if (!p) throw new Error('gone')
  if (!p.inside) return new Uint8Array(await p.file.arrayBuffer())
  const out = unzipSync(await zipBytes(p.file), { filter: (f) => f.name === p.inside })[p.inside]
  if (!out) throw new Error('gone')
  return out
}

const api = {
  /** Lists the 3D files in what was dropped, looking inside zip files. */
  async list(files: { file: File; path: string }[]) {
    places.clear()
    open = null
    const found: Entry[] = []
    let other = 0
    const add = (path: string, size: number, p: Place) => {
      if (junk.test(path)) return
      if (!model3d.test(path)) return void other++
      const key = String(places.size)
      places.set(key, p)
      found.push({ key, path, size })
    }
    for (const { file, path } of files) {
      if (/\.zip$/i.test(path)) {
        unzipSync(await zipBytes(file), {
          filter: (f) => {
            if (!f.name.endsWith('/')) add(f.name, f.originalSize, { file, inside: f.name })
            return false
          },
        })
      } else add(path, file.size, { file })
    }
    found.sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true }))
    return { found, other }
  },
  bytes,
  /** Reads the models of one STL or 3MF file. */
  async models(key: string, path: string): Promise<(Model & { size: number[] })[]> {
    const b = await bytes(key)
    const list = /\.3mf$/i.test(path) ? read3mf(b) : [{ name: nameFrom(path), soup: readStl(b), places: [IDENTITY], exact: false, placed: false }]
    return list.map((m) => ({ ...m, size: bounds(m.soup).size }))
  },
  /** Makes everything the server needs to know about a model. */
  async make(soup: Soup, scale: number) {
    const mesh = weld(scale === 1 ? soup : soup.map((v) => v * scale))
    if (!mesh.index.length) throw new Error('empty')
    const b = bounds(mesh.points)
    return { view: encodeView(await lighten(mesh)), lo: b.lo, hi: b.hi, size: b.size, volume: volume(mesh), holes: findHoles(mesh) }
  },
}

export type ImportApi = typeof api
serve(api)
