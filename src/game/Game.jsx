import { useEffect, useMemo, useRef, useState } from 'react'
import Board, { SHAPES } from './Board.jsx'
import Details from './Details.jsx'
import Taken from './Taken.jsx'
import CopyButton from '../ui/CopyButton.jsx'
import Dialog from '../ui/Dialog.jsx'
import Grip from '../ui/Grip.jsx'
import Icon from '../ui/Icon.jsx'
import { analysisUrl, buildPgn, chessAt, materialText, NAMES, SIDES, toCheck } from './game.js'
import MoveList from './MoveList.jsx'
import { openingOf } from './openings.js'
import Replay from './Replay.jsx'
import Sheet from './Sheet.jsx'
import { isBusy } from '../ui/keys.js'
import { useKeepFocus } from '../ui/useKeepFocus.js'

export default function Game({ game, sizes, turn, done, lost, view, lookingBack, onView, onMove, onChange, onKeep, flipped, onFlip, onAdding, onPlay, onTrust, onNote, onUndo, onDismiss, onDetails }) {
  const { moves } = game
  const panel = useRef(null)
  useKeepFocus(panel)
  const [saving, setSaving] = useState(false)
  const [adding, setAdding] = useState(null) // { change, warning } while a move is made by hand; change: it replaces the one on the board
  const [promotion, setPromotion] = useState(null) // the four moves to choose from
  const [checking, setChecking] = useState(false) // the doubtful moves are being looked at, one by one
  const [escapes, setEscapes] = useState(0) // each Escape drops the picked piece
  const ply = Math.min(view ?? moves.length, moves.length)
  const live = ply === moves.length
  const atGap = !!moves[ply - 1]?.gap
  const goTo = (n, show = onView) => { setAdding(null); setPromotion(null); setChecking(false); show(Math.max(0, n)) }
  const doubts = useMemo(() => toCheck(moves), [moves])
  const select = n => {
    const doubt = doubts.includes(n)
    goTo(n, n => onMove(n, doubt)) // in a video, it is played again
    setChecking(doubt)
  }
  const asked = checking && !adding && doubts.includes(ply)
  const trust = () => {
    onTrust(ply)
    const next = doubts.find(n => n > ply) ?? doubts.find(n => n < ply)
    next ? select(next) : goTo(moves.length)
  }

  useEffect(() => setPromotion(null), [moves])
  useEffect(() => {
    onAdding(!!adding)
    return () => onAdding(false)
  }, [!adding])
  useEffect(() => {
    const onKey = e => {
      if (e.key === 'Escape' && !e.target.closest('dialog')) { cancel(); setEscapes(n => n + 1) }
      const typing = isBusy(e)
      if (!typing && e.key === 'f') onFlip()
      if (!typing && e.key === 'a' && !adding && legal.length) { e.preventDefault(); add() }
      if (!typing && e.key === 's' && moves.length) { e.preventDefault(); setSaving(true) }
      const to = { ArrowLeft: ply - 1, ArrowRight: ply + 1, Home: 0, End: moves.length }[e.key]
      if (to !== undefined && !typing) { e.preventDefault(); goTo(to) }
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  })

  const chess = useMemo(() => chessAt(moves, ply), [moves, ply])
  const opening = useMemo(() => openingOf(moves), [moves])
  const legal = useMemo(() => chess.moves({ verbose: true }), [chess])

  const play = san => { setAdding(null); setPromotion(null); onPlay(san, ply) }
  const add = () => {
    if (!live && !lookingBack) onView(moves.length)
    setAdding({})
  }
  const change = (n, stay) => { setPromotion(null); setAdding({ change: true }); onChange(n, stay) }
  function cancel() {
    setPromotion(null)
    if (adding?.change) onKeep()
    setAdding(null)
  }
  const warn = (from, to) => {
    const side = SIDES[chess.turn()], name = NAMES[chess.get(from).type]
    setAdding({ ...adding, warning: !to ? `It is ${side}'s turn. Move one of the ${side.toLowerCase()} pieces.`
      : `The ${name} cannot go from ${from} to ${to}: it is not a legal move.${chess.isCheck() ? ` ${side} is in check.` : ''} Try again.` })
  }

  return (
    <>
      <div id="game" ref={panel} tabIndex={-1}>
        <Board key={`${ply} ${escapes}`} moves={moves} ply={ply} legal={legal} turn={live || adding ? chess.turn() : undefined}
          adding={!!adding} flipped={flipped} onIllegal={warn}
          onPick={list => list.length > 1 ? setPromotion(list) : play(list[0].san)} />
        <Grip of="board" name="digital board" sizes={sizes} />
        <Replay moves={moves} ply={ply} chess={chess} lookingBack={lookingBack} adding={!!adding} goTo={goTo} auto={!!turn} flipped={flipped} onFlip={onFlip} />
      </div>
      <div id="record">
        <div role="alert">
          {promotion ? <Choice type="question" text="Promote to which piece?" options={promotion} onPlay={play} cancel="Cancel" onCancel={() => setPromotion(null)} />
            : adding ? <Choice type={adding.warning ? 'warning' : 'question'} cancel="Cancel" onCancel={cancel}
              text={adding.warning ?? (adding.change ? 'Make the move that was really played: drag the piece on the digital board.' : 'Drag a piece on the digital board, or press it and then its square.')} />
            : asked ? <Doubt san={moves[ply - 1].san} left={doubts.length} onTrust={trust} onChange={() => change(ply, true)} onStop={() => goTo(moves.length)} />
            : lost && !lookingBack && <Choice type="warning" text="The real board does not match. Put the pieces back or add the missing move." cancel="Ignore" onCancel={onDismiss} />}
        </div>
        {done && !asked && !adding && doubts.length > 0 && <button id="check-doubts" onClick={() => select(doubts[0])}><Icon name="eye" />{doubts.length === 1 ? 'Check 1 doubtful move' : `Check ${doubts.length} doubtful moves`}</button>}
        <div id="moves-title"><h2>Moves</h2><span className="hint">{[turn, materialText(chess), opening].filter(Boolean).join(' · ')}</span></div>
        <Taken chess={chess} />
        <MoveList moves={moves} ply={ply} onSelect={select} onChange={change} />
        {done && !asked && !adding && ply > 0 && !atGap && (
          <input id="move-note" aria-label={`Note about ${moves[ply - 1].san}`} placeholder={`Note about ${moves[ply - 1].san}…`} maxLength={300} autoComplete="off"
            value={moves[ply - 1].note ?? ''} onChange={e => onNote(ply, e.target.value)} />
        )}
        <div id="actions">
          {lookingBack || !live || adding?.change ? <button id="change" disabled={!ply || atGap || !!adding} title="Change this move" onClick={() => change(ply, true)}><Icon name="edit" />Change</button>
            : <button id="undo" disabled={!moves.length || !live} onClick={onUndo}><Icon name="undo" />Undo</button>}
          <button id="open-add" disabled={!legal.length || !!adding} onClick={add}><Icon name="plus" />Add move</button>
          <button id="save" className="primary" disabled={!moves.length} onClick={() => setSaving(true)}><Icon name="download" />Save PGN</button>
        </div>
      </div>
      {moves.length > 0 && <Sheet game={game} />}
      {saving && <Dialog closable title="Save the game" onClose={() => setSaving(false)}><PgnForm game={game} onDetails={onDetails} /></Dialog>}
    </>
  )
}

// `left`: doubtful moves still to be checked, with this one.
function Doubt({ san, left, onTrust, onChange, onStop }) {
  return (
    <div id="notice" data-type="question" data-about="doubt">
      <p>Was <b translate="no">{san}</b> played here? A move before it may also be missing.{left > 1 && ` ${left} left to check.`}</p>
      <div className="even">
        <button id="trust" className="primary" onClick={onTrust}>It is right</button>
        <button id="doubt-change" onClick={onChange}>Change it</button>
        <button id="doubt-stop" onClick={onStop}>Later</button>
      </div>
    </div>
  )
}

function Choice({ type, text, options = [], onPlay, cancel, onCancel }) {
  return (
    <div id="notice" data-type={type}>
      <p>{text}</p>
      <div className={options.length ? 'even' : 'row'}>
        {options.map(({ san, color, promotion }) => (
          <button key={san} data-san={san} aria-label={`${NAMES[promotion]}, ${san}`} title={san} onClick={() => onPlay(san)}>
            <svg viewBox="4 4 37 37" aria-hidden="true"><g className={`piece ${color}`}>{SHAPES[promotion]}</g></svg>
          </button>
        ))}
        <button className="quiet" aria-label={cancel} title={cancel} onClick={onCancel}>{options.length ? <Icon name="close" /> : cancel}</button>
      </div>
    </div>
  )
}

function PgnForm({ game, onDetails }) {
  const doubts = toCheck(game.moves).length
  const analysis = analysisUrl(game)
  const download = () => {
    const url = URL.createObjectURL(new Blob([buildPgn(game)], { type: 'application/x-chess-pgn' }))
    Object.assign(document.createElement('a'), { href: url, download: `board2pgn-${game.date.replaceAll('?', 'x') || 'game'}.pgn` }).click()
    setTimeout(() => URL.revokeObjectURL(url), 10000)
  }
  return (
    <>
      <p>A PGN file opens in any chess program</p>
      {doubts > 0 && <p id="doubts-left" className="hint">{doubts === 1 ? '1 move is' : `${doubts} moves are`} still worth checking: look for the dot in the list.</p>}
      <form id="pgn-form" method="dialog" className="fields" onSubmit={download}>
        <Details game={game} onDetails={onDetails} />
        <div className="even">
          <CopyButton id="copy-pgn" text={() => buildPgn(game)}>Copy</CopyButton>
          {analysis && <a id="analysis" className="button" href={analysis} target="_blank" rel="noreferrer" aria-label="Analyze on Chess.com" title="Analyze on Chess.com: opens it with this game">Chess.com</a>}
          <button type="button" id="print" title="A sheet with the moves, for paper or a PDF" onClick={() => print()}><Icon name="print" />Print</button>
          <button id="download" className="primary"><Icon name="download" />Download PGN</button>
        </div>
      </form>
    </>
  )
}
