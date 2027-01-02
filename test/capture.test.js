import test from 'node:test'
import assert from 'node:assert/strict'
import { cameraName } from '../src/video/capture.js'

test('the cameras of a phone in Spanish have English names', () => {
  const names = ['Cámara trasera', 'Cámara frontal', 'Cámara trasera ultra gran angular', 'Cámara trasera con teleobjetivo', 'Cámara trasera dual con gran angular', 'Cámara FaceTime HD', 'Ca\u0301mara trasera', 'Cámara', '']
  assert.deepEqual(names.map(cameraName), ['Back camera', 'Front camera', 'Back ultra wide camera', 'Back telephoto camera', 'Back dual wide camera', 'FaceTime HD camera', 'Back camera', 'Camera 8', 'Camera 9'])
  assert.equal(cameraName('Logitech BRIO', 0), 'Logitech BRIO')
})
