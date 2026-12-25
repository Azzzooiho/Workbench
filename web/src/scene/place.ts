// SPDX-License-Identifier: AGPL-3.0-or-later
import { Matrix4, Quaternion, Vector3 } from 'three'

/** The end of a hole: where it is, and the direction that leads out of it. */
export interface End {
  at: Vector3
  out: Vector3
  /** How long the hole is. */
  depth: number
  r: number
}

const turnAround = (at: Vector3, q: Quaternion) =>
  new Matrix4()
    .makeTranslation(at)
    .multiply(new Matrix4().makeRotationFromQuaternion(q))
    .multiply(new Matrix4().makeTranslation(at.clone().negate()))

/** Moves a part (now at `m`) so that its hole end meets the target, face to face. */
export function join(m: Matrix4, part: End, target: End): Matrix4 {
  const q = new Quaternion().setFromUnitVectors(part.out.clone().normalize(), target.out.clone().normalize().negate())
  const at = part.at
  return new Matrix4().makeTranslation(target.at.clone().sub(at)).multiply(turnAround(at, q)).multiply(m)
}

/** Turns a part around the axis of a hole. */
export const spin = (m: Matrix4, axis: End, angle: number): Matrix4 =>
  turnAround(axis.at, new Quaternion().setFromAxisAngle(axis.out.clone().normalize(), angle)).multiply(m)

/** Flips a part over, so that the other end of its hole (`depth` long) meets the target. */
export function flip(m: Matrix4, axis: End, depth: number): Matrix4 {
  const side = new Vector3(1, 0, 0)
  if (Math.abs(axis.out.x) > 0.9) side.set(0, 1, 0)
  side.cross(axis.out).normalize()
  return new Matrix4()
    .makeTranslation(axis.out.clone().normalize().multiplyScalar(depth))
    .multiply(turnAround(axis.at, new Quaternion().setFromAxisAngle(side, Math.PI)))
    .multiply(m)
}

/** The angle around `axis` that brings `from` in line with `to`. */
export function lineUp(axis: End, from: Vector3, to: Vector3): number {
  const n = axis.out.clone().normalize()
  const flat = (p: Vector3) => p.clone().sub(axis.at).projectOnPlane(n)
  const a = flat(from)
  const b = flat(to)
  if (a.length() < 1e-3 || b.length() < 1e-3) return 0
  return Math.atan2(n.dot(a.clone().cross(b)), a.dot(b))
}
