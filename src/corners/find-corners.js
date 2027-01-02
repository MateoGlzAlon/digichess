// Finds a board in a picture, without any marks: first the points where four squares meet, then the grid that goes through
// most of them, and then where on that grid the board is: where the pieces that the model sees are those of the position.
import { boardReader } from '../model/squares.js'
import { turnCorners, validCorners } from './corners.js'
import { fitGrid, grayscale } from './refine-corners.js'

const POINTS = 160 // the strongest crossings that are looked at
const SEEDS = 60 // how many of them may start a grid
const LEAST = 10 // crossings that make a grid
const RING = Array.from({ length: 16 }, (_, i) => [Math.cos(i * Math.PI / 8), Math.sin(i * Math.PI / 8)])
const PLACES = 6 // on each grid, that the model looks at
const SURE = -0.35 // how well the pieces match, see match()
const GUESS = -0.6 // worse than this is not even a guess

// position: what is on each square, from a8 to h1: 'w', 'b' or '.'. run: the model, see src/model/model.js.
// Resolves to { corners, sure, score }, or null if there is no board. The corners are in the order a8, h8, h1, a1;
// sure: the pieces on that grid are those of the position. Without it, it is only the best guess.
export async function findCorners(rgba, width, height, position, run) {
  const image = grayscale(rgba, width, height)
  let best = null
  for (const radius of [5, 3.5]) {
    for (const grid of grids(crossings(image, width, height, radius)).slice(0, 3)) {
      let here = null
      for (const { corners, alternate } of places(image, grid)) {
        const one = !isDrawn(corners, Math.min(width, height)) && await match(corners)
        if (!one) continue
        // In the initial position the pieces are almost the same one file away. But there the squares of the last file
        // do not alternate, and a1 is light: it can be, on a board that was laid wrong, but it seldom is.
        one.rank = one.score + 0.3 * Math.abs(alternate) - (alternate > 0 === (one.turns % 2 === 0) ? 0 : 0.1)
        if (!(here?.rank >= one.rank)) here = one
      }
      if (!here) continue
      const fitted = fitGrid(image, here.corners, [...position].map(c => c === '.')), again = fitted && await match(fitted)
      if (again && again.score > here.score - 0.05) here = { ...here, ...again }
      if (!(best?.rank >= here.rank)) best = here
      if (best.score > SURE && best === here) return { corners: best.corners, score: best.score, sure: true }
    }
  }
  return best && best.score > GUESS ? { corners: best.corners, score: best.score, sure: false } : null

  // How well the pieces on this grid match the position, on the side where they match best: the mean logarithm of their probability, 0 at most.
  async function match(corners) {
    if (!validCorners(corners)) return null
    const { board, lean } = boardReader(corners, width, height), y = await run(board(rgba), lean)
    const log = Array.from({ length: 64 }, (_, s) => {
      const e = [0, 1, 2].map(k => y[k * 64 + s]), top = Math.max(...e), all = Math.log(e.reduce((sum, v) => sum + Math.exp(v - top), 0)) + top
      return e.map(v => Math.max(-4, v - all)) // one wrong square is not the end
    })
    let found = null
    for (let turns = 0; turns < 4; turns++) {
      let score = 0
      for (let s = 0; s < 64; s++) {
        let row = s >> 3, file = s % 8
        for (let k = 0; k < turns; k++) [row, file] = [file, 7 - row] // where this square is before the turn
        score += log[row * 8 + file]['.wb'.indexOf(position[s])] / 64
      }
      if (!(found?.score >= score)) found = { corners: turnCorners(corners, turns), score, turns }
    }
    return found
  }
}

// Many videos show a digital board in a corner of the picture: small, and too square for a camera.
function isDrawn(corners, picture) {
  const xs = corners.map(p => p[0]).sort((a, b) => a - b), ys = corners.map(p => p[1]).sort((a, b) => a - b)
  const width = xs[2] - xs[1], height = ys[2] - ys[1]
  return width < picture / 2 && Math.max(xs[1] - xs[0], xs[3] - xs[2], ys[1] - ys[0], ys[3] - ys[2], Math.abs(width - height)) < width * 0.03
}

