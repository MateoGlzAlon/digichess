import test, { mock } from 'node:test'
import assert from 'node:assert/strict'
import { cleanRoom, newKey, newRoom } from '../src/live/common.js'
import { publish, takeOut, watch } from '../src/live/live.js'
import { createTable } from '../src/live/table.js'

const ROOM = 'ABC234', A = 'boardaaa', B = 'boardbbb', KEY = 'k'.repeat(16), OTHER = 'o'.repeat(16)
const board = (sans = ['e4'], more) => ({ game: 'g1', white: 'Ann', black: 'Bob', result: '*', date: '2026-12-30', status: 'playing', moves: sans.map(san => ({ san })), ...more })

test('room codes and keys', () => {
  for (let i = 0; i < 50; i++) { const code = newRoom(); assert.equal(cleanRoom(code), code) }
  assert.equal(cleanRoom(' abc-2 34\n'), 'ABC234')
  assert.equal(cleanRoom('abc–234'), 'ABC234')
  for (const text of ['', null, 'ABC23', 'ABC2345', 'ABC10O', 'ABC/34']) assert.equal(cleanRoom(text), null)
  assert.match(newKey(32), /^[a-z2-7]{32}$/)
})

// ---- the table of a room

function open(table, local) {
  const got = [], link = { local, closed: false, send: m => got.push(structuredClone(m)), close() { this.closed = true } }
  const seat = table.accept(link)
  return seat && {
    got, link, gone: seat.gone, say: seat.message,
    put(id, sent = board(), key = KEY) { seat.message({ type: 'put', key, board: { id, ...sent } }); return got.pop().answer },
  }
}
function follow(table) {
  const viewer = open(table)
  viewer.say({ type: 'watch' })
  return viewer
}

test('a late viewer gets every board, then the changes, also in old moves', () => {
  const table = createTable(), one = open(table), two = open(table)
  assert.equal(one.put(A, board(['e4', 'e5'], { corners: [1], moves: [{ san: 'e4', from: 'e2', t: 0 }, { gap: true, fen: 'x', t: 1 }], version: 3 })), 'ok')
  assert.equal(two.put(B), 'ok')
  const { got } = follow(table)
  assert.deepEqual(got[0], { type: 'boards', boards: [{ ...board(), id: A, online: true, moves: [{ san: 'e4' }, { gap: true, fen: 'x' }] }, { ...board(), id: B, online: true }] }) // no unknown fields
  one.put(A, board(['d4', 'd5']))
  two.put(B, board(['c4']))
  assert.deepEqual(got.slice(1).map(m => [m.type, m.board.id, m.board.moves[0].san]), [['board', A, 'd4'], ['board', B, 'c4']])
  assert.deepEqual(one.got, [], 'who only films is told nothing')
})

test('a board belongs to the first key', () => {
  const table = createTable(), mine = open(table), { got } = follow(table)
  mine.put(A)
  assert.equal(mine.put(A, board(['d4']), OTHER), 'refused')
  for (const key of ['short', null, 7, 'K'.repeat(16)]) assert.equal(mine.put(B, board(), key), 'wrong')
  for (const key of [OTHER, undefined]) mine.say({ type: 'remove', id: A, key })
  assert.equal(table.size, 1)
  mine.say({ type: 'remove', id: A, key: KEY })
  assert.deepEqual(got.at(-1), { type: 'left', id: A })
  mine.say({ type: 'remove', id: A, key: KEY })
  assert.equal(mine.put(A, board(), OTHER), 'ok', 'free again')
})

test('wrong shapes are refused', () => {
  const mine = open(createTable())
  const wrong = [
    board([], { white: 'x'.repeat(81) }), board([], { white: { a: 1 } }), board([], { result: '2-0' }), board([], { game: 7 }), board([], { date: '"]\n[A "b' }), board([], { date: 'yesterday' }), board([], { moves: {} }),
    board([], { moves: [null] }), board([], { moves: [{ san: 'x'.repeat(11) }] }), board([], { moves: [{}] }), board([], { moves: [{ gap: true }] }), board(Array(1001).fill('e4')),
  ]
  for (const sent of wrong) assert.equal(mine.put(A, sent), 'wrong', JSON.stringify(sent).slice(0, 80))
  for (const id of ['short', 'UPPERCASE', 7]) assert.equal(mine.put(id), 'wrong')
  for (const sent of [null, 'x', undefined]) { mine.say({ type: 'put', key: KEY, board: sent }); assert.equal(mine.got.pop().answer, 'wrong') }
  for (const message of [{}, { type: 'other' }, [], { type: 'remove' }]) mine.say(message)
  assert.equal(mine.put(A, board(Array(1000).fill('e4'))), 'ok')
})

