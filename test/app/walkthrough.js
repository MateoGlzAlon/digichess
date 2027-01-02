// Walks through the app in Chromium with the fake detector: npm run test:app [screenshot folder]
// Only some parts: ONLY=doubts,layout npm run test:app
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Chess } from 'chess.js'
import { chromium } from 'playwright'
import { createServer } from 'vite'
import { boardProjection, turnCorners } from '../../src/corners/corners.js'

const CORNERS = [[120, 60], [520, 60], [600, 440], [40, 440]]
const out = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'board2pgn-'))
const clip = join(out, 'clip.webm')
// Brightness rises with time (20 per second), which proves each frame belongs to its timestamp.
execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=black:s=640x480:r=30:d=8',
  '-vf', "geq=lum='16+20*T':cb=128:cr=128", '-c:v', 'libvpx', '-b:v', '1M', clip])

// White, a hand over the board, from second 5 to 7 and from 8 to 20.
const covered = join(out, 'covered.webm')
execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=black:s=640x480:r=30:d=23',
  '-vf', "geq=lum='if(between(T,5,7)+between(T,8,20),235,16)':cb=128:cr=128", '-c:v', 'libvpx', '-b:v', '1M', covered])

// Eight pictures a second: at 0.1x each one takes more than a second.
const sparse = join(out, 'sparse.webm')
execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=black:s=640x480:r=8:d=1.5', '-c:v', 'libvpx', '-b:v', '1M', sparse])

const audio = join(out, 'audio.webm')
execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=d=2', '-c:a', 'libopus', audio])
// Cut at 40%, with the index first so that the browser still opens it.
const damaged = join(out, 'damaged.mp4')
execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=640x480:r=30:d=8', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', damaged])
const whole = readFileSync(damaged)
writeFileSync(damaged, whole.subarray(0, whole.length * 0.4))

// A still board with grey round pieces: what is on each square, from a8 to h1, and how many quarter turns it was given.
function filmBoard(position, turns = 0) {
  const at = boardProjection(turnCorners(CORNERS, turns)), px = Buffer.alloc(640 * 480, 110), n = 1600
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const u = i / n * 8, v = j / n * 8, row = Math.floor(v)
    const piece = Math.hypot(u % 1 - 0.5, v % 1 - 0.5) < 0.33 && position[row * 8 + Math.floor(u)]
    const [x, y] = at(u / 8, v / 8).map(Math.floor)
    px[y * 640 + x] = piece === 'b' ? 35 : piece === 'w' ? 215 : (Math.floor(u) + row) % 2 ? 80 : 190
  }
  const picture = join(out, `board-${films}.pgm`), video = join(out, `board-${films++}.webm`)
  writeFileSync(picture, Buffer.concat([Buffer.from('P5 640 480 255\n'), px]))
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-loop', '1', '-framerate', '10', '-t', '1', '-i', picture, '-c:v', 'libvpx', '-b:v', '4M', '-pix_fmt', 'yuv420p', video])
  return video
}
let films = 0
const after = moves => { const c = new Chess(); moves.split(' ').forEach(m => c.move(m)); return c.board().flat().map(p => p?.color ?? '.').join('') }
const boards = [0, 1, 2, 3].map(turns => filmBoard('b'.repeat(16) + '.'.repeat(32) + 'w'.repeat(16), turns))

const server = await createServer({ mode: 'fake', logLevel: 'error', server: { port: 0 } })
await server.listen()
const url = server.resolvedUrls.local[0]
const browser = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] })
const errors = []

const isPhone = size => Math.min(size.width, size.height) < 500

async function open(size, path = '') {
  const context = await browser.newContext({ viewport: size, hasTouch: isPhone(size), permissions: ['camera'], deviceScaleFactor: 2 })
  const page = await context.newPage()
  page.setDefaultTimeout(20000)
  page.on('pageerror', e => errors.push(e.message))
  page.on('dialog', d => { errors.push(`browser dialog: ${d.message()}`); d.dismiss() })
  page.on('worker', w => { if (w.url().includes('detector-worker')) page.workersStarted = (page.workersStarted ?? 0) + 1 })
  await page.goto(url + path)
  return page
}
const shot = (page, name) => page.screenshot({ path: join(out, name + '.png'), fullPage: true })
const sans = page => page.locator('#moves button').evaluateAll(bs => bs.map(b => b.dataset.san))
// fixes go through the worker, so the list changes a moment after the click
const waitMoves = (page, list) => page.waitForFunction(list =>
  [...document.querySelectorAll('#moves button')].map(b => b.dataset.san).join() === list.join(), list)
// The page cuts what does not fit, so that it never scrolls sideways: here it has to be seen.
// The buttons of a group are in one row or one column, and have the same size. #download has a row of its own. Very big letters (whole: false) can need more rows.
const evenButtons = async (page, what, whole = true) => assert.deepEqual(await page.evaluate(whole => [...document.querySelectorAll('.even')].flatMap(group => {
  const boxes = [...group.children].filter(b => b.id !== 'download').map(b => b.getBoundingClientRect())
  const kinds = of => new Set(boxes.map(of)).size
  const fine = kinds(b => `${Math.round(b.width)}x${Math.round(b.height)}`) < 2 && (!whole || kinds(b => Math.round(b.top)) < 2 || kinds(b => Math.round(b.left)) < 2)
  return fine ? [] : [`${group.textContent}: ${boxes.map(b => [b.left, b.top, b.width, b.height].map(Math.round))}`]
}), whole), [], what)
const noOverflow = async (page, what = '', whole = true) => await evenButtons(page, what, whole) ?? assert.equal(await page.evaluate(() => {
  document.querySelector('.app').style.overflow = 'visible'
  const list = document.querySelector('#moves')
  return Math.max(document.documentElement.scrollWidth - innerWidth, list ? list.scrollWidth - list.clientWidth : 0)
}), 0, `overflows sideways ${what}`)

// The page can move when its texts change, so the picture is located again for every press.
async function onPicture(page, [x, y]) {
  const box = await page.locator('#overlay').boundingBox()
  return [box.x + x * box.width / 640, box.y + y * box.height / 480]
}
async function tapPicture(page, points) {
  const touch = isPhone(page.viewportSize())
  for (const p of points) {
    const at = await onPicture(page, p)
    await (touch ? page.touchscreen.tap(...at) : page.mouse.click(...at))
  }
}
const marks = page => page.locator('.corner').evaluateAll(gs => gs.map(g => g.getAttribute('transform').match(/[-\d.]+/g).slice(0, 2).map(Number)))
const off = (a, b) => a.length === b.length ? Math.max(...a.map((p, i) => Math.hypot(p[0] - b[i][0], p[1] - b[i][1]))) : Infinity

const dialogClosed = page => page.waitForFunction(() => !document.querySelector('dialog[open]'))
async function addMove(page, san) {
  const { from, to } = new Chess(await fen(page)).move(san)
  await page.click('#open-add')
  await drag(page, from, to)
}
// Position on the digital board, White or Black to move according to the moves before it.
const fen = page => page.evaluate(() => {
  const at = [...document.querySelectorAll('#moves button')].findIndex(b => b.hasAttribute('aria-current')) + 1
  const rows = '87654321'.split('').map(r => 'abcdefgh'.split('').map(f => {
    const piece = document.querySelector(`#game [data-square=${f}${r}] [data-piece]`)?.dataset.piece
    return !piece ? '1' : piece[0] === 'w' ? piece[1].toUpperCase() : piece[1]
  }).join(''))
  return `${rows.join('/').replace(/1+/g, s => s.length)} ${at % 2 ? 'b' : 'w'} - - 0 1`
})
async function drag(page, from, to) {
  const middle = async square => {
    const b = await page.locator(`#game [data-square=${square}] > rect`).first().boundingBox()
    return [b.x + b.width / 2, b.y + b.height / 2]
  }
  await page.mouse.move(...await middle(from))
  await page.mouse.down()
  await page.mouse.move(...await middle(to), { steps: 4 })
  await page.mouse.up()
}
async function savePgn(page, { white, result } = {}) {
  await page.click('#save')
  if (white) await page.fill('dialog[open] #white', white)
  if (result) await page.selectOption('dialog[open] #result', result)
  const [file] = await Promise.all([page.waitForEvent('download'), page.click('#download')])
  await dialogClosed(page)
  const chess = new Chess()
  chess.loadPgn(readFileSync(await file.path(), 'utf8'))
  return chess
}
async function pressSquares(page, ...squares) {
  for (const square of squares) await page.click(`[data-square=${square}]`)
}
// doubts: numbers of the moves that are worth checking
async function seed(page, line, doubts = []) {
  const chess = new Chess()
  const moves = line.split(' ').map((san, i) => { const { from, to } = chess.move(san); return { san, from, to, ...doubts.includes(i + 1) && { doubt: true } } })
  await page.evaluate(moves => { localStorage.board2pgn = JSON.stringify({ moves, white: '', black: '', result: '*', date: '2026-12-28' }) }, moves)
  await page.reload()
  return moves.map(m => m.san)
}

