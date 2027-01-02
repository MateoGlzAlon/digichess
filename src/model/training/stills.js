// Single synthetic pictures, very varied, to train a model that reads the squares.
// Usage: node src/model/training/stills.js <tiny|train|val|more|more-try|start> <scenes> [--browsers 2]
// start: only initial positions, one picture for each scene, half of them as in `more`: to measure how the board is found.
// `more` goes where the first sets do not reach: see harder(). more-try: a sample of it, one picture for each scene.
// Writes samples/ai/synth/<set>.jsonl and its pictures, scene by scene: run it again to go on where it stopped.
// The labels are described in src/model/README.md. No scene shares its settings with the test videos.
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { Chess } from 'chess.js'
import { chromium } from 'playwright'
import { Color, PerspectiveCamera, Vector3 } from 'three'
import { rng } from '../../../tools/synth/rng.js'

const SHOTS = 7
const SEEDS = { tiny: 1e6, val: 2e6, train: 3e6, more: 4e6, 'more-try': 5e6, start: 6e6 } // far apart, so no set repeats a scene of another
const RADIUS = { p: .29, r: .33, n: .33, b: .32, q: .37, k: .38 }

function dice(seed) {
  const rand = rng(seed)
  const between = (a, b) => a + (b - a) * rand()
  const pick = list => list[Math.floor(rand() * list.length)]
  const chance = p => rand() < p
  // A colour near this one
  const near = (hex, h = .03, s = .15, l = .08) => '#' + new Color(hex).offsetHSL(between(-h, h), between(-s, s), between(-l, l)).getHexString()
  return { rand, between, pick, chance, near }
}

// Moves the camera until the board has the wanted size and place in the picture. null: it does not fit.
function frame({ between, pick, chance }, lens, { low = 35, smallest = .55 } = {}) {
  const size = pick([[1280, 720], [1280, 720], [1280, 720], [1280, 960], [1280, 960], [960, 1280], [900, 1600]])
  const aspect = size[0] / size[1], elevation = chance(.2) ? between(75, 88) : between(low, low < 35 && chance(.6) ? 45 : 75), azimuth = between(0, 360)
  const wide = Math.tan(between(30, 68) * Math.PI / 360) / Math.max(1, aspect), fov = Math.atan(wide * (aspect > 1 ? 1 : 1 / aspect)) * 360 / Math.PI
  const fill = between(smallest, .95) / (1 + lens), roll = between(-.1, .1) * (chance(.5) ? 1 : .2)
  const want = [0, 1].map(() => between(-1, 1) * (1 - fill) * .8)
  const cam = new PerspectiveCamera(fov, aspect, .5, 100), tan = Math.tan(fov * Math.PI / 360), el = elevation * Math.PI / 180, az = azimuth * Math.PI / 180
  let distance = 16, yaw = 0, pitch = 0, box
  for (let i = 0; i < 25; i++) {
    cam.position.set(distance * Math.cos(el) * Math.sin(az), distance * Math.sin(el), distance * Math.cos(el) * Math.cos(az))
    cam.lookAt(0, 0, 0)
    cam.rotateY(yaw).rotateX(pitch).rotateZ(roll)
    cam.updateMatrixWorld()
    const p = [[-4, -4], [4, -4], [4, 4], [-4, 4]].map(([x, z]) => new Vector3(x, 0, z).project(cam))
    box = ['x', 'y'].map(a => [Math.min(...p.map(q => q[a])), Math.max(...p.map(q => q[a]))])
    if (i === 24) break
    distance *= (Math.max(...box.map(([a, b]) => b - a)) / 2 / fill) ** .8
    yaw -= Math.atan(((box[0][0] + box[0][1]) / 2 - want[0]) * tan * aspect) * .8
    pitch += Math.atan(((box[1][0] + box[1][1]) / 2 - want[1]) * tan) * .8
  }
  if (!box.flat().every(v => Math.abs(v) < .99 / (1 + lens)) || distance < 6) return null
  return { size, camera: { elevation, azimuth, distance, fov, target: [0, 0, 0], turn: [yaw, pitch, roll] } }
}

