import { memo, startTransition, useDeferredValue, useMemo, useState } from 'react'
import Board from '../game/Board.jsx'
import Details from '../game/Details.jsx'
import { chessAt, moveCount, resultOf } from '../game/game.js'
import { scoreOf } from '../game/library.js'
import Dialog from '../ui/Dialog.jsx'
import Icon from '../ui/Icon.jsx'
import './games.css'

const FEW = 6 // games shown at first
const RESULTS = { '1-0': '1-0', '0-1': '0-1', '1/2-1/2': '½-½' }
const Still = memo(Board) // drawn once, not each time the page changes

// Imported games can have an unknown date, or only its year.
export function dayOf(date = '') {
  const day = new Date(date + 'T12:00')
  return isNaN(day) ? date.slice(0, 4) : day.toLocaleDateString('en', { day: 'numeric', month: 'long', year: 'numeric' })
}

const nameOf = ({ white, black }) => white || black ? `${white || 'White'} – ${black || 'Black'}` : 'Unnamed game'

// What a row says, or null if the moves are not possible.
function read({ moves, result = '*' }, openingOf) {
  try {
    const chess = chessAt(moves), count = moveCount(chess), last = moves.at(-1)
    return {
      still: [{ gap: true, fen: chess.fen(), from: last.from, to: last.to }], // so that the board does not play the game again
      count: `${count} ${count === 1 ? 'move' : 'moves'}`,
      result: RESULTS[resultOf(chess, result)],
      opening: openingOf?.(moves),
    }
  } catch { return null }
}

function textOf(game, openingOf) {
  let opening
  try { opening = openingOf?.(game.moves) } catch { /* a damaged game */ }
  return [nameOf(game), game.date, dayOf(game.date), opening].join(' ').toLowerCase()
}

// The saved games, the newest first. onOpen and onDelete get the game, onEdit its id and the new details, onImport the file, or null and a text.
export default function Games({ games, note, openingOf, onOpen, onEdit, onDelete, onImport, onExport }) {
  const [all, setAll] = useState(false)
  const [text, setText] = useState('')
  const [pasting, setPasting] = useState(false)
  const [editing, setEditing] = useState(null) // a copy of the game, saved at the end
  const query = useDeferredValue(text.trim().toLowerCase())
  const searchable = games.length > FEW
  const texts = useMemo(() => searchable && query ? games.map(game => textOf(game, openingOf)) : null, [games, searchable && !!query])
  const found = texts ? games.filter((_, i) => query.split(/\s+/).every(word => texts[i].includes(word))) : games
  const score = useMemo(() => texts && scoreOf(found, query), [games, texts, query])
  const shown = all ? found : found.slice(0, FEW)
  return (
    <section id="games" aria-labelledby="games-title">
      <div className="games-head">
        <h3 id="games-title">Your games</h3>
        <div className="even">
          <span className="file">
            <input type="file" id="pgn-file" aria-label="Import PGN" accept=".pgn,application/x-chess-pgn" onChange={e => {
              const [file] = e.target.files
              if (file) onImport(file)
              e.target.value = ''
            }} />
            <label htmlFor="pgn-file"><Icon name="plus" />Import</label>
          </span>
          <button id="paste-pgn" aria-label="Paste PGN" onClick={() => setPasting(true)}><Icon name="paste" />Paste</button>
          {games.length > 0 && <button id="export-games" aria-label="Export all the games" onClick={onExport}><Icon name="download" />Export</button>}
        </div>
      </div>
      {note && <p id="note" role="status">{note}</p>}
      {!games.length && <p className="games-note hint">When you start a new game, the one before is kept here. You can also import games from a PGN file or paste them.</p>}
      {searchable && <input type="search" id="search-games" aria-label="Search your games" placeholder="Name, date or opening…" autoComplete="off" value={text} onChange={e => setText(e.target.value)} />}
      {searchable && <p className="games-note hint" role="status">{texts && (found.length ? `${found.length} of ${games.length} games${score ? ` · ${score.name}: ${score.won} won, ${score.drawn} drawn, ${score.lost} lost` : ''}` : 'No game matches')}</p>}
      <ul className="games-list" role="list">
        {shown.map(game => <Row key={game.id} game={game} openingOf={openingOf} onOpen={onOpen} onEdit={setEditing} onDelete={onDelete} />)}
      </ul>
      {found.length > shown.length && <button id="all-games" onClick={() => startTransition(() => setAll(true))}>Show all {found.length}</button>}
      {editing && (
        <Dialog closable title="Edit the game" onClose={() => setEditing(null)}>
          <form id="edit-form" method="dialog" className="fields" onSubmit={() => {
            const { id, white, black, whiteElo, blackElo, result } = editing
            onEdit(id, { white, black, whiteElo, blackElo, result })
          }}>
            <Details game={editing} onDetails={details => setEditing({ ...editing, ...details })} />
            <div className="even"><button id="save-details" className="primary">Save</button></div>
          </form>
        </Dialog>
      )}
      {pasting && (
        <Dialog closable title="Paste a PGN" onClose={() => setPasting(false)}>
          <form method="dialog" onSubmit={e => onImport(null, new FormData(e.currentTarget).get('pgn'))}>
            <textarea id="pgn-text" name="pgn" aria-label="PGN" placeholder="1. e4 e5 2. Nf3 Nc6" rows="8" required spellCheck="false" autoFocus
              onInvalid={e => e.target.setCustomValidity('Paste a PGN first')} onInput={e => e.target.setCustomValidity('')} />
            <div className="even"><button id="import-text" className="primary">Import</button></div>
          </form>
        </Dialog>
      )}
    </section>
  )
}

function Row({ game, openingOf, onOpen, onEdit, onDelete }) {
  const info = useMemo(() => read(game, openingOf), [JSON.stringify(game)]) // the list is read again after each change, with new objects
  const name = nameOf(game), day = dayOf(game.date)
  const about = [name, day, info?.count].filter(Boolean).join(', ')
  return (
    <li className="games-row">
      <div className="games-board" aria-hidden="true">{info && <Still id={null} moves={info.still} ply={1} />}</div>
      <div className="games-text">
        <p className="games-name" title={name}>{name}</p>
        <p className="hint">{info ? [day, info.count, info.result].filter(Boolean).join(' · ') : 'This game is damaged and cannot be opened'}</p>
        {info?.opening && <p className="hint">{info.opening}</p>}
      </div>
      <div className="games-actions row">
        {info && <button aria-label={`Open ${about}`} onClick={() => onOpen(game)}>Open</button>}
        {info && <button className="quiet" aria-label={`Edit ${about}`} title="Edit the names and the result" onClick={() => onEdit(game)}><Icon name="edit" /></button>}
        <button className="quiet bin" aria-label={`Delete ${about}`} title="Delete" onClick={() => onDelete(game)}><Icon name="bin" /></button>
      </div>
    </li>
  )
}