async function wholeGame(name, size) {
  const page = await open(size)
  await shot(page, `${name}-1-home`)
  await noOverflow(page)
  await page.setInputFiles('#video-file', clip)
  await page.locator('[data-screen=calibrate]').waitFor()
  await tapPicture(page, [CORNERS[2], CORNERS[0], CORNERS[1]])
  assert.ok(await page.locator('#start').isDisabled())
  assert.equal(await page.locator('#rotate-corners').count(), 0)
  await tapPicture(page, [[80, 400]])
  await page.locator('#start:enabled').waitFor()
  await page.mouse.move(...await onPicture(page, [80, 400]))
  await page.mouse.down()
  await page.mouse.move(...await onPicture(page, CORNERS[3]), { steps: 5 })
  await page.mouse.up()
  await shot(page, `${name}-2-calibrate`)
  await noOverflow(page)
  await page.click('#start')

  await page.locator('#moves [data-san=Nf3]').waitFor()
  const reg = () => page.workers().at(-1).evaluate(() => globalThis.fakeLog)
  ;(await reg()).corners.flat().forEach((n, i) => assert.ok(Math.abs(n - CORNERS.flat()[i]) < 3, `corner off: ${n} instead of ${CORNERS.flat()[i]}`))
  await shot(page, `${name}-3-game`)
  await page.locator('#notice[data-type=warning]').waitFor()
  await page.locator('#status[data-state=finished]').waitFor()
  await shot(page, `${name}-4-lost`)
  await noOverflow(page)
  await addMove(page, 'Bb5')
  await page.locator('#notice').waitFor({ state: 'detached' })
  await waitMoves(page, ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5'])

  const { frames } = await reg()
  frames.forEach(([t, gray], i) => {
    if (i) assert.ok(t > frames[i - 1][0] && t - frames[i - 1][0] <= 190, `gap at ${t}`)
    if (t < 7900) assert.ok(Math.abs(gray - t / 1000 * 20 * 255 / 219) < 4, `wrong frame at ${t}: ${gray}`)
  })
  assert.ok(Math.abs(frames.at(-1)[0] - 8000) < 60)
  assert.equal(page.workersStarted, 1, 'StrictMode must not create two detectors')

  await page.click('#undo')
  await waitMoves(page, ['e4', 'e5', 'Nf3', 'Nc6'])
  await pressSquares(page, 'f1', 'c4')
  await waitMoves(page, ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4'])
  await page.click('#first')
  assert.ok(await page.locator('#prev').isDisabled())
  await page.click('#next')
  assert.equal(await page.locator('#game [data-square=e4] [data-piece=wp]').count(), 1)

  await savePgn(page, { white: 'Ann', result: '1-0' })
  await page.reload()
  await page.click('#open-saved')
  assert.deepEqual(await sans(page), ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4'])
  await page.click('#undo')
  await waitMoves(page, ['e4', 'e5', 'Nf3', 'Nc6'])
  await addMove(page, 'Bb5')
  await shot(page, `${name}-5-saved`)
  await noOverflow(page)
  const chess = await savePgn(page)
  assert.deepEqual(chess.history(), ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5'])
  assert.equal(chess.getHeaders().White, 'Ann')
  assert.equal(chess.getHeaders().Result, '1-0')

  // resume the saved game with the camera, placing the corners by keyboard only
  await page.click('#go-home')
  await page.click('#resume-camera')
  await page.locator('[data-screen=calibrate]').waitFor()
  await page.focus('#place-corners')
  await page.keyboard.press('Enter')
  const x = () => page.locator('.corner').first().getAttribute('transform')
  const before = await x()
  await page.keyboard.press('ArrowRight')
  assert.notEqual(await x(), before)
  await page.focus('#start')
  await page.keyboard.press('Enter')
  await page.locator('dialog[open] #board').waitFor()
  await page.click('#confirm-ok')
  await page.locator('#moves button').nth(5).waitFor()
  assert.equal((await sans(page)).length, 6)
  assert.equal(page.workersStarted, 2)
  await shot(page, `${name}-6-camera`)
  const track = await page.evaluateHandle(() => document.querySelector('#video').srcObject.getTracks()[0])
  await page.click('#go-home')
  assert.equal(await track.evaluate(t => t.readyState), 'ended', 'the camera turns off on leaving')
  await page.waitForTimeout(100)
  assert.equal(page.workers().length, 0, 'the detector stops on leaving')
  await page.context().close()
}

async function fitCorners() {
  const page = await open({ width: 390, height: 844 })
  const rough = CORNERS.map(([x, y], i) => [x + [9, -8, 7, -9][i], y + [8, 9, -8, -7][i]])
  for (const [turns, order] of [[0, [0, 1, 2, 3]], [0, [2, 0, 3, 1]], [1, [3, 1, 0, 2]], [2, [1, 3, 2, 0]], [3, [0, 2, 1, 3]]]) {
    await page.setInputFiles('#video-file', boards[turns])
    await page.locator('#start:enabled').waitFor()
    const wanted = turnCorners(CORNERS, turns)
    assert.ok(off(await marks(page), wanted) < 3, `board turned ${turns * 90}, found without marks: ${JSON.stringify(await marks(page))}`)
    await page.click('#clear-corners')
    await tapPicture(page, order.map(i => rough[i]))
    await page.locator('#start:enabled').waitFor()
    const found = await marks(page)
    assert.ok(off(found, wanted) < 3, `board turned ${turns * 90}, taps ${order}: ${JSON.stringify(found)}`)
    await noOverflow(page)
    if (turns === 1) await shot(page, 'phone-7-turned')
    if (turns === 2) {
      await page.click('#start')
      await page.waitForFunction(() => document.querySelector('#progress')?.value > 0)
      const { corners } = await page.workers().at(-1).evaluate(() => globalThis.fakeLog)
      assert.ok(off(corners, wanted) < 3, 'the detector gets the turned corners')
    }
    await page.click('#go-home')
    if (await page.locator('#saved').count()) {
      await page.click('#delete-saved')
      await page.click('#confirm-ok')
      await page.locator('#saved').waitFor({ state: 'detached' })
    }
  }

  await page.setInputFiles('#video-file', boards[0])
  await page.click('#clear-corners')
  await tapPicture(page, rough)
  await page.locator('#start:enabled').waitFor()
  const before = await marks(page)
  await page.click('#rotate-corners')
  assert.deepEqual(await marks(page), turnCorners(before, 1), 'one press turns the board 90 degrees')
  for (let i = 0; i < 3; i++) await page.click('#rotate-corners')
  assert.deepEqual(await marks(page), before, 'four presses bring it back')
  await page.locator('.corner').first().focus()
  await page.keyboard.press('Shift+ArrowRight')
  await page.waitForTimeout(500)
  assert.ok(off(await marks(page), CORNERS) > 15, 'a change by hand is not fitted again')
  await page.click('#clear-corners')
  assert.equal(await page.locator('.corner').count(), 0)

  // the button finds the board too
  await page.click('#go-home')
  await page.setInputFiles('#video-file', boards[1])
  await page.click('#clear-corners')
  await page.click('#place-corners')
  await areAt(page, turnCorners(CORNERS, 1))
  await page.context().close()
}

// A new game does not ask anything: the saved one goes to the list of games. Deleting asks.
async function earlierGames() {
  const page = await open({ width: 390, height: 844 })
  const saved = await seed(page, 'd4 d5 c4')
  const stored = () => page.evaluate(() => JSON.parse(localStorage.board2pgn ?? '{"moves":[]}').moves.map(m => m.san))
  const rows = page.locator('.games-row')
  await page.click('#delete-saved')
  await page.click('#confirm-cancel')
  await dialogClosed(page)
  assert.deepEqual(await stored(), saved, 'cancelling keeps the saved game')
  await page.click('#open-example')
  await page.click('#start')
  await waitMoves(page, ['e4'])
  await page.click('#go-home')
  await page.locator('#saved').waitFor()
  assert.deepEqual(await stored(), saved, 'the example is not saved')
  await page.setInputFiles('#video-file', clip)
  await page.locator('[data-screen=calibrate]').waitFor()
  await page.click('#go-home')
  assert.equal(await rows.count(), 0)
  assert.deepEqual(await stored(), saved, 'without a move, nothing changes')
  await page.click('#use-camera')
  await page.click('#place-corners')
  await page.click('#start')
  await waitMoves(page, ['e4'])
  await page.click('#go-home')
  await rows.first().waitFor()
  assert.equal(await rows.count(), 1)

  // Opening the earlier one swaps them
  await rows.getByRole('button', { name: /^Open/ }).click()
  await waitMoves(page, saved)
  await page.click('#go-home')
  assert.deepEqual(await stored(), saved)
  assert.equal(await rows.count(), 1)

  // Import, export and delete
  await page.setInputFiles('#pgn-file', { name: 'two.pgn', mimeType: 'application/x-chess-pgn', buffer: Buffer.from('[White "Ada"]\n\n1. e4 c5 *\n\n1. e4 Kd4 *\n') })
  await page.locator('#note', { hasText: '1 game imported, 1 could not be read' }).waitFor()
  assert.equal(await rows.count(), 2)
  const download = page.waitForEvent('download')
  await page.click('#export-games')
  const pgn = readFileSync(await (await download).path(), 'utf8')
  assert.equal(pgn.match(/\[Event /g).length, 3)
  await page.setInputFiles('#pgn-file', { name: 'none.pgn', mimeType: 'application/x-chess-pgn', buffer: Buffer.from('hello') })
  await page.locator('#error', { hasText: 'no games' }).waitFor()
  await rows.first().getByRole('button', { name: /^Delete/ }).click()
  await page.click('#confirm-ok')
  await page.waitForFunction(() => document.querySelectorAll('.games-row').length === 1)
  await page.click('#delete-saved')
  await page.click('#confirm-ok')
  await page.locator('#saved').waitFor({ state: 'detached' })
  assert.deepEqual(await stored(), [])
  assert.equal(await rows.count(), 1, 'the earlier game is still there')
  await page.context().close()
}

async function boardAndKeys() {
  const page = await open({ width: 1280, height: 800 })
  const line = await seed(page, 'a4 b5 axb5 a6 bxa6 Bb7 axb7 Nc6')
  await page.click('#open-saved')
  await pressSquares(page, 'g1', 'g5')
  assert.deepEqual(await sans(page), line, 'an illegal move is not played')
  await page.locator('#notice[data-type=warning]', { hasText: 'The knight cannot go from g1 to g5' }).waitFor()
  await drag(page, 'd7', 'd5')
  await page.locator('#notice[data-type=warning]', { hasText: "It is White's turn" }).waitFor()
  await shot(page, 'desktop-7-illegal')
  await page.click('#notice .quiet')
  await page.locator('#notice').waitFor({ state: 'detached' })
  await drag(page, 'g1', 'f3')
  await waitMoves(page, [...line, 'Nf3'])
  await page.click('#undo')
  await waitMoves(page, line)
  await pressSquares(page, 'b7', 'a8')
  await page.locator('#notice').waitFor()
  const options = await page.locator('#notice [data-san]').evaluateAll(bs => bs.map(b => b.dataset.san).sort())
  assert.deepEqual(options, ['bxa8=B', 'bxa8=N', 'bxa8=Q', 'bxa8=R'])
  await shot(page, 'desktop-8-promotion')
  await evenButtons(page, 'promotion')
  await page.click('#notice [data-san="bxa8=N"]')
  await waitMoves(page, [...line, 'bxa8=N'])
  assert.equal(await page.locator('#game [data-square=a8] [data-piece=wn]').count(), 1)
  assert.equal(await page.locator('#notice').count(), 0)
  await pressSquares(page, 'd7', 'd5')
  await waitMoves(page, [...line, 'bxa8=N', 'd5'])

  const current = () => page.evaluate(() => [...document.querySelectorAll('#moves button')].findIndex(b => b.hasAttribute('aria-current')) + 1)
  const press = async (key, ply) => {
    await page.keyboard.press(key)
    assert.equal(await current(), ply, `${key} goes to move ${ply}`)
  }
  await press('ArrowRight', 10)
  await press('ArrowLeft', 9)
  await press('ArrowLeft', 8)
  assert.equal(await page.locator('#game [data-square=b7] [data-piece=wp]').count(), 1)
  await press('ArrowRight', 9)
  await page.click('#save')
  await page.focus('#white')
  await press('ArrowLeft', 9)
  await page.focus('#download')
  await press('ArrowLeft', 9)
  await page.keyboard.press('Escape')
  await dialogClosed(page)
  await page.click('#first')
  await press('ArrowLeft', 0)
  await press('ArrowRight', 1)
  await page.context().close()
}

// What a player needs must be on the screen without scrolling, and not covered by anything.
// A slow video gives the same pictures to the detector, also with few pictures a second, that take longer to come.
async function slowVideo() {
  const page = await open({ width: 1280, height: 800 }, '?corners=' + CORNERS.flat())
  await page.evaluate(() => {
    globalThis.jumps = 0
    document.querySelector('#video').addEventListener('seeking', e => { if (e.target.currentTime > 0) globalThis.jumps++ })
  })
  await page.setInputFiles('#video-file', sparse)
  await setSpeed(page, '0.1')
  await page.locator('#status[data-state=finished]').waitFor({ timeout: 60000 })
  assert.ok(await page.evaluate(() => globalThis.jumps) <= 2, 'it plays, without jumping over a picture that is late')
  const times = await page.workers()[0].evaluate(() => globalThis.fakeLog.frames.map(f => f[0]))
  assert.ok(times.length >= 8 && times.every((t, i) => !i || (t > times[i - 1] && t - times[i - 1] < 230)), `frames in order and close together: ${times}`)
  await page.context().close()
}

// The bars under the video and the board change their sizes, and nothing leaves the screen.
async function resizing(size) {
  const page = await open(size, '?corners=' + CORNERS.flat())
  const name = `${size.width}x${size.height}`, wide = size.width >= 860
  await page.setInputFiles('#video-file', clip)
  await page.locator('#moves [data-san=Nc6]').waitFor()
  const width = async id => (await page.locator('#' + id).boundingBox()).width
  const pull = async (id, y) => {
    await page.locator(`.grip[data-of=${id}]`).scrollIntoViewIfNeeded()
    const box = await page.locator(`.grip[data-of=${id}]`).boundingBox(), x = box.x + box.width / 2, from = box.y + box.height / 2
    await page.mouse.move(x, from)
    await page.mouse.down()
    await page.mouse.move(x, from + y, { steps: 10 })
    await page.mouse.up()
    await noOverflow(page)
    if (wide) for (const what of ['#board', '#stage', '#save', '#undo', '#last']) {
      const b = await page.locator(what).boundingBox()
      assert.ok(b.x >= 0 && b.y >= 0 && b.x + b.width <= size.width + 1 && b.y + b.height <= size.height + 1, `${name}: ${what} leaves the screen`)
    }
    const [v, b] = await Promise.all(['#source', '#board'].map(s => page.locator(s).boundingBox()))
    assert.ok(v.x + v.width <= b.x + 1 || v.y + v.height <= b.y + 1, `${name}: the video and the board overlap`)
  }
  const usual = [await width('stage'), await width('board')]
  await pull('board', -80)
  assert.ok(Math.abs(await width('board') - (usual[1] - 80)) < 4, `${name}: the board follows the pointer: ${usual[1]} to ${await width('board')}`)
  const small = await width('stage')
  await pull('stage', 600)
  assert.ok(await width('stage') > small + 15, `${name}: the video grows: ${small} to ${await width('stage')}`)
  await shot(page, `size-${name}-video`)
  await pull('stage', -900)
  assert.ok(Math.abs(await width('stage') - 120) < 2, `${name}: the smallest video`)
  if (wide) {
    const tops = await page.locator('#controls .row > *').evaluateAll(all => all.map(el => el.getBoundingClientRect()).map(b => Math.round(b.y + b.height / 2)))
    assert.ok(Math.max(...tops) - Math.min(...tops) < 2, `${name}: the buttons of a narrow column stay in one line: ${tops}`)
    assert.ok((await page.locator('#status').boundingBox()).height < 30, `${name}: the status stays in one line`)
  }
  await pull('board', 900)
  assert.ok(await width('board') >= usual[1] - 1, `${name}: the board grows`)
  await shot(page, `size-${name}-board`)
  const before = await width('board')
  await page.focus('.grip[data-of=board]')
  await page.keyboard.press('ArrowUp')
  assert.ok(Math.abs(await width('board') - (before - 20)) < 2, `${name}: the arrow keys change it too`)
  await page.dblclick('.grip[data-of=board]')
  assert.deepEqual([await width('stage'), await width('board')], usual, `${name}: a double click gives the usual sizes back`)
  await page.context().close()
}

// The narrowest phone, and a common one with the text at twice its size.
async function narrow([width, text]) {
  const page = await open({ width, height: 700 })
  const check = async what => {
    await page.evaluate(text => { document.documentElement.style.fontSize = text }, text)
    await noOverflow(page, `${width} ${text} ${what}`, text === '100%')
    await page.evaluate(() => { document.documentElement.style.fontSize = '' })
  }
  await check('new')
  await page.setInputFiles('#video-file', clip)
  await page.click('#place-corners')
  await check('corners')
  await page.click('#start')
  await page.locator('#moves [data-san=e4]').waitFor()
  await check('video')
  await page.locator('#notice').waitFor()
  await check('question')
  await seed(page, Array(20).fill('Nf3 Nf6 Ng1 Ng8').join(' '))
  await check('home')
  await page.click('#open-saved')
  await check('saved')
  await page.click('#save')
  await check('save')
  await page.context().close()
}

// The Back button of a phone goes to the first screen, and only from there out of the app.
async function backButton() {
  const page = await open({ width: 390, height: 844 })
  const home = () => page.locator('[data-screen=home]').waitFor()
  await seed(page, 'd4 d5')
  const before = page.url()
  await page.click('#open-saved')
  await page.click('#open-share')
  await page.goBack()
  await home()
  assert.equal(await page.locator('dialog').count(), 0)
  await page.click('#open-saved')
  await page.click('#go-home')
  await home()
  await page.click('#open-saved')
  await page.goBack()
  await home()
  assert.equal(page.url(), before, 'still in the app')
  await page.context().close()
}

async function layout(size) {
  const page = await open(size)
  const name = `${size.width}x${size.height}`, problems = []
  const check = async (state, selectors) => {
    await page.evaluate(() => scrollTo(0, 0))
    problems.push(...await page.evaluate(([state, selectors]) => {
      const found = document.documentElement.scrollWidth > innerWidth ? [`${state}: overflows sideways`] : []
      for (const selector of selectors) {
        const el = document.querySelector(selector)
        if (!el) { found.push(`${state}: ${selector} is missing`); continue }
        const { left, top, right, bottom } = el.getBoundingClientRect()
        const spots = [[left + 4, top + 4], [right - 4, top + 4], [left + 4, bottom - 4], [right - 4, bottom - 4], [(left + right) / 2, (top + bottom) / 2]]
        if (left < -0.5 || top < -0.5 || right > innerWidth + 0.5 || bottom > innerHeight + 0.5) {
          found.push(`${state}: ${selector} is off the screen (${[left, top, right, bottom].map(Math.round)})`)
        } else if (!spots.every(spot => el.contains(document.elementFromPoint(...spot)))) found.push(`${state}: ${selector} is covered`)
      }
      return found
    }, [state, selectors]))
    await page.screenshot({ path: join(out, `layout-${name}-${state}.png`) })
  }
  const game = ['#board', '#undo', '#save']

  await check('home', [])
  await page.setInputFiles('#video-file', clip)
  await page.click('#place-corners')
  await page.locator('#start:enabled').waitFor()
  await check('placed', ['#start', '#fit-corners', '#overlay'])
  await page.click('#fit-corners')
  await page.locator('#rotate-corners:enabled').waitFor()
  await check('calibrate', ['#start', '#rotate-corners', '#overlay'])
  await page.click('#start')
  await page.locator('#moves [data-san=e4]').waitFor()
  await check('video', game)
  await page.locator('#notice').waitFor()
  // On a short phone the warning can take the buttons down, but never the board.
  await check('lost', [...size.width < 860 && size.height > 500 && size.height < 700 ? ['#board'] : [...game, '#open-add'], '#notice .quiet', '#progress'])
  await page.locator('#progress').fill('0.2') // a phone on its side hides the list during a warning, but not the line
  await page.locator('#go-on').waitFor()
  await check('back', ['#board', '#go-on', '#progress', '#change', '#save', '#moves [data-san=e4]'])
  if (await page.evaluate(() => { const row = document.querySelector('#controls .row'); return row.scrollWidth > row.clientWidth })) problems.push('back: the buttons of the video do not fit')
  const line = page.locator('#progress'), top = async () => (await line.boundingBox()).y
  const before = await top()
  await page.click('#last')
  if (Math.abs(await top() - before) > 1) problems.push('back: the line of the video moves')
  await line.fill('0.2')
  await page.click('#change')
  await pressSquares(page, 'g1', 'g5')
  await check('change', ['#board', '#notice .quiet'])
  await seed(page, Array(20).fill('Nf3 Nf6 Ng1 Ng8').join(' '))
  await page.click('#open-saved')
  await check('saved', game)
  await page.click('#go-home')
  await page.click('#resume-camera')
  await page.click('#place-corners')
  await page.click('#start')
  await check('position', ['#confirm-ok', 'dialog #board'])
  await page.click('#confirm-ok')
  await page.locator('[data-screen=game]').waitFor()
  await check('long-game', game)
  await page.context().close()
  return problems.map(p => `${name} ${p}`)
}

async function badFiles() {
  const page = await open({ width: 1280, height: 800 }, '?corners=' + CORNERS.flat())
  await page.setInputFiles('#video-file', audio)
  await page.locator('#error', { hasText: 'cannot read' }).waitFor()
  await page.setInputFiles('#video-file', damaged)
  await page.locator('#error', { hasText: 'The video is damaged at 0:0' }).waitFor()
  await page.locator('#status[data-state=error]').waitFor()
  assert.deepEqual(await sans(page), ['e4', 'e5'], 'the moves before the damage are kept')
  await page.click('#undo')
  await waitMoves(page, ['e4'])
  await page.click('#moves [data-san=e4]')
  await page.click('#first')
  await page.click('#go-on')
  await page.click('#confirm-ok')
  await waitMoves(page, ['e4', 'e5'])
  await page.locator('#error', { hasText: 'The video is damaged at 0:0' }).waitFor()
  await page.context().close()
}

// Safari gives no error on a damaged video, it only stops showing new pictures.
async function frozenVideo() {
  const page = await open({ width: 1280, height: 800 }, '?corners=' + CORNERS.flat())
  await page.evaluate(() => { HTMLVideoElement.prototype.requestVideoFrameCallback = () => 0 })
  await page.setInputFiles('#video-file', clip)
  await page.locator('#error', { hasText: 'The video is damaged at 0:0' }).waitFor({ timeout: 40000 })
  assert.deepEqual(await sans(page), ['e4', 'e5', 'Nf3', 'Nc6'])
  await page.context().close()
}

async function setSpeed(page, value) {
  await page.fill('#speed', value)
  await page.press('#speed', 'Enter')
}

// Faster, but with no gaps between the analyzed frames.
async function fastVideo() {
  const page = await open({ width: 390, height: 844 }, '?corners=' + CORNERS.flat())
  await page.setInputFiles('#video-file', clip)
  for (const [typed, shown] of [['0,4', '0.4'], ['0.25', '0.25'], ['99', '8'], ['0', '0.1'], ['fast', '0.1'], ['', '0.1']]) {
    await setSpeed(page, typed)
    assert.equal(await page.inputValue('#speed'), shown + '×', `typing "${typed}"`)
  }
  await page.press('#speed', 'ArrowUp')
  assert.equal(await page.inputValue('#speed'), '0.25×')
  await page.fill('#speed', '2,5')
  await page.tap('#faster') // counts from what is typed
  assert.equal(await page.inputValue('#speed'), '3×')
  await page.tap('#slower')
  assert.equal(await page.inputValue('#speed'), '2×')
  await page.click('#fastest')
  assert.equal(await page.inputValue('#speed'), '8×')
  await page.locator('#status[data-state=finished]').waitFor()
  assert.equal(await page.inputValue('#speed'), '8×', 'the end of the video is not a slow browser')
  const times = await page.workers()[0].evaluate(() => globalThis.fakeLog.frames.map(f => f[0]))
  assert.ok(times.every((t, i) => !i || (t > times[i - 1] && t - times[i - 1] < 230)), `frames in order and close together: ${times}`)
  await page.context().close()
}

// Safari shows almost no pictures above 2x: the speed goes down to 2x after one jump back, and the list says so.
async function slowBrowser() {
  const page = await open({ width: 1280, height: 800 }, '?corners=' + CORNERS.flat())
  await page.evaluate(() => {
    const proto = HTMLVideoElement.prototype, ask = proto.requestVideoFrameCallback
    proto.requestVideoFrameCallback = function (done) { return this.playbackRate > 2 ? 0 : ask.call(this, done) }
    globalThis.back = 0
    document.querySelector('#video').addEventListener('seeking', e => { if (e.target.currentTime > 0) globalThis.back++ })
  })
  await page.setInputFiles('#video-file', clip)
  await setSpeed(page, '4')
  await page.waitForFunction(() => document.querySelector('#speed').value === '2×')
  assert.ok(await page.locator('#faster').isDisabled())
  await page.locator('#status[data-state=finished]').waitFor()
  assert.ok(await page.evaluate(() => globalThis.back) <= 4, 'the video keeps jumping back')
  assert.equal(await page.inputValue('#speed'), '2×')
  await page.context().close()
}

async function busyCamera() {
  const page = await open({ width: 1280, height: 800 })
  await page.evaluate(() => { navigator.mediaDevices.getUserMedia = async () => { throw new DOMException('', 'NotReadableError') } })
  await page.click('#use-camera')
  await page.locator('#error', { hasText: 'The camera is busy' }).waitFor()
  await page.context().close()
}

// With kings ready to castle on both sides, O-O is legal again right after O-O.
async function doubleClick() {
  const page = await open({ width: 1280, height: 800 }, '?corners=' + CORNERS.flat())
  await seed(page, 'e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6 d3 d6')
  await page.click('#resume-camera')
  await page.click('#pause')
  await page.locator('#status[data-state=paused]').waitFor()
  await page.click('#open-add')
  await page.click('[data-square=e1]')
  const box = await page.locator('#game [data-square=g1]').boundingBox()
  await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2)
  await page.locator('#moves [data-san=O-O]').first().waitFor()
  await page.waitForTimeout(300)
  assert.equal((await sans(page)).length, 11, 'a double click adds one move')
  await page.context().close()
}

// A right-click on a move changes it. Without a video to look at again, the later moves stay if they can.
async function rightClick() {
  const page = await open({ width: 1280, height: 800 })
  await seed(page, 'e4 e5 Nf3 Nc6 Bb5 a6')
  await page.click('#open-saved')
  const menu = page.locator('#move-menu')
  const edit = async san => {
    await page.click(`#moves [data-san=${san}]`, { button: 'right' })
    assert.equal(await menu.innerText(), `Change ${san}`)
    await menu.click()
  }
  await page.click('#moves [data-san=Nc6]', { button: 'right' })
  await menu.waitFor()
  await shot(page, 'desktop-12-menu')
  assert.equal(await page.locator('#notice').count(), 0, 'a right-click alone changes nothing')
  await page.keyboard.press('Escape')
  await menu.waitFor({ state: 'detached' })
  assert.equal(await page.evaluate(() => document.activeElement.dataset.san), 'Nc6')
  await page.click('#moves [data-san=a6]', { button: 'right' })
  await page.click('#moves-title')
  await menu.waitFor({ state: 'detached' })
  assert.equal(await page.locator('#moves [aria-current]').getAttribute('data-san'), 'a6')
  await edit('Nc6')
  assert.equal(await page.locator('#game [data-square=b8] [data-piece=bn]').count(), 1, 'the board goes back to before the move')
  await page.click('#notice .quiet')
  assert.equal(await page.locator('#moves [aria-current]').getAttribute('data-san'), 'Nc6')
  await edit('Nc6')
  await drag(page, 'g8', 'f6')
  await waitMoves(page, ['e4', 'e5', 'Nf3', 'Nf6', 'Bb5', 'a6'])
  assert.equal(await page.locator('#moves [aria-current]').getAttribute('data-san'), 'Nf6')
  // Without the king's pawn the bishop cannot go out: it asks first
  await edit('e4')
  await drag(page, 'd2', 'd4')
  await page.click('#confirm-cancel')
  await waitMoves(page, ['e4', 'e5', 'Nf3', 'Nf6', 'Bb5', 'a6'])
  assert.equal(await page.locator('#moves [aria-current]').getAttribute('data-san'), 'e4')
  await page.click('#change') // the same without a right-click
  await drag(page, 'd2', 'd4')
  await page.click('#confirm-ok')
  await waitMoves(page, ['d4', 'e5', 'Nf3', 'Nf6'])
  await page.click('#last')

  // Seen from Black's side: the squares, their names and dragging
  const box = square => page.locator(`#game [data-square=${square}] > rect`).first().boundingBox()
  const a1 = await box('a1'), h8 = await box('h8')
  await page.click('#flip')
  assert.deepEqual([await box('a1'), await box('h8')], [h8, a1])
  assert.deepEqual(await page.locator('#game #board text').allTextContents(), ['1', '2', '3', '4', '5', '6', '7', '8h', 'g', 'f', 'e', 'd', 'c', 'b', 'a'].join('').split(''))
  await shot(page, 'desktop-11-rotated')
  await drag(page, 'c1', 'g5')
  await waitMoves(page, ['d4', 'e5', 'Nf3', 'Nf6', 'Bg5'])

  // With the camera the analysis goes on with the changed game
  await page.click('#go-home')
  await page.goto(url + '?corners=' + CORNERS.flat())
  await page.click('#resume-camera')
  await page.waitForFunction(() => document.querySelectorAll('#moves button').length === 6)
  const before = await sans(page), workers = page.workersStarted
  await edit('Nf6')
  await drag(page, 'd7', 'd6')
  await page.locator('#moves [data-san=d6]').waitFor()
  assert.deepEqual((await sans(page)).slice(0, 5), before.slice(0, 5).with(3, 'd6'))
  assert.equal(page.workersStarted, workers + 1)
  await page.context().close()

  // In a video, the moves after it are looked for again
  const film = await open({ width: 1280, height: 800 }, '?corners=' + CORNERS.flat())
  await film.setInputFiles('#video-file', clip)
  await film.locator('#moves [data-san=Nc6]').waitFor()
  await film.click('#moves [data-san=e5]', { button: 'right' })
  await film.click('#move-menu')
  await film.locator('#notice').waitFor()
  await drag(film, 'c7', 'c5')
  await film.locator('#moves [data-san=c5]').waitFor()
  assert.deepEqual((await sans(film)).slice(0, 2), ['e4', 'c5'])
  await film.context().close()
}

// Going back in the video: the later moves stay until one is changed, and the analysis goes on from there.
async function lookBack() {
  const page = await open({ width: 1280, height: 800 }, '?corners=' + CORNERS.flat())
  await page.setInputFiles('#video-file', clip)
  const second = async t => page.waitForFunction(t => Math.abs(document.querySelector('#video').currentTime - t) < 0.3 && document.querySelector('#video').paused, t)
  const seek = value => page.locator('#progress').fill(String(value))
  const status = text => page.locator('#status', { hasText: text }).waitFor()
  await page.locator('#notice').waitFor()
  await page.click('#moves [data-san=e5]')
  await status('Looking back')
  await second(2)
  assert.equal(await page.locator('#notice').count(), 0, 'the warning belongs to a later position')
  assert.deepEqual(await sans(page), ['e4', 'e5', 'Nf3', 'Nc6'])
  await shot(page, 'desktop-9-back')
  await page.click('#last')
  await page.locator('#status[data-state=finished]').waitFor()

  // wrong second move: e5 was c5
  await seek(0.3)
  await second(2.4)
  assert.equal(await page.locator('#moves [aria-current]').getAttribute('data-san'), 'e5')
  await page.click('#change')
  await drag(page, 'e7', 'e4')
  await page.locator('#notice', { hasText: 'The pawn cannot go from e7 to e4' }).waitFor()
  await page.click('#notice .quiet')
  await status('Looking back')
  assert.equal(await page.locator('#moves [aria-current]').getAttribute('data-san'), 'e5', 'cancelling goes back to the move')
  assert.deepEqual(await sans(page), ['e4', 'e5', 'Nf3', 'Nc6'])
  await page.click('#change')
  await shot(page, 'desktop-10-change')
  await drag(page, 'c7', 'c5')
  await page.waitForFunction(() => document.querySelectorAll('#moves button').length === 3)
  assert.deepEqual((await sans(page)).slice(0, 2), ['e4', 'c5'])
  await page.locator('#status[data-state=finished]').waitFor()
  const { frames } = await page.workers().at(-1).evaluate(() => globalThis.fakeLog)
  assert.ok(Math.abs(frames[0][0] - 2000) < 200, `goes on from the changed move, not from ${frames[0][0]}`)

  // the last move can be changed too
  await page.locator('#moves button').last().click()
  await status('Looking back')
  await page.click('#change')
  await page.click('#notice .quiet')
  await page.click('#last')
  await page.locator('#status[data-state=finished]').waitFor()

  // the times of the moves before the change are kept, and going on without changes asks first
  await page.click('#moves [data-san=e4]')
  await second(1)
  await page.click('#go-on')
  await page.click('#confirm-cancel')
  await dialogClosed(page)
  assert.equal((await sans(page)).length, 3)
  // just before the next move, when a hand could be over the board, it goes on from the last move kept
  await seek(0.24)
  await second(1.92)
  await page.click('#go-on')
  await page.click('#confirm-ok')
  await page.waitForFunction(() => document.querySelectorAll('#moves button').length === 2)
  const [[first]] = await page.workers().at(-1).evaluate(() => globalThis.fakeLog.frames)
  assert.ok(Math.abs(first - 1000) < 200, `goes on from the last move kept, not from ${first}`)

  // leaving while looking back does not leave the saved game stuck there
  await page.click('#moves [data-san=e4]')
  await page.click('#go-home')
  await page.click('#open-saved')
  await page.click('#undo')
  await page.waitForFunction(() => document.querySelectorAll('#moves button').length === 1)
  await addMove(page, 'e5')
  await waitMoves(page, ['e4', 'e5'])
  await page.context().close()
}

// Changing the move just found goes on where the video was, with the same detector.
async function changeLast() {
  const page = await open({ width: 1280, height: 800 }, '?corners=' + CORNERS.flat())
  await page.setInputFiles('#video-file', clip)
  await page.locator('#moves [data-san=Nf3]').waitFor()
  await page.click('#moves [data-san=Nf3]')
  await page.locator('#status', { hasText: 'Looking back' }).waitFor()
  await page.click('#change')
  await drag(page, 'b1', 'c3')
  await waitMoves(page, ['e4', 'e5', 'Nc3'])
  await page.locator('#status[data-state=finished]').waitFor()
  assert.deepEqual(await sans(page), ['e4', 'e5', 'Nc3', 'Nc6'])
  assert.equal(page.workersStarted, 1, 'no new detector')
  const { frames } = await page.workers()[0].evaluate(() => globalThis.fakeLog)
  assert.ok(frames.every(([t], i) => !i || t > frames[i - 1][0]), 'no picture is analyzed twice')
  await page.context().close()
}

// A game saved by an older version can have a gap, where moves were missed. It still opens, goes on and is saved.
async function missedMoves() {
  const page = await open({ width: 1280, height: 800 }, '?corners=' + CORNERS.flat())
  await page.evaluate(() => {
    const fen = 'r1bqk1nr/pppp1ppp/2n5/2b1p3/2B1P3/2P2N2/PP1P1PPP/RNBQK2R b KQkq - 0 4'
    const moves = [{ san: 'e4', from: 'e2', to: 'e4' }, { san: 'e5', from: 'e7', to: 'e5' }, { gap: true, fen }, { san: 'Nf6', from: 'g8', to: 'f6' }]
    localStorage.board2pgn = JSON.stringify({ moves, white: '', black: '', result: '*', date: '2026-12-28' })
  })
  await page.reload()
  await page.click('#resume-camera')
  await page.waitForFunction(() => document.querySelectorAll('#moves button').length === 5)
  await page.click('#pause')
  assert.deepEqual((await page.locator('#moves button').allTextContents()).slice(0, 4), ['e4', 'e5', 'Some moves were missed', 'Nf6'])
  assert.deepEqual(await page.locator('#moves li').evaluateAll(rows => rows.map(r => r.dataset.number)), ['1', undefined, '4', '5'])
  await page.click('#moves .gap button')
  await page.locator('#position', { hasText: 'Missed moves' }).waitFor()
  await page.locator('#game [data-square=c4] [data-piece=wb]').waitFor()
  await shot(page, 'desktop-12-gap')
  await page.click('#last')
  await page.click('#save')
  const [file] = await Promise.all([page.waitForEvent('download'), page.click('#download')])
  assert.equal(readFileSync(await file.path(), 'utf8').match(/^\[White /gm).length, 2, 'one PGN game on each side of the gap')
  await dialogClosed(page)
  for (const left of [4, 3, 2]) {
    await page.click('#undo')
    await page.waitForFunction(n => document.querySelectorAll('#moves button').length === n, left)
  }
  await page.context().close()
}

// Undoing a move the video left behind goes back to its moment, so that the moves after it are not lost.
async function undoLate() {
  const page = await open({ width: 1280, height: 800 }, '?corners=' + CORNERS.flat())
  await page.setInputFiles('#video-file', clip)
  await page.locator('#status[data-state=finished]').waitFor()
  await page.click('#undo')
  await page.locator('#status', { hasText: 'Looking back' }).waitFor()
  await waitMoves(page, ['e4', 'e5', 'Nf3'])
  await page.waitForFunction(() => Math.abs(document.querySelector('#video').currentTime - 4) < 0.3)
  await addMove(page, 'Nf6')
  await page.waitForFunction(() => document.querySelectorAll('#moves button').length === 5)
  assert.equal((await sans(page))[3], 'Nf6')
  const [[first]] = await page.workers().at(-1).evaluate(() => globalThis.fakeLog.frames)
  assert.ok(Math.abs(first - 4000) < 200, `goes on from the undone move, not from ${first}`)
  await page.context().close()
}

// The camera of this page films a board. `moved` and `shaking` move it, in pixels; `gone` takes the board away.
const filmWithCamera = (page, board) => page.evaluate(async bytes => {
  const film = Object.assign(document.createElement('video'), { muted: true, src: URL.createObjectURL(new Blob([Uint8Array.from(atob(bytes), c => c.charCodeAt(0))])) })
  await new Promise((resolve, reject) => { film.onended = resolve; film.onerror = reject; film.play() })
  const picture = await createImageBitmap(film)
  const canvas = Object.assign(document.createElement('canvas'), { width: 640, height: 480 }), ctx = canvas.getContext('2d')
  Object.assign(globalThis, { moved: 0, shaking: 0, gone: false })
  setInterval(() => {
    const { moved, shaking, gone } = globalThis, shake = () => (Math.random() - 0.5) * 2 * shaking
    ctx.fillStyle = '#6e6e6e'; ctx.fillRect(0, 0, 640, 480)
    if (!gone) ctx.drawImage(picture, moved + shake(), moved + shake(), 640 - 2 * moved, 480 - 2 * moved)
  }, 50)
  navigator.mediaDevices.getUserMedia = async () => canvas.captureStream(20)
}, readFileSync(board).toString('base64'))

const areAt = (page, wanted, least = 4) => page.waitForFunction(([wanted, least]) => {
  const now = [...document.querySelectorAll('.corner')].map(c => c.getAttribute('transform').match(/-?[\d.]+/g).map(Number))
  return now.length === 4 && now.every(([x, y], i) => Math.hypot(x - wanted[i][0], y - wanted[i][1]) < least)
}, [wanted, least])

// The grid goes with the camera until the person starts, also if a hand holds it.
async function cameraMoved() {
  const page = await open({ width: 390, height: 844 })
  await filmWithCamera(page, boards[0])
  await page.evaluate(() => { globalThis.shaking = 15 })
  await page.click('#use-camera')
  await areAt(page, CORNERS, 30)
  await page.evaluate(() => { globalThis.shaking = 0; globalThis.moved = 40 })
  const wanted = CORNERS.map(([x, y]) => [40 + x * 560 / 640, 40 + y * 400 / 480])
  await areAt(page, wanted)
  // The same corners are not proposed again: the person said they were wrong
  await page.click('#clear-corners')
  await page.waitForTimeout(3500)
  assert.equal(await page.locator('.corner').count(), 0)
  // But the button always gives an answer, and a corner that is moved by hand stays
  await page.click('#place-corners')
  await areAt(page, wanted)
  await page.locator('.corner').first().focus()
  await page.keyboard.press('Shift+ArrowRight')
  const mine = await marks(page)
  await page.waitForTimeout(2500)
  assert.deepEqual(await marks(page), mine)
  // Without a board it leaves four rings to drag
  await page.evaluate(() => { globalThis.gone = true })
  await page.click('#clear-corners')
  await page.click('#place-corners')
  await page.locator('h2', { hasText: 'Drag each ring to a corner' }).waitFor()
  // They are only a start, and are fitted when the player asks
  await page.evaluate(() => { globalThis.gone = false; globalThis.moved = 0 })
  const rough = CORNERS.map(([x, y], i) => [x + [9, -8, 7, -9][i], y + [8, 9, -8, -7][i]])
  assert.ok(await page.locator('#start').isEnabled())
  assert.equal(await page.locator('#rotate-corners').count(), 0)
  for (let i = 0; i < 4; i++) {
    await page.mouse.move(...await onPicture(page, (await marks(page))[i]))
    await page.mouse.down()
    await page.mouse.move(...await onPicture(page, rough[i]), { steps: 5 })
    await page.mouse.up()
  }
  assert.ok(off(await marks(page), rough) < 3, 'the corners stay where they are dropped')
  await page.click('#fit-corners')
  await page.locator('#rotate-corners:enabled').waitFor()
  assert.equal(await page.locator('#fit-corners').count(), 0)
  assert.ok(off(await marks(page), CORNERS) < 3, 'Fit the grid snaps and turns the corners')
  // The phone is moved in the middle of a game: Recalibrate finds the board where it is now
  await page.click('#start')
  await page.click('#pause')
  await page.evaluate(() => { globalThis.moved = 40 })
  await page.click('#recalibrate')
  await areAt(page, wanted)
  await page.context().close()
}

// A game that goes on: the board is found with the pieces where the game left them.
async function resumedBoard() {
  const page = await open({ width: 390, height: 844 })
  await seed(page, 'e4 e5 Nf3 Nc6 Bb5 a6')
  await filmWithCamera(page, filmBoard(after('e4 e5 Nf3 Nc6 Bb5 a6'), 2))
  await page.click('#resume-camera')
  await areAt(page, turnCorners(CORNERS, 2))
  await page.context().close()
}

// A phone has several cameras, each with its own picture size. Some first give a picture lying down and then turn it.
async function camerasChange() {
  const page = await open({ width: 390, height: 844 })
  await page.evaluate(() => {
    const sizes = { back: [1080, 1920], wide: [960, 1280], front: [720, 1280] }
    const asked = globalThis.asked = [], open = globalThis.openStreams = new Set()
    navigator.mediaDevices.enumerateDevices = async () => Object.keys(sizes).map(id => ({ kind: 'videoinput', deviceId: id, label: `${id} camera` }))
    navigator.mediaDevices.getUserMedia = async ({ video }) => {
      const id = video.deviceId?.exact ?? 'back', [w, h] = sizes[id]
      asked.push(video)
      const canvas = Object.assign(document.createElement('canvas'), id === 'front' ? { width: h, height: w } : { width: w, height: h }), ctx = canvas.getContext('2d')
      const draw = () => { ctx.fillStyle = `hsl(${Date.now() / 20 % 360} 50% 50%)`; ctx.fillRect(0, 0, canvas.width, canvas.height) }
      draw()
      const drawing = setInterval(() => track.readyState === 'ended' ? clearInterval(drawing) : draw(), 50)
      if (id === 'front') setTimeout(() => { canvas.width = w; canvas.height = h; draw() }, 600)
      const stream = canvas.captureStream(20), [track] = stream.getVideoTracks()
      open.add(track)
      track.getSettings = () => ({ deviceId: id })
      return stream
    }
  })
  await page.click('#use-camera')
  const shows = async (id, [w, h]) => {
    await page.waitForFunction(([id, w, h]) => {
      const video = document.querySelector('#video'), box = video.getBoundingClientRect()
      return document.querySelector('#camera-select')?.value === id && video.videoWidth === w && video.videoHeight === h &&
        Math.abs(box.width / box.height - w / h) < 0.01 && document.querySelector('#overlay').getAttribute('viewBox') === `0 0 ${w} ${h}`
    }, [id, w, h], { timeout: 5000 })
    await page.waitForTimeout(300)
    assert.equal(await page.locator('#error').count(), 0, `${id}: ${await page.locator('#error').allTextContents()}`)
    assert.equal(await page.evaluate(() => [...globalThis.openStreams].filter(t => t.readyState === 'live').length), 1, 'the other cameras are off')
    assert.match(await page.locator('#help h2').textContent(), /Looking for the board/)
  }
  await shows('back', [1080, 1920])
  const [count, list] = [await page.locator('#corner-count').boundingBox(), await page.locator('#camera-select').boundingBox()]
  assert.ok(count.y + count.height <= list.y, 'the corner count is not on top of the list')
  // The picture is as wide as the screen and taller than the page: the buttons stay in sight
  const picture = await page.locator('#video').boundingBox(), start = await page.locator('#start').boundingBox()
  assert.ok(Math.abs(picture.x) < 1.5 && Math.abs(picture.width - 390) < 1.5, JSON.stringify(picture))
  assert.ok(start.y + start.height <= 844, `Start is in sight: ${JSON.stringify(start)}`)
  for (const [id, size] of [['wide', [960, 1280]], ['back', [1080, 1920]], ['front', [720, 1280]], ['wide', [960, 1280]]]) {
    await page.selectOption('#camera-select', id)
    await shows(id, size)
  }
  // Two cameras of the same shape: the box still has to change for a moment, or Safari on iPhone leaves the picture stretched
  await page.evaluate(() => {
    globalThis.widths = []
    new ResizeObserver(([e]) => globalThis.widths.push([e.contentRect.width, performance.now()])).observe(document.querySelector('#video'))
  })
  await page.selectOption('#camera-select', 'back')
  await shows('back', [1080, 1920])
  await page.evaluate(() => { globalThis.widths.length = 0 })
  await page.selectOption('#camera-select', 'front')
  await shows('front', [720, 1280])
  await page.waitForTimeout(4500)
  const seen = await page.evaluate(() => globalThis.widths)
  const held = seen.filter(([w], i) => i && seen[i + 1] && Math.abs(seen[i - 1][0] - w - 1) < 0.01).map(([, t]) => seen[seen.findIndex(s => s[1] === t) + 1][1] - t)
  assert.ok(held.filter(ms => ms > 600).length >= 2, `a pixel less for long enough: ${held}`)
  assert.equal(await page.locator('#video').evaluate(v => v.style.width), '')
  await noOverflow(page)
  await page.context().close()
}

// On an upright phone the picture does not fit in the page: a finger scrolls over it, and drags the corners.
async function tallPicture() {
  const page = await open({ width: 390, height: 844 })
  await page.evaluate(() => {
    const canvas = Object.assign(document.createElement('canvas'), { width: 360, height: 640 }), ctx = canvas.getContext('2d')
    setInterval(() => { ctx.fillStyle = `hsl(${Date.now() / 20 % 360} 50% 50%)`; ctx.fillRect(0, 0, 360, 640) }, 100)
    navigator.mediaDevices.getUserMedia = async () => canvas.captureStream(10)
  })
  await page.click('#use-camera')
  await page.click('#place-corners')
  await page.evaluate(() => scrollTo(0, 0))
  const cdp = await page.context().newCDPSession(page), scrolled = () => page.evaluate(() => scrollY)
  const swipe = async (x, y, by) => {
    const touch = (type, touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints })
    await touch('touchStart', [{ x, y }])
    for (let i = 1; i <= 10; i++) await touch('touchMove', [{ x, y: y + by * i / 10 }])
    await touch('touchEnd', [])
    await page.waitForTimeout(300)
  }
  const ring = await page.locator('.corner .ring').first().boundingBox(), before = await marks(page)
  await swipe(ring.x + ring.width / 2, ring.y + ring.height / 2, 100)
  const moved = await marks(page)
  assert.ok(Math.abs(moved[0][1] - before[0][1] - 100 * 360 / 390) < 5, `the corner follows the finger: ${before[0]} ${moved[0]}`)
  assert.equal(await scrolled(), 0, 'the page stays still')
  await swipe(195, 600, -200)
  assert.ok(await scrolled() > 100, 'the page scrolls')
  assert.deepEqual(await marks(page), moved)
  await page.context().close()
}

// Hands over the board are normal: only a long time without seeing it is told, and it goes away by itself.
async function hiddenBoard() {
  const page = await open({ width: 1280, height: 800 }, '?corners=' + CORNERS.flat())
  await page.setInputFiles('#video-file', covered)
  await page.locator('#status').waitFor()
  await page.evaluate(() => {
    const status = document.querySelector('#status'), seen = globalThis.seen = []
    new MutationObserver(() => seen.push([status.dataset.state, status.textContent, document.querySelector('#video').currentTime])).observe(status, { attributes: true, childList: true, characterData: true, subtree: true })
  })
  await setSpeed(page, '3')
  await page.locator('#status[data-state=hidden]', { hasText: 'Cannot see the board' }).waitFor()
  await shot(page, 'desktop-11-hidden')
  await page.locator('#status[data-state=stable]').waitFor()
  await page.locator('#status[data-state=finished]').waitFor()
  const seen = await page.evaluate(() => globalThis.seen)
  const time = seen.find(([state]) => state === 'hidden')[2]
  assert.ok(time > 17.5 && time < 20.5, `told at second ${time}`)
  assert.ok(!seen.some(([, text]) => /hand/i.test(text)))
  await page.context().close()
}

// A video waits while a move is made by hand.
async function addingWaits() {
  const page = await open({ width: 1280, height: 800 }, '?corners=' + CORNERS.flat())
  await page.setInputFiles('#video-file', clip)
  await page.locator('#moves [data-san=e4]').waitFor()
  await page.click('#open-add')
  await page.locator('#status', { hasText: 'Waiting for your move' }).waitFor()
  await page.waitForTimeout(1500)
  assert.deepEqual(await sans(page), ['e4'], 'the video waits while a move is made')
  await page.focus('[data-square=c7]')
  await page.keyboard.press('Enter')
  await page.focus('[data-square=c5]')
  await page.keyboard.press('Enter')
  await waitMoves(page, ['e4', 'c5'])
  assert.equal(await page.locator('#error').count(), 0)
  await page.context().close()
}

// The permission question stays unanswered: opening the camera can be cancelled, and a late answer changes nothing.
async function cameraWaits() {
  const page = await open({ width: 390, height: 844 })
  const saved = await seed(page, 'd4 d5 c4 e6')
  await page.evaluate(() => {
    const ask = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
    navigator.mediaDevices.getUserMedia = options => new Promise(resolve => { globalThis.allow = () => resolve(ask(options)) })
  })
  await page.click('#resume-camera')
  await page.click('#cancel-opening')
  await page.locator('#use-camera:enabled').waitFor()
  await page.click('#resume-camera')
  await page.click('#open-saved')
  await page.evaluate(() => globalThis.allow())
  await page.waitForTimeout(500)
  assert.equal(await page.locator('.app').getAttribute('data-screen'), 'game')

  // A new game without moves gives the saved one back.
  await page.click('#go-home')
  await page.click('#use-camera')
  await page.evaluate(() => globalThis.allow())
  await page.click('#place-corners')
  await page.click('#start')
  await page.click('#pause')
  await page.click('#go-home')
  await page.click('#open-saved')
  assert.deepEqual(await sans(page), saved)
  await page.context().close()
}

async function keyboardFocus() {
  const page = await open({ width: 1280, height: 800 })
  const focused = () => page.evaluate(() => document.activeElement.id || document.activeElement.tagName)
  await page.focus('#video-file')
  await page.setInputFiles('#video-file', clip)
  await page.locator('[data-screen=calibrate]').waitFor()
  assert.equal(await focused(), 'MAIN', 'focus after opening a video')
  await page.focus('#place-corners')
  await page.keyboard.press('Enter')
  await page.locator('#start:enabled').waitFor()
  await page.focus('#start')
  await page.keyboard.press('Enter')
  await page.locator('[data-screen=game]').waitFor()
  assert.equal(await focused(), 'MAIN', 'focus after Start')
  await page.locator('#moves [data-san=e4]').waitFor()
  await page.click('#pause')
  for (let n = (await sans(page)).length; n > 0; n--) {
    await page.focus('#undo')
    await page.keyboard.press('Enter')
    await page.waitForFunction(n => document.querySelectorAll('#moves button').length === n, n - 1)
  }
  await page.waitForTimeout(100)
  assert.equal(await focused(), 'game', 'focus after undoing the only move')
  await page.context().close()
}

// Finger drag on a short screen: the page could scroll and drop the corner.
async function touchDrag() {
  const page = await open({ width: 390, height: 500 })
  await page.setInputFiles('#video-file', clip)
  await page.click('#place-corners')
  const spot = async i => {
    const b = await page.locator('.corner .center').nth(i).boundingBox()
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 }
  }
  const from = await spot(0)
  const scroll = await page.evaluate(() => scrollY)
  const cdp = await page.context().newCDPSession(page)
  const touch = (type, dy) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: from.x, y: from.y + dy }] })
  await touch('touchStart', 0)
  for (let dy = 5; dy <= 80; dy += 5) await touch('touchMove', dy)
  await touch('touchEnd')
  const to = await spot(0)
  assert.equal(await page.evaluate(() => scrollY), scroll, 'the page scrolled while dragging')
  assert.ok(Math.abs(to.y - from.y - 80) < 3, `the corner moved ${to.y - from.y} px instead of 80`)
  await page.context().close()
}