const BOARDS = [ // light, dark, how often
  ['#dcb98a', '#6e4327'], ['#e8cf9c', '#55341f'], ['#c9a26b', '#7f5230'], ['#d8c3a0', '#8b5a3c'], ['#e6c48f', '#a5672f'], ['#cdb391', '#4a3a30'],
  ['#e9e6d8', '#2f6b46'], ['#eeeede', '#4f7d3c'], ['#e4e7e2', '#1f5a3a'], ['#e8ebee', '#3e6a96'], ['#dfe6ec', '#26456b'], ['#ececec', '#2a2a2c'],
  ['#c9ccce', '#6b7073'], ['#efe6d2', '#8d3b32'], ['#e9ddc4', '#6d6a49'],
]
const WHITES = ['#ead7b0', '#d9b57c', '#c99f66', '#f0ead8', '#f4f3ee', '#dcdcd6', '#e2c99c']
const BLACKS = ['#17181a', '#1d1714', '#33241e', '#4a2c1e', '#5b3522', '#2f3234', '#101010', '#5a1f1a']
const TABLES = ['#8d8478', '#3a3330', '#b9b3a6', '#77706a', '#5a6660', '#e8e6e1', '#9b7b56', '#5c3d26', '#20242a', '#2f4c3d', '#5b2f33', '#37506e', '#c7a87c']
const SKINS = ['#f0cdb8', '#e0b092', '#c99475', '#b27a58', '#8c5a40', '#6a4230', '#4a2d20', '#33201a']
const CLOTHS = ['#1c1d22', '#2f3b4c', '#e6e4de', '#7b2f35', '#8a8f98', '#3d4a3a', '#b5583c', '#c9b37a', '#5b7fa8', '#d8899b']
const LIGHTS = ['#ffcf94', '#ffe2bd', '#fff2e0', '#ffffff', '#e6efff', '#cfdfff']

const brightness = hex => { const c = new Color(hex); return .21 * c.r + .72 * c.g + .07 * c.b }
// Two colours, each from its own wide range, the first at least `ratio` times as bright.
function twoColours({ between }, a, b, ratio) {
  const one = ([h, s, l]) => '#' + new Color().setHSL(between(...h), between(...s), between(...l)).getHexString()
  for (;;) { const pair = [one(a), one(b)]; if (brightness(pair[0]) > ratio * brightness(pair[1])) return pair }
}

// What real videos have and the first sets lack: honey and red-brown pieces close to the colours of the board, pieces near
// the edge of their square, small boards seen from low, hard shadows over empty squares, and clean sharpened pictures.
// Every range is wide and drawn on its own: no video is copied.
function harder(cfg, seed) {
  const d = dice(seed + 7e6), { between, pick, chance } = d
  let view
  while (!(view = frame(d, cfg.hard.lens, { low: 25, smallest: .42 }))) ;
  const { board, pieces, light } = cfg
  if (chance(.5)) [board.light, board.dark] = twoColours(d, [[.06, .14], [.3, 1], [.5, .88]], [[0, .09], [.2, .9], [.07, .38]], 2) // wood
  else if (chance(.4)) [board.light, board.dark] = twoColours(d, [[0, 1], [0, .25], [.75, .95]], [[.25, .65], [.1, .8], [.12, .55]], 2) // printed
  if (chance(.65)) [pieces.white, pieces.black] = twoColours(d, [[.06, .12], [.4, 1], [.2, .75]], [[0, .06], [.3, 1], [.03, .2]], 3.5)
  Object.assign(pieces, { size: between(.62, 1.12), tall: between(.8, 1.25), roughness: between(.12, .8), grain: chance(.5) ? between(.05, .35) : 0, coat: between(0, .5) })
  const sun = between(20, 75) * Math.PI / 180, turn = between(0, 6.28), hard = chance(.5)
  light.key = [16 * Math.cos(sun) * Math.cos(turn), 16 * Math.sin(sun), 16 * Math.cos(sun) * Math.sin(turn)]
  if (hard) Object.assign(light, { softness: between(.5, 4), ambient: between(.12, .4), intensity: between(1.5, 4), exposure: between(.55, 1) })
  const clean = chance(.7)
  return {
    ...cfg, ...view, fill: hard && chance(.7) ? null : cfg.fill, untidy: between(.05, .38), loose: true,
    noise: clean ? between(0, 1.5) : cfg.noise, blur: clean ? between(0, .4) : cfg.blur, sharpen: chance(.5) ? between(.2, 1.4) : 0,
  }
}

