// SPDX-License-Identifier: AGPL-3.0-or-later
import { strToU8, zipSync } from 'fflate'
import { estimate, inPlace, likelyUnit, nameFrom, quantityIn } from './guess'
import { findHoles } from './holes'
import { lighten } from './light'
import { bounds, volume, weld } from './mesh'
import { same } from './same'
import { readSliced } from './sliced'
import { readStl } from './stl'
import { read3mf } from './threemf'
import { decodeView, encodeView } from './view'

type P = [number, number, number]
const quad = (a: P, b: P, c: P, d: P) => [...a, ...b, ...c, ...a, ...c, ...d]

/** A tube along z: a hole of radius r in a round bar of radius R. */
function tube(r: number, R: number, h: number, x = 0, n = 32): Float32Array {
  const o: number[] = []
  for (let i = 0; i < n; i++) {
    const p = (q: number, k: number, z: number): P => [x + q * Math.cos((2 * Math.PI * k) / n), q * Math.sin((2 * Math.PI * k) / n), z]
    const j = (i + 1) % n
    o.push(...quad(p(R, i, 0), p(R, j, 0), p(R, j, h), p(R, i, h)))
    o.push(...quad(p(r, j, 0), p(r, i, 0), p(r, i, h), p(r, j, h)))
    o.push(...quad(p(r, i, h), p(R, i, h), p(R, j, h), p(r, j, h)))
    o.push(...quad(p(R, i, 0), p(r, i, 0), p(r, j, 0), p(R, j, 0)))
  }
  return new Float32Array(o)
}

function stl(soup: Float32Array): Uint8Array {
  const n = soup.length / 9
  const b = new Uint8Array(84 + n * 50)
  const d = new DataView(b.buffer)
  b.set(strToU8('solid but binary')) // some programs really write this
  d.setUint32(80, n, true)
  soup.forEach((v, i) => d.setFloat32(84 + Math.floor(i / 9) * 50 + 12 + (i % 9) * 4, v, true))
  return b
}

test('reads binary and text STL files, and refuses others', () => {
  const t = tube(2, 5, 10)
  expect(readStl(stl(t))).toEqual(t)
  expect([...readStl(strToU8('solid a\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 1e1 0 0\nvertex 0 2 0\nendloop\nendfacet'))]).toEqual([0, 0, 0, 10, 0, 0, 0, 2, 0])
  expect(() => readStl(strToU8('hello'))).toThrow()
})

test('finds a hole and not the outside of the bar', () => {
  const holes = findHoles(weld(tube(1.6, 5, 12, 40)))
  expect(holes).toHaveLength(1)
  expect(holes[0]!.r).toBeCloseTo(1.6, 1)
  expect(holes[0]!.lo[0]).toBeCloseTo(40, 1)
  expect(Math.abs(holes[0]!.hi[2]! - holes[0]!.lo[2]!)).toBeCloseTo(12, 1)
})

test('the light copy keeps size and volume, and survives saving', async () => {
  const m = weld(tube(3, 10, 20, 0, 800))
  const l = await lighten(m)
  expect(l.index.length).toBeLessThan(m.index.length / 2)
  const back = decodeView(encodeView(l).buffer)
  expect(back.index).toEqual(l.index)
  bounds(back.points).size.forEach((v, k) => expect(v).toBeCloseTo(bounds(m.points).size[k]!, 0))
  expect(volume(back) / volume(m)).toBeCloseTo(1, 1)
  expect(volume(m)).toBeCloseTo((Math.PI * (100 - 9) * 20) / 1000, 1)
})

