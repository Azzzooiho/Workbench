// SPDX-License-Identifier: AGPL-3.0-or-later
import occt from 'occt-import-js'
import wasm from 'occt-import-js/dist/occt-import-js.wasm?url'
import { same } from './same'
import { bounds, IDENTITY, type Model } from './mesh'
import { serve } from './rpc'

// Reads STEP files. It has a worker of its own because the library writes
// small functions while it runs, which the rest of the site forbids; the
// server allows it for this file only (see stepWorker in internal/server).

const api = {
  async step(bytes: Uint8Array): Promise<(Model & { size: number[] })[]> {
    const lib = await occt({ locateFile: () => wasm })
    const r = lib.ReadStepFile(bytes, { linearUnit: 'millimeter', linearDeflectionType: 'absolute_value', linearDeflection: 0.1, angularDeflection: 0.4 })
    if (!r.success || !r.meshes.length) throw new Error('step')
    const out: (Model & { size: number[]; index: number[]; p: number[] })[] = []
    for (const m of r.meshes) {
      const p = m.attributes.position.array
      const index = m.index.array
      // The same part used twice is one part with two places.
      const twin = out.find((o) => o.name === m.name && o.index.length === index.length && o.p.length === p.length)
      const move = twin && same(twin.p, p)
      if (twin && move) {
        twin.places.push(move)
        continue
      }
      const soup = new Float32Array(index.length * 3)
      index.forEach((v, i) => soup.set([p[v * 3]!, p[v * 3 + 1]!, p[v * 3 + 2]!], i * 3))
      out.push({ name: m.name, soup, places: [IDENTITY], exact: true, placed: true, size: bounds(soup).size, index, p })
    }
    return out.map(({ name, soup, places, exact, placed, size }) => ({ name, soup, places, exact, placed, size }))
  },
}

export type StepApi = typeof api
serve(api)
