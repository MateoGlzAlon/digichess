// Camera, video and analysis loop. No React here: the interface only receives events.
import { MAX_SPEED } from './speed.js'

const RATE = 8 // analyzed frames per second
const STEP = 1 / RATE
const FRAME_WIDTH = 640 // the size tools/evaluate.js measures; smaller videos are not enlarged
const SAFE_SPEED = 2 // Safari shows almost no pictures above it: one a second
const MAX_FROZEN = 4 // seconds of a file without a new picture before calling it damaged
const MAX_QUEUE = 8 // frames of a file waiting for the detector, about one second

const sleep = ms => new Promise(r => setTimeout(r, ms))

const once = (target, ok) => new Promise((resolve, reject) => {
  const done = e => {
    for (const type of [ok, 'error', 'abort']) target.removeEventListener(type, done)
    e.type === ok ? resolve() : reject(new Error(e.type))
  }
  for (const type of [ok, 'error', 'abort']) target.addEventListener(type, done)
})

async function seek(video, t) {
  if (video.error) throw new Error('video') // it already failed: no event will come
  const seeked = once(video, 'seeked')
  video.currentTime = t
  await seeked
}

// Time of the next displayed frame, or null if none arrives. A slow video takes longer to show it.
const nextFrame = video => new Promise(resolve => {
  const id = video.requestVideoFrameCallback?.((_, { mediaTime }) => { clearTimeout(timer); resolve(mediaTime) })
  const timer = setTimeout(() => { video.cancelVideoFrameCallback?.(id); resolve(null) }, 500 / Math.min(1, video.playbackRate))
})

export function closeSource(video) {
  video.srcObject?.getTracks().forEach(t => t.stop())
  if (video.src) URL.revokeObjectURL(video.src)
  video.srcObject = null
  video.style.width = '' // see layOutAgain
  video.removeAttribute('src')
  video.load()
}

// Safari on iPhone: when a camera turns its picture just after it opens, the picture is only laid out again if its box
// changes size, and two cameras with the same shape leave it stretched. One pixel less is enough, but Safari ignores
// what lasts less than about 350 ms.
// shortcut: no event tells that the picture turned, so it is done three times while the camera starts.
function layOutAgain(video, stream) {
  const change = (width, ms) => setTimeout(() => { if (video.srcObject === stream) video.style.width = width }, ms)
  for (const ms of [200, 1800, 3400]) {
    change('calc(100% - 1px)', ms)
    change('', ms + 800)
  }
}

// The phone names its cameras in its own language, and the app is in English.
// shortcut: only from Spanish, add other languages when someone needs them
const WORDS = [[/frontal|delantera/i, 'front'], [/trasera|posterior/i, 'back'], [/FaceTime HD/i, 'FaceTime HD'], [/iPhone/i, 'iPhone'], [/escritorio/i, 'desk view'],
  [/triple/i, 'triple'], [/dual|doble/i, 'dual'], [/ultra/i, 'ultra wide'], [/(?<!ultra )gran angular/i, 'wide'], [/tele/i, 'telephoto']]
export function cameraName(label, i) {
  if (label && !/c[áa]mara/i.test(label.normalize())) return label
  const words = WORDS.filter(([word]) => word.test(label)).map(([, name]) => name).join(' ')
  return words ? `${words[0].toUpperCase()}${words.slice(1)} camera` : `Camera ${i + 1}`
}

export async function openCamera(video, deviceId, signal, onEnded) {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: { ...(deviceId ? { deviceId: { exact: deviceId } } : { facingMode: { ideal: 'environment' } }), width: { ideal: 1920 }, height: { ideal: 1080 } },
  })
  if (signal.aborted) {
    stream.getTracks().forEach(t => t.stop())
    return
  }
  const [track] = stream.getVideoTracks()
  track.addEventListener('ended', () => { if (video.srcObject === stream) onEnded() })
  video.srcObject = stream
  await Promise.all([once(video, 'loadeddata'), video.play()])
  layOutAgain(video, stream)
  const cameras = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'videoinput')
  return {
    cameraId: track.getSettings().deviceId,
    cameras: cameras.map((c, i) => ({ id: c.deviceId, label: cameraName(c.label, i) })),
  }
}

