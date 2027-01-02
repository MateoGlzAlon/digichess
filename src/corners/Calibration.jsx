import Icon from '../ui/Icon.jsx'
import { turnCorners, validCorners } from './corners.js'

export function CalibrationHelp({ corners, searching, rough, refining, cameras, cameraId, source, onCamera }) {
  const n = corners.length
  const [title, text] = searching === 'asked' ? ['Looking for the board…', 'One moment. Keep the whole board in the picture.']
    : searching && !n ? ['Looking for the board…', 'You can also tap its four corners yourself.']
    : searching && n === 4 ? ['Looking for the board…', 'If the grid already matches the squares, press Start.']
    : n < 4 ? ['Tap the four corners of the board', 'In any order, where the squares end. The wooden edge does not count.']
    : refining ? ['Fitting the grid…', 'One moment']
    : rough ? ['Drag each ring to a corner', 'Take them to where the squares end. Then press Fit the grid.']
    : validCorners(corners) ? ['Does the grid match the squares?', 'White must be on ranks 1 and 2; if not, press Rotate. Drag a ring to move a corner.']
    : ['These corners do not form a board', 'Drag the rings to the corners, or clear them and tap again.']
  return (
    <div id="help">
      <div role="status">
        <h2>{title}</h2>
        <p id="corner-prompt">{text}</p>
      </div>
      {n < 4 && <p id="corner-count" aria-label={`${n} of 4 corners marked`}>{[0, 1, 2, 3].map(i => <i key={i} data-on={i < n || undefined} />)}</p>}
      {source === 'camera' && cameras.length > 1 && (
        <label id="camera-row">Camera{' '}
          <select id="camera-select" value={cameraId} onChange={e => onCamera(e.target.value)}>
            {cameras.map(c => <option key={c.id} value={c.id}>{c.label}</option>)}
          </select>
        </label>
      )}
    </div>
  )
}

export function CalibrationActions({ corners, setCorners, onClear, onFind, searching, refining, rough, onFit, onStart }) {
  return (
    <div id="calibration-actions" className="row">
      <button id="start" className="primary" disabled={refining || !validCorners(corners)} onClick={onStart}>Start</button>
      {rough && <button id="fit-corners" onClick={onFit}><Icon name="corners" />Fit the grid</button>}
      {corners.length === 4 && !rough && <button id="rotate-corners" disabled={refining} onClick={() => setCorners(turnCorners(corners, 1))}><Icon name="rotate" />Rotate</button>}
      {corners.length < 4 && <button id="place-corners" aria-disabled={searching === 'asked'} onClick={() => searching !== 'asked' && onFind()}><Icon name="corners" />Find the board</button>}
      {corners.length > 0 && <button id="clear-corners" onClick={onClear}>Clear</button>}
    </div>
  )
}
