import { useEffect, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { CalibrationActions, CalibrationHelp } from './corners/Calibration.jsx'
import { cornersFromUrl, orderCorners, turnCorners, validCorners } from './corners/corners.js'
import Overlay from './corners/Overlay.jsx'
import Board from './game/Board.jsx'
import { chessAt, loadGame, newGame, replaceMove, saveGame, turnText } from './game/game.js'
import Game from './game/Game.jsx'
import { allPgn, deleteGame, editGame, gamesFromPgn, importGames, loadGames, openGame } from './game/library.js'
import example from './home/example.mp4'
import Home from './home/Home.jsx'
import { useSharing } from './live/useSharing.js'
import { nice } from './share/address.js'
import Share from './share/Share.jsx'
import Dialog from './ui/Dialog.jsx'
import Grip, { useSizes } from './ui/Grip.jsx'
import Header from './ui/Header.jsx'
import Icon from './ui/Icon.jsx'
import { isBusy } from './ui/keys.js'
import { useMoveSound, useSignal } from './ui/sound.js'
import { useBack } from './ui/useBack.js'
import { useKeepFocus } from './ui/useKeepFocus.js'
import { analyze, closeSource, find, openCamera, openFile, refine } from './video/capture.js'
import { MAX_SPEED } from './video/speed.js'
import Speed from './video/Speed.jsx'

const HIDDEN = 10000 // ms of video without a calm board or a new move before saying so; hands take up to 7.5 s in the samples

// The example is a synthetic video, so there is no permission to ask for. Its corners are already marked.
const EXAMPLE = { url: example, corners: [[292.8, 91.7], [687.3, 116.2], [712.6, 503.2], [183.7, 458.8]] }

const clock = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`

export default function App() {
  const [screen, setScreen] = useState('home') // home | calibrate | game
  const [source, setSource] = useState(null) // camera | file
  const [size, setSize] = useState(null)
  const [corners, setCorners] = useState([])
  const [refining, setRefining] = useState(false)
  const proposed = useRef(null) // the last corners that the app found by itself
  const notes = useRef([]) // { san, note } of each move, for when a video is analyzed again
  const [searching, setSearching] = useState(false) // the app is looking for the board in the picture; 'asked': with the button
  const [rough, setRough] = useState(false) // the app placed the corners: they still have to be dragged and fitted
  const [opening, setOpening] = useState(null) // camera | file | example, while it opens
  const [resume, setResume] = useState(false) // go on with the current game instead of a new one; 'saved': its position is still to be confirmed
  const [adding, setAdding] = useState(false) // a move is being made by hand on the digital board
  const [question, setQuestion] = useState(null) // { title, text, action, onYes } waiting for a confirmation
  const [game, setGame] = useState(loadGame)
  const [games, setGames] = useState(loadGames) // the earlier ones
  const [note, setNote] = useState('') // good news, such as the games that were imported
  const [status, setStatus] = useState({ state: 'saved', text: '' })
  const [view, setView] = useState(null) // number of moves on the digital board; null: all, also the new ones
  const [at, setAt] = useState(null) // second of the video shown while looking back; the analysis waits
  const [lost, setLost] = useState(false) // the real board does not match the game
  const [paused, setPaused] = useState(false)
  const [speed, setSpeed] = useState(1) // of a video, from MIN_SPEED to MAX_SPEED; slower if this device cannot keep up
  const [limit, setLimit] = useState(MAX_SPEED) // the fastest this browser can play the open video
  const [error, setError] = useState('')
  const [cameras, setCameras] = useState({ cameras: [], cameraId: '' })

  const [flipped, setFlipped] = useState(false) // the digital board, seen from Black's side
  const [sharing, setSharing] = useState(false) // the Share window is open
  const [showSaved, setShowSaved] = useState(false) // the room also sees this saved game, because it was shared from here
  const [names, setNames] = useState({ white: '', black: '' }) // of the next game, for the room
  const [dropping, setDropping] = useState(false) // a file is held over the page
  const sizes = useSizes() // of the video and the digital board

  const main = useRef(null)
  const video = useRef(null)
  const progress = useRef(null)
  const time = useRef(null)
  const analyzed = useRef(0) // part of the video already analyzed, from 0 to 1
  const detector = useRef(null)
  const hidden = useRef(null) // { moving, ms, t, told }: for how long the board has not been seen
  const example = useRef(false) // the open video is the example: its game is neither saved nor shown in the room
  const task = useRef(null) // AbortController of the opening or analysis in progress
  const fitting = useRef(null) // AbortController of the corner fit in progress
  const grid = useRef(null) // the corners now, which can move while a question is open
  grid.current = corners
  const wait = useRef({ paused: false, adding: false, speed: 1 }) // read by the loop without going through render
  const list = useRef(game.moves) // the same as game.moves, also between two renders
  list.current = game.moves
  const slides = useRef([]) // { t, corners }: where the board was from each second of the analysis in progress

  useEffect(() => {
    const el = video.current
    return () => { stopTask(); fitting.current?.abort(); closeSource(el) }
  }, [])

  useEffect(() => {
    if (game.fresh || game.example) return // the saved game is only replaced by the first move
    try { saveGame(game) } catch {
      setError('This browser cannot save the game. Download the PGN before closing.')
    }
  }, [game])

  // Another tab of the app has saved something.
  useEffect(() => {
    const onStorage = () => {
      setGames(loadGames())
      const now = loadGame()
      setGame(g => screen === 'home' || (!source && now.id === g.id) ? now : g) // an old copy would replace the longer one
    }
    addEventListener('storage', onStorage)
    return () => removeEventListener('storage', onStorage)
  }, [screen, source])

  useEffect(() => { scrollTo(0, 0) }, [screen])
  useEffect(() => { if (error) scrollTo(0, 0) }, [error]) // it is shown at the top
  useKeepFocus(main)

  const stopTask = () => task.current?.abort()
  const newTask = () => {
    stopTask()
    task.current = new AbortController()
    return task.current.signal
  }
  const changePaused = value => { wait.current.paused = value; setPaused(value) }
  const changeSpeed = value => { wait.current.speed = value; setSpeed(value) }
  // The detector does not know when the moves it was given were played, so those keep their time. It does know which are doubtful.
  const keepTimes = (old, moves) => {
    let n = 0
    while (n < moves.length && old[n]?.san === moves[n].san && old[n]?.fen === moves[n].fen) n++
    return [...old.slice(0, n).map(({ doubt, ...m }, i) => moves[i].doubt ? { ...m, doubt: true } : m), ...moves.slice(n)]
  }
  const setMoves = value => {
    const moves = list.current = keepTimes(list.current, value).map((m, i) => m.note === undefined && notes.current[i]?.san === m.san && m.san ? { ...m, note: notes.current[i].note } : m)
    setGame(g => ({ ...g, moves, fresh: false }))
  }
  const showTime = value => {
    if (!progress.current) return
    const { duration } = video.current
    progress.current.value = value
    progress.current.style.setProperty('--analyzed', analyzed.current)
    const text = time.current.textContent = `${clock(value * duration)} / ${clock(duration)}`
    time.current.style.minWidth = `min(${text.length * 0.54}em, 100%)` // the digits of the font have different widths, and the line would shake
  }

  function goHome(message = '') {
    stopTask()
    fitting.current?.abort()
    closeSource(video.current)
    detector.current = null
    setLost(false)
    setView(null)
    setAt(null)
    setSource(null)
    setOpening(null)
    setGame(g => g.fresh || g.example ? loadGame() : g)
    setGames(loadGames())
    setShowSaved(false)
    setNote('')
    setError(message)
    setScreen('home')
  }

  const goBack = useBack(screen !== 'home', () => { setSharing(false); setQuestion(null); goHome() })

  // ---- open camera or file

  // known: the corners, if they are known. false: another camera, which sees the board from elsewhere.
  function sourceReady(kind, goOn, known) {
    const next = [video.current.videoWidth, video.current.videoHeight]
    const fromUrl = cornersFromUrl(location.search)
    const reuse = kind === 'camera' && known !== false && String(game.size) === String(next)
    const initial = fromUrl ?? (reuse ? game.corners : known || [])
    setSource(kind)
    setSize(next)
    setResume(goOn)
    setOpening(null)
    setRough(false)
    changeCorners(initial)
    if (fromUrl) start(kind, initial, goOn)
    else {
      setScreen('calibrate')
      if (kind === 'camera' || !initial?.length) findBoard({ moves: kind === 'camera' && goOn ? game.moves : [] })
    }
  }

  async function chooseCamera(deviceId, goOn) {
    if (!navigator.mediaDevices) {
      return setError('Browsers only allow the camera on secure pages. Open the address that starts with https:// instead.')
    }
    setError('')
    setOpening('camera')
    fitting.current?.abort()
    if (deviceId) { // the list shows the new one at once
      setCameras(all => ({ ...all, cameraId: deviceId }))
      changeCorners([])
    }
    example.current = false
    const signal = newTask()
    closeSource(video.current)
    try {
      const found = await openCamera(video.current, deviceId, signal, () =>
        setError('The camera was disconnected. Go back to Home and open it again; your game is saved.'))
      if (signal.aborted) return
      setCameras(found)
      sourceReady('camera', goOn, deviceId ? false : undefined)
    } catch (e) {
      if (signal.aborted) return
      goHome(e.name === 'NotAllowedError' ? 'Camera access is blocked. Allow it in the browser settings and try again.'
        : e.name === 'NotFoundError' ? 'No camera found.'
        : e.name === 'NotReadableError' ? 'The camera is busy. Close any other app that is using it and try again.'
        : `Cannot open the camera (${e.name}).`)
    }
  }

  async function chooseFile(file, corners, kind = 'file') {
    setError('')
    setOpening(kind)
    example.current = kind === 'example'
    setLimit(MAX_SPEED)
    const signal = newTask()
    closeSource(video.current)
    try {
      await openFile(video.current, typeof file === 'function' ? await file(signal) : file)
      if (!signal.aborted) sourceReady('file', false, corners)
    } catch {
      if (!signal.aborted) goHome(kind === 'example' ? 'The example could not be loaded. Check the connection and try again.' : 'This browser cannot read that video. Try Chrome or Safari, or convert it to MP4 (H.264).')
    }
  }

  const openExample = () => chooseFile(async signal => {
    const answer = await fetch(EXAMPLE.url, { signal })
    if (!answer.ok) throw new Error('example')
    return answer.blob()
  }, EXAMPLE.corners, 'example')

  // ---- corners

  // A change by hand always wins over a fit still in progress.
  function changeCorners(value) {
    fitting.current?.abort()
    setRefining(false)
    setSearching(false)
    setCorners(value)
    if (Array.isArray(value) && value.length < 4) setRough(false)
  }

  // Until the person moves a corner or starts. The corners it finds are only a proposal, like those that are marked.
  // not: corners that were found and are wrong. asked: with the button, so it always ends with four corners to drag.
  async function findBoard({ not, asked, moves = source === 'camera' && resume ? game.moves : [] } = {}) {
    fitting.current?.abort()
    const { signal } = fitting.current = new AbortController()
    setSearching(asked ? 'asked' : true)
    let seen = false, guess = null
    const onFound = found => {
      seen = true
      proposed.current = found
      setCorners(found)
      setSearching(false)
    }
    const position = chessAt(moves).board().flat().map(p => p?.color ?? '.').join('')
    try { guess = await find(video.current, { signal, position, not, onFound, most: asked ? 3000 : undefined }) } catch (e) { if (!signal.aborted) console.error(e) }
    if (signal.aborted) return
    flushSync(() => {
      setSearching(false)
      if (!asked || seen) return
      const [w, h] = size, r = Math.min(w, h) * 0.35
      setCorners(guess ?? [[-r, -r], [r, -r], [r, r], [-r, r]].map(([x, y]) => [w / 2 + x, h / 2 + y]))
      setRough(true)
    })
    if (asked && !seen) document.querySelector('.corner')?.focus()
  }

  // A camera may have moved since the board was found, so it is looked for again.
  function clearCorners() {
    const old = proposed.current
    changeCorners([])
    if (source === 'camera') findBoard({ not: old })
  }

  // Only the initial position can be fitted: the first frame of a video, or the camera before the first move.
  // After going to 0, Chrome may report 0.0001.
  const canFit = () => source === 'file' ? video.current.currentTime < 0.1 : !(resume && game.moves.length)

  // The four corners are marked, in any order: sort them, snap them to the grid and turn them so that White is on ranks 1 and 2.
  async function completeCorners(points) {
    const marked = orderCorners(points, !canFit() && String(game.size) === String(size) && validCorners(game.corners) ? game.corners : null)
    changeCorners(marked)
    setRough(false)
    if (!validCorners(marked) || !canFit()) return
    const { signal } = fitting.current = new AbortController()
    setRefining(true)
    try {
      const fit = await refine(video.current, marked, signal)
      if (signal.aborted) return
      setCorners(turnCorners(fit.corners, (fit.flipped ?? 0) / 90))
    } catch (e) { console.error(e) } // the marked corners still work
    if (!signal.aborted) setRefining(false)
  }

  // ---- analysis

  // The detector believes the position it is given, so a board set up differently would mix two games.
  function askToStart() {
    const go = () => start(source, grid.current, resume)
    if (resume !== 'saved' || !game.moves.length) return go()
    setQuestion({ title: 'Are the real pieces placed like this?', text: 'If not, set them up like this first.', moves: game.moves, action: 'Yes, continue', onYes: go })
  }

  function start(kind, points, goOn) {
    const { videoWidth, videoHeight } = video.current
    const { white, black, whiteElo, blackElo, result } = game
    const base = !goOn ? { ...newGame(), ...room.room && names, fresh: true }
      : kind === 'camera' ? game : { ...newGame(), id: game.id, white, black, whiteElo, blackElo, result, fresh: true } // a video starts again
    setResume(true)
    changePaused(false)
    run(kind, { ...base, example: example.current || undefined, corners: points, size: [videoWidth, videoHeight] })
  }

  // Analyzes from second `from`, when the real board already shows the moves of `base`.
  function run(kind, base, from = 0) {
    stopTask()
    fitting.current?.abort() // the corners stay as they are now
    if (base.id !== game.id) notes.current = []
    else game.moves.forEach(({ san, note }, i) => { if (note !== undefined) notes.current[i] = { san, note } })
    // A new analysis starts where the board was at that moment
    slides.current = from ? slides.current.filter(s => s.t <= from) : []
    if (!slides.current.length) slides.current = [{ t: 0, corners: base.corners }]
    setCorners(slides.current.at(-1).corners)
    list.current = base.moves
    setGame(base)
    setView(null)
    setAt(null)
    setError('')
    setLost(false)
    setStatus({ state: 'stable', text: '' })
    hidden.current = { moving: false, ms: 0, t: from * 1000, told: false }
    setScreen('game')
    const { signal } = task.current = new AbortController()
    const fail = e => {
      if (signal.aborted) return
      console.error(e)
      setStatus({ state: 'error', text: 'Analysis stopped' })
      setError(e.damagedAt == null ? 'An error stopped the analysis. Your moves are saved; press Recalibrate to start again.'
        : `The video is damaged at ${clock(e.damagedAt)}, so the analysis stopped there. The moves up to that point are saved.`)
    }
    try {
      detector.current = analyze({
        video: video.current,
        corners: slides.current.at(-1).corners,
        moves: base.moves,
        from,
        signal,
        isWaiting: () => wait.current.paused || wait.current.adding,
        getSpeed: () => wait.current.speed,
        onLimit: value => { setLimit(value); changeSpeed(value) },
        onReply,
        onProgress: value => {
          analyzed.current = value
          showTime(value)
        },
      })
      detector.current.done.then(() => { if (!signal.aborted) setStatus({ state: 'finished', text: 'Video finished' }) }, fail)
    } catch (e) { fail(e) }
  }

  // The board slid on the table: the grid goes with it.
  function onSlide(t, corners) {
    slides.current.push({ t: t / 1000, corners })
    setCorners(corners)
    if (video.current.srcObject) setGame(g => ({ ...g, corners })) // the next analysis of this camera starts here
  }

  function onReply({ type, t, events, moves, corners }) {
    if (corners) onSlide(t, corners)
    if (type === 'push') watchHidden(t, events)
    if (moves) setMoves(moves)
    if (events.some(e => e.type === 'lost')) setLost(true)
    else if (moves && !events.some(e => e.type === 'doubt')) setLost(false)
  }

  // Hands come and go all the time, and moves are found under them: only a long time without seeing the board matters.
  function watchHidden(t, events) {
    const h = hidden.current
    for (const e of events) if (e.type === 'state') h.moving = e.state === 'moving'
    h.ms = h.moving && !events.some(e => e.type === 'move') ? h.ms + Math.min(t - h.t, 1000) : 0 // a pause does not count
    h.t = t
    const told = h.ms > HIDDEN
    if (told !== h.told) setStatus(told ? { state: 'hidden', text: 'Cannot see the board' } : { state: 'stable', text: '' })
    h.told = told
  }

  function calibrate() {
    stopTask()
    if (source === 'file') setCorners(game.corners) // the video starts again
    detector.current = null
    setLost(false)
    setView(null)
    setAt(null)
    setScreen('calibrate')
    if (source === 'camera') findBoard() // it may have moved
  }

  function recalibrate() {
    if (source === 'camera' || !game.moves.length) return calibrate()
    setQuestion({ title: 'Analyze the video again?', text: 'It starts from the beginning and the moves found so far are deleted.', action: 'Start again', onYes: calibrate })
  }

  // Rotating the phone changes the video size, so the corners no longer apply. Some cameras also change it just after they open.
  function onVideoResize() {
    const { videoWidth, videoHeight } = video.current
    if (source !== 'camera' || opening || !videoWidth || (videoWidth === size[0] && videoHeight === size[1])) return
    setSize([videoWidth, videoHeight])
    changeCorners([])
    if (screen === 'calibrate') return findBoard()
    calibrate()
    setError('The picture rotated. Check the corners again; your game is still saved.')
  }
  useEffect(() => { if (!opening && video.current) onVideoResize() }, [opening]) // it can have changed while it opened

  // ---- looking back

  // Shows the board after `ply` moves and, in a video, the picture of that moment. The moves found later stay.
  function lookAt(ply, seconds) {
    const last = ply >= game.moves.length
    if (source !== 'file') return setView(last ? null : ply)
    const to = seconds ?? (last ? null : (game.moves[ply - 1]?.t ?? 0) / 1000)
    setView(to === null ? null : ply)
    setAt(to)
    detector.current?.look(to)
    showTime(to === null ? analyzed.current : to / video.current.duration)
  }

  // Plays the seconds of the video in which a move was made, and stays at the end of them.
  function watch(ply) {
    const [before, t] = [game.moves[ply - 2]?.t ?? 0, game.moves[ply - 1]?.t ?? 0].map(ms => ms / 1000)
    lookAt(ply, t)
    detector.current?.clip(Math.max(0, t - 10, Math.min(before - 0.5, t - 3)), t)
  }

  function onSeek(value) {
    if (value >= analyzed.current) return lookAt(game.moves.length)
    const seconds = value * video.current.duration
    const next = game.moves.findIndex(m => m.t > seconds * 1000)
    lookAt(next < 0 ? game.moves.length : next, seconds)
  }

  // The board goes back to before move number `n`, to make another one. With `stay`, the picture stays too.
  function changeMove(n, stay) {
    lookAt(n, stay && at !== null ? at : (game.moves[n - 1].t ?? 0) / 1000)
    setView(n - 1)
  }

  function goOnFromHere() {
    const kept = game.moves.slice(0, view), later = game.moves.length - kept.length
    // Not from `at`: a hand could be making the next move then, and the detector would take it as already made.
    const from = (kept.at(-1)?.t ?? 0) / 1000
    const go = () => {
      changePaused(false)
      run(source, { ...game, moves: kept }, from)
    }
    if (!later) return go()
    setQuestion({
      title: `Analyze again from ${clock(from)}?`, action: 'Analyze again', onYes: go,
      text: `The ${later === 1 ? 'move' : `${later} moves`} after this point will be deleted and looked for again.`,
    })
  }

  // ---- corrections

  // The analysis is well past the last move, so later ones may have been missed.
  const leftBehind = () => analyzed.current * (video.current.duration || 0) - game.moves.at(-1).t / 1000 > 3

  // `ply`: moves before this one. While looking back it replaces all the later ones, which are looked for again.
  function play(san, ply = game.moves.length) {
    const redo = at !== null && ply === game.moves.length - 1 && status.state !== 'error' && !leftBehind()
    if (redo) { // the detector keeps what it has learnt of the board, which a new one could not
      detector.current.undo()
      setAt(null)
      detector.current.look(null)
      showTime(analyzed.current)
    } else if (at !== null) {
      const { from, to } = chessAt(game.moves, ply).move(san)
      const t = Math.min(at * 1000, game.moves[ply]?.t ?? Infinity) // the moment of the move it replaces
      return run(source, { ...game, moves: [...game.moves.slice(0, ply), { san, from, to, t }] }, t / 1000)
    } else if (ply < game.moves.length) return replace(san, ply)
    setView(null)
    if (detector.current) detector.current.play(san, ply)
    else {
      const { from, to } = chessAt(game.moves).move(san)
      setMoves([...game.moves, { san, from, to }])
    }
    setLost(false)
  }

  // Another move in a saved game or with the camera, where the later ones cannot be looked for again.
  function replace(san, ply) {
    const moves = replaceMove(game.moves, ply, san), lost = game.moves.length - moves.length
    const go = () => {
      if (detector.current) run(source, { ...game, moves })
      else setMoves(moves)
      setView(ply + 1 < moves.length ? ply + 1 : null)
    }
    if (!lost) return go()
    lookAt(ply + 1)
    setQuestion({
      title: `Change it to ${san}?`, action: 'Change it', onYes: go,
      text: `The last ${lost === 1 ? 'move is' : `${lost} moves are`} not possible after ${san}, so ${lost === 1 ? 'it' : 'they'} will be deleted.`,
    })
  }

  // The person has looked at a doubtful move, and it is the one that was played.
  function trust(ply) {
    const moves = list.current = list.current.map((m, i) => i === ply - 1 ? { ...m, sure: true } : m)
    setGame(g => ({ ...g, moves }))
  }

  // A note about the move number `ply`, which goes into the PGN.
  function write(ply, note) {
    const moves = list.current = list.current.map((m, i) => i === ply - 1 ? { ...m, note } : m)
    setGame(g => ({ ...g, moves }))
  }

  function undo() {
    // If the video went on after this move, stay at its moment: what came later has to be looked for again.
    if (source === 'file' && at === null && leftBehind()) {
      const { t } = game.moves.at(-1)
      setView(game.moves.length - 1)
      setAt(t / 1000)
      detector.current?.look(t / 1000)
      showTime(t / 1000 / video.current.duration)
    }
    if (detector.current) detector.current.undo()
    else setMoves(game.moves.slice(0, -1))
    setLost(false)
  }

  function openSaved() {
    goHome() // in case the camera is still opening
    setStatus({ state: 'saved', text: 'Saved game' })
    setScreen('game')
  }

  function deleteSaved() {
    askToDelete(game, () => setGame(newGame()))
  }

  // ---- earlier games

  function askToDelete({ id }, then) {
    setQuestion({ title: 'Delete the saved game?', text: 'It cannot be recovered.', action: 'Delete', onYes: () => { deleteGame(id); setGames(loadGames()); then?.() } })
  }

  function editEarlier(id, details) {
    try { editGame(id, details) } catch { setError('The changes could not be saved: the browser has no room left.') }
    setGames(loadGames())
  }

  function openEarlier({ id }) {
    try {
      if (!game.fresh) saveGame(game) // the last time it may have failed
      const found = openGame(id) // the current one takes its place in the list
      if (!found) return goHome('That game is not saved any more.')
      openSaved()
      setGame(found)
    } catch { setError('There is no space left in this browser. Export and delete some games first.') }
  }

  // Of a file or, with `pasted`, of a text.
  async function importPgn(file, pasted) {
    setNote('')
    setError('')
    try {
      const { games, skipped } = gamesFromPgn(pasted ?? await file.text())
      if (!games.length) return setError(`There are no games in that ${pasted ? 'text' : 'file'} that Board2PGN can read.`)
      const added = importGames(games), known = games.length - added
      setGames(loadGames())
      setNote([`${added === 1 ? '1 game' : `${added} games`} imported`, known && `${known} already here`, skipped && `${skipped} could not be read`].filter(Boolean).join(', '))
    } catch { setError('The games could not be saved: there is no space left in this browser.') }
  }

  function exportAll() {
    const url = URL.createObjectURL(new Blob([allPgn([...game.moves.length ? [game] : [], ...games])], { type: 'application/x-chess-pgn' }))
    Object.assign(document.createElement('a'), { href: url, download: 'board2pgn-games.pgn' }).click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  const changeDetails = details => setGame(g => ({ ...g, ...details }))

  const turn = useMemo(() => turnText(chessAt(game.moves)), [game.moves])
  const over = ['finished', 'error'].includes(status.state)

  const { white, black, result, date, moves } = game
  const showing = screen === 'game' && !!(source && !game.example || showSaved)
  const room = useSharing(showing ? {
    game: game.id,    white, black, result, date, status: over ? 'finished' : paused ? 'paused' : 'playing',
    moves,
  } : null)
  useMoveSound(moves, game.id + source)
  useSignal('finished', status.state === 'finished')
  useSignal('lost', lost)

  useEffect(() => {
    document.title = screen === 'game' && source ? `${over ? status.text : paused ? 'Paused' : turn} · Board2PGN` : 'Board2PGN'
  }, [screen, source, over, paused, turn])

  useEffect(() => {
    if (screen !== 'game' || !source) return
    const onKey = e => {
      if (e.key !== ' ' || isBusy(e, true) || (at === null ? over : !view)) return
      e.preventDefault()
      if (at !== null) return watch(view)
      changePaused(!wait.current.paused)
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  })

  // A video can be dropped anywhere on the first screen.
  const drop = screen === 'home' && !opening && {
    onDragOver: e => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setDropping(true) } },
    onDragLeave: e => { if (!e.currentTarget.contains(e.relatedTarget)) setDropping(false) },
    onDrop: e => {
      e.preventDefault()
      setDropping(false)
      const [file] = e.dataTransfer.files
      if (file) openAny(file)
    },
  }
  const openAny = file => /\.pgn$/i.test(file.name) ? importPgn(file) : chooseFile(file)

  const shown = at !== null ? { state: 'paused', text: 'Looking back' }
    : adding && source === 'file' ? { state: 'moving', text: 'Waiting for your move' }
    : over ? status
    : paused ? { state: 'paused', text: 'Paused' }
    : { state: status.state, text: status.text || turn }

  return (
    <div className="app" data-screen={screen} data-source={source ?? 'none'} data-shape={size && size[0] > size[1] ? 'wide' : 'tall'} data-dropping={dropping || undefined} {...drop}>
      <Header>
        {screen === 'game' && <button id="open-share" onClick={() => setSharing(true)} data-live={room.room && showing ? room.state ?? 'connecting' : undefined}><Icon name="share" /><span>{room.room && showing ? nice(room.room) : 'Share'}</span></button>}
        {screen !== 'home' && <button id="go-home" onClick={goBack}><Icon name="back" />Home</button>}
      </Header>
      <main ref={main} tabIndex={-1}>
        {error && <p id="error" role="alert">{error}</p>}
        {screen === 'home' && (
          <Home game={game} games={games} note={note} room={room} names={names} onNames={setNames} opening={opening} onCamera={() => chooseCamera()} onResume={() => chooseCamera(undefined, 'saved')} onCancel={() => goHome()}
            onFile={file => chooseFile(file)} onExample={openExample} onOpen={openSaved} onDelete={deleteSaved}
            onOpenGame={openEarlier} onEditGame={editEarlier} onDeleteGame={askToDelete} onImport={importPgn} onExport={exportAll} />
        )}
        <div id="work" {...sizes.props}>
          {/* The video stays mounted on every screen: it is the source of the analysis. */}
          <div id="source">
            {screen === 'calibrate' && (
              <CalibrationHelp corners={corners} searching={searching} rough={rough} refining={refining} {...cameras} source={source} onCamera={id => chooseCamera(id, resume)} />
            )}
            <div id="stage" style={size && { '--ratio': size[0] / size[1] }}>
              <video id="video" ref={video} muted playsInline preload="auto" onResize={onVideoResize} />
              {size && screen !== 'home' && <Overlay size={size} corners={corners} editing={screen === 'calibrate'} onChange={changeCorners} onComplete={completeCorners} />}
              {screen === 'game' && source && <Grip of="stage" name="video" sizes={sizes} />}
            </div>
            {screen === 'calibrate' && (
              <CalibrationActions corners={corners} setCorners={changeCorners} onClear={clearCorners} onFind={() => findBoard({ asked: true })} searching={searching} refining={refining} rough={rough} onFit={() => completeCorners(corners)} onStart={askToStart} />
            )}
            {screen === 'game' && source && (
              <div id="controls">
                <p id="status" role="status" data-state={shown.state}>{shown.text}</p>
                {source === 'file' && (
                  <div id="timeline">
                    <input type="range" id="progress" ref={progress} min="0" max="1" step="0.002" defaultValue="0" aria-label="Position in the video"
                      title="Drag to go back in the video" onChange={e => onSeek(+e.target.value)} />
                    <span ref={time} />
                  </div>
                )}
                <div className="row">
                  {at !== null ? <button id="go-on" className="primary" title="Analyze again from here" onClick={goOnFromHere}><Icon name="play" /><span>Go on</span></button>
                    : <button id="pause" title={paused ? 'Resume' : 'Pause'} disabled={over} onClick={() => changePaused(!paused)}><Icon name={paused ? 'play' : 'pause'} /><span>{paused ? 'Resume' : 'Pause'}</span></button>}
                  {source === 'file' && (
                    <>
                      <Speed value={speed} max={limit} onChange={changeSpeed} />
                      {at !== null ? <button id="watch" title="See this move again" disabled={!view} onClick={() => watch(view)}><Icon name="again" /><span>See again</span></button>
                        : <button id="fastest" aria-pressed={speed === limit} title="Analyze the whole video as fast as possible"
                          onClick={() => changeSpeed(speed === limit ? 1 : limit)}><Icon name="fast" /><span>Fastest</span></button>}
                    </>
                  )}
                  <button id="recalibrate" title="Recalibrate" onClick={recalibrate}><Icon name="corners" /><span>Recalibrate</span></button>
                </div>
              </div>
            )}
          </div>
          {screen === 'game' && (
            <Game game={game} sizes={sizes} turn={source ? null : turn} done={!source || over} lost={lost} view={view} lookingBack={at !== null} onView={lookAt} onMove={(ply, again) => again && source === 'file' ? watch(ply) : lookAt(ply, (game.moves[ply - 1].t ?? 0) / 1000)} onChange={changeMove} onKeep={() => lookAt(view + 1, at ?? undefined)}
              flipped={flipped} onFlip={() => setFlipped(!flipped)}
              onAdding={value => { wait.current.adding = value && source === 'file'; setAdding(value) }} onPlay={play} onTrust={trust} onNote={write} onUndo={undo}
              onDismiss={() => setLost(false)} onDetails={changeDetails} />
          )}
        </div>
      </main>
      {sharing && <Dialog closable title="Share the game" onClose={() => setSharing(false)}><Share game={game} ply={Math.min(view ?? moves.length, moves.length)} flipped={flipped} onDetails={changeDetails} sharing={{ ...room, showing, start: () => { setShowSaved(true); if (!room.room) room.start() } }} /></Dialog>}
      {question && (
        <Dialog title={question.title} onClose={() => setQuestion(null)}>
          <p>{question.text}</p>
          {question.moves && <Board moves={question.moves} ply={question.moves.length} />}
          <form method="dialog" className="even">
            <button id="confirm-cancel">Cancel</button>
            <button id="confirm-ok" className="primary" onClick={question.onYes}>{question.action}</button>
          </form>
        </Dialog>
      )}
    </div>
  )
}
