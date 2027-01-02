import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import Board from '../game/Board.jsx'
import { chessAt, materialText, turnText } from '../game/game.js'
import { openingOf } from '../game/openings.js'
import { dayOf } from '../home/Games.jsx'
import { nice, openOrigin } from '../share/address.js'
import { gameFromHash } from '../share/link.js'
import Qr from '../share/Qr.jsx'
import { Invite } from '../share/Share.jsx'
import Dialog from '../ui/Dialog.jsx'
import Header from '../ui/Header.jsx'
import Icon from '../ui/Icon.jsx'
import { useBack } from '../ui/useBack.js'
import { useKeepFocus } from '../ui/useKeepFocus.js'
import { fitBoards } from './fit.js'
import { watch } from './live.js'
import { finishBoard, setClosed } from './peer.js'
import { useClosed, useHost, useReachable } from './useSharing.js'
import Viewer, { playersOf, RESULTS } from './Viewer.jsx'

const known = new WeakMap() // the boards that have not changed are not played again

// What comes from other devices is not to be trusted: a board that does not follow the rules is not shown.
function read(board) {
  if (!known.has(board)) known.set(board, play(board))
  return known.get(board)
}

function play(board) {
  try {
    const moves = board.moves.map(m => m.gap ? { gap: true, fen: m.fen } : { san: m.san })
    const chess = chessAt([])
    for (const m of moves) {
      if (m.gap) chess.load(m.fen)
      else { const { san, from, to } = chess.move(m.san); Object.assign(m, { san, from, to }) }
    }
    return { ...board, moves, turn: turnText(chess), material: materialText(chess), status: chess.isCheckmate() || chess.isStalemate() ? 'finished' : board.status }
  } catch { return null }
}

const stateOf = ({ status, online }) => status === 'finished' ? 'finished' : !online ? 'offline' : status === 'paused' ? 'paused' : 'live'
const NOTES = { finished: 'Finished', offline: 'Not connected', paused: 'Paused' }
const noteOf = board => NOTES[stateOf(board)]

// onFinish: only for the creator of the room.
function Card({ board, onOpen, onFinish }) {
  const opening = useMemo(() => openingOf(board.moves), [board.moves])
  const last = board.moves.at(-1)?.san, note = noteOf(board)
  return (
    <li>
      <button className="card" data-online={board.online || board.status === 'finished'} onClick={onOpen} aria-label={`Follow ${board.title}`}>
        <Board id={null} moves={board.moves} ply={board.moves.length} />
        <span className="card-name">{board.title}</span>
        <span>{RESULTS[board.result] ?? board.turn}<span className="hint">{[last, board.material].filter(Boolean).map(text => ` · ${text}`)}</span></span>
        <span className="hint card-state" data-state={stateOf(board)}>{note ?? ['Live', opening].filter(Boolean).join(' · ')}</span>
      </button>
      {onFinish && <button className="finish" aria-label={`Finish ${board.title}`} onClick={onFinish}>Finish</button>}
    </li>
  )
}

// A screen on the wall must not go to sleep. The browser drops the lock each time the page is hidden.
function useAwake() {
  useEffect(() => {
    let lock, gone = false
    const ask = async () => {
      if (document.visibilityState !== 'visible') return
      try {
        lock = await navigator.wakeLock?.request('screen')
        if (gone) lock?.release()
      } catch { /* low battery */ }
    }
    ask()
    document.addEventListener('visibilitychange', ask)
    return () => { gone = true; document.removeEventListener('visibilitychange', ask); lock?.release() }
  }, [])
}

// On a computer all the boards are seen at once, as big as they can be. A phone scrolls.
function Boards({ boards, onOpen, onFinish }) {
  const list = useRef(null)
  const [fit, setFit] = useState(null)
  const n = boards.length
  useLayoutEffect(() => {
    const measure = () => {
      const { top, width } = list.current.getBoundingClientRect()
      const next = innerWidth < 860 ? null : fitBoards(n, width, innerHeight - top - scrollY - 16 - (list.current.nextElementSibling?.offsetHeight ?? 0))
      setFit(old => old?.columns === next?.columns && old?.side === next?.side ? old : next)
    }
    measure()
    const watcher = new ResizeObserver(measure) // the head of the room and the finished games change their height too
    watcher.observe(list.current.parentElement)
    addEventListener('resize', measure)
    return () => { watcher.disconnect(); removeEventListener('resize', measure) }
  }, [n])
  return (
    <ul ref={list} id="boards" data-fit={!!fit || undefined} style={fit && { '--columns': fit.columns, '--side': `${fit.side}px` }}>
      {boards.map(b => <Card key={b.id} board={b} onOpen={() => onOpen(b.id)} onFinish={onFinish && (() => onFinish(b.id))} />)}
    </ul>
  )
}