// One sound for each move, two notes when the board does not match and two when the video finishes.
async function sounds() {
  const page = await open({ width: 1280, height: 800 }, '?corners=' + CORNERS.flat())
  await page.evaluate(() => { localStorage['board2pgn-settings'] = JSON.stringify({ sound: 'click' }) })
  await page.reload()
  await page.evaluate(() => {
    globalThis.notes = 0
    const { start } = OscillatorNode.prototype
    OscillatorNode.prototype.start = function (...args) { globalThis.notes++; return start.apply(this, args) }
  })
  await page.setInputFiles('#video-file', clip)
  await page.locator('#status[data-state=finished]').waitFor()
  await page.waitForFunction(() => globalThis.notes === 8)
  await page.context().close()
}

// The moves that the detector is not sure about are marked, and looked at one by one.
async function doubts() {
  const page = await open({ width: 1280, height: 800 }, '?corners=' + CORNERS.flat())
  await page.setInputFiles('#video-file', clip)
  await page.locator('#moves [data-san=Nf3][data-doubt]').waitFor()
  assert.equal(await page.locator('#check-doubts').count(), 0, 'not while the video is analyzed')
  await page.locator('#status[data-state=finished]').waitFor()
  await shot(page, 'doubts')
  await page.click('#check-doubts')
  await page.locator('#notice[data-about=doubt]', { hasText: 'Nf3' }).waitFor()
  assert.equal(await page.locator('#moves [aria-current]').getAttribute('data-san'), 'Nf3')
  // The seconds before it are played, and then the picture stays there
  await page.waitForFunction(() => { const v = document.querySelector('#video'); return !v.paused && v.currentTime < 2 })
  await page.waitForFunction(() => { const v = document.querySelector('#video'); return v.paused && Math.abs(v.currentTime - 3) < 0.2 })
  await shot(page, 'doubt')
  await page.evaluate(() => document.activeElement.blur())
  await page.keyboard.press(' ')
  await page.waitForFunction(() => !document.querySelector('#video').paused)
  await page.click('#doubt-stop')
  assert.equal(await page.locator('#moves [data-doubt]').count(), 1)
  await page.click('#moves [data-san=Nf3]')
  await page.click('#trust')
  assert.equal(await page.locator('[data-doubt], #check-doubts, [data-about=doubt]').count(), 0)
  assert.deepEqual(await sans(page), ['e4', 'e5', 'Nf3', 'Nc6'])
  await page.click('#save')
  assert.equal(await page.locator('#doubts-left').count(), 0)
  await page.context().close()

  // In a saved game, a change also answers the doubt. The marks are kept with the game.
  const saved = await open({ width: 390, height: 844 })
  await seed(saved, 'e4 e5 Nf3 Nc6 Bb5', [2, 4])
  assert.match(await saved.textContent('#saved'), /2 to check/)
  await saved.click('#open-saved')
  await saved.click('#check-doubts')
  await saved.locator('#notice', { hasText: 'e5' }).waitFor()
  await noOverflow(saved, 'with a doubtful move')
  await shot(saved, 'doubt-phone')
  await saved.click('#trust')
  await saved.locator('#notice', { hasText: 'Nc6' }).waitFor()
  await saved.click('#doubt-change')
  await drag(saved, 'g8', 'f6')
  await waitMoves(saved, ['e4', 'e5', 'Nf3', 'Nf6', 'Bb5'])
  assert.equal(await saved.locator('[data-doubt], #check-doubts, #notice').count(), 0)
  await saved.context().close()
}

