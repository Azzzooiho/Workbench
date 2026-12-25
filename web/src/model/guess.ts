// SPDX-License-Identifier: AGPL-3.0-or-later

export const UNITS = { mm: 1, cm: 10, inch: 25.4, m: 1000 } as const
export type Unit = keyof typeof UNITS

/** A printed part is rarely smaller than 3 mm or larger than 600 mm. */
export const unlikely = (size: number[]) => Math.max(...size) < 3 || Math.max(...size) > 600

/** The unit that makes the size most like a printed part. */
export function likelyUnit(size: number[]): Unit {
  const max = Math.max(...size)
  if (!unlikely(size)) return 'mm'
  const fits = (Object.keys(UNITS) as Unit[]).filter((u) => max * UNITS[u] >= 10 && max * UNITS[u] <= 400)
  return fits.find((u) => u === 'inch') ?? fits[0] ?? 'mm'
}

/** "wheel_x4.stl", "4x wheel" or "wheel (4 pcs)" mean four of them. */
export function quantityIn(name: string): number {
  const m = /(?:^|[\s_\-(])(?:x\s?(\d{1,2})|(\d{1,2})\s?x|(\d{1,2})\s?(?:pcs|pieces|stuks|pièces))(?=$|[\s_\-).])/i.exec(name)
  const n = +(m?.[1] ?? m?.[2] ?? m?.[3] ?? 1)
  return n >= 1 && n <= 50 ? n : 1
}

/** "lower_arm_x4.STL" becomes "lower arm". */
export function nameFrom(path: string): string {
  const file = path.split('/').pop() ?? path
  const name = file.replace(/\.(stl|3mf|stp|step)$/i, '').replace(/[_\s]+/g, ' ').trim()
  return (name.replace(/[\s\-(]*\b(?:x\s?\d{1,2}|\d{1,2}\s?x)\b\)?$/i, '').trim() || name || file).slice(0, 120)
}

export interface Box {
  lo: number[]
  hi: number[]
}

/** Whether two parts take up the same space: over 30% of the smaller one's box. */
export function overlap(a: Box, b: Box): boolean {
  const space = (lo: number[], hi: number[]) => lo.reduce((v, l, k) => v * Math.max(0, hi[k]! - l), 1)
  const both = space(a.lo.map((v, k) => Math.max(v, b.lo[k]!)), a.hi.map((v, k) => Math.min(v, b.hi[k]!)))
  return both > 0.3 * Math.min(space(a.lo, a.hi), space(b.lo, b.hi))
}

/**
 * Whether loose STL files already sit where they belong. Files exported one
 * by one lie in a pile: measured on a real kit of 262 files, 77% of the pairs
 * overlap there, against 3% once the same kit is put together. A pile of round
 * parts overlaps less, but in all three directions most of its parts begin at,
 * or are centred on, the same number.
 */
export function inPlace(boxes: Box[]): boolean {
  let pairs = 0
  let over = 0
  boxes.forEach((a, i) => {
    for (const b of boxes.slice(0, i)) {
      pairs++
      if (overlap(a, b)) over++
    }
  })
  return pairs > 0 && over / pairs < 0.3 && ![0, 1, 2].every((k) => 2 * alike(boxes, k) > boxes.length)
}

/** The most boxes that share a start or a middle in one direction. */
function alike(boxes: Box[], k: number): number {
  // Not exactly the same: a circle made of flat pieces is a little lopsided.
  const most = (f: (b: Box) => number) => {
    const at = boxes.map(f)
    return Math.max(...at.map((a) => at.filter((b) => Math.abs(a - b) < 0.2).length))
  }
  return Math.max(
    most((b) => b.lo[k]!),
    most((b) => (b.lo[k]! + b.hi[k]!) / 2),
  )
}

export const MATERIALS = ['PLA', 'PLA+', 'PETG', 'TPU', 'ABS', 'ASA', 'Nylon', 'PC'] as const
const DENSITY: Record<string, number> = { TPU: 1.21, ABS: 1.04, ASA: 1.07, PETG: 1.27, Nylon: 1.14, PC: 1.2 }

/**
 * A rough guess from the volume alone: 70% of a solid block, at 13 grams per
 * hour. Always shown as an estimate.
 */
export function estimate(volume: number, material: string) {
  const grams = volume * (DENSITY[material] ?? 1.24) * 0.7
  return { grams, hours: grams / 13 }
}
