// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Hole, Mesh } from './mesh'

const deg = Math.PI / 180

/** The direction that a set of wall directions has least of (3x3, Jacobi). */
function smallest(a: number[][]): { value: number; axis: number[] } {
  const v = [[1, 0, 0], [0, 1, 0], [0, 0, 1]]
  for (let s = 0; s < 12; s++) {
    for (const [p, q] of [[0, 1], [0, 2], [1, 2]] as const) {
      if (Math.abs(a[p]![q]!) < 1e-12) continue
      const th = (a[q]![q]! - a[p]![p]!) / (2 * a[p]![q]!)
      const t = Math.sign(th || 1) / (Math.abs(th) + Math.hypot(th, 1))
      const c = 1 / Math.hypot(t, 1)
      const n = t * c
      for (let k = 0; k < 3; k++) {
        const x = a[k]![p]!
        const y = a[k]![q]!
        a[k]![p] = c * x - n * y
        a[k]![q] = n * x + c * y
      }
      for (let k = 0; k < 3; k++) {
        const x = a[p]![k]!
        const y = a[q]![k]!
        a[p]![k] = c * x - n * y
        a[q]![k] = n * x + c * y
        const e = v[k]![p]!
        const f = v[k]![q]!
        v[k]![p] = c * e - n * f
        v[k]![q] = n * e + c * f
      }
    }
  }
  const d = [a[0]![0]!, a[1]![1]!, a[2]![2]!]
  const m = d.indexOf(Math.min(...d))
  return { value: d[m]!, axis: v.map((r) => r[m]!) }
}

const dot = (a: number[], b: number[]) => a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!
const cross = (a: number[], b: number[]) => [a[1]! * b[2]! - a[2]! * b[1]!, a[2]! * b[0]! - a[0]! * b[2]!, a[0]! * b[1]! - a[1]! * b[0]!]

/** Least squares circle through flat points: middle and radius. */
function circle(xy: number[][]): { x: number; y: number; r: number } | null {
  const mx = xy.reduce((s, p) => s + p[0]!, 0) / xy.length
  const my = xy.reduce((s, p) => s + p[1]!, 0) / xy.length
  let uu = 0, vv = 0, uv = 0, a = 0, b = 0
  for (const [x, y] of xy) {
    const u = x! - mx
    const v = y! - my
    uu += u * u
    vv += v * v
    uv += u * v
    a += (u * (u * u + v * v)) / 2
    b += (v * (u * u + v * v)) / 2
  }
  const det = uu * vv - uv * uv
  if (Math.abs(det) < 1e-12) return null
  const x = (a * vv - b * uv) / det
  const y = (b * uu - a * uv) / det
  return { x: x + mx, y: y + my, r: Math.sqrt(x * x + y * y + (uu + vv) / xy.length) }
}

/** Finds round holes between 0.5 and 15 mm in radius: screws, pins, axles. */
export function findHoles({ points: P, index: T }: Mesh, max = 300): Hole[] {
  const n = T.length / 3
  const pt = (i: number) => [P[i * 3]!, P[i * 3 + 1]!, P[i * 3 + 2]!]
  const normal: number[][] = []
  const area: number[] = []
  for (let f = 0; f < n; f++) {
    const [a, b, c] = [pt(T[f * 3]!), pt(T[f * 3 + 1]!), pt(T[f * 3 + 2]!)]
    const x = cross([b[0]! - a[0]!, b[1]! - a[1]!, b[2]! - a[2]!], [c[0]! - a[0]!, c[1]! - a[1]!, c[2]! - a[2]!])
    const l = Math.hypot(...x)
    area.push(l / 2)
    normal.push(l ? x.map((v) => v / l) : [0, 0, 0])
  }
  // Neighbours: triangles that share an edge.
  const edge = new Map<number, number>()
  const pairs: [number, number, number][] = []
  const curved = new Uint8Array(n)
  const count = P.length / 3
  for (let f = 0; f < n; f++) {
    for (let k = 0; k < 3; k++) {
      const a = T[f * 3 + k]!
      const b = T[f * 3 + ((k + 1) % 3)]!
      const key = Math.min(a, b) * count + Math.max(a, b)
      const g = edge.get(key)
      if (g === undefined) edge.set(key, f)
      else {
        const angle = Math.acos(Math.max(-1, Math.min(1, dot(normal[f]!, normal[g]!))))
        if (angle < 28 * deg) {
          pairs.push([f, g, angle])
          if (angle > 2 * deg) curved[f] = curved[g] = 1
        }
      }
    }
  }
  // Groups of triangles that bend softly into each other.
  const up = Int32Array.from({ length: n }, (_, i) => i)
  const root = (i: number): number => {
    while (up[i] !== i) i = up[i] = up[up[i]!]!
    return i
  }
  for (const [f, g] of pairs) if (curved[f] && curved[g]) up[root(f)] = root(g)
  const groups = new Map<number, number[]>()
  for (let f = 0; f < n; f++) {
    if (!curved[f]) continue
    const r = root(f)
    const list = groups.get(r)
    if (list) list.push(f)
    else groups.set(r, [f])
  }
  const out: Hole[] = []
  for (const faces of groups.values()) {
    if (faces.length < 8) continue
    const m = [[0, 0, 0], [0, 0, 0], [0, 0, 0]]
    let total = 0
    for (const f of faces) {
      total += area[f]!
      for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) m[i]![j]! += normal[f]![i]! * normal[f]![j]! * area[f]!
    }
    const { value, axis } = smallest(m.map((r) => r.map((v) => v / total)))
    if (value > 1e-3) continue // not a straight tube
    const l = cross(axis, Math.abs(axis[0]!) < 0.9 ? [1, 0, 0] : [0, 1, 0])
    const u = l.map((v) => v / Math.hypot(...l))
    const w = cross(axis, u)
    const corners = [...new Set(faces.flatMap((f) => [T[f * 3]!, T[f * 3 + 1]!, T[f * 3 + 2]!]))].map(pt)
    const xy = corners.map((p) => [dot(p, u), dot(p, w)])
    const c = circle(xy)
    if (!c || c.r < 0.5 || c.r > 15) continue
    if (xy.some(([x, y]) => Math.abs(Math.hypot(x! - c.x, y! - c.y) - c.r) > 0.08 * c.r)) continue
    // The walls of a hole look at its middle; those of a pin look away.
    let out1 = 0
    for (const f of faces) {
      const p = pt(T[f * 3]!)
      out1 += (dot(p, u) - c.x) * dot(normal[f]!, u) + (dot(p, w) - c.y) * dot(normal[f]!, w)
    }
    if (out1 > 0) continue
    const turn = xy.map(([x, y]) => Math.atan2(y! - c.y, x! - c.x)).sort((a, b) => a - b)
    let gap = turn[0]! + 2 * Math.PI - turn[turn.length - 1]!
    for (let i = 1; i < turn.length; i++) gap = Math.max(gap, turn[i]! - turn[i - 1]!)
    if (gap > 100 * deg) continue
    let lo = Infinity
    let hi = -Infinity
    for (const p of corners) {
      const t = dot(p, axis)
      lo = Math.min(lo, t)
      hi = Math.max(hi, t)
    }
    if (hi - lo < 0.2) continue
    const at = (t: number) => [0, 1, 2].map((k) => +(c.x * u[k]! + c.y * w[k]! + t * axis[k]!).toFixed(3))
    out.push({ r: +c.r.toFixed(2), lo: at(lo), hi: at(hi) })
  }
  return out.sort((a, b) => a.r - b.r).slice(0, max)
}
