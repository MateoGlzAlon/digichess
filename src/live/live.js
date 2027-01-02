import { EVERY, onWake, waitAfter } from './common.js'
import { connect as connectTo } from './peer.js'
import { readBoard } from './table.js'

const TOGETHER = 100 // ms, changes this close go in one message
const OPENING = 20_000 // ms until a link that does not open is given up
const ANSWER = 10_000 // ms

// A link to a room that opens again by itself. onLost: 'offline', 'missing' or 'blocked', see connect.
function keepLink(room, connect, { onOpen, onMessage, onLost }) {
  let link = null, open = false, fails = 0, next, beat, silence

  function drop() {
    clearTimeout(next)
    clearInterval(beat)
    clearTimeout(silence)
    const old = link
    link = null
    open = false
    old?.close()
  }

  function lost(why = 'offline') {
    drop()
    next = setTimeout(start, waitAfter(++fails))
    onLost(why)
  }

  function ping() {
    link.send({ type: 'ping' })
    clearTimeout(silence)
    silence = setTimeout(lost, ANSWER)
  }

  function start() {
    drop()
    const mine = link = connect(room, {
      open() {
        if (mine !== link) return
        clearTimeout(silence)
        open = true
        fails = 0
        beat = setInterval(ping, EVERY)
        onOpen()
      },
      message(message) {
        if (mine !== link) return
        clearTimeout(silence)
        onMessage(message)
      },
      close(why) { if (mine === link) lost(why) },
    })
    silence = setTimeout(lost, OPENING)
  }

  const unwake = onWake(() => {
    if (open) ping()
    else if (!link) { fails = 0; start() }
  })
  start()
  return {
    get open() { return open },
    send: message => link?.send(message),
    end() { unwake(); drop() },
  }
}

// All that leaves this device.
const publicPart = ({ game, white, black, result, date, moves, status }) => ({
  game: (game ?? '').slice(0, 80), white: (white ?? '').slice(0, 80), black: (black ?? '').slice(0, 80), result, date, status: status ?? '',
  moves: moves.map(({ gap, fen, san }) => gap ? { gap: true, fen } : { san }),
})

// Takes a board out of its room, when there is no link to it. Without a connection the room forgets it anyway, later.
export function takeOut({ room, id, key }, connect = connectTo) {
  const end = () => { clearTimeout(timer); link.close() }
  const link = connect(room, { open() { link.send({ type: 'remove', id, key }); end() }, message() {}, close() { clearTimeout(timer) } })
  const timer = setTimeout(end, OPENING)
}

// Keeps a board up to date in a room. onState: 'live', 'offline', 'missing' or 'blocked' (it keeps trying), 'closed' (the room takes no new boards now),
// 'finished' (the creator of the room ended this game), or 'refused' (full, not its key, or a wrong board).
export function publish({ room, id, key, onState = () => {}, connect = connectTo }) {
  let board = null, text = null, sent = null, state = null, over = false, timer = null

  function tell(next) {
    if (next !== state && !over) onState(state = next)
  }

  function send() {
    clearTimeout(timer)
    timer = null
    if (over || !link.open) return
    if (!board) return link.send({ type: 'ask', id, key })
    sent = text
    link.send({ type: 'put', key, board })
  }

  const link = keepLink(room, connect, {
    onOpen: send,
    onLost: tell,
    onMessage({ type, answer }) {
      if (type === 'again') return send()
      if (type !== 'answer') return
      tell(answer === 'ok' ? board && 'live' : ['closed', 'finished'].includes(answer) ? answer : 'refused')
      if (answer === 'refused') { over = true; link.end() }
      else if (answer === 'full') timer ??= setTimeout(send, EVERY) // there can be a place later
    },
  })

  function finish() {
    if (over) return false
    over = true
    clearTimeout(timer)
    return true
  }

  return {
    update(next) {
      board = { id, ...publicPart(next) }
      text = JSON.stringify(board)
      if (!over && text !== sent) timer ??= setTimeout(send, TOGETHER)
    },
    stop() {
      if (!finish()) return
      const { open } = link
      if (open) link.send({ type: 'remove', id, key })
      link.end()
      if (!open) takeOut({ room, id, key }, connect) // it can be there since before this page was loaded
    },
    // Stops too, but the room keeps the board as it is.
    leave() { if (finish()) link.end() },
  }
}

// Follows all the boards of a room, in the order they came. onState: 'live', 'offline', 'missing' or 'blocked' (it keeps trying). Returns a function that stops it.
export function watch({ room, onBoards, onState = () => {}, connect = connectTo }) {
  const seats = new Set() // every id seen: a board that comes back keeps its place
  let boards = new Map(), state = null

  function tell(next) {
    if (next !== state) onState(state = next)
  }

  // The browser that has the room is another device: what it sends is not to be trusted.
  function add(sent) {
    const board = readBoard(sent)
    if (board) boards.set(board.id, { ...board, online: sent.online === true, final: sent.final === true })
  }

  const link = keepLink(room, connect, {
    onOpen: () => link.send({ type: 'watch' }),
    onLost: tell,
    onMessage(message) {
      if (message.type === 'boards') { boards = new Map(); message.boards.forEach(add) }
      else if (message.type === 'board') add(message.board)
      else if (message.type === 'left') boards.delete(message.id)
      else return
      tell('live')
      for (const id of boards.keys()) seats.add(id)
      onBoards([...seats].filter(id => boards.has(id)).map(id => boards.get(id)))
    },
  })
  return link.end
}
