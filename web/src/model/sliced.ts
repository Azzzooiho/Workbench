// SPDX-License-Identifier: AGPL-3.0-or-later
import { strFromU8, unzipSync } from 'fflate'

/** What a sliced file says about one print plate. */
export interface Plate {
  plate: number
  hours: number
  grams: number
  material: string
}

/** "1d 2h 3m 4s" in hours. */
function hours(s: string): number {
  let t = 0
  for (const m of s.matchAll(/(\d+)\s*([dhms])/g)) t += (+m[1]! * { d: 86400, h: 3600, m: 60, s: 1 }[m[2] as 'd' | 'h' | 'm' | 's']) / 3600
  return t
}
const sum = (s: string) => s.split(/[,;]/).reduce((a, v) => a + (parseFloat(v) || 0), 0)

/** Reads the comments that slicers write at the start or end of G-code. */
export function readGcode(bytes: Uint8Array): Plate | null {
  const cut = 400_000
  const text = strFromU8(bytes.length > 2 * cut ? join(bytes.subarray(0, cut), bytes.subarray(-cut)) : bytes)
  const get = (re: RegExp) => re.exec(text)?.[1]?.trim() ?? ''
  const cura = /^;TIME:(\d+)/m.exec(text)
  const time =
    hours(get(/total estimated time:\s*([^;\n]+)/i)) || // Bambu Studio, Orca for Bambu printers
    hours(get(/^; estimated printing time \(normal mode\)\s*=\s*(.+)$/m)) || // PrusaSlicer, Orca
    (cura ? +cura[1]! / 3600 : 0)
  const grams = sum(get(/^; total filament weight \[g\]\s*:\s*(.+)$/m)) || sum(get(/^; filament used \[g\]\s*=\s*(.+)$/m)) || sum(get(/^; total filament used \[g\]\s*=\s*(.+)$/m))
  return time || grams ? { plate: 1, hours: time, grams, material: get(/^; filament_type\s*=\s*([^;\n]+)/m) } : null
}

function join(a: Uint8Array, b: Uint8Array) {
  const o = new Uint8Array(a.length + b.length)
  o.set(a)
  o.set(b, a.length)
  return o
}

/**
 * Reads time and filament from .gcode, or from a sliced .3mf of Bambu Studio
 * or Orca. UNVERIFIED: the .3mf part follows the layout of
 * Metadata/slice_info.config as those programs write it, but was not yet
 * tried with a file from the owner's own slicer.
 */
export function readSliced(bytes: Uint8Array): Plate[] {
  if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) {
    const p = readGcode(bytes)
    return p ? [p] : []
  }
  const zip = unzipSync(bytes, { filter: (f) => /^Metadata\/(slice_info\.config|plate_\d+\.gcode)$/i.test(f.name) })
  const plates: Plate[] = []
  const info = Object.entries(zip).find(([n]) => /slice_info/i.test(n))
  if (info) {
    for (const [, body] of strFromU8(info[1]).matchAll(/<plate>([\s\S]*?)<\/plate>/g)) {
      const meta = (k: string) => new RegExp(`<metadata\\s+key="${k}"\\s+value="([^"]*)"`).exec(body!)?.[1] ?? ''
      const time = (parseFloat(meta('prediction')) || 0) / 3600
      const used = [...body!.matchAll(/<filament\s[^>]*>/g)].map((m) => m[0])
      const grams = parseFloat(meta('weight')) || used.reduce((a, f) => a + (parseFloat(/used_g="([^"]*)"/.exec(f)?.[1] ?? '') || 0), 0)
      if (time || grams) plates.push({ plate: +meta('index') || plates.length + 1, hours: time, grams, material: /\stype="([^"]*)"/.exec(used[0] ?? '')?.[1] ?? '' })
    }
  }
  if (plates.length) return plates
  for (const [name, data] of Object.entries(zip)) {
    const p = /\.gcode$/i.test(name) ? readGcode(data) : null
    if (p) plates.push({ ...p, plate: +(/plate_(\d+)/i.exec(name)?.[1] ?? 1) })
  }
  return plates.sort((a, b) => a.plate - b.plate)
}
