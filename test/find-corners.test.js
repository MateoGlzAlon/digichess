import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import * as ort from 'onnxruntime-web/wasm'
import { boardProjection } from '../src/corners/corners.js'
import { findCorners } from '../src/corners/find-corners.js'

const W = 640, H = 480
const START = 'b'.repeat(16) + '.'.repeat(32) + 'w'.repeat(16)

ort.env.wasm.numThreads = 1
const session = await ort.InferenceSession.create(new Uint8Array(readFileSync(new URL('../src/model/squares.onnx', import.meta.url))))
const run = async (board, lean) => (await session.run({ board: new ort.Tensor('float32', board, [1, 3, 288, 288]), lean: new ort.Tensor('float32', lean, [1, 2, 12, 12]) })).squares.data
const find = (rgba, position = START) => findCorners(rgba, W, H, position, run)

// A picture with boards that show this position, with round pieces
function draw(boards, position = START) {
  const rgba = new Uint8ClampedArray(W * H * 4).fill(110), n = 1600
  for (const corners of boards) {
    const at = boardProjection(corners)
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const u = i / n * 8, v = j / n * 8, row = Math.floor(v), piece = Math.hypot(u % 1 - 0.5, v % 1 - 0.5) < 0.33 && position[row * 8 + Math.floor(u)]
      const [x, y] = at(u / 8, v / 8).map(Math.floor)
      if (x >= 0 && y >= 0 && x < W && y < H) rgba.fill(piece === 'b' ? 35 : piece === 'w' ? 215 : (Math.floor(u) + row) % 2 ? 80 : 190, (y * W + x) * 4, (y * W + x) * 4 + 3)
    }
  }
  return rgba
}
const off = (a, b) => Math.max(...a.map((p, i) => Math.hypot(p[0] - b[i][0], p[1] - b[i][1])))
const BOARD = [[200, 130], [500, 150], [560, 430], [120, 400]]

test('finds the board from any side, with White on ranks 1 and 2', async () => {
  for (const turns of [0, 1, 2, 3]) {
    const corners = BOARD.map((_, i) => BOARD[(i + turns) % 4]), found = await find(draw([corners]))
    assert.ok(found?.sure && off(found.corners, corners) < 3, `turned ${turns}: ${JSON.stringify(found)}`)
  }
})

test('finds the board in the middle of a game', async () => {
  const position = 'b.bqkb.rpp.p.ppp..n..n....p.p.....B.P........N..PPPP.PPPRNBQK..R'.replace(/[^.]/g, c => c === 'b' ? 'b' : c === c.toLowerCase() ? 'b' : 'w')
  for (const turns of [0, 1, 2, 3]) {
    const corners = BOARD.map((_, i) => BOARD[(i + turns) % 4]), found = await find(draw([corners], position), position)
    assert.ok(found?.sure && off(found.corners, corners) < 3, `turned ${turns}: ${JSON.stringify(found)}`)
  }
})

test('is not sure of a board with other pieces', async () => {
  const found = await find(draw([BOARD], '.'.repeat(24) + 'w'.repeat(8) + '.'.repeat(32)))
  assert.ok(!found?.sure, JSON.stringify(found))
})

test('takes the real board and not a digital one in a corner of the video', async () => {
  const digital = [[10, 10], [130, 10], [130, 130], [10, 130]]
  assert.ok(off((await find(draw([digital, BOARD]))).corners, BOARD) < 3)
  assert.equal(await find(draw([digital])), null)
})

test('does not see a board where there is none', async () => {
  assert.equal(await find(draw([])), null)
  const noise = new Uint8ClampedArray(W * H * 4)
  let seed = 5
  for (let i = 0; i < noise.length; i++) noise[i] = (seed = seed * 16807 % 2147483647) % 256
  assert.equal(await find(noise), null)
})
