// Two people film a board, others follow them: npm run test:live [screenshot folder]
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { createServer } from 'vite'
import { signalling } from './signalling.js'

const out = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'board2pgn-live-'))
const clip = join(out, 'clip.webm')
execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=black:s=640x480:r=10:d=6', '-c:v', 'libvpx', '-b:v', '200k', clip])
const CORNERS = '?corners=120,60,520,60,600,440,40,440'

const server = await createServer({ mode: 'fake', logLevel: 'error', server: { port: 0, hmr: false, ws: false } }).then(s => s.listen())
const url = server.resolvedUrls.local[0], service = signalling()
const browser = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] })
const errors = []

async function open(path = '', size = { width: 1280, height: 800 }, script) {
  const context = await browser.newContext({ viewport: size, permissions: ['camera', 'clipboard-read', 'clipboard-write'], hasTouch: size.width < 500 })
  await service.route(context)
  return tab(context, path, script)
}
async function tab(context, path = '', script) {
  const page = await context.newPage()
  if (script) await page.addInitScript(script)
  page.setDefaultTimeout(6000)
  page.on('pageerror', e => errors.push(e.message))
  await page.goto(url + path)
  return page
}
const shot = (page, name) => page.screenshot({ path: join(out, name + '.png') })
const waitMoves = (page, list) => page.waitForFunction(list => [...document.querySelectorAll('#moves button')].map(b => b.dataset.san).join() === list, list.join())
const cards = (page, n) => page.waitForFunction(n => document.querySelectorAll('.card').length === n, n)
const noOverflow = async page => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'overflows sideways')
const drag = async (page, from, to) => {
  const middle = async square => {
    const b = await page.locator(`#game [data-square=${square}] > rect`).first().boundingBox()
    return [b.x + b.width / 2, b.y + b.height / 2]
  }
  await page.mouse.move(...await middle(from))
  await page.mouse.down()
  await page.mouse.move(...await middle(to), { steps: 4 })
  await page.mouse.up()
}

