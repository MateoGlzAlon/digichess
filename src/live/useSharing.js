import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { cleanRoom, newKey } from './common.js'
import { publish, takeOut } from './live.js'
import { endRoom, isClosed, isHost, isReachable, onRoomChange, openRoom } from './peer.js'

const KEY = 'board2pgn-room' // only for this tab: another one is another board

function saved() {
  try { return JSON.parse(sessionStorage.getItem(KEY)) } catch { return null }
}

function save(share) {
  try { share ? sessionStorage.setItem(KEY, JSON.stringify(share)) : sessionStorage.removeItem(KEY) } catch { /* it lasts until the page is closed */ }
}

const share = room => {
  const value = { room, id: newKey(12), key: newKey(32) }
  save(value)
  return value
}

// The address #join=ABC234 puts this board in that room.
function fromAddress() {
  const room = cleanRoom(location.hash.match(/^#join=(.+)/)?.[1] ?? '')
  if (!room) return saved()
  history.replaceState(null, '', location.pathname + location.search)
  const old = saved()
  if (old?.room === room) return old
  if (old) takeOut(old)
  return share(room)
}

// Whether others can join a room now, as far as this browser knows: see isReachable.
export const useReachable = room => useSyncExternalStore(onRoomChange, () => isReachable(room))
export const useHost = room => useSyncExternalStore(onRoomChange, () => isHost(room))

export const useClosed = room => useSyncExternalStore(onRoomChange, () => isClosed(room))

// Shows `board` live in a room: { white, black, result, date, moves, status }, or null while there is nothing to show.
export function useSharing(board) {
  const [shared, setShared] = useState(fromAddress)
  const [state, setState] = useState(null) // see publish
  const publisher = useRef(null)
  const last = useRef(null) // { id, board } that the room has

  useEffect(() => {
    const onHash = () => { if (location.hash.startsWith('#join=')) setShared(fromAddress()) }
    addEventListener('hashchange', onHash)
    return () => removeEventListener('hashchange', onHash)
  }, [])

  useEffect(() => {
    if (!shared) return
    setState(null)
    const mine = publisher.current = publish({ ...shared, onState: setState })
    return () => { mine.leave(); publisher.current = null } // stop() takes the board out of the room, before this
  }, [shared])

  const text = board && JSON.stringify(board)
  useEffect(() => {
    if (!publisher.current) return
    if (!text && last.current?.id !== shared.id) return
    const next = text ? JSON.parse(text) : { ...last.current.board }
    if (!text && next.status === 'playing') next.status = 'paused' // the person went back to Home
    last.current = { id: shared.id, board: next }
    publisher.current.update(next)
  }, [text, shared])

  const host = useHost(shared?.room), reachable = useReachable(shared?.room)

  return {
    host, state: reachable ? state : reachable === false ? 'offline' : null, room: shared?.room ?? null,
    start: () => setShared(share(openRoom(true))),
    stop: () => { if (publisher.current) publisher.current.stop(); else takeOut(shared); endRoom(shared.room); save(null); setShared(null); setState(null) },
  }
}
