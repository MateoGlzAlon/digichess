import { useMemo, useRef, useState } from 'react'
import Board from '../game/Board.jsx'
import { chessAt, moveCount, SIDES, turnText } from '../game/game.js'
import CopyButton from '../ui/CopyButton.jsx'
import Icon from '../ui/Icon.jsx'
import { nice, openOrigin } from './address.js'
import { gameToHash } from './link.js'
import { boardPicture } from './picture.js'
import Qr from './Qr.jsx'

// The code that phones scan to enter a room. host: the room is in this browser. filming: they come to add a board, not only to watch.
export function Invite({ room, host, filming }) {
  const link = `${openOrigin()}/#${filming ? 'join' : 'room'}=${room}`
  return (
    <div id="invite">
      <Qr text={link} label={`QR code of the room ${nice(room)}`} />
      <div>
        <p id="room-code"><span className="hint">Room</span> <strong translate="no">{nice(room)}</strong></p>
        <p className="hint">Scan it with the camera of a phone, or open {openOrigin().replace(/^https?:\/\//, '')} and write the code.</p>
        {host && <p id="keep-open" className="hint">Keep this page open: the room works only while it is.</p>}
        <CopyButton id="copy-room" text={link}>Copy link</CopyButton>
      </div>
    </div>
  )
}

// The position on the digital board, as a picture or as text.
function Position({ game: { moves, white, black }, ply, flipped }) {
  const board = useRef(null)
  const [failed, setFailed] = useState(false)
  const chess = chessAt(moves, ply), san = moves[ply - 1]?.san
  const title = white || black ? `${white || 'White'} – ${black || 'Black'}` : 'Board2PGN'
  const last = san && `${moveCount(chess)}${chess.turn() === 'w' ? '…' : '.'} ${san}`
  const picture = async () => new File([await boardPicture(board.current.querySelector('svg'), title, [last, turnText(chess)].filter(Boolean).join(' · '))], 'board2pgn-board.png', { type: 'image/png' })
  const run = action => async () => { setFailed(false); try { await action(await picture()) } catch (e) { if (e.name !== 'AbortError') setFailed(true) } }
  const download = file => {
    const url = URL.createObjectURL(file)
    Object.assign(document.createElement('a'), { href: url, download: file.name }).click()
    setTimeout(() => URL.revokeObjectURL(url), 10000)
  }
  const sendable = !!navigator.canShare?.({ files: [new File([], 'a.png', { type: 'image/png' })] })
  return (
    <section id="share-position">
      <h3>The position</h3>
      <div>
        <div ref={board}><Board id={null} moves={moves} ply={ply} flipped={flipped} /></div>
        <div>
          <p>{ply === moves.length ? 'The board as it is now.' : `The board after ${san ? `${SIDES[chess.turn() === 'w' ? 'b' : 'w']}'s ${san}` : 'the move you are looking at'}.`} To share another moment, go to its move first.</p>
          {failed && <p role="alert">This browser cannot make the picture.</p>}
        </div>
      </div>
      <div className="even">
        <button type="button" id="download-picture" onClick={run(download)}><Icon name="download" />Picture</button>
        {sendable && <button type="button" id="send-picture" onClick={run(file => navigator.share({ files: [file] }))}><Icon name="share" />Send</button>}
        <CopyButton id="copy-fen" text={chess.fen()}>Copy FEN</CopyButton>
      </div>
    </section>
  )
}

// What the Share button opens. `sharing`: see useSharing. ply, flipped: what the digital board shows.
export default function Share({ game, ply, flipped, sharing, onDetails }) {
  const [code, setCode] = useState(false)
  const { moves, white, black, result, date } = game
  const hash = useMemo(() => { try { return gameToHash({ moves, white, black, result, date }) } catch { return null } }, [moves, white, black, result, date])
  const link = `${openOrigin()}/#game=${hash}`
  const empty = !moves.length, off = empty || !hash
  const name = id => ({ id, value: game[id], onChange: e => onDetails({ [id]: e.target.value }), autoComplete: 'off', placeholder: 'Name (optional)', maxLength: 40 })
  return (
    <div id="share">
      <div className="fields">
        <label>White <input {...name('white')} /></label>
        <label>Black <input {...name('black')} /></label>
      </div>
      {sharing.room && sharing.showing ? (
        <section>
          <Invite room={sharing.room} host={sharing.host} />
          <p id="share-state" role="status" data-state={sharing.state}>{{ live: 'The room sees this board', offline: 'No connection. Trying again', missing: 'The page that opened the room is closed. Trying again', blocked: 'This network does not let the two devices connect. Try with both on the same Wi-Fi', closed: 'This room takes no new boards now', finished: 'The room finished this game', refused: 'The room is full or did not accept this board' }[sharing.state] ?? 'Connecting'}</p>
          <div className="even">
            <a id="open-room" className="button" href={`#room=${sharing.room}`} target="_blank" rel="noreferrer"><Icon name="boards" />See the room</a>
            <button type="button" id="stop-sharing" className="danger" onClick={sharing.stop}>Stop sharing</button>
          </div>
        </section>
      ) : (
        <section>
          <h3>Live</h3>
          <p>{sharing.room ? `You are in room ${nice(sharing.room)}, which does not see this game yet.` : 'Others scan a code and follow the moves on their phones.'} Only the moves, the names, the date and the result are sent, never the video.</p>
          <button type="button" id="share-live" className="primary" onClick={sharing.start}><Icon name="live" />{sharing.room ? 'Show it in the room' : 'Share live'}</button>
        </section>
      )}
      <section>
        <h3>A copy</h3>
        <p>{!hash ? 'This game is too long for a link. Save its PGN instead.' : empty ? 'When the game has moves, you can send a link with all of them inside.' : 'A link with the moves so far inside. It does not change when the game goes on.'}</p>
        <div className="even">
          <CopyButton id="copy-game" text={link} disabled={off}>Copy link</CopyButton>
          {navigator.share && <button type="button" id="send-game" disabled={off} onClick={() => navigator.share({ title: 'Chess game', url: link }).catch(() => {})}><Icon name="share" />Send</button>}
          <button type="button" id="show-code" aria-pressed={code} disabled={off} onClick={() => setCode(!code)}><Icon name="qr" />QR code</button>
        </div>
        {code && !off && <Qr text={link} label="QR code with this game" />}
      </section>
      <Position game={game} ply={ply} flipped={flipped} />
    </div>
  )
}