try {
  // A first player shares the game that is being filmed
  const first = await open(CORNERS)
  await first.setInputFiles('#video-file', clip)
  await waitMoves(first, ['e4', 'e5', 'Nf3', 'Nc6'])
  await first.click('#open-share')
  await first.locator('#share-live').waitFor()
  await shot(first, 'share-1')
  await first.evaluate(() => {
    window.said = new Set()
    new MutationObserver(() => window.said.add(document.querySelector('#share-state')?.dataset.state)).observe(document.body, { subtree: true, childList: true, attributes: true })
  })
  await first.click('#share-live')
  await first.locator('#share-state[data-state=live]').waitFor()
  assert.equal(await first.evaluate(() => window.said.has('offline')), false, 'no false alarm while the room opens')
  const room = (await first.locator('#room-code strong').textContent()).replace(' ', '')
  assert.match(room, /^[A-HJ-NP-Z2-9]{6}$/)
  await first.locator('#keep-open').waitFor()
  await shot(first, 'share-2-live')
  await first.keyboard.press('Escape')

  // A phone comes late, and sees everything
  const phone = await open(`#room=${room}`, { width: 390, height: 844 })
  await cards(phone, 1)
  await noOverflow(phone)
  await shot(phone, 'room-phone')
  // And one on a network that does not let it connect directly: the result is looked at later
  const blocked = await open(`#room=${room}`, { width: 390, height: 844 }, () => {
    const Real = RTCPeerConnection
    window.RTCPeerConnection = class extends Real { constructor(config) { super({ ...config, iceServers: [], iceTransportPolicy: 'relay' }) } }
  })
  // The page of the players says it before they film
  const filming = await tab(blocked.context(), `#join=${room}`, () => {
    const Real = RTCPeerConnection
    window.RTCPeerConnection = class extends Real { constructor(config) { super({ ...config, iceServers: [], iceTransportPolicy: 'relay' }) } }
  })
  const isBlocked = Promise.all([blocked, filming].map(page => page.getByText('This network blocks the connection').waitFor({ timeout: 25000 })))
  isBlocked.catch(() => {})
  await phone.click('.card')
  await waitMoves(phone, ['e4', 'e5', 'Nf3', 'Nc6'])
  await noOverflow(phone)
  await shot(phone, 'follow-phone')

  // An undone move and another one instead
  await first.click('#undo')
  await waitMoves(phone, ['e4', 'e5', 'Nf3'])
  await drag(first, 'd7', 'd6')
  await waitMoves(phone, ['e4', 'e5', 'Nf3', 'd6'])

  // Looking back does not move when a new one arrives
  await phone.click('#first')
  await phone.click('#next')
  await drag(first, 'd2', 'd4')
  await waitMoves(phone, ['e4', 'e5', 'Nf3', 'd6', 'd4'])
  assert.equal(await phone.locator('#position').textContent(), 'Move 1, White')
  await phone.click('#last')
  assert.equal(await phone.locator('#position').textContent(), 'Latest move')
  await phone.click('#flip')
  await phone.click('#keep')
  await phone.getByText('Saved', { exact: true }).waitFor()

  // Another phone adds its own board to the room, with the camera
  const second = await open(`${CORNERS}#join=${room}`, { width: 390, height: 844 })
  await second.locator('#joined').waitFor()
  await noOverflow(second)
  await shot(second, 'joined-phone')
  await second.fill('#next-white', 'Zoe')
  await second.click('#use-camera')
  await waitMoves(second, ['e4', 'e5'])
  const wall = await open(`#room=${room}`)
  await cards(wall, 2)
  await noOverflow(wall)
  await wall.getByText('Zoe – Black').waitFor()
  await shot(wall, 'room-two-boards')
  await wall.click('#big')
  await wall.locator('#room-head .qr').waitFor()
  assert.equal(await wall.locator('header').isVisible(), false)
  await shot(wall, 'room-wall')
  await wall.click('#big')
  await wall.locator('header').waitFor()

  // Home, and then an earlier game: the room is told, and sees the other game only when asked
  await second.click('#go-home')
  await wall.locator('.card').nth(1).locator('.hint', { hasText: 'Paused' }).waitFor()
  await second.click('#resume-camera')
  await second.locator('[data-screen=calibrate], [data-screen=game]').first().waitFor()
  await second.click('#go-home')
  await second.setInputFiles('#pgn-file', { name: 'old.pgn', mimeType: 'text/plain', buffer: Buffer.from('[White "Ada"]\n\n1. c4 c5 *') })
  await second.getByRole('button', { name: /^Open Ada/ }).click()
  await second.waitForTimeout(400)
  assert.equal(await wall.getByText('Ada – Black').count(), 0)
  await second.click('#open-share')
  await second.locator('#share-live', { hasText: 'Show it in the room' }).click()
  await wall.getByText('Ada – Black').waitFor()
  await second.keyboard.press('Escape')

  // Two games of the same board are two saved games
  const follower = await open(`#room=${room}`)
  const saveSecond = async () => {
    await follower.locator('.card').nth(1).click()
    await follower.click('#keep')
    await follower.getByText('Saved', { exact: true }).waitFor()
    await follower.click('#all-boards')
  }
  await cards(follower, 2)
  await saveSecond()
  await second.click('#go-home')
  await second.setInputFiles('#pgn-file', { name: 'other.pgn', mimeType: 'text/plain', buffer: Buffer.from('[White "Bea"]\n\n1. b3 b6 *') })
  await second.getByRole('button', { name: /^Open Bea/ }).click()
  await second.click('#open-share')
  await second.click('#share-live')
  await second.keyboard.press('Escape')
  await follower.getByText('Bea – Black').waitFor()
  await saveSecond()
  assert.deepEqual(await follower.evaluate(() => JSON.parse(localStorage['board2pgn-games']).map(g => g.white)), ['Bea', 'Ada'])

  await isBlocked
  await noOverflow(blocked)
  await shot(blocked, 'room-blocked')
  await noOverflow(filming)
  await shot(filming, 'joined-blocked')
  await blocked.close()

  // Without the service of PeerJS nobody new can join, but the others go on
  service.stop()
  await first.click('#undo')
  await phone.waitForFunction(() => document.querySelectorAll('#moves button').length === 4)
  await drag(first, 'd2', 'd4')
  await waitMoves(phone, ['e4', 'e5', 'Nf3', 'd6', 'd4'])
  await first.click('#open-share')
  await first.locator('#share-state[data-state=offline]').waitFor()
  service.start()
  await first.locator('#share-state[data-state=live]').waitFor()
  await first.keyboard.press('Escape')

  // Sharing stops
  await first.click('#open-share')
  await first.click('#stop-sharing')
  await cards(wall, 1)
  await first.keyboard.press('Escape')

  // The page that has the room is closed: another tab of the same browser that shows it takes its place
  const beside = await tab(first.context(), `#room=${room}`)
  await cards(beside, 1)
  await first.close()
  await beside.waitForFunction(async () => (await navigator.locks.query()).held.length === 1)
  await beside.locator('#room-head [role=status]', { hasText: '1 board' }).waitFor({ timeout: 15000 })
  await beside.locator('.card[data-online=true]').waitFor({ timeout: 15000 })
  await beside.close()
  await wall.getByText('This room is not open now').waitFor({ timeout: 15000 })
  assert.equal(await wall.locator('.card[data-online=true]').count(), 0)
  await shot(wall, 'room-closed')

  // An empty room shows its code
  const empty = await open()
  await empty.click('#new-room')
  await empty.locator('#empty-room').waitFor()
  await noOverflow(empty)
  await shot(empty, 'room-empty')

  // Others join it with its code from the first screen, to watch and with their camera
  const code = await empty.evaluate(() => location.hash.slice(6))
  const viewer = await open()
  await viewer.click('#join-viewer')
  await viewer.fill('#room-text', '12')
  await viewer.click('#enter-room')
  await viewer.locator('#room-wrong').waitFor()
  await viewer.fill('#room-text', code.toLowerCase())
  await viewer.press('#room-text', 'Enter')
  await viewer.locator('#empty-room').waitFor()
  const camera = await open()
  await camera.click('#join-camera')
  await camera.fill('#room-text', code)
  await camera.fill('#next-white', 'Kim')
  await camera.click('#enter-room')
  await camera.click('#place-corners')
  await camera.click('#start')
  await waitMoves(camera, ['e4', 'e5'])
  await viewer.getByText('Kim – Black').waitFor()

  // The room goes on while its page shows something else, and comes back after it is loaded again
  await empty.locator('.card').waitFor()
  await empty.click('#go-home')
  await empty.locator('#new-room').waitFor()
  await drag(camera, 'g1', 'f3')
  await viewer.click('.card')
  await waitMoves(viewer, ['e4', 'e5', 'Nf3'])
  await empty.reload()
  await viewer.waitForTimeout(300)
  await empty.click('#new-room')
  assert.equal(await empty.evaluate(() => location.hash.slice(6)), code)
  await cards(empty, 1)
  await viewer.click('#all-boards')
  await viewer.locator('.card[data-online=true]').waitFor({ timeout: 15000 })

  // The page that has the room adds its own board
  await empty.click('#add-board')
  await empty.setInputFiles('#pgn-file', { name: 'own.pgn', mimeType: 'text/plain', buffer: Buffer.from('[White "Eva"]\n\n1. a3 a6 *') })
  await empty.getByRole('button', { name: /^Open Eva/ }).click()
  await empty.click('#open-share')
  await empty.click('#share-live')
  await viewer.getByText('Eva – Black').waitFor()
  await empty.click('#stop-sharing')
  await cards(viewer, 1)

  // Twelve players at once: all their boards are seen without scrolling, and the code takes a phone to film
  const many = await open('', { width: 1280, height: 720 })
  await many.click('#new-room')
  await many.click('#copy-room')
  const invited = await many.evaluate(() => navigator.clipboard.readText())
  const group = await open()
  await group.evaluate(async room => {
    const { publish } = await import('/src/live/live.js'), { newKey } = await import('/src/live/common.js')
    for (let i = 1; i <= 12; i++) publish({ room, id: newKey(12), key: newKey(32) }).update({ game: 'a', white: '', black: `Player ${i}`, result: '*', date: '', status: 'playing', moves: [{ san: 'e4' }] })
  }, /#join=(.+)/.exec(invited)[1])
  await cards(many, 12)
  await many.waitForFunction(() => [...document.querySelectorAll('.card')].every(c => c.getBoundingClientRect().bottom <= innerHeight) && document.documentElement.scrollHeight <= innerHeight)
  await noOverflow(many)
  await shot(many, 'room-twelve')
  // Somebody who watches chooses two of them, and they are still the ones after the page is loaded again
  const fan = await open(`#room=${/#join=(.+)/.exec(invited)[1]}`, { width: 360, height: 740 })
  await cards(fan, 12)
  for (const width of [320, 360, 390]) {
    await fan.setViewportSize({ width, height: 740 })
    assert.ok(await fan.evaluate(() => document.querySelector('#choose-boards').getBoundingClientRect().top < document.querySelector('#room-head [role=status]').getBoundingClientRect().bottom), `the button is beside the room at ${width}`)
    await noOverflow(fan)
  }
  await shot(fan, 'room-twelve-phone')
  await fan.click('#choose-boards')
  for (const name of ['White – Player 3', 'White – Player 7']) await fan.getByLabel(name, { exact: true }).check()
  await noOverflow(fan)
  await shot(fan, 'choose-phone')
  await fan.click('#choose-done')
  await cards(fan, 2)
  await fan.getByText('2 of 12 boards').waitFor()
  await shot(fan, 'chosen-phone')
  await fan.reload()
  await cards(fan, 2)
  await fan.click('#choose-boards')
  await fan.click('#choose-all')
  await fan.click('#choose-done')
  await cards(fan, 12)
  await fan.context().close()
  await many.click('#choose-boards')
  for (const n of [1, 2, 5]) await many.getByLabel(`White – Player ${n}`, { exact: true }).check()
  await shot(many, 'choose-laptop')
  await many.keyboard.press('Escape')
  await cards(many, 3)
  await shot(many, 'chosen-laptop')
  await many.click('#choose-boards')
  await many.click('#choose-all')
  await many.click('#choose-done')
  await cards(many, 12)
  await many.waitForFunction(() => document.documentElement.scrollHeight <= innerHeight)
  await shot(many, 'creator-laptop')

  // The creator lets nobody else in: a phone that scans the code is told, also when that changes
  const code12 = /#join=(.+)/.exec(invited)[1], late = await open(`#join=${code12}`, { width: 390, height: 844 })
  await late.locator('#use-camera:enabled').waitFor()
  await many.getByRole('switch', { name: 'New boards' }).uncheck()
  await late.getByText('This room takes no new boards now').waitFor()
  assert.ok(await late.locator('#use-camera').isDisabled())
  assert.equal(await many.locator('#add-board').count(), 0)
  await noOverflow(late)
  await shot(late, 'joined-closed')

  // Only the creator finishes games: they become small for everybody, with their result
  const fans = await open(`#room=${code12}`, { width: 390, height: 844 })
  await cards(fans, 12)
  assert.equal(await fans.locator('.finish, [role=switch]').count(), 0)
  const finish = async (n, result) => {
    await many.getByRole('button', { name: `Finish White – Player ${n}`, exact: true }).click()
    await many.click(`[data-result="${result}"]`)
  }
  const fits = () => many.waitForFunction(() => document.querySelector('#boards[data-fit]') && document.documentElement.scrollHeight <= innerHeight)
  await finish(3, '0-1')
  await fits()
  await shot(many, 'finished-one')
  await many.getByRole('button', { name: 'Follow White – Player 8', exact: true }).click()
  await many.click('#finish-one')
  await many.waitForTimeout(300) // the window appears little by little
  await shot(many, 'finish-laptop')
  await many.click('[data-result="1/2-1/2"]')
  for (const n of [1, 2, 5, 9]) { await finish(n, '1-0'); await fits() }
  await cards(many, 6)
  await cards(fans, 6)
  await fans.getByRole('button', { name: 'White – Player 3, Black wins' }).click()
  await fans.getByText('Black wins').waitFor()
  assert.equal(await fans.locator('#bring-back').count(), 0)
  await fans.click('#all-boards')
  await noOverflow(fans)
  await fans.screenshot({ path: join(out, 'finished-phone.png'), fullPage: true })
  await many.waitForFunction(() => document.documentElement.scrollHeight <= innerHeight)
  await noOverflow(many)
  await shot(many, 'finished-laptop')
  await many.setViewportSize({ width: 360, height: 740 })
  await noOverflow(many)
  await shot(many, 'creator-phone')
  await many.setViewportSize({ width: 1280, height: 720 })

  // Both are still there after the page of the room is loaded again, also if another tab was opened before, and a game can come back
  await many.evaluate(() => { const { room, token, shared } = JSON.parse(localStorage['board2pgn-host']); sessionStorage['board2pgn-host'] = JSON.stringify({ room, token, shared }) })
  await many.reload()
  await many.locator('#finished li').nth(5).waitFor()
  assert.equal(await many.getByRole('switch').isChecked(), false)
  await many.getByRole('button', { name: 'White – Player 3, Black wins' }).click()
  await many.click('#bring-back')
  await many.waitForFunction(() => document.querySelectorAll('#finished li').length === 5)
  await many.getByRole('switch').check()
  await late.locator('#use-camera:enabled').waitFor({ timeout: 15000 })
  for (const page of [many, group, late, fans]) await page.context().close()

  // Stop sharing ends a room that was opened to share a game, also if another tab of the same browser shows it
  const alone = await open()
  await alone.setInputFiles('#pgn-file', { name: 'one.pgn', mimeType: 'text/plain', buffer: Buffer.from('[White "Lia"]\n\n1. e4 *') })
  await alone.getByRole('button', { name: /^Open Lia/ }).click()
  await alone.click('#open-share')
  await alone.click('#share-live')
  await alone.locator('#share-state[data-state=live]').waitFor()
  const same = await tab(alone.context(), (await alone.locator('#open-room').getAttribute('href')))
  await cards(same, 1)
  await alone.click('#stop-sharing')
  await same.getByText('This room is not open now').waitFor({ timeout: 15000 })
  assert.equal((await same.evaluate(() => navigator.locks.query())).held.length, 0)

  // A wrong link says so
  const wrong = await open('#game=AAAA')
  await wrong.getByText('This link does not work').waitFor()

  // A copy of the game opens without a room
  await camera.click('#open-share')
  const sent = await camera.locator('#moves button').evaluateAll(all => all.map(b => b.dataset.san))
  await camera.click('#copy-game')
  const link = await camera.evaluate(() => navigator.clipboard.readText())
  const copy = await open(link.slice(link.indexOf('#')))
  await waitMoves(copy, sent)
  await shot(copy, 'copy')

  assert.deepEqual(errors, [])
  console.log(`Live OK. Screenshots in ${out}`)
} finally {
  await browser.close()
  await server.close()
}