// With the keys, which are also shortcuts of the page.
const NOTE = 'fast attack as usual, so safe'
async function typed(page) {
  await page.fill('#move-note', '')
  const board = () => page.locator('#game .board text').allTextContents()
  const before = await board()
  await page.locator('#move-note').pressSequentially(NOTE)
  assert.equal(await page.inputValue('#move-note'), NOTE)
  assert.deepEqual(await board(), before, 'the board does not turn')
  assert.equal(await page.locator('dialog[open], #notice').count(), 0)
}

// A note about a move, the taken pieces, and the first and last move with the keyboard.
async function notes() {
  for (const size of [{ width: 1280, height: 800 }, { width: 390, height: 844 }, { width: 360, height: 640 }]) {
    const page = await open(size)
    await seed(page, 'e4 d5 exd5 Qxd5 Nc3')
    await page.click('#open-saved')
    await page.click('#moves [data-san=exd5]')
    await page.fill('#move-note', 'Too early?')
    assert.equal(await page.locator('#moves [data-note]').count(), 1)
    assert.equal(await page.locator('#taken svg').count(), 1)
    await noOverflow(page, 'with a note')
    await shot(page, `note-${size.width}`)
    await page.evaluate(() => document.activeElement.blur())
    await page.keyboard.press('Home')
    assert.equal(await page.textContent('#position'), 'Start')
    assert.equal(await page.locator('#move-note').count(), 0)
    await page.keyboard.press('End')
    assert.equal(await page.locator('#taken svg').count(), 2)
    await page.reload() // it is saved with the game
    await page.click('#open-saved')
    await page.click('#moves [data-san=exd5]')
    assert.equal(await page.inputValue('#move-note'), 'Too early?')
    const saved = await savePgn(page)
    assert.deepEqual(saved.getComments().map(c => c.comment), ['Too early?'])
    await typed(page)
    await page.context().close()
  }

  // After a video too. When an earlier move is changed, the note comes back with its move
  const page = await open({ width: 1280, height: 800 }, '?corners=' + CORNERS.flat())
  await page.setInputFiles('#video-file', clip)
  const change = async (from, to) => {
    await page.locator('#status[data-state=finished]').waitFor()
    await page.locator('#moves button').nth(1).click()
    await page.click('#change')
    await drag(page, from, to)
    await page.waitForFunction(() => document.querySelectorAll('#moves button').length === 3)
    await page.locator('#status[data-state=finished]').waitFor()
  }
  await change('c7', 'c5')
  const third = (await sans(page))[2]
  await page.locator('#moves button').last().click()
  const at = await page.evaluate(() => document.querySelector('#video').currentTime)
  await typed(page)
  assert.ok(await page.evaluate(at => document.querySelector('#video').paused && document.querySelector('#video').currentTime === at, at), 'the space bar writes a space')
  await page.click('#last')
  await change('e7', 'e6')
  assert.deepEqual(await sans(page), ['e4', 'e6', third])
  assert.equal(await page.locator('#moves [data-note]').count(), 1)
  await page.locator('#moves button').last().click()
  assert.equal(await page.inputValue('#move-note'), NOTE)
  await page.context().close()
}