export async function openFile(video, file) {
  const ready = once(video, 'loadeddata')
  video.src = URL.createObjectURL(file)
  video.play().then(() => video.pause(), () => {}) // Safari on iPhone loads no picture without play()
  await ready
  if (!video.videoWidth) throw new Error('no picture') // audio only
  video.pause()
  if (!Number.isFinite(video.duration)) await seek(video, 1e9) // webm recordings without a duration
  await seek(video, 0)
}

// Reads the current picture at the size the detector works with, and converts corners between both sizes.
function frameReader(video) {
  const w = video.videoWidth, h = video.videoHeight
  const canvas = document.createElement('canvas')
  const width = canvas.width = Math.min(FRAME_WIDTH, w)
  const height = canvas.height = Math.round(h * width / w)
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  ctx.imageSmoothingQuality = 'high'
  return {
    width,
    height,
    toFrame: ([x, y]) => [x * width / w, y * height / h],
    toVideo: ([x, y]) => [x * w / width, y * h / height],
    grab() {
      ctx.clearRect(0, 0, width, height)
      ctx.drawImage(video, 0, 0, width, height)
      return ctx.getImageData(0, 0, width, height).data.buffer
    },
    // Safari sometimes has no picture to draw yet right after a seek.
    async ready() {
      for (let i = 0; i < 50; i++) {
        ctx.clearRect(0, 0, 1, 1)
        ctx.drawImage(video, 0, 0, width, height)
        if (ctx.getImageData(0, 0, 1, 1).data[3]) return
        await sleep(20)
      }
    },
  }
}

// Fits the corners to the grid in the current picture, which must show the initial position.
// Resolves to { corners, flipped }: the same corners if there is no clear fit; flipped as in refineCorners.
export function refine(video, corners, signal) {
  const { width, height, toFrame, toVideo, grab } = frameReader(video)
  const worker = new Worker(new URL('../corners/refine-worker.js', import.meta.url), { type: 'module' })
  signal.addEventListener('abort', () => worker.terminate())
  return new Promise((resolve, reject) => {
    worker.onmessage = ({ data }) => {
      worker.terminate()
      resolve({ corners: data.confident ? data.corners.map(toVideo) : corners, flipped: data.flipped })
    }
    worker.onerror = e => { worker.terminate(); reject(new Error(e.message)) }
    const rgba = grab()
    worker.postMessage({ rgba, width, height, corners: corners.map(toFrame) }, [rgba])
  })
}

// Looks for the board, and calls onFound(corners) when it sees it clearly. Resolves when it stops looking: to the best guess, or null.
// In a video it also looks a little later, because hands can cover the board at the start. A camera can still move,
// so it goes on until `signal`, and gives up after `most` ms without seeing the board.
// position: as in findCorners. not: corners that were already found and were not right.
export async function find(video, { signal, position, not, most = 30000, onFound }) {
  const { width, height, toVideo, grab, ready } = frameReader(video), { src } = video
  const worker = new Worker(new URL('../corners/refine-worker.js', import.meta.url), { type: 'module' })
  const stopped = new Promise((_, reject) => {
    worker.onerror = e => reject(new Error(e.message))
    signal.addEventListener('abort', () => reject(new Error('abort')))
  })
  const look = async () => {
    const rgba = grab()
    worker.postMessage({ rgba, width, height, position }, [rgba])
    const found = await new Promise(resolve => { worker.onmessage = e => resolve(e.data) })
    return found && { ...found, corners: found.corners.map(toVideo) }
  }
  const near = (a, b) => !!b && a.every((p, i) => Math.hypot(p[0] - b[i][0], p[1] - b[i][1]) < video.videoWidth * 0.01)
  let best = null, until = performance.now() + most
  const watchCamera = async () => {
    for (let last; performance.now() < until;) {
      let still = false
      const found = document.hidden ? null : await look()
      if (signal.aborted) return
      if (found?.sure && !near(found.corners, not)) {
        until = performance.now() + 30000
        still = near(found.corners, last)
        if (!still) onFound(last = found.corners)
      } else if (found && !(best?.score >= found.score)) best = found
      await sleep(still ? 2500 : 500) // less work while nothing moves
    }
  }
  const searchFile = async () => {
    for (const t of [0, 1, 3].filter(t => !t || t < video.duration)) {
      if (performance.now() > until) return
      if (Math.abs(video.currentTime - t) > 0.1) { await seek(video, t); await ready() }
      const found = await look()
      if (signal.aborted) return
      if (found?.sure) return onFound(found.corners)
      if (found && !(best?.score >= found.score)) best = found
    }
  }
  try {
    await Promise.race([video.srcObject ? watchCamera() : searchFile(), stopped])
    return best?.corners ?? null
  } finally {
    worker.terminate()
    if (src && video.src === src && video.currentTime > 0.1) await seek(video, 0)
  }
}

