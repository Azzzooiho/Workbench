// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Part, Project } from '../api'
import { estimate } from '../model/guess'

export const STATES = ['todo', 'printing', 'printed', 'fitted'] as const
export type StateName = (typeof STATES)[number]
export type Counts = Record<StateName, number>

export const counts = (p: Part): Counts => ({ todo: p.quantity - p.printing - p.printed - p.fitted, printing: p.printing, printed: p.printed, fitted: p.fitted })
export const isSolid = (s: StateName) => s === 'printed' || s === 'fitted'

/** The state of piece number i: fitted ones first, then printed, then printing. */
export function pieceState(p: Part, i: number): StateName {
  if (i < p.fitted) return 'fitted'
  if (i < p.fitted + p.printed) return 'printed'
  return i < p.fitted + p.printed + p.printing ? 'printing' : 'todo'
}

/** Moves one piece to a state, taking the nearest one from the states before it, or else after it. */
export function moveOne(p: Part, to: StateName): Part | null {
  const c = counts(p)
  const at = STATES.indexOf(to)
  const from = STATES.slice(0, at).reverse().find((s) => c[s] > 0) ?? STATES.slice(at + 1).find((s) => c[s] > 0)
  if (!from) return null
  c[from]--
  c[to]++
  return { ...p, printing: c.printing, printed: c.printed, fitted: c.fitted }
}

/** Hours and grams for one piece, and whether they are only a guess. */
export function cost(p: Part): { hours: number; grams: number; guess: boolean } {
  const e = estimate(p.versions[0]?.volume ?? 0, p.material)
  return { hours: p.hours || e.hours, grams: p.grams || e.grams, guess: !p.hours || !p.grams }
}

export function summary(parts: Part[]) {
  let all = 0
  let solid = 0
  let hours = 0
  let grams = 0
  let guess = false
  for (const p of parts) {
    const c = counts(p)
    const left = c.todo + c.printing
    const one = cost(p)
    all += p.quantity
    solid += c.printed + c.fitted
    hours += left * one.hours
    grams += left * one.grams
    guess ||= left > 0 && one.guess
  }
  return { all, solid, left: all - solid, hours, grams, guess, percent: all ? Math.floor((100 * solid) / all) : 0 }
}

/** The part chosen as next, or else the first one that still has to be printed. */
export function nextPart(p: Project): Part | undefined {
  const open = p.parts.filter((x) => counts(x).todo > 0)
  return open.find((x) => x.id === p.nextPart) ?? open[0]
}