// The position of the move on the board, as a picture and as text.
async function sharePosition() {
  for (const size of [{ width: 1280, height: 800 }, { width: 320, height: 568 }]) {
    const page = await open(size)
    await seed(page, 'e4 e5 Nf3 Nc6')
    await page.click('#open-saved')
    await page.click('#moves [data-san=Nf3]')
    await page.click('#open-share')
    await page.fill('dialog[open] #white', 'Maximiliana-Alejandrina Fernández de Córd')
    await noOverflow(page, 'with the position to share')
    await page.locator('#share-position').scrollIntoViewIfNeeded()
    await shot(page, `share-${size.width}`)
    const [file] = await Promise.all([page.waitForEvent('download'), page.click('#download-picture')])
    const png = readFileSync(await file.path())
    assert.equal(png.toString('latin1', 1, 4), 'PNG')
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [1080, 1170])
    writeFileSync(join(out, 'picture.png'), png)
    await page.evaluate(() => { document.execCommand = () => { globalThis.copied = document.activeElement.value; return true }; Object.defineProperty(navigator, 'clipboard', { value: undefined }) })
    await page.click('#copy-fen')
    await page.waitForFunction(() => globalThis.copied === 'rnbqkbnr/pppp1ppp/8/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 2')
    await page.context().close()
  }
}