test('boards and links have a limit', () => {
  const table = createTable({ boards: 2, links: 2 }), one = open(table), two = open(table)
  assert.equal(open(table), null)
  assert.deepEqual([one.put(A), one.put(B), one.put('boardccc'), one.put(A, board(['d4']))], ['ok', 'ok', 'full', 'ok'])
  two.gone()
  assert.ok(open(table))
})

test('a closed room takes no new boards, and tells who waits when it opens', () => {
  let kept
  const table = createTable({ onChange: rules => { kept = rules } }), one = open(table), two = open(table)
  const ask = (seat, id) => { seat.say({ type: 'ask', id, key: KEY }); return seat.got.pop().answer }
  one.put(A)
  table.setClosed(true)
  assert.deepEqual([one.got.pop(), two.got.pop()], [{ type: 'again' }, { type: 'again' }])
  assert.deepEqual([ask(one, A), ask(two, B), one.put(A, board(['d4'])), two.put(B)], ['ok', 'closed', 'ok', 'closed'])
  const back = createTable(kept) // the page of the room was loaded again
  assert.equal(open(back).put(B), 'closed')
  table.setClosed(false)
  assert.equal(two.got.pop().type, 'again')
  assert.equal(two.put(B), 'ok')
})

test('a finished game keeps its result whatever its phone does, until it is brought back', () => {
  let now = 0, kept
  const table = createTable({ now: () => now, onChange: rules => { kept = rules } }), mine = open(table), { got } = follow(table)
  mine.put(A)
  table.finish(A, '2-0')
  assert.equal(got.length, 2, 'not a result')
  table.finish(A, '1-0')
  const finished = { ...board(), id: A, online: true, result: '1-0', status: 'finished', final: true }
  assert.deepEqual(got.at(-1).board, finished)
  assert.equal(mine.got.pop().type, 'again')
  assert.equal(mine.put(A, board(['d4'])), 'finished')
  mine.say({ type: 'remove', id: A, key: KEY })
  mine.gone()
  now = 3 * 3600_000
  table.sweep()
  assert.equal(table.size, 1)
  const back = createTable({ ...kept, now: () => now }), again = open(back), late = follow(back)
  assert.deepEqual(late.got[0].boards, [{ ...finished, online: false }], 'also after the page of the room is loaded again')
  assert.equal(open(back).put(A, board(), OTHER), 'refused')
  assert.equal(again.put(A, board(['d4'])), 'finished')
  back.finish(A, null)
  assert.equal(again.got.pop().type, 'again')
  assert.equal(again.put(A, board(['d4'])), 'ok')
  assert.deepEqual([late.got.at(-1).board.result, late.got.at(-1).board.final], ['*', undefined])
})

test('a board without its link is offline, comes back and is removed after two hours', () => {
  let now = 0
  const table = createTable({ now: () => now }), lost = open(table), home = open(table, true), { got, say } = follow(table)
  lost.put(A)
  home.put(B)
  now = 49_000
  say({ type: 'ping' })
  assert.deepEqual(got.at(-1), { type: 'pong' })
  table.sweep()
  assert.equal(lost.link.closed, false)
  now = 51_000
  table.sweep()
  assert.equal(lost.link.closed, true)
  assert.equal(home.link.closed, false, 'the own board of the page that has the room')
  assert.deepEqual([got.at(-1).board.id, got.at(-1).board.online], [A, false])
  const back = open(table)
  assert.equal(back.put(A), 'ok')
  lost.gone() // late
  assert.equal(got.at(-1).board.online, true)
  back.gone()
  assert.equal(got.at(-1).board.online, false)
  now += 2 * 3600_000
  say({ type: 'ping' })
  table.sweep()
  assert.deepEqual(got.at(-1), { type: 'left', id: A })
  assert.equal(table.size, 1)
  table.close()
  assert.equal(home.link.closed, true)
})

// ---- the links to a room, with fake timers