export function makeScene(seed, more = false) {
  const d = dice(seed), { between, pick, chance, near, rand } = d
  const lens = chance(.4) ? between(.02, .08) : 0
  let view
  while (!(view = frame(d, lens))) ;
  const [light, dark] = pick(BOARDS), wood = chance(.65), half = chance(.15) ? 4.03 : between(4.2, 5.1)
  const frameColour = near(pick([dark, dark, light, '#2b2422', '#e4e2d8']))
  const sun = (angle => [Math.cos(angle) * between(3, 15), between(6, 14), Math.sin(angle) * between(3, 15)])(between(0, 6.28))
  const size = between(.78, 1.12)
  const cfg = {
    ...view, still: true, seed,
    board: { light: near(light), dark: near(dark), frame: frameColour, grain: wood ? between(.02, .14) : between(0, .02), half, thick: chance(.35) ? between(.02, .08) : between(.15, .6),
      pixels: 2048, roughness: between(.2, .9), line: half > 4.1 && chance(.3) ? near(pick([light, dark])) : null, letters: half > 4.35 && chance(.5) ? pick([light, dark, '#f4f0e4', '#151515']) : null },
    pieces: { white: near(pick(WHITES)), black: near(pick(BLACKS), .02, .1, .04), roughness: between(.15, .8), size, tall: between(.85, 1.15), solid: chance(.6) },
    table: near(pick(TABLES)), tableGrain: chance(.5) ? between(.02, .15) : 0, background: near(pick(TABLES)),
    light: { key: sun, color: near(pick(LIGHTS), .02, .1, .02), intensity: between(.4, 3.4), ambient: between(.3, .95), exposure: between(.55, 1.1), softness: between(1, 12) },
    fill: chance(.4) ? { key: [between(-12, 12), between(5, 12), between(-12, 12)], color: near(pick(LIGHTS)), intensity: between(.2, 1.2) } : null,
    hard: { lens, shake: 0, autoExposure: 0 },
    props: Array.from({ length: Math.floor(between(0, 5)) }, () => {
      const w = between(.6, 3), depth = between(.6, 3), a = between(0, 6.28), far = half * 1.42 + 2 + between(0, 5)
      return { x: Math.cos(a) * far, z: Math.sin(a) * far, w, d: depth, h: between(.1, 1.4), round: chance(.4), rot: between(0, 3), color: near(pick([...CLOTHS, ...TABLES]), .5), roughness: rand() }
    }),
    people: [0, 1].map(() => {
      const skin = near(pick(SKINS), .015, .08, .05)
      return { skin, sleeve: chance(.35) ? skin : near(pick(CLOTHS), .5), size: between(.82, 1.15) }
    }),
    noise: between(0, 9), blur: between(0, 1.1), tint: [between(.92, 1.08), 1, between(.9, 1.1)], untidy: chance(.3) ? between(.12, .25) : between(.03, .12), mirror: chance(.5) ? 1 : -1,
  }
  return more ? harder(cfg, seed) : cfg
}

const place = s => [s % 8 - 3.5, (s >> 3) - 3.5]