// Games can be pasted, are not repeated, and give the score of the player that is searched.
async function pasteGames() {
  for (const size of [{ width: 1280, height: 800 }, { width: 320, height: 568 }]) {
    const page = await open(size)
    const paste = async text => {
      await page.click('#paste-pgn')
      await page.fill('#pgn-text', text)
      if (text.length > 20) await shot(page, `paste-${size.width}`)
      await noOverflow(page, 'while pasting')
      await page.click('#import-text')
      await dialogClosed(page)
    }
    await paste('hello')
    await page.locator('#error', { hasText: 'no games in that text' }).waitFor()
    const list = Array.from({ length: 7 }, (_, i) => `[White "${i % 2 ? 'Ann' : 'Bob'}"]\n[Black "${i % 2 ? 'Bob' : 'Ann'}"]\n[Date "2026.12.0${i + 1}"]\n[Result "1-0"]\n\n1. e4 e5 1-0`).join('\n\n')
    await paste(list)
    await page.locator('#note', { hasText: '7 games imported' }).waitFor()
    await paste(list + '\n\n1. d4 *')
    await page.locator('#note', { hasText: '1 game imported, 7 already here' }).waitFor()
    await page.fill('#search-games', 'ann')
    await page.locator('.games-note', { hasText: 'Ann: 3 won, 0 drawn, 4 lost' }).waitFor()
    await shot(page, `score-${size.width}`)

    // The names and the result of a saved game can be changed without opening it
    await page.locator('.games-row').first().getByRole('button', { name: /^Edit/ }).click()
    await page.fill('#edit-form #white', 'Eve')
    await page.selectOption('#edit-form #result', '1/2-1/2')
    await noOverflow(page, 'while editing')
    await shot(page, `edit-${size.width}`)
    await page.keyboard.press('Escape')
    await dialogClosed(page)
    assert.equal(await page.locator('.games-name', { hasText: 'Eve' }).count(), 0, 'closing changes nothing')
    await page.locator('.games-row').first().getByRole('button', { name: /^Edit/ }).click()
    await page.fill('#edit-form #white', 'Eve')
    await page.selectOption('#edit-form #result', '1/2-1/2')
    await page.click('#save-details')
    await dialogClosed(page)
    await page.reload()
    await page.locator('.games-row', { hasText: 'Eve – Ann' }).filter({ hasText: '½-½' }).waitFor()

    // An error is shown at the top. What is imported next, beside the list
    await paste('nothing here')
    await page.waitForFunction(() => scrollY === 0)
    await page.locator('#paste-pgn').scrollIntoViewIfNeeded()
    const scrolled = await page.evaluate(() => scrollY)
    await paste('1. c4 *')
    await page.locator('#note', { hasText: '1 game imported' }).waitFor()
    if (scrolled) assert.ok(await page.evaluate(() => scrollY) > 0, 'the page does not jump')
    await page.context().close()
  }
}

