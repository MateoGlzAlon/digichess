// Fits the marked corners to the grid, or finds the board without them, off the main thread: it takes about half a second on a computer, more on a phone.
import { loadModel } from '../model/model.js'
import { findCorners } from './find-corners.js'
import { refineCorners } from './refine-corners.js'

let model

async function answer({ rgba, width, height, corners, position }) {
  const picture = new Uint8ClampedArray(rgba)
  postMessage(corners ? refineCorners(picture, width, height, corners) : await findCorners(picture, width, height, position, await (model ??= loadModel())))
}

onmessage = ({ data }) => { answer(data).catch(e => setTimeout(() => { throw e })) } // an error reaches worker.onerror
