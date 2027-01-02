import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { POST } from '../api/turn.js'

const real = globalThis.fetch
const ask = origin => POST(new Request('https://board.test/api/turn', { method: 'POST', headers: { origin, host: 'board.test' } }))
afterEach(() => { globalThis.fetch = real; delete process.env.TURN_KEY_ID; delete process.env.TURN_KEY_TOKEN })

test('without a key there is no relay', async () => {
  globalThis.fetch = () => assert.fail('asked')
  assert.equal((await ask('https://board.test')).status, 404)
})

test('a page of the app gets a short pass, and never the key', async () => {
  Object.assign(process.env, { TURN_KEY_ID: 'id', TURN_KEY_TOKEN: 'secret' })
  const iceServers = [{ urls: ['turn:relay.test:3478'], username: 'u', credential: 'c' }]
  globalThis.fetch = async (url, { headers, body }) => {
    assert.match(url, /\/keys\/id\/credentials\/generate-ice-servers$/)
    assert.equal(headers.authorization, 'Bearer secret')
    assert.ok(JSON.parse(body).ttl <= 7200)
    return Response.json({ iceServers }, { status: 201 })
  }
  const answer = await ask('https://board.test'), text = await answer.text()
  assert.deepEqual(JSON.parse(text), { iceServers })
  assert.ok(!text.includes('secret'))
  assert.equal(answer.headers.get('cache-control'), 'no-store')
})

test('another website gets none, and a failure of the relay is told', async t => {
  Object.assign(process.env, { TURN_KEY_ID: 'id', TURN_KEY_TOKEN: 'secret' })
  t.mock.method(console, 'error', () => {})
  globalThis.fetch = async () => new Response('no', { status: 401 })
  assert.equal((await ask('https://other.test')).status, 403)
  assert.equal((await ask('https://board.test')).status, 502)
})
