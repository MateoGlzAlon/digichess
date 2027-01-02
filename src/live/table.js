// The boards of a room. They live only in the memory of the browser that opened it.
const LIMITS = {
  boards: 24,
  links: 60, // browsers connected at once
  silent: 50_000, // ms without a sign of life until a link is closed
  gone: 2 * 60 * 60_000, // ms until a board that is not connected is removed
}
const ID = /^[a-z0-9]{8,32}$/, KEY = /^[a-z0-9]{16,64}$/
const RESULTS = ['*', '1-0', '0-1', '1/2-1/2']
const DATE = /^(\d{4}-(\d\d|\?\?)-(\d\d|\?\?))?$/
const isText = (x, max) => typeof x === 'string' && x.length <= max

// The known fields of a board that came from another device, or null if one has a wrong shape. Whoever shows it checks the rules of chess.
export function readBoard(board) {
  try {
    const { id, game = '', white, black, result, date, moves, status } = board
    const ok = ID.test(id) && isText(game, 80) && isText(white, 80) && isText(black, 80) && RESULTS.includes(result) &&
      isText(date, 10) && DATE.test(date) && isText(status, 20) && Array.isArray(moves) && moves.length <= 1000 &&
      moves.every(m => m.gap === true ? isText(m.fen, 100) : m.gap === undefined && isText(m.san, 10))
    return ok ? { id, game, white, black, result, date, status, moves: moves.map(({ gap, fen, san }) => gap ? { gap, fen } : { san }) } : null
  } catch { return null }
}

// Passes the boards on to everybody who watches. closed: it takes no new boards. finished: [{ key, result, board }], the games that the
// creator of the room ended, which stay as they were. onChange({ closed, finished }) keeps both. A link is { send(message), close(), local }, where local is a link inside this page.
export function createTable({ now = Date.now, closed = false, finished = [], onChange = () => {}, ...limits } = {}) {
  const limit = { ...LIMITS, ...limits }
  const boards = new Map() // id -> { key, link, left, board, result }, where link is null while it is not connected, and only a finished one has a result
  for (const { key, result, board } of finished) if (readBoard(board)) boards.set(board.id, { key, link: null, left: now(), board: readBoard(board), result })
  const links = new Map() // link -> { heard, watches }

  const shown = ({ board, link, result }) => ({ ...board, online: !!link, ...result && { result, status: 'finished', final: true } })
  const changed = () => onChange({ closed, finished: [...boards.values()].filter(seat => seat.result).map(({ key, result, board }) => ({ key, result, board })) })
  const tell = message => { for (const [link, { watches }] of links) if (watches) link.send(message) }

  function put(link, key, sent) {
    const board = readBoard(sent)
    if (!board || !isText(key, 64) || !KEY.test(key)) return 'wrong'
    const old = boards.get(board.id)
    if (old && old.key !== key) return 'refused'
    if (old?.result) { old.link = link; return 'finished' }
    if (!old && closed) return 'closed'
    if (!old && boards.size >= limit.boards) return 'full'
    const seat = { key, link, left: null, board }
    boards.set(board.id, seat) // an old one keeps its place
    tell({ type: 'board', board: shown(seat) })
    return 'ok'
  }

  // What would happen to a board, before it has anything to show.
  function ask(id, key) {
    const old = boards.get(id)
    return old?.key === key && old.result ? 'finished' : !old && closed ? 'closed' : 'ok'
  }

  function remove(id) {
    if (boards.get(id).result) return
    boards.delete(id)
    tell({ type: 'left', id })
  }

  function gone(link) {
    if (!links.delete(link)) return
    for (const seat of boards.values()) {
      if (seat.link !== link) continue
      Object.assign(seat, { link: null, left: now() })
      tell({ type: 'board', board: shown(seat) })
    }
  }

  return {
    get size() { return boards.size },
    get closed() { return closed },
    setClosed(next) {
      closed = next
      changed()
      for (const link of links.keys()) link.send({ type: 'again' }) // whoever waits to show a board asks again
    },
    // Ends a game with a result, or lets it go on with null.
    finish(id, result) {
      const seat = boards.get(id)
      if (!seat || result !== null && !RESULTS.includes(result)) return
      Object.assign(seat, { result, left: now() })
      changed()
      tell({ type: 'board', board: shown(seat) })
      seat.link?.send({ type: 'again' })
    },
    // What to do with a new link, or null if there are too many.
    accept(link) {
      if (links.size >= limit.links) return null
      const state = { heard: now(), watches: false }
      links.set(link, state)
      return {
        gone: () => gone(link),
        message({ type, id, key, board }) {
          if (!links.has(link)) return
          state.heard = now()
          if (type === 'ping') link.send({ type: 'pong' })
          else if (type === 'put') link.send({ type: 'answer', answer: put(link, key, board) })
          else if (type === 'ask') link.send({ type: 'answer', answer: ask(id, key) })
          else if (type === 'remove' && boards.get(id)?.key === key && key) remove(id)
          else if (type === 'watch') {
            state.watches = true
            link.send({ type: 'boards', boards: [...boards.values()].map(shown) })
          }
        },
      }
    },
    // Looks for the links that went silent and the boards that do not come back.
    sweep() {
      for (const [link, { heard }] of links) {
        if (link.local || now() - heard < limit.silent) continue // the timers of a hidden page are late, also the ones that say it is alive
        gone(link)
        link.close()
      }
      for (const [id, { link, left }] of boards) if (!link && now() - left >= limit.gone) remove(id)
    },
    close() {
      for (const link of [...links.keys()]) {
        links.delete(link)
        link.close()
      }
    },
  }
}