// Returns { play, undo, look, clip, done }. `done` settles when the video ends or `signal` aborts.
// A file is analyzed from second `from`, where the board must already show `moves`.
// look(seconds) stops the analysis and shows that picture of a file; look(null) goes on where it was.
// clip(from, to) plays that stretch of a file while the analysis is stopped by look(), and resolves when it ends or something else is shown.
// onLimit(speed) tells that this browser cannot play the video faster than that.
// onReply receives { events, moves?, corners? } for each analyzed frame and each fix, in order. corners: only when the board slid.
export function analyze({ video, corners, moves, from = 0, signal, isWaiting, getSpeed, onLimit, onReply, onProgress }) {
  const { width, height, toFrame, toVideo, grab, ready } = frameReader(video)
  const worker = new Worker(new URL('../model/detector-worker.js', import.meta.url), { type: 'module' })
  signal.addEventListener('abort', () => worker.terminate())
  worker.postMessage({
    type: 'init',
    options: { width, height, corners: corners.map(toFrame) },
    moves,
  })

  // One frame at a time in the worker; the rest wait here, so a doubt stops the analysis at that exact frame.
  const queue = []
  let busy = false
  let looking = null
  let shown = null
  let clip = 0 // number of the stretch being played, 0 for none
  let over = false
  const pump = () => {
    if (busy || !queue.length || looking !== null || isWaiting()) return
    busy = true
    const frame = queue.shift()
    worker.postMessage(frame, [frame.rgba])
  }
  const capture = t => {
    queue.push({ type: 'push', rgba: grab(), t: t * 1000 })
    pump()
  }
  const failed = new Promise((_, reject) => {
    worker.onerror = e => reject(new Error(e.message || 'the detector could not start'))
  })
  worker.onmessage = ({ data }) => {
    if (signal.aborted) return
    if (data.type === 'push') busy = false
    onReply({ ...data, corners: data.corners?.map(toVideo) })
    if (signal.aborted) return
    if (data.type === 'push' && !video.srcObject) onProgress(data.t / 1000 / video.duration)
    pump()
  }

  // Live: while the detector is behind no frame is taken, so the next one is always the newest.
  async function camera() {
    const t0 = performance.now()
    while (!signal.aborted) {
      const start = performance.now()
      if (!busy && !isWaiting() && !document.hidden && video.readyState >= 2) capture((start - t0) / 1000)
      await sleep(Math.max(10, STEP * 1000 - (performance.now() - start)))
    }
  }

  const drained = async () => {
    while (!signal.aborted && (busy || queue.length)) {
      pump()
      await sleep(10)
    }
  }

  // Follows video time: plays the file and, if a stretch is missed, goes back and fills it in.
  // It starts slowly after every stop, because a fast start skips pictures, and lowers `top` if they are still missed.
  // Always seeking would be simpler, but with sparse keyframes each seek costs ~200 ms.
  async function file() {
    const end = video.duration
    if (video.error) { // analyzing again a damaged video: only loading it clears the error
      await new Promise((ok, fail) => {
        video.addEventListener('loadeddata', ok, { once: true })
        video.addEventListener('error', fail, { once: true })
        video.load()
      })
    }
    let last = from
    let frozen = 0
    let speed = 1
    let top = MAX_SPEED
    let draining = false
    const limit = () => { top = SAFE_SPEED; onLimit(top) }
    const jump = async t => {
      video.pause()
      speed = 1
      await seek(video, t)
      await ready()
      if (signal.aborted) return
      capture(t)
      last = t
    }
    await jump(from)
    while (!signal.aborted && (last < end || busy || queue.length || looking !== null)) {
      if (looking !== shown) {
        video.pause()
        speed = 1
        shown = looking
        await seek(video, shown ?? last)
        continue
      }
      if (clip) {
        await sleep(50)
        continue
      }
      if (looking !== null || isWaiting() || document.hidden) {
        video.pause()
        await sleep(50)
        continue
      }
      // The detector cannot follow: stopping again and again costs more than playing a little slower.
      if (queue.length >= MAX_QUEUE && !draining && speed > SAFE_SPEED) top = Math.max(SAFE_SPEED, speed * 0.8)
      draining = queue.length >= MAX_QUEUE || ((draining || last >= end) && (busy || queue.length > 0))
      if (draining) {
        video.pause()
        speed = 1
        pump()
        await sleep(10)
        continue
      }
      video.playbackRate = speed = Math.min(speed, top, getSpeed())
      if (!video.ended) video.play().catch(() => {}) // if it cannot play, it advances by seeking
      const t = video.ended ? end : await nextFrame(video)
      if (signal.aborted) return
      // Safari reports no error on a damaged video: time goes on without new pictures.
      // shortcut: a sound video with a picture frozen for longer also stops here, change it if one shows up
      frozen = t === null && !video.paused && !document.hidden ? frozen + STEP : 0
      if (frozen > MAX_FROZEN) {
        await drained()
        throw Object.assign(new Error('damaged video'), { damagedAt: Math.max(0, last - frozen) })
      }
      if (t === null) {
        if (speed > SAFE_SPEED && !video.ended && !document.hidden) limit()
        if (!video.ended && !document.hidden) await jump(Math.min(last + STEP, end))
      } else if (t === end || t - last > STEP * (getSpeed() > 1 ? 1.8 : 1.5)) { // more pictures than usual are a bonus: many videos do not have them
        if (speed > SAFE_SPEED && t - last > 1) limit()
        else if (speed > 1) top = Math.max(SAFE_SPEED, Math.min(top, getSpeed()) * 0.95)
        while (!signal.aborted && looking === null && !isWaiting() && queue.length < MAX_QUEUE && last < t) await jump(Math.min(last + STEP, t))
      } else if (Math.floor((t - from) / STEP + 0.01) > Math.floor((last - from) / STEP + 0.01)) {
        capture(t)
        last = t
        speed += 0.5
      }
    }
    video.pause()
  }

  // A damaged video: finish the frames already taken, so their moves are kept, and say where it broke.
  const damaged = async e => {
    if (!video.error) throw e
    const time = video.currentTime
    await drained()
    throw Object.assign(new Error('damaged video'), { damagedAt: time })
  }

  const awake = keepAwake(video, signal)
  return {
    play: (san, ply) => worker.postMessage({ type: 'play', san, ply }),
    undo: () => worker.postMessage({ type: 'undo' }),
    look(time) {
      if (clip) { clip = 0; video.pause() }
      looking = time
      if (over) video.currentTime = time ?? video.duration
    },
    async clip(from, to) {
      const mine = clip = Math.random()
      looking = shown = to // where it stays afterwards
      const playing = () => clip === mine && !signal.aborted
      try {
        video.pause()
        video.playbackRate = 1
        await seek(video, from)
        if (playing()) await video.play()
        while (playing() && !video.paused && video.currentTime < to) await sleep(30)
      } catch { /* it cannot play: the picture of the end is shown */ }
      if (!playing()) return
      clip = 0
      video.pause()
      video.currentTime = to
    },
    done: Promise.race([video.srcObject ? camera() : file().catch(damaged), failed]).finally(() => { over = true; awake() }),
  }
}

// Keeps the screen on during analysis; the browser drops the lock when switching apps, so ask again.
function keepAwake(video, signal) {
  let lock = null, over = false
  const ask = async () => {
    if (document.hidden) return
    if (video.srcObject) video.play().catch(() => {})
    try {
      lock = await navigator.wakeLock?.request('screen')
      if (over) lock?.release()
    } catch { /* low battery or unsupported */ }
  }
  const release = () => {
    over = true
    document.removeEventListener('visibilitychange', ask)
    lock?.release()
  }
  document.addEventListener('visibilitychange', ask)
  signal.addEventListener('abort', release)
  ask()
  return release
}
