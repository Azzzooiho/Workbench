// SPDX-License-Identifier: AGPL-3.0-or-later
import { bounds, type Mesh } from './mesh'

// The light copy as a file. internal/store/view.go describes and checks it.
const HEADER = 28

export function encodeView({ points, index }: Mesh): Uint8Array<ArrayBuffer> {
  const { lo, size } = bounds(points)
  const n = points.length / 3
  const start = HEADER + n * 6 + (n % 2) * 2
  const out = new Uint8Array(start + index.length * 4)
  const d = new DataView(out.buffer)
  out.set([87, 66, 86, 49]) // WBV1
  d.setUint32(4, n, true)
  d.setUint32(8, index.length, true)
  lo.forEach((v, k) => d.setFloat32(12 + k * 4, v, true))
  const step = Math.max(...size) / 65535 || 1
  d.setFloat32(24, step, true)
  points.forEach((v, i) => d.setUint16(HEADER + i * 2, Math.max(0, Math.min(65535, Math.round((v - lo[i % 3]!) / step))), true))
  index.forEach((v, i) => d.setUint32(start + i * 4, v, true))
  return out
}

export function decodeView(buf: ArrayBuffer): Mesh {
  const d = new DataView(buf)
  if (buf.byteLength < HEADER || d.getUint32(0) !== 0x57425631) throw new Error('view')
  const n = d.getUint32(4, true)
  const lo = [12, 16, 20].map((o) => d.getFloat32(o, true))
  const step = d.getFloat32(24, true)
  const q = new Uint16Array(buf, HEADER, n * 3)
  return {
    points: Float32Array.from(q, (v, i) => lo[i % 3]! + v * step),
    index: new Uint32Array(buf, HEADER + n * 6 + (n % 2) * 2, d.getUint32(8, true)),
  }
}
