import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fitBoards } from '../src/live/fit.js'

test('twelve boards fit on a laptop, and too many boards scroll', () => {
  const { columns, side } = fitBoards(12, 1248, 560), rows = Math.ceil(12 / columns)
  assert.ok(columns * (side + 26) + 16 * (columns - 1) <= 1248 && rows * (side + 116) + 16 * (rows - 1) <= 560)
  assert.equal(columns, 6)
  assert.equal(fitBoards(1, 1248, 560).columns, 1)
  assert.equal(fitBoards(24, 1248, 560), null)
})