const SHORT = { '1-0': '1–0', '0-1': '0–1', '1/2-1/2': '½–½' }

// The games that the creator of the room finished take little space.
function Finished({ boards, onOpen }) {
  return (
    <section id="finished">
      <h3>Finished</h3>
      <ul>{boards.map(b => <li key={b.id}><button onClick={() => onOpen(b.id)} aria-label={`${b.title}, ${RESULTS[b.result]}`}><span>{b.title}</span><strong>{SHORT[b.result]}</strong></button></li>)}</ul>
    </section>
  )
}

function Finish({ board, onFinish, onClose }) {
  return (
    <Dialog closable title="Finish the game" onClose={onClose}>
      <p><strong>{board.title}</strong></p>
      <p>Its board becomes small, below the others. You can bring it back later.</p>
      <div className="even">
        {[['1-0', 'White won'], ['1/2-1/2', 'Draw'], ['0-1', 'Black won']].map(([result, text]) => <button key={result} data-result={result} onClick={() => onFinish(result)}>{text}</button>)}
      </div>
    </Dialog>
  )
}

// The boards that this screen shows, for somebody who follows only some. None chosen means all.
function useChosen(room) {
  const key = `board2pgn-chosen-${room}`
  const [chosen, setChosen] = useState(() => { try { return JSON.parse(sessionStorage.getItem(key)) ?? [] } catch { return [] } })
  return [chosen, ids => {
    setChosen(ids)
    try { sessionStorage.setItem(key, JSON.stringify(ids)) } catch { /* it lasts until the page is loaded again */ }
  }]
}

function Choose({ boards, chosen, onChosen, onClose }) {
  return (
    <Dialog closable title="Choose boards" onClose={onClose}>
      <fieldset id="choices" className="choice">
        <legend className="hint">Press the ones you want to see. With none, you see them all.</legend>
        {boards.map(({ id, title }) => (
          <label key={id}><input type="checkbox" checked={chosen.includes(id)} onChange={e => onChosen(e.target.checked ? [...chosen, id] : chosen.filter(x => x !== id))} /><span>{title}</span></label>
        ))}
      </fieldset>
      <div className="even">
        <button id="choose-all" disabled={!chosen.length} onClick={() => onChosen([])}>Show all</button>
        <button id="choose-done" className="primary" onClick={e => e.target.closest('dialog').close()}>Done</button>
      </div>
    </Dialog>
  )
}