// The sheet for paper has all the moves and the notes, and nothing else of the page.
async function printed() {
  const page = await open({ width: 1280, height: 800 })
  await page.emulateMedia({ media: 'print' })
  assert.ok(await page.locator('#use-camera').isVisible(), 'the other pages can be printed too')
  await page.emulateMedia({ media: null })
  await seed(page, 'e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Be7 Re1 b5 Bb3 d6 c3 O-O h3 Nb8 d4 Nbd7 c4 c6 cxb5 axb5 Nc3 Bb7 Bg5 b4 Nb1 h6 Bh4 c5 dxe5 Nxe4 Bxe7 Qxe7 exd6 Qf6')
  await page.click('#open-saved')
  await page.click('#moves [data-san=Bb5]')
  await page.fill('#move-note', 'The Spanish')
  assert.ok(!await page.locator('#sheet').isVisible())
  await page.click('#save')
  await page.fill('dialog[open] #white', 'Ann')
  await page.evaluate(() => { globalThis.print = () => { globalThis.printed = true } })
  for (const [width, height] of [[1280, 800], [390, 844], [320, 568]]) {
    await page.setViewportSize({ width, height })
    await noOverflow(page, `save dialog ${width}`)
    await shot(page, `print-${width}`)
  }
  await page.click('#print')
  assert.ok(await page.evaluate(() => globalThis.printed))
  await page.emulateMedia({ media: 'print' })
  assert.ok(!await page.locator('#root').isVisible())
  const text = await page.locator('#sheet').innerText()
  for (const part of ['Ann', 'Qf6', 'The Spanish', '3. Bb5']) assert.ok(text.includes(part), part)
  writeFileSync(join(out, 'sheet.pdf'), await page.pdf({ format: 'A4', preferCSSPageSize: true }))
  await page.context().close()
}

