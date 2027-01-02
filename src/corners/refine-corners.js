// Snaps hand-marked corners to the real grid, using one frame of the initial position.
// Ranks 3 to 6 are empty then, so their squares must alternate light and dark.
// Board coordinates: u = file 0..8 (a..h), v = rank from the top 0..8 (8..1).
import { boardProjection, validCorners } from './corners.js'

const REACH = 0.035 // largest marking error per axis, as a part of the image width
const STARTS = 1500
const rotate = (corners, turns) => corners.map((_, i) => corners[(i + turns) % 4])
const isDark = (file, row) => (file + row) % 2 === 1
const clamp = (x, a, b) => Math.min(b, Math.max(a, x))

// Returns { corners, confident, flipped }.
// confident: false means no clear fit; the corners come back untouched.
// flipped: degrees 0, 90, 180 or 270, or null if unknown. The right a8, h8, h1, a1 order is
// corners[(i + flipped / 90) % 4]; the order is never changed here.
export function refineCorners(rgba, width, height, corners) {
  const unsure = { corners, confident: false, flipped: null }
  if (!validCorners(corners)) return unsure
  const image = grayscale(rgba, width, height)
  const contrast = contrastOf(image, corners)
  if (contrast < 12) return unsure

  // Marked a quarter turn off, the pieces stand on the outer files and a1 looks light.
  const fits = [0, 1].map(turns => ({ turns, ...fit(image, rotate(corners, turns), contrast, width * REACH) }))
  const [best, other] = fits.sort((a, b) => b.quality - a.quality)
  const marked = rotate(corners, best.turns)
  const moved = Math.max(...best.corners.map((p, i) => Math.hypot(p[0] - marked[i][0], p[1] - marked[i][1])))
  if (!validCorners(best.corners) || best.quality < 0.6 || best.quality - other.quality < 0.1 || moved > width * REACH * 1.6) return unsure

  const side = whiteSide(image, best.corners, contrast)
  // Lens distortion bends the grid a little, so a new fit cannot improve marks that already lie on it.
  const good = moved < width * 0.005 && gridFit(image, marked, contrast).offset < 0.45
  return {
    corners: good ? corners : rotate(best.corners, 4 - best.turns),
    confident: true,
    flipped: side === null ? null : (best.turns + side) * 90,
  }
}

// Luminance with a 3x3 blur, read with bilinear interpolation. Outside the picture it is NaN.
export function grayscale(rgba, w, h) {
  const raw = new Float32Array(w * h), rows = new Float32Array(w * h), data = new Float32Array(w * h)
  for (let i = 0; i < raw.length; i++) raw[i] = 0.3 * rgba[i * 4] + 0.59 * rgba[i * 4 + 1] + 0.11 * rgba[i * 4 + 2]
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x
    rows[i] = (raw[x ? i - 1 : i] + 2 * raw[i] + raw[x < w - 1 ? i + 1 : i]) / 4
  }
  for (let i = 0; i < data.length; i++) data[i] = (rows[i >= w ? i - w : i] + 2 * rows[i] + rows[i < data.length - w ? i + w : i]) / 4
  return (x, y) => {
    x -= 0.5; y -= 0.5 // pixel i covers i to i + 1
    if (!(x >= 0 && y >= 0 && x < w - 1 && y < h - 1)) return NaN
    const i = (y | 0) * w + (x | 0), fx = x % 1, fy = y % 1
    return (data[i] * (1 - fx) + data[i + 1] * fx) * (1 - fy) + (data[i + w] * (1 - fx) + data[i + w + 1] * fx) * fy
  }
}

export function contrastOf(image, corners) {
  const at = boardProjection(corners), values = []
  for (let v = 2.6; v < 5.5; v += 0.2) for (let u = 1.1; u < 7; u += 0.2) {
    const value = image(...at(u / 8, v / 8))
    if (value >= 0) values.push(value)
  }
  values.sort((a, b) => a - b)
  return values.length < 100 ? 0 : values[Math.floor(values.length * 0.85)] - values[Math.floor(values.length * 0.15)]
}

// ---- coarse search: how well do the middle squares alternate?

const SPOTS = [[0.5, 0.5], [0.25, 0.25], [0.75, 0.25], [0.75, 0.75], [0.25, 0.75]]

export function alternation(image, corners, contrast) {
  const at = boardProjection(corners), means = []
  let score = 0
  for (let row = 2; row < 6; row++) for (let file = 0; file < 8; file++) {
    let sum = 0
    for (const [du, dv] of SPOTS) sum += image(...at((file + du) / 8, (row + dv) / 8))
    const mean = means[(row - 2) * 8 + file] = sum / SPOTS.length
    const sign = isDark(file, row) ? -1 : 1
    if (file) score += clamp(sign * (mean - means[(row - 2) * 8 + file - 1]) / contrast, -1, 1)
    if (row > 2) score += clamp(sign * (mean - means[(row - 3) * 8 + file]) / contrast, -1, 1)
  }
  return score / 52 || -1 // NaN: part of the middle is outside the picture
}