function fakeRoom(t) {
  mock.timers.enable({ apis: ['setTimeout', 'setInterval'] })
  t.after(() => mock.timers.reset())
  const links = [], states = []
  const connect = (room, on) => {
    const link = { room, sent: [], closed: false, ...on, send: m => link.sent.push(structuredClone(m)) }
    const handle = { send: link.send, close() { link.closed = true } }
    links.push(link)
    return handle
  }
  return { links, states, last: () => links.at(-1), onState: s => states.push(s), connect, tick: ms => mock.timers.tick(ms), puts: link => link.sent.filter(m => m.type === 'put') }
}
const answer = (link, answer) => link.message({ type: 'answer', answer })

test('the publisher sends only the last state and nothing private', t => {
  const { links, states, connect, onState, tick, puts } = fakeRoom(t)
  const mine = publish({ room: ROOM, id: A, key: KEY, connect, onState })
  mine.update(board(['e4']))
  mine.update({ ...board(['e4', 'e5']), corners: [1], size: 2, moves: [{ san: 'd4', from: 'd2', to: 'd4', t: 5, note: 'secret' }] })
  tick(100)
  assert.equal(puts(links[0]).length, 0)
  links[0].open()
  assert.deepEqual(links[0].sent, [{ type: 'put', key: KEY, board: { id: A, ...board([], { moves: [{ san: 'd4' }] }) } }])
  answer(links[0], 'ok')
  for (const san of ['a3', 'b3', 'c3']) mine.update(board([san]))
  tick(100)
  assert.deepEqual(puts(links[0]).map(m => m.board.moves[0].san), ['d4', 'c3'])
  mine.update(board(['c3']))
  tick(1000)
  assert.equal(puts(links[0]).length, 2, 'the same again says nothing')
  mine.stop()
  mine.stop()
  assert.deepEqual(links[0].sent.at(-1), { type: 'remove', id: A, key: KEY })
  assert.ok(links[0].closed)
  tick(60_000)
  assert.equal(links.length, 1)
  assert.deepEqual(states, ['live'])
})

test('a phone knows before it films that the room is closed, and shows its board when it opens', t => {
  const { links, states, connect, onState, tick, puts } = fakeRoom(t), [ask] = [{ type: 'ask', id: A, key: KEY }]
  const mine = publish({ room: ROOM, id: A, key: KEY, connect, onState }), [link] = links
  link.open()
  assert.deepEqual(link.sent, [ask])
  answer(link, 'closed')
  link.message({ type: 'again' })
  assert.deepEqual(link.sent, [ask, ask])
  answer(link, 'ok')
  mine.update(board())
  tick(100)
  answer(link, 'closed')
  link.message({ type: 'again' })
  assert.equal(puts(link).length, 2)
  answer(link, 'ok')
  answer(link, 'finished')
  assert.deepEqual(states, ['closed', null, 'closed', 'live', 'finished'])
  mine.leave()
})

test('leaving keeps the board in the room, and stopping without a link still takes it out', t => {
  const { links, connect, tick } = fakeRoom(t)
  const mine = publish({ room: ROOM, id: A, key: KEY, connect })
  mine.update(board())
  links[0].open()
  mine.leave()
  mine.stop()
  assert.deepEqual(links[0].sent.map(m => m.type), ['put'])
  publish({ room: ROOM, id: B, key: KEY, connect }).stop()
  assert.equal(links.length, 3)
  links[2].open()
  assert.deepEqual(links[2].sent, [{ type: 'remove', id: B, key: KEY }])
  assert.ok(links[1].closed && links[2].closed)
  takeOut({ room: ROOM, id: A, key: KEY }, connect) // nobody has the room
  tick(20_000)
  assert.ok(links[3].closed)
})