// A piece follows the finger instead of scrolling the page.
async function fingerMove(size) {
  const page = await open(size)
  await seed(page, 'e4 e5')
  await page.click('#open-saved')
  const cdp = await page.context().newCDPSession(page)
  const middle = async square => {
    const b = await page.locator(`#game [data-square=${square}] > rect`).first().boundingBox()
    return [b.x + b.width / 2, b.y + b.height / 2]
  }
  const [x0, y0] = await middle('g1'), [x1, y1] = await middle('f3')
  const touch = (type, touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints })
  await touch('touchStart', [{ x: x0, y: y0 }])
  for (let i = 1; i <= 6; i++) await touch('touchMove', [{ x: x0 + (x1 - x0) * i / 6, y: y0 + (y1 - y0) * i / 6 }])
  await touch('touchEnd', [])
  await waitMoves(page, ['e4', 'e5', 'Nf3'])
  await page.context().close()
}

async function cornersFromUrl() {
  const page = await open({ width: 390, height: 844 }, '?corners=' + CORNERS.flat())
  await page.setInputFiles('#video-file', clip)
  await page.locator('[data-screen=game]').waitFor()
  await page.waitForFunction(() => document.querySelector('#progress').value > 0)
  assert.deepEqual(await page.workers()[0].evaluate(() => globalThis.fakeLog.corners), CORNERS)
  await page.locator('#moves [data-san=e4]').waitFor()
  await page.click('#go-home')
  await page.setInputFiles('#video-file', { name: 'x.mp4', mimeType: 'video/mp4', buffer: Buffer.from('nothing') })
  await page.locator('#error', { hasText: 'cannot read' }).waitFor()
}

try {
  const sizes = [[844, 390], [667, 375], [390, 844], [390, 664], [360, 640], [820, 1180], [1024, 768], [1280, 800], [1366, 768], [1600, 792], [1920, 1080]]
  const scenes = [
    ['wholeGame', 'phone', { width: 390, height: 844 }], ['wholeGame', 'desktop', { width: 1440, height: 900 }],
    ['fingerMove', { width: 390, height: 844 }], ['fingerMove', { width: 844, height: 390 }],
    ...['cornersFromUrl', 'touchDrag', 'fitCorners', 'badFiles', 'busyCamera', 'doubleClick', 'keyboardFocus', 'earlierGames', 'boardAndKeys', 'lookBack', 'rightClick',
      'undoLate', 'changeLast', 'missedMoves', 'hiddenBoard', 'camerasChange', 'tallPicture', 'addingWaits', 'cameraWaits', 'frozenVideo', 'fastVideo', 'slowVideo', 'slowBrowser', 'backButton', 'doubts', 'sounds', 'notes', 'sharePosition', 'pasteGames', 'printed', 'cameraMoved', 'resumedBoard'].map(name => [name]),
    ...[[320, '100%'], [320, '200%'], [390, '200%']].map(size => ['narrow', size]),
    ...sizes.map(([width, height]) => ['layout', { width, height }]),
    ...[[390, 844], [820, 1180], [1024, 768], [1440, 900], [1920, 1080]].map(([width, height]) => ['resizing', { width, height }]),
  ].filter(([name]) => !process.env.ONLY || process.env.ONLY.split(',').includes(name))
  const all = { wholeGame, fingerMove, cornersFromUrl, touchDrag, fitCorners, badFiles, busyCamera, doubleClick, keyboardFocus, earlierGames, boardAndKeys, lookBack, rightClick,
    undoLate, changeLast, missedMoves, hiddenBoard, camerasChange, tallPicture, addingWaits, cameraWaits, frozenVideo, fastVideo, slowVideo, slowBrowser, backButton, doubts, sounds, notes, sharePosition, pasteGames, printed, cameraMoved, resumedBoard, narrow, layout, resizing }
  // A few pages at once: with all of them the computer gets hot, and the videos stutter.
  await Promise.all(Array.from({ length: 8 }, async () => {
    for (let scene; (scene = scenes.shift());) {
      const [name, ...values] = scene, wrong = await all[name](...values)
      if (name === 'layout') assert.deepEqual(wrong, [])
    }
  }))
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
  await server.close()
}
console.log('App OK. Screenshots in', out)
