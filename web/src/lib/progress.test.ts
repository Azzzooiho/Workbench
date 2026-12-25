// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Part, Project } from '../api'
import { counts, moveOne, nextPart, pieceState, summary } from './progress'

const part = (p: Partial<Part>): Part => ({ id: 1, name: 'Foot', material: 'PLA', color: '', quantity: 4, printing: 0, printed: 0, fitted: 0, hours: 0, grams: 0, source: '', placements: [], notes: 0, versions: [], ...p })

test('one press moves one piece', () => {
  const a = moveOne(part({}), 'printed')!
  expect(counts(a)).toEqual({ todo: 3, printing: 0, printed: 1, fitted: 0 })
  const b = moveOne(moveOne(a, 'fitted')!, 'printing')!
  expect(counts(b)).toEqual({ todo: 2, printing: 1, printed: 0, fitted: 1 })
  expect(counts(moveOne(b, 'printed')!)).toEqual({ todo: 2, printing: 0, printed: 1, fitted: 1 })
  expect(counts(moveOne(part({ quantity: 1, fitted: 1 }), 'todo')!).todo).toBe(1)
  expect(moveOne(part({ quantity: 1 }), 'todo')).toBeNull()
  expect([0, 1, 2, 3].map((i) => pieceState(b, i))).toEqual(['fitted', 'printing', 'todo', 'todo'])
})

test('what is left, and when it is only a guess', () => {
  const s = summary([part({ hours: 2, grams: 10, printed: 1 }), part({ quantity: 1, fitted: 1 })])
  expect(s).toMatchObject({ all: 5, solid: 2, left: 3, hours: 6, grams: 30, guess: false, percent: 40 })
  expect(summary([part({ hours: 2 })]).guess).toBe(true)
})

test('the chosen part is next until nothing of it is left to print', () => {
  const p = { nextPart: 2, parts: [part({}), part({ id: 2 })] } as Project
  expect(nextPart(p)!.id).toBe(2)
  p.parts[1]!.printing = 4
  expect(nextPart(p)!.id).toBe(1)
})