// Where light and dark squares meet at a point: around it the picture is light, dark, light and dark.
// It is the ChESS response of Bennett and Lasenby (2013).
function crossings(image, width, height, radius) {
  const strength = new Float32Array(width * height), ring = new Float32Array(16), edge = Math.ceil(radius) + 1
  for (let y = edge; y < height - edge; y++) for (let x = edge; x < width - edge; x++) {
    let sum = 0
    for (let i = 0; i < 16; i++) sum += ring[i] = image(x + 0.5 + RING[i][0] * radius, y + 0.5 + RING[i][1] * radius)
    let cross = 0, line = 0
    for (let i = 0; i < 4; i++) cross += Math.abs(ring[i] + ring[i + 8] - ring[i + 4] - ring[i + 12])
    for (let i = 0; i < 8; i++) line += Math.abs(ring[i] - ring[i + 8])
    const middle = (image(x + 0.5, y + 0.5) + image(x + 1.5, y + 0.5) + image(x - 0.5, y + 0.5) + image(x + 0.5, y + 1.5) + image(x + 0.5, y - 0.5)) / 5
    strength[y * width + x] = cross - line - Math.abs(sum - 16 * middle)
  }
  const found = [], near = 4
  for (let y = edge; y < height - edge; y++) for (let x = edge; x < width - edge; x++) {
    const s = strength[y * width + x]
    if (s < 20) continue
    let top = true
    for (let j = Math.max(0, y - near); top && j <= Math.min(height - 1, y + near); j++) for (let i = Math.max(0, x - near); i <= Math.min(width - 1, x + near); i++) {
      const other = strength[j * width + i]
      if (other > s || other === s && (j < y || j === y && i < x)) { top = false; break }
    }
    if (!top) continue
    // Towards where it is light, as an angle counted twice: the next crossing on a line has the opposite one
    let cos = 0, sin = 0
    for (let i = 0; i < 16; i++) {
      const value = image(x + 0.5 + RING[i][0] * radius, y + 0.5 + RING[i][1] * radius)
      cos += value * RING[2 * i % 16][0]; sin += value * RING[2 * i % 16][1]
    }
    found.push({ x: x + 0.5, y: y + 0.5, s, cos, sin })
  }
  return found.sort((a, b) => b.s - a.s).slice(0, POINTS)
}

const alike = (p, q) => p.cos * q.cos + p.sin * q.sin > 0

// Grids through many crossings, the best first: { at(u, v) -> x, y; cells: [[u, v]...] }.
function grids(points) {
  const out = [], used = new Set()
  for (const start of points.slice(0, SEEDS)) {
    if (used.has(start)) continue
    const near = points.filter(p => p !== start).map(p => ({ p, d: Math.hypot(p.x - start.x, p.y - start.y) })).sort((a, b) => a.d - b.d).slice(0, 8).map(n => n.p)
    let best = null
    for (let i = 0; i < near.length; i++) for (let j = 0; j < near.length; j++) {
      const a = near[i], b = near[j]
      if (alike(a, start) || alike(b, start)) continue // on a diagonal
      const ax = a.x - start.x, ay = a.y - start.y, bx = b.x - start.x, by = b.y - start.y
      const turn = ax * by - ay * bx
      if (turn < 0.3 * Math.hypot(ax, ay) * Math.hypot(bx, by)) continue
      const c = nearest(points, a.x + bx, a.y + by, 0.3 * Math.min(Math.hypot(ax, ay), Math.hypot(bx, by)))
      if (!c || c === a || c === b || c === start || !alike(c, start)) continue
      const grid = grow(points, [[0, 0, start], [1, 0, a], [1, 1, c], [0, 1, b]])
      if (grid && !(best?.cells.length >= grid.cells.length)) best = grid
    }
    if (!best || best.cells.length < LEAST) continue
    for (const [, , p] of best.cells) used.add(p)
    out.push(best)
    if (out.length === 6) break
  }
  return out.sort((a, b) => b.cells.length - a.cells.length)
}

function nearest(points, x, y, reach) {
  let best = null
  for (const p of points) {
    const d = Math.hypot(p.x - x, p.y - y)
    if (d < reach) { reach = d; best = p }
  }
  return best
}

// Adds the crossings next to the ones it has while they are where the grid expects them.
function grow(points, cells) {
  let at = plane(cells)
  for (let round = 0; round < 8 && at; round++) {
    const have = new Set(cells.map(([u, v]) => u + ' ' + v)), taken = new Set(cells.map(c => c[2])), more = []
    for (const [u, v] of cells) for (const [du, dv] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const key = u + du + ' ' + (v + dv)
      if (have.has(key)) continue
      have.add(key)
      const [x, y] = at(u + du, v + dv), [x0, y0] = at(u, v), p = nearest(points, x, y, 0.22 * Math.hypot(x - x0, y - y0))
      if (p && !taken.has(p) && alike(p, cells[0][2]) === ((u + du + v + dv) % 2 === 0)) { taken.add(p); more.push([u + du, v + dv, p]) }
    }
    if (!more.length) break
    cells = [...cells, ...more]
    const us = cells.map(c => c[0]), vs = cells.map(c => c[1])
    if (Math.max(...us) - Math.min(...us) > 9 || Math.max(...vs) - Math.min(...vs) > 9) return null // a floor or a table cloth
    at = plane(cells)
  }
  return at && { at, cells }
}

