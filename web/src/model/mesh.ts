// SPDX-License-Identifier: AGPL-3.0-or-later

/** Triangles as loose corners: 9 numbers each. */
export type Soup = Float32Array

/** One model out of a file, and where its pieces sit when the file says so. */
export interface Model {
  name: string
  soup: Soup
  /** 16 numbers per piece, column by column. */
  places: number[][]
  /** Whether the file stores its units. STL files do not. */
  exact: boolean
  /** Whether the places are those of the whole object, not of a print plate. */
  placed: boolean
}

export interface Mesh {
  points: Float32Array
  index: Uint32Array
}

export interface Hole {
  r: number
  lo: number[]
  hi: number[]
}

export const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]

export function bounds(p: ArrayLike<number>) {
  const lo = [Infinity, Infinity, Infinity]
  const hi = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < p.length; i++) {
    const k = i % 3
    const v = p[i]!
    if (v < lo[k]!) lo[k] = v
    if (v > hi[k]!) hi[k] = v
  }
  return { lo, hi, size: hi.map((h, k) => h - lo[k]!) }
}

/** Joins corners that are in the same spot, so that triangles know their neighbours. */
export function weld(soup: Soup): Mesh {
  const step = Math.max(...bounds(soup).size, 1e-6) / 2e6
  const seen = new Map<string, number>()
  const points: number[] = []
  const index: number[] = []
  for (let i = 0; i + 8 < soup.length; i += 9) {
    const t: number[] = []
    for (let c = 0; c < 9; c += 3) {
      const x = soup[i + c]!
      const y = soup[i + c + 1]!
      const z = soup[i + c + 2]!
      const key = `${Math.round(x / step)},${Math.round(y / step)},${Math.round(z / step)}`
      let n = seen.get(key)
      if (n === undefined) {
        n = points.length / 3
        seen.set(key, n)
        points.push(x, y, z)
      }
      t.push(n)
    }
    if (t[0] !== t[1] && t[1] !== t[2] && t[0] !== t[2]) index.push(...t)
  }
  return { points: new Float32Array(points), index: new Uint32Array(index) }
}

/** Volume in cubic centimetres of a closed model in millimetres. */
export function volume({ points: p, index: t }: Mesh): number {
  let v = 0
  for (let i = 0; i < t.length; i += 3) {
    const a = t[i]! * 3
    const b = t[i + 1]! * 3
    const c = t[i + 2]! * 3
    v +=
      p[a]! * (p[b + 1]! * p[c + 2]! - p[b + 2]! * p[c + 1]!) +
      p[a + 1]! * (p[b + 2]! * p[c]! - p[b]! * p[c + 2]!) +
      p[a + 2]! * (p[b]! * p[c + 1]! - p[b + 1]! * p[c]!)
  }
  return Math.abs(v) / 6000
}