test('a lost link opens again, later after each failure, and brings the board back', t => {
  const { links, states, last, connect, onState, tick, puts } = fakeRoom(t)
  const mine = publish({ room: ROOM, id: A, key: KEY, connect, onState })
  mine.update(board())
  for (const wait of [1000, 2000, 4000, 8000, 16_000, 20_000, 20_000]) {
    last().close('missing')
    const { length } = links
    tick(wait - 1)
    assert.equal(links.length, length)
    tick(1)
    assert.equal(links.length, length + 1)
  }
  tick(20_000) // one that never opens
  assert.ok(last().closed)
  tick(20_000)
  last().open()
  answer(last(), 'ok')
  const old = last()
  tick(20_000)
  assert.deepEqual(old.sent.at(-1), { type: 'ping' })
  old.message({ type: 'pong' })
  tick(20_000)
  tick(10_000) // no answer
  assert.ok(old.closed)
  tick(1000)
  assert.notEqual(last(), old)
  old.close('offline') // late
  last().open()
  assert.equal(puts(last()).length, 1)
  answer(last(), 'ok')
  assert.deepEqual(states, ['missing', 'offline', 'live', 'offline', 'live'])
  mine.leave()
})

test('many messages do not stop the signs of life', t => {
  const { links, connect, tick } = fakeRoom(t)
  const end = watch({ room: ROOM, connect, onBoards() {} })
  links[0].open()
  for (let i = 0; i < 12; i++) { tick(5000); links[0].message({ type: 'left', id: A }) }
  assert.equal(links[0].sent.filter(m => m.type === 'ping').length, 3)
  end()
})

test('a full room is asked again later, a wrong board waits for another, and another key ends it', t => {
  const { links, states, connect, onState, tick, puts } = fakeRoom(t)
  const mine = publish({ room: ROOM, id: A, key: KEY, connect, onState }), [link] = links
  const alive = ms => { for (let i = 0; i < ms; i += 20_000) { tick(20_000); link.message({ type: 'pong' }) } }
  mine.update(board())
  link.open()
  tick(100)
  answer(link, 'full')
  const before = puts(link).length
  alive(20_000)
  assert.equal(puts(link).length, before + 1)
  answer(link, 'wrong')
  alive(60_000)
  assert.equal(puts(link).length, before + 1)
  mine.update(board(['d4']))
  tick(100)
  answer(link, 'ok')
  mine.update(board(['c4']))
  tick(100)
  answer(link, 'refused')
  assert.ok(link.closed)
  mine.update(board(['a4']))
  tick(60_000)
  mine.stop()
  assert.equal(links.length, 1)
  assert.deepEqual(states, ['refused', 'live', 'refused'])
})

test('a page that is visible again asks at once', t => {
  globalThis.document = Object.assign(new EventTarget(), { visibilityState: 'visible' })
  t.after(() => { delete globalThis.document })
  const { links, connect, tick } = fakeRoom(t), wake = () => document.dispatchEvent(new Event('visibilitychange'))
  const mine = publish({ room: ROOM, id: A, key: KEY, connect })
  wake() // it is opening already
  assert.equal(links.length, 1)
  links[0].close('offline')
  document.visibilityState = 'hidden'
  wake()
  assert.equal(links.length, 1)
  document.visibilityState = 'visible'
  wake()
  assert.equal(links.length, 2)
  links[1].open()
  wake()
  assert.deepEqual(links[1].sent.at(-1), { type: 'ping' })
  mine.leave()
  wake()
  tick(60_000)
  assert.equal(links.length, 2)
})

test('the viewer keeps the boards in order, and shows nothing with a wrong shape', t => {
  const { links, states, last, connect, onState, tick } = fakeRoom(t)
  const seen = [], C = 'boardccc', of = (id, san) => ({ id, ...board([san ?? 'e4']), online: true })
  const end = watch({ room: ROOM, connect, onState, onBoards: all => seen.push(all.map(b => b.id.at(-1) + b.moves[0].san).join()) })
  links[0].open()
  assert.deepEqual(links[0].sent, [{ type: 'watch' }])
  links[0].message({ type: 'boards', boards: [of(A), { ...of(C), white: { evil: 1 } }, null, of(B)] })
  links[0].message({ type: 'board', board: of(C) })
  links[0].message({ type: 'board', board: of(A, 'd4') })
  links[0].message({ type: 'left', id: B })
  links[0].close('offline')
  tick(1000)
  last().open()
  last().message({ type: 'boards', boards: [of(C), of(B), of(A)] }) // another order after the room was opened again
  end()
  assert.ok(last().closed)
  tick(60_000)
  assert.equal(links.length, 2)
  assert.deepEqual(seen, ['ae4,be4', 'ae4,be4,ce4', 'ad4,be4,ce4', 'ad4,ce4', 'ae4,be4,ce4'])
  assert.deepEqual(states, ['live', 'offline', 'live'])
})