export function makeShot(cfg, seed, start = false) {
  const { between, pick, chance, rand } = dice(seed), { size } = cfg.pieces
  const board = Array(64).fill(null)
  const lost = []
  if (!start && chance(.2)) {
    const n = Math.floor(between(2, 42))
    for (let i = 0; i < n; i++) board[Math.floor(rand() * 64)] = { color: pick('wb'), type: pick('pppprnbqk') }
  } else {
    const game = new Chess()
    for (let n = start ? 0 : Math.floor(between(0, 110)); n > 0 && !game.isGameOver(); n--) {
      const m = game.move(pick(game.moves()))
      if (m.captured) lost.push({ color: m.color === 'w' ? 'b' : 'w', type: m.captured })
    }
    game.board().flat().forEach((p, s) => { if (p) board[s] = { color: p.color, type: p.type } })
  }

  const pieces = [], clash = p => pieces.some(o => Math.hypot(o.x - p.x, o.z - p.z) < (RADIUS[o.type] + RADIUS[p.type]) * size)
  board.forEach((p, sq) => {
    if (!p) return
    const [x, z] = place(sq), off = cfg.untidy, turn = (p.color === 'w' ? 0 : Math.PI) + between(-.6, .6)
    const one = { ...p, sq, x: x + between(-off, off), z: z + between(-off, off), rot: turn }
    // Where it does not fit, nearer to the centre little by little
    for (let k = .8; cfg.loose && k > .1 && clash(one); k -= .2) Object.assign(one, { x: x + between(-off, off) * k, z: z + between(-off, off) * k })
    pieces.push(clash(one) ? { ...one, x, z } : one)
  })
  const edge = Math.max(cfg.board.half, 4.3) + .6
  lost.forEach((p, i) => { // captured pieces, beside the board
    const n = lost.slice(0, i).filter(o => o.color === p.color).length, side = p.color === 'w' ? -1 : 1
    pieces.push({ ...p, x: cfg.mirror * (edge + Math.floor(n / 5) * .9 + between(-.1, .1)), z: side * (3.9 - (n % 5) * .85) + between(-.1, .1), y: -cfg.board.thick, rot: between(0, 6.28) })
  })

  const sq = board.map(p => p?.color ?? '.'), hands = []
  if (chance(1 / 3)) {
    const kind = rand(), count = chance(.25) ? 2 : 1, first = Math.floor(rand() * 2)
    for (let id = 0; id < count; id++) {
      const who = id && chance(.7) ? 1 - first : first, person = cfg.people[who]
      const from = who * Math.PI + (chance(.15) ? pick([-1, 1]) * Math.PI / 2 : 0) + between(-.7, .7) // where the arm comes from
      const hand = { id, who, left: id && hands[0].who === who ? !hands[0].left : chance(.3), size: person.size, rot: from, tilt: [between(-.12, .25), between(-.15, .15)], v: [0, 0, 0] }
      const what = rand(), target = pick(pieces.filter(p => p.sq !== undefined && p.heldBy === undefined))
      if (what < .3 && target) { // fingers on a piece that has not moved
        Object.assign(hand, { x: target.x, z: target.z, y: (target.type === 'p' ? .78 : 1.1) * size * cfg.pieces.tall })
      } else if (what < .55 && target) { // a piece in the air, on its way to another square
        const goal = Math.floor(rand() * 64), [gx, gz] = place(goal), u = between(.05, .95)
        const x = target.x + (gx - target.x) * u, z = target.z + (gz - target.z) * u
        sq[target.sq] = sq[goal] = '?'
        const below = Math.round(z + 3.5) * 8 + Math.round(x + 3.5)
        if (sq[below] !== undefined) sq[below] = '?'
        Object.assign(target, { sq: undefined, heldBy: id, x, z, y: between(.15, 1.9) })
        Object.assign(hand, { x, z })
      } else if (what < .7) { // resting at the edge
        const out = between(3.2, 5.6), along = between(-4, 4)
        Object.assign(hand, { fingers: pick(['open', 'open', 'point']), x: Math.sin(from) * out + Math.cos(from) * along, z: Math.cos(from) * out - Math.sin(from) * along, y: between(-.6, .1) })
      } else { // over the board
        Object.assign(hand, { fingers: pick([undefined, 'open', 'point']), x: between(-4, 4), z: between(-4, 4), y: between(.3, 3) })
      }
      if (kind > .5) { // half of them move: up to 0.8 squares while the picture is taken
        const a = between(0, 6.28), v = between(.08, .8)
        hand.v = [Math.cos(a) * v, between(-.3, .3) * v, Math.sin(a) * v]
      }
      hands.push(hand)
    }
  }
  return {
    sq: sq.join(''), pieces, hands, seed, gain: between(.8, 1.2), person: chance(cfg.loose ? .2 : .1) ? rand() : undefined,
    noise: cfg.noise, blur: cfg.blur * between(.6, 1.3), sharpen: cfg.sharpen, tint: cfg.tint, gamma: between(.85, 1.2), quality: between(.35, .95),
  }
}