function fit(image, marked, contrast, reach) {
  let seed = 1
  const random = () => (seed = seed * 16807 % 2147483647) / 2147483647 * 2 - 1
  const score = corners => alternation(image, corners, contrast)
  const starts = [{ corners: marked, score: score(marked) }]
  for (let i = 0; i < STARTS; i++) {
    const corners = marked.map(([x, y]) => [x + random() * reach, y + random() * reach])
    starts.push({ corners, score: score(corners) })
  }
  starts.sort((a, b) => b.score - a.score)

  const climbed = starts.slice(0, 8).map(start => climb(start, score, reach / 3)).sort((a, b) => b.score - a.score)
  let best = { corners: marked, quality: -1 }
  for (const { corners: rough } of climbed.slice(0, 2)) {
    const corners = snap(image, rough, contrast)
    // The lines between the pieces look the same one square away, but the squares there do not alternate.
    const quality = gridFit(image, corners, contrast).quality * score(corners)
    if (quality > best.quality) best = { corners, quality }
  }
  return best
}

function climb({ corners, score: top }, score, step) {
  for (; step > 0.7; step /= 2) for (let i = 0; i < 8; i++) for (const d of [-step, step]) {
    const next = corners.map(p => [...p])
    next[i >> 1][i & 1] += d
    const s = score(next)
    if (s > top) { top = s; corners = next; break }
  }
  return { corners, score: top }
}

// ---- fine fit: move the grid onto the edges between squares

// Every inner edge, sampled at a few points: [u, v, du, dv, sign, row], with sign > 0 if it gets lighter along (du, dv).
const EDGES = []
for (let line = 1; line < 8; line++) for (let k = 0; k < 8; k++) for (const t of [0.25, 0.5, 0.75]) {
  EDGES.push([line, k + t, 1, 0, isDark(line, k) ? -1 : 1, k, k])
  EDGES.push([k + t, line, 0, 1, isDark(k, line) ? -1 : 1, line - 1, line])
}
const MIDDLE = EDGES.filter(e => e[5] >= 2 && e[6] <= 5)

// Finds the edge nearest to where the grid expects it. offset: px along the normal; step: brightness change.
function findEdge(image, at, [u, v, du, dv, sign], reach) {
  const [x, y] = at(u / 8, v / 8), [x1, y1] = at((u + du * 0.1) / 8, (v + dv * 0.1) / 8)
  const [tx, ty] = at((u + dv * 0.1) / 8, (v + du * 0.1) / 8)
  let nx = y - ty, ny = tx - x // normal of the line in the picture, pointing to (du, dv)
  const length = Math.hypot(nx, ny), square = 10 * Math.abs((x1 - x) * nx + (y1 - y) * ny) / length
  if ((x1 - x) * nx + (y1 - y) * ny < 0) { nx = -nx; ny = -ny }
  nx /= length; ny /= length
  const range = Math.max(1.5, reach * square), n = Math.ceil(range / 0.5), gap = clamp(square * 0.08, 1, 2.5)
  const step = i => sign * (image(x + nx * (i * 0.5 + gap), y + ny * (i * 0.5 + gap)) - image(x + nx * (i * 0.5 - gap), y + ny * (i * 0.5 - gap)))
  let top = -Infinity, k = 0
  for (let i = -n; i <= n; i++) {
    const s = step(i)
    if (s > top) { top = s; k = i }
  }
  const a = step(k - 1), b = step(k + 1), bend = a + b - 2 * top
  return { x, y, nx, ny, square, step: top, offset: (k + (bend < 0 ? clamp((a - b) / (2 * bend), -0.5, 0.5) : 0)) * 0.5 }
}

