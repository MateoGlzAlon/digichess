import picture from './board.webp'
import Board from '../game/Board.jsx'
import Icon from '../ui/Icon.jsx'
import { chessAt, moveCount, toCheck } from '../game/game.js'
import { openingOf } from '../game/openings.js'
import Rooms, { Joined } from '../live/Rooms.jsx'
import Tile, { TileText } from '../ui/Tile.jsx'
import Games, { dayOf } from './Games.jsx'

// The same position in the picture and on the digital board.
const EXAMPLE = [['e4'], ['e5'], ['Nf3'], ['Nc6'], ['Bc4'], ['Bc5'], ['c3'], ['Nf6'], ['d3', 'd2', 'd3']].map(([san, from, to]) => ({ san, from, to }))

export default function Home({ game, opening, room, names, onNames, games, note, onCamera, onResume, onCancel, onFile, onExample, onOpen, onDelete, onOpenGame, onEditGame, onDeleteGame, onImport, onExport }) {
  const count = game.moves.length && moveCount(chessAt(game.moves))
  const day = dayOf(game.date), doubts = toCheck(game.moves).length
  const camera = <Tile id="use-camera" className="primary" icon="camera" title={opening === 'camera' ? 'Opening the camera…' : room.room ? 'Film my board' : 'Use the camera'} text={room.room ? 'Start from the initial position' : 'Record the game on your board'} disabled={!!opening || ['closed', 'finished'].includes(room.state)} onClick={onCamera} />
  return (
    <section id="home">
      <div id="intro">
        {room.room ? <Joined room={room.room} state={room.state} names={names} onNames={onNames} onLeave={room.stop}>{camera}</Joined> : <>
          <h2>Film the board, keep the game</h2>
          <p>Board2PGN watches your real chessboard, shows the moves live and saves them as a PGN file.</p>
        </>}
        <div className="tiles">
          {!room.room && camera}
          <span className="file">
            <input type="file" id="video-file" accept="video/*" disabled={!!opening} onChange={e => {
              const [file] = e.target.files
              if (file) onFile(file)
              e.target.value = ''
            }} />
            <label className="tile" htmlFor="video-file"><TileText icon="video" title={opening === 'file' ? 'Opening the video…' : 'Open a video'} text="Read a game filmed before" /></label>
          </span>
          {!room.room && <Tile id="open-example" icon="play" title={opening === 'example' ? 'Loading the example…' : 'Try an example'} text="See it work without a board" disabled={!!opening} onClick={onExample} />}
          {!room.room && <Rooms disabled={!!opening} names={names} onNames={onNames} onCamera={onCamera} />}
        </div>
        {opening ? <button id="cancel-opening" className="quiet" onClick={onCancel}>Cancel</button>
          : <p className="hint">Start from the initial position, with all 64 squares in the picture, and keep the camera still. The video never leaves this device.</p>}
        {count > 0 && (
          <div id="saved">
            <h3>Last game</h3>
            <p>{[day, `${count} ${count === 1 ? 'move' : 'moves'}`, openingOf(game.moves), doubts && `${doubts} to check`].filter(Boolean).join(' · ')}</p>
            <div className="even">
              <button id="open-saved" onClick={onOpen}><Icon name="eye" />View</button>
              <button id="resume-camera" aria-label="Continue with the camera" title="Continue with the camera" disabled={!!opening} onClick={onResume}><Icon name="camera" />Continue</button>
            </div>
            <button id="delete-saved" className="quiet bin" aria-label="Delete the last game" title="Delete" disabled={!!opening} onClick={onDelete}><Icon name="bin" /></button>
          </div>
        )}
      </div>
      <div id="example" aria-hidden="true">
        <svg viewBox="0 0 900 720">
          <image href={picture} width="900" height="720" />
          <path className="grid-shadow" d="M200 122 726 155 760 671 55 612z" /><path className="grid" d="M200 122 726 155 760 671 55 612z" />
        </svg>
        <Board moves={EXAMPLE} ply={EXAMPLE.length} />
      </div>
      <div id="more">
        <Games games={games} note={note} openingOf={openingOf} onOpen={onOpenGame} onEdit={onEditGame} onDelete={onDeleteGame} onImport={onImport} onExport={onExport} />
      </div>
    </section>
  )
}
