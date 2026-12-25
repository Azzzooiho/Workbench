// SPDX-License-Identifier: AGPL-3.0-or-later
import { MeshoptSimplifier } from 'meshoptimizer'
import { bounds, type Mesh } from './mesh'

/** Makes the light copy for viewing. The original file is never changed. */
export async function lighten(mesh: Mesh): Promise<Mesh> {
  // A small model is light already, and would only lose its round edges.
  if (mesh.index.length <= 12_000) return mesh
  await MeshoptSimplifier.ready
  const size = Math.max(...bounds(mesh.points).size)
  const scale = MeshoptSimplifier.getScale(mesh.points, 3)
  let error = Math.min(0.08, size * 0.003)
  let index = mesh.index
  // At most about 60,000 triangles for one part, whatever it takes.
  for (let i = 0; i < 8; i++, error *= 2) {
    index = MeshoptSimplifier.simplify(mesh.index, mesh.points, 3, 0, error / scale, [])[0] as Uint32Array
    if (index.length <= 180_000) break
  }
  if (!index.length) index = mesh.index
  const map = new Map<number, number>()
  const points: number[] = []
  const out = index.map((old) => {
    let n = map.get(old)
    if (n === undefined) {
      n = map.size
      map.set(old, n)
      points.push(mesh.points[old * 3]!, mesh.points[old * 3 + 1]!, mesh.points[old * 3 + 2]!)
    }
    return n
  })
  return { points: new Float32Array(points), index: out }
}