// All the boards that share the code `room`. Its own code takes a phone to the page where it adds its board, see Joined.
export default function Room({ room }) {
  const [raw, setRaw] = useState(null)
  const [state, setState] = useState(null)
  const host = useHost(room), reachable = useReachable(room), closed = useClosed(room)
  const main = useRef(null)
  useKeepFocus(main)
  const [followed, setFollowed] = useState(null) // id of the board in big
  const [inviting, setInviting] = useState(false)
  const [finishing, setFinishing] = useState(null) // id of the board that is getting its result
  const [choosing, setChoosing] = useState(false)
  const [chosen, setChosen] = useChosen(room)
  useEffect(() => watch({ room, onBoards: setRaw, onState: setState }), [room])
  useAwake()
  useEffect(() => { document.title = `Room ${nice(room)} · Board2PGN` }, [room])

  const boards = useMemo(() => (raw ?? []).map(read).flatMap((board, i) => board ? [{ ...board, online: board.online && state === 'live', title: playersOf(board, `Board ${i + 1}`) }] : []), [raw, state])
  const some = boards.filter(b => chosen.includes(b.id)), seen = some.length ? some : boards
  const done = seen.filter(b => b.final), ending = boards.find(b => b.id === finishing)
  const one = boards.find(b => b.id === followed)
  const goBack = useBack(!!one, () => setFollowed(null))
  useEffect(() => { scrollTo(0, 0) }, [followed])
  useEffect(() => {
    if (!one) return
    const onKey = e => { if (e.key === 'Escape' && !e.target.closest('dialog')) goBack() }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [!one])

  const wait = reachable === false ? 'No connection: others cannot join now' : state === 'missing' ? 'This room is not open now' : state === 'blocked' ? 'This network blocks the connection' : (!reachable || state !== 'live') && 'Connecting'
  const big = () => document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen().catch(() => {})
  return (
    <div className="app" data-screen={one ? 'game' : 'room'} data-source="none" data-viewer>
      <Header>
        {one && host && (one.final ? <button id="bring-back" onClick={() => { finishBoard(one.id, null); goBack() }}>Bring back</button> : <button id="finish-one" onClick={() => setFinishing(one.id)}>Finish</button>)}
        {one ? <button id="all-boards" onClick={goBack}><Icon name="back" />All boards</button>
          : <a id="go-home" className="button" href="#"><Icon name="back" />Home</a>}
      </Header>
      <main ref={main} tabIndex={-1}>
        {one ? <Viewer key={`${one.id} ${one.game}`} game={one} title={one.title} note={noteOf(one)} saveId={`${one.id}-${one.game}`} /> : (
          <div id="room">
            <div id="room-head">
              {boards.length > 0 && <Qr text={`${openOrigin()}/#join=${room}`} label={`QR code of the room ${nice(room)}`} />}
              <div>
                <h2>Room <span translate="no">{nice(room)}</span></h2>
                <p className="hint" role="status">{wait || (!boards.length ? 'Waiting for the first board' : boards.length === 1 ? '1 board' : `${some.length ? `${some.length} of ` : ''}${boards.length} boards`)}</p>
                {state === 'blocked' && <p>The room is open, but these two devices cannot connect directly. Put both on the same Wi-Fi, or try another network.</p>}
                {state === 'missing' && <p>The page that opened the room must stay open. This one connects as soon as it is back.</p>}
              </div>
              {host && <label id="new-boards"><span>New boards</span><input type="checkbox" role="switch" checked={!closed} onChange={e => setClosed(!e.target.checked)} /></label>}
              {boards.length > 1 && <button id="choose-boards" onClick={() => setChoosing(true)}>Choose boards</button>}
              <div className="row">
                {!closed && <a id="add-board" className="button primary" href={`#join=${room}`}><Icon name="plus" />Add board</a>}
                {boards.length > 0 && <button id="show-invite" onClick={() => setInviting(true)}><Icon name="qr" />Invite</button>}
                {document.fullscreenEnabled && <button id="big" aria-label="Full screen" title="Full screen" onClick={big}><Icon name="corners" /></button>}
              </div>
            </div>
            {boards.length > 0 ? <>
              <Boards boards={seen.filter(b => !b.final)} onOpen={setFollowed} onFinish={host ? setFinishing : undefined} />
              {done.length > 0 && <Finished boards={done} onOpen={setFollowed} />}
            </>
              : raw && state !== 'missing' && (
                <div id="empty-room">
                  <p>{closed ? 'New boards are off. Turn the switch on to let the players in.' : 'The boards appear here when their games start. Each player scans this code and films a board.'}</p>
                  <Invite filming room={room} host={host} />
                </div>
              )}
          </div>
        )}
      </main>
      {ending && <Finish board={ending} onFinish={result => { finishBoard(ending.id, result); setFinishing(null); if (one) goBack() }} onClose={() => setFinishing(null)} />}
      {choosing && <Choose boards={boards} chosen={some.map(b => b.id)} onChosen={setChosen} onClose={() => setChoosing(false)} />}
      {inviting && <Dialog closable title="Invite to the room" onClose={() => setInviting(false)}><Invite filming room={room} host={host} /></Dialog>}
    </div>
  )
}

// A game that came inside a link.
export function Copy({ hash }) {
  const main = useRef(null)
  useKeepFocus(main)
  const game = useMemo(() => gameFromHash(hash), [hash])
  useEffect(() => { document.title = game ? `${playersOf(game)} · Board2PGN` : 'Board2PGN' }, [game])
  return (
    <div className="app" data-screen={game ? 'game' : 'room'} data-source="none" data-viewer>
      <Header><a id="go-home" className="button" href="#"><Icon name="back" />Home</a></Header>
      <main ref={main} tabIndex={-1}>
        {game ? <Viewer game={game} note={dayOf(game.date)} saveId={`link-${hash.slice(-16)}`} /> : (
          <div id="room">
            <h2>This link does not work</h2>
            <p>A part of it is missing. Ask for it again, or scan the code once more.</p>
          </div>
        )}
      </main>
    </div>
  )
}