function snap(image, corners, contrast, clear = MIDDLE) {
  for (const [edges, reach] of [[clear, 0.35], [clear, 0.25], [clear, 0.15], [clear, 0.1], [EDGES, 0.08], [EDGES, 0.06], [EDGES, 0.05]]) {
    const at = boardProjection(corners)
    const nudged = Array.from({ length: 8 }, (_, i) => {
      const c = corners.map(p => [...p])
      c[i >> 1][i & 1] += 0.5
      return boardProjection(c)
    })
    // Least squares for the 8 corner coordinates, with less weight for the edges that disagree.
    const A = Array.from({ length: 8 }, (_, i) => Array.from({ length: 9 }, (_, j) => i === j ? 0.03 : 0))
    for (const edge of edges) {
      const e = findEdge(image, at, edge, reach)
      if (!(e.step > contrast * 0.3)) continue
      const scale = Math.max(1, reach * e.square / 2), weight = 1 / (1 + (e.offset / scale) ** 2)
      const J = nudged.map(f => {
        const [x, y] = f(edge[0] / 8, edge[1] / 8)
        return ((x - e.x) * e.nx + (y - e.y) * e.ny) / 0.5
      })
      for (let i = 0; i < 8; i++) {
        for (let j = 0; j < 8; j++) A[i][j] += weight * J[i] * J[j]
        A[i][8] += weight * J[i] * e.offset
      }
    }
    const d = solve(A)
    corners = corners.map(([x, y], i) => [x + d[2 * i], y + d[2 * i + 1]])
    if (!validCorners(corners)) return corners
  }
  return corners
}

// The corners of a grid that is almost right, moved onto the lines between the squares, or null. empty: which squares have no piece.
export function fitGrid(image, corners, empty) {
  const at = boardProjection(corners), shades = [[], []]
  for (let s = 0; s < 64; s++) if (empty[s]) for (const [du, dv] of SPOTS) {
    const value = image(...at((s % 8 + du) / 8, ((s >> 3) + dv) / 8))
    if (value >= 0) shades[isDark(s % 8, s >> 3) ? 1 : 0].push(value)
  }
  if (Math.min(shades[0].length, shades[1].length) < 20) return null
  const [light, dark] = shades.map(list => list.sort((a, b) => a - b)[list.length >> 1]), contrast = Math.abs(light - dark)
  if (contrast < 6) return null
  const clear = EDGES.filter(([u, v, du, dv]) => empty[Math.floor(v) * 8 + Math.floor(u)] && empty[Math.floor(v - dv) * 8 + Math.floor(u - du)])
  // A board laid with a light square at a1: seen a quarter turn off, its squares are where they should
  if (light > dark) return near(snap(image, corners, contrast, clear))
  const turned = new Set(clear.map(([u, v]) => `${v} ${8 - u}`)) // (u, v) goes to (v, 8 - u) when the corners start at h8
  const fit = near(snap(image, rotate(corners, 1), contrast, EDGES.filter(([u, v]) => turned.has(`${u} ${v}`))))
  return fit && rotate(fit, 3)

  function near(fit) {
    const size = Math.hypot(corners[0][0] - corners[2][0], corners[0][1] - corners[2][1]) / 8
    const moved = Math.min(...[0, 1, 2, 3].map(k => Math.max(...fit.map((p, i) => Math.hypot(p[0] - corners[(i + k) % 4][0], p[1] - corners[(i + k) % 4][1])))))
    return validCorners(fit) && moved < size ? fit : null
  }
}

function solve(A) {
  for (let i = 0; i < A.length; i++) {
    for (let r = 0; r < A.length; r++) if (r !== i) { // the matrix is positive definite: no pivoting needed
      const f = A[r][i] / A[i][i]
      for (let c = i; c <= A.length; c++) A[r][c] -= f * A[i][c]
    }
  }
  return A.map((row, i) => row[A.length] / row[i])
}

// quality: part of the edges of the empty ranks that lie on the grid, 0 to 1. offset: their mean distance to it, in px.
function gridFit(image, corners, contrast) {
  if (!validCorners(corners)) return { quality: 0, offset: Infinity }
  const at = boardProjection(corners)
  let good = 0, found = 0, sum = 0
  for (const edge of MIDDLE) {
    const e = findEdge(image, at, edge, 0.2)
    if (!(e.step > contrast * 0.3)) continue
    found++
    sum += Math.abs(e.offset)
    if (Math.abs(e.offset) < Math.max(1, e.square * 0.06)) good++
  }
  return { quality: good / MIDDLE.length, offset: sum / found }
}

// 0 if the light pieces are at the bottom (ranks 1 and 2), 2 if they are at the top, null if unclear.
function whiteSide(image, corners, contrast) {
  const at = boardProjection(corners)
  const brightness = rows => {
    let sum = 0
    for (const row of rows) for (let file = 0; file < 8; file++) for (const [du, dv] of SPOTS) {
      sum += image(...at((file + 0.5 + (du - 0.5) * 0.6) / 8, (row + 0.5 + (dv - 0.5) * 0.6) / 8))
    }
    return sum / 80
  }
  const difference = (brightness([6, 7]) - brightness([0, 1])) / contrast
  return difference > 0.25 ? 0 : difference < -0.25 ? 2 : null
}