test('a 3MF file keeps names, units and places', () => {
  const mesh = '<mesh><vertices><vertex x="0" y="0" z="0"/><vertex x="1" y="0" z="0"/><vertex x="0" y="1" z="0"/></vertices><triangles><triangle v1="0" v2="1" v3="2"/></triangles></mesh>'
  const file = zipSync({
    '3D/3dmodel.model': strToU8(
      `<?xml version="1.0"?><model unit="centimeter" xmlns:p="x"><resources><object id="1" name="Leg &amp; foot">${mesh}</object>
       <object id="2"><components><component objectid="1" transform="1 0 0 0 1 0 0 0 1 1 0 0"/><component p:path="/3D/Objects/a.model" objectid="7"/></components></object></resources>
       <build><item objectid="2" transform="1 0 0 0 1 0 0 0 1 0 5 0"/><item objectid="1"/></build></model>`,
    ),
    '3D/Objects/a.model': strToU8(`<model unit="millimeter"><resources><object id="7">${mesh}</object></resources></model>`),
    'Metadata/model_settings.config': strToU8('<config><object id="2"><metadata key="name" value="Table"/><part id="1"><metadata key="name" value="No"/></part></object></config>'),
  })
  const [leg, other] = read3mf(file)
  expect(leg!.name).toBe('Leg & foot')
  expect(leg!.soup[3]).toBe(10)
  expect(leg!.places.map((m) => m.slice(12, 15))).toEqual([[10, 50, 0], [0, 0, 0]])
  expect(other!.name).toBe('Table')
  expect(other!.soup[3]).toBe(1)
})

test('sees that one shape was used twice', () => {
  const a = tube(1, 2, 3, 0, 8)
  const b = a.map((v, i) => (i % 3 === 0 ? -a[i + 1]! + 7 : i % 3 === 1 ? a[i - 1]! : v)) // turned a quarter, moved 7
  expect(same(a, b)!.slice(12, 15).map((v) => Math.round(v))).toEqual([7, 0, 0])
  expect(same(a, a.map((v, i) => (i % 3 === 0 ? v * 1.1 : v)))).toBeNull()
})

test('reads time and filament from sliced files', () => {
  expect(readSliced(strToU8('; filament used [g] = 12.5, 2.5\n; estimated printing time (normal mode) = 1h 30m 0s\n; filament_type = PETG;PLA\n'))).toEqual([{ plate: 1, hours: 1.5, grams: 15, material: 'PETG' }])
  expect(readSliced(strToU8('; model printing time: 1h; total estimated time: 2h 0m\n; total filament weight [g] : 20.1\n'))[0]).toMatchObject({ hours: 2, grams: 20.1 })
  expect(readSliced(strToU8('G1 X0'))).toEqual([])
  const bambu = '<config><plate><metadata key="index" value="2"/><metadata key="prediction" value="7200"/><metadata key="weight" value="31.4"/><filament id="1" type="TPU" used_m="1" used_g="31.4"/></plate></config>'
  expect(readSliced(zipSync({ 'Metadata/slice_info.config': strToU8(bambu) }))).toEqual([{ plate: 2, hours: 2, grams: 31.4, material: 'TPU' }])
})

test('guesses are sensible', () => {
  expect(likelyUnit([80, 20, 10])).toBe('mm')
  expect(likelyUnit([2, 1, 0.5])).toBe('inch')
  expect(likelyUnit([0.08, 0.02, 0.01])).toBe('m')
  expect(['wheel_x4.stl', '2x hook.stl', 'arm (3 pcs).stl', 'M3x20.stl', 'v2.stl'].map(quantityIn)).toEqual([4, 2, 3, 1, 1])
  expect(['a/b/lower_arm_x4.STL', '2x hook.stl', 'M3x20 cap.stl'].map(nameFrom)).toEqual(['lower arm', '2x hook', 'M3x20 cap'])
  const box = (x: number, y: number, s: number) => ({ lo: [x, y, 0], hi: [x + s, y + s, s] })
  expect(inPlace([box(0, 0, 10), box(0, 0, 20), box(0, 0, 30)])).toBe(false)
  expect(inPlace([box(-5, -5, 10), box(-10, -10, 20), box(-15, -15, 30)])).toBe(false)
  expect(inPlace([box(0, 0, 10), box(40, 0, 20), box(80, 3, 30)])).toBe(true)
  // A lamp of round parts, first as a pile and then put together.
  const round = (r: number, lo: number, hi: number) => ({ lo: [-r + r / 500, -r, lo], hi: [r, r, hi] })
  expect(inPlace([round(62, 0, 14), round(9, 0, 132), round(66, 0, 5), round(66, -78, 3)])).toBe(false)
  expect(inPlace([round(62, 0, 14), round(9, 14, 146), round(66, 146, 150), round(66, 150, 231)])).toBe(true)
  expect(estimate(100, 'PLA').grams).toBeCloseTo(86.8)
})