// The perspective that takes (u, v) to the points, by least squares, or null.
function plane(cells) {
  const mx = cells.reduce((s, c) => s + c[2].x, 0) / cells.length, my = cells.reduce((s, c) => s + c[2].y, 0) / cells.length, scale = 100
  const A = Array.from({ length: 8 }, (_, i) => Array.from({ length: 9 }, (_, j) => i === j ? 1e-9 : 0))
  for (const [u, v, p] of cells) {
    const x = (p.x - mx) / scale, y = (p.y - my) / scale
    for (const [row, value] of [[[u, v, 1, 0, 0, 0, -u * x, -v * x], x], [[0, 0, 0, u, v, 1, -u * y, -v * y], y]]) {
      for (let i = 0; i < 8; i++) { for (let j = 0; j < 8; j++) A[i][j] += row[i] * row[j]; A[i][8] += row[i] * value }
    }
  }
  for (let i = 0; i < 8; i++) {
    const pivot = A.slice(i).reduce((best, r, k) => Math.abs(r[i]) > Math.abs(A[best][i]) ? i + k : best, i);
    [A[i], A[pivot]] = [A[pivot], A[i]]
    if (Math.abs(A[i][i]) < 1e-12) return null
    for (let r = 0; r < 8; r++) if (r !== i) { const f = A[r][i] / A[i][i]; for (let c = i; c <= 8; c++) A[r][c] -= f * A[i][c] }
  }
  const h = A.map((row, i) => row[8] / row[i])
  return (u, v) => { const w = h[6] * u + h[7] * v + 1; return [(h[0] * u + h[1] * v + h[2]) / w * scale + mx, (h[3] * u + h[4] * v + h[5]) / w * scale + my] }
}

// The 8 x 8 squares of the grid that alternate best, in some order around the board: { corners, alternate }.
// alternate: -1 to 1, above 0 if the first square is light.
const SPOTS = [[0.5, 0.5], [0.18, 0.18], [0.82, 0.18], [0.82, 0.82], [0.18, 0.82]] // a piece hides some of them
function places(image, { at, cells }) {
  const us = cells.map(c => c[0]), vs = cells.map(c => c[1]), range = list => [Math.max(...list) - 9, Math.min(...list) + 1]
  const [u0, u1] = range(us), [v0, v1] = range(vs), columns = u1 - u0 + 8, rows = v1 - v0 + 8, shade = []
  for (let v = 0; v < rows; v++) for (let u = 0; u < columns; u++) {
    const seen = SPOTS.map(([du, dv]) => image(...at(u0 + u + du, v0 + v + dv))).filter(x => x >= 0).sort((a, b) => a - b)
    shade.push(seen.length > 2 ? seen[seen.length >> 1] : NaN)
  }
  const known = shade.filter(x => x >= 0).sort((a, b) => a - b), contrast = Math.max(8, known[Math.floor(known.length * 0.85)] - known[Math.floor(known.length * 0.15)])
  const out = []
  for (let v = v0; v <= v1; v++) for (let u = u0; u <= u1; u++) {
    let score = 0
    for (let j = 0; j < 8; j++) for (let i = 0; i < 8; i++) {
      const here = shade[(v - v0 + j) * columns + u - u0 + i], sign = (i + j) % 2 ? -1 : 1
      for (const other of [i < 7 && shade[(v - v0 + j) * columns + u - u0 + i + 1], j < 7 && shade[(v - v0 + j + 1) * columns + u - u0 + i]]) {
        if (other !== false) score += Math.max(-1, Math.min(1, sign * (here - other) / contrast)) || 0
      }
    }
    out.push({ corners: [[u, v], [u + 8, v], [u + 8, v + 8], [u, v + 8]].map(([a, b]) => at(a, b)), alternate: score / 112 })
  }
  return out.sort((a, b) => Math.abs(b.alternate) - Math.abs(a.alternate)).slice(0, PLACES)
}
