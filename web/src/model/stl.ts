// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Soup } from './mesh'

/** Reads a binary or text STL file. Throws when it is neither. */
export function readStl(bytes: Uint8Array): Soup {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const n = bytes.length >= 84 ? view.getUint32(80, true) : 0
  if (n > 0 && 84 + n * 50 <= bytes.length) {
    const out = new Float32Array(n * 9)
    for (let i = 0; i < n; i++) {
      for (let k = 0; k < 9; k++) out[i * 9 + k] = view.getFloat32(84 + i * 50 + 12 + k * 4, true)
    }
    return check(out)
  }
  const text = new TextDecoder().decode(bytes)
  if (!/^\s*solid/i.test(text)) throw new Error('stl')
  const out: number[] = []
  for (const m of text.matchAll(/vertex\s+(\S+)\s+(\S+)\s+(\S+)/gi)) out.push(+m[1]!, +m[2]!, +m[3]!)
  return check(new Float32Array(out.slice(0, out.length - (out.length % 9))))
}

function check(s: Soup): Soup {
  if (!s.length || s.some((v) => !Number.isFinite(v))) throw new Error('stl')
  return s
}
