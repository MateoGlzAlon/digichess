import { useState } from 'react'
import { nice } from '../share/address.js'
import Dialog from '../ui/Dialog.jsx'
import Icon from '../ui/Icon.jsx'
import Tile from '../ui/Tile.jsx'
import { cleanRoom } from './common.js'
import { openRoom } from './peer.js'

const enter = code => { location.hash = `room=${code}` }

function Names({ names, onNames }) {
  const name = id => ({ value: names[id], onChange: e => onNames({ ...names, [id]: e.target.value }), autoComplete: 'off', placeholder: 'Name (optional)', maxLength: 40 })
  return <>
    <label>White <input id="next-white" {...name('white')} /></label>
    <label>Black <input id="next-black" {...name('black')} /></label>
  </>
}

// The room where this board will be shown.
export function Joined({ room, names, onNames, onLeave }) {
  return (
    <section id="joined">
      <h3>Your next game will be shown in room {nice(room)}</h3>
      <p>The room sees the moves, the names, the date and the result, never the video.</p>
      <div className="fields"><Names names={names} onNames={onNames} /></div>
      <div className="even">
        <button id="see-room" onClick={() => enter(room)}><Icon name="boards" />See the room</button>
        <button id="leave-room" onClick={onLeave}>Leave the room</button>
      </div>
    </section>
  )
}

function Join({ filming, names, onNames, onCamera, onClose }) {
  const [text, setText] = useState('')
  const [wrong, setWrong] = useState(false)
  return (
    <Dialog closable title={filming ? 'Join a room as a camera' : 'Join a room as a viewer'} onClose={onClose}>
      <p>{filming ? 'The room sees the moves, the names, the date and the result, never the video.' : 'Follow all the boards of the room. The code is on the screen that shows the room.'}</p>
      <form onSubmit={e => {
        e.preventDefault()
        const code = cleanRoom(text)
        if (!code) {
          e.target.querySelector('#room-text').focus()
          return setWrong(true)
        }
        onClose()
        if (!filming) return enter(code)
        location.hash = `join=${code}`
        onCamera()
      }}>
        <div className="fields">
          <label>Code <input id="room-text" placeholder="ABC 234" autoFocus autoComplete="off" autoCapitalize="characters" spellCheck="false" maxLength="12"
            aria-invalid={wrong || undefined} aria-describedby={wrong ? 'room-wrong' : undefined} value={text} onChange={e => { setText(e.target.value); setWrong(false) }} /></label>
          {filming && <Names names={names} onNames={onNames} />}
        </div>
        {wrong && <p id="room-wrong" role="alert">A code has six letters and numbers, such as ABC 234.</p>}
        <div className="even"><button id="enter-room" className="primary"><Icon name={filming ? 'camera' : 'boards'} />{filming ? 'Open the camera' : 'Watch'}</button></div>
      </form>
    </Dialog>
  )
}

// The big buttons of the first screen about rooms.
export default function Rooms({ disabled, names, onNames, onCamera }) {
  const [joining, setJoining] = useState(null) // viewer | camera
  return <>
    <h3 data-wide>Rooms</h3>
    <Tile id="new-room" data-wide icon="boards" title="Open a room" text="Several boards on this screen" disabled={disabled} onClick={() => enter(openRoom())} />
    <Tile id="join-viewer" icon="screen" title="Join a room as a viewer" text="Follow the games of others" disabled={disabled} onClick={() => setJoining('viewer')} />
    <Tile id="join-camera" icon="live" title="Join a room as a camera" text="Show your board to others" disabled={disabled} onClick={() => setJoining('camera')} />
    {joining && <Join filming={joining === 'camera'} names={names} onNames={onNames} onCamera={onCamera} onClose={() => setJoining(null)} />}
  </>
}
