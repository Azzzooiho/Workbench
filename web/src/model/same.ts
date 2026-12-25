// SPDX-License-Identifier: AGPL-3.0-or-later

type V = [number, number, number]
const at = (p: ArrayLike<number>, i: number): V => [p[i * 3]!, p[i * 3 + 1]!, p[i * 3 + 2]!]
const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const unit = (a: V): V => {
  const l = Math.hypot(...a)
  return [a[0] / l, a[1] / l, a[2] / l]
}

/** Three directions made from three points, as columns. */
function frame(a: V, b: V, c: V): [V, V, V] {
  const x = unit(sub(b, a))
  const z = unit(cross(x, sub(c, a)))
  return [x, cross(z, x), z]
}

/** The move (turn and shift) that puts a exactly on b, or null when they differ. */
export function same(a: ArrayLike<number>, b: ArrayLike<number>): number[] | null {
  const n = a.length / 3
  if (n < 3 || a.length !== b.length) return null
  // Three points far apart, so that rounding hardly matters.
  const a0 = at(a, 0)
  const pick = (f: (p: V) => number) => {
    let best = 0
    let top = -1
    for (let i = 1; i < n; i++) {
      const d = f(at(a, i))
      if (d > top) [best, top] = [i, d]
    }
    return best
  }
  const i = pick((p) => Math.hypot(...sub(p, a0)))
  const x = sub(at(a, i), a0)
  const j = pick((p) => Math.hypot(...cross(x, sub(p, a0))))
  const A = frame(a0, at(a, i), at(a, j))
  const B = frame(at(b, 0), at(b, i), at(b, j))
  const R = [0, 1, 2].map((r) => [0, 1, 2].map((c) => B[0][r]! * A[0][c]! + B[1][r]! * A[1][c]! + B[2][r]! * A[2][c]!))
  const b0 = at(b, 0)
  const t = [0, 1, 2].map((r) => b0[r]! - (R[r]![0]! * a0[0] + R[r]![1]! * a0[1] + R[r]![2]! * a0[2]))
  for (let k = 0; k < n; k++) {
    const p = at(a, k)
    const q = at(b, k)
    for (let r = 0; r < 3; r++) {
      const d = R[r]![0]! * p[0] + R[r]![1]! * p[1] + R[r]![2]! * p[2] + t[r]! - q[r]!
      if (!(Math.abs(d) < 0.02)) return null
    }
  }
  return [R[0]![0]!, R[1]![0]!, R[2]![0]!, 0, R[0]![1]!, R[1]![1]!, R[2]![1]!, 0, R[0]![2]!, R[1]![2]!, R[2]![2]!, 0, t[0]!, t[1]!, t[2]!, 1]
}
