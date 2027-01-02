#!/usr/bin/env node
// Measures how often src/corners/find-corners.js finds the board by itself, on labelled pictures (see src/model/README.md).
// Usage: node tools/measure/find.js [--take 150] [--list] [--finder path] [set.jsonl...]
// Each set is split: pictures of the initial position, and those of a game already started. --list: names of the pictures that fail.
import { execFile } from 'node:child_process'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { parseArgs, promisify } from 'node:util'
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads'
import * as ort from 'onnxruntime-web/wasm'
import { samplesDir } from './evaluate.js'

const INITIAL = 'b'.repeat(16) + '.'.repeat(32) + 'w'.repeat(16), CLOSE = 0.25 // of a square: the grid looks right
const size = corners => Math.sqrt(Math.abs(corners.reduce((sum, [x, y], i) => { const [a, b] = corners[(i + 1) % 4]; return sum + x * b - a * y }, 0) / 2)) / 8
const off = (a, b) => Math.max(...a.map((p, i) => Math.hypot(p[0] - b[i][0], p[1] - b[i][1])))
const turned = (corners, k) => corners.map((_, i) => corners[(i + k) % 4])

if (!isMainThread) {
  const { finder, root } = workerData
  const found = await import(finder), run = promisify(execFile)
  ort.env.wasm.numThreads = 1
  const session = await ort.InferenceSession.create(new Uint8Array(readFileSync(new URL('../../src/model/squares.onnx', import.meta.url))))
  const model = async (board, lean) => (await session.run({ board: new ort.Tensor('float32', board, [1, 3, 288, 288]), lean: new ort.Tensor('float32', lean, [1, 2, 12, 12]) })).squares.data
  parentPort.on('message', async ({ img, w, h, corners, sq, ...rest }) => {
    const { stdout } = await run('ffmpeg', ['-v', 'error', '-i', path.join(root, img), '-pix_fmt', 'rgba', '-f', 'rawvideo', '-'], { maxBuffer: 1e8, encoding: 'buffer' })
    const start = performance.now(), answer = await found.findCorners(new Uint8ClampedArray(stdout), w, h, sq.replaceAll('?', '.'), model), ms = performance.now() - start
    const errors = answer && [0, 1, 2, 3].map(k => off(turned(answer.corners, k), corners) / size(corners)), error = errors && Math.min(...errors)
    parentPort.postMessage({ img, ...rest, ms, error, found: !!answer?.sure, right: !!answer?.sure && error < CLOSE, guess: !!answer && error < CLOSE, side: !!answer && errors[0] === error, score: answer?.score })
  })
} else {
  const { values: opt, positionals } = parseArgs({ allowPositionals: true, options: { take: { type: 'string', default: '150' }, list: { type: 'boolean' }, finder: { type: 'string', default: 'src/corners/find-corners.js' } } })
  const root = path.join(samplesDir(), 'ai'), sets = positionals.length ? positionals : ['synth/val.jsonl', 'synth/train.jsonl', ...['asmr1', 'asmr2', 'asmr3', 'asmr4', 'asmr5', 'cam_example', 'knightvision_3s', 'real2', 'yt1', 'yt2', 'yt3', 'yt4', 'yt5'].map(n => `real/${n}.jsonl`)]
  const jobs = []
  for (const set of sets) {
    const all = readFileSync(path.join(root, set), 'utf8').trim().split('\n').map(line => JSON.parse(line)), real = set.startsWith('real')
    const start = all.filter(one => one.sq === INITIAL), later = all.filter(one => one.sq !== INITIAL)
    for (const [kind, list] of [['start', start], ['later', later]]) {
      const take = Math.min(list.length, real ? Math.ceil(opt.take / 15) : +opt.take)
      for (let i = 0; i < take; i++) jobs.push({ ...list[Math.floor((i + 0.5) * list.length / take)], name: `${real ? 'real' : set} ${kind}` })
    }
  }
  const results = [], queue = [...jobs]
  await Promise.all(Array.from({ length: 4 }, () => new Promise((done, fail) => { // four at once: the computer stays cool
    const worker = new Worker(new URL(import.meta.url), { workerData: { finder: path.resolve(opt.finder), root } })
    const next = () => { const job = queue.shift(); if (job) worker.postMessage(job); else { worker.terminate(); done() } }
    worker.on('message', one => { results.push(one); next() }).on('error', fail)
    next()
  })))
  const percent = (list, test) => `${Math.round(100 * list.filter(test).length / list.length)} %`
  console.log('| Pictures | How many | Right | Wrong | Not sure | Not sure, but right | White on its side | Median error | ms |\n| --- | --- | --- | --- | --- | --- | --- | --- | --- |')
  for (const name of new Set(jobs.map(j => j.name))) {
    const list = results.filter(r => r.name === name), right = list.filter(r => r.right), middle = (l, k) => l.map(r => r[k]).sort((a, b) => a - b)[l.length >> 1]
    console.log(`| ${name} | ${list.length} | ${percent(list, r => r.right)} | ${percent(list, r => r.found && !r.right)} | ${percent(list, r => !r.found)} | ${percent(list, r => !r.found && r.guess)} | ${right.length ? percent(right, r => r.side) : '-'} | ${right.length ? middle(right, 'error').toFixed(3) : '-'} | ${Math.round(middle(list, 'ms'))} |`)
  }
  if (opt.list) for (const r of results.filter(r => !r.right)) console.log(r.name, r.img, r.found ? 'wrong' : r.guess ? 'not sure' : 'nothing', r.error?.toFixed(2), r.score?.toFixed(2))
}
