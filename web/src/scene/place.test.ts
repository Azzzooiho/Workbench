// SPDX-License-Identifier: AGPL-3.0-or-later
import { Matrix4, Vector3 } from 'three'
import { flip, join, lineUp, spin, type End } from './place'

const v = (x: number, y: number, z: number) => new Vector3(x, y, z)
const near = (a: Vector3, b: Vector3) => expect(a.distanceTo(b)).toBeLessThan(1e-6)
const bottom: End = { at: v(5, 5, 0), out: v(0, 0, -1), depth: 4, r: 1.6 }
const target: End = { at: v(30, 0, 10), out: v(1, 0, 0), depth: 8, r: 1.6 }

test('a part lands face to face on a hole, on the outside', () => {
  const m = join(new Matrix4(), bottom, target)
  near(v(5, 5, 0).applyMatrix4(m), target.at)
  near(v(5, 5, 4).applyMatrix4(m), v(34, 0, 10))
})

test('flipping puts the other face on the hole', () => {
  const m = flip(join(new Matrix4(), bottom, target), target, bottom.depth)
  near(v(5, 5, 4).applyMatrix4(m), target.at)
  near(v(5, 5, 0).applyMatrix4(m), v(34, 0, 10))
})

test('a second pair of holes lines the part up', () => {
  const m = join(new Matrix4(), bottom, target)
  const second = v(15, 5, 0).applyMatrix4(m)
  const goal = v(30, 6, 18)
  const turned = spin(m, target, lineUp(target, second, goal))
  near(v(15, 5, 0).applyMatrix4(turned), goal)
  near(v(5, 5, 0).applyMatrix4(turned), target.at)
  expect(lineUp(target, target.at, goal)).toBe(0)
})
