import { newKey, newRoom, onWake, waitAfter } from './common.js'
import { createTable } from './table.js'

// The browser that opens a room is its server: the others connect to it directly, with WebRTC.
// PeerJS only helps them to find each other. It is loaded when somebody uses a room.
const nameOf = room => `board2pgn-1-${room}` // the number changes when the messages do
const KEY = 'board2pgn-host'
const MOST = 64 * 1024 // characters of a message to the room
const DIRECT = 12_000 // ms to connect once both are found. Some networks never let them

let own = null // the room of this browser: { room, token, shared, table, ready, reachable, free, retry }. Without a table, another tab has it
const listeners = new Set()
const tell = () => listeners.forEach(run => run())

export function onRoomChange(run) {
  listeners.add(run)
  return () => listeners.delete(run)
}

export const isHost = room => !!own?.table && own.room === room
// Whether others can join now, or null while it is not known yet. Only the browser that has the room knows it.
export const isReachable = room => !isHost(room) || own.reachable

// What only the creator of a room can do: see createTable.
export const isClosed = room => isHost(room) && own.table.closed
export function setClosed(closed) { own.table.setClosed(closed); tell() }
export const finishBoard = (id, result) => own.table.finish(id, result)

function keep(record) {
  try {
    const text = record && JSON.stringify(record)
    if (text) sessionStorage.setItem(KEY, text); else sessionStorage.removeItem(KEY)
    if (text) localStorage.setItem(KEY, text); else localStorage.removeItem(KEY)
  } catch { /* the room lasts until the page is closed */ }
}

const kept = storage => { try { return JSON.parse(globalThis[storage].getItem(KEY)) } catch { return null } }

// A page that is closed tells the others at once. Without this they wait for the next sign of life.
const peers = new Set()
globalThis.addEventListener?.('pagehide', () => { for (const peer of peers) peer.destroy() })
function track(peer) {
  peers.add(peer)
  peer.on('close', () => peers.delete(peer))
  return peer
}

const parse = text => { try { return text.length <= MOST ? JSON.parse(text) : null } catch { return null } }

async function findable(mine) {
  let peer = null, fails = 0, timer
  const again = () => {
    mine.reachable = false
    tell()
    clearTimeout(timer)
    timer = setTimeout(open, waitAfter(++fails))
  }
  async function open() {
    clearTimeout(timer)
    if (own !== mine) return
    if (peer && !peer.destroyed) return peer.reconnect() // the links that are open stay
    try {
      const { Peer } = await import('peerjs')
      if (own !== mine) return
      peer = mine.peer = track(new Peer(nameOf(mine.room), { token: mine.token, debug: 0 })) // the token gives the name back after a reload
    } catch { return again() }
    peer.on('open', () => { fails = 0; mine.reachable = true; tell() })
    peer.on('disconnected', () => { if (own === mine) again() })
    peer.on('close', () => { if (own === mine) again() })
    peer.on('error', () => {}) // the two above come after the ones that matter
    peer.on('connection', conn => {
      conn.on('error', () => conn.close())
      conn.on('open', () => {
        const seat = mine.table.accept({ send: message => conn.send(JSON.stringify(message)), close: () => conn.close() })
        if (!seat) return conn.close()
        conn.on('close', seat.gone)
        conn.on('data', text => {
          const message = parse(text)
          if (message) seat.message(message); else conn.close()
        })
      })
    })
  }
  mine.retry = () => { if (!mine.reachable && (!peer || peer.disconnected)) { fails = 0; open() } }
  await open()
}

// Only one tab of this browser has the room. When that one is closed, another that shows the room takes its place.
function claim(record) {
  const mine = own = { ...record, table: null, reachable: null }
  let decided
  mine.ready = new Promise(done => { decided = done })
  const closed = new Promise(done => { mine.free = done })
  const serve = () => {
    decided()
    if (own !== mine) return
    const rules = [kept('localStorage'), mine].find(record => record?.room === mine.room) // another tab can have changed them
    mine.table = createTable({ closed: rules.closed, finished: rules.finished, onChange: next => keep({ room: mine.room, token: mine.token, shared: mine.shared, ...next }) })
    const timer = setInterval(mine.table.sweep, 5000)
    const unwake = onWake(() => mine.retry?.())
    findable(mine)
    tell()
    return closed.then(() => { clearInterval(timer); unwake() })
  }
  const name = nameOf(mine.room)
  if (!navigator.locks) return serve() // a page without HTTPS
  navigator.locks.request(name, { ifAvailable: true }, lock => {
    if (lock) return serve()
    decided()
    navigator.locks.request(name, () => kept('localStorage')?.room === mine.room ? serve() : undefined) // not if the room was ended
  })
}

// The code of the room of this browser, a new one if it has none. shared: it was opened to share one game, and ends with it.
export function openRoom(shared = false) {
  if (!own) {
    const record = { room: newRoom(), token: newKey(32), shared }
    keep(record)
    claim(record)
  }
  return own.room
}

// After the page is loaded again, or opened again with the address of its room.
export function resumeRoom(hash) {
  const here = kept('sessionStorage'), before = kept('localStorage')
  const record = before && here ? (before.room === here.room ? before : here) : (before && /^#(?:room|join)=(.+)/.exec(hash)?.[1] === before.room ? before : null)
  if (!record?.room || !record.token || own) return
  keep(record)
  claim(record)
}

// Ends the room of a shared game, if nobody else has a board in it.
export function endRoom(room) {
  if (!isHost(room) || !own.shared || own.table.size) return
  const { table, peer, free } = own
  own = null
  keep(null)
  table.close()
  setTimeout(() => peer?.destroy(), 1000) // the others hear first that it is closed
  free()
  tell()
}

// A link to a room: { send(message), close() }. on: { open(), message(message), close(why) }, where why is
// 'offline', 'missing' if nobody has that room open, or 'blocked' if it is open but the network does not let them connect.
export function connect(room, on) {
  let over = false, send = () => {}, close = () => {}
  const end = why => {
    if (over) return
    over = true
    close()
    on.close(why)
  }
  async function start() {
    if (own?.room === room) await own.ready
    if (over) return
    if (isHost(room)) {
      const seat = own.table.accept({ local: true, send: message => queueMicrotask(() => over || on.message(message)), close: () => end('offline') })
      if (!seat) return end('offline')
      send = seat.message
      close = seat.gone
      return on.open()
    }
    const { Peer } = await import('peerjs')
    if (over) return
    const peer = track(new Peer(newKey(20), { debug: 0 }))
    let conn, direct, opened = false
    close = () => {
      clearTimeout(direct)
      if (!conn?.open) return peer.destroy()
      conn.close({ flush: true }) // after what was sent before
      setTimeout(() => peer.destroy(), 1000)
    }
    send = message => conn.send(JSON.stringify(message))
    peer.on('error', e => { if (!conn?.open) end(e.type === 'peer-unavailable' ? 'missing' : 'offline') }) // an open link needs PeerJS no more
    peer.on('open', () => {
      if (conn || over) return
      conn = peer.connect(nameOf(room), { reliable: true })
      direct = setTimeout(end, DIRECT, 'blocked')
      conn.on('open', () => {
        clearTimeout(direct)
        opened = true
        if (!over) on.open()
      })
      conn.on('data', text => { if (!over) try { on.message(JSON.parse(text)) } catch { end('offline') } })
      const lost = () => end(opened ? 'offline' : 'blocked')
      conn.on('close', lost)
      conn.on('error', lost)
    })
  }
  start().catch(() => end('offline'))
  return {
    send: message => { if (!over) send(message) },
    close() {
      if (over) return
      over = true
      close()
    },
  }
}
