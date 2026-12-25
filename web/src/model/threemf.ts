// SPDX-License-Identifier: AGPL-3.0-or-later
import { strFromU8, unzipSync } from 'fflate'
import { IDENTITY, type Model } from './mesh'

const UNITS: Record<string, number> = { micron: 0.001, millimeter: 1, centimeter: 10, inch: 25.4, foot: 304.8, meter: 1000 }

type Attrs = Record<string, string>

// A worker has no XML reader, and these files can hold millions of points, so
// tags are read one after another. Names lose their prefix (p:path -> path).
function* tags(xml: string): Generator<{ name: string; attrs: Attrs; close: boolean }> {
  for (const m of xml.matchAll(/<(\/?)(?:[\w-]+:)?([\w-]+)((?:\s+[\w:-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/g)) {
    const attrs: Attrs = {}
    for (const a of m[3]!.matchAll(/(?:[\w-]+:)?([\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) attrs[a[1]!] = unescape(a[2] ?? a[3] ?? '')
    yield { name: m[2]!, attrs, close: m[1] === '/' }
  }
}

const unescape = (s: string) =>
  s.replace(/&(amp|lt|gt|quot|apos|#x?[\da-f]+);/gi, (all, e: string) => {
    if (e[0] === '#') return String.fromCodePoint(e[1] === 'x' ? parseInt(e.slice(2), 16) : +e.slice(1))
    return { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[e.toLowerCase()] ?? all
  })

/** 3MF writes 4 rows of 3; we keep 16 numbers with the same order. */
function matrix(t: string | undefined, unit: number): number[] {
  const v = t?.trim().split(/\s+/).map(Number)
  if (!v || v.length !== 12 || v.some((x) => !Number.isFinite(x))) return IDENTITY
  return [v[0]!, v[1]!, v[2]!, 0, v[3]!, v[4]!, v[5]!, 0, v[6]!, v[7]!, v[8]!, 0, v[9]! * unit, v[10]! * unit, v[11]! * unit, 1]
}

/** a after b: first b, then a. */
export function multiply(a: number[], b: number[]): number[] {
  const o = new Array<number>(16).fill(0)
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r]! += a[k * 4 + r]! * b[c * 4 + k]!
  return o
}

interface Obj {
  name: string
  soup: number[]
  parts: { file: string; id: string; m: number[] }[]
}

/** Reads a 3MF file: every shape once, with the places of its pieces. */
export function read3mf(bytes: Uint8Array): Model[] {
  const zip = unzipSync(bytes, { filter: (f) => /\.(model|config)$/i.test(f.name) && f.originalSize < 1 << 30 })
  const files = Object.keys(zip).filter((n) => /\.model$/i.test(n))
  const main = files.find((n) => /^3D\/[^/]+\.model$/i.test(n)) ?? files[0]
  if (!main) throw new Error('3mf')
  const objects = new Map<string, Obj>()
  const items: { file: string; id: string; m: number[] }[] = []
  for (const file of files) {
    let unit = 1
    let obj: Obj | null = null
    let points: number[] = []
    for (const { name, attrs, close } of tags(strFromU8(zip[file]!))) {
      if (close) continue
      const other = attrs.path?.replace(/^\//, '') || file
      if (name === 'model') unit = UNITS[attrs.unit ?? 'millimeter'] ?? 1
      else if (name === 'object') {
        obj = { name: attrs.name ?? '', soup: [], parts: [] }
        points = []
        objects.set(`${file}#${attrs.id}`, obj)
      } else if (name === 'vertex') points.push(+attrs.x! * unit, +attrs.y! * unit, +attrs.z! * unit)
      else if (name === 'triangle' && obj) {
        for (const k of [attrs.v1, attrs.v2, attrs.v3]) obj.soup.push(points[+k! * 3]!, points[+k! * 3 + 1]!, points[+k! * 3 + 2]!)
      } else if (name === 'component' && obj) obj.parts.push({ file: other, id: attrs.objectid!, m: matrix(attrs.transform, unit) })
      else if (name === 'item' && file === main && attrs.printable !== '0') items.push({ file: other, id: attrs.objectid!, m: matrix(attrs.transform, unit) })
    }
  }
  // A slicer lays the parts out on its print plate, so those places say nothing.
  const slicer = Object.keys(zip).some((n) => /^Metadata\/.+\.config$/i.test(n))
  names(zip, main, objects)
  const found = new Map<Obj, Model>()
  const walk = (file: string, id: string, m: number[], name: string, depth: number) => {
    const o = objects.get(`${file}#${id}`)
    if (!o || depth > 20) return
    if (o.soup.length) {
      let model = found.get(o)
      if (!model) {
        model = { name: o.name || name, soup: new Float32Array(o.soup), places: [], exact: true, placed: !slicer }
        found.set(o, model)
      }
      model.places.push(m)
    }
    for (const p of o.parts) walk(p.file, p.id, multiply(m, p.m), o.name || name, depth + 1)
  }
  for (const i of items) walk(i.file, i.id, i.m, '', 0)
  const models = [...found.values()].filter((m) => m.soup.every(Number.isFinite))
  if (!models.length) throw new Error('3mf')
  return models
}

/** Bambu Studio, Orca and PrusaSlicer keep the names in a file of their own. */
function names(zip: Record<string, Uint8Array>, main: string, objects: Map<string, Obj>) {
  const file = Object.keys(zip).find((n) => /^Metadata\/(model_settings|Slic3r_PE_model)\.config$/i.test(n))
  if (!file) return
  let id = ''
  for (const { name, attrs, close } of tags(strFromU8(zip[file]!))) {
    if (name === 'object') id = close ? '' : (attrs.id ?? '')
    // The first name inside an object is its own; later ones belong to its volumes.
    else if (name === 'metadata' && id && attrs.key === 'name' && attrs.value) {
      const o = objects.get(`${main}#${id}`)
      if (o && !o.name) o.name = attrs.value
      id = ''
    }
  }
}