const root = join(import.meta.dirname, '../../..')
const three = dirname(dirname(fileURLToPath(import.meta.resolve('three'))))

async function work(todo, set, dir, shots) {
  // The whole Chromium with the graphics card: the small one that Playwright uses by default draws without it
  const browser = await chromium.launch({ channel: 'chromium', args: ['--use-angle=metal', '--enable-gpu'] })
  const context = await browser.newContext()
  await context.route('http://synth.local/**', route => {
    const path = new URL(route.request().url()).pathname
    if (path === '/') return route.fulfill({ contentType: 'text/html', body: `<script type="importmap">{"imports":{"three":"/three/build/three.module.js","three/addons/":"/three/examples/jsm/"}}</script><script type="module" src="/page.js"></script>` })
    return route.fulfill({ path: path.startsWith('/three/') ? join(three, path.slice(7)) : join(root, 'tools/synth', path), contentType: 'text/javascript' })
  })
  try {
    for (let id; (id = todo.shift()) !== undefined;) {
      const seed = SEEDS[set] + id, cfg = makeScene(seed, set.startsWith('more') || set === 'start' && id % 2 === 1), folder = `synth/${set}/${String(Math.floor(id / 100)).padStart(3, '0')}`
      const page = await context.newPage() // every scene leaves a WebGL context behind
      page.on('pageerror', e => console.error(seed, e.message))
      await page.goto('http://synth.local/')
      await page.waitForFunction(() => window.setup, null, { timeout: 20000 })
      const { between, pick } = dice(seed + 5e6)
      const passes = [{ t: 0, dur: 1, dir: pick([-1, 1]), stop: between(-4, 4), height: between(0, 5) }]
      const { corners } = await page.evaluate(([c, p]) => window.setup(c, p), [cfg, { pieces: [], steps: [], passes, gains: [], bumpAt: null }])
      const scale = 640 / cfg.size[0], h = Math.round(cfg.size[1] * scale)
      mkdirSync(join(dir, folder), { recursive: true })
      let lines = ''
      for (let t = 0; t < shots; t++) {
        const { sq, ...shot } = makeShot(cfg, seed * 10 + t, set === 'start')
        const { jpg, cov } = await page.evaluate(s => window.shoot(s), shot)
        const hidden = cov.split('1').length - 1
        if (hidden > 48) continue // an arm right in front of the camera
        const img = `${folder}/${id}_${t}.jpg`
        writeFileSync(join(dir, img), Buffer.from(jpg, 'base64'))
        lines += JSON.stringify({ img, w: 640, h, corners: corners.map(c => c.map(v => Math.round(v * scale * 100) / 100)), sq, cov, group: 'synth', video: `${set}_${id}`, t }) + '\n'
      }
      await page.close()
      if (lines) appendFileSync(join(dir, `synth/${set}.jsonl`), lines) // at once, so a scene is either whole or missing
    }
  } finally { await browser.close() }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { values: opt, positionals: [set, scenes] } = parseArgs({ allowPositionals: true, options: { browsers: { type: 'string', default: '2' } } })
  if (!SEEDS[set] || !(scenes > 0)) throw new Error('Usage: node src/model/training/stills.js <tiny|train|val|more|more-try|start> <scenes> [--browsers 2]')
  const dir = join(root, 'samples/ai'), list = join(dir, `synth/${set}.jsonl`)
  const done = new Set(existsSync(list) ? readFileSync(list, 'utf8').split('\n').filter(Boolean).map(l => +JSON.parse(l).video.split('_')[1]) : [])
  const shots = set === 'more-try' || set === 'start' ? 1 : SHOTS
  const todo = Array.from({ length: +scenes }, (_, i) => i).filter(i => !done.has(i)), total = todo.length, t0 = Date.now()
  console.log(`${set}: ${done.size} scenes done, ${total} to do`)
  const timer = setInterval(() => console.log(`${total - todo.length}/${total} scenes, ${((total - todo.length) * shots / (Date.now() - t0) * 1000).toFixed(1)} pictures/s`), 20000)
  await Promise.all(Array.from({ length: +opt.browsers }, () => work(todo, set, dir, shots)))
  clearInterval(timer)
  console.log(`done in ${((Date.now() - t0) / 1000).toFixed(0)} s`)
}
