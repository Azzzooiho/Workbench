// SPDX-License-Identifier: AGPL-3.0-or-later
import { wav } from './wav'
import { corrected } from './words'

test('a corrected word is noticed, a rewritten note is not', () => {
  expect(corrected('Le support du cerveau, est fragile.', 'Le support du servo, est fragile.')).toEqual({ heard: 'cerveau', meant: 'servo' })
  expect(corrected('en deux puces décolle', 'en TPU décolle')).toEqual({ heard: 'deux puces', meant: 'TPU' })
  expect(corrected('Le cerveau', 'Le cerveau avant')).toBeNull()
  expect(corrected('le bras.', 'Le bras')).toBeNull()
  expect(corrected('un deux trois quatre cinq', 'a b c d e')).toBeNull()
  expect(corrected('', 'typed')).toBeNull()
})

test('sound for the speech program has the right shape', () => {
  const b = new DataView(wav(new Float32Array([0, 1, -2])))
  expect(b.byteLength).toBe(50)
  expect([b.getUint32(24, true), b.getUint32(40, true), b.getInt16(46, true), b.getInt16(48, true)]).toEqual([16000, 6, 32767, -32767])
})
